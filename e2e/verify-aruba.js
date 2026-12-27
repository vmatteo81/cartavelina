// Aruba: elenco letto con una richiesta sola, codice di sessione dalla scheda vera, una visita se scade.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const PATH = "/new/messages/INBOX";

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  const check = (name, cond, detail) => {
    if (!cond) failed += 1;
    console.log((cond ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  let code = "sessione-uno";
  let nav = 0;
  let posts = 0;
  let status = 200;
  const now = new Date();
  const mail = (id, from, subject, unread, today) => ({
    objectId: String(id), from: from.toLowerCase() + "@example.test", fromList: [{ ffn: from, addr: "x@example.test" }], subject, isUnread: unread,
    date: today ? "09:05" : "03/02/" + now.getFullYear(), rawdate: { year: String(now.getFullYear()), month: "02", day: "03" },
  });
  let mails = [mail(9, "Ada", "Preventivo &amp; conferma", true, true), mail(8, "Bruno", "", false, false), mail(7, "Carla", "Terza", false, false), { ...mail(6, "Dario", "Quarta", false, false), rawdate: { year: "2025", month: "08", day: "14" } }];
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (url === "/cgi-bin/ajaxmail" && req.method === "POST") {
      let body = "";
      req.on("data", (d) => { body += d; });
      req.on("end", () => {
        posts += 1;
        const p = new URLSearchParams(body);
        res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
        const good = p.get("ID") === code && p.get("C_Folder") === "SU5CT1g=" && p.get("Tpl") === "mail_list";
        res.end(JSON.stringify(good ? { status: { err_code: 0, err_text: "" }, data: mails } : { status: { err_code: 5006, err_text: "La sessione è scaduta." } }));
      });
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (url === PATH) {
      if (/text\/html/.test(req.headers.accept || "")) nav += 1; // solo le aperture vere: le letture accettano tutto
      res.end(`<!doctype html><meta charset="utf-8"><title>Messaggi</title><div id="app"></div><script>
        sessionStorage.setItem("login", JSON.stringify({ user: { sessionid: ${JSON.stringify(code)} } }));
        document.getElementById("app").innerHTML = "<main><h1>Messaggi</h1>" + "<p>Riga dell'app piena, che non deve restare nella copia leggera della posta.</p>".repeat(12) + "</main>";
      </script>`);
      return;
    }
    res.end("<!doctype html><title>custode</title><p>custode</p>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://webmail.aruba.it:" + server.address().port;
  const killer = setTimeout(() => { console.log("FAIL timeout"); if (env) env.cleanup(); process.exit(1); }, 55000);
  try {
    env = await startChrome("ramsaver-aruba-", ["--host-resolver-rules=MAP webmail.aruba.it 127.0.0.1"]);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 6000, gapMs: 0, readyMs: 300 })");
    const light = await env.pop(`(async () => {
      await chrome.tabs.create({ url: ${JSON.stringify(base + "/keep")}, active: true });
      const t = await chrome.tabs.create({ url: ${JSON.stringify(base + PATH + "?mail_pnum=1")}, active: false });
      for (let i = 0; i < 50 && (await chrome.tabs.get(t.id)).status !== "complete"; i++) await new Promise((r) => setTimeout(r, 100));
      const r = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [t.id] });
      const one = r.results[0];
      return one.ok ? { ok: true, id: one.id, url: (await chrome.tabs.get(one.id)).url } : one;
    })()`);
    check("copia leggera", light && light.ok, JSON.stringify(light));
    const page = await env.attachPage((u) => u === light.url);
    await env.evalIn(page.sessionId, "setRefreshTiming({ jitterMs: 0, idleMs: 60000, readerAppMs: 0 })");
    const turn = async () => {
      await env.evalIn(page.sessionId, "forceRefresh()");
      await sleep(350);
      return env.evalIn(page.sessionId, `({
        rows: [...document.querySelectorAll("button.mail")].map((el) => ({
          from: el.querySelector(".from").textContent.trim(), subject: el.querySelector(".subject").textContent.trim(),
          time: ((el.querySelector("time") || {}).textContent || "").trim(), unread: el.classList.contains("unread") })),
        news: [...document.querySelectorAll(".mails.new .subject")].map((el) => el.textContent.trim()),
        app: /Riga dell'app/.test(document.body.textContent),
      })`);
    };
    const navBefore = nav;
    check("il contatore vede le aperture vere", nav === 1, String(nav));
    const first = await turn();
    check("quattro mail con mittente, oggetto, ora e non lette", first.rows.length === 4 && first.rows[0].from === "Ada" && first.rows[0].subject === "Preventivo & conferma" && first.rows[0].time === "09:05" && first.rows[0].unread && first.rows[1].subject === "(senza oggetto)" && first.rows[1].time === "3 feb" && first.rows[3].time === "14 ago 2025" && !first.rows[1].unread, JSON.stringify(first.rows));
    check("il testo dell'app non resta", first.app === false);
    check("nessuna novità finta alla prima lettura", first.news.length === 0, JSON.stringify(first.news));
    await turn();
    await env.swEval("runAppRound()").catch(() => null);
    await sleep(400);
    check("il sito non si riapre", nav === navBefore && posts >= 2, JSON.stringify({ visite: nav - navBefore, letture: posts }));

    mails = [mail(10, "Elio", "Appena arrivata", true, true), mails[0], mails[2], mails[3], mail(5, "Fabio", "Vecchia risalita", false, false)];
    const next = await turn();
    check("una arrivata e una cancellata: una sola novità", next.news.length === 1 && next.news[0] === "Appena arrivata", JSON.stringify(next.news));

    code = "sessione-due";
    await turn();
    check("un solo errore non riapre il sito", nav === navBefore, String(nav - navBefore));
    await turn();
    for (let i = 0; i < 40 && nav === navBefore; i++) await sleep(100);
    await sleep(1500);
    const back = await turn();
    await turn();
    check("sessione scaduta: una visita sola e la lettura riparte", nav === navBefore + 1 && back.rows.length === 5 && back.app === false, JSON.stringify({ visite: nav - navBefore, righe: back.rows.length, app: back.app }));
    status = 503;
    await turn();
    await turn();
    const held = await turn();
    check("servizio fermo: l'elenco resta e il sito non si riapre", held.rows.length === 5 && nav === navBefore + 1, JSON.stringify({ righe: held.rows.length, visite: nav - navBefore }));
    const saved = await env.pop("chrome.storage.local.get(null).then((all) => /sessione-(uno|due)/.test(JSON.stringify(all)))");
    check("il codice di sessione non va su disco", saved === false);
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
