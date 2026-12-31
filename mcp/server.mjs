#!/usr/bin/env node
/*
 * AgentCap v2 — read-only stdio MCP server (Node ESM, zero dependencies)
 * -----------------------------------------------------------------------
 * Transport: newline-delimited JSON-RPC 2.0 on stdin/stdout (MCP stdio transport).
 * Tools:     agentcap_status · agentcap_pay (replay / dry-run / opt-in live testnet) · agentcap_receipt
 * Chain:     BSC testnet (chain 97) via the public RPC, read-only eth_call / eth_getLogs.
 * Guarantee: budget, spent, remaining and their encrypted handles are NEVER returned to the agent.
 * Default:   read-only — no key is loaded, nothing is signed, no transaction is sent; mode=live → LiveSigningDisabled.
 * Opt-in live: ONLY when AGENTCAP_LIVE_TESTNET=1 AND AGENTCAP_BSC_TESTNET_AGENT_PK is set, mode=live encrypts the
 *            amount (euint64 + inputProof via @zama-fhe/sdk 3.9.2) and sends a REAL pay() tx pinned to chain 97
 *            (see mcp/live-testnet.mjs: key must derive the rehearsal agent, eth_chainId must be 97, else refused).
 *
 * Run:  node mcp/server.mjs            (speaks MCP over stdio)
 *       node mcp/selftest.mjs          (protocol + live assertions)
 *       node mcp/demo-agent.mjs        (simulated AI agent loop → mcp/DEMO-TRANSCRIPT.md)
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const RPC = "https://bsc-testnet-dataseed.bnbchain.org";
// The dataseed RPC refuses eth_getLogs (limit exceeded); publicnode serves the same BSC testnet logs.
const RPC_LOGS = "https://bsc-testnet-rpc.publicnode.com";
const CHAIN_ID = 97;
const V2 = "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13";
const V1 = "0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0";
const TOKEN = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const DEFAULT_AGENT = "0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c";
const EXPLORER = "https://testnet.bscscan.com";
const SEL = { owner: "0x8da5cb5b", token: "0xfc0c546a", paymentCount: "0x0937e68a", statusOf: "0x97a5d5b5", isActive: "0x9f8a13d7", isFunded: "0x5689b249", isAudited: "0x9d260809", epochOf: "0x582805d9", isAllowlistEnforced: "0x5741326f", isVendorAllowed: "0x360f2e6c", isOperator: "0xb6363cf2" };
const TOPIC_PAYMENT_ATTEMPT = "0x6f8fb211762f2d80be24f3ffcfe9e8e068ac13ad36c1d99a872fdce08cb72f18";
const STATUS = ["Unfunded", "Active", "Withdrawn"];

const ev = JSON.parse(fs.readFileSync(path.join(ROOT, "evidence/live-e2e-v2-bsc-testnet.json"), "utf8"));
const toolsSpec = JSON.parse(fs.readFileSync(path.join(HERE, "tools.json"), "utf8"));
const AGENT = ev.participants.agent;
const VENDOR_A = ev.participants.vendorA;
const VENDOR_B = ev.participants.vendorB;
const BLOCKED = ev.steps.pay_vendorB_10_blocked_revert;

// Recorded real E2E payments (paymentId → real tx receipt + the agent's own decrypted ok flag).
const REPLAY = [
  { paymentId: 1, stepKey: "pay_vendorA_200_approved", encKey: "pay_vendorA_200_approved", ok: ev.decrypts.agent.paymentOk1 },
  { paymentId: 2, stepKey: "pay_vendorA_250_approved", encKey: "pay_vendorA_250_approved", ok: ev.decrypts.agent.paymentOk2 },
  { paymentId: 3, stepKey: "pay_vendorA_100_clamped", encKey: "pay_vendorA_100_clamped", ok: ev.decrypts.agent.paymentOk3 },
].map((r) => ({ ...r, tx: ev.steps[r.stepKey], amountUsdc: Number(ev.encryption[r.encKey].amountUsdc), vendor: ev.encryption[r.encKey].vendor }));
// Remaining at each step of the RECORDED epoch (budget 500; spent 200 → 450 → 450). Internal only — never returned.
const RECORDED_REMAINING_BEFORE = [500, 300, 50];
let cursor = 1;
// Live payments made in THIS server process (paymentId → result) — used only to echo the agent's own ok flag in receipts.
const liveLog = new Map();
const DEPLOY_BLOCK = 0x90a4dff; // AgentCapV2 deploy block on BSC testnet (151,670,271)
const LOG_CHUNK = 9990; // publicnode caps eth_getLogs at a 10,000-block range

let rpcId = 0;
async function rpc(method, params, url = RPC) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }), signal: AbortSignal.timeout(20000) });
      const j = await res.json();
      if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
      return j.result;
    } catch (e) { if (attempt === 3) throw e; await new Promise((r) => setTimeout(r, 600 * attempt)); }
  }
}
const pad = (a) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const isAddr = (a) => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);
const num = (h) => Number(BigInt(h === "0x" ? 0 : h));
const addrFromTopic = (t) => "0x" + t.slice(-40).toLowerCase();
const sameAddr = (a, b) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

async function toolStatus({ agent } = {}) {
  const a = agent === undefined ? AGENT : agent;
  if (!isAddr(a)) return { ok: false, error: "InvalidAddress", message: "agent must be a 0x…40-hex address" };
  const call = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
  const block = await rpc("eth_blockNumber", []);
  const statusCode = num(await call(V2, SEL.statusOf + pad(a)));
  const [paymentCount, epoch, active, funded, audited, enforced, vA, vB, owner, token] = await Promise.all([
    call(V2, SEL.paymentCount).then(num), call(V2, SEL.epochOf + pad(a)).then(num), call(V2, SEL.isActive + pad(a)).then(num),
    call(V2, SEL.isFunded + pad(a)).then(num), call(V2, SEL.isAudited + pad(a)).then(num), call(V2, SEL.isAllowlistEnforced + pad(a)).then(num),
    call(V2, SEL.isVendorAllowed + pad(a) + pad(VENDOR_A)).then(num), call(V2, SEL.isVendorAllowed + pad(a) + pad(VENDOR_B)).then(num),
    call(V2, SEL.owner), call(V2, SEL.token),
  ]);
  return {
    ok: true, chainId: CHAIN_ID, blockNumber: num(block),
    contract: { v2: V2, v1_archived: V1, token: "0x" + token.slice(-40), owner: "0x" + owner.slice(-40) },
    agent: a, status: STATUS[statusCode] ?? "Unknown", statusCode, active: Boolean(active), funded: Boolean(funded), audited: Boolean(audited),
    paymentCount, epoch, allowlist: { enforced: Boolean(enforced), vendorA_allowed: Boolean(vA), vendorB_allowed: Boolean(vB) },
    privacy: "public metadata only — budget, spent, remaining and their handles are never returned to the agent",
  };
}

async function toolPay({ vendor, amountUsdc, mode = "replay", paymentId } = {}) {
  if (mode === "live") {
    // Default stays read-only. Live signing arms ONLY with the explicit gate + agent key in the env.
    const gate = process.env.AGENTCAP_LIVE_TESTNET === "1";
    const key = process.env.AGENTCAP_BSC_TESTNET_AGENT_PK;
    if (!gate || !key) {
      return { ok: false, error: "LiveSigningDisabled", message: "Read-only by default: no private key is loaded and no transaction is signed. Live testnet signing (chain 97 only) requires AGENTCAP_LIVE_TESTNET=1 + AGENTCAP_BSC_TESTNET_AGENT_PK. Use mode=replay or mode=dry-run." };
    }
    if (vendor !== undefined && !isAddr(vendor)) return { ok: false, error: "InvalidVendor", message: "vendor must be a 0x…40-hex address" };
    const v = vendor === undefined ? VENDOR_A : vendor;
    if (typeof amountUsdc !== "number" || !Number.isFinite(amountUsdc) || !(amountUsdc > 0)) return { ok: false, error: "InvalidAmount", message: "amountUsdc must be a positive number (6-decimal USDC base units)" };
    const units = Math.round(amountUsdc * 1e6);
    if (units <= 0 || Math.abs(units - amountUsdc * 1e6) > 1e-6) return { ok: false, error: "InvalidAmount", message: "amountUsdc supports at most 6 decimals" };
    // Allowlist is PUBLIC policy data: reject a non-allowlisted vendor locally (no gas burned) just like the contract would.
    const allowed = num(await rpc("eth_call", [{ to: V2, data: SEL.isVendorAllowed + pad(AGENT) + pad(v) }, "latest"]));
    if (!allowed) return { ok: false, error: "VendorNotAllowed", mode: "live", vendor: v, requestedUsdc: amountUsdc, txHash: null, note: "plaintext allowlist policy refusal (no tx sent, no payment id consumed, no balance read)" };
    let live;
    try { live = await import("./live-testnet.mjs"); } catch (e) {
      return { ok: false, error: "LiveModuleUnavailable", message: "live signing needs @zama-fhe/sdk@3.9.2 + viem@2.41.2 installed (npm i) next to this server — " + String(e && e.message || e) };
    }
    const r = await live.livePay({ vendor: v, amountUsdc, units: BigInt(units) });
    if (r && r.status === "success" && r.paymentId !== null && r.paymentId !== undefined) liveLog.set(r.paymentId, r);
    return r;
  }
  if (vendor !== undefined && !isAddr(vendor)) return { ok: false, error: "InvalidVendor", message: "vendor must be a 0x…40-hex address" };
  if (mode === "dry-run") {
    const id = paymentId ?? cursor;
    if (!Number.isInteger(id) || id < 1 || id > RECORDED_REMAINING_BEFORE.length) return { ok: false, error: "NoActiveEpoch", message: "the recorded epoch has no attempt at that position (recorded epoch closed by withdrawRemaining after payment 3)" };
    if (typeof amountUsdc !== "number" || !(amountUsdc > 0)) return { ok: false, error: "InvalidAmount", message: "amountUsdc must be a positive number" };
    const ok = amountUsdc <= RECORDED_REMAINING_BEFORE[id - 1];
    return { ok, clamped: !ok, mode: "dry-run", simulatedPaymentId: id, requestedUsdc: amountUsdc, txHash: null, note: "dry-run against the recorded epoch ledger — no transaction sent, remaining balance not exposed" };
  }
  if (vendor !== undefined && sameAddr(vendor, VENDOR_B)) {
    return { ok: false, clamped: false, error: "VendorNotAllowed", mode: "replay", paymentId: null, vendor, requestedUsdc: 10, txHash: BLOCKED.hash, status: "reverted", gasUsed: Number(BLOCKED.gasUsed), logsEmitted: 0, explorer: `${EXPLORER}/tx/${BLOCKED.hash}`, note: "plaintext allowlist policy revert (enforced=true, vendorB not allowed); no payment id consumed, no amount/balance revealed" };
  }
  const id = paymentId ?? cursor;
  const r = REPLAY.find((x) => x.paymentId === id);
  if (!r) return { ok: false, error: "NoRecordedPayment", message: `no recorded payment with id ${id} (recorded: 1..${REPLAY.length})` };
  if (vendor !== undefined && !sameAddr(vendor, r.vendor)) return { ok: false, error: "ReplayVendorMismatch", message: `recorded payment ${id} was to ${r.vendor}; replay only reproduces recorded receipts` };
  if (paymentId === undefined) cursor = Math.min(cursor + 1, REPLAY.length + 1);
  return { ok: r.ok, clamped: !r.ok, mode: "replay", paymentId: id, vendor: r.vendor, amountUsdc: r.amountUsdc, txHash: r.tx.hash, blockNumber: num(r.tx.blockNumber), gasUsed: num(r.tx.gasUsed), status: r.tx.status, explorer: `${EXPLORER}/tx/${r.tx.hash}`, source: "evidence/live-e2e-v2-bsc-testnet.json (real BSC testnet receipt + agent user-decrypt)", note: r.ok ? "approved: paid = amount on ciphertext" : "clamped: paid = encrypted 0, no revert, same uniform PaymentAttempt event" };
}

async function findPaymentLog(paymentId) {
  // eth_getLogs is capped by block range on public BSC testnet RPCs → walk backwards from the latest block in 9,990-block chunks.
  const topic1 = "0x" + pad("0x" + BigInt(paymentId).toString(16));
  const latest = num(await rpc("eth_blockNumber", []));
  for (let to = latest; to >= DEPLOY_BLOCK; to -= LOG_CHUNK) {
    const from = Math.max(DEPLOY_BLOCK, to - LOG_CHUNK + 1);
    const filter = { fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16), address: V2, topics: [TOPIC_PAYMENT_ATTEMPT, topic1] };
    let logs;
    try { logs = await rpc("eth_getLogs", [filter], RPC_LOGS); } catch (e) { logs = await rpc("eth_getLogs", [filter], RPC); }
    if (logs && logs.length) return logs[0];
  }
  return null;
}

async function toolReceipt({ paymentId } = {}) {
  if (!Number.isInteger(paymentId) || paymentId < 1) return { ok: false, error: "InvalidPaymentId", message: "paymentId must be an integer >= 1" };
  const log = await findPaymentLog(paymentId);
  if (!log) return { ok: true, found: false, paymentId, message: "no PaymentAttempt event for this paymentId on AgentCapV2" };
  const rcpt = await rpc("eth_getTransactionReceipt", [log.transactionHash]);
  const rec = REPLAY.find((x) => x.paymentId === paymentId);
  const liveRec = liveLog.get(paymentId);
  let liveOk = null;
  if (!liveRec && !rec && process.env.AGENTCAP_LIVE_TESTNET === "1" && process.env.AGENTCAP_BSC_TESTNET_AGENT_PK) {
    // Opt-in live env: decrypt ONLY this payment's own ok flag with the agent's ACL right (never a balance).
    try { const live = await import("./live-testnet.mjs"); liveOk = await live.liveOkFlag(paymentId); } catch (e) { liveOk = null; }
  }
  const okFlag = liveRec
    ? { decryptedValue: liveRec.ok, process: "off-chain FHEVM user-decrypt (Zama relayer, EIP-712)", entitled: ["agent", "owner"], source: "live agent user-decrypt in this MCP session (same process)" }
    : rec
      ? { decryptedValue: rec.ok, process: "off-chain FHEVM user-decrypt (Zama relayer, EIP-712)", entitled: ["agent", "owner"], source: "recorded agent user-decrypt in evidence/live-e2e-v2-bsc-testnet.json" }
      : liveOk !== null
        ? { decryptedValue: liveOk, process: "off-chain FHEVM user-decrypt (Zama relayer, EIP-712)", entitled: ["agent", "owner"], source: "live agent user-decrypt (agentcap_receipt, opt-in live env)" }
        : { entitled: ["agent", "owner"], source: "not recorded for this id" };
  return {
    ok: true, found: true, paymentId, contract: V2, txHash: log.transactionHash, blockNumber: num(log.blockNumber), explorer: `${EXPLORER}/tx/${log.transactionHash}`,
    event: { name: "PaymentAttempt", topics: log.topics.length, data: log.data, agent: addrFromTopic(log.topics[2]), vendor: addrFromTopic(log.topics[3]) },
    tx: { status: rcpt.status === "0x1" ? "success" : "reverted", gasUsed: num(rcpt.gasUsed), logsInTx: (rcpt.logs || []).length },
    okFlag,
    privacy: "no budget/spent/remaining returned",
  };
}

const HANDLERS = { agentcap_status: toolStatus, agentcap_pay: toolPay, agentcap_receipt: toolReceipt };

function send(msg) { process.stdout.write(JSON.stringify(msg) + "\n"); }
async function handle(msg) {
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;
  if (method === "notifications/initialized" || method === "notifications/cancelled") return;
  if (method === "initialize") return send({ jsonrpc: "2.0", id, result: { protocolVersion: (params && params.protocolVersion) || "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: toolsSpec.serverInfo.name, version: toolsSpec.serverInfo.version } } });
  if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
  if (method === "tools/list") return send({ jsonrpc: "2.0", id, result: { tools: toolsSpec.tools } });
  if (method === "tools/call") {
    const name = params && params.name;
    const fn = HANDLERS[name];
    if (!fn) return send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: JSON.stringify({ ok: false, error: "UnknownTool", name }) }] } });
    try {
      const result = await fn((params && params.arguments) || {});
      const isError = result && result.ok === false && /^(Invalid|Unknown|Replay)/.test(result.error || "");
      return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result, ...(isError ? { isError: true } : {}) } });
    } catch (e) {
      return send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: JSON.stringify({ ok: false, error: "RpcOrInternalError", message: String(e && e.message || e) }) }] } });
    }
  }
  if (!isNotification) send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found: " + method } });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => { const t = line.trim(); if (!t) return; let msg; try { msg = JSON.parse(t); } catch (e) { return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); } handle(msg); });
}
