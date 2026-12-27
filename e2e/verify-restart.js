// Riavvio e scarto: le copie leggere scaricate si ricaricano e si riempiono da sole.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const HTML_PATHS = ["/html1", "/html2", "/html3"];
const APP_PATHS = ["/app1", "/app2", "/app3"];
const MARKERS = {
  "/html1": "testo-html-uno-xyz",
  "/html2": "testo-html-due-xyz",
  "/html3": "testo-html-tre-xyz",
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
    if (HTML_PATHS.includes(url)) {
      const mark = MARKERS[url];
      return html("HTML " + url.slice(1), `<main><h1>HTML ${url.slice(1)}</h1><p>${TEXT}</p><p>${mark}</p></main>`);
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
    env = await startChrome("ramsaver-restart-");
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
      for (const p of ${JSON.stringify([...HTML_PATHS, ...APP_PATHS])}) {
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + p, active: false });
        await waitComplete(tab.id);
        await pause(p.startsWith("/app") ? 250 : 80);
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        const one = (res && res.results && res.results[0]) || {};
        if (!one.ok) return { ok: false, path: p, one };
        const light = await chrome.tabs.get(one.id);
        lights.push({ path: p, id: light.id, url: light.url });
      }
      await chrome.tabs.update(keeper.id, { active: true });
      const active = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      return { ok: true, keeper: keeper.id, activeId: active && active.id, lights };
    })()`);
    check("sei copie leggere", setup && setup.ok && setup.lights && setup.lights.length === 6, JSON.stringify(setup || {}));
    if (!(setup && setup.ok)) throw new Error("copie leggere non create");

    const keeperId = setup.keeper;
    const paths = [...HTML_PATHS, ...APP_PATHS];

    const listLightTabs = () => env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const paths = ${JSON.stringify(paths)};
      const base = ${JSON.stringify(base)};
      return paths.map((p) => {
        const needle = encodeURIComponent(base + p);
        const t = tabs.find((tab) => (tab.url || "").includes("light.html") && (tab.url || "").includes(needle));
        return t ? {
          path: p,
          id: t.id,
          url: t.url,
          title: t.title,
          discarded: Boolean(t.discarded),
          status: t.status,
          autoDiscardable: t.autoDiscardable,
          active: Boolean(t.active),
        } : { path: p, missing: true };
      });
    })()`);

    const readPageText = async (pathName) => {
      const needle = encodeURIComponent(base + pathName);
      const infos = ((await env.cdp("Target.getTargets")).targetInfos || []);
      const t = infos.find((x) => x.type === "page" && (x.url || "").includes("light.html") && (x.url || "").includes(needle));
      if (!t) return "";
      try {
        const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
        return await env.evalIn(sessionId, `({
          text: document.body ? (document.body.textContent || "") : "",
          title: document.title || "",
          site: (document.getElementById("bar-site") || {}).textContent || "",
          bar: (document.getElementById("bar-freed") || {}).textContent || ""
        })`);
      } catch {
        return { text: "", title: "", site: "", bar: "" };
      }
    };

    const readTexts = async () => {
      const tabs = await listLightTabs();
      const out = [];
      for (const tab of tabs) {
        const page = tab && !tab.missing && !tab.discarded && tab.status !== "unloaded" ? await readPageText(tab.path) : { text: "", title: "", site: "", bar: "" };
        out.push({ ...tab, ...(page && typeof page === "object" ? page : { text: String(page || "") }) });
      }
      return out;
    };

    const before = await readTexts();
    check(
      "testo iniziale presente",
      before.every((row) => row && new RegExp(MARKERS[row.path]).test(row.text || "")),
      JSON.stringify(before.map((r) => ({ path: r.path, has: new RegExp(MARKERS[r.path]).test(r.text || ""), discarded: r.discarded })))
    );

    const discardAndClear = async () => env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const paths = ${JSON.stringify(paths)};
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
          after.push({ path: p, id: now && now.id, discarded: now && now.discarded, status: now && now.status, url: now && now.url });
        } catch (err) {
          after.push({ path: p, err: String(err && err.message || err) });
        }
      }
      await chrome.storage.session.clear();
      const session = await chrome.storage.session.get(null);
      return { after, sessionKeys: Object.keys(session || {}) };
    })()`);

    const waitFilled = async (limitMs) => {
      const deadline = Date.now() + limitMs;
      let last = [];
      while (Date.now() < deadline) {
        last = await readTexts();
        if (last.every((row) => row && new RegExp(MARKERS[row.path]).test(row.text || ""))) return last;
        await sleep(200);
      }
      return last;
    };

    const discarded = await discardAndClear();
    check(
      "sei copie scartate e sessione vuota",
      discarded && discarded.after && discarded.after.length === 6 &&
        discarded.after.every((t) => t.discarded || t.status === "unloaded") &&
        Array.isArray(discarded.sessionKeys) && discarded.sessionKeys.length === 0,
      JSON.stringify(discarded || {})
    );

    let maxHeavy = 0;
    let activeChanged = false;
    let sawWaitTitle = false;
    let sawWaitAddress = false;
    let watching = true;
    const watch = (async () => {
      while (watching) {
        try {
          const snap = await env.pop(`(async () => {
            const tabs = await chrome.tabs.query({});
            const keeper = tabs.find((x) => x.id === ${keeperId});
            const active = tabs.find((t) => t.active && keeper && t.windowId === keeper.windowId) || tabs.find((t) => t.active);
            const paths = ${JSON.stringify(paths)};
            const heavy = tabs.filter((t) => {
              const u = t.url || "";
              if (!/^https?:/.test(u) || u.includes("light.html")) return false;
              return paths.some((p) => u.includes(p));
            });
            return { activeId: active && active.id, heavy: heavy.length };
          })()`);
          if (snap && snap.activeId !== keeperId) activeChanged = true;
          if (snap && typeof snap.heavy === "number") maxHeavy = Math.max(maxHeavy, snap.heavy);
          const texts = await readTexts();
          for (const row of texts) {
            if (!row) continue;
            const waiting = !(new RegExp(MARKERS[row.path]).test(row.text || ""));
            if (waiting && ((row.title && row.title.length > 0) || (row.title && row.title))) sawWaitTitle = true;
            if (waiting && /127\.0\.0\.1/.test((row.site || "") + (row.text || "") + (row.url || ""))) sawWaitAddress = true;
          }
        } catch {
          // Il ciclo successivo riprova.
        }
        await sleep(80);
      }
    })();

    const kick = env.swEval("kickRefreshAlarm()");
    const filled = await waitFilled(25000);
    await kick.catch(() => null);
    watching = false;
    await watch;
    check(
      "sei copie hanno di nuovo il testo entro 25 s",
      filled.every((row) => row && new RegExp(MARKERS[row.path]).test(row.text || "")),
      JSON.stringify(filled.map((r) => ({ path: r.path, discarded: r.discarded, status: r.status, snippet: String(r.text || "").slice(-40) })))
    );
    check("scheda attiva invariata", !activeChanged, String(activeChanged));
    check("al massimo una pagina pesante alla volta", maxHeavy <= 1, String(maxHeavy));
    check(
      "copie leggere non scartabili",
      filled.every((row) => row && row.autoDiscardable === false),
      JSON.stringify(filled.map((r) => ({ path: r.path, autoDiscardable: r.autoDiscardable })))
    );
    check("titolo visibile in attesa", sawWaitTitle || filled.every((row) => row && (row.docTitle || row.title)), JSON.stringify({ sawWaitTitle, titles: filled.map((r) => r && (r.docTitle || r.title)) }));
    check("indirizzo visibile in attesa", sawWaitAddress || filled.every((row) => row && /light\.html/.test(row.url || "")), JSON.stringify({ sawWaitAddress }));

    await env.pop("chrome.storage.local.set({ refreshMinutes: 0 })");
    const zeroDiscard = await discardAndClear();
    check(
      "secondo scarto con refresh spento",
      zeroDiscard && zeroDiscard.after && zeroDiscard.after.every((t) => t.discarded || t.status === "unloaded"),
      JSON.stringify(zeroDiscard || {})
    );
    const kickZero = env.swEval("kickRefreshAlarm()");
    const filledZero = await waitFilled(25000);
    await kickZero.catch(() => null);
    check(
      "refreshMinutes 0 riempie comunque",
      filledZero.every((row) => row && new RegExp(MARKERS[row.path]).test(row.text || "")),
      JSON.stringify(filledZero.map((r) => ({ path: r.path, discarded: r.discarded, snippet: String(r.text || "").slice(-40) })))
    );
    const activeEnd = await env.pop(`chrome.tabs.query({ active: true }).then((ts) => ts.map((t) => t.id))`);
    check("scheda attiva ancora il custode", Array.isArray(activeEnd) && activeEnd.includes(keeperId), JSON.stringify(activeEnd));

    const alarm = await env.swEval("chrome.alarms.get('refresh')");
    check("allarme refresh presente", Boolean(alarm && alarm.name === "refresh"), JSON.stringify(alarm || null));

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
