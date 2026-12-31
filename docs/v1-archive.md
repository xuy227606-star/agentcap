> **Archived v1 README — AgentCap v1 MVP (`0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0`, git tag `v1-mvp`).** This file is kept verbatim for the record. The current contract is **AgentCapV2** `0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13` — see the [main README](../README.md). Every v1 number below (8/8 tests, 10 tx, 0x9523… address) describes v1 only and is superseded by the v2 numbers in the main README.

# AgentCap — encrypted spend caps for AI agents

**BNB Chain Privacy Hackathon · Zama track: Confidential Onchain Finance**
BNB Smart Chain testnet (chain 97) · Zama FHEVM 0.14.9 · ERC-7984 `cUSDCMock` · Foundry

Repo: <https://github.com/xuy227606-star/agentcap> · Live demo (GitHub Pages): <https://xuy227606-star.github.io/agentcap/> · Contract + verified source: [`0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0`](https://testnet.bscscan.com/address/0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0#code)

## 30-second read

**Problem.** An AI agent that pays vendors needs a spending limit it cannot talk its way past. Keep that limit off-chain and it is only a promise. Put it on-chain in plaintext and everyone reads it: vendors price against the agent's remaining budget, competitors see its mandate, a watcher knows when the cap is nearly gone. A normal `require(amount <= cap)` leaks the cap, the amount, and which attempts failed.

**The rule runs on ciphertext.** The owner locks a budget as an encrypted `euint64` (`setBudget`). On every payment (`pay`) the contract computes `remaining = budget - spent`, `ok = (amount <= remaining)`, `paid = ok ? amount : 0` using `FHE.le` + `FHE.select`, then moves `paid` through ERC-7984 `confidentialTransfer`. An over-budget attempt moves an encrypted zero and **never reverts**; it emits the same `PaymentAttempt(paymentId, agent, vendor)` (4 topics, `data = 0x`) as an approved attempt. `ok` is stored encrypted per payment id, readable only by the agent and the owner. Budget, spent and remaining are decryptable by the owner only. The contract never sees a plaintext amount.

**Live, verifiable proof (BSC testnet, 2026-12-31).** 10 real transactions, every one successful: `USDCMock.mint(1000)` → `approve` → `cUSDCMock.wrap(1000)` → `setOperator(AgentCap, +30d)` → `setBudget(enc $500)` → `pay(vendorA, enc $200)` ✓ → `pay(vendorB, enc $250)` ✓ → `pay(vendorC, enc $100)` clamped to $0 → `publishAudit` → anyone public-decrypts `remaining = $50`. The owner decrypts budget `$500`, spent `$450`, remaining `$50`, `paymentOk = [true, true, false]`; the agent and a stranger are both denied `remaining` (`NotEntitledError`). Source is verified on BscScan (Exact Match) and Sourcify (`exact_match`), and Foundry is 8/8 PASS. The clamped payment's token event carries a non-zero handle with the same shape as the two approved ones — a watcher cannot tell them apart from the logs ([evidence table](#on-chain-evidence-approved-and-clamped-payments-look-the-same)).

