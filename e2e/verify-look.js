// Aspetto della pagina leggera: testo intero, novità nel gruppo, immagini, scuro, 520 px.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const ARTICLE = "Il corpo dell'articolo lungo resta un paragrafo distinto dalla premessa della pagina mista. ".repeat(4);
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAAAQBJRU5ErkJggg==",
  "base64"
);
const EDIT = /^\[?\s*(modifica\s*(\|\s*)?modifica (wikitesto|sorgente)|edit( source)?|modifica)\s*\]?$/i;
const COOKIE_WORDS = /^(necessari|preferenze|statistiche|marketing|mostra dettagli|accetta( tutti| tutto)?|rifiuta( tutti| tutto)?|personalizza|consenso|dettagli)$/i;
const NEW_HEAD = "Titolo notizia nuova arrivata adesso in prima pagina";

function mixedHtml(extraHead) {
  const stories = [
    ["Cronaca", "Prima notizia della griglia con occhiello e titolo lungo", "di Marta Neri"],
    ["Mondo", "Seconda notizia della griglia con occhiello e titolo lungo", "di Luca Blu"],
    ["Sport", "Terza notizia della griglia con occhiello e titolo lungo", "di Ada Verdi"],
    ["Cultura", extraHead || "Quarta notizia della griglia con occhiello e titolo lungo", "di Paolo Gialli"],
  ].map(([k, h, b], i) => `<p>${k} della sera</p>
<h2><a href="/n${i}">${h}</a></h2>
<p>${b}</p>`).join("");
  return `<!doctype html><meta charset="utf-8"><title>Pagina mista</title>
<main>
<p>Questo sito web utilizza i cookie</p>
<p>Utilizziamo i cookie per personalizzare i contenuti della pagina di prova.</p>
<p>Necessari</p>
<p>Preferenze</p>
<p>Accetta tutti</p>
<p><a href="/wiki?action=edit">modifica</a></p>
<h1>Pagina mista di prova visiva</h1>
<p>${TEXT} premessa-mista-xyz</p>
${stories}
<h2>Elenco con riga di dati</h2>
<p><a href="/elenco-uno">Voce elenco uno con titolo abbastanza lungo</a></p>
<p>120 points by <a href="/u1">utenteuno</a> | <a href="/c1">12 comments</a></p>
<p><a href="/elenco-due">Voce elenco due con titolo abbastanza lungo</a></p>
<p>88 points by <a href="/u2">utentedue</a> | <a href="/c2">4 comments</a></p>
<h2>Parole isolate della pagina</h2>
<p>Alfa</p><p>Beta</p><p>Gamma</p><p>Delta</p>
<h2>Tabella della pagina mista</h2>
<table>
<tr><td>Cella voce uno</td><td>Valore voce uno</td></tr>
<tr><td>Cella voce due</td><td>Valore voce due</td></tr>
</table>
<h2>Articolo lungo della pagina mista</h2>
<p>${ARTICLE} chiusura-articolo-lungo-xyz</p>
<p><img src="/pixel.png" alt="diagramma misto di prova" width="80" height="80"></p>
<h2>Schede prodotto in vetrina</h2>
<a href="/p1"><h3>Scheda prodotto uno in vetrina</h3><p>Descrizione prodotto uno con testo sufficiente.</p><small class="meta">€ 12,00</small></a>
<a href="/p2"><h3>Scheda prodotto due in vetrina</h3><p>Descrizione prodotto due con testo sufficiente.</p><small class="meta">€ 18,00</small></a>
<p>Riga finale della pagina mista di prova.</p>
${Array.from({ length: 18 }, (_, i) => `<p>Riempimento ${String.fromCharCode(65 + i)} per poter scorrere la copia della pagina mista.</p>`).join("")}
</main>`;
}

function startServer() {
  let extra = "";
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (url === "/pixel.png") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(PIXEL);
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(mixedHtml(extra));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    server,
    setHead: (v) => { extra = v; },
  })));
}

