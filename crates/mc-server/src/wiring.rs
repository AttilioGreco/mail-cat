//! Dependency injection and application wiring.

use anyhow::Context;
use mc_shared::tr;
use std::collections::HashSet;
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

use mc_application::CommandBus;
use mc_application::bus::{InProcessCommandBus, InProcessEventBus, InProcessQueryBus};
use mc_application::handlers::dav::DavCommandHandler;
use mc_application::projections::{ProjectionEventHandler, SearchProjectionHandler};
use mc_application::{
    AccountLifecycle, AccountLocks, AuthGates, DavProviders, DavSyncService, EventPublisher,
    OAuthLoginTrigger, RefreshFn, SyncConfig, SyncService, SyncTrigger,
};
use mc_domain::{
    AccountId, AccountReadRepository, AccountWriteRepository, AggregateType, DomainError,
    DomainEvent, EventEnvelope, EventStore, MailboxPath, VectorIndex,
};
use mc_infrastructure::{
    AnyProvider, CatalogEmbedder, InMemoryProviderRegistry, SqliteDb, SqliteEventStore,
    SqliteRepository, SqliteTaggingStore, TantivySearchIndex, UsearchIndex,
};
use mc_interfaces::grpc::services::{
    AccountServiceImpl, CalendarServiceImpl, ContactServiceImpl, MailboxServiceImpl,
    MessageServiceImpl, SearchServiceImpl, TaggingServiceImpl,
};

use crate::account_runtime::{AccountRuntime, RuntimeDeps, create_account};
use crate::config::ServerConfig;
use crate::oauth_login::OAuthChallengeManager;

// Type aliases for concrete implementations
pub(crate) type ProviderRegistryImpl = InMemoryProviderRegistry<AnyProvider>;
pub(crate) type CommandBusImpl = InProcessCommandBus<
    SqliteRepository,     // AW
    SqliteRepository,     // CW
    SqliteEventStore,     // ES
    ProviderRegistryImpl, // PR
    SqliteRepository,     // MR
    InProcessEventBus,    // B
>;
pub(crate) type QueryBusImpl = InProcessQueryBus<
    SqliteRepository,   // AR
    SqliteRepository,   // MBR
    SqliteRepository,   // MR
    TantivySearchIndex, // SI
    SqliteRepository,   // CTR
    SqliteRepository,   // CR
>;
pub(crate) type SyncServiceImpl =
    SyncService<ProviderRegistryImpl, SqliteEventStore, SqliteRepository>;
/// How long the embedding model may sit unused in memory.
const EMBEDDER_IDLE: std::time::Duration = std::time::Duration::from_secs(300);

pub(crate) type TaggingServiceInner =
    mc_application::TaggingService<SqliteTaggingStore, SqliteRepository, CommandBusImpl>;
pub(crate) type SearchHandlerImpl =
    SearchProjectionHandler<Arc<TantivySearchIndex>, SqliteRepository, SqliteRepository>;

/// Application context with all wired dependencies.
pub struct AppContext {
    pub account_service: AccountServiceImpl<CommandBusImpl, QueryBusImpl>,
    pub mailbox_service: MailboxServiceImpl<CommandBusImpl, QueryBusImpl>,
    pub message_service: MessageServiceImpl<CommandBusImpl, QueryBusImpl>,
    pub search_service: SearchServiceImpl<QueryBusImpl>,
    pub contact_service: ContactServiceImpl<QueryBusImpl, CommandBusImpl>,
    pub calendar_service: CalendarServiceImpl<CommandBusImpl>,
    pub tagging_service: TaggingServiceImpl<SqliteTaggingStore, SqliteRepository, CommandBusImpl>,
    #[allow(dead_code)]
    pub sync_service: Arc<SyncServiceImpl>,
    #[allow(dead_code)]
    pub provider_registry: Arc<ProviderRegistryImpl>,
    #[allow(dead_code)]
    pub account_runtime: Arc<AccountRuntime>,
    /// Cancel this to trigger graceful shutdown of all background tasks.
    pub shutdown: CancellationToken,
}

