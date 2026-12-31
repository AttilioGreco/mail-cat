use std::collections::HashMap;

use async_trait::async_trait;
use mc_shared::pagination::{PagedResult, Pagination};
use serde::{Deserialize, Serialize};

use crate::error::DomainError;
use crate::events::DomainEvent;
use crate::model::account::{AccountId, AccountStatus, MailboxModel, ProviderType};
use crate::model::contact::{Contact, ContactEmail, ContactSource};
use crate::model::mailbox::{Mailbox, MailboxId};
use crate::model::message::{Envelope, Membership, Message};
use crate::traits::search_index::{SuggestScope, Suggestion};
use crate::value_objects::contact_id::ContactId;
use crate::value_objects::email_address::EmailAddress;
use crate::value_objects::flag::Flag;
use crate::value_objects::message_id::MessageId;
use crate::value_objects::message_key::MessageKey;
use crate::value_objects::remote_id::RemoteId;
use crate::value_objects::sync_cursor::SyncCursor;
use crate::value_objects::thread_id::ThreadId;

// ── Write-side Repositories ─────────────────────────────────────────────
//
// Write repositories work with the event store to persist aggregate state.
// They are responsible for loading (rehydrating) aggregates from events and
// appending new events.

use crate::model::account::Account;

/// Write-side repository for Account aggregate.
#[async_trait]
pub trait AccountWriteRepository: Send + Sync {
    /// Persist new events for the account. The repository handles event store
    /// interaction (append with expected sequence).
    async fn save(&self, account: &Account, events: Vec<DomainEvent>) -> Result<(), DomainError>;

    /// Load an account by rehydrating from the event store.
    async fn load(&self, id: &AccountId) -> Result<Option<Account>, DomainError>;
}

// ── Read-side Repositories (Projections) ────────────────────────────────
//
// Read repositories query the projected read models (materialized views).
// They are populated by event handlers that process domain events.
// Read models are eventually consistent with the event store.

/// Read model for account list views.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountSummary {
    pub id: AccountId,
    pub name: String,
    pub email: EmailAddress,
    pub provider_type: ProviderType,
    pub mailbox_model: MailboxModel,
    /// Whether the server accepts arbitrary message keywords (tags); `None`
    /// until a sync has found out. The tag UI is hidden unless `Some(true)`.
    pub supports_tags: Option<bool>,
    pub status: AccountStatus,
    pub total_unread: u32,
    /// Why the account is in `status`, for the states that need the user.
    #[serde(default)]
    pub status_error: Option<String>,
    /// When the account entered `status`; `None` before it ever changed.
    #[serde(default)]
    pub status_since: Option<chrono::DateTime<chrono::Utc>>,
}

/// How much of an account is actually downloaded locally.
///
/// `total_messages` is what the *server* reports across the account's mailboxes;
/// the other two are local facts. So "still to download" is
/// `total_messages - synced_messages` envelopes and `pending_bodies` bodies.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountSyncStats {
    /// Sum of server-side message counts over all known mailboxes.
    pub total_messages: u32,
    /// Envelopes stored in the local read model.
    pub synced_messages: u32,
    /// Stored envelopes whose body is still queued for download.
    pub pending_bodies: u32,
}

/// Read-side repository for accounts.
#[async_trait]
pub trait AccountReadRepository: Send + Sync {
    async fn get_account(&self, id: &AccountId) -> Result<Option<AccountSummary>, DomainError>;
    async fn list_accounts(&self) -> Result<Vec<AccountSummary>, DomainError>;

    /// Download progress for one account. Walks the local trees, so it is a
    /// scan — call it for a settings view, not per message.
    async fn account_stats(&self, id: &AccountId) -> Result<AccountSyncStats, DomainError>;
}

