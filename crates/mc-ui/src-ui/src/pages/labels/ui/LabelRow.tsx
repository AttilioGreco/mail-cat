import { Pencil, Sparkles, Trash2 } from 'lucide-react';
import { cn } from '@/shared/lib/utils';
import type { LabelMode } from '@/features/auto-label';
import type { LabelNode } from '@/entities/mailbox';
import { ColorPicker } from './ColorPicker';
import { useTranslation } from 'react-i18next';

const MODE_NAMES = {
  off: 'mode.off',
  suggest: 'mode.suggest',
  apply: 'mode.apply',
  apply_archive: 'mode.applyArchive',
} as const satisfies Record<LabelMode, string>;

interface LabelRowProps {
  node: LabelNode;
  depth: number;
  color: string | undefined;
  mode: LabelMode;
  onColor: (color: string | null) => void;
  onAuto: () => void;
  onRename: () => void;
  onDelete: () => void;
}

const ACTION = 'rounded p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground';

/** One label of the tree. A grouping node (a parent no mailbox exists for) is only a heading. */
export function LabelRow({ node, depth, color, mode, onColor, onAuto, onRename, onDelete }: LabelRowProps) {
  const { t } = useTranslation('labels');
  const { mailbox } = node;
  return (
    <li
      style={{ paddingLeft: 8 + depth * 20 }}
      className="flex h-10 items-center gap-2 border-b border-border-subtle pr-2 text-sm"
    >
      {mailbox ? (
        <ColorPicker value={color} label={node.key} onChange={onColor} />
      ) : (
        <span className="w-6 shrink-0" />
      )}
      <span className={cn('flex-1 truncate', !mailbox && 'text-muted-foreground')}>{node.segment}</span>
      {mailbox && (
        <>
          <span className="w-16 text-right text-xs tabular-nums text-muted">{mailbox.totalMessages}</span>
          <span
            className={cn(
              'w-32 shrink-0 truncate rounded-full px-2 py-px text-center text-[11px]',
              mode === 'off' ? 'text-muted' : 'bg-accent/15 text-accent',
            )}
          >
            {t(MODE_NAMES[mode])}
          </span>
          <div className="flex shrink-0 items-center gap-0.5">
            <button type="button" aria-label={t('autoOf', { label: node.key })} title={t('auto')} onClick={onAuto} className={ACTION}>
              <Sparkles size={14} />
            </button>
            <button type="button" aria-label={t('renameOf', { label: node.key })} title={t('rename')} onClick={onRename} className={ACTION}>
              <Pencil size={14} />
            </button>
            <button
              type="button"
              aria-label={t('deleteOf', { label: node.key })}
              title={t('delete')}
              onClick={onDelete}
              className={cn(ACTION, 'hover:text-destructive')}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </>
      )}
    </li>
  );
}
