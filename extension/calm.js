// Un'animazione che gira per sempre obbliga Chrome a ridisegnare lo schermo di continuo, anche se nessuno guarda.
// Dopo un po' senza mouse né tastiera la fermiamo; al primo movimento riparte da dov'era.
// Solo quelle infinite: le altre finiscono da sole e possono far comparire contenuti.
(() => {
  "use strict";
  const IDLE_MS = 30000; // la finestra è in uso
  const AWAY_MS = 5000; // l'utente è in un altro programma
  const AGAIN_MS = 5000; // ne nascono di nuove mentre la pagina è ferma
  const api = globalThis.browser ?? chrome;
  const held = new Map(); // animazione -> velocità di prima
  let enabled = false;
  let last = Date.now();
  globalThis.cartavelinaIdle = () => Date.now() - last; // la legge il motore: da quanto nessuno tocca la pagina
  let timer = 0;

  function endless(a) {
    if (a.playState !== "running" || a.playbackRate === 0 || a.timeline !== document.timeline || !a.effect) return false;
    if (a.effect.getTiming().iterations !== Infinity) return false;
    const el = a.effect.target;
    return !(el && el.closest && el.closest('[role="progressbar"], [aria-busy="true"]')); // un caricamento in corso si deve vedere
  }

  function rest() {
    for (const a of document.getAnimations()) {
      try {
        if (!endless(a)) continue;
        held.set(a, a.playbackRate);
        a.playbackRate = 0;
      } catch {
        held.delete(a);
      }
    }
  }

  function resume() {
    for (const [a, rate] of held) {
      try { if (a.playbackRate === 0) a.playbackRate = rate; } catch { /* sparita con la pagina */ }
    }
    held.clear();
  }

  function plan() {
    clearTimeout(timer);
    timer = 0;
    if (!enabled || document.hidden) return; // nascosta: Chrome non disegna già
    const left = last + (document.hasFocus() ? IDLE_MS : AWAY_MS) - Date.now();
    if (left <= 0) rest();
    timer = setTimeout(plan, left > 0 ? left + 50 : AGAIN_MS);
  }

  function touched() {
    last = Date.now();
    if (!held.size) return;
    resume();
    plan();
  }

  for (const type of ["pointermove", "pointerdown", "wheel", "keydown", "touchstart"]) {
    addEventListener(type, touched, { capture: true, passive: true });
  }
  addEventListener("focus", (e) => { if (e.target === window || e.target === document) { touched(); plan(); } }, true);
  addEventListener("blur", (e) => { if (e.target === window) { last = Date.now(); plan(); } }, true);
  document.addEventListener("visibilitychange", () => { touched(); plan(); });

  async function sync() {
    let on = true;
    try {
      const got = await api.storage.local.get(["calm", "masterOff", "excludedSites", "trialState"]);
      const off = Array.isArray(got.excludedSites) && got.excludedSites.includes(location.hostname);
      on = got.calm !== false && got.masterOff !== true && got.trialState !== "vera" && !off;
    } catch {
      on = false;
    }
    if (on === enabled) return;
    enabled = on;
    if (!on) resume();
    plan();
  }
  api.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && ["calm", "masterOff", "excludedSites", "trialState"].some((k) => k in changes)) sync();
  });
  sync();
})();
