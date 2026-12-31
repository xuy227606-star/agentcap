# AgentCap v2 — MCP LIVE testnet transcript (real BSC testnet tx, chain 97)

Generated 2026-12-31T12:53:37.878Z · driven by `mcp/live-demo.mjs` over the real MCP stdio transport (`node mcp/server.mjs`), one `agentcap_pay(mode="live")` call per step.

**Env gate (opt-in only):** `AGENTCAP_LIVE_TESTNET=1` + `AGENTCAP_BSC_TESTNET_AGENT_PK` (vault env — never printed, never written to disk). Without them `agentcap_pay(mode="live")` returns `LiveSigningDisabled` and the server stays read-only (asserted in `mcp/selftest.mjs`).

**Hard pins:** the key must derive the rehearsal agent `0x39918bd14eCCC13ABcfEbbfc43BC67F2b2fd5c6c` (else `AgentKeyMismatch`); the RPC must answer `eth_chainId = 97` (else `ChainMismatch`, nothing signed — mainnet refused). Only the agent key is loaded; the owner key is not.

## Live payments made through MCP `tools/call` `agentcap_pay(mode="live")`

| # | call | requested | result (agent's own `ok` user-decrypt) | paymentId | tx (BscScan) | block · gasUsed |
|---|---|---|---|---|---|---|
| 1 | `agentcap_pay(vendorA, $4, mode="live")` | $4 | ok=✅ **approved** (clamped=false) | 45 | [0x1a3da7ae…950f4f](https://testnet.bscscan.com/tx/0x1a3da7aecab2c254daafb5bd77d7b22f7272d75f2ab4ec70c7d9ca4876950f4f) | 151688106 · 975,504 |
| 2 | `agentcap_pay(vendorA, $15, mode="live")` | $15 | ok=❌ **clamped to $0, no revert** (clamped=true) | 46 | [0xb6d11ff4…8b0761](https://testnet.bscscan.com/tx/0xb6d11ff458626905732ca745d959c11ced6b35661017eeb6fdc37952ea8b0761) | 151688168 · 975,516 |
| — | `agentcap_pay(vendorB, $1, mode="live")` (negative control) | $1 | plaintext allowlist refusal `VendorNotAllowed` — no tx sent | — | — | — |

- tx #1 (approved): https://testnet.bscscan.com/tx/0x1a3da7aecab2c254daafb5bd77d7b22f7272d75f2ab4ec70c7d9ca4876950f4f
- tx #2 (clamped):  https://testnet.bscscan.com/tx/0xb6d11ff458626905732ca745d959c11ced6b35661017eeb6fdc37952ea8b0761
- Both txs are legacy type-0, gasLimit 1,600,000, gasPrice 0.1 gwei, signed by the agent wallet — the same shape as the epoch-2 gas sample (approved and clamped look identical on-chain).

## Public status snapshots (MCP `agentcap_status` — public metadata only)

| | paymentCount | status | epoch | isActive | allowlist enforced |
|---|---|---|---|---|---|
| before | 44 | Active | 2 | true | true |
| after pay #1 ($4) | 45 | Active | 2 | true | true |
| after pay #2 ($15) | 46 | Active | 2 | true | true |

## Privacy assertion (every agent-visible MCP response)

- responses scanned: **8**
- budget/spent/remaining keys found: **0**
- encrypted 32-byte handles found: **0** (the only 32-byte hex allowed through are public tx hashes)
- result: ✅ **0 budget/spent/remaining keys and 0 encrypted handles in any agent-visible MCP response**

The MCP server never calls `budgetOf` / `spentOf` / `remainingOf`. The agent learns only whether its own attempt was approved (`paymentOkOf(id)`, decryptable by agent + owner) — never the remaining balance.

## Full MCP JSON-RPC exchange

### 1. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-06-18",
    "capabilities": {},
    "clientInfo": {
      "name": "agentcap-live-demo",
      "version": "1.0.0"
    }
  }
}
```
### 2. server→client
```json
{
  "jsonrpc": "2.0",
  "result": {
    "protocolVersion": "2025-06-18",
    "capabilities": {
      "tools": {
        "listChanged": false
      }
    },
    "serverInfo": {
      "name": "agentcap-mcp",
      "version": "2.0.0"
    }
  }
}
```
### 3. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "tools/list",
  "params": {}
}
```
### 4. server→client
```json
{
  "jsonrpc": "2.0",
  "result": {
    "tools": [
      {
        "name": "agentcap_status",
        "description": "Read AgentCapV2 status for an agent slot straight from BSC testnet (chain 97): contract address, lifecycle status (Unfunded/Active/Withdrawn), active flag, paymentCount, epoch, audited flag and the vendor allowlist switch. Public metadata only — budget / spent / remaining and their handles are NEVER returned to the agent.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "agent": {
              "type": "string",
              "description": "Agent address (0x…40 hex). Defaults to the rehearsal agent 0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c."
            }
          },
          "additionalProperties": false
        }
      },
      {
        "name": "agentcap_pay",
        "description": "Attempt an encrypted payment from the agent's budget. Flow on chain: the agent encrypts the amount as euint64 + inputProof through the Zama FHEVM relayer, then calls AgentCapV2.pay(vendor, encAmount, inputProof). The contract computes ok = (amount <= remaining) and paid = ok ? amount : 0 on ciphertext; an over-budget attempt is clamped to an encrypted zero and NEVER reverts; only the agent and owner can decrypt the ok flag. This server is read-only: mode=replay returns the real recorded BSC testnet E2E receipt for the next (or given) paymentId — { ok, clamped, txHash }; mode=dry-run computes ok against the recorded epoch ledger without sending a tx; a non-allowlisted vendor returns { error: 'VendorNotAllowed' }; mode=live is disabled (no key, no signing).",
        "inputSchema": {
          "type": "object",
          "properties": {
            "vendor": {
              "type": "string",
              "description": "Vendor address. In replay, the recorded non-allowlisted vendor returns the recorded VendorNotAllowed revert."
            },
            "amountUsdc": {
              "type": "number",
              "description": "Requested amount in USDC (6 decimals on cUSDCMock). Used by dry-run; replay returns the recorded amount."
            },
            "mode": {
              "type": "string",
              "enum": [
                "replay",
                "dry-run",
                "live"
              ],
              "description": "replay (default) reads the recorded real receipt; dry-run simulates ok/clamped without a tx; live is disabled in this read-only server."
            },
            "paymentId": {
              "type": "integer",
              "minimum": 1,
              "description": "Replay a specific recorded payment id (1..3). Omit to take the next attempt in order."
            }
          },
          "additionalProperties": false
        }
      },
      {
        "name": "agentcap_receipt",
        "description": "Read the on-chain PaymentAttempt event for a paymentId of AgentCapV2 (eth_getLogs on BSC testnet) plus the recorded off-chain user-decryption status of that attempt's ok flag (decryptable by agent and owner only). Never returns budget/spent/remaining.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "paymentId": {
              "type": "integer",
              "minimum": 1,
              "description": "Payment id (1-based, paymentCount() is the number of attempts so far)."
            }
          },
          "required": [
            "paymentId"
          ],
          "additionalProperties": false
        }
      }
    ]
  }
}
```
### 5. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "agentcap_status",
    "arguments": {}
  }
}
```
### 6. server→client
```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"ok\":true,\"chainId\":97,\"blockNumber\":151688071,\"contract\":{\"v2\":\"0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13\",\"v1_archived\":\"0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0\",\"token\":\"0xbd875fbc6048461f703691793049da082cef9e78\",\"owner\":\"0x533c87207f83926afe136ee3464c2a63f87d14dc\"},\"agent\":\"0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c\",\"status\":\"Active\",\"statusCode\":1,\"active\":true,\"funded\":true,\"audited\":false,\"paymentCount\":44,\"epoch\":2,\"allowlist\":{\"enforced\":true,\"vendorA_allowed\":true,\"vendorB_allowed\":false},\"privacy\":\"public metadata only — budget, spent, remaining and their handles are never returned to the agent\"}"
      }
    ],
    "structuredContent": {
      "ok": true,
      "chainId": 97,
      "blockNumber": 151688071,
      "contract": {
        "v2": "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13",
        "v1_archived": "0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0",
        "token": "0xbd875fbc6048461f703691793049da082cef9e78",
        "owner": "0x533c87207f83926afe136ee3464c2a63f87d14dc"
      },
      "agent": "0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c",
      "status": "Active",
      "statusCode": 1,
      "active": true,
      "funded": true,
      "audited": false,
      "paymentCount": 44,
      "epoch": 2,
      "allowlist": {
        "enforced": true,
        "vendorA_allowed": true,
        "vendorB_allowed": false
      },
      "privacy": "public metadata only — budget, spent, remaining and their handles are never returned to the agent"
    }
  }
}
```
### 7. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "agentcap_pay",
    "arguments": {
      "vendor": "0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a",
      "amountUsdc": 4,
      "mode": "live"
    }
  }
}
```
### 8. server→client
```json
{
  "jsonrpc": "2.0",
  "id": 4,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"mode\":\"live\",\"network\":\"BSC testnet\",\"chainId\":97,\"vendor\":\"0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a\",\"amountUsdc\":4,\"txHash\":\"0x1a3da7aecab2c254daafb5bd77d7b22f7272d75f2ab4ec70c7d9ca4876950f4f\",\"explorer\":\"https://testnet.bscscan.com/tx/0x1a3da7aecab2c254daafb5bd77d7b22f7272d75f2ab4ec70c7d9ca4876950f4f\",\"blockNumber\":151688106,\"blockTimestampIso\":\"2026-12-31T12:52:30.000Z\",\"gasUsed\":975504,\"gasLimit\":1600000,\"from\":\"0x39918bd14eccc13abcfebbfc43bc67f2b2fd5c6c\",\"status\":\"success\",\"paymentId\":45,\"logsCount\":29,\"ok\":true,\"clamped\":false,\"okFlag\":{\"decryptedValue\":true,\"process\":\"off-chain FHEVM user-decrypt (Zama relayer, EIP-712) of paymentOkOf(paymentId) by the agent\",\"entitled\":[\"agent\",\"owner\"]},\"privacy\":\"public receipt fields + own ok flag only — no budget/spent/remaining and no encrypted handle returned\",\"note\":\"approved: paid = amount on ciphertext\"}"
      }
    ],
    "structuredContent": {
      "mode": "live",
      "network": "BSC testnet",
      "chainId": 97,
      "vendor": "0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a",
      "amountUsdc": 4,
      "txHash": "0x1a3da7aecab2c254daafb5bd77d7b22f7272d75f2ab4ec70c7d9ca4876950f4f",
      "explorer": "https://testnet.bscscan.com/tx/0x1a3da7aecab2c254daafb5bd77d7b22f7272d75f2ab4ec70c7d9ca4876950f4f",
      "blockNumber": 151688106,
      "blockTimestampIso": "2026-12-31T12:52:30.000Z",
      "gasUsed": 975504,
      "gasLimit": 1600000,
      "from": "0x39918bd14eccc13abcfebbfc43bc67f2b2fd5c6c",
      "status": "success",
      "paymentId": 45,
      "logsCount": 29,
      "ok": true,
      "clamped": false,
      "okFlag": {
        "decryptedValue": true,
        "process": "off-chain FHEVM user-decrypt (Zama relayer, EIP-712) of paymentOkOf(paymentId) by the agent",
        "entitled": [
          "agent",
          "owner"
        ]
      },
      "privacy": "public receipt fields + own ok flag only — no budget/spent/remaining and no encrypted handle returned",
      "note": "approved: paid = amount on ciphertext"
    }
  }
}
```
### 9. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "agentcap_status",
    "arguments": {}
  }
}
```
### 10. server→client
```json
{
  "jsonrpc": "2.0",
  "id": 5,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"ok\":true,\"chainId\":97,\"blockNumber\":151688127,\"contract\":{\"v2\":\"0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13\",\"v1_archived\":\"0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0\",\"token\":\"0xbd875fbc6048461f703691793049da082cef9e78\",\"owner\":\"0x533c87207f83926afe136ee3464c2a63f87d14dc\"},\"agent\":\"0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c\",\"status\":\"Active\",\"statusCode\":1,\"active\":true,\"funded\":true,\"audited\":false,\"paymentCount\":45,\"epoch\":2,\"allowlist\":{\"enforced\":true,\"vendorA_allowed\":true,\"vendorB_allowed\":false},\"privacy\":\"public metadata only — budget, spent, remaining and their handles are never returned to the agent\"}"
      }
    ],
    "structuredContent": {
      "ok": true,
      "chainId": 97,
      "blockNumber": 151688127,
      "contract": {
        "v2": "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13",
        "v1_archived": "0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0",
        "token": "0xbd875fbc6048461f703691793049da082cef9e78",
        "owner": "0x533c87207f83926afe136ee3464c2a63f87d14dc"
      },
      "agent": "0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c",
      "status": "Active",
      "statusCode": 1,
      "active": true,
      "funded": true,
      "audited": false,
      "paymentCount": 45,
      "epoch": 2,
      "allowlist": {
        "enforced": true,
        "vendorA_allowed": true,
        "vendorB_allowed": false
      },
      "privacy": "public metadata only — budget, spent, remaining and their handles are never returned to the agent"
    }
  }
}
```
### 11. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-06-18",
    "capabilities": {},
    "clientInfo": {
      "name": "agentcap-live-demo",
      "version": "1.0.0"
    }
  }
}
```
### 12. server→client
```json
{
  "jsonrpc": "2.0",
  "result": {
    "protocolVersion": "2025-06-18",
    "capabilities": {
      "tools": {
        "listChanged": false
      }
    },
    "serverInfo": {
      "name": "agentcap-mcp",
      "version": "2.0.0"
    }
  }
}
```
### 13. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "tools/list",
  "params": {}
}
```
### 14. server→client
```json
{
  "jsonrpc": "2.0",
  "result": {
    "tools": [
      {
        "name": "agentcap_status",
        "description": "Read AgentCapV2 status for an agent slot straight from BSC testnet (chain 97): contract address, lifecycle status (Unfunded/Active/Withdrawn), active flag, paymentCount, epoch, audited flag and the vendor allowlist switch. Public metadata only — budget / spent / remaining and their handles are NEVER returned to the agent.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "agent": {
              "type": "string",
              "description": "Agent address (0x…40 hex). Defaults to the rehearsal agent 0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c."
            }
          },
          "additionalProperties": false
        }
      },
      {
        "name": "agentcap_pay",
        "description": "Attempt an encrypted payment from the agent's budget. Flow on chain: the agent encrypts the amount as euint64 + inputProof through the Zama FHEVM relayer, then calls AgentCapV2.pay(vendor, encAmount, inputProof). The contract computes ok = (amount <= remaining) and paid = ok ? amount : 0 on ciphertext; an over-budget attempt is clamped to an encrypted zero and NEVER reverts; only the agent and owner can decrypt the ok flag. This server is read-only: mode=replay returns the real recorded BSC testnet E2E receipt for the next (or given) paymentId — { ok, clamped, txHash }; mode=dry-run computes ok against the recorded epoch ledger without sending a tx; a non-allowlisted vendor returns { error: 'VendorNotAllowed' }; mode=live is disabled (no key, no signing).",
        "inputSchema": {
          "type": "object",
          "properties": {
            "vendor": {
              "type": "string",
              "description": "Vendor address. In replay, the recorded non-allowlisted vendor returns the recorded VendorNotAllowed revert."
            },
            "amountUsdc": {
              "type": "number",
              "description": "Requested amount in USDC (6 decimals on cUSDCMock). Used by dry-run; replay returns the recorded amount."
            },
            "mode": {
              "type": "string",
              "enum": [
                "replay",
                "dry-run",
                "live"
              ],
              "description": "replay (default) reads the recorded real receipt; dry-run simulates ok/clamped without a tx; live is disabled in this read-only server."
            },
            "paymentId": {
              "type": "integer",
              "minimum": 1,
              "description": "Replay a specific recorded payment id (1..3). Omit to take the next attempt in order."
            }
          },
          "additionalProperties": false
        }
      },
      {
        "name": "agentcap_receipt",
        "description": "Read the on-chain PaymentAttempt event for a paymentId of AgentCapV2 (eth_getLogs on BSC testnet) plus the recorded off-chain user-decryption status of that attempt's ok flag (decryptable by agent and owner only). Never returns budget/spent/remaining.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "paymentId": {
              "type": "integer",
              "minimum": 1,
              "description": "Payment id (1-based, paymentCount() is the number of attempts so far)."
            }
          },
          "required": [
            "paymentId"
          ],
          "additionalProperties": false
        }
      }
    ]
  }
}
```
### 15. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "agentcap_pay",
    "arguments": {
      "vendor": "0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a",
      "amountUsdc": 15,
      "mode": "live"
    }
  }
}
```
### 16. server→client
```json
{
  "jsonrpc": "2.0",
  "id": 8,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"mode\":\"live\",\"network\":\"BSC testnet\",\"chainId\":97,\"vendor\":\"0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a\",\"amountUsdc\":15,\"txHash\":\"0xb6d11ff458626905732ca745d959c11ced6b35661017eeb6fdc37952ea8b0761\",\"explorer\":\"https://testnet.bscscan.com/tx/0xb6d11ff458626905732ca745d959c11ced6b35661017eeb6fdc37952ea8b0761\",\"blockNumber\":151688168,\"blockTimestampIso\":\"2026-12-31T12:52:58.000Z\",\"gasUsed\":975516,\"gasLimit\":1600000,\"from\":\"0x39918bd14eccc13abcfebbfc43bc67f2b2fd5c6c\",\"status\":\"success\",\"paymentId\":46,\"logsCount\":29,\"ok\":false,\"clamped\":true,\"okFlag\":{\"decryptedValue\":false,\"process\":\"off-chain FHEVM user-decrypt (Zama relayer, EIP-712) of paymentOkOf(paymentId) by the agent\",\"entitled\":[\"agent\",\"owner\"]},\"privacy\":\"public receipt fields + own ok flag only — no budget/spent/remaining and no encrypted handle returned\",\"note\":\"clamped: paid = encrypted 0, no revert, same uniform PaymentAttempt event\"}"
      }
    ],
    "structuredContent": {
      "mode": "live",
      "network": "BSC testnet",
      "chainId": 97,
      "vendor": "0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a",
      "amountUsdc": 15,
      "txHash": "0xb6d11ff458626905732ca745d959c11ced6b35661017eeb6fdc37952ea8b0761",
      "explorer": "https://testnet.bscscan.com/tx/0xb6d11ff458626905732ca745d959c11ced6b35661017eeb6fdc37952ea8b0761",
      "blockNumber": 151688168,
      "blockTimestampIso": "2026-12-31T12:52:58.000Z",
      "gasUsed": 975516,
      "gasLimit": 1600000,
      "from": "0x39918bd14eccc13abcfebbfc43bc67f2b2fd5c6c",
      "status": "success",
      "paymentId": 46,
      "logsCount": 29,
      "ok": false,
      "clamped": true,
      "okFlag": {
        "decryptedValue": false,
        "process": "off-chain FHEVM user-decrypt (Zama relayer, EIP-712) of paymentOkOf(paymentId) by the agent",
        "entitled": [
          "agent",
          "owner"
        ]
      },
      "privacy": "public receipt fields + own ok flag only — no budget/spent/remaining and no encrypted handle returned",
      "note": "clamped: paid = encrypted 0, no revert, same uniform PaymentAttempt event"
    }
  }
}
```
### 17. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "agentcap_status",
    "arguments": {}
  }
}
```
### 18. server→client
```json
{
  "jsonrpc": "2.0",
  "id": 9,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"ok\":true,\"chainId\":97,\"blockNumber\":151688188,\"contract\":{\"v2\":\"0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13\",\"v1_archived\":\"0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0\",\"token\":\"0xbd875fbc6048461f703691793049da082cef9e78\",\"owner\":\"0x533c87207f83926afe136ee3464c2a63f87d14dc\"},\"agent\":\"0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c\",\"status\":\"Active\",\"statusCode\":1,\"active\":true,\"funded\":true,\"audited\":false,\"paymentCount\":46,\"epoch\":2,\"allowlist\":{\"enforced\":true,\"vendorA_allowed\":true,\"vendorB_allowed\":false},\"privacy\":\"public metadata only — budget, spent, remaining and their handles are never returned to the agent\"}"
      }
    ],
    "structuredContent": {
      "ok": true,
      "chainId": 97,
      "blockNumber": 151688188,
      "contract": {
        "v2": "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13",
        "v1_archived": "0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0",
        "token": "0xbd875fbc6048461f703691793049da082cef9e78",
        "owner": "0x533c87207f83926afe136ee3464c2a63f87d14dc"
      },
      "agent": "0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c",
      "status": "Active",
      "statusCode": 1,
      "active": true,
      "funded": true,
      "audited": false,
      "paymentCount": 46,
      "epoch": 2,
      "allowlist": {
        "enforced": true,
        "vendorA_allowed": true,
        "vendorB_allowed": false
      },
      "privacy": "public metadata only — budget, spent, remaining and their handles are never returned to the agent"
    }
  }
}
```
### 19. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "agentcap_receipt",
    "arguments": {
      "paymentId": 45
    }
  }
}
```
### 20. server→client
```json
{
  "jsonrpc": "2.0",
  "id": 10,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"ok\":true,\"found\":true,\"paymentId\":45,\"contract\":\"0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13\",\"txHash\":\"0x1a3da7aecab2c254daafb5bd77d7b22f7272d75f2ab4ec70c7d9ca4876950f4f\",\"blockNumber\":151688106,\"explorer\":\"https://testnet.bscscan.com/tx/0x1a3da7aecab2c254daafb5bd77d7b22f7272d75f2ab4ec70c7d9ca4876950f4f\",\"event\":{\"name\":\"PaymentAttempt\",\"topics\":4,\"data\":\"0x\",\"agent\":\"0x39918bd14eccc13abcfebbfc43bc67f2b2fd5c6c\",\"vendor\":\"0xda1c373776c2ce9963a0aa22ada4f597da486e8a\"},\"tx\":{\"status\":\"success\",\"gasUsed\":975504,\"logsInTx\":29},\"okFlag\":{\"decryptedValue\":true,\"process\":\"off-chain FHEVM user-decrypt (Zama relayer, EIP-712)\",\"entitled\":[\"agent\",\"owner\"],\"source\":\"live agent user-decrypt (agentcap_receipt, opt-in live env)\"},\"privacy\":\"no budget/spent/remaining returned\"}"
      }
    ],
    "structuredContent": {
      "ok": true,
      "found": true,
      "paymentId": 45,
      "contract": "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13",
      "txHash": "0x1a3da7aecab2c254daafb5bd77d7b22f7272d75f2ab4ec70c7d9ca4876950f4f",
      "blockNumber": 151688106,
      "explorer": "https://testnet.bscscan.com/tx/0x1a3da7aecab2c254daafb5bd77d7b22f7272d75f2ab4ec70c7d9ca4876950f4f",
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
        "decryptedValue": true,
        "process": "off-chain FHEVM user-decrypt (Zama relayer, EIP-712)",
        "entitled": [
          "agent",
          "owner"
        ],
        "source": "live agent user-decrypt (agentcap_receipt, opt-in live env)"
      },
      "privacy": "no budget/spent/remaining returned"
    }
  }
}
```
### 21. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "agentcap_receipt",
    "arguments": {
      "paymentId": 46
    }
  }
}
```
### 22. server→client
```json
{
  "jsonrpc": "2.0",
  "id": 11,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"ok\":true,\"found\":true,\"paymentId\":46,\"contract\":\"0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13\",\"txHash\":\"0xb6d11ff458626905732ca745d959c11ced6b35661017eeb6fdc37952ea8b0761\",\"blockNumber\":151688168,\"explorer\":\"https://testnet.bscscan.com/tx/0xb6d11ff458626905732ca745d959c11ced6b35661017eeb6fdc37952ea8b0761\",\"event\":{\"name\":\"PaymentAttempt\",\"topics\":4,\"data\":\"0x\",\"agent\":\"0x39918bd14eccc13abcfebbfc43bc67f2b2fd5c6c\",\"vendor\":\"0xda1c373776c2ce9963a0aa22ada4f597da486e8a\"},\"tx\":{\"status\":\"success\",\"gasUsed\":975516,\"logsInTx\":29},\"okFlag\":{\"decryptedValue\":false,\"process\":\"off-chain FHEVM user-decrypt (Zama relayer, EIP-712)\",\"entitled\":[\"agent\",\"owner\"],\"source\":\"live agent user-decrypt (agentcap_receipt, opt-in live env)\"},\"privacy\":\"no budget/spent/remaining returned\"}"
      }
    ],
    "structuredContent": {
      "ok": true,
      "found": true,
      "paymentId": 46,
      "contract": "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13",
      "txHash": "0xb6d11ff458626905732ca745d959c11ced6b35661017eeb6fdc37952ea8b0761",
      "blockNumber": 151688168,
      "explorer": "https://testnet.bscscan.com/tx/0xb6d11ff458626905732ca745d959c11ced6b35661017eeb6fdc37952ea8b0761",
      "event": {
        "name": "PaymentAttempt",
        "topics": 4,
        "data": "0x",
        "agent": "0x39918bd14eccc13abcfebbfc43bc67f2b2fd5c6c",
        "vendor": "0xda1c373776c2ce9963a0aa22ada4f597da486e8a"
      },
      "tx": {
        "status": "success",
        "gasUsed": 975516,
        "logsInTx": 29
      },
      "okFlag": {
        "decryptedValue": false,
        "process": "off-chain FHEVM user-decrypt (Zama relayer, EIP-712)",
        "entitled": [
          "agent",
          "owner"
        ],
        "source": "live agent user-decrypt (agentcap_receipt, opt-in live env)"
      },
      "privacy": "no budget/spent/remaining returned"
    }
  }
}
```
### 23. client→server
```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "agentcap_pay",
    "arguments": {
      "vendor": "0xCdDF5e0CdE020464C8DBd6BFc9Fcd6707D834d28",
      "amountUsdc": 1,
      "mode": "live"
    }
  }
}
```
### 24. server→client
```json
{
  "jsonrpc": "2.0",
  "id": 12,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"ok\":false,\"error\":\"VendorNotAllowed\",\"mode\":\"live\",\"vendor\":\"0xCdDF5e0CdE020464C8DBd6BFc9Fcd6707D834d28\",\"requestedUsdc\":1,\"txHash\":null,\"note\":\"plaintext allowlist policy refusal (no tx sent, no payment id consumed, no balance read)\"}"
      }
    ],
    "structuredContent": {
      "ok": false,
      "error": "VendorNotAllowed",
      "mode": "live",
      "vendor": "0xCdDF5e0CdE020464C8DBd6BFc9Fcd6707D834d28",
      "requestedUsdc": 1,
      "txHash": null,
      "note": "plaintext allowlist policy refusal (no tx sent, no payment id consumed, no balance read)"
    }
  }
}
```

## Post-run owner check (off-chain user-decrypt, read-only — owner key NOT given to the MCP server)

Straight from chain after the session (block 151688300, chain 97):

| paymentCount | status | epoch | budget | spent | remaining | paymentOk(45) | paymentOk(46) |
|---|---|---|---|---|---|---|---|
| 46 | Active | 2 | $31 | $25 | $6 | true | false |

The $4 MCP pay (#45) moved spent $21 → $25 and remaining $10 → $6; the $15 MCP pay (#46) was clamped to an encrypted $0, so spent/remaining did not move and the epoch stayed Active. The owner key was never passed to the MCP server (only the agent key was).

