// Aspetto della posta: gruppi nuove/viste, Yahoo senza ore, scuro, 520 px, contrasto, clic, viste.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const MAIL_PATH = "/c/n/";
const LONG_FROM = "Associazione Culturale Quartiere Nord Est Molto Lunga Per Provare Il Taglio";
const LONG_SUBJECT = "Convocazione straordinaria per il rinnovo del consiglio e la revisione dello statuto interno";

function mailRow(from, subject, preview) {
  return `<div>
  <div role="link" data-test-id="message-list-item">
    <div>
      <div>
        <span role="checkbox"><svg viewBox="0 0 8 8"><path d="M0 0h8v8H0z"></path></svg></span>
        <div data-test-id="unread-indicator"><span></span></div>
        <div data-test-id="avatar-search-by-sender">
          <button aria-label="Cerca messaggi da ${from}">${from}</button>
        </div>
        <div title="${from.toLowerCase().replace(/\s+/g, ".")}@example.test">${from}</div>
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

function yahooHtml(mails) {
  const rows = mails.map((m) => mailRow(m.from, m.subject, m.preview)).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Yahoo Mail finta</title></head>
<body>
<div id="app">
  <div>
    <div data-test-id="virtual-list">
${rows}
    </div>
  </div>
</div>
</body></html>`;
}

function defaultMails() {
  return [
    { from: LONG_FROM, subject: LONG_SUBJECT, preview: "Anteprima lunga per il mittente e l'oggetto molto estesi della prima riga" },
    { from: "Ada Neri", subject: "", preview: "Ok grazie!" },
    { from: "Banca Esempio", subject: "Estratto conto disponibile", preview: "Il documento del mese è pronto nella tua area riservata" },
    { from: "Luca Ferri", subject: "Foto della gita", preview: "Te ne mando qualcuna, le altre sono troppo grandi" },
    { from: "Palestra Centro", subject: "Orari durante le feste", preview: "Restiamo chiusi il 25 e il 26 dicembre" },
    { from: "Biblioteca comunale", subject: "Il libro prenotato è arrivato", preview: "Puoi ritirarlo entro sette giorni" },
  ];
}

function startServer() {
  let mails = defaultMails();
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const send = (code, body) => {
      res.writeHead(code, { "content-type": "text/html; charset=utf-8" });
      res.end(body);
    };
    if (url === "/keep") return send(200, `<!doctype html><title>Custode</title><main><p>custode</p></main>`);
    if (url === "/" || url === "/mail" || url === MAIL_PATH || url === "/c/n") return send(200, yahooHtml(mails));
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    server,
    setMails: (list) => { mails = list; },
  })));
}

