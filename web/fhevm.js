/*
 * AgentCap — real Zama FHEVM Relayer SDK wiring (BNB Smart Chain testnet, chain id 97)
 * =====================================================================================
 * STATUS: SEPARATED STUB — NOT USED BY THE LOCAL SIMULATION.
 *
 * The three-panel demo in index.html runs entirely in local simulation mode
 * ("Local Simulation · Testnet Deployment Pending") until AgentCap is deployed to
 * BSC testnet (step D5 of the plan). This file is the drop-in wiring for the real path:
 * the browser encrypts `externalEuint64` inputs with the Zama relayer and user-decrypts
 * `euint64` / `ebool` handles with an EIP-712 signature, exactly as the contract expects.
 *
 * Verified BSC testnet configuration (Zama docs / @zama-fhe/sdk bscTestnet preset, 2026-12-28):
 *   chainId 97 · gatewayChainId 10901 · relayer https://relayer.testnet.zama.org
 *   ACL            0x9Adac873Ae2f737AF011f0778305Cff0B220ac36
 *   KMS verifier   0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB
 *   Input verifier 0xDd378841F0125656b97818d9d371e1027Df4c424
 *   FHEVM executor 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08
 *   Gateway EIP-712 decryption     0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478
 *   Gateway EIP-712 input verify   0x483b9dE06E4E4C7D35CCf5837A1668487406D955
 *   cUSDCMock (ERC-7984)           0xbD875FBC6048461f703691793049Da082CeF9e78
 *   USDCMock (underlying)          0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC
 *   Wrappers registry              0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43
 *
 * To go live after testnet deployment:
 *   1. Deploy AgentCap (script/Deploy.s.sol) and set config.contractAddress below
 *      (or window.AGENTCAP_CONTRACT_ADDRESS before this script loads).
 *   2. Bundle `@zama-fhe/relayer-sdk` (which exposes `createInstance`) and expose it as
 *      `window.FhevmRelayerSdk`; load `ethers` v6 as `window.ethers`.
 *   3. Connect a wallet on chain 97 (0x61) and flip config.realTestnetReady = true.
 * Note: the newer `@zama-fhe/sdk` has a ready-made `bscTestnet` chain preset (`@zama-fhe/sdk/chains`)
 *       if you migrate from the legacy `@zama-fhe/relayer-sdk` API used below.
 */
