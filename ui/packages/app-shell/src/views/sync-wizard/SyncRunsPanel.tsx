// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** A synced object's own tab: where it comes from, how the last sync went, the ones before, and one more now (ADR-0153 D7). */

import * as React from 'react';
import { CircleAlert, CircleCheck, CircleX, Loader2, RefreshCw } from 'lucide-react';
import { Button, cn } from '@object-ui/components';
import { usePermissions } from '@object-ui/permissions';
import { toast } from 'sonner';

import { t, tFormat, type SupportedLocale } from '../metadata-admin/i18n.js';
import { useMetadataClient } from '../metadata-admin/useMetadata.js';
import { plainRefusal } from '../studio-design/metadataError.js';
import { readSchedule, readServices, startSync, SYNC_START_CAPABILITY, SyncDoorError, useSyncApi, type ScheduleState } from './syncDoors.js';
import { serviceReadOf, syncJobsOf, syncReasonText, type SyncJobAddress } from './syncJobs.js';

interface Run {
  id: string; status: 'running' | 'completed' | 'degraded' | 'failed'; started_at: string; ended_at: string | null;
  source: string | null; datasource: string | null; read_count: number; created_count: number; updated_count: number;
  refused_count: number; open_refused_count?: number | null; watermark_from?: string | null; marked_deleted_count: number; skipped_null_watermark: number | null; deletes?: string | null; failure: string | null; failure_reason: string | null;
}

/** How often the list is read again while a sync runs. */
const RUNNING_POLL_MS = 3000;

const MARK = {
  completed: [CircleCheck, 'text-success', 'engine.studio.sync.completed'],
  degraded: [CircleAlert, 'text-warning', 'engine.studio.sync.degraded'],
  failed: [CircleX, 'text-destructive', 'engine.studio.sync.failed'],
  running: [Loader2, 'text-primary', 'engine.studio.sync.running'],
} as const;
/**
 * A run whose service did not say whether there is a next page. `deletes` says so only where the sync marks deleted
 * records; otherwise it is what is left when a run of a service is degraded and no record was refused. Only a read from the
 * source's start is judged so: one that went on from a time is degraded by refused records past the list the run keeps.
 */
const moreUnknown = (r: Run) => r.deletes === 'unjudged, next page marker not found'
  || (r.status === 'degraded' && !r.datasource && !r.refused_count && !r.open_refused_count && !r.watermark_from);
const COUNTS = [
  ['engine.studio.sync.read', 'read_count'],
  ['engine.studio.sync.added', 'created_count'],
  ['engine.studio.sync.updated', 'updated_count'],
  ['engine.studio.sync.refused', 'refused_count'],
  ['engine.studio.sync.marked', 'marked_deleted_count'],
] as const;

