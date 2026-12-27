// Popup di Cartavelina: elenco schede per peso, alleggerimento, ripristino.
// Tutto il testo è inserito con textContent. Il programma locale è facoltativo.

const api = globalThis.browser ?? chrome;
const $ = (id) => document.getElementById(id);
const LIGHT_COST_KB = 3 * 1024;

let busy = false;
let data = null;
let settings = { auto: true, minutes: 1, refreshMinutes: 1, wakeOnVisit: false, excludedSites: [], noAppSites: [] };
const refusals = new Map();
let masterOff = false;
let masterBusy = false;
let masterPoll = null;

function send(msg) {
  return api.runtime.sendMessage(msg);
}

function fmtTotal(kb) {
  const mb = kb / 1024;
  if (mb < 10) return "meno di 10 MB";
  return "circa " + Math.round(mb / 10) * 10 + " MB";
}

function fmtClock(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

function setNote(text, warn) {
  const n = $("note");
  n.textContent = text;
  n.classList.toggle("warn", Boolean(warn));
}

function clampMinutes(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 1;
  return Math.min(240, Math.max(1, v));
}

function clampRefreshMinutes(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 1;
  return Math.min(240, Math.max(0, v));
}

function applySettings(raw) {
  const excluded = Array.isArray(raw && raw.excludedSites)
    ? raw.excludedSites.filter((s) => typeof s === "string")
    : [];
  const noAppSites = Array.isArray(raw && raw.noAppSites)
    ? raw.noAppSites.filter((s) => typeof s === "string")
    : [];
  let refreshMinutes = 1;
  if (raw && raw.refreshDefaultMigrated) {
    refreshMinutes = raw.refreshMinutes != null ? clampRefreshMinutes(raw.refreshMinutes) : 1;
  } else if (raw && raw.refreshMinutes === 5) {
    refreshMinutes = 1;
  } else if (raw && raw.refreshMinutes != null) {
    refreshMinutes = clampRefreshMinutes(raw.refreshMinutes);
  }
  settings = {
    auto: !(raw && raw.auto === false),
    minutes: raw && raw.minutes != null ? clampMinutes(raw.minutes) : 1,
    refreshMinutes,
    wakeOnVisit: Boolean(raw && raw.wakeOnVisit === true),
    excludedSites: excluded,
    noAppSites,
  };
  $("auto").checked = settings.auto;
  $("minutes").value = String(settings.minutes);
  $("refresh").value = String(settings.refreshMinutes);
  $("wake").checked = settings.wakeOnVisit;
  $("calm").checked = !(raw && raw.calm === false);
}

function masterLocked() {
  return masterOff || masterBusy;
}

function applyMasterUi() {
  const btn = $("master");
  const line = $("master-off");
  const left = $("master-left");
  const progress = data && data.masterProgress;
  if (masterBusy && progress && progress.total) {
    const label = progress.phase === "on" ? "Alleggerisco… " : "Riapro i siti… ";
    btn.textContent = label + progress.done + " di " + progress.total;
    btn.disabled = true;
  } else if (masterBusy) {
    btn.textContent = masterOff ? "Riapro i siti…" : "Alleggerisco…";
    btn.disabled = true;
  } else {
    btn.textContent = masterOff ? "Riaccendi Cartavelina" : "Spegni Cartavelina";
    btn.disabled = false;
  }
  line.hidden = !masterOff || masterBusy;
  const leftN = data && typeof data.masterLeftOpen === "number" ? data.masterLeftOpen : 0;
  if (!masterOff && !masterBusy && leftN > 0) {
    left.hidden = false;
    left.textContent = leftN === 1 ? "1 scheda è rimasta aperta." : leftN + " schede sono rimaste aperte.";
  } else {
    left.hidden = true;
    left.textContent = "";
  }
}

function setBusy(on) {
  busy = on;
  document.querySelectorAll("button").forEach((b) => {
    if (b.id === "master") return;
    if (b.id !== "suspend") b.disabled = on || masterLocked() || b.dataset.never === "1";
  });
  $("auto").disabled = on || masterLocked();
  $("minutes").disabled = on || masterLocked();
  $("refresh").disabled = on || masterLocked();
  $("wake").disabled = on || masterLocked();
  applyMasterUi();
  if (!on) render();
}

function headlineText(sug, newsTabs) {
  if (newsTabs > 0) {
    return newsTabs === 1 ? "1 scheda con novità" : newsTabs + " schede con novità";
  }
  if (!sug || sug.count === 0) return "";
  const mb = Math.round(sug.freedKb / 1024 / 10) * 10;
  const n = sug.count;
  const schede = n === 1 ? "1 scheda" : n + " schede";
  const verbo = n === 1 ? "rendi più semplice" : "rendi più semplici";
  return "Puoi liberare circa " + mb + " MB: " + verbo + " " + schede;
}

// Numero in cima: quanto occupavano da pagine vere le schede che adesso sono leggere.
function renderSaved(tabs) {
  const light = tabs.filter((t) => t.kind === "light");
  const kb = light.reduce((sum, t) => sum + (t.savedKb || 0), 0);
  const normal = tabs.length - light.length;
  $("saved").textContent = !light.length ? "Nessuna scheda leggera adesso" : kb < 10 * 1024 ? "Meno di 10 MB in meno, adesso" : fmtTotal(kb).replace("circa", "Circa") + " in meno, adesso";
  const parts = [light.length === 1 ? "1 scheda leggera" : light.length + " schede leggere", normal === 1 ? "1 normale" : normal + " normali"];
  $("saved-sub").textContent = tabs.length ? parts.join(", ") + (light.length ? ". È una stima." : ".") : "";
}

function renderOffSites() {
  const list = $("off-sites");
  list.replaceChildren();
  $("off-sites-title").hidden = settings.excludedSites.length === 0;
  for (const site of settings.excludedSites) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = site;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quiet";
    btn.textContent = "Consenti";
    btn.disabled = masterLocked();
    btn.addEventListener("click", () => toggleSite(site, true));
    li.append(name, btn);
    list.append(li);
  }
}

