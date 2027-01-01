import { RotateCw, Server } from 'lucide-react';
import { useRestartServerNow, useServerStatus, type ServerStatus } from '../model/useServer';
import { useTranslation } from 'react-i18next';

function describe(status: ServerStatus | undefined) {
  if (!status) return { label: 'checking', tone: 'text-muted' } as const;
  if (status.state === 'down') return { label: 'down', tone: 'text-destructive' } as const;
  const outdated = status.state === 'legacy' || status.info?.version !== status.appVersion;
  return outdated
    ? ({ label: 'outdated', tone: 'text-amber-500' } as const)
    : ({ label: 'reachable', tone: 'text-green-500' } as const);
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3 text-xs">
      <dt className="w-24 shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 break-all text-foreground">{value}</dd>
    </div>
  );
}

/** Which server the app talks to, and the way to restart it onto the installed build. */
export function ServerSection() {
  const { t } = useTranslation('manage-server');
  const { data: status } = useServerStatus();
  const restart = useRestartServerNow();
  const { label, tone } = describe(status);
  const info = status?.info;

  return (
    <section className="space-y-4">
      <header>
        <h2 className="text-sm font-semibold text-foreground">{t('title')}</h2>
        <p className="text-xs text-muted">{t('subtitle')}</p>
      </header>

      <article className="rounded-lg border border-border bg-surface p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-foreground">
            <Server size={15} />
            <span className={tone}>{t(label)}</span>
          </div>
          <button
            type="button"
            disabled={restart.isPending}
            onClick={() => restart.mutate()}
            className="flex shrink-0 items-center gap-1.5 rounded border border-border bg-background px-2 py-1.5 text-xs text-foreground hover:bg-surface-hover disabled:opacity-50"
          >
            <RotateCw size={13} className={restart.isPending ? 'animate-spin' : undefined} />
            {restart.isPending ? t('restarting') : t('restart')}
          </button>
        </div>

        <dl className="mt-3 space-y-1.5">
          <Row label={t('version')} value={info?.version ?? (status?.state === 'legacy' ? t('legacy') : '—')} />
          <Row label={t('app')} value={status?.appVersion ?? '—'} />
          <Row label={t('executable')} value={info?.executablePath ?? '—'} />
        </dl>

        {restart.isError && (
          <p className="mt-3 text-xs text-destructive">
            {t('restartFailed', { error: String(restart.error) })}
          </p>
        )}
      </article>
    </section>
  );
}
