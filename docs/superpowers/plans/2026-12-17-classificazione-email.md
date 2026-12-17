# Mail Cat — come riprendere il lavoro sulla classificazione

17 dicembre 2026 · Piano tecnico per la prossima sessione

**Partire da un test con embedding ritardato e rifiuto dell’utente.** Il rischio principale è che un messaggio lasci la posta in arrivo sulla base di informazioni già superate. I tre interventi seguenti sono proposte da implementare. Lo [stato delle dieci attività](../../classificazione-avanzamento.md) e la [guida alla calibrazione](../../mc-labels-cli.md) descrivono il lavoro già svolto.

## Punto di partenza

Le correzioni aggiornano i conteggi e invalidano la cache dei vicini. Le associazioni tra etichette alimentano solo i suggerimenti. La calibrazione su richiesta confronta pesi dei vettori del 20%, 40% e 60% per etichetta e gruppo. Il valore iniziale è 40%. Senza vicini utilizzabili il punteggio deriva dalle parole. La migrazione SQLite 17 salva i pesi, mentre la versione 4 dell’addestramento ricostruisce i conteggi delle associazioni.

Il codice è nella directory [services/tagging](../../../crates/mc-application/src/services/tagging) e nel [servizio principale](../../../crates/mc-application/src/services/tagging.rs). Prima di iniziare controllare `git status --short`. Nella sessione precedente erano presenti anche modifiche al tema dell’interfaccia, indipendenti dal classificatore.

## 1. P0 — Coordinare arrivo, vettore e azione

### Il problema

In `tagging.rs`, `on_event` sveglia il worker su `MessageReceived` e `MessageBodyFetched`, poi `consider` può chiamare subito `queue_auto`. In `vectors.rs`, `embed_next` salva il vettore e aggiorna l’indice senza richiamare la decisione. Inoltre `still_wanted` verifica che la modalità sia ancora automatica, ma una modifica da “Applica e archivia” ad “Applica” può lasciare in coda il vecchio piano di archiviazione.

### Disegno proposto

Separare il calcolo dei punteggi dall’esecuzione. Mostrare subito i suggerimenti disponibili. Solo il servizio applicativo può trasformare un risultato in un comando al provider.

| Stato al momento della decisione | Comportamento proposto |
|---|---|
| Embedding disabilitati | Usare Bayes rispettando la modalità scelta. Nessuna attesa o attivazione del modello. |
| Corpo o vettore ancora in arrivo | Mostrare suggerimenti provvisori e sospendere l’azione. |
| Vettore del modello corrente pronto | Rileggere messaggio, scelte e soglie. Ricalcolare con entrambi i segnali. |
| Vettore pronto senza vicini utili | Usare il percorso Bayes con i relativi controlli di affidabilità. |
| Errore o attesa scaduta | Lasciare il messaggio visibile e mantenere i suggerimenti. Misurare quante azioni si perdono. |
| Rifiuto, annullamento, etichetta presente o messaggio non più idoneo | Cancellare la decisione pendente per quella coppia messaggio/etichetta. |

1. Registrare solo i messaggi recenti candidati all’automazione, prima di svegliare il worker. Controllare subito se il vettore esiste già, per coprire il caso in cui sia pronto prima della registrazione. Conservare il limite attuale di 14 giorni.
2. Dopo `put_vectors` e `index.add`, notificare gli ID completati e la versione del modello. Riprendere solo gli ID pendenti. Il recupero dello storico non deve attivare applicazioni in massa. Evitare di richiamare l’intero gestore di arrivo.
3. Accorpare gli eventi duplicati per messaggio e tenere un solo lavoro attivo per coppia messaggio/etichetta. Iniziare con una coda in memoria e scadenza configurabile nei test. Al riavvio rinunciare alle operazioni pendenti. Se serve recuperarle, persistere solo gli ID eleggibili con scadenza, mai ricostruirli da tutto l’archivio.
4. Subito prima di `record_auto`, sostituire `still_wanted` con una funzione che restituisca un piano aggiornato oppure nessuna azione. Controllare gruppo, modello, addestramento, età, cartella, modalità esatta, soglia, peso, rifiuti, assegnazioni già registrate e supporto alle etichette. Ricalcolare anche `Placement`. Mantenere la registrazione prima del comando e la compensazione in caso di errore.
5. Se l’utente disattiva gli embedding o cambia modello, invalidare i lavori precedenti. Nessuna attesa deve bloccare la sincronizzazione o trattenere un lock durante inferenza e rete.

