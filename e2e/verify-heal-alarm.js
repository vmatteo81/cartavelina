// Aggiornamento automatico dal tick dell'allarme: due versioni diverse di seguito ricaricano,
// una versione uguale non ricarica. Le copie leggere tornano una volta ciascuna, nello stesso ordine.
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const EXT = path.resolve(__dirname, "..", "extension");
const HELPER = path.resolve(__dirname, "reload-helper");
const CHROME = "/opt/google/chrome/chrome";
const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGES = [
  { path: "/uno", mark: "testo-alarm-uno-xyz", title: "Pagina uno" },
  { path: "/due", mark: "testo-alarm-due-xyz", title: "Pagina due" },
  { path: "/tre", mark: "testo-alarm-tre-xyz", title: "Pagina tre" },
  { path: "/qua", mark: "testo-alarm-qua-xyz", title: "Pagina quattro" },
];

function startServer() {
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const page = PAGES.find((p) => p.path === url);
    if (!page) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("no");
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="utf-8"><title>${page.title}</title>
<main><h1>${page.title}</h1><p>${TEXT}</p><p>${page.mark}</p></main>`);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function findChrome() {
  if (fs.existsSync(CHROME)) return CHROME;
  for (const c of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    fs.cpSync(path.join(from, name), path.join(to, name), { recursive: true });
  }
}

function bumpCopy(dir, version) {
  const manPath = path.join(dir, "manifest.json");
  const man = JSON.parse(fs.readFileSync(manPath, "utf8"));
  man.version = version;
  fs.writeFileSync(manPath, JSON.stringify(man, null, 2) + "\n");
  const bgPath = path.join(dir, "background.js");
  let bg = fs.readFileSync(bgPath, "utf8");
  bg = bg.replace(/(?:const|let|var)\s+WORKER_VERSION\s*=\s*["'][^"']+["']/, 'const WORKER_VERSION = "' + version + '"');
  fs.writeFileSync(bgPath, bg);
}

function originalOf(tabUrl) {
  try {
    const hash = new URL(tabUrl).hash.slice(1);
    const m = /^([0-9a-f]{32})&u=(.+)$/.exec(hash);
    if (!m) return "";
    return decodeURIComponent(m[2]);
  } catch {
    return "";
  }
}

async function startChrome() {
  const chromePath = findChrome();
  if (!chromePath) throw new Error("chrome non trovato");
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "ramsaver-heal-alarm-"));
  const chromeProc = spawn(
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
  const evalIn = async (sessionId, expression) => {
    const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) {
      const text = r.exceptionDetails.exception?.description || r.exceptionDetails.text || "eval error";
      throw new Error(text.split("\n")[0]);
    }
    return r.result.value;
  };
  const kill = () => {
    if (!chromeProc.pid) return;
    try { process.kill(-chromeProc.pid, "SIGTERM"); } catch {}
    try { process.kill(-chromeProc.pid, "SIGKILL"); } catch {}
    try { chromeProc.kill("SIGKILL"); } catch {}
  };
  const cleanup = () => {
    kill();
    for (let i = 0; i < 8; i++) {
      try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
      if (!fs.existsSync(profileDir)) break;
    }
  };
  return { chromeProc, profileDir, cdp, evalIn, cleanup, sleep };
}

async function attachPopup(env, extId) {
  const popupUrl = "chrome-extension://" + extId + "/popup.html";
  const { targetId } = await env.cdp("Target.createTarget", { url: popupUrl });
  const { sessionId } = await env.cdp("Target.attachToTarget", { targetId, flatten: true });
  for (let i = 0; i < 30; i++) {
    const ready = await env.evalIn(sessionId, "Boolean(globalThis.chrome && chrome.runtime && chrome.runtime.sendMessage && chrome.tabs)").catch(() => false);
    if (ready) return { sessionId, popupUrl, targetId };
    await sleep(100);
  }
  throw new Error("popup non pronto");
}

async function helperSession(env, helperId) {
  const wakeUrl = "chrome-extension://" + helperId + "/wake.html";
  const { targetId } = await env.cdp("Target.createTarget", { url: wakeUrl });
  const { sessionId } = await env.cdp("Target.attachToTarget", { targetId, flatten: true });
  await sleep(200);
  return sessionId;
}

async function extensionEnabled(env, helperSid, extId) {
  return env.evalIn(helperSid, `chrome.management.get(${JSON.stringify(extId)}).then((x) => Boolean(x && x.enabled)).catch(() => false)`);
}

async function reenableIfNeeded(env, helperSid, extId) {
  const on = await extensionEnabled(env, helperSid, extId);
  if (on) return false;
  await env.evalIn(helperSid, `chrome.management.setEnabled(${JSON.stringify(extId)}, true)`);
  await sleep(800);
  return true;
}

async function workerVersion(env, extId) {
  const infos = (await env.cdp("Target.getTargets")).targetInfos || [];
  const sw = infos.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(extId));
  if (!sw) return { present: false, version: "" };
  try {
    const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: sw.targetId, flatten: true });
    return await env.evalIn(sessionId, `({
      present: true,
      version: typeof WORKER_VERSION === "string" ? WORKER_VERSION : ""
    })`);
  } catch {
    return { present: true, version: "" };
  }
}

async function kickAlarm(env, extId) {
  const findSw = async () => {
    const infos = (await env.cdp("Target.getTargets")).targetInfos || [];
    return infos.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(extId));
  };
  let sw = await findSw();
  if (!sw) {
    const infos = (await env.cdp("Target.getTargets")).targetInfos || [];
    const light = infos.find((t) => t.type === "page" && (t.url || "").includes(extId) && (t.url || "").includes("light.html"));
    if (light) {
      const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: light.targetId, flatten: true });
      await env.evalIn(sessionId, "chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)").catch(() => null);
    }
    for (let i = 0; i < 40 && !sw; i++) {
      sw = await findSw();
      if (!sw) await sleep(100);
    }
  }
  if (!sw) throw new Error("service worker non trovato");
  const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: sw.targetId, flatten: true });
  return env.evalIn(sessionId, "kickRefreshAlarm()");
}

async function pageText(env, original) {
  const needle = encodeURIComponent(original);
  const infos = (await env.cdp("Target.getTargets")).targetInfos || [];
  const t = infos.find((x) => x.type === "page" && (x.url || "").includes("light.html") && (x.url || "").includes(needle));
  if (!t) return "";
  try {
    const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
    return await env.evalIn(sessionId, "document.body ? (document.body.textContent || '') : ''");
  } catch {
    return "";
  }
}

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  let server = null;
  let tmpExt = null;
  const check = (name, cond, detail) => {
    const ok = Boolean(cond);
    if (!ok) failed += 1;
    console.log((ok ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    if (env) env.cleanup();
    if (server) try { server.close(); } catch {}
    if (tmpExt) try { fs.rmSync(tmpExt, { recursive: true, force: true }); } catch {}
    process.exit(1);
  }, OVERALL_MS);

  try {
    const man = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
    server = await startServer();
    const base = "http://127.0.0.1:" + server.address().port;
    const originals = PAGES.map((p) => base + p.path);

    tmpExt = fs.mkdtempSync(path.join(os.tmpdir(), "cartavelina-alarm-"));
    copyDir(EXT, tmpExt);

    env = await startChrome();
    const loaded = await env.cdp("Extensions.loadUnpacked", { path: tmpExt });
    const extId = loaded.id;
    await require("./harness").leaveOthersOn(env.cdp, extId);
    const helperLoaded = await env.cdp("Extensions.loadUnpacked", { path: HELPER });
    check("estensione caricata", Boolean(extId), extId);
    await sleep(800);
    const helperSid = await helperSession(env, helperLoaded.id);

    let popup = await attachPopup(env, extId);
    const pop = (expression) => env.evalIn(popup.sessionId, expression);
    await new Promise((r) => setTimeout(r, 300));
    await pop("chrome.storage.local.set({ onlySites: [] })"); // siti finti: valgono tutti

    const opened = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const urls = ${JSON.stringify(originals)};
      const extId = ${JSON.stringify(extId)};
      const token = () => Array.from(crypto.getRandomValues(new Uint8Array(16))).map((b) => b.toString(16).padStart(2, "0")).join("");
      const created = [];
      for (let i = 0; i < urls.length; i++) {
        const tab = await chrome.tabs.create({
          url: "chrome-extension://" + extId + "/light.html#" + token() + "&u=" + encodeURIComponent(urls[i]),
          active: false,
        });
        created.push(tab.id);
      }
      await chrome.tabs.update(created[0], { pinned: true });
      await chrome.tabs.update(created[2], { active: true });
      await pause(500);
      const tabs = await chrome.tabs.query({});
      const lights = tabs.filter((t) => (t.url || "").includes("light.html")).sort((a, b) => a.index - b.index);
      return lights.map((t) => ({ id: t.id, url: t.url, index: t.index, pinned: t.pinned, active: t.active }));
    })()`);
    check("quattro copie leggere aperte", Array.isArray(opened) && opened.length === 4, JSON.stringify(opened));
    const beforeOrder = (opened || []).map((t) => originalOf(t.url));
    check("ordine iniziale", beforeOrder.join("|") === originals.join("|"), beforeOrder.join("|"));

    const beforeSame = await workerVersion(env, extId);
    await kickAlarm(env, extId);
    await sleep(200);
    await kickAlarm(env, extId);
    await sleep(800);
    const enabledSame = await extensionEnabled(env, helperSid, extId);
    const afterSame = await workerVersion(env, extId);
    let healSame = null;
    try {
      popup = await attachPopup(env, extId);
      healSame = await env.evalIn(popup.sessionId, `chrome.storage.local.get(["healVersion", "healAt"])`);
    } catch {
      healSame = { error: "popup chiuso" };
    }
    check(
      "versione uguale non ricarica",
      enabledSame && afterSame.version === man.version && beforeSame.version === man.version && !(healSame && healSame.healAt),
      JSON.stringify({ enabledSame, beforeSame, afterSame, healSame })
    );

    copyDir(EXT, tmpExt);
    bumpCopy(tmpExt, "0.4.99");
    await sleep(200);

    const stillOld = await workerVersion(env, extId);
    check("dopo i file nuovi il worker resta alla versione precedente", stillOld.version === man.version, JSON.stringify(stillOld));

    await kickAlarm(env, extId);
    await sleep(300);
    const afterFirst = await workerVersion(env, extId);
    const enabledAfterFirst = await extensionEnabled(env, helperSid, extId);
    check(
      "un solo tick non ricarica",
      enabledAfterFirst && afterFirst.version === man.version,
      JSON.stringify({ enabledAfterFirst, afterFirst })
    );

    const tReload = Date.now();
    await kickAlarm(env, extId);
    let healed = false;
    let reenabled = false;
    let lastWorker = afterFirst;
    let lastLights = [];
    while (Date.now() - tReload < 25000) {
      const enabled = await extensionEnabled(env, helperSid, extId).catch(() => false);
      if (!enabled) {
        reenabled = (await reenableIfNeeded(env, helperSid, extId)) || reenabled;
      }
      lastWorker = await workerVersion(env, extId);
      if (lastWorker.version === "0.4.99") {
        try {
          popup = await attachPopup(env, extId);
          lastLights = await env.evalIn(popup.sessionId, `(async () => {
            const tabs = await chrome.tabs.query({});
            return tabs
              .filter((t) => (t.url || "").includes("light.html"))
              .sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index))
              .map((t) => ({ url: t.url, index: t.index, pinned: Boolean(t.pinned), active: Boolean(t.active) }));
          })()`);
          if (Array.isArray(lastLights) && lastLights.length === 4) {
            const texts = [];
            for (const orig of originals) texts.push(await pageText(env, orig));
            if (texts.every((tx, i) => (tx || "").includes(PAGES[i].mark))) {
              healed = true;
              break;
            }
          }
        } catch {
          // Pagine ancora in riapertura.
        }
      }
      await sleep(250);
    }
    check("due tick ricaricano il worker", lastWorker.version === "0.4.99", JSON.stringify(lastWorker) + " reenabled=" + reenabled);
    const afterOrder = (lastLights || []).map((t) => originalOf(t.url));
    const unique = new Set(afterOrder);
    check("quattro copie una volta ciascuna", lastLights.length === 4 && unique.size === 4, JSON.stringify(afterOrder));
    check("stesso ordine", afterOrder.join("|") === originals.join("|"), afterOrder.join("|") + " vs " + originals.join("|"));
    check("copia fissata ancora fissata", lastLights.some((t) => t.pinned && originalOf(t.url) === originals[0]), JSON.stringify(lastLights));
    const texts = [];
    for (const orig of originals) texts.push(await pageText(env, orig));
    check("copie con testo", lastLights.length === 4 && texts.every((tx, i) => (tx || "").includes(PAGES[i].mark)), texts.map((t) => String(t).slice(0, 40)).join(" | "));
    check("aggiornamento da allarme completo", healed, "elapsed=" + (Date.now() - tReload));

    check("tempo sotto un minuto", Date.now() - started < 60000, String(Date.now() - started) + " ms");
  } catch (err) {
    failed += 1;
    console.log("FAIL eccezione — " + (err && err.stack ? err.stack.split("\n")[0] : err));
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    if (server) try { server.close(); } catch {}
    if (tmpExt) try { fs.rmSync(tmpExt, { recursive: true, force: true }); } catch {}
    console.log((failed ? "FAILED" : "OK") + " " + failed + " in " + (Date.now() - started) + " ms");
    process.exit(failed ? 1 : 0);
  }
})();
