import { HotkeysProvider } from '@tanstack/react-hotkeys';
import { useTranslation } from 'react-i18next';
import { MainPage } from '@/pages/main';
import { CalendarPage, useCalendarView } from '@/pages/calendar';
import { ContactsPage } from '@/pages/contacts';
import { LabelsPage } from '@/pages/labels';
import { SettingsPage } from '@/pages/settings';
import { useSettingsStore } from '@/features/manage-settings';
import { useShortcuts, useShortcutsStore, ShortcutsOverlay } from '@/features/keyboard-shortcuts';
import { useAppUpdate } from '@/features/app-update';
import { useServerAutostartError } from '@/features/server-autostart';
import { useLabelsPage } from '@/features/manage-labels';
import { ComposeHost, useComposeStore } from '@/features/compose-message';
import { OpenLink } from '@/features/open-link';
import { useSyncNow } from '@/features/manage-accounts';
import { useSyncDav } from '@/features/sync-dav';
import { useSectionStore, useSessionStore } from '@/entities/session';
import { useAuthStatusWatch, useSyncProgress } from '@/entities/account';
import { useAgendaPane, useDavChangesWatch } from '@/entities/calendar';
import { Toaster } from '@/shared/ui/sonner';
import { QueryProvider } from './model/QueryProvider';
import { ThemeProvider } from './model/ThemeProvider';
import { useServerLanguage } from './model/useServerLanguage';

export default function App() {
  return (
    <QueryProvider>
      <ThemeProvider>
        <HotkeysProvider>
          <Router />
        </HotkeysProvider>
      </ThemeProvider>
    </QueryProvider>
  );
}

/**
 * Settings and labels are full pages that replace the main layout, not overlays.
 * ponytail: two flags instead of a router; add one if a fourth screen or
 * deep-linkable URLs show up.
 */
function Router() {
  // A change of language redraws the dates and numbers of every screen too.
  useTranslation();
  const { settingsOpen, openSettings, closeSettings } = useSettingsStore();
  const { labelsOpen, closeLabels } = useLabelsPage();
  const openCompose = useComposeStore((s) => s.openCompose);
  const selectedAccountId = useSessionStore((s) => s.selectedAccountId);
  const section = useSectionStore((s) => s.section);
  const setSection = useSectionStore((s) => s.setSection);
  const toggleAgenda = useAgendaPane((s) => s.toggle);
  const syncNow = useSyncNow();
  const syncDav = useSyncDav();
  const toggleHelp = useShortcutsStore((s) => s.toggleHelp);
  // Mounted above both screens: switching to settings must not drop the
  // subscription, or the page would open with no progress to show.
  useSyncProgress();
  useAuthStatusWatch();
  useDavChangesWatch();
  useAppUpdate();
  useServerAutostartError();
  useServerLanguage();

  // Only the shortcuts that need no list context — the rest are bound where
  // their data lives (message list, message viewer).
  useShortcuts({
    compose: () => openCompose({ mode: 'new', accountId: selectedAccountId }),
    openSettings,
    // One key for "send/receive": in the calendar and contacts sections it means their sync.
    syncNow: () => {
      if (section !== 'mail') syncDav.mutate();
      else if (selectedAccountId) syncNow.mutate(selectedAccountId);
    },
    showShortcuts: toggleHelp,
    toggleAgenda: section === 'mail' ? toggleAgenda : undefined,
    goMail: () => setSection('mail'),
    goCalendar: () => setSection('calendar'),
    goContacts: () => setSection('contacts'),
  });
  const openCalendarDay = (day: Date) => {
    const view = useCalendarView.getState();
    view.setDate(day);
    view.setView('day');
    setSection('calendar');
  };
  return (
    <>
      {settingsOpen ? (
        <SettingsPage onClose={closeSettings} />
      ) : labelsOpen ? (
        <LabelsPage onClose={closeLabels} />
      ) : (
        <MainPage calendar={<CalendarPage />} contacts={<ContactsPage />} openCalendarDay={openCalendarDay} />
      )}
      {/* Above every screen: what is being written outlives a trip to the settings. */}
      <ComposeHost />
      <OpenLink onMail={({ to, subject }) => openCompose({ mode: 'new', accountId: selectedAccountId, to, subject })} />
      {/* Above both screens: the list of what's bound must be reachable anywhere. */}
      <ShortcutsOverlay />
      {/* Clear of the commands at the bottom of the reading column. */}
      <Toaster position="bottom-right" offset={{ bottom: 92, right: 24 }} />
    </>
  );
}
