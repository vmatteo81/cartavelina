// Browser chiuso e riaperto: le mail già viste non tornano nuove, quelle arrivate nel frattempo sì.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const ARUBA = "/new/messages/INBOX";
const YAHOO = "/n/inbox";

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  const check = (name, cond, detail) => {
    if (!cond) failed += 1;
    console.log((cond ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  let subjects = ["Quinta", "Quarta", "Terza", "Seconda", "Prima"];
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (url === "/cgi-bin/ajaxmail") {
      req.resume();
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ status: { err_code: 0 }, data: subjects.map((s) => ({ objectId: "id-" + s, fromList: [{ ffn: "Ada" }], subject: s, isUnread: false, date: "09:05" })) }));
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (url === ARUBA) {
      return res.end(`<!doctype html><meta charset="utf-8"><title>Messaggi</title><div id="app"></div><script>
        sessionStorage.setItem("login", JSON.stringify({ user: { sessionid: "finta" } }));
        document.getElementById("app").innerHTML = "<main><h1>Messaggi</h1>" + "<p>Riga dell'app piena, che non nomina nessuna mail dell'elenco.</p>".repeat(12) + "</main>";
      </script>`);
    }
    if (url === YAHOO) {
      return res.end(`<!doctype html><meta charset="utf-8"><title>Posta</title><main>${subjects.map((s) => `<div role="link" data-test-id="message-list-item">
        <div data-test-id="avatar-search-by-sender"><button aria-label="Ada">Ada</button></div><div title="ada@example.test">Ada</div>
        <div><div aria-hidden="true" title="${s}">${s}</div><div aria-hidden="true">·</div><div aria-hidden="true">Anteprima della mail ${s} con qualche parola in più per fare testo.</div></div></div>`).join("")}</main>`);
    }
    res.end("<!doctype html><title>custode</title><p>custode</p>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const SITES = { aruba: "http://webmail.aruba.it:" + port + ARUBA, yahoo: "http://posta.test:" + port + YAHOO };
  const args = ["--host-resolver-rules=MAP * 127.0.0.1"];
  const killer = setTimeout(() => { console.log("FAIL timeout"); if (env) env.cleanup(); process.exit(1); }, 58000);

  const prepare = async () => {
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1, readerTestHost: 'posta.test' })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 6000, gapMs: 0, readyMs: 300, readerHost: 'posta.test' })");
  };
  const lightUrl = (url) => env.pop(`chrome.tabs.query({}).then((ts) => (ts.find((t) => (t.url || "").endsWith("&u=" + encodeURIComponent(${JSON.stringify(url)}))) || {}).url || "")`);
  // Legge finché l'elenco è completo, poi un giro in più: le novità finte uscivano proprio dopo la ricostruzione.
  const list = async (url) => {
    let got = { rows: [], news: [] };
    for (let i = 0; i < 40; i++) {
      const at = await lightUrl(url);
      const page = at && (await env.attachPage((u) => u === at));
      if (page) {
        got = await env.evalIn(page.sessionId, `(async () => {
          if (typeof setRefreshTiming === "function") { setRefreshTiming({ jitterMs: 0, idleMs: 60000, readerAppMs: 0 }); await forceRefresh(); await new Promise((r) => setTimeout(r, 400)); await forceRefresh(); }
          await new Promise((r) => setTimeout(r, 400));
          return { rows: [...document.querySelectorAll("button.mail .subject")].map((e) => e.textContent.trim()), news: [...document.querySelectorAll(".mails.new .subject")].map((e) => e.textContent.trim()), title: document.title };
        })()`).catch(() => got);
        if (got.rows.length === subjects.length) return got;
      }
      await sleep(200);
    }
    return got;
  };
  const lists = () => Promise.all(Object.entries(SITES).map(async ([name, url]) => [name, url, await list(url)]));
  const restart = async () => {
    const urls = [await lightUrl(SITES.aruba), await lightUrl(SITES.yahoo)];
    const { profileDir, chromeProc, cdp } = env;
    await sleep(500);
    const gone = new Promise((r) => chromeProc.on("exit", r));
    await cdp("Browser.close").catch(() => null);
    await Promise.race([gone, sleep(6000)]);
    env = await startChrome("", args, { profileDir });
    await prepare();
    // Chrome riapre le copie con lo stesso indirizzo; se il modulo le ha già riaperte non serve.
    for (const url of urls) {
      const real = decodeURIComponent(url.split("&u=")[1] || "");
      if (!(await lightUrl(real))) await env.pop(`chrome.tabs.create({ url: ${JSON.stringify(url)}, active: false }).then(() => true)`);
    }
  };

  try {
    env = await startChrome("ramsaver-mail-restart-", args);
    await prepare();
    for (const url of Object.values(SITES)) {
      const r = await env.pop(`(async () => {
        const t = await chrome.tabs.create({ url: ${JSON.stringify(url)}, active: false });
        for (let i = 0; i < 50 && (await chrome.tabs.get(t.id)).status !== "complete"; i++) await new Promise((r) => setTimeout(r, 100));
        return (await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [t.id] })).results[0];
      })()`);
      check("copia leggera", r && r.ok, JSON.stringify(r));
    }
    for (const [name, url, a] of await lists()) {
      check(name + ": elenco letto, niente di nuovo", a.rows.length === 5 && a.news.length === 0, JSON.stringify(a));
    }
    await restart();
    for (const [name, url, a] of await lists()) {
      check(name + ": dopo il riavvio niente di nuovo", a.rows.length === 5 && a.news.length === 0 && !/^\(/.test(a.title || ""), JSON.stringify(a));
    }
    // A browser chiuso arriva una mail e ne sparisce una: in fondo ne risale una vecchia.
    const arrive = ["Sesta", "Quinta", "Terza", "Seconda", "Prima", "Antica"];
    const swap = subjects;
    await (async () => { const p = restart(); await sleep(300); subjects = arrive; await p; })();
    for (const [name, url, a] of await lists()) {
      check(name + ": solo la mail arrivata a browser chiuso è nuova", a.rows.length === arrive.length && a.news.join() === "Sesta", JSON.stringify(a));
    }
    await restart();
    for (const [name, url, a] of await lists()) {
      check(name + ": la nuova non ancora vista resta segnata", a.news.join() === "Sesta", JSON.stringify(a.news));
      const page = await env.attachPage((u) => u.includes(encodeURIComponent(url)));
      await env.evalIn(page.sessionId, `document.querySelector(".mail-part button").click()`);
    }
    await sleep(300);
    await restart();
    for (const [name, url, a] of await lists()) {
      check(name + ": segnata come vista, non torna nuova", a.rows.length === arrive.length && a.news.length === 0, JSON.stringify(a.news));
    }
    const disk = await env.pop("chrome.storage.local.get(null).then((all) => JSON.stringify(all))");
    check("su disco nessun oggetto di mail", !swap.concat(arrive).some((s) => disk.includes(s)) && !/anteprima/i.test(disk));
    check("tempo sotto un minuto", Date.now() - started < 58000, Date.now() - started + " ms");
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
