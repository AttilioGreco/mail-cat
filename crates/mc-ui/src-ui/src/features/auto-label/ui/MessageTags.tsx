import { Check, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/shared/ui/button';
import { LabelChip } from '@/shared/ui/label-chip';
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover';
import { reasonText, ruleToBlock } from '../model/reasonText';
import type { BlockedRule, TagSuggestion } from '../model/types';
import {
  useAcceptSuggestion,
  useBlockRule,
  useMessageTags,
  useRejectSuggestion,
  useUnblockRule,
  useUndoAutoLabel,
} from '../model/useAutoLabel';

const LEVEL = { high: 'alta', medium: 'media' } as const;

const iconButton = 'rounded-full p-0.5 transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-1';

/** The suggested name; on hover or click it says why, when the server does,
 *  and lets the user switch off the rules among those reasons. */
function SuggestionName({
  name,
  reasons = [],
  disabled,
  onBlock,
}: Pick<TagSuggestion, 'name' | 'reasons'> & {
  disabled: boolean;
  onBlock: (rule: Pick<BlockedRule, 'kind' | 'value'>) => void;
}) {
  const lines = reasons.map(reasonText).filter((line) => line !== null);
  const rules = reasons.map((r) => ruleToBlock(name, r)).filter((rule) => rule !== null);
  const text = <span className="max-w-[10rem] truncate">{name}?</span>;
  if (lines.length === 0) return text;
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        aria-label={`Perché ${name}`}
        className="inline-flex cursor-help focus-visible:outline focus-visible:outline-1"
      >
        {text}
      </PopoverTrigger>
      <PopoverContent aria-label={`Perché ${name}`} className="w-72 p-2 text-xs">
        <ul className="space-y-0.5 break-all">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {rules.length > 0 && (
          <div className="mt-2 flex flex-col border-t border-border pt-1">
            {rules.map(({ kind, value, text: action }) => (
              <Button
                key={`${kind}:${value}`}
                type="button"
                variant="ghost"
                size="sm"
                className="h-auto justify-start whitespace-normal py-1 text-left"
                disabled={disabled}
                onClick={() => onBlock({ kind, value })}
              >
                {action}
              </Button>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** What the classifier suggests for a message (accept or reject) and the
 *  labels it put on by itself (marked automatic, undoable). Renders nothing
 *  when it has nothing to say. */
export function MessageTags({ messageId, accountId }: { messageId: string; accountId: string | null }) {
  const { data } = useMessageTags(messageId);
  const accept = useAcceptSuggestion();
  const reject = useRejectSuggestion();
  const undo = useUndoAutoLabel();
  const block = useBlockRule();
  const unblock = useUnblockRule();
  if (!data || (data.suggestions.length === 0 && data.auto.length === 0)) return null;

  const fail = (e: Error) => toast.error(String(e));
  // mutateAsync: the toast may be clicked after this view has moved on.
  const switchOff = (name: string, rule: BlockedRule) =>
    block.mutate(
      { messageId, ...rule },
      {
        onSuccess: () =>
          toast.success(`Regola spenta per «${name}»`, {
            action: accountId
              ? { label: 'Annulla', onClick: () => void unblock.mutateAsync({ accountId, ...rule }).catch(fail) }
              : undefined,
          }),
        onError: fail,
      },
    );
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Etichette automatiche">
      {data.auto.map((a) => (
        <span key={a.label} className="inline-flex items-center gap-1">
          <LabelChip name={a.name} />
          <span className="text-[10px] text-muted">
            automatica{a.archived ? ', archiviata' : ''}
          </span>
          <button
            type="button"
            title="Annulla etichetta automatica"
            aria-label={`Annulla ${a.name}`}
            disabled={undo.isPending}
            onClick={() => undo.mutate({ messageId, label: a.label }, { onError: fail })}
            className={`${iconButton} text-muted-foreground`}
          >
            <Undo2 size={11} />
          </button>
        </span>
      ))}
      {data.suggestions.map((s) => (
        <span
          key={s.label}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-accent/60 px-1.5 py-px text-[10px] leading-4 text-accent"
        >
          <SuggestionName
            name={s.name}
            reasons={s.reasons}
            disabled={block.isPending}
            onBlock={(rule) => switchOff(s.name, { label: s.label, ...rule })}
          />
          <span className="text-muted">{LEVEL[s.confidence]}</span>
          <button
            type="button"
            title="Applica etichetta"
            aria-label={`Applica ${s.name}`}
            disabled={accept.isPending}
            onClick={() => accept.mutate({ messageId, label: s.label }, { onError: fail })}
            className={`${iconButton} hover:text-accent`}
          >
            <Check size={11} />
          </button>
          <button
            type="button"
            title="Non è questa"
            aria-label={`Rifiuta ${s.name}`}
            disabled={reject.isPending}
            onClick={() => reject.mutate({ messageId, label: s.label }, { onError: fail })}
            className={`${iconButton} hover:text-destructive`}
          >
            <X size={11} />
          </button>
        </span>
      ))}
    </div>
  );
}
