// Cartavelina background script.
// Chrome: MV3 service worker. Firefox: MV3 event page.
// Every listener is registered synchronously at top level so the browser can wake us for them.

if (!globalThis.cartavelinaAuth && typeof importScripts === "function") {
  importScripts("auth.js", "others.js");
}

const api = globalThis.browser ?? chrome;
const isFirefox = api.runtime.getURL("").startsWith("moz-extension:");
const WORKER_VERSION = "0.8.13";
// Prova un sito alla volta: solo questi si alleggeriscono, gli altri restano veri. Lista vuota = tutti.
const ONLY_SITES = []; // vuota = tutti i siti; "sito.it/pagina$" = solo quella pagina

const HOST_NAME = "it.cartavelina.host";
const RECONNECT_ALARM = "reconnect";
const SUGGEST_ALARM = "suggest";
const AUTO_ALARM = "auto";
const REFRESH_ALARM = "refresh";
const IDLE_PAGE = "idle.html";
const IDLE_PREFIX = api.runtime.getURL(IDLE_PAGE);
const APP_DNR_RULE_ID = 71001;
const APP_PAUSE_KEY = "appWorkerPaused";
const APP_TAB_KEY = "appWorkerTab";
const WORKER_TAB_LAST_KEY = "workerTabLast";
// Si legge prima che la pulizia possa cancellarlo.
const startupWorkerTabId = api.storage.local.get(WORKER_TAB_LAST_KEY)
  .then((got) => got[WORKER_TAB_LAST_KEY], () => null);
const APP_BLOCK_KEY = "appBlocked";
const APP_LAST_KEY = "appLast";
const GMAIL_WORKER_KEY = "gmailWorkerLast";
const GMAIL_FAIL_WAIT_MS = 2 * 60 * 1000;
const LOGIN_HIT_KEY = "loginHits";
const LOGIN_HOLD_KEY = "loginHold";
const RECOVER_FIRST_KEY = "recoverFirst";
const EDIT_CHECK_TIMEOUT_MS = 1500;
const MAIN_FRAME_CHECK_TIMEOUT_MS = 3000;
const RESTORE_FIELDS_MS = 5000;
const STABILITY_GAP_MS = 1500;
const WAKE_DELAY_MS = 600;
const RESTORE_LOAD_MS = 6000;
const REMOVE_CHECK_MS = 2000;
const LIST_PRUNE_MS = 400;
const EMPTY_LIST_HOLD_MS = 800;
const STATUS_TIMEOUT_MS = 3000;
const ESTIMATE_TIMEOUT_MS = 2000;
const DISTILL_TIMEOUT_MS = 20000;
const READY_TIMEOUT_MS = 15000;
const MEASURE_DELAY_MS = 4000;

const MB = 1024 * 1024;
const MIN_TEXT_CHARS = 200;
const DOCUMENT_CAP_BYTES = 2 * MB;
const SESSION_QUOTA_FALLBACK = 10 * MB;
// Formula tarata il 25/12/2026 sulla memoria vera di 13 siti: errore medio 25 MB per sito, 2% sulla somma.
const WEIGHT_BASE_KB = 25 * 1024;
const WEIGHT_HEAP = 4;
const WEIGHT_NODE_KB = 3;
const WEIGHT_MAX_KB = 200 * 1024;
const LIGHT_COST_KB = 3 * 1024; // costo tipico di una copia leggera (per la stima del titolo)
const SUGGEST_MIN_KB = 100 * 1024;
const SUGGEST_IDLE_MS = 10 * 60 * 1000;
const LIGHT_PAGE = "light.html";
const POPUP_PAGE = "popup.html";
const LIGHT_PREFIX = api.runtime.getURL(LIGHT_PAGE);
const POPUP_PREFIX = api.runtime.getURL(POPUP_PAGE);
const EXT_ORIGIN = api.runtime.getURL("");
const SESSION_FULL_MSG =
  "Memoria dell'estensione piena: chiudi qualche copia leggera e riprova. La scheda originale non è stata toccata.";
const FORM_CHECK_FAIL = "Controllo dei moduli non riuscito: la scheda resta com'è.";
const APP_NOTICE = "Pagina leggera di un'app. Per usarla, torna al sito originale.";
const MAX_TAB_IDS = 200;
const MAX_FIELDS = 200;
const MAX_FIELDS_BYTES = 200 * 1024;

let port = null;
let lastError = null;
let statusWaiters = []; // functions called with the next host status (or null)
let discardQueue = Promise.resolve();
const workJobs = [];
let workPumping = false;
let autoTickBusy = false;
let browserStartup = false;
let appStableMs = 1500;
let appMaxMs = 20000;
let appReadyMs = 10000;
let appGapMs = 60 * 1000;
let gmailWorkerMs = 10 * 60 * 1000;
let readerTestHost = "";
let appRoundBusy = false;
let visitEpoch = 0;
let appVisitBusy = false;
let appVisitChain = Promise.resolve();
const appVisitByTab = new Map();
const restoringOrigins = new Map();
let activeAppVisit = null;
const APP_VISIT_SKIPPED = { ok: true, skipped: true };
const RESTORE_IDLE_MS = 1500;
let closingWorkerTab = false;
let discardingWorkerTab = false;
const HEAL_GAP_MS = 10 * 60 * 1000;
const HEAL_SEEN_KEY = "healSeenVersion";
const IDLE_WAIT_MS = 3000;
const VISIT_HARD_MS = 25000;
const DISCARD_HARD_MS = 3000;
const WORKER_VISIT_KEY = "workerVisit";
let lastUserTabId = null;
let loginConfirmMs = 10000;
let loginBounceMs = 6000;
const readyByTab = new Map(); // tabId -> messaggio "light_ready" già ricevuto
const readyWaiters = new Map(); // tabId -> funzione che attende "light_ready"
const restoringIds = new Set();
const wakeTimers = new Map();
let listPruneTimer = null;
let emptyListTimer = null;
let lightRestoreDone = false;
let lightRestorePromise = null;
let wakeUnloadedPromise = null;
const WAKE_LOAD_MS = 10000;
const WAKE_LOAD_MAX = 3;
const MASTER_LOAD_MAX = 3;
const MASTER_LOAD_MS = 12000;

let masterOp = null;
let masterBusyMem = false;

const REFRESH_QUEUE_KEY = "refreshQueue";
const LAST_REFRESH_ROUND_KEY = "lastRefreshRound";
const HTML_TURN_MS = 15000;
const FEED_TURN_MS = 15000;
const APP_TURN_MS = 25000;
const VISIT_REFRESH_MS = 20000;
// Le letture fallite si ritentano più di rado. C'è un tetto per giro.
const APP_PACE_KEY = "appPace";
let appPaceMax = 10; // al massimo un giro ogni dieci
let appRoundMs = 15000; // tempo di app per giro
let roundAppMs = 0;
let refreshPumpBusy = false;
// Guardiano del giro: se un passo non finisce mai, il giro riparte da capo e resta scritto quale passo era.
const REFRESH_TROUBLE_KEY = "refreshTrouble";
let itemHardMs = 100000; // più della visita più lenta possibile
let pumpRun = 0;
let pumpStepAt = 0;
const refreshTrace = []; // solo passo e nome del sito, in memoria

function traceStep(step, host) {
  pumpStepAt = Date.now();
  refreshTrace.push([new Date(pumpStepAt).toISOString().slice(11, 19), step, host || ""]);
  if (refreshTrace.length > 30) refreshTrace.shift();
}

// Una riga al minuto su disco: fin dove è arrivato il giro. Serve a capire un blocco dopo che è successo.
async function pulse(step) {
  const settings = await getSettings();
  const stay = [];
  for (const t of await api.tabs.query({}).catch(() => [])) {
    if (!isTabId(t.id) || !isWebUrl(t.url) || t.active) continue;
    const why = (await isLoginHold(t.id)) ? "accesso" : await whyNormal(t, settings);
    if (why) stay.push(hostOf(t.url) + ": " + why);
  }
  const used = await api.storage.session.getBytesInUse(null).catch(() => 0);
  await api.storage.local.set({ refreshPulse: { at: Date.now(), step, busy: refreshPumpBusy, stay, idleS: pumpStepAt ? Math.round((Date.now() - pumpStepAt) / 1000) : -1, kb: Math.round(used / 1024) } }).catch(() => {});
}

async function noteTrouble(why) {
  const got = await api.storage.local.get(REFRESH_TROUBLE_KEY).catch(() => ({}));
  const list = Array.isArray(got[REFRESH_TROUBLE_KEY]) ? got[REFRESH_TROUBLE_KEY] : [];
  list.push({ at: Date.now(), why, appVisitBusy, tail: refreshTrace.slice(-8) });
  await api.storage.local.set({ [REFRESH_TROUBLE_KEY]: list.slice(-10) }).catch(() => {});
}
let refreshCurrentTabId = null;
let refreshTurnAt = 0;
const refreshTurnVisited = new Set();
const refreshWaiters = [];
let refreshQueueChain = Promise.resolve();

function withRefreshQueueLock(fn) {
  const run = refreshQueueChain.then(fn, fn);
  refreshQueueChain = run.then(() => {}, () => {});
  return run;
}

// ---------- helpers ----------

function isWebUrl(url) {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function isLightUrl(url) {
  return typeof url === "string" && url.startsWith(LIGHT_PREFIX);
}

function isPopupUrl(url) {
  return typeof url === "string" && url.startsWith(POPUP_PREFIX);
}

function isIdleUrl(url) {
  return typeof url === "string" && url.startsWith(IDLE_PREFIX);
}

function isGmailUrl(url) {
  try {
    return /(^|\.)mail\.google\.com$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

async function loadReaderTestHost() {
  if (readerTestHost) return readerTestHost;
  try {
    const got = await api.storage.local.get("readerTestHost");
    readerTestHost = typeof got.readerTestHost === "string" ? got.readerTestHost : "";
  } catch {
    readerTestHost = "";
  }
  return readerTestHost;
}

function isArubaInbox(url) {
  try {
    const u = new URL(url);
    return u.hostname.toLowerCase() === "webmail.aruba.it" && /^\/new\/messages\/INBOX\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}

function readArubaSessionInPage() {
  try {
    return String(JSON.parse(sessionStorage.getItem("login")).user.sessionid || "");
  } catch {
    return "";
  }
}

// Il codice di sessione resta solo in memoria: serve a leggere l'elenco senza riaprire il sito.
async function rememberMailSession(tabId, url) {
  if (!isArubaInbox(url)) return;
  const code = await runInTab(tabId, readArubaSessionInPage).catch(() => "");
  if (typeof code !== "string" || !code || code.length > 400) return;
  const got = await api.storage.session.get("mailSessions");
  await api.storage.session.set({ mailSessions: { ...(got.mailSessions || {}), [hostOf(url)]: code } });
}

function isReaderUrl(url) {
  try {
    const host = String(new URL(url).hostname || "").toLowerCase();
    if (host === "mail.yahoo.com" || host.endsWith(".mail.yahoo.com")) return true;
    if (isArubaInbox(url)) return true;
    if (readerTestHost && host === String(readerTestHost).toLowerCase()) return true;
    return false;
  } catch {
    return false;
  }
}

function sameAddress(a, b) {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    return ua.origin === ub.origin && ua.pathname === ub.pathname && ua.search === ub.search;
  } catch {
    return a === b;
  }
}

function hostOf(url) {
  return isWebUrl(url) ? new URL(url).hostname : "";
}

function registrableDomain(host) {
  const h = String(host || "").toLowerCase();
  if (!h || h === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":")) return h;
  const parts = h.split(".").filter(Boolean);
  if (parts.length <= 2) return h;
  const last2 = parts.slice(-2).join(".");
  if (["co.uk", "com.au", "co.jp", "com.br", "co.nz"].includes(last2) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return last2;
}

function sameVisitHost(a, b) {
  const ha = hostOf(a);
  const hb = hostOf(b);
  if (!ha || !hb) return false;
  if (ha === hb) return true;
  return registrableDomain(ha) === registrableDomain(hb);
}

function appVisitLanded(tabUrl, wanted) {
  if (!isWebUrl(tabUrl)) return false;
  if (sameAddress(tabUrl, wanted)) return true;
  if (globalThis.cartavelinaAuth && cartavelinaAuth.urlIsLoginAddress(tabUrl)) return true;
  if (sameVisitHost(tabUrl, wanted)) return true;
  if (hostOf(tabUrl) && hostOf(wanted) && hostOf(tabUrl) !== hostOf(wanted)) return true;
  return false;
}

function entryTextChars(entry) {
  let n = 0;
  const walk = (blocks) => {
    for (const b of blocks || []) {
      if (b.items) walk(b.items);
      else if (b.s) n += b.s.map((s) => s.t).join("").trim().length;
      else if (b.t) n += String(b.t).trim().length;
      else if (b.c) n += b.c.join(" ").trim().length;
      else if (b.x) n += String((b.t || "") + " " + b.x).trim().length;
    }
  };
  walk(entry && entry.blocks);
  return n;
}

function withTimeout(promise, ms) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function byteLen(str) {
  return new TextEncoder().encode(str).length;
}

function randomToken() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function isTabId(id) {
  return Number.isInteger(id) && id > 0;
}

function enqueueWork(fn, high) {
  return new Promise((resolve, reject) => {
    const job = { fn, resolve, reject, high: Boolean(high) };
    if (high) {
      let i = 0;
      while (i < workJobs.length && workJobs[i].high) i += 1;
      workJobs.splice(i, 0, job);
    } else {
      workJobs.push(job);
    }
    pumpWork();
  });
}

async function pumpWork() {
  if (workPumping) return;
  workPumping = true;
  try {
    while (workJobs.length) {
      const job = workJobs.shift();
      try {
        job.resolve(await job.fn());
      } catch (err) {
        job.reject(err);
      }
    }
  } finally {
    workPumping = false;
    if (workJobs.length) pumpWork();
  }
}

function runQueued(fn) {
  return enqueueWork(fn, true);
}

function isOwnSender(sender) {
  return Boolean(sender && sender.id === api.runtime.id && typeof sender.url === "string" && sender.url.startsWith(EXT_ORIGIN));
}

function isPopupSender(sender) {
  return isOwnSender(sender) && isPopupUrl(sender.url);
}

function isLightSender(sender) {
  if (!isOwnSender(sender) || !sender.tab || !isTabId(sender.tab.id)) return false;
  const url = sender.url || sender.tab.url || "";
  return isLightUrl(url);
}

function parseLightUrl(url) {
  const empty = { token: "", original: "" };
  if (!isLightUrl(url)) return empty;
  try {
    const hash = new URL(url).hash.slice(1);
    const m = /^([0-9a-f]{32})&u=(.+)$/.exec(hash);
    if (!m) return empty;
    let original = "";
    try {
      original = decodeURIComponent(m[2]);
    } catch {
      return empty;
    }
    if (!isWebUrl(original) && isWebUrl(m[2])) original = m[2];
    if (!isWebUrl(original)) return empty;
    return { token: m[1], original };
  } catch {
    return empty;
  }
}

function tokenFromLightUrl(url) {
  return parseLightUrl(url).token;
}

function lightUrlFor(token, original) {
  return LIGHT_PREFIX + "#" + token + "&u=" + encodeURIComponent(original);
}

async function collectTabs() {
  const tabs = await api.tabs.query({});
  return tabs
    .filter((t) => typeof t.id === "number")
    .map((t) => ({
      id: t.id,
      active: Boolean(t.active),
      pinned: Boolean(t.pinned),
      audible: Boolean(t.audible),
      discarded: Boolean(t.discarded),
      host: hostOf(t.url),
      last_accessed_ms: Math.floor(t.lastAccessed ?? Date.now()),
    }));
}

// ---------- native host connection ----------

function hostMissingOrForbidden(err) {
  return /not found|not registered|forbidden|no such native|not installed/i.test(String(err || ""));
}

function scheduleReconnect(err) {
  const minutes = hostMissingOrForbidden(err) ? 60 : 1;
  api.alarms.create(RECONNECT_ALARM, { periodInMinutes: minutes });
}

function sendToHost(message) {
  if (!port) return false;
  try {
    port.postMessage(message);
    return true;
  } catch (err) {
    lastError = err?.message || "Invio al programma locale non riuscito";
    return false;
  }
}

function connect() {
  if (port) return; // never open a second port
  if (!api.runtime.connectNative) return; // versione dello store: nessun programma locale
  let p;
  try {
    p = api.runtime.connectNative(HOST_NAME);
  } catch (err) {
    lastError = err?.message || String(err);
    scheduleReconnect(lastError);
    return;
  }
  port = p;
  lastError = null;

  p.onMessage.addListener((msg) => {
    if (port === p) onHostMessage(msg);
  });

  p.onDisconnect.addListener(() => {
    if (port !== p) return;
    // Chrome reports the reason in runtime.lastError, Firefox in port.error.
    lastError = api.runtime.lastError?.message || p.error?.message || "Connessione chiusa";
    port = null;
    scheduleReconnect(lastError);
    const waiters = statusWaiters;
    statusWaiters = [];
    waiters.forEach((resolve) => resolve(null));
  });
}

function onHostMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  switch (msg.type) {
    case "request_snapshot":
      sendSnapshot();
      break;
    case "discard":
      queueDiscard(Array.isArray(msg.tab_ids) ? msg.tab_ids.filter(isTabId) : []);
      break;
    case "status": {
      const waiters = statusWaiters;
      statusWaiters = [];
      waiters.forEach((resolve) => resolve(msg));
      break;
    }
    default:
      break;
  }
}

async function sendSnapshot() {
  try {
    const tabs = await collectTabs();
    sendToHost({ type: "snapshot", tabs });
  } catch (err) {
    lastError = err?.message || "Lettura delle schede non riuscita";
  }
}

// ---------- form check (injected only on user action or before discarding) ----------

// Runs in every frame of the tab. Must be self-contained: it is serialized by executeScript.
// Returns true when the frame holds data the user may have typed.
function formHasEdits(forLighten) {
  const SKIP_INPUT_TYPES = new Set(["hidden", "submit", "button", "reset", "image"]);
  const ua = navigator.userActivation;
  // Per l'alleggerimento, caselle/radio/select contano solo se l'utente ha interagito
  // con questo frame. Se l'API manca, restano un segnale di modifica.
  const countChoice = !forLighten || !ua || ua.hasBeenActive !== false;

  for (const el of document.querySelectorAll("input, textarea")) {
    const type = el.tagName === "INPUT" ? el.type : "textarea";
    if (SKIP_INPUT_TYPES.has(type)) continue;
    if (type === "checkbox" || type === "radio") {
      if (countChoice && el.checked !== el.defaultChecked) return true;
    } else if (el.value !== el.defaultValue) {
      return true;
    }
  }

  for (const sel of document.querySelectorAll("select")) {
    if (!countChoice) continue;
    const options = Array.from(sel.options);
    if (options.some((o) => o.defaultSelected)) {
      if (options.some((o) => o.selected !== o.defaultSelected)) return true;
    } else if (sel.selectedIndex > 0) {
      return true;
    }
  }

  // Edits cannot be detected in contenteditable, so a non-empty editable root counts as edited.
  const roots = Array.from(document.querySelectorAll("[contenteditable]")).filter(
    (el) => el.isContentEditable && !(el.parentElement && el.parentElement.isContentEditable)
  );
  for (const root of roots) {
    // Writing block: testo del modello, non una modifica dell'utente.
    if (root.closest('[data-testid="chatgpt-writing-block"], [data-oai-writing-block-surface]')) continue;
    if (root.textContent.trim() !== "") return true;
  }
  // Sospensione nativa: anche un contenteditable vuoto con il focus conta.
  // Alleggerimento: un prompt vuoto con autofocus non è una modifica.
  if (!forLighten && document.activeElement && document.activeElement.isContentEditable) return true;

  return false;
}

// "edited": some frame has typed data. "error": the check failed or timed out. "clean": nothing found.
async function checkForms(tabId, forLighten) {
  try {
    const injection = api.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: formHasEdits,
      args: [Boolean(forLighten)],
    });
    const results = await withTimeout(injection, EDIT_CHECK_TIMEOUT_MS);
    if (!Array.isArray(results) || results.length === 0) return "error";
    if (results.some((r) => r && r.result === true)) return "edited";
    if (results.some((r) => !r || r.result !== false)) return "error";
    return "clean";
  } catch {
    return "error";
  }
}

// Ispezione per l'alleggerimento: campi e bozze da conservare.
// Deve restare autonoma: executeScript la serializza.
function inspectLightenFrame() {
  const SKIP_INPUT_TYPES = new Set(["hidden", "submit", "button", "reset", "image", "password", "file"]);

  function autocompleteSensitive(el) {
    const ac = String(el.getAttribute("autocomplete") || "")
      .toLowerCase()
      .trim();
    if (!ac) return false;
    return ac.split(/\s+/).some((tok) => tok === "one-time-code" || tok.indexOf("cc-") === 0);
  }

  function cssEscape(id) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(id);
    return String(id).replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  }

  function cssPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      if (node.id) {
        parts.unshift("#" + cssEscape(node.id));
        break;
      }
      let sel = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
        if (same.length > 1) sel += ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
      }
      parts.unshift(sel);
      node = parent;
    }
    return parts.join(">");
  }

  function fieldType(el) {
    const tag = el.tagName;
    if (tag === "INPUT") return String(el.type || "text");
    if (tag === "TEXTAREA") return "textarea";
    if (tag === "SELECT") return "select";
    return "rich";
  }

  function namedGroup(el) {
    const name = el.getAttribute("name");
    const tag = el.tagName;
    const type = fieldType(el);
    const scope = el.form || document;
    const group = [];
    for (const node of scope.querySelectorAll("input, textarea, select")) {
      if (node.getAttribute("name") === name && node.tagName === tag && fieldType(node) === type) group.push(node);
    }
    return group;
  }

  function fieldLocator(el) {
    const tag = String(el.tagName || "");
    const type = fieldType(el);
    if (el.id) return { by: "id", id: String(el.id), tag, type };
    const name = el.getAttribute("name");
    if (name) {
      const form = el.form;
      const formIndex = form ? Array.prototype.indexOf.call(document.forms, form) : -1;
      const group = namedGroup(el);
      const loc = {
        by: "name",
        name: String(name),
        formIndex,
        tag,
        type,
        index: group.indexOf(el),
        count: group.length,
      };
      if (type === "radio" || type === "checkbox") loc.value = el.getAttribute("value");
      return loc;
    }
    return { by: "css", css: cssPath(el), tag, type };
  }

  function selectChanged(sel) {
    const options = Array.from(sel.options);
    if (options.some((o) => o.defaultSelected)) {
      return options.some((o) => o.selected !== o.defaultSelected);
    }
    return sel.selectedIndex > 0;
  }

  const out = { frameUrl: "", fields: [] };
  try {
    out.frameUrl = String(location.href || "");
  } catch {
    out.frameUrl = "";
  }

  const fields = [];
  // Bozze dei contenteditable: prima degli altri campi. I writing block si saltano sempre.
  const ua = navigator.userActivation;
  if ((ua && ua.hasBeenActive) || globalThis.cartavelinaDraft === true) {
    const roots = Array.from(document.querySelectorAll("[contenteditable]")).filter(
      (el) => el.isContentEditable && !(el.parentElement && el.parentElement.isContentEditable)
    );
    for (const root of roots) {
      if (fields.length >= 200) break;
      if (root.closest('[data-testid="chatgpt-writing-block"], [data-oai-writing-block-surface]')) continue;
      if ((root.textContent || "").trim() === "") continue;
      const loc = root.id
        ? { by: "id", id: String(root.id), tag: String(root.tagName || ""), type: "rich" }
        : { by: "css", css: cssPath(root), tag: String(root.tagName || ""), type: "rich" };
      fields.push({ loc, kind: "rich", value: String(root.innerText || "").replace(/\n+$/, "") });
    }
  }

  for (const el of document.querySelectorAll("input, textarea, select")) {
    if (fields.length >= 200) break;
    const tag = el.tagName;
    const type = tag === "INPUT" ? String(el.type || "text") : tag === "TEXTAREA" ? "textarea" : "select";
    if (SKIP_INPUT_TYPES.has(type)) continue;
    if (autocompleteSensitive(el)) continue;
    if (type === "checkbox" || type === "radio") {
      if (el.checked === el.defaultChecked) continue;
      fields.push({ loc: fieldLocator(el), kind: type, checked: Boolean(el.checked) });
      continue;
    }
    if (type === "select") {
      if (!selectChanged(el)) continue;
      const selected = [];
      const values = [];
      for (let i = 0; i < el.options.length; i++) {
        if (el.options[i].selected) {
          selected.push(i);
          values.push(String(el.options[i].value));
        }
      }
      fields.push({
        loc: fieldLocator(el),
        kind: "select",
        selected,
        values,
        value: String(el.value || ""),
        multiple: Boolean(el.multiple),
      });
      continue;
    }
    if (String(el.value) === String(el.defaultValue)) continue;
    fields.push({ loc: fieldLocator(el), kind: type === "textarea" ? "textarea" : "input", value: String(el.value) });
  }
  out.fields = fields;
  return out;
}

