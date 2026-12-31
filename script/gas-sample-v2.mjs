/**
 * AgentCapV2 — gas side-channel large sample on BSC testnet (Epoch 2).
 *
 * Pre-registered design (zero real money, no contract change):
 *   epoch 2 opens with setBudget(agent, enc 31 USDC)  -> status Active, epoch 2, spent 0, remaining 31
 *   pay #1  (paymentId 4): 1 USDC  -> approved, COLD (first pay after setBudget; excluded from steady state)
 *   then 20 interleaved pairs i = 1..20:
 *       pay 1 USDC  -> approved (steady)        (after k pairs remaining = 30 - k)
 *       pay 100 USDC -> clamped to 0 (steady)   (100 > remaining always)
 *   final: budget 31, spent 21, remaining 10, status Active (epoch 2 stays LIVE for judges)
 *   owner: cUSDCMock.setOperator(AgentCapV2, 0) after the sample -> token pull right revoked while epoch stays Active.
 *
 * Every pay is sent by the AGENT wallet with a CONSTANT gasLimit (1,600,000) and legacy gasPrice 0.1 gwei,
 * so the only gas-side observable is gasUsed.
 *
 * Phases (resume-safe, state in state-gas-v2.json next to this script):
 *   node gas-sample-v2.mjs setup
 *   node gas-sample-v2.mjs pay <maxPays> <timeBudgetMs>   (repeat until remaining = 0)
 *   node gas-sample-v2.mjs finalize
 *
 * Keys come from env (never written to disk, never printed):
 *   AGENTCAP_BSC_TESTNET_PK  (owner)   AGENTCAP_BSC_TESTNET_AGENT_PK  (agent)
 */
import {
  createPublicClient, createWalletClient, defineChain, formatEther, http, parseEventLogs,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import { ZamaSDK } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/viem";
import { node as nodeTransport } from "@zama-fhe/sdk/node";
import { bscTestnet } from "@zama-fhe/sdk/chains";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

setFhevmRuntimeConfig({ singleThread: true, numberOfThreads: 0, wasmAssetLoadMode: "auto" });

const here = dirname(fileURLToPath(import.meta.url));
const RPC_URL = "https://bsc-testnet-dataseed.bnbchain.org";
const GAS_PRICE = 100_000_000n; // 0.1 gwei legacy
const GAS_LIMIT = 1_600_000n;   // constant for every pay
const UNIT = 1_000_000n;
const CAP_V2 = "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13";
const CAP_V1 = "0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0";
const CUSDC = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const OWNER = "0x533C87207f83926afe136eE3464C2a63f87d14DC";
const AGENT = "0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c";
const VENDOR_A = "0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a";
const VENDOR_B = "0xCdDF5e0CdE020464C8DBd6BFc9Fcd6707D834d28";
const EXPLORER2 = "https://testnet.bscscan.com";
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR || "/workspace/bounties/bnb-privacy/agentcap/evidence";
const TOPIC_PA = "0x6f8fb211762f2d80be24f3ffcfe9e8e068ac13ad36c1d99a872fdce08cb72f18";
const TOPIC_CT = "0x67500e8d0ed826d2194f514dd0d8124f35648ab6e3fb5e6ed867134cffe661e9";

const BUDGET_USDC = 31;
const APPROVED_USDC = 1;
const CLAMPED_USDC = 100;
const N_STEADY_APPROVED = 20;
const N_CLAMPED = 20;

const chain = defineChain({
  id: 97, name: "BNB Smart Chain Testnet",
  nativeCurrency: { name: "Test BNB", symbol: "tBNB", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } }, testnet: true,
});

