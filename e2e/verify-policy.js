// Verifica la nuova politica di alleggerimento. Chrome headless, profilo temporaneo, solo pagine locali.
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const EXT = path.resolve(__dirname, "..", "extension");
const CHROME = "/opt/google/chrome/chrome";
const OVERALL_MS = 59000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

function startServer() {
  const hangs = [];
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const done = (body) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(body);
    };
    if (url === "/hang") {
      hangs.push(res);
      return;
    }
    if (url === "/app") {
      return done(`<!doctype html><meta charset="utf-8"><title>App corta</title><body><div id="root">ok</div></body>`);
    }
    if (url === "/form") {
      return done(`<!doctype html><meta charset="utf-8"><title>Modulo iframe</title>
<main><h1>Modulo principale</h1><p>${TEXT}</p>
<form><input id="mainf" name="mainf" value=""><textarea id="note">predefinito</textarea>
<select id="pick"><option value="a">A</option><option value="b">B</option></select>
<label><input id="ck" type="checkbox"> scelta</label></form>
<iframe id="fr" src="/frame"></iframe></main>`);
    }
    if (url === "/frame") {
      return done(`<!doctype html><meta charset="utf-8"><title>Frame</title>
<form><input id="inner" name="inner" value=""></form>`);
    }
    if (url === "/late") {
      return done(`<!doctype html><meta charset="utf-8"><title>Campo tardi</title>
<main><h1>Campo creato dopo</h1><p>${TEXT}</p><div id="slot"></div></main>
<script>
  setTimeout(() => {
    const inp = document.createElement("input");
    inp.id = "late";
    inp.value = "";
    document.getElementById("slot").appendChild(inp);
  }, 1200);
</script>`);
    }
    if (url === "/secrets") {
      return done(`<!doctype html><meta charset="utf-8"><title>Segreti</title>
<main><h1>Accesso e carta</h1><p>${TEXT}${TEXT}</p>
<input id="user" value="">
<input id="pw" type="password" value="">
<input id="otp" autocomplete="one-time-code" value="">
<input id="cc" autocomplete="cc-number" value="">
<input id="hid" type="hidden" value="nascosto-iniziale">
</main>`);
    }
    if (url === "/pagefill") {
      return done(`<!doctype html><meta charset="utf-8"><title>Valore di pagina</title>
<main><h1>Campo riempito dallo script</h1><p>${TEXT}</p>
<input id="f" value=""></main>
<script>document.getElementById("f").value = "dalla-pagina";</script>`);
    }
    if (url === "/file") {
      return done(`<!doctype html><meta charset="utf-8"><title>File</title>
<main><h1>File</h1><p>${TEXT}</p><input id="up" type="file"></main>`);
    }
    if (url === "/chatbox") {
      return done(`<!doctype html><meta charset="utf-8"><title>Chat scritta</title>
<main><h1>Chat</h1><p>${TEXT}</p>
<div id="box" contenteditable="true" style="min-height:40px;border:1px solid #999"></div></main>`);
    }
    if (url === "/writingblock") {
      return done(`<!doctype html><meta charset="utf-8"><title>Blocco di scrittura</title>
<main><h1>Chat</h1><p>${TEXT}</p>
<div data-testid="chatgpt-writing-block" data-oai-writing-block-surface>
<div contenteditable="true" style="min-height:40px;border:1px solid #999">testo del modello</div></div>
<form><div id="box" contenteditable="true" style="min-height:40px;border:1px solid #999"></div></form></main>`);
    }
    if (url === "/secret") {
      return done(`<!doctype html><meta charset="utf-8"><title>Password visibile</title>
<main><h1>Accedi</h1><p>${TEXT}${TEXT}</p>
<label>Password <input type="password" id="pw"></label></main>`);
    }
    if (url === "/hangpage") {
      const host = req.headers.host || "";
      const other = host.startsWith("127.0.0.1") ? host.replace("127.0.0.1", "localhost") : host.replace("localhost", "127.0.0.1");
      return done(`<!doctype html><meta charset="utf-8"><title>Iframe muto</title>
<main><h1>Pagina con iframe</h1><p>${TEXT}</p>
<iframe src="http://${other}/hang"></iframe></main>`);
    }
    if (url === "/article") {
      return done(`<!doctype html><meta charset="utf-8"><title>Articolo</title>
<main><h1>Titolo</h1><p>${TEXT}</p></main>`);
    }
    res.writeHead(404);
    res.end("no");
  });
  return new Promise((resolve) => {
    server.listen(0, "0.0.0.0", () => resolve({ server, hangs }));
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
  let hangs = [];

  const check = (name, cond, detail) => {
    const ok = Boolean(cond);
    if (!ok) failed += 1;
    console.log((ok ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };

  const killOwnChrome = () => {
    if (!chromeProc || !chromeProc.pid) return;
    const pid = chromeProc.pid;
    try { process.kill(-pid, "SIGTERM"); } catch {}
    try { process.kill(-pid, "SIGKILL"); } catch {}
    try { chromeProc.kill("SIGKILL"); } catch {}
  };

  const cleanup = () => {
    killOwnChrome();
    for (const res of hangs) {
      try { res.destroy(); } catch {}
    }
    hangs = [];
    if (server) {
      try { server.close(); } catch {}
      try { if (server.closeAllConnections) server.closeAllConnections(); } catch {}
    }
    if (profileDir) {
      for (let i = 0; i < 8; i++) {
        try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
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

    const srv = await startServer();
    server = srv.server;
    hangs = srv.hangs;
    const port = server.address().port;
    const base = "http://127.0.0.1:" + port;
    profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "ramsaver-policy-"));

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
    chromeProc.on("error", (err) => { chromeDead = err; });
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
        try { msg = JSON.parse(raw); } catch { continue; }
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
      const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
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
    await pop("chrome.storage.local.set({ auto: false, minutes: 5 })");

    const swEval = async (expression) => {
      await pop("chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null)");
      let target = null;
      for (let i = 0; i < 40; i++) {
        const infos = (await cdp("Target.getTargets")).targetInfos || [];
        target = infos.find((t) => (t.type === "service_worker" || t.type === "worker") && (t.url || "").includes(extId));
        if (target) break;
        await sleep(100);
      }
      if (!target) throw new Error("service worker non trovato");
      const { sessionId } = await cdp("Target.attachToTarget", { targetId: target.targetId, flatten: true });
      return evalIn(sessionId, expression);
    };

    const attachPage = async (pred) => {
      for (let i = 0; i < 40; i++) {
        const infos = (await cdp("Target.getTargets")).targetInfos || [];
        const t = infos.find((x) => x.type === "page" && pred(x.url || ""));
        if (t) {
          const { sessionId } = await cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
          return { sessionId, url: t.url };
        }
        await sleep(100);
      }
      return null;
    };

    const app = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/app")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const light = await chrome.tabs.get(one.id);
      const restored = await chrome.runtime.sendMessage({ cmd: "restore", tabId: one.id });
      await pause(400);
      const back = restored && restored.id ? await chrome.tabs.get(restored.id).catch(() => null) : null;
      return { ok: true, url: light.url, restored: Boolean(restored && restored.ok), back: back ? back.url : "" };
    })()`);
    check("app corta alleggerita e ripristinata", app && app.ok && app.restored && String(app.back || "").includes("/app"), JSON.stringify(app || {}));
    if (app && app.url) {
      // La copia è già stata ripristinata: il controllo della riga sta in verify.js.
    }

    const formPrep = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/form")}, active: false });
      for (let i = 0; i < 50; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await pause(200);
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: () => {
          const main = document.getElementById("mainf");
          if (main) main.value = "valore-principale";
          const note = document.getElementById("note");
          if (note) note.value = "nota cambiata";
          const pick = document.getElementById("pick");
          if (pick) pick.value = "b";
          const ck = document.getElementById("ck");
          if (ck) ck.checked = true;
          const inner = document.getElementById("inner");
          if (inner) inner.value = "valore-iframe";
        },
      });
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      return { tabId: tab.id, ...one };
    })()`);
    check("modulo con iframe alleggerito", formPrep && formPrep.ok, JSON.stringify(formPrep || {}));
    if (formPrep && formPrep.ok) {
      const restored = await pop(`chrome.runtime.sendMessage({ cmd: "restore", tabId: ${formPrep.id} })`);
      await sleep(800);
      const values = restored && restored.id
        ? await pop(`(async () => {
            const pause = (ms) => new Promise((r) => setTimeout(r, ms));
            for (let i = 0; i < 40; i++) {
              const t = await chrome.tabs.get(${restored.id}).catch(() => null);
              if (t && t.status === "complete") break;
              await pause(100);
            }
            const frames = await chrome.scripting.executeScript({
              target: { tabId: ${restored.id}, allFrames: true },
              func: () => ({
                main: (document.getElementById("mainf") || {}).value || "",
                note: (document.getElementById("note") || {}).value || "",
                pick: (document.getElementById("pick") || {}).value || "",
                ck: Boolean(document.getElementById("ck") && document.getElementById("ck").checked),
                inner: (document.getElementById("inner") || {}).value || "",
              }),
            });
            return (frames || []).map((f) => f.result);
          })()`)
        : [];
      const main = (values || []).find((v) => v && v.main) || {};
      const inner = (values || []).find((v) => v && v.inner) || {};
      check(
        "valori ripristinati nella pagina e nell'iframe",
        main.main === "valore-principale" && main.note === "nota cambiata" && main.pick === "b" && main.ck === true && inner.inner === "valore-iframe",
        JSON.stringify(values || [])
      );
    } else {
      check("valori ripristinati nella pagina e nell'iframe", false, "alleggerimento fallito");
    }

    const late = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/late")}, active: true });
      for (let i = 0; i < 50; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await pause(1400);
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => { document.getElementById("late").value = "campo-tardi"; },
      });
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      await chrome.tabs.update(one.id, { active: true });
      const restored = await chrome.runtime.sendMessage({ cmd: "restore", tabId: one.id });
      if (!restored || !restored.ok) return { ok: false, reason: "ripristino" };
      let value = "";
      for (let n = 0; n < 40; n++) {
        await pause(150);
        try {
          const got = await chrome.scripting.executeScript({
            target: { tabId: restored.id },
            func: () => (document.getElementById("late") || {}).value || "",
          });
          value = (got && got[0] && got[0].result) || "";
          if (value === "campo-tardi") break;
        } catch (err) {}
      }
      return { ok: true, value };
    })()`);
    check("campo creato tardi ripristinato", late && late.value === "campo-tardi", JSON.stringify(late || {}));

    const secrets = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/secrets")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          document.getElementById("user").value = "nome-visibile";
          document.getElementById("pw").value = "segreto-password-xyz";
          document.getElementById("otp").value = "codice-otp-999";
          document.getElementById("cc").value = "4111111111111111";
          document.getElementById("hid").value = "nascosto-cambiato";
        },
      });
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      const store = await chrome.storage.session.get(null);
      const json = JSON.stringify(store);
      return {
        ok: Boolean(one.ok),
        reason: one.reason || "",
        userSaved: json.includes("nome-visibile"),
        passwordPresent: json.includes("segreto-password-xyz"),
        otpPresent: json.includes("codice-otp-999"),
        cardPresent: json.includes("4111111111111111"),
        hiddenPresent: json.includes("nascosto-cambiato"),
      };
    })()`);
    check(
      "password e carta mai in storage",
      secrets && secrets.ok && secrets.userSaved && !secrets.passwordPresent && !secrets.otpPresent && !secrets.cardPresent && !secrets.hiddenPresent,
      JSON.stringify(secrets || {})
    );

    const pagefill = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/pagefill")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => { document.getElementById("f").value = "digitato-utente"; },
      });
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const restored = await chrome.runtime.sendMessage({ cmd: "restore", tabId: one.id });
      await pause(700);
      let value = "";
      if (restored && restored.id) {
        const got = await chrome.scripting.executeScript({
          target: { tabId: restored.id },
          func: () => (document.getElementById("f") || {}).value || "",
        });
        value = (got && got[0] && got[0].result) || "";
      }
      return { ok: Boolean(one.ok && restored && restored.ok), value };
    })()`);
    check("valore scritto dalla pagina dopo il ricaricamento non sovrascritto", pagefill && pagefill.value === "dalla-pagina", JSON.stringify(pagefill || {}));

    const fileLight = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/file")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const inp = document.getElementById("up");
          const dt = new DataTransfer();
          dt.items.add(new File(["x"], "nota.txt", { type: "text/plain" }));
          inp.files = dt.files;
        },
      });
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      const still = Boolean(await chrome.tabs.get(tab.id).catch(() => null));
      return { ...one, still };
    })()`);
    check("file già scelto alleggerito", fileLight && fileLight.ok === true && !fileLight.still, JSON.stringify(fileLight || {}));

    const chatPrep = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/chatbox")}, active: true });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      return { id: tab.id, url: (await chrome.tabs.get(tab.id)).url };
    })()`);
    if (chatPrep && chatPrep.id) {
      await pop("chrome.tabs.update(" + chatPrep.id + ", { active: true })");
      await sleep(150);
      const chatPage = await attachPage((u) => u === chatPrep.url);
      if (chatPage) {
        const box = await evalIn(
          chatPage.sessionId,
          "(() => { const r = document.getElementById('box').getBoundingClientRect(); return { x: r.x + 8, y: r.y + 8 }; })()"
        );
        await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y }, chatPage.sessionId);
        await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 }, chatPage.sessionId);
        await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 }, chatPage.sessionId);
        await cdp("Input.insertText", { text: "messaggio digitato" }, chatPage.sessionId);
        await sleep(150);
      }
      const typed = chatPage ? await evalIn(chatPage.sessionId, "(document.getElementById('box')||{}).textContent || ''") : "";
      const chatOk = await pop("chrome.runtime.sendMessage({ cmd: 'lighten', tabIds: [" + chatPrep.id + "] })");
      const chatOne = (chatOk && chatOk.results && chatOk.results[0]) || {};
      let back = "";
      if (chatOne.ok && chatOne.id) {
        const restored = await pop("chrome.runtime.sendMessage({ cmd: 'restore', tabId: " + chatOne.id + " })");
        if (restored && restored.id) {
          for (let n = 0; n < 40; n++) {
            await sleep(150);
            try {
              back = await pop(`chrome.scripting.executeScript({ target: { tabId: ${restored.id} }, func: () => (document.getElementById("box")||{}).textContent || "" }).then((r) => (r && r[0] && r[0].result) || "")`);
              if (/messaggio digitato/.test(back || "")) break;
            } catch (err) {}
          }
        }
      }
      check(
        "chat con testo digitato alleggerita e ripristinata",
        /messaggio digitato/.test(typed || "") && chatOne.ok === true && /messaggio digitato/.test(back || ""),
        JSON.stringify({ typed, chatOne, back })
      );
    } else {
      check("chat con testo digitato rifiutata", false, "scheda assente");
    }

    const writePrep = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/writingblock")}, active: true });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      return { id: tab.id, url: (await chrome.tabs.get(tab.id)).url };
    })()`);
    if (writePrep && writePrep.id) {
      await pop("chrome.tabs.update(" + writePrep.id + ", { active: true })");
      await sleep(150);
      const writePage = await attachPage((u) => u === writePrep.url);
      if (writePage) {
        const pt = await evalIn(
          writePage.sessionId,
          "(() => { const r = document.querySelector('h1').getBoundingClientRect(); return { x: r.x + 8, y: r.y + 8 }; })()"
        );
        await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y }, writePage.sessionId);
        await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 }, writePage.sessionId);
        await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 }, writePage.sessionId);
        await sleep(150);
      }
      const blockTxt = writePage
        ? await evalIn(
            writePage.sessionId,
            "(() => { const b = document.querySelector('[data-testid=\"chatgpt-writing-block\"]'); const box = document.getElementById('box'); return { block: (b && b.textContent) || '', box: (box && box.textContent) || '' }; })()"
          )
        : {};
      const writeOk = await pop("chrome.runtime.sendMessage({ cmd: 'lighten', tabIds: [" + writePrep.id + "] })");
      const writeOne = (writeOk && writeOk.results && writeOk.results[0]) || {};
      let savedDraft = false;
      if (writeOne.ok) {
        savedDraft = await pop(`chrome.storage.session.get(null).then((store) => Object.values(store).some((v) => Array.isArray(v && v.fields) && v.fields.some((f) => /testo del modello/.test((f && f.value) || ""))))`);
      }
      check(
        "writing block pieno con casella vuota alleggerito",
        /testo del modello/.test((blockTxt && blockTxt.block) || "") && !String((blockTxt && blockTxt.box) || "").trim() && writeOne.ok === true && !savedDraft,
        JSON.stringify({ blockTxt, writeOne, savedDraft })
      );
    } else {
      check("writing block pieno con casella vuota alleggerito", false, "scheda assente");
    }

    const writeTypedPrep = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/writingblock")}, active: true });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      return { id: tab.id, url: (await chrome.tabs.get(tab.id)).url };
    })()`);
    if (writeTypedPrep && writeTypedPrep.id) {
      await pop("chrome.tabs.update(" + writeTypedPrep.id + ", { active: true })");
      await sleep(150);
      const writeTypedPage = await attachPage((u) => u === writeTypedPrep.url);
      if (writeTypedPage) {
        const box = await evalIn(
          writeTypedPage.sessionId,
          "(() => { const r = document.getElementById('box').getBoundingClientRect(); return { x: r.x + 8, y: r.y + 8 }; })()"
        );
        await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y }, writeTypedPage.sessionId);
        await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 }, writeTypedPage.sessionId);
        await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 }, writeTypedPage.sessionId);
        await cdp("Input.insertText", { text: "messaggio digitato" }, writeTypedPage.sessionId);
        await sleep(150);
      }
      const typedBox = writeTypedPage ? await evalIn(writeTypedPage.sessionId, "(document.getElementById('box')||{}).textContent || ''") : "";
      const writeTyped = await pop("chrome.runtime.sendMessage({ cmd: 'lighten', tabIds: [" + writeTypedPrep.id + "] })");
      const writeTypedOne = (writeTyped && writeTyped.results && writeTyped.results[0]) || {};
      let typedBack = "";
      if (writeTypedOne.ok && writeTypedOne.id) {
        const restoredTyped = await pop("chrome.runtime.sendMessage({ cmd: 'restore', tabId: " + writeTypedOne.id + " })");
        if (restoredTyped && restoredTyped.id) {
          for (let n = 0; n < 40; n++) {
            await sleep(150);
            try {
              typedBack = await pop(`chrome.scripting.executeScript({ target: { tabId: ${restoredTyped.id} }, func: () => (document.getElementById("box")||{}).textContent || "" }).then((r) => (r && r[0] && r[0].result) || "")`);
              if (/messaggio digitato/.test(typedBack || "")) break;
            } catch (err) {}
          }
        }
      }
      check(
        "writing block con testo digitato nella casella alleggerito e ripristinato",
        /messaggio digitato/.test(typedBox || "") && writeTypedOne.ok === true && /messaggio digitato/.test(typedBack || ""),
        JSON.stringify({ typedBox, writeTypedOne, typedBack })
      );
    } else {
      check("writing block con testo digitato nella casella alleggerito e ripristinato", false, "scheda assente");
    }

    await pop("chrome.storage.local.set({ auto: true, minutes: 5 })");
    const secretPrep = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const keeper = await chrome.tabs.create({ url: ${JSON.stringify(base + "/article?keep=1")}, active: true });
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/secret")}, active: false });
      for (const id of [keeper.id, tab.id]) {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id);
          if (t.status === "complete") break;
          await pause(100);
        }
      }
      return { keeperId: keeper.id, tabId: tab.id };
    })()`);
    await swEval("autoTick(" + (Date.now() + 10 * 60 * 1000) + ")");
    await sleep(400);
    const secretAfter = await pop(`(async () => {
      const orig = await chrome.tabs.get(${secretPrep.tabId}).catch(() => null);
      const tabs = await chrome.tabs.query({});
      const light = tabs.find((t) => (t.url || "").includes("light.html") && decodeURIComponent((t.url || "").split("&u=")[1] || "").includes("/secret"));
      return { orig: Boolean(orig), light: Boolean(light) };
    })()`);
    check("pagina con password alleggerita in automatico", secretAfter && !secretAfter.orig && secretAfter.light, JSON.stringify(secretAfter || {}));

    await pop("chrome.storage.local.set({ auto: false })");
    const hangTabId = await pop(`chrome.tabs.create({ url: ${JSON.stringify(base + "/hangpage")}, active: false }).then((t) => t.id)`);
    await sleep(800);
    const hang = await pop(`(async () => {
      const started = Date.now();
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [${hangTabId}] });
      const one = (res && res.results && res.results[0]) || {};
      return { ...one, ms: Date.now() - started, tabId: ${hangTabId} };
    })()`);
    check("iframe cross-origin muto non blocca l'alleggerimento", hang && hang.ok, JSON.stringify(hang || {}));

    const versionClear = await pop(`(async () => {
      await chrome.storage.local.set({ refuseVersion: "0.0.0" });
      await chrome.storage.session.set({ "refuse:999001": { url: "http://example.invalid/" } });
      return true;
    })()`);
    await swEval("clearOldRefusals()");
    const afterClear = await pop(`(async () => {
      const rec = await chrome.storage.session.get("refuse:999001");
      const ver = await chrome.storage.local.get("refuseVersion");
      return { gone: !rec["refuse:999001"], ver: ver.refuseVersion };
    })()`);
    const expectedVersion = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8")).version;
    check("rifiuti vecchi cancellati al cambio versione", versionClear && afterClear.gone && afterClear.ver === expectedVersion, JSON.stringify(afterClear || {}));

    const bgSrc = await pop("fetch(chrome.runtime.getURL('background.js')).then((r) => r.text())");
    const lightSrc = await pop("fetch(chrome.runtime.getURL('light.js')).then((r) => r.text())");
    check("niente innerHTML", !/\.innerHTML\b/.test(bgSrc || "") && !/\.innerHTML\b/.test(lightSrc || ""));
    check("tempo sotto un minuto", Date.now() - started < 60000, String(Date.now() - started) + " ms");

    try { await cdp("Browser.close"); } catch {}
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
