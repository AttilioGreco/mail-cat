use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;
use tokio_stream::StreamExt;
use tokio_util::sync::CancellationToken;

use mc_client::{
    Account, Attachment, AuthStatus, ClientError, ComposeAttachment, ComposeInput, ComposeView,
    ContactHit, ConversationSummary, FeatureStatus, ImapAccountParams, MailCatClient, Mailbox,
    MailboxModel, MailboxNotificationKind, MessageBody, MessageFlag, MessageSummary,
    OAuthLoginEvent, OAuthProvider, SearchHit, Suggestion, SyncPhase, SyncProgress, ThreadMessage,
};

/// Tauri managed state — single shared client instance.
pub struct AppState {
    pub client: Mutex<Option<MailCatClient>>,
    pub socket_path: std::path::PathBuf,
    /// Set while the start-up check may still be registering or launching the
    /// server, so early connects wait for it instead of failing.
    pub starting: AtomicBool,
}

/// Where a desktop notification wants the UI to navigate.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DeepLink {
    Message {
        account_id: String,
        mailbox_id: String,
        message_id: String,
    },
    /// An occurrence of a calendar event; `start` is its Unix time in seconds.
    Event {
        account_id: String,
        calendar: String,
        href: String,
        start: i64,
    },
}

impl DeepLink {
    const MESSAGE_FLAG: &'static str = "--open-message";
    const EVENT_FLAG: &'static str = "--open-event";

    /// Parse `--open-message <account>/<mailbox>/<message>` or
    /// `--open-event <account>/<calendar>/<href>/<start>` out of a process argv;
    /// the calendar and href are percent-encoded, as they hold slashes.
    ///
    /// Returns `None` for anything malformed: a bad deep link must degrade to
    /// "just open the app", never abort startup.
    pub fn from_args<I, S>(args: I) -> Option<Self>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        let mut args = args.into_iter();
        while let Some(arg) = args.next() {
            let arg = arg.as_ref();
            for (flag, parse) in [
                (
                    Self::MESSAGE_FLAG,
                    Self::parse_message as fn(&str) -> Option<Self>,
                ),
                (Self::EVENT_FLAG, Self::parse_event),
            ] {
                // Accept both `--flag VALUE` and `--flag=VALUE`.
                let Some(value) = arg.strip_prefix(flag) else {
                    continue;
                };
                return match value.strip_prefix('=') {
                    Some(inline) => parse(inline),
                    None if value.is_empty() => parse(args.next()?.as_ref()),
                    None => None, // e.g. `--open-messageXYZ`
                };
            }
        }
        None
    }

    fn parse_message(value: &str) -> Option<Self> {
        let [account_id, mailbox_id, message_id] = non_empty_parts(value)?;
        Some(Self::Message {
            account_id,
            mailbox_id,
            message_id,
        })
    }

    fn parse_event(value: &str) -> Option<Self> {
        let [account_id, calendar, href, start] = non_empty_parts(value)?;
        let decode = |text: String| {
            percent_encoding::percent_decode_str(&text)
                .decode_utf8()
                .ok()
                .map(|decoded| decoded.into_owned())
        };
        Some(Self::Event {
            account_id,
            calendar: decode(calendar)?,
            href: decode(href)?,
            start: start.parse().ok()?,
        })
    }

    /// Render back to the wire form of the flag that carries it.
    pub fn to_arg_value(&self) -> String {
        match self {
            Self::Message {
                account_id,
                mailbox_id,
                message_id,
            } => format!("{account_id}/{mailbox_id}/{message_id}"),
            Self::Event {
                account_id,
                calendar,
                href,
                start,
            } => {
                let encode = |text| {
                    percent_encoding::utf8_percent_encode(text, percent_encoding::NON_ALPHANUMERIC)
                };
                format!("{account_id}/{}/{}/{start}", encode(calendar), encode(href))
            }
        }
    }
}

/// `value` split on `/` into exactly `N` trimmed, non-empty parts.
fn non_empty_parts<const N: usize>(value: &str) -> Option<[String; N]> {
    let parts: Vec<String> = value.split('/').map(|p| p.trim().to_owned()).collect();
    if parts.iter().any(String::is_empty) {
        return None;
    }
    parts.try_into().ok()
}

/// Deep link captured at startup, waiting for the frontend to ask for it.
///
/// The webview is not listening yet when the process starts, so a cold-start
/// link cannot be delivered as an event — the frontend pulls it instead.
pub struct PendingDeepLink(pub Mutex<Option<DeepLink>>);

/// Hand the startup deep link to the frontend exactly once.
#[tauri::command]
pub async fn take_pending_deep_link(
    state: State<'_, PendingDeepLink>,
) -> Result<Option<DeepLink>, String> {
    Ok(state.0.lock().await.take())
}

/// Tracks active mailbox watch tasks (mailbox_id → (token, ref_count)).
///
/// Multiple callers can independently request the same mailbox watcher
/// (e.g. MessageList for the selected folder AND the permanent INBOX watcher
/// in Sidebar). The background task runs as long as ref_count > 0 and is
/// cancelled only when the last caller calls `stop_watching`.
pub struct WatchState {
    pub watchers: Mutex<HashMap<String, (CancellationToken, usize)>>,
}

impl WatchState {
    pub fn new() -> Self {
        Self {
            watchers: Mutex::new(HashMap::new()),
        }
    }
}

// ── Serializable DTOs (mirrors mc-client types for JS) ──────────────────────

#[derive(Serialize)]
pub struct AccountDto {
    pub id: String,
    pub name: String,
    pub email: String,
    /// "active" | "disabled" | "error" | "needs_reauth" | "credentials_rejected" | "unknown"
    pub status: String,
    /// "folders" | "labels"
    pub mailbox_model: String,
    pub supports_tags: Option<bool>,
    pub auth: Option<AuthStatusDto>,
}

