import { useRef } from 'react';
import { ImagePlus, Loader2, Paperclip, Plus, Send, Table2, Trash2, Type } from 'lucide-react';
import { cn } from '@/shared/lib/utils';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/shared/ui/popover';
import type { ComposeForm } from '../model/useComposeForm';
import { ComposeButton } from './ComposeButton';

interface ComposeActionsProps {
  form: ComposeForm;
  inline: boolean;
  formatShown: boolean;
  onToggleFormat: () => void;
  onAttach: () => void;
  onImages: (files: File[]) => void;
  onTable: () => void;
}

/** The commands on the message, in the same place in every form of the composer. */
export function ComposeActions({ form, inline, formatShown, onToggleFormat, onAttach, onImages, onTable }: ComposeActionsProps) {
  const imageInput = useRef<HTMLInputElement>(null);
  const pickImage = () => imageInput.current?.click();
  return (
    <div
      role="toolbar"
      aria-label="Comandi di scrittura"
      className={cn(
        'flex shrink-0 items-center gap-1',
        inline
          ? 'px-3 py-[13px]'
          : 'mx-3 mb-6 h-[58px] rounded-2xl border border-muted-foreground/40 bg-surface px-2.5 shadow-lg @[640px]:mx-5',
      )}
    >
      <button
        type="button"
        onClick={() => void form.send()}
        disabled={!form.canSend}
        title={form.hasInvalid ? 'Alcuni indirizzi non sono validi' : 'Invia (Ctrl+Invio)'}
        className="flex h-9 shrink-0 items-center gap-2 rounded-[9px] bg-accent px-2.5 text-[13px] font-semibold text-accent-foreground transition-colors hover:bg-accent/90 disabled:opacity-50"
      >
        {form.isSending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
        Invia
        <span className="hidden text-[11px] font-medium @[520px]:inline">Ctrl Invio</span>
      </button>
      <ComposeButton icon={Paperclip} label="Allega" onClick={onAttach} />
      {inline ? (
        <>
          <ComposeButton icon={Type} label="Formato" pressed={formatShown} onClick={onToggleFormat} />
          <ComposeButton icon={ImagePlus} label="Immagine" className="hidden @[560px]:flex" onClick={pickImage} />
        </>
      ) : (
        <>
          <Popover>
            <PopoverTrigger render={<ComposeButton icon={Plus} label="Inserisci" />} />
            <PopoverContent className="flex w-44 flex-col">
              <PopoverClose render={<ComposeButton icon={ImagePlus} label="Immagine" onClick={pickImage} />} />
              <PopoverClose render={<ComposeButton icon={Table2} label="Tabella" onClick={onTable} />} />
            </PopoverContent>
          </Popover>
          <ComposeButton icon={Type} label="Formato" pressed={formatShown} onClick={onToggleFormat} />
        </>
      )}
      <ComposeButton icon={Trash2} label={inline ? 'Elimina' : 'Elimina bozza'} shrinks className="ml-auto" onClick={form.askToRemove} />

      <input
        ref={imageInput}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          onImages(Array.from(e.target.files ?? []));
          e.target.value = ''; // so the same file can be picked again
        }}
      />
    </div>
  );
}
