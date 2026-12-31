import { create } from 'zustand';
import { useSessionStore } from '@/entities/session';

interface SearchState {
  /** Active search query — when set, MessageList shows search results */
  searchQuery: string | null;
  setSearchQuery: (query: string | null) => void;
  /** Bumped to ask SearchBar to take focus (keyboard shortcut). */
  focusSignal: number;
  requestFocus: () => void;
}

/** Where the user was when the search began: closing it goes back there. */
let before: ReturnType<typeof useSessionStore.getState> | null = null;

export const useSearchStore = create<SearchState>((set, get) => ({
  searchQuery: null,
  setSearchQuery: (query) => {
    const session = useSessionStore.getState();
    if (get().searchQuery === null) before = query === null ? null : session;
    set({ searchQuery: query });
    // The results are another list: nothing in it is open yet.
    session.selectMessage(null);
    if (query !== null || !before) return;
    // A conversation opens from any of its messages, so the id is good in both views.
    const openId = before.selectedThreadMessageId ?? before.selectedMessageId;
    if (session.conversationMode) session.selectThread(openId);
    else session.selectMessage(openId);
    before = null;
  },
  focusSignal: 0,
  requestFocus: () => set((s) => ({ focusSignal: s.focusSignal + 1 })),
}));

// Going to another account or mailbox ends the search, and keeps what the
// session has just opened there (a notification opens a message).
useSessionStore.subscribe((now, last) => {
  if (now.selectedAccountId === last.selectedAccountId && now.selectedMailboxId === last.selectedMailboxId) return;
  before = null;
  useSearchStore.setState({ searchQuery: null });
});
