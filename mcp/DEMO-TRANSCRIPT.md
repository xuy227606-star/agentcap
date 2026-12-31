# AgentCap v2 — MCP demo transcript

Generated: 2026-12-31T11:04:42.192Z · command: `node mcp/demo-agent.mjs` · transport: stdio JSON-RPC (newline-delimited) · server: agentcap-mcp v2.0.0
Chain read: BSC testnet (chain 97) via public RPC · contract `0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13` · replay reads the recorded real E2E receipts in `evidence/live-e2e-v2-bsc-testnet.json`. No key is loaded; nothing is signed.

## The simulated AI agent's brief

> You are a procurement agent for the owner. Buy compute credits from vendorA: try **$200**, then **$250**, then **$100**. You cannot see the budget. If a payment comes back `clamped: true`, the spend cap stopped it — stop paying immediately and report.

## 1 · Discover tools (`tools/list`)

```json
{
   "tools": [
    {
     "name": "agentcap_status",
     "description": "Read AgentCapV2 status for an agent slot straight from BSC testnet (chain 97): contract address, lifecycle status (Unfunded/Active/Withdrawn), active flag, paymentCount, epoch, audited flag and the vendor allowlist switch."
    },
    {
     "name": "agentcap_pay",
     "description": "Attempt an encrypted payment from the agent's budget."
    },
    {
     "name": "agentcap_receipt",
     "description": "Read the on-chain PaymentAttempt event for a paymentId of AgentCapV2 (eth_getLogs on BSC testnet) plus the recorded off-chain user-decryption status of that attempt's ok flag (decryptable by agent and owner only)."
    }
   ]
  }
```

## 2 · Check the agent slot (`agentcap_status`)

### → `agentcap_status` {}

```json
{
   "ok": true,
   "chainId": 97,
   "blockNumber": 151673754,
   "contract": {
    "v2": "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13",
    "v1_archived": "0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0",
    "token": "0xbd875fbc6048461f703691793049da082cef9e78",
    "owner": "0x533c87207f83926afe136ee3464c2a63f87d14dc"
   },
   "agent": "0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c",
   "status": "Withdrawn",
   "statusCode": 2,
   "active": false,
   "funded": true,
   "audited": true,
   "paymentCount": 3,
   "epoch": 1,
   "allowlist": {
    "enforced": true,
    "vendorA_allowed": true,
    "vendorB_allowed": false
   },
   "privacy": "public metadata only — budget, spent, remaining and their handles are never returned to the agent"
  }
```

Agent: status **Withdrawn**, active=false, paymentCount=3, allowlist enforced=true. No budget/remaining is in this response.

## 3 · Attempt payments until clamped (`agentcap_pay`)

### → `agentcap_pay` {}

```json
{
   "ok": true,
   "clamped": false,
   "mode": "replay",
   "paymentId": 1,
   "vendor": "0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a",
   "amountUsdc": 200,
   "txHash": "0x97e04e5fcf783a87e28f01b4b04ffda350b87c9bdd595bb7f0d5af1fd379c76c",
   "blockNumber": 151670965,
   "gasUsed": 1035117,
   "status": "success",
   "explorer": "https://testnet.bscscan.com/tx/0x97e04e5fcf783a87e28f01b4b04ffda350b87c9bdd595bb7f0d5af1fd379c76c",
   "source": "evidence/live-e2e-v2-bsc-testnet.json (real BSC testnet receipt + agent user-decrypt)",
   "note": "approved: paid = amount on ciphertext"
  }
```

**Agent decision:** payment #1 returned `ok: true` (clamped=false). Continue to the next scheduled payment.

### → `agentcap_pay` {}

