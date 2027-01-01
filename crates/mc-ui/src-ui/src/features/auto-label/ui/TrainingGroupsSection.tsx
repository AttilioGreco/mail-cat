import { useState } from 'react';
import { Plus, Search, Tags, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select';
import { useAccounts } from '@/entities/account';
import { AutoLabelAllDialog } from './AutoLabelAllDialog';
import { BackgroundStatsCard } from './BackgroundStatsCard';
import { ModelSettings } from './ModelSettings';
import { ProposalsList } from './ProposalsList';
import {
  useDiscoverLabels,
  useEmbeddings,
  useGroupMutations,
  useLabelProposals,
  useTrainingGroups,
} from '../model/useAutoLabel';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '@/shared/i18n';

const NO_GROUP = '';

const SPEEDS = [
  { value: 'light', label: 'speed.light' },
  { value: 'normal', label: 'speed.normal' },
  { value: 'max', label: 'speed.max' },
] as const;

/** Which accounts learn their labels together. Accounts of a group share what
 *  each label looks like, matched by name. */
export function TrainingGroupsSection() {
  const { t } = useTranslation(['auto-label', 'common']);
  const { data: groups = [] } = useTrainingGroups();
  const { data: accounts = [] } = useAccounts();
  const { create, rename, remove, assign } = useGroupMutations();
  const { status: embeddings, set: setEmbeddings, setSpeed } = useEmbeddings();
  const { data: proposals = [] } = useLabelProposals();
  const discover = useDiscoverLabels();
  const [name, setName] = useState('');
  const [applyAllOpen, setApplyAllOpen] = useState(false);
  const fail = (e: Error) => toast.error(String(e));

  const downloadMb = Math.round(
    (embeddings?.models.find((m) => m.profile === embeddings.profile)?.downloadBytes ?? 120e6) / 1e6,
  );
  const speeds = SPEEDS.map((s) => ({ value: s.value, label: t(s.label) }));
  const groupItems = [{ value: NO_GROUP, label: t('groups.none') }, ...groups.map((g) => ({ value: g.id, label: g.name }))];

  return (
    <section className="space-y-6">
      <header>
        <h2 className="text-sm font-semibold text-foreground">{t('section.title')}</h2>
        <p className="text-xs text-muted">{t('section.description')}</p>
      </header>

      {embeddings?.available && (
        <label className="flex items-start gap-2 text-xs text-foreground">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={embeddings.enabled}
            disabled={setEmbeddings.isPending}
            onChange={(e) => setEmbeddings.mutate(e.target.checked, { onError: fail })}
          />
          <span>{t('section.similar', { size: formatNumber(downloadMb) })}</span>
        </label>
      )}

      {embeddings && <ModelSettings />}

      {embeddings && (
        <div className="flex items-center justify-between gap-3">
          <div className="text-xs">
            <div className="text-foreground">{t('speed.title')}</div>
            <p className="text-muted">{t('speed.help')}</p>
          </div>
          <Select
            value={embeddings.speed}
            items={speeds}
            onValueChange={(v: string | null) =>
              v !== null && setSpeed.mutate(v as typeof embeddings.speed, { onError: fail })
            }
          >
            <SelectTrigger size="sm" className="w-36 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {speeds.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {embeddings && <BackgroundStatsCard />}

      <div className="flex items-center justify-between gap-3">
        <div className="text-xs">
          <h3 className="font-medium text-muted-foreground">{t('existing.title')}</h3>
          <p className="text-muted">{t('existing.help')}</p>
        </div>
        <Button size="sm" variant="outline" className="shrink-0" onClick={() => setApplyAllOpen(true)}>
          <Tags />
          {t('existing.open')}
        </Button>
      </div>
      {applyAllOpen && <AutoLabelAllDialog onClose={() => setApplyAllOpen(false)} />}

      {embeddings?.enabled && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs">
              <h3 className="font-medium text-muted-foreground">{t('proposals.title')}</h3>
              <p className="text-muted">{t('discover.help')}</p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              disabled={discover.isPending}
              onClick={() =>
                discover.mutate(undefined, {
                  onSuccess: (started) => started || toast.info(t('discover.running')),
                  onError: fail,
                })
              }
            >
              <Search />
              {t('discover.action')}
            </Button>
          </div>
          {proposals.length > 0 && <ProposalsList proposals={proposals} />}
        </div>
      )}

      <div className="space-y-2">
        <h3 className="text-xs font-medium text-muted-foreground">{t('groups.accounts')}</h3>
        {accounts.map((a) => {
          const current = groups.find((g) => g.accountIds.includes(a.id))?.id ?? NO_GROUP;
          return (
            <div key={a.id} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
              <div className="min-w-0 text-xs">
                <div className="truncate text-foreground">{a.name}</div>
                <div className="truncate text-muted">{a.email}</div>
              </div>
              <Select
                value={current}
                items={groupItems}
                onValueChange={(v: string | null) =>
                  v !== null && assign.mutate({ accountId: a.id, groupId: v === NO_GROUP ? null : v }, { onError: fail })
                }
              >
                <SelectTrigger size="sm" className="w-44 shrink-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {groupItems.map((g) => (
                    <SelectItem key={g.value} value={g.value}>
                      {g.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          );
        })}
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-medium text-muted-foreground">{t('groups.title')}</h3>
        {groups.map((g) => (
          <div key={g.id} className="flex items-center gap-2">
            <Input
              defaultValue={g.name}
              aria-label={t('groups.nameOf', { name: g.name })}
              onBlur={(e) => {
                const next = e.target.value.trim();
                if (next && next !== g.name) rename.mutate({ id: g.id, name: next }, { onError: fail });
              }}
              className="h-8 text-xs"
            />
            <span className="w-20 shrink-0 text-[11px] text-muted">{t('groups.count', { count: g.accountIds.length })}</span>
            <Button
              variant="ghost"
              size="icon-sm"
              title={t('groups.delete')}
              disabled={g.isDefault}
              onClick={() => remove.mutate(g.id, { onError: fail })}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            create.mutate(name, { onSuccess: () => setName(''), onError: fail });
          }}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('groups.new')}
            aria-label={t('groups.newName')}
            className="h-8 text-xs"
          />
          <Button type="submit" size="sm" variant="outline" disabled={!name.trim() || create.isPending}>
            <Plus />
            {t('groups.create')}
          </Button>
        </form>
      </div>
    </section>
  );
}
