// Difetti della revisione: novità accumulate, pagine volatili, falsi accessi, splash e redirect.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

function startServer() {
  let newsMin = 0;
  let shopRound = 0;
  let steadyRound = 0;
  let splashHits = 0;
  let appBlank = false;
  let redirReady = false;
  let expired = false;
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const html = (title, body) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`);
    };
    if (url === "/news") {
      const lines = ["Titolo fermo del giornale"];
      if (newsMin >= 1) lines.push("Notizia arrivata al minuto uno");
      if (newsMin >= 2) lines.push("Notizia arrivata al minuto due");
      if (newsMin >= 3) lines.push("Notizia arrivata al minuto tre");
      return html("Giornale", `<main><h1>Giornale</h1><p>${TEXT}</p>${lines.map((l) => `<p>${l}</p>`).join("")}</main>`);
    }
    if (url === "/shop") {
      shopRound += 1;
      const items = [];
      for (let i = 0; i < 8; i++) {
        items.push(`<p>Prodotto casuale ${shopRound}-${i} ${Math.random().toString(36).slice(2, 8)}</p>`);
      }
      return html("Negozio", `<main><h1>Negozio</h1><p>${TEXT}</p>${items.join("")}</main>`);
    }
    if (url === "/steady") {
      steadyRound += 1;
      const lines = ["Prima pagina ferma", "Seconda pagina ferma", "Terza pagina ferma"];
      for (let i = 1; i <= steadyRound; i++) lines.push("Cronaca stabile numero " + String.fromCharCode(96 + i));
      return html("Cronaca", `<main><h1>Cronaca</h1><p>${TEXT}</p>${lines.map((l) => `<p>${l}</p>`).join("")}</main>`);
    }
    if (url === "/account/dashboard") {
      return html("Cruscotto", `<main><h1>Cruscotto</h1><p>${TEXT}</p><p>saldo visibile</p></main>
<footer>This site is protected by reCAPTCHA. Privacy e termini.</footer>`);
    }
    if (url === "/home") {
      return html("Casa", `<main><h1>Casa</h1><p>${TEXT}</p><p>casa-ok</p></main>`);
    }
    if (url === "/expire" && expired) {
      return html("Accedi", `<main><h1>Accedi</h1><p>Inserisci le credenziali.</p><form><input name="u"><input type="password" name="p"></form></main>`);
    }
    if (url === "/expire") {
      return html("Riservata", `<main><h1>Riservata</h1><p>${TEXT}</p><p>area-ok</p></main>`);
    }
    if (url === "/splash") {
      splashHits += 1;
      return html("App lenta", `<div id="root">Caricamento…</div>
<script>
setTimeout(() => {
  const m = document.createElement("main");
  const p = document.createElement("p");
  p.textContent = ${JSON.stringify(TEXT)} + " splash-pronto";
  m.append(p);
  document.getElementById("root").replaceChildren(m);
}, 4000);
</script>`);
    }
    if (url === "/blankapp") {
      const body = appBlank
        ? ""
        : `${TEXT} testo-buono-app`;
      return html("App bianca", `<div id="root"></div>
<script>
const m = document.createElement("main");
const p = document.createElement("p");
p.textContent = ${JSON.stringify(body)};
m.append(p);
document.getElementById("root").append(m);
</script>`);
    }
    if (url === "/redirapp") {
      if (redirReady) {
        res.writeHead(302, { location: "/homeapp" });
        res.end();
        return;
      }
      return html("App redir", `<div id="root"></div>
<script>
const m = document.createElement("main");
const p = document.createElement("p");
p.textContent = ${JSON.stringify(TEXT)} + " redir-start";
m.append(p);
document.getElementById("root").append(m);
</script>`);
    }
    if (url === "/homeapp") {
      return html("App casa", `<div id="root"></div>
<script>
const m = document.createElement("main");
const p = document.createElement("p");
p.textContent = ${JSON.stringify(TEXT)} + " redir-home";
m.append(p);
document.getElementById("root").append(m);
</script>`);
    }
    res.writeHead(404);
    res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    server,
    setNewsMin: (v) => { newsMin = v; },
    setBlank: (v) => { appBlank = v; },
    setRedir: (v) => { redirReady = v; },
    expire: () => { expired = true; },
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
    env = await startChrome("ramsaver-defects-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1, minutes: 1 })");
    await env.swEval("setLoginConfirmMs(250)");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 20000, gapMs: 0 })");

    const lighten = async (pathName, waitMs) => env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + ${JSON.stringify(pathName)}, active: false });
      for (let i = 0; i < 80; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await pause(${Number(waitMs) || 200});
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const light = await chrome.tabs.get(one.id);
      return { ok: true, id: light.id, url: light.url };
    })()`);

    const news = await lighten("/news");
    const newsPage = news && news.url ? await env.attachPage((u) => u === news.url) : null;
    check("copia giornale", Boolean(newsPage), JSON.stringify(news || {}));
    if (newsPage) {
      await env.evalIn(newsPage.sessionId, "forceRefresh()");
      srv.setNewsMin(1);
      await env.evalIn(newsPage.sessionId, "forceRefresh()");
      srv.setNewsMin(2);
      await env.evalIn(newsPage.sessionId, "forceRefresh()");
      srv.setNewsMin(3);
      await env.evalIn(newsPage.sessionId, "forceRefresh()");
      await env.evalIn(newsPage.sessionId, "forceRefresh()");
      let st = await env.evalIn(newsPage.sessionId, "readNewsState()");
      const joined = (st.lines || []).join(" ");
      check(
        "novità dei minuti 1 2 e 3 restano tre righe",
        st.newsCount === 3 && /minuto uno/.test(joined) && /minuto due/.test(joined) && /minuto tre/.test(joined),
        JSON.stringify(st)
      );
      check("titolo con il totale", /^\(3\) /.test(st.title || ""), st.title);
      await env.pop("location.reload()");
      await sleep(250);
      const popupNews = await env.pop(`Array.from(document.querySelectorAll("#tabs .sub")).map((el) => el.textContent || "").join(" | ")`);
      check("popup mostra il totale", /3 righe nuove/.test(popupNews || ""), popupNews);
      await env.cdp("Page.reload", {}, newsPage.sessionId);
      await sleep(400);
      const newsAgain = await env.attachPage((u) => u === news.url);
      st = newsAgain ? await env.evalIn(newsAgain.sessionId, "readNewsState()") : {};
      const joined2 = (st.lines || []).join(" ");
      check(
        "ricarica tiene le tre novità",
        st.newsCount === 3 && /minuto uno/.test(joined2) && /minuto due/.test(joined2) && /minuto tre/.test(joined2),
        JSON.stringify(st)
      );
    }

    const shop = await lighten("/shop");
    const shopPage = shop && shop.url ? await env.attachPage((u) => u === shop.url) : null;
    if (shopPage) {
      await env.evalIn(shopPage.sessionId, "forceRefresh()");
      for (let i = 0; i < 4; i++) await env.evalIn(shopPage.sessionId, "forceRefresh()");
      const st = await env.evalIn(shopPage.sessionId, "readNewsState()");
      const bar = await env.evalIn(shopPage.sessionId, "(document.getElementById('bar-freed')||{}).textContent || ''");
      check(
        "negozio casuale diventa quieto",
        !st.newsCount && !/^\(\d+\) /.test(st.title || "") && /cambia a ogni lettura/.test(bar || ""),
        JSON.stringify({ st, bar })
      );
    } else {
      check("negozio casuale diventa quieto", false, "copia assente");
    }

    const steady = await lighten("/steady");
    const steadyPage = steady && steady.url ? await env.attachPage((u) => u === steady.url) : null;
    if (steadyPage) {
      await env.evalIn(steadyPage.sessionId, "forceRefresh()");
      for (let i = 0; i < 4; i++) await env.evalIn(steadyPage.sessionId, "forceRefresh()");
      const st = await env.evalIn(steadyPage.sessionId, "readNewsState()");
      const bar = await env.evalIn(steadyPage.sessionId, "(document.getElementById('bar-freed')||{}).textContent || ''");
      check(
        "giornale stabile non diventa quieto",
        Boolean(st.newsCount) && !/cambia a ogni lettura/.test(bar || ""),
        JSON.stringify({ st, bar })
      );
    } else {
      check("giornale stabile non diventa quieto", false, "copia assente");
    }

    const dash = await lighten("/account/dashboard");
    check("cruscotto con recaptcha e account diventa leggero", dash && dash.ok, JSON.stringify(dash || {}));
    const dashPage = dash && dash.url ? await env.attachPage((u) => u === dash.url) : null;
    if (dashPage) {
      await env.evalIn(dashPage.sessionId, "forceRefresh()");
      const still = await env.pop("chrome.tabs.get(" + dash.id + ").catch(() => null)");
      const text = await env.evalIn(dashPage.sessionId, "document.body.textContent || ''");
      check(
        "cruscotto si aggiorna e resta leggero",
        Boolean(still && (still.url || "").includes("light.html")) && /saldo visibile/.test(text || ""),
        JSON.stringify({ still, tail: String(text).slice(-80) })
      );
    } else {
      check("cruscotto si aggiorna e resta leggero", false, "copia assente");
    }

    const splash = await lighten("/splash", 4200);
    const splashPage = splash && splash.url ? await env.attachPage((u) => u === splash.url) : null;
    if (splashPage) {
      await env.swEval("setAppTiming({ stableMs: 200, maxMs: 20000, gapMs: 0 })");
      await env.evalIn(splashPage.sessionId, "forceAppRefresh()");
      let text = "";
      for (let n = 0; n < 40; n++) {
        text = await env.evalIn(splashPage.sessionId, "document.body.textContent || ''");
        if (/splash-pronto/.test(text || "")) break;
        await sleep(250);
      }
      check("splash di 4 s poi contenuto", /splash-pronto/.test(text || "") && !/Caricamento/.test(text || ""), /splash-pronto/.test(text || "") ? "splash-pronto" : String(text).slice(0, 80));
    } else {
      check("splash di 4 s poi contenuto", false, JSON.stringify(splash || {}));
    }

    const blank = await lighten("/blankapp", 400);
    const blankPage = blank && blank.url ? await env.attachPage((u) => u === blank.url) : null;
    if (blankPage) {
      await env.evalIn(blankPage.sessionId, "forceAppRefresh()");
      srv.setBlank(true);
      await env.evalIn(blankPage.sessionId, "forceAppRefresh()");
      const text = await env.evalIn(blankPage.sessionId, "document.body.textContent || ''");
      const bar = await env.evalIn(blankPage.sessionId, "(document.getElementById('bar-freed')||{}).textContent || ''");
      check(
        "app vuota una volta tiene il testo vecchio",
        /testo-buono-app/.test(text || "") && /Ultimo aggiornamento non riuscito/.test(bar || ""),
        JSON.stringify({ bar, tail: String(text).slice(-80) })
      );
    } else {
      check("app vuota una volta tiene il testo vecchio", false, JSON.stringify(blank || {}));
    }

    const redir = await lighten("/redirapp", 400);
    const redirPage = redir && redir.url ? await env.attachPage((u) => u === redir.url) : null;
    if (redirPage) {
      srv.setRedir(true);
      await env.evalIn(redirPage.sessionId, "forceAppRefresh()");
      const text = await env.evalIn(redirPage.sessionId, "document.body.textContent || ''");
      check("app da /redirapp a /homeapp si aggiorna", /redir-home/.test(text || ""), String(text).slice(-80));
    } else {
      check("app da /redirapp a /homeapp si aggiorna", false, JSON.stringify(redir || {}));
    }

    const expire = await lighten("/expire");
    const expirePage = expire && expire.url ? await env.attachPage((u) => u === expire.url) : null;
    if (expirePage) {
      srv.expire();
      await env.evalIn(expirePage.sessionId, "forceRefresh()");
      await sleep(280);
      await env.evalIn(expirePage.sessionId, "forceRefresh()").catch(() => {});
      let orig = null;
      let still = true;
      for (let n = 0; n < 30; n++) {
        const tabs = await env.pop("chrome.tabs.query({}).then((ts) => ts.map((t) => ({ id: t.id, url: t.url })))");
        orig = (tabs || []).find((t) => (t.url || "").includes("/expire") && !(t.url || "").includes("light.html"));
        still = (tabs || []).some((t) => t.id === expire.id);
        if (orig && !still) break;
        await sleep(100);
      }
      check("accesso scaduto riapre l'originale", Boolean(orig) && !still, JSON.stringify(orig));
    } else {
      check("accesso scaduto riapre l'originale", false, JSON.stringify(expire || {}));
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
