import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(isoDate: string): string {
  const date = new Date(isoDate);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const days = Math.floor((today - day) / 86_400_000);
  if (days === 0) return date.toLocaleTimeString('it', { hour: '2-digit', minute: '2-digit' });
  if (days === 1) return 'ieri';
  if (days >= 2 && days <= 6) return date.toLocaleDateString('it', { weekday: 'short' });
  const withYear = days >= 365;
  return date.toLocaleDateString('it', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
}

/** The mailbox to act on a message from, when all that is known is where it
 *  is: the one on screen if it holds the message, else the first it is in
 *  (a conversation or a search result spans folders). */
export function sourceMailbox(mailboxIds: string[], shown: string | null): string {
  return shown !== null && mailboxIds.includes(shown) ? shown : mailboxIds[0];
}

/** `items` with the one whose id is `id` moved to the front, order otherwise kept. */
export function selectedFirst<T extends { id: string }>(items: T[], id: string | null): T[] {
  if (!id) return items;
  return [...items.filter((x) => x.id === id), ...items.filter((x) => x.id !== id)];
}
