//! The label classifier end to end on a real database: existing labels train
//! it, it suggests, takes feedback, and applies a label by itself on arrival.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

use mc_application::services::tagging::Reason;
use mc_application::{
    ApplicationError, Command, CommandBus, CommandResult, EventPublisher, InProcessEventBus,
    TaggingService,
};
use mc_domain::{
    AccountId, Address, AggregateType, DomainEvent, EmailAddress, Envelope, EventStore, Flag,
    GroupId, LabelMode, LabelRule, ListHeaders, MailboxId, MailboxModel, MailboxPath, MailboxType,
    Membership, MessageId, ProviderType, ReadModelProjector, RemoteId, RuleKind, TaggingStore,
};
mod curation;
mod discovery;
mod embeddings;
mod errors;
mod matching;
mod prefixes;
mod relabel;

use mc_infrastructure::{SqliteDb, SqliteEventStore, SqliteRepository, SqliteTaggingStore};

/// A real database, for measurements run by hand (`MC_REAL_DB`). Opening one
/// migrates it, so the app's own is refused: only a copy will do.
fn open_real_copy(path: &str) -> Arc<SqliteDb> {
    let path = std::fs::canonicalize(path).unwrap();
    assert!(
        !path.iter().any(|part| part == "mail-cat"),
        "measure a copy, outside the app's data"
    );
    SqliteDb::open(&path).unwrap()
}

#[derive(Default)]
/// The commands seen, and the mailbox to answer label creations with.
struct Recording(
    Mutex<Vec<Command>>,
    Mutex<Option<MailboxId>>,
    Mutex<Option<Arc<Semaphore>>>,
);

#[async_trait]
impl CommandBus for Recording {
    async fn dispatch(&self, command: Command) -> Result<CommandResult, ApplicationError> {
        let created = matches!(command, Command::CreateLabel { .. });
        self.0.lock().unwrap().push(command);
        let gate = self.2.lock().unwrap().take();
        if let Some(gate) = gate {
            gate.acquire().await.unwrap().forget();
        }
        if created {
            return Ok(CommandResult::LabelCreated {
                mailbox_id: self.1.lock().unwrap().unwrap_or_default(),
            });
        }
        Ok(CommandResult::MessagesBulkChanged {
            succeeded: 1,
            failed: 0,
        })
    }
}

struct World {
    _dir: tempfile::TempDir,
    db: Arc<SqliteDb>,
    events: Arc<SqliteEventStore>,
    repo: SqliteRepository,
    account: AccountId,
    inbox: MailboxId,
    label: MailboxId,
    /// The List-Id of the messages made from now on.
    list_id: Mutex<Option<String>>,
}

/// The id of an account added `ago`: it carries the time.
fn account_added(ago: chrono::Duration) -> AccountId {
    let at = (Utc::now() - ago).timestamp_millis();
    let rest = &AccountId::new().to_string()[14..];
    let id = format!("{:08x}-{:04x}-{rest}", at >> 16, at & 0xffff);
    AccountId::from_uuid(id.parse().unwrap())
}

impl World {
    async fn record(
        &self,
        aggregate: String,
        kind: AggregateType,
        event: DomainEvent,
    ) -> mc_domain::EventEnvelope {
        let sequence = self.events.current_sequence(&aggregate).await.unwrap();
        self.events
            .append(&aggregate, kind, sequence, vec![event])
            .await
            .unwrap();
        let envelope = self
            .events
            .load_events(&aggregate, sequence + 1)
            .await
            .unwrap()
            .remove(0);
        self.repo.project(&envelope).await.unwrap();
        envelope
    }

    /// A vector index over the database's vectors, in the world's folder.
    fn vectors(&self) -> Arc<mc_infrastructure::UsearchIndex<SqliteTaggingStore>> {
        Arc::new(mc_infrastructure::UsearchIndex::new(
            self._dir.path().join("vectors"),
            SqliteTaggingStore::new(self.db.clone()),
        ))
    }

