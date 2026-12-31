# AgentCap v2 — Judge Stress-Test FAQ

### 20 hard questions a skeptical Zama technical judge would ask — each answered with on-chain evidence

> **How to read this.** Every answer points to at least one of: the verified contract source (`src/AgentCapV2.sol`, with line numbers), a real BSC testnet transaction on **AgentCapV2** [`0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13`](https://testnet.bscscan.com/address/0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13#code), or a field in `evidence/*.json`. Where something **does leak** or is **not done yet**, the answer says so first.
>
> Snapshot: **2026-12-31**, live re-read at BSC testnet block **151,685,521** (`evidence/adversarial-scorecard.json → liveRecheck`). Contract source unchanged since deploy (BscScan Exact Match + Sourcify `exact_match`, `2026-12-31T10:38:46Z`).

---

## Evidence base (the only sources cited below)

| Item | Value |
|---|---|
| Contract | `AgentCapV2` at `0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13` (BSC testnet, chain 97, FHEVM 0.14.9, solc 0.8.24) |
| Deploy tx | [`0x4d11c2ea…b19021e`](https://testnet.bscscan.com/tx/0x4d11c2ea489d536f3a194b9e5a0a3106a1a4a7ac80e1d24c522fea7d4b19021e) · block 151,670,271 · 2,076,723 gas |
| Token | `cUSDCMock` `0xbD875FBC6048461f703691793049Da082CeF9e78` (ERC-7984, **not** `cUSDT`) |
| Roles | owner `0x533C87207f83926afe136eE3464C2a63f87d14DC` · agent `0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c` · vendorA `0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a` (allowlisted) · vendorB `0xCdDF5e0CdE020464C8DBd6BFc9Fcd6707D834d28` (not allowlisted) |
| Epoch 1 rehearsal | 13 tx (12 success + 1 reverted allowlist attempt) · 5,373,177 gas · 0.000537318 tBNB — `evidence/live-e2e-v2-bsc-testnet.json` |
| Epoch 2 gas sample | 44 tx · 41 `pay()` (1 cold + 20 approved + 20 clamped) · 40,864,119 gas · 0.0040864119 tBNB — `evidence/gas-sample-v2-bsc-testnet.json`, statistics in `evidence/gas-sample-stats.json` |
| 7-attack scorecard | 6 resist · 1 leaks by design — `evidence/adversarial-scorecard.json` |
| Tests | `forge test` 39/39 (v2 31 + v1 8) — `test/AgentCapV2.t.sol`, `test/AgentCap.t.sol` |
| Source verification | `evidence/verify-v2-sourcify.json` (Sourcify match 64547024, creation + runtime `exact_match`) + `evidence/verify-v2-bscscan-exact-match.png` |

---

## Verdict summary (20 questions)

| # | Question | Verdict |
|---|---|---|
| Q1 | `FHE.le` + `FHE.select` clamp instead of `require`? | Design choice — the only one that keeps the failure bit encrypted |
| Q2 | Why is the `ConfidentialTransfer` handle ≠ calldata handle? What is `…610500`? | **RESISTS** (A2) — 3/3 handle ≠ input, 22/32 bytes differ; suffix is chainId/type/version |
| Q3 | Why does `setOperator(0)` not revoke decrypt rights? Why no `FHE.revoke`? | **Scoped correctly** — token pull right only; ACL is add-only by FHEVM design (A6, A7) |
| Q4 | Is `publishAudit` an irreversible leak? What if withdrawn first? | **By design, bounded** — one snapshot handle only; after withdraw it publishes `0` |
| Q5 | Why no formal indistinguishability proof for the silent clamp? | **Honest gap** — structural argument + pre-registered empirical tests, no machine-checked proof |
| Q6 | What was Epoch 1's `+12 gas`? Full N=40 result | **RESISTS (steady state, N=40)** — Δ +2.4 gas; classifier at chance; root cause = EIP-2028 zero bytes |
| Q7 | Cold first pay `+17,100` / `+59,613` gas — leak? | **Leaks "first pay of an epoch" only** — not the outcome |
| Q8 | Agent `ok` boolean binary-search oracle — how is it prevented? | **Open in v2, bounded by `remaining`** — v3 design: uniform receipt, owner-only `ok` |
| Q9 | Plaintext `VendorNotAllowed` revert — privacy leak? | **LEAKS BY DESIGN** (A5) — policy signal only, no amount / balance |
| Q10 | 41 pays share one 29-log signature — can time/frequency link vendors? | Vendor identity is **public by design**; timing reveals activity, not outcome |
| Q11 | Why *Confidential Spending Control Layer* and not another AI wallet? | Positioning + what it is **not** |
| Q12 | Is the MCP replay / dry-run or live? Misleading? | **Replay / dry-run by default + opt-in real live testnet execution (chain 97 only)** — labelled in README, transcript and every response |
| Q13 | What does Judge Mode show? Why `isActive=true` + `isOperator=false`? | Live state, scorecard, one-click recompute; two different layers (slot lifecycle vs token pull right) |
| Q14 | Is `cUSDCMock` the same as the prize token `cUSDT`? | **No** — testnet ERC-7984 mock only, zero real money |
| Q15 | What is actually stronger than other agent-spending-cap projects? | 7 verifiable properties (below); only claims we can point to on-chain |
| Q16 | `nonReentrant` + CEI on `setBudget` / `topUp` with the returned `moved`? | Guard held across the pull; credit uses `moved`; 4 reentrant-token tests |
| Q17 | After `withdrawRemaining`, reopening Epoch 2, and history? | CEI withdraw, one Active epoch per agent, global monotonic `paymentId`, logs immutable |
| Q18 | Upgradeable proxy `cUSDCMock` and `inputProof` binding risk | **Trust assumption stated** — token proxy risk; proof binds contract + user (+ chain), tests prove it |
| Q19 | What attack surfaces do the 39/39 Forge tests cover? | 31 v2 tests listed by surface + **what they do not cover** |
| Q20 | What 5 engineering works remain before mainnet? | Audit · HCU/gas budget · multisig owner/pause · v3 oracle close + re-sample · non-upgradeable token + live signing |

---

# A. FHE security & cryptographic design

## Q1. Why `FHE.le` + `FHE.select` clamp-to-zero instead of `require(amount <= remaining)`?

**Short answer:** because the comparison result is ciphertext, and a `require` on it would either be impossible or turn every failed payment into a public oracle. The clamp is the only design where the chain learns neither the amount nor the outcome.

**Why `require` cannot work here.**
- The owner's budget is an `euint64`; the agent's amount arrives as an encrypted input (`externalEuint64` + ZK `inputProof`). There is no plaintext `amount` or `remaining` in the contract to compare in a `require`.
- `FHE.le(amt, remaining)` returns an **encrypted** `ebool` (`src/AgentCapV2.sol:264`). Solidity cannot branch on it. A `require` would need the flag decrypted first — an off-chain KMS round-trip that publishes the comparison result (a 1-bit oracle: "this attempt was over budget") and still lets a reverted transaction reveal the amount and the cap boundary.
- A plaintext budget (classic `require(amount <= cap)`) leaks the cap, every amount, and which attempts failed — the exact things the Zama track asks to protect.

**What the contract does instead** (`pay()`, `src/AgentCapV2.sol:249–297`):
```
263  euint64 remaining = FHE.sub(a.budget, a.spent);
264  ebool   ok        = FHE.le(amt, remaining);
265  euint64 paid      = FHE.select(ok, amt, FHE.asEuint64(0));
267  paymentId = ++paymentCount;
272  euint64 newSpent     = FHE.add(a.spent, paid);
273  euint64 newRemaining = FHE.sub(a.budget, newSpent);
292  token.confidentialTransfer(vendor, paid);      // interaction last
296  emit PaymentAttempt(paymentId, msg.sender, vendor);
```
- Both branches succeed: an over-budget attempt moves an encrypted **zero** and **never reverts**. `paymentCount` increments, `PaymentAttempt` is emitted identically, `ok` is stored encrypted per id (`_paymentOk[paymentId]`, line 268) and as `lastOk` (line 276), decryptable by the agent and owner only (lines 283–285).
- Live evidence — epoch 1 clamped $100 attempt [`0xbe9eb847…605b7d4f`](https://testnet.bscscan.com/tx/0xbe9eb847747dd7fdfcc4f59712fc530dd9543af7015b0a805d7b5244605b7d4f): **status success, 975,504 gas, 29 logs**, same log-shape signature `09ef11c08a8ef44b` as the approved $250 tx [`0xbf18036e…a6ddbf5`](https://testnet.bscscan.com/tx/0xbf18036e2ddb7a0e540aca3b8436dfb23be09c89a2e86d273c403807da6ddbf5) (975,492 gas, 29 logs). Owner decrypt: `paymentOkOf(1..3) = [true, true, false]`.
- Tests: `test_coreFlow_budget500_pay200_pay250_pay100ClampedToZero`, `test_exactBoundarySpend_succeeds_andLeavesZeroRemaining`, `test_zeroAmountPayment_succeeds_andMovesZero`.

**Honest trade-offs.** Every attempt costs ~975k gas even when it is clamped ("a no is not free"), and a zero-amount `pay` is accepted and emits `PaymentAttempt` (spam-ids risk, minor; v3 may add a minimum). Both are the price of removing the revert-path oracle.

---

## Q2. Why is the `ConfidentialTransfer` handle different from the calldata input handle? What is the `…610500` suffix?

**Short answer:** the calldata handle is the *input* ciphertext; the transferred handle is a *new* handle created inside FHE by `FHE.select` (line 265). They are different pointers by construction — measured 3/3 in epoch 1 — and the `…610500` suffix is just the FHEVM handle header (chain 97, type `euint64`, version 0), identical for every handle on this chain, approved or clamped.

**Where each handle comes from.**
| Handle | Source | Example (epoch 1, paymentId 1) |
|---|---|---|
| `encAmount` (calldata word at bytes 36–68) | created by the Zama relayer; accepted via `FHE.fromExternal(encAmount, inputProof)` (line 260) | `0xf1d6471f…610500` |
| `paid` = `FHE.select(ok, amt, 0)` → `ConfidentialTransfer.topics[3]` | new FHEVM handle minted by the coprocessor for the `select` output (line 265, moved at line 292) | `0x3b54d559…610500` |

**Measured (scorecard A2, `evidence/adversarial-scorecard.json → attacks[key=handle_equals_calldata]`):**
- 3/3 `equal = false`; **22 of 32 bytes differ** in each of paymentId 1, 2, 3 (approved $200, approved $250, clamped $100).
- The transferred handle appears **0×** in calldata; the input handle appears **2×** (the word at byte 36 + embedded in the 230-byte `inputProof`).
- Judge Mode recomputes this in the browser from `eth_getTransactionByHash` + receipt → `3/3 NO ✓`.

**What `…610500` is** (FHEVM handle layout, from the vendored SDK `dependencies/fhevm-forge/src/_host/LibForgeFhevmEncrypt.sol:354`):
```
handle = hash21[0:20] || index[21] || chainId[22:29] || fheTypeId[30] || version[31]
```
- Last three bytes `61 05 00` = chainId `0x61` = **97** (BSC testnet), `fheTypeId = 0x05` = **euint64**, `version = 0x00`.
- `ebool` handles (`paymentOkOf(1..3)` = `0xafa467ce…610000`, `0x10523b6f…610000`, `0x3bf1affc…610000`) end in `…610000` → `fheTypeId 0x00` = ebool.
- Every handle of a given type on chain 97 shares this suffix — approved and clamped alike. It carries **no outcome bit**.

**Caveat.** The input handle stays visible in calldata and proof; the output handle is visible in the `ConfidentialTransfer` topic. Nothing on-chain links the two, and the handles are fresh pseudorandom pointers, not counters. The vendor can decrypt its own transferred handle (1 bit: zero or not) — see Q9/Q10 and README limitations.

---

## Q3. Why does `setOperator(0)` only revoke the token pull right and not decryption rights? Why is there no `FHE.revoke`?

**Short answer:** they are two different systems. `setOperator` is an ERC-7984 token allowance (controls `confidentialTransferFrom`); decryption rights are FHEVM ACL grants (`FHE.allow*`), which are **add-only by design** in FHEVM 0.14.9 — there is no `FHE.revoke`. We revoked everything that can be revoked and say plainly what cannot.

**The two layers.**
| Layer | Primitive | What it controls | Revocable? |
|---|---|---|---|
| Token (`cUSDCMock`) | `setOperator(operator, until)` / `isOperator` (`src/interfaces/IConfidentialERC20.sol`) | Whether AgentCapV2 may pull the owner's cUSDCMock via `confidentialTransferFrom` — used only by `setBudget` (line 163) and `topUp` (line 208) | **Yes** — `setOperator(V2, 0)`; live `isOperator(owner, V2) = false` |
| FHEVM ACL | `FHE.allow`, `allowThis`, `allowTransient`, `makePubliclyDecryptable` | Who may decrypt which ciphertext handle through the Zama relayer | **No** — FHEVM 0.14.9 has no revoke; grants are permanent for that handle |

**What we did on-chain.**
- Revoke v2: [`0x890b8840…ff8de78`](https://testnet.bscscan.com/tx/0x890b88407f4de36a84cc4fef8a4b81f61dc3e0f3ee31b80aaa80d1958ff8de78) (block 151,671,961, 29,262 gas) and v1: [`0xe663672e…1f17ab84`](https://testnet.bscscan.com/tx/0xe663672e7adf65200ecc2074c74594ba99e6bdc9e1c1989cac0b72be1f17ab84) (block 151,671,971, 29,262 gas); epoch 2 revoke [`0x6f6a7b85…d7252e52`](https://testnet.bscscan.com/tx/0x6f6a7b859974e63642efb9268153dcc712c3b670a6913261d446902fd7252e52) (block 151,684,884, 29,262 gas).
- Live re-read: `isOperator(owner, AgentCapV2) = false`, `isOperator(owner, v1) = false` (scorecard `liveRecheck.isOperator`, block 151,685,521; `gas-sample-stats.json → epoch2FinalState.isOperatorOwnerV2 = false`).
- Revoking the pull right does **not** freeze the locked budget: `pay()` (line 292) and `withdrawRemaining()` (line 328) move the **contract's own** cUSDCMock balance with `confidentialTransfer`, which needs no operator. Live proof: epoch 2 stays `isActive = true` with `remaining = $10`, and a post-revoke `pay()` `eth_call` simulation **succeeds** (handle `0x51dcdd17…610500`, `gas-sample-stats.json → epoch2FinalState.postRevokePaySimulation`). Tests: `test_operatorRevoked_blocksNewFunding_butLockedBudgetStillSpendsAndWithdraws`, `test_operatorExpired_blocksTopUp`.

**The ACL matrix holds (scorecard A6, `evidence/live-e2e-v2-bsc-testnet.json → decrypts`):**

| Reader | budget / spent / remaining | own `paymentOkOf` | Notes |
|---|---|---|---|
| **Owner** | $500 / $450 / $50 → $0 after withdraw | `[true, true, false]` | budget 500000000 · spent 450000000 · remaining 50000000 base units |
| **Agent** | `NotEntitledError` ×3 | `[true, true, false]` | decrypts only its own ok flags |
| **Stranger** (`0xFDee…Cd6A`) | `NotEntitledError` | — | |
| **Public decrypt** | `DecryptionFailedError` before `publishAudit`; `0` after | — | succeeds only post-audit, by a fresh random address |

**Honest caveats.** The owner keeps decrypt rights on every handle granted to the owner, forever — that is the point (the owner is the trust anchor, a single key in this MVP). Revocation of the operator is a token-layer action on `cUSDCMock`, an upgradeable proxy — see Q18.

---

## Q4. Is `publishAudit` an irreversible leak? What if the owner already withdrew before publishing?

**Short answer:** yes, it is irreversible, but it publishes exactly one handle: the agent's **current** `remaining` snapshot. If the owner withdraws first, that handle is an encrypted zero, so the audit publishes "remaining = $0" as a closing snapshot — which is what the epoch-1 rehearsal shows.

**Mechanics** (`src/AgentCapV2.sol:340–347`):
```
342  if (a.status == AgentStatus.Unfunded) revert NotFunded(agent);
343  if (FHE.isPubliclyDecryptable(a.remaining)) revert AlreadyPublished();
344  FHE.makePubliclyDecryptable(a.remaining);
346  emit AuditPublished(agent, euint64.unwrap(a.remaining));   // handle only
```
- `FHE.makePubliclyDecryptable` grants "anyone can public-decrypt this handle" — an ACL addition, **not revocable**. It does not touch `budget`, `spent`, `paymentOkOf`, `lastOk`, or any amount.
- **Later activity is private again:** any `pay` / `topUp` / `setBudget` produces a *new* `remaining` handle, which is only owner-decryptable until the owner publishes again. Epoch 2 shows this live: `isAudited = false` while `isFunded = true`, `epoch = 2` (epoch 1's snapshot stays public forever).

**Withdraw-first path (epoch 1, what actually happened):**
1. `withdrawRemaining` ([`0xa061f53e…bb5990f0`](https://testnet.bscscan.com/tx/0xa061f53e69d8cc9548a8a08d499a24dee0cebad3a970d926fbb01eb1bb5990f0), block 151,671,062, 470,701 gas) sets `status = Withdrawn`, replaces `a.remaining` with a fresh encrypted zero (lines 319–323), transfers the *old* `remaining` handle back to the owner (line 328). Owner decrypt: remaining before withdraw `$50`, after withdraw `$0`; owner cUSDCMock balance back to 50,000,000 base units (`decrypts.owner`).
2. `publishAudit` ([`0x9d998c69…f35b50941`](https://testnet.bscscan.com/tx/0x9d998c69e236e507f5b09b24d8cbe02000dcbeb34080831607ea567f35b50941), block 151,671,074, 86,919 gas) publishes the zero handle `0xeb179282…610500`.
3. Evidence: the same handle fails public decrypt **before** publish (`DecryptionFailedError`, `preAuditPublicDecrypt`) and returns `0` **after**, decrypted by a fresh random address (`audit.publicDecryptValue = 0`). The pre-withdraw handle `0xc8f6b138…610500` remains private (stranger → `NotEntitledError`).

**Honest caveats.** (a) If the owner calls `publishAudit` mid-epoch, the remaining-at-that-moment is public forever — the UI labels the button irreversible, and v3 may add a minimum interval between audits. (b) `publishAudit` is owner-only and reverts `AlreadyPublished` on the same snapshot; it cannot un-publish. (c) Epoch 1's published snapshot is still public — by design, it is "remaining = 0 at close".

---

## Q5. Why is there no formal indistinguishability proof for the "silent clamp"?

**Short answer:** we did not write one, and we do not claim one. What we have is (1) a structural argument that the approved and clamped paths execute the identical operation sequence, and (2) a pre-registered empirical battery on real transactions (7 attacks + the N=40 gas sample) that tests every leak surface an observer can see on-chain. A machine-checked proof would need a computational model of FHEVM (threshold KMS, coprocessor, ACL, input proofs) that nobody has published, and we are not going to fake one.

**The structural argument (holds only for the encrypted-clamp path).**
- `pay()` has **no branch** on `ok`: `FHE.sub, FHE.le, FHE.select, FHE.add, FHE.sub` + 1 `FHE.fromExternal` + the same ACL grants on every call (`allowThis` ×3 at lines 279/281/283, `allow` ×4 at 280/282/284/285, `allowTransient` ×1 at 286) + `confidentialTransfer` — same op sequence for both outcomes (`scorecard A4 → hcuNote`).
- Calldata is fixed **388 bytes** for all pays (4 selector + 32 vendor + 32 handle + 32 offset + 32 length + 230 proof + 26 padding; selector `0x76f0b22b` = `pay(address,bytes32,bytes)`) — scorecard A3.
- Logs: `PaymentAttempt` (4 topics, `data = 0x`) and `ConfidentialTransfer` (4 topics, `data = 0x`); steady-state 29-log sequence identical, all 41 epoch-2 pays share signature `09ef11c08a8ef44b` — scorecard A1.
- The only public boolean in `pay()` is `status` (never reverted except access control / allowlist policy), which does not depend on `ok`.

**The empirical battery (pre-registered, real chain):**
- A1 log shape, A2 handle ≠ input, A3 calldata length → resist; A4 gas → **at chance at N=40** (Q6); A5 allowlist revert → leaks by design (Q9); A6 ACL matrix; A7 operator revoke.
- The leaks we found are published, not hidden: cold first pay `+17,100` gas (Q7), allowlist revert, vendor 1-bit, agent `ok` oracle (Q8).

**What a proof would still need, and the honest boundary.** A game-based proof (indistinguishability against a PPT chain observer under FHE + ZK-input-proof assumptions and a threshold-KMS trust assumption) must be scoped to `enforceAllowlist = false` or `vendor ∈ allowlist`; it also must state that `gasUsed` depends on *calldata content* (EIP-2028 zero bytes, Q6) but not on outcome in steady state — measured, not proved. Also no code-level formal verification of `AgentCapV2.sol` has been done; that is item #1 of the mainnet list (Q20).

---

# B. Side channels & empirical data

## Q6. Epoch 1 showed a `+12 gas` split. Does gas leak approved vs clamped? → the full N=40 result.

**Short answer: no — at N=40 steady state, gas-only classification is at chance, and the `+12 gas` was exactly one calldata zero byte (EIP-2028), not an outcome signal.** The complete, pre-registered experiment:

**Epoch 1 (N=3) — the suspicious observation**
| tx | outcome | gasUsed | zero bytes | model `976,944 − 12·z` |
|---|---|---|---|---|
| `pay $200` (cold first-ever, `0x97e04e5f…`) | approved | 1,035,117 | — | cold path, excluded |
| `pay $250` (`0xbf18036e…`) | approved | 975,492 | **121** | 975,492 ✓ |
| `pay $100` (`0xbe9eb847…`) | clamped | 975,504 | **120** | 975,504 ✓ |

`+12 gas` = 1 zero byte × 12 gas. With N=3 that could have been luck — so it was re-tested with a large sample.

**Epoch 2 design (pre-registered in `evidence/gas-sample-v2-bsc-testnet.json → design`)**
- Same contract (no redeploy, source unchanged), owner `setOperator(AgentCapV2, +1d)` → `setBudget(agent, enc $31)` opens `epoch = 2`.
- 41 `pay(vendorA, …)` txs, **constant gasLimit 1,600,000** (legacy, 0.1 gwei), interleaved schedule: 1 cold approved `$1` (paymentId 4) then 20 pairs: `$1` approved (remaining 30 → 10), `$100` clamped (100 > remaining always).
- Blocks 151,683,423 – 151,684,765, `paymentId 4…44`; after the sample the owner revokes `setOperator(AgentCapV2, 0)` and leaves Epoch 2 Active.
- Setup txs: `setOperator` [`0xa6fb880d…4e7403`](https://testnet.bscscan.com/tx/0xa6fb880dff01bb0dc154f98bc58b04653a4304f448a609d5be034f5f6f4e7403) (51,210 gas) · `setBudget $31` [`0xd3454501…cd434b`](https://testnet.bscscan.com/tx/0xd34545010e8f9cfd1093fae1b8517a37e807daff08d9a5797464f0284ecd434b) (770,915 gas) · revoke [`0x6f6a7b85…d7252e52`](https://testnet.bscscan.com/tx/0x6f6a7b859974e63642efb9268153dcc712c3b670a6913261d446902fd7252e52) (29,262 gas).

**Results (`evidence/gas-sample-stats.json`)**

| Metric | Approved (n=20) | Clamped (n=20) |
|---|---|---|
| mean gasUsed | **975,502.0** | **975,504.4** |
| median | 975,504 | 975,504 |
| std (sample) | 13.075 | 11.816 |
| min – max | 975,468 – 975,516 | 975,480 – 975,516 |
| p25 / p75 | 975,492 / 975,516 | 975,492 / 975,516 |

- **Δ (clamped − approved) = +2.4 gas** · SE 3.941 · Welch 95% CI **−5.576 … +10.376** · t = 0.609. Paired diffs (n=20): mean +2.4, median 0, std 18.824, range −24 … +48.
- **Gas-only threshold classifier** (predict clamped if `gasUsed ≥ t`):
  - best in-sample threshold **975,512** → **23/40 = 57.5%** (95% Wilson CI **42.2%–71.5%**), 17 errors — an optimistic upper bound (threshold chosen on the same 40);
  - **permutation p = 0.4071** (5,000 random 20/20 relabelings);
  - **leave-one-out CV: 13/40 = 32.5%** (95% CI 20.1%–48.0%) — the honest estimate (below the 50% majority baseline);
  - **AUC 0.5437** (0.5 = coin flip); baseline majority 0.5.
- **Root cause: EIP-2028 calldata pricing.** Steady-state `gasUsed = 976,944 − 12 × calldataZeroBytes` (zero byte costs 4 gas vs 16 for non-zero → −12 each). **38/40 exact**, 2/40 at −4 gas (the 4th and 21st pay of the sample: paymentId 7 approved 975,500 @ 120 zero bytes; paymentId 24 clamped 975,512 @ 119 zero bytes; residual std 0.883). Zero bytes come from the random ciphertext handle + the 230-byte input proof: approved mean **120.15** (119–123), clamped mean **119.95** (119–122), Welch diff −0.2 (SE 0.33, CI −0.87 … +0.47, t = −0.605) — **independent of the outcome**.
- **Truth check:** owner decrypt of the 41 `paymentOkOf(4..44)` flags matches the classification **41/41**; final budget `$31`, spent `$21`, remaining `$10`, `lastOk = false`.
- Logs: all 41 pays — cold, approved, clamped — emit exactly 29 logs with signature `09ef11c08a8ef44b` (`logShape.allSteadyIdentical = true`, `coldEqualsSteady = true`).

**What the sample does and does not prove.**
- It rules out any gross deterministic gas signal and bounds a classifier's advantage: even the optimistic in-sample upper bound has a Wilson CI of 42.2–71.5%, and LOO is 32.5%.
- It does **not** prove zero bias at the 1–2 gas level: N=40 (20/20) cannot rule out a tiny statistical difference in any direction, and this is one contract version, one chain, one gas schedule, one vendor. Mainnet assumptions (different gas schedule, EVM upgrades, FHEVM versions, other contracts sharing the tx) must be re-measured. HCU (FHE compute units) is metered off-chain by the coprocessor and is not visible in BSC receipts (`scorecard A4 → hcuNote`).
- Reproduce: `python3 script/gas-stats.py` regenerates `evidence/gas-sample-stats.json` from `evidence/gas-sample-v2-bsc-testnet.json` (zero dependencies).

---

## Q7. The cold first pay costs `+17,100` / `+59,613` gas — isn't that a leak?

**Short answer: yes, gas identifies the first pay of an epoch — and only that. It reveals neither the amount nor approved-vs-clamped.**

- **Epoch 2, paymentId 4** ([`0xf436373a…e8754a8`](https://testnet.bscscan.com/tx/0xf436373af223c6be6f64fcbe123644bc7b29dcfa3c4d49dcec18eeea7e8754a8), block 151,683,423): `992,604` gas = **+17,100** over the steady-state model at the same zero-byte count (120 → model 975,504; `gas-sample-stats.json → coldFirstPay.delta_vs_same_zeroByte_steady = 17100`, `delta_vs_steady_mean = 17102`). Source: first-touch storage slots (zero → non-zero SSTOREs).
- **Epoch 1 first-ever pay** (`0x97e04e5f…`, $200 approved): `1,035,117` = **+59,613** vs the clamped $100 pay (975,504) and +59,601 over the steady-state model. In epoch 1 it also emitted **30 logs** vs 29 (one extra cold-path FHEVM log, topic0 `0x063ccd1b…`); in epoch 2 the cold pay has the same 29-log shape as the other 40 (`coldEqualsSteady = true`).
- **What an observer learns:** "this agent's first pay in a new epoch has happened". That is already public one tx earlier via `BudgetSet(agent, handle, epoch)` (line 76, 183). It does not say whether the first attempt was approved or clamped, nor its amount.
- **What it does NOT establish:** we did not measure a *cold clamped* first pay. The cold premium comes from slot warming common to both branches — an argument from the bytecode, not a measurement. Stated as such.
- **v3 fix:** warm the slots or equalise gas on the first pay (constant-gas padding), the same item as the gas-padding work in Q20.

Lifecycle functions (`setBudget` 900,928 epoch 1 / 770,915 epoch 2; `topUp` 702,344; `withdrawRemaining` 470,701; `publishAudit` 86,919) also have distinct gas profiles — they reveal the lifecycle stage, which is public anyway via their events and carries no amount (events carry handles only, lines 76–89).

---

## Q8. The agent can decrypt its own `ok` flag — can it binary-search the remaining balance? How do you prevent the oracle attack?

**Short answer: in v2 it can, and we do not hide it. The oracle gives the agent — the party the cap constrains — 1 bit per attempt, and total loss stays bounded by `remaining`. v3 closes it by making `pay()` return one uniform receipt and giving `ok` decrypt rights to the owner only.**

**The mechanism in v2.** `pay()` stores `ok` per payment id (`_paymentOk[paymentId] = ok`, line 268; `lastOk`, line 276) and grants it to the agent (line 284 `FHE.allow(ok, msg.sender)`) and the owner (line 285). The agent can call user-decrypt for `paymentOkOf(id)` / `lastOkOf(agent)` (`evidence/live-e2e-v2-bsc-testnet.json → decrypts.agent.paymentOk = [true, true, false]`).
- Attack: submit $1, $2, $4, … pays to an allowlisted vendor and read `ok` each time → learn `remaining` to within 1 base unit in ≈ log₂(remaining) attempts.
- Bounds: (a) only **approved** attempts move value (`paid = select(ok, amt, 0)`), so total loss ≤ `remaining`; (b) the agent cannot decrypt `budget`, `spent`, `remaining` — `NotEntitledError` ×3 in the evidence; (c) a chain watcher learns nothing from the probes: uniform `PaymentAttempt`, 388-byte calldata, gas at chance (Q6); (d) with the allowlist enforced, the probes can only go to allowlisted vendors.
- Tests: `test_acl_and_decrypt_permissions`, `test_lastOk_andLastPaymentId_trackLatestAttempt`.

**What the oracle leaks, precisely.** 1 bit per attempt (approved or not) about `remaining` — to the agent itself. If the agent is compromised, this is a measurement channel on the owner's funding policy (e.g. "the cap is nearly exhausted") and a way to time attempts.

**v3 mitigation (planned, not in v2).**
1. `pay()` returns one **uniform receipt** independent of outcome (e.g. a receipt handle for `(paymentId, paid)`), so the agent's return value is identical either way.
2. Grant `ok` decrypt rights to the **owner only** — delete `FHE.allow(ok, msg.sender)` (line 284); the owner resolves outcomes off-chain and can relay policy decisions to the agent if desired.
3. Combine with **constant-gas** failure modes (pad / equalise paths) so the last adaptive channel (gas) is closed too.

Until then the v2 behaviour is documented in README ("Threat model — the `ok` boolean oracle (and v3 mitigation)") and in `evidence/adversarial-scorecard.json → summary.honestLimitations`.

---

## Q9. The plaintext `VendorNotAllowed` revert — doesn't that leak privacy?

**Short answer: it is plaintext and visible by design — it reveals that an agent tried to pay a non-allowlisted address (and which one), never an amount, balance, or outcome. Scorecard A5 classifies it as `leaks_by_design`.**

- Code: `if (a.enforceAllowlist && !a.vendorAllowed[vendor]) revert VendorNotAllowed(vendor);` — line 258, **before** `FHE.fromExternal` (line 260) and before any FHE work.
- Live evidence: [`0x4667c6c5…a4f4ed82`](https://testnet.bscscan.com/tx/0x4667c6c55473dcc6f90a42fbd782da22864b55e3439de8b2a86effc7a4f4ed82) — `pay(vendorB, enc $10)` → **reverted**, **36,320 gas**, **0 logs**, `paymentCount` stayed 3 (no payment id consumed), revert selector `0x2f4ac3f6` = `VendorNotAllowed(address)`; at that time `enforceAllowlist = true`, `vendorA` allowed, `vendorB` not.
- Contrast: an over-budget clamped pay **succeeds** at ~975k gas with a `PaymentAttempt` + `ConfidentialTransfer` (Q1). The two failure modes are deliberately distinguishable: policy refusal is public, the encrypted cap is silent.
- What it leaks: (1) the attempt happened, (2) the target is not on the public allowlist. Vendor addresses and allowlist membership are **public policy data** by design (`isVendorAllowed` mapping, `VendorAllowlistUpdated` events, `setVendorAllowed` line 357, `setEnforceAllowlist` line 367) — and the `vendor` parameter is plaintext in `pay` calldata anyway.
- What it never leaks: amount, budget, spent, remaining, ok flag.
- Tests: `test_allowlist_blocksNonAllowlistedVendor_andAllowsListed` (`vm.expectRevert(abi.encodeWithSelector(AgentCapV2.VendorNotAllowed.selector, vendorB))`), `test_allowlistPolicyRevert_emitsNoPaymentAttempt`, `test_allowlist_enforcedWithEmptyList_blocksAll_thenAllowOne`.
- Honest caveat: a watcher can see the *behavioural* signal "the agent attempted a vendor outside its mandate" — that is the owner's policy signal, not amount privacy. With `enforceAllowlist = false`, no such revert exists. v3 could move the check under FHE if policy-privacy is ever wanted.

---

## Q10. All 41 pays share the same 29-log signature — can an attacker correlate vendors through timestamps or frequency?

**Short answer: the vendor is public by design (indexed in `PaymentAttempt`, plaintext in calldata), so "linking a vendor" is not attacking confidentiality — who was paid and when is visible. Within the contract data, timing and frequency do not separate approved from clamped.**

**What is public per attempt** (`PaymentAttempt(uint256 indexed paymentId, address indexed agent, address indexed vendor)`, line 83): 4 topics = signature, paymentId, agent, vendor; `data = 0x`. Vendor is topic 3 and also the first calldata word. The allowlist is public. So the chain view is: *who* paid *whom*, *when*, and *how many times*. Amount, budget, spent, remaining and the outcome are not in it.

**What the epoch-2 sample looks like to an observer** (`evidence/gas-sample-v2-bsc-testnet.json → pays`):
- 41 `pay(vendorA, …)` in blocks 151,683,423 – 151,684,765 (**1,342 blocks ≈ 10.08 min**, blockTimestamp 1798719440 → 1798720045, i.e. 2026-12-31 12:17:20 → 12:27:25 UTC); inter-payment gaps 13–24 s (median 14 s); amounts alternate $1 (approved) / $100 (clamped) — visibly a scripted experiment.
- All 41: `status = success`, 29 logs, signature `09ef11c08a8ef44b`, calldata 388 bytes, gasLimit 1,600,000 — a uniform stream; steady-state gas is outcome-independent (Q6).

**What an attacker can still do with time/frequency.** (1) Count attempts per vendor per period and profile the agent's economic activity — public metadata, unavoidable if the agent pays on a public chain. (2) **Application-layer**: if the agent's *own behaviour* changes after a clamp (stops paying, retries smaller, switches vendor), an observer can infer the clamp from the agent's reaction — not from the contract's events. v3's uniform receipt removes the agent's feedback loop (Q8); timing-hiding (batched/randomised submission) is an agent-side choice. (3) The uniform log shape does not hide the *number* of attempts; it only hides the outcome.
- Honest caveat: the sample is one vendor with a mechanical cadence. A production deployment's timing fingerprint (when, how often, which counterparty) is public; our claim is about amount and outcome, not metadata anonymity.

---

# C. MCP, UX & product positioning

## Q11. Why "Confidential Spending Control Layer for AI Agents" and not another AI wallet?

**Short answer:** a wallet *custodies and signs*; AgentCap *enforces a spending rule on ciphertext* that the agent cannot see past or argue with. The agent holds no budget key and never sees a balance; the cap and the remaining budget are decryptable only by the owner. The positioning line is the design spec: *"Give AI agents the power to spend, without giving them the power to know how much they have."*

**Three core values → where they live on-chain:**
1. **Confidential Budget** — owner locks an encrypted `euint64` budget (`setBudget`, lines 145–184; `topUp`, lines 194–222); `budget`, `spent`, `remaining` are ciphertext handles, decryptable by the owner only (ACL table in Q3).
2. **Enforced Spending Policy** — `ok = FHE.le(amt, remaining)`, `paid = ok ? amt : 0` on ciphertext (lines 264–265), an over-budget attempt moves an encrypted zero and never reverts; optional public per-agent vendor allowlist enforced before any FHE work (line 258).
3. **Verifiable Privacy** — verified source (BscScan Exact Match + Sourcify `exact_match`), uniform `PaymentAttempt`, 7-attack pre-registered scorecard (`6 resist · 1 leaks by design`), Judge Mode with live re-read and one-click recompute, and the N=40 gas side-channel study (Q6).

**What AgentCap is NOT (so nobody expects more of it):** not a wallet or signer (no key management; the MCP tool loads no key — Q12); not a custodian; not a general policy engine (policy = per-agent cap + public allowlist + epochs); not mainnet-ready and not audited (Q20); not a way to hide *who* is paid (Q10).

**Track fit.** The Zama track asks for confidentiality that is essential, not cosmetic. If amounts were plaintext: vendors would price against the agent's remaining budget, a watcher could grief an agent whose cap is nearly exhausted, and the agent's mandate would leak. AgentCap's rule and the state it reads both live in ciphertext, so the contract can say no without learning the number it is saying no to.

**Honest gap between the slogan and the system today:** the agent can still learn 1 bit per own attempt (Q8), the chain sees who/when (Q10), and the allowlist revert is plaintext (Q9). The slogan describes the property; the scorecard lists its boundaries.

---

## Q12. Is the MCP tool replay / dry-run or live? Wouldn't that mislead a judge?

**Short answer: by default it is read-only — `replay` (default) and `dry-run`, with `live` → `LiveSigningDisabled` unless the operator explicitly arms `AGENTCAP_LIVE_TESTNET=1` + `AGENTCAP_BSC_TESTNET_AGENT_PK`. With the gate armed, `mode=live` is a REAL signer pinned to BSC testnet chain 97 (key must derive the rehearsal agent, `eth_chainId` must be 97, else refused before signing). No private key is loaded in the default mode; the README, the transcripts and every response say which mode ran.**

**The three tools** (`mcp/server.mjs` + lazy `mcp/live-testnet.mjs`; stdio JSON-RPC 2.0; zero dependencies for replay / dry-run):
| Tool | Input | What it actually does | Never returns |
|---|---|---|---|
| `agentcap_status` | `{ agent? }` | live `eth_call` on AgentCapV2 via public BSC testnet RPC: chainId 97, contract/token/owner, status (Unfunded/Active/Withdrawn), active, funded, audited, paymentCount, epoch, allowlist state | budget / spent / remaining or handles |
| `agentcap_pay` | `{ vendor?, amountUsdc?, mode?, paymentId? }` | **`mode=replay` (default)**: returns the **real recorded** BSC testnet receipt for the next (or given) paymentId 1–3 — `{ ok, clamped, paymentId, vendor, amountUsdc, txHash, blockNumber, gasUsed, status, explorer }` from `evidence/live-e2e-v2-bsc-testnet.json`; non-allowlisted vendor → `{ error: "VendorNotAllowed" }` with the recorded reverted tx. **`mode=dry-run`**: `{ ok, clamped }` against the recorded epoch ledger (remaining 500 → 300 → 50) with no tx. **`mode=live`**: `{ error: "LiveSigningDisabled" }` unless `AGENTCAP_LIVE_TESTNET=1` + `AGENTCAP_BSC_TESTNET_AGENT_PK` are set → encrypts the amount as `euint64` + `inputProof` (@zama-fhe/sdk 3.9.2) and sends a real `pay()` tx from the agent wallet on chain 97, returning the public receipt + the agent's own `ok` flag | balances; forged signatures; encrypted handles |
| `agentcap_receipt` | `{ paymentId }` | live `eth_getLogs` for `PaymentAttempt(paymentId)` + tx status/gas + the recorded (or, for live ids, live-decrypted) agent `ok` flag (entitled: agent + owner) | budget / spent / remaining |

**Evidence that it does not mislead.**
- README MCP section: status **`replay` + `dry-run` + real `live` testnet execution (chain 97, opt-in)**, with the live hashes and the testnet-only note.
- Every replay response carries `mode: "replay"`, `source: "evidence/live-e2e-v2-bsc-testnet.json (real BSC testnet receipt + agent user-decrypt)"` and a `note` explaining approved vs clamped. Live responses carry `mode: "live"`, `chainId: 97`, the real `txHash` and `explorer`.
- `mcp/selftest.mjs`: **42/42 checks** (protocol, live status, 3 replay receipts, `VendorNotAllowed`, dry-run, live disabled, armed-without-key → disabled, armed + wrong key → `AgentKeyMismatch`, receipts 1..3, privacy scan). It runs with NO key set.
- `mcp/demo-agent.mjs` → `mcp/DEMO-TRANSCRIPT.md` (284 lines): a simulated agent pays $200 ✓, $250 ✓, $100 → `clamped: true` → **stops**; transcript ends with **0 budget/spent/remaining keys, 0 encrypted handles** in any agent-visible response.
- `mcp/live-demo.mjs` → **`mcp/LIVE-DEMO-TRANSCRIPT.md`** + `evidence/mcp-live-demo-v2.json`: a real MCP stdio session with the gate armed — `agentcap_pay(vendorA, $4, mode="live")` → tx `0x1a3da7ae…950f4f`, `status=1`, `ok=true` (paymentId 45, remaining $10 → $6); `agentcap_pay(vendorA, $15, mode="live")` → tx `0xb6d11ff4…8b0761`, `status=1`, **clamped to `$0`** (paymentId 46, same 29-log shape, epoch still Active); vendorB → `VendorNotAllowed`, no tx. Privacy assertion over 8 agent-visible responses: **0 balance keys, 0 handles**.
- The earlier executions are separate signed scripts: `script/live-e2e-v2.mjs` (epoch 1, 13 tx) and `script/gas-sample-v2.mjs` (epoch 2, 44 tx) — their receipts are what `replay` returns.

**Honest gap.** The live signer is **testnet-only** (chain 97 hard pin, single agent hot key from the environment, no KMS/HSM, no per-tx policy beyond the on-chain allowlist). Production mainnet signing (KMS/HSM key, signing policy limited to `pay` to allowlisted vendors, per-tx limits) is pre-mainnet work (Q20 #5). The product claim is the contract-enforced cap; the MCP is the agent-facing surface.

---

## Q13. What does a judge see when opening Judge Mode? Why can `isActive = true` and `isOperator = false` both hold?

**Short answer:** Judge Mode is a no-wallet page that reads the chain live. `isActive` is AgentCapV2's per-agent slot lifecycle ("epoch 2 funded and payable"); `isOperator` is a cUSDCMock token allowance ("the contract may pull more tokens from the owner"). Epoch 2's budget was already pulled in `setBudget`; after the gas sample the owner revoked the pull right — the funds already in the contract stay spendable by the agent and withdrawable by the owner, because those transfers move the contract's own balance.

**What opens at <https://xuy227606-star.github.io/agentcap/>** (tab **Judge Mode · no-wallet verification**; browser does `eth_call` / `eth_getLogs` on the public BSC testnet RPC):
- **Live state of AgentCapV2** (`web/judge.js:130–163`): `paymentCount() = 44`; `statusOf(agent) = 1 (Active)`; `isActive = true`; `isFunded = true`; `isAudited = false`; `epochOf(agent) = 2`; `isAllowlistEnforced = true`; `isVendorAllowed(agent, vendorA/vendorB) = true/false`; `cUSDCMock.isOperator(owner, AgentCapV2) = false`; `isOperator(owner, v1) = false`.
- **7-attack scorecard** rendered from `web/scorecard.json`: hypothesis, pre-registration, observed numbers, verdict, caveats per attack.
- **One-click recompute** `ConfidentialTransfer handle ≠ calldata`: fetches `eth_getTransactionByHash` + receipt for the 3 epoch-1 pay txs, reads the `encAmount` handle from calldata bytes 36–68 and the moved handle from `ConfidentialTransfer.topics[3]`, compares byte-by-byte → `3/3 NO ✓` (22/32 bytes differ), plus log shape and calldata length.
- **13-tx epoch-1 table** with BscScan links, blocks, gas, signer, status (`12 success · 1 reverted`) + deploy tx.
- **Epoch 2 gas-sample panel**: 41 pays, classifier 23/40 = 57.5% (95% Wilson CI 42.2–71.5%), permutation p = 0.407, LOO 32.5%, AUC 0.544, the zero-byte decomposition, the cold first pay and the live epoch-2 state.
- Simulation mode stays behind an amber **`SIMULATION MODE`** badge; the wallet-connected walkthrough is in its own **🔌 Live panel · v1 legacy** tab (v1 contract).

**Why `isActive = true` and `isOperator = false` coexist:**
| Field | Contract / layer | Meaning now |
|---|---|---|
| `isActive(agent) = true` | AgentCapV2, line 433 (`status == Active`) | epoch 2 slot is funded and payable: budget `$31`, spent `$21`, remaining `$10`; post-revoke `pay()` `eth_call` simulation **succeeds** (handle `0x51dcdd17…610500`) |
| `isOperator(owner, AgentCapV2) = false` | `cUSDCMock.isOperator` (token layer) | after `setOperator(AgentCapV2, 0)` (`0x6f6a7b85…`, block 151,684,884) the contract can **no longer pull** new tokens from the owner — `setBudget` / `topUp` would now revert |
| Why both | `pay` (line 292) and `withdrawRemaining` (line 328) call `confidentialTransfer` on the **contract's own** balance — no operator needed | the locked budget remains usable by the agent under its cap and recoverable by the owner |

Cross-checks: epoch 1, status `Withdrawn` (2) → post-withdraw `pay()` simulation reverts `AgentNotActive` (`live-e2e-v2-bsc-testnet.json → postWithdrawPaySimulation`); `isAudited = false` because epoch 2's `remaining` handle is a new, private handle (epoch 1's published snapshot stays public — Q4).

**Honest note.** "No wallet" means read-only `eth_call` from a public RPC endpoint; results depend on that endpoint being up, and anyone can reproduce the same calls. Nothing on the page is a simulation of state — the simulation tab is clearly separated.

---

## Q14. Is `cUSDCMock` the same thing as the competition prize token `cUSDT`?

**Short answer: no.** `cUSDCMock` is the ERC-7984 confidential testnet token this MVP uses; `cUSDT` is the competition's prize token and is not touched anywhere. No mainnet token and no real funds are involved.

| | `cUSDCMock` | `cUSDT` |
|---|---|---|
| What | ERC-7984 confidential fungible token (BSC testnet mock, chain 97) | Competition prize token |
| Address | `0xbD875FBC6048461f703691793049Da082CeF9e78` (`IConfidentialERC20` interface: `confidentialTransfer`, `confidentialTransferFrom`, `confidentialBalanceOf`, `setOperator`, `isOperator`) | — |
| Used as | AgentCapV2 `token` (immutable constructor arg, `src/AgentCapV2.sol:35, 122–126`) | — |
| Real money | **zero** — faucet tBNB gas + testnet mock tokens | — |

- Underlying plaintext mock: `USDCMock` at `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`; 6 decimals (1 USDC = 1,000,000 base units). Budgets used: `$500` epoch 1 (300 + 200 topUp), `$31` epoch 2. Gas: epoch 1 total 0.000537318 tBNB; epoch 2 total 0.0040864119 tBNB. Final balances: owner 0.0891975441 tBNB, agent 0.005398762 tBNB (`gas-sample-stats.json → epoch2FinalState`).
- Changing the token is a constructor-argument change + redeploy (the contract is not a proxy; `token` and `owner` are immutable — README "Smart contract" row).
- **Caveat:** the testnet `cUSDCMock` is an upgradeable proxy — see Q18.

---

## Q15. Compared with other agent spending-cap projects in this track, what is actually stronger about AgentCap v2?

**Short answer:** we do not claim to have audited competitors, and this document makes no comparison table we cannot evidence. What we can point to is the **depth of verifiable, pre-registered evidence** and the **honesty of the leak list** — properties a judge can check in five minutes on-chain.

**Verifiable properties (each with a pointer):**
1. **The cap is enforced on ciphertext, not plaintext** — `FHE.le` + `FHE.select` (lines 264–265); no plaintext amount ever enters the contract; a plaintext `require` design would leak the cap, the amounts, and every failure bit (Q1).
2. **A pre-registered 7-attack adversarial scorecard on real transactions** — `6 resist · 1 leaks by design` (`evidence/adversarial-scorecard.json`), generated by `script/build-scorecard.mjs` from the evidence JSON + live RPC re-reads (block 151,685,521).
3. **A large-sample empirical side-channel study (N=41 pays, 20 approved / 20 clamped interleaved, constant gasLimit 1.6M)** with a pre-registered classifier, Wilson CI, permutation p, leave-one-out CV, AUC and a **root-cause decomposition** (`976,944 − 12 × zeroBytes`) — the leak surfaces are published rather than hidden: cold first pay, allowlist revert, vendor 1-bit, `ok` oracle (Q6–Q13).
4. **ACL decryption matrix verified live** across owner / agent / stranger / public before-and-after audit (`NotEntitledError`, `DecryptionFailedError`, `0` after audit) — Q3/Q4.
5. **Source verified twice**: BscScan Testnet **Source Code Verified · Exact Match** and **Sourcify `exact_match`** (creation + runtime, match 64547024, `2026-12-31T10:38:46Z`) matching `src/AgentCapV2.sol`; `39/39` Foundry tests (v2 31 + v1 8).
6. **Hardened v2 engineering**: custom `nonReentrant` + CEI on `pay`/`withdrawRemaining` with 4 reentrant-token tests; `topUp`; `withdrawRemaining` so funds cannot be locked forever; funding epochs; per-agent vendor allowlist enforced **before** any FHE work; operator revoked on both v2 and v1, live-verified `false / false`.
7. **Judge usability**: no-wallet Judge Mode with live state and one-click recompute of the handle≠input claim; read-only MCP tool with an explicit privacy assertion (never returns balances or handles to the agent).

**Honest gaps relative to a production system** (so the claim is not overstated): unaudited; single-key owner; no pause; the agent `ok` oracle is still open in v2 (Q8); token is an upgradeable testnet proxy (Q18); testnet only; MCP replay-only (Q12); no formal proof (Q5); no cross-project benchmark.

---

# D. Engineering robustness & mainnet risk

## Q16. How do `nonReentrant` and CEI handle the `moved` handle returned by `setBudget` / `topUp`?

**Short answer:** `setBudget` writes the lifecycle flag before the pull and credits the **token-returned `moved`** (never the requested input) after the pull, all under the lock; `topUp` has no flag to write, so the lock is what protects it, and it also credits `moved`. Both are `onlyOwner` + `nonReentrant`; four reentrant-token tests prove a callback cannot re-enter and that accounting happens exactly once.

**The guard** (`src/AgentCapV2.sol:73, 115–120`): `_lockStatus = 1 → 2 → 1`; re-entry reverts `ReentrancyGuardReentrantCall()`. Every state-changing external function carries it: `setBudget` (147), `topUp` (196), `pay` (251), `withdrawRemaining` (311), `publishAudit` (340), `setVendorAllowed` (357), `setEnforceAllowlist` (367).

**`setBudget` (lines 145–184):**
```
152  if (a.status == AgentStatus.Active) revert BudgetAlreadySet(agent);
154  euint64 requested = FHE.fromExternal(encBudget, inputProof);
157  a.status = AgentStatus.Active;     // EFFECT before INTERACTION
158  a.epoch += 1;
160  FHE.allowTransient(requested, address(token));
163  euint64 moved = token.confidentialTransferFrom(owner, address(this), requested);
167  a.budget = moved;  a.spent = zero;  a.remaining = moved;
170  a.lastOk = notOk;  a.lastPaymentId = 0;
173–180  ACL: allowThis + allow(owner) on budget, spent, remaining, notOk
183  emit BudgetSet(agent, euint64.unwrap(a.budget), a.epoch);   // handle only
```
- Why the flag first: the slot leaves the fundable state before any external call; a reentrant `setBudget` would fail on the guard **and** on `BudgetAlreadySet`.
- Why the credit after the pull: `moved` only exists after the token call, and ERC-7984 clamps it at the owner's actual balance (`IConfidentialERC20.sol`: transfers clamp and return the amount actually moved). Crediting the unverified `requested` input would overstate the budget — that was v1's limitation #6. The lock is held across the call, so no callback can act on a half-initialised slot.

**`topUp` (lines 194–222):**
```
200–201  revert NotFunded (Unfunded) / AgentWithdrawn (Withdrawn)
203  requested = FHE.fromExternal(encAmount, inputProof);  204 allowTransient(requested, token)
208  moved = token.confidentialTransferFrom(owner, address(this), requested);
210  newBudget    = FHE.add(a.budget, moved);
211  newRemaining = FHE.add(a.remaining, moved);
212–213  a.budget = newBudget; a.remaining = newRemaining;
221  emit TopUp(agent, euint64.unwrap(moved), a.epoch);     // handle only
```
- No lifecycle flag changes (status stays Active), so there is nothing to write before the pull; the credit depends on `moved`, so it is computed right after the pull **under the same lock**. `spent`, `lastOk`, `lastPaymentId` and history are untouched.

**Tests (all in `test/AgentCapV2.t.sol`):**
- `test_reentrancy_pay_blockedByGuard` — a malicious token re-enters `pay` mid-transfer → `ReentrancyGuardReentrantCall`; `paymentCount == 1`, spent counted once (100), remaining 400, vendorA got 100.
- `test_reentrancy_setBudget_blockedByGuard` — inner `setBudget` rejected; only one epoch opened, budget is the outer 500.
- `test_reentrancy_topUp_blockedByGuard` — inner `topUp` rejected; budget 300 + 200 = 500 only.
- `test_reentrancy_withdrawRemaining_blockedByGuard` — inner withdraw rejected; withdrawn 400, remaining zeroed, owner 1000 − 500 + 400 = 900.
- Also: `test_operatorRevoked_blocksNewFunding_butLockedBudgetStillSpendsAndWithdraws`, `test_topUp_multipleAccumulations`.

**Honest caveat.** `topUp` (and the post-pull credit block of `setBudget`) is guarded-CEI rather than literal CEI: the state update needs `moved` from the token. That is safe against re-entrancy but **trusts the token** to return a truthful, ≤-requested `moved` handle — and `cUSDCMock` is an upgradeable proxy (Q18). A malicious/broken token could inflate the credited budget; that is a stated trust assumption, not a contract bug.

---

## Q17. What are the safety boundaries after `withdrawRemaining`, reopening Epoch 2, and are historical events preserved?

**Short answer:** `withdrawRemaining` is strict CEI — status `Withdrawn` and `remaining` zeroed **before** the transfer, so a double withdraw is impossible and a Withdrawn slot can never pay or be topped up. `setBudget` may then open a new epoch (`epoch += 1`, spent reset, `paymentId` continues globally); events and per-id mappings are never deleted.

**Withdraw (lines 311–333):**
```
313–314  revert NotFunded / AgentWithdrawn
316  withdrawn = a.remaining;
319  a.status = AgentStatus.Withdrawn;       // EFFECTS first
320–321  euint64 zero = FHE.asEuint64(0); a.remaining = zero;  (ACL: allowThis, allow(owner))
324  FHE.allowTransient(withdrawn, address(token));
328  token.confidentialTransfer(owner, withdrawn);   // INTERACTION last
331  emit RemainingWithdrawn(agent, euint64.unwrap(withdrawn));  // handle only
```
- `budget` and `spent` are kept for the record (withdrawn amount = `budget − spent`); the new `remaining` is an encrypted zero.
- After Withdrawn: `pay` reverts `AgentNotActive` (line 256), `topUp` reverts `AgentWithdrawn` (line 201), `withdrawRemaining` reverts `AgentWithdrawn` (line 314); `publishAudit` still works and would publish `0` (Q4). Epoch-1 evidence: withdraw tx `0xa061f53e…` (470,701 gas) returned `$50`, owner balance back to 50,000,000 base units, remaining `$0`, post-withdraw `pay()` simulation → `AgentNotActive`.

**Reopening Epoch 2:**
- `setBudget` reverts only while `Active` (line 152) — Unfunded or Withdrawn slots can be funded; the new call sets `status = Active`, `epoch += 1` (= 2), credits the new `moved`, sets `spent = 0`, `remaining = moved`, `lastOk = false`, `lastPaymentId = 0` (lines 157–171). Epoch-2 `setBudget $31` tx `0xd3454501…` (770,915 gas) → `epochOf = 2`, `statusOf = 1`, `isActive = true`; owner decrypt: budget `$31`, spent `$21`, remaining `$10`.
- **History preserved:** `paymentCount` is global and monotonic — epoch 1 used ids 1–3, epoch 2 ids 4–44 (`paymentCount = 44`); `_paymentOk` / `_paymentAgent` / `_paymentVendor` are never deleted; `PaymentAttempt(1..44)` logs are immutable chain data. Only the per-agent pointer `lastPaymentId` resets. Tests: `test_newEpochAfterWithdraw_setBudgetResetsSpent_keepsPaymentHistory`, `test_thirdEpoch_afterTwoWithdraws` (epoch 3 after two withdraws; `paymentCount` kept across epochs).
- **Boundaries:** one Active epoch per agent address; a Withdrawn slot cannot be topped up; there is no expiry or auto-withdraw (a forgotten budget stays in the contract until the owner withdraws); epoch 2's fresh `remaining` handle is private again (`isAudited = false`), while epoch 1's published snapshot stays public forever; the epoch-1 withdrawn handle is still owner-decryptable (ACL is permanent).

---

## Q18. What about the upgradeable-proxy `cUSDCMock` and `inputProof` binding risk?

**Short answer:** two separate trust assumptions, both stated. (1) `cUSDCMock` on BSC testnet is behind an upgradeable proxy — AgentCap's `token` address is immutable, but the token's code can change; mainnet must pin an audited, non-upgradeable ERC-7984 token. (2) `inputProof` is verified by FHEVM to be bound to **this contract, this caller and this chain** — proven by two tests that foreign proofs revert.

**(1) Token proxy.**
- Per `docs/v1-archive.md` (limitation #2): the token at `0xbD87…9e78` sits behind a proxy (implementation `0xc220…6795`). `token` is a constructor-injected immutable (`src/AgentCapV2.sol:35, 122–126`) — the address cannot be swapped by the owner, but the code at that address can be upgraded by the token's admin.
- What the cap assumes from the token: honest ERC-7984 semantics — `confidentialTransfer`/`confidentialTransferFrom` clamp at the balance and return a truthful `moved` handle; `setOperator`/`isOperator` behave as an allowance; no malicious callback (callbacks are handled by `nonReentrant` — Q16, but a token returning a fabricated handle would inflate the credited budget; `moved` cannot be validated on ciphertext).
- Mainnet path: pin an audited non-upgradeable ERC-7984 token (or a governance-reviewed implementation with timelock); this is item #5 in Q20.

**(2) `inputProof` binding.**
- `FHE.fromExternal(encAmount, inputProof)` (line 260) delegates to `Impl.verify` → `IFHEVMExecutor.verifyInput(inputHandle, msg.sender, inputProof, FheType.Uint64)` (`dependencies/@fhevm-solidity-0.14.9/lib/FHE.sol:7182–7195`, `Impl.sol:771–774`): the ZK proof of the encrypted input is verified for the **contract address (`msg.sender` = AgentCapV2), the user who created the proof, and the chain**; handles carry the chainId in their header (`0x61` = 97 — Q2), so cross-chain replay fails too.
- Tests: `test_inputProof_boundToWrongContract_reverts` (a proof encrypted for another AgentCapV2 instance → `pay`, `setBudget`, `topUp` all revert; `paymentCount` stays 0, remaining untouched) and `test_inputProof_boundToWrongUser_reverts` (proof created for `stranger`, submitted by `agent` → reverts; owner-bound proof for `topUp` from the agent → reverts; the legitimate owner-bound proof still works afterwards → remaining 600).
- What the proof does **not** bind: it binds the *ciphertext input* to contract + user, not the *semantic role* — AgentCapV2 itself decides that the decrypted input is an amount (the calldata layout is fixed, selector `0x76f0b22b`, 388 bytes). And a valid proof from the right user is still just an input: the cap logic, not the proof, enforces the budget.

**Honest residual risk:** the FHEVM host contracts (ACL, executor, KMS threshold decryptors) are trusted as in any FHEVM app; the token admin is trusted until mainnet pins a non-upgradeable token; a proof from the correct user could be re-submitted by that same user (e.g. the agent re-using an old encrypted amount) — that is simply another `pay()` under the same cap, so it changes nothing for the budget invariant.

---

## Q19. What attack surfaces do the 39/39 Forge tests cover?

**Short answer:** 39 = **31 v2 tests** (`test/AgentCapV2.t.sol`) + **8 v1 tests** (`test/AgentCap.t.sol`); `forge test` → `39 tests passed, 0 failed, 0 skipped` (recorded 2026-12-31 in README). The v2 suite covers the clamp arithmetic, lifecycle, allowlist, event uniformity, ACL permissions, re-entrancy on all four value-moving functions, proof binding and operator revocation. Listed by surface:

| Surface | v2 tests (31) |
|---|---|
| **Clamp arithmetic** | `test_coreFlow_budget500_pay200_pay250_pay100ClampedToZero` · `test_exactBoundarySpend_succeeds_andLeavesZeroRemaining` · `test_zeroAmountPayment_succeeds_andMovesZero` |
| **Funding lifecycle** | `test_setBudget_initializesActiveSlot` · `test_setBudget_rejectsSecondCallWhileActive_andNonOwner_andZeroAgent` · `test_topUp_addsBudget_preservesSpentAndHistory` · `test_topUp_revertsWhenUnfundedOrWithdrawn_andOnlyOwner` · `test_topUp_multipleAccumulations` |
| **Withdraw & epochs** | `test_withdrawRemaining_returnsUnspent_toOwner_andZerosRemaining` · `test_withdrawRemaining_onlyOwner_andUnfunded` · `test_withdrawRemaining_onZeroRemaining_andAfterAudit_thenPublishZero` · `test_newEpochAfterWithdraw_setBudgetResetsSpent_keepsPaymentHistory` · `test_thirdEpoch_afterTwoWithdraws` |
| **Vendor allowlist** | `test_allowlist_blocksNonAllowlistedVendor_andAllowsListed` · `test_allowlist_onlyOwner_andValidation` · `test_allowlistPolicyRevert_emitsNoPaymentAttempt` · `test_allowlist_enforcedWithEmptyList_blocksAll_thenAllowOne` |
| **Event uniformity / no plaintext** | `test_paymentAttemptEventsAreUniform_noAmountNoFlag` · `test_budgetSetAndTopUp_eventsCarryHandleOnly_noPlaintext` |
| **ACL & audit** | `test_acl_and_decrypt_permissions` · `test_publishAudit_makesRemainingPublic_andRejectsNonOwner` · `test_lastOk_andLastPaymentId_trackLatestAttempt` |
| **Re-entrancy (all 4 value paths)** | `test_reentrancy_pay_blockedByGuard` · `test_reentrancy_setBudget_blockedByGuard` · `test_reentrancy_topUp_blockedByGuard` · `test_reentrancy_withdrawRemaining_blockedByGuard` |
| **Input / access validation** | `test_pay_revertsOnInvalidVendor_zeroAndContract` · `test_inputProof_boundToWrongContract_reverts` · `test_inputProof_boundToWrongUser_reverts` |
| **Operator / token layer** | `test_operatorRevoked_blocksNewFunding_butLockedBudgetStillSpendsAndWithdraws` · `test_operatorExpired_blocksTopUp` |

**What the tests do NOT cover (honest):**
- They run on `@fhevm/forge` **`TestFhevm`** — an in-memory FHEVM host with cleartext execution but real handle/ACL semantics (`test/AgentCapV2.t.sol:10–14`) — not the real coprocessor/KMS. Real-chain behaviour is covered only by the 13 + 44 live transactions and their decrypts.
- No fuzz or invariant tests; no formal verification; no gas assertions (gas is measured on live testnet instead); no fork tests against mainnet; no test of a proxy-upgraded token; no cross-chain test; no multi-agent concurrency tests.
- The 8 v1 tests cover v1 only (kept for the archive).

---

## Q20. What 5 engineering works are still missing before mainnet?

**Short answer:** (1) independent audit + static analysis; (2) HCU & gas budget on mainnet; (3) owner key → multisig/hardware + pause + rotatable owner; (4) v3 contract closing the agent `ok` oracle + a fresh large-sample study on the new bytecode; (5) pin an audited non-upgradeable ERC-7984 token + live signing with a policy-limited key. Today's status is an unaudited testnet MVP with zero real money.

| # | Work item | Status today | Why it matters / what "done" looks like |
|---|---|---|---|
| **1** | **Independent security audit** of `AgentCapV2.sol` + FHEVM integration (and static analysis: slither / forge lint; bug bounty) | **Not done** — testnet MVP, unaudited (README, Q5) | FHEVM-specific review of ACL grants, handle lifecycle, `publishAudit` irreversibility, token interaction; report published |
| **2** | **HCU & gas budget for mainnet** | **Not modelled** — HCU is metered off-chain by the coprocessor and is not visible in BSC receipts (`scorecard A4 → hcuNote`); on-chain: `pay` = 5 FHE ops (`sub, le, select, add, sub`) + 1 `fromExternal` + 9 ACL ops, ~975k gas at 0.1 gwei on testnet | Measure HCU per `pay`/`setBudget`/`topUp`, set caps/quotas against the mainnet FHEVM limits, cost per payment in real gas; equalise the cold first pay (`+17,100`) and pad gas so the first pay does not stand out (Q7) |
| **3** | **Owner key & governance** | **Single EOA owner** (`0x533C…14DC`), `owner` immutable (`src/AgentCapV2.sol:38, 125`), no pause, no timelock | Hardware wallet / multisig owner, pause / emergency stop, rotatable owner (access-control role instead of immutable address), separate `setBudget` vs policy roles |
| **4** | **v3 contract: close the `ok` oracle + re-sample** | **Open in v2** — `FHE.allow(ok, msg.sender)` at line 284 lets the agent binary-search `remaining` (Q8); N=40 gas study is on the v2 bytecode, one vendor | Uniform receipt + owner-only `ok` decrypt (delete line 284), constant-gas failure modes, per-vendor caps, minimum amount / anti-spam, epoch-scoped payment ids; then re-run a pre-registered large-sample side-channel study (multi-vendor, ≥30+30 or larger) on the **v3** bytecode |
| **5** | **Token & integration** | `cUSDCMock` is an **upgradeable proxy** (impl `0xc220…6795`, `docs/v1-archive.md` #2); MCP live signing is testnet-only opt-in (chain 97 hard pin, single env hot key; default `mode=live` → `LiveSigningDisabled`); source verification done (BscScan Exact Match + Sourcify `exact_match`) | Pin an audited, non-upgradeable ERC-7984 token (or governance-reviewed impl); reproducible build + monitoring/indexer on a public RPC; live signing via KMS/HSM key with a signing policy restricted to `pay` to allowlisted vendors + per-tx limits (Q12) |

**Explicitly out of scope for this FAQ:** the video, X thread and HackQuest submission are tracked in README "Next steps" (HackQuest deadline 2027-01-15 23:59 UTC).

---

## How to re-verify in ~5 minutes (no wallet)

```bash
git clone https://github.com/xuy227606-star/agentcap.git && cd agentcap
forge build && forge test                 # 39 tests passed (v2 31 + v1 8)
node mcp/selftest.mjs                     # ALL PASS — 42/42 checks (live RPC + replay evidence + live-gate negative tests)
python3 script/gas-stats.py               # regenerates evidence/gas-sample-stats.json
node script/build-scorecard.mjs           # regenerates evidence/adversarial-scorecard.json + web/scorecard.json
```

Or without a terminal: open <https://xuy227606-star.github.io/agentcap/> (Judge Mode) → live state of `0xB8BA…4EC13`, the scorecard, the one-click `handle ≠ calldata` recompute, the 13-tx epoch-1 table and the epoch-2 gas panel.

**The single transaction to click first:** clamped $100 pay [`0xbe9eb847…605b7d4f`](https://testnet.bscscan.com/tx/0xbe9eb847747dd7fdfcc4f59712fc530dd9543af7015b0a805d7b5244605b7d4f) — status success, 975,504 gas, 29 logs, 4-topic `PaymentAttempt` with `data = 0x`, and its `ConfidentialTransfer` handle (`0x7eb32330…610500`) ≠ its calldata handle (`0x0b19ebbb…610500`).

---

## What this FAQ does not claim

- **No formal proof** of indistinguishability (Q5) and **no third-party audit** (Q20 #1).
- **No mainnet deployment, no real funds** — BSC testnet (chain 97), tBNB faucet gas, `cUSDCMock` mock token (Q14).
- **Not zero-leak**: gas identifies the cold first pay of an epoch (Q7); the allowlist revert is plaintext (Q9); the vendor learns 1 bit about its own payment (ERC-7984); the agent can probe its own `ok` flags (Q8); who is paid and when is public (Q10).
- **Not a production signing agent wallet** — the MCP's opt-in live signer is testnet-only (chain 97 pinned, hot key from env); mainnet signing policy is pre-mainnet work (Q12, Q20 #5).
- **The N=40 gas result is a statement about this contract version, this chain and this gas schedule** — not a proof of zero bias at the 1–2 gas level (Q6).