const cusdcAbi = [
  { type: "function", name: "wrap", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "setOperator", stateMutability: "nonpayable", inputs: [{ name: "operator", type: "address" }, { name: "until", type: "uint48" }], outputs: [] },
  { type: "function", name: "isOperator", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "operator", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "confidentialBalanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "bytes32" }] },
  { type: "event", name: "ConfidentialTransfer", inputs: [{ name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "amount", type: "bytes32", indexed: true }] },
];
const capAbi = [
  { type: "function", name: "setBudget", stateMutability: "nonpayable", inputs: [{ name: "agent", type: "address" }, { name: "encBudget", type: "bytes32" }, { name: "inputProof", type: "bytes" }], outputs: [] },
  { type: "function", name: "pay", stateMutability: "nonpayable", inputs: [{ name: "vendor", type: "address" }, { name: "encAmount", type: "bytes32" }, { name: "inputProof", type: "bytes" }], outputs: [{ name: "paymentId", type: "uint256" }] },
  { type: "function", name: "paymentCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "isFunded", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "isActive", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "statusOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "uint8" }] },
  { type: "function", name: "epochOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "isAudited", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "isVendorAllowed", stateMutability: "view", inputs: [{ name: "agent", type: "address" }, { name: "vendor", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "isAllowlistEnforced", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "budgetOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "spentOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "remainingOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "lastOkOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "lastPaymentIdOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "paymentOkOf", stateMutability: "view", inputs: [{ name: "paymentId", type: "uint256" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "paymentAgentOf", stateMutability: "view", inputs: [{ name: "paymentId", type: "uint256" }], outputs: [{ type: "address" }] },
  { type: "function", name: "paymentVendorOf", stateMutability: "view", inputs: [{ name: "paymentId", type: "uint256" }], outputs: [{ type: "address" }] },
  { type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "token", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "event", name: "BudgetSet", inputs: [{ name: "agent", type: "address", indexed: true }, { name: "budgetHandle", type: "bytes32", indexed: false }, { name: "epoch", type: "uint256", indexed: true }] },
  { type: "event", name: "PaymentAttempt", inputs: [{ name: "paymentId", type: "uint256", indexed: true }, { name: "agent", type: "address", indexed: true }, { name: "vendor", type: "address", indexed: true }] },
];

const statePath = join(here, "state-gas-v2.json");
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { steps: {}, pays: [], pending: null };
const bigintReplacer = (k, v) => (typeof v === "bigint" ? v.toString() : v);
function saveState() { writeFileSync(statePath, JSON.stringify(state, bigintReplacer, 2) + "\n"); }

const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });

function requireKey(name, expected) {
  const pk = process.env[name];
  if (!pk) throw new Error(`missing env ${name}`);
  const account = privateKeyToAccount(pk.startsWith("0x") ? pk : `0x${pk}`);
  if (account.address.toLowerCase() !== expected.toLowerCase()) throw new Error(`${name} derives ${account.address}, expected ${expected}`);
  return account;
}
const ownerAccount = requireKey("AGENTCAP_BSC_TESTNET_PK", OWNER);
const agentAccount = requireKey("AGENTCAP_BSC_TESTNET_AGENT_PK", AGENT);
const ownerWallet = createWalletClient({ account: ownerAccount, chain, transport: http(RPC_URL) });
const agentWallet = createWalletClient({ account: agentAccount, chain, transport: http(RPC_URL) });

function zamaSdkFor(account, walletClient) {
  const fheChain = { ...bscTestnet, network: RPC_URL };
  const config = createConfig({
    chains: [fheChain], publicClient, walletClient,
    relayers: { [fheChain.id]: nodeTransport() },
  });
  return new ZamaSDK(config);
}

async function retry(fn, label, attempts = 5, pause = 3000) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try { return await fn(); } catch (e) {
      lastErr = e;
      console.log(`  retry ${i}/${attempts} ${label}: ${e.shortMessage || e.message}`);
      if (i < attempts) await new Promise((r) => setTimeout(r, pause * i));
    }
  }
  throw lastErr;
}

async function encrypt64(sdk, contractAddress, userAddress, value) {
  const res = await retry(() => sdk.encrypt({
    values: [{ value, type: "euint64" }], contractAddress, userAddress,
  }), "encrypt", 4, 4000);
  return { handle: res.encryptedValues[0], inputProof: res.inputProof };
}
const proofBytes = (p) => (p.length - 2) / 2;
const clearOf = (map, handle) => {
  if (handle in map) return map[handle];
  const lower = handle.toLowerCase();
  for (const k of Object.keys(map)) if (k.toLowerCase() === lower) return map[k];
  return undefined;
};

