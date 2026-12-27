// Prima pagina: niente si alleggerisce finché non premi il pulsante.
(function welcome() {
  "use strict";
  const $ = (id) => document.getElementById(id);
  $("ext").addEventListener("change", async () => {
    if ($("ext").checked && !(await cartavelinaOthers.ask().catch(() => false))) $("ext").checked = false;
  });
  $("go").addEventListener("click", async () => {
    $("go").disabled = true;
    await chrome.storage.local.set({ stopExt: $("ext").checked });
    const r = await chrome.runtime.sendMessage({ cmd: "master_on" }).catch(() => null);
    $("go").disabled = false;
    if (!r || !r.ok) return;
    $("go").hidden = true;
    $("ext").disabled = true;
    $("done").hidden = false;
  });
})();
