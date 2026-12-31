/**
 * AgentCapV2 — real on-chain E2E rehearsal on BSC testnet (chain 97).
 *
 * Zero real money. v1 (0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0) stays untouched; this script
 * drives the v2 contract only (0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13).
 *
 * Flow:
 *   (reuse owner's existing cUSDCMock balance — no new wrap needed; sanity-decrypted first)
 *   owner: cUSDCMock.setOperator(AgentCapV2, now + 1 day)
 *   owner: AgentCapV2.setBudget(agent, enc 300)          -> budget 300 / remaining 300
 *   owner: AgentCapV2.topUp(agent, enc 200)              -> budget 500 / remaining 500 (spent history kept)
 *   owner: setVendorAllowed(agent, vendorA, true)
 *   owner: setEnforceAllowlist(agent, true)
 *   agent: pay(vendorB, enc 10)            -> REVERT VendorNotAllowed (policy rejection, real tx)
 *   agent: pay(vendorA, enc 200)           -> ok=true   (approved)
 *   agent: pay(vendorA, enc 250)           -> ok=true   (approved)
 *   agent: pay(vendorA, enc 100)           -> ok=false  (clamped to encrypted 0, no revert)
 *   owner: withdrawRemaining(agent)        -> 50 back to owner; remaining zeroed; status Withdrawn
 *   anyone: publicDecrypt(remaining) BEFORE publishAudit -> fails
 *   owner: publishAudit(agent)             -> public remaining = 0
 *   agent: pay after withdraw (eth_call)   -> REVERT AgentNotActive
 *   owner: cUSDCMock.setOperator(AgentCapV2, 0) -> token-layer operator revoked (isOperator=false)
 *   owner: cUSDCMock.setOperator(AgentCap v1, 0) -> leftover v1 operator approval revoked too
 *   decrypts: owner / agent / stranger (ACL checks)
 *
 * Every step record carries: hash, explorer, blockNumber, blockTimestamp, gasUsed,
 * effectiveGasPrice, calldataLength, status, role, and raw receipt logs.
 *
 * Keys come from env vars (never written to disk, never printed):
 *   AGENTCAP_BSC_TESTNET_PK        owner / deployer
 *   AGENTCAP_BSC_TESTNET_AGENT_PK  fresh agent wallet
 *
 * Usage (run from a scratch dir that has the dependencies installed):
 *   npm i @zama-fhe/sdk@3.9.2 viem@2.41.2
 *   cp <repo>/script/live-e2e-v2.mjs .
 *   E2E_EVIDENCE_DIR=<repo>/evidence AGENTCAP_BSC_TESTNET_PK=... AGENTCAP_BSC_TESTNET_AGENT_PK=... node live-e2e-v2.mjs all
 * Phases: all | setup | pays | withdraw | verify | revoke | evidence | compare
 * Writes state-v2.json (resume checkpoint) next to the script and
 * <EVIDENCE_DIR>/live-e2e-v2-bsc-testnet.json (default ../evidence).
 */

import {
  createPublicClient,
  createWalletClient,
  defineChain,
  formatEther,
  http,
  parseEventLogs,
  decodeErrorResult,
  encodeErrorResult,
} from "viem";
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
const CAP_V2 = "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13";
const CAP_V1 = "0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0";
const CUSDC = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const USDC = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
const OWNER = "0x533C87207f83926afe136eE3464C2a63f87d14DC";
const AGENT = "0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c";
const EXPLORER = "https://testnet.bscscan.com";
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR || join(here, "..", "evidence");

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
  { type: "function", name: "underlying", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "event", name: "OperatorSet", inputs: [{ name: "holder", type: "address", indexed: true }, { name: "operator", type: "address", indexed: true }, { name: "until", type: "uint48", indexed: false }] },
  { type: "event", name: "ConfidentialTransfer", inputs: [{ name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "amount", type: "bytes32", indexed: true }] },
];
const capAbi = [
  { type: "function", name: "setBudget", stateMutability: "nonpayable", inputs: [{ name: "agent", type: "address" }, { name: "encBudget", type: "bytes32" }, { name: "inputProof", type: "bytes" }], outputs: [] },
  { type: "function", name: "topUp", stateMutability: "nonpayable", inputs: [{ name: "agent", type: "address" }, { name: "encAmount", type: "bytes32" }, { name: "inputProof", type: "bytes" }], outputs: [] },
  { type: "function", name: "pay", stateMutability: "nonpayable", inputs: [{ name: "vendor", type: "address" }, { name: "encAmount", type: "bytes32" }, { name: "inputProof", type: "bytes" }], outputs: [{ name: "paymentId", type: "uint256" }] },
  { type: "function", name: "withdrawRemaining", stateMutability: "nonpayable", inputs: [{ name: "agent", type: "address" }], outputs: [{ name: "withdrawn", type: "bytes32" }] },
  { type: "function", name: "publishAudit", stateMutability: "nonpayable", inputs: [{ name: "agent", type: "address" }], outputs: [] },
  { type: "function", name: "setVendorAllowed", stateMutability: "nonpayable", inputs: [{ name: "agent", type: "address" }, { name: "vendor", type: "address" }, { name: "allowed", type: "bool" }], outputs: [] },
  { type: "function", name: "setEnforceAllowlist", stateMutability: "nonpayable", inputs: [{ name: "agent", type: "address" }, { name: "enabled", type: "bool" }], outputs: [] },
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
  { type: "event", name: "TopUp", inputs: [{ name: "agent", type: "address", indexed: true }, { name: "movedHandle", type: "bytes32", indexed: false }, { name: "epoch", type: "uint256", indexed: true }] },
  { type: "event", name: "PaymentAttempt", inputs: [{ name: "paymentId", type: "uint256", indexed: true }, { name: "agent", type: "address", indexed: true }, { name: "vendor", type: "address", indexed: true }] },
  { type: "event", name: "RemainingWithdrawn", inputs: [{ name: "agent", type: "address", indexed: true }, { name: "amountHandle", type: "bytes32", indexed: false }] },
  { type: "event", name: "AuditPublished", inputs: [{ name: "agent", type: "address", indexed: true }, { name: "remainingHandle", type: "bytes32", indexed: false }] },
  { type: "event", name: "VendorAllowlistUpdated", inputs: [{ name: "agent", type: "address", indexed: true }, { name: "vendor", type: "address", indexed: true }, { name: "allowed", type: "bool", indexed: false }] },
  { type: "event", name: "AllowlistEnforcementUpdated", inputs: [{ name: "agent", type: "address", indexed: true }, { name: "enforced", type: "bool", indexed: false }] },
  { type: "error", name: "VendorNotAllowed", inputs: [{ name: "vendor", type: "address" }] },
  { type: "error", name: "AgentNotActive", inputs: [{ name: "agent", type: "address" }] },
  { type: "error", name: "AgentWithdrawn", inputs: [{ name: "agent", type: "address" }] },
  { type: "error", name: "NotOwner", inputs: [] },
  { type: "error", name: "NotAssignedAgent", inputs: [{ name: "caller", type: "address" }] },
  { type: "error", name: "NotFunded", inputs: [{ name: "agent", type: "address" }] },
  { type: "error", name: "BudgetAlreadySet", inputs: [{ name: "agent", type: "address" }] },
  { type: "error", name: "InvalidVendor", inputs: [] },
  { type: "error", name: "AlreadyPublished", inputs: [] },
  { type: "error", name: "ZeroAddress", inputs: [] },
  { type: "error", name: "ReentrancyGuardReentrantCall", inputs: [] },
];

