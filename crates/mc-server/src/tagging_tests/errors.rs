//! Why the classifier is wrong at 0.90, and what rules of abstention would do
//! about it, over the chronological replay of `mc labels eval`.
//!
//! Not a regression test: run it by hand on a *copy* of a real database. It
//! prints numbers only, never mail, names, labels or accounts.
//! `MC_REAL_DB=/path/to/copy cargo test -p mc-server --bin mail-cat-server
//! errors::explain -- --ignored --nocapture`

use std::collections::HashMap;

use mc_application::services::tagging::Observation;
use mc_domain::{ModelId, SourceFilter, TaggingStore};

use super::*;

const THRESHOLDS: [f64; 2] = [0.9, 0.95];
const BANDS: [&str; 6] = [
    "assente", "0-0,25", "0,25-0,5", "0,5-0,75", "0,75-0,9", ">=0,9",
];
const MIN_LABELLED: usize = 50;
/// An account needs this many assignments to get its own row.
const MIN_ASSIGNED: u32 = 50;

/// One held-out (message, label) pair, without any of the mail.
#[derive(Debug, Clone, Default)]
struct Pair {
    message: usize,
    account: usize,
    label: usize,
    positive: bool,
    block: usize,
    words: f64,
    knn: Option<f64>,
    score: f64,
    /// The best score of the other labels evaluated on the same message.
    rival: Option<f64>,
}

#[derive(Default)]
struct Data {
    pairs: Vec<Pair>,
    /// The labels each message really carries.
    messages: Vec<Vec<usize>>,
    labels: HashMap<String, usize>,
    accounts: HashMap<AccountId, usize>,
    last: Option<MessageId>,
}

impl Data {
    /// The replay hands over all the pairs of a message in a row.
    fn push(&mut self, o: Observation<'_>) {
        let labels = &mut self.labels;
        let mut id = |name: &str| {
            let next = labels.len();
            *labels.entry(name.to_owned()).or_insert(next)
        };
        if self.last != Some(o.source.id) {
            self.last = Some(o.source.id);
            self.messages
                .push(o.source.labels.iter().map(|l| id(l)).collect());
        }
        let label = id(o.label);
        let next = self.accounts.len();
        self.pairs.push(Pair {
            message: self.messages.len() - 1,
            account: *self.accounts.entry(o.source.account_id).or_insert(next),
            label,
            positive: o.positive,
            block: o.block,
            words: o.words,
            knn: o.knn,
            score: o.score,
            rival: None,
        });
    }
}

fn set_rivals(pairs: &mut [Pair]) {
    for of_message in pairs.chunk_by_mut(|a, b| a.message == b.message) {
        let scores: Vec<f64> = of_message.iter().map(|p| p.score).collect();
        for (i, pair) in of_message.iter_mut().enumerate() {
            pair.rival = scores
                .iter()
                .enumerate()
                .filter(|(j, _)| *j != i)
                .map(|(_, s)| *s)
                .reduce(f64::max);
        }
    }
}

/// When to keep a suggestion that passed the threshold.
#[derive(Debug, Clone, Copy)]
enum Rule {
    None,
    KnnPresent,
    /// The flag: keep when there are no neighbours.
    KnnAtLeast(f64, bool),
    WordsAtLeast(f64),
    /// Words and neighbours no further apart; kept without neighbours.
    Agree(f64),
    /// Ahead of the second label; kept when only one was evaluated.
    Margin(f64),
}

impl Rule {
    fn keeps(self, p: &Pair) -> bool {
        match self {
            Self::None => true,
            Self::KnnPresent => p.knn.is_some(),
            Self::KnnAtLeast(t, absent) => p.knn.map_or(absent, |k| k >= t),
            Self::WordsAtLeast(t) => p.words >= t,
            Self::Agree(d) => p.knn.is_none_or(|k| (p.words - k).abs() <= d),
            Self::Margin(m) => p.rival.is_none_or(|r| p.score - r >= m),
        }
    }

    fn name(self) -> String {
        match self {
            Self::None => "nessuna".into(),
            Self::KnnPresent => "knn presente".into(),
            Self::KnnAtLeast(t, false) => format!("knn>={t} (assente: no)"),
            Self::KnnAtLeast(t, true) => format!("knn>={t} (assente: sì)"),
            Self::WordsAtLeast(t) => format!("words>={t}"),
            Self::Agree(d) => format!("|words-knn|<={d}"),
            Self::Margin(m) => format!("margine>={m}"),
        }
    }
}