    async fn open() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let db = SqliteDb::open(&dir.path().join("mail-cat.db")).unwrap();
        let events = Arc::new(SqliteEventStore::new(db.clone()));
        let mut world = Self {
            repo: SqliteRepository::new(db.clone(), events.clone()),
            db,
            events,
            account: account_added(chrono::Duration::days(60)),
            inbox: MailboxId::new(),
            label: MailboxId::new(),
            list_id: Mutex::default(),
            _dir: dir,
        };
        let account = world.account;
        world
            .record(
                account.to_string(),
                AggregateType::Account,
                DomainEvent::AccountAdded {
                    account_id: account,
                    name: "a".into(),
                    email: EmailAddress::new("a@x.example").unwrap(),
                    provider_type: ProviderType::Jmap,
                },
            )
            .await;
        world
            .record(
                account.to_string(),
                AggregateType::Account,
                DomainEvent::AccountMailboxModelChanged {
                    account_id: account,
                    model: MailboxModel::Labels,
                },
            )
            .await;
        for (id, name, kind) in [
            (world.inbox, "INBOX", MailboxType::Inbox),
            (world.label, "Newsletter", MailboxType::Custom),
        ] {
            world
                .record(
                    id.to_string(),
                    AggregateType::Mailbox,
                    DomainEvent::MailboxDiscovered {
                        mailbox_id: id,
                        account_id: account,
                        path: MailboxPath::new(vec![name.into()], '/').unwrap(),
                        display_path: name.into(),
                        mailbox_type: kind,
                    },
                )
                .await;
        }
        world.account = account;
        world
    }

    /// A message in the Inbox (and under the label when `labelled`); returns
    /// its arrival event too.
    async fn message(
        &self,
        from: &str,
        subject: &str,
        labelled: bool,
    ) -> (MessageId, mc_domain::EventEnvelope) {
        let (account, inbox) = (self.account, self.inbox);
        let label = labelled.then_some(self.label);
        self.message_in(account, inbox, label, vec![], from, subject)
            .await
    }

    /// Another account of the same group, with just an Inbox.
    async fn other_account(
        &self,
        email: &str,
        model: MailboxModel,
        tags: bool,
    ) -> (AccountId, MailboxId) {
        let (account, inbox) = (AccountId::new(), MailboxId::new());
        for event in [
            DomainEvent::AccountAdded {
                account_id: account,
                name: email.into(),
                email: EmailAddress::new(email).unwrap(),
                provider_type: ProviderType::Imap,
            },
            DomainEvent::AccountMailboxModelChanged {
                account_id: account,
                model,
            },
            DomainEvent::AccountTagsDetected {
                account_id: account,
                supported: tags,
            },
        ] {
            self.record(account.to_string(), AggregateType::Account, event)
                .await;
        }
        let discovered = DomainEvent::MailboxDiscovered {
            mailbox_id: inbox,
            account_id: account,
            path: MailboxPath::new(vec!["INBOX".into()], '/').unwrap(),
            display_path: "INBOX".into(),
            mailbox_type: MailboxType::Inbox,
        };
        self.record(inbox.to_string(), AggregateType::Mailbox, discovered)
            .await;
        (account, inbox)
    }

    async fn message_in(
        &self,
        account: AccountId,
        inbox: MailboxId,
        label: Option<MailboxId>,
        flags: Vec<Flag>,
        from: &str,
        subject: &str,
    ) -> (MessageId, mc_domain::EventEnvelope) {
        self.message_at(account, inbox, label, flags, from, subject, Utc::now())
            .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn message_at(
        &self,
        account: AccountId,
        inbox: MailboxId,
        label: Option<MailboxId>,
        flags: Vec<Flag>,
        from: &str,
        subject: &str,
        received_at: chrono::DateTime<Utc>,
    ) -> (MessageId, mc_domain::EventEnvelope) {
        let id = MessageId::new();
        let list_id = self.list_id.lock().unwrap().clone();
        let arrival = self
            .record(
                id.to_string(),
                AggregateType::Message,
                DomainEvent::MessageReceived {
                    message_id: id,
                    account_id: account,
                    mailbox_id: inbox,
                    remote_id: RemoteId::from(1),
                    message_rfc_id: None,
                    in_reply_to: None,
                    references: vec![],
                    envelope: Envelope {
                        from: vec![Address {
                            name: None,
                            email: EmailAddress::new(from).unwrap(),
                        }],
                        to: vec![],
                        cc: vec![],
                        bcc: vec![],
                        reply_to: vec![],
                        subject: subject.into(),
                        date: Utc::now(),
                    },
                    flags,
                    size_bytes: 1,
                    has_attachments: false,
                    received_at,
                    restored: false,
                    provider_key: None,
                    list_headers: ListHeaders {
                        list_id,
                        ..Default::default()
                    },
                },
            )
            .await;
        if let Some(label) = label {
            self.record(
                id.to_string(),
                AggregateType::Message,
                DomainEvent::MessageMailboxesChanged {
                    message_id: id,
                    added: vec![Membership {
                        mailbox_id: label,
                        remote_id: Some(RemoteId::from(2)),
                    }],
                    removed: vec![],
                },
            )
            .await;
        }
        (id, arrival)
    }
}

type Service = TaggingService<SqliteTaggingStore, SqliteRepository, Recording>;

#[tokio::test]
async fn learns_from_labels_suggests_takes_feedback_and_applies() {
    let world = World::open().await;
    let db = world.db.clone();
    let commands = Arc::new(Recording::default());
    let service = Arc::new(Service::new(
        SqliteTaggingStore::new(db),
        world.repo.clone(),
        commands.clone(),
    ));

    for i in 0..8 {
        world
            .message(
                "news@shop.example",
                &format!("offerte della settimana {i}"),
                true,
            )
            .await;
        world
            .message("anna@family.example", &format!("cena domenica {i}"), false)
            .await;
    }
    // Moving the account out and back is how a group is retrained from scratch.
    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();

    let status = service
        .label_status(world.account, "NEWSLETTER")
        .await
        .unwrap();
    assert_eq!(
        (status.settings.label.as_str(), status.positives),
        ("newsletter", 8)
    );

    let (probe, _) = world
        .message("news@shop.example", "offerte speciali", false)
        .await;
    assert!(
        service
            .tags_for(probe)
            .await
            .unwrap()
            .suggestions
            .is_empty(),
        "off by default"
    );

    service
        .set_label(world.account, "Newsletter", LabelMode::Suggest, 0.9)
        .await
        .unwrap();
    let tags = service.tags_for(probe).await.unwrap();
    assert_eq!(tags.suggestions.len(), 1);
    assert_eq!(tags.suggestions[0].mailbox_id, Some(world.label));

    let (stranger, _) = world.message("anna@family.example", "cena", false).await;
    assert!(
        service
            .tags_for(stranger)
            .await
            .unwrap()
            .suggestions
            .is_empty()
    );

    service.reject(probe, "newsletter").await.unwrap();
    assert!(
        service
            .tags_for(probe)
            .await
            .unwrap()
            .suggestions
            .is_empty(),
        "a rejected suggestion stays away"
    );

    service
        .set_label(world.account, "newsletter", LabelMode::ApplyArchive, 0.9)
        .await
        .unwrap();
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let (fresh, arrival) = world
        .message("news@shop.example", "offerte della settimana nove", false)
        .await;
    bus.publish(arrival);

    let mut applied = None;
    for _ in 0..50 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        if let Some(Command::ChangeLabels {
            message_ids,
            add,
            remove,
        }) = commands.0.lock().unwrap().first().cloned()
        {
            applied = Some((message_ids, add, remove));
            break;
        }
    }
    shutdown.cancel();
    let (ids, add, remove) = applied.expect("the label was applied by itself");
    assert_eq!(
        (ids, add, remove),
        (vec![fresh], vec![world.label], vec![world.inbox])
    );
}

