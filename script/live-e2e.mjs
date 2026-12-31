/**
 * AgentCap — real on-chain E2E rehearsal on BSC testnet (chain 97).
 *
 * Flow (zero real money):
 *   owner: USDCMock.mint -> approve -> cUSDCMock.wrap -> cUSDCMock.setOperator(AgentCap, until)
 *   owner: fund agent with 0.01 tBNB (gas) + setBudget(agent, enc 500)
 *   agent: pay(vendorA, enc 200) -> pay(vendorB, enc 250) -> pay(vendorC, enc 100) [clamped to 0]
 *   reads: paymentCount, handles, uniform PaymentAttempt events
 *   decrypts: owner (500 / 450 / 50 + ok flags), agent (ok flags only), stranger denied
 *   owner: publishAudit(agent) -> anyone publicDecrypt(remaining) = 50
 *
 * Keys come from env vars (never written to disk, never printed):
 *   AGENTCAP_BSC_TESTNET_PK        owner / deployer
 *   AGENTCAP_BSC_TESTNET_AGENT_PK  fresh agent wallet
 *
 * Usage (run from a scratch dir that has the dependencies installed):
 *   npm i @zama-fhe/sdk@3.9.2 viem@2.41.2
 *   cp <repo>/script/live-e2e.mjs .
 *   AGENTCAP_BSC_TESTNET_PK=0x... AGENTCAP_BSC_TESTNET_AGENT_PK=0x... node live-e2e.mjs all
 * Phases: all | setup | pays | verify | audit | evidence
 * Writes state.json (resume checkpoint) next to the script and
 * ../evidence/live-e2e-bsc-testnet.json relative to the script location.
 */

import { createPublicClient, createWalletClient, defineChain, formatEther, http, parseEventLogs } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import { ZamaSDK } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/viem";
import { node as nodeTransport } from "@zama-fhe/sdk/node";
import { bscTestnet } from "@zama-fhe/sdk/chains";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Sandbox has a 2 GB RLIMIT_DATA: the default multi-threaded TFHE pool spawns worker isolates
// that fail with "Failed to reserve virtual memory for CodeRange". Single-threaded TFHE works.
setFhevmRuntimeConfig({ singleThread: true, numberOfThreads: 0, wasmAssetLoadMode: "auto" });

const here = dirname(fileURLToPath(import.meta.url));
const RPC_URL = "https://bsc-testnet-dataseed.bnbchain.org";
const GAS_PRICE = 100_000_000n; // 0.1 gwei legacy — BSC testnet rejects 1-wei EIP-1559 tips
const UNIT = 1_000_000n; // 6 decimals
const CAP = "0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0";
const CUSDC = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const USDC = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
const OWNER = "0x533C87207f83926afe136eE3464C2a63f87d14DC";
const AGENT = "0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c";
const EXPLORER = "https://testnet.bscscan.com";

