// Ritmo delle app: chi non cambia si riapre sempre più di rado, chi cambia a ogni giro; e un tetto di tempo per giro.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

(async () => {
  let failed = 0;
  let env = null;
  const started = Date.now();
  const check = (name, cond, detail) => {
    if (!cond) failed += 1;
    console.log((cond ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const news = { "/ferma": "Riga fissa", "/viva": "Riga viva 0", "/orologio": "Letto 1 minuti fa, alle 10:00" };
  const hits = [];
  let round = 0;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    const n = news[req.url];
    if (!n) return res.end(`<!doctype html><title>x</title><main><p>${TEXT}</p></main>`);
    if (round && req.headers["sec-fetch-dest"] === "document") hits.push(round + req.url);
    res.end(`<!doctype html><meta charset="utf-8"><title>App</title><div id="r"></div><script>setTimeout(()=>{const m=document.createElement("main");for(const t of [${JSON.stringify(TEXT)},${JSON.stringify(n)}]){const p=document.createElement("p");p.textContent=t;m.append(p)}document.getElementById("r").append(m)},20)</script>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  const killer = setTimeout(() => { console.log("FAIL timeout"); if (env) env.cleanup(); process.exit(1); }, 58000);
  try {
    env = await startChrome("ramsaver-pace-");
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    const ids = await env.pop(`(async () => {
      await chrome.tabs.create({ url: ${JSON.stringify(base + "/davanti")}, active: true });
      const out = {};
      for (const p of ${JSON.stringify(Object.keys(news))}) {
        const t = await chrome.tabs.create({ url: ${JSON.stringify(base)} + p, active: false });
        await new Promise((r) => setTimeout(r, 900));
        const r = (await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [t.id] })).results[0];
        out[p] = r.lightId || r.id;
      }
      return out;
    })()`);
    check("tre app leggere", Object.values(ids).every((x) => typeof x === "number"), JSON.stringify(ids));
    await env.swEval(`(() => {
      setAppTiming({ stableMs: 500, maxMs: 4000, readyMs: 1500, gapMs: 0 });
      globalThis.minute = 0; globalThis.readAt = {}; // orologio finto, un minuto per giro
      refreshKindOfTab = async () => "app";
      lastReadOfLight = async (tab) => Date.now() - (minute - (readAt[originalOfLight(tab)] || 0)) * 60000 - 500;
      const real = notePace;
      notePace = async (url, x) => { readAt[url] = minute; return real(url, x); };
    })()`);
    for (round = 1; round <= 5; round++) {
      news["/viva"] = "Riga viva " + round;
      news["/orologio"] = `Letto ${round + 1} minuti fa, alle 10:0${round}`;
      await env.swEval(`(async () => { minute = ${round}; await kickRefreshAlarm(); })()`);
      for (let i = 0; i < 60 && (await env.swEval("refreshPumpBusy")); i++) await sleep(50);
    }
    const at = (p) => hits.filter((h) => h.endsWith(p)).map((h) => parseInt(h, 10)).join();
    check("chi cambia si legge a ogni giro", at("/viva") === "1,2,3,4,5", at("/viva"));
    check("chi è fermo si legge sempre più di rado", at("/ferma") === "1,2,4", at("/ferma"));
    check("un orologio che scorre non è una novità", at("/orologio") === "1,2,4", at("/orologio"));

    hits.length = 0;
    round = 30;
    news["/ferma"] = "Riga nuova";
    await env.swEval(`(async () => { minute = 30; await kickRefreshAlarm(); })()`);
    round = 31;
    await env.swEval(`(async () => { minute = 31; await kickRefreshAlarm(); })()`);
    check("con una novità torna a ogni giro", at("/ferma") === "30,31", at("/ferma"));

    const failing = await env.swEval(`(async () => {
      const url = "https://rotta.test/"; const out = [];
      for (let i = 0; i < 5; i++) { await notePaceFail(url); out.push((await readMap("appPace"))[url].every); }
      return out.join();
    })()`);
    check("chi non si lascia leggere viene ritentato sempre meno", failing === "2,4,8,10,10", failing);

    hits.length = 0;
    round = 60;
    await env.swEval(`(async () => { setAppTiming({ roundMs: 1 }); await writeMap("appPace", {}); minute = 60; await kickRefreshAlarm(); })()`);
    round = 61;
    await env.swEval(`(async () => { minute = 61; await kickRefreshAlarm(); })()`);
    round = 62;
    await env.swEval(`(async () => { minute = 62; await kickRefreshAlarm(); })()`);
    const seen = hits.map((h) => h.slice(2));
    check("finito il tempo del giro, le altre app passano al giro dopo", hits.length === 3 && new Set(seen).size === 3, hits.join(" "));
    check("tempo sotto un minuto", Date.now() - started < 58000, Date.now() - started + " ms");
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
