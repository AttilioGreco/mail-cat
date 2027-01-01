import { useImperativeHandle, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import type { EditorView } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import { TextStyle, Color } from '@tiptap/extension-text-style';
import { Placeholder } from '@tiptap/extensions';
import {
  Bold, Italic, Underline, List, ListOrdered, Quote, Link,
} from 'lucide-react';
import { extractImageFiles, toInlineImages } from '../lib/inlineImages';
import { sanitize } from '../lib/sanitize';
import { ComposeButton } from './ComposeButton';
import { CommandPalette, FormatBar, ToolBtn, ToolbarDivider, type EditorProps } from './editorParts';
import { useTranslation } from 'react-i18next';
import { i18n } from '@/shared/i18n';

// Tiptap's schema already drops anything it has no node for (scripts, forms,
// iframes, unknown attributes); DOMPurify on the way in is the second belt.
const EXTENSIONS = [
  StarterKit.configure({ link: { openOnClick: false, autolink: true } }),
  Image.configure({ inline: true }),
  Table,
  TableRow,
  TableHeader,
  TableCell,
  TextStyle,
  Color,
  // Asked for at every redraw, so it follows the language of an open editor.
  Placeholder.configure({ placeholder: () => i18n.t('compose-message:editor.placeholder') }),
];

function LinkBar({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const { t } = useTranslation('compose-message');
  const [url, setUrl] = useState(() => (editor.getAttributes('link').href as string | undefined) ?? '');
  const apply = () => {
    const href = url.trim();
    const chain = editor.chain().focus().extendMarkRange('link');
    (href ? chain.setLink({ href }) : chain.unsetLink()).run();
    onClose();
  };
  return (
    <div className="sticky -top-1 z-10 mb-2 flex shrink-0 items-center gap-2 rounded-[9px] border border-border bg-surface px-3 py-1.5">
      <input
        autoFocus
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); apply(); }
          // Stopped here so Escape closes the bar alone.
          else if (e.key === 'Escape') { e.stopPropagation(); onClose(); editor.commands.focus(); }
        }}
        placeholder={t('editor.linkPlaceholder')}
        className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted"
      />
      <button type="button" onClick={apply} className="text-xs text-accent hover:underline">{t('editor.applyLink')}</button>
    </div>
  );
}

