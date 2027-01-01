import { useMemo } from 'react';
import type { ThreadMessage } from '@/entities/conversation';
import { cn, formatDateTime } from '@/shared/lib/utils';
import { Highlight } from '@/shared/ui/highlight';
import { senderName } from '../lib/people';
import { previewOf } from '../lib/preview';
import { SenderAvatar } from '@/shared/ui/sender-avatar';
import { useTranslation } from 'react-i18next';

interface CollapsedMessageProps {
  message: ThreadMessage;
  ownEmail: string | undefined;
  /** Words of the search, to mark in the preview. */
  words: readonly string[];
  onExpand: () => void;
}

export function CollapsedMessage({ message, ownEmail, words, onExpand }: CollapsedMessageProps) {
  const { t } = useTranslation('message-pane');
  const name = senderName(message, ownEmail);
  const preview = useMemo(() => previewOf(message), [message]);
  return (
    <button
      type="button"
      aria-expanded={false}
      onClick={onExpand}
      className="flex h-12 w-full items-center gap-3 text-left text-[13px] hover:bg-surface-hover"
    >
      <SenderAvatar name={name} size={28} />
      <span className={cn('w-[100px] shrink-0 truncate font-semibold text-foreground', !message.isRead && 'font-bold')}>
        {name}
      </span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        <Highlight text={preview} words={words} />
      </span>
      {!message.isRead && <span role="img" aria-label={t('unread')} className="size-[7px] shrink-0 rounded-full bg-accent" />}
      <time dateTime={message.date} className="shrink-0 text-xs text-muted-foreground">
        {formatDateTime(message.date)}
      </time>
    </button>
  );
}
