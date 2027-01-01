import { ProgressRow } from '@/shared/ui/progress-row';
import { useBackgroundStats } from '../model/useAutoLabel';
import type { DiscoveryProgress, EmbedderState } from '../model/types';
import { formatNumber, i18n } from '@/shared/i18n';
import { useTranslation } from 'react-i18next';

const STATE_LABEL = {
  off: 'state.off',
  loading: 'state.loading',
  active: 'state.active',
  paused_for_retrain: 'state.pausedForRetrain',
  idle: 'state.idle',
} as const satisfies Record<EmbedderState, string>;

const PHASE_LABEL = {
  loading: 'phase.loading',
  clustering: 'phase.clustering',
  naming: 'phase.naming',
} as const satisfies Record<DiscoveryProgress['phase'], string>;

function Discovery({ d }: { d: DiscoveryProgress }) {
  const { t } = useTranslation('auto-label');
  const label = d.scope ? t('stats.discoveryIn', { scope: d.scope }) : t('stats.discovery');
  if (d.total > 0)
    return <ProgressRow label={label} done={d.done} total={d.total} missingLabel={t(PHASE_LABEL[d.phase])} />;
  return (
    <div>
      <div className="mb-1 text-muted">{label}</div>
      <div className="h-1.5 overflow-hidden rounded-full bg-background">
        <div className="h-full w-1/3 animate-pulse rounded-full bg-accent" />
      </div>
      <p className="mt-0.5 text-muted">{t(PHASE_LABEL[d.phase])}</p>
    </div>
  );
}

function eta(seconds: number): string {
  if (seconds < 90) return i18n.t('auto-label:stats.etaShort');
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return i18n.t('auto-label:stats.etaMinutes', { count: minutes });
  return i18n.t('auto-label:stats.etaHours', { hours: oneDecimal(minutes / 60) });
}

const oneDecimal = (value: number) => formatNumber(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** What the background work is doing now; updates every 2 s while the tab is open. */
export function BackgroundStatsCard() {
  const { t } = useTranslation('auto-label');
  const { data: s } = useBackgroundStats();
  if (!s) return null;
  const remaining = Math.max(0, s.eligible - s.embedded);
  const backlog = () =>
    [
      t('stats.toAnalyse', { count: remaining }),
      s.perSecond > 0 ? t('stats.rate', { rate: oneDecimal(s.perSecond) }) : null,
      s.etaSeconds > 0 ? eta(s.etaSeconds) : null,
    ].filter(Boolean).join(' · ');
  return (
    <div className="space-y-2 rounded-lg border border-border bg-surface p-3 text-[11px]">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium text-foreground">
          {t(s.state === 'idle' && !s.modelLoaded ? 'state.unloaded' : STATE_LABEL[s.state])}
        </span>
        <span className="text-muted">
          {[
            s.model || null,
            t('stats.threads', { workers: s.workers, threads: s.threads, batch: s.batch }),
            s.workerBytes > 0 ? t('stats.memory', { size: formatNumber(Math.round(s.workerBytes / 1e6)) }) : null,
          ].filter(Boolean).join(' · ')}
        </span>
      </div>
      {s.state !== 'off' && (
        <ProgressRow
          label={t('stats.analysed')}
          done={s.embedded}
          total={s.eligible}
          missingLabel={remaining === 0 ? t('stats.allAnalysed') : backlog()}
        />
      )}
      {s.discovery && <Discovery d={s.discovery} />}
      {s.applying.map((a) => (
        <ProgressRow
          key={`${a.kind}:${a.label}`}
          label={t(a.kind === 'undo' ? 'stats.undoing' : 'stats.applying', { label: a.label })}
          done={a.done}
          total={a.total}
          missingLabel={[
            t('stats.toProcess', { count: Math.max(0, a.total - a.done) }),
            a.archived > 0 ? t(a.kind === 'undo' ? 'stats.restored' : 'stats.archived', { count: a.archived }) : null,
          ].filter(Boolean).join(' · ')}
        />
      ))}
      {s.retrains.map((r) => (
        <ProgressRow
          key={r.scope}
          label={t('stats.retraining', { scope: r.scope })}
          done={r.done}
          total={r.total}
          missingLabel={t('stats.toLearn', { count: Math.max(0, r.total - r.done) })}
        />
      ))}
    </div>
  );
}
