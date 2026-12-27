// Chrome fa cadere il processo delle estensioni: tutte le copie muoiono insieme. Devono riaprirsi da sole al giro dopo.
const http = require("http"), fs = require("fs"); const { startChrome, sleep } = require("./harness");
const T = "Testo abbastanza lungo per la prova di oggi. ".repeat(12);
let failed = 0, step = "avvio";
const within = (name, promise, ms = 15000) => { step = name; return Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error("fermo a: " + name)), ms))]); };
const check = (n, ok, d) => { console.log((ok ? "PASS " : "FAIL ") + n + (d ? " — " + d : "")); if (!ok) failed += 1; };
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end(`<title>${q.url}</title><main><h1>x</h1><p>${T} ora ${Date.now()}</p></main>`); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const b = "http://127.0.0.1:" + srv.address().port, env = await startChrome("crash-");
  try {
    await env.pop("chrome.storage.local.set({auto:true,minutes:1,refreshMinutes:1})");
    await within("copie", env.pop(`(async()=>{await chrome.tabs.create({url:"${b}/front",active:true});for(const p of ["a1","a2","a3"])await chrome.tabs.create({url:"${b}/"+p,active:false});await new Promise(r=>setTimeout(r,2500));await chrome.runtime.sendMessage({cmd:"lighten_others"})})()`), 40000);
    await sleep(2500);
    // il processo delle estensioni di questo Chrome di prova, e solo quello
    const mine = fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => {
      try { const a = fs.readFileSync(`/proc/${p}/cmdline`, "utf8"); return a.includes("--extension-process") && a.includes(env.profileDir); } catch { return false; }
    });
    const kids = mine.length ? mine : require("child_process").execFileSync("ps", ["-eo", "pid,ppid,args"]).toString().split("\n").map((l) => l.trim().split(/\s+/)).reduce((all, l, _, rows) => {
      if (!all.set) { all.set = new Set([String(env.chromeProc.pid)]); for (let n = 0; n < 6; n++) for (const r of rows) if (all.set.has(r[1])) all.set.add(r[0]); }
      if (all.set.has(l[0]) && l.includes("--extension-process")) all.push(l[0]);
      return all;
    }, []);
    check("processo delle estensioni trovato", kids.length >= 1, String(kids.length));
    for (const p of kids) process.kill(+p, "SIGKILL");
    await sleep(1000);
    const left = kids.filter((p) => { try { return !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${p}/status`, "utf8")); } catch { return false; } });
    check("il crash ha chiuso il processo delle copie", left.length === 0, String(left.length));
    const page = await within("nuovo pannello", env.cdp("Target.createTarget", { url: `chrome-extension://${env.extId}/popup.html`, background: true }));
    const s = (await within("attacco pannello", env.cdp("Target.attachToTarget", { targetId: page.targetId, flatten: true }))).sessionId;
    await sleep(1500);
    const alive = () => within("conta", env.evalIn(s, `(async()=>{const l=(await chrome.tabs.query({})).filter(t=>(t.url||"").includes("light.html"));const ok=await Promise.all(l.map(t=>Promise.race([chrome.tabs.sendMessage(t.id,{cmd:"ci_sei"}).then(()=>1,()=>0),new Promise(r=>setTimeout(()=>r(0),1500))])));return l.length+":"+ok.reduce((x,y)=>x+y,0)})()`));
    let now = await alive(); const t0 = Date.now();
    while (Date.now() - t0 < 40000 && now !== "3:3") { await sleep(3000); now = await alive(); }
    check("le copie morte si riaprono da sole", now === "3:3", now + " dopo " + Math.round((Date.now() - t0) / 1000) + " s");
    const rounds = () => env.evalIn(s, `chrome.storage.local.get("lastRefreshRound").then(r=>JSON.stringify(r.lastRefreshRound||{}))`);
    const r0 = JSON.parse(await rounds()).at || 0; let r1 = {}; const t1 = Date.now();
    while (Date.now() - t1 < 72000) { await sleep(2000); r1 = JSON.parse(await rounds()); if (r1.at > r0 && r1.tabs) break; }
    check("il giro dopo è di nuovo svelto", r1.at > r0 && r1.tabs === 3 && r1.ms < 8000, JSON.stringify(r1));
    const text = await env.evalIn(s, `chrome.storage.session.get(null).then(r=>Object.values(r).filter(v=>v&&Array.isArray(v.blocks)&&v.blocks.length).length)`);
    check("il testo delle copie c'è ancora", text >= 3, String(text));
  } catch (e) { check("prova completata", false, e.message); }
  console.log(failed ? "FAILED " + failed : "ALL PASS"); env.cleanup(); process.exit(failed ? 1 : 0);
})();