function blockText(b) {
  if (!b) return "";
  if (b.s) return b.s.map((s) => s.t).join("");
  if (b.t) return String(b.t);
  if (b.c) return b.c.join(" ");
  if (b.k === "card") return [b.t, b.x, b.m].filter(Boolean).join(" ");
  if (b.items) return (b.items || []).map(blockText).join("\n");
  return b.alt || "";
}

function flattenLines(blocks) {
  const out = [];
  const walk = (list) => {
    for (const b of list || []) {
      if (b.k === "group" && b.items) {
        walk(b.items);
        continue;
      }
      if (b.k === "card") {
        for (const part of [b.t, b.x, b.m]) {
          const t = String(part || "").replace(/\s+/g, " ").trim();
          if (t && /[\p{L}\p{N}]/u.test(t)) out.push(t);
        }
        continue;
      }
      if (b.k === "img") continue;
      if (b.k === "row" && Array.isArray(b.c)) {
        for (const cell of b.c) {
          const t = String(cell || "").replace(/\s+/g, " ").trim();
          if (t && /[\p{L}\p{N}]/u.test(t)) out.push(t);
        }
        continue;
      }
      const raw = blockText(b).replace(/\s+/g, " ").trim();
      if (raw && /[\p{L}\p{N}]/u.test(raw)) out.push(raw);
    }
  };
  walk(blocks);
  return out;
}

