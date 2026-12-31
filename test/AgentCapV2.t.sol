// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Vm} from "forge-std/Vm.sol";
import {ebool, externalEuint64, euint64} from "encrypted-types/EncryptedTypes.sol";
import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {ACL_ADDRESS, ICleartextACL} from "@fhevm/forge/_host/ForgeFhevmDeploy.sol";
import {AgentCapV2} from "../src/AgentCapV2.sol";
import {MockCUSDCTest} from "../src/mocks/MockCUSDCTest.sol";
import {ReentrantTokenTest} from "../src/mocks/ReentrantTokenTest.sol";

/// @notice Foundry tests for AgentCapV2 on the in-memory FHEVM stack (cleartext execution with real
///         handle/ACL semantics). Amounts are raw euint64 units (500 = $500 in this demo; with the
///         real cUSDCMock, 6-decimals base units are used).
contract AgentCapV2Test is TestFhevm {
    AgentCapV2 internal cap;
    MockCUSDCTest internal token;

    address internal owner;
    address internal agent;
    address internal stranger;
    address internal vendorA;
    address internal vendorB;
    address internal vendorC;

    bytes32 internal constant PAYMENT_ATTEMPT_TOPIC = keccak256("PaymentAttempt(uint256,address,address)");
    bytes32 internal constant BUDGET_SET_TOPIC = keccak256("BudgetSet(address,bytes32,uint256)");
    bytes32 internal constant TOP_UP_TOPIC = keccak256("TopUp(address,bytes32,uint256)");
    bytes32 internal constant REMAINING_WITHDRAWN_TOPIC = keccak256("RemainingWithdrawn(address,bytes32)");
    bytes32 internal constant AUDIT_PUBLISHED_TOPIC = keccak256("AuditPublished(address,bytes32)");

    function setUp() public override {
        super.setUp();
        owner = vm.createWallet("owner").addr;
        agent = vm.createWallet("agent").addr;
        stranger = vm.createWallet("stranger").addr;
        vendorA = vm.createWallet("vendorA").addr;
        vendorB = vm.createWallet("vendorB").addr;
        vendorC = vm.createWallet("vendorC").addr;

        token = new MockCUSDCTest();
        cap = new AgentCapV2(address(token), owner);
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

    function _topUp(address who, uint64 amount) internal {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(amount, address(cap), owner);
        vm.prank(owner);
        cap.topUp(who, enc, proof);
    }

    function _pay(address who, address vendor, uint64 amount) internal returns (uint256 id) {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(amount, address(cap), who);
        vm.prank(who);
        cap.pay(vendor, enc, proof);
        id = cap.paymentCount();
    }

    function _withdraw(address who) internal returns (euint64) {
        vm.prank(owner);
        return cap.withdrawRemaining(who);
    }

    /// @notice External wrapper so a test can try/catch a user-decrypt attempt.
    function decryptAs(euint64 handle, address contractAddr, string memory walletLabel)
        external
        returns (uint64)
    {
        return decrypt(handle, contractAddr, walletLabel);
    }

    function decryptBoolAs(ebool handle, address contractAddr, string memory walletLabel)
        external
        returns (bool)
    {
        return decrypt(handle, contractAddr, walletLabel);
    }

    // ---------------------------------------------------------------------
    // 1. setBudget: initial state, events, owner pull
    // ---------------------------------------------------------------------

    function test_setBudget_initializesActiveSlot() public {
        _mintAndApproveOwner(1_000);

        vm.recordLogs();
        _setBudget(agent, 500);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(uint8(cap.statusOf(agent)), uint8(AgentCapV2.AgentStatus.Active), "status Active");
        assertTrue(cap.isFunded(agent));
        assertTrue(cap.isActive(agent));
        assertEq(cap.epochOf(agent), 1, "epoch 1");
        assertEq(cap.paymentCount(), 0);
        assertEq(cap.lastPaymentIdOf(agent), 0);

        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 500, "budget 500");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 0, "spent 0");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 500, "remaining 500");
        assertFalse(decrypt(cap.lastOkOf(agent), address(cap), "owner"), "lastOk initialized false");
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 500, "owner pulled 500");

        bool sawBudgetSet;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics.length > 0 && logs[i].topics[0] == BUDGET_SET_TOPIC) {
                sawBudgetSet = true;
                assertEq(logs[i].emitter, address(cap));
                assertEq(logs[i].topics[1], bytes32(uint256(uint160(agent))), "indexed agent");
                assertEq(logs[i].topics[2], bytes32(uint256(1)), "indexed epoch");
            }
        }
        assertTrue(sawBudgetSet, "BudgetSet emitted");
    }

    function test_setBudget_rejectsSecondCallWhileActive_andNonOwner_andZeroAgent() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);

        (externalEuint64 enc, bytes memory proof) = encryptUint64(200, address(cap), owner);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.BudgetAlreadySet.selector, agent));
        cap.setBudget(agent, enc, proof);
        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 500, "budget unchanged");

        // Non-owner cannot set budgets.
        (externalEuint64 encA, bytes memory proofA) = encryptUint64(100, address(cap), agent);
        vm.prank(agent);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.setBudget(agent, encA, proofA);
        (externalEuint64 encS, bytes memory proofS) = encryptUint64(100, address(cap), stranger);
        vm.prank(stranger);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.setBudget(agent, encS, proofS);

        // Zero agent address is rejected.
        (externalEuint64 encZ, bytes memory proofZ) = encryptUint64(100, address(cap), owner);
        vm.prank(owner);
        vm.expectRevert(AgentCapV2.ZeroAddress.selector);
        cap.setBudget(address(0), encZ, proofZ);

        // Constructor rejects zero inputs.
        vm.expectRevert(AgentCapV2.ZeroAddress.selector);
        new AgentCapV2(address(0), owner);
        vm.expectRevert(AgentCapV2.ZeroAddress.selector);
        new AgentCapV2(address(token), address(0));
    }

    // ---------------------------------------------------------------------
    // 2. topUp
    // ---------------------------------------------------------------------

    function test_topUp_addsBudget_preservesSpentAndHistory() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 300);
        uint256 p1 = _pay(agent, vendorA, 100);
        assertEq(p1, 1);
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "agent"), "pay 100 ok");

        vm.recordLogs();
        _topUp(agent, 200);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 500, "budget 300+200");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 100, "spent preserved 100");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 400, "remaining 300-100+200");
        assertEq(cap.paymentCount(), 1, "payment history preserved");
        assertTrue(decrypt(cap.paymentOkOf(1), address(cap), "agent"), "payment 1 ok flag preserved");
        assertEq(cap.lastPaymentIdOf(agent), 1, "lastPaymentId preserved");
        assertTrue(decrypt(cap.lastOkOf(agent), address(cap), "owner"), "lastOk preserved true");
        assertEq(cap.epochOf(agent), 1, "epoch unchanged by topUp");
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 500, "owner pulled 300+200");

        // The topped-up budget is spendable.
        uint256 p2 = _pay(agent, vendorB, 400);
        assertTrue(decrypt(cap.paymentOkOf(p2), address(cap), "agent"), "pay 400 ok after topUp");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 0, "remaining 0 after spending all");

        bool sawTopUp;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics.length > 0 && logs[i].topics[0] == TOP_UP_TOPIC) {
                sawTopUp = true;
                assertEq(logs[i].emitter, address(cap));
                assertEq(logs[i].topics[1], bytes32(uint256(uint160(agent))));
            }
        }
        assertTrue(sawTopUp, "TopUp emitted");
    }

    function test_topUp_revertsWhenUnfundedOrWithdrawn_andOnlyOwner() public {
        _mintAndApproveOwner(1_000);

        // Unfunded slot.
        (externalEuint64 enc, bytes memory proof) = encryptUint64(100, address(cap), owner);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.NotFunded.selector, agent));
        cap.topUp(agent, enc, proof);

        _setBudget(agent, 500);

        // Non-owner cannot top up.
        (externalEuint64 encA, bytes memory proofA) = encryptUint64(100, address(cap), agent);
        vm.prank(agent);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.topUp(agent, encA, proofA);
        (externalEuint64 encS, bytes memory proofS) = encryptUint64(100, address(cap), stranger);
        vm.prank(stranger);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.topUp(agent, encS, proofS);

        // After withdrawal the slot is closed: topUp reverts clearly, budget untouched.
        _withdraw(agent);
        (externalEuint64 encW, bytes memory proofW) = encryptUint64(100, address(cap), owner);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.AgentWithdrawn.selector, agent));
        cap.topUp(agent, encW, proofW);
        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 500, "budget unchanged after rejected topUp");
    }

    // ---------------------------------------------------------------------
    // 3. Core flow: 500 -> pay 200 -> pay 250 -> pay 100 clamped to 0
    // ---------------------------------------------------------------------

    function test_coreFlow_budget500_pay200_pay250_pay100ClampedToZero() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);

        uint256 p1 = _pay(agent, vendorA, 200);
        assertEq(p1, 1);
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "agent"), "pay 200 ok for agent");
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "owner"), "pay 200 ok for owner");
        assertEq(decrypt(token.confidentialBalanceOf(vendorA), address(token), "vendorA"), 200, "vendorA moved");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 200, "spent after 200");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 300, "remaining after 200");
        assertEq(cap.lastPaymentIdOf(agent), 1);
        assertTrue(decrypt(cap.lastOkOf(agent), address(cap), "agent"), "lastOk true after 200");

        uint256 p2 = _pay(agent, vendorB, 250);
        assertEq(p2, 2);
        assertTrue(decrypt(cap.paymentOkOf(p2), address(cap), "agent"), "pay 250 ok");
        assertEq(decrypt(token.confidentialBalanceOf(vendorB), address(token), "vendorB"), 250, "vendorB moved");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 450, "spent after 250");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 50, "remaining after 250");

        // Pay 100 with remaining 50 -> ok=false, paid=0, NO revert.
        uint256 p3 = _pay(agent, vendorC, 100);
        assertEq(p3, 3);
        assertFalse(decrypt(cap.paymentOkOf(p3), address(cap), "agent"), "pay 100 clamped (ok=false)");
        assertFalse(decrypt(cap.paymentOkOf(p3), address(cap), "owner"), "owner also sees ok=false");
        assertFalse(decrypt(cap.lastOkOf(agent), address(cap), "owner"), "lastOk false after clamp");
        assertEq(cap.lastPaymentIdOf(agent), 3, "lastPaymentId 3");
        assertEq(decrypt(token.confidentialBalanceOf(vendorC), address(token), "vendorC"), 0, "vendorC got 0");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 450, "spent unchanged after clamp");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 50, "remaining unchanged after clamp");
    }

    function test_exactBoundarySpend_succeeds_andLeavesZeroRemaining() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        _pay(agent, vendorA, 200);
        _pay(agent, vendorB, 250);
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 50);

        uint256 p3 = _pay(agent, vendorC, 50);
        assertTrue(decrypt(cap.paymentOkOf(p3), address(cap), "agent"), "exact boundary succeeds");
        assertEq(decrypt(token.confidentialBalanceOf(vendorC), address(token), "vendorC"), 50, "vendorC got 50");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 500, "spent 500");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 0, "remaining 0");

        uint256 p4 = _pay(agent, vendorC, 1);
        assertFalse(decrypt(cap.paymentOkOf(p4), address(cap), "agent"), "any spend at 0 remaining clamps");
        assertEq(decrypt(token.confidentialBalanceOf(vendorC), address(token), "vendorC"), 50, "vendorC unchanged");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 0, "remaining still 0");
    }

    // ---------------------------------------------------------------------
    // 4. Vendor allowlist
    // ---------------------------------------------------------------------

    function test_allowlist_blocksNonAllowlistedVendor_andAllowsListed() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);

        // Enforcement is off by default: any vendor is payable.
        uint256 p0 = _pay(agent, vendorB, 10);
        assertTrue(decrypt(cap.paymentOkOf(p0), address(cap), "agent"), "pay 10 ok with allowlist off");

        // Owner configures the allowlist: only vendorA, enforced.
        vm.prank(owner);
        cap.setVendorAllowed(agent, vendorA, true);
        assertTrue(cap.isVendorAllowed(agent, vendorA));
        assertFalse(cap.isVendorAllowed(agent, vendorB));
        assertFalse(cap.isAllowlistEnforced(agent));

        vm.recordLogs();
        vm.prank(owner);
        cap.setEnforceAllowlist(agent, true);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool sawEnforceEvent;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics.length > 0) {
                // AllowlistEnforcementUpdated(address indexed agent, bool enforced)
                if (logs[i].topics[0] == keccak256("AllowlistEnforcementUpdated(address,bool)")) {
                    sawEnforceEvent = true;
                    assertEq(logs[i].topics[1], bytes32(uint256(uint160(agent))));
                }
            }
        }
        assertTrue(sawEnforceEvent, "AllowlistEnforcementUpdated emitted");
        assertTrue(cap.isAllowlistEnforced(agent));

        // Non-allowlisted vendor -> plaintext POLICY REVERT, no FHE work, no payment id burned.
        (externalEuint64 encB, bytes memory proofB) = encryptUint64(20, address(cap), agent);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.VendorNotAllowed.selector, vendorB));
        cap.pay(vendorB, encB, proofB);
        assertEq(cap.paymentCount(), 1, "reverted policy pay does not consume a payment id");

        // Allowlisted vendor -> approved.
        uint256 p1 = _pay(agent, vendorA, 50);
        assertEq(p1, 2);
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "agent"), "allowlisted vendorA ok");
        assertEq(decrypt(token.confidentialBalanceOf(vendorA), address(token), "vendorA"), 50, "vendorA got 50");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 60, "spent 10+50");

        // Remove vendorA -> now blocked again.
        vm.prank(owner);
        cap.setVendorAllowed(agent, vendorA, false);
        (externalEuint64 encA, bytes memory proofA) = encryptUint64(5, address(cap), agent);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.VendorNotAllowed.selector, vendorA));
        cap.pay(vendorA, encA, proofA);

        // Disable enforcement -> vendorB is payable again.
        vm.prank(owner);
        cap.setEnforceAllowlist(agent, false);
        uint256 p2 = _pay(agent, vendorB, 5);
        assertTrue(decrypt(cap.paymentOkOf(p2), address(cap), "agent"), "vendorB ok once enforcement is off");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 65, "spent 65");

        // Policy revert on an allowlisted vendor still does NOT skip the encrypted overspend clamp:
        // enforcing + allowlisting vendorA, then paying 1000 (way over remaining) clamps to 0, no revert.
        vm.prank(owner);
        cap.setVendorAllowed(agent, vendorA, true);
        vm.prank(owner);
        cap.setEnforceAllowlist(agent, true);
        uint256 p3 = _pay(agent, vendorA, 1_000);
        assertFalse(decrypt(cap.paymentOkOf(p3), address(cap), "agent"), "overspend to allowlisted vendor clamps");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 435, "remaining 500-65");
    }

    function test_allowlist_onlyOwner_andValidation() public {
        vm.prank(agent);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.setVendorAllowed(agent, vendorA, true);
        vm.prank(stranger);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.setVendorAllowed(agent, vendorA, true);

        vm.prank(agent);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.setEnforceAllowlist(agent, true);
        vm.prank(stranger);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.setEnforceAllowlist(agent, true);

        vm.prank(owner);
        vm.expectRevert(AgentCapV2.ZeroAddress.selector);
        cap.setVendorAllowed(address(0), vendorA, true);
        vm.prank(owner);
        vm.expectRevert(AgentCapV2.ZeroAddress.selector);
        cap.setVendorAllowed(agent, address(0), true);
        vm.prank(owner);
        vm.expectRevert(AgentCapV2.InvalidVendor.selector);
        cap.setVendorAllowed(agent, address(cap), true);
        vm.prank(owner);
        vm.expectRevert(AgentCapV2.ZeroAddress.selector);
        cap.setEnforceAllowlist(address(0), true);

        // Allowlist can be configured before the agent is funded.
        vm.prank(owner);
        cap.setVendorAllowed(agent, vendorA, true);
        vm.prank(owner);
        cap.setEnforceAllowlist(agent, true);
        assertTrue(cap.isVendorAllowed(agent, vendorA));

        // Even with enforcement on, an unfunded caller still fails with NotAssignedAgent first.
        (externalEuint64 enc, bytes memory proof) = encryptUint64(5, address(cap), agent);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.NotAssignedAgent.selector, agent));
        cap.pay(vendorB, enc, proof);
    }

    // ---------------------------------------------------------------------
    // 5. withdrawRemaining
    // ---------------------------------------------------------------------

    function test_withdrawRemaining_returnsUnspent_toOwner_andZerosRemaining() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        _pay(agent, vendorA, 200);
        _pay(agent, vendorB, 250);
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 50);
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 500, "owner 500 before withdraw");

        vm.recordLogs();
        euint64 withdrawn = _withdraw(agent);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        // The returned handle is the pre-withdraw remaining (50) and the owner got it.
        assertEq(decrypt(withdrawn, address(cap), "owner"), 50, "withdrawn handle = 50");
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 550, "owner 550 after withdraw");

        // Slot is closed and remaining is an encrypted zero.
        assertEq(uint8(cap.statusOf(agent)), uint8(AgentCapV2.AgentStatus.Withdrawn), "status Withdrawn");
        assertTrue(cap.isFunded(agent), "still funded (history kept)");
        assertFalse(cap.isActive(agent), "no longer Active");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 0, "remaining zeroed");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 450, "spent history kept");
        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 500, "budget history kept");

        bool sawWithdraw;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics.length > 0 && logs[i].topics[0] == REMAINING_WITHDRAWN_TOPIC) {
                sawWithdraw = true;
                assertEq(logs[i].topics[1], bytes32(uint256(uint160(agent))));
            }
        }
        assertTrue(sawWithdraw, "RemainingWithdrawn emitted");

        // Second withdraw reverts — no double withdrawal.
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.AgentWithdrawn.selector, agent));
        cap.withdrawRemaining(agent);
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 550, "owner still 550");

        // Closed slot cannot pay or be topped up.
        (externalEuint64 enc, bytes memory proof) = encryptUint64(1, address(cap), agent);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.AgentNotActive.selector, agent));
        cap.pay(vendorC, enc, proof);

        // The agent still cannot decrypt remaining (ACL unchanged: owner + contract only).
        ICleartextACL acl = ICleartextACL(ACL_ADDRESS);
        assertFalse(acl.isAllowed(euint64.unwrap(cap.remainingOf(agent)), agent), "agent not allowed on zero handle");
    }

    function test_withdrawRemaining_onlyOwner_andUnfunded() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.NotFunded.selector, agent));
        cap.withdrawRemaining(agent);

        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);

        vm.prank(agent);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.withdrawRemaining(agent);
        vm.prank(stranger);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.withdrawRemaining(agent);
        assertTrue(cap.isActive(agent), "still Active after rejected withdraws");
    }

    function test_withdrawRemaining_onZeroRemaining_andAfterAudit_thenPublishZero() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 100);
        _pay(agent, vendorA, 30);

        // Publish audit snapshot (70), then withdraw.
        vm.prank(owner);
        cap.publishAudit(agent);
        bytes32 snapshot = euint64.unwrap(cap.remainingOf(agent));
        assertEq(decryptPublic(cap.remainingOf(agent)), 70, "audit snapshot 70");

        euint64 withdrawn = _withdraw(agent);
        assertEq(decrypt(withdrawn, address(cap), "owner"), 70, "withdrew 70");
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 970, "owner 1000-100+70");
        assertFalse(cap.isAudited(agent), "new zero remaining handle is private");

        // Old snapshot stays public forever (ACL grants are irreversible).
        ICleartextACL acl = ICleartextACL(ACL_ADDRESS);
        assertTrue(acl.isAllowedForDecryption(snapshot), "old snapshot remains public");

        // Publishing after withdrawal reveals remaining = 0 as the closing audit.
        vm.prank(owner);
        cap.publishAudit(agent);
        assertTrue(cap.isAudited(agent), "withdrawn zero remaining is audited");
        assertEq(decryptPublic(cap.remainingOf(agent)), 0, "public remaining = 0 after withdraw");

        vm.prank(owner);
        vm.expectRevert(AgentCapV2.AlreadyPublished.selector);
        cap.publishAudit(agent);

        // Withdrawing an already-zero remaining is a no-op transfer of 0 in a new epoch, then re-open.
        _setBudget(agent, 40); // new epoch: remaining 40
        _pay(agent, vendorB, 40); // remaining 0
        euint64 zeroWithdraw = _withdraw(agent);
        assertEq(decrypt(zeroWithdraw, address(cap), "owner"), 0, "withdrew 0");
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 930, "owner 970 - 40 (new epoch budget)");
    }

    function test_newEpochAfterWithdraw_setBudgetResetsSpent_keepsPaymentHistory() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        uint256 p1 = _pay(agent, vendorA, 200);
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "agent"), "payment 1 ok");
        _withdraw(agent); // returns 300

        _setBudget(agent, 100); // new epoch on the Withdrawn slot

        assertEq(cap.epochOf(agent), 2, "epoch 2");
        assertEq(uint8(cap.statusOf(agent)), uint8(AgentCapV2.AgentStatus.Active), "Active again");
        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 100, "new budget 100");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 0, "spent reset");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 100, "remaining 100");
        assertEq(cap.paymentCount(), 1, "payment log kept");
        assertTrue(decrypt(cap.paymentOkOf(1), address(cap), "agent"), "payment 1 flag still readable");
        assertEq(cap.lastPaymentIdOf(agent), 0, "epoch starts with no last payment");
        assertFalse(decrypt(cap.lastOkOf(agent), address(cap), "owner"), "lastOk reset to false");

        uint256 p2 = _pay(agent, vendorC, 100);
        assertEq(p2, 2, "payment ids keep counting");
        assertTrue(decrypt(cap.paymentOkOf(p2), address(cap), "agent"), "pay 100 ok in new epoch");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 0, "remaining 0");
    }

    // ---------------------------------------------------------------------
    // 6. publishAudit
    // ---------------------------------------------------------------------

    function test_publishAudit_makesRemainingPublic_andRejectsNonOwner() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        _pay(agent, vendorA, 200);
        _pay(agent, vendorB, 250);
        _pay(agent, vendorC, 100); // clamped, remaining still 50

        ICleartextACL acl = ICleartextACL(ACL_ADDRESS);
        bytes32 remainingHandle = euint64.unwrap(cap.remainingOf(agent));

        assertFalse(cap.isAudited(agent));
        assertFalse(acl.isAllowedForDecryption(remainingHandle), "remaining private before audit");

        vm.prank(agent);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.publishAudit(agent);
        vm.prank(stranger);
        vm.expectRevert(AgentCapV2.NotOwner.selector);
        cap.publishAudit(agent);

        address neverFunded = makeAddr("neverFunded");
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.NotFunded.selector, neverFunded));
        cap.publishAudit(neverFunded);

        vm.recordLogs();
        vm.prank(owner);
        cap.publishAudit(agent);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        bool sawAuditEvent;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics.length > 0 && logs[i].topics[0] == AUDIT_PUBLISHED_TOPIC) {
                sawAuditEvent = true;
                assertEq(logs[i].topics[1], bytes32(uint256(uint160(agent))));
            }
        }
        assertTrue(sawAuditEvent, "AuditPublished emitted");

        assertTrue(cap.isAudited(agent));
        assertTrue(acl.isAllowedForDecryption(remainingHandle), "remaining public after audit");
        assertEq(decryptPublic(cap.remainingOf(agent)), 50, "public decrypt remaining = 50");

        vm.prank(owner);
        vm.expectRevert(AgentCapV2.AlreadyPublished.selector);
        cap.publishAudit(agent);

        // A later payment creates a NEW remaining handle, private again until published.
        _pay(agent, vendorC, 10);
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 40);
        assertFalse(cap.isAudited(agent), "new remaining handle is private again");
        assertTrue(acl.isAllowedForDecryption(remainingHandle), "old snapshot stays public forever");

        // A topUp also creates a NEW private remaining handle; the old snapshot stays public.
        _topUp(agent, 100);
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 140);
        assertFalse(cap.isAudited(agent), "topped-up remaining is private again");

        vm.prank(owner);
        cap.publishAudit(agent);
        assertEq(decryptPublic(cap.remainingOf(agent)), 140, "public decrypt remaining = 140 after topUp");
    }

    // ---------------------------------------------------------------------
    // 7. ACL / decrypt permissions
    // ---------------------------------------------------------------------

    function test_acl_and_decrypt_permissions() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        _pay(agent, vendorA, 200);
        _pay(agent, vendorB, 250);
        _pay(agent, vendorC, 100); // clamped

        ICleartextACL acl = ICleartextACL(ACL_ADDRESS);
        euint64 budgetH = cap.budgetOf(agent);
        euint64 spentH = cap.spentOf(agent);
        euint64 remainingH = cap.remainingOf(agent);
        ebool ok1H = cap.paymentOkOf(1);
        ebool ok2H = cap.paymentOkOf(2);
        ebool ok3H = cap.paymentOkOf(3);
        ebool lastOkH = cap.lastOkOf(agent);

        // budget / spent / remaining: owner + contract only.
        assertTrue(acl.isAllowed(euint64.unwrap(budgetH), owner), "owner allowed on budget");
        assertTrue(acl.isAllowed(euint64.unwrap(spentH), owner), "owner allowed on spent");
        assertTrue(acl.isAllowed(euint64.unwrap(remainingH), owner), "owner allowed on remaining");
        assertFalse(acl.isAllowed(euint64.unwrap(budgetH), agent), "agent NOT allowed on budget");
        assertFalse(acl.isAllowed(euint64.unwrap(spentH), agent), "agent NOT allowed on spent");
        assertFalse(acl.isAllowed(euint64.unwrap(remainingH), agent), "agent NOT allowed on remaining");
        assertFalse(acl.isAllowed(euint64.unwrap(budgetH), stranger), "stranger NOT allowed on budget");
        assertFalse(acl.isAllowed(euint64.unwrap(spentH), stranger), "stranger NOT allowed on spent");
        assertFalse(acl.isAllowed(euint64.unwrap(remainingH), stranger), "stranger NOT allowed on remaining");

        // ok flags: agent + owner only (never stranger).
        bytes32[3] memory okHandles = [ebool.unwrap(ok1H), ebool.unwrap(ok2H), ebool.unwrap(ok3H)];
        for (uint256 i = 0; i < 3; i++) {
            assertTrue(acl.isAllowed(okHandles[i], agent), "agent allowed on ok flag");
            assertTrue(acl.isAllowed(okHandles[i], owner), "owner allowed on ok flag");
            assertFalse(acl.isAllowed(okHandles[i], stranger), "stranger NOT allowed on ok flag");
        }
        assertTrue(acl.isAllowed(ebool.unwrap(lastOkH), agent), "agent allowed on lastOk");
        assertTrue(acl.isAllowed(ebool.unwrap(lastOkH), owner), "owner allowed on lastOk");
        assertFalse(acl.isAllowed(ebool.unwrap(lastOkH), stranger), "stranger NOT allowed on lastOk");

        // Owner decrypts everything.
        assertEq(decrypt(budgetH, address(cap), "owner"), 500, "owner decrypts budget");
        assertEq(decrypt(spentH, address(cap), "owner"), 450, "owner decrypts spent");
        assertEq(decrypt(remainingH, address(cap), "owner"), 50, "owner decrypts remaining");
        assertFalse(decrypt(lastOkH, address(cap), "owner"), "owner decrypts lastOk=false");
        assertTrue(decrypt(ok1H, address(cap), "owner"), "owner ok1");
        assertTrue(decrypt(ok2H, address(cap), "owner"), "owner ok2");
        assertFalse(decrypt(ok3H, address(cap), "owner"), "owner ok3");

        // Agent decrypts only its ok flags.
        assertTrue(decrypt(ok1H, address(cap), "agent"), "agent ok1");
        assertTrue(decrypt(ok2H, address(cap), "agent"), "agent ok2");
        assertFalse(decrypt(ok3H, address(cap), "agent"), "agent ok3");
        assertFalse(decrypt(lastOkH, address(cap), "agent"), "agent lastOk=false");

        // A real decrypt attempt as a stranger / agent on private handles must fail (ACL rejection).
        try this.decryptAs(remainingH, address(cap), "stranger") returns (uint64 v) {
            fail(string.concat("stranger decrypted remaining: ", vm.toString(v)));
        } catch {}
        try this.decryptAs(remainingH, address(cap), "agent") returns (uint64 v) {
            fail(string.concat("agent decrypted remaining: ", vm.toString(v)));
        } catch {}
        try this.decryptAs(budgetH, address(cap), "agent") returns (uint64 v) {
            fail(string.concat("agent decrypted budget: ", vm.toString(v)));
        } catch {}
        try this.decryptAs(spentH, address(cap), "stranger") returns (uint64 v) {
            fail(string.concat("stranger decrypted spent: ", vm.toString(v)));
        } catch {}
        // Stranger cannot decrypt ok flags either.
        try this.decryptBoolAs(ok1H, address(cap), "stranger") returns (bool v) {
            fail(string.concat("stranger decrypted ok1: ", vm.toString(v)));
        } catch {}
    }

    // ---------------------------------------------------------------------
    // 8. PaymentAttempt events are uniform: no amount, no ok/rejected flag
    // ---------------------------------------------------------------------

    function test_paymentAttemptEventsAreUniform_noAmountNoFlag() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);

        vm.recordLogs();
        _pay(agent, vendorA, 200); // approved
        _pay(agent, vendorC, 1_000); // rejected / clamped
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

    function test_allowlistPolicyRevert_emitsNoPaymentAttempt() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        vm.prank(owner);
        cap.setVendorAllowed(agent, vendorA, true);
        vm.prank(owner);
        cap.setEnforceAllowlist(agent, true);

        (externalEuint64 enc, bytes memory proof) = encryptUint64(10, address(cap), agent);
        vm.recordLogs();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.VendorNotAllowed.selector, vendorB));
        cap.pay(vendorB, enc, proof);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics.length > 0) {
                assertTrue(logs[i].topics[0] != PAYMENT_ATTEMPT_TOPIC, "no PaymentAttempt on policy revert");
            }
        }
        assertEq(cap.paymentCount(), 0, "no id consumed");
    }

    // ---------------------------------------------------------------------
    // 9. Reentrancy: malicious token re-enters from inside confidentialTransfer*
    // ---------------------------------------------------------------------

    function _deployReentrantCap() internal returns (ReentrantTokenTest rtoken, AgentCapV2 rcap) {
        rtoken = new ReentrantTokenTest();
        rcap = new AgentCapV2(address(rtoken), owner);
        rtoken.mint(owner, 1_000);
        vm.prank(owner);
        rtoken.setOperator(address(rcap), type(uint48).max);
    }

    function test_reentrancy_pay_blockedByGuard() public {
        (ReentrantTokenTest rtoken, AgentCapV2 rcap) = _deployReentrantCap();
        address tokenAgent = address(rtoken); // the malicious token contract IS the agent

        (externalEuint64 encBudget, bytes memory proofBudget) = encryptUint64(500, address(rcap), owner);
        vm.prank(owner);
        rcap.setBudget(tokenAgent, encBudget, proofBudget);

        // Inner re-entrant call: pay(vendorB, 50) from the agent slot (msg.sender == token).
        (externalEuint64 innerEnc, bytes memory innerProof) = encryptUint64(50, address(rcap), tokenAgent);
        rtoken.arm(
            address(rcap),
            abi.encodeWithSelector(AgentCapV2.pay.selector, vendorB, innerEnc, innerProof)
        );

        // Outer call: the token (funded agent) pays vendorA 100 and the token re-enters mid-transfer.
        (externalEuint64 enc, bytes memory proof) = encryptUint64(100, address(rcap), tokenAgent);
        vm.prank(tokenAgent);
        uint256 id = rcap.pay(vendorA, enc, proof);

        assertTrue(rtoken.reentryAttempted(), "re-entrant call was attempted");
        assertFalse(rtoken.reentrySucceeded(), "re-entrant call MUST fail");
        assertEq(
            bytes4(rtoken.reentryResult()),
            AgentCapV2.ReentrancyGuardReentrantCall.selector,
            "re-entry rejected by nonReentrant guard"
        );

        // Only the outer payment was accounted, exactly once.
        assertEq(id, 1, "outer payment id 1");
        assertEq(rcap.paymentCount(), 1, "re-entry did not create a payment");
        assertEq(decrypt(rcap.spentOf(tokenAgent), address(rcap), "owner"), 100, "spent counted once");
        assertEq(decrypt(rcap.remainingOf(tokenAgent), address(rcap), "owner"), 400, "remaining 400");
        assertTrue(decrypt(rcap.paymentOkOf(1), address(rcap), "owner"), "payment 1 ok");
        assertEq(decrypt(rtoken.confidentialBalanceOf(vendorA), address(rtoken), "vendorA"), 100, "vendorA got 100");
    }

    function test_reentrancy_setBudget_blockedByGuard() public {
        (ReentrantTokenTest rtoken, AgentCapV2 rcap) = _deployReentrantCap();

        // Inner re-entrant call during setBudget's confidentialTransferFrom: another setBudget.
        (externalEuint64 enc1, bytes memory proof1) = encryptUint64(100, address(rcap), owner);
        rtoken.arm(
            address(rcap),
            abi.encodeWithSelector(AgentCapV2.setBudget.selector, agent, enc1, proof1)
        );

        (externalEuint64 enc, bytes memory proof) = encryptUint64(500, address(rcap), owner);
        vm.prank(owner);
        rcap.setBudget(agent, enc, proof);

        assertTrue(rtoken.reentryAttempted(), "re-entrant setBudget attempted");
        assertFalse(rtoken.reentrySucceeded(), "re-entrant setBudget MUST fail");
        assertEq(
            bytes4(rtoken.reentryResult()),
            AgentCapV2.ReentrancyGuardReentrantCall.selector,
            "re-entry rejected by nonReentrant guard"
        );
        assertEq(rcap.epochOf(agent), 1, "only one epoch opened");
        assertEq(decrypt(rcap.budgetOf(agent), address(rcap), "owner"), 500, "budget is the outer 500");
    }

    function test_reentrancy_topUp_blockedByGuard() public {
        (ReentrantTokenTest rtoken, AgentCapV2 rcap) = _deployReentrantCap();

        (externalEuint64 encBudget, bytes memory proofBudget) = encryptUint64(300, address(rcap), owner);
        vm.prank(owner);
        rcap.setBudget(agent, encBudget, proofBudget);

        // Inner re-entrant call during topUp's pull: a second topUp.
        (externalEuint64 enc2, bytes memory proof2) = encryptUint64(100, address(rcap), owner);
        rtoken.arm(address(rcap), abi.encodeWithSelector(AgentCapV2.topUp.selector, agent, enc2, proof2));

        (externalEuint64 enc, bytes memory proof) = encryptUint64(200, address(rcap), owner);
        vm.prank(owner);
        rcap.topUp(agent, enc, proof);

        assertTrue(rtoken.reentryAttempted(), "re-entrant topUp attempted");
        assertFalse(rtoken.reentrySucceeded(), "re-entrant topUp MUST fail");
        assertEq(
            bytes4(rtoken.reentryResult()),
            AgentCapV2.ReentrancyGuardReentrantCall.selector,
            "re-entry rejected by nonReentrant guard"
        );
        assertEq(decrypt(rcap.budgetOf(agent), address(rcap), "owner"), 500, "budget 300+200 only");
        assertEq(decrypt(rcap.remainingOf(agent), address(rcap), "owner"), 500, "remaining 500 only");
    }

    function test_reentrancy_withdrawRemaining_blockedByGuard() public {
        (ReentrantTokenTest rtoken, AgentCapV2 rcap) = _deployReentrantCap();

        (externalEuint64 encBudget, bytes memory proofBudget) = encryptUint64(500, address(rcap), owner);
        vm.prank(owner);
        rcap.setBudget(agent, encBudget, proofBudget);
        (externalEuint64 encPay, bytes memory proofPay) = encryptUint64(100, address(rcap), agent);
        vm.prank(agent);
        rcap.pay(vendorA, encPay, proofPay); // remaining 400

        // Inner re-entrant call during withdraw's transfer: another withdrawRemaining.
        rtoken.arm(address(rcap), abi.encodeWithSelector(AgentCapV2.withdrawRemaining.selector, agent));

        vm.prank(owner);
        euint64 withdrawn = rcap.withdrawRemaining(agent);

        assertTrue(rtoken.reentryAttempted(), "re-entrant withdraw attempted");
        assertFalse(rtoken.reentrySucceeded(), "re-entrant withdraw MUST fail");
        assertEq(
            bytes4(rtoken.reentryResult()),
            AgentCapV2.ReentrancyGuardReentrantCall.selector,
            "re-entry rejected by nonReentrant guard"
        );
        assertEq(decrypt(withdrawn, address(rcap), "owner"), 400, "withdrawn 400");
        assertEq(decrypt(rcap.remainingOf(agent), address(rcap), "owner"), 0, "remaining zeroed");
        assertEq(decrypt(rtoken.confidentialBalanceOf(owner), address(rtoken), "owner"), 900, "owner 1000-500+400");
    }

    // ---------------------------------------------------------------------
    // 10. Boundary tests: zero amounts, invalid input proofs, operator revocation, multi-topUp
    // ---------------------------------------------------------------------

    function test_zeroAmountPayment_succeeds_andMovesZero() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);

        vm.recordLogs();
        uint256 p1 = _pay(agent, vendorA, 0);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(p1, 1, "zero payment consumes an id");
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "agent"), "0 <= remaining -> ok=true");
        assertEq(decrypt(token.confidentialBalanceOf(vendorA), address(token), "vendorA"), 0, "vendorA moved 0");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 0, "spent unchanged");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 500, "remaining unchanged");
        assertTrue(decrypt(cap.lastOkOf(agent), address(cap), "owner"), "lastOk true");

        uint256 attempts;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics.length > 0 && logs[i].topics[0] == PAYMENT_ATTEMPT_TOPIC) attempts++;
        }
        assertEq(attempts, 1, "zero payment emits the same uniform PaymentAttempt");
    }

    function test_pay_revertsOnInvalidVendor_zeroAndContract() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);

        (externalEuint64 enc1, bytes memory proof1) = encryptUint64(10, address(cap), agent);
        vm.prank(agent);
        vm.expectRevert(AgentCapV2.InvalidVendor.selector);
        cap.pay(address(0), enc1, proof1);

        (externalEuint64 enc2, bytes memory proof2) = encryptUint64(10, address(cap), agent);
        vm.prank(agent);
        vm.expectRevert(AgentCapV2.InvalidVendor.selector);
        cap.pay(address(cap), enc2, proof2);

        assertEq(cap.paymentCount(), 0, "no id consumed by invalid vendor");
    }

    function test_inputProof_boundToWrongContract_reverts() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        AgentCapV2 otherCap = new AgentCapV2(address(token), owner); // different contract address

        // Proof encrypted for another contract must not be accepted by cap.pay.
        (externalEuint64 enc, bytes memory proof) = encryptUint64(100, address(otherCap), agent);
        vm.prank(agent);
        vm.expectRevert();
        cap.pay(vendorA, enc, proof);

        // Same for setBudget / topUp (proof bound to another contract).
        (externalEuint64 encB, bytes memory proofB) = encryptUint64(100, address(otherCap), owner);
        vm.prank(owner);
        vm.expectRevert();
        cap.setBudget(stranger, encB, proofB);

        (externalEuint64 encT, bytes memory proofT) = encryptUint64(100, address(otherCap), owner);
        vm.prank(owner);
        vm.expectRevert();
        cap.topUp(agent, encT, proofT);

        assertEq(cap.paymentCount(), 0, "nothing executed with a foreign proof");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 500, "remaining untouched");
    }

    function test_inputProof_boundToWrongUser_reverts() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);

        // Proof created for `stranger` but submitted by the agent.
        (externalEuint64 enc, bytes memory proof) = encryptUint64(100, address(cap), stranger);
        vm.prank(agent);
        vm.expectRevert();
        cap.pay(vendorA, enc, proof);

        // Proof created for `agent` but submitted by the owner for setBudget/topUp.
        (externalEuint64 encO, bytes memory proofO) = encryptUint64(100, address(cap), agent);
        vm.prank(owner);
        vm.expectRevert();
        cap.topUp(agent, encO, proofO);

        assertEq(cap.paymentCount(), 0, "wrong-user proof rejected");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 500, "remaining untouched");
        // The legitimate owner-bound proof still works afterwards.
        _topUp(agent, 100);
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 600, "owner-bound proof ok");
    }

    function test_topUp_multipleAccumulations() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 100);
        _topUp(agent, 50);
        _topUp(agent, 25);
        _topUp(agent, 100);
        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 275, "budget 100+50+25+100");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 275, "remaining 275");

        uint256 p1 = _pay(agent, vendorA, 200);
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "agent"), "pay 200 ok");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 75, "remaining 75");

        _topUp(agent, 125);
        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 400, "budget 400");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 200, "spent still 200");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 200, "remaining 75+125");
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 600, "owner pulled 400 total");
    }

    function test_operatorRevoked_blocksNewFunding_butLockedBudgetStillSpendsAndWithdraws() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 300);

        // Owner revokes the token-layer operator approval (setOperator(cap, 0)).
        vm.prank(owner);
        token.setOperator(address(cap), 0);
        assertFalse(token.isOperator(owner, address(cap)), "operator revoked");

        // New pulls fail: topUp reverts inside the token (UnauthorizedSpender), setBudget for a new
        // agent reverts too. No state change.
        (externalEuint64 encT, bytes memory proofT) = encryptUint64(100, address(cap), owner);
        vm.prank(owner);
        vm.expectRevert();
        cap.topUp(agent, encT, proofT);
        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 300, "budget unchanged");

        address agent2 = vm.createWallet("agent2").addr;
        (externalEuint64 encB, bytes memory proofB) = encryptUint64(100, address(cap), owner);
        vm.prank(owner);
        vm.expectRevert();
        cap.setBudget(agent2, encB, proofB);
        assertFalse(cap.isFunded(agent2), "agent2 not funded after operator revoke");

        // The already-locked budget still works: pay uses confidentialTransfer on the contract's
        // own balance (no operator approval needed).
        uint256 p1 = _pay(agent, vendorA, 100);
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "agent"), "pay ok after operator revoke");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 200, "remaining 200");

        // And the owner can still withdraw the rest (contract transfers its own balance).
        vm.prank(owner);
        euint64 w = cap.withdrawRemaining(agent);
        assertEq(decrypt(w, address(cap), "owner"), 200, "withdrew 200");
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 900, "owner 1000-300+200");
    }

    function test_operatorExpired_blocksTopUp() public {
        _mintAndApproveOwner(1_000);
        // Approve the operator only until now + 100s.
        uint48 until = uint48(vm.getBlockTimestamp() + 100);
        vm.prank(owner);
        token.setOperator(address(cap), until);
        assertTrue(token.isOperator(owner, address(cap)), "operator valid");
        _setBudget(agent, 300);

        vm.warp(vm.getBlockTimestamp() + 101);
        assertFalse(token.isOperator(owner, address(cap)), "operator expired");

        (externalEuint64 enc, bytes memory proof) = encryptUint64(100, address(cap), owner);
        vm.prank(owner);
        vm.expectRevert();
        cap.topUp(agent, enc, proof);
        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 300, "budget unchanged after expiry");
    }

    function test_allowlist_enforcedWithEmptyList_blocksAll_thenAllowOne() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 500);
        vm.prank(owner);
        cap.setEnforceAllowlist(agent, true); // no vendor allowed yet

        (externalEuint64 enc1, bytes memory proof1) = encryptUint64(10, address(cap), agent);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentCapV2.VendorNotAllowed.selector, vendorA));
        cap.pay(vendorA, enc1, proof1);

        vm.prank(owner);
        cap.setVendorAllowed(agent, vendorA, true);
        uint256 p1 = _pay(agent, vendorA, 10);
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "agent"), "allowlisted vendorA passes");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 10, "spent 10");

        // Turning enforcement off then pays a non-listed vendor without touching the list.
        vm.prank(owner);
        cap.setEnforceAllowlist(agent, false);
        uint256 p2 = _pay(agent, vendorC, 10);
        assertTrue(decrypt(cap.paymentOkOf(p2), address(cap), "agent"), "vendorC passes when enforcement off");
        assertFalse(cap.isVendorAllowed(agent, vendorC), "vendorC not on the list");
    }

    function test_budgetSetAndTopUp_eventsCarryHandleOnly_noPlaintext() public {
        _mintAndApproveOwner(1_000);

        vm.recordLogs();
        _setBudget(agent, 500);
        _topUp(agent, 250);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        uint256 budgetEvents;
        uint256 topUpEvents;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics.length == 0 || logs[i].emitter != address(cap)) continue;
            if (logs[i].topics[0] == BUDGET_SET_TOPIC) {
                budgetEvents++;
                assertEq(logs[i].data.length, 32, "BudgetSet data = handle only");
                assertTrue(uint256(abi.decode(logs[i].data, (bytes32))) != 500, "no plaintext amount in BudgetSet");
            }
            if (logs[i].topics[0] == TOP_UP_TOPIC) {
                topUpEvents++;
                assertEq(logs[i].data.length, 32, "TopUp data = handle only");
                assertTrue(uint256(abi.decode(logs[i].data, (bytes32))) != 250, "no plaintext amount in TopUp");
            }
        }
        assertEq(budgetEvents, 1, "one BudgetSet");
        assertEq(topUpEvents, 1, "one TopUp");
    }

    function test_lastOk_andLastPaymentId_trackLatestAttempt() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 100);
        assertEq(cap.lastPaymentIdOf(agent), 0, "no attempt yet");
        assertFalse(decrypt(cap.lastOkOf(agent), address(cap), "owner"), "lastOk false before any pay");

        uint256 p1 = _pay(agent, vendorA, 60);
        assertTrue(decrypt(cap.lastOkOf(agent), address(cap), "agent"), "lastOk true after approved");
        assertEq(cap.lastPaymentIdOf(agent), p1, "lastPaymentId = 1");

        uint256 p2 = _pay(agent, vendorB, 60); // clamped
        assertFalse(decrypt(cap.lastOkOf(agent), address(cap), "agent"), "lastOk false after clamp");
        assertEq(cap.lastPaymentIdOf(agent), p2, "lastPaymentId = 2");
        // The per-payment flag of the first attempt is still readable and true.
        assertTrue(decrypt(cap.paymentOkOf(p1), address(cap), "agent"), "payment 1 flag kept");
    }

    function test_thirdEpoch_afterTwoWithdraws() public {
        _mintAndApproveOwner(1_000);
        _setBudget(agent, 100); // epoch 1
        _withdraw(agent);
        _setBudget(agent, 200); // epoch 2
        _topUp(agent, 50); // 250
        _pay(agent, vendorA, 100); // remaining 150
        _withdraw(agent); // returns 150
        _setBudget(agent, 10); // epoch 3
        assertEq(cap.epochOf(agent), 3, "epoch 3");
        assertEq(decrypt(cap.budgetOf(agent), address(cap), "owner"), 10, "budget 10");
        assertEq(decrypt(cap.spentOf(agent), address(cap), "owner"), 0, "spent reset again");
        assertEq(decrypt(cap.remainingOf(agent), address(cap), "owner"), 10, "remaining 10");
        assertEq(cap.paymentCount(), 1, "payment log kept across epochs");
    }
}
