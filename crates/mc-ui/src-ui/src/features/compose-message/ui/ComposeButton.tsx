import type { LucideIcon } from 'lucide-react';
import { cn } from '@/shared/lib/utils';

interface ComposeButtonProps extends React.ComponentProps<'button'> {
  icon: LucideIcon;
  label: string;
  pressed?: boolean;
  /** Down to its icon when the composer is narrow. */
  shrinks?: boolean;
}

/** A command of the composer: with its name wherever it fits. */
export function ComposeButton({ icon: Icon, label, pressed, shrinks, className, ...props }: ComposeButtonProps) {
  return (
    <button
      type="button"
      title={shrinks ? label : undefined}
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        'flex h-9 shrink-0 items-center gap-2 rounded-[9px] px-2.5 text-[13px] font-medium whitespace-nowrap text-foreground transition-colors hover:bg-surface-active',
        pressed && 'bg-surface-active',
        className,
      )}
      {...props}
    >
      <Icon size={16} className="shrink-0" />
      <span className={cn(shrinks && '@max-[500px]:hidden')}>{label}</span>
    </button>
  );
}
