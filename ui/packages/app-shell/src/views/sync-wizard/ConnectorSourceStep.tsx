// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sync wizard's web service screens (ADR-0153): the source list, what to
 * read and its test (step 1), and which records each sync reads (step 2). What
 * they decide is `connectorSource.ts`.
 */

import * as React from 'react';
import { Check, CircleCheck, Database, Globe, Loader2, Plus, Server, X } from 'lucide-react';
import { Button, Checkbox, Input, Label, Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue, cn } from '@object-ui/components';
import { loadHanRomanizer, romanizerPending } from '@object-ui/react';
import { customizationBasePackageId } from '@objectstack/spec/browser-safe';
import type { ConnectorSourceTrialReport } from '@objectstack/spec/api';

import { StudioPicker } from '../studio-design/StudioPicker.js';
import { fetchListedPackageManifests } from '../studio-design/packages-io.js';
import { t, tFormat, type SupportedLocale } from '../metadata-admin/i18n.js';
import {
  addressParams,
  canTest,
  changeParamOf,
  keyChoices,
  mayNeedPage,
  offeredServices,
  provenPaging,
  readActions,
  readOf,
  requiredParams,
  startUnchecked,
  trialRequest,
  untriedWay,
  type PagingChoice,
  type Problem,
  type Service,
  type ServiceProposal,
  type ServiceRead,
} from './connectorSource.js';
import { readServices, SyncDoorError, testSource, type SyncApi } from './syncDoors.js';
import { deletedChoices, deletedColumnOf } from './syncWizardModel.js';
import { ColumnPicker, PICKER, Warn } from './syncWizardParts.js';

const HINT = 'text-xs text-muted-foreground';
/** The most records and fields the test's own table shows. */
const SHOWN_RECORDS = 3;
const SHOWN_FIELDS = 5;

// ── the source list ─────────────────────────────────────────────────────────

/**
 * The services the package can read, and the package its test is asked for.
 * Until the first item is written a read-only base has no customization
 * package, and its own reach is that package's.
 */
export function useServices(api: SyncApi, packageId: string, open: boolean): { services: Service[] | null; askedFor: string } {
  const [answer, setAnswer] = React.useState<{ services: Service[]; askedFor: string } | null>(null);
  React.useEffect(() => {
    if (!open) return;
    let stale = false;
    const scoped = async () => {
      const [listed, walk] = await Promise.all([fetchListedPackageManifests(), import('@objectstack/metadata-core')]);
      const askedFor = listed.has(packageId) ? packageId : customizationBasePackageId(packageId) ?? packageId;
      // The server's own walk: an App's customization package also reaches the packages the App brings.
      const closure = walk.packageDependencyClosure(askedFor, { getPackage: (id) => listed.get(id), getAllPackages: () => [...listed.values()] });
      // The mapping's own reach: a customization package still to be made depends on its base, and holds no connector.
      return { askedFor, scope: closure && askedFor !== packageId ? { packageId, dependencies: [closure.packageId, ...closure.dependencies] } : closure };
    };
    // Neither read stops the wizard: databases are offered without them, and the server judges a test.
    Promise.all([readServices(api).catch(() => []), scoped().catch(() => ({ askedFor: packageId, scope: undefined }))])
      .then(([all, { askedFor, scope }]) => { if (!stale) setAnswer({ services: offeredServices(all, scope), askedFor }); });
    return () => { stale = true; };
  }, [api, packageId, open]);
  return { services: answer?.services ?? null, askedFor: answer?.askedFor ?? packageId };
}

/** A database, another system a plugin's driver reads, or a web service a connector calls. */
export interface SourceChoice { id: string; label: string; kind: 'database' | 'system' | 'web' }

export function SourcePicker({ choices, value, onPick, locale }: { choices: readonly SourceChoice[]; value: string; onPick: (id: string) => void; locale: SupportedLocale }) {
  const groups = [['database', 'engine.studio.sync.databases', Database], ['system', 'engine.studio.sync.systems', Server], ['web', 'engine.studio.sync.services', Globe]] as const;
  return (
    <Select value={value} onValueChange={onPick}>
      <SelectTrigger id="sync-source" className={PICKER}><SelectValue placeholder={t('engine.studio.sync.chooseSource', locale)} /></SelectTrigger>
      <SelectContent>
        {groups.map(([kind, title, Icon]) => {
          const own = choices.filter((c) => c.kind === kind);
          return own.length > 0 && (
            <SelectGroup key={title}>
              <SelectLabel className="text-xs font-normal text-muted-foreground">{t(title, locale)}</SelectLabel>
              {own.map((c) => <SelectItem key={c.id} value={c.id}><span className="flex items-center gap-2"><Icon className="h-4 w-4 shrink-0 text-muted-foreground" />{c.label}</span></SelectItem>)}
            </SelectGroup>
          );
        })}
      </SelectContent>
    </Select>
  );
}

