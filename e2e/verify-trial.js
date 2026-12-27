// Prova un sito alla volta: le copie degli altri siti tornano vere, e solo il sito in prova si alleggerisce.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(6);

(async () => {
  let failed = 0;
  let env = null;
  const started = Date.now();
  const check = (name, cond, detail) => {
    if (!cond) failed += 1;
    console.log((cond ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="utf-8"><title>${req.url}</title><main><h1>Pagina ${req.url}</h1><p>${TEXT}</p></main>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const inTrial = "http://prova.localhost:" + port + "/posta";
  const other = "http://127.0.0.1:" + port + "/altro";
  const killer = setTimeout(() => { console.log("FAIL timeout"); if (env) env.cleanup(); process.exit(1); }, 55000);
  try {
    env = await startChrome("ramsaver-trial-", [], { trial: true });
    const def = await env.swEval("getSettings().then((s) => s.onlySites)");
    check("di fabbrica valgono tutti i siti", JSON.stringify(def) === '[]', JSON.stringify(def));
    await env.pop(`chrome.storage.local.set({ onlySites: ["mail.yahoo.com", "mail.google.com", "webmail.aruba.it/new/messages/INBOX", "example.org/admin$"] })`);
    const allowed = await env.swEval(`getSettings().then((s) => ["https://mail.yahoo.com/n/", "https://it.mail.yahoo.com/", "https://www.yahoo.com/", "https://mail.google.com/mail/u/0/", "https://finto-mail.yahoo.com.example/", "https://webmail.aruba.it/new/messages/INBOX?mail_pnum=1", "https://webmail.aruba.it/new/calendar", "https://search.google.com/"].map((u) => siteAllowed(s, u)))`);
    const exact = await env.swEval(`getSettings().then((s) => ["https://example.org/admin", "https://example.org/admin/", "https://example.org/admin/altro", "https://example.org/"].map((u) => siteAllowed(s, u)))`);
    check("con $ in fondo vale solo quella pagina", JSON.stringify(exact) === "[true,true,false,false]", JSON.stringify(exact));
    check("riconosce solo gli indirizzi di posta", JSON.stringify(allowed) === "[true,true,false,true,false,true,false,false]", JSON.stringify(allowed));

    await env.pop("chrome.storage.local.set({ onlySites: [], auto: false, minutes: 1 })");
    const ids = await env.pop(`(async () => {
      const out = [];
      await chrome.tabs.create({ url: ${JSON.stringify("http://127.0.0.1:" + port + "/davanti")}, active: true });
      for (const url of ${JSON.stringify([inTrial, other, other + "2"])}) {
        const t = await chrome.tabs.create({ url, active: false });
        for (let i = 0; i < 50 && (await chrome.tabs.get(t.id)).status !== "complete"; i++) await new Promise((r) => setTimeout(r, 100));
        const r = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [t.id] });
        out.push(Boolean(r && r.results && r.results[0] && r.results[0].ok));
      }
      return out;
    })()`);
    check("tre copie leggere", ids.every(Boolean), JSON.stringify(ids));

    await env.pop(`chrome.storage.local.set({ onlySites: ["prova.localhost"], auto: true })`);
    await env.swEval("autoTickNow(Date.now())");
    const look = () => env.pop("chrome.tabs.query({}).then((ts) => ts.map((t) => t.url || t.pendingUrl))");
    const lightOf = (urls, u) => urls.filter((x) => x.includes("light.html") && x.endsWith("&u=" + encodeURIComponent(u))).length;
    await sleep(800);
    let urls = await look();
    check("gli altri siti tornano veri, una volta sola", [other, other + "2"].every((u) => urls.filter((x) => x === u).length === 1 && lightOf(urls, u) === 0), JSON.stringify(urls));
    check("il sito in prova resta leggero", lightOf(urls, inTrial) === 1 && !urls.includes(inTrial), "");

    await env.swEval("autoTickNow(Date.now() + 3600000)");
    await sleep(500);
    urls = await look();
    check("dopo un'ora gli altri restano veri", lightOf(urls, other) === 0 && urls.includes(other), "");
    const manual = await env.pop(`chrome.tabs.query({}).then((ts) => chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [ts.find((t) => t.url === ${JSON.stringify(other)}).id] }))`);
    check("nemmeno a mano", manual && manual.results && manual.results[0] && manual.results[0].ok === false, JSON.stringify(manual && manual.results));

    for (const cmd of ["master_off", "master_on"]) {
      await env.pop(`chrome.runtime.sendMessage({ cmd: "${cmd}" })`);
      for (let i = 0; i < 60; i++) {
        const st = await env.pop(`chrome.storage.local.get(["masterOff", "masterBusy"])`);
        if (!st.masterBusy && Boolean(st.masterOff) === (cmd === "master_off")) break;
        await sleep(150);
      }
      urls = await look();
      const light = lightOf(urls, inTrial);
      check(cmd === "master_off" ? "spenta: il sito in prova è vero" : "riaccesa: solo il sito in prova è leggero", light === (cmd === "master_off" ? 0 : 1) && lightOf(urls, other) === 0, JSON.stringify(urls));
    }
    const alarmAt = () => env.pop(`Promise.all(["auto", "refresh", "suggest"].map((n) => chrome.alarms.get(n))).then((all) => all.map((a) => (a ? Math.round(a.scheduledTime) : 0)).join())`);
    const firstAt = await alarmAt();
    let asleep = 0;
    for (let i = 0; i < 2; i++) {
      const infos = (await env.cdp("Target.getTargets")).targetInfos || [];
      const sw = infos.find((t) => t.type === "service_worker" && (t.url || "").includes(env.extId));
      if (sw) await env.cdp("Target.closeTarget", { targetId: sw.targetId });
      await sleep(1200);
      const after = ((await env.cdp("Target.getTargets")).targetInfos || []).some((t) => t.type === "service_worker" && t.targetId === (sw && sw.targetId));
      if (sw && !after) asleep += 1;
      await env.pop(`chrome.runtime.sendMessage({ cmd: "status" }).catch(() => null)`);
      await sleep(600);
    }
    const lastAt = await alarmAt();
    check("nessuna sveglia slitta quando il worker si riaddormenta", asleep === 2 && !firstAt.split(",").includes("0") && lastAt === firstAt, JSON.stringify({ asleep, firstAt, lastAt }));
    const freed = await env.swEval(`(async () => {
      const wasPromise = lightRestorePromise, wasDone = lightRestoreDone;
      lightRestoreDone = false;
      lightRestorePromise = new Promise(() => {});
      const blocked = await waitReloadFree(300);
      setTimeout(() => { lightRestoreDone = true; }, 700);
      const free = await waitReloadFree(3000);
      lightRestorePromise = wasPromise; lightRestoreDone = wasDone;
      return { blocked, free };
    })()`);
    check("l'aggiornamento aspetta la ripartenza invece di rinunciare", freed.blocked === false && freed.free === true, JSON.stringify(freed));

    for (const [state, keep] of [["vera", []], ["leggera", []], ["vera", ["prova.localhost"]], ["vera", []], ["", []]]) {
      await env.swEval(`readTrialFile = async () => (${JSON.stringify({ state, keep })}); autoTickNow(${state ? "Date.now()" : "Date.now() + 3600000"})`);
      await sleep(700);
      urls = await look();
      const want = state === "vera" && !keep.length ? 0 : 1;
      const real = urls.filter((x) => x === inTrial).length;
      check("comando " + (state || "tolto") + (keep.length ? " ma tenendolo" : "") + ": sito in prova " + (want ? "leggero" : "vero"), lightOf(urls, inTrial) === want && real === 1 - want && lightOf(urls, other) === 0, JSON.stringify({ light: lightOf(urls, inTrial), real }));
    }
    for (const state of ["spenta", ""]) {
      await env.swEval(`readTrialFile = async () => ({ state: "${state}", keep: [] }); syncTrialState()`);
      const off = state === "spenta";
      let st = {};
      for (let i = 0; i < 60; i++) {
        st = await env.pop(`chrome.storage.local.get(["masterOff", "masterBusy"])`);
        if (!st.masterBusy && Boolean(st.masterOff) === off) break;
        await sleep(150);
      }
      check(off ? "comando spenta: tutto spento" : "tolto il comando si riaccende da sola", Boolean(st.masterOff) === off && lightOf(await look(), inTrial) === (off ? 0 : 1), JSON.stringify(st));
    }
    check("tempo sotto un minuto", Date.now() - started < 55000, Date.now() - started + " ms");
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + (err && err.message ? err.message : String(err)));
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    server.close();
  }
  console.log(failed ? "FAILED " + failed : "ALL PASS");
  if (failed) process.exitCode = 1;
})();
