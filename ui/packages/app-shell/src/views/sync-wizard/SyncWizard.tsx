// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sync wizard (objectstack#32064, ADR-0153 D11): pick a table of a
 * connected database or system, or read a connected web service once
 * (`ConnectorSourceStep.tsx`); check the fields it proposes, say how the sync
 * runs. Creating writes the sync's items (`syncItems`, `connectorItems`),
 * publishes them and starts the first copy (`createSync`, `startSync`).
 */

import * as React from 'react';
import { ArrowLeft, Check, Database, Loader2, Search, Table2, TriangleAlert } from 'lucide-react';
import {
  Button,
  Checkbox,
  DIALOG_VIEWPORT_GUTTER,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  cn,
} from '@object-ui/components';
import { usePermissions } from '@object-ui/permissions';
import { loadHanRomanizer, romanizeHan, romanizerPending, slugify } from '@object-ui/react';
import type { ObjectDraft, RemoteTable } from '@objectstack/spec/contracts';
import { resolveDriverId } from '@objectstack/spec/data';
import { toast } from 'sonner';

import { StudioPicker } from '../studio-design/StudioPicker.js';
import { plainRefusal } from '../studio-design/metadataError.js';
import { prefixObjectName } from '../studio-design/packages-io.js';
import { useMetadataClient } from '../metadata-admin/useMetadata.js';
import { t, tFormat, type SupportedLocale } from '../metadata-admin/i18n.js';
import { withHeldSaveAdvisories } from '../../providers/saveAdvisoryToast.js';
import { humanizeKey } from '../metadata-admin/inspectors/json-schema-to-fields.js';
import { postureHasOrgWall, useTenancyPosture } from '../../hooks/useTenancyPosture.js';
import { ServiceChoices, ServiceStep, SourcePicker, problemText, useServices, useServiceTest, type SourceChoice } from './ConnectorSourceStep.js';
import { connectorItems, proposeService, serviceName, SOURCE_TEST_CAPABILITY, subjectOf, addressOf, type Service, type ServiceProposal } from './connectorSource.js';
import { createSync, type CreateSyncRefusal } from './createSync.js';
import { readSchedule, startSync, SyncDoorError, SYNC_START_CAPABILITY, useSyncApi, type ScheduleState } from './syncDoors.js';
import { syncReasonText } from './syncJobs.js';
import { ColumnPicker, PICKER, Warn } from './syncWizardParts.js';
import {
  canBeChange,
  canBeKey,
  canBeSteady,
  canSync,
  deletedChoices,
  deletedColumnOf,
  draftColumns,
  nameClashes,
  proposeSource,
  stepOfRefusal,
  syncItems,
  syncNames,
  tellApart,
  watermarkColumnOf,
  type Cadence,
  type NameClash,
  type RemoteBinding,
  type SourceProposal,
} from './syncWizardModel.js';

interface DatasourceRow { name: string; label?: string; schemaMode?: string; driver?: string }
interface ObjectDraftAnswer extends Pick<ObjectDraft, 'primaryKey' | 'digits' | 'lowest'> {
  definition: { label?: string; fields: Parameters<typeof draftColumns>[0]; external: RemoteBinding };
}
/** A driver the platform ships no contract for is a plugin's, as an OData source is: a system, not a database. */
const isSystem = (r: DatasourceRow) => resolveDriverId(r.driver) === undefined;
/** A table as it is listed and told from one of the same name in another schema. */
const tableId = (r: RemoteTable) => (r.schema ? `${r.schema}.${r.name}` : r.name);

/** Two packages may each hold a service of one name. */
const serviceId = (s: Pick<Service, 'name' | 'packageId'>) => `web:${s.packageId ?? ''}:${s.name}`;

/** The part of an object's name after the package's prefix. */
const IDENTIFIER = /^[a-z][a-z0-9_]*$/;
/** The change picker's own entry: no column says when a record changed. */
const READ_ALL = ' full';
/** The deletion picker's own entry: no column says that a record was deleted. */
const NO_FLAG = ' none';
const CADENCES = { quarter: 'engine.studio.sync.quarter', hour: 'engine.studio.sync.hour', day: 'engine.studio.sync.day' } as const;

