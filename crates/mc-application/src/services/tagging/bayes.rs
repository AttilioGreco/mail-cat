//! One-vs-rest naive Bayes over presence of tokens, on the counts the
//! store keeps (see migration 8). A token's evidence is shrunk towards "no
//! information" when it has been seen few times, so a token that appeared
//! once under another label cannot vouch for this one.

use mc_domain::{LabelStats, Lesson, ModelStats, Score};

use super::Reason;
use super::knn::Nearest;

/// Pseudo-documents pulling a token's rate towards the label's base rate.
const SHRINK: f64 = 2.0;
/// Most evidence one token may carry (log-odds) and how many tokens count:
/// words of one message are correlated, and uncapped naive Bayes is
/// overconfident on long mail.
const MAX_EVIDENCE: f64 = 3.0;
const TOP_TOKENS: usize = 15;
/// Most words quoted to the user as a reason.
const REASON_WORDS: usize = 3;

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

/// What the word model knows of one label.
struct LabelModel<'a> {
    counts: &'a LabelStats,
    negative_docs: f64,
    base: f64,
}

/// `None` while the label has no positive example.
fn label_model<'a>(stats: &'a ModelStats, label: &str) -> Option<LabelModel<'a>> {
    let counts = stats.labels.get(label).filter(|c| c.positive_docs >= 1.0)?;
    let negative_docs = (stats.documents - counts.positive_docs + counts.negative_docs).max(0.0);
    // Clamped away from 0 and 1 so the logits below are finite.
    let base =
        (counts.positive_docs / (counts.positive_docs + negative_docs)).clamp(1e-4, 1.0 - 1e-4);
    Some(LabelModel {
        counts,
        negative_docs,
        base,
    })
}

/// The evidence of each token that counts for or against the label,
/// strongest first; the score adds up the first `TOP_TOKENS`.
fn evidence<'t>(
    stats: &ModelStats,
    model: &LabelModel<'_>,
    tokens: &'t [String],
) -> Vec<(&'t str, f64)> {
    let base = model.base;
    let prior = logit(base);
    let mut evidence: Vec<(&str, f64)> = tokens
        .iter()
        .filter_map(|token| {
            let corpus = *stats.corpus.get(token)?;
            let (positive, explicit_negative) =
                model.counts.tokens.get(token).copied().unwrap_or_default();
            let negative = (corpus - positive).max(0.0) + explicit_negative;
            let rate = (positive + SHRINK * base) / (positive + negative + SHRINK);
            let e = logit(rate.clamp(1e-4, 1.0 - 1e-4)) - prior;
            // A single quoted phrase or footer can supply all 15 strongest
            // words for a rare label. Require recurrence for positive body
            // evidence, keeping negative evidence and envelope clues intact.
            if e > 0.0 && positive < 2.0 && token.starts_with("b:") {
                return None;
            }
            Some((token.as_str(), e.clamp(-MAX_EVIDENCE, MAX_EVIDENCE)))
        })
        .collect();
    evidence.sort_by(|a, b| b.1.abs().total_cmp(&a.1.abs()));
    evidence
}

/// How strongly the tokens say the message belongs under `label`; `None`
/// while the label has no positive example.
pub fn bayes_score(stats: &ModelStats, label: &str, tokens: &[String]) -> Option<f64> {
    let model = label_model(stats, label)?;
    let LabelModel {
        counts,
        negative_docs,
        base,
    } = model;
    let prior = logit(base);

    // A dominant label can have a prior near 1 during cold start. A shared
    // domain or bulk flag alone cannot justify filing an unfamiliar message.
    let evidence = evidence(stats, &model, tokens);
    let matched = evidence.iter().any(|&(token, _)| {
        let positive = counts.tokens.get(token).map_or(0.0, |c| c.0);
        positive >= 1.0
            && (exact_route(token)
                || token.starts_with("s:")
                || (token.starts_with("b:") && positive >= 2.0))
    });
    let score = sigmoid(prior + evidence.iter().take(TOP_TOKENS).map(|e| e.1).sum::<f64>());
    // With no counterexamples the prior is artificially near one. In a
    // mixed history retain the learned prior for the calibrated vector blend,
    // but broad headers alone should never promote it to high confidence.
    Some(if matched {
        score
    } else if negative_docs < 1e-8 {
        score.min(0.5_f64.next_down())
    } else {
        score
            .min(base)
            .min(mc_domain::Confidence::HIGH_FROM.next_down())
    })
}

