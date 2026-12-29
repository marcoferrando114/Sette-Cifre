// Pato service worker (Dec 5: "what was it?" pushes open the picker): Smart alerts (push notifications) and a fast open.
// Marco Nov 25: "the app can open faster". The app shell (page + scripts + icons) is served from the phone's cache instantly and refreshed in the background, so the next open is current. A new version is picked up by the version check in the page (it reloads with ?v=...), which always goes to the network. Data, fonts and workers are never cached here.
// Dec 29 (Marco, "Something happened"): his phone got only part of the page and showed it. The page is now kept once, under PAGE, and only when it is whole (it ends with </html>). The same name (SHELL) and key are used by pato-whole-js in index.html, which stores a new version there before switching to it.
const SHELL = "pato-shell-2", PAGE = new URL("./", self.location.href).href;
const ver = r => (r && r.headers.get("x-pato-v")) || "";
async function keep(text) {
  const m = /window\.STAKD_V = "(\d{14})"/.exec(text);
  if (!m || !/<\/html>\s*$/.test(text)) throw new Error("cut page");
  const page = () => new Response(text, { headers: { "content-type": "text/html; charset=utf-8", "x-pato-v": m[1] } });
  try { const c = await caches.open(SHELL); if (m[1] >= ver(await c.match(PAGE))) await c.put(PAGE, page()); } catch (_) {}
  return page();
}
const whole = async () => { const res = await fetch(PAGE, { cache: "no-cache" }); if (!res.ok) throw new Error("page " + res.status); return keep(await res.text()); };
const wait = ms => new Promise(f => setTimeout(f, ms));
// the page checks for new versions itself; this is the safety net if that ever fails
async function later(v) { await wait(12000); const j = await (await fetch("version.json?t=" + Date.now(), { cache: "no-store" })).json(); const c = await caches.open(SHELL); if (j.v > v && j.v > ver(await c.match(PAGE))) await whole(); }
async function openPage(e, want) {
  const hit = await (await caches.open(SHELL)).match(PAGE);
  if (hit && (!want || (/^\d{14}$/.test(want) && want <= ver(hit)))) { e.waitUntil(later(ver(hit)).catch(() => 0)); return hit; }
  if (hit) { const net = whole(); e.waitUntil(net.catch(() => 0)); return Promise.race([net.catch(() => hit), wait(10000).then(() => hit)]); }
  const res = await fetch(e.request);   // nothing kept yet: straight from the network, the page itself notices if it is cut
  if (res.ok && res.type === "basic") e.waitUntil(res.clone().text().then(keep).catch(() => 0));
  return res;
}
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(whole().catch(() => 0)); });
self.addEventListener("activate", e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith("pato-shell-") && k !== SHELL) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== self.location.origin || /version\.json$|sw\.js$/.test(u.pathname) || u.searchParams.has("get")) return;
  if (r.mode === "navigate" && (u.origin + u.pathname === PAGE || u.origin + u.pathname === PAGE + "index.html")) return e.respondWith(openPage(e, u.searchParams.get("v")));
  if (!(r.mode === "navigate" || /\.(js|png|webp|webmanifest|svg|css)$/.test(u.pathname))) return;
  e.respondWith((async () => {
    const c = await caches.open(SHELL), hit = await c.match(r);
    const net = fetch(r).then(res => { if (res && res.ok && res.type === "basic") c.put(r, res.clone()).catch(() => 0); return res; });
    if (hit) { e.waitUntil(net.catch(() => 0)); return hit; }
    return net;
  })());
});
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : "" }; }
  // iPhone already adds its own "from Pato" line under the title, so the title is the alert's own heading
  // ("Payment received") and "Pato" shows once (Marco, Nov 15)
  e.waitUntil(self.registration.showNotification(d.title || "Pato", {
    body: d.body || "", icon: "icon-192.png", badge: "icon-192.png", tag: d.tag || undefined, data: { url: d.url || "./" }
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const u = (e.notification.data && e.notification.data.url) || "./";
    for (const c of all) { if ("focus" in c) { if (/remind/.test(u)) c.postMessage({ go: "remind" }); const w = /#why=([\w-]+)/.exec(u); if (w) c.postMessage({ why: w[1] }); if (/#close/.test(u)) c.postMessage({ go: "close" }); return c.focus(); } }
    return self.clients.openWindow((e.notification.data && e.notification.data.url) || "./");
  })());
});
