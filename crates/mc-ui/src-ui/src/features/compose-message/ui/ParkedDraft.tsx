import { Pencil } from 'lucide-react';
import { useComposeStore } from '../model/compose-store';
import { useTranslation } from 'react-i18next';

/** The way back to the message being written, while something else is on screen. */
export function ParkedDraft() {
  const { t } = useTranslation('compose-message');
  const { request, slot, title, resume } = useComposeStore();
  if (!request || slot) return null;
  return (
    <button
      type="button"
      onClick={resume}
      className="flex h-[54px] w-full items-center gap-2.5 rounded-[10px] border border-accent bg-surface-hover px-3 text-left transition-colors hover:bg-surface-active"
    >
      <Pencil size={14} className="mb-4 shrink-0 text-accent" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-foreground">{title || t('newMail')}</span>
        <span className="block text-xs text-muted-foreground">{t('resume')}</span>
      </span>
    </button>
  );
}
