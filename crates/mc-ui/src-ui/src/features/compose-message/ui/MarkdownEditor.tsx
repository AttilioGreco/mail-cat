import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import CodeMirror, { type ReactCodeMirrorRef } from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { Prec } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { Bold, Italic, Code, Link, List, Minus, Eye, FileCode } from 'lucide-react';
import { markdownToPreviewHtml } from '@/shared/lib/markdownPreview';
import { extractImageFiles, toInlineImages } from '../lib/inlineImages';
import { sanitize } from '../lib/sanitize';
import { CommandPalette, FormatBar, ToolBtn, type EditorProps } from './editorParts';
import { useTranslation } from 'react-i18next';
import { i18n } from '@/shared/i18n';

type ViewMode = 'write' | 'preview';

// ── CodeMirror theme ─────────────────────────────────────────────────────────
// Uses the app's CSS variables (defined in globals.css as space-separated HSL
// components, so they must be wrapped in hsl()).

const mailCatTheme = EditorView.theme({
  '&': {
    color: 'hsl(var(--foreground))',
    backgroundColor: 'transparent',
    fontSize: '15px',
    fontFamily: 'inherit',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: '26px',
  },
  '.cm-content': {
    padding: '0',
    caretColor: 'hsl(var(--foreground))',
  },
  '.cm-line': { padding: '0' },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'hsl(var(--foreground))',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'rgba(59,130,246,0.18)',
  },
  '.cm-activeLine': { backgroundColor: 'transparent' },
  '.cm-gutters': { display: 'none' },
  // Markdown syntax colours
  '.tok-heading': { color: 'hsl(var(--accent))', fontWeight: '600' },
  '.tok-strong':  { fontWeight: '700' },
  '.tok-emphasis': { fontStyle: 'italic' },
  '.tok-monospace, .tok-code': { color: '#fbbf24', fontFamily: 'monospace' },
  '.tok-link': { color: 'hsl(var(--accent))', textDecoration: 'underline' },
  '.tok-url':  { color: 'hsl(var(--muted-foreground))' },
  '.tok-quote': { color: 'hsl(var(--muted-foreground))', fontStyle: 'italic' },
  '.cm-placeholder': { color: 'hsl(var(--muted))' },
}, { dark: true });

// CodeMirror's default drop handler pastes dropped files in as text. Claim
// file drops so they reach React instead: images become inline images here,
// anything else bubbles up to the composer as an attachment.
const fileDrops = EditorView.domEventHandlers({
  drop: (e) => !!e.dataTransfer?.files.length,
});

// The sample goes into the mail, so it is read when the command runs.
type Wrap = [prefix: string, suffix: string, sample: () => string];
const sample = (key: 'bold' | 'italic' | 'code' | 'link' | 'item') => () => i18n.t(`compose-message:sample.${key}`);
const nothing = () => '';
const WRAPS = {
  bold: ['**', '**', sample('bold')],
  italic: ['*', '*', sample('italic')],
  code: ['`', '`', sample('code')],
  link: ['[', '](url)', sample('link')],
  list: ['- ', '', sample('item')],
  hr: ['\n---\n', '', nothing],
} satisfies Record<string, Wrap>;

function wrapSelection(view: EditorView, ...[prefix, suffix, placeholder]: Wrap) {
  const { from, to } = view.state.selection.main;
  const selected = from === to ? placeholder() : view.state.sliceDoc(from, to);
  view.dispatch({
    changes: { from, to, insert: prefix + selected + suffix },
    selection: { anchor: from + prefix.length + selected.length + suffix.length },
  });
  view.focus();
}

// The shortcuts the toolbar advertises. Highest precedence so they beat the
// default keymap; Mod-Shift-K (palette) is a different chord and not matched.
const shortcut = (key: string, wrap: Wrap) => ({
  key,
  run: (view: EditorView) => (wrapSelection(view, ...wrap), true),
});

const EXTENSIONS = [
  Prec.highest(keymap.of([
    shortcut('Mod-b', WRAPS.bold),
    shortcut('Mod-i', WRAPS.italic),
    shortcut('Mod-e', WRAPS.code),
    shortcut('Mod-k', WRAPS.link),
  ])),
  markdown(),
  mailCatTheme,
  fileDrops,
];

// ── Toolbar ──────────────────────────────────────────────────────────────────

function Toolbar({
  viewMode, onViewMode,
  onBold, onItalic, onCode, onLink, onList, onHr,
}: {
  viewMode: ViewMode;
  onViewMode: (m: ViewMode) => void;
  onBold: () => void; onItalic: () => void; onCode: () => void;
  onLink: () => void; onList: () => void;  onHr: () => void;
}) {
  const { t } = useTranslation('compose-message');
  return (
    <FormatBar>
      <div className="flex items-center rounded-md border border-border mr-2">
        <ToolBtn icon={<FileCode size={13} />} label={t('format.write')}
          active={viewMode === 'write'} onClick={() => onViewMode('write')}
          className="rounded-l-md rounded-r-none border-0" />
        <div className="h-4 w-px bg-border" />
        <ToolBtn icon={<Eye size={13} />} label={t('format.preview')}
          active={viewMode === 'preview'} onClick={() => onViewMode('preview')}
          className="rounded-r-md rounded-l-none border-0" />
      </div>

      {viewMode === 'write' && (
        <>
          <ToolBtn icon={<Bold size={14} />}   label={t('format.boldShortcut')} onClick={onBold} />
          <ToolBtn icon={<Italic size={14} />} label={t('format.italicShortcut')} onClick={onItalic} />
          <ToolBtn icon={<Code size={14} />}   label={t('format.codeShortcut')} onClick={onCode} />
          <ToolBtn icon={<Link size={14} />}   label={t('format.linkShortcut')} onClick={onLink} />
          <ToolBtn icon={<List size={14} />}   label={t('format.markdownList')} onClick={onList} />
          <ToolBtn icon={<Minus size={14} />}  label={t('format.separator')} onClick={onHr} />
        </>
      )}
    </FormatBar>
  );
}