const statePath = join(here, "state-v2.json");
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

function pickRevert(e, abi) {
  // viem wraps revert data in different places depending on the call path.
  let cur = e;
  for (let i = 0; cur && i < 10; i++) {
    // ContractFunctionRevertedError: .data = { errorName, args, ... } already decoded by viem
    if (cur.data && typeof cur.data === "object" && typeof cur.data.errorName === "string") {
      return { raw: cur.data.raw ?? null, errorName: cur.data.errorName, args: cur.data.args ? [...cur.data.args] : [] };
    }
    for (const cand of [cur.data, cur.raw]) {
      if (typeof cand === "string" && cand.startsWith("0x") && cand.length >= 10) {
        try {
          const d = decodeErrorResult({ abi, data: cand });
          return { raw: cand, errorName: d.errorName, args: d.args ? [...d.args] : [] };
        } catch {
          return { raw: cand, errorName: null };
        }
      }
    }
    cur = cur.cause;
  }
  // last resort: any 4-byte-selector-shaped hex in the message chain
  const txt = [e?.message, e?.shortMessage, ...(e?.metaMessages || [])].filter(Boolean).join(" ");
  const m = txt.match(/0x[0-9a-fA-F]{8,}/);
  if (m) {
    try {
      const d = decodeErrorResult({ abi, data: m[0] });
      return { raw: m[0], errorName: d.errorName, args: d.args ? [...d.args] : [] };
    } catch {
      return { raw: m[0], errorName: null };
    }
  }
  return { raw: null, errorName: e?.name || "Error", message: e?.shortMessage || e?.message };
}

function decodeRevert(err, abi = capAbi) {
  return pickRevert(err, abi);
}

async function enrichReceipt(record, receipt, hash) {
  const tx = await publicClient.getTransaction({ hash });
  const block = await publicClient.getBlock({ blockNumber: receipt.blockNumber });
  return {
    ...record,
    blockTimestamp: Number(block.timestamp),
    blockTimestampIso: new Date(Number(block.timestamp) * 1000).toISOString(),
    nonce: tx.nonce,
    txType: tx.type,
    from: tx.from,
    to: tx.to,
    calldataLength: (tx.input.length - 2) / 2,
  };
}

async function sendTx(role, label, request, opts = {}) {
  if (state.steps[label]) {
    console.log(`= ${label}: already done (${state.steps[label].hash})`);
    return state.steps[label];
  }
  const { address, wallet } = roles[role];
  const req = { account: address, address: request.address, abi: request.abi, functionName: request.functionName, args: request.args };
  let estimate;
  if (opts.gasLimit) {
    estimate = opts.gasLimit;
  } else {
    try {
      estimate = await retry(() => publicClient.estimateContractGas(req), `estimate ${label}`);
    } catch (e) {
      if (!opts.fallbackGas) throw e;
      estimate = opts.fallbackGas;
      console.log(`  estimate failed for ${label}; using fallback gas ${estimate}`);
    }
  }
  const gas = opts.gasLimit ? opts.gasLimit : (estimate * 130n) / 100n;
  const balance = await publicClient.getBalance({ address });
  const maxCost = gas * GAS_PRICE;
  console.log(`> ${label}: estimate ${estimate} gas -> limit ${gas} (max ${formatEther(maxCost)} tBNB), ${role} balance ${formatEther(balance)} tBNB`);
  if (maxCost > balance) throw new Error(`${label}: insufficient balance for gas`);
  const hash = await retry(
    () => wallet.writeContract({ address: request.address, abi: request.abi, functionName: request.functionName, args: request.args, gas, gasPrice: GAS_PRICE, type: "legacy" }),
    `write ${label}`,
  );
  const receipt = await retry(() => publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 }), `receipt ${label}`);
  if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  let record = {
    hash,
    explorer: `${EXPLORER}/tx/${hash}`,
    blockNumber: receipt.blockNumber.toString(),
    gasUsed: receipt.gasUsed.toString(),
    gasLimit: gas.toString(),
    effectiveGasPrice: receipt.effectiveGasPrice ? receipt.effectiveGasPrice.toString() : GAS_PRICE.toString(),
    role,
    status: "success",
    contractFunction: request.functionName,
    at: new Date().toISOString(),
  };
  record = await enrichReceipt(record, receipt, hash);
  if (opts.extra) Object.assign(record, opts.extra);
  state.steps[label] = record;
  saveState();
  console.log(`  ok ${hash} gasUsed=${receipt.gasUsed} block=${receipt.blockNumber} calldataBytes=${record.calldataLength}`);
  return record;
}