function row(tab) {
  const li = document.createElement("li");
  const main = document.createElement("div");
  main.className = "row";
  const info = document.createElement("div");
  info.className = "info";
  const title = document.createElement("div");
  title.className = "title";
  title.textContent = tab.title;
  const sub = document.createElement("div");
  sub.className = "sub";
  const parts = [tab.site === tab.title ? "" : tab.site || ""];
  if (tab.kind === "light") {
    if (tab.refreshedAt) parts.unshift("letta alle " + fmtClock(tab.refreshedAt));
    if (tab.newsCount) parts.push(tab.newsCount + (tab.newsCount === 1 ? " riga nuova" : " righe nuove"));
    if (tab.refreshWay === "ferma") parts.push("non si aggiorna");
  }
  if (tab.needLogin) parts.push("da rifare l'accesso");
  if (tab.active) parts.push("scheda attiva");
  if (tab.audible) parts.push("riproduce audio");
  if (tab.discarded) parts.push("sospesa dal browser");
  sub.textContent = parts.filter(Boolean).join(" · ");
  info.append(title, sub);

  const weight = document.createElement("div");
  weight.className = "weight";
  weight.textContent = tab.kind === "light" ? (tab.savedKb ? "−" + Math.max(1, Math.round(tab.savedKb / 1024 / 10)) * 10 + " MB" : "leggera") : tab.discarded ? "sospesa" : tab.weightKb == null ? "" : fmtTotal(tab.weightKb).replace("circa ", "~");

  const btn = document.createElement("button");
  btn.type = "button";
  if (tab.kind === "light") {
    btn.textContent = "Apri il sito vero";
    btn.className = "ghost";
    btn.addEventListener("click", () => restore(tab.id));
  } else {
    btn.textContent = "Alleggerisci";
    btn.disabled = tab.discarded || masterLocked();
    btn.addEventListener("click", () => lightenIds([tab.id]));
  }
  if (tab.kind === "light") btn.disabled = masterLocked();
  main.append(info, weight, btn);
  li.append(main);

  if (tab.site) {
    const ctl = document.createElement("div");
    ctl.className = "site-ctl";
    const siteBtn = document.createElement("button");
    siteBtn.type = "button";
    siteBtn.className = "quiet";
    const excluded = settings.excludedSites.includes(tab.site);
    siteBtn.textContent = excluded ? "Consenti" : "Mai per questo sito";
    siteBtn.disabled = masterLocked();
    siteBtn.addEventListener("click", () => toggleSite(tab.site, excluded));
    ctl.append(siteBtn);
    if (tab.kind === "light" && (tab.refreshWay === "app" || tab.refreshWay === "posta" || tab.appCopy || tab.readerCopy)) {
      const appOff = settings.noAppSites.includes(tab.site);
      const appBtn = document.createElement("button");
      appBtn.type = "button";
      appBtn.className = "quiet";
      appBtn.textContent = appOff ? "Aggiorna questa app" : "Non aggiornare questa app";
      appBtn.disabled = masterLocked();
      appBtn.addEventListener("click", () => toggleApp(tab.site, appOff));
      ctl.append(appBtn);
    }
    li.append(ctl);
  }

  if (tab.why && !refusals.has(tab.id)) {
    const why = document.createElement("div");
    why.className = "sub why";
    why.textContent = tab.why;
    li.append(why);
  }
  const reason = refusals.get(tab.id);
  if (reason) {
    const note = document.createElement("div");
    note.className = "reason";
    note.textContent = reason;
    li.append(note);
    if (tab.kind === "web" && (/file già scelto/.test(reason) || /messaggio in scrittura/.test(reason) || /dati scritti nei moduli/.test(reason))) {
      const anyway = document.createElement("button");
      anyway.type = "button";
      anyway.className = "ghost anyway";
      anyway.textContent = "Alleggerisci comunque";
      anyway.disabled = masterLocked();
      anyway.addEventListener("click", () => lightenIds([tab.id], true));
      li.append(anyway);
    }
  }
  return li;
}

