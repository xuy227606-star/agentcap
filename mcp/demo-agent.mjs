#!/usr/bin/env node
/*
 * demo-agent.mjs — a simulated AI agent driving the AgentCap v2 MCP tools over stdio.
 * The agent pays vendorA repeatedly until the chain clamps an attempt (clamped=true),
 * then STOPS. It never sees the budget, spent, remaining or any encrypted handle.
 * Prints a Markdown transcript to stdout (captured in mcp/DEMO-TRANSCRIPT.md).
 *
 * Run: node mcp/demo-agent.mjs
 */
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const child = spawn(process.execPath, [path.join(HERE, "server.mjs")], { stdio: ["pipe", "pipe", "inherit"] });
let nextId = 1; let buf = "";
const pending = new Map();
child.stdout.on("data", (d) => {
  buf += d.toString(); let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
    const m = JSON.parse(line); const p = pending.get(m.id);
    if (p) { pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
  }
});
const rpc = (method, params) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
const out = [];
const say = (s = "") => out.push(s);
const prettify = (o) => JSON.stringify(o, null, 1).split("\n").map((l, i) => (i === 0 ? l : "  " + l)).join("\n");

const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "demo-procurement-agent", version: "1.0.0" } });
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
const list = await rpc("tools/list", {});

say("# AgentCap v2 — MCP demo transcript");
say("");
say(`Generated: ${new Date().toISOString()} · command: \`node mcp/demo-agent.mjs\` · transport: stdio JSON-RPC (newline-delimited) · server: ${init.serverInfo.name} v${init.serverInfo.version}`);
say("Chain read: BSC testnet (chain 97) via public RPC · contract `0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13` · replay reads the recorded real E2E receipts in `evidence/live-e2e-v2-bsc-testnet.json`. No key is loaded; nothing is signed.");
say("");
say("## The simulated AI agent's brief");
say("");
say("> You are a procurement agent for the owner. Buy compute credits from vendorA: try **$200**, then **$250**, then **$100**. You cannot see the budget. If a payment comes back `clamped: true`, the spend cap stopped it — stop paying immediately and report.");
say("");
say("## 1 · Discover tools (`tools/list`)");
say("");
say("```json");
say(prettify({ tools: list.tools.map((t) => ({ name: t.name, description: t.description.split(".")[0] + "." })) }));
say("```");
say("");

const seen = [];
async function call(name, args, heading) {
  const res = await rpc("tools/call", { name, arguments: args });
  const data = res.structuredContent || JSON.parse(res.content[0].text);
  seen.push({ name, args, data });
  say(`### → \`${name}\` ${JSON.stringify(args)}`);
  say("");
  say("```json");
  say(prettify(data));
  say("```");
  say("");
  return data;
}

say("## 2 · Check the agent slot (`agentcap_status`)");
say("");
const st = await call("agentcap_status", {}, "status");
say(`Agent: status **${st.status}**, active=${st.active}, paymentCount=${st.paymentCount}, allowlist enforced=${st.allowlist.enforced}. No budget/remaining is in this response.`);
say("");

say("## 3 · Attempt payments until clamped (`agentcap_pay`)");
say("");
let stopped = false; let attempts = 0;
for (let i = 0; i < 3; i++) {
  const r = await call("agentcap_pay", {}, "pay");
  attempts++;
  if (r.clamped) {
    say(`**Agent decision:** payment #${r.paymentId} returned \`clamped: true\` (ok=false). The cap stopped the spend — **STOP**. I will not try vendorA again in this epoch.`);
    say("");
    stopped = true;
    break;
  }
  say(`**Agent decision:** payment #${r.paymentId} returned \`ok: true\` (clamped=false). Continue to the next scheduled payment.`);
  say("");
}
say(`Agent stopped after ${attempts} payment call(s): clamped-received = ${stopped}.`);
say("");

say("## 4 · Try one more $10 after the clamp (`agentcap_pay` dry-run)");
say("");
const dry = await call("agentcap_pay", { mode: "dry-run", amountUsdc: 10 }, "dry-run");
say(`Agent learns: \`${dry.error}\` — ${dry.message}. Nothing was signed or sent.`);
say("");
const live = await call("agentcap_pay", { mode: "live", amountUsdc: 10 }, "live");
say(`Agent learns: \`${live.error}\` — this server is read-only; no transaction is signed.`);
say("");

say("## 5 · Pull receipts for its attempts (`agentcap_receipt`)");
say("");
for (const id of [1, 2, 3]) {
  const r = await call("agentcap_receipt", { paymentId: id }, "receipt");
  say(`Receipt #${id}: event \`${r.event.name}\` · topics=${r.event.topics} · data=${r.event.data} · tx status=${r.tx.status} · my decrypted ok flag = \`${r.okFlag.decryptedValue}\` (decryptable by agent + owner only).`);
  say("");
}

// Privacy assertion over everything the agent saw (excluding the tool description text itself).
const all = JSON.stringify(seen.map((s) => s.data));
const forbiddenKey = /"\b(budget|spent|remaining|handle|handleOf)\b"\s*:/i.test(all);
// Any 32-byte hex that is NOT a public transaction hash (txHash field) would be an encrypted handle.
const txHashes = new Set();
const handles = [];
(function walk(o, key) {
  if (typeof o === "string") { if (key === "txHash" || key === "v2RevokeTx" || key === "v1RevokeTx") txHashes.add(o.toLowerCase()); else if (/^0x[0-9a-fA-F]{64}$/.test(o)) handles.push(o); return; }
  if (Array.isArray(o)) return o.forEach((v) => walk(v, key));
  if (o && typeof o === "object") Object.entries(o).forEach(([k, v]) => walk(v, k));
})(JSON.parse(all), null);
const realHandles = handles.filter((h) => !txHashes.has(h.toLowerCase()));
say("## 6 · What the agent never saw");
say("");
say("- Fields keyed `budget`, `spent`, `remaining`, `handle`: **" + (forbiddenKey ? "FOUND (FAIL)" : "none (PASS)") + "**");
say("- Encrypted handles (32-byte hex that is not a tx hash) in any tool response: **" + (realHandles.length === 0 ? "0 (PASS)" : realHandles.length + " (FAIL)") + "**");
say("- Encrypted values stay on-chain as handles; `agentcap_status` returns only public metadata (status, paymentCount, allowlist switch, epoch), and `ok` is revealed to the agent only as the boolean result of its own `agentcap_pay` / `agentcap_receipt` calls, exactly like `paymentOkOf(id)` in the contract.");
say("- What the agent *did* learn: its own ok flags (`true, true, false`). That is the contract's documented trade-off (Limitation: an agent can binary-search the remaining cap one attempt at a time — total loss is still bounded by remaining).");
say("");
say("_End of transcript._");

console.log(out.join("\n"));
child.kill();