function restoreFieldsInFrame(fields) {
  const applied = [];

  function fieldType(el) {
    const tag = el.tagName;
    if (tag === "INPUT") return String(el.type || "text");
    if (tag === "TEXTAREA") return "textarea";
    if (tag === "SELECT") return "select";
    return "rich";
  }

  function kindOk(el, loc) {
    if (!el) return false;
    if (loc.tag && el.tagName !== loc.tag) return false;
    if (loc.type && fieldType(el) !== loc.type) return false;
    return true;
  }

  function namedGroup(loc) {
    const formIndex = typeof loc.formIndex === "number" ? loc.formIndex : -1;
    const form = formIndex >= 0 ? document.forms[formIndex] : null;
    const scope = form || document;
    const group = [];
    for (const node of scope.querySelectorAll("input, textarea, select")) {
      if (node.getAttribute("name") !== loc.name) continue;
      if (loc.tag && node.tagName !== loc.tag) continue;
      if (loc.type && fieldType(node) !== loc.type) continue;
      group.push(node);
    }
    return group;
  }

  function findField(loc) {
    if (!loc || typeof loc !== "object") return null;
    if (loc.by === "id" && loc.id) {
      const el = document.getElementById(loc.id);
      return kindOk(el, loc) ? el : null;
    }
    if (loc.by === "name" && loc.name) {
      const group = namedGroup(loc);
      const type = loc.type || "";
      if (type === "radio" || type === "checkbox") {
        const idx = typeof loc.index === "number" ? loc.index : -1;
        const byPos = idx >= 0 && idx < group.length ? group[idx] : null;
        if (byPos && byPos.getAttribute("value") === loc.value) return byPos;
        if (group.length === 1 && group[0].getAttribute("value") === loc.value) return group[0];
        return null;
      }
      if (typeof loc.count === "number" && group.length !== loc.count) return null;
      const idx = typeof loc.index === "number" ? loc.index : -1;
      if (idx < 0 || idx >= group.length) return null;
      return group[idx];
    }
    if (loc.by === "css" && loc.css) {
      try {
        const nodes = document.querySelectorAll(loc.css);
        if (nodes.length !== 1) return null;
        return kindOk(nodes[0], loc) ? nodes[0] : null;
      } catch {
        return null;
      }
    }
    return null;
  }

  function stillDefault(el, kind) {
    if (kind === "checkbox" || kind === "radio") return el.checked === el.defaultChecked;
    if (kind === "select") {
      const options = Array.from(el.options);
      if (options.some((o) => o.defaultSelected)) {
        return options.every((o) => o.selected === o.defaultSelected);
      }
      return el.selectedIndex <= 0;
    }
    const v = String(el.value || "");
    return v === String(el.defaultValue || "") || v === "";
  }

  function nativeSet(el, prop, value) {
    const proto = Object.getPrototypeOf(el);
    const desc =
      (proto && Object.getOwnPropertyDescriptor(proto, prop)) ||
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, prop) ||
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, prop) ||
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop);
    if (desc && typeof desc.set === "function") desc.set.call(el, value);
    else el[prop] = value;
  }

  function fire(el) {
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function keyOf(field, index) {
    return String(index);
  }

  function richVisible(el) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function richFallback() {
    const roots = Array.from(document.querySelectorAll("[contenteditable]")).filter((el) => {
      if (!el.isContentEditable || (el.parentElement && el.parentElement.isContentEditable)) return false;
      if (!el.closest("form") || !richVisible(el)) return false;
      return (el.textContent || "").trim() === "";
    });
    return roots.length === 1 ? roots[0] : null;
  }

  function putCaret(el) {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  if (!Array.isArray(fields)) return { applied };
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (!field || typeof field !== "object") continue;
    if (field.kind === "rich") {
      let el = findField(field.loc);
      if (!el) el = richFallback();
      if (!el) continue;
      if ((el.textContent || "").trim() !== "") {
        applied.push(keyOf(field, i));
        continue;
      }
      try {
        el.focus();
        putCaret(el);
        document.execCommand("insertText", false, String(field.value == null ? "" : field.value));
        if ((el.textContent || "").trim() !== "") {
          globalThis.cartavelinaDraft = true;
          applied.push(keyOf(field, i));
        }
      } catch {
        // Bozza non scritta: si riprova al giro dopo.
      }
      continue;
    }
    const el = findField(field.loc);
    if (!el) continue;
    if (document.activeElement === el) continue;
    const kind = field.kind || (el.tagName === "SELECT" ? "select" : el.tagName === "TEXTAREA" ? "textarea" : "input");
    if (!stillDefault(el, kind)) {
      applied.push(keyOf(field, i));
      continue;
    }
    try {
      if (kind === "radio") {
        if (!field.checked) {
          applied.push(keyOf(field, i));
          continue;
        }
        nativeSet(el, "checked", true);
      } else if (kind === "checkbox") {
        nativeSet(el, "checked", Boolean(field.checked));
      } else if (kind === "select") {
        const options = Array.from(el.options);
        if (el.multiple) {
          const want = Array.isArray(field.values) ? field.values.map((v) => String(v)) : null;
          if (!want) continue;
          const have = new Set(options.map((o) => String(o.value)));
          if (!want.every((v) => have.has(v))) continue;
          for (const opt of options) opt.selected = want.indexOf(String(opt.value)) >= 0;
        } else {
          const v = String(field.value == null ? "" : field.value);
          if (!options.some((o) => String(o.value) === v)) continue;
          nativeSet(el, "value", v);
        }
      } else {
        nativeSet(el, "value", String(field.value == null ? "" : field.value));
      }
      fire(el);
      applied.push(keyOf(field, i));
    } catch {
      // Campo non scrivibile: si riprova al giro dopo se ancora assente.
    }
  }
  return { applied };
}

function frameResultsOk(results) {
  return (
    Array.isArray(results) &&
    results.length > 0 &&
    results.every((r) => r && r.result && typeof r.result === "object" && Array.isArray(r.result.fields))
  );
}

function mergeInspectResults(results) {
  const urlCount = new Map();
  const fields = [];
  for (const r of results) {
    const rec = r.result;
    const url = typeof rec.frameUrl === "string" ? rec.frameUrl : "";
    const order = urlCount.get(url) || 0;
    urlCount.set(url, order + 1);
    for (const field of rec.fields || []) {
      if (fields.length >= MAX_FIELDS) break;
      if (!field || typeof field !== "object") continue;
      fields.push({ ...field, frameUrl: url, frameOrder: order });
    }
  }
  let kept = fields;
  while (kept.length && byteLen(JSON.stringify(kept)) > MAX_FIELDS_BYTES) kept = kept.slice(0, -1);
  return { status: "clean", fields: kept };
}

async function runInspect(tabId, allFrames, timeoutMs) {
  const target = allFrames ? { tabId, allFrames: true } : { tabId };
  const results = await withTimeout(
    api.scripting.executeScript({ target, func: inspectLightenFrame }),
    timeoutMs
  );
  return results;
}

// Controllo su tutti i frame; se fallisce, solo il frame principale (3 s).
async function inspectTabForLighten(tabId) {
  try {
    const results = await runInspect(tabId, true, EDIT_CHECK_TIMEOUT_MS);
    if (frameResultsOk(results)) return mergeInspectResults(results);
  } catch {
    // Un iframe che non risponde fa scadere il controllo su tutti i frame.
  }
  try {
    const results = await runInspect(tabId, false, MAIN_FRAME_CHECK_TIMEOUT_MS);
    if (frameResultsOk(results)) return mergeInspectResults(results);
  } catch {
    // Anche il frame principale non ha risposto.
  }
  return { status: "error", fields: [] };
}

async function tabAnswers(tabId) {
  try {
    const results = await withTimeout(
      api.scripting.executeScript({
        target: { tabId },
        func: () => ({ title: document.title || "", href: location.href || "" }),
      }),
      2000
    );
    return results?.[0]?.result || null;
  } catch {
    return null;
  }
}

async function restoreFieldsOnce(tabId, entry) {
  const fields = entry && Array.isArray(entry.fields) ? entry.fields : [];
  if (!fields.length) return;
  await waitTabComplete(tabId, RESTORE_LOAD_MS);
  const pending = fields.map((field, index) => ({ ...field, _i: index }));
  const waitMs = fields.some((f) => f && f.kind === "rich") ? 15000 : RESTORE_FIELDS_MS;
  const deadline = Date.now() + waitMs;
  while (pending.length && Date.now() < deadline) {
    try {
      const hrefs = await api.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: () => location.href,
      });
      const urlCount = new Map();
      const byFrame = new Map();
      for (const rec of hrefs || []) {
        const url = rec && typeof rec.result === "string" ? rec.result : "";
        const order = urlCount.get(url) || 0;
        urlCount.set(url, order + 1);
        byFrame.set(rec.frameId, { url, order });
      }
      const still = [];
      const groups = new Map();
      for (const field of pending) {
        const url = field.frameUrl || "";
        const order = typeof field.frameOrder === "number" ? field.frameOrder : 0;
        let frameId = null;
        for (const [id, info] of byFrame) {
          if (info.url === url && info.order === order) {
            frameId = id;
            break;
          }
        }
        if (frameId == null) {
          still.push(field);
          continue;
        }
        if (!groups.has(frameId)) groups.set(frameId, []);
        groups.get(frameId).push(field);
      }
      for (const [frameId, group] of groups) {
        const payload = group.map((f) => {
          const copy = { ...f };
          delete copy.frameUrl;
          delete copy.frameOrder;
          delete copy._i;
          return copy;
        });
        let applied = [];
        try {
          const done = await api.scripting.executeScript({
            target: { tabId, frameIds: [frameId] },
            func: restoreFieldsInFrame,
            args: [payload],
          });
          applied = (done && done[0] && done[0].result && done[0].result.applied) || [];
        } catch {
          applied = [];
        }
        const appliedSet = new Set(applied.map((x) => String(x)));
        group.forEach((field, idx) => {
          if (!appliedSet.has(String(idx))) still.push(field);
        });
      }
      pending.length = 0;
      pending.push(...still);
    } catch {
      // Frame non ancora pronti: si riprova fino a 5 s.
    }
    if (pending.length) await sleep(200);
  }
}

// ---------- weight estimate (read-only numbers) ----------

async function estimateTab(tabId) {
  try {
    const results = await withTimeout(
      api.scripting.executeScript({ target: { tabId }, files: ["estimate.js"] }),
      ESTIMATE_TIMEOUT_MS
    );
    const r = results?.[0]?.result;
    if (!r) return null;
    return { heapKb: r.heapKb, weightKb: Math.min(WEIGHT_MAX_KB, WEIGHT_BASE_KB + WEIGHT_HEAP * r.heapKb + WEIGHT_NODE_KB * r.dom) };
  } catch {
    return null;
  }
}

// ---------- discarding (native host, automatic suspension) ----------

async function isDiscardable(tabId) {
  const tab = await api.tabs.get(tabId);
  return (
    !tab.active &&
    !tab.pinned &&
    !tab.audible &&
    !tab.discarded &&
    isWebUrl(tab.url) &&
    !isLightUrl(tab.url) // le copie leggere non vengono mai scartate
  );
}

async function discardOne(tabId) {
  if (!(await isDiscardable(tabId))) return false;
  if ((await checkForms(tabId)) !== "clean") return false;
  // The tab may have changed while the form check ran.
  if (!(await isDiscardable(tabId))) return false;

  let result;
  try {
    result = await api.tabs.discard(tabId);
  } catch {
    return false;
  }
  // Read lastError so Chrome does not log it as unchecked.
  void api.runtime.lastError;
  // Firefox resolves with undefined on success. Chrome resolves with undefined on failure.
  return isFirefox ? true : result !== undefined;
}

async function runDiscard(tabIds) {
  const ok = [];
  const failed = [];
  for (const id of tabIds) {
    let done = false;
    try {
      done = await discardOne(id);
    } catch (err) {
      console.warn("Cartavelina: scheda", id, "non scartata:", err?.message ?? err);
    }
    (done ? ok : failed).push(id);
  }
  sendToHost({ type: "discard_result", ok, failed });
}

// One discard at a time: a message arriving during a run waits in the queue.
function queueDiscard(tabIds) {
  discardQueue = discardQueue
    .then(() => runDiscard(tabIds))
    .catch((err) => console.error("Cartavelina: discard fallito:", err));
}

// ---------- session storage: copies live here only, never on disk ----------

const pageKey = (token) => "page:" + token;
const mapKey = (tabId) => "map:" + tabId;
const pendingKey = (lightId) => "pending:" + lightId;

async function saveEntry(key, entry) {
  const quota = api.storage.session.QUOTA_BYTES ?? SESSION_QUOTA_FALLBACK;
  const size = byteLen(JSON.stringify(entry));
  if (typeof api.storage.session.getBytesInUse === "function") {
    const used = await api.storage.session.getBytesInUse(null);
    if (used + size > quota) throw new Error(SESSION_FULL_MSG);
  }
  try {
    await api.storage.session.set({ [key]: entry });
  } catch (err) {
    if (/quota/i.test(String(err?.message ?? err))) throw new Error(SESSION_FULL_MSG);
    throw err;
  }
}

async function tokenOfLightTab(tabId) {
  const got = await api.storage.session.get(mapKey(tabId));
  if (got[mapKey(tabId)]) return got[mapKey(tabId)];
  const tab = await api.tabs.get(tabId).catch(() => null);
  const token = tab ? tokenFromLightUrl(tab.url) : "";
  if (!token) return null;
  try {
    await api.storage.session.set({ [mapKey(tabId)]: token });
  } catch {
    // Senza mappa la lettura usa comunque il token nell'indirizzo.
  }
  return token;
}

async function entryOfLightTab(tabId) {
  const token = await tokenOfLightTab(tabId);
  if (!token) return null;
  const got = await api.storage.session.get(pageKey(token));
  return got[pageKey(token)] || null;
}

async function getPending(lightId) {
  const got = await api.storage.session.get(pendingKey(lightId));
  return got[pendingKey(lightId)] || null;
}

async function setPending(lightId, rec) {
  await api.storage.session.set({ [pendingKey(lightId)]: rec });
}

async function clearPending(lightId) {
  await api.storage.session.remove(pendingKey(lightId));
}

async function cleanupLightTab(tabId) {
  readyByTab.delete(tabId);
  readyWaiters.delete(tabId);
  const token = await tokenOfLightTab(tabId);
  const pending = await getPending(tabId);
  const keys = [mapKey(tabId), pendingKey(tabId)];
  if (token) keys.push(pageKey(token));
  else if (pending && pending.token) keys.push(pageKey(pending.token));
  await api.storage.session.remove(keys);
}

async function getStats() {
  const got = await api.storage.session.get("stats");
  return got.stats || { freedKb: 0, measuredKb: 0, measuredCount: 0 };
}

async function addStats(delta) {
  const s = await getStats();
  const next = {
    freedKb: Math.max(0, s.freedKb + (delta.freedKb || 0)),
    measuredKb: Math.max(0, s.measuredKb + (delta.measuredKb || 0)),
    measuredCount: s.measuredCount + (delta.measuredCount || 0),
  };
  try {
    await api.storage.session.set({ stats: next });
  } catch {
    // Quota piena: le statistiche possono restare indietro.
  }
  return next;
}

// ---------- lightening ----------

function distillInertHtml(html, url) {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  return globalThis.distillDocument(parsed, url);
}

// Pagina viva, poi HTML della risposta: se il testo non è nel HTML è un'app.
// knownApp: già si sa che l'HTML da solo non basta, inutile riscaricarlo per confrontarlo.
async function distillTab(tabId, knownApp) {
  const results = await withTimeout(
    api.scripting.executeScript({ target: { tabId }, files: ["distill.js"] }),
    DISTILL_TIMEOUT_MS
  );
  const live = results?.[0]?.result ?? null;
  if (!live) return null;
  if (knownApp) return { ...live, app: true };
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !isWebUrl(tab.url)) return live;
  try {
    const res = await fetch(tab.url, {
      method: "GET",
      credentials: "include",
      redirect: "follow",
      cache: "no-cache",
      signal: AbortSignal.timeout(DISTILL_TIMEOUT_MS),
    });
    if (!res.ok) return live;
    const html = (await res.text()).slice(0, DOCUMENT_CAP_BYTES);
    const inertResults = await withTimeout(
      api.scripting.executeScript({
        target: { tabId },
        func: distillInertHtml,
        args: [html, tab.url],
      }),
      DISTILL_TIMEOUT_MS
    );
    const inert = inertResults?.[0]?.result ?? null;
    if (!inert) return live;
    const liveChars = live.chars || 0;
    const inertChars = inert.chars || 0;
    if (inert.app || inertChars < MIN_TEXT_CHARS || (liveChars >= MIN_TEXT_CHARS && inertChars < liveChars * 0.75)) {
      return { ...live, app: true };
    }
    return live;
  } catch {
    return live;
  }
}

// Keeps the copy under the cap by cutting whole blocks; adds a note when cut.
function capBlocks(blocks, baseBytes) {
  const sizes = blocks.map((b) => byteLen(JSON.stringify(b)) + 1);
  let total = baseBytes;
  let keep = blocks.length;
  for (let i = 0; i < blocks.length; i++) {
    total += sizes[i];
    if (total > DOCUMENT_CAP_BYTES) {
      keep = i;
      break;
    }
  }
  if (keep === blocks.length) return { blocks, truncated: false };
  const cut = blocks.slice(0, keep);
  cut.push({ k: "note", t: "Copia tagliata a 2 MB: il resto della pagina non è incluso." });
  return { blocks: cut, truncated: true };
}

function waitReady(tabId, ms) {
  return new Promise((resolve) => {
    if (readyByTab.has(tabId)) {
      resolve(readyByTab.get(tabId));
      return;
    }
    const timer = setTimeout(() => {
      readyWaiters.delete(tabId);
      resolve(null);
    }, ms);
    readyWaiters.set(tabId, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
  });
}

function onLightReady(tabId, msg) {
  readyByTab.set(tabId, msg);
  const waiter = readyWaiters.get(tabId);
  if (waiter) {
    readyWaiters.delete(tabId);
    waiter(msg);
  }
}

async function markPendingReady(lightId, msg) {
  const pending = await getPending(lightId);
  if (!pending) return;
  pending.ready = true;
  if (msg && typeof msg.weightKb === "number" && Number.isFinite(msg.weightKb)) {
    pending.weightKb = msg.weightKb;
  }
  await setPending(lightId, pending);
}

async function lightPageLooksReady(lightId) {
  try {
    const results = await withTimeout(
      api.scripting.executeScript({
        target: { tabId: lightId },
        func: () => {
          const bar = document.getElementById("bar");
          const notice = document.getElementById("notice");
          const content = document.getElementById("content");
          return Boolean(
            bar &&
              notice &&
              content &&
              !bar.hidden &&
              typeof notice.textContent === "string" &&
              (notice.textContent.includes("sola lettura") || notice.textContent.includes("Pagina leggera") || notice.textContent.includes("sito originale") || notice.textContent.includes("Apri il sito vero") || notice.textContent.includes("torna viva quando la apri"))
          );
        },
      }),
      2000
    );
    return results?.[0]?.result === true;
  } catch {
    return false;
  }
}

async function removeTabQuietly(tabId) {
  try {
    await api.tabs.remove(tabId);
  } catch {
    // Already gone: nothing to do.
  }
}

async function removeTabIfWindowStays(tab) {
  const tabs = await api.tabs.query({ windowId: tab.windowId }).catch(() => []);
  if (!tabs.some((t) => t.id === tab.id)) return true;
  if (tabs.length <= 1) return false;
  await removeTabQuietly(tab.id);
  return true;
}

async function tabExists(tabId) {
  try {
    await api.tabs.get(tabId);
    return true;
  } catch {
    return false;
  }
}

// Places a tab in the same group as the original, when it has one.
async function joinGroupOf(tab, newTabId) {
  if (typeof tab.groupId !== "number" || tab.groupId < 0 || !api.tabs.group) return;
  try {
    await api.tabs.group({ tabIds: [newTabId], groupId: tab.groupId });
  } catch {
    // Group gone or not supported: the tab simply stays ungrouped.
  }
}

async function abortLight(lightId, token) {
  if (lightId) await removeTabQuietly(lightId);
  const keys = [];
  if (token) keys.push(pageKey(token));
  if (lightId) keys.push(mapKey(lightId), pendingKey(lightId));
  if (keys.length) await api.storage.session.remove(keys);
}

async function finishLighten(originalId, lightId, entry, ready, opts) {
  const auto = Boolean(opts && opts.auto);
  const key = pageKey(entry.token);
  const lightKb = LIGHT_COST_KB;
  const beforeKb = typeof entry.beforeKb === "number" ? entry.beforeKb : null;
  const freedKb = beforeKb != null ? Math.max(0, beforeKb - lightKb) : 0;
  const stored = { ...entry };
  delete stored.token;
  try {
    await api.storage.session.set({ [key]: { ...stored, lightKb, freedKb } });
  } catch {
    // Quota piena: resta la voce già salvata, anche senza testo.
  }
  if (!(await tabExists(lightId))) {
    return { ok: false, reason: "La copia leggera non esiste più." };
  }
  if (originalId) {
    if (auto) {
      const orig = await api.tabs.get(originalId).catch(() => null);
      if (orig && orig.active) {
        await abortLight(lightId, entry.token);
        return { ok: false, reason: "skip", silent: true };
      }
    }
    if (!(await tabExists(lightId))) {
      return { ok: false, reason: "La copia leggera non esiste più." };
    }
    await clearRealHold(originalId);
    await removeTabQuietly(originalId);
    if (await tabExists(originalId)) {
      await sleep(REMOVE_CHECK_MS);
      if (await tabExists(originalId)) {
        await abortLight(lightId, entry.token);
        if (auto) await rememberRefusal(originalId, (await api.tabs.get(originalId).catch(() => ({}))).url || entry.url, "La copia non si è aperta in tempo");
        return { ok: false, reason: "La scheda originale è rimasta aperta.", silent: auto };
      }
    }
    if (!(await tabExists(lightId))) {
      if (isWebUrl(entry.url)) {
        try {
          await createRestoredTab({ url: entry.url, active: false });
        } catch {
          // Senza originale e senza copia la scheda non si può ricostruire qui.
        }
      }
      return { ok: false, reason: "La copia leggera non esiste più." };
    }
  }
  await clearPending(lightId);
  await syncOpenLightTabs();
  return { ok: true, id: lightId, freedKb, beforeKb };
}

async function lightenOne(tabId, opts) {
  const auto = Boolean(opts && opts.auto);
  if (await isMasterOff()) return { ok: false, reason: "Cartavelina è spenta.", silent: auto };
  if (!isTabId(tabId)) return { ok: false, reason: "Scheda non valida." };
  if (await isWorkerTabId(tabId)) return { ok: false, reason: "skip", silent: true };
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab) return { ok: false, reason: "La scheda non esiste più." };
  if (isLightUrl(tab.url)) return { ok: false, reason: "È già una copia leggera." };
  if (!isWebUrl(tab.url)) return { ok: false, reason: "Non è una pagina web." };
  if (!siteAllowed(await getSettings(), tab.url)) return { ok: false, reason: "In prova c'è solo la posta: questo sito resta normale.", silent: auto };
  if (tab.discarded) return { ok: false, reason: "Scheda sospesa dal browser: riaprila prima." };
  if (tab.audible) return { ok: false, reason: "La scheda riproduce audio." };
  if (await stillNeedsLogin(tab.id)) {
    await markLoginHold(tab.id, tab.url);
    return { ok: false, reason: "da rifare l'accesso" };
  }
  const stillFront = opts && opts.stillFront;
  if (auto && ((tab.active && !stillFront) || tab.status === "loading")) {
    return { ok: false, reason: "skip", silent: true };
  }

  let fields = [];
  const inspected = await inspectTabForLighten(tabId);
  if (inspected.status === "error") {
    return { ok: false, reason: FORM_CHECK_FAIL, formError: true };
  }
  fields = Array.isArray(inspected.fields) ? inspected.fields : [];

  const scroll = await captureScroll(tabId);
  const before = await estimateTab(tabId);
  const beforeKb = before ? before.weightKb : null;
  await rememberMailSession(tabId, tab.url).catch(() => {});

  let extraction;
  try {
    extraction = await distillTab(tabId);
  } catch {
    extraction = null;
  }
  let appCopy = false;
  if (!extraction) {
    const still = await api.tabs.get(tabId).catch(() => null);
    if (!still || still.url !== tab.url) return { ok: false, reason: "La scheda è cambiata: resta com'è." };
    const ping = await tabAnswers(tabId);
    if (!ping) return { ok: false, reason: "Non riesco a leggere la pagina." };
    extraction = {
      title: ping.title || still.title || "",
      site: hostOf(still.url),
      blocks: [],
      chars: 0,
      app: true,
    };
    appCopy = true;
  } else if (extraction.app || extraction.chars < MIN_TEXT_CHARS) {
    appCopy = true;
  }

  const live = await api.tabs.get(tabId).catch(() => null);
  if (!live || live.url !== tab.url) return { ok: false, reason: "La scheda è cambiata: resta com'è." };
  if (live.audible) return { ok: false, reason: "La scheda riproduce audio." };
  if (auto && live.active && !(stillFront && (await stillFront(live)))) return { ok: false, reason: "skip", silent: true };

  const token = randomToken();
  const key = pageKey(token);
  const base = {
    v: 1,
    url: live.url,
    title: (extraction.title || live.title || "").slice(0, 300),
    site: hostOf(live.url),
    createdAt: Date.now(),
    beforeKb,
    scrollY: scroll.scrollY,
    regionY: scroll.regionY,
    fields,
  };
  if (appCopy || isGmailUrl(live.url)) {
    base.appCopy = true;
    base.refreshMode = isGmailUrl(live.url) ? "mail" : "app";
    base.notRefreshable = false;
    base.refreshWay = isGmailUrl(live.url) ? "posta" : "app";
  } else {
    base.refreshMode = "html";
    base.refreshWay = "testo";
  }
  const baseBytes = byteLen(JSON.stringify({ ...base, blocks: [] }));
  const { blocks, truncated } = capBlocks(extraction.blocks || [], baseBytes);
  let entry = { ...base, blocks, truncated };

  try {
    await saveEntry(key, entry);
  } catch (err) {
    // I campi devono stare in sessione: se non ci stanno, la scheda non si alleggerisce.
    if (fields.length) return { ok: false, reason: err.message };
    if (!auto) return { ok: false, reason: err.message };
    entry = { ...base, blocks: [], truncated: false, textLost: true };
    try {
      await api.storage.session.set({ [key]: entry });
    } catch {
      return { ok: false, reason: err.message };
    }
  }

  let lightTab;
  try {
    lightTab = await api.tabs.create({
      url: lightUrlFor(token, live.url),
      windowId: live.windowId,
      index: live.index,
      active: live.active,
      pinned: live.pinned,
    });
    await protectLightTab(lightTab.id);
  } catch {
    await api.storage.session.remove(key);
    return { ok: false, reason: "Non riesco ad aprire la copia leggera: la scheda resta com'è." };
  }
  const lightId = lightTab.id;
  if (live.active) await setHoldWake(lightId, true);
  const pending = {
    originalId: live.id,
    token,
    windowId: live.windowId,
    index: live.index,
    pinned: Boolean(live.pinned),
    active: Boolean(live.active),
    groupId: live.groupId,
    startedAt: Date.now(),
    ready: false,
    beforeKb,
    auto,
  };

  try {
    await api.storage.session.set({ [mapKey(lightId)]: token });
    await setPending(lightId, pending);
    await joinGroupOf(live, lightId);
    await syncOpenLightTabs();
  } catch (err) {
    await abortLight(lightId, token);
    return { ok: false, reason: /quota/i.test(String(err?.message ?? err)) ? SESSION_FULL_MSG : "Non riesco a preparare la copia: la scheda resta com'è." };
  }

  // Il controllo è fatto dalla copia stessa: la scheda originale si tocca solo dopo.
  const ready = await waitReady(lightId, READY_TIMEOUT_MS);
  readyWaiters.delete(lightId);
  if (!ready || ready.ok === false) {
    await abortLight(lightId, token);
    return { ok: false, reason: "La copia leggera non si è aperta: la scheda resta com'è." };
  }

  return finishLighten(live.id, lightId, { ...entry, token }, ready, { auto });
}

