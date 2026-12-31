// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {euint64} from "encrypted-types/EncryptedTypes.sol";

/// @title IConfidentialERC20
/// @notice Minimal ERC-7984 (confidential fungible token) interface used by AgentCap.
/// @dev    Mirrors the surface of Zama's official cUSDCMock on BNB Smart Chain testnet
///         (chain id 97): 0xbD875FBC6048461f703691793049Da082CeF9e78.
///         ERC-7984 transfers clamp at the available balance and return the handle of the amount
///         actually moved (`min(amount, balance)`) — they never revert on insufficient balance.
interface IConfidentialERC20 {
    /// @notice Move `amount` (an encrypted handle this contract is already allowed on) to `to`.
    /// @return transferred Encrypted amount actually moved (<= amount).
    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred);

    /// @notice Move `amount` from `from` to `to`. Caller must be an operator for `from`.
    /// @return transferred Encrypted amount actually moved (<= amount and <= `from`'s balance).
    function confidentialTransferFrom(address from, address to, euint64 amount)
        external
        returns (euint64 transferred);

    /// @notice Encrypted balance handle of `account`.
    function confidentialBalanceOf(address account) external view returns (euint64);

    /// @notice Authorize `operator` to move the caller's tokens until `until` (unix timestamp).
    function setOperator(address operator, uint48 until) external;

    /// @notice Whether `spender` is currently an operator for `holder`.
    function isOperator(address holder, address spender) external view returns (bool);
}
