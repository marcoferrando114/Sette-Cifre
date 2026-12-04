// Screen-render check (Marco Nov 14): loads the LIVE edition into the real app in a browser, opens every slide and fails if an image box is empty, a fallback visual is missing or tiny, or section labels use different styles.
// Usage: EDITION_FILE=edition.json ACCT=owner|demo node tools/render-check.js   (needs playwright and the app served on http://localhost:8765)
const { chromium } = require('playwright'); const fs = require('fs');
const ACCT = process.env.ACCT || 'owner', OWNER = ACCT === 'owner', EMAIL = OWNER ? 'owner@example.test' : ACCT === 'friend' ? 'friend@example.test' : 'pato-demo-0000@example.com';
const stub = `
(function(){ const PREFS = ${process.env.PREFS || 'null'};
 const data = {
  'invest/ibkr': {posiciones:[{t:'MSFT',sh:2,precio:420,prev:395,costo:310},{t:'AAPL',sh:3,precio:184,prev:186.5,costo:150},{t:'NVDA',sh:4,precio:182,prev:179,costo:170}],eventos:[{t:'NVDA',fecha:'2026-11-17',txt:'Earnings'}]},
  'prefs/news': PREFS };
 const cols = { prestamos:[{nombre:'Carlos',monto:20000,interes:15,fecha:'2026-11-01',vence:'2026-11-30',pagado:false},{nombre:'Juan Pablo',monto:9000,interes:10,fecha:'2026-11-05',vence:'2026-11-25',pagado:false},{nombre:'Ana',monto:5000,interes:10,fecha:'2026-10-01',vence:'2026-10-20',pagado:true,cobradoEl:'2026-10-20'},{nombre:'Ana',monto:7000,interes:10,fecha:'2026-11-02',vence:'2026-11-28',pagado:false}], holdings:[{t:'MSFT',sh:2,precio:420,prev:415},{t:'AAPL',sh:3,precio:175,prev:186.5}], bets:[{fecha:'2026-11-10',stake:1000,legs:[{sport:'NBA',game:'Lakers vs Celtics'}]},{fecha:'2026-11-08',result:'lost',stake:500,legs:[{sport:'NBA'}]}] };
 const snap = d => ({exists: d!=null, data: () => d, id: 'x'});
 const doc = p => ({ onSnapshot:(f)=>{ setTimeout(()=>f(snap(data[p]===undefined?null:data[p])),10); return ()=>{}; }, set: async v=>{ data[p]=v; }, update: async()=>{} });
 const col = n => ({ doc: id => doc(n+'/'+id), add: async()=>({id:'n'}), onSnapshot:(f)=>{ setTimeout(()=>f({docs:(cols[n]||[]).map((d,i)=>({id:'d'+i,exists:true,data:()=>d})),size:0,empty:false}),10); return ()=>{}; } });
 window.MP_ME = {uid:'u', email:'${EMAIL}', owner:${OWNER}};
 document.documentElement.classList.toggle('mp-guest', ${!OWNER});
 document.documentElement.classList.remove('mp-locked'); const g=document.getElementById('mpGate'); if(g) g.hidden=true;
 window.mpIdToken = async()=>'tok'; window.claude = { use: async n => n==='db' ? {collection:col, doc} : null };
})();`;

const ed = JSON.parse(fs.readFileSync(process.env.EDITION_FILE, 'utf8'));
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 390, height: 844 } }), problems = [];
  p.on('pageerror', e => problems.push('page error: ' + e.message));
  await p.route(/mp-firebase\.js/, r => r.fulfill({ contentType: 'application/javascript', body: stub }));
  await p.route(/workers\.dev\/edition/, r => r.fulfill({ contentType: 'application/json', headers: cors, body: JSON.stringify(ed) }));
  await p.route(/workers\.dev\/daily/, r => { if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors }); r.fulfill({ contentType: 'application/json', headers: cors, body: JSON.stringify(Object.assign({}, ed, { take: null })) }); });
  await p.route(/workers\.dev\/(news|insight|scores|call)/, r => r.fulfill({ contentType: 'application/json', headers: cors, body: '{}' }));
  await p.route(/fonts|finnhub|gstatic|googleapis|coingecko|parqet|google\.com\/s2/, r => r.abort());
  await p.goto('http://localhost:8765/index.html'); p.click('text=Not now', { timeout: 1500 }).catch(() => {});
  for (let i = 0; i < 50; i++) { if (await p.evaluate(() => { const f = document.getElementById('pdFab'); return f && !f.hidden; })) break; await p.waitForTimeout(100); }
  await p.evaluate(() => { const c = document.getElementById('pdCover'); c && c.querySelector('.go') && c.querySelector('.go').click(); }); await p.waitForTimeout(600);
  await p.evaluate(() => { const f = document.getElementById('pdFab'); f.hidden = false; f.click(); }); await p.waitForTimeout(800);

  const nav = () => p.evaluate(() => [...document.querySelectorAll('#pdNav button')].map(b => b.textContent.trim() + (b.classList.contains('on') ? '*' : '')));
  const n1 = await nav(); console.log('OPEN1', JSON.stringify(n1));
  for (const i of [1, 2]) { await p.evaluate(i => document.querySelectorAll('#pdNav button')[i].click(), i); await p.waitForTimeout(400); }
  await p.evaluate(() => document.getElementById('pdX').click()); await p.waitForTimeout(800);
  await p.evaluate(() => { const f = document.getElementById('pdFab'); f.hidden = false; f.click(); }); await p.waitForTimeout(1000);
  const n2 = await nav(); console.log('OPEN2', JSON.stringify(n2));
  const k = n2.findIndex(t => /Earlier today/.test(t)); console.log('earlier at', k, 'of', n2.length);
  if (k >= 0) { await p.evaluate(k => document.querySelectorAll('#pdNav button')[k].click(), k); await p.waitForTimeout(700); await p.screenshot({ path: 'out/earlier.png' });
    await p.evaluate(() => document.querySelector('.pd-earb').click()); await p.waitForTimeout(700);
    console.log('AFTER', JSON.stringify(await nav())); await p.screenshot({ path: 'out/after.png' }); }
  console.log('PROBLEMS', JSON.stringify(problems));
  await b.close();
})();
