// Pato cron (Cloudflare Worker "pato-cron"). Replaces the scheduled Claude tasks:
//  1. Stock prices (market, pre-market, after-hours) -> Firestore users/{OWNER}/invest/ibkr  (port of investing/tools/stock_update.py)
//  2. Loan reminders -> Web Push to Marco's phone at 8:42am DR (the app's Reminders box has the Spanish text and the Remind button)
// Variables (Worker > Settings > Variables and Secrets):
//   BOT_PASSWORD (secret)   password of the sync robot sync-1f6e51ca@stakd-bot.app (same as STAKD_BOT_PASSWORD in the Claude environment)
//   FLEX_TOKEN (secret) + FLEX_QUERY (query id): IBKR Flex Web Service, read-only; syncs positions and cash
//   VAPID_PRIVATE (secret)  full text of vapid_private.pem (BEGIN/END PRIVATE KEY lines included), only needed for the push
// KV binding LIMITS (shared). Keys used here start with "cron:".
// GET /run?job=stocks|loans&key=... is not exposed; use "Trigger event" in the dashboard (Settings > Triggers) to test.
import { ingest, ingestPay } from "./ingest.js";
const API_KEY = "AIzaSyAMuD9zu8-MXApaHTCVsaXLi5CtV3WufY4";   // Firebase web key (public by design, same as the app)
const PROJECT = "stakd-3d1b9";
const OWNER = "e16AkFccPaRJjc5uosBXY5AGXyx1";
const BOT = "sync-1f6e51ca@stakd-bot.app";
const APP = "https://marcoferrando114.github.io/Sette-Cifre/";
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const BASE = "https://firestore.googleapis.com/v1/" + ROOT;
const enc = new TextEncoder();

// ---------- Firestore (REST, as the sync robot) ----------
let _tok = null, _tokAt = 0;
async function token(env) {
  if (_tok && Date.now() - _tokAt < 50 * 60e3) return _tok;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: BOT, password: env.BOT_PASSWORD, returnSecureToken: true }) });
  const j = await r.json();
  if (!j.idToken) throw new Error("sign-in failed: " + JSON.stringify(j.error || j).slice(0, 200));
  _tok = j.idToken; _tokAt = Date.now(); return _tok;
}
const val = v => v === null || v === undefined ? { nullValue: null } : typeof v === "boolean" ? { booleanValue: v }
  : typeof v === "number" ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : typeof v === "string" ? { stringValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(val) } }
  : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } };
const unv = v => { const [k, x] = Object.entries(v)[0]; return k === "integerValue" ? Number(x) : k === "doubleValue" ? x : k === "nullValue" ? null
  : k === "arrayValue" ? (x.values || []).map(unv) : k === "mapValue" ? Object.fromEntries(Object.entries(x.fields || {}).map(([a, b]) => [a, unv(b)])) : x; };