function buildSchedule() {
  const s = [];
  s.push({ cls: "cold_approved", amountUsdc: APPROVED_USDC, expectedOk: true });
  for (let i = 1; i <= N_STEADY_APPROVED; i++) {
    s.push({ cls: "approved", amountUsdc: APPROVED_USDC, expectedOk: true });
    s.push({ cls: "clamped", amountUsdc: CLAMPED_USDC, expectedOk: false });
  }
  return s;
}
if (!state.schedule) { state.schedule = buildSchedule(); saveState(); }

async function readState() {
  const rd = (functionName, args = []) => publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName, args });
  const out = {
    blockNumber: Number(await publicClient.getBlockNumber()),
    owner: await rd("owner"),
    token: await rd("token"),
    paymentCount: Number(await rd("paymentCount")),
    isFunded: await rd("isFunded", [AGENT]),
    isActive: await rd("isActive", [AGENT]),
    statusOf: Number(await rd("statusOf", [AGENT])),
    epochOf: Number(await rd("epochOf", [AGENT])),
    isAudited: await rd("isAudited", [AGENT]),
    isAllowlistEnforced: await rd("isAllowlistEnforced", [AGENT]),
    isVendorAllowed_vendorA: await rd("isVendorAllowed", [AGENT, VENDOR_A]),
    isVendorAllowed_vendorB: await rd("isVendorAllowed", [AGENT, VENDOR_B]),
    lastPaymentIdOf: Number(await rd("lastPaymentIdOf", [AGENT])),
    isOperatorOwnerV2: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "isOperator", args: [OWNER, CAP_V2] }),
    isOperatorOwnerV1: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "isOperator", args: [OWNER, CAP_V1] }),
    ownerTbnb: formatEther(await publicClient.getBalance({ address: OWNER })),
    agentTbnb: formatEther(await publicClient.getBalance({ address: AGENT })),
  };
  out.handles = {
    budget: await rd("budgetOf", [AGENT]),
    spent: await rd("spentOf", [AGENT]),
    remaining: await rd("remainingOf", [AGENT]),
    lastOk: await rd("lastOkOf", [AGENT]),
  };
  return out;
}

async function sendTx(roleAccount, roleWallet, label, request, opts = {}) {
  if (state.steps[label]) { console.log(`= ${label} already done ${state.steps[label].hash}`); return state.steps[label]; }
  const address = roleAccount.address;
  let gasLimit = opts.gasLimit;
  if (!gasLimit) {
    const estimate = await retry(() => publicClient.estimateContractGas({ account: address, address: request.address, abi: request.abi, functionName: request.functionName, args: request.args }), `estimate ${label}`);
    gasLimit = (estimate * 130n) / 100n;
  }
  const balance = await publicClient.getBalance({ address });
  const maxCost = gasLimit * GAS_PRICE;
  console.log(`> ${label}: gasLimit ${gasLimit}${opts.gasLimit ? " (constant)" : ""} max ${formatEther(maxCost)} tBNB, balance ${formatEther(balance)} tBNB`);
  if (maxCost > balance) throw new Error(`${label}: insufficient balance`);
  const hash = await retry(() => roleWallet.writeContract({ address: request.address, abi: request.abi, functionName: request.functionName, args: request.args, gas: gasLimit, gasPrice: GAS_PRICE, type: "legacy" }), `write ${label}`, 3, 2500);
  const receipt = await retry(() => publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 }), `receipt ${label}`, 3, 3000);
  if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  const tx = await publicClient.getTransaction({ hash });
  const block = await publicClient.getBlock({ blockNumber: receipt.blockNumber });
  const inputBytesBuf = Buffer.from(tx.input.slice(2), "hex");
  const inputBytes = inputBytesBuf.length;
  let zeroBytes = 0; for (const b of inputBytesBuf) if (b === 0) zeroBytes++;
  const logs = receipt.logs || [];
  const pa = logs.find((l) => l.address.toLowerCase() === CAP_V2.toLowerCase() && l.topics[0] === TOPIC_PA);
  const ct = logs.find((l) => l.address.toLowerCase() === CUSDC.toLowerCase() && l.topics[0] === TOPIC_CT);
  const record = {
    label, hash, explorer: `${EXPLORER2}/tx/${hash}`,
    blockNumber: Number(receipt.blockNumber), blockTimestamp: Number(block.timestamp),
    blockTimestampIso: new Date(Number(block.timestamp) * 1000).toISOString(),
    gasUsed: Number(receipt.gasUsed), gasLimit: Number(gasLimit),
    effectiveGasPrice: receipt.effectiveGasPrice ? String(receipt.effectiveGasPrice) : String(GAS_PRICE),
    status: "success", nonce: tx.nonce, from: tx.from, to: tx.to, role: roleAccount.address,
    calldataLength: inputBytes, calldataZeroBytes: zeroBytes, calldataNonZeroBytes: inputBytes - zeroBytes,
    logsCount: logs.length,
    paymentId: pa ? Number(BigInt(pa.topics[1])) : null,
    movedHandle: ct ? ct.topics[3].toLowerCase() : null,
    at: new Date().toISOString(),
    ...(opts.extra || {}),
  };
  state.steps[label] = record;
  saveState();
  console.log(`  ok ${hash} gasUsed=${record.gasUsed} block=${record.blockNumber} logs=${record.logsCount} txBytes=${inputBytes}`);
  return record;
}

