// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {ModelRegistry} from "../src/ModelRegistry.sol";
import {AccessControl} from "../src/AccessControl.sol";
import {FinetuneProofRegistry} from "../src/FinetuneProofRegistry.sol";
import {ArcomputeTreasury} from "../src/ArcomputeTreasury.sol";

/// @title Deploy - Deployment script for all Arcompute contracts
/// @notice Deploys ModelRegistry, AccessControl, and FinetuneProofRegistry
/// @dev Run with: forge script script/Deploy.s.sol --rpc-url <RPC_URL> --broadcast --verify
contract Deploy is Script {
    function run() external {
        address deployer = msg.sender;

        console.log("Deployer:", deployer);
        console.log("Chain ID:", block.chainid);

        vm.startBroadcast();

        ModelRegistry modelRegistry = new ModelRegistry(deployer);
        console.log("ModelRegistry deployed at:", address(modelRegistry));

        AccessControl accessControl = new AccessControl();
        console.log("AccessControl deployed at:", address(accessControl));

        FinetuneProofRegistry finetuneProofRegistry = new FinetuneProofRegistry();
        console.log("FinetuneProofRegistry deployed at:", address(finetuneProofRegistry));

        address usdc = vm.envAddress("ARC_USDC_ADDRESS");
        address feeRecipient = vm.envOr("FEE_RECIPIENT", deployer);
        address deliveryVerifier = vm.envOr("DELIVERY_VERIFIER", deployer);
        ArcomputeTreasury arcomputeTreasury = new ArcomputeTreasury(usdc, deployer, feeRecipient, deliveryVerifier, 100);
        console.log("ArcomputeTreasury deployed at:", address(arcomputeTreasury));

        vm.stopBroadcast();

        console.log("--- Deployment complete ---");
    }
}
