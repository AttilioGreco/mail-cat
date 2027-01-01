import { X } from 'lucide-react';
import { cn } from '@/shared/lib/utils';
import { LabelDot } from './label-dot';
import { useTranslation } from 'react-i18next';

interface LabelChipProps {
  name: string;
  /** A tag (server keyword) rather than a mailbox label. */
  tag?: boolean;
  /** Palette key of the label's color. */
  color?: string | null;
  onRemove?: () => void;
}

export function LabelChip({ name, tag = false, color, onRemove }: LabelChipProps) {
  const { t } = useTranslation('shared');
  return (
    <span
      className={cn(
        'inline-flex max-w-[10rem] shrink-0 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium text-foreground',
        tag ? 'border border-border leading-[18px]' : 'bg-surface-active leading-5',
      )}
    >
      <LabelDot color={color} className="h-[7px] w-[7px]" />
      <span className="truncate">{name}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={t('removeLabel', { name })}
          onClick={onRemove}
          className="rounded-full hover:text-destructive focus-visible:outline focus-visible:outline-1"
        >
          <X size={10} />
        </button>
      )}
    </span>
  );
}