#[tokio::test]
async fn a_label_needs_examples_before_it_can_act() {
    let world = World::open().await;
    let service = Service::new(
        SqliteTaggingStore::new(world.db.clone()),
        world.repo.clone(),
        Arc::new(Recording::default()),
    );
    world.message("news@shop.example", "offerte", true).await;
    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();
    let refused = service
        .set_label(world.account, "newsletter", LabelMode::Apply, 0.9)
        .await;
    assert!(
        matches!(refused, Err(ApplicationError::PreconditionFailed(m)) if m.contains("esempi"))
    );
}

/// A group with a labelled account and a second one, trained on `news@shop`.
async fn group_with_taught_label() -> (World, Arc<Service>, Arc<Recording>) {
    let world = World::open().await;
    let commands = Arc::new(Recording::default());
    let service = Arc::new(
        Service::new(
            SqliteTaggingStore::new(world.db.clone()),
            world.repo.clone(),
            commands.clone(),
        )
        .with_page_size(2),
    );
    for i in 0..8 {
        world
            .message("news@shop.example", &format!("offerte {i}"), true)
            .await;
        world
            .message("anna@family.example", &format!("cena {i}"), false)
            .await;
    }
    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();
    (world, service, commands)
}

async fn commands_after_apply(commands: &Recording, count: usize) -> Vec<Command> {
    for _ in 0..50 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        let seen = commands.0.lock().unwrap().clone();
        if seen.len() >= count {
            return seen;
        }
    }
    panic!("expected {count} commands");
}

async fn wait_for_arrivals(world: &World, bus: &InProcessEventBus) {
    // The event worker learns this example after processing earlier arrivals.
    let (id, arrival) = world.message("news@shop.example", "offerte", true).await;
    let store = SqliteTaggingStore::new(world.db.clone());
    bus.publish(arrival);
    embeddings::until("earlier arrivals processed", || async {
        store.example(id).await.unwrap().is_some()
    })
    .await;
}

#[tokio::test]
async fn queued_auto_apply_uses_the_current_archive_mode() {
    let (world, service, commands) = group_with_taught_label().await;
    service
        .set_label(world.account, "newsletter", LabelMode::ApplyArchive, 0.9)
        .await
        .unwrap();
    let gate = Arc::new(Semaphore::new(0));
    *commands.2.lock().unwrap() = Some(gate.clone());
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());

    let (_, first) = world
        .message("news@shop.example", "offerte della settimana nove", false)
        .await;
    bus.publish(first);
    commands_after_apply(&commands, 1).await;

    let (id, arrival) = world
        .message("news@shop.example", "offerte della settimana dieci", false)
        .await;
    bus.publish(arrival);
    wait_for_arrivals(&world, &bus).await;
    service
        .set_label(world.account, "newsletter", LabelMode::Apply, 0.9)
        .await
        .unwrap();
    gate.add_permits(1);

    let seen = commands_after_apply(&commands, 2).await;
    shutdown.cancel();
    assert!(matches!(
        &seen[1],
        Command::ChangeLabels { message_ids, add, remove }
            if *message_ids == [id] && *add == [world.label] && remove.is_empty()
    ));
}

#[tokio::test]
async fn a_label_the_account_lacks_is_created_before_it_is_applied() {
    let (world, service, commands) = group_with_taught_label().await;
    let (other, inbox) = world
        .other_account("b@x.example", MailboxModel::Labels, true)
        .await;
    let (stray, _) = world
        .message_in(other, inbox, None, vec![], "news@shop.example", "offerte 9")
        .await;

    let preview = service
        .preview_apply(world.account, "newsletter", LabelMode::Apply, 0.9)
        .await
        .unwrap();
    assert_eq!(
        preview.to_label, 1,
        "the other account counts, label or not"
    );
    // The same result whatever the page size: one read per message or many.
    let whole = Service::new(
        SqliteTaggingStore::new(world.db.clone()),
        world.repo.clone(),
        Arc::new(Recording::default()),
    );
    let one_page = whole
        .preview_apply(world.account, "newsletter", LabelMode::Apply, 0.9)
        .await
        .unwrap();
    assert_eq!(one_page.to_label, preview.to_label);
    assert_eq!(one_page.sample[0].message_id, preview.sample[0].message_id);

    service
        .confirm_apply(world.account, "newsletter", LabelMode::Apply, 0.9)
        .await
        .unwrap();
    let seen = commands_after_apply(&commands, 2).await;
    assert!(
        matches!(&seen[0], Command::CreateLabel { account_id, name } if *account_id == other && name == "Newsletter")
    );
    assert!(
        matches!(&seen[1], Command::ChangeLabels { message_ids, .. } if *message_ids == [stray])
    );
}

