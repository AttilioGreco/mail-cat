import { useEffect, useMemo, useState } from 'react';
import { useHotkey } from '@tanstack/react-hotkeys';
import { Inbox, RefreshCw, SearchX } from 'lucide-react';
import { useListRef } from 'react-window';
import type { Mailbox } from '@/entities/mailbox';
import { mailboxKey, useSessionStore } from '@/entities/session';
import { useComposeStore } from '@/features/compose-message';
import { keyHint, useKeymap, useShortcuts } from '@/features/keyboard-shortcuts';
import { useMarkMailboxRead } from '@/features/message-actions';
import { useSearchStore } from '@/features/search-messages';
import { useMailboxWatcher } from '@/features/watch-mailbox';
import { groupByDay, type ListItem } from '../model/dayGroups';
import { currentView, useListActions, type ActionTarget } from '../model/useListActions';
import { useMailList } from '../model/useMailList';
import { useRowSelection } from '../model/useRowSelection';
import { ListHeader } from './ListHeader';
import { MailItems } from './MailItems';
import { RowMenu } from './RowMenu';
import { useTranslation } from 'react-i18next';

export function MessageList() {
  const { t } = useTranslation(['message-list', 'common']);
  const {
    selectedAccountId, selectedMailboxId, selectMailbox,
    conversationMode, setConversationMode,
    listFilter, toggleUnreadOnly,
  } = useSessionStore();
  const requestSearchFocus = useSearchStore((s) => s.requestFocus);
  const openCompose = useComposeStore((s) => s.openCompose);
  const markFolderRead = useMarkMailboxRead();
  const { focusSearch } = useKeymap();

  const { rows, messages, mailboxes, accountName, searchQuery, isSearching, isLoading, error } = useMailList();
  const selectedMailbox = mailboxes.find((m) => m.id === selectedMailboxId);
  // Real-time IMAP IDLE push → auto-invalidates query cache on new/changed messages
  useMailboxWatcher(selectedMailboxId, mailboxKey(selectedAccountId, selectedMailboxId), selectedAccountId);

  const rowIds = rows.map((row) => row.id);
  const { openId, multiIds, multiSelected, openRow, toggleRow, clickRow, openNextAfter } = useRowSelection(rowIds, isLoading);
  const actions = useListActions({ rows, messages, mailboxes, isSearching, onLeave: openNextAfter });

  const items = useMemo((): ListItem[] => {
    if (!isSearching) return groupByDay(rows, new Date());
    const heading = t(conversationMode ? 'results.conversations' : 'results.messages', { count: rows.length, account: accountName });
    return [{ heading }, ...rows.map((row) => ({ row }))];
  }, [accountName, conversationMode, isSearching, rows, t]);

  // ── Scrolling ─────────────────────────────────────────────────────────
  const listRef = useListRef(null);
  const scrollTo = (id: string, align: 'auto' | 'center') => {
    const index = items.findIndex((item) => 'row' in item && item.row.id === id);
    if (index !== -1) listRef.current?.scrollToRow({ index, align });
  };
  // Another query starts from the top; closing the search finds the open mail again.
  useEffect(() => {
    if (searchQuery === null && openId) scrollTo(openId, 'center');
    else if (searchQuery !== null) listRef.current?.scrollToRow({ index: 0 });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  // ── Context menu ──────────────────────────────────────────────────────
  const [menu, setMenu] = useState<{ x: number; y: number; ids: string[]; targets: ActionTarget[] } | null>(null);
  /** Right-click acts on the whole selection when the row belongs to it, else on that row alone. */
  const openMenu = async (id: string, x: number, y: number) => {
    const inSelection = multiIds.includes(id);
    if (!inSelection) openRow(id);
    const ids = inSelection ? multiIds : [id];
    const before = currentView();
    const targets = await actions.targetsOf(ids).catch(() => []);
    if (targets.length && currentView() === before) setMenu({ x, y, ids, targets });
  };

  // ── Keyboard shortcuts ────────────────────────────────────────────────
  // Bound here because this is where the ordered list and the selection live.
  /** Open the first row from `openId` on, in the direction of `delta`, that `wanted` accepts.
   *  Running off the end stops: it does not wrap back to the top. */
  const step = (delta: 1 | -1, wanted: (index: number) => boolean = () => true) => {
    const at = rowIds.indexOf(openId ?? '');
    for (let i = at === -1 ? 0 : at + delta; i >= 0 && i < rows.length; i += at === -1 ? 1 : delta) {
      if (!wanted(i)) continue;
      openRow(rowIds[i]);
      scrollTo(rowIds[i], 'auto');
      return;
    }
  };
  /** Jump to a folder by special-use type — names are localized, types are not. */
  const goToKind = (kind: Mailbox['kind']) => {
    const target = mailboxes.find((m) => m.kind === kind);
    if (target) selectMailbox(target.id);
  };
  // Apple Mail: opening a draft resumes editing it rather than reading it.
  const openDraft = !isSearching && !conversationMode && selectedMailbox?.kind === 'drafts'
    ? (messageId: string) => openCompose({ mode: 'draft', messageId, accountId: selectedAccountId })
    : undefined;
  useHotkey('Enter', () => {
    if (openId) openDraft?.(openId);
  }, { enabled: !!openDraft });

  const targetIds = multiSelected ? multiIds : openId ? [openId] : [];
  // One open conversation: the reading pane registers these keys, and two
  // registrations of the same chord would collide.
  const onTargets = (action: (ids: string[]) => Promise<void>) =>
    conversationMode && !multiSelected ? undefined : () => void action(targetIds);
  useShortcuts({
    nextMessage: () => step(1),
    prevMessage: () => step(-1),
    nextUnread: () => step(1, (i) => rows[i].isUnread),
    prevUnread: () => step(-1, (i) => rows[i].isUnread),
    focusSearch: requestSearchFocus,
    toggleUnreadFilter: toggleUnreadOnly,
    toggleConversations: () => setConversationMode(!conversationMode),
    goInbox: () => goToKind('inbox'),
    goSent: () => goToKind('sent'),
    goDrafts: () => goToKind('drafts'),
    goArchive: () => goToKind('archive'),
    goSpam: () => goToKind('spam'),
    goTrash: () => goToKind('trash'),
    markFolderRead: isSearching ? undefined : () => {
      if (selectedMailboxId) markFolderRead.mutate(selectedMailboxId);
    },
    toggleRead: onTargets((ids) => actions.setRead(ids)),
    toggleFlag: onTargets(actions.toggleStar),
    deleteMessage: onTargets((ids) => actions.trash(ids)),
    deletePermanently: onTargets((ids) => actions.trash(ids, { permanently: true })),
    markSpam: onTargets(actions.markSpam),
    labelMessage: onTargets(actions.label),
    archiveMessage: onTargets(actions.archive),
  });

  const empty = isSearching
    ? t('empty.noResults', { query: searchQuery })
    : listFilter === 'unread'
      ? t('empty.unread')
      : listFilter === 'starred'
        ? t('empty.starred')
        : conversationMode ? t('empty.conversations') : t('empty.messages');

  return (
    <div className="flex h-full flex-col">
      <ListHeader
        title={isSearching ? t('results.title') : selectedMailbox?.name || selectedMailbox?.displayPath || t('title')}
        // The last chord: Ctrl+F says "search" to more people than "/".
        searchHint={keyHint(Array.isArray(focusSearch) ? focusSearch[focusSearch.length - 1] : focusSearch) ?? undefined}
        selectedCount={multiSelected ? multiIds.length : 0}
        onTrashSelected={() => void actions.trash(multiIds)}
        onClearSelection={() => openRow(openId)}
        onTrashAll={isSearching && rows.length > 0 ? () => void actions.trash(rowIds, { ask: true }) : undefined}
      />
      {!selectedAccountId && !isSearching ? (
        <EmptyState icon={<Inbox size={32} />} text={t('selectAccount')} />
      ) : isLoading ? (
        <EmptyState
          icon={<RefreshCw size={20} className="animate-spin" />}
          text={isSearching ? t('searching') : t('common:loading')}
        />
      ) : error ? (
        <EmptyState icon={<SearchX size={32} />} text={String(error)} />
      ) : rows.length === 0 ? (
        <EmptyState icon={isSearching ? <SearchX size={32} /> : <Inbox size={32} />} text={empty} />
      ) : (
        <MailItems
          listRef={listRef}
          items={items}
          openId={openId}
          multiIds={multiIds}
          onSelect={clickRow}
          onToggle={toggleRow}
          onOpen={openDraft}
          onMenu={(id, x, y) => void openMenu(id, x, y)}
        />
      )}
      {menu && (
        <RowMenu
          x={menu.x}
          y={menu.y}
          targets={menu.targets}
          onArchive={() => void actions.archive(menu.ids)}
          onSetRead={(read) => void actions.setRead(menu.ids, read)}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

function EmptyState({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-muted-foreground">
      {icon}
      <span className="text-sm">{text}</span>
    </div>
  );
}