const chain = defineChain({
  id: 97,
  name: "BNB Smart Chain Testnet",
  nativeCurrency: { name: "Test BNB", symbol: "tBNB", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  testnet: true,
});

const usdcAbi = [
  { type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }], outputs: [{ type: "uint256" }] },
];
const cusdcAbi = [
  { type: "function", name: "wrap", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "setOperator", stateMutability: "nonpayable", inputs: [{ name: "operator", type: "address" }, { name: "until", type: "uint48" }], outputs: [] },
  { type: "function", name: "isOperator", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "operator", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "confidentialBalanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "confidentialTotalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "underlying", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "rate", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
];
const capAbi = [
  { type: "function", name: "setBudget", stateMutability: "nonpayable", inputs: [{ name: "agent", type: "address" }, { name: "encBudget", type: "bytes32" }, { name: "inputProof", type: "bytes" }], outputs: [] },
  { type: "function", name: "pay", stateMutability: "nonpayable", inputs: [{ name: "vendor", type: "address" }, { name: "encAmount", type: "bytes32" }, { name: "inputProof", type: "bytes" }], outputs: [{ name: "paymentId", type: "uint256" }] },
  { type: "function", name: "publishAudit", stateMutability: "nonpayable", inputs: [{ name: "agent", type: "address" }], outputs: [] },
  { type: "function", name: "paymentCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "isFunded", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "isAudited", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "budgetOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "spentOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "remainingOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "paymentOkOf", stateMutability: "view", inputs: [{ name: "paymentId", type: "uint256" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "paymentAgentOf", stateMutability: "view", inputs: [{ name: "paymentId", type: "uint256" }], outputs: [{ type: "address" }] },
  { type: "function", name: "paymentVendorOf", stateMutability: "view", inputs: [{ name: "paymentId", type: "uint256" }], outputs: [{ type: "address" }] },
  { type: "event", name: "BudgetSet", inputs: [{ name: "agent", type: "address", indexed: true }, { name: "budgetHandle", type: "bytes32", indexed: false }] },
  { type: "event", name: "PaymentAttempt", inputs: [{ name: "paymentId", type: "uint256", indexed: true }, { name: "agent", type: "address", indexed: true }, { name: "vendor", type: "address", indexed: true }] },
  { type: "event", name: "AuditPublished", inputs: [{ name: "agent", type: "address", indexed: true }, { name: "remainingHandle", type: "bytes32", indexed: false }] },
];

const statePath = join(here, "state.json");
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { steps: {} };
const bigintReplacer = (k, v) => (typeof v === "bigint" ? v.toString() : v);
function saveState() { writeFileSync(statePath, JSON.stringify(state, bigintReplacer, 2) + "\n"); }

const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });

function requireKey(name, expected) {
  const pk = process.env[name];
  if (!pk) throw new Error(`missing env ${name} (Vault-injected; pass ${name}="$${name}" on the command line)`);
  const account = privateKeyToAccount(pk.startsWith("0x") ? pk : `0x${pk}`);
  if (account.address.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(`${name} derives ${account.address}, expected ${expected}`);
  }
  return account;
}

const ownerAccount = requireKey("AGENTCAP_BSC_TESTNET_PK", OWNER);
const agentAccount = requireKey("AGENTCAP_BSC_TESTNET_AGENT_PK", AGENT);

const ownerWallet = createWalletClient({ account: ownerAccount, chain, transport: http(RPC_URL) });
const agentWallet = createWalletClient({ account: agentAccount, chain, transport: http(RPC_URL) });

function zamaSdkFor(account, walletClient) {
  const fheChain = { ...bscTestnet, network: RPC_URL };
  const config = createConfig({
    chains: [fheChain],
    publicClient,
    walletClient,
    relayers: { [fheChain.id]: nodeTransport() },
  });
  return new ZamaSDK(config);
}

const roles = {
  owner: { account: ownerAccount, address: ownerAccount.address, wallet: ownerWallet },
  agent: { account: agentAccount, address: agentAccount.address, wallet: agentWallet },
};

async function retry(fn, label, attempts = 4) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try { return await fn(); } catch (e) {
      lastErr = e;
      console.log(`  retry ${i}/${attempts} ${label}: ${e.shortMessage || e.message}`);
      if (i < attempts) await new Promise((r) => setTimeout(r, 4000 * i));
    }
  }
  throw lastErr;
}

async function sendTx(role, label, request, opts = {}) {
  if (state.steps[label]) {
    console.log(`= ${label}: already done (${state.steps[label].hash})`);
    return state.steps[label];
  }
  const { address, wallet } = roles[role];
  const req = { account: address, address: request.address, abi: request.abi, functionName: request.functionName, args: request.args };
  if (request.value !== undefined) req.value = request.value;
  let estimate;
  try {
    estimate = await retry(() => publicClient.estimateContractGas(req), `estimate ${label}`);
  } catch (e) {
    if (!opts.fallbackGas) throw e;
    estimate = opts.fallbackGas;
    console.log(`  estimate failed for ${label}; using fallback gas ${estimate}`);
  }
  const gas = (estimate * 130n) / 100n;
  const balance = await publicClient.getBalance({ address });
  const maxCost = gas * GAS_PRICE;
  console.log(`> ${label}: estimate ${estimate} gas -> limit ${gas} (max ${formatEther(maxCost)} tBNB), ${role} balance ${formatEther(balance)} tBNB`);
  if (request.value && request.value + maxCost > balance) throw new Error(`${label}: insufficient balance`);
  if (maxCost > balance) throw new Error(`${label}: insufficient balance for gas`);
  const hash = await retry(
    () => wallet.writeContract({ address: request.address, abi: request.abi, functionName: request.functionName, args: request.args, value: request.value, gas, gasPrice: GAS_PRICE, type: "legacy" }),
    `write ${label}`,
  );
  const receipt = await retry(() => publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 }), `receipt ${label}`);
  if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  const record = {
    hash,
    explorer: `${EXPLORER}/tx/${hash}`,
    blockNumber: receipt.blockNumber.toString(),
    gasUsed: receipt.gasUsed.toString(),
    effectiveGasPrice: receipt.effectiveGasPrice ? receipt.effectiveGasPrice.toString() : GAS_PRICE.toString(),
    role,
    status: "success",
    at: new Date().toISOString(),
  };
  state.steps[label] = record;
  saveState();
  console.log(`  ok ${hash} gasUsed=${receipt.gasUsed} block=${receipt.blockNumber}`);
  return record;
}

