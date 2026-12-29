// Riaccende solo le estensioni lasciate spente da una versione precedente.
(function othersCleanup(root) {
  "use strict";
  let running;

  async function restore(api) {
    const keys = ["stopExt", "extKeep", "extStopped"];
    const raw = await api.storage.local.get(keys);
    if (!Object.keys(raw).length) return;

    const stopped = Array.isArray(raw.extStopped) ? raw.extStopped : [];
    if (!stopped.length) {
      await api.storage.local.remove(keys);
      return;
    }
    if (!api.management || (api.permissions && !(await api.permissions.contains({ permissions: ["management"] })))) return;

    const failed = await Promise.all(stopped.map(async (id) => {
      try {
        await api.management.setEnabled(id, true);
        return false;
      } catch {
        return true;
      }
    }));
    let remaining = stopped.filter((id, i) => failed[i]);
    if (remaining.length) {
      // Un errore può voler dire che l'estensione è stata tolta o è già accesa.
      const all = await api.management.getAll().catch(() => null);
      if (all) remaining = remaining.filter((id) => all.some((ext) => ext.id === id && !ext.enabled));
    }

    if (remaining.length) await api.storage.local.set({ extStopped: remaining });
    else await api.storage.local.remove(keys);
  }

  root.restoreStoppedExtensions = (api) => {
    if (!running) running = restore(api).finally(() => { running = null; });
    return running;
  };
})(globalThis);
