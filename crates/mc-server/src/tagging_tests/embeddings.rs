//! The nearest-neighbour signal end to end, with a fake model: nothing is
//! embedded before the user agrees, the backlog is embedded once they do, and
//! neighbours move a suggestion where the words alone would not.

use std::future::Future;
use std::sync::atomic::{AtomicUsize, Ordering};

use mc_domain::{
    Confidence, DomainError, EmbedPurpose, Embedder, MessageBodyStore, ModelId, ModelProfile,
    TaggingStore,
};

use super::*;

/// Two directions: mail about discounts ("scont...") and everything else.
pub(super) struct Fake(
    AtomicUsize,
    std::sync::Mutex<ModelProfile>,
    Option<ModelId>,
    Option<Semaphore>,
);

impl Fake {
    /// Reports a model of the given id, whatever the profile.
    pub(super) fn real(model: ModelId) -> Self {
        Self(
            AtomicUsize::new(0),
            std::sync::Mutex::default(),
            Some(model),
            None,
        )
    }

    fn new() -> Self {
        Self(AtomicUsize::new(0), std::sync::Mutex::default(), None, None)
    }
}

#[async_trait]
impl Embedder for Fake {
    /// "fake@1" for Light, "fake@2" for the others.
    fn model(&self) -> ModelId {
        if let Some(model) = &self.2 {
            return model.clone();
        }
        let revision = if *self.1.lock().unwrap() == ModelProfile::Light {
            "1"
        } else {
            "2"
        };
        ModelId::new("fake", revision)
    }

    fn dims(&self) -> usize {
        2
    }

    fn select(&self, profile: ModelProfile, target: &str) -> Result<(), DomainError> {
        if target != "cpu" {
            return Err(DomainError::Validation("non disponibile".into()));
        }
        *self.1.lock().unwrap() = profile;
        Ok(())
    }

    async fn embed(
        &self,
        texts: Vec<String>,
        purpose: EmbedPurpose,
    ) -> Result<Vec<Vec<f32>>, DomainError> {
        assert_eq!(purpose, EmbedPurpose::Document, "messages are documents");
        self.0.fetch_add(texts.len(), Ordering::SeqCst);
        if let Some(gate) = &self.3 {
            gate.acquire().await.unwrap().forget();
        }
        Ok(texts
            .iter()
            .map(|t| {
                if t.contains("scont") {
                    vec![1.0, 0.0]
                } else {
                    vec![0.0, 1.0]
                }
            })
            .collect())
    }
}

