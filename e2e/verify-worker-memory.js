// Quattro app pesanti su host diversi: dopo il giro la memoria torna vicina al valore iniziale
// e in ogni momento c'è al massimo un processo app sopra 60 MB.
const http = require("http");
const fs = require("fs");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(4);
const HOSTS = ["a.localhost", "b.localhost", "c.localhost", "d.localhost"];
const MARKS = {
  "a.localhost": "marca-app-a-xyz",
  "b.localhost": "marca-app-b-xyz",
  "c.localhost": "marca-app-c-xyz",
  "d.localhost": "marca-app-d-xyz",
};
const APP_MB = 60;
const SLACK_MB = 80;
const HEAVY_MB = 60;

function startServer() {
  const news = {};
  for (const h of HOSTS) news[h] = "giro-uno";
  const server = http.createServer((req, res) => {
    const host = String(req.headers.host || "").split(":")[0];
    const url = req.url.split("?")[0];
    if (!HOSTS.includes(host) || url !== "/") {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("no");
      return;
    }
    const mark = MARKS[host];
    const label = news[host];
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="utf-8"><title>App ${host}</title>
<div id="root"></div>
<script>
const hold = new Uint8Array(${APP_MB} * 1024 * 1024);
for (let i = 0; i < hold.length; i += 4096) hold[i] = 1;
window.__hold = hold;
const m = document.createElement("main");
const h = document.createElement("h1"); h.textContent = "App ${host}";
const p = document.createElement("p");
p.textContent = ${JSON.stringify(TEXT)} + " " + ${JSON.stringify(mark)} + " " + ${JSON.stringify(label)};
m.append(h, p);
document.getElementById("root").append(m);
</script>`);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      server,
      setNews: (v) => { for (const h of HOSTS) news[h] = v; },
    }));
  });
}

function pssKbOfPid(pid) {
  try {
    const rollup = fs.readFileSync("/proc/" + pid + "/smaps_rollup", "utf8");
    const m = /^Pss:\s+(\d+)\s+kB/m.exec(rollup);
    if (m) return Number(m[1]);
  } catch {
    // Senza smaps si usa la RSS.
  }
  try {
    const status = fs.readFileSync("/proc/" + pid + "/status", "utf8");
    const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(status);
    return m ? Number(m[1]) : 0;
  } catch {
    return 0;
  }
}

function chromeProcs(profileDir) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync("/proc"); } catch { return out; }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    let cmd = "";
    try { cmd = fs.readFileSync("/proc/" + name + "/cmdline", "utf8"); } catch { continue; }
    if (!cmd.includes(profileDir)) continue;
    out.push({
      pid: Number(name),
      renderer: cmd.includes("--type=renderer"),
      pssKb: pssKbOfPid(name),
    });
  }
  return out;
}

function browserPssKb(profileDir) {
  return chromeProcs(profileDir).reduce((sum, p) => sum + p.pssKb, 0);
}

function heavyRendererCount(profileDir) {
  const cut = HEAVY_MB * 1024;
  return chromeProcs(profileDir).filter((p) => p.renderer && p.pssKb > cut).length;
}

function heavyRendererDetail(profileDir) {
  return chromeProcs(profileDir)
    .filter((p) => p.renderer)
    .map((p) => Math.round(p.pssKb / 1024))
    .sort((a, b) => b - a);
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
    const port = srv.server.address().port;
    const urls = HOSTS.map((h) => "http://" + h + ":" + port + "/");
    env = await startChrome("ramsaver-wmem-", [
      "--host-resolver-rules=MAP *.localhost 127.0.0.1",
      "--enable-precise-memory-info",
    ]);
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 5000, gapMs: 0, readyMs: 400 })");

    const setup = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const waitComplete = async (id) => {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id);
          if (t.status === "complete") return t;
          await pause(100);
        }
        return chrome.tabs.get(id);
      };
      const keeper = await chrome.tabs.create({ url: "about:blank", active: true });
      const lights = [];
      for (const url of ${JSON.stringify(urls)}) {
        const tab = await chrome.tabs.create({ url, active: false });
        await waitComplete(tab.id);
        await pause(250);
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        const one = (res && res.results && res.results[0]) || {};
        if (!one.ok) return { ok: false, url, one };
        const light = await chrome.tabs.get(one.id);
        lights.push({ url, id: light.id, lightUrl: light.url });
      }
      await chrome.tabs.update(keeper.id, { active: true });
      return { ok: true, lights };
    })()`);
    check("quattro copie app", setup && setup.ok && setup.lights && setup.lights.length === 4, JSON.stringify(setup || {}));
    if (!(setup && setup.ok)) throw new Error("copie app non create");

    const readPageText = async (original) => {
      const needle = encodeURIComponent(original);
      const infos = ((await env.cdp("Target.getTargets")).targetInfos || []);
      const t = infos.find((x) => x.type === "page" && (x.url || "").includes("light.html") && (x.url || "").includes(needle));
      if (!t) return "";
      try {
        const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
        return await env.evalIn(sessionId, `(document.body && document.body.textContent) || ""`);
      } catch {
        return "";
      }
    };

    const workerSnap = async () => env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const stored = (await chrome.storage.session.get("appWorkerTab")).appWorkerTab;
      const workers = tabs.filter((t) => {
        const u = t.url || "";
        return t.id === stored || u.includes("idle.html");
      });
      return workers.map((t) => ({
        id: t.id, pinned: Boolean(t.pinned), active: Boolean(t.active), discarded: Boolean(t.discarded), url: t.url,
      }));
    })()`);

    const waitParked = async () => {
      for (let i = 0; i < 40; i++) {
        const snap = await workerSnap();
        if (snap.length === 1 && snap[0].pinned && snap[0].active === false) return snap;
        await sleep(150);
      }
      return workerSnap();
    };

    await waitParked();
    await sleep(800);
    const beforeKb = browserPssKb(env.profileDir);
    check("memoria iniziale misurabile", beforeKb > 0, String(beforeKb) + " kB pss");

    let maxHeavy = 0;
    let watching = true;
    const watch = (async () => {
      while (watching) {
        try { maxHeavy = Math.max(maxHeavy, heavyRendererCount(env.profileDir)); } catch {}
        await sleep(80);
      }
    })();

    srv.setNews("giro-due");
    await env.swEval("runAppRound()");
    watching = false;
    await watch;
    await sleep(600);

    const afterKb = browserPssKb(env.profileDir);
    const deltaMb = (afterKb - beforeKb) / 1024;
    check(
      "dopo il giro memoria entro 80 MB",
      afterKb > 0 && afterKb - beforeKb <= SLACK_MB * 1024,
      JSON.stringify({ beforeMb: Math.round(beforeKb / 1024), afterMb: Math.round(afterKb / 1024), deltaMb: Math.round(deltaMb), renderers: heavyRendererDetail(env.profileDir) })
    );
    check("mai più di un processo app sopra 60 MB", maxHeavy <= 1, String(maxHeavy) + " " + JSON.stringify(heavyRendererDetail(env.profileDir)));

    const parked = await waitParked();
    check(
      "scheda di lavoro una, fissata, inattiva",
      parked.length === 1 && parked[0].pinned && parked[0].active === false,
      JSON.stringify(parked)
    );

    const status = await env.pop("chrome.runtime.sendMessage({ cmd: 'app_status' })");
    const bars = [];
    for (const u of urls) bars.push(await readPageText(u));
    const pausedUi = bars.some((tx) => /prossimo avvio/.test(tx || ""));
    check("aggiornamenti app non in pausa", status && status.paused === false && !pausedUi, JSON.stringify({ status, pausedUi }));

    srv.setNews("giro-tre");
    await env.swEval("setAppTiming({ gapMs: 0, stableMs: 200, maxMs: 5000 })");
    await env.swEval("runAppRound()");
    await sleep(400);
    const second = [];
    for (const u of urls) second.push(await readPageText(u));
    check(
      "secondo giro restituisce il testo",
      second.every((tx, i) => (tx || "").includes(MARKS[HOSTS[i]]) && (tx || "").includes("giro-tre")),
      second.map((t) => String(t).slice(-50)).join(" | ")
    );

    const parked2 = await waitParked();
    check(
      "dopo il secondo giro ancora una scheda di lavoro",
      parked2.length === 1 && parked2[0].pinned && parked2[0].active === false,
      JSON.stringify(parked2)
    );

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
