import type { Mailbox } from '@/entities/mailbox';

const NEVER: ReadonlySet<Mailbox['kind']> = new Set(['sent', 'drafts', 'trash', 'spam', 'archive']);

/** The messages archiving is about: those in the inbox or, when there are
 *  none, those in an ordinary folder. The rest of a conversation (sent,
 *  already archived, deleted) stays where it is. */
export function archivable<T extends { mailboxIds: string[] }>(messages: T[], mailboxes: Mailbox[]): T[] {
  const kinds = new Map(mailboxes.map((m) => [m.id, m.kind]));
  const inbox = messages.filter((m) => m.mailboxIds.some((id) => kinds.get(id) === 'inbox'));
  if (inbox.length) return inbox;
  return messages.filter((m) => !m.mailboxIds.some((id) => NEVER.has(kinds.get(id) ?? 'custom')));
}