// Generous: CI runners are slow and run every test in parallel.
pub(super) async fn until<F: Future<Output = bool>>(what: &str, mut ready: impl FnMut() -> F) {
    for _ in 0..400 {
        if ready().await {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("never happened: {what}");
}

async fn give_body(world: &World, id: MessageId, text: &str) {
    world
        .repo
        .put_body(&id, Some(text.into()), None, false)
        .await
        .unwrap();
}

async fn auto_apply_after_embedding(reject: bool) {
    let (world, _, commands) = group_with_taught_label().await;
    let store = SqliteTaggingStore::new(world.db.clone());
    let fake = Arc::new(Fake(
        AtomicUsize::new(0),
        Mutex::default(),
        None,
        Some(Semaphore::new(0)),
    ));
    let service = Arc::new(
        Service::new(
            SqliteTaggingStore::new(world.db.clone()),
            world.repo.clone(),
            commands.clone(),
        )
        .with_embedder(fake.clone())
        .with_vector_index(world.vectors()),
    );
    let vectors: Vec<_> = store
        .source_page(
            &[world.account],
            mc_domain::SourceFilter::Any,
            None,
            false,
            100,
        )
        .await
        .unwrap()
        .into_iter()
        .map(|s| {
            let vector = if s.labels.is_empty() {
                vec![0.0, 1.0]
            } else {
                vec![1.0, 0.0]
            };
            (s.id, vector)
        })
        .collect();
    store.put_vectors("fake@1", &vectors).await.unwrap();
    service.set_embeddings(true).await.unwrap();
    service
        .set_label(world.account, "newsletter", LabelMode::Apply, 0.9)
        .await
        .unwrap();
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());

    let (id, arrival) = world
        .message("news@shop.example", "offerte della settimana nove", false)
        .await;
    give_body(&world, id, "sconti").await;
    let body = world
        .record(
            id.to_string(),
            AggregateType::Message,
            DomainEvent::MessageBodyFetched {
                message_id: id,
                attachments: vec![],
            },
        )
        .await;
    for event in [&arrival, &body, &arrival, &body] {
        bus.publish(event.clone());
    }
    wait_for_arrivals(&world, &bus).await;
    until("embedder waiting on the gate", || async {
        fake.0.load(Ordering::SeqCst) == 1
    })
    .await;
    assert!(store.vectors("fake@1", &[id]).await.unwrap().is_empty());
    assert!(commands.0.lock().unwrap().is_empty());
    if reject {
        service.reject(id, "newsletter").await.unwrap();
    }
    fake.3.as_ref().unwrap().add_permits(1);

    until("the message vector stored", || async {
        !store.vectors("fake@1", &[id]).await.unwrap().is_empty()
    })
    .await;
    if reject {
        assert!(commands.0.lock().unwrap().is_empty());
    } else {
        commands_after_apply(&commands, 1).await;
        bus.publish(arrival);
        bus.publish(body);
        wait_for_arrivals(&world, &bus).await;
    }

    // A later embedding and apply drains any jobs queued for the first message.
    let (next, arrival) = world.message("news@shop.example", "offerte", false).await;
    give_body(&world, next, "scontistica").await;
    bus.publish(arrival);
    fake.3.as_ref().unwrap().add_permits(1);
    until("later message vector stored", || async {
        !store.vectors("fake@1", &[next]).await.unwrap().is_empty()
    })
    .await;
    until("later message applied", || async {
        commands.0.lock().unwrap().iter().any(|command| {
            matches!(command, Command::ChangeLabels { message_ids, .. } if *message_ids == [next])
        })
    })
    .await;
    shutdown.cancel();
    let expected = if reject { vec![next] } else { vec![id, next] };
    let seen = commands.0.lock().unwrap().clone();
    assert_eq!(seen.len(), expected.len());
    for (command, id) in seen.iter().zip(expected) {
        assert!(matches!(
            command,
            Command::ChangeLabels { message_ids, add, remove }
                if *message_ids == [id] && *add == [world.label] && remove.is_empty()
        ));
    }
    if reject {
        assert!(
            store
                .example(id)
                .await
                .unwrap()
                .unwrap()
                .negatives
                .iter()
                .any(|label| label == "newsletter")
        );
        assert!(store.autos(id).await.unwrap().is_empty());
    }
}

#[tokio::test]
async fn rejection_while_waiting_for_a_vector_prevents_auto_apply() {
    auto_apply_after_embedding(true).await;
}

#[tokio::test]
async fn duplicate_events_apply_only_once_after_the_vector_lands() {
    auto_apply_after_embedding(false).await;
}

async fn confidence(service: &Service, id: MessageId) -> Option<Confidence> {
    let tags = service.tags_for(id).await.unwrap();
    tags.suggestions
        .iter()
        .find(|s| s.label == "newsletter")
        .map(|s| s.confidence)
}

#[tokio::test]
async fn neighbours_join_the_words_once_the_user_agrees() {
    let (world, _, _) = group_with_taught_label().await;
    let fake = Arc::new(Fake::new());
    let service = Arc::new(
        Service::new(
            SqliteTaggingStore::new(world.db.clone()),
            world.repo.clone(),
            Arc::new(Recording::default()),
        )
        .with_embedder(fake.clone())
        .with_vector_index(world.vectors()),
    );
    let store = SqliteTaggingStore::new(world.db.clone());
    // `group_with_taught_label` made 8 labelled "offerte" and 8 plain "cena".
    let ids: Vec<(MessageId, bool)> = {
        let accounts = vec![world.account];
        store
            .source_page(&accounts, mc_domain::SourceFilter::Any, None, false, 100)
            .await
            .unwrap()
            .into_iter()
            .map(|s| (s.id, s.subject.starts_with("offerte")))
            .collect()
    };
    for &(id, news) in &ids {
        give_body(&world, id, if news { "sconti" } else { "cena" }).await;
    }
    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();
    service
        .set_label(world.account, "newsletter", LabelMode::Suggest, 0.9)
        .await
        .unwrap();

    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());

    // A stranger with an unseen body, near the dinner mail: the words know nothing and fall back on how
    // common the label is. A regular sender of the newsletter, but about dinner.
    let (stranger, a1) = world.message("y@new.example", "ciao", false).await;
    give_body(&world, stranger, "qqqq").await;
    let (regular, a2) = world
        .message("news@shop.example", "offerte nuove", false)
        .await;
    give_body(&world, regular, "cena").await;
    bus.publish(a1);
    bus.publish(a2);

    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(
        fake.0.load(Ordering::SeqCst),
        0,
        "nothing is embedded without consent"
    );
    assert!(
        store
            .vectors("fake@1", &[stranger])
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        confidence(&service, stranger).await,
        Some(Confidence::Medium)
    );
    assert_eq!(confidence(&service, regular).await, Some(Confidence::High));

    service.set_embeddings(true).await.unwrap();
    until("the backlog is embedded", || async {
        fake.0.load(Ordering::SeqCst) == ids.len() + 2
    })
    .await;
    assert_eq!(
        store
            .vectors("fake@1", &[stranger, regular])
            .await
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        confidence(&service, stranger).await,
        None,
        "its neighbours are not newsletters"
    );
    assert_ne!(confidence(&service, regular).await, Some(Confidence::High));

    service.set_embeddings(false).await.unwrap();
    assert_eq!(
        confidence(&service, stranger).await,
        Some(Confidence::Medium)
    );
    assert_eq!(confidence(&service, regular).await, Some(Confidence::High));
    shutdown.cancel();
}

