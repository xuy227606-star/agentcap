/*
 * AgentCap — live BSC testnet panel (read-only state + Connect Wallet + Live Tx)
 * -----------------------------------------------------------------------------
 * Uses window.AgentCapFhevm (web/fhevm.js). The 3-panel simulation in app.js is
 * separate; nothing here touches the simulation state.
 */
(function (global) {
  "use strict";

  if (typeof document === "undefined") return;

  var F = global.AgentCapFhevm;
  if (!F) return;

  var BSC = F.BSC_TESTNET;
  var UNIT = BSC.unit;
  var liveState = null;
  var connectedRole = null;
  var liveAccountFunded = false;

  function $(id) { return document.getElementById(id); }
  function shortAddr(a) { return a ? a.slice(0, 8) + "…" + a.slice(-6) : "—"; }
  function shortHash(h) { return h ? h.slice(0, 14) + "…" + h.slice(-8) : "—"; }
  function usdc(base) {
    if (base === undefined || base === null) return "—";
    var v = typeof base === "bigint" ? base : BigInt(base);
    var whole = v / UNIT;
    var frac = (v % UNIT).toString().padStart(6, "0").replace(/0+$/, "");
    return "$" + whole.toString() + (frac ? "." + frac : "");
  }

  // ---------------------------------------------------------------------------
  // Log
  // ---------------------------------------------------------------------------

  function log(msg, kind) {
    var el = $("liveLog");
    if (!el) return;
    var line = document.createElement("div");
    line.className = "live-line" + (kind ? " " + kind : "");
    line.textContent = (kind === "err" ? "✗ " : kind === "ok" ? "✓ " : "› ") + msg;
    el.appendChild(line);
    el.scrollTop = el.scrollHeight;
  }

  function logTx(label, r) {
    var el = $("liveLog");
    var line = document.createElement("div");
    line.className = "live-line ok";
    line.appendChild(document.createTextNode("✓ " + label + " · tx " + r.hash + " · block " + r.blockNumber + " · gas " + r.gasUsed + " · "));
    var a = document.createElement("a");
    a.href = r.explorer;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = "BscScan ↗";
    line.appendChild(a);
    if (el) { el.appendChild(line); el.scrollTop = el.scrollHeight; }
  }

  // ---------------------------------------------------------------------------
  // Render helpers (DOM APIs only)
  // ---------------------------------------------------------------------------

  function kv(table, k, v, opts) {
    var tr = document.createElement("tr");
    var td1 = document.createElement("td");
    td1.textContent = k;
    var td2 = document.createElement("td");
    if (opts && opts.code) {
      var c = document.createElement("code");
      c.textContent = v;
      td2.appendChild(c);
    } else if (opts && opts.link) {
      var a = document.createElement("a");
      a.href = opts.link; a.target = "_blank"; a.rel = "noopener";
      a.textContent = v;
      td2.appendChild(a);
    } else {
      td2.textContent = v;
    }
    if (opts && opts.cls) td2.className = opts.cls;
    tr.appendChild(td1);
    tr.appendChild(td2);
    table.appendChild(tr);
  }

  function renderState(st) {
    var body = $("liveStateBody");
    if (!body) return;
    body.textContent = "";
    var rows = [
      ["Chain id", String(st.chainId) + (st.chainId === 97 ? " ✓ (BSC testnet)" : " ✗ wrong chain")],
      ["Block (read)", String(st.blockNumber)],
      ["AgentCap code on-chain", st.codePresent ? "present ✓" : "missing ✗"],
      ["owner()", st.owner],
      ["token()", st.token],
      ["paymentCount()", String(st.paymentCount) + " attempts on chain"],
      ["target agent", st.agent],
      ["isFunded(agent)", String(st.isFunded)],
      ["isAudited(agent)", String(st.isAudited)],
      ["budgetOf(agent) handle", st.budgetHandle],
      ["spentOf(agent) handle", st.spentHandle],
      ["remainingOf(agent) handle", st.remainingHandle],
      ["cUSDCMock.isOperator(owner, AgentCap)", String(st.isOperatorOwnerAgentCap)],
      ["USDCMock.balanceOf(owner)", String(st.usdcBalanceOfOwner) + " base units"],
      ["cUSDCMock.confidentialBalanceOf(owner) handle", st.cUsdcOwnerBalanceHandle],
      ["cUSDCMock.confidentialBalanceOf(agent) handle", st.cUsdcAgentBalanceHandle],
    ];
    rows.forEach(function (r) { kv(body, r[0], r[1]); });
    st.payments.forEach(function (p) {
      kv(body, "PaymentAttempt #" + p.id,
        "agent " + shortAddr(p.agent) + " → vendor " + shortAddr(p.vendor) + " · paymentOkOf handle " + p.okHandle);
    });
  }

  function updateRoleUI() {
    var st = liveState;
    var walletEl = $("liveWallet");
    var hintEl = $("liveRoleHint");
    var acct = F.state.account;
    if (!acct) {
      connectedRole = null;
      if (walletEl) walletEl.textContent = "Not connected — read-only viewer";
      if (hintEl) hintEl.textContent = "Connect a BSC testnet wallet to send live transactions. Read-only live state above works without a wallet.";
    } else {
      if (st && st.owner && acct.toLowerCase() === st.owner.toLowerCase()) connectedRole = "owner";
      else if (liveAccountFunded) connectedRole = "agent";
      else connectedRole = "viewer";
      if (walletEl) walletEl.textContent = "Connected " + shortAddr(acct) + " · role: " + connectedRole.toUpperCase();
      if (hintEl) {
        hintEl.textContent = connectedRole === "owner"
          ? "Owner wallet detected — owner live transactions are enabled."
          : connectedRole === "agent"
            ? "Funded agent wallet detected — encrypted pays are enabled."
            : "This wallet is neither the AgentCap owner nor a funded agent: you can read live state and view the rehearsal txs, but setBudget/pay would revert (NotOwner / NotAssignedAgent).";
      }
    }
    var isOwner = connectedRole === "owner";
    var isAgent = connectedRole === "agent";
    ["btnLvMint", "btnLvApprove", "btnLvWrap", "btnLvSetOperator", "btnLvSetBudget", "btnLvDecrypt", "btnLvPublish"].forEach(function (id) {
      var b = $(id); if (b) b.disabled = !isOwner;
    });
    ["btnLvPay200", "btnLvPay250", "btnLvPay100", "btnLvOkFlags"].forEach(function (id) {
      var b = $(id); if (b) b.disabled = !isAgent;
    });
    var pd = $("btnLvPublicDecrypt");
    if (pd) pd.disabled = !(acct && liveState && liveState.isAudited);
  }

  async function refreshLive() {
    var pill = $("liveStatusPill");
    if (pill) { pill.textContent = "reading chain…"; pill.className = "pill accent"; }
    try {
      var target = ($("liveTargetAgent") && $("liveTargetAgent").value.trim()) || BSC.demoAgent;
      if (!/^0x[0-9a-fA-F]{40}$/.test(target)) throw new Error("target agent is not a valid address: " + target);
      var st = await F.readLiveState(target);
      liveState = st;
      liveAccountFunded = false;
      if (F.state.account) {
        try {
          var S = await F.loadSdk();
          var pc = await F.getPublicClient();
          liveAccountFunded = await pc.readContract({ address: BSC.agentCap, abi: F.AGENTCAP_ABI, functionName: "isFunded", args: [F.state.account] });
        } catch (e) { liveAccountFunded = false; }
      }
      renderState(st);
      if (pill) { pill.textContent = "Live · block " + st.blockNumber + " · paymentCount " + st.paymentCount; pill.className = "pill ok"; }
      updateRoleUI();
      return st;
    } catch (e) {
      if (pill) { pill.textContent = "read failed"; pill.className = "pill danger"; }
      log("live state read failed: " + (e.shortMessage || e.message), "err");
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  async function runAction(label, fn) {
    log(label + " …");
    try {
      var res = await fn();
      if (res && res.hash) logTx(label, res);
      else log(label + " → " + JSON.stringify(res, function (k, v) { return typeof v === "bigint" ? v.toString() : v; }), "ok");
      await refreshLive();
      return res;
    } catch (e) {
      var msg = e && (e.shortMessage || e.message) ? (e.shortMessage || e.message) : String(e);
      log(label + " failed: " + msg, "err");
      return null;
    }
  }

  async function connect() {
    log("connect wallet …");
    try {
      var c = await F.connectWallet();
      log("connected " + c.address, "ok");
      await F.createFhevmInstance();
      log("Zama SDK instance created (relayer " + BSC.relayerUrl + ", web transport, main-thread encrypt)", "ok");
      await refreshLive();
    } catch (e) {
      log("connect failed: " + (e.shortMessage || e.message || String(e)), "err");
    }
  }

  function targetAgent() {
    var v = ($("liveTargetAgent") && $("liveTargetAgent").value.trim()) || BSC.demoAgent;
    if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error("invalid agent address");
    return v;
  }

  function bind() {
    var on = function (id, fn) { var el = $(id); if (el) el.addEventListener("click", fn); };
    on("btnLiveConnect", connect);
    on("btnLiveRefresh", function () { refreshLive(); });

    // Owner flow
    on("btnLvMint", function () { runAction("mint 1,000 USDCMock → me", function () { return F.txUsdcMint(1000n * UNIT); }); });
    on("btnLvApprove", function () { runAction("approve cUSDCMock for 1,000 USDCMock", function () { return F.txUsdcApprove(1000n * UNIT); }); });
    on("btnLvWrap", function () { runAction("wrap 1,000 USDCMock → cUSDCMock", function () { return F.txCusdcWrap(1000n * UNIT); }); });
    on("btnLvSetOperator", function () {
      var until = BigInt(Math.floor(Date.now() / 1000) + 30 * 24 * 3600);
      runAction("cUSDCMock.setOperator(AgentCap, +30d)", function () { return F.txCusdcSetOperator(until); });
    });
    on("btnLvSetBudget", function () {
      var agent;
      try { agent = targetAgent(); } catch (e) { log(e.message, "err"); return; }
      runAction("setBudget(" + shortAddr(agent) + ", enc $500) — encrypting…", function () { return F.txSetBudget(agent, 500n * UNIT); });
    });
    on("btnLvDecrypt", function () {
      var agent;
      try { agent = targetAgent(); } catch (e) { log(e.message, "err"); return; }
      log("owner user-decrypt (EIP-712) of budget / spent / remaining …");
      F.decryptOwnerState(agent).then(function (r) {
        log("owner decrypt → budget " + usdc(r.budget) + " · spent " + usdc(r.spent) + " · remaining " + usdc(r.remaining) +
            " (base units " + String(r.budget) + " / " + String(r.spent) + " / " + String(r.remaining) + ")", "ok");
      }).catch(function (e) {
        log("owner decrypt failed: " + (e.shortMessage || e.message || String(e)), "err");
      });
    });
    on("btnLvPublish", function () {
      var agent;
      try { agent = targetAgent(); } catch (e) { log(e.message, "err"); return; }
      runAction("publishAudit(" + shortAddr(agent) + ") — irreversible", function () { return F.txPublishAudit(agent); });
    });

    // Agent flow
    on("btnLvPay200", function () { runAction("agent pay $200 → Vendor A — encrypting…", function () { return F.txPay(BSC.vendors.vendorA, 200n * UNIT); }); });
    on("btnLvPay250", function () { runAction("agent pay $250 → Vendor B — encrypting…", function () { return F.txPay(BSC.vendors.vendorB, 250n * UNIT); }); });
    on("btnLvPay100", function () { runAction("agent pay $100 → Vendor C — encrypting…", function () { return F.txPay(BSC.vendors.vendorC, 100n * UNIT); }); });
    on("btnLvOkFlags", function () {
      log("agent user-decrypt of paymentOkOf flags …");
      (async function () {
        try {
          var st = await F.readLiveState(BSC.demoAgent);
          var n = Number(st.paymentCount);
          if (n === 0) { log("no payment attempts on chain yet", "err"); return; }
          var ids = [];
          for (var i = Math.max(1, n - 2); i <= n; i++) ids.push(i);
          var res = await F.decryptPaymentOk(ids);
          log("agent decrypt → " + res.map(function (r) { return "paymentOkOf(" + r.id + ")=" + String(r.ok); }).join(" · "), "ok");
        } catch (e) {
          log("agent decrypt failed: " + (e.shortMessage || e.message || String(e)), "err");
        }
      })();
    });
    on("btnLvPublicDecrypt", function () {
      if (!liveState) { log("refresh live state first", "err"); return; }
      log("public decrypt remainingOf(agent) as anyone …");
      (async function () {
        try {
          var sdk = await F.getSdk();
          var v = await F.decryptPublic(sdk, liveState.remainingHandle);
          log("public decrypt → remaining = " + String(v) + " base units = " + usdc(v), "ok");
        } catch (e) {
          log("public decrypt failed (only works after publishAudit): " + (e.shortMessage || e.message || String(e)), "err");
        }
      })();
    });
    on("liveTargetAgentChange", function () { refreshLive(); });
    var inp = $("liveTargetAgent");
    if (inp) inp.addEventListener("change", function () { refreshLive(); });
  }

  // ---------------------------------------------------------------------------
  // Rehearsal evidence (web/evidence.json)
  // ---------------------------------------------------------------------------

  var STEP_LABELS = {
    usdc_mint_1000: "USDCMock.mint(owner, 1000)",
    usdc_approve_1000: "USDCMock.approve(cUSDCMock, 1000)",
    cusdc_wrap_1000: "cUSDCMock.wrap(owner, 1000)",
    cusdc_setOperator_agentcap: "cUSDCMock.setOperator(AgentCap, +30d)",
    "fund_agent_0.01_tbnb": "0.01 tBNB → agent (gas)",
    setBudget_500: "AgentCap.setBudget(agent, enc 500)",
    pay_vendorA_200: "AgentCap.pay(vendorA, enc 200) → ok",
    pay_vendorB_250: "AgentCap.pay(vendorB, enc 250) → ok",
    pay_vendorC_100_clamped: "AgentCap.pay(vendorC, enc 100) → clamped to 0",
    publishAudit: "AgentCap.publishAudit(agent)",
  };

  function renderRehearsal(ev) {
    var body = $("rehearsalBody");
    if (!body) return;
    body.textContent = "";
    Object.keys(ev.steps).forEach(function (key) {
      var s = ev.steps[key];
      var tr = document.createElement("tr");
      var td1 = document.createElement("td");
      td1.textContent = STEP_LABELS[key] || key;
      var td2 = document.createElement("td");
      var a = document.createElement("a");
      a.href = s.explorer; a.target = "_blank"; a.rel = "noopener";
      a.textContent = shortHash(s.hash) + " ↗";
      a.title = s.hash;
      td2.appendChild(a);
      var td3 = document.createElement("td");
      td3.textContent = (s.blockNumber || "—") + " · gas " + (s.gasUsed || "—");
      var td4 = document.createElement("td");
      td4.textContent = s.role || "—";
      tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3); tr.appendChild(td4);
      body.appendChild(tr);
    });
    var d = ev.decrypts;
    var lines = [
      "owner user-decrypt → budget " + usdc(d.owner.budget) + " · spent " + usdc(d.owner.spent) + " · remaining " + usdc(d.owner.remaining) +
        " · ok flags [" + d.owner.paymentOk1 + ", " + d.owner.paymentOk2 + ", " + d.owner.paymentOk3 + "]",
      "agent user-decrypt → ok flags [" + d.agent.paymentOk1 + ", " + d.agent.paymentOk2 + ", " + d.agent.paymentOk3 + "] (budget/remaining not decryptable by agent)",
      "agent decrypt remaining → denied (" + d.agentDenied.error + ")",
      "stranger decrypt remaining → denied (" + d.strangerDenied.error + ")",
      "pre-audit public decrypt → denied (" + d.preAuditPublicDecrypt.error + ")",
      "after publishAudit, anyone public-decrypts remaining → " + usdc(ev.audit.publicDecryptValue) + " (base " + ev.audit.publicDecryptValue + ")",
      "PaymentAttempt logs on all 3 pays: 4 topics, data 0x (identical shape for approved and clamped)",
    ];
    var ul = $("rehearsalDecrypts");
    if (ul) {
      ul.textContent = "";
      lines.forEach(function (t) { var li = document.createElement("li"); li.textContent = t; ul.appendChild(li); });
    }
  }

  function loadEvidence() {
    if (typeof fetch !== "function") return;
    fetch("./evidence.json", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(renderRehearsal)
      .catch(function (e) { log("evidence.json not loaded: " + e.message, "err"); });
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  bind();
  loadEvidence();
  var inp = $("liveTargetAgent");
  if (inp && !inp.value) inp.value = BSC.demoAgent;
  // Kick off a read-only refresh shortly after first paint (lazy-loads the SDK bundle for viem).
  setTimeout(function () { refreshLive(); }, 300);
})(typeof window !== "undefined" ? window : this);