/// Read model for message list views (without body).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageSummary {
    pub id: MessageId,
    pub account_id: AccountId,
    pub memberships: Vec<Membership>,
    pub from_name: Option<String>,
    pub from_email: String,
    #[serde(default)]
    pub to: Vec<String>,
    #[serde(default)]
    pub cc: Vec<String>,
    pub subject: String,
    pub flags: Vec<Flag>,
    pub size_bytes: u64,
    pub has_attachments: bool,
    pub received_at: chrono::DateTime<chrono::Utc>,
    /// First words of the body. Repositories leave it empty: only list views need it.
    #[serde(default)]
    pub preview: String,
}

impl MessageSummary {
    /// The membership in `mailbox_id`, if the message is there.
    pub fn membership(&self, mailbox_id: MailboxId) -> Option<&Membership> {
        self.memberships.iter().find(|m| m.mailbox_id == mailbox_id)
    }
}

impl From<Message> for MessageSummary {
    fn from(m: Message) -> Self {
        let Envelope {
            from,
            to,
            cc,
            subject,
            ..
        } = m.envelope;
        let sender = from.into_iter().next();
        Self {
            id: m.id,
            account_id: m.account_id,
            memberships: m.memberships,
            from_email: sender
                .as_ref()
                .map(|a| a.email.to_string())
                .unwrap_or_default(),
            from_name: sender.and_then(|a| a.name),
            to: to.into_iter().map(|a| a.email.to_string()).collect(),
            cc: cc.into_iter().map(|a| a.email.to_string()).collect(),
            subject,
            flags: m.flags,
            size_bytes: m.size_bytes,
            has_attachments: m.has_attachments,
            received_at: m.received_at,
            preview: String::new(),
        }
    }
}

/// Read-side repository for mailboxes.
#[async_trait]
pub trait MailboxReadRepository: Send + Sync {
    async fn get_mailbox(&self, id: &MailboxId) -> Result<Option<Mailbox>, DomainError>;
    async fn list_mailboxes(&self, account_id: &AccountId) -> Result<Vec<Mailbox>, DomainError>;
}

/// The beginning of a message body, see [`MessageReadRepository::body_starts`].
#[derive(Debug, Clone, Default)]
pub struct BodyStart {
    pub text: Option<String>,
    pub html: Option<String>,
}

/// Read-side repository for messages.
#[async_trait]
pub trait MessageReadRepository: Send + Sync {
    async fn get_message(&self, id: &MessageId) -> Result<Option<Message>, DomainError>;

    /// The beginning of each body, cut at a fixed size: enough for a preview,
    /// not for reading. Messages without a body are left out.
    async fn body_starts(
        &self,
        ids: &[MessageId],
    ) -> Result<HashMap<MessageId, BodyStart>, DomainError>;

    async fn list_messages(
        &self,
        mailbox_id: &MailboxId,
        pagination: &Pagination,
    ) -> Result<PagedResult<MessageSummary>, DomainError>;

    async fn get_thread(&self, message_id: &MessageId) -> Result<Vec<Message>, DomainError>;

    /// Find a message summary by its remote id within a specific mailbox.
    async fn find_by_remote_id(
        &self,
        mailbox_id: &MailboxId,
        remote_id: &RemoteId,
    ) -> Result<Option<MessageSummary>, DomainError>;

    /// Which of `ids` a message in `mailbox_id` already holds.
    async fn held_ids(
        &self,
        mailbox_id: &MailboxId,
        ids: &[RemoteId],
    ) -> Result<std::collections::HashSet<RemoteId>, DomainError>;

    /// The message each of `keys` names in the account, for those it has.
    async fn find_by_keys(
        &self,
        account_id: &AccountId,
        keys: &[MessageKey],
    ) -> Result<std::collections::HashMap<MessageKey, MessageId>, DomainError>;

    /// Messages in `mailbox_id` whose remote id there is unknown.
    async fn pending_messages(&self, mailbox_id: &MailboxId)
    -> Result<Vec<MessageId>, DomainError>;

    /// Every copy of an RFC Message-ID (`<…>`) stored for an account.
    async fn find_by_rfc_id(
        &self,
        account_id: &AccountId,
        rfc_id: &str,
    ) -> Result<Vec<MessageSummary>, DomainError>;