async function recoverOne(lightId, rec) {
  if (!rec || !isTabId(lightId) || typeof rec.token !== "string") {
    await clearPending(lightId);
    return;
  }
  const lightAlive = await tabExists(lightId);
  const originalAlive = rec.originalId ? await tabExists(rec.originalId) : false;

  if (!lightAlive) {
    await api.storage.session.remove([pageKey(rec.token), mapKey(lightId), pendingKey(lightId)]);
    return;
  }

  const lightTab = await api.tabs.get(lightId).catch(() => null);
  if (!lightTab || !isLightUrl(lightTab.url)) {
    await abortLight(lightId, rec.token);
    return;
  }

  if (!originalAlive) {
    await clearPending(lightId);
    return;
  }

  let readyMsg = rec.ready ? { weightKb: rec.weightKb } : readyByTab.get(lightId) || null;
  if (!readyMsg && (await lightPageLooksReady(lightId))) readyMsg = { weightKb: rec.weightKb };
  if (!readyMsg) {
    const remaining = Math.max(500, READY_TIMEOUT_MS - (Date.now() - (rec.startedAt || 0)));
    readyMsg = await waitReady(lightId, remaining);
  }
  if (!readyMsg && (await lightPageLooksReady(lightId))) readyMsg = { weightKb: rec.weightKb };

  if (!readyMsg) {
    await abortLight(lightId, rec.token);
    return;
  }

  const got = await api.storage.session.get(pageKey(rec.token));
  const entry = got[pageKey(rec.token)];
  if (!entry) {
    await abortLight(lightId, rec.token);
    return;
  }
  await finishLighten(rec.originalId, lightId, { ...entry, token: rec.token }, readyMsg, { auto: Boolean(rec.auto) });
}

async function recoverPendings() {
  const all = await api.storage.session.get(null);
  const ids = Object.keys(all)
    .filter((k) => k.startsWith("pending:"))
    .map((k) => Number(k.slice("pending:".length)))
    .filter(isTabId);
  for (const lightId of ids) {
    try {
      await recoverOne(lightId, all[pendingKey(lightId)]);
    } catch (err) {
      console.warn("Cartavelina: recupero alleggerimento non riuscito:", err?.message ?? err);
    }
  }
}

// Lightens several tabs in turn; measures real freed memory when the host is connected.
async function lightenTabs(tabIds) {
  const measuring = port !== null;
  const before = measuring ? (await getStatus()).status : null;
  const results = [];
  for (const id of tabIds) {
    let r;
    try {
      r = await lightenOne(id);
    } catch (err) {
      r = { ok: false, reason: err?.message || "Errore imprevisto." };
    }
    results.push({ id, ...r });
    await sleep(200);
  }

  let measuredKb = null;
  const freedKb = results.reduce((sum, r) => sum + (r.ok ? r.freedKb || 0 : 0), 0);
  if (before && results.some((r) => r.ok)) {
    await sleep(MEASURE_DELAY_MS);
    const after = (await getStatus()).status;
    if (after) measuredKb = Math.max(0, before.browser_pss_kb - after.browser_pss_kb);
  }
  const stats = await addStats({
    freedKb,
    measuredKb: measuredKb ?? 0,
    measuredCount: measuredKb != null ? 1 : 0,
  });
  return { results, freedKb, measuredKb, stats, connected: measuring };
}

const realKey = (tabId) => "real:" + tabId;
let realHoldMs = 5 * 60 * 1000;

async function clearRealHold(tabId) {
  if (!isTabId(tabId)) return;
  await api.storage.session.remove(realKey(tabId)).catch(() => {});
}

async function injectIdle(tabId) {
  try {
    await api.scripting.executeScript({ target: { tabId, allFrames: true }, func: idleInFrame });
  } catch {
    try {
      await api.scripting.executeScript({ target: { tabId }, func: idleInFrame });
    } catch {
      // Best effort: il conto dell'inattività può partire al giro dopo.
    }
  }
}

async function afterRestoreLoad(tabId) {
  await waitTabComplete(tabId, RESTORE_LOAD_MS);
  await injectIdle(tabId);
}

// false se non c'è la chiave o il tempo è zero. I 5 minuti si allungano finché l'utente interagisce.
async function realHeld(tab, now) {
  if (!tab || !isTabId(tab.id) || !realHoldMs) return false;
  const at = (await api.storage.session.get(realKey(tab.id)))[realKey(tab.id)];
  if (typeof at !== "number") return false;
  if (now - at < realHoldMs) return true;
  if ((now - Date.now()) + (await frontIdleMs(tab)) < realHoldMs) return true;
  await clearRealHold(tab.id);
  return false;
}

// wanted: un'altra pagina dello stesso sito, scelta dal menu della copia.
// holdReal: vero solo per "restore" e "restore_self".
async function restoreLight(lightTabId, wanted, holdReal) {
  if (!isTabId(lightTabId)) return { ok: false, reason: "Scheda non valida." };
  const tab = await api.tabs.get(lightTabId).catch(() => null);
  if (!tab) return { ok: false, reason: "La copia leggera non esiste più." };
  if (!isLightUrl(tab.url)) return { ok: false, reason: "Questa scheda non è una copia leggera." };

  const entry = await entryOfLightTab(lightTabId);
  const fromHash = parseLightUrl(tab.url).original;
  const url = entry && isWebUrl(entry.url) ? entry.url : fromHash;
  if (!isWebUrl(url)) {
    return {
      ok: false,
      reason: "Questa copia non è più disponibile: il sito originale non è un indirizzo web valido.",
    };
  }

  const elsewhere = isWebUrl(wanted) && new URL(wanted).origin === new URL(url).origin && wanted !== url;

  let restored;
  try {
    restored = await createRestoredTab({
      url: elsewhere ? wanted : url,
      windowId: tab.windowId,
      index: tab.index,
      active: tab.active,
      pinned: tab.pinned,
    });
  } catch {
    return { ok: false, reason: "Ripristino non riuscito: la copia resta aperta." };
  }
  await joinGroupOf(tab, restored.id);
  await clearAppBlock(url);
  if (holdReal) {
    try {
      await api.storage.session.set({ [realKey(restored.id)]: Date.now() });
    } catch {
      // Quota piena: il sito può tornare leggero prima dei 5 minuti.
    }
  }
  await removeTabQuietly(lightTabId);
  await cleanupLightTab(lightTabId);
  await addStats({ freedKb: -((entry && entry.freedKb) || 0) });
  if (!elsewhere) {
    restoreFieldsOnce(restored.id, entry)
      .then(() => restoreScrollOnce(restored.id, entry))
      .catch(() => {});
  }
  if (holdReal) afterRestoreLoad(restored.id).catch(() => {});
  await syncOpenLightTabs();
  return { ok: true, id: restored.id };
}

// ---------- automatic mode ----------

function clampMinutes(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 1;
  return Math.min(240, Math.max(1, v));
}

async function migrateRefreshDefault() {
  try {
    const raw = await api.storage.local.get(["refreshMinutes", "refreshDefaultMigrated"]);
    if (raw.refreshDefaultMigrated) return;
    const patch = { refreshDefaultMigrated: true };
    if (raw.refreshMinutes === 5 || raw.refreshMinutes == null) patch.refreshMinutes = 1;
    await api.storage.local.set(patch);
  } catch {
    // Senza migrazione il default resta 1 alla lettura.
  }
}

async function getSettings() {
  await migrateRefreshDefault();
  const raw = await api.storage.local.get(["auto", "minutes", "excludedSites", "refreshMinutes", "wakeOnVisit", "onlySites", "trialState", "trialKeep"]);
  return {
    auto: raw.auto !== false,
    minutes: raw.minutes != null ? clampMinutes(raw.minutes) : 1,
    refreshMinutes: raw.refreshMinutes != null ? clampRefreshMinutes(raw.refreshMinutes) : 1,
    wakeOnVisit: raw.wakeOnVisit === true,
    excludedSites: Array.isArray(raw.excludedSites) ? raw.excludedSites.filter((s) => typeof s === "string") : [],
    onlySites: raw.trialState === "vera" ? ["nessuno.invalid", ...(raw.trialKeep || [])] : Array.isArray(raw.onlySites) ? raw.onlySites.filter((s) => typeof s === "string") : ONLY_SITES,
  };
}

// Una volta all'avvio: le app fermate tornano ad aggiornarsi e la chiave sparisce.
async function dropNoAppSites() {
  await loadReaderTestHost();
  try {
    const all = await api.storage.session.get(null);
    const patch = {};
    for (const [key, entry] of Object.entries(all || {})) {
      if (!key.startsWith("page:") || !entry || typeof entry !== "object") continue;
      if (entry.refreshMode !== "none" || entry.appPaused) continue;
      const url = entry.url || "";
      const appish = entry.appCopy || entry.readerCopy || isGmailUrl(url) || isReaderUrl(url) || entry.refreshWay === "ferma" || entry.refreshWay === "app" || entry.refreshWay === "posta";
      if (!appish) continue; // "none" per altri motivi resta com'è
      const next = { ...entry };
      if (isGmailUrl(url)) next.refreshMode = "mail";
      else if (next.readerCopy || isReaderUrl(url)) next.refreshMode = "simple";
      else next.refreshMode = "app";
      next.notRefreshable = false;
      if (next.refreshWay === "ferma") {
        next.refreshWay = next.refreshMode === "mail" ? "posta" : next.refreshMode === "simple" ? "testo" : "app";
      }
      patch[key] = next;
    }
    if (Object.keys(patch).length) await api.storage.session.set(patch);
  } catch {
    // Senza sessione le copie si riaccendono al disegno.
  }
  try {
    await api.storage.local.remove(["noAppSites", "siteWeights"]);
  } catch {
    // Chiave già assente o storage non pronto.
  }
}

function siteAllowed(settings, url) {
  const list = settings.onlySites;
  if (!list.length) return true;
  const host = hostOf(url);
  const path = new URL(url).pathname;
  return list.some((s) => {
    const cut = s.indexOf("/");
    const site = cut < 0 ? s : s.slice(0, cut);
    if (host !== site && !host.endsWith("." + site)) return false;
    if (s.endsWith("$")) return path.replace(/(.)\/$/, "$1") === s.slice(cut, -1);
    return cut < 0 || path === s.slice(cut) || path.startsWith(s.slice(cut) + "/");
  });
}

// Comando per le misure: prova.json accanto all'estensione dice "vera", "leggera" o "spenta" (tutta Cartavelina). Di norma il file non c'è.
async function readTrialFile() {
  try {
    const res = await fetch(api.runtime.getURL("prova.json"), { cache: "no-store" });
    const cmd = await res.json();
    const state = cmd.yahoo;
    // tieni: siti che restano leggeri anche in "vera", per misurarne uno solo.
    const keep = Array.isArray(cmd.tieni) ? cmd.tieni.filter((s) => typeof s === "string" && s) : [];
    return { state: ["vera", "leggera", "spenta"].includes(state) ? state : "", keep };
  } catch {
    return { state: "", keep: [] };
  }
}

// Restituisce true quando il sito in prova va alleggerito subito, senza aspettare i minuti di inattività.
async function syncTrialState() {
  const { state: next, keep } = await readTrialFile();
  const prev = await api.storage.local.get(["trialState", "trialKeep"]);
  if (next === (prev.trialState || "") && (!next || JSON.stringify(keep) === JSON.stringify(prev.trialKeep || []))) return false;
  if (next) await api.storage.local.set({ trialState: next, trialKeep: keep });
  else await api.storage.local.remove(["trialState", "trialKeep"]);
  // Non si aspetta: l'interruttore ha la sua coda. Tolto il file, Cartavelina torna sempre accesa.
  if (next === "spenta") runMasterOff().catch(() => {});
  else if (prev.trialState === "spenta") runMasterOn().catch(() => {});
  return next === "leggera";
}

// Le copie leggere dei siti fuori dalla prova tornano siti veri, una alla volta.
async function restoreSitesOutsideTrial() {
  if (await isMasterOff()) return;
  const settings = await getSettings();
  if (!settings.onlySites.length) return;
  for (const tab of await api.tabs.query({})) {
    if (!isTabId(tab.id) || !isLightUrl(tab.url)) continue;
    const url = parseLightUrl(tab.url).original;
    if (!isWebUrl(url) || siteAllowed(settings, url)) continue;
    await enqueueWork(() => restoreLight(tab.id), false).catch(() => {});
  }
}

function clampRefreshMinutes(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 1;
  return Math.min(240, Math.max(0, v));
}

async function syncAutoAlarm() {
  if (await isMasterOff()) {
    await api.alarms.clear(AUTO_ALARM);
    return;
  }
  const s = await getSettings();
  if (!s.auto) {
    await api.alarms.clear(AUTO_ALARM);
    return;
  }
  // Ricrearlo a ogni risveglio del worker lo rimanderebbe sempre: se c'è già, resta com'è.
  const have = await api.alarms.get(AUTO_ALARM);
  if (!have || have.periodInMinutes !== 1) await api.alarms.create(AUTO_ALARM, { periodInMinutes: 1 });
}

const refuseKey = (tabId) => "refuse:" + tabId;
const changeKey = (tabId) => "changing:" + tabId;
const holdKey = (tabId) => "hold:" + tabId;
const restoringKey = (tabId) => "restoring:" + tabId;
const WORKER_MARK = "workerAlive";
const STARTUP_WAIT_MS = 1500;

// Un rifiuto scade: spesso è un intoppo del momento, non un difetto della pagina.
const REFUSE_MS = 10 * 60 * 1000;
const PROBE_WHY = { changing: "La pagina cambia di continuo", error: "Non riesco a leggere la pagina" };

async function rememberRefusal(tabId, url, reason) {
  if (!isTabId(tabId)) return;
  try {
    await api.storage.session.set({ [refuseKey(tabId)]: { url: url || "", at: Date.now(), reason: reason || "" } });
  } catch {
    // Quota piena: il rifiuto vale solo per questo giro.
  }
}

async function clearRefusal(tabId) {
  await api.storage.session.remove(refuseKey(tabId));
}

async function bumpChanging(tabId) {
  const got = await api.storage.session.get(changeKey(tabId));
  const prev = got[changeKey(tabId)];
  const n = prev && typeof prev.n === "number" ? prev.n + 1 : 1;
  try {
    await api.storage.session.set({ [changeKey(tabId)]: { n } });
  } catch {
    // Quota piena: il conteggio vale solo per questo giro.
  }
  return n;
}

async function clearChanging(tabId) {
  await api.storage.session.remove(changeKey(tabId));
}

async function isRefused(tabId, url) {
  const got = await api.storage.session.get(refuseKey(tabId));
  const rec = got[refuseKey(tabId)];
  if (!rec) return false;
  if (rec.url && url && rec.url !== url) {
    await clearRefusal(tabId);
    return false;
  }
  if (rec.at && Date.now() - rec.at > REFUSE_MS) {
    await clearRefusal(tabId);
    return false;
  }
  return true;
}

// Perché una scheda resta normale: una frase per il pannello, o niente.
async function whyNormal(tab, settings) {
  if (settings.excludedSites.includes(hostOf(tab.url))) return "";
  if (await isLoginHold(tab.id)) return "";
  const got = await api.storage.session.get([refuseKey(tab.id), changeKey(tab.id)]);
  const rec = got[refuseKey(tab.id)];
  if (rec && (!rec.url || rec.url === tab.url)) return (rec.reason || "Non si è lasciata alleggerire").replace(/[.:]?$/, "") + ". Riprovo da sola.";
  return "";
}

async function setHoldWake(tabId, on) {
  if (!isTabId(tabId)) return;
  try {
    if (on) await api.storage.session.set({ [holdKey(tabId)]: true });
    else await api.storage.session.remove(holdKey(tabId));
  } catch {
    // Quota piena: il blocco di riattivazione non è essenziale.
  }
}

async function hasHoldWake(tabId) {
  const got = await api.storage.session.get(holdKey(tabId));
  return got[holdKey(tabId)] === true;
}

function readScrollPos() {
  let regionY = 0;
  let best = null;
  let bestLen = 0;
  for (const el of document.querySelectorAll("div,section,ul,ol,main")) {
    if (el.scrollHeight <= el.clientHeight + 40) continue;
    const oy = getComputedStyle(el).overflowY;
    if (oy !== "auto" && oy !== "scroll") continue;
    const len = (el.textContent || "").length;
    if (len > bestLen) {
      best = el;
      bestLen = len;
    }
  }
  if (best) regionY = best.scrollTop || 0;
  return {
    scrollY: Math.round(window.scrollY || window.pageYOffset || 0),
    regionY: Math.round(regionY),
  };
}

function applyScrollPos(scrollY, regionY) {
  const yNow = window.scrollY || window.pageYOffset || 0;
  if (yNow > 0) return false;
  let best = null;
  let bestLen = 0;
  for (const el of document.querySelectorAll("div,section,ul,ol,main")) {
    if (el.scrollHeight <= el.clientHeight + 40) continue;
    const oy = getComputedStyle(el).overflowY;
    if (oy !== "auto" && oy !== "scroll") continue;
    const len = (el.textContent || "").length;
    if (len > bestLen) {
      best = el;
      bestLen = len;
    }
  }
  if (best && (best.scrollTop || 0) > 0) return false;
  window.scrollTo(0, scrollY || 0);
  if (best) best.scrollTop = regionY || 0;
  return true;
}

function visiblePassword() {
  for (const el of document.querySelectorAll('input[type="password"]')) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return true;
  }
  return false;
}

function pageFingerprint() {
  const text = document.body ? document.body.innerText || document.body.textContent || "" : "";
  return { text: text.length, dom: document.getElementsByTagName("*").length };
}

async function captureScroll(tabId) {
  try {
    const results = await withTimeout(
      api.scripting.executeScript({ target: { tabId }, func: readScrollPos }),
      EDIT_CHECK_TIMEOUT_MS
    );
    const r = results?.[0]?.result;
    if (r && typeof r.scrollY === "number") return { scrollY: r.scrollY, regionY: r.regionY || 0 };
  } catch {
    // Best effort.
  }
  return { scrollY: 0, regionY: 0 };
}

async function waitTabComplete(tabId, ms) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const t = await api.tabs.get(tabId).catch(() => null);
    if (!t) return null;
    if (t.status === "complete") return t;
    await sleep(100);
  }
  return api.tabs.get(tabId).catch(() => null);
}

async function restoreScrollOnce(tabId, entry) {
  if (!entry) return;
  const scrollY = Number(entry.scrollY) || 0;
  const regionY = Number(entry.regionY) || 0;
  if (!scrollY && !regionY) return;
  await waitTabComplete(tabId, RESTORE_LOAD_MS);
  try {
    await api.scripting.executeScript({
      target: { tabId },
      func: applyScrollPos,
      args: [scrollY, regionY],
    });
  } catch {
    // Best effort.
  }
}

async function runInTab(tabId, func) {
  const results = await withTimeout(
    api.scripting.executeScript({ target: { tabId }, func }),
    EDIT_CHECK_TIMEOUT_MS
  );
  return results?.[0]?.result;
}

async function autoProbe(tabId) {
  const inspected = await inspectTabForLighten(tabId);
  if (inspected.status === "error") return "formerror";
  let first;
  try {
    first = await runInTab(tabId, pageFingerprint);
  } catch {
    return "changing";
  }
  await sleep(STABILITY_GAP_MS);
  let second;
  try {
    second = await runInTab(tabId, pageFingerprint);
  } catch {
    return "changing";
  }
  if (!first || !second || first.text !== second.text || first.dom !== second.dom) return "changing";
  return "ok";
}

function originalOfLight(tab) {
  return parseLightUrl(tab && tab.url).original;
}

let previousLightList = [];

function previousLightTitle(url) {
  const hit = previousLightList.find((item) => item && item.url === url && item.title);
  return hit ? cartavelinaTitle(hit.title) : "";
}

async function currentLightRecords() {
  try {
    const got = await api.storage.local.get("openLightTabs");
    previousLightList = Array.isArray(got.openLightTabs) ? got.openLightTabs : previousLightList;
  } catch {
    // Resta l'elenco già letto.
  }
  const tabs = await api.tabs.query({});
  const out = [];
  for (const t of tabs) {
    if (!isTabId(t.id) || !isLightUrl(t.url)) continue;
    const url = originalOfLight(t);
    if (!isWebUrl(url)) continue;
    const entry = await entryOfLightTab(t.id);
    const prev = previousLightTitle(url);
    const host = hostOf(url);
    let title = ((entry && entry.title) || "").slice(0, 300);
    if (!title && prev && prev !== host) title = prev;
    if (!title) title = cartavelinaTitle(t.title).slice(0, 300);
    if (title === host && prev) title = prev;
    const rec = {
      url,
      tabId: t.id,
      title: title.slice(0, 300),
      windowId: t.windowId,
      index: t.index,
      pinned: Boolean(t.pinned),
    };
    if (t.active) rec.active = true;
    if (typeof t.groupId === "number" && t.groupId >= 0) rec.groupId = t.groupId;
    out.push(rec);
  }
  return out;
}

async function writeOpenLightTabs(list) {
  await api.storage.local.set({ openLightTabs: list });
}

async function syncOpenLightTabs() {
  if (!lightRestoreDone) return;
  const list = await currentLightRecords();
  if (list.length > 0) {
    if (emptyListTimer) {
      clearTimeout(emptyListTimer);
      emptyListTimer = null;
    }
    await writeOpenLightTabs(list);
    return;
  }
  // Un elenco vuoto aspetta: durante la ricarica le copie spariscono prima che il worker nuovo le riapra.
  if (emptyListTimer) clearTimeout(emptyListTimer);
  emptyListTimer = setTimeout(() => {
    emptyListTimer = null;
    currentLightRecords()
      .then((again) => writeOpenLightTabs(again))
      .catch(() => {});
  }, EMPTY_LIST_HOLD_MS);
}

async function restoreAndSyncLightTabs() {
  if (lightRestorePromise) return lightRestorePromise;
  lightRestorePromise = (async () => {
    let marker = false;
    try {
      const got = await api.storage.session.get(WORKER_MARK);
      marker = got[WORKER_MARK] === true;
    } catch {
      marker = false;
    }
    if (!marker) {
      await sleep(STARTUP_WAIT_MS);
      if (!browserStartup) await reopenLightTabsAfterUpdate();
    }
    if (await isMasterOff()) await restoreLeftoverLightsWhileOff();
    try {
      await api.storage.session.set({ [WORKER_MARK]: true });
    } catch {
      // Senza marcatore il prossimo avvio del worker ricalcola.
    }
    lightRestoreDone = true;
    await syncOpenLightTabs();
  })().catch((err) => {
    lightRestorePromise = null;
    throw err;
  });
  return lightRestorePromise;
}

function scheduleListPrune() {
  if (listPruneTimer) clearTimeout(listPruneTimer);
  listPruneTimer = setTimeout(() => {
    listPruneTimer = null;
    syncOpenLightTabs().catch(() => {});
  }, LIST_PRUNE_MS);
}

function isNewTabUrl(url) {
  return url === "chrome://newtab/" || url === "chrome://new-tab-page/";
}

