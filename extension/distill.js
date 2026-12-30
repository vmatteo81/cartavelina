// Estrae il testo leggibile da un Document: pagina viva o HTML inerte da DOMParser.
// Sulla pagina viva è uno script iniettato; l'ultima espressione è il risultato.
// Su un documento inerte non ci sono layout né stile calcolato: si usano gli attributi.
(function distillModule() {
  "use strict";

  const MIN_TEXT_CHARS = 200;
  const MAX_IMAGES = 150;
  const MAX_LINK_RUN = 12;
  const DOCUMENT_CAP_BYTES = 2 * 1024 * 1024;
  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "SVG", "svg", "TEMPLATE", "IFRAME", "HEAD", "LINK", "META", "SOURCE",
    "NAV", "FOOTER", "ASIDE",
    "INPUT", "BUTTON", "SELECT", "TEXTAREA", "OPTION", "OPTGROUP", "DATALIST", "OUTPUT",
    "PROGRESS", "METER", "VIDEO", "AUDIO", "CANVAS", "OBJECT", "EMBED",
  ]);
  const SKIP_ROLES = new Set([
    "navigation", "complementary", "contentinfo", "banner", "search", "dialog", "alertdialog",
    "menu", "menubar", "toolbar", "tablist", "tab", "status", "alert",
  ]);
  const INLINE_TAGS = new Set([
    "A", "ABBR", "B", "BDI", "BDO", "CITE", "CODE", "DATA", "DEL", "DFN", "EM", "I", "INS", "KBD",
    "LABEL", "MARK", "Q", "S", "SAMP", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR",
    "FONT", "WBR",
  ]);
  const TEXT_BLOCK_TAGS = new Set(["P", "LI", "DT", "DD", "BLOCKQUOTE", "FIGCAPTION", "CAPTION", "SUMMARY"]);
  const ARIA_TABLE = "[role=grid],[role=treegrid],[role=table]";
  const ARIA_ROW = "[role=row]";
  const ARIA_CELL = "[role=gridcell],[role=cell],[role=columnheader],[role=rowheader]";
  const HEADING_LEVEL = { H1: 1, H2: 2, H3: 3, H4: 4, H5: 5, H6: 6 };
  const BLOCK_SELECTOR =
    "p,div,ul,ol,li,h1,h2,h3,h4,h5,h6,table,tr,blockquote,pre,section,article,figure,dl,dt,dd,main,header";
  const NO_FMT = {};
  const SIDEBAR = "nav,aside,[role=navigation],[role=complementary]";
  const TOPIC_PATH = /\/(?:c|chats?|app|conversations?|threads?|chat\/s)\/([a-z0-9_-]{10,})\/?$/i;
  const TOPIC_ROW = "tr,li,[role=row],[role=listitem]";
  const DAY_LABEL = /^(oggi|ieri|today|yesterday|hoy|ayer|aujourd'hui|hier|heute|gestern|\d{1,2}\s+\p{L}{3,10}(?:\s+\d{4})?)$/iu;
  const USER_PREFIX = /^(?:Hai detto|You said|Has dicho|Vous avez dit|Du hast gesagt)(?=\s|[:：]|$)/i;
  const AI_PREFIX = /^([\p{L}\p{N}][^:：]{0,39}?) (?:ha detto|ha risposto|said|responded|replied|dijo|a dit|sagte)(?=\s|[:：]|$)/iu;

  function distillDocument(doc, pageUrl) {
    const MIN = MIN_TEXT_CHARS;
    let imageCount = 0;
    let hasAriaRows = false;
    const live = Boolean(doc && doc.defaultView && typeof document !== "undefined" && doc === document);
    const baseUrl = pageUrl || (doc && doc.baseURI) || "";
    const view = live ? doc.defaultView : null;
    const topicNodes = new Set();
    const topicParents = new Set();
    const speakers = new Map();
    const speakerParents = new Set();

    const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
    const pushAll = (out, items) => { for (const it of items) out.push(it); };
    const pushIf = (out, item) => { if (item) out.push(item); };
    const hasBlockDesc = (el) => el.querySelector(BLOCK_SELECTOR) !== null;
    const hasText = (spans) => spans.some((s) => s.t.trim() !== "");
    const visibleText = (el) => {
      if (!el) return "";
      if (live && typeof el.innerText === "string") return el.innerText;
      return el.textContent || "";
    };

    function hiddenByAttr(el) {
      if (el.hidden || el.getAttribute("aria-hidden") === "true") return true;
      const style = el.getAttribute("style") || "";
      if (/display\s*:\s*none/i.test(style) || /visibility\s*:\s*(hidden|collapse)/i.test(style)) return true;
      return false;
    }

    function skipEl(el, inheritedVisibility = "visible") {
      if (!el || el.nodeType !== 1) return true;
      if (topicNodes.has(el)) return true;
      if (SKIP_TAGS.has(el.tagName)) return true;
      // Icone scritte come testo ("favorite_border"): senza il loro carattere sono solo rumore.
      if (!el.firstElementChild && el.tagName !== "CODE" && (/material-(icons|symbols)/.test(el.className) || ((el.tagName === "I" || el.tagName === "SPAN") && /^\s*[a-z]+(_[a-z]+)+\s*$/.test(el.textContent)))) return true;
      if (hiddenByAttr(el)) return true;
      const role = el.getAttribute("role");
      if (role && SKIP_ROLES.has(role)) return true;
      const cls = typeof el.className === "string" ? el.className : "";
      if (/\b(sr-only|visually-hidden|visuallyhidden)\b/.test(cls)) return true;
      if (!live) return false;
      if ((speakers.size || topicNodes.size) && hiddenLabel(el)) return true;
      try {
        const cs = view.getComputedStyle(el);
        return cs.display === "none" || (cs.visibility !== "visible" && cs.visibility !== inheritedVisibility);
      } catch {
        return false;
      }
    }

    function resolveUrl(raw) {
      if (!raw) return "";
      try {
        const u = new URL(raw, baseUrl || undefined);
        return u.protocol === "http:" || u.protocol === "https:" ? u.href : "";
      } catch {
        return "";
      }
    }

    function safeHref(a) {
      return resolveUrl(a.getAttribute("href"));
    }

    function hiddenLabel(el) {
      if (/sr-only|visually-hidden/i.test(el.getAttribute("class") || "")) return true;
      const { width, height } = el.getBoundingClientRect();
      if (!width || !height || width > 2 || height > 2) return false;
      const style = view.getComputedStyle(el);
      return style.clip !== "auto" || style.clipPath !== "none" ||
        style.overflow === "hidden" || style.overflow === "clip";
    }

    function markParents(el, parents) {
      for (let p = el.parentElement; p && !parents.has(p); p = p.parentElement) parents.add(p);
    }

    function speakerLabels() {
      for (const el of doc.body.querySelectorAll("*")) {
        if (!hiddenLabel(el) || el.closest(SIDEBAR)) continue;
        const text = clean(el.textContent);
        const me = USER_PREFIX.test(text);
        const name = me ? "Tu" : text.match(AI_PREFIX)?.[1];
        if (!name) continue;
        let parent = el.parentElement;
        while (parent && !skipEl(parent)) parent = parent.parentElement;
        if (!parent) speakers.set(el, { k: "who", t: name, me });
      }
      if (![...speakers.values()].some((b) => b.me)) speakers.clear();
      for (const el of speakers.keys()) markParents(el, speakerParents);
    }

    function topicTime(el) {
      const text = clean(el.textContent);
      const raw = el.getAttribute("datetime");
      if (!/^\d{1,2}:\d{2}$/.test(text) || !raw) return text;
      const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw + "T00:00:00" : raw);
      if (!Number.isFinite(date.getTime())) return text;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (date >= today) return text;
      today.setDate(today.getDate() - 1);
      const day = date >= today ? "ieri" : new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "short" }).format(date);
      return day + " " + text;
    }

    function topicParts(link) {
      const parts = [];
      const visibility = view.getComputedStyle(link).visibility;
      function walk(el) {
        for (const node of el.childNodes) {
          if (node.nodeType === 1 && node.tagName !== "TIME" && !hiddenLabel(node) && !skipEl(node, visibility)) walk(node);
          if (node.nodeType !== 3) continue;
          const text = clean(node.nodeValue);
          if (text) parts.push(text);
        }
      }
      walk(link);
      return parts;
    }

    function timeIn(el) {
      const visibility = view.getComputedStyle(el).visibility;
      for (const time of el.querySelectorAll("time")) {
        let part = time;
        while (part !== el && !hiddenLabel(part) && !skipEl(part, visibility)) part = part.parentElement;
        if (part !== el) continue;
        const text = topicTime(time);
        if (text) return text;
      }
      return "";
    }

    function collectTopics() {
      const origin = new URL(baseUrl).origin;
      const candidates = [];
      const byRow = new Map();
      for (const link of doc.querySelectorAll("a[href]")) {
        const h = resolveUrl(link.href);
        if (!h) continue;
        const url = new URL(h);
        const id = url.pathname.match(TOPIC_PATH)?.[1];
        if (url.origin !== origin || !id || !/\d/.test(id)) continue;
        // Uno slug ha parole separate e cifre isolate, un UUID può avere la stessa forma.
        if (/^(?:[a-z]+|\d+)(?:[-_](?:[a-z]+|\d+)){2,}$/i.test(id) &&
            !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) continue;
        const [title, ...extras] = topicParts(link);
        if (!title) continue;
        const row = link.closest(TOPIC_ROW);
        const side = Boolean(link.closest(SIDEBAR));
        candidates.push({ link, h, row, side, title, extras });
        if (row) {
          if (!byRow.has(row)) byRow.set(row, new Set());
          byRow.get(row).add(h);
        }
      }
      if (new Set(candidates.map((item) => item.h)).size < 3) return [];

      const lists = new Map();
      const topics = new Map();
      const tables = "table," + ARIA_TABLE;
      const mark = (el) => {
        topicNodes.add(el);
        markParents(el, topicParents);
      };
      for (const { link, h, row, side, title, extras } of candidates.sort((a, b) => a.side - b.side)) {
        const single = row && byRow.get(row).size === 1;
        const time = timeIn(link) || (single ? timeIn(row) : "") || "";
        mark(link);
        if (single) mark(row);
        const item = row || link;
        const list = item.closest(tables) || item.parentElement;
        if (!lists.has(list)) lists.set(list, new Set());
        lists.get(list).add(item);
        const prev = topics.get(h);
        if (!prev || (!prev.c[0] && time)) topics.set(h, { k: "row", c: [time, title.slice(0, 200), extras.join(" · ")], h });
      }
      for (const [list, items] of lists) {
        const table = list.matches(tables);
        const labels = table ? list.querySelectorAll(TOPIC_ROW) : list.children;
        for (const label of labels) {
          if (table && label.closest(tables) !== list) continue;
          if (!table && items.size < 2 && !label.matches("h1,h2,h3,h4,h5,h6,[role=heading]")) continue;
          if (topicParents.has(label) || topicNodes.has(label) || label.querySelector("a[href]")) continue;
          if (DAY_LABEL.test(clean(label.textContent))) mark(label);
        }
      }
      const rows = [...topics.values()].slice(0, 100);
      const hasTime = rows.some((b) => b.c[0]);
      const hasExtra = rows.some((b) => b.c[2]);
      for (const b of rows) {
        if (!hasExtra) b.c.pop();
        if (!hasTime) b.c.shift();
        b.n = hasTime ? 1 : 0;
      }
      return rows;
    }

    function imgBlock(img) {
      if (imageCount >= MAX_IMAGES || skipEl(img)) return null;
      const raw = (live && img.currentSrc) || img.getAttribute("src");
      const src = resolveUrl(raw);
      if (!src) return null;
      let w = Number(img.getAttribute("width")) || 0;
      let h = Number(img.getAttribute("height")) || 0;
      if (live) {
        try {
          const r = img.getBoundingClientRect();
          w = r.width || w;
          h = r.height || h;
        } catch {
          // Documento senza layout: restano gli attributi.
        }
      }
      if ((w && w < 40) || (h && h < 40)) return null;
      imageCount += 1;
      return { k: "img", src: src.slice(0, 2000), alt: clean(img.getAttribute("alt")).slice(0, 200) };
    }

    function addText(out, text, fmt) {
      const t = text.replace(/\s+/g, " ");
      if (!t) return;
      const last = out[out.length - 1];
      if (last && last.h === fmt.h && last.b === fmt.b && last.i === fmt.i && last.c === fmt.c) {
        last.t += t;
        return;
      }
      out.push({ t, h: fmt.h, b: fmt.b, i: fmt.i, c: fmt.c });
    }

    function fmtFor(el, fmt) {
      const f = { h: fmt.h, b: fmt.b, i: fmt.i, c: fmt.c };
      const tag = el.tagName;
      if (tag === "A") {
        const h = safeHref(el);
        if (h) f.h = h;
      } else if (tag === "B" || tag === "STRONG") {
        f.b = true;
      } else if (tag === "I" || tag === "EM") {
        f.i = true;
      } else if (tag === "CODE" || tag === "KBD" || tag === "SAMP") {
        f.c = true;
      }
      return f;
    }

    // Elementi affiancati dal sito senza spazi nel testo ("Nome" "33M"): qui lo spazio va scritto.
    function sideBySide(node) {
      if (!live || node.childElementCount < 2) return false;
      try {
        return /flex|grid/.test(view.getComputedStyle(node).display);
      } catch {
        return false;
      }
    }

    // Titoletti che il sito scrive in grassetto senza usare un vero titolo.
    function looksLikeTitle(node, spans) {
      if (!live || spans.some((s) => s.h)) return false;
      const t = clean(spans.map((s) => s.t).join(""));
      if (t.length < 3 || t.length > 60 || !/^\p{L}/u.test(t) || /[.:;,!?]$/.test(t)) return false;
      try {
        const cs = view.getComputedStyle(node);
        return Number(cs.fontWeight) >= 600 && parseFloat(cs.fontSize) >= 15;
      } catch {
        return false;
      }
    }

    function collectInline(node, out, fmt, imgs) {
      const apart = sideBySide(node);
      for (const child of node.childNodes) {
        if (apart && child.nodeType === 1) addText(out, " ", fmt);
        if (child.nodeType === 3) {
          addText(out, child.nodeValue, fmt);
          continue;
        }
        if (child.nodeType !== 1) continue;
        const tag = child.tagName;
        if (SKIP_TAGS.has(tag) || skipEl(child)) continue;
        if (tag === "IMG") {
          pushIf(imgs, imgBlock(child));
          continue;
        }
        if (tag === "BR") {
          addText(out, " ", fmt);
          continue;
        }
        if (!INLINE_TAGS.has(tag)) continue;
        if (tag === "A" && isCard(child)) continue;
        collectInline(child, out, fmtFor(child, fmt), imgs);
      }
    }

    function tidy(spans) {
      const out = spans.filter((s) => s.t.length > 0);
      if (out.length) {
        out[0].t = out[0].t.replace(/^\s+/, "");
        const last = out[out.length - 1];
        last.t = last.t.replace(/\s+$/, "");
      }
      return out.filter((s) => s.t.length > 0);
    }

    function isCard(a) {
      return a.tagName === "A" && safeHref(a) !== "" && hasBlockDesc(a);
    }

    function emitCard(a, out) {
      const href = safeHref(a);
      const heading = a.querySelector("h1,h2,h3,h4,h5,h6");
      const metaEls = Array.from(a.querySelectorAll("time,small,[class*=meta],[class*=date],[class*=author],[class*=time]"));
      const metaParts = [...new Set(metaEls.map((e) => clean(e.textContent)).filter((s) => s && s.length <= 80))];
      const meta = metaParts.join(" · ").slice(0, 200);
      const lines = visibleText(a).split("\n").map(clean).filter((l) => l && !/^[a-z]+(_[a-z]+)+$/.test(l));
      // Solo una foto con un'etichetta ("Nuovo"): il nome sta nel link accanto.
      if (!heading && a.querySelector("img") && lines.join(" ").length <= 12) {
        pushIf(out, imgBlock(a.querySelector("img")));
        return;
      }
      const title = heading ? clean(heading.textContent) : lines.shift() || "";
      if (!title) return;
      const metaSet = new Set(metaParts);
      const summary = [...new Set(lines.filter((l) => l !== title && !metaSet.has(l)))].join(" ").slice(0, 400);
      const img = a.querySelector("img");
      if (img) pushIf(out, imgBlock(img));
      out.push({ k: "card", h: href, t: title.slice(0, 200), x: summary, m: meta });
    }

    function emitRow(tr, out) {
      if (skipEl(tr)) return;
      if (topicParents.has(tr) || speakerParents.has(tr)) {
        for (const cell of ownCells(tr)) walkChildren(cell, {}, out, false);
        return;
      }
      const cells = [];
      for (const cell of tr.children) {
        if (cell.tagName !== "TD" && cell.tagName !== "TH") continue;
        if (skipEl(cell)) continue;
        const t = clean(cell.textContent).slice(0, 300);
        if (t) cells.push(t);
      }
      if (cells.length) out.push({ k: "row", c: cells });
    }

    function ownCells(tr) {
      const cells = [];
      for (const cell of tr.children) {
        if (cell.tagName !== "TD" && cell.tagName !== "TH") continue;
        if (skipEl(cell)) continue;
        cells.push(cell);
      }
      return cells;
    }

    function cellLayoutContent(cell) {
      if (clean(cell.textContent).length > 300) return true;
      if (cell.querySelector("p,ul,ol,h1,h2,h3,h4,h5,h6,table,pre,blockquote")) return true;
      for (const div of cell.querySelectorAll("div")) {
        if (hasBlockDesc(div)) return true;
      }
      return false;
    }

    function isLayoutTable(table) {
      if (table.querySelector("table")) return true;
      const parent = table.parentElement;
      if (parent && parent.closest("table")) return true;
      const role = String(table.getAttribute("role") || "").trim().toLowerCase();
      if (role === "presentation" || role === "none") return true;
      for (const cell of table.querySelectorAll("td,th")) {
        if (cell.closest("table") !== table) continue;
        if (cellLayoutContent(cell)) return true;
      }
      return false;
    }

    function pushSpans(out, spans) {
      for (const s of spans) {
        const last = out[out.length - 1];
        if (last && last.h === s.h && last.b === s.b && last.i === s.i && last.c === s.c) last.t += s.t;
        else out.push({ t: s.t, h: s.h, b: s.b, i: s.i, c: s.c });
      }
    }

    function emitLayoutTable(table, out) {
      for (const tr of table.querySelectorAll("tr")) {
        if (tr.closest("table") !== table) continue;
        if (skipEl(tr)) continue;
        if (topicParents.has(tr) || speakerParents.has(tr)) {
          emitRow(tr, out);
          continue;
        }
        const cells = ownCells(tr);
        if (!cells.length) continue;
        const shortInline = cells.every((cell) => !cellLayoutContent(cell));
        if (shortInline) {
          const merged = [];
          const extras = [];
          for (const cell of cells) {
            const tmp = [];
            walkChildren(cell, {}, tmp, false);
            for (const b of tmp) {
              if (b.s) {
                if (merged.length) addText(merged, " ", NO_FMT);
                pushSpans(merged, b.s);
              } else extras.push(b);
            }
          }
          const done = tidy(merged);
          if (hasText(done)) out.push({ k: "p", s: done });
          pushAll(out, extras);
        } else {
          for (const cell of cells) walkChildren(cell, {}, out, false);
        }
      }
    }

    function emitTable(table, out) {
      if (isLayoutTable(table)) return emitLayoutTable(table, out);
      for (const tr of table.querySelectorAll("tr")) {
        if (tr.closest("table") !== table) continue;
        emitRow(tr, out);
      }
    }

    function ariaRowCells(row) {
      const range = doc.createRange();
      const lines = [];
      const groups = [];
      function add(text, rect, cell, el) {
        if (!rect || !rect.width || !rect.height) return;
        const y = (rect.top + rect.bottom) / 2;
        let line = lines.find((l) => y >= l.rect.top && y <= l.rect.bottom &&
          l.y >= rect.top && l.y <= rect.bottom);
        if (!line) {
          line = { y, rect, leaves: [] };
          lines.push(line);
        }
        const leaf = { text, rect, el };
        line.leaves.push(leaf);
        if (cell) cell.push(leaf);
        else groups.push([leaf]);
      }

      function walk(el, cell) {
        for (const n of el.childNodes) {
          if (n.nodeType === 3 && clean(n.nodeValue)) {
            range.selectNodeContents(n);
            // Un frammento basta: le anteprime possono andare a capo anche sotto il ritaglio.
            const rect = Array.from(range.getClientRects()).find((r) => r.width && r.height);
            add(n.nodeValue, rect, cell, el);
          }
          if (n.nodeType !== 1) continue;
          if (n.tagName === "IMG") {
            const alt = clean(n.getAttribute("alt"));
            if (alt.length <= 16 && !/[\p{L}\p{N}]/u.test(alt) &&
                /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u20e3]/u.test(alt) &&
                !n.hidden && view.getComputedStyle(n).visibility === "visible") {
              add(alt, n.getBoundingClientRect(), cell, n);
            }
          } else if (!n.matches(ARIA_TABLE + "," + ARIA_ROW + ",table") && !skipEl(n)) {
            let outer = cell;
            if (!outer && n.matches(ARIA_CELL)) {
              outer = [];
              groups.push(outer);
            }
            walk(n, outer);
          }
        }
      }
      walk(row, null);
      if (!lines.length) return [];
      lines.sort((a, b) => a.y - b.y);
      const [first, ...rest] = lines;
      const cells = [];
      let writer = "";
      const join = (leaves) => leaves.map((leaf, i) => {
        const prev = leaves[i - 1];
        const gap = prev && leaf.rect.left - prev.rect.right > 1;
        return (gap && !/^\s*[:;,.!?]/.test(leaf.text) ? " " : "") + leaf.text;
      }).join("");
      if (!rest.length) {
        cells.push(...(groups.length > 1 ? groups.map(join) : first.leaves.map((l) => l.text)));
      } else {
        const byContainer = new Map();
        for (const leaf of first.leaves) {
          const container = leaf.el.tagName === "IMG" ? leaf.el.parentElement : leaf.el;
          if (!byContainer.has(container)) byContainer.set(container, []);
          byContainer.get(container).push(leaf);
        }
        for (const leaves of byContainer.values()) cells.push(clean(join(leaves)));
        const name = cells.length > 1 && cells[cells.length - 1].length <= 16 ? 1 : 0;
        if (name) cells.unshift(cells.pop());
        const lastLine = rest[rest.length - 1].leaves;
        const badge = lastLine[lastLine.length - 1];
        const previous = lastLine[lastLine.length - 2];
        if (previous && /^\d+$/.test(clean(badge.text))) {
          let right = previous.rect.right;
          // Il testo ritagliato può avere un rettangolo più largo dello spazio visibile.
          for (let el = previous.el; el !== row && badge.rect.left - right < 8; el = el.parentElement) {
            if (view.getComputedStyle(el).overflowX !== "visible") {
              right = Math.min(right, el.getBoundingClientRect().right);
            }
          }
          if (badge.rect.left - right >= 8) {
            cells[name] += " (" + clean(lastLine.pop().text) + ")";
          }
        }
        if (name && cells.length === 2) {
          // Il separatore ha un elemento proprio, anche quando il nome contiene emoji.
          const leaves = rest[0].leaves;
          const colon = leaves.findIndex((leaf, i) => i > 0 && /^\s*:/.test(leaf.text) &&
            leaves.slice(0, i).every((part) => part.el !== leaf.el));
          if (colon > 0) {
            const candidate = clean(join(leaves.slice(0, colon)));
            if (candidate && candidate.length <= 60) {
              writer = candidate;
              leaves.splice(0, colon);
              leaves[0].text = leaves[0].text.replace(/^\s*:/, "");
            }
          }
        }
        cells.push(rest.map((line) => join(line.leaves)).join(" "));
      }
      return cells.map((t, i) => (i === 1 && writer ? writer + "\n" : "") + clean(t).slice(0, 300));
    }

    function emitAriaRows(node, out) {
      if (!live || node.tagName === "TABLE" || !node.matches(ARIA_TABLE)) return false;
      if (topicParents.has(node) || speakerParents.has(node)) return false;
      const rows = [];
      for (const row of node.querySelectorAll(ARIA_ROW)) {
        if (row.closest(ARIA_TABLE + ",table") !== node) continue;
        let el = row;
        while (el !== node && !skipEl(el)) el = el.parentElement;
        if (el !== node) continue;
        const rect = row.getBoundingClientRect();
        if (rect.height && rect.width) rows.push({ row, top: rect.top });
      }
      if (rows.length < 2) return false;
      rows.sort((a, b) => a.top - b.top);
      const before = out.length;
      for (const { row } of rows) {
        const cells = ariaRowCells(row);
        if (cells.length) out.push({ k: "row", c: cells });
      }
      if (out.length === before) return false;
      hasAriaRows = true;
      return true;
    }

    const NUM = /^[-+−–]?\s*[$€£¥]?\s*\d[\d.,\s]*\s*(%|[$€£¥]|[KMBT]\s+\p{L}{1,8}|\p{L}{1,4})?$/iu;

    // I pezzi di testo di un riquadro, uno per elemento che ha testo suo.
    function partsOf(el, parts) {
      if (parts.length > 6 || SKIP_TAGS.has(el.tagName) || skipEl(el)) return parts;
      const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.nodeValue.trim());
      if (own) {
        const bits = [];
        const walk = (n) => {
          if (n.nodeType === 3) bits.push(n.nodeValue);
          else if (n.nodeType === 1 && !SKIP_TAGS.has(n.tagName) && !skipEl(n)) for (const c of n.childNodes) walk(c);
        };
        walk(el);
        const t = clean(bits.join(" ")).replace(/([$€£¥]) (?=\d)/g, "$1");
        if (t) parts.push(t);
        return parts;
      }
      for (const c of el.children) partsOf(c, parts);
      return parts;
    }

    // Riquadri tutti uguali: "etichetta + numero" diventano numeri, "nome ... valore" una tabella.
    function emitRepeated(node, out) {
      const kids = [];
      if (topicParents.has(node) || speakerParents.has(node)) return false;
      if (node.childElementCount < 2 || node.childElementCount > 60 || textLen(node) > 60 * 200) return false;
      for (const n of node.childNodes) {
        if (n.nodeType === 3 && n.nodeValue.trim()) return false;
        if (n.nodeType !== 1 || SKIP_TAGS.has(n.tagName) || skipEl(n)) continue;
        if (!/^(DIV|A|SECTION|ARTICLE)$/.test(n.tagName) || (kids.length && kids[0].tagName !== n.tagName)) return false;
        if (n.querySelector("p p,li,table,pre,h1,h2,h3,h4")) return false;
        kids.push(n);
      }
      if (kids.length < 2) return false;
      const all = kids.map((k) => partsOf(k, []));
      if (all.some((p) => p.length < 2 || p.length > 6 || p.some((t) => t.length > 60))) return false;
      const word = (t) => /\p{L}/u.test(t) && !NUM.test(t);
      const labelFirst = all.every((p) => word(p[0]) && NUM.test(p[1]));
      const numberFirst = !labelFirst && all.every((p) => NUM.test(p[0]) && word(p[1]) && p.length < 4);
      const linkOf = (k) => (k.tagName === "A" ? k : k.querySelector("a[href]"));
      if (kids.length >= 3 && (labelFirst || numberFirst)) {
        kids.forEach((k, i) => {
          const p = all[i];
          const a = linkOf(k);
          out.push({ k: "card", h: a ? safeHref(a) : "", t: labelFirst ? p[0] : p[1], x: labelFirst ? p[1] : p[0], m: p.slice(2).join(" ") });
          const img = k.querySelector("img");
          if (img) pushIf(out, imgBlock(img));
        });
        return true;
      }
      if (kids.some(linkOf) || !all.every((p) => p.some(word) && NUM.test(p[p.length - 1]))) return false;
      for (const p of all) out.push({ k: "row", c: p });
      return true;
    }

    function handleBlock(el, ctx, out) {
      const tag = el.tagName;
      if (tag === "PRE") {
        const t = speakers.size ? el.textContent : (el.textContent || "").replace(/\s+$/, "");
        if (clean(t)) out.push({ k: "pre", t: t.slice(0, 20000) });
        return;
      }
      if (tag === "TABLE") return emitTable(el, out);
      if (tag === "TR") return emitRow(el, out);
      if (tag === "UL" || tag === "OL") return walkChildren(el, { ...ctx, ol: tag === "OL" }, out, false);
      if (speakerParents.has(el) && (HEADING_LEVEL[tag] || TEXT_BLOCK_TAGS.has(tag))) {
        return walkChildren(el, ctx, out, false);
      }
      if (HEADING_LEVEL[tag]) {
        const spans = [];
        const imgs = [];
        collectInline(el, spans, NO_FMT, imgs);
        const done = tidy(spans);
        if (hasText(done)) out.push({ k: "h", n: HEADING_LEVEL[tag], s: done });
        pushAll(out, imgs);
        if (hasBlockDesc(el)) walkChildren(el, ctx, out, true);
        return;
      }
      if (TEXT_BLOCK_TAGS.has(tag)) {
        const spans = [];
        const imgs = [];
        collectInline(el, spans, NO_FMT, imgs);
        const done = tidy(spans);
        const quote = tag === "BLOCKQUOTE" || ctx.quote === true;
        if (hasText(done)) {
          if (tag === "LI") out.push({ k: "li", o: ctx.ol === true, s: done });
          else out.push({ k: quote ? "q" : "p", s: done });
        }
        pushAll(out, imgs);
        if (hasBlockDesc(el)) walkChildren(el, quote ? { ...ctx, quote: true } : ctx, out, true);
        return;
      }
      walkChildren(el, ctx, out, false);
    }

    function walkChildren(node, ctx, out, onlyBlocks) {
      if (emitAriaRows(node, out)) return;
      if (!onlyBlocks && emitRepeated(node, out)) return;
      const apart = sideBySide(node);
      const linkList = node.childElementCount > 2 && Array.from(node.childNodes).every((n) => (n.nodeType === 1 ? n.tagName === "A" : n.nodeType !== 3 || !n.nodeValue.trim()));
      let buf = [];
      let imgs = [];
      const flush = () => {
        if (!onlyBlocks) {
          const done = tidy(buf);
          if (hasText(done)) out.push(looksLikeTitle(node, done) ? { k: "h", n: 3, s: done } : { k: ctx.quote ? "q" : "p", s: done });
        }
        buf = [];
        pushAll(out, imgs);
        imgs = [];
      };
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          if (!onlyBlocks) addText(buf, child.nodeValue, NO_FMT);
          continue;
        }
        if (child.nodeType !== 1) continue;
        const who = speakers.get(child);
        if (who) {
          flush();
          out.push(who);
          continue;
        }
        const tag = child.tagName;
        if (SKIP_TAGS.has(tag) || skipEl(child)) continue;
        if (tag === "IMG") {
          if (!onlyBlocks) {
            flush();
            pushIf(out, imgBlock(child));
          }
          continue;
        }
        if (tag === "BR") {
          if (!onlyBlocks) addText(buf, " ", NO_FMT);
          continue;
        }
        if (INLINE_TAGS.has(tag)) {
          if (tag === "A" && !speakerParents.has(child) && isCard(child)) {
            flush();
            emitCard(child, out);
            continue;
          }
          if (hasBlockDesc(child) || speakerParents.has(child)) {
            flush();
            walkChildren(child, ctx, out, onlyBlocks);
            continue;
          }
          if (!onlyBlocks) {
            if (linkList) flush();
            else if (apart) addText(buf, " ", NO_FMT);
            collectInline(child, buf, fmtFor(child, NO_FMT), imgs);
          }
          continue;
        }
        flush();
        handleBlock(child, ctx, out);
      }
      flush();
    }

    function textOf(b) {
      switch (b.k) {
        case "h":
        case "p":
        case "li":
        case "q":
          return b.s.map((s) => s.t).join("");
        case "pre":
        case "who":
          return b.t;
        case "row":
          return b.c.join(" ");
        case "card":
          return `${b.t} ${b.x}`;
        case "img":
          return b.alt || "";
        default:
          return "";
      }
    }

    function charsOf(blocks) {
      let n = 0;
      for (const b of blocks) n += b.items ? charsOf(b.items) : textOf(b).trim().length;
      return n;
    }

    function linkStats(b) {
      let links = 0;
      let other = 0;
      for (const s of b.s || []) {
        const n = s.t.replace(/[\s·]/g, "").length;
        if (s.h) links += n;
        else other += n;
      }
      return { links, other };
    }

    function linkCount(b) {
      return b.s ? b.s.filter((s) => s.h && s.t.trim()).length : 0;
    }

    function linkOnly(b) {
      if (b.k !== "p" && b.k !== "li") return false;
      const { links, other } = linkStats(b);
      return links > 0 && other === 0;
    }

    function groupLinks(blocks) {
      const out = [];
      let run = [];
      const flushRun = () => {
        if (run.length > MAX_LINK_RUN) out.push({ k: "group", n: run.length, items: run });
        else pushAll(out, run);
        run = [];
      };
      for (const b of blocks) {
        if (linkOnly(b)) {
          run.push(b);
          continue;
        }
        flushRun();
        out.push(b);
      }
      flushRun();
      return out.map((b) => {
        if (!b.s) return b;
        const n = linkCount(b);
        const { links, other } = linkStats(b);
        if (n > MAX_LINK_RUN && links > 0 && other * 4 <= links) return { k: "group", n, items: [b] };
        return b;
      });
    }

    function textLen(el) {
      return (el.textContent || "").length;
    }

    function findScrollRoot() {
      if (!live) return null;
      let best = null;
      let bestLen = 0;
      for (const el of doc.querySelectorAll("div,section,ul,ol,main")) {
        if ((topicNodes.size && el.closest(SIDEBAR)) || topicNodes.has(el)) continue;
        if (el.scrollHeight <= el.clientHeight + 40) continue;
        let oy = "";
        try {
          oy = view.getComputedStyle(el).overflowY;
        } catch {
          continue;
        }
        if (oy !== "auto" && oy !== "scroll") continue;
        if (skipEl(el)) continue;
        const len = textLen(el);
        if (len > bestLen) {
          best = el;
          bestLen = len;
        }
      }
      return best && bestLen >= MIN ? best : null;
    }

    function pickRoot() {
      const scroll = findScrollRoot();
      const mains = Array.from(doc.querySelectorAll("main,[role=main]")).filter((el) => !skipEl(el));
      if (mains.length) {
        const big = mains.reduce((a, b) => (textLen(b) > textLen(a) ? b : a));
        if (speakers.size) {
          const users = [...speakers].filter(([, b]) => b.me);
          const main = mains.find((el) => users.every(([label]) => el.contains(label)));
          if (main) return main;
          return doc.body;
        }
        if (topicNodes.size) return big;
        if (scroll && textLen(scroll) > textLen(big)) return scroll;
        if (textLen(big) >= MIN) return big;
      }
      const articles = Array.from(doc.querySelectorAll("article")).filter((el) => textLen(el) >= MIN);
      if (articles.length === 1) {
        if (scroll && textLen(scroll) > textLen(articles[0])) return scroll;
        return articles[0];
      }
      if (scroll) return scroll;
      return doc.body;
    }

    function capExtracted(blocks) {
      const out = [];
      let total = 0;
      for (const b of blocks) {
        total += new TextEncoder().encode(JSON.stringify(b)).length + 1;
        if (total > DOCUMENT_CAP_BYTES) break;
        out.push(b);
      }
      return out;
    }

    function hasArticle() {
      return Array.from(doc.querySelectorAll("article")).some((el) => textLen(el) >= MIN);
    }

    function unreadCounterText(el) {
      const t = clean(visibleText(el));
      if (!t || t.length > 48 || !/\d/.test(t)) return "";
      const blob = (
        t + " " +
        (el.getAttribute("aria-label") || "") + " " +
        (typeof el.className === "string" ? el.className : "") + " " +
        (el.getAttribute("title") || "")
      ).toLowerCase();
      if (/unread|non lett|badge|inbox|posta in arrivo|messaggi non/.test(blob)) return t;
      if (/^\(?\d+\)?$/.test(t) && el.closest("nav,[role=navigation]")) return t;
      return "";
    }

    function collectUnreadCounters() {
      const out = [];
      const seen = new Set();
      const nodes = doc.querySelectorAll(
        "nav *, [role=navigation] *, [class*=unread], [class*=badge], [aria-label*='unread'], [aria-label*='Unread'], [aria-label*='non lett']"
      );
      for (const el of nodes) {
        if (topicNodes.size) {
          let parent = el;
          while (parent && !topicNodes.has(parent)) parent = parent.parentElement;
          if (parent || topicParents.has(el)) continue;
        }
        const t = unreadCounterText(el);
        if (!t || seen.has(t)) continue;
        seen.add(t);
        out.push({ k: "p", s: [{ t: "Non letti: " + t }] });
        if (out.length >= 8) break;
      }
      return out;
    }

    function looksLikeMailRow(cells) {
      if (cells.length < 2 || cells.length > 8) return false;
      const joined = cells.join(" ");
      if (joined.length < 4 || joined.length > 400) return false;
      const last = cells[cells.length - 1];
      const timeLike = /\d{1,2}[:.]\d{2}|\b\d{1,2}\s*(gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(last) ||
        /\d{1,2}[:.]\d{2}/.test(joined);
      return timeLike || cells.length >= 3;
    }

    function chatAuthor(el) {
      if (!el || el.nodeType !== 1) return "";
      const marked = el.getAttribute("data-author") || el.getAttribute("data-sender") || el.getAttribute("data-user");
      if (marked) return clean(marked);
      const hit = el.querySelector("[data-author], [data-sender], .author, .sender, [class*=author], [class*=sender], [class*=from]");
      if (hit && hit !== el) return clean(hit.textContent).slice(0, 80);
      return "";
    }

    function looksLikeChat(el) {
      if (!el || el.nodeType !== 1) return false;
      const cls = typeof el.className === "string" ? el.className : "";
      if (/\b(msg|message|chat-line|bubble)\b/i.test(cls)) return true;
      if (el.getAttribute("data-author") || el.getAttribute("data-message")) return true;
      const role = (el.getAttribute("role") || "").toLowerCase();
      return role === "listitem" && Boolean(chatAuthor(el));
    }

    function dashboardPair(el) {
      const t = clean(visibleText(el));
      if (!t || t.length > 80) return "";
      if (/\d/.test(t) && /[A-Za-zÀ-ÿ]/.test(t)) return t;
      return "";
    }

    function extractAppText() {
      const out = collectUnreadCounters();
      const seen = new Set(out.map((b) => (b.s && b.s[0] && b.s[0].t) || ""));
      const pushLine = (kind, text, extra) => {
        const t = clean(text);
        if (!t || seen.has(t)) return;
        seen.add(t);
        if (kind === "li") out.push({ k: "li", o: false, s: [{ t: t.slice(0, 400) }] });
        else out.push({ k: "p", s: [{ t: t.slice(0, 400) }], ...(extra || {}) });
      };

      const skipNav = (el) => {
        if (!el || el.nodeType !== 1) return true;
        if (SKIP_TAGS.has(el.tagName) && el.tagName !== "NAV") return skipEl(el);
        if (el.tagName === "NAV" || el.tagName === "FOOTER") return true;
        const role = el.getAttribute("role");
        if (role === "navigation" || role === "contentinfo") return true;
        return skipEl(el) && el.tagName !== "NAV";
      };

      const walk = (node) => {
        if (!node) return;
        for (const child of node.childNodes) {
          if (child.nodeType === 3) {
            const t = clean(child.nodeValue);
            if (t) pushLine("p", t);
            continue;
          }
          if (child.nodeType !== 1) continue;
          if (topicNodes.has(child) || (topicNodes.size && child.matches(SIDEBAR))) continue;
          if (child.tagName === "NAV" || child.tagName === "FOOTER") continue;
          const role = child.getAttribute && child.getAttribute("role");
          if (role === "navigation" || role === "contentinfo") continue;
          if (SKIP_TAGS.has(child.tagName) || hiddenByAttr(child)) continue;
          if (live) {
            try {
              const cs = view.getComputedStyle(child);
              if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") continue;
            } catch {
              // Documento senza stile calcolato.
            }
          }
          if (topicParents.has(child)) {
            walk(child);
            continue;
          }
          if (child.tagName === "UL" || child.tagName === "OL") {
            for (const li of child.children) {
              if (li.tagName !== "LI" || skipNav(li)) continue;
              const mail = Array.from(li.querySelectorAll(":scope > span, :scope > div, :scope > td"))
                .map((c) => clean(visibleText(c)))
                .filter(Boolean);
              if (looksLikeMailRow(mail)) pushLine("li", mail.join(" · "));
              else pushLine("li", visibleText(li));
            }
            continue;
          }
          if (child.tagName === "TABLE") {
            for (const tr of child.querySelectorAll("tr")) {
              if (tr.closest("table") !== child || skipNav(tr)) continue;
              const cells = [];
              for (const cell of tr.children) {
                if (cell.tagName !== "TD" && cell.tagName !== "TH") continue;
                const t = clean(visibleText(cell));
                if (t) cells.push(t);
              }
              if (!cells.length) continue;
              if (looksLikeMailRow(cells)) pushLine("li", cells.join(" · "));
              else pushLine("p", cells.join(" · "));
            }
            continue;
          }
          if (looksLikeChat(child)) {
            const author = chatAuthor(child);
            const body = clean(visibleText(child));
            pushLine("li", author && body.indexOf(author) !== 0 ? author + ": " + body : body);
            continue;
          }
          const pair = dashboardPair(child);
          if (pair && !child.querySelector("ul,ol,table,p,div,li")) {
            pushLine("p", pair);
            continue;
          }
          if (HEADING_LEVEL[child.tagName]) {
            const t = clean(visibleText(child));
            if (t) out.push({ k: "h", n: HEADING_LEVEL[child.tagName], s: [{ t: t.slice(0, 200) }] });
            continue;
          }
          if (child.tagName === "P" || child.tagName === "LI") {
            pushLine(child.tagName === "LI" ? "li" : "p", visibleText(child));
            continue;
          }
          if (!child.querySelector("ul,ol,table,p,div,li,h1,h2,h3,article,section,main")) {
            const t = clean(visibleText(child));
            if (t) pushLine("p", t);
            continue;
          }
          walk(child);
        }
      };

      walk(doc.body);

      if (charsOf(out) < 8 && !topicNodes.size) {
        let raw = "";
        if (live) raw = doc.body.innerText || "";
        else {
          const clone = doc.body.cloneNode(true);
          for (const n of clone.querySelectorAll("script,style,noscript,template")) n.remove();
          raw = clone.textContent || "";
        }
        for (const line of String(raw).split(/\n+/)) {
          pushLine("p", line);
        }
      }
      return out;
    }

    function extract(root) {
      imageCount = 0;
      hasAriaRows = false;
      const out = [];
      walkChildren(root, {}, out, false);
      return out;
    }

    let site = "";
    try {
      site = baseUrl ? new URL(baseUrl).hostname : "";
    } catch {
      site = "";
    }
    const title = clean(doc && doc.title);
    if (!doc || !doc.body) return { title, site, blocks: [], chars: 0, app: true };

    const topics = live ? collectTopics() : [];
    if (live) speakerLabels();
    const root = pickRoot();
    let blocks = extract(root);
    const hasUser = (items) => items.some((b) => b.k === "who" && b.me);
    if (root !== doc.body && !hasUser(blocks) && (charsOf(blocks) < MIN || speakers.size)) {
      blocks = extract(doc.body);
    }
    if (speakers.size && !hasUser(blocks)) {
      speakers.clear();
      speakerParents.clear();
      blocks = extract(root);
    }

    let chars = charsOf(blocks);
    const firstWho = blocks.findIndex((b) => b.k === "who");
    if (chars < MIN && !hasAriaRows && firstWho < 0) {
      const appBlocks = extractAppText();
      const appChars = charsOf(appBlocks);
      if (appChars >= chars) {
        blocks = appBlocks;
        chars = appChars;
      }
    }
    if (firstWho >= 0) {
      blocks = [...groupLinks(blocks.slice(0, firstWho)), ...blocks.slice(firstWho)];
      if (topics.length) blocks.push({ k: "group", t: "Argomenti", n: topics.length, items: topics });
    } else {
      blocks = [...topics, ...groupLinks(blocks)];
    }
    chars += charsOf(topics);
    // Le griglie ARIA richiedono il layout anche durante l'aggiornamento.
    return { title, site, blocks: capExtracted(blocks), chars, app: hasAriaRows || topics.length > 0 || firstWho >= 0 || chars < MIN };
  }

  globalThis.distillDocument = distillDocument;

  if (typeof document !== "undefined" && document.defaultView && /^https?:$/.test(location.protocol)) {
    return distillDocument(document, location.href);
  }
})();
