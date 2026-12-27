// Verifica Cartavelina in Chrome headless isolato. Solo pagine locali, profilo temporaneo.
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const EXT = path.resolve(__dirname, "..", "extension");
const CHROME = "/opt/google/chrome/chrome";
const OVERALL_MS = 59000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGES = {
  "/article": `<!doctype html><meta charset="utf-8"><title>Articolo di prova</title>
<main>
  <h1>Titolo dell'articolo</h1>
  <p>${"Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(4)}</p>
  <p>Un <a href="https://example.com/ok">collegamento sicuro</a> e un testo in <b>grassetto</b>.</p>
  <ul><li>Prima voce di elenco con testo sufficiente.</li><li>Seconda voce di elenco con testo sufficiente.</li></ul>
  <blockquote>Una citazione breve ma visibile nella copia.</blockquote>
  <pre>blocco preformattato di prova</pre>
  <table><tr><td>Cella uno</td><td>Cella due</td></tr></table>
  <p><img src="/pixel.png" alt="diagramma di prova" width="80" height="80"></p>
  ${Array.from({ length: 16 }, (_, i) => `<p><a href="https://example.com/n${i}">solo link ${i}</a></p>`).join("")}
  <nav>xyzNavSkip menu di navigazione</nav>
  <footer>Piede nascosto dalla distillazione xyzfooter</footer>
</main>`,
  "/form": `<!doctype html><meta charset="utf-8"><title>Modulo</title>
<main>
  <h1>Modulo da compilare</h1>
  <p>${"Compila il modulo con attenzione prima di inviare i dati richiesti. ".repeat(5)}</p>
  <input id="f" value="">
</main>`,
  "/app": `<!doctype html><meta charset="utf-8"><title>App</title>
<body><div id="root">ok</div></body>`,
  "/chat": `<!doctype html><meta charset="utf-8"><title>Chat</title>
<style>
  body { margin: 0; }
  #shell { height: 180px; overflow-y: auto; }
  .msg { padding: 8px; border-bottom: 1px solid #ccc; }
</style>
<main><div>Chat aziendale</div></main>
<div id="shell">${Array.from({ length: 40 }, (_, i) => `<div class="msg">Messaggio ${i}: ciao, questo è il testo della conversazione nella chat di prova.</div>`).join("")}</div>`,
  "/htmltext": `<!doctype html><meta charset="utf-8"><title>HTML finto</title>
<main>
  <h1>Testo con HTML</h1>
  <p>&lt;img src=x onerror=alert(1)&gt; &lt;script&gt;alert(2)&lt;/script&gt; ${"Il testo resta testo anche se sembra HTML. ".repeat(8)}</p>
  <p><a href="javascript:alert(3)">link javascript finto abbastanza lungo da passare il filtro</a></p>
</main>`,
  "/boxscript": `<!doctype html><meta charset="utf-8"><title>Casella da script</title>
<main>
  <h1>Preferenze impostate dallo script</h1>
  <p>${"Questa pagina ha abbastanza testo da poter essere alleggerita senza problemi. ".repeat(5)}</p>
  <label><input id="c" type="checkbox"> consenso impostato dallo script</label>
</main>
<script>document.getElementById("c").checked = true;</script>`,
  "/boxclick": `<!doctype html><meta charset="utf-8"><title>Casella da clic</title>
<main>
  <h1>Preferenze da confermare</h1>
  <p>${"Questa pagina ha abbastanza testo da poter essere alleggerita senza problemi. ".repeat(5)}</p>
  <label><input id="c" type="checkbox"> consenso da spuntare con un clic</label>
</main>`,
  "/prompt": `<!doctype html><meta charset="utf-8"><title>Prompt vuoto</title>
<main>
  <h1>Chat di prova</h1>
  <p>${"Questa pagina ha abbastanza testo da poter essere alleggerita anche con il prompt vuoto. ".repeat(5)}</p>
  <div id="prompt" contenteditable="true" autofocus></div>
</main>
<script>document.getElementById("prompt").focus();</script>`,
  "/file": `<!doctype html><meta charset="utf-8"><title>File scelto</title>
<main>
  <h1>Carica un file</h1>
  <p>${"Questa pagina ha abbastanza testo da poter essere alleggerita senza il file. ".repeat(5)}</p>
  <input id="up" type="file">
</main>`,
  "/pixel.png": null,
};

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAAAQBJRU5ErkJggg==",
  "base64"
);

