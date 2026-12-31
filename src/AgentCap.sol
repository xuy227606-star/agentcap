// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IConfidentialERC20} from "./interfaces/IConfidentialERC20.sol";

/// @title AgentCap
/// @notice Encrypted spend caps for AI agents.
///         The owner locks an encrypted cUSDCMock budget for one agent (`setBudget`); the agent then
///         attempts encrypted payments to vendors (`pay`). The cap is enforced ON CIPHERTEXT with
///         `FHE.le` + `FHE.select`: an attempt above the remaining budget is clamped to an encrypted
///         zero and the transaction never reverts. Only the owner can decrypt budget / spent /
///         remaining; the agent and the owner can decrypt whether a given attempt was approved. A
///         chain watcher learns only that an attempt happened — not the budget, not the amount, not
///         whether it was approved.
/// @dev    Zama FHEVM 0.14.9 contract for the Zama — Confidential Onchain Finance track of the BNB
///         Chain Privacy Hackathon. Target network: BNB Smart Chain testnet (chain id 97), token
///         cUSDCMock 0xbD875FBC6048461f703691793049Da082CeF9e78 (ERC-7984). Testnet MVP, unaudited,
///         zero real money.
contract AgentCap is ZamaMultiChainConfig {
    /// @notice Confidential token used to lock budgets and pay vendors (cUSDCMock on BSC testnet).
    IConfidentialERC20 public immutable token;

    /// @notice Account allowed to set budgets and publish audit snapshots.
    address public immutable owner;

    struct Agent {
        euint64 budget; // locked budget — decryptable by owner only
        euint64 spent; // cumulative amount actually moved — decryptable by owner only
        euint64 remaining; // budget - spent — decryptable by owner only (public after publishAudit)
        bool funded; // true once setBudget succeeded (one budget per agent slot)
    }

    mapping(address => Agent) private _agents;

    /// @notice Number of payment attempts so far. Payment ids start at 1.
    uint256 public paymentCount;

    mapping(uint256 => ebool) private _paymentOk;
    mapping(uint256 => address) private _paymentAgent;
    mapping(uint256 => address) private _paymentVendor;

    /// @notice Emitted when an encrypted budget is locked. Carries only a handle, never an amount.
    event BudgetSet(address indexed agent, bytes32 budgetHandle);

    /// @notice Emitted for every payment attempt — approved or clamped. Uniform on purpose: no
    ///         amount and no approved/rejected flag, so a watcher cannot tell the two apart.
    event PaymentAttempt(uint256 indexed paymentId, address indexed agent, address indexed vendor);

    /// @notice Emitted when the owner makes the current remaining handle publicly decryptable.
    event AuditPublished(address indexed agent, bytes32 remainingHandle);

    error NotOwner();
    error NotAssignedAgent(address caller);
    error ZeroAddress();
    error InvalidVendor();
    error BudgetAlreadySet(address agent);
    error AlreadyPublished();
    error NotFunded(address agent);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address token_, address owner_) {
        if (token_ == address(0) || owner_ == address(0)) revert ZeroAddress();
        token = IConfidentialERC20(token_);
        owner = owner_;
    }

    /// @notice Set the encrypted budget for `agent` once. Only the owner may call this.
    /// @dev    Pulls `budget` from the owner with ERC-7984 `confidentialTransferFrom` (the owner must
    ///         first call `cUSDCMock.setOperator(address(this), until)` on the token). The returned
    ///         handle — the amount actually moved, which clamps to zero if the owner is underfunded —
    ///         is what gets credited, never the unverified requested input.
    /// @param agent     Agent address (the slot key; one budget per address forever).
    /// @param encBudget Encrypted uint64 budget (external handle created by the FHEVM relayer SDK).
    /// @param inputProof ZK proof binding the encrypted input to this contract and the owner.
    function setBudget(address agent, externalEuint64 encBudget, bytes calldata inputProof) external onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        Agent storage a = _agents[agent];
        if (a.funded) revert BudgetAlreadySet(agent);

        euint64 requested = FHE.fromExternal(encBudget, inputProof);
        FHE.allowTransient(requested, address(token));
        euint64 moved = token.confidentialTransferFrom(owner, address(this), requested);

        a.funded = true;
        a.budget = moved;
        a.spent = FHE.asEuint64(0);
        a.remaining = moved;

        FHE.allowThis(a.budget);
        FHE.allow(a.budget, owner);
        FHE.allowThis(a.spent);
        FHE.allow(a.spent, owner);
        FHE.allowThis(a.remaining);
        FHE.allow(a.remaining, owner);

        // State is fully updated before the event; the only external call is to the immutable cUSDCMock.
        // forge-lint: disable-next-line(reentrancy-events)
        emit BudgetSet(agent, euint64.unwrap(a.budget));
    }

    /// @notice Attempt to pay `vendor` an encrypted amount from the caller's encrypted budget.
    /// @dev    Reverts only for access control / bad input. It NEVER reverts on overspend:
    ///           remaining = budget - spent
    ///           ok        = (amt <= remaining)
    ///           paid      = ok ? amt : 0
    ///           moved     = cUSDCMock.confidentialTransfer(vendor, paid)
    ///           spent    += moved
    ///         A rejected attempt moves an encrypted zero. The emitted event is identical in shape to
    ///         an approved one (no amount, no ok flag); `ok` is stored encrypted per payment id and
    ///         decryptable only by this agent and the owner.
    /// @param vendor     Recipient of the payment.
    /// @param encAmount  Encrypted uint64 amount (external handle from the FHEVM relayer SDK).
    /// @param inputProof ZK proof binding the encrypted input to this contract and the agent.
    /// @return paymentId Monotonic id (>= 1) for this attempt.
    function pay(address vendor, externalEuint64 encAmount, bytes calldata inputProof)
        external
        returns (uint256 paymentId)
    {
        Agent storage a = _agents[msg.sender];
        if (!a.funded) revert NotAssignedAgent(msg.sender);
        if (vendor == address(0) || vendor == address(this)) revert InvalidVendor();

        euint64 amt = FHE.fromExternal(encAmount, inputProof);

        euint64 remaining = FHE.sub(a.budget, a.spent);
        ebool ok = FHE.le(amt, remaining);
        euint64 paid = FHE.select(ok, amt, FHE.asEuint64(0));

        FHE.allowTransient(paid, address(token));
        euint64 moved = token.confidentialTransfer(vendor, paid);

        a.spent = FHE.add(a.spent, moved);
        a.remaining = FHE.sub(a.budget, a.spent);
        FHE.allowThis(a.spent);
        FHE.allow(a.spent, owner);
        FHE.allowThis(a.remaining);
        FHE.allow(a.remaining, owner);

        paymentId = ++paymentCount;
        _paymentOk[paymentId] = ok;
        _paymentAgent[paymentId] = msg.sender;
        _paymentVendor[paymentId] = vendor;
        FHE.allowThis(ok);
        FHE.allow(ok, msg.sender); // agent can decrypt whether this attempt was approved
        FHE.allow(ok, owner); // owner can decrypt it too

        // Uniform event: NO amount and NO ok/rejected flag.
        // State is fully updated before the event; the only external call is to the immutable cUSDCMock.
        // forge-lint: disable-next-line(reentrancy-events)
        emit PaymentAttempt(paymentId, msg.sender, vendor);
    }

    /// @notice Selective disclosure: make the agent's CURRENT `remaining` handle publicly decryptable.
    /// @dev    Owner-only and IRREVERSIBLE: FHEVM ACL grants cannot be revoked, so this remaining
    ///         snapshot can be decrypted by anyone forever. Later payments create a new `remaining`
    ///         handle, which is private again until the owner calls `publishAudit` again.
    function publishAudit(address agent) external onlyOwner {
        Agent storage a = _agents[agent];
        if (!a.funded) revert NotFunded(agent);
        if (FHE.isPubliclyDecryptable(a.remaining)) revert AlreadyPublished();
        FHE.makePubliclyDecryptable(a.remaining);
        // forge-lint: disable-next-line(reentrancy-events)
        emit AuditPublished(agent, euint64.unwrap(a.remaining));
    }

    // ---------------------------------------------------------------------
    // View getters — encrypted handles only, never plaintext.
    // ---------------------------------------------------------------------

    /// @notice Encrypted budget handle of `agent` (decryptable by owner only).
    function budgetOf(address agent) external view returns (euint64) {
        return _agents[agent].budget;
    }

    /// @notice Encrypted cumulative-spent handle of `agent` (decryptable by owner only).
    function spentOf(address agent) external view returns (euint64) {
        return _agents[agent].spent;
    }

    /// @notice Encrypted remaining-budget handle of `agent` (decryptable by owner; public after audit).
    function remainingOf(address agent) external view returns (euint64) {
        return _agents[agent].remaining;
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

    /// @notice Whether `agent` has a budget assigned.
    function isFunded(address agent) external view returns (bool) {
        return _agents[agent].funded;
    }

    /// @notice Whether `agent`'s current remaining handle is publicly decryptable.
    function isAudited(address agent) external view returns (bool) {
        return _agents[agent].funded && FHE.isPubliclyDecryptable(_agents[agent].remaining);
    }
}
