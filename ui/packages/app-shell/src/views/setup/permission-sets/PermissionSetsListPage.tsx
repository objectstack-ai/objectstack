// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets: the searchable list (objectstack#41280, mockup
 * screen `slist`).
 *
 *  - one search box over sets, apps and the positions that use them;
 *  - columns permission set / source / used by positions / people. The people
 *    column is the server's count of distinct people (`_holderCount`), "—"
 *    when it served none, and the personal exceptions below it when there are
 *    any. A set visitors get counts no people: visitors are not members.
 *    The people are the active organization's, and the sets are the whole
 *    environment's, so a line above the table says so unless there is one
 *    organization (`organizationScope.ts`, objectstack#43764);
 *  - a set the platform rule calls high privilege carries the 高权限 tag;
 *  - a row opens the set's page in Setup, never Studio;
 *  - "New permission set" is offered only to a caller who may author.
 */

import * as React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@object-ui/components';
import { AlertCircle, KeyRound, Plus, Search } from 'lucide-react';
import { PageHeader } from '../../../layout/PageHeader.js';
import { SourceBadge } from '../positions/positionsUi.js';
import { usePermissionSetsCopy, type PermissionSetsC } from './permissionSetsCopy.js';
import {
  anchorsOf,
  directHolderCountOf,
  isHighPrivilege,
  matchesSetSearch,
  orderSets,
  permissionSetLabelOf,
  setHolderCountOf,
  usedByPositionsOf,
  type ServedPermissionSetUsage,
} from './permissionSetsModel.js';
import { useOneOrganization } from './organizationScope.js';
import { HighPrivilegeTag, positionLabel, usePermissionSetsContext, useSourceOf } from './permissionSetsUi.js';
import { NewSetDialog } from './SetFormDialogs.js';
import { ORGANIZATION_CUSTOMIZATION_PACKAGE_ID, adjustmentOf as positionAdjustmentOf } from '../positions/positionsModel.js';
import { adjustedCountOf, adjustmentOf, inForceDefinitionOf, supplementalPositionOf } from './permissionSetAdjustment.js';

/** The create address below the list (`permission/new`): the list with the new-set form open. */
export const NEW_SET_SEGMENT = 'new';

/**
 * Whether every person a set reaches holds it by a platform grant: the server
 * counts those in `_holderCount` and never in `_directHolderCount`
 * (`isSystemPermissionSetGrant`), so a set no position uses, with no personal
 * exception and still a holder, is held by the platform's grant alone (the
 * administrator of a fresh environment holding 管理员 — 完全访问).
 */
export function isSystemGrantOnly(set: ServedPermissionSetUsage): boolean {
  const count = setHolderCountOf(set);
  const used = usedByPositionsOf(set);
  return count !== null && count > 0 && used !== null && used.length === 0 && directHolderCountOf(set) === 0;
}

/** The people a set reaches as a row says it: the count, or "—" (never 0 for a count nobody measured). */
export function SetPeople({ set, c }: { set: ServedPermissionSetUsage; c: PermissionSetsC }): React.ReactElement {
  const count = setHolderCountOf(set);
  const direct = directHolderCountOf(set);
  const guestOnly = anchorsOf(set).includes('guest') && (usedByPositionsOf(set) ?? []).length === 1;
  return (
    <span data-testid="permission-set-people">
      {count === null || guestOnly ? (
        <span className="text-muted-foreground" title={count === null ? c('people.unknown') : undefined}>
          —
        </span>
      ) : isSystemGrantOnly(set) ? (
        <span className="tabular-nums" title={c('people.systemGrantTitle')} data-testid="permission-set-system-grant">
          {c('people.systemGrant', { n: count })}
        </span>
      ) : (
        <span className="tabular-nums">{count}</span>
      )}
      {direct !== null && direct > 0 && (
        <span className="ms-1.5 text-xs text-muted-foreground [unicode-bidi:isolate]" data-testid="permission-set-direct">
          {c('list.direct', { n: direct })}
        </span>
      )}
    </span>
  );
}

export function PermissionSetsListPage({ creatingAtStart = false }: { creatingAtStart?: boolean }): React.ReactElement {
  const { data, canWrite } = usePermissionSetsContext();
  const { c } = usePermissionSetsCopy();
  const oneOrganization = useOneOrganization();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const sourceOf = useSourceOf();
  const [query, setQuery] = React.useState('');
  const [creating, setCreating] = React.useState(creatingAtStart && canWrite);

  const ordered = React.useMemo(() => orderSets(data.sets, sourceOf.set), [data.sets, sourceOf]);
  const rows = ordered.filter((s) =>
    matchesSetSearch(s, query, {
      source: sourceOf.set(s),
      positionLabel: (p) => positionLabel(data.positionsByName, p),
    }),
  );

  // Absolute: a relative link resolves against the enclosing splat route's whole match.
  const listPath = creatingAtStart
    ? pathname.replace(/\/+$/, '').replace(new RegExp(`/${NEW_SET_SEGMENT}$`), '')
    : pathname.replace(/\/+$/, '');
  const open = (name: string) => navigate(`${listPath}/${encodeURIComponent(name)}`);

  return (
    <div className="flex h-full flex-col overflow-auto" data-testid="setup-permission-sets-list">
      <PageHeader
        title={c('list.title')}
        subtitle={c('list.subtitle')}
        icon={<KeyRound className="h-4 w-4" />}
        actions={
          canWrite ? (
            <Button size="sm" onClick={() => setCreating(true)} data-testid="setup-permission-sets-new">
              <Plus className="me-1.5 h-4 w-4" />
              {c('list.new')}
            </Button>
          ) : undefined
        }
      />
      <div className="space-y-4 p-4 sm:p-6">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={c('list.search')}
            aria-label={c('list.search')}
            className="ps-8"
            data-testid="setup-permission-sets-search"
          />
        </div>
        {!oneOrganization && !data.loading && !data.error && data.sets.length > 0 && (
          <p className="text-sm text-muted-foreground" data-testid="setup-permission-sets-scope">
            {c('list.here')}
          </p>
        )}
        {data.loading ? (
          <div className="space-y-2" role="status" aria-label={c('list.loading')} data-testid="setup-permission-sets-loading">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : data.error ? (
          <Alert variant="destructive" data-testid="setup-permission-sets-load-failed">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription className="flex flex-wrap items-center gap-2">
              <span>
                {c('list.loadFailed')} {data.error}
              </span>
              <Button size="sm" variant="outline" onClick={() => void data.refresh()}>
                {c('list.retry')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : data.sets.length === 0 ? (
          <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground" data-testid="setup-permission-sets-empty">
            {c('list.empty')}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[12rem]">{c('list.colSet')}</TableHead>
                  <TableHead className="hidden whitespace-nowrap md:table-cell">{c('list.colSource')}</TableHead>
                  <TableHead className="hidden min-w-[12rem] md:table-cell">{c('list.colPositions')}</TableHead>
                  <TableHead className="hidden whitespace-nowrap md:table-cell">{c('list.colPeople')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-sm text-muted-foreground" data-testid="setup-permission-sets-no-match">
                      {c('list.noMatch')}
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((s) => {
                    const used = usedByPositionsOf(s) ?? [];
                    // objectstack#41801 — an app's set is judged, and counted, as it is in force.
                    const adjustment = adjustmentOf(s);
                    const adjusted = adjustedCountOf(adjustment);
                    const high = isHighPrivilege(inForceDefinitionOf(s, adjustment), data.declaredCapabilities);
                    const onlyFor = supplementalPositionOf(
                      s,
                      (p) => {
                        const position = data.positionsByName.get(p);
                        return position ? (positionAdjustmentOf(position)?.addedSets ?? []).map((a) => a.name) : null;
                      },
                      ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
                    );
                    const description = typeof s.description === 'string' ? s.description : '';
                    const positions =
                      used.length === 0 ? (
                        <span className="text-xs text-muted-foreground">{c('list.unused')}</span>
                      ) : (
                        used.map((p) => (
                          <Badge key={p} variant="outline" className="font-normal" data-position={p}>
                            {positionLabel(data.positionsByName, p)}
                          </Badge>
                        ))
                      );
                    return (
                      <TableRow
                        key={`${String(s._packageId ?? '')}:${s.name}`}
                        className="cursor-pointer align-top"
                        data-testid="setup-permission-set-row"
                        data-set={s.name}
                        tabIndex={0}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                          open(s.name);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') open(s.name);
                        }}
                      >
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium">{permissionSetLabelOf(s)}</span>
                            {high && <HighPrivilegeTag />}
                            {adjusted > 0 && (
                              <Badge
                                variant="outline"
                                className="border-transparent bg-violet-100 text-2xs font-normal text-violet-800 dark:bg-violet-950 dark:text-violet-200"
                                data-testid="permission-set-list-adjusted"
                              >
                                {c('list.adjusted', { n: adjusted })}
                              </Badge>
                            )}
                            {onlyFor && (
                              <Badge
                                variant="outline"
                                className="font-normal"
                                title={c('list.positionOnlyTitle', { position: positionLabel(data.positionsByName, onlyFor) })}
                                data-testid="permission-set-list-position-only"
                                data-position={onlyFor}
                              >
                                {c('list.positionOnly')}
                              </Badge>
                            )}
                          </div>
                          {description && <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground"><span dir="auto">{description}</span></div>}
                          {/* A narrow screen reads the row as one column. */}
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground md:hidden">
                            <SourceBadge source={sourceOf.set(s)} className="whitespace-normal" testId="permission-set-source-compact" />
                            <SetPeople set={s} c={c} />
                            {positions}
                          </div>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <SourceBadge source={sourceOf.set(s)} testId="permission-set-source" />
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <div className="flex flex-wrap gap-1" data-testid="setup-permission-set-positions">
                            {positions}
                          </div>
                        </TableCell>
                        <TableCell className="hidden whitespace-nowrap md:table-cell">
                          <SetPeople set={s} c={c} />
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      {creating && (
        <NewSetDialog
          onClose={() => {
            setCreating(false);
            if (creatingAtStart) navigate(listPath, { replace: true });
          }}
          onCreated={(name) => {
            setCreating(false);
            open(name);
          }}
        />
      )}
    </div>
  );
}
