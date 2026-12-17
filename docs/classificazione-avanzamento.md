# Mail Cat — avanzamento della classificazione, 17 dicembre 2026

**4 attività completate nel codice, 2 parziali e 4 aperte.** Il conteggio
assegna lo stesso peso alle dieci voci del piano. Le attività hanno costi
diversi, quindi il conteggio non stima il tempo di sviluppo restante.

| Priorità | Attività | Stato | Risultato o passo mancante |
|---|---|---|---|
| P0 | Valutazione temporale | Completata | Fino a quattro periodi di prova in ordine di ricezione, con il passato come unico addestramento. |
| P0 | Sincronizzare embedding e classificazione | Completata | Con gli embedding attivi l'azione attende il vettore. Ogni azione in coda viene ricalcolata subito prima di eseguirla. |
| P0 | Confrontare i prefissi E5 | Aperta | Confrontare `query:` e `passage:` sullo stesso campione senza alterare la ricerca semantica. |
| P1 | Distinguere i negativi espliciti e impliciti | Parziale | Rifiuti e annullamenti sono espliciti. Un'altra etichetta può ancora penalizzare quella mancante durante l'addestramento. |
| P1 | Calibrare le soglie per etichetta | Completata | Su richiesta, selezione sul passato e verifica sul periodo più recente. Salvataggio dopo conferma. |
| P1 | Controllare l'affidabilità di ogni azione | Parziale | La calibrazione può astenersi. Manca un controllo separato sul singolo messaggio prima dello spostamento. |
| P2 | Apprendere regole leggibili | Aperta | Tradurre scelte ricorrenti in regole modificabili su mittenti, oggetto e intestazioni. |
| P2 | Fusione adattiva | Completata | Ogni etichetta può assegnare ai vicini il 20%, 40% o 60%. La calibrazione si avvia su richiesta. |
| P2 | Memoria recente e storica | Aperta | Rilevare cambi di abitudine senza penalizzare le categorie stagionali. |
| P3 | Categorie generali al primo avvio | Aperta | Proporre categorie iniziali anche in assenza di uno storico personale. |

## Risultati aggiuntivi

Mail Cat apprende le coppie di etichette scelte insieme. Può suggerire
quella mancante dopo almeno cinque esempi, se l'associazione è abbastanza
forte. Le associazioni non attivano spostamenti. Una correzione aggiorna
anche la ricerca dei vicini. L'annullamento di un'etichetta automatica
vale come rifiuto anche quando il server deve ancora confermarne la rimozione.

## Come interpretare le verifiche

I test simulano anche pochi esempi, vettori mancanti, cambiamenti nelle
preferenze e passaggio da SQLite 16 a 17. La valutazione usa le etichette
attuali e fino a 2.000 email senza etichetta. Non ricostruisce il momento
esatto di ogni scelta e non misura le proposte basate sulle coppie.
Per stimare il beneficio reale servono prove su archivi diversi per lingua,
dimensione e abitudini. Dopo un cambio di modello o di gruppo è opportuno
ripetere la calibrazione.

La [guida della CLI](mc-labels-cli.md#calibrating-the-blend-for-one-label)
descrive criteri e comandi. Il prossimo intervento consigliato è coordinare
l'arrivo del vettore con la decisione automatica e verificare che un rifiuto
nel frattempo impedisca l'applicazione.

[Piano tecnico per la prossima sessione](superpowers/plans/2026-12-17-classificazione-email.md)
