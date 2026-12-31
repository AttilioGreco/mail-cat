import { MessagesSquare } from 'lucide-react';

interface ContextBarProps {
  count: number;
  shown: boolean;
  onToggle: () => void;
}

/** At the bottom, under a single message: the rest of its conversation is one click away. */
export function ContextBar({ count, shown, onToggle }: ContextBarProps) {
  return (
    <div className="mt-auto flex h-[52px] items-center gap-3 rounded-[10px] border border-border bg-surface px-4 text-[13px]">
      <MessagesSquare size={16} className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1 truncate text-foreground">Fa parte di una conversazione di {count} messaggi</span>
      <button type="button" onClick={onToggle} className="shrink-0 px-1 font-medium text-accent hover:underline">
        {shown ? 'Mostra solo questo' : 'Mostra tutta'}
      </button>
    </div>
  );
}
