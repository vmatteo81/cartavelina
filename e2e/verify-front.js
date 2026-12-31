// Regola: tutto leggero tranne i siti esclusi. Il sito vero torna leggero cambiando scheda o dopo un minuto fermo, anche davanti.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  const check = (name, cond, detail) => {
    if (!cond) failed += 1;
    console.log((cond ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1);
    const extra = name === "accesso" ? '<input type="password">' : name === "chiamata"
      ? '<canvas id="c" width="20" height="20"></canvas><video id="v" muted autoplay></video><script>const c=document.getElementById("c");c.getContext("2d").fillRect(0,0,9,9);const v=document.getElementById("v");v.srcObject=c.captureStream(5);v.play();</script>'
      : name === "precompilata" ? '<script>document.getElementById("t").value = "messo dal sito"</script>' : "";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="utf-8"><title>${name}</title><main><h1>${name}</h1><p>${TEXT}</p><textarea id="t"></textarea>${extra}</main>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const base = "http://127.0.0.1:" + port;
  const killer = setTimeout(() => { console.log("FAIL timeout complessivo"); if (env) env.cleanup(); process.exit(1); }, 58000);
  try {
    env = await startChrome("ramsaver-front-");
    await env.swEval("newTabGraceMs = 0");
    await env.pop("chrome.storage.local.set({ auto: true, minutes: 1, refreshMinutes: 0, excludedSites: ['localhost'] })");
    const at = async (win) => (await env.pop(`chrome.tabs.query({ windowId: ${win} }).then((l) => l.map((t) => ({ id: t.id, url: t.url || "", active: t.active, index: t.index })))`))
      .sort((a, b) => a.index - b.index).map((t) => ({ ...t, light: t.url.includes("light.html") }));
    const open = (url) => env.pop(`(async () => {
      const w = await chrome.windows.create({ url: [${JSON.stringify(url)}, "about:blank"], focused: false });
      for (let i = 0; i < 50; i++) { const l = await chrome.tabs.query({ windowId: w.id }); if (l.every((t) => t.status === "complete")) break; await new Promise((r) => setTimeout(r, 100)); }
      return w.id;
    })()`);
    const front = (id) => env.pop(`chrome.tabs.update(${id}, { active: true }).then(() => 1)`);
    const inPage = (id, body) => env.pop(`chrome.scripting.executeScript({ target: { tabId: ${id} }, func: () => { ${body} } }).then((r) => r[0].result)`);
    const tick = (ms) => env.swEval(`autoTick(Date.now() + ${ms})`);
    const until = async (win, want, ms) => {
      const end = Date.now() + ms;
      let l = await at(win);
      while (Date.now() < end && !want(l)) { await sleep(200); l = await at(win); }
      return l;
    };
    const show = (l) => JSON.stringify(l.map((t) => [t.url.replace(/^chrome-extension.*u=/, "L:").slice(-30), t.light, t.active]));

    // Cambio scheda.
    const go = await open(base + "/cambio");
    let l = await at(go);
    check("il sito aperto davanti è vero", !l[0].light && l[0].active, show(l));
    await sleep(500);
    await front(l[1].id);
    // A scambio finito: la scheda vera non c'è più.
    l = await until(go, (x) => x.length === 2 && x[0].light && x[1].active, 9000);
    check("cambiando scheda torna leggera in pochi secondi", l.length === 2 && l[0].light && l[1].active, show(l));

    // Uno sguardo a un'altra scheda e ritorno: non succede niente.
    const peek = await open(base + "/sguardo");
    l = await at(peek);
    await front(l[1].id);
    await sleep(700);
    await front(l[0].id);
    await sleep(5000);
    l = await at(peek);
    check("un'occhiata altrove e ritorno non la tocca", !l[0].light && l[0].active, show(l));

    // Davanti: conta l'ultimo tocco.
    const wins = {};
    for (const p of ["ferma", "usata", "scritta", "accesso", "chiamata", "precompilata"]) wins[p] = await open(base + "/" + p);
    wins.esclusa = await open("http://localhost:" + port + "/esclusa");
    const first = async (k) => (await at(wins[k]))[0];
    await tick(30000);
    check("prima del minuto resta il sito", !(await first("ferma")).light);
    const scritta = await first("scritta");
    const attach = async (path) => {
      const { targetInfos } = await env.cdp("Target.getTargets");
      const t = targetInfos.find((x) => x.url.endsWith("/" + path));
      return (await env.cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true })).sessionId;
    };
    const pen = await attach("scritta");
    const box = await inPage(scritta.id, `const r = document.getElementById("t").getBoundingClientRect(); return { x: r.x + 9, y: r.y + 9 };`);
    for (const type of ["mousePressed", "mouseReleased"]) await env.cdp("Input.dispatchMouseEvent", { type, ...box, button: "left", clickCount: 1 }, pen);
    await env.cdp("Input.insertText", { text: "mezza risposta" }, pen);
    // Il finto orologio avanza di 61 s: la pagina "usata" viene toccata a metà strada, quindi è ferma solo da 31.
    await env.swEval(`(() => { const real = frontIdleMs; frontIdleMs = async (tab) => (/usata/.test(tab.url) ? 30000 - 61000 : await real(tab)); return true; })()`);
    await tick(61000);
    const now = {};
    for (const k of Object.keys(wins)) now[k] = await first(k);
    check("ferma da un minuto torna leggera anche davanti", now.ferma.light && now.ferma.active, JSON.stringify(now.ferma));
    check("un campo riempito dal sito non la trattiene", now.precompilata.light);
    check("quella appena toccata resta il sito", !now.usata.light);
    check("dove c'è del testo scritto resta il sito dopo un minuto", !now.scritta.light && (await inPage(now.scritta.id, `return document.getElementById("t").value;`)) === "mezza risposta");
    check("la pagina di accesso davanti resta", !now.accesso.light);
    check("una chiamata in corso resta", !now.chiamata.light);
    check("il sito escluso non si tocca mai", !now.esclusa.light);
    const esc = await at(wins.esclusa);
    await front(esc[1].id);
    await sleep(4500);
    check("il sito escluso resta anche cambiando scheda", !(await first("esclusa")).light);

    // Il tocco vero, letto dalla pagina.
    const sessionId = await attach("usata");
    await sleep(1500);
    const idleBefore = await inPage(now.usata.id, "return globalThis.cartavelinaIdle();");
    await env.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 40, y: 40 }, sessionId);
    await sleep(100);
    const idleAfter = await inPage(now.usata.id, "return globalThis.cartavelinaIdle();");
    check("il movimento del mouse azzera il conto", idleBefore > 1400 && idleAfter < 1000, idleBefore + " -> " + idleAfter);

    // Escludere un sito mentre è leggero riapre il sito.
    await env.pop("chrome.storage.local.set({ excludedSites: ['localhost', '127.0.0.1'] })");
    l = await until(wins.ferma, (x) => x.length === 2 && !x[0].light && /\/ferma$/.test(x[0].url), 8000);
    check("escludere un sito leggero riapre quello vero", l.length === 2 && !l[0].light && /\/ferma$/.test(l[0].url), show(l));
  } catch (err) {
    check("nessun errore", false, String((err && err.stack) || err));
  }
  clearTimeout(killer);
  if (env) env.cleanup();
  server.close();
  console.log(Date.now() - started + " ms");
  process.exit(failed ? 1 : 0);
})();
