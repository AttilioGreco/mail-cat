import { CalendarDays, Check, ChevronDown, Trash2, X } from 'lucide-react';
import { useAgendaPane } from '@/entities/calendar';
import { useSessionStore, type ListFilter } from '@/entities/session';
import { SearchBar } from '@/features/search-messages';
import { cn } from '@/shared/lib/utils';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/shared/ui/popover';
import { useTranslation } from 'react-i18next';

const TEXT_BUTTON =
  'flex h-[30px] shrink-0 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-muted-foreground transition-colors';

interface ListHeaderProps {
  title: string;
  searchHint?: string;
  /** Rows in the multi-selection, 0 when there is none. */
  selectedCount: number;
  onTrashSelected: () => void;
  onClearSelection: () => void;
  /** Set while there are search results to trash. */
  onTrashAll?: () => void;
}

/** The one header of the list, 148px high in every view. */
export function ListHeader(p: ListHeaderProps) {
  const { t } = useTranslation('message-list');
  return (
    <header className="@container shrink-0">
      <div className="flex h-[52px] items-center gap-3 pt-3.5 pr-4 pl-5">
        <h1 className="min-w-0 flex-1 truncate text-xl leading-[30px] font-semibold text-foreground">{p.title}</h1>
        <ViewMenu />
        <AgendaToggle />
      </div>
      <div className="px-4 pt-1.5">
        <SearchBar hint={p.searchHint} />
      </div>
      <div className="flex h-[52px] items-start justify-between gap-1 border-b border-border px-4 pt-3">
        {p.selectedCount > 0 ? (
          <SelectionBar count={p.selectedCount} onTrash={p.onTrashSelected} onClear={p.onClearSelection} />
        ) : (
          <>
            <Filters />
            {p.onTrashAll && (
              <button
                type="button"
                onClick={p.onTrashAll}
                title={t('header.trashResultsHint')}
                aria-label={t('header.trashResults')}
                className={cn(TEXT_BUTTON, 'hover:bg-surface-hover hover:text-destructive')}
              >
                <Trash2 size={14} />
                <span className="hidden @[360px]:inline">{t('header.all')}</span>
              </button>
            )}
          </>
        )}
      </div>
    </header>
  );
}

function ViewMenu() {
  const { conversationMode, setConversationMode } = useSessionStore();
  const { t } = useTranslation('message-list');
  const views = [
    { label: t('view.conversations'), on: conversationMode, choose: () => setConversationMode(true) },
    { label: t('view.messages'), on: !conversationMode, choose: () => setConversationMode(false) },
  ];
  return (
    <Popover>
      <PopoverTrigger
        title={t('view.choose')}
        aria-label={t('view.label')}
        className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <span className="hidden @[300px]:inline">{views.find((v) => v.on)?.label}</span>
        <ChevronDown size={14} />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-44 gap-0 p-1">
        {views.map((v) => (
          <PopoverClose
            key={v.label}
            onClick={v.on ? undefined : v.choose}
            aria-pressed={v.on}
            className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[13px] text-foreground hover:bg-surface-hover"
          >
            {v.label}
            {v.on && <Check size={14} className="text-accent" />}
          </PopoverClose>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function AgendaToggle() {
  const { t } = useTranslation('message-list');
  const { open, toggle } = useAgendaPane();
  return (
    <button
      type="button"
      title={t('agenda.title')}
      aria-label={t('agenda.toggle')}
      aria-pressed={open}
      onClick={toggle}
      className={cn('shrink-0 hover:text-foreground', open ? 'text-foreground' : 'text-muted-foreground')}
    >
      <CalendarDays size={15} />
    </button>
  );
}

function Filters() {
  const { t } = useTranslation('message-list');
  const { listFilter, setListFilter, conversationMode } = useSessionStore();
  const filters: { value: ListFilter; label: string; short?: string }[] = [
    { value: 'all', label: conversationMode ? t('filter.allConversations') : t('filter.allMessages') },
    { value: 'unread', label: conversationMode ? t('filter.unreadConversations') : t('filter.unreadMessages') },
    { value: 'starred', label: t('filter.starred'), short: t('filter.starredShort') },
  ];
  return (
    <div role="group" aria-label={t('filter.label')} className="flex min-w-0 gap-1">
      {filters.map(({ value, label, short }) => (
        <button
          key={value}
          type="button"
          aria-pressed={listFilter === value}
          onClick={() => setListFilter(value)}
          className={cn(
            'h-[30px] shrink-0 rounded-lg px-1.5 text-[13px] whitespace-nowrap transition-colors @[320px]:px-3',
            listFilter === value
              ? 'bg-accent/15 font-semibold text-accent'
              : 'font-medium text-muted-foreground hover:bg-surface-hover',
          )}
        >
          {short ? (
            <>
              <span className="hidden @[320px]:inline">{label}</span>
              <span className="@[320px]:hidden">{short}</span>
            </>
          ) : (
            label
          )}
        </button>
      ))}
    </div>
  );
}

function SelectionBar({ count, onTrash, onClear }: { count: number; onTrash: () => void; onClear: () => void }) {
  const { t } = useTranslation(['message-list', 'common']);
  const conversationMode = useSessionStore((s) => s.conversationMode);
  return (
    <>
      <span className="truncate pl-1 text-[13px] leading-[30px] font-semibold text-foreground">
        {t(conversationMode ? 'selection.conversations' : 'selection.messages', { count })}
      </span>
      <div className="flex shrink-0 items-center">
        <button
          type="button"
          title={t('selection.trashHint')}
          onClick={onTrash}
          className={cn(TEXT_BUTTON, 'text-foreground hover:bg-surface-hover')}
        >
          <Trash2 size={14} />
          {t('common:trash')}
        </button>
        <button
          type="button"
          title={t('selection.clear')}
          aria-label={t('selection.clear')}
          onClick={onClear}
          className={cn(TEXT_BUTTON, 'hover:bg-surface-hover hover:text-foreground')}
        >
          <X size={14} />
        </button>
      </div>
    </>
  );
}
