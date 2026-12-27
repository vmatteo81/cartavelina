// Le altre estensioni restano spente finché Cartavelina è accesa: ognuna può occupare decine o centinaia di MB.
(function othersShared(root) {
  "use strict";
  const api = root.chrome;
  // Claude resta accesa in partenza: spegnerla taglierebbe a metà un lavoro in corso nel browser.
  const KEEP_FIRST = ["fcoeoabgfenejglbffodgkkbkcdhcgfn"];
  const ids = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : null);

  async function read() {
    const raw = await api.storage.local.get(["stopExt", "extKeep", "extStopped", "masterOff"]);
    return {
      on: raw.stopExt !== false && raw.masterOff !== true,
      wanted: raw.stopExt !== false,
      keep: ids(raw.extKeep) || KEEP_FIRST,
      stopped: ids(raw.extStopped) || [],
    };
  }

  // Solo estensioni che si possono spegnere: niente temi, app o estensioni imposte da un'azienda.
  async function others() {
    if (!(await allowed())) return [];
    const all = await api.management.getAll();
    return all.filter((e) => e.id !== api.runtime.id && e.type === "extension" && e.mayDisable && e.installType !== "admin");
  }

  // Nella versione dello store il permesso si chiede solo a chi accende la funzione.
  async function allowed() {
    if (!api.management) return false;
    return api.permissions ? api.permissions.contains({ permissions: ["management"] }) : true;
  }

  const ask = async () => (await allowed()) || api.permissions.request({ permissions: ["management"] });

  let chain = Promise.resolve();
  const inLine = (fn) => {
    const job = chain.then(fn, fn);
    chain = job.catch(() => {});
    return job;
  };

  async function doApply() {
    const st = await read();
    let stopped = new Set(st.stopped);
    // L'elenco si scrive prima di toccare l'estensione: così gli eventi distinguono noi dall'utente.
    const save = () => api.storage.local.set({ extStopped: [...stopped] });
    for (const e of await others()) {
      const stop = st.on && !st.keep.includes(e.id);
      try {
        if (stop && e.enabled) {
          stopped.add(e.id);
          await save();
          await api.management.setEnabled(e.id, false);
        } else if (!stop && stopped.has(e.id)) {
          stopped.delete(e.id);
          await save();
          if (!e.enabled) await api.management.setEnabled(e.id, true);
        }
      } catch {
        const now = await api.management.get(e.id).catch(() => null);
        if (now && now.enabled) stopped.delete(e.id);
        else if (now) stopped.add(e.id);
        await save();
      }
    }
  }

  // Riaccesa a mano da chrome://extensions, o appena installata: è una scelta, resta accesa.
  async function doKeep(info, fresh) {
    const st = await read();
    if (info.id === api.runtime.id || st.keep.includes(info.id)) return;
    if (!fresh && !st.stopped.includes(info.id)) return;
    if (fresh && (!info.enabled || st.stopped.includes(info.id))) return;
    await api.storage.local.set({ extKeep: [...st.keep, info.id], extStopped: st.stopped.filter((x) => x !== info.id) });
  }

  let listening = false;
  function listen() {
    if (listening || !api.management || !api.management.onEnabled) return;
    listening = true;
    api.management.onEnabled.addListener((info) => { inLine(() => doKeep(info, false)); });
    api.management.onInstalled.addListener((info) => { inLine(() => doKeep(info, true)); });
  }

  function watch() {
    listen();
    if (api.permissions) api.permissions.onAdded.addListener(() => { listen(); inLine(doApply); });
    api.storage.onChanged.addListener((ch, area) => {
      if (area !== "local") return;
      const moved = (k) => ch[k] && JSON.stringify(ch[k].oldValue) !== JSON.stringify(ch[k].newValue);
      if (moved("stopExt") || moved("extKeep") || moved("masterOff")) inLine(doApply);
    });
    api.runtime.onStartup.addListener(() => { inLine(doApply); });
    api.runtime.onInstalled.addListener(() => { inLine(doApply); });
  }

  root.cartavelinaOthers = { read, others, watch, allowed, ask, apply: () => inLine(doApply) };
})(typeof globalThis !== "undefined" ? globalThis : this);
