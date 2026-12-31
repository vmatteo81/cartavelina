// Dopo "Torna a sito originale" il sito resta 5 minuti, che si allungano finché lo usi.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const MIN = 60 * 1000;

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  const check = (name, cond, detail) => {
    if (!cond) failed += 1;
    console.log((cond ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1) || "pagina";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="utf-8"><title>${name}</title><main><h1>${name}</h1><p>${TEXT}</p></main>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const base = "http://127.0.0.1:" + port;
  const killer = setTimeout(() => { console.log("FAIL timeout complessivo"); if (env) env.cleanup(); process.exit(1); }, 58000);
  try {
    env = await startChrome("ramsaver-hold-");
    await env.swEval("newTabGraceMs = 0");
    await env.pop("chrome.storage.local.set({ auto: true, minutes: 1, refreshMinutes: 0, excludedSites: ['localhost'] })");
    const tick = (ms) => env.swEval(`autoTick(Date.now() + ${ms})`);
    const lightOf = (path) => env.pop(`chrome.tabs.query({}).then((ts) => ts.find((t) =>
      (t.url || "").includes("/light.html#") && decodeURIComponent((t.url || "").split("&u=")[1] || "").includes(${JSON.stringify(path)})) || null)`);
    const realOf = (path) => env.pop(`chrome.tabs.query({}).then((ts) => ts.find((t) =>
      (t.url || "").includes(${JSON.stringify(path)}) && !(t.url || "").includes("light.html")) || null)`);
    const waitLoaded = async (id) => {
      for (let i = 0; i < 50; i++) {
        const t = await env.pop(`chrome.tabs.get(${id}).catch(() => null)`);
        if (t && t.status === "complete") return t;
        await sleep(100);
      }
      return env.pop(`chrome.tabs.get(${id}).catch(() => null)`);
    };
    const open = async (path, active) => {
      const id = await env.pop(`chrome.tabs.create({ url: ${JSON.stringify(base)} + ${JSON.stringify(path)}, active: ${Boolean(active)} }).then((t) => t.id)`);
      await waitLoaded(id);
      return id;
    };

    // Il custode sta su un sito escluso: non diventa mai leggero e il suo id non cambia.
    const keeper = await env.pop(`chrome.tabs.create({ url: ${JSON.stringify(base.replace("127.0.0.1", "localhost") + "/custode")}, active: true }).then((t) => t.id)`);
    await waitLoaded(keeper);
    const tabId = await open("/tenuta", false);
    const lightRes = await env.pop(`chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [${tabId}] })`);
    const lightOne = (lightRes && lightRes.results && lightRes.results[0]) || {};
    check("copia pronta", Boolean(lightOne.ok && lightOne.id), JSON.stringify(lightOne));
    const restored = lightOne.id
      ? await env.pop(`chrome.runtime.sendMessage({ cmd: "restore", tabId: ${lightOne.id} })`)
      : null;
    check("restore riapre il sito", Boolean(restored && restored.ok && restored.id), JSON.stringify(restored || {}));
    if (restored && restored.id) await waitLoaded(restored.id);

    if (restored && restored.id) await env.pop(`chrome.tabs.update(${restored.id}, { active: true })`);
    await sleep(500);
    await env.pop(`chrome.tabs.update(${keeper}, { active: true })`);
    await sleep(4500);
    check(
      "dopo restore cambiare scheda non la rende leggera",
      Boolean(await realOf("/tenuta")) && !(await lightOf("/tenuta")),
      JSON.stringify({ real: await realOf("/tenuta"), light: await lightOf("/tenuta") })
    );

    await tick(4 * MIN);
    await sleep(400);
    check("a 4 minuti resta il sito originale", Boolean(await realOf("/tenuta")) && !(await lightOf("/tenuta")));

    await tick(5 * MIN + 5000);
    await sleep(800);
    check("a 5 minuti e 5 secondi senza interazioni torna leggera", Boolean(await lightOf("/tenuta")) && !(await realOf("/tenuta")));

    // Seconda scheda: l'interazione recente allunga i 5 minuti.
    const tab2 = await open("/uso", false);
    const light2 = await env.pop(`chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [${tab2}] })`);
    const one2 = (light2 && light2.results && light2.results[0]) || {};
    const back2 = one2.id ? await env.pop(`chrome.runtime.sendMessage({ cmd: "restore", tabId: ${one2.id} })`) : null;
    check("secondo restore", Boolean(back2 && back2.ok && back2.id), JSON.stringify(back2 || {}));
    if (back2 && back2.id) await waitLoaded(back2.id);
    await env.pop(`chrome.tabs.update(${keeper}, { active: true })`);
    await sleep(500);
    // Il finto orologio avanza di 5 minuti e 5 secondi: l'ultimo tocco risulta di 30 secondi fa.
    await env.swEval(`(() => { const real = frontIdleMs; frontIdleMs = async (tab) => (/\\/uso/.test(tab.url) ? 30000 - ${5 * MIN + 5000} : await real(tab)); return true; })()`);
    await tick(5 * MIN + 5000);
    await sleep(500);
    check("con interazione recente resta oltre i 5 minuti", Boolean(await realOf("/uso")) && !(await lightOf("/uso")));

    await env.swEval(`(() => { const real = frontIdleMs; frontIdleMs = async (tab) => (/\\/uso/.test(tab.url) ? 6 * 60000 : await real(tab)); return true; })()`);
    await tick(5 * MIN + 5000);
    await sleep(800);
    check("quando l'interazione è vecchia torna leggera", Boolean(await lightOf("/uso")) && !(await realOf("/uso")));
  } catch (err) {
    check("nessun errore", false, String((err && err.stack) || err));
  }
  clearTimeout(killer);
  if (env) env.cleanup();
  server.close();
  console.log(Date.now() - started + " ms");
  process.exit(failed ? 1 : 0);
})();
