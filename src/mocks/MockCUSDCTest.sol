// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title MockCUSDCTest
/// @notice TEST-ONLY ERC-7984-like confidential token for local Foundry tests. It mirrors the parts of
///         OpenZeppelin's ERC7984 / Zama's cUSDCMock that AgentCap relies on:
///           - encrypted balances (`euint64`), plaintext `mint` for test funding;
///           - `setOperator` / `isOperator` (ERC-7984 operator approval);
///           - `confidentialTransfer` / `confidentialTransferFrom` clamp at the balance and return the
///             handle of the amount actually moved (an underfunded transfer moves an encrypted zero);
///           - the same ACL grants: `from`/`to` may decrypt their own balances and the transferred
///             handle, `msg.sender` of `confidentialTransferFrom` gets a transient allowance on the
///             returned handle, and the token keeps `allowThis` on its stored handles.
///         NEVER deploy this contract to a real network — BSC testnet uses the official cUSDCMock
///         at 0xbD875FBC6048461f703691793049Da082CeF9e78.
contract MockCUSDCTest is ZamaMultiChainConfig {
    uint8 public constant decimals = 6;
    string public constant name = "Confidential USDC (Mock, test-only)";
    string public constant symbol = "cUSDCMockTest";

    mapping(address => euint64) private _balances;
    mapping(address => mapping(address => uint48)) private _operators;

    event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount);
    event OperatorSet(address indexed holder, address indexed operator, uint48 until);

    error ERC7984UnauthorizedUseOfEncryptedAmount(euint64 amount, address user);
    error ERC7984UnauthorizedSpender(address holder, address spender);
    error ERC7984ZeroBalance(address account);
    error ERC7984InvalidReceiver(address receiver);

    /// @notice Test-only plaintext mint: credits `to` with an encrypted balance of `amount`.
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

    /// @notice Transfers `amount` from msg.sender to `to`; clamps to the available balance.
    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred) {
        // Same check as OpenZeppelin ERC7984: the caller must already be allowed on the amount
        // (AgentCap grants this with FHE.allowTransient(paid, address(token))).
        if (!FHE.isAllowed(amount, msg.sender)) {
            revert ERC7984UnauthorizedUseOfEncryptedAmount(amount, msg.sender);
        }
        transferred = _transfer(msg.sender, to, amount);
    }

    /// @notice Transfers `amount` from `from` to `to`; caller must be an operator for `from`.
    function confidentialTransferFrom(address from, address to, euint64 amount)
        external
        returns (euint64 transferred)
    {
        if (!FHE.isAllowed(amount, msg.sender)) {
            revert ERC7984UnauthorizedUseOfEncryptedAmount(amount, msg.sender);
        }
        if (!isOperator(from, msg.sender)) revert ERC7984UnauthorizedSpender(from, msg.sender);
        transferred = _transfer(from, to, amount);
        // As in ERC7984: operator gets a transient FHE allowance on the returned handle.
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

        // Recipient and sender can decrypt the amount that actually moved (the documented
        // ERC-7984 side channel for the vendor: it reveals whether its own payment arrived).
        FHE.allow(transferred, from);
        FHE.allow(transferred, to);
        FHE.allowThis(transferred);

        // forge-lint: disable-next-line(reentrancy-events)
        emit ConfidentialTransfer(from, to, euint64.unwrap(transferred));
    }
}
