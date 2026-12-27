// Verifica i difetti della revisione. Chrome headless, profilo temporaneo, solo pagine locali.
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const EXT = path.resolve(__dirname, "..", "extension");
const RELOAD_HELPER = path.resolve(__dirname, "reload-helper");
const CHROME = "/opt/google/chrome/chrome";
const OVERALL_MS = 59000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const FAT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(18);

function startServer() {
  const hits = [];
  let news = "versione-uno";
  let cachedBody = "versione-cache-uno";
  let spaNews = "motore-uno";
  let shrinkMode = "full";
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    hits.push({ url, t: Date.now() });
    const done = (code, type, body, extra) => {
      res.writeHead(code, { "content-type": type, ...(extra || {}) });
      res.end(body);
    };
    if (url === "/article") {
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Articolo revisione</title>
<main><h1>Titolo revisione</h1><p>${TEXT}</p></main>`);
    }
    if (url === "/live") {
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Pagina viva</title>
<main><h1>Carosello</h1><p id="t">${TEXT}</p></main>
<script>
  let n = 0;
  setInterval(() => {
    n += 1;
    document.getElementById("t").textContent = ${JSON.stringify(TEXT)} + " pezzo " + n + " " + "x".repeat(n);
    document.body.appendChild(document.createElement("div"));
  }, 200);
</script>`);
    }
    if (url === "/slow") {
      setTimeout(() => {
        done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Lento</title>
<main><h1>Pagina lenta</h1><p>${TEXT}</p></main>`);
      }, 2200);
      return;
    }
    if (url === "/cached") {
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Cache ${cachedBody}</title>
<main><h1>Cache</h1><p>${TEXT}</p><p id="c">${cachedBody}</p></main>`, {
        "cache-control": "public, max-age=86400",
        etag: '"' + cachedBody + '"',
      });
    }
    if (url === "/news") {
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>News ${news}</title>
<main><h1>News</h1><p>${TEXT}</p><p id="n">${news}</p></main>`);
    }
    if (url === "/spa") {
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>App JS ${spaNews}</title>
<div id="root"></div>
<script>
  document.getElementById("root").textContent = "";
  const main = document.createElement("main");
  const h = document.createElement("h1");
  h.textContent = "App JS";
  const p = document.createElement("p");
  p.textContent = ${JSON.stringify(TEXT)} + " " + ${JSON.stringify(spaNews)};
  const q = document.createElement("p");
  q.textContent = "contenuto creato dal programma " + ${JSON.stringify(spaNews)};
  main.append(h, p, q);
  document.getElementById("root").append(main);
</script>`);
    }
    if (url === "/fat") {
      const body = shrinkMode === "full"
        ? FAT
        : ("Testo ridotto dopo il primo aggiornamento. ".repeat(8));
      return done(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Grasso</title>
<main><h1>Titolo grasso</h1><p>${body}</p></main>`);
    }
    done(404, "text/plain", "no");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      server,
      hits,
      setNews: (v) => { news = v; },
      setCached: (v) => { cachedBody = v; },
      setSpa: (v) => { spaNews = v; },
      setShrink: (v) => { shrinkMode = v; },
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
    profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "ramsaver-review-"));

    chromeProc = spawn(
      chromePath,
      [
        "--headless=new",
        "--window-size=1200,800",
        "--no-first-run",
        "--user-data-dir=" + profileDir,
        "--remote-debugging-pipe",
        "--enable-unsafe-extension-debugging",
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
    await require("./harness").leaveOthersOn(cdp, extId);
    const helperLoaded = await cdp("Extensions.loadUnpacked", { path: RELOAD_HELPER });
    const helperId = helperLoaded.id;
    check("helper ricarica caricato", Boolean(helperId), helperId || "id mancante");
    await sleep(1800);

    const popupUrl = "chrome-extension://" + extId + "/popup.html";
    const { targetId: popTarget } = await cdp("Target.createTarget", { url: popupUrl });
    let popSession = (await cdp("Target.attachToTarget", { targetId: popTarget, flatten: true })).sessionId;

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
    for (let i = 0; i < 20; i++) {
      const ready = await pop("Boolean(globalThis.chrome && chrome.runtime && chrome.runtime.sendMessage)").catch(() => false);
      if (ready) break;
      await sleep(100);
    }
    await pop("chrome.storage.local.set({ auto: false, refreshMinutes: 5, minutes: 5 })");

    const swEval = async (expression) => {
      await pop("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
      let target = null;
      for (let i = 0; i < 40; i++) {
        const infos = (await cdp("Target.getTargets")).targetInfos || [];
        target = infos.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(extId));
        if (target) break;
        await sleep(100);
      }
      if (!target) throw new Error("service worker non trovato");
      const { sessionId } = await cdp("Target.attachToTarget", { targetId: target.targetId, flatten: true });
      return evalIn(sessionId, expression);
    };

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

    const lightenPath = async (pathName, extraQuery) => {
      const q = extraQuery || "";
      return pop(`(async () => {
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + ${JSON.stringify(pathName)} + ${JSON.stringify(q)}, active: false });
        for (let i = 0; i < 50; i++) {
          const t = await chrome.tabs.get(tab.id).catch(() => null);
          if (t && t.status === "complete") break;
          await pause(100);
        }
        await pause(250);
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        const one = (res && res.results && res.results[0]) || {};
        if (!one.ok) return one;
        const light = await chrome.tabs.get(one.id);
        return { ok: true, id: light.id, url: light.url };
      })()`);
    };

    const stopWorker = async () => {
      try {
        await cdp("ServiceWorker.enable");
      } catch {}
      try {
        await cdp("ServiceWorker.stopAllWorkers");
      } catch {}
      const infos = (await cdp("Target.getTargets")).targetInfos || [];
      const sw = infos.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(extId));
      if (sw) {
        try { await cdp("Target.closeTarget", { targetId: sw.targetId }); } catch {}
      }
      await sleep(250);
    };

    // --- 1. worker fermo, chiusura copia ---
    const keepA = await lightenPath("/article", "?w=a");
    const keepB = await lightenPath("/article", "?w=b");
    check("due copie per il riavvio del worker", keepA && keepA.ok && keepB && keepB.ok, JSON.stringify({ keepA, keepB }));
    await stopWorker();
    const closed = await pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const a = tabs.find((t) => (t.url || "").includes("light.html") && decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("w=a"));
      const b = tabs.find((t) => (t.url || "").includes("light.html") && decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("w=b"));
      if (!a) return { missing: true, b: Boolean(b) };
      await chrome.tabs.remove(a.id);
      return { removed: a.id, b: b ? b.id : null };
    })()`);
    await sleep(2200);
    const afterClose = await pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const lights = tabs.filter((t) => (t.url || "").includes("light.html"));
      const urls = lights.map((t) => decodeURIComponent((t.url || "").split("&u=")[1] || ""));
      return {
        a: urls.some((u) => u.includes("w=a")),
        b: urls.some((u) => u.includes("w=b")),
        count: lights.length,
      };
    })()`);
    check(
      "copia chiusa resta chiusa dopo il risveglio del worker",
      closed && !closed.missing && afterClose.a === false && afterClose.b === true,
      JSON.stringify({ closed, afterClose })
    );

    // --- 4. cache no-cache ---
    const cached = await lightenPath("/cached");
    const cachedPage = cached && cached.url ? await attachPage((u) => u === cached.url) : null;
    if (cachedPage) {
      await evalIn(cachedPage.sessionId, "forceRefresh()");
      const first = await evalIn(cachedPage.sessionId, "document.body.textContent || ''");
      srv.setCached("versione-cache-due");
      await evalIn(cachedPage.sessionId, "forceRefresh()");
      const second = await evalIn(cachedPage.sessionId, `({
        text: document.body.textContent || "",
        bar: (document.getElementById("bar-freed") || {}).textContent || ""
      })`);
      check(
        "pagina con max-age lungo si aggiorna",
        /versione-cache-uno/.test(first || "") && /versione-cache-due/.test(second.text || ""),
        JSON.stringify({ first: String(first).slice(-40), second })
      );
    } else {
      check("pagina con max-age lungo si aggiorna", false, "copia assente");
    }

    // --- 8. restringimento dopo il primo aggiornamento ---
    const fat = await lightenPath("/fat");
    const fatPage = fat && fat.url ? await attachPage((u) => u === fat.url) : null;
    if (fatPage) {
      await evalIn(fatPage.sessionId, "forceRefresh()");
      const beforeShrink = await evalIn(fatPage.sessionId, "document.body.textContent || ''");
      srv.setShrink("short");
      await evalIn(fatPage.sessionId, "forceRefresh()");
      const afterShrink = await evalIn(fatPage.sessionId, `({
        text: document.body.textContent || "",
        bar: (document.getElementById("bar-freed") || {}).textContent || ""
      })`);
      check(
        "testo sotto il 30 percento tiene la copia",
        /Titolo grasso/.test(beforeShrink || "") &&
          /Titolo grasso/.test(afterShrink.text || "") &&
          !/Testo ridotto dopo il primo aggiornamento/.test(afterShrink.text || "") &&
          /Ultimo aggiornamento non riuscito/.test(afterShrink.bar || ""),
        JSON.stringify({ bar: afterShrink.bar, kept: /Titolo grasso/.test(afterShrink.text || "") })
      );
    } else {
      check("testo sotto il 30 percento tiene la copia", false, "copia assente");
    }

    // --- 2. scheduleRefresh non rimanda ---
    const news = await lightenPath("/news");
    const newsPage = news && news.url ? await attachPage((u) => u === news.url) : null;
    if (newsPage) {
      const timingOk = await evalIn(
        newsPage.sessionId,
        "typeof setRefreshTiming === 'function'"
      );
      if (timingOk) {
        await evalIn(newsPage.sessionId, "setRefreshTiming({ idleMs: 700, activeMs: 700, engineMs: 700, jitterMs: 0, engineGapMs: 400 })");
      }
      srv.setNews("versione-due");
      await pop(`(async () => {
        const all = await chrome.storage.session.get(null);
        const now = Date.now() - 360000;
        const patch = {};
        for (const [k, v] of Object.entries(all || {})) {
          if (!k.startsWith("page:") || !v || typeof v !== "object") continue;
          patch[k] = { ...v, refreshedAt: now };
        }
        if (Object.keys(patch).length) await chrome.storage.session.set(patch);
      })()`);
      const pokeStart = Date.now();
      const alarmKick = swEval("kickRefreshAlarm()").catch(() => null);
      while (Date.now() - pokeStart < 1400) {
        await evalIn(newsPage.sessionId, "document.dispatchEvent(new Event('visibilitychange'))");
        await sleep(120);
      }
      await alarmKick;
      let newsDom = null;
      for (let n = 0; n < 20; n++) {
        newsDom = await evalIn(newsPage.sessionId, `({
          text: document.body.textContent || "",
          bar: (document.getElementById("bar-freed") || {}).textContent || "",
          timing: typeof setRefreshTiming === "function"
        })`);
        if (/versione-due/.test(newsDom.text || "")) break;
        await sleep(100);
      }
      check(
        "aggiornamento non rimandato dai cambi di scheda",
        newsDom.timing && /versione-due/.test(newsDom.text || ""),
        JSON.stringify(newsDom)
      );
    } else {
      check("aggiornamento non rimandato dai cambi di scheda", false, "copia assente");
    }

    // --- 3. app aggiornata dalla scheda di lavoro e spegnibile ---
    const spa = await lightenPath("/spa");
    const spaPage = spa && spa.url ? await attachPage((u) => u === spa.url) : null;
    if (spaPage) {
      await evalIn(spaPage.sessionId, "typeof setRefreshTiming === 'function' && setRefreshTiming({ idleMs: 600, activeMs: 600, jitterMs: 0 })");
      await swEval("typeof setAppTiming === 'function' && setAppTiming({ gapMs: 200, stableMs: 200, maxMs: 4000 })").catch(() => null);
      await evalIn(spaPage.sessionId, "forceRefresh()");
      await sleep(1500);
      const spaBar = await evalIn(spaPage.sessionId, `({
        bar: (document.getElementById("bar-freed")||{}).textContent || "",
        appHidden: Boolean(document.getElementById("app-off") && document.getElementById("app-off").hidden),
        appText: (document.getElementById("app-off")||{}).textContent || "",
        text: document.body.textContent || ""
      })`);
      check("app JS mostra il pulsante per fermarla", spaBar.appHidden === false && /Non aggiornare questa app/.test(spaBar.appText || ""), JSON.stringify(spaBar));
      const spaOn = await evalIn(spaPage.sessionId, `({
        text: document.body.textContent || "",
        bar: (document.getElementById("bar-freed")||{}).textContent || ""
      })`);
      check(
        "l'app si aggiorna da sola",
        /motore-uno/.test(spaOn.text || ""),
        JSON.stringify({ spaOn })
      );
      srv.setSpa("motore-due");
      await evalIn(spaPage.sessionId, "forceAppRefresh()");
      await sleep(2000);
      const spaAgain = await evalIn(spaPage.sessionId, "document.body.textContent || ''");
      check("aggiornamento app ripetuto", /motore-due/.test(spaAgain || ""), String(spaAgain).slice(-80));
      await evalIn(spaPage.sessionId, "document.getElementById('app-off') && document.getElementById('app-off').click()");
      let appOff = {};
      for (let n = 0; n < 20; n++) {
        appOff = await pop("chrome.storage.local.get('noAppSites')");
        if (Array.isArray(appOff.noAppSites) && appOff.noAppSites.includes("127.0.0.1")) break;
        await sleep(100);
      }
      srv.setSpa("motore-tre");
      await evalIn(spaPage.sessionId, "forceAppRefresh()");
      await sleep(1500);
      const spaOff = await evalIn(spaPage.sessionId, "document.body.textContent || ''");
      check(
        "stesso pulsante ferma l'app",
        Array.isArray(appOff.noAppSites) && appOff.noAppSites.includes("127.0.0.1") &&
          /motore-due/.test(spaOff || "") && !/motore-tre/.test(spaOff || ""),
        JSON.stringify({ appOff, tail: String(spaOff).slice(-80) })
      );
    } else {
      check("app JS mostra il pulsante per fermarla", false, "copia assente");
      check("l'app si aggiorna da sola", false, "copia assente");
      check("aggiornamento app ripetuto", false, "copia assente");
      check("stesso pulsante ferma l'app", false, "copia assente");
    }

    // --- 5. pagina che cambia: niente rifiuto, accetta al terzo ---
    await pop("chrome.storage.local.set({ auto: true, minutes: 5, excludedSites: ['localhost'] })"); // il custode davanti è un sito escluso
    const livePrep = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const keeper = await chrome.tabs.create({ url: ${JSON.stringify(base.replace("127.0.0.1", "localhost") + "/article?keep=1")}, active: true });
      const live = await chrome.tabs.create({ url: ${JSON.stringify(base + "/live")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(live.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await pause(500);
      return { keeperId: keeper.id, liveId: live.id };
    })()`);
    const fakeNow = Date.now() + 10 * 60 * 1000;
    await swEval("autoTick(" + fakeNow + ")");
    const live1 = await pop(`(async () => {
      const t = await chrome.tabs.get(${livePrep.liveId}).catch(() => null);
      const refuse = await chrome.storage.session.get("refuse:" + ${livePrep.liveId});
      const changing = await chrome.storage.session.get(null);
      return {
        still: Boolean(t && (t.url || "").includes("/live")),
        refused: Boolean(refuse["refuse:" + ${livePrep.liveId}]),
        changingKeys: Object.keys(changing).filter((k) => /chang/i.test(k)),
      };
    })()`);
    check("primo giro pagina viva saltata senza rifiuto", live1.still && live1.refused === false, JSON.stringify(live1));
    await swEval("autoTick(" + (fakeNow + 60000) + ")");
    const live2 = await pop(`(async () => {
      const t = await chrome.tabs.get(${livePrep.liveId}).catch(() => null);
      const refuse = await chrome.storage.session.get("refuse:" + ${livePrep.liveId});
      return { still: Boolean(t && (t.url || "").includes("/live")), refused: Boolean(refuse["refuse:" + ${livePrep.liveId}]) };
    })()`);
    check("secondo giro pagina viva ancora intera", live2.still && live2.refused === false, JSON.stringify(live2));
    await swEval("autoTick(" + (fakeNow + 120000) + ")");
    const live3 = await pop(`(async () => {
      const orig = await chrome.tabs.get(${livePrep.liveId}).catch(() => null);
      const tabs = await chrome.tabs.query({});
      const light = tabs.find((t) => (t.url || "").includes("light.html") && decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("/live"));
      return { origGone: !orig, light: Boolean(light) };
    })()`);
    check("terzo giro accetta la pagina viva", live3.origGone && live3.light, JSON.stringify(live3));

    // --- 6. wake non aspetta tutto il tick ---
    const queuePrep = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      await chrome.storage.local.set({ auto: true, minutes: 5 });
      const keeper = await chrome.tabs.create({ url: ${JSON.stringify(base.replace("127.0.0.1", "localhost") + "/article?qkeep=1")}, active: true });
      const ids = [];
      for (let i = 0; i < 4; i++) {
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/article?q=")} + i, active: false });
        ids.push(tab.id);
      }
      const lightSrc = await chrome.tabs.create({ url: ${JSON.stringify(base + "/article?wake=1")}, active: false });
      for (const id of ids.concat([lightSrc.id, keeper.id])) {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id);
          if (t.status === "complete") break;
          await pause(100);
        }
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [lightSrc.id] });
      const one = (res && res.results && res.results[0]) || {};
      await chrome.tabs.update(keeper.id, { active: true });
      return { keeperId: keeper.id, idleIds: ids, lightId: one.id || null, lightOk: Boolean(one.ok) };
    })()`);
    check("copia pronta per il risveglio in coda", queuePrep && queuePrep.lightOk, JSON.stringify(queuePrep));
    if (queuePrep && queuePrep.lightId) {
      const tickStarted = Date.now();
      await swEval("void autoTick(" + (Date.now() + 10 * 60 * 1000) + "); true");
      await sleep(80);
      await pop("chrome.tabs.update(" + queuePrep.lightId + ", { active: true })");
      let wokeAt = 0;
      for (let n = 0; n < 45; n++) {
        const nowTabs = await pop(`chrome.tabs.query({}).then((tabs) => tabs.map((t) => t.url || ""))`);
        if ((nowTabs || []).some((u) => u.includes("wake=1") && !u.includes("light.html"))) {
          wokeAt = Date.now();
          break;
        }
        await sleep(100);
      }
      const wakeMs = wokeAt ? wokeAt - tickStarted : 99999;
      const stillLight = await pop("chrome.tabs.get(" + queuePrep.lightId + ").then((t) => (t.url || '').includes('light.html')).catch(() => false)");
      check("visita della copia non riattiva il sito", stillLight === true, JSON.stringify({ wokeAt, wakeMs, stillLight }));
      await pop("chrome.tabs.update(" + queuePrep.keeperId + ", { active: true })");
      for (let n = 0; n < 50; n++) {
        const urls = await pop("chrome.tabs.query({}).then((tabs) => tabs.map((t) => t.url || ''))");
        const pendingIdle = (urls || []).filter((u) => /[?&]q=\d/.test(u) && !u.includes("light.html"));
        if (pendingIdle.length === 0) break;
        await sleep(100);
      }
    } else {
      check("visita della copia non aspetta tutto il tick", false, "copia assente");
    }

    // --- 7. chiusura copia durante il ripristino ---
    await pop("chrome.storage.local.set({ auto: true })");
    const slow = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const keeper = await chrome.tabs.create({ url: ${JSON.stringify(base.replace("127.0.0.1", "localhost") + "/article?skeep=1")}, active: true });
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/slow")}, active: false });
      for (let i = 0; i < 50; i++) {
        const t = await chrome.tabs.get(tab.id).catch(() => null);
        if (t && t.status === "complete") break;
        await pause(100);
      }
      await pause(200);
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      return { keeperId: keeper.id, lightId: one.id || null, ok: Boolean(one.ok), reason: one.reason || "" };
    })()`);
    check("copia lenta pronta", slow && slow.ok, JSON.stringify(slow));
    await pop("chrome.storage.local.set({ wakeOnVisit: true })");
    if (slow && slow.lightId) {
      await pop("chrome.tabs.update(" + slow.lightId + ", { active: true })");
      let restoredId = null;
      for (let n = 0; n < 60; n++) {
        const found = await pop(`chrome.tabs.query({}).then((tabs) => {
          const t = tabs.find((x) => {
            const u = (x.url || "") + " " + (x.pendingUrl || "");
            return u.includes("/slow") && !u.includes("light.html");
          });
          return t ? t.id : null;
        })`);
        if (found) {
          restoredId = found;
          break;
        }
        await sleep(80);
      }
      await pop("chrome.tabs.remove(" + slow.lightId + ").catch(() => null)");
      await sleep(2800);
      const slowAfter = await pop(`(async () => {
        const tabs = await chrome.tabs.query({});
        const orig = tabs.find((t) => (t.url || "").includes("/slow") && !(t.url || "").includes("light.html"));
        const light = tabs.find((t) => t.id === ${slow.lightId});
        return { orig: orig ? orig.id : null, light: Boolean(light), restoredId: ${JSON.stringify(null)} };
      })()`);
      check(
        "chiusura copia durante il ripristino chiude anche il sito",
        Boolean(restoredId) && !slowAfter.orig && !slowAfter.light,
        JSON.stringify({ restoredId, slowAfter })
      );
      await pop("chrome.tabs.update(" + slow.keeperId + ", { active: true })").catch(() => null);
    } else {
      check("chiusura copia durante il ripristino chiude anche il sito", false, "copia assente");
    }

    // --- 9. due copie stesso indirizzo, ricarica ---
    await pop("chrome.storage.local.set({ auto: false })");
    const dup = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const open = async () => {
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/article?dup=1")}, active: false });
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(tab.id);
          if (t.status === "complete") break;
          await pause(100);
        }
        await pause(150);
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        return (res && res.results && res.results[0]) || {};
      };
      const a = await open();
      const b = await open();
      const tabs = await chrome.tabs.query({});
      const lights = tabs.filter((t) => (t.url || "").includes("light.html") && decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("dup=1"));
      return { a: Boolean(a.ok), b: Boolean(b.ok), count: lights.length };
    })()`);
    check("due copie stesso indirizzo", dup && dup.a && dup.b && dup.count === 2, JSON.stringify(dup));

    const wakeUrl = "chrome-extension://" + helperId + "/wake.html";
    const { targetId: helperTarget } = await cdp("Target.createTarget", { url: wakeUrl });
    const { sessionId: helperSession } = await cdp("Target.attachToTarget", { targetId: helperTarget, flatten: true });
    await sleep(300);
    await evalIn(helperSession, `(async () => {
      await chrome.management.setEnabled(${JSON.stringify(extId)}, false);
      await new Promise((r) => setTimeout(r, 400));
      await chrome.management.setEnabled(${JSON.stringify(extId)}, true);
      return true;
    })()`);
    await sleep(2500);
    const { targetId: popTarget2 } = await cdp("Target.createTarget", { url: popupUrl });
    popSession = (await cdp("Target.attachToTarget", { targetId: popTarget2, flatten: true })).sessionId;
    await sleep(600);
    for (let i = 0; i < 25; i++) {
      const ready = await pop("Boolean(globalThis.chrome && chrome.tabs && chrome.runtime)").catch(() => false);
      if (ready) break;
      await sleep(100);
    }
    const afterDup = await pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const lights = tabs.filter((t) => (t.url || "").includes("light.html") && decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("dup=1"));
      return { count: lights.length };
    })()`);
    check("ricarica riapre entrambe le copie uguali", afterDup && afterDup.count === 2, JSON.stringify(afterDup));

    const lightSrc = await pop("fetch(chrome.runtime.getURL('light.js')).then((r) => r.text())");
    const bgSrc = await pop("fetch(chrome.runtime.getURL('background.js')).then((r) => r.text())");
    check("fetch senza cache predefinita", /cache:\s*[\"']no-cache[\"']/.test(lightSrc || "") && !/cache:\s*[\"']default[\"']/.test(lightSrc || ""));
    check("niente innerHTML nella copia", !/\.innerHTML\b/.test(lightSrc || ""));
    check("worker senza setInterval", !/\bsetInterval\s*\(/.test(bgSrc || ""));
    const manifest = JSON.parse(await pop("fetch(chrome.runtime.getURL('manifest.json')).then((r) => r.text())"));
    const expectedVersion = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8")).version;
    check("versione " + expectedVersion, manifest && manifest.version === expectedVersion, manifest && manifest.version);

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
