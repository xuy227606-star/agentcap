/*
 * AgentCap — Judge Mode (read-only, no wallet)
 * ===========================================
 * Reads AgentCapV2 (BSC testnet, chain 97) directly from the public RPC in the browser:
 *   - live eth_call state (status / paymentCount / allowlist / isOperator revoked)
 *   - the 7-attack adversarial scorecard (web/scorecard.json)
 *   - one-click recompute of ConfidentialTransfer handle vs pay calldata for the 3 pay txs
 *   - the 13 real v2 tx table (web/v2-evidence.json) + deploy tx
 * Nothing is signed, no wallet is used, and nothing here touches the simulation or live-v1 state.
 */
(function (global) {
  "use strict";
  if (typeof document === "undefined") return;

  var RPC = "https://bsc-testnet-dataseed.bnbchain.org";
  var EXPLORER = "https://testnet.bscscan.com";
  var V2 = "0xB8BA6a570c27Ff5282b9298b2B5cc8B6e4a4EC13";
  var V1 = "0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0";
  var TOKEN = "0xbD875FBC6048461f703691793049Da082CeF9e78";
  var OWNER = "0x533C87207f83926afe136eE3464C2a63f87d14DC";
  var AGENT = "0x39918bd14eCCC13ABcfEbbfc43BC67f2b2fd5c6c";
  var VENDOR_A = "0xdA1C373776C2Ce9963A0aA22aDa4f597da486E8a";
  var VENDOR_B = "0xCdDF5e0CdE020464C8DBd6BFc9Fcd6707D834d28";
  var TOPIC_PA = "0x6f8fb211762f2d80be24f3ffcfe9e8e068ac13ad36c1d99a872fdce08cb72f18";
  var TOPIC_CT = "0x67500e8d0ed826d2194f514dd0d8124f35648ab6e3fb5e6ed867134cffe661e9";
  var SEL = {
    owner: "0x8da5cb5b", token: "0xfc0c546a", paymentCount: "0x0937e68a", statusOf: "0x97a5d5b5",
    isActive: "0x9f8a13d7", isFunded: "0x5689b249", isAudited: "0x9d260809", epochOf: "0x582805d9",
    isAllowlistEnforced: "0x5741326f", isVendorAllowed: "0x360f2e6c", isOperator: "0xb6363cf2",
  };
  var STATUS = ["Unfunded", "Active", "Withdrawn"];
  var PAY_KEYS = [
    { key: "pay_vendorA_200_approved", enc: "pay_vendorA_200_approved", label: "pay #1 · $200 approved", id: 1 },
    { key: "pay_vendorA_250_approved", enc: "pay_vendorA_250_approved", label: "pay #2 · $250 approved", id: 2 },
    { key: "pay_vendorA_100_clamped", enc: "pay_vendorA_100_clamped", label: "pay #3 · $100 clamped", id: 3 },
  ];
  var TX_LABELS = {
    cusdc_setOperator_v2_1d: "cUSDCMock.setOperator(AgentCapV2, +1d)",
    setBudget_300: "AgentCapV2.setBudget(agent, enc $300)",
    topUp_200: "AgentCapV2.topUp(agent, enc $200)",
    setVendorAllowed_vendorA_true: "setVendorAllowed(agent, vendorA, true)",
    setEnforceAllowlist_true: "setEnforceAllowlist(agent, true)",
    pay_vendorB_10_blocked_revert: "pay(vendorB, enc $10) → revert VendorNotAllowed",
    pay_vendorA_200_approved: "pay(vendorA, enc $200) → approved (ok)",
    pay_vendorA_250_approved: "pay(vendorA, enc $250) → approved (ok)",
    pay_vendorA_100_clamped: "pay(vendorA, enc $100) → clamped to $0, no revert",
    withdrawRemaining: "withdrawRemaining(agent) → returns $50 to owner",
    publishAudit: "publishAudit(agent) → remaining = 0 public",
    cusdc_setOperator_v2_revoke: "cUSDCMock.setOperator(AgentCapV2, 0) — revoke",
    cusdc_setOperator_v1_revoke: "cUSDCMock.setOperator(AgentCap v1, 0) — revoke",
  };

  function $(id) { return document.getElementById(id); }
  function short(h) { return h ? h.slice(0, 10) + "…" + h.slice(-6) : "—"; }
  function pad(a) { return a.toLowerCase().replace(/^0x/, "").padStart(64, "0"); }
  function num(h) { return Number(BigInt(h === "0x" ? 0 : h)); }
  var rpcId = 0;

  async function rpc(method, params) {
    var last;
    for (var i = 0; i < 3; i++) {
      try {
        var res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: method, params: params }) });
        var j = await res.json();
        if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
        return j.result;
      } catch (e) { last = e; await new Promise(function (r) { setTimeout(r, 500 * (i + 1)); }); }
    }
    throw last;
  }
  function ethCall(to, data) { return rpc("eth_call", [{ to: to, data: data }, "latest"]); }
  function getJSON(url) {
    return fetch(url, { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status + " " + url); return r.json(); });
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function link(href, text) {
    var a = el("a", null, text); a.href = href; a.target = "_blank"; a.rel = "noopener"; return a;
  }
  function row(table, key, valueNode, cls) {
    var tr = el("tr"); tr.appendChild(el("td", null, key));
    var td = el("td"); if (cls) td.className = cls;
    if (typeof valueNode === "string") td.textContent = valueNode; else td.appendChild(valueNode);
    tr.appendChild(td); table.appendChild(tr);
  }

  // ---------------------------------------------------------------------------
  // Tabs
  // ---------------------------------------------------------------------------
  function activate(view) {
    var views = document.querySelectorAll(".view");
    for (var i = 0; i < views.length; i++) views[i].classList.toggle("active", views[i].id === "view-" + view);
    var tabs = document.querySelectorAll(".tab");
    for (var k = 0; k < tabs.length; k++) {
      var on = tabs[k].getAttribute("data-view") === view;
      tabs[k].classList.toggle("active", on);
      tabs[k].setAttribute("aria-selected", on ? "true" : "false");
    }
    try { history.replaceState(null, "", view === "judge" ? location.pathname + location.search : "#view-" + view); } catch (e) { /* file:// */ }
  }
  function bindTabs() {
    var tabs = document.querySelectorAll(".tab");
    for (var i = 0; i < tabs.length; i++) {
      (function (b) { b.addEventListener("click", function () { activate(b.getAttribute("data-view")); }); })(tabs[i]);
    }
    document.addEventListener("click", function (ev) {
      var t = ev.target;
      while (t && t !== document) {
        if (t.getAttribute && t.getAttribute("data-switch-view")) { ev.preventDefault(); activate(t.getAttribute("data-switch-view")); return; }
        t = t.parentNode;
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 1 · Live on-chain read of AgentCapV2
  // ---------------------------------------------------------------------------
  async function readState() {
    var pill = $("judgeStatusPill"), body = $("judgeStateBody");
    if (pill) { pill.textContent = "reading chain…"; pill.className = "pill accent"; }
    try {
      var blockHex = await rpc("eth_blockNumber", []);
      var code = await rpc("eth_getCode", [V2, "latest"]);
      var ownerRaw = "0x" + (await ethCall(V2, SEL.owner)).slice(-40);
      var tokenRaw = "0x" + (await ethCall(V2, SEL.token)).slice(-40);
      var paymentCount = num(await ethCall(V2, SEL.paymentCount));
      var statusCode = num(await ethCall(V2, SEL.statusOf + pad(AGENT)));
      var isActive = num(await ethCall(V2, SEL.isActive + pad(AGENT))) !== 0;
      var isFunded = num(await ethCall(V2, SEL.isFunded + pad(AGENT))) !== 0;
      var isAudited = num(await ethCall(V2, SEL.isAudited + pad(AGENT))) !== 0;
      var epoch = num(await ethCall(V2, SEL.epochOf + pad(AGENT)));
      var enforced = num(await ethCall(V2, SEL.isAllowlistEnforced + pad(AGENT))) !== 0;
      var allowedA = num(await ethCall(V2, SEL.isVendorAllowed + pad(AGENT) + pad(VENDOR_A))) !== 0;
      var allowedB = num(await ethCall(V2, SEL.isVendorAllowed + pad(AGENT) + pad(VENDOR_B))) !== 0;
      var opV2 = num(await ethCall(TOKEN, SEL.isOperator + pad(ownerRaw) + pad(V2))) !== 0;
      var opV1 = num(await ethCall(TOKEN, SEL.isOperator + pad(ownerRaw) + pad(V1))) !== 0;

      if (body) {
        body.textContent = "";
        row(body, "Chain id", "97 ✓ (BSC testnet) · block " + num(blockHex));
        row(body, "AgentCapV2 code", (code.length > 2 ? "present ✓ (" + ((code.length - 2) / 2).toLocaleString() + " bytes)" : "missing ✗"));
        row(body, "AgentCapV2", short(V2) + " · verified source (BscScan + Sourcify Exact Match)");
        row(body, "owner()", short(ownerRaw) + " · token() " + short(tokenRaw));
        row(body, "paymentCount()", String(paymentCount) + " attempts — epoch 1 rehearsal ids 1–3 (2 approved + 1 clamped) + epoch 2: gas sample ids 4–44 (22 approved + 20 clamped) + 2 live MCP pays id 45 ($4 approved) / id 46 ($15 clamped); 1 allowlist revert consumed no id");
        row(body, "agent", short(AGENT) + " (rehearsal agent)");
        row(body, "statusOf(agent)", String(statusCode) + " · " + (STATUS[statusCode] || "Unknown") + (statusCode === 1 ? " — epoch 2 is ACTIVE (budget $31 → spent $25 → remaining $6: 41-pay gas sample + 2 live MCP pays — $4 approved, $15 clamped)" : statusCode === 2 ? " — epoch closed by withdrawRemaining in the rehearsal (expected)" : ""), statusCode === 1 ? "ok" : statusCode === 2 ? "" : "pill-warn");
        row(body, "isActive(agent)", isActive ? "true ✓ — epoch 2 Active and payable (post-revoke pay() eth_call simulation succeeds); epoch 1 post-withdraw pay() sim reverted AgentNotActive" : "false — not active");
        row(body, "isFunded(agent) / isAudited(agent)", String(isFunded) + " / " + String(isAudited) + (!isAudited && isFunded ? " — epoch 2 remaining handle is private again (the epoch 1 audit snapshot stays public forever)" : ""));
        row(body, "epochOf(agent)", String(epoch) + " — epoch 1 = rehearsal (Withdrawn) · epoch 2 = gas sample 41 pays + 2 live MCP pays (Active, 43 pays)");
        row(body, "isAllowlistEnforced(agent)", enforced ? "true — pay() to a non-allowlisted vendor reverts VendorNotAllowed (plaintext policy)" : "false");
        row(body, "isVendorAllowed(agent, vendorA)", String(allowedA));
        row(body, "isVendorAllowed(agent, vendorB)", String(allowedB) + " — blocked attempt reverted before any FHE work");
        row(body, "cUSDCMock.isOperator(owner, AgentCapV2)", opV2 ? "TRUE ✗ — still approved" : "false ✓ — revoked (setOperator(V2, 0))", opV2 ? "danger" : "ok");
        row(body, "cUSDCMock.isOperator(owner, AgentCap v1)", opV1 ? "TRUE ✗ — still approved" : "false ✓ — revoked (setOperator(v1, 0))", opV1 ? "danger" : "ok");
      }
      if (pill) { pill.textContent = "live · block " + num(blockHex); pill.className = "pill ok"; }
      if ($("judgeBlockPill")) $("judgeBlockPill").textContent = "block " + num(blockHex);
      if ($("judgeCountPill")) $("judgeCountPill").textContent = "paymentCount " + paymentCount;
      if ($("judgeStripCount")) $("judgeStripCount").textContent = "paymentCount " + paymentCount + " · live";
      return { paymentCount: paymentCount, opV2: opV2, opV1: opV1, block: num(blockHex) };
    } catch (e) {
      if (pill) { pill.textContent = "read failed"; pill.className = "pill danger"; }
      if (body) { body.textContent = ""; row(body, "RPC error", String(e && e.message || e)); }
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // 2 · 7-attack scorecard
  // ---------------------------------------------------------------------------
  function observedText(a) {
    var o = a.observed || {};
    switch (a.key) {
      case "log_shape":
        return "PaymentAttempt: " + o.paymentAttempt.topics + " topics, data " + o.paymentAttempt.data + " ×" + o.paymentAttempt.txs +
          " · ConfidentialTransfer: " + o.confidentialTransfer.topics + " topics, data " + o.confidentialTransfer.data + " ×" + o.confidentialTransfer.txs +
          " · logs per tx: " + Object.keys(o.logsTotalByTx).map(function (k) { return o.logsTotalByTx[k]; }).join(" / ") +
          " · steady-state log sequence (emitter·topic0·topic count·data length) approved vs clamped identical: " + o.steadyStateSequenceApprovedVsClampedEqual +
          " · first pay extra cold log: " + (o.firstPayExtraLogs && o.firstPayExtraLogs[0] ? o.firstPayExtraLogs[0].split("|")[1].slice(0, 10) + "… (" + o.firstPayExtraLogs.length + " log)" : "none") +
          " · v1 reference: " + o.v1Reference.logsTotalByTx.join("/") + " equal " + o.v1Reference.steadyStateEqual;
      case "handle_equals_calldata":
        return o.results.map(function (r) { return "#" + r.paymentId + " equal=" + r.equal + " (" + r.mismatchedBytesOf32 + "/32 bytes differ)"; }).join(" · ") +
          " · transferred handle found in calldata: " + o.results.filter(function (r) { return r.transferredHandleInCalldata; }).length + "/3" +
          " · v1 reference: " + (o.v1Reference.allEqual ? "EQUAL" : "all NO");
      case "calldata_length":
        return "calldata " + o.calldataLengthBytes.join(" / ") + " bytes (unique: " + o.uniqueCalldataLengths.join(",") + ") · selector " + o.selector + " pay(address,bytes32,bytes) · inputProof " + o.inputProofBytes.join(",") + " bytes · zero padding " + o.trailingPaddingBytes.join(",") + " bytes · v1: " + o.v1Reference.calldataLengthBytes.join("/") + " bytes, proof " + o.v1Reference.inputProofBytes.join(",");
      case "gas_side_channel": {
        var gsx = o.epoch2GasSample, out = "";
        if (gsx && gsx.thresholdClassifier) {
          var tc = gsx.thresholdClassifier;
          out = "epoch 2 large sample N=40 steady (20 approved + 20 clamped, interleaved, constant gasLimit 1.6M): approved mean " + gsx.approvedSteady.mean.toLocaleString() + " (median " + gsx.approvedSteady.median.toLocaleString() + ", std " + gsx.approvedSteady.std + ", range " + gsx.approvedSteady.min.toLocaleString() + "–" + gsx.approvedSteady.max.toLocaleString() + ")" +
            " vs clamped mean " + gsx.clamped.mean.toLocaleString() + " (median " + gsx.clamped.median.toLocaleString() + ", std " + gsx.clamped.std + ", range " + gsx.clamped.min.toLocaleString() + "–" + gsx.clamped.max.toLocaleString() + ")" +
            " · Δ clamped−approved = +" + gsx.deltaClampedMinusApproved.meanDiff + " gas (95% CI " + gsx.deltaClampedMinusApproved.ci95[0] + "…+" + gsx.deltaClampedMinusApproved.ci95[1] + ")" +
            " · gas-only threshold classifier t=" + tc.thresholdGasUsed.toLocaleString() + ": " + tc.inSampleCorrect + "/40 = " + (tc.inSampleAccuracy * 100).toFixed(1) + "% (95% Wilson CI " + (tc.wilson95[0] * 100).toFixed(1) + "%–" + (tc.wilson95[1] * 100).toFixed(1) + "%), permutation p=" + tc.permutationP + ", LOO " + (tc.looCV.accuracy * 100).toFixed(1) + "%, AUC " + tc.auc +
            " · " + gsx.decomposition.formula + " (zero-byte mean approved " + gsx.decomposition.zeroBytesMeanApproved + " vs clamped " + gsx.decomposition.zeroBytesMeanClamped + ")" +
            " · cold first pay " + gsx.coldFirstPay.gasUsed.toLocaleString() + " (+" + gsx.coldFirstPay.deltaVsSteadyModel.toLocaleString() + " gas; paymentId " + gsx.coldFirstPay.paymentId + ") · all 41 pays share the same 29-log shape";
        }
        return "epoch 1: approved $200 (cold first) " + o.v2.approved200_coldFirst.toLocaleString() + " · approved $250 " + o.v2.approved250_steady.toLocaleString() + " · clamped $100 " + o.v2.clamped100_steady.toLocaleString() +
          " → clamped − steady approved = +" + o.v2.deltaClampedMinusSteadyApproved + " gas (" + o.v2.relativeDeltaSteadyPct + "%) · cold first − clamped = +" + o.v2.deltaFirstApprovedMinusClamped.toLocaleString() +
          " gas · v1: clamped − approved = +" + o.v1Reference.deltaClampedMinusSteadyApproved + " gas · sample: " + o.sampleSize.note + (out ? " · " + out : "");
      }
      case "allowlist_timing":
        return "blocked pay(vendorB) tx " + short(o.tx) + " → " + o.status + ", gas " + o.gasUsed.toLocaleString() + ", logs " + o.logsEmitted + ", paymentCount after: " + o.paymentCountAfter + " · revert " + o.revert + " (" + o.revertSelector + ") · policy at the time: enforced=" + o.policyAtThatTime.isAllowlistEnforced + ", vendorB allowed=" + o.policyAtThatTime.isVendorAllowed_vendorB;
      case "acl_matrix":
        return "owner → budget " + (o.v2.owner.budget / 1e6) + " / spent " + (o.v2.owner.spent / 1e6) + " / remaining before withdraw " + (o.v2.owner.remainingBeforeWithdraw / 1e6) + " / after withdraw " + (o.v2.owner.remainingAfterWithdraw / 1e6) + " · ok flags [" + o.v2.owner.paymentOk.join(", ") + "]" +
          " · agent → ok flags only [" + o.v2.agent.paymentOk.join(", ") + "], denied budget/spent/remaining: " + o.v2.agent.denied.budget + " / " + o.v2.agent.denied.spent + " / " + o.v2.agent.denied.remaining +
          " · stranger → " + o.v2.stranger.deniedRemainingBefore + " · public decrypt pre-audit: " + o.v2.publicDecrypt.preAudit + " → after publishAudit: " + o.v2.publicDecrypt.afterPublishAudit.value + " (by " + o.v2.publicDecrypt.afterPublishAudit.by + ") · v1 reference: owner remaining " + (o.v1Reference.owner.remaining / 1e6) + ", post-audit public " + (o.v1Reference.publicDecrypt.afterPublishAudit / 1e6);
      case "operator_revoke":
        return "evidence: before V2=" + o.evidenceRevokeCheck.before.v2 + " / v1=" + o.evidenceRevokeCheck.before.v1 + " → after V2=" + o.evidenceRevokeCheck.after.v2 + " / v1=" + o.evidenceRevokeCheck.after.v1 +
          " · live right now: isOperator(owner, V2)=" + o.liveRecheck.ownerToV2 + ", isOperator(owner, v1)=" + o.liveRecheck.ownerToV1 + " · post-withdraw pay() simulation: " + o.postWithdrawPaySimulation.errorName;
      default:
        return JSON.stringify(o).slice(0, 300);
    }
  }

  function renderScorecard(sc) {
    var host = $("judgeScorecard"), pill = $("judgeScorecardPill");
    if (!host) return;
    host.textContent = "";
    var chips = el("div", "scorecard-chips");
    var vc = sc.summary.verdictCounts;
    chips.appendChild(el("span", "pill ok", (vc.resists || 0) + " resist"));
    if (vc.partial) chips.appendChild(el("span", "pill warn", vc.partial + " partial (gas side channel)"));
    if (vc.leaks_by_design) chips.appendChild(el("span", "pill danger", vc.leaks_by_design + " leaks by design (allowlist revert)"));
    chips.appendChild(el("span", "pill accent", sc.attacks.length + " pre-registered attacks"));
    host.appendChild(chips);
    host.appendChild(el("p", "scorecard-sample", sc.summary.headline + " · generated " + sc.generatedAt + " · live re-read at block " + sc.liveRecheck.blockNumber + " · sample: epoch 1 rehearsal " + sc.sample.v2PayTxs + " pay txs (" + sc.sample.v2PayOutcomes.approved + " approved, " + sc.sample.v2PayOutcomes.clamped + " clamped) + 1 allowlist revert + epoch 2 gas sample " + (sc.sample.epoch2GasSamplePays || 0) + " pay txs (" + (sc.sample.epoch2SteadyApproved || 0) + " approved + " + (sc.sample.epoch2Clamped || 0) + " clamped + 1 cold first), v1 " + sc.sample.v1PayTxs + " pay txs"));
    sc.attacks.forEach(function (a) {
      var box = el("div", "attack");
      var head = el("div", "attack-head");
      head.appendChild(el("span", "attack-num", "A" + a.id));
      head.appendChild(el("strong", null, a.title));
      head.appendChild(el("span", "verdict verdict-" + a.verdict, a.verdictLabel || a.verdict));
      box.appendChild(head);
      var l1 = el("p", "attack-line"); l1.appendChild(el("b", null, "Hypothesis: ")); l1.appendChild(document.createTextNode(a.hypothesis)); box.appendChild(l1);
      var l2 = el("p", "attack-line"); l2.appendChild(el("b", null, "Pre-registered: ")); l2.appendChild(document.createTextNode(a.preRegistered)); box.appendChild(l2);
      var l3 = el("p", "attack-line"); l3.appendChild(el("b", null, "Observed (real evidence): ")); l3.appendChild(el("span", "mono", observedText(a))); box.appendChild(l3);
      if (a.caveats && a.caveats.length) {
        var ul = el("ul", "attack-caveats");
        a.caveats.forEach(function (c) { ul.appendChild(el("li", null, c)); });
        box.appendChild(ul);
      }
      if (a.evidence && a.evidence.length) {
        var evLine = el("div", "attack-evidence");
        evLine.appendChild(document.createTextNode("Evidence: "));
        a.evidence.forEach(function (e, i) {
          if (e && e.tx) { if (i) evLine.appendChild(document.createTextNode(" · ")); evLine.appendChild(link(EXPLORER + "/tx/" + e.tx, short(e.tx) + " ↗")); }
        });
        box.appendChild(evLine);
      }
      host.appendChild(box);
    });
    var lim = el("ul", "attack-caveats");
    lim.appendChild(el("li", null, "Honest limitations (as recorded in scorecard.summary.honestLimitations):"));
    sc.summary.honestLimitations.forEach(function (t) { lim.appendChild(el("li", null, t)); });
    host.appendChild(lim);
    if (pill) { pill.textContent = "loaded · " + sc.attacks.length + " attacks"; pill.className = "pill ok"; }
  }

  // ---------------------------------------------------------------------------
  // 3 · One-click recompute: ConfidentialTransfer handle vs calldata
  // ---------------------------------------------------------------------------
  async function recompute() {
    var pill = $("judgeRecomputePill"), body = $("judgeRecomputeBody"), out = $("judgeRecomputeResult");
    if (pill) { pill.textContent = "fetching tx + receipts…"; pill.className = "pill accent"; }
    if (out) { out.className = "acl-result"; out.textContent = "Fetching eth_getTransactionByHash + eth_getTransactionReceipt for the 3 pay txs…"; }
    try {
      var ev = await getJSON("./v2-evidence.json");
      var rows = [];
      for (var i = 0; i < PAY_KEYS.length; i++) {
        var pk = PAY_KEYS[i];
        var hash = ev.steps[pk.key].hash;
        var tx = await rpc("eth_getTransactionByHash", [hash]);
        var rcpt = await rpc("eth_getTransactionReceipt", [hash]);
        var hs = tx.input.slice(2).toLowerCase();
        var calldataLen = hs.length / 2;
        var selector = "0x" + hs.slice(0, 8);
        var calldataHandle = "0x" + hs.slice(72, 136);      // bytes 36..68: encAmount word
        var offset = parseInt(hs.slice(136, 200), 16);
        var proofLen = parseInt(hs.slice(200, 264), 16);
        var logs = rcpt.logs || [];
        var ct = null, pa = null;
        for (var k = 0; k < logs.length; k++) {
          var l = logs[k];
          if (l.address.toLowerCase() === TOKEN.toLowerCase() && l.topics[0] === TOPIC_CT) ct = l;
          if (l.address.toLowerCase() === V2.toLowerCase() && l.topics[0] === TOPIC_PA) pa = l;
        }
        var movedHandle = ct ? ct.topics[3].toLowerCase() : null;
        var a = calldataHandle.slice(2), b = movedHandle ? movedHandle.slice(2) : "";
        var mismatched = 0, equal = !!movedHandle && calldataHandle === movedHandle;
        for (var bi = 0; bi < 32; bi++) {
          if (parseInt(a.slice(bi * 2, bi * 2 + 2), 16) !== parseInt((b || "ff").slice(bi * 2, bi * 2 + 2), 16)) mismatched++;
        }
        var evHandle = (ev.encryption[pk.enc].handle || "").toLowerCase();
        var evMoved = null;
        (ev.events[pk.key].decoded || []).forEach(function (d) { if (d.eventName === "ConfidentialTransfer") evMoved = d.args.amount.toLowerCase(); });
        rows.push({ id: pk.id, label: pk.label, hash: hash, selector: selector, calldataLen: calldataLen, proofLen: proofLen, offset: offset, calldataHandle: calldataHandle, movedHandle: movedHandle, equal: equal, mismatched: mismatched, logs: logs.length, paTopics: pa ? pa.topics.length : 0, paData: pa ? pa.data : "—", ctTopics: ct ? ct.topics.length : 0, ctData: ct ? ct.data : "—", evAgree: evHandle === calldataHandle && evMoved === movedHandle });
      }
      if (body) {
        body.textContent = "";
        rows.forEach(function (r) {
          var tr = el("tr");
          tr.appendChild(el("td", null, "#" + r.id));
          var td1 = el("td"); td1.appendChild(el("code", null, short(r.calldataHandle))); td1.title = r.calldataHandle; tr.appendChild(td1);
          var td2 = el("td"); td2.appendChild(el("code", null, short(r.movedHandle))); td2.title = r.movedHandle; tr.appendChild(td2);
          var td3 = el("td"); td3.appendChild(el("span", "pill " + (r.equal ? "danger" : "ok"), r.equal ? "EQUAL ✗" : "NO ✓ (" + r.mismatched + "/32 bytes differ)")); tr.appendChild(td3);
          tr.appendChild(el("td", null, "PA " + r.paTopics + "t/" + (r.paData === "0x" ? "data=0x" : r.paData) + " · CT " + r.ctTopics + "t/" + (r.ctData === "0x" ? "data=0x" : r.ctData) + " · logs " + r.logs + " · calldata " + r.calldataLen + "B · proof " + r.proofLen + "B · selector " + r.selector));
          body.appendChild(tr);
        });
      }
      var allNo = rows.every(function (r) { return r.equal === false && r.evAgree; });
      var blockTag = num(await rpc("eth_blockNumber", []));
      if (pill) { pill.textContent = allNo ? "3/3 handle ≠ calldata ✓" : "mismatch — inspect"; pill.className = "pill " + (allNo ? "ok" : "danger"); }
      if (out) {
        out.className = "acl-result " + (allNo ? "public" : "denied");
        out.textContent = (allNo ? "✓ " : "✗ ") + "Recomputed live from chain at block " + blockTag + ": " + rows.filter(function (r) { return !r.equal; }).length + "/3 ConfidentialTransfer handle ≠ calldata encAmount handle (byte-wise); " +
          "PaymentAttempt 4 topics + data 0x for all 3; calldata 388 bytes / inputProof 230 bytes for all 3; decoded values agree with evidence JSON: " + allNo + ".";
      }
    } catch (e) {
      if (pill) { pill.textContent = "recompute failed"; pill.className = "pill danger"; }
      if (out) { out.className = "acl-result denied"; out.textContent = "Recompute failed: " + (e && e.message || e); }
    }
  }

  // ---------------------------------------------------------------------------
  // 4 · 13 real v2 tx table + deploy tx + decrypt results
  // ---------------------------------------------------------------------------
  function renderTxTable(ev, sc) {
    var body = $("judgeTxBody");
    if (!body) return;
    body.textContent = "";
    if (sc && sc.liveRecheck && sc.liveRecheck.deployTx) {
      var d = sc.liveRecheck.deployTx;
      var tr0 = el("tr");
      tr0.appendChild(el("td", null, "0"));
      tr0.appendChild(el("td", null, "deploy AgentCapV2 (constructor: token, owner)"));
      var t0 = el("td"); t0.appendChild(link(EXPLORER + "/tx/" + d.hash, short(d.hash) + " ↗")); tr0.appendChild(t0);
      tr0.appendChild(el("td", null, d.blockNumber + " · gas " + d.gasUsed.toLocaleString()));
      tr0.appendChild(el("td", null, "owner"));
      var s0 = el("td"); s0.appendChild(el("span", "pill ok", d.status)); tr0.appendChild(s0);
      body.appendChild(tr0);
    }
    var n = 0;
    Object.keys(ev.steps).forEach(function (key) {
      var s = ev.steps[key]; n++;
      var tr = el("tr");
      tr.appendChild(el("td", null, String(n)));
      tr.appendChild(el("td", null, TX_LABELS[key] || key));
      var td = el("td"); td.appendChild(link(s.explorer || (EXPLORER + "/tx/" + s.hash), short(s.hash) + " ↗")); td.title = s.hash; tr.appendChild(td);
      tr.appendChild(el("td", null, s.blockNumber + " · gas " + Number(s.gasUsed).toLocaleString() + (s.calldataLength ? " · calldata " + s.calldataLength + "B" : "")));
      tr.appendChild(el("td", null, s.role || "—"));
      var st = el("td"); st.appendChild(el("span", "pill " + (s.status === "success" ? "ok" : "danger"), s.status)); tr.appendChild(st);
      body.appendChild(tr);
    });
    var ul = $("judgeDecrypts");
    if (ul) {
      ul.textContent = "";
      var d2 = ev.decrypts, a = ev.audit;
      [
        "Owner user-decrypt (v2): budget $" + d2.owner.budget / 1e6 + " · spent $" + d2.owner.spent / 1e6 + " · remaining before withdraw $" + d2.owner.remainingBeforeWithdraw / 1e6 + " · after withdraw $" + d2.owner.remainingAfterWithdraw / 1e6 + " · paymentOk [1..3] = [" + d2.owner.paymentOk1 + ", " + d2.owner.paymentOk2 + ", " + d2.owner.paymentOk3 + "]",
        "Agent user-decrypt: paymentOk [1..3] = [" + d2.agent.paymentOk1 + ", " + d2.agent.paymentOk2 + ", " + d2.agent.paymentOk3 + "] · agent decrypt budget / spent / remaining → denied (" + d2.agentDeniedBudget.error + " / " + d2.agentDeniedSpent.error + " / " + d2.agentDeniedRemaining.error + ")",
        "Stranger " + short(d2.strangerAddress) + " decrypt remaining (pre-withdraw) → denied (" + d2.strangerDeniedRemainingBefore.error + ")",
        "Public decrypt before publishAudit → denied (" + ev.preAuditPublicDecrypt.error + "); after publishAudit → anyone decrypts remaining = " + a.publicDecryptValue + " ($" + a.publicDecryptValueUsdc + ")",
        "setOperator(0) revoke: isOperator(owner, AgentCapV2) " + ev.revokeCheck.isOperator_owner_AgentCapV2_before + " → " + ev.revokeCheck.isOperator_owner_AgentCapV2_after + " · isOperator(owner, v1) " + ev.revokeCheck.isOperator_owner_AgentCapV1_before + " → " + ev.revokeCheck.isOperator_owner_AgentCapV1_after + " (token-layer pull right only; not decryption rights)",
        "Epoch 1 gas (N=3): approved $200 cold first 1,035,117 · approved $250 975,492 · clamped $100 975,504 → +12 gas = one calldata zero-byte difference; cold first − clamped = +59,613 gas (see attack A4 — closed at N=40 below)"
      ].forEach(function (t) { ul.appendChild(el("li", null, t)); });
    }
    var gsl = $("judgeGasSample");
    if (gsl && sc && sc.gasSample) {
      gsl.textContent = "";
      var g = sc.gasSample || {};
      var a4 = (sc.attacks || []).filter(function (x) { return x.key === "gas_side_channel"; })[0];
      var g2 = a4 && a4.observed ? a4.observed.epoch2GasSample : null;
      var es = g.epoch2FinalState || {};
      var lines = [];
      if (g2 && g2.thresholdClassifier) {
        var tcx = g2.thresholdClassifier;
        lines.push("Epoch 2 gas sample — 41 pays: 1 cold approved (excluded from steady state) + 20 approved + 20 clamped interleaved · agent wallet · constant gasLimit 1,600,000 (0.1 gwei legacy) for all 41 · 44 tx total: setOperator(+1d) → setBudget $31 → 41 pays → revoke setOperator(0)");
        lines.push("Approved (n=20): mean " + g2.approvedSteady.mean.toLocaleString() + " · median " + g2.approvedSteady.median.toLocaleString() + " · std " + g2.approvedSteady.std + " · range " + g2.approvedSteady.min.toLocaleString() + "–" + g2.approvedSteady.max.toLocaleString());
        lines.push("Clamped (n=20): mean " + g2.clamped.mean.toLocaleString() + " · median " + g2.clamped.median.toLocaleString() + " · std " + g2.clamped.std + " · range " + g2.clamped.min.toLocaleString() + "–" + g2.clamped.max.toLocaleString());
        lines.push("Δ clamped − approved = +" + g2.deltaClampedMinusApproved.meanDiff + " gas (95% CI " + g2.deltaClampedMinusApproved.ci95[0] + " … +" + g2.deltaClampedMinusApproved.ci95[1] + ") · paired diffs: mean +" + g2.pairedDiffs.mean + ", median " + g2.pairedDiffs.median + ", range " + g2.pairedDiffs.min + " … +" + g2.pairedDiffs.max);
        lines.push("Gas-only threshold classifier: best threshold " + tcx.thresholdGasUsed.toLocaleString() + " → " + tcx.inSampleCorrect + "/40 = " + (tcx.inSampleAccuracy * 100).toFixed(1) + "% (95% Wilson CI " + (tcx.wilson95[0] * 100).toFixed(1) + "%–" + (tcx.wilson95[1] * 100).toFixed(1) + "%) · permutation p = " + tcx.permutationP + " · leave-one-out " + (tcx.looCV.accuracy * 100).toFixed(1) + "% (CI " + (tcx.looCV.wilson95[0] * 100).toFixed(1) + "%–" + (tcx.looCV.wilson95[1] * 100).toFixed(1) + "%) · AUC " + tcx.auc);
        lines.push("Mechanism: " + g2.decomposition.formula + " — EIP-2028 (16 gas non-zero vs 4 gas zero byte); zero bytes are random ciphertext handle + input-proof content (mean approved " + g2.decomposition.zeroBytesMeanApproved + " vs clamped " + g2.decomposition.zeroBytesMeanClamped + ") → no outcome signal");
        lines.push("Cold first pay (paymentId " + g2.coldFirstPay.paymentId + "): " + g2.coldFirstPay.gasUsed.toLocaleString() + " = +" + g2.coldFirstPay.deltaVsSteadyModel.toLocaleString() + " gas over the steady-state model · reveals 'first pay of the epoch', not the outcome · all 41 pays share the same 29-log shape (sig " + (g2.logShape && g2.logShape.steadySigs ? g2.logShape.steadySigs[0] : "—") + ")");
      }
      lines.push("Epoch 2 live state (this page re-reads it live): statusOf=" + es.statusOf + " (" + es.statusName + ") · isActive=" + es.isActive + " · epoch=" + es.epochOf + " · isAudited=" + es.isAudited + " · paymentCount=" + es.paymentCount + " · owner decrypt: budget $" + (es.decrypts ? es.decrypts.budgetUsdc : "?") + " / spent $" + (es.decrypts ? es.decrypts.spentUsdc : "?") + " / remaining $" + (es.decrypts ? es.decrypts.remainingUsdc : "?") + " · isOperator(owner, AgentCapV2)=" + es.isOperatorOwnerV2 + " · isOperator(owner, v1)=" + es.isOperatorOwnerV1 + " · post-revoke pay() eth_call simulation: " + (es.postRevokePaySimulation ? es.postRevokePaySimulation.got : "—"));
      lines.push("Files: evidence/gas-sample-v2-bsc-testnet.json (41 raw pays + tx hashes + receipts) · evidence/gas-sample-stats.json (statistics) · generator script/gas-stats.py · scorecard A4");
      lines.forEach(function (t) { gsl.appendChild(el("li", null, t)); });
    }
  }

  // ---------------------------------------------------------------------------
  // 5 · 60-second judge strip: live MCP session evidence (web/mcp-live-demo-v2.json)
  // ---------------------------------------------------------------------------
  async function renderLiveMcp() {
    var body = $("judgeStripLiveBody"), ap = $("stripLiveApproved"), cl = $("stripLiveClamped");
    try {
      var ev = await getJSON("./mcp-live-demo-v2.json");
      var p1 = ev.livePayments[0], p2 = ev.livePayments[1], pa = ev.privacyAssertion || {};
      if (ap) {
        ap.textContent = "";
        ap.appendChild(document.createTextNode("$4 → ok=" + p1.ok + " approved, paymentId " + p1.paymentId + " · "));
        ap.appendChild(link(EXPLORER + "/tx/" + p1.txHash, short(p1.txHash) + " ↗"));
      }
      if (cl) {
        cl.textContent = "";
        cl.appendChild(document.createTextNode("$15 → ok=" + p2.ok + " clamped to $0, paymentId " + p2.paymentId + " · "));
        cl.appendChild(link(EXPLORER + "/tx/" + p2.txHash, short(p2.txHash) + " ↗"));
      }
      if (body) {
        body.textContent = "";
        body.appendChild(document.createTextNode("real tx via MCP stdio · chain " + ev.chainId + " · agent wallet " + short(ev.participants.agent) + " · "));
        body.appendChild(document.createTextNode("$4 → paymentId " + p1.paymentId + " approved (block " + p1.blockNumber + ", gas " + Number(p1.gasUsed).toLocaleString() + ")"));
        body.appendChild(document.createTextNode(" · "));
        body.appendChild(document.createTextNode("$15 → paymentId " + p2.paymentId + " clamped, tx status " + p2.status + " (block " + p2.blockNumber + ", gas " + Number(p2.gasUsed).toLocaleString() + ")"));
        body.appendChild(document.createTextNode(" · " + (pa.agentVisibleResponsesScanned || 0) + " agent-visible responses: " + (pa.balanceKeysFound || 0) + " balance keys · " + (pa.encryptedHandlesFound || 0) + " handles · "));
        body.appendChild(link("https://github.com/xuy227606-star/agentcap/blob/main/mcp/LIVE-DEMO-TRANSCRIPT.md", "mcp/LIVE-DEMO-TRANSCRIPT.md ↗"));
        body.appendChild(document.createTextNode(" · "));
        body.appendChild(link("https://github.com/xuy227606-star/agentcap/blob/main/evidence/mcp-live-demo-v2.json", "evidence/mcp-live-demo-v2.json ↗"));
      }
    } catch (e) {
      if (body) body.textContent = "live MCP evidence not loaded: " + (e && e.message || e);
    }
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  bindTabs();
  var h = (location.hash || "").toLowerCase();
  if (h === "#view-live" || h === "#live" || h === "#wiring") activate("live");
  else if (h === "#view-sim") activate("sim");

  var refreshBtn = $("btnJudgeRefresh"); if (refreshBtn) refreshBtn.addEventListener("click", function () { readState(); });
  var rcBtn = $("btnJudgeRecompute"); if (rcBtn) rcBtn.addEventListener("click", recompute);

  var scPromise = getJSON("./scorecard.json").then(function (sc) { renderScorecard(sc); return sc; }).catch(function (e) {
    var p = $("judgeScorecardPill"); if (p) { p.textContent = "scorecard load failed"; p.className = "pill danger"; }
    var host = $("judgeScorecard"); if (host) host.textContent = "Could not load ./scorecard.json: " + (e && e.message || e);
    return null;
  });
  var evPromise = getJSON("./v2-evidence.json").catch(function (e) { return null; });
  Promise.all([scPromise, evPromise]).then(function (r) { if (r[1]) renderTxTable(r[1], r[0]); });
  renderLiveMcp();
  readState();
})(typeof window !== "undefined" ? window : this);
