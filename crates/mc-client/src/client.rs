use std::path::Path;

use hyper_util::rt::TokioIo;
use tokio_stream::Stream;
use tonic::transport::{Channel, Endpoint, Uri};
use tower::service_fn;

use crate::{
    convert::*,
    error::{ClientError, Result},
    proto::mail_cat::v1::{
        self as pb, account_service_client::AccountServiceClient,
        contact_service_client::ContactServiceClient, mailbox_service_client::MailboxServiceClient,
        message_service_client::MessageServiceClient, search_service_client::SearchServiceClient,
    },
    types::*,
};

/// Compose calls carry attachments; tonic's 4 MB default would reject them.
/// Must match the server's limit.
const MAX_MESSAGE_BYTES: usize = 64 * 1024 * 1024;

#[cfg(unix)]
async fn open(path: &Path) -> std::io::Result<tokio::net::UnixStream> {
    open_as(path, mc_shared::ipc::current_uid()).await
}

/// Anyone able to write the socket's directory can bind there first; talking to
/// that impostor would hand it passwords and OAuth codes.
#[cfg(unix)]
async fn open_as(path: &Path, uid: u32) -> std::io::Result<tokio::net::UnixStream> {
    let stream = tokio::net::UnixStream::connect(path).await?;
    if stream.peer_cred()?.uid() != uid {
        return Err(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "socket is served by another user",
        ));
    }
    Ok(stream)
}

#[cfg(windows)]
async fn open(path: &Path) -> std::io::Result<tokio::net::windows::named_pipe::NamedPipeClient> {
    use tokio::net::windows::named_pipe::ClientOptions;
    // windows-sys ERROR_PIPE_BUSY: all instances are momentarily taken by other clients.
    const ERROR_PIPE_BUSY: i32 = 231;
    loop {
        match ClientOptions::new()
            .security_qos_flags(mc_shared::ipc::windows::SECURITY_IDENTIFICATION)
            .open(path)
        {
            Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY) => {
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
            Ok(pipe) => {
                // Pipe names are predictable: another user may have created it first.
                if !mc_shared::ipc::windows::pipe_server_is_current_user(&pipe)? {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        "pipe is served by another user",
                    ));
                }
                return Ok(pipe);
            }
            Err(e) => return Err(e),
        }
    }
}

/// The main entry point for frontends. Wraps tonic clients and exposes clean async methods.
#[derive(Clone)]
pub struct MailCatClient {
    channel: Channel,
}

impl MailCatClient {
    pub(crate) fn channel(&self) -> Channel {
        self.channel.clone()
    }

    /// Connect to a running mc-server instance over its local socket
    /// (Unix socket, or named pipe on Windows).
    pub async fn connect(socket_path: impl AsRef<Path>) -> Result<Self> {
        let path = socket_path.as_ref().to_owned();
        // The URI is required by the API but never used: the connector ignores it.
        let channel = Endpoint::from_static("http://[::]:50051")
            .connect_with_connector(service_fn(move |_: Uri| {
                let path = path.clone();
                async move { open(&path).await.map(TokioIo::new) }
            }))
            .await
            .map_err(|e| ClientError::Connection {
                endpoint: socket_path.as_ref().display().to_string(),
                reason: e.to_string(),
            })?;

        Ok(Self { channel })
    }

    // ── Accounts ──────────────────────────────────────────────────────────────

    pub async fn list_accounts(&self) -> Result<Vec<Account>> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        let resp = client
            .list_accounts(pb::ListAccountsRequest {
                pagination: Some(pb::Pagination {
                    page: 1,
                    page_size: 100,
                }),
            })
            .await?
            .into_inner();

