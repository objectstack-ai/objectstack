// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions → a position's Members tab (objectstack#41278, epic
 * objectstack#41276 phase 1; mockup `pos:NAME:members`). It replaces the
 * separate Position holders page: who holds the position, with each row's
 * department anchor, validity, note and who added it, filtered by status
 * (current, ending within 30 days, delegates, ended) and searched by name or
 * department.
 *
 * Holding a position is an assignment, a `sys_user_position` row of the
 * caller's organization, so the tab is an ordinary data page over that object
 * — the reads and writes Setup's holder list made (`PositionHoldersSection`),
 * and the same gates:
 *
 *  - Add and Remove are offered only where the caller's grant on the row
 *    object admits them (`resolveAffordance`: `relatedNew`,
 *    `relatedRowDelete`), and neither where the caller's delegated-scope
 *    report puts the position outside what they may assign
 *    (`outsideDelegatedPositionScope`). A delegated administrator anchors
 *    rows only at the departments their report lets them place people in.
 *    The server decides every write regardless, and its refusal is shown in
 *    its own words, never swallowed.
 *  - A caller offered neither sees the same tab with every write control
 *    absent and one line saying they can view the members but not add or
 *    remove them. The line is the tab's own and speaks of members only: who
 *    may manage members is these grants, never the metadata-authoring
 *    capability the position page's read-only line is about, so an
 *    administrator who may not author but may manage members gets Add and
 *    Remove and no line, and one who may author but not manage members gets
 *    this line and no claim that they cannot edit the position.
 *
 * Phase 1 boundary: a member row is never edited in place. Remove deletes the
 * row, as Setup did before; a delegation row (`delegated_from`) is labelled a
 * delegate and offers only End early, which ends it the same way. Adding a
 * person whose row has ended removes that ended row first and writes a fresh
 * one (`planAdditions`), so the unique index on `(user_id, position,
 * organization_id)` never reaches the admin as a duplicate-key error. Ended
 * rows are the rows whose `valid_until` has passed; a removed row is gone
 * (its history is the audit log's).
 *
 * After every write (add, remove, end early) the tab re-reads its own rows
 * and the page's positions together (objectstack#41587): the page header's
 * people count and this tab's label are the served holder count in the
 * page's data, so both must be read again with the rows. The page's refresh
 * never sets loading, so the tab stays mounted and keeps its filter and
 * search.
 */

import * as React from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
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
  cn,
} from '@object-ui/components';
import { useAuth } from '@object-ui/auth';
import { resolveAffordance, type SchemaLike } from '@object-ui/core';
import { useLocalization } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { extractWriteErrorMessage, useAdapter, useMetadata } from '@object-ui/react';
import { AlertCircle, Info, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useDelegableScope } from '../../../metadata-admin/AssignedUsersSection.js';
import { membershipOrganization } from '../../../metadata-admin/organization-members.js';
import { usePositionsContext } from '../positionsUi.js';
import { AddMembersDialog, type AddMembersChoice } from './AddMembersDialog.js';
import { useMembersCopy, type MembersCopy } from './membersCopy.js';
import {
  MEMBER_FILTERS,
  MEMBER_OBJECT,
  MEMBER_PAGE_SIZE,
  calendarZone,
  dayOf,
  daysLeft,
  endDayOf,
  filterCounts,
  inFilter,
  isHolding,
  isRowAlreadyGone,
  isRowAlreadyThere,
  matchesSearch,
  newRowPayload,
  outsideDelegatedPositionScope,
  planAdditions,
  statusOf,
  validUntilForEndDay,
  ENDING_SOON_DAYS,
  type MemberFilter,
  type MemberRow,
} from './membersModel.js';
import {
  UNIT_OBJECT,
  readAnchorUnits,
  readCandidates,
  readMembersData,
  type MemberPerson,
  type MembersData,
} from './membersReads.js';

/** The position the tab is about, by what it reads (the position page's served position fits it). */
export interface MembersTabPosition {
  name: string;
  label?: string;
  delegatable?: boolean;
}

export interface MembersTabProps {
  position: MembersTabPosition;
}

type DataSource = {
  find: (object: string, query?: Record<string, unknown>) => Promise<unknown>;
  create: (object: string, body: Record<string, unknown>) => Promise<unknown>;
  delete: (object: string, id: string) => Promise<unknown>;
};

