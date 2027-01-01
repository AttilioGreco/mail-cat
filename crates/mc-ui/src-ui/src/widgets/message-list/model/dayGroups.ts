import { intlLocale } from '@/shared/i18n';
import type { MailRowData } from '@/entities/message';

export type ListItem = { heading: string } | { row: MailRowData };

const DAY = 86_400_000;

/** Whole calendar days, whatever the clock changes in between. */
const dayNumber = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;

function dayHeading(date: Date, now: Date): string {
  const age = dayNumber(now) - dayNumber(date);
  const sinceMonday = (now.getDay() + 6) % 7;
  if (age === 0) return 'Oggi';
  if (age === 1) return 'Ieri';
  if (age > 0 && age <= sinceMonday) return 'Questa settimana';
  if (age > 0 && age <= sinceMonday + 7) return 'Settimana scorsa';
  const month = date.toLocaleDateString(intlLocale(), {
    month: 'long',
    ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
  return month.charAt(0).toUpperCase() + month.slice(1);
}

/** A heading before the first row of each period; the order is the list's own. */
export function groupByDay(rows: MailRowData[], now: Date): ListItem[] {
  let last = '';
  return rows.flatMap((row): ListItem[] => {
    const heading = dayHeading(new Date(row.date), now);
    if (heading === last) return [{ row }];
    last = heading;
    return [{ heading }, { row }];
  });
}
