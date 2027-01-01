import { toast } from 'sonner';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select';
import { useEmbeddings } from '../model/useAutoLabel';
import type { ModelOption, ModelProfile } from '../model/types';
import { formatNumber, i18n } from '@/shared/i18n';
import { useTranslation } from 'react-i18next';

const PROFILES = [
  { value: 'light', label: 'model.light' },
  { value: 'balanced', label: 'model.balanced' },
  { value: 'quality', label: 'model.quality' },
] as const satisfies readonly { value: ModelProfile; label: string }[];

/** Hardware names, the same in every language. */
const TARGETS: Record<string, string> = {
  'gpu-cuda': 'GPU NVIDIA (CUDA)',
  'gpu-rocm': 'GPU AMD (ROCm)',
  'gpu-directml': 'GPU (DirectML)',
  'gpu-coreml': 'GPU Apple (CoreML)',
  'npu-vitisai': 'NPU AMD (Vitis AI)',
};

const megabytes = (bytes: number) => formatNumber(Math.round(bytes / 1e6));

/** Size, memory and quality of a model, to choose by. */
export function modelHint(m: ModelOption): string {
  return i18n.t('auto-label:model.hint', {
    download: megabytes(m.downloadBytes),
    memory: megabytes(m.workerBytes),
    stars: `${'★'.repeat(m.quality)}${'☆'.repeat(3 - m.quality)}`,
  });
}

/** Which model embeds the mail, and on what hardware. */
export function ModelSettings() {
  const { t } = useTranslation('auto-label');
  const { status, setModel, setTarget } = useEmbeddings();
  if (!status?.available || status.models.length === 0) return null;
  const fail = (e: Error) => toast.error(String(e));
  const current = status.models.find((m) => m.profile === status.profile);
  const targets = status.targets.map(({ id, available }) => ({
    value: id,
    label: id === 'cpu' ? t('target.cpu') : (TARGETS[id] ?? id),
    disabled: !available,
  }));
  const profiles = PROFILES.map((p) => ({ value: p.value, label: t(p.label) }));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="text-xs">
          <div className="text-foreground">{t('model.title')}</div>
          <p className="text-muted">{t('model.change', { hint: current ? modelHint(current) : '' })}</p>
        </div>
        <Select
          value={status.profile}
          items={profiles}
          onValueChange={(v: string | null) => v !== null && setModel.mutate(v as ModelProfile, { onError: fail })}
        >
          <SelectTrigger size="sm" className="w-36 shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {profiles.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="text-xs">
          <div className="text-foreground">{t('target.title')}</div>
          <p className="text-muted">{t('target.help')}</p>
        </div>
        <Select
          value={status.target}
          items={targets}
          onValueChange={(v: string | null) => v !== null && setTarget.mutate(v, { onError: fail })}
        >
          <SelectTrigger size="sm" className="w-44 shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {targets.map((t) => (
              <SelectItem key={t.value} value={t.value} disabled={t.disabled}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
