import { useState, type ReactNode } from 'react';
import { PlusIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/shared/ui/button';
import { selectedFirst } from '@/shared/lib/utils';
import { DatePicker } from '@/shared/ui/date-picker';
import { Input } from '@/shared/ui/input';
import { TimePicker } from '@/shared/ui/time-picker';
import { SimpleSelect } from '@/shared/ui/select';
import { DialogFooter } from '@/shared/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/shared/ui/alert-dialog';
import { useAccounts } from '@/entities/account';
import { useSessionStore } from '@/entities/session';
import {
  JoinButton, calendarKey, useCalendarGroups, useCalendarVisibility, useCreateEvent, useDeleteEvent, useUpdateEvent,
  type AccountEvent,
} from '@/entities/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover';
import {
  addReminder, ALL_DAY_REMINDERS, formatReminder, remindersChanged, TIMED_REMINDERS, timesChanged, wireTimes, withAllDay,
  withStart, type EventForm,
} from '../lib/form';
import { useTranslation } from 'react-i18next';

const TEXTAREA =
  'min-h-16 w-full resize-y rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
      {label}
      {children}
    </label>
  );
}

function ReminderRow({ form, onChange }: { form: EventForm; onChange: (reminders: number[]) => void }) {
  const { t } = useTranslation(['edit-event', 'common']);
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const offered = (form.allDay ? ALL_DAY_REMINDERS : TIMED_REMINDERS).filter((r) => !form.reminders.includes(r));
  const add = (seconds: number) => {
    onChange(addReminder(form.reminders, seconds));
    setOpen(false);
  };
  const minutes = Number(custom);
  return (
    <div className="grid gap-1 text-xs text-muted-foreground">
      {t('reminders')}
      <div className="flex flex-wrap items-center gap-1.5">
        {form.reminders.map((r) => (
          <span key={r} className="inline-flex items-center gap-1 rounded-full bg-muted py-0.5 pr-1 pl-2.5 text-sm text-foreground">
            {formatReminder(r, form.allDay)}
            <button
              type="button"
              aria-label={t('removeReminder')}
              className="rounded-full p-0.5 hover:bg-foreground/10"
              onClick={() => onChange(form.reminders.filter((x) => x !== r))}
            >
              <XIcon className="size-3" />
            </button>
          </span>
        ))}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={<Button type="button" variant="ghost" size="sm" />}>
            <PlusIcon /> {t('common:add')}
          </PopoverTrigger>
          <PopoverContent className="max-h-72 overflow-y-auto">
            {offered.map((r) => (
              <button key={r} type="button" className="w-full rounded-md px-2 py-1.5 text-left hover:bg-muted" onClick={() => add(r)}>
                {formatReminder(r, form.allDay)}
              </button>
            ))}
            <div className="flex items-center gap-1 border-t border-border p-1 pt-2">
              <Input
                type="number"
                min={1}
                placeholder={t('custom')}
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  if (minutes >= 1) add(-Math.round(minutes) * 60);
                }}
              />
              <span className="shrink-0">{t('minutesBeforeUnit')}</span>
              <Button type="button" size="sm" disabled={!(minutes >= 1)} onClick={() => add(-Math.round(minutes) * 60)}>
                {t('ok')}
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

interface Props {
  initial: EventForm;
  /** Present when editing an existing event. */
  event?: AccountEvent;
  onClose: () => void;
}

