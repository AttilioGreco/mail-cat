import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { threadQuery } from '@/entities/conversation';
import type { Mailbox } from '@/entities/mailbox';
import type { MailRowData, MessageEnvelope } from '@/entities/message';
import { useSessionStore } from '@/entities/session';
import { useLabelDialogs, type LabelTarget } from '@/features/manage-labels';
import { useSearchStore } from '@/features/search-messages';
import { conversationScope, useMailActions, type MailTarget } from '@/features/message-actions';
import { i18n } from '@/shared/i18n';

/** A message an action is about: a row's own, or each one of its conversation. */
export interface ActionTarget extends MailTarget, LabelTarget {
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

/** What the user has in front of them; loading a conversation takes a moment,
 *  and they may have moved on by the time it is there. */
export function currentView() {
  const { selectedAccountId, selectedMailboxId, conversationMode, listFilter, ...s } = useSessionStore.getState();
  return JSON.stringify([
    useSearchStore.getState().searchQuery,
    selectedAccountId, selectedMailboxId, conversationMode, listFilter,
    s.selectedMessageId, s.selectedMessageIds, s.selectedThreadMessageId, s.selectedThreadIds,
  ]);
}

/** The actions on list rows. Each one takes row ids and reaches every message
 *  they stand for, so one row, many rows, a menu and a key all do the same. */
export function useListActions({ rows, messages, mailboxes, isSearching, onLeave }: ListActionsOptions) {
  const qc = useQueryClient();
  const { conversationMode, selectedAccountId } = useSessionStore();
  const openPicker = useLabelDialogs((s) => s.openPicker);
  const mail = useMailActions(mailboxes);

  async function targetsOf(rowIds: string[]): Promise<ActionTarget[]> {
    if (!conversationMode) {
      return messages.filter((m) => rowIds.includes(m.uid)).map((m) => ({ ...m, id: m.uid }));
    }
    if (!selectedAccountId) return [];
    const threads = await Promise.all(
      rowIds.map(async (id) => conversationScope(await qc.fetchQuery(threadQuery(id)), id, mailboxes)),
    );
    // Two rows can stand for the same conversation while the list catches up.
    const byId = new Map(threads.flat().map((m) => [m.id, { ...m, accountId: selectedAccountId }]));
    return [...byId.values()];
  }

  /** Runs `action` on what the rows stand for. `leave` moves the selection on,
   *  unless the user has already done so. */
  async function run(
    rowIds: string[],
    action: (targets: ActionTarget[], leave: () => void) => Promise<void> | void,
  ) {
    const before = currentView();
    const leave = () => {
      if (currentView() === before) onLeave(rowIds);
    };
    try {
      await action(await targetsOf(rowIds), leave);
    } catch (e) {
      toast.error(i18n.t('message-list:loadConversationFailed', { error: String(e) }));
    }
  }

  return {
    targetsOf,
    archive: (rowIds: string[]) => run(rowIds, mail.archive),
    markSpam: (rowIds: string[]) => run(rowIds, mail.markSpam),
    // A search shows one passage of a conversation: say how much goes with it.
    trash: (rowIds: string[], options: { permanently?: boolean; ask?: boolean } = {}) =>
      run(rowIds, (targets, leave) =>
        mail.trash(targets, leave, { ...options, ask: options.ask || (isSearching && targets.length > 1) }),
      ),
    /** Without `read`: all read, or all unread when they already are. */
    setRead: (rowIds: string[], read?: boolean) =>
      run(rowIds, (targets) => mail.setRead(targets, read ?? targets.some((m) => !m.isRead))),
    toggleStar: (rowIds: string[]) =>
      run(rowIds, (targets) => {
        // One star is enough to mark a conversation, and taking it off means all of them.
        const starred = rows.filter((row) => rowIds.includes(row.id)).every((row) => row.isFlagged);
        mail.setStar(starred ? targets : targets.filter((m) => rowIds.includes(m.id)), !starred);
      }),
    label: (rowIds: string[]) =>
      run(rowIds, (targets) => {
        if (selectedAccountId) openPicker(selectedAccountId, targets);
      }),
  };
}