**Primo test di integrazione.** In [embeddings.rs](../../../crates/mc-server/src/tagging_tests/embeddings.rs) estendere il modello fittizio con una barriera controllabile. Usare un mittente molto indicativo e un corpo semanticamente contrario. Bloccare il vettore, pubblicare arrivo e corpo, verificare zero comandi, rifiutare l’etichetta e liberare il worker. Attendere la conferma di elaborazione e verificare zero comandi e rifiuto conservato. Ripetere con segnali concordi ed eventi doppi aspettandosi una sola applicazione. Coprire anche cambio di modalità in coda, errore, scadenza, embedding disattivati e recupero massivo. Evitare attese arbitrarie nei test.

## 2. P0 — Confrontare i prefissi E5

Il [catalogo](../../../crates/mc-infrastructure/src/embedding/catalog.rs) distingue `Document` e `Query`. Oggi il worker usa `Document`. L’ipotesi da verificare è che un prefisso simmetrico migliori il confronto email-email.

- Aggiungere una prova offline esplicita. Generare in memoria due serie di vettori con `passage:` su entrambi i lati e `query:` su entrambi i lati. Mantenere identici modello, revisione, testo, normalizzazione, campione e intervalli temporali. Rispettare il consenso locale.
- Riutilizzare `eval.rs` e l’indice esatto. Confrontare prima a peso fisso 60/40, poi con calibrazione separata. Registrare precisione, richiamo, falsi positivi, copertura, tempo e memoria per etichetta e gruppo. Confrontare anche la media per utente per evitare che una casella grande domini il risultato.
- Separare messaggi di conversazioni già note e conversazioni nuove. Controllare lingue diverse, etichette rare e posta automatica. Per HDBSCAN valutare separatamente coerenza dei gruppi e accettazione delle proposte.
- Non sovrascrivere `tag_vectors` durante la prova. Oggi la chiave è il messaggio. Se servono due rappresentazioni permanenti, versionare modello, prefisso e preparazione del testo nella chiave di cache e nell’indice. Pianificare ricostruzione e spazio disco prima della migrazione.

**Criterio di decisione.** Adottare il nuovo prefisso solo con un vantaggio ripetibile su più archivi a parità di precisione, verificando anche le regressioni per account. In caso di risultati incerti conservare la configurazione corrente.

## 3. P1 — Decidere quando astenersi

Introdurre in `tagging/decision.rs` una funzione pura che riceva punteggi separati, disponibilità e accordo dei vicini, impostazioni, stato del messaggio e feedback esplicito. Restituire una decisione con motivazione, ad esempio `Wait`, `Skip`, `Suggest`, `Apply` o `ApplyArchive`. Usare la stessa funzione per l’arrivo e la verifica finale. Tenere distinte le operazioni massive richieste esplicitamente dall’utente.

La decisione segue questo ordine di precedenza.

1. Rifiuto esplicito o azione già eseguita → nessun comando.
2. Segnale necessario ancora in arrivo → attesa limitata.
3. Disaccordo marcato o supporto debole → solo suggerimento se supera la soglia prevista. Una coppia di etichette da sola non autorizza mai un’azione.
4. Modalità e soglia soddisfatte → applicazione consentita. Per archiviare verificare di nuovo Inbox e autorizzazione. Evitare di cambiare silenziosamente le scelte manuali.

Partire con regole verificabili e registrare localmente motivi e conteggi aggregati, senza contenuto dei messaggi. Valutare in simulazione quante applicazioni errate si evitano, quante corrette si perdono e quante email vengono archiviate erroneamente ogni mille decisioni. Distinguere i rifiuti espliciti dalle etichette semplicemente assenti. Solo dopo aver raccolto abbastanza esiti affidabili valutare un modello di astensione appreso.

## Verifica prima di chiudere ogni intervento

```bash
cargo test -p mc-application --lib tagging::
cargo test -p mc-server --bin mail-cat-server tagging_tests
cargo test -p mc-infrastructure --lib persistence::sqlite::tagging
git diff --check
```

Usare database temporanei. Non avviare operazioni massive sull’archivio personale per validare i test. Aggiornare il resoconto solo dopo aver verificato i criteri del punto corrispondente.
