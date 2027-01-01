import { ChevronLeft, ChevronRight } from 'lucide-react';
import { format, isSameMonth, isSameYear } from 'date-fns';
import { dateFnsLocale } from '@/shared/i18n';
import { cn } from '@/shared/lib/utils';
import { Button } from '@/shared/ui/button';
import { SyncDavButton } from '@/features/sync-dav';
import { type View } from '../lib/time';
import { useCalendarView } from '../model/view-store';
import { useTranslation } from 'react-i18next';

const VIEWS = [
  { id: 'day', label: 'view.day' },
  { id: 'workweek', label: 'view.workweek' },
  { id: 'week', label: 'view.week' },
  { id: 'month', label: 'view.month' },
] as const satisfies readonly { id: View; label: string }[];

function title(view: View, days: Date[], date: Date): string {
  if (view === 'day') return format(date, 'EEEE d MMMM yyyy', { locale: dateFnsLocale() });
  if (view === 'month') return format(date, 'MMMM yyyy', { locale: dateFnsLocale() });
  const [first, last] = [days[0], days[days.length - 1]];
  if (isSameMonth(first, last)) return `${format(first, 'd')} – ${format(last, 'd MMMM yyyy', { locale: dateFnsLocale() })}`;
  const from = format(first, isSameYear(first, last) ? 'd MMM' : 'd MMM yyyy', { locale: dateFnsLocale() });
  return `${from} – ${format(last, 'd MMM yyyy', { locale: dateFnsLocale() })}`;
}

export function Toolbar({ days }: { days: Date[] }) {
  const { t } = useTranslation('calendar');
  const { view, date, setView, today, step } = useCalendarView();
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
      <Button variant="outline" size="sm" onClick={today}>{t('today')}</Button>
      <Button variant="ghost" size="icon-sm" aria-label={t('previous')} onClick={() => step(-1)}><ChevronLeft /></Button>
      <Button variant="ghost" size="icon-sm" aria-label={t('next')} onClick={() => step(1)}><ChevronRight /></Button>
      <h2 className="min-w-0 flex-1 truncate text-sm font-semibold capitalize">{title(view, days, date)}</h2>
      <SyncDavButton feature="calendar" />
      <div className="flex rounded-lg border border-border p-0.5">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => setView(v.id)}
            className={cn(
              'rounded-md px-2.5 py-1 text-xs transition-colors',
              view === v.id ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
            )}
          >
            {t(v.label)}
          </button>
        ))}
      </div>
    </div>
  );
}
