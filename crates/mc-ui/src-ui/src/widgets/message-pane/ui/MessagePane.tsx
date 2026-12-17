import { Mail } from 'lucide-react';
import { useSessionStore, mailboxKey } from '@/entities/session';
import { useMessages } from '@/entities/message';
import { useSearchStore, useSearchMessages } from '@/features/search-messages';
import { sourceMailbox } from '@/shared/lib/utils';
import { MessageViewer } from './MessageViewer';
import { ThreadView } from './ThreadView';

export function MessagePane() {
  const { selectedAccountId, selectedMailboxId, selectedMessageId, selectedThreadMessageId, conversationMode } = useSessionStore();
  const searchQuery = useSearchStore((s) => s.searchQuery);
  const showThread = conversationMode && selectedThreadMessageId;
  const key = mailboxKey(selectedAccountId, selectedMailboxId);
  const { data: messages = [] } = useMessages(conversationMode ? null : key);
  const { data: hits } = useSearchMessages(
    selectedMessageId && !showThread ? searchQuery : null,
    selectedAccountId,
  );

  // Thread mode: show ThreadView when a conversation is selected
  if (showThread) {
    return <ThreadView />;
  }

  const isSearching = searchQuery !== null && searchQuery.trim().length > 0;
  const hit = isSearching ? hits?.find((h) => h.messageId === selectedMessageId) : undefined;
  const envelope = isSearching ? hit?.message : messages.find((m) => m.uid === selectedMessageId);
  const mailboxId = hit ? sourceMailbox(hit.mailboxIds, selectedMailboxId) : selectedMailboxId;

  if (!selectedMessageId && !selectedThreadMessageId) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <Mail size={40} strokeWidth={1.2} />
        <span className="text-sm">{conversationMode ? 'Select a conversation' : 'Select a message to read'}</span>
      </div>
    );
  }

  if (!envelope || !mailboxId) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <Mail size={40} strokeWidth={1.2} />
        <span className="text-sm">{hit && !hit.message ? 'Message summary unavailable' : 'Select a message to read'}</span>
      </div>
    );
  }

  return <MessageViewer envelope={envelope} mailboxId={mailboxId} />;
}
