// Una visita che non finisce di caricarsi non deve bloccare l'app successiva.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

function startServer() {
  const hangs = [];
  let news = "dopo-uno";
  let hangVisit = false;
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (url === "/hang") {
      if (hangVisit) {
        hangs.push(res);
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>App hang</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " marca-hang-xyz";
m.append(p); document.getElementById("root").append(m);
</script>`);
      return;
    }
    if (url === "/ok") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>App ok</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const h = document.createElement("h1"); h.textContent = "App ok";
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " marca-ok-xyz " + ${JSON.stringify(news)};
m.append(h, p); document.getElementById("root").append(m);
</script>`);
      return;
    }
    if (url === "/keep") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>Custode</title><main><h1>Custode</h1><p>${TEXT}</p></main>`);
      return;
    }
    res.writeHead(404);
    res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    server,
    hangs,
    setNews: (v) => { news = v; },
    setHangVisit: (v) => { hangVisit = Boolean(v); },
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
    if (srv) {
      for (const res of srv.hangs) try { res.destroy(); } catch {}
      try { srv.server.close(); } catch {}
    }
    process.exit(1);
  }, OVERALL_MS);

  try {
    srv = await startServer();
    const base = "http://127.0.0.1:" + srv.server.address().port;
    env = await startChrome("ramsaver-hung-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 40000, gapMs: 0, readyMs: 400 })");

    const setup = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const waitComplete = async (id) => {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id).catch(() => null);
          if (t && t.status === "complete") return t;
          await pause(100);
        }
        return chrome.tabs.get(id).catch(() => null);
      };
      const keeper = await chrome.tabs.create({ url: ${JSON.stringify(base + "/keep")}, active: true });
      await waitComplete(keeper.id);
      const lights = [];
      for (const pathName of ["/hang", "/ok"]) {
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + pathName, active: false });
        await waitComplete(tab.id);
        await pause(200);
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        const one = (res && res.results && res.results[0]) || {};
        lights.push({ path: pathName, ok: Boolean(one.ok), id: one.id || null, reason: one.reason || "" });
      }
      await chrome.tabs.update(keeper.id, { active: true });
      return lights;
    })()`);
    const hangLight = (setup || []).find((x) => x.path === "/hang");
    const okLight = (setup || []).find((x) => x.path === "/ok");
    check("copie hang e ok", Boolean(hangLight && hangLight.ok && okLight && okLight.ok), JSON.stringify(setup || []));

    srv.setNews("dopo-due");
    srv.setHangVisit(true);
    const roundStarted = Date.now();
    const round = await env.swEval("runAppRound()");
    const roundMs = Date.now() - roundStarted;
    check("giro finito dopo la visita bloccata", round && round.ok === true && roundMs < 45000, JSON.stringify({ roundMs, round }));

    const needle = encodeURIComponent(base + "/ok");
    let text = "";
    for (let i = 0; i < 20; i++) {
      const infos = ((await env.cdp("Target.getTargets")).targetInfos || []);
      const t = infos.find((x) => x.type === "page" && (x.url || "").includes("light.html") && (x.url || "").includes(needle));
      if (t) {
        try {
          const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
          text = await env.evalIn(sessionId, `(document.body && document.body.textContent) || ""`);
        } catch {
          text = "";
        }
      }
      if (/dopo-due/.test(text || "") && /marca-ok-xyz/.test(text || "")) break;
      await sleep(200);
    }
    check("app successiva letta", /marca-ok-xyz/.test(text || "") && /dopo-due/.test(text || ""), String(text).slice(-80));

    const workers = await env.pop(`chrome.tabs.query({}).then((tabs) => tabs.filter((t) => (t.url || "").includes("idle.html") || /^https?:/.test(t.url || "") && !(t.url || "").includes("light.html") && !(t.url || "").includes("/keep")).map((t) => ({ id: t.id, url: t.url, pinned: t.pinned, active: t.active })))`);
    check("scheda di lavoro di nuovo inattiva", Array.isArray(workers) && workers.some((t) => (t.url || "").includes("idle.html") && t.pinned && t.active === false), JSON.stringify(workers));

    check("tempo sotto un minuto", Date.now() - started < 60000, String(Date.now() - started) + " ms");
    try { await env.cdp("Browser.close"); } catch {}
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + (err && err.message ? err.message : String(err)));
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    if (srv) {
      for (const res of srv.hangs) try { res.destroy(); } catch {}
      try { srv.server.close(); } catch {}
    }
  }
  if (failed) {
    console.log("FAILED " + failed);
    process.exitCode = 1;
  } else console.log("ALL PASS");
})();
