# Classificazione locale · revisione del 23 dicembre 2026

**Aggiornamento del 24 dicembre** — il test sulla reindicizzazione di un
messaggio di ieri è scritto e passa: zero comandi al provider. Il
confronto dei prefissi E5 è concluso: resta `passage:`. Prossimo passo: P1,
ridurre le azioni errate.

Riferimenti: [specifica del 31 ottobre](superpowers/specs/2026-10-31-auto-tagging-design.md),
[piano del 17 dicembre](superpowers/plans/2026-12-17-classificazione-email.md),
[stato delle dieci attività](classificazione-avanzamento.md) e
[guida di mc labels](mc-labels-cli.md). Questa revisione distingue il comportamento
del codice locale dalle proposte per le prossime release.

## Cosa c'è già

- Il servizio elabora localmente le etichette per gruppo di addestramento.
  Bayes usa i token, kNN considera fino a 15 vicini e HDBSCAN raggruppa
  messaggi per proporre nuove etichette. L'utente sceglie la modalità per etichetta.
  Le assegnazioni automatiche non confermate non diventano positivi.
- La calibrazione temporale prova pesi kNN del 20%, 40% e 60%. La selezione
  usa i periodi precedenti, poi il blocco più recente può invalidarla.
  Un rifiuto esplicito invalida anche la cache dei vicini.
