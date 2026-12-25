use chrono::Utc;
use mc_domain::{
    AccountId, LabelMode, Lesson, ListHeaders, Mailbox, MailboxPath, MailboxType, MessageId,
    ModelStats, TagSource,
};

use super::placement::{GroupMailboxes, Home, Placement};
use super::retro::Plan;
use super::{Reason, bayes, eval, features, label_key, label_mailbox};

pub(super) fn source(from: &str, subject: &str, labels: &[&str]) -> TagSource {
    TagSource {
        id: MessageId::new(),
        account_id: AccountId::new(),
        from_email: from.into(),
        from_name: None,
        subject: subject.into(),
        list_headers: ListHeaders::default(),
        body: None,
        labels: labels.iter().map(|l| l.to_string()).collect(),
        keywords: false,
        tags: true,
        folder: None,
        in_inbox: true,
        mailboxes: 1,
        spellings: vec![],
        received_at: Utc::now(),
    }
}

fn teach(stats: &mut ModelStats, s: &TagSource, negatives: &[String], weight: f64) {
    let tokens = features::tokens(s, true);
    bayes::learn(
        stats,
        &Lesson {
            tokens: &tokens,
            positives: &s.labels,
            negatives,
            weight,
        },
    );
}

fn score(stats: &ModelStats, label: &str, s: &TagSource) -> Option<f64> {
    bayes::bayes_score(stats, label, &features::tokens(s, true))
}

fn trained() -> ModelStats {
    let mut stats = ModelStats::default();
    for i in 0..10 {
        teach(
            &mut stats,
            &source(
                "news@shop.example",
                &format!("offerte della settimana {i}"),
                &["newsletter"],
            ),
            &[],
            1.0,
        );
        teach(
            &mut stats,
            &source("anna@family.example", &format!("cena domenica {i}"), &[]),
            &[],
            0.3,
        );
        teach(
            &mut stats,
            &source(
                "boss@work.example",
                &format!("riunione progetto {i}"),
                &["lavoro"],
            ),
            &[],
            1.0,
        );
    }
    stats
}

#[test]
fn tokens_are_prefixed_distinct_and_lowercase() {
    let mut s = source("News@Shop.Example", "Offerte OFFERTE 2024", &[]);
    s.list_headers = ListHeaders {
        unsubscribe: true,
        bulk: true,
        ..ListHeaders::default()
    };
    s.body = Some("ciao ciao mondo".into());
    let tokens = features::tokens(&s, true);
    for want in [
        "f:news@shop.example",
        "d:shop.example",
        "s:offerte",
        "h:unsubscribe",
        "h:bulk",
        "b:mondo",
    ] {
        assert!(
            tokens.contains(&want.to_string()),
            "missing {want}: {tokens:?}"
        );
    }
    assert_eq!(tokens.iter().filter(|t| *t == "s:offerte").count(), 1);
    assert!(
        !tokens.iter().any(|t| t == "s:2024"),
        "numbers are not evidence"
    );
    assert!(
        !features::tokens(&s, false)
            .iter()
            .any(|t| t.starts_with("b:"))
    );
}

#[test]
fn scores_the_label_the_sender_belongs_to() {
    let stats = trained();
    let news = score(
        &stats,
        "newsletter",
        &source("news@shop.example", "offerte speciali", &[]),
    )
    .unwrap();
    let family = score(
        &stats,
        "newsletter",
        &source("anna@family.example", "cena", &[]),
    )
    .unwrap();
    assert!(news > 0.9, "{news}");
    assert!(family < 0.1, "{family}");
}

#[test]
fn unseen_tokens_and_unknown_labels_say_nothing() {
    let stats = trained();
    assert!(score(&stats, "mai-visto", &source("a@b.example", "x", &[])).is_none());
    let blank = score(
        &stats,
        "newsletter",
        &source("new@zzz.example", "qqqq", &[]),
    )
    .unwrap();
    assert!(blank < 0.5, "a stranger is not a newsletter: {blank}");
}

