import { toast } from 'sonner';
import type { Mailbox } from '@/entities/mailbox';
import { mailboxKey, useSessionStore } from '@/entities/session';
import { sourceMailbox } from '@/shared/lib/utils';
import { archivable } from '../lib/archivable';
import {
  useArchiveMessages,
  useDeleteMessages,
  useMoveMessages,
  useSetFlags,
  type BulkResult,
} from './useMessageMutations';
import { i18n } from '@/shared/i18n';

/** What an action needs to know about a message. */
export interface MailTarget {
  id: string;
  accountId: string;
  mailboxIds: string[];
  isRead: boolean;
  isFlagged: boolean;
}

interface TrashOptions {
  permanently?: boolean;
  /** Ask first even when the messages can be taken back from Trash. */
  ask?: boolean;
}

/** The question to ask before trashing, or null when none is needed. */
function trashQuestion(total: number, lost: number, ask: boolean): string | null {
  if (lost === total) return i18n.t('message-actions:confirm.deleteForever', { count: total });
  if (lost > 0) return i18n.t('message-actions:confirm.trashSomeLost', { count: total, lost });
  return ask ? i18n.t('message-actions:confirm.trash', { count: total }) : null;
}

/** The actions on mail, the same for the list and the reader. `onLeave` runs
 *  once it is certain that the messages go, before the lists lose them. */
export function useMailActions(mailboxes: Mailbox[]) {
  const shownMailboxId = useSessionStore((s) => s.selectedMailboxId);
  const archiveMessages = useArchiveMessages();
  const deleteMessages = useDeleteMessages();
  const moveMessages = useMoveMessages();
  const setFlags = useSetFlags();

  const source = (m: MailTarget) => sourceMailbox(m.mailboxIds, shownMailboxId);
  const refs = (targets: MailTarget[]) => targets.map((m) => ({ messageId: m.id, mailboxId: source(m) }));
  const spamId = mailboxes.find((m) => m.kind === 'spam')?.id;
  // Some servers have two, as Trash and Deleted Items.
  const trashIds = mailboxes.filter((m) => m.kind === 'trash').map((m) => m.id);

  /** Says what did not work; true when everything did. */
  async function report(work: Promise<BulkResult>): Promise<boolean> {
    try {
      const [, failed] = await work;
      if (failed > 0) toast.error(i18n.t('message-actions:notFound', { count: failed }));
      return failed === 0;
    } catch (e) {
      toast.error(i18n.t('message-actions:failed', { error: String(e) }));
      return false;
    }
  }

  async function trash(targets: MailTarget[], onLeave: () => void, { permanently = false, ask = false }: TrashOptions = {}) {
    if (!targets.length) return;
    // The server expunges what is already in Trash, and everything when there is no Trash.
    const lost = permanently || !trashIds.length ? targets.length : targets.filter((m) => trashIds.includes(source(m))).length;
    // ponytail: a question until moving to Trash can be undone.
    const question = trashQuestion(targets.length, lost, ask);
    if (question && !window.confirm(question)) return;
    onLeave();
    const done = await report(deleteMessages.mutateAsync({ messages: refs(targets), permanently }));
    if (done && targets.length > 1) {
      toast.success(i18n.t(lost ? 'message-actions:done.deleted' : 'message-actions:done.trashed', { count: targets.length }));
    }
  }

  async function archive(targets: MailTarget[], onLeave: () => void) {
    const ids = archivable(targets, mailboxes).map((m) => m.id);
    if (!ids.length) return;
    onLeave();
    await report(archiveMessages.mutateAsync(ids));
  }

  async function markSpam(targets: MailTarget[], onLeave: () => void) {
    if (!spamId || !targets.length) return;
    onLeave();
    await report(moveMessages.mutateAsync({ messages: refs(targets), toMailboxId: spamId }));
  }

  function setRead(targets: MailTarget[], read: boolean) {
    for (const m of targets.filter((t) => t.isRead !== read)) {
      setFlags.mutate({
        messageId: m.id,
        [read ? 'flagsToAdd' : 'flagsToRemove']: ['seen'],
        currentIsRead: m.isRead,
        mailboxKey: mailboxKey(m.accountId, source(m)) ?? undefined,
      });
    }
  }

  function setStar(targets: MailTarget[], starred: boolean) {
    for (const m of targets.filter((t) => t.isFlagged !== starred)) {
      setFlags.mutate({ messageId: m.id, [starred ? 'flagsToAdd' : 'flagsToRemove']: ['flagged'] });
    }
  }

  return { trash, archive, markSpam, setRead, setStar, hasSpam: !!spamId };
}
