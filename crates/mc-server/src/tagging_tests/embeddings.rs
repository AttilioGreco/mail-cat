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
            // A closed gate is a model that fails.
            gate.acquire()
                .await
                .map_err(|e| DomainError::Provider(e.to_string()))?
                .forget();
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

/// The taught group with every example embedded, the user's consent, and the
/// label acting by itself in `mode`. `gate` holds the model back when given.
async fn acting_on_vectors(
    mode: LabelMode,
    gate: Option<Semaphore>,
) -> (World, Arc<Recording>, Arc<Fake>, Arc<Service>) {
    let (world, _, commands) = group_with_taught_label().await;
    let fake = Arc::new(Fake(AtomicUsize::new(0), Mutex::default(), None, gate));
    let service = embedding_service(&world, &commands, &fake);
    embed_examples(&world, "fake@1").await;
    service.set_embeddings(true).await.unwrap();
    service
        .set_label(world.account, "newsletter", mode, 0.9)
        .await
        .unwrap();
    (world, commands, fake, service)
}

/// Gives the examples `model`'s vectors, in place of any other model's: a
/// message keeps one. They have no body, so the worker leaves them alone.
async fn embed_examples(world: &World, model: &str) {
    let store = SqliteTaggingStore::new(world.db.clone());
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
        .filter(|s| s.body.is_none())
        .map(|s| {
            let vector = if s.labels.is_empty() {
                vec![0.0, 1.0]
            } else {
                vec![1.0, 0.0]
            };
            (s.id, vector)
        })
        .collect();
    store.put_vectors(model, &vectors).await.unwrap();
}

/// A server start over the world's database.
fn embedding_service(world: &World, commands: &Arc<Recording>, fake: &Arc<Fake>) -> Arc<Service> {
    Arc::new(
        Service::new(
            SqliteTaggingStore::new(world.db.clone()),
            world.repo.clone(),
            commands.clone(),
        )
        .with_embedder(fake.clone())
        .with_vector_index(world.vectors()),
    )
}

async fn body_fetched(world: &World, id: MessageId) -> mc_domain::EventEnvelope {
    world
        .record(
            id.to_string(),
            AggregateType::Message,
            DomainEvent::MessageBodyFetched {
                message_id: id,
                attachments: vec![],
            },
        )
        .await
}

async fn auto_apply_after_embedding(reject: bool) {
    let (world, commands, fake, service) =
        acting_on_vectors(LabelMode::Apply, Some(Semaphore::new(0))).await;
    let store = SqliteTaggingStore::new(world.db.clone());
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());

    let (id, arrival) = world
        .message("news@shop.example", "offerte della settimana nove", false)
        .await;
    give_body(&world, id, "sconti").await;
    let body = body_fetched(&world, id).await;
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

/// Inbox mail that would be filed if it were arriving, received `age` ago.
async fn fitting_mail(
    world: &World,
    age: chrono::Duration,
) -> (MessageId, mc_domain::EventEnvelope) {
    let (id, arrival) = world
        .message_at(
            world.account,
            world.inbox,
            None,
            vec![],
            "news@shop.example",
            "offerte della settimana nove",
            Utc::now() - age,
        )
        .await;
    give_body(world, id, "sconti").await;
    (id, arrival)
}

async fn embedded(world: &World, model: &str, id: MessageId) {
    let store = SqliteTaggingStore::new(world.db.clone());
    until("the message vector stored", || async {
        !store.vectors(model, &[id]).await.unwrap().is_empty()
    })
    .await;
}

/// Files one real arrival, whose job is queued after any earlier one, and
/// checks that it is the only message ever acted on.
async fn only_a_new_arrival_is_filed(
    world: &World,
    commands: &Recording,
    bus: &InProcessEventBus,
    model: &str,
) {
    let (id, arrival) = fitting_mail(world, chrono::Duration::zero()).await;
    bus.publish(arrival);
    embedded(world, model, id).await;
    commands_after_apply(commands, 1).await;
    // Longer than the pause between two jobs.
    tokio::time::sleep(Duration::from_millis(700)).await;
    let seen = commands.0.lock().unwrap().clone();
    assert_eq!(seen.len(), 1, "{seen:?}");
    assert!(matches!(
        &seen[0],
        Command::ChangeLabels { message_ids, .. } if *message_ids == [id]
    ));
}