// A REAL transaction that is expected to revert (allowlist policy rejection). The revert itself is
// the evidence: the tx is mined with status 0 and consumes gas. No state change.
async function sendExpectedRevertTx(role, label, request, gasLimit = 300_000n) {
  if (state.steps[label]) {
    console.log(`= ${label}: already done (${state.steps[label].hash})`);
    return state.steps[label];
  }
  const { address, wallet } = roles[role];
  // simulate first (free eth_call) to capture the exact revert data
  let sim;
  try {
    await publicClient.simulateContract({ account: address, address: request.address, abi: request.abi, functionName: request.functionName, args: request.args });
    sim = { unexpectedSuccess: true };
  } catch (e) {
    sim = decodeRevert(e);
  }
  console.log(`> ${label}: simulated revert ->`, JSON.stringify(sim));
  const balance = await publicClient.getBalance({ address });
  if (gasLimit * GAS_PRICE > balance) throw new Error(`${label}: insufficient balance for gas`);
  const hash = await retry(
    () => wallet.writeContract({ address: request.address, abi: request.abi, functionName: request.functionName, args: request.args, gas: gasLimit, gasPrice: GAS_PRICE, type: "legacy" }),
    `write ${label}`,
  );
  const receipt = await retry(() => publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 }), `receipt ${label}`);
  if (receipt.status === "success") throw new Error(`${label}: expected revert but succeeded`);
  let record = {
    hash,
    explorer: `${EXPLORER}/tx/${hash}`,
    blockNumber: receipt.blockNumber.toString(),
    gasUsed: receipt.gasUsed.toString(),
    gasLimit: gasLimit.toString(),
    effectiveGasPrice: receipt.effectiveGasPrice ? receipt.effectiveGasPrice.toString() : GAS_PRICE.toString(),
    role,
    status: "reverted",
    contractFunction: request.functionName,
    expectedRevert: sim,
    at: new Date().toISOString(),
  };
  record = await enrichReceipt(record, receipt, hash);
  if (request.extra) Object.assign(record, request.extra);
  state.steps[label] = record;
  saveState();
  console.log(`  reverted as expected ${hash} gasUsed=${receipt.gasUsed} block=${receipt.blockNumber}`);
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

const proofBytes = (p) => (p.length - 2) / 2;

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
  console.log("== setup: sanity balance -> setOperator(+1d) -> setBudget 300 -> topUp 200 -> allowlist ==");
  if (!state.vendors) {
    // Vendor addresses only; their private keys are generated and discarded (no funds needed for a recipient).
    state.vendors = {
      vendorA: privateKeyToAccount(generatePrivateKey()).address, // allowlisted
      vendorB: privateKeyToAccount(generatePrivateKey()).address, // NOT allowlisted -> blocked
    };
    saveState();
  }
  console.log("vendors:", JSON.stringify(state.vendors));

  const ownerSdk = zamaSdkFor(ownerAccount, ownerWallet);
  const ownerBalHandle = await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "confidentialBalanceOf", args: [OWNER] });
  const ownerBalClear = await decryptWith(ownerSdk, CUSDC, [ownerBalHandle], "owner-cusdc-before");
  const ownerBalBefore = toBig(clearOf(ownerBalClear, ownerBalHandle));
  state.ownerCusdcBefore = ownerBalBefore.toString();
  saveState();
  console.log("owner cUSDCMock balance before:", ownerBalBefore.toString(), "base units =", Number(ownerBalBefore) / 1e6, "USDC");
  if (ownerBalBefore < 500n * UNIT) throw new Error("owner cUSDCMock balance < 500; wrap more before running");

  const until = BigInt(Math.floor(Date.now() / 1000) + 24 * 3600); // +1 day only (short approval window)
  state.setOperatorUntil = until.toString();
  saveState();
  await sendTx("owner", "cusdc_setOperator_v2_1d", { address: CUSDC, abi: cusdcAbi, functionName: "setOperator", args: [CAP_V2, until] });

  if (!state.encryption) state.encryption = {};
  if (!state.steps.setBudget_300) {
    const enc = await encrypt64(ownerSdk, CAP_V2, OWNER, [300n * UNIT]);
    state.encryption.setBudget = { handle: enc.encryptedValues[0], valueUsdc: "300", inputProofBytes: proofBytes(enc.inputProof) };
    saveState();
    await sendTx("owner", "setBudget_300", { address: CAP_V2, abi: capAbi, functionName: "setBudget", args: [AGENT, enc.encryptedValues[0], enc.inputProof] }, { extra: { encryptedInputHandle: enc.encryptedValues[0], inputProofBytes: proofBytes(enc.inputProof) } });
  } else console.log(`= setBudget_300: already done (${state.steps.setBudget_300.hash})`);

  if (!state.steps.topUp_200) {
    const enc = await encrypt64(ownerSdk, CAP_V2, OWNER, [200n * UNIT]);
    state.encryption.topUp = { handle: enc.encryptedValues[0], valueUsdc: "200", inputProofBytes: proofBytes(enc.inputProof) };
    saveState();
    await sendTx("owner", "topUp_200", { address: CAP_V2, abi: capAbi, functionName: "topUp", args: [AGENT, enc.encryptedValues[0], enc.inputProof] }, { extra: { encryptedInputHandle: enc.encryptedValues[0], inputProofBytes: proofBytes(enc.inputProof) } });
  } else console.log(`= topUp_200: already done (${state.steps.topUp_200.hash})`);

  await sendTx("owner", "setVendorAllowed_vendorA_true", { address: CAP_V2, abi: capAbi, functionName: "setVendorAllowed", args: [AGENT, state.vendors.vendorA, true] });
  await sendTx("owner", "setEnforceAllowlist_true", { address: CAP_V2, abi: capAbi, functionName: "setEnforceAllowlist", args: [AGENT, true] });
}

