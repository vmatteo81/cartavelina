// Lettori HTML per copie leggere: un sito = un lettore. Niente innerHTML, niente log del contenuto.
(function readersModule(root) {
  "use strict";

  function stripHeavy(html) {
    return String(html || "")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "");
  }

  function cleanText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function cutPreview(value) {
    const text = cleanText(value);
    if (text.length <= 160) return text;
    let cut = text.slice(0, 160);
    const space = cut.lastIndexOf(" ");
    if (space >= 40) cut = cut.slice(0, space);
    return cut.trim();
  }

  function normPart(value) {
    return cleanText(value).toLowerCase();
  }

  function hostOf(url) {
    try {
      return String(new URL(url).hostname || "").toLowerCase();
    } catch {
      return "";
    }
  }

  function testHost() {
    const fromTiming = root.__cartavelinaReaderHost;
    if (typeof fromTiming === "string" && fromTiming) return fromTiming.toLowerCase();
    return "";
  }

  function yahooMatch(url) {
    const host = hostOf(url);
    if (!host) return false;
    if (host === "mail.yahoo.com" || host.endsWith(".mail.yahoo.com")) return true;
    const extra = testHost();
    return Boolean(extra && host === extra);
  }

  function senderOf(row) {
    const nodes = row.querySelectorAll("div[title]");
    for (const el of nodes) {
      if (el.getAttribute("aria-hidden") === "true") continue;
      if (el.closest("[data-test-id='avatar-search-by-sender']")) continue;
      const name = cleanText(el.textContent);
      const title = cleanText(el.getAttribute("title"));
      if (!name) continue;
      if (title && title !== name) return name;
      if (name) return name;
    }
    return "";
  }

  function inSenderChrome(el) {
    return Boolean(
      el.closest("[data-test-id='avatar-search-by-sender']") ||
      el.closest("[data-test-id='unread-indicator']")
    );
  }

  function subjectOf(row) {
    const nodes = row.querySelectorAll('div[aria-hidden="true"][title]');
    for (const el of nodes) {
      if (inSenderChrome(el)) continue;
      const title = cleanText(el.getAttribute("title"));
      const text = cleanText(el.textContent);
      const value = title || text;
      if (value && value !== "·") return value;
    }
    return "";
  }

  function previewOf(row, subject) {
    const nodes = row.querySelectorAll('div[aria-hidden="true"]');
    let afterSep = false;
    let fallback = "";
    for (const el of nodes) {
      if (inSenderChrome(el)) continue;
      const text = cleanText(el.textContent);
      if (!text) continue;
      if (text === "·") {
        afterSep = true;
        continue;
      }
      if (el.hasAttribute("title") && cleanText(el.getAttribute("title")) === subject) continue;
      if (afterSep) return text;
      if (!fallback && text !== subject) fallback = text;
    }
    return fallback;
  }

  function readYahoo(html, url) {
    let parsed = null;
    try {
      parsed = new DOMParser().parseFromString(stripHeavy(html), "text/html");
    } catch {
      return null;
    }
    if (!parsed) return null;
    const rows = parsed.querySelectorAll('div[role="link"][data-test-id="message-list-item"]');
    if (!rows.length) return null;
    const items = [];
    for (const row of rows) {
      const from = senderOf(row);
      const subject = subjectOf(row);
      if (!from && !subject) continue;
      const preview = cutPreview(previewOf(row, subject));
      const key = [normPart(from), normPart(subject), normPart(preview.slice(0, 40))].join("|");
      items.push({ from, subject, preview, key });
    }
    if (!items.length) return null;
    const titleEl = parsed.querySelector("title");
    const title = cleanText(titleEl && titleEl.textContent) || "Yahoo Mail";
    parsed = null;
    return { title, items, url: url || "" };
  }

  // Aruba: l'elenco arriva da una sola richiesta, con il codice di sessione preso dalla scheda vera.
  function arubaMatch(url) {
    try {
      const u = new URL(url);
      return u.hostname.toLowerCase() === "webmail.aruba.it" && /^\/new\/messages\/INBOX\/?$/.test(u.pathname);
    } catch {
      return false;
    }
  }

  function plainText(value) {
    const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
    return cleanText(String(value || "").replace(/&(#\d{1,6}|amp|lt|gt|quot|apos|nbsp);/g, (all, name) => {
      if (name[0] !== "#") return named[name];
      try { return String.fromCodePoint(Number(name.slice(1))); } catch { return all; }
    }));
  }

  function arubaTime(row) {
    const shown = cleanText(row.date);
    if (/^\d{2}:\d{2}$/.test(shown)) return shown;
    const raw = row.rawdate || {};
    const day = new Date(Number(raw.year), Number(raw.month) - 1, Number(raw.day));
    if (Number.isNaN(day.getTime())) return shown;
    const opts = { day: "numeric", month: "short" };
    if (day.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    return day.toLocaleDateString("it-IT", opts);
  }

  // null = elenco non letto (sessione scaduta o risposta diversa dal previsto).
  async function loadAruba(url, session, timeoutMs) {
    if (!session) return null;
    const res = await fetch(new URL("/cgi-bin/ajaxmail", url).href, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
      body: new URLSearchParams({
        Act_Msgs: "1", ID: session, CONTID: "", C_Folder: btoa("INBOX"), Page: "1", Tpl: "mail_list",
        Act_Msgs_Page_Nth: "1", MSGLIST_FILTER: "", sort_field: "1", sort_order: "0", NOREDO: "0",
      }),
    });
    if (!res.ok) {
      const err = new Error("http-" + res.status);
      err.status = res.status;
      throw err;
    }
    const data = await res.json().catch(() => null);
    if (!data || !data.status || data.status.err_code !== 0 || !Array.isArray(data.data)) return null;
    const items = data.data.map((row) => ({
      from: plainText((row.fromList && row.fromList[0] && row.fromList[0].ffn) || row.from || row.email),
      subject: plainText(row.subject) || "(senza oggetto)",
      preview: "",
      time: arubaTime(row),
      unread: row.isUnread === true,
      key: "aruba|" + String(row.objectId || ""),
    }));
    return { title: "Aruba Webmail", items, url: url || "" };
  }

  const readers = [
    { id: "yahoo-mail", match: yahooMatch, read: readYahoo },
    { id: "aruba-mail", match: arubaMatch, load: loadAruba },
  ];

  function findReader(url) {
    for (const reader of readers) {
      try {
        if (reader.match(url)) return reader;
      } catch {
        // Lettore successivo.
      }
    }
    return null;
  }

  root.cartavelinaReaders = { readers, findReader };
})(typeof globalThis !== "undefined" ? globalThis : this);
