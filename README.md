# AgentCap — The Confidential Spending Control Layer for AI Agents

> **"Give AI agents the power to spend, without giving them the power to know how much they have."**

**Three core values**

1. **Confidential Budget** — the owner locks an encrypted `euint64` budget on-chain (`setBudget` / `topUp`); budget, spent and remaining stay ciphertext, decryptable only by the owner.
2. **Enforced Spending Policy** — `ok = FHE.le(amount, remaining)`, `paid = ok ? amount : 0`: the cap is enforced on ciphertext, an over-budget attempt moves an encrypted zero and never reverts; an optional plaintext vendor allowlist blocks non-allowlisted vendors before any FHE work.
3. **Verifiable Privacy** — every attempt emits the same `PaymentAttempt` event, the source is verified (BscScan Exact Match + Sourcify), Judge Mode re-reads chain state with no wallet, and a 7-attack pre-registered scorecard publishes what resists and what leaks.

**BNB Chain Privacy Hackathon · Zama track: Confidential Onchain Finance**
BNB Smart Chain testnet (chain 97) · Zama FHEVM 0.14.9 · ERC-7984 `cUSDCMock` · Foundry · **AgentCapV2**

> **Token naming:** `cUSDCMock` (`0xbD875FBC6048461f703691793049Da082CeF9e78`, the ERC-7984 confidential testnet token this MVP uses) is **not** `cUSDT` (the competition prize token). No mainnet token or real funds are involved.

Repo: <https://github.com/xuy227606-star/agentcap> · Judge Mode (GitHub Pages, no wallet): <https://xuy227606-star.github.io/agentcap/> · Current contract **AgentCapV2**: [`0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13`](https://testnet.bscscan.com/address/0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13#code) · v1 archive: [`0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0`](https://testnet.bscscan.com/address/0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0#code) (tag `v1-mvp`, [docs/v1-archive.md](docs/v1-archive.md))

## Core numbers (AgentCapV2 · 2026-12-31)