async function reopenLightTabsAfterUpdate() {
  if (await isMasterOff()) {
    await restoreLeftoverLightsWhileOff();
    return;
  }
  const got = await api.storage.local.get("openLightTabs");
  const list = Array.isArray(got.openLightTabs) ? got.openLightTabs : [];
  const live = await api.tabs.query({});
  const existing = new Map();
  const newTabs = new Set(live.filter((t) => isNewTabUrl(t.pendingUrl || t.url)).map((t) => t.id));
  const duplicates = [];
  for (const t of live) {
    if (!isLightUrl(t.url)) continue;
    const original = originalOfLight(t);
    if (!isWebUrl(original)) continue;
    existing.set(original, (existing.get(original) || 0) + 1);
  }
  for (const item of list) {
    if (!item || !isWebUrl(item.url)) continue;
    const spare = newTabs.delete(item.tabId) ? await api.tabs.get(item.tabId).catch(() => null) : null;
    const reuse = spare && isNewTabUrl(spare.pendingUrl || spare.url);
    const have = existing.get(item.url) || 0;
    if (have > 0) {
      existing.set(item.url, have - 1);
      if (reuse) duplicates.push(spare.id);
      continue;
    }
    const token = randomToken();
    const spec = {
      url: lightUrlFor(token, item.url),
      active: item.active === true,
      pinned: Boolean(item.pinned),
    };
    if (typeof item.windowId === "number") spec.windowId = item.windowId;
    if (typeof item.index === "number") spec.index = item.index;
    let created = null;
    if (reuse) {
      created = await api.tabs.update(spare.id, { url: spec.url }).catch(() => null);
      if (created) {
        await protectLightTab(created.id);
        continue;
      }
    }
    try {
      created = await api.tabs.create(spec);
    } catch {
      try {
        created = await api.tabs.create({ url: spec.url, active: spec.active, pinned: spec.pinned });
      } catch {
        created = null;
      }
    }
    if (created && isTabId(created.id)) {
      await protectLightTab(created.id);
      if (typeof item.groupId === "number" && item.groupId >= 0 && api.tabs.group) {
        try {
          await api.tabs.group({ tabIds: [created.id], groupId: item.groupId });
        } catch {
          // Gruppo sparito: la copia resta fuori.
        }
      }
    }
  }
  for (const id of duplicates) {
    const tab = await api.tabs.get(id).catch(() => null);
    if (tab && isNewTabUrl(tab.pendingUrl || tab.url)) await removeTabIfWindowStays(tab);
  }
  await adoptReloadedWorkerTab();
}

// La scheda di lavoro è fissata come quelle dell'utente: dopo un riavvio la riconosce solo il silenzio messo da noi.
async function isOurWorker(tab) {
  return (await isWorkerTabId(tab.id)) || Boolean(tab.pinned && tabMutedByUs(tab));
}

// Da quanto nessuno tocca la pagina. I riquadri interni non sentono il mouse della pagina: valgono anche loro.
function idleInFrame() {
  if (typeof globalThis.cartavelinaIdle !== "function") {
    const used = window === top || (navigator.userActivation && navigator.userActivation.hasBeenActive);
    let last = used ? Date.now() : performance.timeOrigin;
    globalThis.cartavelinaIdle = () => Date.now() - last;
    for (const type of ["pointermove", "pointerdown", "wheel", "keydown", "touchstart"]) {
      addEventListener(type, () => { last = Date.now(); }, { capture: true, passive: true });
    }
  }
  return globalThis.cartavelinaIdle();
}

// Un riquadro che non risponde fa scadere la domanda a tutti: allora si chiede solo alla pagina. null = nessuna risposta.
async function inFrames(tabId, func, args = []) {
  for (const allFrames of [true, false]) {
    try {
      const results = await withTimeout(api.scripting.executeScript({ target: { tabId, allFrames }, func, args }), EDIT_CHECK_TIMEOUT_MS);
      return results.map((r) => r && r.result);
    } catch {
      // Si riprova con la sola pagina.
    }
  }
  return null;
}

// La scheda davanti: vale il più recente fra l'ultimo tocco e il momento in cui l'hai aperta. Nel dubbio, è in uso.
let frontIdleMs = async (tab) => {
  const times = ((await inFrames(tab.id, idleInFrame)) || [0]).filter((n) => typeof n === "number");
  if (typeof tab.lastAccessed === "number") times.push(Date.now() - tab.lastAccessed);
  return times.length ? Math.min(...times) : 0;
};

// Una chiamata è in corso anche nei momenti di silenzio.
function callInFrame() {
  return [...document.querySelectorAll("video, audio")].some((m) => m.srcObject && !m.paused);
}

function watchingInFrame() {
  return Boolean(document.fullscreenElement) || [...document.querySelectorAll("video, audio")].some((m) => !m.paused && !m.ended && !m.muted && m.volume > 0);
}

function usedInFrame() {
  return !navigator.userActivation || navigator.userActivation.hasBeenActive;
}

async function anyFrame(tabId, func, args) {
  const results = await inFrames(tabId, func, args);
  return !results || results.includes(true);
}

// Lasciata da un momento, o ancora davanti: qui si aspetta anche chi ha scritto qualcosa, una password da mettere, un video.
// Un campo riempito dal sito, senza che nessuno abbia toccato la pagina, non è una cosa scritta.
async function inTheMiddle(tabId) {
  if ((await anyFrame(tabId, usedInFrame)) && (await anyFrame(tabId, formHasEdits, [true]))) return true;
  return (await anyFrame(tabId, visiblePassword)) || (await anyFrame(tabId, watchingInFrame));
}

const FRONT_KEY = "frontTabs";
let leaveGraceMs = 3000; // un'occhiata a un'altra scheda e ritorno non conta
let frontChain = Promise.resolve();
let newTabGraceMs = 5 * 60 * 1000;
let newTabChain = Promise.resolve();

function newTabKey(tabId) {
  return "newTab:" + tabId;
}

function withNewTabLock(fn) {
  const job = newTabChain.then(fn);
  newTabChain = job.catch(() => {});
  return job;
}

// 0 finché non c'è un sito, -1 per i ripristini.
function noteNewTab(tabId, at, created = false) {
  return withNewTabLock(async () => {
    const key = newTabKey(tabId);
    const got = await api.storage.session.get(key);
    if (got[key] === (created ? undefined : 0)) await api.storage.session.set({ [key]: at });
  });
}

async function createRestoredTab(spec) {
  const origin = new URL(spec.url).origin;
  restoringOrigins.set(origin, (restoringOrigins.get(origin) || 0) + 1);
  try {
    const visit = activeAppVisit;
    if (visit && visit.origin === origin) {
      visit.cancel();
      if (visit.navigating) {
        await withTimeout(idleForRestore(visit), RESTORE_IDLE_MS).catch(() => {});
      }
    }
    return await withNewTabLock(async () => {
      // onCreated passa dopo che la scheda è stata segnata come ripristinata.
      const tab = await api.tabs.create(spec);
      await api.storage.session.set({ [newTabKey(tab.id)]: -1 }).catch(() => {});
      return tab;
    });
  } finally {
    const remaining = restoringOrigins.get(origin) - 1;
    if (remaining) restoringOrigins.set(origin, remaining);
    else restoringOrigins.delete(origin);
  }
}

async function newTabProtected(tabId, now) {
  if (!newTabGraceMs) return false;
  await newTabChain;
  const key = newTabKey(tabId);
  const at = (await api.storage.session.get(key))[key];
  return at === 0 || (at > 0 && now - at < newTabGraceMs);
}

// Cambio scheda: il sito vero che stavi usando torna leggero.
function noteFront(tabId, windowId) {
  const job = frontChain.then(async () => {
    const got = await api.storage.session.get(FRONT_KEY);
    const map = { ...(got[FRONT_KEY] || {}) };
    const prev = map[windowId];
    map[windowId] = tabId;
    await api.storage.session.set({ [FRONT_KEY]: map });
    if (isTabId(prev) && prev !== tabId) setTimeout(() => { leftTab(prev).catch(() => {}); }, leaveGraceMs);
  });
  frontChain = job.catch(() => {});
}

async function leftTab(tabId) {
  if (await isMasterOff()) return;
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || tab.active || !isWebUrl(tab.url)) return;
  const settings = await getSettings();
  if (!settings.auto || !siteAllowed(settings, tab.url)) return;
  if (await inTheMiddle(tabId)) return; // ci ripensa il giro di ogni minuto
  await enqueueWork(() => autoTickTab(tabId, Date.now(), settings, 0), false);
}

// Escluso mentre era leggero: torna subito il sito vero.
async function reopenExcluded(before, after) {
  const fresh = (Array.isArray(after) ? after : []).filter((s) => !(Array.isArray(before) ? before : []).includes(s));
  if (!fresh.length || (await isMasterOff())) return;
  for (const tab of await api.tabs.query({})) {
    if (!isTabId(tab.id) || !isLightUrl(tab.url)) continue;
    if (!fresh.includes(hostOf(parseLightUrl(tab.url).original))) continue;
    await enqueueWork(() => restoreLight(tab.id), false).catch(() => {});
  }
}

async function autoTickTab(tabId, now, settings, limit) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !isTabId(tab.id)) return null;
  const front = tab.active;
  if (tab.audible || tab.discarded || (await isOurWorker(tab))) return null;
  if (tab.status === "loading") return null;
  if (!isWebUrl(tab.url) || isLightUrl(tab.url)) return null;
  if (await newTabProtected(tabId, now)) return null;
  const last = typeof tab.lastAccessed === "number" ? tab.lastAccessed : 0;
  const ahead = now - Date.now(); // zero, tranne nelle prove
  if (await realHeld(tab, now)) return null;
  const stillFront = async (t) => {
    const idle = ahead + (await frontIdleMs(t));
    if (idle < limit) return false;
    if (await anyFrame(t.id, visiblePassword)) return false;
    if (await anyFrame(t.id, watchingInFrame)) return false;
    // Testo scritto: la scheda davanti aspetta almeno 5 minuti senza tocchi.
    if ((await anyFrame(t.id, usedInFrame)) && (await anyFrame(t.id, formHasEdits, [true]))) {
      return idle >= Math.max(limit, 5 * 60 * 1000);
    }
    return true;
  };
  if (!front && now - last < limit) return null;
  if (settings.excludedSites.includes(hostOf(tab.url))) return null;
  if (await isRefused(tab.id, tab.url)) return null;
  if (front && !(await stillFront(tab))) return null;
  if (await anyFrame(tab.id, callInFrame)) return null;
  if (await stillNeedsLogin(tab.id)) {
    await markLoginHold(tab.id, tab.url);
    return null;
  }

  let probe = "ok";
  try {
    probe = await autoProbe(tab.id);
  } catch {
    probe = "error";
  }
  if (probe === "changing") {
    const n = await bumpChanging(tab.id);
    if (n < 3) return { id: tab.id, ok: false, reason: probe };
  } else if (probe === "formerror") {
    await clearChanging(tab.id);
    return { id: tab.id, ok: false, reason: probe };
  } else if (probe !== "ok") {
    await rememberRefusal(tab.id, tab.url, PROBE_WHY[probe]);
    await clearChanging(tab.id);
    return { id: tab.id, ok: false, reason: probe };
  } else {
    await clearChanging(tab.id);
  }

  const live = await api.tabs.get(tab.id).catch(() => null);
  if (!live || live.url !== tab.url) return null;
  if (live.active && !(front && (await stillFront(live)))) return null;

  let r;
  try {
    r = await lightenOne(tab.id, { auto: true, stillFront: front ? stillFront : null });
  } catch (err) {
    r = { ok: false, reason: err?.message || "Errore imprevisto." };
  }
  if (!r.ok && r.reason !== "skip" && !r.formError && r.reason !== FORM_CHECK_FAIL) {
    await rememberRefusal(tab.id, tab.url, r.reason);
  }
  if (r.ok) await clearChanging(tab.id);
  await sleep(200);
  return { id: tab.id, ...r };
}

async function autoTickNow(now) {
  const lightenNow = await syncTrialState();
  await restoreSitesOutsideTrial();
  if (await isMasterOff()) return { ok: true, skipped: true, results: [] };
  const settings = await getSettings();
  if (lightenNow) {
    for (const tab of await api.tabs.query({})) {
      if (!isTabId(tab.id) || tab.active || tab.audible || !isWebUrl(tab.url) || !siteAllowed(settings, tab.url)) continue;
      if (await newTabProtected(tab.id, now)) continue;
      if (await realHeld(tab, now)) continue;
      await enqueueWork(() => lightenOne(tab.id), false).catch(() => {});
    }
  }
  if (!settings.auto) return { ok: true, skipped: true, results: [] };
  const limit = settings.minutes * 60 * 1000;
  const tabs = await api.tabs.query({});
  const ids = [];
  for (const tab of tabs) {
    if (!isTabId(tab.id)) continue;
    if (tab.audible || tab.discarded || (await isOurWorker(tab))) continue;
    if (tab.status === "loading") continue;
    if (!isWebUrl(tab.url) || isLightUrl(tab.url)) continue;
    const last = typeof tab.lastAccessed === "number" ? tab.lastAccessed : 0;
    if (!tab.active && now - last < limit) continue;
    if (settings.excludedSites.includes(hostOf(tab.url)) || !siteAllowed(settings, tab.url)) continue;
    ids.push(tab.id);
  }
  const results = [];
  for (const id of ids) {
    const r = await enqueueWork(() => autoTickTab(id, now, settings, limit), false);
    if (r) results.push(r);
  }
  return { ok: true, results };
}

function autoTick(now = Date.now()) {
  if (autoTickBusy) return Promise.resolve({ ok: true, skipped: true, results: [] });
  autoTickBusy = true;
  return autoTickNow(now).finally(() => {
    autoTickBusy = false;
  });
}

async function notifyRestoring(lightId) {
  try {
    await api.tabs.sendMessage(lightId, { cmd: "restoring" });
  } catch {
    // La copia potrebbe non essere in ascolto.
  }
}

async function autoRestoreLight(lightId) {
  if (!isTabId(lightId) || restoringIds.has(lightId)) return { ok: false };
  restoringIds.add(lightId);
  await api.storage.session.set({ [restoringKey(lightId)]: true });
  try {
    const settings = await getSettings();
    if (!settings.wakeOnVisit) return { ok: false };
    const tab = await api.tabs.get(lightId).catch(() => null);
    if (!tab || !isLightUrl(tab.url)) return { ok: false };
    if (await hasHoldWake(lightId)) return { ok: false };

    const entry = await entryOfLightTab(lightId);
    const fromHash = parseLightUrl(tab.url).original;
    const url = entry && isWebUrl(entry.url) ? entry.url : fromHash;
    if (!isWebUrl(url)) return { ok: false };

    await notifyRestoring(lightId);

    let restored;
    try {
      restored = await createRestoredTab({
        url,
        windowId: tab.windowId,
        index: tab.index,
        active: false,
        pinned: Boolean(tab.pinned),
      });
    } catch {
      return { ok: false };
    }
    await joinGroupOf(tab, restored.id);
    if (tab.pinned) {
      try {
        await api.tabs.update(restored.id, { pinned: true });
      } catch {
        // Pin non riuscito.
      }
    }

    await waitTabComplete(restored.id, RESTORE_LOAD_MS);

    const restoredNow = await api.tabs.get(restored.id).catch(() => null);
    if (!restoredNow) return { ok: false };

    const lightNow = await api.tabs.get(lightId).catch(() => null);
    if (!lightNow) {
      await removeTabQuietly(restored.id);
      return { ok: false };
    }
    if (lightNow.active) {
      try {
        await api.tabs.update(restored.id, { active: true });
      } catch {
        // Focus lasciato com'è.
      }
    }
    if (lightNow) {
      try {
        await api.tabs.move(restored.id, { windowId: lightNow.windowId, index: Math.min(lightNow.index, restored.index) });
      } catch {
        // Posizione già corretta.
      }
      if (typeof lightNow.groupId === "number") await joinGroupOf(lightNow, restored.id);
    }

    await clearAppBlock(url);
    await removeTabQuietly(lightId);
    await cleanupLightTab(lightId);
    await addStats({ freedKb: -((entry && entry.freedKb) || 0) });
    restoreFieldsOnce(restored.id, entry)
      .then(() => restoreScrollOnce(restored.id, entry))
      .catch(() => {});
    await syncOpenLightTabs();
    return { ok: true, id: restored.id };
  } finally {
    restoringIds.delete(lightId);
    await api.storage.session.remove(restoringKey(lightId)).catch(() => {});
  }
}

async function maybeWakeLight(tabId) {
  if (await isMasterOff()) {
    await restoreLeftoverLightTab(tabId);
    return;
  }
  const settings = await getSettings();
  if (!settings.wakeOnVisit) return;
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !tab.active || !isLightUrl(tab.url)) return;
  if (await hasHoldWake(tabId)) return;
  if (await getPending(tabId)) return;
  await autoRestoreLight(tabId);
}

function scheduleWake(tabId) {
  if (!isTabId(tabId) || wakeTimers.has(tabId) || restoringIds.has(tabId)) return;
  const timer = setTimeout(() => {
    wakeTimers.delete(tabId);
    runQueued(() => maybeWakeLight(tabId)).catch(() => {});
  }, WAKE_DELAY_MS);
  wakeTimers.set(tabId, timer);
}

async function onTabActivated(activeInfo) {
  const tabId = activeInfo && activeInfo.tabId;
  const windowId = activeInfo && activeInfo.windowId;
  if (!isTabId(tabId)) return;
  if (typeof windowId === "number") noteFront(tabId, windowId);
  await clearRefusal(tabId);
  await clearChanging(tabId);
  if (typeof windowId === "number") {
    const tabs = await api.tabs.query({ windowId });
    for (const t of tabs) {
      if (t.id !== tabId && isLightUrl(t.url)) await setHoldWake(t.id, false);
    }
  }
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (tab && isLightUrl(tab.url)) {
    scheduleWake(tabId);
    maybeVisitRefresh(tabId).catch(() => {});
  }
}

async function onWindowFocused(windowId) {
  if (windowId === api.windows.WINDOW_ID_NONE || typeof windowId !== "number") return;
  const settings = await getSettings();
  if (!settings.wakeOnVisit) return;
  const active = await api.tabs.query({ windowId, active: true });
  const tab = active[0];
  if (tab && isLightUrl(tab.url)) scheduleWake(tab.id);
}

async function wakeFocusedLight() {
  const settings = await getSettings();
  if (!settings.wakeOnVisit) return;
  try {
    const win = await api.windows.getLastFocused();
    if (win && typeof win.id === "number") await onWindowFocused(win.id);
  } catch {
    // Nessuna finestra.
  }
}

async function lightMeta(sender) {
  if (!isLightSender(sender)) return { title: "" };
  const tab = sender.tab;
  const original = parseLightUrl(sender.url || tab.url || "").original;
  const entry = await entryOfLightTab(tab.id);
  if (entry && entry.title) return { title: cartavelinaTitle(entry.title) };
  const got = await api.storage.local.get("openLightTabs");
  const list = Array.isArray(got.openLightTabs) ? got.openLightTabs : [];
  const hit = list.find((item) => item && item.url === original);
  const host = hostOf(original);
  const title = cartavelinaTitle(hit && hit.title);
  if (title && title !== host) return { title };
  return { title: title || "" };
}

async function lightStatus(sender) {
  if (!isLightSender(sender)) return { restoring: false };
  const id = sender.tab.id;
  if (restoringIds.has(id)) return { restoring: true };
  const got = await api.storage.session.get(restoringKey(id));
  return { restoring: got[restoringKey(id)] === true };
}

globalThis.autoTick = autoTick;
globalThis.clearOldRefusals = clearOldRefusals;
globalThis.migrateRefreshDefault = migrateRefreshDefault;
globalThis.setLoginConfirmMs = (ms) => {
  const n = Number(ms);
  if (Number.isFinite(n) && n >= 0) loginConfirmMs = n;
};

// ---------- accesso scaduto e verifica ----------

function urlLooksLogin(url) {
  return Boolean(globalThis.cartavelinaAuth && cartavelinaAuth.urlIsLoginAddress(url));
}

function inspectLoginInPage() {
  const href = String(location.href || "");
  const title = String(document.title || "");
  const text = document.body ? String(document.body.innerText || document.body.textContent || "") : "";
  const len = text.replace(/\s+/g, " ").trim().length;
  let password = false;
  for (const el of document.querySelectorAll('input[type="password"]')) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      password = true;
      break;
    }
  }
  const email = Boolean(
    document.querySelector(
      'input[type="email"], input[name*="email" i], input[id*="email" i], input[autocomplete="username"], input[name="account"]'
    )
  );
  const signWords = /accedi|sign in|log in|apple id|google account|inserisci le credenziali|email o numero/i.test(title + " " + text);
  const hasChallengeForm = Boolean(document.querySelector("#challenge-form"));
  const hasTurnstile = Boolean(document.querySelector(".cf-turnstile, [name='cf-turnstile-response'], #cf-challenge-running"));
  return { href, title, text, len, password, email, signWords, hasChallengeForm, hasTurnstile };
}

function classifyTabAuth(info, originalUrl, prevWasLogin) {
  if (!globalThis.cartavelinaAuth) return { kind: "", login: false, challenge: false };
  return cartavelinaAuth.classifyPageAuth({
    ...(info || {}),
    url: (info && info.href) || originalUrl,
    originalUrl,
    prevWasLogin: Boolean(prevWasLogin),
  });
}

function htmlLooksLogin(html, url, original) {
  if (!globalThis.cartavelinaAuth) return false;
  const signals = cartavelinaAuth.signalsFromHtml(html);
  const auth = cartavelinaAuth.classifyPageAuth({
    ...signals,
    url,
    originalUrl: original || url,
  });
  return Boolean(auth.login || auth.challenge);
}

async function tabLooksLogin(tabId) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !isWebUrl(tab.url) || isLightUrl(tab.url)) return false;
  if (urlLooksLogin(tab.url)) return true;
  try {
    const info = await runInTab(tabId, inspectLoginInPage);
    const auth = classifyTabAuth(info, tab.url, false);
    return Boolean(auth.login || auth.challenge);
  } catch {
    return urlLooksLogin(tab.url);
  }
}

async function isLoginHold(tabId) {
  const map = await readMap(LOGIN_HOLD_KEY);
  return Boolean(map[String(tabId)]);
}

async function markLoginHold(tabId, url) {
  if (!isTabId(tabId)) return;
  const map = { ...(await readMap(LOGIN_HOLD_KEY)) };
  const prev = map[String(tabId)];
  // stesso segno, stessa ora: rinnovarlo a ogni giro lo renderebbe eterno
  map[String(tabId)] = { url: url || "", at: (prev && prev.url === (url || "") && prev.at) || Date.now() };
  await api.storage.session.set({ [LOGIN_HOLD_KEY]: map });
}

// Il segno può nascere da una pagina ancora a metà: dopo un po' vale solo se la pagina chiede davvero l'accesso.
async function stillNeedsLogin(tabId) {
  const rec = (await readMap(LOGIN_HOLD_KEY))[String(tabId)];
  if (rec && Date.now() - (rec.at || 0) < REFUSE_MS) return true;
  if (await tabLooksLogin(tabId)) return true;
  if (rec) await clearLoginHold(tabId);
  return false;
}

async function clearLoginHold(tabId) {
  const map = { ...(await readMap(LOGIN_HOLD_KEY)) };
  if (!(String(tabId) in map)) return;
  delete map[String(tabId)];
  await api.storage.session.set({ [LOGIN_HOLD_KEY]: map });
}

async function maybeClearLoginHold(tabId, url) {
  if (!(await isLoginHold(tabId))) {
    if (isWebUrl(url) && !isLightUrl(url) && (await tabLooksLogin(tabId))) await markLoginHold(tabId, url);
    return;
  }
  const map = await readMap(LOGIN_HOLD_KEY);
  const rec = map[String(tabId)] || {};
  const changed = rec.url && url && rec.url !== url;
  if (changed && !(await tabLooksLogin(tabId))) await clearLoginHold(tabId);
}

async function clearLoginHit(lightId) {
  const map = { ...(await readMap(LOGIN_HIT_KEY)) };
  if (!(String(lightId) in map)) return;
  delete map[String(lightId)];
  await api.storage.session.set({ [LOGIN_HIT_KEY]: map });
}

function scheduleRestoreAfterLogin(lightId) {
  const started = Date.now();
  const tick = () => {
    if (appRoundBusy && Date.now() - started < 30000) {
      setTimeout(tick, 50);
      return;
    }
    setTimeout(() => { restoreAfterLogin(lightId).catch(() => {}); }, 80);
  };
  tick();
}

