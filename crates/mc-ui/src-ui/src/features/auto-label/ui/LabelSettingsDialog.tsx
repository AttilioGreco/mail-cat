import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/shared/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select';
import { ruleText } from '../model/reasonText';
import {
  useBlockedRules,
  useConfirmApply,
  useLabelEvaluation,
  useLabelStatus,
  usePreviewApply,
  useSetLabelSettings,
  useUnblockRule,
} from '../model/useAutoLabel';
import { APPLY_MODES, THRESHOLDS, type ApplyPreview, type LabelMode } from '../model/types';
import { formatNumber } from '@/shared/i18n';

const MODES: { value: LabelMode; label: string }[] = [
  { value: 'off', label: 'Disattivata' },
  { value: 'suggest', label: 'Suggerisci' },
  { value: 'apply', label: 'Applica automaticamente' },
  { value: 'apply_archive', label: 'Applica e archivia' },
];

interface LabelSettingsDialogProps {
  open: boolean;
  onClose: () => void;
  accountId: string;
  /** The label's display path. */
  label: string;
}

/** Per-label behaviour: nothing, suggest, apply, apply and archive. Choosing
 *  an applying mode previews what it would do to existing mail first. */
export function LabelSettingsDialog({ open, onClose, accountId, label }: LabelSettingsDialogProps) {
  const { data: status, isLoading } = useLabelStatus(accountId, label, open);
  const [draft, setDraft] = useState<{ mode: LabelMode; threshold: number; manual?: number; knnPercent?: number | null } | null>(null);
  const [preview, setPreview] = useState<ApplyPreview | null>(null);
  const evaluation = useLabelEvaluation();
  const save = useSetLabelSettings();
  const previewApply = usePreviewApply();
  const confirm = useConfirmApply();
  const { data: blocked = [] } = useBlockedRules(accountId, open);
  const unblock = useUnblockRule();
  const switchedOff = blocked.filter((rule) => rule.label === status?.label);

  const mode = draft?.mode ?? status?.mode ?? 'off';
  const threshold = draft?.threshold ?? status?.threshold ?? 0.9;
  const needsExamples = !!status && status.positives < status.minPositives;
  const params = { accountId, label, mode, threshold, knnPercent: draft?.knnPercent };
  const weight = draft?.knnPercent ?? status?.knnPercent ?? 40;
  const evaluated = evaluation.variables === accountId && evaluation.isSuccess;
  const report = evaluated ? evaluation.data?.find((row) => row.label === status?.label) : undefined;
  const suggestedWeight = report?.suggestKnnPercent;
  const advice = mode === 'apply_archive' ? report?.archiveAdvice : report?.applyAdvice;
  const selectedAdvice = threshold === advice?.threshold && weight === (advice?.knnPercent ?? 40);
  const thresholds = THRESHOLDS.map((t) => ({
    value: String(t.value),
    label: `${t.label} (${formatNumber(t.value)})`,
  }));
  if (!thresholds.some((t) => t.value === String(threshold))) {
    thresholds.unshift({ value: String(threshold), label: `Personalizzata (${formatNumber(threshold)})` });
  }

  const close = () => {
    evaluation.reset();
    setDraft(null);
    setPreview(null);
    onClose();
  };
  const fail = (e: Error) => toast.error(String(e));

  const submit = () => {
    if (!APPLY_MODES.includes(mode)) {
      save.mutate(params, { onSuccess: close, onError: fail });
      return;
    }
    previewApply.mutate(params, { onSuccess: setPreview, onError: fail });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Etichetta automatica</DialogTitle>
          <DialogDescription className="truncate">{label}</DialogDescription>
        </DialogHeader>

        {isLoading || !status ? (
          <p className="text-xs text-muted">Caricamento…</p>
        ) : preview ? (
          <PreviewBody preview={preview} mode={mode} />
        ) : (
          <div className="space-y-3">
            <Field label="Comportamento">
              <Select
                value={mode}
                onValueChange={(v: string | null) =>
                  v && setDraft({ mode: v as LabelMode, threshold: draft?.manual ?? threshold })
                }
                items={MODES}
              >
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MODES.map((m) => (
                    <SelectItem key={m.value} value={m.value} disabled={m.value !== 'off' && needsExamples}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {mode === 'suggest' && !needsExamples && (
              <div className="space-y-2 text-xs text-muted-foreground" aria-live="polite">
                <p>Con i vettori disponibili, parole {100 - weight}% e messaggi simili {weight}%.</p>
                {!evaluated ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={evaluation.isPending}
                    onClick={() => evaluation.mutate(accountId, { onError: fail })}
                  >
                    {evaluation.isPending ? 'Analisi dello storico…' : 'Calibra dallo storico'}
                  </Button>
                ) : suggestedWeight != null ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={weight === suggestedWeight}
                    onClick={() => setDraft({ mode, threshold, knnPercent: suggestedWeight })}
                  >
                    {weight === suggestedWeight ? 'Pesi consigliati selezionati' : 'Usa pesi consigliati'}
                    {' '}({100 - suggestedWeight}% / {suggestedWeight}%)
                  </Button>
                ) : (
                  <p>Lo storico non conferma un miglioramento rispetto ai pesi predefiniti.</p>
                )}
                {weight !== 40 && (
                  <Button type="button" size="sm" variant="outline"
                    onClick={() => setDraft({ mode, threshold, knnPercent: 40 })}>
                    Ripristina 60% / 40%
                  </Button>
                )}
              </div>
            )}
            {APPLY_MODES.includes(mode) && (
              <Field label="Sicurezza richiesta per applicarla">
                <Select
                  value={String(threshold)}
                  onValueChange={(v: string | null) => v && setDraft({ mode, threshold: Number(v) })}
                  items={thresholds}
                >
                  <SelectTrigger size="sm" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {thresholds.map((t) => (
                      <SelectItem key={t.value} value={String(t.value)}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Con i vettori disponibili, parole {100 - weight}% e messaggi simili {weight}%.
                </p>
                {!needsExamples && (
                  <div className="space-y-1 pt-1 text-xs text-muted-foreground" aria-live="polite">
                    {!evaluated ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={evaluation.isPending}
                        onClick={() => evaluation.mutate(accountId, { onError: fail })}
                      >
                        {evaluation.isPending ? 'Analisi dello storico…' : 'Calibra dallo storico'}
                      </Button>
                    ) : advice ? (
                      <>
                        <p>
                          Soglia {formatNumber(advice.threshold)} con peso dei messaggi simili al {advice.knnPercent ?? 40}%.
                          {' '}Nella verifica più recente, {advice.correct} previsioni su {advice.flagged} coincidevano
                          con le etichette presenti. Con le sole parole, {advice.bayesCorrect} su {advice.bayesFlagged}.
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={selectedAdvice}
                          onClick={() => setDraft({ mode, threshold: advice.threshold, manual: threshold, knnPercent: advice.knnPercent })}
                        >
                          {selectedAdvice ? 'Calibrazione selezionata' : 'Usa calibrazione'}
                          {' '}({formatNumber(advice.threshold)})
                        </Button>
                      </>
                    ) : (
                      <p>
                        Nessuna soglia verificata per questa modalità. I dati sono insufficienti o la precisione
                        è troppo bassa. Ti consigliamo “Suggerisci”.
                      </p>
                    )}
                  </div>
                )}
              </Field>
            )}
            {needsExamples && (
              <p className="text-xs text-muted">
                Servono altri esempi: {status.positives} di {status.minPositives} messaggi con questa etichetta.
              </p>
            )}
            {status.paused && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <p role="status">
                  In pausa: hai tolto questa etichetta da 2 delle ultime 5 mail in cui Mail Cat l’aveva messa da solo.
                  Per ora viene solo suggerita.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={save.isPending}
                  onClick={() =>
                    save.mutate(
                      { accountId, label, mode: status.mode, threshold: status.threshold },
                      { onError: fail },
                    )
                  }
                >
                  Riattiva
                </Button>
              </div>
            )}
            {switchedOff.length > 0 && (
              <Field label="Regole spente">
                <ul className="space-y-1 text-xs">
                  {switchedOff.map((rule) => (
                    <li key={`${rule.kind}:${rule.value}`} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 break-all">{ruleText(rule)}</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Riattiva ${ruleText(rule)}`}
                        disabled={unblock.isPending}
                        onClick={() => unblock.mutate({ accountId, ...rule }, { onError: fail })}
                      >
                        Riattiva
                      </Button>
                    </li>
                  ))}
                </ul>
              </Field>
            )}
          </div>
        )}

        <DialogFooter>
          {preview ? (
            <>
              <Button variant="outline" onClick={() => setPreview(null)}>
                Indietro
              </Button>
              <Button
                variant="outline"
                disabled={save.isPending}
                onClick={() => save.mutate(params, { onSuccess: close, onError: fail })}
              >
                Solo ai nuovi
              </Button>
              <Button
                disabled={confirm.isPending}
                onClick={() =>
                  confirm.mutate(params, {
                    onSuccess: (p) => {
                      toast.success(`Etichettatura di ${p.toLabel} messaggi avviata`);
                      close();
                    },
                    onError: fail,
                  })
                }
              >
                Applica anche agli esistenti
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={close}>
                Annulla
              </Button>
              <Button
                disabled={!status || save.isPending || evaluation.isPending || previewApply.isPending || (mode !== 'off' && needsExamples)}
                onClick={submit}
              >
                {APPLY_MODES.includes(mode) ? 'Continua' : 'Salva'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      {children}
    </div>
  );
}

function PreviewBody({ preview, mode }: { preview: ApplyPreview; mode: LabelMode }) {
  return (
    <div className="space-y-2 text-xs">
      <p className="text-foreground">
        {preview.toLabel} messaggi esistenti verrebbero etichettati
        {mode === 'apply_archive' && `, ${preview.toArchive} archiviati`}.
      </p>
      {preview.sample.length > 0 && (
        <ul className="space-y-1 rounded-md border border-border p-2">
          {preview.sample.map((s) => (
            <li key={s.messageId} className="truncate text-muted-foreground">
              <span className="text-foreground">{s.subject || '(senza oggetto)'}</span> — {s.from}
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted">Le modifiche arrivano al server a piccoli gruppi e si possono annullare dal messaggio.</p>
    </div>
  );
}
