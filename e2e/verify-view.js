// Visita, pulsante, Invio, link, wakeOnVisit. Chrome headless, profilo temporaneo.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

function startServer() {
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (url === "/article") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>Articolo vista</title>
<main><h1>Titolo vista</h1><p>${TEXT}</p>
<p><a href="/other">collegamento interno di prova</a></p></main>`);
      return;
    }
    if (url === "/other") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Altra</title><p>${TEXT}</p>`);
      return;
    }
    res.writeHead(404);
    res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  let server = null;
  const check = (name, cond, detail) => {
    const ok = Boolean(cond);
    if (!ok) failed += 1;
    console.log((ok ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    if (env) env.cleanup();
    if (server) try { server.close(); } catch {}
    process.exit(1);
  }, OVERALL_MS);
  try {
    server = await startServer();
    const base = "http://127.0.0.1:" + server.address().port;
    env = await startChrome("ramsaver-view-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, wakeOnVisit: false, refreshMinutes: 1 })");
    const lighten = async (pathName) => env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + ${JSON.stringify(pathName)}, active: false });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const light = await chrome.tabs.get(one.id);
      return { ok: true, id: light.id, url: light.url };
    })()`);

    const one = await lighten("/article?v=1");
    check("copia pronta", one && one.ok, JSON.stringify(one || {}));
    const visit = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      await chrome.tabs.update(${one.id}, { active: true });
      await pause(900);
      const t = await chrome.tabs.get(${one.id}).catch(() => null);
      const tabs = await chrome.tabs.query({});
      const orig = tabs.find((x) => (x.url || "").includes("/article?v=1") && !(x.url || "").includes("light.html"));
      return { stillLight: Boolean(t && (t.url || "").includes("light.html")), orig: Boolean(orig) };
    })()`);
    check("visita non riattiva il sito", visit.stillLight && !visit.orig, JSON.stringify(visit));

    const page = one && one.url ? await env.attachPage((u) => u === one.url) : null;
    if (page) {
      const links = await env.evalIn(page.sessionId, `Array.from(document.querySelectorAll("#content a")).map((a) => ({ href: a.href, target: a.target }))`);
      check("link con clic normale in nuova scheda", (links || []).some((a) => a.target === "_blank" && /other/.test(a.href || "")), JSON.stringify(links));
      await env.pop("chrome.tabs.update(" + one.id + ", { active: true })");
      await sleep(150);
      await env.evalIn(page.sessionId, "document.activeElement && document.activeElement.blur && document.activeElement.blur()");
      await env.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, page.sessionId);
      await env.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, page.sessionId);
      await sleep(800);
      const afterEnter = await env.pop(`chrome.tabs.query({}).then((tabs) => ({
        orig: tabs.some((t) => (t.url || "").includes("/article?v=1") && !(t.url || "").includes("light.html")),
        light: tabs.some((t) => t.id === ${one.id})
      }))`);
      check("Invio apre il sito vero", afterEnter.orig && !afterEnter.light, JSON.stringify(afterEnter));
    } else {
      check("link con clic normale in nuova scheda", false, "copia assente");
      check("Invio apre il sito vero", false, "copia assente");
    }

    const two = await lighten("/article?v=2");
    const page2 = two && two.url ? await env.attachPage((u) => u === two.url) : null;
    if (page2) {
      await env.evalIn(page2.sessionId, "document.getElementById('restore') && document.getElementById('restore').click()");
      await sleep(700);
      const afterBtn = await env.pop(`chrome.tabs.query({}).then((tabs) => tabs.some((t) => (t.url || "").includes("/article?v=2") && !(t.url || "").includes("light.html")))`);
      check("pulsante Torna a sito originale", afterBtn === true, String(afterBtn));
    } else {
      check("pulsante Torna a sito originale", false, "copia assente");
    }

    await env.pop("chrome.storage.local.set({ wakeOnVisit: true, auto: true })");
    const three = await lighten("/article?v=3");
    const woke = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      await chrome.tabs.update(${three.id}, { active: true });
      for (let n = 0; n < 40; n++) {
        const tabs = await chrome.tabs.query({});
        if (tabs.some((t) => (t.url || "").includes("/article?v=3") && !(t.url || "").includes("light.html"))) return true;
        await pause(100);
      }
      return false;
    })()`);
    check("wakeOnVisit riattiva", woke === true, String(woke));

    check("tempo sotto un minuto", Date.now() - started < 60000, String(Date.now() - started) + " ms");
    try { await env.cdp("Browser.close"); } catch {}
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + (err && err.message ? err.message : String(err)));
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    if (server) try { server.close(); } catch {}
  }
  if (failed) {
    console.log("FAILED " + failed);
    process.exitCode = 1;
  } else console.log("ALL PASS");
})();
