"""Scores each reading against the known values of the dummy documents, and
compares the on-device engine (web and mobile) with the readings the old API
server gave for the same documents (server-reference.json, recorded in stage 11
before the API server was removed).
   python3 score.py <fixtures folder>   (exit 1 if the engine is worse than the server)"""
import json, sys, os
d = sys.argv[1]
truth = json.load(open(os.path.join(d, "truth.json")))
express = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "server-reference.json")))
eng = json.load(open(os.path.join(d, "engine.json")))
paths = {"server": express, "web": {k: v.get("result") for k, v in eng["web"].items()}, "mobile": {k: v.get("result") for k, v in eng["mobile"].items()}}

def fields(t, r):
    out = {}
    if r is None: return {"read": False}
    if t["op"] == "receipt":
        if "platform" in t:
            p = r.get("platform") or {}
            for k, v in t["platform"].items(): out[f"platform.{k}"] = p.get(k) == v
        else:
            out["supplier"] = t["supplierHas"].lower() in (r.get("supplier") or "").lower()
            out["date"] = r.get("date") == t["date"]
            out["total"] = r.get("gross") == t["gross"]
            out["vat"] = r.get("vat") == t["vat"]
            if "method" in t: out["method"] = r.get("method") == t["method"]
    else:
        rows = r["statement"]["rows"]
        want = t["rows"]
        out["row count"] = len(rows) == len(want)
        good = sum(1 for a, b in zip(rows, want) if a["date"] == b["date"] and a["moneyIn"] == b["moneyIn"] and a["moneyOut"] == b["moneyOut"] and a["balance"] == b["balance"])
        out["rows exact"] = good == len(want)
        out["_rows"] = f"{good}/{len(want)}"
    return out

totals = {p: [0, 0] for p in paths}
print(f"{'document':28} {'server':>14} {'web':>14} {'mobile':>14}  differences web vs server")
for f, t in truth.items():
    cells = []
    for p, res in paths.items():
        sc = fields(t, res.get(f))
        flags = {k: v for k, v in sc.items() if not k.startswith("_")}
        ok = sum(flags.values()); n = len(flags)
        totals[p][0] += ok; totals[p][1] += n
        cells.append(f"{ok}/{n}" + (f" ({sc['_rows']})" if "_rows" in sc else ""))
    a, b = paths["server"].get(f), paths["web"].get(f)
    diff = []
    if t["op"] == "receipt" and a and b:
        diff = [k for k in ("supplier", "date", "gross", "net", "vat", "vatRate", "suggestedCategory", "method") if a.get(k) != b.get(k)]
        if a.get("platform") != b.get("platform"): diff.append("platform")
    elif a and b:
        diff = [] if a["statement"]["rows"] == b["statement"]["rows"] and a["balanceCheck"] == b["balanceCheck"] else ["rows/balance check"]
    same_mobile = paths["web"].get(f) == paths["mobile"].get(f)
    print(f"{f:28} {cells[0]:>14} {cells[1]:>14} {cells[2]:>14}  {', '.join(diff) or 'identical'}{'' if same_mobile else '  [web and mobile differ]'}")
print()
for p, (ok, n) in totals.items(): print(f"{p:7} {ok}/{n} fields correct ({100*ok/n:.1f}%)")
sys.exit(1 if totals["web"][0] < totals["server"][0] or totals["mobile"][0] < totals["server"][0] else 0)
