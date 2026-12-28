// La copia riapre il sito senza tenere una seconda scheda sulla stessa origine.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

async function startServer() {
  let nextId = 0;
  let holdNext = false;
  let news = "prima-lettura";
  const ready = [];
  const overlaps = new Set();
  const holds = new Map();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const id = Number(url.searchParams.get("id"));
    if (url.pathname === "/hold.js") {
      holds.set(id, res);
      res.on("close", () => holds.delete(id));
      return;
    }
    if (url.pathname === "/ready") ready.push(id);
    if (url.pathname === "/overlap") overlaps.add(id);
    if (url.pathname !== "/app") {
      res.writeHead(204).end();
      return;
    }
    const pageId = ++nextId;
    const hold = holdNext && req.headers["sec-fetch-dest"] === "document";
    if (hold) holdNext = false;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(`<!doctype html><meta charset="utf-8"><title>App di prova</title>
<div id="root"></div>
<script>
const main = document.createElement("main");
const p = document.createElement("p");
p.textContent = ${JSON.stringify(TEXT + news)};
main.append(p);
document.getElementById("root").append(main);
const id = ${pageId};
const channel = new BroadcastChannel("app-singola");
channel.onmessage = ({ data }) => {
  if (data.probe) channel.postMessage({ reply: data.probe });
  if (data.reply === id && !document.getElementById("overlap")) {
    const warning = document.createElement("p");
    warning.id = "overlap";
    warning.textContent = "APERTA ALTROVE";
    main.append(warning);
    navigator.sendBeacon("/overlap?id=" + id);
  }
};
channel.postMessage({ probe: id });
navigator.sendBeacon("/ready?id=" + id);
</script>
${hold ? `<script src="/hold.js?id=${pageId}"></script>` : ""}`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: "http://127.0.0.1:" + server.address().port + "/app",
    ready,
    overlaps,
    holds,
    holdNext: () => { holdNext = true; },
    setNews: (value) => { news = value; },
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

async function waitFor(fn, ms) {
  const started = Date.now();
  do {
    const value = await fn();
    if (value) return value;
    await sleep(50);
  } while (Date.now() - started < ms);
  return null;
}

(async () => {
  let env;
  let single;
  let other;
  let failed = 0;
  const check = (name, ok, detail) => {
    if (!ok) failed++;
    console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
  };
  const cleanup = () => {
    if (env) env.cleanup();
    if (single) single.close();
    if (other) other.close();
  };
  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    cleanup();
    process.exit(1);
  }, 59000);

  try {
    single = await startServer();
    other = await startServer();
    env = await startChrome("ramsaver-single-");
    await env.pop("chrome.storage.local.set({ auto: false, wakeOnVisit: false, refreshMinutes: 0 })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 8000, gapMs: 0, readyMs: 400 })");

    const message = (msg) => env.pop(`chrome.runtime.sendMessage(${JSON.stringify(msg)})`);
    const lighten = async (id) => {
      const result = await message({ cmd: "lighten", tabIds: [id] });
      const light = result.results[0];
      if (!light.ok) throw new Error("Copia non creata: " + light.reason);
      return light.id;
    };
    const copy = async (url) => {
      const tab = await env.pop(`chrome.tabs.create({ url: ${JSON.stringify(url)}, active: false })`);
      const loaded = await waitFor(() => env.pop(`chrome.tabs.get(${tab.id}).then((t) => t.status === "complete")`), 4000);
      if (!loaded) throw new Error("App di prova non caricata");
      return lighten(tab.id);
    };

    const singleLight = await copy(single.url);
    const otherLight = await copy(other.url);
    single.holdNext();
    other.setNews("seconda-lettura");
    const round = env.swEval("runAppRound()");
    const visiting = await waitFor(() => single.ready.find((id) => single.holds.has(id)), 5000);
    if (!visiting) throw new Error("Visita alla prima app non avviata");

    const visit = env.swEval(`appVisitByTab.get(${singleLight})`);
    const started = Date.now();
    const restored = await message({ cmd: "restore", tabId: singleLight });
    const reopened = await waitFor(() => single.ready.find((id) => id > visiting), Math.max(0, 3000 - (Date.now() - started)));
    const elapsed = Date.now() - started;
    await sleep(400);
    check("il sito si apre entro 3 s", restored && restored.ok && reopened && elapsed < 3000, elapsed + " ms");
    check("il sito non rileva altre schede", reopened && !single.overlaps.has(reopened));

    const interrupted = await visit;
    check("la visita interrotta è saltata", interrupted && interrupted.skipped === true, JSON.stringify(interrupted));
    const pace = await env.swEval(`readMap(APP_PACE_KEY).then((map) => map[${JSON.stringify(single.url)}] || null)`);
    check("nessun fallimento per la visita interrotta", !pace || !pace.at, JSON.stringify(pace));

    const refreshed = await round;
    const otherResult = (refreshed.results || []).find((item) => item.url === other.url);
    const otherPage = await env.attachPage((url) => url.includes("light.html") && url.includes(encodeURIComponent(other.url)));
    const otherText = otherPage && await env.evalIn(otherPage.sessionId, "document.body.textContent");
    check("l'altra app in coda viene letta", otherResult && otherResult.ok && /seconda-lettura/.test(otherText || ""));

    const newLight = await lighten(restored.id);
    other.holdNext();
    other.setNews("terza-lettura");
    const otherVisit = env.swEval(`refreshOneAppNow(${otherLight}, true)`);
    const otherVisiting = await waitFor(() => other.ready.find((id) => other.holds.has(id)), 5000);
    if (!otherVisiting) throw new Error("Visita all'altra origine non avviata");

    const reopenedOther = await message({ cmd: "restore", tabId: newLight });
    const pending = other.holds.get(otherVisiting);
    check("il ripristino lascia l'altra origine in visita", reopenedOther && reopenedOther.ok && pending);
    if (pending) pending.writeHead(200, { "content-type": "text/javascript" }).end("");
    const otherFinished = await otherVisit;
    check("la visita all'altra origine finisce", otherFinished && otherFinished.ok && /terza-lettura/.test(JSON.stringify(otherFinished.extraction)));
  } catch (err) {
    check("esecuzione", false, err.message);
  } finally {
    clearTimeout(killer);
    cleanup();
  }
  if (failed) {
    console.log("FAILED " + failed);
    process.exitCode = 1;
  } else console.log("ALL PASS");
})();
