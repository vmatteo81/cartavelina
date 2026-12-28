<img src="store/logo/cartavelina.svg" width="96" align="right" alt="">

# Cartavelina

**Le tue schede, leggere come carta. Solo testo, sempre aggiornate.**

[English](README.md)

Cartavelina è un'estensione per Chrome. Le schede che non stai usando diventano pagine leggere di solo testo, che si rileggono da sole e ti dicono se c'è qualcosa di nuovo. Il sito vero torna quando lo chiedi tu.

## Quanto fa risparmiare

Misurato il 27/12/2026 su un Chrome usato davvero, con 14 schede aperte (posta, gestionali, negozi): accesa, spenta, accesa, spenta, cinque minuti per volta, una lettura ogni 30 secondi.

| | Memoria di tutto Chrome | Processore (di un core) |
|---|---|---|
| Cartavelina spenta | 2.335 MB | 10,9% |
| Cartavelina accesa | 1.008 MB | 7,7% |
| Differenza | **1.327 MB in meno (57%)** | circa il 30% in meno |

È un solo computer con le sue schede: i tuoi numeri saranno diversi. Nel conto ci sono anche le altre estensioni, che Cartavelina tiene spente mentre è accesa (qui 7 su 9). Il consumo di processore è stato misurato con la versione precedente, che riapriva meno spesso le app senza novità. Il processore cambia molto da un minuto all'altro: prendilo come indicazione. Risparmi di più con siti pesanti e molte schede, poco con siti già piccoli.

## Come si usa

L'alleggerimento automatico aspetta almeno cinque minuti dal primo indirizzo web di una scheda nuova. Poi la scheda diventa leggera quando passi a un'altra o dopo un minuto che non la tocchi, anche se ce l'hai davanti. Quando riapri il sito vero da una copia leggera, queste regole valgono subito. Nelle Impostazioni puoi cambiare il tempo di inattività ed escludere siti.

- **Apri il sito vero**, in alto nella pagina leggera, riporta il sito.
- **(3)** davanti al titolo della scheda vuol dire tre novità. **Letto** le segna come viste.
- L'icona di Cartavelina apre il pannello: quanto stai risparmiando, le schede, e perché una è rimasta normale.
- **Mai per questo sito** lascia un sito sempre normale; se in quel momento è leggero, si riapre subito. Lo ritrovi in Impostazioni.
- **Spegni Cartavelina** riapre tutti i siti veri. **Riaccendi** torna come prima.

## Ogni quanto si aggiornano

Il giro parte ogni minuto e legge una scheda alla volta.

- I siti il cui testo è già nella pagina si leggono ogni minuto.
- Gmail, Yahoo Mail e Aruba hanno un modo proprio di leggere l'elenco e la stessa grafica di posta. Tutti gli altri siti passano dallo stesso percorso generico.
- Anche le app si riaprono ogni minuto, entro il tempo a disposizione per ogni giro. Riaprirle consuma processore. Se la lettura fallisce, Cartavelina riprova più di rado.
- Quando apri una scheda leggera, si rilegge subito.

## Come si presenta la copia

Usa tutta la larghezza della finestra: i testi lunghi vanno su più colonne, i riquadri di un cruscotto diventano una riga di numeri, sezioni brevi e classifiche stanno affiancate.

## Le animazioni si riposano

Un'animazione senza fine nella pagina che hai davanti consuma processore anche se non la guardi. Se non tocchi mouse e tastiera per 30 secondi, o se passi a un altro programma, Cartavelina la ferma. Riparte appena muovi il mouse. Video, giochi e caricamenti in corso non vengono toccati. Si spegne dalle Impostazioni.

## Le altre estensioni

Anche le estensioni occupano memoria. Mentre Cartavelina è accesa tiene spente le altre, tranne quelle con la spunta nel pannello (Claude ce l'ha già in partenza). Si riaccendono quando spegni Cartavelina. Quelle che avevi spento tu restano spente. Prima di togliere Cartavelina spegnila dal pannello, altrimenti le altre vanno riaccese a mano da `chrome://extensions`.

## Quando una scheda resta normale

I siti esclusi, la scheda che stai usando, quelle con audio o una chiamata in corso, quelle con un messaggio in scrittura o un file scelto, le pagine di accesso. Se in un modulo hai lasciato del testo e passi ad altro, la scheda aspetta un minuto e il testo torna quando riapri il sito. Se l'accesso scade, torna il sito vero. Se una pagina non si lascia alleggerire, Cartavelina riprova dopo 10 minuti.

## Limiti

- Nella pagina leggera si legge soltanto: per scrivere o premere pulsanti serve il sito vero.
- Gmail mostra solo i messaggi non letti.
- Non arrivano notifiche o suoni dai siti leggeri.
- Una riga nuova conta come novità solo se c'è ancora alla lettura dopo: compare quindi circa un minuto più tardi. Sulle pagine che rimescolano il contenuto servono una o due letture in più, e ogni tanto una riga rimescolata può ancora sfuggire. Posta e cruscotti non aspettano.
- Il risparmio scritto nel pannello è una stima, tarata su 13 siti. L'errore medio è 25 MB per sito.

## Installazione

1. Scarica questa cartella.
2. Apri `chrome://extensions` e attiva la modalità sviluppatore.
3. Scegli "Carica estensione non pacchettizzata" e indica la cartella `extension/`.

Serve Chrome 121 o più recente.

## Come aggiornare

Cartavelina non ti avvisa quando esce una versione nuova: controlla ogni tanto questa pagina. Il numero della tua versione è in `chrome://extensions`.

1. Scarica di nuovo il progetto e sostituisci i file **nella stessa cartella** di prima. Se hai usato `git clone`, basta `git pull`.
2. Aspetta qualche minuto: Cartavelina si accorge dei file nuovi, si ricarica da sola e riapre le copie leggere.
3. Controlla in `chrome://extensions` che il numero sia cambiato. Se è rimasto quello vecchio, premi il pulsante di ricarica di Cartavelina in quella pagina.

Non rimuovere l'estensione per aggiornarla: perderesti le impostazioni.

## Privacy

Testo completo: [PRIVACY.md](PRIVACY.md).

Non c'è nessun server. Il testo delle pagine e i moduli restano nella memoria del browser e non vengono scritti su disco. Password, codici e carte non vengono mai raccolti. Su disco restano le impostazioni, l'elenco delle copie aperte (indirizzo, titolo, posizione), impronte illeggibili per riconoscere le novità e un breve diario tecnico con i soli nomi dei siti.

## Prove

`node e2e/verify-*.js` (uno alla volta) e `node e2e/long-refresh.js` per la prova lunga a tempo reale. Servono Chrome e Linux; ogni prova usa un profilo temporaneo.

C'è anche un programma facoltativo in Rust per Linux, che sospende le schede inattive: vedi [docs/design.md](docs/design.md).

## Licenza

[MIT](LICENSE)
