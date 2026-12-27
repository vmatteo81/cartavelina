// Quali righe sono davvero nuove. Niente testo qui dentro: solo impronte, valide per qualunque sito.
// Una riga conta quando c'è ancora alla lettura dopo; dove il contenuto ruota ne servono una o due in più.
(() => {
  const SEEN_MAX = 1500;
  const ROUNDS = 20;        // letture su cui si giudica se la pagina ruota
  const ROTATING = 2;       // righe comparse e subito sparite: da qui in su la pagina ruota
  const RESTLESS = 8;       // ruota molto: una conferma in più
  const SETTLE_ROUNDS = 3;  // prime letture: la pagina può essere stata copiata ancora a metà
  const BULK = 5;
  const BULK_SHARE = 0.15;
  const PARTIAL = 0.8;      // molto più corta di prima: forse incompleta, non dice cosa è sparito

  function start(hashes) {
    return { seen: Array.from(new Set(hashes)).slice(-SEEN_MAX), wait: {}, gone: [], age: 0, size: new Set(hashes).size };
  }

  function goneLately(state) {
    return state.gone.reduce((sum, n) => sum + n, 0);
  }

  // Aggiorna lo stato; dice le righe mai viste, quelle confermate e se la pagina ruota.
  function step(state, hashes) {
    const now = new Set(hashes);
    const seen = new Set(state.seen);
    const unseen = Array.from(now).filter((h) => !seen.has(h));
    const first = unseen.filter((h) => !state.wait[h]);
    const partial = now.size < state.size * PARTIAL;
    state.age += 1;
    let news = [];
    if (state.age <= SETTLE_ROUNDS && unseen.length >= BULK && unseen.length >= now.size * BULK_SHARE) {
      for (const h of unseen) seen.add(h);
      state.wait = {};
    } else {
      const wait = {};
      let gone = 0;
      for (const [h, n] of Object.entries(state.wait)) {
        if (now.has(h)) continue;
        if (partial) wait[h] = n;
        else {
          gone += 1;
          seen.add(h);
        }
      }
      state.gone = state.gone.concat(gone).slice(-ROUNDS);
      const lost = goneLately(state);
      const need = lost >= RESTLESS ? 4 : lost >= ROTATING ? 3 : 2;
      for (const h of unseen) {
        const n = (state.wait[h] || 0) + 1;
        if (n >= need) news.push(h);
        else wait[h] = n;
      }
      for (const h of news) seen.add(h);
      state.wait = wait;
    }
    // Le righe presenti restano in fondo: a superare il limite escono le più vecchie.
    for (const h of now) if (seen.delete(h)) seen.add(h);
    state.seen = Array.from(seen).slice(-SEEN_MAX);
    if (!partial) state.size = now.size;
    return { news, first, rotating: goneLately(state) >= ROTATING, partial };
  }

  // Chi ha già guardato la pagina ha visto anche le righe in attesa.
  function look(state) {
    state.seen = Array.from(new Set(state.seen.concat(Object.keys(state.wait)))).slice(-SEEN_MAX);
    state.wait = {};
  }

  globalThis.cartavelinaNews = { start, step, look };
})();