#[tokio::test]
async fn a_folders_account_takes_part_through_its_keywords() {
    let (world, service, commands) = group_with_taught_label().await;
    let (folders, inbox) = world
        .other_account("c@x.example", MailboxModel::Folders, true)
        .await;
    for i in 0..3 {
        let tagged = vec![Flag::Custom("Newsletter".into())];
        let subject = format!("offerte k{i}");
        let args = (folders, inbox, None, tagged);
        world
            .message_in(
                args.0,
                args.1,
                args.2,
                args.3,
                "news@shop.example",
                &subject,
            )
            .await;
    }
    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();
    let status = service
        .label_status(world.account, "newsletter")
        .await
        .unwrap();
    assert_eq!(status.positives, 11, "keywords teach like mailbox labels");

    let (stray, _) = world
        .message_in(
            folders,
            inbox,
            None,
            vec![],
            "news@shop.example",
            "offerte 9",
        )
        .await;
    service
        .confirm_apply(world.account, "newsletter", LabelMode::ApplyArchive, 0.9)
        .await
        .unwrap();
    let seen = commands_after_apply(&commands, 2).await;
    assert!(matches!(
        &seen[0],
        Command::SetMessageFlags { message_id, flags_to_add, .. }
            if *message_id == stray && *flags_to_add == [Flag::Custom("newsletter".into())]
    ));
    assert!(
        matches!(&seen[1], Command::ArchiveMessages { message_ids } if *message_ids == [stray])
    );
}

/// A mailbox of `kind` on the world's account.
async fn mailbox_of(world: &World, name: &str, kind: MailboxType) -> MailboxId {
    let id = MailboxId::new();
    let discovered = DomainEvent::MailboxDiscovered {
        mailbox_id: id,
        account_id: world.account,
        path: MailboxPath::new(vec![name.into()], '/').unwrap(),
        display_path: name.into(),
        mailbox_type: kind,
    };
    world
        .record(id.to_string(), AggregateType::Mailbox, discovered)
        .await;
    id
}

/// Whether anything is done by itself to a news message that arrives in
/// `mailbox` `age` old, with the label on `mode` (`None`: left off).
async fn acts_on_arrival(
    mode: Option<LabelMode>,
    age: chrono::Duration,
    kind: MailboxType,
) -> bool {
    let (world, service, commands) = group_with_taught_label().await;
    if let Some(mode) = mode {
        service
            .set_label(world.account, "newsletter", mode, 0.9)
            .await
            .unwrap();
    }
    let mailbox = match kind {
        MailboxType::Inbox => world.inbox,
        kind => mailbox_of(&world, "Elsewhere", kind).await,
    };
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let (_, arrival) = world
        .message_at(
            world.account,
            mailbox,
            None,
            vec![],
            "news@shop.example",
            "offerte della settimana nove",
            Utc::now() - age,
        )
        .await;
    bus.publish(arrival);
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let acted = !commands.0.lock().unwrap().is_empty();
    shutdown.cancel();
    acted
}

#[tokio::test]
async fn live_auto_apply_waits_for_the_apply_mode_and_fresh_readable_mail() {
    let fresh = chrono::Duration::zero();
    let apply = Some(LabelMode::Apply);
    assert!(acts_on_arrival(apply, fresh, MailboxType::Inbox).await);
    assert!(
        !acts_on_arrival(None, fresh, MailboxType::Inbox).await,
        "off"
    );
    assert!(
        !acts_on_arrival(Some(LabelMode::Suggest), fresh, MailboxType::Inbox).await,
        "suggest"
    );
    let old = chrono::Duration::days(15);
    assert!(
        !acts_on_arrival(apply, old, MailboxType::Inbox).await,
        "old"
    );
    for kind in [MailboxType::Trash, MailboxType::Spam, MailboxType::Drafts] {
        assert!(!acts_on_arrival(apply, fresh, kind).await, "{kind:?}");
    }
}

#[tokio::test]
async fn a_switched_off_rule_keeps_the_label_off_the_mail_it_matches() {
    let (world, service, commands) = group_with_taught_label().await;
    service
        .set_label(world.account, "newsletter", LabelMode::Apply, 0.9)
        .await
        .unwrap();
    let subject = "offerte della settimana nove";
    let (probe, _) = world.message("news@shop.example", subject, false).await;
    let suggested = |id| {
        let service = &service;
        async move { !service.tags_for(id).await.unwrap().suggestions.is_empty() }
    };
    let picks = || async {
        let account = world.account;
        let preview = service.preview_apply(account, "newsletter", LabelMode::Apply, 0.9);
        preview.await.unwrap().to_label
    };
    assert!(suggested(probe).await);
    assert_eq!(picks().await, 1);

    let other = LabelRule::new("newsletter", RuleKind::Sender, "anna@family.example");
    assert!(service.block_rule(probe, &other).await.is_err());
    assert!(
        service
            .blocked_rules(world.account)
            .await
            .unwrap()
            .is_empty()
    );

    let rule = LabelRule::new("Newsletter", RuleKind::Sender, "News@Shop.example");
    service.block_rule(probe, &rule).await.unwrap();
    assert_eq!(
        service.blocked_rules(world.account).await.unwrap(),
        std::slice::from_ref(&rule)
    );
    assert!(!suggested(probe).await);
    assert_eq!(picks().await, 0);
    // Rebuilding the model does not bring it back.
    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();
    assert!(!suggested(probe).await);

    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let (_, arrival) = world.message("news@shop.example", subject, false).await;
    bus.publish(arrival);
    wait_for_arrivals(&world, &bus).await;
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert!(commands.0.lock().unwrap().is_empty());

    service.unblock_rule(world.account, &rule).await.unwrap();
    assert!(service.unblock_rule(world.account, &rule).await.is_err());
    assert!(suggested(probe).await);
    let (_, arrival) = world.message("news@shop.example", subject, false).await;
    bus.publish(arrival);
    commands_after_apply(&commands, 1).await;
    shutdown.cancel();
}