    /// All unread (no `Seen` flag) message summaries in a mailbox.
    async fn find_unread_by_mailbox(
        &self,
        mailbox_id: &MailboxId,
    ) -> Result<Vec<MessageSummary>, DomainError>;

    /// Scan every stored message, optionally filtered by account.
    ///
    /// Used for contact backfill: extracts `from`/`to`/`cc` addresses from the
    /// stored envelopes and feeds them into `EnsureContact`.  Returns full
    /// `Message` objects so the caller can access envelope addresses.
    async fn scan_all_messages(
        &self,
        account_id: Option<&AccountId>,
    ) -> Result<Vec<Message>, DomainError>;

    /// `List-Id` of a message, kept outside `Message` because only the search
    /// index and the classifier read it.
    async fn list_id_of(&self, _id: &MessageId) -> Result<Option<String>, DomainError> {
        Ok(None)
    }

    /// Up to `limit` message ids after `after`, in id order: a cursor over the
    /// whole read model that never holds more than a page in memory.
    async fn message_ids_after(
        &self,
        _after: Option<&MessageId>,
        _limit: usize,
    ) -> Result<Vec<MessageId>, DomainError> {
        Ok(Vec::new())
    }

    /// Search-as-you-type: sender, recipient and subject values containing
    /// `prefix` (case-insensitive), most frequent first, at most
    /// `max_per_field` per field, grouped in the order from_email, from_name,
    /// to, subject. `Body` scope yields nothing (bodies are too long to suggest).
    async fn suggest(
        &self,
        prefix: &str,
        scope: Option<SuggestScope>,
        max_per_field: usize,
    ) -> Result<Vec<Suggestion>, DomainError>;
}

/// Checkpoint store for projections — tracks last processed global_position.
#[async_trait]
pub trait ProjectionCheckpoint: Send + Sync {
    async fn get_checkpoint(&self, projection_name: &str) -> Result<u64, DomainError>;
    async fn save_checkpoint(
        &self,
        projection_name: &str,
        global_position: u64,
    ) -> Result<(), DomainError>;
}

/// Where a collection's sync stands, as its provider reported it (see
/// [`SyncCursor`]). `collection` names what is synced: a mailbox today, an
/// address book or calendar later.
#[async_trait]
pub trait SyncCursorStore: Send + Sync {
    async fn get_cursor(
        &self,
        account_id: &AccountId,
        collection: &str,
    ) -> Result<Option<SyncCursor>, DomainError>;
    async fn put_cursor(
        &self,
        account_id: &AccountId,
        collection: &str,
        cursor: &SyncCursor,
    ) -> Result<(), DomainError>;
    async fn delete_cursor(
        &self,
        account_id: &AccountId,
        collection: &str,
    ) -> Result<(), DomainError>;
}

/// A mailbox rename sent, or about to be sent, to the server whose local
/// record is not yet written. Display paths, as the server lists them, are
/// what tells afterwards whether it went through.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingRename {
    pub mailbox_id: MailboxId,
    pub account_id: AccountId,
    pub old_display: String,
    pub new_display: String,
}

/// Renames the server may have made without the local store following (a
/// crash, a failed listing); sync settles them before it looks at mailboxes.
#[async_trait]
pub trait PendingRenameStore: Send + Sync {
    async fn put_pending_rename(&self, rename: &PendingRename) -> Result<(), DomainError>;
    async fn pending_renames(
        &self,
        account_id: &AccountId,
    ) -> Result<Vec<PendingRename>, DomainError>;
    async fn clear_pending_rename(&self, mailbox_id: &MailboxId) -> Result<(), DomainError>;
}

