// App JS, una sola pagina pesante, immagini bloccate solo nella scheda di lavoro.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(4);

function startServer() {
  const hits = [];
  let newsA = "alfa-uno";
  let newsB = "beta-uno";
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    hits.push({ url, t: Date.now() });
    const done = (type, body) => {
      res.writeHead(200, { "content-type": type });
      res.end(body);
    };
    if (url === "/pixel.png") {
      return done("image/png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAAAQBJRU5ErkJggg==", "base64"));
    }
    if (url === "/font.woff") {
      return done("font/woff", "font");
    }
    if (url === "/appa") {
      return done("text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>App A</title>
<link rel="stylesheet" href="/x.css"><div id="root"></div>
<script>
document.getElementById("root").textContent = "";
const m = document.createElement("main");
const h = document.createElement("h1"); h.textContent = "App A";
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " " + ${JSON.stringify(newsA)};
const img = document.createElement("img"); img.src = "/pixel.png"; img.alt = "foto";
m.append(h, p, img); document.getElementById("root").append(m);
</script>`);
    }
    if (url === "/appb") {
      return done("text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>App B</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " " + ${JSON.stringify(newsB)};
m.append(p); document.getElementById("root").append(m);
</script>`);
    }
    if (url === "/loginapp") {
      return done("text/html; charset=utf-8", `<!doctype html><title>Accedi</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const h = document.createElement("h1"); h.textContent = "Accedi";
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)};
const i = document.createElement("input"); i.type = "password"; i.id = "p";
m.append(h, p, i); document.getElementById("root").append(m);
</script>`);
    }
    if (url === "/plain") {
      return done("text/html; charset=utf-8", `<!doctype html><title>Normale</title>
<main><h1>Normale</h1><p>${TEXT}</p><img src="/pixel.png" width="80" height="80" alt="x"></main>`);
    }
    if (url === "/x.css") return done("text/css", "@font-face{font-family:X;src:url(/font.woff)} body{font-family:X}");
    res.writeHead(404); res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    server, hits, setA: (v) => { newsA = v; }, setB: (v) => { newsB = v; },
  })));
}

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  let srv = null;
  const check = (name, cond, detail) => {
    const ok = Boolean(cond);
    if (!ok) failed += 1;
    console.log((ok ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    if (env) env.cleanup();
    if (srv) try { srv.server.close(); } catch {}
    process.exit(1);
  }, OVERALL_MS);
  try {
    srv = await startServer();
    const base = "http://127.0.0.1:" + srv.server.address().port;
    env = await startChrome("ramsaver-apps-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 5000, gapMs: 200 })");

    const lighten = async (pathName) => env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + ${JSON.stringify(pathName)}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await pause(200);
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const light = await chrome.tabs.get(one.id);
      return { ok: true, id: light.id, url: light.url };
    })()`);

    const heavyCount = async () => env.pop(`chrome.tabs.query({}).then((tabs) => tabs.filter((t) => {
      const u = t.url || "";
      return /^https?:/.test(u) && !u.includes("light.html");
    }).length)`);

    const a = await lighten("/appa");
    const b = await lighten("/appb");
    check("due app alleggerite", a && a.ok && b && b.ok, JSON.stringify({ a, b }));
    const pa = a && a.url ? await env.attachPage((u) => u === a.url) : null;
    const pb = b && b.url ? await env.attachPage((u) => u === b.url) : null;
    let maxHeavy = 0;
    const watch = setInterval(async () => {
      try { maxHeavy = Math.max(maxHeavy, await heavyCount()); } catch {}
    }, 80);
    if (pa) {
      srv.setA("alfa-due");
      await env.evalIn(pa.sessionId, "forceAppRefresh()");
      await sleep(1200);
    }
    if (pb) {
      srv.setB("beta-due");
      await env.evalIn(pb.sessionId, "forceAppRefresh()");
      await sleep(1200);
    }
    clearInterval(watch);
    const textA = pa ? await env.evalIn(pa.sessionId, "document.body.textContent || ''") : "";
    const textB = pb ? await env.evalIn(pb.sessionId, "document.body.textContent || ''") : "";
    check("app JS aggiornata", /alfa-due/.test(textA || ""), String(textA).slice(-80));
    check("seconda app aggiornata", /beta-due/.test(textB || ""), String(textB).slice(-80));
    check("mai più di una pagina pesante", maxHeavy <= 1, String(maxHeavy));

    const idle = await env.pop(`chrome.tabs.query({}).then((tabs) => tabs.filter((t) => (t.url || "").includes("idle.html")).map((t) => ({ id: t.id, pinned: t.pinned, active: t.active, muted: t.mutedInfo && t.mutedInfo.muted })))`);
    check("scheda di lavoro inattiva e fissata", Array.isArray(idle) && idle.length === 1 && idle[0].pinned && idle[0].active === false, JSON.stringify(idle));

    const imgAfterWorker = srv.hits.filter((h) => h.url === "/pixel.png").length;
    srv.setA("alfa-due-b");
    if (pa) {
      await env.swEval("setAppTiming({ gapMs: 0, stableMs: 200, maxMs: 5000 })");
      await env.evalIn(pa.sessionId, "forceAppRefresh()");
      await sleep(800);
    }
    const imgAfterSecondVisit = srv.hits.filter((h) => h.url === "/pixel.png").length;
    const plain = await env.pop(`(async () => {
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/plain")}, active: false });
      return tab.id;
    })()`);
    await sleep(500);
    const imgHitsAfter = srv.hits.filter((h) => h.url === "/pixel.png").length;
    check("immagini bloccate nella scheda di lavoro", imgAfterSecondVisit === imgAfterWorker, String(imgAfterSecondVisit) + " vs " + imgAfterWorker);
    check("immagini non bloccate altrove", imgHitsAfter > imgAfterSecondVisit, String(imgHitsAfter) + " dopo " + imgAfterSecondVisit + " tab " + plain);

    const login = await lighten("/loginapp");
    check("pagina di login non diventa leggera", !(login && login.ok), JSON.stringify(login || {}));

    const realOpen = await env.pop(`(async () => {
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/appa")}, active: false });
      return tab.id;
    })()`);
    srv.setA("alfa-tre");
    if (pa) await env.evalIn(pa.sessionId, "forceAppRefresh()");
    await sleep(800);
    const stillDue = pa ? await env.evalIn(pa.sessionId, "document.body.textContent || ''") : "";
    check("salta se il sito vero è aperto", !/alfa-tre/.test(stillDue || ""), String(stillDue).slice(-60));
    await env.pop("chrome.tabs.remove(" + realOpen + ").catch(() => null)");

    const idleNow = await env.pop(`chrome.tabs.query({}).then((tabs) => tabs.filter((t) => (t.url || "").includes("idle.html")).map((t) => t.id))`);
    const workerId = (idleNow && idleNow[0]) || (idle && idle[0] && idle[0].id);
    if (workerId) {
      await env.pop("chrome.tabs.remove(" + workerId + ")");
      await sleep(400);
      const paused = pa ? await env.evalIn(pa.sessionId, "(document.getElementById('bar-freed')||{}).textContent || ''") : "";
      const again = await env.pop(`chrome.tabs.query({}).then((tabs) => tabs.some((t) => (t.url || "").includes("idle.html")))`);
      check("chiusura utente ferma fino al riavvio", /prossimo avvio/.test(paused || "") && again === false, JSON.stringify({ paused, again }));
    } else {
      check("chiusura utente ferma fino al riavvio", false, "scheda di lavoro assente");
    }

    check("tempo sotto un minuto", Date.now() - started < 60000, String(Date.now() - started) + " ms");
    try { await env.cdp("Browser.close"); } catch {}
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + (err && err.message ? err.message : String(err)));
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    if (srv) try { srv.server.close(); } catch {}
  }
  if (failed) {
    console.log("FAILED " + failed);
    process.exitCode = 1;
  } else console.log("ALL PASS");
})();
