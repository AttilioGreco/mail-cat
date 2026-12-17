import { useEffect, useRef, useState } from 'react';
import { List, useListRef, type RowComponentProps } from 'react-window';
import { Archive, CalendarDays, RefreshCw, Inbox, MailOpen, MessageSquare, List as ListIcon, SearchX, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useSessionStore, mailboxKey } from '@/entities/session';
import { useMessages, MessageRow, type MessageEnvelope } from '@/entities/message';
import { useAccounts } from '@/entities/account';
import { useAgendaPane } from '@/entities/calendar';
import { useMailboxes, useLabelColors, labelChips, type Mailbox } from '@/entities/mailbox';
import { useConversations, ConversationRow, type ConversationSummary } from '@/entities/conversation';
import { useMailboxWatcher } from '@/features/watch-mailbox';
import { SearchBar, useSearchMessages, useSearchStore } from '@/features/search-messages';
import { useShortcuts } from '@/features/keyboard-shortcuts';
import { useComposeStore } from '@/features/compose-message';
import { LabelMenuItems, useLabelDialogs, type LabelTarget } from '@/features/manage-labels';
import { ContextMenu } from '@/shared/ui/ContextMenu';
import { sourceMailbox } from '@/shared/lib/utils';
import { useHotkey } from '@tanstack/react-hotkeys';
import {
  useMarkAsRead,
  useMarkAsUnread,
  useToggleStar,
  useDeleteMessage,
  useMoveMessage,
  useArchiveMessages,
  useMarkMailboxRead,
  useSelectNeighbour,
  useDeleteMessages,
  useTrashThreads,
} from '@/features/message-actions';

const MESSAGE_ROW_HEIGHT = 76;
/** Room for the chip line under the subject. */
const LABEL_ROW_EXTRA = 20;
const SNIPPET_ROW_EXTRA = 20;
const CONV_ROW_HEIGHT = 64;

