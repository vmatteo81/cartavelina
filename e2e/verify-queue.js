// Coda unica di aggiornamento: un tab alla volta, ordine, allarme, pagina muta, intervallo, salto in testa.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const HTML_PATHS = ["/html1", "/html2", "/html3", "/html4", "/html5"];
const APP_PATHS = ["/app1", "/app2", "/app3"];
const PATHS = [...HTML_PATHS, ...APP_PATHS];
const DELAY_MS = 700;

function startServer() {
  const events = [];
  let armed = false;
  let hangHtml5 = false;
  const inflight = [];
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const track = PATHS.includes(url);
    const rec = track ? { url, start: Date.now(), end: 0 } : null;
    if (rec) {
      events.push(rec);
      inflight.push(rec);
    }
    const finish = () => {
      if (!rec || rec.end) return;
      rec.end = Date.now();
      const i = inflight.indexOf(rec);
      if (i >= 0) inflight.splice(i, 1);
    };
    const send = (body) => {
      const wait = armed && track ? DELAY_MS : 0;
      setTimeout(() => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(body);
        finish();
      }, wait);
    };
    if (url === "/keep") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>Custode</title><main><h1>Custode</h1><p>${TEXT}</p></main>`);
      return;
    }
    if (url === "/html1" && hangHtml5) {
      return;
    }
    if (HTML_PATHS.includes(url)) {
      return send(`<!doctype html><meta charset="utf-8"><title>HTML ${url.slice(1)}</title><main><h1>HTML ${url.slice(1)}</h1><p>${TEXT}</p><p>${url}</p></main>`);
    }
    if (APP_PATHS.includes(url)) {
      return send(`<!doctype html><title>App ${url.slice(1)}</title>