#[test]
fn one_shared_phrase_does_not_establish_a_rare_label() {
    let mut stats = ModelStats::default();
    let mut example = source("billing@shop.example", "fattura", &["fatture"]);
    example.body = Some("grazie per aver scritto".into());
    teach(&mut stats, &example, &[], 1.0);
    example.body = None;
    for _ in 0..4 {
        teach(&mut stats, &example, &[], 1.0);
    }
    let background = source("news@other.example", "novità", &["news"]);
    for _ in 0..995 {
        teach(&mut stats, &background, &[], 1.0);
    }
    let mut probe = source("support@new.example", "assistenza", &[]);
    probe.body = Some("grazie per aver scritto".into());
    let unrelated = score(&stats, "fatture", &probe).unwrap();
    assert!(unrelated < 0.6, "{unrelated}");
    assert!(score(&stats, "fatture", &example).unwrap() > 0.9);

    example.body = probe.body.clone();
    teach(&mut stats, &example, &[], 1.0);
    assert!(score(&stats, "fatture", &probe).unwrap() > 0.9);
}

#[test]
fn withdrawing_a_lesson_restores_the_counts() {
    let mut stats = trained();
    let before = score(
        &stats,
        "newsletter",
        &source("news@shop.example", "offerte", &[]),
    )
    .unwrap();
    let extra = source(
        "news@shop.example",
        "offerte straordinarie",
        &["newsletter"],
    );
    teach(&mut stats, &extra, &[], 1.0);
    teach(&mut stats, &extra, &[], -1.0);
    let after = score(
        &stats,
        "newsletter",
        &source("news@shop.example", "offerte", &[]),
    )
    .unwrap();
    assert!((before - after).abs() < 1e-9);
}

#[test]
fn explicit_negatives_pull_the_label_down() {
    let mut stats = trained();
    let probe = source("news@shop.example", "offerte speciali", &[]);
    let before = score(&stats, "newsletter", &probe).unwrap();
    let rejected = source("news@shop.example", "offerte speciali", &[]);
    for _ in 0..6 {
        teach(&mut stats, &rejected, &["newsletter".to_string()], 0.3);
    }
    assert!(score(&stats, "newsletter", &probe).unwrap() < before);
}

#[test]
fn learning_incrementally_equals_learning_at_once() {
    let a = source("x@y.example", "alfa beta", &["uno"]);
    let b = source("z@y.example", "gamma", &[]);
    let mut one = ModelStats::default();
    teach(&mut one, &a, &[], 1.0);
    teach(&mut one, &b, &[], 0.3);
    let mut two = ModelStats::default();
    teach(&mut two, &b, &[], 0.3);
    teach(&mut two, &a, &[], 1.0);
    let probe = source("x@y.example", "alfa", &[]);
    assert_eq!(score(&one, "uno", &probe), score(&two, "uno", &probe));
}

fn mailbox(path: &str, kind: MailboxType) -> Mailbox {
    let account = AccountId::new();
    Mailbox::discover(
        account,
        MailboxPath::new(vec![path.into()], '/').unwrap(),
        kind,
    )
    .0
}

#[test]
fn labels_match_by_name_regardless_of_case() {
    let boxes = vec![
        mailbox("INBOX", MailboxType::Inbox),
        mailbox("Newsletter", MailboxType::Custom),
    ];
    assert!(label_mailbox(&boxes, &label_key(" NEWSLETTER ")).is_some());
    assert!(
        label_mailbox(&boxes, "inbox").is_none(),
        "only custom mailboxes are labels"
    );
}

#[test]
fn a_nested_label_is_keyed_by_its_whole_path() {
    let nested = Mailbox::discover(
        AccountId::new(),
        MailboxPath::new(vec!["Shopping".into(), "Ebay".into()], '/').unwrap(),
        MailboxType::Custom,
    )
    .0;
    let boxes = vec![mailbox("Shopping", MailboxType::Custom), nested];
    assert_eq!(
        label_mailbox(&boxes, &label_key("Shopping/Ebay")).map(|m| m.display_name.as_str()),
        Some("Ebay")
    );
    assert_eq!(
        label_mailbox(&boxes, "shopping").map(|m| m.display_path.as_str()),
        Some("Shopping"),
        "the parent is a label of its own, not the child"
    );
}

#[test]
fn a_keyword_keeps_the_slash_of_a_nested_label_and_swaps_what_atoms_cannot_hold() {
    use super::placement::keyword_of;
    // `/` is a valid IMAP atom and JMAP keyword character, and the store
    // reads the keyword back as it is (only `_` becomes a space).
    assert_eq!(keyword_of("shopping/ebay"), "shopping/ebay");
    assert_eq!(keyword_of("shopping/ebay 2026"), "shopping/ebay_2026");
    assert_eq!(keyword_of("a(b)"), "a_b_");
}

