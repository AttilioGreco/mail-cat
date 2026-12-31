import type { Mailbox } from '@/entities/mailbox';

/** The messages an action on a conversation is about, given the message it was
 *  opened from. A thread opened from Trash or Spam also brings the messages
 *  that are still elsewhere, to be read: acting on them would delete mail the
 *  user kept. */
export function conversationScope<T extends { id: string; mailboxIds: string[] }>(
  thread: T[],
  openedId: string,
  mailboxes: Mailbox[],
): T[] {
  const discarded = new Set(mailboxes.filter((m) => m.kind === 'trash' || m.kind === 'spam').map((m) => m.id));
  const opened = thread.find((m) => m.id === openedId);
  const wasDiscarded = !!opened?.mailboxIds.length && opened.mailboxIds.every((id) => discarded.has(id));
  return opened && wasDiscarded ? [opened] : thread;
}
