/*
 * AgentCap — live BSC testnet wiring (Zama FHEVM 0.14.9, chain id 97)
 * ====================================================================
 * STATUS: LIVE.  AgentCap is deployed on BNB Smart Chain testnet at
 *   0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0
 * (deploy tx 0x96ac018b922814c2f8470a9642107c5fd0826f153f4c5fafd04c2414114bbdf1).
 *
 * This module talks to the real Zama relayer (@zama-fhe/sdk 3.9.2, bundled in
 * web/vendor/agentcap-sdk.bundle.js) through the visitor's EIP-1193 wallet:
 *   encrypt euint64 inputs -> setBudget / pay / publishAudit
 *   user-decrypt handles (EIP-712 signed, off-chain) -> budget / spent / remaining / ok flags
 *   public-decrypt after publishAudit
 *
 * Read-only state (handles, paymentCount, isFunded, isAudited) needs no wallet.
 * The three-panel simulation in app.js is a separate, clearly-labelled mirror of the
 * same contract logic; it is never mixed with live chain state.
 *
 * Verified BSC testnet configuration (Zama docs + @zama-fhe/sdk bscTestnet preset, 2026-12-31):
 *   chainId 97 · gatewayChainId 10901 · relayer https://relayer.testnet.zama.org
 *   ACL            0x9Adac873Ae2f737AF011f0778305Cff0B220ac36
 *   KMS verifier   0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB
 *   Input verifier 0xDd378841F0125656b97818d9d371e1027Df4c424
 *   verifyingContractAddressDecryption          0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478
 *   verifyingContractAddressInputVerification   0x483b9dE06E4E4C7D35CCf5837A1668487406D955
 *   cUSDCMock (ERC-7984)           0xbD875FBC6048461f703691793049Da082CeF9e78
 *   USDCMock (underlying, 6 dec)   0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC
 *   Wrappers registry              0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43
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
    keyVerificationChainId: 11155111,
    // Deployed AgentCap (2026-12-31 07:29:54 UTC, block 151645178)
    agentCap: "0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0",
    deployTx: "0x96ac018b922814c2f8470a9642107c5fd0826f153f4c5fafd04c2414114bbdf1",
    owner: "0x533C87207f83926afe136eE3464C2a63f87d14DC",
    // The agent wallet funded in the 2026-12-31 live rehearsal (budget 500 -> spent 450 -> remaining 50)
    demoAgent: "0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c",
    vendors: Object.freeze({
      vendorA: "0x0EAc32805896195696AE41280B04C49f835AdD3B",
      vendorB: "0x970aC38f5b84e1144d4f9Ce2bdB074a182a651Ed",
      vendorC: "0x3e2A12FD2EdF39A25bA0f29516e35147e9c8C9C3",
    }),
    // legacy gas: BSC testnet rejects the default 1-wei EIP-1559 tip ("minimum needed 100000000")
    gasPrice: 100000000n,
    unit: 1000000n, // cUSDCMock has 6 decimals
  });

  var USDC_ABI = [
    { type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [] },
    { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
    { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "uint256" }] },
    { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }], outputs: [{ type: "uint256" }] },
  ];

  var CUSDC_ABI = [
    { type: "function", name: "wrap", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bytes32" }] },
    { type: "function", name: "setOperator", stateMutability: "nonpayable", inputs: [{ name: "operator", type: "address" }, { name: "until", type: "uint48" }], outputs: [] },
    { type: "function", name: "isOperator", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "operator", type: "address" }], outputs: [{ type: "bool" }] },
    { type: "function", name: "confidentialBalanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "bytes32" }] },
    { type: "function", name: "underlying", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
    { type: "function", name: "rate", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  ];

  var AGENTCAP_ABI = [
    { type: "function", name: "token", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
    { type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
    { type: "function", name: "paymentCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
    { type: "function", name: "isFunded", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bool" }] },
    { type: "function", name: "isAudited", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bool" }] },
    { type: "function", name: "budgetOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bytes32" }] },
    { type: "function", name: "spentOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bytes32" }] },
    { type: "function", name: "remainingOf", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [{ type: "bytes32" }] },
    { type: "function", name: "paymentOkOf", stateMutability: "view", inputs: [{ name: "paymentId", type: "uint256" }], outputs: [{ type: "bytes32" }] },
    { type: "function", name: "paymentAgentOf", stateMutability: "view", inputs: [{ name: "paymentId", type: "uint256" }], outputs: [{ type: "address" }] },
    { type: "function", name: "paymentVendorOf", stateMutability: "view", inputs: [{ name: "paymentId", type: "uint256" }], outputs: [{ type: "address" }] },
    { type: "function", name: "setBudget", stateMutability: "nonpayable", inputs: [{ name: "agent", type: "address" }, { name: "encBudget", type: "bytes32" }, { name: "inputProof", type: "bytes" }], outputs: [] },
    { type: "function", name: "pay", stateMutability: "nonpayable", inputs: [{ name: "vendor", type: "address" }, { name: "encAmount", type: "bytes32" }, { name: "inputProof", type: "bytes" }], outputs: [{ name: "paymentId", type: "uint256" }] },
    { type: "function", name: "publishAudit", stateMutability: "nonpayable", inputs: [{ name: "agent", type: "address" }], outputs: [] },
    { type: "event", name: "BudgetSet", inputs: [{ name: "agent", type: "address", indexed: true }, { name: "budgetHandle", type: "bytes32", indexed: false }] },
    { type: "event", name: "PaymentAttempt", inputs: [{ name: "paymentId", type: "uint256", indexed: true }, { name: "agent", type: "address", indexed: true }, { name: "vendor", type: "address", indexed: true }] },
    { type: "event", name: "AuditPublished", inputs: [{ name: "agent", type: "address", indexed: true }, { name: "remainingHandle", type: "bytes32", indexed: false }] },
  ];

  var config = {
    chain: BSC_TESTNET,
    contractAddress: BSC_TESTNET.agentCap,
    sdkUrl: "./vendor/agentcap-sdk.bundle.js",
    sdkVersion: "@zama-fhe/sdk 3.9.2 (viem bundled)",
  };

  var state = {
    sdkPromise: null,
    sdk: null,
    account: null,
    walletClient: null,
    publicClient: null,
    viemChain: null,
  };

  // ---------------------------------------------------------------------------
  // SDK bundle (lazy-loaded: 6 MB minified, never blocks first paint)
  // ---------------------------------------------------------------------------

  function loadSdk() {
    if (global.AgentCapSdk && global.AgentCapSdk.ZamaSDK && global.AgentCapSdk.viem) {
      return Promise.resolve(global.AgentCapSdk);
    }
    if (!state.sdkPromise) {
      state.sdkPromise = new Promise(function (resolve, reject) {
        if (typeof document === "undefined") {
          reject(new Error("SDK bundle missing (no document to load " + config.sdkUrl + ")"));
          return;
        }
        var s = document.createElement("script");
        s.src = config.sdkUrl;
        s.async = true;
        s.onload = function () {
          if (global.AgentCapSdk && global.AgentCapSdk.ZamaSDK) resolve(global.AgentCapSdk);
          else reject(new Error("SDK bundle loaded but window.AgentCapSdk is missing"));
        };
        s.onerror = function () { reject(new Error("Failed to load " + config.sdkUrl)); };
        document.head.appendChild(s);
      });
    }
    return state.sdkPromise;
  }

  function viemChain(S) {
    if (!state.viemChain) {
      state.viemChain = S.viem.defineChain({
        id: BSC_TESTNET.chainId,
        name: BSC_TESTNET.chainName,
        nativeCurrency: { name: "Test BNB", symbol: "tBNB", decimals: 18 },
        rpcUrls: { default: { http: [BSC_TESTNET.rpcUrl] } },
        blockExplorers: { default: { name: "BscScan (testnet)", url: BSC_TESTNET.explorer } },
        testnet: true,
      });
    }
    return state.viemChain;
  }

  async function getPublicClient() {
    if (!state.publicClient) {
      var S = await loadSdk();
      state.publicClient = S.viem.createPublicClient({ chain: viemChain(S), transport: S.viem.http(BSC_TESTNET.rpcUrl) });
    }
    return state.publicClient;
  }

  // ---------------------------------------------------------------------------
  // Status / describe
  // ---------------------------------------------------------------------------

  function getStatus() {
    var sdkLoaded = !!(global.AgentCapSdk && global.AgentCapSdk.ZamaSDK);
    var blockers = [];
    if (!config.contractAddress) blockers.push("AgentCap contract address is not configured");
    if (!sdkLoaded) blockers.push("browser SDK bundle not loaded yet (lazy-loads on first live action)");
    if (!global.ethereum) blockers.push("no EIP-1193 wallet (window.ethereum) — live read-only state works, live transactions need a wallet");
    return {
      mode: "live-testnet",
      label: "Live · BSC Testnet (chain 97)",
      chainId: BSC_TESTNET.chainId,
      relayerUrl: BSC_TESTNET.relayerUrl,
      cUSDCMock: BSC_TESTNET.cUSDCMock,
      contractAddress: config.contractAddress,
      sdkLoaded: sdkLoaded,
      walletAvailable: !!global.ethereum,
      connected: state.account,
      role: state.role || null,
      liveReady: !!config.contractAddress,
      blockers: blockers,
    };
  }

  function describeConfig() {
    var s = getStatus();
    return [
      "AgentCap live testnet wiring (web/fhevm.js)",
      "status: " + s.label + (s.sdkLoaded ? " · SDK loaded" : " · SDK lazy (not loaded yet)"),
      "chainId: " + s.chainId + " · gatewayChainId: " + BSC_TESTNET.gatewayChainId,
      "relayer: " + s.relayerUrl,
      "AgentCap contract: " + s.contractAddress + " (" + BSC_TESTNET.explorer + "/address/" + s.contractAddress + ")",
      "deploy tx: " + BSC_TESTNET.deployTx,
      "owner: " + BSC_TESTNET.owner,
      "demo agent (rehearsal): " + BSC_TESTNET.demoAgent,
      "cUSDCMock: " + s.cUSDCMock + " · USDCMock: " + BSC_TESTNET.usdcMock,
      "wrappers registry: " + BSC_TESTNET.wrappersRegistry,
      "SDK bundle: " + config.sdkUrl + " · " + config.sdkVersion,
      "wallet: " + (s.walletAvailable ? "EIP-1193 provider detected" : "none") + (s.connected ? " · connected " + s.connected : ""),
      "blockers: " + (s.blockers.length ? s.blockers.join("; ") : "none"),
    ].join("\n");
  }

  // ---------------------------------------------------------------------------
  // Wallet
  // ---------------------------------------------------------------------------

  function request(method, params) {
    if (!global.ethereum) throw new Error("No EIP-1193 wallet (window.ethereum) found");
    return global.ethereum.request({ method: method, params: params || [] });
  }

  async function ensureBscTestnet() {
    try {
      await request("wallet_switchEthereumChain", [{ chainId: BSC_TESTNET.chainIdHex }]);
    } catch (err) {
      var code = err && err.code;
      if (code === 4902 || (err && /Unrecognized chain/i.test(String(err.message || "")))) {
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

  async function connectWallet() {
    var S = await loadSdk();
    await ensureBscTestnet();
    var accounts = await request("eth_requestAccounts");
    if (!accounts || !accounts.length) throw new Error("Wallet returned no accounts");
    var account = accounts[0];
    state.account = account;
    state.publicClient = await getPublicClient();
    state.walletClient = S.viem.createWalletClient({
      account: account,
      chain: viemChain(S),
      transport: S.viem.custom(global.ethereum),
    });
    state.sdk = null;
    return { address: account };
  }

  async function createFhevmInstance() {
    if (!state.account || !state.walletClient) throw new Error("Connect a wallet first");
    var S = await loadSdk();
    var fheChain = Object.assign({}, S.bscTestnet, { network: BSC_TESTNET.rpcUrl });
    var cfg = S.createConfig({
      chains: [fheChain],
      publicClient: await getPublicClient(),
      walletClient: state.walletClient,
      // GitHub Pages cannot send COOP/COEP headers, so the TFHE pool degrades to single-thread;
      // encrypting on the calling thread avoids needing a separate worker script.
      relayers: { [fheChain.id]: S.web({ offloadEncrypt: false }) },
    });
    state.sdk = new S.ZamaSDK(cfg);
    return state.sdk;
  }

  async function getSdk() {
    if (!state.sdk) await createFhevmInstance();
    return state.sdk;
  }

  // ---------------------------------------------------------------------------
  // Reads (no wallet, no SDK crypto — plain eth_call)
  // ---------------------------------------------------------------------------

  async function readLiveState(agent) {
    var pc = await getPublicClient();
    var a = agent || BSC_TESTNET.demoAgent;
    var r = function (address, abi, functionName, args) {
      return pc.readContract({ address: address, abi: abi, functionName: functionName, args: args || [] });
    };
    var out = {};
    out.chainId = await pc.getChainId();
    out.blockNumber = await pc.getBlockNumber();
    out.codePresent = (await pc.getCode({ address: BSC_TESTNET.agentCap })) !== "0x";
    out.owner = await r(BSC_TESTNET.agentCap, AGENTCAP_ABI, "owner");
    out.token = await r(BSC_TESTNET.agentCap, AGENTCAP_ABI, "token");
    out.paymentCount = await r(BSC_TESTNET.agentCap, AGENTCAP_ABI, "paymentCount");
    out.agent = a;
    out.isFunded = await r(BSC_TESTNET.agentCap, AGENTCAP_ABI, "isFunded", [a]);
    out.isAudited = await r(BSC_TESTNET.agentCap, AGENTCAP_ABI, "isAudited", [a]);
    out.budgetHandle = await r(BSC_TESTNET.agentCap, AGENTCAP_ABI, "budgetOf", [a]);
    out.spentHandle = await r(BSC_TESTNET.agentCap, AGENTCAP_ABI, "spentOf", [a]);
    out.remainingHandle = await r(BSC_TESTNET.agentCap, AGENTCAP_ABI, "remainingOf", [a]);
    out.isOperatorOwnerAgentCap = await r(BSC_TESTNET.cUSDCMock, CUSDC_ABI, "isOperator", [BSC_TESTNET.owner, BSC_TESTNET.agentCap]);
    out.usdcBalanceOfOwner = await r(BSC_TESTNET.usdcMock, USDC_ABI, "balanceOf", [BSC_TESTNET.owner]);
    out.cUsdcOwnerBalanceHandle = await r(BSC_TESTNET.cUSDCMock, CUSDC_ABI, "confidentialBalanceOf", [BSC_TESTNET.owner]);
    out.cUsdcAgentBalanceHandle = await r(BSC_TESTNET.cUSDCMock, CUSDC_ABI, "confidentialBalanceOf", [a]);
    out.payments = [];
    var n = Number(out.paymentCount);
    for (var i = 1; i <= n; i++) {
      out.payments.push({
        id: i,
        agent: await r(BSC_TESTNET.agentCap, AGENTCAP_ABI, "paymentAgentOf", [BigInt(i)]),
        vendor: await r(BSC_TESTNET.agentCap, AGENTCAP_ABI, "paymentVendorOf", [BigInt(i)]),
        okHandle: await r(BSC_TESTNET.agentCap, AGENTCAP_ABI, "paymentOkOf", [BigInt(i)]),
      });
    }
    return out;
  }

  async function readEncryptedState(agent) {
    var s = await readLiveState(agent);
    return {
      funded: s.isFunded,
      audited: s.isAudited,
      paymentCount: s.paymentCount,
      budgetHandle: s.budgetHandle,
      spentHandle: s.spentHandle,
      remainingHandle: s.remainingHandle,
      payments: s.payments,
    };
  }

  // ---------------------------------------------------------------------------
  // Writes (connected wallet, legacy 0.1 gwei gas, 130% estimate)
  // ---------------------------------------------------------------------------

  async function sendTx(label, req) {
    if (!state.account || !state.walletClient) throw new Error("Connect a wallet first");
    var S = await loadSdk();
    var pc = await getPublicClient();
    var estimate;
    try {
      estimate = await pc.estimateContractGas(Object.assign({ account: state.account }, req));
    } catch (e) {
      throw new Error(label + ": gas estimation reverted — " + (e.shortMessage || e.message));
    }
    var gas = (estimate * 130n) / 100n;
    var hash = await state.walletClient.writeContract(Object.assign({}, req, {
      account: state.account,
      gas: gas,
      gasPrice: BSC_TESTNET.gasPrice,
    }));
    var receipt = await pc.waitForTransactionReceipt({ hash: hash, timeout: 120000 });
    if (receipt.status !== "success") throw new Error(label + " reverted in tx " + hash);
    return {
      hash: hash,
      explorer: BSC_TESTNET.explorer + "/tx/" + hash,
      blockNumber: receipt.blockNumber.toString(),
      gasUsed: receipt.gasUsed.toString(),
    };
  }

  async function encrypt64(sdk, contractAddress, userAddress, amount) {
    var res = await sdk.encrypt({
      values: [{ value: BigInt(amount), type: "euint64" }],
      contractAddress: contractAddress,
      userAddress: userAddress,
    });
    return { handle: res.encryptedValues[0], inputProof: res.inputProof };
  }

  async function txUsdcMint(amount6) {
    return sendTx("mint", { address: BSC_TESTNET.usdcMock, abi: USDC_ABI, functionName: "mint", args: [state.account, amount6] });
  }
  async function txUsdcApprove(amount6) {
    return sendTx("approve", { address: BSC_TESTNET.usdcMock, abi: USDC_ABI, functionName: "approve", args: [BSC_TESTNET.cUSDCMock, amount6] });
  }
  async function txCusdcWrap(amount6) {
    return sendTx("wrap", { address: BSC_TESTNET.cUSDCMock, abi: CUSDC_ABI, functionName: "wrap", args: [state.account, amount6] });
  }
  async function txCusdcSetOperator(untilUnix) {
    return sendTx("setOperator", { address: BSC_TESTNET.cUSDCMock, abi: CUSDC_ABI, functionName: "setOperator", args: [BSC_TESTNET.agentCap, untilUnix] });
  }
  async function txSetBudget(agent, amount6) {
    var sdk = await getSdk();
    var enc = await encrypt64(sdk, BSC_TESTNET.agentCap, state.account, amount6);
    var r = await sendTx("setBudget", { address: BSC_TESTNET.agentCap, abi: AGENTCAP_ABI, functionName: "setBudget", args: [agent, enc.handle, enc.inputProof] });
    r.encHandle = enc.handle;
    return r;
  }
  async function txPay(vendor, amount6) {
    var sdk = await getSdk();
    var enc = await encrypt64(sdk, BSC_TESTNET.agentCap, state.account, amount6);
    var r = await sendTx("pay", { address: BSC_TESTNET.agentCap, abi: AGENTCAP_ABI, functionName: "pay", args: [vendor, enc.handle, enc.inputProof] });
    r.encHandle = enc.handle;
    return r;
  }
  async function txPublishAudit(agent) {
    return sendTx("publishAudit", { address: BSC_TESTNET.agentCap, abi: AGENTCAP_ABI, functionName: "publishAudit", args: [agent] });
  }

  // ---------------------------------------------------------------------------
  // Decryption
  // ---------------------------------------------------------------------------

  function clearOf(map, handle) {
    if (map[handle] !== undefined) return map[handle];
    var lower = handle.toLowerCase();
    var keys = Object.keys(map);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) return map[keys[i]];
    }
    return undefined;
  }

  async function decryptHandles(sdk, contractAddress, handles) {
    var clear = await sdk.decryption.decryptValues(handles.map(function (h) {
      return { encryptedValue: h, contractAddress: contractAddress };
    }));
    var out = {};
    handles.forEach(function (h) { out[h] = clearOf(clear, h); });
    return out;
  }

  async function decryptPublic(sdk, handle) {
    var res = await sdk.decryption.decryptPublicValues([handle]);
    return clearOf(res.clearValues, handle);
  }

  async function decryptOwnerState(agent) {
    var st = await readEncryptedState(agent);
    var sdk = await getSdk();
    var handles = [st.budgetHandle, st.spentHandle, st.remainingHandle];
    var out = await decryptHandles(sdk, BSC_TESTNET.agentCap, handles);
    return {
      budget: out[st.budgetHandle],
      spent: out[st.spentHandle],
      remaining: out[st.remainingHandle],
    };
  }

  async function decryptPaymentOk(paymentIds) {
    var pc = await getPublicClient();
    var handles = [];
    for (var i = 0; i < paymentIds.length; i++) {
      handles.push(await pc.readContract({ address: BSC_TESTNET.agentCap, abi: AGENTCAP_ABI, functionName: "paymentOkOf", args: [BigInt(paymentIds[i])] }));
    }
    var sdk = await getSdk();
    var out = await decryptHandles(sdk, BSC_TESTNET.agentCap, handles);
    return handles.map(function (h, idx) { return { id: paymentIds[idx], handle: h, ok: out[h] }; });
  }

  global.AgentCapFhevm = {
    BSC_TESTNET: BSC_TESTNET,
    AGENTCAP_ABI: AGENTCAP_ABI,
    USDC_ABI: USDC_ABI,
    CUSDC_ABI: CUSDC_ABI,
    config: config,
    state: state,
    getStatus: getStatus,
    describeConfig: describeConfig,
    loadSdk: loadSdk,
    ensureBscTestnet: ensureBscTestnet,
    connectWallet: connectWallet,
    createFhevmInstance: createFhevmInstance,
    getSdk: getSdk,
    getPublicClient: getPublicClient,
    readLiveState: readLiveState,
    readEncryptedState: readEncryptedState,
    encryptUint64: encrypt64,
    txUsdcMint: txUsdcMint,
    txUsdcApprove: txUsdcApprove,
    txCusdcWrap: txCusdcWrap,
    txCusdcSetOperator: txCusdcSetOperator,
    txSetBudget: txSetBudget,
    txPay: txPay,
    txPublishAudit: txPublishAudit,
    decryptHandles: decryptHandles,
    decryptPublic: decryptPublic,
    decryptOwnerState: decryptOwnerState,
    decryptPaymentOk: decryptPaymentOk,
  };
})(typeof window !== "undefined" ? window : this);