impl AppContext {
    /// Wire up all dependencies from configuration.
    ///
    /// Account passwords/tokens are resolved from `secret_store` (the OS
    /// keychain), not from the config file — which by this point has already
    /// had its plaintext migrated out (see `secret_ingest`).
    pub async fn new(
        config: &ServerConfig,
        config_path: &str,
        secret_store: Arc<dyn mc_domain::SecretStore>,
        oauth_challenges: Arc<OAuthChallengeManager>,
    ) -> anyhow::Result<Self> {
        tracing::info!("Initializing application context (config: {config_path})...");

        // Shared shutdown token — cancel this to stop all background tasks.
        let shutdown = CancellationToken::new();

        // ── Infrastructure Layer ────────────────────────────────────────────

        let db_path = std::path::Path::new(&config.db_path);
        if db_path.is_dir() {
            anyhow::bail!(
                "db_path {} is a directory (the old sled database?); point it at a file, \
                 e.g. {}/mail-cat.db",
                db_path.display(),
                db_path.parent().unwrap_or(db_path).display()
            );
        }
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).context("failed to create database directory")?;
        }
        let db = SqliteDb::open(db_path).context("failed to open SQLite database")?;
        tracing::info!("Opened SQLite database at {}", config.db_path);

        let event_store = Arc::new(SqliteEventStore::new(db.clone()));
        // One repository serves every read/write trait, the projector and the
        // checkpoints; the Arc is for the buses.
        let bare_repository = SqliteRepository::new(db.clone(), event_store.clone());
        let repository_arc = Arc::new(bare_repository.clone());
        tracing::info!("Initialized repositories");

        // Create search index
        let search_index = Arc::new(
            TantivySearchIndex::new(&config.index_path).context("failed to create search index")?,
        );
        tracing::info!("Initialized search index at {}", config.index_path);

        // Providers are registered once the accounts are resolved, below.
        let provider_registry = Arc::new(InMemoryProviderRegistry::new());

        // ── Application Layer ───────────────────────────────────────────────

        // Create event bus (capacity: max 1000 events in flight)
        let event_bus = Arc::new(InProcessEventBus::new(1000));
        tracing::info!("Initialized event bus");

        // Message commands ask for these when the server did more than they
        // could record; served once the sync service exists.
        let (resync_tx, resync_rx) =
            tokio::sync::mpsc::unbounded_channel::<(AccountId, MailboxPath)>();

        // A mailbox rename and a sync must not interleave on one account.
        let account_locks = Arc::new(AccountLocks::default());

        // Contacts and calendars: the service the DAV loops run and the DAV
        // commands call, over the providers each account runtime registers.
        let dav_providers = Arc::new(DavProviders::default());
        let dav_sync = Arc::new(
            DavSyncService::new(
                repository_arc.clone(),
                event_store.clone(),
                dav_providers.clone(),
            )
            .with_event_publisher(event_bus.clone()),
        );

        // Create command bus
        let command_bus = Arc::new(
            InProcessCommandBus::new(
                repository_arc.clone(),    // AW
                repository_arc.clone(),    // CW
                event_store.clone(),       // ES
                provider_registry.clone(), // PR
                repository_arc.clone(),    // MR
                event_bus.clone(),         // B
            )
            .with_resync_requests(resync_tx)
            .with_sync_locks(account_locks.clone())
            .with_dav(DavCommandHandler::new(
                dav_sync.clone(),
                repository_arc.clone(),
            )),
        );
        tracing::info!("Initialized command bus");

        // Create query bus
        let query_bus = Arc::new(InProcessQueryBus::new(
            repository_arc.clone(), // AR
            repository_arc.clone(), // MBR
            repository_arc.clone(), // MR
            search_index.clone(),   // SI
            repository_arc.clone(), // CTR
            repository_arc.clone(), // CR
        ));
        tracing::info!("Initialized query bus");

        // Create sync service with default configuration
        let sync_config = SyncConfig {
            batch_size: 50,
            max_concurrent_bodies: 4,
            // Bodies are pulled by the throttled background backfill worker
            // (newest-first), not inline during the initial envelope sync — so
            // a 30k-message account doesn't burst Gmail's daily bandwidth cap.
            eager_body_fetch: false,
        };
        let sync_service = Arc::new(
            SyncService::new(
                provider_registry.clone(),
                event_store.clone(),
                repository_arc.clone(),
                sync_config,
            )
            .with_event_publisher(event_bus.clone())
            .with_account_locks(account_locks),
        );
        tracing::info!("Initialized sync service");

        {
            let sync = Arc::clone(&sync_service);
            tokio::spawn(async move { sync.serve_resyncs(resync_rx).await });
        }
        {
            let sync = Arc::clone(&sync_service);
            tokio::spawn(async move { sync.serve_subscription_jobs().await });
        }

        // Create projection event handlers and start catching up
        // Search index is an event-sourced projection with its own checkpoint,
        // refreshing messages from the read model. Shared across boot catch-up,
        // the live subscriber, and post-sync catch-up.
        // Embeddings are searched in a file per model next to the database.
        let vectors: Arc<dyn VectorIndex> = Arc::new(UsearchIndex::new(
            db_path.parent().unwrap_or(db_path).join("vectors"),
            SqliteTaggingStore::new(db.clone()),
        ));
        let search_handler = Arc::new(
            SearchProjectionHandler::new(
                search_index.clone(),
                bare_repository.clone(),
                bare_repository.clone(),
            )
            .with_vector_index(vectors.clone()),
        );
        // The model is downloaded next to the database only once the user
        // agrees, and is dropped from memory after 5 minutes unused.
        let models = db_path.parent().unwrap_or(db_path).join("models");
        let embedder = Arc::new(CatalogEmbedder::new(models, EMBEDDER_IDLE));
        let tagging = Arc::new(
            TaggingServiceInner::new(
                SqliteTaggingStore::new(db.clone()),
                bare_repository.clone(),
                command_bus.clone(),
            )
            .with_embedder(embedder)
            .with_vector_index(vectors),
        );
        let projection_handler =
            ProjectionEventHandler::new(bare_repository.clone(), bare_repository);
        tracing::info!("Initialized projection handlers");

        // Catch up projections on startup (rebuild read models from events).
        // Read model first so the search projection reads a current read model.
        tracing::info!("Catching up projections from event store...");
        projection_handler
            .catch_up(event_store.as_ref())
            .await
            .context("failed to catch up projections")?;
        if search_index.was_recreated() {
            // A new schema means an empty index. Refill it from the read model
            // in the background (searches see a partial index meanwhile) rather
            // than replaying the whole event log before the app opens.
            search_handler
                .reset()
                .await
                .context("failed to reset search index checkpoint")?;
            let (search, store) = (search_handler.clone(), event_store.clone());
            tokio::spawn(async move {
                tracing::info!("Rebuilding the search index from the read model");
                if let Err(err) = search.rebuild(store.as_ref()).await {
                    tracing::error!(
                        "search index rebuild failed, the next start replays the event log instead: {err}"
                    );
                }
            });
        } else {
            search_handler
                .catch_up(event_store.as_ref())
                .await
                .context("failed to catch up search index")?;
        }
        tracing::info!("Projections caught up successfully");

        // ── Accounts ────────────────────────────────────────────────────────
        // Do NOT swallow this error: if listing fails we must not fall through to
        // "no accounts exist" and mint duplicate accounts (with fresh IDs, forcing
        // a full IMAP re-sync) on top of whatever is already in the read model.
        let existing_accounts = repository_arc
            .list_accounts()
            .await
            .context("failed to list existing accounts during startup")?;

        // Transitions that must survive a restart (re-login needed, password
        // rejected, recovered) come out of the gates in order; appended below.
        let (auth_events_tx, auth_events) = tokio::sync::mpsc::unbounded_channel();
        let refresh: RefreshFn = Arc::new(|provider, refresh_token| {
            Box::pin(
                async move { mc_infrastructure::oauth::refresh(provider, &refresh_token).await },
            )
        });
        let auth_gates = Arc::new(AuthGates::new(
            refresh,
            secret_store.clone(),
            auth_events_tx,
        ));
        // Keeps OAuth tokens ahead of expiry; logins refresh on their own too.
        auth_gates.spawn_refresh_timer(shutdown.clone());

        let provisioner = Arc::new(crate::account_provisioner::ConfigAccountProvisioner::new(
            std::path::PathBuf::from(config_path),
            secret_store.clone(),
        )) as Arc<dyn mc_application::AccountProvisioner>;
        let account_runtime = Arc::new(AccountRuntime::new(RuntimeDeps {
            config_path: config_path.to_owned(),
            db: db.clone(),
            secret_store: secret_store.clone(),
            provisioner: provisioner.clone(),
            auth_gates: auth_gates.clone(),
            registry: provider_registry.clone(),
            repository: repository_arc.clone(),
            event_store: event_store.clone(),
            command_bus: command_bus.clone(),
            query_bus: query_bus.clone(),
            sync: sync_service.clone(),
            search: search_handler.clone(),
            dav: dav_sync,
            dav_providers: dav_providers.clone(),
            tagging: tagging.clone(),
            idle_enabled: std::env::var_os("MAIL_CAT_NO_IDLE").is_none(),
            shutdown: shutdown.clone(),
        }));

        // Before config.toml is read again: a removal the last run did not
        // finish must not leave its account declared there.
        let recovered = account_runtime
            .recover_removals()
            .await
            .context("failed to finish interrupted account removals")?;
        let declared = if recovered > 0 {
            ServerConfig::load_or_default(config_path).accounts
        } else {
            config.accounts.clone()
        };

        // Accounts declared in config but unknown to the database get their
        // aggregate now, so the catch-ups below replay their events.
        let mut created_new = false;
        for account_config in &declared {
            if existing_accounts
                .iter()
                .any(|a| a.email.as_str() == account_config.email)
            {
                continue;
            }
            create_account(account_config, &command_bus).await?;
            created_new = true;
        }

        // The port every OAuth login goes through — notification button, UI
        // button, add-account dialog. It owns handing a fresh token to the
        // account's gate, and starting an account the login just declared, so
        // no caller has to remember to.
        let oauth_trigger = Arc::new(crate::oauth_reauth::ReauthTrigger::new(
            oauth_challenges,
            auth_gates.clone(),
            account_runtime.clone(),
            secret_store.clone(),
        )) as Arc<dyn OAuthLoginTrigger>;

        // ── Live projection subscriber ───────────────────────────────────────
        // Every publisher has already applied its event to the read model
        // (sync, message commands, and the repository's own save), so the bus
        // only has to bring the search index along. A lagging subscriber
        // skips events; the post-sync and boot catch-up re-index them.
        {
            let mut sub = event_bus.subscribe();
            let search = search_handler.clone();
            let sd = shutdown.clone();
            tokio::spawn(async move {
                loop {
                    tokio::select! {
                        _ = sd.cancelled() => break,
                        envelope = sub.recv() => match envelope {
                            Some(e) => {
                                if let Err(err) = search.apply_live(&e).await {
                                    tracing::warn!("Live search projection error for {}: {}", e.payload.event_name(), err);
                                }
                            }
                            None => break,
                        },
                    }
                }
                tracing::info!("Live search subscriber exited");
            });
            tracing::info!("Live search subscriber started");
        }

        // ── Label suggestion: learns from label changes, applies by itself ───
        tagging.spawn(event_bus.subscribe(), shutdown.clone());

        // ── Auto-populate contacts from received and sent messages ───────────
        {
            let mut sub = event_bus.subscribe();
            let ensure_bus = command_bus.clone();
            let sd = shutdown.clone();
            tokio::spawn(async move {
                // A sender shows up on many messages; ensure each address once
                // per run instead of once per message. Holds only distinct
                // addresses, so it stays small.
                let mut ensured: HashSet<(AccountId, mc_domain::EmailAddress)> = HashSet::new();
                loop {
                    let envelope = tokio::select! {
                        _ = sd.cancelled() => break,
                        e = sub.recv() => match e { Some(v) => v, None => break },
                    };
                    let (account_id, addrs) = match envelope.payload {
                        mc_domain::DomainEvent::AccountRemoved { account_id } => {
                            ensured.retain(|(id, _)| *id != account_id);
                            continue;
                        }
                        mc_domain::DomainEvent::MessageReceived {
                            account_id,
                            envelope: mail,
                            ..
                        } => (account_id, [mail.from, mail.to, mail.cc].concat()),
                        // The people you write to are the ones autocomplete most needs.
                        mc_domain::DomainEvent::MessageSent {
                            account_id,
                            envelope: mail,
                            ..
                        } => (account_id, [mail.to, mail.cc, mail.bcc].concat()),
                        _ => continue,
                    };
                    for addr in addrs {
                        if !ensured.insert((account_id, addr.email.clone())) {
                            continue;
                        }
                        let cmd = mc_application::Command::EnsureContact {
                            email: addr.email,
                            display_name: addr.name.filter(|s| !s.is_empty()),
                            account_id,
                        };
                        if let Err(e) = ensure_bus.dispatch(cmd).await {
                            tracing::warn!("EnsureContact from message failed: {e}");
                        }
                    }
                }
                tracing::info!("EnsureContact subscriber exited");
            });
            tracing::info!("EnsureContact (auto-populate) subscriber started");
        }

        // ── Desktop notification subscriber ──────────────────────────────────
        // Listens for domain events on the event bus and fires OS desktop
        // notifications (notify-rust → D-Bus on Linux, WinRT on Windows,
        // NSUserNotification on macOS).
        //
        // Handled events:
        //   • MessageReceived  – new unread mail popup with action buttons:
        //       "Archivia" → MoveMessage to Archive mailbox via command bus
        //       "Apri Mail Cat" → spawns the mail-cat-ui process
        //     Actions are routed by the shared NotificationCenter listener, not
        //     by notify-rust's per-notification wait, so they keep working after
        //     the banner has moved into the shell's notification panel.
        //   • MessageFlagged(Seen) / MessageMailboxesChanged / MessageDeleted – dismiss any
        //     notification still up for that message. Covers reading the mail in
        //     another client (remote flag change → MessageFlagged) as well as
        //     acting on it from the notification itself.
        //   • Calendar reminders are scanned by `reminders`, which shows its
        //     notifications through the same center.
        //   • AccountSyncFailed – error alert (no actions)
        //   • AccountAuthExpired – error alert with "Ri-autentica" action:
        //       drives OAuthChallengeManager::start_login() in-process, opens the
        //       system browser, and on success hot-swaps the new tokens into the
        //       live OAuthRuntimeState cells (no server restart needed)
        {
            let mut sub = event_bus.subscribe();
            let notif_cmd_bus = command_bus.clone() as Arc<dyn mc_application::bus::CommandBus>;
            let notif_q_bus = query_bus.clone() as Arc<dyn mc_application::bus::QueryBus>;
            let notif_ui_bin = config.ui_bin.clone();
            let center = crate::notifications::NotificationCenter::connect().await;
            center.clone().spawn_action_loop(
                notif_cmd_bus.clone(),
                notif_q_bus.clone(),
                notif_ui_bin.clone(),
                shutdown.clone(),
            );
            Arc::new(crate::reminders::Reminders::new(
                repository_arc.clone(),
                mc_infrastructure::ReminderLog::new(db.clone()),
            ))
            .spawn(
                auth_gates.clone(),
                center.clone(),
                notif_ui_bin.clone(),
                shutdown.clone(),
            );
            let notif_gates = auth_gates.clone();
            let notif_oauth_trigger = oauth_trigger.clone();
            let sd = shutdown.clone();
            tokio::spawn(async move {
                loop {
                    let envelope = tokio::select! {
                        _ = sd.cancelled() => break,
                        e = sub.recv() => match e { Some(v) => v, None => break },
                    };
                    match envelope.payload {
                        mc_domain::DomainEvent::MessageReceived {
                            message_id,
                            account_id,
                            mailbox_id,
                            envelope: mail_envelope,
                            flags,
                            restored,
                            ..
                        } => {
                            if restored || flags.contains(&mc_domain::Flag::Seen) {
                                continue;
                            }
                            let from = mail_envelope
                                .from
                                .first()
                                .map(|a| a.name.as_deref().unwrap_or(a.email.as_str()).to_owned())
                                .unwrap_or_else(|| tr!("mittente sconosciuto", "unknown sender"));
                            let subject = mail_envelope.subject.clone();
                            let cmd = notif_cmd_bus.clone();
                            let q = notif_q_bus.clone();
                            let ui_bin = notif_ui_bin.clone();
                            let center = center.clone();
                            let target = crate::notifications::NotifiedMessage {
                                message_id,
                                account_id,
                                mailbox_id,
                            };
                            // Capture the tokio handle before entering the blocking task so we
                            // can drive async work (command dispatch, mailbox lookup) from the
                            // synchronous fallback action callback.
                            let rt = tokio::runtime::Handle::current();
                            tokio::task::spawn_blocking(move || {
                                let handle = match crate::notifications::notification()
                                    .summary(&tr!("Nuova mail da {from}", "New email from {from}"))
                                    .body(&subject)
                                    .icon(&app_icon_path())
                                    // "default" is the freedesktop action fired when the
                                    // notification body itself is clicked, which is what
                                    // most people reach for. It carries no button label.
                                    .action("default", &tr!("Apri", "Open"))
                                    .action("archive", &tr!("Archivia", "Archive"))
                                    .action("open", &tr!("Apri Mail Cat", "Open Mail Cat"))
                                    .show()
                                {
                                    Ok(h) => h,
                                    Err(e) => {
                                        tracing::warn!("Desktop notification failed: {e}");
                                        return;
                                    }
                                };
                                // Only freedesktop handles carry an id; elsewhere there
                                // is no shared listener and is_listening() is false.
                                #[cfg(target_os = "linux")]
                                if center.is_listening() {
                                    // The shared listener owns the actions from here
                                    // on; it survives the banner being swept into the
                                    // notification panel, and keeping the id lets us
                                    // dismiss the notification once the mail is read.
                                    center.track(
                                        handle.id(),
                                        crate::notifications::Notified::Message(target),
                                    );
                                    return;
                                }
                                // Fallback (no session bus): one-shot listener, actions
                                // only work while the notification is on screen.
                                handle.wait_for_action(move |action| {
                                    rt.block_on(crate::notifications::run_action(
                                        action,
                                        crate::notifications::Notified::Message(target),
                                        &cmd,
                                        &q,
                                        &ui_bin,
                                    ));
                                });
                            });
                        }

                        // Mail the user already dealt with — read here or in another
                        // client, archived, or deleted — should not keep a popup up.
                        mc_domain::DomainEvent::MessageFlagged {
                            message_id,
                            ref flags_added,
                            ..
                        } if flags_added.contains(&mc_domain::Flag::Seen) => {
                            center.close_for_message(&message_id).await;
                        }
                        mc_domain::DomainEvent::MessageMailboxesChanged { message_id, .. }
                        | mc_domain::DomainEvent::MessageDeleted { message_id, .. } => {
                            center.close_for_message(&message_id).await;
                        }
                        mc_domain::DomainEvent::AccountSyncFailed { account_id, error } => {
                            tokio::task::spawn_blocking(move || {
                                if let Err(e) = crate::notifications::notification()
                                    .summary(&tr!(
                                        "Errore di sincronizzazione – {}",
                                        "Sync error – {}",
                                        account_id.as_uuid()
                                    ))
                                    .body(&error)
                                    .icon("dialog-error")
                                    .show()
                                {
                                    tracing::warn!("Desktop notification failed: {e}");
                                }
                            });
                        }
                        mc_domain::DomainEvent::AccountAuthExpired { account_id, error } => {
                            // Only an OAuth account can be fixed by logging in again.
                            let Some(gate) = notif_gates
                                .get(&account_id)
                                .filter(|g| g.oauth_provider().is_some())
                            else {
                                continue;
                            };
                            spawn_reauth_notification(
                                account_id,
                                gate.email().to_owned(),
                                error,
                                notif_oauth_trigger.clone(),
                            );
                        }
                        mc_domain::DomainEvent::AccountCredentialsRejected {
                            account_id, ..
                        } => {
                            let Some(email) =
                                notif_gates.get(&account_id).map(|g| g.email().to_owned())
                            else {
                                continue;
                            };
                            tokio::task::spawn_blocking(move || {
                                if let Err(e) = crate::notifications::notification()
                                    .summary(&tr!(
                                        "Password rifiutata per {email}",
                                        "Password refused for {email}"
                                    ))
                                    .body(&tr!(
                                        "Aggiorna la password nelle impostazioni dell'account.",
                                        "Update the password in the account settings."
                                    ))
                                    .icon("dialog-error")
                                    .show()
                                {
                                    tracing::warn!("Desktop notification failed: {e}");
                                }
                            });
                        }
                        _ => {}
                    }
                }
                tracing::info!("Notification subscriber exited");
            });
            tracing::info!("Desktop notification subscriber started");
        }

        // Spawned after the notification subscriber, so a transition at boot
        // (the SMTP check) still pops its notification.
        {
            let event_store = event_store.clone() as Arc<dyn mc_domain::EventStore>;
            let repository = repository_arc.clone() as Arc<dyn AccountWriteRepository>;
            let publisher = event_bus.clone() as Arc<dyn mc_application::EventPublisher>;
            let mut auth_events = auth_events;
            tokio::spawn(async move {
                while let Some((account_id, event)) = auth_events.recv().await {
                    let name = event.event_name();
                    if let Err(e) = append_account_event(
                        account_id,
                        event,
                        &event_store,
                        &repository,
                        &publisher,
                    )
                    .await
                    {
                        tracing::error!(
                            "Failed recording {name} for {}: {e}",
                            account_id.as_uuid()
                        );
                    }
                }
            });
        }

        // Search-index maintenance runs through the search-index projection: the
        // live subscriber above applies runtime events instantly, and
        // `search_handler.catch_up` (boot + after each sync) is the lossless
        // backstop. No separate ad-hoc subscriber needed.

        // Re-run projection catch-up if new accounts were created
        if created_new {
            tracing::info!("Re-running projection catch-up for newly created accounts...");
            projection_handler
                .catch_up(event_store.as_ref())
                .await
                .context("failed to catch up projections after account creation")?;
            tracing::info!("Projections caught up after account creation");
        }

        // Search index was brought up to date incrementally by
        // `search_handler.catch_up` above (checkpoint-driven, no full rebuild).
        // If new accounts were just created, re-run it so any events replayed by
        // the account-creation catch-up are indexed too.
        if created_new {
            search_handler
                .catch_up(event_store.as_ref())
                .await
                .context("failed to catch up search index after account creation")?;
        }

        // Last, so the subscribers above see the first transitions and the
        // catch-ups have already replayed what the sync loops will extend.
        for account_config in &declared {
            account_runtime.start(account_config).await?;
        }
        tracing::info!("Started {} account(s)", declared.len());

        // An OAuth account that died before the user re-authenticated (e.g. server
        // restarted mid-outage) gets its "Ri-autentica" notification reissued
        // immediately instead of staying silently orphaned.
        for account in existing_accounts
            .iter()
            .filter(|a| a.status == mc_domain::AccountStatus::NeedsReauth)
        {
            if let Some(gate) = auth_gates
                .get(&account.id)
                .filter(|g| g.oauth_provider().is_some())
            {
                spawn_reauth_notification(
                    account.id,
                    gate.email().to_owned(),
                    tr!(
                        "Autenticazione scaduta — accedi di nuovo",
                        "Your sign-in has expired: sign in again"
                    ),
                    oauth_trigger.clone(),
                );
            }
        }

        // ── Interface Layer ─────────────────────────────────────────────────

        // Create gRPC services
        let account_service = AccountServiceImpl::new(command_bus.clone(), query_bus.clone())
            .with_sync_trigger(sync_service.clone() as Arc<dyn SyncTrigger>)
            .with_oauth_trigger(oauth_trigger.clone())
            .with_auth_gates(auth_gates.clone())
            .with_lifecycle(account_runtime.clone() as Arc<dyn AccountLifecycle>)
            .with_provisioner(provisioner);

        let mailbox_service = MailboxServiceImpl::new(command_bus.clone(), query_bus.clone())
            .with_sync_trigger(sync_service.clone() as Arc<dyn SyncTrigger>);

        let message_service =
            MessageServiceImpl::new(command_bus.clone(), query_bus.clone(), event_bus.clone());

        let search_service = SearchServiceImpl::new(query_bus.clone());

        let contact_service = ContactServiceImpl::new(
            query_bus.clone(),
            command_bus.clone(),
            repository_arc.clone(),
            repository_arc.clone(),
        );

        let calendar_service = CalendarServiceImpl::new(
            command_bus.clone(),
            repository_arc.clone(),
            event_bus.clone(),
            dav_providers.clone(),
        );

        let tagging_service = TaggingServiceImpl::new(tagging);

        tracing::info!("All services initialized successfully");

        Ok(Self {
            account_service,
            mailbox_service,
            message_service,
            search_service,
            contact_service,
            calendar_service,
            tagging_service,
            sync_service,
            provider_registry,
            account_runtime,
            shutdown,
        })
    }
}