async function sendNative(role, label, to, value) {
  if (state.steps[label]) { console.log(`= ${label}: already done (${state.steps[label].hash})`); return state.steps[label]; }
  const { account, address, wallet } = roles[role];
  const hash = await retry(() => wallet.sendTransaction({ account, to, value, gas: 21_000n, gasPrice: GAS_PRICE, type: "legacy" }), `send ${label}`);
  const receipt = await retry(() => publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 }), `receipt ${label}`);
  if (receipt.status !== "success") throw new Error(`${label} reverted`);
  const record = { hash, explorer: `${EXPLORER}/tx/${hash}`, blockNumber: receipt.blockNumber.toString(), gasUsed: receipt.gasUsed.toString(), role, to, valueWei: value.toString(), status: "success", at: new Date().toISOString() };
  state.steps[label] = record;
  saveState();
  console.log(`  ok ${label} ${hash}`);
  return record;
}

async function encrypt64(sdk, contractAddress, userAddress, values) {
  const res = await retry(() => sdk.encrypt({
    values: values.map((value) => ({ value, type: "euint64" })),
    contractAddress,
    userAddress,
  }), "encrypt", 3);
  return { encryptedValues: [...res.encryptedValues], inputProof: res.inputProof };
}

function clearOf(map, handle) {
  if (handle in map) return map[handle];
  const lower = handle.toLowerCase();
  for (const k of Object.keys(map)) if (k.toLowerCase() === lower) return map[k];
  return undefined;
}

async function decryptWith(sdk, contractAddress, handles, label) {
  const clear = await retry(() => sdk.decryption.decryptValues(
    handles.map((h) => ({ encryptedValue: h, contractAddress })),
  ), `decrypt ${label}`, 6);
  const out = {};
  for (const h of handles) out[h] = clearOf(clear, h);
  return out;
}

const toBig = (v) => (typeof v === "bigint" ? v : BigInt(v));
const toBool = (v) => (typeof v === "boolean" ? v : typeof v === "bigint" ? v !== 0n : v === true || v === "true" || v === 1);

// ---------------------------------------------------------------------------

async function phaseSetup() {
  console.log("== setup: mint -> approve -> wrap -> setOperator -> fund agent -> setBudget ==");
  if (!state.vendors) {
    // Vendor addresses only; their private keys are generated and discarded (no funds needed for a recipient).
    state.vendors = {
      vendorA: privateKeyToAccount(generatePrivateKey()).address,
      vendorB: privateKeyToAccount(generatePrivateKey()).address,
      vendorC: privateKeyToAccount(generatePrivateKey()).address,
    };
    saveState();
  }
  console.log("vendors:", JSON.stringify(state.vendors));

  await sendTx("owner", "usdc_mint_1000", { address: USDC, abi: usdcAbi, functionName: "mint", args: [OWNER, 1000n * UNIT] });
  await sendTx("owner", "usdc_approve_1000", { address: USDC, abi: usdcAbi, functionName: "approve", args: [CUSDC, 1000n * UNIT] });
  await sendTx("owner", "cusdc_wrap_1000", { address: CUSDC, abi: cusdcAbi, functionName: "wrap", args: [OWNER, 1000n * UNIT] });

  const until = BigInt(Math.floor(Date.now() / 1000) + 30 * 24 * 3600);
  state.setOperatorUntil = until.toString();
  saveState();
  await sendTx("owner", "cusdc_setOperator_agentcap", { address: CUSDC, abi: cusdcAbi, functionName: "setOperator", args: [CAP, until] });

  await sendNative("owner", "fund_agent_0.01_tbnb", AGENT, 10_000_000_000_000_000n);

  if (!state.steps.setBudget) {
    state.encryption = state.encryption || {};
    const ownerSdk = zamaSdkFor(ownerAccount, ownerWallet);
    const enc = await encrypt64(ownerSdk, CAP, OWNER, [500n * UNIT]);
    state.encryption.setBudget = { handle: enc.encryptedValues[0] };
    saveState();
    console.log("setBudget encrypted handle:", enc.encryptedValues[0], "proof bytes:", (enc.inputProof.length - 2) / 2);
    await sendTx("owner", "setBudget_500", { address: CAP, abi: capAbi, functionName: "setBudget", args: [AGENT, enc.encryptedValues[0], enc.inputProof] });
  } else {
    console.log(`= setBudget_500: already done (${state.steps.setBudget.hash})`);
  }
}

