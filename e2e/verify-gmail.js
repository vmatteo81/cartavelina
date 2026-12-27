// Feed Atom finto per la posta. Chrome headless, profilo temporaneo.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(4);

function startServer() {
  let unread = 2;
  let mailHits = 0;
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (url === "/mail") {
      mailHits += 1;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Posta</title><div id="root"></div>
<script>
const p = document.createElement("p");
p.textContent = ${JSON.stringify(TEXT)} + " elenco messaggi";
document.getElementById("root").append(p);
</script>`);
      return;
    }
    if (url === "/atom") {
      const now = new Date();
      const t1 = new Date(now.getTime() - 12 * 60 * 1000).toISOString();
      const day = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 14, 20).toISOString();
      const t2 = new Date(now.getTime() - 40 * 60 * 1000).toISOString();
      res.writeHead(200, { "content-type": "application/atom+xml; charset=utf-8" });
      res.end(`<?xml version="1.0"?><feed xmlns="http://purl.org/atom/ns#">
<title>Gmail</title><fullcount>${unread}</fullcount>
<entry><title>Oggetto uno</title><summary>Riassunto uno</summary>
<author><name>Ada</name></author><modified>${t1}</modified></entry>
<entry><title></title><summary>Riassunto senza oggetto</summary>
<author><name>Bruno</name></author><modified>${t2}</modified></entry>
<entry><title>Oggetto di ieri</title><summary>Riassunto tre</summary>
<author><name>Carla con un nome piuttosto lungo per la colonna</name></author><modified>${day(1)}</modified></entry>
<entry><title>Oggetto vecchio</title><summary>Riassunto quattro</summary>
<author><name>Dario</name></author><modified>${day(400)}</modified></entry>
</feed>`);
      return;
    }
    res.writeHead(404); res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    server, setUnread: (n) => { unread = n; }, mailHits: () => mailHits,
  })));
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
    env = await startChrome("ramsaver-gmail-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false })");
    const light = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/mail")}, active: false });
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
    check("copia posta", light && light.ok, JSON.stringify(light || {}));
    const page = light && light.url ? await env.attachPage((u) => u === light.url) : null;
    if (page) {
      await env.evalIn(page.sessionId, `setRefreshTiming({ jitterMs: 0, idleMs: 60000, gmailFeedUrl: ${JSON.stringify(base + "/atom")} })`);
      await env.evalIn(page.sessionId, "forceRefresh()");
      await sleep(400);
      const first = await env.evalIn(page.sessionId, `({
        title: ((document.querySelector(".mail-top h1") || {}).textContent || "").trim(),
        unread: ((document.querySelector(".mail-top p") || {}).textContent || "").trim(),
        rows: Array.from(document.querySelectorAll("button.mail")).map((el) => ({
          from: ((el.querySelector(".from") || {}).textContent || "").trim(),
          subject: ((el.querySelector(".subject") || {}).textContent || "").trim(),
          preview: ((el.querySelector(".preview") || {}).textContent || "").trim(),
          time: ((el.querySelector("time") || {}).textContent || "").trim(),
          timeFirst: el.firstElementChild.tagName === "TIME" && el.querySelector("time").getBoundingClientRect().right <= el.querySelector(".from").getBoundingClientRect().left &&
            el.querySelector("time").scrollWidth <= el.querySelector("time").clientWidth + 1,
          unread: el.classList.contains("unread")
        })),
        oldApp: /elenco messaggi/.test(document.body.textContent || ""),
        newsHidden: Boolean((document.getElementById("news") || {}).hidden),
        body: document.body.textContent || ""
      })`);
      const rowsOk = first.rows && first.rows.length === 4 &&
        first.rows[0].from === "Ada" && first.rows[0].subject === "Oggetto uno" && first.rows[0].preview === "Riassunto uno" &&
        /^\d{2}:\d{2}$/.test(first.rows[0].time || "") && first.rows[0].unread &&
        first.rows[1].from === "Bruno" && first.rows[1].subject === "(senza oggetto)";
      check("feed mostra elenco posta", first.title === "Posta in arrivo" && first.unread === "2 non lette" && rowsOk && first.newsHidden, JSON.stringify(first));
      check("data e ora per prime", first.rows.every((row) => row.timeFirst) && first.rows[2].time === "ieri 14:20" && /^\d{1,2} [a-z]{3} \d{4}$/.test(first.rows[3].time), JSON.stringify(first.rows.map((row) => [row.time, row.timeFirst])));
      if (process.env.SHOT) {
        for (const width of [1400, 480]) {
          await env.cdp("Emulation.setDeviceMetricsOverride", { width, height: 420, deviceScaleFactor: 1, mobile: false }, page.sessionId);
          await sleep(100);
          const shot = await env.cdp("Page.captureScreenshot", { format: "png" }, page.sessionId);
          require("fs").writeFileSync(process.env.SHOT + width + ".png", Buffer.from(shot.data, "base64"));
        }
        await env.cdp("Emulation.clearDeviceMetricsOverride", {}, page.sessionId);
      }
      check("feed nasconde il testo dell'app", first.oldApp === false, first.body);
      srv.setUnread(5);
      await env.evalIn(page.sessionId, "forceRefresh()");
      await sleep(300);
      const second = await env.evalIn(page.sessionId, `({
        unread: ((document.querySelector(".mail-top p") || {}).textContent || "").trim(),
        body: document.body.textContent || ""
      })`);
      check("feed aggiorna il conteggio", second && second.unread === "5 non lette", JSON.stringify(second));
      await env.swEval("setAppTiming({ gapMs: 0, gmailWorkerMs: 600000, stableMs: 200, maxMs: 4000 })");
      const mailBefore = srv.mailHits();
      await env.swEval("runAppRound()");
      await sleep(400);
      check("feed ok: niente visita Gmail subito", srv.mailHits() === mailBefore, String(srv.mailHits() - mailBefore));
      await env.swEval("setAppTiming({ gmailWorkerMs: 0, gapMs: 0 })");
      await env.swEval("runAppRound()");
      await env.evalIn(page.sessionId, "forceRefresh()");
      await sleep(800);
      const idle = await env.pop(`chrome.tabs.query({}).then((tabs) => tabs.filter((t) => (t.url || "").includes("idle.html")).map((t) => t.active))`);
      check("anche dopo 10 min equivalenti Gmail non si apre mai", srv.mailHits() === mailBefore && Array.isArray(idle) && idle.length === 0, JSON.stringify({ hits: srv.mailHits() - mailBefore, idle }));
    } else {
      check("feed mostra elenco posta", false, "copia assente");
      check("feed nasconde il testo dell'app", false, "copia assente");
      check("feed aggiorna il conteggio", false, "copia assente");
      check("feed ok: niente visita Gmail subito", false, "copia assente");
      check("anche dopo 10 min equivalenti Gmail non si apre mai", false, "copia assente");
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