function render() {
  if (!data) return;
  masterOff = data.masterOff === true;
  masterBusy = Boolean(data.masterBusy);
  applyMasterUi();
  $("headline").textContent = headlineText(data.suggestion, data.newsTabs || 0);

  const list = $("tabs");
  list.replaceChildren();
  const order = [...data.tabs].sort((a, b) => (b.newsCount || 0) - (a.newsCount || 0) || (b.kind === "light") - (a.kind === "light"));
  for (const tab of order) list.append(row(tab));
  renderSaved(data.tabs);
  renderOffSites();
  $("empty").hidden = data.tabs.length > 0;

  const others = data.tabs.filter((t) => t.kind === "web" && !t.active && !t.discarded && !t.audible).length;
  const others_btn = $("others");
  others_btn.textContent = "Alleggerisci tutte le altre (" + others + ")";
  others_btn.disabled = busy || masterLocked() || others === 0;
  others_btn.dataset.never = others === 0 ? "1" : "0";
  $("auto").disabled = busy || masterLocked();
  $("minutes").disabled = busy || masterLocked();
  $("refresh").disabled = busy || masterLocked();
  $("wake").disabled = busy || masterLocked();
  $("suspend").disabled = masterLocked();

  const s = data.stats || { freedKb: 0, measuredKb: 0, measuredCount: 0 };
  const m = $("measured");
  m.hidden = !s.measuredCount;
  if (s.measuredCount) m.textContent = "Misurato con il programma locale: " + fmtTotal(s.measuredKb);
  const lastRound = $("last-round");
  const giro = data.lastRefreshRound;
  if (giro && typeof giro.tabs === "number" && giro.tabs > 0 && typeof giro.ms === "number") {
    lastRound.hidden = false;
    lastRound.textContent = "Ultima rilettura: " + giro.tabs + (giro.tabs === 1 ? " scheda in " : " schede in ") + Math.max(1, Math.round(giro.ms / 1000)) + " s";
  } else {
    lastRound.hidden = true;
    lastRound.textContent = "";
  }

  $("host").hidden = !data.connected;
  $("count").textContent = data.tabs.length ? data.tabs.length + (data.tabs.length === 1 ? " aperta" : " aperte") : "";
}

async function loadSettings() {
  try {
    const raw = await api.storage.local.get(["auto", "minutes", "excludedSites", "refreshMinutes", "refreshDefaultMigrated", "wakeOnVisit", "noAppSites", "calm"]);
    applySettings(raw);
  } catch {
    applySettings({});
  }
}

async function saveSettings(patch) {
  await api.storage.local.set(patch);
  await loadSettings();
  render();
}

async function toggleSite(site, currentlyExcluded) {
  if (!site || busy || masterLocked()) return;
  const next = settings.excludedSites.filter((s) => s !== site);
  if (!currentlyExcluded) next.push(site);
  await saveSettings({ excludedSites: next });
}

async function toggleApp(site, currentlyOff) {
  if (!site || busy || masterLocked()) return;
  const next = settings.noAppSites.filter((s) => s !== site);
  if (!currentlyOff) next.push(site);
  await saveSettings({ noAppSites: next });
}

