/*
 * AgentCap v2 MCP — opt-in LIVE signing on BSC testnet (chain 97 ONLY)
 * -------------------------------------------------------------------
 * This module is loaded lazily by server.mjs ONLY when BOTH are set:
 *     AGENTCAP_LIVE_TESTNET=1   and   AGENTCAP_BSC_TESTNET_AGENT_PK=<agent key>
 * Without them the MCP server stays read-only (mode=live → LiveSigningDisabled) and never imports this file,
 * so replay / dry-run keep working with zero dependencies installed.
 *
 * What it does for one agentcap_pay(mode="live") call:
 *   1. derives the agent account from AGENTCAP_BSC_TESTNET_AGENT_PK and REFUSES unless it equals the
 *      rehearsal agent 0x39918bd14eCCC13ABcfEbbfc43BC67F2b2fd5c6c (no arbitrary key can drive it);
 *   2. reads eth_chainId from the RPC and REFUSES unless it is exactly 97 (mainnet / other chains refused);
 *   3. encrypts the amount as euint64 + inputProof through @zama-fhe/sdk 3.9.2 (Zama FHEVM relayer);
 *   4. sends AgentCapV2.pay(vendor, encAmount, inputProof) from the agent wallet (legacy 0.1 gwei,
 *      constant gasLimit 1,600,000 — the same shape as the epoch-2 gas sample);
 *   5. decrypts ONLY the payment's own ok flag (paymentOkOf(paymentId)) off-chain with the agent's
 *      user-decrypt right (EIP-712, no tx) → { ok, clamped }.
 *
 * Privacy: this module never calls budgetOf / spentOf / remainingOf and never returns a balance, a
 * balance handle or the encrypted input handle. The MCP response carries only public receipt fields.
 */
import { createPublicClient, createWalletClient, defineChain, http, parseEventLogs } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import { ZamaSDK } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/viem";
import { node as nodeTransport } from "@zama-fhe/sdk/node";
import { bscTestnet } from "@zama-fhe/sdk/chains";

const CHAIN_ID = 97;
const RPC = "https://bsc-testnet-dataseed.bnbchain.org";
const V2 = "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13";
const AGENT = "0x39918bd14eCCC13ABcfEbbfc43BC67F2b2fd5c6c";
const EXPLORER = "https://testnet.bscscan.com";
const GAS_LIMIT = 1_600_000n;
const GAS_PRICE = 100_000_000n; // 0.1 gwei legacy — BSC testnet rejects 1-wei EIP-1559 tips
const TOPIC_PAYMENT_ATTEMPT = "0x6f8fb211762f2d80be24f3ffcfe9e8e068ac13ad36c1d99a872fdce08cb72f18";

const payAbi = [
  { type: "function", name: "pay", stateMutability: "nonpayable", inputs: [{ name: "vendor", type: "address" }, { name: "encAmount", type: "bytes32" }, { name: "inputProof", type: "bytes" }], outputs: [{ name: "paymentId", type: "uint256" }] },
  { type: "function", name: "paymentOkOf", stateMutability: "view", inputs: [{ name: "paymentId", type: "uint256" }], outputs: [{ type: "bytes32" }] },
  { type: "event", name: "PaymentAttempt", inputs: [{ name: "paymentId", type: "uint256", indexed: true }, { name: "agent", type: "address", indexed: true }, { name: "vendor", type: "address", indexed: true }] },
];

// Sandbox has a 2 GB RLIMIT_DATA: multi-threaded TFHE workers fail to reserve CodeRange; single-thread works.
setFhevmRuntimeConfig({ singleThread: true, numberOfThreads: 0, wasmAssetLoadMode: "auto" });