// ── Preview ───────────────────────────────────────────────────────────────────

function PreviewPane({ markdown: md, quotedHtml, signatureHtml }: {
  markdown: string;
  quotedHtml: string | null;
  signatureHtml: string | null;
}) {
  const [html, setHtml] = useState('');
  useEffect(() => {
    let stale = false;
    let fullMd = md;
    // btoa only takes Latin-1: go through UTF-8 bytes first.
    const b64 = (h: string) => btoa(String.fromCharCode(...new TextEncoder().encode(h)));
    if (signatureHtml) fullMd += `\n<!-- signature-block: ${b64(signatureHtml)} -->`;
    if (quotedHtml) fullMd += `\n<!-- quoted-block: ${b64(quotedHtml)} -->`;
    void markdownToPreviewHtml(fullMd).then((out) => {
      if (!stale) setHtml(sanitize(out));
    });
    return () => { stale = true; };
  }, [md, quotedHtml, signatureHtml]);
  return (
    <div
      className="mc-prose text-[15px] text-foreground"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

// ── MarkdownEditor (root) ─────────────────────────────────────────────────────

export function MarkdownEditor({
  ref, initialBody, onBodyChange, onImageAdd, onSend, onSaveDraft, onAttach, onError,
  formatShown, paletteOpen, onPaletteChange, signatureHtml, quotedHtml, autoFocus,
}: EditorProps) {
  const { t } = useTranslation('compose-message');
  const [viewMode, setViewMode] = useState<ViewMode>('write');
  const [currentMd, setCurrentMd] = useState(initialBody);
  // The latest text, readable between renders: images are appended in a loop.
  const mdRef = useRef(initialBody);
  const cmRef = useRef<ReactCodeMirrorRef>(null);

  const setMd = useCallback((md: string) => {
    mdRef.current = md;
    setCurrentMd(md);
    onBodyChange(md);
  }, [onBodyChange]);

  const insert = (...args: Wrap) => {
    const view = cmRef.current?.view;
    if (view) wrapSelection(view, ...args);
  };
  const actions = {
    bold: () => insert(...WRAPS.bold),
    italic: () => insert(...WRAPS.italic),
    code: () => insert(...WRAPS.code),
    link: () => insert(...WRAPS.link),
    list: () => insert(...WRAPS.list),
    hr: () => insert(...WRAPS.hr),
  };

  const addImages = (files: File[]) => {
    for (const image of toInlineImages(files, onError)) {
      onImageAdd(image);
      setMd(`${mdRef.current}\n![${image.blob instanceof File ? image.blob.name : ''}](${image.url})\n`);
    }
  };

  const insertTable = () => insert(i18n.t('compose-message:sample.table'), '', nothing);

  useImperativeHandle(ref, () => ({
    focus: () => cmRef.current?.view?.focus(),
    insertImages: addImages,
    insertTable,
  }));

  const handleDrop = (e: React.DragEvent) => {
    const files = extractImageFiles(e.dataTransfer);
    if (!files.length) return;
    e.preventDefault();
    addImages(files);
  };

  const commands = [
    { id: 'send', label: t('palette.send') },
    { id: 'saveDraft', label: t('palette.saveDraft') },
    { id: 'attach', label: t('palette.attach') },
    { id: 'table', label: t('palette.table') },
    { id: 'codeBlock', label: t('palette.codeBlock') },
  ] as const;

  const handlePaletteSelect = (id: (typeof commands)[number]['id']) => {
    onPaletteChange(false);
    if (id === 'send') onSend();
    else if (id === 'saveDraft') onSaveDraft();
    else if (id === 'attach') onAttach();
    else if (id === 'codeBlock') insert('```\n', '\n```', sample('code'));
    else if (id === 'table') insertTable();
    requestAnimationFrame(() => cmRef.current?.view?.focus());
  };

  return (
    <div
      className="relative flex flex-1 shrink-0 flex-col"
      onDrop={handleDrop}
      onDragOver={(e) => e.preventDefault()}
    >
      {(formatShown || viewMode === 'preview') && (
        <Toolbar
          viewMode={viewMode} onViewMode={setViewMode}
          onBold={actions.bold} onItalic={actions.italic} onCode={actions.code}
          onLink={actions.link} onList={actions.list} onHr={actions.hr}
        />
      )}

      {paletteOpen && (
        <CommandPalette
          items={commands}
          onClose={() => { onPaletteChange(false); cmRef.current?.view?.focus(); }}
          onSelect={handlePaletteSelect}
        />
      )}

      {viewMode === 'write' ? (
        <CodeMirror
          ref={cmRef}
          value={currentMd}
          onChange={setMd}
          extensions={EXTENSIONS}
          placeholder={t('editor.placeholder')}
          autoFocus={autoFocus}
          className="flex-1"
          basicSetup={{
            lineNumbers: false,
            foldGutter: false,
            dropCursor: true,
            allowMultipleSelections: false,
            indentOnInput: false,
            bracketMatching: false,
            closeBrackets: false,
            autocompletion: false,
            rectangularSelection: false,
            highlightActiveLine: false,
            highlightSelectionMatches: false,
            closeBracketsKeymap: false,
            searchKeymap: false,
          }}
        />
      ) : (
        <PreviewPane markdown={currentMd} quotedHtml={quotedHtml} signatureHtml={signatureHtml} />
      )}
    </div>
  );
}