#[tokio::test]
async fn a_label_undone_twice_is_only_suggested_until_its_settings_are_saved() {
    let (world, service, commands) = group_with_taught_label().await;
    let turn_on = || service.set_label(world.account, "newsletter", LabelMode::Apply, 0.9);
    turn_on().await.unwrap();
    let store = SqliteTaggingStore::new(world.db.clone());
    let bus = InProcessEventBus::new(64);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let subject = "offerte della settimana nove";
    let paused = || async {
        let status = service.label_status(world.account, "newsletter").await;
        status.unwrap().paused
    };

    // A correction also lowers the score: make up for it, so that only the
    // pause can hold the label back.
    let teach = || async {
        for _ in 0..30 {
            let (_, arrival) = world.message("news@shop.example", subject, true).await;
            bus.publish(arrival);
        }
        wait_for_arrivals(&world, &bus).await;
    };

    for _ in 0..2 {
        teach().await;
        assert!(!paused().await);
        let (id, arrival) = world.message("news@shop.example", subject, false).await;
        bus.publish(arrival);
        embeddings::until("applied by itself", || async {
            !store.autos(id).await.unwrap().is_empty()
        })
        .await;
        service.undo_auto(id, "newsletter").await.unwrap();
    }
    assert!(paused().await);

    teach().await;
    commands.0.lock().unwrap().clear();
    let (held, arrival) = world.message("news@shop.example", subject, false).await;
    bus.publish(arrival);
    wait_for_arrivals(&world, &bus).await;
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert!(commands.0.lock().unwrap().is_empty());
    let tags = service.tags_for(held).await.unwrap();
    assert_eq!(tags.suggestions[0].label, "newsletter");

    assert!(!turn_on().await.unwrap().paused);
    assert!(!paused().await);
    let (_, arrival) = world.message("news@shop.example", subject, false).await;
    bus.publish(arrival);
    commands_after_apply(&commands, 1).await;
    shutdown.cancel();
}

#[tokio::test]
async fn a_label_taken_off_at_once_counts_as_undone() {
    let (world, service, _) = group_with_taught_label().await;
    service
        .set_label(world.account, "newsletter", LabelMode::Apply, 0.9)
        .await
        .unwrap();
    let store = SqliteTaggingStore::new(world.db.clone());
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    for _ in 0..2 {
        let (id, _) = world.message("news@shop.example", "offerte", true).await;
        store
            .record_auto(&mc_domain::AutoApplied {
                message_id: id,
                label: "newsletter".into(),
                score: 0.95,
                archived: false,
                confirmed: false,
                proposal_id: None,
                at: Utc::now(),
            })
            .await
            .unwrap();
        let event = DomainEvent::MessageMailboxesChanged {
            message_id: id,
            added: vec![],
            removed: vec![world.label],
        };
        let gone = world.record(id.to_string(), AggregateType::Message, event);
        bus.publish(gone.await);
        embeddings::until("the event is seen", || async {
            store.autos(id).await.unwrap().is_empty()
        })
        .await;
    }
    shutdown.cancel();
    let status = service.label_status(world.account, "newsletter").await;
    assert!(status.unwrap().paused);
}

#[tokio::test]
async fn a_label_that_is_gone_is_not_taken_for_a_correction() {
    let (world, service, _) = group_with_taught_label().await;
    let store = SqliteTaggingStore::new(world.db.clone());
    service
        .set_label(world.account, "newsletter", LabelMode::Apply, 0.9)
        .await
        .unwrap();
    let mut ids = Vec::new();
    for _ in 0..2 {
        let (id, _) = world.message("news@shop.example", "offerte", true).await;
        store
            .record_auto(&mc_domain::AutoApplied {
                message_id: id,
                label: "newsletter".into(),
                score: 0.95,
                archived: false,
                confirmed: false,
                proposal_id: None,
                at: Utc::now() - chrono::Duration::hours(1),
            })
            .await
            .unwrap();
        ids.push(id);
    }
    let deleted = DomainEvent::MailboxDeleted {
        mailbox_id: world.label,
        account_id: world.account,
    };
    world
        .record(world.label.to_string(), AggregateType::Mailbox, deleted)
        .await;
    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();
    for id in ids {
        assert!(store.autos(id).await.unwrap().is_empty());
        let example = store.example(id).await.unwrap();
        assert!(example.is_none_or(|e| e.negatives.is_empty()));
    }
    for scope in store.scopes().await.unwrap() {
        assert!(store.paused_labels(scope).await.unwrap().is_empty());
    }
}

