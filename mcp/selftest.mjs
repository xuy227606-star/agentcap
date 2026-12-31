#!/usr/bin/env node
/*
 * selftest.mjs — real end-to-end self-test for the AgentCap v2 MCP server.
 * Spawns mcp/server.mjs over stdio, speaks MCP JSON-RPC, exercises every tool against
 * the live BSC testnet RPC + recorded v2 evidence, and asserts that NO tool result ever
 * contains budget / spent / remaining keys or a 64-hex encrypted handle.
 *
 * Run: node mcp/selftest.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const ev = JSON.parse(fs.readFileSync(path.join(ROOT, "evidence/live-e2e-v2-bsc-testnet.json"), "utf8"));

const child = spawn(process.execPath, [path.join(HERE, "server.mjs")], { stdio: ["pipe", "pipe", "inherit"] });
let nextId = 1;
const pending = new Map();
let buf = "";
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
function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
}
async function call(name, args) { const r = await rpc("tools/call", { name, arguments: args || {} }); return { raw: r, data: r.structuredContent || JSON.parse(r.content[0].text), isError: !!r.isError }; }

// Extra short-lived server instances with custom env, for the live-gate negative tests.
async function callInChild(env, name, args) {
  const c = spawn(process.execPath, [path.join(HERE, "server.mjs")], { stdio: ["pipe", "pipe", "inherit"], env });
  return await new Promise((resolve, reject) => {
    let b = "";
    const timer = setTimeout(() => { c.kill(); reject(new Error("child timeout")); }, 30000);
    c.stdout.on("data", (d) => {
      b += d.toString();
      let i;
      while ((i = b.indexOf("\n")) >= 0) {
        const line = b.slice(0, i).trim(); b = b.slice(i + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id === 1) { clearTimeout(timer); c.kill(); const r = msg.result; resolve(r.structuredContent || JSON.parse(r.content[0].text)); }
      }
    });
    c.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args || {} } }) + "\n");
  });
}

const failures = [];
const seen = [];
let checks = 0;
function check(cond, label) { checks++; if (!cond) failures.push(label); console.log((cond ? "PASS " : "FAIL ") + label); }
// 32-byte hex values that are legitimately public: transaction hashes recorded in the evidence.
const KNOWN_TX = new Set(Object.values(ev.steps).map((s) => s.hash.toLowerCase()).concat([ev.summary.contractDeployTx.toLowerCase()]));
function scanForbidden(label, obj) {
  const s = JSON.stringify(obj);
  check(!/"?\b(budget|spent|remaining)[A-Za-z0-9_]*"?\s*:/i.test(s), label + " — no budget/spent/remaining key");
  const hex64 = (s.match(/0x[0-9a-fA-F]{64}/g) || []).map((h) => h.toLowerCase()).filter((h) => !KNOWN_TX.has(h));
  check(hex64.length === 0, label + " — no 32-byte encrypted handle in output" + (hex64.length ? " (found " + hex64.length + ")" : ""));
}

// 1. MCP handshake + tool list
const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agentcap-selftest", version: "1.0.0" } });
check(init.serverInfo && init.serverInfo.name === "agentcap-mcp" && init.capabilities && init.capabilities.tools, "initialize → serverInfo agentcap-mcp + tools capability");
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
const ping = await rpc("ping", {});
check(ping && typeof ping === "object", "ping → {}");
const list = await rpc("tools/list", {});
const names = list.tools.map((t) => t.name);
check(JSON.stringify(names) === JSON.stringify(["agentcap_status", "agentcap_pay", "agentcap_receipt"]), "tools/list → 3 tools: " + names.join(", "));
check(list.tools.every((t) => t.description && t.inputSchema && t.inputSchema.type === "object"), "tools/list → every tool has description + JSON inputSchema");

// 2. agentcap_status — live chain read
const st = await call("agentcap_status", {});
seen.push(st.data);
check(st.data.ok === true && st.data.chainId === 97, "status → ok, chainId 97");
check(st.data.contract.v2.toLowerCase() === ev.contracts.AgentCapV2.toLowerCase(), "status → v2 contract " + st.data.contract.v2);
check(st.data.paymentCount >= Number(ev.reads.paymentCount) && st.data.paymentCount >= 44, `status → live paymentCount ${st.data.paymentCount} (epoch 1 rehearsal = ${ev.reads.paymentCount}, epoch 2 gas sample + live MCP pays on top)`);
check(st.data.status === "Active" && st.data.active === true && st.data.epoch >= 2, `status → live status ${st.data.status}, active ${st.data.active}, epoch ${st.data.epoch} (epoch 2 is kept Active for judges)`);
check(st.data.funded === true && st.data.audited === false && st.data.allowlist.enforced === true && st.data.allowlist.vendorA_allowed === true && st.data.allowlist.vendorB_allowed === false, "status → funded=true audited=false (epoch 2 private) allowlist enforced (vendorA ✓, vendorB ✗)");
scanForbidden("status", st.data);

// 3. agentcap_pay — replayed real receipts, 3 attempts, stop at clamped
const p1 = await call("agentcap_pay", {});
const p2 = await call("agentcap_pay", {});
const p3 = await call("agentcap_pay", {});
seen.push(p1.data, p2.data, p3.data);
check(p1.data.ok === true && p1.data.clamped === false && p1.data.paymentId === 1 && p1.data.txHash === ev.steps.pay_vendorA_200_approved.hash, "pay #1 → ok=true, clamped=false, real tx " + String(p1.data.txHash).slice(0, 14) + "…");
check(p2.data.ok === true && p2.data.clamped === false && p2.data.paymentId === 2 && p2.data.txHash === ev.steps.pay_vendorA_250_approved.hash, "pay #2 → ok=true, clamped=false, real tx " + String(p2.data.txHash).slice(0, 14) + "…");
check(p3.data.ok === false && p3.data.clamped === true && p3.data.paymentId === 3 && p3.data.txHash === ev.steps.pay_vendorA_100_clamped.hash, "pay #3 → ok=false, clamped=true, real tx " + String(p3.data.txHash).slice(0, 14) + "…");
check(p1.data.amountUsdc === 200 && p2.data.amountUsdc === 250 && p3.data.amountUsdc === 100, "pay #1..#3 → recorded amounts 200 / 250 / 100 USDC");
scanForbidden("pay replay", [p1.data, p2.data, p3.data]);

// 4. VendorNotAllowed replay (recorded reverted tx) + dry-run + live disabled + bounds
const blocked = await call("agentcap_pay", { vendor: ev.participants.vendorB, amountUsdc: 10 });
check(blocked.data.error === "VendorNotAllowed" && blocked.data.txHash === ev.steps.pay_vendorB_10_blocked_revert.hash && blocked.data.status === "reverted" && blocked.data.gasUsed === Number(ev.steps.pay_vendorB_10_blocked_revert.gasUsed) && blocked.data.logsEmitted === 0, "pay(vendorB) → VendorNotAllowed replay of the recorded revert (36,320 gas, 0 logs)");
const dryOver = await call("agentcap_pay", { mode: "dry-run", paymentId: 3, amountUsdc: 60 });
const dryOk = await call("agentcap_pay", { mode: "dry-run", paymentId: 3, amountUsdc: 40 });
check(dryOver.data.clamped === true && dryOver.data.ok === false && dryOk.data.clamped === false && dryOk.data.ok === true, "dry-run at recorded position 3 → $60 clamped, $40 ok (recorded remaining 50 not exposed)");
check(JSON.stringify(dryOver.data).indexOf("50") === -1 && JSON.stringify(dryOk.data).indexOf("50") === -1, "dry-run → remaining value (50) not present in output");
const dryClosed = await call("agentcap_pay", { mode: "dry-run", amountUsdc: 10 });
check(dryClosed.data.error === "NoActiveEpoch", "dry-run after 3 attempts → NoActiveEpoch (recorded epoch closed)");
const live = await call("agentcap_pay", { mode: "live", amountUsdc: 10 });
check(live.data.error === "LiveSigningDisabled", "mode=live → LiveSigningDisabled (no key, nothing signed)");
// Live gate negative tests: armed flag without a key stays disabled; armed + a wrong key is refused before signing.
const armedNoKey = await callInChild({ ...process.env, AGENTCAP_LIVE_TESTNET: "1", AGENTCAP_BSC_TESTNET_AGENT_PK: "" }, "agentcap_pay", { mode: "live", vendor: ev.participants.vendorA, amountUsdc: 1 });
check(armedNoKey.error === "LiveSigningDisabled" && !armedNoKey.txHash, "AGENTCAP_LIVE_TESTNET=1 without AGENTCAP_BSC_TESTNET_AGENT_PK → LiveSigningDisabled (still read-only)");
const wrongKey = "0x" + "11".repeat(32);
const armedWrongKey = await callInChild({ ...process.env, AGENTCAP_LIVE_TESTNET: "1", AGENTCAP_BSC_TESTNET_AGENT_PK: wrongKey }, "agentcap_pay", { mode: "live", vendor: ev.participants.vendorA, amountUsdc: 1 });
check(armedWrongKey.ok !== true && !armedWrongKey.txHash && ["AgentKeyMismatch", "LiveModuleUnavailable"].includes(armedWrongKey.error), `armed env + wrong key → refused before signing (${armedWrongKey.error})`);
const bad = await call("agentcap_pay", { mode: "replay", paymentId: 99 });
check(bad.data.error === "NoRecordedPayment", "paymentId 99 → NoRecordedPayment");
scanForbidden("pay edge cases", [blocked.data, dryOver.data, dryOk.data, dryClosed.data, live.data, bad.data]);

// 5. agentcap_receipt — live eth_getLogs on AgentCapV2 + recorded ok decryption
for (const id of [1, 2, 3]) {
  const r = await call("agentcap_receipt", { paymentId: id });
  seen.push(r.data);
  const tx = ev.steps[`pay_vendorA_${[200, 250, 100][id - 1]}_${id === 3 ? "clamped" : "approved"}`];
  check(r.data.found === true && r.data.txHash === tx.hash && r.data.event.topics === 4 && r.data.event.data === "0x" && r.data.tx.status === "success" && r.data.event.vendor.toLowerCase() === ev.participants.vendorA.toLowerCase(), `receipt #${id} → live PaymentAttempt log, 4 topics, data=0x, tx ${String(tx.hash).slice(0, 14)}…`);
  check(r.data.okFlag.decryptedValue === (id !== 3), `receipt #${id} → recorded agent ok flag = ${r.data.okFlag.decryptedValue} (agent+owner only)`);
  scanForbidden("receipt #" + id, r.data);
}
const r99 = await call("agentcap_receipt", { paymentId: 99 });
check(r99.data.found === false, "receipt #99 → found=false (no PaymentAttempt event)");
const badTool = await call("agentcap_nope", {});
check(badTool.isError === true, "unknown tool → isError=true");
const badArgs = await call("agentcap_status", { agent: "not-an-address" });
check(badArgs.data.error === "InvalidAddress" && badArgs.isError === true, "status with invalid address → InvalidAddress");

console.log("\n" + (failures.length === 0 ? "ALL PASS" : "FAILURES") + ` — ${checks - failures.length}/${checks} checks passed`);
if (failures.length) { console.log(failures.map((f) => " - " + f).join("\n")); }
child.kill();
process.exit(failures.length === 0 ? 0 : 1);
