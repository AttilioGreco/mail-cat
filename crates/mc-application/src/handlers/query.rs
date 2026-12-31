//! Query handler — dispatches read-side queries to projected read models.

#[allow(unused_imports)]
use async_trait::async_trait;
use std::borrow::Cow;
use std::collections::HashMap;
use std::collections::hash_map::Entry;
use std::sync::Arc;

use mc_domain::{
    AccountId, AccountReadRepository, ContactReadRepository, ContactSearchHit, ContactSource,
    ConversationReadRepository, IndexHit, MailboxReadRepository, Message, MessageId,
    MessageReadRepository, MessageSummary, SearchDirectory, SearchHit, SearchIndex, SearchResults,
};

use crate::compose::html_to_text;
use crate::error::ApplicationError;
use crate::queries::{Query, QueryResult};

/// Handles all read-side queries by delegating to the appropriate read
/// repositories and the search index.
pub struct QueryHandler<AR, MBR, MR, SI, CTR, CR>
where
    AR: AccountReadRepository,
    MBR: MailboxReadRepository,
    MR: MessageReadRepository,
    SI: SearchIndex,
    CTR: ContactReadRepository,
    CR: ConversationReadRepository,
{
    account_repo: Arc<AR>,
    mailbox_repo: Arc<MBR>,
    message_repo: Arc<MR>,
    search_index: Arc<SI>,
    contact_repo: Arc<CTR>,
    conversation_repo: Arc<CR>,
}

