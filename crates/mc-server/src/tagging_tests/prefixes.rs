//! Which E5 prefix finds better neighbours between messages: `passage:` on
//! both sides, as the backlog stores them, or `query:` on both sides.
//!
//! Not a regression test: run it by hand on a *copy* of a real database, which
//! it changes. It prints numbers only, never mail, names or labels.
//! `MC_REAL_DB=/path/to/copy MC_MODELS=/path/to/models`, see `measure`.

use std::collections::{HashMap, HashSet};

use mc_domain::{EmbedPurpose, Embedder, SourceFilter, TagSource, TaggingStore};
use mc_infrastructure::CatalogEmbedder;

use super::*;

const K: usize = 15;
const BLOCKS: usize = 5;
const UNLABELLED: usize = 2000;
type Vectors = HashMap<MessageId, Vec<f32>>;

/// As `embedding_text` of the service; `measure` checks they still agree.
fn text(s: &TagSource) -> Option<String> {
    let body: String = s.body.iter().flat_map(|b| b.chars()).take(1200).collect();
    let text = format!("{}\n{body}", s.subject);
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    (!text.is_empty()).then_some(text)
}

fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(a, b)| a * b).sum()
}

/// The subject without reply marks: mail of one conversation shares it.
fn thread(s: &TagSource) -> String {
    let mut t = s.subject.trim().to_lowercase();
    while let Some(rest) = ["re:", "r:", "fw:", "fwd:", "i:"]
        .iter()
        .find_map(|p| t.strip_prefix(p))
    {
        t = rest.trim().to_owned();
    }
    t
}

/// The embedded mail `eval` replays, oldest first.
async fn sample(store: &SqliteTaggingStore, accounts: &[AccountId]) -> Vec<TagSource> {
    let mut all = Vec::new();
    for (filter, newest_first, cap) in [
        (SourceFilter::Labelled, false, usize::MAX),
        (SourceFilter::Unlabelled, true, UNLABELLED),
    ] {
        let (mut cursor, mut taken) = (None, 0);
        while taken < cap {
            let limit = (cap - taken).min(500) as u32;
            let mut page = store
                .source_page(accounts, filter, cursor, newest_first, limit)
                .await
                .unwrap();
            let Some(last) = page.last() else { break };
            cursor = Some(last.id);
            taken += page.len();
            // Labels we put there ourselves are not the user's word.
            let ids: Vec<_> = page.iter().map(|s| s.id).collect();
            let ours = store.unconfirmed_labels(&ids).await.unwrap();
            for s in &mut page {
                if let Some(ours) = ours.get(&s.id) {
                    s.labels.retain(|l| !ours.contains(l));
                }
            }
            // As `eval`: nothing left of the user's, so nothing to learn from.
            all.extend(
                page.into_iter()
                    .filter(|s| filter != SourceFilter::Labelled || !s.labels.is_empty()),
            );
        }
    }
    all.sort_by_key(|s| (s.received_at, *s.id.as_uuid()));
    all
}

/// The `K` nearest earlier messages of each one after the first block, most
/// similar first, as (similarity, position). A block looks at those before it.
fn neighbours(mail: &[TagSource], v: &Vectors) -> Vec<Vec<(f32, usize)>> {
    let rows: Vec<&[f32]> = mail.iter().map(|s| v[&s.id].as_slice()).collect();
    let nearest = |i: usize| {
        let past = (i * BLOCKS / mail.len()..).find(|b| (b + 1) * mail.len() / BLOCKS > i);
        let past = past.unwrap_or_default() * mail.len() / BLOCKS;
        let mut near: Vec<_> = (0..past).map(|j| (dot(rows[i], rows[j]), j)).collect();
        near.sort_unstable_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
        near.truncate(K);
        near
    };
    let next = std::sync::atomic::AtomicUsize::new(0);
    let mut all = vec![Vec::new(); mail.len()];
    std::thread::scope(|scope| {
        let workers: Vec<_> = (0..8)
            .map(|_| {
                scope.spawn(|| {
                    std::iter::repeat_with(|| {
                        next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
                    })
                    .take_while(|i| *i < mail.len())
                    .map(|i| (i, nearest(i)))
                    .collect::<Vec<_>>()
                })
            })
            .collect();
        for (i, near) in workers.into_iter().flat_map(|w| w.join().unwrap()) {
            all[i] = near;
        }
    });
    all
}

