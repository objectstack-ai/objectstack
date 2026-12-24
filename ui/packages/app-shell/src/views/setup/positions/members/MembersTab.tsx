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
 *    rows only at the departments their report lets them place people in, and
 *    is offered changes only on rows there; the report lists what they may
 *    give, so a removal the gate still admits elsewhere is not offered.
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
 * Phase 2 (objectstack#41805, mockup v8 `pos:NAME:members` and its `editMem`
 * dialog) lifts the phase-1 boundary that a member row is never edited in
 * place. A current row that is not a delegation offers Edit (its end date,
 * department anchor and note: ONE update of that row, so its id and history
 * stay), Move to another position and Remove; an ended one offers Add again.
 * A move, and a re-add of a person whose row has ended — from the row or from
 * Add members — is ONE atomic batch (`planMove`, `planReAdd`): the old row is
 * removed and the new one written, or nothing changes, and a refusal names
 * the step the server refused. The server's delegated-administration gate
 * judges every op on its own; Edit is offered only to a caller whose report
 * says the gate admits an update (`editsInPlace`: an organization
 * administrator creates and removes rows, never edits one). A delegation row
 * (`delegated_from`) is labelled a delegate and offers only End early, which
 * deletes it. A removed row is gone (its history is the audit log's).
 *
 * After every write (add, edit, move, re-add, remove, end early) the tab re-reads its own rows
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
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
import { useLocalization, useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { saveOutcomeMessage, useAdapter, useMetadata } from '@object-ui/react';
import { AlertCircle, Info, MoreVertical, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useDelegableScope } from '../../../metadata-admin/AssignedUsersSection.js';
import { membershipOrganization } from '../../../metadata-admin/organization-members.js';
import { setCarriesAdministratorCapability } from '../../permission-sets/permissionSetAdjustment.js';
import { isAssignedPosition, listedSetsOf } from '../positionsModel.js';
import { usePositionsCopy } from '../positionsCopy.js';
import { usePositionsContext } from '../positionsUi.js';
import { AddMembersDialog, type AddMembersChoice } from './AddMembersDialog.js';
import { addMembers, reasonOf, said, type AddMembersTarget } from './addMembersWrite.js';
import { MemberSettingsDialog, MoveMemberDialog } from './MemberSettingsDialogs.js';
import { useMembersCopy, type MembersCopy } from './membersCopy.js';
import {
  MEMBER_FILTERS,
  MEMBER_OBJECT,
  MEMBER_PAGE_SIZE,
  calendarZone,
  dayOf,
  daysLeft,
  editsInPlace,
  endDayOf,
  failedStepOf,
  filterCounts,
  inFilter,
  delegatePlaceableUnits,
  isHolding,
  isRowAlreadyGone,
  isRowAlreadyThere,
  matchesSearch,
  memberRowsOf,
  outsideDelegatedPositionScope,
  rowInDelegateScope,
  planEdit,
  planMove,
  planReAdd,
  statusOf,
  ENDING_SOON_DAYS,
  type MemberBatchPlan,
  type MemberFilter,
  type MemberRow,
  type MemberSettingsChoice,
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

type DataSource = AddMembersTarget & {
  find: (object: string, query?: Record<string, unknown>) => Promise<unknown>;
  update: (object: string, id: string, body: Record<string, unknown>) => Promise<unknown>;
  delete: (object: string, id: string) => Promise<unknown>;
};

const isRegistered = (objects: readonly unknown[] | null | undefined, name: string) =>
  (objects ?? []).some((o) => (o as { name?: unknown } | null)?.name === name);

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
        // The space stands outside both spans, which never break inside: the line may break there.
        ' ',
        <span key="left" className="whitespace-nowrap text-amber-700 dark:text-amber-400">
          {c('validity.left', { count: left })}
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
  const { c: pageWord } = usePositionsCopy();
  const colon = pageWord('ops.colon');
  const more = pageWord('page.more');
  const { t } = useObjectTranslation();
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
  const [editing, setEditing] = React.useState<RowView | null>(null);
  const [moving, setMoving] = React.useState<RowView | null>(null);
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
  /** An edit is one update of the row, and only for a caller the gate admits one from (`editsInPlace`). */
  const canEdit =
    !!adapter && !outsideScope && editsInPlace(delegable) && resolveAffordance('relatedRowEdit', holdingSource).allowed;
  /** A move and a re-add remove a row and write one, in one batch. */
  const canReplace = canAdd && canRemove;
  /** A delegated administrator anchors only inside their own subtree. */
  const placeable = delegatePlaceableUnits(delegable);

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

  /** Write an add (module doc), then re-read. */
  const add = React.useCallback(
    async (choice: AddMembersChoice): Promise<string | null> => {
      if (!adapter) return c('write.refused');
      setNotice(null);
      const { added, refusal } = await addMembers(adapter, choice, {
        position: name,
        rows,
        activeOrganizationId,
        zone,
        nameOf: (userId) => members?.people.get(userId)?.label,
        outcomeOf: (err) => saveOutcomeMessage(err, t),
        c,
      });
      await reloadAfterWrite();
      if (added.length > 0) toast.success(c('add.done', { count: added.length }));
      return refusal;
    },
    [adapter, c, zone, rows, activeOrganizationId, members, name, reloadAfterWrite, t],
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
        return c('write.failed', { reason: reasonOf(err, c) });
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

  /** A refused write, in words: a concurrent change, or the server's sentence naming the refused step. */
  const refusalOf = React.useCallback(
    async (err: unknown, plan: MemberBatchPlan | null, positions: { from: string; to: string }): Promise<string | null> => {
      if (isRowAlreadyGone(err) || isRowAlreadyThere(err)) {
        await reloadAfterWrite();
        setNotice(c('write.conflict'));
        return null;
      }
      const outcome = saveOutcomeMessage(err, t);
      if (outcome) {
        // It may be stored all the same (objectstack#44545): the rows say.
        await reloadAfterWrite();
        return outcome;
      }
      const reason = reasonOf(err, c);
      const step = plan ? failedStepOf(err, plan) : null;
      if (!plan) return c('write.failed', { reason });
      if (!step) return c('batch.failedWhole', { reason });
      return c('batch.failed', {
        step: c(`step.${step}`, { position: step === 'removal' ? positions.from : positions.to }),
        reason,
      });
    },
    [c, reloadAfterWrite, t],
  );

  /** Edit a current row in place, or add a person whose row has ended again (module doc). */
  const saveSettings = React.useCallback(
    async (view: RowView, choice: MemberSettingsChoice): Promise<string | null> => {
      if (!adapter) return c('write.refused');
      setNotice(null);
      const reAdd = statusOf(view.row, Date.now()) === 'ended';
      const plan = reAdd ? planReAdd(name, view.row.userId, view.row.id, choice, zone) : null;
      const patch = reAdd ? null : planEdit(view.row, choice, zone);
      if (!reAdd && patch === null) return c('edit.unchanged');
      try {
        if (plan) await adapter.batchTransaction(plan.operations);
        else await adapter.update(MEMBER_OBJECT, view.row.id, patch!);
      } catch (err) {
        return refusalOf(err, plan, { from: label, to: label });
      }
      await reloadAfterWrite();
      toast.success(reAdd ? c('edit.reAddDone', { name: view.personLabel }) : c('edit.done'));
      return null;
    },
    [adapter, c, name, zone, label, refusalOf, reloadAfterWrite],
  );

  /** Move the person of a row to another position: one batch (module doc). */
  const move = React.useCallback(
    async (view: RowView, target: { name: string; label: string }, targetRows: MemberRow[], choice: MemberSettingsChoice) => {
      if (!adapter) return c('write.refused');
      setNotice(null);
      const plan = planMove(view.row, name, target.name, targetRows, choice, Date.now(), zone);
      if (plan === 'samePosition') return c('move.none');
      if (plan === 'alreadyHolds') return c('write.failed', { reason: c('move.holds') });
      try {
        await adapter.batchTransaction(plan.operations);
      } catch (err) {
        return refusalOf(err, plan, { from: label, to: target.label });
      }
      await reloadAfterWrite();
      toast.success(c('move.done', { name: view.personLabel, position: target.label }));
      return null;
    },
    [adapter, c, name, zone, label, refusalOf, reloadAfterWrite],
  );

  // Giving a person this position makes them an administrator when one of its sets carries that capability.
  const administratorSets = React.useMemo(
    () => new Set(positions.sets.filter(setCarriesAdministratorCapability).map((s) => s.name)),
    [positions.sets],
  );
  const givesAdministrator = React.useCallback(
    (target: string) =>
      positions.positions.some((p) => p.name === target && listedSetsOf(p).some((set) => administratorSets.has(set))),
    [positions.positions, administratorSets],
  );
  /**
   * The positions a person may be moved to: every other position the
   * organization assigns, so never an audience anchor or a built-in identity
   * (`isAssignedPosition`), whose assignment row the server refuses.
   */
  const moveTargets = React.useMemo(
    () =>
      positions.positions
        .filter((p) => p.name !== name && isAssignedPosition(p.name))
        .map((p) => ({
          name: p.name,
          label: typeof p.label === 'string' && p.label.trim() ? p.label : p.name,
          outsideScope: outsideDelegatedPositionScope(delegable, p.name),
          administrator: givesAdministrator(p.name),
        })),
    [positions.positions, name, delegable, givesAdministrator],
  );

  const holding = React.useMemo(
    () => new Set(rows.filter((r) => isHolding(r, nowMs)).map((r) => r.userId)),
    [rows, nowMs],
  );
  const readOnly = !canAdd && !canRemove;

  /** What a row offers, by its kind (current, ended, delegation) and the caller's grants. */
  const rowActions = (v: RowView): RowActionsProps => {
    const ended = statusOf(v.row, nowMs) === 'ended';
    const delegation = v.row.delegatedFrom !== null;
    // A delegated administrator is offered changes only on a row in a department their report lists (`rowInDelegateScope`).
    const mine = rowInDelegateScope(v.row, placeable);
    const open = (set: (view: RowView) => void) => () => {
      // The dialog's day arithmetic reads the clock as of opening it, never during a render.
      setNowMs(Date.now());
      set(v);
    };
    return {
      view: v,
      c,
      onEdit: mine && !delegation && !ended && canEdit ? open(setEditing) : null,
      onReAdd: mine && !delegation && ended && canReplace ? open(setEditing) : null,
      onMove: mine && !delegation && !ended && canReplace && moveTargets.length > 0 ? open(setMoving) : null,
      onRemove: mine && !ended && canRemove ? () => setPendingRemove(v) : null,
    };
  };
  /** The departments an edit or a move may anchor at, or `undefined` where the composition has none. */
  const loadUnits = unitsRegistered && adapter ? () => readAnchorUnits(adapter, placeable) : undefined;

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
            className="ms-auto gap-1"
            onClick={() => {
              // The dialog's day arithmetic reads the clock as of opening it, never during a render.
              setNowMs(Date.now());
              setAdding(true);
            }}
            data-testid="position-members-add"
          >
            <Plus className="h-3.5 w-3.5" />
            {c('action.add')}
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
                  <TableHead className="whitespace-nowrap">{c('col.department')}</TableHead>
                  <TableHead>{c('col.validity')}</TableHead>
                  <TableHead>{c('col.note')}</TableHead>
                  <TableHead>{c('col.addedBy')}</TableHead>
                  <TableHead className="w-0" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {views.map((v) => (
                  <TableRow key={v.row.id} data-testid="position-members-row" data-user={v.row.userId}>
                    <TableCell className="min-w-40 align-top [overflow-wrap:anywhere]">
                      <div className="font-medium">{v.personLabel}</div>
                      {v.person?.email && v.person.email !== v.personLabel && (
                        <div className="text-xs text-muted-foreground">
                          <EmailText email={v.person.email} />
                        </div>
                      )}
                    </TableCell>
                    <TableCell
                      className={cn('min-w-36 align-top text-xs', !v.row.businessUnitId && 'text-muted-foreground')}
                      data-testid="position-members-department"
                    >
                      {v.department}
                    </TableCell>
                    <TableCell className="align-top text-sm" data-testid="position-members-validity">
                      {v.validity}
                    </TableCell>
                    <TableCell className="min-w-[17rem] align-top text-sm" data-testid="position-members-note">
                      <MemberNote view={v} c={c} />
                    </TableCell>
                    <TableCell className="align-top text-xs text-muted-foreground">
                      <div>{v.grantedBy ?? c('none')}</div>
                      {v.addedOn && <div className="whitespace-nowrap">{v.addedOn}</div>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap align-top text-end">
                      <TableRowActions {...rowActions(v)} more={more} />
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
                </div>
                <div className="text-sm">{v.validity}</div>
                <div className={cn('text-xs', !v.row.businessUnitId && 'text-muted-foreground')}>
                  {c('col.department')}{colon}{v.department}
                </div>
                <div className="text-sm">
                  <MemberNote view={v} c={c} />
                </div>
                <div className="text-xs text-muted-foreground">
                  {c('col.addedBy')}{colon}{v.grantedBy ?? c('none')}
                  {v.addedOn ? ` · ${v.addedOn}` : ''}
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1 empty:hidden">
                  <RowActions {...rowActions(v)} />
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
          administrator={givesAdministrator(name)}
          loadCandidates={() => readCandidates(adapter, { organizationId: memberOrganization, holding, unitsRegistered })}
          loadUnits={unitsRegistered ? () => readAnchorUnits(adapter, placeable) : undefined}
          unitRequired={placeable !== null}
          said={said}
          onAdd={add}
          onClose={() => setAdding(false)}
        />
      )}
      {editing && (
        <MemberSettingsDialog
          view={editing}
          positionLabel={label}
          zone={zone}
          nowMs={nowMs}
          units={members?.units ?? new Map()}
          loadUnits={loadUnits}
          unitRequired={placeable !== null}
          said={said}
          onSave={(choice) => saveSettings(editing, choice)}
          onClose={() => setEditing(null)}
        />
      )}
      {moving && adapter && (
        <MoveMemberDialog
          view={moving}
          positionLabel={label}
          targets={moveTargets}
          zone={zone}
          nowMs={nowMs}
          units={members?.units ?? new Map()}
          loadUnits={loadUnits}
          unitRequired={placeable !== null}
          loadPersonRows={async () =>
            memberRowsOf(
              await adapter.find(MEMBER_OBJECT, { $filter: { user_id: moving.row.userId }, $top: MEMBER_PAGE_SIZE }),
            )
          }
          said={said}
          onMove={(target, rowsOfPerson, choice) => move(moving, target, rowsOfPerson, choice)}
          onClose={() => setMoving(null)}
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

/** An address that has to take two lines breaks before its `@`, not inside a word. */
function EmailText({ email }: { email: string }): React.ReactElement {
  const at = email.lastIndexOf('@');
  if (at < 1) return <>{email}</>;
  return (
    <>
      {email.slice(0, at)}
      <wbr />
      {email.slice(at)}
    </>
  );
}

/** A row's note: a delegation is labelled and names whom it stands in for. */
function MemberNote({ view, c }: { view: RowView; c: MembersCopy }): React.ReactElement {
  if (view.delegator !== null) {
    return (
      <span>
        <Badge variant="secondary" className="me-1 px-1.5 py-0 text-[11px] font-normal">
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

interface RowActionsProps {
  view: RowView;
  c: MembersCopy;
  onEdit: (() => void) | null;
  onReAdd: (() => void) | null;
  onMove: (() => void) | null;
  onRemove: (() => void) | null;
}

interface RowAction {
  testId: string;
  text: string;
  run: () => void;
  destructive?: boolean;
}

/** A row's writes: Edit, Move and Remove on a current row, Add again on an ended one, End early on a delegation. */
function actionsOf({ view, c, onEdit, onReAdd, onMove, onRemove }: RowActionsProps): RowAction[] {
  const actions: RowAction[] = [];
  if (onEdit) actions.push({ testId: 'position-members-edit', text: c('action.edit'), run: onEdit });
  if (onReAdd) actions.push({ testId: 'position-members-re-add', text: c('action.reAdd'), run: onReAdd });
  if (onMove) actions.push({ testId: 'position-members-move', text: c('action.move'), run: onMove });
  if (onRemove) {
    actions.push(
      view.row.delegatedFrom !== null
        ? { testId: 'position-members-end-early', text: c('action.endEarly'), run: onRemove }
        : { testId: 'position-members-remove', text: c('action.remove'), run: onRemove, destructive: true },
    );
  }
  return actions;
}

function RowActionButton({ action }: { action: RowAction }): React.ReactElement {
  return (
    <Button size="sm" variant="outline" className="h-7 shrink-0" onClick={action.run} data-testid={action.testId}>
      {action.text}
    </Button>
  );
}

/** A card's actions: every one a button, wrapping. */
function RowActions(props: RowActionsProps): React.ReactElement {
  return (
    <span className="inline-flex flex-wrap justify-end gap-1.5">
      {actionsOf(props).map((action) => (
        <RowActionButton key={action.testId} action={action} />
      ))}
    </span>
  );
}

/**
 * A table row's actions, kept narrow so that none is cut off on a laptop
 * (objectstack#45085): a lone action is a button; of several, Edit is a button
 * and the others are in the row's menu.
 */
function TableRowActions({ more, ...props }: RowActionsProps & { more: string }): React.ReactElement {
  const actions = actionsOf(props);
  const inline = actions.length > 1 ? actions.filter((a) => a.testId === 'position-members-edit') : actions;
  const folded = actions.filter((a) => !inline.includes(a));
  return (
    <span className="inline-flex items-center justify-end gap-1">
      {inline.map((action) => (
        <RowActionButton key={action.testId} action={action} />
      ))}
      {folded.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 shrink-0 text-muted-foreground data-[state=open]:text-foreground"
              aria-label={more}
              data-testid="position-members-more"
            >
              <MoreVertical className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {folded.map((action) => (
              <DropdownMenuItem
                key={action.testId}
                className={cn(action.destructive && 'text-destructive focus:text-destructive')}
                onSelect={action.run}
                data-testid={action.testId}
              >
                {action.text}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </span>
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
            {busy ? c('write.working') : delegation ? c('action.endEarly') : c('action.remove')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