// ── the test ────────────────────────────────────────────────────────────────

/** "Changed since", as the person asks for it; `state` is its test's answer, gone with the next edit. */
export interface ChangedRead { column: string; param: string; state?: 'kept' | 'ignored' | 'unproven'; problem?: string }

interface ServiceTestOptions {
  api: SyncApi;
  /** The package the connector is resolved for. */
  askedFor: string;
  locale: SupportedLocale;
  /** A test is sent: what an earlier one was refused for is over. */
  onAsk: () => void;
  onRead: (report: ConnectorSourceTrialReport, service: Service, read: ServiceRead) => void;
  /** The test was not sent, on the step that asked for it. */
  onRefused: (step: 0 | 1, error: unknown) => void;
}

/** One service's read and its test. */
export function useServiceTest({ api, askedFor, locale, onAsk, onRead, onRefused }: ServiceTestOptions) {
  const [service, setService] = React.useState<Service | null>(null);
  const [read, setRead] = React.useState<ServiceRead | null>(null);
  const [test, setTest] = React.useState<{ asked: string; report: ConnectorSourceTrialReport; calls: number; fromOne?: boolean } | null>(null);
  const [changed, setChanged] = React.useState<ChangedRead | null>(null);
  const [testing, setTesting] = React.useState(false);
  /** The test asked for last: the answer of an earlier one is dropped. */
  const turn = React.useRef(0);

  const paging = test && provenPaging(test.report, test.fromOne);
  const spelled = service && read ? JSON.stringify(trialRequest(askedFor, service, read)) : '';
  const ask = async <T,>(step: 0 | 1, send: () => Promise<T>, done: (answer: T) => void) => {
    const mine = (turn.current += 1);
    setTesting(true); onAsk();
    try {
      const answer = await send();
      if (turn.current === mine) done(answer);
    } catch (e) {
      if (turn.current === mine) onRefused(step, e);
    } finally { if (turn.current === mine) setTesting(false); }
  };
  return {
    service, read, setRead, testing, changed, setChanged,
    report: test?.report ?? null,
    /** The calls that answer took. */
    calls: test?.calls ?? 0,
    /** The paging a sync is saved with, or `null` while it is not known that every page can be read. */
    paging,
    /** The person's word that the service's first page is page 1, where that answer could not check it; gone with the next test. */
    fromOne: !!test?.fromOne,
    /** The paging rests on that word and not on the test, which the last step says again. */
    startOnWord: !!test?.fromOne && startUnchecked(test.report),
    setFromOne: (fromOne: boolean) => setTest((now) => now && { ...now, fromOne }),
    /** What is written now is not what was tested. */
    stale: !!test && test.asked !== spelled,
    pick: (next: Service | null) => {
      turn.current += 1;
      setTesting(false); setTest(null); setChanged(null); setService(next);
      setRead(next && readOf(readActions(next)[0]));
    },
    pickAction: (key: string) => {
      const action = service && readActions(service).find((a) => a.key === key);
      if (!action || key === read?.action) return;
      turn.current += 1;
      setTesting(false); setTest(null); setChanged(null); setRead(readOf(action));
    },
    run: async (over: Partial<ServiceRead> = {}) => {
      if (!service || !read) return;
      const next = { ...read, ...over };
      const body = trialRequest(askedFor, service, next);
      setRead(next);
      await ask(0, async () => {
        let report = await testSource(api, body);
        let { calls } = report;
        const way = body.paging ? null : untriedWay(report);
        if (way) {
          const second = await testSource(api, { ...body, recordsPath: report.recordsPath, paging: way }).catch((e: unknown) => {
            // The service declares the parameter in a form that a sync cannot send.
            if (e instanceof SyncDoorError && e.details?.reason === 'input_schema_mismatch') return null;
            throw e;
          });
          calls += second?.calls ?? 0;
          // The records were read without the parameter: an answer to it that holds none speaks of the paging only.
          const refused = second?.sourceStatus !== undefined && second.sourceStatus >= 400 ? { sourceStatus: second.sourceStatus } : {};
          report = second?.outcome === 'records' ? second : { ...report, paging: { ...way, state: 'second_page_failed', ...refused } };
        }
        if (romanizerPending(`${next.path} ${report.fields.map((f) => f.name).join(' ')}`)) await loadHanRomanizer();
        return { report, calls };
      }, ({ report, calls }) => { setChanged(null); setTest({ asked: JSON.stringify(body), report, calls }); if (report.outcome === 'records') onRead(report, service, next); });
    },
    runChanged: async (proposal: ServiceProposal) => {
      const by = changed && proposal.changes.find((c) => c.field === changed.column);
      if (!service || !read || !changed || !by || !paging) return;
      const field = proposal.fields.find((f) => f.column === by.field)!.remote;
      await ask(1, () => testSource(api, {
        ...trialRequest(askedFor, service, read), recordsPath: test.report.recordsPath, paging,
        watermark: { field, param: changed.param.trim(), from: by.testFrom },
      }), (report) => setChanged((now) => {
        // Edited while it was tested: the answer is about what it said before.
        if (now?.column !== changed.column || now.param !== changed.param) return now;
        return { ...now, ...(report.watermark ? { state: report.watermark.state } : { problem: outcomeText(report, locale) }) };
      }));
    },
  };
}
export type ServiceTest = ReturnType<typeof useServiceTest>;

