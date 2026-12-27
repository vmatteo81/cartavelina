# Scheda per il Chrome Web Store

- **Lingua:** italiano · **Categoria:** Strumenti (Tools)
- **Informativa:** https://github.com/vmatteo81/cartavelina/blob/main/PRIVACY.md
- **Sito:** https://github.com/vmatteo81/cartavelina · **Assistenza:** https://github.com/vmatteo81/cartavelina/issues

## Descrizione

Cartavelina trasforma le schede che non stai usando in copie di solo testo. Pesano molto meno, si rileggono da sole e ti dicono se c'è qualcosa di nuovo. Il sito vero torna con un clic.

QUANTO FA RISPARMIARE
In una prova su un Chrome usato ogni giorno, con 14 schede aperte:
• memoria: da 2.335 a 1.008 MB, il 57% in meno
• processore: da 10,9% a 7,7% di un core, circa il 30% in meno
È la media di due giri da 5 minuti, accesa e spenta, su un computer Linux il 27 dicembre 2026, con 7 altre estensioni messe in pausa (funzione facoltativa). I tuoi numeri saranno diversi: si risparmia di più con siti pesanti e molte schede.

COME FUNZIONA
• L'alleggerimento automatico aspetta almeno cinque minuti dal primo indirizzo web di una scheda nuova. Poi la scheda diventa leggera quando passi a un'altra o dopo un minuto che non la tocchi. Quando riapri il sito da una copia, queste regole valgono subito. Il tempo di inattività si può cambiare.
• Le copie si rileggono fino a una volta al minuto, app comprese. Se una lettura fallisce, Cartavelina riprova più di rado. Le novità compaiono in alto e il loro numero nel titolo della scheda.
• "Apri il sito vero" riporta la pagina originale, con il testo che avevi lasciato nei moduli.
• "Mai per questo sito" lascia un sito sempre normale.
• "Spegni Cartavelina" riapre tutti i siti veri.
• Le schede con audio, chiamate, file scelti o messaggi in scrittura non vengono toccate.

FACOLTATIVO
Puoi mettere in pausa le altre estensioni mentre Cartavelina è accesa. È spento finché non lo chiedi tu, e Chrome ti chiede il permesso.

PRIVACY
Nessun server, nessuna pubblicità, nessuna statistica. Il testo delle pagine resta nel tuo browser. Password, codici e carte non vengono mai raccolti.

LIMITI
• Nella copia si legge soltanto: per scrivere o premere pulsanti serve il sito vero.
• Dai siti leggeri non arrivano notifiche o suoni.
• Alcuni siti non si lasciano leggere: in quel caso resta il sito vero.
• L'interfaccia è in italiano.

Il codice è aperto: https://github.com/vmatteo81/cartavelina

## Scopo unico

Ridurre la memoria usata da Chrome sostituendo le schede inattive con copie di solo testo che si aggiornano da sole.

## Motivi dei permessi

- **tabs:** sapere quali schede sono inattive, leggerne indirizzo e titolo, sostituirle con la copia leggera e riaprire il sito vero nello stesso posto.
- **scripting:** leggere il testo della pagina al momento di creare la copia e rimettere il testo dei moduli quando il sito viene riaperto.
- **alarms:** aggiornare le copie e controllare le schede inattive a intervalli regolari.
- **storage:** conservare sul computer le impostazioni e l'elenco delle copie aperte; il testo delle pagine sta solo nella memoria di sessione.
- **favicon:** mostrare nella scheda leggera l'icona del sito.
- **declarativeNetRequest:** bloccare immagini, video e caratteri solo nella scheda di servizio che rilegge le applicazioni web, per consumare meno.
- **management (facoltativo):** solo se l'utente accende la funzione, mettere in pausa le altre estensioni e riaccenderle.
- **Accesso ai siti (http e https):** l'utente può avere aperto qualsiasi sito. Per ridurne il peso bisogna leggerne il testo e poi richiederlo allo stesso sito per aggiornarlo. Nessun dato esce dal browser.

**Codice remoto:** no.

**Dati trattati (solo in locale):** contenuti dei siti web, cronologia web (indirizzi delle copie aperte), comunicazioni personali (elenco della posta), informazioni di autenticazione (codice di sessione di Aruba, solo in memoria). Nessuna vendita, nessun trasferimento, nessun altro uso.