/// Pops a desktop notification with a "Ri-autentica" action for an account whose
/// OAuth refresh token is dead, and drives the full re-auth flow if the user clicks
/// it. Fire-and-forget: spawns a blocking OS thread and returns immediately.
fn spawn_reauth_notification(
    account_id: AccountId,
    email: String,
    error: String,
    trigger: Arc<dyn OAuthLoginTrigger>,
) {
    tokio::task::spawn_blocking(move || {
        let handle = match crate::notifications::notification()
            .summary(&tr!(
                "{email} richiede una nuova autenticazione",
                "{email} needs you to sign in again"
            ))
            .body(&error)
            .icon("dialog-error")
            .action("reauth", &tr!("Ri-autentica", "Sign in again"))
            .show()
        {
            Ok(h) => h,
            Err(e) => {
                tracing::warn!("Desktop notification failed: {e}");
                return;
            }
        };
        let rt = tokio::runtime::Handle::current();
        handle.wait_for_action(move |action| {
            if action != "reauth" {
                return;
            }
            rt.block_on(async move {
                // The trigger owns reviving the account (tokens back into the
                // live cells, needs_reauth cleared, AccountReauthenticated
                // appended) — here we only drive the browser and report.
                let mut progress = trigger.start_reauth(account_id);
                while let Some(update) = progress.recv().await {
                    match update {
                        mc_application::OAuthLoginProgress::AwaitingBrowser { authorize_url } => {
                            if let Err(e) = mc_shared::browser::open_browser(&authorize_url) {
                                tracing::warn!(
                                    "Failed to open browser for re-auth ({e}) — \
                                     apri manualmente: {authorize_url}"
                                );
                            }
                        }
                        mc_application::OAuthLoginProgress::Succeeded { .. } => {
                            let _ = crate::notifications::notification()
                                .summary(&tr!("{email} ri-autenticato", "{email} signed in again"))
                                .body(&tr!(
                                    "Account riattivato con successo.",
                                    "The account is working again."
                                ))
                                .icon("dialog-information")
                                .show();
                        }
                        mc_application::OAuthLoginProgress::Failed { message } => {
                            tracing::warn!("Re-auth failed for {}: {message}", email);
                            let _ = crate::notifications::notification()
                                .summary(&tr!(
                                    "Ri-autenticazione fallita per {email}",
                                    "Could not sign in again as {email}"
                                ))
                                .body(&message)
                                .icon("dialog-error")
                                .show();
                        }
                    }
                }
            });
        });
    });
}

