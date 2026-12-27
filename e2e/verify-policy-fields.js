// Verifica ripristino dei campi e tempo di riattivazione. Chrome headless, profilo temporaneo.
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
  const visits = { count: 0, reorder: 0, ghost: 0 };
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const done = (body) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(body);
    };
    if (url === "/article") {
      return done(`<!doctype html><meta charset="utf-8"><title>Articolo</title>
<main><h1>Titolo</h1><p>${TEXT}</p></main>`);
    }
    if (url === "/radios") {
      return done(`<!doctype html><meta charset="utf-8"><title>Radio</title>
<main><h1>Gruppo radio</h1><p>${TEXT}</p>
<form>
<label><input type="radio" name="tono" value="basso"> basso</label>
<label><input type="radio" name="tono" value="medio"> medio</label>
<label><input type="radio" name="tono" value="alto"> alto</label>
</form></main>`);
    }
    if (url === "/checks") {
      return done(`<!doctype html><meta charset="utf-8"><title>Caselle</title>
<main><h1>Gruppo caselle</h1><p>${TEXT}</p>
<form>
<label><input type="checkbox" name="via" value="a"> a</label>
<label><input type="checkbox" name="via" value="b"> b</label>
<label><input type="checkbox" name="via" value="c"> c</label>
</form></main>`);
    }
    if (url === "/righe") {
      return done(`<!doctype html><meta charset="utf-8"><title>Righe</title>
<main><h1>Nomi ripetuti</h1><p>${TEXT}</p>
<form>
<input name="riga[]" value="">
<input name="riga[]" value="">
<input name="riga[]" value="">
</form></main>`);
    }
    if (url === "/count") {
      visits.count += 1;
      const n = visits.count === 1 ? 3 : 4;
      const inputs = Array.from({ length: n }, () => '<input name="riga[]" value="">').join("\n");
      return done(`<!doctype html><meta charset="utf-8"><title>Conteggio</title>
<main><h1>Conteggio cambiato</h1><p>${TEXT}</p>
<form>${inputs}</form></main>`);
    }
    if (url === "/reorder") {
      visits.reorder += 1;
      const order = visits.reorder === 1 ? [["a", "A"], ["b", "B"], ["c", "C"]] : [["c", "C"], ["a", "A"], ["b", "B"]];
      const options = order.map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
      return done(`<!doctype html><meta charset="utf-8"><title>Select</title>
<main><h1>Opzioni riordinate</h1><p>${TEXT}</p>
<form><select id="pick" name="pick" multiple>${options}</select></form></main>`);
    }
    if (url === "/ghost") {
      visits.ghost += 1;
      const field = visits.ghost === 1 ? '<input id="ghost" value="">' : "";
      return done(`<!doctype html><meta charset="utf-8"><title>Campo sparito</title>
<main><h1>Campo che sparisce</h1><p>${TEXT}</p>${field}</main>`);
    }
    res.writeHead(404);
    res.end("no");
  });
  return new Promise((resolve) => {
    server.listen(0, "0.0.0.0", () => resolve(server));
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

    server = await startServer();
    const port = server.address().port;
    const base = "http://127.0.0.1:" + port;
    profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "ramsaver-policy-fields-"));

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

    const radios = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/radios")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => { document.querySelectorAll('input[name="tono"]')[2].checked = true; },
      });
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const restored = await chrome.runtime.sendMessage({ cmd: "restore", tabId: one.id });
      await pause(700);
      if (!restored || !restored.id) return { ok: false, reason: "ripristino" };
      const got = await chrome.scripting.executeScript({
        target: { tabId: restored.id },
        func: () => Array.from(document.querySelectorAll('input[name="tono"]')).map((el) => Boolean(el.checked)),
      });
      return { ok: true, checked: (got && got[0] && got[0].result) || [] };
    })()`);
    check(
      "radio senza id: terza opzione ripristinata",
      radios && Array.isArray(radios.checked) && radios.checked[0] === false && radios.checked[1] === false && radios.checked[2] === true,
      JSON.stringify(radios || {})
    );

    const checks = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/checks")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => { document.querySelectorAll('input[name="via"]')[1].checked = true; },
      });
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const restored = await chrome.runtime.sendMessage({ cmd: "restore", tabId: one.id });
      await pause(700);
      if (!restored || !restored.id) return { ok: false, reason: "ripristino" };
      const got = await chrome.scripting.executeScript({
        target: { tabId: restored.id },
        func: () => Array.from(document.querySelectorAll('input[name="via"]')).map((el) => Boolean(el.checked)),
      });
      return { ok: true, checked: (got && got[0] && got[0].result) || [] };
    })()`);
    check(
      "caselle con lo stesso nome: solo la seconda ripristinata",
      checks && Array.isArray(checks.checked) && checks.checked[0] === false && checks.checked[1] === true && checks.checked[2] === false,
      JSON.stringify(checks || {})
    );

    const righe = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/righe")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => { document.querySelectorAll('input[name="riga[]"]')[1].value = "seconda"; },
      });
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const restored = await chrome.runtime.sendMessage({ cmd: "restore", tabId: one.id });
      await pause(700);
      if (!restored || !restored.id) return { ok: false, reason: "ripristino" };
      const got = await chrome.scripting.executeScript({
        target: { tabId: restored.id },
        func: () => Array.from(document.querySelectorAll('input[name="riga[]"]')).map((el) => String(el.value || "")),
      });
      return { ok: true, values: (got && got[0] && got[0].result) || [] };
    })()`);
    check(
      "tre riga[]: solo la seconda ripristinata",
      righe && Array.isArray(righe.values) && righe.values[0] === "" && righe.values[1] === "seconda" && righe.values[2] === "",
      JSON.stringify(righe || {})
    );

    const counted = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/count")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => { document.querySelectorAll('input[name="riga[]"]')[1].value = "seconda"; },
      });
      const before = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => document.querySelectorAll('input[name="riga[]"]').length,
      });
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return { ...one, before: before && before[0] && before[0].result };
      const restored = await chrome.runtime.sendMessage({ cmd: "restore", tabId: one.id });
      await pause(800);
      if (!restored || !restored.id) return { ok: false, reason: "ripristino" };
      const got = await chrome.scripting.executeScript({
        target: { tabId: restored.id },
        func: () => Array.from(document.querySelectorAll('input[name="riga[]"]')).map((el) => String(el.value || "")),
      });
      return { ok: true, before: before && before[0] && before[0].result, values: (got && got[0] && got[0].result) || [] };
    })()`);
    check(
      "nomi ripetuti con conteggio diverso: niente ripristinato",
      counted && counted.before === 3 && Array.isArray(counted.values) && counted.values.length === 4 && counted.values.every((v) => v === ""),
      JSON.stringify(counted || {})
    );

    const reorder = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/reorder")}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const sel = document.getElementById("pick");
          for (const o of sel.options) o.selected = o.value === "b";
        },
      });
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const restored = await chrome.runtime.sendMessage({ cmd: "restore", tabId: one.id });
      await pause(800);
      if (!restored || !restored.id) return { ok: false, reason: "ripristino" };
      const got = await chrome.scripting.executeScript({
        target: { tabId: restored.id },
        func: () => {
          const sel = document.getElementById("pick");
          return {
            selected: sel ? Array.from(sel.selectedOptions).map((o) => o.value) : [],
            order: sel ? Array.from(sel.options).map((o) => o.value) : [],
          };
        },
      });
      return { ok: true, ...(got && got[0] && got[0].result) };
    })()`);
    check(
      "select con opzioni riordinate: valore b ripristinato",
      reorder && Array.isArray(reorder.selected) && reorder.selected.join(",") === "b" && Array.isArray(reorder.order) && reorder.order.join(",") === "c,a,b",
      JSON.stringify(reorder || {})
    );

    await pop("chrome.storage.local.set({ auto: true, minutes: 5, wakeOnVisit: true })");
    const ghost = await pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const keeper = await chrome.tabs.create({ url: ${JSON.stringify(base + "/article?keep=ghost")}, active: true });
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/ghost")}, active: false });
      for (const id of [keeper.id, tab.id]) {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id);
          if (t.status === "complete") break;
          await pause(100);
        }
      }
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => { document.getElementById("ghost").value = "sparito"; },
      });
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const startedWake = Date.now();
      await chrome.tabs.update(one.id, { active: true });
      let woke = false;
      let lightGone = false;
      let wokeMs = 0;
      for (let n = 0; n < 80; n++) {
        const now = await chrome.tabs.query({});
        const orig = now.find((t) => (t.url || "").includes("/ghost") && !(t.url || "").includes("light.html"));
        const light = now.find((t) => t.id === one.id);
        if (orig && orig.active) {
          if (!woke) wokeMs = Date.now() - startedWake;
          woke = true;
          lightGone = !light;
          // La copia si chiude subito dopo l'apertura della scheda vera: conta che sparisca entro i 3 s.
          if (lightGone) break;
        }
        await pause(50);
      }
      return { ok: true, woke, lightGone, wokeMs, ms: Date.now() - startedWake };
    })()`);
    check("riattivazione sotto 3 s con campo che non compare", ghost && ghost.woke && ghost.lightGone && ghost.ms < 3000, JSON.stringify(ghost || {}));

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
