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
 * Read-only in phase 1: it offers no write, so the read-only admin sees the
 * same page, with one line saying they may view but not change.
 * "Check if someone can access" opens {@link ExplainAccessDialog}, which asks
 * the server's `explain` contract and answers in plain words (objectstack#41583).
 *
 * Gated as the positions pages are ({@link holdsAccessDirectoryCapability}):
 * the overview must not widen who reads the catalog they read.
 */

import * as React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Alert, AlertDescription, Badge, Button, Input, Skeleton, cn } from '@object-ui/components';
import { useAdapter } from '@object-ui/react';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { usePermissions } from '@object-ui/permissions';
import { Info } from 'lucide-react';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { useCanAuthorMetadata } from '../../../hooks/useCanAuthorMetadata.js';
import { useShellSidebarExpandSlot } from '../../../layout/shellPageActionsSlot.js';
import {
  ACCESS_DIRECTORY_CAPABILITY,
  ACCESS_DIRECTORY_PATH,
  SETUP_POSITIONS_TYPE,
  holdsAccessDirectoryCapability,
} from '../accessDirectory.js';
import { useSetupPositions } from '../positions/useSetupPositions.js';
import { positionLabelOf, setLabelOf, sourceLabel } from '../positions/positionsUi.js';
import { sourceOf } from '../positions/positionsModel.js';
import { usePositionsCopy } from '../positions/positionsCopy.js';
import { failureText, httpStatusOf } from '../positions/positionWhat.js';
import { useAccessOverviewCopy } from './accessOverviewCopy.js';
import { ExplainAccessDialog, type ExplainObjectOption } from './ExplainAccessDialog.js';
import {
  explainPickerGroups,
  overviewRows,
  sharingCopyKey,
  visibleRows,
  type AccessOverviewAnswer,
  type AccessOverviewFilter,
  type AccessOverviewRow,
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

/** A position's page address, on its "What they can do" tab. */
export function positionWhatPath(position: string): string {
  return `${ACCESS_DIRECTORY_PATH}/${SETUP_POSITIONS_TYPE}/${encodeURIComponent(position)}/what`;
}

export function AccessOverviewPage(): React.ReactElement {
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

  const rows = React.useMemo(
    () => (read.state === 'ready'
      ? overviewRows(read.value, (Array.isArray(objectItems) ? objectItems : []) as ServedObject[])
      : []),
    [read, objectItems],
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
    body = <Skeleton className="h-40 w-full" data-testid="access-overview-loading" aria-label={c('loading')} />;
  } else if (read.state === 'unserved') {
    body = <p className="text-sm text-muted-foreground" data-testid="access-overview-unserved">{c('unserved')}</p>;
  } else if (read.state === 'failed') {
    body = (
      <div className="space-y-2" data-testid="access-overview-failed">
        <p className="text-sm text-destructive">{c('failed', { reason: read.message })}</p>
        <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          {c('retry')}
        </Button>
      </div>
    );
  } else {
    const page = shown.slice(0, limit);
    body = (
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[640px] text-sm" data-testid="access-overview-table">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="w-[26%] px-3 py-2 font-medium">{c('col.object')}</th>
              <th className="px-3 py-2 font-medium">{c('col.who')}</th>
              <th className="w-[26%] px-3 py-2 font-medium">{c('col.default')}</th>
            </tr>
          </thead>
          <tbody>
            {page.map((row) => (
              <tr key={row.object} className="border-t align-top" data-testid="access-overview-row" data-object={row.object}>
                <td className="px-3 py-2.5">
                  <div className="font-medium">{row.label}</div>
                  <div className="text-xs text-muted-foreground">{appLabel(row.packageId, row)}</div>
                </td>
                <td className="px-3 py-2.5">
                  <WhoCell row={row} c={c} positionLabel={positionLabel} holderCountOf={holderCountOf} onOpen={openPosition} />
                </td>
                <td className="px-3 py-2.5" data-testid="access-overview-default">
                  <div>{c(sharingCopyKey(row.sharingModel))}</div>
                  {row.system ? <div className="text-xs text-muted-foreground">{c('owd.platform')}</div> : null}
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
            {shown.length > limit ? (
              <tr className="border-t">
                <td colSpan={3} className="px-3 py-2">
                  <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + ACCESS_OVERVIEW_PAGE_SIZE)} data-testid="access-overview-more">
                    {c('more', { n: Math.min(ACCESS_OVERVIEW_PAGE_SIZE, shown.length - limit) })}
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
                    {systemOpen ? '▾' : '▸'} {c('system.more', { n: folded.length })}
                  </button>
                  {systemOpen ? (
                    <div className="mt-1 space-y-1" data-testid="access-overview-system-list">
                      <p className="text-xs text-muted-foreground">{c('system.hint')}</p>
                      <p className="text-xs text-muted-foreground">{folded.map((r) => r.label).join('、')}</p>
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
    if ((labelCounts.get(label) ?? 0) > 1) {
      const source = sourceLabel(sourceOf(p, positionsData.packages, { position: true }), positionsC);
      return n === null ? c('byPosition.source', { position: label, source }) : c('byPosition.optionSource', { position: label, source, n });
    }
    return n === null ? label : c('byPosition.option', { position: label, n });
  };
  // objectstack#41687 — the picker groups as the table classifies: the apps,
  // then the platform objects the table shows, then the ones it folds, last.
  const explainObjects: ExplainObjectOption[] = (() => {
    const groups = explainPickerGroups(rows, (row) => appLabel(row.packageId, row), c('app.none'));
    const option = (app: string) => (row: AccessOverviewRow) => ({ name: row.object, label: row.label, app });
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
        {rows.some((row) => row.exceptionHolderCount === null) ? (
          <Alert data-testid="access-overview-exceptions-unknown">
            <Info className="h-4 w-4" />
            <AlertDescription>{c('exceptions.unknown')}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-wrap items-start gap-2">
          {renderSidebarExpand ? <div className="shrink-0">{renderSidebarExpand()}</div> : null}
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-semibold">{c('title')}</h1>
            <p className="text-sm text-muted-foreground">{c('subtitle')}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setExplainOpen(true)} data-testid="access-overview-explain">
            {c('explain')}
          </Button>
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
            className="h-8 rounded-md border bg-background px-2 text-sm sm:ml-auto"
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
    </div>
  );
}

function WhoCell({
  row,
  c,
  positionLabel,
  holderCountOf,
  onOpen,
}: {
  row: AccessOverviewRow;
  c: ReturnType<typeof useAccessOverviewCopy>['c'];
  positionLabel: (name: string) => string;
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
            {n !== null ? <span className="ml-1 text-muted-foreground">{n}</span> : null}
          </Link>
        );
      })}
      {row.exceptionHolderCount ? (
        <span className="text-xs text-muted-foreground" data-testid="access-overview-exceptions">
          {c('exceptions', { n: row.exceptionHolderCount })}
        </span>
      ) : null}
    </div>
  );
}
