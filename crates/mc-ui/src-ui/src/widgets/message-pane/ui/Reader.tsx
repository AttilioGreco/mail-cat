import { useEffect, useRef, useState } from 'react';
import { useAccounts } from '@/entities/account';
import { useThread, type ThreadMessage } from '@/entities/conversation';
import { useMailboxes } from '@/entities/mailbox';
import { useSessionStore } from '@/entities/session';
import { ComposeSlot, isReply, useComposeStore } from '@/features/compose-message';
import { useShortcuts } from '@/features/keyboard-shortcuts';
import { LabelMenuItems, MessageLabels } from '@/features/manage-labels';
import { cn } from '@/shared/lib/utils';
import { ContextMenu } from '@/shared/ui/ContextMenu';
import { useOpenMail } from '../model/useOpenMail';
import { useReaderActions } from '../model/useReaderActions';
import { CollapsedMessage } from './CollapsedMessage';
import { ContextBar } from './ContextBar';
import { ExpandedMessage } from './ExpandedMessage';
import { FoundControl } from './FoundControl';
import { QuickReply } from './QuickReply';
import { ReaderToolbar } from './ReaderToolbar';
import { useTranslation } from 'react-i18next';

/** The one reader, for a message and for a conversation. */
export function Reader({ openId }: { openId: string }) {
  const { t } = useTranslation(['message-pane', 'common']);
  const accountId = useSessionStore((s) => s.selectedAccountId);
  const { data: thread, isLoading } = useThread(openId);
  if (isLoading) return <Notice text={t('common:loading')} />;
  if (!accountId || !thread?.length) return <Notice text={t('openFailed')} />;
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
  const { t } = useTranslation(['message-pane', 'common']);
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

  // The mail being answered stays above the answer. In the message view only
  // when it is the open one, or in sight with it: the actions are about that.
  const answeredId = useComposeStore((s) =>
    s.request && !s.inPane && isReply(s.request.mode) ? s.request.messageId : null);
  const answered = conversationMode || contextShown || answeredId === openId
    ? thread.find((m) => m.id === answeredId)
    : undefined;
  const [earlierShown, setEarlierShown] = useState(false);
  // Where the window is too low for both, the answer has the room until asked otherwise.
  const [mailShown, setMailShown] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    page.current?.scrollTo(0, 0);
  }, [answered?.id]);
  const shown = answered
    ? (earlierShown || (!conversationMode && answered.id !== openId) ? thread : [answered])
    : (conversationMode || contextShown ? thread : [focus]);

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
        {!answered && <ReaderToolbar actions={actions} isDraft={isDraft} />}

        <div
          ref={page}
          className={cn(
            'flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pt-5 pb-6 *:shrink-0 @[640px]:px-10 @[640px]:pt-[26px]',
            answered && '[@media(max-height:700px)]:pt-4',
          )}
        >
          <div className={cn('flex items-center justify-between gap-4', answered && 'border-b border-border pb-3')}>
            <h1 className={cn('min-w-0 font-semibold text-foreground', answered ? 'truncate text-xl leading-7' : 'text-2xl leading-9 break-words')}>
              {focus.subject || t('common:noSubject')}
            </h1>
            {answered && (
              <button
                type="button"
                onClick={() => setMailShown(!mailShown)}
                className="hidden shrink-0 text-xs font-medium text-accent hover:underline [@media(max-height:700px)]:block"
              >
                {mailShown ? t('mail.shrink') : t('mail.show')}
              </button>
            )}
            {answered && thread.length > 1 && (
              <button
                type="button"
                onClick={() => setEarlierShown(!earlierShown)}
                className={cn(
                  'shrink-0 text-xs font-medium text-accent hover:underline',
                  !mailShown && '[@media(max-height:700px)]:hidden',
                )}
              >
                {earlierShown ? t('context.showOne') : t('others', { count: thread.length - 1 })}
              </button>
            )}
          </div>
          <div className={cn('mt-2 flex min-h-5 items-center justify-between gap-3', answered && 'hidden')}>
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

          <div className={answered || expandedIds.has(shown[0].id) ? 'mt-1' : 'mt-3'}>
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
                {message.id === answered?.id || expandedIds.has(message.id) ? (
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

          {!answered && !conversationMode && thread.length > 1 && (
            <ContextBar count={thread.length} shown={contextShown} onToggle={() => setContextShown(!contextShown)} />
          )}
        </div>

        {answered && (
          <ComposeSlot
            className={cn(
              'mx-2 mb-2 h-[566px] max-h-[63%] shrink-0 overflow-hidden rounded-2xl border border-muted-foreground/60 bg-surface-hover @[640px]:mx-6 @[640px]:mb-6 [@media(max-height:700px)]:mb-2!',
              !mailShown && '[@media(max-height:700px)]:max-h-[87%]',
            )}
          />
        )}
        {!answered && !isDraft && <QuickReply message={focus} ownEmail={ownEmail} onCompose={actions.compose} />}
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
          {menuAction(t('common:reply'), (m) => actions.compose('reply', m))}
          {menuAction(t('common:forward'), (m) => actions.compose('forward', m))}
          {menuAction(t('common:moveToTrash'), actions.trashOne)}
        </ContextMenu>
      )}
    </>
  );
}
