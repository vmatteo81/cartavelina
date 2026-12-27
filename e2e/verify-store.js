// Versione dello store: parte spenta, chiede il consenso, non tocca le altre estensioni, poi funziona.
const { execFileSync } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "store-"));
execFileSync("python3", [path.join(__dirname, "../store/build.py"), dir]);
process.env.EXT = path.join(dir, "cartavelina");
const { startChrome, sleep } = require("./harness");
(async () => {
  let bad = 0; const check = (n, ok, d) => { console.log((ok ? "PASS " : "FAIL ") + n + (ok ? "" : " " + JSON.stringify(d))); if (!ok) bad += 1; };
  const m = JSON.parse(fs.readFileSync(path.join(process.env.EXT, "manifest.json")));
  check("niente chiave, niente programma locale, estensioni solo a richiesta", !m.key && !m.permissions.includes("nativeMessaging") && !m.permissions.includes("management") && m.optional_permissions.join() === "management", m);
  const srv = http.createServer((q, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(`<title>${q.url}</title><h1>Pagina</h1><p>${"Testo inventato abbastanza lungo per la copia. ".repeat(12)}</p>`); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r)); const L = `http://127.0.0.1:${srv.address().port}`;
  const env = await startChrome("store-");
  try {
    const other = path.join(dir, "altra"); fs.mkdirSync(other); fs.writeFileSync(path.join(other, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Altra", version: "1" })); await env.cdp("Extensions.loadUnpacked", { path: other });
    const page = await env.attachPage((u) => u.endsWith("/welcome.html"));
    check("alla prima installazione si apre il benvenuto", Boolean(page));
    const get = () => env.pop('chrome.storage.local.get(["masterOff", "stopExt"])');
    check("prima del consenso è spenta", (await get()).masterOff === true, await get());
    await env.pop(`chrome.tabs.create({ url: "${L}/a", active: false }).then(() => chrome.tabs.create({ url: "${L}/b", active: true })).then(() => 1)`); await sleep(800);
    const lights = () => env.pop('chrome.tabs.query({}).then((t) => t.filter((x) => x.url.includes("light.html")).length)');
    await env.swEval("autoTick().catch(() => 0)"); await sleep(500);
    check("prima del consenso non alleggerisce niente", (await lights()) === 0, await lights());
    if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, Buffer.from((await env.cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true }, page.sessionId)).data, "base64"));
    await env.evalIn(page.sessionId, 'document.getElementById("go").click()'); await sleep(900);
    const s = await env.evalIn(page.sessionId, '({ done: !document.getElementById("done").hidden, go: document.getElementById("go").hidden })');
    check("il pulsante la accende e lo dice", s.done && s.go && (await get()).masterOff === false && (await get()).stopExt === false, [s, await get()]);
    const r = await env.pop(`chrome.tabs.query({ url: "${L}/a" }).then((t) => chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [t[0].id] })).then((r) => r.results[0].ok)`);
    check("poi alleggerisce", r === true && (await lights()) === 1, r);
    const box = await env.pop('paintOthers().then(() => ({ hidden: document.getElementById("ext-box").hidden, on: document.getElementById("stop-ext").checked, api: typeof chrome.management }))');
    check("altre estensioni: la scelta c'è, non accesa, senza permesso", !box.hidden && !box.on && (await env.pop("cartavelinaOthers.allowed()")) === false, box);
    const err = await env.swEval("chrome.alarms.getAll().then((a) => a.map((x) => x.name))");
    check("nessun tentativo verso il programma locale", !err.includes("reconnect"), err);
    await env.pop('chrome.runtime.sendMessage({ cmd: "master_off" }).then(() => 1)'); await sleep(600);
    check("spegnerla riapre il sito vero", (await lights()) === 0, await lights());
  } catch (e) { check("prova completata", false, e.message); }
  env.cleanup(); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); console.log(bad ? "FAILED " + bad : "ALL PASS"); process.exit(bad ? 1 : 0);
})();
