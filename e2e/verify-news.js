// Novità, blocchi rotanti, titolo e Letto. Chrome headless, profilo temporaneo.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

function startServer() {
  let mode = "base";
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (mode === "base") {
      res.end(`<!doctype html><title>News</title><main><h1>News</h1><p>${TEXT}</p>
<p>Riga stabile uno</p><p>Riga stabile due</p><p>Contatore 3</p><p>Spot A</p></main>`);
      return;
    }
    if (mode === "digits") {
      res.end(`<!doctype html><title>News</title><main><h1>News</h1><p>${TEXT}</p>
<p>Riga stabile uno</p><p>Riga stabile due</p><p>Contatore 9</p><p>Spot A</p></main>`);
      return;
    }
    if (mode === "reorder") {
      res.end(`<!doctype html><title>News</title><main><h1>News</h1><p>${TEXT}</p>
<p>Riga stabile due</p><p>Riga stabile uno</p><p>Contatore 9</p><p>Spot A</p></main>`);
      return;
    }
    if (mode === "rotate") {
      res.end(`<!doctype html><title>News</title><main><h1>News</h1><p>${TEXT}</p>
<p>Riga stabile uno</p><p>Riga stabile due</p><p>Contatore 9</p><p>Spot B</p></main>`);
      return;
    }
    res.end(`<!doctype html><title>News</title><main><h1>News</h1><p>${TEXT}</p>
<p>Riga stabile uno</p><p>Riga stabile due</p><p>Contatore 9</p><p>Spot B</p>
<p>Messaggio nuovo arrivato adesso</p></main>`);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    server, setMode: (v) => { mode = v; },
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
    env = await startChrome("ramsaver-news-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    const light = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/news")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const t = await chrome.tabs.get(one.id);
      return { ok: true, id: t.id, url: t.url };
    })()`);
    const page = light && light.url ? await env.attachPage((u) => u === light.url) : null;
    check("copia news", Boolean(page), JSON.stringify(light || {}));
    if (page) {
      await env.evalIn(page.sessionId, "forceRefresh()");
      srv.setMode("digits");
      await env.evalIn(page.sessionId, "forceRefresh()");
      let st = await env.evalIn(page.sessionId, "readNewsState()");
      check("solo cifre non sono novità", !st.newsCount, JSON.stringify(st));
      srv.setMode("reorder");
      await env.evalIn(page.sessionId, "forceRefresh()");
      st = await env.evalIn(page.sessionId, "readNewsState()");
      check("riordino non è novità", !st.newsCount, JSON.stringify(st));
      srv.setMode("rotate");
      await env.evalIn(page.sessionId, "forceRefresh()");
      await env.evalIn(page.sessionId, "document.getElementById('news-read').click()");
      await sleep(150);
      srv.setMode("base");
      await env.evalIn(page.sessionId, "forceRefresh()");
      srv.setMode("rotate");
      await env.evalIn(page.sessionId, "forceRefresh()");
      st = await env.evalIn(page.sessionId, "readNewsState()");
      check("blocco rotante non è novità", !(st.lines || []).some((l) => /Spot A|Spot B/.test(l)) && !st.newsCount, JSON.stringify(st));
      srv.setMode("fresh");
      await env.evalIn(page.sessionId, "forceRefresh()");
      st = await env.evalIn(page.sessionId, "readNewsState()");
      check("alla prima lettura aspetta conferma", !st.newsCount, JSON.stringify(st));
      await env.evalIn(page.sessionId, "forceRefresh()");
      await env.evalIn(page.sessionId, "forceRefresh()");
      st = await env.evalIn(page.sessionId, "readNewsState()");
      const title = await env.evalIn(page.sessionId, "document.title || ''");
      const box = await env.evalIn(page.sessionId, `({
        hidden: document.getElementById("news").hidden,
        title: (document.getElementById("news-title")||{}).textContent || "",
        fresh: document.querySelectorAll(".fresh").length
      })`);
      check("riga nuova evidenziata e in elenco", /Messaggio nuovo/.test((st.lines || []).join(" ")) && box.hidden === false && /Novità dalle/.test(box.title || ""), JSON.stringify({ st, box }));
      check("titolo con prefisso", /^\(\d+\) /.test(title || ""), title);
      await env.evalIn(page.sessionId, "document.getElementById('news-read').click()");
      await sleep(150);
      st = await env.evalIn(page.sessionId, "readNewsState()");
      const title2 = await env.evalIn(page.sessionId, "document.title || ''");
      check("Letto toglie novità e prefisso", !st.newsCount && !/^\(\d+\) /.test(title2 || ""), JSON.stringify({ st, title2 }));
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
