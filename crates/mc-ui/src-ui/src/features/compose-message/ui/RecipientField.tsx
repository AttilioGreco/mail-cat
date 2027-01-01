import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { cn } from '@/shared/lib/utils';
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from '@/shared/ui/combobox';
import { addressKey, isValidAddress, mergeAddresses, parseAddress, scanAddresses, splitAddresses } from '../lib/addresses';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip';
import { useTranslation } from 'react-i18next';

interface ContactHit {
  id: string;
  display_name: string;
  primary_email: string;
  all_emails: string[];
  organization?: string;
  is_cross_account: boolean;
}

/** One row per address: a contact with three emails offers all three. */
interface Suggestion {
  value: string;
  name: string;
  email: string;
  organization?: string;
  crossAccount: boolean;
}

interface RecipientFieldProps {
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  /** Typed text not yet turned into a chip; the window commits it before send/save. */
  query: string;
  onQueryChange: (query: string) => void;
  /** Scopes the contact search to the sending account. */
  accountId: string;
  autoFocus?: boolean;
  /** Chips to look at twice. */
  flagged: string[];
  /** Fields sit in ruled rows in the column, bare in the panel under a mail. */
  ruled: boolean;
  /** Shown at the end of the row. */
  children?: React.ReactNode;
}

export function RecipientField({
  label, values, onChange, query, onQueryChange, accountId, autoFocus, flagged, ruled, children,
}: RecipientFieldProps) {
  const { t } = useTranslation('compose-message');
  const [open, setOpen] = useState(false);
  // Tagged with the query they answer: Enter must not pick a suggestion that
  // belongs to what was typed 150ms ago.
  const [results, setResults] = useState<{ query: string; items: Suggestion[] }>({ query: '', items: [] });
  const highlighted = useRef<string | undefined>(undefined);
  const anchor = useComboboxAnchor();

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let live = true;
    const timer = setTimeout(() => {
      invoke<ContactHit[]>('search_contacts', { query: q, limit: 8, requestingAccountId: accountId })
        .then((hits) => live && setResults({ query: q, items: hits.flatMap(toSuggestions) }))
        .catch(() => live && setResults({ query: q, items: [] }));
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, accountId]);

  const taken = new Set(values.map(addressKey));
  // Already-chosen addresses are hidden: in multiple mode, picking one again
  // would toggle it off instead of being a no-op.
  const items = results.query === query.trim() && query.trim()
    ? results.items.filter((s) => !taken.has(s.email.toLowerCase()))
    : [];
  const byValue = new Map(items.map((s) => [s.value, s]));
  const popupOpen = open && items.length > 0;

  const add = (added: string[]) => {
    onChange(mergeAddresses(values, added));
    onQueryChange('');
  };

  return (
    <div className={cn('flex items-start', ruled ? 'min-h-[50px] border-b border-border py-[9px]' : 'gap-x-2 @max-[500px]:flex-wrap')}>
      <span className={cn('shrink-0 text-[13px] leading-8 text-muted-foreground', ruled && 'w-[68px]')}>{label}</span>
      <Combobox
        multiple
        items={items.map((s) => s.value)}
        filter={null}
        autoHighlight
        value={values}
        onValueChange={(next: string[]) => {
          onChange(mergeAddresses([], next));
          if (next.length > values.length) onQueryChange('');
        }}
        inputValue={query}
        // Base UI wipes the input whenever the popup closes in multiple mode, and
        // popupOpen drops to false on every keystroke until the search answers.
        onInputValueChange={(next, details) => {
          if (details.reason !== 'input-clear') onQueryChange(next);
        }}
        open={popupOpen}
        onOpenChange={setOpen}
        onItemHighlighted={(value: string | undefined) => {
          highlighted.current = value;
        }}
      >
        <ComboboxChips
          ref={anchor}
          className="max-h-[70px] min-h-8 min-w-0 flex-1 gap-1.5 overflow-y-auto rounded-none border-0 bg-transparent px-0 py-0 focus-within:ring-0 has-data-[slot=combobox-chip]:px-0 dark:bg-transparent"
        >
          {values.map((value) => (
            <AddressChip key={value} value={value} flagged={flagged.includes(value)} />
          ))}
          <ComboboxChipsInput
            autoFocus={autoFocus}
            aria-label={label}
            className="h-8 min-w-[80px] bg-transparent text-[13px] text-foreground"
            onKeyDown={(e) => {
              const text = query.trim();
              // Base UI clears every chip on Escape; here Escape belongs to the window.
              if (e.key === 'Escape' && !popupOpen) {
                e.preventBaseUIHandler();
                return;
              }
              // Apple Mail: the first Backspace selects the last chip, the
              // second (handled by the focused chip) removes it.
              if (e.key === 'Backspace' && query === '' && values.length > 0) {
                e.preventBaseUIHandler();
                e.preventDefault();
                const chips = anchor.current?.querySelectorAll<HTMLElement>('[data-slot=combobox-chip]');
                chips?.[chips.length - 1]?.focus();
                return;
              }
              // A separator inside "Rossi, Mario" is part of the name.
              const separator = (e.key === ',' || e.key === ';') && !scanAddresses(query).open;
              const pick = (e.key === 'Enter' || e.key === 'Tab') && highlighted.current && byValue.has(highlighted.current)
                ? [highlighted.current]
                : (e.key === 'Enter' || e.key === 'Tab' || separator) && text
                  ? splitAddresses(text)
                  : null;
              if (!pick) return;
              e.preventDefault();
              e.preventBaseUIHandler();
              add(pick);
            }}
            onPaste={(e) => {
              const { parts } = scanAddresses(query + e.clipboardData.getData('text'));
              if (parts.length < 2) return;
              e.preventDefault();
              add(parts.filter(Boolean));
            }}
            onBlur={(e) => {
              if (e.relatedTarget?.closest('[data-slot=combobox-content]')) return;
              if (query.trim()) add(splitAddresses(query));
            }}
          />
        </ComboboxChips>
        <ComboboxContent anchor={anchor} className="bg-background">
          <ComboboxList>
            {(value: string) => {
              const s = byValue.get(value);
              if (!s) return null;
              return (
                <ComboboxItem key={value} value={value} className={cn('flex-col items-start gap-0 pr-2 text-xs', s.crossAccount && 'opacity-60')}>
                  <span className="flex w-full items-center gap-1.5">
                    <span className="truncate font-medium">{s.name || s.email}</span>
                    {s.crossAccount && <span className="shrink-0 text-[10px]">{t('recipients.otherMailbox')}</span>}
                    {s.organization && <span className="ml-auto shrink-0 truncate text-[10px] opacity-70">{s.organization}</span>}
                  </span>
                  {s.name && <span className="truncate opacity-70">{s.email}</span>}
                </ComboboxItem>
              );
            }}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {children && <div className={cn('flex h-8 shrink-0 items-center gap-2.5 pl-2', !ruled && '@max-[500px]:h-6 @max-[500px]:basis-full')}>{children}</div>}
    </div>
  );
}