<div id="root"></div>
<script>
const m = document.createElement("main");
const h = document.createElement("h1"); h.textContent = "App ${url.slice(1)}";
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " ${url}";
m.append(h, p); document.getElementById("root").append(m);
</script>`);
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("no");
    finish();
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        server,
        events,
        inflight,
        arm: () => { armed = true; },
        hang: () => { hangHtml5 = true; },
        reset: () => { events.length = 0; },
      });
    });
  });
}

function overlaps(events) {
  const done = events.filter((e) => e.end);
  for (let i = 0; i < done.length; i++) {
    for (let j = i + 1; j < done.length; j++) {
      const a = done[i];
      const b = done[j];
      if (a.start < b.end && b.start < a.end) return { a, b };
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
    env = await startChrome("ramsaver-queue-");
    check("estensione caricata", Boolean(env.extId), env.extId);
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
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        const one = (res && res.results && res.results[0]) || {};
        if (!one.ok) return { ok: false, path: p, one };
        const light = await chrome.tabs.get(one.id);
        lights.push({ path: p, id: light.id, url: light.url, index: light.index });
      }
      await chrome.tabs.update(keeper.id, { active: true });
      return { ok: true, keeper: keeper.id, lights };
    })()`);
    check("otto copie leggere", setup && setup.ok && setup.lights && setup.lights.length === 8, JSON.stringify(setup || {}));
    if (!(setup && setup.ok)) throw new Error("copie leggere non create");

    const ageAll = async () => env.pop(`(async () => {
      const all = await chrome.storage.session.get(null);
      const now = Date.now() - 120000;
      const patch = {};
      for (const [k, v] of Object.entries(all || {})) {
        if (!k.startsWith("page:") || !v || typeof v !== "object") continue;
        patch[k] = { ...v, refreshedAt: now, createdAt: v.createdAt || now };
      }
      if (Object.keys(patch).length) await chrome.storage.session.set(patch);
      return Object.keys(patch).length;
    })()`);

    await ageAll();
    srv.arm();
    srv.reset();

    const round1 = env.swEval("kickRefreshAlarm()");
    const t0 = Date.now();
    await sleep(400);
    const midHits = srv.events.filter((e) => PATHS.includes(e.url)).length;
    const secondAlarm = env.swEval("kickRefreshAlarm()");
    await sleep(500);
    const afterSecond = srv.events.filter((e) => PATHS.includes(e.url)).length;
    check(
      "secondo allarme durante il giro non parte in parallelo",
      afterSecond <= midHits + 1,
      JSON.stringify({ midHits, afterSecond, events: srv.events.map((e) => e.url) })
    );

    const roundDeadline = Date.now() + 14000;
    while (Date.now() < roundDeadline) {
      const startedUrls = PATHS.filter((p) => srv.events.some((e) => e.url === p && e.end));
      if (startedUrls.length === 8) break;
      await sleep(150);
    }
    await round1.catch(() => null);
    await secondAlarm.catch(() => null);

    const roundEvents = srv.events.filter((e) => PATHS.includes(e.url) && e.end);
    const firstStarts = PATHS.map((p) => {
      const hit = roundEvents.find((e) => e.url === p);
      return hit ? hit.start : 0;
    });
    check("nessuna sovrapposizione", !overlaps(roundEvents), JSON.stringify(overlaps(roundEvents)));
    check(
      "ordine delle schede tenuto",
      firstStarts.every((t, i) => t > 0 && (i === 0 || t >= firstStarts[i - 1])),
      JSON.stringify(PATHS.map((p, i) => ({ p, t: firstStarts[i] })))
    );
    check("otto letture nel primo giro", PATHS.every((p) => roundEvents.some((e) => e.url === p)), JSON.stringify(roundEvents.map((e) => e.url)));

    const afterRoundHits = srv.events.filter((e) => PATHS.includes(e.url)).length;
    await env.swEval("kickRefreshAlarm()");
    await sleep(1200);
    const again = srv.events.filter((e) => PATHS.includes(e.url)).length;
    check("nessuna scheda riletta dentro l'intervallo", again === afterRoundHits, JSON.stringify({ afterRoundHits, again, extra: srv.events.slice(afterRoundHits).map((e) => e.url) }));

    await ageAll();
    srv.reset();
    const jumpRound = env.swEval("kickRefreshAlarm()");
    const jumpWait = Date.now() + 8000;
    while (Date.now() < jumpWait) {
      if (srv.events.some((e) => e.url === "/html1")) break;
      await sleep(50);
    }
    const html4 = setup.lights.find((t) => t.path === "/html4");
    await env.pop("chrome.tabs.update(" + html4.id + ", { active: true })");
    const jumpDeadline = Date.now() + 12000;
    while (Date.now() < jumpDeadline) {
      const ended = PATHS.filter((p) => srv.events.some((e) => e.url === p && e.end));
      if (ended.length >= 8) break;
      await sleep(150);
    }
    await jumpRound.catch(() => null);
    await env.pop("chrome.tabs.update(" + setup.keeper + ", { active: true })");
    const jumpEvents = srv.events.filter((e) => PATHS.includes(e.url) && e.end);
    const jumpStarts = {};
    for (const e of jumpEvents) {
      if (!jumpStarts[e.url]) jumpStarts[e.url] = e.start;
    }
    const html1Start = jumpStarts["/html1"] || 0;
    const html4Start = jumpStarts["/html4"] || 0;
    const html2Start = jumpStarts["/html2"] || 0;
    check(
      "la scheda aperta salta in testa",
      html1Start && html4Start && html2Start && html4Start > html1Start && html4Start < html2Start,
      JSON.stringify(jumpStarts)
    );
    check("nessuna sovrapposizione nel salto", !overlaps(jumpEvents), JSON.stringify(overlaps(jumpEvents)));

    await ageAll();
    srv.reset();
    srv.hang();
    const hangStart = Date.now();
    const hangKick = env.swEval("kickRefreshAlarm()");
    const hangDeadline = Date.now() + 20000;
    let hangSawLater = false;
    while (Date.now() < hangDeadline) {
      hangSawLater = srv.events.some((e) => e.url === "/html2");
      if (hangSawLater) break;
      await sleep(200);
    }
    await Promise.race([hangKick.catch(() => null), sleep(1000)]);
    check(
      "pagina che non risponde non blocca la coda",
      hangSawLater && Date.now() - hangStart < 20000,
      JSON.stringify({ hangSawLater, ms: Date.now() - hangStart, events: srv.events.map((e) => ({ url: e.url, end: e.end })) })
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
