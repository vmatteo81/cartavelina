// Guardiano: una scheda che non finisce mai non ferma le altre, né i giri dopo.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(6);

(async () => {
  let failed = 0;
  let env = null;
  const started = Date.now();
  const check = (name, cond, detail) => {
    if (!cond) failed += 1;
    console.log((cond ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const hits = {};
  const server = http.createServer((req, res) => {
    hits[req.url] = (hits[req.url] || 0) + 1;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="utf-8"><title>${req.url}</title><main><h1>Pagina</h1><p>${TEXT}</p></main>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  const killer = setTimeout(() => { console.log("FAIL timeout"); if (env) env.cleanup(); process.exit(1); }, 55000);
  try {
    env = await startChrome("ramsaver-watchdog-");
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    const ids = await env.pop(`(async () => {
      await chrome.tabs.create({ url: ${JSON.stringify(base + "/davanti")}, active: true });
      const out = [];
      for (const p of ["/uno", "/due", "/tre"]) {
        const t = await chrome.tabs.create({ url: ${JSON.stringify(base)} + p, active: false });
        await new Promise((r) => setTimeout(r, 700));
        out.push((await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [t.id] })).results[0].id);
      }
      return out;
    })()`);
    const age = "const g = lastReadOfLight; lastReadOfLight = async () => Date.now() - 61000;";
    // Il primo passo della scheda "due" non risponde mai.
    await env.swEval(`(() => { ${age} setAppTiming({ itemHardMs: 2500 }); globalThis.realX = extractionFromLight; extractionFromLight = (id) => id === ${ids[1]} ? new Promise(() => {}) : realX(id); })()`);
    for (const k of Object.keys(hits)) delete hits[k];
    const round = async () => {
      await env.swEval("kickRefreshAlarm().then(() => 1)");
      for (let i = 0; i < 80 && (await env.swEval("refreshPumpBusy")); i++) await sleep(100);
    };
    await round();
    check("le altre schede si aggiornano lo stesso", hits["/uno"] === 1 && hits["/tre"] === 1, JSON.stringify(hits));
    await round();
    check("e anche al giro dopo", hits["/uno"] === 2 && hits["/tre"] === 2, JSON.stringify(hits));
    const t = await env.pop(`chrome.storage.local.get("refreshTrouble").then((r) => r.refreshTrouble)`);
    check("resta scritto quale passo, senza testo né indirizzi", t && t.length === 2 && t[0].tail.some((s) => s[1] === "visita finita") && !JSON.stringify(t).includes("http"), JSON.stringify(t && t[0]));

    // Tutto il giro fermo: dopo il limite riparte da capo.
    await env.swEval(`(() => { extractionFromLight = realX; refreshPumpBusy = true; pumpStepAt = Date.now() - 200000; })()`);
    await round();
    check("un giro fermo da troppo riparte", hits["/uno"] === 3 && hits["/due"] >= 1 && hits["/tre"] === 3, JSON.stringify(hits));
    check("tempo sotto un minuto", Date.now() - started < 55000, Date.now() - started + " ms");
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