async function restoreAfterLogin(lightTabId) {
  const tab = await api.tabs.get(lightTabId).catch(() => null);
  if (!tab || !isLightUrl(tab.url)) return { ok: false, reason: "La copia leggera non esiste più." };
  const entry = await entryOfLightTab(lightTabId);
  const fromHash = parseLightUrl(tab.url).original;
  const url = entry && isWebUrl(entry.url) ? entry.url : fromHash;
  if (!isWebUrl(url)) return { ok: false, reason: "Indirizzo originale non valido." };
  const wasActive = Boolean(tab.active);
  const keeper = lastUserTabId && lastUserTabId !== lightTabId ? lastUserTabId : null;
  let restored;
  try {
    restored = await createRestoredTab({
      url,
      windowId: tab.windowId,
      index: tab.index,
      active: wasActive,
      pinned: Boolean(tab.pinned),
    });
  } catch {
    return { ok: false, reason: "Ripristino non riuscito: la copia resta aperta." };
  }
  await joinGroupOf(tab, restored.id);
  if (tab.pinned) {
    try { await api.tabs.update(restored.id, { pinned: true }); } catch { /* pin lasciato */ }
  }
  if (!wasActive && keeper && (await tabExists(keeper))) {
    try { await api.tabs.update(keeper, { active: true }); } catch { /* fuoco lasciato */ }
  }
  await markLoginHold(restored.id, url);
  await removeTabQuietly(lightTabId);
  await cleanupLightTab(lightTabId);
  await addStats({ freedKb: -((entry && entry.freedKb) || 0) });
  restoreFieldsOnce(restored.id, entry)
    .then(() => restoreScrollOnce(restored.id, entry))
    .catch(() => {});
  await syncOpenLightTabs();
  return { ok: true, id: restored.id, confirmed: true };
}

async function noteLoginHit(lightId, kind) {
  if (!isTabId(lightId)) return { ok: false };
  const map = { ...(await readMap(LOGIN_HIT_KEY)) };
  const key = String(lightId);
  const prev = map[key];
  const now = Date.now();
  if (prev && prev.kind === kind && now - prev.at >= loginConfirmMs) {
    delete map[key];
    await api.storage.session.set({ [LOGIN_HIT_KEY]: map });
    // Chiudi la copia solo dopo la risposta al messaggio, altrimenti la pagina resta in attesa.
    scheduleRestoreAfterLogin(lightId);
    return { ok: true, confirmed: true };
  }
  if (!prev || prev.kind !== kind) map[key] = { kind, at: now };
  await api.storage.session.set({ [LOGIN_HIT_KEY]: map });
  const firstAt = map[key].at;
  return { ok: true, wait: true, retryMs: Math.max(0, loginConfirmMs - (now - firstAt)) };
}

async function loginSuspect(sender, msg) {
  if (!isLightSender(sender)) return { ok: false };
  const kind = msg && msg.kind === "challenge" ? "challenge" : "login";
  return noteLoginHit(sender.tab.id, kind);
}

async function recoverStub(sender, msg) {
  if (!isLightSender(sender)) return { ok: false };
  const original = parseLightUrl(sender.url || sender.tab.url || "").original;
  const token = tokenFromLightUrl(sender.url || sender.tab.url || "");
  if (!token || !isWebUrl(original)) return { ok: false };
  const title = (msg && msg.title) || previousLightTitle(original) || "";
  const entry = {
    v: 1,
    url: original,
    title: String(title || "").slice(0, 300),
    site: hostOf(original),
    createdAt: Date.now(),
    blocks: [],
    recovered: true,
    truncated: false,
    appCopy: true,
    refreshMode: isGmailUrl(original) ? "mail" : "app",
    refreshWay: isGmailUrl(original) ? "posta" : "app",
    refreshBaseline: false,
  };
  try {
    await api.storage.session.set({ [pageKey(token)]: entry, [mapKey(sender.tab.id)]: token });
  } catch {
    return { ok: false, reason: "Memoria piena." };
  }
  const first = await api.storage.session.get(RECOVER_FIRST_KEY);
  const list = Array.isArray(first[RECOVER_FIRST_KEY]) ? first[RECOVER_FIRST_KEY] : [];
  if (!list.includes(original)) list.unshift(original);
  await api.storage.session.set({ [RECOVER_FIRST_KEY]: list.slice(0, 50) });
  return { ok: true };
}

// ---------- scheda di lavoro per le app ----------

function visiblePasswordEngine() {
  return Boolean(document.querySelector('input[type="password"]'));
}

function pageTextLen() {
  // Solo il testo visibile: textContent conterebbe anche il codice di una pagina ancora vuota.
  return document.body ? (document.body.innerText || "").trim().length : 0;
}

function looksLikeChallenge() {
  return false;
}

async function readMap(key) {
  const got = await api.storage.session.get(key);
  return got[key] && typeof got[key] === "object" ? got[key] : {};
}

async function writeMap(key, map) {
  const keys = Object.keys(map);
  if (keys.length > 200) {
    keys.sort((a, b) => (map[a] || 0) - (map[b] || 0));
    for (let i = 0; i < keys.length - 200; i++) delete map[keys[i]];
  }
  await api.storage.session.set({ [key]: map });
}

async function appPaused() {
  const got = await api.storage.session.get(APP_PAUSE_KEY);
  return got[APP_PAUSE_KEY] === true;
}

async function setAppPaused(on) {
  if (on) await api.storage.session.set({ [APP_PAUSE_KEY]: true });
  else await api.storage.session.remove(APP_PAUSE_KEY);
}

async function readAppBlock(url) {
  const map = await readMap(APP_BLOCK_KEY);
  return typeof map[url] === "string" ? map[url] : "";
}

async function writeAppBlock(url, reason) {
  const map = { ...(await readMap(APP_BLOCK_KEY)) };
  map[url] = reason;
  await api.storage.session.set({ [APP_BLOCK_KEY]: map });
}

async function clearAppBlock(url) {
  if (!url) return;
  const map = { ...(await readMap(APP_BLOCK_KEY)) };
  if (!(url in map)) return;
  delete map[url];
  await api.storage.session.set({ [APP_BLOCK_KEY]: map });
}

async function readAppLast(url) {
  const map = await readMap(APP_LAST_KEY);
  return typeof map[url] === "number" ? map[url] : 0;
}

async function writeAppLast(url) {
  const map = { ...(await readMap(APP_LAST_KEY)) };
  map[url] = Date.now();
  await writeMap(APP_LAST_KEY, map);
}

async function applyWorkerBlockRules(tabId) {
  if (!api.declarativeNetRequest || typeof api.declarativeNetRequest.updateSessionRules !== "function") return;
  const removeRuleIds = [APP_DNR_RULE_ID];
  const addRules = isTabId(tabId)
    ? [{
        id: APP_DNR_RULE_ID,
        priority: 1,
        action: { type: "block" },
        condition: {
          tabIds: [tabId],
          resourceTypes: ["image", "media", "font"],
        },
      }]
    : [];
  try {
    await api.declarativeNetRequest.updateSessionRules({ removeRuleIds, addRules });
  } catch {
    // Senza regole la scheda di lavoro resta comunque muta e inattiva.
  }
}

async function workerTabIdStored() {
  const got = await api.storage.session.get(APP_TAB_KEY);
  return isTabId(got[APP_TAB_KEY]) ? got[APP_TAB_KEY] : null;
}

async function setWorkerTabId(id) {
  await startupWorkerTabId;
  if (isTabId(id)) {
    await Promise.all([
      api.storage.session.set({ [APP_TAB_KEY]: id }),
      api.storage.local.set({ [WORKER_TAB_LAST_KEY]: id }),
    ]);
  } else {
    await Promise.all([
      api.storage.session.remove(APP_TAB_KEY),
      api.storage.local.remove(WORKER_TAB_LAST_KEY),
    ]);
  }
}

let adoptedReloadedWorker = false;

async function adoptReloadedWorkerTab() {
  const id = await startupWorkerTabId;
  if (!isTabId(id)) return;
  const tab = await api.tabs.get(id).catch(() => null);
  const url = tab && (tab.pendingUrl || tab.url);
  if (!tab || !tab.pinned || (!isNewTabUrl(url) && !isWebUrl(url))) return;
  const idle = await api.tabs.update(id, { url: IDLE_PREFIX }).catch(() => null);
  if (!idle) return;
  await setWorkerTabId(id);
  adoptedReloadedWorker = true;
  await clearWorkerVisit();
  await applyWorkerTabState(id);
}

async function isWorkerTabId(tabId) {
  if (!isTabId(tabId)) return false;
  const stored = await workerTabIdStored();
  if (stored === tabId) return true;
  const tab = await api.tabs.get(tabId).catch(() => null);
  return Boolean(tab && isIdleUrl(tab.url));
}

async function applyWorkerTabState(tabId) {
  if (!isTabId(tabId)) return;
  await applyWorkerBlockRules(tabId);
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab) return;
  if (tab.discarded) return;
  try {
    await api.tabs.update(tabId, { muted: true, pinned: true, autoDiscardable: false });
  } catch {
    // La scheda può essere già chiusa.
  }
}

async function waitIdleComplete(tabId, ms) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const tab = await api.tabs.get(tabId).catch(() => null);
    if (!tab) return null;
    if (tab.status === "complete" && isIdleUrl(tab.url)) return tab;
    await sleep(100);
  }
  return api.tabs.get(tabId).catch(() => null);
}

async function rememberWorkerVisit(tab, url) {
  if (!tab || !isWebUrl(url)) return;
  try {
    await api.storage.local.set({
      [WORKER_VISIT_KEY]: {
        url,
        index: tab.index,
        windowId: tab.windowId,
        at: Date.now(),
      },
    });
  } catch {
    // Senza traccia il riavvio userà il riconoscimento dell'orfano.
  }
}

async function clearWorkerVisit() {
  try {
    await api.storage.local.remove(WORKER_VISIT_KEY);
  } catch {
    // La visita è comunque finita.
  }
}

async function sessionMemoryEmpty() {
  try {
    const got = await api.storage.session.get(null);
    const keys = Object.keys(got || {}).filter((k) => k !== WORKER_MARK);
    return keys.length === 0;
  } catch {
    return true;
  }
}

const startupSessionEmptyPromise = sessionMemoryEmpty();

async function recreateWorkerTab(tabId) {
  closingWorkerTab = true;
  try {
    if (isTabId(tabId)) await removeTabQuietly(tabId);
    const stored = await workerTabIdStored();
    if (isTabId(stored) && stored !== tabId) await removeTabQuietly(stored);
  } finally {
    closingWorkerTab = false;
  }
  try { await setWorkerTabId(null); } catch { /* ok */ }
  await clearWorkerVisit();
  return ensureWorkerTab();
}

async function discardParkedWorker(tabId) {
  if (!isTabId(tabId)) return tabId;
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab) return null;
  if (tab.active) return tabId;
  discardingWorkerTab = true;
  let failed = false;
  let newId = tabId;
  try {
    let discarded = null;
    try {
      discarded = await withTimeout(api.tabs.discard(tabId), DISCARD_HARD_MS);
    } catch {
      discarded = null;
      failed = true;
    }
    void api.runtime.lastError;
    if (failed) {
      newId = null;
    } else if (discarded && isTabId(discarded.id)) {
      newId = discarded.id;
      await setWorkerTabId(newId);
      await applyWorkerTabState(newId);
      await keepWorkerInactive(newId);
    }
  } finally {
    discardingWorkerTab = false;
  }
  if (failed) return recreateWorkerTab(tabId);
  return newId;
}

async function closeWorkerTab(clearVisit = true) {
  const id = await workerTabIdStored();
  closingWorkerTab = true;
  try {
    let keep = null;
    const tabs = await api.tabs.query({});
    for (const t of tabs) {
      if (!isIdleUrl(t.pendingUrl || t.url) && t.id !== id) continue;
      if (!(await removeTabIfWindowStays(t)) && (keep === null || t.id === id)) keep = t.id;
    }
    await setWorkerTabId(keep);
    await applyWorkerBlockRules(null);
    if (clearVisit) await clearWorkerVisit();
  } finally {
    closingWorkerTab = false;
  }
}

function tabMutedByUs(tab) {
  const info = tab && tab.mutedInfo;
  if (!info || info.muted !== true) return false;
  if (info.extensionId && info.extensionId === api.runtime.id) return true;
  return info.reason === "extension";
}

async function lightOriginals() {
  const tabs = await api.tabs.query({});
  const out = [];
  for (const t of tabs) {
    if (!isLightUrl(t.url)) continue;
    const original = originalOfLight(t);
    if (isWebUrl(original)) out.push(original);
  }
  return out;
}

function sameExactAddress(a, b) {
  return typeof a === "string" && typeof b === "string" && a === b;
}

const SW_STARTED_AT = Date.now();
let restartOrphanWindowOpen = true;

function firstPinnedGroup(tabs, windowId) {
  const pinned = (tabs || [])
    .filter((t) => t && t.windowId === windowId && t.pinned)
    .sort((a, b) => a.index - b.index);
  const group = [];
  for (let i = 0; i < pinned.length; i++) {
    if (pinned[i].index !== i) break;
    group.push(pinned[i]);
  }
  return group;
}

async function closeRestartedWorkerOrphans() {
  if (appRoundBusy || adoptedReloadedWorker) return;
  if (!restartOrphanWindowOpen || Date.now() - SW_STARTED_AT > 8000) {
    restartOrphanWindowOpen = false;
    return;
  }
  const emptySession = await startupSessionEmptyPromise;
  if (!emptySession) {
    restartOrphanWindowOpen = false;
    return;
  }

  let visit = null;
  try {
    const got = await api.storage.local.get(WORKER_VISIT_KEY);
    visit = got[WORKER_VISIT_KEY] && typeof got[WORKER_VISIT_KEY] === "object" ? got[WORKER_VISIT_KEY] : null;
  } catch {
    visit = null;
  }

  const tabs = await api.tabs.query({});
  const originals = await lightOriginals();

  const closeQuiet = async (tab) => {
    closingWorkerTab = true;
    try {
      await removeTabIfWindowStays(tab);
    } finally {
      closingWorkerTab = false;
    }
  };

  if (visit && typeof visit.url === "string" && isWebUrl(visit.url)) {
    const host = hostOf(visit.url);
    const sameHostPinned = tabs.filter((t) =>
      t && t.pinned && !t.active && isWebUrl(t.url) && !isIdleUrl(t.url) && hostOf(t.url) === host
    );
    let victim = null;
    if (typeof visit.index === "number") {
      victim = sameHostPinned.find((t) =>
        t.index === visit.index && (typeof visit.windowId !== "number" || t.windowId === visit.windowId)
      ) || null;
    }
    if (!victim && sameHostPinned.length === 1) victim = sameHostPinned[0];
    if (victim && isTabId(victim.id) && !victim.active) {
      await closeQuiet(victim);
      await clearWorkerVisit();
    } else if (sameHostPinned.length > 0) {
      await clearWorkerVisit();
    }
  }

  const afterVisit = await api.tabs.query({});
  for (const t of afterVisit) {
    if (!t || !t.pinned || t.active || !isWebUrl(t.url) || isLightUrl(t.url) || isIdleUrl(t.url)) continue;
    const matchesLight = originals.some((orig) => sameExactAddress(t.url, orig));
    if (!matchesLight) continue;
    if (tabMutedByUs(t)) {
      await closeQuiet(t);
      continue;
    }
    const worker = afterVisit.find((w) => w.windowId === t.windowId && isIdleUrl(w.url));
    if (!worker) continue;
    const nextToWorker = Math.abs(t.index - worker.index) === 1;
    const inFirstPinned = firstPinnedGroup(afterVisit, t.windowId).some((w) => w.id === t.id);
    if (nextToWorker && inFirstPinned) await closeQuiet(t);
  }
}

async function keepOneIdleWorkerTab() {
  const tabs = await api.tabs.query({});
  const idles = tabs.filter((t) => isIdleUrl(t.url) && isTabId(t.id));
  if (idles.length <= 1) return idles[0] || null;
  const stored = await workerTabIdStored();
  const keep = idles.find((t) => t.id === stored) || idles.find((t) => !t.active) || idles[0];
  closingWorkerTab = true;
  for (const t of idles) {
    if (t.id !== keep.id) await removeTabIfWindowStays(t);
  }
  closingWorkerTab = false;
  return keep;
}

async function closeOrphanWorkerTabs() {
  if (await isMasterOff()) {
    await closeWorkerTab();
    return;
  }
  if (appRoundBusy || appVisitBusy) return; // sta leggendo un sito: la chiude chi l'ha aperta
  await closeRestartedWorkerOrphans();
  await keepOneIdleWorkerTab();
  const stored = await workerTabIdStored();
  const paused = await appPaused();
  const apps = await listAppLightTabs();
  if (appRoundBusy || appVisitBusy) return;
  if (paused || !apps.length) {
    await closeWorkerTab(false);
    return;
  }
  if (isTabId(stored) && (await tabExists(stored))) {
    await applyWorkerBlockRules(stored);
    return;
  }
  const leftover = (await api.tabs.query({})).find((t) => isIdleUrl(t.url));
  if (leftover && isTabId(leftover.id)) {
    await setWorkerTabId(leftover.id);
    await applyWorkerBlockRules(leftover.id);
    return;
  }
  await setWorkerTabId(null);
}

async function pinnedEndIndex(windowId) {
  const pinned = await api.tabs.query({ windowId, pinned: true });
  return pinned.length;
}

async function keepWorkerInactive(tabId) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !tab.active) return;
  const fallback = lastUserTabId && lastUserTabId !== tabId ? lastUserTabId : null;
  if (fallback && (await tabExists(fallback))) {
    try { await api.tabs.update(fallback, { active: true }); } catch { /* fuoco lasciato com'è */ }
    return;
  }
  const others = await api.tabs.query({ windowId: tab.windowId });
  const pick = others.find((t) => t.id !== tabId);
  if (pick) {
    try { await api.tabs.update(pick.id, { active: true }); } catch { /* fuoco lasciato com'è */ }
  }
}

async function ensureWorkerTab() {
  // Le copie riaperte possono chiedere subito la scheda di lavoro.
  if (!lightRestoreDone && lightRestorePromise) await lightRestorePromise;
  if (await isMasterOff()) return null;
  if (await appPaused()) return null;
  const stored = await workerTabIdStored();
  if (isTabId(stored) && (await tabExists(stored))) {
    await applyWorkerTabState(stored);
    await keepWorkerInactive(stored);
    return stored;
  }
  const existing = (await api.tabs.query({})).find((t) => isIdleUrl(t.url) && isTabId(t.id));
  if (existing) {
    await setWorkerTabId(existing.id);
    await applyWorkerTabState(existing.id);
    await keepWorkerInactive(existing.id);
    return existing.id;
  }
  const windows = await api.windows.getAll();
  const win = windows.find((w) => w.focused) || windows[0];
  if (!win) return null;
  const active = (await api.tabs.query({ windowId: win.id, active: true }))[0];
  if (active) lastUserTabId = active.id;
  let tab;
  try {
    tab = await api.tabs.create({
      url: IDLE_PREFIX,
      windowId: win.id,
      index: await pinnedEndIndex(win.id),
      active: false,
      pinned: true,
    });
  } catch {
    return null;
  }
  try { await api.tabs.update(tab.id, { muted: true, pinned: true, autoDiscardable: false }); } catch { /* ok */ }
  await setWorkerTabId(tab.id);
  await applyWorkerBlockRules(tab.id);
  await keepWorkerInactive(tab.id);
  return tab.id;
}

async function moveWorkerToIdle(tabId) {
  const started = Date.now();
  try {
    await withTimeout(api.tabs.update(tabId, { url: IDLE_PREFIX, muted: true }), IDLE_WAIT_MS);
  } catch {
    // La scheda può essere già chiusa o l'aggiornamento troppo lento.
  }
  return waitIdleComplete(tabId, IDLE_WAIT_MS - (Date.now() - started));
}

async function idleForRestore(visit) {
  // Condividi la navigazione con il parcheggio, anche se la visita è ancora in corso.
  if (!visit.recreating) {
    const tab = await (visit.idle ||= moveWorkerToIdle(visit.workerId));
    if (!tab || (isIdleUrl(tab.url) && (tab.status === "complete" || tab.discarded))) return;
  }
  await waitIdleComplete(visit.workerId, RESTORE_IDLE_MS);
}

async function parkWorkerTab(tabId, visit) {
  if (!isTabId(tabId) || !(await tabExists(tabId))) {
    await clearWorkerVisit();
    return null;
  }
  let tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab) {
    await clearWorkerVisit();
    return null;
  }
  if (!(tab.discarded && isIdleUrl(tab.url))) {
    tab = visit?.workerId === tabId
      ? await (visit.idle ||= moveWorkerToIdle(tabId))
      : await moveWorkerToIdle(tabId);
    if (!tab) {
      await clearWorkerVisit();
      return null;
    }
    if (!(tab.discarded && isIdleUrl(tab.url)) && !(tab.status === "complete" && isIdleUrl(tab.url))) {
      const apps = await listAppLightTabs();
      if (!apps.length) {
        await clearWorkerVisit();
        return null;
      }
      const recreated = await recreateWorkerTab(tab.id);
      await clearWorkerVisit();
      return recreated;
    }
  }
  const parkedId = await discardParkedWorker(tab.id);
  await clearWorkerVisit();
  return isTabId(parkedId) ? parkedId : tab.id;
}

async function userHasRealSite(url) {
  const workerId = await workerTabIdStored();
  const tabs = await api.tabs.query({});
  return tabs.some((t) => {
    if (!isTabId(t.id) || t.id === workerId) return false;
    if (t.pinned && t.mutedInfo && t.mutedInfo.muted) return false;
    return sameAddress(t.url, url) || sameAddress(t.pendingUrl, url);
  });
}

async function listAppLightTabs() {
  await loadReaderTestHost();
  const tabs = await api.tabs.query({});
  const out = [];
  for (const t of tabs) {
    if (!isTabId(t.id) || !isLightUrl(t.url)) continue;
    const original = parseLightUrl(t.url).original;
    if (!isWebUrl(original)) continue;
    const entry = await entryOfLightTab(t.id);
    const url = (entry && entry.url) || original;
    if (isReaderUrl(url) || (entry && entry.mailOk && entry.refreshMode === "mail")) continue;
    const app = Boolean(
      (entry && (entry.appCopy || entry.refreshMode === "app" || entry.refreshMode === "mail")) ||
      isGmailUrl(original)
    );
    if (!app) continue;
    out.push({
      tabId: t.id,
      url: (entry && entry.url) || original,
      last: (entry && (entry.refreshedAt || entry.createdAt)) || 0,
      mailOk: Boolean(entry && entry.mailOk),
      gmail: isGmailUrl((entry && entry.url) || original) || Boolean(entry && entry.mailOk),
    });
  }
  const firstGot = await api.storage.session.get(RECOVER_FIRST_KEY);
  const first = Array.isArray(firstGot[RECOVER_FIRST_KEY]) ? firstGot[RECOVER_FIRST_KEY] : [];
  out.sort((a, b) => {
    const ia = first.indexOf(a.url);
    const ib = first.indexOf(b.url);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
    return a.last - b.last;
  });
  return out;
}

async function notifyLight(tabId, msg) {
  try {
    await api.tabs.sendMessage(tabId, msg);
    return true;
  } catch {
    // La pagina leggera potrebbe non essere in ascolto.
    return false;
  }
}

async function visitAppOnceLimited(visit, item, skipped) {
  try {
    return await withTimeout(Promise.race([skipped, visitAppOnce(visit, item)]), VISIT_HARD_MS);
  } catch {
    if (visit.cancelled) return APP_VISIT_SKIPPED;
    visit.stopped = true;
    visit.recreating = true;
    await withTimeout(recreateWorkerTab(visit.workerId), APP_TURN_MS + 1000 - VISIT_HARD_MS).catch(() => {});
    return { ok: false, reason: "Il sito non si è caricato in tempo." };
  }
}

async function parkWorkerTabLimited(tabId, visit) {
  try {
    return await withTimeout(parkWorkerTab(tabId, visit), IDLE_WAIT_MS + DISCARD_HARD_MS + 1000);
  } catch {
    return recreateWorkerTab(tabId);
  }
}

