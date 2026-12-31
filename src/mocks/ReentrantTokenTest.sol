// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title ReentrantTokenTest
/// @notice TEST-ONLY malicious ERC-7984-like token used to prove AgentCapV2's `nonReentrant` guard.
///         It behaves like MockCUSDCTest, except that when armed it calls back into a target
///         contract from inside `confidentialTransfer` / `confidentialTransferFrom`. The outcome of
///         the re-entrant call is recorded (never bubbled up) so the outer call can complete.
///         NEVER deploy this contract to a real network.
contract ReentrantTokenTest is ZamaMultiChainConfig {
    uint8 public constant decimals = 6;
    string public constant name = "Reentrant Token (test-only)";
    string public constant symbol = "REENTRANT";

    mapping(address => euint64) private _balances;
    mapping(address => mapping(address => uint48)) private _operators;

    address public reentryTarget;
    bytes public reentryCalldata;
    bool public armed;
    bool public reentryAttempted;
    bool public reentrySucceeded;
    bytes public reentryResult;

    event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount);
    event OperatorSet(address indexed holder, address indexed operator, uint48 until);
    event ReentryOutcome(bool success, bytes result);

    error ERC7984UnauthorizedUseOfEncryptedAmount(euint64 amount, address user);
    error ERC7984UnauthorizedSpender(address holder, address spender);
    error ERC7984ZeroBalance(address account);
    error ERC7984InvalidReceiver(address receiver);
    error InvalidTarget();

    function mint(address to, uint64 amount) external {
        if (to == address(0)) revert ERC7984InvalidReceiver(to);
        euint64 minted = FHE.asEuint64(amount);
        euint64 newBalance = FHE.isInitialized(_balances[to]) ? FHE.add(_balances[to], minted) : minted;
        _balances[to] = newBalance;
        FHE.allowThis(newBalance);
        FHE.allow(newBalance, to);
        // forge-lint: disable-next-line(reentrancy-events)
        emit ConfidentialTransfer(address(0), to, euint64.unwrap(minted));
    }

    function setOperator(address operator, uint48 until) external {
        _operators[msg.sender][operator] = until;
        emit OperatorSet(msg.sender, operator, until);
    }

    function isOperator(address holder, address spender) public view returns (bool) {
        // forge-lint: disable-next-line(block-timestamp)
        return _operators[holder][spender] > block.timestamp;
    }

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    /// @notice Arm a single re-entrant call that fires inside the next token transfer.
    function arm(address target, bytes calldata data) external {
        if (target == address(0)) revert InvalidTarget();
        reentryTarget = target;
        reentryCalldata = data;
        armed = true;
        reentryAttempted = false;
        reentrySucceeded = false;
        delete reentryResult;
    }

    function _maybeReenter() internal {
        if (!armed) return;
        armed = false;
        reentryAttempted = true;
        (bool ok, bytes memory ret) = reentryTarget.call(reentryCalldata);
        reentrySucceeded = ok;
        reentryResult = ret;
        // forge-lint: disable-next-line(reentrancy-events)
        emit ReentryOutcome(ok, ret);
    }

    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred) {
        if (!FHE.isAllowed(amount, msg.sender)) {
            revert ERC7984UnauthorizedUseOfEncryptedAmount(amount, msg.sender);
        }
        _maybeReenter();
        transferred = _transfer(msg.sender, to, amount);
    }

    function confidentialTransferFrom(address from, address to, euint64 amount)
        external
        returns (euint64 transferred)
    {
        if (!FHE.isAllowed(amount, msg.sender)) {
            revert ERC7984UnauthorizedUseOfEncryptedAmount(amount, msg.sender);
        }
        if (!isOperator(from, msg.sender)) revert ERC7984UnauthorizedSpender(from, msg.sender);
        _maybeReenter();
        transferred = _transfer(from, to, amount);
        FHE.allowTransient(transferred, msg.sender);
    }

    function _transfer(address from, address to, euint64 amount) internal returns (euint64 transferred) {
        if (from == address(0)) revert ERC7984InvalidReceiver(from);
        if (to == address(0)) revert ERC7984InvalidReceiver(to);

        euint64 fromBalance = _balances[from];
        if (!FHE.isInitialized(fromBalance)) revert ERC7984ZeroBalance(from);

        ebool success = FHE.le(amount, fromBalance);
        transferred = FHE.select(success, amount, FHE.asEuint64(0));

        euint64 newFromBalance = FHE.sub(fromBalance, transferred);
        FHE.allowThis(newFromBalance);
        FHE.allow(newFromBalance, from);
        _balances[from] = newFromBalance;

        euint64 newToBalance = FHE.add(_balances[to], transferred);
        FHE.allowThis(newToBalance);
        FHE.allow(newToBalance, to);
        _balances[to] = newToBalance;

        FHE.allow(transferred, from);
        FHE.allow(transferred, to);
        FHE.allowThis(transferred);

        // forge-lint: disable-next-line(reentrancy-events)
        emit ConfidentialTransfer(from, to, euint64.unwrap(transferred));
    }
}