const status = (n: number | undefined) => (n === undefined ? '' : ` (${n})`);

/** What a test that read no records says to do. */
export function outcomeText({ outcome, sourceStatus }: ConnectorSourceTrialReport, locale: SupportedLocale): string {
  return outcome === 'records' ? '' : tFormat(`engine.studio.sync.outcome.${outcome}`, locale, { status: status(sourceStatus) });
}

/** Why the test does not show that every page can be read. */
function pagingText(report: ConnectorSourceTrialReport, locale: SupportedLocale): string {
  const { paging, records } = report;
  // Without the name of what was tried there is only this to say, and an answer that is everything today is no way to a next page.
  const state = startUnchecked(report) ? 'start_unchecked' : (paging.state === 'complete' && !provenPaging(report)) || (paging.state === 'marker_missing' && !paging.nextPath) || (paging.state === 'repeated' && !paging.param) ? 'unknown' : paging.state;
  return tFormat(`engine.studio.sync.paging.${state}`, locale, { n: records, param: paging.param ?? '', path: paging.nextPath ?? '', status: status(paging.sourceStatus) });
}

export function problemText(problem: Problem, locale: SupportedLocale): string {
  return t(`engine.studio.sync.problem.${problem === 'object' || problem === 'nested' ? 'list' : problem}`, locale);
}

// ── step 1 ──────────────────────────────────────────────────────────────────

const STYLES: ReadonlyArray<{ value: PagingChoice; label: string }> = [
  { value: 'page', label: 'engine.studio.sync.byPage' },
  { value: 'offset', label: 'engine.studio.sync.byOffset' },
  { value: 'cursor', label: 'engine.studio.sync.byCursor' },
  { value: 'none', label: 'engine.studio.sync.byNone' },
];