impl<AR, MBR, MR, SI, CTR, CR> QueryHandler<AR, MBR, MR, SI, CTR, CR>
where
    AR: AccountReadRepository,
    MBR: MailboxReadRepository,
    MR: MessageReadRepository,
    SI: SearchIndex,
    CTR: ContactReadRepository,
    CR: ConversationReadRepository,
{
    pub fn new(
        account_repo: Arc<AR>,
        mailbox_repo: Arc<MBR>,
        message_repo: Arc<MR>,
        search_index: Arc<SI>,
        contact_repo: Arc<CTR>,
        conversation_repo: Arc<CR>,
    ) -> Self {
        Self {
            account_repo,
            mailbox_repo,
            message_repo,
            search_index,
            contact_repo,
            conversation_repo,
        }
    }

    /// Dispatch a query to the appropriate handler.
    pub async fn dispatch(&self, query: Query) -> Result<QueryResult, ApplicationError>
    where
        CR: ConversationReadRepository,
    {
        match query {
            Query::GetAccount { account_id } => {
                let account = self.account_repo.get_account(&account_id).await?;
                Ok(QueryResult::Account(account))
            }
            Query::ListAccounts => {
                let accounts = self.account_repo.list_accounts().await?;
                Ok(QueryResult::Accounts(accounts))
            }
            Query::GetAccountStats { account_id } => {
                let stats = self.account_repo.account_stats(&account_id).await?;
                Ok(QueryResult::AccountStats(stats))
            }
            Query::GetMailbox { mailbox_id } => {
                let mailbox = self.mailbox_repo.get_mailbox(&mailbox_id).await?;
                Ok(QueryResult::Mailbox(mailbox))
            }
            Query::ListMailboxes { account_id } => {
                let mailboxes = self.mailbox_repo.list_mailboxes(&account_id).await?;
                Ok(QueryResult::Mailboxes(mailboxes))
            }
            Query::GetMessage { message_id } => {
                let message = self.message_repo.get_message(&message_id).await?;
                Ok(QueryResult::Message(Box::new(message)))
            }
            Query::ListMessages {
                mailbox_id,
                pagination,
            } => {
                let mut messages = self
                    .message_repo
                    .list_messages(&mailbox_id, &pagination)
                    .await?;
                let previews = self.previews(messages.items.iter().map(|m| m.id)).await?;
                for message in &mut messages.items {
                    message.preview = previews.get(&message.id).cloned().unwrap_or_default();
                }
                Ok(QueryResult::Messages(messages))
            }
            Query::GetThread { message_id } => {
                let thread = self.message_repo.get_thread(&message_id).await?;
                Ok(QueryResult::Thread(Box::new(thread)))
            }
            Query::SearchMessages {
                query,
                account_id,
                mailbox_id,
                pagination,
            } => {
                let directory = self.search_directory().await?;
                let found = self
                    .search_index
                    .search(
                        &query,
                        account_id.as_ref(),
                        mailbox_id.as_ref(),
                        &directory,
                        &pagination,
                    )
                    .await?;
                let ids: Vec<_> = found.hits.iter().map(|hit| hit.message_id).collect();
                let conversations = self.conversation_repo.conversations_of(&ids).await?;
                let mut hits = Vec::with_capacity(found.hits.len());
                for IndexHit { message_id, score } in found.hits {
                    // The index lags the read model; a message deleted since is skipped.
                    let Some(message) = self.message_repo.get_message(&message_id).await? else {
                        continue;
                    };
                    let snippet = self.search_index.snippet(&query, &message);
                    hits.push(SearchHit {
                        conversation: conversations.get(&message_id).cloned(),
                        ..search_hit(message, score, snippet)
                    });
                }
                Ok(QueryResult::SearchResults(SearchResults {
                    hits,
                    total_count: found.total_count,
                }))
            }
            Query::SuggestMessages {
                prefix,
                scope,
                max_per_field,
            } => {
                let suggestions = self
                    .message_repo
                    .suggest(&prefix, scope, max_per_field)
                    .await?;
                Ok(QueryResult::Suggestions(suggestions))
            }
            Query::SearchContacts {
                query,
                limit,
                requesting_account_id,
            } => Ok(QueryResult::ContactHits(
                self.search_contacts(&query, limit, requesting_account_id.as_ref())
                    .await?,
            )),
            Query::FindContactDuplicates { account_id } => {
                let pairs = self
                    .contact_repo
                    .find_duplicate_candidates(account_id.as_ref())
                    .await?
                    .into_iter()
                    .map(|(a, b)| {
                        (
                            ContactSearchHit::from_summary(a, None),
                            ContactSearchHit::from_summary(b, None),
                        )
                    })
                    .collect();
                Ok(QueryResult::ContactDuplicates(pairs))
            }
            Query::ListConversations {
                account_id,
                mailbox_id,
                pagination,
            } => {
                let mut convs = self
                    .conversation_repo
                    .list_conversations(&account_id, mailbox_id.as_ref(), &pagination)
                    .await?;
                let samples = convs.items.iter().map(|c| c.sample_message_id);
                let previews = self.previews(samples).await?;
                for conv in &mut convs.items {
                    conv.preview = previews
                        .get(&conv.sample_message_id)
                        .cloned()
                        .unwrap_or_default();
                }
                Ok(QueryResult::Conversations(convs))
            }
            Query::GetConversation {
                thread_id,
                account_id,
            } => {
                let conv = self
                    .conversation_repo
                    .get_conversation(&thread_id, &account_id)
                    .await?;
                Ok(QueryResult::ConversationDetail(conv))
            }
            Query::RebuildConversationIndex => {
                let count = self.conversation_repo.rebuild_index().await?;
                Ok(QueryResult::IndexRebuilt(count))
            }
        }
    }

    // ponytail: unpacked at every listing; store the preview with the message
    // if pages grow past the few hundred rows the UI asks for.
    async fn previews(
        &self,
        ids: impl Iterator<Item = MessageId>,
    ) -> Result<HashMap<MessageId, String>, ApplicationError> {
        let starts = self
            .message_repo
            .body_starts(&ids.collect::<Vec<_>>())
            .await?;
        Ok(starts
            .into_iter()
            .map(|(id, start)| (id, preview(start.text.as_deref(), start.html.as_deref())))
            .collect())
    }

    /// The names `in:` and `account:` can refer to.
    async fn search_directory(&self) -> Result<SearchDirectory, ApplicationError> {
        let accounts = self.account_repo.list_accounts().await?;
        let mut mailboxes = Vec::new();
        for account in &accounts {
            mailboxes.extend(self.mailbox_repo.list_mailboxes(&account.id).await?);
        }
        Ok(SearchDirectory {
            accounts,
            mailboxes,
        })
    }

    /// Own-account addresses first; others only fill the remaining slots, and
    /// never repeat an address already suggested. For one address, the
    /// contact a server holds is suggested over the one harvested from mail.
    async fn search_contacts(
        &self,
        query: &str,
        limit: usize,
        requesting_account: Option<&AccountId>,
    ) -> Result<Vec<ContactSearchHit>, ApplicationError> {
        if query.trim().is_empty() {
            return Ok(Vec::new());
        }
        // Over-fetch so cross-account matches can't crowd out own-account ones.
        let (own, cross): (Vec<_>, Vec<_>) = self
            .contact_repo
            .search_contacts(query.trim(), limit.saturating_mul(4))
            .await?
            .into_iter()
            .map(|c| {
                let from_server = matches!(
                    c.source,
                    ContactSource::CardDav | ContactSource::MicrosoftGraph
                );
                (
                    ContactSearchHit::from_summary(c, requesting_account),
                    from_server,
                )
            })
            .partition(|(hit, _)| !hit.is_cross_account);
        let mut kept: Vec<(ContactSearchHit, bool)> = Vec::new();
        let mut slot_of = HashMap::new();
        for (hit, from_server) in own.into_iter().chain(cross) {
            match slot_of.entry(hit.primary_email.to_lowercase()) {
                Entry::Vacant(slot) => {
                    slot.insert(kept.len());
                    kept.push((hit, from_server));
                }
                // Within one account scope: another account's copy never
                // displaces an own-account suggestion.
                Entry::Occupied(slot) => {
                    let held = &mut kept[*slot.get()];
                    if from_server && !held.1 && held.0.is_cross_account == hit.is_cross_account {
                        *held = (hit, from_server);
                    }
                }
            }
        }
        Ok(kept.into_iter().map(|(hit, _)| hit).take(limit).collect())
    }
}