const docOf = d => ({ id: d.name.split("/").pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([a, b]) => [a, unv(b)])) });
async function fs(env, method, url, body) {
  const r = await fetch(url, { method, headers: { authorization: "Bearer " + await token(env), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`firestore ${method} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
const path = (col, doc) => `${BASE}/users/${OWNER}/${col}` + (doc ? "/" + doc : "");
const getDoc = async (env, col, doc) => { const d = await fs(env, "GET", path(col, doc)); return d ? docOf(d) : null; };
async function listCol(env, col) {
  let out = [], page = "";
  for (;;) {
    const r = await fs(env, "GET", path(col) + `?pageSize=300${page ? "&pageToken=" + page : ""}`) || {};
    out = out.concat((r.documents || []).map(docOf)); page = r.nextPageToken; if (!page) return out;
  }
}
async function patchDoc(env, col, doc, data) {   // merge top-level fields
  const keys = Object.keys(data), mask = keys.map(k => "updateMask.fieldPaths=" + encodeURIComponent(/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : "`" + k + "`")).join("&");
  return fs(env, "PATCH", path(col, doc) + "?" + mask, { fields: Object.fromEntries(keys.map(k => [k, val(data[k])])) });
}

// Store for ingest.js (bank alert auto-logging): queries with a single filter only, so no Firestore index is needed
const flt = (f, op, v) => ({ fieldFilter: { field: { fieldPath: f }, op, value: val(v) } });
async function runQuery(env, col, filters) {
  const where = filters.length === 1 ? filters[0] : { compositeFilter: { op: "AND", filters } };
  const r = await fs(env, "POST", `${BASE}/users/${OWNER}:runQuery`, { structuredQuery: { from: [{ collectionId: col }], where, limit: 300 } });
  return (r || []).filter(x => x.document).map(x => docOf(x.document));
}
const fsStore = env => ({
  get: (c, id) => getDoc(env, c, id),
  put: (c, id, data) => patchDoc(env, c, id, data),
  eq: (c, f, v) => runQuery(env, c, [flt(f, "EQUAL", v)]),
  arrayHas: (c, f, v) => runQuery(env, c, [flt(f, "ARRAY_CONTAINS", v)]),
  range: (c, f, lo, hi) => runQuery(env, c, [flt(f, "GREATER_THAN_OR_EQUAL", lo), flt(f, "LESS_THAN_OR_EQUAL", hi)]),
  list: c => listCol(env, c),
});

// ---------- 1. Stock prices ----------
async function q(sym, ext = true) {
  const u = `https://query1.finance.yahoo.com/v8/finance/chart/${sym.replace("^", "%5E")}?interval=5m&range=1d` + (ext ? "&includePrePost=true" : "");
  const res = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`yahoo ${sym} ${res.status}`);
  const r = (await res.json()).chart.result[0], m = r.meta, qq = r.indicators.quote[0], ts = r.timestamp || [];
  const reg = (m.currentTradingPeriod || {}).regular || {}, rs = reg.start || 0, re = reg.end || 0;
  const op = ts.map((t, i) => [t, qq.open[i]]).find(([t, o]) => o && rs <= t && t < re);
  let precio = m.regularMarketPrice, time = m.regularMarketTime;
  const last = ts.map((t, i) => [t, qq.close[i]]).filter(([, c]) => c);
  if (ext && last.length && last[last.length - 1][0] > time + 60) { time = last[last.length - 1][0] + 300; precio = last[last.length - 1][1]; }
  const regTs = last.filter(([t]) => rs <= t && t < re);
  let prev = m.chartPreviousClose || m.previousClose;
  // pre-market of a new day: Yahoo's meta still describes the last session, so its close is the new previous close
  const preS = ((m.currentTradingPeriod || {}).pre || {}).start || 0;
  if (ext && preS && m.regularMarketTime < preS && last.length && last[last.length - 1][0] >= preS) prev = m.regularMarketPrice;
  const r4 = x => Math.round(x * 1e4) / 1e4;
  return { precio: r4(precio), prev, open: op ? r4(op[1]) : null, time: Math.min(time, Math.floor(Date.now() / 1000)),
    ts: regTs.map(([t]) => t), close: regTs.map(([, c]) => c) };
}
async function stocks(env, dry) {
  if (!dry) await flexDaily(env);   // positions + cash from IBKR first, then prices on top
  const d = await getDoc(env, "invest", "ibkr");
  if (!d || !(d.posiciones || []).length) return "no ibkr doc";
  if (!dry) await env.LIMITS.put("cron:ibkr-backup", JSON.stringify(d), { expirationTtl: 7 * 86400 });   // last copy before each write
  let latest = 0; const pos = [];
  for (const p of d.posiciones) { const x = await q(p.t); latest = Math.max(latest, x.time); pos.push({ ...p, precio: x.precio, prev: x.prev, open: x.open }); }
  const b = { ...(d.bench || { t: "QQQ" }) }, s = await q(b.t || "SPY"); latest = Math.max(latest, s.time);
  if (!b.start && b.desde) {
    const t0 = Date.parse(b.desde) / 1000, c = s.ts.map((t, i) => [t, s.close[i]]).filter(([t, cl]) => t <= t0 && cl);
    b.start = c.length ? Math.round(c[c.length - 1][1] * 1e4) / 1e4 : s.precio;
  }
  b.precio = s.precio;
  const g = await q("^NDX", false); b.idx = g.precio; b.idxPrev = g.prev;
  const at = new Date(latest * 1000).toISOString().replace(/\.\d+Z$/, "Z");
  const v = Math.round(((d.cash || 0) + pos.reduce((t, p) => t + (p.sh || 0) * p.precio, 0)) * 100) / 100;
  let h = (d.hist || []).filter(x => x && typeof x === "object" && "t" in x && "v" in x);
  if (!h.length || latest > h[h.length - 1].t + 600) h.push({ t: latest, v });
  else if (latest >= h[h.length - 1].t) h[h.length - 1] = { t: latest, v };
  const out = { posiciones: pos, bench: b, at, hist: h.slice(-400) };
  // Stocks chart: one point per day; a new deposit or new free shares are dated here (see stCurve in index.html)
  if (d.curve && b.precio > 0) {
    const day = new Date(latest * 1000 - 4 * 3600e3).toISOString().slice(0, 10), r2 = x => Math.round(x * 100) / 100, sum = l => l.reduce((t, x) => t + (Number(x.usd) || 0), 0);
    const curve = d.curve.filter(x => x && x.d !== day).concat({ d: day, v, p: b.precio }).sort((x, y) => x.d.localeCompare(y.d));
    const deps = d.deps || [], bonos = d.bonos || [], nd = r2((Number(d.depositoUsd) || 0) - sum(deps));
    const nb = r2(pos.reduce((t, p) => t + (p.regalo ? p.sh * (p.costo || 0) : 0), 0) - sum(bonos));
    if (Math.abs(nd) > 0.5) {   // the money may have landed a few days before the deposit was written down: use the day the value jumped
      let i = curve.length - 1, best = 0.4; const lastDep = deps.map(x => x.d).sort().pop() || "";
      for (let k = Math.max(1, curve.length - 6); k < curve.length; k++) { const off = Math.abs((curve[k].v - curve[k - 1].v) / nd - 1); if (curve[k].d > lastDep && off < best) { best = off; i = k; } }
      out.deps = deps.concat({ d: curve[i].d, usd: nd, p: curve[i].p });
    }
    if (Math.abs(nb) > 0.05) out.bonos = bonos.concat({ d: day, usd: nb });
    // money put into stocks (or taken out by a sale), with the index price (bench.t) at that moment: splits the gap into "Your picks" and "Cash waiting"
    if (d.buys) {
      const paid = r2(pos.reduce((t, p) => t + (p.regalo ? 0 : (Number(p.invertido) || p.sh * p.costo || 0) + (Number(p.comisionPagada) || 0)), 0) - sum(d.buys));
      if (Math.abs(paid) > 0.5) out.buys = d.buys.concat({ d: day, usd: paid, p: b.precio });
    }
    out.curve = curve;
  }
  // gold and silver (COMEX futures, US$ per troy ounce) for the Stocks tab; a failure here never blocks the stock update
  try {
    const au = await q("GC=F", false), ag = await q("SI=F", false);
    out.metales = { oro: { precio: au.precio, prev: au.prev }, plata: { precio: ag.precio, prev: ag.prev }, at: new Date(Math.max(au.time, ag.time) * 1000).toISOString().replace(/\.\d+Z$/, "Z") };
  } catch (e) { console.log("metals", String(e)); }
  if (!dry) {   // the sync script or the app may have changed positions while prices were loading: keep their version, only copy prices over
    const fresh = await getDoc(env, "invest", "ibkr"), px = Object.fromEntries(pos.map(p => [p.t, p]));
    if (fresh && (fresh.posiciones || []).length) out.posiciones = fresh.posiciones.map(f => px[f.t] ? { ...f, precio: px[f.t].precio, prev: px[f.t].prev, open: px[f.t].open } : f);
  }
  if (!dry) await patchDoc(env, "invest", "ibkr", out);
  if (!dry) await stockAlerts(env, pos).catch(e => console.log("stock alerts", String(e)));
  if (!dry) await radar(env, d).catch(e => console.log("radar", String(e)));
  if (!dry) await dipAlerts(env, d).catch(e => console.log("dips", String(e)));
  return `stocks ok ${at} value US$${v}` + (dry ? " (dry run, nothing written)" : "");
}


// ---------- 1b. IBKR Flex sync (read-only: positions + cash straight from IBKR, no trading access) ----------
// Needs two vars: FLEX_TOKEN (secret) and FLEX_QUERY (query id). Query must include Open Positions and Cash Report.
// Flex data is as of the last market close, so it runs once a morning; positions the app already shows as bought AFTER the statement date are left alone.
const attrs = tag => Object.fromEntries([...tag.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
const flexDate = s => { const m = String(s || "").match(/(\d{4})-?(\d{2})-?(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : ""; };
async function flexFetch(env) {
  const base = "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/";
  const h = { "user-agent": "pato-cron" };
  const r1 = await (await fetch(`${base}SendRequest?t=${encodeURIComponent(env.FLEX_TOKEN)}&q=${encodeURIComponent(env.FLEX_QUERY)}&v=3`, { headers: h })).text();
  const ref = (r1.match(/<ReferenceCode>(\d+)</) || [])[1];
  if (!ref) throw new Error("flex request: " + ((r1.match(/<ErrorMessage>([^<]*)</) || [])[1] || r1.slice(0, 120)));
  for (let i = 0; i < 6; i++) {
    await new Promise(r => setTimeout(r, 2000 + i * 1500));
    const x = await (await fetch(`${base}GetStatement?t=${encodeURIComponent(env.FLEX_TOKEN)}&q=${ref}&v=3`, { headers: h })).text();
    if (x.includes("<FlexQueryResponse")) return x;
    if (!/1019|in progress|try again/i.test(x)) throw new Error("flex statement: " + ((x.match(/<ErrorMessage>([^<]*)</) || [])[1] || x.slice(0, 120)));
  }
  throw new Error("flex statement not ready");
}
function flexParse(xml) {
  const st = attrs((xml.match(/<FlexStatement\b[^>]*>/) || [""])[0]);
  const toDate = flexDate(st.toDate);
  const pos = [...xml.matchAll(/<OpenPosition\b[^>]*>/g)].map(m => attrs(m[0]))
    .filter(a => (a.assetCategory || "STK") === "STK" && a.levelOfDetail !== "LOT" && Number(a.position) > 0)
    .map(a => ({ t: a.symbol, sh: Math.round(Number(a.position) * 1e6) / 1e6, costo: Number(a.costBasisPrice) || 0, invertido: Number(a.costBasisMoney) || 0, mark: Number(a.markPrice) || 0 }));
  const cr = [...xml.matchAll(/<CashReportCurrency\b[^>]*>/g)].map(m => attrs(m[0]));
  const c = cr.find(a => a.currency === "USD") || cr.find(a => a.currency === "BASE_SUMMARY");
  return { toDate, pos, cash: c && c.endingCash !== undefined ? Math.round(Number(c.endingCash) * 100) / 100 : null };
}
const appLast = p => [p.fecha, ...(p.compras || []).map(c => c.fecha)].filter(Boolean).sort().pop() || "";
async function flexSync(env, dry) {
  if (!env.FLEX_TOKEN || !env.FLEX_QUERY) return "flex: FLEX_TOKEN / FLEX_QUERY not set";
  const f = flexParse(await flexFetch(env));
  if (!f.toDate || !f.pos.length) return "flex: statement has no open positions, nothing changed";
  const d = await getDoc(env, "invest", "ibkr"); if (!d) return "flex: no ibkr doc";
  if (!dry) await env.LIMITS.put("cron:ibkr-backup-flex", JSON.stringify(d), { expirationTtl: 14 * 86400 });
  const log = [], mine = d.posiciones || [], seen = new Set();
  const out = [];
  for (const p of mine) {
    const x = f.pos.find(y => y.t === p.t); seen.add(p.t);
    if (appLast(p) > f.toDate) { out.push(p); log.push(`${p.t} kept (app newer than ${f.toDate})`); continue; }
    if (!x) { log.push(`${p.t} gone from IBKR, removed`); continue; }
    if (Math.abs(x.sh - p.sh) < 1e-5) { out.push(p); continue; }
    const q2 = { ...p, sh: x.sh }; if (!p.regalo && x.costo) { q2.costo = x.costo; q2.invertido = Math.round(x.invertido * 100) / 100; delete q2.comision; delete q2.comisionPagada; }
    out.push(q2); log.push(`${p.t} shares ${p.sh} -> ${x.sh}`);
  }
  for (const x of f.pos) if (!seen.has(x.t)) { out.push({ t: x.t, sh: x.sh, costo: x.costo, invertido: Math.round(x.invertido * 100) / 100, precio: x.mark, fecha: f.toDate }); log.push(`${x.t} added ${x.sh}`); }
  const patch = { posiciones: out, flex: { at: new Date().toISOString().replace(/\.\d+Z$/, "Z"), toDate: f.toDate } };
  if (f.cash !== null && f.cash !== d.cash) { patch.cash = f.cash; log.push(`cash ${d.cash} -> ${f.cash}`); }
  if (!dry) await patchDoc(env, "invest", "ibkr", patch);
  return `flex ${f.toDate}: ` + (log.join("; ") || "no changes") + (dry ? " (dry run)" : "");
}
async function flexDaily(env) {   // at most once per 6 hours, only on the first tick of the day's market session
  if (!env.FLEX_TOKEN || (await env.LIMITS.get("cron:flex:last"))) return;
  await env.LIMITS.put("cron:flex:last", "1", { expirationTtl: 6 * 3600 });
  console.log(await flexSync(env, false).catch(e => "flex ERROR " + String(e)));
}

// ---------- 2. Loan reminders (push) ----------
const iso = d => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const daysBetween = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);
const lastDay = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const nCuotas = l => Math.max(1, Math.round(Number(l.cuotas) || 1));
const total = l => l.monto * (1 + (l.interes || 0) / 100);
const paidList = l => Array.isArray(l.cuotasPagadas) ? l.cuotasPagadas : [];
const paidSum = l => paidList(l).reduce((t, c) => t + (Number(c.monto) || 0), 0);
const remaining = l => l.pagado ? 0 : Math.max(0, total(l) - paidSum(l));
function dueDates(l, today) {   // same as the app's dueDates()
  const n = nCuotas(l), out = [], d0 = new Date((l.fecha || today) + "T12:00:00Z");
  for (let k = 0; k < n; k++) {
    if (l.frecuencia === "semanal") out.push(addDays(iso(d0), 7 * k));
    else if (l.frecuencia === "quincenal") out.push(addDays(iso(d0), 14 * k));
    else { const day = d0.getUTCDate(), d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + k, 1, 12)); d.setUTCDate(Math.min(day, lastDay(d.getUTCFullYear(), d.getUTCMonth()))); out.push(iso(d)); }
  }
  return out;
}
function dueOf(l, today) {
  if (l.pagado || l.pausado) return null;
  let date = l.fecha, amt = remaining(l);
  if (nCuotas(l) > 1) {
    const n = nCuotas(l), left = remaining(l); if (left < 0.5) return null;
    const each = total(l) / n, paid = paidSum(l), k = Math.min(n - 1, Math.floor((paid + 0.5) / each));
    date = dueDates(l, today)[k]; amt = k + 1 === n ? left : Math.min(each * (k + 1) - paid, left);
  }
  if (!date) return null;
  const d = daysBetween(today, date);
  return { name: String(l.nombre || "").trim(), date, d, amt, kind: d < 0 ? "late" : "pre", avisos: Array.isArray(l.avisos) ? l.avisos : [] };
}
const rd = n => "RD$" + Math.round(n).toLocaleString("en-US");
const CATL = { food: "Food", gas: "Car", sport: "Tennis & club", out: "Going out", subs: "Subscriptions", rides: "Rides", health: "Pharmacy & health", family: "Family", needs: "Essentials", shopping: "Wants", fees: "Fees", other: "Other" };
const cap = s => s.replace(/\b\w/g, c => c.toUpperCase());
async function loans(env, dry) {
  const today = iso(new Date(Date.now() - 4 * 3600e3));   // DR date
  const items = [];
  for (const l of await listCol(env, "prestamos")) { const it = dueOf(l, today); if (it) items.push(it); }
  const cfg = (await getDoc(env, "config", "main")) || {};
  // Nov 30 (Marco: "Isaac pays today 7,985" came after he had paid): a debt's amount is its total MINUS what came in, same as the app's paidTo(); settled ones never remind
  const hasDeuda = (cfg.deudas || []).some(x => !x.liga && !x.pausado && x.vence);
  const entries = hasDeuda ? await listCol(env, "entries") : [], pagos = hasDeuda ? await listCol(env, "pagos") : [];
  const paidTo = name => { const k = String(name || "").trim().toLowerCase();
    return entries.filter(e => e.source === name && e.type !== "out").reduce((t, e) => t + (Number(e.raw ?? e.amount) || 0), 0)
      + pagos.filter(x => String(x.nombre || "").trim().toLowerCase() === k).reduce((t, x) => t + (Number(x.monto) || 0), 0); };
  for (const x of cfg.deudas || []) {
    if (x.liga || x.pausado || !x.vence) continue;
    const left = Math.max(0, (Number(x.total) || 0) - paidTo(x.nombre)); if (left < 0.5) continue;
    const d = daysBetween(today, x.vence); items.push({ name: String(x.nombre || "").trim(), date: x.vence, d, amt: left, kind: d < 0 ? "late" : "pre", avisos: [] });
  }
  const pick = items.filter(it => (it.d === 7 || it.d === 2 || it.d === 0) && !it.avisos.includes(it.kind + ":" + it.date)).sort((a, b) => a.date.localeCompare(b.date));
  const lines = pick.map(it => `${cap(it.name)} · ${rd(it.amt)} · ${it.d === 0 ? "due today" : "in " + it.d + " days"}`);
  if (!lines.length) return "loans ok, nothing due in 7 or 2 days";
  const sentKey = "cron:loans:" + today;
  if (!dry && await env.LIMITS.get(sentKey)) return "loans already sent today";
  const body = lines.join("\n");
  if (dry) return "WOULD SEND: " + body;
  const n = await push(env, pick.some(it => it.d === 0) ? "Payment due today" : "Payments coming up", body, APP + "#remind", "loans");
  await env.LIMITS.put(sentKey, "1", { expirationTtl: 2 * 86400 });
  return `loans ok, push sent to ${n} phone(s): ${lines.length} item(s)`;
}


// ---------- Alert options (Settings > Alerts; every one is on unless Marco switched it off) ----------
async function pref(env, key) { const p = (await getDoc(env, "prefs", "alerts")) || {}; return p[key] !== false; }
const normS = x => String(x || "").trim().toLowerCase();

// "A stock hits a new high or drops 10% from your buy price": checked on every price update, once per event.
async function stockAlerts(env, pos) {
  if (!(await pref(env, "hl"))) return "hl off";
  const kv = env.LIMITS, day = iso(new Date(Date.now() - 4 * 3600e3)); let sent = 0;
  for (const p of pos) {
    const sym = p.t, px = Number(p.precio), cost = Number(p.costo);
    if (!sym || !(px > 0) || p.regalo) continue;
    // drop: price is 10% or more below your average buy price; one alert per fall, re-armed once it climbs back above -5%
    if (cost > 0) {
      const dk = "cron:dn:" + sym, armed = await kv.get(dk);
      if (px <= cost * 0.9 && !armed) { await push(env, `${sym} is down 10%`, `US$${px.toFixed(2)} vs your US$${cost.toFixed(2)} average buy (${((px / cost - 1) * 100).toFixed(1)}%)`, APP + "#stocks", "dn-" + sym); await kv.put(dk, "1"); sent++; }
      else if (px > cost * 0.95 && armed) await kv.delete(dk);
    }
    // new high: price beats the highest price this worker has seen since you bought (starts from your buy price, first run only records it); at most one per stock per day
    const hk = "cron:hi:" + sym, prev = Number(await kv.get(hk));
    if (!(prev > 0)) { await kv.put(hk, String(Math.max(px, cost || 0))); continue; }
    if (px > prev) {
      await kv.put(hk, String(px));
      if (!(await kv.get("cron:hisent:" + sym + ":" + day))) { await push(env, `${sym} hits a new high`, `US$${px.toFixed(2)}, your highest since you bought`, APP + "#stocks", "hi-" + sym); await kv.put("cron:hisent:" + sym + ":" + day, "1", { expirationTtl: 2 * 86400 }); sent++; }
    }
  }
  return "stock alerts sent: " + sent;
}


// ---------- 1c. Limit-order radar (Nov 24): Dec 1 plan picks; one push per pick when it pulls back to a good entry, with the limit price to set ----------
// Good entry = regular session open and price at least 4% under its 20-day high, or under its 20-day average. Limit = 0.3% under the last price. One push per pick per day; re-arms after it recovers within 2% of the high.
const RADAR = { VOO: 3000, NVDA: 1000, META: 1200, GOOGL: 500, AVGO: 900, MELI: 700, TSM: 700 };   // US$ per pick for the Dec 1 deposit
const RADAR_UNTIL = "2026-12-15";   // stops by itself
async function radar(env, d) {
  const day = iso(new Date(Date.now() - 4 * 3600e3));
  if (day > RADAR_UNTIL || !(await pref(env, "radar"))) return "radar off";
  const kv = env.LIMITS, open = new Set((d.ordenes || []).map(o => String(o.t || o.sym || "").toUpperCase())), hits = [];
  for (const [sym, usd] of Object.entries(RADAR)) {
    if (open.has(sym)) continue;   // you already have a limit order for it
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?interval=1d&range=1mo`, { headers: { "user-agent": "Mozilla/5.0" } });
    if (!r.ok) continue;
    const res = (await r.json()).chart.result[0], m = res.meta, cl = (res.indicators.quote[0].close || []).filter(Boolean).slice(-20);
    const reg = (m.currentTradingPeriod || {}).regular || {}, now = Date.now() / 1000;
    if (!(now >= reg.start && now <= reg.end) || cl.length < 10) continue;   // market closed: nothing to act on
    const px = m.regularMarketPrice, hi = Math.max(...cl, px), avg = cl.reduce((a, b) => a + b, 0) / cl.length, dd = px / hi - 1, ak = "cron:rd:" + sym;
    if (dd > -0.02) { await kv.delete(ak); continue; }
    if ((dd <= -0.04 || px < avg) && !(await kv.get(ak))) {
      const lim = Math.floor(px * 0.997 * 100) / 100, sh = Math.floor(usd / lim * 10000) / 10000;
      hits.push({ sym, dd, lim, sh, usd }); await kv.put(ak, "1", { expirationTtl: 20 * 3600 });
    }
  }
  if (hits.length) {   // one push per run; says plainly these are buy ideas, not holdings
    const one = hits.length === 1 ? hits[0] : null;
    await push(env, one ? `Dec 1 pick · ${one.sym} dipped ${(Math.abs(one.dd) * 100).toFixed(1)}%` : `Dec 1 picks · ${hits.length} dipped`,
      one ? `Not bought yet. Limit US$${one.lim.toFixed(2)} · about ${one.sh} shares for US$${one.usd.toLocaleString("en-US")}` : "Not bought yet. " + hits.map(h => `${h.sym} limit US$${h.lim.toFixed(2)}`).join(" · "), APP + "#stocks", "radar");
  }
  return "radar sent: " + hits.length;
}

// ---------- 1d. Dip alerts (Dec 18): Marco's buy plan lives in invest/ibkr.plan (rows with dips [[usd, limit], ...]). One push per dip level per day when the price reaches it (within 1%). Alerts only; Pato never trades ----------
async function dipAlerts(env, d) {
  const rows = ((d.plan || {}).filas || []).filter(r => (r.dips || []).length);
  if (!rows.length || !(await pref(env, "radar"))) return "dips off";
  const day = iso(new Date(Date.now() - 4 * 3600e3)), kv = env.LIMITS, hits = [];
  for (const r of rows) {
    const levels = r.dips.filter(([, lim]) => !(d.ordenes || []).some(o => String(o.t).toUpperCase() === r.t && Math.abs(Number(o.limite) / lim - 1) < 0.005));   // already has a real order at this level: no alert
    if (!levels.length) continue;
    const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${r.t}?interval=1d&range=5d`, { headers: { "user-agent": "Mozilla/5.0" } });
    if (!res.ok) continue;
    const m = (await res.json()).chart.result[0].meta, reg = (m.currentTradingPeriod || {}).regular || {}, now = Date.now() / 1000;
    if (!(now >= reg.start && now <= reg.end)) continue;
    const px = m.regularMarketPrice;
    for (const [usd, lim] of levels) {
      const k = `cron:dip:${r.t}:${lim}:${day}`;
      if (px <= lim * 1.01 && !(await kv.get(k))) { hits.push({ t: r.t, px, usd, lim }); await kv.put(k, "1", { expirationTtl: 24 * 3600 }); }
    }
  }
  if (hits.length) await push(env, hits.length === 1 ? `${hits[0].t} reached your dip level` : `${hits.length} stocks reached your dip levels`,
    hits.map(h => `${h.t} US$${h.px.toFixed(2)} (plan: US$${h.usd} at ${h.lim})`).join(" · "), APP + "#stocks", "dips");
  return "dips sent: " + hits.length;
}

// "Expected income is late": an expected date (config fijos) passed with no matching payment logged. Once per date, checked every morning with the loan reminders.
async function lateIncome(env, dry) {
  if (!(await pref(env, "late"))) return "late off";
  const today = iso(new Date(Date.now() - 4 * 3600e3)), cfg = (await getDoc(env, "config", "main")) || {};
  const entries = (await listCol(env, "entries")).filter(e => e.type !== "out" && !e.extra);
  const lines = [], keys = [];
  for (const f of cfg.fijos || []) {
    if (!Array.isArray(f.dias) || f.pausado || f.semanal) continue;
    for (let back = 1; back <= 10; back++) {
      const d = addDays(today, -back), dt = new Date(d + "T12:00:00Z"), day = dt.getUTCDate();
      const hit = f.dias.some(x => x === "fin" ? day === lastDay(dt.getUTCFullYear(), dt.getUTCMonth()) : Number(x) === day);
      if (!hit || (f.hasta && d > f.hasta) || (f.omitir || []).includes(d)) continue;
      const k = "cron:late:" + normS(f.fuente) + ":" + d;
      if (await env.LIMITS.get(k)) continue;
      const got = entries.some(e => normS(e.source) === normS(f.fuente) && e.date && Math.abs(daysBetween(d, e.date)) <= 7);
      if (got) continue;
      const amt = (f.montos && f.montos[d]) || f.monto;
      lines.push(`${f.fuente}${amt ? " · " + (f.aprox ? "~" : "") + rd(amt) : ""} · expected ${d.slice(5)}`); keys.push(k);
    }
  }
  if (!lines.length) return "no late income";
  if (dry) return "WOULD SEND: " + lines.join(" | ");
  const n = await push(env, "Expected income is late", lines.join("\n"), APP + "#savings", "late-income");
  for (const k of keys) await env.LIMITS.put(k, "1", { expirationTtl: 20 * 86400 });
  return `late income push to ${n} phone(s): ${lines.length}`;
}

// ---------- "Pato is watching" alerts (Dec 23, Marco): spending limit and Play limit. One push per level per month (80% and over), never at night (10 PM to 7 AM DR; the 8:42 AM run catches up). The app leaves its numbers in prefs/watch (used, limit); for Spend we add the charges logged since the app last saved. Pato never moves money ----------
const spendCounts = t => t.status === "Aprobada" && !t.excluded && !t.own && !t.past && !t.dupe && !t.refundPending && ["consumo", "manual", "transfer"].includes(t.kind);
async function watchAlerts(env) {
  const dr = new Date(Date.now() - 4 * 3600e3), day = iso(dr), mk = day.slice(0, 7), hr = dr.getUTCHours();
  if (hr >= 22 || hr < 7) return "watch: quiet hours";
  if (!(await pref(env, "budget"))) return "watch: off";
  const w = await getDoc(env, "prefs", "watch"); if (!w || w.mk !== mk) return "watch: no snapshot for this month";
  const out = [];
  const level = async (area, used, lim, title80, titleOver) => {
    const r = used / lim, lvl = r >= 1 ? "over" : r >= 0.8 ? "close" : ""; if (!lvl) return;
    const k = `cron:watch:${area}:${mk}:${lvl}`; if (await env.LIMITS.get(k)) return;
    const n = await push(env, lvl === "over" ? titleOver : title80, lvl === "over" ? `${rd(used)} of ${rd(lim)}` : `${rd(used)} of ${rd(lim)} so far`, APP, "watch-" + area);
    if (n) { await env.LIMITS.put(k, "1", { expirationTtl: 40 * 86400 }); if (lvl === "over") await env.LIMITS.put(`cron:watch:${area}:${mk}:close`, "1", { expirationTtl: 40 * 86400 }); out.push(area + " " + lvl); }
  };
  if (w.spend && w.spend.lim > 0) {
    let used = Number(w.spend.used) || 0;
    if (used / w.spend.lim >= 0.5) {   // only look at the new charges when it matters
      const since = Number(w.at) || 0;
      used += (await listCol(env, "spend")).filter(t => spendCounts(t) && Number(t.ts || t.createdAt || 0) > since && (t.date || "").slice(0, 7) === mk).reduce((a, t) => a + (Number(t.rd) || 0), 0);
      await level("spend", used, w.spend.lim, `${rd(w.spend.lim - used)} left of your spending limit`, `You passed your ${rd(w.spend.lim)} spending limit`);
    }
  }
  if (w.play && w.play.lim > 0 && (w.play.from || "") <= day)
    await level("play", Number(w.play.used) || 0, w.play.lim, `${rd(w.play.lim - w.play.used)} left of your Play limit`, `You passed your ${rd(w.play.lim)} Play limit`);
  return "watch: " + (out.join(", ") || "nothing new");
}
// Biggest fall of each stock you hold over the last year (peak to low), refreshed once a day. The app uses it to say what a repeat of that fall would cost (invest/dd). Real Yahoo prices, no Claude credit.
async function ddRefresh(env) {
  const prev = (await getDoc(env, "invest", "dd")) || {};
  const inv = (await getDoc(env, "invest", "ibkr")) || {}, held = (inv.posiciones || []).filter(x => Number(x.sh) > 0), syms = [...new Set(held.map(x => x.t))], free = new Set(held.filter(x => x.regalo).map(x => x.t)), dd = { ...(prev.dd || {}) };
  if (prev.at && Date.now() - prev.at < 20 * 3600e3 && syms.every(t => dd[t] && dd[t].ath)) return "dd fresh";
  for (const sym of syms) {
    try {
      const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=1y`, { headers: { "user-agent": "Mozilla/5.0" } }); if (!r.ok) continue;
      const q = (await r.json()).chart.result[0].indicators.quote[0], c = (q.close || []).filter(x => x > 0); if (c.length < 60) continue;
      const o = { ...(dd[sym] || {}) };
      if (!free.has(sym)) { let pk = c[0], worst = 0; for (const x of c) { pk = Math.max(pk, x); worst = Math.min(worst, x / pk - 1); } o.dd = Math.round(-worst * 1000) / 1000; }
      // highest price of the past year (daily highs, split-adjusted by Yahoo); the app shows how far the price is below it
      const hs = (q.high || []).filter(x => x > 0); o.hi = Math.round(Math.max(...(hs.length ? hs : c)) * 100) / 100;
      // highest price ever (monthly bars over the whole history, split-adjusted by Yahoo)
      try { const r2 = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1mo&range=max`, { headers: { "user-agent": "Mozilla/5.0" } });
        if (r2.ok) { const h2 = ((await r2.json()).chart.result[0].indicators.quote[0].high || []).filter(x => x > 0); if (h2.length) o.ath = Math.round(Math.max(...h2, o.hi) * 100) / 100; } } catch (e) { console.log("ath", sym, String(e).slice(0, 80)); }
      dd[sym] = o;
    } catch (e) { console.log("dd", sym, String(e).slice(0, 80)); }
  }
  await patchDoc(env, "invest", "dd", { at: Date.now(), dd });
  return "dd refreshed: " + Object.keys(dd).join(",");
}
// every morning: earnings coming up and payments you owe (7 days, 2 days, today), once each
async function watchDaily(env) {
  const day = iso(new Date(Date.now() - 4 * 3600e3)), out = [];
  const inv = (await getDoc(env, "invest", "ibkr")) || {};
  for (const e of (await pref(env, "move")) ? inv.eventos || [] : []) {
    if (!/earn/i.test(e.txt || "") || !e.fecha) continue; const d = daysBetween(day, e.fecha); if (![7, 1].includes(d)) continue;
    const k = `cron:watch:earn:${e.t}:${e.fecha}:${d}`; if (await env.LIMITS.get(k)) continue;
    if (await push(env, `${e.t} earnings ${d === 1 ? "tomorrow" : "in 7 days"}`, "Prices can move a lot after earnings", APP + "#stocks", "earn-" + e.t)) { await env.LIMITS.put(k, "1", { expirationTtl: 10 * 86400 }); out.push(e.t); }
  }
  const owe = [];
  for (const x of (await pref(env, "loan")) ? await listCol(env, "topay") : []) { const left = (Number(x.total) || 0) - (Number(x.pagado) || 0); if (left < 0.5 || !x.vence) continue; const d = daysBetween(day, x.vence); if ([7, 2, 0].includes(d) || d < 0 && d >= -3) owe.push({ x, d, left }); }
  const fresh = []; for (const o of owe) { const k = `cron:watch:owe:${o.x.id}:${o.d}`; if (!(await env.LIMITS.get(k))) fresh.push({ ...o, k }); }
  if (fresh.length && await push(env, fresh.some(o => o.d <= 0) ? "A payment you owe is due" : "Payments you owe", fresh.map(o => `${cap(String(o.x.nombre || ""))} · ${rd(o.left)} · ${o.d === 0 ? "due today" : o.d < 0 ? "was due " + (-o.d) + " day(s) ago" : "in " + o.d + " days"}`).join("\n"), APP, "watch-owe")) { for (const o of fresh) await env.LIMITS.put(o.k, "1", { expirationTtl: 10 * 86400 }); out.push("owe"); }
  return "watch daily: " + (out.join(", ") || "nothing");
}
async function daily(env, dry) { const a = await loans(env, dry).catch(e => "loans ERROR " + String(e)); const b = await lateIncome(env, dry).catch(e => "late ERROR " + String(e)); const c = dry ? "" : await watchAlerts(env).catch(e => "watch ERROR " + String(e)); const d = dry ? "" : await watchDaily(env).catch(e => "watchd ERROR " + String(e)); const e2 = dry ? "" : await ddRefresh(env).catch(e => "dd ERROR " + String(e)); return a + " | " + b + " | " + c + " | " + d + " | " + e2; }

