//! Teaching the model: from the labels mail already has, then message by
//! message as they change.

use std::sync::atomic::{AtomicUsize, Ordering};

use chrono::Utc;
use mc_domain::{
    Example, Lesson, MailboxReadRepository, MessageId, Scope, SourceFilter, TagSource, TaggingStore,
};

use super::{PAUSE_AFTER, TaggingService, features, label_mailbox};
use crate::bus::CommandBus;
use crate::error::ApplicationError;

/// Unlabelled mail only says "probably not this label": the user may simply
/// not have got round to it.
pub(super) const UNLABELLED_WEIGHT: f64 = 0.3;
/// How much of the newest unlabelled mail is taken as that background.
pub(super) const UNLABELLED_SAMPLE: usize = 2000;
const PAGE: u32 = 200;
/// A label gone from a message this long after we applied it was taken off
/// by someone; sooner, the change may simply not have arrived yet.
const AUTO_SETTLE: chrono::Duration = chrono::Duration::minutes(5);

pub(super) const LABEL_PREFIX: &str = "l:";

/// Label tokens share the existing reversible counters, but are queried
/// separately from words and never enter automatic classification.
pub(super) fn label_token(label: &str) -> String {
    format!("{LABEL_PREFIX}{label}")
}

pub(super) fn lesson_tokens(source: &TagSource, example: &Example) -> Vec<String> {
    let mut tokens = features::tokens(source, example.with_body);
    tokens.extend(example.positives.iter().map(|l| label_token(l)));
    tokens
}

/// Counts a retrain as over when dropped, however it ends.
struct Retraining<'a>(&'a AtomicUsize);

impl Drop for Retraining<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