/// A message whose body still needs downloading, drained by the background
/// backfill worker, with the membership to fetch it through.
#[derive(Debug, Clone)]
pub struct BackfillEntry {
    pub message_id: MessageId,
    pub mailbox_id: MailboxId,
    pub remote_id: RemoteId,
    /// Copies sharing it, with the size and sender, share one download
    /// (Gmail: a label folder and All Mail). A Message-ID alone proves nothing.
    pub rfc_message_id: Option<String>,
    pub size_bytes: u64,
    pub from_email: String,
}

/// Queue of message bodies still to be downloaded, drained newest-first.
///
/// Populated by the `MessageReceived` projection and drained by
/// `MessageBodyFetched` — so it is event-sourced: it rebuilds correctly on
/// replay and holds exactly "received but body not yet fetched".
#[async_trait]
pub trait BodyBackfillQueue: Send + Sync {
    /// Pending entries for an account, up to `limit`: INBOX first, then other
    /// folders, then All Mail, Important and Starred (copies of the rest), newest first
    /// within each. Trash and Spam are never queued: they load when opened.
    async fn list_pending_backfill(
        &self,
        account_id: &AccountId,
        limit: usize,
    ) -> Result<Vec<BackfillEntry>, DomainError>;

    /// Messages flagged as having attachments whose body is stored but whose
    /// attachments were never named (mail synced before names were kept),
    /// newest first, up to `limit`.
    async fn list_unnamed_attachments(
        &self,
        account_id: &AccountId,
        limit: usize,
    ) -> Result<Vec<BackfillEntry>, DomainError>;

    /// How many bodies are still queued for this account — the "N messages
    /// left to download" number, unbounded by any page size.
    async fn count_pending_backfill(&self, account_id: &AccountId) -> Result<u32, DomainError>;

    /// Bytes downloaded from this account's server since `since`, whatever
    /// asked for them (backfill, an opened message, a forward) — what the
    /// provider's daily download cap counts.
    async fn downloaded_since(
        &self,
        account_id: &AccountId,
        since: chrono::DateTime<chrono::Utc>,
    ) -> Result<u64, DomainError>;
}

/// Where fetched message bodies live. A body is a copy of server state, so it
/// is stored once here rather than in the event log; `MessageBodyFetched` only
/// records that it happened.
#[async_trait]
pub trait MessageBodyStore: Send + Sync {
    /// Store the body of an already-received message. Unknown ids are ignored:
    /// the message may have been deleted while its body was in flight.
    async fn put_body(
        &self,
        message_id: &MessageId,
        body_text: Option<String>,
        body_html: Option<String>,
        truncated: bool,
    ) -> Result<(), DomainError>;

    /// Gives every copy of the messages with these Message-IDs in the account
    /// the best body stored for any of them (a full one over a truncated one):
    /// each copy still pending, and each truncated one when a full body exists.
    /// Returns the copies that got one, with whether it is truncated; their
    /// `MessageBodyFetched` is the caller's to record.
    async fn share_bodies(
        &self,
        account_id: &AccountId,
        rfc_message_ids: &[String],
    ) -> Result<Vec<(MessageId, bool)>, DomainError>;
}

// ── Contact Repositories ─────────────────────────────────────────────────────

/// Write-side repository for Contact aggregate.
#[async_trait]
pub trait ContactWriteRepository: Send + Sync {
    /// Persist new events for the contact.
    async fn save(&self, contact: &Contact, events: Vec<DomainEvent>) -> Result<(), DomainError>;

    /// Load a contact by rehydrating from the event store.
    async fn load(&self, id: &ContactId) -> Result<Option<Contact>, DomainError>;
}

/// Lightweight read model for contact list views.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContactSummary {
    pub id: ContactId,
    pub display_name: String,
    /// Primary email address (or first available).
    pub primary_email: EmailAddress,
    pub emails: Vec<ContactEmail>,
    pub organization: Option<String>,
    pub source: ContactSource,
    /// Account this contact is scoped to. `None` = shared across all accounts.
    pub account_scope: Option<AccountId>,
}