- [plans e apply_auto](../crates/mc-application/src/services/tagging.rs)
  aspettano il vettore corrente quando il motore e l'indice sono attivi,
  poi rivalutano l'azione prima dell'esecuzione. Esistono già i test
  [rifiuto durante l'attesa ed eventi duplicati](../crates/mc-server/src/tagging_tests/embeddings.rs)
  e il [test del cambio di modalità in coda](../crates/mc-server/src/tagging_tests.rs).
- La specifica prevede il dispositivo in `mc-infrastructure`. Oggi solo la CPU
  è disponibile. La presenza di `Npu(VitisAi)` nel catalogo dichiara un'opzione futura.

## Modifiche locali del 23 dicembre

- Un mittente esatto o un List-ID coerente con almeno cinque esempi positivi
  può aggiungere un suggerimento medio. Il List-ID ha precedenza. Un conflitto
  nel campione o un rifiuto disattiva questa scorciatoia. Il classificatore
  ordinario rimane indipendente. La scorciatoia non autorizza azioni.
- Con una sola classe e senza riscontri specifici, il punteggio lessicale
  resta sotto 0,5. Con storico misto, indizi generici da soli non possono
  superare la frequenza di base o raggiungere confidenza alta. Soglie manuali
  più basse e vicini semantici possono comunque incidere.
- Il testo in predizione lessicale filtra citazioni e firme standard.
  Addestramento reversibile ed embedding esistenti restano invariati.
- Test di questa sessione: 304 superati e 1 ignorato in `mc-application --lib`,
  61 superati e 1 ignorato nei `tagging_tests` del server. I test su dati
  sintetici non misurano il miglioramento su archivi reali. Il comando
  `mc labels eval` non misura i suggerimenti da coppie o mittente/List-ID.

## Lavoro aperto in ordine di priorità

### P0 · Separare arrivi e ricostruzione dell'indice

Fatto il 24 dicembre in [arrivals.rs](../crates/mc-application/src/services/tagging/arrivals.rs).
Prima `embed_next` passava a `queue_auto` ogni messaggio vettorizzato degli
ultimi 14 giorni di posta, compresi quelli recuperati dallo storico.

- [x] Gli arrivi eleggibili sono registrati in memoria con gruppo e modello
  prima di controllare il vettore. Il worker riprende solo quelli. L'attesa
  dura al massimo 24 ore e termina con riavvio, cambio modello o embedding
  disattivati. Le azioni massive confermate usano un percorso separato.
- [x] Test su ricostruzione, cambio modello, riavvio, scadenza, rifiuto,
  eventi ripetuti e vettore già pronto.
- [x] Test sull'errore del modello durante l'attesa: nessuna azione, il
  suggerimento dalle parole resta.
- [x] `MessageBodyFetched` decide solo se completa un arrivo ancora in attesa.
  Aprire una mail recente o recuperarne il corpo non genera azioni.
- [x] Dopo una revisione indipendente: un arrivo durante il riaddestramento è
  deciso alla fine, la posta nuova passa davanti all'arretrato da vettorizzare
  e le 24 ore contano anche a portatile sospeso.
- Limiti accettati: dopo un errore del database l'arrivo resta in lista ma
  aspetta il prossimo evento utile. Attivare gli embedding annulla la seconda
  decisione di chi aspettava solo il corpo. Una mail senza testo non ha un
  vettore, quindi con gli embedding attivi non genera azioni.
- Da decidere: alla prima sincronizzazione di un account la posta degli ultimi
  14 giorni vale come arrivo e può essere etichettata o archiviata.
- Limite accettato: se il server si riavvia fra l'arrivo e il corpo, la mail
  resta in Inbox con il solo suggerimento.

### P0 · Confrontare i prefissi E5

Concluso il 24 dicembre: **resta `passage:`**. Misura su una copia locale di un
solo archivio (5 account, 18.836 messaggi, 70 etichette), poi cancellata.

| | `passage:` | `query:` |
|---|---|---|
| Precisione a soglia 0,90 (parole + vicini, 60/40) | 0,9817 | 0,9771 |
| Richiamo a soglia 0,90 | 0,7132 | 0,7240 |
| Assegnazioni errate a soglia 0,90 | 155 | 198 |
| Precisione a soglia 0,95 | 0,9877 | 0,9835 |
| Solo vicini, prima etichetta corretta | 0,8563 | 0,8674 |
| Solo vicini, media per account | 0,7838 | 0,7819 |
| Solo vicini, precisione media | 0,8042 | 0,8071 |

Con i soli vicini `query:` guadagna un punto, ma non nella media per account.
Nel punteggio combinato trova poco di più e sbaglia di più a pari soglia.
Cambiare il limite kNN da 0,80 a 0,75 o 0,85 sposta la prima etichetta di
`passage:` di 0,4 punti al massimo. La prova è ripetibile con
[prefixes.rs](../crates/mc-server/src/tagging_tests/prefixes.rs), ignorata di
default. Non copre la calibrazione, i modelli E5 più grandi o altri archivi.

### P1 · Ridurre le azioni errate

- [ ] Distinguere assenza di etichetta, altra etichetta e rifiuto esplicito.
  Valutare il peso dei messaggi senza decisione e il limite kNN di 0,8.
- [ ] Implementare una decisione motivata per messaggio, condivisa tra
  pianificazione ed esecuzione. Misurare precisione, richiamo, copertura e
  archiviazioni errate ogni mille decisioni, per gruppo e per etichetta.
  Riportare anche la media per utente. Verificare che un account grande
  non nasconda regressioni sulle caselle piccole.
- [ ] Aggiungere all'eval un confronto separato per coppie e regole ricorrenti.
  Verificare mittenti condivisi, mailing list, etichette rare e avvio a freddo.

### P2 e P3 · Regole e interazione

- [ ] Mostrare perché viene suggerita un'etichetta, consentire correzioni,
  disattivazione e modifica. Provare predicati composti solo dopo il confronto
  con le associazioni semplici. Riferimento: [EmFore, Microsoft Research](https://www.microsoft.com/en-us/research/publication/emfore-online-learning-of-email-folder-classification-rules/).
- [ ] Confrontare memoria recente e storica su cambi di abitudini e stagionalità.
  Valutare regressione logistica e richieste di feedback nei casi ambigui.
  Mantenere facoltative le categorie iniziali. Evitare regole specifiche per
  persone, domini o lingue. Nessuna telemetria del contenuto.

## Accelerazione hardware e reindicizzazione

Il flake separato `nix-ryzen-ai` gestisce XRT e il plugin di sistema.
Nessun binario AMD nelle release di Mail Cat. Il prototipo del 23 dicembre
usava il runtime AMD 1.9 e XRT precompilato, in un container con limite di
memoria bloccabile di 1 GiB. Su Gorgon Point, E5 Small quantizzato con
input sintetico fisso 1 × 256 ha restituito un coseno di 0,99383 sul primo
tensore rispetto alla CPU. Il profilo era misto. Questo dato non misura
velocità, qualità dopo il pooling o compatibilità del nuovo XRT da sorgente.
Nessun archivio personale è stato reindicizzato.

- [ ] Mantenere la CPU disponibile anche senza acceleratori. In
  [CatalogEmbedder::select](../crates/mc-infrastructure/src/embedding/mod.rs)
  confrontare anche il dispositivo, oggi la stessa specifica del modello
  causa il ritorno immediato. Collegare il provider in
  [onnx.rs](../crates/mc-infrastructure/src/embedding/onnx.rs). Esporre
  dispositivo richiesto, dispositivo effettivo e motivo del ripiego.
- [ ] Verificare l'inferenza su testi di lunghezze e lingue diverse, maschere,
  pooling e normalizzazione. Misurare avvio a freddo, consumo, memoria,
  messaggi al secondo e stabilità dei vicini. Separare cache di compilazione
  per runtime, dispositivo, forma e modello dalla versione semantica dei vettori.
- [ ] Dopo il test P0, provare la ricostruzione su una copia locale isolata.
  Interrompere e riprendere il lavoro senza duplicare azioni. Prima di
  sostituire l'indice confrontare copertura e qualità con la CPU.

I comandi di verifica e i criteri dettagliati sono nel [piano tecnico](superpowers/plans/2026-12-17-classificazione-email.md#verifica-prima-di-chiudere-ogni-intervento).
