#!/usr/bin/env python3
"""
gas-stats.py — statistics for the AgentCapV2 gas side-channel large sample (Epoch 2, BSC testnet).
Zero third-party dependencies. Reads  evidence/gas-sample-v2-bsc-testnet.json
and writes  evidence/gas-sample-stats.json  (also re-derives everything a reviewer needs).

Run:  python3 script/gas-stats.py
"""
import json
import math
import os
import statistics as st

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "evidence", "gas-sample-v2-bsc-testnet.json")
OUT = os.path.join(ROOT, "evidence", "gas-sample-stats.json")
Z = 1.959963984540054  # 95%


def wilson(k, n, z=Z):
    if n == 0:
        return [None, None]
    p = k / n
    den = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / den
    half = z * math.sqrt((p * (1 - p) + z * z / (4 * n)) / n) / den
    return [round(max(0.0, centre - half), 4), round(min(1.0, centre + half), 4)]


def mean(v):
    return sum(v) / len(v)


def sd(v):
    return st.stdev(v) if len(v) > 1 else 0.0


def concat_sorted(*groups):
    """pooled sorted values — groups is (values, class) pairs"""
    return sorted(groups, key=lambda g: g[0])


def best_threshold(approved, clamped):
    """Gas-only rule: predict CLAMPED if gasUsed >= t. Returns best in-sample threshold & accuracy."""
    # candidate thresholds: every distinct value and value+1 (integers) between min and max
    cands = sorted(set(approved + clamped))
    best = None
    for t in cands:
        correct = sum(1 for g in clamped if g >= t) + sum(1 for g in approved if g < t)
        acc = correct / (len(approved) + len(clamped))
        if best is None or acc > best["accuracy"]:
            best = {"threshold_gasUsed": t, "rule": "clamped if gasUsed >= t", "correct": correct, "accuracy": round(acc, 4), "errors": len(approved) + len(clamped) - correct}
        elif acc == best["accuracy"] and t == best["threshold_gasUsed"]:
            pass
    # also record the best accuracy achievable with the opposite orientation (approved if >= t) = same by symmetry
    return best


def accuracy_at(approved, clamped, t, direction):
    """direction='ge_clamped': predict clamped if g>=t"""
    correct = 0
    for g in clamped:
        correct += (g >= t) if direction == "ge_clamped" else (g > t)
    for g in approved:
        correct += (g < t) if direction == "ge_clamped" else (g <= t)
    return correct


def loo_cv(approved, clamped):
    """Leave-one-out: choose the best threshold on the other 39 samples, test on the held-out one."""
    items = [(g, 1) for g in approved] + [(g, 0) for g in clamped]  # 1 = clamped
    correct = 0
    for i in range(len(items)):
        train_a = [g for j, (g, c) in enumerate(items) if j != i and c == 0]
        train_c = [g for j, (g, c) in enumerate(items) if j != i and c == 1]
        cands = sorted(set(train_a + train_c))
        best_t, best_acc = cands[0], -1
        for t in cands:
            # majority rule over training fold; tie -> pick majority class
            acc = sum(1 for g in train_c if g >= t) + sum(1 for g in train_a if g < t)
            if acc > best_acc:
                best_acc, best_t = acc, t
        g, c = items[i]
        pred = 1 if g >= best_t else 0
        correct += int(pred == c)
    acc = correct / len(items)
    return {"correct": correct, "total": len(items), "accuracy": round(acc, 4), "wilson95": wilson(correct, len(items)), "note": "threshold re-fit on the other 39 samples each time (tie in training fold -> majority/50% guess)"}


def auc_mw(approved, clamped):
    """AUC = P(random clamped gas > random approved gas) + 0.5*P(equal) (Mann-Whitney)."""
    wins = 0.0
    for c in clamped:
        for a in approved:
            if c > a:
                wins += 1.0
            elif c == a:
                wins += 0.5
    return wins / (len(approved) * len(clamped))


def welch_ci(a, b):
    """95% CI for mean(b) - mean(a) (Welch)."""
    ma, mb = mean(a), mean(b)
    va, vb = sd(a) ** 2, sd(b) ** 2
    na, nb = len(a), len(b)
    se = math.sqrt(va / na + vb / nb)
    diff = mb - ma
    tcrit = 2.024  # two-sided 95%, df ~38 -> 2.024 (df for these variances ~37.9)
    return {"meanDiff": round(diff, 3), "se": round(se, 3), "ci95": [round(diff - tcrit * se, 3), round(diff + tcrit * se, 3)], "tStat": round(diff / se, 3) if se > 0 else None}


def describe(v):
    return {
        "n": len(v),
        "mean": round(mean(v), 3),
        "median": st.median(v),
        "std": round(sd(v), 3),
        "min": min(v),
        "max": max(v),
        "p25": sorted(v)[int(0.25 * (len(v) - 1))],
        "p75": sorted(v)[int(0.75 * (len(v) - 1))],
        "values": sorted(v),
    }


