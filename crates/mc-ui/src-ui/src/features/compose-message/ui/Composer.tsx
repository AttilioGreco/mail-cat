import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Paperclip, Reply, X } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/shared/lib/utils';
import { useComposeStore, type ComposeRequest } from '../model/compose-store';
import { useComposeForm } from '../model/useComposeForm';
import { useUnknownRecipients } from '../model/useUnknownRecipients';
import type { ComposeDto, ComposeMode } from '../model/composeTypes';
import { ComposeActions } from './ComposeActions';
import { ComposeAttachments } from './ComposeAttachments';
import { ComposeButton } from './ComposeButton';
import { ComposeConfirm } from './ComposeConfirm';
import { ComposeHeader } from './ComposeHeader';
import type { EditorHandle } from './editorParts';
import { QuotedText } from './QuotedText';
import { SendWarning } from './SendWarning';
import { useTranslation } from 'react-i18next';

// ponytail: split out, pull in Tiptap / CodeMirror + remark (MBs of source)
// that are dead weight until the user actually opens compose.
const SimpleEditor = lazy(() => import('./SimpleEditor').then((m) => ({ default: m.SimpleEditor })));
const MarkdownEditor = lazy(() => import('./MarkdownEditor').then((m) => ({ default: m.MarkdownEditor })));

const TITLES = {
  new: 'newMail',
  reply: 'common:reply',
  replyAll: 'title.replyAll',
  forward: 'common:forward',
  draft: 'title.draft',
} as const satisfies Record<ComposeMode, string>;

