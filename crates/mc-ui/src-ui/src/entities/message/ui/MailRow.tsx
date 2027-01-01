import { Check, Paperclip, Star } from 'lucide-react';
import { cn, formatDate } from '@/shared/lib/utils';
import { Highlight } from '@/shared/ui/highlight';
import { LabelChip } from '@/shared/ui/label-chip';
import { useTranslation } from 'react-i18next';

/** What a list row shows, whether it stands for a message, a conversation or a search result. */
export interface MailRowData {
  id: string;
  sender: string;
  /** Messages in the conversation; shown when above 1. */
  count?: number;
  subject: string;
  preview: string;
  date: string; // ISO 8601
  isUnread: boolean;
  isFlagged: boolean;
  hasAttachment: boolean;
  labels: { name: string; color?: string; tag?: boolean }[];
  /** Where a search result is, e.g. "Archivio". */
  place?: string;
  /** Searched words to mark in subject and preview. */
  matches?: readonly string[];
}

/** The same for every row: switching view must not move the list. */
export const MAIL_ROW_HEIGHT = 87;

interface MailRowProps {
  row: MailRowData;
  isOpen: boolean;
  isSelected: boolean;
  /** Several rows are selected: each one shows its checkbox. */
  multi: boolean;
  onSelect: (e: React.MouseEvent | React.KeyboardEvent) => void;
  onToggle: () => void;
  onOpen?: () => void;
  onContextMenu: (x: number, y: number) => void;
  style?: React.CSSProperties;
}

export function MailRow({ row, isOpen, isSelected, multi, onSelect, onToggle, onOpen, onContextMenu, style }: MailRowProps) {
  const { t } = useTranslation(['message', 'common']);
  const { isUnread, matches = [] } = row;
  const [label, ...hidden] = row.labels;
  return (
    <div style={style} data-row={row.id} className="px-2 pt-px pb-0.5">
      <div
        role="button"
        tabIndex={0}
        // mousedown, not click: WebKitGTK swallows the click of a Ctrl-click,
        // which is how the list adds a row to a multi-selection.
        onMouseDown={(e) => {
          if (e.button === 0) onSelect(e);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          onSelect(e);
        }}
        onDoubleClick={onOpen}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenu(e.clientX, e.clientY);
        }}
        className={cn(
          'relative h-[84px] cursor-pointer select-none rounded-[10px] pt-2 pr-3 outline-none transition-colors',
          'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
          multi ? 'pl-[52px]' : 'pl-5',
          isSelected ? 'bg-accent/15' : 'hover:bg-surface-hover',
        )}
      >
        {multi && <RowCheckbox checked={isSelected} label={t('row.select', { subject: row.subject })} onToggle={onToggle} />}
        {isOpen && !multi && <span className="absolute top-4 left-0 h-[52px] w-[3px] rounded bg-accent" />}
        {isUnread && (
          <span className={cn('absolute top-[17px] size-[7px] rounded-full bg-accent', multi ? 'left-[38px]' : 'left-1.5')}>
            <span className="sr-only">{t('row.unread')}</span>
          </span>
        )}

        <div className="flex h-5 items-center gap-2 text-[13px] leading-5">
          <span className={cn('truncate text-foreground', isUnread ? 'font-bold' : 'font-semibold')}>{row.sender}</span>
          {row.count !== undefined && row.count > 1 && (
            <span className="shrink-0 text-xs text-muted-foreground">{row.count}</span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            {row.hasAttachment && <Paperclip size={13} aria-label={t('row.hasAttachment')} />}
            {row.isFlagged && <Star size={13} aria-label={t('row.starred')} className="text-[hsl(var(--label-amber))]" />}
            <span className="tabular-nums">{formatDate(row.date)}</span>
          </span>
        </div>

        <div className="mt-0.5 flex h-5 items-center gap-2 text-[13px] leading-5">
          <span className={cn('min-w-0 flex-1 truncate text-foreground', isUnread && 'font-semibold')}>
            <Highlight text={row.subject || t('common:noSubject')} words={matches} />
          </span>
          {label && <LabelChip {...label} />}
          {hidden.length > 0 && (
            <span className="shrink-0 text-[11px] text-muted-foreground" title={hidden.map((l) => l.name).join(', ')}>
              +{hidden.length}
            </span>
          )}
        </div>

        <div className="mt-[3px] flex h-[18px] items-center gap-2 text-xs leading-[18px] text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">
            <Highlight text={row.preview} words={matches} />
          </span>
          {row.place && <span className="shrink-0 font-medium">{row.place}</span>}
        </div>
      </div>
    </div>
  );
}

function RowCheckbox({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      // The row under it selects on mousedown and on Enter/Space.
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={onToggle}
      className={cn(
        'absolute top-3 left-3 flex size-[18px] items-center justify-center rounded-[5px] border',
        checked ? 'border-accent bg-accent text-accent-foreground' : 'border-muted-foreground',
      )}
    >
      {checked && <Check size={12} />}
    </button>
  );
}
