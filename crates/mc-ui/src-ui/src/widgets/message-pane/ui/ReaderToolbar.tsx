import { useState } from 'react';
import {
  Reply, ReplyAll, Forward, Trash2, Mail, MailOpen, MoreHorizontal, Archive, Ban, Star, Flame, Pencil,
} from 'lucide-react';
import { formatForDisplay } from '@tanstack/react-hotkeys';
import { cn } from '@/shared/lib/utils';
import { useKeymap, type ShortcutBinding } from '@/features/keyboard-shortcuts';
import type { ComposeMode } from '@/features/compose-message';

interface ReaderToolbarProps {
  isRead: boolean;
  isFlagged: boolean;
  onCompose: (mode: ComposeMode) => void;
  onToggleRead: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onToggleStar: () => void;
  onDeletePermanently: () => void;
  /** Omitted when the account has no spam folder. */
  onSpam?: () => void;
  /** Only for drafts. */
  onEditDraft?: () => void;
}

/** The one toolbar of the reading pane: a single message and a conversation
 *  show the same buttons, so switching view mode keeps muscle memory. */
export function ReaderToolbar(p: ReaderToolbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const keymap = useKeymap();
  const fromMenu = (fn: () => void) => () => {
    fn();
    setMenuOpen(false);
  };

  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-border px-4 py-2">
      {p.onEditDraft && <ToolbarButton icon={<Pencil size={15} />} label="Modifica bozza" onClick={p.onEditDraft} />}
      <ToolbarButton icon={<Reply size={15} />} label="Rispondi" onClick={() => p.onCompose('reply')} />
      <ToolbarButton icon={<ReplyAll size={15} />} label="Rispondi a tutti" onClick={() => p.onCompose('replyAll')} />
      <ToolbarButton icon={<Forward size={15} />} label="Inoltra" onClick={() => p.onCompose('forward')} />
      <div className="mx-2 h-4 w-px bg-border" />
      <ToolbarButton
        icon={p.isRead ? <Mail size={15} /> : <MailOpen size={15} />}
        label={p.isRead ? 'Segna come non letto' : 'Segna come letto'}
        onClick={p.onToggleRead}
      />
      <ToolbarButton icon={<Archive size={15} />} label="Archivia" onClick={p.onArchive} />
      <ToolbarButton icon={<Trash2 size={15} />} label="Sposta nel cestino" variant="destructive" onClick={p.onDelete} />
      <div className="relative ml-auto">
        <ToolbarButton icon={<MoreHorizontal size={15} />} label="Altre azioni" onClick={() => setMenuOpen((v) => !v)} />
        {menuOpen && (
          <>
            {/* Click-away layer: cheaper than a document listener for a menu
                that only exists while open. */}
            <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} aria-hidden />
            <div className="absolute right-0 z-50 mt-1 w-64 overflow-hidden rounded-lg border border-border bg-background py-1 shadow-xl">
              <MenuItem
                icon={<Star size={13} />}
                label={p.isFlagged ? 'Togli la stella' : 'Aggiungi la stella'}
                hint={keyHint(keymap.toggleFlag)}
                onClick={fromMenu(p.onToggleStar)}
              />
              {p.onSpam && (
                <MenuItem
                  icon={<Ban size={13} />}
                  label="Segna come spam"
                  hint={keyHint(keymap.markSpam)}
                  onClick={fromMenu(p.onSpam)}
                />
              )}
              <div className="my-1 h-px bg-border" />
              <MenuItem
                icon={<Flame size={13} />}
                label="Elimina definitivamente"
                hint={keyHint(keymap.deletePermanently)}
                destructive
                onClick={fromMenu(p.onDeletePermanently)}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function SenderAvatar({ name }: { name: string }) {
  const initials = name.slice(0, 2).toUpperCase();
  const hue = [...name].reduce((h, c) => h + c.charCodeAt(0), 0) % 360;
  return (
    <span
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
      style={{ backgroundColor: `hsl(${hue}, 55%, 40%)` }}
    >
      {initials}
    </span>
  );
}

function ToolbarButton({
  icon,
  label,
  variant = 'default',
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  variant?: 'default' | 'destructive';
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      onClick={onClick}
      className={cn(
        'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs transition-colors',
        variant === 'destructive'
          ? 'text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
          : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

/** First chord of a binding, for the key hint next to a menu entry. */
function keyHint(binding: ShortcutBinding | undefined): string | null {
  if (!binding) return null;
  if (typeof binding === 'string') return formatForDisplay(binding);
  if (Array.isArray(binding)) return formatForDisplay(binding[0]);
  return binding.sequence.map((step) => formatForDisplay(step)).join(' ');
}

function MenuItem({
  icon,
  label,
  hint,
  destructive,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint: string | null;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors hover:bg-surface-hover',
        destructive ? 'text-destructive' : 'text-foreground',
      )}
    >
      {icon}
      <span className="flex-1">{label}</span>
      {hint && (
        <kbd className="rounded border border-border bg-surface px-1 py-0.5 font-mono text-[10px] text-muted">
          {hint}
        </kbd>
      )}
    </button>
  );
}
