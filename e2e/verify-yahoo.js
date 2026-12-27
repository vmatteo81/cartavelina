// Lettura semplice di Yahoo Mail: fetch della pagina, niente scheda di lavoro.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const MAIL_PATH = "/c/n/";

function mailRow(i, extra) {
  const n = String(i).padStart(2, "0");
  const from = extra && extra.from ? extra.from : "Mittente " + n;
  const addr = extra && extra.addr ? extra.addr : "persona" + n + "@example.test";
  const subject = extra && extra.subject ? extra.subject : "Oggetto finto " + n;
  const preview = extra && extra.preview
    ? extra.preview
    : ("Anteprima finta del messaggio " + n + " con parole abbastanza lunghe da poter tagliare il testo dopo circa centosessanta caratteri su uno spazio e non a metà parola xyzzy" + n);
  return `<div>
  <div role="link" data-test-id="message-list-item">
    <div>
      <div>
        <span role="checkbox"><svg viewBox="0 0 8 8"><path d="M0 0h8v8H0z"></path></svg></span>
        <div data-test-id="unread-indicator"><span></span></div>
        <div data-test-id="avatar-search-by-sender">
          <button aria-label="Cerca messaggi da ${from}">${from}</button>
          <div aria-hidden="true" title="azione-non-contenuto"></div>
        </div>
        <div title="${addr}">${from}</div>
      </div>
    </div>
    <div>
      <div>
        <div aria-hidden="true" title="${subject}">${subject}</div>
        <div aria-hidden="true">·</div>
        <div aria-hidden="true">${preview}</div>
      </div>
    </div>
    <div></div>
  </div>
</div>`;
}

function noiseScript(bytes) {
  const chunk = "n".repeat(8000);
  const parts = [];
  let n = 0;
  while (n < bytes) {
    parts.push(chunk);
    n += chunk.length;
  }
  return "<script>" + parts.join("") + "</script><style>" + "s".repeat(4000) + "</style>";
}

