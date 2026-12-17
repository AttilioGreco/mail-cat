//! One-vs-rest naive Bayes over presence of tokens, on the counts the
//! store keeps (see migration 8). A token's evidence is shrunk towards "no
//! information" when it has been seen few times, so a token that appeared
//! once under another label cannot vouch for this one.

use mc_domain::{LabelStats, Lesson, ModelStats, Score};

use super::knn::Nearest;

/// Pseudo-documents pulling a token's rate towards the label's base rate.
const SHRINK: f64 = 2.0;
/// Most evidence one token may carry (log-odds) and how many tokens count:
/// words of one message are correlated, and uncapped naive Bayes is
/// overconfident on long mail.
const MAX_EVIDENCE: f64 = 3.0;
const TOP_TOKENS: usize = 15;

/// What each signal says about a (message, label). `knn` is `None` while the
/// message has no embedding, or nothing is close to it.
pub struct Signals {
    pub bayes: f64,
    pub knn: Option<f64>,
}

/// The confidence in [0, 1] from the available signals.
pub fn combine(signals: &Signals, knn_percent: u32) -> f64 {
    let Some(knn) = signals.knn else {
        return signals.bayes;
    };
    let weight = f64::from(knn_percent) / 100.0;
    let score = (1.0 - weight) * signals.bayes + weight * knn;
    // Unanimous disagreement must not produce a suggestion, even if the
    // word score rounds to one or the fitted blend favours words.
    if knn == 0.0 {
        score.min(mc_domain::Confidence::MEDIUM_FROM.next_down())
    } else {
        score
    }
}

/// Apply a lesson to in-memory counts: the arithmetic the store performs in
/// SQL, so a model can be built and tested without a database.
pub fn learn(stats: &mut ModelStats, lesson: &Lesson) {
    let w = lesson.weight;
    stats.documents += w;
    for token in lesson.tokens {
        *stats.corpus.entry(token.clone()).or_default() += w;
    }
    for (labels, positive) in [(lesson.positives, true), (lesson.negatives, false)] {
        let amount = if positive { w } else { w.signum() };
        for label in labels {
            let counts = stats.labels.entry(label.clone()).or_default();
            if positive {
                counts.positive_docs += amount;
            } else {
                counts.negative_docs += amount;
            }
            for token in lesson.tokens {
                let cell = counts.tokens.entry(token.clone()).or_default();
                if positive {
                    cell.0 += amount;
                } else {
                    cell.1 += amount;
                }
            }
        }
    }
}

fn logit(p: f64) -> f64 {
    (p / (1.0 - p)).ln()
}

fn sigmoid(x: f64) -> f64 {
    1.0 / (1.0 + (-x).exp())
}

/// How strongly the tokens say the message belongs under `label`; `None`
/// while the label has no positive example.
pub fn bayes_score(stats: &ModelStats, label: &str, tokens: &[String]) -> Option<f64> {
    let counts: &LabelStats = stats.labels.get(label).filter(|c| c.positive_docs >= 1.0)?;
    let negative_docs = (stats.documents - counts.positive_docs + counts.negative_docs).max(0.0);
    // Clamped away from 0 and 1 so the logits below are finite.
    let base =
        (counts.positive_docs / (counts.positive_docs + negative_docs)).clamp(1e-4, 1.0 - 1e-4);
    let prior = logit(base);

    let mut evidence: Vec<f64> = tokens
        .iter()
        .filter_map(|token| {
            let corpus = *stats.corpus.get(token)?;
            let (positive, explicit_negative) =
                counts.tokens.get(token).copied().unwrap_or_default();
            let negative = (corpus - positive).max(0.0) + explicit_negative;
            let rate = (positive + SHRINK * base) / (positive + negative + SHRINK);
            let e = logit(rate.clamp(1e-4, 1.0 - 1e-4)) - prior;
            // A single quoted phrase or footer can supply all 15 strongest
            // words for a rare label. Require recurrence for positive body
            // evidence, keeping negative evidence and envelope clues intact.
            if e > 0.0 && positive < 2.0 && token.starts_with("b:") {
                return None;
            }
            Some(e.clamp(-MAX_EVIDENCE, MAX_EVIDENCE))
        })
        .collect();
    evidence.sort_by(|a, b| b.abs().total_cmp(&a.abs()));
    Some(sigmoid(
        prior + evidence.iter().take(TOP_TOKENS).sum::<f64>(),
    ))
}

/// The confidence that the message belongs under `label`.
pub fn score(
    stats: &ModelStats,
    label: &str,
    tokens: &[String],
    nearest: Option<&Nearest>,
    knn_percent: u32,
) -> Option<f64> {
    let bayes = bayes_score(stats, label, tokens)?;
    let knn = nearest.and_then(|n| n.share(label));
    Some(combine(&Signals { bayes, knn }, knn_percent))
}

/// Combined scores of the message for each of `labels`, best first.
pub fn scores<'a>(
    stats: &ModelStats,
    labels: impl IntoIterator<Item = &'a mc_domain::LabelSettings>,
    tokens: &[String],
    nearest: Option<&Nearest>,
) -> Vec<Score> {
    let mut scored: Vec<Score> = labels
        .into_iter()
        .filter_map(|setting| {
            Some(Score {
                label: setting.label.clone(),
                score: score(stats, &setting.label, tokens, nearest, setting.knn_percent)?,
            })
        })
        .collect();
    scored.sort_by(|a, b| b.score.total_cmp(&a.score));
    scored
}

/// A recurring pair can independently suggest a missing label. Take only the
/// strongest association: related labels are not independent votes.
pub(super) fn include_pairs(stats: &ModelStats, context: &[String], scores: &mut [Score]) {
    if context.is_empty() || stats.documents <= 0.0 {
        return;
    }
    for score in scores.iter_mut() {
        let counts = &stats.labels[&score.label];
        let base = counts.positive_docs / stats.documents;
        for token in context {
            let Some(&(together, rejected)) = counts.tokens.get(token) else {
                continue;
            };
            if together < f64::from(mc_domain::LabelSettings::MIN_POSITIVES) {
                continue;
            }
            // Two virtual misses temper small samples. Explicit rejections
            // carry extra weight, just as in the word model.
            let paired = together / (stats.corpus[token] + rejected + SHRINK);
            if paired > base {
                score.score = score.score.max(paired);
            }
        }
    }
    scores.sort_by(|a, b| b.score.total_cmp(&a.score));
}
