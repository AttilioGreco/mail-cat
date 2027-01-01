import { useEffect, useRef, useState } from 'react';
import { cn } from '@/shared/lib/utils';
import type { InlineImage } from '../model/composeTypes';
import { useTranslation } from 'react-i18next';

/** What the commands of the composer ask of either editor. */
export interface EditorHandle {
  focus: () => void;
  insertImages: (files: File[]) => void;
  insertTable: () => void;
}

/** What both editors (visual and markdown) are given by the composer. */
export interface EditorProps {
  ref: React.Ref<EditorHandle>;
  initialBody: string;
  onBodyChange: (body: string) => void;
  onImageAdd: (image: InlineImage) => void;
  onSend: () => void;
  onSaveDraft: () => void;
  onAttach: () => void;
  onError: (msg: string) => void;
  /** The bar with every format; the usual ones also show up on a selection. */
  formatShown: boolean;
  paletteOpen: boolean;
  onPaletteChange: (open: boolean) => void;
  signatureHtml: string | null;
  quotedHtml: string | null;
  autoFocus: boolean;
}

export function ToolBtn({ icon, label, active, onClick, className }: {
  icon: React.ReactNode; label: string; active?: boolean;
  onClick?: () => void; className?: string;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      // Keeps the caret in the editor; the action itself runs on click so the
      // keyboard (Enter/Space on a focused button) works too.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        'rounded p-1.5 transition-colors text-muted-foreground hover:bg-surface-hover hover:text-foreground',
        active && 'bg-surface-active text-foreground',
        className,
      )}
    >
      {icon}
    </button>
  );
}

/** The format bar, in view however long the message. */
export function FormatBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky -top-1 z-10 mb-2 flex shrink-0 flex-wrap items-center gap-0.5 rounded-[9px] border border-border bg-surface px-2 py-1">
      {children}
    </div>
  );
}

export function ToolbarDivider() {
  return <div className="mx-2 h-4 w-px bg-border" />;
}

export function CommandPalette<Id extends string>({ items, onClose, onSelect }: {
  items: readonly { id: Id; label: string }[];
  onClose: () => void;
  onSelect: (id: Id) => void;
}) {
  const { t } = useTranslation('compose-message');
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [prevQuery, setPrevQuery] = useState(query);
  const inputRef = useRef<HTMLInputElement>(null);
  const filtered = items.filter((i) => i.label.toLowerCase().includes(query.toLowerCase()));

  if (query !== prevQuery) {
    setPrevQuery(query);
    setCursor(0);
  }

  useEffect(() => { inputRef.current?.focus(); }, []);

  return (
    <div className="absolute inset-x-0 top-0 z-10 overflow-hidden rounded-lg border border-border bg-background shadow-xl">
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(c + 1, filtered.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
          else if (e.key === 'Enter') { if (filtered[cursor]) onSelect(filtered[cursor].id); }
          // Stopped here so Escape closes the palette alone.
          else if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
        }}
        placeholder={t('palette.search')}
        className="w-full border-b border-border bg-transparent px-4 py-3 text-sm text-foreground outline-none placeholder:text-muted"
      />
      <ul className="max-h-52 overflow-y-auto py-1">
        {filtered.length === 0 && <li className="px-4 py-2 text-xs text-muted">{t('palette.empty')}</li>}
        {filtered.map((item, idx) => (
          <li key={item.id} onClick={() => onSelect(item.id)}
            className={cn('cursor-pointer px-4 py-2 text-sm transition-colors',
              idx === cursor ? 'bg-accent/10 text-accent' : 'text-foreground hover:bg-surface-hover')}>
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