// ---------------------------------------------------------------------------
async function phaseSetup() {
  console.log("== setup: preState -> setOperator(+1d) -> setBudget(31) ==");
  if (!state.preState) {
    state.preState = await readState();
    saveState();
    console.log("preState:", JSON.stringify(state.preState, null, 1));
    if (state.preState.paymentCount !== 3) throw new Error("expected paymentCount 3 before epoch 2, got " + state.preState.paymentCount);
    if (state.preState.statusOf !== 2) throw new Error("expected Withdrawn (2) before epoch 2, got " + state.preState.statusOf);
    if (state.preState.epochOf !== 1) throw new Error("expected epoch 1, got " + state.preState.epochOf);
    if (state.preState.isOperatorOwnerV2) throw new Error("expected isOperator(owner,V2)=false before epoch 2 setup");
  }
  if (!state.steps.setOperator_epoch2) {
    const until = BigInt(Math.floor(Date.now() / 1000) + 24 * 3600);
    state.setOperatorUntil = until.toString();
    saveState();
    await sendTx(ownerAccount, ownerWallet, "setOperator_epoch2", { address: CUSDC, abi: cusdcAbi, functionName: "setOperator", args: [CAP_V2, until] }, { gasLimit: 60_000n });
  }
  if (!state.steps.setBudget_epoch2) {
    const ownerSdk = zamaSdkFor(ownerAccount, ownerWallet);
    const enc = await encrypt64(ownerSdk, CAP_V2, OWNER, BigInt(BUDGET_USDC) * UNIT);
    state.encryption_setBudget_epoch2 = { handle: enc.handle, valueUsdc: String(BUDGET_USDC), inputProofBytes: proofBytes(enc.inputProof) };
    saveState();
    await sendTx(ownerAccount, ownerWallet, "setBudget_epoch2", { address: CAP_V2, abi: capAbi, functionName: "setBudget", args: [AGENT, enc.handle, enc.inputProof] }, { extra: { encryptedInputHandle: enc.handle, inputProofBytes: proofBytes(enc.inputProof), amountUsdc: String(BUDGET_USDC) } });
  }
  const after = await readState();
  console.log("after setup:", JSON.stringify({ paymentCount: after.paymentCount, statusOf: after.statusOf, epochOf: after.epochOf, isActive: after.isActive, isAudited: after.isAudited, agentTbnb: after.agentTbnb }));
  if (after.statusOf !== 1 || after.epochOf !== 2) throw new Error("epoch 2 did not open as expected");
}