async function phasePays() {
  console.log("== pays: blocked vendorB 10 (revert) -> approved 200 -> approved 250 -> clamped 100 ==");
  const agentSdk = zamaSdkFor(agentAccount, agentWallet);
  if (!state.encryption) state.encryption = {};

  // 1) non-allowlisted vendor -> real reverted tx (VendorNotAllowed)
  if (!state.steps.pay_vendorB_10_blocked_revert) {
    const enc = await encrypt64(agentSdk, CAP_V2, AGENT, [10n * UNIT]);
    state.encryption.pay_vendorB_10_blocked_revert = { handle: enc.encryptedValues[0], vendor: state.vendors.vendorB, amountUsdc: "10", inputProofBytes: proofBytes(enc.inputProof) };
    saveState();
    console.log(`pay_vendorB_10_blocked: handle ${enc.encryptedValues[0]} proofBytes ${proofBytes(enc.inputProof)}`);
    await sendExpectedRevertTx("agent", "pay_vendorB_10_blocked_revert", {
      address: CAP_V2, abi: capAbi, functionName: "pay", args: [state.vendors.vendorB, enc.encryptedValues[0], enc.inputProof],
      extra: { encryptedInputHandle: enc.encryptedValues[0], inputProofBytes: proofBytes(enc.inputProof), vendor: state.vendors.vendorB, amountUsdc: "10", note: "allowlist policy rejection (plaintext), NOT the encrypted overspend clamp" },
    });
  } else console.log(`= pay_vendorB_10_blocked_revert: already done (${state.steps.pay_vendorB_10_blocked_revert.hash})`);

  const payments = [
    ["pay_vendorA_200_approved", state.vendors.vendorA, 200n * UNIT, "200"],
    ["pay_vendorA_250_approved", state.vendors.vendorA, 250n * UNIT, "250"],
    ["pay_vendorA_100_clamped", state.vendors.vendorA, 100n * UNIT, "100"],
  ];
  for (const [label, vendor, amount, usdc] of payments) {
    if (state.steps[label]) { console.log(`= ${label}: already done (${state.steps[label].hash})`); continue; }
    const enc = await encrypt64(agentSdk, CAP_V2, AGENT, [amount]);
    console.log(`${label}: encrypted handle ${enc.encryptedValues[0]} proofBytes ${proofBytes(enc.inputProof)} amount ${usdc} USDC vendor ${vendor}`);
    state.encryption[label] = { handle: enc.encryptedValues[0], vendor, amount: amount.toString(), amountUsdc: usdc, inputProofBytes: proofBytes(enc.inputProof) };
    saveState();
    await sendTx("agent", label, { address: CAP_V2, abi: capAbi, functionName: "pay", args: [vendor, enc.encryptedValues[0], enc.inputProof] }, { extra: { encryptedInputHandle: enc.encryptedValues[0], inputProofBytes: proofBytes(enc.inputProof), vendor, amountUsdc: usdc } });
  }
}