/// Read-side repository for contacts.
#[async_trait]
pub trait ContactReadRepository: Send + Sync {
    async fn get_contact(&self, id: &ContactId) -> Result<Option<ContactSummary>, DomainError>;

    async fn list_contacts(
        &self,
        pagination: &Pagination,
    ) -> Result<PagedResult<ContactSummary>, DomainError>;

    /// Find contacts that have the given email address (any label).
    async fn find_by_email(&self, email: &EmailAddress)
    -> Result<Vec<ContactSummary>, DomainError>;

    /// Contacts not bound to a server: the manual ones and those harvested
    /// from mail.
    async fn list_unsynced_contacts(&self) -> Result<Vec<ContactSummary>, DomainError>;

    /// Find contacts scoped to a specific account that have the given email address.
    async fn find_by_email_in_account(
        &self,
        email: &EmailAddress,
        account_id: &AccountId,
    ) -> Result<Vec<ContactSummary>, DomainError>;

    /// Autocomplete by display name or email, best match first: one summary
    /// per matching address, carrying it as `primary_email` and sole `emails`
    /// entry. An address appears at most once per account scope.
    async fn search_contacts(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<Vec<ContactSummary>, DomainError>;

    /// Find pairs of contacts that share at least one email address.
    /// Used to surface merge candidates to the user.
    async fn find_duplicate_candidates(
        &self,
        account_id: Option<&AccountId>,
    ) -> Result<Vec<(ContactSummary, ContactSummary)>, DomainError>;
}

// ── Conversation Read Repository ─────────────────────────────────────────────

/// Read model for conversation (thread) list views.
///
/// Projected from `MessageReceived` and flag-change events.
/// Never expose write methods — projection writes are internal to the infra layer.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversationSummary {
    pub thread_id: ThreadId,
    pub account_id: AccountId,
    /// Subject with Re:/Fwd: stripped.
    pub subject: String,
    pub message_count: u32,
    pub unread_count: u32,
    pub last_message_at: chrono::DateTime<chrono::Utc>,
    /// Display name (or address) of the most recent sender.
    pub latest_sender: String,
    /// A representative domain message_id (UUID) usable to call get_thread.
    #[serde(default)]
    pub sample_message_id: MessageId,
    /// Every mailbox its messages are in.
    #[serde(default)]
    pub mailbox_ids: Vec<MailboxId>,
    /// Every flag any of its messages has.
    #[serde(default)]
    pub flags: Vec<Flag>,
    #[serde(default)]
    pub has_attachments: bool,
    /// First words of the latest message, as in [`MessageSummary::preview`].
    #[serde(default)]
    pub preview: String,
}

/// Read-side repository for conversation (thread) summaries.
#[async_trait]
pub trait ConversationReadRepository: Send + Sync {
    /// Get a single conversation by thread ID.
    async fn get_conversation(
        &self,
        thread_id: &ThreadId,
        account_id: &AccountId,
    ) -> Result<Option<ConversationSummary>, DomainError>;

    /// List conversations for an account, newest first.
    ///
    /// When `mailbox_id` is set, conversations (and their stats: message count,
    /// unread count, latest sender/date) are scoped to that mailbox only —
    /// matching how Thunderbird threads messages within the selected folder,
    /// rather than merging a thread's messages across every mailbox.
    async fn list_conversations(
        &self,
        account_id: &AccountId,
        mailbox_id: Option<&MailboxId>,
        pagination: &Pagination,
    ) -> Result<PagedResult<ConversationSummary>, DomainError>;

    /// The conversation each message counts toward, across every mailbox.
    /// Mail that sits only in Trash or Spam counts toward none and is left
    /// out, even when the rest of its thread is elsewhere.
    async fn conversations_of(
        &self,
        message_ids: &[MessageId],
    ) -> Result<HashMap<MessageId, ConversationSummary>, DomainError>;

    /// Wipe and rebuild the conversation + thread index by replaying all stored events.
    /// Returns the number of events replayed.
    async fn rebuild_index(&self) -> Result<u64, DomainError>;
}
