import { useState } from 'react';
import {
  Archive, Ban, Flame, Forward, Mail, MailOpen, Pencil,
  Reply, ReplyAll, Star, Tag, Trash2, type LucideIcon,
} from 'lucide-react';
import { keyHint, useKeymap } from '@/features/keyboard-shortcuts';
import { cn } from '@/shared/lib/utils';
import { Kbd } from '@/shared/ui/kbd';
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover';
import type { useReaderActions } from '../model/useReaderActions';

interface ReaderToolbarProps {
  actions: ReturnType<typeof useReaderActions>;
  isDraft: boolean;
}

/** The actions on the open mail, on one line at any width: the less used
 *  ones lose their label first. */
export function ReaderToolbar({ actions, isDraft }: ReaderToolbarProps) {
  return (
    <div className="px-4 pt-3.5">
      <div
        role="toolbar"
        aria-label="Azioni sulla mail"
        className="flex h-[52px] items-center gap-[3px] rounded-[14px] border border-border bg-surface px-2 shadow-lg"
      >
        {isDraft ? (
          <ToolbarButton icon={Pencil} label="Modifica bozza" show="always" primary onClick={() => actions.compose('draft')} />
        ) : (
          <>
            <ToolbarButton icon={Reply} label="Rispondi" show="always" primary onClick={() => actions.compose('reply')} />
            <ToolbarButton icon={ReplyAll} label="A tutti" title="Rispondi a tutti" show="wide" onClick={() => actions.compose('replyAll')} />
            <ToolbarButton icon={Forward} label="Inoltra" show="wide" onClick={() => actions.compose('forward')} />
          </>
        )}
        <span className="mx-1 h-5 w-px shrink-0 bg-border" />
        <ToolbarButton icon={Archive} label="Archivia" show="medium" onClick={actions.archive} />
        <ToolbarButton icon={Tag} label="Etichetta" show="wide" onClick={actions.label} />
        <ToolbarButton icon={Trash2} label="Cestina" title="Sposta nel cestino" show="medium" onClick={actions.trash} />
        <MoreMenu actions={actions} />
      </div>
    </div>
  );
}

const BUTTON =
  'flex h-9 shrink-0 items-center gap-1.5 rounded-[9px] px-1.5 text-[13px] font-medium whitespace-nowrap text-foreground transition-colors hover:bg-surface-hover @[460px]:px-2.5';

const LABEL = { always: '', medium: 'hidden @[460px]:inline', wide: 'hidden @[640px]:inline' };

interface ToolbarButtonProps {
  icon: LucideIcon;
  label: string;
  title?: string;
  /** From which width of the reader the label is shown. */
  show: keyof typeof LABEL;
  primary?: boolean;
  onClick: () => void;
}

function ToolbarButton({ icon: Icon, label, title = label, show, primary, onClick }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={cn(BUTTON, primary && 'bg-accent font-semibold text-accent-foreground hover:bg-accent/90')}
    >
      <Icon size={16} />
      <span className={LABEL[show]}>{label}</span>
    </button>
  );
}

function MoreMenu({ actions }: Pick<ReaderToolbarProps, 'actions'>) {
  const [open, setOpen] = useState(false);
  const keymap = useKeymap();
  const item = (icon: React.ReactNode, label: string, hint: string | null, action: () => void, destructive = false) => (
    <button
      type="button"
      onClick={() => {
        setOpen(false);
        action();
      }}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] hover:bg-surface-hover',
        destructive ? 'text-destructive' : 'text-foreground',
      )}
    >
      {icon}
      <span className="flex-1">{label}</span>
      <Kbd hint={hint} />
    </button>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger title="Altre azioni" className={cn(BUTTON, 'ml-auto')}>
        Altro
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        {actions.isRead
          ? item(<Mail size={16} />, 'Segna come non letto', keyHint(keymap.toggleRead), actions.toggleRead)
          : item(<MailOpen size={16} />, 'Segna come letto', keyHint(keymap.toggleRead), actions.toggleRead)}
        {item(
          <Star size={16} />,
          actions.isFlagged ? 'Togli la stella' : 'Aggiungi la stella',
          keyHint(keymap.toggleFlag),
          actions.toggleStar,
        )}
        {actions.hasSpam && item(<Ban size={16} />, 'Segna come spam', keyHint(keymap.markSpam), actions.markSpam)}
        <div className="my-1 h-px bg-border" />
        {item(<Flame size={16} />, 'Elimina definitivamente', keyHint(keymap.deletePermanently), actions.deletePermanently, true)}
      </PopoverContent>
    </Popover>
  );
}
