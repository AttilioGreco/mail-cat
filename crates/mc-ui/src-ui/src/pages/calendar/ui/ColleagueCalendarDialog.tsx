import { useEffect, useId, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Button } from '@/shared/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/shared/ui/dialog';
import { Input } from '@/shared/ui/input';
import { useSubscribeCalendar } from '@/entities/calendar';
import { useTranslation } from 'react-i18next';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ContactHit {
  display_name: string;
  all_emails: string[];
}

/** One address, with the contacts the account knows offered as suggestions. */
export function ColleagueCalendarDialog({ accountId, onClose }: { accountId: string | null; onClose: () => void }) {
  const { t } = useTranslation(['calendar', 'common']);
  const [email, setEmail] = useState('');
  const [hits, setHits] = useState<ContactHit[]>([]);
  const subscribe = useSubscribeCalendar();
  const listId = useId();
  const address = email.trim();

  useEffect(() => {
    if (!accountId || !address) return;
    let live = true;
    const timer = setTimeout(() => {
      invoke<ContactHit[]>('search_contacts', { query: address, limit: 8, requestingAccountId: accountId })
        .then((found) => live && setHits(found))
        .catch(() => live && setHits([]));
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [accountId, address]);

  const close = () => {
    setEmail('');
    subscribe.reset();
    onClose();
  };

  const submit = () => {
    if (!accountId || !EMAIL_RE.test(address)) return;
    subscribe.mutate({ accountId, email: address }, { onSuccess: close });
  };

  const code = subscribe.error == null ? null : String(subscribe.error);
  const failure =
    code === 'not_found' ? t('colleague.notFound') : code === 'forbidden' ? t('colleague.forbidden') : code;

  return (
    <Dialog open={accountId !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('addColleague')}</DialogTitle>
          <DialogDescription>{t('colleague.description')}</DialogDescription>
        </DialogHeader>
        <form
          id={listId}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Input
            type="email"
            autoFocus
            list={`${listId}-contacts`}
            placeholder={t('colleague.placeholder')}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              subscribe.reset();
            }}
          />
          <datalist id={`${listId}-contacts`}>
            {hits.flatMap((h) =>
              h.all_emails.map((a) => (
                <option key={a} value={a}>{h.display_name}</option>
              )),
            )}
          </datalist>
          {failure && <p className="mt-2 text-xs text-destructive">{failure}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={close}>{t('common:cancel')}</Button>
          <Button form={listId} type="submit" disabled={!EMAIL_RE.test(address) || subscribe.isPending}>
            {subscribe.isPending ? t('colleague.adding') : t('common:add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
