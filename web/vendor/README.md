# web/vendor — browser SDK bundle

`agentcap-sdk.bundle.js` is a pre-built browser IIFE that exposes `window.AgentCapSdk`:

```js
window.AgentCapSdk = { ZamaSDK, createConfig, web, bscTestnet, viem }
```

It bundles, unmodified:

| Package | Version | License |
|---|---|---|
| `@zama-fhe/sdk` (incl. transitive `@fhevm/sdk`) | `3.9.2` | BSD-3-Clause-Clear |
| `viem` | `2.41.2` | MIT |

It is vendored so the GitHub Pages demo can `encrypt` (`euint64`) and `user-decrypt` through the
Zama relayer (`https://relayer.testnet.zama.org`) on BNB Smart Chain testnet (chain 97) with no
CDN and no build step. `web/fhevm.js` lazy-loads this file on the first live action.

## Rebuild

```bash
mkdir -p /tmp/agentcap-sdk && cd /tmp/agentcap-sdk
cat > package.json <<'EOF'
{ "name": "agentcap-sdk-build", "private": true, "type": "module",
  "dependencies": { "@zama-fhe/sdk": "3.9.2", "viem": "2.41.2", "esbuild": "0.25.12" } }
EOF
npm install --no-audit --no-fund
cat > entry.js <<'EOF'
import { ZamaSDK } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/viem";
import { web } from "@zama-fhe/sdk/web";
import { bscTestnet } from "@zama-fhe/sdk/chains";
import * as viem from "viem";
window.AgentCapSdk = { ZamaSDK, createConfig, web, bscTestnet, viem };
EOF
npx esbuild entry.js --bundle --format=iife --target=es2022 --platform=browser \
  --external:node:url --external:node:fs --external:node:buffer \
  --minify --legal-comments=none --outfile=agentcap-sdk.bundle.js
```

The `node:*` externals are only referenced from Node-only code paths inside `@fhevm/sdk`
(`wasmBaseUrl.js`); they are never executed in the browser.

## Notes for the live page

- `web({ offloadEncrypt: false })` is used: GitHub Pages cannot send the COOP/COEP headers that
  SharedArrayBuffer-based multi-threaded TFHE needs, so encryption runs single-threaded on the
  main thread (~15 s per encrypted input).
- Encrypted-input type for every AgentCap amount is `euint64`; cUSDCMock uses 6 decimals
  ($500 = `500000000n`).
- Testnet gas: legacy `gasPrice = 100000000` (0.1 gwei). The RPC rejects the default 1-wei
  EIP-1559 tip (`gas tip cap 1, minimum needed 100000000`).
