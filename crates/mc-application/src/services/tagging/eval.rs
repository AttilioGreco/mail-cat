//! Offline chronological replay of current labels. Fit on earlier mail, score
//! the next block before learning from it, then pool the counts. No writes.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use mc_domain::{
    AccountId, LabelSettings, LabelledExample, Lesson, MailboxReadRepository, MessageId,
    ModelStats, SourceFilter, TagSource, TaggingStore,
};

use super::knn::{ExactIndex, Pool};
use super::training::{UNLABELLED_SAMPLE, UNLABELLED_WEIGHT};
use super::{TaggingService, bayes, features};
use crate::bus::CommandBus;
use crate::error::ApplicationError;

const PAGE: u32 = 500;
/// One initial training block, then up to four prediction blocks.
const BLOCKS: usize = 5;
pub const THRESHOLDS: [f64; 7] = [0.6, 0.7, 0.8, 0.9, 0.95, 0.97, 0.99];

/// Empirical targets, not guarantees. Archiving takes a message out of view
/// and needs substantially more evidence than adding a label.
#[derive(Clone, Copy)]
struct Policy {
    min_predictions: u32,
    precision: f64,
}

const APPLY: Policy = Policy {
    min_predictions: 30,
    precision: 0.97,
};
const ARCHIVE: Policy = Policy {
    min_predictions: 200,
    precision: 0.995,
};

#[derive(Debug, Clone)]
pub struct ThresholdAdvice {
    pub knn_percent: u32,
    pub threshold: f64,
    pub flagged: u32,
    pub correct: u32,
    pub bayes_flagged: u32,
    pub bayes_correct: u32,
}

#[derive(Debug, Clone)]
pub struct EvalRow {
    pub threshold: f64,
    /// Held-out messages scored at or above the threshold.
    pub flagged: u32,
    pub correct: u32,
    pub precision: f64,
    pub recall: f64,
}

#[derive(Debug, Clone)]
pub struct LabelEval {
    pub label: String,
    /// Held-out messages that carry the label.
    pub held_out: u32,
    /// Of those, how many have an embedding to be judged by neighbours.
    pub embedded: u32,
    /// Words only.
    pub bayes_rows: Vec<EvalRow>,
    /// As the classifier scores: words and neighbours where a vector exists.
    pub rows: Vec<EvalRow>,
    pub apply_advice: Option<ThresholdAdvice>,
    pub archive_advice: Option<ThresholdAdvice>,
    pub suggest_knn_percent: Option<u32>,
    tested: u32,
    comparable: [u32; 2],
    squared_error: f64,
}

impl LabelEval {
    fn new(label: String) -> Self {
        let rows = THRESHOLDS.map(|threshold| EvalRow {
            threshold,
            flagged: 0,
            correct: 0,
            precision: 0.0,
            recall: 0.0,
        });
        Self {
            label,
            held_out: 0,
            tested: 0,
            comparable: [0; 2],
            squared_error: 0.0,
            apply_advice: None,
            archive_advice: None,
            suggest_knn_percent: None,
            embedded: 0,
            bayes_rows: rows.to_vec(),
            rows: Vec::from(rows),
        }
    }

    fn observe(&mut self, positive: bool, embedded: bool, words: f64, combined: f64) {
        self.tested += 1;
        self.held_out += u32::from(positive);
        self.embedded += u32::from(positive && embedded);
        for (rows, score) in [(&mut self.bayes_rows, words), (&mut self.rows, combined)] {
            for row in rows {
                if score >= row.threshold {
                    row.flagged += 1;
                    row.correct += u32::from(positive);
                }
            }
        }
    }

    /// Incoming mail may be scored before its embedding is ready. A single
    /// saved threshold must work with both paths. Prefer more correct matches,
    /// then fewer errors and finally the higher threshold for identical counts.
    fn advice(&self, last: &Self, policy: Policy) -> Option<ThresholdAdvice> {
        let passes = |sample: &Self, i: usize| {
            sample.tested - sample.held_out >= LabelSettings::MIN_POSITIVES
                && [&sample.rows[i], &sample.bayes_rows[i]].iter().all(|row| {
                    row.flagged >= policy.min_predictions
                        && ratio(row.correct, row.flagged) >= policy.precision
                })
        };
        let i = (0..self.rows.len())
            .filter(|&i| passes(self, i))
            .max_by_key(|&i| {
                let row = &self.rows[i];
                (row.correct, std::cmp::Reverse(row.flagged), i)
            })?;
        // Never search for a different threshold on the validation block.
        if !passes(last, i) {
            return None;
        }
        let row = &last.rows[i];
        let words = &last.bayes_rows[i];
        Some(ThresholdAdvice {
            knn_percent: LabelSettings::DEFAULT_KNN_PERCENT,
            threshold: row.threshold,
            flagged: row.flagged,
            correct: row.correct,
            bayes_flagged: words.flagged,
            bayes_correct: words.correct,
        })
    }

