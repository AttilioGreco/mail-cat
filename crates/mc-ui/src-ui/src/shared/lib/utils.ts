import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { i18n, intlLocale } from '@/shared/i18n';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Calendar days from a date to today, whatever the clock changes in between. */
function daysAgo(date: Date): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  return day(new Date()) - day(date);
}

const timeOf = (date: Date) => date.toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit' });

const dayOf = (date: Date, withYear: boolean) =>
  date.toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short', ...(withYear && { year: 'numeric' }) });

/** As short as a list row needs: the time today, then the day, then the date. */
export function formatDate(isoDate: string): string {
  const date = new Date(isoDate);
  const days = daysAgo(date);
  if (days === 0) return timeOf(date);
  if (days === 1) return i18n.t('dates:yesterday');
  if (days >= 2 && days <= 6) return date.toLocaleDateString(intlLocale(), { weekday: 'short' });
  return dayOf(date, days >= 365);
}

/** Day and time, for the mail being read. */
export function formatDateTime(isoDate: string): string {
  const date = new Date(isoDate);
  const days = daysAgo(date);
  const day =
    days === 0 ? i18n.t('dates:today')
    : days === 1 ? i18n.t('dates:yesterday')
    : days >= 2 && days <= 6 ? date.toLocaleDateString(intlLocale(), { weekday: 'short', day: 'numeric' })
    : dayOf(date, date.getFullYear() !== new Date().getFullYear());
  return i18n.t('dates:dayAndTime', { day, time: timeOf(date) });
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
