// Pagina leggera: vista normale di sola lettura. Costruisce tutto con createElement e textContent.
(function lightPage() {
  "use strict";

  const api = globalThis.browser ?? chrome;
  const $ = (id) => document.getElementById(id);
  const LIGHT_COST_KB = 3 * 1024;

  function make(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function safeUrl(u) {
    try {
      const p = new URL(u).protocol;
      return p === "http:" || p === "https:" ? u : null;
    } catch {
      return null;
    }
  }

  function fmtWeight(kb) {
    const mb = kb / 1024;
    if (mb < 10) return "meno di 10 MB";
    return "circa " + Math.round(mb / 10) * 10 + " MB";
  }

  function spanNodes(spans) {
    const frag = document.createDocumentFragment();
    let before = null;
    for (const s of spans || []) {
      let node = document.createTextNode(s.t);
      if (s.c) { const e = make("code"); e.append(node); node = e; }
      if (s.b) { const e = make("strong"); e.append(node); node = e; }
      if (s.i) { const e = make("em"); e.append(node); node = e; }
      const href = s.h ? safeUrl(s.h) : null;
      if (href) {
        const a = make("a");
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.append(node);
        if (/^\(?https?:\/\//.test(String(s.t).trim())) a.className = "src";
        else if (before && before.h && /[\p{L}\p{N}]$/u.test(before.t) && /^[\p{L}\p{N}]/u.test(s.t)) a.className = "gap";
        node = a;
      }
      before = s;
      frag.append(node);
    }
    return frag;
  }

  const imageSlots = [];

  function imageBlock(b) {
    const wrap = make("div", "img-ph");
    wrap.append(make("span", null, "Immagine" + (b.alt ? ": " + b.alt : "")));
    imageSlots.push({ wrap, src: safeUrl(b.src), alt: b.alt || "" });
    return wrap;
  }

  function cardBlock(b) {
    const art = make("article", "card");
    const title = make("h3");
    const href = safeUrl(b.h || "");
    if (href) {
      const a = make("a", null, b.t);
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      title.append(a);
    } else {
      title.textContent = b.t;
    }
    art.append(title);
    if (b.x) art.append(make("p", null, b.x));
    if (b.m) art.append(make("p", "meta", b.m));
    return art;
  }

  function headingBlock(b) {
    const tag = b.n === 1 ? "h2" : b.n === 2 ? "h3" : "h4";
    const el = make(tag);
    el.append(spanNodes(b.s));
    return el;
  }

  function blockKey(b) {
    try {
      return JSON.stringify(b);
    } catch {
      return "";
    }
  }

  function stamp(el, key) {
    if (el && key) el.dataset.key = key;
    return el;
  }

  function groupBlock(g) {
    if (g.g === "msg") {
      const msg = make("section", g.who.me ? "msg me" : "msg");
      msg.append(make("p", "who", g.who.t));
      renderPlain(g.items, msg);
      return stamp(msg, blockKey(g));
    }
    const box = make(g.g === "story" || g.g === "entry" ? "article" : "div", g.g);
    if (g.g === "stories" || g.g === "entries") {
      for (const item of g.items) box.append(groupBlock(item));
    } else if (g.g === "panels") {
      for (const p of g.items) {
        const el = make("section", "panel");
        const head = make("h3");
        head.append(spanNodes(p.head.s));
        el.append(stamp(head, blockKey(p.head)));
        renderMixed(p.items, el);
        box.append(stamp(el, blockKey(p)));
      }
    } else if (g.g === "cards" || g.g === "nums" || g.g === "prose" || g.g === "unit") {
      renderMixed(g.items, box);
    } else if (g.g === "run") {
      for (const b of g.items) {
        const bit = make("p");
        bit.append(spanNodes(b.s));
        box.append(stamp(bit, blockKey(b)));
      }
    } else {
      if (g.kick) {
        const kick = make("p", "kick");
        kick.append(spanNodes(g.kick.s));
        box.append(stamp(kick, blockKey(g.kick)));
      }
      const head = make("h3");
      head.append(spanNodes(g.head.s));
      box.append(stamp(head, blockKey(g.head)));
      renderPlain(g.rest, box);
    }
    return stamp(box, blockKey(g));
  }

  function renderBlocks(blocks, parent) {
    renderMixed(cartavelinaArrange.arrange(blocks), parent);
  }

  function renderMixed(items, parent) {
    const plain = [];
    const flush = () => { if (plain.length) renderPlain(plain.splice(0), parent); };
    for (const b of items) {
      if (b.g) { flush(); parent.append(groupBlock(b)); } else plain.push(b);
    }
    flush();
  }

  function renderPlain(blocks, parent) {
    let list = null;
    let listOrdered = null;
    let listKey = "";
    let table = null;
    let tableKey = "";
    for (const b of blocks) {
      if (b.k === "li") {
        if (!list || listOrdered !== !!b.o) {
          list = make(b.o ? "ol" : "ul");
          listOrdered = !!b.o;
          listKey = "";
          parent.append(list);
        }
        const li = make("li");
        li.append(spanNodes(b.s));
        stamp(li, blockKey(b));
        list.append(li);
        listKey += blockKey(b);
        stamp(list, listKey);
        table = null;
        continue;
      }
      list = null;
      if (b.k === "row") {
        const className = b.h ? "topic-rows" : "";
        if (!table || table.className !== className) {
          table = make("table", className);
          tableKey = "";
          parent.append(table);
        }
        const tr = make("tr");
        for (const [i, cell] of b.c.entries()) {
          if (b.h) {
            const title = i === b.n;
            const td = make("td", title ? "topic-title" : i < b.n ? "topic-time" : null);
            td.append(spanNodes([{ t: cell, h: title ? b.h : null }]));
            tr.append(td);
            continue;
          }
          const line = cell.indexOf("\n");
          const td = make("td", null, line < 0 ? cell : cell.slice(0, line));
          if (line >= 0) td.append(make("span", "row-group", cell.slice(line)));
          tr.append(td);
        }
        stamp(tr, blockKey(b));
        table.append(tr);
        tableKey += blockKey(b);
        stamp(table, tableKey);
        continue;
      }
      table = null;
      let node = null;
      switch (b.k) {
        case "h":
          node = headingBlock(b);
          break;
        case "p": {
          node = make("p", cartavelinaArrange.isStamp(b) ? "stamp" : null);
          node.append(spanNodes(b.s));
          break;
        }
        case "q": {
          node = make("blockquote");
          node.append(spanNodes(b.s));
          break;
        }
        case "pre":
          node = make("pre", null, b.t);
          break;
        case "card":
          node = cardBlock(b);
          break;
        case "img":
          node = imageBlock(b);
          break;
        case "group": {
          node = make("details", b.t ? "topics" : null);
          node.append(make("summary", null, b.t ? b.t + " (" + b.n + ")" : b.n + " link"));
          renderPlain(b.items, node);
          break;
        }
        case "note":
          node = make("p", "notice", b.t);
          break;
        default:
          break;
      }
      if (node) parent.append(stamp(node, blockKey(b)));
    }
  }

  function showImages() {
    for (const slot of imageSlots) {
      if (!slot.src || !slot.wrap || slot.wrap.querySelector("img")) continue;
      const img = make("img");
      img.src = slot.src;
      img.alt = slot.alt;
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      slot.wrap.append(img);
    }
    $("show-images").disabled = true;
    $("img-count").textContent = "";
  }

  function parseLightHash() {
    const hash = location.hash.slice(1);
    const m = /^([0-9a-f]{32})&u=(.+)$/.exec(hash);
    if (!m) return { token: "", original: "" };
    let original = "";
    try {
      original = decodeURIComponent(m[2]);
    } catch {
      return { token: "", original: "" };
    }
    if (!safeUrl(original) && safeUrl(m[2])) original = m[2];
    if (!safeUrl(original)) return { token: "", original: "" };
    return { token: m[1], original };
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname || "";
    } catch {
      return "";
    }
  }

  function tileColor(host) {
    let h = 0;
    for (let i = 0; i < host.length; i++) h = (h * 31 + host.charCodeAt(i)) >>> 0;
    const hue = h % 360;
    return "hsl(" + hue + " 55% 38%)";
  }

  function drawMark(ctx, news) {
    ctx.beginPath();
    ctx.arc(24, 24, 7, 0, Math.PI * 2);
    ctx.fillStyle = news ? "#c2410c" : "#111111";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(24, 24, 3, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }

  function loadIcon(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("icon"));
      img.src = src;
    });
  }

  function setIconHref(href) {
    let link = document.querySelector('link[rel="icon"]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.appendChild(link);
    }
    link.href = href;
  }

  async function paintTabIcon(pageUrl, news) {
    const href = safeUrl(pageUrl || "");
    const host = href ? hostOf(href) : "";
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext("2d");
    let drawn = false;
    if (href) {
      try {
        const src = api.runtime.getURL("/_favicon/?pageUrl=" + encodeURIComponent(href) + "&size=32");
        const img = await loadIcon(src);
        ctx.drawImage(img, 0, 0, 32, 32);
        drawn = true;
      } catch {
        drawn = false;
      }
    }
    if (!drawn) {
      ctx.fillStyle = tileColor(host || "?");
      ctx.fillRect(0, 0, 32, 32);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 18px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText((host || "?").charAt(0).toUpperCase(), 16, 16);
    }
    drawMark(ctx, news);
    try {
      setIconHref(canvas.toDataURL("image/png"));
    } catch {
      // Canvas non disponibile: resta l'icona predefinita.
    }
  }

  const TEXT_SHAPE = 3;
  let newsCount = 0;
  let baseTitle = "";

  function applyTitle(title, fallback) {
    const t = typeof title === "string" ? cartavelinaTitle(title) : "";
    baseTitle = t || fallback || "";
    document.title = (newsCount > 0 ? "(" + newsCount + ") " : "") + baseTitle;
  }

  function showMissing(original, reason) {
    const href = safeUrl(original || "");
    const host = href ? new URL(href).hostname : "";
    applyTitle("", host);
    $("bar").hidden = !host;
    $("bar-site").textContent = host;
    $("bar-freed").textContent = "";
    $("restore").hidden = true;
    $("reopen").hidden = !href;
    $("notice").hidden = false;
    $("notice").textContent = href
      ? ((reason ? reason + " " : "") + "Non riesco a leggere il testo di questa pagina. Riprovo da sola. Puoi aprire il sito vero da questa scheda.")
      : "Questa pagina non è più disponibile e l'indirizzo originale non è valido.";
    paintTabIcon(href || "");
  }

  function reopenOriginal() {
    openRealSite();
  }

  function showRestoring() {
    $("bar").hidden = false;
    $("bar-freed").textContent = "Apro il sito vero…";
  }

  const REFRESH_TIMEOUT_MS = 15000;
  const REFRESH_CAP = 6 * 1024 * 1024;
  const BACKOFF_MAX_MS = 60 * 60 * 1000;
  const VISIT_STALE_MS = 20000;
  const NEWS_BOX_MAX = 20;
  const NEWS_STORE_MAX = 100;
  let liveEntry = null;
  let liveKey = "";
  let liveUrl = "";
  let liveToken = "";
  let refreshTimer = null;
  let backoffMs = 0;
  let newsPending = false;
  let newsSeen = false;
  let refreshBusy = false;
  let lastAttemptAt = 0;
  let nextDueAt = 0;
  let scheduleOrigin = 0;
  let refreshTiming = null;
  let scheduleSeq = 0;
  let newsState = null; // impronte per news.js; posta e cruscotto hanno il loro conteggio
  let newsSince = 0;
  let newsLines = [];
  let newsQuiet = false;
  let lastRoundNew = [];
  let volatileFlags = [];
  let quietCalm = 0;
  let openingSite = false;

  function fmtClock(ts) {
    const d = new Date(ts);
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  function setRefreshBar(text) {
    $("bar").hidden = false;
    $("bar-freed").textContent = text;
  }

  function textChars(blocks) {
    let n = 0;
    for (const b of blocks || []) {
      if (b.items) n += textChars(b.items);
      else if (b.s) n += b.s.map((s) => s.t).join("").trim().length;
      else if (b.t) n += String(b.t).trim().length;
      else if (b.c) n += b.c.join(" ").trim().length;
      else if (b.x) n += String((b.t || "") + " " + b.x).trim().length;
      else if (b.k === "mail") n += String((b.from || "") + " " + (b.subject || "") + " " + (b.preview || "")).trim().length;
    }
    return n;
  }

  function blockText(b) {
    if (!b) return "";
    if (b.s) return b.s.map((s) => s.t).join("");
    if (b.t) return String(b.t);
    if (b.c) return b.c.join(" ");
    if (b.x) return String((b.t || "") + " " + b.x);
    if (b.k === "mail") return [b.from, b.subject, b.preview].filter(Boolean).join(" ");
    if (b.items) return (b.items || []).map(blockText).join("\n");
    return b.alt || "";
  }

  function linesOf(blocks) {
    const out = [];
    let inMessage = false;
    for (const b of blocks || []) {
      if (b.k === "who") {
        inMessage = true;
        continue;
      }
      if (b.k === "group" && b.t) {
        out.push(...linesOf(b.items));
        continue;
      }
      const topic = b.k === "row" && b.h;
      const text = (topic ? b.c[b.n] || "" : blockText(b)).replace(/\s+/g, " ").trim();
      if (text) out.push({ text, norm: topic || inMessage ? text.toLowerCase() : normalizeNewsLine(text) });
    }
    return out;
  }

  function shortHash(s) {
    let h = 5381;
    const str = String(s || "");
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h) ^ str.charCodeAt(i);
    return (h >>> 0).toString(16);
  }

  function normalizeNewsLine(s) {
    return String(s || "")
      .replace(/^\s*(?:oggi|ieri|lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica|today|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?=\s|$)/i, " ")
      .replace(/\b\d{1,2}[:.]\d{2}(?::\d{2})?\b/g, " ")
      .replace(/\b\d{1,2}\s*[\/.\-]\s*\d{1,2}(?:\s*[\/.\-]\s*\d{2,4})?\b/g, " ")
      .replace(/\d+/g, " ")
      .replace(/\(\s*\)/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  // Giudica una lettura: restituisce le righe nuove confermate e quelle viste per la prima volta.
  function judgeNews(prevLines, nextLines, baseline) {
    const items = new Map();
    nextLines.forEach(({ text, norm }, index) => {
      const h = norm && shortHash(norm);
      if (h && !items.has(h)) items.set(h, { text, index, norm });
    });
    if (baseline) {
      newsState = cartavelinaNews.start(Array.from(items.keys()));
      return { news: [], first: [] };
    }
    if (!newsState) newsState = cartavelinaNews.start(newsNormsOf(prevLines).map(shortHash));
    const got = cartavelinaNews.step(newsState, Array.from(items.keys()));
    // Dove il contenuto ruota, una riga già contata e poi sparita non era una novità.
    if (got.rotating && !got.partial) {
      newsLines = newsLines.filter((n) => items.has(shortHash(n.norm || normalizeNewsLine(n.text))));
      newsCount = newsLines.length;
      newsPending = newsPending && newsCount > 0;
      if (!newsCount) newsSince = 0;
    }
    return { news: got.news.map((h) => items.get(h)), first: got.first.map((h) => items.get(h)) };
  }

  function saveSelection() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    return {
      text: String(sel),
      start: range.startOffset,
      end: range.endOffset,
    };
  }

  function restoreSelection(saved) {
    if (!saved || !saved.text) return;
    const walker = document.createTreeWalker($("content"), NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const i = node.nodeValue.indexOf(saved.text);
      if (i >= 0) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + saved.text.length);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
    }
  }

  function markFresh(el) {
    el.classList.add("fresh");
  }

  function normLine(el) {
    return ((el && el.textContent) || "").replace(/\s+/g, " ").trim();
  }

  function cardNewsText(el) {
    if (!el || !el.classList || !el.classList.contains("card")) return "";
    const subject = ((el.querySelector("h3") || {}).textContent || "").replace(/\s+/g, " ").trim();
    const sender = ((el.querySelector("p.meta") || {}).textContent || "").replace(/\s+/g, " ").trim();
    if (sender && subject) return sender + ": " + subject;
    return subject || sender;
  }

  function newsHit(root, want) {
    const nodes = Array.from((root || document).querySelectorAll(
      ".run p, .kick, .story h3, .story p, .entry h3, .entry p, p:not(.who), li, h2, h3, h4, tr, pre, blockquote, td, article"
    ));
    return nodes.find((n) => {
      const title = n.tagName === "TR" && n.querySelector(".topic-title");
      if (title) return normLine(title) === want;
      if (n.tagName === "TD" && n.parentElement.querySelector(".topic-title")) return false;
      if (normLine(n) === want) return true;
      if (cardNewsText(n) === want) return true;
      if (n.tagName === "TR") {
        return Array.from(n.children).map((td) => normLine(td)).filter(Boolean).join(" ") === want;
      }
      return false;
    }) || null;
  }

  function patchChildren(parent, nextEls, highlight, newsSet) {
    const oldNodes = Array.from(parent.children);
    const oldByKey = new Map();
    for (const el of oldNodes) {
      const k = el.dataset.key || "";
      if (k && !oldByKey.has(k)) oldByKey.set(k, el);
    }
    const used = new Set();
    for (const el of nextEls) {
      const k = el.dataset.key || "";
      let prev = k ? oldByKey.get(k) : null;
      if (prev && used.has(prev)) prev = null;
      const groupKind = ["stories", "entries", "topics"].find((kind) => el.classList.contains(kind));
      if (prev) {
        used.add(prev);
        parent.append(prev);
        continue;
      }
      if (groupKind) {
        const firstKey = el.children[0] && el.children[0].dataset ? el.children[0].dataset.key || "" : "";
        const oldGroup = oldNodes.find((n) => n.classList.contains(groupKind) && !used.has(n) && firstKey && n.children[0] && (n.children[0].dataset.key || "") === firstKey)
          || oldNodes.find((n) => n.classList.contains(groupKind) && !used.has(n));
        if (oldGroup) {
          used.add(oldGroup);
          patchChildren(oldGroup, Array.from(el.children), highlight, newsSet);
          if (k) oldGroup.dataset.key = k;
          parent.append(oldGroup);
          continue;
        }
      }
      if (highlight && (newsSet.has(normLine(el)) || newsSet.has(cardNewsText(el)))) markFresh(el);
      parent.append(el);
    }
    for (const el of oldNodes) {
      if (!used.has(el)) el.remove();
    }
  }

  function patchContent(blocks, highlight, newsLines) {
    const root = $("content");
    const shown = Boolean($("show-images") && $("show-images").disabled);
    imageSlots.length = 0;
    const holder = document.createElement("div");
    renderBlocks(blocks || [], holder);
    const holderSlots = imageSlots.slice();
    const newsSet = new Set((newsLines || []).map((n) => (n.text || "").replace(/\s+/g, " ").trim()));
    patchChildren(root, Array.from(holder.children), highlight, newsSet);
    imageSlots.length = 0;
    const byKey = new Map();
    for (const slot of holderSlots) {
      const key = slot.wrap && slot.wrap.dataset ? slot.wrap.dataset.key || "" : "";
      if (key && !byKey.has(key)) byKey.set(key, slot);
    }
    for (const wrap of root.querySelectorAll(".img-ph")) {
      const slot = byKey.get(wrap.dataset.key || "");
      imageSlots.push({ wrap, src: slot ? slot.src : null, alt: slot ? slot.alt : "" });
    }
    if (imageSlots.length) {
      $("imgbar").hidden = false;
      if (shown) showImages();
      else $("img-count").textContent = imageSlots.length === 1 ? "1 immagine nascosta" : imageSlots.length + " immagini nascoste";
    }
    if (highlight && newsLines && newsLines.length) {
      for (const item of newsLines) {
        const want = (item.text || "").replace(/\s+/g, " ").trim();
        const hit = newsHit(root, want);
        if (hit) {
          hit.classList.add("fresh");
          if (!hit.id) hit.id = "news-pos-" + item.index;
          item.anchor = hit.id;
        }
      }
    }
  }

  function bindNewsAnchors() {
    const root = $("content") || document;
    for (const item of newsLines) {
      item.anchor = "";
      const want = (item.text || "").replace(/\s+/g, " ").trim();
      const hit = newsHit(root, want);
      if (hit) {
        hit.classList.add("fresh");
        if (!hit.id) hit.id = "news-pos-" + (item.index || 0);
        item.anchor = hit.id;
      }
    }
  }

  function mailPageOn() {
    return Boolean(liveEntry && liveEntry.mailList);
  }

  // La posta segna le novità da sola: niente riquadro in cima.
  function paintOwnNews() {
    if (!mailPageOn()) return false;
    paintMailFromEntry();
    return true;
  }

  function renderNewsBox(items, since) {
    const box = $("news");
    const list = $("news-list");
    list.replaceChildren();
    if (!items || !items.length) {
      box.hidden = true;
      return;
    }
    $("news-title").textContent = "Novità dalle " + fmtClock(since || Date.now());
    for (const item of items.slice(0, NEWS_BOX_MAX)) {
      const li = make("li");
      const when = item.at ? fmtClock(item.at) + " · " : "";
      if (item.anchor) {
        const a = make("a", null, when + item.text);
        a.href = "#" + item.anchor;
        a.addEventListener("click", (ev) => {
          ev.preventDefault();
          const el = item.anchor ? document.getElementById(item.anchor) : null;
          if (el) {
            for (let node = el.parentElement; node; node = node.parentElement) {
              if (node.tagName === "DETAILS") node.open = true;
            }
            el.scrollIntoView({ block: "center" });
          }
        });
        li.append(a);
      } else {
        li.append(make("span", null, when + item.text));
      }
      list.append(li);
    }
    if (items.length > NEWS_BOX_MAX) {
      list.append(make("li", "news-more", "e altre " + (items.length - NEWS_BOX_MAX)));
    }
    box.hidden = mailPageOn();
  }

  async function persistNewsState() {
    if (!liveEntry) return;
    liveEntry.newsCount = newsCount;
    liveEntry.newsPending = newsPending;
    liveEntry.newsSince = newsSince;
    liveEntry.newsLines = newsLines.map((item) => ({ text: item.text, at: item.at, index: item.index, norm: item.norm, key: item.key || "" }));
    liveEntry.newsState = newsState;
    liveEntry.newsQuiet = newsQuiet;
    liveEntry.lastRoundNew = lastRoundNew.slice();
    liveEntry.volatileFlags = volatileFlags.slice();
    liveEntry.quietCalm = quietCalm;
    liveEntry.refreshWay = refreshWayOf(liveEntry);
    await saveLiveEntry();
  }

  function refreshWayOf(entry) {
    if (!entry) return "ferma";
    if (entry.refreshMode === "none" || entry.appPaused) return "ferma";
    if (entry.refreshMode === "mail") return "posta";
    if (entry.refreshMode === "simple" || entry.readerCopy) return "testo";
    if (entry.appCopy || entry.refreshMode === "app") return "app";
    return "testo";
  }

  function newsNormsOf(lines) {
    return (lines || []).map(({ text, norm }) => norm ?? normalizeNewsLine(text)).filter(Boolean);
  }

  function countGone(prevNorms, nextLines) {
    const next = new Set(newsNormsOf(nextLines));
    let gone = 0;
    for (const n of prevNorms || []) {
      if (!next.has(n)) gone += 1;
    }
    return gone;
  }

  function noteVolatility(newItems, nextLines) {
    const newCount = (newItems || []).length;
    const prevNew = lastRoundNew.slice();
    lastRoundNew = newsNormsOf(newItems);
    const volatile = newCount >= 5 && prevNew.length > 0 && countGone(prevNew, nextLines) >= prevNew.length / 2;
    volatileFlags.push(volatile);
    if (volatileFlags.length > 4) volatileFlags = volatileFlags.slice(-4);
    const hits = volatileFlags.filter(Boolean).length;
    if (!newsQuiet && volatileFlags.length >= 3 && hits >= 3) {
      newsQuiet = true;
      quietCalm = 0;
    } else if (newsQuiet) {
      if (volatile) quietCalm = 0;
      else quietCalm += 1;
      if (quietCalm >= 5) {
        newsQuiet = false;
        quietCalm = 0;
        volatileFlags = [];
      }
    }
    return volatile;
  }

  async function markNews(items) {
    if (!items.length || newsQuiet) return;
    const now = Date.now();
    const map = new Map();
    for (const old of newsLines) {
      const norm = old.norm || normalizeNewsLine(old.text);
      if (norm) map.set(norm, old);
    }
    for (const item of items) {
      const norm = item.norm ?? normalizeNewsLine(item.text);
      if (!norm) continue;
      const prev = map.get(norm);
      map.set(norm, {
        text: item.text,
        index: item.index,
        at: prev && prev.at ? prev.at : now,
        norm,
        key: item.key || (prev && prev.key) || "",
      });
    }
    newsLines = Array.from(map.values()).sort((a, b) => (b.at || 0) - (a.at || 0));
    if (newsLines.length > NEWS_STORE_MAX) newsLines = newsLines.slice(0, NEWS_STORE_MAX);
    newsCount = newsLines.length;
    newsPending = newsCount > 0;
    newsSeen = false;
    if (!newsSince) newsSince = now;
    if (!paintOwnNews()) bindNewsAnchors();
    renderNewsBox(newsLines, newsSince);
    applyTitle(liveEntry && liveEntry.title, liveEntry && liveEntry.site);
    await paintTabIcon(liveUrl, newsPending);
    await persistNewsState();
  }

  async function clearNews() {
    newsCount = 0;
    newsPending = false;
    newsSeen = false;
    newsSince = 0;
    newsLines = [];
    if (newsState) cartavelinaNews.look(newsState);
    renderNewsBox([], 0);
    applyTitle(liveEntry && liveEntry.title, liveEntry && liveEntry.site);
    await paintTabIcon(liveUrl, false);
    for (const el of document.querySelectorAll(".fresh")) el.classList.remove("fresh");
    paintOwnNews();
    await persistNewsState();
    await saveKnownMails();
  }

  async function saveLiveEntry() {
    if (!liveKey || !liveEntry) return;
    try {
      await api.storage.session.set({ [liveKey]: liveEntry });
    } catch {
      // Quota piena: la copia resta aggiornata in pagina.
    }
  }

  function sameBlocks(a, b) {
    try {
      return JSON.stringify(a || []) === JSON.stringify(b || []);
    } catch {
      return false;
    }
  }

  async function readRefreshMinutes() {
    try {
      const got = await api.storage.local.get(["refreshMinutes", "refreshDefaultMigrated"]);
      if (!got.refreshDefaultMigrated && got.refreshMinutes === 5) return 1;
      const n = Math.round(Number(got.refreshMinutes));
      if (!Number.isFinite(n)) return 1;
      return Math.min(240, Math.max(0, n));
    } catch {
      return 1;
    }
  }

  function retryAfterMs(res) {
    const raw = res && res.headers ? res.headers.get("Retry-After") : "";
    if (!raw) return 0;
    const sec = Number(raw);
    if (Number.isFinite(sec) && sec >= 0) return Math.min(BACKOFF_MAX_MS, sec * 1000);
    const when = Date.parse(raw);
    if (Number.isFinite(when)) return Math.min(BACKOFF_MAX_MS, Math.max(0, when - Date.now()));
    return 0;
  }

  async function readCapped(res) {
    const reader = res.body && res.body.getReader ? res.body.getReader() : null;
    if (!reader) {
      const text = await res.text();
      if (text.length > REFRESH_CAP) throw new Error("too-big");
      return text;
    }
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > REFRESH_CAP) {
        try { await reader.cancel(); } catch { /* lettura interrotta */ }
        throw new Error("too-big");
      }
      chunks.push(value);
    }
    const buf = new Uint8Array(size);
    let off = 0;
    for (const c of chunks) {
      buf.set(c, off);
      off += c.byteLength;
    }
    return new TextDecoder("utf-8").decode(buf);
  }

  function hostOfUrl(url) {
    try { return new URL(url).hostname; } catch { return ""; }
  }

  function urlLooksLogin(url) {
    return Boolean(globalThis.cartavelinaAuth && cartavelinaAuth.urlIsLoginAddress(url));
  }

  function prevCopyWasLogin() {
    if (!liveEntry || !globalThis.cartavelinaAuth) return false;
    return cartavelinaAuth.copyLooksLogin(liveEntry.title, linesOf(liveEntry.blocks).map((line) => line.text).join(" "));
  }

  function classifyHtmlAuth(html, url, original, status) {
    if (!globalThis.cartavelinaAuth) return { kind: "", login: false, challenge: false };
    const signals = cartavelinaAuth.signalsFromHtml(html);
    return cartavelinaAuth.classifyPageAuth({
      ...signals,
      url,
      originalUrl: original,
      status,
      prevWasLogin: prevCopyWasLogin(),
    });
  }

  function htmlLooksChallenge(html) {
    return classifyHtmlAuth(html, liveUrl, liveUrl).challenge;
  }

  function htmlLooksEmailLogin(html) {
    const auth = classifyHtmlAuth(html, liveUrl, liveUrl);
    return Boolean(auth.login);
  }

  async function handleAuthProblem(kind) {
    try {
      const resp = await api.runtime.sendMessage({ cmd: "login_suspect", kind: kind === "challenge" ? "challenge" : "login" });
      if (resp && resp.confirmed) return true;
      if (resp && resp.wait) {
        setRefreshBar("Controllo di nuovo l'accesso…");
        const wait = typeof resp.retryMs === "number" ? resp.retryMs : 10000;
        setTimeout(() => { askRefreshTurn().catch(() => {}); }, wait);
        return true;
      }
    } catch {
      // Senza worker la copia resta com'è.
    }
    return false;
  }

  function isGmailUrl(url) {
    try {
      const u = new URL(url);
      return /(^|\.)mail\.google\.com$/i.test(u.hostname);
    } catch {
      return false;
    }
  }

  const READER_APP_MS = 10 * 60 * 1000;

  async function readerForUrl(url) {
    try {
      const got = await api.storage.local.get("readerTestHost");
      if (got && typeof got.readerTestHost === "string" && got.readerTestHost) {
        globalThis.__cartavelinaReaderHost = got.readerTestHost;
      }
    } catch {
      // Host di prova assente.
    }
    if (refreshTiming && typeof refreshTiming.readerHost === "string" && refreshTiming.readerHost) {
      globalThis.__cartavelinaReaderHost = refreshTiming.readerHost;
    }
    if (!globalThis.cartavelinaReaders || typeof cartavelinaReaders.findReader !== "function") return null;
    return cartavelinaReaders.findReader(url);
  }

  function mailNorm(value) {
    return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  function mailKeyOf(item) {
    if (item && item.key) return String(item.key);
    return [mailNorm(item && item.from), mailNorm(item && item.subject), mailNorm(String((item && item.preview) || "").slice(0, 40))].join("|");
  }

  function cutMailPreview(value) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (text.length <= 160) return text;
    let cut = text.slice(0, 160);
    const space = cut.lastIndexOf(" ");
    if (space >= 40) cut = cut.slice(0, space);
    return cut.trim();
  }

  function blocksFromMailItems(items) {
    return (items || []).map((item) => {
      const block = {
        k: "mail",
        from: item.from || item.sender || "",
        subject: item.subject || "",
        preview: item.preview || item.summary || "",
        key: mailKeyOf(item),
      };
      if (item.time) block.time = item.time;
      if (item.unread === true || item.unread === false) block.unread = item.unread;
      return block;
    });
  }

  const MAIL_MONTHS = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
  let mailSnap = "";

  function mailSubjectText(item) {
    const subject = String((item && item.subject) || "").replace(/\s+/g, " ").trim();
    return subject || "(senza oggetto)";
  }

  function fmtMailTime(value) {
    if (value == null || value === "") return "";
    // Un testo che non è una data completa è già pronto da mostrare: "09:05", "3 ago".
    if (typeof value === "string" && !/^\d{4}-\d{2}-\d{2}/.test(value.trim())) return value.trim();
    const ts = typeof value === "number" ? value : Date.parse(value);
    if (!Number.isFinite(ts)) return "";
    const d = new Date(ts);
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startThat = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    if (startThat === startToday) return fmtClock(ts);
    if (startThat === startToday - 24 * 60 * 60 * 1000) return "ieri " + fmtClock(ts);
    return d.getDate() + " " + MAIL_MONTHS[d.getMonth()] + " " + (d.getFullYear() === now.getFullYear() ? fmtClock(ts) : d.getFullYear());
  }

  function unreadCountLabel(n) {
    return n === 1 ? "1 non letta" : String(n) + " non lette";
  }

  function newMailsLabel(n, since) {
    const clock = fmtClock(since || Date.now());
    return n === 1 ? "1 nuova dalle " + clock : String(n) + " nuove dalle " + clock;
  }

  function mailNewKeys(items) {
    if (!newsLines.length) return [];
    const keys = [];
    const keySet = new Set(newsLines.map((n) => n.key).filter(Boolean));
    const norms = new Set(newsLines.map((n) => n.norm || normalizeNewsLine(n.text)).filter(Boolean));
    for (const item of items || []) {
      const key = mailKeyOf(item);
      if (key && keySet.has(key)) {
        keys.push(key);
        continue;
      }
      const text = (item.from || "") + ": " + (item.subject || "");
      if (norms.has(normalizeNewsLine(text))) keys.push(key);
    }
    return keys;
  }

  function paintMailChrome(on) {
    const main = document.querySelector("main.column");
    if (main) main.classList.toggle("mailbox", Boolean(on));
    if (on) {
      $("head").hidden = true;
      $("notice").hidden = true;
      $("news").hidden = true;
      $("mail").hidden = true;
      $("imgbar").hidden = true;
    }
  }

  function fillMailButton(btn, item, showTime) {
    btn.type = "button";
    btn.className = "mail" + (item.unread === true ? " unread" : "") + (showTime ? " timed" : "");
    btn.dataset.key = mailKeyOf(item);
    let from = btn.querySelector(".from");
    if (!from) {
      from = make("span", "from");
      btn.append(from);
    }
    from.textContent = item.from || "";
    let line = btn.querySelector(".line");
    if (!line) {
      line = make("span", "line");
      btn.append(line);
    }
    let subject = line.querySelector(".subject");
    if (!subject) {
      subject = make("span", "subject");
      line.append(subject);
    }
    subject.textContent = mailSubjectText(item);
    let preview = line.querySelector(".preview");
    if (!preview) {
      preview = make("span", "preview");
      line.append(preview);
    }
    preview.textContent = item.preview || "";
    let timeEl = btn.querySelector("time");
    if (showTime) {
      if (!timeEl) {
        timeEl = make("time");
        btn.prepend(timeEl);
      }
      timeEl.textContent = fmtMailTime(item.time);
    } else if (timeEl) {
      timeEl.remove();
    }
  }

  function mailRowNode(item, showTime, oldByKey) {
    const key = mailKeyOf(item);
    const li = make("li");
    let btn = key && oldByKey.has(key) ? oldByKey.get(key) : null;
    if (btn) oldByKey.delete(key);
    else btn = make("button", "mail");
    fillMailButton(btn, item, showTime);
    li.append(btn);
    return li;
  }

  function renderMailList(items, newKeys) {
    const list = Array.isArray(items) ? items : [];
    const freshKeys = Array.isArray(newKeys) ? newKeys : [];
    const unread = liveEntry && typeof liveEntry.mailUnread === "number" ? liveEntry.mailUnread : null;
    const snap = JSON.stringify({
      items: list,
      newKeys: freshKeys,
      unread,
      since: newsSince || 0,
    });
    const root = $("content");
    if (snap === mailSnap && root.querySelector(".mail-top, .mail-empty, button.mail")) return;
    const oldByKey = new Map();
    for (const btn of root.querySelectorAll("button.mail")) {
      const key = btn.dataset.key || "";
      if (key && !oldByKey.has(key)) oldByKey.set(key, btn);
    }
    const active = document.activeElement;
    const activeKey = active && active.dataset ? active.dataset.key || "" : "";
    const showTime = list.some((item) => item && item.time);
    const frag = document.createDocumentFragment();
    const top = make("div", "mail-top");
    top.append(make("h1", null, "Posta in arrivo"));
    if (typeof unread === "number") top.append(make("p", null, unreadCountLabel(unread)));
    frag.append(top);
    if (!list.length) {
      frag.append(make("p", "mail-empty", isGmailUrl(liveUrl) ? "Nessuna mail non letta." : "Nessuna mail in arrivo."));
    } else {
      const freshSet = new Set(freshKeys);
      const fresh = list.filter((item) => freshSet.has(mailKeyOf(item)));
      const seen = list.filter((item) => !freshSet.has(mailKeyOf(item)));
      if (fresh.length) {
        const part = make("div", "mail-part");
        part.append(make("h2", null, newMailsLabel(fresh.length, newsSince)));
        const seenBtn = make("button", "quiet", "Segna come viste");
        seenBtn.type = "button";
        seenBtn.addEventListener("click", () => { clearNews().catch(() => {}); });
        part.append(seenBtn);
        frag.append(part);
        const neu = make("ol", "mails new");
        for (const item of fresh) neu.append(mailRowNode(item, showTime, oldByKey));
        frag.append(neu);
        const seenPart = make("div", "mail-part");
        seenPart.append(make("h2", null, "Già viste"));
        frag.append(seenPart);
      }
      const ol = make("ol", "mails");
      for (const item of (fresh.length ? seen : list)) ol.append(mailRowNode(item, showTime, oldByKey));
      frag.append(ol);
    }
    root.replaceChildren(frag);
    mailSnap = snap;
    paintMailChrome(true);
    if (activeKey) {
      const again = Array.from(root.querySelectorAll("button.mail")).find((btn) => btn.dataset.key === activeKey);
      if (again) again.focus();
    }
  }

  function paintMailFromEntry() {
    if (!liveEntry) return;
    liveEntry.mailList = true;
    renderMailList(liveEntry.blocks || [], mailNewKeys(liveEntry.blocks || []));
  }

  function blocksAreMail(blocks) {
    return Array.isArray(blocks) && blocks.length > 0 && blocks.every((b) => b && b.k === "mail");
  }

  function gmailUserIndex(url) {
    try {
      const m = /\/mail\/u\/(\d+)/.exec(new URL(url).pathname);
      return m ? m[1] : "0";
    } catch {
      return "0";
    }
  }

  function gmailFeedUrl(url) {
    return "https://mail.google.com/mail/u/" + gmailUserIndex(url) + "/feed/atom";
  }

  async function appSiteOff() {
    try {
      const got = await api.storage.local.get("noAppSites");
      const host = hostOf(liveUrl);
      return Array.isArray(got.noAppSites) && got.noAppSites.includes(host);
    } catch {
      return false;
    }
  }

  function paintAppButton(show, off) {
    $("app-off").hidden = !show;
    $("app-off").textContent = off ? "Aggiorna questa app" : "Non aggiornare questa app";
  }

  function isAppEntry(entry) {
    return Boolean(entry && (entry.appCopy || entry.refreshMode === "app" || entry.refreshMode === "mail") && entry.refreshMode !== "simple");
  }

  function gmailItemsFromFeed(mail) {
    return ((mail && mail.messages) || []).map((msg) => {
      const item = {
        from: msg.sender || "",
        subject: msg.subject || "",
        preview: cutMailPreview(msg.summary || ""),
        unread: true,
        key: mailKeyOf({ from: msg.sender, subject: msg.subject, preview: cutMailPreview(msg.summary || "") }),
      };
      if (msg.time) item.time = msg.time;
      return item;
    });
  }

  function parseAtom(xml) {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    if (doc.querySelector("parsererror")) throw new Error("xml");
    const full = doc.querySelector("fullcount");
    const unreadRaw = full ? String(full.textContent || "0").trim() : String(doc.querySelectorAll("entry").length);
    const unreadNum = Number(unreadRaw);
    const unread = Number.isFinite(unreadNum) ? unreadNum : 0;
    const messages = [];
    for (const entry of doc.querySelectorAll("entry")) {
      const title = ((entry.querySelector("title") || {}).textContent || "").trim();
      const summary = ((entry.querySelector("summary") || {}).textContent || "").trim();
      const author = entry.querySelector("author name") || entry.querySelector("author");
      const sender = author ? String(author.textContent || "").trim() : "";
      const timeEl = entry.querySelector("modified") || entry.querySelector("issued") || entry.querySelector("updated");
      const time = timeEl ? String(timeEl.textContent || "").trim() : "";
      messages.push({ sender, subject: title, summary, time });
    }
    return { ok: true, unread, messages };
  }

  async function fetchGmailFeed() {
    const feed = (refreshTiming && refreshTiming.gmailFeedUrl) || gmailFeedUrl(liveUrl);
    const res = await fetch(feed, {
      method: "GET",
      credentials: "include",
      redirect: "follow",
      cache: "no-cache",
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    });
    if (res.status === 401) throw new Error("feed-401");
    if (!res.ok) throw new Error("feed-" + res.status);
    const xml = await readCapped(res);
    return parseAtom(xml);
  }

  // Sotto questa quota del testo che già c'è, la lettura nuova è probabilmente incompleta.
  const SHORT_READ = 0.6;
  const HTML_ENOUGH = 0.75; // sotto, all'HTML da solo manca una parte: si legge la pagina aperta

  async function applyExtraction(extraction, opts) {
    const baseline = Boolean(opts && opts.baseline);
    const fromApp = Boolean(opts && opts.app);
    const fromMail = Boolean(opts && opts.mail);
    const prevChars = textChars(liveEntry.blocks);
    const newChars = extraction && typeof extraction.chars === "number" ? extraction.chars : textChars(extraction && extraction.blocks);
    const appLike = fromApp || fromMail || isAppEntry(liveEntry) || (extraction && extraction.app);
    if (!appLike && !liveEntry.refreshBaseline && prevChars > 0 && newChars < prevChars * HTML_ENOUGH) {
      liveEntry.appCopy = true;
      liveEntry.refreshMode = (await appSiteOff()) ? "none" : "app";
      liveEntry.notRefreshable = liveEntry.refreshMode === "none";
      setRefreshBar(liveEntry.refreshMode === "none" ? "App ferma" : "Passo all'aggiornamento dell'app");
      paintAppButton(true, liveEntry.refreshMode === "none");
      await saveLiveEntry();
      if (liveEntry.refreshMode === "app") await requestAppRefresh();
      return false;
    }
    if (!extraction) {
      liveEntry.refreshFail = true;
      setRefreshBar("Ultimo aggiornamento non riuscito");
      await saveLiveEntry();
      return false;
    }
    if (!appLike && newChars < 200) {
      liveEntry.appCopy = true;
      liveEntry.refreshMode = (await appSiteOff()) ? "none" : "app";
      await saveLiveEntry();
      if (liveEntry.refreshMode === "app") await requestAppRefresh();
      return false;
    }
    // Due letture corte di fila tengono il testo che c'è; alla terza la pagina è davvero cambiata.
    if (prevChars > 0 && newChars < prevChars * SHORT_READ) {
      const rounds = (liveEntry.shortAppRounds || 0) + 1;
      liveEntry.shortAppRounds = rounds;
      if (rounds < 3) {
        liveEntry.refreshFail = true;
        setRefreshBar("Ultimo aggiornamento non riuscito");
        await saveLiveEntry();
        return false;
      }
    }
    liveEntry.shortAppRounds = 0;
    if (liveEntry.mailList) {
      liveEntry.mailList = false;
      mailSnap = "";
      paintMailChrome(false);
      $("head").hidden = false;
    }
    const hadBaseline = Boolean(liveEntry.refreshBaseline);
    const prevLines = linesOf(liveEntry.blocks);
    const nextLines = linesOf(extraction.blocks);
    const changed = !sameBlocks(liveEntry.blocks, extraction.blocks) || (extraction.title && extraction.title !== liveEntry.title);
    const scrollY = window.scrollY || 0;
    const savedSel = saveSelection();
    // Copia fatta da una versione che divideva il testo in altro modo: la prima rilettura fa da base.
    const asBase = baseline || !hadBaseline || liveEntry.shape !== TEXT_SHAPE;
    const judged = judgeNews(prevLines, nextLines, asBase);
    if (changed && !asBase) noteVolatility(judged.first, nextLines);
    const newsItems = newsQuiet ? [] : judged.news;
    if (changed) {
      liveEntry.blocks = extraction.blocks || [];
      if (extraction.title) {
        liveEntry.title = extraction.title;
        $("title").textContent = extraction.title;
      }
      patchContent(liveEntry.blocks, newsItems.length > 0 || newsLines.length > 0, newsLines.length ? newsLines : newsItems);
      window.scrollTo(0, scrollY);
      document.documentElement.scrollTop = scrollY;
      document.body.scrollTop = scrollY;
      requestAnimationFrame(() => {
        window.scrollTo(0, scrollY);
        document.documentElement.scrollTop = scrollY;
      });
      restoreSelection(savedSel);
    }
    liveEntry.shape = TEXT_SHAPE;
    liveEntry.refreshBaseline = true;
    liveEntry.refreshedAt = Date.now();
    liveEntry.refreshFail = false;
    if (fromMail) {
      liveEntry.refreshMode = "mail";
      liveEntry.appCopy = true;
    } else if (fromApp || appLike) {
      liveEntry.refreshMode = (await appSiteOff()) ? "none" : "app";
      liveEntry.appCopy = true;
      liveEntry.notRefreshable = false;
    } else {
      liveEntry.refreshMode = "html";
      liveEntry.notRefreshable = false;
    }
    liveEntry.refreshWay = refreshWayOf(liveEntry);
    paintAppButton(isAppEntry(liveEntry), liveEntry.refreshMode === "none");
    if (newsQuiet) setRefreshBar("cambia a ogni lettura");
    else setRefreshBar("Aggiornata alle " + fmtClock(liveEntry.refreshedAt));
    applyTitle(liveEntry.title, liveEntry.site);
    if (newsQuiet) {
      await clearNews();
      setRefreshBar("cambia a ogni lettura");
    } else if (newsItems.length) await markNews(newsItems);
    else {
      if (newsLines.length) {
        bindNewsAnchors();
      }
      renderNewsBox(newsLines, newsSince);
      await paintTabIcon(liveUrl, newsPending);
      await persistNewsState();
    }
    return true;
  }

  function conditionalHeaders() {
    const h = {};
    if (liveEntry && liveEntry.etag) h["If-None-Match"] = liveEntry.etag;
    if (liveEntry && liveEntry.lastModified) h["If-Modified-Since"] = liveEntry.lastModified;
    return h;
  }

  async function fetchHtml(url) {
    const res = await fetch(url, {
      method: "GET",
      credentials: "include",
      redirect: "follow",
      cache: "no-cache",
      headers: conditionalHeaders(),
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    });
    return res;
  }

  async function distillHtml(html, url) {
    let parsed = new DOMParser().parseFromString(html, "text/html");
    const hasPassword = Boolean(parsed.querySelector('input[type="password"]'));
    const extraction = globalThis.distillDocument(parsed, url);
    parsed = null;
    return { extraction, hasPassword };
  }

  const MAIL_SEEN_MAX = 200;
  let knownSaved = "";

  function shortHash(text) {
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  // Si vedono solo le mail più recenti: togliendone una, in fondo ne risale una vecchia.
  // È nuova solo la mail sconosciuta che sta sopra una già conosciuta.
  function newMailIndexes(keys, prevKeys, seen) {
    const prev = new Set(prevKeys);
    let lastKnown = -1;
    keys.forEach((key, i) => { if (prev.has(key)) lastKnown = i; });
    const out = [];
    keys.forEach((key, i) => {
      if (!key || prev.has(key)) return;
      if (lastKnown >= 0 ? i < lastKnown : prevKeys.length < 3 || !seen.has(shortHash(key))) out.push(i);
    });
    return out;
  }

  // Le mail già viste restano su disco solo come impronte: dopo un riavvio l'elenco di prima non c'è più.
  function mailKnownKey() {
    return knownKey("mailKnown:");
  }

  function knownKey(prefix) {
    try {
      const u = new URL(liveUrl);
      return prefix + shortHash(u.host + u.pathname);
    } catch {
      return "";
    }
  }

  async function readKnownMails() {
    const key = mailKnownKey();
    if (!key) return [];
    const got = await api.storage.local.get(key).catch(() => ({}));
    return Array.isArray(got[key]) ? got[key] : [];
  }

  async function saveKnownMails() {
    const key = mailKnownKey();
    if (!key || !liveEntry || !Array.isArray(liveEntry.simpleKeys)) return;
    const pending = new Set(newsLines.map((n) => n.key).filter(Boolean).map(shortHash));
    const known = (liveEntry.mailSeen || []).filter((h) => !pending.has(h));
    const next = JSON.stringify(known);
    if (next === knownSaved) return;
    knownSaved = next;
    await api.storage.local.set({ [key]: known }).catch(() => { knownSaved = ""; });
  }

  // Senza nessuna mail in comune con prima non si sa cosa è arrivato: meglio nessuna novità che tutte.
  function mailsArrivedWhileOff(keys, known) {
    const seen = new Set(known);
    let lastKnown = -1;
    keys.forEach((key, i) => { if (seen.has(shortHash(key))) lastKnown = i; });
    return keys.map((_, i) => i).filter((i) => i < lastKnown && keys[i] && !seen.has(shortHash(keys[i])));
  }

  async function applySimpleRead(read, opts) {
    const fromMail = Boolean(opts && opts.mail);
    const items = (read && read.items) || [];
    const blocks = blocksFromMailItems(items);
    const keys = blocks.map((item) => item.key).filter(Boolean);
    const prevKeys = Array.isArray(liveEntry.simpleKeys) ? liveEntry.simpleKeys : [];
    const hadSimple = Array.isArray(liveEntry.simpleKeys);
    const recovered = Boolean(liveEntry.recovered) && !hadSimple;
    if (recovered) {
      liveEntry.mailSeen = await readKnownMails();
      newsLines = [];
      newsCount = 0;
      newsPending = false;
      newsSince = 0;
    }
    delete liveEntry.recovered;
    const unreadKnown = typeof (read && read.unread) === "number";
    const unreadChanged = unreadKnown ? liveEntry.mailUnread !== read.unread : typeof liveEntry.mailUnread === "number";
    const changed = !sameBlocks(liveEntry.blocks, blocks) || (read.title && read.title !== liveEntry.title) || unreadChanged || !liveEntry.mailList || recovered;
    const scrollY = window.scrollY || 0;
    const savedSel = saveSelection();
    let newsItems = [];
    // La prima lettura dell'elenco fa da riferimento: di novità ne può dare solo rispetto a un elenco di prima.
    if (changed && (hadSimple || recovered)) {
      const seen = new Set(liveEntry.mailSeen || []);
      const allKeys = items.map(mailKeyOf);
      const fresh = new Set(hadSimple ? newMailIndexes(allKeys, prevKeys, seen) : mailsArrivedWhileOff(allKeys, liveEntry.mailSeen));
      items.forEach((item, index) => {
        const key = mailKeyOf(item);
        if (!key || !fresh.has(index)) return;
        newsItems.push({ text: (item.from || "") + ": " + (item.subject || ""), index, key });
      });
      noteVolatility(newsItems, items.map((item) => ({ text: (item.from || "") + ": " + (item.subject || "") })));
      if (newsQuiet) newsItems = [];
    }
    if (changed) {
      liveEntry.blocks = blocks;
      liveEntry.mailList = true;
      if (unreadKnown) liveEntry.mailUnread = read.unread;
      else delete liveEntry.mailUnread;
      if (read.title) {
        liveEntry.title = read.title;
        $("title").textContent = read.title;
      }
      renderMailList(liveEntry.blocks, newsItems.length ? newsItems.map((n) => n.key).filter(Boolean) : mailNewKeys(liveEntry.blocks));
      window.scrollTo(0, scrollY);
      document.documentElement.scrollTop = scrollY;
      document.body.scrollTop = scrollY;
      restoreSelection(savedSel);
    }
    liveEntry.simpleKeys = keys;
    liveEntry.mailSeen = Array.from(new Set((liveEntry.mailSeen || []).concat(keys.map(shortHash)))).slice(-MAIL_SEEN_MAX);
    liveEntry.simpleFail = 0;
    liveEntry.refreshBaseline = true;
    liveEntry.refreshedAt = Date.now();
    liveEntry.refreshFail = false;
    if (fromMail) {
      liveEntry.appCopy = true;
      liveEntry.readerCopy = false;
      liveEntry.refreshMode = (await appSiteOff()) ? "none" : "mail";
    } else {
      liveEntry.appCopy = false;
      liveEntry.readerCopy = true;
      liveEntry.refreshMode = (await appSiteOff()) ? "none" : "simple";
    }
    liveEntry.notRefreshable = liveEntry.refreshMode === "none";
    liveEntry.refreshWay = refreshWayOf(liveEntry);
    paintAppButton(true, liveEntry.refreshMode === "none");
    if (newsQuiet) setRefreshBar("cambia a ogni lettura");
    else setRefreshBar("Aggiornata alle " + fmtClock(liveEntry.refreshedAt));
    applyTitle(liveEntry.title, liveEntry.site);
    if (newsQuiet) {
      await clearNews();
      setRefreshBar("cambia a ogni lettura");
    } else if (newsItems.length) await markNews(newsItems);
    else {
      if (newsLines.length) {
        paintMailFromEntry();
        renderNewsBox(newsLines, newsSince);
      } else renderNewsBox([], 0);
      await persistNewsState();
    }
    await saveKnownMails();
    return true;
  }

  async function noteSimpleFail(beforeVisit) {
    const fails = (liveEntry.simpleFail || 0) + 1;
    liveEntry.simpleFail = fails;
    liveEntry.refreshFail = true;
    setRefreshBar("Ultimo aggiornamento non riuscito");
    await saveLiveEntry();
    if (fails < 2) return;
    if (await appSiteOff()) return;
    const gap = refreshTiming && typeof refreshTiming.readerAppMs === "number" ? refreshTiming.readerAppMs : READER_APP_MS;
    const last = typeof liveEntry.readerAppAt === "number" ? liveEntry.readerAppAt : 0;
    if (last && Date.now() - last < gap) return;
    liveEntry.readerAppAt = Date.now();
    if (beforeVisit) beforeVisit();
    await saveLiveEntry();
    await requestAppRefresh();
  }

  async function refreshLoaded(reader) {
    const host = hostOfUrl(liveUrl);
    const codes = (await api.storage.session.get("mailSessions")).mailSessions || {};
    let read = null;
    try {
      read = await reader.load(liveUrl, codes[host] || "", REFRESH_TIMEOUT_MS);
    } catch (err) {
      const slow = err && (err.status === 403 || err.status === 429 || err.status >= 500);
      if (slow) {
        backoffMs = Math.min(BACKOFF_MAX_MS, backoffMs ? backoffMs * 2 : 60000);
        err.backoff = backoffMs;
      }
      throw err;
    }
    if (!read) {
      await noteSimpleFail();
      return;
    }
    if (read.login) {
      await handleAuthProblem("login");
      return;
    }
    await applySimpleRead(read);
    backoffMs = 0;
    api.runtime.sendMessage({ cmd: "login_clear" }).catch(() => {});
  }

  async function refreshSimple(reader) {
    if (!liveUrl || !liveEntry) return;
    if (typeof navigator.onLine === "boolean" && navigator.onLine === false) return;
    if (reader.load) {
      await refreshLoaded(reader);
      return;
    }
    const res = await fetchHtml(liveUrl);
    if (res.status === 304) {
      liveEntry.refreshBaseline = true;
      liveEntry.refreshedAt = Date.now();
      liveEntry.refreshFail = false;
      liveEntry.simpleFail = 0;
      setRefreshBar("Aggiornata alle " + fmtClock(liveEntry.refreshedAt));
      backoffMs = 0;
      await saveLiveEntry();
      return;
    }
    if (res.status === 403 || res.status === 429 || res.status >= 500) {
      const wait = retryAfterMs(res) || Math.min(BACKOFF_MAX_MS, Math.max(60000, (backoffMs || 60000) * (backoffMs ? 2 : 1)));
      backoffMs = Math.min(BACKOFF_MAX_MS, wait);
      liveEntry.refreshFail = true;
      setRefreshBar("Ultimo aggiornamento non riuscito");
      api.runtime.sendMessage({ cmd: "login_clear" }).catch(() => {});
      const err = new Error("http-" + res.status);
      err.backoff = backoffMs;
      throw err;
    }
    if (res.status === 401) {
      await handleAuthProblem("login");
      return;
    }
    if (!res.ok) {
      liveEntry.refreshFail = true;
      setRefreshBar("Ultimo aggiornamento non riuscito");
      return;
    }
    const etag = res.headers.get("etag");
    const lastMod = res.headers.get("last-modified");
    if (etag) liveEntry.etag = etag;
    if (lastMod) liveEntry.lastModified = lastMod;
    const finalUrl = res.url || liveUrl;
    if (hostOfUrl(finalUrl) && hostOfUrl(finalUrl) !== hostOfUrl(liveUrl)) {
      if (urlLooksLogin(finalUrl) && globalThis.cartavelinaAuth && cartavelinaAuth.leftOwnAddress(liveUrl, finalUrl)) {
        await handleAuthProblem("login");
        return;
      }
      liveEntry.refreshFail = true;
      setRefreshBar("Ultimo aggiornamento non riuscito");
      return;
    }
    if (urlLooksLogin(finalUrl) && globalThis.cartavelinaAuth && cartavelinaAuth.leftOwnAddress(liveUrl, finalUrl)) {
      await handleAuthProblem("login");
      return;
    }
    const ctype = (res.headers.get("content-type") || "").toLowerCase();
    if (ctype && !/html|xml/.test(ctype)) {
      liveEntry.refreshFail = true;
      setRefreshBar("Ultimo aggiornamento non riuscito");
      return;
    }
    let html = await readCapped(res);
    const auth = classifyHtmlAuth(html, finalUrl, liveUrl, res.status);
    if (auth.challenge) {
      html = null;
      await handleAuthProblem("challenge");
      return;
    }
    if (auth.login) {
      html = null;
      await handleAuthProblem("login");
      return;
    }
    const read = reader.read(html, liveUrl);
    html = null;
    if (!read) {
      await noteSimpleFail();
      return;
    }
    await applySimpleRead(read);
    backoffMs = 0;
    api.runtime.sendMessage({ cmd: "login_clear" }).catch(() => {});
  }

  async function refreshHtml() {
    if (!liveUrl || !liveEntry) return;
    if (typeof navigator.onLine === "boolean" && navigator.onLine === false) return;
    const res = await fetchHtml(liveUrl);
    if (res.status === 304) {
      liveEntry.refreshBaseline = true;
      liveEntry.refreshedAt = Date.now();
      liveEntry.refreshFail = false;
      setRefreshBar("Aggiornata alle " + fmtClock(liveEntry.refreshedAt));
      backoffMs = 0;
      const lines = linesOf(liveEntry.blocks);
      const same = newsState && !newsQuiet ? judgeNews(lines, lines, false).news : [];
      if (same.length) await markNews(same);
      else await persistNewsState();
      return;
    }
    if (res.status === 403 || res.status === 429 || res.status >= 500) {
      const wait = retryAfterMs(res) || Math.min(BACKOFF_MAX_MS, Math.max(60000, (backoffMs || 60000) * (backoffMs ? 2 : 1)));
      backoffMs = Math.min(BACKOFF_MAX_MS, wait);
      liveEntry.refreshFail = true;
      setRefreshBar("Ultimo aggiornamento non riuscito");
      api.runtime.sendMessage({ cmd: "login_clear" }).catch(() => {});
      const err = new Error("http-" + res.status);
      err.backoff = backoffMs;
      throw err;
    }
    if (res.status === 401) {
      await handleAuthProblem("login");
      return;
    }
    if (!res.ok) {
      liveEntry.refreshFail = true;
      setRefreshBar("Ultimo aggiornamento non riuscito");
      return;
    }
    const etag = res.headers.get("etag");
    const lastMod = res.headers.get("last-modified");
    if (etag) liveEntry.etag = etag;
    if (lastMod) liveEntry.lastModified = lastMod;
    const finalUrl = res.url || liveUrl;
    if (hostOfUrl(finalUrl) && hostOfUrl(finalUrl) !== hostOfUrl(liveUrl)) {
      if (urlLooksLogin(finalUrl) && globalThis.cartavelinaAuth && cartavelinaAuth.leftOwnAddress(liveUrl, finalUrl)) {
        await handleAuthProblem("login");
        return;
      }
      liveEntry.refreshFail = true;
      setRefreshBar("Ultimo aggiornamento non riuscito");
      return;
    }
    if (urlLooksLogin(finalUrl) && globalThis.cartavelinaAuth && cartavelinaAuth.leftOwnAddress(liveUrl, finalUrl)) {
      await handleAuthProblem("login");
      return;
    }
    const ctype = (res.headers.get("content-type") || "").toLowerCase();
    if (ctype && !/html|xml/.test(ctype)) {
      liveEntry.refreshFail = true;
      setRefreshBar("Ultimo aggiornamento non riuscito");
      return;
    }
    let html = await readCapped(res);
    const auth = classifyHtmlAuth(html, finalUrl, liveUrl, res.status);
    const { extraction, hasPassword } = await distillHtml(html, liveUrl);
    html = null;
    if (auth.challenge) {
      await handleAuthProblem("challenge");
      return;
    }
    if (auth.login || (hasPassword && !prevCopyWasLogin() && ((extraction && extraction.chars) || 0) < 600)) {
      await handleAuthProblem("login");
      return;
    }
    const baseline = !liveEntry.refreshBaseline;
    await applyExtraction(extraction, { baseline, app: Boolean(extraction && extraction.app) });
    backoffMs = 0;
    api.runtime.sendMessage({ cmd: "login_clear" }).catch(() => {});
  }

  async function requestAppRefresh() {
    const resp = await api.runtime.sendMessage({ cmd: "app_refresh", url: liveUrl });
    if (resp && (resp.login || resp.challenge || resp.confirmed)) {
      if (resp.wait) setRefreshBar("Controllo di nuovo l'accesso…");
      if (resp.wait && typeof resp.retryMs === "number") {
        setTimeout(() => { askRefreshTurn().catch(() => {}); }, resp.retryMs);
      }
      return;
    }
    if (resp && resp.kept) {
      liveEntry.refreshFail = true;
      setRefreshBar("Ultimo aggiornamento non riuscito");
      await saveLiveEntry();
      return;
    }
    if (!resp || !resp.ok) {
      liveEntry.refreshFail = true;
      if (resp && resp.paused) {
        liveEntry.appPaused = true;
        liveEntry.refreshMode = "none";
        setRefreshBar(resp.reason || "Aggiornamento delle app spento fino al prossimo avvio del browser");
      } else {
        setRefreshBar((resp && resp.reason) || "Ultimo aggiornamento non riuscito");
      }
      liveEntry.refreshWay = refreshWayOf(liveEntry);
      await saveLiveEntry();
      return;
    }
    if (resp.extraction) {
      await applyExtraction(resp.extraction, { baseline: !liveEntry.refreshBaseline, app: true });
    }
  }

  async function refreshMailThenMaybeApp() {
    try {
      const mail = await fetchGmailFeed();
      liveEntry.mail = mail;
      liveEntry.mailOk = true;
      await applySimpleRead({
        title: liveEntry.title,
        items: gmailItemsFromFeed(mail),
        unread: mail.unread,
      }, { mail: true });
      await api.runtime.sendMessage({ cmd: "gmail_feed_ok", url: liveUrl });
      return;
    } catch (err) {
      if (String(err && err.message) === "feed-401") {
        await handleAuthProblem("login");
        return;
      }
      await noteSimpleFail(() => {
        liveEntry.mailOk = false;
        liveEntry.mailList = false;
        mailSnap = "";
        $("mail").hidden = true;
      });
    }
  }

  async function runRefresh(forceApp) {
    if (refreshBusy || !liveEntry) return;
    refreshBusy = true;
    lastAttemptAt = Date.now();
    nextDueAt = 0;
    const work = async () => {
      try {
        const off = await appSiteOff();
        const reader = await readerForUrl(liveUrl);
        if (reader) {
          if (off) {
            liveEntry.refreshMode = "none";
            liveEntry.refreshWay = "ferma";
            setRefreshBar("App ferma");
            paintAppButton(true, true);
            await saveLiveEntry();
            return;
          }
          await refreshSimple(reader);
          return;
        }
        const gmail = isGmailUrl(liveUrl) || Boolean(refreshTiming && refreshTiming.gmailFeedUrl);
        if (gmail && !off) {
          await refreshMailThenMaybeApp();
          return;
        }
        const useApp = Boolean(forceApp) || isAppEntry(liveEntry);
        if (useApp) {
          if (off) {
            liveEntry.refreshMode = "none";
            liveEntry.refreshWay = "ferma";
            setRefreshBar("App ferma");
            paintAppButton(true, true);
            await saveLiveEntry();
            return;
          }
          await requestAppRefresh();
        } else {
          await refreshHtml();
        }
      } catch (err) {
        liveEntry.refreshFail = true;
        setRefreshBar("Ultimo aggiornamento non riuscito");
        api.runtime.sendMessage({ cmd: "login_clear" }).catch(() => {});
        if (!err || !err.backoff) {
          backoffMs = Math.min(BACKOFF_MAX_MS, backoffMs ? backoffMs * 2 : 60000);
        }
      }
    };
    try {
      await work();
    } finally {
      refreshBusy = false;
    }
  }

  async function tabIsActive() {
    try {
      const selfTab = await api.tabs.getCurrent();
      if (selfTab) return Boolean(selfTab.active);
    } catch {
      // Senza scheda corrente resta la visibilità.
    }
    return document.visibilityState === "visible";
  }

  async function onBecameVisible() {
    if (newsPending) newsSeen = true;
    if (!liveEntry) return;
    const age = Date.now() - (liveEntry.refreshedAt || liveEntry.createdAt || 0);
    const stale = refreshTiming && typeof refreshTiming.visitMs === "number" ? refreshTiming.visitMs : VISIT_STALE_MS;
    if (age >= stale) askRefreshTurn().catch(() => {});
  }

  async function onBecameHidden() {
    if (newsSeen && newsPending) await clearNews();
  }

  function jitterMs() {
    if (refreshTiming && typeof refreshTiming.jitterMs === "number") return Math.max(0, refreshTiming.jitterMs);
    return Math.floor(Math.random() * 4000);
  }

  function waitMs(mins) {
    if (refreshTiming) {
      const n = refreshTiming.idleMs != null ? refreshTiming.idleMs : refreshTiming.activeMs;
      if (typeof n === "number" && Number.isFinite(n) && n >= 0) return n;
    }
    return mins * 60 * 1000;
  }

  function backoffActive() {
    if (!backoffMs) return false;
    const origin = lastAttemptAt || (liveEntry && liveEntry.refreshedAt) || 0;
    return origin && Date.now() - origin < backoffMs;
  }

  async function askRefreshTurn() {
    try {
      await api.runtime.sendMessage({ cmd: "refresh_now", empty: !liveEntry });
    } catch {
      // Senza worker la copia resta com'è.
    }
  }

  function scheduleRefresh() {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = null;
  }

  async function openRealSite(url) {
    if (openingSite) return;
    openingSite = true;
    const btn = $("restore");
    btn.disabled = true;
    $("reopen").disabled = true;
    try {
      const resp = await api.runtime.sendMessage({ cmd: "restore_self", url });
      if (!resp || !resp.ok) {
        openingSite = false;
        btn.disabled = false;
        $("reopen").disabled = false;
        $("bar-freed").textContent = resp?.reason || "Apertura non riuscita.";
      }
    } catch (err) {
      openingSite = false;
      btn.disabled = false;
      $("reopen").disabled = false;
      $("bar-freed").textContent = "Apertura non riuscita: " + (err?.message ?? err);
    }
  }

  function nothingFocused() {
    const el = document.activeElement;
    return !el || el === document.body || el === document.documentElement;
  }

  function showWaitingCopy(savedTitle, original) {
    const host = hostOf(original);
    applyTitle(savedTitle, host);
    $("bar").hidden = false;
    $("bar-site").textContent = original || host;
    $("restore").hidden = false;
    $("title").textContent = savedTitle || host;
    $("head").hidden = false;
    setRefreshBar("Sto leggendo la pagina…");
  }

  async function refillIfMissing() {
    const parsed = parseLightHash();
    if (!parsed.token || !parsed.original) return false;
    const key = "page:" + parsed.token;
    let entry = null;
    try {
      const got = await api.storage.session.get(key);
      entry = got[key] || null;
    } catch {
      entry = null;
    }
    if (entry && (entry.textLost || entry.mailList || (Array.isArray(entry.blocks) && entry.blocks.length))) return false;
    const savedTitle = await diskTitle(parsed.original);
    showWaitingCopy(savedTitle, parsed.original);
    const recovered = await recoverMissing(parsed.token, parsed.original);
    if (recovered && recovered.entry) {
      await bootEntry(recovered.entry, parsed, key);
      return true;
    }
    return false;
  }

  async function diskTitle(original) {
    try {
      const meta = await api.runtime.sendMessage({ cmd: "light_meta" });
      if (meta && meta.title) return cartavelinaTitle(meta.title);
    } catch {
      // Titolo di riserva dopo.
    }
    return "";
  }

  async function recoverMissing(token, original) {
    const key = "page:" + token;
    let htmlReason = "";
    let htmlEntry = null;
    const savedTitle = await diskTitle(original);
    try {
      const res = await fetch(original, {
        method: "GET",
        credentials: "include",
        redirect: "follow",
        cache: "no-cache",
        signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
      });
      if (res.status === 401) {
        await handleAuthProblem("login");
        return { entry: null, reason: "Accesso scaduto.", auth: true };
      }
      if (res.status === 403 || res.status === 429 || res.status >= 500) {
        return { entry: null, reason: "Lettura HTML non riuscita (" + res.status + ")." };
      } else if (!res.ok) {
        htmlReason = "Lettura HTML non riuscita.";
      } else {
        const finalUrl = res.url || original;
        const html = await readCapped(res);
        const auth = classifyHtmlAuth(html, finalUrl, original, res.status);
        if (auth.challenge) {
          await handleAuthProblem("challenge");
          return { entry: null, reason: "Il sito chiede una verifica.", auth: true };
        }
        if (auth.login || (urlLooksLogin(finalUrl) && globalThis.cartavelinaAuth && cartavelinaAuth.leftOwnAddress(original, finalUrl))) {
          await handleAuthProblem("login");
          return { entry: null, reason: "Accesso scaduto.", auth: true };
        }
        const reader = await readerForUrl(original);
        if (reader) {
          const read = reader.read(html, original);
          if (read && Array.isArray(read.items) && read.items.length) {
            htmlEntry = {
              v: 1,
              url: original,
              title: (savedTitle || read.title || hostOf(original)).slice(0, 300),
              site: hostOf(original),
              createdAt: Date.now(),
              blocks: blocksFromMailItems(read.items),
              truncated: false,
              appCopy: false,
              readerCopy: true,
              mailList: true,
              recovered: true,
              simpleFail: 0,
              refreshMode: "simple",
              refreshWay: "testo",
              refreshBaseline: true,
              refreshedAt: Date.now(),
            };
          } else {
            htmlReason = "L'HTML non contiene l'elenco.";
            return { entry: null, reason: htmlReason };
          }
        }
        const { extraction, hasPassword } = reader ? { extraction: null, hasPassword: false } : await distillHtml(html, original);
        if (!reader && hasPassword && extraction && (extraction.chars || 0) < 600) {
          await handleAuthProblem("login");
          return { entry: null, reason: "Accesso scaduto.", auth: true };
        }
        if (!reader && extraction && (extraction.chars || 0) >= 200 && !extraction.app) {
          htmlEntry = {
            v: 1,
            url: original,
            title: (savedTitle || extraction.title || hostOf(original)).slice(0, 300),
            site: hostOf(original),
            createdAt: Date.now(),
            blocks: extraction.blocks || [],
            truncated: false,
            appCopy: false,
            refreshMode: "html",
            refreshWay: "testo",
            refreshBaseline: true,
            refreshedAt: Date.now(),
          };
        } else if (!reader) {
          htmlReason = "L'HTML non contiene il testo della pagina.";
        }
      }
    } catch (err) {
      htmlReason = "Lettura HTML non riuscita: " + (err && err.message ? err.message : "rete");
    }
    if (htmlEntry) {
      await api.storage.session.set({ [key]: htmlEntry });
      return { entry: htmlEntry, reason: "" };
    }
    try {
      await api.runtime.sendMessage({ cmd: "recover_stub", title: savedTitle });
      let resp = await api.runtime.sendMessage({ cmd: "app_refresh", url: original, priority: true });
      if (!(resp && resp.ok && resp.extraction) && !(resp && (resp.login || resp.challenge || resp.confirmed || resp.wait))) {
        resp = await api.runtime.sendMessage({ cmd: "app_refresh", url: original, priority: true });
      }
      if (resp && (resp.login || resp.challenge || resp.confirmed || resp.wait)) {
        return { entry: null, reason: "Accesso scaduto.", auth: true, retryMs: resp.retryMs };
      }
      const workerChars = resp && resp.extraction ? (resp.extraction.chars || textChars(resp.extraction.blocks)) : 0;
      if (resp && resp.ok && resp.extraction && Array.isArray(resp.extraction.blocks) && resp.extraction.blocks.length && workerChars >= 8) {
        const got = await api.storage.session.get(key);
        const stored = got[key] || {};
        const entry = {
          ...stored,
          v: 1,
          url: original,
          title: (savedTitle || resp.extraction.title || stored.title || hostOf(original)).slice(0, 300),
          site: hostOf(original),
          createdAt: stored.createdAt || Date.now(),
          blocks: resp.extraction.blocks,
          recovered: true,
          truncated: false,
          appCopy: true,
          refreshMode: isGmailUrl(original) ? "mail" : "app",
          refreshWay: isGmailUrl(original) ? "posta" : "app",
          refreshBaseline: true,
          refreshedAt: Date.now(),
        };
        await api.storage.session.set({ [key]: entry });
        return { entry, reason: "" };
      }
      const workerReason = (resp && resp.reason) || "La scheda di lavoro non ha letto il testo.";
      return { entry: null, reason: [htmlReason, workerReason].filter(Boolean).join(" ") };
    } catch (err) {
      return { entry: null, reason: [htmlReason, "Scheda di lavoro non riuscita: " + (err && err.message ? err.message : "errore")].filter(Boolean).join(" ") };
    }
  }

  function paintPage(entry, parsed) {
    applyTitle(entry.title, entry.site || hostOf(entry.url || parsed.original));
    paintTabIcon(entry.url || parsed.original, Boolean(entry.newsPending));

    const when = new Date(entry.createdAt || Date.now()).toLocaleString("it-IT", {
      day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
    });
    $("bar-site").textContent = entry.site || "";
    $("title").textContent = entry.title || "";
    $("meta").textContent = (entry.site || "") + " · pagina del " + when;
    $("head").hidden = false;
    $("notice").hidden = !entry.textLost;
    if (entry.textLost) {
      $("notice").textContent =
        "Il testo di questa pagina non è stato conservato. Puoi aprire il sito vero da questa scheda.";
    } else if (entry.appCopy && entry.refreshMode !== "simple" && !entry.readerCopy) {
      $("notice").textContent = "Pagina leggera di un'app. Per usarla, apri il sito vero.";
    } else {
      $("notice").textContent =
        "Pagina leggera di sola lettura. Per modificare, inviare o usare il sito, apri il sito vero.";
    }

    const contentBox = $("content");
    while (contentBox && contentBox.firstChild) contentBox.removeChild(contentBox.firstChild);
    mailSnap = "";
    if (entry.mailList || blocksAreMail(entry.blocks)) {
      entry.mailList = true;
      liveEntry = entry;
      renderMailList(entry.blocks || [], mailNewKeys(entry.blocks || []));
    } else {
      paintMailChrome(false);
      renderBlocks(entry.blocks || [], contentBox);
    }
    $("mail").hidden = true;
    if (imageSlots.length && !(entry.mailList || blocksAreMail(entry.blocks))) {
      $("imgbar").hidden = false;
      $("img-count").textContent = imageSlots.length === 1 ? "1 immagine nascosta" : imageSlots.length + " immagini nascoste";
    }
    if (entry.truncated) $("truncated").hidden = false;

    const weightKb = LIGHT_COST_KB;
    $("bar").hidden = false;
    $("restore").hidden = Boolean(entry.textLost);
    $("reopen").hidden = !entry.textLost;
    if (entry.textLost) {
      $("bar-freed").textContent = "Il testo non è stato conservato.";
    } else if (typeof entry.beforeKb === "number") {
      const freed = Math.max(0, entry.beforeKb - LIGHT_COST_KB);
      $("bar-freed").textContent = "Liberati " + fmtWeight(freed) + " (stima)";
    } else {
      $("bar-freed").textContent = "";
    }
    return weightKb;
  }

  async function bootEntry(entry, parsed, key) {
    const weightKb = paintPage(entry, parsed);
    api.runtime.sendMessage({ cmd: "light_ready", weightKb }).catch(() => {});
    try {
      const st = await api.runtime.sendMessage({ cmd: "light_status" });
      if (st && st.restoring) showRestoring();
    } catch {
      // Nessuno stato extra.
    }
    if (entry.textLost) return;
    liveEntry = entry;
    liveKey = key;
    liveUrl = entry.url || parsed.original;
    liveToken = parsed.token;
    if (!liveEntry.refreshMode) {
      liveEntry.refreshMode = liveEntry.appCopy ? "app" : "html";
    }
    if (isGmailUrl(liveUrl)) {
      liveEntry.appCopy = true;
      if (liveEntry.refreshMode !== "none") liveEntry.refreshMode = liveEntry.mailOk === false ? "app" : "mail";
    }
    const bootReader = await readerForUrl(liveUrl);
    if (bootReader && liveEntry.refreshMode !== "none") {
      liveEntry.readerCopy = true;
    }
    newsState = liveEntry.newsState || null;
    // Conteggio fatto con la regola vecchia: riparte da zero.
    if (!newsState && !liveEntry.mailList) {
      liveEntry.newsLines = [];
      liveEntry.newsCount = 0;
      liveEntry.newsPending = false;
      liveEntry.newsSince = 0;
    }
    newsQuiet = Boolean(liveEntry.newsQuiet);
    lastRoundNew = Array.isArray(liveEntry.lastRoundNew) ? liveEntry.lastRoundNew.slice() : [];
    volatileFlags = Array.isArray(liveEntry.volatileFlags) ? liveEntry.volatileFlags.slice() : [];
    quietCalm = typeof liveEntry.quietCalm === "number" ? liveEntry.quietCalm : 0;
    newsLines = Array.isArray(liveEntry.newsLines) ? liveEntry.newsLines.slice() : [];
    newsSince = liveEntry.newsSince || 0;
    if (newsQuiet) {
      newsCount = 0;
      newsPending = false;
      newsLines = [];
      renderNewsBox([], 0);
      setRefreshBar("cambia a ogni lettura");
    } else if (liveEntry.newsCount || newsLines.length) {
      newsCount = newsLines.length || liveEntry.newsCount;
      newsPending = Boolean(liveEntry.newsPending);
      if (!paintOwnNews()) bindNewsAnchors();
      renderNewsBox(newsLines, newsSince);
      applyTitle(liveEntry.title, liveEntry.site);
    } else paintOwnNews();
    const off = await appSiteOff();
    paintAppButton(isAppEntry(liveEntry) || isGmailUrl(liveUrl) || Boolean(bootReader), off || liveEntry.refreshMode === "none");
    if (liveEntry.appPaused) {
      setRefreshBar("Aggiornamento delle app spento fino al prossimo avvio del browser");
    } else if (newsQuiet) {
      setRefreshBar("cambia a ogni lettura");
    } else if (entry.refreshedAt) {
      setRefreshBar("Aggiornata alle " + fmtClock(entry.refreshedAt));
    } else if (entry.refreshFail) {
      setRefreshBar("Ultimo aggiornamento non riuscito");
    }
    try {
      const st = await api.runtime.sendMessage({ cmd: "app_status" });
      if (st && st.paused && isAppEntry(liveEntry)) {
        liveEntry.appPaused = true;
        setRefreshBar("Aggiornamento delle app spento fino al prossimo avvio del browser");
      }
      if (st && st.blocked && st.blocked[liveUrl]) {
        setRefreshBar(st.blocked[liveUrl]);
      }
    } catch {
      // Stato app non disponibile.
    }
    scheduleRefresh();
    if (await tabIsActive()) onBecameVisible().catch(() => {});
  }

  globalThis.forceRefresh = () => askRefreshTurn();
  globalThis.forceEngineRefresh = () => askRefreshTurn();
  globalThis.forceAppRefresh = () => askRefreshTurn();
  globalThis.setRefreshUrl = (url) => {
    if (typeof url === "string" && /^https?:/.test(url)) liveUrl = url;
  };
  globalThis.setRefreshTiming = (opts) => {
    refreshTiming = opts && typeof opts === "object" ? opts : null;
    if (refreshTiming && typeof refreshTiming.readerHost === "string") {
      globalThis.__cartavelinaReaderHost = refreshTiming.readerHost;
      api.storage.local.set({ readerTestHost: refreshTiming.readerHost }).catch(() => {});
    }
    lastAttemptAt = 0;
    nextDueAt = 0;
    scheduleOrigin = Date.now();
    scheduleRefresh();
  };
  globalThis.readNewsState = () => ({
    newsCount,
    newsPending,
    newsQuiet,
    title: document.title,
    box: ($("news-title") || {}).textContent || "",
    lines: Array.from(($("news-list") || {}).children || []).map((li) => li.textContent || ""),
    bar: ($("bar-freed") || {}).textContent || "",
  });

  async function main() {
    const parsed = parseLightHash();
    const token = parsed.token;
    paintTabIcon(parsed.original);
    const key = "page:" + token;
    if (!token || !parsed.original) return showMissing(parsed.original);
    const savedTitle = await diskTitle(parsed.original);
    if (savedTitle) applyTitle(savedTitle, hostOf(parsed.original));
    let got = await api.storage.session.get(key);
    let entry = got[key];
    if ((!entry || (!entry.textLost && !entry.mailList && !(Array.isArray(entry.blocks) && entry.blocks.length))) && parsed.original) {
      showWaitingCopy(savedTitle, parsed.original);
      try {
        await api.runtime.sendMessage({ cmd: "refresh_now", empty: true });
      } catch {
        // Il prossimo turno della coda riprova.
      }
      got = await api.storage.session.get(key);
      entry = got[key];
      if (!entry || (!entry.textLost && !entry.mailList && !(Array.isArray(entry.blocks) && entry.blocks.length))) {
        showMissing(parsed.original);
        if (savedTitle) applyTitle(savedTitle, hostOf(parsed.original));
        setTimeout(() => { main().catch(() => {}); }, 3000);
        return;
      }
    }
    await bootEntry(entry, parsed, key);
  }

  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.cmd === "restoring") showRestoring();
    if (msg.cmd === "refresh_turn" || msg.cmd === "refresh_due") {
      (async () => {
        const refilled = await refillIfMissing();
        if (!liveEntry) return { ok: Boolean(refilled) };
        if (backoffActive() && msg.cmd === "refresh_turn") return { ok: true, skipped: true };
        await runRefresh(false);
        return { ok: true };
      })().then(
        (result) => sendResponse(result || { ok: true }),
        () => sendResponse({ ok: false })
      );
      return true;
    }
    if (msg.cmd === "app_result" && liveEntry && msg.extraction && !refreshBusy) {
      applyExtraction(msg.extraction, { baseline: !liveEntry.refreshBaseline, app: true }).catch(() => {});
    }
    if (msg.cmd === "app_paused") {
      if (liveEntry) {
        liveEntry.appPaused = true;
        setRefreshBar("Aggiornamento delle app spento fino al prossimo avvio del browser");
      }
    }
    if (msg.cmd === "app_blocked" && msg.reason) {
      setRefreshBar(msg.reason);
    }
    if (msg.cmd === "login_wait") {
      setRefreshBar("Controllo di nuovo l'accesso…");
      const wait = typeof msg.retryMs === "number" ? msg.retryMs : 10000;
      setTimeout(() => { askRefreshTurn().catch(() => {}); }, wait);
    }
  });

  $("show-images").addEventListener("click", showImages);
  $("reopen").addEventListener("click", reopenOriginal);
  $("restore").addEventListener("click", () => { openRealSite().catch(() => {}); });
  $("content").addEventListener("click", (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest("button.mail") : null;
    if (!btn) return;
    ev.preventDefault();
    openRealSite().catch(() => {});
  });
  $("news-read").addEventListener("click", () => { clearNews().catch(() => {}); });
  $("app-off").addEventListener("click", async () => {
    const off = await appSiteOff();
    try {
      await api.runtime.sendMessage({ cmd: "app_enable", on: off });
    } catch {
      // Impostazione non salvata.
    }
    if (liveEntry) {
      const reader = await readerForUrl(liveUrl);
      liveEntry.refreshMode = off ? (isGmailUrl(liveUrl) ? "mail" : reader ? "simple" : "app") : "none";
      liveEntry.refreshWay = refreshWayOf(liveEntry);
      await saveLiveEntry();
    }
    paintAppButton(true, !off);
    if (off) askRefreshTurn().catch(() => {});
    else setRefreshBar("App ferma");
    scheduleRefresh();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" || ev.defaultPrevented) return;
    if (!nothingFocused()) return;
    ev.preventDefault();
    openRealSite().catch(() => {});
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") onBecameVisible().catch(() => {});
    else onBecameHidden().catch(() => {});
  });
  if (api.tabs && api.tabs.onActivated) {
    api.tabs.onActivated.addListener(async (info) => {
      try {
        const selfTab = await api.tabs.getCurrent();
        if (selfTab && info && info.tabId === selfTab.id) onBecameVisible().catch(() => {});
        else onBecameHidden().catch(() => {});
      } catch {
        // Senza scheda corrente si usa la visibilità.
      }
    });
  }

  main().catch(() => showMissing(parseLightHash().original));
})();