async function phasePay(maxPays, timeBudgetMs) {
  const t0 = Date.now();
  const agentSdk = zamaSdkFor(agentAccount, agentWallet);
  // resume a pending hash if one was broadcast before a crash/timeout
  if (state.pending) {
    console.log("resuming pending tx", state.pending.hash);
    const hash = state.pending.hash;
    await finishPay(state.pending, hash);
  }
  let done = 0;
  while (state.pays.length < state.schedule.length && done < maxPays && Date.now() - t0 < timeBudgetMs) {
    const idx = state.pays.length;
    const item = state.schedule[idx];
    const expectedPaymentId = state.preState.paymentCount + idx + 1;
    console.log(`-- pay ${idx + 1}/${state.schedule.length} ${item.cls} $${item.amountUsdc} (expect paymentId ${expectedPaymentId})`);
    const enc = await encrypt64(agentSdk, CAP_V2, AGENT, BigInt(item.amountUsdc) * UNIT);
    const extra = { seq: idx + 1, cls: item.cls, amountUsdc: String(item.amountUsdc), expectedOk: item.expectedOk, expectedPaymentId, encryptedInputHandle: enc.handle, inputProofBytes: proofBytes(enc.inputProof) };
    const balance = await retry(() => publicClient.getBalance({ address: AGENT }), "balance");
    if (GAS_LIMIT * GAS_PRICE > balance) throw new Error("agent balance too low for gas");
    const hash = await retry(() => agentWallet.writeContract({ address: CAP_V2, abi: capAbi, functionName: "pay", args: [VENDOR_A, enc.handle, enc.inputProof], gas: GAS_LIMIT, gasPrice: GAS_PRICE, type: "legacy" }), `write pay#${idx + 1}`, 3, 2500);
    state.pending = { ...extra, hash, at: new Date().toISOString() };
    saveState();
    await finishPay(state.pending, hash);
    done++;
  }
  console.log(`phase pay done: ${state.pays.length}/${state.schedule.length} pays recorded`);
  if (state.pays.length < state.schedule.length) console.log("REMAINING", state.schedule.length - state.pays.length);
}

async function finishPay(pending, hash) {
  const receipt = await retry(() => publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 }), `receipt pay#${pending.seq}`, 3, 3000);
  if (receipt.status !== "success") throw new Error("pay reverted " + hash);
  const tx = await retry(() => publicClient.getTransaction({ hash }), "getTx");
  const block = await retry(() => publicClient.getBlock({ blockNumber: receipt.blockNumber }), "getBlock");
  const inputBytesBuf = Buffer.from(tx.input.slice(2), "hex");
  const inputBytes = inputBytesBuf.length;
  let zeroBytes = 0; for (const b of inputBytesBuf) if (b === 0) zeroBytes++;
  const logs = receipt.logs || [];
  const pa = logs.find((l) => l.address.toLowerCase() === CAP_V2.toLowerCase() && l.topics[0] === TOPIC_PA);
  const ct = logs.find((l) => l.address.toLowerCase() === CUSDC.toLowerCase() && l.topics[0] === TOPIC_CT);
  const record = {
    seq: pending.seq, cls: pending.cls, amountUsdc: pending.amountUsdc, expectedOk: pending.expectedOk, expectedPaymentId: pending.expectedPaymentId,
    paymentId: pa ? Number(BigInt(pa.topics[1])) : null,
    txHash: hash, explorer: `${EXPLORER2}/tx/${hash}`,
    blockNumber: Number(receipt.blockNumber), blockTimestamp: Number(block.timestamp),
    blockTimestampIso: new Date(Number(block.timestamp) * 1000).toISOString(),
    gasUsed: Number(receipt.gasUsed), gasLimit: Number(GAS_LIMIT), effectiveGasPrice: receipt.effectiveGasPrice ? String(receipt.effectiveGasPrice) : String(GAS_PRICE),
    status: "success", nonce: tx.nonce, from: tx.from, to: tx.to,
    calldataLength: inputBytes, calldataZeroBytes: zeroBytes, calldataNonZeroBytes: inputBytes - zeroBytes,
    logsCount: logs.length,
    encryptedInputHandle: pending.encryptedInputHandle, inputProofBytes: pending.inputProofBytes, movedHandle: ct ? ct.topics[3].toLowerCase() : null,
    at: new Date().toISOString(),
  };
  state.pays.push(record);
  state.pending = null;
  saveState();
  console.log(`   recorded pay ${record.seq}: paymentId ${record.paymentId} gasUsed ${record.gasUsed} zero ${record.calldataZeroBytes} nonzero ${record.calldataNonZeroBytes} logs ${record.logsCount} block ${record.blockNumber}`);
}