function expectedLines(blocks) {
  const lines = flattenLines(blocks);
  const out = [];
  let cookie = false;
  lines.forEach((t, i) => {
    if (!/[\p{L}\p{N}]/u.test(t) || EDIT.test(t)) return;
    if (i < 14 && /cookie/i.test(t)) { cookie = true; return; }
    if (cookie && i < 24 && COOKIE_WORDS.test(t)) return;
    out.push(t);
  });
  return out;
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
    env = await startChrome("ramsaver-look-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    const light = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/mista")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const t = await chrome.tabs.get(one.id);
      const token = ((t.url || "").split("#")[1] || "").split("&")[0];
      const got = await chrome.storage.session.get("page:" + token);
      return { ok: true, id: t.id, url: t.url, blocks: (got["page:" + token] || {}).blocks || [] };
    })()`);
    const page = light && light.url ? await env.attachPage((u) => u === light.url) : null;
    check("copia mista", Boolean(page), JSON.stringify({ ok: light && light.ok, n: light && light.blocks && light.blocks.length }));
    if (page) {
      const want = expectedLines(light.blocks || []);
      const seen = await env.evalIn(page.sessionId, `(() => {
        const root = document.getElementById("content");
        const text = (root && root.textContent || "").replace(/\\s+/g, " ");
        return { text, htmlHasCookie: /cookie/i.test(text), modifica: /\\bmodifica\\b/i.test(text),
          stories: document.querySelectorAll(".stories .story").length,
          entries: document.querySelectorAll(".entries .entry").length,
          cards: document.querySelectorAll(".card").length,
          tables: document.querySelectorAll("#content table").length,
          ph: Array.from(document.querySelectorAll(".img-ph")).map((el) => ({
            display: getComputedStyle(el).display,
            h: el.getBoundingClientRect().height
          })),
          imgs: document.querySelectorAll("#content img").length
        };
      })()`);
      let pos = 0;
      let missing = "";
      let dup = "";
      for (const line of want) {
        const i = (seen.text || "").indexOf(line, pos);
        if (i < 0) { missing = line; break; }
        const times = (seen.text || "").split(line).length - 1;
        if (times !== 1) { dup = line; break; }
        pos = i + line.length;
      }
      check("testo intero e in ordine", want.length > 8 && !missing && !dup, JSON.stringify({ n: want.length, missing, dup, head: want.slice(0, 4) }));
      check("cookie e modifica tolti", seen && !seen.htmlHasCookie && !seen.modifica, JSON.stringify({ cookie: seen && seen.htmlHasCookie, modifica: seen && seen.modifica }));
      check("griglia notizie e elenco", seen && seen.stories >= 3 && seen.entries >= 2 && seen.cards >= 1 && seen.tables >= 1, JSON.stringify(seen));
      check("niente riquadri vuoti", seen && seen.imgs === 0 && (seen.ph || []).every((p) => p.display === "none" || p.h === 0), JSON.stringify(seen && seen.ph));

      await env.evalIn(page.sessionId, "document.getElementById('show-images') && document.getElementById('show-images').click()");
      await sleep(200);
      const afterShow = await env.evalIn(page.sessionId, "document.querySelectorAll('#content img').length");
      check("Mostra immagini", afterShow >= 1, String(afterShow));

      await env.evalIn(page.sessionId, "forceRefresh()");
      const keptImg = await env.evalIn(page.sessionId, "document.querySelectorAll('#content img').length");
      check("immagini anche dopo aggiornamento", keptImg >= 1, String(keptImg));

      await env.evalIn(page.sessionId, `(() => {
        const first = document.querySelector(".stories .story");
        if (first) first.setAttribute("data-keep", "1");
        window.scrollTo(0, 360);
        return window.scrollY;
      })()`);
      srv.setHead(NEW_HEAD);
      await env.evalIn(page.sessionId, "forceRefresh()");
      await env.evalIn(page.sessionId, "forceRefresh()");
      const afterNews = await env.evalIn(page.sessionId, `({
        text: document.getElementById("content").textContent || "",
        fresh: Array.from(document.querySelectorAll("#content .fresh")).map((el) => (el.textContent || "").replace(/\\s+/g, " ").trim()),
        keep: Boolean(document.querySelector('.stories .story[data-keep="1"]')),
        scrollY: window.scrollY || document.documentElement.scrollTop || 0,
        links: Array.from(document.querySelectorAll("#news-list a")).map((a) => a.getAttribute("href") || ""),
        box: (document.getElementById("news-title") || {}).textContent || ""
      })`);
      const freshJoin = (afterNews.fresh || []).join(" | ");
      check("titolo nuovo presente", /arrivata adesso/.test(afterNews.text || ""), afterNews.text.slice(-80));
      check("solo il titolo nuovo evidenziato", (afterNews.fresh || []).some((t) => t.includes(NEW_HEAD) || NEW_HEAD.includes(t)) && (afterNews.fresh || []).filter((t) => /notizia della griglia|arrivata adesso/.test(t)).length === 1, freshJoin);
      check("salto dalla novità", (afterNews.links || []).some((h) => /^#news-pos-/.test(h)), JSON.stringify(afterNews.links));
      check("scorrimento tenuto", (afterNews.scrollY || 0) >= 240, String(afterNews.scrollY));
      check("articolo invariato riusato", afterNews.keep === true, String(afterNews.keep));

      await env.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] }, page.sessionId);
      await sleep(80);
      const dark = await env.evalIn(page.sessionId, `({
        scheme: getComputedStyle(document.documentElement).colorScheme,
        bg: getComputedStyle(document.documentElement).backgroundColor,
        fg: getComputedStyle(document.body).color
      })`);
      const darkBg = parseRgb(dark.bg);
      check("schema scuro", darkBg && darkBg[0] < 80 && darkBg[1] < 80 && darkBg[2] < 90, JSON.stringify(dark));

      await env.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] }, page.sessionId);
      await env.cdp("Emulation.setDeviceMetricsOverride", { width: 520, height: 800, deviceScaleFactor: 1, mobile: false }, page.sessionId);
      await sleep(80);
      const narrow = await env.evalIn(page.sessionId, `({
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
        body: getComputedStyle(document.body).color,
        bg: getComputedStyle(document.documentElement).backgroundColor,
        p: (() => { const el = document.querySelector("#content > p, #content .story h3, #content h2"); return el ? getComputedStyle(el).color : ""; })(),
        pbg: getComputedStyle(document.documentElement).backgroundColor
      })`);
      check("520 px senza scorrimento orizzontale", narrow && narrow.sw <= narrow.cw + 1, JSON.stringify({ sw: narrow && narrow.sw, cw: narrow && narrow.cw }));
      const fg = parseRgb(narrow.p || narrow.body);
      const bg = parseRgb(narrow.bg);
      const ratio = fg && bg ? contrast(fg, bg) : 0;
      check("contrasto testo almeno 4.5", ratio >= 4.5, String(ratio.toFixed ? ratio.toFixed(2) : ratio));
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
