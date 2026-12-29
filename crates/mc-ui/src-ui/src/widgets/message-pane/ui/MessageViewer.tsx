import { useEffect, useRef } from 'react';
import { RefreshCw, Paperclip } from 'lucide-react';
import { formatDate } from '@/shared/lib/utils';
import { useMessageBody, type MessageEnvelope } from '@/entities/message';
import {
  useSetFlags, useDeleteMessage, useMoveMessage, useArchiveMessages, useToggleStar, useSelectNeighbour,
} from '@/features/message-actions';
import { useMailboxes } from '@/entities/mailbox';
import { useSessionStore, mailboxKey } from '@/entities/session';
import { useComposeStore, type ComposeMode } from '@/features/compose-message';
import { useShortcuts } from '@/features/keyboard-shortcuts';
import { MessageLabels } from '@/features/manage-labels';
import { MessageTags } from '@/features/auto-label';
import { AttachmentList } from './AttachmentList';
import { EmailContent } from './EmailContent';
import { ContactHover } from './ContactHover';
import { ReaderToolbar, SenderAvatar } from './ReaderToolbar';
import { parseAddress } from '../lib/address';

interface MessageViewerProps {
  envelope: MessageEnvelope;
  /** The mailbox the message is listed in: every action acts from it. */
  mailboxId: string;
}

export function MessageViewer({ envelope, mailboxId }: MessageViewerProps) {
  const { data: body, isLoading } = useMessageBody(envelope.uid, mailboxId);
  const setFlags = useSetFlags();
  const deleteMsg = useDeleteMessage();
  const moveMsg = useMoveMessage();
  const archive = useArchiveMessages();
  const toggleStar = useToggleStar();
  const selectNeighbour = useSelectNeighbour();
  const selectedMailboxId = useSessionStore((s) => s.selectedMailboxId);
  const { accountId } = envelope;
  const openCompose = useComposeStore((s) => s.openCompose);
  const { data: mailboxes = [] } = useMailboxes(accountId);
  const mbKey = mailboxKey(accountId, mailboxId);

  // Auto-mark as read when opening an unread message.
  // Guard with a ref so switching between unread messages doesn't cause loops.
  const markedRef = useRef<string | null>(null);
  useEffect(() => {
    if (envelope.isRead) return; // already read — nothing to do
    if (markedRef.current === envelope.uid) return; // already fired for this message
    markedRef.current = envelope.uid;

    setFlags.mutate({
      messageId: envelope.uid,
      flagsToAdd: ['seen'],
      currentIsRead: false,
      mailboxKey: mbKey ?? undefined,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [envelope.uid]); // only fire when the selected message changes, not on isRead flip

  const isDraft = mailboxes.find((m) => m.id === mailboxId)?.kind === 'drafts';
  const open = (mode: ComposeMode) =>
    openCompose({ mode, messageId: envelope.uid, accountId });

  const spamMailbox = mailboxes.find((m) => m.kind === 'spam');

  const moveTo = (toMailboxId: string) => {
    // Hand the selection on before mutating: once the cache is invalidated the
    // list no longer knows what came after this message.
    selectNeighbour(envelope.uid);
    moveMsg.mutate({ messageId: envelope.uid, fromMailboxId: mailboxId, toMailboxId });
  };

  useShortcuts({
    reply: () => open('reply'),
    replyAll: () => open('replyAll'),
    forward: () => open('forward'),
  });

  const handleDelete = () => {
    selectNeighbour(envelope.uid);
    deleteMsg.mutate({ messageId: envelope.uid, mailboxId });
  };

  const handleToggleRead = () => {
    if (envelope.isRead) {
      setFlags.mutate({
        messageId: envelope.uid,
        flagsToRemove: ['seen'],
        currentIsRead: true,
        mailboxKey: mbKey ?? undefined,
      });
    } else {
      setFlags.mutate({
        messageId: envelope.uid,
        flagsToAdd: ['seen'],
        currentIsRead: false,
        mailboxKey: mbKey ?? undefined,
      });
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <ReaderToolbar
        isRead={envelope.isRead}
        isFlagged={envelope.isFlagged}
        onCompose={open}
        onEditDraft={isDraft ? () => open('draft') : undefined}
        onToggleRead={handleToggleRead}
        onArchive={() => {
          selectNeighbour(envelope.uid);
          archive.mutate([envelope.uid]);
        }}
        onDelete={handleDelete}
        onToggleStar={() => (envelope.isFlagged ? toggleStar.unstar(envelope.uid) : toggleStar.star(envelope.uid))}
        onSpam={spamMailbox ? () => moveTo(spamMailbox.id) : undefined}
        onDeletePermanently={() => {
          selectNeighbour(envelope.uid);
          deleteMsg.mutate({ messageId: envelope.uid, mailboxId, permanently: true });
        }}
      />

      <div className="border-b border-border px-6 py-4">
        <h1 className="mb-3 text-lg font-semibold leading-snug text-foreground">
          {envelope.subject || '(senza oggetto)'}
        </h1>
        <div className="flex items-start gap-3">
          <SenderAvatar name={envelope.fromName || envelope.fromEmail} />
          <div className="flex-1 min-w-0">
            <div className="flex items-baseline gap-2">
              <ContactHover name={envelope.fromName} email={envelope.fromEmail} accountId={accountId}>
                <span className="font-medium text-foreground">
                  {envelope.fromName || envelope.fromEmail}
                </span>
              </ContactHover>
              <span className="text-xs text-muted">&lt;{envelope.fromEmail}&gt;</span>
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
              <span>
                A:{' '}
                {envelope.toAddresses.map((raw, i) => {
                  const a = parseAddress(raw);
                  return (
                    <span key={raw}>
                      {i > 0 && ', '}
                      <ContactHover name={a.name} email={a.email} accountId={accountId}>
                        {a.name || a.email}
                      </ContactHover>
                    </span>
                  );
                })}
              </span>
              <span>·</span>
              <span>{formatDate(envelope.date)}</span>
              {envelope.hasAttachment && (
                <>
                  <span>·</span>
                  <Paperclip size={11} />
                  <span>Allegato</span>
                </>
              )}
            </div>
          </div>
        </div>
        {accountId && (
          <MessageLabels
            accountId={accountId}
            messageId={envelope.uid}
            mailboxIds={envelope.mailboxIds}
            tags={envelope.tags}
            viewedId={selectedMailboxId}
          />
        )}
        <MessageTags messageId={envelope.uid} accountId={accountId} />
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted">
            <RefreshCw size={14} className="animate-spin" />
            Caricamento messaggio…
          </div>
        ) : (
          <>
            <EmailContent htmlBody={body?.htmlBody} textBody={body?.textBody} />
            <AttachmentList messageId={envelope.uid} attachments={body?.attachments ?? []} />
          </>
        )}
      </div>
    </div>
  );
}
