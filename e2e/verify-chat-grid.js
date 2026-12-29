// Griglia di conversazioni e tabella ARIA: dati inventati e aggiornamento della copia.
const assert = require("node:assert/strict");
const http = require("http");
const { startChrome, sleep } = require("./harness");

const svg = '<svg width="12" height="12"><text>icona</text></svg>';
const image = (alt) => `<img width="16" height="16" aria-hidden="true" alt="${alt}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">`;
const preview = "Portiamo i quaderni colorati e le matite che abbiamo lasciato vicino alla finestra.\n" +
  "Ci vediamo vicino alla fontana. ".repeat(10);
const row = (top, name, time, message, badge = "", nameEmoji = "") => `<div role="row" style="top:${top}px">
  <div role="gridcell" class="pair">${image("Ritratto")}<div class="column">
    <div class="pair"><div role="gridcell"><div><span title="${name}">${name}${nameEmoji}</span></div></div><div><span><span>${time}</span></span></div></div>
    <div class="pair"><div class="preview"><span title="Anteprima">${message}</span></div><div role="gridcell">${badge}${svg}</div></div>
  </div></div></div>`;
const chats = (writer, message, aged) => `<!doctype html><meta charset="utf-8"><title>Conversazioni</title><style>
  [role=grid] { position:relative; height:300px; width:380px }
  [role=grid] [role=row] { position:absolute; width:100% }
  .pair { display:flex; align-items:center; justify-content:space-between; gap:8px }
  .pair > [role=gridcell] { display:flex; align-items:center }
  .column { display:flex; flex-direction:column; flex:1; min-width:0 }
  .preview { white-space:pre; overflow:hidden; text-overflow:ellipsis; height:20px; line-height:20px }
  .preview img { vertical-align:middle }
</style><main><h1>Conversazioni</h1><div role="grid">
  ${row(120, "Timo", aged ? "lunedì" : "10:12", preview, aged ? "" : "<span>2</span>", ` ${image("😜")}`)}
  ${row(0, "Leda", aged ? "Ieri" : "12:39", image("🤣"))}
  ${row(60, "Laboratorio", aged ? "domenica" : "11:24", `<span>${writer}</span><span>: ${message}</span>${svg}`, aged ? "" : "<span>3</span>")}
  ${row(180, "Iride", "10:00", "Nota: portare le chiavi")}
  ${row(240, "Squadra", "09:48", `<span>~Ada ${image("😜")}</span><span>:</span>${svg}`)}
</div></main>`;
const plain = `<!doctype html><meta charset="utf-8"><title>Scorte</title><main><h1>Scorte</h1>
<div role="table"><div role="rowgroup">
  <div role="row" style="display:flex;gap:12px"><div role="columnheader"><span>Nome</span> <span>breve</span></div><div role="columnheader">Colore</div><div role="columnheader">Pezzi</div></div>
  <div role="row" style="display:flex;gap:12px"><div role="rowheader">Iride</div><div role="cell"></div><div role="cell">12</div></div>
</div></div></main>`;

(async () => {
  let writer = "~Nilo", message = "Adesivo", aged = false, env, failed = 0;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(req.url === "/scorte" ? plain : chats(writer, message, aged));
  });
  const check = (name, actual, expected) => {
    try { assert.deepEqual(actual, expected); console.log("PASS " + name); }
    catch (err) { failed += 1; console.error("FAIL " + name + "\n" + err.message); }
  };
  try {
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    env = await startChrome("chat-grid-");
    const open = async (path) => {
      const url = `http://127.0.0.1:${server.address().port}${path}`;
      const id = await env.pop(`chrome.tabs.create({ url: ${JSON.stringify(url)}, active: false }).then((t) => t.id)`);
      await sleep(1200);
      const res = await env.pop(`chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [${id}] }).then((r) => r.results[0])`);
      assert.ok(res.ok, JSON.stringify(res));
      const light = await env.pop(`chrome.tabs.get(${res.id}).then((t) => t.url)`);
      const page = await env.attachPage((u) => u === light);
      return (expr) => env.evalIn(page.sessionId, expr);
    };
    const cells = `[...document.querySelectorAll("#content table tr")].map((r) => [...r.cells].map((c) => c.textContent))`;
    const expected = () => [
      [aged ? "Ieri" : "12:39", "Leda", "🤣"],
      [aged ? "domenica" : "11:24", (aged ? "Laboratorio" : "Laboratorio (3)") + "\n" + writer, message],
      [aged ? "lunedì" : "10:12", aged ? "Timo 😜" : "Timo 😜 (2)", preview.replace(/\s+/g, " ").trim().slice(0, 300)],
      ["10:00", "Iride", "Nota: portare le chiavi"],
      ["09:48", "Squadra\n~Ada 😜", ""],
    ];
    const chat = await open("/chat");
    check("conversazioni in ordine visivo", await chat(cells), expected());
    check("tre celle per conversazione", await chat(`[...document.querySelectorAll("#content table tr")].map((r) => r.cells.length)`), [3, 3, 3, 3, 3]);
    check("gruppo e autore su due righe nella stessa cella", await chat(`document.querySelectorAll("#content table tr")[1].cells[1].innerText.split("\\n")`), ["Laboratorio (3)", "~Nilo"]);
    const outside = `(() => {
      const content = document.querySelector("#content").cloneNode(true);
      content.querySelectorAll("table").forEach((table) => table.remove());
      return content.textContent.trim();
    })()`;
    check("solo il titolo fuori dalla tabella", await chat(outside), "Conversazioni");
    const newsHidden = 'document.querySelector("#news").hidden';
    await chat("forceRefresh()");
    aged = true;
    for (let i = 0; i < 3; i++) await chat("forceRefresh()");
    check("date e contatori aggiornati", await chat(cells), expected());
    check("date e contatori non sono novità", await chat(newsHidden), true);
    writer = "~Mira";
    message = "Adesivo domenica";
    for (let i = 0; i < 3; i++) await chat("forceRefresh()");
    check("conversazione aggiornata", await chat(cells), expected());
    check("messaggio nuovo in novità", await chat(newsHidden), false);
    check("gruppo e autore separati nelle novità", await chat(`document.querySelector("#news-list").textContent.includes("Laboratorio ~Mira Adesivo domenica")`), true);
    check("solo il titolo fuori dalla tabella dopo l’aggiornamento", await chat(outside), "Conversazioni");
    const table = await open("/scorte");
    check("tabella ARIA con tre celle", await table(cells), [["Nome breve", "Colore", "Pezzi"], ["Iride", "", "12"]]);
  } catch (err) {
    failed += 1;
    console.error("FAIL esecuzione — " + err.message);
  } finally {
    if (env) env.cleanup();
    server.close();
  }
  process.exitCode = failed ? 1 : 0;
})();