#[tokio::test]
async fn the_backlog_waits_while_a_scope_is_being_retrained() {
    let (world, _, _) = group_with_taught_label().await;
    let fake = Arc::new(Fake::new());
    let service = Arc::new(
        Service::new(
            SqliteTaggingStore::new(world.db.clone()),
            world.repo.clone(),
            Arc::new(Recording::default()),
        )
        .with_embedder(fake.clone())
        .with_vector_index(world.vectors()),
    );
    let store = SqliteTaggingStore::new(world.db.clone());
    let accounts = vec![world.account];
    let ids: Vec<_> = store
        .source_page(&accounts, mc_domain::SourceFilter::Any, None, false, 100)
        .await
        .unwrap()
        .into_iter()
        .map(|s| s.id)
        .collect();
    for &id in &ids {
        give_body(&world, id, "cena").await;
    }
    // The retrain rests between pages (500 ms at the normal speed), so it
    // is under way for about a second after the service starts.
    store.set_embeddings_enabled(true).await.unwrap();
    store
        .mark_untrained(mc_domain::Scope::Group(GroupId::DEFAULT))
        .await
        .unwrap();
    let shutdown = CancellationToken::new();
    service.spawn(InProcessEventBus::new(16).subscribe(), shutdown.clone());

    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(
        fake.0.load(Ordering::SeqCst),
        0,
        "embedding waits for the retrain"
    );
    assert!(
        !store
            .is_trained(mc_domain::Scope::Group(GroupId::DEFAULT))
            .await
            .unwrap()
    );

    until("the backlog is embedded after the retrain", || async {
        fake.0.load(Ordering::SeqCst) == ids.len()
    })
    .await;
    assert!(
        store
            .is_trained(mc_domain::Scope::Group(GroupId::DEFAULT))
            .await
            .unwrap()
    );
    shutdown.cancel();
}