| Deliverable | Status (2026-12-31) |
|---|---|
| Smart contract + Foundry tests | ✅ `src/AgentCap.sol` (215 lines, no proxy, immutable `token` / `owner`) · `forge test` 8/8 PASS |
| Source verification | ✅ BscScan Testnet **Source Code Verified · Exact Match** + Sourcify **`exact_match`** (`creationMatch` + `runtimeMatch`) — [details](#verified-source-code) |
| BSC testnet deployment (chain 97) | ✅ deployed 2026-12-31 07:29:54 UTC — [`0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0`](https://testnet.bscscan.com/address/0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0) · [deploy tx `0x96ac018b…bbdf1`](https://testnet.bscscan.com/tx/0x96ac018b922814c2f8470a9642107c5fd0826f153f4c5fafd04c2414114bbdf1) (block 151645178) |
| Live on-chain rehearsal | ✅ 10 real tx, all successful — [table](#live-on-chain-rehearsal-2026-12-31) · [`evidence/live-e2e-bsc-testnet.json`](evidence/live-e2e-bsc-testnet.json) |
| Live web demo on GitHub Pages | ✅ read-only live chain state + Connect Wallet (chain 97) + live encrypted tx through the Zama relayer + recorded tx table; 3-panel simulation mode kept and labelled |
| 3-minute video pitch | ❌ not recorded yet |
| X thread / article | ❌ not posted yet |
| HackQuest submission | ❌ not submitted yet · deadline 2027-01-15 23:59 UTC (2027-01-16 07:59 CST) |

## What it is

An owner locks an encrypted `cUSDCMock` budget for one AI agent. The agent attempts encrypted payments to vendors. `AgentCap.sol` enforces the spending cap **on ciphertext**:

```
remaining = budget - spent
ok        = (amount <= remaining)
paid      = ok ? amount : 0            // clamped on ciphertext — never reverts
moved     = cUSDCMock.confidentialTransfer(vendor, paid)
spent    += moved
```

An over-budget attempt moves an encrypted zero and emits the same `PaymentAttempt(paymentId, agent, vendor)` as an approved one — no amount, no approved/rejected flag. `ok` is stored encrypted per payment id (`paymentOkOf(id)`), decryptable only by the agent and the owner. All decryptions happen off-chain through the Zama relayer (EIP-712 user-decrypt / public decrypt); the contract never sees plaintext.

## Architecture

```
                 ┌────────────────────────────── Zama FHEVM (BSC testnet, chain 97) ─────────────────────────────┐
  Owner ────────▶│ setBudget(agent, encBudget, proof)  →  pulls cUSDCMock, stores euint64 budget / spent / remaining  │
  (only one      │                                                                                              │
   who decrypts) │ AgentCap.pay(vendor, encAmount, proof)                                                       │
  Agent ────────▶│   remaining = budget - spent (FHE.sub)                                                       │
                 │   ok        = (amt <= remaining) (FHE.le)                                                    │
                 │   paid      = ok ? amt : 0 (FHE.select)   ← clamp on ciphertext, never reverts              │
                 │   moved     = cUSDCMock.confidentialTransfer(vendor, paid)                                   │
                 │   spent += moved ;  remaining = budget - spent                                               │
                 │   emit PaymentAttempt(id, agent, vendor)   ← identical for approved and clamped             │
                 └───────────────┬──────────────────────────────────┬───────────────────────────────────────────┘
                                 │                                  │
                         cUSDCMock (ERC-7984)              FHEVM ACL + relayer
                         encrypted balances                  handles only on-chain; decrypt needs ACL
```

Components:
- **`AgentCap.sol`** (215 lines, no proxy, immutable `token` / `owner`) — holds one encrypted budget slot per agent address and runs the cap check in FHE.
- **`IConfidentialERC20`** — minimal ERC-7984 surface (`confidentialTransfer`, `confidentialTransferFrom`, `setOperator`). Transfers clamp at the available balance and return the amount actually moved, which is why the contract credits `moved` rather than the requested input.
- **`MockCUSDCTest`** — TEST-ONLY ERC-7984-like token with cleartext accounting for the in-memory Foundry FHEVM stack.
- **`web/`** — two modes. **Live panel** (`live.js` + `fhevm.js` + `vendor/agentcap-sdk.bundle.js`): reads the deployed contract and drives real encrypted transactions through the Zama relayer with the visitor's wallet. **Simulation mode** (`app.js`): 3-panel interactive demo (Owner / Agent / Chain Watcher) that mirrors the contract's arithmetic and ACL rules locally, no wallet needed.
- **FHEVM ACL / KMS / Relayer** — Zama's network. Handles are public, plaintext is not; decryption is gated by on-chain ACL grants (`FHE.allow`, `FHE.allowThis`) or explicit `makePubliclyDecryptable`.

## Verified source code

The deployed bytecode at `0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0` is verified in both registries; `src/AgentCap.sol` has not been modified since deployment.

| Registry | Result |
|---|---|
| **BscScan Testnet** — [`#code`](https://testnet.bscscan.com/address/0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0#code) | **Source Code Verified · Exact Match** — Contract Name `AgentCap`, Compiler `v0.8.24+commit.e11b9ed9`, Optimization `Yes with 200 runs`, EVM Version `cancun`, constructor args decoded (`token_ = 0xbD875FBC6048461f703691793049Da082CeF9e78`, `owner_ = 0x533C87207f83926afe136eE3464C2a63f87d14DC`) |
| **Sourcify** — [lookup, chain 97](https://sourcify.dev/#/lookup/0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0) | **`exact_match`** — `creationMatch: exact_match`, `runtimeMatch: exact_match`, `verifiedAt: 2026-12-31T08:14:48Z`; 8 source files published (`src/AgentCap.sol`, `src/interfaces/IConfidentialERC20.sol`, FHEVM 0.14.9 `FHE.sol` / `ZamaConfig.sol` / `Impl.sol` / `FhevmECDSA.sol` / `FheType.sol`, `EncryptedTypes.sol`) |

Verified with `forge verify-contract … --chain 97 --verifier sourcify` (free, no API key); BscScan picked the Sourcify match up automatically. One cosmetic quirk: BscScan's License field shows `-NA-`; the source header carries `// SPDX-License-Identifier: MIT`.

## On-chain evidence: approved and clamped payments look the same

The concern raised against "uniform events" is that the token's transfer event (or handle equality) might give a clamped payment away. It does not on BSC testnet. Raw logs of the three `pay` transactions (receipts and calldata in [`evidence/live-e2e-bsc-testnet.json`](evidence/live-e2e-bsc-testnet.json)):

| Field | `pay $200` (approved, id 1) | `pay $250` (approved, id 2) | `pay $100` (clamped, id 3) |
|---|---|---|---|
| tx | [`0x74db7859…bf059f08`](https://testnet.bscscan.com/tx/0x74db785959e2e59fb1df0cd39f76dc74da954d19bf5748538aba1e25bf059f08) | [`0x74a48ae5…c24dc8b9`](https://testnet.bscscan.com/tx/0x74a48ae51cc40d63968e569468ddf04d08ec1f678ed2fb3efbabdaedc24dc8b9) | [`0x13173649…987e83e3`](https://testnet.bscscan.com/tx/0x1317364947cd6a62b07dcbc56fa06ff7428f5c27e55c9bf414156959987e83e3) |
| calldata `encAmount` handle (input) | `0x06bb651d3d86d9e4b91d149d11750efb2f7106199a0000000000000000610500` | `0xd5a3b0c17224136b9a20001e9d520b089d75577e500000000000000000610500` | `0xe712acd00dd40cd427fb439537dbea6e3091bf34400000000000000000610500` |
| `cUSDCMock` `ConfidentialTransfer` topic3 (handle moved) | `0xc7b5d6bb4b3ae277754a90d31c9ac1cf612e612f8cff00000000000000610500` | `0x994dc154b810ea3d756f56f5e5960d997c708727f9ff00000000000000610500` | `0x3e5e672985146d0406e0687745d344599269dffdafff00000000000000610500` |
| token handle == calldata input handle? | no | no | no |
| zero or special value? | no — pseudorandom | no — pseudorandom | **no — pseudorandom, same shape as the two approved** |
| event `data` | `0x` | `0x` | `0x` |
| ACL on the moved handle (who can decrypt it) | token, AgentCap, vendor A `0x0EAc…dd3B` | token, AgentCap, vendor B `0x970a…51Ed` | token, AgentCap, vendor C `0x3e2A…C9C3` |
| `AgentCap.PaymentAttempt` log | 4 topics, `data = 0x` | 4 topics, `data = 0x` | 4 topics, `data = 0x` |

What this shows:
- **A zero transfer does not emit a zero handle.** The clamped payment's `ConfidentialTransfer` carries a non-zero 32-byte handle with the same structure (including the same trailing `…610500`) as the approved ones. `PaymentAttempt` is 4 topics with empty data for all three.
- **No equality leak.** None of the three token handles equals the `encAmount` handle in the transaction calldata.
- **What a watcher still sees:** that a `PaymentAttempt` happened, who the agent and the vendor are, when, and how often. That metadata is public by design; amounts, budget, remaining and the approved/rejected outcome are not.
- **The vendor exception** is real and listed below: the ACL on each moved handle is granted to that payment's vendor, so a vendor can decrypt its own transfer and tell 0 from non-zero (Limitation #3).

## Threat model

| Actor | Can see | Cannot see |
|---|---|---|
| **Chain watcher / indexer / MEV** | That `setBudget` happened (`BudgetSet` with a handle), that a `PaymentAttempt(id, agent, vendor)` happened, token `ConfidentialTransfer` handles, and the public handles from the getters. All three pay txs have identical log shapes (verified above). | Budget, amount, spent, remaining, and whether a given attempt was approved — an overspend moves an encrypted zero and never reverts, so there is no revert-path oracle. |
| **Vendor** | Its own ERC-7984 balance and the `transferred` handle of its own payment (ERC-7984 gives the recipient decrypt rights), so it can tell whether *its* payment arrived (0 vs non-zero). | The agent's budget, remaining, other payments, total spent. Side channel acknowledged in Limitation #3. |
| **Agent (compromised AI)** | Its own `paymentOkOf(id)` flags (approved vs clamped). It can attempt any vendor and use `ok` to binary-search the remaining cap. | Budget and remaining — it cannot decrypt the cap it is spending against. Its total loss is bounded by `remaining` (Limitation #7). |
| **Owner** | Budget, spent, remaining, every `ok` flag — via off-chain user-decrypt (EIP-712 signed, no tx). | Nothing hidden from the owner — the owner is the trust anchor (single key in this MVP). |
| **Contract itself** | `FHE.allowThis` on its own handles, only to run future FHE ops. | Any plaintext — every decrypt is off-chain through the Zama relayer. |

Trust assumptions: Zama KMS / threshold decryptors and the FHEVM host chain are trusted as in any FHEVM app; `owner` is a single key (no multisig in this MVP); `token` is the official testnet `cUSDCMock`, which is an upgradeable proxy (see Limitation #2).

## Known MVP limitations and mainnet path

Nothing here is hidden to make the demo look better. Each item says what is true today and what the v2 contract changes.

| # | Limitation (as shipped) | Why it matters | Mainnet path / mitigation |
|---|---|---|---|
| 1 | **CEI / reentrancy** — `setBudget` and `pay` write state (`funded`, `budget`, `spent`, `remaining`, `paymentCount`) *after* the external `token.confidentialTransfer*` call, and neither has a reentrancy lock (`nonReentrant`). | Only reachable if the token calls back into AgentCap; the official `cUSDCMock` was not observed to do so in the rehearsal, but the guard is missing. | v2: OpenZeppelin `ReentrancyGuard` (`nonReentrant` on `setBudget` / `pay`) plus CEI — set `funded = true` and `++paymentCount` before the token call. |
| 2 | **`cUSDCMock` is an upgradeable proxy** — the token at `0xbD87…9e78` sits behind a proxy (implementation `0xc220…6795`). AgentCap's `token` is immutable, but the token's code can change. | The cap assumes the token stays honest and non-reentrant. | Pin a non-upgradeable, audited ERC-7984 token on mainnet, or require a governance-reviewed implementation. |
| 3 | **Vendor side channel** — a vendor can decrypt the `transferred` handle of its own payment (on-chain ACL grants it). 0 vs non-zero tells the vendor whether its payment was clamped. | Leaks one bit to the payee only; nothing about budget, remaining, other payments or total spent. | Accepted trade-off for MVP. Owner should run `cUSDCMock.setOperator(AgentCap, 0)` right after `setBudget` succeeds (see #4). v2 can add an owner-managed vendor allowlist. |
| 4 | **`setOperator` approval outlives its use** — the owner grants `cUSDCMock.setOperator(AgentCap, until)` (+30 days in the rehearsal) so `setBudget` can pull funds once. The contract has no way to revoke it, and no `topUp` consumes it again. | A standing operator approval on the owner's whole cUSDCMock balance until expiry. | Right now: owner calls `cUSDCMock.setOperator(AgentCap, 0)` immediately after `setBudget`. v2: narrow-scope or per-budget allowance, revoked in the same flow. |
| 5 | **No `withdraw` / `refund`** — the contract has no path that returns unspent budget; whatever is left when the agent stops paying is locked forever, owner included. | Funds can be stranded. | v2: owner-only `withdrawRemaining(agent)` — `FHE.allowTransient(remaining, token)` → `confidentialTransfer(owner, remaining)`, reset `remaining` / `spent`. |
| 6 | **One-time slot, no `topUp`, silent partial funding** — `setBudget` reverts on the second call (`BudgetAlreadySet`) and credits the token-returned `moved`, which clamps at the owner's available balance. If `setOperator` was missed or cUSDCMock is short, the slot is permanently funded with less (or 0) and cannot be reset or topped up. | One bad `setBudget` burns the agent slot forever. | v2: `topUp(agent, encAmount, proof)` with `FHE.add(budget, moved)`, and allow funding an empty slot. |
| 7 | **A compromised agent can still pay anyone** — the cap bounds total loss at `remaining`; it does not restrict payees. The agent can `pay(attacker, …)` or pay itself, and it can decrypt its own `paymentOkOf` flags to binary-search the remaining cap one attempt at a time. | The cap is a loss ceiling, not a payee policy. | v2: owner-managed vendor allowlist and per-vendor caps. |
| 8 | **All decryption is off-chain** — every `FHE.allow*` / `makePubliclyDecryptable` grant only controls decryption through the Zama relayer (EIP-712 user-decrypt / public decrypt). | This is the privacy guarantee, stated plainly: the contract never sees plaintext amounts at any point. | n/a — property, not a bug. |
| 9 | **Irreversible `publishAudit`** — `FHE.makePubliclyDecryptable` cannot be revoked; the published `remaining` snapshot is public forever. Later payments create a new private `remaining` handle. | The owner can over-share a partial snapshot by mistake; UI labels the button irreversible. | Deliberate selective-disclosure primitive. v2 may add a minimum interval between audits. |
| 10 | **Single token, single-key owner, no pause, unaudited, testnet only** — another ERC-7984 token is a constructor-arg change; one key is the trust anchor; zero real money. | Do not use with real funds before an audit. | Mainnet: audit, multisig owner, pause, multi-token budgets, gas report. |
| 11 | **Zero-amount `pay` is accepted** — it still emits `PaymentAttempt` and increments `paymentCount`. | A compromised agent could spam ids; minor. | v2: gate `pay` on a minimum or ignore zero ids off-chain. |

## Why confidentiality is essential (Zama track fit)

The track asks for confidentiality that is essential, not added on. Here, if amounts and budgets were public:
- every vendor (and competitor) could price against the agent's remaining budget;
- a watcher could front-run or grief an agent whose cap is nearly exhausted;
- an agent's spending policy would leak its mandate.

With AgentCap the enforcement rule (compare + clamp to zero) and the state it reads both live in ciphertext, so the contract can say **no** without learning the number it is saying no to. That is the property the Zama track asks for, applied to the "confidential balances and payments for AI agents" direction in the track brief.

## Repo layout

```
agentcap/
├─ src/
│  ├─ AgentCap.sol                 # the contract (ZamaMultiChainConfig, FHEVM 0.14.9)
│  ├─ interfaces/IConfidentialERC20.sol   # minimal ERC-7984 interface (cUSDCMock-compatible)
│  └─ mocks/MockCUSDCTest.sol      # TEST-ONLY ERC-7984-like token for Foundry tests
├─ test/AgentCap.t.sol             # 8 Foundry tests (all passing)
├─ script/Deploy.s.sol             # BSC testnet (97) deploy script — executed 2026-12-31
├─ script/live-e2e.mjs             # live rehearsal runner (wrap → setOperator → setBudget → 3 pays → audit → decrypts)
├─ evidence/live-e2e-bsc-testnet.json  # secret-free record of the 2026-12-31 on-chain rehearsal
├─ LICENSE                         # MIT
├─ web/
│  ├─ index.html                   # simulation 3-panel + live BSC testnet panel
│  ├─ app.js                       # simulation engine + UI wiring (simulation mode)
│  ├─ live.js                      # live panel controller (read state, connect wallet, live tx, evidence table)
│  ├─ fhevm.js                     # live Zama relayer wiring (@zama-fhe/sdk 3.9.2): encrypt, tx helpers, decrypt
│  ├─ evidence.json                # rehearsal txs + decrypt results shown on the page
│  ├─ styles.css
│  └─ vendor/                      # agentcap-sdk.bundle.js (@zama-fhe/sdk 3.9.2 + viem 2.41.2) + build notes
├─ dependencies/                   # vendored FHEVM 0.14.9 + @fhevm/forge 0.14.1 + encrypted-types (clone → forge test works offline)
├─ lib/forge-std/                  # vendored
├─ foundry.toml · remappings.txt · foundry.lock · soldeer.lock
└─ README.md
```

## Who can decrypt

| Value | Type | Stored in | Owner | Agent | Vendor | Chain watcher |
|---|---|---|---|---|---|---|
| `budget` | `euint64` | `AgentCap._agents[agent].budget` | ✅ | ❌ | ❌ | ❌ |
| `spent` | `euint64` | `AgentCap._agents[agent].spent` | ✅ | ❌ | ❌ | ❌ |
| `remaining` | `euint64` | `AgentCap._agents[agent].remaining` | ✅ | ❌ | ❌ | ❌ → ✅ **after `publishAudit()`** (irreversible) |
| `lastOk` (`paymentOkOf(paymentId)`) | `ebool` | `AgentCap._paymentOk[paymentId]` | ✅ | ✅ | ❌ | ❌ |
| `paid` (ERC-7984 `transferred` handle in `ConfidentialTransfer`) | `euint64` | cUSDCMock | ❌ | ❌ | ✅ (own payment only) | ❌ (handle public, plaintext not decryptable) |

Notes:
- The `AgentCap` contract itself also has ACL access to `budget` / `spent` / `remaining` / `lastOk` (`FHE.allowThis`) purely to run future FHE operations.
- Vendor = recipient of that specific ERC-7984 transfer; it can decrypt its own balance and the returned transferred handle (Limitation #3).
- `publishAudit(agent)` (owner-only) calls `FHE.makePubliclyDecryptable(remaining)` — a permanent, owner-chosen disclosure of the current remaining snapshot.
- Public getters return **handles only** (`budgetOf`, `spentOf`, `remainingOf`, `paymentOkOf`); no function returns plaintext.
- Every decrypt above is an off-chain Zama relayer call signed by the reader; none of it happens on-chain.

## Contract API

| Function | Who | What |
|---|---|---|
| `setBudget(address agent, externalEuint64 encBudget, bytes inputProof)` | owner only, once per agent | `FHE.fromExternal` → `FHE.allowTransient` → `cUSDCMock.confidentialTransferFrom(owner, address(this), budget)` → credits the *returned moved handle*; `FHE.allowThis` + `FHE.allow(budget, owner)`; also sets `spent = 0`, `remaining = moved` with owner ACL. Reverts `BudgetAlreadySet` on a second call. |
| `pay(address vendor, externalEuint64 encAmount, bytes inputProof) returns (uint256 paymentId)` | assigned agent only | `FHE.fromExternal` → `FHE.sub` / `FHE.le` / `FHE.select` clamp → `FHE.allowTransient(paid, token)` → `token.confidentialTransfer(vendor, paid)` → `spent = FHE.add(spent, moved)`, `remaining = FHE.sub(budget, spent)` with `allowThis` + `allow(owner)`; stores `ok` with `allow(agent)` + `allow(owner)`; emits uniform `PaymentAttempt`. Never reverts on overspend. |
| `publishAudit(address agent)` | owner only | `FHE.makePubliclyDecryptable(remaining)`. **Irreversible.** Reverts `AlreadyPublished` on the same snapshot. |
| `budgetOf / spentOf / remainingOf / paymentOkOf` | anyone | Return encrypted handles (32-byte `euint64` / `ebool`), never plaintext. |
| `paymentCount / paymentAgentOf / paymentVendorOf / isFunded / isAudited` | anyone | Public metadata. |

Events: `BudgetSet(agent, budgetHandle)`, `PaymentAttempt(paymentId, agent, vendor)` (no amount, no flag), `AuditPublished(agent, remainingHandle)`.

## 30-second local verification

Requires Foundry (tested with `forge 1.11.0`, solc 0.8.24, evm `cancun`). Dependencies are vendored in `dependencies/` and `lib/`, so no network fetch is needed.

```bash
git clone https://github.com/xuy227606-star/agentcap.git
cd agentcap
forge build
forge test -vv
```

Verified output (clean `forge build --force`: `Compiling 104 files with Solc 0.8.24` → `Compiler run successful!`; `forge test -vv`, 2026-12-31):

```
Ran 8 tests for test/AgentCap.t.sol:AgentCapTest
[PASS] test_coreFlow_budget500_pay200_pay250_pay100ClampedToZero() (gas: 3401427)
[PASS] test_exactBoundarySpend_succeeds_andLeavesZeroRemaining() (gas: 4196323)
[PASS] test_onlyDesignatedAgentCanPay() (gas: 2240038)
[PASS] test_ownerDecrypts_remaining50_spent450_strangerCannot() (gas: 3515667)
[PASS] test_paymentAttemptEventsAreUniform_noAmountNoFlag() (gas: 2647843)
[PASS] test_publishAudit_makesRemainingPublic_andRejectsNonOwner() (gas: 4457227)
[PASS] test_setBudget_cannotBeCalledTwiceForSameAgent() (gas: 840294)
[PASS] test_setBudget_onlyOwner() (gas: 215529)
Suite result: ok. 8 passed; 0 failed; 0 skipped; finished in 227.81ms (678.05ms CPU time)
```

(gas figures from the 2026-12-31 run; they can differ by a few units between runs)

What the tests prove:
- **Core flow**: budget 500 → pay 200 (ok, moved 200) → pay 250 (ok, moved 250) → pay 100 (clamped to 0, no revert, `ok=false`, `spent=450`, `remaining=50`).
- **Decryption permissions**: owner decrypts budget 500 / spent 450 / remaining 50; a stranger's decrypt attempt reverts; the agent cannot decrypt budget/remaining but can decrypt its own `paymentOkOf` flags.
- **Access control**: only the designated agent calls `pay` (stranger and owner revert `NotAssignedAgent`); only the owner calls `setBudget` (`NotOwner`); second `setBudget` reverts `BudgetAlreadySet`.
- **Exact boundary**: `pay(50)` with `remaining=50` succeeds → `remaining=0`; the next `pay(1)` is clamped and does not revert.
- **Selective disclosure**: `publishAudit` rejects non-owners, makes remaining publicly decryptable (public decrypt = 50), rejects re-publishing the same snapshot, and a later payment creates a new private handle while the old snapshot stays public forever.
- **Uniform events**: approved and clamped attempts emit `PaymentAttempt` with 4 topics and zero data (no amount, no ok flag).

## Web demo — live BSC testnet panel + simulation mode

```bash
# open the deployed page, or serve web/ locally:
python3 -m http.server 8080 --directory web   # → http://localhost:8080
```

Live page: <https://xuy227606-star.github.io/agentcap/>. It has two clearly separated modes:

**1. Live BSC testnet panel** (`web/live.js` + `web/fhevm.js` + `web/vendor/agentcap-sdk.bundle.js`)

- **Read-only live chain state (no wallet)** — plain `eth_call` against the deployed contract: `owner()`, `token()`, `paymentCount()` (3), `isFunded(agent)` (true), `isAudited(agent)` (true), `budgetOf` / `spentOf` / `remainingOf` / `paymentOkOf(id)` handles, payment list, `cUSDCMock.isOperator(owner, AgentCap)` (true).
- **Connect Wallet (BSC testnet, chain 97)** — EIP-1193 wallet (`wallet_switchEthereumChain`, `wallet_addEthereumChain` fallback). Role is detected on-chain: the AgentCap `owner` wallet (`0x533C…14DC`) gets the owner buttons; a funded agent wallet gets the agent buttons; every other wallet is a read-only viewer.
- **Owner live buttons** — `USDCMock.mint(me, 1000)` → `approve(cUSDCMock, 1000)` → `cUSDCMock.wrap(me, 1000)` → `cUSDCMock.setOperator(AgentCap, +30d)` → `setBudget(targetAgent, encrypted $500)` → owner user-decrypt (budget / spent / remaining) → `publishAudit(targetAgent)` (labelled irreversible).
- **Agent live buttons** — encrypted `pay(vendorA, $200)`, `pay(vendorB, $250)`, `pay(vendorC, $100)`, agent user-decrypt of `paymentOkOf` flags; plus "anyone" public-decrypt of `remainingOf` after `publishAudit`.
- **Zama relayer wiring** — `@zama-fhe/sdk 3.9.2` (bundled with viem 2.41.2 in `web/vendor/agentcap-sdk.bundle.js`, built per `web/vendor/README.md`, lazy-loaded on first live action). Amounts are encrypted as `euint64` (6-dec `cUSDCMock` base units; $500 = `500000000n`). Encrypt runs on the main thread (`web({ offloadEncrypt: false })`) because GitHub Pages cannot send COOP/COEP headers for multi-threaded TFHE; writes use legacy gas 0.1 gwei (BSC testnet rejects the 1-wei EIP-1559 tip).
- **Recorded rehearsal table** — reads `web/evidence.json` (10 real tx with BscScan links + decrypt results).

**2. Simulation mode** — the original 3-panel interactive demo (Owner / Agent / Chain Watcher, no wallet, no network). It mirrors the same contract arithmetic and ACL rules and carries the judge walkthrough:

**Set $500 Encrypted Budget → Pay $200 → Pay $250 → Pay $100 (Clamped to $0) → Owner Decrypt Remaining = $50 → Watcher sees only handles**

- Owner panel: set encrypted budget, decrypt budget/spent/remaining, optional irreversible `Publish Audit`.
- Agent panel: encrypted pays; agent sees only its own `paymentOkOf` result (approved vs clamped) and never sees budget/remaining.
- Chain Watcher panel: raw tx calldata + events as addresses and 32-byte handles only — a test asserts the watcher feed contains no `$` amounts and no `ok=` flags.

Verification performed on the live page (real Chrome against GitHub Pages, 2026-12-31 15:45 CST):
- Live state read from chain at block 151647264: `paymentCount() = 3`, `isFunded(agent) = true`, `isAudited(agent) = true`, handles match the rehearsal record; evidence table loaded 10/10 tx rows.
- "Check live wiring status" reports `Live · BSC Testnet (chain 97) · SDK loaded`.
- "Connect Wallet" with no EIP-1193 provider logs a clean error (`No EIP-1193 wallet (window.ethereum) found`); role detection / button gating was exercised against a mock provider in Node/headless tests.
- Simulation mode: steps 1–6 all completed (500 → 200 ok → 250 ok → 100 clamped to $0 → owner decrypt $500/$450/$50 → watcher `ACL denied`).
- Screenshots: `bounties/bnb-privacy/agentcap-pages-live-2026-12-31.png`, `agentcap-pages-live-top-2026-12-31.png` (kept in the workspace, not in this repo).
- The browser SDK bundle was also exercised in Node (same `web()` transport + `@fhevm/sdk` wasm): `encrypt` returned a handle + 230-byte input proof from the live relayer.

## Live on-chain rehearsal (2026-12-31)

Network: BSC testnet (chain 97) · contract [`0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0`](https://testnet.bscscan.com/address/0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0) · owner `0x533C87207f83926afe136eE3464C2a63f87d14DC` · agent `0x39918bd14eCCC13ABcfEbbfc43BC67F2b2fd5c6c` (fresh testnet key, funded with 0.01 tBNB for gas; private keys never left the vault). All tx used legacy gas 0.1 gwei and succeeded.

| Step | Function | Tx | Block · gas |
|---|---|---|---|
| 1 | `USDCMock.mint(owner, 1000)` | [`0xdd5cf7d4…fe02c838`](https://testnet.bscscan.com/tx/0xdd5cf7d4e7888b1b381a0e36bfef62adb3a67e9498ec45ebd777e531fe02c838) | 151645822 · 52,575 |
| 2 | `USDCMock.approve(cUSDCMock, 1000)` | [`0x36215e82…8e936326`](https://testnet.bscscan.com/tx/0x36215e823ac463ab55df0278ad864c47d7e551bf55d3be11f5410fec8e936326) | 151645832 · 46,892 |
| 3 | `cUSDCMock.wrap(owner, 1000)` | [`0x97eb5c1d…98900550`](https://testnet.bscscan.com/tx/0x97eb5c1d8974a0c4a46ee519ade0d8d5f44f5ae78b58fb2778e6e47898900550) | 151645842 · 374,961 |
| 4 | `cUSDCMock.setOperator(AgentCap, +30d)` | [`0x8a634255…cb73f648`](https://testnet.bscscan.com/tx/0x8a634255cba3caccff5ca7f5b258aaf6f79c73bfb63c4d4e2bc6fc54cb73f648) | 151645852 · 51,210 |
| 5 | `0.01 tBNB → agent` (gas) | [`0x4a77ebd7…80b4d599`](https://testnet.bscscan.com/tx/0x4a77ebd75d9d3b579657178a6316922c29b3bdf2e7050a4e26186f6180b4d599) | 151645863 · 21,000 |
| 6 | `AgentCap.setBudget(agent, enc $500)` | [`0x068c507f…db0107a2`](https://testnet.bscscan.com/tx/0x068c507ff501f455ea9072f8c277911be671a731d496f197bb9565a6db0107a2) | 151646037 · 785,329 |
| 7 | `AgentCap.pay(vendorA, enc $200)` → ok | [`0x74db7859…bf059f08`](https://testnet.bscscan.com/tx/0x74db785959e2e59fb1df0cd39f76dc74da954d19bf5748538aba1e25bf059f08) | 151646082 · 1,003,809 |
| 8 | `AgentCap.pay(vendorB, enc $250)` → ok | [`0x74a48ae5…c24dc8b9`](https://testnet.bscscan.com/tx/0x74a48ae51cc40d63968e569468ddf04d08ec1f678ed2fb3efbabdaedc24dc8b9) | 151646114 · 986,673 |
| 9 | `AgentCap.pay(vendorC, enc $100)` → clamped to $0 | [`0x13173649…987e83e3`](https://testnet.bscscan.com/tx/0x1317364947cd6a62b07dcbc56fa06ff7428f5c27e55c9bf414156959987e83e3) | 151646148 · 986,733 |
| 10 | `AgentCap.publishAudit(agent)` | [`0x5521be40…b677fe9c`](https://testnet.bscscan.com/tx/0x5521be40212efac596b3ba2a9c931fe0e62c6037889a2cd70446664ab677fe9c) | 151646497 · 84,523 |

Vendors: A `0x0EAc32805896195696AE41280B04C49f835AdD3B`, B `0x970aC38f5b84e1144d4f9Ce2bdB074a182a651Ed`, C `0x3e2A12FD2EdF39A25bA0f29516e35147e9c8C9C3`.

Handles after the rehearsal (`evidence/live-e2e-bsc-testnet.json`): `budget = 0x5a6afe1f…610500`, `spent = 0x9182d2bb…610500`, `remaining = 0x0631d0f4…610500`, `paymentOk(id 1..3)` = `0xb12e9429…610000`, `0xfec9c3be…610000`, `0xbb6e69f2…610000`.

Decrypts (relayer user-decrypt / public decrypt):
- **Owner** → budget `$500` · spent `$450` · remaining `$50` · `paymentOkOf` = `[true, true, false]`.
- **Agent** → `paymentOkOf` = `[true, true, false]`; agent decrypt of `remainingOf` → `NotEntitledError` (no ACL grant).
- **Stranger** (fresh random address) → decrypt `remainingOf` → `NotEntitledError`.
- **Before audit** → public decrypt of `remainingOf` → `DecryptionFailedError`; **after `publishAudit`** → anyone public-decrypts `remainingOf` = `$50` (`50,000,000` base units).
- **Uniform events** — all three `pay` txs emit `PaymentAttempt(paymentId, agent, vendor)` with 4 topics and `data = 0x`, identical for the approved and the clamped attempt (on-chain reads `paymentCount() = 3`); the token `ConfidentialTransfer` handles are compared in [On-chain evidence](#on-chain-evidence-approved-and-clamped-payments-look-the-same).

## Deploy to BSC testnet (executed 2026-12-31)

**Deployment record** — BSC testnet (chain id 97), 2026-12-31 15:29:54 CST (07:29:54 UTC):

| Field | Value |
|---|---|
| AgentCap contract | `0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0` · <https://testnet.bscscan.com/address/0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0#code> |
| Deploy tx | `0x96ac018b922814c2f8470a9642107c5fd0826f153f4c5fafd04c2414114bbdf1` · <https://testnet.bscscan.com/tx/0x96ac018b922814c2f8470a9642107c5fd0826f153f4c5fafd04c2414114bbdf1> |
| Block / status | 151645178 · success · 1,329,215 gas @ 0.1 gwei (legacy) = 0.0001329215 tBNB |
| Deployer = owner | `0x533C87207f83926afe136eE3464C2a63f87d14DC` (fresh dedicated testnet key, tBNB from the BNB Chain Telegram support bot — zero mainnet funds) |
| Constructor args | `token = 0xbD875FBC6048461f703691793049Da082CeF9e78` (official cUSDCMock), `owner = deployer` |
| On-chain check | `owner()` → `0x533C…14DC`, `token()` → `0xbD87…9e78`, `paymentCount()` → 0 |

```bash
cd agentcap
export PRIVATE_KEY=0x<deployer key>       # read from env only; never commit
export OWNER=0x<owner address>            # optional, defaults to deployer
# BSC testnet RPC rejects the EIP-1559 estimate (tip 1 wei < min 0.1 gwei); use legacy gas:
forge script script/Deploy.s.sol \
  --rpc-url https://bsc-testnet-dataseed.bnbchain.org \
  --broadcast --legacy --gas-price 100000000
```

The script asserts chain id 97 and deploys `new AgentCap(cUSDCMock, owner)` with the official testnet `cUSDCMock`. The on-chain rehearsal (wrap → `setOperator` → `setBudget` → 3 × `pay` → `publishAudit` → decrypts) was executed afterwards on 2026-12-31 — see [Live on-chain rehearsal](#live-on-chain-rehearsal-2026-12-31).

## Next steps

1. Record the 3-minute video pitch, publish the X thread, submit on HackQuest (repo + live app + X post + video pitch). **None of these are done yet.**
2. v2 contract (needs a redeploy + rerun of the rehearsal): `ReentrancyGuard` + CEI ordering, owner-only `withdrawRemaining`, `topUp`, revoke `setOperator` right after `setBudget`, vendor allowlist, multi-token budgets.
3. Mainnet path: audit, multisig owner, pause, non-upgradeable ERC-7984 token, gas report.
