import { Fragment, type ReactNode } from 'react';
import type { ThreadMessage } from '@/entities/conversation';
import { recipients } from '../lib/people';
import { ContactHover } from './ContactHover';
import { Trans, useTranslation } from 'react-i18next';
import { intlLocale } from '@/shared/i18n';

const SHOWN = 3;

interface RecipientLineProps {
  message: ThreadMessage;
  ownEmail: string | undefined;
  accountId: string;
}

/** "a te, Luca Moretti e altri 2" */
export function RecipientLine({ message, ownEmail, accountId }: RecipientLineProps) {
  const { t } = useTranslation('message-pane');
  const { toMe, others } = recipients(message, ownEmail);
  const shown = others.slice(0, toMe ? SHOWN - 1 : SHOWN);
  const more = others.length - shown.length;
  const names: ReactNode[] = [
    ...(toMe ? [t('recipients.you')] : []),
    ...shown.map((a) => (
      <ContactHover key={a.email} name={a.name} email={a.email} accountId={accountId}>
        {a.name || a.email}
      </ContactHover>
    )),
    ...(more > 0 ? [t('recipients.more', { count: more })] : []),
  ];
  if (!names.length) return null;
  // The commas and the last "and" are the language's own; the names stay elements.
  const list = new Intl.ListFormat(intlLocale())
    .formatToParts(names.map((_, i) => String(i)))
    .map((part, i) => <Fragment key={i}>{part.type === 'element' ? names[Number(part.value)] : part.value}</Fragment>);
  return (
    <p
      className="truncate text-xs leading-[18px] text-muted-foreground"
      title={others.map((a) => (a.name ? `${a.name} <${a.email}>` : a.email)).join('\n')}
    >
      <Trans t={t} i18nKey="recipients.to" components={{ list: <>{list}</> }} />
    </p>
  );
}
