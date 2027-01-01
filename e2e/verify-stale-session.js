// Sessione breve: solo una visita può rinnovare il cookie.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(8);
const CONFIRM_MS = 500;

function startServer() {
  let marker = 0;
  let denied = 0;
  const server = http.createServer((req, res) => {
    const path = req.url.split("?")[0];
    const cookies = (req.headers.cookie || "").split(/;\s*/);
    const html = (title, body) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><main>${body}</main>`);
    };
    if (path === "/account") {
      if (cookies.includes("tok=1")) {
        return html("Conto", `<h1>Conto</h1><p>${TEXT}</p><p>lettura-${++marker}</p>`);
      }
      if (req.headers["sec-fetch-dest"] === "empty") {
        denied += 1;
        res.writeHead(401);
      } else {
        res.writeHead(307, { location: "/sign-in?back=/account" });
      }
      return res.end();
    }
    if (path === "/sign-in") {
      if (cookies.includes("client=1")) {
        return html("Accesso", `<p>Controllo della sessione…</p><script>
setTimeout(() => {
  document.cookie = "tok=1; Max-Age=1; Path=/";
  location.replace("/account");
}, 600);
</script>`);
      }
      return html("Accedi", '<h1>Accedi</h1><form><input type="password" name="p"></form>');
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, denied: () => denied }));
  });
}

(async () => {
  let failed = 0;
  let env;
  let srv;
  const check = (name, ok, detail) => {
    if (!ok) failed += 1;
    console.log((ok ? "PASS" : "FAIL") + " " + name + " — " + JSON.stringify(detail));
  };
  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    if (env) env.cleanup();
    if (srv) srv.server.close();
    process.exit(1);
  }, 59000);
  try {
    srv = await startServer();
    const base = "http://127.0.0.1:" + srv.server.address().port;
    const url = base + "/account";
    env = await startChrome("ramsaver-stale-session-");
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    await env.swEval(`setLoginConfirmMs(${CONFIRM_MS})`);
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 6000, gapMs: 0, loginBounceMs: 3500 })");

    const lighten = async () => {
      const expires = Date.now() / 1000 + 1.5;
      await env.cdp("Storage.setCookies", { cookies: [
        { name: "client", value: "1", url },
        { name: "tok", value: "1", url, expires },
      ] });
      const light = await env.pop(`(async () => {
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(url)}, active: false });
        for (let i = 0; i < 40 && (await chrome.tabs.get(tab.id)).status !== "complete"; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
        const one = res.results[0];
        if (!one.ok) throw new Error(JSON.stringify(one));
        const t = await chrome.tabs.get(one.id);
        return { id: t.id, url: t.url, key: "page:" + t.url.split("#")[1].slice(0, 32) };
      })()`);
      const page = await env.attachPage((u) => u === light.url);
      if (!page) throw new Error("Copia assente");
      await sleep(Math.max(0, expires * 1000 - Date.now()) + 100);
      return { ...light, ...page };
    };

    const state = (light) => env.pop(`(async () => {
      const key = ${JSON.stringify(light.key)};
      const entry = (await chrome.storage.session.get(key))[key];
      const worker = (await chrome.storage.local.get("workerTabLast")).workerTabLast;
      const tabs = await chrome.tabs.query({});
      const copy = tabs.some((t) => t.id === ${light.id} && t.url === ${JSON.stringify(light.url)});
      const original = tabs.find((t) => t.id !== worker && (t.url || "").startsWith(${JSON.stringify(base + "/")}));
      return { copy, original: original && original.url, mode: entry && entry.refreshMode };
    })()`);
    const marker = (light) => env.evalIn(light.sessionId,
      'Number(document.getElementById("content")?.textContent.match(/lettura-(\\d+)/)?.[1]) || 0'
    ).catch(() => 0);
    const refresh = async (light) => {
      if ((await state(light)).copy) {
        await env.evalIn(light.sessionId, "forceRefresh()").catch(() => {});
      }
    };
    const close = (light) => env.pop(`(async () => {
      const worker = (await chrome.storage.local.get("workerTabLast")).workerTabLast;
      for (const t of await chrome.tabs.query({})) {
        if (t.id !== worker && (t.id === ${light.id} || (t.url || "").startsWith(${JSON.stringify(base + "/")}))) {
          await chrome.tabs.remove(t.id);
        }
      }
    })()`);

    const valid = await lighten();
    const initial = await state(valid);
    const first = await marker(valid);
    const denied = srv.denied();
    check("copia iniziale in HTML", initial.mode === "html" && first > 0, { initial, first });
    await refresh(valid);
    const next = await marker(valid);
    await sleep(1100 + CONFIRM_MS);
    await refresh(valid);
    const last = await marker(valid);
    const updated = await state(valid);
    check("sessione valida dopo due aggiornamenti", srv.denied() > denied && updated.copy &&
      !updated.original && updated.mode === "app" && next > first && last > next,
    { ...updated, first, next, last, risposte401: srv.denied() - denied });
    await close(valid);

    const missing = await lighten();
    const before = await marker(missing);
    const deniedBeforeReload = srv.denied();
    await env.pop(`(async () => {
      await chrome.storage.session.remove(${JSON.stringify([missing.key, "map:" + missing.id])});
      await chrome.tabs.reload(${missing.id});
    })()`);
    let recovered = 0;
    for (let i = 0; i < 40 && recovered <= before; i++) {
      await sleep(150);
      recovered = await marker(missing);
      if (!(await state(missing)).copy) break;
    }
    const afterReload = await state(missing);
    check("copia mancante recuperata senza riaprire", srv.denied() > deniedBeforeReload &&
      afterReload.copy && !afterReload.original && afterReload.mode === "app" && recovered > before,
    { ...afterReload, before, recovered, risposte401: srv.denied() - deniedBeforeReload });
    await close(missing);

    const expired = await lighten();
    await env.cdp("Storage.setCookies", { cookies: [
      { name: "client", value: "", url, expires: 1 },
    ] });
    await refresh(expired);
    await sleep(CONFIRM_MS + 150);
    await refresh(expired);
    let reopened = await state(expired);
    for (let i = 0; i < 40 && (reopened.copy || !reopened.original); i++) {
      await sleep(150);
      reopened = await state(expired);
    }
    check("sessione scaduta riapre il sito", !reopened.copy && Boolean(reopened.original), reopened);
    try { await env.cdp("Browser.close"); } catch {}
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + err.message);
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    if (srv) srv.server.close();
  }
  if (failed) {
    console.log("FAILED " + failed);
    process.exitCode = 1;
  } else console.log("ALL PASS");
})();
