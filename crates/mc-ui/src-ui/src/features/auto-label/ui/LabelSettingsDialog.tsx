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
import { APPLY_MODES, MODE_NAMES, THRESHOLDS, type ApplyPreview, type LabelMode } from '../model/types';
import { formatNumber } from '@/shared/i18n';
import { useTranslation } from 'react-i18next';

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
  const { t } = useTranslation(['auto-label', 'common']);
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
  const modes = (Object.keys(MODE_NAMES) as LabelMode[]).map((value) => ({ value, label: t(MODE_NAMES[value]) }));
  const thresholds = THRESHOLDS.map((level) => ({
    value: String(level.value),
    label: t('threshold.option', { label: t(level.label), value: formatNumber(level.value) }),
  }));
  if (!thresholds.some((option) => option.value === String(threshold))) {
    thresholds.unshift({ value: String(threshold), label: t('threshold.custom', { value: formatNumber(threshold) }) });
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
          <DialogTitle>{t('dialog.title')}</DialogTitle>
          <DialogDescription className="truncate">{label}</DialogDescription>
        </DialogHeader>

        {isLoading || !status ? (
          <p className="text-xs text-muted">{t('common:loading')}</p>
        ) : preview ? (
          <PreviewBody preview={preview} mode={mode} />
        ) : (
          <div className="space-y-3">
            <Field label={t('dialog.behaviour')}>
              <Select
                value={mode}
                onValueChange={(v: string | null) =>
                  v && setDraft({ mode: v as LabelMode, threshold: draft?.manual ?? threshold })
                }
                items={modes}
              >
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {modes.map((m) => (
                    <SelectItem key={m.value} value={m.value} disabled={m.value !== 'off' && needsExamples}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {mode === 'suggest' && !needsExamples && (
              <div className="space-y-2 text-xs text-muted-foreground" aria-live="polite">
                <p>{t('dialog.weights', { words: 100 - weight, similar: weight })}</p>
                {!evaluated ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={evaluation.isPending}
                    onClick={() => evaluation.mutate(accountId, { onError: fail })}
                  >
                    {t(evaluation.isPending ? 'dialog.analysing' : 'dialog.calibrate')}
                  </Button>
                ) : suggestedWeight != null ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={weight === suggestedWeight}
                    onClick={() => setDraft({ mode, threshold, knnPercent: suggestedWeight })}
                  >
                    {t(weight === suggestedWeight ? 'dialog.weightsSelected' : 'dialog.useWeights', {
                      words: 100 - suggestedWeight,
                      similar: suggestedWeight,
                    })}
                  </Button>
                ) : (
                  <p>{t('dialog.noBetterWeights')}</p>
                )}
                {weight !== 40 && (
                  <Button type="button" size="sm" variant="outline"
                    onClick={() => setDraft({ mode, threshold, knnPercent: 40 })}>
                    {t('dialog.resetWeights')}
                  </Button>
                )}
              </div>
            )}
            {APPLY_MODES.includes(mode) && (
              <Field label={t('dialog.confidence')}>
                <Select
                  value={String(threshold)}
                  onValueChange={(v: string | null) => v && setDraft({ mode, threshold: Number(v) })}
                  items={thresholds}
                >
                  <SelectTrigger size="sm" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {thresholds.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {t('dialog.weights', { words: 100 - weight, similar: weight })}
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
                        {t(evaluation.isPending ? 'dialog.analysing' : 'dialog.calibrate')}
                      </Button>
                    ) : advice ? (
                      <>
                        <p>
                          {t('advice.summary', {
                            threshold: formatNumber(advice.threshold),
                            weight: advice.knnPercent ?? 40,
                            correct: advice.correct,
                            flagged: advice.flagged,
                            bayesCorrect: advice.bayesCorrect,
                            bayesFlagged: advice.bayesFlagged,
                          })}
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={selectedAdvice}
                          onClick={() => setDraft({ mode, threshold: advice.threshold, manual: threshold, knnPercent: advice.knnPercent })}
                        >
                          {t(selectedAdvice ? 'advice.selected' : 'advice.use', { value: formatNumber(advice.threshold) })}
                        </Button>
                      </>
                    ) : (
                      <p>{t('advice.none')}</p>
                    )}
                  </div>
                )}
              </Field>
            )}
            {needsExamples && (
              <p className="text-xs text-muted">
                {t('dialog.needsExamples', { positives: status.positives, minimum: status.minPositives })}
              </p>
            )}
            {status.paused && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <p role="status">{t('dialog.paused')}</p>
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
                  {t('dialog.resume')}
                </Button>
              </div>
            )}
            {switchedOff.length > 0 && (
              <Field label={t('dialog.switchedOff')}>
                <ul className="space-y-1 text-xs">
                  {switchedOff.map((rule) => (
                    <li key={`${rule.kind}:${rule.value}`} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 break-all">{ruleText(rule)}</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={t('dialog.turnOnRule', { rule: ruleText(rule) })}
                        disabled={unblock.isPending}
                        onClick={() => unblock.mutate({ accountId, ...rule }, { onError: fail })}
                      >
                        {t('dialog.turnOn')}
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
                {t('dialog.back')}
              </Button>
              <Button
                variant="outline"
                disabled={save.isPending}
                onClick={() => save.mutate(params, { onSuccess: close, onError: fail })}
              >
                {t('dialog.newOnly')}
              </Button>
              <Button
                disabled={confirm.isPending}
                onClick={() =>
                  confirm.mutate(params, {
                    onSuccess: (p) => {
                      toast.success(t('dialog.started', { count: p.toLabel }));
                      close();
                    },
                    onError: fail,
                  })
                }
              >
                {t('dialog.applyExisting')}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={close}>
                {t('common:cancel')}
              </Button>
              <Button
                disabled={!status || save.isPending || evaluation.isPending || previewApply.isPending || (mode !== 'off' && needsExamples)}
                onClick={submit}
              >
                {APPLY_MODES.includes(mode) ? t('common:continue') : t('common:save')}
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
  const { t } = useTranslation(['auto-label', 'common']);
  return (
    <div className="space-y-2 text-xs">
      <p className="text-foreground">
        {mode === 'apply_archive'
          ? t('preview.labelledAndArchived', { count: preview.toLabel, archived: t('preview.archived', { count: preview.toArchive }) })
          : t('preview.labelled', { count: preview.toLabel })}
      </p>
      {preview.sample.length > 0 && (
        <ul className="space-y-1 rounded-md border border-border p-2">
          {preview.sample.map((s) => (
            <li key={s.messageId} className="truncate text-muted-foreground">
              <span className="text-foreground">{s.subject || t('common:noSubject')}</span> — {s.from}
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted">{t('preview.note')}</p>
    </div>
  );
}
