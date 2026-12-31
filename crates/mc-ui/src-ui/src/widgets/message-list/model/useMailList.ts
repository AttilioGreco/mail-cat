import { useMemo } from 'react';
import { useAccounts } from '@/entities/account';
import { useConversations, type ConversationSummary } from '@/entities/conversation';
import { labelChips, useLabelColors, useMailboxes } from '@/entities/mailbox';
import { useMessages, type MailRowData, type MessageEnvelope } from '@/entities/message';
import { mailboxKey, matchesFilter, useSessionStore } from '@/entities/session';
import { searchMatch, useSearchMessages, useSearchStore, type SearchHit } from '@/features/search-messages';
import { conversationRow, messageRow } from './rows';

const NO_CONVERSATIONS: ConversationSummary[] = [];
const NO_MESSAGES: MessageEnvelope[] = [];
const NO_HITS: SearchHit[] = [];

/** The best hit of each conversation; the hits come best first. */
function onePerConversation(hits: SearchHit[]): SearchHit[] {
  const seen = new Set<string>();
  return hits.filter(({ conversation }) => {
    if (!conversation) return true;
    if (seen.has(conversation.threadId)) return false;
    seen.add(conversation.threadId);
    return true;
  });
}

/** What the list shows: the mailbox or the search results, as messages or as
 *  conversations, always as the same rows. */
export function useMailList() {
  const { selectedAccountId, selectedMailboxId, conversationMode, listFilter, ...session } = useSessionStore();
  const openId = conversationMode ? session.selectedThreadMessageId : session.selectedMessageId;
  const multiIds = conversationMode ? session.selectedThreadIds : session.selectedMessageIds;
  const searchQuery = useSearchStore((s) => s.searchQuery);
  const isSearching = searchQuery !== null;

  const { data: accounts = [] } = useAccounts();
  const account = accounts.find((a) => a.id === selectedAccountId);
  const { data: mailboxes } = useMailboxes(selectedAccountId);
  const colors = useLabelColors(selectedAccountId);

  const search = useSearchMessages(searchQuery, selectedAccountId);
  const messages = useMessages(conversationMode ? null : mailboxKey(selectedAccountId, selectedMailboxId));
  const conversations = useConversations(conversationMode ? selectedAccountId : null, selectedMailboxId);
  const source = isSearching ? search : conversationMode ? conversations : messages;

  const hits = search.data ?? NO_HITS;
  const listedMessages = messages.data ?? NO_MESSAGES;
  const listedConversations = conversations.data ?? NO_CONVERSATIONS;
  const showLabels = account?.mailboxModel === 'labels';

  const rows = useMemo(() => {
    const folders = mailboxes ?? [];
    // A search spans folders: no label is "the one on screen" there.
    const viewedId = isSearching ? null : selectedMailboxId;
    const chips = (ids: string[]) => (showLabels ? labelChips(folders, ids, viewedId, colors) : []);

    const hitRow = (hit: SearchHit): MailRowData[] => {
      const row =
        conversationMode && hit.conversation
          ? conversationRow(hit.conversation, chips(hit.conversation.mailboxIds))
          : hit.message && messageRow(hit.message, chips(hit.message.mailboxIds));
      if (!row) return [];
      const { preview, matches } = searchMatch(hit.snippet, searchQuery ?? '');
      const place = folders.find((m) => m.kind !== 'custom' && hit.mailboxIds.includes(m.id))?.name;
      // The found message, not the latest: it is the one to open.
      return [{ ...row, id: hit.messageId, preview: preview ?? hit.message?.preview ?? '', matches, place }];
    };

    const all = isSearching
      ? (conversationMode ? onePerConversation(hits) : hits).flatMap(hitRow)
      : conversationMode
        ? listedConversations.map((c) => conversationRow(c, chips(c.mailboxIds)))
        : listedMessages.map((m) => messageRow(m, chips(m.mailboxIds)));
    // Opening a mail marks it read: under "unread" it stays until another is
    // opened, or the keys would act on a row that is no longer there.
    return all.filter(
      (row) =>
        matchesFilter({ isRead: !row.isUnread, isFlagged: row.isFlagged }, listFilter) ||
        row.id === openId ||
        multiIds.includes(row.id),
    );
  }, [
    colors, conversationMode, hits, isSearching, listFilter, listedConversations, listedMessages,
    mailboxes, multiIds, openId, searchQuery, selectedMailboxId, showLabels,
  ]);

  return {
    rows,
    /** The messages behind the rows, when a row is a message. */
    messages: isSearching ? hits.flatMap((hit) => hit.message ?? []) : listedMessages,
    mailboxes: mailboxes ?? [],
    accountName: account?.name ?? '',
    searchQuery,
    isSearching,
    isLoading: source.isLoading,
    error: source.error,
  };
}