export interface SyncWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Back to the choice of how to create. */
  onBack: () => void;
  onConnect: () => void;
  /** The package it is created in; while it holds unpublished changes, nothing is created. */
  packageId: string;
  /** Where the items are written, asked for when they are: the pair of a read-only base, else the package. */
  target: () => Promise<{ packageId: string; namespace: string | null }>;
  /** The namespace that names are shown with until then. */
  namespace: string | null;
  locale: SupportedLocale;
  onCreated: (created: { name: string; packageId: string; label: string }) => void;
}

export function SyncWizard({ open, onOpenChange, onBack, onConnect, packageId, target, namespace, locale, onCreated }: SyncWizardProps) {
  const client = useMetadataClient();
  const api = useSyncApi();
  // Unread, it lets nothing through either: what the wizard writes cannot run behind an organization wall.
  const posture = useTenancyPosture();
  const walled = postureHasOrgWall(posture);
  const supported = posture !== undefined && !walled;
  const { hasCapabilities } = usePermissions();
  const mayStart = hasCapabilities([SYNC_START_CAPABILITY]);
  const mayTest = hasCapabilities([SYNC_START_CAPABILITY, SOURCE_TEST_CAPABILITY]);
  const [schedule, setSchedule] = React.useState<ScheduleState>({});
  const canStart = mayStart && !schedule.hostOff;

  const [step, setStep] = React.useState<0 | 1 | 2>(0);
  const [sources, setSources] = React.useState<DatasourceRow[] | null>(null);
  const [datasource, setDatasource] = React.useState('');
  const [tables, setTables] = React.useState<RemoteTable[] | null>(null);
  const [query, setQuery] = React.useState('');
  const [table, setTable] = React.useState('');
  const [external, setExternal] = React.useState<RemoteBinding | null>(null);
  const [proposed, setProposal] = React.useState<SourceProposal | ServiceProposal | null>(null);
  const [label, setLabel] = React.useState('');
  const [name, setName] = React.useState('');
  const [otherDrafts, setOtherDrafts] = React.useState(0);
  const [cadence, setCadence] = React.useState<Cadence>('hour');
  const [deleted, setDeleted] = React.useState<'keep' | 'mark'>('keep');
  const [sharing, setSharing] = React.useState('public_read');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<{ step: 0 | 1 | 2; text: string } | null>(null);

  const fail = (at: 0 | 1 | 2) => (e: unknown) => {
    const { message } = plainRefusal(e);
    setError({ step: at, text: syncReasonText(e instanceof SyncDoorError ? e.details?.reason : undefined, message, locale) ?? message });
  };

  const ofSource = (text: string) => tFormat('engine.studio.sync.ofSource', locale, { label: text });
  const { services, askedFor } = useServices(api, packageId, open);
  const named = React.useRef('');
  const test = useServiceTest({
    api, askedFor, locale,
    onAsk: () => setError(null),
    onRefused: (at, e) => fail(at)(e),
    onRead: (report, from, read) => {
      setProposal(tellApart(proposeService(report), ofSource));
      // A second test of the same address keeps the name the person gave it.
      const subject = subjectOf(from, read);
      if (named.current === subject) return;
      named.current = subject;
      setLabel(humanizeKey(subject));
      setName(serviceName(subject));
    },
  });
  const { service } = test;
  // Which records a service is asked for is the test's to say: another test may have taken the choice back.
  const web: ServiceProposal | null = service && proposed && 'examples' in proposed
    ? { ...proposed, full: !test.changed, changeColumn: test.changed?.column ?? null } : null;
  const proposal = web ?? proposed;

  React.useEffect(() => {
    if (!open) return;
    api<{ datasources: DatasourceRow[] }>('/datasources').then((d) => {
      setSources(d.datasources.filter((r) => r.name !== 'default' && r.schemaMode && r.schemaMode !== 'managed'));
    }, fail(0));
    void readSchedule(api).then(setSchedule);
    client.listDrafts({ packageId }).then((rows) => setOtherDrafts(rows.length), () => undefined);
  }, [open, api, client, packageId]);

  const choices: SourceChoice[] = [
    ...(sources ?? []).map((r) => ({ id: `db:${r.name}`, label: r.label ?? r.name, kind: isSystem(r) ? 'system' as const : 'database' as const })),
    ...(services ?? []).map((s) => ({ id: serviceId(s), label: s.label || s.name, kind: 'web' as const })),
  ];
  const pickSource = (id: string) => {
    const picked = services?.find((s) => serviceId(s) === id) ?? null;
    setError(null); setProposal(null); named.current = ''; asked.current = '';
    test.pick(picked);
    setDatasource(picked ? '' : id.slice('db:'.length));
  };
  const only = sources && services && choices.length === 1 ? choices[0].id : null;
  React.useEffect(() => { if (only) pickSource(only); }, [only]);

  const sourceRow = sources?.find((r) => r.name === datasource);
  /** The table whose draft was asked for last: an earlier one's answer is dropped. */
  const asked = React.useRef('');
  React.useEffect(() => {
    if (!datasource) return;
    let stale = false;
    asked.current = '';
    setTables(null); setTable(''); setProposal(null); setError(null);
    api<{ tables: RemoteTable[] }>(`/datasources/${encodeURIComponent(datasource)}/remote-tables`)
      .then((d) => { if (!stale) setTables(d.tables); }, (e) => {
        if (!stale) setError({ step: 0, text: tFormat('engine.studio.sync.unread', locale, { label: sourceRow?.label ?? datasource, message: plainRefusal(e).message }) });
      });
    return () => { stale = true; };
  }, [datasource, api]);

  const pickTable = async (row: RemoteTable) => {
    const next = tableId(row);
    asked.current = next;
    setTable(next); setProposal(null); setError(null);
    try {
      const { draft } = await api<{ draft: ObjectDraftAnswer }>(`/datasources/${encodeURIComponent(datasource)}/object-draft`, { method: 'POST', body: { table: row.name, ...(row.schema ? { remoteSchema: row.schema } : {}) } });
      // The table's name, and that of a key the draft saves as `id`, are read here.
      if ([row.name, ...Object.keys(draft.definition.external.columnMap ?? {})].some(romanizerPending)) await loadHanRomanizer();
      if (asked.current !== next) return;
      setExternal(draft.definition.external);
      setProposal(tellApart(proposeSource(draftColumns(draft.definition.fields, draft.definition.external.columnMap, draft), draft.primaryKey ?? [], !!sourceRow && isSystem(sourceRow)), ofSource));
      setLabel(draft.definition.label ?? row.name);
      // A name in a script nothing romanises gives none, and the last step asks for one.
      setName(slugify(romanizeHan(row.name)));
    } catch (e) { if (asked.current === next) fail(0)(e); }
  };

  const labelOf = (column: string | null) => proposal?.fields.find((f) => f.column === column)?.label ?? '';
  const sourceLabel = service ? service.label || service.name : sourceRow?.label ?? datasource;
  const shown = (tables ?? []).filter((r) => tableId(r).toLowerCase().includes(query.trim().toLowerCase()));
  const watermark = proposal && (service ? proposal.changeColumn : watermarkColumnOf(proposal));
  const paging = test.report?.outcome === 'records' && !test.stale ? test.paging : null;
  const possible = !!proposal && (service ? !!paging && !!proposal.keyColumn : canSync(proposal));
  // What a service's test says is not known until it is over, and nothing is saved from one that shows no way to every page.
  const tested = !service || (!test.testing && !!paging);
  const flag = proposal && deletedColumnOf(proposal);
  // A web service's changes and its whole are two different requests, so the choice of step 2 stands.
  const readsAll = !!proposal?.full || (!service && deleted === 'mark' && !flag);
  const flags = proposal ? deletedChoices(proposal) : [];
  // Only a flag shows a delete among a service's changes: without a column that could be one, there is nothing to choose.
  const blind = !!service && !readsAll && flags.length === 0;
  const marks = deleted === 'mark' && !blind;
  const flagged = flags.find((f) => f.column === flag);
  const flagHint = flagged
    ? (flagged.empty ? 'engine.studio.sync.flagEmptyHint' : 'engine.studio.sync.flagHint')
    : (readsAll ? 'engine.studio.sync.markFullHint' : 'engine.studio.sync.flagNeededHint');
  const used = (proposal?.fields ?? []).filter((f) => f.include || f.column === proposal?.keyColumn || f.column === watermark);
  // A web service has no source object.
  const source = service ? undefined : { keyColumn: proposal?.keyColumn ?? null };
  const clashes = nameClashes(used, source);
  // The flag of a table is on the source object even where it is not brought in as a field.
  const flagClash = marks && flagged && source ? nameClashes(used, { ...source, flag: flagged }).get(flagged.column) : undefined;
  const clashText = (clash: NameClash, name: string) => tFormat(clash === 'platform' ? 'engine.studio.sync.nameOfSystem' : 'engine.studio.sync.nameTwice', locale, { label: name.trim() });
  const ready = tested && [
    possible && supported && otherDrafts === 0,
    !!proposal?.keyColumn && clashes.size === 0 && (service ? (!test.changed || test.changed.state === 'kept') : !!watermark),
    !!label.trim() && IDENTIFIER.test(name) && (!marks || readsAll || !!flag) && !flagClash,
  ][step];
  const columnsThat = (fits: (c: SourceProposal['fields'][number]) => boolean) =>
    (proposal?.fields ?? []).filter(fits).map((f) => ({ value: f.column, label: f.label }));

  const refused = (refusal: CreateSyncRefusal) => {
    if (refusal.kind === 'drafts') { setOtherDrafts(refusal.count); return setStep(0); }
    if (refusal.kind === 'taken') return setError({ step: 2, text: tFormat('engine.studio.sync.nameTaken', locale, { name: refusal.name }) });
    const { message } = plainRefusal(refusal.error);
    if (refusal.kind === 'other') return setError({ step: 2, text: tFormat('engine.studio.sync.otherRefused', locale, { name: refusal.name, message }) });
    setError({ step: stepOfRefusal(refusal.type, refusal.path), text: message });
  };

  const create = async () => {
    if (!proposal?.keyColumn || !supported) return;
    setBusy(true); setError(null);
    try {
      const into = await target();
      const stored = prefixObjectName(name, into.namespace);
      const chosen = {
        fields: proposal.fields, keyColumn: proposal.keyColumn, deletedColumn: flag, label: label.trim(), name: stored,
        cadence, timezone: Intl.DateTimeFormat(locale).resolvedOptions().timeZone, sharingModel: sharing,
      };
      const items = service && test.read && paging && test.report?.recordsPath
        ? connectorItems({
          ...chosen, service, read: test.read, recordsPath: test.report.recordsPath, paging, deleted: blind ? 'keep' : deleted,
          ...(test.changed ? { changed: { column: test.changed.column, param: test.changed.param.trim() } } : {}),
        })
        : watermark && external
          ? syncItems({ ...chosen, datasource, external, watermarkColumn: watermark, full: proposal.full, deleted, sourceLabel: `${chosen.label} (${sourceLabel})` })
          : null;
      if (!items) return;
      const { job } = syncNames(stored);
      // That the job is not scheduled here is said on this step already, in the reader's language.
      const made = await withHeldSaveAdvisories(
        { type: 'job', name: job }, () => createSync(client, into.packageId, stored, items, locale), (result) => result.ok,
        { resolves: ({ rule }) => rule === 'job-schedule-notice' && schedule.on === false },
      );
      if (!made.ok) return refused(made.refusal);
      if (!canStart || !made.served) toast.success(t('engine.studio.sync.created', locale));
      else {
        await startSync(api, into.packageId, job).then(
          () => toast.success(t('engine.studio.sync.createdStarted', locale)),
          (e) => toast.warning(tFormat('engine.studio.sync.createdNotStarted', locale, { message: plainRefusal(e).message })),
        );
      }
      onCreated({ name: stored, packageId: into.packageId, label: label.trim() });
    } catch (e) {
      setError({ step: 2, text: plainRefusal(e).message });
    } finally { setBusy(false); }
  };
  React.useLayoutEffect(() => { if (error) setStep(error.step); }, [error]);

  const row = web ? 'sm:grid-cols-[1.25rem_minmax(0,1.1fr)_minmax(0,1.2fr)_minmax(0,1fr)_5.5rem]' : 'sm:grid-cols-[1.25rem_minmax(0,1fr)_minmax(0,1.2fr)_6.5rem]';
  const steps = [t('engine.studio.sync.step1', locale), t('engine.studio.sync.step2', locale), t('engine.studio.sync.step3', locale)];
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className={cn('flex max-h-[min(92dvh,46rem)] flex-col gap-0 p-0 sm:max-w-2xl', DIALOG_VIEWPORT_GUTTER)} data-testid="sync-wizard">
        <DialogHeader className="border-b px-5 pb-3 pt-5 text-start sm:px-6">
          <DialogTitle>{t('engine.studio.sync.title', locale)}</DialogTitle>
          <DialogDescription className="sr-only">{steps[step]}</DialogDescription>
          <ol className="flex items-center gap-2 pt-2 text-xs sm:gap-3 sm:text-sm">
            {steps.map((text, i) => (
              <li key={text} aria-current={i === step ? 'step' : undefined} className={cn('flex items-center gap-1.5', i === step ? 'font-medium text-foreground' : 'text-muted-foreground')}>
                <span className={cn('flex h-5 w-5 items-center justify-center rounded-full border text-2xs', i === step && 'border-primary bg-primary text-primary-foreground', i < step && 'border-primary text-primary')}>
                  {i < step ? <Check className="h-3 w-3" /> : i + 1}
                </span>
                {text}
                {i < 2 && <span aria-hidden className="ms-1 h-px w-4 bg-border sm:ms-2 sm:w-10" />}
              </li>
            ))}
          </ol>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 sm:min-h-[24rem] sm:px-6">
          {error && error.step === step && (
            <p role="alert" className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />{error.text}</p>
          )}

          {step === 0 && proposal && posture === undefined && <Warn>{t('engine.studio.sync.postureUnread', locale)}</Warn>}
          {step === 0 && !walled && otherDrafts > 0 && <Warn>{tFormat('engine.studio.sync.otherDrafts', locale, { n: otherDrafts })}</Warn>}
          {step === 0 && (walled ? (
            <div className="flex flex-col items-center gap-3 py-14 text-center text-sm text-muted-foreground" role="status"><Database className="h-7 w-7" />{t('engine.studio.sync.walled', locale)}</div>
          ) : sources?.length === 0 && services?.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-14 text-sm text-muted-foreground"><Database className="h-7 w-7" />{t('engine.studio.sync.noSource', locale)}<Button variant="outline" onClick={onConnect}>{t('engine.studio.sync.connect', locale)}</Button><p className="text-xs">{t('engine.studio.sync.sourceHint', locale)}</p></div>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="sync-source">{t('engine.studio.sync.source', locale)}</Label>
                <SourcePicker choices={choices} value={service ? serviceId(service) : datasource && `db:${datasource}`} onPick={pickSource} locale={locale} />
                {!service && !datasource && <p className="text-xs text-muted-foreground">{t('engine.studio.sync.sourceHint', locale)}</p>}
              </div>
              {service && !mayTest && <Warn>{tFormat('engine.studio.sync.testNeeds', locale, { capabilities: `${SOURCE_TEST_CAPABILITY}, ${SYNC_START_CAPABILITY}` })}</Warn>}
              {service && <ServiceStep test={test} mayTest={mayTest} locale={locale} />}
              {datasource && (tables || !error) && <div className="space-y-1.5">
                <Label htmlFor="sync-table-search">{t('engine.studio.sync.table', locale)}</Label>
                {(tables?.length ?? 0) > 6 && <div className="relative"><Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input id="sync-table-search" className="ps-8" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('engine.studio.sync.search', locale)} /></div>}
                <div role="radiogroup" aria-label={t('engine.studio.sync.table', locale)} className="divide-y overflow-hidden rounded-md border">
                  {!tables && !error && <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t('engine.studio.sync.reading', locale)}</p>}
                  {tables && !shown.length && <p className="p-3 text-sm text-muted-foreground">{t('engine.studio.sync.noTable', locale)}</p>}
                  {shown.map((r) => {
                    const id = tableId(r);
                    return (
                    <button key={id} type="button" role="radio" aria-checked={table === id} onClick={() => void pickTable(r)} className={cn('flex min-h-11 w-full items-center gap-3 px-3 text-start text-sm hover:bg-muted/60', table === id && 'bg-primary/5')}>
                      <Table2 className={cn('h-4 w-4 shrink-0', table === id ? 'text-primary' : 'text-muted-foreground')} />
                      <span className={cn('min-w-0 flex-1 truncate', table === id && 'font-medium')}>{id}</span>
                      <span className="text-xs text-muted-foreground">{tFormat('engine.studio.sync.columns', locale, { n: r.columnCount })}</span>
                      <Check className={cn('h-4 w-4 text-primary', table !== id && 'invisible')} />
                    </button>
                    );
                  })}
                </div>
              </div>}
              {table && !proposal && !error && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t('engine.studio.sync.reading', locale)}</p>}
              {web && paging && (proposal?.keyColumn
                ? <p className="rounded-md bg-muted/60 p-3 text-sm text-muted-foreground">{tFormat('engine.studio.sync.readyService', locale, { key: labelOf(proposal.keyColumn) })}</p>
                : <Warn>{t('engine.studio.sync.noKey', locale)}</Warn>)}
              {!service && proposal && (
                <p className={cn('rounded-md p-3 text-sm', possible ? 'bg-muted/60 text-muted-foreground' : 'border border-warning/40 bg-warning-subtle text-warning-subtle-foreground')}>
                  {proposal.jointKey ? tFormat('engine.studio.sync.jointKey', locale, { columns: proposal.jointKey.map(labelOf).join(locale.startsWith('zh') ? '、' : ', ') })
                    : !possible ? t('engine.studio.sync.cannot', locale)
                    : !proposal.keyColumn || !watermark ? t('engine.studio.sync.pickNext', locale)
                      : proposal.full ? t('engine.studio.sync.readyFull', locale)
                        : tFormat('engine.studio.sync.ready', locale, { key: labelOf(proposal.keyColumn), change: labelOf(watermark) })}
                </p>
              )}
            </>
          ))}

          {step === 1 && proposal && (
            <>
              {web ? <ServiceChoices test={test} proposal={web} onProposal={setProposal} locale={locale} /> : <div className="grid gap-4 sm:grid-cols-2">
                <ColumnPicker
                  id="sync-key" title={t('engine.studio.sync.key', locale)} hint={t('engine.studio.sync.keyHint', locale)} choose={t('engine.studio.sync.choose', locale)}
                  value={proposal.keyColumn} options={columnsThat(canBeKey)} onPick={(keyColumn) => setProposal({ ...proposal, keyColumn })}
                />
                <ColumnPicker
                  id="sync-change" title={t('engine.studio.sync.change', locale)} choose={t('engine.studio.sync.choose', locale)}
                  hint={proposal.full ? t('engine.studio.sync.changeFullHint', locale) : t('engine.studio.sync.changeHint', locale)}
                  value={proposal.full ? READ_ALL : proposal.changeColumn}
                  options={[...columnsThat(canBeChange), ...(proposal.fields.some(canBeSteady) ? [{ value: READ_ALL, label: t('engine.studio.sync.changeFull', locale) }] : [])]}
                  onPick={(v) => setProposal(v === READ_ALL ? { ...proposal, full: true } : { ...proposal, full: false, changeColumn: v })}
                />
                {proposal.full && (
                  <ColumnPicker
                    id="sync-steady" title={t('engine.studio.sync.steady', locale)} hint={t('engine.studio.sync.steadyHint', locale)} choose={t('engine.studio.sync.choose', locale)}
                    value={proposal.steadyColumn} options={columnsThat(canBeSteady)} onPick={(steadyColumn) => setProposal({ ...proposal, steadyColumn })}
                  />
                )}
              </div>}
              <div>
                <div className="mb-1.5 flex items-baseline justify-between text-sm font-medium">{t('engine.studio.sync.fields', locale)}<span className="text-xs font-normal text-muted-foreground">{tFormat('engine.studio.sync.fieldsCount', locale, { n: proposal.fields.filter((f) => f.include).length, all: proposal.fields.length + (web?.leftOut.length ?? 0) })}</span></div>
                <div className="divide-y rounded-md border">
                  <div className={cn('hidden gap-3 bg-muted/40 px-3 py-2 text-xs text-muted-foreground sm:grid', row)}><span />{t('engine.studio.sync.colSource', locale)}<span>{t('engine.studio.sync.colName', locale)}</span>{web && <span>{t('engine.studio.sync.example', locale)}</span>}<span>{t('engine.studio.sync.colType', locale)}</span></div>
                  {proposal.fields.map((f, i) => {
                    const needed = f.column === proposal.keyColumn || f.column === watermark;
                    const clash = clashes.get(f.column);
                    const clashId = `sync-clash-${f.column}`;
                    const set = (patch: Partial<typeof f>) => setProposal({ ...proposal, fields: proposal.fields.map((g, j) => (j === i ? { ...g, ...patch } : g)) });
                    return (
                      <div key={f.column} className={cn('grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2', row)}>
                        <Checkbox checked={f.include || needed} disabled={needed} onCheckedChange={(v) => set({ include: v === true })} aria-label={f.remote} />
                        <span className="truncate font-mono text-xs">{f.remote}{needed && <span className="ms-2 [unicode-bidi:isolate] rounded bg-primary/10 px-1.5 py-0.5 font-sans text-2xs text-primary">{t('engine.studio.sync.needed', locale)}</span>}</span>
                        <Input className="order-last col-span-2 col-start-2 h-10 sm:order-none sm:col-span-1 sm:col-start-auto sm:h-8" value={f.label} disabled={!f.include && !needed} onChange={(e) => set({ label: e.target.value })} aria-label={`${t('engine.studio.sync.colName', locale)}: ${f.remote}`} aria-invalid={clash ? true : undefined} aria-describedby={clash ? clashId : undefined} />
                        {web && <span className="hidden truncate text-xs text-muted-foreground sm:block">{web.examples[f.column] || t('engine.studio.sync.noValue', locale)}</span>}
                        <span className="text-xs text-muted-foreground">{t(`engine.fieldType.${f.type}`, locale)}</span>
                        {clash && <p id={clashId} className="order-last col-span-2 col-start-2 text-xs text-destructive sm:col-start-3">{clashText(clash, f.label)}</p>}
                      </div>
                    );
                  })}
                  {web?.leftOut.map((f) => (
                    <div key={f.name} className={cn('grid grid-cols-[1.25rem_minmax(0,1fr)_minmax(0,1.6fr)] items-center gap-3 px-3 py-2 text-xs text-muted-foreground', row)}>
                      <Checkbox disabled checked={false} aria-label={f.name} /><span className="truncate font-mono">{f.name}</span><span className="sm:col-span-3">{problemText(f.problem, locale)}</span>
                    </div>
                  ))}
                  {!!test.report?.fieldsLeftOut && web && <p className="px-3 py-2 text-xs text-muted-foreground">{tFormat('engine.studio.sync.fieldsMore', locale, { n: test.report.fieldsLeftOut })}</p>}
                </div>
              </div>
            </>
          )}

          {step === 2 && proposal && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5"><Label htmlFor="sync-name">{t('engine.studio.sync.name', locale)}</Label><Input id="sync-name" className="h-10 sm:h-9" value={label} onChange={(e) => setLabel(e.target.value)} /></div>
                <div className="space-y-1.5"><Label htmlFor="sync-id">{t('engine.studio.sync.identifier', locale)}</Label><Input id="sync-id" className="h-10 font-mono sm:h-9" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} />{!IDENTIFIER.test(name)
                  ? <p className="text-xs text-muted-foreground">{t('engine.studio.sync.identifierRule', locale)}</p>
                  : namespace && <p className="truncate text-xs text-muted-foreground">{tFormat('engine.studio.sync.storedAs', locale, { name: prefixObjectName(name, namespace) })}</p>}</div>
                <div className="space-y-1.5"><Label htmlFor="sync-cadence">{t('engine.studio.sync.cadence', locale)}</Label><StudioPicker id="sync-cadence" value={cadence} options={(['quarter', 'hour', 'day'] as const).map((value) => ({ value, label: t(CADENCES[value], locale) }))} onPick={(v) => setCadence(v as Cadence)} className={PICKER} /></div>
                <div className="space-y-1.5"><Label htmlFor="sync-who">{t('engine.studio.sync.who', locale)}</Label><StudioPicker id="sync-who" value={sharing} options={[{ value: 'public_read', label: t('engine.studio.sync.whoAll', locale) }, { value: 'private', label: t('engine.studio.sync.whoPrivate', locale) }]} onPick={setSharing} className={PICKER} /></div>
                <div className="space-y-1.5"><Label htmlFor="sync-deleted">{t('engine.studio.sync.deleted', locale)}</Label><StudioPicker id="sync-deleted" value={blind ? 'keep' : deleted} options={[{ value: 'keep', label: t('engine.studio.sync.keep', locale) }, ...(blind ? [] : [{ value: 'mark', label: t('engine.studio.sync.mark', locale) }])]} onPick={(v) => setDeleted(v as 'keep' | 'mark')} className={PICKER} />{blind && <p className="text-xs text-muted-foreground">{t('engine.studio.sync.blindHint', locale)}</p>}</div>
                {marks && (
                  <div className="space-y-1.5">
                    <ColumnPicker
                      id="sync-flag" title={t('engine.studio.sync.flag', locale)} choose={t('engine.studio.sync.choose', locale)}
                      hint={t(flagHint, locale)}
                      value={flag ?? (readsAll ? NO_FLAG : null)}
                      options={[...flags.map((f) => ({ value: f.column, label: f.label })), ...(service && !readsAll ? [] : [{ value: NO_FLAG, label: t('engine.studio.sync.flagNone', locale) }])]}
                      onPick={(v) => setProposal({ ...proposal, deletedColumn: v === NO_FLAG ? null : v })}
                    />
                    {flagClash && flagged && <p role="alert" className="text-xs text-destructive">{clashText(flagClash, flagged.label)}</p>}
                  </div>
                )}
              </div>
              <p className="rounded-md bg-muted/60 p-3 text-sm leading-relaxed">
                {service && test.read
                  ? tFormat(readsAll ? 'engine.studio.sync.summaryServiceAll' : 'engine.studio.sync.summaryServiceChanged', locale, { cadence: t(CADENCES[cadence], locale), address: addressOf(service, test.read), source: sourceLabel, name: label })
                  : tFormat(readsAll ? 'engine.studio.sync.summaryFull' : 'engine.studio.sync.summary', locale, { cadence: t(CADENCES[cadence], locale), table, source: sourceLabel, name: label })}
              </p>
              {paging && test.report?.paging.state === 'proven' && <p className="text-xs text-muted-foreground">{tFormat('engine.studio.sync.callsHint', locale, { n: test.report.records })}</p>}
              {service && test.startOnWord && <Warn>{t('engine.studio.sync.startUncheckedNote', locale)}</Warn>}
              {schedule.on === false && <Warn>{schedule.hostOff ?? t('engine.studio.sync.schedulesOff', locale)}</Warn>}
              {!mayStart && !schedule.hostOff && <Warn>{tFormat('engine.studio.sync.noStart', locale, { capability: SYNC_START_CAPABILITY })}</Warn>}
            </>
          )}
        </div>

        <DialogFooter className="flex-row justify-between gap-2 border-t px-5 py-3 sm:justify-between sm:px-6">
          <Button variant="ghost" disabled={busy} onClick={() => (step === 0 ? onBack() : setStep((step - 1) as 0 | 1))}><ArrowLeft className="me-1.5 h-4 w-4" />{t('engine.studio.sync.back', locale)}</Button>
          {step < 2
            ? <Button disabled={!ready} onClick={() => { setError(null); setStep((step + 1) as 1 | 2); }}>{t('engine.studio.sync.next', locale)}</Button>
            : <Button disabled={!ready || busy} onClick={() => void create()}>{busy ? t('engine.studio.sync.creating', locale) : canStart ? t('engine.studio.sync.create', locale) : t('engine.studio.sync.createOnly', locale)}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