#[tokio::test]
async fn rebuilding_the_index_never_files_recent_mail() {
    let (world, commands, _, service) = acting_on_vectors(LabelMode::ApplyArchive, None).await;
    // Yesterday's, still in the Inbox, never announced as an arrival.
    let (old, _) = fitting_mail(&world, chrono::Duration::days(1)).await;
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    embedded(&world, "fake@1", old).await;
    only_a_new_arrival_is_filed(&world, &commands, &bus, "fake@1").await;
    shutdown.cancel();
}

#[tokio::test]
async fn an_arrival_already_embedded_is_filed() {
    let (world, commands, _, service) = acting_on_vectors(LabelMode::Apply, None).await;
    let (id, arrival) = fitting_mail(&world, chrono::Duration::zero()).await;
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    embedded(&world, "fake@1", id).await;
    bus.publish(arrival);
    commands_after_apply(&commands, 1).await;
    shutdown.cancel();
}

#[tokio::test]
async fn another_model_gives_up_the_arrivals_waiting_for_the_old_one() {
    let (world, commands, fake, service) =
        acting_on_vectors(LabelMode::Apply, Some(Semaphore::new(0))).await;
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let (id, arrival) = fitting_mail(&world, chrono::Duration::zero()).await;
    bus.publish(arrival);
    wait_for_arrivals(&world, &bus).await;
    embed_examples(&world, "fake@2").await;
    service
        .set_model_profile(ModelProfile::Balanced)
        .await
        .unwrap();
    fake.3.as_ref().unwrap().add_permits(100);
    embedded(&world, "fake@2", id).await;
    only_a_new_arrival_is_filed(&world, &commands, &bus, "fake@2").await;
    shutdown.cancel();
}

#[tokio::test]
async fn a_restart_gives_up_the_arrivals_waiting_for_a_vector() {
    let (world, commands, fake, service) =
        acting_on_vectors(LabelMode::Apply, Some(Semaphore::new(0))).await;
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let (id, arrival) = fitting_mail(&world, chrono::Duration::zero()).await;
    bus.publish(arrival);
    wait_for_arrivals(&world, &bus).await;
    // The first service is held at its gate: it never gets a vector.
    until("the model asked", || async {
        fake.0.load(Ordering::SeqCst) > 0
    })
    .await;
    shutdown.cancel();

    let service = embedding_service(&world, &commands, &Arc::new(Fake::new()));
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    embedded(&world, "fake@1", id).await;
    only_a_new_arrival_is_filed(&world, &commands, &bus, "fake@1").await;
    shutdown.cancel();
}

/// Opening a message, or the backfill reaching it, fetches a body too.
async fn a_body_for_mail_already_there(embeddings: bool) {
    let (world, commands, _, service) = acting_on_vectors(LabelMode::ApplyArchive, None).await;
    service.set_embeddings(embeddings).await.unwrap();
    let (old, _) = fitting_mail(&world, chrono::Duration::days(1)).await;
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    bus.publish(body_fetched(&world, old).await);
    if embeddings {
        embedded(&world, "fake@1", old).await;
        only_a_new_arrival_is_filed(&world, &commands, &bus, "fake@1").await;
    } else {
        wait_for_arrivals(&world, &bus).await;
        tokio::time::sleep(Duration::from_millis(700)).await;
        assert!(commands.0.lock().unwrap().is_empty());
        // The same mail is filed when it does arrive.
        let (_, arrival) = fitting_mail(&world, chrono::Duration::zero()).await;
        bus.publish(arrival);
        commands_after_apply(&commands, 1).await;
    }
    shutdown.cancel();
}

#[tokio::test]
async fn a_body_for_mail_already_there_files_nothing() {
    a_body_for_mail_already_there(true).await;
}

#[tokio::test]
async fn a_body_for_mail_already_there_files_nothing_by_words_either() {
    a_body_for_mail_already_there(false).await;
}

#[tokio::test]
async fn an_arrival_is_filed_once_its_body_lands() {
    let (world, commands, _, service) = acting_on_vectors(LabelMode::Apply, None).await;
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let (id, arrival) = world
        .message("news@shop.example", "offerte della settimana nove", false)
        .await;
    bus.publish(arrival);
    wait_for_arrivals(&world, &bus).await;
    assert!(commands.0.lock().unwrap().is_empty());
    give_body(&world, id, "sconti").await;
    bus.publish(body_fetched(&world, id).await);
    commands_after_apply(&commands, 1).await;
    shutdown.cancel();
}

