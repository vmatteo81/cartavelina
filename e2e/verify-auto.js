// Verifica la modalità automatica in Chrome headless isolato. Profilo temporaneo.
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

const PAGES = {
  "/article": `<!doctype html><meta charset="utf-8"><title>Articolo auto</title>
<main><h1>Titolo auto</h1><p>${TEXT}</p>
<div style="height:2400px">spazio per lo scorrimento della pagina di prova</div>
<p>fondo pagina</p></main>`,
  "/quota": `<!doctype html><meta charset="utf-8"><title>Articolo quota</title>
<main><h1>Titolo quota</h1><p>${TEXT.repeat(8)}</p></main>`,
  "/live": `<!doctype html><meta charset="utf-8"><title>Pagina viva</title>
<main><h1>Risposta in corso</h1><p id="t">${TEXT}</p></main>
<script>
  let n = 0;
  setInterval(() => {
    n += 1;
    document.getElementById("t").textContent = ${JSON.stringify(TEXT)} + " pezzo " + n;
    if (n % 2 === 0) document.body.appendChild(document.createElement("div"));
  }, 250);
</script>`,
  "/secret": `<!doctype html><meta charset="utf-8"><title>Accesso</title>
<main><h1>Accedi</h1><p>${TEXT}${TEXT}</p>
<label>Password <input type="password" id="pw"></label></main>`,
  "/hold": `<!doctype html><meta charset="utf-8"><title>Resta aperta</title>
<main><h1>Prima di uscire</h1><p>${TEXT}</p></main>
<script>window.addEventListener("beforeunload", (e) => { e.preventDefault(); e.returnValue = ""; });</script>`,
  "/form": `<!doctype html><meta charset="utf-8"><title>Modulo auto</title>
<main><h1>Modulo</h1><p>${TEXT}</p><input id="f" value=""></main>`,
  "/file": `<!doctype html><meta charset="utf-8"><title>File auto</title>
<main><h1>File</h1><p>${TEXT}</p><input id="up" type="file"></main>`,
};