export function ServiceStep({ test, mayTest, locale }: { test: ServiceTest; mayTest: boolean; locale: SupportedLocale }) {
  const { service, read, setRead, report, calls, stale, testing } = test;
  const [paging, setPaging] = React.useState(false);
  React.useEffect(() => setPaging(false), [service]);
  if (!service || !read) return null;
  const edit = (patch: Partial<ServiceRead>) => setRead({ ...read, ...patch });
  const param = (i: number, patch: Partial<ServiceRead['params'][number]>) => edit({ params: read.params.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const actions = readActions(service);
  const action = actions.find((a) => a.key === read.action);
  const fixed = requiredParams(action);
  const readRecords = report?.outcome === 'records';
  const proven = report ? provenPaging(report) : null;
  const pages = read.paging ?? { style: (report?.paging.style && report.paging.style !== 'none' ? report.paging.style : 'page') as PagingChoice, param: report?.paging.param ?? 'page', nextPath: report?.paging.nextPath ?? '' };
  // Shown unasked, it stands for the answer on screen only: another address or parameter is tried afresh.
  const unproven = readRecords && !proven && !stale;
  const startUnknown = unproven && startUnchecked(report);
  // Nothing was read: the service may answer only when a page is named, and the first test names none.
  const pageUnnamed = !!report && !stale && !read.paging && mayNeedPage(report);
  const pageFixed = read.params.some((p) => p.name.trim() === pages.param.trim());
  const pagingOpen = !!read.paging || paging || unproven || pageUnnamed;
  const shown = report ? report.fields.filter((f) => f.parent === undefined && !f.problem).slice(0, SHOWN_FIELDS).map((f) => f.name) : [];
  const sample = report?.sample.slice(0, SHOWN_RECORDS) ?? [];

  return (
    <>
      {report && !readRecords && !stale && <Warn>{outcomeText(report, locale)}</Warn>}
      {service.provider === 'rest' ? (
        <div className="space-y-1.5">
          <Label htmlFor="sync-address">{t('engine.studio.sync.address', locale)}</Label>
          <Input id="sync-address" dir="ltr" className="h-10 font-mono sm:h-9" value={read.path} onChange={(e) => edit({ path: e.target.value, recordsPath: undefined, paging: undefined })} />
          <p className={HINT}>{t('engine.studio.sync.addressHint', locale)}</p>
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label id="sync-operation">{t('engine.studio.sync.operation', locale)}</Label>
          <div role="radiogroup" aria-labelledby="sync-operation" className="max-h-64 divide-y overflow-y-auto rounded-md border">
            {actions.map((a) => (
              <button key={a.key} type="button" role="radio" aria-checked={a.key === read.action} onClick={() => test.pickAction(a.key)} className={cn('flex min-h-11 w-full items-center gap-3 px-3 text-start text-sm hover:bg-muted/60', a.key === read.action && 'bg-primary/5')}>
                <Globe className={cn('h-4 w-4 shrink-0', a.key === read.action ? 'text-primary' : 'text-muted-foreground')} />
                <span className={cn('min-w-0 flex-1 truncate', a.key === read.action && 'font-medium')}>{a.label || a.key}</span>
                {a.label && a.label !== a.key && <span className="truncate font-mono text-xs text-muted-foreground">{a.key}</span>}
                <Check className={cn('h-4 w-4 shrink-0 text-primary', a.key !== read.action && 'invisible')} />
              </button>
            ))}
          </div>
          <p className={HINT}>{t('engine.studio.sync.operationHint', locale)}</p>
        </div>
      )}
      {addressParams(action).map((name) => (
        <div key={name} className="space-y-1.5">
          <Label htmlFor={`sync-in-${name}`}>{tFormat('engine.studio.sync.inAddress', locale, { name })}</Label>
          <Input id={`sync-in-${name}`} className="h-10 font-mono sm:h-9" value={read.inAddress[name] ?? ''} onChange={(e) => edit({ inAddress: { ...read.inAddress, [name]: e.target.value } })} />
        </div>
      ))}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-sm font-medium">
          {t('engine.studio.sync.params', locale)}
          <Button variant="ghost" size="sm" className="h-10 sm:h-7" onClick={() => edit({ params: [...read.params, { name: '', value: '' }] })}><Plus className="me-1 h-3.5 w-3.5" />{t('engine.studio.sync.addParam', locale)}</Button>
        </div>
        {read.params.map((p, i) => {
          const needed = fixed.includes(p.name) && read.params.findIndex((q) => q.name === p.name) === i;
          return (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.5rem] items-center gap-2">
              <Input className="h-10 font-mono sm:h-9" value={p.name} disabled={needed} onChange={(e) => param(i, { name: e.target.value })} aria-label={`${t('engine.studio.sync.paramName', locale)} ${i + 1}`} placeholder={t('engine.studio.sync.paramName', locale)} />
              <Input className="h-10 font-mono sm:h-9" value={p.value} onChange={(e) => param(i, { value: e.target.value })} aria-label={`${t('engine.studio.sync.paramValue', locale)} ${i + 1}`} placeholder={t('engine.studio.sync.paramValue', locale)} />
              {!needed && <Button variant="ghost" size="icon" className="h-10 w-10 sm:h-9 sm:w-9" onClick={() => edit({ params: read.params.filter((_, j) => j !== i) })} aria-label={`${t('engine.studio.sync.removeParam', locale)} ${i + 1}`}><X className="h-4 w-4" /></Button>}
            </div>
          );
        })}
      </div>
      {unproven && <Warn>{pagingText(report, locale)}</Warn>}
      {startUnknown && (
        <div className="flex items-start gap-2">
          <Checkbox id="sync-from-one" className="mt-0.5" checked={test.fromOne} onCheckedChange={(v) => test.setFromOne(v === true)} aria-describedby="sync-from-one-hint" />
          <div className="space-y-1">
            <Label htmlFor="sync-from-one" className="block leading-5">{t('engine.studio.sync.fromOne', locale)}</Label>
            <p id="sync-from-one-hint" className={HINT}>{t('engine.studio.sync.fromOneHint', locale)}</p>
          </div>
        </div>
      )}
      {(startUnknown || pageUnnamed) && !pageFixed && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" className="h-10 sm:h-9" disabled={testing || !mayTest || !canTest(service, read)} onClick={() => void test.run({ params: [...read.params, { name: pages.param.trim(), value: '0' }], paging: pages })}>{t('engine.studio.sync.testPageZero', locale)}</Button>
          <span className={cn(HINT, 'min-w-0 flex-1')}>{tFormat('engine.studio.sync.testPageZeroHint', locale, { param: pages.param })}</span>
        </div>
      )}
      {pagingOpen && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="sync-paging">{t('engine.studio.sync.paging', locale)}</Label>
            <StudioPicker id="sync-paging" value={pages.style} options={STYLES.map(({ value, label }) => ({ value, label: t(label, locale) }))} onPick={(style) => edit({ paging: { ...pages, style: style as PagingChoice, param: style === pages.style ? pages.param : { page: 'page', offset: 'offset', cursor: 'cursor', none: '' }[style as PagingChoice], nextPath: pages.nextPath } })} className={PICKER} />
            <p className={HINT}>{pages.style === 'none' ? t('engine.studio.sync.byNoneHint', locale) : t('engine.studio.sync.pagingHint', locale)}</p>
          </div>
          {pages.style !== 'none' && (
            <div className="space-y-1.5">
              <Label htmlFor="sync-page-param">{t('engine.studio.sync.pageParam', locale)}</Label>
              <Input id="sync-page-param" className="h-10 font-mono sm:h-9" value={pages.param} onChange={(e) => edit({ paging: { ...pages, param: e.target.value } })} />
            </div>
          )}
          {pages.style !== 'none' && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="sync-next-path">{pages.style === 'cursor' ? t('engine.studio.sync.nextPath', locale) : t('engine.studio.sync.morePath', locale)}</Label>
              <Input id="sync-next-path" className="h-10 font-mono sm:h-9" value={pages.nextPath} onChange={(e) => edit({ paging: { ...pages, nextPath: e.target.value } })} />
              <p className={HINT}>{t('engine.studio.sync.nextPathHint', locale)}</p>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" className="h-10 sm:h-9" disabled={testing || !mayTest || !canTest(service, read)} onClick={() => void test.run(unproven && !read.paging ? { paging: pages } : {})}>
          {testing && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{testing ? t('engine.studio.sync.testing', locale) : report ? t('engine.studio.sync.testAgain', locale) : t('engine.studio.sync.test', locale)}
        </Button>
        <span className={cn(HINT, 'min-w-0 flex-1')}>{stale ? t('engine.studio.sync.testStale', locale) : t('engine.studio.sync.testHint', locale)}</span>
      </div>
      {readRecords && (
        <div className={cn('space-y-2', stale && 'opacity-60')}>
          <div className="flex items-baseline justify-between gap-2 text-sm font-medium">
            {tFormat('engine.studio.sync.readCount', locale, { n: report.records, calls })}
            <span className={cn(HINT, 'font-normal')}>{tFormat('engine.studio.sync.first', locale, { n: sample.length })}</span>
          </div>
          {report.lists.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="sync-list">{t('engine.studio.sync.list', locale)}</Label>
              <StudioPicker id="sync-list" value={report.recordsPath ?? ''} options={report.lists.map((l) => ({ value: l.path, label: tFormat('engine.studio.sync.listOption', locale, { path: l.path, n: l.records }) }))} onPick={(recordsPath) => { if (recordsPath !== report.recordsPath) void test.run({ recordsPath, paging: undefined }); }} className={PICKER} />
            </div>
          )}
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-xs">
              <thead className="bg-muted/40 text-muted-foreground"><tr>{shown.map((name) => <th key={name} className="px-3 py-2 text-start font-mono font-normal">{name}</th>)}</tr></thead>
              <tbody className="divide-y">{sample.map((r, i) => <tr key={i}>{shown.map((name) => <td key={name} className="max-w-40 truncate px-3 py-2">{String(r[name] ?? '')}</td>)}</tr>)}</tbody>
            </table>
          </div>
          {!stale && proven && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <CircleCheck className="h-4 w-4 shrink-0 text-success" /><span className="min-w-0 flex-1">{pagingText(report, locale)}</span>
              {!pagingOpen && <Button variant="link" size="sm" className="h-10 px-0 text-xs sm:h-6" onClick={() => setPaging(true)}>{t('engine.studio.sync.changePaging', locale)}</Button>}
            </p>
          )}
        </div>
      )}
    </>
  );
}

// ── step 2 ──────────────────────────────────────────────────────────────────

const ALL = ' all';

export function ServiceChoices({ test, proposal, onProposal, locale }: { test: ServiceTest; proposal: ServiceProposal; onProposal: (p: ServiceProposal) => void; locale: SupportedLocale }) {
  const { report, service, read, changed, setChanged, testing } = test;
  if (!report || !service || !read) return null;
  const n = report.records;
  const label = (column: string) => proposal.fields.find((f) => f.column === column)?.label ?? column;
  const choose = (column: string | null) =>
    setChanged(column === null ? null : { column, param: changed?.param ?? changeParamOf(readActions(service).find((a) => a.key === read.action)) });
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <ColumnPicker
          id="sync-key" title={t('engine.studio.sync.key', locale)} hint={tFormat('engine.studio.sync.keyTested', locale, { n })} choose={t('engine.studio.sync.choose', locale)} value={proposal.keyColumn}
          options={keyChoices(proposal, report).map((f) => ({ value: f.column, label: f.label }))}
          onPick={(keyColumn) => onProposal({ ...proposal, keyColumn })}
        />
        <ColumnPicker
          id="sync-which" title={t('engine.studio.sync.which', locale)} choose={t('engine.studio.sync.choose', locale)} value={changed?.column ?? ALL}
          hint={!changed ? t('engine.studio.sync.whichAllHint', locale) : tFormat(`engine.studio.sync.${deletedColumnOf(proposal) ? 'whichChangedHint' : deletedChoices(proposal).length > 0 ? 'whichChangedFlag' : 'whichChangedBlind'}`, locale, { n })}
          options={[{ value: ALL, label: t('engine.studio.sync.whichAll', locale) }, ...proposal.changes.map((c) => ({ value: c.field, label: tFormat('engine.studio.sync.whichChanged', locale, { field: label(c.field) }) }))]}
          onPick={(v) => choose(v === ALL ? null : v)}
        />
      </div>
      {changed && (
        <div className="space-y-1.5">
          <Label htmlFor="sync-since">{t('engine.studio.sync.since', locale)}</Label>
          <div className="flex gap-2">
            <Input id="sync-since" className="h-10 font-mono sm:h-9" value={changed.param} placeholder="updated_since" onChange={(e) => setChanged({ column: changed.column, param: e.target.value })} />
            <Button variant="outline" className="h-10 sm:h-9" disabled={testing || !changed.param.trim()} onClick={() => void test.runChanged(proposal)}>{testing && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{testing ? t('engine.studio.sync.testing', locale) : t('engine.studio.sync.sinceTest', locale)}</Button>
          </div>
          {changed.state === 'kept' ? <p className="flex items-center gap-2 text-xs text-muted-foreground"><CircleCheck className="h-4 w-4 shrink-0 text-success" />{t('engine.studio.sync.since.kept', locale)}</p>
            : changed.state || changed.problem ? <Warn>{changed.problem ?? t(`engine.studio.sync.since.${changed.state!}`, locale)}</Warn>
              : <p className={HINT}>{t('engine.studio.sync.sinceHint', locale)}</p>}
        </div>
      )}
    </>
  );
}
