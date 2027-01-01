import { Keyboard } from 'lucide-react';
import { useShortcutsStore } from '../model/shortcuts-store';
import { presetLabel, type PresetId } from '../model/presets';
import { ShortcutList } from './ShortcutList';
import { SimpleSelect } from '@/shared/ui/select';
import { useTranslation } from 'react-i18next';

const PRESET_IDS: PresetId[] = ['vim', 'outlook', 'none'];

export function ShortcutsSection() {
  const { t } = useTranslation('keyboard-shortcuts');
  const { preset, setPreset } = useShortcutsStore();

  return (
    <section className="space-y-4">
      <header>
        <h2 className="text-sm font-semibold text-foreground">{t('title')}</h2>
        <p className="text-xs text-muted">{t('clientOnly')}</p>
      </header>

      <section className="rounded-lg border border-border bg-surface p-3">
        <div className="mb-3 flex items-center gap-2 text-sm font-medium text-foreground">
          <Keyboard size={15} />
          {t('set')}
        </div>
        <SimpleSelect
          value={preset}
          onChange={setPreset}
          items={PRESET_IDS.map((id) => ({ value: id, label: presetLabel(id) }))}
        />
        <p className="mt-2 text-xs text-muted">{t('help')}</p>
      </section>

      {/* Le azioni sul messaggio compaiono qui solo quando sono legate nel
          contesto corrente: in questa pagina la lista messaggi non è montata. */}
      <ShortcutList />
    </section>
  );
}
