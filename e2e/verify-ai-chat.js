// Argomenti e messaggi di un'AI immaginaria, anche dopo l'aggiornamento della copia.
const assert = require("node:assert/strict");
const http = require("http");
const { startChrome, sleep } = require("./harness");

const ids = [
  "113bc874-c159-4637-88ba-374c531b4118",
  "44cf98f9-5fb7-4471-a015-c3f2a379822e",
  "97ac369e-bbfa-4c1b-8c70-8b51936680e8",
  "38d39fb6-faba-4ea6-9d6c-401f6736d75b",
];
const hexIds = ["321bdaf4feab1662", "7abf2bef622d09fe", "134f4df063d1ba3c"];
const titles = ["Mappa delle sorgenti", "Taccuino di Ada", "Colori del ponte", "2027"];
const href = (kind, i) => kind === "app" ? "/app/" + hexIds[i] : "/" + kind + "/" + ids[i];
const link = (kind, i, body = titles[i]) => `<a href="${href(kind, i)}">${body}</a>`;
const yesterday = new Date();
yesterday.setDate(yesterday.getDate() - 1);
yesterday.setHours(20, 52, 0, 0);
const older = new Date();
older.setDate(older.getDate() - 2);
older.setHours(18, 30, 0, 0);
const day = `${older.getDate()} ${["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"][older.getMonth()]}`;
const time = (text, date) => `<time datetime="${date.toISOString()}">${text}</time>`;
const code = "stampa(mappa)\n  conserva(spazi)\n\n";
const intro = "Appunti per l’escursione.";
const article = ("Il ponte sul torrente ha nuove assi. I volontari hanno preparato una mappa del sentiero e l’hanno lasciata nella piccola biblioteca del paese. ").repeat(3).trim();
const shell = (body) => `<!doctype html><meta charset="utf-8"><title>Quaderno</title>
  <style>
    .sr-only, .cdk-visually-hidden { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0,0,0,0) }
    .ritaglio { display:inline-block; width:1px; height:1px; overflow:hidden }
    .scorre { height:20px; overflow:auto }
    .chiusa { visibility:hidden }
  </style>${body}`;
const sidebar = (kind, order, collapsed = false) => `<aside><nav ${collapsed ? 'class="chiusa"' : ""}><div class="scorre">
  ${order.map((i) => `<div role="listitem">${link(kind, i, `<span>${titles[i]}</span>`)}</div>`).join("")}
  <p>${"Testo della barra da saltare. ".repeat(20)}</p>
</div></nav></aside>`;
const recent = (order, aged) => shell(sidebar("chat", [2, 1, 0]) + `<main><table>
  <tr><th role="cell"><h3>Oggi</h3></th></tr>
  ${order.map((i) => {
    const clock = [aged ? "6 h fa" : "5 h fa", time("20:52", yesterday), time("18:30", older), "ora"][i];
    return `<tr><td><span></span></td><td>${link("chat", i, `<span>${titles[i]}</span><span class="sr-only">Aggiornamento</span>${i === 0 ? time(clock, new Date()) + '<span>1 file</span><span>Bozza</span>' : '<span class="ritaglio">Aggiornamento</span>'}`)}</td>
      <td>${i === 0 ? time(clock, new Date()) : clock}<button>Menu</button></td></tr>`;
  }).join("")}
  <tr><th><h3>Ieri</h3></th></tr>
</table><p>${intro}</p></main>`);
const conversation = (order, reply) => shell(sidebar("chat", order) + `<main><p>${intro}</p><div role="feed">
  <div role="article"><h4 class="sr-only">Hai detto:Tu</h4><span class="sr-only">12:17</span><p>Ciao!</p><div role="toolbar"><button>Copia</button></div></div>
  <div role="article"><h3 class="cdk-visually-hidden">Lampo ha risposto: testo ripetuto</h3><h2>Materiali</h2><ul><li>Carta</li><li>Matita</li></ul>
    <pre><code>${code}</code></pre><h2>Indicazioni</h2><p>Mario ha detto: «Ci vediamo al ponte».</p><p>${article.repeat(3)}</p></div>
  <div role="article"><span class="ritaglio">You said: testo ripetuto</span><p>Grazie!</p></div>
  ${reply ? '<div role="article"><span class="sr-only">Lampo replied: testo ripetuto</span><p>37</p></div>' : ""}
</div></main>`);
const news = (withLinks) => shell(`<nav>${withLinks ? ["10-idee-per-natale", "12-ponti-di-legno", "20-gite-in-citta", "15-passeggiate-facili", "11-libri-di-viaggio"].map((slug) => `<a href="/app/${slug}">Articolo</a>`).join("") : ""}</nav>
  <main><article><h1>Il ponte</h1><p>Mario ha detto: «Ci vediamo al ponte».</p><p>${article}</p>
  <p class="sr-only">Lampo ha detto: indicazione nascosta</p></article></main>`);