/// The labels of those neighbours, as (label, share), best first. `floor`:
/// the similarity that counts as nothing.
fn shares(mail: &[TagSource], near: &[(f32, usize)], floor: f32) -> Vec<(String, f64)> {
    let (mut total, mut by_label) = (0.0, HashMap::<&str, f64>::new());
    for &(sim, j) in near {
        let labels = &mail[j].labels;
        let weight = f64::from(((sim - floor) / (1.0 - floor)).clamp(0.0, 1.0))
            * if labels.is_empty() { 0.3 } else { 1.0 };
        total += weight;
        for l in labels {
            *by_label.entry(l).or_default() += weight;
        }
    }
    let mut out: Vec<_> = by_label
        .into_iter()
        .filter(|_| total > 0.0)
        .map(|(l, w)| (l.to_owned(), w / total))
        .collect();
    out.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    out
}

/// Average precision over (message, label) guesses: 1 is a perfect ranking.
fn average_precision(mut guesses: Vec<(f64, bool)>, positives: usize) -> f64 {
    guesses.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    let (mut right, mut sum) = (0.0, 0.0);
    for (n, (_, ok)) in guesses.iter().enumerate() {
        if *ok {
            right += 1.0;
            sum += right / (n + 1) as f64;
        }
    }
    sum / positives.max(1) as f64
}

