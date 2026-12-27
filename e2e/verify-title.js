// Arrivano una, due, tre novità, e ogni volta la copia riparte: nel titolo un numero solo, sempre aggiornato.
const http = require("http"); const { startChrome, sleep } = require("./harness");
let failed = 0, n = 0;
const T = "Testo abbastanza lungo per la prova di oggi. ".repeat(12), NAMES = ["Anna scrive del preventivo", "Bruno manda la fattura", "Carla conferma la riunione"];
const check = (t, ok, d) => { console.log((ok ? "PASS " : "FAIL ") + t + (d ? " — " + d : "")); if (!ok) failed += 1; };
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end(`<title>Posta</title><main><h1>Posta</h1><p>${T}</p>${NAMES.slice(0, n).map((x) => `<p>${x}</p>`).join("")}</main>`); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const env = await startChrome("title-");
  try {
    await env.pop("chrome.storage.local.set({auto:false,refreshMinutes:1})");
    const light = await env.pop(`(async()=>{const t=await chrome.tabs.create({url:"http://127.0.0.1:${srv.address().port}/posta",active:false});await new Promise(r=>setTimeout(r,1500));const x=(await chrome.runtime.sendMessage({cmd:"lighten",tabIds:[t.id]})).results[0];return {id:x.id,url:(await chrome.tabs.get(x.id)).url}})()`);
    let page = await env.attachPage((u) => u === light.url);
    await env.evalIn(page.sessionId, "forceRefresh()");
    const live = [], after = [];
    for (n = 1; n <= 3; n++) {
      await env.evalIn(page.sessionId, "forceRefresh()");
      await env.evalIn(page.sessionId, "forceRefresh()"); // la seconda lettura conferma
      await sleep(300);
      live.push(await env.evalIn(page.sessionId, "document.title"));
    }
    check("una, due, tre novità: il numero si aggiorna", live.join("|") === "(1) Posta|(2) Posta|(3) Posta", live.join("|"));
    // la copia riparte tre volte come dopo un aggiornamento: resta solo ciò che è sul disco, già sporco dalle versioni vecchie
    const save = "chrome.storage.local.set({openLightTabs:await collectLightRecordsForReload()})";
    await env.swEval(`(async()=>{${save}})()`);
    const saved0 = await env.pop(`chrome.storage.local.get("openLightTabs").then(r=>r.openLightTabs.map(x=>x.title).join())`);
    check("sul disco il titolo è senza numero", saved0 === "Posta", saved0);
    await env.swEval(`(async()=>{const l=(await chrome.storage.local.get("openLightTabs")).openLightTabs;l[0].title="(2) (1) Posta";previousLightList=l;await chrome.storage.local.set({openLightTabs:l});const all=await chrome.storage.session.get(null);for(const k in all)if(k.startsWith("page:"))await chrome.storage.session.remove(k);await chrome.tabs.reload(${light.id})})()`);
    for (let i = 0; i < 12; i++) { await sleep(200); after.push(await env.evalIn(page.sessionId, "document.title").catch(() => "")); }
    n = 0;
    check("i titoli già sporchi si puliscono", after.length === 12 && after.every((t) => !/\(\d+\) *\(\d+\)/.test(t)) && /^(\(\d+\) )?Posta$/.test(after[11]), JSON.stringify([...new Set(after)]));
    const strip = await env.swEval(`["(3) (2) (1) Posta","(500)","Posta (3)","(12+) Chat"].map(t=>cartavelinaTitle(t)).join("|")`);
    check("pulisce i titoli già sporchi", strip === "Posta|(500)|Posta (3)|Chat", strip);
  } catch (e) { check("prova completata", false, e.message); }
  console.log(failed ? "FAILED " + failed : "ALL PASS"); env.cleanup(); process.exit(failed ? 1 : 0);
})();