async function phaseWithdraw() {
  console.log("== withdraw: capture remaining(50) -> withdrawRemaining -> pre-audit publicDecrypt(fail) -> publishAudit -> pay-after-withdraw(sim revert) ==");
  const remainingBefore = await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "remainingOf", args: [AGENT] });
  state.handles = state.handles || {};
  state.handles.remainingBeforeWithdraw = remainingBefore;
  saveState();
  console.log("remaining handle before withdraw:", remainingBefore);

  await sendTx("owner", "withdrawRemaining", { address: CAP_V2, abi: capAbi, functionName: "withdrawRemaining", args: [AGENT] });

  const zeroRemaining = await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "remainingOf", args: [AGENT] });
  state.handles.remainingAfterWithdraw = zeroRemaining;
  saveState();
  console.log("remaining handle after withdraw:", zeroRemaining);

  // public decrypt BEFORE publishAudit must fail (the zero handle is private)
  const strangerAccount = privateKeyToAccount(generatePrivateKey());
  const strangerWallet = createWalletClient({ account: strangerAccount, chain, transport: http(RPC_URL) });
  const strangerSdk = zamaSdkFor(strangerAccount, strangerWallet);
  state.strangerAddress = strangerAccount.address;
  try {
    const pub = await strangerSdk.decryption.decryptPublicValues([zeroRemaining]);
    state.preAuditPublicDecrypt = { expected: "error", got: String(clearOf(pub.clearValues, zeroRemaining)) };
    console.log("UNEXPECTED: pre-audit publicDecrypt succeeded");
  } catch (e) {
    state.preAuditPublicDecrypt = { expected: "error", handle: zeroRemaining, error: e.name || "Error", message: e.shortMessage || e.message };
    console.log("pre-audit publicDecrypt -> denied as expected:", e.name);
  }
  saveState();

  await sendTx("owner", "publishAudit", { address: CAP_V2, abi: capAbi, functionName: "publishAudit", args: [AGENT] });

  // pay after withdraw: eth_call simulation -> expected revert AgentNotActive(agent)
  const agentSdk = zamaSdkFor(agentAccount, agentWallet);
  const enc = await encrypt64(agentSdk, CAP_V2, AGENT, [1n * UNIT]);
  try {
    await publicClient.simulateContract({ account: AGENT, address: CAP_V2, abi: capAbi, functionName: "pay", args: [state.vendors.vendorA, enc.encryptedValues[0], enc.inputProof] });
    state.postWithdrawPaySimulation = { expected: "revert", got: "success" };
  } catch (e) {
    const d = decodeRevert(e);
    state.postWithdrawPaySimulation = { expected: "revert", method: "eth_call simulateContract", handle: enc.encryptedValues[0], ...d };
    console.log("pay after withdraw -> reverted as expected:", JSON.stringify(d));
  }
  saveState();
}

