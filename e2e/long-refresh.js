// node e2e/long-refresh.js [minuti] [html|app|misto]: tempo reale, nessuno tocca il worker. I giri continuano anche quando Chrome lo addormenta?
const http = require("http"); const { startChrome, sleep } = require("./harness");
const T = "Testo abbastanza lungo per la prova di oggi. ".repeat(12), mins = +process.argv[2] || 4, mode = process.argv[3] || "misto";
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end(q.url.startsWith("/app") ? `<title>${q.url}</title><div id=r></div><script>setTimeout(()=>{r.innerHTML="<main><p>${T}</p><p>ora ${Date.now()}</p></main>"},50)</script>` : `<title>${q.url}</title><main><h1>x</h1><p>${T} ora ${Date.now()}</p></main>`); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r)); const b = "http://127.0.0.1:" + srv.address().port;
  const env = await startChrome("lunga-"); const pages = mode === "html" ? ["html1", "html2", "html3"] : mode === "app" ? ["app1", "app2", "app3"] : ["html1", "app1", "html2", "app2"];
  try {
    await env.pop("chrome.storage.local.set({auto:true,minutes:1,refreshMinutes:1})");
    await env.pop(`(async()=>{await chrome.tabs.create({url:"${b}/front",active:true});for(const p of ${JSON.stringify(pages)})await chrome.tabs.create({url:"${b}/"+p,active:false});await new Promise(r=>setTimeout(r,2500));await chrome.runtime.sendMessage({cmd:"lighten_others"})})()`);
    // the popup page only reads the disk: it must not wake the worker
    const t0 = Date.now(); let last = ""; const rounds = new Set(); let slept = 0;
    while (Date.now() - t0 < mins * 60000) {
      await sleep(5000);
      const s = await env.pop(`chrome.storage.local.get(["refreshPulse","lastRefreshRound","refreshTrouble"]).then(r=>JSON.stringify(r))`); const infos = (await env.cdp("Target.getTargets")).targetInfos;
      const at = JSON.parse(s).lastRefreshRound; if (at && at.tabs) rounds.add(at.at); const sw = infos.some((t) => t.type === "service_worker"); const line = s + " motore " + (sw ? "sveglio" : "dorme");
      if (!sw && / sveglio$/.test(last)) slept += 1; if (line !== last && process.env.LOG) console.log(mode, Math.round((Date.now() - t0) / 1000) + "s", line.slice(0, 420)); last = line;
    }
    const ok = rounds.size >= mins - 1 && slept >= 1;
    console.log((ok ? "PASS" : "FAIL") + ` ${mode}: ${rounds.size} giri in ${mins} minuti, worker addormentato ${slept} volte`); if (!ok) process.exitCode = 1;
  } catch (e) { console.log("FAIL", e.message); process.exitCode = 1; }
  env.cleanup(); process.exit();
})();