impl<S, R, C> TaggingService<S, R, C>
where
    S: TaggingStore + 'static,
    R: MailboxReadRepository + 'static,
    C: CommandBus + 'static,
{
    /// Train every scope that has not been trained from its existing labels.
    pub(super) async fn bootstrap(&self) -> Result<(), ApplicationError> {
        for scope in self.store.scopes().await? {
            if !self.store.is_trained(scope).await? {
                self.train_scope(scope).await?;
            }
        }
        Ok(())
    }

    /// The writer is shared with sync, and the machine with its user: rest
    /// between pages as long as the background speed asks.
    pub(super) async fn breathe(&self) {
        let pause = self.profile().pause;
        if !pause.is_zero() {
            tokio::time::sleep(pause).await;
        }
    }

    /// Forget the scope's counts and teach them again from the mail as it is.
    pub(crate) async fn train_scope(&self, scope: Scope) -> Result<(), ApplicationError> {
        self.retraining.fetch_add(1, Ordering::Relaxed);
        let _done = Retraining(&self.retraining);
        let result = self.learn_scope(scope).await;
        self.lock_activity().retrains.remove(&scope);
        if result.is_ok() {
            self.resume_scope(scope).await;
        }
        result
    }

    async fn learn_scope(&self, scope: Scope) -> Result<(), ApplicationError> {
        self.store.reset(scope).await?;
        self.forget_pools();
        let accounts = self.store.scope_accounts(scope).await?;
        let total = self
            .store
            .count_sources(&accounts, SourceFilter::Labelled)
            .await?
            + self
                .store
                .count_sources(&accounts, SourceFilter::Unlabelled)
                .await?
                .min(UNLABELLED_SAMPLE as u64);
        let mut done = 0;
        let mut cursor = None;
        loop {
            let page = self
                .store
                .source_page(&accounts, SourceFilter::Labelled, cursor, false, PAGE)
                .await?;
            let Some(last) = page.last().map(|s| s.id) else {
                break;
            };
            cursor = Some(last);
            for source in &page {
                self.retrain(source, scope, None, false).await?;
                done += 1;
            }
            self.lock_activity().retrains.insert(scope, (done, total));
            self.breathe().await;
        }
        let mut cursor = None;
        let mut taken = 0;
        while taken < UNLABELLED_SAMPLE {
            let page = self
                .store
                .source_page(&accounts, SourceFilter::Unlabelled, cursor, true, PAGE)
                .await?;
            let Some(last) = page.last().map(|s| s.id) else {
                break;
            };
            cursor = Some(last);
            for source in page.iter().take(UNLABELLED_SAMPLE - taken) {
                self.retrain(source, scope, None, true).await?;
                taken += 1;
                done += 1;
            }
            self.lock_activity().retrains.insert(scope, (done, total));
            self.breathe().await;
        }
        self.store.mark_trained(scope).await?;
        self.forget_pools();
        Ok(())
    }

    /// Bring what the model learnt from this message in line with how it is
    /// now: the old lesson is withdrawn and the new one taught. `reject` adds
    /// a label the message was shown to not belong under. `background`
    /// teaches an unlabelled message that has taught nothing before.
    pub(super) async fn retrain(
        &self,
        source: &TagSource,
        scope: Scope,
        reject: Option<&str>,
        background: bool,
    ) -> Result<(), ApplicationError> {
        self.retrain_after(source, scope, reject, background, &[])
            .await
    }

    /// [`Self::retrain`] on an event saying that the labels `removed` came off.
    pub(super) async fn retrain_after(
        &self,
        source: &TagSource,
        scope: Scope,
        reject: Option<&str>,
        background: bool,
        removed: &[String],
    ) -> Result<(), ApplicationError> {
        // A zero weight is a rejection kept through a reset: its lesson is gone.
        let previous = self.store.example(source.id).await?;

        let mut negatives = previous
            .as_ref()
            .map(|e| e.negatives.clone())
            .unwrap_or_default();
        let mut ours = Vec::new();
        for record in self.store.autos(source.id).await? {
            if source.labels.contains(&record.label) {
                if !record.confirmed {
                    ours.push(record.label);
                }
            } else if removed.contains(&record.label) || Utc::now() - record.at > AUTO_SETTLE {
                // A keyword store the server ignored leaves nothing to
                // remove later; only a server known to keep them can be
                // taken to have had the label taken off. Nor is a label
                // deleted or renamed a word on each of its messages.
                let kept = source.can_label()
                    && (source.keywords
                        || label_mailbox(
                            &self.read.list_mailboxes(&source.account_id).await?,
                            &record.label,
                        )
                        .is_some());
                if !kept {
                    self.store.take_auto(source.id, &record.label).await?;
                } else if self.undone(scope, source.id, &record.label).await? {
                    negatives.push(record.label);
                }
            }
        }
        negatives.extend(reject.map(str::to_owned));
        // Labels we put there say nothing about what the user wants.
        let positives: Vec<String> = source
            .labels
            .iter()
            .filter(|l| !ours.contains(l))
            .cloned()
            .collect();
        negatives.retain(|l| !positives.contains(l));
        negatives.sort();
        negatives.dedup();

        let next = Example {
            message_id: source.id,
            account_id: source.account_id,
            scope: scope.key(),
            weight: if positives.is_empty() {
                UNLABELLED_WEIGHT
            } else {
                1.0
            },
            with_body: source.body.is_some(),
            positives,
            negatives,
        };
        match &previous {
            Some(old) if *old == next => return Ok(()),
            None if next.positives.is_empty() && next.negatives.is_empty() && !background => {
                return Ok(());
            }
            _ => {}
        }
        if let Some(old) = &previous
            && old.weight != 0.0
            && let Some(old_scope) = Scope::from_key(&old.scope)
        {
            self.teach(old_scope, source, old, -old.weight).await?;
        }
        self.teach(scope, source, &next, next.weight).await?;
        self.store.put_example(&next).await?;
        // A correction must also reach the next neighbour search.
        self.pools
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&scope);
        Ok(())
    }

    /// The user took off a label we put on. `false`: it was not ours.
    pub(super) async fn undone(
        &self,
        scope: Scope,
        id: MessageId,
        label: &str,
    ) -> Result<bool, ApplicationError> {
        let (undone, last) = PAUSE_AFTER;
        Ok(self.store.undo_auto(scope, id, label, last, undone).await?)
    }

    async fn teach(
        &self,
        scope: Scope,
        source: &TagSource,
        example: &Example,
        weight: f64,
    ) -> Result<(), ApplicationError> {
        let tokens = lesson_tokens(source, example);
        self.store
            .teach(
                scope,
                Lesson {
                    tokens: &tokens,
                    positives: &example.positives,
                    negatives: &example.negatives,
                    weight,
                },
            )
            .await?;
        Ok(())
    }
}
