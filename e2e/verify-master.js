// Interruttore principale: spegne Cartavelina, riapre i siti veri, poi li rialleggerisce.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { startChrome, sleep, EXT } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const HTML_PATHS = ["/html1", "/html2", "/html3"];
const APP_PATHS = ["/app1", "/app2", "/app3"];
const PATHS = [...HTML_PATHS, ...APP_PATHS];
const MARKERS = {
  "/html1": "testo-html-uno-xyz",
  "/html2": "testo-html-due-xyz",
  "/html3": "testo-html-tre-xyz",
  "/app1": "testo-app-uno-xyz",
  "/app2": "testo-app-due-xyz",
  "/app3": "testo-app-tre-xyz",
};

function startServer() {
  const hits = [];
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    hits.push({ url, t: Date.now() });
    const html = (title, body) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`);
    };
    if (url === "/keep") {
      return html("Custode", `<main><h1>Custode</h1><p>${TEXT}</p></main>`);
    }
    if (HTML_PATHS.includes(url)) {
      const mark = MARKERS[url];
      return html("HTML " + url.slice(1), `<main><h1>HTML ${url.slice(1)}</h1><p>${TEXT}</p><p>${mark}</p></main>`);
    }
    if (APP_PATHS.includes(url)) {
      const mark = MARKERS[url];
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>App ${url.slice(1)}</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const h = document.createElement("h1"); h.textContent = "App ${url.slice(1)}";
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " ${mark}";
m.append(h, p); document.getElementById("root").append(m);
</script>`);
      return;
    }
    if (url === "/pixel.png") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAAAQBJRU5ErkJggg==", "base64"));
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, hits })));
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

  const stopWorker = async () => {
    try { await env.cdp("ServiceWorker.enable"); } catch {}
    try { await env.cdp("ServiceWorker.stopAllWorkers"); } catch {}
    const infos = (await env.cdp("Target.getTargets")).targetInfos || [];
    const sw = infos.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(env.extId));
    if (sw) {
      try { await env.cdp("Target.closeTarget", { targetId: sw.targetId }); } catch {}
    }
    await sleep(250);
  };

  try {
    const man = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
    srv = await startServer();
    const base = "http://127.0.0.1:" + srv.server.address().port;
    env = await startChrome("ramsaver-master-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    const ver = await env.pop("chrome.runtime.sendMessage({ cmd: 'worker_version' })");
    check("WORKER_VERSION uguale al manifest", ver && ver.version === man.version, JSON.stringify(ver) + " vs " + man.version);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1, minutes: 5 })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 5000, gapMs: 0 })");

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
      const keeper = await chrome.tabs.create({ url: ${JSON.stringify(base + "/keep")}, active: true });
      await waitComplete(keeper.id);
      const lights = [];
      for (const p of ${JSON.stringify(PATHS)}) {
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + p, active: false });
        await waitComplete(tab.id);
        await pause(p.startsWith("/app") ? 250 : 80);
        if (p === "/html1") await chrome.tabs.update(tab.id, { pinned: true });
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        const one = (res && res.results && res.results[0]) || {};
        if (!one.ok) return { ok: false, path: p, one };
        const light = await chrome.tabs.get(one.id);
        lights.push({ path: p, id: light.id, url: light.url, index: light.index, pinned: Boolean(light.pinned) });
      }
      await chrome.tabs.update(keeper.id, { active: true });
      const active = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      const ordered = (await chrome.tabs.query({})).filter((t) => (t.url || "").includes("light.html")).sort((a, b) => a.index - b.index);
      return { ok: true, keeper: keeper.id, activeId: active && active.id, lights, order: ordered.map((t) => t.index) };
    })()`);
    check("sei copie leggere, una fissata", setup && setup.ok && setup.lights && setup.lights.length === 6 && setup.lights.some((t) => t.pinned), JSON.stringify(setup || {}));
    if (!(setup && setup.ok)) throw new Error("copie leggere non create");
    const keeperId = setup.keeper;

    await env.swEval("runAppRound()");
    await sleep(400);
    const workerBefore = await env.pop(`chrome.tabs.query({}).then((tabs) => tabs.some((t) => (t.url || "").includes("idle.html")))`);
    check("scheda di lavoro presente con le app", workerBefore === true, String(workerBefore));

    const uiOn = await env.pop(`(() => {
      const b = document.getElementById("master");
      return {
        text: b ? b.textContent : "",
        offLine: (document.getElementById("master-off") || {}).textContent || "",
        offHidden: !document.getElementById("master-off") || document.getElementById("master-off").hidden,
      };
    })()`);
    check("popup acceso: Spegni Cartavelina", uiOn && uiOn.text === "Spegni Cartavelina", JSON.stringify(uiOn || {}));

    const twice = env.pop(`Promise.all([
      chrome.runtime.sendMessage({ cmd: "master_off" }),
      chrome.runtime.sendMessage({ cmd: "master_off" }),
    ])`);
    const offWait = Date.now() + 20000;
    let afterOff = null;
    while (Date.now() < offWait) {
      afterOff = await env.pop(`(async () => {
        const tabs = await chrome.tabs.query({});
        const st = await chrome.storage.local.get(["masterOff", "masterTabs"]);
        const lights = tabs.filter((t) => (t.url || "").includes("light.html"));
        const worker = tabs.filter((t) => (t.url || "").includes("idle.html"));
        const originals = ${JSON.stringify(PATHS)}.map((p) => {
          const url = ${JSON.stringify(base)} + p;
          const hits = tabs.filter((t) => t.url === url);
          return { path: p, count: hits.length, tab: hits[0] ? { id: hits[0].id, index: hits[0].index, pinned: hits[0].pinned, discarded: hits[0].discarded, status: hits[0].status, url: hits[0].url } : null };
        });
        const active = tabs.find((t) => t.active && t.id !== undefined && !(t.url || "").includes("popup.html") && !(t.url || "").includes("idle.html"));
        const keeper = tabs.find((t) => t.id === ${keeperId});
        return { st, lights: lights.length, worker: worker.length, originals, activeId: keeper && keeper.active ? keeper.id : (active && active.id), keeperActive: Boolean(keeper && keeper.active), tabCount: tabs.length };
      })()`);
      if (afterOff && afterOff.st && afterOff.st.masterOff === true && afterOff.lights === 0 && afterOff.originals.every((r) => r.count === 1 && r.tab && r.tab.status === "complete" && !r.tab.discarded)) break;
      await sleep(200);
    }
    await twice.catch(() => null);
    check("masterOff salvato", afterOff && afterOff.st && afterOff.st.masterOff === true, JSON.stringify(afterOff && afterOff.st));
    check(
      "sei originali caricati una volta ciascuno",
      afterOff && afterOff.originals && afterOff.originals.every((r) => r.count === 1 && r.tab && !r.tab.discarded && r.tab.status === "complete"),
      JSON.stringify(afterOff && afterOff.originals)
    );
    const orderAfter = afterOff && afterOff.originals ? afterOff.originals.map((r) => r.tab && r.tab.index) : [];
    check(
      "stesso ordine delle copie",
      orderAfter.length === 6 && orderAfter.every((idx, i) => i === 0 || idx > orderAfter[i - 1]),
      JSON.stringify({ before: setup.order, after: orderAfter })
    );
    check("scheda fissata resta fissata", afterOff && afterOff.originals[0] && afterOff.originals[0].tab && afterOff.originals[0].tab.pinned === true, JSON.stringify(afterOff && afterOff.originals[0]));
    check("nessuna pagina leggera", afterOff && afterOff.lights === 0, String(afterOff && afterOff.lights));
    check("nessuna scheda di lavoro", afterOff && afterOff.worker === 0, String(afterOff && afterOff.worker));
    check("scheda attiva invariata", afterOff && afterOff.keeperActive === true, JSON.stringify(afterOff || {}));
    check("nessun duplicato: una sola scheda per sito", afterOff && afterOff.originals.every((r) => r.count === 1), JSON.stringify(afterOff && afterOff.originals.map((r) => r.count)));

    await env.pop("load()");
    const uiOff = await env.pop(`(() => {
      const b = document.getElementById("master");
      const line = document.getElementById("master-off");
      const others = document.getElementById("others");
      const auto = document.getElementById("auto");
      const minutes = document.getElementById("minutes");
      const refresh = document.getElementById("refresh");
      const wake = document.getElementById("wake");
      return {
        text: b ? b.textContent : "",
        offLine: line ? line.textContent : "",
        offHidden: line ? line.hidden : true,
        othersDisabled: others ? others.disabled : false,
        autoDisabled: auto ? auto.disabled : false,
        minutesDisabled: minutes ? minutes.disabled : false,
        refreshDisabled: refresh ? refresh.disabled : false,
        wakeDisabled: wake ? wake.disabled : false,
      };
    })()`);
    check("popup spento: Riaccendi Cartavelina", uiOff && uiOff.text === "Riaccendi Cartavelina", JSON.stringify(uiOff || {}));
    check("riga siti aperti per davvero", uiOff && uiOff.offHidden === false && uiOff.offLine === "Cartavelina è spenta: i siti sono aperti per davvero.", JSON.stringify(uiOff || {}));
    check("altri controlli disabilitati", uiOff && uiOff.othersDisabled && uiOff.autoDisabled && uiOff.minutesDisabled && uiOff.refreshDisabled && uiOff.wakeDisabled, JSON.stringify(uiOff || {}));
    const badge = await env.pop(`chrome.action.getBadgeText({})`);
    check("badge OFF", badge === "OFF", String(badge));

    const hitsAtOff = srv.hits.length;
    const silentUntil = Date.now() + 15000;
    while (Date.now() < silentUntil) {
      try { await env.swEval("kickRefreshAlarm()"); } catch {}
      try { await env.swEval("autoTick()"); } catch {}
      try { await env.swEval("runAppRound()"); } catch {}
      await sleep(700);
    }
    const hitsLater = srv.hits.slice(hitsAtOff);
    const siteHits = hitsLater.filter((h) => PATHS.includes(h.url) || h.url === "/keep");
    check("nessuna richiesta al server locale in 15 s", siteHits.length === 0, JSON.stringify(siteHits.slice(0, 8)));
    const stillOff = await env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const st = await chrome.storage.local.get(["masterOff"]);
      return {
        masterOff: st.masterOff === true,
        lights: tabs.filter((t) => (t.url || "").includes("light.html")).length,
        worker: tabs.filter((t) => (t.url || "").includes("idle.html")).length,
        originals: ${JSON.stringify(PATHS)}.filter((p) => tabs.some((t) => t.url === ${JSON.stringify(base)} + p)).length,
        keeperActive: tabs.some((t) => t.id === ${keeperId} && t.active),
      };
    })()`);
    check("dopo 15 s resta spento e i siti restano aperti", stillOff && stillOff.masterOff && stillOff.lights === 0 && stillOff.worker === 0 && stillOff.originals === 6 && stillOff.keeperActive, JSON.stringify(stillOff || {}));

    await stopWorker();
    await env.pop("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
    await sleep(600);
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 5000, gapMs: 0 })");
    const afterSw = await env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const st = await chrome.storage.local.get(["masterOff", "masterTabs"]);
      return {
        masterOff: st.masterOff === true,
        masterTabs: Array.isArray(st.masterTabs) ? st.masterTabs.length : -1,
        lights: tabs.filter((t) => (t.url || "").includes("light.html")).length,
        originals: ${JSON.stringify(PATHS)}.filter((p) => tabs.some((t) => t.url === ${JSON.stringify(base)} + p)).length,
        keeperActive: tabs.some((t) => t.id === ${keeperId} && t.active),
      };
    })()`);
    check("stato spento dopo riavvio del worker", afterSw && afterSw.masterOff && afterSw.lights === 0 && afterSw.originals === 6 && afterSw.keeperActive, JSON.stringify(afterSw || {}));

    await env.pop("chrome.storage.local.set({ auto: true, minutes: 5, refreshMinutes: 1 })");
    const onResp = env.pop(`chrome.runtime.sendMessage({ cmd: "master_on" })`);
    const onDeadline = Date.now() + 30000;
    let lightsOn = [];
    while (Date.now() < onDeadline) {
      lightsOn = await env.pop(`(async () => {
        const tabs = await chrome.tabs.query({});
        return ${JSON.stringify(PATHS)}.map((p) => {
          const needle = encodeURIComponent(${JSON.stringify(base)} + p);
          const t = tabs.find((tab) => (tab.url || "").includes("light.html") && (tab.url || "").includes(needle));
          return t ? { path: p, id: t.id, discarded: t.discarded, status: t.status, url: t.url } : { path: p, missing: true };
        });
      })()`);
      if (lightsOn.every((r) => r && !r.missing)) break;
      await sleep(250);
    }
    await onResp.catch(() => null);
    check("sei copie leggere entro 30 s", lightsOn.length === 6 && lightsOn.every((r) => r && !r.missing), JSON.stringify(lightsOn));

    const readPageText = async (pathName) => {
      const needle = encodeURIComponent(base + pathName);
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
    const texts = [];
    const textDeadline = Math.min(onDeadline, Date.now() + 4000);
    while (Date.now() < textDeadline) {
      texts.length = 0;
      for (const p of PATHS) texts.push({ path: p, text: await readPageText(p) });
      if (texts.every((row) => new RegExp(MARKERS[row.path]).test(row.text || ""))) break;
      try { await env.swEval("runAppRound()"); } catch {}
      await sleep(200);
    }
    check(
      "le sei copie hanno di nuovo il testo",
      texts.every((row) => new RegExp(MARKERS[row.path]).test(row.text || "")),
      JSON.stringify(texts.map((r) => ({ path: r.path, snippet: String(r.text || "").slice(-40) })))
    );

    const hitsBeforeUpdate = srv.hits.length;
    try { await env.swEval("setAppTiming({ stableMs: 200, maxMs: 5000, gapMs: 0 })"); } catch {}
    try { await env.swEval("runAppRound()"); } catch {}
    await sleep(600);
    const updateHits = srv.hits.slice(hitsBeforeUpdate).filter((h) => APP_PATHS.includes(h.url));
    check("gli aggiornamenti ripartono", updateHits.length > 0, JSON.stringify(updateHits.slice(0, 6)));

    const stOn = await env.pop(`chrome.storage.local.get(["masterOff", "masterTabs"])`);
    check("masterOff falso e masterTabs svuotato", stOn && stOn.masterOff !== true && (!stOn.masterTabs || stOn.masterTabs.length === 0), JSON.stringify(stOn || {}));
    const keeperEnd = await env.pop(`chrome.tabs.get(${keeperId})`);
    check("custode ancora attivo dopo la riaccensione", keeperEnd && keeperEnd.active, JSON.stringify(keeperEnd || {}));

    await env.pop("load()");
    const uiOnAgain = await env.pop(`(document.getElementById("master") || {}).textContent || ""`);
    check("popup di nuovo Spegni Cartavelina", uiOnAgain === "Spegni Cartavelina", String(uiOnAgain));

    const sameUrl = base + "/html1";
    const dupSetup = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const waitComplete = async (id) => {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id);
          if (t.status === "complete") return t;
          await pause(100);
        }
        return chrome.tabs.get(id);
      };
      const userTab = await chrome.tabs.create({ url: ${JSON.stringify(sameUrl)}, active: false });
      await waitComplete(userTab.id);
      const userIndex = (await chrome.tabs.get(userTab.id)).index;
      const workerBefore = (await chrome.tabs.query({})).some((t) => (t.url || "").includes("idle.html") && t.index < userIndex);
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(sameUrl)}, active: false });
      await waitComplete(tab.id);
      await pause(80);
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return { ok: false, one };
      await chrome.tabs.update(${keeperId}, { active: true });
      const lights = (await chrome.tabs.query({})).filter((t) => (t.url || "").includes("light.html") && (t.url || "").includes(encodeURIComponent(${JSON.stringify(sameUrl)})));
      return { ok: lights.length === 2, userId: userTab.id, userIndex, workerBefore, copies: lights.map((t) => t.id) };
    })()`);
    check("due copie dello stesso indirizzo e la scheda già aperta", dupSetup && dupSetup.ok && dupSetup.copies && dupSetup.copies.length === 2, JSON.stringify(dupSetup || {}));
    if (dupSetup && dupSetup.ok) {
      await env.pop(`chrome.runtime.sendMessage({ cmd: "master_off" })`);
      const offDupDeadline = Date.now() + 10000;
      let afterDupOff = null;
      while (Date.now() < offDupDeadline) {
        afterDupOff = await env.pop(`(async () => {
          const tabs = await chrome.tabs.query({});
          const same = tabs.filter((t) => t.url === ${JSON.stringify(sameUrl)});
          const user = tabs.find((t) => t.id === ${dupSetup.userId});
          const lights = tabs.filter((t) => (t.url || "").includes("light.html"));
          const st = await chrome.storage.local.get(["masterOff", "masterTabs"]);
          return {
            same: same.map((t) => ({ id: t.id, index: t.index })),
            user: user ? { id: user.id, index: user.index, url: user.url } : null,
            lights: lights.length,
            masterOff: st.masterOff === true,
            tabIds: Array.isArray(st.masterTabs) ? st.masterTabs.map((r) => r && r.tabId) : [],
          };
        })()`);
        if (afterDupOff && afterDupOff.masterOff && afterDupOff.lights === 0 && afterDupOff.same && afterDupOff.same.length === 3) break;
        await sleep(150);
      }
      check(
        "dopo lo spegnimento tre schede vere dello stesso indirizzo",
        afterDupOff && afterDupOff.same && afterDupOff.same.length === 3,
        JSON.stringify(afterDupOff || {})
      );
      check(
        "la scheda dell'utente non si è spostata",
        afterDupOff && afterDupOff.user && afterDupOff.user.id === dupSetup.userId && afterDupOff.user.index === dupSetup.userIndex - (dupSetup.workerBefore ? 1 : 0),
        JSON.stringify({ before: dupSetup, after: afterDupOff })
      );
      const dupIds = afterDupOff && afterDupOff.tabIds ? afterDupOff.tabIds.filter((id) => typeof id === "number") : [];
      check("due record non puntano alla stessa scheda", dupIds.length >= 2 && dupIds.length === new Set(dupIds).size, JSON.stringify(dupIds));

      await env.pop(`chrome.runtime.sendMessage({ cmd: "master_on" })`);
      const onDupDeadline = Date.now() + 10000;
      let afterDupOn = null;
      while (Date.now() < onDupDeadline) {
        afterDupOn = await env.pop(`(async () => {
          const tabs = await chrome.tabs.query({});
          const needle = encodeURIComponent(${JSON.stringify(sameUrl)});
          const copies = tabs.filter((t) => (t.url || "").includes("light.html") && (t.url || "").includes(needle));
          const user = tabs.find((t) => t.id === ${dupSetup.userId});
          const st = await chrome.storage.local.get(["masterOff"]);
          return {
            copies: copies.length,
            user: user ? { id: user.id, url: user.url, light: (user.url || "").includes("light.html") } : null,
            masterOff: st.masterOff === true,
          };
        })()`);
        if (afterDupOn && afterDupOn.masterOff !== true && afterDupOn.copies === 2 && afterDupOn.user && afterDupOn.user.url === sameUrl) break;
        await sleep(150);
      }
      check("dopo la riaccensione due copie", afterDupOn && afterDupOn.copies === 2, JSON.stringify(afterDupOn || {}));
      check(
        "la scheda dell'utente resta reale",
        afterDupOn && afterDupOn.user && afterDupOn.user.id === dupSetup.userId && afterDupOn.user.url === sameUrl && afterDupOn.user.light !== true,
        JSON.stringify(afterDupOn || {})
      );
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
