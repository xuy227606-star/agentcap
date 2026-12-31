// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {AgentCapV2} from "../src/AgentCapV2.sol";

/// @notice Deploys AgentCapV2 to BNB Smart Chain testnet (chain id 97).
///         v1 (script/Deploy.s.sol, src/AgentCap.sol) is left untouched at
///         0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0.
///         Reads the deployer key from the PRIVATE_KEY environment variable (never hardcode or
///         commit a key).
///
/// Usage:
///   export PRIVATE_KEY=0x<deployer key>
///   export OWNER=0x<owner address>            # optional; defaults to the deployer
///   export CUSDCMOCK=0x<token address>        # optional; defaults to official cUSDCMock
///   forge script script/DeployV2.s.sol \
///     --rpc-url https://bsc-testnet-dataseed.bnbchain.org --broadcast \
///     --legacy --gas-price 100000000
contract DeployV2 is Script {
    /// @dev Official Zama cUSDCMock (ERC-7984) on BNB Smart Chain testnet (chain id 97).
    address internal constant BSC_TESTNET_CUSDCMOCK = 0xbD875FBC6048461f703691793049Da082CeF9e78;

    function run() external returns (AgentCapV2 deployed) {
        require(block.chainid == 97, "DeployV2: BSC testnet (chain id 97) only");

        uint256 signerKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(signerKey);
        address owner = vm.envOr("OWNER", deployer);
        address cusdcMock = vm.envOr("CUSDCMOCK", BSC_TESTNET_CUSDCMOCK);

        vm.startBroadcast(signerKey);
        deployed = new AgentCapV2(cusdcMock, owner);
        vm.stopBroadcast();

        console.log("AgentCapV2 deployed at:", address(deployed));
        console.log("token (cUSDCMock):", cusdcMock);
        console.log("owner:", owner);
    }
}