fn rules() -> Vec<Rule> {
    let knn = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8];
    [Rule::None, Rule::KnnPresent]
        .into_iter()
        .chain(knn.map(|t| Rule::KnnAtLeast(t, false)))
        .chain(knn.map(|t| Rule::KnnAtLeast(t, true)))
        .chain([0.5, 0.7, 0.9].map(Rule::WordsAtLeast))
        .chain([0.2, 0.3, 0.5].map(Rule::Agree))
        .chain([0.05, 0.1, 0.2].map(Rule::Margin))
        .collect()
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
struct Tally {
    assigned: u32,
    correct: u32,
    positives: u32,
}

impl Tally {
    fn wrong(self) -> u32 {
        self.assigned - self.correct
    }

    fn precision(self) -> f64 {
        f64::from(self.correct) / f64::from(self.assigned.max(1))
    }

    fn recall(self) -> f64 {
        f64::from(self.correct) / f64::from(self.positives.max(1))
    }
}

fn tally<'a>(pairs: impl IntoIterator<Item = &'a Pair>, threshold: f64, rule: Rule) -> Tally {
    let mut t = Tally::default();
    for p in pairs {
        t.positives += u32::from(p.positive);
        if p.score >= threshold && rule.keeps(p) {
            t.assigned += 1;
            t.correct += u32::from(p.positive);
        }
    }
    t
}

fn band(x: Option<f64>) -> usize {
    match x {
        None => 0,
        Some(x) => {
            1 + [0.25, 0.5, 0.75, 0.9]
                .iter()
                .filter(|&&edge| x >= edge)
                .count()
        }
    }
}

/// Where the errors and the misses at 0.90 come from. The arrays of two are
/// (message with no other label, message with other labels).
#[derive(Debug, Default, PartialEq)]
struct Breakdown {
    wrong: [u32; 2],
    wrong_knn: [u32; 6],
    right_knn: [u32; 6],
    /// Errors that words and neighbours both vouch for.
    forgotten: [u32; 2],
    missed: [u32; 2],
    missed_words: [u32; 6],
    missed_knn: [u32; 6],
}

fn breakdown(data: &Data) -> Breakdown {
    let mut b = Breakdown::default();
    for p in &data.pairs {
        let others = usize::from(data.messages[p.message].iter().any(|&l| l != p.label));
        match (p.score >= THRESHOLDS[0], p.positive) {
            (true, true) => b.right_knn[band(p.knn)] += 1,
            (true, false) => {
                b.wrong[others] += 1;
                b.wrong_knn[band(p.knn)] += 1;
                if p.words >= 0.95 && p.knn.is_some_and(|k| k >= 0.9) {
                    b.forgotten[others] += 1;
                }
            }
            (false, true) => {
                b.missed[others] += 1;
                b.missed_words[band(Some(p.words))] += 1;
                b.missed_knn[band(p.knn)] += 1;
            }
            (false, false) => {}
        }
    }
    b
}

#[derive(Debug, Clone, PartialEq)]
struct LabelErrors {
    label: usize,
    assigned: u32,
    wrong: u32,
    /// The label most often on the wrongly labelled messages, and on how many.
    confused: Option<(usize, u32)>,
}

/// Every label of the scope, most errors at 0.90 first.
fn label_errors(data: &Data) -> Vec<LabelErrors> {
    let mut all: Vec<_> = (0..data.labels.len())
        .map(|label| {
            let mut t = Tally::default();
            let mut with = HashMap::<usize, u32>::new();
            for p in data.pairs.iter().filter(|p| p.label == label) {
                if p.score >= THRESHOLDS[0] {
                    t.assigned += 1;
                    t.correct += u32::from(p.positive);
                    if !p.positive {
                        for &other in &data.messages[p.message] {
                            *with.entry(other).or_default() += 1;
                        }
                    }
                }
            }
            LabelErrors {
                label,
                assigned: t.assigned,
                wrong: t.wrong(),
                confused: with
                    .into_iter()
                    .max_by_key(|&(l, n)| (n, std::cmp::Reverse(l))),
            }
        })
        .collect();
    all.sort_by_key(|l| (std::cmp::Reverse(l.wrong), l.label));
    all
}

