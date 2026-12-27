// Le animazioni infinite si fermano se nessuno tocca la pagina, e ripartono al primo movimento. Tempo reale, tre pagine insieme.
const http = require("http"); const { startChrome, sleep } = require("./harness");
let failed = 0;
const check = (n, ok, d) => { console.log((ok ? "PASS " : "FAIL ") + n + (d ? " — " + d : "")); if (!ok) failed += 1; };
const HTML = `<title>animata</title><style>@keyframes su{50%{transform:translateY(-14px)}}@keyframes entra{from{opacity:0}}
.i{animation:su 2s infinite}.f{animation:entra 20s 1}</style><h1 class=i id=a>x</h1><p class=f id=f>y</p><div role=progressbar><b class=i id=c>z</b></div>`;
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end(HTML); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port, env = await startChrome("calm-");
  const open = async (host, focused, path = "") => {
    const { targetId } = await env.cdp("Target.createTarget", { url: `http://${host}:${port}/${path}`, newWindow: true });
    const s = (await env.cdp("Target.attachToTarget", { targetId, flatten: true })).sessionId;
    if (focused) await env.cdp("Emulation.setFocusEmulationEnabled", { enabled: true }, s);
    await sleep(500);
    return s;
  };
  const rates = (s) => env.evalIn(s, `JSON.stringify(Object.fromEntries(document.getAnimations().map(a=>[a.effect.target.id,a.playbackRate])))`).then(JSON.parse);
  const move = (s, x) => env.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: 50 }, s);
  try {
    await env.pop(`chrome.storage.local.set({auto:false,excludedSites:["localhost"]})`);
    const away = await open("127.0.0.1", false, "via"); await sleep(100); const used = await open("127.0.0.1", true), never = await open("localhost", false);
    const focus = await Promise.all([away, used].map((s) => env.evalIn(s, "document.hasFocus()+' '+document.hidden")));
    // qui ogni finestra si dichiara in uso: nel mondo dell'estensione diciamo che la prima non lo è
    await env.swEval(`(async()=>{const t=(await chrome.tabs.query({})).find((t)=>t.url==="http://127.0.0.1:${port}/via");await chrome.scripting.executeScript({target:{tabId:t.id},func:()=>{document.hasFocus=()=>false;window.dispatchEvent(new Event("blur"))}})})()`);
    await sleep(500); await move(used, 20);
    const r0 = await rates(away);
    check("all'inizio tutto si muove", r0.a === 1 && r0.f === 1, JSON.stringify(r0));
    await sleep(8000);
    const r1 = await rates(away);
    check("finestra non in uso: l'infinita si ferma presto", r1.a === 0, JSON.stringify({ r1, focus }));
    check("quella che finisce da sola continua", r1.f === 1);
    check("un caricamento in corso resta vivo", r1.c === 1);
    check("in uso: dopo pochi secondi si muove ancora", (await rates(used)).a === 1);
    check("sito escluso mai toccato", (await rates(never)).a === 1);
    await env.evalIn(away, `(()=>{const d=document.createElement("i");d.id="n";d.className="i";d.textContent="n";d.style.display="block";document.body.append(d)})()`);
    const at0 = await env.evalIn(away, `document.getAnimations().find(a=>a.effect.target.id==="a").currentTime`);
    await sleep(6500);
    check("si ferma anche una nata dopo", (await rates(away)).n === 0);
    await move(away, 30); await sleep(200);
    const r2 = await rates(away), at1 = await env.evalIn(away, `document.getAnimations().find(a=>a.effect.target.id==="a").currentTime`);
    check("al primo movimento ripartono", r2.a === 1 && r2.n === 1, JSON.stringify(r2));
    check("e ripartono da dov'erano", at1 - at0 < 1500, String(Math.round(at1 - at0)));
    await sleep(17000);
    check("in uso ma ferma da 30 secondi: si ferma", (await rates(used)).a === 0, JSON.stringify(await rates(used)));
    await env.pop(`chrome.storage.local.set({calm:false})`); await sleep(400);
    check("spenta dalle impostazioni: riparte subito", (await rates(used)).a === 1 && (await rates(away)).a === 1);
  } catch (e) { check("prova completata", false, e.message); }
  console.log(failed ? "FAILED " + failed : "ALL PASS"); env.cleanup(); process.exit(failed ? 1 : 0);
})();
