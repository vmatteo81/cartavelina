// Le schede nuove aspettano dal primo sito. I ripristini seguono il cambio scheda.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);
const MINUTE = 60 * 1000;

async function until(read) {
  for (let i = 0; i < 80; i++) {
    const value = await read();
    if (value) return value;
    await sleep(100);
  }
  return null;
}

(async () => {
  let failed = 0;
  let env;
  const check = (name, ok) => {
    if (!ok) failed++;
    console.log((ok ? "PASS " : "FAIL ") + name);
  };
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Pagina</title><main><p>${TEXT}</p></main>`);
  });
  const killer = setTimeout(() => {
    check("tempo disponibile", false);
    if (env) env.cleanup();
    process.exit(1);
  }, 45000);
  try {
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    env = await startChrome("ramsaver-new-tab-");
    await env.pop("chrome.storage.local.set({ auto: true, minutes: 1, refreshMinutes: 0, wakeOnVisit: false })");

    const open = (spec) => env.pop(`chrome.tabs.create(${JSON.stringify(spec)}).then((t) => t.id)`);
    const get = (id) => env.pop(`chrome.tabs.get(${id}).catch(() => null)`);
    const ready = (id, url) => until(async () => {
      const t = await get(id);
      return t && t.url === url && t.status === "complete";
    });
    const activate = (id) => env.pop(`chrome.tabs.update(${id}, { active: true })`);
    const tick = (minutes) => env.swEval(`autoTick(Date.now() + ${minutes * MINUTE})`);
    const lightOf = (url) => env.pop(`chrome.tabs.query({}).then((ts) => ts.find((t) =>
      (t.url || "").includes("/light.html#") && t.url.endsWith("&u=" + encodeURIComponent(${JSON.stringify(url)}))) || null)`);
    const stamp = (id) => env.swEval(`(async () => {
      await newTabChain;
      const key = newTabKey(${id});
      return (await chrome.storage.session.get(key))[key];
    })()`);

    const keeper = await open({ url: "about:blank", active: true });
    const first = base + "/prima";
    const fresh = await open({ url: first, active: true });
    check("sito nuovo caricato", await ready(fresh, first));
    await activate(keeper);
    await sleep(3800);
    check("dopo il cambio scheda resta il sito vero", (await get(fresh))?.url === first && !(await lightOf(first)));
    await tick(2);
    check("dopo due minuti resta il sito vero", (await get(fresh))?.url === first && !(await lightOf(first)));
    await tick(6);
    const light = await lightOf(first);
    check("dopo sei minuti il giro alleggerisce", light && !(await get(fresh)));
    check("alla chiusura sparisce il record", await stamp(fresh) === undefined);

    const empty = await env.swEval(`(async () => {
      const now = Date.now;
      Date.now = () => now() - ${60 * MINUTE};
      try {
        const tab = await chrome.tabs.create({ active: true });
        const key = newTabKey(tab.id);
        for (let i = 0; i < 40; i++) {
          if ((await chrome.storage.session.get(key))[key] !== undefined) break;
          await sleep(50);
        }
        return tab.id;
      } finally {
        Date.now = now;
      }
    })()`);
    const typed = base + "/digitato";
    check("la scheda vuota non ha ancora un orario", await stamp(empty) === 0);
    await env.pop(`chrome.tabs.update(${empty}, { url: ${JSON.stringify(typed)} })`);
    check("primo sito nella scheda rimasta vuota", await ready(empty, typed));
    await activate(keeper);
    await tick(2);
    check("i due minuti partono dal primo sito", (await get(empty))?.url === typed && !(await lightOf(typed)));
    const firstStamp = await stamp(empty);
    const next = base + "/altra-pagina";
    await env.pop(`chrome.tabs.update(${empty}, { url: ${JSON.stringify(next)} })`);
    check("una navigazione successiva mantiene l'orario", await ready(empty, next) && firstStamp > 0 && await stamp(empty) === firstStamp);
    await tick(6);
    check("il giro alleggerisce anche la scheda partita vuota", await lightOf(next));

    if (light) {
      await activate(light.id);
      const restored = await env.pop(`chrome.runtime.sendMessage({ cmd: "restore", tabId: ${light.id} })`);
      check("il sito riaperto dalla copia è il sito vero", restored?.ok && await ready(restored.id, first));
      await activate(keeper);
      await sleep(4500);
      check("il sito riaperto resta originale al cambio scheda", (await get(restored.id))?.url === first && !(await lightOf(first)));
    } else {
      check("il sito riaperto resta originale al cambio scheda", false);
    }

    const manual = base + "/manuale";
    const id = await open({ url: manual, active: false });
    await ready(id, manual);
    const result = await env.pop(`chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [${id}] })`);
    check("una scheda nuova si alleggerisce subito a mano", result?.results?.[0]?.ok && await lightOf(manual));
  } catch (err) {
    check("esecuzione — " + err.message, false);
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    server.close();
  }
  console.log(failed ? "FAILED " + failed : "ALL PASS");
  if (failed) process.exitCode = 1;
})();
