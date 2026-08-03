// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ArcomputeTreasury} from "../src/ArcomputeTreasury.sol";

contract MockUSDC is ERC20 {
    constructor() ERC20("USD Coin", "USDC") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
    function decimals() public pure override returns (uint8) { return 6; }
}

contract ArcomputeTreasuryTest is Test {
    MockUSDC private usdc;
    ArcomputeTreasury private treasury;
    address private buyer = makeAddr("buyer");
    address private provider = makeAddr("provider");
    address private fees = makeAddr("fees");

    function setUp() external {
        usdc = new MockUSDC();
        treasury = new ArcomputeTreasury(address(usdc), address(this), fees, address(this), 100);
        usdc.mint(buyer, 100e6);
        vm.prank(buyer);
        usdc.approve(address(treasury), type(uint256).max);
    }

    function testConditionalSettlementWithWalrusCommitment() external {
        vm.prank(buyer);
        uint256 id = treasury.fundProcurement(provider, 10e6, keccak256("medical-data"), uint64(block.timestamp + 1 days));

        treasury.submitDelivery(id, keccak256("walrus-blob-id"), keccak256("evaluation-proof"));

        vm.prank(buyer);
        treasury.settle(id);

        assertEq(usdc.balanceOf(provider), 9.9e6);
        assertEq(usdc.balanceOf(fees), 0.1e6);
        assertEq(uint256(treasury.getProcurement(id).status), uint256(ArcomputeTreasury.Status.Settled));
    }

    function testProviderCannotBypassBroker() external {
        vm.prank(buyer);
        uint256 id = treasury.fundProcurement(provider, 10e6, keccak256("medical-data"), uint64(block.timestamp + 1 days));
        vm.prank(provider);
        vm.expectRevert(ArcomputeTreasury.Unauthorized.selector);
        treasury.submitDelivery(id, keccak256("fake-blob"), keccak256("fake-proof"));
    }

    function testRefundAfterMissedDeadline() external {
        vm.prank(buyer);
        uint256 id = treasury.fundProcurement(provider, 10e6, keccak256("stale-data"), uint64(block.timestamp + 1 hours));
        vm.warp(block.timestamp + 1 hours + 1);
        vm.prank(buyer);
        treasury.refundExpired(id);
        assertEq(usdc.balanceOf(buyer), 100e6);
    }
}