export function EventEditor({ initial, event, onClose }: Props) {
  const { t } = useTranslation(['edit-event', 'common']);
  const selected = useSessionStore((s) => s.selectedAccountId);
  const groups = useCalendarGroups(selectedFirst(useAccounts().data ?? [], selected));
  const lastCalendar = useCalendarVisibility((s) => s.lastCalendar);
  const setLastCalendar = useCalendarVisibility((s) => s.setLastCalendar);
  const create = useCreateEvent();
  const update = useUpdateEvent();
  const remove = useDeleteEvent();
  const [confirmDelete, setConfirmDelete] = useState(false);

  // An existing event keeps its calendar: the server has no move, so the select is only informative then.
  const choices = groups.flatMap((g) =>
    g.calendars
      .filter((c) => event || !c.readOnly)
      .map((c) => ({ value: calendarKey(g.account.id, c.collection), label: `${c.name} · ${g.account.name}`, accountId: g.account.id, collection: c.collection })),
  );
  const [form, setForm] = useState<EventForm>(initial);
  // Resolved at render, not at mount: the calendar list may still be loading when the dialog opens.
  const calendar = choices.some((c) => c.value === form.calendar)
    ? form.calendar
    : // A new event goes to the selected account: its last used calendar, else its first.
      (choices.find((c) => c.value === lastCalendar && (!selected || c.accountId === selected)) ?? choices[0])?.value ?? '';
  const set = <K extends keyof EventForm>(key: K, value: EventForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  const readOnly = event?.readOnly ?? false;
  const times = wireTimes(form);
  const durationFromStart = (time: string) => {
    const start = new Date(`${form.startDate}T${form.startTime}`);
    const minutes = (+new Date(`${form.endDate}T${time}`) - +start) / 60_000;
    return minutes > 0 ? minutes : null;
  };
  const target = choices.find((c) => c.value === calendar);
  const busy = create.isPending || update.isPending || remove.isPending;
  const canSave = !readOnly && times !== null && (event !== undefined || target !== undefined) && !busy;

  const save = async () => {
    if (!times) return;
    try {
      if (event) {
        await update.mutateAsync({
          accountId: event.accountId,
          href: event.href,
          changes: {
            summary: form.summary.trim(),
            location: form.location.trim(),
            description: form.description,
            // Untouched times are left out so saving a series never rewrites its recurrence.
            ...(timesChanged(form, initial) ? times : {}),
            ...(remindersChanged(form, initial) ? { reminders: form.reminders } : {}),
          },
        });
      } else if (target) {
        await create.mutateAsync({
          accountId: target.accountId,
          event: {
            calendar: target.collection,
            summary: form.summary.trim() || t('common:untitled'),
            location: form.location.trim() || undefined,
            description: form.description || undefined,
            reminders: form.reminders,
            ...times,
          },
        });
        setLastCalendar(target.value);
      }
      onClose();
    } catch (e) {
      toast.error(t('saveFailed', { error: String(e) }));
    }
  };

  const doDelete = async () => {
    if (!event) return;
    try {
      await remove.mutateAsync({ accountId: event.accountId, href: event.href });
      onClose();
    } catch (e) {
      toast.error(t('deleteFailed', { error: String(e) }));
    }
  };

  return (
    // min-w-0: a grid item grows to its widest child, and a long calendar name
    // would push the form, and the footer under it, past the dialog's edge.
    <form
      className="grid min-w-0 gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) void save();
      }}
    >
      <Input
        autoFocus
        placeholder={t('summary')}
        value={form.summary}
        disabled={readOnly}
        onChange={(e) => set('summary', e.target.value)}
      />
      {event?.recurring && (
        <p className="text-xs text-muted-foreground">{t('series')}</p>
      )}
      {readOnly && <p className="text-xs text-muted-foreground">{t('readOnly')}</p>}

      <Field label={t('calendar')}>
        <SimpleSelect
          value={calendar}
          onChange={(v) => set('calendar', v)}
          items={choices.length > 0 ? choices : [{ value: '', label: t('noWritable') }]}
          disabled={event !== undefined}
          className="min-w-0"
        />
      </Field>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="accent-accent"
          checked={form.allDay}
          disabled={readOnly}
          onChange={(e) => setForm((f) => withAllDay(f, e.target.checked, event === undefined))}
        />
        {t('allDay')}
      </label>

      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Field label={t('start')}>
          <DatePicker value={form.startDate} disabled={readOnly} onChange={(v) => setForm((f) => withStart(f, { startDate: v }))} />
        </Field>
        {!form.allDay && (
          <Field label={t('time')}>
            <TimePicker value={form.startTime} disabled={readOnly} onChange={(v) => setForm((f) => withStart(f, { startTime: v }))} />
          </Field>
        )}
        <Field label={t('end')}>
          <DatePicker value={form.endDate} disabled={readOnly} onChange={(v) => set('endDate', v)} />
        </Field>
        {!form.allDay && (
          <Field label={t('time')}>
            <TimePicker value={form.endTime} disabled={readOnly} durationOf={durationFromStart} onChange={(v) => set('endTime', v)} />
          </Field>
        )}
      </div>
      {!readOnly && times === null && (
        <p className="text-xs text-destructive">{t('endBeforeStart')}</p>
      )}

      <Field label={t('location')}>
        <Input value={form.location} disabled={readOnly} onChange={(e) => set('location', e.target.value)} />
      </Field>
      <Field label={t('description')}>
        <textarea className={TEXTAREA} value={form.description} disabled={readOnly} onChange={(e) => set('description', e.target.value)} />
      </Field>

      {!readOnly && <ReminderRow form={form} onChange={(r) => set('reminders', r)} />}

      <DialogFooter>
        {event?.conferenceUrl && <JoinButton url={event.conferenceUrl} />}
        {event && !readOnly && (
          <Button type="button" variant="destructive" className="sm:mr-auto" disabled={busy} onClick={() => setConfirmDelete(true)}>
            {t('common:delete')}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onClose}>
          {readOnly ? t('common:close') : t('common:cancel')}
        </Button>
        {!readOnly && (
          <Button type="submit" disabled={!canSave}>
            {t('common:save')}
          </Button>
        )}
      </DialogFooter>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('delete.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {event?.recurring ? t('delete.series') : t('delete.irreversible')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void doDelete()}>
              {t('common:delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
