import { useState } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select';
import { SenderAvatar } from '@/shared/ui/sender-avatar';
import { cn } from '@/shared/lib/utils';
import { addressKey, mergeAddresses, parseAddress } from '../lib/addresses';
import type { BodyKind, Identity } from '../model/composeTypes';
import type { ComposeForm, Recipients } from '../model/useComposeForm';
import { RecipientField } from './RecipientField';
import { useTranslation } from 'react-i18next';

const TRIGGER =
  'h-7 gap-2 border-0 bg-transparent px-0 text-[13px] shadow-none dark:bg-transparent dark:hover:bg-transparent';

interface ComposeHeaderProps {
  form: ComposeForm;
  identities: Identity[];
  /** Who else the answered message went to. */
  people: { to: string[]; cc: string[] };
  /** Recipients to look at twice. */
  flagged: string[];
  /** In the panel under the answered mail, where the fields have no rules. */
  inline: boolean;
  focusRecipients: boolean;
}

/** Who it goes to and who it comes from. */
export function ComposeHeader({ form, identities, people, flagged, inline, focusRecipients }: ComposeHeaderProps) {
  const { t } = useTranslation(['compose-message', 'common']);
  const { recipients, setRecipients, pending, setPending, accountId } = form;
  const [shown, setShown] = useState({ cc: false, bcc: false });

  const field = (label: string, name: keyof Recipients) => ({
    label,
    values: recipients[name],
    onChange: (values: string[]) => setRecipients({ ...recipients, [name]: values }),
    query: pending[name],
    onQueryChange: (query: string) => setPending((prev) => ({ ...prev, [name]: query })),
    accountId,
    flagged,
    ruled: !inline,
  });

  // Text still being typed counts too: it is sent, so it must be seen.
  const inUse = (name: 'cc' | 'bcc') => shown[name] || recipients[name].length > 0 || pending[name] !== '';

  const taken = new Set([...form.addresses, ...identities.map((i) => i.email)].map(addressKey));
  const left = (addresses: string[]) => mergeAddresses([], addresses.filter((a) => !taken.has(addressKey(a))));
  const missing = { to: left(people.to), cc: left(people.cc) };
  const missingNames = [...missing.to, ...missing.cc].map((a) => {
    const { name, email } = parseAddress(a);
    return name?.split(' ')[0] ?? email;
  });

  const link = (label: string, onClick: () => void) => (
    <button type="button" onClick={onClick} className="text-[13px] font-medium whitespace-nowrap text-accent hover:underline">
      {label}
    </button>
  );

  const identity = identities.find((i) => i.accountId === accountId);
  const kinds: { value: BodyKind; label: string }[] = [
    { value: 'html', label: t('kind.html') },
    { value: 'markdown', label: 'Markdown' },
  ];

  return (
    <div className="shrink-0">
      <RecipientField {...field(t('recipients.to'), 'to')} autoFocus={focusRecipients}>
        {missingNames.length > 0 && link(
          missingNames.length > 1
            ? t('recipients.addMore', { name: missingNames[0], count: missingNames.length - 1 })
            : t('recipients.addOne', { name: missingNames[0] }),
          () => setRecipients({ ...recipients, to: [...recipients.to, ...missing.to], cc: [...recipients.cc, ...missing.cc] }),
        )}
        {!inUse('cc') && link(t('recipients.cc'), () => setShown({ ...shown, cc: true }))}
        {!inUse('bcc') && link(t('recipients.bcc'), () => setShown({ ...shown, bcc: true }))}
      </RecipientField>
      {inUse('cc') && <RecipientField {...field(t('recipients.cc'), 'cc')} autoFocus={shown.cc} />}
      {inUse('bcc') && <RecipientField {...field(t('recipients.bcc'), 'bcc')} autoFocus={shown.bcc} />}

      <div className={cn('flex items-center', inline ? 'h-8 gap-2' : 'h-[42px] border-b border-border')}>
        <span className={cn('shrink-0 text-[13px] text-muted-foreground', !inline && 'w-[68px]')}>{t('recipients.from')}</span>
        <Select
          value={accountId}
          onValueChange={(v: string | null) => v && form.setAccountId(v)}
          items={identities.map((i) => ({ value: i.accountId, label: i.email }))}
        >
          <SelectTrigger size="sm" aria-label={t('recipients.from')} className={cn(TRIGGER, 'min-w-0')}>
            {identity && (
              <span className="flex min-w-0 items-center gap-2">
                <SenderAvatar name={identity.displayName} size={22} />
                <span className="truncate font-semibold text-foreground">{identity.displayName}</span>
                <span className="truncate text-muted-foreground">{identity.email}</span>
              </span>
            )}
          </SelectTrigger>
          <SelectContent>
            {identities.map((i) => (
              <SelectItem key={i.accountId} value={i.accountId} className="text-[13px]">
                {i.displayName} · {i.email}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {form.chooseKind && (
          <Select value={form.bodyKind} onValueChange={(v: BodyKind | null) => v && form.chooseKind?.(v)} items={kinds}>
            <SelectTrigger size="sm" aria-label={t('kind.label')} className={cn(TRIGGER, 'ml-auto text-muted-foreground')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {kinds.map((k) => <SelectItem key={k.value} value={k.value} className="text-[13px]">{k.label}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>
    </div>
  );
}