#[tokio::test]
async fn without_embeddings_the_body_of_an_arrival_can_still_decide() {
    let (world, service, commands) = group_with_taught_label().await;
    for i in 0..8 {
        let from = format!("s{i}@h{i}.example");
        let (id, _) = world.message(&from, &format!("x{i}"), true).await;
        give_body(&world, id, "listino coupon ribassi promozione").await;
    }
    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();
    service
        .set_label(world.account, "newsletter", LabelMode::Apply, 0.9)
        .await
        .unwrap();
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let (id, arrival) = world.message("who@new.example", "ciao", false).await;
    bus.publish(arrival);
    wait_for_arrivals(&world, &bus).await;
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert!(commands.0.lock().unwrap().is_empty(), "not by its envelope");
    give_body(&world, id, "listino coupon ribassi promozione").await;
    bus.publish(body_fetched(&world, id).await);
    commands_after_apply(&commands, 1).await;
    shutdown.cancel();
}

#[tokio::test]
async fn a_failing_model_leaves_the_arrival_where_it_is() {
    let gate = Semaphore::new(0);
    gate.close();
    let (world, commands, fake, service) =
        acting_on_vectors(LabelMode::ApplyArchive, Some(gate)).await;
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let (id, arrival) = fitting_mail(&world, chrono::Duration::zero()).await;
    bus.publish(arrival);
    until("the model asked", || async {
        fake.0.load(Ordering::SeqCst) > 0
    })
    .await;
    wait_for_arrivals(&world, &bus).await;
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert!(commands.0.lock().unwrap().is_empty());
    assert!(
        confidence(&service, id).await.is_some(),
        "still suggested by its words"
    );
    shutdown.cancel();
}

#[tokio::test]
async fn going_back_to_a_model_does_not_bring_its_arrivals_back() {
    let (world, commands, fake, service) =
        acting_on_vectors(LabelMode::Apply, Some(Semaphore::new(0))).await;
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let (id, arrival) = fitting_mail(&world, chrono::Duration::zero()).await;
    bus.publish(arrival);
    wait_for_arrivals(&world, &bus).await;
    for profile in [ModelProfile::Balanced, ModelProfile::Light] {
        service.set_model_profile(profile).await.unwrap();
    }
    fake.3.as_ref().unwrap().add_permits(100);
    embedded(&world, "fake@1", id).await;
    only_a_new_arrival_is_filed(&world, &commands, &bus, "fake@1").await;
    shutdown.cancel();
}

/// Mail that comes in while its group is being trained again.
async fn arrival_during_training(embeddings: bool) {
    let (world, commands, _, service) = acting_on_vectors(LabelMode::Apply, None).await;
    service.set_embeddings(embeddings).await.unwrap();
    let store = SqliteTaggingStore::new(world.db.clone());
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    wait_for_arrivals(&world, &bus).await;
    store
        .mark_untrained(mc_domain::Scope::Group(GroupId::DEFAULT))
        .await
        .unwrap();
    let (id, arrival) = fitting_mail(&world, chrono::Duration::zero()).await;
    bus.publish(arrival);
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert!(commands.0.lock().unwrap().is_empty(), "nothing to judge by");
    service.retrain_pending().await.unwrap();
    let seen = commands_after_apply(&commands, 1).await;
    assert!(matches!(
        &seen[0],
        Command::ChangeLabels { message_ids, .. } if *message_ids == [id]
    ));
    shutdown.cancel();
}

#[tokio::test]
async fn an_arrival_during_training_is_filed_after_it() {
    arrival_during_training(true).await;
}

#[tokio::test]
async fn an_arrival_during_training_is_filed_after_it_by_words_too() {
    arrival_during_training(false).await;
}

#[tokio::test]
async fn new_mail_does_not_wait_for_the_whole_backlog() {
    let (world, _, fake, service) =
        acting_on_vectors(LabelMode::Apply, Some(Semaphore::new(0))).await;
    let store = SqliteTaggingStore::new(world.db.clone());
    let mut backlog = Vec::new();
    for i in 0..150 {
        let (id, _) = world
            .message("anna@family.example", &format!("cena {i}"), false)
            .await;
        give_body(&world, id, "cena").await;
        backlog.push(id);
    }
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    until("the first batch", || async {
        fake.0.load(Ordering::SeqCst) > 0
    })
    .await;
    let (id, arrival) = fitting_mail(&world, chrono::Duration::zero()).await;
    bus.publish(arrival);
    wait_for_arrivals(&world, &bus).await;
    // The batch under way, then the one with the new mail.
    fake.3.as_ref().unwrap().add_permits(2);
    embedded(&world, "fake@1", id).await;
    let done = store.vectors("fake@1", &backlog).await.unwrap().len();
    assert!(done < backlog.len(), "some of the backlog is still to do");
    shutdown.cancel();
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