fn print(data: &Data) {
    let pairs = &data.pairs;

    eprintln!("\na. totali");
    eprintln!("soglia  assegnate  corrette   errate  positive");
    for threshold in THRESHOLDS {
        let t = tally(pairs, threshold, Rule::None);
        eprintln!(
            "{threshold:<6.2} {:>10} {:>9} {:>8} {:>9}",
            t.assigned,
            t.correct,
            t.wrong(),
            t.positives
        );
    }

    let b = breakdown(data);
    eprintln!("\nb. errate a 0,90");
    eprintln!(
        "messaggio senza etichette {}, con altre {}",
        b.wrong[0], b.wrong[1]
    );
    eprintln!("knn        errate  corrette");
    for (i, name) in BANDS.iter().enumerate() {
        eprintln!("{name:<9} {:>7} {:>9}", b.wrong_knn[i], b.right_knn[i]);
    }

    eprintln!("\nc. forse dimenticate (errate con words>=0,95 e knn>=0,9)");
    eprintln!(
        "senza etichette {}, con altre {}",
        b.forgotten[0], b.forgotten[1]
    );

    eprintln!("\nd. etichette con più errori a 0,90");
    let labels = label_errors(data);
    let number: HashMap<usize, usize> = labels
        .iter()
        .enumerate()
        .map(|(n, l)| (l.label, n + 1))
        .collect();
    eprintln!("etichetta  assegnate  errate  confusa con  errate con quella");
    for (n, l) in labels.iter().take(10).enumerate() {
        let (with, count) = l.confused.map_or(("-".into(), 0), |(other, count)| {
            (format!("L{}", number[&other]), count)
        });
        eprintln!(
            "{:<9} {:>10} {:>7}  {with:>11} {count:>18}",
            format!("L{}", n + 1),
            l.assigned,
            l.wrong
        );
    }

    eprintln!("\ne. regole di astensione");
    for threshold in THRESHOLDS {
        eprintln!("\nsoglia {threshold:.2}");
        eprintln!(
            "{:<24} {:>9} {:>7} {:>8} {:>8} {:>10} {:>8} {:>13}",
            "regola",
            "assegnate",
            "errate",
            "evitate",
            "perse",
            "precisione",
            "richiamo",
            "errate/1000"
        );
        let base = tally(pairs, threshold, Rule::None);
        for rule in rules() {
            let t = tally(pairs, threshold, rule);
            eprintln!(
                "{:<24} {:>9} {:>7} {:>8} {:>8} {:>10.4} {:>8.4} {:>13.1}",
                rule.name(),
                t.assigned,
                t.wrong(),
                base.wrong() - t.wrong(),
                base.correct - t.correct,
                t.precision(),
                t.recall(),
                1000.0 * f64::from(t.wrong()) / f64::from(t.assigned.max(1))
            );
        }
    }

    eprintln!("\nf. a 0,90 per blocco di prova e per account");
    for rule in [
        Rule::None,
        Rule::KnnAtLeast(0.4, false),
        Rule::KnnAtLeast(0.5, false),
        Rule::KnnAtLeast(0.6, false),
    ] {
        eprintln!("\nregola {}", rule.name());
        eprintln!("parte     assegnate  precisione  richiamo");
        let row = |name: String, t: Tally| {
            eprintln!(
                "{name:<9} {:>9} {:>11.4} {:>9.4}",
                t.assigned,
                t.precision(),
                t.recall()
            );
        };
        for block in 0..4 {
            let part = pairs.iter().filter(|p| p.block == block);
            row(
                format!("blocco {}", block + 1),
                tally(part, THRESHOLDS[0], rule),
            );
        }
        for account in 0..data.accounts.len() {
            let part = || pairs.iter().filter(|p| p.account == account);
            if tally(part(), THRESHOLDS[0], Rule::None).assigned >= MIN_ASSIGNED {
                row(
                    format!("A{}", account + 1),
                    tally(part(), THRESHOLDS[0], rule),
                );
            }
        }
    }

    eprintln!("\ng. mancate (positive con score<0,90)");
    eprintln!(
        "totale {}, di cui su messaggi con anche altre etichette {}",
        b.missed[0] + b.missed[1],
        b.missed[1]
    );
    eprintln!("fascia      words      knn");
    for (i, name) in BANDS.iter().enumerate() {
        eprintln!("{name:<9} {:>7} {:>8}", b.missed_words[i], b.missed_knn[i]);
    }
}

