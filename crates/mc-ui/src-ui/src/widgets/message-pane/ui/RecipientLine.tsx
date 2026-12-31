import { Fragment, type ReactNode } from 'react';
import type { ThreadMessage } from '@/entities/conversation';
import { recipients } from '../lib/people';
import { ContactHover } from './ContactHover';

const SHOWN = 3;

interface RecipientLineProps {
  message: ThreadMessage;
  ownEmail: string | undefined;
  accountId: string;
}

/** "a te, Luca Moretti e altri 2" */
export function RecipientLine({ message, ownEmail, accountId }: RecipientLineProps) {
  const { toMe, others } = recipients(message, ownEmail);
  const shown = others.slice(0, toMe ? SHOWN - 1 : SHOWN);
  const more = others.length - shown.length;
  const names: ReactNode[] = [
    ...(toMe ? ['te'] : []),
    ...shown.map((a) => (
      <ContactHover key={a.email} name={a.name} email={a.email} accountId={accountId}>
        {a.name || a.email}
      </ContactHover>
    )),
    ...(more > 0 ? [more === 1 ? 'un altro' : `altri ${more}`] : []),
  ];
  if (!names.length) return null;
  return (
    <p
      className="truncate text-xs leading-[18px] text-muted-foreground"
      title={others.map((a) => (a.name ? `${a.name} <${a.email}>` : a.email)).join('\n')}
    >
      a{' '}
      {names.map((name, i) => (
        <Fragment key={i}>
          {i > 0 && (i === names.length - 1 ? ' e ' : ', ')}
          {name}
        </Fragment>
      ))}
    </p>
  );
}
