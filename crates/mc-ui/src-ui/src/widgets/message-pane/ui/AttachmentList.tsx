import { Download, FileText, RefreshCw } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatSize, type Attachment } from '@/shared/lib/attachments';
import { useTranslation } from 'react-i18next';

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
    <div className="mt-4 flex flex-wrap gap-2">
      {attachments.map((a) => (
        <AttachmentButton key={a.id} messageId={messageId} attachment={a} />
      ))}
    </div>
  );
}

function AttachmentButton({ messageId, attachment }: { messageId: string; attachment: Attachment }) {
  const { t } = useTranslation('message-pane');
  const filename = attachment.filename || t('attachment.fallbackName');
  const save = useMutation({
    mutationFn: () => invoke<string>('save_attachment', { messageId, attachmentId: attachment.id }),
    onSuccess: (path) =>
      toast.success(t('attachment.saved'), {
        description: path,
        action: {
          label: t('attachment.show'),
          onClick: () => void revealItemInDir(path).catch((e) => toast.error(String(e))),
        },
      }),
    onError: (e) => toast.error(t('attachment.failed', { name: filename, error: String(e) })),
  });

  return (
    <button
      type="button"
      onClick={() => save.mutate()}
      disabled={save.isPending}
      title={t('attachment.download', { name: filename })}
      className="flex h-[54px] w-full max-w-[300px] items-center gap-3 rounded-[10px] border border-border bg-surface px-3 text-left text-foreground transition-colors hover:bg-surface-hover disabled:opacity-60"
    >
      <FileText size={20} className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold">{filename}</span>
        <span className="block text-xs text-muted-foreground">{describe(attachment)}</span>
      </span>
      {save.isPending
        ? <RefreshCw size={16} className="shrink-0 animate-spin" />
        : <Download size={16} className="shrink-0 text-muted-foreground" />}
    </button>
  );
}

/** "PDF, 1,8 MB" */
function describe({ filename, size }: Attachment): string {
  const extension = /\.(\w{1,5})$/.exec(filename)?.[1].toUpperCase();
  return [extension, formatSize(size)].filter(Boolean).join(', ');
}
