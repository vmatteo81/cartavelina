// Coda app: Gmail non si ricarica ogni minuto, visite seriali, copie vuote, spegnimento durante una visita lenta.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const APP_PATHS = ["/app1", "/app2", "/app3"];
const MAIL_PATH = "/mail";
const MARKERS = {
  "/app1": "marca-app-uno-xyz",
  "/app2": "marca-app-due-xyz",
  "/app3": "marca-app-tre-xyz",
  "/mail": "marca-posta-xyz",
};
const SLOW_MS = 6000;

function startServer() {
  const events = [];
  const inflight = [];
  let armed = false;
  let mailFail = false;
  let unread = 2;
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const dest = String(req.headers["sec-fetch-dest"] || "");
    const nav = dest === "document" || dest === "iframe";
    const slowPath = APP_PATHS.includes(url) || url === MAIL_PATH;
    const rec = nav && slowPath ? { url, start: Date.now(), end: 0, aborted: false } : null;
    if (rec) {
      events.push(rec);
      inflight.push(rec);
    }
    const finish = (aborted) => {
      if (!rec || rec.end) return;
      rec.end = Date.now();
      rec.aborted = Boolean(aborted);
      const i = inflight.indexOf(rec);
      if (i >= 0) inflight.splice(i, 1);
    };
    req.on("close", () => finish(true));
    const send = (type, body) => {
      const wait = armed && nav && slowPath ? SLOW_MS : 0;
      const timer = setTimeout(() => {
        if (res.writableEnded) return;
        res.writeHead(200, { "content-type": type });
        res.end(body);
        finish(false);
      }, wait);
      req.on("close", () => clearTimeout(timer));
    };
    if (url === "/keep") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>Custode</title><main><h1>Custode</h1><p>${TEXT}</p></main>`);
      return;
    }
    if (url === "/atom") {
      res.writeHead(200, { "content-type": "application/atom+xml; charset=utf-8" });
      res.end(`<?xml version="1.0"?><feed xmlns="http://purl.org/atom/ns#">
<title>Gmail</title><fullcount>${unread}</fullcount>
<entry><title>Oggetto uno</title><summary>Riassunto uno</summary>
<author><name>Ada</name></author><modified>2026-12-23T14:32:00Z</modified></entry>
</feed>`);
      return;
    }
    if (url === MAIL_PATH) {
      if (mailFail && nav) {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("no");
        finish(false);
        return;
      }
      return send("text/html; charset=utf-8", `<!doctype html><title>Posta</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " ${MARKERS["/mail"]}";
m.append(p); document.getElementById("root").append(m);
</script>`);
    }
    if (APP_PATHS.includes(url)) {
      const mark = MARKERS[url];
      return send("text/html; charset=utf-8", `<!doctype html><title>App ${url.slice(1)}</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const h = document.createElement("h1"); h.textContent = "App ${url.slice(1)}";
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " ${mark}";
m.append(h, p); document.getElementById("root").append(m);
</script>`);
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("no");
    finish(false);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        server,
        events,
        inflight,
        arm: () => { armed = true; },
        disarm: () => { armed = false; },
        failMail: (v) => { mailFail = Boolean(v); },
        reset: () => { events.length = 0; },
        navHits: (pathName) => events.filter((e) => e.url === pathName).length,
      });
    });
  });
}

function overlaps(events) {
  const rows = events.filter((e) => e.end);
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i];
      const b = rows[j];
      if (a.start < b.end && b.start < a.end) return { a, b };
    }
  }
  for (let i = 0; i < events.length; i++) {
    if (events[i].end) continue;
    for (let j = 0; j < events.length; j++) {
      if (i === j) continue;
      const a = events[i];
      const b = events[j];
      const aEnd = a.end || Date.now();
      const bEnd = b.end || Date.now();
      if (a.start < bEnd && b.start < aEnd) return { a, b };
    }
  }
  return null;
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
    env = await startChrome("ramsaver-queue-apps-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1, minutes: 5 })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 18000, gapMs: 0, gmailWorkerMs: 8000, readyMs: 400 })");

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
      for (const p of ${JSON.stringify([...APP_PATHS, MAIL_PATH])}) {
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + p, active: false });
        await waitComplete(tab.id);
        await pause(250);
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        const one = (res && res.results && res.results[0]) || {};
        if (!one.ok) return { ok: false, path: p, one };
        const light = await chrome.tabs.get(one.id);
        lights.push({ path: p, id: light.id, url: light.url });
      }
      await chrome.tabs.update(keeper.id, { active: true });
      return { ok: true, keeper: keeper.id, lights };
    })()`);
    check("tre app e una posta leggere", setup && setup.ok && setup.lights && setup.lights.length === 4, JSON.stringify(setup || {}));
    if (!(setup && setup.ok)) throw new Error("copie leggere non create");

    const mailLight = setup.lights.find((t) => t.path === MAIL_PATH);
    const mailPage = mailLight && mailLight.url ? await env.attachPage((u) => u === mailLight.url) : null;
    if (mailPage) {
      await env.evalIn(mailPage.sessionId, `setRefreshTiming({ jitterMs: 0, idleMs: 60000, gmailFeedUrl: ${JSON.stringify(base + "/atom")} })`);
      await env.evalIn(mailPage.sessionId, "forceRefresh()");
      await sleep(400);
    }
    check("feed posta agganciato", Boolean(mailPage), mailLight && mailLight.url);

    const waitNav = async (pathName, n, ms) => {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        if (srv.navHits(pathName) >= n) return true;
        await sleep(50);
      }
      return srv.navHits(pathName) >= n;
    };

    const turn = async () => {
      if (mailPage) await env.evalIn(mailPage.sessionId, "forceRefresh()");
      await sleep(250);
    };
    const feedAt = (p) => env.evalIn(mailPage.sessionId, `setRefreshTiming({ jitterMs: 0, idleMs: 60000, gmailFeedUrl: ${JSON.stringify(base + p)} })`);
    await env.swEval("setAppTiming({ gmailWorkerMs: 0 })");
    srv.reset();
    for (let i = 0; i < 3; i++) await turn();
    await env.swEval("runAppRound()").catch(() => null);
    check("con l'elenco Gmail buono l'app non si apre mai", srv.navHits(MAIL_PATH) === 0, String(srv.navHits(MAIL_PATH)));

    await feedAt("/elenco-rotto");
    await turn();
    check("un solo errore dell'elenco non apre l'app", srv.navHits(MAIL_PATH) === 0, String(srv.navHits(MAIL_PATH)));
    await turn();
    check("due errori di fila: una visita", await waitNav(MAIL_PATH, 1, 4000), String(srv.navHits(MAIL_PATH)));
    await turn();
    await turn();
    check("poi non riprova ogni minuto", srv.navHits(MAIL_PATH) === 1, String(srv.navHits(MAIL_PATH)));
    await feedAt("/atom");
    await turn();
    const backMode = await env.pop(`chrome.runtime.sendMessage({ cmd: "list" }).then((r) => (r.tabs.find((t) => t.id === ${mailLight.id}) || {}).refreshWay)`);
    check("tornato l'elenco, torna la lettura leggera", backMode === "posta", String(backMode));

    const emptied = await env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const paths = ${JSON.stringify([...APP_PATHS, MAIL_PATH])};
      const base = ${JSON.stringify(base)};
      const after = [];
      for (const p of paths) {
        const needle = encodeURIComponent(base + p);
        const t = tabs.find((tab) => (tab.url || "").includes("light.html") && (tab.url || "").includes(needle));
        if (!t) { after.push({ path: p, err: "manca" }); continue; }
        try {
          const discarded = await chrome.tabs.discard(t.id);
          after.push({ path: p, discarded: discarded && discarded.discarded, status: discarded && discarded.status });
        } catch (err) {
          after.push({ path: p, err: String(err && err.message || err) });
        }
      }
      await chrome.storage.session.clear();
      return after;
    })()`);
    check("copie svuotate", Array.isArray(emptied) && emptied.length === 4 && emptied.every((t) => t.discarded || t.status === "unloaded"), JSON.stringify(emptied || {}));

    srv.arm();
    srv.reset();
    const refill = env.swEval("kickRefreshAlarm()");
    const refillDeadline = Date.now() + 46000;
    const readPageText = async (pathName) => {
      const needle = encodeURIComponent(base + pathName);
      const infos = ((await env.cdp("Target.getTargets")).targetInfos || []);
      const t = infos.find((x) => x.type === "page" && (x.url || "").includes("light.html") && (x.url || "").includes(needle));
      if (!t) return "";
      try {
        const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
        return await Promise.race([
          env.evalIn(sessionId, `(document.body && document.body.textContent) || ""`),
          sleep(800).then(() => ""),
        ]);
      } catch {
        return "";
      }
    };
    const best = {};
    let mailFeedSet = false;
    while (Date.now() < refillDeadline && Date.now() - started < 56000) {
      if (!mailFeedSet) {
        const mailReload = await env.attachPage((u) => (u || "").includes("light.html") && (u || "").includes(encodeURIComponent(base + MAIL_PATH)));
        if (mailReload) {
          await Promise.race([
            env.evalIn(mailReload.sessionId, `setRefreshTiming({ jitterMs: 0, idleMs: 60000, gmailFeedUrl: ${JSON.stringify(base + "/atom")} })`),
            sleep(400),
          ]).catch(() => null);
          mailFeedSet = true;
        }
      }
      for (const p of [...APP_PATHS, MAIL_PATH]) {
        const text = await readPageText(p);
        if (new RegExp(MARKERS[p]).test(text || "")) best[p] = text;
      }
      if ([...APP_PATHS, MAIL_PATH].every((p) => best[p])) break;
      await sleep(200);
    }
    const texts = [...APP_PATHS, MAIL_PATH].map((p) => ({ path: p, text: best[p] || "" }));
    await Promise.race([refill.catch(() => null), sleep(200)]);
    const visitEvents = srv.events.filter((e) => APP_PATHS.includes(e.url) || e.url === MAIL_PATH);
    check("mai due visite insieme", !overlaps(visitEvents), JSON.stringify({ overlap: overlaps(visitEvents), events: visitEvents.map((e) => ({ url: e.url, ms: (e.end || Date.now()) - e.start, aborted: e.aborted })) }));
    check(
      "ogni copia ha il testo del proprio sito",
      texts.length === 4 && texts.every((row) => new RegExp(MARKERS[row.path]).test(row.text || "")),
      JSON.stringify(texts.map((r) => ({ path: r.path, snippet: String(r.text || "").slice(-48) })))
    );
    const visitsByPath = {};
    for (const e of visitEvents.filter((row) => row.end && !row.aborted)) visitsByPath[e.url] = (visitsByPath[e.url] || 0) + 1;
    check(
      "copia senza voce: una visita se la prima ha risposto",
      [...APP_PATHS, MAIL_PATH].every((p) => (visitsByPath[p] || 0) >= 1 && (visitsByPath[p] || 0) <= 2),
      JSON.stringify(visitsByPath)
    );

    if (Date.now() - started < 57500) {
      srv.reset();
      const ageAll = await env.pop(`(async () => {
        const all = await chrome.storage.session.get(null);
        const now = Date.now() - 120000;
        const patch = {};
        for (const [k, v] of Object.entries(all || {})) {
          if (!k.startsWith("page:") || !v || typeof v !== "object") continue;
          patch[k] = { ...v, refreshedAt: now };
        }
        if (Object.keys(patch).length) await chrome.storage.session.set(patch);
        return Object.keys(patch).length;
      })()`);
      const slowKick = env.swEval("kickRefreshAlarm()");
      const slowWait = Date.now() + 4000;
      while (Date.now() < slowWait && !srv.inflight.length) await sleep(50);
      const clickAt = Date.now();
      const click = env.pop(`(() => {
        const b = document.getElementById("master");
        if (b) b.click();
        return { text: b ? b.textContent : "", disabled: b ? b.disabled : false };
      })()`);
      let ack = null;
      const ackDeadline = Date.now() + 1500;
      while (Date.now() < ackDeadline) {
        ack = await env.pop(`chrome.storage.local.get(["masterOff", "masterBusy"]).then((st) => ({
          st,
          text: (document.getElementById("master") || {}).textContent || "",
          disabled: Boolean((document.getElementById("master") || {}).disabled),
        }))`);
        if (ack && ack.st && (ack.st.masterOff === true || ack.st.masterBusy === true)) break;
        await sleep(50);
      }
      const clickUi = await click.catch(() => null);
      check(
        "il pulsante del popup risponde subito durante la visita",
        Date.now() - clickAt < 2000 && ack && ack.st && (ack.st.masterOff === true || ack.st.masterBusy === true),
        JSON.stringify({ ms: Date.now() - clickAt, ack, clickUi, aged: ageAll, inflight: srv.inflight.length })
      );
      const dropped = () => srv.inflight.length === 0 || srv.events.some((e) => e.aborted);
      const dropDeadline = Date.now() + 4000;
      while (Date.now() < dropDeadline && !dropped()) await sleep(100);
      check(
        "la visita lenta è abbandonata",
        srv.inflight.length === 0 || srv.events.some((e) => e.aborted),
        JSON.stringify({ inflight: srv.inflight, events: srv.events.map((e) => ({ url: e.url, aborted: e.aborted, end: e.end })) })
      );
      await Promise.race([slowKick.catch(() => null), sleep(300)]);
    } else {
      check("il pulsante del popup risponde subito durante la visita", false, "tempo insufficiente");
      check("la visita lenta è abbandonata", false, "tempo insufficiente");
    }
    srv.disarm();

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
