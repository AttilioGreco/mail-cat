import { useEffect, useRef, useState } from 'react';
import { useAccounts } from '@/entities/account';
import { useThread, type ThreadMessage } from '@/entities/conversation';
import { useMailboxes } from '@/entities/mailbox';
import { useSessionStore } from '@/entities/session';
import { useShortcuts } from '@/features/keyboard-shortcuts';
import { LabelMenuItems, MessageLabels } from '@/features/manage-labels';
import { ContextMenu } from '@/shared/ui/ContextMenu';
import { useOpenMail } from '../model/useOpenMail';
import { useReaderActions } from '../model/useReaderActions';
import { CollapsedMessage } from './CollapsedMessage';
import { ContextBar } from './ContextBar';
import { ExpandedMessage } from './ExpandedMessage';
import { FoundControl } from './FoundControl';
import { QuickReply } from './QuickReply';
import { ReaderToolbar } from './ReaderToolbar';

/** The one reader, for a message and for a conversation. */
export function Reader({ openId }: { openId: string }) {
  const accountId = useSessionStore((s) => s.selectedAccountId);
  const { data: thread, isLoading } = useThread(openId);
  if (isLoading) return <Notice text="Caricamento…" />;
  if (!accountId || !thread?.length) return <Notice text="Impossibile aprire la mail." />;
  return <OpenMail accountId={accountId} openId={openId} thread={thread} />;
}

function Notice({ text }: { text: string }) {
  return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">{text}</div>;
}

interface OpenMailProps {
  accountId: string;
  openId: string;
  thread: ThreadMessage[];
}

function OpenMail({ accountId, openId, thread }: OpenMailProps) {
  const { conversationMode, selectedMailboxId } = useSessionStore();
  const { data: accounts = [] } = useAccounts();
  const { data: mailboxes = [] } = useMailboxes(accountId);
  const ownEmail = accounts.find((a) => a.id === accountId)?.email;
  const { focus, own, foundIds, words, isSearching } = useOpenMail(thread, openId, mailboxes);
  const actions = useReaderActions({ accountId, openId, thread, own, focus, mailboxes, isSearching });
  const isDraft = mailboxes.some((m) => m.kind === 'drafts' && focus.mailboxIds.includes(m.id));

  const [expandedIds, setExpandedIds] = useState(() => new Set([focus.id]));
  const [contextShown, setContextShown] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; message: ThreadMessage } | null>(null);
  const shown = conversationMode || contextShown ? thread : [focus];

  const elements = useRef(new Map<string, HTMLElement>());
  const reveal = (id: string) => elements.current.get(id)?.scrollIntoView({ block: 'start' });

  const expand = (message: ThreadMessage) => {
    setExpandedIds((ids) => new Set(ids).add(message.id));
    actions.markRead(message);
  };
  const collapse = (id: string) => setExpandedIds((ids) => new Set([...ids].filter((x) => x !== id)));

  // Once per mail opened: marking it unread again must hold while it is open.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    actions.markRead(focus);
    if (shown[0].id !== focus.id) reveal(focus.id);
  });

  // In the message list the other keys belong to the list, which knows the
  // rows; a conversation's messages are known here. Never both: two
  // registrations of the same chord would collide.
  useShortcuts({
    reply: () => actions.compose('reply'),
    replyAll: () => actions.compose('replyAll'),
    forward: () => actions.compose('forward'),
    ...(conversationMode && {
      archiveMessage: actions.archive,
      deleteMessage: actions.trash,
      deletePermanently: actions.deletePermanently,
      labelMessage: actions.label,
      markSpam: actions.markSpam,
      toggleRead: actions.toggleRead,
      toggleFlag: actions.toggleStar,
    }),
  });

  const menuAction = (label: string, action: (message: ThreadMessage) => void) =>
    menu && (
      <button
        type="button"
        onClick={() => {
          action(menu.message);
          setMenu(null);
        }}
        className="block w-full px-3 py-2 text-left text-sm text-foreground hover:bg-surface-hover"
      >
        {label}
      </button>
    );

  return (
    <>
      <div className="@container flex h-full min-h-0 flex-col bg-background">
        <ReaderToolbar actions={actions} isDraft={isDraft} />

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pt-5 pb-6 *:shrink-0 @[640px]:px-10 @[640px]:pt-[26px]">
          <h1 className="text-2xl leading-9 font-semibold break-words text-foreground">
            {focus.subject || '(senza oggetto)'}
          </h1>
          <div className="mt-2 flex min-h-5 items-center justify-between gap-3">
            <MessageLabels
              accountId={accountId}
              messageId={focus.id}
              mailboxIds={focus.mailboxIds}
              tags={focus.tags}
              viewedId={selectedMailboxId}
            />
            {foundIds.length > 1 && (
              <FoundControl
                foundIds={foundIds}
                total={thread.length}
                startId={focus.id}
                onGo={(id) => {
                  const message = thread.find((m) => m.id === id);
                  if (message) expand(message);
                  // The message takes its full height only once it is drawn.
                  requestAnimationFrame(() => reveal(id));
                }}
              />
            )}
          </div>

          <div className={expandedIds.has(shown[0].id) ? 'mt-1' : 'mt-3'}>
            {shown.map((message, i) => (
              <div
                key={message.id}
                ref={(el) => {
                  if (el) elements.current.set(message.id, el);
                  else elements.current.delete(message.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ x: e.clientX, y: e.clientY, message });
                }}
                className={i < shown.length - 1 ? 'border-b border-border' : undefined}
              >
                {expandedIds.has(message.id) ? (
                  <ExpandedMessage
                    message={message}
                    accountId={accountId}
                    ownEmail={ownEmail}
                    words={words}
                    marked={foundIds.includes(message.id) || (contextShown && message.id === focus.id)}
                    onCollapse={shown.length > 1 ? () => collapse(message.id) : undefined}
                  />
                ) : (
                  <CollapsedMessage message={message} ownEmail={ownEmail} words={words} onExpand={() => expand(message)} />
                )}
              </div>
            ))}
          </div>

          {!conversationMode && thread.length > 1 && (
            <ContextBar count={thread.length} shown={contextShown} onToggle={() => setContextShown(!contextShown)} />
          )}
        </div>

        {!isDraft && <QuickReply message={focus} ownEmail={ownEmail} onCompose={actions.compose} />}
      </div>

      {/* Outside the container, which would become the origin of its fixed position. */}
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <LabelMenuItems
            accountId={accountId}
            messages={[menu.message]}
            senderEmail={menu.message.fromEmail}
            onDone={() => setMenu(null)}
          />
          {menuAction('Rispondi', (m) => actions.compose('reply', m))}
          {menuAction('Inoltra', (m) => actions.compose('forward', m))}
          {menuAction('Sposta nel cestino', actions.trashOne)}
        </ContextMenu>
      )}
    </>
  );
}
