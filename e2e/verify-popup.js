// Pannello: risparmio in cima, elenco, siti sempre normali, impostazioni salvate, spento e riacceso.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(6);

(async () => {
  let failed = 0;
  let env = null;
  const started = Date.now();
  const check = (name, cond, detail) => {
    if (!cond) failed += 1;
    console.log((cond ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="utf-8"><title>Notizie ${req.url.slice(1)}</title><main><h1>Pagina</h1><p>${TEXT}</p></main>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const url = (host, p) => `http://${host}.localhost:${port}/${p}`;
  const killer = setTimeout(() => { console.log("FAIL timeout"); if (env) env.cleanup(); process.exit(1); }, 55000);
  try {
    env = await startChrome("ramsaver-popup-");
    await env.pop("chrome.storage.local.set({ auto: false, minutes: 5, refreshMinutes: 0 })");
    const text = (id) => env.pop(`document.getElementById(${JSON.stringify(id)}).textContent`);
    const fresh = async () => { await env.pop("load().then(() => 1)"); await sleep(150); };
    await fresh();
    check("niente schede: lo dice", (await text("saved")) === "Nessuna scheda leggera adesso", await text("saved"));
    await env.pop(`(async () => {
      for (const u of ${JSON.stringify([url("giornale", "oggi"), url("negozio", "offerte"), url("forum", "risposte")])}) await chrome.tabs.create({ url: u, active: false });
      await new Promise((r) => setTimeout(r, 1200));
    })()`);
    await fresh();
    for (const site of ["giornale", "negozio"]) {
      await env.pop(`[...document.querySelectorAll("#tabs li")].find((li) => li.textContent.includes("${site}")).querySelector(".row button").click()`);
      for (let i = 0; i < 60 && !(await env.pop(`!busy && [...document.querySelectorAll("#tabs li")].some((li) => li.textContent.includes("${site}") && li.textContent.includes("Apri il sito vero"))`)); i++) await sleep(100);
    }
    const mb = parseInt((await text("saved")).replace(/\D+/g, ""), 10);
    const real = await env.pop(`chrome.runtime.sendMessage({ cmd: "list" }).then((d) => d.tabs.reduce((n, t) => n + (t.savedKb || 0), 0) / 1024)`);
    check("in cima quanto si risparmia adesso", mb >= 40 && Math.abs(mb - real) <= 5 && /in meno, adesso/.test(await text("saved")), (await text("saved")) + " / " + real);
    check("quante leggere e quante normali", /^2 schede leggere, 1 normale\. È una stima\.$/.test(await text("saved-sub")), await text("saved-sub"));
    const rows = await env.pop(`[...document.querySelectorAll("#tabs li")].map((li) => li.querySelector(".weight").textContent)`);
    check("prima le leggere", rows.slice(0, 2).every((w) => /^−\d+ MB$/.test(w)) && /^~/.test(rows[2]), JSON.stringify(rows));

    if (process.env.SHOT) {
      await env.pop(`document.getElementById("settings").open = false`);
      const { targetInfos } = await env.cdp("Target.getTargets");
      const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: targetInfos.find((t) => t.url.includes("popup.html")).targetId, flatten: true });
      for (const [name, scheme, open] of [["chiaro", "light", false], ["scuro", "dark", true]]) {
        await env.cdp("Emulation.setDeviceMetricsOverride", { width: 404, height: open ? 860 : 600, deviceScaleFactor: 1.5, mobile: false }, sessionId);
        await env.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] }, sessionId);
        await env.pop(`document.getElementById("settings").open = ${open}`);
        await sleep(200);
        const shot = await env.cdp("Page.captureScreenshot", { format: "png" }, sessionId);
        require("fs").writeFileSync(process.env.SHOT + name + ".png", Buffer.from(shot.data, "base64"));
      }
    }

    await env.pop(`[...document.querySelectorAll("#tabs li")].find((li) => li.textContent.includes("forum")).querySelector(".site-ctl button").click()`);
    await sleep(300);
    check("un sito escluso compare tra quelli sempre normali", /^forum\.localhost/.test(await text("off-sites")), await text("off-sites"));
    await env.pop(`document.querySelector("#off-sites button").click()`);
    await sleep(300);
    check("e si può togliere da lì", (await text("off-sites")) === "" && (await env.pop(`document.getElementById("off-sites-title").hidden`)), "");

    const forum = await env.pop(`chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.includes("forum")).id)`);
    await env.swEval(`chrome.tabs.get(${forum}).then((t) => rememberRefusal(t.id, t.url, PROBE_WHY.form))`);
    await env.pop("chrome.storage.local.set({ auto: true, minutes: 240 })");
    await fresh();
    const why = await env.pop(`(document.querySelector("#tabs .why") || {}).textContent || ""`);
    check("dice perché una scheda resta normale", why === "C'è qualcosa in scrittura o un file scelto. Riprovo da sola.", why);
    const expired = await env.swEval(`(async () => { const t = await chrome.tabs.get(${forum}); const a = await isRefused(t.id, t.url); await chrome.storage.session.set({ ["refuse:" + t.id]: { url: t.url, at: Date.now() - 11 * 60000 } }); return [a, await isRefused(t.id, t.url)].join(); })()`);
    check("il rifiuto scade dopo dieci minuti", expired === "true,false", expired);
    await env.pop("chrome.storage.local.set({ auto: false })");
    await fresh();

    await env.pop(`(() => { const m = document.getElementById("minutes"); m.value = "7"; m.dispatchEvent(new Event("change")); })()`);
    await sleep(200);
    check("i minuti si salvano", (await env.pop(`chrome.storage.local.get("minutes").then((r) => r.minutes)`)) === 7, "");

    await env.pop(`document.getElementById("master").click()`);
    for (let i = 0; i < 80 && !(await env.pop("masterOff && !masterBusy")); i++) await sleep(150);
    check("spenta: siti veri e lo dice", (await env.pop(`!document.getElementById("master-off").hidden`)) && (await text("saved")) === "Nessuna scheda leggera adesso", await text("saved"));
    await env.pop(`document.getElementById("master").click()`);
    for (let i = 0; i < 80 && (await env.pop("masterOff || masterBusy")); i++) await sleep(150);
    check("riaccesa: tornano leggere", /2 schede leggere/.test(await text("saved-sub")), await text("saved-sub"));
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
