// Prima pagina: niente si alleggerisce finché non premi il pulsante.
(function welcome() {
  "use strict";
  const $ = (id) => document.getElementById(id);
  $("go").addEventListener("click", async () => {
    $("go").disabled = true;
    const r = await chrome.runtime.sendMessage({ cmd: "master_on" }).catch(() => null);
    $("go").disabled = false;
    if (!r || !r.ok) return;
    $("go").hidden = true;
    $("done").hidden = false;
  });
})();