(function (global) {
  "use strict";

  var BSC_TESTNET = Object.freeze({
    chainId: 97,
    chainIdHex: "0x61",
    chainName: "BNB Smart Chain Testnet",
    rpcUrl: "https://bsc-testnet-dataseed.bnbchain.org",
    explorer: "https://testnet.bscscan.com",
    gatewayChainId: 10901,
    relayerUrl: "https://relayer.testnet.zama.org",
    aclContractAddress: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
    kmsContractAddress: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB",
    inputVerifierContractAddress: "0xDd378841F0125656b97818d9d371e1027Df4c424",
    fhevmExecutorAddress: "0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08",
    verifyingContractAddressDecryption: "0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478",
    verifyingContractAddressInputVerification: "0x483b9dE06E4E4C7D35CCf5837A1668487406D955",
    cUSDCMock: "0xbD875FBC6048461f703691793049Da082CeF9e78",
    usdcMock: "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC",
    wrappersRegistry: "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43",
    // Shared Zama testnet gateway + Sepolia key-verification chain (used by the newer SDK preset).
    keyVerificationChainId: 11155111,
  });

  // ABI types for encrypted handles are bytes32 (externalEuint64 / euint64 / ebool all wrap bytes32).
  var AGENTCAP_ABI = [
    "function token() view returns (address)",
    "function owner() view returns (address)",
    "function paymentCount() view returns (uint256)",
    "function isFunded(address agent) view returns (bool)",
    "function isAudited(address agent) view returns (bool)",
    "function budgetOf(address agent) view returns (bytes32)",
    "function spentOf(address agent) view returns (bytes32)",
    "function remainingOf(address agent) view returns (bytes32)",
    "function paymentOkOf(uint256 paymentId) view returns (bytes32)",
    "function paymentAgentOf(uint256 paymentId) view returns (address)",
    "function paymentVendorOf(uint256 paymentId) view returns (address)",
    "function setBudget(address agent, bytes32 encBudget, bytes inputProof)",
    "function pay(address vendor, bytes32 encAmount, bytes inputProof) returns (uint256)",
    "function publishAudit(address agent)",
    "event BudgetSet(address indexed agent, bytes32 budgetHandle)",
    "event PaymentAttempt(uint256 indexed paymentId, address indexed agent, address indexed vendor)",
    "event AuditPublished(address indexed agent, bytes32 remainingHandle)",
  ];

  var config = {
    chain: BSC_TESTNET,
    // Set after `forge script script/Deploy.s.sol --broadcast` (step D5, not done yet).
    contractAddress: global.AGENTCAP_CONTRACT_ADDRESS || null,
    realTestnetReady: false,
  };

  function getStatus() {
    var blockers = [];
    if (!config.contractAddress) blockers.push("AgentCap is not deployed to BSC testnet yet");
    if (!global.FhevmRelayerSdk || typeof global.FhevmRelayerSdk.createInstance !== "function") {
      blockers.push("Relayer SDK bundle (@zama-fhe/relayer-sdk createInstance) is not loaded");
    }
    if (!global.ethers) blockers.push("ethers v6 is not loaded");
    if (!global.ethereum) blockers.push("No EIP-1193 wallet (window.ethereum) found");
    return {
      mode: "local-simulation",
      label: "Local Simulation · Testnet Deployment Pending",
      chainId: BSC_TESTNET.chainId,
      relayerUrl: BSC_TESTNET.relayerUrl,
      cUSDCMock: BSC_TESTNET.cUSDCMock,
      contractAddress: config.contractAddress,
      realTestnetReady: config.realTestnetReady && blockers.length === 0,
      blockers: blockers,
    };
  }

  function describeConfig() {
    var s = getStatus();
    return [
      "AgentCap FHEVM wiring stub (web/fhevm.js)",
      "status: " + s.label,
      "chainId: " + s.chainId + " · gatewayChainId: " + BSC_TESTNET.gatewayChainId,
      "relayer: " + s.relayerUrl,
      "cUSDCMock: " + s.cUSDCMock,
      "USDCMock: " + BSC_TESTNET.usdcMock,
      "wrappers registry: " + BSC_TESTNET.wrappersRegistry,
      "AgentCap contract: " + (s.contractAddress || "— pending deploy"),
      "real testnet ready: " + (s.realTestnetReady ? "yes" : "no"),
      "blockers: " + (s.blockers.length ? s.blockers.join("; ") : "none"),
    ].join("\n");
  }

  // ---------------------------------------------------------------------------
  // Wallet / relayer helpers
  // ---------------------------------------------------------------------------

  function request(method, params) {
    if (!global.ethereum) throw new Error("No EIP-1193 wallet (window.ethereum) found");
    return global.ethereum.request({ method: method, params: params || [] });
  }

  async function ensureBscTestnet() {
    if (!global.ethereum) throw new Error("No EIP-1193 wallet (window.ethereum) found");
    try {
      await request("wallet_switchEthereumChain", [{ chainId: BSC_TESTNET.chainIdHex }]);
    } catch (err) {
      if (err && err.code === 4902) {
        await request("wallet_addEthereumChain", [{
          chainId: BSC_TESTNET.chainIdHex,
          chainName: BSC_TESTNET.chainName,
          nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
          rpcUrls: [BSC_TESTNET.rpcUrl],
          blockExplorerUrls: [BSC_TESTNET.explorer],
        }]);
      } else {
        throw err;
      }
    }
  }

  async function createFhevmInstance() {
    await ensureBscTestnet();
    var sdk = global.FhevmRelayerSdk;
    if (!sdk || typeof sdk.createInstance !== "function") {
      throw new Error(
        "Relayer SDK not loaded: bundle @zama-fhe/relayer-sdk (createInstance) and expose it as window.FhevmRelayerSdk."
      );
    }
    // Legacy @zama-fhe/relayer-sdk FhevmInstanceConfig (see docs/initialization.md).
    return sdk.createInstance({
      aclContractAddress: BSC_TESTNET.aclContractAddress,
      kmsContractAddress: BSC_TESTNET.kmsContractAddress,
      inputVerifierContractAddress: BSC_TESTNET.inputVerifierContractAddress,
      verifyingContractAddressDecryption: BSC_TESTNET.verifyingContractAddressDecryption,
      verifyingContractAddressInputVerification: BSC_TESTNET.verifyingContractAddressInputVerification,
      chainId: BSC_TESTNET.chainId,
      gatewayChainId: BSC_TESTNET.gatewayChainId,
      network: global.ethereum, // EIP-1193 provider
      relayerUrl: BSC_TESTNET.relayerUrl,
    });
  }

  function toBytes32Hex(bytesLike) {
    var hex = Array.prototype.map
      .call(bytesLike, function (b) { return (b & 0xff).toString(16).padStart(2, "0"); })
      .join("");
    return "0x" + hex.padStart(64, "0").slice(-64);
  }

  function toHex(bytesLike) {
    return "0x" + Array.prototype.map
      .call(bytesLike, function (b) { return (b & 0xff).toString(16).padStart(2, "0"); })
      .join("");
  }

  function requireContract() {
    if (!config.contractAddress) {
      throw new Error("AgentCap contract address is not configured (testnet deployment pending).");
    }
    return config.contractAddress;
  }

  function contractAt(address, runner) {
    if (!global.ethers) throw new Error("ethers v6 is not loaded (expose it as window.ethers).");
    return new global.ethers.Contract(address, AGENTCAP_ABI, runner);
  }

  // ---------------------------------------------------------------------------
  // Encrypt an input with the relayer: externalEuint64 handle + ZK input proof
  // ---------------------------------------------------------------------------

  async function encryptUint64(instance, contractAddress, userAddress, amount) {
    var buffer = instance.createEncryptedInput(contractAddress, userAddress);
    buffer.add64(BigInt(amount));
    var ciphertexts = await buffer.encrypt(); // { handles: Uint8Array[], inputProof: Uint8Array }
    return { handle: toBytes32Hex(ciphertexts.handles[0]), inputProof: toHex(ciphertexts.inputProof) };
  }

  // ---------------------------------------------------------------------------
  // Owner flow
  // ---------------------------------------------------------------------------

  /**
   * Owner must first have cUSDCMock balance and have called
   *   cUSDCMock.setOperator(agentCapAddress, until)
   * on the token, then this encrypts the budget and calls setBudget(agent, enc, proof).
   * (Before the first budget, mint USDCMock and wrap it into cUSDCMock via the wrappers registry.)
   */
  async function sendSetBudget(instance, signer, contractAddress, agent, amount) {
    var address = contractAddress || requireContract();
    var user = await signer.getAddress();
    var enc = await encryptUint64(instance, address, user, amount);
    var cap = contractAt(address, signer);
    var tx = await cap.setBudget(agent, enc.handle, enc.inputProof);
    return { hash: tx.hash, tx: tx, handle: enc.handle };
  }

  async function publishAudit(signer, contractAddress, agent) {
    var address = contractAddress || requireContract();
    var cap = contractAt(address, signer);
    var tx = await cap.publishAudit(agent);
    return { hash: tx.hash, tx: tx };
  }

  /**
   * User-decrypt handles the signer is allowed to read (owner: budget/spent/remaining;
   * agent or owner: paymentOkOf). Returns a map handle -> bigint/string.
   */
  async function decryptHandles(instance, signer, contractAddress, handles) {
    var address = contractAddress || requireContract();
    var user = await signer.getAddress();
    var keypair = instance.generateKeypair();
    var handleContractPairs = handles.map(function (h) {
      return { handle: h, contractAddress: address };
    });
    var startTimeStamp = Math.floor(Date.now() / 1000).toString();
    var durationDays = "10";
    var contractAddresses = [address];
    var eip712 = instance.createEIP712(keypair.publicKey, contractAddresses, startTimeStamp, durationDays);
    var signTypedData = signer.signTypedData ? signer.signTypedData.bind(signer) : signer._signTypedData.bind(signer);
    var signature = await signTypedData(
      eip712.domain,
      { UserDecryptRequestVerification: eip712.types.UserDecryptRequestVerification },
      eip712.message
    );
    var result = await instance.userDecrypt(
      handleContractPairs,
      keypair.privateKey,
      keypair.publicKey,
      signature.replace("0x", ""),
      contractAddresses,
      user,
      startTimeStamp,
      durationDays
    );
    var out = {};
    handles.forEach(function (h) { out[h] = result[h]; });
    return out;
  }

  /** Anyone can decrypt a handle that publishAudit made publicly decryptable. */
  async function publicDecrypt(instance, handle) {
    var result = await instance.publicDecrypt([handle]);
    return result[handle];
  }

  // ---------------------------------------------------------------------------
  // Agent flow
  // ---------------------------------------------------------------------------

  async function sendPay(instance, signer, contractAddress, vendor, amount) {
    var address = contractAddress || requireContract();
    var user = await signer.getAddress();
    var enc = await encryptUint64(instance, address, user, amount);
    var cap = contractAt(address, signer);
    var tx = await cap.pay(vendor, enc.handle, enc.inputProof);
    return { hash: tx.hash, tx: tx, handle: enc.handle };
  }

  // ---------------------------------------------------------------------------
  // Reads (views return 32-byte handles only — never plaintext)
  // ---------------------------------------------------------------------------

  async function readEncryptedState(provider, contractAddress, agent) {
    var address = contractAddress || requireContract();
    var cap = contractAt(address, provider);
    var results = await Promise.all([
      cap.isFunded(agent),
      cap.isAudited(agent),
      cap.paymentCount(),
      cap.budgetOf(agent),
      cap.spentOf(agent),
      cap.remainingOf(agent),
    ]);
    return {
      funded: results[0],
      audited: results[1],
      paymentCount: Number(results[2]),
      budgetHandle: results[3],
      spentHandle: results[4],
      remainingHandle: results[5],
    };
  }

  global.AgentCapFhevm = {
    BSC_TESTNET: BSC_TESTNET,
    AGENTCAP_ABI: AGENTCAP_ABI,
    config: config,
    getStatus: getStatus,
    describeConfig: describeConfig,
    ensureBscTestnet: ensureBscTestnet,
    createFhevmInstance: createFhevmInstance,
    encryptUint64: encryptUint64,
    sendSetBudget: sendSetBudget,
    publishAudit: publishAudit,
    decryptHandles: decryptHandles,
    publicDecrypt: publicDecrypt,
    sendPay: sendPay,
    readEncryptedState: readEncryptedState,
  };
})(typeof window !== "undefined" ? window : this);
