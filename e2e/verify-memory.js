// 60 aggiornamenti senza crescita oltre 15 MB dopo GC.
const http = require("http");
const { startChrome } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

function startServer() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", etag: '"same"', "cache-control": "no-cache" });
    res.end(`<!doctype html><title>Memoria</title><main><h1>Memoria</h1><p>${TEXT}</p></main>`);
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
  try {
    server = await startServer();
    const base = "http://127.0.0.1:" + server.address().port;
    env = await startChrome("ramsaver-memory-", ["--enable-precise-memory-info", "--js-flags=--expose-gc"]);
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    const light = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/m")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const t = await chrome.tabs.get(one.id);
      return { ok: true, url: t.url };
    })()`);
    const page = light && light.url ? await env.attachPage((u) => u === light.url) : null;
    if (page) {
      const mem = await env.evalIn(page.sessionId, `(async () => {
        if (globalThis.gc) gc();
        const before = performance.memory ? performance.memory.usedJSHeapSize : 0;
        for (let i = 0; i < 60; i++) await forceRefresh();
        if (globalThis.gc) gc();
        const after = performance.memory ? performance.memory.usedJSHeapSize : 0;
        return { before, after, delta: after - before };
      })()`);
      check("60 giri senza crescita oltre 15 MB", mem && mem.delta < 15 * 1024 * 1024, JSON.stringify(mem));
    } else {
      check("60 giri senza crescita oltre 15 MB", false, "copia assente");
    }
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