#[test]
fn label_paths_are_trimmed_per_segment_and_refuse_empty_ones() {
    use super::label_path;
    assert_eq!(label_path(" Shopping / Ebay ").unwrap(), "Shopping/Ebay");
    assert_eq!(label_path("Newsletter").unwrap(), "Newsletter");
    for bad in ["", "  ", "/Ebay", "Shopping/", "A//B"] {
        assert!(label_path(bad).is_err(), "{bad:?}");
    }
}

fn group_of(account: AccountId, boxes: Vec<Mailbox>) -> GroupMailboxes {
    GroupMailboxes::from([(account, boxes)])
}

#[test]
fn preview_counts_and_samples_only_what_would_change() {
    let account = AccountId::new();
    let group = group_of(
        account,
        vec![
            mailbox("INBOX", MailboxType::Inbox),
            mailbox("Newsletter", MailboxType::Custom),
        ],
    );
    let mut plan = Plan::default();
    let mut apply = |subject: &str, labels: &[&str], in_inbox, score, mode| {
        let mut s = source("a@x.example", subject, labels);
        (s.account_id, s.in_inbox) = (account, in_inbox);
        plan.consider(&s, score, 0.9, mode, &group, "newsletter");
    };
    apply("uno", &[], true, 0.95, LabelMode::ApplyArchive);
    apply("due", &[], false, 0.99, LabelMode::ApplyArchive);
    apply("tre", &["newsletter"], true, 0.99, LabelMode::Apply);
    apply("quattro", &[], true, 0.5, LabelMode::Apply);
    let preview = plan.preview();
    assert_eq!((preview.to_label, preview.to_archive), (2, 1));
    assert_eq!(preview.sample[0].subject, "due", "surest first");
}

#[test]
fn a_missing_label_is_created_under_the_groups_spelling() {
    let (a, b) = (AccountId::new(), AccountId::new());
    let mut group = group_of(a, vec![mailbox("Newsletter", MailboxType::Custom)]);
    group.insert(b, vec![mailbox("INBOX", MailboxType::Inbox)]);
    let mut s = source("a@x.example", "x", &[]);
    s.account_id = b;
    let place = Placement::of(&s, &group, "newsletter", LabelMode::ApplyArchive);
    assert_eq!(place.home, Home::Create("Newsletter".into()));
    assert!(
        place.remove.is_some(),
        "the Inbox is dropped in the same change"
    );
}

#[test]
fn a_folders_account_labels_with_a_keyword_and_archives_by_move() {
    let account = AccountId::new();
    let group = group_of(account, vec![mailbox("INBOX", MailboxType::Inbox)]);
    let mut s = source("a@x.example", "x", &[]);
    (s.account_id, s.keywords) = (account, true);
    let place = Placement::of(&s, &group, "my label", LabelMode::ApplyArchive);
    assert_eq!(place.home, Home::Keyword("my_label".into()));
    assert!((place.remove, place.archive) == (None, true));
}

#[test]
fn eval_reports_precision_and_recall_on_held_out_mail() {
    let mut sources = Vec::new();
    for i in 0..60 {
        sources.push(source(
            "news@shop.example",
            &format!("offerte {i}"),
            &["newsletter"],
        ));
        sources.push(source("anna@family.example", &format!("cena {i}"), &[]));
    }
    for (i, s) in sources.iter_mut().enumerate() {
        s.received_at = chrono::DateTime::from_timestamp(i as i64, 0).unwrap();
    }
    sources.reverse();
    let report = eval::evaluate(&mut sources, &Default::default());
    let at_90 = report[0].rows.iter().find(|r| r.threshold == 0.9).unwrap();
    assert_eq!(report[0].held_out, 48);
    assert_eq!(at_90.precision, 1.0);
    assert_eq!(at_90.recall, 1.0);
}