/// An account's live auth state, also emitted as the `account:auth` Tauri event.
#[derive(Serialize, Clone)]
pub struct AuthStatusDto {
    pub account_id: String,
    /// "active" | "offline" | "needs_reauth" | "credentials_rejected" | "oauth_client_invalid" | "unknown"
    pub state: String,
    pub reason: Option<String>,
    pub last_error: Option<String>,
    /// RFC 3339, like every timestamp below.
    pub since: Option<String>,
    pub next_retry: Option<String>,
    /// "google" | "microsoft"; `None` for a password account.
    pub oauth_provider: Option<String>,
    pub token_expires_at: Option<String>,
    /// Why the last SMTP login was refused; sending only.
    pub smtp_error: Option<String>,
    pub task_error: Option<String>,
    /// Contacts and calendars are separate features; a missing permission is
    /// fixed by re-authenticating.
    pub contacts: FeatureStatus,
    pub calendar: FeatureStatus,
    pub dav_syncing: bool,
    pub dav_last_sync: Option<String>,
    pub dav_last_error: Option<String>,
}

/// Download progress for one account.
#[derive(Serialize)]
pub struct AccountStatsDto {
    pub total_messages: u32,
    pub synced_messages: u32,
    pub pending_bodies: u32,
}

/// Live sync progress, emitted as the `sync:progress` Tauri event.
#[derive(Serialize, Clone)]
pub struct SyncProgressPayload {
    pub account_id: String,
    /// "discovering_mailboxes" | "fetching_envelopes" | "fetching_bodies" | "indexing" | "complete" | "error"
    pub phase: String,
    pub processed: u32,
    pub total: Option<u32>,
    pub message: Option<String>,
}

/// OAuth login progress, emitted as the `oauth:event` Tauri event.
#[derive(Serialize, Clone)]
pub struct OAuthEventPayload {
    /// "awaiting_browser" | "succeeded" | "failed"
    pub kind: String,
    pub authorize_url: Option<String>,
    pub email: Option<String>,
    pub message: Option<String>,
}

#[derive(Serialize)]
pub struct MailboxDto {
    pub id: String,
    pub account_id: String,
    pub path: String,
    pub display_path: String,
    pub display_name: String,
    /// "inbox" | "sent" | "drafts" | "trash" | "spam" | "archive" | "all" | "custom"
    pub mailbox_type: String,
    pub total_messages: u32,
    pub unread_messages: u32,
    pub subscribed: bool,
}

#[derive(Serialize)]
pub struct MessageSummaryDto {
    pub id: String,
    pub account_id: String,
    pub mailbox_ids: Vec<String>,
    pub subject: String,
    pub from_name: Option<String>,
    pub from_email: String,
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub date: String, // ISO 8601
    pub is_read: bool,
    pub is_flagged: bool,
    pub has_attachments: bool,
    pub tags: Vec<String>,
    pub preview: String,
}

#[derive(Serialize)]
pub struct MessageBodyDto {
    pub id: String,
    pub tags: Vec<String>,
    pub html_body: Option<String>,
    pub text_body: Option<String>,
    pub rfc_message_id: Option<String>,
    pub in_reply_to: Option<String>,
    pub references: Vec<String>,
    pub attachments: Vec<Attachment>,
}

/// Payload emitted on "mailbox:event" Tauri event.
#[derive(Clone, Serialize)]
pub struct MailboxEventPayload {
    pub mailbox_id: String,
    pub kind: String, // "counts_changed" | "new_message" | "message_expunged" | "flags_changed"
    pub total: Option<u32>,
    pub unseen: Option<u32>,
    pub remote_id: Option<String>,
}

// ── Conversions ──────────────────────────────────────────────────────────────

fn account_to_dto(a: Account) -> AccountDto {
    AccountDto {
        id: a.id,
        name: a.name,
        email: a.email,
        status: a.status.as_str().to_string(),
        mailbox_model: match a.mailbox_model {
            MailboxModel::Folders => "folders",
            MailboxModel::Labels => "labels",
        }
        .to_owned(),
        supports_tags: a.supports_tags,
        auth: a.auth.map(auth_status_to_dto),
    }
}

fn auth_status_to_dto(s: AuthStatus) -> AuthStatusDto {
    AuthStatusDto {
        account_id: s.account_id,
        state: s.state.as_str().to_owned(),
        reason: s.reason,
        last_error: s.last_error,
        since: s.since.map(|t| t.to_rfc3339()),
        next_retry: s.next_retry.map(|t| t.to_rfc3339()),
        oauth_provider: s.oauth_provider.map(|p| match p {
            OAuthProvider::Google => "google".to_owned(),
            OAuthProvider::Microsoft => "microsoft".to_owned(),
        }),
        token_expires_at: s.token_expires_at.map(|t| t.to_rfc3339()),
        smtp_error: s.smtp_error,
        task_error: s.task_error,
        contacts: s.contacts,
        calendar: s.calendar,
        dav_syncing: s.dav_syncing,
        dav_last_sync: s.dav_last_sync.map(|t| t.to_rfc3339()),
        dav_last_error: s.dav_last_error,
    }
}

fn sync_phase_to_str(phase: &SyncPhase) -> &'static str {
    match phase {
        SyncPhase::DiscoveringMailboxes => "discovering_mailboxes",
        SyncPhase::FetchingEnvelopes => "fetching_envelopes",
        SyncPhase::FetchingBodies => "fetching_bodies",
        SyncPhase::Indexing => "indexing",
        SyncPhase::Complete => "complete",
        SyncPhase::Error(_) => "error",
    }
}

fn sync_progress_to_payload(p: SyncProgress) -> SyncProgressPayload {
    SyncProgressPayload {
        account_id: p.account_id,
        phase: sync_phase_to_str(&p.phase).to_string(),
        processed: p.processed,
        total: p.total,
        message: match &p.phase {
            // The failure text is inside the phase, not the message field.
            SyncPhase::Error(e) => Some(e.clone()),
            _ => p.message,
        },
    }
}

fn mailbox_to_dto(m: Mailbox) -> MailboxDto {
    MailboxDto {
        id: m.id,
        account_id: m.account_id,
        path: m.path,
        display_path: m.display_path,
        display_name: m.display_name,
        mailbox_type: m.mailbox_type.as_str().to_string(),
        total_messages: m.total_messages,
        unread_messages: m.unread_messages,
        subscribed: m.subscribed,
    }
}

