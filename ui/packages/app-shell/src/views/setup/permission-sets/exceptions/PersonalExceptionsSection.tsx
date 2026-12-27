// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets → a set's usage tab, section 个人例外
 * (objectstack#41281, epic objectstack#41276 phase 1; mockup `set:NAME:used`
 * and its `addEx`, `fixEx`, `endEx` dialogs): the people the set is given to
 * directly, with the end, the reason and who added it.
 *
 * Rows are `sys_user_permission_set` rows read and written through the data
 * door, the reads and writes the positions' members tab makes of
 * `sys_user_position`, and the same gates: each write is offered only where
 * the caller's grant on the row object admits it (`resolveAffordance`), the
 * server decides every write regardless, and a refusal is shown in its own
 * words. A caller offered no write sees the same section with every write
 * control absent and one line saying they can view but not change. A caller
 * whose read of the rows is refused for their authority (a read-only admin
 * with no read on the row object, objectstack#42594) sees one line saying the
 * exceptions are not shown, and a title with no count: ⛔ never 0 for a count
 * nobody measured.
 *
 *  - 给某个人单独开 writes a row with an end (`valid_until`, the close of the
 *    chosen day in the organization's zone) and a reason; both are required
 *    here (phase 1: the server does not yet require them). A person whose row
 *    has ended gets a fresh row in its place, in one atomic batch
 *    (`planException`, `planReAdd`).
 *  - 补填到期, on a row an administrator wrote with no end, updates its
 *    `valid_until` (and its reason, when one is typed). A set the account was
 *    created with has no end by design and is not asked for one.
 *  - 提前结束 asks, then sets `valid_until` to now: the row ends, it is not
 *    deleted, the meaning an ended member row has.
 *  - A row the platform maintains (`isSystemPermissionSetGrant`) is listed as
 *    granted by the system, offers no write and is never counted.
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
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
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
import { AdministratorCapabilityNotice } from '@object-ui/fields';
import { resolveAffordance, type SchemaLike } from '@object-ui/core';
import { useLocalization, useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { extractWriteErrorMessage, saveOutcomeMessage, useAdapter, useMetadata } from '@object-ui/react';
import { AlertCircle, Check, Info, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { membershipOrganization } from '../../../metadata-admin/organization-members.js';
import {
  ENDING_SOON_DAYS,
  MEMBER_PAGE_SIZE,
  calendarZone,
  dayOf,
  daysLeft,
  endDayOf,
  isPickableEndDay,
  isAuthorityRefusal,
  isRowAlreadyGone,
  isRowAlreadyThere,
  matchesSearch,
  validUntilForEndDay,
} from '../../positions/members/membersModel.js';
import { UNIT_OBJECT, readCandidates, type MemberCandidates, type MemberPerson } from '../../positions/members/membersReads.js';
import { usePermissionSetsCopy, type PermissionSetsC } from '../permissionSetsCopy.js';
import {
  DEFAULT_EXCEPTION_DAYS,
  GRANT_OBJECT,
  exceptionHolderCount,
  isLegacyOpenEnded,
  isListed,
  missingForAdd,
  newExceptionPayload,
  orderRows,
  planException,
  planReAdd,
  statusOf,
  type ExceptionBatchOp,
  type ExceptionRow,
} from './exceptionsModel.js';
import { readExceptionsData, type ExceptionsData } from './exceptionsReads.js';

type DataSource = {
  find: (object: string, query?: Record<string, unknown>) => Promise<unknown>;
  create: (object: string, body: Record<string, unknown>) => Promise<unknown>;
  update: (object: string, id: string, body: Record<string, unknown>) => Promise<unknown>;
  delete: (object: string, id: string) => Promise<unknown>;
  /** The cross-object `POST /batch`: every op commits, or none does. */
  batchTransaction: (operations: ExceptionBatchOp[]) => Promise<unknown>;
};

export interface PersonalExceptionsSectionProps {
  /** The set's name, display label and holding package (`_packageId`, or `null`). */
  setName: string;
  setLabel: string;
  packageId: string | null;
  /** The words for what makes the set high privilege, or `null` when it is not. */
  highPrivilege: string | null;
  /** The set carries the capability whose holder counts as an administrator: the add dialog says so. */
  administrator?: boolean;
  /** Re-read the page's served sets after a write, so the served counts follow. */
  onChanged?: () => void | Promise<void>;
}

const said = (err: unknown): string => extractWriteErrorMessage(err) ?? '';
const isRegistered = (objects: readonly unknown[] | null | undefined, name: string) =>
  (objects ?? []).some((o) => (o as { name?: unknown } | null)?.name === name);

function personLabel(people: ReadonlyMap<string, MemberPerson>, id: string): string {
  return people.get(id)?.label ?? id;
}

export function PersonalExceptionsSection({
  setName,
  setLabel,
  packageId,
  highPrivilege,
  administrator = false,
  onChanged,
}: PersonalExceptionsSectionProps): React.ReactElement {
  const adapter = useAdapter() as unknown as DataSource | null;
  const { c } = usePermissionSetsCopy();
  const { t } = useObjectTranslation();
  const { timezone } = useLocalization();
  const zone = calendarZone(timezone);
  const auth = useAuth();
  const activeOrganizationId = auth.activeOrganization?.id ?? null;
  const { objects } = useMetadata();
  const perms = usePermissions();

  const [data, setData] = React.useState<ExceptionsData | null>(null);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [loading, setLoading] = React.useState(true);
  const [readFailure, setReadFailure] = React.useState<string | null>(null);
  // objectstack#42594 — the read refused for the caller's authority: no rows, no count, one line.
  const [readDenied, setReadDenied] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [dialog, setDialog] = React.useState<
    { kind: 'add' } | { kind: 'fix'; row: ExceptionRow } | { kind: 'end'; row: ExceptionRow } | null
  >(null);

  const source = {
    objectSchema: ((objects ?? []).find((o) => (o as { name?: unknown } | null)?.name === GRANT_OBJECT) ??
      null) as SchemaLike | null,
    objectName: GRANT_OBJECT,
    perms,
  };
  const canAdd = !!adapter && resolveAffordance('relatedNew', source).allowed;
  const canEdit = !!adapter && resolveAffordance('relatedRowEdit', source).allowed;
  const readOnly = !canAdd && !canEdit;
  const unitsRegistered = isRegistered(objects, UNIT_OBJECT);
  const memberOrganization = membershipOrganization(activeOrganizationId, objects);

  const load = React.useCallback(async () => {
    if (!adapter) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setData(await readExceptionsData(adapter, setName, packageId));
      setReadFailure(null);
      setReadDenied(false);
    } catch (err) {
      setData(null);
      const denied = isAuthorityRefusal(err);
      setReadDenied(denied);
      setReadFailure(denied ? null : said(err));
    } finally {
      setNowMs(Date.now());
      setLoading(false);
    }
  }, [adapter, setName, packageId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const rows = React.useMemo(() => data?.rows ?? [], [data]);
  const listed = React.useMemo(() => orderRows(rows.filter((r) => isListed(r, nowMs))), [rows, nowMs]);
  const count = exceptionHolderCount(rows, nowMs);
  const people = React.useMemo(() => data?.people ?? new Map<string, MemberPerson>(), [data]);

  /** After a write: read the rows again, and the page's served counts. */
  const settle = React.useCallback(async () => {
    await load();
    await onChanged?.();
  }, [load, onChanged]);

  /** A refused write, in the server's words; a row someone else changed meanwhile re-reads and says so. */
  const refused = React.useCallback(
    async (err: unknown): Promise<string | null> => {
      if (isRowAlreadyGone(err) || isRowAlreadyThere(err)) {
        await settle();
        setNotice(c('ex.conflict'));
        return null;
      }
      return c('ex.failed', { reason: said(err) || c('ex.refused') });
    },
    [c, settle],
  );

  const add = React.useCallback(
    async (choice: { userId: string; endDay: string; reason: string }): Promise<string | null> => {
      if (!adapter) return c('ex.failed', { reason: c('ex.refused') });
      setNotice(null);
      const validUntil = validUntilForEndDay(choice.endDay, zone);
      const plan = planException(choice.userId, rows, Date.now(), activeOrganizationId);
      if (!validUntil) return c('ex.addMissingEnd');
      if (!plan) {
        await settle();
        setNotice(c('ex.conflict'));
        return null;
      }
      if (plan.refusedSystemRow) return c('ex.systemRowEnded');
      try {
        if (plan.replaces) {
          // One request (objectstack#42597): the ended row goes and the new one
          // lands, or neither does and the ended row stays as it was.
          await adapter.batchTransaction(planReAdd(setName, choice.userId, plan.replaces, validUntil, choice.reason));
        } else {
          await adapter.create(GRANT_OBJECT, newExceptionPayload(setName, choice.userId, validUntil, choice.reason));
        }
      } catch (err) {
        const outcome = saveOutcomeMessage(err, t);
        if (outcome) {
          // It may be stored all the same (objectstack#44545): the rows say.
          await settle();
          return outcome;
        }
        if (plan.replaces && !isRowAlreadyGone(err) && !isRowAlreadyThere(err)) {
          return c('ex.reAddRefused', { reason: said(err) || c('ex.refused') });
        }
        return refused(err);
      }
      await settle();
      toast.success(c('ex.added'));
      return null;
    },
    [adapter, c, zone, rows, activeOrganizationId, setName, refused, settle, t],
  );

  const fix = React.useCallback(
    async (row: ExceptionRow, choice: { endDay: string; reason: string }): Promise<string | null> => {
      if (!adapter) return c('ex.failed', { reason: c('ex.refused') });
      setNotice(null);
      const validUntil = validUntilForEndDay(choice.endDay, zone);
      if (!validUntil) return c('ex.addMissingEnd');
      const body: Record<string, unknown> = { valid_until: validUntil };
      if (choice.reason.trim()) body.reason = choice.reason.trim();
      try {
        await adapter.update(GRANT_OBJECT, row.id, body);
      } catch (err) {
        return refused(err);
      }
      await settle();
      toast.success(c('ex.fixed'));
      return null;
    },
    [adapter, c, zone, refused, settle],
  );

  const end = React.useCallback(
    async (row: ExceptionRow): Promise<string | null> => {
      if (!adapter) return c('ex.failed', { reason: c('ex.refused') });
      setNotice(null);
      try {
        await adapter.update(GRANT_OBJECT, row.id, { valid_until: new Date().toISOString() });
      } catch (err) {
        return refused(err);
      }
      await settle();
      toast.success(c('ex.ended', { name: personLabel(people, row.userId) }));
      return null;
    },
    [adapter, c, people, refused, settle],
  );

  /** Anyone whose row is listed already has the set this way: not offered again. */
  const holding = React.useMemo(() => new Set(listed.map((r) => r.userId)), [listed]);

  return (
    <div className="space-y-2" data-testid="permission-set-exceptions">
      <h3 className="text-sm font-medium" data-testid="permission-set-exceptions-title">
        {data ? c('ex.title', { n: count }) : c('ex.titleNoCount')}
      </h3>
      <p className="text-xs text-muted-foreground">{c('ex.hint')}</p>

      {readOnly && readFailure === null && !readDenied && (
        <div
          className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
          data-testid="permission-set-exceptions-read-only"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{c('ex.readOnly')}</span>
        </div>
      )}

      {canAdd && !canEdit && readFailure === null && !readDenied && (
        <div
          className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
          data-testid="permission-set-exceptions-no-edit"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{c('ex.noEdit')}</span>
        </div>
      )}

      {notice && (
        <div
          className="flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
          role="status"
          data-testid="permission-set-exceptions-notice"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {loading && !data ? (
        <div className="space-y-2" role="status" aria-label={c('ex.loading')} data-testid="permission-set-exceptions-loading">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : readDenied ? (
        <div
          className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
          data-testid="permission-set-exceptions-not-shown"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{c('ex.notShown')}</span>
        </div>
      ) : readFailure !== null ? (
        <div
          className="flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
          role="alert"
          data-testid="permission-set-exceptions-read-failed"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{c('ex.readFailed', { reason: readFailure || c('ex.refused') })}</span>
          <Button size="sm" variant="outline" className="h-7" onClick={() => void load()}>
            {c('ex.retry')}
          </Button>
        </div>
      ) : listed.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="permission-set-exceptions-empty">
          {c('ex.none')}
        </p>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-md border sm:block">
            <Table className="text-sm" data-testid="permission-set-exceptions-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{c('ex.person')}</TableHead>
                  <TableHead>{c('ex.until')}</TableHead>
                  <TableHead>{c('ex.reason')}</TableHead>
                  <TableHead>{c('ex.addedBy')}</TableHead>
                  <TableHead className="w-0" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {listed.map((row) => (
                  <TableRow key={row.id} data-testid="permission-set-exception" data-user={row.userId} data-system={row.system || undefined}>
                    <TableCell className="align-top">
                      <div className="font-medium">{personLabel(people, row.userId)}</div>
                      {people.get(row.userId)?.email && people.get(row.userId)?.email !== personLabel(people, row.userId) && (
                        <div className="text-xs text-muted-foreground">{people.get(row.userId)?.email}</div>
                      )}
                    </TableCell>
                    <TableCell className="align-top" data-testid="permission-set-exception-until">
                      <Until row={row} nowMs={nowMs} zone={zone} c={c} />
                    </TableCell>
                    <TableCell className="max-w-[16rem] align-top">
                      {row.reason && !row.system ? row.reason : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className="align-top text-xs text-muted-foreground">
                      <AddedBy row={row} people={people} zone={zone} c={c} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap align-top text-end">
                      <RowActions row={row} canEdit={canEdit} c={c} onFix={() => setDialog({ kind: 'fix', row })} onEnd={() => setDialog({ kind: 'end', row })} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="divide-y rounded-md border sm:hidden" data-testid="permission-set-exceptions-cards">
            {listed.map((row) => (
              <li key={row.id} className="space-y-1.5 px-3 py-3" data-testid="permission-set-exception-card" data-user={row.userId}>
                <div className="font-medium">{personLabel(people, row.userId)}</div>
                <div className="text-sm">
                  <Until row={row} nowMs={nowMs} zone={zone} c={c} />
                </div>
                {row.reason && !row.system && <div className="text-sm">{row.reason}</div>}
                <div className="text-xs text-muted-foreground">
                  <AddedBy row={row} people={people} zone={zone} c={c} inline />
                </div>
                <div className="flex flex-wrap gap-2">
                  <RowActions row={row} canEdit={canEdit} c={c} onFix={() => setDialog({ kind: 'fix', row })} onEnd={() => setDialog({ kind: 'end', row })} />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {data?.truncated && <p className="text-xs text-muted-foreground">{c('ex.truncated', { n: MEMBER_PAGE_SIZE })}</p>}

      {canAdd && data && (
        <div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              // The dialog's day arithmetic reads the clock as of opening it, never during a render.
              setNowMs(Date.now());
              setDialog({ kind: 'add' });
            }}
            data-testid="permission-set-exceptions-add"
          >
            {c('ex.add')}
          </Button>
        </div>
      )}

      {dialog?.kind === 'add' && adapter && (
        <AddExceptionDialog
          setLabel={setLabel}
          highPrivilege={highPrivilege}
          administrator={administrator}
          zone={zone}
          nowMs={nowMs}
          loadCandidates={() => readCandidates(adapter, { organizationId: memberOrganization, holding, unitsRegistered })}
          onAdd={add}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'fix' && (
        <FixExceptionDialog
          name={personLabel(people, dialog.row.userId)}
          reason={dialog.row.reason}
          zone={zone}
          nowMs={nowMs}
          onSave={(choice) => fix(dialog.row, choice)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'end' && (
        <EndExceptionDialog
          name={personLabel(people, dialog.row.userId)}
          setLabel={setLabel}
          onConfirm={() => end(dialog.row)}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

/** The end column: system grants, legacy rows with no end (marked), sets the account was created with (not marked), an end soon (marked), a start later. */
function Until({ row, nowMs, zone, c }: { row: ExceptionRow; nowMs: number; zone: string; c: PermissionSetsC }): React.ReactElement {
  const soon = 'text-amber-700 dark:text-amber-400';
  if (row.system) return <span className="text-muted-foreground">{c('ex.system')}</span>;
  const from =
    statusOf(row, nowMs) === 'scheduled' && row.validFrom !== null ? (
      <span className="me-1 [unicode-bidi:isolate] text-muted-foreground">{c('ex.from', { date: dayOf(row.validFrom, zone) })}</span>
    ) : null;
  if (row.validUntil === null && !isLegacyOpenEnded(row)) {
    return (
      <span className="text-muted-foreground" data-testid="permission-set-exception-account-creation">
        {from}
        {c('ex.atCreation')}
      </span>
    );
  }
  if (row.validUntil === null) {
    return (
      <span className={cn('whitespace-nowrap', soon)} data-testid="permission-set-exception-no-end">
        {from}
        {c('ex.noEnd')}
      </span>
    );
  }
  const left = daysLeft(row, nowMs, zone);
  return (
    <span>
      {from}
      <span className="whitespace-nowrap">{c('ex.untilDate', { date: endDayOf(row.validUntil, zone) })}</span>
      {left !== null && left <= ENDING_SOON_DAYS && (
        <span className={cn('whitespace-nowrap', soon)} data-testid="permission-set-exception-soon">
          {' '}
          {c('ex.left', { count: left })}
        </span>
      )}
    </span>
  );
}

function AddedBy({
  row,
  people,
  zone,
  c,
  inline,
}: {
  row: ExceptionRow;
  people: ReadonlyMap<string, MemberPerson>;
  zone: string;
  c: PermissionSetsC;
  inline?: boolean;
}): React.ReactElement {
  // A platform grant reads as the platform's on every column, even where the
  // reconcile attributed its row to the person whose change triggered it.
  const who = row.grantedBy && !row.system ? personLabel(people, row.grantedBy) : c('ex.systemBy');
  const on = row.createdAt !== null && !Number.isNaN(row.createdAt) ? dayOf(row.createdAt, zone) : null;
  if (inline) return <span>{c('ex.addedByLine', { who: on ? `${who} · ${on}` : who })}</span>;
  return (
    <>
      <div>{who}</div>
      {on && <div className="whitespace-nowrap">{on}</div>}
    </>
  );
}

function RowActions({
  row,
  canEdit,
  c,
  onFix,
  onEnd,
}: {
  row: ExceptionRow;
  canEdit: boolean;
  c: PermissionSetsC;
  onFix: () => void;
  onEnd: () => void;
}): React.ReactElement | null {
  if (row.system) return <span className="text-xs text-muted-foreground">{c('ex.systemKept')}</span>;
  if (!canEdit) return null;
  return (
    <span className="inline-flex gap-2">
      {isLegacyOpenEnded(row) && (
        <Button size="sm" variant="outline" className="h-7" onClick={onFix} data-testid="permission-set-exception-fix">
          {c('ex.fix')}
        </Button>
      )}
      <Button size="sm" variant="outline" className="h-7" onClick={onEnd} data-testid="permission-set-exception-end">
        {c('ex.end')}
      </Button>
    </span>
  );
}

/** The end-day input both dialogs use: a day from today on, in the organization's zone. */
function EndDayInput({
  id,
  value,
  onChange,
  nowMs,
  zone,
}: {
  id: string;
  value: string;
  onChange: (day: string) => void;
  nowMs: number;
  zone: string;
}): React.ReactElement {
  return (
    <Input
      id={id}
      type="date"
      className="h-8 w-44"
      value={value}
      min={dayOf(nowMs, zone)}
      onChange={(e) => onChange(e.target.value)}
      data-testid={id}
    />
  );
}

function AddExceptionDialog({
  setLabel,
  highPrivilege,
  administrator,
  zone,
  nowMs,
  loadCandidates,
  onAdd,
  onClose,
}: {
  setLabel: string;
  highPrivilege: string | null;
  administrator: boolean;
  zone: string;
  nowMs: number;
  loadCandidates: () => Promise<MemberCandidates>;
  onAdd: (choice: { userId: string; endDay: string; reason: string }) => Promise<string | null>;
  onClose: () => void;
}): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  const [candidates, setCandidates] = React.useState<MemberCandidates | null>(null);
  const [candidatesFailed, setCandidatesFailed] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const [userId, setUserId] = React.useState<string | null>(null);
  const [endDay, setEndDay] = React.useState(() => dayOf(nowMs + DEFAULT_EXCEPTION_DAYS * 24 * 60 * 60 * 1000, zone));
  const [reason, setReason] = React.useState('');
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadRef = React.useRef(loadCandidates);
  React.useEffect(() => {
    let cancelled = false;
    loadRef.current().then(
      (answer) => !cancelled && setCandidates(answer),
      (err) => !cancelled && setCandidatesFailed(said(err) || c('ex.refused')),
    );
    return () => {
      cancelled = true;
    };
    // The candidates are read once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = (candidates?.people ?? []).filter((p) => matchesSearch(query, [p.label, p.email]));
  const missing = missingForAdd({ userId, endDay: isPickableEndDay(endDay, nowMs, zone) ? endDay : null, reason });
  const missingText =
    missing === 'person' ? c('ex.addMissingPerson') : missing === 'end' ? c('ex.addMissingEnd') : missing === 'reason' ? c('ex.addMissingReason') : null;

  const submit = async () => {
    setTried(true);
    if (missing !== null || userId === null) return;
    setBusy(true);
    setError(null);
    try {
      const refusal = await onAdd({ userId, endDay, reason });
      if (refusal === null) onClose();
      else setError(refusal);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="permission-set-exceptions-add-dialog">
        <DialogHeader className="px-6 sm:ps-0">
          <DialogTitle>{c('ex.addTitle', { set: setLabel })}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="permission-set-exceptions-add-search">{c('ex.addPerson')}</Label>
            <Input
              id="permission-set-exceptions-add-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={c('ex.addPersonPick')}
              data-testid="permission-set-exceptions-add-search"
            />
            <div className="max-h-48 overflow-auto rounded-md border p-1" role="listbox" aria-label={c('ex.addPerson')}>
              {candidatesFailed !== null ? (
                <p className="p-2 text-sm text-destructive" role="alert">
                  {c('ex.addCandidatesFailed', { reason: candidatesFailed })}
                </p>
              ) : candidates === null ? (
                <p className="flex items-center gap-2 p-2 text-sm text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {c('ex.loading')}
                </p>
              ) : shown.length === 0 ? (
                <p className="p-2 text-sm text-muted-foreground" data-testid="permission-set-exceptions-add-none">
                  {c('ex.addNoCandidates')}
                </p>
              ) : (
                shown.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="option"
                    aria-selected={userId === p.id}
                    onClick={() => setUserId(p.id)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded px-2 py-1.5 text-start text-sm',
                      userId === p.id ? 'bg-primary/10 font-medium hover:bg-primary/15' : 'hover:bg-muted/50',
                    )}
                    data-testid="permission-set-exceptions-add-option"
                    data-user={p.id}
                  >
                    <span className="min-w-0 truncate">{p.label}</span>
                    {p.email && p.email !== p.label && <span className="min-w-0 truncate text-xs text-muted-foreground">{p.email}</span>}
                    {/* The selection reads at a glance: a tint plus a check, never the hover shade alone. */}
                    {userId === p.id && (
                      <Check className="ms-auto h-4 w-4 shrink-0 text-primary" aria-hidden="true" data-testid="permission-set-exceptions-add-option-check" />
                    )}
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="permission-set-exceptions-add-end">{c('ex.addEnd')}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <EndDayInput id="permission-set-exceptions-add-end" value={endDay} onChange={setEndDay} nowMs={nowMs} zone={zone} />
              <span className="text-xs text-muted-foreground">{c('ex.addEndHint')}</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="permission-set-exceptions-add-reason">{c('ex.addReason')}</Label>
            <Input
              id="permission-set-exceptions-add-reason"
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              placeholder={c('ex.addReasonPlaceholder')}
              data-testid="permission-set-exceptions-add-reason"
            />
          </div>

          {highPrivilege && (
            <p
              className="rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
              data-testid="permission-set-exceptions-add-high"
            >
              {c('ex.addHigh', { what: highPrivilege })}
            </p>
          )}
          {administrator && <AdministratorCapabilityNotice />}
          <p className="text-xs text-muted-foreground">{c('ex.addWhere')}</p>

          {tried && missingText && (
            <p className="text-sm text-destructive" role="alert" data-testid="permission-set-exceptions-add-missing">
              {missingText}
            </p>
          )}
          {error && (
            <p className="whitespace-pre-line text-sm text-destructive" role="alert" data-testid="permission-set-exceptions-add-error">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {c('ex.cancel')}
          </Button>
          <Button disabled={busy} onClick={() => void submit()} data-testid="permission-set-exceptions-add-submit">
            {busy && <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" />}
            {c('ex.addSubmit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FixExceptionDialog({
  name,
  reason: initialReason,
  zone,
  nowMs,
  onSave,
  onClose,
}: {
  name: string;
  reason: string;
  zone: string;
  nowMs: number;
  onSave: (choice: { endDay: string; reason: string }) => Promise<string | null>;
  onClose: () => void;
}): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  const [endDay, setEndDay] = React.useState(() => dayOf(nowMs + DEFAULT_EXCEPTION_DAYS * 24 * 60 * 60 * 1000, zone));
  const [reason, setReason] = React.useState(initialReason);
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const endValid = isPickableEndDay(endDay, nowMs, zone);

  const submit = async () => {
    setTried(true);
    if (!endValid) return;
    setBusy(true);
    setError(null);
    try {
      const refusal = await onSave({ endDay, reason: reason === initialReason ? '' : reason });
      if (refusal === null) onClose();
      else setError(refusal);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="permission-set-exceptions-fix-dialog">
        <DialogHeader className="px-6 sm:ps-0">
          <DialogTitle>{c('ex.fixTitle', { name })}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-sm">{c('ex.fixBody')}</p>
          <div className="space-y-1.5">
            <Label htmlFor="permission-set-exceptions-fix-end">{c('ex.fixEnd')}</Label>
            <EndDayInput id="permission-set-exceptions-fix-end" value={endDay} onChange={setEndDay} nowMs={nowMs} zone={zone} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="permission-set-exceptions-fix-reason">{c('ex.fixReason')}</Label>
            <Input
              id="permission-set-exceptions-fix-reason"
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              data-testid="permission-set-exceptions-fix-reason"
            />
          </div>
          {tried && !endValid && (
            <p className="text-sm text-destructive" role="alert" data-testid="permission-set-exceptions-fix-missing">
              {c('ex.addMissingEnd')}
            </p>
          )}
          {error && (
            <p className="text-sm text-destructive" role="alert" data-testid="permission-set-exceptions-fix-error">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {c('ex.cancel')}
          </Button>
          <Button disabled={busy} onClick={() => void submit()} data-testid="permission-set-exceptions-fix-submit">
            {busy && <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" />}
            {c('ex.fixSubmit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EndExceptionDialog({
  name,
  setLabel,
  onConfirm,
  onClose,
}: {
  name: string;
  setLabel: string;
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
}): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent data-testid="permission-set-exceptions-end-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{c('ex.endTitle', { name })}</AlertDialogTitle>
          <AlertDialogDescription>{c('ex.endBody', { name, set: setLabel })}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="permission-set-exceptions-end-error">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{c('ex.cancel')}</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={busy}
            data-testid="permission-set-exceptions-end-confirm"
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
            {busy && <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" />}
            {c('ex.endSubmit')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
