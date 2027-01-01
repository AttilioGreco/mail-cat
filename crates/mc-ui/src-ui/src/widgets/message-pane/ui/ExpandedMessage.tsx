import type { ThreadMessage } from '@/entities/conversation';
import { useMessageBody } from '@/entities/message';
import { useSessionStore } from '@/entities/session';
import { MessageTags } from '@/features/auto-label';
import { formatDateTime, sourceMailbox } from '@/shared/lib/utils';
import { senderName } from '../lib/people';
import { AttachmentList } from './AttachmentList';
import { ContactHover } from './ContactHover';
import { EmailContent } from './EmailContent';
import { RecipientLine } from './RecipientLine';
import { SenderAvatar } from '@/shared/ui/sender-avatar';
import { useTranslation } from 'react-i18next';

interface ExpandedMessageProps {
  message: ThreadMessage;
  accountId: string;
  ownEmail: string | undefined;
  /** Found by the search, or the one opened among its context. */
  marked: boolean;
  /** Words of the search, to mark in the text. */
  words: readonly string[];
  /** Absent when the message is alone. */
  onCollapse?: () => void;
}

export function ExpandedMessage({ message, accountId, ownEmail, marked, words, onCollapse }: ExpandedMessageProps) {
  const { t } = useTranslation('message-pane');
  const selectedMailboxId = useSessionStore((s) => s.selectedMailboxId);
  // The thread brings the bodies already stored; this downloads a missing or cut one.
  const { data: body, isLoading, error } = useMessageBody(message.id, sourceMailbox(message.mailboxIds, selectedMailboxId));
  const { htmlBody, textBody } = body?.htmlBody || body?.textBody ? body : message;
  const name = senderName(message, ownEmail);
  const date = <time dateTime={message.date}>{formatDateTime(message.date)}</time>;

  return (
    <article className="relative pt-4 pb-6">
      {marked && <span className="absolute top-4 bottom-6 -left-4 w-[3px] rounded-full bg-accent" />}
      <header className="flex items-center gap-3">
        <SenderAvatar name={name} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm leading-5 font-semibold text-foreground" title={message.fromEmail}>
            <ContactHover name={message.fromName ?? ''} email={message.fromEmail} accountId={accountId}>
              {name}
            </ContactHover>
          </p>
          <RecipientLine message={message} ownEmail={ownEmail} accountId={accountId} />
        </div>
        {onCollapse ? (
          <button
            type="button"
            aria-expanded
            title={t('message.collapse')}
            onClick={onCollapse}
            className="shrink-0 self-stretch text-xs text-muted-foreground hover:text-foreground"
          >
            {date}
          </button>
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground">{date}</span>
        )}
      </header>

      <div className="@[640px]:ml-12">
        <MessageTags messageId={message.id} accountId={accountId} />
        <div className="mt-3">
          {htmlBody || textBody ? (
            <EmailContent htmlBody={htmlBody} textBody={textBody} words={words} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {isLoading ? t('message.loading') : error ? t('message.downloadFailed') : t('message.noText')}
            </p>
          )}
        </div>
        <AttachmentList messageId={message.id} attachments={body?.attachments ?? message.attachments} />
      </div>
    </article>
  );
}
