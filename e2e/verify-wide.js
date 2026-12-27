// Tutta la larghezza e cruscotti: numeri, tabelle, riquadri affiancati, testo lungo in colonne. Dati inventati.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const tile = (l, v, d) => `<a href="/x"><div><div><span>${l}</span></div><p>${v}</p></div><span><svg width="50" height="20"><text>asse ${l}</text></svg><span>${d}</span><span>sul mese prima</span></span></a>`;
const row = (i, n, k, v) => `<div role="button"><span>${i}</span><div style="display:flex"><span>${n}</span><span>${k}</span><span>${v}<span>tok</span></span></div></div>`;
const panel = (t, body) => `<div><div style="display:flex"><div style="font-weight:600;font-size:16px">${t}</div><a href="/e">Esplora</a></div>${body}</div>`;
const chart = (names) => `<div><svg width="300" height="80"><g><text><tspan>Nov 28</tspan></text><text><tspan>$12</tspan></text></g></svg></div><div>${names.map((n) => `<div>${n}</div>`).join("")}</div>`;
const board = (a) => `<!doctype html><meta charset="utf-8"><title>Cruscotto</title><main><h1>Attività</h1><p>I consumi inventati di questa pagina di prova, scritti abbastanza a lungo da poter fare la copia leggera senza altre letture.</p>
<div style="display:grid;grid-template-columns:repeat(4,1fr)">${tile("Spesa totale", a, "16%")}${tile("Richieste", "10.6K", "50%")}${tile("Volume", "33.2M", "52%")}${tile("Cache", "49.5%", "2%")}</div>
<div style="display:grid;grid-template-columns:1fr 1fr">${panel("Chiavi migliori", `<div>${row(1, "Alfa", "chiave-uno", "33M")}${row(2, "Beta", "chiave-due", "1.7M")}</div>`)}${panel("App migliori", `<div>${row(1, "Gamma", "app-uno", "34M")}${row(2, "Delta", "app-due", "121K")}</div>`)}</div>
<div>${panel("Uso per modello", chart(["Modello Uno", "Modello Due", "Modello Tre", "Altro"]))}${panel("Tipo di uso", chart(["Diretto", "Tramite", "Altro tipo"]))}</div></main>`;
const LONG = "Questa frase riempie un articolo lungo di prova che deve occupare tutta la finestra senza righe troppo larghe. ";
const article = `<!doctype html><meta charset="utf-8"><title>Articolo</title><main><h1>Articolo</h1>${Array.from({ length: 24 }, (_, i) => `<p>Paragrafo ${i}. ${LONG.repeat(4)}</p>`).join("")}</main>`;
(async () => {
  let spesa = "$11.47", bad = 0;
  const check = (n, ok, d) => { console.log((ok ? "PASS " : "FAIL ") + n + (ok ? "" : " " + JSON.stringify(d))); if (!ok) bad += 1; };
  const server = http.createServer((q, r) => { r.writeHead(200, { "content-type": "text/html; charset=utf-8" }); r.end(q.url === "/a" ? article : board(spesa)); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const env = await startChrome("wide-");
  const open = async (p) => {
    const id = await env.pop(`chrome.tabs.create({ url: "http://127.0.0.1:${server.address().port}${p}", active: false }).then((t) => t.id)`); await sleep(1200);
    const res = await env.pop(`chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [${id}] }).then((r) => r.results[0])`);
    const url = await env.pop(`chrome.tabs.get(${res.id}).then((t) => t.url)`), pg = await env.attachPage((u) => u === url);
    await env.cdp("Emulation.setDeviceMetricsOverride", { width: 1900, height: 950, deviceScaleFactor: 1, mobile: false }, pg.sessionId); await sleep(300);
    if (process.env.SHOT) require("fs").writeFileSync(`${process.env.SHOT}/wide${p === "/a" ? "-a" : ""}.png`, Buffer.from((await env.cdp("Page.captureScreenshot", { format: "png" }, pg.sessionId)).data, "base64"));
    return (e) => env.evalIn(pg.sessionId, e);
  };
  try {
    const b = await open("/b");
    const d = await b(`({ w: document.getElementById("content").getBoundingClientRect().width, nums: [...document.querySelectorAll(".nums .card")].map((c) => c.innerText.replace(/\\n+/g, "|")), panels: [...document.querySelectorAll(".panel")].map((p) => ({ t: p.querySelector("h3").innerText, y: p.getBoundingClientRect().y, rows: [...p.querySelectorAll("tr")].map((r) => [...r.cells].map((c) => c.innerText).join("|")) })), text: document.getElementById("content").innerText, sw: document.documentElement.scrollWidth })`);
    check("usa tutta la larghezza", d.w > 1800 && d.sw <= 1900, [d.w, d.sw]);
    check("numeri in riga con etichetta", d.nums.length === 4 && /Spesa totale\|\$11\.47/.test(d.nums[0]), d.nums);
    check("riquadri affiancati con titolo", d.panels.length === 4 && d.panels[0].y === d.panels[1].y && d.panels[0].t === "Chiavi migliori", d.panels);
    check("classifica come tabella", d.panels[0] && d.panels[0].rows[0] === "1|Alfa|chiave-uno|33M tok", d.panels[0]);
    check("niente scritte degli assi", !/Nov 28|asse /.test(d.text), d.text);
    await b("forceRefresh().then(() => 1)"); spesa = "$12.80"; await b("forceRefresh().then(() => 1)"); await sleep(300);
    const n = await b(`({ v: document.querySelector(".nums .card p").innerText, h: document.getElementById("news").hidden })`);
    check("numero aggiornato senza falsa novità", n.v === "$12.80" && n.h, n);
    const a = await open("/a");
    const p = await a(`({ x: new Set([...document.querySelectorAll(".prose p")].map((e) => Math.round(e.getClientRects()[0].x))).size, h: Math.max(...[...document.querySelectorAll(".prose")].map((e) => e.offsetHeight)), n: document.querySelectorAll(".prose p").length })`);
    check("articolo in tre colonne, fasce entro la schermata", p.x === 3 && p.h < 900 && p.n === 24, p);
  } catch (e) { check("prova completata", false, e.message); }
  env.cleanup(); server.close(); console.log(bad ? "VERIFY-WIDE FAIL" : "VERIFY-WIDE PASS"); process.exit(bad ? 1 : 0);
})();
