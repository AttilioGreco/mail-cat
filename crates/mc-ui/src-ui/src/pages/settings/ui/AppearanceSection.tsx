import { Monitor, Moon, Sun, Palette } from 'lucide-react';
import { useThemeStore } from '@/entities/theme';
import { Button } from '@/shared/ui/button';
import { SimpleSelect } from '@/shared/ui/select';

/** Client-local look & feel. Moved here from the old settings modal. */
export function AppearanceSection() {
  const { appTheme, setAppTheme, mailContentMode, setMailContentMode,
    resolvedTheme, colors, desktopTheme, setThemeColor, resetThemeColors } = useThemeStore();
  const palette = colors[resolvedTheme];
  const isDark = resolvedTheme === 'dark';
  const desktop = desktopTheme?.mode === resolvedTheme ? desktopTheme.colors : {};

  return (
    <section className="space-y-4">
      <header>
        <h2 className="text-sm font-semibold text-foreground">Aspetto</h2>
        <p className="text-xs text-muted">Valide solo su questo client</p>
      </header>

      <section className="rounded-lg border border-border bg-surface p-3">
        <div className="mb-3 flex items-center gap-2 text-sm font-medium text-foreground">
          <Palette size={15} />
          Tema App
        </div>

        <div className="grid grid-cols-3 gap-2">
          <ThemeButton
            label="Sistema"
            icon={<Monitor size={14} />}
            active={appTheme === 'system'}
            onClick={() => setAppTheme('system')}
          />
          <ThemeButton
            label="Scuro"
            icon={<Moon size={14} />}
            active={appTheme === 'dark'}
            onClick={() => setAppTheme('dark')}
          />
          <ThemeButton
            label="Chiaro"
            icon={<Sun size={14} />}
            active={appTheme === 'light'}
            onClick={() => setAppTheme('light')}
          />
        </div>
      </section>

      <section className="space-y-3 rounded-lg border border-border bg-surface p-3" aria-labelledby="theme-colors">
        <h3 id="theme-colors" className="text-sm font-medium text-foreground">
          Colori del tema {isDark ? 'scuro' : 'chiaro'}
        </h3>
        <p className="text-xs text-muted-foreground">
          Scegli le tinte di pulsanti, selezioni e superfici. L’app adatta la luminosità al tema.
        </p>
        <ColorField
          label="Colore di accento"
          value={palette.accent ?? desktop.accent ?? (isDark ? '#82abed' : '#255db6')}
          onChange={(color) => setThemeColor(resolvedTheme, 'accent', color)}
        />
        <ColorField
          label="Tinta delle superfici"
          value={palette.surface ?? desktop.surface ?? (isDark ? '#18181b' : '#fafafa')}
          onChange={(color) => setThemeColor(resolvedTheme, 'surface', color)}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!palette.accent && !palette.surface}
          onClick={() => resetThemeColors(resolvedTheme)}
        >
          Ripristina colori predefiniti
        </Button>
      </section>

      <section className="rounded-lg border border-border bg-surface p-3">
        <div className="mb-2 text-sm font-medium text-foreground">Lettura Email HTML</div>
        <p className="mb-3 text-xs text-muted">
          Quando il tema app e scuro, alcune email con sfondo neutro possono risultare poco
          leggibili.
        </p>
        <SimpleSelect
          value={mailContentMode}
          onChange={setMailContentMode}
          items={[
            { value: 'light', label: 'Chiaro (consigliato)' },
            { value: 'auto', label: 'Auto' },
            { value: 'invert', label: 'Inverti contenuto' },
          ]}
        />
      </section>
    </section>
  );
}

function ThemeButton({
  label,
  icon,
  active,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={[
        'flex items-center justify-center gap-1.5 rounded border px-3 py-2 text-sm transition-colors',
        active
          ? 'border-accent bg-accent/10 text-foreground'
          : 'border-border bg-background text-muted hover:bg-surface-hover hover:text-foreground',
      ].join(' ')}
    >
      {icon}
      {label}
    </button>
  );
}

function ColorField({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (color: string) => void;
}) {
  return (
    <label className="flex w-fit flex-col gap-1 text-sm text-foreground">
      {label}
      <input
        type="color"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        className="h-9 w-20 cursor-pointer rounded-md border border-border bg-background p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      />
    </label>
  );
}