/// What in the tokens speaks for `label`: the List-ID and sender that carried
/// it before, then the words weighing most in the score.
pub(super) fn explain(stats: &ModelStats, label: &str, tokens: &[String]) -> Vec<Reason> {
    let Some(model) = label_model(stats, label) else {
        return Vec::new();
    };
    let evidence = evidence(stats, &model, tokens);
    let route = |prefix: &str| {
        evidence.iter().find_map(|&(token, e)| {
            let id = token.strip_prefix(prefix).filter(|_| exact_route(token))?;
            let positive = model.counts.tokens.get(token).map_or(0.0, |c| c.0);
            (e > 0.0 && positive >= 1.0).then(|| id.to_string())
        })
    };
    let mut reasons = Vec::new();
    reasons.extend(route("h:list:").map(Reason::List));
    reasons.extend(route("f:").map(Reason::Sender));
    let mut words: Vec<String> = Vec::new();
    for &(token, e) in evidence.iter().take(TOP_TOKENS) {
        let word = token
            .strip_prefix("s:")
            .or_else(|| token.strip_prefix("b:"));
        if let Some(word) = word.filter(|_| e > 0.0)
            && words.len() < REASON_WORDS
            && !words.iter().any(|w| w == word)
        {
            words.push(word.to_string());
        }
    }
    if !words.is_empty() {
        reasons.push(Reason::Words(words));
    }
    reasons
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

fn exact_route(token: &str) -> bool {
    token
        .strip_prefix("h:list:")
        .is_some_and(|id| !id.trim().is_empty())
        || token
            .strip_prefix("f:")
            .and_then(|s| s.rsplit_once('@'))
            .is_some_and(|(local, domain)| !local.is_empty() && !domain.is_empty())
}

/// Suggest only. A more specific List-ID takes precedence over the sender.
/// A conflicting observation (including unlabelled mail in the training
/// sample) or a rejection invalidates the association. Never stack votes.
pub(super) fn include_consistent_routes(
    stats: &ModelStats,
    tokens: &[String],
    scores: &mut [Score],
) {
    let Some(route) = tokens
        .iter()
        .filter(|t| exact_route(t))
        .max_by_key(|t| t.starts_with("h:list:"))
    else {
        return;
    };
    let Some(&seen) = stats.corpus.get(route) else {
        return;
    };
    for score in scores.iter_mut() {
        let Some(&(positive, rejected)) = stats
            .labels
            .get(&score.label)
            .and_then(|c| c.tokens.get(route))
        else {
            continue;
        };
        if positive >= f64::from(mc_domain::LabelSettings::MIN_POSITIVES)
            && rejected == 0.0
            && (seen - positive).abs() < 1e-8
        {
            score.score = score.score.max(mc_domain::Confidence::MEDIUM_FROM);
        }
    }
    scores.sort_by(|a, b| b.score.total_cmp(&a.score));
}

/// The label in `context` most often found with `label`, if the two go
/// together more than the label occurs anyway, and how strongly.
pub(super) fn strongest_pair<'c>(
    stats: &ModelStats,
    label: &str,
    context: &'c [String],
) -> Option<(&'c str, f64)> {
    let counts = stats.labels.get(label).filter(|_| stats.documents > 0.0)?;
    let base = counts.positive_docs / stats.documents;
    context
        .iter()
        .filter_map(|token| {
            let &(together, rejected) = counts.tokens.get(token)?;
            if together < f64::from(mc_domain::LabelSettings::MIN_POSITIVES) {
                return None;
            }
            // Two virtual misses temper small samples. Explicit rejections
            // carry extra weight, just as in the word model.
            let paired = together / (stats.corpus[token] + rejected + SHRINK);
            (paired > base).then_some((token.as_str(), paired))
        })
        .max_by(|a, b| a.1.total_cmp(&b.1))
}

/// A recurring pair can independently suggest a missing label. Take only the
/// strongest association: related labels are not independent votes.
pub(super) fn include_pairs(stats: &ModelStats, context: &[String], scores: &mut [Score]) {
    if context.is_empty() || stats.documents <= 0.0 {
        return;
    }
    for score in scores.iter_mut() {
        if let Some((_, paired)) = strongest_pair(stats, &score.label, context) {
            score.score = score.score.max(paired);
        }
    }
    scores.sort_by(|a, b| b.score.total_cmp(&a.score));
}