(async () => {
  let order = [0, 1, 2], aged = false, reply = false, env, failed = 0;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    if (req.url === "/recenti") res.end(recent(order, aged));
    else if (req.url === "/home") res.end(shell(sidebar("c", [0, 1, 2], true) + `<main><p>${intro}</p></main>`));
    else if (req.url === "/barra") res.end(shell(`<main><div role="navigation"><div class="scorre">${[0, 1, 2].map((i) => link("app", i)).join("")}<p>${"Testo della barra da saltare. ".repeat(20)}</p></div></div><p>${intro}</p></main>`));
    else if (req.url.startsWith("/chat/")) res.end(conversation(order, reply));
    else res.end(news(req.url === "/notizie"));
  });
  const check = (name, actual, expected) => {
    try { assert.deepEqual(actual, expected); console.log("PASS " + name); }
    catch (err) { failed += 1; console.error("FAIL " + name + "\n" + err.message); }
  };
  try {
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    env = await startChrome("ai-chat-");
    const origin = `http://127.0.0.1:${server.address().port}`;
    const open = async (path) => {
      const url = origin + path;
      const id = await env.pop(`chrome.tabs.create({ url: ${JSON.stringify(url)}, active: false }).then((t) => t.id)`);
      await sleep(1200);
      const res = await env.pop(`chrome.runtime.sendMessage({ cmd: "lighten", tabIds: [${id}] }).then((r) => r.results[0])`);
      assert.ok(res.ok, JSON.stringify(res));
      const light = await env.pop(`chrome.tabs.get(${res.id}).then((t) => t.url)`);
      const page = await env.attachPage((u) => u === light);
      return (expr) => env.evalIn(page.sessionId, expr);
    };
    const cells = `[...document.querySelectorAll("#content table tr")].map((r) => [...r.cells].map((c) => c.textContent))`;
    const links = `[...document.querySelectorAll("#content table a")].map((a) => [a.href, a.target, a.rel])`;
    const expectedLinks = (kind, indexes) => indexes.map((i) => [origin + href(kind, i), "_blank", "noopener noreferrer"]);
    const outside = `(() => {
      const content = document.querySelector("#content").cloneNode(true);
      content.querySelectorAll("table").forEach((table) => table.remove());
      return content.textContent.trim();
    })()`;
    const newsHidden = 'document.querySelector("#news").hidden';
    const refresh = async (page) => {
      for (let i = 0; i < 3; i++) await page("forceRefresh()");
    };
    const recentPage = await open("/recenti");
    check("recenti con ora, titolo ed extra", await recentPage(cells), [
      ["5 h fa", titles[0], "1 file · Bozza"], ["ieri 20:52", titles[1], ""], [day + " 18:30", titles[2], ""],
    ]);
    check("indirizzi esatti e link sicuri", await recentPage(links), expectedLinks("chat", order));
    check("ora in colore attenuato e senza a capo", await recentPage(`(() => {
      const style = getComputedStyle(document.querySelector("#content td"));
      return [style.whiteSpace, style.color === getComputedStyle(document.querySelector("#meta")).color];
    })()`), ["nowrap", true]);
    check("argomenti in cima", await recentPage('document.querySelector("#content").firstElementChild.tagName'), "TABLE");
    check("resta il testo fuori dalla lista", await recentPage(outside), intro);
    for (const [path, kind] of [["/home", "c"], ["/barra", "app"]]) {
      const page = await open(path);
      check(path + " con solo la colonna del titolo", await page(cells), titles.slice(0, 3).map((t) => [t]));
      check(path + " con indirizzi esatti", await page(links), expectedLinks(kind, order));
      check(path + " conserva il testo del main", await page(outside), intro);
    }
    const chat = await open(href("chat", 0));
    check("nomi dei messaggi in ordine", await chat(`[...document.querySelectorAll("#content .msg > .who")].map((p) => [p.textContent, p.parentElement.classList.contains("me")])`), [
      ["Tu", true], ["Lampo", false], ["Tu", true],
    ]);
    check("nessun prefisso o testo nascosto", await chat(`/Hai detto|You said|testo ripetuto|12:17|Copia/.test(document.querySelector("#content").textContent)`), false);
    check("pre intatto", await chat(`document.querySelector(".msg pre")?.textContent || ""`), code);
    check("titoli ed elenco nello stesso messaggio", await chat(`[...document.querySelectorAll(".msg:not(.me) :is(h2,h3,h4,li)")].map((el) => el.textContent)`), ["Materiali", "Carta", "Matita", "Indicazioni"]);
    check("messaggi senza colonne o riquadri", await chat(`document.querySelectorAll(".msg :is(.prose,.panels,.run,.stories)").length`), 0);
    check("Argomenti chiuso e in fondo", await chat(`(() => {
      const el = document.querySelector("#content").lastElementChild;
      return [el.tagName, el.open ?? null, el.querySelector("summary")?.textContent || ""];
    })()`), ["DETAILS", false, "Argomenti (3)"]);
    check("argomenti con indirizzi nella conversazione", await chat(links), expectedLinks("chat", order));

    await refresh(recentPage);
    await refresh(chat);
    aged = true;
    order = [2, 0, 1];
    await refresh(recentPage);
    await refresh(chat);
    check("aggiornati ora e ordine", await recentPage(cells), [
      [day + " 18:30", titles[2], ""], ["6 h fa", titles[0], "1 file · Bozza"], ["ieri 20:52", titles[1], ""],
    ]);
    check("ora e ordine non sono novità", await recentPage(newsHidden), true);
    check("ordine nel gruppo non è una novità", await chat(newsHidden), true);
    order.push(3);
    reply = true;
    await refresh(recentPage);
    await refresh(chat);
    const newsLinks = `[...document.querySelectorAll("#news-list a")].map((a) => a.textContent.split(" · ").at(-1))`;
    check("un solo argomento nuovo nei recenti", await recentPage(newsLinks), [titles[3]]);
    check("argomento e messaggio numerici nuovi nella conversazione", (await chat(newsLinks)).sort(), [titles[3], "37"].sort());
    check("clic sulla novità apre il gruppo e punta alla riga", await chat(`(() => {
      const a = [...document.querySelectorAll("#news-list a")].find((a) => a.textContent.endsWith(${JSON.stringify(titles[3])}));
      if (!a) return null;
      const tr = document.getElementById(a.hash.slice(1));
      const details = tr?.closest("details");
      const wasOpen = details?.open;
      a.click();
      return [wasOpen, details?.open, tr?.querySelector("a")?.textContent, details?.querySelector("summary").textContent];
    })()`), [false, true, titles[3], "Argomenti (4)"]);
    await recentPage(`(async () => {
      const entries = await chrome.storage.session.get(null);
      const [key, entry] = Object.entries(entries).find(([, v]) => v?.url === ${JSON.stringify(origin + "/recenti")} && Array.isArray(v.blocks));
      entry.blocks = [{ k: "p", s: [{ t: ${JSON.stringify(intro)} }] }];
      entry.shape = 2;
      entry.refreshBaseline = true;
      entry.newsState = null;
      await chrome.storage.session.set({ [key]: entry });
    })()`);
    await recentPage("location.reload()");
    await sleep(1200);
    await refresh(recentPage);
    check("copia precedente aggiornata con gli argomenti", await recentPage(links), expectedLinks("chat", order));
    check("prima rilettura della copia precedente senza false novità", await recentPage(newsHidden), true);
    const articlePage = await open("/notizie");
    const articleControl = await open("/controllo");
    const content = 'document.querySelector("#content").innerHTML';
    check("articolo identico a quello senza link simili ad argomenti", await articlePage(content), await articleControl(content));
    check("articolo senza argomenti o messaggi", await articlePage('document.querySelectorAll("#content :is(table,.msg,details)").length'), 0);
    check("attribuzione visibile conservata", await articlePage('document.querySelector("#content").textContent.includes("Mario ha detto")'), true);
  } catch (err) {
    failed += 1;
    console.error("FAIL esecuzione — " + err.message);
  } finally {
    if (env) env.cleanup();
    server.close();
  }
  process.exitCode = failed ? 1 : 0;
})();