async function phasePays() {
  console.log("== pays: 200 (ok) -> 250 (ok) -> 100 (clamped) ==");
  const agentSdk = zamaSdkFor(agentAccount, agentWallet);
  const payments = [
    ["pay_vendorA_200", state.vendors.vendorA, 200n * UNIT],
    ["pay_vendorB_250", state.vendors.vendorB, 250n * UNIT],
    ["pay_vendorC_100_clamped", state.vendors.vendorC, 100n * UNIT],
  ];
  for (const [label, vendor, amount] of payments) {
    if (state.steps[label]) { console.log(`= ${label}: already done (${state.steps[label].hash})`); continue; }
    const enc = await encrypt64(agentSdk, CAP, AGENT, [amount]);
    console.log(`${label}: encrypted handle ${enc.encryptedValues[0]} vendor ${vendor} amount ${amount / UNIT}`);
    const rec = await sendTx("agent", label, { address: CAP, abi: capAbi, functionName: "pay", args: [vendor, enc.encryptedValues[0], enc.inputProof] });
    state.encryption = state.encryption || {};
    state.encryption[label] = { handle: enc.encryptedValues[0], vendor, amount: amount.toString() };
    saveState();
  }
}

async function phaseVerify() {
  console.log("== verify: reads, events, decrypts ==");
  const str = (v) => (typeof v === "bigint" ? v.toString() : v);
  const reads = {
    paymentCount: (await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "paymentCount" })).toString(),
    isFunded: await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "isFunded", args: [AGENT] }),
    isAudited: await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "isAudited", args: [AGENT] }),
    usdcBalanceOfOwner: (await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [OWNER] })).toString(),
    usdcAllowanceOwnerToCusdc: (await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "allowance", args: [OWNER, CUSDC] })).toString(),
    isOperatorOwnerAgentCap: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "isOperator", args: [OWNER, CAP] }),
    ownerTbnb: formatEther(await publicClient.getBalance({ address: OWNER })),
    agentTbnb: formatEther(await publicClient.getBalance({ address: AGENT })),
  };
  const handles = {
    budget: await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "budgetOf", args: [AGENT] }),
    spent: await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "spentOf", args: [AGENT] }),
    remaining: await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "remainingOf", args: [AGENT] }),
    paymentOk1: await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "paymentOkOf", args: [1n] }),
    paymentOk2: await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "paymentOkOf", args: [2n] }),
    paymentOk3: await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "paymentOkOf", args: [3n] }),
    cUsdcOwnerBalance: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "confidentialBalanceOf", args: [OWNER] }),
    cUsdcVendorABalance: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "confidentialBalanceOf", args: [state.vendors.vendorA] }),
    cUsdcVendorBBalance: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "confidentialBalanceOf", args: [state.vendors.vendorB] }),
    cUsdcVendorCBalance: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "confidentialBalanceOf", args: [state.vendors.vendorC] }),
  };
  const paymentMeta = {};
  for (const id of [1n, 2n, 3n]) {
    paymentMeta[id.toString()] = {
      agent: await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "paymentAgentOf", args: [id] }),
      vendor: await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "paymentVendorOf", args: [id] }),
      okHandle: handles[`paymentOk${id}`],
    };
  }

  // Events from receipts (uniform PaymentAttempt: 4 topics, data "0x")
  const events = {};
  for (const label of ["setBudget_500", "pay_vendorA_200", "pay_vendorB_250", "pay_vendorC_100_clamped"]) {
    const rec = state.steps[label];
    const receipt = await publicClient.getTransactionReceipt({ hash: rec.hash });
    const parsed = parseEventLogs({ abi: capAbi, logs: receipt.logs });
    events[label] = {
      tx: rec.hash,
      block: receipt.blockNumber.toString(),
      logs: receipt.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })),
      decoded: parsed.map((p) => ({ eventName: p.eventName, args: p.args })),
    };
  }

  const out = { reads, handles, paymentMeta, events };
  state.verify = out;
  saveState();
  console.log(JSON.stringify({ reads, handles, paymentMeta }, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2));

  // --- decrypts ---
  const ownerSdk = zamaSdkFor(ownerAccount, ownerWallet);
  const ownerAll = await decryptWith(ownerSdk, CAP, [handles.budget, handles.spent, handles.remaining, handles.paymentOk1, handles.paymentOk2, handles.paymentOk3], "owner");
  const ownerDecrypt = {
    budget: toBig(clearOf(ownerAll, handles.budget)).toString(),
    spent: toBig(clearOf(ownerAll, handles.spent)).toString(),
    remaining: toBig(clearOf(ownerAll, handles.remaining)).toString(),
    paymentOk1: toBool(clearOf(ownerAll, handles.paymentOk1)),
    paymentOk2: toBool(clearOf(ownerAll, handles.paymentOk2)),
    paymentOk3: toBool(clearOf(ownerAll, handles.paymentOk3)),
  };
  console.log("owner decrypt:", JSON.stringify(ownerDecrypt));
  state.decrypts = { owner: ownerDecrypt };
  saveState();

  const agentSdk = zamaSdkFor(agentAccount, agentWallet);
  const agentOk = await decryptWith(agentSdk, CAP, [handles.paymentOk1, handles.paymentOk2, handles.paymentOk3], "agent-ok");
  const agentDecrypt = {
    paymentOk1: toBool(clearOf(agentOk, handles.paymentOk1)),
    paymentOk2: toBool(clearOf(agentOk, handles.paymentOk2)),
    paymentOk3: toBool(clearOf(agentOk, handles.paymentOk3)),
  };
  console.log("agent decrypt (ok flags):", JSON.stringify(agentDecrypt));
  state.decrypts.agent = agentDecrypt;

  // agent must NOT be able to decrypt budget / remaining
  try {
    const bad = await decryptWith(agentSdk, CAP, [handles.remaining], "agent-denied");
    state.decrypts.agentDenied = { expected: "error", got: String(clearOf(bad, handles.remaining)) };
    console.log("UNEXPECTED: agent decrypted remaining:", clearOf(bad, handles.remaining));
  } catch (e) {
    state.decrypts.agentDenied = { expected: "error", error: e.name || "Error", message: e.shortMessage || e.message };
    console.log("agent decrypt remaining -> denied as expected:", e.name, (e.shortMessage || e.message).slice(0, 200));
  }

  // stranger (fresh random key held only in memory) must be denied on remaining
  const strangerAccount = privateKeyToAccount(generatePrivateKey());
  const strangerWallet = createWalletClient({ account: strangerAccount, chain, transport: http(RPC_URL) });
  const strangerSdk = zamaSdkFor(strangerAccount, strangerWallet);
  state.decrypts.strangerAddress = strangerAccount.address;
  try {
    const bad = await decryptWith(strangerSdk, CAP, [handles.remaining], "stranger-denied");
    state.decrypts.strangerDenied = { expected: "error", got: String(clearOf(bad, handles.remaining)) };
    console.log("UNEXPECTED: stranger decrypted remaining:", clearOf(bad, handles.remaining));
  } catch (e) {
    state.decrypts.strangerDenied = { expected: "error", error: e.name || "Error", message: e.shortMessage || e.message };
    console.log("stranger decrypt remaining -> denied as expected:", e.name, (e.shortMessage || e.message).slice(0, 200));
  }

  // private handles of a watcher cannot be public-decrypted before publishAudit
  try {
    const pub = await strangerSdk.decryption.decryptPublicValues([handles.remaining]);
    state.decrypts.preAuditPublicDecrypt = { expected: "error", got: String(clearOf(pub.clearValues, handles.remaining)) };
    console.log("UNEXPECTED: pre-audit publicDecrypt succeeded:", pub.clearValues);
  } catch (e) {
    state.decrypts.preAuditPublicDecrypt = { expected: "error", error: e.name || "Error", message: e.shortMessage || e.message };
    console.log("pre-audit publicDecrypt -> denied as expected:", e.name, (e.shortMessage || e.message).slice(0, 200));
  }
  saveState();
}

