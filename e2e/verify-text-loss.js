// La rilettura non deve far sparire testo: HTML incompleto, app lenta a riempirsi, pagina davvero accorciata.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const line = (n) => `Riga numero ${n} con un testo abbastanza lungo da contare davvero nella pagina.`;
const P = (from, to) => Array.from({ length: to - from }, (_, i) => `<p>${line(from + i)}</p>`).join("");

(async () => {
  let failed = 0;
  let env = null;
  const started = Date.now();
  const check = (name, cond, detail) => {
    if (!cond) failed += 1;
    console.log((cond ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  let rows = 40;
  let late = 100;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    // /meta: nell'HTML c'è solo il 60% delle righe, il resto arriva dopo.
    if (req.url === "/meta") return res.end(`<!doctype html><meta charset="utf-8"><title>Meta</title><main><h1>Meta</h1>${P(0, 24)}<div id="r"></div></main><script>setTimeout(()=>{document.getElementById("r").innerHTML=${JSON.stringify(P(24, 40))}},${late})</script>`);
    if (req.url === "/corta") return res.end(`<!doctype html><meta charset="utf-8"><title>Corta</title><main><h1>Corta <span class="material-icons">favorite_border</span> <span>shopping_cart</span></h1>${P(0, rows)}</main>`);
    res.end(`<!doctype html><title>x</title><main>${P(0, 5)}</main>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  const killer = setTimeout(() => { console.log("FAIL timeout"); if (env) env.cleanup(); process.exit(1); }, 57000);
  try {
    env = await startChrome("ramsaver-loss-");
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    await env.pop(`chrome.tabs.create({ url: ${JSON.stringify(base + "/davanti")}, active: true }).then(() => 1)`);
    const light = async (p) => {
      const url = await env.pop(`(async () => {
        const t = await chrome.tabs.create({ url: ${JSON.stringify(base + p)}, active: false });
        await new Promise((r) => setTimeout(r, 2200));
        const r = (await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [t.id] })).results[0];
        return (await chrome.tabs.get(r.id)).url;
      })()`);
      return env.attachPage((u) => u === url);
    };
    const count = (pg) => env.evalIn(pg.sessionId, `(document.getElementById("content").textContent.match(/Riga numero/g) || []).length`);
    const again = async (pg) => { await env.evalIn(pg.sessionId, "forceRefresh()"); await sleep(400); return count(pg); };
    await env.swEval("setAppTiming({ stableMs: 300, maxMs: 9000, readyMs: 5000, gapMs: 0 })");

    const meta = await light("/meta");
    const first = await count(meta);
    const second = await again(meta);
    check("HTML incompleto: dopo la rilettura ci sono ancora tutte le righe", first === 40 && second === 40, first + " poi " + second);
    late = 2500;
    const third = await again(meta);
    check("app lenta a riempirsi: aspetta il resto", third === 40, String(third));

    const corta = await light("/corta");
    const title = await env.evalIn(corta.sessionId, `document.getElementById("content").textContent`);
    check("le icone scritte come testo spariscono", /Corta/.test(title) && !/favorite_border|shopping_cart/.test(title), title.slice(0, 60));
    rows = 6;
    const seen = [await again(corta), await again(corta), await again(corta)];
    check("pagina davvero accorciata: accettata alla terza lettura", seen.join() === "40,40,6", seen.join());
    check("tempo sotto un minuto", Date.now() - started < 57000, Date.now() - started + " ms");
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + (err && err.message ? err.message : String(err)));
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    server.close();
  }
  console.log(failed ? "FAILED " + failed : "ALL PASS");
  if (failed) process.exitCode = 1;
})();
