import { useState } from 'react';
import { Languages, Monitor, Moon, Sun, Palette } from 'lucide-react';
import { useThemeStore } from '@/entities/theme';
import { Button } from '@/shared/ui/button';
import { SimpleSelect } from '@/shared/ui/select';
import { useTranslation } from 'react-i18next';
import { languageChoice, setLanguage, type LanguageChoice } from '@/shared/i18n';

/** Client-local look & feel. Moved here from the old settings modal. */
export function AppearanceSection() {
  const { t } = useTranslation('settings');
  // Kept here too: choosing what the system already speaks changes no text, but it does change the box.
  const [language, setChoice] = useState(languageChoice);
  const chooseLanguage = (choice: LanguageChoice) => {
    setLanguage(choice);
    setChoice(choice);
  };
  const { appTheme, setAppTheme, mailContentMode, setMailContentMode,
    resolvedTheme, colors, desktopTheme, setThemeColor, resetThemeColors } = useThemeStore();
  const palette = colors[resolvedTheme];
  const isDark = resolvedTheme === 'dark';
  const desktop = desktopTheme?.mode === resolvedTheme ? desktopTheme.colors : {};

  return (
    <section className="space-y-4">
      <header>
        <h2 className="text-sm font-semibold text-foreground">{t('appearance.title')}</h2>
        <p className="text-xs text-muted">{t('appearance.clientOnly')}</p>
      </header>

      <section className="rounded-lg border border-border bg-surface p-3">
        <div className="mb-3 flex items-center gap-2 text-sm font-medium text-foreground">
          <Languages size={15} />
          {t('language.title')}
        </div>
        <SimpleSelect
          value={language}
          onChange={chooseLanguage}
          items={[
            { value: 'system', label: t('language.system') },
            { value: 'it', label: t('language.it') },
            { value: 'en', label: t('language.en') },
          ]}
        />
      </section>

      <section className="rounded-lg border border-border bg-surface p-3">
        <div className="mb-3 flex items-center gap-2 text-sm font-medium text-foreground">
          <Palette size={15} />
          {t('theme.title')}
        </div>

        <div className="grid grid-cols-3 gap-2">
          <ThemeButton
            label={t('theme.system')}
            icon={<Monitor size={14} />}
            active={appTheme === 'system'}
            onClick={() => setAppTheme('system')}
          />
          <ThemeButton
            label={t('theme.dark')}
            icon={<Moon size={14} />}
            active={appTheme === 'dark'}
            onClick={() => setAppTheme('dark')}
          />
          <ThemeButton
            label={t('theme.light')}
            icon={<Sun size={14} />}
            active={appTheme === 'light'}
            onClick={() => setAppTheme('light')}
          />
        </div>
      </section>

      <section className="space-y-3 rounded-lg border border-border bg-surface p-3" aria-labelledby="theme-colors">
        <h3 id="theme-colors" className="text-sm font-medium text-foreground">
          {isDark ? t('colors.dark') : t('colors.light')}
        </h3>
        <p className="text-xs text-muted-foreground">{t('colors.help')}</p>
        <ColorField
          label={t('colors.accent')}
          value={palette.accent ?? desktop.accent ?? (isDark ? '#82abed' : '#255db6')}
          onChange={(color) => setThemeColor(resolvedTheme, 'accent', color)}
        />
        <ColorField
          label={t('colors.surface')}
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
          {t('colors.reset')}
        </Button>
      </section>

      <section className="rounded-lg border border-border bg-surface p-3">
        <div className="mb-2 text-sm font-medium text-foreground">{t('mail.title')}</div>
        <p className="mb-3 text-xs text-muted">{t('mail.help')}</p>
        <SimpleSelect
          value={mailContentMode}
          onChange={setMailContentMode}
          items={[
            { value: 'light', label: t('mail.light') },
            { value: 'auto', label: t('mail.auto') },
            { value: 'invert', label: t('mail.invert') },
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