async function visitAppOnce(visit, item) {
  const workerId = visit.workerId;
  const url = item.url;
  if (restoringOrigins.has(visit.origin)) return APP_VISIT_SKIPPED;
  if (await readAppBlock(url)) {
    return { ok: false, reason: await readAppBlock(url), blocked: true };
  }
  if (await userHasRealSite(url)) {
    return { ok: false, reason: "Il sito vero è aperto: salto l'aggiornamento.", skipped: true };
  }
  const last = await readAppLast(url);
  if (Date.now() - last < appGapMs) {
    return { ok: false, reason: "Questa app è stata aggiornata da poco.", wait: true };
  }
  await writeAppLast(url);
  const epoch = visitEpoch;
  const beforeVisit = await api.tabs.get(workerId).catch(() => null);
  if (visit.stopped) return APP_VISIT_SKIPPED;
  await rememberWorkerVisit(beforeVisit, url);
  // Il controllo e l'avvio della navigazione devono restare nello stesso turno.
  if (visit.stopped || restoringOrigins.has(visit.origin)) return APP_VISIT_SKIPPED;
  visit.navigating = true;
  try {
    await api.tabs.update(workerId, { url, muted: true });
  } catch {
    return { ok: false, reason: "Non riesco ad aprire l'app." };
  }
  if (visit.stopped) return APP_VISIT_SKIPPED;
  await keepWorkerInactive(workerId);
  const started = Date.now();
  let loaded = null;
  while (Date.now() - started < appMaxMs) {
    if (visit.stopped) return APP_VISIT_SKIPPED;
    if (epoch !== visitEpoch || (await isMasterOff())) {
      return { ok: false, reason: "Aggiornamento interrotto." };
    }
    const t = await api.tabs.get(workerId).catch(() => null);
    if (!t) return { ok: false, reason: "La scheda di lavoro si è chiusa." };
    if (t.status === "complete" && appVisitLanded(t.url, url)) {
      loaded = t;
      break;
    }
    await sleep(100);
  }
  if (!loaded || !appVisitLanded(loaded.url, url)) {
    return { ok: false, reason: "Il sito non si è caricato in tempo." };
  }
  if (loaded.url && /^chrome-error:|^about:neterror/i.test(loaded.url)) {
    return { ok: false, reason: "Il sito non si è caricato." };
  }
  if (urlLooksLogin(loaded.url) && !sameAddress(loaded.url, url)) {
    const until = Math.min(Date.now() + loginBounceMs, started + appMaxMs);
    while (Date.now() < until) {
      if (visit.stopped) return APP_VISIT_SKIPPED;
      if (epoch !== visitEpoch || (await isMasterOff())) {
        return { ok: false, reason: "Aggiornamento interrotto." };
      }
      const t = await api.tabs.get(workerId).catch(() => null);
      if (!t) return { ok: false, reason: "La scheda di lavoro si è chiusa." };
      if (visit.stopped) return APP_VISIT_SKIPPED;
      await keepWorkerInactive(workerId);
      if (t.status === "complete" && sameAddress(t.url, url)) {
        loaded = t;
        break;
      }
      const left = until - Date.now();
      if (left > 0) await sleep(Math.min(100, left));
    }
    if (visit.stopped) return APP_VISIT_SKIPPED;
    if (epoch !== visitEpoch || (await isMasterOff())) {
      return { ok: false, reason: "Aggiornamento interrotto." };
    }
  }
  const prevEntry = await entryOfLightTab(item.tabId);
  if (visit.stopped) return APP_VISIT_SKIPPED;
  const prevChars = entryTextChars(prevEntry);
  const prevWasLogin = Boolean(
    globalThis.cartavelinaAuth &&
    cartavelinaAuth.copyLooksLogin(prevEntry && prevEntry.title, (prevEntry && prevEntry.blocks || []).map((b) => (b.s ? b.s.map((s) => s.t).join("") : b.t || "")).join(" "))
  );
  if (!sameVisitHost(loaded.url, url)) {
    const auth = classifyTabAuth(await runInTab(workerId, inspectLoginInPage).catch(() => null), url, prevWasLogin);
    if (visit.stopped) return APP_VISIT_SKIPPED;
    if (urlLooksLogin(loaded.url) || auth.login) {
      const hit = await noteLoginHit(item.tabId, "login");
      return { ok: false, reason: "Accesso scaduto.", login: true, wait: hit.wait, confirmed: hit.confirmed, retryMs: hit.retryMs };
    }
    if (auth.challenge) {
      const hit = await noteLoginHit(item.tabId, "challenge");
      return { ok: false, reason: "Il sito chiede una verifica.", challenge: true, wait: hit.wait, confirmed: hit.confirmed, retryMs: hit.retryMs };
    }
    return { ok: false, reason: "Il sito ha cambiato indirizzo." };
  }
  if (urlLooksLogin(loaded.url) && cartavelinaAuth.leftOwnAddress(url, loaded.url)) {
    const hit = await noteLoginHit(item.tabId, "login");
    return { ok: false, reason: "Accesso scaduto.", login: true, wait: hit.wait, confirmed: hit.confirmed, retryMs: hit.retryMs };
  }
  let prev = null;
  let stableSince = 0;
  while (Date.now() - started < appMaxMs) {
    if (visit.stopped) return APP_VISIT_SKIPPED;
    if (epoch !== visitEpoch || (await isMasterOff())) {
      return { ok: false, reason: "Aggiornamento interrotto." };
    }
    const nowTab = await api.tabs.get(workerId).catch(() => null);
    if (!nowTab) return { ok: false, reason: "La scheda di lavoro si è chiusa." };
    if (visit.stopped) return APP_VISIT_SKIPPED;
    await keepWorkerInactive(workerId);
    if (visit.stopped) return APP_VISIT_SKIPPED;
    let len = 0;
    try {
      len = (await runInTab(workerId, pageTextLen)) || 0;
    } catch {
      await sleep(200);
      continue;
    }
    if (visit.stopped) return APP_VISIT_SKIPPED;
    let auth = { login: false, challenge: false };
    try {
      const info = await runInTab(workerId, inspectLoginInPage);
      auth = classifyTabAuth(info, url, prevWasLogin);
    } catch {
      auth = { login: false, challenge: false };
    }
    if (visit.stopped) return APP_VISIT_SKIPPED;
    if (auth.login) {
      const hit = await noteLoginHit(item.tabId, "login");
      return { ok: false, reason: "Accesso scaduto.", login: true, wait: hit.wait, confirmed: hit.confirmed, retryMs: hit.retryMs };
    }
    if (auth.challenge) {
      const hit = await noteLoginHit(item.tabId, "challenge");
      return { ok: false, reason: "Il sito chiede una verifica.", challenge: true, wait: hit.wait, confirmed: hit.confirmed, retryMs: hit.retryMs };
    }
    if (prev != null && len === prev) {
      if (!stableSince) stableSince = Date.now();
      if (Date.now() - stableSince >= appStableMs) {
        const short = len < 200 || (prevChars > 0 && len < prevChars * 0.8);
        if (!short || Date.now() - started >= appReadyMs) break;
      }
    } else {
      stableSince = 0;
    }
    prev = len;
    await sleep(200);
  }
  if (visit.stopped) return APP_VISIT_SKIPPED;
  let extraction;
  try {
    extraction = await distillTab(workerId, Boolean(prevEntry && prevEntry.appCopy));
  } catch {
    extraction = null;
  }
  const now = await api.tabs.get(workerId).catch(() => null);
  if (visit.stopped) return APP_VISIT_SKIPPED;
  if (!now || !appVisitLanded(now.url, url)) {
    return { ok: false, reason: "Non riesco a leggere l'app." };
  }
  if (!sameVisitHost(now.url, url) && !urlLooksLogin(now.url)) {
    return { ok: false, reason: "Il sito ha cambiato indirizzo." };
  }
  if (!extraction || !entryTextChars(extraction)) return { ok: false, reason: "Ultimo aggiornamento non riuscito" };
  await rememberMailSession(workerId, now.url).catch(() => {});
  return { ok: true, extraction };
}

async function saveAppExtraction(item, extraction) {
  const entry = await entryOfLightTab(item.tabId);
  if (!entry) return { ok: false };
  const token = await tokenOfLightTab(item.tabId);
  if (!token) return { ok: false };
  const next = {
    ...entry,
    blocks: extraction.blocks || entry.blocks,
    title: extraction.title || entry.title,
    refreshedAt: Date.now(),
    refreshFail: false,
    refreshBaseline: true,
    appCopy: true,
    shortAppRounds: 0,
    refreshMode: item.gmail && entry.mailOk ? "mail" : "app",
    refreshWay: item.gmail && entry.mailOk ? "posta" : "app",
  };
  if (!Array.isArray(entry.blocks) || entry.blocks.length === 0) {
    try {
      await api.storage.session.set({ [pageKey(token)]: next });
    } catch {
      // Quota piena: la pagina riceve comunque il testo.
    }
    await notifyLight(item.tabId, { cmd: "app_result", extraction });
    return { ok: true };
  }
  const delivered = await notifyLight(item.tabId, { cmd: "app_result", extraction });
  if (delivered) return { ok: true };
  const prevChars = entryTextChars(entry);
  const newChars = extraction && typeof extraction.chars === "number" ? extraction.chars : entryTextChars({ blocks: extraction && extraction.blocks });
  if (prevChars > 0 && newChars < prevChars * 0.6) {
    const rounds = (entry.shortAppRounds || 0) + 1;
    if (rounds < 3) {
      try {
        await api.storage.session.set({ [pageKey(token)]: { ...entry, shortAppRounds: rounds, refreshFail: true } });
      } catch {
        // Quota piena: la copia precedente resta.
      }
      return { ok: false, kept: true, reason: "Ultimo aggiornamento non riuscito" };
    }
  }
  try {
    await api.storage.session.set({ [pageKey(token)]: next });
  } catch {
    // Quota piena: la pagina riceve comunque il testo.
  }
  return { ok: true };
}

let appRoundChain = Promise.resolve();

function runAppRound() {
  const job = appRoundChain.then(() => runAppRoundNow());
  appRoundChain = job.then(() => undefined, () => undefined);
  return job;
}

async function runAppRoundNow() {
  if (await isMasterOff()) {
    await closeWorkerTab();
    return { ok: true, skipped: true };
  }
  if (await appPaused()) return { ok: false, paused: true };
  const apps = await listAppLightTabs();
  if (!apps.length) {
    await closeWorkerTab();
    return { ok: true, empty: true };
  }
  const results = [];
  const queued = [];
  for (const item of apps) {
    if (item.gmail && item.mailOk) {
      const gmailLast = await readMap(GMAIL_WORKER_KEY);
      const last = typeof gmailLast[item.url] === "number" ? gmailLast[item.url] : 0;
      if (Date.now() - last < gmailWorkerMs) continue;
    }
    const last = await readAppLast(item.url);
    if (Date.now() - last < appGapMs && !(item.gmail && item.mailOk)) continue;
    await enqueueRefresh(item.tabId, { force: true });
    queued.push(item.tabId);
  }
  const waits = queued.map((id) => waitRefreshTab(id, APP_TURN_MS + 8000));
  pumpRefreshQueue().catch(() => {});
  if (waits.length) await Promise.all(waits);
  for (const item of apps) {
    const entry = await entryOfLightTab(item.tabId);
    results.push({
      url: item.url,
      ok: Boolean(entry && Array.isArray(entry.blocks) && entry.blocks.length),
      extraction: entry ? { title: entry.title, blocks: entry.blocks, chars: 1, app: true } : undefined,
    });
  }
  return { ok: true, results };
}

async function appRefreshFromLight(sender, msg) {
  if (!isLightSender(sender)) return { ok: false, reason: "Richiesta non valida." };
  if (await isMasterOff()) return { ok: false, reason: "Cartavelina è spenta." };
  if (await appPaused()) {
    return { ok: false, paused: true, reason: "Aggiornamento delle app spento fino al prossimo avvio del browser" };
  }
  const original = parseLightUrl(sender.url || sender.tab.url || "").original;
  const entry = await entryOfLightTab(sender.tab.id);
  const url = (entry && entry.url) || original;
  if (msg && msg.priority && url) {
    const firstGot = await api.storage.session.get(RECOVER_FIRST_KEY);
    const list = Array.isArray(firstGot[RECOVER_FIRST_KEY]) ? firstGot[RECOVER_FIRST_KEY] : [];
    if (!list.includes(url)) list.unshift(url);
    await api.storage.session.set({ [RECOVER_FIRST_KEY]: list.slice(0, 50) });
  }
  if (refreshCurrentTabId === sender.tab.id) {
    return refreshOneAppNow(sender.tab.id, true);
  }
  const waited = await requestRefreshNow(sender.tab.id, { force: true });
  if (waited && waited.ok && waited.extraction) return waited;
  const fresh = await entryOfLightTab(sender.tab.id);
  if (fresh && Array.isArray(fresh.blocks) && fresh.blocks.length) {
    return { ok: true, extraction: { title: fresh.title, blocks: fresh.blocks, chars: 1, app: true } };
  }
  return waited && waited.reason ? waited : { ok: false, reason: "Aggiornamento non riuscito." };
}

// L'elenco di Gmail arriva dal suo feed: l'app intera non serve, e la scheda di lavoro si chiude se è l'ultima.
async function gmailFeedOk(sender) {
  if (!isLightSender(sender)) return { ok: false };
  if (await isMasterOff()) return { ok: true };
  const apps = await listAppLightTabs();
  if (!apps.length) await closeWorkerTab();
  return { ok: true };
}

async function appStatus() {
  return {
    paused: await appPaused(),
    blocked: await readMap(APP_BLOCK_KEY),
    workerTab: await workerTabIdStored(),
  };
}

async function protectLightTab(tabId) {
  if (!isTabId(tabId)) return;
  try {
    await api.tabs.update(tabId, { autoDiscardable: false });
  } catch {
    // La scheda può essere già chiusa o ancora in caricamento.
  }
}

async function ensureRefreshAlarm() {
  try {
    const existing = await api.alarms.get(REFRESH_ALARM);
    if (existing) return;
  } catch {
    // Se la lettura fallisce si ricrea comunque.
  }
  try {
    api.alarms.create(REFRESH_ALARM, { periodInMinutes: 1 });
  } catch {
    // Il prossimo avvio riprova.
  }
}

function lightTabNeedsWake(tab) {
  if (!tab || !isTabId(tab.id) || !isLightUrl(tab.url)) return false;
  if (isIdleUrl(tab.url)) return false;
  return Boolean(tab.discarded || tab.status === "unloaded");
}

async function waitLightTabLoaded(tabId, url, ms) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    let now = isTabId(tabId) ? await api.tabs.get(tabId).catch(() => null) : null;
    if (!now && url) {
      const tabs = await api.tabs.query({});
      now = tabs.find((t) => t.url === url) || null;
    }
    if (!now) return null;
    if (!now.discarded && now.status === "complete") return now;
    await sleep(100);
  }
  return isTabId(tabId) ? api.tabs.get(tabId).catch(() => null) : null;
}

// Se cade il processo delle estensioni muoiono tutte le copie, ma Chrome le dà ancora per caricate: nessuno risponde più.
async function lightTabIsDead(tab) {
  if (!isTabId(tab.id) || !isLightUrl(tab.url) || isIdleUrl(tab.url) || tab.status !== "complete") return false;
  for (let i = 0; i < 2; i++) {
    if (i) await sleep(500);
    try {
      await withTimeout(api.tabs.sendMessage(tab.id, { cmd: "ci_sei" }), 2000);
      return false;
    } catch (err) {
      if (!/receiving end does not exist/i.test(String(err && err.message))) return false; // lenta, non morta
    }
  }
  const now = await api.tabs.get(tab.id).catch(() => null);
  return Boolean(now && now.url === tab.url && now.status === "complete");
}

async function wakeUnloadedLightTabsNow() {
  if (await isMasterOff()) return;
  const tabs = await api.tabs.query({});
  const workerId = await workerTabIdStored();
  const dead = new Set();
  await Promise.all(tabs.map(async (t) => { if (await lightTabIsDead(t)) dead.add(t.id); }));
  if (dead.size) await noteTrouble("copie morte riaperte: " + dead.size);
  const need = tabs.filter((t) => (lightTabNeedsWake(t) || dead.has(t.id)) && t.id !== workerId && !isIdleUrl(t.url));
  need.sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));
  let next = 0;
  async function loadOne() {
    while (next < need.length) {
      const tab = need[next];
      next += 1;
      if (!tab) continue;
      try {
        await api.tabs.reload(tab.id);
      } catch {
        continue;
      }
      const loaded = await waitLightTabLoaded(tab.id, tab.url, WAKE_LOAD_MS);
      const id = loaded && isTabId(loaded.id) ? loaded.id : tab.id;
      await protectLightTab(id);
    }
  }
  const workers = Math.min(WAKE_LOAD_MAX, need.length);
  if (!workers) return;
  await Promise.all(Array.from({ length: workers }, () => loadOne()));
}

function wakeUnloadedLightTabs() {
  if (wakeUnloadedPromise) return wakeUnloadedPromise;
  wakeUnloadedPromise = wakeUnloadedLightTabsNow().finally(() => {
    wakeUnloadedPromise = null;
  });
  return wakeUnloadedPromise;
}

async function lightTabMissingEntry(tab) {
  const token = tokenFromLightUrl(tab && tab.url);
  if (!token) return false;
  try {
    const got = await api.storage.session.get(pageKey(token));
    const entry = got[pageKey(token)];
    if (!entry) return true;
    if (entry.textLost) return false;
    return !(Array.isArray(entry.blocks) && entry.blocks.length);
  } catch {
    return true;
  }
}

async function diskManifestVersion() {
  try {
    const res = await fetch(api.runtime.getURL("manifest.json"), { cache: "no-store" });
    const man = await res.json();
    return man && typeof man.version === "string" ? man.version : "";
  } catch {
    return "";
  }
}

async function collectLightRecordsForReload() {
  const got = await api.storage.local.get("openLightTabs");
  const stored = Array.isArray(got.openLightTabs) ? got.openLightTabs : [];
  const byUrl = new Map();
  for (const item of stored) {
    if (item && typeof item.url === "string" && item.url) byUrl.set(item.url, item);
  }
  const tabs = await api.tabs.query({});
  tabs.sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index));
  const live = [];
  const seen = new Set();
  for (const t of tabs) {
    if (!isLightUrl(t.url)) continue;
    const original = originalOfLight(t);
    if (!isWebUrl(original)) continue;
    const prev = byUrl.get(original) || {};
    const title = cartavelinaTitle(t.title || prev.title).slice(0, 300);
    const rec = {
      url: original,
      tabId: t.id,
      title,
      windowId: t.windowId,
      index: t.index,
      pinned: Boolean(t.pinned),
    };
    if (t.active) rec.active = true;
    if (typeof t.groupId === "number" && t.groupId >= 0) rec.groupId = t.groupId;
    else if (typeof prev.groupId === "number" && prev.groupId >= 0) rec.groupId = prev.groupId;
    live.push(rec);
    seen.add(original);
  }
  for (const item of stored) {
    if (!item || typeof item.url !== "string" || seen.has(item.url)) continue;
    live.push(item);
  }
  return live;
}

function reloadBlockedNow() {
  return Boolean(
    appRoundBusy ||
    workPumping ||
    workJobs.length ||
    restoringIds.size ||
    (lightRestorePromise && !lightRestoreDone)
  );
}

// Il worker appena svegliato sta ancora ripartendo: si aspetta che finisca, invece di rinunciare ogni minuto.
async function waitReloadFree(ms) {
  const until = Date.now() + ms;
  while (reloadBlockedNow()) {
    if (Date.now() >= until) return false;
    await sleep(200);
  }
  return true;
}

async function maybeReloadFromAlarm() {
  const disk = await diskManifestVersion();
  if (!disk || disk === WORKER_VERSION) {
    try { await api.storage.session.remove(HEAL_SEEN_KEY); } catch { /* ok */ }
    return false;
  }
  let seen = "";
  try {
    const got = await api.storage.session.get(HEAL_SEEN_KEY);
    seen = typeof got[HEAL_SEEN_KEY] === "string" ? got[HEAL_SEEN_KEY] : "";
  } catch {
    seen = "";
  }
  if (seen !== disk) {
    try { await api.storage.session.set({ [HEAL_SEEN_KEY]: disk }); } catch { /* ok */ }
    return false;
  }
  if (!(await waitReloadFree(8000))) return false;
  const flags = await api.storage.local.get(["healVersion", "healAt"]);
  const lastAt = typeof flags.healAt === "number" ? flags.healAt : 0;
  if (flags.healVersion === disk && Date.now() - lastAt < HEAL_GAP_MS) return false;
  const list = await collectLightRecordsForReload();
  await api.storage.local.set({
    openLightTabs: list,
    healVersion: disk,
    healAt: Date.now(),
  });
  api.runtime.reload();
  return true;
}

function emptyRefreshQueue() {
  return {
    items: [],
    current: null,
    roundRunning: false,
    roundStartedAt: 0,
    done: 0,
  };
}

async function readRefreshQueue() {
  try {
    const got = await api.storage.session.get(REFRESH_QUEUE_KEY);
    const raw = got[REFRESH_QUEUE_KEY];
    if (!raw || typeof raw !== "object") return emptyRefreshQueue();
    return {
      items: Array.isArray(raw.items) ? raw.items.filter((item) => item && isTabId(item.tabId)) : [],
      current: raw.current && isTabId(raw.current.tabId) ? raw.current : null,
      roundRunning: raw.roundRunning === true,
      roundStartedAt: typeof raw.roundStartedAt === "number" ? raw.roundStartedAt : 0,
      done: typeof raw.done === "number" ? raw.done : 0,
    };
  } catch {
    return emptyRefreshQueue();
  }
}

async function writeRefreshQueue(state) {
  try {
    await api.storage.session.set({ [REFRESH_QUEUE_KEY]: state });
  } catch {
    // Senza sessione il prossimo allarme ricostruisce il giro.
  }
}

async function clearRefreshQueue() {
  refreshCurrentTabId = null;
  await withRefreshQueueLock(async () => {
    await writeRefreshQueue(emptyRefreshQueue());
  });
}

function resolveRefreshWaiters(tabId, result) {
  for (let i = refreshWaiters.length - 1; i >= 0; i--) {
    if (refreshWaiters[i].tabId !== tabId) continue;
    refreshWaiters[i].resolve(result);
    refreshWaiters.splice(i, 1);
  }
}

function waitRefreshTab(tabId, ms) {
  return new Promise((resolve) => {
    const waiter = { tabId, resolve };
    refreshWaiters.push(waiter);
    setTimeout(() => {
      const i = refreshWaiters.indexOf(waiter);
      if (i >= 0) {
        refreshWaiters.splice(i, 1);
        resolve({ ok: false, reason: "tempo scaduto" });
      }
    }, ms);
  });
}

async function lastReadOfLight(tab) {
  const missing = await lightTabMissingEntry(tab);
  if (missing) return 0;
  const entry = await entryOfLightTab(tab.id);
  if (!entry) return 0;
  return entry.refreshedAt || entry.createdAt || 0;
}

async function refreshKindOfTab(tab) {
  await loadReaderTestHost();
  const original = originalOfLight(tab);
  const entry = await entryOfLightTab(tab.id);
  const url = (entry && entry.url) || original;
  if (isReaderUrl(url)) return "html";
  if (isGmailUrl(url) || (entry && (entry.refreshMode === "mail" || entry.mailOk))) return "feed";
  if (entry && (entry.appCopy || entry.refreshMode === "app")) return "app";
  return "html";
}

async function listLightTabsInOrder() {
  const tabs = await api.tabs.query({});
  const workerId = await workerTabIdStored();
  return tabs
    .filter((t) => isTabId(t.id) && t.id !== workerId && isLightUrl(t.url) && !isIdleUrl(t.url))
    .sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index));
}

async function notePaceFail(url) {
  const map = await readMap(APP_PACE_KEY);
  const prev = map[url];
  const every = Math.min(appPaceMax, (prev?.at ? prev.every : 1) * 2);
  await writeMap(APP_PACE_KEY, { ...map, [url]: { every, at: Date.now() } });
}

async function notePace(url) {
  const map = await readMap(APP_PACE_KEY);
  const next = { ...map };
  delete next[url];
  next[url] = { every: 1 };
  await writeMap(APP_PACE_KEY, next);
}

async function buildRefreshRoundItems() {
  const pace = await readMap(APP_PACE_KEY);
  const settings = await getSettings();
  const interval = settings.refreshMinutes > 0 ? settings.refreshMinutes * 60 * 1000 : 0;
  const tabs = await listLightTabsInOrder();
  const due = [];
  const empty = [];
  for (const tab of tabs) {
    if (tab.discarded || tab.status === "unloaded") continue;
    const missing = await lightTabMissingEntry(tab);
    const last = await lastReadOfLight(tab);
    const item = {
      tabId: tab.id,
      last,
      priority: missing,
      force: missing,
      kind: await refreshKindOfTab(tab),
    };
    if (missing) {
      empty.push(item);
      continue;
    }
    if (!interval) continue;
    const own = (item.kind === "app" && pace[originalOfLight(tab)]) || {};
    // Nei dati vecchi solo i fallimenti hanno una data.
    const every = own.at ? Math.min(appPaceMax, own.every || 1) : 1;
    const since = Math.max(last || 0, own.at || 0);
    // Mezzo giro di tolleranza: la lettura finisce sempre un po' dopo la sveglia.
    if (since && Date.now() - since < interval * (every - 0.5)) continue;
    due.push(item);
  }
  // Prima le letture leggere, poi le app da quella ferma da più tempo.
  due.sort((a, b) => ((a.kind === "app") - (b.kind === "app")) || (a.last - b.last) || 0);
  return empty.concat(due);
}

async function enqueueRefresh(tabId, opts) {
  if (!isTabId(tabId) || (await isMasterOff())) return;
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !isLightUrl(tab.url) || isIdleUrl(tab.url)) return;
  const priority = Boolean(opts && opts.priority);
  const force = Boolean(opts && opts.force) || priority;
  const item = {
    tabId,
    last: await lastReadOfLight(tab),
    priority,
    force,
    kind: await refreshKindOfTab(tab),
  };
  await withRefreshQueueLock(async () => {
    const st = await readRefreshQueue();
    if (st.current && st.current.tabId === tabId) return;
    st.items = st.items.filter((row) => row.tabId !== tabId);
    if (priority) st.items.unshift(item);
    else st.items.push(item);
    if (!st.roundRunning) {
      st.roundRunning = true;
      st.roundStartedAt = Date.now();
      st.done = 0;
    }
    await writeRefreshQueue(st);
  });
}

async function sendLightTurn(tabId, kind, ms) {
  const started = Date.now();
  let lastReason = "tempo scaduto";
  while (Date.now() - started < ms) {
    const left = Math.max(200, ms - (Date.now() - started));
    try {
      await withTimeout(api.tabs.sendMessage(tabId, { cmd: "refresh_turn", kind }), left);
      return { ok: true };
    } catch (err) {
      lastReason = (err && err.message) || "tempo scaduto";
      const tab = await api.tabs.get(tabId).catch(() => null);
      if (!tab || !isLightUrl(tab.url)) return { ok: false, reason: "La copia leggera non esiste più." };
      if (/timeout/i.test(lastReason)) return { ok: false, reason: "tempo scaduto" };
      if (Date.now() - started >= ms) break;
      await sleep(200);
    }
  }
  return { ok: false, reason: lastReason };
}