async function load() {
  await loadSettings();
  try {
    data = await send({ cmd: "list" });
    if (data && data.error) setNote("Lettura delle schede non riuscita: " + data.error, true);
  } catch (err) {
    data = { tabs: [], suggestion: { count: 0, freedKb: 0 }, stats: null };
    setNote("Lettura delle schede non riuscita.", true);
  }
  try {
    const st = await send({ cmd: "master_status" });
    if (st && st.ok !== false) {
      data = data || { tabs: [], suggestion: { count: 0, freedKb: 0 }, stats: null };
      data.masterOff = st.masterOff === true;
      data.masterBusy = Boolean(st.masterBusy);
      data.masterProgress = st.masterProgress || data.masterProgress;
      data.masterLeftOpen = typeof st.masterLeftOpen === "number" ? st.masterLeftOpen : data.masterLeftOpen;
    }
  } catch {
    // L'elenco basta se lo stato non arriva.
  }
  render();
}

function startMasterPoll() {
  if (masterPoll) return;
  masterPoll = setInterval(() => {
    load().catch(() => {});
  }, 300);
}

function stopMasterPoll() {
  if (!masterPoll) return;
  clearInterval(masterPoll);
  masterPoll = null;
}

async function toggleMaster() {
  if (masterBusy) return;
  masterBusy = true;
  applyMasterUi();
  startMasterPoll();
  try {
    const resp = await send({ cmd: masterOff ? "master_on" : "master_off" });
    if (resp && typeof resp.leftOpen === "number" && data) data.masterLeftOpen = resp.leftOpen;
  } catch (err) {
    setNote("Errore: " + (err && err.message ? err.message : String(err)), true);
  }
  stopMasterPoll();
  masterBusy = false;
  await load();
}

function describe(r) {
  if (r.ok) return null;
  return r.reason || "Non alleggerita.";
}

function rememberResults(results) {
  for (const r of results || []) {
    if (!r || typeof r.id !== "number") continue;
    if (r.ok) refusals.delete(r.id);
    else refusals.set(r.id, describe(r));
  }
}

async function lightenIds(ids, ignoreForms) {
  if (busy || masterLocked()) return;
  setBusy(true);
  setNote("Alleggerimento in corso…");
  try {
    const msg = { cmd: "lighten", tabIds: ids };
    if (ignoreForms === true && ids.length === 1) msg.ignoreForms = true;
    const resp = await send(msg);
    const results = (resp && resp.results) || [];
    rememberResults(results);
    const done = results.filter((r) => r.ok);
    const refused = results.filter((r) => !r.ok);
    const freed = done.reduce((sum, r) => sum + (r.freedKb || 0), 0);
    let text = done.length
      ? (done.length === 1 ? "Alleggerita 1 scheda: " : "Alleggerite " + done.length + " schede: ") + "liberati " + fmtTotal(freed) + " (stima)."
      : "";
    if (resp && resp.measuredKb != null) text += " Misurato: " + fmtTotal(resp.measuredKb) + ".";
    if (refused.length && !done.length) text += (text ? " " : "") + "Vedi il motivo sotto la scheda.";
    if (!text) text = (resp && resp.error) || "Nessuna scheda alleggerita.";
    setNote(text, done.length === 0);
  } catch (err) {
    setNote("Errore: " + (err && err.message ? err.message : String(err)), true);
  }
  setBusy(false);
  await load();
}

async function lightenOthers() {
  if (busy || masterLocked()) return;
  setBusy(true);
  setNote("Alleggerimento di tutte le altre schede in corso…");
  try {
    const resp = await send({ cmd: "lighten_others" });
    const results = (resp && resp.results) || [];
    rememberResults(results);
    const done = results.filter((r) => r.ok).length;
    const refused = results.filter((r) => !r.ok).length;
    const freed = results.reduce((sum, r) => sum + (r.ok ? r.freedKb || 0 : 0), 0);
    let text = "Alleggerite " + done + " su " + results.length + ": liberati " + fmtTotal(freed) + " (stima).";
    if (resp && resp.measuredKb != null) text += " Misurato: " + fmtTotal(resp.measuredKb) + ".";
    if (refused) text += " I motivi sono sotto ogni scheda rifiutata.";
    setNote(text, done === 0 && results.length > 0);
  } catch (err) {
    setNote("Errore: " + (err && err.message ? err.message : String(err)), true);
  }
  setBusy(false);
  await load();
}

