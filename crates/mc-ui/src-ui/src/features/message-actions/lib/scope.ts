import type { Mailbox } from '@/entities/mailbox';

/** The messages an action on a conversation is about, given the message it was
 *  opened from. A thread opened from Trash or Spam also brings the messages
 *  that are still elsewhere, to be read: acting on them would delete mail the
 *  user kept. The same when the mailboxes are not known yet. */
export function conversationScope<T extends { id: string; mailboxIds: string[] }>(
  thread: T[],
  openedId: string,
  mailboxes: Mailbox[],
): T[] {
  const opened = thread.filter((m) => m.id === openedId);
  const kept = new Set(mailboxes.filter((m) => m.kind !== 'trash' && m.kind !== 'spam').map((m) => m.id));
  return opened.length && opened[0].mailboxIds.every((id) => kept.has(id)) ? thread : opened;
}