        Ok(resp.accounts.into_iter().map(account_from_proto).collect())
    }

    /// Switch how the account's mailboxes are presented; stored data is untouched.
    pub async fn set_account_mailbox_model(
        &self,
        account_id: &str,
        model: MailboxModel,
    ) -> Result<()> {
        let model = match model {
            MailboxModel::Folders => pb::MailboxModel::Folders,
            MailboxModel::Labels => pb::MailboxModel::Labels,
        };
        AccountServiceClient::new(self.channel.clone())
            .set_account_mailbox_model(pb::SetAccountMailboxModelRequest {
                account_id: account_id.to_owned(),
                model: model as i32,
            })
            .await?;
        Ok(())
    }

    /// Add an IMAP/SMTP account with plain credentials. OAuth accounts go through
    /// [`start_oauth_login`](Self::start_oauth_login) instead — the AddAccount RPC
    /// carries no OAuth provider.
    pub async fn add_imap_account(&self, params: ImapAccountParams) -> Result<Account> {
        let incoming = pb::incoming_server::Kind::Imap(pb::ImapServer {
            host: params.imap_host,
            port: u32::from(params.imap_port),
            use_tls: params.use_tls,
        });
        let smtp = params
            .smtp_host
            .zip(params.smtp_port)
            .map(|(host, port)| pb::SmtpServer {
                host,
                port: u32::from(port),
            });
        self.add_password_account(
            pb::ProviderType::Imap,
            (params.name, params.email),
            incoming,
            smtp,
            (params.username, params.password),
        )
        .await
    }

    /// Add a JMAP account with plain credentials; `jmap_url` is the session
    /// URL or just the server's domain.
    pub async fn add_jmap_account(&self, params: JmapAccountParams) -> Result<Account> {
        let incoming = pb::incoming_server::Kind::Jmap(pb::JmapServer {
            session_url: params.jmap_url,
        });
        self.add_password_account(
            pb::ProviderType::Jmap,
            (params.name, params.email),
            incoming,
            None,
            (params.username, params.password),
        )
        .await
    }

    async fn add_password_account(
        &self,
        provider_type: pb::ProviderType,
        (name, email): (String, String),
        incoming: pb::incoming_server::Kind,
        smtp: Option<pb::SmtpServer>,
        (username, password): (String, String),
    ) -> Result<Account> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        let resp = client
            .add_account(pb::AddAccountRequest {
                name,
                email,
                provider_type: provider_type as i32,
                connection_config: Some(pb::ConnectionConfig {
                    dav: None,
                    incoming: Some(pb::IncomingServer {
                        kind: Some(incoming),
                    }),
                    smtp,
                    auth: Some(pb::AuthConfig {
                        auth_type: Some(pb::auth_config::AuthType::Plain(pb::PlainAuth {
                            username,
                            password,
                        })),
                    }),
                }),
            })
            .await?
            .into_inner();

        let detail = resp
            .account
            .ok_or_else(|| ClientError::InvalidResponse("AddAccount returned no account".into()))?;

        Ok(account_detail_from_proto(detail))
    }

    /// Remove an account and everything projected from it.
    pub async fn remove_account(&self, account_id: &str) -> Result<()> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        client
            .remove_account(pb::RemoveAccountRequest {
                account_id: account_id.to_owned(),
            })
            .await?;
        Ok(())
    }

    /// Stop the account's tasks and start them again, keeping its data.
    pub async fn restart_account(&self, account_id: &str) -> Result<()> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        client
            .restart_account(pb::RestartAccountRequest {
                account_id: account_id.to_owned(),
            })
            .await?;
        Ok(())
    }

    /// Replace a password account's IMAP/SMTP password; SMTP takes it once the account restarts.
    pub async fn set_account_password(&self, account_id: &str, password: &str) -> Result<()> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        client
            .set_account_password(pb::SetAccountPasswordRequest {
                account_id: account_id.to_owned(),
                password: password.to_owned(),
            })
            .await?;
        Ok(())
    }

    /// How much of an account is downloaded locally.
    pub async fn account_stats(&self, account_id: &str) -> Result<AccountStats> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        let resp = client
            .get_account_stats(pb::GetAccountStatsRequest {
                account_id: account_id.to_owned(),
            })
            .await?
            .into_inner();

        Ok(AccountStats {
            total_messages: resp.total_messages,
            synced_messages: resp.synced_messages,
            pending_bodies: resp.pending_bodies,
        })
    }

    /// Rename an account (updates only its display name; connection config untouched).
    pub async fn rename_account(&self, account_id: &str, name: &str) -> Result<()> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        client
            .update_account(pb::UpdateAccountRequest {
                account_id: account_id.to_string(),
                name: Some(name.to_string()),
                connection_config: None,
            })
            .await?;
        Ok(())
    }

    // ── Mailboxes ─────────────────────────────────────────────────────────────

    pub async fn list_mailboxes(&self, account_id: &str) -> Result<Vec<Mailbox>> {
        let mut client = MailboxServiceClient::new(self.channel.clone());
        let resp = client
            .list_mailboxes(pb::ListMailboxesRequest {
                account_id: account_id.to_owned(),
            })
            .await?
            .into_inner();

        Ok(resp.mailboxes.into_iter().map(mailbox_from_proto).collect())
    }

    /// Create the label `path` (nested with `/`), or return it when it exists.
    pub async fn create_mailbox(&self, account_id: &str, path: &str) -> Result<Mailbox> {
        let resp = MailboxServiceClient::new(self.channel.clone())
            .create_mailbox(pb::CreateMailboxRequest {
                account_id: account_id.to_owned(),
                path: path.to_owned(),
            })
            .await?
            .into_inner();
        resp.mailbox
            .map(mailbox_from_proto)
            .ok_or_else(|| crate::ClientError::InvalidResponse("no mailbox".into()))
    }

    /// Subscribe or unsubscribe a mailbox. `Some` is a warning: the server could
    /// not be told, so the choice holds here only.
    pub async fn set_mailbox_subscribed(
        &self,
        mailbox_id: &str,
        subscribed: bool,
    ) -> Result<Option<String>> {
        let resp = MailboxServiceClient::new(self.channel.clone())
            .set_mailbox_subscribed(pb::SetMailboxSubscribedRequest {
                mailbox_id: mailbox_id.to_owned(),
                subscribed,
            })
            .await?
            .into_inner();
        Ok((!resp.warning.is_empty()).then_some(resp.warning))
    }

    /// Delete a user mailbox on the server, first moving its messages to
    /// `move_to`. Returns how many were moved.
    pub async fn delete_mailbox(&self, mailbox_id: &str, move_to: Option<&str>) -> Result<u32> {
        let resp = MailboxServiceClient::new(self.channel.clone())
            .delete_mailbox(pb::DeleteMailboxRequest {
                mailbox_id: mailbox_id.to_owned(),
                move_to_mailbox_id: move_to.unwrap_or_default().to_owned(),
            })
            .await?
            .into_inner();
        Ok(resp.moved)
    }

    /// Rename a user mailbox on the server to the label path `new_name`.
    /// Returns how many mailboxes changed (its children follow).
    pub async fn rename_mailbox(&self, mailbox_id: &str, new_name: &str) -> Result<u32> {
        let resp = MailboxServiceClient::new(self.channel.clone())
            .rename_mailbox(pb::RenameMailboxRequest {
                mailbox_id: mailbox_id.to_owned(),
                new_path: new_name.to_owned(),
            })
            .await?
            .into_inner();
        Ok(resp.renamed)
    }

    // ── Messages ──────────────────────────────────────────────────────────────

    pub async fn list_messages(
        &self,
        account_id: &str,
        mailbox_id: &str,
    ) -> Result<Vec<MessageSummary>> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let _ = account_id; // mailbox_id is globally unique, account_id reserved for future filtering
        let resp = client
            .list_messages(pb::ListMessagesRequest {
                mailbox_id: mailbox_id.to_owned(),
                pagination: Some(pb::Pagination {
                    page: 1,
                    page_size: 200,
                }),
            })
            .await?
            .into_inner();

        Ok(resp
            .messages
            .into_iter()
            .map(message_summary_from_proto)
            .collect())
    }

    /// Every message in a mailbox, fetched a page at a time.
    pub async fn list_all_messages(&self, mailbox_id: &str) -> Result<Vec<MessageSummary>> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let mut all = Vec::new();
        for page in 1.. {
            let resp = client
                .list_messages(pb::ListMessagesRequest {
                    mailbox_id: mailbox_id.to_owned(),
                    pagination: Some(pb::Pagination {
                        page,
                        page_size: 1000,
                    }),
                })
                .await?
                .into_inner();
            all.extend(resp.messages.into_iter().map(message_summary_from_proto));
            if !resp.page_info.is_some_and(|p| p.has_next_page) {
                break;
            }
        }
        Ok(all)
    }

    /// List conversation summaries for an account (newest first).
    pub async fn list_conversations(
        &self,
        account_id: &str,
        mailbox_id: Option<&str>,
        page: u32,
        page_size: u32,
    ) -> Result<Vec<crate::types::ConversationSummary>> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .list_conversations(pb::ListConversationsRequest {
                account_id: account_id.to_owned(),
                pagination: Some(pb::Pagination { page, page_size }),
                mailbox_id: mailbox_id.map(|s| s.to_owned()),
            })
            .await?
            .into_inner();

        Ok(resp
            .conversations
            .into_iter()
            .map(crate::convert::conversation_summary_from_proto)
            .collect())
    }

    /// Get all messages in a thread by any message id within it.
    pub async fn get_thread(&self, message_id: &str) -> Result<Vec<crate::types::ThreadMessage>> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .get_thread(pb::GetThreadRequest {
                message_id: message_id.to_owned(),
            })
            .await?
            .into_inner();

        Ok(resp
            .messages
            .into_iter()
            .map(crate::convert::thread_message_from_proto)
            .collect())
    }

    /// Wipe and rebuild the conversation/thread index by replaying all stored events.
    /// Returns the number of events replayed.
    pub async fn rebuild_conversation_index(&self) -> Result<u64> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .rebuild_conversation_index(pb::RebuildConversationIndexRequest {})
            .await?
            .into_inner();
        Ok(resp.events_replayed)
    }

    /// A message as seen from `mailbox_id`, one of the mailboxes it is in.
    pub async fn get_message(&self, message_id: &str, mailbox_id: &str) -> Result<MessageBody> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .get_message(pb::GetMessageRequest {
                message_id: message_id.to_owned(),
                mailbox_id: mailbox_id.to_owned(),
            })
            .await?
            .into_inner();

        let detail = resp.message.ok_or_else(|| {
            ClientError::InvalidResponse("missing message in GetMessageResponse".into())
        })?;

        Ok(message_body_from_proto(detail))
    }

    // ── Mutations ────────────────────────────────────────────────────────────

    /// Set flags on a message (add and/or remove).
    pub async fn set_flags(
        &self,
        message_id: &str,
        flags_to_add: &[MessageFlag],
        flags_to_remove: &[MessageFlag],
    ) -> Result<MessageSummary> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .set_flags(pb::SetFlagsRequest {
                message_id: message_id.to_owned(),
                flags_to_add: flags_to_add.iter().map(message_flag_to_proto).collect(),
                flags_to_remove: flags_to_remove.iter().map(message_flag_to_proto).collect(),
            })
            .await?
            .into_inner();

        let summary = resp.message.ok_or_else(|| {
            ClientError::InvalidResponse("missing message in SetFlagsResponse".into())
        })?;

        Ok(message_summary_from_proto(summary))
    }

    /// Mark every unread message in a mailbox as read (single provider round-trip).
    pub async fn mark_mailbox_read(&self, mailbox_id: &str) -> Result<u32> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .mark_mailbox_read(pb::MarkMailboxReadRequest {
                mailbox_id: mailbox_id.to_owned(),
            })
            .await?
            .into_inner();

        Ok(resp.marked_count)
    }

    /// Move a message out of `from_mailbox_id` into another mailbox.
    pub async fn move_message(
        &self,
        message_id: &str,
        from_mailbox_id: &str,
        to_mailbox_id: &str,
    ) -> Result<MessageSummary> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .move_message(pb::MoveMessageRequest {
                message_id: message_id.to_owned(),
                from_mailbox_id: from_mailbox_id.to_owned(),
                to_mailbox_id: to_mailbox_id.to_owned(),
            })
            .await?
            .into_inner();

        let summary = resp.message.ok_or_else(|| {
            ClientError::InvalidResponse("missing message in MoveMessageResponse".into())
        })?;

        Ok(message_summary_from_proto(summary))
    }

    /// Add and remove mailboxes (labels) on messages without moving them.
    pub async fn change_labels(
        &self,
        message_ids: Vec<String>,
        add_mailbox_ids: Vec<String>,
        remove_mailbox_ids: Vec<String>,
    ) -> Result<(u32, u32)> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .change_labels(pb::ChangeLabelsRequest {
                message_ids,
                add_mailbox_ids,
                remove_mailbox_ids,
            })
            .await?
            .into_inner();
        Ok((resp.succeeded, resp.failed))
    }

    /// Take messages out of the Inbox (see the `ArchiveMessages` RPC).
    pub async fn archive_messages(&self, message_ids: Vec<String>) -> Result<(u32, u32)> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .archive_messages(pb::ArchiveMessagesRequest { message_ids })
            .await?
            .into_inner();
        Ok((resp.succeeded, resp.failed))
    }

    /// Add and remove tags (keywords) on a message.
    pub async fn modify_tags(
        &self,
        message_id: &str,
        add: Vec<String>,
        remove: Vec<String>,
    ) -> Result<MessageSummary> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .modify_tags(pb::ModifyTagsRequest {
                message_id: message_id.to_owned(),
                add,
                remove,
            })
            .await?
            .into_inner();
        let summary = resp.message.ok_or_else(|| {
            ClientError::InvalidResponse("missing message in SetFlagsResponse".into())
        })?;
        Ok(message_summary_from_proto(summary))
    }

    /// Delete a message from `mailbox_id`. If `permanently` is true, expunge immediately.
    pub async fn delete_message(
        &self,
        message_id: &str,
        mailbox_id: &str,
        permanently: bool,
    ) -> Result<()> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        client
            .delete_message(pb::DeleteMessageRequest {
                message_id: message_id.to_owned(),
                mailbox_id: mailbox_id.to_owned(),
                permanently,
            })
            .await?;

        Ok(())
    }

    /// Delete many messages, each `(message id, mailbox id)` from the mailbox
    /// it is named with, in one round-trip. Returns `(succeeded, failed)` —
    /// partial success is expected when the search index is behind the mailbox.
    pub async fn delete_messages(
        &self,
        messages: Vec<(String, String)>,
        permanently: bool,
    ) -> Result<(u32, u32)> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .delete_messages(pb::DeleteMessagesRequest {
                messages: message_refs(messages),
                permanently,
            })
            .await?
            .into_inner();

        Ok((resp.succeeded, resp.failed))
    }

    /// Move many messages, each `(message id, mailbox id)` out of the mailbox
    /// it is named with, to one mailbox in a single round-trip.
    pub async fn move_messages(
        &self,
        messages: Vec<(String, String)>,
        to_mailbox_id: &str,
    ) -> Result<(u32, u32)> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let resp = client
            .move_messages(pb::MoveMessagesRequest {
                messages: message_refs(messages),
                to_mailbox_id: to_mailbox_id.to_owned(),
            })
            .await?
            .into_inner();

        Ok((resp.succeeded, resp.failed))
    }

    fn compose_client(&self) -> MessageServiceClient<Channel> {
        MessageServiceClient::new(self.channel.clone())
            .max_decoding_message_size(MAX_MESSAGE_BYTES)
            .max_encoding_message_size(MAX_MESSAGE_BYTES)
    }

    /// Download an attachment; returns its file name and content.
    pub async fn download_attachment(
        &self,
        message_id: &str,
        attachment_id: &str,
    ) -> Result<(String, Vec<u8>)> {
        let resp = self
            .compose_client()
            .download_attachment(pb::DownloadAttachmentRequest {
                message_id: message_id.to_owned(),
                attachment_id: attachment_id.to_owned(),
            })
            .await?
            .into_inner();
        Ok((resp.filename, resp.data))
    }

    /// Starting state of the compose window. `mode` is one of
    /// "new" | "reply" | "replyAll" | "forward" | "draft".
    pub async fn prepare_compose(
        &self,
        mode: &str,
        message_id: Option<String>,
        account_id: Option<String>,
    ) -> Result<ComposeView> {
        let view = self
            .compose_client()
            .prepare_compose(pb::PrepareComposeRequest {
                mode: mode.to_owned(),
                message_id,
                account_id,
            })
            .await?
            .into_inner();
        Ok(compose_view_from_proto(view))
    }

    /// Send a composed message; returns the local id of the sent message.
    pub async fn send_compose(&self, input: ComposeInput) -> Result<String> {
        let resp = self
            .compose_client()
            .send_compose(compose_input_to_proto(input))
            .await?
            .into_inner();
        Ok(resp.message_id)
    }

    /// Save a draft (replacing `input.draft_id`); returns the new draft id.
    pub async fn save_draft(&self, input: ComposeInput) -> Result<String> {
        let resp = self
            .compose_client()
            .save_draft(compose_input_to_proto(input))
            .await?
            .into_inner();
        Ok(resp.draft_id)
    }

    pub async fn discard_draft(&self, draft_id: &str) -> Result<()> {
        self.compose_client()
            .discard_draft(pb::DiscardDraftRequest {
                draft_id: draft_id.to_owned(),
            })
            .await?;
        Ok(())
    }

    // ── Contacts ─────────────────────────────────────────────────────────────

    /// Prefix-match contact search for autocomplete in the compose window.
    pub async fn search_contacts(
        &self,
        query: &str,
        limit: u32,
        requesting_account_id: Option<String>,
    ) -> Result<Vec<ContactHit>> {
        let mut client = ContactServiceClient::new(self.channel.clone());
        let resp = client
            .search_contacts(pb::SearchContactsRequest {
                query: query.to_owned(),
                limit,
                requesting_account_id,
            })
            .await?
            .into_inner();

        Ok(resp.hits.into_iter().map(contact_hit_from_proto).collect())
    }

    /// Backfill the address book by scanning all stored messages and calling
    /// EnsureContact for every from/to/cc address.  Idempotent.
    /// Returns `(new_contacts, already_existed)`.
    pub async fn backfill_contacts_from_messages(
        &self,
        account_id: Option<String>,
    ) -> Result<(u32, u32)> {
        let mut client = ContactServiceClient::new(self.channel.clone());
        let resp = client
            .backfill_contacts_from_messages(pb::BackfillContactsRequest { account_id })
            .await?
            .into_inner();
        Ok((resp.new_contacts, resp.already_existed))
    }

    /// Rebuild the server-side contact search index from stored contact data.
    /// Returns the number of contacts that were indexed.
    pub async fn rebuild_contact_index(&self, account_id: Option<String>) -> Result<u32> {
        let mut client = ContactServiceClient::new(self.channel.clone());
        let resp = client
            .rebuild_contact_index(pb::RebuildContactIndexRequest { account_id })
            .await?
            .into_inner();
        Ok(resp.indexed_count)
    }

    // ── Search ──────────────────────────────────────────────────────────────

    /// Full-text search across messages.
    pub async fn search(
        &self,
        query: &str,
        account_id: Option<&str>,
        mailbox_id: Option<&str>,
    ) -> Result<Vec<SearchHit>> {
        let mut client = SearchServiceClient::new(self.channel.clone());
        let resp = client
            .search(pb::SearchRequest {
                query: query.to_owned(),
                account_id: account_id.map(|s| s.to_owned()),
                mailbox_id: mailbox_id.map(|s| s.to_owned()),
                pagination: Some(pb::Pagination {
                    page: 1,
                    page_size: 50,
                }),
            })
            .await?
            .into_inner();

        Ok(resp.hits.into_iter().map(search_hit_from_proto).collect())
    }

    /// Search-as-you-type suggestions.
    pub async fn suggest(
        &self,
        prefix: &str,
        scope: Option<&str>,
        max_per_field: u32,
    ) -> Result<Vec<Suggestion>> {
        let mut client = SearchServiceClient::new(self.channel.clone());

        let proto_scope = scope.and_then(|s| match s {
            "from" => Some(pb::SuggestScope::From as i32),
            "to" => Some(pb::SuggestScope::To as i32),
            "subject" => Some(pb::SuggestScope::Subject as i32),
            "body" => Some(pb::SuggestScope::Body as i32),
            _ => None,
        });

        let resp = client
            .suggest(pb::SuggestRequest {
                prefix: prefix.to_owned(),
                scope: proto_scope,
                max_per_field: if max_per_field == 0 { 5 } else { max_per_field },
            })
            .await?
            .into_inner();

        Ok(resp
            .suggestions
            .into_iter()
            .map(suggestion_from_proto)
            .collect())
    }

    // ── Watch ─────────────────────────────────────────────────────────────────

    /// Subscribe to real-time mailbox events. Returns a stream of notifications.
    pub async fn watch_mailbox(
        &self,
        mailbox_id: &str,
    ) -> Result<impl Stream<Item = Result<crate::types::MailboxNotification>>> {
        let mut client = MessageServiceClient::new(self.channel.clone());
        let stream = client
            .watch_mailbox(pb::WatchMailboxRequest {
                mailbox_id: mailbox_id.to_owned(),
            })
            .await?
            .into_inner();

        Ok(tokio_stream::StreamExt::map(stream, |item| {
            item.map(crate::convert::mailbox_notification_from_proto)
                .map_err(ClientError::Grpc)
        }))
    }

    // ── Sync ──────────────────────────────────────────────────────────────────

    pub async fn sync_account(
        &self,
        account_id: &str,
        full_sync: bool,
        mailbox_path: Option<&str>,
    ) -> Result<impl Stream<Item = Result<SyncProgress>>> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        let stream = client
            .sync_account(pb::SyncAccountRequest {
                account_id: account_id.to_owned(),
                full_sync,
                mailbox_path: mailbox_path.map(str::to_owned),
            })
            .await?
            .into_inner();

        Ok(tokio_stream::StreamExt::map(stream, |item| {
            item.map(sync_progress_from_proto)
                .map_err(ClientError::Grpc)
        }))
    }

    /// Observe sync progress without starting a sync. `account_id` of `None`
    /// watches every account. Most syncs are server-initiated (boot, the
    /// 5-minute tick, the body backfill worker), so a client that just opened
    /// watches rather than triggering one.
    pub async fn watch_sync_progress(
        &self,
        account_id: Option<&str>,
    ) -> Result<impl Stream<Item = Result<SyncProgress>>> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        let stream = client
            .watch_sync_progress(pb::WatchSyncProgressRequest {
                account_id: account_id.unwrap_or_default().to_owned(),
            })
            .await?
            .into_inner();

        Ok(tokio_stream::StreamExt::map(stream, |item| {
            item.map(sync_progress_from_proto)
                .map_err(ClientError::Grpc)
        }))
    }

    /// Every account's live auth state: one status each on connect, then one
    /// per change.
    pub async fn watch_auth_status(&self) -> Result<impl Stream<Item = Result<AuthStatus>>> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        let stream = client
            .watch_auth_status(pb::WatchAuthStatusRequest {})
            .await?
            .into_inner();

        Ok(tokio_stream::StreamExt::map(stream, |item| {
            item.map(auth_status_from_proto).map_err(ClientError::Grpc)
        }))
    }

    /// Start an OAuth2 login (Google/Microsoft) for a new account. Streams an
    /// `AwaitingBrowser` event with the URL to open, then exactly one of
    /// `Succeeded`/`Failed` once the browser redirect completes.
    pub async fn start_oauth_login(
        &self,
        name: &str,
        email: &str,
        provider: crate::types::OAuthProvider,
    ) -> Result<impl Stream<Item = Result<crate::types::OAuthLoginEvent>>> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        let stream = client
            .start_o_auth_login(pb::StartOAuthLoginRequest {
                name: name.to_owned(),
                email: email.to_owned(),
                provider: crate::convert::oauth_provider_to_proto(provider),
            })
            .await?
            .into_inner();

        Ok(tokio_stream::StreamExt::map(stream, |item| {
            item.map(crate::convert::oauth_login_event_from_proto)
                .map_err(ClientError::Grpc)
        }))
    }

    /// Re-run the OAuth2 login for an existing account whose refresh token died.
    /// Same event stream as [`start_oauth_login`](Self::start_oauth_login); the
    /// server resolves name/email/provider from the account id.
    pub async fn reauth_account(
        &self,
        account_id: &str,
    ) -> Result<impl Stream<Item = Result<crate::types::OAuthLoginEvent>>> {
        let mut client = AccountServiceClient::new(self.channel.clone());
        let stream = client
            .reauth_account(pb::ReauthAccountRequest {
                account_id: account_id.to_owned(),
            })
            .await?
            .into_inner();

        Ok(tokio_stream::StreamExt::map(stream, |item| {
            item.map(crate::convert::oauth_login_event_from_proto)
                .map_err(ClientError::Grpc)
        }))
    }
}

fn message_refs(messages: Vec<(String, String)>) -> Vec<pb::MessageRef> {
    messages
        .into_iter()
        .map(|(message_id, mailbox_id)| pb::MessageRef {
            message_id,
            mailbox_id,
        })
        .collect()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[tokio::test]
    async fn refuses_a_socket_served_by_another_user() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.sock");
        let _listener = tokio::net::UnixListener::bind(&path).unwrap();
        let me = mc_shared::ipc::current_uid();

        assert!(open_as(&path, me).await.is_ok());
        let err = open_as(&path, me + 1).await.unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::PermissionDenied);
    }
}
