import { ProgressRow } from '@/shared/ui/progress-row';
import { useBackgroundStats } from '../model/useAutoLabel';
import type { DiscoveryProgress, EmbedderState } from '../model/types';
import { formatNumber } from '@/shared/i18n';

const STATE_LABEL: Record<EmbedderState, string> = {
  off: 'Spento',
  loading: 'Caricamento del modello',
  active: 'Attivo',
  paused_for_retrain: 'In pausa: riaddestramento in corso',
  idle: 'Inattivo',
};

const PHASE_LABEL: Record<DiscoveryProgress['phase'], string> = {
  loading: 'lettura dei messaggi',
  clustering: 'raggruppamento dei messaggi simili',
  naming: 'scelta dei nomi',
};

function Discovery({ d }: { d: DiscoveryProgress }) {
  const label = `Ricerca di nuove etichette${d.scope ? `: ${d.scope}` : ''}`;
  if (d.total > 0)
    return <ProgressRow label={label} done={d.done} total={d.total} missingLabel={PHASE_LABEL[d.phase]} />;
  return (
    <div>
      <div className="mb-1 text-muted">{label}</div>
      <div className="h-1.5 overflow-hidden rounded-full bg-background">
        <div className="h-full w-1/3 animate-pulse rounded-full bg-accent" />
      </div>
      <p className="mt-0.5 text-muted">{PHASE_LABEL[d.phase]}</p>
    </div>
  );
}

function eta(seconds: number): string {
  if (seconds < 90) return 'meno di 2 minuti';
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `circa ${minutes} minuti`;
  return `circa ${(minutes / 60).toFixed(1)} ore`;
}

/** What the background work is doing now; updates every 2 s while the tab is open. */
export function BackgroundStatsCard() {
  const { data: s } = useBackgroundStats();
  if (!s) return null;
  const remaining = Math.max(0, s.eligible - s.embedded);
  const idleNote = s.state === 'idle' && !s.modelLoaded ? ' (modello scaricato dalla memoria)' : '';
  return (
    <div className="space-y-2 rounded-lg border border-border bg-surface p-3 text-[11px]">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium text-foreground">
          {STATE_LABEL[s.state]}
          {idleNote}
        </span>
        <span className="text-muted">
          {s.model && `${s.model} · `}
          {s.workers} × {s.threads} thread · gruppi da {s.batch}
          {s.workerBytes > 0 && ` · ~${Math.round(s.workerBytes / 1e6)} MB per modello`}
        </span>
      </div>
      {s.state !== 'off' && (
        <ProgressRow
          label="Messaggi analizzati"
          done={s.embedded}
          total={s.eligible}
          missingLabel={
            remaining === 0
              ? 'Tutti analizzati'
              : `${formatNumber(remaining)} da analizzare${
                  s.perSecond > 0 ? ` · ${s.perSecond.toFixed(1)} messaggi/s` : ''
                }${s.etaSeconds > 0 ? ` · ${eta(s.etaSeconds)}` : ''}`
          }
        />
      )}
      {s.discovery && <Discovery d={s.discovery} />}
      {s.applying.map((a) => (
        <ProgressRow
          key={`${a.kind}:${a.label}`}
          label={`${a.kind === 'undo' ? 'Annullamento' : 'Applicazione'}: ${a.label}`}
          done={a.done}
          total={a.total}
          missingLabel={`${formatNumber(Math.max(0, a.total - a.done))} messaggi da elaborare${
            a.archived > 0
              ? ` · ${formatNumber(a.archived)} ${a.kind === 'undo' ? 'rimessi in' : 'tolti dalla'} posta in arrivo`
              : ''
          }`}
        />
      ))}
      {s.retrains.map((r) => (
        <ProgressRow
          key={r.scope}
          label={`Riaddestramento: ${r.scope}`}
          done={r.done}
          total={r.total}
          missingLabel={`${formatNumber(Math.max(0, r.total - r.done))} esempi da imparare`}
        />
      ))}
    </div>
  );
}