const chain = defineChain({
  id: CHAIN_ID,
  name: "BNB Smart Chain Testnet",
  nativeCurrency: { name: "Test BNB", symbol: "tBNB", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
  testnet: true,
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function retry(fn, label, attempts = 4, pause = 3000) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try { return await fn(); } catch (e) {
      lastErr = e;
      if (i < attempts) await sleep(pause * i);
    }
  }
  throw new Error(`${label} failed: ${lastErr && (lastErr.shortMessage || lastErr.message) || lastErr}`);
}
const clearOf = (map, handle) => {
  if (handle in map) return map[handle];
  const lower = handle.toLowerCase();
  for (const k of Object.keys(map)) if (k.toLowerCase() === lower) return map[k];
  return undefined;
};
const toBool = (v) => (typeof v === "boolean" ? v : typeof v === "bigint" ? v !== 0n : v === true || v === "true" || v === 1);

let cachedSdk = null;
let cachedAccount = null;
let cachedPublic = null;
let cachedWallet = null;

async function getContext() {
  const account = getAccount();
  if (!cachedPublic) {
    cachedPublic = createPublicClient({ chain, transport: http(RPC) });
    // HARD chain pin: the RPC must report chain id 97 before anything is encrypted or signed.
    const rpcChainId = await retry(() => cachedPublic.getChainId(), "eth_chainId", 3, 1500);
    if (rpcChainId !== CHAIN_ID) throw Object.assign(new Error(`RPC reports chain id ${rpcChainId}; live signing is pinned to BSC testnet chain 97 — refused, nothing signed.`), { code: "ChainMismatch" });
    cachedWallet = createWalletClient({ account, chain, transport: http(RPC) });
    const fheChain = { ...bscTestnet, network: RPC };
    const config = createConfig({ chains: [fheChain], publicClient: cachedPublic, walletClient: cachedWallet, relayers: { [fheChain.id]: nodeTransport() } });
    cachedSdk = new ZamaSDK(config);
  }
  return { account, publicClient: cachedPublic, walletClient: cachedWallet, sdk: cachedSdk };
}

function getAccount() {
  if (cachedAccount) return cachedAccount;
  const pk = process.env.AGENTCAP_BSC_TESTNET_AGENT_PK;
  if (!pk) throw Object.assign(new Error("AGENTCAP_BSC_TESTNET_AGENT_PK is not set"), { code: "LiveKeyMissing" });
  const norm = pk.startsWith("0x") ? pk : `0x${pk}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(norm)) throw Object.assign(new Error("AGENTCAP_BSC_TESTNET_AGENT_PK is not a 32-byte hex key"), { code: "LiveKeyMalformed" });
  const account = privateKeyToAccount(norm);
  if (account.address.toLowerCase() !== AGENT.toLowerCase()) {
    throw Object.assign(new Error("the key does not derive the rehearsal agent " + AGENT + " — refusing to sign"), { code: "AgentKeyMismatch" });
  }
  cachedAccount = account;
  return account;
}

export async function livePay({ vendor, amountUsdc, units }) {
  // Defense in depth: server.mjs already checked the env gate, re-check here.
  if (process.env.AGENTCAP_LIVE_TESTNET !== "1") {
    return { ok: false, error: "LiveSigningDisabled", message: "AGENTCAP_LIVE_TESTNET=1 is required for live signing." };
  }
  if (chain.id !== CHAIN_ID || CHAIN_ID !== 97) return { ok: false, error: "ChainMismatch", message: "live signing is pinned to BSC testnet chain 97" };

  let account;
  try { account = getAccount(); } catch (e) { return { ok: false, error: e.code || "LiveKeyError", message: e.message }; }

  const amountUnits = typeof units === "bigint" ? units : BigInt(Math.round(Number(amountUsdc) * 1e6));
  if (amountUnits <= 0n || amountUnits > 1_000_000_000_000n) return { ok: false, error: "InvalidAmount", message: "amountUsdc must be > 0 and within a sane euint64 range" };

  let ctx;
  try { ctx = await getContext(); } catch (e) { return { ok: false, error: e.code || "ChainCheckFailed", message: e.message }; }
  const { publicClient, walletClient, sdk } = ctx;

  // 1) real FHE encryption of the amount (euint64) + inputProof bound to (AgentCapV2, agent)
  const enc = await retry(() => sdk.encrypt({
    values: [{ value: amountUnits, type: "euint64" }],
    contractAddress: V2,
    userAddress: account.address,
  }), "fhe encrypt", 3, 4000);
  const encHandle = enc.encryptedValues[0];
  const inputProof = enc.inputProof;

  // 2) real signed pay() tx from the agent wallet — constant gasLimit + legacy gasPrice like the gas sample
  const balance = await retry(() => publicClient.getBalance({ address: account.address }), "balance", 3, 1500);
  if (GAS_LIMIT * GAS_PRICE > balance) {
    return { ok: false, error: "InsufficientGas", message: "agent tBNB balance is below the max fee of one pay() transaction — nothing signed." };
  }
  const hash = await retry(() => walletClient.writeContract({
    address: V2, abi: payAbi, functionName: "pay", args: [vendor, encHandle, inputProof],
    gas: GAS_LIMIT, gasPrice: GAS_PRICE, type: "legacy", chain,
  }), "pay writeContract", 3, 2500);

  const receipt = await retry(() => publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 }), "pay receipt", 3, 3000);
  const tx = await retry(() => publicClient.getTransaction({ hash }), "getTransaction", 3, 1500);
  const block = await retry(() => publicClient.getBlock({ blockNumber: receipt.blockNumber }), "getBlock", 3, 1500);

  const base = {
    mode: "live",
    network: "BSC testnet",
    chainId: CHAIN_ID,
    vendor,
    amountUsdc,
    txHash: hash,
    explorer: `${EXPLORER}/tx/${hash}`,
    blockNumber: Number(receipt.blockNumber),
    blockTimestampIso: new Date(Number(block.timestamp) * 1000).toISOString(),
    gasUsed: Number(receipt.gasUsed),
    gasLimit: Number(GAS_LIMIT),
    from: tx.from,
    status: receipt.status === "success" ? "success" : "reverted",
  };

  if (receipt.status !== "success") {
    return { ok: false, clamped: false, error: "TxReverted", ...base };
  }

  // 3) paymentId from the uniform PaymentAttempt event (public log)
  const parsed = parseEventLogs({ abi: payAbi, logs: receipt.logs || [], eventName: "PaymentAttempt" }).filter((l) => l.address.toLowerCase() === V2.toLowerCase());
  const paymentId = parsed.length ? Number(parsed[0].args.paymentId) : null;
  const logsCount = (receipt.logs || []).length;

  let okFlag = null;
  if (paymentId !== null) {
    try {
      const okHandle = await publicClient.readContract({ address: V2, abi: payAbi, functionName: "paymentOkOf", args: [BigInt(paymentId)] });
      const clear = await retry(() => sdk.decryption.decryptValues([{ encryptedValue: okHandle, contractAddress: V2 }]), "agent ok user-decrypt", 5, 4000);
      okFlag = toBool(clearOf(clear, okHandle));
    } catch (e) {
      okFlag = null; // tx is mined; the ok flag could not be user-decrypted right now
    }
  }

  const out = {
    ...base,
    paymentId,
    logsCount,
    ok: okFlag === null ? null : okFlag,
    clamped: okFlag === null ? null : !okFlag,
    okFlag: {
      decryptedValue: okFlag,
      process: "off-chain FHEVM user-decrypt (Zama relayer, EIP-712) of paymentOkOf(paymentId) by the agent",
      entitled: ["agent", "owner"],
    },
    privacy: "public receipt fields + own ok flag only — no budget/spent/remaining and no encrypted handle returned",
  };
  if (okFlag === null) out.note = "tx mined and status=success, but the ok flag could not be decrypted in this call — re-read with agentcap_receipt later";
  else out.note = okFlag ? "approved: paid = amount on ciphertext" : "clamped: paid = encrypted 0, no revert, same uniform PaymentAttempt event";
  return out;
}

/**
 * Read + decrypt ONLY the own ok flag of a payment id (paymentOkOf(id)) with the agent's user-decrypt right.
 * Used by agentcap_receipt when the live env is armed, so a receipt fetched in a fresh process still carries
 * the agent-entitled ok flag for live payments. Returns true / false, or null if unavailable. Never reads a balance.
 */
export async function liveOkFlag(paymentId) {
  if (process.env.AGENTCAP_LIVE_TESTNET !== "1") return null;
  try {
    const { publicClient, sdk } = await getContext();
    const okHandle = await publicClient.readContract({ address: V2, abi: payAbi, functionName: "paymentOkOf", args: [BigInt(paymentId)] });
    const clear = await retry(() => sdk.decryption.decryptValues([{ encryptedValue: okHandle, contractAddress: V2 }]), "agent ok user-decrypt", 4, 4000);
    return toBool(clearOf(clear, okHandle));
  } catch (e) {
    return null;
  }
}
