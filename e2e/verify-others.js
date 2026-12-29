// Riaccende al riavvio del worker solo le estensioni messe in pausa dalla 0.8.3.
const fs = require("fs"), os = require("os"), path = require("path");
const { startChrome, sleep } = require("./harness");

(async () => {
  let bad = 0;
  let env;
  const check = (n, ok, d) => {
    console.log((ok ? "PASS " : "FAIL ") + n + (ok ? "" : " " + JSON.stringify(d)));
    if (!ok) bad += 1;
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "altre-"));
  try {
    env = await startChrome("others-");
    const add = async (name) => {
      const ext = path.join(dir, name);
      fs.mkdirSync(ext);
      fs.writeFileSync(path.join(ext, "manifest.json"), JSON.stringify({ manifest_version: 3, name, version: "1" }));
      return (await env.cdp("Extensions.loadUnpacked", { path: ext })).id;
    };
    const a = await add("Uno"), b = await add("Due"), c = await add("Tre"), keep = await add("Quattro");
    const missing = "a".repeat(32);
    const ids = JSON.stringify([a, b, c, keep, missing]);
    const state = () => env.pop(`chrome.management.getAll().then((all) => Object.fromEntries(
      all.filter((ext) => ${ids}.includes(ext.id)).map((ext) => [ext.name, ext.enabled])
    ))`);
    const get = () => env.pop('chrome.storage.local.get(["stopExt", "extKeep", "extStopped"])');
    const master = (cmd) => env.pop(`chrome.runtime.sendMessage({ cmd: "${cmd}" })`);
    const worker = async () => (await env.cdp("Target.getTargets")).targetInfos.find(
      (t) => t.type === "service_worker" && t.url.startsWith("chrome-extension://" + env.extId + "/")
    );

    await env.pop(`Promise.all(${JSON.stringify([a, b, c])}.map((id) => chrome.management.setEnabled(id, false)))`);
    const legacy = { stopExt: true, extKeep: [keep], extStopped: [a, b, missing] };
    await env.pop(`chrome.storage.local.set(${JSON.stringify(legacy)})`);
    const before = await state();
    check("prima del riavvio le tre estensioni sono spente", before.Uno === false && before.Due === false && before.Tre === false && before.Quattro === true, before);

    await master("worker_version");
    const old = await worker();
    await env.cdp("Target.closeTarget", { targetId: old.targetId });
    await master("worker_version");
    const next = await worker();
    check("il worker è ripartito", next && next.targetId !== old.targetId, next);

    for (let i = 0; i < 40 && Object.keys(await get()).length; i++) await sleep(100);
    const restored = await state();
    const expected = (s) => s.Uno === true && s.Due === true && s.Tre === false && s.Quattro === true;
    check("riaccese solo quelle messe in pausa da Cartavelina", expected(restored), restored);
    const stored = await get();
    check("chiavi della funzione rimosse anche con un ID inesistente", Object.keys(stored).length === 0, stored);

    for (const [cmd, label] of [["master_off", "spenta"], ["master_on", "riaccesa"]]) {
      const result = await master(cmd);
      const current = await state();
      const keys = await get();
      check("Cartavelina " + label + " lascia stare le estensioni", result?.ok && expected(current) && !Object.keys(keys).length, [result, current, keys]);
    }
  } catch (e) {
    check("prova completata", false, e.message);
  } finally {
    if (env) env.cleanup();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(bad ? "FAILED " + bad : "ALL PASS");
  process.exit(bad ? 1 : 0);
})();
