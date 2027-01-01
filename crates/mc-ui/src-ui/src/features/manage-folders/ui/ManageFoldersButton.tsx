import { useState } from 'react';
import { FolderTree } from 'lucide-react';
import { FoldersDialog } from './FoldersDialog';
import { useTranslation } from 'react-i18next';

/** Opens the folder subscription dialog of one account. */
export function ManageFoldersButton({ accountId, accountName }: { accountId: string; accountName: string }) {
  const { t } = useTranslation('manage-folders');
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        title={t('title')}
        onClick={() => setOpen(true)}
        className="rounded border border-border bg-background p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
      >
        <FolderTree size={13} />
      </button>
      <FoldersDialog open={open} accountId={accountId} accountName={accountName} onClose={() => setOpen(false)} />
    </>
  );
}