#[tokio::test]
#[ignore = "needs a copy of a real database"]
async fn explain() {
    let path = std::env::var("MC_REAL_DB").expect("MC_REAL_DB");
    let db = SqliteDb::open(std::path::Path::new(&path)).unwrap();
    let store = SqliteTaggingStore::new(db.clone());
    let repo = SqliteRepository::new(db.clone(), Arc::new(SqliteEventStore::new(db.clone())));
    // The vectors are in the database already: the model only names them.
    let model = ModelId::new(
        "multilingual-e5-small",
        "761b726dd34fb83930e26aab4e9ac3899aa1fa78",
    );
    let service = Service::new(
        SqliteTaggingStore::new(db.clone()),
        repo,
        Arc::new(Recording::default()),
    )
    .with_embedder(Arc::new(super::embeddings::Fake::real(model)));
    service.set_embeddings(true).await.unwrap();

    for (n, scope) in store.scopes().await.unwrap().into_iter().enumerate() {
        let accounts = store.scope_accounts(scope).await.unwrap();
        let labelled = store
            .source_page(
                &accounts,
                SourceFilter::Labelled,
                None,
                false,
                MIN_LABELLED as u32,
            )
            .await
            .unwrap()
            .len();
        eprintln!("\n## gruppo {n}: {} account", accounts.len());
        if labelled < MIN_LABELLED {
            eprintln!("troppo pochi, saltato");
            continue;
        }
        let data = Arc::new(Mutex::new(Data::default()));
        let sink = data.clone();
        service
            .eval_each(accounts[0], move |o| sink.lock().unwrap().push(o))
            .await
            .unwrap();
        let mut data = data.lock().unwrap();
        set_rivals(&mut data.pairs);
        print(&data);
    }
}

fn pair(message: usize, label: usize, positive: bool, score: f64, knn: Option<f64>) -> Pair {
    Pair {
        message,
        label,
        positive,
        words: score,
        knn,
        score,
        ..Pair::default()
    }
}

/// Message 0 carries label 0, message 1 none, message 2 label 1.
fn synthetic() -> Data {
    let mut data = Data {
        pairs: vec![
            pair(0, 0, true, 0.99, Some(0.95)),
            pair(0, 1, false, 0.96, Some(0.1)),
            pair(1, 0, false, 0.97, Some(0.92)),
            pair(2, 0, false, 0.91, None),
            pair(2, 1, true, 0.6, None),
        ],
        messages: vec![vec![0], vec![], vec![1]],
        labels: [("a".to_owned(), 0), ("b".to_owned(), 1)].into(),
        ..Data::default()
    };
    set_rivals(&mut data.pairs);
    data
}

#[test]
fn the_margin_compares_with_the_other_labels_of_the_message() {
    let pairs = synthetic().pairs;
    let rivals: Vec<_> = pairs.iter().map(|p| p.rival).collect();
    assert_eq!(
        rivals,
        [Some(0.96), Some(0.99), None, Some(0.6), Some(0.91)]
    );
    let kept: Vec<_> = pairs.iter().map(|p| Rule::Margin(0.02).keeps(p)).collect();
    // A label alone on its message has nothing to be ahead of.
    assert_eq!(kept, [true, false, true, true, false]);
}

#[test]
fn rules_without_neighbours_abstain_or_allow_as_named() {
    let pairs = synthetic().pairs;
    let at = |rule| {
        let t = tally(&pairs, 0.9, rule);
        (t.assigned, t.correct, t.positives)
    };
    assert_eq!(at(Rule::None), (4, 1, 2));
    assert_eq!(at(Rule::KnnPresent), (3, 1, 2));
    assert_eq!(at(Rule::KnnAtLeast(0.5, false)), (2, 1, 2));
    assert_eq!(at(Rule::KnnAtLeast(0.5, true)), (3, 1, 2));
    assert_eq!(at(Rule::WordsAtLeast(0.97)), (2, 1, 2));
    assert_eq!(at(Rule::Agree(0.2)), (3, 1, 2));
    assert_eq!(tally(&pairs, 0.95, Rule::None).assigned, 3);
}

#[test]
fn errors_and_misses_are_broken_down_by_pair() {
    let data = synthetic();
    assert_eq!(
        breakdown(&data),
        Breakdown {
            wrong: [1, 2],
            wrong_knn: [1, 1, 0, 0, 0, 1],
            right_knn: [0, 0, 0, 0, 0, 1],
            forgotten: [1, 0],
            missed: [1, 0],
            missed_words: [0, 0, 0, 1, 0, 0],
            missed_knn: [1, 0, 0, 0, 0, 0],
        }
    );
    assert_eq!(
        label_errors(&data),
        [
            LabelErrors {
                label: 0,
                assigned: 3,
                wrong: 2,
                confused: Some((1, 1)),
            },
            LabelErrors {
                label: 1,
                assigned: 1,
                wrong: 1,
                confused: Some((0, 1)),
            },
        ]
    );
}
