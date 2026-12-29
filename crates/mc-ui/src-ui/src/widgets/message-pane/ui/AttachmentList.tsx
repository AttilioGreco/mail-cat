import { Download, Paperclip, RefreshCw } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatSize, type Attachment } from '@/shared/lib/attachments';

interface AttachmentListProps {
  messageId: string;
  attachments: Attachment[];
}

/** The files of a message; clicking one saves it to the downloads folder.
 *  ponytail: embedded images are listed too, signature logos included, because
 *  EmailContent does not show `cid:` images. Hide them here once it does. */
export function AttachmentList({ messageId, attachments }: AttachmentListProps) {
  if (!attachments.length) return null;
  return (
    <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-3">
      {attachments.map((a) => (
        <AttachmentButton key={a.id} messageId={messageId} attachment={a} />
      ))}
    </div>
  );
}

function AttachmentButton({ messageId, attachment }: { messageId: string; attachment: Attachment }) {
  const save = useMutation({
    mutationFn: () => invoke<string>('save_attachment', { messageId, attachmentId: attachment.id }),
    onSuccess: (path) =>
      toast.success('Allegato salvato', {
        description: path,
        action: {
          label: 'Mostra',
          onClick: () => void revealItemInDir(path).catch((e) => toast.error(String(e))),
        },
      }),
    onError: (e) => toast.error(`Download di «${attachment.filename}» non riuscito: ${String(e)}`),
  });

  return (
    <button
      type="button"
      onClick={() => save.mutate()}
      disabled={save.isPending}
      title={`Scarica ${attachment.filename}`}
      className="flex items-center gap-2 rounded border border-border bg-surface px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-surface-hover disabled:opacity-60"
    >
      <Paperclip size={12} className="shrink-0 text-muted" />
      <span className="max-w-[240px] truncate">{attachment.filename}</span>
      <span className="shrink-0 text-muted">{formatSize(attachment.size)}</span>
      {save.isPending
        ? <RefreshCw size={12} className="shrink-0 animate-spin" />
        : <Download size={12} className="shrink-0 text-muted" />}
    </button>
  );
}