/// `cargo test -p mc-server --bin mail-cat-server prefixes -- --ignored --nocapture`,
/// with `--config 'profile.dev.package.mc-server.opt-level=3'` and the same for
/// mc-application, or the exact search takes minutes.
#[tokio::test]
#[ignore = "needs a copy of a real database and the real model"]
async fn measure() {
    let path = std::env::var("MC_REAL_DB").expect("MC_REAL_DB");
    let models = std::env::var("MC_MODELS").expect("MC_MODELS");
    let db = SqliteDb::open(std::path::Path::new(&path)).unwrap();
    let store = SqliteTaggingStore::new(db.clone());
    let repo = SqliteRepository::new(db.clone(), Arc::new(SqliteEventStore::new(db.clone())));
    let embedder = Arc::new(CatalogEmbedder::new(
        models.into(),
        Duration::from_secs(600),
    ));
    embedder.set_parallelism(4, 3);
    let model = embedder.model().to_string();
    // The copy an interrupted run left holds the `query:` vectors.
    let kept = std::env::var("MC_QUERY_DB")
        .ok()
        .map(|path| SqliteTaggingStore::new(SqliteDb::open(std::path::Path::new(&path)).unwrap()));
    let service = Service::new(
        SqliteTaggingStore::new(db.clone()),
        repo,
        Arc::new(Recording::default()),
    )
    .with_embedder(embedder.clone());
    service.set_embeddings(true).await.unwrap();

    for (n, scope) in store.scopes().await.unwrap().into_iter().enumerate() {
        let accounts = store.scope_accounts(scope).await.unwrap();
        let all = sample(&store, &accounts).await;
        let ids: Vec<_> = all.iter().map(|s| s.id).collect();
        let passage: Vectors = store
            .vectors(&model, &ids)
            .await
            .unwrap()
            .into_iter()
            .collect();
        let mail: Vec<_> = all
            .into_iter()
            .filter(|s| passage.contains_key(&s.id) && text(s).is_some())
            .collect();
        let labelled = mail.iter().filter(|s| !s.labels.is_empty()).count();
        eprintln!(
            "\n## gruppo {n}: {} account, {} messaggi, {labelled} etichettati",
            accounts.len(),
            mail.len()
        );
        if labelled < 50 {
            eprintln!("troppo pochi, saltato");
            continue;
        }

        // The stored vectors must be what the current text gives.
        let check: Vec<_> = mail.iter().step_by(mail.len().div_ceil(40)).collect();
        let texts = check.iter().filter_map(|s| text(s)).collect();
        let again = embedder.embed(texts, EmbedPurpose::Document).await.unwrap();
        let mut same: Vec<f32> = check
            .iter()
            .zip(&again)
            .map(|(s, v)| dot(v, &passage[&s.id]))
            .collect();
        same.sort_by(f32::total_cmp);
        eprintln!(
            "controllo passage salvati: coseno minimo {:.4}, mediano {:.4}",
            same[0],
            same[same.len() / 2]
        );

        let started = std::time::Instant::now();
        // Vectors kept from an interrupted run, else worked out now.
        let mut query = Vectors::new();
        if let Some(kept) = &kept {
            query.extend(kept.vectors(&model, &ids).await.unwrap());
        }
        let missing: Vec<_> = mail.iter().filter(|s| !query.contains_key(&s.id)).collect();
        eprintln!("query da calcolare: {}", missing.len());
        for part in missing.chunks(256) {
            let texts = part.iter().filter_map(|s| text(s)).collect();
            let vectors = embedder.embed(texts, EmbedPurpose::Query).await.unwrap();
            query.extend(part.iter().map(|s| s.id).zip(vectors));
        }
        eprintln!("query calcolati in {:.0?}", started.elapsed());

        // Fixed 60/40 blend, exactly as `mc labels eval`.
        let account = accounts[0];
        for (name, vectors) in [("passage", &passage), ("query", &query)] {
            let vectors: Vec<_> = vectors.iter().map(|(id, v)| (*id, v.clone())).collect();
            store.put_vectors(&model, &vectors).await.unwrap();
            let report = service.eval(account).await.unwrap();
            for i in [1, 3, 4] {
                let rows: Vec<_> = report.iter().map(|l| &l.rows[i]).collect();
                let held: u32 = report.iter().map(|l| l.held_out).sum();
                let flagged: u32 = rows.iter().map(|r| r.flagged).sum();
                let correct: u32 = rows.iter().map(|r| r.correct).sum();
                eprintln!(
                    "eval {name:<8} soglia {:.2}: precisione {:.4} richiamo {:.4} ({correct}/{flagged} di {held}, {} etichette)",
                    rows.first().map_or(0.0, |r| r.threshold),
                    f64::from(correct) / f64::from(flagged.max(1)),
                    f64::from(correct) / f64::from(held.max(1)),
                    report.len()
                );
            }
        }

        // Neighbours alone, each block against what came before it.
        let mut hits: Vec<Vec<Option<bool>>> = Vec::new();
        let (near_passage, near_query) = (neighbours(&mail, &passage), neighbours(&mail, &query));
        for (name, near, floor) in [
            ("passage", &near_passage, 0.8),
            ("query", &near_query, 0.8),
            ("passage", &near_passage, 0.75),
            ("query", &near_query, 0.75),
            ("passage", &near_passage, 0.85),
            ("query", &near_query, 0.85),
        ] {
            let mut top = vec![None; mail.len()];
            let mut guesses: [Vec<(f64, bool)>; 2] = Default::default();
            let mut positives = [0; 2];
            for b in 1..BLOCKS {
                let (past, end) = (b * mail.len() / BLOCKS, (b + 1) * mail.len() / BLOCKS);
                let known: HashSet<_> = mail[..past].iter().map(thread).collect();
                let labels: HashSet<&String> =
                    mail[..past].iter().flat_map(|s| &s.labels).collect();
                for i in past..end {
                    let seen = usize::from(known.contains(&thread(&mail[i])));
                    let found = shares(&mail, &near[i], floor);
                    let truth = &mail[i].labels;
                    positives[seen] += truth.iter().filter(|l| labels.contains(l)).count();
                    if truth.iter().any(|l| labels.contains(l)) {
                        top[i] = Some(found.first().is_some_and(|(l, _)| truth.contains(l)));
                    }
                    guesses[seen].extend(found.into_iter().map(|(l, s)| (s, truth.contains(&l))));
                }
            }
            let n = top.iter().flatten().count();
            let right = top.iter().flatten().filter(|ok| **ok).count();
            // Every account weighs the same, however large.
            let per_account: Vec<f64> = accounts
                .iter()
                .filter_map(|a| {
                    let of: Vec<bool> = mail
                        .iter()
                        .zip(&top)
                        .filter(|(s, _)| s.account_id == *a)
                        .filter_map(|(_, t)| *t)
                        .collect();
                    (of.len() >= 20)
                        .then(|| of.iter().filter(|ok| **ok).count() as f64 / of.len() as f64)
                })
                .collect();
            let all = average_precision(guesses.concat(), positives.iter().sum());
            let [new, old] = guesses;
            eprintln!(
                "vicini {name:<8} base {floor:.2}: prima etichetta {:.4} ({right}/{n}), media account {:.4} su {}, AP {all:.4}, AP oggetti nuovi {:.4}, noti {:.4}",
                right as f64 / n.max(1) as f64,
                per_account.iter().sum::<f64>() / per_account.len().max(1) as f64,
                per_account.len(),
                average_precision(new, positives[0]),
                average_precision(old, positives[1]),
            );
            hits.push(top);
        }
        let only = |a: usize, b: usize| {
            hits[a]
                .iter()
                .zip(&hits[b])
                .filter(|(a, b)| **a == Some(true) && **b == Some(false))
                .count()
        };
        eprintln!(
            "discordanti a pari base: solo passage {}, solo query {}",
            only(0, 1),
            only(1, 0)
        );

        for (name, v) in [("passage", &passage), ("query", &query)] {
            let mut sims: Vec<f32> = (0..4000)
                .map(|i| (i * 7919 % mail.len(), i * 104_729 % mail.len()))
                .filter(|(a, b)| a != b)
                .map(|(a, b)| dot(&v[&mail[a].id], &v[&mail[b].id]))
                .collect();
            sims.sort_by(f32::total_cmp);
            eprintln!(
                "somiglianza fra coppie a caso {name:<8}: mediana {:.3}, 95° {:.3}",
                sims[sims.len() / 2],
                sims[sims.len() * 95 / 100]
            );
        }
    }
}