const isRegistered = (objects: readonly unknown[] | null | undefined, name: string) =>
  (objects ?? []).some((o) => (o as { name?: unknown } | null)?.name === name);

/** The server's sentence out of a refused call, or `''` when it gave none. */
const said = (err: unknown): string => extractWriteErrorMessage(err) ?? '';

function positionLabelOf(position: MembersTabPosition): string {
  return typeof position.label === 'string' && position.label.trim() ? position.label : position.name;
}

/** One row, as the table draws it. */
interface RowView {
  row: MemberRow;
  person: MemberPerson | undefined;
  personLabel: string;
  department: string;
  validity: React.ReactNode;
  delegator: string | null;
  grantedBy: string | null;
  addedOn: string | null;
}

function viewOf(row: MemberRow, data: MembersData, nowMs: number, zone: string, c: MembersCopy): RowView {
  const person = data.people.get(row.userId);
  const personLabel = person?.label ?? row.userId;
  let department: string;
  if (row.businessUnitId) {
    department = data.units.get(row.businessUnitId) ?? row.businessUnitId;
  } else {
    const own = person?.unitId ? data.units.get(person.unitId) ?? null : null;
    department = own ? c('department.follow', { unit: own }) : c('department.followUnknown');
  }
  const status = statusOf(row, nowMs);
  const parts: React.ReactNode[] = [];
  if (status === 'scheduled' && row.validFrom !== null) {
    parts.push(<span key="from">{c('validity.from', { date: dayOf(row.validFrom, zone) })} </span>);
  }
  if (status === 'ended') {
    parts.push(
      <span key="ended" className="text-muted-foreground">
        {row.validUntil !== null && !Number.isNaN(row.validUntil)
          ? c('validity.ended', { date: endDayOf(row.validUntil, zone) })
          : c('filter.ended')}
      </span>,
    );
  } else if (row.validUntil === null) {
    parts.push(<span key="long">{c('validity.longTerm')}</span>);
  } else {
    const left = daysLeft(row, nowMs, zone);
    parts.push(
      <span key="until" className="whitespace-nowrap">
        {c('validity.until', { date: endDayOf(row.validUntil, zone) })}
      </span>,
    );
    if (left !== null && left <= ENDING_SOON_DAYS) {
      parts.push(
        <span key="left" className="whitespace-nowrap text-amber-700 dark:text-amber-400">
          {' '}
          {c('validity.left', { n: left })}
        </span>,
      );
    }
  }
  return {
    row,
    person,
    personLabel,
    department,
    validity: parts,
    delegator: row.delegatedFrom ? data.people.get(row.delegatedFrom)?.label ?? row.delegatedFrom : null,
    grantedBy: row.grantedBy ? data.people.get(row.grantedBy)?.label ?? row.grantedBy : null,
    addedOn: row.createdAt !== null && !Number.isNaN(row.createdAt) ? dayOf(row.createdAt, zone) : null,
  };
}