#[test]
fn eval_counts_only_blocks_after_five_positives_and_pools_predictions() {
    // Blocks of three. At the start of block three there are six positives.
    let mut mail: Vec<_> = (0..15)
        .map(|i| {
            let mut s = source("hello@shop.example", "offerte", &["news"]);
            s.received_at = chrono::DateTime::from_timestamp(i, 0).unwrap();
            if (6..9).contains(&i) {
                s.labels.clear();
            }
            if i >= 10 {
                s.labels.push("late".into());
            }
            s
        })
        .collect();
    let report = eval::evaluate(&mut mail, &Default::default());
    assert_eq!(report.len(), 1, "late only qualifies after the final block");
    let r = &report[0];
    assert_eq!(r.label, "news");
    assert_eq!((r.held_out, r.embedded), (6, 0));
    for row in [&r.rows[0], &r.bayes_rows[0]] {
        assert_eq!((row.correct, row.flagged), (6, 9));
        assert_eq!(row.precision, 6.0 / 9.0);
        assert_eq!(row.recall, 1.0);
    }
}

#[test]
fn eval_keeps_simultaneous_mail_and_its_vectors_out_of_training() {
    let mut mail: Vec<_> = (0..10)
        .map(|i| {
            let mut s = source("news@shop.example", "offerte", &["news"]);
            s.received_at = chrono::DateTime::from_timestamp(i64::from(i >= 5), 0).unwrap();
            if i > 5 {
                s.labels.clear();
            }
            s
        })
        .collect();
    // Only the second timestamp has embeddings. Its four unlabelled
    // neighbours would drag the positive below 0.9 if they leaked in.
    let vectors = mail[5..].iter().map(|s| (s.id, vec![1.0])).collect();
    mail.reverse();
    let report = eval::evaluate(&mut mail, &vectors);
    let r = &report[0];
    assert_eq!((r.held_out, r.embedded), (1, 1));
    assert_eq!((r.rows[3].correct, r.rows[3].flagged), (1, 5));
    assert_eq!(r.bayes_rows[3].precision, 0.2);
    for s in &mut mail {
        s.received_at = chrono::DateTime::UNIX_EPOCH;
    }
    assert!(eval::evaluate(&mut mail, &vectors).is_empty());
    assert!(eval::evaluate(&mut [], &vectors).is_empty());
}

#[test]
fn eval_uses_only_the_closest_fifteen_earlier_vectors() {
    // All five positive examples are close, but fifteen unlabelled examples
    // are closer. Words alone predict news, the combined score falls below 0.9.
    let mut vectors = std::collections::HashMap::new();
    let mut mail: Vec<_> = (0..21)
        .map(|i| {
            let (mut s, vector) = if (5..20).contains(&i) {
                (source("a@b.example", "cena", &[]), vec![1.0, 0.0])
            } else {
                (
                    source("news@shop.example", "offerte", &["news"]),
                    if i == 20 {
                        vec![1.0, 0.0]
                    } else {
                        vec![0.96, 0.28]
                    },
                )
            };
            vectors.insert(s.id, vector);
            s.received_at = chrono::DateTime::from_timestamp(i64::from(i == 20), 0).unwrap();
            s
        })
        .collect();
    let report = eval::evaluate(&mut mail, &vectors);
    let r = &report[0];
    assert_eq!((r.held_out, r.embedded), (1, 1));
    assert_eq!(r.bayes_rows[3].correct, 1);
    assert_eq!(r.rows[0].flagged, 0);
}

mod neighbours {
    use std::sync::Arc;

    use mc_domain::{LabelledExample, MessageId, ModelStats, VectorIndex};

    use super::super::knn::{ExactIndex, Pool};
    use super::super::vectors::embedding_text;
    use super::{bayes, features, source, trained};

    fn unit(v: &[f32]) -> Vec<f32> {
        let n = v.iter().map(|x| x * x).sum::<f32>().sqrt();
        v.iter().map(|x| x / n).collect()
    }

    fn item(vector: &[f32], positives: &[&str], negatives: &[&str]) -> (LabelledExample, Vec<f32>) {
        let example = LabelledExample {
            message_id: MessageId::new(),
            positives: positives.iter().map(|l| l.to_string()).collect(),
            negatives: negatives.iter().map(|l| l.to_string()).collect(),
        };
        (example, unit(vector))
    }

    /// A pool of the items and the index holding their vectors.
    fn pool_of<const N: usize>(items: [(LabelledExample, Vec<f32>); N]) -> (Arc<Pool>, ExactIndex) {
        let index = ExactIndex::default();
        let vectors: Vec<_> = items
            .iter()
            .map(|(e, v)| (e.message_id, v.clone()))
            .collect();
        index.add("m", &vectors);
        (
            Arc::new(Pool::new(items.into_iter().map(|(e, _)| e))),
            index,
        )
    }