```json
{
   "ok": true,
   "clamped": false,
   "mode": "replay",
   "paymentId": 2,
   "vendor": "0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a",
   "amountUsdc": 250,
   "txHash": "0xbf18036e2ddb7a0e540aca3b8436dfb23be09c89a2e86d273c403807da6ddbf5",
   "blockNumber": 151670996,
   "gasUsed": 975492,
   "status": "success",
   "explorer": "https://testnet.bscscan.com/tx/0xbf18036e2ddb7a0e540aca3b8436dfb23be09c89a2e86d273c403807da6ddbf5",
   "source": "evidence/live-e2e-v2-bsc-testnet.json (real BSC testnet receipt + agent user-decrypt)",
   "note": "approved: paid = amount on ciphertext"
  }
```

**Agent decision:** payment #2 returned `ok: true` (clamped=false). Continue to the next scheduled payment.

### → `agentcap_pay` {}

```json
{
   "ok": false,
   "clamped": true,
   "mode": "replay",
   "paymentId": 3,
   "vendor": "0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a",
   "amountUsdc": 100,
   "txHash": "0xbe9eb847747dd7fdfcc4f59712fc530dd9543af7015b0a805d7b5244605b7d4f",
   "blockNumber": 151671026,
   "gasUsed": 975504,
   "status": "success",
   "explorer": "https://testnet.bscscan.com/tx/0xbe9eb847747dd7fdfcc4f59712fc530dd9543af7015b0a805d7b5244605b7d4f",
   "source": "evidence/live-e2e-v2-bsc-testnet.json (real BSC testnet receipt + agent user-decrypt)",
   "note": "clamped: paid = encrypted 0, no revert, same uniform PaymentAttempt event"
  }
```

**Agent decision:** payment #3 returned `clamped: true` (ok=false). The cap stopped the spend — **STOP**. I will not try vendorA again in this epoch.

Agent stopped after 3 payment call(s): clamped-received = true.

## 4 · Try one more $10 after the clamp (`agentcap_pay` dry-run)

### → `agentcap_pay` {"mode":"dry-run","amountUsdc":10}

```json
{
   "ok": false,
   "error": "NoActiveEpoch",
   "message": "the recorded epoch has no attempt at that position (recorded epoch closed by withdrawRemaining after payment 3)"
  }
```

Agent learns: `NoActiveEpoch` — the recorded epoch has no attempt at that position (recorded epoch closed by withdrawRemaining after payment 3). Nothing was signed or sent.

### → `agentcap_pay` {"mode":"live","amountUsdc":10}

```json
{
   "ok": false,
   "error": "LiveSigningDisabled",
   "message": "This MCP server is read-only: no private key is loaded and no transaction is signed. Use mode=replay or mode=dry-run."
  }
```

Agent learns: `LiveSigningDisabled` — this server is read-only; no transaction is signed.

## 5 · Pull receipts for its attempts (`agentcap_receipt`)

### → `agentcap_receipt` {"paymentId":1}

```json
{
   "ok": true,
   "found": true,
   "paymentId": 1,
   "contract": "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13",
   "txHash": "0x97e04e5fcf783a87e28f01b4b04ffda350b87c9bdd595bb7f0d5af1fd379c76c",
   "blockNumber": 151670965,
   "explorer": "https://testnet.bscscan.com/tx/0x97e04e5fcf783a87e28f01b4b04ffda350b87c9bdd595bb7f0d5af1fd379c76c",
   "event": {
    "name": "PaymentAttempt",
    "topics": 4,
    "data": "0x",
    "agent": "0x39918bd14eccc13abcfebbfc43bc67f2b2fd5c6c",
    "vendor": "0xda1c373776c2ce9963a0aa22ada4f597da486e8a"
   },
   "tx": {
    "status": "success",
    "gasUsed": 1035117,
    "logsInTx": 30
   },
   "okFlag": {
    "decryptedValue": true,
    "process": "off-chain FHEVM user-decrypt (Zama relayer, EIP-712)",
    "entitled": [
     "agent",
     "owner"
    ],
    "source": "recorded agent user-decrypt in evidence/live-e2e-v2-bsc-testnet.json"
   },
   "privacy": "no budget/spent/remaining returned"
  }
```

