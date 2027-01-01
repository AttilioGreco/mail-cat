import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { SimpleSelect } from '@/shared/ui/select';
import { DialogFooter } from '@/shared/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/shared/ui/alert-dialog';
import { useAccounts } from '@/entities/account';
import {
  useContactGroups, useCreateContact, useDeleteContact, useUpdateContact, type ContactEditorTarget,
} from '@/entities/contact';
import { fieldsFromForm, type ContactForm as Form } from '../lib/form';
import { useTranslation } from 'react-i18next';

const TEXTAREA =
  'min-h-16 w-full resize-y rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      {children}
    </label>
  );
}

const bookKey = (accountId: string, collection: string) => `${accountId}::${collection}`;

export function ContactForm({ target, initial, onClose }: { target: ContactEditorTarget; initial: Form; onClose: () => void }) {
  const { t } = useTranslation(['edit-contact', 'common']);
  const groups = useContactGroups(useAccounts().data ?? []);
  const create = useCreateContact();
  const update = useUpdateContact();
  const remove = useDeleteContact();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [form, setForm] = useState<Form>(initial);
  const [book, setBook] = useState('');
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const contact = target.mode === 'edit' ? target.contact : null;
  const books = groups.flatMap((g) =>
    g.books.filter((b) => !b.readOnly).map((b) => ({
      value: bookKey(g.account.id, b.collection),
      label: `${b.name} · ${g.account.name}`,
      accountId: g.account.id,
      collection: b.collection,
    })),
  );
  // Resolved at render: the books may still be loading when the dialog opens.
  const chosen = books.find((b) => b.value === book) ?? books[0];
  const fields = fieldsFromForm(form);
  const busy = create.isPending || update.isPending || remove.isPending;
  const canSave = fields !== null && (contact !== null || chosen !== undefined) && !busy;

  const save = async () => {
    if (!fields) return;
    try {
      if (contact) await update.mutateAsync({ accountId: contact.accountId, contactId: contact.id, fields });
      else if (chosen) await create.mutateAsync({ accountId: chosen.accountId, addressBook: chosen.collection, fields });
      onClose();
    } catch (e) {
      toast.error(t('saveFailed', { error: String(e) }));
    }
  };

  const doDelete = async () => {
    if (!contact) return;
    try {
      await remove.mutateAsync({ accountId: contact.accountId, contactId: contact.id });
      onClose();
    } catch (e) {
      toast.error(t('deleteFailed', { error: String(e) }));
    }
  };

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) void save();
      }}
    >
      <Input autoFocus placeholder={t('name')} value={form.displayName} onChange={(e) => set('displayName', e.target.value)} />
      {!contact && (
        <Field label={t('book')}>
          <SimpleSelect
            value={chosen?.value ?? ''}
            onChange={setBook}
            items={books.length > 0 ? books : [{ value: '', label: t('noWritableBook') }]}
          />
        </Field>
      )}
      <Field label={t('emails')}>
        <textarea className={TEXTAREA} value={form.emails} onChange={(e) => set('emails', e.target.value)} />
      </Field>
      <Field label={t('phones')}>
        <textarea className={TEXTAREA} value={form.phones} onChange={(e) => set('phones', e.target.value)} />
      </Field>
      <Field label={t('organization')}>
        <Input value={form.organization} onChange={(e) => set('organization', e.target.value)} />
      </Field>
      <Field label={t('notes')}>
        <textarea className={TEXTAREA} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>

      <DialogFooter>
        {contact && (
          <Button type="button" variant="destructive" className="sm:mr-auto" disabled={busy} onClick={() => setConfirmDelete(true)}>
            {t('common:delete')}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onClose}>
          {t('common:cancel')}
        </Button>
        <Button type="submit" disabled={!canSave}>
          {t('common:save')}
        </Button>
      </DialogFooter>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('delete.title')}</AlertDialogTitle>
            <AlertDialogDescription>{t('delete.text')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void doDelete()}>
              {t('common:delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
