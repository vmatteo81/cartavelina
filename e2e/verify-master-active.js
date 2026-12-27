// Interruttore: la scheda in primo piano che era leggera torna leggera; se ci stai lavorando resta com'è.
const http = require("http");
const { startChrome, sleep } = require("./harness");
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  const check = (name, cond, detail) => {
    if (!cond) failed += 1;
    console.log((cond ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="utf-8"><title>${name}</title><main><h1>${name}</h1><p>${TEXT}</p><textarea id="t"></textarea></main>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  const killer = setTimeout(() => { console.log("FAIL timeout complessivo"); if (env) env.cleanup(); process.exit(1); }, 58000);
  try {
    env = await startChrome("ramsaver-master-active-");
    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1, minutes: 5 })");
    const tabs = () => env.pop(`chrome.tabs.query({}).then((l) => l.map((t) => ({ id: t.id, url: t.url || "", active: t.active, win: t.windowId, index: t.index })))`);
    const pathOf = (t) => { const m = /127\.0\.0\.1(?::|%3A)\d+(?:\/|%2F)([\w-]+)/.exec(t.url); return m ? m[1] : ""; };
    const at = async (win) => (await tabs()).filter((t) => t.win === win).sort((a, b) => a.index - b.index).map((t) => ({ ...t, path: pathOf(t), light: t.url.includes("light.html") }));
    const cycle = (cmd) => env.pop(`chrome.runtime.sendMessage({ cmd: ${JSON.stringify(cmd)} })`);

    // Una finestra per caso: in ognuna la prima scheda è in primo piano.
    const wins = {};
    for (const name of ["ferma", "scritta", "altrove", "vera"]) {
      wins[name] = await env.pop(`(async () => {
        const w = await chrome.windows.create({ url: [${JSON.stringify(base)} + "/${name}", ${JSON.stringify(base)} + "/${name}-dietro"], focused: false });
        for (let i = 0; i < 50; i++) { const l = await chrome.tabs.query({ windowId: w.id }); if (l.every((t) => t.status === "complete")) break; await new Promise((r) => setTimeout(r, 100)); }
        const l = await chrome.tabs.query({ windowId: w.id });
        const ids = l.filter((t) => ${JSON.stringify(name)} !== "vera" || !t.active).map((t) => t.id);
        const r = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: ids });
        return { id: w.id, ok: r.results.every((x) => x.ok) };
      })()`);
    }
    check("preparate leggere", Object.values(wins).every((w) => w.ok), JSON.stringify(wins));
    const before = await at(wins.ferma.id);
    check("in primo piano c'è una copia leggera", before[0].light && before[0].active, JSON.stringify(before));

    await cycle("master_off");
    const off = await at(wins.ferma.id);
    check("spenta: tornano vere e il primo piano resta", off.length === 2 && off.every((t) => !t.light) && off[0].active, JSON.stringify(off));

    const scritta = (await at(wins.scritta.id))[0];
    await env.pop(`chrome.scripting.executeScript({ target: { tabId: ${scritta.id} }, func: () => { const t = document.getElementById("t"); t.focus(); t.value = "sto scrivendo una risposta"; t.dispatchEvent(new Event("input", { bubbles: true })); } })`);
    const altrove = (await at(wins.altrove.id))[0];
    await env.pop(`chrome.tabs.update(${altrove.id}, { url: ${JSON.stringify(base + "/nuova-pagina")} })`);
    await sleep(800);

    const res = await cycle("master_on");
    const on = {};
    for (const k of Object.keys(wins)) on[k] = await at(wins[k].id);
    const show = (k) => JSON.stringify(on[k].map((t) => [t.path, t.light, t.active]));
    check("la scheda in primo piano torna leggera e resta davanti", on.ferma.length === 2 && on.ferma[0].light && on.ferma[0].active && on.ferma[0].path === "ferma", show("ferma"));
    check("dove hai cambiato pagina resta il sito", on.altrove.length === 2 && !on.altrove[0].light && on.altrove[0].active && on.altrove[0].path === "nuova-pagina", show("altrove"));
    check("quella che era vera resta vera", on.vera.length === 2 && !on.vera[0].light && on.vera[0].active, show("vera"));
    check("quelle dietro tornano tutte leggere", Object.keys(on).every((k) => on[k][1].light), JSON.stringify(res));
    const text = on.scritta[0].light ? "" : await env.pop(`chrome.scripting.executeScript({ target: { tabId: ${on.scritta[0].id} }, func: () => document.getElementById("t").value }).then((r) => r[0].result)`);
    check("dove stai scrivendo resta il sito, col testo", on.scritta.length === 2 && !on.scritta[0].light && text === "sto scrivendo una risposta", show("scritta") + " " + text);
    await sleep(1500);
    const later = await at(wins.ferma.id);
    check("la copia davanti non si riapre da sola", later[0].light && later[0].active, JSON.stringify(later[0]));
  } catch (err) {
    check("nessun errore", false, String((err && err.stack) || err));
  }
  clearTimeout(killer);
  if (env) env.cleanup();
  server.close();
  console.log(Date.now() - started + " ms");
  process.exit(failed ? 1 : 0);
})();
