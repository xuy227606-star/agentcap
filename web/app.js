/*
 * AgentCap — simulation mode UI
 * =============================
 * Interactive 3-panel demo (Owner / Agent / Chain Watcher) that mirrors the AgentCap.sol
 * contract logic in the browser. It is labelled "Simulation mode": local, no wallet, no
 * network. The real BSC testnet contract (0x95230bDf69dFd7Ab66ac362AcdBEFB2dF7E821c0) and
 * real transactions live in the "Live on BSC testnet" section (live.js + fhevm.js).
 *
 * The FHE math simulated here (same as AgentCap.sol):
 *   setBudget: budget = moved (cUSDCMock.confidentialTransferFrom clamps to balance)
 *   pay:       remaining = budget - spent
 *              ok        = (amt <= remaining)
 *              paid      = ok ? amt : 0          <- clamped on ciphertext, never reverts
 *              moved     = cUSDCMock.confidentialTransfer(vendor, paid)   (== paid)
 *              spent    += moved
 *
 * Plaintext ledger values exist only inside this local simulation object so the UI can show
 * "owner-decrypted" values. The Chain Watcher panel renders ONLY transactions/events with
 * addresses and 32-byte handles — never amounts, never an approved/rejected flag.
 */
(function (global) {
  "use strict";

  // -------------------------------------------------------------------------
  // Personas & constants (simulation only)
  // -------------------------------------------------------------------------

  var PERSONA = {
    owner: "0x7e7e5a0c3b1d4f2a9b8c6d5e4f3a2b1c0d9e8f7a",
    agent: "0x4c0d3a9b8e7f6d5c4b3a291807f6e5d4c3b2a190",
    watcher: "0x9f3e4c5b6a798817263544536271809f8e7d6c5b",
    agentCap: "0xa6e47c4a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e",
  };

  var VENDORS = {
    vendorA: { key: "vendorA", name: "Vendor A", address: "0xa1b2c3d4e5f60718293a4b5c6d7e8f90123456a1" },
    vendorB: { key: "vendorB", name: "Vendor B", address: "0xb2c3d4e5f60718293a4b5c6d7e8f9012345678b2" },
    vendorC: { key: "vendorC", name: "Vendor C", address: "0xc3d4e5f60718293a4b5c6d7e8f901234567890c3" },
  };

  var BUDGET_AMOUNT = 500;

  // -------------------------------------------------------------------------
  // Pure simulation engine
  // -------------------------------------------------------------------------

  function hashHex(seed, blocks) {
    var out = "";
    for (var b = 0; b < blocks; b++) {
      var h = (2166136261 ^ Math.imul(b + 1, 0x9e3779b9)) >>> 0;
      var s = seed + ":" + b;
      for (var i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
      }
      h ^= h >>> 16;
      h = Math.imul(h, 2246822507) >>> 0;
      h ^= h >>> 13;
      out += (h >>> 0).toString(16).padStart(8, "0");
    }
    return out;
  }

  function createSim() {
    var sim = {
      seq: 0,
      funded: false,
      budget: 0,
      spent: 0,
      remaining: 0,
      audited: false,
      ownerRevealed: false,
      paymentCount: 0,
      payments: [],
      handles: { budget: null, spent: null, remaining: null, ok: {} },
      auditedSnapshots: [],
      txs: [],
    };

    function nextHandle(label) {
      sim.seq += 1;
      return "0x" + hashHex(label + "#" + sim.seq, 8); // 8 blocks * 8 hex = 64 hex = 32 bytes
    }

    function nextProof() {
      sim.seq += 1;
      return "0x" + hashHex("inputProof#" + sim.seq, 16); // 64-byte proof stub
    }

    function nextTxHash(label) {
      sim.seq += 1;
      return "0x" + hashHex("tx:" + label + "#" + sim.seq, 8);
    }

    function shortProof(proof) {
      return proof.slice(0, 10) + "…" + proof.slice(-6) + " (64 bytes)";
    }

    sim.setBudget = function () {
      if (sim.funded) {
        return {
          ok: false,
          error: "setBudget reverts: BudgetAlreadySet(agent) — the owner can set one encrypted budget per agent slot.",
        };
      }

      var encBudgetHandle = nextHandle("externalEuint64:budget");
      var proof = nextProof();
      var budgetHandle = nextHandle("euint64:budget"); // handle returned by confidentialTransferFrom
      var spentHandle = nextHandle("euint64:spentZero");
      var remainingHandle = budgetHandle; // at funding time remaining == budget (same handle)
      var txHash = nextTxHash("setBudget");

      sim.funded = true;
      sim.budget = BUDGET_AMOUNT;
      sim.spent = 0;
      sim.remaining = BUDGET_AMOUNT;
      sim.handles.budget = budgetHandle;
      sim.handles.spent = spentHandle;
      sim.handles.remaining = remainingHandle;
      sim.audited = false;
      sim.ownerRevealed = false;

      sim.txs.push({
        kind: "setBudget",
        hash: txHash,
        call:
          "AgentCap.setBudget(agent=" + PERSONA.agent +
          ", externalEuint64=" + encBudgetHandle +
          ", inputProof=" + shortProof(proof) + ")",
        events: [
          {
            name: "BudgetSet",
            args: "(agent=" + PERSONA.agent + ", budgetHandle=" + budgetHandle + ")",
            tag: "32-byte handle only",
          },
          {
            name: "ConfidentialTransfer",
            args: "(from=" + PERSONA.owner + ", to=" + PERSONA.agentCap + ", amount=" + budgetHandle + ")",
            tag: "32-byte handle only",
          },
        ],
        note: null,
      });
      return { ok: true, txHash: txHash };
    };

    sim.pay = function (amount, vendorKey) {
      if (!sim.funded) {
        return {
          ok: false,
          error: "pay reverts: NotAssignedAgent(agent) — the owner must set the encrypted budget first.",
        };
      }
      var vendor = VENDORS[vendorKey];
      if (!vendor) return { ok: false, error: "Unknown vendor." };

      var encAmountHandle = nextHandle("externalEuint64:amount");
      var proof = nextProof();
      var remainingBefore = sim.budget - sim.spent;

      // --- Ciphertext logic mirrored from AgentCap.pay() ---
      var ok = amount <= remainingBefore; // FHE.le(amt, remaining)
      var paid = ok ? amount : 0; // FHE.select(ok, amt, 0) — clamp, never revert
      var moved = paid; // cUSDCMock.confidentialTransfer(vendor, paid)

      sim.spent += moved;
      sim.remaining = sim.budget - sim.spent;
      sim.paymentCount += 1;
      var id = sim.paymentCount;

      var transferredHandle = nextHandle("euint64:transferred");
      var okHandle = nextHandle("ebool:ok");
      var spentHandle = nextHandle("euint64:spent");
      var remainingHandle = nextHandle("euint64:remaining");
      var txHash = nextTxHash("pay");

      sim.handles.spent = spentHandle;
      sim.handles.remaining = remainingHandle;
      sim.handles.ok[id] = okHandle;
      sim.audited = false; // a new remaining handle is private again
      sim.ownerRevealed = false; // new spent/remaining handles were not user-decrypted yet

      var payment = {
        id: id,
        vendorKey: vendorKey,
        vendor: vendor,
        amount: amount,
        ok: ok,
        paid: paid,
        okHandle: okHandle,
        transferredHandle: transferredHandle,
        remainingBefore: remainingBefore,
      };
      sim.payments.push(payment);

      sim.txs.push({
        kind: "pay",
        hash: txHash,
        call:
          "AgentCap.pay(vendor=" + vendor.address +
          ", externalEuint64=" + encAmountHandle +
          ", inputProof=" + shortProof(proof) + ")",
        events: [
          {
            name: "PaymentAttempt",
            args: "(paymentId=" + id + ", agent=" + PERSONA.agent + ", vendor=" + vendor.address + ")",
            tag: "identical for approved & clamped · no amount · no ok flag",
          },
          {
            name: "ConfidentialTransfer",
            args: "(from=" + PERSONA.agentCap + ", to=" + vendor.address + ", amount=" + transferredHandle + ")",
            tag: "32-byte handle only",
          },
        ],
        note: null,
      });
      return { ok: true, payment: payment, txHash: txHash };
    };

    sim.decryptOwner = function () {
      if (!sim.funded) {
        return { ok: false, error: "Nothing to decrypt — the owner has not set a budget yet." };
      }
      sim.ownerRevealed = true;
      return { ok: true, budget: sim.budget, spent: sim.spent, remaining: sim.remaining };
    };

    sim.publishAudit = function () {
      if (!sim.funded) {
        return { ok: false, error: "publishAudit reverts: NotFunded(agent)." };
      }
      if (sim.audited) {
        return {
          ok: false,
          error: "publishAudit reverts: AlreadyPublished() — this remaining handle is already publicly decryptable.",
        };
      }
      var txHash = nextTxHash("publishAudit");
      var snapshot = { handle: sim.handles.remaining, value: sim.remaining, paymentCount: sim.paymentCount };
      sim.audited = true;
      sim.auditedSnapshots.push(snapshot);

      sim.txs.push({
        kind: "publishAudit",
        hash: txHash,
        call: "AgentCap.publishAudit(agent=" + PERSONA.agent + ")",
        events: [
          {
            name: "AuditPublished",
            args: "(agent=" + PERSONA.agent + ", remainingHandle=" + snapshot.handle + ")",
            tag: "32-byte handle only — decryptable by anyone after this call",
          },
        ],
        note: "FHE.makePubliclyDecryptable(remaining) is irreversible: this snapshot stays public forever.",
      });
      return { ok: true, snapshot: snapshot, txHash: txHash };
    };

    sim.tryWatcherDecrypt = function () {
      if (!sim.funded) {
        return { ok: false, message: "No remaining handle exists yet." };
      }
      if (sim.audited) {
        return {
          ok: true,
          message: "Public snapshot (published by owner): remaining = $" + sim.remaining +
            " · handle " + sim.handles.remaining,
        };
      }
      return {
        ok: false,
        message: "ACL denied — CleartextErrorUserNotAllowed(handle=" + sim.handles.remaining +
          ", watcher=" + PERSONA.watcher + "). The watcher is not allowed to decrypt remaining.",
      };
    };

    return sim;
  }

  // Canonical 30-second judge path, usable from the browser console for a quick check:
  //   AgentCapSimEngine.runCanonicalPath()
  function runCanonicalPath() {
    var sim = createSim();
    var r1 = sim.setBudget();
    var r2 = sim.pay(200, "vendorA");
    var r3 = sim.pay(250, "vendorB");
    var r4 = sim.pay(100, "vendorC"); // clamped
    var r5 = sim.decryptOwner();
    var r6 = sim.publishAudit();
    return {
      setBudget: r1.ok,
      pay1: r2.payment,
      pay2: r3.payment,
      pay3: r4.payment,
      ownerDecrypt: r5,
      publishAudit: r6.ok,
      spent: sim.spent,
      remaining: sim.remaining,
      watcherTxCount: sim.txs.length,
      watcherLeaksAmounts: JSON.stringify(sim.txs).match(/amount=(?!0x)/) !== null,
    };
  }

  // -------------------------------------------------------------------------
  // DOM wiring (skipped when this file is evaluated without a document)
  // -------------------------------------------------------------------------

  if (typeof document === "undefined") {
    global.AgentCapSimEngine = { createSim: createSim, runCanonicalPath: runCanonicalPath, PERSONA: PERSONA, VENDORS: VENDORS };
    return;
  }

  function $(id) { return document.getElementById(id); }

  function shortAddr(a) { return a.slice(0, 8) + "…" + a.slice(-6); }
  function shortHandle(h) { return h ? h.slice(0, 12) + "…" + h.slice(-8) : "—"; }

  var sim = createSim();
  var toastTimer = null;
  var watcherViewed = false;

  function toast(msg, warn) {
    var el = $("toast");
    el.textContent = msg;
    el.className = "toast show" + (warn ? " warn" : "");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = "toast"; }, 3600);
  }

  function resetWatcherAcl() {
    var el = $("aclResult");
    el.className = "acl-result";
    el.textContent = "Watcher has no FHEVM ACL permission on any AgentCap handle.";
  }

  function stepDone(n) {
    var p = sim.payments;
    switch (n) {
      case 1:
        return sim.funded;
      case 2:
        return p.length >= 1 && p[0].amount === 200 && p[0].ok === true && p[0].vendorKey === "vendorA";
      case 3:
        return p.length >= 2 && p[1].amount === 250 && p[1].ok === true && p[1].vendorKey === "vendorB";
      case 4:
        return p.length >= 3 && p[2].amount === 100 && p[2].ok === false && p[2].vendorKey === "vendorC";
      case 5:
        return sim.ownerRevealed && sim.funded && sim.paymentCount >= 3 && sim.remaining === 50;
      case 6:
        return p.length >= 3 && watcherViewed;
      default:
        return false;
    }
  }

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  function renderSteps() {
    var nextAssigned = false;
    for (var n = 1; n <= 6; n++) {
      var btn = $("step" + n);
      var done = stepDone(n);
      var cls = "step";
      if (done) cls += " done";
      else if (!nextAssigned) { cls += " next"; nextAssigned = true; }
      btn.className = cls;
      btn.disabled = done;
      btn.setAttribute("aria-pressed", done ? "true" : "false");
    }
  }

  function renderOwner() {
    $("ownerLockPill").textContent = sim.funded ? "set · one-time slot" : "not set";
    $("ownerLockPill").className = "pill " + (sim.funded ? "ok" : "accent");

    setHandle("hBudget", sim.handles.budget);
    setHandle("hSpent", sim.handles.spent);
    setHandle("hRemaining", sim.handles.remaining);

    var revealed = sim.funded && sim.ownerRevealed;
    renderPlain("plainBudgetBox", "plainBudget", revealed, sim.budget);
    renderPlain("plainSpentBox", "plainSpent", revealed, sim.spent);
    renderPlain("plainRemainingBox", "plainRemaining", revealed, sim.remaining);

    var pill = $("ownerRevealPill");
    if (!sim.funded) {
      pill.textContent = "waiting for budget";
      pill.className = "pill accent";
    } else if (revealed) {
      pill.textContent = "decrypted by owner";
      pill.className = "pill ok";
    } else {
      pill.textContent = "🔒 encrypted · owner only";
      pill.className = "pill warn";
    }

    $("ownerNote").textContent = revealed
      ? "Decrypted in the owner's browser via relayer user-decrypt (EIP-712 signed). No transaction was sent and nothing was published on-chain."
      : "User-decrypt is off-chain (EIP-712 signed through the Zama relayer): no transaction, nothing published on-chain.";

    $("btnSetBudget").disabled = sim.funded;
    $("btnDecrypt").disabled = !sim.funded;
    $("btnPublishAudit").disabled = !sim.funded || sim.audited;

    var auditCard = $("auditCard");
    if (sim.auditedSnapshots.length > 0) {
      var snap = sim.auditedSnapshots[sim.auditedSnapshots.length - 1];
      auditCard.style.display = "flex";
      $("auditHandle").textContent = snap.handle;
      $("auditValue").textContent = "$" + snap.value;
      $("auditPill").textContent = sim.audited ? "public · irreversible" : "public snapshot (new handle private)";
      $("auditPill").className = "pill ok";
    } else {
      auditCard.style.display = "none";
    }
  }

  function setHandle(id, handle) {
    var el = $(id);
    el.textContent = handle || "—";
    el.className = "handle" + (handle ? "" : " zero");
  }

  function renderPlain(boxId, valueId, revealed, value) {
    var box = $(boxId);
    var v = $(valueId);
    if (revealed) {
      box.className = "plain revealed" + (boxId === "plainRemainingBox" ? " remaining" : "");
      v.className = "v";
      v.textContent = "$" + value;
    } else {
      box.className = "plain" + (boxId === "plainRemainingBox" ? " remaining" : "");
      v.className = "v enc";
      v.textContent = "🔒";
    }
  }

  function renderAgent() {
    $("btnPay200").disabled = !sim.funded;
    $("btnPay250").disabled = !sim.funded;
    $("btnPay100").disabled = !sim.funded;

    $("agentHint").textContent = sim.funded
      ? "Budget & remaining are hidden from the agent. Submit an encrypted amount; the contract decides on ciphertext."
      : "Waiting for the owner to set the encrypted budget (step 1).";

    var emptyEl = $("agentLastEmpty");
    var cardEl = $("agentLastCard");
    var pillEl = $("agentLastPill");

    if (sim.payments.length === 0) {
      emptyEl.style.display = "block";
      cardEl.style.display = "none";
      pillEl.textContent = "no attempts";
      pillEl.className = "pill";
    } else {
      var last = sim.payments[sim.payments.length - 1];
      emptyEl.style.display = "none";
      cardEl.style.display = "flex";
      cardEl.className = "attempt " + (last.ok ? "ok" : "clamped");
      $("agentLastTitle").textContent = "Attempt #" + last.id + " → " + last.vendor.name;
      var st = $("agentLastStatus");
      st.textContent = last.ok ? "✓ approved (ok=true)" : "✗ clamped (ok=false)";
      st.className = "pill " + (last.ok ? "ok" : "danger");
      $("agentLastVendor").textContent = "vendor " + shortAddr(last.vendor.address);
      $("agentLastAmounts").textContent = "asked $" + last.amount + " · moved $" + last.paid;
      $("agentLastOkHandle").textContent = last.okHandle;
      pillEl.textContent = "paymentOkOf(" + last.id + ") decrypted by agent";
      pillEl.className = "pill " + (last.ok ? "ok" : "danger");
    }

    var listEl = $("agentAttempts");
    listEl.textContent = "";
    if (sim.payments.length === 0) {
      var p = document.createElement("p");
      p.className = "hint";
      p.textContent = "No payment attempts yet.";
      listEl.appendChild(p);
    } else {
      sim.payments.forEach(function (pay) {
        var row = document.createElement("div");
        row.className = "attempt-mini";

        var left = document.createElement("span");
        left.textContent = "#" + pay.id + " · " + pay.vendor.name + " · asked $" + pay.amount;

        var right = document.createElement("span");
        right.className = pay.ok ? "ok" : "clamped";
        right.textContent = pay.ok ? "ok=true · moved $" + pay.paid : "ok=false · moved $0";

        var code = document.createElement("code");
        code.textContent = "ok " + shortHandle(pay.okHandle);

        row.appendChild(left);
        row.appendChild(right);
        row.appendChild(code);
        listEl.appendChild(row);
      });
    }

    $("btnWatcherDecrypt").disabled = !sim.funded;
  }

  function renderWatcher() {
    var feed = $("watchFeed");
    feed.textContent = "";

    if (sim.txs.length === 0) {
      var empty = document.createElement("div");
      empty.className = "feed-empty";
      empty.textContent = "No transactions yet. Raw calldata and events appear here — with only 32-byte handles, never amounts.";
      feed.appendChild(empty);
      return;
    }

    sim.txs.forEach(function (t) {
      var block = document.createElement("div");
      block.className = "tx" + (t.kind === "publishAudit" ? " audit" : "");

      var head = document.createElement("div");
      head.className = "tx-head";
      var hashEl = document.createElement("span");
      hashEl.textContent = "tx " + t.hash;
      var kindEl = document.createElement("span");
      kindEl.className = "tx-kind";
      kindEl.textContent = t.kind;
      head.appendChild(hashEl);
      head.appendChild(kindEl);
      block.appendChild(head);

      var call = document.createElement("div");
      call.className = "tx-call";
      call.textContent = "→ " + t.call;
      block.appendChild(call);

      t.events.forEach(function (ev) {
        var evEl = document.createElement("div");
        evEl.className = "tx-ev";
        var nameEl = document.createElement("span");
        nameEl.className = "ev-name";
        nameEl.textContent = "event " + ev.name;
        evEl.appendChild(nameEl);
        evEl.appendChild(document.createTextNode(ev.args + " · " + ev.tag));
        block.appendChild(evEl);
      });

      if (t.note) {
        var noteEl = document.createElement("div");
        noteEl.className = "tx-note";
        noteEl.textContent = "note: " + t.note;
        block.appendChild(noteEl);
      }

      feed.appendChild(block);
    });

    feed.scrollTop = feed.scrollHeight;
  }

  function renderAll() {
    renderSteps();
    renderOwner();
    renderAgent();
    renderWatcher();
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  function doSetBudget() {
    var r = sim.setBudget();
    if (!r.ok) { toast(r.error, true); return; }
    resetWatcherAcl();
    toast("Budget locked on ciphertext: $500. Only the owner can decrypt it. (simulated tx " + r.txHash.slice(0, 12) + "…)");
    renderAll();
  }

  function doPay(amount, vendorKey) {
    var r = sim.pay(amount, vendorKey);
    if (!r.ok) { toast(r.error, true); return; }
    resetWatcherAcl();
    var pay = r.payment;
    if (pay.ok) {
      toast("Pay $" + amount + " approved on ciphertext: ok=true, moved $" + pay.paid + ".");
    } else {
      toast("Pay $" + amount + " clamped to $0 on ciphertext: ok=false — the transaction did NOT revert.", true);
    }
    renderAll();
  }

  function doDecrypt() {
    var r = sim.decryptOwner();
    if (!r.ok) { toast(r.error, true); return; }
    toast("Owner decrypted: budget $" + r.budget + " · spent $" + r.spent + " · remaining $" + r.remaining + ".");
    renderAll();
  }

  function doPublishAudit() {
    var r = sim.publishAudit();
    if (!r.ok) { toast(r.error, true); return; }
    resetWatcherAcl();
    toast("Audit snapshot published: remaining is publicly decryptable forever (irreversible).");
    renderAll();
  }

  function doWatcherDecrypt() {
    var r = sim.tryWatcherDecrypt();
    var el = $("aclResult");
    el.textContent = r.message;
    el.className = "acl-result " + (r.ok ? "public" : "denied");
  }

  function doReset() {
    sim = createSim();
    watcherViewed = false;
    resetWatcherAcl();
    $("wiringLog").classList.remove("show");
    renderAll();
    toast("Simulation reset — ready for the 30-second judge path.");
  }

  // Judge path steps: strict order so the canonical numbers (500 → 200 → 250 → clamped → 50) hold.
  function onStepClick(n) {
    var p = sim.payments;
    if (n === 1) {
      doSetBudget();
    } else if (n === 2) {
      if (!stepDone(1)) { toast("Run step 1 first: Set $500 Encrypted Budget.", true); return; }
      doPay(200, "vendorA");
    } else if (n === 3) {
      if (!stepDone(2)) { toast("Run step 2 first: Pay $200.", true); return; }
      doPay(250, "vendorB");
    } else if (n === 4) {
      if (!stepDone(3)) { toast("Run step 3 first: Pay $250.", true); return; }
      doPay(100, "vendorC");
    } else if (n === 5) {
      if (!stepDone(4)) {
        toast("Run steps 1–4 first so remaining = $50, then decrypt.", true);
        return;
      }
      if (p.length !== 3 || sim.remaining !== 50) {
        toast("Current remaining is $" + sim.remaining + " (the judge path expects $50 after steps 1–4). Reset to replay.", true);
      }
      doDecrypt();
    } else if (n === 6) {
      if (p.length < 3) { toast("Run the three payment steps first, then check the watcher feed.", true); return; }
      watcherViewed = true;
      var panel = $("panelWatcher");
      panel.scrollIntoView({ behavior: "smooth", block: "center" });
      panel.classList.remove("flash");
      void panel.offsetWidth;
      panel.classList.add("flash");
      toast("Watcher feed: every tx and event shows only addresses and 32-byte handles — no amounts, no ok flag.");
      renderSteps();
    }
  }

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------

  $("ownerAddr").textContent = shortAddr(PERSONA.owner);
  $("agentAddr").textContent = shortAddr(PERSONA.agent);
  $("watcherAddr").textContent = shortAddr(PERSONA.watcher);

  $("btnSetBudget").addEventListener("click", doSetBudget);
  $("btnDecrypt").addEventListener("click", doDecrypt);
  $("btnPublishAudit").addEventListener("click", doPublishAudit);
  $("btnPay200").addEventListener("click", function () { doPay(200, "vendorA"); });
  $("btnPay250").addEventListener("click", function () { doPay(250, "vendorB"); });
  $("btnPay100").addEventListener("click", function () { doPay(100, "vendorC"); });
  $("btnWatcherDecrypt").addEventListener("click", doWatcherDecrypt);
  $("btnReset").addEventListener("click", doReset);

  for (var n = 1; n <= 6; n++) {
    (function (step) {
      $("step" + step).addEventListener("click", function () { onStepClick(step); });
    })(n);
  }

  $("btnCheckWiring").addEventListener("click", function () {
    var logEl = $("wiringLog");
    if (global.AgentCapFhevm && typeof global.AgentCapFhevm.describeConfig === "function") {
      logEl.textContent = global.AgentCapFhevm.describeConfig();
    } else {
      logEl.textContent = "web/fhevm.js is not loaded.";
    }
    logEl.classList.add("show");
    toast("Live wiring status loaded — AgentCap is deployed on BSC testnet (chain 97); the simulation mirrors it.");
  });

  global.AgentCapSimEngine = {
    createSim: createSim,
    runCanonicalPath: runCanonicalPath,
    PERSONA: PERSONA,
    VENDORS: VENDORS,
  };

  renderAll();
})(typeof window !== "undefined" ? window : this);