    #[test]
    fn the_share_is_the_labelled_part_of_the_closest() {
        let (pool, index) = pool_of([
            item(&[1.0, 0.0], &["newsletter"], &[]),
            item(&[1.0, 0.1], &["newsletter"], &[]),
            item(&[1.0, 0.2], &["lavoro"], &[]),
            item(&[0.0, 1.0], &["lavoro"], &[]),
        ]);
        let near = pool.nearest(&index, "m", &unit(&[1.0, 0.05]), MessageId::new());
        let share = near.share("newsletter").unwrap();
        assert!(share > 0.6 && share < 0.8, "{share}");
        assert!(near.share("lavoro").unwrap() < share);
        assert_eq!(near.share("nothing").unwrap(), 0.0);
    }

    #[test]
    fn a_message_is_not_its_own_neighbour() {
        let mine = item(&[1.0, 0.0], &["newsletter"], &[]);
        let me = mine.0.message_id;
        let (pool, index) = pool_of([mine, item(&[1.0, 0.0], &["lavoro"], &[])]);
        let near = pool.nearest(&index, "m", &unit(&[1.0, 0.0]), me);
        assert_eq!(near.share("newsletter"), Some(0.0));
        assert_eq!(near.share("lavoro"), Some(1.0));
    }

    #[test]
    fn rejected_and_unlabelled_neighbours_count_against_the_label() {
        let v = [1.0, 0.0];
        let (pool, index) = pool_of([
            item(&v, &["newsletter"], &[]),
            item(&v, &[], &["newsletter"]),
        ]);
        let share = pool
            .nearest(&index, "m", &unit(&v), MessageId::new())
            .share("newsletter");
        assert_eq!(share, Some(0.5), "a rejection weighs as much as an example");

        let (pool, index) = pool_of([item(&v, &["newsletter"], &[]), item(&v, &[], &[])]);
        let share = pool
            .nearest(&index, "m", &unit(&v), MessageId::new())
            .share("newsletter")
            .unwrap();
        assert!(
            share > 0.7 && share < 0.8,
            "unlabelled mail counts, but less: {share}"
        );
    }

    #[test]
    fn counts_the_close_neighbours_carrying_the_label() {
        let v = [1.0, 0.0];
        let (pool, index) = pool_of([
            item(&v, &["newsletter"], &[]),
            item(&v, &["lavoro"], &[]),
            item(&v, &[], &[]),
            item(&[0.0, 1.0], &["newsletter"], &[]),
        ]);
        let near = pool.nearest(&index, "m", &unit(&v), MessageId::new());
        assert_eq!(near.count("newsletter"), (1, 3));
        assert_eq!(near.count("nothing"), (0, 3));
    }

    #[test]
    fn nothing_close_says_nothing() {
        let (pool, index) = pool_of([item(&[1.0, 0.0], &["newsletter"], &[])]);
        assert_eq!(
            pool.nearest(&index, "m", &unit(&[0.0, 1.0]), MessageId::new())
                .share("newsletter"),
            None
        );
        // Nor does a vector from another model (other size).
        assert_eq!(
            pool.nearest(&index, "m", &[1.0], MessageId::new())
                .share("newsletter"),
            None
        );
    }

    #[test]
    fn combine_is_bayes_alone_without_a_vector_and_needs_both_to_agree_with_one() {
        let alone = bayes::Signals {
            bayes: 0.95,
            knn: None,
        };
        assert_eq!(bayes::combine(&alone, 40), 0.95);
        let agree = bayes::combine(
            &bayes::Signals {
                bayes: 0.95,
                knn: Some(1.0),
            },
            40,
        );
        let disagree = bayes::combine(
            &bayes::Signals {
                bayes: 1.0,
                knn: Some(0.0),
            },
            40,
        );
        assert!(agree > 0.95 && agree <= 1.0);
        assert!(
            disagree < 0.6,
            "words alone cannot suggest what neighbours deny: {disagree}"
        );
    }