    fn finish(mut self, last: Self) -> Self {
        self.tested += last.tested;
        self.held_out += last.held_out;
        self.embedded += last.embedded;
        for (total, recent) in self
            .rows
            .iter_mut()
            .chain(&mut self.bayes_rows)
            .zip(last.rows.iter().chain(&last.bayes_rows))
        {
            total.flagged += recent.flagged;
            total.correct += recent.correct;
        }
        for row in self.bayes_rows.iter_mut().chain(&mut self.rows) {
            row.precision = ratio(row.correct, row.flagged);
            row.recall = ratio(row.correct, self.held_out);
        }
        self
    }
}

/// Keep the fixed blend as a reference. Selection never sees the final
/// block. Only examples with usable neighbours can distinguish the blends.
const WEIGHTS: [u32; 3] = [LabelSettings::DEFAULT_KNN_PERCENT, 20, 60];

struct Replay {
    earlier: [LabelEval; 3],
    last: [LabelEval; 3],
}

impl Replay {
    fn new(label: &str) -> Self {
        let samples = || WEIGHTS.map(|_| LabelEval::new(label.to_owned()));
        Self {
            earlier: samples(),
            last: samples(),
        }
    }

    fn observe(
        &mut self,
        validation: bool,
        positive: bool,
        embedded: bool,
        signals: bayes::Signals,
    ) {
        let samples = if validation {
            &mut self.last
        } else {
            &mut self.earlier
        };
        for (sample, weight) in samples.iter_mut().zip(WEIGHTS) {
            let combined = bayes::combine(&signals, weight);
            sample.observe(positive, embedded, signals.bayes, combined);
            if signals.knn.is_some() {
                sample.comparable[usize::from(positive)] += 1;
                sample.squared_error += (combined - f64::from(positive)).powi(2);
            }
        }
    }

    fn best(&self) -> usize {
        let baseline = &self.earlier[0];
        // Avoid fitting on one-sided histories or negligible gains.
        if baseline.comparable.iter().any(|&count| count < 10) {
            return 0;
        }
        (1..WEIGHTS.len())
            .filter(|&i| self.earlier[i].squared_error < baseline.squared_error * 0.98)
            .min_by(|&i, &j| {
                self.earlier[i]
                    .squared_error
                    .total_cmp(&self.earlier[j].squared_error)
            })
            .unwrap_or(0)
    }

    fn finish(self) -> LabelEval {
        let i = self.best();
        let last = &self.last[i];
        let validated = i != 0
            && last.comparable.iter().all(|&n| n >= 5)
            && last.squared_error < self.last[0].squared_error;
        // A better fit alone should not cost correct suggestions or add
        // mistakes at the threshold actually used by the message view.
        let candidate = &last.rows[0];
        let reference = &self.last[0].rows[0];
        let suggest = validated
            && candidate.correct >= reference.correct
            && candidate.flagged - candidate.correct <= reference.flagged - reference.correct;
        let advice = |policy| {
            if i != 0 && !validated {
                return None;
            }
            let mut advice = self.earlier[i].advice(last, policy)?;
            advice.knn_percent = WEIGHTS[i];
            Some(advice)
        };
        let apply = advice(APPLY);
        let archive = advice(ARCHIVE);
        // Keep the published rows comparable with the original 60/40 model.
        let [earlier, ..] = self.earlier;
        let [last, ..] = self.last;
        let mut report = earlier.finish(last);
        report.suggest_knn_percent = suggest.then_some(WEIGHTS[i]);
        report.apply_advice = apply;
        report.archive_advice = archive;
        report
    }
}

/// Move a cut to the end of a timestamp group. UUIDs determine a stable
/// order within a tie, never which side of a cut a message belongs to.
fn blocks(sources: &[TagSource]) -> impl Iterator<Item = &[TagSource]> {
    let mut start = 0;
    (1..=BLOCKS).filter_map(move |i| {
        let mut end = (i * sources.len()).div_ceil(BLOCKS);
        if end <= start {
            return None;
        }
        while end < sources.len() && sources[end - 1].received_at == sources[end].received_at {
            end += 1;
        }
        let block = &sources[start..end];
        start = end;
        Some(block)
    })
}

