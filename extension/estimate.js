// Solo lettura: restituisce due numeri per la stima del peso della pagina.
// Ultima espressione del file = risultato.
(function estimatePage() {
  const mem = performance.memory;
  return {
    heapKb: mem ? Math.round(mem.usedJSHeapSize / 1024) : 0,
    dom: document.getElementsByTagName("*").length,
  };
})();
