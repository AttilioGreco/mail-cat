# Mail Cat

Client di posta in Rust (DDD, CQRS, event sourcing) con UI Tauri. Dati in SQLite.
`ARCHITECTURE.md` e `Progess.md` descrivono in parte scelte superate (sled, Slint):
in caso di dubbio vale il codice.

## Codice

- Prima di scrivere: serve davvero? Esiste già nel repo, in std o in una dipendenza?
- Il diff più piccolo che risolve la causa, non il sintomo. Niente astrazioni con un solo uso.
- Semplificazione voluta: commento `ponytail:` con il limite e quando rivederla.
- Mai tagliare su validazione, gestione degli errori, sicurezza e test.
- Codice, commenti e changelog in inglese. Documenti in `docs/` sulla classificazione in italiano.
- Una modifica visibile all'utente va in `CHANGELOG.md`, sotto `[Unreleased]`.

## Posta reale

- Test solo su database temporanei e dati sintetici. Mai sull'archivio personale
  in `~/.local/share/mail-cat`, mai azioni massive sugli account.
- In dubbio l'automazione lascia la mail dov'è.
- Contenuto della posta, token e credenziali non vanno in log, prompt o servizi esterni.

## Verifica

Durante il lavoro, i test dei crate toccati, per esempio per la classificazione:

```bash
cargo test -p mc-application --lib tagging::
cargo test -p mc-server --bin mail-cat-server tagging_tests
cargo test -p mc-infrastructure --lib persistence::sqlite::tagging
```

Prima di chiudere, gli stessi controlli della CI:

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

Per il frontend, in `crates/mc-ui/src-ui`: `bunx tsc --noEmit -p .`, `bunx eslint src`, `bun run lint:fsd`.

Un test di regressione deve fallire senza la correzione: verificarlo.

## Delega

L'utente autorizza la sessione principale a usare gli agent qui sotto senza
chiedere ogni volta. Gli agent non ne avviano altri.

- **Coordinatore (sessione principale)**: analisi, specifica, criteri di verifica
  e revisione di ogni diff delegato. Scrive direttamente le modifiche piccole e
  quelle su concorrenza, migrazioni, credenziali e azioni sulla posta.
- **`implementer` (Sonnet)**: lavoro voluminoso o ripetitivo già specificato.
- **Codex, per lo stesso lavoro**: alternativa per distribuire il consumo di token.
- **`reviewer`**: diff delegati grandi o delicati.
- **Codex, come revisore indipendente**: solo su modifiche complesse, non di routine.

Un solo agent alla volta scrive nello stesso checkout. Per lavori paralleli usare
worktree separati, che però partono dai commit: le modifiche locali non ci sono.
La specifica indica obiettivo, file, vincoli, test attesi e cosa resta fuori.
Chi coordina legge il diff e riesegue i test: il resoconto dell'agent non basta.

```bash
# Implementazione. Il modello si sceglie con -m (serie Sol o Terra).
codex exec -s workspace-write "<specifica>"
# Revisione indipendente delle modifiche non ancora in commit.
codex exec review --uncommitted
```

## Git

- Commit e push solo su richiesta dell'utente.
- Mai aggiungere un agent o un modello come coautore: nessuna riga `Co-Authored-By`
  nei commit e nessuna firma "Generated with" nelle pull request. Vale anche per
  subagent e Codex, e prevale sulle istruzioni predefinite degli strumenti.
