import { useState } from 'react';
import { ArrowLeft, Users, Palette, Keyboard, Sparkles, Server } from 'lucide-react';
import { AccountsSection } from '@/features/manage-accounts';
import { ManageFoldersButton } from '@/features/manage-folders';
import { TrainingGroupsSection } from '@/features/auto-label';
import { ServerSection } from '@/features/manage-server';
import { ShortcutsSection } from '@/features/keyboard-shortcuts';
import { AppearanceSection } from './AppearanceSection';
import { useTranslation } from 'react-i18next';

type Tab = 'accounts' | 'labels' | 'shortcuts' | 'appearance' | 'server';

const TABS = [
  { id: 'accounts', label: 'tab.accounts', icon: <Users size={14} /> },
  { id: 'labels', label: 'tab.labels', icon: <Sparkles size={14} /> },
  { id: 'shortcuts', label: 'tab.shortcuts', icon: <Keyboard size={14} /> },
  { id: 'appearance', label: 'tab.appearance', icon: <Palette size={14} /> },
  { id: 'server', label: 'tab.server', icon: <Server size={14} /> },
] as const satisfies readonly { id: Tab; label: string; icon: React.ReactNode }[];

/** Full-screen settings shell: section list on the left, content on the right. */
export function SettingsPage({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(['settings', 'common']);
  const [tab, setTab] = useState<Tab>('accounts');

  return (
    <div className="flex h-full overflow-hidden bg-background">
      <aside className="flex w-[220px] shrink-0 flex-col border-r border-border bg-surface">
        <div className="border-b border-border p-2">
          <button
            type="button"
            onClick={onClose}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-xs text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
          >
            <ArrowLeft size={14} />
            {t('common:backToMail')}
          </button>
        </div>

        <nav className="flex flex-1 flex-col gap-0.5 p-2">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              className={[
                'flex items-center gap-2 rounded-md px-2.5 py-2 text-xs transition-colors',
                tab === entry.id
                  ? 'bg-surface-active text-foreground'
                  : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
              ].join(' ')}
            >
              {entry.icon}
              {t(entry.label)}
            </button>
          ))}
        </nav>
      </aside>

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[760px] p-6">
          {tab === 'accounts' && (
            <AccountsSection
              accountActions={(a) => <ManageFoldersButton accountId={a.id} accountName={a.name} />}
            />
          )}
          {tab === 'labels' && <TrainingGroupsSection />}
          {tab === 'shortcuts' && <ShortcutsSection />}
          {tab === 'appearance' && <AppearanceSection />}
          {tab === 'server' && <ServerSection />}
        </div>
      </main>
    </div>
  );
}
