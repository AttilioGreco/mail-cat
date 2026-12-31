import type { ThreadMessage } from '@/entities/conversation';
import type { Mailbox } from '@/entities/mailbox';
import { useSessionStore } from '@/entities/session';
import { useComposeStore, type ComposeMode } from '@/features/compose-message';
import { useLabelDialogs } from '@/features/manage-labels';
import { useMailActions, useSelectNeighbour } from '@/features/message-actions';

interface ReaderActionsOptions {
  accountId: string;
  openId: string;
  thread: ThreadMessage[];
  /** The messages the actions are about. */
  own: ThreadMessage[];
  focus: ThreadMessage;
  mailboxes: Mailbox[];
  isSearching: boolean;
}

export function useReaderActions({ accountId, openId, thread, own, focus, mailboxes, isSearching }: ReaderActionsOptions) {
  const { conversationMode, selectThread } = useSessionStore();
  const openCompose = useComposeStore((s) => s.openCompose);
  const openPicker = useLabelDialogs((s) => s.openPicker);
  const selectNeighbour = useSelectNeighbour();
  const mail = useMailActions(mailboxes);

  const targets = (messages: ThreadMessage[]) => messages.map((m) => ({ ...m, accountId }));
  const leave = () => (conversationMode ? selectThread(null) : selectNeighbour(openId));
  const isRead = own.every((m) => m.isRead);
  const isFlagged = own.some((m) => m.isFlagged);

  /** Trashing one message leaves the rest of its conversation open. */
  const leaveOne = (message: ThreadMessage) => () => {
    if (message.id !== openId) return;
    if (!conversationMode) selectNeighbour(openId);
    else selectThread(thread.filter((m) => m.id !== openId).pop()?.id ?? null);
  };

  return {
    isRead,
    isFlagged,
    hasSpam: mail.hasSpam,
    compose: (mode: ComposeMode, message = focus) => openCompose({ mode, messageId: message.id, accountId }),
    archive: () => void mail.archive(targets(own), leave),
    trash: () => void mail.trash(targets(own), leave, { ask: isSearching && own.length > 1 }),
    trashOne: (message: ThreadMessage) => void mail.trash(targets([message]), leaveOne(message)),
    deletePermanently: () => void mail.trash(targets(own), leave, { permanently: true }),
    markSpam: () => void mail.markSpam(targets(own), leave),
    label: () => openPicker(accountId, own),
    markRead: (message: ThreadMessage) => mail.setRead(targets([message]), true),
    toggleRead: () => mail.setRead(targets(own), !isRead),
    // A star marks one message, the newest; taking it off clears the conversation.
    toggleStar: () => mail.setStar(targets(isFlagged ? own : own.slice(-1)), !isFlagged),
  };
}
