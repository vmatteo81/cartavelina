// Default 1 minuto, migrazione del 5, visita dopo 20 s, allarme del worker.
const http = require("http");
const { startChrome, sleep } = require("./harness");

const OVERALL_MS = 59000;
const TEXT = "Questo paragrafo racconta una storia abbastanza lunga da poter alleggerire la scheda. ".repeat(5);

function startServer() {
  let n = 0;
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    n += 1;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Minuto ${n}</title><main><h1>Minuto</h1><p>${TEXT}</p><p>giro-${n}</p></main>`);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, hits })));
}

(async () => {
  const started = Date.now();
  let failed = 0;
  let env = null;
  let srv = null;
  const check = (name, cond, detail) => {
    const ok = Boolean(cond);
    if (!ok) failed += 1;
    console.log((ok ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  };
  const killer = setTimeout(() => {
    console.log("FAIL timeout complessivo");
    if (env) env.cleanup();
    if (srv) try { srv.server.close(); } catch {}
    process.exit(1);
  }, OVERALL_MS);
  try {
    srv = await startServer();
    const base = "http://127.0.0.1:" + srv.server.address().port;
    env = await startChrome("ramsaver-minute-");
    check("estensione caricata", Boolean(env.extId), env.extId);

    const migrated = await env.pop(`(async () => {
      await chrome.storage.local.set({ refreshMinutes: 5, refreshDefaultMigrated: false });
      return true;
    })()`);
    await env.swEval("migrateRefreshDefault()");
    const afterMig = await env.pop("chrome.storage.local.get(['refreshMinutes','refreshDefaultMigrated'])");
    check("migrazione da 5 a 1", migrated && afterMig.refreshMinutes === 1 && afterMig.refreshDefaultMigrated === true, JSON.stringify(afterMig));

    await env.pop("chrome.storage.local.set({ auto: false, refreshMinutes: 1 })");
    const light = await env.pop(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const keeper = await chrome.tabs.create({ url: ${JSON.stringify(base + "/k")}, active: true });
      const tab = await chrome.tabs.create({ url: ${JSON.stringify(base + "/m")}, active: false });
      for (const id of [keeper.id, tab.id]) {
        for (let i = 0; i < 40; i++) {
          const t = await chrome.tabs.get(id);
          if (t.status === "complete") break;
          await pause(100);
        }
      }
      const res = await chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [tab.id] });
      const one = (res && res.results && res.results[0]) || {};
      if (!one.ok) return one;
      const t = await chrome.tabs.get(one.id);
      return { ok: true, id: t.id, url: t.url, keeper: keeper.id };
    })()`);
    check("copia minuto", light && light.ok, JSON.stringify(light || {}));
    const page = light && light.url ? await env.attachPage((u) => u === light.url) : null;
    if (page) {
      await env.evalIn(page.sessionId, "forceRefresh()");
      const token = ((light.url || "").split("#")[1] || "").slice(0, 32);
      await env.pop(`(async () => {
        const key = "page:" + ${JSON.stringify(token)};
        const got = await chrome.storage.session.get(key);
        const e = got[key];
        e.refreshedAt = Date.now() - 30000;
        await chrome.storage.session.set({ [key]: e });
      })()`);
      await env.pop("chrome.tabs.reload(" + light.id + ")");
      await sleep(500);
      const page2 = await env.attachPage((u) => (u || "").includes("light.html") && (u || "").includes(encodeURIComponent(base + "/m")));
      const sid = page2 ? page2.sessionId : page.sessionId;
      await env.evalIn(sid, `setRefreshTiming({ idleMs: 50, activeMs: 50, jitterMs: 0, visitMs: 20 })`);
      const before = srv.hits.length;
      await env.pop("chrome.tabs.update(" + light.keeper + ", { active: true })");
      await sleep(100);
      await env.pop("chrome.tabs.update(" + light.id + ", { active: true })");
      await sleep(500);
      check("visita dopo 20 s aggiorna subito", srv.hits.length > before, String(srv.hits.length - before));

      await env.pop(`(async () => {
        const key = "page:" + ${JSON.stringify(token)};
        const got = await chrome.storage.session.get(key);
        const e = got[key];
        e.refreshedAt = Date.now() - 120000;
        await chrome.storage.session.set({ [key]: e });
      })()`);
      const beforeAlarm = srv.hits.length;
      await env.swEval("kickRefreshAlarm()");
      await sleep(400);
      check("allarme aggiorna la copia", srv.hits.length > beforeAlarm, String(srv.hits.length - beforeAlarm));
    } else {
      check("visita dopo 20 s aggiorna subito", false, "copia assente");
      check("allarme aggiorna la copia", false, "copia assente");
    }

    const bg = await env.pop("fetch(chrome.runtime.getURL('background.js')).then((r) => r.text())");
    check("niente setInterval nel worker", !/\bsetInterval\s*\(/.test(bg || ""));
    check("allarme refresh presente", /REFRESH_ALARM/.test(bg || ""));

    await env.pop("location.reload()");
    await sleep(400);
    const popup = await env.pop(`({
      refresh: document.getElementById("refresh").value,
      wake: document.getElementById("wake").checked,
      headline: (document.getElementById("headline")||{}).textContent || "",
      sub: Array.from(document.querySelectorAll("#tabs .sub")).map((el) => el.textContent || "").join(" | ")
    })`);
    const listed = await env.pop("chrome.runtime.sendMessage({ cmd: 'list' })");
    const row = ((listed && listed.tabs) || []).find((t) => t.kind === "light");
    check("popup default 1 minuto", String(popup.refresh) === "1", JSON.stringify(popup));
    check("popup mostra aggiornamento e modo", Boolean(row && row.refreshWay && row.refreshedAt && /letta alle/.test(popup.sub || "")), JSON.stringify({ row, popup }));

    check("tempo sotto un minuto", Date.now() - started < 60000, String(Date.now() - started) + " ms");
    try { await env.cdp("Browser.close"); } catch {}
  } catch (err) {
    failed += 1;
    console.log("FAIL esecuzione — " + (err && err.message ? err.message : String(err)));
  } finally {
    clearTimeout(killer);
    if (env) env.cleanup();
    if (srv) try { srv.server.close(); } catch {}
  }
  if (failed) {
    console.log("FAILED " + failed);
    process.exitCode = 1;
  } else console.log("ALL PASS");
})();