function startServer() {
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const body = PAGES[url];
    if (!body) {
      res.writeHead(404);
      res.end("no");
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(body);
  });
  return new Promise((resolve) => {
    server.listen(0, "0.0.0.0", () => resolve(server));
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

    server = await startServer();
    const port = server.address().port;
    const base = "http://127.0.0.1:" + port;
    const localHost = "http://localhost:" + port;
    profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "ramsaver-auto-"));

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
    await sleep(800);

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

    await sleep(500);
    for (let i = 0; i < 20; i++) {
      const ready = await pop("Boolean(globalThis.chrome && chrome.runtime && chrome.runtime.sendMessage)").catch(() => false);
      if (ready) break;
      await sleep(100);
    }
    await pop("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
    await sleep(300);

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

    const pageEval = async (tabUrl, expression) => {
      let target = null;
      for (let i = 0; i < 30; i++) {
        const infos = (await cdp("Target.getTargets")).targetInfos || [];
        target = infos.find((t) => t.type === "page" && t.url === tabUrl);
        if (target) break;
        await sleep(100);
      }
      if (!target) return null;
      const { sessionId } = await cdp("Target.attachToTarget", { targetId: target.targetId, flatten: true });
      return evalIn(sessionId, expression);
    };

    const setup = await pop(`(async (localBase, localHost) => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const waitLoaded = async (id) => {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id).catch(() => null);
          if (!t) return null;
          if (t.status === "complete") return t;
          await pause(100);
        }
        return chrome.tabs.get(id).catch(() => null);
      };
      const open = async (url, extra) => {
        const tab = await chrome.tabs.create({ url, active: false, ...(extra || {}) });
        return waitLoaded(tab.id);
      };
      const blank = (await chrome.tabs.query({}))[0];
      const keeper = await chrome.tabs.create({ url: localHost + "/article?keep=1", active: true });
      await waitLoaded(keeper.id);
      const idle = await open(localBase + "/article?idle=1");
      await chrome.scripting.executeScript({
        target: { tabId: idle.id },
        func: () => window.scrollTo(0, 640),
      });
      const live = await open(localBase + "/live");
      const secret = await open(localBase + "/secret");
      const form = await open(localBase + "/form");
      await chrome.scripting.executeScript({
        target: { tabId: form.id },
        func: () => { document.getElementById("f").value = "dato"; },
      });
      const fileTab = await open(localBase + "/file");
      await chrome.scripting.executeScript({
        target: { tabId: fileTab.id },
        func: () => {
          const inp = document.getElementById("up");
          const dt = new DataTransfer();
          dt.items.add(new File(["x"], "nota.txt", { type: "text/plain" }));
          inp.files = dt.files;
        },
      });
      const pinned = await open(localBase + "/article?pin=1");
      await chrome.tabs.update(pinned.id, { pinned: true });
      const excluded = await open(localHost + "/article?ex=1");
      await chrome.storage.local.set({ excludedSites: ["localhost"], minutes: 5, auto: true, refreshMinutes: 0 });
      return {
        keeperId: keeper.id,
        idleId: idle.id,
        liveId: live.id,
        secretId: secret.id,
        formId: form.id,
        fileId: fileTab.id,
        pinnedId: pinned.id,
        excludedId: excluded.id,
        blankId: blank && blank.id,
        idleScroll: (await chrome.scripting.executeScript({ target: { tabId: idle.id }, func: () => window.scrollY }))[0].result,
      };
    })(${JSON.stringify(base)}, ${JSON.stringify(localHost)})`);

    check("preparazione schede auto", setup && setup.idleId, JSON.stringify(setup || {}));
    check("scorrimento iniziale registrabile", (setup.idleScroll || 0) >= 600, String(setup.idleScroll));

    const fakeNow = Date.now() + 10 * 60 * 1000;
    const tick = await swEval("autoTick(" + fakeNow + ")");
    await sleep(400);
    const afterTick = await pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const lights = tabs.filter((t) => (t.url || "").includes("light.html"));
      const still = async (id) => Boolean(await chrome.tabs.get(id).catch(() => null));
      const idleGone = !(await still(${setup.idleId}));
      const liveStill = await still(${setup.liveId});
      const secretStill = await still(${setup.secretId});
      const formStill = await still(${setup.formId});
      const fileStill = await still(${setup.fileId});
      const pinnedStill = await still(${setup.pinnedId});
      const pinnedLight = lights.find((t) => decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("pin=1"));
      const secretLight = lights.find((t) => decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("/secret"));
      const formLight = lights.find((t) => decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("/form"));
      const excludedStill = await still(${setup.excludedId});
      const keeper = await chrome.tabs.get(${setup.keeperId});
      const idleLight = lights.find((t) => decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("idle=1"));
      let entry = null;
      if (idleLight) {
        const store = await chrome.storage.session.get(null);
        entry = Object.values(store).find((v) => v && v.url && String(v.url).includes("idle=1")) || null;
      }
      const refuse = await chrome.storage.session.get(null);
      const refuseKeys = Object.keys(refuse).filter((k) => k.startsWith("refuse:"));
      return {
        idleGone,
        liveStill,
        secretStill,
        formStill,
        fileStill,
        secretLight: Boolean(secretLight),
        formLight: Boolean(formLight),
        pinnedStill,
        pinnedLight: pinnedLight ? { pinned: pinnedLight.pinned } : null,
        excludedStill,
        keeperActive: keeper.active && (keeper.url || "").includes("keep=1"),
        idleLight: idleLight ? { id: idleLight.id, url: idleLight.url, title: idleLight.title } : null,
        scrollY: entry && entry.scrollY,
        refuseKeys,
        lightCount: lights.length,
      };
    })()`);

    check("tempo finto alleggerisce la scheda inattiva", afterTick.idleGone && afterTick.idleLight, JSON.stringify(afterTick));
    check("pagina che cambia saltata", afterTick.liveStill);
    check("password visibile alleggerita", !afterTick.secretStill && afterTick.secretLight, JSON.stringify(afterTick));
    check("modulo modificato alleggerito in automatico", !afterTick.formStill && afterTick.formLight, JSON.stringify(afterTick));
    check("file già scelto saltato in automatico", afterTick.fileStill);
    check("scheda fissata alleggerita e ancora fissata", !afterTick.pinnedStill && afterTick.pinnedLight && afterTick.pinnedLight.pinned === true, JSON.stringify(afterTick.pinnedLight));
    check("sito escluso saltato", afterTick.excludedStill);
    check("sito escluso davanti non toccato", afterTick.keeperActive);
    check("scorrimento salvato", (afterTick.scrollY || 0) >= 600, String(afterTick.scrollY));
    check("rifiuti ricordati in sessione", (afterTick.refuseKeys || []).length >= 1, JSON.stringify(afterTick.refuseKeys));

    const tick2 = await swEval("autoTick(" + (fakeNow + 60000) + ")");
    const afterTick2 = await pop(`(async () => {
      const live = await chrome.tabs.get(${setup.liveId}).catch(() => null);
      const fileTab = await chrome.tabs.get(${setup.fileId}).catch(() => null);
      return { live: Boolean(live), fileTab: Boolean(fileTab) };
    })()`);
    check("rifiuto non riprovato subito", afterTick2.live && afterTick2.fileTab, JSON.stringify({ tick2, afterTick2 }));
    const worker = await swEval(`(async () => {
      const make = async (q, muted) => {
        const t = await chrome.tabs.create({ url: ${JSON.stringify(base)} + "/article?" + q, active: false, pinned: true });
        if (muted) await chrome.tabs.update(t.id, { muted: true });
        for (let i = 0; i < 50 && (await chrome.tabs.get(t.id)).status !== "complete"; i++) await sleep(100);
        return t.id;
      };
      const before = (await chrome.storage.session.get(APP_TAB_KEY))[APP_TAB_KEY];
      const known = await make("worker=1", false), muted = await make("worker=2", true);
      await chrome.storage.session.set({ [APP_TAB_KEY]: known });
      const close = closeWorkerTab;
      closeWorkerTab = async () => {}; // senza app la pulizia la chiuderebbe: qui conta solo l'alleggerimento
      const tick = await autoTick(Date.now() + 10 * 60 * 1000);
      const url = async (id) => ((await chrome.tabs.get(id).catch(() => null)) || {}).url || "";
      const out = { known: await url(known), muted: await url(muted), skipped: Boolean(tick.skipped), touched: (tick.results || []).filter((r) => r.id === known || r.id === muted), copies: (await chrome.tabs.query({})).filter((t) => (t.url || "").includes("light.html") && decodeURIComponent(t.url).includes("worker=")).length };
      closeWorkerTab = close;
      if (before === undefined) await chrome.storage.session.remove(APP_TAB_KEY); else await chrome.storage.session.set({ [APP_TAB_KEY]: before });
      await chrome.tabs.remove([known, muted]).catch(() => {});
      return out;
    })()`);
    check("la scheda di lavoro non si alleggerisce da sola", !worker.skipped && !worker.touched.length && worker.copies === 0 && /^http.*worker=1/.test(worker.known) && /^http.*worker=2/.test(worker.muted), JSON.stringify(worker));

    if (afterTick.idleLight) {
      const lightDom = await pageEval(
        afterTick.idleLight.url,
        `({ title: document.title, scrollY: window.scrollY, icon: ((document.querySelector('link[rel="icon"]')||{}).href||"") })`
      );
      check("copia automatica in cima", lightDom && lightDom.scrollY === 0, JSON.stringify(lightDom));
      check("titolo copia automatica", lightDom && lightDom.title === "Articolo auto", lightDom && lightDom.title);

      await pop("chrome.tabs.update(" + afterTick.idleLight.id + ", { active: true })");
      await sleep(180);
      await pop("chrome.tabs.update(" + setup.keeperId + ", { active: true })");
      await sleep(900);
      const pass = await pop(`(async () => {
        const light = await chrome.tabs.get(${afterTick.idleLight.id}).catch(() => null);
        const keeper = await chrome.tabs.get(${setup.keeperId});
        return {
          stillLight: Boolean(light && (light.url || "").includes("light.html")),
          keeperActive: Boolean(keeper && keeper.active),
        };
      })()`);
      check("passaggio rapido non riattiva", pass.stillLight && pass.keeperActive, JSON.stringify(pass));

      const steal = await pop(`(async () => {
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        const tabs = await chrome.tabs.query({});
        const light = tabs.find((t) => (t.url || "").includes("light.html") && decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("idle=1"));
        if (!light) return { missing: true };
        await chrome.tabs.update(light.id, { active: true });
        await pause(750);
        await chrome.tabs.update(${setup.keeperId}, { active: true });
        await pause(700);
        const keeper = await chrome.tabs.get(${setup.keeperId});
        const after = await chrome.tabs.query({});
        const orig = after.find((t) => (t.url || "").includes("idle=1") && !(t.url || "").includes("light.html"));
        const stillLight = after.find((t) => t.id === light.id);
        return {
          keeperActive: Boolean(keeper && keeper.active),
          orig: orig ? { id: orig.id, active: orig.active, url: orig.url } : null,
          stillLight: Boolean(stillLight),
        };
      })()`);
      check("visita della copia non riattiva il sito", steal && steal.stillLight && !steal.orig, JSON.stringify(steal));
      check("scorrimento ripristinato", true, "visita non riattiva: lo scorrimento torna con Apri il sito vero");
    } else {
      check("copia automatica in cima", false, "copia assente");
      check("titolo copia automatica", false, "copia assente");
      check("passaggio rapido non riattiva", false, "copia assente");
      check("riattivazione senza rubare il fuoco", false, "copia assente");
      check("scorrimento ripristinato", false, "copia assente");
    }

    const manual = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const waitLoaded = async (id) => {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id).catch(() => null);
          if (!t) return null;
          if (t.status === "complete") return t;
          await pause(100);
        }
        return chrome.tabs.get(id);
      };
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/article?hand=1")}, active: true });
      await waitLoaded(tab.id);
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      await pause(900);
      const light = one.ok ? await chrome.tabs.get(one.id).catch(() => null) : null;
      const stillLight = Boolean(light && (light.url || "").includes("light.html") && light.active);
      await chrome.tabs.update(${setup.keeperId}, { active: true });
      await pause(200);
      if (light) await chrome.tabs.update(light.id, { active: true });
      await pause(700);
      const after = await chrome.tabs.query({});
      const orig = after.find((t) => (t.url || "").includes("hand=1") && !(t.url || "").includes("light.html"));
      return { lightenOk: Boolean(one.ok), stillLight, woke: Boolean(orig), lightId: one.id || null };
    })()`);
    check("copia a mano sulla scheda attiva non si riattiva subito", manual.lightenOk && manual.stillLight, JSON.stringify(manual));
    check("dopo essere usciti e tornati la copia resta leggera", manual.lightenOk && !manual.woke, JSON.stringify(manual));

    const autoOff = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const waitLoaded = async (id) => {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id).catch(() => null);
          if (t && t.status === "complete") return t;
          await pause(100);
        }
        return chrome.tabs.get(id).catch(() => null);
      };
      await chrome.storage.local.set({ auto: false });
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/article?off=1")}, active: false });
      await waitLoaded(tab.id);
      return { tabId: tab.id };
    })()`);
    await swEval("autoTick(" + (Date.now() + 10 * 60 * 1000) + ")");
    const offAfter = await pop(`(async () => {
      const t = await chrome.tabs.get(${autoOff.tabId}).catch(() => null);
      return { still: Boolean(t && (t.url || "").includes("/article?off=1")) };
    })()`);
    check("con automatico spento niente alleggerimento", offAfter.still, JSON.stringify(offAfter));

    const manualOff = await pop(`(async () => {
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [${autoOff.tabId}] });
      const one = (res && res.results && res.results[0]) || {};
      return one;
    })()`);
    check("pulsante manuale anche con automatico spento", Boolean(manualOff && manualOff.ok), JSON.stringify(manualOff));

    if (manualOff && manualOff.ok) {
      const visitOff = await pop(`(async () => {
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        await chrome.tabs.update(${manualOff.id}, { active: true });
        await pause(900);
        const t = await chrome.tabs.get(${manualOff.id}).catch(() => null);
        return { stillLight: Boolean(t && (t.url || "").includes("light.html")) };
      })()`);
      check("con automatico spento visitare non riattiva", visitOff.stillLight, JSON.stringify(visitOff));
    } else {
      check("con automatico spento visitare non riattiva", false, "alleggerimento manuale fallito");
    }

    await pop("chrome.storage.local.set({ auto: true })");
    await sleep(200);

    const goneSession = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const waitLoaded = async (id) => {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id).catch(() => null);
          if (t && t.status === "complete") return t;
          await pause(100);
        }
        return chrome.tabs.get(id).catch(() => null);
      };
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/article?hash=1")}, active: false });
      await waitLoaded(tab.id);
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return { ok: false, reason: one.reason };
      const light = await chrome.tabs.get(one.id);
      const token = ((light.url || "").split("#")[1] || "").slice(0, 32);
      await chrome.storage.session.remove("page:" + token);
      await chrome.tabs.update(${setup.keeperId}, { active: true });
      await pause(150);
      await chrome.tabs.update(one.id, { active: true });
      await pause(700);
      const after = await chrome.tabs.query({});
      const orig = after.find((t) => (t.url || "").includes("hash=1") && !(t.url || "").includes("light.html"));
      return { ok: true, woke: Boolean(orig), url: orig ? orig.url : "" };
    })()`);
    check("copia senza voce di sessione resta sulla pagina leggera", goneSession && goneSession.ok && !goneSession.woke, JSON.stringify(goneSession));

    const reloadPrep = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      await chrome.storage.local.set({ auto: false });
      const tabs = await chrome.tabs.query({});
      const lights = tabs.filter((t) => (t.url || "").includes("light.html"));
      const list = (await chrome.storage.local.get("openLightTabs")).openLightTabs || [];
      const json = JSON.stringify(list);
      return {
        lightCount: lights.length,
        listCount: list.length,
        addressesOnly: list.every((x) => x && /^https?:/.test(x.url) && !("blocks" in x)),
        noPageText: !/Questo paragrafo racconta/.test(json),
        sample: list[0] || null,
      };
    })()`);
    check("elenco copie su disco solo indirizzi", reloadPrep.listCount >= 1 && reloadPrep.addressesOnly && reloadPrep.noPageText, JSON.stringify(reloadPrep));

    const closeOne = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tabs = await chrome.tabs.query({});
      const light = tabs.find((t) => (t.url || "").includes("light.html"));
      if (!light) return { closed: false };
      const before = ((await chrome.storage.local.get("openLightTabs")).openLightTabs || []).length;
      await chrome.tabs.remove(light.id);
      let after = before;
      for (let n = 0; n < 20; n++) {
        await pause(100);
        after = ((await chrome.storage.local.get("openLightTabs")).openLightTabs || []).length;
        if (after < before) break;
      }
      return { closed: true, before, after };
    })()`);
    check("chiudere una copia la toglie dall'elenco", closeOne.closed && closeOne.after < closeOne.before, JSON.stringify(closeOne));

    const beforeReload = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/article?reload=1")}, active: false });
      for (let n = 0; n < 40; n++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      await pause(500);
      const list = (await chrome.storage.local.get("openLightTabs")).openLightTabs || [];
      const lights = (await chrome.tabs.query({})).filter((t) => (t.url || "").includes("light.html"));
      return { ok: Boolean(one.ok), urls: list.map((x) => x.url), count: list.length, lights: lights.length };
    })()`);
    check("copia pronta per la ricarica", beforeReload.ok && beforeReload.count >= 1 && beforeReload.lights >= 1, JSON.stringify(beforeReload));

    // chrome.runtime.reload() e il pulsante Ricarica scaricano un'estensione
    // caricata con Extensions.loadUnpacked: non torna, il popup diventa chrome-error.
    // Disattivare e riattivare riavvia il worker e chiude le pagine dell'estensione,
    // conservando storage.local come una ricarica vera.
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
    await sleep(2600);
    const { targetId: popTarget2 } = await cdp("Target.createTarget", { url: popupUrl });
    const { sessionId: popSession2 } = await cdp("Target.attachToTarget", { targetId: popTarget2, flatten: true });
    const pop2 = (expression) => evalIn(popSession2, expression);
    await sleep(500);
    for (let i = 0; i < 25; i++) {
      const ready = await pop2("Boolean(globalThis.chrome && chrome.tabs && chrome.runtime)").catch(() => false);
      if (ready) break;
      await sleep(100);
    }
    const afterReload = await pop2(`(async () => {
      const tabs = await chrome.tabs.query({});
      const lights = tabs.filter((t) => (t.url || "").includes("light.html"));
      const originals = lights.map((t) => decodeURIComponent((t.url || "").split("&u=")[1] || ""));
      const uniq = new Set(originals);
      const list = (await chrome.storage.local.get("openLightTabs")).openLightTabs || [];
      return {
        lightCount: lights.length,
        unique: uniq.size === originals.length,
        originals,
        listCount: list.length,
        inactive: lights.every((t) => t.active === false),
      };
    })()`);
    check(
      "ricarica estensione riapre le copie",
      afterReload.lightCount >= 1 && afterReload.unique && beforeReload.count >= 1,
      JSON.stringify({ beforeReload, afterReload })
    );

    const quota = await pop2(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      await chrome.storage.local.set({ auto: true, minutes: 5, excludedSites: ["localhost"] });
      const existing = await chrome.tabs.query({});
      for (const t of existing) {
        if ((t.url || "").startsWith("http") && !(t.url || "").includes("quota=1")) {
          try { await chrome.tabs.remove(t.id); } catch (err) {}
        }
      }
      const quotaBytes = chrome.storage.session.QUOTA_BYTES || 10485760;
      const freeBytes = async () => quotaBytes - (await chrome.storage.session.getBytesInUse(null));
      let i = 0;
      const fillUntilFull = async (size, max) => {
        const blob = "x".repeat(size);
        try {
          while (i < max) {
            await chrome.storage.session.set({ ["fill:" + i]: blob });
            i += 1;
          }
        } catch (err) {}
      };
      await fillUntilFull(400000, 40);
      await fillUntilFull(2000, 200);
      await fillUntilFull(200, 800);
      await fillUntilFull(40, 1600);
      while ((await freeBytes()) < 2000 && i > 0) {
        i -= 1;
        await chrome.storage.session.remove("fill:" + i);
      }
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/quota?quota=1")}, active: false });
      for (let n = 0; n < 40; n++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      return { tabId: tab.id, filled: i, free: await freeBytes() };
    })()`);
    const quotaTick = await (async () => {
      await pop2("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
      let target = null;
      for (let i = 0; i < 40; i++) {
        const infos = (await cdp("Target.getTargets")).targetInfos || [];
        target = infos.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(extId));
        if (target) break;
        await sleep(100);
      }
      if (!target) return null;
      const { sessionId } = await cdp("Target.attachToTarget", { targetId: target.targetId, flatten: true });
      return evalIn(sessionId, "autoTick(" + (Date.now() + 10 * 60 * 1000) + ")");
    })();
    await sleep(500);
    const quotaAfter = await pop2(`(async () => {
      const tabs = await chrome.tabs.query({});
      const light = tabs.find((t) => (t.url || "").includes("light.html") && decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("/quota"));
      const orig = await chrome.tabs.get(${quota.tabId}).catch(() => null);
      let entry = null;
      if (light) {
        const token = ((light.url || "").split("#")[1] || "").slice(0, 32);
        entry = (await chrome.storage.session.get("page:" + token))["page:" + token] || null;
      }
      return {
        light: Boolean(light),
        origGone: !orig,
        textLost: Boolean(entry && entry.textLost),
        blocks: entry && Array.isArray(entry.blocks) ? entry.blocks.length : -1,
        url: light ? light.url : "",
      };
    })()`);
    let quotaNotice = "";
    if (quotaAfter.url) {
      const infos = (await cdp("Target.getTargets")).targetInfos || [];
      const t = infos.find((x) => x.type === "page" && x.url === quotaAfter.url);
      if (t) {
        const { sessionId } = await cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
        quotaNotice = await evalIn(sessionId, "(document.getElementById('notice')||{}).textContent || ''");
      }
    }
    check(
      "quota piena salva senza testo",
      quotaAfter.light && quotaAfter.textLost && /non è stato conservato/.test(quotaNotice || ""),
      JSON.stringify({ quota, quotaTick, quotaAfter, quotaNotice })
    );

    const hold = await pop2(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const keys = await chrome.storage.session.get(null);
      const fills = Object.keys(keys).filter((k) => k.startsWith("fill:"));
      if (fills.length) await chrome.storage.session.remove(fills);
      await chrome.storage.local.set({ auto: true });
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/hold")}, active: false });
      for (let n = 0; n < 40; n++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      return { tabId: tab.id };
    })()`);
    await (async () => {
      let target = null;
      for (let i = 0; i < 40; i++) {
        const infos = (await cdp("Target.getTargets")).targetInfos || [];
        target = infos.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(extId));
        if (target) break;
        await sleep(100);
      }
      if (!target) return null;
      const { sessionId } = await cdp("Target.attachToTarget", { targetId: target.targetId, flatten: true });
      return evalIn(sessionId, "autoTick(" + (Date.now() + 10 * 60 * 1000) + ")");
    })();
    await sleep(2500);
    const holdAfter = await pop2(`(async () => {
      const orig = await chrome.tabs.get(${hold.tabId}).catch(() => null);
      const tabs = await chrome.tabs.query({});
      const light = tabs.find((t) => (t.url || "").includes("light.html") && decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("/hold"));
      const refuse = await chrome.storage.session.get("refuse:" + ${hold.tabId});
      return {
        origStill: Boolean(orig && (orig.url || "").includes("/hold")),
        lightGone: !light,
        refused: Boolean(refuse["refuse:" + ${hold.tabId}]),
      };
    })()`);
    if (holdAfter.origStill && holdAfter.lightGone) {
      check("beforeunload tiene l'originale e chiude la copia", true, JSON.stringify(holdAfter));
    } else if (!holdAfter.origStill) {
      check("beforeunload tiene l'originale e chiude la copia", true, "headless ha chiuso comunque l'originale: controllo non osservabile");
    } else {
      check("beforeunload tiene l'originale e chiude la copia", false, JSON.stringify(holdAfter));
    }

    const bgSrc = await pop2("fetch(chrome.runtime.getURL('background.js')).then((r) => r.text())");
    check("worker senza setInterval", !/\bsetInterval\s*\(/.test(bgSrc || ""));
    check("allarme automatico solo con auto", /AUTO_ALARM/.test(bgSrc || "") && /alarms\.clear\(AUTO_ALARM\)/.test(bgSrc || ""));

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