#[tokio::test]
async fn a_new_model_embeds_the_mail_again_and_a_refused_target_changes_nothing() {
    let (world, _, _) = group_with_taught_label().await;
    let fake = Arc::new(Fake::new());
    let service = Arc::new(
        Service::new(
            SqliteTaggingStore::new(world.db.clone()),
            world.repo.clone(),
            Arc::new(Recording::default()),
        )
        .with_embedder(fake.clone())
        .with_vector_index(world.vectors()),
    );
    let store = SqliteTaggingStore::new(world.db.clone());
    let accounts = vec![world.account];
    let ids: Vec<_> = store
        .source_page(&accounts, mc_domain::SourceFilter::Any, None, false, 100)
        .await
        .unwrap()
        .into_iter()
        .map(|s| s.id)
        .collect();
    for &id in &ids {
        give_body(&world, id, "cena").await;
    }
    assert_eq!(service.model_profile(), ModelProfile::Light);
    assert_eq!(service.execution_target(), "cpu");

    let shutdown = CancellationToken::new();
    service.spawn(InProcessEventBus::new(16).subscribe(), shutdown.clone());
    service.set_embeddings(true).await.unwrap();
    until("embedded with the first model", || async {
        fake.0.load(Ordering::SeqCst) == ids.len()
    })
    .await;
    assert_eq!(
        store.vectors("fake@1", &ids).await.unwrap().len(),
        ids.len()
    );

    service
        .set_model_profile(ModelProfile::Balanced)
        .await
        .unwrap();
    until("embedded again with the second", || async {
        fake.0.load(Ordering::SeqCst) == 2 * ids.len()
    })
    .await;
    assert_eq!(
        store.vectors("fake@2", &ids).await.unwrap().len(),
        ids.len()
    );
    assert_eq!(store.model_profile().await.unwrap(), ModelProfile::Balanced);

    assert!(service.set_execution_target("gpu-cuda").await.is_err());
    assert_eq!(service.execution_target(), "cpu");
    assert_eq!(store.execution_target().await.unwrap(), "cpu");
    shutdown.cancel();
}

#[tokio::test]
async fn calibrated_weight_is_used_for_suggestions_and_previews_and_survives_manual_edits() {
    let (world, _, _) = group_with_taught_label().await;
    let service = Service::new(
        SqliteTaggingStore::new(world.db.clone()),
        world.repo.clone(),
        Arc::new(Recording::default()),
    )
    .with_embedder(Arc::new(Fake::new()))
    .with_vector_index(world.vectors());
    let store = SqliteTaggingStore::new(world.db.clone());
    let news = store
        .source_page(
            &[world.account],
            mc_domain::SourceFilter::Labelled,
            None,
            false,
            1,
        )
        .await
        .unwrap()[0]
        .id;
    let (id, _) = world
        .message("new@elsewhere.example", "unseen", false)
        .await;
    store
        .put_vectors("fake@1", &[(news, vec![1.0, 0.0]), (id, vec![1.0, 0.0])])
        .await
        .unwrap();
    service.set_embeddings(true).await.unwrap();
    let account = world.account;
    service
        .set_label_with_weight(account, "newsletter", LabelMode::Suggest, 0.9, Some(60))
        .await
        .unwrap();
    assert_eq!(confidence(&service, id).await, Some(Confidence::High));
    let preview = service
        .preview_apply_with_weight(account, "newsletter", LabelMode::Apply, 0.9, Some(20))
        .await
        .unwrap();
    assert_eq!(preview.to_label, 0);
    let preview = service
        .preview_apply(account, "newsletter", LabelMode::Apply, 0.9)
        .await
        .unwrap();
    assert_eq!(preview.to_label, 1);
    let saved = service
        .set_label(account, "newsletter", LabelMode::Suggest, 0.95)
        .await
        .unwrap();
    assert_eq!(saved.settings.knn_percent, 60);
    assert!(
        service
            .set_label_with_weight(account, "newsletter", LabelMode::Apply, 0.9, Some(99))
            .await
            .is_err()
    );
    service.set_embeddings(false).await.unwrap();
    assert_eq!(confidence(&service, id).await, Some(Confidence::Medium));
}
