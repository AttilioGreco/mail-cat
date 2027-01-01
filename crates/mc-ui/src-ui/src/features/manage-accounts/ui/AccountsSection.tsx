import { useEffect, useState, type ReactNode } from 'react';
import { Plus, RefreshCw, RotateCw, Trash2, AlertCircle, KeyRound, CheckCircle2 } from 'lucide-react';
import { ProgressRow } from '@/shared/ui/progress-row';
import {
  useAccounts,
  useAccountStats,
  progressPercent,
  useSyncStore,
  authLabel,
  authState,
  useSecondsUntil,
  type Account,
  type AuthState,
  type FeatureStatus,
  type BodyBatch,
} from '@/entities/account';
import {
  useOAuthLogin,
  useRemoveAccount,
  useRestartAccount,
  useSetAccountPassword,
  useSetMailboxModel,
  useSyncNow,
} from '../model/useAccountMutations';
import { AddAccountDialog } from './AddAccountDialog';
import { SimpleSelect } from '@/shared/ui/select';
import { Trans, useTranslation } from 'react-i18next';

export function AccountsSection({ accountActions }: { accountActions?: (account: Account) => ReactNode }) {
  const { t } = useTranslation(['manage-accounts', 'common']);
  const { data: accounts = [], isLoading, error } = useAccounts();
  const [addOpen, setAddOpen] = useState(false);

  return (
    <section className="space-y-4">
      <header className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-foreground">{t('title')}</h2>
          <p className="text-xs text-muted">{t('subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-xs font-medium text-accent-foreground transition-colors hover:bg-accent/90"
        >
          <Plus size={13} />
          {t('add')}
        </button>
      </header>

      {isLoading && (
        <p className="flex items-center gap-2 text-xs text-muted">
          <RefreshCw size={12} className="animate-spin" />
          {t('loading')}
        </p>
      )}

      {error && (
        <p className="flex items-center gap-2 text-xs text-destructive">
          <AlertCircle size={12} />
          {t('unreachable')}
        </p>
      )}

      {!isLoading && accounts.length === 0 && (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted">
          {t('none')}
        </p>
      )}

      <div className="space-y-3">
        {accounts.map((account) => (
          <AccountCard key={account.id} account={account} actions={accountActions?.(account)} />
        ))}
      </div>

      <AddAccountDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onAdded={() => setAddOpen(false)}
      />
    </section>
  );
}

function AccountCard({
  account,
  actions,
}: {
  account: Account;
  /** Buttons other features add next to the built-in ones. */
  actions?: ReactNode;
}) {
  const { t } = useTranslation(['manage-accounts', 'common']);
  const { data: stats } = useAccountStats(account.id);
  const progress = useSyncStore((s) => s.byAccount[account.id]);
  const lastBatch = useSyncStore((s) => s.lastBodyBatch[account.id]);
  const syncNow = useSyncNow();
  const removeAccount = useRemoveAccount();
  const restartAccount = useRestartAccount();
  const { reauth, event: reauthEvent, pending: reauthPending } = useOAuthLogin();
  // The oauth:event stream is global: only the card that started the login shows its progress.
  const [reauthStarted, setReauthStarted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // A rejected password is what the user came here to fix.
  const [editingPassword, setEditingPassword] = useState(() => authState(account) === 'credentials_rejected');

  const livePercent = progressPercent(progress);
  // The body backfill worker runs continuously in the background and never
  // "finishes", so it must not count as an active sync — otherwise the spinner
  // never stops and the sync button stays disabled forever.
  const syncing =
    !!progress &&
    progress.phase !== 'complete' &&
    progress.phase !== 'error' &&
    progress.phase !== 'fetching_bodies';

  // Envelopes still to fetch vs bodies still to download — two different backlogs.
  const missingEnvelopes = stats ? Math.max(0, stats.totalMessages - stats.syncedMessages) : 0;

  return (
    <article className="rounded-lg border border-border bg-surface p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium text-foreground">{account.name}</span>
            <StatusBadge account={account} />
          </div>
          <p className="truncate text-xs text-muted">{account.email}</p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {actions}
          <button
            type="button"
            title={t('card.syncNow')}
            disabled={syncNow.isPending || syncing}
            onClick={() => syncNow.mutate(account.id)}
            className="rounded border border-border bg-background p-1.5 text-muted hover:bg-surface-hover hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw size={13} className={syncing ? 'animate-spin' : undefined} />
          </button>
          <button
            type="button"
            title={t('card.restart')}
            disabled={restartAccount.isPending}
            onClick={() => restartAccount.mutate(account.id)}
            className="rounded border border-border bg-background p-1.5 text-muted hover:bg-surface-hover hover:text-foreground disabled:opacity-50"
          >
            <RotateCw size={13} className={restartAccount.isPending ? 'animate-spin' : undefined} />
          </button>
          {account.auth?.oauthProvider && (
            <button
              type="button"
              disabled={reauthStarted && reauthPending}
              onClick={() => {
                setReauthStarted(true);
                reauth(account.id);
              }}
              className="flex items-center gap-1.5 rounded border border-border bg-background px-2 py-1.5 text-xs text-foreground hover:bg-surface-hover disabled:opacity-50"
            >
              {reauthStarted && reauthPending ? t('common:openBrowser') : t('common:reauthenticate')}
            </button>
          )}
          <button
            type="button"
            title={t('card.password')}
            onClick={() => setEditingPassword((v) => !v)}
            className="rounded border border-border bg-background p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
          >
            <KeyRound size={13} />
          </button>
          <button
            type="button"
            title={t('card.remove')}
            onClick={() => setConfirming(true)}
            className="rounded border border-border bg-background p-1.5 text-muted hover:bg-surface-hover hover:text-destructive"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {stats && (
        <div className="mt-3 space-y-2">
          <ProgressRow
            label={t('card.downloaded')}
            done={stats.syncedMessages}
            total={stats.totalMessages}
            missingLabel={t('card.toDownload', { count: missingEnvelopes })}
          />
          <ProgressRow
            label={t('card.bodies')}
            done={stats.syncedMessages - stats.pendingBodies}
            total={stats.syncedMessages}
            missingLabel={t('card.queued', { count: stats.pendingBodies })}
          />
          {lastBatch && stats.pendingBodies > 0 && <BodyBatchLine batch={lastBatch} />}
        </div>
      )}

      {account.auth?.taskError && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-destructive">
          <AlertCircle size={10} />
          <span>{t('card.taskError', { error: account.auth.taskError })}</span>
        </p>
      )}
      {restartAccount.isError && (
        <p className="mt-2 text-xs text-destructive">{String(restartAccount.error)}</p>
      )}

      {reauthStarted && reauthEvent?.kind === 'failed' && (
        <p className="mt-2 text-xs text-destructive">{reauthEvent.message}</p>
      )}

      <MailboxModelField account={account} />

      {account.auth && <DavFeatures contacts={account.auth.contacts} calendar={account.auth.calendar} />}

      {progress && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted">
          {syncing && <RefreshCw size={10} className="animate-spin" />}
          {progress.phase === 'complete' && <CheckCircle2 size={10} className="text-accent" />}
          {progress.phase === 'error' && <AlertCircle size={10} className="text-destructive" />}
          <span className="truncate">{progress.message ?? progress.phase}</span>
          {/* No total means there is nothing left to do — showing 0% would read as stuck. */}
          {livePercent !== null && <span>· {livePercent}%</span>}
        </p>
      )}

      {editingPassword && (
        <PasswordForm
          accountId={account.id}
          onDone={() => setEditingPassword(false)}
          onCancel={() => setEditingPassword(false)}
        />
      )}

      {confirming && (
        <div className="mt-3 rounded border border-destructive/40 bg-background p-3">
          <p className="text-xs text-foreground">
            <Trans t={t} i18nKey="card.confirmRemove" components={{ email: <strong>{account.email}</strong> }} />
          </p>
          {removeAccount.isError && (
            <p className="mt-1 text-xs text-destructive">{String(removeAccount.error)}</p>
          )}
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={removeAccount.isPending}
              onClick={() =>
                removeAccount.mutate(account.id, {
                  onSuccess: () => setConfirming(false),
                })
              }
              className="rounded bg-destructive px-2.5 py-1.5 text-xs font-medium text-destructive-foreground disabled:opacity-50"
            >
              {removeAccount.isPending ? t('card.removing') : t('card.removeConfirm')}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="rounded border border-border bg-background px-2.5 py-1.5 text-xs text-foreground hover:bg-surface-hover"
            >
              {t('common:cancel')}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

function DavFeatures({ contacts, calendar }: { contacts: FeatureStatus; calendar: FeatureStatus }) {
  const { t } = useTranslation(['manage-accounts', 'common']);
  const missing = [contacts, calendar].some((f) => f.state === 'missing_permission');
  return (
    <div className="mt-3 space-y-1">
      <FeatureLine label={t('feature.contacts')} feature={contacts} />
      <FeatureLine label={t('feature.calendar')} feature={calendar} />
      {missing && (
        <p className="text-[11px] text-muted">{t('feature.reauthHint')}</p>
      )}
    </div>
  );
}

function FeatureLine({ label, feature }: { label: string; feature: FeatureStatus }) {
  const { t } = useTranslation('manage-accounts');
  const text = {
    enabled: t('feature.enabled'),
    missing_permission: t('feature.missing', { scopes: feature.missingScopes.join(', ') }),
    unavailable: t('feature.unavailable'),
  }[feature.state];
  return (
    <p className="flex items-center gap-1.5 text-xs text-foreground">
      <span>{label}</span>
      <span className={feature.state === 'missing_permission' ? 'text-amber-500' : 'text-muted'}>{text}</span>
    </p>
  );
}

function MailboxModelField({ account }: { account: Account }) {
  const { t } = useTranslation(['manage-accounts', 'common']);
  const setModel = useSetMailboxModel();
  const id = `mailbox-model-${account.id}`;
  return (
    <div className="mt-3">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="text-xs text-foreground">{t('organisation.label')}</label>
        <SimpleSelect
          id={id}
          size="sm"
          className="w-auto"
          value={account.mailboxModel}
          disabled={setModel.isPending}
          onChange={(v) => setModel.mutate({ accountId: account.id, labels: v === 'labels' })}
          items={[
            { value: 'folders', label: t('organisation.folders') },
            { value: 'labels', label: t('organisation.labels') },
          ]}
        />
      </div>
      <p className="mt-1 text-[11px] text-muted">{t('organisation.help')}</p>
      {setModel.isError && <p className="mt-1 text-xs text-destructive">{String(setModel.error)}</p>}
    </div>
  );
}

function PasswordForm({
  accountId,
  onDone,
  onCancel,
}: {
  accountId: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(['manage-accounts', 'common']);
  const [password, setPassword] = useState('');
  const setAccountPassword = useSetAccountPassword();

  return (
    <form
      className="mt-3 rounded border border-border bg-background p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setAccountPassword.mutate({ accountId, password }, { onSuccess: onDone });
      }}
    >
      <label className="block text-xs text-foreground">
        {t('password.new')}
        <span className="block text-[11px] text-muted">{t('password.note')}</span>
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1.5 w-full rounded border border-border bg-surface px-2 py-1.5 text-xs text-foreground outline-none focus:border-accent"
        />
      </label>
      {setAccountPassword.isError && (
        <p className="mt-1 text-xs text-destructive">{String(setAccountPassword.error)}</p>
      )}
      <div className="mt-2 flex gap-2">
        <button
          type="submit"
          disabled={!password || setAccountPassword.isPending}
          className="rounded bg-accent px-2.5 py-1.5 text-xs font-medium text-accent-foreground disabled:opacity-50"
        >
          {setAccountPassword.isPending ? t('saving') : t('common:save')}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded border border-border bg-background px-2.5 py-1.5 text-xs text-foreground hover:bg-surface-hover"
        >
          {t('common:cancel')}
        </button>
      </div>
    </form>
  );
}

/** Bodies arrive in one batch a minute; a ticking "how long ago" shows the
 *  worker is alive between batches instead of looking stuck. */
function BodyBatchLine({ batch }: { batch: BodyBatch }) {
  const { t } = useTranslation('manage-accounts');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const seconds = Math.max(0, Math.round((now - batch.at) / 1000));

  return (
    <p className="flex items-center gap-1.5 text-[11px] text-muted">
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-accent" />
      </span>
      {seconds < 60
        ? t('batch.seconds', { added: batch.added, seconds })
        : t('batch.minutes', { added: batch.added, minutes: Math.floor(seconds / 60) })}
    </p>
  );
}

function StatusBadge({ account }: { account: Account }) {
  const state = authState(account);
  const secondsLeft = useSecondsUntil(state === 'offline' ? account.auth?.nextRetry : null);
  const styles: Record<AuthState, string> = {
    active: 'border-accent/40 text-accent',
    offline: 'border-border text-muted',
    needs_reauth: 'border-amber-500/40 text-amber-500',
    credentials_rejected: 'border-amber-500/40 text-amber-500',
    oauth_client_invalid: 'border-destructive/40 text-destructive',
    unknown: 'border-border text-muted',
  };
  const needsUser = state === 'needs_reauth' || state === 'credentials_rejected';

  return (
    <span
      title={account.auth?.lastError ?? undefined}
      className={`flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] ${styles[state]}`}
    >
      {needsUser && <KeyRound size={9} />}
      {authLabel(account, secondsLeft)}
    </span>
  );
}
