// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IConfidentialERC20} from "./interfaces/IConfidentialERC20.sol";

/// @title AgentCapV2
/// @notice Encrypted spend caps for AI agents — hardened v2 of AgentCap.
///
///         Same core rule as v1 (the cap is enforced ON CIPHERTEXT with `FHE.le` + `FHE.select`, an
///         over-budget attempt moves an encrypted zero and never reverts, and every attempt emits
///         the same `PaymentAttempt` event), plus:
///           1. Checks-Effects-Interactions + a lightweight custom `nonReentrant` guard.
///              `pay` and `withdrawRemaining` write ALL state before the token interaction.
///              `setBudget` / `topUp` write the lifecycle flag before the pull and credit the
///              handle returned by the token (`moved`), under the same guard.
///           2. `topUp` — owner adds encrypted budget to an active agent without touching `spent`
///              or the payment history.
///           3. `withdrawRemaining` — owner safely withdraws the unspent encrypted balance:
///              `remaining` is zeroed and the slot is marked Withdrawn BEFORE the transfer, so a
///              double-withdraw is impossible and funds can no longer be locked forever.
///           4. Optional per-agent vendor allowlist (`setVendorAllowed` / `setEnforceAllowlist`).
///              When enforced, a payment to a non-allowlisted vendor REVERTS (plaintext policy
///              rejection) — deliberately different from the encrypted surplus clamp, which never
///              reverts and is indistinguishable from an approved payment on-chain.
///           5. `publishAudit` — owner makes the current `remaining` handle publicly decryptable.
///
/// @dev    Zama FHEVM 0.14.9, BNB Smart Chain testnet (chain id 97), token cUSDCMock
///         (ERC-7984) at 0xbD875FBC6048461f703691793049Da082CeF9e78. Testnet MVP, unaudited, zero
///         real money. v1 (`src/AgentCap.sol`) stays deployed and untouched at
///         0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0.
contract AgentCapV2 is ZamaMultiChainConfig {
    /// @notice Confidential token used to lock budgets and pay vendors (cUSDCMock on BSC testnet).
    IConfidentialERC20 public immutable token;

    /// @notice Account allowed to set budgets, top up, withdraw, configure allowlists and audit.
    address public immutable owner;

    /// @notice Lifecycle of one agent slot.
    ///         Unfunded -> Active (setBudget) -> Withdrawn (withdrawRemaining) -> Active (new epoch setBudget)
    enum AgentStatus {
        Unfunded,
        Active,
        Withdrawn
    }

    struct Agent {
        euint64 budget; // total encrypted budget locked in this epoch — owner-decryptable
        euint64 spent; // cumulative encrypted amount approved/moved in this epoch — owner-decryptable
        euint64 remaining; // spendable encrypted balance — owner-decryptable, public after publishAudit
        ebool lastOk; // approval flag of the latest attempt (same handle as _paymentOk[lastPaymentId])
        uint256 lastPaymentId; // id of the latest attempt (0 before the first attempt)
        uint256 epoch; // increments every time setBudget opens a new funding epoch
        AgentStatus status; // Unfunded | Active | Withdrawn
        bool enforceAllowlist; // when true, pay() reverts for vendors not on the allowlist
        mapping(address => bool) vendorAllowed; // per-vendor policy flag (public by design)
    }

    mapping(address => Agent) private _agents;

    /// @notice Number of payment attempts so far. Payment ids start at 1. Reverted attempts
    ///         (access control / allowlist policy) do not consume an id.
    uint256 public paymentCount;

    mapping(uint256 => ebool) private _paymentOk;
    mapping(uint256 => address) private _paymentAgent;
    mapping(uint256 => address) private _paymentVendor;

    /// @dev Lightweight reentrancy lock (1 = unlocked, 2 = locked).
    uint256 private constant _UNLOCKED = 1;
    uint256 private constant _LOCKED = 2;
    uint256 private _lockStatus = _UNLOCKED;

    /// @notice Emitted when a new funding epoch opens. Carries only a handle, never an amount.
    event BudgetSet(address indexed agent, bytes32 budgetHandle, uint256 indexed epoch);

    /// @notice Emitted when encrypted budget is added to an active agent. Handle only, no amount.
    event TopUp(address indexed agent, bytes32 movedHandle, uint256 indexed epoch);

    /// @notice Emitted for every payment attempt — approved or clamped. Uniform on purpose: no
    ///         amount and no approved/rejected flag, so a watcher cannot tell the two apart.
    event PaymentAttempt(uint256 indexed paymentId, address indexed agent, address indexed vendor);

    /// @notice Emitted when the owner withdraws the unspent encrypted balance. Handle only.
    event RemainingWithdrawn(address indexed agent, bytes32 amountHandle);

    /// @notice Emitted when the owner makes the current remaining handle publicly decryptable.
    event AuditPublished(address indexed agent, bytes32 remainingHandle);

    /// @notice Emitted when a vendor is added to / removed from an agent's allowlist.
    event VendorAllowlistUpdated(address indexed agent, address indexed vendor, bool allowed);

    /// @notice Emitted when allowlist enforcement is switched on/off for an agent.
    event AllowlistEnforcementUpdated(address indexed agent, bool enforced);

    error NotOwner();
    error NotAssignedAgent(address caller);
    error AgentNotActive(address agent);
    error AgentWithdrawn(address agent);
    error ZeroAddress();
    error InvalidVendor();
    error BudgetAlreadySet(address agent);
    error AlreadyPublished();
    error NotFunded(address agent);
    error VendorNotAllowed(address vendor);
    error ReentrancyGuardReentrantCall();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @dev Custom nonReentrant guard — no external dependency, minimal bytecode.
    modifier nonReentrant() {
        if (_lockStatus != _UNLOCKED) revert ReentrancyGuardReentrantCall();
        _lockStatus = _LOCKED;
        _;
        _lockStatus = _UNLOCKED;
    }

    constructor(address token_, address owner_) {
        if (token_ == address(0) || owner_ == address(0)) revert ZeroAddress();
        token = IConfidentialERC20(token_);
        owner = owner_;
    }

    // ---------------------------------------------------------------------
    // Owner: funding
    // ---------------------------------------------------------------------

    /// @notice Open a new funding epoch for `agent` with an encrypted budget. Only the owner.
    /// @dev    Allowed while the slot is Unfunded or Withdrawn (a Withdrawn slot starts a fresh
    ///         epoch: `spent` resets and `epoch` increments; the historical payment log stays
    ///         intact). Reverts with BudgetAlreadySet while the slot is Active — use `topUp`.
    ///
    ///         Pulls the budget with ERC-7984 `confidentialTransferFrom` (owner must first call
    ///         `cUSDCMock.setOperator(address(this), until)`), and credits the handle the token
    ///         returns (`moved`), never the unverified requested input. `status = Active` is written
    ///         BEFORE the pull; the handle assignment follows the guarded interaction under
    ///         `nonReentrant`, so no callback can act on a half-initialised slot.
    /// @param agent     Agent address (the slot key; one Active epoch per address at a time).
    /// @param encBudget Encrypted uint64 budget (external handle created by the FHEVM relayer SDK).
    /// @param inputProof ZK proof binding the encrypted input to this contract and the owner.
    function setBudget(address agent, externalEuint64 encBudget, bytes calldata inputProof)
        external
        nonReentrant
        onlyOwner
    {
        if (agent == address(0)) revert ZeroAddress();
        Agent storage a = _agents[agent];
        if (a.status == AgentStatus.Active) revert BudgetAlreadySet(agent);

        euint64 requested = FHE.fromExternal(encBudget, inputProof);

        // EFFECT before INTERACTION: the slot leaves the fundable state immediately.
        a.status = AgentStatus.Active;
        a.epoch += 1;

        FHE.allowTransient(requested, address(token));
        // nonReentrant holds the lock across the call; the credit uses the token-returned `moved`.
        // forge-lint: disable-next-line(reentrancy-no-eth)
        euint64 moved = token.confidentialTransferFrom(owner, address(this), requested);

        euint64 zero = FHE.asEuint64(0);
        ebool notOk = FHE.asEbool(false);
        a.budget = moved;
        a.spent = zero;
        a.remaining = moved;
        a.lastOk = notOk;
        a.lastPaymentId = 0;

        FHE.allowThis(a.budget);
        FHE.allow(a.budget, owner);
        FHE.allowThis(a.spent);
        FHE.allow(a.spent, owner);
        FHE.allowThis(a.remaining);
        FHE.allow(a.remaining, owner);
        FHE.allowThis(notOk);
        FHE.allow(notOk, owner);

        // forge-lint: disable-next-line(reentrancy-events)
        emit BudgetSet(agent, euint64.unwrap(a.budget), a.epoch);
    }

    /// @notice Add encrypted budget to an ACTIVE agent without touching `spent` or its history.
    /// @dev    budget += moved, remaining += moved. Reverts with NotFunded for an Unfunded slot and
    ///         AgentWithdrawn after `withdrawRemaining` (open a new epoch with `setBudget` instead).
    ///         Works after `publishAudit` too: the new remaining handle is private again (the old
    ///         published snapshot stays public forever — ACL grants are irreversible).
    /// @param agent     Active agent whose budget is topped up.
    /// @param encAmount Encrypted uint64 amount to pull from the owner.
    /// @param inputProof ZK proof binding the encrypted input to this contract and the owner.
    function topUp(address agent, externalEuint64 encAmount, bytes calldata inputProof)
        external
        nonReentrant
        onlyOwner
    {
        Agent storage a = _agents[agent];
        if (a.status == AgentStatus.Unfunded) revert NotFunded(agent);
        if (a.status == AgentStatus.Withdrawn) revert AgentWithdrawn(agent);

        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        FHE.allowTransient(requested, address(token));
        // The token returns the amount actually pulled (clamped to 0 if the owner is short), so the
        // credit is derived from `moved` — under the nonReentrant guard, right after the pull.
        // forge-lint: disable-next-line(reentrancy-no-eth)
        euint64 moved = token.confidentialTransferFrom(owner, address(this), requested);

        euint64 newBudget = FHE.add(a.budget, moved);
        euint64 newRemaining = FHE.add(a.remaining, moved);
        a.budget = newBudget;
        a.remaining = newRemaining;

        FHE.allowThis(newBudget);
        FHE.allow(newBudget, owner);
        FHE.allowThis(newRemaining);
        FHE.allow(newRemaining, owner);

        // forge-lint: disable-next-line(reentrancy-events)
        emit TopUp(agent, euint64.unwrap(moved), a.epoch);
    }

    // ---------------------------------------------------------------------
    // Agent: encrypted payment with on-ciphertext cap
    // ---------------------------------------------------------------------

    /// @notice Attempt to pay `vendor` an encrypted amount from the caller's encrypted budget.
    /// @dev    Reverts only for access control / bad input / allowlist policy. It NEVER reverts on
    ///         overspend:
    ///           remaining = budget - spent
    ///           ok        = (amt <= remaining)
    ///           paid      = ok ? amt : 0
    ///           spent    += paid            (effects written BEFORE the token call)
    ///           remaining = budget - spent
    ///           cUSDCMock.confidentialTransfer(vendor, paid)   ← interaction last
    ///         A rejected-over-budget attempt moves an encrypted zero. The emitted event is
    ///         identical in shape to an approved one (no amount, no ok flag); `ok` is stored
    ///         encrypted per payment id AND as `lastOk`, decryptable only by this agent and owner.
    ///
    ///         If the owner enabled the vendor allowlist for this agent, a payment to a vendor that
    ///         is not allowlisted REVERTS with VendorNotAllowed(vendor) before any FHE work. That is
    ///         a plaintext policy refusal and is visible in the revert path — it is NOT the
    ///         encrypted overspend clamp, which moves an encrypted zero and never reverts.
    /// @param vendor     Recipient of the payment.
    /// @param encAmount  Encrypted uint64 amount (external handle from the FHEVM relayer SDK).
    /// @param inputProof ZK proof binding the encrypted input to this contract and the agent.
    /// @return paymentId Monotonic id (>= 1) for this attempt.
    function pay(address vendor, externalEuint64 encAmount, bytes calldata inputProof)
        external
        nonReentrant
        returns (uint256 paymentId)
    {
        Agent storage a = _agents[msg.sender];
        if (a.status == AgentStatus.Unfunded) revert NotAssignedAgent(msg.sender);
        if (a.status == AgentStatus.Withdrawn) revert AgentNotActive(msg.sender);
        if (vendor == address(0) || vendor == address(this)) revert InvalidVendor();
        if (a.enforceAllowlist && !a.vendorAllowed[vendor]) revert VendorNotAllowed(vendor);

        euint64 amt = FHE.fromExternal(encAmount, inputProof);

        // ---------------- EFFECTS (all before the external call) ----------------
        euint64 remaining = FHE.sub(a.budget, a.spent);
        ebool ok = FHE.le(amt, remaining);
        euint64 paid = FHE.select(ok, amt, FHE.asEuint64(0));

        paymentId = ++paymentCount;
        _paymentOk[paymentId] = ok;
        _paymentAgent[paymentId] = msg.sender;
        _paymentVendor[paymentId] = vendor;

        euint64 newSpent = FHE.add(a.spent, paid);
        euint64 newRemaining = FHE.sub(a.budget, newSpent);
        a.spent = newSpent;
        a.remaining = newRemaining;
        a.lastOk = ok;
        a.lastPaymentId = paymentId;

        FHE.allowThis(newSpent);
        FHE.allow(newSpent, owner);
        FHE.allowThis(newRemaining);
        FHE.allow(newRemaining, owner);
        FHE.allowThis(ok);
        FHE.allow(ok, msg.sender); // agent can decrypt whether this attempt was approved
        FHE.allow(ok, owner); // owner can decrypt it too
        FHE.allowTransient(paid, address(token));

        // ---------------- INTERACTION (last) ----------------
        // nonReentrant lock is held; the token's returned `moved` handle is intentionally unused:
        // the cap accounting uses the on-ciphertext capped `paid` handle written above.
        // forge-lint: disable-next-line(reentrancy-no-eth, unused-return)
        token.confidentialTransfer(vendor, paid);

        // Uniform event: NO amount and NO ok/rejected flag.
        // forge-lint: disable-next-line(reentrancy-events)
        emit PaymentAttempt(paymentId, msg.sender, vendor);
    }

    // ---------------------------------------------------------------------
    // Owner: withdraw remaining / audit
    // ---------------------------------------------------------------------

    /// @notice Withdraw the unspent encrypted balance of `agent` back to the owner.
    /// @dev    Strict CEI: the slot is marked Withdrawn and `remaining` is replaced by an encrypted
    ///         zero (with ACL for the owner) BEFORE the token transfer, so a reentrant or repeated
    ///         call can never withdraw twice. `budget` and `spent` are kept for the record
    ///         (withdrawn amount = budget - spent). The amount transferred is the previously stored
    ///         `remaining` handle; the token clamps it at the contract's real balance.
    /// @param agent Active agent to close out.
    /// @return withdrawn Encrypted handle of the amount sent back to the owner.
    function withdrawRemaining(address agent) external nonReentrant onlyOwner returns (euint64 withdrawn) {
        Agent storage a = _agents[agent];
        if (a.status == AgentStatus.Unfunded) revert NotFunded(agent);
        if (a.status == AgentStatus.Withdrawn) revert AgentWithdrawn(agent);

        withdrawn = a.remaining;

        // ---------------- EFFECTS (all before the external call) ----------------
        a.status = AgentStatus.Withdrawn;
        euint64 zero = FHE.asEuint64(0);
        a.remaining = zero;
        FHE.allowThis(zero);
        FHE.allow(zero, owner);
        FHE.allowTransient(withdrawn, address(token));

        // ---------------- INTERACTION (last) ----------------
        // forge-lint: disable-next-line(reentrancy-no-eth, unused-return)
        token.confidentialTransfer(owner, withdrawn);

        // forge-lint: disable-next-line(reentrancy-events)
        emit RemainingWithdrawn(agent, euint64.unwrap(withdrawn));
    }

    /// @notice Selective disclosure: make the agent's CURRENT `remaining` handle publicly decryptable.
    /// @dev    Owner-only and IRREVERSIBLE: FHEVM ACL grants cannot be revoked, so this remaining
    ///         snapshot can be decrypted by anyone forever. Later payments/top-ups create a new
    ///         `remaining` handle, which is private again until the owner calls `publishAudit` again.
    ///         After `withdrawRemaining` the remaining handle is an encrypted zero, so this publishes
    ///         "remaining = 0" as the closing audit snapshot.
    function publishAudit(address agent) external nonReentrant onlyOwner {
        Agent storage a = _agents[agent];
        if (a.status == AgentStatus.Unfunded) revert NotFunded(agent);
        if (FHE.isPubliclyDecryptable(a.remaining)) revert AlreadyPublished();
        FHE.makePubliclyDecryptable(a.remaining);
        // forge-lint: disable-next-line(reentrancy-events)
        emit AuditPublished(agent, euint64.unwrap(a.remaining));
    }

    // ---------------------------------------------------------------------
    // Owner: optional vendor allowlist (plaintext policy, enforced before any FHE work)
    // ---------------------------------------------------------------------

    /// @notice Add or remove `vendor` from `agent`'s allowlist. Only the owner.
    /// @dev    Has no effect until `setEnforceAllowlist(agent, true)` is called. Can be configured
    ///         before funding. Vendor identity is already public (PaymentAttempt logs), so this
    ///         mapping is public by design.
    function setVendorAllowed(address agent, address vendor, bool allowed) external nonReentrant onlyOwner {
        if (agent == address(0) || vendor == address(0)) revert ZeroAddress();
        if (vendor == address(this)) revert InvalidVendor();
        _agents[agent].vendorAllowed[vendor] = allowed;
        emit VendorAllowlistUpdated(agent, vendor, allowed);
    }

    /// @notice Turn the vendor allowlist on/off for `agent`. Only the owner.
    /// @dev    When enabled, `pay` to a vendor not on the allowlist reverts with VendorNotAllowed —
    ///         a policy rejection that is visible on-chain, unlike the encrypted overspend clamp.
    function setEnforceAllowlist(address agent, bool enabled) external nonReentrant onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        _agents[agent].enforceAllowlist = enabled;
        emit AllowlistEnforcementUpdated(agent, enabled);
    }

    // ---------------------------------------------------------------------
    // View getters — encrypted handles only, never plaintext.
    // ---------------------------------------------------------------------

    /// @notice Encrypted budget handle of `agent` (decryptable by owner only).
    function budgetOf(address agent) external view returns (euint64) {
        return _agents[agent].budget;
    }

    /// @notice Encrypted cumulative-spent handle of `agent` in the current epoch (owner only).
    function spentOf(address agent) external view returns (euint64) {
        return _agents[agent].spent;
    }

    /// @notice Encrypted remaining-budget handle of `agent` (owner; public after publishAudit).
    function remainingOf(address agent) external view returns (euint64) {
        return _agents[agent].remaining;
    }

    /// @notice Encrypted approval flag of the latest attempt by `agent` (agent and owner).
    function lastOkOf(address agent) external view returns (ebool) {
        return _agents[agent].lastOk;
    }

    /// @notice Id of the latest payment attempt by `agent` (0 before the first attempt).
    function lastPaymentIdOf(address agent) external view returns (uint256) {
        return _agents[agent].lastPaymentId;
    }

    /// @notice Funding epoch counter of `agent` (increments on every setBudget).
    function epochOf(address agent) external view returns (uint256) {
        return _agents[agent].epoch;
    }

    /// @notice Encrypted approved? flag of `paymentId` (decryptable by the paying agent and owner).
    function paymentOkOf(uint256 paymentId) external view returns (ebool) {
        return _paymentOk[paymentId];
    }

    /// @notice Agent that made attempt `paymentId` (public).
    function paymentAgentOf(uint256 paymentId) external view returns (address) {
        return _paymentAgent[paymentId];
    }

    /// @notice Vendor of attempt `paymentId` (public).
    function paymentVendorOf(uint256 paymentId) external view returns (address) {
        return _paymentVendor[paymentId];
    }

    /// @notice Lifecycle status of `agent` (0 = Unfunded, 1 = Active, 2 = Withdrawn).
    function statusOf(address agent) external view returns (AgentStatus) {
        return _agents[agent].status;
    }

    /// @notice Whether `agent` has ever been funded (Active or Withdrawn).
    function isFunded(address agent) external view returns (bool) {
        return _agents[agent].status != AgentStatus.Unfunded;
    }

    /// @notice Whether `agent` can currently pay and be topped up.
    function isActive(address agent) external view returns (bool) {
        return _agents[agent].status == AgentStatus.Active;
    }

    /// @notice Whether `agent` is funded and its current remaining handle is publicly decryptable.
    function isAudited(address agent) external view returns (bool) {
        Agent storage a = _agents[agent];
        return a.status != AgentStatus.Unfunded && FHE.isPubliclyDecryptable(a.remaining);
    }

    /// @notice Whether `vendor` is on `agent`'s allowlist (public policy data).
    function isVendorAllowed(address agent, address vendor) external view returns (bool) {
        return _agents[agent].vendorAllowed[vendor];
    }

    /// @notice Whether allowlist enforcement is on for `agent`.
    function isAllowlistEnforced(address agent) external view returns (bool) {
        return _agents[agent].enforceAllowlist;
    }
}
