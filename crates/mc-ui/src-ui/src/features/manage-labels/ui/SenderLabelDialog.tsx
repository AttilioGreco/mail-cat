import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Button } from '@/shared/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog';
import { LabelChip } from '@/shared/ui/label-chip';
import { useAccounts } from '@/entities/account';
import { useMailboxes, subscribedOnly } from '@/entities/mailbox';
import { LabelCombobox, type LabelOption } from './LabelCombobox';
import { useTranslation } from 'react-i18next';

interface MatchReport {
  toLabel: number;
  toArchive: number;
  already: number;
  creates: boolean;
  accounts: { accountId: string; messages: number; archived: number; already: number; creates: boolean }[];
  sample: { messageId: string; subject: string; from: string }[];
}

interface SenderLabelDialogProps {
  accountId: string;
  email: string;
  onClose: () => void;
}

/** Label all the mail of one sender (or its domain), after showing how much that is. */
export function SenderLabelDialog({ accountId, email, onClose }: SenderLabelDialogProps) {
  const { t } = useTranslation(['manage-labels', 'common']);
  const qc = useQueryClient();
  const accounts = useAccounts().data ?? [];
  const { data: mailboxes = [] } = useMailboxes(accountId);
  const [label, setLabel] = useState<string | null>(null);
  const [byDomain, setByDomain] = useState(false);
  const [archive, setArchive] = useState(false);

  const domain = email.split('@')[1] ?? email;
  const args = {
    label,
    from: [byDomain ? domain : email],
    listId: [],
    accountId,
    archive,
  };
  const preview = useQuery({
    queryKey: ['assign-matching', args],
    enabled: label !== null,
    queryFn: () => invoke<MatchReport>('assign_matching_mail', { ...args, dryRun: true }),
  });
  const run = useMutation({
    mutationFn: () => invoke<MatchReport>('assign_matching_mail', { ...args, dryRun: false }),
    onSuccess: (r) => {
      toast.success(t('sender.queued', { count: r.toLabel }));
      for (const key of ['messages', 'conversations', 'thread', 'search', 'mailboxes', 'background-stats'])
        qc.invalidateQueries({ queryKey: [key] });
      onClose();
    },
  });

  const options: LabelOption[] = subscribedOnly(mailboxes)
    .filter((m) => m.kind === 'custom')
    .map((m) => ({ id: m.displayPath, path: m.displayPath, state: m.displayPath === label ? 'all' : 'none' }));
  const report = preview.data;
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? id;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85vh] overflow-y-auto sm:max-w-lg"
        onKeyDownCapture={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('sender.title')}</DialogTitle>
          <DialogDescription>{byDomain ? t('sender.wholeDomain', { domain }) : email}</DialogDescription>
        </DialogHeader>

        {label === null ? (
          <LabelCombobox options={options} onPick={(o) => setLabel(o.id)} onCreate={setLabel} />
        ) : (
          <div className="flex items-center gap-2 text-xs">
            <LabelChip name={label} />
            <button type="button" className="text-muted underline" onClick={() => setLabel(null)}>
              {t('sender.change')}
            </button>
          </div>
        )}

        <div className="space-y-1.5 text-xs text-foreground">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={byDomain} onChange={(e) => setByDomain(e.target.checked)} />
            {t('sender.byDomain', { domain })}
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={archive} onChange={(e) => setArchive(e.target.checked)} />
            {t('sender.archive')}
          </label>
        </div>

        {label !== null && (
          <div aria-live="polite" className="space-y-2 text-xs">
            {preview.isPending && <p className="text-muted">{t('sender.counting')}</p>}
            {preview.error && <p className="text-destructive">{String(preview.error)}</p>}
            {report && (
              <>
                <p className="text-foreground">
                  {/* A list of counts, each a text of its own. */}
                  {[
                    t('sender.toLabel', { count: report.toLabel }),
                    report.already > 0 ? t('sender.already', { count: report.already }) : null,
                    archive ? t('sender.removed', { count: report.toArchive }) : null,
                  ].filter(Boolean).join(', ')}.
                  {report.creates && ` ${t('sender.willCreate')}`}
                </p>
                {report.accounts.length > 1 && (
                  <ul className="space-y-0.5 text-muted">
                    {report.accounts.map((a) => (
                      <li key={a.accountId}>
                        {accountName(a.accountId)}: {a.messages}
                        {archive && t('sender.inArchive', { count: a.archived })}
                      </li>
                    ))}
                  </ul>
                )}
                {report.sample.length > 0 && (
                  <ul className="space-y-0.5 rounded-lg border border-border p-2 text-muted">
                    {report.sample.map((s) => (
                      <li key={s.messageId} className="truncate">
                        {s.subject || t('common:noSubject')} — {s.from}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        )}
        {run.error && <p role="alert" className="text-xs text-destructive">{String(run.error)}</p>}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:cancel')}
          </Button>
          <Button disabled={!report || report.toLabel === 0 || run.isPending} onClick={() => run.mutate()}>
            {report ? t('sender.run', { count: report.toLabel }) : t('sender.runUnknown')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
