// Accesso scaduto: la pagina leggera riapre il sito. Chrome headless, profilo temporaneo.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const LOGIN_FORM = `<main><h1>Accedi</h1><p>Inserisci le credenziali.</p><form><input name="u"><input type="password" name="p"></form></main>`;

function startServer() {
  let mode = "ok";
  let flaky = 0;
  const expired = new Map();
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const html = (title, body, status = 200) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`);
    };
    if (url === "/login") {
      return html("Accedi", LOGIN_FORM);
    }
    if (url === "/email") {
      return html("Apple ID", `<main><h1>Accedi</h1><p>Email o numero di telefono</p><form><input type="email" name="email"></form></main>`);
    }
    if (url === "/captcha") {
      return html("Just a moment...", `<main><h1>Just a moment</h1><form id="challenge-form"><p>Verify you are human</p></form></main>`);
    }
    if (expired.get(req.url) === 302) {
      res.writeHead(302, { location: "/login", "cache-control": "no-store" });
      res.end();
      return;
    }
    if (expired.get(req.url) === 401) {
      return html("Accedi", LOGIN_FORM, 401);
    }
    if (url === "/flaky") {
      flaky += 1;
      if (flaky === 1) {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("err");
        return;
      }
      return html("Flaky", `<main><h1>Flaky</h1><p>${TEXT}</p><p>flaky-ok</p></main>`);
    }
    if (url === "/slow") {
      res.writeHead(429, { "content-type": "text/plain" });
      res.end("slow");
      return;
    }
    if (url === "/forbid") {
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("no");
      return;
    }
    if (url === "/app") {
      if (mode === "login") {
        return html("Accedi app", `<div id="root"></div><script>
const m = document.createElement("main");
const h = document.createElement("h1"); h.textContent = "Accedi";
const p = document.createElement("p"); p.textContent = "Password";
const i = document.createElement("input"); i.type = "password";
m.append(h, p, i); document.getElementById("root").append(m);
</script>`);
      }
      return html("App login", `<div id="root"></div><script>
const m = document.createElement("main");
const p = document.createElement("p"); p.textContent = ${JSON.stringify(TEXT)} + " app-dopo-accesso";
m.append(p); document.getElementById("root").append(m);
</script>`);
    }
    if (url === "/home") {
      return html("Casa", `<main><h1>Casa</h1><p>${TEXT}</p><p>casa-ok</p></main>`);
    }
    res.writeHead(404);
    res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    server,
    setMode: (v) => { mode = v; },
    expire: (path, status) => { expired.set(path, status); },
    restore: (path) => { expired.delete(path); },
  })));
}

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  let srv = null;
  const check = (name, cond, detail) => {
    const ok = Boolean(cond);
    if (!ok) failed += 1;
    console.log((ok ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    if (env) env.cleanup();
    if (srv) try { srv.server.close(); } catch {}
    process.exit(1);
  }, OVERALL_MS);
  try {
    srv = await startServer();
    const base = "http://127.0.0.1:" + srv.server.address().port;
    env = await startChrome("ramsaver-login-");
    check("estensione caricata", Boolean(env.extId), env.extId);
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1, minutes: 1 })");
    await env.swEval("setLoginConfirmMs(250)");
    await env.swEval("setAppTiming({ stableMs: 200, maxMs: 4000, gapMs: 0, loginBounceMs: 100 })");

    const lighten = async (pathName, extra) => env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base)} + ${JSON.stringify(pathName)}, active: false, ...( ${JSON.stringify(extra || {})} ) });
      for (let i = 0; i < 40; i++) {
        const t = await chrome.tabs.get(tab.id);
        if (t.status === "complete") break;
        await pause(100);
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const light = await chrome.tabs.get(one.id);
      return { ok: true, id: light.id, url: light.url, index: light.index, pinned: light.pinned };
    })()`);

    const waitOriginal = async (needle, lightId, previousId) => {
      for (let n = 0; n < 40; n++) {
        const tabs = await env.pop("chrome.tabs.query({}).then((ts) => ts.map((t) => ({ id: t.id, url: t.url, active: t.active, pinned: t.pinned, index: t.index })))");
        const orig = (tabs || []).find((t) => {
          const u = t.url || "";
          if (t.id === previousId || u.includes("light.html") || u.includes("popup.html") || u === "about:blank") return false;
          return u.includes(needle) || (needle === "/captcha" && u.includes("/home?cap=1"));
        });
        const still = (tabs || []).some((t) => t.id === lightId);
        if (orig && !still) return { orig, tabs };
        await sleep(150);
      }
      const tabs = await env.pop("chrome.tabs.query({}).then((ts) => ts.map((t) => ({ id: t.id, url: t.url, active: t.active })))");
      return { orig: null, tabs };
    };

    const expire = async (light, fetchPath) => {
      const page = light && light.url ? await env.attachPage((u) => u === light.url) : null;
      if (!page) return null;
      if (fetchPath) await env.evalIn(page.sessionId, `setRefreshUrl(${JSON.stringify(base + fetchPath)})`);
      await env.evalIn(page.sessionId, "forceRefresh()");
      await sleep(400);
      await env.evalIn(page.sessionId, "forceRefresh()").catch(() => {});
      return page;
    };

    const keeper = await env.pop(`chrome.tabs.create({ url: ${JSON.stringify(base + "/home")}, active: true }).then((t) => t.id)`);

    const redirPath = "/home?redir=1";
    const redir = await lighten(redirPath);
    check("copia per redirect", redir && redir.ok, JSON.stringify(redir || {}));
    srv.expire(redirPath, 302);
    await expire(redir);
    const afterRedir = await waitOriginal("/login", redir.id);
    check("302 login riapre il sito", Boolean(afterRedir.orig), JSON.stringify(afterRedir.tabs));

    const unauthPath = "/home?unauth=1";
    const unauth = await lighten(unauthPath);
    srv.expire(unauthPath, 401);
    await expire(unauth);
    const after401 = await waitOriginal(unauthPath, unauth.id);
    check("401 riapre il sito", Boolean(after401.orig), JSON.stringify(after401.tabs));

    srv.setMode("ok");
    const app = await lighten("/app");
    srv.setMode("login");
    const appPage = app && app.url ? await env.attachPage((u) => u === app.url) : null;
    if (appPage) {
      await env.evalIn(appPage.sessionId, "forceAppRefresh()").catch(() => {});
      await sleep(500);
      await env.evalIn(appPage.sessionId, "forceAppRefresh()").catch(() => {});
    }
    const afterApp = await waitOriginal("/app", app.id);
    check("login in pagina app riapre il sito", Boolean(afterApp.orig), JSON.stringify(afterApp.tabs));

    const flaky = await lighten("/home?flaky=1");
    await expire(flaky, "/flaky");
    await sleep(600);
    const flakyTab = flaky && flaky.id ? await env.pop("chrome.tabs.get(" + flaky.id + ").catch(() => null)") : null;
    check("errore una tantum non riapre", Boolean(flakyTab && (flakyTab.url || "").includes("light.html")), JSON.stringify(flakyTab));

    const forbid = await lighten("/home?forbid=1");
    await expire(forbid, "/forbid");
    await sleep(500);
    const forbidTab = forbid && forbid.id ? await env.pop("chrome.tabs.get(" + forbid.id + ").catch(() => null)") : null;
    check("403 non riapre", Boolean(forbidTab && (forbidTab.url || "").includes("light.html")), JSON.stringify(forbidTab));

    const slow = await lighten("/home?slow=1");
    await expire(slow, "/slow");
    await sleep(500);
    const slowTab = slow && slow.id ? await env.pop("chrome.tabs.get(" + slow.id + ").catch(() => null)") : null;
    check("429 non riapre", Boolean(slowTab && (slowTab.url || "").includes("light.html")), JSON.stringify(slowTab));

    const focusPath = "/home?focus=1";
    const focusLight = await lighten(focusPath);
    await env.pop("chrome.tabs.update(" + keeper + ", { active: true })");
    srv.expire(focusPath, 302);
    await expire(focusLight);
    const afterFocus = await waitOriginal("/login", focusLight.id, afterRedir.orig?.id);
    const activeNow = await env.pop("chrome.tabs.query({ active: true, lastFocusedWindow: true }).then((ts) => ts[0] && ts[0].id)");
    check("riapertura senza rubare il fuoco", Boolean(afterFocus.orig) && activeNow === keeper, JSON.stringify({ activeNow, keeper }));

    const cap = await lighten("/home?cap=1");
    await expire(cap, "/captcha");
    const afterCap = await waitOriginal("/captcha", cap.id);
    check("captcha riapre il sito", Boolean(afterCap.orig) || Boolean((afterCap.tabs || []).find((t) => (t.url || "").includes("/home?cap=1") && !(t.url || "").includes("light.html"))), JSON.stringify(afterCap.tabs));

    const loginIdle = await env.pop(`(async () => {
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/login")}, active: false });
      return tab.id;
    })()`);
    await env.pop("chrome.storage.local.set({ auto: true, minutes: 1 })");
    await env.swEval("autoTick(Date.now() + 10 * 60 * 1000)");
    await sleep(800);
    const idleTab = await env.pop("chrome.tabs.get(" + loginIdle + ").catch(() => null)");
    check("login lasciato fermo resta originale", Boolean(idleTab && (idleTab.url || "").includes("/login") && !(idleTab.url || "").includes("light.html")), JSON.stringify(idleTab));

    await env.pop("location.reload()");
    await sleep(500);
    const popupLogin = await env.pop(`Array.from(document.querySelectorAll("#tabs .sub, #tabs .reason")).map((el) => el.textContent || "").join(" | ")`);
    check("popup da rifare l'accesso", /da rifare l'accesso/.test(popupLogin || ""), popupLogin);

    const signed = afterRedir.orig;
    if (signed) {
      srv.restore(redirPath);
      await env.pop("chrome.tabs.update(" + signed.id + ", { url: " + JSON.stringify(base + redirPath) + " })");
      await sleep(400);
      await env.swEval("autoTick(Date.now() + 10 * 60 * 1000)");
      let became = false;
      for (let n = 0; n < 30; n++) {
        const tabs = await env.pop("chrome.tabs.query({}).then((ts) => ts.map((t) => t.url || ''))");
        if ((tabs || []).some((u) => u.includes("light.html") && u.includes(encodeURIComponent(base + redirPath)))) {
          became = true;
          break;
        }
        await sleep(150);
      }
      check("dopo l'accesso torna leggera", became, String(became));
    } else {
      check("dopo l'accesso torna leggera", false, "originale assente");
    }

    const hold = await env.swEval(`(async () => {
      const make = async (p) => { const t = await chrome.tabs.create({ url: ${JSON.stringify(base)} + p, active: false }); for (let i = 0; i < 40 && (await chrome.tabs.get(t.id)).status !== "complete"; i++) await sleep(100); return chrome.tabs.get(t.id); };
      const ok = await make("/home?falso=1"), out = {};
      await markLoginHold(ok.id, ok.url);
      out.subito = await stillNeedsLogin(ok.id);
      const age = async (id) => { const m = await readMap(LOGIN_HOLD_KEY); m[String(id)].at -= 11 * 60000; await chrome.storage.session.set({ [LOGIN_HOLD_KEY]: m }); };
      await age(ok.id); await markLoginHold(ok.id, ok.url);
      out.dopo = await stillNeedsLogin(ok.id); out.tolto = !(await isLoginHold(ok.id));
      await age(${loginIdle}); out.vero = await stillNeedsLogin(${loginIdle});
      return out;
    })()`);
    check("un falso accesso scaduto si toglie da solo, uno vero resta", hold.subito && !hold.dopo && hold.tolto && hold.vero, JSON.stringify(hold));

    check("tempo sotto un minuto", Date.now() - started < 60000, String(Date.now() - started) + " ms");
    try { await env.cdp("Browser.close"); } catch {}
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + (err && err.message ? err.message : String(err)));
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    if (srv) try { srv.server.close(); } catch {}
  }
  if (failed) {
    console.log("FAILED " + failed);
    process.exitCode = 1;
  } else console.log("ALL PASS");
})();
