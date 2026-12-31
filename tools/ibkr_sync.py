#!/usr/bin/env python3
"""Match Pato's invest/ibkr doc to the real IBKR account (read-only on IBKR).
Input (stdin JSON, copied from the IBKR connector's get_account_positions + get_account_balances):
  {"cash": 7129.3755, "positions": [{"t":"NVDA","sh":14.4687,"avg":162.416}, ...],
   "orders": [{"t":"GOOGL","usd":370,"limite":276.99}, ...]}   ("orders" = working BUY limit orders; optional)
Only changes shares, cost, invested and cash. Prices stay with the cron. Never deletes a position
(sold ones are only reported). Saves a copy first in invest/ibkrBackup. Prints what changed.
Needs STAKD_BOT_PASSWORD in the environment."""
import json, os, sys, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("STAKD_EMAIL", "sync-1f6e51ca@stakd-bot.app")
os.environ["STAKD_PASSWORD"] = os.environ["STAKD_BOT_PASSWORD"]
import stakd_db as s
s.token(); s.UID = "e16AkFccPaRJjc5uosBXY5AGXyx1"
inp = json.load(sys.stdin)
d = s.get("invest", "ibkr")
if not d: sys.exit("no invest/ibkr doc")
d.pop("hist", None)
pos, log = d.get("posiciones", []), []
def quote(t):   # a new stock gets its market price right away; without it the app shows the price paid until the next price round
    try:
        u = f"https://query1.finance.yahoo.com/v8/finance/chart/{t}?interval=1d&range=1d"
        m = json.load(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=10))["chart"]["result"][0]
        q = m["indicators"]["quote"][0].get("open") or [None]; m = m["meta"]
        return {"precio": round(m["regularMarketPrice"], 4), "prev": m.get("chartPreviousClose"), "open": round(q[-1], 4) if q[-1] else None}
    except Exception as e:
        print("no price yet for", t, e); return {}
by = {p["t"]: p for p in pos}
for r in inp["positions"]:
    t, sh, avg = r["t"], round(float(r["sh"]), 4), float(r["avg"])
    p = by.get(t)
    if not p:
        pos.append({"t": t, "sh": sh, "costo": round(avg, 2), "invertido": round(sh * avg, 2), "fecha": time.strftime("%Y-%m-%d"), "comisionPagada": 0, **quote(t)})
        log.append(f"added {t} {sh} @ {avg:.2f}"); continue
    if abs(p.get("sh", 0) - sh) > 0.00005:
        fee = p.get("comisionPagada", 0)
        log.append(f"{t} shares {p.get('sh')} -> {sh}")
        sh0 = float(p.get("sh", 0))
        p["sh"] = sh
        if not p.get("regalo"):
            old = float(p.get("invertido") or 0) + fee
            p["costo"] = round(avg, 2); p["invertido"] = round(sh * avg - fee, 2)
            if sh > sh0:  # today's buys count from the price paid in the app's "Today" number (usd includes the fee)
                usd = round(sh * avg - old, 2)
                p["compras"] = (p.get("compras") or []) + [{"fecha": time.strftime("%Y-%m-%d", time.gmtime(time.time() - 4 * 3600)), "sh": round(sh - sh0, 4), "usd": usd, "precio": round(usd / (sh - sh0), 2), "comisionPagada": 0}]
        else:
            p["costo"] = round(avg, 4)  # free shares: average value on the day IBKR gave them
for t in by:
    if t not in {r["t"] for r in inp["positions"]}: log.append(f"{t} not in IBKR (sold?) - left alone, tell Marco")
cash = round(float(inp["cash"]), 2)
if abs(d.get("cash", 0) - cash) > 0.01:
    log.append(f"cash {d.get('cash')} -> {cash}")
new = {"posiciones": pos, "cash": cash, "syncAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
if "orders" in inp:
    o = [{"t": x["t"], "usd": x["usd"], "limite": x["limite"]} for x in inp["orders"]]
    key = lambda l: sorted((x["t"], round(float(x["usd"]), 2), round(float(x["limite"]), 2)) for x in l)
    if key(o) != key(d.get("ordenes") or []):
        new["ordenes"] = o; log.append("orders: " + (", ".join(f"{x['t']} {x['usd']} @ {x['limite']}" for x in o) or "none"))
if log:
    s.set_doc("invest", "ibkrBackup", {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "doc": json.dumps(s.get("invest", "ibkr"))[:900000]})
    s.update_doc("invest", "ibkr", new)
today = time.strftime("%Y-%m-%d")
miss = [p["t"] for p in pos if not any(e.get("t") == p["t"] and e.get("fecha", "") >= today for e in d.get("eventos", []))]
if not log: s.update_doc("invest", "ibkr", {"syncAt": new["syncAt"]})
print("\n".join(log) if log else "already matches")
if miss: print("no upcoming earnings date for " + ", ".join(miss) + ": look it up and add it to eventos {t, txt:'Earnings', fecha, est:true}")
