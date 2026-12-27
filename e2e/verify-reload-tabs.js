// Ricarica con vere schede superstiti, in finestre separate dall'helper.
const http = require("http");
const path = require("path");
const { startChrome, sleep } = require("./harness");

const HELPER = path.join(__dirname, "reload-helper");
const isNewTab = (tab) => ["chrome://newtab/", "chrome://new-tab-page/"].includes(tab.url);
const TEXT = "Questo articolo contiene abbastanza testo da essere letto direttamente come pagina HTML. ".repeat(8);
let activeEnv = null;

async function verify(kind, base) {
  const env = await startChrome("cartavelina-reload-tabs-");
  activeEnv = env;
  try {
    const { id: helperId } = await env.cdp("Extensions.loadUnpacked", { path: HELPER });
    const wakeUrl = "chrome-extension://" + helperId + "/wake.html";
    const popupUrl = "chrome-extension://" + env.extId + "/popup.html";
    const lightPrefix = "chrome-extension://" + env.extId + "/light.html";
    const idleUrl = "chrome-extension://" + env.extId + "/idle.html";
    const isLight = (tab) => tab.url?.startsWith(lightPrefix + "#");
    const site = base + "/site";

    await env.pop("chrome.storage.local.set({ auto: false })");
    await env.swEval("restoreAndSyncLightTabs().then(async () => { while (restartOrphanWindowOpen) await sleep(100); })");
    const setup = await env.pop(`(async () => {
      const current = await chrome.windows.getCurrent();
      const helper = await chrome.windows.create({ url: ${JSON.stringify(wakeUrl)}, focused: false });
      await chrome.windows.update(current.id, { focused: true });
      const oldTabs = (await chrome.tabs.query({ windowId: current.id })).map((t) => t.id);
      const create = (url, pinned) => chrome.tabs.create({ url, pinned, windowId: current.id, active: false });
      const kind = ${JSON.stringify(kind)};
      const user = kind === "b" ? await create("chrome://newtab/", true) :
        kind === "c" ? await create(${JSON.stringify(site)}, true) : null;
      const lights = [];
      if (kind !== "d") {
        for (const [index, name] of ["first", "second"].entries()) {
          const token = String(index + 1).repeat(32);
          const url = ${JSON.stringify(lightPrefix)} + "#" + token + "&u=" +
            encodeURIComponent(${JSON.stringify(base)} + "/" + name);
          lights.push(await create(url, index === 0));
        }
      }
      return { windowId: current.id, helperWindowId: helper.id, oldTabs, user: user?.id, lights: lights.map((t) => t.id) };
    })()`);

    let worker = null;
    if (kind === "c" || kind === "d") {
      worker = await env.swEval("ensureWorkerTab()");
      const saved = await env.pop(`(async () => {
        if (${kind === "c"}) await chrome.tabs.update(${worker}, { url: ${JSON.stringify(site)} });
        const tab = await chrome.tabs.get(${worker});
        return { mirrored: (await chrome.storage.local.get("workerTabLast")).workerTabLast,
          stored: (await chrome.storage.session.get("appWorkerTab")).appWorkerTab,
          windowId: tab.windowId, pinned: tab.pinned };
      })()`);
      if (saved.mirrored !== worker || saved.stored !== worker || saved.windowId !== setup.windowId || !saved.pinned) {
        throw new Error("scheda di lavoro non registrata — " + JSON.stringify(saved));
      }
    }

    const before = await env.pop(`(async () => {
      const ids = ${JSON.stringify(setup.lights)};
      const worker = ${JSON.stringify(worker)};
      for (let i = 0; i < 50; i++) {
        const list = (await chrome.storage.local.get("openLightTabs")).openLightTabs || [];
        const tab = worker && await chrome.tabs.get(worker);
        if (ids.every((id) => list.some((item) => item.tabId === id)) &&
            (!tab || (tab.status === "complete" && tab.url === ${JSON.stringify(kind === "c" ? site : idleUrl)}))) {
          return true;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    })()`);
    if (!before) throw new Error("schede non pronte per la ricarica");

    const helperPage = await env.attachPage((url) => url === wakeUrl);
    const helper = (expr) => env.evalIn(helperPage.sessionId, expr);
    // Da qui il popup è chiuso e l'helper resta nella sua finestra.
    const disabled = await helper(`(async () => {
      await chrome.tabs.remove(${JSON.stringify(setup.oldTabs)});
      const tabs = () => chrome.tabs.query({ windowId: ${setup.windowId} });
      const before = await tabs();
      await chrome.management.setEnabled(${JSON.stringify(env.extId)}, false);
      await new Promise((r) => setTimeout(r, 400));
      const after = await tabs().catch(() => []);
      await chrome.management.setEnabled(${JSON.stringify(env.extId)}, true);
      await chrome.tabs.create({ windowId: ${setup.helperWindowId}, url: ${JSON.stringify(popupUrl)} });
      const details = (t) => ({ id: t.id, index: t.index, pinned: t.pinned });
      return { before: before.map(details), after: after.map(details) };
    })()`);

    await sleep(4300);
    const popup = await env.attachPage((url) => url === popupUrl);
    const tabs = await env.evalIn(popup.sessionId, `chrome.tabs.query({ windowId: ${setup.windowId} })
      .then((tabs) => tabs.map(({ id, url, pinned, index }) => ({ id, url, pinned, index })))`).catch(() => []);
    const lights = tabs.filter(isLight);
    const newTabs = tabs.filter(isNewTab);
    const first = tabs.find((t) => t.index === 0);
    const user = tabs.find((t) => t.id === setup.user);
    const workerTab = tabs.find((t) => t.id === worker);
    const survivor = kind === "a" ? setup.lights[0] : worker;
    const keptWhenDisabled = disabled.before[0]?.id === survivor &&
      disabled.after.length === 1 && disabled.after[0].id === survivor && disabled.after[0].pinned;
    const originals = lights.map((t) => decodeURIComponent(t.url.split("&u=")[1]));
    const bothCopies = lights.length === 2 && [base + "/first", base + "/second"].every((url) => originals.includes(url));
    const passed = {
      a: disabled.before.length === 2 && keptWhenDisabled && bothCopies && tabs.length === 2 && first?.id === setup.lights[0] &&
        first.pinned && lights.some((t) => t.index === 1 && !t.pinned) && newTabs.length === 0,
      b: bothCopies && user && user.pinned && isNewTab(user) && newTabs.length === 1,
      c: bothCopies && disabled.after.some((t) => t.id === worker && t.pinned) &&
        user?.url === site && user.pinned && tabs.filter((t) => t.pinned && /^https?:/.test(t.url)).length === 1 &&
        (!workerTab || workerTab.url === idleUrl),
      d: disabled.before.length === 1 && keptWhenDisabled && tabs.length === 1 && workerTab?.url === idleUrl &&
        workerTab.pinned && workerTab.index === 0 && newTabs.length === 0,
    };
    return { ok: Boolean(passed[kind]), disabled, tabs };
  } finally {
    env.cleanup();
    activeEnv = null;
  }
}

(async () => {
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><title>Sito di prova</title><main><h1>Sito di prova</h1><p>${TEXT}</p></main>`);
  });
  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    if (activeEnv) activeEnv.cleanup();
    process.exit(1);
  }, 59000);
  let failed = 0;
  try {
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    for (const [kind, name] of Object.entries({
      a: "due copie, prima fissata nella stessa scheda, nessuna nuova scheda",
      b: "la scheda nuova dell'utente resta",
      c: "la scheda di lavoro lascia il sito, la scheda fissata dell'utente resta",
      d: "la scheda di lavoro superstite torna alla pagina di lavoro e la finestra resta",
    })) {
      try {
        const { ok, ...detail } = await verify(kind, base);
        if (!ok) failed++;
        console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " — " + JSON.stringify(detail)));
      } catch (err) {
        failed++;
        console.log("FAIL " + name + " — " + err.message);
      }
    }
  } catch (err) {
    failed++;
    console.log("FAIL esecuzione — " + err.message);
  } finally {
    clearTimeout(killer);
    server.close();
  }
  console.log(failed ? "FAILED " + failed : "ALL PASS");
  if (failed) process.exitCode = 1;
})();
