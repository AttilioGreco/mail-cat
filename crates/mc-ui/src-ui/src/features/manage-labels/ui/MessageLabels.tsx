import { useState } from 'react';
import { LabelChip } from '@/shared/ui/label-chip';
import { useAccounts } from '@/entities/account';
import { useMailboxes, useLabelColors, labelChips } from '@/entities/mailbox';
import { useLabelDialogs } from '../model/dialogStore';
import { useModifyTags } from '../model/useLabelMutations';
import { labelMode } from './LabelPickerDialog';
import { useTranslation } from 'react-i18next';

interface MessageLabelsProps {
  accountId: string;
  messageId: string;
  mailboxIds: string[];
  /** Absent where keywords are not known (the conversation view): the tag editor is then left out. */
  tags?: string[];
  /** The mailbox on screen: not repeated as a chip. */
  viewedId: string | null;
}

/** Label chips, the button that opens the label picker and (when the server
 *  takes keywords) the tag editor of one message. */
export function MessageLabels({ accountId, messageId, mailboxIds, tags, viewedId }: MessageLabelsProps) {
  const { t } = useTranslation(['manage-labels', 'common']);
  const account = useAccounts().data?.find((a) => a.id === accountId);
  const { data: mailboxes = [] } = useMailboxes(accountId);
  const colors = useLabelColors(accountId);
  const openPicker = useLabelDialogs((s) => s.openPicker);
  if (!labelMode(account)) return null;

  const chips = account?.mailboxModel === 'labels' ? labelChips(mailboxes, mailboxIds, viewedId, colors) : [];
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {chips.map((c) => <LabelChip key={c.name} name={c.name} color={c.color} />)}
      <button
        type="button"
        onClick={() => openPicker(accountId, [{ id: messageId, mailboxIds, tags: tags ?? [] }])}
        className="text-xs leading-5 text-muted-foreground transition-colors hover:text-foreground"
      >
        {chips.length > 0 ? t('message.change') : t('message.add')}
      </button>
      {tags && account?.supportsTags === true && <TagEditor messageId={messageId} tags={tags} />}
    </div>
  );
}

function TagEditor({ messageId, tags }: { messageId: string; tags: string[] }) {
  const { t } = useTranslation('manage-labels');
  const modify = useModifyTags();
  const [draft, setDraft] = useState('');

  const add = () => {
    const tag = draft.trim();
    if (!tag || tags.includes(tag)) return;
    modify.mutate({ messageIds: [messageId], add: [tag] }, { onSuccess: () => setDraft('') });
  };

  return (
    <>
      {tags.map((tag) => (
        <LabelChip key={tag} name={tag} tag onRemove={() => modify.mutate({ messageIds: [messageId], remove: [tag] })} />
      ))}
      <input
        value={draft}
        aria-label={t('message.addTag')}
        placeholder={t('message.tagPlaceholder')}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          add();
        }}
        className="w-16 rounded border border-transparent bg-transparent px-1 text-xs leading-5 outline-none placeholder:text-muted-foreground focus:w-28 focus:border-border"
      />
      {modify.error && (
        <span role="alert" className="text-[10px] text-destructive">
          {String(modify.error)}
        </span>
      )}
    </>
  );
}