async function phaseAudit() {
  console.log("== audit: publishAudit(agent) then publicDecrypt(remaining) ==");
  if (!state.steps.publishAudit) {
    await sendTx("owner", "publishAudit", { address: CAP, abi: capAbi, functionName: "publishAudit", args: [AGENT] });
  } else {
    console.log(`= publishAudit: already done (${state.steps.publishAudit.hash})`);
  }
  const remainingHandle = state.verify.handles.remaining;
  const isAudited = await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "isAudited", args: [AGENT] });
  const freshRemaining = await publicClient.readContract({ address: CAP, abi: capAbi, functionName: "remainingOf", args: [AGENT] });
  console.log("isAudited:", isAudited, " remainingOf:", freshRemaining);

  const strangerAccount = privateKeyToAccount(generatePrivateKey());
  const strangerWallet = createWalletClient({ account: strangerAccount, chain, transport: http(RPC_URL) });
  const strangerSdk = zamaSdkFor(strangerAccount, strangerWallet);
  const pub = await retry(() => strangerSdk.decryption.decryptPublicValues([remainingHandle]), "publicDecrypt", 6);
  const clear = clearOf(pub.clearValues, remainingHandle);
  const audit = {
    tx: state.steps.publishAudit,
    isAudited,
    remainingHandle,
    publicDecryptValue: toBig(clear).toString(),
    publicDecryptValueUsdc: (Number(toBig(clear)) / 1e6).toString(),
    publicDecryptBy: "fresh random address (anyone)",
    decryptionProof: pub.decryptionProof,
    abiEncodedClearValues: pub.abiEncodedClearValues,
  };
  console.log("publicDecrypt remaining:", audit.publicDecryptValue, "=", audit.publicDecryptValueUsdc, "USDC");
  state.audit = audit;
  saveState();
}

