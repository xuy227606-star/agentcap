# AgentCap v2.1 — Encrypted Spend Caps for AI Agents

**BNB Chain Privacy Hackathon · Zama — Confidential Onchain Finance track**
BNB Smart Chain testnet (chain id 97) · Zama FHEVM 0.14.9 · ERC-7984 `cUSDCMock` · Foundry
Public repo: <https://github.com/xuy227606-star/agentcap>
Live web demo (GitHub Pages): <https://xuy227606-star.github.io/agentcap/> — read-only live BSC testnet state, Connect Wallet + live encrypted transactions (Zama relayer, `@zama-fhe/sdk 3.9.2`), plus a clearly-labelled 3-panel simulation mode.
Status: **MVP — local Foundry tests 8/8 PASS (re-verified 2026-12-31) · deployed to BSC testnet 2026-12-31 (`AgentCap 0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0`) · full live on-chain rehearsal completed 2026-12-31 (10 tx: mint → approve → wrap → setOperator → setBudget $500 → pay $200 ✓ → pay $250 ✓ → pay $100 clamped to $0 → publishAudit → anyone public-decrypts $50) · live web demo wired and verified in a real browser · not yet submitted.** Deadline: 2027-01-16 07:59 CST (2027-01-15 23:59 UTC).

| Deliverable | Status |
|---|---|
| Smart contract + Foundry tests | ✅ `src/AgentCap.sol`, `forge test` 8/8 PASS |
| Public codebase (this repo) | ✅ pushed 2026-12-31 (live demo wiring commit `8e3e43b`) |
| BSC testnet (chain 97) deployment | ✅ deployed 2026-12-31 07:29:54 UTC — [`AgentCap 0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0`](https://testnet.bscscan.com/address/0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0) · [deploy tx `0x96ac018b…bbdf1`](https://testnet.bscscan.com/tx/0x96ac018b922814c2f8470a9642107c5fd0826f153f4c5fafd04c2414114bbdf1) (block 151645178) |
| Live on-chain rehearsal (ERC-7984 wrap + `setOperator` + `setBudget` + 3 × `pay` + `publishAudit` + decrypts) | ✅ 2026-12-31, 10 real tx — see [Live on-chain rehearsal](#live-on-chain-rehearsal-2026-12-31) and [`evidence/live-e2e-bsc-testnet.json`](evidence/live-e2e-bsc-testnet.json) |
| Live web demo on the deployed contract | ✅ GitHub Pages — read-only live chain state + Connect Wallet (chain 97) + live `mint / approve / wrap / setOperator / setBudget / pay / publishAudit` and user-decrypt buttons via the Zama relayer; the 3-panel demo remains as a labelled simulation mode |
| 3-minute video pitch | ❌ not recorded |
| X thread / article introducing the project | ❌ not posted |
| HackQuest submission | ❌ not submitted |

> **Hook:** *"An AI agent can pay vendors without anyone seeing its budget — the contract still stops it overspending."*

> **Design tradeoff:** *"The cap is enforced on ciphertext: the contract blocks an overspend without ever knowing the budget — only the owner can decrypt what is left."*

> **Threat model:** *A chain watcher learns only that an agent attempted a payment — not the budget, not the amount, not whether it was approved.*

---

## What it is

An owner locks an encrypted `cUSDCMock` budget for one AI agent. The agent attempts encrypted payments to vendors. `AgentCap.sol` enforces the spending cap **on ciphertext** with `FHE.le` + `FHE.select`:

```
remaining = budget - spent
ok        = (amount <= remaining)
paid      = ok ? amount : 0            // clamped on ciphertext — NEVER reverts
moved     = cUSDCMock.confidentialTransfer(vendor, paid)
spent    += moved
```

An over-budget attempt moves an encrypted zero and emits the **same** `PaymentAttempt(paymentId, agent, vendor)` event as an approved one — no amount, no approved/rejected flag. `ok` is stored encrypted per payment id (`paymentOkOf(id)`), decryptable only by the agent and the owner.

**Why it is not privacy theater:** remove encryption and every observer reads the remaining budget and prices against it; here the rule itself (compare + clamp to zero) runs on ciphertext, not just a hidden UI number.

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
- **`IConfidentialERC20`** — minimal ERC-7984 surface (`confidentialTransfer`, `confidentialTransferFrom`, `setOperator`); transfers clamp at the available balance and return the amount actually moved, which is why the contract credits `moved` rather than the requested input.
- **`MockCUSDCTest`** — TEST-ONLY ERC-7984-like token with cleartext accounting for the in-memory Foundry FHEVM stack.
- **`web/`** — two modes. **Live panel** (`live.js` + `fhevm.js` + `vendor/agentcap-sdk.bundle.js`): reads the deployed contract and drives real encrypted transactions through the Zama relayer with the visitor's wallet. **Simulation mode** (`app.js`): 3-panel interactive demo (Owner / Agent / Chain Watcher) that mirrors the contract's arithmetic and ACL rules locally, no wallet needed.
- **FHEVM ACL / KMS / Relayer** — Zama's network. Handles are public, plaintext is not; decryption is gated by on-chain ACL grants (`FHE.allow`, `FHE.allowThis`) or explicit `makePubliclyDecryptable`.

## Threat model

| Actor | Can see | Cannot see |
|---|---|---|
| **Chain watcher / MEV / indexer** | That `setBudget` happened (handle only), that a `PaymentAttempt(id, agent, vendor)` happened, handle values. Event shape is uniform for approved and clamped attempts. | Budget, amount, spent, remaining, whether a given attempt was approved. No balance inference from revert paths — overspend never reverts. |
| **Vendor** | Its own ERC-7984 balance and the `transferred` handle of *its own* payment (ERC-7984 gives the recipient decrypt rights over its own incoming transfer). | The agent's budget, remaining, other payments, total spent. Side-channel acknowledged in Limitations #2. |
| **Agent (compromised AI)** | Its own `paymentOkOf(id)` flags (approved vs clamped) and what the vendor tells it. | Budget and remaining — it cannot read the cap it is spending against. |
| **Owner** | Budget, spent, remaining, every `ok` flag (user-decrypt off-chain, EIP-712 signed, no tx). | Nothing hidden from the owner — the owner is the trust anchor (single key). |
| **Contract itself** | `FHE.allowThis` on its own handles, purely to run future FHE ops. | n/a |

Trust assumptions: Zama KMS/threshold decryptors and the FHEVM host chain are trusted as in any FHEVM app; `owner` is a single key (no multisig in this MVP); the token is the official testnet `cUSDCMock`.

## Why confidentiality is essential (Zama track fit)

The brief says confidentiality must be essential, not a feature added on. Here, if amounts and budgets were public:
- every vendor (and competitor) could price against the agent's remaining budget;
- a watcher could front-run or grief an agent whose cap is nearly exhausted;
- an agent's spending policy would leak its mandate.

With AgentCap the enforcement rule (compare + clamp to zero) and the state it reads both live in ciphertext, so the contract can say **no** without learning the number it is saying no to. That is the property the Zama track asks for, applied to the "payments for AI agents" idea listed in the track brief.

## Repo layout

```
agentcap/
├─ src/
│  ├─ AgentCap.sol                 # the contract (ZamaMultiChainConfig, FHEVM 0.14.9)
│  ├─ interfaces/IConfidentialERC20.sol   # minimal ERC-7984 interface (cUSDCMock-compatible)
│  └─ mocks/MockCUSDCTest.sol      # TEST-ONLY ERC-7984-like token for Foundry tests
├─ test/AgentCap.t.sol             # 8 Foundry tests (all passing)
├─ script/Deploy.s.sol             # BSC testnet (97) deploy script — executed 2026-12-31
├─ script/live-e2e.mjs              # live rehearsal runner (wrap → setOperator → setBudget → 3 pays → audit → decrypts)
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
├─ dependencies/                   # vendored FHEVM 0.14.9 + @fhevm/forge 0.14.1 + encrypted-types (committed so clone → forge test works without soldeer fetch)
├─ lib/forge-std/                   # vendored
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
- Vendor = recipient of that specific ERC-7984 transfer; it can decrypt its own balance and the returned transferred handle (see Limitations #2).
- `publishAudit(agent)` (owner-only) calls `FHE.makePubliclyDecryptable(remaining)` — a permanent, owner-chosen disclosure of the current remaining snapshot.
- Public getters return **handles only** (`budgetOf`, `spentOf`, `remainingOf`, `paymentOkOf`); no function returns plaintext.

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

**2. Simulation mode** — the original 3-panel interactive demo (Owner / Agent / Chain Watcher, no wallet, no network). It mirrors the same contract arithmetic and ACL rules and carries the 30-second judge path:

**Set $500 Encrypted Budget → Pay $200 → Pay $250 → Pay $100 (Clamped to $0) → Owner Decrypt Remaining = $50 → Watcher sees only handles**

- Owner panel: set encrypted budget, decrypt budget/spent/remaining, optional irreversible `Publish Audit`.
- Agent panel: encrypted pays; agent sees only its own `paymentOkOf` result (approved vs clamped) and never sees budget/remaining.
- Chain Watcher panel: raw tx calldata + events as addresses and 32-byte handles only — a test asserts the watcher feed contains no `$` amounts and no `ok=` flags.

Verification performed on the live page (real Chrome against GitHub Pages, 2026-12-31 15:45 CST):
- Live state read from chain at block 151647264: `paymentCount() = 3`, `isFunded(agent) = true`, `isAudited(agent) = true`, handles match the rehearsal record; evidence table loaded 10/10 tx rows.
- "Check live wiring status" reports `Live · BSC Testnet (chain 97) · SDK loaded`.
- "Connect Wallet" with no EIP-1193 provider logs a clean error (`No EIP-1193 wallet (window.ethereum) found`); role detection / button gating was exercised against a mock provider in Node/headless tests.
- Simulation mode: steps 1–6 all completed (500 → 200 ok → 250 ok → 100 clamped to $0 → owner decrypt $500/$450/$50 → watcher `ACL denied`).
- Screenshots: `bounties/bnb-privacy/agentcap-pages-live-2026-12-31.png`, `agentcap-pages-live-top-2026-12-31.png`.
- The browser SDK bundle was also exercised in Node (same `web()` transport + `@fhevm/sdk` wasm): `encrypt` returned a handle + 230-byte input proof from the live relayer.

## 30-second judge path (what you will see)

1. Click **Set $500 Encrypted Budget** → handles appear (`budgetOf`, `spentOf`, `remainingOf`); owner view still `🔒 encrypted · owner only`; watcher logs `setBudget` + `BudgetSet` + `ConfidentialTransfer` with handles only.
2. Click **Pay $200** → agent sees `paymentOkOf(1) = true`, moved $200; watcher feed adds an identical-shaped `PaymentAttempt`.
3. Click **Pay $250** → `paymentOkOf(2) = true`, moved $250.
4. Click **Pay $100 (Clamped to $0)** → no revert; `ok=false`, moved $0; spent stays 450, remaining stays 50; watcher event shape is identical to the approved ones.
5. Click **Owner Decrypt Remaining = $50** → owner view reveals Budget $500 / Spent $450 / Remaining $50 (off-chain user-decrypt, no tx).
6. Click **Watcher sees only handles** → watcher panel highlights: every tx/event shows only addresses and 32-byte handles. "Try to decrypt remaining as watcher" → `ACL denied`.

Optional: **Publish Audit (irreversible)** makes remaining $50 publicly decryptable; a later payment makes a new private remaining handle.

## Honest Limitations & Mitigations

| # | Limitation | Mitigation / why acceptable |
|---|---|---|
| 1 | **Single confidential token** — BSC testnet only has `cUSDCMock` (ERC-7984) | `token` is an immutable `IConfidentialERC20`; another ERC-7984 token is a constructor change only. Multi-token per budget is a mainnet-readiness next step. |
| 2 | **Vendor balance/timing side channel** — the vendor can decrypt its own ERC-7984 balance and the transferred handle of its own payment, so it can tell whether *its* payment arrived (and infer the cap was exhausted at that moment) | Chain watchers still see nothing. Events are uniform (no amount, no ok flag, no different revert path). The vendor learns only about its own payment — not the budget, not the remaining, not other payments, not total spent. Optional `topUp` (next step) reduces exhausted-cap frequency. |
| 3 | **Irreversible ACL** — FHEVM `FHE.allow` / `FHE.makePubliclyDecryptable` cannot be revoked | `publishAudit` is owner-initiated and reveals only the current `remaining` snapshot; later payments create a new private handle. A fresh agent slot gives a fresh period. UI labels the button "irreversible". |
| 4 | **One-time budget per agent slot** — `setBudget` reverts after the first call; no in-place change/top-up in this MVP | Deliberate MVP scope: slot is immutable once funded. Use a new agent address per period. Optional `topUp` (`FHE.add(budget, moved)`) is scoped as a next step. |
| 5 | **Unaudited testnet MVP** — no audit, local mock token for tests, testnet only, zero real money | Small single-contract surface (no proxy, immutable `token`/`owner`), 8 Foundry tests covering core flow, ACL, access control, boundary, audit and event uniformity. Do not use with real funds before audit. |
| 6 | **Live demo needs an authorized wallet for writes** — read-only live state works for anyone, but `setBudget` / `publishAudit` only work for the Team's owner wallet and `pay` only for a funded agent wallet | Judges can read the live chain state and replay the recorded txs (BscScan) without a wallet; the 3-panel simulation mode stays available for a no-wallet walkthrough. Anyone can repeat the full flow permissionlessly with their own AgentCap deployment + freshly minted testnet cUSDCMock (wrap flow is proven, see rehearsal). |

### Live rehearsal notes (2026-12-31 — wrap/setOperator + 3-pay flow exercised on chain)

- Wrap flow is now proven on BSC testnet: `USDCMock.mint(owner, 1000)` → `approve(cUSDCMock, 1000)` → `cUSDCMock.wrap(owner, 1000)` → `cUSDCMock.setOperator(AgentCap, until)`. The deployed `cUSDCMock` proxy is a transparent-style proxy at `0xbD87…9e78` (implementation `0xc220…6795`) exposing `wrap(address,uint256)`, `setOperator(address,uint48)`, `isOperator(address,address)`, `confidentialBalanceOf(address)`, `confidentialTransfer(address,bytes32,bytes)`, `confidentialTransferFrom(address,address,bytes32,bytes)`.
- The 10 rehearsal txs and decrypt results are in [`evidence/live-e2e-bsc-testnet.json`](evidence/live-e2e-bsc-testnet.json) (secret-free). Reproduce with `script/live-e2e.mjs` (keys via env vars only; notes at the top of the file).
- `cUSDCMock` uses 6 decimals; the encrypted amounts in the rehearsal are `500/200/250/100 × 10^6`.
- Testnet config: chain 97, gatewayChainId 10901, ACL `0x9Adac…ac36`, KMS `0x1F7C…cdcB`, InputVerifier `0xDd37…c424`, `cUSDCMock 0xbD87…9e78`, `USDCMock 0xF468…24DC`, registry `0x84c5…Db43` (matches `@zama-fhe/sdk` `bscTestnet` preset).
- HackQuest submission requires repo + live app + X post + video pitch; the repo and live app are ready, the X post, video pitch and HackQuest form are not yet done. HackQuest ToS mentions possible KYC/sanctions screening on prize distribution; Zama prize is paid in cUSDT.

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

Decrypts (relayer user-decrypt / public decrypt):
- **Owner** → budget `$500` · spent `$450` · remaining `$50` · `paymentOkOf` = `[true, true, false]`.
- **Agent** → `paymentOkOf` = `[true, true, false]`; agent decrypt of `remainingOf` → `NotEntitledError` (no ACL grant).
- **Stranger** (fresh random address) → decrypt `remainingOf` → `NotEntitledError`.
- **Before audit** → public decrypt of `remainingOf` → `DecryptionFailedError`; **after `publishAudit`** → anyone public-decrypts `remainingOf` = `$50` (`50,000,000` base units).
- **Uniform events** — all three `pay` txs emit `PaymentAttempt(paymentId, agent, vendor)` with 4 topics and `data = 0x`, identical for the approved and the clamped attempt (on-chain reads `paymentCount() = 3`).

## Deploy to BSC testnet (executed 2026-12-31)

**Deployment record** — BSC testnet (chain id 97), 2026-12-31 15:29:54 CST (07:29:54 UTC):

| Field | Value |
|---|---|
| AgentCap contract | `0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0` · <https://testnet.bscscan.com/address/0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0> |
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

## Next steps (post-MVP)

1. ~~BSC testnet deployment~~ ✅ done 2026-12-31; ~~wrap `USDCMock → cUSDCMock`, `setOperator(AgentCap, until)`, 3-pay demo with tx hashes~~ ✅ done 2026-12-31 (10 tx, see rehearsal section).
2. ~~Live web demo against the deployed address~~ ✅ done — `web/` wired to the Zama relayer with `@zama-fhe/sdk 3.9.2`, served from GitHub Pages.
3. Optional `topUp(agent, encAmount, proof)` with `FHE.add(budget, moved)`.
4. Multi-token budgets per agent slot.
5. Record the 3-minute video pitch, publish the X thread/article, then submit on HackQuest (codebase + app website + X post + video pitch). **None of these are done yet.**
