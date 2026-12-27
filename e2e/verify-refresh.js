// Verifica l'aggiornamento delle copie leggere. Chrome headless, profilo temporaneo.
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const EXT = path.resolve(__dirname, "..", "extension");
const CHROME = "/opt/google/chrome/chrome";
const OVERALL_MS = 59000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

function startServer() {
  const hits = [];
  let inflight = 0;
  let maxInflight = 0;
  let news = "versione-uno";
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    hits.push({ url, method: req.method, t: Date.now() });
    const done = (code, type, body, extra) => {
      res.writeHead(code, { "content-type": type, ...(extra || {}) });
      res.end(body);
    };
    if (url === "/changing") {
      inflight += 1;
      maxInflight = Math.max(maxInflight, inflight);
      setTimeout(() => {
        inflight -= 1;
        done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Pagina viva ${news}</title>
<main><h1>Titolo ${news}</h1><p>${TEXT}</p><p id="n">${news}</p>
${Array.from({ length: 30 }, (_, i) => `<p>Riga di riempimento ${i} per poter scorrere la copia leggera.</p>`).join("")}
<p>fondo</p></main>`);
      }, 80);
      return;
    }
    if (url === "/same") {
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Uguale</title>
<main><h1>Uguale</h1><p>${TEXT}</p></main>`);
    }
    if (url === "/login") {
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Accedi</title>
<main><h1>Accedi</h1><p>Inserisci le credenziali.</p><form><input name="u"><input type="password" name="p"></form></main>`);
    }
    if (url === "/hn") {
      const rows = Array.from({ length: 30 }, (_, i) => {
        const n = i + 1;
        return `<tr class="athing"><td class="title"><span class="rank">${n}.</span></td>
<td class="votelinks"><a href="/vote?id=${n}">▲</a></td>
<td class="title"><span class="titleline"><a href="https://example.com/item${n}">Titolo notizia ${n} abbastanza lungo</a></span></td></tr>
<tr><td colspan="2"></td><td class="subtext"><span class="score">${n * 10} points</span> by <a href="/user?id=u${n}">user${n}</a> | <a href="/item?id=${n}">${n} comments</a></td></tr>`;
      }).join("");
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Hacker News</title>
<body><center>
<table id="hnmain" border="0" cellpadding="0" cellspacing="0" width="85%">
<tr><td><span class="pagetop"><b>Hacker News</b> new | comments | ask</span></td></tr>
<tr><td>
<table border="0" cellpadding="0" cellspacing="0">
${rows}
<tr><td colspan="3">More</td></tr>
</table>
</td></tr>
</table>
</center></body>`);
    }
    if (url === "/shop") {
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Negozio ${news}</title>
<main><h1>Negozio ${news}</h1><p>${TEXT}</p>
${Array.from({ length: 12 }, (_, i) => `<p>Riga catalogo ${i} con testo sufficiente per la copia leggera del negozio.</p>`).join("")}
<div hidden><form action="/login"><input name="u"><input type="password" name="p"></form></div>
<p>fondo negozio</p></main>`);
    }
    if (url === "/login-redir") {
      res.writeHead(302, { location: "/login" });
      res.end();
      return;
    }
    if (url === "/too429") {
      return done(429, "text/plain", "slow", { "Retry-After": "2" });
    }
    if (url === "/too500") {
      return done(500, "text/plain", "err");
    }
    if (url === "/tiny") {
      return done(200, "text/html; charset=utf-8", `<!doctype html><title>x</title><p>corto</p>`);
    }
    if (url === "/hostile") {
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Ostile</title>
<main><h1>Ostile</h1><p>${TEXT}</p>
<script src="/trap.js"></script>
<img src="/trap.png" onerror="fetch('/trap-onerror')">
<iframe src="/trap-frame"></iframe>
<a href="javascript:fetch('/trap-js')">link</a>
<p>fine ostile con testo sufficiente per la copia leggera della pagina.</p>
</main>`);
    }
    if (url === "/spa") {
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>App JS</title>
<div id="root"></div>
<script>
  document.getElementById("root").innerHTML = "<main><h1>App JS</h1><p>${TEXT}</p><p>contenuto creato dal programma</p></main>";
</script>`);
    }
    if (url.startsWith("/trap")) {
      return done(200, "text/plain", "trap");
    }
    done(404, "text/plain", "no");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      server,
      hits,
      getMax: () => maxInflight,
      resetMax: () => { maxInflight = inflight; },
      setNews: (v) => { news = v; },
    }));
  });
}

function findChrome() {
  if (fs.existsSync(CHROME)) return CHROME;
  for (const c of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

(async () => {
  const started = Date.now();
  let failed = 0;
  let chromeProc = null;
  let profileDir = null;
  let server = null;

  const check = (name, cond, detail) => {
    const ok = Boolean(cond);
    if (!ok) failed += 1;
    console.log((ok ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };

  const killOwnChrome = () => {
    if (!chromeProc || !chromeProc.pid) return;
    const pid = chromeProc.pid;
    try { process.kill(-pid, "SIGTERM"); } catch {}
    try { process.kill(-pid, "SIGKILL"); } catch {}
    try { chromeProc.kill("SIGKILL"); } catch {}
  };

  const cleanup = () => {
    killOwnChrome();
    if (server) {
      try { server.close(); } catch {}
    }
    if (profileDir) {
      for (let i = 0; i < 8; i++) {
        try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
        if (!fs.existsSync(profileDir)) break;
      }
    }
  };

  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    cleanup();
    process.exit(1);
  }, OVERALL_MS);

  try {
    const chromePath = findChrome();
    if (!chromePath) {
      console.log("FAIL chrome non trovato");
      process.exitCode = 1;
      return;
    }

    const srv = await startServer();
    server = srv.server;
    const port = server.address().port;
    const base = "http://127.0.0.1:" + port;
    profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "ramsaver-refresh-"));

    chromeProc = spawn(
      chromePath,
      [
        "--headless=new",
        "--window-size=1200,800",
        "--no-first-run",
        "--user-data-dir=" + profileDir,
        "--remote-debugging-pipe",
        "--enable-unsafe-extension-debugging",
        "--enable-precise-memory-info",
        "--js-flags=--expose-gc",
        "about:blank",
      ],
      { detached: true, stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }
    );

    let chromeDead = null;
    chromeProc.on("error", (err) => { chromeDead = err; });
    chromeProc.on("exit", (code, signal) => {
      chromeDead = chromeDead || new Error("chrome exited " + code + " " + signal);
    });

    let nextId = 0;
    let buf = "";
    const pending = new Map();
    chromeProc.stdio[4].on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\0")) >= 0) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let msg;
        try { msg = JSON.parse(raw); } catch { continue; }
        if (msg.id && pending.has(msg.id)) {
          const { ok, fail } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) fail(new Error(msg.error.message || JSON.stringify(msg.error)));
          else ok(msg.result ?? msg);
        }
      }
    });

    const cdp = (method, params = {}, sessionId) =>
      new Promise((ok, fail) => {
        if (chromeDead) {
          fail(chromeDead);
          return;
        }
        const id = ++nextId;
        pending.set(id, { ok, fail });
        chromeProc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
      });

    await sleep(400);
    if (chromeDead) throw chromeDead;
    const loaded = await cdp("Extensions.loadUnpacked", { path: EXT });
    const extId = loaded.id;
    check("estensione caricata", Boolean(extId), extId || "id mancante");
    await sleep(700);

    const popupUrl = "chrome-extension://" + extId + "/popup.html";
    const { targetId: popTarget } = await cdp("Target.createTarget", { url: popupUrl });
    const { sessionId: popSession } = await cdp("Target.attachToTarget", { targetId: popTarget, flatten: true });
    const evalIn = async (sessionId, expression) => {
      const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) {
        const text = r.exceptionDetails.exception?.description || r.exceptionDetails.text || "eval error";
        throw new Error(text.split("\n")[0]);
      }
      return r.result.value;
    };
    const pop = (expression) => evalIn(popSession, expression);
    await new Promise((r) => setTimeout(r, 300));
    await pop("chrome.storage.local.set({ onlySites: [] })"); // siti finti: valgono tutti
    await sleep(400);
    await pop("chrome.storage.local.set({ auto: false, refreshMinutes: 5 })");
    await pop("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
    const swLogin = ((await cdp("Target.getTargets")).targetInfos || []).find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(extId));
    if (swLogin) {
      const { sessionId } = await cdp("Target.attachToTarget", { targetId: swLogin.targetId, flatten: true });
      await evalIn(sessionId, "typeof setLoginConfirmMs === 'function' && setLoginConfirmMs(60000)");
    }

    const attachPage = async (pred) => {
      for (let i = 0; i < 40; i++) {
        const infos = (await cdp("Target.getTargets")).targetInfos || [];
        const t = infos.find((x) => x.type === "page" && pred(x.url || ""));
        if (t) {
          const { sessionId } = await cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
          return { sessionId, url: t.url };
        }
        await sleep(100);
      }
      return null;
    };

    const lightenPath = async (pathName) => {
      return pop(`(async () => {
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
    };

    const changing = await lightenPath("/changing");
    check("copia changing", changing && changing.ok, JSON.stringify(changing || {}));
    const changingPage = changing && changing.url ? await attachPage((u) => u === changing.url) : null;
    check("pagina changing aperta", Boolean(changingPage), changing && changing.url);

    if (changingPage) {
      await pop("chrome.tabs.update(" + changing.id + ", { active: true })");
      await evalIn(changingPage.sessionId, "forceRefresh()");
      // Conta che il testo letto resti fermo sullo schermo, anche se sopra compare il riquadro delle novità.
      const placed = await evalIn(changingPage.sessionId, "window.scrollTo(0, 420); [window.scrollY, Math.round(Array.from(document.querySelectorAll('#content p')).pop().getBoundingClientRect().top)]");
      await evalIn(changingPage.sessionId, `(() => {
        const p = document.querySelector("#content p");
        if (!p) return false;
        const range = document.createRange();
        range.selectNodeContents(p);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      })()`);
      srv.setNews("versione-due");
      await evalIn(changingPage.sessionId, "forceRefresh()");
      await evalIn(changingPage.sessionId, "forceRefresh()"); // la seconda lettura conferma la novità
      const after = await evalIn(changingPage.sessionId, `({
        text: document.body.textContent || "",
        bar: (document.getElementById("bar-freed") || {}).textContent || "",
        title: document.title || "",
        scrollY: window.scrollY || document.documentElement.scrollTop || 0,
        at: Math.round(Array.from(document.querySelectorAll('#content p')).pop().getBoundingClientRect().top),
        fresh: document.querySelectorAll(".fresh").length,
        sel: String(window.getSelection() || "")
      })`);
      check("testo changing aggiornato", /versione-due/.test(after.text || ""), JSON.stringify(after));
      check("barra aggiornata", /^Aggiornata alle \d{2}:\d{2}$/.test(after.bar || ""), after.bar);
      check("titolo aggiornato", /versione-due/.test(after.title || ""), after.title);
      check("scorrimento tenuto", placed[0] >= 200 && Math.abs(after.at - placed[1]) <= 2, JSON.stringify([placed, after.scrollY, after.at]));
      console.log("scorrimento e posizione prima/dopo", placed.join("/"), after.scrollY + "/" + after.at);
      check("evidenza sul testo nuovo", (after.fresh || 0) >= 1, String(after.fresh));
    }

    const same = await lightenPath("/same");
    const samePage = same && same.url ? await attachPage((u) => u === same.url) : null;
    if (samePage) {
      await evalIn(samePage.sessionId, "forceRefresh()");
      await sleep(150);
      await evalIn(samePage.sessionId, "forceRefresh()");
      const sameDom = await evalIn(samePage.sessionId, `({
        fresh: document.querySelectorAll(".fresh").length,
        bar: (document.getElementById("bar-freed") || {}).textContent || "",
        text: document.body.textContent || ""
      })`);
      check("pagina invariata senza evidenziare", sameDom.fresh === 0 && /Uguale/.test(sameDom.text || ""), JSON.stringify(sameDom));
    } else {
      check("pagina invariata senza evidenziare", false, "copia assente");
    }

    const login = await lightenPath("/changing?login=1");
    const loginPage = login && login.url ? await attachPage((u) => u === login.url) : null;
    if (loginPage) {
      await pop(`chrome.tabs.update(${login.id}, { url: ${JSON.stringify("chrome-extension://" + extId + "/light.html")} }).catch(() => null)`);
    }
    const loginLight = await lightenPath("/same?forlogin=1");
    // Usa una copia il cui URL originale punta al redirect di login.
    const loginTab = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/same")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const light = await chrome.tabs.get(one.id);
      const token = ((light.url || "").split("#")[1] || "").split("&")[0];
      const key = "page:" + token;
      const got = await chrome.storage.session.get(key);
      const entry = got[key];
      entry.url = ${JSON.stringify(base + "/login-redir")};
      await chrome.storage.session.set({ [key]: entry });
      return { ok: true, id: light.id, url: light.url, key };
    })()`);
    const loginView = loginTab && loginTab.url ? await attachPage((u) => u === loginTab.url) : null;
    if (loginView) {
      await evalIn(loginView.sessionId, "location.reload()");
      await sleep(400);
      const again = await attachPage((u) => (u || "").includes("light.html") && (u || "").includes(encodeURIComponent(base + "/same")));
      const sess = again || loginView;
      await evalIn(sess.sessionId, `setRefreshUrl(${JSON.stringify(base + "/login-redir")})`);
      await evalIn(sess.sessionId, "forceRefresh()");
      const loginDom = await evalIn(sess.sessionId, `({
        bar: (document.getElementById("bar-freed") || {}).textContent || "",
        text: document.body.textContent || ""
      })`);
      check("login non sostituisce la copia al primo colpo", /accesso|Controllo/.test(loginDom.bar || "") && /Uguale/.test(loginDom.text || ""), JSON.stringify(loginDom));
    } else {
      check("login non sostituisce la copia", false, JSON.stringify(loginTab || {}));
    }

    const failCase = async (pathName, label) => {
      const one = await lightenPath("/same?" + pathName);
      const view = one && one.url ? await attachPage((u) => u === one.url) : null;
      if (!view) {
        check(label, false, "copia assente");
        return;
      }
      await evalIn(view.sessionId, "forceRefresh()");
      await evalIn(view.sessionId, `setRefreshUrl(${JSON.stringify(base + "/" + pathName)})`);
      await evalIn(view.sessionId, "forceRefresh()");
      const bar = await evalIn(view.sessionId, "(document.getElementById('bar-freed')||{}).textContent || ''");
      const text = await evalIn(view.sessionId, "document.body.textContent || ''");
      check(label, /non riuscito/.test(bar) && /Uguale/.test(text), JSON.stringify({ bar, text: text.slice(0, 80) }));
    };
    await pop("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
    const swInfosEarly = (await cdp("Target.getTargets")).targetInfos || [];
    const swEarly = swInfosEarly.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(extId));
    if (swEarly) {
      const { sessionId } = await cdp("Target.attachToTarget", { targetId: swEarly.targetId, flatten: true });
      await evalIn(sessionId, "setAppTiming({ gapMs: 0, stableMs: 200, maxMs: 4000 })");
    }
    await failCase("too429", "429 tiene la copia");
    await failCase("too500", "500 tiene la copia");
    await (async () => {
      const one = await lightenPath("/same?tiny=1");
      const view = one && one.url ? await attachPage((u) => u === one.url) : null;
      if (!view) {
        check("pagina corta non rifiuta il testo", false, "copia assente");
        return;
      }
      await evalIn(view.sessionId, `setRefreshUrl(${JSON.stringify(base + "/tiny")})`);
      for (let i = 0; i < 3; i++) { // due letture corte tengono il testo, la terza vale
        await evalIn(view.sessionId, "forceRefresh()");
        await sleep(600);
      }
      const bar = await evalIn(view.sessionId, "(document.getElementById('bar-freed')||{}).textContent || ''");
      const text = await evalIn(view.sessionId, "document.body.textContent || ''");
      check("pagina corta non rifiuta il testo", /corto/.test(text || "") && /Aggiornata alle/.test(bar || ""), JSON.stringify({ bar, text: text.slice(0, 80) }));
    })();

    const hostile = await lightenPath("/hostile");
    const hostilePage = hostile && hostile.url ? await attachPage((u) => u === hostile.url) : null;
    const hitsBefore = srv.hits.length;
    if (hostilePage) {
      await evalIn(hostilePage.sessionId, "forceRefresh()");
      await sleep(250);
      const hostileDom = await evalIn(hostilePage.sessionId, `({
        text: document.body.textContent || "",
        scripts: document.querySelectorAll("script[src*='trap']").length,
        frames: document.querySelectorAll("iframe").length,
        js: document.querySelectorAll("a[href^='javascript']").length
      })`);
      const trapHits = srv.hits.slice(hitsBefore).filter((h) => /trap/.test(h.url));
      check(
        "HTML ostile non esegue e non chiede trappole",
        /Ostile/.test(hostileDom.text || "") && hostileDom.scripts === 0 && hostileDom.frames === 0 && hostileDom.js === 0 && trapHits.length === 0,
        JSON.stringify({ hostileDom, trapHits })
      );
    } else {
      check("HTML ostile non esegue e non chiede trappole", false, "copia assente");
    }

    const hn = await lightenPath("/hn");
    const hnPage = hn && hn.url ? await attachPage((u) => u === hn.url) : null;
    if (hnPage) {
      const hnDom = await evalIn(hnPage.sessionId, `(() => {
        const links = Array.from(document.querySelectorAll("#content a")).map((a) => (a.textContent || "").trim());
        const titles = [];
        for (let i = 1; i <= 30; i++) titles.push("Titolo notizia " + i + " abbastanza lungo");
        const idx = titles.map((t) => links.indexOf(t));
        const ordered = idx.every((n, i) => n >= 0 && (i === 0 || n > idx[i - 1]));
        return { ordered, found: idx.filter((n) => n >= 0).length, links: links.slice(0, 8) };
      })()`);
      check("HN 30 titoli in ordine come link", hnDom && hnDom.found === 30 && hnDom.ordered, JSON.stringify(hnDom));
    } else {
      check("HN 30 titoli in ordine come link", false, JSON.stringify(hn || {}));
    }

    const shop = await lightenPath("/shop");
    const shopPage = shop && shop.url ? await attachPage((u) => u === shop.url) : null;
    if (shopPage) {
      srv.setNews("negozio-due");
      await evalIn(shopPage.sessionId, "forceRefresh()");
      const shopDom = await evalIn(shopPage.sessionId, `({
        bar: (document.getElementById("bar-freed") || {}).textContent || "",
        text: document.body.textContent || ""
      })`);
      check("articolo con login nascosto si aggiorna", /Aggiornata alle/.test(shopDom.bar || "") && /negozio-due/.test(shopDom.text || ""), JSON.stringify(shopDom));
    } else {
      check("articolo con login nascosto si aggiorna", false, JSON.stringify(shop || {}));
    }

    const realLogin = await lightenPath("/same?forlogin=2");
    const realLoginView = realLogin && realLogin.url ? await attachPage((u) => u === realLogin.url) : null;
    if (realLoginView) {
      await evalIn(realLoginView.sessionId, `setRefreshUrl(${JSON.stringify(base + "/login")})`);
      await evalIn(realLoginView.sessionId, "forceRefresh()");
      const realLoginDom = await evalIn(realLoginView.sessionId, `({
        bar: (document.getElementById("bar-freed") || {}).textContent || "",
        text: document.body.textContent || ""
      })`);
      check("pagina di login vera rifiutata al primo colpo", /accesso|Controllo/.test(realLoginDom.bar || "") && /Uguale/.test(realLoginDom.text || ""), JSON.stringify(realLoginDom));
    } else {
      check("pagina di login vera rifiutata", false, JSON.stringify(realLogin || {}));
    }

    const swInfosApp = (await cdp("Target.getTargets")).targetInfos || [];
    const swApp = swInfosApp.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(extId));
    if (swApp) {
      const { sessionId } = await cdp("Target.attachToTarget", { targetId: swApp.targetId, flatten: true });
      await evalIn(sessionId, "setAppTiming({ gapMs: 0, stableMs: 200, maxMs: 4000 })");
    }
    const spaOff = await lightenPath("/spa");
    const spaOffPage = spaOff && spaOff.url ? await attachPage((u) => u === spaOff.url) : null;
    if (spaOffPage) {
      await evalIn(spaOffPage.sessionId, "forceRefresh()");
      await sleep(800);
      const spaBar = await evalIn(spaOffPage.sessionId, `({
        bar: (document.getElementById("bar-freed")||{}).textContent || "",
        engine: Boolean(document.getElementById("engine") && !document.getElementById("engine").hidden),
        text: document.body.textContent || ""
      })`);
      check("app JS si aggiorna da sola", /contenuto creato/.test(spaBar.text || ""), JSON.stringify(spaBar));
    } else {
      check("app JS senza motore non aggiornabile", false, "copia assente");
    }

    const spaOn = await lightenPath("/spa?on=1");
    const spaOnPage = spaOn && spaOn.url ? await attachPage((u) => u === spaOn.url) : null;
    if (spaOnPage) {
      await evalIn(spaOnPage.sessionId, "forceRefresh()");
      await evalIn(spaOnPage.sessionId, "forceAppRefresh()");
      await sleep(800);
      const spaOnDom = await evalIn(spaOnPage.sessionId, `({
        bar: (document.getElementById("bar-freed")||{}).textContent || "",
        text: document.body.textContent || ""
      })`);
      const tabs = await pop("chrome.tabs.query({}).then(ts => ts.map(t => t.url))");
      const leftover = (tabs || []).filter((u) => (u || "").includes("/spa") && !(u || "").includes("light.html"));
      check("app JS aggiorna e non lascia la pagina pesante", /contenuto creato/.test(spaOnDom.text || "") && leftover.length === 0, JSON.stringify({ spaOnDom, leftover }));
    } else {
      check("app JS aggiorna e non lascia la pagina pesante", false, "copia assente");
    }

    const orphan = await pop(`(async () => {
      const tab = await chrome.tabs.create({ url: ${JSON.stringify("chrome-extension://" + extId + "/idle.html")}, active: false });
      return { id: tab.id };
    })()`);
    await pop("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
    const swInfos = (await cdp("Target.getTargets")).targetInfos || [];
    const sw = swInfos.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(extId));
    if (sw) {
      const { sessionId } = await cdp("Target.attachToTarget", { targetId: sw.targetId, flatten: true });
      await evalIn(sessionId, "closeOrphanEngineTabs()");
    }
    await sleep(200);
    const orphanGone = await pop("chrome.tabs.get(" + orphan.id + ").then(() => false).catch(() => true)");
    check("scheda orfana chiusa", orphanGone === true, JSON.stringify(orphan));

    if (changingPage) {
      const blankId = await pop(`chrome.tabs.query({}).then((tabs) => {
        const blank = tabs.find((t) => t.url === "about:blank");
        return blank ? blank.id : null;
      })`);
      if (blankId) await pop(`chrome.tabs.update(${blankId}, { active: true })`);
      await sleep(150);
      srv.setNews("versione-tre");
      await evalIn(changingPage.sessionId, "forceRefresh()");
      await evalIn(changingPage.sessionId, "forceRefresh()");
      await sleep(250);
      const newsIcon = await evalIn(changingPage.sessionId, `(document.querySelector('link[rel="icon"]')||{}).href || ""`);
      await pop(`chrome.tabs.update(${changing.id}, { active: true })`);
      await sleep(300);
      if (blankId) await pop(`chrome.tabs.update(${blankId}, { active: true })`);
      await sleep(400);
      const seenIcon = await evalIn(changingPage.sessionId, `(document.querySelector('link[rel="icon"]')||{}).href || ""`);
      const newsAfter = await evalIn(changingPage.sessionId, "readNewsState()");
      check("segno novita cambia e poi torna", Boolean(newsIcon && seenIcon && newsIcon !== seenIcon && newsAfter && !newsAfter.newsPending), JSON.stringify({ same: newsIcon === seenIcon, newsAfter }));
    } else {
      check("segno novita cambia e poi torna", false, "copia assente");
    }

    const a = await lightenPath("/changing?a=1");
    const b = await lightenPath("/changing?b=1");
    const pa = a && a.url ? await attachPage((u) => u === a.url) : null;
    const pb = b && b.url ? await attachPage((u) => u === b.url) : null;
    srv.resetMax();
    if (pa && pb) {
      await Promise.all([
        evalIn(pa.sessionId, "forceRefresh()"),
        evalIn(pb.sessionId, "forceRefresh()"),
      ]);
      check("un aggiornamento alla volta", srv.getMax() <= 1, String(srv.getMax()));
    } else {
      check("un aggiornamento alla volta", false, "copie assenti");
    }

    if (samePage) {
      const mem = await evalIn(samePage.sessionId, `(async () => {
        if (globalThis.gc) gc();
        const before = performance.memory ? performance.memory.usedJSHeapSize : 0;
        for (let i = 0; i < 200; i++) await forceRefresh();
        if (globalThis.gc) gc();
        const after = performance.memory ? performance.memory.usedJSHeapSize : 0;
        return { before, after, delta: after - before };
      })()`);
      check("200 aggiornamenti senza crescita oltre 10 MB", mem && mem.delta < 10 * 1024 * 1024, JSON.stringify(mem));
    } else {
      check("200 aggiornamenti senza crescita oltre 10 MB", false, "copia assente");
    }

    check("tempo sotto un minuto", Date.now() - started < 60000, String(Date.now() - started) + " ms");
    try { await cdp("Browser.close"); } catch {}
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + (err && err.message ? err.message : String(err)));
  } finally {
    clearTimeout(killer);
    cleanup();
  }

  if (failed) {
    console.log("FAILED " + failed);
    process.exitCode = 1;
  } else {
    console.log("ALL PASS");
  }
})();