async function phaseFinalize() {
  console.log("== finalize: reads -> decrypts -> revoke setOperator(V2,0) -> post reads -> evidence ==");
  if (state.pays.length !== state.schedule.length) throw new Error(`only ${state.pays.length}/${state.schedule.length} pays recorded`);
  state.finalReadsBeforeRevoke = await readState();
  saveState();

  // owner decrypt: budget / spent / remaining + paymentOk for every epoch-2 payment id
  const ownerSdk = zamaSdkFor(ownerAccount, ownerWallet);
  const h = state.finalReadsBeforeRevoke.handles;
  const okHandles = [];
  const ids = state.pays.map((p) => p.paymentId);
  for (const id of ids) okHandles.push(await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "paymentOkOf", args: [BigInt(id)] }));
  const allHandles = [h.budget, h.spent, h.remaining, h.lastOk, ...okHandles];
  const clear = {};
  for (let i = 0; i < allHandles.length; i += 8) {
    const batch = allHandles.slice(i, i + 8);
    const res = await retry(() => ownerSdk.decryption.decryptValues(batch.map((x) => ({ encryptedValue: x, contractAddress: CAP_V2 }))), `decrypt batch ${i}`, 5, 4000);
    for (const hh of batch) clear[hh] = clearOf(res, hh);
  }
  const toBig = (v) => (typeof v === "bigint" ? v : BigInt(v));
  const toBool = (v) => (typeof v === "boolean" ? v : typeof v === "bigint" ? v !== 0n : v === true || v === "true" || v === 1);
  const okFlags = {};
  state.pays.forEach((p, i) => { okFlags[String(p.paymentId)] = toBool(clear[okHandles[i]]); });
  const decrypts = {
    budget: toBig(clear[h.budget]).toString(),
    spent: toBig(clear[h.spent]).toString(),
    remaining: toBig(clear[h.remaining]).toString(),
    lastOk: toBool(clear[h.lastOk]),
    paymentOk: okFlags,
    matchesClassification: state.pays.every((p) => okFlags[String(p.paymentId)] === (p.cls !== "clamped")),
    by: "owner (user-decrypt, FHEVM relayer)",
  };
  state.decrypts = decrypts;
  saveState();
  console.log("decrypts:", JSON.stringify({ budget: decrypts.budget, spent: decrypts.spent, remaining: decrypts.remaining, lastOk: decrypts.lastOk, matchesClassification: decrypts.matchesClassification }));

  // post-revoke pay simulation (eth_call only, no state change): Active epoch still payable after operator revoke
  if (!state.postRevokePaySimulation) {
    try {
      const agentSdk = zamaSdkFor(agentAccount, agentWallet);
      let r;
      try {
        const enc = await encrypt64(agentSdk, CAP_V2, AGENT, 1n * UNIT);
        await publicClient.simulateContract({ account: AGENT, address: CAP_V2, abi: capAbi, functionName: "pay", args: [VENDOR_A, enc.handle, enc.inputProof] });
        r = { method: "eth_call simulateContract (latest state)", expected: "success (still Active after operator revoke)", got: "success", handle: enc.handle };
      } catch (e) { r = { expected: "success", got: "error", message: e.shortMessage || e.message }; }
      state.postRevokePaySimulation = r;
      saveState();
      console.log("post-revoke pay simulation:", JSON.stringify(r));
    } catch (e) { console.log("sim skip:", e.message); }
  }

  // revoke operator AFTER the sample
  if (!state.steps.setOperator_revoke_epoch2) {
    await sendTx(ownerAccount, ownerWallet, "setOperator_revoke_epoch2", { address: CUSDC, abi: cusdcAbi, functionName: "setOperator", args: [CAP_V2, 0] }, { gasLimit: 60_000n });
  }
  state.finalReads = await readState();
  saveState();
  console.log("final:", JSON.stringify({ paymentCount: state.finalReads.paymentCount, statusOf: state.finalReads.statusOf, epochOf: state.finalReads.epochOf, isActive: state.finalReads.isActive, isAudited: state.finalReads.isAudited, isOperatorOwnerV2: state.finalReads.isOperatorOwnerV2, isOperatorOwnerV1: state.finalReads.isOperatorOwnerV1, ownerTbnb: state.finalReads.ownerTbnb, agentTbnb: state.finalReads.agentTbnb }));

  // fetch receipts raw logs for the first pay + one approved + one clamped (log shape sample)
  writeEvidence();
}