fn message_to_dto(m: MessageSummary) -> MessageSummaryDto {
    MessageSummaryDto {
        id: m.id,
        account_id: m.account_id,
        mailbox_ids: m.mailbox_ids,
        subject: m.subject,
        from_name: m.from_name,
        from_email: m.from_email,
        to: m.to,
        cc: m.cc,
        date: m.date.to_rfc3339(),
        is_read: m.is_read,
        is_flagged: m.is_flagged,
        has_attachments: m.has_attachments,
        tags: m.tags,
        preview: m.preview,
    }
}

fn body_to_dto(b: MessageBody) -> MessageBodyDto {
    MessageBodyDto {
        id: b.id,
        tags: b.tags,
        html_body: b.html_body,
        text_body: b.text_body,
        rfc_message_id: b.rfc_message_id,
        in_reply_to: b.in_reply_to,
        references: b.references,
        attachments: b.attachments,
    }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/// How long a connect keeps retrying while the server is being brought up.
const STARTUP_CONNECT_GRACE: std::time::Duration = std::time::Duration::from_secs(30);

pub(crate) async fn get_or_connect(state: &State<'_, AppState>) -> Result<MailCatClient, String> {
    let mut guard = state.client.lock().await;
    if guard.is_none() {
        let deadline = std::time::Instant::now() + STARTUP_CONNECT_GRACE;
        let client = loop {
            match MailCatClient::connect(&state.socket_path).await {
                Ok(client) => break client,
                Err(_)
                    if state.starting.load(Ordering::SeqCst)
                        && std::time::Instant::now() < deadline =>
                {
                    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                }
                Err(e) => return Err(e.to_string()),
            }
        };
        *guard = Some(client);
    }
    Ok(guard.as_ref().unwrap().clone())
}

// ── Commands ─────────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn list_accounts(state: State<'_, AppState>) -> Result<Vec<AccountDto>, String> {
    let client = get_or_connect(&state).await?;
    client
        .list_accounts()
        .await
        .map(|v| v.into_iter().map(account_to_dto).collect())
        .map_err(|e| e.to_string())
}

/// Reserved `WatchState` key for the single sync-progress watcher — it shares the
/// mailbox watcher's ref-counting so repeated mounts don't spawn duplicate tasks.
const SYNC_WATCH_KEY: &str = "__sync_progress__";

/// First delay before re-opening a dropped server stream.
const INITIAL_WATCH_BACKOFF: std::time::Duration = std::time::Duration::from_secs(1);
/// Ceiling for the reconnect delay: a watcher that stays down this long is
/// waiting for the server to come back, and hammering it buys nothing.
const MAX_WATCH_BACKOFF: std::time::Duration = std::time::Duration::from_secs(30);

/// Double the reconnect delay, capped. Kept separate so the ramp is testable.
fn next_backoff(current: std::time::Duration) -> std::time::Duration {
    (current * 2).min(MAX_WATCH_BACKOFF)
}

#[tauri::command]
pub async fn account_stats(
    account_id: String,
    state: State<'_, AppState>,
) -> Result<AccountStatsDto, String> {
    let client = get_or_connect(&state).await?;
    client
        .account_stats(&account_id)
        .await
        .map(|s| AccountStatsDto {
            total_messages: s.total_messages,
            synced_messages: s.synced_messages,
            pending_bodies: s.pending_bodies,
        })
        .map_err(|e| e.to_string())
}

/// Settings-form input for a manually configured IMAP account.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImapAccountInput {
    pub name: String,
    pub email: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub use_tls: bool,
    pub username: String,
    pub password: String,
    pub smtp_host: Option<String>,
    pub smtp_port: Option<u16>,
}

