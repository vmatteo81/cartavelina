// Se il worker in memoria è più vecchio dei file su disco, salva le copie e ricarica.
(function healWorker() {
  "use strict";

  const api = globalThis.browser ?? chrome;
  const HEAL_LOCK = "cartavelina-heal";
  const HEAL_GAP_MS = 10 * 60 * 1000;
  const ASK_TRIES = 3;
  const ASK_WAIT_MS = 1500;
  const FAIL_MSG = "Aggiornamento non completato: ricarica Cartavelina da chrome://extensions";

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function originalOf(url) {
    if (typeof url !== "string" || !url.includes("light.html")) return "";
    try {
      const hash = new URL(url).hash.slice(1);
      const m = /^([0-9a-f]{32})&u=(.+)$/.exec(hash);
      if (!m) return "";
      let original = "";
      try {
        original = decodeURIComponent(m[2]);
      } catch {
        return "";
      }
      const ok = (u) => {
        try {
          const p = new URL(u).protocol;
          return p === "http:" || p === "https:";
        } catch {
          return false;
        }
      };
      if (!ok(original) && ok(m[2])) original = m[2];
      return ok(original) ? original : "";
    } catch {
      return "";
    }
  }

  function showFail() {
    const href = String(location.href || "");
    if (!href.includes("popup.html")) return;
    const el = document.getElementById("heal-msg") || document.getElementById("note");
    if (!el) return;
    el.hidden = false;
    el.textContent = FAIL_MSG;
  }

  async function diskVersion() {
    try {
      const res = await fetch(api.runtime.getURL("manifest.json"), { cache: "no-store" });
      const man = await res.json();
      return man && typeof man.version === "string" ? man.version : "";
    } catch {
      return "";
    }
  }

  function versionOf(resp) {
    return resp && typeof resp.version === "string" && resp.version ? resp.version : "";
  }

  async function askWorkerVersion() {
    const pending = [];
    const send = () =>
      api.runtime.sendMessage({ cmd: "worker_version" }).then(versionOf, () => "");
    for (let i = 0; i < ASK_TRIES; i++) {
      pending.push(send());
      const got = await Promise.race([
        Promise.all(pending).then((all) => all.find((v) => v) || ""),
        sleep(ASK_WAIT_MS).then(() => ""),
      ]);
      if (got) return got;
      const already = (await Promise.all(pending.map((p) => Promise.race([p, Promise.resolve(null)])))).find((v) => v);
      if (already) return already;
    }
    const late = await Promise.race([
      Promise.all(pending).then((all) => all.find((v) => v) || ""),
      sleep(0).then(() => ""),
    ]);
    return late || "";
  }

  async function collectLightRecords() {
    const got = await api.storage.local.get("openLightTabs");
    const stored = Array.isArray(got.openLightTabs) ? got.openLightTabs : [];
    const byUrl = new Map();
    for (const item of stored) {
      if (item && typeof item.url === "string" && item.url) byUrl.set(item.url, item);
    }
    const tabs = await api.tabs.query({});
    tabs.sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index));
    const live = [];
    const seen = new Set();
    for (const t of tabs) {
      const original = originalOf(t.url);
      if (!original) continue;
      const prev = byUrl.get(original) || {};
      const title = String(t.title || prev.title || "").replace(/^(?:\(\d+\+?\)\s*)+(?=\S)/, "").slice(0, 300);
      const rec = {
        url: original,
        tabId: t.id,
        title,
        windowId: t.windowId,
        index: t.index,
        pinned: Boolean(t.pinned),
      };
      if (t.active) rec.active = true;
      if (typeof t.groupId === "number" && t.groupId >= 0) rec.groupId = t.groupId;
      else if (typeof prev.groupId === "number" && prev.groupId >= 0) rec.groupId = prev.groupId;
      live.push(rec);
      seen.add(original);
    }
    for (const item of stored) {
      if (!item || typeof item.url !== "string" || seen.has(item.url)) continue;
      live.push(item);
    }
    return live;
  }

  async function maybeReload() {
    const disk = await diskVersion();
    if (!disk) return;
    const worker = await askWorkerVersion();
    if (worker === disk) return;

    const run = async () => {
      const diskNow = await diskVersion();
      if (!diskNow) return;
      const workerNow = await askWorkerVersion();
      if (workerNow === diskNow) return;
      const flags = await api.storage.local.get(["healVersion", "healAt"]);
      const lastAt = typeof flags.healAt === "number" ? flags.healAt : 0;
      if (flags.healVersion === diskNow && Date.now() - lastAt < HEAL_GAP_MS) {
        showFail();
        return;
      }
      const list = await collectLightRecords();
      await api.storage.local.set({
        openLightTabs: list,
        healVersion: diskNow,
        healAt: Date.now(),
      });
      api.runtime.reload();
    };

    if (navigator.locks && typeof navigator.locks.request === "function") {
      await navigator.locks.request(HEAL_LOCK, run);
    } else {
      await run();
    }
  }

  maybeReload().catch(() => {});
})();
