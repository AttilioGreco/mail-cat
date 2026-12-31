import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { threadQuery } from '@/entities/conversation';
import type { Mailbox } from '@/entities/mailbox';
import type { MailRowData, MessageEnvelope } from '@/entities/message';
import { mailboxKey, useSessionStore } from '@/entities/session';
import { useLabelDialogs, type LabelTarget } from '@/features/manage-labels';
import {
  archivable,
  useArchiveMessages,
  useDeleteMessages,
  useMarkAsRead,
  useMarkAsUnread,
  useMoveMessages,
  useToggleStar,
  type BulkResult,
} from '@/features/message-actions';
import { sourceMailbox } from '@/shared/lib/utils';

/** A message an action is about: a row's own, or each one of its conversation. */
export interface ActionTarget extends LabelTarget {
  accountId: string;
  isRead: boolean;
  isFlagged: boolean;
  fromEmail: string;
}

interface ListActionsOptions {
  rows: MailRowData[];
  messages: MessageEnvelope[];
  mailboxes: Mailbox[];
  isSearching: boolean;
  /** Called before the rows leave the list. */
  onLeave: (rowIds: string[]) => void;
}

/** The actions on list rows. Each one takes row ids and reaches every message
 *  they stand for, so one row, many rows, a menu and a key all do the same. */
export function useListActions({ rows, messages, mailboxes, isSearching, onLeave }: ListActionsOptions) {
  const qc = useQueryClient();
  const { conversationMode, selectedAccountId, selectedMailboxId } = useSessionStore();
  const openPicker = useLabelDialogs((s) => s.openPicker);
  const archiveMessages = useArchiveMessages();
  const deleteMessages = useDeleteMessages();
  const moveMessages = useMoveMessages();
  const markAsRead = useMarkAsRead();
  const markAsUnread = useMarkAsUnread();
  const star = useToggleStar();

  async function targetsOf(rowIds: string[]): Promise<ActionTarget[]> {
    if (!conversationMode) {
      return messages.filter((m) => rowIds.includes(m.uid)).map((m) => ({ ...m, id: m.uid }));
    }
    if (!selectedAccountId) return [];
    const threads = await Promise.all(rowIds.map((id) => qc.fetchQuery(threadQuery(id))));
    // Two rows can stand for the same conversation while the list catches up.
    const byId = new Map(threads.flat().map((m) => [m.id, { ...m, accountId: selectedAccountId }]));
    return [...byId.values()];
  }

  const refs = (targets: ActionTarget[]) =>
    targets.map((m) => ({ messageId: m.id, mailboxId: sourceMailbox(m.mailboxIds, selectedMailboxId) }));

  /** Runs `action` on what the rows stand for and says what did not work. */
  async function run(rowIds: string[], action: (targets: ActionTarget[]) => Promise<BulkResult | undefined> | void) {
    if (!rowIds.length) return;
    try {
      const result = await action(await targetsOf(rowIds));
      const failed = result?.[1] ?? 0;
      if (failed > 0) toast.error(failed === 1 ? '1 messaggio non trovato' : `${failed} messaggi non trovati`);
    } catch (e) {
      toast.error(`Operazione non riuscita: ${String(e)}`);
    }
  }

  const trash = (rowIds: string[], permanently = false) =>
    run(rowIds, async (targets) => {
      const count = targets.length === 1 ? '1 messaggio' : `${targets.length} messaggi`;
      // A search shows one passage of a conversation: say how much goes with it.
      // ponytail: a question until moving to Trash can be undone.
      const ask = permanently
        ? `Elimini definitivamente ${count}?`
        : isSearching && targets.length > 1 && `Sposti nel cestino ${count}?`;
      if (ask && !window.confirm(ask)) return;
      onLeave(rowIds);
      const result = await deleteMessages.mutateAsync({ messages: refs(targets), permanently });
      if (targets.length > 1 && result[1] === 0) {
        toast.success(permanently ? `${count} eliminati` : `${count} spostati nel cestino`);
      }
      return result;
    });

  const archive = (rowIds: string[]) =>
    run(rowIds, async (targets) => {
      const ids = archivable(targets, mailboxes).map((m) => m.id);
      if (!ids.length) return;
      onLeave(rowIds);
      return archiveMessages.mutateAsync(ids);
    });

  const markSpam = (rowIds: string[]) =>
    run(rowIds, async (targets) => {
      const spam = mailboxes.find((m) => m.kind === 'spam');
      if (!spam) return;
      onLeave(rowIds);
      return moveMessages.mutateAsync({ messages: refs(targets), toMailboxId: spam.id });
    });

  const toggleRead = (rowIds: string[]) =>
    run(rowIds, (targets) => {
      const allRead = targets.every((m) => m.isRead);
      for (const m of targets.filter((t) => t.isRead === allRead)) {
        const from = mailboxKey(m.accountId, sourceMailbox(m.mailboxIds, selectedMailboxId)) ?? undefined;
        (allRead ? markAsUnread : markAsRead).mutate(m.id, from);
      }
    });

  const toggleStar = (rowIds: string[]) =>
    run(rowIds, (targets) => {
      // One star is enough to mark a conversation, and taking it off means all of them.
      const allStarred = rows.filter((row) => rowIds.includes(row.id)).every((row) => row.isFlagged);
      for (const m of targets) {
        if (allStarred && m.isFlagged) star.unstar(m.id);
        else if (!allStarred && !m.isFlagged && rowIds.includes(m.id)) star.star(m.id);
      }
    });

  const label = (rowIds: string[]) =>
    run(rowIds, (targets) => {
      if (selectedAccountId) openPicker(selectedAccountId, targets);
    });

  return { targetsOf, trash, archive, markSpam, toggleRead, toggleStar, label };
}
