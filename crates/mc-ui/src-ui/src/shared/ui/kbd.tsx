import { cn } from '@/shared/lib/utils';

/** The key that does the same as the command next to it; nothing when there is none. */
export function Kbd({ hint, className }: { hint: string | null | undefined; className?: string }) {
  if (!hint) return null;
  return (
    <kbd
      className={cn(
        'shrink-0 rounded-[5px] border border-border bg-surface-active px-1.5 font-sans text-[11px] leading-[17px] font-medium text-muted-foreground',
        className,
      )}
    >
      {hint}
    </kbd>
  );
}