async function phaseVerify() {
  console.log("== verify: reads, handles, raw logs, decrypts, ACL ==");
  const handles = {
    budget: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "budgetOf", args: [AGENT] }),
    spent: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "spentOf", args: [AGENT] }),
    remaining: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "remainingOf", args: [AGENT] }),
    remainingBeforeWithdraw: state.handles.remainingBeforeWithdraw,
    lastOk: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "lastOkOf", args: [AGENT] }),
    paymentOk1: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "paymentOkOf", args: [1n] }),
    paymentOk2: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "paymentOkOf", args: [2n] }),
    paymentOk3: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "paymentOkOf", args: [3n] }),
    cUsdcOwnerBalance: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "confidentialBalanceOf", args: [OWNER] }),
    cUsdcVendorABalance: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "confidentialBalanceOf", args: [state.vendors.vendorA] }),
    cUsdcVendorBBalance: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "confidentialBalanceOf", args: [state.vendors.vendorB] }),
  };
  const reads = {
    owner: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "owner" }),
    token: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "token" }),
    paymentCount: (await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "paymentCount" })).toString(),
    isFunded: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "isFunded", args: [AGENT] }),
    isActive: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "isActive", args: [AGENT] }),
    statusOf: Number(await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "statusOf", args: [AGENT] })),
    epochOf: (await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "epochOf", args: [AGENT] })).toString(),
    isAudited: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "isAudited", args: [AGENT] }),
    isVendorAllowed_vendorA: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "isVendorAllowed", args: [AGENT, state.vendors.vendorA] }),
    isVendorAllowed_vendorB: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "isVendorAllowed", args: [AGENT, state.vendors.vendorB] }),
    isAllowlistEnforced: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "isAllowlistEnforced", args: [AGENT] }),
    lastPaymentIdOf: (await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "lastPaymentIdOf", args: [AGENT] })).toString(),
    isOperatorOwnerV2: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "isOperator", args: [OWNER, CAP_V2] }),
    isOperatorOwnerV1: await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "isOperator", args: [OWNER, CAP_V1] }),
    ownerTbnb: formatEther(await publicClient.getBalance({ address: OWNER })),
    agentTbnb: formatEther(await publicClient.getBalance({ address: AGENT })),
  };

  const paymentMeta = {};
  for (const id of [1n, 2n, 3n]) {
    paymentMeta[id.toString()] = {
      agent: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "paymentAgentOf", args: [id] }),
      vendor: await publicClient.readContract({ address: CAP_V2, abi: capAbi, functionName: "paymentVendorOf", args: [id] }),
      okHandle: handles[`paymentOk${id}`],
    };
  }

  // Raw logs + decoded events for every v2 step
  const events = {};
  const stepLabels = [
    "cusdc_setOperator_v2_1d", "setBudget_300", "topUp_200", "setVendorAllowed_vendorA_true",
    "setEnforceAllowlist_true", "pay_vendorB_10_blocked_revert",
    "pay_vendorA_200_approved", "pay_vendorA_250_approved", "pay_vendorA_100_clamped",
    "withdrawRemaining", "publishAudit", "cusdc_setOperator_v2_revoke", "cusdc_setOperator_v1_revoke",
  ];
  for (const label of stepLabels) {
    const rec = state.steps[label];
    if (!rec) continue;
    const receipt = await publicClient.getTransactionReceipt({ hash: rec.hash });
    const parsedCap = parseEventLogs({ abi: capAbi, logs: receipt.logs });
    const parsedCusdc = parseEventLogs({ abi: cusdcAbi, logs: receipt.logs });
    events[label] = {
      tx: rec.hash,
      status: rec.status,
      block: receipt.blockNumber.toString(),
      logs: receipt.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })),
      decoded: [...parsedCap, ...parsedCusdc].map((p) => ({ eventName: p.eventName, args: p.args })),
    };
  }

  const out = { reads, handles, paymentMeta, events };
  state.verify = out;
  saveState();

  // --- decrypts ---
  const ownerSdk = zamaSdkFor(ownerAccount, ownerWallet);
  const ownerAll = await decryptWith(ownerSdk, CAP_V2, [
    handles.budget, handles.spent, handles.remaining, handles.remainingBeforeWithdraw,
    handles.lastOk, handles.paymentOk1, handles.paymentOk2, handles.paymentOk3,
  ], "owner");
  const ownerCusdc = await decryptWith(ownerSdk, CUSDC, [handles.cUsdcOwnerBalance], "owner-cusdc-after");
  const ownerDecrypt = {
    budget: toBig(clearOf(ownerAll, handles.budget)).toString(),
    spent: toBig(clearOf(ownerAll, handles.spent)).toString(),
    remainingAfterWithdraw: toBig(clearOf(ownerAll, handles.remaining)).toString(),
    remainingBeforeWithdraw: toBig(clearOf(ownerAll, handles.remainingBeforeWithdraw)).toString(),
    lastOk: toBool(clearOf(ownerAll, handles.lastOk)),
    paymentOk1: toBool(clearOf(ownerAll, handles.paymentOk1)),
    paymentOk2: toBool(clearOf(ownerAll, handles.paymentOk2)),
    paymentOk3: toBool(clearOf(ownerAll, handles.paymentOk3)),
    ownerCusdcBalanceAfter: toBig(clearOf(ownerCusdc, handles.cUsdcOwnerBalance)).toString(),
    ownerCusdcBalanceBefore: state.ownerCusdcBefore,
    vendorABalanceNote: "vendorA is a fresh recipient address whose key was discarded: its cUSDCMock balance handle is ACL-granted to vendorA only (ERC-7984 recipient right), so nobody here can decrypt it — recorded as a handle only.",
  };
  console.log("owner decrypt:", JSON.stringify(ownerDecrypt));
  state.decrypts = { owner: ownerDecrypt };
  saveState();

  const agentSdk = zamaSdkFor(agentAccount, agentWallet);
  const agentOk = await decryptWith(agentSdk, CAP_V2, [handles.paymentOk1, handles.paymentOk2, handles.paymentOk3, handles.lastOk], "agent-ok");
  const agentDecrypt = {
    paymentOk1: toBool(clearOf(agentOk, handles.paymentOk1)),
    paymentOk2: toBool(clearOf(agentOk, handles.paymentOk2)),
    paymentOk3: toBool(clearOf(agentOk, handles.paymentOk3)),
    lastOk: toBool(clearOf(agentOk, handles.lastOk)),
  };
  console.log("agent decrypt:", JSON.stringify(agentDecrypt));
  state.decrypts.agent = agentDecrypt;

  for (const [key, handle] of [["agentDeniedRemaining", handles.remaining], ["agentDeniedBudget", handles.budget], ["agentDeniedSpent", handles.spent]]) {
    try {
      const bad = await decryptWith(agentSdk, CAP_V2, [handle], key);
      state.decrypts[key] = { expected: "error", got: String(clearOf(bad, handle)) };
      console.log(`UNEXPECTED: agent decrypted ${key}`);
    } catch (e) {
      state.decrypts[key] = { expected: "error", handle, error: e.name || "Error", message: e.shortMessage || e.message };
    }
  }

  // stranger (fresh random key held only in memory) must be denied on remaining
  const strangerAccount = privateKeyToAccount(generatePrivateKey());
  const strangerWallet = createWalletClient({ account: strangerAccount, chain, transport: http(RPC_URL) });
  const strangerSdk = zamaSdkFor(strangerAccount, strangerWallet);
  state.decrypts.strangerAddress = strangerAccount.address;
  try {
    const bad = await decryptWith(strangerSdk, CAP_V2, [handles.remainingBeforeWithdraw], "stranger-denied");
    state.decrypts.strangerDeniedRemainingBefore = { expected: "error", got: String(clearOf(bad, handles.remainingBeforeWithdraw)) };
    console.log("UNEXPECTED: stranger decrypted remainingBeforeWithdraw");
  } catch (e) {
    state.decrypts.strangerDeniedRemainingBefore = { expected: "error", error: e.name || "Error", message: e.shortMessage || e.message };
    console.log("stranger decrypt remainingBeforeWithdraw -> denied as expected:", e.name);
  }

  // after publishAudit: the CURRENT (post-withdraw zero) remaining handle is publicly decryptable
  const pubAudit = await retry(() => strangerSdk.decryption.decryptPublicValues([handles.remaining]), "publicDecrypt", 6);
  const auditClear = clearOf(pubAudit.clearValues, handles.remaining);
  state.auditPublic = {
    handle: handles.remaining,
    publicDecryptValue: toBig(auditClear).toString(),
    publicDecryptValueUsdc: (Number(toBig(auditClear)) / 1e6).toString(),
    decryptionProof: pubAudit.decryptionProof,
    abiEncodedClearValues: pubAudit.abiEncodedClearValues,
    publicDecryptBy: "fresh random address (anyone)",
  };
  console.log("publicDecrypt remaining after publishAudit:", state.auditPublic.publicDecryptValue, "=", state.auditPublic.publicDecryptValueUsdc, "USDC");

  // public decrypt of the pre-withdraw remaining handle must still fail (only the post-withdraw
  // zero handle was made publicly decryptable by publishAudit)
  try {
    const pub = await strangerSdk.decryption.decryptPublicValues([handles.remainingBeforeWithdraw]);
    state.decrypts.preWithdrawRemainingPublicDecrypt = { expected: "error", got: String(clearOf(pub.clearValues, handles.remainingBeforeWithdraw)) };
    console.log("UNEXPECTED: publicDecrypt of remainingBeforeWithdraw succeeded");
  } catch (e) {
    state.decrypts.preWithdrawRemainingPublicDecrypt = { expected: "error", error: e.name || "Error", message: e.shortMessage || e.message };
    console.log("publicDecrypt remainingBeforeWithdraw -> denied as expected:", e.name);
  }
  saveState();
}