#[tokio::test]
async fn labels_a_rule_keeps_apart_are_not_put_on_together() {
    let (world, service, commands) = group_with_taught_label().await;
    let other = mailbox_of(&world, "Acquisti", MailboxType::Custom).await;
    let both = |id| DomainEvent::MessageMailboxesChanged {
        message_id: id,
        added: vec![Membership {
            mailbox_id: other,
            remote_id: Some(RemoteId::from(3)),
        }],
        removed: vec![],
    };
    let mut last = None;
    for _ in 0..30 {
        let (id, _) = world.message("news@shop.example", "offerte", true).await;
        world
            .record(id.to_string(), AggregateType::Message, both(id))
            .await;
        last = Some(id);
    }
    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();
    for label in ["acquisti", "newsletter"] {
        service
            .set_label(world.account, label, LabelMode::Apply, 0.6)
            .await
            .unwrap();
    }
    // "acquisti" would go first, before "newsletter" is on the message.
    let rule = LabelRule::new("acquisti", RuleKind::GoesWith, "newsletter");
    let both_fit = world.message("news@shop.example", "offerte", false).await.0;
    let would_get = || async {
        let all = service.apply_all(None, &[], true).await.unwrap();
        all.into_iter()
            .map(|l| (l.name, l.to_label))
            .collect::<Vec<_>>()
    };
    let count = |of: &str, all: &[(String, u32)]| all.iter().find(|l| l.0 == of).map(|l| l.1);
    let before = would_get().await;
    assert_eq!(count("Newsletter", &before), Some(1), "{before:?}");
    assert!(count("Acquisti", &before) >= Some(1), "{before:?}");
    service.block_rule(last.unwrap(), &rule).await.unwrap();
    let after = would_get().await;
    assert_eq!(count("Newsletter", &after), Some(1), "{after:?}");
    assert_eq!(count("Acquisti", &after).unwrap_or(0), 0, "{after:?}");
    assert!(service.tags_for(both_fit).await.is_ok());
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let (_, arrival) = world.message("news@shop.example", "offerte", false).await;
    bus.publish(arrival);
    commands_after_apply(&commands, 1).await;
    tokio::time::sleep(Duration::from_millis(900)).await;
    shutdown.cancel();
    let seen = commands.0.lock().unwrap().clone();
    assert!(
        matches!(&seen[..], [Command::ChangeLabels { add, .. }] if *add == [world.label]),
        "{seen:?}"
    );
}

#[tokio::test]
async fn mail_from_before_the_account_was_added_is_only_suggested() {
    let (world, service, commands) = group_with_taught_label().await;
    let (account, inbox) = world
        .other_account("b@x.example", MailboxModel::Labels, false)
        .await;
    service
        .set_label(world.account, "newsletter", LabelMode::ApplyArchive, 0.9)
        .await
        .unwrap();
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    let mail = |age| {
        let (from, subject) = ("news@shop.example", "offerte della settimana nove");
        world.message_at(
            account,
            inbox,
            None,
            vec![],
            from,
            subject,
            Utc::now() - age,
        )
    };
    // The first sync announces what the server already had.
    let (old, arrival) = mail(chrono::Duration::hours(1)).await;
    bus.publish(arrival);
    wait_for_arrivals(&world, &bus).await;
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert!(commands.0.lock().unwrap().is_empty());
    let tags = service.tags_for(old).await.unwrap();
    assert_eq!(tags.suggestions[0].label, "newsletter");

    let (_, arrival) = mail(chrono::Duration::zero()).await;
    bus.publish(arrival);
    commands_after_apply(&commands, 1).await;
    shutdown.cancel();
}

#[tokio::test]
async fn a_rejection_survives_retraining() {
    let (world, service, _) = group_with_taught_label().await;
    service
        .set_label(world.account, "newsletter", LabelMode::Suggest, 0.9)
        .await
        .unwrap();
    let (probe, _) = world
        .message("news@shop.example", "offerte speciali", false)
        .await;
    assert_eq!(service.tags_for(probe).await.unwrap().suggestions.len(), 1);
    service.reject(probe, "newsletter").await.unwrap();

    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();
    assert!(
        service
            .tags_for(probe)
            .await
            .unwrap()
            .suggestions
            .is_empty()
    );
    let status = service
        .label_status(world.account, "newsletter")
        .await
        .unwrap();
    assert_eq!(status.positives, 8, "the counts are rebuilt, not doubled");
}

#[tokio::test]
async fn removing_an_account_takes_its_lessons_out_of_the_group() {
    let (world, service, _) = group_with_taught_label().await;
    let (folders, inbox) = world
        .other_account("c@x.example", MailboxModel::Folders, true)
        .await;
    for i in 0..3 {
        let tagged = vec![Flag::Custom("Newsletter".into())];
        let subject = format!("offerte k{i}");
        world
            .message_in(folders, inbox, None, tagged, "news@shop.example", &subject)
            .await;
    }
    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();
    let positives = |service: Arc<Service>| async move {
        service
            .label_status(world.account, "newsletter")
            .await
            .unwrap()
            .positives
    };
    assert_eq!(positives(service.clone()).await, 11);

    world.repo.purge_account(folders, None).await.unwrap();
    service.retrain_pending().await.unwrap();
    assert_eq!(positives(service.clone()).await, 8);
}