/** The one editor: a panel under the answered mail, or the whole reading column. */
export function Composer({ dto, request }: { dto: ComposeDto; request: ComposeRequest }) {
  const { t } = useTranslation(['compose-message', 'common']);
  const { inPane, expanded, takesFocus, setExpanded } = useComposeStore();
  const inline = !inPane;
  const form = useComposeForm(dto);
  const unknown = useUnknownRecipients(form.addresses, form.accountId);
  const [formatShown, setFormatShown] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const editor = useRef<EditorHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const toRecipients = dto.to.length === 0;

  // Typing on after sending or closing: the keys stay here, and do nothing.
  useEffect(() => {
    if (form.isLeaving && !document.activeElement?.closest('[role=alertdialog]')) root.current?.focus();
  }, [form.isLeaving]);
  const attach = () => fileInput.current?.click();

  const onKeys = (e: React.KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || form.confirm) return;
    const key = e.key.toLowerCase();
    if (key === 'enter' || (e.shiftKey && key === 'd')) void form.send();
    else if (key === 's' && !e.shiftKey) void form.saveNow();
    else if (key === 'k' && e.shiftKey) setPaletteOpen(!paletteOpen);
    else return;
    // Before the editor, which has its own use for some of these.
    e.preventDefault();
    e.stopPropagation();
  };

  const Editor = form.bodyKind === 'markdown' ? MarkdownEditor : SimpleEditor;
  const gutter = inline ? 'px-4 @[640px]:px-5' : 'px-5 @[640px]:px-10';
  const placeButtons = (
    <div className="-mr-2.5 -mt-0.5 flex shrink-0 items-center self-start">
      <ComposeButton
        icon={expanded ? Minimize2 : Maximize2}
        label={expanded ? t('window.reduce') : t('window.expand')}
        shrinks
        onClick={() => setExpanded(!expanded)}
      />
      <ComposeButton icon={X} label={t('common:close')} shrinks title={t('window.keepDraft')} onClick={() => void form.close()} />
    </div>
  );

  return (
    <div ref={root} tabIndex={-1} className="h-full outline-none">
      <div
        inert={form.isLeaving}
        onKeyDownCapture={onKeys}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          // The editor already took images dropped on it as inline images.
          if (e.defaultPrevented) return;
          e.preventDefault();
          form.addFiles(Array.from(e.dataTransfer.files));
        }}
        className={cn('@container flex h-full min-h-0 w-full flex-col', !inline && 'mx-auto', expanded && 'max-w-[800px]')}
      >
        <div className={cn('shrink-0', gutter)}>
          {inline ? (
            <div className="flex gap-2.5 border-b border-border pt-[9px] pb-2">
              <Reply size={16} className="mt-2 hidden shrink-0 text-accent @[560px]:block" />
              <div className="min-w-0 flex-1">
                <ComposeHeader form={form} identities={dto.identities} people={request.people} flagged={unknown} inline focusRecipients={false} />
              </div>
              {placeButtons}
            </div>
          ) : (
            <>
              <div className="flex h-[67px] items-center gap-4 border-b border-border *:self-center">
                <h1 className="text-xl font-semibold whitespace-nowrap text-foreground">{t(TITLES[request.mode])}</h1>
                <span className="min-w-0 flex-1 truncate pt-1 text-xs text-muted-foreground">{form.status}</span>
                {placeButtons}
              </div>
              <ComposeHeader
                form={form} identities={dto.identities} people={request.people} flagged={unknown}
                inline={false} focusRecipients={takesFocus && toRecipients}
              />
            </>
          )}
        </div>

        <div className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto pb-4', inline ? 'pt-3.5' : 'pt-[18px]', gutter)}>
          {!inline && (
            <input
              aria-label={t('subject')}
              placeholder={t('subject')}
              value={form.subject}
              onChange={(e) => form.setSubject(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
                e.preventDefault();
                editor.current?.focus();
              }}
              className="mb-4 w-full shrink-0 bg-transparent text-2xl leading-9 font-semibold text-foreground outline-none placeholder:text-muted-foreground"
            />
          )}
          <Suspense fallback={<div className="flex-1 text-sm text-muted-foreground">{t('loadingEditor')}</div>}>
            <Editor
              ref={editor}
              initialBody={form.initialBody}
              onBodyChange={form.setBody}
              onImageAdd={form.addImage}
              onSend={() => void form.send()}
              onSaveDraft={() => void form.saveNow()}
              onAttach={attach}
              onError={(message) => toast.error(message)}
              formatShown={formatShown}
              paletteOpen={paletteOpen}
              onPaletteChange={setPaletteOpen}
              signatureHtml={form.signatureHtml}
              quotedHtml={form.quotedHtml}
              autoFocus={takesFocus && (inline || !toRecipients)}
            />
          </Suspense>
          <div className="mt-3">
            <QuotedText
              signatureHtml={form.signatureHtml}
              quotedHtml={form.quotedHtml}
              onDrop={dto.mode === 'forward' && form.quotedHtml ? form.dropQuote : undefined}
              status={inline ? form.status : undefined}
            />
          </div>
          {!inline && (
            <div className="mt-6">
              <ComposeAttachments
                files={form.files} forwarded={form.forwarded} compact={false}
                onRemoveFile={form.removeFile} onRemoveForwarded={form.removeForwarded} onAdd={attach}
              />
            </div>
          )}
        </div>

        <div className={cn('flex shrink-0 flex-col gap-2 pb-3', gutter)}>
          {inline && (
            <ComposeAttachments
              files={form.files} forwarded={form.forwarded} compact
              onRemoveFile={form.removeFile} onRemoveForwarded={form.removeForwarded}
            />
          )}
          {form.missingAttachment && (
            <SendWarning text={t('warning.noAttachment')} action={t('warning.attach')} icon={Paperclip} onAction={attach} />
          )}
          {unknown.length > 0 && (
            <SendWarning
              text={t('warning.unknown', { count: unknown.length, total: form.addresses.length })}
              action={t('warning.check')}
              onAction={() => {
                const chips = root.current?.querySelectorAll<HTMLElement>('[data-slot=combobox-chip]');
                chips?.[form.addresses.indexOf(unknown[0])]?.focus();
              }}
            />
          )}
        </div>

        {inline && <div className="mx-4 h-px shrink-0 bg-border @[640px]:mx-5" />}
        <ComposeActions
          form={form}
          inline={inline}
          formatShown={formatShown}
          onToggleFormat={() => setFormatShown(!formatShown)}
          onAttach={attach}
          onImages={(files) => editor.current?.insertImages(files)}
          onTable={() => editor.current?.insertTable()}
        />

        <input
          ref={fileInput}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            form.addFiles(Array.from(e.target.files ?? []));
            e.target.value = ''; // so the same file can be picked again
          }}
        />
        <ComposeConfirm form={form} />
      </div>
    </div>
  );
}
