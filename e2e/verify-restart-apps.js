// Riavvio con intervallo app predefinito: tre copie app riprendono il testo senza attendere 60 s.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const APP_PATHS = ["/app1", "/app2", "/app3"];
const MARKERS = {
  "/app1": "testo-app-uno-xyz",
  "/app2": "testo-app-due-xyz",
  "/app3": "testo-app-tre-xyz",
};

function startServer() {
  const hits = [];
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    hits.push({ url, t: Date.now() });
    const html = (title, body) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`);
    };
    if (url === "/keep") {
      return html("Custode", `<main><h1>Custode</h1><p>${TEXT}</p></main>`);
    }
    if (APP_PATHS.includes(url)) {
      const mark = MARKERS[url];
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>App ${url.slice(1)}</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const h = document.createElement("h1"); h.textContent = "App ${url.slice(1)}";
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " ${mark}";
m.append(h, p); document.getElementById("root").append(m);
</script>`);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, hits })));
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
    env = await startChrome("ramsaver-restart-apps-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");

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
      for (const p of ${JSON.stringify(APP_PATHS)}) {
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + p, active: false });
        await waitComplete(tab.id);
        await pause(250);
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        const one = (res && res.results && res.results[0]) || {};
        if (!one.ok) return { ok: false, path: p, one };
        const light = await chrome.tabs.get(one.id);
        lights.push({ path: p, id: light.id, url: light.url });
      }
      await chrome.tabs.update(keeper.id, { active: true });
      return { ok: true, keeper: keeper.id, lights };
    })()`);
    check("tre copie app", setup && setup.ok && setup.lights && setup.lights.length === 3, JSON.stringify(setup || {}));
    if (!(setup && setup.ok)) throw new Error("copie app non create");

    const readPageText = async (pathName) => {
      const needle = encodeURIComponent(base + pathName);
      const infos = ((await env.cdp("Target.getTargets")).targetInfos || []);
      const t = infos.find((x) => x.type === "page" && (x.url || "").includes("light.html") && (x.url || "").includes(needle));
      if (!t) return "";
      try {
        const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
        return await env.evalIn(sessionId, `(document.body && document.body.textContent) || ""`);
      } catch {
        return "";
      }
    };

    const readTexts = async () => {
      const out = [];
      for (const p of APP_PATHS) {
        out.push({ path: p, text: await readPageText(p) });
      }
      return out;
    };

    const before = await readTexts();
    check(
      "testo iniziale presente",
      before.every((row) => new RegExp(MARKERS[row.path]).test(row.text || "")),
      JSON.stringify(before.map((r) => ({ path: r.path, has: new RegExp(MARKERS[r.path]).test(r.text || "") })))
    );

    const discarded = await env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const paths = ${JSON.stringify(APP_PATHS)};
      const base = ${JSON.stringify(base)};
      const after = [];
      for (const p of paths) {
        const needle = encodeURIComponent(base + p);
        const t = tabs.find((tab) => (tab.url || "").includes("light.html") && (tab.url || "").includes(needle));
        if (!t) { after.push({ path: p, err: "manca" }); continue; }
        try {
          const discarded = await chrome.tabs.discard(t.id);
          const id = discarded && discarded.id ? discarded.id : t.id;
          let now = discarded;
          try { now = await chrome.tabs.get(id); } catch {
            const again = (await chrome.tabs.query({})).find((tab) => (tab.url || "").includes(needle));
            now = again || discarded;
          }
          after.push({ path: p, id: now && now.id, discarded: now && now.discarded, status: now && now.status });
        } catch (err) {
          after.push({ path: p, err: String(err && err.message || err) });
        }
      }
      await chrome.storage.session.clear();
      const session = await chrome.storage.session.get(null);
      return { after, sessionKeys: Object.keys(session || {}) };
    })()`);
    check(
      "tre copie scartate e sessione vuota",
      discarded && discarded.after && discarded.after.length === 3 &&
        discarded.after.every((t) => t.discarded || t.status === "unloaded") &&
        Array.isArray(discarded.sessionKeys) && discarded.sessionKeys.length === 0,
      JSON.stringify(discarded || {})
    );

    const kick = env.swEval("kickRefreshAlarm()");
    const deadline = Date.now() + 30000;
    let filled = [];
    while (Date.now() < deadline) {
      filled = await readTexts();
      if (filled.every((row) => new RegExp(MARKERS[row.path]).test(row.text || ""))) break;
      await sleep(200);
    }
    await kick.catch(() => null);
    check(
      "tre app hanno il testo entro 30 s con gap predefinito",
      filled.length === 3 && filled.every((row) => new RegExp(MARKERS[row.path]).test(row.text || "")),
      JSON.stringify(filled.map((r) => ({ path: r.path, snippet: String(r.text || "").slice(-40) })))
    );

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