export function MessageList() {
  const agendaOpen = useAgendaPane((s) => s.open);
  const toggleAgenda = useAgendaPane((s) => s.toggle);
  const {
    selectedAccountId, selectedMailboxId,
    selectedMessageId, selectMessage, selectMailbox,
    selectedMessageIds, toggleMessageInSelection, selectMessageRange,
    selectedThreadMessageId, selectThread,
    selectedThreadIds, toggleThreadInSelection, selectThreadRange,
    conversationMode, setConversationMode,
    showUnreadOnly, toggleUnreadOnly,
  } = useSessionStore();
  const searchQuery = useSearchStore((s) => s.searchQuery);
  const requestSearchFocus = useSearchStore((s) => s.requestFocus);
  const isSearching = searchQuery !== null && searchQuery.trim().length > 0;
  const showConversations = conversationMode && !isSearching;
  const { data: hits = [], isLoading: searchLoading, error: searchError } = useSearchMessages(searchQuery, selectedAccountId);

  const { data: mailboxes = [] } = useMailboxes(selectedAccountId);
  const colors = useLabelColors(selectedAccountId);
  const { data: accounts = [] } = useAccounts();
  const showLabels = accounts.find((a) => a.id === selectedAccountId)?.mailboxModel === 'labels';
  const selectedMailbox = mailboxes.find((m) => m.id === selectedMailboxId) ?? null;
  const openCompose = useComposeStore((s) => s.openCompose);
  // Apple Mail: opening a draft resumes editing it rather than reading it.
  const openDraft = !isSearching && selectedMailbox?.kind === 'drafts'
    ? (messageId: string) => openCompose({ mode: 'draft', messageId, accountId: selectedAccountId })
    : undefined;

  const key = mailboxKey(selectedAccountId, selectedMailboxId);

  // Real-time IMAP IDLE push → auto-invalidates query cache on new/changed messages
  useMailboxWatcher(selectedMailboxId, key, selectedAccountId);

  const { data: rawMessages = [], isLoading: messagesLoading } = useMessages(conversationMode ? null : key);
  const { data: rawConversations = [], isLoading: convsLoading } = useConversations(
    conversationMode && selectedAccountId ? selectedAccountId : null,
    selectedMailboxId
  );

  const allMessages = isSearching ? hits.flatMap((hit) => hit.message ? [hit.message] : []) : rawMessages;
  const unreadMessages = allMessages.filter((m) => !m.isRead);
  const messages = showUnreadOnly ? unreadMessages : allMessages;
  const snippets = isSearching ? new Map(hits.map((hit) => [hit.messageId, hit.snippet])) : undefined;
  // A thread counts as unread while any message in it is unread — same rule the
  // unread badge already uses.
  const conversations = showUnreadOnly
    ? rawConversations.filter((c) => c.unreadCount > 0)
    : rawConversations;
  const isLoading = isSearching ? searchLoading : conversationMode ? convsLoading : messagesLoading;

  const unreadCount = showConversations
    ? rawConversations.filter((c) => c.unreadCount > 0).length
    : unreadMessages.length;

  const hasContent = isSearching || selectedAccountId || selectedMailbox;
  const messageListRef = useListRef(null);

  // ── Keyboard shortcuts ────────────────────────────────────────────────
  // Bound here because this is where the ordered list and the selection live.
  const markAsRead = useMarkAsRead();
  const markAsUnread = useMarkAsUnread();
  const toggleStar = useToggleStar();
  const deleteMessage = useDeleteMessage();
  const moveMessage = useMoveMessage();
  const archiveMessages = useArchiveMessages();
  const markFolderRead = useMarkMailboxRead();
  const selectNeighbour = useSelectNeighbour();
  const deleteMany = useDeleteMessages();
  const trashThreads = useTrashThreads();

  const selected = messages.find((m) => m.uid === selectedMessageId) ?? null;
  const selectedSource = isSearching && selected ? sourceMailbox(selected.mailboxIds, selectedMailboxId) : selectedMailboxId;
  const openLabelPicker = useLabelDialogs((s) => s.openPicker);
  const [menu, setMenu] = useState<{ x: number; y: number; ids: string[] } | null>(null);

  // ── Multi-selection ───────────────────────────────────────────────────
  // Shift-click spans from the last row clicked without Shift, so a second
  // Shift-click re-spans from the same row instead of from the previous end.
  const anchorRef = useRef<string | null>(null);

  // The modifiers as the keyboard last reported them, in case a mouse event
  // comes through without them: the row listens on mousedown because
  // WebKitGTK fires no click at all for a Ctrl-click.
  const heldRef = useRef({ ctrl: false, shift: false });
  useEffect(() => {
    const track = (e: KeyboardEvent) => {
      heldRef.current = { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey };
    };
    const release = () => {
      heldRef.current = { ctrl: false, shift: false };
    };
    window.addEventListener('keydown', track);
    window.addEventListener('keyup', track);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', track);
      window.removeEventListener('keyup', track);
      window.removeEventListener('blur', release);
    };
  }, []);

  const rowIds = showConversations
    ? conversations.map((c) => c.sampleMessageId)
    : messages.map((m) => m.uid);
  const openId = conversationMode ? selectedThreadMessageId : selectedMessageId;
  const multiIds = conversationMode ? selectedThreadIds : selectedMessageIds;
  const openRow = conversationMode ? selectThread : selectMessage;

  const clickRow = (id: string, e: React.MouseEvent | React.KeyboardEvent) => {
    const ctrl = e.ctrlKey || e.metaKey || heldRef.current.ctrl;
    const shift = e.shiftKey || heldRef.current.shift;
    if (shift) {
      const from = rowIds.indexOf(anchorRef.current ?? openId ?? '');
      const to = rowIds.indexOf(id);
      if (from !== -1 && to !== -1) {
        const range = rowIds.slice(Math.min(from, to), Math.max(from, to) + 1);
        if (conversationMode) selectThreadRange(range, id);
        else selectMessageRange(range, id);
        return;
      }
    }
    anchorRef.current = id;
    if (!ctrl) openRow(id);
    else if (conversationMode) toggleThreadInSelection(id);
    else toggleMessageInSelection(id);
  };

  /** Trash every selected row in one round trip, then open the first row
   *  below the selection (or above it, when the selection reached the end). */
  const trashSelection = (permanently = false) => {
    if (!isSearching && !selectedMailboxId) return;
    const gone = new Set(multiIds);
    const last = rowIds.reduce((at, id, i) => (gone.has(id) ? i : at), -1);
    const next =
      rowIds.slice(last + 1).find((id) => !gone.has(id)) ??
      rowIds.slice(0, last).reverse().find((id) => !gone.has(id));
    openRow(next ?? null);
    const done = showConversations
      ? trashThreads.trash([...gone], permanently)
      : deleteMany.mutateAsync({
          messages: isSearching
            ? messages.filter((m) => gone.has(m.uid)).map((m) => ({ messageId: m.uid, mailboxId: sourceMailbox(m.mailboxIds, selectedMailboxId) }))
            : [...gone].map((messageId) => ({ messageId, mailboxId: selectedMailboxId! })),
          permanently,
        });
    done.then(
      ([, failed]) => {
        if (failed > 0) toast.error(`${failed} messaggi non eliminati`);
      },
      (e) => toast.error(`Eliminazione non riuscita: ${String(e)}`),
    );
  };
  const multiSelected = multiIds.length > 1;

  const trashAllResults = () => {
    if (!window.confirm(`Sposti nel cestino ${messages.length} messaggi?`)) return;
    if (rowIds.includes(openId ?? '')) openRow(null);
    deleteMany.mutate({
      messages: messages.map((m) => ({ messageId: m.uid, mailboxId: sourceMailbox(m.mailboxIds, selectedMailboxId) })),
    }, {
      onSuccess: ([succeeded, failed]) => {
        if (failed === 0) toast.success(`${succeeded} messaggi spostati nel cestino`);
        else toast.error(`${succeeded} spostati, ${failed} non trovati (indice non allineato)`);
      },
      onError: (e) => toast.error(`Errore: ${String(e)}`),
    });
  };

  /** Right-click acts on the whole selection when the row belongs to it, else on that row alone. */
  const openMenu = (id: string, x: number, y: number) => {
    const inSelection = multiSelected && multiIds.includes(id);
    if (!inSelection) openRow(id);
    setMenu({ x, y, ids: inSelection ? multiIds : [id] });
  };
  const menuMessages = messages.filter((m) => menu?.ids.includes(m.uid));
  const menuAccountId = menuMessages[0]?.accountId;
  const labelTargets = (list: MessageEnvelope[]): LabelTarget[] => list.map((m) => ({ id: m.uid, mailboxIds: m.mailboxIds, tags: m.tags }));
  const confirmPermanent = () => {
    if (window.confirm(`Elimini definitivamente ${multiIds.length} ${showConversations ? 'conversazioni' : 'messaggi'}?`)) {
      trashSelection(true);
    }
  };

  /** Move the selection by `delta`, clamped, starting from the top when nothing
   *  is selected. Works on threads too when the list is in conversation mode. */
  const step = (delta: number) => {
    if (rowIds.length === 0) return;
    const at = rowIds.indexOf(openId ?? '');
    const next = at === -1 ? 0 : Math.min(rowIds.length - 1, Math.max(0, at + delta));
    openRow(rowIds[next]);
    if (isSearching) messageListRef.current?.scrollToRow({ index: next, align: 'auto' });
  };

  /** Move the selection to the next/previous unread message. */
  const stepUnread = (delta: number) => {
    if (showConversations || messages.length === 0) return;
    const from = rowIds.indexOf(openId ?? '');
    // Scan outward from the current position, wrapping is deliberately not done:
    // running off the end should stop, not silently jump back to the top.
    for (let i = from + delta; i >= 0 && i < messages.length; i += delta) {
      if (!messages[i].isRead) {
        openRow(messages[i].uid);
        if (isSearching) messageListRef.current?.scrollToRow({ index: i, align: 'auto' });
        return;
      }
    }
  };

  /** Jump to a folder by special-use type — names are localized, types are not. */
  const goToKind = (kind: Mailbox['kind']) => {
    const target = mailboxes.find((m) => m.kind === kind);
    if (target) selectMailbox(target.id);
  };

  useHotkey('Enter', () => {
    if (selectedMessageId) openDraft?.(selectedMessageId);
  }, { enabled: !!openDraft && !conversationMode });

  useShortcuts({
    nextMessage: () => step(1),
    prevMessage: () => step(-1),
    nextUnread: () => stepUnread(1),
    prevUnread: () => stepUnread(-1),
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
    // Message-scoped keys are left unbound in conversation mode: ThreadView
    // registers them there, on the whole thread, and two registrations of the
    // same chord would collide.
    toggleRead: conversationMode ? undefined : () => {
      if (!selected) return;
      const sourceKey = mailboxKey(selected.accountId, selectedSource) ?? undefined;
      if (selected.isRead) markAsUnread.mutate(selected.uid, sourceKey);
      else markAsRead.mutate(selected.uid, sourceKey);
    },
    toggleFlag: conversationMode ? undefined : () => {
      if (!selected) return;
      if (selected.isFlagged) toggleStar.unstar(selected.uid);
      else toggleStar.star(selected.uid);
    },
    // These four take the message out of the list, so each hands the selection
    // on to the next row first — `messages` (not the cache) because it is the
    // filtered list the user is actually looking at.
    // In conversation mode ThreadView owns these keys for the open thread and
    // leaves them unbound while several threads are selected.
    deleteMessage: multiSelected ? () => trashSelection() : conversationMode ? undefined : () => {
      if (!selected || !selectedSource) return;
      selectNeighbour(selected.uid, messages);
      deleteMessage.mutate({ messageId: selected.uid, mailboxId: selectedSource });
    },
    deletePermanently: multiSelected ? confirmPermanent : conversationMode ? undefined : () => {
      if (!selected || !selectedSource) return;
      selectNeighbour(selected.uid, messages);
      deleteMessage.mutate({ messageId: selected.uid, mailboxId: selectedSource, permanently: true });
    },
    markSpam: conversationMode ? undefined : () => {
      const spam = mailboxes.find((m) => m.kind === 'spam');
      if (!selected || !spam || !selectedSource) return;
      selectNeighbour(selected.uid, messages);
      moveMessage.mutate({ messageId: selected.uid, fromMailboxId: selectedSource, toMailboxId: spam.id });
    },
    labelMessage: conversationMode || !selectedAccountId ? undefined : () => {
      const targets = multiSelected ? messages.filter((m) => multiIds.includes(m.uid)) : selected ? [selected] : [];
      openLabelPicker(selectedAccountId, labelTargets(targets));
    },
    archiveMessage: conversationMode ? undefined : () => {
      if (!selected) return;
      selectNeighbour(selected.uid, messages);
      archiveMessages.mutate([selected.uid]);
    },
  });

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          <SearchBar />
        </div>
        <button
          type="button"
          title="Agenda"
          aria-label="Mostra o nascondi l'agenda"
          aria-pressed={agendaOpen}
          onClick={toggleAgenda}
          className={`rounded p-1.5 transition-colors hover:bg-accent ${agendaOpen ? 'text-foreground' : 'text-muted hover:text-foreground'}`}
        >
          <CalendarDays size={15} />
        </button>
      </div>

      {/* Toolbar */}
      {multiSelected ? (
        <div className="flex items-center justify-between border-b border-border px-3 py-1.5 gap-2">
          <span className="text-sm font-semibold text-foreground truncate">
            {multiIds.length} {showConversations ? 'conversazioni' : 'messaggi'} selezionati
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => trashSelection()}
              disabled={deleteMany.isPending || trashThreads.isPending}
              title="Sposta nel cestino (Canc)"
              className="flex items-center gap-1 rounded px-2 py-0.5 text-xs text-foreground hover:bg-accent transition-colors disabled:opacity-50"
            >
              <Trash2 size={12} />
              Cestina
            </button>
            <button
              onClick={() => openRow(openId)}
              title="Annulla selezione"
              className="flex items-center rounded p-1 text-muted hover:text-foreground hover:bg-accent transition-colors"
            >
              <X size={12} />
            </button>
          </div>
        </div>
      ) : hasContent && (
        <div className="flex items-center justify-between border-b border-border px-3 py-1.5 gap-2">
          <span className="text-sm font-semibold text-foreground truncate">
            {isSearching ? 'Search results' : selectedMailbox?.name ?? selectedMailbox?.displayPath ?? (conversationMode ? 'Conversations' : 'Messages')}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {/* Conversation / Message toggle */}
            <button
              onClick={() => setConversationMode(!conversationMode)}
              title={conversationMode ? 'Switch to message list' : 'Switch to conversation view'}
              className="flex items-center gap-1 rounded px-2 py-0.5 text-xs text-muted hover:text-foreground hover:bg-accent transition-colors"
            >
              {conversationMode ? <ListIcon size={12} /> : <MessageSquare size={12} />}
              {conversationMode ? 'Msgs' : 'Threads'}
            </button>

            <button
              onClick={toggleUnreadOnly}
              title={showUnreadOnly ? 'Show all' : 'Show unread only'}
              className={[
                'flex items-center gap-1 rounded px-2 py-0.5 text-xs transition-colors',
                showUnreadOnly
                  ? 'bg-primary text-primary-foreground'
                  : unreadCount > 0
                    ? 'text-foreground hover:bg-accent'
                    : 'text-muted hover:text-foreground hover:bg-accent',
              ].join(' ')}
            >
              <MailOpen size={12} />
              {unreadCount > 0 ? `${unreadCount}` : '0'}
            </button>

            {isSearching && messages.length > 0 && (
              <button
                onClick={trashAllResults}
                disabled={deleteMany.isPending}
                title={`Sposta nel cestino tutti i ${messages.length} risultati mostrati`}
                className="flex items-center gap-1 rounded px-2 py-0.5 text-xs text-muted transition-colors hover:bg-accent hover:text-destructive disabled:opacity-50"
              >
                <Trash2 size={12} />
                Cestina tutti
              </button>
            )}
            <span className="text-xs text-muted">{rowIds.length}</span>
          </div>
        </div>
      )}

      {!hasContent ? (
        <EmptyState icon={<Inbox size={32} className="text-muted" />} text="Select an account" />
      ) : isLoading ? (
        <EmptyState
          icon={<RefreshCw size={20} className="animate-spin text-muted" />}
          text={isSearching ? 'Searching…' : 'Loading…'}
        />
      ) : isSearching && searchError ? (
        <EmptyState icon={<SearchX size={32} className="text-muted" />} text={String(searchError)} />
      ) : showConversations ? (
        conversations.length === 0 ? (
          <EmptyState
            icon={<MessageSquare size={32} className="text-muted" />}
            text={showUnreadOnly ? 'No unread conversations' : 'No conversations'}
          />
        ) : (
          <div className="flex-1 overflow-hidden">
            <List
              style={{ height: '100%', width: '100%' }}
              rowComponent={ConvRow}
              rowCount={conversations.length}
              rowHeight={CONV_ROW_HEIGHT}
              rowProps={{ conversations, selectedThreadMessageId, selectedThreadIds, clickRow }}
            />
          </div>
        )
      ) : (
        messages.length === 0 ? (
          <EmptyState
            icon={isSearching ? <SearchX size={32} className="text-muted" /> : <Inbox size={32} className="text-muted" />}
            text={isSearching
              ? `No ${showUnreadOnly ? 'unread ' : ''}results for “${searchQuery}”`
              : showUnreadOnly ? 'No unread messages' : 'No messages'}
          />
        ) : (
          <div className="flex-1 overflow-hidden">
            <List
              key={isSearching ? searchQuery : null}
              listRef={messageListRef}
              style={{ height: '100%', width: '100%' }}
              rowComponent={MsgRow}
              rowCount={messages.length}
              rowHeight={isSearching
                ? (index) => MESSAGE_ROW_HEIGHT
                  + (showLabels || messages[index].tags.length ? LABEL_ROW_EXTRA : 0)
                  + (snippets?.get(messages[index].uid) ? SNIPPET_ROW_EXTRA : 0)
                : MESSAGE_ROW_HEIGHT + (showLabels ? LABEL_ROW_EXTRA : 0)}
              rowProps={{ messages, openId, multiIds, clickRow, openMenu, openDraft, mailboxes: showLabels ? mailboxes : null, colors, viewedId: isSearching ? null : selectedMailboxId, snippets }}
            />
          </div>
        )
      )}
      {menu && menuMessages.length > 0 && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {menuAccountId && menuMessages.every((m) => m.accountId === menuAccountId) && (
            <LabelMenuItems
              accountId={menuAccountId}
              messages={labelTargets(menuMessages)}
              senderEmail={menuMessages.length === 1 ? menuMessages[0].fromEmail : undefined}
              onDone={() => setMenu(null)}
            />
          )}
          <button type="button" className={MENU_ITEM} onClick={() => {
            archiveMessages.mutate(menu.ids);
            setMenu(null);
          }}>
            <Archive size={14} className="shrink-0" />
            Archivia
          </button>
          <button type="button" className={MENU_ITEM} onClick={() => {
            const allRead = menuMessages.every((m) => m.isRead);
            for (const m of menuMessages) {
              const from = isSearching ? sourceMailbox(m.mailboxIds, selectedMailboxId) : selectedMailboxId;
              (allRead ? markAsUnread : markAsRead).mutate(m.uid, mailboxKey(m.accountId, from) ?? undefined);
            }
            setMenu(null);
          }}>
            <MailOpen size={14} className="shrink-0" />
            {menuMessages.every((m) => m.isRead) ? 'Segna come non letto' : 'Segna come letto'}
          </button>
        </ContextMenu>
      )}
    </div>
  );
}

