// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {AgentCap} from "../src/AgentCap.sol";

/// @notice Deploys AgentCap to BNB Smart Chain testnet (chain id 97).
///         NOT EXECUTED as part of the local MVP. Reads the deployer key from the PRIVATE_KEY
///         environment variable (never hardcode or commit a key).
///
/// Usage (only after the user explicitly approves testnet deployment):
///   export PRIVATE_KEY=0x<deployer key>
///   export OWNER=0x<owner address>            # optional; defaults to the deployer
///   export CUSDCMOCK=0x<token address>        # optional; defaults to official cUSDCMock
///   forge script script/Deploy.s.sol \
///     --rpc-url https://bsc-testnet-dataseed.bnbchain.org --broadcast
contract Deploy is Script {
    /// @dev Official Zama cUSDCMock (ERC-7984) on BNB Smart Chain testnet (chain id 97).
    address internal constant BSC_TESTNET_CUSDCMOCK = 0xbD875FBC6048461f703691793049Da082CeF9e78;

    function run() external returns (AgentCap deployed) {
        require(block.chainid == 97, "Deploy: BSC testnet (chain id 97) only");

        uint256 signerKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(signerKey);
        address owner = vm.envOr("OWNER", deployer);
        address cusdcMock = vm.envOr("CUSDCMOCK", BSC_TESTNET_CUSDCMOCK);

        vm.startBroadcast(signerKey);
        deployed = new AgentCap(cusdcMock, owner);
        vm.stopBroadcast();

        console.log("AgentCap deployed at:", address(deployed));
        console.log("token (cUSDCMock):", cusdcMock);
        console.log("owner:", owner);
    }
}
