// Avvio Chrome headless isolato per i test. Profilo temporaneo, niente rete esterna.
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const EXT = process.env.EXT ? path.resolve(process.env.EXT) : path.resolve(__dirname, "..", "extension");
const CHROME = "/opt/google/chrome/chrome";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  if (fs.existsSync(CHROME)) return CHROME;
  for (const c of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

// opts.profileDir riapre un profilo già usato, come dopo un riavvio del browser.
async function startChrome(prefix, extraArgs, opts) {
  const chromePath = findChrome();
  if (!chromePath) throw new Error("chrome non trovato");
  const profileDir = (opts && opts.profileDir) || fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const chromeProc = spawn(
    chromePath,
    [
      "--headless=new",
      "--window-size=1200,800",
      "--no-first-run",
      "--user-data-dir=" + profileDir,
      "--remote-debugging-pipe",
      "--enable-unsafe-extension-debugging",
      ...(extraArgs || []),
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
  await sleep(300);
  // Alcune prove caricano un'estensione d'aiuto: solo verify-others prova lo spegnimento delle altre.
  await pop("chrome.storage.local.set({ stopExt: false })");
  // Le prove usano siti finti: di norma valgono tutti; opts.trial lascia la lista dell'estensione.
  if (!(opts && opts.trial)) await pop("chrome.storage.local.set({ onlySites: [] })");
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
  return { chromeProc, profileDir, cdp, extId, pop, evalIn, swEval, attachPage, cleanup, sleep };
}

// Per le prove che caricano un'estensione d'aiuto: Cartavelina non deve spegnerla.
async function leaveOthersOn(cdp, extId) {
  await sleep(500);
  const { targetId } = await cdp("Target.createTarget", { url: "chrome-extension://" + extId + "/popup.html" });
  const { sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true });
  await sleep(300);
  await cdp("Runtime.evaluate", { expression: "chrome.storage.local.set({ stopExt: false })", awaitPromise: true }, sessionId);
  await cdp("Target.closeTarget", { targetId });
}

module.exports = { leaveOthersOn, EXT, sleep, findChrome, startChrome };