async function phaseEvidence() {
  // Assemble a clean, secret-free evidence file (only public chain data + proof).
  const out = {
    project: "AgentCap — BSC testnet live E2E rehearsal",
    chainId: 97,
    network: "BSC testnet",
    rpc: RPC_URL,
    explorer: EXPLORER,
    runAt: new Date().toISOString(),
    contract: { AgentCap: CAP, cUSDCMock: CUSDC, USDCMock: USDC },
    participants: { owner: OWNER, agent: AGENT, ...state.vendors },
    tokenBaseUnit: "6 decimals (1 USDC = 1,000,000 base units)",
    plannedFlowUsdc: { budget: 500, pays: [200, 250, 100], note: "third pay must be clamped to 0 (remaining 50)" },
    setOperatorUntil: state.setOperatorUntil,
    steps: state.steps,
    reads: state.verify.reads,
    handles: state.verify.handles,
    paymentMeta: state.verify.paymentMeta,
    events: state.verify.events,
    decrypts: state.decrypts,
    audit: state.audit,
  };
  const dir = join(here, "..", "evidence");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "live-e2e-bsc-testnet.json"), JSON.stringify(out, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  console.log("evidence written:", join(dir, "live-e2e-bsc-testnet.json"));
}

const phase = process.argv[2] || "all";
if (phase === "setup") await phaseSetup();
else if (phase === "pays") await phasePays();
else if (phase === "verify") await phaseVerify();
else if (phase === "audit") await phaseAudit();
else if (phase === "evidence") await phaseEvidence();
else if (phase === "all") { await phaseSetup(); await phasePays(); await phaseVerify(); await phaseAudit(); await phaseEvidence(); }
else throw new Error("unknown phase " + phase);
console.log("DONE", phase);
process.exit(0);