/// One held-out (message, label) pair of the replay.
pub struct Observation<'a> {
    pub source: &'a TagSource,
    pub label: &'a str,
    pub positive: bool,
    pub words: f64,
    pub knn: Option<f64>,
    /// With the default weight, as `LabelEval::rows`.
    pub score: f64,
    /// Held-out block, from 0 to 3.
    pub block: usize,
}

pub(super) fn evaluate(
    sources: &mut [TagSource],
    vectors: &HashMap<MessageId, Vec<f32>>,
) -> Vec<LabelEval> {
    replay(sources, vectors, &mut |_| {})
}

fn replay(
    sources: &mut [TagSource],
    vectors: &HashMap<MessageId, Vec<f32>>,
    observe: &mut dyn FnMut(Observation<'_>),
) -> Vec<LabelEval> {
    sources.sort_unstable_by_key(|s| (s.received_at, *s.id.as_uuid()));
    let mut stats = ModelStats::default();
    let mut reports = BTreeMap::new();
    let mut index = ExactIndex::default();
    let mut history = blocks(sources).peekable();
    let mut trained = 0;
    let mut next_block = 0;
    while let Some(past) = history.next() {
        let Some(&test) = history.peek() else { break };
        let block = next_block;
        next_block += 1;
        for source in past {
            let tokens = features::tokens(source, true);
            bayes::learn(
                &mut stats,
                &Lesson {
                    tokens: &tokens,
                    positives: &source.labels,
                    negatives: &[],
                    weight: if source.labels.is_empty() {
                        UNLABELLED_WEIGHT
                    } else {
                        1.0
                    },
                },
            );
            if let Some(vector) = vectors.get(&source.id) {
                index.push(source.id, vector);
            }
        }
        trained += past.len();
        // Eligibility is evaluated at the start of each block. Once eligible,
        // a label stays in the report, including blocks with no positives.
        for (label, counts) in &stats.labels {
            if counts.positive_docs >= f64::from(LabelSettings::MIN_POSITIVES) {
                reports
                    .entry(label.clone())
                    .or_insert_with(|| Replay::new(label));
            }
        }
        if reports.is_empty() {
            continue;
        }
        let pool = Arc::new(Pool::new(
            sources[..trained]
                .iter()
                .filter(|s| vectors.contains_key(&s.id))
                .map(|s| LabelledExample {
                    message_id: s.id,
                    positives: s.labels.clone(),
                    negatives: vec![],
                }),
        ));
        let validation = trained + test.len() == sources.len();
        for source in test {
            let tokens = features::prediction_tokens(source);
            let near = vectors
                .get(&source.id)
                .map(|v| pool.nearest(&index, "", v, source.id));
            for (label, replay) in &mut reports {
                let Some(words) = bayes::bayes_score(&stats, label, &tokens) else {
                    continue;
                };
                let knn = near.as_ref().and_then(|n| n.share(label));
                let positive = source.labels.contains(label);
                let signals = bayes::Signals { bayes: words, knn };
                observe(Observation {
                    source,
                    label,
                    positive,
                    words,
                    knn,
                    score: bayes::combine(&signals, LabelSettings::DEFAULT_KNN_PERCENT),
                    block,
                });
                replay.observe(validation, positive, near.is_some(), signals);
            }
        }
    }
    reports.into_values().map(Replay::finish).collect()
}

fn ratio(n: u32, d: u32) -> f64 {
    if d == 0 {
        0.0
    } else {
        f64::from(n) / f64::from(d)
    }
}

impl<S, R, C> TaggingService<S, R, C>
where
    S: TaggingStore + 'static,
    R: MailboxReadRepository + 'static,
    C: CommandBus + 'static,
{
    /// Evaluate the account's group (or the account alone). Mail under a
    /// label the user never applied counts against precision.
    pub async fn eval(&self, account: AccountId) -> Result<Vec<LabelEval>, ApplicationError> {
        let (mut sources, vectors) = self.eval_data(account).await?;
        tokio::task::spawn_blocking(move || evaluate(&mut sources, &vectors))
            .await
            .map_err(|e| ApplicationError::Internal(format!("label evaluation: {e}")))
    }

    /// The same replay as `eval`, handing every held-out pair to `observe`.
    /// It exists for measurements run by hand.
    pub async fn eval_each(
        &self,
        account: AccountId,
        mut observe: impl FnMut(Observation<'_>) + Send + 'static,
    ) -> Result<(), ApplicationError> {
        let (mut sources, vectors) = self.eval_data(account).await?;
        tokio::task::spawn_blocking(move || {
            replay(&mut sources, &vectors, &mut observe);
        })
        .await
        .map_err(|e| ApplicationError::Internal(format!("label evaluation: {e}")))
    }

    /// The mail `eval` replays and its vectors.
    async fn eval_data(
        &self,
        account: AccountId,
    ) -> Result<(Vec<TagSource>, HashMap<MessageId, Vec<f32>>), ApplicationError> {
        let scope = self.store.scope_of(account).await?;
        let accounts = self.store.scope_accounts(scope).await?;
        let mut sources = Vec::new();
        for (filter, newest_first, cap) in [
            (SourceFilter::Labelled, false, usize::MAX),
            (SourceFilter::Unlabelled, true, UNLABELLED_SAMPLE),
        ] {
            let mut cursor = None;
            let mut taken = 0;
            while taken < cap {
                let page = self
                    .store
                    .source_page(
                        &accounts,
                        filter,
                        cursor,
                        newest_first,
                        (cap - taken).min(PAGE as usize) as u32,
                    )
                    .await?;
                let Some(last) = page.last().map(|s| s.id) else {
                    break;
                };
                cursor = Some(last);
                taken += page.len();
                if filter == SourceFilter::Labelled {
                    // Do not reward our own predictions or treat an automatic
                    // assignment without a user decision as a known miss.
                    let ids: Vec<_> = page.iter().map(|s| s.id).collect();
                    let automatic = self.store.unconfirmed_labels(&ids).await?;
                    for mut source in page {
                        if let Some(labels) = automatic.get(&source.id) {
                            source.labels.retain(|l| !labels.contains(l));
                        }
                        if !source.labels.is_empty() {
                            sources.push(source);
                        }
                    }
                } else {
                    sources.extend(page);
                }
            }
        }
        let vectors = match self.embedder.as_ref().filter(|_| self.embeddings_enabled()) {
            Some(embedder) => {
                let ids: Vec<_> = sources.iter().map(|s| s.id).collect();
                self.store
                    .vectors(&embedder.model().to_string(), &ids)
                    .await?
            }
            None => HashMap::new(),
        };
        Ok((sources, vectors))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(n: u32) -> LabelEval {
        let mut sample = LabelEval::new("news".into());
        for _ in 0..n {
            sample.observe(true, true, 0.96, 0.96);
        }
        for _ in 0..10 {
            sample.observe(false, true, 0.2, 0.2);
        }
        sample
    }

    fn period(replay: &mut Replay, validation: bool, words: f64, neighbour: Option<f64>) {
        for positive in [false, true] {
            for _ in 0..40 {
                let score = |s: f64| if positive { s } else { 1.0 - s };
                replay.observe(
                    validation,
                    positive,
                    neighbour.is_some(),
                    bayes::Signals {
                        bayes: score(words),
                        knn: neighbour.map(score),
                    },
                );
            }
        }
    }

    #[test]
    fn each_label_can_favour_a_different_signal_or_keep_the_baseline() {
        for (words, neighbour, expected) in [
            (0.85, Some(0.98), 60),
            (0.98, Some(0.85), 20),
            (0.94, Some(0.94), 40),
            (0.94, None, 40),
        ] {
            let mut replay = Replay::new("example");
            period(&mut replay, false, words, neighbour);
            period(&mut replay, true, words, neighbour);
            let report = replay.finish();
            assert_eq!(
                report.suggest_knn_percent,
                (expected != 40).then_some(expected)
            );
            let advice = report.apply_advice.unwrap();
            assert_eq!(advice.knn_percent, expected);
            assert_eq!(advice.correct, 40);
        }
    }

    #[test]
    fn a_reversal_on_recent_mail_vetoes_the_fit_without_selecting_again() {
        let mut replay = Replay::new("news");
        period(&mut replay, false, 0.85, Some(0.98));
        period(&mut replay, true, 0.98, Some(0.85));
        assert_eq!(WEIGHTS[replay.best()], 60);
        let report = replay.finish();
        assert!(report.suggest_knn_percent.is_none());
        assert!(report.apply_advice.is_none());
    }

    #[test]
    fn suggestions_can_improve_even_when_automation_has_too_few_predictions() {
        let mut replay = Replay::new("news");
        for validation in [false, true] {
            for i in 0..24 {
                replay.observe(
                    validation,
                    i < 12,
                    true,
                    bayes::Signals {
                        bayes: 0.5,
                        knn: Some(if i < 12 { 0.7 } else { 0.3 }),
                    },
                );
            }
        }
        let report = replay.finish();
        assert_eq!(report.suggest_knn_percent, Some(60));
        assert!(report.apply_advice.is_none());
    }

    #[test]
    fn sparse_or_one_sided_neighbours_cannot_change_the_weight() {
        let mut replay = Replay::new("news");
        for i in 0..100 {
            replay.observe(
                false,
                i >= 9,
                true,
                bayes::Signals {
                    bayes: 0.7,
                    knn: Some(f64::from(i >= 9)),
                },
            );
        }
        assert_eq!(WEIGHTS[replay.best()], 40);
    }

    #[test]
    fn calibration_needs_support_in_both_periods_and_both_scoring_paths() {
        assert!(sample(29).advice(&sample(50), APPLY).is_none());
        assert!(sample(50).advice(&sample(29), APPLY).is_none());
        assert!(sample(50).advice(&sample(50), ARCHIVE).is_none());
        assert!(sample(200).advice(&sample(200), ARCHIVE).is_some());
        let mut recent = sample(30);
        recent.observe(false, true, 0.99, 0.1);
        assert!(sample(50).advice(&recent, APPLY).is_none());
        assert!(recent.advice(&sample(50), APPLY).is_none());
    }

    #[test]
    fn advice_uses_the_last_block_only_for_validation() {
        let mut earlier = sample(100);
        earlier.observe(true, true, 0.81, 0.81);
        let mut recent = sample(40);
        let advice = earlier.advice(&recent, APPLY).unwrap();
        assert_eq!(advice.threshold, 0.8);
        assert_eq!((advice.correct, advice.flagged), (40, 40));
        // A 0.95 threshold would pass on recent mail, but trying it now
        // would select on the same data used to assess the recommendation.
        recent.observe(false, true, 0.85, 0.85);
        recent.observe(false, true, 0.85, 0.85);
        assert!(earlier.advice(&recent, APPLY).is_none());
    }

    #[test]
    fn replay_keeps_pooled_metrics_and_separate_recent_counts() {
        let mut sources: Vec<_> = (0..250)
            .map(|i| {
                let mut s = if i % 5 == 0 {
                    super::super::tests::source("family@home.example", "cena", &[])
                } else {
                    super::super::tests::source("news@shop.example", "offerte", &["news"])
                };
                s.received_at = chrono::DateTime::from_timestamp(i, 0).unwrap();
                s
            })
            .collect();
        let report = evaluate(&mut sources, &HashMap::new());
        let r = &report[0];
        let advice = r.apply_advice.as_ref().unwrap();
        assert_eq!((advice.correct, advice.bayes_correct), (40, 40));
        assert_eq!(r.held_out, 160);
        assert_eq!(r.rows[3].correct, 160);
        assert!(r.archive_advice.is_none());
    }

    #[test]
    fn replay_observes_the_pairs_behind_the_report() {
        let mut sources: Vec<_> = (0..250)
            .map(|i| {
                let mut s = match i % 5 {
                    0 => super::super::tests::source("family@home.example", "cena", &[]),
                    // Looks like the label without carrying it.
                    1 => super::super::tests::source("news@shop.example", "offerte", &[]),
                    _ => super::super::tests::source("news@shop.example", "offerte", &["news"]),
                };
                s.received_at = chrono::DateTime::from_timestamp(i, 0).unwrap();
                s
            })
            .collect();
        let (mut flagged, mut correct, mut blocks) = (0, 0, [0; 4]);
        let report = replay(&mut sources, &HashMap::new(), &mut |o| {
            assert_eq!(o.label, "news");
            assert_eq!(o.positive, o.source.labels.iter().any(|l| l == o.label));
            assert_eq!((o.knn, o.score), (None, o.words));
            blocks[o.block] += 1;
            if o.score >= THRESHOLDS[3] {
                flagged += 1;
                correct += u32::from(o.positive);
            }
        });
        let row = &report[0].rows[3];
        assert!(row.flagged > 0);
        assert_eq!((flagged, correct), (row.flagged, row.correct));
        assert_eq!(blocks, [50; 4]);
    }
}
