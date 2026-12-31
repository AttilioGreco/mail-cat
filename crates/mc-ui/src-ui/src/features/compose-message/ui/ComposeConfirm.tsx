import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/shared/ui/alert-dialog';
import type { ComposeForm, Confirm } from '../model/useComposeForm';

const TEXTS: Record<Confirm, { title: string; description: string; action: string }> = {
  delete: {
    title: 'Eliminare la bozza?',
    description: 'Quello che hai scritto andrà perso, anche dalla cartella Bozze.',
    action: 'Elimina',
  },
  subject: { title: 'Inviare senza oggetto?', description: 'Il messaggio non ha un oggetto.', action: 'Invia comunque' },
  attachment: {
    title: 'Inviare senza allegato?',
    description: 'Parli di un allegato, ma non ce n’è nessuno.',
    action: 'Invia comunque',
  },
};

export function ComposeConfirm({ form }: { form: ComposeForm }) {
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
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Annulla</AlertDialogCancel>
          <AlertDialogAction variant={confirm === 'delete' ? 'destructive' : 'default'} onClick={go}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