async function phaseRevoke() {
  console.log("== revoke: setOperator(AgentCapV2, 0) + setOperator(AgentCap v1, 0) ==");
  await sendTx("owner", "cusdc_setOperator_v2_revoke", { address: CUSDC, abi: cusdcAbi, functionName: "setOperator", args: [CAP_V2, 0] });
  await sendTx("owner", "cusdc_setOperator_v1_revoke", { address: CUSDC, abi: cusdcAbi, functionName: "setOperator", args: [CAP_V1, 0] });
  const isV2 = await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "isOperator", args: [OWNER, CAP_V2] });
  const isV1 = await publicClient.readContract({ address: CUSDC, abi: cusdcAbi, functionName: "isOperator", args: [OWNER, CAP_V1] });
  state.revokeCheck = {
    isOperator_owner_AgentCapV2_before: state.verify?.reads?.isOperatorOwnerV2 ?? null,
    isOperator_owner_AgentCapV1_before: state.verify?.reads?.isOperatorOwnerV1 ?? null,
    isOperator_owner_AgentCapV2_after: isV2,
    isOperator_owner_AgentCapV1_after: isV1,
    scopeNote: "Token-layer operator approval (cUSDCMock.setOperator) — the right of the named contract to pull the owner's cUSDCMock via confidentialTransferFrom (setBudget/topUp). It is NOT decryption rights: FHEVM ACL grants cannot be revoked (no FHE.revoke), so the owner's decrypt rights on budget/spent/remaining/ok handles and the published remaining snapshot remain, as designed. Already-locked budgets still settle through pay/withdrawRemaining because the contract moves its own balance with confidentialTransfer (no operator needed).",
    verifiedAt: new Date().toISOString(),
  };
  saveState();
  console.log("isOperator(owner, V2) =", isV2, "| isOperator(owner, v1) =", isV1);
}

async function phaseCompare() {
  console.log("== gas / HCU comparison ==");
  const g = (label) => (state.steps[label] ? Number(state.steps[label].gasUsed) : null);
  const payApproved1 = g("pay_vendorA_200_approved");
  const payApproved2 = g("pay_vendorA_250_approved");
  const payClamped = g("pay_vendorA_100_clamped");
  let v1 = null;
  const v1Path = join(EVIDENCE_DIR, "live-e2e-bsc-testnet.json");
  if (existsSync(v1Path)) {
    const d = JSON.parse(readFileSync(v1Path, "utf8"));
    v1 = {
      payApproved200: Number(d.steps.pay_vendorA_200.gasUsed),
      payApproved250: Number(d.steps.pay_vendorB_250.gasUsed),
      payClamped100: Number(d.steps.pay_vendorC_100_clamped.gasUsed),
      setBudget: Number(d.steps.setBudget_500.gasUsed),
      publishAudit: Number(d.steps.publishAudit.gasUsed),
    };
  }
  const paySteps = ["pay_vendorA_200_approved", "pay_vendorA_250_approved", "pay_vendorA_100_clamped"].map((l) => ({
    label: l,
    gasUsed: g(l),
    calldataLength: state.steps[l]?.calldataLength ?? null,
    inputProofBytes: state.steps[l]?.inputProofBytes ?? null,
    blockNumber: state.steps[l]?.blockNumber ?? null,
    blockTimestamp: state.steps[l]?.blockTimestamp ?? null,
  }));
  state.gasComparison = {
    v2Pay: {
      approved200: payApproved1,
      approved250: payApproved2,
      clamped100: payClamped,
      approvedVsClampedDelta_firstApproved: payClamped !== null && payApproved1 !== null ? payClamped - payApproved1 : null,
      approvedVsClampedDelta_secondApproved: payClamped !== null && payApproved2 !== null ? payClamped - payApproved2 : null,
      steps: paySteps,
    },
    v1PayReference: v1,
    hcuNote: "HCU (homomorphic compute units) are metered by the FHEVM host (coprocessor) and are not exposed in BSC transaction receipts or block data; the observable on-chain proxy is gasUsed. Static FHE op profile per function: pay = 5 FHE ops (FHE.sub, FHE.le, FHE.select, FHE.add, FHE.sub) + 1 fromExternal + ACL grants (allowThis x3, allow x5, allowTransient x1); setBudget/topUp = 1 fromExternal + 1 pull + (topUp: 2 FHE.add) + ACL; withdrawRemaining = 1 transfer + 2 ACL; publishAudit = 1 makePubliclyDecryptable. The arithmetic op sequence is IDENTICAL for an approved and a clamped pay() call — no branch is taken on the encrypted comparison result.",
  };
  saveState();
  console.log(JSON.stringify(state.gasComparison, null, 2));
}

