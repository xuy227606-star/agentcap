#!/usr/bin/env node
/*
 * live-demo.mjs — drives mcp/server.mjs over real MCP stdio JSON-RPC with LIVE testnet signing armed,
 * makes 2 REAL BSC testnet payments (agent wallet, chain 97) through the MCP agentcap_pay(mode="live") tool,
 * and writes:
 *   mcp/LIVE-DEMO-TRANSCRIPT.md      full JSON-RPC exchange + privacy assertion
 *   evidence/mcp-live-demo-v2.json   machine-readable record (txHash, block, gasUsed, explorer, ok flags)
 *
 * Run in 3 short steps (state is kept in the OS temp dir between steps; the key is read from the env by the
 * server and never printed or written to disk):
 *   AGENTCAP_LIVE_TESTNET=1 AGENTCAP_BSC_TESTNET_AGENT_PK="$AGENTCAP_BSC_TESTNET_AGENT_PK" node mcp/live-demo.mjs pay1
 *   AGENTCAP_LIVE_TESTNET=1 AGENTCAP_BSC_TESTNET_AGENT_PK="$AGENTCAP_BSC_TESTNET_AGENT_PK" node mcp/live-demo.mjs pay2
 *   node mcp/live-demo.mjs final                     (no key needed: receipts + privacy scan + files)
 *
 * Sequence on the current Epoch 2 (budget $31, spent $21, remaining $10 before this run):
 *   agentcap_pay(vendorA, $4,  mode="live") → real tx, approved, remaining $10 → $6   (paymentId 45)
 *   agentcap_pay(vendorA, $15, mode="live") → real tx, clamped to $0, never reverts   (paymentId 46; remaining stays $6)
 *   agentcap_pay(vendorB, $1,  mode="live") → plaintext allowlist refusal, no tx sent (negative control)
 *   agentcap_status / agentcap_receipt → public metadata + own ok flag only
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const EVIDENCE = path.join(ROOT, "evidence");
const STATE_PATH = process.env.LIVE_DEMO_STATE || path.join(os.tmpdir(), "agentcap-live-demo-state.json");
const VENDOR_A = "0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a";
const VENDOR_B = "0xCdDF5e0CdE020464C8DBd6BFc9Fcd6707D834d28";
const stepName = process.argv[2];

const state = fs.existsSync(STATE_PATH) ? JSON.parse(fs.readFileSync(STATE_PATH, "utf8")) : { transcript: [], live: {} };
function saveState() { fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2)); }

function startServer() {
  const child = spawn(process.execPath, [path.join(HERE, "server.mjs")], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env } });
  let nextId = 1, buf = "";
  const pending = new Map();
  child.stdout.on("data", (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      const p = pending.get(msg.id);
      if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
    }
  });
  const rpc = (method, params) => { const id = nextId++; return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); }); };
  return { child, rpc };
}
function record(dir, payload) { state.transcript.push({ dir, payload }); saveState(); }

async function callTool(server, label, name, args) {
  const started = Date.now();
  console.log(`→ tools/call ${name} ${JSON.stringify(args || {})}`);
  record("client→server", { jsonrpc: "2.0", method: "tools/call", params: { name, arguments: args || {} } });
  const r = await server.rpc("tools/call", { name, arguments: args || {} });
  record("server→client", { jsonrpc: "2.0", id: state.transcript.filter((t) => t.dir === "server→client").length + 1, result: r });
  const data = r.structuredContent || JSON.parse(r.content[0].text);
  console.log(`← ${label}: ${JSON.stringify(data).slice(0, 300)}${JSON.stringify(data).length > 300 ? "…" : ""} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  return data;
}

if (stepName === "pay1" || stepName === "pay2") {
  if (process.env.AGENTCAP_LIVE_TESTNET !== "1") throw new Error("run with AGENTCAP_LIVE_TESTNET=1 on the command line");
  if (!process.env.AGENTCAP_BSC_TESTNET_AGENT_PK) throw new Error('AGENTCAP_BSC_TESTNET_AGENT_PK is empty — pass AGENTCAP_BSC_TESTNET_AGENT_PK="$AGENTCAP_BSC_TESTNET_AGENT_PK"');
  const server = startServer();
  const init = await server.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agentcap-live-demo", version: "1.0.0" } });
  record("client→server", { jsonrpc: "2.0", method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agentcap-live-demo", version: "1.0.0" } } });
  record("server→client", { jsonrpc: "2.0", result: init });
  server.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const list = await server.rpc("tools/list", {});
  record("client→server", { jsonrpc: "2.0", method: "tools/list", params: {} });
  record("server→client", { jsonrpc: "2.0", result: list });
  console.log("MCP initialized:", init.serverInfo.name, init.serverInfo.version, "· tools:", list.tools.map((t) => t.name).join(", "));

  if (stepName === "pay1") {
    state.live.statusBefore = await callTool(server, "status before", "agentcap_status", {});
    state.live.pay1 = await callTool(server, "live pay $4", "agentcap_pay", { vendor: VENDOR_A, amountUsdc: 4, mode: "live" });
    state.live.statusAfterPay4 = await callTool(server, "status after $4", "agentcap_status", {});
    saveState();
    console.log("pay1 result:", JSON.stringify(state.live.pay1));
  } else {
    state.live.pay2 = await callTool(server, "live pay $15", "agentcap_pay", { vendor: VENDOR_A, amountUsdc: 15, mode: "live" });
    state.live.statusAfterPay15 = await callTool(server, "status after $15", "agentcap_status", {});
    saveState();
    console.log("pay2 result:", JSON.stringify(state.live.pay2));
  }
  server.child.kill();
  process.exit(0);
}

if (stepName !== "final") { console.log("usage: node mcp/live-demo.mjs pay1|pay2|final"); process.exit(1); }

// final: receipts + negative control (needs no key — server runs read-only) + privacy scan + files
const srv = startServer();
const pay1 = state.live.pay1 || {}, pay2 = state.live.pay2 || {};
const receipt1 = pay1.paymentId ? await callTool(srv, "receipt #" + pay1.paymentId, "agentcap_receipt", { paymentId: pay1.paymentId }) : null;
const receipt2 = pay2.paymentId ? await callTool(srv, "receipt #" + pay2.paymentId, "agentcap_receipt", { paymentId: pay2.paymentId }) : null;
const neg = await callTool(srv, "vendorB negative", "agentcap_pay", { vendor: VENDOR_B, amountUsdc: 1, mode: "live" });
srv.child.kill();
state.live.receipt1 = receipt1; state.live.receipt2 = receipt2; state.live.neg = neg;

// privacy assertion over every agent-visible tool result in the session
const results = state.transcript
  .filter((t) => t.dir === "server→client" && t.payload && t.payload.result && Array.isArray(t.payload.result.content))
  .map((t) => JSON.parse(t.payload.result.content[0].text));
const knownTx = new Set([pay1.txHash, pay2.txHash].filter(Boolean).map((h) => h.toLowerCase()));
let balanceKeys = 0, handleHex = 0;
for (const r of results) {
  const s = JSON.stringify(r);
  if (/\"?\b(budget|spent|remaining)[A-Za-z0-9_]*\"?\s*:/i.test(s)) balanceKeys++;
  const hex64 = (s.match(/0x[0-9a-fA-F]{64}/g) || []).map((h) => h.toLowerCase()).filter((h) => !knownTx.has(h));
  handleHex += hex64.length;
}
const privacyAssertion = {
  agentVisibleResponsesScanned: results.length,
  balanceKeysFound: balanceKeys,
  encryptedHandlesFound: handleHex,
  allowed32ByteHex: "transaction hashes only (public receipts)",
  note: "0 budget/spent/remaining keys and 0 encrypted handles in any agent-visible MCP response",
  pass: balanceKeys === 0 && handleHex === 0,
};
console.log("PRIVACY ASSERTION:", JSON.stringify(privacyAssertion));

const evidence = {
  project: "AgentCap v2 — MCP live testnet signing (real BSC testnet tx through MCP tools/call agentcap_pay mode=live)",
  ranAt: new Date().toISOString(),
  transport: "MCP stdio JSON-RPC 2.0 — node mcp/server.mjs, driven by mcp/live-demo.mjs",
  chainId: 97,
  network: "BSC testnet",
  rpc: "https://bsc-testnet-dataseed.bnbchain.org",
  explorer: "https://testnet.bscscan.com",
  contracts: { AgentCapV2: "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13", cUSDCMock: "0xbD875FBC6048461f703691793049Da082CeF9e78" },
  participants: { agent: "0x39918bd14eCCC13ABcfEbbfc43BC67F2b2fd5c6c", vendorA: VENDOR_A, vendorB: VENDOR_B, owner_is_not_loaded: "only the agent key is given to the MCP server" },
  envGate: {
    AGENTCAP_LIVE_TESTNET: "1",
    AGENTCAP_BSC_TESTNET_AGENT_PK: "provided via vault env (value never printed, never written to disk)",
    chainPin: "eth_chainId must equal 97 in-process before encryption/signing; any other chain → ChainMismatch, nothing signed",
    keyPin: "private key must derive the rehearsal agent 0x3991…5c6c; any other key → AgentKeyMismatch",
    defaultWithoutGate: "mode=live → LiveSigningDisabled (read-only, no signing)",
  },
  livePayments: [
    { step: "pay $4 → vendorA (expected: approved)", requestedUsdc: 4, ...pay1 },
    { step: "pay $15 → vendorA (expected: clamped to $0, never reverts)", requestedUsdc: 15, ...pay2 },
  ],
  negativeControl: { step: "pay $1 → vendorB (non-allowlisted)", ...neg },
  statusBefore: state.live.statusBefore,
  statusAfterPay4: state.live.statusAfterPay4,
  statusAfterPay15: state.live.statusAfterPay15,
  receipts: [receipt1, receipt2].filter(Boolean),
  privacyAssertion,
  session: state.transcript,
};
fs.mkdirSync(EVIDENCE, { recursive: true });
fs.writeFileSync(path.join(EVIDENCE, "mcp-live-demo-v2.json"), JSON.stringify(evidence, null, 2) + "\n");

const short = (h) => (h ? h.slice(0, 10) + "…" + h.slice(-6) : "—");
const yes = (b) => (b ? "✅" : "❌");
const md = [];
md.push("# AgentCap v2 — MCP LIVE testnet transcript (real BSC testnet tx, chain 97)");
md.push("");
md.push(`Generated ${evidence.ranAt} · driven by \`mcp/live-demo.mjs\` over the real MCP stdio transport (\`node mcp/server.mjs\`), one \`agentcap_pay(mode="live")\` call per step.`);
md.push("");
md.push("**Env gate (opt-in only):** `AGENTCAP_LIVE_TESTNET=1` + `AGENTCAP_BSC_TESTNET_AGENT_PK` (vault env — never printed, never written to disk). Without them `agentcap_pay(mode=\"live\")` returns `LiveSigningDisabled` and the server stays read-only (asserted in `mcp/selftest.mjs`).");
md.push("");
md.push("**Hard pins:** the key must derive the rehearsal agent `0x39918bd14eCCC13ABcfEbbfc43BC67F2b2fd5c6c` (else `AgentKeyMismatch`); the RPC must answer `eth_chainId = 97` (else `ChainMismatch`, nothing signed — mainnet refused). Only the agent key is loaded; the owner key is not.");
md.push("");
md.push("## Live payments made through MCP `tools/call` `agentcap_pay(mode=\"live\")`");
md.push("");
md.push("| # | call | requested | result (agent's own `ok` user-decrypt) | paymentId | tx (BscScan) | block · gasUsed |");
md.push("|---|---|---|---|---|---|---|");
md.push(`| 1 | \`agentcap_pay(vendorA, $4, mode="live")\` | $4 | ok=${yes(pay1.ok)} **approved** (clamped=${pay1.clamped}) | ${pay1.paymentId ?? "—"} | [${short(pay1.txHash)}](${pay1.explorer}) | ${pay1.blockNumber ?? "—"} · ${pay1.gasUsed ? Number(pay1.gasUsed).toLocaleString() : "—"} |`);
md.push(`| 2 | \`agentcap_pay(vendorA, $15, mode="live")\` | $15 | ok=${yes(pay2.ok)} **clamped to $0, no revert** (clamped=${pay2.clamped}) | ${pay2.paymentId ?? "—"} | [${short(pay2.txHash)}](${pay2.explorer}) | ${pay2.blockNumber ?? "—"} · ${pay2.gasUsed ? Number(pay2.gasUsed).toLocaleString() : "—"} |`);
md.push(`| — | \`agentcap_pay(vendorB, $1, mode="live")\` (negative control) | $1 | plaintext allowlist refusal \`${neg.error}\` — no tx sent | — | — | — |`);
md.push("");
md.push(`- tx #1 (approved): ${pay1.explorer}`);
md.push(`- tx #2 (clamped):  ${pay2.explorer}`);
md.push("- Both txs are legacy type-0, gasLimit 1,600,000, gasPrice 0.1 gwei, signed by the agent wallet — the same shape as the epoch-2 gas sample (approved and clamped look identical on-chain).");
md.push("");
md.push("## Public status snapshots (MCP `agentcap_status` — public metadata only)");
md.push("");
md.push("| | paymentCount | status | epoch | isActive | allowlist enforced |");
md.push("|---|---|---|---|---|---|");
for (const [label, s] of [["before", state.live.statusBefore], ["after pay #1 ($4)", state.live.statusAfterPay4], ["after pay #2 ($15)", state.live.statusAfterPay15]]) {
  if (!s) continue;
  md.push(`| ${label} | ${s.paymentCount} | ${s.status} | ${s.epoch} | ${s.active} | ${s.allowlist && s.allowlist.enforced} |`);
}
md.push("");
md.push("## Privacy assertion (every agent-visible MCP response)");
md.push("");
md.push(`- responses scanned: **${privacyAssertion.agentVisibleResponsesScanned}**`);
md.push(`- budget/spent/remaining keys found: **${privacyAssertion.balanceKeysFound}**`);
md.push(`- encrypted 32-byte handles found: **${privacyAssertion.encryptedHandlesFound}** (the only 32-byte hex allowed through are public tx hashes)`);
md.push(`- result: ${yes(privacyAssertion.pass)} **${privacyAssertion.note}**`);
md.push("");
md.push("The MCP server never calls `budgetOf` / `spentOf` / `remainingOf`. The agent learns only whether its own attempt was approved (`paymentOkOf(id)`, decryptable by agent + owner) — never the remaining balance.");
md.push("");
md.push("## Full MCP JSON-RPC exchange");
md.push("");
state.transcript.forEach((t, i) => {
  md.push(`### ${i + 1}. ${t.dir}`);
  md.push("```json");
  md.push(JSON.stringify(t.payload, null, 2));
  md.push("```");
});
fs.writeFileSync(path.join(HERE, "LIVE-DEMO-TRANSCRIPT.md"), md.join("\n") + "\n");
console.log("wrote mcp/LIVE-DEMO-TRANSCRIPT.md + evidence/mcp-live-demo-v2.json");
process.exit(privacyAssertion.pass && pay1.ok === true && pay1.clamped === false && pay2.ok === false && pay2.clamped === true ? 0 : 1);