function parseRgb(s) {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(s || "");
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function relLum(rgb) {
  const f = (c) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}

function contrast(a, b) {
  const l1 = relLum(a);
  const l2 = relLum(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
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
    env = await startChrome("ramsaver-mail-look-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 5000, gapMs: 0, readerHost: '127.0.0.1' })");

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

    const light = await lightenMail();
    check("copia yahoo", light && light.ok, JSON.stringify(light || {}));
    const page = light && light.url ? await env.attachPage((u) => u === light.url) : null;
    check("pagina copia", Boolean(page), light && light.url);
    if (!page) throw new Error("copia assente");

    await env.evalIn(page.sessionId, `setRefreshTiming({ jitterMs: 0, idleMs: 60000, activeMs: 60000, readerHost: "127.0.0.1" })`);
    await env.evalIn(page.sessionId, "forceRefresh()");
    await sleep(800);

    const first = await env.evalIn(page.sessionId, `({
      title: ((document.querySelector(".mail-top h1") || {}).textContent || "").trim(),
      unread: ((document.querySelector(".mail-top p") || {}).textContent || "").trim(),
      rows: Array.from(document.querySelectorAll("button.mail")).map((el) => ({
        from: ((el.querySelector(".from") || {}).textContent || "").trim(),
        subject: ((el.querySelector(".subject") || {}).textContent || "").trim(),
        time: Boolean(el.querySelector("time")),
        unread: el.classList.contains("unread")
      })),
      times: document.querySelectorAll("button.mail time").length,
      newsHidden: Boolean((document.getElementById("news") || {}).hidden),
      mailbox: Boolean(document.querySelector("main.mailbox")),
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth
    })`);
    check("titolo posta in arrivo", first.title === "Posta in arrivo", first.title);
    check("yahoo senza colonna ora", first.times === 0 && first.rows && first.rows.length === 6, JSON.stringify({ times: first.times, n: first.rows && first.rows.length }));
    check("senza oggetto", first.rows && first.rows.some((r) => r.subject === "(senza oggetto)"), JSON.stringify(first.rows));
    check("mittente e oggetto lunghi", first.rows && first.rows[0] && first.rows[0].from === LONG_FROM && first.rows[0].subject === LONG_SUBJECT, JSON.stringify(first.rows && first.rows[0]));
    check("niente riquadro giallo", first.newsHidden === true, String(first.newsHidden));
    check("nessun conteggio inventato", !first.unread, first.unread);
    check("niente grassetto senza non letto", (first.rows || []).every((r) => !r.unread), JSON.stringify(first.rows));

    srv.setMails([{ from: "Nuovo Arrivo", subject: "Messaggio nuovo appena arrivato", preview: "Anteprima del messaggio nuovo" }].concat(defaultMails()));
    await env.evalIn(page.sessionId, "forceRefresh()");
    await sleep(500);
    const grouped = await env.evalIn(page.sessionId, `({
      heads: Array.from(document.querySelectorAll(".mail-part h2")).map((el) => (el.textContent || "").trim()),
      seenBtn: Array.from(document.querySelectorAll(".mail-part button")).map((el) => (el.textContent || "").trim()),
      newRows: Array.from(document.querySelectorAll(".mails.new button.mail .subject")).map((el) => (el.textContent || "").trim()),
      seenRows: Array.from(document.querySelectorAll("ol.mails:not(.new) button.mail")).length,
      newsHidden: Boolean((document.getElementById("news") || {}).hidden),
      tabTitle: document.title || "",
      news: typeof readNewsState === "function" ? readNewsState() : null
    })`);
    check("gruppi nuove e già viste", grouped.newRows && grouped.newRows.length === 1 && grouped.newRows[0] === "Messaggio nuovo appena arrivato" &&
      grouped.seenRows === 6 && /1 nuova dalle \d{2}:\d{2}/.test((grouped.heads || [])[0] || "") && (grouped.heads || []).includes("Già viste") &&
      (grouped.seenBtn || []).includes("Segna come viste"), JSON.stringify(grouped));
    check("novità salvate senza riquadro", grouped.newsHidden === true && grouped.news && grouped.news.newsCount === 1 && /^\(1\) /.test(grouped.tabTitle || ""), JSON.stringify(grouped));

    await env.evalIn(page.sessionId, `(() => {
      const btn = Array.from(document.querySelectorAll(".mail-part button")).find((el) => /Segna come viste/.test(el.textContent || ""));
      if (btn) btn.click();
    })()`);
    await sleep(250);
    const marked = await env.evalIn(page.sessionId, `({
      heads: Array.from(document.querySelectorAll(".mail-part h2")).map((el) => (el.textContent || "").trim()),
      newRows: document.querySelectorAll(".mails.new button.mail").length,
      rows: document.querySelectorAll("button.mail").length,
      tabTitle: document.title || "",
      news: typeof readNewsState === "function" ? readNewsState() : null
    })`);
    check("segna come viste", marked.newRows === 0 && marked.rows === 7 && !(marked.heads || []).length && marked.news && !marked.news.newsCount && !/^\(\d+\) /.test(marked.tabTitle || ""), JSON.stringify(marked));

    await env.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] }, page.sessionId);
    await sleep(80);
    const dark = await env.evalIn(page.sessionId, `({
      bg: getComputedStyle(document.documentElement).backgroundColor,
      fg: getComputedStyle(document.body).color,
      mail: (() => { const el = document.querySelector("button.mail"); return el ? getComputedStyle(el).color : ""; })(),
      mailBg: (() => { const el = document.querySelector("button.mail"); return el ? getComputedStyle(el).backgroundColor : ""; })()
    })`);
    const darkBg = parseRgb(dark.bg);
    check("schema scuro", darkBg && darkBg[0] < 80 && darkBg[1] < 80 && darkBg[2] < 90, JSON.stringify(dark));
    const darkFg = parseRgb(dark.mail || dark.fg);
    const darkRatio = darkFg && darkBg ? contrast(darkFg, darkBg) : 0;
    check("contrasto scuro almeno 4.5", darkRatio >= 4.5, String(darkRatio.toFixed ? darkRatio.toFixed(2) : darkRatio));

    await env.cdp("Emulation.setDeviceMetricsOverride", { width: 1900, height: 900, deviceScaleFactor: 1, mobile: false }, page.sessionId);
    await sleep(80);
    const wide = await env.evalIn(page.sessionId, `(() => {
      const el = document.querySelector("button.mail");
      return { rowW: el ? el.getBoundingClientRect().width : 0, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
    })()`);
    check("schermo largo: l'elenco usa tutta la larghezza", wide.rowW >= wide.cw * 0.95 && wide.sw <= wide.cw + 1, JSON.stringify(wide));
    if (process.env.SHOT) {
      const shot = await env.cdp("Page.captureScreenshot", { format: "png" }, page.sessionId);
      require("fs").writeFileSync(process.env.SHOT, Buffer.from(shot.data, "base64"));
    }
    await env.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] }, page.sessionId);
    await env.cdp("Emulation.setDeviceMetricsOverride", { width: 520, height: 800, deviceScaleFactor: 1, mobile: false }, page.sessionId);
    await sleep(80);
    const narrow = await env.evalIn(page.sessionId, `({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      fg: (() => { const el = document.querySelector("button.mail .from, button.mail"); return el ? getComputedStyle(el).color : ""; })(),
      bg: getComputedStyle(document.documentElement).backgroundColor,
      preview: (() => { const el = document.querySelector("button.mail .preview"); return el ? getComputedStyle(el).color : ""; })(),
      fromW: (() => { const el = document.querySelector("button.mail .from"); return el ? el.getBoundingClientRect().width : 0; })(),
      rowW: (() => { const el = document.querySelector("button.mail"); return el ? el.getBoundingClientRect().width : 0; })()
    })`);
    check("520 px senza scorrimento orizzontale", narrow && narrow.sw <= narrow.cw + 1, JSON.stringify({ sw: narrow && narrow.sw, cw: narrow && narrow.cw }));
    check("mittente lungo contenuto", narrow && narrow.fromW > 0 && narrow.rowW > 0 && narrow.fromW <= narrow.rowW + 1, JSON.stringify(narrow));
    const fg = parseRgb(narrow.fg);
    const bg = parseRgb(narrow.bg);
    const ratio = fg && bg ? contrast(fg, bg) : 0;
    const previewFg = parseRgb(narrow.preview);
    const previewRatio = previewFg && bg ? contrast(previewFg, bg) : 0;
    check("contrasto testo almeno 4.5", ratio >= 4.5 && previewRatio >= 4.5, JSON.stringify({ ratio, previewRatio }));

    await env.evalIn(page.sessionId, `document.getElementById("restore") && document.getElementById("restore").focus()`);
    let focused = null;
    for (let n = 0; n < 12; n++) {
      await env.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }, page.sessionId);
      await env.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }, page.sessionId);
      focused = await env.evalIn(page.sessionId, `(() => {
        const el = document.activeElement;
        if (!el || !el.classList || !el.classList.contains("mail")) return { mail: false, tag: el && el.tagName };
        const st = getComputedStyle(el);
        return { mail: true, outline: st.outlineStyle, width: st.outlineWidth, color: st.outlineColor };
      })()`);
      if (focused && focused.mail) break;
    }
    check("fuoco visibile da tastiera", focused && focused.mail && focused.outline !== "none" && parseFloat(focused.width) >= 1, JSON.stringify(focused));

    await env.pop(`chrome.tabs.update(${light.id}, { active: true })`);
    await sleep(150);
    await env.evalIn(page.sessionId, `document.querySelector("button.mail").click()`);
    let restored = false;
    let tabsAfter = [];
    for (let n = 0; n < 40; n++) {
      tabsAfter = await env.pop(`chrome.tabs.query({}).then((tabs) => tabs.map((t) => ({ id: t.id, url: t.url || "" })))`);
      const orig = (tabsAfter || []).find((t) => (t.url || "").includes(MAIL_PATH) && !(t.url || "").includes("light.html"));
      const still = (tabsAfter || []).some((t) => t.id === light.id && (t.url || "").includes("light.html"));
      if (orig && !still) { restored = true; break; }
      await sleep(150);
    }
    check("clic mail apre il sito vero", restored, JSON.stringify(tabsAfter));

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