async function restore(tabId) {
  if (busy || masterLocked()) return;
  setBusy(true);
  setNote("Ripristino in corso…");
  try {
    const resp = await send({ cmd: "restore", tabId });
    setNote(resp && resp.ok ? "Scheda ripristinata." : (resp && resp.reason) || "Ripristino non riuscito.", !(resp && resp.ok));
  } catch (err) {
    setNote("Errore: " + (err && err.message ? err.message : String(err)), true);
  }
  setBusy(false);
  await load();
}

$("master").addEventListener("click", toggleMaster);

$("others").addEventListener("click", lightenOthers);

$("auto").addEventListener("change", () => {
  saveSettings({ auto: $("auto").checked }).catch(() => {});
});

$("wake").addEventListener("change", () => {
  saveSettings({ wakeOnVisit: $("wake").checked }).catch(() => {});
});

$("calm").addEventListener("change", () => {
  saveSettings({ calm: $("calm").checked }).catch(() => {});
});

async function paintOthers() {
  const list = (await cartavelinaOthers.others()).sort((a, b) => a.name.localeCompare(b.name));
  const st = await cartavelinaOthers.read();
  const off = list.filter((e) => !e.enabled).length;
  const may = await cartavelinaOthers.allowed();
  $("ext-box").hidden = may && !list.length;
  $("ext-count").textContent = !may ? "" : off ? off + (off === 1 ? " spenta" : " spente") + " su " + list.length : list.length + " accese";
  $("stop-ext").checked = may && st.wanted;
  $("ext-list").replaceChildren(...list.map((e) => {
    const li = document.createElement("li");
    const label = document.createElement("label");
    label.className = "ext";
    const box = document.createElement("input");
    box.type = "checkbox";
    // Spenta da te prima di Cartavelina: non la riaccendiamo noi.
    const yours = !e.enabled && !st.stopped.includes(e.id);
    box.checked = e.enabled && (!st.on || st.keep.includes(e.id));
    box.disabled = yours || !st.on;
    box.addEventListener("change", async () => {
      const keep = (await cartavelinaOthers.read()).keep.filter((x) => x !== e.id);
      if (box.checked) keep.push(e.id);
      await api.storage.local.set({ extKeep: keep });
    });
    const name = document.createElement("span");
    name.textContent = e.name;
    name.title = e.name;
    const state = document.createElement("span");
    state.className = "sub";
    state.style.flex = "none";
    state.textContent = e.enabled ? "accesa" : yours ? "spenta da te" : "spenta";
    label.append(box, name, state);
    li.append(label);
    return li;
  }));
}

$("stop-ext").addEventListener("change", async () => {
  // La richiesta a Chrome deve partire subito dal clic.
  const yes = $("stop-ext").checked && (await cartavelinaOthers.ask().catch(() => false));
  await api.storage.local.set({ stopExt: yes }).catch(() => {});
  await paintOthers().catch(() => {});
});
if (api.management && api.management.onEnabled) {
  for (const ev of ["onEnabled", "onDisabled", "onInstalled", "onUninstalled"]) api.management[ev].addListener(() => paintOthers().catch(() => {}));
}
api.storage.onChanged.addListener((ch) => { if (ch.stopExt || ch.extKeep || ch.extStopped || ch.masterOff) paintOthers().catch(() => {}); });
paintOthers().catch(() => {});

$("minutes").addEventListener("change", () => {
  const minutes = clampMinutes($("minutes").value);
  $("minutes").value = String(minutes);
  saveSettings({ minutes }).catch(() => {});
});

$("refresh").addEventListener("change", () => {
  const refreshMinutes = clampRefreshMinutes($("refresh").value);
  $("refresh").value = String(refreshMinutes);
  saveSettings({ refreshMinutes, refreshDefaultMigrated: true }).catch(() => {});
});

$("suspend").addEventListener("click", async () => {
  if (masterLocked()) return;
  setNote("Invio richiesta...");
  try {
    const resp = await send({ cmd: "discard_now" });
    setNote(resp && resp.sent
      ? "Richiesta inviata: le schede inattive non protette verranno sospese."
      : "Richiesta non inviata: il programma locale non è connesso.", !(resp && resp.sent));
  } catch (err) {
    setNote("Errore: " + (err && err.message ? err.message : String(err)), true);
  }
});

load();
