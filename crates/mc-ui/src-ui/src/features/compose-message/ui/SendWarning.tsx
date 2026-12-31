import { TriangleAlert, type LucideIcon } from 'lucide-react';

interface SendWarningProps {
  text: string;
  action: string;
  icon?: LucideIcon;
  onAction(): void;
}

/** Something worth a look before sending; it never blocks. */
export function SendWarning({ text, action, icon: ActionIcon, onAction }: SendWarningProps) {
  return (
    <div
      className="flex min-h-12 shrink-0 bg-surface items-center gap-2.5 rounded-[10px] border px-[14px] border-[hsl(var(--label-orange))]"
    >
      <TriangleAlert className="size-4 shrink-0 text-[hsl(var(--label-orange))]" />
      <span role="status" className="flex-1 text-[13px] font-medium text-foreground">{text}</span>
      <button
        type="button"
        onClick={onAction}
        className="inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium text-accent"
      >
        {ActionIcon && <ActionIcon className="size-4" />}
        {action}
      </button>
    </div>
  );
}
