# Mail Cat — avanzamento della classificazione, 24 dicembre 2026

**9 attività chiuse e 1 aperta.** Due delle nove si chiudono con una misura che
sconsiglia la modifica. Il conteggio
assegna lo stesso peso alle dieci voci del piano. Le attività hanno costi
diversi, quindi il conteggio non stima il tempo di sviluppo restante.

| Priorità | Attività | Stato | Risultato o passo mancante |
|---|---|---|---|
| P0 | Valutazione temporale | Completata | Fino a quattro periodi di prova in ordine di ricezione, con il passato come unico addestramento. |
| P0 | Sincronizzare embedding e classificazione | Completata | Agiscono solo i messaggi annunciati come nuovi. Ricostruire l'indice o scaricare il corpo di posta già presente non genera azioni. |
| P0 | Confrontare i prefissi E5 | Completata | Su 18.836 messaggi `query:` non dà un vantaggio stabile e aumenta gli errori a pari soglia. Resta `passage:`, nessuna reindicizzazione. |
| P1 | Distinguere i negativi espliciti e impliciti | Chiusa dopo misura | Rifiuti e annullamenti sono espliciti. Far pesare meno un'etichetta assente non migliora il risultato a pari precisione. |
| P1 | Calibrare le soglie per etichetta | Completata | Su richiesta, selezione sul passato e verifica sul periodo più recente. Salvataggio dopo conferma. |
| P1 | Controllare l'affidabilità di ogni azione | Completata | Un'etichetta tolta da 2 delle ultime 5 mail etichettate da sola va in pausa e viene solo suggerita. Le regole sul singolo messaggio non convengono. |
| P2 | Apprendere regole leggibili | Completata | Ogni suggerimento mostra i motivi. Mittente, lista ed etichette abbinate si possono spegnere e riattivare. Le regole composte restano fuori. |
| P2 | Fusione adattiva | Completata | Ogni etichetta può assegnare ai vicini il 20%, 40% o 60%. La calibrazione si avvia su richiesta. |
| P2 | Memoria recente e storica | Chiusa dopo misura | Il decadimento guadagna poco e solo con aggiornamenti frequenti. Da rivedere se cambiano i dati. |
| P3 | Categorie generali al primo avvio | Aperta | Proporre categorie iniziali anche in assenza di uno storico personale. |

## Risultati aggiuntivi

Mail Cat apprende le coppie di etichette scelte insieme. Può suggerire
quella mancante dopo almeno cinque esempi, se l'associazione è abbastanza
forte. Le associazioni non attivano spostamenti. Una correzione aggiorna
anche la ricerca dei vicini. L'annullamento di un'etichetta automatica
vale come rifiuto anche quando il server deve ancora confermarne la rimozione.

## Misura degli errori, 24 dicembre 2026

Replay cronologico su una copia temporanea dell'archivio reale: 5 account,
18.836 messaggi, soglia 0,90. Sono usciti solo numeri e la copia è stata cancellata.

- **Errori:** 155 assegnazioni su 8.479 (precisione 0,9817). In 67 casi il
  messaggio non ha etichette, quindi può anche essere posta mai etichettata.
  Parole e vicini di solito concordano anche quando sbagliano.
- **Astensione sul singolo messaggio: scartata.** Nessuna regola provata su
  vicini, parole, accordo o distacco dalla seconda etichetta conviene. Quella
  che evita più errori ne toglie 19 e perde 357 assegnazioni corrette.
- **Riaddestramento:** aggiornando il modello dieci volte per blocco il richiamo
  sale da 0,713 a 0,871 (precisione 0,9836). `mc labels eval` aggiorna una volta
  sola per blocco: è quindi più severo dell'app, che impara di continuo.
- **Etichetta assente meno pesante (0,5 o 0,3): scartata.** A pari precisione il
  richiamo cambia meno di un punto, salvo perderne fino a 4 a precisione 0,99
  con il riaddestramento raro. Equivale quasi solo ad abbassare la soglia.
- **Memoria recente (metà vita di 365, 180 o 90 giorni): scartata per ora.** A
  365 giorni e pari precisione guadagna tra 0,9 e 2,5 punti di richiamo con il
  riaddestramento frequente, ma ne perde tra 1,6 e 4 con quello raro. Il guadagno
  non giustifica conteggi datati nel database. Da rivedere se cambiano i dati.
- **Freno per etichetta: utile.** Fermare un'etichetta dopo 2 errori negli ultimi
  5 evita 34 errori su 170 e perde 37 assegnazioni corrette (riaddestramento
  frequente), oppure 53 su 155 e 41 (raro). La misura considera errore anche
  un messaggio con altre etichette: nell'app contano solo le correzioni
  dell'utente, quindi l'effetto reale può essere minore.

Si ripete con il test ignorato `errors::explain`, solo su una copia. Le varianti
di apprendimento erano un esperimento e non sono nel codice.

## Come interpretare le verifiche

I test simulano anche pochi esempi, vettori mancanti, cambiamenti nelle
preferenze e passaggio da SQLite 16 a 17. La valutazione usa le etichette
attuali e fino a 2.000 email senza etichetta. Non ricostruisce il momento
esatto di ogni scelta e non misura le proposte basate sulle coppie o su mittente e List-ID.
Per stimare il beneficio reale servono prove su archivi diversi per lingua,
dimensione e abitudini. Dopo un cambio di modello o di gruppo è opportuno
ripetere la calibrazione.

La [guida della CLI](mc-labels-cli.md#calibrating-the-blend-for-one-label)
descrive criteri e comandi. La [revisione del 23 dicembre](classificazione-revisione-2026-12-23.md)
indica come verificare che una reindicizzazione non generi azioni sullo storico.
Il test del rifiuto durante l’attesa del vettore è già presente.

[Piano tecnico originale del 17 dicembre](superpowers/plans/2026-12-17-classificazione-email.md)
