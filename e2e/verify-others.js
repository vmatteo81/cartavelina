// Altre estensioni: spente con Cartavelina accesa, scelta nel pannello, riaccese quando si spegne.
const fs = require("fs"), os = require("os"), path = require("path");
const { startChrome, sleep } = require("./harness");
(async () => {
  let bad = 0; const check = (n, ok, d) => { console.log((ok ? "PASS " : "FAIL ") + n + (ok ? "" : " " + JSON.stringify(d))); if (!ok) bad += 1; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "altre-"));
  const env = await startChrome("others-");
  const add = async (n) => { fs.mkdirSync(path.join(dir, n)); fs.writeFileSync(path.join(dir, n, "manifest.json"), JSON.stringify({ manifest_version: 3, name: n, version: "1" })); return (await env.cdp("Extensions.loadUnpacked", { path: path.join(dir, n) })).id; };
  const state = async () => Object.fromEntries((await env.pop("cartavelinaOthers.others().then((l) => l.map((e) => [e.name, e.enabled]))")));
  const until = async (f) => { for (let i = 0; i < 40; i++) { if (await f()) return true; await sleep(100); } return false; };
  const is = (want) => until(async () => { const s = await state(); return Object.entries(want).every(([k, v]) => s[k] === v); });
  try {
    const set = (o) => env.pop(`chrome.storage.local.set(${JSON.stringify(o)})`);
    await set({ stopExt: false });
    const a = await add("Uno"), b = await add("Due"), c = await add("Tre");
    await sleep(400);
    await env.pop(`chrome.management.setEnabled("${c}", false)`); // spenta dall'utente
    await set({ extKeep: [] }); await sleep(300);
    check("con la funzione spenta restano accese", await is({ Uno: true, Due: true }), await state());
    await env.pop(`document.getElementById("stop-ext").click()`);
    check("accesa: si spengono da sole", await is({ Uno: false, Due: false }), await state());
    await env.pop(`document.getElementById("ext-box").open = true`); await sleep(200);
    const rows = await env.pop(`[...document.querySelectorAll("#ext-list li")].map((l) => l.innerText.replace(/\\s+/g, " ").trim())`);
    check("il pannello le elenca", rows.join() === "Due spenta,Tre spenta da te,Uno spenta", rows);
    if (process.env.SHOT) { const t = (await env.cdp("Target.getTargets")).targetInfos.find((x) => x.url.includes("popup.html")); const { sessionId } = await env.cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true }); await env.cdp("Emulation.setDeviceMetricsOverride", { width: 404, height: 520, deviceScaleFactor: 1.5, mobile: false }, sessionId); fs.writeFileSync(process.env.SHOT, Buffer.from((await env.cdp("Page.captureScreenshot", { format: "png" }, sessionId)).data, "base64")); }
    await env.pop(`[...document.querySelectorAll("#ext-list li")].find((l) => /Due/.test(l.innerText)).querySelector("input").click()`);
    check("spunta: torna accesa solo quella", await is({ Due: true, Uno: false }), await state());
    await env.pop(`chrome.management.setEnabled("${a}", true)`); // come da chrome://extensions
    await sleep(500);
    check("riaccesa a mano: resta accesa", (await state()).Uno && (await env.pop(`cartavelinaOthers.read().then((s) => s.keep.includes("${a}"))`)), await state());
    await env.pop(`[...document.querySelectorAll("#ext-list li")].find((l) => /Uno/.test(l.innerText)).querySelector("input").click()`);
    check("tolta la spunta: si rispegne", await is({ Uno: false, Due: true }), await state());
    await env.pop(`chrome.runtime.sendMessage({ cmd: "master_off" }).then(() => 1)`);
    check("Cartavelina spenta: riaccese, non quella spenta da te", (await is({ Uno: true, Due: true })) && (await state()).Tre === false, await state());
    await env.pop(`chrome.runtime.sendMessage({ cmd: "master_on" }).then(() => 1)`);
    check("Cartavelina riaccesa: di nuovo spente", await is({ Uno: false, Due: true }), await state());
    await add("Nuova"); await sleep(600);
    check("una appena installata resta accesa", (await state()).Nuova === true, await state());
  } catch (e) { check("prova completata", false, e.message); }
  env.cleanup(); fs.rmSync(dir, { recursive: true, force: true }); console.log(bad ? "FAILED " + bad : "ALL PASS"); process.exit(bad ? 1 : 0);
})();