function yahooHtml(mails, extraHead) {
  const rows = mails.map((m, i) => mailRow(i + 1, m)).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Yahoo Mail finta</title>${extraHead || ""}</head>
<body>
<div id="app">
  <div>
    <div data-test-id="virtual-list">
${rows}
    </div>
  </div>
</div>
${noiseScript(1.35 * 1024 * 1024)}
</body></html>`;
}

function loginHtml() {
  return `<!doctype html><meta charset="utf-8"><title>Accedi</title>
<main><h1>Accedi</h1><p>Inserisci le credenziali.</p><form><input name="u"><input type="password" name="p"></form></main>`;
}

function emptyHtml() {
  return `<!doctype html><meta charset="utf-8"><title>Yahoo Mail finta</title>
<main><p>Nessun elenco messaggi in questa pagina di prova.</p></main>${noiseScript(20000)}`;
}

function defaultMails(count) {
  return Array.from({ length: count }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    return {
      from: "Mittente " + n,
      addr: "persona" + n + "@example.test",
      subject: "Oggetto finto " + n,
      preview: "Anteprima finta del messaggio " + n + " con parole abbastanza lunghe da poter tagliare il testo dopo circa centosessanta caratteri su uno spazio e non a metà parola xyzzy" + n,
    };
  });
}

function startServer() {
  let mode = "ok";
  let mails = defaultMails(19);
  const hits = [];
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const dest = String(req.headers["sec-fetch-dest"] || "");
    hits.push({ url, dest, t: Date.now() });
    const send = (code, body) => {
      res.writeHead(code, { "content-type": "text/html; charset=utf-8" });
      res.end(body);
    };
    if (url === "/keep") {
      return send(200, `<!doctype html><title>Custode</title><main><p>custode</p></main>`);
    }
    if (url === "/" || url === "/mail" || url === MAIL_PATH || url === "/c/n") {
      if (mode === "login") return send(200, loginHtml());
      if (mode === "empty") return send(200, emptyHtml());
      return send(200, yahooHtml(mails));
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    server,
    hits,
    setMode: (v) => { mode = v; },
    setMails: (list) => { mails = list; },
    fetchHits: () => hits.filter((h) => (h.url === "/" || h.url === "/mail" || h.url === MAIL_PATH || h.url === "/c/n") && h.dest !== "document").length,
    navHits: () => hits.filter((h) => (h.url === "/" || h.url === "/mail" || h.url === MAIL_PATH || h.url === "/c/n") && h.dest === "document").length,
    mailHits: () => hits.filter((h) => h.url === "/" || h.url === "/mail" || h.url === MAIL_PATH || h.url === "/c/n").length,
  })));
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

  try {
    srv = await startServer();
    const base = "http://127.0.0.1:" + srv.server.address().port;
    const mailUrl = base + MAIL_PATH;
    env = await startChrome("ramsaver-yahoo-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 5000, gapMs: 0, readerHost: '127.0.0.1' })");
    await env.swEval("setLoginConfirmMs(250)");

    const keeper = await env.pop(`chrome.tabs.create({ url: ${JSON.stringify(base + "/keep")}, active: true }).then((t) => t.id)`);

    const lightenMail = async () => env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(mailUrl)}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await pause(200);
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const t = await chrome.tabs.get(one.id);
      return { ok: true, id: t.id, url: t.url };
    })()`);

    const snapTabs = async () => env.pop(`chrome.tabs.query({}).then((tabs) => tabs.map((t) => ({
      id: t.id, url: t.url || "", idle: (t.url || "").includes("idle.html")
    })))`);

    const workerCount = async () => {
      const tabs = await snapTabs();
      return (tabs || []).filter((t) => t.idle).length;
    };

    const mapReader = async (page) => {
      await env.evalIn(page.sessionId, `setRefreshTiming({ jitterMs: 0, idleMs: 60000, activeMs: 60000, readerHost: "127.0.0.1" })`);
    };

    const readCopy = async (page) => env.evalIn(page.sessionId, `({
      mails: Array.from(document.querySelectorAll("button.mail")).map((el) => ({
        t: ((el.querySelector(".subject") || {}).textContent || "").trim(),
        x: ((el.querySelector(".preview") || {}).textContent || "").trim(),
        m: ((el.querySelector(".from") || {}).textContent || "").trim(),
        unread: el.classList.contains("unread"),
        time: Boolean(el.querySelector("time")),
        key: el.dataset.key || "",
        mark: el.dataset.mark || ""
      })),
      title: ((document.querySelector(".mail-top h1") || {}).textContent || "").trim(),
      unreadLabel: ((document.querySelector(".mail-top p") || {}).textContent || "").trim(),
      newHead: ((document.querySelector(".mail-part h2") || {}).textContent || "").trim(),
      seenHead: Array.from(document.querySelectorAll(".mail-part h2")).map((el) => (el.textContent || "").trim()),
      newCount: document.querySelectorAll(".mails.new button.mail").length,
      newsBoxHidden: Boolean((document.getElementById("news") || {}).hidden),
      times: document.querySelectorAll("button.mail time").length,
      news: typeof readNewsState === "function" ? readNewsState() : null,
      bar: ((document.getElementById("bar-freed") || {}).textContent || ""),
      appOffHidden: Boolean((document.getElementById("app-off") || {}).hidden),
      tabTitle: document.title || "",
      body: document.body ? document.body.textContent || "" : ""
    })`);

    const light = await lightenMail();
    check("copia yahoo", light && light.ok, JSON.stringify(light || {}));
    const page = light && light.url ? await env.attachPage((u) => u === light.url) : null;
    check("pagina copia", Boolean(page), light && light.url);
    if (!page) throw new Error("copia assente");

    await mapReader(page);
    await env.evalIn(page.sessionId, "forceRefresh()");
    await sleep(800);
    const first = await readCopy(page);
    const mailsOk = first.mails && first.mails.length === 19 &&
      first.mails[0].t === "Oggetto finto 01" &&
      first.mails[0].m === "Mittente 01" &&
      first.mails[18].t === "Oggetto finto 19" &&
      first.mails.every((c) => c.t && c.m && c.x && c.x.length <= 170);
    check("19 mail in elenco", mailsOk, JSON.stringify({ n: first.mails && first.mails.length, first: first.mails && first.mails[0], last: first.mails && first.mails[18] }));
    check("titolo posta in arrivo", first.title === "Posta in arrivo", first.title);
    check("yahoo senza colonna ora", first.times === 0, String(first.times));
    check("yahoo senza conteggio non lette", !first.unreadLabel, first.unreadLabel);
    check("yahoo senza grassetto non letto", (first.mails || []).every((c) => !c.unread), JSON.stringify((first.mails || []).filter((c) => c.unread)));
    check("anteprima tagliata su parola", Boolean(first.mails && first.mails[0] && first.mails[0].x.length <= 160 && !/ $/.test(first.mails[0].x)), first.mails && first.mails[0] && first.mails[0].x);

    const popup = await env.pop(`chrome.runtime.sendMessage({ cmd: "list" })`);
    const row = popup && popup.tabs && popup.tabs.find((t) => t.id === light.id);
    check("popup modo testo", Boolean(row && row.refreshWay === "testo"), JSON.stringify(row || {}));
    check("pulsante app presente", first.appOffHidden === false, JSON.stringify({ hidden: first.appOffHidden }));

    const navAfterLighten = srv.navHits();
    const fetchBeforeRounds = srv.fetchHits();
    const workersBefore = await workerCount();
    for (let i = 0; i < 3; i++) {
      await env.evalIn(page.sessionId, "forceRefresh()");
      await sleep(400);
    }
    check("tre giri senza visita app", srv.navHits() === navAfterLighten, JSON.stringify({ nav: srv.navHits() - navAfterLighten, fetch: srv.fetchHits() - fetchBeforeRounds }));
    check("tre giri senza scheda di lavoro", (await workerCount()) === 0 && workersBefore === 0, JSON.stringify({ before: workersBefore, after: await workerCount() }));
    check("tre giri hanno fatto fetch", srv.fetchHits() > fetchBeforeRounds, String(srv.fetchHits() - fetchBeforeRounds));

    await env.evalIn(page.sessionId, `document.querySelectorAll("button.mail").forEach((el, i) => { el.dataset.mark = "keep-" + i; })`);
    const barBefore = (await readCopy(page)).bar;
    await env.evalIn(page.sessionId, "forceRefresh()");
    await sleep(400);
    const same = await readCopy(page);
    check("pagina uguale non ridisegna", same.mails && same.mails.length === 19 && same.mails.every((c, i) => c.mark === "keep-" + i), JSON.stringify(same.mails && same.mails.map((c) => c.mark)));
    check("pagina uguale aggiorna solo l'ora", /Aggiornata alle/.test(same.bar || ""), JSON.stringify({ barBefore, bar: same.bar }));

    srv.setMails(defaultMails(19).concat([{
      from: "Nuovo Arrivo",
      addr: "nuovo@example.test",
      subject: "Messaggio nuovo appena arrivato",
      preview: "Anteprima del messaggio nuovo",
    }]).slice().reverse().slice(0, 19).reverse());
    // newest first: put the new mail at the top
    const withNew = [{
      from: "Nuovo Arrivo",
      addr: "nuovo@example.test",
      subject: "Messaggio nuovo appena arrivato",
      preview: "Anteprima del messaggio nuovo",
    }].concat(defaultMails(18));
    srv.setMails(withNew);
    await env.evalIn(page.sessionId, "forceRefresh()");
    await sleep(500);
    const news = await readCopy(page);
    const newsLines = (news.news && news.news.lines) || [];
    check("una sola riga novità", newsLines.length === 1 && /Nuovo Arrivo: Messaggio nuovo appena arrivato/.test(newsLines[0]), JSON.stringify(news.news));
    check("riquadro giallo assente sulla posta", news.newsBoxHidden === true, JSON.stringify({ hidden: news.newsBoxHidden, box: news.news && news.news.box }));
    check("titolo scheda con conteggio", /^\(1\) /.test(news.tabTitle || ""), news.tabTitle);
    check("mail nuova nel gruppo nuove", news.newCount === 1 && /1 nuova dalle \d{2}:\d{2}/.test(news.newHead || "") && (news.seenHead || []).includes("Già viste"), JSON.stringify({ newHead: news.newHead, seen: news.seenHead, newCount: news.newCount, first: news.mails && news.mails[0] }));
    const popupNews = await env.pop(`chrome.runtime.sendMessage({ cmd: "list" })`);
    const newsRow = popupNews && popupNews.tabs && popupNews.tabs.find((t) => t.id === light.id);
    check("popup conteggio novità", Boolean(newsRow && newsRow.newsCount === 1), JSON.stringify(newsRow || {}));

    const arrived = withNew[0];
    const linesNow = async () => {
      await env.evalIn(page.sessionId, "forceRefresh()");
      await sleep(500);
      const c = await readCopy(page);
      return (c.news && c.news.lines) || [];
    };
    srv.setMails([arrived].concat(defaultMails(21).slice(2, 20)));
    const afterDelete = await linesNow();
    check("mail cancellate: le vecchie che risalgono non sono nuove", afterDelete.length === 1, JSON.stringify(afterDelete));
    srv.setMails([{ from: "Secondo Arrivo", addr: "secondo@example.test", subject: "Altro messaggio", preview: "Testo" }, arrived].concat(defaultMails(21).slice(3, 20)));
    const afterBoth = await linesNow();
    check("una cancellata e una arrivata: una sola nuova in più", afterBoth.length === 2 && afterBoth.some((l) => /Secondo Arrivo/.test(l)), JSON.stringify(afterBoth));

    srv.setMails(defaultMails(19));
    const token = (() => {
      try {
        const hash = new URL(light.url).hash.slice(1);
        const m = /^([0-9a-f]{32})&u=/.exec(hash);
        return m ? m[1] : "";
      } catch { return ""; }
    })();
    const oldRows = Array.from({ length: 40 }, (_, i) => {
      const n = String((i % 19) + 1).padStart(2, "0");
      return { k: "p", s: [{ t: "Riga diversa " + i + " Mittente " + n + " Oggetto finto " + n }] };
    });
    await env.pop(`chrome.storage.session.set({ ${JSON.stringify("page:" + token)}: {
      v: 1,
      url: ${JSON.stringify(mailUrl)},
      title: "Copia app",
      site: "127.0.0.1",
      createdAt: Date.now(),
      blocks: ${JSON.stringify(oldRows)},
      truncated: false,
      appCopy: true,
      refreshMode: "app",
      refreshWay: "app",
      refreshBaseline: true,
      refreshedAt: Date.now()
    } })`);
    await env.pop(`chrome.tabs.reload(${light.id})`);
    await sleep(700);
    const page2 = await env.attachPage((u) => u === light.url);
    check("copia ricaricata per passaggio app", Boolean(page2), light.url);
    if (page2) {
      await mapReader(page2);
      await env.evalIn(page2.sessionId, "forceRefresh()");
      await sleep(700);
      const switched = await readCopy(page2);
      const switchNews = (switched.news && switched.news.lines) || [];
      check("passaggio da copia app senza novità false", switched.mails && switched.mails.length === 19 && switchNews.length === 0, JSON.stringify({ n: switched.mails && switched.mails.length, news: switched.news }));
    } else {
      check("passaggio da copia app senza novità false", false, "pagina assente");
    }

    const pageLive = page2 || page;
    srv.setMode("empty");
    const navBeforeFail = srv.navHits();
    await env.evalIn(pageLive.sessionId, "forceRefresh()");
    await sleep(400);
    check("primo fallimento senza visita", srv.navHits() === navBeforeFail, String(srv.navHits() - navBeforeFail));
    await env.evalIn(pageLive.sessionId, "forceRefresh()");
    await sleep(1200);
    check("due fallimenti poi una visita app", srv.navHits() > navBeforeFail, String(srv.navHits() - navBeforeFail));
    srv.setMode("ok");
    srv.setMails(defaultMails(19));
    const navAfterVisit = srv.navHits();
    await env.evalIn(pageLive.sessionId, "forceRefresh()");
    await sleep(600);
    const back = await readCopy(pageLive);
    check("dopo visita torna lettura semplice", back.mails && back.mails.length === 19 && srv.navHits() === navAfterVisit, JSON.stringify({ mails: back.mails && back.mails.length, nav: srv.navHits() - navAfterVisit }));

    srv.setMode("login");
    await env.evalIn(pageLive.sessionId, "forceRefresh()");
    await sleep(400);
    // La copia si chiude mentre risponde: la risposta può non arrivare mai. Il risultato lo dice il ciclo sotto.
    await Promise.race([env.evalIn(pageLive.sessionId, "forceRefresh()").catch(() => {}), sleep(3000)]);
    let loginOk = false;
    let loginTabs = [];
    for (let n = 0; n < 30; n++) {
      loginTabs = await snapTabs();
      const orig = (loginTabs || []).find((t) => (t.url || "").includes(MAIL_PATH) && !(t.url || "").includes("light.html"));
      const still = (loginTabs || []).some((t) => t.id === light.id);
      if (orig && !still) { loginOk = true; break; }
      await sleep(150);
    }
    check("pagina di accesso gestita", loginOk, JSON.stringify(loginTabs));

    srv.setMode("ok");
    srv.setMails(defaultMails(19));
    const light2 = await lightenMail();
    check("seconda copia yahoo", light2 && light2.ok, JSON.stringify(light2 || {}));
    const pageB = light2 && light2.url ? await env.attachPage((u) => u === light2.url) : null;
    if (pageB) {
      await mapReader(pageB);
      await env.evalIn(pageB.sessionId, "forceRefresh()");
      await sleep(500);
    }

    await env.pop(`chrome.runtime.sendMessage({ cmd: "master_off" })`);
    let offDone = false;
    for (let n = 0; n < 40; n++) {
      const st = await env.pop(`chrome.storage.local.get(["masterOff"])`);
      const tabs = await snapTabs();
      const lights = (tabs || []).filter((t) => (t.url || "").includes("light.html")).length;
      if (st && st.masterOff === true && lights === 0) { offDone = true; break; }
      await sleep(150);
    }
    check("Cartavelina spenta", offDone, String(offDone));
    await sleep(300);
    const hitsOff = srv.mailHits();
    await env.swEval("kickRefreshAlarm()").catch(() => null);
    await sleep(600);
    check("spenta: nessuna richiesta", srv.mailHits() === hitsOff, String(srv.mailHits() - hitsOff));

    await env.pop(`chrome.runtime.sendMessage({ cmd: "master_on" })`);
    let onDone = false;
    for (let n = 0; n < 50; n++) {
      const st = await env.pop(`chrome.storage.local.get(["masterOff"])`);
      if (st && st.masterOff !== true) { onDone = true; break; }
      await sleep(150);
    }
    check("Cartavelina riaccesa", onDone, String(onDone));
    await sleep(800);

    let liveLight = await env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const needle = encodeURIComponent(${JSON.stringify(mailUrl)});
      const t = tabs.find((tab) => (tab.url || "").includes("light.html") && (tab.url || "").includes(needle));
      return t ? { id: t.id, url: t.url } : null;
    })()`);
    if (!liveLight) {
      liveLight = await lightenMail();
    }
    const refillPage = liveLight && liveLight.url ? await env.attachPage((u) => u === liveLight.url) : null;
    if (refillPage) await mapReader(refillPage);

    await env.pop(`(async () => {
      const tabs = await chrome.tabs.query({});
      const needle = encodeURIComponent(${JSON.stringify(mailUrl)});
      const t = tabs.find((tab) => (tab.url || "").includes("light.html") && (tab.url || "").includes(needle));
      if (t) await chrome.tabs.discard(t.id);
      await chrome.storage.session.clear();
      return true;
    })()`);
    const navBeforeRefill = srv.navHits();
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 5000, gapMs: 0, readerHost: '127.0.0.1' })");
    await env.swEval("kickRefreshAlarm()");
    let refilled = null;
    for (let n = 0; n < 40; n++) {
      const infos = ((await env.cdp("Target.getTargets")).targetInfos || []);
      const t = infos.find((x) => x.type === "page" && (x.url || "").includes("light.html") && (x.url || "").includes(encodeURIComponent(mailUrl)));
      if (t) {
        try {
          const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
          await env.evalIn(sessionId, `typeof setRefreshTiming === "function" && setRefreshTiming({ jitterMs: 0, idleMs: 60000, readerHost: "127.0.0.1" })`);
          const mails = await env.evalIn(sessionId, `document.querySelectorAll("button.mail").length`);
          if (mails === 19) { refilled = { mails }; break; }
        } catch {}
      }
      await sleep(200);
    }
    check("riempimento dopo scarto senza visita", Boolean(refilled && refilled.mails === 19) && srv.navHits() === navBeforeRefill && (await workerCount()) === 0, JSON.stringify({ refilled, nav: srv.navHits() - navBeforeRefill, worker: await workerCount() }));

    await env.pop(`chrome.tabs.update(${keeper}, { active: true })`).catch(() => null);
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