/// The first words of a body on one line, as a list row shows them.
fn preview(text: Option<&str>, html: Option<&str>) -> String {
    const CHARS: usize = 160;
    let text = match text.filter(|t| !t.trim().is_empty()) {
        Some(text) => Cow::Borrowed(text),
        None => Cow::Owned(html.map(html_to_text).unwrap_or_default()),
    };
    let words = text
        .lines()
        .filter(|line| !line.starts_with('>'))
        .flat_map(|line| line.split(|c: char| c.is_whitespace() || is_filler(c)));
    let mut out = String::new();
    for word in words.filter(|w| !w.is_empty()) {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
        if out.chars().count() >= CHARS {
            break;
        }
    }
    out.chars().take(CHARS).collect()
}

/// Invisible characters newsletters pad their opening line with.
fn is_filler(c: char) -> bool {
    matches!(
        c,
        '\u{ad}' | '\u{34f}' | '\u{200b}' | '\u{200c}' | '\u{2060}' | '\u{feff}'
    )
}

fn search_hit(message: Message, score: f32, snippet: Option<String>) -> SearchHit {
    let from = &message.envelope.from;
    let names: Vec<&str> = from.iter().filter_map(|a| a.name.as_deref()).collect();
    SearchHit {
        message_id: message.id,
        mailbox_ids: message.memberships.iter().map(|m| m.mailbox_id).collect(),
        score,
        snippet,
        subject: message.envelope.subject.clone(),
        from_name: (!names.is_empty()).then(|| names.join(" ")),
        from_email: from
            .iter()
            .map(|a| a.email.as_str())
            .collect::<Vec<_>>()
            .join(" "),
        date: message.envelope.date.timestamp(),
        message: MessageSummary {
            preview: preview(message.body_text.as_deref(), message.body_html.as_deref()),
            ..message.into()
        },
        conversation: None,
    }
}

#[cfg(test)]
mod tests;