export function SyncRunsPanel({ objectName, locale }: { objectName: string; locale: SupportedLocale }) {
  const api = useSyncApi();
  const client = useMetadataClient();
  const canStart = usePermissions().hasCapabilities([SYNC_START_CAPABILITY]);
  const [runs, setRuns] = React.useState<Run[] | null>(null);
  // Reads that failed since the last one that answered.
  const [unread, setUnread] = React.useState(0);
  const [jobs, setJobs] = React.useState<SyncJobAddress[]>([]);
  const [from, setFrom] = React.useState('');
  const [starting, setStarting] = React.useState(false);
  // Unread at first, so no button shows where the host turned syncs off.
  const [schedule, setSchedule] = React.useState<ScheduleState | undefined>();
  // Counted up to read the list again.
  const [turn, setTurn] = React.useState(0);

  React.useEffect(() => { setRuns(null); setFrom(''); }, [objectName]);
  React.useEffect(() => { void readSchedule(api).then(setSchedule); }, [api]);
  React.useEffect(() => {
    let stale = false;
    const filter = encodeURIComponent(JSON.stringify({ target_object: objectName, operation: 'pull' }));
    api<{ records?: Run[] }>(`/data/sys_sync_run?limit=20&sort=-started_at&filter=${filter}`).then(
      (d) => { if (!stale) { setRuns(d.records ?? []); setUnread(0); } },
      () => { if (!stale) setUnread((n) => n + 1); },
    );
    return () => { stale = true; };
  }, [api, objectName, turn]);

  const going = runs?.some((r) => r.status === 'running') ?? false;
  // Read again once the last read has answered or failed, however long it took.
  React.useEffect(() => {
    if (!going) return;
    const timer = setTimeout(() => setTurn((n) => n + 1), RUNNING_POLL_MS);
    return () => clearTimeout(timer);
  }, [going, runs, unread]);

  React.useEffect(() => {
    let stale = false;
    Promise.all([client.list<Record<string, unknown>>('mapping'), client.list<Record<string, unknown>>('job')]).then(
      ([mappings, all]) => { if (!stale) setJobs(syncJobsOf(objectName, mappings, all)); },
      () => { if (!stale) setJobs([]); },
    );
    return () => { stale = true; };
  }, [client, objectName]);

  const { source, datasource } = runs?.[0] ?? {};
  React.useEffect(() => {
    if (!source) return;
    let stale = false;
    if (!datasource) {
      // The run names the connector; its label and what it is asked for are read beside it.
      Promise.all([readServices(api).catch(() => []), client.list<Record<string, unknown>>('mapping').catch(() => [])]).then(([services, mappings]) => {
        if (!stale) setFrom([services.find((s) => s.name === source)?.label || source, serviceReadOf(objectName, source, mappings)].filter(Boolean).join(' · '));
      });
      return () => { stale = true; };
    }
    Promise.all([
      api<{ datasources: Array<{ name: string; label?: string }> }>('/datasources'),
      api<{ item?: { external?: { remoteSchema?: string; remoteName?: string } } }>(`/meta/object/${encodeURIComponent(source)}`),
    ]).then(([all, object]) => {
      const name = all.datasources.find((d) => d.name === datasource)?.label ?? datasource;
      const { remoteSchema, remoteName } = object.item?.external ?? {};
      if (!stale) setFrom([name, [remoteSchema, remoteName].filter(Boolean).join('.')].filter(Boolean).join(' · '));
    }, () => { if (!stale) setFrom(datasource); });
    return () => { stale = true; };
  }, [api, client, objectName, source, datasource]);

  const start = async () => {
    setStarting(true);
    for (const { packageId, job } of jobs) {
      try { await startSync(api, packageId, job); } catch (e) {
        const { message } = plainRefusal(e);
        toast.error(syncReasonText(e instanceof SyncDoorError ? e.details?.reason : undefined, message, locale) ?? message);
      }
    }
    setStarting(false);
    setTurn((n) => n + 1);
  };

  const when = (iso: string) => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  const result = (r: Run) => {
    const [Icon, tone, label] = MARK[r.status];
    return <span className={cn('inline-flex items-center gap-1.5', tone)}><Icon className={cn('h-4 w-4 shrink-0', r.status === 'running' && 'animate-spin')} />{t(label, locale)}</span>;
  };
  const failure = (r: Run) => syncReasonText(r.failure_reason, r.failure, locale);
  const skipped = (r: Run) => (r.skipped_null_watermark ? tFormat('engine.studio.sync.skippedWhy', locale, { n: r.skipped_null_watermark }) : null);
  /** A run that marks deletes by absence judges none where it did not see every row. */
  const unmarked = (r: Run) => (moreUnknown(r) ? t('engine.studio.sync.moreUnknown', locale) : r.deletes?.startsWith('unjudged') ? t('engine.studio.sync.deletesUnjudged', locale) : null);
  const notes = (r: Run) => [skipped(r), unmarked(r)].filter(Boolean).join(' ');
  const last = runs?.[0];
  const runNow = jobs.length > 0 && schedule && (schedule.hostOff ? <span className="ms-auto text-xs text-muted-foreground">{schedule.hostOff}</span> : canStart ? (
    <Button variant="outline" size="sm" className="ms-auto h-10 sm:h-8" disabled={starting || going} onClick={() => void start()}>
      <RefreshCw className="me-1.5 h-4 w-4" />{starting ? t('engine.studio.sync.starting', locale) : t('engine.studio.sync.runNow', locale)}
    </Button>
  ) : <span className="ms-auto text-xs text-muted-foreground">{tFormat('engine.studio.sync.whoStarts', locale, { capability: SYNC_START_CAPABILITY })}</span>);

  // A host's own reason already stands in place of the button.
  const unscheduled = jobs.length > 0 && schedule?.on === false && !schedule.hostOff
    && <p className="mt-2 basis-full text-xs text-muted-foreground">{t('engine.studio.sync.schedulesOffTab', locale)}</p>;

  if (unread && !runs) return <p role="alert" className="p-6 text-sm text-destructive">{t('engine.studio.sync.loadFailed', locale)}</p>;
  if (!runs) return <Loader2 className="m-6 h-4 w-4 animate-spin text-muted-foreground" />;
  if (!last) return <div className="flex flex-wrap items-center gap-4 p-6 text-sm text-muted-foreground" data-testid="sync-runs">{t('engine.studio.sync.none', locale)}{runNow}{unscheduled}</div>;
  return (
    <div className="space-y-6 p-4 sm:p-6" data-testid="sync-runs">
      <section className="rounded-lg border p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span className="text-base font-medium">{result(last)}</span>
          <span className="text-muted-foreground">{tFormat('engine.studio.sync.last', locale, { when: when(last.started_at) })}</span>
          {from && <span className="text-muted-foreground">{t('engine.studio.sync.from', locale)} {from}</span>}
          {runNow}
        </div>
        {unscheduled}
        {last.failure && <p className="mt-2 text-sm text-destructive">{failure(last)}</p>}
        <dl className={`mt-4 grid grid-cols-3 gap-4 ${last.skipped_null_watermark ? 'sm:grid-cols-6' : 'sm:grid-cols-5'}`}>
          {COUNTS.map(([k, c]) => <div key={k}><dt className="text-xs text-muted-foreground">{t(k, locale)}</dt><dd className="text-2xl font-semibold tabular-nums">{last[c] ?? 0}</dd></div>)}
          {!!last.skipped_null_watermark && <div><dt className="text-xs text-muted-foreground">{t('engine.studio.sync.skipped', locale)}</dt><dd className="text-2xl font-semibold tabular-nums text-warning">{last.skipped_null_watermark}</dd></div>}
        </dl>
        {notes(last) && <p className="mt-2 text-sm text-muted-foreground">{notes(last)}</p>}
      </section>
      <section>
        <h3 className="mb-2 text-sm font-medium">{t('engine.studio.sync.history', locale)}</h3>
        <div className="divide-y rounded-lg border text-sm">
          <div className="hidden grid-cols-[9rem_minmax(0,1fr)_repeat(5,4.5rem)_4rem] gap-2 bg-muted/40 px-4 py-2 text-xs text-muted-foreground sm:grid">
            <span>{t('engine.studio.sync.colWhen', locale)}</span><span>{t('engine.studio.sync.colResult', locale)}</span>
            {COUNTS.map(([k]) => <span key={k} className="text-right">{t(k, locale)}</span>)}
            <span className="text-right">{t('engine.studio.sync.colTook', locale)}</span>
          </div>
          {runs.map((r) => (
            <div key={r.id} className="px-4 py-2.5">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[9rem_minmax(0,1fr)_repeat(5,4.5rem)_4rem]">
                <span className="tabular-nums">{when(r.started_at)}</span>{result(r)}
                {COUNTS.map(([k, c]) => <span key={k} className="hidden text-right tabular-nums sm:block">{r[c] ?? 0}</span>)}
                <span className="hidden text-right tabular-nums text-muted-foreground sm:block">{r.ended_at ? tFormat('engine.studio.sync.seconds', locale, { n: ((+new Date(r.ended_at) - +new Date(r.started_at)) / 1000).toFixed(1) }) : ''}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground sm:hidden">{COUNTS.filter(([, c]) => r[c]).map(([k, c]) => `${t(k, locale)} ${r[c]}`).join(' · ')}</p>
              {notes(r) && r !== last && <p className="mt-1 text-xs text-muted-foreground">{notes(r)}</p>}
              {r.failure && r !== last && <p className="mt-1 text-xs text-muted-foreground">{failure(r)}</p>}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