async function phaseEvidence() {
  await phaseCompare();
  // Events for steps executed after phaseVerify (the revoke txs): fetch them live here.
  state.verify.events = state.verify.events || {};
  for (const [label, rec] of Object.entries(state.steps)) {
    if (state.verify.events[label]) continue;
    const receipt = await publicClient.getTransactionReceipt({ hash: rec.hash });
    const parsedCap = parseEventLogs({ abi: capAbi, logs: receipt.logs });
    const parsedCusdc = parseEventLogs({ abi: cusdcAbi, logs: receipt.logs });
    state.verify.events[label] = {
      tx: rec.hash,
      status: rec.status,
      block: receipt.blockNumber.toString(),
      logs: receipt.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })),
      decoded: [...parsedCap, ...parsedCusdc].map((p) => ({ eventName: p.eventName, args: p.args })),
    };
  }
  const stepList = Object.values(state.steps);
  const out = {
    project: "AgentCapV2 — BSC testnet live E2E rehearsal (hardened v2)",
    summary: {
      transactionsTotal: stepList.length,
      transactionsSucceeded: stepList.filter((x) => x.status === "success").length,
      transactionsReverted: stepList.filter((x) => x.status !== "success").length,
      totalGasUsed: stepList.reduce((a, x) => a + Number(x.gasUsed), 0).toString(),
      totalFeeTbnb: (stepList.reduce((a, x) => a + Number(x.gasUsed) * 1e-10, 0)).toFixed(9),
      contractDeployTx: "0x4d11c2ea489d536f3a194b9e5a0a3106a1a4a7ac80e1d24c522fea7d4b19021e",
    },
    chainId: 97,
    network: "BSC testnet",
    rpc: RPC_URL,
    explorer: EXPLORER,
    runAt: new Date().toISOString(),
    contracts: {
      AgentCapV2: CAP_V2,
      AgentCapV1_untouched: CAP_V1,
      cUSDCMock: CUSDC,
      USDCMock: USDC,
    },
    participants: { owner: OWNER, agent: AGENT, ...state.vendors },
    tokenBaseUnit: "6 decimals (1 USDC = 1,000,000 base units)",
    plannedFlowUsdc: {
      setBudget: 300,
      topUp: 200,
      allowlist: { enforced: true, allowed: ["vendorA"], blocked: ["vendorB"] },
      pays: [
        { vendor: "vendorB", amount: 10, expected: "REVERT VendorNotAllowed (policy)" },
        { vendor: "vendorA", amount: 200, expected: "approved" },
        { vendor: "vendorA", amount: 250, expected: "approved" },
        { vendor: "vendorA", amount: 100, expected: "clamped to 0 (remaining 50)" },
      ],
      withdrawRemaining: 50,
      publishAudit: "after withdraw -> public remaining = 0",
      revoke: "setOperator(AgentCapV2, 0) (+ setOperator(v1, 0) hygiene)",
    },
    setOperatorUntil: state.setOperatorUntil,
    ownerCusdcBefore: state.ownerCusdcBefore,
    encryption: state.encryption,
    steps: state.steps,
    reads: state.verify.reads,
    handles: state.handles,
    paymentMeta: state.verify.paymentMeta,
    events: state.verify.events,
    decrypts: state.decrypts,
    audit: {
      tx: state.steps.publishAudit,
      isAudited: state.verify.reads.isAudited,
      remainingHandle: state.handles.remainingAfterWithdraw,
      publicDecryptValue: state.auditPublic?.publicDecryptValue,
      publicDecryptValueUsdc: state.auditPublic?.publicDecryptValueUsdc,
      decryptionProof: state.auditPublic?.decryptionProof,
      abiEncodedClearValues: state.auditPublic?.abiEncodedClearValues,
      publicDecryptBy: state.auditPublic?.publicDecryptBy,
    },
    preAuditPublicDecrypt: state.preAuditPublicDecrypt,
    postWithdrawPaySimulation: state.postWithdrawPaySimulation,
    revokeCheck: state.revokeCheck,
    gasComparison: state.gasComparison,
  };
  // reads.isOperator* were captured before the revoke txs; present the post-revoke values in
  // `reads` and keep the pre-revoke values in revokeCheck.
  if (state.revokeCheck) {
    out.readsBeforeRevoke = { isOperatorOwnerV2: out.reads.isOperatorOwnerV2, isOperatorOwnerV1: out.reads.isOperatorOwnerV1 };
    out.reads.isOperatorOwnerV2 = state.revokeCheck.isOperator_owner_AgentCapV2_after;
    out.reads.isOperatorOwnerV1 = state.revokeCheck.isOperator_owner_AgentCapV1_after;
  }
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const path = join(EVIDENCE_DIR, "live-e2e-v2-bsc-testnet.json");
  writeFileSync(path, JSON.stringify(out, bigintReplacer, 2) + "\n");
  console.log("evidence written:", path);
}

const phase = process.argv[2] || "all";
if (phase === "setup") await phaseSetup();
else if (phase === "pays") await phasePays();
else if (phase === "withdraw") await phaseWithdraw();
else if (phase === "verify") await phaseVerify();
else if (phase === "revoke") await phaseRevoke();
else if (phase === "compare") await phaseCompare();
else if (phase === "evidence") await phaseEvidence();
else if (phase === "all") {
  await phaseSetup();
  await phasePays();
  await phaseWithdraw();
  await phaseVerify();
  await phaseRevoke();
  await phaseEvidence();
}
else throw new Error("unknown phase " + phase);
console.log("DONE", phase);
process.exit(0);
