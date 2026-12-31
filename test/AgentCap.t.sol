// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Vm} from "forge-std/Vm.sol";
import {externalEuint64, euint64} from "encrypted-types/EncryptedTypes.sol";
import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {ACL_ADDRESS, ICleartextACL} from "@fhevm/forge/_host/ForgeFhevmDeploy.sol";
import {AgentCap} from "../src/AgentCap.sol";
import {MockCUSDCTest} from "../src/mocks/MockCUSDCTest.sol";

/// @notice Foundry tests for AgentCap on the in-memory FHEVM stack (cleartext execution with real
///         handle/ACL semantics). Amounts are raw euint64 units (500 = $500 in this demo; with the
///         real cUSDCMock, 6-decimals base units would be used).
contract AgentCapTest is TestFhevm {
    AgentCap internal cap;
    MockCUSDCTest internal token;

    address internal owner;
    address internal agent;
    address internal stranger;
    address internal vendorA;
    address internal vendorB;
    address internal vendorC;

    bytes32 internal constant PAYMENT_ATTEMPT_TOPIC =
        keccak256("PaymentAttempt(uint256,address,address)");

    function setUp() public override {
        super.setUp();
        owner = vm.createWallet("owner").addr;
        agent = vm.createWallet("agent").addr;
        stranger = vm.createWallet("stranger").addr;
        vendorA = vm.createWallet("vendorA").addr;
        vendorB = vm.createWallet("vendorB").addr;
        vendorC = vm.createWallet("vendorC").addr;

        token = new MockCUSDCTest();
        cap = new AgentCap(address(token), owner);
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    function _mintAndApproveOwner(uint64 amount) internal {
        token.mint(owner, amount);
        vm.prank(owner);
        token.setOperator(address(cap), type(uint48).max);
    }

    function _setBudget(address who, uint64 amount) internal {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(amount, address(cap), owner);
        vm.prank(owner);
        cap.setBudget(who, enc, proof);
    }

    function _pay(address who, address vendor, uint64 amount) internal returns (uint256 id) {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(amount, address(cap), who);
        vm.prank(who);
        cap.pay(vendor, enc, proof);
        id = cap.paymentCount();
    }

    /// @notice External wrapper so a test can try/catch a user-decrypt attempt.
    function decryptAs(euint64 handle, address contractAddr, string memory walletLabel)
        external
        returns (uint64)
    {
        return decrypt(handle, contractAddr, walletLabel);
    }

    // ---------------------------------------------------------------------
    // 1. Core flow: 500 -> pay 200 -> pay 250 -> pay 100 clamped to 0
    // ---------------------------------------------------------------------

    function test_coreFlow_budget500_pay200_pay250_pay100ClampedToZero() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);

        // --- Pay 200 (vendor A): approved, moved 200 ---
        uint256 p1 = _pay(agent, vendorA, 200);
        assertEq(p1, 1);
        assertEq(cap.paymentCount(), 1);
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "agent"), "pay 200 should be ok for agent");
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "owner"), "pay 200 should be ok for owner");
        assertEq(decrypt(token.confidentialBalanceOf(vendorA), address(token), "vendorA"), 200, "vendorA moved");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 200, "spent after 200");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 300, "remaining after 200");

        // --- Pay 250 (vendor B): approved, moved 250 ---
        uint256 p2 = _pay(agent, vendorB, 250);
        assertEq(p2, 2);
        assertEq(cap.paymentCount(), 2);
        assertTrue(decrypt(cap.paymentOkOf(p2), address(cap), "agent"), "pay 250 should be ok");
        assertEq(decrypt(token.confidentialBalanceOf(vendorB), address(token), "vendorB"), 250, "vendorB moved");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 450, "spent after 250");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 50, "remaining after 250");

        // --- Pay 100 (vendor C): remaining is 50 -> ok=false, paid=0, NO revert ---
        uint256 p3 = _pay(agent, vendorC, 100); // would revert if overspend reverted
        assertEq(p3, 3);
        assertEq(cap.paymentCount(), 3);
        assertFalse(decrypt(cap.paymentOkOf(p3), address(cap), "agent"), "pay 100 must be clamped (ok=false)");
        assertFalse(decrypt(cap.paymentOkOf(p3), address(cap), "owner"), "owner also sees ok=false");
        assertEq(decrypt(token.confidentialBalanceOf(vendorC), address(token), "vendorC"), 0, "vendorC got 0");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 450, "spent unchanged after clamp");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 50, "remaining unchanged after clamp");
    }

    // ---------------------------------------------------------------------
    // 2. Owner decrypts remaining=50 & spent=450; stranger (and agent) cannot
    // ---------------------------------------------------------------------

    function test_ownerDecrypts_remaining50_spent450_strangerCannot() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        _pay(agent, vendorA, 200);
        _pay(agent, vendorB, 250);
        _pay(agent, vendorC, 100); // clamped

        // ACL: budget / spent / remaining are allowed to owner and the contract only.
        ICleartextACL acl = ICleartextACL(ACL_ADDRESS);
        euint64 budgetH = cap.budgetOf(agent);
        euint64 spentH = cap.spentOf(agent);
        euint64 remainingH = cap.remainingOf(agent);

        assertTrue(acl.isAllowed(euint64.unwrap(budgetH), owner), "owner allowed on budget");
        assertTrue(acl.isAllowed(euint64.unwrap(spentH), owner), "owner allowed on spent");
        assertTrue(acl.isAllowed(euint64.unwrap(remainingH), owner), "owner allowed on remaining");
        assertFalse(acl.isAllowed(euint64.unwrap(budgetH), agent), "agent NOT allowed on budget");
        assertFalse(acl.isAllowed(euint64.unwrap(spentH), agent), "agent NOT allowed on spent");
        assertFalse(acl.isAllowed(euint64.unwrap(remainingH), agent), "agent NOT allowed on remaining");
        assertFalse(acl.isAllowed(euint64.unwrap(budgetH), stranger), "stranger NOT allowed on budget");
        assertFalse(acl.isAllowed(euint64.unwrap(spentH), stranger), "stranger NOT allowed on spent");
        assertFalse(acl.isAllowed(euint64.unwrap(remainingH), stranger), "stranger NOT allowed on remaining");

        // Owner can decrypt: budget=500 (initial handle), spent=450, remaining=50.
        assertEq(decrypt(budgetH, address(cap), "owner"), 500, "owner decrypts budget");
        assertEq(decrypt(spentH, address(cap), "owner"), 450, "owner decrypts spent");
        assertEq(decrypt(remainingH, address(cap), "owner"), 50, "owner decrypts remaining");

        // A real decrypt attempt as a stranger must fail (ACL rejection).
        try this.decryptAs(remainingH, address(cap), "stranger") returns (uint64 v) {
            fail(string.concat("stranger decrypted remaining: ", vm.toString(v)));
        } catch {
            // expected: CleartextErrorUserNotAllowed / NotDelegated
        }

        // Even the agent cannot decrypt remaining or budget.
        try this.decryptAs(remainingH, address(cap), "agent") returns (uint64 v) {
            fail(string.concat("agent decrypted remaining: ", vm.toString(v)));
        } catch {
            // expected
        }
        try this.decryptAs(budgetH, address(cap), "agent") returns (uint64 v) {
            fail(string.concat("agent decrypted budget: ", vm.toString(v)));
        } catch {
            // expected
        }

        // The agent CAN decrypt its own paymentOk flags (1=true, 2=true, 3=false).
        assertTrue(decrypt(cap.paymentOkOf(1), address(cap), "agent"));
        assertTrue(decrypt(cap.paymentOkOf(2), address(cap), "agent"));
        assertFalse(decrypt(cap.paymentOkOf(3), address(cap), "agent"));
    }

    // ---------------------------------------------------------------------
    // 3. Only the designated agent can call pay
    // ---------------------------------------------------------------------

    function test_onlyDesignatedAgentCanPay() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);

        // Stranger is not assigned any budget -> pay reverts.
        (externalEuint64 enc1, bytes memory proof1) = encryptUint64(100, address(cap), stranger);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(AgentCap.NotAssignedAgent.selector, stranger));
        cap.pay(vendorA, enc1, proof1);

        // The owner is not automatically an agent either.
        (externalEuint64 encOwner, bytes memory proofOwner) = encryptUint64(100, address(cap), owner);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentCap.NotAssignedAgent.selector, owner));
        cap.pay(vendorA, encOwner, proofOwner);

        // A second funded agent can only spend its OWN budget, never the first agent's.
        address agent2 = vm.createWallet("agent2").addr;
        _setBudget(agent2, 100);
        uint256 p = _pay(agent2, vendorA, 100);
        assertTrue(decrypt(cap.paymentOkOf(p), address(cap), "agent2"));
        assertEq(decrypt(cap.spentOf(agent2), address(cap), "owner"), 100, "agent2 spent");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 0, "first agent untouched");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 500, "first agent remaining untouched");
    }

    // ---------------------------------------------------------------------
    // 4. setBudget cannot be called twice for the same agent
    // ---------------------------------------------------------------------

    function test_setBudget_cannotBeCalledTwiceForSameAgent() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        assertTrue(cap.isFunded(agent));

        (externalEuint64 enc, bytes memory proof) = encryptUint64(200, address(cap), owner);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentCap.BudgetAlreadySet.selector, agent));
        cap.setBudget(agent, enc, proof);

        // Budget is still the original 500.
        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 500);
    }

    // ---------------------------------------------------------------------
    // 5. Only owner can call setBudget
    // ---------------------------------------------------------------------

    function test_setBudget_onlyOwner() public {
        _mintAndApproveOwner(1_000);

        (externalEuint64 enc, bytes memory proof) = encryptUint64(500, address(cap), agent);
        vm.prank(agent);
        vm.expectRevert(AgentCap.NotOwner.selector);
        cap.setBudget(agent, enc, proof);

        (externalEuint64 enc2, bytes memory proof2) = encryptUint64(500, address(cap), stranger);
        vm.prank(stranger);
        vm.expectRevert(AgentCap.NotOwner.selector);
        cap.setBudget(agent, enc2, proof2);

        assertFalse(cap.isFunded(agent));
    }

    // ---------------------------------------------------------------------
    // 6. Exact boundary spend: pay(50) when remaining=50 succeeds -> remaining 0
    // ---------------------------------------------------------------------

    function test_exactBoundarySpend_succeeds_andLeavesZeroRemaining() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        _pay(agent, vendorA, 200);
        _pay(agent, vendorB, 250);
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 50);

        // Exactly 50 when 50 remains: ok = true, moved = 50, remaining = 0.
        uint256 p3 = _pay(agent, vendorC, 50);
        assertTrue(decrypt(cap.paymentOkOf(p3), address(cap), "agent"), "exact boundary must succeed");
        assertEq(decrypt(token.confidentialBalanceOf(vendorC), address(token), "vendorC"), 50, "vendorC moved 50");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 500, "spent = 500");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 0, "remaining = 0");

        // Next attempt (1 unit) is clamped to 0 and does not revert.
        uint256 p4 = _pay(agent, vendorC, 1);
        assertFalse(decrypt(cap.paymentOkOf(p4), address(cap), "agent"), "any spend after 0 remaining is clamped");
        assertEq(decrypt(token.confidentialBalanceOf(vendorC), address(token), "vendorC"), 50, "vendorC unchanged");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 0, "remaining still 0");
    }

    // ---------------------------------------------------------------------
    // 7. publishAudit: owner-only, makes remaining publicly decryptable (irreversible)
    // ---------------------------------------------------------------------

    function test_publishAudit_makesRemainingPublic_andRejectsNonOwner() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        _pay(agent, vendorA, 200);
        _pay(agent, vendorB, 250);
        _pay(agent, vendorC, 100); // clamped, remaining still 50

        ICleartextACL acl = ICleartextACL(ACL_ADDRESS);
        bytes32 remainingHandle = euint64.unwrap(cap.remainingOf(agent));

        // Before publishAudit: not publicly decryptable.
        assertFalse(cap.isAudited(agent));
        assertFalse(acl.isAllowedForDecryption(remainingHandle), "remaining must be private before audit");

        // Non-owner cannot publish.
        vm.prank(agent);
        vm.expectRevert(AgentCap.NotOwner.selector);
        cap.publishAudit(agent);
        vm.prank(stranger);
        vm.expectRevert(AgentCap.NotOwner.selector);
        cap.publishAudit(agent);

        // Unfunded agent cannot be audited.
        address neverFunded = makeAddr("neverFunded");
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentCap.NotFunded.selector, neverFunded));
        cap.publishAudit(neverFunded);

        // Owner publishes the current remaining snapshot.
        vm.prank(owner);
        cap.publishAudit(agent);

        assertTrue(cap.isAudited(agent));
        assertTrue(acl.isAllowedForDecryption(remainingHandle), "remaining publicly decryptable after audit");
        assertEq(decryptPublic(cap.remainingOf(agent)), 50, "public decrypt of remaining = 50");

        // Publishing the same snapshot again reverts (already public).
        vm.prank(owner);
        vm.expectRevert(AgentCap.AlreadyPublished.selector);
        cap.publishAudit(agent);

        // A later payment creates a NEW remaining handle, which is private again until published.
        _pay(agent, vendorC, 10);
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 40);
        assertFalse(cap.isAudited(agent), "new remaining handle is private again");
        assertTrue(acl.isAllowedForDecryption(remainingHandle), "old snapshot stays public forever (irreversible)");
    }

    // ---------------------------------------------------------------------
    // 8. PaymentAttempt events are uniform: no amount, no ok/rejected flag
    // ---------------------------------------------------------------------

    function test_paymentAttemptEventsAreUniform_noAmountNoFlag() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);

        vm.recordLogs();
        _pay(agent, vendorA, 200); // approved
        _pay(agent, vendorC, 100); // rejected / clamped
        Vm.Log[] memory logs = vm.getRecordedLogs();

        uint256 attempts;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics.length > 0 && logs[i].topics[0] == PAYMENT_ATTEMPT_TOPIC) {
                attempts++;
                assertEq(logs[i].topics.length, 4, "topic0 + 3 indexed args only");
                assertEq(logs[i].data.length, 0, "no amount and no ok flag in event data");
                assertEq(logs[i].emitter, address(cap));
            }
        }
        assertEq(attempts, 2, "both approved and clamped attempts emit PaymentAttempt");
    }
}