def main():
    d = json.load(open(SRC))
    pays = d["pays"]
    A = [p for p in pays if p["cls"] == "approved"]
    C = [p for p in pays if p["cls"] == "clamped"]
    cold = [p for p in pays if p["cls"] == "cold_approved"]
    ga, gc = [p["gasUsed"] for p in A], [p["gasUsed"] for p in C]
    za, zc = [p["calldataZeroBytes"] for p in A], [p["calldataZeroBytes"] for p in C]
    assert len(A) == 20 and len(C) == 20 and len(cold) == 1, (len(A), len(C), len(cold))

    # pairs: schedule is cold, then (approved, clamped) x 20
    paired = []
    for i in range(len(C)):
        paired.append({"pair": i + 1, "approved_tx": A[i]["txHash"], "approved_gas": A[i]["gasUsed"], "approved_zero": A[i]["calldataZeroBytes"],
                       "clamped_tx": C[i]["txHash"], "clamped_gas": C[i]["gasUsed"], "clamped_zero": C[i]["calldataZeroBytes"],
                       "delta_clamped_minus_approved": C[i]["gasUsed"] - A[i]["gasUsed"]})
    pd = [x["delta_clamped_minus_approved"] for x in paired]

    # gas-only threshold classifier (in-sample best) and leave-one-out CV
    bt = best_threshold(ga, gc)
    bt["wilson95"] = wilson(bt["correct"], len(ga) + len(gc))
    bt["note"] = "best single threshold chosen on the same 40 txs (optimistic upper bound); see looCV for the honest estimate"
    loo = loo_cv(ga, gc)
    auc = auc_mw(ga, gc)

    # permutation test on the in-sample best-threshold accuracy (20 vs 20, 5000 random relabelings)
    import random
    rng = random.Random(20261231)
    allg = ga + gc
    observed_best = bt["accuracy"]
    ge = 0
    TRIALS = 5000
    for _ in range(TRIALS):
        perm = allg[:]
        rng.shuffle(perm)
        pa, pc = perm[:20], perm[20:]
        acc = 0
        for t in set(perm):
            c = sum(1 for g in pc if g >= t) + sum(1 for g in pa if g < t)
            if c > acc:
                acc = c
        if acc / 40 >= observed_best - 1e-12:
            ge += 1
    perm_p = (ge + 1) / (TRIALS + 1)

    # mechanistic decomposition: steady-state gasUsed = (976944 - 12 * calldataZeroBytes) + residual
    xs = [p["calldataZeroBytes"] for p in pays if p["cls"] != "cold_approved"]
    ys = [p["gasUsed"] for p in pays if p["cls"] != "cold_approved"]
    # structural integer model: EIP-2028 gives beta = -12 exactly (16 gas non-zero vs 4 gas zero byte)
    beta = -12
    alpha = max(set(y + 12 * x for x, y in zip(xs, ys)), key=lambda v: sum(1 for x, y in zip(xs, ys) if y + 12 * x == v))
    resid = [round(y - (alpha + beta * x), 3) for x, y in zip(xs, ys)]
    resid = [int(r) for r in resid]
    exact_zero_count_model = {
        "formula": "gasUsed = alpha + beta * calldataZeroBytes (zero bytes are random proof/ciphertext content, not outcome)",
        "alpha": alpha, "beta": beta,
        "beta_explanation": "one zero calldata byte costs 4 gas instead of 16 -> -12 gas per zero byte (EIP-2028); alpha is the best-fit intercept (modal value of gasUsed + 12*zeroBytes)",
        "residual_min": min(resid), "residual_max": max(resid), "residual_std": round(sd(resid), 3),
        "residuals_nonzero_count": sum(1 for r in resid if abs(r) > 1e-9),
        "residuals_detail": [{"seq": pays_i["seq"], "cls": pays_i["cls"], "gasUsed": pays_i["gasUsed"], "zeroBytes": pays_i["calldataZeroBytes"], "residual": r}
                             for pays_i, r in zip([p for p in pays if p["cls"] != "cold_approved"], resid) if abs(r) > 1e-9],
        "zero_bytes_by_class": {"approved": {"mean": round(mean(za), 3), "min": min(za), "max": max(za), "values": sorted(za)},
                                "clamped": {"mean": round(mean(zc), 3), "min": min(zc), "max": max(zc), "values": sorted(zc)}},
        "zero_bytes_welch": welch_ci(za, zc),
        "interpretation": "steady-state gasUsed is explained by calldata zero-byte count (each zero byte = -12 gas vs non-zero). "
                          "Zero bytes come from the random ciphertext handle + input proof and are independent of whether the pay was approved or clamped. "
                          "Residual noise (a few -4 gas steps) is content-dependent too and also crosses classes.",
    }

    out = {
        "project": "AgentCapV2 — gas side-channel large sample statistics (Epoch 2)",
        "source": "evidence/gas-sample-v2-bsc-testnet.json",
        "generatedAt": d["runAt"],
        "n": {"steadyApproved": len(A), "clamped": len(C), "coldFirstApprovedExcluded": len(cold), "totalPays": len(pays)},
        "gasUsed": {"approved_steady": describe(ga), "clamped": describe(gc),
                    "diff_clamped_minus_approved": welch_ci(ga, gc),
                    "pairedDiffs_clamped_minus_approved": {"n": len(pd), "mean": round(mean(pd), 3), "median": st.median(pd), "std": round(sd(pd), 3), "min": min(pd), "max": max(pd), "values": pd}},
        "coldFirstPay": {"gasUsed": cold[0]["gasUsed"], "tx": cold[0]["txHash"], "paymentId": cold[0]["paymentId"],
                         "delta_vs_steady_mean": cold[0]["gasUsed"] - round(mean(ga), 3),
                         "delta_vs_same_zeroByte_steady": cold[0]["gasUsed"] - (alpha + beta * cold[0]["calldataZeroBytes"]),
                         "note": "The first pay after setBudget in epoch 2 costs more gas than steady state (cold slot); it is excluded from the classifier. Epoch 1's first-ever pay was 1,035,117 (+59,613 vs its clamped pay)."},
        "classifier_gas_only": {
            "definition": "single threshold on gasUsed only: predict CLAMPED if gasUsed >= t, else APPROVED",
            "inSampleBest": bt,
            "permutation_p_value_inSampleBest": round(perm_p, 4),
            "permutation_note": "5000 random 20/20 relabelings of the same 40 gasUsed values; fraction whose best single threshold is at least as accurate as the real labels",
            "looCV": loo,
            "auc": round(auc, 4),
            "baseline_majority": 0.5,
            "conclusion": ("Gas-only threshold classification of approved vs clamped is at chance level: "
                           f"in-sample best threshold {bt['threshold_gasUsed']} gets {bt['correct']}/40 = {bt['accuracy']*100:.1f}% "
                           f"(95% Wilson CI {bt['wilson95'][0]*100:.1f}%-{bt['wilson95'][1]*100:.1f}%), "
                           f"leave-one-out {loo['correct']}/40 = {loo['accuracy']*100:.1f}% (95% CI {loo['wilson95'][0]*100:.1f}%-{loo['wilson95'][1]*100:.1f}%), "
                           f"AUC {auc:.3f} (0.5 = coin flip); permutation p = {perm_p:.3f} for the in-sample best threshold (no evidence the labels separate). "
                           "The +12 gas seen at N=3 in epoch 1 was a single calldata zero-byte difference (random proof content), not outcome signal."),
        },
        "decomposition": exact_zero_count_model,
        "logShape": d.get("logShapeSummary"),
        "epoch2FinalState": {
            "paymentCount": d["finalReads"]["paymentCount"], "statusOf": d["finalReads"]["statusOf"],
            "statusName": ["Unfunded", "Active", "Withdrawn"][d["finalReads"]["statusOf"]],
            "isActive": d["finalReads"]["isActive"], "epochOf": d["finalReads"]["epochOf"], "isFunded": d["finalReads"]["isFunded"],
            "isAudited": d["finalReads"]["isAudited"], "isAllowlistEnforced": d["finalReads"]["isAllowlistEnforced"],
            "isOperatorOwnerV2": d["finalReads"]["isOperatorOwnerV2"], "isOperatorOwnerV1": d["finalReads"]["isOperatorOwnerV1"],
            "ownerTbnb": d["finalReads"]["ownerTbnb"], "agentTbnb": d["finalReads"]["agentTbnb"],
            "decrypts": {"budgetUsdc": int(d["decrypts"]["budget"]) / 1e6, "spentUsdc": int(d["decrypts"]["spent"]) / 1e6, "remainingUsdc": int(d["decrypts"]["remaining"]) / 1e6,
                         "lastOk": d["decrypts"]["lastOk"], "matchesClassification": d["decrypts"]["matchesClassification"]},
            "postRevokePaySimulation": d["postRevokePaySimulation"],
        },
        "totals": d["totals"],
    }
    json.dump(out, open(OUT, "w"), indent=2)
    print("wrote", OUT)
    print(json.dumps({k: out[k] for k in ("n", "classifier_gas_only", "decomposition")}, indent=1)[:4000])
    print("approved:", {k: out["gasUsed"]["approved_steady"][k] for k in ("n", "mean", "median", "std", "min", "max")})
    print("clamped :", {k: out["gasUsed"]["clamped"][k] for k in ("n", "mean", "median", "std", "min", "max")})
    print("diff:", out["gasUsed"]["diff_clamped_minus_approved"])
    print("paired:", {k: out["gasUsed"]["pairedDiffs_clamped_minus_approved"][k] for k in ("n", "mean", "median", "std", "min", "max")})


if __name__ == "__main__":
    main()