export function SimpleEditor({
  ref, initialBody, onBodyChange, onImageAdd, onSend, onSaveDraft, onAttach, onError,
  formatShown, paletteOpen, onPaletteChange, autoFocus,
}: EditorProps) {
  const { t } = useTranslation('compose-message');
  const [linkOpen, setLinkOpen] = useState(false);

  const insertImages = (view: EditorView, files: File[]) => {
    for (const image of toInlineImages(files, onError)) {
      onImageAdd(image);
      const node = view.state.schema.nodes.image.create({
        src: image.url,
        alt: image.blob instanceof File ? image.blob.name : '',
      });
      view.dispatch(view.state.tr.replaceSelectionWith(node));
    }
    view.focus();
  };

  const editor = useEditor({
    extensions: EXTENSIONS,
    content: sanitize(initialBody),
    autofocus: autoFocus ? 'end' : false,
    onUpdate: ({ editor }) => onBodyChange(editor.isEmpty ? '' : editor.getHTML()),
    editorProps: {
      attributes: { class: 'mc-prose h-full text-[15px] leading-[26px]! text-foreground outline-none' },
      transformPastedHTML: sanitize,
      handleKeyDown: (_view, e) => {
        if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== 'k') return false;
        e.preventDefault();
        setLinkOpen(true);
        return true;
      },
      handlePaste: (view, e) => {
        const files = e.clipboardData ? extractImageFiles(e.clipboardData) : [];
        if (!files.length) return false;
        insertImages(view, files);
        return true;
      },
      handleDrop: (view, e) => {
        const files = e.dataTransfer ? extractImageFiles(e.dataTransfer) : [];
        if (!files.length) return false;
        // The composer treats a handled drop as "not an attachment".
        e.preventDefault();
        insertImages(view, files);
        return true;
      },
    },
  });

  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e?.isActive('bold') ?? false,
      italic: e?.isActive('italic') ?? false,
      underline: e?.isActive('underline') ?? false,
      bulletList: e?.isActive('bulletList') ?? false,
      orderedList: e?.isActive('orderedList') ?? false,
      blockquote: e?.isActive('blockquote') ?? false,
      link: e?.isActive('link') ?? false,
    }),
  });

  const insertTable = () => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();

  useImperativeHandle(ref, () => ({
    focus: () => editor?.commands.focus(),
    insertImages: (files) => editor && insertImages(editor.view, files),
    insertTable: () => insertTable(),
  }));

  const commands = [
    { id: 'send', label: t('palette.send') },
    { id: 'saveDraft', label: t('palette.saveDraft') },
    { id: 'attach', label: t('palette.attach') },
    { id: 'table', label: t('palette.table') },
  ] as const;

  const handlePaletteSelect = (id: (typeof commands)[number]['id']) => {
    onPaletteChange(false);
    if (id === 'send') onSend();
    else if (id === 'saveDraft') onSaveDraft();
    else if (id === 'attach') onAttach();
    else if (id === 'table') insertTable();
    requestAnimationFrame(() => editor?.commands.focus());
  };

  if (!editor) return null;
  const chain = () => editor.chain().focus();

  return (
    <div className="relative flex flex-1 shrink-0 flex-col">
      {formatShown && (
        <FormatBar>
          <ToolBtn icon={<Bold size={14} />} label={t('format.boldShortcut')} active={active.bold}
            onClick={() => chain().toggleBold().run()} />
          <ToolBtn icon={<Italic size={14} />} label={t('format.italicShortcut')} active={active.italic}
            onClick={() => chain().toggleItalic().run()} />
          <ToolBtn icon={<Underline size={14} />} label={t('format.underlineShortcut')} active={active.underline}
            onClick={() => chain().toggleUnderline().run()} />
          <ToolbarDivider />
          <ToolBtn icon={<List size={14} />} label={t('format.bulletList')} active={active.bulletList}
            onClick={() => chain().toggleBulletList().run()} />
          <ToolBtn icon={<ListOrdered size={14} />} label={t('format.numberedList')} active={active.orderedList}
            onClick={() => chain().toggleOrderedList().run()} />
          <ToolBtn icon={<Quote size={14} />} label={t('format.quote')} active={active.blockquote}
            onClick={() => chain().toggleBlockquote().run()} />
          <ToolbarDivider />
          <ToolBtn icon={<Link size={14} />} label={t('format.linkShortcut')} active={active.link || linkOpen}
            onClick={() => setLinkOpen((o) => !o)} />
        </FormatBar>
      )}

      {linkOpen && <LinkBar editor={editor} onClose={() => setLinkOpen(false)} />}

      {paletteOpen && (
        <CommandPalette
          items={commands}
          onClose={() => { onPaletteChange(false); editor.commands.focus(); }}
          onSelect={handlePaletteSelect}
        />
      )}

      <BubbleMenu
        editor={editor}
        options={{ placement: 'bottom-start' }}
        className="z-20 flex items-center gap-0.5 rounded-xl border border-muted-foreground/40 bg-surface p-1.5 shadow-lg"
        onMouseDown={(e) => e.preventDefault()} // keeps the selection it is about
      >
        <ComposeButton icon={Bold} label={t('format.bold')} pressed={active.bold} onClick={() => chain().toggleBold().run()} />
        <ComposeButton icon={Italic} label={t('format.italic')} pressed={active.italic} onClick={() => chain().toggleItalic().run()} />
        <ComposeButton icon={Link} label={t('format.link')} pressed={active.link} onClick={() => setLinkOpen(true)} />
        <ComposeButton icon={List} label={t('format.list')} pressed={active.bulletList} onClick={() => chain().toggleBulletList().run()} />
      </BubbleMenu>

      <EditorContent editor={editor} className="flex-1" />
    </div>
  );
}
