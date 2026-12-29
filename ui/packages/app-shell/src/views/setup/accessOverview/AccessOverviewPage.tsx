// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Access & Sharing → Access Overview (objectstack#41282; mockup screen
 * `ao`): every object, who can use it (the positions whose holders read it,
 * each with its people count, and the people who read it through a personal
 * exception), and who sees its records by default.
 *
 * The chips and the counts are the SERVER's answer
 * (`client.security.describeAccessOverview`), computed by the code that
 * answers each position's "What they can do" tab, so a chip and the tab it
 * opens cannot disagree (ruling ① on #41282). This page labels, filters and
 * folds; it decides nothing.
 *
 * Phase 2 (objectstack#41795, ADR-0168 D3.1): who sees an object's records
 * by default is read from, and changed through, the default visibility door
 * (`GET` / `PUT /security/object-default-visibility`), for a caller who holds
 * metadata management. Each adjustable row offers 修改, which opens
 * {@link DefaultVisibilityDialog}; an adjusted row is marked 已调整 with the
 * app's value and 恢复应用默认. A widening is confirmed in the dialog and sent
 * with `confirmWidening`; the door's "confirmation required" answer turns
 * into that same confirm step, never into a raw error. Restoring the app's
 * value is not confirmed by the door, so a restore that widens says so on its
 * face. The three objects that take no adjustment (a detail that follows its
 * master, an object with no owner field, a platform object) say why instead.
 * ⛔ The page writes the one key through the door and nothing else: no
 * metadata save of the object extension, on any path. The change note waits
 * on the door's audit note, so the dialog has no note field yet.
 * (objectstack#41802) The dialog lists who the change really reaches, from
 * the access-impact door ({@link AccessImpactPanel}); that read never blocks
 * the save. A position chip whose served adjustment says the organization
 * changed it is marked 已调整, as the default visibility cell is.
 *
 * The read-only admin, a delegated admin and anyone else without metadata
 * management see the values and no picker, with one line saying they may
 * view but not change. Under a walled tenancy posture the door refuses even
 * the read to an organization's administrator: the page says so in a
 * sentence and offers no picker.
 * "Check if someone can access" opens {@link ExplainAccessDialog}, which asks
 * the server's `explain` contract and answers in plain words (objectstack#41583).
 *
 * Gated as the positions pages are ({@link holdsAccessDirectoryCapability}):
 * the overview must not widen who reads the catalog they read.
 */

import * as React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Skeleton,
  cn,
} from '@object-ui/components';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { actionErrorDetail } from '@object-ui/core';
import { useObjectTranslation } from '@object-ui/i18n';
import { useAdapter } from '@object-ui/react';
import { toast } from 'sonner';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { usePermissions } from '@object-ui/permissions';
import { Info } from 'lucide-react';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { useCanAuthorMetadata } from '../../../hooks/useCanAuthorMetadata.js';
import { useShellSidebarExpandSlot } from '../../../layout/shellPageActionsSlot.js';
import { apiBase } from '../../../utils/apiBase.js';
import {
  ACCESS_DIRECTORY_CAPABILITY,
  ACCESS_DIRECTORY_PATH,
  SETUP_POSITIONS_TYPE,
  holdsAccessDirectoryCapability,
} from '../accessDirectory.js';
import { HeaderAssistantGroup } from '../HeaderAssistantGroup.js';
import { useSetupPositions } from '../positions/useSetupPositions.js';
import { positionLabelOf, setLabelOf, sourceLabel } from '../positions/positionsUi.js';
import { adjustmentOf, sourceOf } from '../positions/positionsModel.js';
import { sentenceGap, usePositionsCopy } from '../positions/positionsCopy.js';
import { failureText, httpStatusOf } from '../positions/positionWhat.js';
import { showRefusal } from '../positions/ConfirmWriteDialog.js';
import { SetupAccessFrame, joinNames } from '../positions/setupAccessWords.js';
import { audiencesFor, mayEditBeside, visibilityPairOf, visibilityValueOf, type VisibilityAudience } from '../../defaultVisibilityChoices.js';
import { useAccessOverviewCopy } from './accessOverviewCopy.js';
import { UpgradeNoticeLink } from '../upgradeNotices/UpgradeNoticeBanner.js';
import { useUpgradeFindings } from '../upgradeNotices/useUpgradeFindings.js';
import { ExplainAccessDialog, type ExplainObjectOption } from './ExplainAccessDialog.js';
import { AccessImpactPanel, type ImpactLabels } from './AccessImpactPanel.js';
import { isCustomSharingModel } from '@objectstack/spec/data';
import {
  DEFAULT_VISIBILITY_PATH,
  changeSentenceKeys,
  defaultVisibilityEntriesOf,
  defaultVisibilityEntryOf,
  detailsOf,
  explainPickerGroups,
  isConfirmationRequired,
  isTightening,
  isWidening,
  wideningCopyKind,
  masterOf,
  overviewRows,
  sharedLabelSources,
  sharingCopyKey,
  unavailabilityCopyKey,
  visibleRows,
  type AccessOverviewAnswer,
  type AccessOverviewFilter,
  type AccessOverviewRow,
  type DefaultVisibilityEntry,
  type ServedObject,
} from './accessOverviewModel.js';

/** Rows drawn before "Show N more": a large tenant's list is paged, never drawn whole. */
export const ACCESS_OVERVIEW_PAGE_SIZE = 50;

/** The router state a position page reads to draw its crumb back here. */
export interface AccessOverviewReturnState {
  accessOverview: { path: string; label: string };
}

type Read =
  | { state: 'loading' }
  | { state: 'ready'; value: AccessOverviewAnswer }
  | { state: 'unserved' }
  | { state: 'failed'; message: string };

/** The default visibility door's read, as the page holds it. */
type VisibilityRead =
  | { state: 'off' }
  | { state: 'loading' }
  | { state: 'ready'; entries: Map<string, DefaultVisibilityEntry> }
  | { state: 'walled' }
  | { state: 'failed'; message: string };

/** What a call to the door answered: its status and its parsed body. */
interface DoorAnswer {
  ok: boolean;
  status: number;
  json: unknown;
}

/**
 * One call to the default visibility door. The door is server-only (no client
 * SDK method), so it is called as this package calls its sibling server-only
 * doors: the console's authenticated fetch against {@link apiBase}.
 */
async function callDefaultVisibilityDoor(object?: string, body?: Record<string, unknown>): Promise<DoorAnswer> {
  const url = `${apiBase()}${DEFAULT_VISIBILITY_PATH}${object === undefined ? '' : `/${encodeURIComponent(object)}`}`;
  const res = await createAuthenticatedFetch()(url, {
    method: body === undefined ? 'GET' : 'PUT',
    credentials: 'include',
    headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await res.json().catch(() => null);
  const refused = (json as { success?: unknown } | null)?.success === false;
  return { ok: res.ok && !refused, status: res.status, json };
}

/** A position's page address, on its "What they can do" tab. */
export function positionWhatPath(position: string): string {
  return `${ACCESS_DIRECTORY_PATH}/${SETUP_POSITIONS_TYPE}/${encodeURIComponent(position)}/what`;
}

/** The page, once the words of the console's language are here. */
export function AccessOverviewPage(): React.ReactElement {
  return (
    <SetupAccessFrame>
      <AccessOverviewGate />
    </SetupAccessFrame>
  );
}

function AccessOverviewGate(): React.ReactElement {
  const { c } = useAccessOverviewCopy();
  const { systemPermissions } = usePermissions();
  if (!holdsAccessDirectoryCapability(systemPermissions)) {
    return (
      <div className="p-4 sm:p-6" data-testid="access-overview-page">
        <Alert data-testid="access-overview-not-allowed">
          <AlertDescription>{c('notAllowed', { capability: ACCESS_DIRECTORY_CAPABILITY })}</AlertDescription>
        </Alert>
      </div>
    );
  }
  return <AccessOverview />;
}

function AccessOverview(): React.ReactElement {
  const { c } = useAccessOverviewCopy();
  const { t } = useObjectTranslation();
  const adapter = useAdapter() as ObjectStackAdapter | null;
  const canWrite = useCanAuthorMetadata();
  const positionsData = useSetupPositions({ canWrite: false });
  const { items: objectItems } = useMetadataType('object');
  const navigate = useNavigate();
  const { pathname, search: locationSearch } = useLocation();
  const [read, setRead] = React.useState<Read>({ state: 'loading' });
  const [attempt, setAttempt] = React.useState(0);
  const [query, setQuery] = React.useState('');
  const [filter, setFilter] = React.useState<AccessOverviewFilter>('all');
  const [limit, setLimit] = React.useState(ACCESS_OVERVIEW_PAGE_SIZE);
  const [systemOpen, setSystemOpen] = React.useState(false);
  const [explainOpen, setExplainOpen] = React.useState(false);
  const { c: positionsC } = usePositionsCopy();
  // objectstack#41583 — the shell's sidebar-expand button, drawn at the title's
  // left edge while the sidebar is collapsed, so it never covers the title.
  const renderSidebarExpand = useShellSidebarExpandSlot();
  // objectstack#41804 — the upgrade notices about each object's default visibility, read once for every row.
  const { read: upgradeRead } = useUpgradeFindings(canWrite);
  const upgradeFindings = upgradeRead.state === 'ready' ? upgradeRead.answer : null;
  const [visibilityRead, setVisibility] = React.useState<VisibilityRead>({ state: 'loading' });
  const visibility: VisibilityRead = canWrite ? visibilityRead : { state: 'off' };
  const [editing, setEditing] = React.useState<string | null>(null);
  const [restoring, setRestoring] = React.useState<string | null>(null);
  const [focus, setFocus] = React.useState<string | null>(null);

  // The door asks the metadata door's own verdicts: a caller without metadata
  // management is never offered a change, so the read is not asked.
  React.useEffect(() => {
    if (!canWrite) return;
    let live = true;
    callDefaultVisibilityDoor().then(
      (answer) => {
        if (!live) return;
        if (answer.ok) setVisibility({ state: 'ready', entries: defaultVisibilityEntriesOf(answer.json) });
        // A metadata manager refused the read: the walled catalog (ADR-0131 D3).
        else if (answer.status === 403) setVisibility({ state: 'walled' });
        else setVisibility({ state: 'failed', message: actionErrorDetail(answer.json, `HTTP ${answer.status}`) });
      },
      (err: unknown) => live && setVisibility({ state: 'failed', message: failureText(err) }),
    );
    return () => {
      live = false;
    };
  }, [canWrite, attempt]);

  /** The door's answer for one object replaces that object's entry: no reload. */
  const applyEntry = React.useCallback((entry: DefaultVisibilityEntry) => {
    setVisibility((prev) => {
      if (prev.state !== 'ready') return prev;
      const entries = new Map(prev.entries);
      entries.set(entry.object, entry);
      return { state: 'ready', entries };
    });
  }, []);

  React.useEffect(() => {
    if (!adapter) return;
    let live = true;
    setRead((prev) => (prev.state === 'ready' || prev.state === 'loading' ? prev : { state: 'loading' }));
    adapter
      .getClient()
      .security.describeAccessOverview()
      .then(
        (value) => live && setRead({ state: 'ready', value }),
        (err: unknown) => {
          if (!live) return;
          if (httpStatusOf(err) === 501) setRead({ state: 'unserved' });
          else setRead({ state: 'failed', message: failureText(err) });
        },
      );
    return () => {
      live = false;
    };
  }, [adapter, attempt]);

  const positionLabels = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const p of positionsData.positions) map.set(p.name, positionLabelOf(p));
    return map;
  }, [positionsData.positions]);
  const positionLabel = React.useCallback((name: string) => positionLabels.get(name) ?? name, [positionLabels]);
  // objectstack#41802 — the positions whose served adjustment says the organization changed them.
  const adjustedPositions = React.useMemo(
    () => new Set(positionsData.positions.filter((p) => adjustmentOf(p)?.adjusted === true).map((p) => p.name)),
    [positionsData.positions],
  );

  const appLabel = React.useCallback(
    (packageId: string | undefined, row: AccessOverviewRow) => {
      // The platform's own objects say so, as the mockup does, whichever
      // platform package registers them.
      if (row.system) return c('app.platform');
      if (!packageId) return '';
      return positionsData.packages?.get(packageId)?.name ?? packageId;
    },
    [positionsData.packages, c],
  );

  const servedObjects = React.useMemo(
    () => (Array.isArray(objectItems) ? objectItems : []) as ServedObject[],
    [objectItems],
  );
  const rows = React.useMemo(
    () => (read.state === 'ready'
      ? overviewRows(read.value, servedObjects, canWrite && visibilityRead.state === 'ready' ? visibilityRead.entries : undefined)
      : []),
    [read, servedObjects, visibilityRead, canWrite],
  );
  const counts = React.useMemo(() => {
    const all = visibleRows(rows, '', 'all', appLabel);
    const admin = visibleRows(rows, '', 'adminOnly', appLabel);
    return { all: all.shown.length, adminOnly: admin.shown.length };
  }, [rows, appLabel]);
  const { shown, folded } = React.useMemo(
    () => visibleRows(rows, query, filter, appLabel),
    [rows, query, filter, appLabel],
  );
  React.useEffect(() => setLimit(ACCESS_OVERVIEW_PAGE_SIZE), [query, filter]);

  // 跟随「主表」 moves to the master's row: drawn (past the page limit if need
  // be), scrolled to, and marked until the next move.
  const focusAt = focus ? shown.findIndex((r) => r.object === focus) : -1;
  const drawn = Math.max(limit, focusAt + 1);
  React.useEffect(() => {
    if (!focus) return;
    const el = document.querySelector<HTMLElement>(`[data-testid="access-overview-row"][data-object="${CSS.escape(focus)}"]`);
    el?.scrollIntoView?.({ block: 'center' });
  }, [focus, focusAt]);
  // objectstack#44018 — an object's name wherever its app is not beside it: the
  // label, with the app's name when another object has the same label.
  const labelSources = React.useMemo(
    () => sharedLabelSources(rows, (row) => appLabel(row.packageId, row)),
    [rows, appLabel],
  );
  const nameOf = (row: AccessOverviewRow): string => {
    const source = labelSources.get(row.object);
    return source === undefined ? row.label : c('object.source', { object: row.label, source });
  };
  const labelOf = (object: string): string | undefined => {
    const row = rows.find((r) => r.object === object);
    return row && nameOf(row);
  };
  const goToMaster = (master: string) => {
    setQuery('');
    setFilter('all');
    setFocus(master);
  };

  const restore = async (row: AccessOverviewRow) => {
    setRestoring(row.object);
    try {
      // `null` restores the app's value; the door asks no confirmation for it.
      const answer = await callDefaultVisibilityDoor(row.object, { sharingModel: null });
      const entry = answer.ok ? defaultVisibilityEntryOf(answer.json) : undefined;
      if (entry) {
        applyEntry(entry);
        toast.success(c('owd.restored', { object: nameOf(row), owd: c(sharingCopyKey(entry.effective)) }));
      } else {
        toast.error(c('owd.saveFailed', { reason: actionErrorDetail(answer.json, `HTTP ${answer.status}`) }));
      }
    } catch (err) {
      toast.error(c('owd.saveFailed', { reason: failureText(err) }));
    } finally {
      setRestoring(null);
    }
  };
  const editingRow = editing ? rows.find((r) => r.object === editing) : undefined;

  const holderCountOf = React.useCallback(
    (position: string) =>
      read.state === 'ready' ? read.value.positions.find((p) => p.position === position)?.holderCount ?? null : null,
    [read],
  );

  const returnState: AccessOverviewReturnState = {
    accessOverview: { path: `${pathname}${locationSearch}`, label: c('crumb') },
  };
  const openPosition = (position: string) => navigate(positionWhatPath(position), { state: returnState });

  let body: React.ReactNode;
  if (!adapter || read.state === 'loading') {
    body = <Skeleton className="h-40 w-full" data-testid="access-overview-loading" aria-label={t('common.loading', { defaultValue: 'Loading…' })} />;
  } else if (read.state === 'unserved') {
    body = <p className="text-sm text-muted-foreground" data-testid="access-overview-unserved">{c('unserved')}</p>;
  } else if (read.state === 'failed') {
    body = (
      <div className="space-y-2" data-testid="access-overview-failed">
        <p className="text-sm text-destructive">{c('failed', { reason: read.message })}</p>
        <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          {positionsC('list.retry')}
        </Button>
      </div>
    );
  } else {
    const page = shown.slice(0, drawn);
    body = (
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[640px] text-sm" data-testid="access-overview-table">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="w-[26%] px-3 py-2 text-start font-medium">{c('col.object')}</th>
              <th className="px-3 py-2 text-start font-medium">{c('col.who')}</th>
              <th className="w-[26%] px-3 py-2 text-start font-medium">{c('col.default')}</th>
            </tr>
          </thead>
          <tbody>
            {page.map((row) => (
              <tr
                key={row.object}
                className={cn('border-t align-top', focus === row.object && 'bg-primary/5 ring-1 ring-inset ring-primary/40')}
                data-testid="access-overview-row"
                data-object={row.object}
                data-focused={focus === row.object ? 'true' : undefined}
              >
                <td className="px-3 py-2.5">
                  <div className="font-medium">{row.label}</div>
                  <div className="text-xs text-muted-foreground">{appLabel(row.packageId, row)}</div>
                </td>
                <td className="px-3 py-2.5">
                  <WhoCell
                    row={row}
                    c={c}
                    positionLabel={positionLabel}
                    adjusted={(name) => adjustedPositions.has(name)}
                    holderCountOf={holderCountOf}
                    onOpen={openPosition}
                  />
                </td>
                <td className="px-3 py-2.5" data-testid="access-overview-default">
                  <DefaultCell
                    row={row}
                    c={c}
                    canChange={visibility.state === 'ready'}
                    restoring={restoring === row.object}
                    masterLabel={(master) => labelOf(master)}
                    masterOf={(object) => masterOf(servedObjects, object)}
                    onEdit={() => setEditing(row.object)}
                    onRestore={() => void restore(row)}
                    onGoToMaster={goToMaster}
                  />
                  <UpgradeNoticeLink answer={upgradeFindings} type="object_extension" name={row.object} />
                </td>
              </tr>
            ))}
            {shown.length === 0 ? (
              <tr className="border-t">
                <td colSpan={3} className="px-3 py-3 text-sm text-muted-foreground" data-testid="access-overview-no-match">
                  {c('noMatch')}
                </td>
              </tr>
            ) : null}
            {shown.length > drawn ? (
              <tr className="border-t">
                <td colSpan={3} className="px-3 py-2">
                  <Button size="sm" variant="ghost" onClick={() => setLimit(drawn + ACCESS_OVERVIEW_PAGE_SIZE)} data-testid="access-overview-more">
                    {c('more', { n: Math.min(ACCESS_OVERVIEW_PAGE_SIZE, shown.length - drawn) })}
                  </Button>
                </td>
              </tr>
            ) : null}
            {folded.length > 0 ? (
              <tr className="border-t">
                <td colSpan={3} className="px-3 py-2.5">
                  <button
                    type="button"
                    className="text-sm text-primary hover:underline"
                    aria-expanded={systemOpen}
                    onClick={() => setSystemOpen((v) => !v)}
                    data-testid="access-overview-system-toggle"
                  >
                    <span className="rtl:inline-block rtl:-scale-x-100">{systemOpen ? '▾' : '▸'}</span> {c('system.more', { count: folded.length })}
                  </button>
                  {systemOpen ? (
                    <div className="mt-1 space-y-1" data-testid="access-overview-system-list">
                      <p className="text-xs text-muted-foreground">{c('system.hint')}</p>
                      <p className="text-xs text-muted-foreground">{joinNames(folded.map((r) => r.label), c('list.sep'))}</p>
                    </div>
                  ) : null}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    );
  }

  const positionOptions = positionsData.positions.filter((p) => p.name !== 'guest' && p.name !== 'platform_admin');
  // Two positions under one label are told apart by where each comes from.
  const labelCounts = new Map<string, number>();
  for (const p of positionOptions) labelCounts.set(positionLabelOf(p), (labelCounts.get(positionLabelOf(p)) ?? 0) + 1);
  const optionLabel = (p: (typeof positionOptions)[number]): string => {
    const label = positionLabelOf(p);
    const n = holderCountOf(p.name);
    const name = (labelCounts.get(label) ?? 0) > 1
      ? c('object.source', { object: label, source: sourceLabel(sourceOf(p, positionsData.packages, { position: true }), positionsC) })
      : label;
    return n === null ? name : c('positionOption', { position: name, count: n });
  };
  // objectstack#41687 — the picker groups as the table classifies: the apps,
  // then the platform objects the table shows, then the ones it folds, last.
  const explainObjects: ExplainObjectOption[] = (() => {
    const groups = explainPickerGroups(rows, (row) => appLabel(row.packageId, row), c('app.none'));
    const option = (app: string) => (row: AccessOverviewRow) => ({ name: row.object, label: nameOf(row), app });
    return [
      ...groups.apps.flatMap(({ app, rows: list }) => list.map(option(app))),
      ...groups.platform.map(option(c('app.platform'))),
      ...groups.otherSystem.map(option(c('app.otherSystem', { n: groups.otherSystem.length }))),
    ];
  })();
  const setLabel = (name: string) => setLabelOf(positionsData.setsByName, name);

  return (
    <div className="flex h-full flex-col overflow-auto" data-testid="access-overview-page">
      <div className="space-y-3 p-4 sm:p-6">
        {!canWrite ? (
          <Alert data-testid="access-overview-read-only">
            <Info className="h-4 w-4" />
            <AlertDescription>{c('readOnly')}</AlertDescription>
          </Alert>
        ) : null}
        {visibility.state === 'walled' ? (
          <Alert data-testid="access-overview-owd-walled">
            <Info className="h-4 w-4" />
            <AlertDescription>{c('owd.walled')}</AlertDescription>
          </Alert>
        ) : null}
        {visibility.state === 'failed' ? (
          <Alert data-testid="access-overview-owd-failed">
            <Info className="h-4 w-4" />
            <AlertDescription>{c('owd.readFailed', { reason: visibility.message })}</AlertDescription>
          </Alert>
        ) : null}
        {rows.some((row) => row.exceptionHolderCount === null) ? (
          <Alert data-testid="access-overview-exceptions-unknown">
            <Info className="h-4 w-4" />
            <AlertDescription>{c('exceptions.unknown')}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-wrap items-start gap-2">
          {renderSidebarExpand ? <div className="shrink-0">{renderSidebarExpand()}</div> : null}
          <div className="min-w-0 flex-1 basis-56">
            <h1 className="text-lg font-semibold">{c('title')}</h1>
            <p className="text-sm text-muted-foreground">{c('subtitle')}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setExplainOpen(true)} data-testid="access-overview-explain">
            {c('explain.title')}
          </Button>
          <HeaderAssistantGroup className="flex h-9 shrink-0 items-center" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={c('search')}
            className="h-8 w-full sm:w-64"
            data-testid="access-overview-search"
          />
          <div className="inline-flex rounded-full border p-0.5 text-xs" role="group">
            {(['all', 'adminOnly'] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={cn('rounded-full px-3 py-1', filter === f ? 'bg-foreground text-background' : 'text-foreground')}
                data-testid={`access-overview-filter-${f}`}
              >
                {c(f === 'all' ? 'filter.all' : 'filter.adminOnly', { n: f === 'all' ? counts.all : counts.adminOnly })}
              </button>
            ))}
          </div>
          <select
            className="h-8 rounded-md border bg-background px-2 text-sm sm:ms-auto"
            value=""
            onChange={(e) => e.target.value && openPosition(e.target.value)}
            data-testid="access-overview-by-position"
            aria-label={c('byPosition')}
          >
            <option value="">{c('byPosition')}</option>
            {positionOptions.map((p) => (
              <option key={p.name} value={p.name}>
                {optionLabel(p)}
              </option>
            ))}
          </select>
        </div>
        {body}
      </div>
      <ExplainAccessDialog
        open={explainOpen}
        onOpenChange={setExplainOpen}
        objects={explainObjects}
        positionLabel={positionLabel}
        setLabel={setLabel}
      />
      {editingRow?.visibility ? (
        <DefaultVisibilityDialog
          open
          onOpenChange={(open) => !open && setEditing(null)}
          objectLabel={nameOf(editingRow)}
          entry={editingRow.visibility}
          audiences={audiencesFor(
            servedObjects.find((o) => o.name === editingRow.object),
            editingRow.visibility.effective,
            editingRow.visibility.appDefault,
          )}
          details={detailsOf(servedObjects, editingRow.object).map((d) => labelOf(d.name) ?? d.label ?? '').filter(Boolean)}
          impactLabels={{ object: (name) => labelOf(name) ?? name, position: positionLabel, set: setLabel }}
          onSaved={(entry) => {
            applyEntry(entry);
            setEditing(null);
            toast.success(c('owd.saved', { object: nameOf(editingRow), owd: c(sharingCopyKey(entry.effective)) }));
          }}
        />
      ) : null}
    </div>
  );
}

function WhoCell({
  row,
  c,
  positionLabel,
  adjusted,
  holderCountOf,
  onOpen,
}: {
  row: AccessOverviewRow;
  c: ReturnType<typeof useAccessOverviewCopy>['c'];
  positionLabel: (name: string) => string;
  /** The organization adjusted this app position (its served `_adjustment`). */
  adjusted: (name: string) => boolean;
  holderCountOf: (name: string) => number | null;
  onOpen: (position: string) => void;
}): React.ReactElement {
  if (row.adminOnly) {
    return (
      <div className="flex flex-wrap items-center gap-1.5" data-testid="access-overview-admin-only">
        <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          {c('adminOnly.badge')}
        </Badge>
        <span className="text-xs text-muted-foreground">{c('adminOnly.hint')}</span>
      </div>
    );
  }
  if (row.positions.length === 0 && row.exceptionHolderCount === null) {
    return (
      <span className="text-xs text-muted-foreground" data-testid="access-overview-no-position-unknown">
        {c('noPosition.unknown')}
      </span>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {row.positions.map((position) => {
        const n = holderCountOf(position);
        return (
          <Link
            key={position}
            to={positionWhatPath(position)}
            onClick={(e) => {
              e.preventDefault();
              onOpen(position);
            }}
            className="rounded border border-blue-200 px-1.5 py-0.5 text-xs text-blue-700 hover:bg-blue-50 dark:border-blue-900 dark:text-blue-300 dark:hover:bg-blue-950"
            data-testid="access-overview-chip"
            data-position={position}
          >
            {positionLabel(position)}
            {adjusted(position) ? (
              <span className="ms-1 [unicode-bidi:isolate] text-violet-700 dark:text-violet-300" data-testid="access-overview-chip-adjusted">
                {c('adjusted')}
              </span>
            ) : null}
            {n !== null ? <span className="ms-1 [unicode-bidi:isolate] text-muted-foreground">{n}</span> : null}
          </Link>
        );
      })}
      {row.exceptionHolderCount ? (
        <span className="text-xs text-muted-foreground" data-testid="access-overview-exceptions">
          {c('exceptions.some', { n: row.exceptionHolderCount })}
        </span>
      ) : null}
    </div>
  );
}

type Copy = ReturnType<typeof useAccessOverviewCopy>['c'];

/**
 * The 默认谁能看到记录 cell: the value served, and — from the door's entry —
 * the 已调整 mark with the app's value and 恢复应用默认, the 修改 button, or
 * the reason the object takes no adjustment.
 */
function DefaultCell({
  row,
  c,
  canChange,
  restoring,
  masterLabel,
  masterOf: masterOfObject,
  onEdit,
  onRestore,
  onGoToMaster,
}: {
  row: AccessOverviewRow;
  c: Copy;
  canChange: boolean;
  restoring: boolean;
  masterLabel: (object: string) => string | undefined;
  masterOf: (object: string) => string | undefined;
  onEdit: () => void;
  onRestore: () => void;
  onGoToMaster: (master: string) => void;
}): React.ReactElement {
  const entry = row.visibility;
  let reason: React.ReactNode = null;
  if (entry && !entry.adjustable && entry.reason) {
    if (entry.reason === 'controlled_by_parent') {
      const master = masterOfObject(row.object);
      const label = master ? masterLabel(master) : undefined;
      reason = master && label ? (
        <button
          type="button"
          className="text-start text-xs text-primary underline decoration-dotted underline-offset-2 hover:decoration-solid"
          onClick={() => onGoToMaster(master)}
          data-testid="access-overview-owd-reason"
          data-reason={entry.reason}
        >
          {c(unavailabilityCopyKey(entry.reason), { master: label })}
        </button>
      ) : (
        <div className="text-xs text-muted-foreground" data-testid="access-overview-owd-reason" data-reason={entry.reason}>
          {c('owd.controlled_by_parent')}
        </div>
      );
    } else {
      reason = (
        <div className="text-xs text-muted-foreground" data-testid="access-overview-owd-reason" data-reason={entry.reason}>
          {c(unavailabilityCopyKey(entry.reason))}
        </div>
      );
    }
  } else if (!entry && row.system) {
    reason = <div className="text-xs text-muted-foreground">{c('owd.platform')}</div>;
  }
  // The door restores the app's value with no confirmation, so a restore that
  // widens says so on its face.
  const restoreWidens = entry ? isWidening(entry.effective, entry.appDefault) : false;
  // From "everyone can see" the restore widens editing, not seeing (objectstack#42406).
  const restoreWidensKey = entry && wideningCopyKind(entry.effective, entry.appDefault) === 'edit' ? 'owd.restoreWidensEdit' : 'owd.restoreWidens';
  return (
    <div className="space-y-0.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span data-testid="access-overview-owd-value">{c(sharingCopyKey(row.sharingModel))}</span>
        {entry?.adjusted ? (
          <Badge
            variant="outline"
            className="border-violet-300 bg-violet-50 text-violet-800 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300"
            data-testid="access-overview-owd-adjusted"
          >
            {c('adjusted')}
          </Badge>
        ) : null}
        {canChange && entry?.adjustable ? (
          <Button size="sm" variant="outline" className="ms-auto h-7 px-2 text-xs" onClick={onEdit} data-testid="access-overview-owd-edit">
            {c('owd.edit')}
          </Button>
        ) : null}
      </div>
      {entry?.adjusted ? (
        <div className="text-xs text-muted-foreground" data-testid="access-overview-owd-app-default">
          {c('owd.appDefault', { owd: c(sharingCopyKey(entry.appDefault)) })}
          {canChange ? (
            <>
              {' · '}
              <button
                type="button"
                className="text-start text-primary hover:underline disabled:opacity-50"
                disabled={restoring}
                onClick={onRestore}
                data-testid="access-overview-owd-restore"
                data-widens={String(restoreWidens)}
              >
                {c(restoreWidens ? restoreWidensKey : 'owd.restore')}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      {reason}
    </div>
  );
}

/**
 * The change dialog (mockup `owd`): who can see and who can edit, each the
 * owner, own company or everyone (ADR-0168 D3.1), the current answers and the
 * app's marked, and no more offered to edit than can see; the consequence sentences of
 * the change (ADR-0168 S3 (c), S5 (c)); for a widening an explicit confirm,
 * sent as `confirmWidening`. The impact panel (objectstack#41802) lists who
 * the proposed value really changes; it never blocks the save (who
 * is affected, by name and count); until it is served the fixed sentences
 * stand alone. No note field yet: the door takes no change note.
 *
 * (objectstack#43407) The dialog is at most 90vh tall: its header, the confirm
 * step and its buttons stay on screen; the rest is one scrolling region.
 */
export function DefaultVisibilityDialog({
  open,
  onOpenChange,
  objectLabel,
  entry,
  audiences,
  details,
  impactLabels,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  objectLabel: string;
  entry: DefaultVisibilityEntry;
  /** The answers this object can take, narrowest first (`audiencesFor`). */
  audiences: readonly VisibilityAudience[];
  /** The labels of the details that follow this object. */
  details: readonly string[];
  /** The words the impact panel says names in (objectstack#41802). */
  impactLabels?: Partial<ImpactLabels>;
  onSaved: (entry: DefaultVisibilityEntry) => void;
}): React.ReactElement {
  const { c, locale } = useAccessOverviewCopy();
  const [choice, setChoice] = React.useState<string>(entry.effective);
  const [confirmed, setConfirmed] = React.useState(false);
  const [serverAsked, setServerAsked] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  const body = React.useRef<HTMLDivElement>(null);

  const changed = choice !== entry.effective;
  const pair = visibilityPairOf(choice) ?? { see: 'owner', edit: 'owner' };
  const current = visibilityPairOf(entry.effective);
  const appPair = visibilityPairOf(entry.appDefault);
  const widensCurrent = changed && isWidening(entry.effective, choice);
  const mixed = widensCurrent && isTightening(entry.effective, choice);
  // The door confirms a value wider than the app's, whatever the current one is.
  const widerThanApp = changed && choice !== entry.appDefault && isWidening(entry.appDefault, choice);
  const needsConfirm = changed && (widensCurrent || widerThanApp || serverAsked);
  // What the checkbox confirms: the widening of the current value, else the one against the app's value (objectstack#42406).
  const confirmKey = wideningCopyKind(widensCurrent ? entry.effective : entry.appDefault, choice) === 'edit' ? 'owd.confirmEdit' : 'owd.confirm';
  const sentences = changeSentenceKeys(entry.effective, choice);
  const canSave = changed && !saving && (!needsConfirm || confirmed);

  const choose = (value: string) => {
    setChoice(value);
    setConfirmed(false);
    setServerAsked(false);
    setFailure(null);
  };

  const save = async () => {
    setSaving(true);
    setFailure(null);
    try {
      // A confirmed widening says why on the history row: the door refuses a
      // value wider than the app's without a change note. The note is worded
      // from the app's value, never from the current one: a value wider than
      // the app's can still be narrower than the one it replaces. When only
      // the door judged it wider, the page's read of the app's value is stale
      // and is not quoted.
      const against = widerThanApp
        ? `wider than the app's '${entry.appDefault}'`
        : serverAsked
          ? `wider than the app's`
          : `the app's is '${entry.appDefault}'`;
      const answer = await callDefaultVisibilityDoor(entry.object, {
        sharingModel: choice,
        ...(needsConfirm && confirmed
          ? {
              confirmWidening: true,
              changeNote: `Default visibility of '${entry.object}' set to '${choice}' (${against}), confirmed in Setup (Access overview).`,
            }
          : {}),
      });
      const saved = answer.ok ? defaultVisibilityEntryOf(answer.json) : undefined;
      if (saved) {
        onSaved(saved);
      } else if (isConfirmationRequired(answer.status, answer.json)) {
        // The door asks to confirm: the confirm step, never its sentence.
        setServerAsked(true);
        setConfirmed(false);
      } else {
        setFailure(actionErrorDetail(answer.json, `HTTP ${answer.status}`));
      }
    } catch (err) {
      setFailure(failureText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[90vh] flex-col sm:max-w-[520px]"
        data-testid="owd-dialog"
        // The scrolling region takes focus; the dialog still opens on its first choice.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          body.current?.querySelector('input')?.focus();
        }}
      >
        <DialogHeader className="px-6 sm:ps-0">
          <DialogTitle>{c('owd.dialog.title', { object: objectLabel })}</DialogTitle>
          <DialogDescription>{c('owd.dialog.intro')}</DialogDescription>
        </DialogHeader>
        {/* The ONE scrolling region, focusable so the keyboard can scroll it;
            the classes are the ones of `ConfirmWriteDialog`. */}
        <div
          ref={body}
          className="-mx-6 -my-1 grid min-h-0 flex-1 gap-4 overflow-y-auto px-6 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&>*]:min-w-0"
          role="region"
          aria-label={c('owd.dialog.title', { object: objectLabel })}
          tabIndex={0}
          data-testid="owd-body"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {(['see', 'edit'] as const).map((side) => (
              <div key={side} className="space-y-2" role="radiogroup" aria-labelledby={`owd-${side}-title`} aria-describedby={side === 'edit' ? 'owd-limit' : undefined} data-testid={`owd-${side}`}>
                <div id={`owd-${side}-title`} className="text-sm font-medium">{c(side === 'see' ? 'owd.who.see' : 'owd.who.change')}</div>
                {audiences.map((value) => {
                  // Narrowing who sees takes editing along, so the control never holds a pair the save would refuse.
                  const beyond = side === 'edit' && !mayEditBeside(value, pair.see);
                  const chosen = pair[side] === value;
                  return (
                    <label
                      key={value}
                      className={cn(
                        'flex items-start gap-2.5 rounded-md border px-3 py-2 text-sm',
                        beyond ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
                        chosen ? 'border-primary bg-primary/5' : beyond ? '' : 'hover:bg-muted/50',
                      )}
                      data-testid={`owd-${side}-choice`}
                      data-value={value}
                    >
                      <input
                        type="radio"
                        name={`owd-${side}`}
                        className="mt-1"
                        value={value}
                        checked={chosen}
                        disabled={beyond}
                        onChange={() => choose(visibilityValueOf({ ...pair, [side]: value }))}
                      />
                      <span className="min-w-0">
                        <span className="font-medium">{c(`owd.who.${value}`)}</span>
                        {current?.[side] === value ? <span className="ms-2 [unicode-bidi:isolate] text-xs text-muted-foreground">{c('owd.current')}</span> : null}
                        {appPair?.[side] === value ? <span className="ms-2 [unicode-bidi:isolate] text-xs text-muted-foreground">{c('owd.appDefaultTag')}</span> : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="space-y-1 text-xs text-muted-foreground" data-testid="owd-notes">
            {audiences.includes('company') ? <p>{c('owd.who.companyNote')}</p> : null}
            <p id="owd-limit">{c('owd.who.limit')}</p>
          </div>
          {changed ? (
            <div
              className={cn(
                'space-y-1.5 rounded-md border px-3 py-2 text-sm',
                widensCurrent
                  ? 'border-destructive/30 bg-danger-subtle text-danger-subtle-foreground'
                  : 'border-info/30 bg-info-subtle text-info-subtle-foreground',
              )}
              data-testid="owd-consequence"
              data-widening={String(widensCurrent)}
            >
              <p>
                {widensCurrent ? <b>{c(mixed ? 'owd.mixed' : 'owd.widening')}</b> : null}
                {widensCurrent ? sentenceGap(locale) : null}
                {sentences
                  .filter((key) => key !== 'owd.change.external')
                  .map((key) => c(key, { object: objectLabel, owd: c(sharingCopyKey(choice)) }))
                  .join(sentenceGap(locale))}
              </p>
              {details.length > 0 ? (
                <p>{c(mixed ? 'owd.change.detailsChange' : widensCurrent ? 'owd.change.detailsWiden' : 'owd.change.detailsTighten', { details: joinNames(details, c('list.sep')), object: objectLabel })}</p>
              ) : null}
              {sentences.includes('owd.change.external') ? <p>{c('owd.change.external')}</p> : null}
            </div>
          ) : null}
          {changed && isCustomSharingModel(choice) ? (
            <div data-testid="owd-impact">
              <AccessImpactPanel
                change={{ sharingModel: { object: entry.object, sharingModel: choice } }}
                labels={{ object: (name) => (name === entry.object ? objectLabel : name), ...impactLabels }}
              />
            </div>
          ) : null}
          {failure ? (
            <p ref={showRefusal} className="text-sm text-destructive" role="alert" data-testid="owd-failed">
              {c('owd.saveFailed', { reason: failure })}
            </p>
          ) : null}
        </div>
        {/* Outside the scrolling region: Save waits for this checkbox, so it is on screen whenever Save is. */}
        {needsConfirm ? (
          <div className="space-y-1">
            {!widensCurrent ? (
              <p className="text-sm text-muted-foreground" data-testid="owd-confirm-needed">
                {widerThanApp
                  ? c('owd.widerThanApp', { owd: c(sharingCopyKey(entry.appDefault)) })
                  : c('owd.confirmNeeded')}
              </p>
            ) : null}
            <label className="flex cursor-pointer items-start gap-2 text-sm" data-testid="owd-confirm">
              <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>{c(confirmKey)}</span>
            </label>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="owd-cancel">
            {c('owd.cancel')}
          </Button>
          <Button onClick={() => void save()} disabled={!canSave} data-testid="owd-save">
            {saving ? c('owd.saving') : c('owd.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