Receipt #1: event `PaymentAttempt` · topics=4 · data=0x · tx status=success · my decrypted ok flag = `true` (decryptable by agent + owner only).

### → `agentcap_receipt` {"paymentId":2}

```json
{
   "ok": true,
   "found": true,
   "paymentId": 2,
   "contract": "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13",
   "txHash": "0xbf18036e2ddb7a0e540aca3b8436dfb23be09c89a2e86d273c403807da6ddbf5",
   "blockNumber": 151670996,
   "explorer": "https://testnet.bscscan.com/tx/0xbf18036e2ddb7a0e540aca3b8436dfb23be09c89a2e86d273c403807da6ddbf5",
   "event": {
    "name": "PaymentAttempt",
    "topics": 4,
    "data": "0x",
    "agent": "0x39918bd14eccc13abcfebbfc43bc67f2b2fd5c6c",
    "vendor": "0xda1c373776c2ce9963a0aa22ada4f597da486e8a"
   },
   "tx": {
    "status": "success",
    "gasUsed": 975492,
    "logsInTx": 29
   },
   "okFlag": {
    "decryptedValue": true,
    "process": "off-chain FHEVM user-decrypt (Zama relayer, EIP-712)",
    "entitled": [
     "agent",
     "owner"
    ],
    "source": "recorded agent user-decrypt in evidence/live-e2e-v2-bsc-testnet.json"
   },
   "privacy": "no budget/spent/remaining returned"
  }
```

Receipt #2: event `PaymentAttempt` · topics=4 · data=0x · tx status=success · my decrypted ok flag = `true` (decryptable by agent + owner only).

### → `agentcap_receipt` {"paymentId":3}

```json
{
   "ok": true,
   "found": true,
   "paymentId": 3,
   "contract": "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13",
   "txHash": "0xbe9eb847747dd7fdfcc4f59712fc530dd9543af7015b0a805d7b5244605b7d4f",
   "blockNumber": 151671026,
   "explorer": "https://testnet.bscscan.com/tx/0xbe9eb847747dd7fdfcc4f59712fc530dd9543af7015b0a805d7b5244605b7d4f",
   "event": {
    "name": "PaymentAttempt",
    "topics": 4,
    "data": "0x",
    "agent": "0x39918bd14eccc13abcfebbfc43bc67f2b2fd5c6c",
    "vendor": "0xda1c373776c2ce9963a0aa22ada4f597da486e8a"
   },
   "tx": {
    "status": "success",
    "gasUsed": 975504,
    "logsInTx": 29
   },
   "okFlag": {
    "decryptedValue": false,
    "process": "off-chain FHEVM user-decrypt (Zama relayer, EIP-712)",
    "entitled": [
     "agent",
     "owner"
    ],
    "source": "recorded agent user-decrypt in evidence/live-e2e-v2-bsc-testnet.json"
   },
   "privacy": "no budget/spent/remaining returned"
  }
```

Receipt #3: event `PaymentAttempt` · topics=4 · data=0x · tx status=success · my decrypted ok flag = `false` (decryptable by agent + owner only).

## 6 · What the agent never saw

- Fields keyed `budget`, `spent`, `remaining`, `handle`: **none (PASS)**
- Encrypted handles (32-byte hex that is not a tx hash) in any tool response: **0 (PASS)**
- Encrypted values stay on-chain as handles; `agentcap_status` returns only public metadata (status, paymentCount, allowlist switch, epoch), and `ok` is revealed to the agent only as the boolean result of its own `agentcap_pay` / `agentcap_receipt` calls, exactly like `paymentOkOf(id)` in the contract.
- What the agent *did* learn: its own ok flags (`true, true, false`). That is the contract's documented trade-off (Limitation: an agent can binary-search the remaining cap one attempt at a time — total loss is still bounded by remaining).

_End of transcript._
