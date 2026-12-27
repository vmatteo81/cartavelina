// Orfani della scheda di lavoro dopo un riavvio: si chiude solo la scheda pesante
// riconosciuta, la scheda fissata dell'utente a un altro indirizzo resta.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

function startServer() {
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const html = (title, body) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`);
    };
    if (url === "/app") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>App orfana</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const h = document.createElement("h1"); h.textContent = "App orfana";
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " testo-app-orfana";
m.append(h, p); document.getElementById("root").append(m);
</script>`);
      return;
    }
    if (url === "/altro") {
      return html("Altro", `<main><h1>Altro sito</h1><p>${TEXT}</p><p>altro-utente</p></main>`);
    }
    if (url === "/keep") {
      return html("Custode", `<main><h1>Custode</h1><p>${TEXT}</p></main>`);
    }
    res.writeHead(404);
    res.end("no");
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

  try {
    server = await startServer();
    const base = "http://127.0.0.1:" + server.address().port;
    env = await startChrome("ramsaver-orphan-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 4000, gapMs: 0 })");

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
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/app")}, active: false });
      await waitComplete(tab.id);
      await pause(200);
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      return { ok: Boolean(one.ok), lightId: one.id || null, keeper: keeper.id };
    })()`);
    check("copia app pronta", setup && setup.ok, JSON.stringify(setup || {}));
    await env.swEval("runAppRound()");
    await sleep(400);

    const prepared = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const appUrl = ${JSON.stringify(base + "/app")};
      const otherUrl = ${JSON.stringify(base + "/altro")};
      const orphan = await chrome.tabs.create({ url: appUrl, active: false, pinned: true });
      await chrome.tabs.update(orphan.id, { muted: true, pinned: true });
      const userPinned = await chrome.tabs.create({ url: otherUrl, active: false, pinned: true });
      const extraIdle = await chrome.tabs.create({
        url: chrome.runtime.getURL("idle.html"),
        active: false,
        pinned: true,
      });
      await pause(300);
      const orphanNow = await chrome.tabs.get(orphan.id);
      await chrome.storage.local.set({
        workerVisit: {
          url: appUrl,
          index: orphanNow.index,
          windowId: orphanNow.windowId,
          at: Date.now(),
        },
      });
      await chrome.storage.session.clear();
      return {
        orphanId: orphan.id,
        userPinnedId: userPinned.id,
        extraIdleId: extraIdle.id,
        orphanIndex: orphanNow.index,
      };
    })()`);
    check("orfano e scheda utente preparati", prepared && prepared.orphanId && prepared.userPinnedId, JSON.stringify(prepared || {}));

    await stopWorker();
    await env.pop("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
    await sleep(800);
    await env.swEval("closeOrphanWorkerTabs()");
    await sleep(400);

    const after = await env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const appUrl = ${JSON.stringify(base + "/app")};
      const otherUrl = ${JSON.stringify(base + "/altro")};
      return {
        orphan: tabs.some((t) => t.id === ${prepared.orphanId} || ((t.url || "") === appUrl && t.pinned && !t.active && !(t.url || "").includes("light.html"))),
        userPinned: tabs.some((t) => t.id === ${prepared.userPinnedId} && (t.url || "") === otherUrl),
        idleCount: tabs.filter((t) => (t.url || "").includes("idle.html")).length,
        visit: (await chrome.storage.local.get("workerVisit")).workerVisit || null,
        urls: tabs.map((t) => ({ id: t.id, url: t.url, pinned: t.pinned, active: t.active })),
      };
    })()`);
    check("orfano della visita chiuso", after && after.orphan === false, JSON.stringify(after && after.urls));
    check("scheda fissata dell'utente resta", after && after.userPinned === true, JSON.stringify(after && after.urls));
    check("al massimo una scheda idle", after && after.idleCount <= 1, JSON.stringify({ idleCount: after && after.idleCount, urls: after && after.urls }));
    check("traccia workerVisit tolta", after && after.visit == null, JSON.stringify(after && after.visit));
    await env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      for (const t of tabs) {
        if ((t.url || "").includes("light.html")) await chrome.tabs.reload(t.id);
      }
      return true;
    })()`);
    await sleep(600);
    const lightNeedle = encodeURIComponent(base + "/app");
    for (let i = 0; i < 40; i++) {
      const infos = ((await env.cdp("Target.getTargets")).targetInfos || []);
      const t = infos.find((x) => x.type === "page" && (x.url || "").includes("light.html") && (x.url || "").includes(lightNeedle));
      if (t) {
        try {
          const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
          const tx = await env.evalIn(sessionId, `(document.body && document.body.textContent) || ""`);
          if (/testo-app-orfana/.test(tx || "")) break;
        } catch {}
      }
      await sleep(200);
    }
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 4000, gapMs: 0 })");
    await env.swEval("runAppRound()");
    await sleep(600);
    const idleAfterRound = await env.pop(`chrome.tabs.query({}).then((tabs) => tabs.filter((t) => (t.url || "").includes("idle.html")).length)`);
    check("dopo il riavvio una sola scheda idle", idleAfterRound === 1, String(idleAfterRound));

    const legacy = await env.pop(`(async () => {
      const appUrl = ${JSON.stringify(base + "/app")};
      const orphan = await chrome.tabs.create({ url: appUrl, active: false, pinned: true });
      await chrome.tabs.update(orphan.id, { muted: true, pinned: true });
      await chrome.storage.local.remove("workerVisit");
      await chrome.storage.session.clear();
      return { orphanId: orphan.id };
    })()`);
    await stopWorker();
    await env.pop("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
    await sleep(800);
    await env.swEval("closeOrphanWorkerTabs()");
    await sleep(400);
    const afterLegacy = await env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const appUrl = ${JSON.stringify(base + "/app")};
      const otherUrl = ${JSON.stringify(base + "/altro")};
      return {
        orphan: tabs.some((t) => (t.url || "") === appUrl && t.pinned && !(t.url || "").includes("light.html") && !(t.url || "").includes("idle.html")),
        userPinned: tabs.some((t) => (t.url || "") === otherUrl && t.pinned),
        idleCount: tabs.filter((t) => (t.url || "").includes("idle.html")).length,
      };
    })()`);
    check("orfano 0.4.2 senza traccia chiuso", afterLegacy && afterLegacy.orphan === false, JSON.stringify(afterLegacy || {}));
    check("scheda utente ancora presente", afterLegacy && afterLegacy.userPinned === true, JSON.stringify(afterLegacy || {}));
    check("ancora una sola idle", afterLegacy && afterLegacy.idleCount <= 1, JSON.stringify(afterLegacy || {}));
    check("legacy preparato", Boolean(legacy && legacy.orphanId), JSON.stringify(legacy || {}));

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