// ---------- Web Push (RFC 8291 aes128gcm + VAPID) ----------
const b64u = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hmac(key, data) { const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return new Uint8Array(await crypto.subtle.sign("HMAC", k, data)); }
async function vapid(env, endpoint) {
  const pem = String(env.VAPID_PRIVATE || "").replace(/-----[A-Z ]+-----|\s/g, "");
  const key = await crypto.subtle.importKey("pkcs8", unb64(pem.replace(/\+/g, "-").replace(/\//g, "_")), { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = await crypto.subtle.exportKey("jwk", key);
  const pub = cat(new Uint8Array([4]), unb64(jwk.x), unb64(jwk.y));
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: APP })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(head + "." + claims)));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${b64u(pub)}`;
}
async function encrypt(sub, data) {
  const uaPub = unb64(sub.keys.p256dh), auth = unb64(sub.keys.auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const ua = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: ua }, as.privateKey, 256));
  const ikm = (await hmac(await hmac(auth, secret), cat(enc.encode("WebPush: info\0"), uaPub, asPub, new Uint8Array([1])))).slice(0, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16)), prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  const k = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, k, cat(data, new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPub.length]), asPub, ct);
}
async function push(env, title, body, url, tag) {
  if (!env.VAPID_PRIVATE) throw new Error("VAPID_PRIVATE is not set");
  const doc = (await getDoc(env, "prefs", "push")) || {}, subs = doc.subs || [], keep = []; let ok = 0;
  const payload = enc.encode(JSON.stringify({ title, body, url, tag }));
  for (const s of subs) {
    try {
      const r = await fetch(s.endpoint, { method: "POST", body: await encrypt(s, payload), headers: {
        "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "86400", urgency: "high", authorization: await vapid(env, s.endpoint) } });
      if (r.status === 404 || r.status === 410) continue;   // phone unsubscribed: forget it
      if (r.ok) ok++; else console.log("push failed", r.status, (await r.text()).slice(0, 200));
      keep.push(s);
    } catch (e) { console.log("push failed", String(e)); keep.push(s); }
  }
  if (keep.length !== subs.length) await patchDoc(env, "prefs", "push", { subs: keep });
  return ok;
}

// Pato Daily health (Marco Nov 14): 35 minutes after each drop (7:35am, 1:35pm, 7:35pm DR) the pato-ai worker has either published the edition or kept the last good one.
// It leaves a note in KV ("edh:<drop>"); if the drop was not clean, push Marco's phone a one-line reason, once per drop.
async function editionHealth(env) {
  const idx = Math.floor((Date.now() - 11 * 3600e3) / (6 * 3600e3)), sent = "cron:edalert:" + idx;
  if (await env.LIMITS.get(sent)) return "already alerted";
  const h = await env.LIMITS.get("edh:" + idx, "json");
  let body = "";
  if (!h) body = "this drop was not built; the last edition is still showing";
  else if (h.level === "hard") body = "drop failed the check, last good edition kept: " + (h.reasons || []).slice(0, 2).join("; ");
  else if (h.level === "soft") body = "published with a note: " + (h.reasons || []).slice(0, 2).join("; ");
  if (h && h.pub) { const dk = "cron:dropsent:" + idx; if (!(await env.LIMITS.get(dk)) && await pref(env, "drop")) {
    const E = await env.LIMITS.get("ed9n:" + idx, "json").catch(() => null), top = E && E.b && E.b.big && (E.b.big.h || E.b.big.title);
    if (top) { await env.LIMITS.put(dk, "1", { expirationTtl: 2 * 86400 }); await push(env, "New Pato drop", String(top).slice(0, 140), "./", "pato-drop"); } } }
  if (!body) return "edition ok";
  await env.LIMITS.put(sent, "1", { expirationTtl: 2 * 86400 });
  return "not clean (no push; Nov 30: users never get a push about a failed drop): " + body;
}
// "Close your day" (Marco Dec 21: "at 11 pm"): one push a night, at 11 PM DR. pato-ai's 5-minute cron calls it (the free plan has no cron trigger left).
// It stays quiet if the day is already closed or the alert is off. The purchase rule is the same as window.__closeApi in index.html.
const CLOSE_SKIP = ["fees", "gifts", "family", "errands"];
const closeCounts = t => t.status === "Aprobada" && !t.excluded && !t.own && !t.past && !t.dupe && !t.refundPending && ["consumo", "manual", "transfer"].includes(t.kind) && !CLOSE_SKIP.includes(t.cat) && !/errand/i.test(t.merchant || "") && (Number(t.rd) || Number(t.amount) || 0) > 0;
const CLOSE_PAUSED = true;   // Dec 23 (Marco): "Close your day" is off for now; set to false (and PAUSED in index.html) to bring it back
async function closeDay(env, now = Date.now()) {
  if (CLOSE_PAUSED) return "paused";
  const dr = new Date(now - 4 * 3600e3), day = iso(dr);
  if (dr.getUTCHours() !== 23) return "not 11 PM";
  const key = "cron:close:" + day;
  if (await env.LIMITS.get(key)) return "already sent";
  if (!(await pref(env, "close"))) return "close off";
  if (await getDoc(env, "closed", day)) return "already closed";
  const n = (await listCol(env, "spend")).filter(t => t.date === day && closeCounts(t)).length;
  const ok = await push(env, "Close your day", n ? `${n} purchase${n > 1 ? "s" : ""} to look back at.` : "Nothing to look back at. One tap closes it.", APP + "#close", "close-day");
  if (ok) await env.LIMITS.put(key, "1", { expirationTtl: 2 * 86400 });   // no phone reached: the next 5-minute run tries again
  return `close push sent to ${ok} phone(s), ${n} purchase(s)`;
}
export { closeDay, flexSync, flexParse, stocks, loans, daily, lateIncome, stockAlerts, dueOf, dueDates, editionHealth };
export default {
  async scheduled(ev, env, ctx) {
    const job = ev.cron === "42 12 * * *" ? daily : stocks;
    ctx.waitUntil(job(env, false).then(m => console.log(m)).catch(e => console.log("ERROR", String(e))));
  },
  async fetch(req, env) {
    // called by the pato-ai worker (service binding) 35 minutes after each Pato Daily drop; the free plan allows only 5 cron triggers, so pato-ai's 5-minute cron does the timing
    if (new URL(req.url).pathname === "/health" && req.headers.get("x-edition-check") === "1") return new Response(await editionHealth(env).catch(e => "error " + String(e).slice(0, 100)), { status: 200 });
    if (new URL(req.url).pathname === "/closeday" && req.headers.get("x-close-day") === "1") return new Response(await closeDay(env).then(m => { console.log(m); return m; }).catch(e => { console.log("close ERROR", String(e)); return "error"; }), { status: 200 });
    const u = new URL(req.url);
    if (u.pathname === "/pay" && (req.method === "POST" || req.method === "GET")) {   // Apple Pay tap from the iPhone Shortcut (Nov 24): ?t=<token from Pato > Settings > Apple Pay>, body {amount, merchant, card}
      // Nov 28: every hit leaves a trace in spendMeta/applepay (when, what came in, what happened) so a missing tap can be told apart from a failed one
      /* Dec 26: keep the last 60 hits (not only the latest), so a tap that never arrived can be told apart from one that was refused */
      const trace = async o => { try { const at = new Date().toISOString(), cur = (await getDoc(env, "spendMeta", "applepay").catch(() => null)) || {}, hits = [{ at, ...o }].concat(Array.isArray(cur.hits) ? cur.hits : []).slice(0, 60); await patchDoc(env, "spendMeta", "applepay", { at, ...o, hits }); } catch (e) { console.log("trace", String(e).slice(0, 100)); } };
      const tok = await env.LIMITS.get("pay:token"), t = u.searchParams.get("t") || "";
      if (!tok || t.length !== tok.length || [...t].reduce((x, c, i) => x | (c.charCodeAt(0) ^ tok.charCodeAt(i)), 0) !== 0) { if (!(await env.LIMITS.get("cron:paybad"))) { await env.LIMITS.put("cron:paybad", "1", { expirationTtl: 60 }); await trace({ result: "bad token", tokenLen: t.length }); } return new Response("no", { status: 403 }); }
      let b = {}, raw = "";
      if (req.method === "POST") { raw = await req.text(); try { b = JSON.parse(raw); } catch (e) { try { b = Object.fromEntries(new URLSearchParams(raw)); } catch (e2) {} } }
      for (const [k, v] of u.searchParams) if (k !== "t" && b[k] === undefined) b[k] = v;
      if (b && typeof b === "object") b = Object.fromEntries(Object.entries(b).map(([k, v]) => [String(k).trim().toLowerCase(), v]));   // Nov 28: Marco's Shortcut sent "amount " (trailing space)
      const amount = b.amount ?? b.Amount ?? b.total, merchant = String(b.merchant ?? b.Merchant ?? b.name ?? b.store ?? "").trim() || "Apple Pay";   // some terminals send no merchant: still log it
      if (amount === undefined || amount === null || String(amount).trim() === "") { await trace({ result: "missing amount", body: raw.slice(0, 300) }); return new Response("missing amount", { status: 400 }); }
      const dk = "cron:pay:" + String(amount) + "|" + merchant.slice(0, 30);
      if (await env.LIMITS.get(dk)) { await trace({ result: "dup", body: raw.slice(0, 300) }); return new Response("dup", { status: 200 }); }   // the automation fired twice for one tap
      await env.LIMITS.put(dk, "1", { expirationTtl: 90 });
      try {
        const r = await ingestPay(fsStore(env), { amount, currency: b.currency, merchant, card: b.card || b.pass || b.Card || "" });
        await trace({ result: r.result, body: raw.slice(0, 300) });
        // Nov 30: no "Logged" push for his own Apple Pay taps (he knows he paid); errors below still push
        await watchAlerts(env).catch(e => console.log("watch", String(e).slice(0, 100)));
        return new Response(JSON.stringify(r), { status: 200, headers: { "content-type": "application/json" } });
      } catch (e) { await env.LIMITS.delete(dk).catch(() => 0); console.log("pay failed", String(e).slice(0, 200)); await trace({ result: "error", err: String(e).slice(0, 200), body: raw.slice(0, 300) }); await push(env, "Couldn't log your Apple Pay tap", merchant + " · " + String(amount), APP + "#spend", "applepay-err").catch(() => 0); return new Response("error", { status: 503 }); }
    }
    if (req.method === "POST" && u.pathname === "/watchlog") {   // Nov 28: pato-mail reports each watcher run here; kept in spendMeta/mailwatch (last 20 runs that did something)
      const key = await env.LIMITS.get("gm:notifykey");
      if (!key || req.headers.get("x-notify-key") !== key) return new Response("no", { status: 403 });
      const b = await req.json().catch(() => ({})), cur = (await getDoc(env, "spendMeta", "mailwatch").catch(() => null)) || {};
      const runs = [{ at: new Date().toISOString(), result: String(b.result || "").slice(0, 200), steps: (b.steps || []).slice(0, 12).map(x => String(x).slice(0, 160)) }].concat(Array.isArray(cur.runs) ? cur.runs : []).slice(0, 20);
      await patchDoc(env, "spendMeta", "mailwatch", { runs, at: runs[0].at }).catch(e => console.log("watchlog", String(e).slice(0, 80)));
      return new Response("ok", { status: 200 });
    }
    if (req.method === "POST" && u.pathname === "/notify") {   // instant bank alert from pato-mail (shared key in KV, so only our own workers can use it)
      const key = await env.LIMITS.get("gm:notifykey");
      if (!key || req.headers.get("x-notify-key") !== key) return new Response("no", { status: 403 });
      const b = await req.json().catch(() => ({})); if (!b.title) return new Response("missing title", { status: 400 });
      if (!(await pref(env, "bank").catch(() => true))) return new Response("off", { status: 200 });
      let logged = "", body = String(b.body || "");
      if (b.alert && await pref(env, "autolog").catch(() => true)) {   // auto-logging (Nov 17): a failure never blocks the push, it says so in it
        try { logged = await ingest(fsStore(env), b.alert); } catch (e) { logged = "error"; console.log("ingest failed", String(e).slice(0, 200)); await env.LIMITS.put("cron:ingesterr", String(e).slice(0, 300) + " @" + new Date().toISOString(), { expirationTtl: 7 * 86400 }).catch(() => 0); 
          // Nov 19: do NOT push as if all is well and mark the email seen: answer 503 so pato-mail tries the same email again (for 48 h) once the cause is fixed, and warn once per 6 h
          if (!(await env.LIMITS.get("cron:ingestwarn"))) { await env.LIMITS.put("cron:ingestwarn", "1", { expirationTtl: 6 * 3600 }); await push(env, "Pato can't log your bank emails", "Add BOT_PASSWORD to pato-cron in Cloudflare", "./", "bank-logerr").catch(() => 0); }
          return new Response("ingest error", { status: 503 }); } }
      const lm = /LOAN\|([^|]+)\|(\d+)\|(\d+)/.exec(logged);   // Nov 23: a loan payment was matched and marked received
      if (lm) await push(env, "Loan payment received", `${cap(lm[1])} · ${rd(Number(lm[2]))}` + (Number(lm[3]) > 0 ? ` · ${rd(Number(lm[3]))} left` : " · paid off"), APP + "#loans", "loan-paid-" + lm[1].slice(0, 20)).catch(() => 0);
      const wm = /WHY\|([\w-]+)\|([\d.]+)\|(.*)$/.exec(logged);   // Dec 5 (Marco): a transfer to a person asks what it was (Spending / Gift / Loan / Repayment)
      if (wm) await push(env, `${rd(Number(wm[2]))} to ${String(wm[3]).split(" ").slice(0, 2).join(" ")}`, "What was it? Tap to pick", APP + "#why=" + wm[1], "why-" + wm[1].slice(0, 40)).catch(() => 0);
      if (b.alert && b.alert.kind === "receipt") return new Response("ok quiet | " + logged, { status: 200 });   // receipts never push (Nov 24): the bank alert or the Apple Pay tap already told Marco; the receipt only adds details or a row
      // Nov 30 (Marco): no push for payments he makes himself (card charges, transfers out, cash withdrawals); they are still logged. Declined, reversed, deposits and money in still push.
      const al = b.alert || {};
      if (["card", "transfer", "cash"].includes(al.kind) && !/Declinada|Rechazada|Reversada/i.test(String(al.status || ""))) { await watchAlerts(env).catch(e => console.log("watch", String(e).slice(0, 100))); return new Response("ok quiet own payment" + (logged ? " | " + logged : ""), { status: 200 }); }
      try { return new Response("ok " + await push(env, String(b.title).slice(0, 80), body.slice(0, 160), "./", String(b.tag || "bank").slice(0, 60)) + (logged ? " | " + logged : ""), { status: 200 }); }
      catch (e) { return new Response("error " + String(e).slice(0, 120), { status: 500 }); }
    }
    if (u.pathname === "/flex" && env.BOT_PASSWORD && u.searchParams.get("pw") === env.BOT_PASSWORD)   // open once to preview, add &apply=1 to write
      return new Response(await flexSync(env, u.searchParams.get("apply") !== "1").catch(e => "ERROR " + String(e).slice(0, 200)), { status: 200 });
    return new Response("pato-cron: runs on a schedule (stocks, loan reminders)", { status: 200 });
  },
};