#[tokio::test]
async fn a_folders_account_that_drops_keywords_is_not_labelled() {
    let (world, service, commands) = group_with_taught_label().await;
    let (folders, inbox) = world
        .other_account("c@x.example", MailboxModel::Folders, false)
        .await;
    let (stray, _) = world
        .message_in(
            folders,
            inbox,
            None,
            vec![],
            "news@shop.example",
            "offerte 9",
        )
        .await;
    let preview = service
        .preview_apply(world.account, "newsletter", LabelMode::Apply, 0.9)
        .await
        .unwrap();
    assert_eq!(preview.to_label, 0);
    assert!(service.accept(stray, "newsletter").await.is_err());
    assert!(commands.0.lock().unwrap().is_empty());
}

#[tokio::test]
async fn recurring_pairs_suggest_a_missing_label_but_never_override_a_rejection() {
    let (world, service, commands) = group_with_taught_label().await;
    let other = mailbox_of(&world, "Acquisti", MailboxType::Custom).await;
    let add_other = |id| DomainEvent::MessageMailboxesChanged {
        message_id: id,
        added: vec![Membership {
            mailbox_id: other,
            remote_id: Some(RemoteId::from(3)),
        }],
        removed: vec![],
    };
    for _ in 0..4 {
        let (id, _) = world.message("news@shop.example", "offerte", true).await;
        world
            .record(id.to_string(), AggregateType::Message, add_other(id))
            .await;
    }
    let (fifth, _) = world.message("news@shop.example", "offerte", true).await;
    for _ in 0..32 {
        world.message("anna@family.example", "cena", false).await;
    }
    let (probe, _) = world
        .message_in(
            world.account,
            world.inbox,
            Some(other),
            vec![],
            "anna@family.example",
            "cena",
        )
        .await;
    service.assign_account(world.account, None).await.unwrap();
    service
        .assign_account(world.account, Some(GroupId::DEFAULT))
        .await
        .unwrap();
    assert!(
        service
            .tags_for(probe)
            .await
            .unwrap()
            .suggestions
            .is_empty()
    );
    service
        .set_label(world.account, "newsletter", LabelMode::Suggest, 0.9)
        .await
        .unwrap();
    assert!(
        service
            .tags_for(probe)
            .await
            .unwrap()
            .suggestions
            .is_empty()
    );
    // The fifth example comes from a user's label change, without a rebuild.
    let bus = InProcessEventBus::new(16);
    let shutdown = CancellationToken::new();
    service.spawn(bus.subscribe(), shutdown.clone());
    bus.publish(
        world
            .record(fifth.to_string(), AggregateType::Message, add_other(fifth))
            .await,
    );
    embeddings::until("the pair is learnt", || async {
        !service
            .tags_for(probe)
            .await
            .unwrap()
            .suggestions
            .is_empty()
    })
    .await;
    shutdown.cancel();
    let tags = service.tags_for(probe).await.unwrap();
    assert_eq!(tags.suggestions.len(), 1);
    assert_eq!(tags.suggestions[0].label, "newsletter");
    let Some(Reason::GoesWith { label, .. }) = tags.suggestions[0].reasons.last() else {
        panic!("no pair among the reasons");
    };
    let rule = LabelRule::new("newsletter", RuleKind::GoesWith, label);
    service.block_rule(probe, &rule).await.unwrap();
    let blocked = service.tags_for(probe).await.unwrap();
    assert!(blocked.suggestions.is_empty());
    service.unblock_rule(world.account, &rule).await.unwrap();
    // A label applied on our initiative must not trigger another suggestion.
    use mc_domain::{AutoApplied, TaggingStore};
    let store = SqliteTaggingStore::new(world.db.clone());
    store
        .record_auto(&AutoApplied {
            message_id: probe,
            label: "acquisti".into(),
            score: 0.99,
            archived: false,
            confirmed: false,
            at: Utc::now(),
            proposal_id: None,
        })
        .await
        .unwrap();
    assert!(
        service
            .tags_for(probe)
            .await
            .unwrap()
            .suggestions
            .is_empty()
    );
    store.take_auto(probe, "acquisti").await.unwrap();
    service.reject(probe, "newsletter").await.unwrap();
    assert!(
        service
            .tags_for(probe)
            .await
            .unwrap()
            .suggestions
            .is_empty()
    );
    // A rejection also lowers the association for other mail.
    let (next, _) = world
        .message_in(
            world.account,
            world.inbox,
            Some(other),
            vec![],
            "anna@family.example",
            "cena",
        )
        .await;
    assert!(service.tags_for(next).await.unwrap().suggestions.is_empty());
    assert!(commands.0.lock().unwrap().is_empty());
}

#[tokio::test]
async fn undo_teaches_a_rejection_even_before_the_removal_is_projected() {
    use mc_domain::{AutoApplied, TaggingStore};
    let (world, service, _) = group_with_taught_label().await;
    let store = SqliteTaggingStore::new(world.db.clone());
    let (id, _) = world.message("news@shop.example", "offerte", true).await;
    store
        .record_auto(&AutoApplied {
            message_id: id,
            label: "newsletter".into(),
            score: 0.98,
            archived: false,
            confirmed: false,
            at: Utc::now(),
            proposal_id: None,
        })
        .await
        .unwrap();
    service.undo_auto(id, "newsletter").await.unwrap();
    let example = store.example(id).await.unwrap().unwrap();
    assert_eq!(example.negatives, ["newsletter"]);
    assert!(example.positives.is_empty());
    assert_eq!(
        service
            .label_status(world.account, "newsletter")
            .await
            .unwrap()
            .positives,
        8
    );
}