async function noteGmailWorker(url, ok) {
  if (!isWebUrl(url)) return;
  const map = { ...(await readMap(GMAIL_WORKER_KEY)) };
  if (ok) map[url] = Date.now();
  else map[url] = Date.now() - gmailWorkerMs + GMAIL_FAIL_WAIT_MS;
  await api.storage.session.set({ [GMAIL_WORKER_KEY]: map });
}

async function dropRecoverFirst(url) {
  if (!url) return;
  const firstGot = await api.storage.session.get(RECOVER_FIRST_KEY);
  const first = Array.isArray(firstGot[RECOVER_FIRST_KEY]) ? firstGot[RECOVER_FIRST_KEY].filter((u) => u !== url) : [];
  await api.storage.session.set({ [RECOVER_FIRST_KEY]: first });
}

async function extractionFromLight(tabId) {
  const entry = await entryOfLightTab(tabId);
  if (!entry || !Array.isArray(entry.blocks) || !entry.blocks.length) return null;
  return { title: entry.title, blocks: entry.blocks, chars: entryTextChars(entry), app: true };
}

async function waitAppVisitIdle(ms) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const chain = appVisitChain;
    const busy = appVisitBusy || appVisitByTab.size > 0;
    if (!busy) {
      await Promise.race([chain.then(() => undefined, () => undefined), sleep(40)]);
      if (!appVisitBusy && appVisitByTab.size === 0 && appVisitChain === chain) return;
    } else {
      await sleep(50);
    }
  }
}

function refreshOneAppNow(tabId, force) {
  if (appVisitByTab.has(tabId)) return appVisitByTab.get(tabId);
  const job = appVisitChain.then(() => refreshOneAppNowSerial(tabId, force), () => refreshOneAppNowSerial(tabId, force));
  appVisitChain = job.then(() => undefined, () => undefined);
  appVisitByTab.set(tabId, job);
  job.finally(() => {
    if (appVisitByTab.get(tabId) === job) appVisitByTab.delete(tabId);
  });
  return job;
}

async function refreshOneAppNowSerial(tabId, force) {
  if (await isMasterOff()) return { ok: false, reason: "Cartavelina è spenta." };
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !isLightUrl(tab.url)) return { ok: false, reason: "La copia leggera non esiste più." };
  if (await appPaused()) {
    return { ok: false, paused: true, reason: "Aggiornamento delle app spento fino al prossimo avvio del browser" };
  }
  const original = originalOfLight(tab);
  const entry = await entryOfLightTab(tabId);
  const url = (entry && entry.url) || original;
  if (!isWebUrl(url)) return { ok: false, reason: "Indirizzo originale non valido." };
  if (refreshCurrentTabId === tabId && refreshTurnVisited.has(tabId)) {
    const extraction = await extractionFromLight(tabId);
    if (extraction) return { ok: true, extraction };
  }
  const item = {
    tabId,
    url,
    last: (entry && (entry.refreshedAt || entry.createdAt)) || 0,
    mailOk: Boolean(entry && entry.mailOk),
    gmail: isGmailUrl(url) || Boolean(entry && entry.mailOk),
  };
  const prevGap = appGapMs;
  if (force) appGapMs = 0;
  appRoundBusy = true;
  appVisitBusy = true;
  let visit = null;
  try {
    traceStep("prendo la scheda di lavoro", hostOf(url));
    const workerId = await ensureWorkerTab();
    if (!workerId) return { ok: false, reason: "Scheda di lavoro non disponibile." };
    traceStep("visito", hostOf(url));
    visit = { workerId, origin: new URL(url).origin };
    const skipped = new Promise((resolve) => {
      visit.cancel = () => {
        visit.cancelled = true;
        visit.stopped = true;
        resolve(APP_VISIT_SKIPPED);
      };
    });
    activeAppVisit = visit;
    const read = await visitAppOnceLimited(visit, item, skipped);
    const r = visit.cancelled ? APP_VISIT_SKIPPED : read;
    if (r.ok && r.extraction) {
      await saveAppExtraction(item, r.extraction);
      await notePace(original).catch(() => {});
      await clearLoginHit(tabId);
      await dropRecoverFirst(url);
      if (item.gmail) await noteGmailWorker(url, true);
    } else if (!r.ok) {
      if (item.gmail) await noteGmailWorker(url, false);
      if (r.login || r.challenge) {
        await notifyLight(tabId, { cmd: "login_wait", retryMs: r.retryMs || loginConfirmMs, kind: r.challenge ? "challenge" : "login" });
      } else if (r.blocked) {
        await notifyLight(tabId, { cmd: "app_blocked", reason: r.reason });
      } else if (!r.wait && !r.skipped) await notePaceFail(original).catch(() => {});
    }
    refreshTurnVisited.add(tabId);
    return r.ok && r.extraction ? { ok: true, extraction: r.extraction } : r;
  } finally {
    appGapMs = prevGap;
    try {
      traceStep("parcheggio", hostOf(url));
      const id = await workerTabIdStored();
      if (id) await parkWorkerTabLimited(id, visit);
      const apps = await listAppLightTabs();
      if (!apps.length) await closeWorkerTab();
    } finally {
      if (activeAppVisit === visit) activeAppVisit = null;
      appRoundBusy = false;
      appVisitBusy = false;
    }
  }
}

async function processRefreshItem(item) {
  const tabId = item.tabId;
  refreshCurrentTabId = tabId;
  refreshTurnAt = Date.now();
  refreshTurnVisited.clear();
  const tab = await api.tabs.get(tabId).catch(() => null);
  const host = tab ? hostOf(originalOfLight(tab)) : "";
  traceStep("scheda", host);
  if (!tab || !isLightUrl(tab.url) || isIdleUrl(tab.url)) {
    refreshCurrentTabId = null;
    return { ok: false };
  }
  const missing = await lightTabMissingEntry(tab);
  const kind = item.kind || (await refreshKindOfTab(tab));
  let result = { ok: false };
  const visitBound = VISIT_HARD_MS + APP_TURN_MS + 8000;
  try {
    const needsVisitWait = missing || kind === "app" || kind === "feed";
    const ms = needsVisitWait ? APP_TURN_MS + 8000 : HTML_TURN_MS;
    result = await sendLightTurn(tabId, kind, ms);
    traceStep("risposta " + (result.ok ? "ok" : result.reason || "no"), host);
    await waitAppVisitIdle(visitBound);
    traceStep("visita finita", host);
    const after = await api.tabs.get(tabId).catch(() => null);
    const answered = after ? Boolean(await extractionFromLight(tabId)) : false;
    if (missing && after && (await lightTabMissingEntry(after)) && !answered) {
      result = await sendLightTurn(tabId, kind, Math.min(ms, HTML_TURN_MS));
      await waitAppVisitIdle(visitBound);
    }
  } catch (err) {
    result = { ok: false, reason: err?.message || "Aggiornamento non riuscito." };
    await waitAppVisitIdle(visitBound);
  }
  refreshCurrentTabId = null;
  resolveRefreshWaiters(tabId, result);
  return result;
}

async function finishRefreshRound(st) {
  const startedAt = st.roundStartedAt || Date.now();
  const tabs = st.done || 0;
  const ms = Math.max(0, Date.now() - startedAt);
  const lastRefreshRound = { tabs, ms, at: Date.now(), appsPaused: await appPaused() };
  try {
    await api.storage.local.set({ [LAST_REFRESH_ROUND_KEY]: lastRefreshRound });
  } catch {
    // Il popup rilegge al giro dopo.
  }
  await withRefreshQueueLock(async () => {
    const now = await readRefreshQueue();
    if (now.items.length || now.current) return;
    await writeRefreshQueue(emptyRefreshQueue());
  });
  return lastRefreshRound;
}

async function pumpRefreshQueue() {
  if (refreshPumpBusy) return;
  refreshPumpBusy = true;
  const run = ++pumpRun; // un giro abbandonato dal guardiano non deve toccare quello nuovo
  traceStep("giro");
  try {
    while (run === pumpRun) {
      if (await isMasterOff()) {
        await clearRefreshQueue();
        break;
      }
      const next = await withRefreshQueueLock(async () => {
        const st = await readRefreshQueue();
        if (st.current && isTabId(st.current.tabId)) {
          st.items = [st.current, ...st.items.filter((item) => item.tabId !== st.current.tabId)];
          st.current = null;
        }
        const item = st.items[0];
        if (!item) {
          await writeRefreshQueue(st);
          return null;
        }
        st.current = item;
        st.items = st.items.slice(1);
        st.roundRunning = true;
        if (!st.roundStartedAt) st.roundStartedAt = Date.now();
        await writeRefreshQueue(st);
        return item;
      });
      if (!next) {
        const endState = await readRefreshQueue();
        if (endState.items.length || endState.current) continue;
        if (endState.roundRunning) await finishRefreshRound(endState);
        const again = await readRefreshQueue();
        if (again.items.length || again.current) continue;
        break;
      }
      const isApp = next.kind === "app";
      if (!(isApp && !next.force && roundAppMs >= appRoundMs)) {
        const t0 = Date.now();
        await withTimeout(processRefreshItem(next), itemHardMs).catch(async () => {
          await noteTrouble("scheda oltre il tempo");
          refreshCurrentTabId = null;
          appVisitBusy = false;
          appRoundBusy = false;
          appVisitChain = Promise.resolve();
          appVisitByTab.delete(next.tabId);
        });
        if (isApp) roundAppMs += Date.now() - t0;
      }
      await withRefreshQueueLock(async () => {
        const after = await readRefreshQueue();
        if (after.current && after.current.tabId === next.tabId) after.current = null;
        after.done = (after.done || 0) + 1;
        await writeRefreshQueue(after);
      });
    }
  } finally {
    if (run === pumpRun) {
      refreshPumpBusy = false;
      refreshCurrentTabId = null;
    }
  }
  if (run !== pumpRun || (await isMasterOff())) return;
  const leftover = await readRefreshQueue();
  if (leftover.items.length || leftover.current) await pumpRefreshQueue();
}

async function startRefreshRound() {
  roundAppMs = 0;
  const items = await buildRefreshRoundItems();
  await withRefreshQueueLock(async () => {
    const st = await readRefreshQueue();
    if (st.roundRunning && (st.items.length || st.current)) return;
    await writeRefreshQueue({
      items,
      current: null,
      roundRunning: true,
      roundStartedAt: Date.now(),
      done: 0,
    });
  });
  await pumpRefreshQueue();
}

async function resumeRefreshQueue() {
  await pumpRefreshQueue();
}

async function requestRefreshNow(tabId, opts) {
  if (await isMasterOff()) return { ok: false, reason: "Cartavelina è spenta." };
  const force = Boolean(opts && opts.force);
  await enqueueRefresh(tabId, { priority: true, force: force || Boolean(opts && opts.empty) });
  const kindTab = await api.tabs.get(tabId).catch(() => null);
  const kind = kindTab ? await refreshKindOfTab(kindTab) : "html";
  const missing = kindTab ? await lightTabMissingEntry(kindTab) : false;
  const waitMs = kind === "app" ? APP_TURN_MS + 8000 : HTML_TURN_MS + 2000;
  const pending = waitRefreshTab(tabId, waitMs);
  pumpRefreshQueue().catch(() => {});
  return pending;
}

async function maybeVisitRefresh(tabId) {
  if (await isMasterOff()) return;
  const settings = await getSettings();
  if (settings.wakeOnVisit) return;
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !isLightUrl(tab.url) || isIdleUrl(tab.url)) return;
  const last = await lastReadOfLight(tab);
  if (last && Date.now() - last < VISIT_REFRESH_MS) return;
  await enqueueRefresh(tabId, { priority: true, force: true });
  pumpRefreshQueue().catch(() => {});
}

async function refreshAlarmTick() {
  try {
    return await refreshAlarmTickNow();
  } catch (err) {
    await noteTrouble("errore: " + String((err && err.message) || err).slice(0, 200));
    throw err;
  }
}

async function refreshAlarmTickNow() {
  await pulse("sveglia");
  await ensureRefreshAlarm();
  if (await maybeReloadFromAlarm()) return { ok: true, reloaded: true };
  if (await isMasterOff()) {
    await clearRefreshQueue();
    await restoreLeftoverLightsWhileOff();
    await closeWorkerTab();
    await setMasterBadge();
    return { ok: true, masterOff: true };
  }
  await withTimeout(wakeUnloadedLightTabs(), 45000).catch(() => noteTrouble("risveglio delle copie"));
  if (refreshPumpBusy && Date.now() - pumpStepAt > itemHardMs + 20000) {
    await noteTrouble("giro fermo");
    pumpRun += 1;
    refreshPumpBusy = false;
    refreshQueueChain = Promise.resolve();
  }
  if (refreshPumpBusy) return { ok: true, skipped: true };
  const st = await readRefreshQueue();
  if (st.roundRunning && (st.items.length || st.current)) {
    await resumeRefreshQueue();
    return { ok: true, resumed: true };
  }
  await startRefreshRound();
  return { ok: true };
}

async function onWorkerTabRemoved(tabId) {
  if (closingWorkerTab || discardingWorkerTab) return;
  const stored = await workerTabIdStored();
  if (stored !== tabId) return;
  if (await isMasterOff()) {
    await setWorkerTabId(null);
    await applyWorkerBlockRules(null);
    return;
  }
  const apps = await listAppLightTabs();
  await setWorkerTabId(null);
  await applyWorkerBlockRules(null);
  if (!apps.length) return;
  await setAppPaused(true);
  for (const item of apps) {
    await notifyLight(item.tabId, { cmd: "app_paused" });
  }
}

globalThis.setAppTiming = (opts) => {
  if (!opts || typeof opts !== "object") return;
  if (typeof opts.stableMs === "number") appStableMs = Math.max(0, opts.stableMs);
  if (typeof opts.maxMs === "number") appMaxMs = Math.max(200, opts.maxMs);
  if (typeof opts.loginBounceMs === "number") loginBounceMs = Math.max(0, opts.loginBounceMs);
  if (typeof opts.readyMs === "number") appReadyMs = Math.max(0, opts.readyMs);
  if (typeof opts.gapMs === "number") appGapMs = Math.max(0, opts.gapMs);
  if (typeof opts.itemHardMs === "number") itemHardMs = Math.max(100, opts.itemHardMs);
  if (typeof opts.paceMax === "number") appPaceMax = Math.max(1, opts.paceMax);
  if (typeof opts.roundMs === "number") appRoundMs = Math.max(0, opts.roundMs);
  if (typeof opts.gmailWorkerMs === "number") gmailWorkerMs = Math.max(0, opts.gmailWorkerMs);
  if (typeof opts.readerHost === "string") {
    readerTestHost = opts.readerHost;
    api.storage.local.set({ readerTestHost: opts.readerHost }).catch(() => {});
  }
};
globalThis.setEngineGapMs = (ms) => {
  const n = Number(ms);
  if (Number.isFinite(n) && n >= 0) appGapMs = n;
};
globalThis.runAppRound = runAppRound;
globalThis.kickRefreshAlarm = refreshAlarmTick;
globalThis.wakeUnloadedLightTabs = wakeUnloadedLightTabs;
globalThis.ensureRefreshAlarm = ensureRefreshAlarm;
globalThis.closeOrphanEngineTabs = closeOrphanWorkerTabs;
globalThis.closeOrphanWorkerTabs = closeOrphanWorkerTabs;
globalThis.ensureWorkerTab = ensureWorkerTab;

// ---------- master switch ----------

async function isMasterOff() {
  try {
    const got = await api.storage.local.get("masterOff");
    return got.masterOff === true;
  } catch {
    return false;
  }
}

async function readMasterState() {
  try {
    const got = await api.storage.local.get(["masterOff", "masterTabs", "masterProgress", "masterLeftOpen", "masterBusy"]);
    return {
      masterOff: got.masterOff === true,
      masterTabs: Array.isArray(got.masterTabs) ? got.masterTabs.filter((item) => item && typeof item === "object") : [],
      masterProgress: got.masterProgress && typeof got.masterProgress === "object" ? got.masterProgress : null,
      masterLeftOpen: typeof got.masterLeftOpen === "number" ? got.masterLeftOpen : 0,
      masterBusy: got.masterBusy === true,
    };
  } catch {
    return { masterOff: false, masterTabs: [], masterProgress: null, masterLeftOpen: 0, masterBusy: false };
  }
}

async function writeMasterState(patch) {
  await api.storage.local.set(patch);
}

async function setMasterBadge() {
  try {
    await api.action.setBadgeText({ text: "OFF" });
    await api.action.setBadgeBackgroundColor({ color: "#6e6e73" });
  } catch {
    // Il badge si aggiorna al prossimo elenco.
  }
}

async function setMasterProgress(done, total, phase) {
  const masterProgress = { done: done, total: total, phase: phase };
  try {
    await writeMasterState({ masterProgress, masterBusy: true });
  } catch {
    // Il popup rilegge al giro dopo.
  }
  return masterProgress;
}

function originalUrlOfTab(tab) {
  if (!tab) return "";
  if (isLightUrl(tab.url)) return originalOfLight(tab);
  return isWebUrl(tab.url) ? tab.url : "";
}

async function snapshotLightTabsForMaster() {
  const tabs = await api.tabs.query({});
  tabs.sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index));
  const out = [];
  for (const t of tabs) {
    if (!isTabId(t.id) || !isLightUrl(t.url) || isIdleUrl(t.url)) continue;
    const url = originalOfLight(t);
    if (!isWebUrl(url)) continue;
    const rec = {
      url,
      host: hostOf(url),
      windowId: t.windowId,
      index: t.index,
      pinned: Boolean(t.pinned),
      lightId: t.id,
      active: Boolean(t.active),
    };
    if (typeof t.groupId === "number" && t.groupId >= 0) rec.groupId = t.groupId;
    out.push(rec);
  }
  return out;
}

async function findExistingOriginal(url) {
  if (!isWebUrl(url)) return null;
  const tabs = await api.tabs.query({});
  return tabs.find((t) => isWebUrl(t.url) && !isLightUrl(t.url) && !isIdleUrl(t.url) && sameAddress(t.url, url)) || null;
}

async function waitRestoredLoaded(tabId) {
  let tab = await waitTabComplete(tabId, MASTER_LOAD_MS);
  if (!tab) return null;
  if (tab.discarded) {
    try { await api.tabs.reload(tabId); } catch { /* la scheda può essere già chiusa */ }
    tab = await waitTabComplete(tabId, MASTER_LOAD_MS);
  }
  if (tab && tab.discarded) return tab;
  const started = Date.now();
  while (tab && tab.status !== "complete" && Date.now() - started < MASTER_LOAD_MS) {
    await sleep(100);
    tab = await api.tabs.get(tabId).catch(() => null);
  }
  return tab;
}

async function restoreLightForMaster(lightTabId) {
  if (!isTabId(lightTabId) || restoringIds.has(lightTabId)) return { ok: false };
  restoringIds.add(lightTabId);
  try {
    const tab = await api.tabs.get(lightTabId).catch(() => null);
    if (!tab || !isLightUrl(tab.url)) return { ok: false };
    const entry = await entryOfLightTab(lightTabId);
    const fromHash = parseLightUrl(tab.url).original;
    const url = entry && isWebUrl(entry.url) ? entry.url : fromHash;
    if (!isWebUrl(url)) return { ok: false };

    const wasActive = Boolean(tab.active);
    const masterNow = await readMasterState();
    const rec = masterNow.masterTabs.find((row) => row && row.lightId === lightTabId) || null;
    let restored = null;
    if (rec && isTabId(rec.tabId)) {
      const live = await api.tabs.get(rec.tabId).catch(() => null);
      if (live && isWebUrl(live.url) && !isLightUrl(live.url) && !isIdleUrl(live.url) && sameAddress(live.url, url)) {
        restored = live;
      }
    }
    if (!restored) {
      try {
        restored = await createRestoredTab({
          url,
          windowId: tab.windowId,
          index: tab.index,
          active: false,
          pinned: Boolean(tab.pinned),
        });
      } catch {
        return { ok: false, reason: "Ripristino non riuscito: la copia resta aperta." };
      }
      if (restored && isTabId(restored.id)) {
        const latest = await readMasterState();
        const nextTabs = latest.masterTabs.map((row) => (row && row.lightId === lightTabId ? { ...row, tabId: restored.id } : row));
        await writeMasterState({ masterTabs: nextTabs });
      }
    }
    if (!restored || !isTabId(restored.id)) return { ok: false };

    await joinGroupOf(tab, restored.id);
    if (tab.pinned) {
      try { await api.tabs.update(restored.id, { pinned: true }); } catch { /* pin lasciato */ }
    }
    try {
      await api.tabs.move(restored.id, { windowId: tab.windowId, index: tab.index });
    } catch {
      // Posizione già corretta.
    }

    const loaded = await waitRestoredLoaded(restored.id);
    if (!loaded) return { ok: false, reason: "Il sito originale non si è caricato." };

    const lightNow = await api.tabs.get(lightTabId).catch(() => null);
    if (!lightNow) {
      if (wasActive) {
        try { await api.tabs.update(restored.id, { active: true }); } catch { /* fuoco lasciato */ }
      }
      return { ok: true, id: restored.id, url };
    }

    if (wasActive || lightNow.active) {
      try { await api.tabs.update(restored.id, { active: true }); } catch { /* fuoco lasciato */ }
    }

    await clearAppBlock(url);
    await removeTabQuietly(lightTabId);
    if (await tabExists(lightTabId)) return { ok: false, reason: "La copia leggera è rimasta aperta." };
    await cleanupLightTab(lightTabId);
    await addStats({ freedKb: -((entry && entry.freedKb) || 0) });
    restoreFieldsOnce(restored.id, entry)
      .then(() => restoreScrollOnce(restored.id, entry))
      .catch(() => {});
    await syncOpenLightTabs();
    return { ok: true, id: restored.id, url };
  } finally {
    restoringIds.delete(lightTabId);
  }
}

async function restoreLeftoverLightTab(tabId) {
  if (!(await isMasterOff()) || masterBusyMem) return { ok: false };
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !isLightUrl(tab.url) || isIdleUrl(tab.url)) return { ok: false };
  return restoreLightForMaster(tabId);
}

async function restoreLeftoverLightsWhileOff() {
  if (!(await isMasterOff()) || masterBusyMem) return;
  const tabs = await api.tabs.query({});
  tabs.sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index));
  const lights = tabs.filter((t) => isTabId(t.id) && isLightUrl(t.url) && !isIdleUrl(t.url));
  for (const t of lights) {
    try {
      await restoreLightForMaster(t.id);
    } catch {
      // Il prossimo avvio riprova.
    }
  }
}

async function updateMasterTabIds(masterTabs) {
  const stored = (await readMasterState()).masterTabs;
  const next = [];
  const used = new Set();
  for (const item of masterTabs) {
    if (!item || !isWebUrl(item.url)) continue;
    const rec = { ...item };
    const storedRec = stored.find((row) => row && row.lightId === item.lightId) || item;
    const tabId = isTabId(rec.tabId) ? rec.tabId : storedRec.tabId;
    let live = null;
    if (isTabId(tabId) && !used.has(tabId)) {
      const tab = await api.tabs.get(tabId).catch(() => null);
      if (tab && isWebUrl(tab.url) && !isLightUrl(tab.url) && !isIdleUrl(tab.url) && sameAddress(tab.url, item.url)) {
        live = tab;
      }
    }
    if (live && isTabId(live.id)) {
      rec.tabId = live.id;
      rec.windowId = live.windowId;
      rec.index = live.index;
      rec.pinned = Boolean(live.pinned);
      if (typeof live.groupId === "number" && live.groupId >= 0) rec.groupId = live.groupId;
      used.add(live.id);
    }
    next.push(rec);
  }
  await writeMasterState({ masterTabs: next });
  return next;
}

async function restoreMasterLights(masterTabs) {
  const total = masterTabs.length;
  let done = 0;
  await setMasterProgress(0, total, "off");
  const tabs = await api.tabs.query({});
  tabs.sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index));
  const lights = tabs.filter((t) => isTabId(t.id) && isLightUrl(t.url) && !isIdleUrl(t.url));
  for (const tab of lights) {
    try {
      await restoreLightForMaster(tab.id);
    } catch {
      // La copia resta e il ripristino riprova.
    }
    done += 1;
    await setMasterProgress(Math.min(done, total), total, "off");
  }
  await restoreLeftoverLightsWhileOff();
  const latestMaster = await readMasterState();
  await updateMasterTabIds(latestMaster.masterTabs.length ? latestMaster.masterTabs : masterTabs);
  await setMasterProgress(total, total, "off");
}