    #[test]
    fn scores_without_a_vector_are_the_words_alone() {
        let stats: ModelStats = trained();
        let s = source("news@shop.example", "offerte speciali", &[]);
        let tokens = features::tokens(&s, true);
        let words = bayes::bayes_score(&stats, "newsletter", &tokens).unwrap();
        let scored = bayes::scores(
            &stats,
            &[mc_domain::LabelSettings::off("newsletter")],
            &tokens,
            None,
        );
        assert_eq!(scored[0].score, words);

        let (pool, index) = pool_of([item(&[1.0, 0.0], &["lavoro"], &[])]);
        let near = pool.nearest(&index, "m", &unit(&[1.0, 0.0]), s.id);
        let with = bayes::scores(
            &stats,
            &[mc_domain::LabelSettings::off("newsletter")],
            &tokens,
            Some(&near),
        );
        assert!(
            with[0].score < words,
            "neighbours that say otherwise pull it down"
        );
    }

    #[test]
    fn what_is_embedded_is_the_subject_and_the_start_of_the_body() {
        let mut s = source("a@x.example", "  Ordine   spedito ", &[]);
        assert_eq!(embedding_text(&s).unwrap(), "Ordine spedito");
        s.body = Some(format!("ciao\n\n  mondo {}", "x".repeat(5000)));
        let text = embedding_text(&s).unwrap();
        assert!(text.starts_with("Ordine spedito ciao mondo xxx"));
        assert!(text.chars().count() < 1300);
        s.subject.clear();
        s.body = None;
        assert_eq!(embedding_text(&s), None);
    }
}

#[test]
fn dominant_label_requires_more_than_a_domain_or_bulk_flag() {
    let mut stats = ModelStats::default();
    let mut known = source("one@shared.example", "会議資料", &["資料"]);
    known.list_headers.bulk = true;
    for _ in 0..10 {
        teach(&mut stats, &known, &[], 1.0);
    }
    let mut unknown = source("two@shared.example", "Vacaciones", &[]);
    unknown.list_headers.bulk = true;
    let words = score(&stats, "資料", &unknown).unwrap();
    assert!(words < 0.5);
    let translated = bayes::combine(
        &bayes::Signals {
            bayes: words,
            knn: Some(1.0),
        },
        40,
    );
    assert_eq!(
        mc_domain::Confidence::of(translated),
        Some(mc_domain::Confidence::Medium)
    );
    assert!(score(&stats, "資料", &known).unwrap() > 0.9);
}

#[test]
fn prediction_ignores_quotes_and_signatures_but_lessons_are_reversible() {
    let mut s = source("test@example.org", "", &[]);
    s.body = Some("Réponse\r\n > quoted text\r\n追加の回答\r\n-- \r\nSignature".into());
    let probe = features::prediction_tokens(&s);
    assert!(probe.contains(&"b:réponse".into()));
    assert!(probe.contains(&"b:追加の回答".into()));
    for token in ["b:quoted", "b:signature"] {
        assert!(!probe.contains(&token.to_string()));
        assert!(features::tokens(&s, true).contains(&token.to_string()));
    }
}

#[test]
fn route_suggestions_are_local_and_stop_on_conflict() {
    let mut stats = ModelStats::default();
    let mut s = source("person@example.org", "", &["α"]);
    let suggest = |stats: &ModelStats, probe: &TagSource| {
        let mut scores = [mc_domain::Score {
            label: "α".into(),
            score: 0.1,
        }];
        bayes::include_consistent_routes(stats, &features::prediction_tokens(probe), &mut scores);
        mc_domain::Confidence::of(scores[0].score)
    };
    for _ in 0..4 {
        teach(&mut stats, &s, &[], 1.0);
    }
    assert_eq!(suggest(&stats, &s), None);
    teach(&mut stats, &s, &[], 1.0);
    assert_eq!(suggest(&stats, &s), Some(mc_domain::Confidence::Medium));
    assert_eq!(suggest(&ModelStats::default(), &s), None);
    s.list_headers.list_id = Some("project.example.org".into());
    assert_eq!(suggest(&stats, &s), None);
    for _ in 0..5 {
        teach(&mut stats, &s, &[], 1.0);
    }
    s.from_email = "different@example.org".into();
    assert_eq!(suggest(&stats, &s), Some(mc_domain::Confidence::Medium));
    s.labels.clear();
    teach(&mut stats, &s, &["α".into()], 0.3);
    assert_eq!(suggest(&stats, &s), None);
}

