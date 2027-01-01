import { RefreshCw } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { dateFnsLocale, i18n } from '@/shared/i18n';
import { Button } from '@/shared/ui/button';
import { cn } from '@/shared/lib/utils';
import { useAccounts, type Account } from '@/entities/account';
import { useSyncDav } from '../model/useSyncDav';
import { useTranslation } from 'react-i18next';

function describe(account: Account): string {
  const auth = account.auth;
  if (auth?.davLastError) return `${account.name}: ${auth.davLastError}`;
  if (!auth?.davLastSync) return i18n.t('sync-dav:neverSynced', { account: account.name });
  const ago = formatDistanceToNow(new Date(auth.davLastSync), { addSuffix: true, locale: dateFnsLocale() });
  return i18n.t('sync-dav:lastSync', { account: account.name, ago });
}

/** Syncs contacts and calendars now; `feature` picks the accounts it reports on. */
export function SyncDavButton({ feature }: { feature: 'contacts' | 'calendar' }) {
  const { t } = useTranslation('sync-dav');
  const accounts = (useAccounts().data ?? []).filter((a) => !a.auth || a.auth[feature].state === 'enabled');
  const sync = useSyncDav();
  const syncing = sync.isPending || accounts.some((a) => a.auth?.davSyncing);
  const tooltip = [t('refresh'), ...accounts.map(describe)].join('\n');

  return (
    <Button size="icon-sm" variant="ghost" title={tooltip} aria-label={t('refresh')} onClick={() => sync.mutate()}>
      <RefreshCw className={cn(syncing && 'animate-spin')} />
    </Button>
  );
}
