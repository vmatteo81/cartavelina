// Novità false: una vetrina che ruota e una pagina copiata mentre stava ancora caricando.
const http = require("http"); const path = require("path"); const { startChrome, sleep } = require("./harness");
require(path.join(__dirname, "../extension/news.js"));
const N = globalThis.cartavelinaNews;
let failed = 0;
const check = (t, ok, d) => { console.log((ok ? "PASS " : "FAIL ") + t + (d === undefined ? "" : " — " + JSON.stringify(d))); if (!ok) failed += 1; };
// Caso sempre uguale a sé stesso, così la prova non dipende dalla fortuna.
const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const pick = (rand, pool, k) => pool.map((x) => [rand(), x]).sort((a, b) => a[0] - b[0]).slice(0, k).map((x) => x[1]);
const letters = (i) => String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26));
const fixed = Array.from({ length: 80 }, (_, i) => "fissa " + letters(i));

let wrong = 0, before = 0, missed = 0;
for (let seed = 1; seed <= 200; seed++) {
  const rand = rng(seed), pool = Array.from({ length: 60 }, (_, i) => "prodotto " + letters(i));
  const st = N.start(fixed.concat(pick(rand, pool, 8)));
  for (let k = 0; k < 30; k++) { const r = N.step(st, fixed.concat(pick(rand, pool, 8))); wrong += r.news.length; before += r.first.length; }
  let got = 0;
  for (let k = 0; k < 4; k++) got += N.step(st, fixed.concat("vera", pick(rand, pool, 8))).news.filter((x) => x === "vera").length;
  if (got !== 1) missed += 1;
}
check("vetrina casuale: quasi nessuna novità falsa in 6000 letture", wrong < 30, { prima: before, adesso: wrong });
check("sulla stessa vetrina la riga vera arriva sempre", missed === 0, missed);
{
  const st = N.start(fixed.slice(0, 40));
  let n = 0; for (let k = 0; k < 4; k++) n += N.step(st, fixed).news.length;
  check("pagina copiata a metà: il resto non è una novità", n === 0, n);
  check("poi una riga nuova conta alla seconda lettura", N.step(st, fixed.concat("x")).news.length === 0 && N.step(st, fixed.concat("x")).news.join() === "x");
  N.step(st, fixed.concat("x", "y")); N.step(st, fixed.slice(0, 50));
  check("una lettura incompleta non fa perdere la riga in attesa", N.step(st, fixed.concat("x", "y")).news.join() === "y");
  N.step(st, fixed.concat("x", "y", "z")); N.look(st);
  check("riga già guardata non torna come novità", N.step(st, fixed.concat("x", "y", "z")).news.length === 0);
}

(async () => {
  const T = "Testo abbastanza lungo per la prova di oggi. ".repeat(12), pool = Array.from({ length: 24 }, (_, i) => "Quadro " + letters(i)), rand = rng(7);
  let real = false, full = false;
  const p = (a) => a.map((x) => `<p>${x}</p>`).join("");
  const srv = http.createServer((q, r) => {
    r.writeHead(200, { "content-type": "text/html" });
    r.end(q.url.startsWith("/meta") ? `<title>Meta</title><main><h1>Meta</h1><p>${T}</p>${p(fixed.slice(0, full ? 70 : 30))}</main>`
      : `<title>Negozio</title><main><h1>Negozio</h1><p>${T}</p>${p(fixed.slice(0, 30))}${real ? "<p>Spedizione gratis da oggi</p>" : ""}${p(pick(rand, pool, 5))}</main>`);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const env = await startChrome("rotation-");
  try {
    await env.pop("chrome.storage.local.set({auto:false,refreshMinutes:1})");
    const open = async (u) => {
      const l = await env.pop(`(async()=>{const t=await chrome.tabs.create({url:"http://127.0.0.1:${srv.address().port}${u}",active:false});await new Promise(r=>setTimeout(r,1200));const x=(await chrome.runtime.sendMessage({cmd:"lighten",tabIds:[t.id]})).results[0];return (await chrome.tabs.get(x.id)).url})()`);
      return { url: l, page: await env.attachPage((x) => x === l) };
    };
    const read = async (o) => { await env.evalIn(o.page.sessionId, "forceRefresh()"); return env.evalIn(o.page.sessionId, "readNewsState()"); };
    const shop = await open("/negozio"), counts = [];
    await read(shop);
    for (let i = 0; i < 12; i++) counts.push((await read(shop)).newsCount);
    check("negozio in Chrome: dopo l'avvio il numero sta a zero", counts.slice(4).every((n) => n === 0), counts);
    await env.cdp("Page.reload", {}, shop.page.sessionId); await sleep(500);
    shop.page = await env.attachPage((x) => x === shop.url);
    const again = [(await read(shop)).newsCount, (await read(shop)).newsCount];
    check("dopo la ricarica della copia resta a zero", again.join() === "0,0", again);
    real = true; let st;
    for (let i = 0; i < 4; i++) st = await read(shop);
    check("la novità vera compare, da sola", st.newsCount === 1 && /Spedizione gratis/.test(st.lines.join()) && st.title === "(1) Negozio", st);
    const meta = await open("/meta");
    await read(meta); full = true;
    const m = []; for (let i = 0; i < 3; i++) m.push((await read(meta)).newsCount);
    check("pagina completata dopo la copia: nessuna novità", m.join() === "0,0,0", m);
    // Conteggio lasciato dalla versione vecchia: sparisce al primo avvio di quella nuova.
    await env.pop(`(async()=>{const all=await chrome.storage.session.get(null);for(const k in all)if(k.startsWith("page:")&&/meta/.test(all[k].url||"")){const e=all[k];delete e.newsState;e.newsLines=[{text:"vecchia",at:1,index:0,norm:"vecchia"}];e.newsCount=44;e.newsPending=true;await chrome.storage.session.set({[k]:e})}})()`);
    await env.cdp("Page.reload", {}, meta.page.sessionId); await sleep(500);
    meta.page = await env.attachPage((x) => x === meta.url);
    const old = await env.evalIn(meta.page.sessionId, "readNewsState()");
    check("il conteggio vecchio si azzera", old.newsCount === 0 && old.title === "Meta", old);
  } catch (e) { check("prova completata", false, e.message); }
  console.log(failed ? "FAILED " + failed : "ALL PASS"); env.cleanup(); srv.close(); process.exit(failed ? 1 : 0);
})();
