// Interruzione a metà spegnimento o riaccensione: il worker riprende senza duplicati né schede perse.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const HTML_PATHS = ["/html1", "/html2", "/html3"];
const APP_PATHS = ["/app1", "/app2", "/app3"];
const PATHS = [...HTML_PATHS, ...APP_PATHS];

function startServer() {
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const html = (title, body) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`);
    };
    if (url === "/keep") {
      return html("Custode", `<main><h1>Custode</h1><p>${TEXT}</p></main>`);
    }
    if (HTML_PATHS.includes(url)) {
      return html("HTML " + url.slice(1), `<main><h1>HTML ${url.slice(1)}</h1><p>${TEXT}</p></main>`);
    }
    if (APP_PATHS.includes(url)) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>App ${url.slice(1)}</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)};
m.append(p); document.getElementById("root").append(m);
</script>`);
      return;
    }
    res.writeHead(404); res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  let server = null;
  const check = (name, cond, detail) => {
    const ok = Boolean(cond);
    if (!ok) failed += 1;
    console.log((ok ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    if (env) env.cleanup();
    if (server) try { server.close(); } catch {}
    process.exit(1);
  }, OVERALL_MS);

  const stopWorker = async () => {
    try { await env.cdp("ServiceWorker.enable"); } catch {}
    try { await env.cdp("ServiceWorker.stopAllWorkers"); } catch {}
    const infos = (await env.cdp("Target.getTargets")).targetInfos || [];
    const sw = infos.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(env.extId));
    if (sw) {
      try { await env.cdp("Target.closeTarget", { targetId: sw.targetId }); } catch {}
    }
    await sleep(250);
  };

  const snapshot = async (base, keeperId) => env.pop(`(async () => {
    const tabs = await chrome.tabs.query({});
    const st = await chrome.storage.local.get(["masterOff", "masterTabs", "masterBusy"]);
    const originals = ${JSON.stringify(PATHS)}.map((p) => {
      const url = ${JSON.stringify(base)} + p;
      const hits = tabs.filter((t) => t.url === url);
      const lights = tabs.filter((t) => (t.url || "").includes("light.html") && (t.url || "").includes(encodeURIComponent(url)));
      return { path: p, originals: hits.length, lights: lights.length };
    });
    return {
      st,
      lights: tabs.filter((t) => (t.url || "").includes("light.html")).length,
      worker: tabs.filter((t) => (t.url || "").includes("idle.html")).length,
      originals,
      keeperActive: tabs.some((t) => t.id === ${keeperId} && t.active),
      lost: originals.filter((r) => r.originals + r.lights === 0).length,
      dup: originals.filter((r) => r.originals + r.lights > 1).length,
    };
  })()`);

  try {
    server = await startServer();
    const base = "http://127.0.0.1:" + server.address().port;
    env = await startChrome("ramsaver-master-int-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 5000, gapMs: 0 })");

    const setup = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const waitComplete = async (id) => {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id);
          if (t.status === "complete") return t;
          await pause(100);
        }
        return chrome.tabs.get(id);
      };
      const keeper = await chrome.tabs.create({ url: ${JSON.stringify(base + "/keep")}, active: true });
      await waitComplete(keeper.id);
      const lights = [];
      for (const p of ${JSON.stringify(PATHS)}) {
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + p, active: false });
        await waitComplete(tab.id);
        await pause(p.startsWith("/app") ? 250 : 80);
        if (p === "/html1") await chrome.tabs.update(tab.id, { pinned: true });
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        const one = (res && res.results && res.results[0]) || {};
        if (!one.ok) return { ok: false, path: p, one };
        lights.push({ path: p, id: one.id });
      }
      await chrome.tabs.update(keeper.id, { active: true });
      return { ok: true, keeper: keeper.id, lights };
    })()`);
    check("sei copie leggere", setup && setup.ok && setup.lights && setup.lights.length === 6, JSON.stringify(setup || {}));
    if (!(setup && setup.ok)) throw new Error("copie leggere non create");
    const keeperId = setup.keeper;

    env.pop(`chrome.runtime.sendMessage({ cmd: "master_off" })`).catch(() => null);
    let mid = null;
    const midWait = Date.now() + 8000;
    while (Date.now() < midWait) {
      mid = await snapshot(base, keeperId);
      const restored = mid && mid.originals ? mid.originals.filter((r) => r.originals === 1).length : 0;
      if (mid && mid.st && mid.st.masterOff === true && restored >= 1 && restored < 6) break;
      if (mid && mid.lights === 0 && restored === 6) break;
      await sleep(80);
    }
    check("spegnimento iniziato", mid && mid.st && mid.st.masterOff === true, JSON.stringify(mid || {}));
    await stopWorker();
    await env.pop("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
    let afterOff = null;
    const offDeadline = Date.now() + 20000;
    while (Date.now() < offDeadline) {
      afterOff = await snapshot(base, keeperId);
      if (afterOff && afterOff.lights === 0 && afterOff.originals.every((r) => r.originals === 1 && r.lights === 0) && afterOff.st && afterOff.st.masterBusy !== true) break;
      await sleep(200);
    }
    check(
      "dopo interruzione i sei originali tornano una volta",
      afterOff && afterOff.lost === 0 && afterOff.dup === 0 && afterOff.lights === 0 && afterOff.originals.every((r) => r.originals === 1),
      JSON.stringify(afterOff || {})
    );
    check("nessuna scheda persa allo spegnimento", afterOff && afterOff.lost === 0, JSON.stringify(afterOff || {}));
    check("custode attivo dopo interruzione spegnimento", afterOff && afterOff.keeperActive, JSON.stringify(afterOff || {}));
    check("ancora spento dopo interruzione", afterOff && afterOff.st && afterOff.st.masterOff === true, JSON.stringify(afterOff && afterOff.st));

    env.pop(`chrome.runtime.sendMessage({ cmd: "master_on" })`).catch(() => null);
    let midOn = null;
    const midOnWait = Date.now() + 8000;
    while (Date.now() < midOnWait) {
      midOn = await snapshot(base, keeperId);
      const lightN = midOn && midOn.originals ? midOn.originals.filter((r) => r.lights === 1).length : 0;
      if (midOn && midOn.st && midOn.st.masterOff !== true && lightN >= 1 && lightN < 6) break;
      if (lightN === 6) break;
      await sleep(80);
    }
    await stopWorker();
    await env.pop("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
    let afterOn = null;
    const onDeadline = Date.now() + 25000;
    while (Date.now() < onDeadline) {
      afterOn = await snapshot(base, keeperId);
      if (afterOn && afterOn.originals.every((r) => r.lights === 1 && r.originals === 0) && afterOn.st && afterOn.st.masterOff !== true && (!afterOn.st.masterTabs || afterOn.st.masterTabs.length === 0) && afterOn.st.masterBusy !== true) break;
      await sleep(200);
    }
    check(
      "dopo interruzione riaccensione le sei copie tornano una volta",
      afterOn && afterOn.lost === 0 && afterOn.dup === 0 && afterOn.originals.every((r) => r.lights === 1 && r.originals === 0),
      JSON.stringify(afterOn || {})
    );
    check("nessuna scheda persa alla riaccensione", afterOn && afterOn.lost === 0, JSON.stringify(afterOn || {}));
    check("custode attivo dopo interruzione riaccensione", afterOn && afterOn.keeperActive, JSON.stringify(afterOn || {}));
    const stEnd = afterOn && afterOn.st;
    check("masterTabs svuotato a riaccensione finita", stEnd && stEnd.masterOff !== true && (!stEnd.masterTabs || stEnd.masterTabs.length === 0), JSON.stringify(stEnd || {}));

    check("tempo sotto un minuto", Date.now() - started < 60000, String(Date.now() - started) + " ms");
    try { await env.cdp("Browser.close"); } catch {}
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + (err && err.message ? err.message : String(err)));
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    if (server) try { server.close(); } catch {}
  }
  if (failed) {
    console.log("FAILED " + failed);
    process.exitCode = 1;
  } else console.log("ALL PASS");
})();
