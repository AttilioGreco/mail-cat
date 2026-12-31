// Run with `bun src/features/message-actions/lib/targets.check.ts`.
import type { Mailbox } from '@/entities/mailbox';
import { archivable } from './archivable';
import { conversationScope } from './scope';

const mailboxes = (['inbox', 'sent', 'archive', 'trash', 'spam', 'custom'] as const).map(
  (kind) => ({ id: kind, kind }) as Mailbox,
);
const mail = (id: string, ...mailboxIds: string[]) => ({ id, mailboxIds });
const check = (what: string, got: { id: string }[], want: string) => {
  const ids = got.map((m) => m.id).join();
  if (ids !== want) throw new Error(`${what}: got ${ids}, want ${want}`);
};

const thread = [mail('old', 'archive'), mail('mine', 'sent'), mail('new', 'inbox')];
check('archives only the inbox', archivable(thread, mailboxes), 'new');
check('archives from a folder', archivable([mail('a', 'custom'), mail('b', 'sent')], mailboxes), 'a');
check('archives nothing else', archivable([mail('a', 'sent'), mail('b', 'trash')], mailboxes), '');
check('drops Inbox from a labelled sent mail', archivable([mail('a', 'inbox', 'sent')], mailboxes), 'a');

check('acts on the whole conversation', conversationScope(thread, 'new', mailboxes), 'old,mine,new');
const discarded = [...thread, mail('gone', 'trash')];
check('from Trash, spares the kept mail', conversationScope(discarded, 'gone', mailboxes), 'gone');
check('a label too', conversationScope([mail('x', 'trash', 'custom'), mail('y', 'inbox')], 'x', mailboxes), 'x');
check('mailboxes unknown', conversationScope(thread, 'new', []), 'new');
check('opened message gone', conversationScope(thread, 'gone', mailboxes), '');