export function MembersTab({ position }: MembersTabProps): React.ReactElement {
  const adapter = useAdapter() as unknown as DataSource | null;
  const { c } = useMembersCopy();
  const { timezone } = useLocalization();
  const zone = calendarZone(timezone);
  const auth = useAuth();
  const activeOrganizationId = auth.activeOrganization?.id ?? null;
  const delegable = useDelegableScope(auth.describeDelegableScope, activeOrganizationId);
  const { objects } = useMetadata();
  const perms = usePermissions();
  const { data: positions } = usePositionsContext();
  const refreshPositions = positions.refresh;
  const name = position.name;
  const label = positionLabelOf(position);

  const [members, setMembers] = React.useState<MembersData | null>(null);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [loading, setLoading] = React.useState(true);
  const [readFailure, setReadFailure] = React.useState<{ said: string } | null>(null);
  const [filter, setFilter] = React.useState<MemberFilter>('current');
  const [query, setQuery] = React.useState('');
  const [adding, setAdding] = React.useState(false);
  const [pendingRemove, setPendingRemove] = React.useState<RowView | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const unitsRegistered = isRegistered(objects, UNIT_OBJECT);
  const memberOrganization = membershipOrganization(activeOrganizationId, objects);

  // May the caller add or remove a member? Each is a write of a row of the
  // assignment object, read off the affordance-to-grant map (module doc).
  const outsideScope = outsideDelegatedPositionScope(delegable, name);
  const holdingSource = {
    objectSchema: ((objects ?? []).find((o) => (o as { name?: unknown } | null)?.name === MEMBER_OBJECT) ??
      null) as SchemaLike | null,
    objectName: MEMBER_OBJECT,
    perms,
  };
  const canAdd = !!adapter && !outsideScope && resolveAffordance('relatedNew', holdingSource).allowed;
  const canRemove = !!adapter && !outsideScope && resolveAffordance('relatedRowDelete', holdingSource).allowed;
  /** A delegated administrator anchors only inside their own subtree. */
  const placeable =
    delegable && !delegable.isTenantAdmin && delegable.scopes.length > 0 ? delegable.placeableBusinessUnitIds : null;

  const load = React.useCallback(async () => {
    if (!adapter) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const answer = await readMembersData(adapter, name, { unitsRegistered });
      setMembers(answer);
      setReadFailure(null);
    } catch (err) {
      setMembers(null);
      setReadFailure({ said: said(err) });
    } finally {
      setNowMs(Date.now());
      setLoading(false);
    }
  }, [adapter, name, unitsRegistered]);

  React.useEffect(() => {
    void load();
  }, [load]);

  /** After a write: this tab's rows and the page's served counts, read again together (module doc). */
  const reloadAfterWrite = React.useCallback(async () => {
    await Promise.all([load(), refreshPositions()]);
  }, [load, refreshPositions]);

  const rows = React.useMemo(() => members?.rows ?? [], [members]);
  const counts = filterCounts(rows, nowMs, zone);
  const views = members
    ? rows
        .filter((r) => inFilter(r, filter, nowMs, zone))
        .map((r) => viewOf(r, members, nowMs, zone, c))
        .filter((v) => matchesSearch(query, [v.personLabel, v.person?.email, v.department]))
        .sort((a, b) => (b.row.createdAt ?? 0) - (a.row.createdAt ?? 0))
    : [];

  /** Write an add (module doc): an ended row of the person is removed first, then the fresh row is written. */
  const add = React.useCallback(
    async (choice: AddMembersChoice): Promise<string | null> => {
      if (!adapter) return c('write.refused');
      setNotice(null);
      const validUntil = choice.endDay ? validUntilForEndDay(choice.endDay, zone) : null;
      const now = Date.now();
      const plan = planAdditions(choice.userIds, rows, now, activeOrganizationId);
      const failures: string[] = [];
      let conflict = plan.length < new Set(choice.userIds).size;
      let added = 0;
      for (const step of plan) {
        const who = members?.people.get(step.userId)?.label ?? step.userId;
        try {
          if (step.replaces) {
            try {
              await adapter.delete(MEMBER_OBJECT, step.replaces);
            } catch (err) {
              if (!isRowAlreadyGone(err)) throw err;
            }
          }
          await adapter.create(
            MEMBER_OBJECT,
            newRowPayload(name, step.userId, { validUntil, businessUnitId: choice.businessUnitId, reason: choice.reason }),
          );
          added += 1;
        } catch (err) {
          if (isRowAlreadyThere(err)) conflict = true;
          else failures.push(c('add.failedLine', { name: who, reason: said(err) || c('write.refused') }));
        }
      }
      await reloadAfterWrite();
      if (added > 0) toast.success(c('add.done', { n: added }));
      const lines: string[] = [];
      if (conflict) lines.push(c('write.conflict'));
      if (failures.length > 0) lines.push(c('add.someFailed', { n: failures.length }), ...failures);
      return lines.length > 0 ? lines.join('\n') : null;
    },
    [adapter, c, zone, rows, activeOrganizationId, members, name, reloadAfterWrite],
  );

  /** Remove a row (or end a delegation early): the row is deleted, as Setup did before. */
  const remove = React.useCallback(
    async (view: RowView): Promise<string | null> => {
      if (!adapter) return c('write.refused');
      setNotice(null);
      try {
        await adapter.delete(MEMBER_OBJECT, view.row.id);
      } catch (err) {
        if (isRowAlreadyGone(err)) {
          await reloadAfterWrite();
          setNotice(c('write.conflict'));
          return null;
        }
        return c('write.failed', { reason: said(err) || c('write.refused') });
      }
      await reloadAfterWrite();
      toast.success(
        view.row.delegatedFrom
          ? c('remove.doneDelegation', { name: view.personLabel })
          : c('remove.done', { name: view.personLabel }),
      );
      return null;
    },
    [adapter, c, reloadAfterWrite],
  );

  const holding = React.useMemo(
    () => new Set(rows.filter((r) => isHolding(r, nowMs)).map((r) => r.userId)),
    [rows, nowMs],
  );
  const readOnly = !canAdd && !canRemove;

  return (
    <div className="space-y-3" data-testid="position-members-tab" data-position={name}>
      {readOnly && (
        <div
          className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
          data-testid="position-members-read-only"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{c('readOnly')}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" data-testid="position-members-filters">
          {MEMBER_FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              data-testid={`position-members-filter-${f}`}
              className={cn(
                'rounded-full border px-3 py-0.5 text-xs',
                filter === f ? 'border-foreground bg-foreground text-background' : 'hover:bg-muted',
              )}
            >
              {c(`filter.${f}`)} {members ? counts[f] : ''}
            </button>
          ))}
        </div>
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={c('search')}
          aria-label={c('search')}
          className="h-8 w-full sm:w-60"
          data-testid="position-members-search"
        />
        {canAdd && (
          <Button
            size="sm"
            className="ml-auto gap-1"
            onClick={() => {
              // The dialog's day arithmetic reads the clock as of opening it, never during a render.
              setNowMs(Date.now());
              setAdding(true);
            }}
            data-testid="position-members-add"
          >
            <Plus className="h-3.5 w-3.5" />
            {c('add')}
          </Button>
        )}
      </div>

      {notice && (
        <div
          className="flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
          role="status"
          data-testid="position-members-notice"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {loading && !members ? (
        <div className="space-y-2" role="status" aria-label={c('loading')} data-testid="position-members-loading">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : readFailure ? (
        <div
          className="flex flex-wrap items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
          role="alert"
          data-testid="position-members-read-failed"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{readFailure.said || c('loadFailed')}</span>
          <Button size="sm" variant="outline" className="h-7" onClick={() => void load()}>
            {c('retry')}
          </Button>
        </div>
      ) : views.length === 0 ? (
        <div className="rounded-md border px-4 py-6 text-sm text-muted-foreground" data-testid="position-members-empty">
          {filter === 'current' && !query.trim() ? (canAdd ? c('empty.start') : c('empty.none')) : c('empty.noMatch')}
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-md border sm:block">
            <Table data-testid="position-members-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{c('col.member')}</TableHead>
                  <TableHead>{c('col.department')}</TableHead>
                  <TableHead>{c('col.validity')}</TableHead>
                  <TableHead>{c('col.note')}</TableHead>
                  <TableHead>{c('col.addedBy')}</TableHead>
                  <TableHead className="w-0" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {views.map((v) => (
                  <TableRow key={v.row.id} data-testid="position-members-row" data-user={v.row.userId}>
                    <TableCell className="align-top">
                      <div className="font-medium">{v.personLabel}</div>
                      {v.person?.email && v.person.email !== v.personLabel && (
                        <div className="text-xs text-muted-foreground">{v.person.email}</div>
                      )}
                    </TableCell>
                    <TableCell
                      className={cn('align-top text-xs', !v.row.businessUnitId && 'text-muted-foreground')}
                      data-testid="position-members-department"
                    >
                      {v.department}
                    </TableCell>
                    <TableCell className="align-top text-sm" data-testid="position-members-validity">
                      {v.validity}
                    </TableCell>
                    <TableCell className="max-w-[16rem] align-top text-sm" data-testid="position-members-note">
                      <MemberNote view={v} c={c} />
                    </TableCell>
                    <TableCell className="align-top text-xs text-muted-foreground">
                      <div>{v.grantedBy ?? c('none')}</div>
                      {v.addedOn && <div className="whitespace-nowrap">{v.addedOn}</div>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap align-top text-right">
                      {canRemove && statusOf(v.row, nowMs) !== 'ended' && (
                        <RemoveButton view={v} c={c} onClick={() => setPendingRemove(v)} />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="divide-y rounded-md border sm:hidden" data-testid="position-members-cards">
            {views.map((v) => (
              <li key={v.row.id} className="space-y-1.5 px-3 py-3" data-testid="position-members-card" data-user={v.row.userId}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{v.personLabel}</div>
                    {v.person?.email && v.person.email !== v.personLabel && (
                      <div className="truncate text-xs text-muted-foreground">{v.person.email}</div>
                    )}
                  </div>
                  {canRemove && statusOf(v.row, nowMs) !== 'ended' && (
                    <RemoveButton view={v} c={c} onClick={() => setPendingRemove(v)} />
                  )}
                </div>
                <div className="text-sm">{v.validity}</div>
                <div className={cn('text-xs', !v.row.businessUnitId && 'text-muted-foreground')}>
                  {c('col.department')}: {v.department}
                </div>
                <div className="text-sm">
                  <MemberNote view={v} c={c} />
                </div>
                <div className="text-xs text-muted-foreground">
                  {c('col.addedBy')}: {v.grantedBy ?? c('none')}
                  {v.addedOn ? ` · ${v.addedOn}` : ''}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {members?.truncated && (
        <p className="text-xs text-muted-foreground">{c('truncated', { n: MEMBER_PAGE_SIZE })}</p>
      )}
      {members && (
        <p className="text-xs text-muted-foreground" data-testid="position-members-footer">
          {position.delegatable ? c('footer.delegatable') : c('footer.notDelegatable')}
        </p>
      )}

      {adding && adapter && (
        <AddMembersDialog
          positionLabel={label}
          zone={zone}
          nowMs={nowMs}
          organizationMembersOnly={memberOrganization !== null}
          loadCandidates={() => readCandidates(adapter, { organizationId: memberOrganization, holding, unitsRegistered })}
          loadUnits={unitsRegistered ? () => readAnchorUnits(adapter, placeable) : undefined}
          said={said}
          onAdd={add}
          onClose={() => setAdding(false)}
        />
      )}
      {pendingRemove && (
        <RemoveMemberDialog
          view={pendingRemove}
          positionLabel={label}
          onConfirm={() => remove(pendingRemove)}
          onClose={() => setPendingRemove(null)}
        />
      )}
    </div>
  );
}

/** A row's note: a delegation is labelled and names whom it stands in for. */
function MemberNote({ view, c }: { view: RowView; c: MembersCopy }): React.ReactElement {
  if (view.delegator !== null) {
    return (
      <span>
        <Badge variant="secondary" className="mr-1 px-1.5 py-0 text-[11px] font-normal">
          {c('delegation.tag')}
        </Badge>{' '}
        {c('delegation.for', { name: view.delegator })}
        {view.row.reason ? `${c('delegation.joiner')}${view.row.reason}` : ''}
      </span>
    );
  }
  if (view.row.reason) return <span>{view.row.reason}</span>;
  return <span className="text-muted-foreground">{c('none')}</span>;
}

/** Remove, or End early on a delegation row: the only write a member row offers in phase 1. */
function RemoveButton({ view, c, onClick }: { view: RowView; c: MembersCopy; onClick: () => void }): React.ReactElement {
  const delegation = view.row.delegatedFrom !== null;
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-7 shrink-0"
      onClick={onClick}
      data-testid={delegation ? 'position-members-end-early' : 'position-members-remove'}
    >
      {delegation ? c('endEarly') : c('remove')}
    </Button>
  );
}

/** The confirm Remove (or End early) asks; the write runs while it stays open, and a refusal is shown in it. */
function RemoveMemberDialog({
  view,
  positionLabel,
  onConfirm,
  onClose,
}: {
  view: RowView;
  positionLabel: string;
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
}): React.ReactElement {
  const { c } = useMembersCopy();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const delegation = view.row.delegatedFrom !== null;
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent data-testid="position-members-remove-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {delegation
              ? c('remove.titleDelegation', { name: view.personLabel })
              : c('remove.title', { name: view.personLabel, position: positionLabel })}
          </AlertDialogTitle>
          <AlertDialogDescription>{c('remove.body', { name: view.personLabel })}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="position-members-remove-error">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy} data-testid="position-members-remove-cancel">
            {c('cancel')}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={busy}
            data-testid="position-members-remove-confirm"
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const refusal = await onConfirm();
                if (refusal === null) onClose();
                else setError(refusal);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? c('write.working') : delegation ? c('endEarly') : c('remove')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