| What | Result |
|---|---|
| Smart contract | `src/AgentCapV2.sol` — custom `nonReentrant` guard + CEI, `topUp`, `withdrawRemaining`, per-agent vendor allowlist, funding epochs (no proxy, immutable `token` / `owner`) |
| Tests | `forge test` **39/39 PASS** — v2 `31` + v1 `8` |
| Source verification | **BscScan Testnet Source Code Verified · Exact Match** + **Sourcify `exact_match`** (`creationMatch` + `runtimeMatch`), verified `2026-12-31T10:38:46Z` — [Sourcify lookup](https://sourcify.dev/#/lookup/0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13) · [receipt](evidence/verify-v2-sourcify.json) |
| Deployment | BSC testnet chain 97 · [`0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13`](https://testnet.bscscan.com/address/0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13#code) · deploy tx [`0x4d11c2ea…b19021e`](https://testnet.bscscan.com/tx/0x4d11c2ea489d536f3a194b9e5a0a3106a1a4a7ac80e1d24c522fea7d4b19021e) · block 151670271 · 2,076,723 gas @ 0.1 gwei |
| Live E2E (epoch 1 rehearsal) | **13 real tx: 12 success + 1 reverted allowlist attempt** · 5,373,177 gas · 0.000537318 tBNB · [`evidence/live-e2e-v2-bsc-testnet.json`](evidence/live-e2e-v2-bsc-testnet.json) |
| Gas side-channel large sample (epoch 2, **N=41 pays**) | 1 cold approved + 20 approved + 20 clamped interleaved, constant gasLimit 1,600,000 · approved mean `975,502.0` (std 13.1) vs clamped mean `975,504.4` (std 11.8) · Δ = **+2.4 gas** (95% CI −5.6…+10.4) · gas-only threshold classifier **23/40 = 57.5%** (95% Wilson CI 42.2–71.5%, permutation p = 0.407), LOO 32.5%, AUC 0.544 → **at chance** · gas = `976,944 − 12 × calldata zero bytes` (EIP-2028; zero bytes = random proof content) · cold first pay `992,604` (+17,100) · [`evidence/gas-sample-v2-bsc-testnet.json`](evidence/gas-sample-v2-bsc-testnet.json) · [`evidence/gas-sample-stats.json`](evidence/gas-sample-stats.json) |
| Epoch 2 live state (for judges) | `statusOf = 1 (Active)` · `isActive = true` · `epochOf = 2` · `isAudited = false` (epoch 2 remaining private again) · **`paymentCount = 46`** · owner decrypt: budget `$31` / spent `$25` / remaining `$6` — 41-pay gas sample (spent $21 / remaining $10) + **2 live MCP pays: id 45 `$4` approved, id 46 `$15` clamped to `$0`** · **`isOperator(owner, AgentCapV2) = false`** · post-revoke `pay()` eth_call simulation succeeds |
| `setOperator(0)` dual revoke | `cUSDCMock.setOperator(AgentCapV2, 0)` + `setOperator(v1, 0)` → live `isOperator(owner, V2) = false`, `isOperator(owner, v1) = false` |
| 7-attack adversarial scorecard | **6 resist · 1 leaks by design (plaintext allowlist revert)** — gas side channel closed at N=40; only the cold first pay of an epoch is gas-identifiable — [`evidence/adversarial-scorecard.json`](evidence/adversarial-scorecard.json) |
| MCP / AI-agent tool | [`mcp/`](mcp/) — `agentcap_status` · `agentcap_pay` (**replay / dry-run** + opt-in **real live testnet execution**, chain 97 only) · `agentcap_receipt` · self-test **42/42** · [`mcp/DEMO-TRANSCRIPT.md`](mcp/DEMO-TRANSCRIPT.md) · [`mcp/LIVE-DEMO-TRANSCRIPT.md`](mcp/LIVE-DEMO-TRANSCRIPT.md) (2 real tx: id 45 `$4` approved, id 46 `$15` clamped) |
| Judge Mode (GitHub Pages) | **60-Second Judge Strip** (6 tick-boxes) + read-only live read of AgentCapV2 via public RPC (Epoch 2 Active) + scorecard + one-click recompute `handle ≠ calldata` + epoch-1 13-tx table + epoch-2 N=40 gas sample + live MCP evidence — <https://xuy227606-star.github.io/agentcap/> |
| Video · X thread · HackQuest | **2:56 video pitch uploaded as YouTube Unlisted preview: <https://youtu.be/-TYKXZjNwak>** (public upload + X thread + HackQuest form pending final submission) · HackQuest deadline 2027-01-15 23:59 UTC (2027-01-16 07:59 CST) |

## 30-second read

**Problem.** An AI agent that pays vendors needs a spending limit it cannot talk its way past. Keep that limit off-chain and it is only a promise. Put it on-chain in plaintext and everyone reads it: vendors price against the agent's remaining budget, competitors see its mandate, a watcher knows when the cap is nearly gone. A normal `require(amount <= cap)` leaks the cap, the amount, and which attempts failed.

**The rule runs on ciphertext.** The owner locks a budget as an encrypted `euint64` (`setBudget`, can add more with `topUp`). On every payment (`pay`) the contract computes `remaining = budget - spent`, `ok = (amount <= remaining)`, `paid = ok ? amount : 0` using `FHE.le` + `FHE.select`, then moves `paid` through ERC-7984 `confidentialTransfer`. An over-budget attempt moves an encrypted zero and **never reverts**; it emits the same `PaymentAttempt(paymentId, agent, vendor)` (4 topics, `data = 0x`) as an approved attempt. `ok` is stored encrypted per payment id (`paymentOkOf(id)`, `lastOkOf(agent)`), readable only by the agent and the owner. Budget, spent and remaining are decryptable by the owner only. The contract never sees a plaintext amount.

**What v2 adds on top of v1:** a custom `nonReentrant` guard (no external dependency, minimal bytecode — `ReentrancyGuardReentrantCall()` on re-entry) + strict CEI ordering, owner-only `withdrawRemaining` (returns the unspent encrypted balance and closes the epoch), `topUp` (adds budget in the same or a new epoch), a public per-agent vendor allowlist that reverts non-allowlisted vendors **in plaintext before any FHE work**, and an `epoch` counter so a withdrawn slot can be funded again. The owner revokes `setOperator(AgentCapV2, 0)` right after the last `setBudget`/`topUp` — the rehearsal did so for both v2 and v1, and after the epoch 2 gas sample as well.

## 7-attack adversarial scorecard (pre-registered · real BSC testnet evidence)

Generated by [`script/build-scorecard.mjs`](script/build-scorecard.mjs) from `evidence/live-e2e-v2-bsc-testnet.json` + `evidence/live-e2e-bsc-testnet.json` (v1 reference) + a live re-read of calldata, receipts and chain state over the public RPC. Every number below comes from those JSON files — re-run the script to regenerate [`evidence/adversarial-scorecard.json`](evidence/adversarial-scorecard.json) (also served as [`web/scorecard.json`](web/scorecard.json)).

| # | Attack (pre-registered) | Pre-registered prediction | Observed in real evidence | Verdict |
|---|---|---|---|---|
| **A1** | **Log shape / topic count** — can a watcher tell approved from clamped by the logs? | `PaymentAttempt` 4 topics + `data=0x` for all; steady-state full log sequence (emitter · topic0 · topic count · data length) identical | `PaymentAttempt`: 4 topics / `data=0x` ×3 · `ConfidentialTransfer`: 4 topics / `data=0x` ×3 · logs per tx: **30 / 29 / 29** — the first (cold) pay has 1 extra FHEVM log `0x063ccd1b…`; the steady-state 29-log sequence of approved $250 and clamped $100 is **byte-for-byte identical** (same emitters, topic0s, counts, data lengths) · **epoch 2 (N=41 pays): all 41 txs — 20 approved, 20 clamped and the cold first pay — share one log-shape signature `09ef11c08a8ef44b`** · v1: 30/30/30 identical | ✅ **RESISTS** (steady state; epoch-1 first-ever pay fingerprinted by 1 cold log; in epoch 2 the cold pay has the same 29-log shape) |
| **A2** | **Handle == calldata input?** — does the moved handle equal the `encAmount` handle in calldata? | NO for all 3, byte-wise over 32 bytes | **3/3 `equal = false`** (22/32 bytes differ each); the transferred handle appears **0×** in calldata; the input handle appears twice (encAmount word at byte 36 + embedded in the 230-byte inputProof) · v1: all NO | ✅ **RESISTS** |
| **A3** | **Calldata length** — do approved / clamped calldata differ in length or proof size? | 388 bytes all: 4 selector + 32 vendor + 32 handle + 32 offset + 32 length + 230 proof + 26 padding | **388 / 388 / 388 bytes**, selector `0x76f0b22b` `pay(address,bytes32,bytes)`, `inputProof` 230 bytes, padding 26 · v1: 388 / 230 | ✅ **RESISTS** |
| **A4** | **Gas difference side channel** — honest report | measured from receipts; no "indistinguishable" claim without a larger sample | **epoch 1 (N=3)**: cold first approved $200 `1,035,117` · approved $250 `975,492` · clamped $100 `975,504` → +12 gas was **one calldata zero-byte difference** (121 vs 120 zero bytes); cold first − clamped = `+59,613 gas` · **epoch 2 large sample (N=41 pays, 20 approved + 20 clamped interleaved, constant gasLimit 1.6M)**: approved mean `975,502.0` (median 975,504, std 13.1, 975,468–975,516) · clamped mean `975,504.4` (median 975,504, std 11.8, 975,480–975,516) · Δ = `+2.4 gas` (95% CI −5.6…+10.4) · threshold classifier **23/40 = 57.5%** (95% Wilson CI 42.2–71.5%, permutation p = 0.407), LOO 32.5%, AUC 0.544 · gas = `976,944 − 12 × calldata zero bytes` (EIP-2028; zero-byte mean 120.15 approved vs 119.95 clamped) · cold first pay (paymentId 4) `992,604` = **+17,100 gas** · all 41 pays same 29-log shape | ✅ **RESISTS** (steady state, N=40) — gas-only classifier at chance; only the **cold first pay of an epoch** is gas-identifiable (+17,100; epoch-1 first-ever +59,613), which reveals "first pay", not the outcome |
| **A5** | **Allowlist / timing side channel** — honest report | enforced allowlist reverts **before** any FHE work: plaintext policy revert, different from a clamp (which succeeds) | blocked `pay(vendorB, enc $10)` tx [`0x4667c6c5…`](https://testnet.bscscan.com/tx/0x4667c6c55473dcc6f90a42fbd782da22864b55e3439de8b2a86effc7a4f4ed82) → **reverted, 36,320 gas, 0 logs**, `paymentCount` stayed 3, `VendorNotAllowed(address)` `0x2f4ac3f6`; an over-budget clamped pay succeeds at ~975k gas with a `PaymentAttempt` | 🔓 **LEAKS BY DESIGN** — reveals only that a non-allowlisted vendor was attempted (allowlist is public policy); no amount, no balance |
| **A6** | **ACL decryption matrix** — can anyone other than the owner (or a published snapshot) decrypt budget/spent/remaining? Can the agent decrypt more than its own ok flags? | owner: all · agent: own ok flags only · stranger: `NotEntitledError` · public decrypt fails before `publishAudit`, succeeds after | **owner** budget `$500` · spent `$450` · remaining before withdraw `$50` · after withdraw `$0` · ok `[true, true, false]` · **agent** ok `[true, true, false]`, budget/spent/remaining → `NotEntitledError` ×3 · **stranger** → `NotEntitledError` · pre-audit public decrypt → `DecryptionFailedError` → after `publishAudit` anyone public-decrypts remaining `0` · v1: owner remaining `$50`, post-audit public `$50` | ✅ **MATRIX HOLDS** |
| **A7** | **Operator revoke** — is the owner's `cUSDCMock` operator approval to AgentCapV2 / v1 still live? | `isOperator(owner, V2) == false` and `isOperator(owner, v1) == false` | evidence: before `true / true` → after **`false / false`**; live re-read at block 151673335: `isOperator(owner, V2) = false`, `isOperator(owner, v1) = false`; post-withdraw `pay()` simulation reverts `AgentNotActive` | ✅ **REVOKED** (scope: token-layer pull right only) |

**Honest limitations recorded in the scorecard (nothing hidden to make the demo look better):**
- **Gas** is public. **N=40 steady-state sample (epoch 2, 20 approved + 20 clamped, interleaved, constant 1.6M gasLimit)**: approved mean `975,502.0` (std 13.1) vs clamped mean `975,504.4` (std 11.8); Δ = `+2.4 gas` (95% CI −5.6…+10.4); gas-only threshold classifier 23/40 = 57.5% (95% Wilson CI 42.2–71.5%, permutation p = 0.407), leave-one-out 32.5%, AUC 0.544 → **no approved-vs-clamped signal**. Steady-state gasUsed is explained by calldata zero bytes: `976,944 − 12 × zeroBytes` (EIP-2028: 16 vs 4 gas per byte; 38/40 exact, 2/40 at −4 gas) — zero bytes are random ciphertext/proof content, independent of outcome. The epoch-1 `+12 gas` was exactly one zero-byte difference. **The first pay of an epoch is still gas-identifiable**: epoch 2 paymentId 4 = `992,604` (+17,100 over the steady-state model); epoch 1 first-ever pay = `1,035,117` (+59,613 vs the clamped tx) — it reveals "first pay", not the outcome. HCU (FHE compute) is metered off-chain and not visible in receipts.
- **Allowlist revert** is plaintext and visible by design — it reveals a non-allowlisted pay attempt, never an amount or balance. With enforcement off, no such revert exists; the clamp path never reverts.
- **Epoch 1's first-ever pay** emits one extra cold-path FHEVM log (30 vs 29 logs); in epoch 2 the cold first pay has the same 29-log shape as the 40 steady pays (all 41 identical log-shape signature `09ef11c08a8ef44b`).
- **Vendor side channel**: ERC-7984 gives the recipient decrypt rights over its own transferred handle → a vendor learns 1 bit (zero or not). Vendor keys were discarded in the rehearsal; recorded as handle only.
- **`setOperator(0)` scope**: it removes only the token-layer `confidentialTransferFrom` pull right (used by `setBudget`/`topUp`). It is **not** decryption rights — FHEVM ACL grants cannot be revoked (no `FHE.revoke`) — and it does not block `pay`/`withdrawRemaining` of funds already locked in the contract, which move the contract's own balance.
- **Agent ok-flag oracle**: the agent can decrypt its own `ok` flags and binary-search the remaining cap one attempt at a time; total loss stays bounded by remaining. **Threat model + v3 mitigation** in the MCP section below.

## MCP / AI-agent tool (`mcp/`, Node ESM; zero dependencies for replay / dry-run)

A stdio MCP server (newline-delimited JSON-RPC 2.0) exposing the AgentCap contract to an AI agent. **It never exposes `budget`, `spent`, `remaining` or any encrypted handle to the agent.** By default it is read-only: no private key is loaded, nothing is signed, no transaction is sent.

**Status: `replay` + `dry-run` + real `live` testnet execution (chain 97, opt-in).** `agentcap_pay` defaults to `mode=replay` (the **real recorded** BSC testnet receipt for the next or given payment id); `mode=dry-run` evaluates against the recorded epoch ledger with no tx; `mode=live` returns `LiveSigningDisabled` **unless both** `AGENTCAP_LIVE_TESTNET=1` **and** `AGENTCAP_BSC_TESTNET_AGENT_PK` are set. With the gate armed, `mode=live` encrypts the amount as `euint64` + `inputProof` through `@zama-fhe/sdk 3.9.2` and sends a **real** `AgentCapV2.pay()` transaction from the agent wallet — **hard-pinned to chain 97**: the key must derive the rehearsal agent `0x3991…5c6c` (else `AgentKeyMismatch`) and the RPC must answer `eth_chainId = 97` (else `ChainMismatch`, nothing signed; mainnet refused). **Live signing is testnet-only by design** — the agent key holds only testnet tBNB and the token is cUSDCMock (no real value). The owner key is never given to the MCP server. [`mcp/LIVE-DEMO-TRANSCRIPT.md`](mcp/LIVE-DEMO-TRANSCRIPT.md) is a real session: `agentcap_pay(vendorA, $4, mode="live")` → tx [`0x1a3da7ae…950f4f`](https://testnet.bscscan.com/tx/0x1a3da7aecab2c254daafb5bd77d7b22f7272d75f2ab4ec70c7d9ca4876950f4f) `status=1`, `ok=true` (paymentId 45, remaining $10 → $6); `agentcap_pay(vendorA, $15, mode="live")` → tx [`0xb6d11ff4…8b0761`](https://testnet.bscscan.com/tx/0xb6d11ff458626905732ca745d959c11ced6b35661017eeb6fdc37952ea8b0761) `status=1`, **clamped to `$0`** (paymentId 46, remaining stays $6, epoch still Active); a non-allowlisted vendorB pay is refused locally (`VendorNotAllowed`, no tx). Machine-readable: [`evidence/mcp-live-demo-v2.json`](evidence/mcp-live-demo-v2.json) — **privacy assertion: 8 agent-visible responses, 0 budget/spent/remaining keys, 0 encrypted handles** (only public tx hashes).

| Tool | Input | Returns | Never returns |
|---|---|---|---|
| `agentcap_status` | `{ agent? }` | live `eth_call` on AgentCapV2: chainId 97, contract/token/owner, lifecycle `status` (Unfunded / Active / Withdrawn), `active`, `funded`, `audited`, `paymentCount`, `epoch`, `allowlist { enforced, vendorA_allowed, vendorB_allowed }` | budget / spent / remaining or their handles |
| `agentcap_pay` | `{ vendor?, amountUsdc?, mode?: "replay"\|"dry-run"\|"live", paymentId? }` | `mode=replay` (default): the **real recorded** BSC testnet receipt for the next (or given) paymentId — `{ ok, clamped, paymentId, vendor, amountUsdc, txHash, blockNumber, gasUsed, explorer }`; `mode=dry-run`: `{ ok, clamped }` against the recorded epoch ledger without a tx; non-allowlisted vendor → `{ error: "VendorNotAllowed" }` (replay: the recorded reverted tx; live: refused locally, no tx); `mode=live` → `{ error: "LiveSigningDisabled" }` unless `AGENTCAP_LIVE_TESTNET=1` + `AGENTCAP_BSC_TESTNET_AGENT_PK` arm the chain-97-only live signer → real tx + own `ok` flag (`ok`, `clamped`, `paymentId`, `txHash`, `blockNumber`, `gasUsed`, `explorer`); by default read-only | balances; no forged signatures; no encrypted handles |
| `agentcap_receipt` | `{ paymentId }` | live `eth_getLogs` `PaymentAttempt(paymentId)` on AgentCapV2 (tx, block, agent, vendor, 4 topics, `data=0x`) + tx status/gas + the recorded off-chain user-decrypt ok flag (entitled: agent + owner) | budget / spent / remaining |

On-chain pay flow that the tool describes: encrypt `amount` as `euint64` + `inputProof` via the Zama FHEVM relayer → `AgentCapV2.pay(vendor, encAmount, inputProof)` → `ok = amount <= remaining`, `paid = ok ? amount : 0` on ciphertext → `cUSDCMock.confidentialTransfer(vendor, paid)` → uniform `PaymentAttempt`. An over-budget attempt is clamped to an encrypted zero and never reverts; the agent learns only its own `ok` flag.

```bash
node mcp/server.mjs        # stdio MCP server (tools/list, tools/call) — read-only by default
node mcp/selftest.mjs      # 42/42 checks: protocol, live status, 3 replay receipts, VendorNotAllowed, dry-run, live disabled, live-gate negative tests (armed without key / wrong key), receipts 1..3, privacy scan
node mcp/demo-agent.mjs    # simulated AI agent: pays $200 ✓, $250 ✓, $100 → clamped=true → stops; never sees a balance
# opt-in live testnet signing (chain 97 only; the key comes from the env and is never printed):
# AGENTCAP_LIVE_TESTNET=1 AGENTCAP_BSC_TESTNET_AGENT_PK="$AGENTCAP_BSC_TESTNET_AGENT_PK" node mcp/server.mjs
# node mcp/live-demo.mjs pay1 | pay2 | final    → mcp/LIVE-DEMO-TRANSCRIPT.md + evidence/mcp-live-demo-v2.json
```

The full run output is in [`mcp/DEMO-TRANSCRIPT.md`](mcp/DEMO-TRANSCRIPT.md) (284 lines): the simulated agent calls `agentcap_status`, then `agentcap_pay` three times (replay of the real receipts `0x97e04e5f…`, `0xbf18036e…`, `0xbe9eb847…`), receives `clamped: true` on #3, **stops**, pulls receipts 1–3, and the transcript ends with the privacy assertion: **0 budget/spent/remaining keys, 0 encrypted handles** in any agent-visible response. Files: [`mcp/server.mjs`](mcp/server.mjs) · [`mcp/live-testnet.mjs`](mcp/live-testnet.mjs) (opt-in chain-97 live signer) · [`mcp/tools.json`](mcp/tools.json) (standard JSON-Schema tool definitions) · [`mcp/selftest.mjs`](mcp/selftest.mjs) · [`mcp/demo-agent.mjs`](mcp/demo-agent.mjs) · [`mcp/live-demo.mjs`](mcp/live-demo.mjs).

The **live** run is in [`mcp/LIVE-DEMO-TRANSCRIPT.md`](mcp/LIVE-DEMO-TRANSCRIPT.md) (real MCP stdio JSON-RPC exchange): 2 real BSC testnet txs from the agent wallet through `agentcap_pay(mode="live")` — paymentId **45** `$4` → `ok=true` approved (tx `0x1a3da7ae…950f4f`, block 151688106, gas 975,504) and paymentId **46** `$15` → `ok=false` clamped to `$0`, no revert (tx `0xb6d11ff4…8b0761`, block 151688168, gas 975,516; same 29-log shape); `paymentCount` 44 → 46, epoch 2 still Active; owner check: budget `$31` / spent `$25` / remaining `$6`. Privacy: 8 agent-visible responses, **0 balance keys, 0 encrypted handles**. Evidence: [`evidence/mcp-live-demo-v2.json`](evidence/mcp-live-demo-v2.json).

### Threat model — the `ok` boolean oracle (and v3 mitigation)

Every `pay()` stores its `ok` flag as an encrypted `ebool` with ACL grants to **the agent** and the owner (`FHE.allow(ok, msg.sender)`, `FHE.allow(ok, owner)`). That is deliberate — the agent needs to know whether its attempt went through — but it is an oracle: an agent can decrypt its own `ok` flags and **binary-search `remaining`** by probing amounts (≈ log₂(remaining) attempts; total loss stays bounded by the remaining budget because only approved attempts move funds).

- **What the oracle leaks**: 1 bit per attempt (approved or not) about `remaining` — to **the agent itself**, the party the cap constrains. A chain watcher learns nothing from it: `PaymentAttempt` is uniform (4 topics, `data = 0x`), handles are fresh pseudorandom values, calldata length is fixed 388 bytes and, at N=40, `gasUsed` carries no outcome signal (attack A4).
- **Why it still matters**: the agent could learn the cap is nearly exhausted and time its attempts, and a compromised agent gains a measurement channel on the owner's funding policy.
- **v3 mitigation (planned, not in v2)**: make `pay()` return a **single uniform receipt** (e.g. a receipt handle for `(paymentId, paidHandle)`) and grant decrypt rights on `ok` to the **owner only** (`FHE.allow(ok, owner)`, no `allow(ok, agent)`), so the agent's view of every attempt is identical whether it was approved or clamped; only the owner can resolve `ok` off-chain. Combined with constant-gas failure modes this closes the last adaptive probe channel. The v2 behaviour is documented here and bounded by `remaining` until then.

## Judge Mode — GitHub Pages, no wallet

<https://xuy227606-star.github.io/agentcap/> opens on the **Judge Mode · 免钱包验证** tab:

- **60-Second Judge Strip** at the top of Judge Mode: 6 tick-boxes — encrypted budget (`euint64`) · agent never sees balance (MCP + ACL) · approved payment executes (`$200` / `$250` + live MCP `$4`) · over-budget silently clamps to `$0` (never reverts) · observers can't tell (`N=40` gas `p=0.407`, `3/3` handle ≠ calldata, `29/29` logs) · real attacks & limits published (`6 resist · 1 leaks by design` + `ok` oracle disclosed) — plus a LIVE MCP row linking the 2 real live tx (`web/mcp-live-demo-v2.json`).
- **Live on-chain read of AgentCapV2** directly from the public BSC testnet RPC (`eth_call` from the browser): `paymentCount() = 46`, **`statusOf(agent) = 1 (Active)`**, **`isActive = true`**, `isFunded = true`, `isAudited = false`, **`epochOf(agent) = 2`**, `isAllowlistEnforced = true`, `isVendorAllowed(agent, vendorA/vendorB) = true/false`, **`cUSDCMock.isOperator(owner, AgentCapV2) = false`**, **`isOperator(owner, v1) = false`**. (Epoch 1 was closed with `withdrawRemaining` and stays as historical evidence; **Epoch 2 is the live epoch: Active, budget $31 / spent $25 / remaining $6 after the 41-pay gas sample + 2 live MCP pays (id 45 `$4` approved, id 46 `$15` clamped), token pull right already revoked** — the locked budget can still be paid because the contract moves its own balance.)
- **7-attack scorecard** rendered from `web/scorecard.json` with every attack's hypothesis, pre-registration, observed numbers, verdict and caveats.
- **One-click recompute** `ConfidentialTransfer handle ≠ calldata`: fetches `eth_getTransactionByHash` + `eth_getTransactionReceipt` for the 3 pay txs in the browser, reads the `encAmount` handle from calldata bytes 36–68 and the moved handle from `ConfidentialTransfer.topics[3]`, compares them byte-by-byte → `3/3 NO ✓` (22/32 bytes differ each), plus the log shape and calldata length of each tx.
- **13 real v2 tx table** (epoch 1 rehearsal) + deploy tx with BscScan links, block, gas, signer and status (`12 success · 1 reverted`), and the decrypt/revoke/gas summary.
- **Epoch 2 gas-sample panel** — 41 pays (1 cold + 20 approved + 20 clamped), the gas-only classifier result (23/40 = 57.5%, 95% Wilson CI 42.2–71.5%, permutation p = 0.407, LOO 32.5%, AUC 0.544), the calldata-zero-byte decomposition and the live Epoch 2 state.
- Screenshot of the deployed page: [`bounties/bnb-privacy/agentcap-v2-judge-active-2026-12-31.png`](../agentcap-v2-judge-active-2026-12-31.png).

The original **🧪 Simulation mode** (3 panels Owner / Agent / Chain Watcher, no wallet, no network) is kept in its own tab behind a prominent amber **`SIMULATION MODE`** badge. The **🔌 Live panel · v1 legacy** tab keeps the wallet-connected walkthrough wired to the archived v1 contract.

## Live v2 rehearsal on BSC testnet — Epoch 1 (2026-12-31)

Network: BSC testnet (chain 97) · [AgentCapV2 `0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13`](https://testnet.bscscan.com/address/0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13) · owner `0x533C87207f83926afe136eE3464C2a63f87d14DC` · agent `0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c` · vendorA `0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a` · vendorB `0xCdDF5e0CdE020464C8DBd6BFc9Fcd6707D834d28` (not allowlisted). All tx legacy gas 0.1 gwei; private keys never left the vault.

Deploy: tx [`0x4d11c2ea489d536f3a194b9e5a0a3106a1a4a7ac80e1d24c522fea7d4b19021e`](https://testnet.bscscan.com/tx/0x4d11c2ea489d536f3a194b9e5a0a3106a1a4a7ac80e1d24c522fea7d4b19021e) · block 151670271 · 2,076,723 gas · constructor `(cUSDCMock, owner)`.

It follows the v1 flow plus the v2 features: `setBudget $300` → **`topUp $200`** → allowlist vendorA + enforce → **pay vendorB $10 → reverted `VendorNotAllowed`** → pay vendorA $200 ✓ → pay vendorA $250 ✓ → pay vendorA $100 → **clamped to $0, no revert** → **`withdrawRemaining`** (returns $50) → `publishAudit` (remaining = 0, public) → **revoke `setOperator` on v2 and v1**.

| # | Step | Tx (BscScan) | Block · gas | Signer · status |
|---|---|---|---|---|
| 1 | `cUSDCMock.setOperator(AgentCapV2, +1d)` | [`0xbc227a41…eddf778`](https://testnet.bscscan.com/tx/0xbc227a413a766679580b041e15564590430d4a507094049f2c90a12e2eddf778) | 151670793 · 51,210 | owner · success |
| 2 | `AgentCapV2.setBudget(agent, enc $300)` | [`0x965c4f2b…b4b0bf85`](https://testnet.bscscan.com/tx/0x965c4f2be80d71a7954ac26a133ee5f8f28189837398f37e836734d8b4b0bf85) | 151670833 · 900,928 · calldata 388 B | owner · success |
| 3 | `AgentCapV2.topUp(agent, enc $200)` | [`0xaab33485…d03956165`](https://testnet.bscscan.com/tx/0xaab33485a67736ddb525ec05afad724decdad661d9807d4a6e20005d03956165) | 151670864 · 702,344 · 388 B | owner · success |
| 4 | `setVendorAllowed(agent, vendorA, true)` | [`0xc0671c0c…a5323498`](https://testnet.bscscan.com/tx/0xc0671c0cb3436998b82951d4228f4106ca86759c4130989befda5b5ca5323498) | 151670875 · 49,121 | owner · success |
| 5 | `setEnforceAllowlist(agent, true)` | [`0x64172bc3…a239b7f9`](https://testnet.bscscan.com/tx/0x64172bc3a29e5bef00efa6de9ce4f18c05f0d5f06086f1b49fa7d610a239b7f9) | 151670886 · 30,997 | owner · success |
| 6 | `pay(vendorB, enc $10)` → **revert `VendorNotAllowed`** | [`0x4667c6c5…a4f4ed82`](https://testnet.bscscan.com/tx/0x4667c6c55473dcc6f90a42fbd782da22864b55e3439de8b2a86effc7a4f4ed82) | 151670934 · 36,320 · 0 logs | agent · **reverted** |
| 7 | `pay(vendorA, enc $200)` → approved (ok) | [`0x97e04e5f…f379c76c`](https://testnet.bscscan.com/tx/0x97e04e5fcf783a87e28f01b4b04ffda350b87c9bdd595bb7f0d5af1fd379c76c) | 151670965 · 1,035,117 · 388 B | agent · success |
| 8 | `pay(vendorA, enc $250)` → approved (ok) | [`0xbf18036e…a6ddbf5`](https://testnet.bscscan.com/tx/0xbf18036e2ddb7a0e540aca3b8436dfb23be09c89a2e86d273c403807da6ddbf5) | 151670996 · 975,492 · 388 B | agent · success |
| 9 | `pay(vendorA, enc $100)` → **clamped to $0, no revert** | [`0xbe9eb847…605b7d4f`](https://testnet.bscscan.com/tx/0xbe9eb847747dd7fdfcc4f59712fc530dd9543af7015b0a805d7b5244605b7d4f) | 151671026 · 975,504 · 388 B | agent · success |
| 10 | `withdrawRemaining(agent)` → returns $50 | [`0xa061f53e…bb5990f0`](https://testnet.bscscan.com/tx/0xa061f53e69d8cc9548a8a08d499a24dee0cebad3a970d926fbb01eb1bb5990f0) | 151671062 · 470,701 | owner · success |
| 11 | `publishAudit(agent)` → remaining = 0 public | [`0x9d998c69…f35b50941`](https://testnet.bscscan.com/tx/0x9d998c69e236e507f5b09b24d8cbe02000dcbeb34080831607ea567f35b50941) | 151671074 · 86,919 | owner · success |
| 12 | `cUSDCMock.setOperator(AgentCapV2, 0)` — revoke | [`0x890b8840…ff8de78`](https://testnet.bscscan.com/tx/0x890b88407f4de36a84cc4fef8a4b81f61dc3e0f3ee31b80aaa80d1958ff8de78) | 151671961 · 29,262 | owner · success |
| 13 | `cUSDCMock.setOperator(AgentCap v1, 0)` — revoke | [`0xe663672e…1f17ab84`](https://testnet.bscscan.com/tx/0xe663672e7adf65200ecc2074c74594ba99e6bdc9e1c1989cac0b72be1f17ab84) | 151671971 · 29,262 | owner · success |

Decrypts (off-chain FHEVM relayer — user-decrypt / public decrypt):
- **Owner** → budget `$500` (`300 + 200`), spent `$450`, remaining before withdraw `$50`, remaining after withdraw `$0`, `paymentOkOf(1..3) = [true, true, false]`, `lastOk = false`.
- **Agent** → `paymentOkOf(1..3) = [true, true, false]`; agent decrypt of budget / spent / remaining → `NotEntitledError` ×3.
- **Stranger** (`0xFDee…Cd6A`) → decrypt remaining (pre-withdraw handle) → `NotEntitledError`.
- **Before `publishAudit`** → public decrypt → `DecryptionFailedError`; **after `publishAudit`** → anyone public-decrypts remaining = `0` (`0` base units).
- **After withdraw + audit + revoke**, `pay()` simulation → `AgentNotActive`.

Handles (`evidence/live-e2e-v2-bsc-testnet.json`): `budget = 0xa38a120b…610500`, `spent = 0x7c22a7f2…610500`, `remaining (before withdraw) = 0xc8f6b138…610500`, `remaining (after withdraw / audit) = 0xeb179282…610500`, `paymentOkOf(1..3) = 0xafa467ce…610000`, `0x10523b6f…610000`, `0x3bf1affc…610000`.
Moved handles (`ConfidentialTransfer.topics[3]`, none equal to a calldata input): `0x3b54d559…610500`, `0x5b28e43a…610500`, `0x7eb32330…610500`.

## Epoch 2 gas side-channel large sample (N=41 pays · 2026-12-31)

Goal: settle attack A4 — does `gasUsed` separate an approved from a clamped `pay()`? — with a real BSC testnet sample, zero cost, same contract (`src/AgentCapV2.sol` unchanged), zero redeploy.

**Design (pre-registered in the evidence file).** Owner re-grants `cUSDCMock.setOperator(AgentCapV2, now+1d)` → `setBudget(agent, enc $31)` opens **Epoch 2** (`epoch = 2`, status `Active`) → the agent wallet sends **41 `pay(vendorA, …)` txs** with an **interleaved** schedule and a **constant gasLimit 1,600,000** (legacy 0.1 gwei), so the only gas-side variable is `gasUsed`:

1. `paymentId 4` — `$1` → approved, **cold first pay of the epoch** (excluded from the steady-state classifier)
2. then 20 pairs `i = 1..20`: `$1` → **approved** (remaining 30 → 10), `$100` → **clamped to 0** (100 > remaining always; no revert)

Then owner revokes `setOperator(AgentCapV2, 0)`. **Epoch 2 is left Active** for judges (no `withdrawRemaining`), `isOperator(owner, AgentCapV2) = false`, and a post-revoke `pay()` eth_call simulation still succeeds.

**Real results** ([`evidence/gas-sample-v2-bsc-testnet.json`](evidence/gas-sample-v2-bsc-testnet.json) · [`evidence/gas-sample-stats.json`](evidence/gas-sample-stats.json) · generator [`script/gas-stats.py`](script/gas-stats.py)):

| Metric | Steady approved (n=20) | Clamped (n=20) |
|---|---|---|
| mean gasUsed | **975,502.0** | **975,504.4** |
| median | 975,504 | 975,504 |
| std (sample) | 13.1 | 11.8 |
| min – max | 975,468 – 975,516 | 975,480 – 975,516 |

- **Δ clamped − approved = +2.4 gas** (Welch 95% CI −5.6 … +10.4; paired diffs mean +2.4, median 0, range −24 … +48).
- **Gas-only threshold classifier** (predict clamped if `gasUsed ≥ t`): best in-sample threshold 975,512 → **23/40 = 57.5%** (95% Wilson CI 42.2%–71.5%), permutation p = 0.407 (5,000 random 20/20 relabelings) · leave-one-out 13/40 = 32.5% (CI 20.1%–48.0%) · AUC 0.544 (0.5 = coin flip) → **no approved-vs-clamped signal**.
- **Mechanism**: steady-state `gasUsed = 976,944 − 12 × calldataZeroBytes` (38/40 exact, 2/40 at −4 gas) — EIP-2028 prices a zero calldata byte at 4 gas vs 16 for a non-zero byte (−12 gas per zero byte). Zero bytes come from the random ciphertext handle + 230-byte input proof (mean 120.15 approved vs 119.95 clamped, Welch 95% CI −0.87…+0.47) — independent of the outcome. The epoch-1 `+12 gas` was exactly one zero-byte difference (approved $250 had 121 zero bytes, clamped $100 had 120).
- **Cold first pay** (`paymentId 4`, tx [`0xf436373a…e8754a8`](https://testnet.bscscan.com/tx/0xf436373af223c6be6f64fcbe123644bc7b29dcfa3c4d49dcec18eeea7e8754a8)): `992,604` = **+17,100 gas** over the steady-state model at the same zero-byte count — the first pay of an epoch is still gas-identifiable (it reveals "first pay", not approved vs clamped). In epoch 2 it has the same 29-log shape as the other 40 pays (all 41 share log-shape signature `09ef11c08a8ef44b`).
- **Owner decrypt** of the 41 `paymentOkOf(id)` flags (ids 4–44) matches the classification **41/41**: all approved ids → `true`, all clamped ids → `false`; final budget `$31`, spent `$21`, remaining `$10`, `lastOk = false`.

| Epoch 2 step | Tx (BscScan) | Block · gas |
|---|---|---|
| `cUSDCMock.setOperator(AgentCapV2, +1d)` | [`0xa6fb880d…4e7403`](https://testnet.bscscan.com/tx/0xa6fb880dff01bb0dc154f98bc58b04653a4304f448a609d5be034f5f6f4e7403) | 151683334 · 51,210 |
| `AgentCapV2.setBudget(agent, enc $31)` | [`0xd3454501…cd434b`](https://testnet.bscscan.com/tx/0xd34545010e8f9cfd1093fae1b8517a37e807daff08d9a5797464f0284ecd434b) | 151683374 · 770,915 |
| 41 × `pay(vendorA, $1/$100)` (agent) | `paymentId 4…44`, all 41 tx hashes in the evidence JSON | blocks 151683423–151684765 · 975,468–992,604 each |
| `cUSDCMock.setOperator(AgentCapV2, 0)` — revoke | [`0x6f6a7b85…d7252e52`](https://testnet.bscscan.com/tx/0x6f6a7b859974e63642efb9268153dcc712c3b670a6913261d446902fd7252e52) | 151684884 · 29,262 |

Totals: **44 tx · 40,864,119 gas · 0.0040864119 tBNB** (all testnet; faucet tBNB only, zero real money). Final balances: owner `0.0891975441 tBNB`, agent `0.005398762 tBNB`.
Final Epoch 2 state: `statusOf = 1 (Active)` · `isActive = true` · `epochOf = 2` · `isFunded = true` · `isAudited = false` (the fresh epoch-2 remaining handle is private again; epoch 1's published snapshot stays public) · `paymentCount = 44` · `isAllowlistEnforced = true` · `isVendorAllowed(vendorA) = true` · `isOperator(owner, AgentCapV2) = false` · `isOperator(owner, v1) = false`.

## Verified source code

The deployed bytecode at `0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13` is verified in both registries; `src/AgentCapV2.sol` has not been modified since deployment (v1, `0x9523…21c0`, is verified the same way — see the v1 archive).

| Registry | Result |
|---|---|
| **BscScan Testnet** — [`#code`](https://testnet.bscscan.com/address/0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13#code) | **Source Code Verified · Exact Match** — `AgentCapV2`, Solidity `0.8.24`, optimizer 200 runs, `cancun`; constructor args decoded (`token_ = 0xbD875FBC6048461f703691793049Da082CeF9e78`, `owner_ = 0x533C87207f83926afe136eE3464C2a63f87D14DC`) — screenshots: [`evidence/verify-v2-bscscan-exact-match.png`](evidence/verify-v2-bscscan-exact-match.png), [`evidence/verify-v2-bscscan-source.png`](evidence/verify-v2-bscscan-source.png) |
| **Sourcify** — [lookup, chain 97](https://sourcify.dev/#/lookup/0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13) | **`exact_match`** — `creationMatch: exact_match`, `runtimeMatch: exact_match`, verified `2026-12-31T10:38:46Z`; published sources include `src/AgentCapV2.sol` + FHEVM 0.14.9 libs — receipt: [`evidence/verify-v2-sourcify.json`](evidence/verify-v2-sourcify.json) |

## Contract API (AgentCapV2)

| Function | Who | What |
|---|---|---|
| `setBudget(address agent, externalEuint64 encBudget, bytes inputProof)` | owner only | Opens a funding epoch (or funds an empty slot): `FHE.fromExternal` → `allowTransient` → `cUSDCMock.confidentialTransferFrom(owner, this, budget)` → credits the returned `moved` handle; sets `spent = 0`, `remaining = moved`, `epoch += 1`, `status = Active`. Strict CEI + `nonReentrant`. Reverts `BudgetAlreadySet` while Active. |
| `topUp(address agent, externalEuint64 encAmount, bytes inputProof)` | owner only | Adds to an Active epoch: `budget = FHE.add(budget, moved)`, `remaining = FHE.add(remaining, moved)`; preserves `spent` and history. |
| `pay(address vendor, externalEuint64 encAmount, bytes inputProof) returns (uint256 paymentId)` | assigned agent only, Active epoch | `ok = FHE.le(amount, remaining)`, `paid = FHE.select(ok, amount, 0)`, `confidentialTransfer(vendor, paid)`, `spent += paid`, `remaining = budget - spent`; stores `ok` (`allow(agent)`, `allow(owner)`); emits uniform `PaymentAttempt(paymentId, agent, vendor)`. **Never reverts on overspend.** If `enforceAllowlist` is on and `vendor` is not allowed → reverts `VendorNotAllowed(vendor)` before any FHE work. `nonReentrant`. |
| `withdrawRemaining(address agent)` | owner only | Effects first: `status = Withdrawn`, `remaining = enc 0` (owner ACL), `allowTransient(oldRemaining, token)` → `token.confidentialTransfer(owner, oldRemaining)`; emits `RemainingWithdrawn(agent, handle)`. `budget` / `spent` kept for the record. |
| `publishAudit(address agent)` | owner only | `FHE.makePubliclyDecryptable(remaining)` — **irreversible**. After withdraw the remaining handle is an encrypted zero, so this publishes "remaining = 0" as the closing snapshot. Reverts `AlreadyPublished` on the same snapshot. |
| `setVendorAllowed(agent, vendor, allowed)` / `setEnforceAllowlist(agent, enabled)` | owner only | Public vendor policy (mapping is public by design). Enforced before any FHE work inside `pay`. |
| getters | anyone | `budgetOf` / `spentOf` / `remainingOf` / `lastOkOf` / `paymentOkOf(id)` → **handles only**; `paymentCount`, `paymentAgentOf(id)`, `paymentVendorOf(id)`, `lastPaymentIdOf`, `epochOf`, `statusOf`, `isFunded`, `isActive`, `isAudited`, `isVendorAllowed`, `isAllowlistEnforced`. |

Events: `BudgetSet(agent, budgetHandle, epoch)`, `TopUp(agent, movedHandle, epoch)`, `PaymentAttempt(paymentId, agent, vendor)` (no amount, no flag), `RemainingWithdrawn(agent, amountHandle)`, `AuditPublished(agent, remainingHandle)`, `VendorAllowlistUpdated(agent, vendor, allowed)`, `AllowlistEnforcementUpdated(agent, enabled)`.

## Who can decrypt (v2)

| Value | Type | Owner | Agent | Vendor | Chain watcher |
|---|---|---|---|---|---|
| `budget`, `spent` | `euint64` | ✅ | ❌ | ❌ | ❌ |
| `remaining` | `euint64` | ✅ | ❌ | ❌ | ❌ → ✅ **after `publishAudit`** (irreversible snapshot) |
| `lastOk` / `paymentOkOf(paymentId)` | `ebool` | ✅ | ✅ (own attempts) | ❌ | ❌ |
| `paid` (`transferred` handle in `ConfidentialTransfer`) | `euint64` | ❌ | ❌ | ✅ (own payment only → 1 bit: 0 or not) | ❌ (handle public, plaintext not decryptable) |

Every decrypt above is an off-chain Zama relayer call signed by the reader; the contract never sees plaintext. Public getters return handles, never values.

## 30-second local verification

Requires Foundry (tested `forge 1.11.0`, solc 0.8.24, evm `cancun`; dependencies vendored in `dependencies/` and `lib/`) and Node ≥ 20 for the MCP tool / scorecard generator.

```bash
git clone https://github.com/xuy227606-star/agentcap.git && cd agentcap
forge build && forge test            # 39 tests passed (v2 31 + v1 8)
node mcp/selftest.mjs                # ALL PASS — 42/42 checks (live RPC + replay evidence + live-gate negative tests)
python3 script/gas-stats.py          # regenerates evidence/gas-sample-stats.json from the epoch-2 gas sample
node script/build-scorecard.mjs      # regenerates evidence/adversarial-scorecard.json + web/scorecard.json
python3 -m http.server 8080          # → http://localhost:8080/web/  (Judge Mode tab)
```

Verified output (2026-12-31): `forge test` → `Ran 2 test suites … 39 tests passed, 0 failed, 0 skipped (39 total tests)` (v2 suite `31 passed`, v1 suite `8 passed`). `node mcp/selftest.mjs` → `ALL PASS — 42/42 checks passed`.

What the v2 tests cover: FHE clamp arithmetic (approved / clamped / exact boundary / zero amount), `nonReentrant` + CEI (reentrant token mock), `topUp` in-epoch and multi-accumulation, `withdrawRemaining` (returns unspent, zeroes remaining, owner-only, unfunded/withdrawn reverts, multi-epoch), `publishAudit` (pre/post withdraw, irreversibility, non-owner), vendor allowlist (blocks non-allowlisted vendor, `VendorNotAllowed`, enforced revert before FHE, no `PaymentAttempt` on policy revert), uniform `PaymentAttempt` events (4 topics, `data=0x`), ACL decryption matrix, and multi-epoch flows after withdraw.

## Repo layout

```
agentcap/
├─ src/
│  ├─ AgentCapV2.sol               # current contract (custom nonReentrant + CEI, topUp, withdrawRemaining, vendor allowlist, epochs)
│  ├─ AgentCap.sol                 # v1 (kept for the archive, tag v1-mvp)
│  ├─ interfaces/IConfidentialERC20.sol · mocks/MockCUSDCTest.sol
├─ test/AgentCapV2.t.sol (31) · test/AgentCap.t.sol (8)
├─ script/DeployV2.s.sol · script/Deploy.s.sol · script/live-e2e-v2.mjs · script/live-e2e.mjs
├─ script/build-scorecard.mjs      # generates the 7-attack scorecard from real evidence + live RPC re-reads
├─ script/gas-stats.py             # statistics for the epoch-2 gas sample (zero deps): means, classifier, Wilson CI, permutation p, decomposition
├─ script/gas-sample-v2.mjs        # runner for the epoch-2 N=41 pay sample (owner/agent keys from env; resume-safe)
├─ evidence/
│  ├─ live-e2e-v2-bsc-testnet.json     # epoch-1 rehearsal: 13 real tx, logs, decrypts, gas comparison, revoke check (v2)
│  ├─ gas-sample-v2-bsc-testnet.json   # epoch-2 gas sample: 41 pays (tx, block, gasUsed, calldata zero bytes, logs) + setup/revoke + decrypts + final Epoch 2 state
│  ├─ gas-sample-stats.json            # gas statistics: distributions, threshold classifier + 95% Wilson CI, LOO, permutation p, AUC, decomposition
│  ├─ adversarial-scorecard.json       # 7 pre-registered attacks: 6 resist · 1 by design
│  ├─ live-e2e-bsc-testnet.json        # v1 rehearsal record (10 tx)
│  └─ verify-v2-sourcify.json · verify-v2-bscscan-*.png
├─ mcp/                            # stdio MCP server (zero deps): server.mjs · tools.json · selftest.mjs · demo-agent.mjs · DEMO-TRANSCRIPT.md
├─ web/                            # GitHub Pages: index.html (tabs: Judge Mode · Simulation · Live v1) · judge.js · app.js · live.js · fhevm.js
│  ├─ scorecard.json · v2-evidence.json · evidence.json · styles.css · vendor/agentcap-sdk.bundle.js
├─ docs/v1-archive.md              # archived v1 README (v1 MVP, 8/8 tests, 10 tx)
├─ docs/JUDGE-FAQ.md               # 20 hard Zama-judge questions, answered with on-chain evidence
└─ README.md · LICENSE
```

## v1 archive

AgentCap v1 — `0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0` (tag `v1-mvp`), 8/8 tests, 10 real tx, operator revoked — is preserved for the record in **[docs/v1-archive.md](docs/v1-archive.md)** and `evidence/live-e2e-bsc-testnet.json`. The v1 wallet panel still lives under the **🔌 Live panel · v1 legacy** tab of the Pages app. v1's limitations (CEI/reentrancy, no `topUp`/`withdraw`, no allowlist, standing operator approval) are the reason v2 exists.

## Next steps

1. Video pitch (YouTube **Unlisted preview uploaded**: <https://youtu.be/-TYKXZjNwak>; switch to Public), X thread and HackQuest form submission (repo + live app + video + X post) — pending final submission; HackQuest closes 2027-01-15 23:59 UTC.
2. v3: close the agent `ok`-flag oracle (uniform receipt + owner-only decrypt of `ok`), constant-gas failure modes, then mainnet path (audit, multisig owner, pause, non-upgradeable ERC-7984 token).
3. ~~Larger gas sample (≥30 approved + ≥30 clamped pays) to settle attack A4~~ — **done**: epoch 2 N=40 steady-state sample (20 approved + 20 clamped), classifier at chance, gas explained by calldata zero bytes (see the Epoch 2 section and scorecard A4).

## Judge stress-test FAQ

20 hard questions a skeptical Zama technical judge would ask — FHE design, side channels (incl. the N=40 gas sample), MCP / positioning, engineering and mainnet path — each answered with tx hashes, contract line numbers and evidence JSON numbers: **[docs/JUDGE-FAQ.md](docs/JUDGE-FAQ.md)**.
