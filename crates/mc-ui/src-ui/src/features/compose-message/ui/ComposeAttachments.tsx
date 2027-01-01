import { FileText, Plus, X } from 'lucide-react';
import { formatSize } from '@/shared/lib/attachments';
import { cn } from '@/shared/lib/utils';
import type { ForwardedAttachment } from '../model/composeTypes';
import { useTranslation } from 'react-i18next';

interface ComposeAttachmentsProps {
  files: File[];
  forwarded: ForwardedAttachment[];
  compact: boolean;
  onRemoveFile(index: number): void;
  onRemoveForwarded(id: string): void;
  onAdd?: () => void;
}

/** The files that go with the message. */
export function ComposeAttachments({
  files,
  forwarded,
  compact,
  onRemoveFile,
  onRemoveForwarded,
  onAdd,
}: ComposeAttachmentsProps) {
  const { t } = useTranslation(['compose-message', 'common']);
  if (files.length === 0 && forwarded.length === 0) return null;

  const totalSize = files.reduce((total, file) => total + file.size, 0)
    + forwarded.reduce((total, file) => total + file.size, 0);
  const count = files.length + forwarded.length;
  const summary = files.length === 0 ? 'attachments.originalSummary' : 'attachments.summary';

  return (
    <section className="shrink-0">
      {!compact && (
        <h3 className="text-xs font-semibold text-muted-foreground">
          {t(summary, { count, size: formatSize(totalSize) })}
        </h3>
      )}
      <div className={`flex flex-wrap ${compact ? 'max-h-[76px] gap-2 overflow-y-auto' : 'mt-[9px] gap-3'}`}>
        {files.map((file, index) => (
          <AttachmentCard
            key={`${file.name}-${index}`}
            compact={compact}
            name={file.name}
            size={formatSize(file.size)}
            onRemove={() => onRemoveFile(index)}
          />
        ))}
        {forwarded.map((file) => (
          <AttachmentCard
            key={file.id}
            compact={compact}
            name={file.filename}
            size={t('attachments.included', { size: formatSize(file.size) })}
            onRemove={() => onRemoveForwarded(file.id)}
          />
        ))}
        {!compact && onAdd && (
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex h-11 items-center gap-1.5 rounded-[9px] px-3 text-[13px] font-medium text-foreground hover:bg-surface-hover"
          >
            <Plus className="size-4" />
            {t('common:add')}
          </button>
        )}
      </div>
    </section>
  );
}

interface AttachmentCardProps {
  compact: boolean;
  name: string;
  size: string;
  onRemove(): void;
}

function AttachmentCard({ compact, name, size, onRemove }: AttachmentCardProps) {
  const { t } = useTranslation('compose-message');
  return (
    <div className={cn('flex shrink-0 items-center gap-2', compact ? 'h-[34px] w-[200px] rounded-lg bg-surface-active px-2.5' : 'h-11 w-[236px] rounded-[9px] border border-border bg-surface px-3')}>
      <FileText className="size-4 shrink-0 text-accent" />
      <span className={cn('flex min-w-0 flex-1', compact ? 'items-center gap-2' : 'flex-col')}>
        <span className={cn('min-w-0 truncate font-medium text-foreground', compact ? 'flex-1 text-xs' : 'text-[13px] leading-[18px]')} title={name}>{name}</span>
        <span className="shrink-0 text-[11px] leading-4 text-muted-foreground">{size}</span>
      </span>
      <button
        type="button"
        onClick={onRemove}
        title={t('attachments.remove', { name })}
        aria-label={t('attachments.remove', { name })}
        className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
