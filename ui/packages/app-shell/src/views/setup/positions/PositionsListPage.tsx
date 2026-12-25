// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: the searchable list (objectstack#41277, mockup screen
 * `plist`).
 *
 *  - one search box over positions, apps and permission sets — no package
 *    switcher (epic ruling of 2026-12-14);
 *  - columns position / source / people / permission sets used; the built-in
 *    everyone and guest first;
 *  - the people column is the server's count (`_holderCount`), "—" when it
 *    served none, titled with why (the guest row: guests are signed-out
 *    visitors, so the server never counts them — objectstack#41587); the sets column is the sets the server says the position
 *    grants;
 *  - the everyone row says how many app suggestions wait for a decision;
 *  - a row opens the position's page in Setup, never Studio;
 *  - an app's position the organization adjusted in place is marked 「已调整」
 *    (the served `_adjustment`, objectstack#41800);
 *  - "New position" is offered only to a caller who may author.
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
import { AlertCircle, Plus, Search, Users } from 'lucide-react';
import { PageHeader } from '../../../layout/PageHeader.js';
import { usePositionsCopy } from './positionsCopy.js';
import {
  adjustmentOf,
  everyoneSuggestions,
  holderCountOf,
  isEveryone,
  isGuest,
  listedSetsOf,
  matchesSearch,
  NEW_POSITION_SEGMENT,
  orderPositions,
  peopleCountReasonOf,
} from './positionsModel.js';
import {
  AdjustedBadge,
  PeopleCount,
  SourceBadge,
  positionLabelOf,
  setLabelOf,
  usePositionSourceOf,
  usePositionsContext,
} from './positionsUi.js';
import { PositionFormDialog } from './PositionFormDialog.js';


export function PositionsListPage({ creatingAtStart = false }: { creatingAtStart?: boolean }): React.ReactElement {
  const { data, canWrite } = usePositionsContext();
  const { c } = usePositionsCopy();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const sourceOfItem = usePositionSourceOf();
  const [query, setQuery] = React.useState('');
  const [creating, setCreating] = React.useState(creatingAtStart && canWrite);

  const ordered = React.useMemo(
    () => orderPositions(data.positions, sourceOfItem.position),
    [data.positions, sourceOfItem],
  );
  const rows = ordered.filter((p) =>
    matchesSearch(p, query, { source: sourceOfItem.position(p), setLabel: (s) => setLabelOf(data.setsByName, s) }),
  );
  const pendingCount =
    data.suggestions.state === 'read' ? everyoneSuggestions(data.suggestions.rows).pending.length : 0;

  // Absolute: a relative link resolves against the enclosing splat route's whole match.
  // The create address (`position/NEW_POSITION_SEGMENT`) is the list with the new-position form open.
  const listPath = creatingAtStart
    ? pathname.replace(/\/+$/, '').replace(new RegExp(`/${NEW_POSITION_SEGMENT}$`), '')
    : pathname.replace(/\/+$/, '');
  const open = (name: string) => navigate(`${listPath}/${encodeURIComponent(name)}`);

  return (
    <div className="flex h-full flex-col overflow-auto" data-testid="setup-positions-list">
      <PageHeader
        title={c('list.title')}
        subtitle={c('list.subtitle')}
        icon={<Users className="h-4 w-4" />}
        actions={
          canWrite ? (
            <Button size="sm" onClick={() => setCreating(true)} data-testid="setup-positions-new">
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
            data-testid="setup-positions-search"
          />
        </div>
        {data.loading ? (
          <div className="space-y-2" data-testid="setup-positions-loading" role="status" aria-label={c('list.loading')}>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : data.error ? (
          <Alert variant="destructive" data-testid="setup-positions-load-failed">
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
        ) : data.positions.length === 0 ? (
          <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground" data-testid="setup-positions-empty">
            {c('list.empty')}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[12rem]">{c('list.colPosition')}</TableHead>
                  <TableHead className="hidden whitespace-nowrap md:table-cell">{c('list.colSource')}</TableHead>
                  <TableHead className="hidden whitespace-nowrap md:table-cell">{c('list.colPeople')}</TableHead>
                  <TableHead className="hidden min-w-[14rem] md:table-cell">{c('list.colSets')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-sm text-muted-foreground" data-testid="setup-positions-no-match">
                      {c('list.noMatch')}
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((p) => {
                    const sets = listedSetsOf(p);
                    const note = isEveryone(p.name)
                      ? c('note.everyone')
                      : isGuest(p.name)
                        ? c('note.guest')
                        : typeof p.description === 'string'
                          ? p.description
                          : '';
                    return (
                      <TableRow
                        key={`${String(p._packageId ?? '')}:${p.name}`}
                        className="cursor-pointer align-top"
                        data-testid="setup-position-row"
                        data-position={p.name}
                        tabIndex={0}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                          open(p.name);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') open(p.name);
                        }}
                      >
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium">{positionLabelOf(p)}</span>
                            {adjustmentOf(p)?.adjusted && <AdjustedBadge testId="setup-position-adjusted" />}
                          </div>
                          {note && <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground"><span dir="auto">{note}</span></div>}
                          {/* A narrow screen reads the row as one column: source, count and sets below the name. */}
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground md:hidden">
                            <SourceBadge source={sourceOfItem.position(p)} className="whitespace-normal" testId="position-source-compact" />
                            {holderCountOf(p) !== null && <span>{c('page.people', { count: holderCountOf(p) ?? 0 })}</span>}
                            {sets.map((s) => (
                              <Badge key={s} variant="outline" className="font-normal">
                                {setLabelOf(data.setsByName, s)}
                              </Badge>
                            ))}
                            {isEveryone(p.name) && pendingCount > 0 && (
                              <span className="text-amber-800 dark:text-amber-300">{c('list.pending', { count: pendingCount })}</span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <SourceBadge source={sourceOfItem.position(p)} />
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <PeopleCount count={holderCountOf(p)} reason={peopleCountReasonOf(p.name)} />
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <div className="flex flex-wrap gap-1" data-testid="setup-position-sets">
                            {sets.length === 0 ? (
                              <span className="text-xs text-muted-foreground">{c('list.none')}</span>
                            ) : (
                              sets.map((s) => (
                                <Badge key={s} variant="outline" className="font-normal" data-set={s}>
                                  {setLabelOf(data.setsByName, s)}
                                </Badge>
                              ))
                            )}
                            {isEveryone(p.name) && pendingCount > 0 && (
                              <Badge
                                variant="outline"
                                className="border-transparent bg-amber-50 font-normal text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                                data-testid="setup-position-pending"
                              >
                                {c('list.pending', { count: pendingCount })}
                              </Badge>
                            )}
                          </div>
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
        <PositionFormDialog
          mode="create"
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
