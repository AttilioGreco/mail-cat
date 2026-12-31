import { useEffect, useRef } from 'react';
import { useSessionStore } from '@/entities/session';

/** The open row and the multi-selection, on messages or conversations alike. */
export function useRowSelection(rowIds: string[], isLoading: boolean) {
  const session = useSessionStore();
  const { conversationMode } = session;
  const openId = conversationMode ? session.selectedThreadMessageId : session.selectedMessageId;
  const multiIds = conversationMode ? session.selectedThreadIds : session.selectedMessageIds;
  const openRow = conversationMode ? session.selectThread : session.selectMessage;
  const toggleRow = conversationMode ? session.toggleThreadInSelection : session.toggleMessageInSelection;
  const selectRange = conversationMode ? session.selectThreadRange : session.selectMessageRange;

  // Rows can go on their own, moved elsewhere or no longer found: an action on
  // the selection must not reach what is not on screen any more.
  const left = multiIds.filter((id) => rowIds.includes(id));
  const lost = !isLoading && left.length < multiIds.length;
  useEffect(() => {
    if (!lost) return;
    if (left.length) selectRange(left, openId && left.includes(openId) ? openId : left[left.length - 1]);
    else openRow(null);
  });

  // Shift-click spans from the last row clicked without Shift, so a second
  // Shift-click re-spans from the same row instead of from the previous end.
  const anchorRef = useRef<string | null>(null);

  // The modifiers as the keyboard last reported them, in case a mouse event
  // comes through without them: the row listens on mousedown because
  // WebKitGTK fires no click at all for a Ctrl-click.
  const heldRef = useRef({ ctrl: false, shift: false });
  useEffect(() => {
    const track = (e: KeyboardEvent) => {
      heldRef.current = { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey };
    };
    const release = () => {
      heldRef.current = { ctrl: false, shift: false };
    };
    window.addEventListener('keydown', track);
    window.addEventListener('keyup', track);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', track);
      window.removeEventListener('keyup', track);
      window.removeEventListener('blur', release);
    };
  }, []);

  const clickRow = (id: string, e: React.MouseEvent | React.KeyboardEvent) => {
    const ctrl = e.ctrlKey || e.metaKey || heldRef.current.ctrl;
    const shift = e.shiftKey || heldRef.current.shift;
    const from = rowIds.indexOf(anchorRef.current ?? openId ?? '');
    const to = rowIds.indexOf(id);
    if (shift && from !== -1 && to !== -1) {
      selectRange(rowIds.slice(Math.min(from, to), Math.max(from, to) + 1), id);
      return;
    }
    anchorRef.current = id;
    if (ctrl) toggleRow(id);
    else openRow(id);
  };

  /** Opens the first row below the given ones, or above when they reach the end.
   *  Call it before the rows go: afterwards nobody knows what came next. */
  const openNextAfter = (ids: string[]) => {
    const gone = new Set(ids);
    const last = Math.max(...ids.map((id) => rowIds.indexOf(id)));
    const above = rowIds.slice(0, Math.max(last, 0)).filter((id) => !gone.has(id));
    openRow(rowIds[last + 1] ?? above[above.length - 1] ?? null);
  };

  return { openId, multiIds, multiSelected: multiIds.length > 1, openRow, toggleRow, clickRow, openNextAfter };
}