#[test]
fn evaluation_abstains_on_unrelated_mail_after_single_label_bootstrap() {
    let mut mail = Vec::new();
    for _ in 0..5 {
        let mut s = source("club@example.org", "Vereinstreffen", &["Verein"]);
        s.received_at = chrono::DateTime::UNIX_EPOCH;
        mail.push(s);
    }
    let mut probe = source("another@example.org", "Привет", &[]);
    probe.received_at = chrono::DateTime::from_timestamp(1, 0).unwrap();
    mail.push(probe);
    let report = eval::evaluate(&mut mail, &Default::default());
    assert_eq!(report.len(), 1);
    assert!(report[0].rows.iter().all(|row| row.flagged == 0));
}

#[test]
fn inconsistent_sender_never_creates_a_shortcut_for_the_domain() {
    let mut stats = ModelStats::default();
    let mut s = source("team@example.org", "", &["group"]);
    for _ in 0..5 {
        teach(&mut stats, &s, &[], 1.0);
    }
    let mut scores = [mc_domain::Score {
        label: "group".into(),
        score: 0.1,
    }];
    let other = source("other@example.org", "", &[]);
    bayes::include_consistent_routes(&stats, &features::prediction_tokens(&other), &mut scores);
    assert_eq!(scores[0].score, 0.1);
    s.labels.clear();
    teach(&mut stats, &s, &[], 0.3);
    bayes::include_consistent_routes(&stats, &features::prediction_tokens(&s), &mut scores);
    assert_eq!(scores[0].score, 0.1);
}

#[test]
fn explains_a_label_by_list_sender_and_words() {
    let mut stats = trained();
    let mut s = source("news@shop.example", "offerte della settimana", &[]);
    s.list_headers.list_id = Some("Deals.shop.example".into());
    s.labels = vec!["newsletter".into()];
    for _ in 0..3 {
        teach(&mut stats, &s, &[], 1.0);
    }
    s.body = Some("offerte irripetibile".into());
    let reasons = bayes::explain(&stats, "newsletter", &features::prediction_tokens(&s));
    assert_eq!(
        reasons[..2],
        [
            Reason::List("deals.shop.example".into()),
            Reason::Sender("news@shop.example".into()),
        ]
    );
    let Reason::Words(words) = &reasons[2] else {
        panic!("{reasons:?}");
    };
    assert_eq!(words.len(), 3);
    assert!(
        words
            .iter()
            .all(|w| ["offerte", "della", "settimana"].contains(&w.as_str())),
        "{words:?}"
    );

    // Nothing of this sender's mail, or of an unknown label, speaks for it.
    let other = source("anna@family.example", "cena domenica", &[]);
    let tokens = features::prediction_tokens(&other);
    assert_eq!(bayes::explain(&stats, "newsletter", &tokens), []);
    assert_eq!(bayes::explain(&stats, "nothing", &tokens), []);
}

#[test]
fn a_body_word_seen_once_is_not_a_reason() {
    let mut stats = trained();
    let mut s = source("new@example.org", "", &["newsletter"]);
    s.body = Some("irripetibile".into());
    teach(&mut stats, &s, &[], 1.0);
    let tokens = ["b:irripetibile".to_string()];
    assert_eq!(bayes::explain(&stats, "newsletter", &tokens), []);
    teach(&mut stats, &s, &[], 1.0);
    assert_eq!(
        bayes::explain(&stats, "newsletter", &tokens),
        [Reason::Words(vec!["irripetibile".into()])]
    );
}

#[test]
fn names_the_label_it_is_most_often_found_with() {
    let mut stats = trained();
    for i in 0..10 {
        let mut labels = vec!["acquisti", "ordini"];
        if i < 6 {
            labels.push("spese");
        }
        let s = source("shop@example.org", "", &labels);
        let mut tokens = features::tokens(&s, true);
        tokens.extend(["l:ordini".to_string()]);
        if i < 6 {
            tokens.push("l:spese".into());
        }
        bayes::learn(
            &mut stats,
            &Lesson {
                tokens: &tokens,
                positives: &s.labels,
                negatives: &[],
                weight: 1.0,
            },
        );
    }
    let context = ["l:lavoro".to_string(), "l:spese".into(), "l:ordini".into()];
    assert_eq!(
        bayes::strongest_pair(&stats, "acquisti", &context).map(|p| p.0),
        Some("l:ordini")
    );
    assert_eq!(
        bayes::strongest_pair(&stats, "acquisti", &context[..1]),
        None
    );
}
