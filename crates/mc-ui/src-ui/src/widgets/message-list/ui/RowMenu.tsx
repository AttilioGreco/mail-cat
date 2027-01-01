import { Archive, MailOpen } from 'lucide-react';
import { LabelMenuItems } from '@/features/manage-labels';
import { ContextMenu } from '@/shared/ui/ContextMenu';
import type { ActionTarget } from '../model/useListActions';
import { useTranslation } from 'react-i18next';

const MENU_ITEM =
  'flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-surface-hover';

interface RowMenuProps {
  x: number;
  y: number;
  /** What the menu acts on, at least one. */
  targets: ActionTarget[];
  onArchive: () => void;
  onSetRead: (read: boolean) => void;
  onClose: () => void;
}

export function RowMenu({ x, y, targets, onArchive, onSetRead, onClose }: RowMenuProps) {
  const { t } = useTranslation('common');
  const senders = new Set(targets.map((m) => m.fromEmail));
  // Opening the row marks it read meanwhile: do what the menu says, not the opposite of what is now.
  const allRead = targets.every((m) => m.isRead);
  const thenClose = (action: () => void) => () => {
    action();
    onClose();
  };
  return (
    <ContextMenu x={x} y={y} onClose={onClose}>
      <LabelMenuItems
        accountId={targets[0].accountId}
        messages={targets}
        senderEmail={senders.size === 1 ? targets[0].fromEmail : undefined}
        onDone={onClose}
      />
      <button type="button" className={MENU_ITEM} onClick={thenClose(onArchive)}>
        <Archive size={14} className="shrink-0" />
        {t('archive')}
      </button>
      <button type="button" className={MENU_ITEM} onClick={thenClose(() => onSetRead(!allRead))}>
        <MailOpen size={14} className="shrink-0" />
        {allRead ? t('markUnread') : t('markRead')}
      </button>
    </ContextMenu>
  );
}