// Ogni voce salvata trova la sua scheda vera. Dopo un riavvio del browser i numeri delle schede cambiano:
// allora vale l'indirizzo, poi lo stesso sito nello stesso posto. Una scheda serve una voce sola.
async function matchMasterTabs(masterTabs) {
  const workerId = await workerTabIdStored();
  const tabs = (await api.tabs.query({})).filter((t) => isTabId(t.id) && t.id !== workerId && !isIdleUrl(t.url));
  const real = tabs.filter((t) => isWebUrl(t.url) && !isLightUrl(t.url));
  const lights = tabs.filter((t) => isLightUrl(t.url));
  const found = masterTabs.map(() => null);
  const claimed = new Set();
  const hostOfItem = (item) => item.host || hostOf(item.url);
  const take = (i, tab) => {
    found[i] = tab;
    claimed.add(tab.id);
  };
  const nearest = (item, list) => {
    const free = list.filter((t) => !claimed.has(t.id));
    const at = typeof item.index === "number" ? item.index : 0;
    free.sort((x, y) => Math.abs(x.index - at) - Math.abs(y.index - at));
    return free[0] || null;
  };
  const eachMissing = (fn) => masterTabs.forEach((item, i) => {
    if (item && isWebUrl(item.url) && !found[i]) fn(item, i);
  });

  eachMissing((item, i) => {
    const tab = isTabId(item.tabId) ? real.find((t) => t.id === item.tabId) : null;
    if (tab && !claimed.has(tab.id) && (sameAddress(tab.url, item.url) || hostOf(tab.url) === hostOfItem(item))) take(i, tab);
  });
  // Già leggera: la riaccensione era stata interrotta dopo questa voce.
  eachMissing((item, i) => {
    const tab = nearest(item, lights.filter((t) => sameAddress(originalOfLight(t), item.url)));
    if (tab) take(i, tab);
  });
  eachMissing((item, i) => {
    const tab = nearest(item, real.filter((t) => sameAddress(t.url, item.url)));
    if (tab) take(i, tab);
  });
  eachMissing((item, i) => {
    const same = real.filter((t) => !claimed.has(t.id) && hostOf(t.url) === hostOfItem(item));
    const waiting = masterTabs.filter((other, k) => other && !found[k] && hostOfItem(other) === hostOfItem(item)).length;
    const tab = same.find((t) => t.index === item.index) || (same.length === 1 && waiting === 1 ? same[0] : null);
    if (tab) take(i, tab);
  });
  return {
    found,
    stillOpen: (item) => real.some((t) => !claimed.has(t.id) && hostOf(t.url) === hostOfItem(item)),
  };
}

// Chi stava guardando una copia leggera la ritrova; chi sta lavorando sul sito vero non viene interrotto.
async function activeCanGoLight(item, tab) {
  if (!item || item.active !== true || !isWebUrl(tab.url) || !sameAddress(tab.url, item.url)) return false;
  return (await checkForms(tab.id, true)) === "clean";
}

async function lightenMasterTabs(masterTabs) {
  const total = masterTabs.length;
  let done = 0;
  let leftOpen = 0;
  await setMasterProgress(0, total, "on");
  const match = await matchMasterTabs(masterTabs);
  for (let i = 0; i < masterTabs.length; i++) {
    const tab = match.found[i];
    let worked = false;
    if (!tab) {
      if (masterTabs[i] && match.stillOpen(masterTabs[i])) leftOpen += 1;
    } else if (!isLightUrl(tab.url)) {
      const live = await api.tabs.get(tab.id).catch(() => null);
      // In primo piano: torna leggera solo se lo era prima, è ancora quella pagina e non c'è niente in scrittura.
      const stay = live && live.active && !(await activeCanGoLight(masterTabs[i], live));
      if (stay) leftOpen += 1;
      else if (live && isWebUrl(live.url)) {
        let r;
        try {
          r = await lightenOne(live.id);
        } catch (err) {
          r = { ok: false, reason: err?.message || "Errore imprevisto." };
        }
        if (!r || !r.ok) leftOpen += 1;
        worked = true;
      }
    }
    done += 1;
    await setMasterProgress(done, total, "on");
    if (worked) await sleep(200);
  }
  return leftOpen;
}

async function finishMasterOff() {
  await closeWorkerTab();
  await restoreLeftoverLightsWhileOff();
  await writeMasterState({
    masterOff: true,
    masterBusy: false,
    masterProgress: null,
  });
  masterBusyMem = false;
  await setMasterBadge();
}

async function doMasterOff() {
  masterBusyMem = true;
  visitEpoch += 1;
  const current = await readMasterState();
  let masterTabs = current.masterTabs;
  if (!current.masterOff || !masterTabs.length) {
    masterTabs = await snapshotLightTabsForMaster();
    await writeMasterState({
      masterOff: true,
      masterTabs,
      masterBusy: true,
      masterLeftOpen: 0,
      masterProgress: { done: 0, total: masterTabs.length, phase: "off" },
    });
  } else {
    await writeMasterState({ masterOff: true, masterBusy: true });
  }
  await syncAutoAlarm();
  await clearRefreshQueue();
  await closeWorkerTab();
  await waitAppVisitIdle(4000);
  await restoreMasterLights(masterTabs);
  await finishMasterOff();
  return { ok: true, masterOff: true };
}

async function finishMasterOn(leftOpen) {
  await writeMasterState({
    masterOff: false,
    masterTabs: [],
    masterBusy: false,
    masterProgress: null,
    masterLeftOpen: leftOpen,
  });
  masterBusyMem = false;
  await syncAutoAlarm();
  await ensureRefreshAlarm();
  runAppRound().catch(() => {});
  refreshBadge().catch(() => {});
}

async function doMasterOn() {
  masterBusyMem = true;
  const current = await readMasterState();
  const masterTabs = current.masterTabs;
  await writeMasterState({
    masterOff: false,
    masterBusy: true,
    masterProgress: { done: 0, total: masterTabs.length, phase: "on" },
  });
  await restoreLeftoverLightsWhileOff().catch(() => {});
  const leftOpen = await lightenMasterTabs(masterTabs);
  await finishMasterOn(leftOpen);
  return { ok: true, masterOff: false, leftOpen };
}

let masterChain = Promise.resolve();

function enqueueMaster(fn) {
  const job = masterChain.then(fn, fn);
  masterChain = job.then(() => undefined, () => undefined);
  masterOp = job.finally(() => {
    if (masterOp === job) masterOp = null;
  });
  return job;
}

function runMasterOff() {
  return enqueueMaster(() => doMasterOff());
}

function runMasterOn() {
  return enqueueMaster(async () => {
    const st = await readMasterState();
    if (!st.masterOff && !st.masterTabs.length && !(st.masterBusy && st.masterProgress && st.masterProgress.phase === "on")) {
      return { ok: true, masterOff: false, skipped: true };
    }
    return doMasterOn();
  });
}

async function resumeMasterIfNeeded() {
  const st = await readMasterState();
  if (st.masterOff) {
    const tabs = await api.tabs.query({});
    const lights = tabs.some((t) => isLightUrl(t.url) && !isIdleUrl(t.url));
    if (st.masterBusy || lights) {
      await runMasterOff();
      return;
    }
    await closeWorkerTab();
    await setMasterBadge();
    return;
  }
  if (st.masterTabs.length || (st.masterBusy && st.masterProgress && st.masterProgress.phase === "on")) {
    await runMasterOn();
  }
}

globalThis.masterOff = runMasterOff;
globalThis.masterOn = runMasterOn;

// ---------- popup data ----------

async function listTabs({ measureAll }) {
  await loadReaderTestHost();
  const tabs = await api.tabs.query({});
  const now = Date.now();
  const settings = await getSettings();
  const workerId = await workerTabIdStored();
  const candidates = tabs.filter((t) => typeof t.id === "number" && t.id !== workerId && !isIdleUrl(t.url) && (isWebUrl(t.url) || isLightUrl(t.url)));

  const rows = await Promise.all(
    candidates.map(async (t) => {
      const light = isLightUrl(t.url);
      const entry = light ? await entryOfLightTab(t.id) : null;
      const parsed = light ? parseLightUrl(t.url) : { token: "", original: "" };
      const site = light ? (entry && entry.site) || hostOf(parsed.original) : hostOf(t.url);
      const lastAccessed = t.lastAccessed ?? 0;
      const idle = now - lastAccessed >= SUGGEST_IDLE_MS;
      const row = {
        id: t.id,
        windowId: t.windowId,
        kind: light ? "light" : "web",
        title: (light && entry ? entry.title : light ? site || t.title : t.title) || site || "(senza titolo)",
        site,
        active: Boolean(t.active),
        pinned: Boolean(t.pinned),
        audible: Boolean(t.audible),
        discarded: Boolean(t.discarded),
        idle,
        excluded: settings.excludedSites.includes(site),
        weightKb: null,
        needLogin: false,
      };
      if (!light && ((await isLoginHold(t.id)) || urlLooksLogin(t.url))) row.needLogin = true;
      if (!light && settings.auto) row.why = await whyNormal(t, settings);
      if (light) {
        row.weightKb = LIGHT_COST_KB;
        row.savedKb = entry && entry.beforeKb ? Math.max(0, entry.beforeKb - LIGHT_COST_KB) : 0;
        row.refreshedAt = entry && entry.refreshedAt ? entry.refreshedAt : entry && entry.createdAt ? entry.createdAt : 0;
        row.newsCount = entry && typeof entry.newsCount === "number" ? entry.newsCount : 0;
        row.appCopy = Boolean(entry && entry.appCopy);
        row.readerCopy = Boolean((entry && entry.readerCopy) || isReaderUrl((entry && entry.url) || parsed.original));
        if (entry && entry.refreshWay) row.refreshWay = entry.refreshWay;
        else if (entry && (entry.refreshMode === "none" || entry.appPaused)) row.refreshWay = "ferma";
        else if (entry && entry.refreshMode === "mail") row.refreshWay = "posta";
        else if (entry && (entry.appCopy || entry.refreshMode === "app") && !row.readerCopy) row.refreshWay = "app";
        else row.refreshWay = "testo";
        if (row.readerCopy && row.refreshWay !== "ferma" && row.refreshWay !== "app") row.refreshWay = "testo";
      } else {
        const shouldMeasure = !row.discarded && (measureAll || (!row.active && idle));
        if (shouldMeasure) {
          const est = await estimateTab(t.id);
          if (est) row.weightKb = est.weightKb;
        }
      }
      return row;
    })
  );

  const suggested = rows.filter(
    (r) =>
      r.kind === "web" &&
      !r.active &&
      !r.discarded &&
      !r.audible &&
      r.idle &&
      r.weightKb != null &&
      r.weightKb >= SUGGEST_MIN_KB
  );
  const suggestion = {
    count: suggested.length,
    freedKb: suggested.reduce((sum, r) => sum + Math.max(0, r.weightKb - LIGHT_COST_KB), 0),
  };
  if (await isMasterOff()) {
    await setMasterBadge();
  } else {
    await api.action.setBadgeText({ text: suggestion.count ? String(suggestion.count) : "" });
    if (suggestion.count) await api.action.setBadgeBackgroundColor({ color: "#0a66c2" });
  }

  rows.sort((a, b) => (b.weightKb ?? -1) - (a.weightKb ?? -1));
  const stats = await getStats();
  const newsTabs = rows.filter((r) => r.kind === "light" && r.newsCount > 0).length;
  const master = await readMasterState();
  let lastRefreshRound = null;
  try {
    const storedRound = await api.storage.local.get(LAST_REFRESH_ROUND_KEY);
    lastRefreshRound = storedRound[LAST_REFRESH_ROUND_KEY] || null;
  } catch {
    lastRefreshRound = null;
  }
  return {
    tabs: rows,
    suggestion,
    stats,
    newsTabs,
    masterOff: master.masterOff,
    masterBusy: masterBusyMem || master.masterBusy,
    masterProgress: master.masterProgress,
    masterLeftOpen: master.masterLeftOpen,
    lastRefreshRound,
  };
}

async function refreshBadge() {
  await listTabs({ measureAll: false });
}

// Tabs that a bulk action would touch: every web tab that is not active and is eligible.
async function bulkTargets() {
  const tabs = await api.tabs.query({});
  const workerId = await workerTabIdStored();
  return tabs
    .filter((t) => typeof t.id === "number" && t.id !== workerId && isWebUrl(t.url) && !isLightUrl(t.url) && !t.active && !t.discarded && !t.audible)
    .map((t) => t.id);
}

// ---------- status (native host) ----------

function getStatus() {
  if (!port) {
    return Promise.resolve({ connected: false, status: null });
  }
  return new Promise((resolve) => {
    let timer = null;
    const waiter = (status) => {
      clearTimeout(timer);
      resolve({ connected: port !== null, status });
    };
    statusWaiters.push(waiter);
    timer = setTimeout(() => {
      statusWaiters = statusWaiters.filter((w) => w !== waiter);
      resolve({ connected: port !== null, status: null });
    }, STATUS_TIMEOUT_MS);
    if (!sendToHost({ type: "get_status" })) {
      clearTimeout(timer);
      statusWaiters = statusWaiters.filter((w) => w !== waiter);
      resolve({ connected: false, status: null });
    }
  });
}

async function acceptLightReady(sender, msg) {
  if (!isLightSender(sender)) return false;
  const tabId = sender.tab.id;
  const urlToken = tokenFromLightUrl(sender.url || sender.tab.url || "");
  const mapped = await tokenOfLightTab(tabId);
  const pending = await getPending(tabId);
  const expected = mapped || (pending && pending.token) || null;
  // La mappa può arrivare un attimo dopo il primo "light_ready": il token nell'URL basta.
  if (!urlToken || (expected && expected !== urlToken)) return false;
  const weightKb = msg && typeof msg.weightKb === "number" && Number.isFinite(msg.weightKb) ? msg.weightKb : undefined;
  const readyMsg = { ok: true, weightKb };
  onLightReady(tabId, readyMsg);
  await markPendingReady(tabId, readyMsg);
  return true;
}

// ---------- top-level wiring (synchronous) ----------

async function clearOldRefusals() {
  const ver = api.runtime.getManifest().version;
  let stored = "";
  try {
    const got = await api.storage.local.get("refuseVersion");
    stored = typeof got.refuseVersion === "string" ? got.refuseVersion : "";
  } catch {
    stored = "";
  }
  if (stored === ver) return;
  try {
    const all = await api.storage.session.get(null);
    const keys = Object.keys(all).filter((k) => k.startsWith("refuse:"));
    if (keys.length) await api.storage.session.remove(keys);
  } catch {
    // Sessione non leggibile: i rifiuti vecchi scadono comunque con la sessione.
  }
  try {
    await api.storage.local.set({ refuseVersion: ver });
  } catch {
    // Senza versione salvata il prossimo avvio riprova.
  }
}

api.runtime.onStartup.addListener(() => {
  browserStartup = true;
  connect();
  clearOldRefusals().catch(() => {});
  restoreAndSyncLightTabs().catch(() => {});
  wakeFocusedLight().catch(() => {});
  ensureRefreshAlarm().catch(() => {});
  wakeUnloadedLightTabs().catch(() => {});
  resumeMasterIfNeeded().catch(() => {});
});
// Le pagine già aperte non ricevono da sole il nuovo calm.js: lo mettiamo noi.
async function calmOpenTabs() {
  for (const t of await api.tabs.query({})) {
    if (!isTabId(t.id) || t.discarded || !isWebUrl(t.url) || isLightUrl(t.url)) continue;
    await api.scripting.executeScript({ target: { tabId: t.id }, files: ["calm.js"] }).catch(() => {});
  }
}

// Versione dello store (senza "key"): alla prima installazione resta spenta finché non premi Comincia.
async function firstWelcome(details) {
  if (!details || details.reason !== "install" || api.runtime.getManifest().key) return;
  await api.storage.local.set({ masterOff: true });
  await setMasterBadge().catch(() => {});
  await api.tabs.create({ url: api.runtime.getURL("welcome.html") });
}

api.runtime.onInstalled.addListener((details) => {
  firstWelcome(details).catch(() => {});
  calmOpenTabs().catch(() => {});
  connect();
  clearOldRefusals().catch(() => {});
  restoreAndSyncLightTabs().catch(() => {});
  syncAutoAlarm().catch(() => {});
  ensureRefreshAlarm().catch(() => {});
  wakeUnloadedLightTabs().catch(() => {});
  resumeMasterIfNeeded().catch(() => {});
});

api.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) connect();
  if (alarm.name === SUGGEST_ALARM) {
    refreshBadge().catch(() => {});
    // Da spenta la sveglia di ogni minuto non c'è: il comando di misura si rilegge qui.
    isMasterOff().then((off) => (off ? syncTrialState() : false)).catch(() => {});
  }
  if (alarm.name === AUTO_ALARM) autoTick().catch(() => {});
  if (alarm.name === REFRESH_ALARM) refreshAlarmTick().catch(() => {});
});

api.tabs.onCreated.addListener((tab) => {
  if (!isTabId(tab.id) || isIdleUrl(tab.pendingUrl || tab.url)) return;
  const at = isWebUrl(tab.pendingUrl) || isWebUrl(tab.url) ? Date.now() : 0;
  noteNewTab(tab.id, at, true).catch(() => {});
});

api.tabs.onRemoved.addListener((tabId) => {
  withNewTabLock(() => api.storage.session.remove(newTabKey(tabId))).catch(() => {});
  cleanupLightTab(tabId).catch(() => {});
  clearLoginHold(tabId).catch(() => {});
  clearLoginHit(tabId).catch(() => {});
  clearRefusal(tabId).catch(() => {});
  clearChanging(tabId).catch(() => {});
  clearRealHold(tabId).catch(() => {});
  setHoldWake(tabId, false).catch(() => {});
  onWorkerTabRemoved(tabId).catch(() => {});
  scheduleListPrune();
  if (!lightRestoreDone || closingWorkerTab) return;
  listAppLightTabs().then((apps) => {
    if (discardingWorkerTab) return null;
    if (!apps.length) return closeWorkerTab();
    return null;
  }).catch(() => {});
});

api.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  workerTabIdStored().then(async (stored) => {
    if (stored !== removedTabId || !isTabId(addedTabId)) return;
    await setWorkerTabId(addedTabId);
    await applyWorkerTabState(addedTabId);
  }).catch(() => {});
});

api.tabs.onUpdated.addListener((tabId, info) => {
  if (info.url) {
    if (isWebUrl(info.url)) noteNewTab(tabId, Date.now()).catch(() => {});
    clearRefusal(tabId).catch(() => {});
    clearChanging(tabId).catch(() => {});
    if (isLightUrl(info.url)) {
      syncOpenLightTabs().catch(() => {});
      restoreLeftoverLightTab(tabId).catch(() => {});
    } else maybeClearLoginHold(tabId, info.url).catch(() => {});
  }
  if (info.status === "complete") {
    api.tabs.get(tabId).then(async (t) => {
      if (t && isLightUrl(t.url)) return protectLightTab(tabId);
      if (t && isWebUrl(t.url) && !isLightUrl(t.url)) {
        await maybeClearLoginHold(tabId, t.url);
        const held = (await api.storage.session.get(realKey(tabId)))[realKey(tabId)];
        if (typeof held === "number") await injectIdle(tabId);
        return null;
      }
      return null;
    }).catch(() => {});
  }
  if (info.url && !isLightUrl(info.url)) {
    tokenOfLightTab(tabId)
      .then((token) => {
        if (token) return cleanupLightTab(tabId);
        return null;
      })
      .catch(() => {});
  }
});

api.tabs.onActivated.addListener((activeInfo) => {
  const tabId = activeInfo && activeInfo.tabId;
  workerTabIdStored().then(async (id) => {
    if (id && tabId === id) await keepWorkerInactive(id);
    else if (isTabId(tabId)) lastUserTabId = tabId;
  }).catch(() => {});
  onTabActivated(activeInfo).catch(() => {});
});

api.tabs.onMoved.addListener(() => {
  syncOpenLightTabs().catch(() => {});
});

api.tabs.onAttached.addListener(() => {
  syncOpenLightTabs().catch(() => {});
});

api.windows.onFocusChanged.addListener((windowId) => {
  onWindowFocused(windowId).catch(() => {});
});

api.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.auto || changes.minutes)) syncAutoAlarm().catch(() => {});
  if (area === "local" && changes.excludedSites) reopenExcluded(changes.excludedSites.oldValue, changes.excludedSites.newValue).catch(() => {});
});

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object" || typeof msg.cmd !== "string") return false;
  if (!isOwnSender(sender)) return false;

  if (msg.cmd === "worker_version") {
    sendResponse({ ok: true, version: WORKER_VERSION });
    return false;
  }

  if (msg.cmd === "light_ready") {
    acceptLightReady(sender, msg).then(
      (ok) => sendResponse({ ok }),
      () => sendResponse({ ok: false })
    );
    return true;
  }

  if (msg.cmd === "restore_self") {
    if (!isLightSender(sender)) return false;
    runQueued(async () => {
      if (await isMasterOff()) return restoreLightForMaster(sender.tab.id);
      return restoreLight(sender.tab.id, msg.url, true);
    }).then(sendResponse, (err) =>
      sendResponse({ ok: false, reason: err?.message ?? String(err) })
    );
    return true;
  }

  if (msg.cmd === "light_meta") {
    lightMeta(sender).then(sendResponse, () => sendResponse({ title: "" }));
    return true;
  }
  if (msg.cmd === "light_status") {
    lightStatus(sender).then(sendResponse, () => sendResponse({ restoring: false }));
    return true;
  }
  if (msg.cmd === "app_refresh") {
    appRefreshFromLight(sender, msg).then(sendResponse, (err) => sendResponse({ ok: false, reason: err?.message || "Aggiornamento non riuscito." }));
    return true;
  }
  if (msg.cmd === "login_suspect") {
    loginSuspect(sender, msg).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.cmd === "login_clear") {
    if (!isLightSender(sender)) return false;
    clearLoginHit(sender.tab.id).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.cmd === "recover_stub") {
    recoverStub(sender, msg).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.cmd === "gmail_feed_ok") {
    gmailFeedOk(sender).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.cmd === "refresh_now") {
    if (!isLightSender(sender)) return false;
    requestRefreshNow(sender.tab.id, { force: true, empty: msg.empty === true }).then(sendResponse, (err) =>
      sendResponse({ ok: false, reason: err?.message || "Aggiornamento non riuscito." })
    );
    return true;
  }
  if (msg.cmd === "app_status") {
    appStatus().then(sendResponse, () => sendResponse({ paused: false, blocked: {} }));
    return true;
  }
  const fromWelcome = msg.cmd === "master_on" && isOwnSender(sender) && sender.url.startsWith(api.runtime.getURL("welcome.html"));
  if (!isPopupSender(sender) && !fromWelcome) return false;

  if (msg.cmd === "list") {
    if (!port) connect();
    listTabs({ measureAll: true }).then(
      (data) => sendResponse({ ...data, connected: port !== null }),
      (err) => sendResponse({ error: err?.message ?? String(err), tabs: [], suggestion: { count: 0, freedKb: 0 } })
    );
    return true;
  }
  if (msg.cmd === "lighten") {
    if (!Array.isArray(msg.tabIds) || msg.tabIds.length === 0 || msg.tabIds.length > MAX_TAB_IDS) {
      sendResponse({ results: [], error: "Richiesta non valida." });
      return false;
    }
    const ids = msg.tabIds.filter(isTabId);
    if (ids.length !== msg.tabIds.length) {
      sendResponse({ results: [], error: "Richiesta non valida." });
      return false;
    }
    runQueued(() => lightenTabs(ids)).then(sendResponse, (err) =>
      sendResponse({ results: [], error: err?.message ?? String(err) })
    );
    return true;
  }
  if (msg.cmd === "lighten_others") {
    runQueued(async () => lightenTabs(await bulkTargets())).then(sendResponse, (err) =>
      sendResponse({ results: [], error: err?.message ?? String(err) })
    );
    return true;
  }
  if (msg.cmd === "restore") {
    if (!isTabId(msg.tabId)) {
      sendResponse({ ok: false, reason: "Richiesta non valida." });
      return false;
    }
    runQueued(async () => {
      if (await isMasterOff()) return restoreLightForMaster(msg.tabId);
      return restoreLight(msg.tabId, undefined, true);
    }).then(sendResponse, (err) =>
      sendResponse({ ok: false, reason: err?.message ?? String(err) })
    );
    return true;
  }
  if (msg.cmd === "master_off") {
    runMasterOff().then(sendResponse, (err) => sendResponse({ ok: false, reason: err?.message ?? String(err) }));
    return true;
  }
  if (msg.cmd === "master_on") {
    runMasterOn().then(sendResponse, (err) => sendResponse({ ok: false, reason: err?.message ?? String(err) }));
    return true;
  }
  if (msg.cmd === "master_status") {
    readMasterState().then(
      (st) => sendResponse({ ok: true, ...st, masterBusy: masterBusyMem || st.masterBusy }),
      () => sendResponse({ ok: false, masterOff: false })
    );
    return true;
  }
  if (msg.cmd === "status") {
    getStatus().then(sendResponse, () => sendResponse({ connected: false, status: null }));
    return true;
  }
  if (msg.cmd === "discard_now") {
    collectTabs().then(
      (tabs) => sendResponse({ sent: sendToHost({ type: "discard_now", tabs }) }),
      () => sendResponse({ sent: false })
    );
    return true;
  }
  return false;
});

// Mai ricreare una sveglia che c'è già: il worker riparte a ogni risveglio e la rimanderebbe per sempre.
api.alarms.get(SUGGEST_ALARM).then((have) => {
  if (!have) api.alarms.create(SUGGEST_ALARM, { periodInMinutes: 5 });
}).catch(() => {});
connect();
restoreStoppedExtensions(api).catch(() => {});
dropNoAppSites().catch(() => {});
migrateRefreshDefault().catch(() => {});
clearOldRefusals().catch(() => {});
runQueued(() => recoverPendings()).catch(() => {});
refreshBadge().catch(() => {});
syncAutoAlarm().catch(() => {});
restoreAndSyncLightTabs().catch(() => {}).then(async () => {
  await closeOrphanWorkerTabs().catch(() => {});
  await sleep(800);
  await closeOrphanWorkerTabs().catch(() => {});
  await sleep(1700);
  await closeOrphanWorkerTabs().catch(() => {});
  restartOrphanWindowOpen = false;
});
ensureRefreshAlarm().catch(() => {});
wakeUnloadedLightTabs().catch(() => {});
resumeMasterIfNeeded().catch(() => {});