/// Appends a single event to an `Account` aggregate and publishes it to the
/// in-process event bus, mirroring `SyncService::append_and_project`'s
/// append-then-publish pattern (repository `save()` alone does not publish).
async fn append_account_event(
    account_id: AccountId,
    event: DomainEvent,
    event_store: &Arc<dyn EventStore>,
    account_repository: &Arc<dyn AccountWriteRepository>,
    event_publisher: &Arc<dyn EventPublisher>,
) -> Result<(), DomainError> {
    let mut account = account_repository
        .load(&account_id)
        .await?
        .ok_or_else(|| DomainError::AccountNotFound(account_id.to_string()))?;
    let sequence_number = event_store
        .current_sequence(&account_id.to_string())
        .await?
        + 1;

    account.apply(&event);
    account_repository
        .save(&account, vec![event.clone()])
        .await?;

    event_publisher.publish(EventEnvelope::new(
        account_id.to_string(),
        AggregateType::Account,
        sequence_number,
        event,
    ));
    Ok(())
}

/// Returns the path or name to use as the icon for desktop notifications.
///
/// Prefers the installed hicolor path (`~/.local/share/icons/hicolor/128x128/apps/mail-cat.png`)
/// because libnotify accepts absolute paths directly and renders them at full
/// fidelity regardless of whether `gtk-update-icon-cache` has run.
/// Falls back to the theme name `"mail-cat"` (works after `just install`).
pub(crate) fn app_icon_path() -> String {
    dirs::data_dir()
        .map(|d| d.join("icons/hicolor/128x128/apps/mail-cat.png"))
        .filter(|p| p.exists())
        .map_or_else(|| "mail-cat".to_owned(), |p| p.display().to_string())
}

#[cfg(test)]
mod tests;
