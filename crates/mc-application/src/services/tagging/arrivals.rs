//! New mail whose automatic labels wait for its body or its vector.
//!
//! Only mail announced as received is written down here. Vectors made while
//! rebuilding the index, and bodies fetched for mail that was already there
//! (opened by the user, reached by the backfill), never act on it. The list is in memory: after a
//! restart, or once the wait is over, the message just stays where it is.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};

use chrono::{DateTime, Duration, Utc};
use tracing::warn;

use mc_domain::{MailboxReadRepository, MessageId, ModelId, Scope, TagSource, TaggingStore};

use super::{News, TaggingService};
use crate::bus::CommandBus;
use crate::error::ApplicationError;

/// Short enough that a label does not turn up on mail the user has long since
/// dealt with. By the clock on the wall: a laptop asleep still ages its mail.
const MAX_WAIT: Duration = Duration::hours(24);

struct Waiting {
    scope: Scope,
    /// Whose vector decides; `None`: words only.
    model: Option<ModelId>,
    since: DateTime<Utc>,
}

#[derive(Default)]
pub(super) struct Arrivals {
    waiting: Mutex<HashMap<MessageId, Waiting>>,
    /// An arrival started waiting for a vector since the backlog last asked.
    needs_vector: AtomicBool,
}

impl Arrivals {
    fn lock(&self) -> MutexGuard<'_, HashMap<MessageId, Waiting>> {
        self.waiting.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wait(&self, id: MessageId, scope: Scope, model: Option<ModelId>, now: DateTime<Utc>) {
        let mut waiting = self.lock();
        waiting.retain(|_, w| now - w.since < MAX_WAIT);
        // A repeated event does not extend the wait.
        let since = waiting
            .get(&id)
            .filter(|w| w.scope == scope && w.model == model)
            .map_or(now, |w| w.since);
        waiting.insert(
            id,
            Waiting {
                scope,
                model,
                since,
            },
        );
    }

    /// The scope `id` is waiting in, if it still waits for this model.
    fn scope_of(
        &self,
        id: MessageId,
        model: Option<&ModelId>,
        now: DateTime<Utc>,
    ) -> Option<Scope> {
        self.lock()
            .get(&id)
            .filter(|w| w.model.as_ref() == model && now - w.since < MAX_WAIT)
            .map(|w| w.scope)
    }

    fn waiting_in(&self, scope: Scope) -> Vec<MessageId> {
        self.lock()
            .iter()
            .filter(|(_, w)| w.scope == scope)
            .map(|(id, _)| *id)
            .collect()
    }

    fn done(&self, id: MessageId) {
        self.lock().remove(&id);
    }

    pub(super) fn clear(&self) {
        self.lock().clear();
    }

    /// Whether the backlog should start over from the newest mail.
    pub(super) fn take_needs_vector(&self) -> bool {
        self.needs_vector.swap(false, Ordering::Relaxed)
    }
}

impl<S, R, C> TaggingService<S, R, C>
where
    S: TaggingStore + 'static,
    R: MailboxReadRepository + 'static,
    C: CommandBus + 'static,
{
    /// The model whose vectors decisions rely on; `None`: words only.
    fn deciding_model(&self) -> Option<ModelId> {
        self.embedder
            .as_ref()
            .filter(|_| self.vectors.is_some() && self.embeddings_enabled())
            .map(|e| e.model())
    }

    /// Whether decisions rely on vectors and this message has none yet.
    pub(super) async fn lacks_vector(&self, id: MessageId) -> Result<bool, ApplicationError> {
        let Some(model) = self.deciding_model() else {
            return Ok(false);
        };
        Ok(self
            .store
            .vectors(&model.to_string(), &[id])
            .await?
            .is_empty())
    }

    /// Queue the labels of new mail, or of an arrival whose body came in
    /// later: now, or once the vector and the scope's training are there.
    pub(super) async fn decide_arrival(
        &self,
        source: &TagSource,
        scope: Scope,
        news: News,
    ) -> Result<(), ApplicationError> {
        let (now, model) = (Utc::now(), self.deciding_model());
        if news == News::Received {
            if self.applying(source, scope).await?.is_empty() {
                return Ok(());
            }
            // Written down before looking: a vector or a training that lands
            // in between is then seen either here or by who finished it.
            self.arrivals.wait(source.id, scope, model.clone(), now);
        } else if self.arrivals.scope_of(source.id, model.as_ref(), now) != Some(scope) {
            return Ok(());
        }
        self.decide_if_ready(source, scope, model.is_some()).await
    }

    /// Decide on an arrival if all it waits for is there. It stays on the list
    /// otherwise, and after an error.
    async fn decide_if_ready(
        &self,
        source: &TagSource,
        scope: Scope,
        by_vector: bool,
    ) -> Result<(), ApplicationError> {
        if self.lacks_vector(source.id).await? {
            self.arrivals.needs_vector.store(true, Ordering::Relaxed);
            return Ok(());
        }
        if !self.store.is_trained(scope).await? {
            return Ok(());
        }
        self.queue_auto(source, scope).await?;
        // By words alone the envelope may do; the body gets a second say.
        if by_vector || source.body.is_some() {
            self.arrivals.done(source.id);
        }
        Ok(())
    }

    /// Decide on the arrivals of a scope that was just trained.
    pub(super) async fn resume_scope(&self, scope: Scope) {
        self.resume_arrivals(self.arrivals.waiting_in(scope)).await;
    }

    /// Decide on the arrivals among `ids`, whose vectors were just stored.
    pub(super) async fn resume_arrivals(&self, ids: Vec<MessageId>) {
        let (now, model) = (Utc::now(), self.deciding_model());
        for id in ids {
            let Some(scope) = self.arrivals.scope_of(id, model.as_ref(), now) else {
                continue;
            };
            let settled = async {
                let Some(source) = self.store.sources(&[id]).await?.pop() else {
                    self.arrivals.done(id);
                    return Ok(());
                };
                // Moved to another group meanwhile: not what was waiting.
                if self.store.scope_of(source.account_id).await? != scope {
                    self.arrivals.done(id);
                    return Ok(());
                }
                self.decide_if_ready(&source, scope, model.is_some()).await
            }
            .await;
            if let Err::<(), ApplicationError>(e) = settled {
                warn!(message_id = %id, error = %e, "label classifier: arrival not decided");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mc_domain::GroupId;

    #[test]
    fn an_arrival_waits_for_its_model_and_only_in_time() {
        let scope = Scope::Group(GroupId::DEFAULT);
        let (model, other) = (ModelId::new("m", "1"), ModelId::new("m", "2"));
        let (arrivals, id, start) = (Arrivals::default(), MessageId::new(), Utc::now());
        let model = Some(&model);

        assert_eq!(arrivals.scope_of(id, model, start), None, "never announced");
        arrivals.wait(id, scope, model.cloned(), start);
        assert_eq!(arrivals.scope_of(id, model, start), Some(scope));
        assert_eq!(arrivals.waiting_in(scope), [id]);
        assert_eq!(arrivals.scope_of(id, Some(&other), start), None);
        assert_eq!(arrivals.scope_of(id, None, start), None, "words only now");

        arrivals.wait(id, scope, model.cloned(), start + MAX_WAIT / 2);
        assert_eq!(
            arrivals.scope_of(id, model, start + MAX_WAIT),
            None,
            "a repeated event does not extend the wait"
        );
        arrivals.done(id);
        assert!(arrivals.waiting_in(scope).is_empty());
    }
}