function AddressChip({ value, flagged }: { value: string; flagged: boolean }) {
  const { t } = useTranslation('compose-message');
  const { name, email } = parseAddress(value);
  const valid = isValidAddress(value);
  return (
    <Tooltip>
      <TooltipTrigger
        data-slot="combobox-chip" // or the trigger's own would hide it from who looks for chips
        render={
          <ComboboxChip
            className={cn(
              'h-7 rounded-lg pr-1 pl-2.5 text-[13px] font-medium outline-none focus:bg-accent focus:text-accent-foreground',
              valid ? cn('bg-surface-active', flagged && 'ring-1 ring-[hsl(var(--label-orange))]') : 'bg-destructive/10 text-destructive ring-1 ring-destructive',
            )}
          />
        }
      >
        {name ?? email}
      </TooltipTrigger>
      <TooltipContent>{valid ? (name ? `${name} <${email}>` : email) : t('recipients.invalid', { email })}</TooltipContent>
    </Tooltip>
  );
}

function toSuggestions(hit: ContactHit): Suggestion[] {
  return hit.all_emails.map((email) => ({
    value: hit.display_name ? `${hit.display_name} <${email}>` : email,
    name: hit.display_name,
    email,
    organization: hit.organization,
    crossAccount: hit.is_cross_account,
  }));
}
