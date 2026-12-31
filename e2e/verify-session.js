// Sessione vuota: la pagina leggera rilegge il testo. Chrome headless, profilo temporaneo.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

function startServer() {
  const hits = [];
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    hits.push({ url, t: Date.now() });
    if (url === "/gone") {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("no");
      return;
    }
    if (url === "/app" || url === "/appa" || url === "/appb" || url === "/appc") {
      const tag = url.slice(1);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>App ${tag}</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const h = document.createElement("h1"); h.textContent = "App ${tag}";
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " testo-app-${tag}";
m.append(h, p); document.getElementById("root").append(m);
</script>`);
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Sessione</title><main><h1>Titolo sessione</h1><p>${TEXT}</p><p>testo-recuperato-xyz</p></main>`);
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
    const server = srv.server;
    const base = "http://127.0.0.1:" + server.address().port;
    env = await startChrome("ramsaver-session-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 5000, gapMs: 0 })");
    const light = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/ok")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const t = await chrome.tabs.get(one.id);
      const token = ((t.url || "").split("#")[1] || "").slice(0, 32);
      await chrome.storage.session.remove("page:" + token);
      await chrome.tabs.reload(one.id);
      await pause(800);
      return { ok: true, id: one.id, url: (await chrome.tabs.get(one.id)).url };
    })()`);
    await sleep(600);
    const page = light && light.url ? await env.attachPage((u) => (u || "").includes("light.html") && (u || "").includes(encodeURIComponent(base + "/ok"))) : null;
    const body = page ? await env.evalIn(page.sessionId, "document.body.textContent || ''") : "";
    check("sessione vuota rilegge il testo", /testo-recuperato-xyz/.test(body || ""), String(body).slice(0, 120));

    const fail = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/ok?fail=1")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const t = await chrome.tabs.get(one.id);
      const token = ((t.url || "").split("#")[1] || "").slice(0, 32);
      const key = "page:" + token;
      const got = await chrome.storage.session.get(key);
      const entry = got[key];
      entry.url = ${JSON.stringify(base + "/gone")};
      await chrome.storage.session.set({ [key]: entry });
      await chrome.storage.session.remove(key);
      const bad = (t.url || "").split("#")[0] + "#" + token + "&u=" + encodeURIComponent(${JSON.stringify(base + "/gone")});
      await chrome.tabs.update(one.id, { url: bad });
      await chrome.tabs.reload(one.id);
      await pause(4000);
      return { ok: true, id: one.id, url: (await chrome.tabs.get(one.id)).url };
    })()`);
    await sleep(500);
    const failPage = fail && fail.url ? await env.attachPage((u) => (u || "").includes("light.html") && (u || "").includes(encodeURIComponent(base + "/gone"))) : null;
    const notice = failPage ? await env.evalIn(failPage.sessionId, `({
      notice: (document.getElementById("notice")||{}).textContent || "",
      reopen: Boolean(document.getElementById("reopen") && !document.getElementById("reopen").hidden),
      restore: (document.getElementById("reopen")||{}).textContent || "",
      bar: (document.getElementById("bar-freed")||{}).textContent || "",
      old: (document.body.textContent || "").includes("Il contenuto di questa copia non c'è più")
    })`) : null;
    check("fallimento mostra messaggio e pulsante", notice && notice.reopen && /Torna a sito originale/.test(notice.restore || "") && /leggere|testo|sito/.test(notice.notice || "") && !notice.old, JSON.stringify(notice));

    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 5000, gapMs: 0 })");
    const appEmpty = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/app")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await pause(250);
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const t = await chrome.tabs.get(one.id);
      const token = ((t.url || "").split("#")[1] || "").slice(0, 32);
      const list = (await chrome.storage.local.get("openLightTabs")).openLightTabs || [];
      const rec = list.find((x) => x && String(x.url || "").includes("/app"));
      await chrome.storage.session.remove("page:" + token);
      await chrome.tabs.reload(one.id);
      return { ok: true, id: one.id, url: (await chrome.tabs.get(one.id)).url, storedTitle: rec && rec.title };
    })()`);
    let sawReading = false;
    let sawOld = false;
    let appBody = "";
    let appTitle = "";
    const appPageUrl = appEmpty && appEmpty.url;
    for (let n = 0; n < 40; n++) {
      const view = appPageUrl ? await env.attachPage((u) => u === appPageUrl || ((u || "").includes("light.html") && (u || "").includes(encodeURIComponent(base + "/app")))) : null;
      if (view) {
        let snap = {};
        try {
          snap = await env.evalIn(view.sessionId, `({
          bar: (document.getElementById("bar-freed")||{}).textContent || "",
          body: document.body.textContent || "",
          title: document.title || "",
          old: (document.body.textContent || "").includes("Il contenuto di questa copia non c'è più")
        })`);
        } catch {
          snap = {};
        }
        if (/Sto leggendo la pagina/.test(snap.bar || "") || /Sto leggendo la pagina/.test(snap.body || "")) sawReading = true;
        if (snap.old) sawOld = true;
        appBody = snap.body || "";
        appTitle = snap.title || "";
        if (/testo-app-app/.test(appBody)) break;
      }
      await sleep(200);
    }
    check("app sessione vuota mostra lettura", sawReading, String(sawReading));
    check("app sessione vuota prende il testo", /testo-app-app/.test(appBody), String(appBody).slice(0, 140));
    check("niente messaggio copia sparita", !sawOld, String(sawOld));
    const tabTitle = appEmpty && appEmpty.id ? await env.pop("chrome.tabs.get(" + appEmpty.id + ").then((t) => t.title)") : "";
    check("titolo dopo riavvio è il titolo vero", /App app/.test(tabTitle || "") && !/^127\.0\.0\.1/.test(tabTitle || ""), JSON.stringify({ tabTitle, appTitle, stored: appEmpty && appEmpty.storedTitle }));

    const many = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const ids = [];
      for (const p of ["/appa", "/appb", "/appc"]) {
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + p, active: false });
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(tab.id);
          if (t.status === "complete") break;
          await pause(100);
        }
        await pause(200);
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        const one = (res && res.results && res.results[0]) || {};
        if (!one.ok) return { ok: false, one };
        ids.push(one.id);
      }
      for (const id of ids) {
        const t = await chrome.tabs.get(id);
        const token = ((t.url || "").split("#")[1] || "").slice(0, 32);
        await chrome.storage.session.remove("page:" + token);
        await chrome.tabs.reload(id);
      }
      return { ok: true, ids };
    })()`);
    let texts = [];
    for (let n = 0; n < 50; n++) {
      texts = [];
      for (const p of ["appa", "appb", "appc"]) {
        const needle = encodeURIComponent(base + "/" + p);
        const view = await env.attachPage((u) => (u || "").includes("light.html") && (u || "").includes(needle) && !(p === "app" && ((u || "").includes(encodeURIComponent(base + "/appa")) || (u || "").includes(encodeURIComponent(base + "/appb")) || (u || "").includes(encodeURIComponent(base + "/appc")))));
        texts.push(view ? await env.evalIn(view.sessionId, `({
          body: document.body.textContent || "",
          notice: (document.getElementById("notice")||{}).textContent || "",
          bar: (document.getElementById("bar-freed")||{}).textContent || "",
          content: (document.getElementById("content")||{}).textContent || ""
        })`) : null);
      }
      if (texts.every((t, i) => t && new RegExp("testo-app-app" + "abc"[i]).test((t.content || "") + (t.body || "")))) break;
      await sleep(250);
    }
    check("tre app senza sessione prendono il testo da sole", texts.length === 3 && texts.every((t, i) => t && new RegExp("testo-app-app" + "abc"[i]).test((t.content || "") + (t.body || ""))), JSON.stringify(texts.map((t) => t && { notice: t.notice, content: String(t.content || "").slice(-40) })));
    check("recupero app senza clic", Boolean(many && many.ok), JSON.stringify(many || {}));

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
