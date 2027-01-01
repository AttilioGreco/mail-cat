import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/shared/ui/alert-dialog';
import type { ComposeForm, Confirm } from '../model/useComposeForm';
import { useTranslation } from 'react-i18next';

const TEXTS = {
  delete: { title: 'confirm.deleteTitle', description: 'confirm.deleteText', action: 'common:delete' },
  subject: { title: 'confirm.subjectTitle', description: 'confirm.subjectText', action: 'confirm.sendAnyway' },
  attachment: { title: 'confirm.attachmentTitle', description: 'warning.noAttachment', action: 'confirm.sendAnyway' },
} as const satisfies Record<Confirm, { title: string; description: string; action: string }>;

export function ComposeConfirm({ form }: { form: ComposeForm }) {
  const { t } = useTranslation(['compose-message', 'common']);
  const { confirm, setConfirm } = form;
  if (!confirm) return null;
  const { title, description, action } = TEXTS[confirm];
  const go = () => {
    if (confirm === 'delete') form.remove();
    else void form.send(confirm === 'subject' ? ['subject'] : ['subject', 'attachment']);
  };
  return (
    <AlertDialog open onOpenChange={(open) => !open && setConfirm(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(title)}</AlertDialogTitle>
          <AlertDialogDescription>{t(description)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common:cancel')}</AlertDialogCancel>
          <AlertDialogAction variant={confirm === 'delete' ? 'destructive' : 'default'} onClick={go}>{t(action)}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
