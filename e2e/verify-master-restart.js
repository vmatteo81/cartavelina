// Spento, browser chiuso e riaperto (i numeri delle schede cambiano), riacceso: ogni scheda torna leggera una volta.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const PATHS = ["/uno", "/due", "/due", "/tre", "/quattro"];

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  const check = (name, cond, detail) => {
    if (!cond) failed += 1;
    console.log((cond ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="utf-8"><title>${req.url}</title><main><h1>Pagina ${req.url}</h1><p>${TEXT}</p></main>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    if (env) env.cleanup();
    process.exit(1);
  }, 55000);

  const OPEN = `const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const open = async (url, active) => {
      const tab = await chrome.tabs.create({ url, active: Boolean(active) });
      for (let i = 0; i < 50 && (await chrome.tabs.get(tab.id)).status !== "complete"; i++) await wait(100);
      return tab.id;
    };`;
  const count = () => env.pop(`(async () => {
    const tabs = await chrome.tabs.query({});
    const st = await chrome.storage.local.get(["masterOff", "masterBusy", "masterTabs", "masterLeftOpen"]);
    const of = (p) => {
      const url = ${JSON.stringify(base)} + p;
      return {
        real: tabs.filter((t) => t.url === url).length,
        light: tabs.filter((t) => (t.url || "").includes("light.html") && (t.url || "").endsWith("&u=" + encodeURIComponent(url))).length,
      };
    };
    return { st, uno: of("/uno"), due: of("/due"), tre: of("/tre"), quattro: of("/quattro"), mia: of("/mia") };
  })()`);
  const until = async (ok, ms) => {
    const end = Date.now() + ms;
    let c = await count();
    while (!ok(c) && Date.now() < end) {
      await sleep(200);
      c = await count();
    }
    return c;
  };

  try {
    env = await startChrome("ramsaver-master-restart-");
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    const made = await env.pop(`(async () => { ${OPEN}
      await open(${JSON.stringify(base + "/custode")}, true);
      const oldIds = [];
      for (const p of ${JSON.stringify(PATHS)}) {
        const id = await open(${JSON.stringify(base)} + p);
        const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [id] });
        oldIds.push(Boolean(res && res.results && res.results[0] && res.results[0].ok));
      }
      return oldIds;
    })()`);
    check("cinque copie leggere", made.length === 5 && made.every(Boolean), JSON.stringify(made));
    await env.pop(`chrome.runtime.sendMessage({ cmd: "master_off" })`);
    const off = await until((c) => c.st.masterOff && !c.st.masterBusy, 15000);
    check("spento: cinque schede vere", off.uno.real === 1 && off.due.real === 2 && off.tre.real === 1 && off.quattro.real === 1, JSON.stringify(off));
    const savedIds = (off.st.masterTabs || []).map((t) => t.tabId);

    const { profileDir, chromeProc, cdp } = env;
    const gone = new Promise((r) => chromeProc.on("exit", r));
    await cdp("Browser.close").catch(() => null);
    await Promise.race([gone, sleep(6000)]);
    env = await startChrome("", [], { profileDir });
    // "/tre" non viene riaperta: chiusa dall'utente. "/mia" è una scheda nuova dello stesso sito.
    const ids = await env.pop(`(async () => { ${OPEN}
      await chrome.storage.local.set({ auto: false });
      await open(${JSON.stringify(base + "/custode")}, true);
      const ids = [];
      for (const p of ["/uno", "/due", "/due", "/quattro", "/mia"]) ids.push(await open(${JSON.stringify(base)} + p));
      return ids;
    })()`);
    const before = await count();
    check("ancora spento dopo il riavvio", before.st.masterOff === true && before.st.masterTabs.length === 5, JSON.stringify(before.st));
    check("i numeri delle schede sono cambiati", ids.every((id) => !savedIds.includes(id)), JSON.stringify({ savedIds, ids }));

    const resp = await env.pop(`chrome.runtime.sendMessage({ cmd: "master_on" })`);
    const on = await until((c) => c.st.masterOff !== true && !c.st.masterBusy, 15000);
    check("tornano leggere una volta ciascuna", on.uno.light === 1 && on.due.light === 2 && on.quattro.light === 1 && on.uno.real + on.due.real + on.quattro.real === 0, JSON.stringify(on));
    check("la scheda chiusa non ricompare", on.tre.real + on.tre.light === 0, JSON.stringify(on.tre));
    check("la risposta arriva", resp && resp.ok === true, JSON.stringify(resp));
    check("tempo sotto un minuto", Date.now() - started < 55000, Date.now() - started + " ms");
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + (err && err.message ? err.message : String(err)));
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    server.close();
  }
  console.log(failed ? "FAILED " + failed : "ALL PASS");
  if (failed) process.exitCode = 1;
})();
