import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface FoundControlProps {
  /** The messages the search found, oldest first; at least two. */
  foundIds: string[];
  total: number;
  startId: string;
  onGo: (id: string) => void;
}

/** Steps through the messages of a conversation that match the search. */
export function FoundControl({ foundIds, total, startId, onGo }: FoundControlProps) {
  const { t } = useTranslation('message-pane');
  const [currentId, setCurrentId] = useState(startId);
  const at = foundIds.indexOf(currentId);
  const step = (label: string, icon: React.ReactNode, id: string | undefined) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={!id}
      onClick={() => {
        if (!id) return;
        setCurrentId(id);
        onGo(id);
      }}
      className="flex size-7 items-center justify-center rounded-md hover:bg-surface-hover disabled:opacity-40"
    >
      {icon}
    </button>
  );
  return (
    <div className="-my-[7px] ml-auto flex h-[34px] shrink-0 items-center rounded-lg border border-border bg-surface pr-1.5 pl-3 text-xs font-medium text-foreground">
      <span className="mr-3 @[640px]:mr-8">
        {t('found.count', { count: foundIds.length, total })}
      </span>
      {step(t('found.previous'), <ChevronUp size={16} />, foundIds[at - 1])}
      {step(t('found.next'), <ChevronDown size={16} />, foundIds[at + 1])}
    </div>
  );
}