function startServer() {
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (url === "/pixel.png") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(PIXEL);
      return;
    }
    const body = PAGES[url];
    if (!body) {
      res.writeHead(404);
      res.end("no");
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(body);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function findChrome() {
  if (fs.existsSync(CHROME)) return CHROME;
  for (const c of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

(async () => {
  const started = Date.now();
  let failed = 0;
  let chromeProc = null;
  let profileDir = null;
  let server = null;
  const results = [];

  const check = (name, cond, detail) => {
    const ok = Boolean(cond);
    if (!ok) failed += 1;
    const extra = detail ? " — " + detail : "";
    const line = (ok ? "PASS" : "FAIL") + " " + name + extra;
    results.push(line);
    console.log(line);
  };

  const killOwnChrome = () => {
    if (!chromeProc || !chromeProc.pid) return;
    const pid = chromeProc.pid;
    try {
      process.kill(-pid, "SIGTERM");
    } catch {}
    try {
      process.kill(-pid, "SIGKILL");
    } catch {}
    try {
      chromeProc.kill("SIGKILL");
    } catch {}
  };

  const cleanup = () => {
    killOwnChrome();
    if (server) {
      try {
        server.close();
      } catch {}
    }
    if (profileDir) {
      for (let i = 0; i < 8; i++) {
        try {
          fs.rmSync(profileDir, { recursive: true, force: true });
        } catch {}
        if (!fs.existsSync(profileDir)) break;
      }
    }
  };

  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    cleanup();
    process.exit(1);
  }, OVERALL_MS);

  try {
    const chromePath = findChrome();
    if (!chromePath) {
      console.log("FAIL chrome non trovato");
      process.exitCode = 1;
      return;
    }

    server = await startServer();
    const port = server.address().port;
    const base = "http://127.0.0.1:" + port;
    profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "ramsaver-verify-"));

    chromeProc = spawn(
      chromePath,
      [
        "--headless=new",
        "--window-size=1200,800",
        "--no-first-run",
        "--user-data-dir=" + profileDir,
        "--remote-debugging-pipe",
        "--enable-unsafe-extension-debugging",
        "about:blank",
      ],
      { detached: true, stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }
    );

    let chromeDead = null;
    chromeProc.on("error", (err) => {
      chromeDead = err;
    });
    chromeProc.on("exit", (code, signal) => {
      chromeDead = chromeDead || new Error("chrome exited " + code + " " + signal);
    });

    let nextId = 0;
    let buf = "";
    const pending = new Map();
    chromeProc.stdio[4].on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\0")) >= 0) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          continue;
        }
        if (msg.id && pending.has(msg.id)) {
          const { ok, fail } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) fail(new Error(msg.error.message || JSON.stringify(msg.error)));
          else ok(msg.result ?? msg);
        }
      }
    });

    const cdp = (method, params = {}, sessionId) =>
      new Promise((ok, fail) => {
        if (chromeDead) {
          fail(chromeDead);
          return;
        }
        const id = ++nextId;
        pending.set(id, { ok, fail });
        chromeProc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
      });

    await sleep(400);
    if (chromeDead) throw chromeDead;

    const loaded = await cdp("Extensions.loadUnpacked", { path: EXT });
    const extId = loaded.id;
    check("estensione caricata", Boolean(extId), extId || "id mancante");
    await sleep(800);

    const popupUrl = "chrome-extension://" + extId + "/popup.html";
    const { targetId: popTarget } = await cdp("Target.createTarget", { url: popupUrl });
    const { sessionId: popSession } = await cdp("Target.attachToTarget", { targetId: popTarget, flatten: true });

    const evalIn = async (sessionId, expression) => {
      const r = await cdp(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        sessionId
      );
      if (r.exceptionDetails) {
        const text = r.exceptionDetails.exception?.description || r.exceptionDetails.text || "eval error";
        throw new Error(text.split("\n")[0]);
      }
      return r.result.value;
    };
    const pop = (expression) => evalIn(popSession, expression);
    await new Promise((r) => setTimeout(r, 300));
    await pop("chrome.storage.local.set({ onlySites: [] })"); // siti finti: valgono tutti

    await sleep(400);
    const popupReady = await pop("document.getElementById('others') && document.getElementById('others').textContent");
    check("popup in italiano", String(popupReady).includes("Alleggerisci tutte le altre"), String(popupReady));
    const autoUi = await pop(`({
      autoLabel: (document.querySelector("#auto-box label") || {}).textContent || "",
      autoChecked: Boolean(document.getElementById("auto") && document.getElementById("auto").checked),
      minutesLabel: (document.querySelector("#auto-box .mins") || {}).textContent || "",
      minutes: (document.getElementById("minutes") || {}).value || ""
    })`);
    check("interruttore Automatico", /Rendi leggere da sola/.test(autoUi.autoLabel || "") && autoUi.autoChecked === true, JSON.stringify(autoUi));
    check("campo minuti predefinito", /cambio scheda, o dopo/.test(autoUi.minutesLabel || "") && String(autoUi.minutes) === "1", JSON.stringify(autoUi));
    const refreshUi = await pop(`({
      refreshLabel: (document.querySelector("#auto-box") || {}).textContent || "",
      refresh: (document.getElementById("refresh") || {}).value || ""
    })`);
    check("campo aggiornamento copie", /Rileggi i siti ogni/.test(refreshUi.refreshLabel || "") && String(refreshUi.refresh) === "1", JSON.stringify(refreshUi));
    const wakeUi = await pop(`({
      wakeLabel: (document.getElementById("wake") && document.getElementById("wake").parentElement || {}).textContent || "",
      wakeChecked: Boolean(document.getElementById("wake") && document.getElementById("wake").checked)
    })`);
    check("riattiva alla visita spento", /Quando apro una scheda leggera/.test(wakeUi.wakeLabel || "") && wakeUi.wakeChecked === false, JSON.stringify(wakeUi));

    const flow = async (localBase) => {
      const out = { checks: {} };
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const send = (m) => chrome.runtime.sendMessage(m);
      const waitLoaded = async (id) => {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id);
          if (t.status === "complete") return t;
          await pause(100);
        }
        return chrome.tabs.get(id);
      };
      const open = async (path, extra) => {
        const tab = await chrome.tabs.create({ url: localBase + path, active: false, ...(extra || {}) });
        return waitLoaded(tab.id);
      };
      const lighten = async (id) => {
        const r = await send({ cmd: "lighten", tabIds: [id] });
        return (r && r.results && r.results[0]) || { ok: false, reason: "nessun risultato" };
      };
      const findLightFor = async (pred) => {
        const tabs = await chrome.tabs.query({});
        return tabs.find((t) => (t.url || "").includes("light.html") && pred(t)) || null;
      };
      const blank = (await chrome.tabs.query({}))[0];
      const article = await open("/article");
      const form = await open("/form");
      const app = await open("/app");
      const chat = await open("/chat");
      const html = await open("/htmltext");
      const pinned = await open("/article?pin=1");
      await chrome.tabs.update(pinned.id, { pinned: true });
      const pinnedNow = await chrome.tabs.get(pinned.id);

      const midA = await open("/article?m=a");
      const midB = await open("/article?m=b");
      const midC = await open("/article?m=c");
      const midD = await open("/article?m=d");
      const midBefore = await chrome.tabs.get(midC.id);

      const g1 = await open("/article?g=1");
      const g2 = await open("/article?g=2");
      let groupId = null;
      try {
        groupId = await chrome.tabs.group({ tabIds: [g1.id, g2.id] });
      } catch (err) {
        out.checks.groupError = String(err && err.message ? err.message : err);
      }

      await pause(400);
      const local0 = await chrome.storage.local.get(["auto", "minutes", "excludedSites"]);
      out.checks.defaultAutoMissing = local0.auto === undefined;
      out.checks.defaultMinutesMissing = local0.minutes === undefined;
      const beforeIdle = (await chrome.tabs.query({})).filter((t) => (t.url || "").includes("light.html"));
      out.checks.notYetIdle = beforeIdle.length === 0;

      const list = await send({ cmd: "list" });
      out.checks.listHasStimaPath = Array.isArray(list.tabs) && list.tabs.length > 0;
      out.checks.connected = Boolean(list.connected);
      const weights = (list.tabs || []).map((t) => t.weightKb).filter((n) => typeof n === "number");
      out.checks.sorted = weights.every((n, i) => i === 0 || weights[i - 1] >= n);
      const articleRow = (list.tabs || []).find((t) => t.id === article.id);
      out.checks.articleWeightKb = articleRow && typeof articleRow.weightKb === "number" ? articleRow.weightKb : 0;
      out.checks.badge = await chrome.action.getBadgeText({});


      await chrome.scripting.executeScript({
        target: { tabId: form.id },
        func: () => {
          document.getElementById("f").value = "dato digitato";
        },
      });

      const runtimeTab = await open("/article?runtime=1");
      out.checks.formUrl = runtimeTab.url || "";

      const formRes = await lighten(form.id);
      out.checks.formOk = Boolean(formRes.ok);
      out.checks.formReason = formRes.reason || "";
      out.formLightId = formRes.ok ? formRes.id : null;
      if (formRes.ok) {
        const store = await chrome.storage.session.get(null);
        const entry = Object.values(store).find((v) => v && v.url && String(v.url).includes("/form"));
        out.checks.formFieldsSaved = Boolean(entry && Array.isArray(entry.fields) && entry.fields.some((f) => f && f.value === "dato digitato"));
      }
      if (formRes.ok) {
        const restored = await send({ cmd: "restore", tabId: formRes.id });
        out.checks.formRestored = Boolean(restored && restored.ok);
        await pause(400);
        const back = restored && restored.id ? await waitLoaded(restored.id) : null;
        if (back) {
          const vals = await chrome.scripting.executeScript({
            target: { tabId: back.id },
            func: () => (document.getElementById("f") || {}).value || "",
          });
          out.checks.formValueBack = vals && vals[0] && vals[0].result === "dato digitato";
        }
      }

      const appRes = await lighten(app.id);
      out.checks.appOk = Boolean(appRes.ok);
      out.checks.appReason = appRes.reason || "";
      out.appLightId = appRes.ok ? appRes.id : null;
      if (appRes.ok) {
        const appLight = await chrome.tabs.get(appRes.id).catch(() => null);
        out.appLightUrl = appLight ? appLight.url : "";
        const store = await chrome.storage.session.get(null);
        const entry = Object.values(store).find((v) => v && v.url && String(v.url).includes("/app") && !String(v.url).includes("?"));
        out.checks.appRefreshApp = Boolean(entry && entry.appCopy && (entry.refreshMode === "app" || entry.refreshMode === "mail"));
      }

      const articleRes = await lighten(article.id);
      out.checks.articleOk = Boolean(articleRes.ok);
      out.checks.articleReason = articleRes.reason || "";
      await pause(200);
      const articleGone = !(await chrome.tabs.get(article.id).catch(() => null));
      out.checks.articleOriginalRemoved = articleGone;
      const articleLight = articleRes.ok ? await chrome.tabs.get(articleRes.id).catch(() => null) : await findLightFor((t) => t.windowId === article.windowId);
      out.checks.articleLight = Boolean(articleLight);
      out.articleLightUrl = articleLight ? articleLight.url : "";
      if (articleLight) {
        const store = await chrome.storage.session.get(null);
        out.checks.sessionHasPage = Object.keys(store).some((k) => k.startsWith("page:"));
        const local = await chrome.storage.local.get(null);
        const localJson = JSON.stringify(local);
        out.checks.localNoPageText = !Object.keys(local).some((k) => k.startsWith("page:")) && !/Questo paragrafo racconta/.test(localJson);
      }

      const chatRes = await lighten(chat.id);
      out.checks.chatOk = Boolean(chatRes.ok);
      out.checks.chatReason = chatRes.reason || "";
      const chatLight = chatRes.ok ? await chrome.tabs.get(chatRes.id).catch(() => null) : null;
      out.chatLightUrl = chatLight ? chatLight.url : "";

      const htmlRes = await lighten(html.id);
      out.checks.htmlOk = Boolean(htmlRes.ok);
      out.checks.htmlReason = htmlRes.reason || "";
      if (htmlRes.ok) {
        const htmlLight = await chrome.tabs.get(htmlRes.id).catch(() => null);
        out.htmlLightUrl = htmlLight ? htmlLight.url : "";
        out.htmlLightId = htmlLight ? htmlLight.id : null;
      }

      const pinnedRes = await lighten(pinnedNow.id);
      out.checks.pinnedOk = Boolean(pinnedRes.ok);
      out.checks.pinnedReason = pinnedRes.reason || "";
      if (pinnedRes.ok) {
        const lt = await chrome.tabs.get(pinnedRes.id);
        out.checks.pinnedPreserved = lt.pinned === true && lt.index === pinnedNow.index && lt.windowId === pinnedNow.windowId;
        out.checks.pinnedNow = { index: lt.index, pinned: lt.pinned };
        out.pinnedLightId = lt.id;
        out.pinnedLightUrl = lt.url;
      }

      const midRes = await lighten(midBefore.id);
      out.checks.midOk = Boolean(midRes.ok);
      out.checks.midReason = midRes.reason || "";
      if (midRes.ok) {
        const lt = await chrome.tabs.get(midRes.id);
        out.checks.midPreserved = lt.index === midBefore.index && lt.windowId === midBefore.windowId;
        out.checks.midNow = { before: midBefore.index, after: lt.index };
      }

      out.checks.groupId = groupId;
      const g2before = await chrome.tabs.get(g2.id);
      const groupRes = await lighten(g2.id);
      out.checks.groupOk = Boolean(groupRes.ok);
      out.checks.groupReason = groupRes.reason || "";
      if (groupRes.ok) {
        const lt = await chrome.tabs.get(groupRes.id);
        out.checks.groupPreserved = lt.groupId === g2before.groupId && lt.index === g2before.index;
        out.checks.groupNow = { before: g2before.groupId, after: lt.groupId, index: lt.index, beforeIndex: g2before.index };
      }

      out.articleLightId = articleRes.ok ? articleRes.id : null;
      out.checks.popupHeadline = (document.getElementById("headline") || {}).textContent || "";
      out.blankId = blank && blank.id;
      return out;
    };

    const inspectExpr = `({
      title: (document.querySelector("h1") || {}).textContent || "",
      docTitle: document.title || "",
      iconHref: ((document.querySelector('link[rel="icon"]') || {}).href || ""),
      notice: (document.getElementById("notice") || {}).textContent || "",
      bar: Boolean(document.getElementById("bar") && !document.getElementById("bar").hidden),
      barSite: (document.getElementById("bar-site") || {}).textContent || "",
      restore: (document.getElementById("restore") || {}).textContent || "",
      reopen: (document.getElementById("reopen") || {}).textContent || "",
      freed: (document.getElementById("bar-freed") || {}).textContent || "",
      href: location.href,
      imgs: document.querySelectorAll("img").length,
      jsLinks: document.querySelectorAll("a[href^='javascript']").length,
      body: document.body.textContent || "",
      showImages: (document.getElementById("show-images") || {}).textContent || "",
      groups: document.querySelectorAll("details").length,
      groupSummary: (document.querySelector("details summary") || {}).textContent || ""
    })`;

    const inspectLight = async (url) => {
      if (!url) return null;
      let target = null;
      for (let i = 0; i < 30; i++) {
        const infos = (await cdp("Target.getTargets")).targetInfos || [];
        target = infos.find((t) => t.type === "page" && (t.url === url || ((t.url || "").includes("light.html") && (url || "").includes("light.html") && (t.url || "").split("#")[1] === (url || "").split("#")[1])));
        if (target) break;
        await sleep(100);
      }
      if (!target) return null;
      const { sessionId } = await cdp("Target.attachToTarget", { targetId: target.targetId, flatten: true });
      const dom = await evalIn(sessionId, inspectExpr);
      return { sessionId, dom };
    };

    const flowResult = await pop("(" + flow.toString() + ")(" + JSON.stringify(base) + ")");
    if (!flowResult || flowResult.error) {
      check("flusso popup", false, flowResult && flowResult.error ? flowResult.error : "nessun risultato");
    } else {
      const c = flowResult.checks || {};
      const cEarly = flowResult.checks || {};
      let pageHasNoRuntime = false;
      if (cEarly.formUrl) {
        const infos = (await cdp("Target.getTargets")).targetInfos || [];
        const pageTarget = infos.find((t) => t.type === "page" && t.url === cEarly.formUrl);
        if (pageTarget) {
          const { sessionId } = await cdp("Target.attachToTarget", { targetId: pageTarget.targetId, flatten: true });
          pageHasNoRuntime = await evalIn(
            sessionId,
            "typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function'"
          );
        }
      }
      cEarly.pageHasNoRuntime = pageHasNoRuntime;

      const articleView = await inspectLight(flowResult.articleLightUrl);
      const chatView = await inspectLight(flowResult.chatLightUrl);
      const htmlView = await inspectLight(flowResult.htmlLightUrl);
      const appView = await inspectLight(flowResult.appLightUrl);
      if (articleView) {
        c.articleDom = articleView.dom;
        await evalIn(articleView.sessionId, "document.getElementById('show-images') && document.getElementById('show-images').click()");
        await sleep(150);
        c.imagesAfterShow = await evalIn(articleView.sessionId, "document.querySelectorAll('img').length");
        c.iconCompare = await evalIn(
          articleView.sessionId,
          `(async () => {
            const marked = ((document.querySelector('link[rel="icon"]') || {}).href || "");
            const pageUrl = decodeURIComponent(((location.href.split("&u=")[1]) || ""));
            const src = chrome.runtime.getURL("/_favicon/?pageUrl=" + encodeURIComponent(pageUrl) + "&size=32");
            const plain = await new Promise((resolve) => {
              const img = new Image();
              img.onload = () => {
                const canvas = document.createElement("canvas");
                canvas.width = 32; canvas.height = 32;
                canvas.getContext("2d").drawImage(img, 0, 0, 32, 32);
                try { resolve(canvas.toDataURL("image/png")); } catch { resolve(""); }
              };
              img.onerror = () => resolve("");
              img.src = src;
            });
            return { marked, plain, different: Boolean(marked && marked.startsWith("data:image") && marked !== plain) };
          })()`
        );
      }
      if (chatView) {
        c.chatHasMessages = (chatView.dom.body || "").includes("Messaggio 0:") && (chatView.dom.body || "").includes("Messaggio 39:");
      }
      if (htmlView) {
        c.htmlDom = {
          jsLinks: htmlView.dom.jsLinks,
          literal: (htmlView.dom.body || "").includes("<img src=x") && (htmlView.dom.body || "").includes("<script>"),
          imgs: htmlView.dom.imgs,
        };
      }

      const extra = async (localBase, htmlLightId, pinnedLightId) => {
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        const send = (m) => chrome.runtime.sendMessage(m);
        const waitLoaded = async (id) => {
          for (let i = 0; i < 40; i++) {
            const t = await chrome.tabs.get(id).catch(() => null);
            if (!t) return null;
            if (t.status === "complete") return t;
            await pause(100);
          }
          return chrome.tabs.get(id).catch(() => null);
        };
        const out = { checks: {} };

        if (htmlLightId) {
          const before = await chrome.tabs.get(htmlLightId);
          const token = ((before.url || "").split("#")[1] || "").slice(0, 32);
          await chrome.storage.session.remove("page:" + token);
          await chrome.tabs.reload(htmlLightId);
          await waitLoaded(htmlLightId);
          out.missingUrl = (await chrome.tabs.get(htmlLightId)).url;
        }

        if (pinnedLightId) {
          const before = await chrome.tabs.get(pinnedLightId);
          const token = ((before.url || "").split("#")[1] || "").slice(0, 32);
          const baseUrl = (before.url || "").split("#")[0];
          const bad = baseUrl + "#" + token + "&u=" + encodeURIComponent("javascript:alert(1)");
          await chrome.tabs.update(pinnedLightId, { url: bad });
          await chrome.tabs.reload(pinnedLightId).catch(() => {});
          await waitLoaded(pinnedLightId);
          await pause(200);
          const after = await chrome.tabs.get(pinnedLightId).catch(() => null);
          out.checks.jsHashUrl = after ? after.url : "";
          out.checks.jsHashStaysLight = Boolean(after && (after.url || "").includes("light.html"));
          out.checks.jsHashRefused = Boolean(after && !(after.url || "").startsWith("javascript:"));
          out.jsLightUrl = after ? after.url : "";
        }

        const scriptTab = await chrome.tabs.create({ url: localBase + "/boxscript", active: false });
        await waitLoaded(scriptTab.id);
        const scriptRes = await send({ cmd: "lighten", tabIds: [scriptTab.id] });
        const scriptOne = (scriptRes && scriptRes.results && scriptRes.results[0]) || { ok: false, reason: "nessun risultato" };
        out.checks.scriptBoxOk = Boolean(scriptOne.ok);
        out.checks.scriptBoxReason = scriptOne.reason || "";

        const promptTab = await chrome.tabs.create({ url: localBase + "/prompt", active: true });
        await waitLoaded(promptTab.id);
        await pause(150);
        const promptRes = await send({ cmd: "lighten", tabIds: [promptTab.id] });
        const promptOne = (promptRes && promptRes.results && promptRes.results[0]) || { ok: false, reason: "nessun risultato" };
        out.checks.promptOk = Boolean(promptOne.ok);
        out.checks.promptReason = promptOne.reason || "";

        const clickTab = await chrome.tabs.create({ url: localBase + "/boxclick", active: true });
        await waitLoaded(clickTab.id);
        out.clickTabId = clickTab.id;
        out.clickTabUrl = (await chrome.tabs.get(clickTab.id)).url;

        const fileTab = await chrome.tabs.create({ url: localBase + "/file", active: true });
        await waitLoaded(fileTab.id);
        await chrome.scripting.executeScript({
          target: { tabId: fileTab.id },
          func: () => {
            const inp = document.getElementById("up");
            const dt = new DataTransfer();
            dt.items.add(new File(["x"], "nota.txt", { type: "text/plain" }));
            inp.files = dt.files;
          },
        });
        out.fileTabId = fileTab.id;
        out.fileTabUrl = (await chrome.tabs.get(fileTab.id)).url;
        return out;
      };

      const extraPrep = await pop(
        "(" + extra.toString() + ")(" + JSON.stringify(base) + "," + JSON.stringify(flowResult.htmlLightId || null) + "," + JSON.stringify(flowResult.pinnedLightId || null) + ")"
      );
      Object.assign(c, (extraPrep && extraPrep.checks) || {});

      if (extraPrep && extraPrep.missingUrl) {
        const missingView = await inspectLight(extraPrep.missingUrl);
        c.missingDom = missingView ? missingView.dom : null;
        if (missingView) c.missingIcon = missingView.dom.iconHref || "";
        if (missingView) {
          await evalIn(
            missingView.sessionId,
            "document.getElementById('reopen') && document.getElementById('reopen').click()"
          );
          await sleep(500);
          const gone = await pop(
            "chrome.tabs.get(" + JSON.stringify(flowResult.htmlLightId) + ").then((t) => t.url).catch(() => '')"
          );
          c.missingReopened = String(gone || "").startsWith(base + "/htmltext");
          c.missingAfterUrl = gone;
        }
      }

      if (extraPrep && extraPrep.jsLightUrl) {
        const jsView = await inspectLight(extraPrep.jsLightUrl);
        c.jsDom = jsView ? jsView.dom : null;
        if (jsView) {
          await evalIn(
            jsView.sessionId,
            "(document.getElementById('reopen') || document.getElementById('restore')) && (document.getElementById('reopen') || document.getElementById('restore')).click()"
          );
          await sleep(300);
          const jsAfter = await pop(
            "chrome.tabs.get(" + JSON.stringify(flowResult.pinnedLightId) + ").then((t) => t.url).catch(() => '')"
          );
          c.jsAfterUrl = jsAfter;
          c.jsClickRefused = String(jsAfter || "").includes("light.html") && !String(jsAfter || "").startsWith("javascript:");
        }
      }

      if (extraPrep && extraPrep.clickTabId) {
        await pop("chrome.tabs.update(" + extraPrep.clickTabId + ", { active: true })");
        await sleep(150);
        const infos = (await cdp("Target.getTargets")).targetInfos || [];
        const clickTarget = infos.find((t) => t.type === "page" && t.url === extraPrep.clickTabUrl);
        if (clickTarget) {
          const { sessionId: clickSession } = await cdp("Target.attachToTarget", {
            targetId: clickTarget.targetId,
            flatten: true,
          });
          const box = await evalIn(
            clickSession,
            "(() => { const r = document.getElementById('c').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()"
          );
          await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y }, clickSession);
          await cdp(
            "Input.dispatchMouseEvent",
            { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 },
            clickSession
          );
          await cdp(
            "Input.dispatchMouseEvent",
            { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 },
            clickSession
          );
          await sleep(150);
          c.clickChecked = await evalIn(clickSession, "document.getElementById('c').checked === true");
        }
        const clickLighten = await pop(
          "chrome.runtime.sendMessage({ cmd: 'lighten', tabIds: [" + extraPrep.clickTabId + "] })"
        );
        const clickOne = (clickLighten && clickLighten.results && clickLighten.results[0]) || { ok: false };
        c.clickLightened = Boolean(clickOne.ok);
        c.clickReason = clickOne.reason || "";
      }

      if (extraPrep && extraPrep.fileTabId) {
        const fileRefuse = await pop(
          "chrome.runtime.sendMessage({ cmd: 'lighten', tabIds: [" + extraPrep.fileTabId + "] })"
        );
        const fileOne = (fileRefuse && fileRefuse.results && fileRefuse.results[0]) || { ok: false };
        c.fileRefused = fileOne.ok === false;
        c.fileReason = fileOne.reason || "";

        await evalIn(popSession, "location.reload()");
        await sleep(700);
        await evalIn(
          popSession,
          `(() => {
            const btn = Array.from(document.querySelectorAll("#tabs button")).find((b) => {
              const li = b.closest("li");
              return li && (li.textContent || "").includes("File scelto") && b.textContent === "Alleggerisci";
            });
            if (btn) btn.click();
            return Boolean(btn);
          })()`
        );
        await sleep(2500);
        const rowInfo = await evalIn(
          popSession,
          `(() => {
            const li = Array.from(document.querySelectorAll("#tabs li")).find((el) => (el.textContent || "").includes("File scelto"));
            if (!li) return { found: false };
            return {
              found: true,
              text: li.textContent || "",
              reason: (li.querySelector(".reason") || {}).textContent || "",
              anyway: Array.from(li.querySelectorAll("button")).map((b) => b.textContent).includes("Alleggerisci comunque"),
            };
          })()`
        );
        c.refuseRow = rowInfo;
        if (rowInfo && rowInfo.anyway) {
          await evalIn(
            popSession,
            `(() => {
              const btn = Array.from(document.querySelectorAll("#tabs button")).find((b) => b.textContent === "Alleggerisci comunque");
              if (btn) btn.click();
              return Boolean(btn);
            })()`
          );
          await sleep(2500);
        }
        const fileAfter = await pop(
          "chrome.tabs.query({}).then((tabs) => {" +
            "const orig = tabs.find((t) => t.id === " + extraPrep.fileTabId + ");" +
            "const light = tabs.find((t) => (t.url || '').includes('light.html') && decodeURIComponent((t.url || '').split('&u=')[1] || '').includes('/file'));" +
            "return { orig: orig ? orig.url : '', light: light ? light.url : '' };" +
            "})"
        );
        c.anywayLightened = Boolean(fileAfter && !fileAfter.orig && fileAfter.light);
        c.fileAfterUrl = fileAfter ? fileAfter.light || fileAfter.orig : "";
      }

      const rest = async (localBase, articleLightId) => {
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        const send = (m) => chrome.runtime.sendMessage(m);
        const open = async (path) => {
          const tab = await chrome.tabs.create({ url: localBase + path, active: false });
          for (let i = 0; i < 40; i++) {
            const t = await chrome.tabs.get(tab.id);
            if (t.status === "complete") return t;
            await pause(100);
          }
          return chrome.tabs.get(tab.id);
        };
        const out = { checks: {} };
        if (articleLightId) {
          const lightTab = await chrome.tabs.get(articleLightId);
          const restored = await send({ cmd: "restore", tabId: articleLightId });
          out.checks.restoreOk = Boolean(restored && restored.ok);
          await pause(300);
          const back = (await chrome.tabs.query({})).find((t) => (t.url || "").startsWith(localBase + "/article") && !(t.url || "").includes("?"));
          out.checks.restored = back
            ? { url: back.url, index: back.index, windowId: back.windowId, pinned: back.pinned }
            : null;
          out.checks.restorePlace = Boolean(
            back && back.windowId === lightTab.windowId && back.index === lightTab.index && back.pinned === lightTab.pinned
          );
          const storeAfter = await chrome.storage.session.get(null);
          out.checks.pageGoneAfterRestore = !Object.keys(storeAfter).some((k) => {
            const v = storeAfter[k];
            return k.startsWith("page:") && v && v.url === localBase + "/article";
          });
        }
        const otherA = await open("/article?o=a");
        const otherB = await open("/article?o=b");
        const otherC = await open("/article?o=c");
        await chrome.tabs.update(otherC.id, { active: true });
        const othersRes = await send({ cmd: "lighten_others" });
        const othersOk = ((othersRes && othersRes.results) || []).filter((r) => r.ok);
        out.checks.othersCount = othersOk.length;
        out.checks.activeKept = Boolean(await chrome.tabs.get(otherC.id).catch(() => null));
        out.checks.activeStillWeb = ((await chrome.tabs.get(otherC.id).catch(() => ({}))).url || "").startsWith("http");
        out.checks.otherAGone = !(await chrome.tabs.get(otherA.id).catch(() => null));
        out.checks.otherBGone = !(await chrome.tabs.get(otherB.id).catch(() => null));
        const closeLight = (await chrome.tabs.query({})).find((t) => (t.url || "").includes("light.html"));
        if (closeLight) {
          const beforeKeys = Object.keys(await chrome.storage.session.get(null)).filter((k) => k.startsWith("page:"));
          await chrome.tabs.remove(closeLight.id);
          await pause(250);
          const afterKeys = Object.keys(await chrome.storage.session.get(null)).filter((k) => k.startsWith("page:"));
          out.checks.closedDeletes = afterKeys.length < beforeKeys.length;
        }
        return out;
      };

      const restResult = await pop("(" + rest.toString() + ")(" + JSON.stringify(base) + "," + JSON.stringify(flowResult.articleLightId) + ")");
      Object.assign(c, (restResult && restResult.checks) || {});

      check("impostazioni predefinite dinamiche", c.defaultAutoMissing && c.defaultMinutesMissing);
      check("schede appena aperte ancora intere", c.notYetIdle);
      check("elenco schede disponibile", c.listHasStimaPath);
      check("schede ordinate per peso", c.sorted);
      check("pagina web senza runtime estensione", c.pageHasNoRuntime);
      check("modulo modificato alleggerito", c.formOk, c.formReason);
      check("valori del modulo salvati in sessione", c.formFieldsSaved);
      check("valori del modulo ripristinati", c.formRestored && c.formValueBack);
      check("app corta alleggerita", c.appOk, c.appReason);
      check("app con aggiornamento acceso", c.appRefreshApp);
      if (appView) {
        check("copia app con riga dedicata", /app/i.test(appView.dom.notice || "") && /sito vero/.test(appView.dom.notice || ""), appView.dom.notice);
        check("copia app ha titolo e icona", appView.dom.docTitle === "App" && String(appView.dom.iconHref || "").startsWith("data:image"), JSON.stringify({ title: appView.dom.docTitle, icon: appView.dom.iconHref }));
      } else {
        check("copia app con riga dedicata", false, "copia non ispezionata");
        check("copia app ha titolo e icona", false, "copia non ispezionata");
      }
      check("articolo alleggerito", c.articleOk, c.articleReason);
      check("originale rimosso solo dopo la copia", c.articleOriginalRemoved && c.articleLight);
      if (c.articleDom) {
        check("copia di sola lettura", /sola lettura/.test(c.articleDom.notice || ""), c.articleDom.notice);
        check("titolo senza suffisso", c.articleDom.docTitle === "Articolo di prova", c.articleDom.docTitle);
        check("icona data URL presente", String(c.articleDom.iconHref || "").startsWith("data:image"), c.articleDom.iconHref);
        check("icona diversa da quella semplice", Boolean(c.iconCompare && c.iconCompare.different), JSON.stringify(c.iconCompare || {}));
        check("barra Apri il sito vero", c.articleDom.bar && c.articleDom.restore === "Apri il sito vero");
        check("MB liberati in barra", /MB/.test(c.articleDom.freed || ""), c.articleDom.freed);
        check("immagini spente all'inizio", c.articleDom.imgs === 0 && c.articleDom.showImages === "Mostra immagini");
        check("immagini dopo Mostra immagini", c.imagesAfterShow >= 1, String(c.imagesAfterShow));
        check("link javascript assente sulla copia articolo", c.articleDom.jsLinks === 0);
        check("nav e footer esclusi", !(c.articleDom.body || "").includes("xyzfooter") && !(c.articleDom.body || "").includes("xyzNavSkip"));
        check("link oltre 12 raggruppati", c.articleDom.groups >= 1, c.articleDom.groupSummary);
        check("grassetto e testo articolo", (c.articleDom.body || "").includes("Titolo dell'articolo") && (c.articleDom.body || "").includes("grassetto"));
      } else {
        check("DOM copia articolo", false, "copia non ispezionata");
      }
      check("contenuto solo in storage.session", c.sessionHasPage && c.localNoPageText);
      check("chat alleggerita", c.chatOk, c.chatReason);
      check("chat conserva i messaggi", c.chatHasMessages);
      check("pagina HTML alleggerita", c.htmlOk, c.htmlReason);
      if (c.htmlDom) {
        check("HTML finto resta testo", c.htmlDom.literal && c.htmlDom.jsLinks === 0 && c.htmlDom.imgs === 0, JSON.stringify(c.htmlDom));
      } else {
        check("HTML finto resta testo", false, "copia non ispezionata");
      }
      check("scheda fissata alleggerita", c.pinnedOk, c.pinnedReason);
      check("posizione e pin conservati", c.pinnedPreserved, JSON.stringify(c.pinnedNow || {}));
      check("scheda in mezzo alleggerita", c.midOk, c.midReason);
      check("posizione in mezzo conservata", c.midPreserved, JSON.stringify(c.midNow || {}));
      check("gruppo creato", typeof c.groupId === "number", c.groupError || String(c.groupId));
      check("scheda di gruppo alleggerita", c.groupOk, c.groupReason);
      check("gruppo e posizione conservati", c.groupPreserved, JSON.stringify(c.groupNow || {}));
      check("ripristino", c.restoreOk);
      check("ripristino nella stessa posizione", c.restorePlace, JSON.stringify(c.restored || {}));
      check("voce di sessione tolta al ripristino", c.pageGoneAfterRestore);
      check("alleggerisci tutte le altre", c.otherAGone && c.otherBGone && c.activeKept && c.activeStillWeb, "ok=" + c.othersCount);
      check("chiusura copia cancella la voce", c.closedDeletes);
      check("stima almeno 25 MB", (c.articleWeightKb || 0) >= 25 * 1024, String(c.articleWeightKb));
      check(
        "voce mancante rilegge il testo",
        Boolean(
          c.missingDom &&
            /HTML finto resta testo|Testo con HTML|Il testo resta testo/.test(c.missingDom.body || "")
        ),
        JSON.stringify(c.missingDom || {})
      );
      check("icona anche senza voce di sessione", String(c.missingIcon || "").startsWith("data:image"), String(c.missingIcon || ""));
      check("javascript: nel frammento rifiutato", c.jsHashStaysLight && c.jsHashRefused && (c.jsClickRefused || (!c.jsAfterUrl && c.jsHashStaysLight)), String(c.jsAfterUrl || c.jsHashUrl || ""));
      check("casella impostata dallo script accettata", c.scriptBoxOk, c.scriptBoxReason);
      check("contenteditable vuoto con focus accettato", c.promptOk, c.promptReason);
      check("clic reale sulla casella", c.clickChecked);
      check("casella cliccata alleggerita", c.clickLightened, c.clickReason);
      check("file già scelto rifiutato", c.fileRefused && /file già scelto/.test(c.fileReason || ""), c.fileReason);
      check(
        "motivo del rifiuto nella riga",
        Boolean(c.refuseRow && c.refuseRow.found && /file già scelto/i.test(c.refuseRow.reason || c.refuseRow.text || "")),
        JSON.stringify(c.refuseRow || {})
      );
      check("Alleggerisci comunque visibile", Boolean(c.refuseRow && c.refuseRow.anyway), JSON.stringify(c.refuseRow || {}));
      check("Alleggerisci comunque alleggerisce", c.anywayLightened, String(c.fileAfterUrl || ""));
    }

    const popupUi = await pop(`({
      headline: document.getElementById("headline").textContent,
      others: document.getElementById("others").textContent,
      hostHidden: document.getElementById("host").hidden,
      note: document.getElementById("note").textContent,
      measuredHidden: document.getElementById("measured").hidden,
      labels: Array.from(document.querySelectorAll("button")).map((b) => b.textContent),
      weights: Array.from(document.querySelectorAll(".weight")).map((e) => e.textContent)
    })`);
    await pop("document.getElementById('others') && true");
    // Ricarica il popup per leggere l'elenco aggiornato.
    await cdp("Target.activateTarget", { targetId: popTarget }).catch(() => {});
    await evalIn(popSession, "location.reload()");
    await sleep(800);
    const popupAfter = await evalIn(
      popSession,
      `({
        headline: document.getElementById("headline").textContent,
        others: document.getElementById("others").textContent,
        hostHidden: document.getElementById("host").hidden,
        note: document.getElementById("note").textContent,
        measuredHidden: document.getElementById("measured").hidden,
        labels: Array.from(document.querySelectorAll("#tabs button")).map((b) => b.textContent),
        weights: Array.from(document.querySelectorAll(".weight")).map((e) => e.textContent),
        siteCtl: Array.from(document.querySelectorAll(".site-ctl button")).map((b) => b.textContent)
      })`
    );
    check("pulsante tutte le altre", /Alleggerisci tutte le altre/.test(popupAfter.others || popupUi.others || ""));
    check(
      "controllo Mai per questo sito",
      (popupAfter.siteCtl || []).some((t) => t === "Mai per questo sito" || t === "Consenti"),
      JSON.stringify(popupAfter.siteCtl)
    );
    check(
      "stima sulle schede",
      (popupAfter.weights || []).some((w) => /MB/.test(w)) || (popupAfter.weights || []).length === 0,
      JSON.stringify(popupAfter.weights)
    );
    check(
      "azioni Alleggerisci o Apri il sito vero",
      (popupAfter.labels || []).some((t) => t === "Alleggerisci" || t === "Apri il sito vero"),
      JSON.stringify(popupAfter.labels)
    );
    check("senza host nessun errore in UI", popupAfter.hostHidden === true && !/programma locale non/i.test(popupAfter.note || ""));
    check("misurato nascosto senza host", popupAfter.measuredHidden === true);
    const bgSrc = await pop("fetch(chrome.runtime.getURL('background.js')).then((r) => r.text())");
    const addLines = String(bgSrc || "").split("\n").filter((l) => l.includes("addListener"));
    const listenerAsync = addLines.some((l) => !/^\s*(api|p)\.\S*addListener/.test(l));
    check("nessun listener registrato in modo asincrono", !listenerAsync && addLines.length >= 8, addLines.join(" | "));
    check("niente setInterval nel worker", !/\bsetInterval\s*\(/.test(bgSrc || ""));
    check("autoTick esposto per i test", /function autoTick\s*\(/.test(bgSrc || "") && /globalThis\.autoTick/.test(bgSrc || ""));

    check("tempo sotto un minuto", Date.now() - started < 60000, String(Date.now() - started) + " ms");

    try {
      await cdp("Browser.close");
    } catch {}
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + (err && err.message ? err.message : String(err)));
  } finally {
    clearTimeout(killer);
    cleanup();
  }

  if (failed) {
    console.log("FAILED " + failed);
    process.exitCode = 1;
  } else {
    console.log("ALL PASS");
  }
})();