const MENU_ITEM =
  'flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-surface-hover';

// ── Conversation virtual row ──────────────────────────────────────────────────

interface ConvRowData {
  conversations: ConversationSummary[];
  selectedThreadMessageId: string | null;
  selectedThreadIds: string[];
  clickRow: (id: string, e: React.MouseEvent | React.KeyboardEvent) => void;
}

function ConvRow({ index, style, conversations, selectedThreadMessageId, selectedThreadIds, clickRow }: RowComponentProps<ConvRowData>) {
  const conv = conversations[index];
  return (
    <div style={style}>
      <ConversationRow
        conversation={conv}
        isSelected={selectedThreadMessageId === conv.sampleMessageId || selectedThreadIds.includes(conv.sampleMessageId)}
        onSelect={(e) => clickRow(conv.sampleMessageId, e)}
      />
    </div>
  );
}

// ── Message virtual row ───────────────────────────────────────────────────────

interface MsgRowData {
  messages: MessageEnvelope[];
  openId: string | null;
  multiIds: string[];
  clickRow: (id: string, e: React.MouseEvent | React.KeyboardEvent) => void;
  openMenu: (id: string, x: number, y: number) => void;
  openDraft?: (id: string) => void;
  /** Set on Labels accounts only. */
  mailboxes: Mailbox[] | null;
  colors: Readonly<Record<string, string>>;
  viewedId: string | null;
  snippets?: ReadonlyMap<string, string | null>;
}

function MsgRow({ index, style, messages, openId, multiIds, clickRow, openMenu, openDraft, mailboxes, colors, viewedId, snippets }: RowComponentProps<MsgRowData>) {
  const message = messages[index];
  const snippet = snippets?.get(message.uid);
  return (
    <MessageRow
      message={message}
      isSelected={openId === message.uid || multiIds.includes(message.uid)}
      onSelect={(e) => clickRow(message.uid, e)}
      onOpen={openDraft && (() => openDraft(message.uid))}
      onContextMenu={(x, y) => openMenu(message.uid, x, y)}
      labels={mailboxes ? labelChips(mailboxes, message.mailboxIds, viewedId, colors) : undefined}
      preview={snippet && (
        <p
          className="truncate text-xs text-muted [&_b]:font-semibold [&_b]:text-accent"
          dangerouslySetInnerHTML={{ __html: snippet }}
        />
      )}
      tabIndex={snippets ? 0 : undefined}
      style={style}
    />
  );
}

function EmptyState({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
      {icon}
      <span className="text-sm">{text}</span>
    </div>
  );
}
