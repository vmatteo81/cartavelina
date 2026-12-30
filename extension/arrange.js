// Raggruppa i blocchi per la lettura: notizie, righe brevi, sezioni. Non cambia i dati salvati.
(function arrangeShared(root) {
  "use strict";

  const BYLINE = /^(di|da|dal|dalla|dai|a cura|by|testo di|foto di|video di)\s/i;
  const CLOCK = /^\d{1,2}[:.]\d{2}$/;
  const DATE = /^(\d{1,2}\s+\p{L}{3,10}\.?(\s+\d{4})?|\p{L}{3,9}\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?)$/u;
  const EDIT = /^\[?\s*(modifica\s*(\|\s*)?modifica (wikitesto|sorgente)|edit( source)?|modifica)\s*\]?$/i;
  const COOKIE_WORDS = /^(necessari|preferenze|statistiche|marketing|mostra dettagli|accetta( tutti| tutto)?|rifiuta( tutti| tutto)?|personalizza|consenso|dettagli)$/i;
  // Riga di dati: comincia con un numero seguito da una parola (non "3. Titolo") oppure contiene separatori e numeri.
  const DATA = /^\d+([.,]\d+)*\s*\p{L}|\d.*\s?[|·•]\s?|[|·•].*\d/u;

  function textOf(b) {
    const raw = b.s ? b.s.map((s) => s.t).join("") : b.t || b.alt || "";
    return String(raw).replace(/\s+/g, " ").trim();
  }
  function linkedShare(b) {
    let all = 0;
    let linked = 0;
    for (const s of b.s || []) {
      const n = String(s.t || "").trim().length;
      all += n;
      if (s.h) linked += n;
    }
    return all ? linked / all : 0;
  }
  function linkCount(b) {
    return (b.s || []).filter((s) => s.h && String(s.t).trim()).length;
  }
  const hasWord = (t) => /[\p{L}\p{N}]/u.test(t);
  // Titoli brevi ("autore / progetto") valgono come notizie se quelli dello stesso livello lo sono.
  let storyLevels = new Set();
  const isHeadline = (b) => b.k === "h" && linkedShare(b) > 0.8 && textOf(b).length > (storyLevels.has(b.n) ? 11 : 18);
  function levelsOf(blocks) {
    const seen = new Map();
    for (const b of blocks) {
      if (b.k !== "h" || linkedShare(b) <= 0.8) continue;
      const c = seen.get(b.n) || [0, 0];
      c[textOf(b).length > 18 ? 0 : 1] += 1;
      seen.set(b.n, c);
    }
    return new Set([...seen].filter(([, c]) => c[0] >= 3 && c[0] > c[1]).map(([n]) => n));
  }
  const isPlainShort = (b, max) => b.k === "p" && linkCount(b) === 0 && textOf(b).length <= max;

  function clean(blocks) {
    const out = [];
    let cookie = false;
    blocks.forEach((b, i) => {
      if (b.k === "p" || b.k === "h" || b.k === "li") {
        const t = textOf(b);
        if (!hasWord(t) || EDIT.test(t)) return;
        if (i < 14 && /cookie/i.test(t)) { cookie = true; return; }
        if (cookie && i < 24 && COOKIE_WORDS.test(t)) return;
      }
      out.push(b);
    });
    return out;
  }

  // Un titolo con link prende l'occhiello breve che lo precede e le righe che lo seguono.
  function stories(blocks) {
    const out = [];
    let i = 0;
    storyLevels = levelsOf(blocks);
    while (i < blocks.length) {
      const b = blocks[i];
      const next = blocks[i + 1];
      const kick = next && isHeadline(next) && isPlainShort(b, 44) && !BYLINE.test(textOf(b)) ? b : null;
      const head = kick ? next : isHeadline(b) ? b : null;
      if (head) {
        i += kick ? 2 : 1;
        const rest = [];
        while (i < blocks.length && rest.length < 4) {
          const r = blocks[i];
          if (r.k !== "p" && r.k !== "img") break;
          const after = blocks[i + 1];
          if (after && isHeadline(after) && isPlainShort(r, 44) && !BYLINE.test(textOf(r))) break;
          if (r.k === "p" && textOf(r).length > 320) break;
          rest.push(r);
          i += 1;
        }
        out.push({ g: "story", kick, head, rest });
        continue;
      }
      // Riga con link seguita da una riga di dettagli con numeri: titolo e dati (elenchi tipo Hacker News).
      if (b.k === "p" && next && next.k === "p" && linkedShare(b) > 0.6 && linkCount(b) <= 3 && textOf(b).length > 14 && !DATA.test(textOf(b)) &&
          linkCount(next) >= 2 && textOf(next).length < 130 && DATA.test(textOf(next))) {
        out.push({ g: "entry", head: b, rest: [next] });
        i += 2;
        continue;
      }
      out.push(b);
      i += 1;
    }
    return out;
  }

  // Parole e voci isolate, una sotto l'altra, diventano una riga che scorre.
  function runs(items) {
    const out = [];
    let bag = [];
    const RANK = /^\d{1,3}[.)]$/;
    const flush = () => {
      if (bag.length >= 3) {
        const run = { g: "run", items: bag };
        const last = out.findLast((x) => x.k !== "img");
        // Voci di una classifica: una riga ciascuna, in colonne.
        if (!RANK.test(textOf(bag[0]))) out.push(run);
        else if (last && last.g === "entries" && last.items[0].g === "run") last.items.push(run);
        else out.push({ g: "entries", items: [run] });
      }
      else out.push(...bag);
      bag = [];
    };
    for (const b of items) {
      const t = b.g ? "" : textOf(b);
      const small = (b.k === "p" || b.k === "li") && t.length <= 30 && !/[.!?:]$/.test(t);
      if (b.k === "p" && RANK.test(t)) { flush(); bag.push(b); continue; }
      const thin = b.k === "h" && b.n > 2 && t.length <= 24 && linkedShare(b) > 0.8;
      if (small || thin) bag.push(b);
      else if (b.k === "img" && bag.length) out.push(b);
      else { flush(); out.push(b); }
    }
    flush();
    return out;
  }

  function lists(items) {
    const out = [];
    for (const b of items) {
      const last = out[out.length - 1];
      if (b.g === "story" || b.g === "entry") {
        const kind = b.g === "story" ? "stories" : "entries";
        if (last && last.g === kind) last.items.push(b);
        else out.push({ g: kind, items: [b] });
      } else out.push(b);
    }
    return out;
  }

  const sizeOf = (b) => (b.items ? b.items.reduce((n, x) => n + sizeOf(x), 0) : b.k === "row" ? b.c.join(" ").length : textOf(b).length);
  const FIGURE = /^[-+−–]?\s*[$€£¥]?\s*\d[\d.,\s]*\s*(%|\p{L}{1,4}|[$€£¥])?$/iu;

  // Schede in fila: se sono "etichetta e numero" diventano una riga di numeri, altrimenti una griglia.
  function cards(items) {
    const out = [];
    const near = (b) => b && (b.k === "img" || (b.k === "p" && textOf(b).length <= 30));
    for (let i = 0; i < items.length;) {
      let j = i;
      while (j < items.length && items[j].k === "card") j += 1;
      let set = items.slice(i, j);
      // Prodotti: nome, prezzo e pulsante stanno insieme.
      if (set.length === 1 && near(items[j])) {
        const units = [];
        let k = i;
        while (k < items.length && items[k].k === "card") {
          let e = k + 1;
          while (e < items.length && e - k < 5 && near(items[e])) e += 1;
          units.push({ g: "unit", items: items.slice(k, e) });
          k = e;
        }
        if (units.length > 2) { out.push({ g: "cards", items: units }); i = k; continue; }
      }
      if (set.length > 1) out.push({ g: set.length > 2 && set.every((c) => FIGURE.test(c.x || "")) ? "nums" : "cards", items: set });
      else if (set.length) out.push(set[0]);
      else { out.push(items[i]); j = i + 1; }
      i = j;
    }
    return out;
  }

  // Sezioni corte (titolo e poche righe) affiancate, come i riquadri di un cruscotto.
  function panels(items) {
    const out = [];
    for (let i = 0; i < items.length;) {
      const b = items[i];
      let j = i + 1;
      let size = 0;
      let fits = b.k === "h" && b.n > 1;
      while (fits && j < items.length && items[j].k !== "h") {
        const x = items[j];
        size += x.k === "img" ? 0 : sizeOf(x);
        if (!(x.g === "run" || x.k === "p" || x.k === "li" || x.k === "row" || x.k === "img") || size > 700 || (x.c && x.c.length > 6)) fits = false;
        j += 1;
      }
      if (!fits || j === i + 1) { out.push(b); i += 1; continue; }
      const panel = { g: "panel", head: b, items: items.slice(i + 1, j) };
      const last = out[out.length - 1];
      if (last && last.g === "panels" && last.items[0].head.n === b.n) last.items.push(panel);
      else out.push({ g: "panels", items: [panel] });
      i = j;
    }
    return out.flatMap((b) => (b.g === "panels" && b.items.length < 2 ? [b.items[0].head, ...b.items[0].items] : [b]));
  }

  // Testo lungo su più colonne, a fasce: ogni fascia sta in una schermata e si legge senza tornare su.
  const BAND = 4200;
  function prose(items) {
    const out = [];
    let bag = [];
    let size = 0;
    const flush = () => {
      if (size > 600 || bag.filter((x) => x.k !== "img").length >= 10) out.push({ g: "prose", items: bag });
      else out.push(...bag);
      bag = [];
      size = 0;
    };
    for (const b of items) {
      if ((b.g && b.g !== "run") || !(b.g || b.k === "img" || b.k === "p" || b.k === "li" || b.k === "q" || b.k === "h")) { flush(); out.push(b); continue; }
      if (size > BAND || (b.k === "h" && size > BAND * 0.6)) flush();
      bag.push(b);
      size += b.k === "img" ? 0 : sizeOf(b);
    }
    flush();
    return out;
  }

  function arrangeText(blocks) {
    return prose(panels(cards(lists(runs(stories(clean(blocks)))))));
  }

  function arrange(blocks = []) {
    const first = blocks.findIndex((b) => b.k === "who");
    if (first < 0) return arrangeText(blocks);
    const out = arrangeText(blocks.slice(0, first));
    for (let i = first; i < blocks.length;) {
      const who = blocks[i++];
      if (who.k !== "who") {
        out.push(who);
        continue;
      }
      const start = i;
      while (i < blocks.length && blocks[i].k !== "who" && blocks[i].k !== "note" &&
        !(blocks[i].k === "group" && blocks[i].t)) i++;
      out.push({ g: "msg", who, items: prose(clean(blocks.slice(start, i))) });
    }
    return out;
  }

  root.cartavelinaArrange = {
    arrange: (blocks) => arrange(blocks || []),
    textOf,
    isStamp: (b) => b.k === "p" && (CLOCK.test(textOf(b)) || DATE.test(textOf(b))),
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
