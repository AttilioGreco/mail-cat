import { useState } from 'react';
import type { ThreadMessage } from '@/entities/conversation';
import type { Mailbox } from '@/entities/mailbox';
import { useSessionStore } from '@/entities/session';
import { searchMatch, useSearchMessages, useSearchStore } from '@/features/search-messages';
import { conversationScope } from '@/features/message-actions';

/** What the reader shows of a loaded thread. A message on its own is a
 *  conversation of one: the others are context, and no action touches them. */
export function useOpenMail(thread: ThreadMessage[], openId: string, mailboxes: Mailbox[]) {
  const { conversationMode, selectedAccountId } = useSessionStore();
  const searchQuery = useSearchStore((s) => s.searchQuery);
  const { data: hits = [] } = useSearchMessages(searchQuery, selectedAccountId);
  const found = hits.filter((hit) => thread.some((m) => m.id === hit.messageId));
  const own = conversationMode ? conversationScope(thread, openId, mailboxes) : thread.filter((m) => m.id === openId);
  const newest = (own.length ? own : thread).slice(-1)[0];

  // Chosen on opening: mail arriving meanwhile must not change what "Rispondi" answers.
  const [focusId] = useState(() =>
    !conversationMode || searchQuery !== null ? openId : newest.id,
  );

  return {
    /** The message replies are about. */
    focus: thread.find((m) => m.id === focusId) ?? newest,
    /** The messages the actions are about. */
    own,
    foundIds: conversationMode ? thread.filter((m) => found.some((hit) => hit.messageId === m.id)).map((m) => m.id) : [],
    words: searchQuery === null ? [] : [...new Set(found.flatMap((hit) => searchMatch(hit.snippet, searchQuery).matches))],
    isSearching: searchQuery !== null,
  };
}
