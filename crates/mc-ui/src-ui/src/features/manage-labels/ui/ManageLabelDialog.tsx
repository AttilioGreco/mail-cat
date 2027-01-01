import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Button } from '@/shared/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog';
import { Input } from '@/shared/ui/input';
import { useAccounts } from '@/entities/account';
import { useMailboxes, subscribedOnly } from '@/entities/mailbox';
import { useTranslation } from 'react-i18next';

interface LabelChange {
  label: string;
  into: string | null;
  merge: boolean;
  messages: number;
  accounts: {
    accountId: string;
    kind: string;
    messages: number;
    merges: boolean;
    rehomed: number;
    mailboxes: { label: string; into: string | null; how: string; messages: number }[];
  }[];
}

/** What the server's plan does to each mailbox. */
const HOW = {
  rename: 'how.rename',
  merge: 'how.merge',
  'create+move': 'how.createMove',
  delete: 'how.delete',
} as const;

const isHow = (how: string): how is keyof typeof HOW => how in HOW;

interface ManageLabelDialogProps {
  accountId: string;
  label: string;
  mode: 'rename' | 'delete';
  onClose: () => void;
}

/** Rename, move, merge or delete a label on every account of its group: shows the
 *  server's dry-run plan first, then runs it (in the background on the server). */
export function ManageLabelDialog({ accountId, label, mode, onClose }: ManageLabelDialogProps) {
  const { t } = useTranslation(['manage-labels', 'common']);
  const qc = useQueryClient();
  const accounts = useAccounts().data ?? [];
  const { data: mailboxes = [] } = useMailboxes(accountId);
  const [target, setTarget] = useState(label);
  const [debounced, setDebounced] = useState(label);
  const [mailOnly, setMailOnly] = useState(false);
  const renaming = mode === 'rename';

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(target.trim()), 300);
    return () => clearTimeout(timer);
  }, [target]);

  const unchanged = debounced === '' || debounced === label;
  const args = renaming ? { from: label, to: debounced, mailOnly } : { label };
  const command = renaming ? 'rename_label' : 'delete_label';
  const preview = useQuery({
    queryKey: [command, args],
    enabled: !renaming || !unchanged,
    retry: false,
    queryFn: () => invoke<LabelChange>(command, { ...args, dryRun: true }),
  });
  const run = useMutation({
    mutationFn: () => invoke<LabelChange>(command, { ...args, dryRun: false }),
    onSuccess: (r) => {
      toast.success(t('manage.queued', { count: r.messages }));
      const refresh = () => {
        for (const key of ['messages', 'conversations', 'thread', 'search', 'mailboxes', 'background-stats', 'label-colors'])
          qc.invalidateQueries({ queryKey: [key] });
      };
      refresh();
      // The server runs the change in the background and no event announces the
      // end, so refetch a few times while it lands.
      // ponytail: fixed polling, replace with a completion event if the server grows one.
      let n = 0;
      const timer = setInterval(() => (++n >= 10 ? clearInterval(timer) : refresh()), 3000);
      onClose();
    },
  });

  const report = renaming && unchanged ? undefined : preview.data;
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? id;
  const rehomed = report?.accounts.reduce((n, a) => n + a.rehomed, 0) ?? 0;
  const error = run.error ?? preview.error;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{renaming ? t('manage.renameTitle') : t('manage.deleteTitle')}</DialogTitle>
          <DialogDescription>
            {renaming ? t('manage.renameHelp') : t('manage.deleteHelp', { label })}
          </DialogDescription>
        </DialogHeader>

        {renaming && (
          <>
            <Input
              autoFocus
              list="manage-label-paths"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              aria-label={t('manage.newPath')}
            />
            <datalist id="manage-label-paths">
              {subscribedOnly(mailboxes)
                .filter((m) => m.kind === 'custom' && m.displayPath !== label)
                .map((m) => (
                  <option key={m.id} value={m.displayPath} />
                ))}
            </datalist>
            <label className="flex items-center gap-2 text-xs text-foreground">
              <input type="checkbox" checked={mailOnly} onChange={(e) => setMailOnly(e.target.checked)} />
              {t('manage.mailOnly')}
            </label>
          </>
        )}

        <div aria-live="polite" className="space-y-2 text-xs">
          {preview.isFetching && <p className="text-muted">{t('manage.computing')}</p>}
          {report && (
            <>
              {report.merge && (
                <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-destructive">
                  {t('manage.merge', { label: report.label, into: report.into ?? '' })}
                </p>
              )}
              <p className="text-foreground">
                {rehomed > 0
                  ? t('manage.involvedRehomed', { count: report.messages, rehomed: t('manage.rehomed', { count: rehomed }) })
                  : t('manage.involved', { count: report.messages })}
              </p>
              <ul className="space-y-1.5 text-muted">
                {report.accounts.map((a) => (
                  <li key={a.accountId}>
                    {t(a.merges ? 'manage.accountMerge' : 'manage.account', { name: accountName(a.accountId), count: a.messages })}
                    <ul className="pl-3">
                      {a.mailboxes.map((m) => (
                        <li key={m.label} className="truncate">
                          {isHow(m.how) ? t(HOW[m.how], { label: m.label }) : `${m.how} ${m.label}`}
                          {m.into && ` → ${m.into}`} ({m.messages})
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </>
          )}
          {error && <p role="alert" className="text-destructive">{String(error)}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:cancel')}
          </Button>
          <Button
            variant={renaming && !report?.merge ? 'default' : 'destructive'}
            disabled={!report || preview.isFetching || run.isPending}
            onClick={() => run.mutate()}
          >
            {!renaming ? t('common:delete') : report?.merge ? t('manage.mergeAction') : t('manage.renameAction')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