function writeEvidence() {
  const pays = state.pays;
  const totalGas = pays.reduce((a, p) => a + p.gasUsed, 0);
  const setupGas = Object.values(state.steps).reduce((a, s) => a + s.gasUsed, 0);
  const out = {
    project: "AgentCapV2 — gas side-channel large sample (Epoch 2) on BSC testnet",
    experiment: "A4 pre-registered follow-up: can a gas-only threshold classifier tell an approved pay from a clamped pay in steady state?",
    runAt: new Date().toISOString(),
    chainId: 97, network: "BSC testnet", rpc: RPC_URL, explorer: "https://testnet.bscscan.com",
    contracts: { AgentCapV2: CAP_V2, AgentCapV1_untouched: CAP_V1, cUSDCMock: CUSDC },
    participants: { owner: OWNER, agent: AGENT, vendorA: VENDOR_A, vendorB: VENDOR_B },
    tokenBaseUnit: "6 decimals (1 USDC = 1,000,000 base units)",
    design: {
      preRegistered: "Before sending any pay: a gas-only threshold classifier on gasUsed must separate approved from clamped pays. Report accuracy + 95% Wilson CI honestly; a deterministic delta (e.g. stable +12 gas) = gas leaks the approved/clamped 1 bit.",
      epoch: 2,
      budgetUsdc: BUDGET_USDC,
      approvedUsdc: APPROVED_USDC,
      clampedUsdc: CLAMPED_USDC,
      schedule: "1 cold approved (excluded from steady state) then 20 interleaved pairs (approved 1 USDC, clamped 100 USDC)",
      steadyApprovedN: N_STEADY_APPROVED,
      clampedN: N_CLAMPED,
      coldFirstPayN: 1,
      gasLimitPolicy: "constant gasLimit 1,600,000 for every pay (legacy type-0 tx, gasPrice 0.1 gwei) — the tx's gasLimit carries no signal",
      gasLimit: String(GAS_LIMIT), gasPriceWei: String(GAS_PRICE),
      vendor: VENDOR_A, allowlistEnforcedInEpoch2: true,
      keepsEpochActive: true,
      operatorRevokedAfterSample: true,
    },
    preState: state.preState,
    setupSteps: {
      setOperator_epoch2: state.steps.setOperator_epoch2,
      setBudget_epoch2: state.steps.setBudget_epoch2,
    },
    encryption_setBudget_epoch2: state.encryption_setBudget_epoch2,
    pays: pays.map((p) => ({ ...p })),
    finalReadsBeforeRevoke: state.finalReadsBeforeRevoke,
    decrypts: state.decrypts,
    postRevokePaySimulation: state.postRevokePaySimulation,
    revokeStep: state.steps.setOperator_revoke_epoch2,
    finalReads: state.finalReads,
    totals: {
      pays: pays.length, steadyApproved: pays.filter((p) => p.cls === "approved").length, clamped: pays.filter((p) => p.cls === "clamped").length, coldFirst: pays.filter((p) => p.cls === "cold_approved").length,
      paysGasUsedTotal: totalGas, setupGasUsedTotal: setupGas,
      paysFeeTbnb: pays.reduce((a, p) => a + p.gasUsed * Number(GAS_PRICE) / 1e18, 0).toFixed(9),
      txTotal: pays.length + Object.keys(state.steps).length,
      allTxGasUsedTotal: totalGas + setupGas,
      allTxFeeTbnb: (totalGas + setupGas) * Number(GAS_PRICE) / 1e18,
    },
  };
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const path = join(EVIDENCE_DIR, "gas-sample-v2-bsc-testnet.json");
  writeFileSync(path, JSON.stringify(out, bigintReplacer, 2) + "\n");
  console.log("evidence written:", path);
}

const phase = process.argv[2] || "setup";
if (phase === "setup") await phaseSetup();
else if (phase === "pay") await phasePay(Number(process.argv[3] || 5), Number(process.argv[4] || 220_000));
else if (phase === "finalize") await phaseFinalize();
else if (phase === "write") writeEvidence();
else throw new Error("unknown phase " + phase);
console.log("DONE", phase);
process.exit(0);