/// Add an IMAP account. The server records it in its config and keychain and
/// starts syncing it right away.
#[tauri::command]
pub async fn add_imap_account(
    params: ImapAccountInput,
    state: State<'_, AppState>,
) -> Result<AccountDto, String> {
    let client = get_or_connect(&state).await?;
    client
        .add_imap_account(ImapAccountParams {
            name: params.name,
            email: params.email,
            imap_host: params.imap_host,
            imap_port: params.imap_port,
            smtp_host: params.smtp_host,
            smtp_port: params.smtp_port,
            use_tls: params.use_tls,
            username: params.username,
            password: params.password,
        })
        .await
        .map(account_to_dto)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn remove_account(account_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let client = get_or_connect(&state).await?;
    client
        .remove_account(&account_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn restart_account(account_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let client = get_or_connect(&state).await?;
    client
        .restart_account(&account_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_account_password(
    account_id: String,
    password: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let client = get_or_connect(&state).await?;
    client
        .set_account_password(&account_id, &password)
        .await
        .map_err(|e| e.to_string())
}

/// Ask the server to sync an account now. Returns as soon as the sync is under
/// way — progress arrives through the `sync:progress` event stream.
#[tauri::command]
pub async fn sync_now(account_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let client = get_or_connect(&state).await?;

    // Opening the stream is what triggers the sync; the events themselves reach
    // the frontend through the watcher, so this task only has to drain it. The
    // stream borrows the client, so both move into the task.
    tokio::spawn(async move {
        let stream = match client.sync_account(&account_id, false, None).await {
            Ok(s) => s,
            Err(e) => {
                tracing::error!("sync_now failed for {account_id}: {e}");
                return;
            }
        };
        tokio::pin!(stream);
        while let Some(item) = stream.next().await {
            if let Err(e) = item {
                tracing::warn!("sync_now stream error for {account_id}: {e}");
                break;
            }
        }
    });

    Ok(())
}

/// Stream server-side sync progress into `sync:progress` Tauri events.
///
/// Watches every account, including syncs the client never asked for (boot sync,
/// the periodic tick, the body backfill worker) — that is where the download
/// percentage actually comes from. Idempotent; ref-counted like mailbox watchers.
#[tauri::command]
pub async fn start_sync_watch(
    app: AppHandle,
    state: State<'_, AppState>,
    watch_state: State<'_, WatchState>,
) -> Result<(), String> {
    let mut watchers = watch_state.watchers.lock().await;
    if let Some((_, ref_count)) = watchers.get_mut(SYNC_WATCH_KEY) {
        *ref_count += 1;
        return Ok(());
    }

    let client = get_or_connect(&state).await?;
    let token = CancellationToken::new();
    watchers.insert(SYNC_WATCH_KEY.to_string(), (token.clone(), 1));
    drop(watchers);

    tokio::spawn(async move {
        let mut backoff = INITIAL_WATCH_BACKOFF;

        // Same reconnect discipline as the mailbox watcher: without it a server
        // restart silently ends progress updates for the rest of the session.
        'reconnect: while !token.is_cancelled() {
            match client.watch_sync_progress(None).await {
                Ok(stream) => {
                    backoff = INITIAL_WATCH_BACKOFF;
                    tokio::pin!(stream);

                    loop {
                        tokio::select! {
                            _ = token.cancelled() => break 'reconnect,
                            item = stream.next() => match item {
                                None => {
                                    tracing::warn!("sync progress stream ended, reconnecting");
                                    break;
                                }
                                Some(Err(e)) => {
                                    tracing::error!("sync progress stream error: {e}, reconnecting");
                                    break;
                                }
                                Some(Ok(progress)) => {
                                    let payload = sync_progress_to_payload(progress);
                                    if let Err(e) = app.emit("sync:progress", &payload) {
                                        tracing::warn!("Failed to emit sync:progress: {e}");
                                    }
                                }
                            },
                        }
                    }
                }
                Err(e) => tracing::warn!("watch_sync_progress failed: {e}, retrying"),
            }

            tokio::select! {
                _ = token.cancelled() => break 'reconnect,
                _ = tokio::time::sleep(backoff) => {}
            }
            backoff = next_backoff(backoff);
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn stop_sync_watch(watch_state: State<'_, WatchState>) -> Result<(), String> {
    stop_watching(SYNC_WATCH_KEY.to_string(), watch_state).await
}

const AUTH_WATCH_KEY: &str = "__auth_status__";

/// Stream every account's auth state into `account:auth` Tauri events: one per
/// account on (re)connect, then one per change. Ref-counted like the others.
#[tauri::command]
pub async fn start_auth_watch(
    app: AppHandle,
    state: State<'_, AppState>,
    watch_state: State<'_, WatchState>,
) -> Result<(), String> {
    let mut watchers = watch_state.watchers.lock().await;
    if let Some((_, ref_count)) = watchers.get_mut(AUTH_WATCH_KEY) {
        *ref_count += 1;
        return Ok(());
    }

    let client = get_or_connect(&state).await?;
    let token = CancellationToken::new();
    watchers.insert(AUTH_WATCH_KEY.to_string(), (token.clone(), 1));
    drop(watchers);

    tokio::spawn(async move {
        let mut backoff = INITIAL_WATCH_BACKOFF;
        'reconnect: while !token.is_cancelled() {
            match client.watch_auth_status().await {
                Ok(stream) => {
                    backoff = INITIAL_WATCH_BACKOFF;
                    tokio::pin!(stream);
                    loop {
                        tokio::select! {
                            _ = token.cancelled() => break 'reconnect,
                            item = stream.next() => match item {
                                Some(Ok(status)) => {
                                    if let Err(e) = app.emit("account:auth", auth_status_to_dto(status)) {
                                        tracing::warn!("Failed to emit account:auth: {e}");
                                    }
                                }
                                Some(Err(e)) => {
                                    tracing::warn!("auth status stream error: {e}, reconnecting");
                                    break;
                                }
                                None => break,
                            },
                        }
                    }
                }
                Err(e) => tracing::warn!("watch_auth_status failed: {e}, retrying"),
            }
            tokio::select! {
                _ = token.cancelled() => break 'reconnect,
                _ = tokio::time::sleep(backoff) => {}
            }
            backoff = next_backoff(backoff);
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn stop_auth_watch(watch_state: State<'_, WatchState>) -> Result<(), String> {
    stop_watching(AUTH_WATCH_KEY.to_string(), watch_state).await
}

/// Run an OAuth2 login. Opens the system browser when the server hands us the
/// authorize URL, then reports the outcome through `oauth:event`.
#[tauri::command]
pub async fn start_oauth_login(
    name: String,
    email: String,
    provider: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let provider = match provider.as_str() {
        "google" => OAuthProvider::Google,
        "microsoft" => OAuthProvider::Microsoft,
        other => return Err(format!("unknown OAuth provider: {other}")),
    };

    let client = get_or_connect(&state).await?;

    tokio::spawn(async move {
        match client.start_oauth_login(&name, &email, provider).await {
            Ok(stream) => pump_oauth_events(app, stream).await,
            Err(e) => emit_oauth_failure(&app, e.to_string()),
        }
    });

    Ok(())
}

/// Re-run the OAuth2 login for an existing account whose token was revoked or
/// expired. Reports through the same `oauth:event` channel as a fresh login.
#[tauri::command]
pub async fn reauth_account(
    account_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let client = get_or_connect(&state).await?;

    tokio::spawn(async move {
        match client.reauth_account(&account_id).await {
            Ok(stream) => pump_oauth_events(app, stream).await,
            Err(e) => emit_oauth_failure(&app, e.to_string()),
        }
    });

    Ok(())
}

fn emit_oauth_failure(app: &AppHandle, message: String) {
    let _ = app.emit(
        "oauth:event",
        &OAuthEventPayload {
            kind: "failed".into(),
            authorize_url: None,
            email: None,
            message: Some(message),
        },
    );
}

/// Forwards an OAuth progress stream to the frontend as `oauth:event`, opening
/// the system browser when the authorize URL arrives.
async fn pump_oauth_events(
    app: AppHandle,
    stream: impl tokio_stream::Stream<Item = mc_client::Result<OAuthLoginEvent>>,
) {
    tokio::pin!(stream);
    while let Some(item) = stream.next().await {
        let payload = match item {
            Ok(OAuthLoginEvent::AwaitingBrowser { authorize_url }) => {
                // Best-effort: the URL also goes to the frontend so the user
                // can open it by hand if there is no desktop handler.
                if let Err(e) = mc_shared::browser::open_browser(&authorize_url) {
                    tracing::warn!("Failed to open browser for OAuth login: {e}");
                }
                OAuthEventPayload {
                    kind: "awaiting_browser".into(),
                    authorize_url: Some(authorize_url),
                    email: None,
                    message: None,
                }
            }
            Ok(OAuthLoginEvent::Succeeded { email }) => OAuthEventPayload {
                kind: "succeeded".into(),
                authorize_url: None,
                email: Some(email),
                message: None,
            },
            Ok(OAuthLoginEvent::Failed { message }) => OAuthEventPayload {
                kind: "failed".into(),
                authorize_url: None,
                email: None,
                message: Some(message),
            },
            Err(e) => OAuthEventPayload {
                kind: "failed".into(),
                authorize_url: None,
                email: None,
                message: Some(e.to_string()),
            },
        };

        let done = payload.kind != "awaiting_browser";
        if let Err(e) = app.emit("oauth:event", &payload) {
            tracing::warn!("Failed to emit oauth:event: {e}");
        }
        if done {
            break;
        }
    }
}

#[tauri::command]
pub async fn list_mailboxes(
    account_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<MailboxDto>, String> {
    let client = get_or_connect(&state).await?;
    client
        .list_mailboxes(&account_id)
        .await
        .map(|v| v.into_iter().map(mailbox_to_dto).collect())
        .map_err(|e| e.to_string())
}

/// Creates the label `path` (nested with `/`) on the account, or returns it
/// when it already exists.
#[tauri::command]
pub async fn create_label(
    account_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<MailboxDto, String> {
    let client = get_or_connect(&state).await?;
    client
        .create_mailbox(&account_id, &path)
        .await
        .map(mailbox_to_dto)
        .map_err(|e| e.to_string())
}

/// Subscribe or unsubscribe a mailbox. `Some` is a warning to show: the server
/// could not be told, so the choice holds on this machine only.
#[tauri::command]
pub async fn set_mailbox_subscribed(
    mailbox_id: String,
    subscribed: bool,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let client = get_or_connect(&state).await?;
    client
        .set_mailbox_subscribed(&mailbox_id, subscribed)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_messages(
    account_id: String,
    mailbox_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<MessageSummaryDto>, String> {
    let client = get_or_connect(&state).await?;
    client
        .list_messages(&account_id, &mailbox_id)
        .await
        .map(|v| v.into_iter().map(message_to_dto).collect())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_message(
    message_id: String,
    mailbox_id: String,
    state: State<'_, AppState>,
) -> Result<MessageBodyDto, String> {
    let client = get_or_connect(&state).await?;
    client
        .get_message(&message_id, &mailbox_id)
        .await
        .map(body_to_dto)
        .map_err(|e| e.to_string())
}

/// Start watching a mailbox for real-time changes.
///
/// Spawns a background task that streams IMAP IDLE notifications and emits
/// Tauri "mailbox:event" events to the frontend. Calling again with the same
/// mailbox_id is a no-op (idempotent). Call `stop_watching` to cancel.
#[tauri::command]
pub async fn start_watching(
    mailbox_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
    watch_state: State<'_, WatchState>,
) -> Result<(), String> {
    let mut watchers: tokio::sync::MutexGuard<'_, HashMap<String, (CancellationToken, usize)>> =
        watch_state.watchers.lock().await;

    // Already watching — just increment the ref count (idempotent task spawn)
    if let Some((_, ref_count)) = watchers.get_mut(&mailbox_id) {
        *ref_count += 1;
        return Ok(());
    }

    let client = get_or_connect(&state).await?;
    let token = CancellationToken::new();
    watchers.insert(mailbox_id.clone(), (token.clone(), 1));
    drop(watchers); // release lock before spawning

    let mid = mailbox_id.clone();
    tokio::spawn(async move {
        tracing::info!("Starting mailbox watcher for {mid}");
        let mut backoff = INITIAL_WATCH_BACKOFF;

        // Reconnect until cancelled. A dropped stream (server restart, transient
        // error) used to end this task for good: the `watchers` entry stayed
        // behind with its ref count, so every later `start_watching` was a no-op
        // and live updates never came back until the whole app was restarted.
        // The INBOX watcher makes that permanent, since the sidebar holds a
        // reference for the lifetime of the window.
        'reconnect: while !token.is_cancelled() {
            match client.watch_mailbox(&mid).await {
                Ok(stream) => {
                    backoff = INITIAL_WATCH_BACKOFF; // connected — reset the delay
                    tokio::pin!(stream);

                    loop {
                        tokio::select! {
                            _ = token.cancelled() => {
                                tracing::info!("Mailbox watcher cancelled for {mid}");
                                break 'reconnect;
                            }
                            item = stream.next() => {
                                match item {
                                    None => {
                                        tracing::warn!("Mailbox watch stream ended for {mid}, reconnecting");
                                        break;
                                    }
                                    Some(Err(e)) => {
                                        tracing::error!("Mailbox watch error for {mid}: {e}, reconnecting");
                                        break;
                                    }
                                    Some(Ok(notification)) => {
                            let payload = match notification.event {
                                MailboxNotificationKind::CountsChanged { total, unseen } => {
                                    MailboxEventPayload {
                                        mailbox_id: mid.clone(),
                                        kind: "counts_changed".into(),
                                        total: Some(total),
                                        unseen: Some(unseen),
                                        remote_id: None,
                                    }
                                }
                                MailboxNotificationKind::NewMessage { remote_id } => {
                                    MailboxEventPayload {
                                        mailbox_id: mid.clone(),
                                        kind: "new_message".into(),
                                        total: None,
                                        unseen: None,
                                        remote_id: Some(remote_id),
                                    }
                                }
                                MailboxNotificationKind::MessageExpunged { .. } => {
                                    MailboxEventPayload {
                                        mailbox_id: mid.clone(),
                                        kind: "message_expunged".into(),
                                        total: None,
                                        unseen: None,
                                        remote_id: None,
                                    }
                                }
                                MailboxNotificationKind::FlagsChanged => {
                                    MailboxEventPayload {
                                        mailbox_id: mid.clone(),
                                        kind: "flags_changed".into(),
                                        total: None,
                                        unseen: None,
                                        remote_id: None,
                                    }
                                }
                            };

                                        tracing::debug!(
                                            "[tauri] Emitting mailbox:event kind={} mailbox_id={}",
                                            payload.kind,
                                            payload.mailbox_id
                                        );
                                        if let Err(e) = app.emit("mailbox:event", &payload) {
                                            tracing::warn!("Failed to emit mailbox:event: {e}");
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                Err(e) => tracing::warn!("watch_mailbox failed for {mid}: {e}, retrying"),
            }

            tokio::select! {
                _ = token.cancelled() => break 'reconnect,
                _ = tokio::time::sleep(backoff) => {}
            }
            backoff = next_backoff(backoff);
        }
    });

    Ok(())
}

/// Stop watching a mailbox (cancels the background IDLE task).
#[tauri::command]
pub async fn stop_watching(
    mailbox_id: String,
    watch_state: State<'_, WatchState>,
) -> Result<(), String> {
    let mut watchers: tokio::sync::MutexGuard<'_, HashMap<String, (CancellationToken, usize)>> =
        watch_state.watchers.lock().await;
    if let Some((_, ref_count)) = watchers.get_mut(&mailbox_id) {
        *ref_count -= 1;
        if *ref_count == 0 {
            let (token, _) = watchers.remove(&mailbox_id).unwrap();
            token.cancel();
        }
    }
    Ok(())
}

// ── Mutation commands ─────────────────────────────────────────────────────

/// DTO for search results.
#[derive(Serialize)]
pub struct SearchHitDto {
    pub message_id: String,
    pub mailbox_ids: Vec<String>,
    pub score: f32,
    pub snippet: Option<String>,
    pub subject: String,
    pub from_name: Option<String>,
    pub from_email: String,
    pub date: i64,
    pub message: Option<MessageSummaryDto>,
    pub conversation: Option<ConversationSummaryDto>,
}

fn search_hit_to_dto(h: SearchHit) -> SearchHitDto {
    SearchHitDto {
        message_id: h.message_id,
        mailbox_ids: h.mailbox_ids,
        score: h.score,
        snippet: h.snippet,
        subject: h.subject,
        from_name: h.from_name,
        from_email: h.from_email,
        date: h.date,
        message: h.message.map(message_to_dto),
        conversation: h.conversation.map(conversation_to_dto),
    }
}

fn str_to_flag(s: &str) -> Option<MessageFlag> {
    match s {
        "seen" => Some(MessageFlag::Seen),
        "answered" => Some(MessageFlag::Answered),
        "flagged" => Some(MessageFlag::Flagged),
        "deleted" => Some(MessageFlag::Deleted),
        "draft" => Some(MessageFlag::Draft),
        _ => None,
    }
}

#[tauri::command]
pub async fn set_flags(
    message_id: String,
    flags_to_add: Vec<String>,
    flags_to_remove: Vec<String>,
    state: State<'_, AppState>,
) -> Result<MessageSummaryDto, String> {
    let client = get_or_connect(&state).await?;
    let add: Vec<MessageFlag> = flags_to_add.iter().filter_map(|s| str_to_flag(s)).collect();
    let remove: Vec<MessageFlag> = flags_to_remove
        .iter()
        .filter_map(|s| str_to_flag(s))
        .collect();
    client
        .set_flags(&message_id, &add, &remove)
        .await
        .map(message_to_dto)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn mark_mailbox_read(
    mailbox_id: String,
    state: State<'_, AppState>,
) -> Result<u32, String> {
    let client = get_or_connect(&state).await?;
    client
        .mark_mailbox_read(&mailbox_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn move_message(
    message_id: String,
    from_mailbox_id: String,
    to_mailbox_id: String,
    state: State<'_, AppState>,
) -> Result<MessageSummaryDto, String> {
    let client = get_or_connect(&state).await?;
    client
        .move_message(&message_id, &from_mailbox_id, &to_mailbox_id)
        .await
        .map(message_to_dto)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_message(
    message_id: String,
    mailbox_id: String,
    permanently: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let client = get_or_connect(&state).await?;
    client
        .delete_message(&message_id, &mailbox_id, permanently)
        .await
        .map_err(|e| e.to_string())
}

/// A message and the mailbox a bulk action takes it from.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageRefDto {
    pub message_id: String,
    pub mailbox_id: String,
}

fn message_refs(messages: Vec<MessageRefDto>) -> Vec<(String, String)> {
    messages
        .into_iter()
        .map(|m| (m.message_id, m.mailbox_id))
        .collect()
}

/// Bulk delete. Returns `[succeeded, failed]` so the UI can report a partial
/// result instead of claiming everything worked.
#[tauri::command]
pub async fn delete_messages(
    messages: Vec<MessageRefDto>,
    permanently: bool,
    state: State<'_, AppState>,
) -> Result<[u32; 2], String> {
    let client = get_or_connect(&state).await?;
    client
        .delete_messages(message_refs(messages), permanently)
        .await
        .map(|(ok, ko)| [ok, ko])
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn move_messages(
    messages: Vec<MessageRefDto>,
    to_mailbox_id: String,
    state: State<'_, AppState>,
) -> Result<[u32; 2], String> {
    let client = get_or_connect(&state).await?;
    client
        .move_messages(message_refs(messages), &to_mailbox_id)
        .await
        .map(|(ok, ko)| [ok, ko])
        .map_err(|e| e.to_string())
}

/// Adds and removes mailbox labels. Removing a message's last label fails
/// with a precondition error the UI shows inline.
#[tauri::command]
pub async fn change_labels(
    message_ids: Vec<String>,
    add_mailbox_ids: Vec<String>,
    remove_mailbox_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<[u32; 2], String> {
    let client = get_or_connect(&state).await?;
    client
        .change_labels(message_ids, add_mailbox_ids, remove_mailbox_ids)
        .await
        .map(|(ok, ko)| [ok, ko])
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn archive_messages(
    message_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<[u32; 2], String> {
    let client = get_or_connect(&state).await?;
    client
        .archive_messages(message_ids)
        .await
        .map(|(ok, ko)| [ok, ko])
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn modify_tags(
    message_id: String,
    add: Vec<String>,
    remove: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let client = get_or_connect(&state).await?;
    client
        .modify_tags(&message_id, add, remove)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_account_mailbox_model(
    account_id: String,
    labels: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let client = get_or_connect(&state).await?;
    let model = if labels {
        MailboxModel::Labels
    } else {
        MailboxModel::Folders
    };
    client
        .set_account_mailbox_model(&account_id, model)
        .await
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeIdentityDto {
    pub account_id: String,
    pub display_name: String,
    pub email: String,
    pub signature_html: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForwardedAttachmentDto {
    pub id: String,
    pub filename: String,
    pub size: u64,
    pub mime_type: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InlineImageDto {
    pub content_id: String,
    pub mime_type: String,
    pub data_base64: String,
}

/// Starting state of the compose window; every default is computed server-side.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeDto {
    pub draft_id: Option<String>,
    pub account_id: String,
    pub identities: Vec<ComposeIdentityDto>,
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub bcc: Vec<String>,
    pub subject: String,
    pub body: String,
    pub body_kind: String,
    pub quoted_html: Option<String>,
    pub signature_html: Option<String>,
    pub forwarded_attachments: Vec<ForwardedAttachmentDto>,
    pub inline_images: Vec<InlineImageDto>,
    pub mode: String,
    pub source_message_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeAttachmentInput {
    pub filename: String,
    pub mime_type: String,
    pub content_id: Option<String>,
    pub data_base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeInputDto {
    pub draft_id: Option<String>,
    pub account_id: String,
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub bcc: Vec<String>,
    pub subject: String,
    pub body: String,
    pub body_kind: String,
    pub mode: String,
    pub source_message_id: Option<String>,
    pub attachments: Vec<ComposeAttachmentInput>,
    pub forwarded_attachment_ids: Vec<String>,
}

impl ComposeInputDto {
    fn into_client(self) -> Result<ComposeInput, String> {
        let attachments = self
            .attachments
            .into_iter()
            .map(|a| {
                let data = BASE64.decode(a.data_base64.as_bytes()).map_err(|e| {
                    mc_shared::tr!(
                        "Allegato «{}» non leggibile: {e}",
                        "Attachment “{}” cannot be read: {e}",
                        a.filename
                    )
                })?;
                Ok(ComposeAttachment {
                    filename: a.filename,
                    mime_type: a.mime_type,
                    content_id: a.content_id,
                    data,
                })
            })
            .collect::<Result<_, String>>()?;
        Ok(ComposeInput {
            draft_id: self.draft_id,
            account_id: self.account_id,
            to: self.to,
            cc: self.cc,
            bcc: self.bcc,
            subject: self.subject,
            body: self.body,
            body_kind: self.body_kind,
            mode: self.mode,
            source_message_id: self.source_message_id,
            attachments,
            forwarded_attachment_ids: self.forwarded_attachment_ids,
        })
    }
}

fn compose_to_dto(v: ComposeView) -> ComposeDto {
    ComposeDto {
        draft_id: v.draft_id,
        account_id: v.account_id,
        identities: v
            .identities
            .into_iter()
            .map(|i| ComposeIdentityDto {
                account_id: i.account_id,
                display_name: i.display_name,
                email: i.email,
                signature_html: i.signature_html,
            })
            .collect(),
        to: v.to,
        cc: v.cc,
        bcc: v.bcc,
        subject: v.subject,
        body: v.body,
        body_kind: v.body_kind,
        quoted_html: v.quoted_html,
        signature_html: v.signature_html,
        forwarded_attachments: v
            .forwarded_attachments
            .into_iter()
            .map(|a| ForwardedAttachmentDto {
                id: a.id,
                filename: a.filename,
                size: a.size,
                mime_type: a.mime_type,
            })
            .collect(),
        inline_images: v
            .inline_images
            .into_iter()
            .map(|i| InlineImageDto {
                content_id: i.content_id,
                mime_type: i.mime_type,
                data_base64: BASE64.encode(i.data),
            })
            .collect(),
        mode: v.mode,
        source_message_id: v.source_message_id,
    }
}

/// Compose errors are shown to the user as-is ("Indirizzo non valido: «x»"),
/// so drop the gRPC status wrapping around the server's message.
fn compose_error(e: ClientError) -> String {
    match e {
        ClientError::Grpc(status) => status.message().to_owned(),
        e => e.to_string(),
    }
}

/// `mode`: "new" | "reply" | "replyAll" | "forward" | "draft".
#[tauri::command]
pub async fn prepare_compose(
    mode: String,
    message_id: Option<String>,
    account_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<ComposeDto, String> {
    let client = get_or_connect(&state).await?;
    client
        .prepare_compose(&mode, message_id, account_id)
        .await
        .map(compose_to_dto)
        .map_err(compose_error)
}

/// Returns the id of the sent message.
#[tauri::command]
pub async fn send_compose(
    input: ComposeInputDto,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let input = input.into_client()?;
    let client = get_or_connect(&state).await?;
    client.send_compose(input).await.map_err(compose_error)
}

/// Returns the id of the stored draft (pass it back as `draftId` next time).
#[tauri::command]
pub async fn save_draft(
    input: ComposeInputDto,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let input = input.into_client()?;
    let client = get_or_connect(&state).await?;
    client.save_draft(input).await.map_err(compose_error)
}

#[tauri::command]
pub async fn discard_draft(draft_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let client = get_or_connect(&state).await?;
    client.discard_draft(&draft_id).await.map_err(compose_error)
}

#[tauri::command]
pub async fn search_messages(
    query: String,
    account_id: Option<String>,
    mailbox_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<SearchHitDto>, String> {
    let client = get_or_connect(&state).await?;
    client
        .search(&query, account_id.as_deref(), mailbox_id.as_deref())
        .await
        .map(|v| v.into_iter().map(search_hit_to_dto).collect())
        .map_err(|e| e.to_string())
}

// ── Contacts ─────────────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct ContactHitDto {
    pub id: String,
    pub display_name: String,
    pub primary_email: String,
    pub all_emails: Vec<String>,
    pub organization: Option<String>,
    pub account_scope: Option<String>,
    pub is_cross_account: bool,
}

fn contact_hit_to_dto(h: ContactHit) -> ContactHitDto {
    ContactHitDto {
        id: h.id,
        display_name: h.display_name,
        primary_email: h.primary_email,
        all_emails: h.all_emails,
        organization: h.organization,
        account_scope: h.account_scope,
        is_cross_account: h.is_cross_account,
    }
}

#[tauri::command]
pub async fn search_contacts(
    query: String,
    limit: Option<u32>,
    requesting_account_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<ContactHitDto>, String> {
    let client = get_or_connect(&state).await?;
    client
        .search_contacts(&query, limit.unwrap_or(10), requesting_account_id)
        .await
        .map(|v| v.into_iter().map(contact_hit_to_dto).collect())
        .map_err(|e| e.to_string())
}

/// Backfill the address book by scanning all stored messages.
///
/// For each from/to/cc address found, idempotently creates a contact if one
/// doesn't already exist. Returns `[new_contacts, already_existed]`.
#[tauri::command]
pub async fn backfill_contacts_from_messages(
    account_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<(u32, u32), String> {
    let client = get_or_connect(&state).await?;
    client
        .backfill_contacts_from_messages(account_id)
        .await
        .map_err(|e| e.to_string())
}

/// Rebuild the server-side contact search index from stored contact data.
///
/// Useful after a fresh install or when the Tantivy index is out of sync.
/// Returns the number of contacts that were indexed.
#[tauri::command]
pub async fn rebuild_contact_index(
    account_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<u32, String> {
    let client = get_or_connect(&state).await?;
    client
        .rebuild_contact_index(account_id)
        .await
        .map_err(|e| e.to_string())
}

// ── Suggest ──────────────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct SuggestionDto {
    pub field: String,
    pub value: String,
    pub doc_count: u32,
}

fn suggestion_to_dto(s: Suggestion) -> SuggestionDto {
    SuggestionDto {
        field: s.field,
        value: s.value,
        doc_count: s.doc_count,
    }
}

#[tauri::command]
pub async fn suggest_messages(
    prefix: String,
    scope: Option<String>,
    max_per_field: Option<u32>,
    state: State<'_, AppState>,
) -> Result<Vec<SuggestionDto>, String> {
    let client = get_or_connect(&state).await?;
    client
        .suggest(&prefix, scope.as_deref(), max_per_field.unwrap_or(5))
        .await
        .map(|v| v.into_iter().map(suggestion_to_dto).collect())
        .map_err(|e| e.to_string())
}

// ── Conversations ─────────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct ConversationSummaryDto {
    pub thread_id: String,
    pub account_id: String,
    pub subject: String,
    pub message_count: u32,
    pub unread_count: u32,
    pub last_message_at: String, // ISO 8601
    pub latest_sender: String,
    /// Domain message UUID — pass this to `get_thread`, NOT thread_id.
    pub sample_message_id: String,
    pub mailbox_ids: Vec<String>,
    pub tags: Vec<String>,
    pub is_flagged: bool,
    pub has_attachments: bool,
    pub preview: String,
}

fn conversation_to_dto(c: ConversationSummary) -> ConversationSummaryDto {
    ConversationSummaryDto {
        thread_id: c.thread_id,
        account_id: c.account_id,
        subject: c.subject,
        message_count: c.message_count,
        unread_count: c.unread_count,
        last_message_at: c.last_message_at.to_rfc3339(),
        latest_sender: c.latest_sender,
        sample_message_id: c.sample_message_id,
        mailbox_ids: c.mailbox_ids,
        tags: c.tags,
        is_flagged: c.is_flagged,
        has_attachments: c.has_attachments,
        preview: c.preview,
    }
}

#[tauri::command]
pub async fn list_conversations(
    account_id: String,
    mailbox_id: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
    state: State<'_, AppState>,
) -> Result<Vec<ConversationSummaryDto>, String> {
    let client = get_or_connect(&state).await?;
    client
        .list_conversations(
            &account_id,
            mailbox_id.as_deref(),
            page.unwrap_or(1),
            page_size.unwrap_or(100),
        )
        .await
        .map(|v| v.into_iter().map(conversation_to_dto).collect())
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct ThreadMessageDto {
    pub id: String,
    pub rfc_message_id: Option<String>,
    pub from_name: Option<String>,
    pub from_email: String,
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub subject: String,
    pub date: String, // ISO 8601
    pub is_read: bool,
    pub is_flagged: bool,
    pub mailbox_ids: Vec<String>,
    pub tags: Vec<String>,
    pub html_body: Option<String>,
    pub text_body: Option<String>,
    pub in_reply_to: Option<String>,
    pub references: Vec<String>,
    pub attachments: Vec<Attachment>,
}

fn thread_message_to_dto(m: ThreadMessage) -> ThreadMessageDto {
    ThreadMessageDto {
        id: m.id,
        rfc_message_id: m.rfc_message_id,
        from_name: m.from_name,
        from_email: m.from_email,
        to: m.to,
        cc: m.cc,
        subject: m.subject,
        date: m.date.to_rfc3339(),
        is_read: m.is_read,
        is_flagged: m.is_flagged,
        mailbox_ids: m.mailbox_ids,
        tags: m.tags,
        html_body: m.html_body,
        text_body: m.text_body,
        in_reply_to: m.in_reply_to,
        references: m.references,
        attachments: m.attachments,
    }
}

#[tauri::command]
pub async fn get_thread(
    message_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<ThreadMessageDto>, String> {
    let client = get_or_connect(&state).await?;
    client
        .get_thread(&message_id)
        .await
        .map(|v| v.into_iter().map(thread_message_to_dto).collect())
        .map_err(|e| e.to_string())
}

pub mod attachments;
pub mod dav;
pub mod tagging;
pub mod theme;

#[cfg(test)]
mod tests;