#[tokio::test]
async fn chronological_eval_uses_confirmed_labels_without_teaching_the_live_model() {
    use mc_domain::{AutoApplied, TaggingStore};
    let world = World::open().await;
    let store = SqliteTaggingStore::new(world.db.clone());
    let service = Service::new(
        SqliteTaggingStore::new(world.db.clone()),
        world.repo.clone(),
        Arc::new(Recording::default()),
    );
    let mut automatic = Vec::new();
    for i in (0..10).rev() {
        let (id, _) = world
            .message_at(
                world.account,
                world.inbox,
                Some(world.label),
                vec![],
                "news@shop.example",
                "offerte",
                chrono::DateTime::from_timestamp(i, 0).unwrap(),
            )
            .await;
        if i >= 5 {
            let record = AutoApplied {
                message_id: id,
                label: "newsletter".into(),
                score: 0.99,
                archived: false,
                confirmed: false,
                at: Utc::now(),
                proposal_id: None,
            };
            store.record_auto(&record).await.unwrap();
            automatic.push(record);
        }
    }
    // Five real positives leave no later mail to test.
    assert!(service.eval(world.account).await.unwrap().is_empty());
    let mut accepted = automatic.pop().unwrap();
    accepted.confirmed = true;
    store.record_auto(&accepted).await.unwrap();
    let report = service.eval(world.account).await.unwrap();
    assert_eq!(report.len(), 1);
    assert_eq!(report[0].held_out, 1);
    assert_eq!(report[0].rows[3].correct, 1);
    assert_eq!(
        service
            .label_status(world.account, "newsletter")
            .await
            .unwrap()
            .positives,
        0
    );
    assert!(store.example(accepted.message_id).await.unwrap().is_none());
}

#[tokio::test]
async fn suggestions_say_why() {
    let world = World::open().await;
    let service = Service::new(
        SqliteTaggingStore::new(world.db.clone()),
        world.repo.clone(),
        Arc::new(Recording::default()),
    );
    for i in 0..8 {
        world
            .message(
                "news@shop.example",
                &format!("offerte della settimana {i}"),
                true,
            )
            .await;
        world
            .message("anna@family.example", &format!("cena domenica {i}"), false)
            .await;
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
    let reasons_of = |id| {
        let service = &service;
        async move {
            let mut tags = service.tags_for(id).await.unwrap();
            assert_eq!(tags.suggestions.len(), 1);
            tags.suggestions.remove(0).reasons
        }
    };

    let (probe, _) = world
        .message("news@shop.example", "offerte speciali", false)
        .await;
    assert_eq!(
        reasons_of(probe).await,
        [
            Reason::Sender("news@shop.example".into()),
            Reason::Words(vec!["offerte".into()]),
        ]
    );

    // A sender never seen under the label is not a reason, nor a new word.
    let (probe, _) = world
        .message(
            "promo@other.example",
            "offerte della settimana speciali",
            false,
        )
        .await;
    assert_eq!(
        reasons_of(probe).await,
        [Reason::Words(vec![
            "della".into(),
            "offerte".into(),
            "settimana".into()
        ])]
    );
}

#[tokio::test]
async fn rules_are_switched_off_and_on_over_grpc() {
    use mc_interfaces::grpc::proto::{self as pb, tagging_service_server::TaggingService as _};
    use mc_interfaces::grpc::services::TaggingServiceImpl;
    use tonic::{Code, Request};

    let (world, service, _) = group_with_taught_label().await;
    let (probe, _) = world
        .message("news@shop.example", "offerte della settimana", false)
        .await;
    let api = TaggingServiceImpl::new(service);
    let (message, account) = (probe.to_string(), world.account.to_string());
    let block = |message_id: &str, kind: &str, value: &str| {
        api.block_rule(Request::new(pb::BlockRuleRequest {
            message_id: message_id.into(),
            label: "newsletter".into(),
            kind: kind.into(),
            value: value.into(),
        }))
    };
    let unblock = |account_id: &str, kind: &str| {
        api.unblock_rule(Request::new(pb::UnblockRuleRequest {
            account_id: account_id.into(),
            label: "newsletter".into(),
            kind: kind.into(),
            value: "news@shop.example".into(),
        }))
    };
    let list = |account_id: &str| {
        api.list_blocked_rules(Request::new(pb::ListBlockedRulesRequest {
            account_id: account_id.into(),
        }))
    };

    let sender = "news@shop.example";
    for refused in [
        block(&message, "subject", sender).await,
        block("nope", "sender", sender).await,
        block(&message, "sender", "anna@family.example").await,
    ] {
        assert_eq!(refused.unwrap_err().code(), Code::InvalidArgument);
    }
    let refused = unblock("nope", "sender").await.unwrap_err();
    assert_eq!(refused.code(), Code::InvalidArgument);
    let refused = unblock(&account, "subject").await.unwrap_err();
    assert_eq!(refused.code(), Code::InvalidArgument);
    let refused = list("nope").await.unwrap_err();
    assert_eq!(refused.code(), Code::InvalidArgument);

    block(&message, "sender", sender).await.unwrap();
    assert_eq!(
        list(&account).await.unwrap().into_inner().rules,
        [pb::BlockedRule {
            label: "newsletter".into(),
            kind: "sender".into(),
            value: sender.into(),
        }]
    );
    unblock(&account, "sender").await.unwrap();
    assert!(list(&account).await.unwrap().into_inner().rules.is_empty());
    let gone = unblock(&account, "sender").await.unwrap_err();
    assert_eq!(gone.code(), Code::NotFound);
}
