/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * PositionHoldersSection — who holds a position, on the Setup catalog's
 * position page (objectui#7611, ADR-0131 D3/D4).
 *
 * The position's DEFINITION is the registry's and is edited above this section
 * by whoever may author it. Holding a position is something else: an
 * assignment, a `sys_user_position` row of the caller's own organization,
 * which names the position BY NAME (`position` stores the machine name). So
 * this section is an ordinary data page over that object — the same reads and
 * writes the generic assignment page makes — and the server decides who may
 * add or remove a holder, under every posture: its object CRUD step asks the
 * caller's grant on `sys_user_position`, and its delegated-administration gate
 * may refuse a holder of that grant as well. The section reads the first half
 * (objectui#12082): ADD and REMOVE are offered only where that grant is held,
 * so a caller who may read the holders but not write them sees the list
 * alone. Reaching Setup is not that grant — see the gate in the component.
 *
 * The shape follows `AssignedUsersSection` (a permission set's holders):
 * people first, add through `RecordPickerDialog`, remove per row. The server
 * judges the name against the security catalog (objectstack's
 * `position-catalog-refusal`, ADR-0131 stage 2a): any position the registry
 * serves is assignable, a registry-only one included, and a name the catalog
 * does not resolve is refused. A refusal is shown in the server's own words,
 * which this page must not paper over.
 *
 * objectui#13337 — Remove asks first and names the person; nothing is sent
 * until the admin confirms. The picker offers the members of the active
 * organization only: the users its `sys_member` rows name, read from the
 * server when the picker opens and handed to the picker as its hard filter.
 * The server already refuses an assignment whose user holds no `sys_member`
 * row in the row's organization (objectstack's
 * `grant-holder-membership-refusal`), so a non-member offered here could only
 * be refused. Where that refusal judges nothing — no active organization (the
 * row is stored with none) or a composition that registers no `sys_member` —
 * the picker keeps its whole list, as the server does.
 *
 * Either way it leaves out the people who already hold the position
 * (objectstack#39439, the shape `AssignedUsersSection` follows): Add skips a
 * holder, so offering one offered a pick that does nothing. The picker's title
 * says they are not listed, and when every member already holds the position
 * it stays shut and says so.
 *
 * ## A position outside a delegated scope (objectstack#35393, ADR-0090 D6/D12)
 *
 * The rule `AssignedUsersSection` gives a permission set (objectstack#34741),
 * read off the same `my-delegable-scope` report: where it names delegated
 * scopes and the position is not among its `assignablePositions`, the server's
 * delegated-administration gate refuses every Add of the position
 * (`DELEGATION_SCOPE_VIOLATION`), so Add is not offered. The holders are still
 * listed ({@link outsideDelegatedPositionScope}). Remove is judged row by row on
 * the report's `removableAssignments`: the gate admits a removal in a
 * switched-off business unit of the scope too, where nothing may be given, and
 * refuses one outside it ({@link reportedRemoval}). A server that does not serve
 * that list leaves Remove where Add is. No report (in flight,
 * not served, or failed), a tenant-level administrator and a caller holding no
 * delegated scope keep the controls as the affordance gate draws them; the
 * server decides. No client copy of the server's rule beyond that list.
 */

import * as React from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  buttonVariants,
} from '@object-ui/components';
import { useAuth } from '@object-ui/auth';
import { resolveAffordance, type SchemaLike } from '@object-ui/core';
import { RecordPickerDialog } from '@object-ui/fields';
import { useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { extractWriteErrorMessage, useAdapter, useMetadata } from '@object-ui/react';
import { AlertCircle, Loader2, Plus, UserCheck, X } from 'lucide-react';
import { membershipOrganization, readOrganizationMemberIds, type MemberFilter } from './organization-members.js';
import { useDelegableScope } from './AssignedUsersSection.js';
import { reportedRemoval } from '../setup/positions/members/delegatedRemoval.js';
import { outsideDelegatedPositionScope } from '../setup/positions/members/membersModel.js';

export interface PositionHoldersSectionProps {
  /** The position's machine name. */
  name: string;
}

interface HolderRow {
  /** The `sys_user_position` row — the assignment this page removes. */
  assignmentId: string;
  userId: string;
  label: string;
  email: string;
  /** The business unit the assignment names, or `null`: a removal is judged on it. */
  businessUnitId: string | null;
}

/** The assignment object, and the column that names the position. */
const USER_POSITION_OBJECT = 'sys_user_position';
const USER_POSITION_NAME_FIELD = 'position';

/** Rows of a `find()` answer, read as `QueryResult` declares them (`data`). */
const asArray = (res: any): any[] => (Array.isArray(res) ? res : res?.data ?? []);

const personLabel = (u: any): string =>
  u?.full_name || u?.name || u?.display_name || u?.email || String(u?.id ?? '');

/**
 * objectstack#27410 — the picker shows what a holder row shows: the person's
 * name and, beside it, their email, so two people of one name can be told
 * apart before either is granted the position. `name` is the field `sys_user`
 * declares as its `nameField`, and `email` is its login identity. The picker
 * draws only the columns the caller may read (`RecordPickerDialog`'s own read
 * rule), so for a caller who may not read `email` the name column stands alone.
 */
const PICKER_NAME_FIELD = 'name';
const PICKER_EMAIL_FIELD = 'email';

/**
 * The add picker's hard filter: the organization's members who do not hold the
 * position yet, or — where the server judges no membership — everyone but the
 * holders (`$nin`). `undefined` when there is nothing to leave out.
 */
type PickerFilter = MemberFilter | { id: { $nin: string[] } };

/**
 * The server's own sentence out of a refused call, or `''` when it gave none.
 * Read through `@object-ui/react`'s shared reader, the one place the adapters'
 * error shapes are told apart (AGENTS #1), as `AssignedUsersSection` reads it:
 * the ObjectStack client puts the sentence on `message` and the parsed body on
 * `details`, and sets neither `body` nor `error` on the error.
 */
const refusalSentence = (err: unknown): string => extractWriteErrorMessage(err) ?? '';

/**
 * The section's words, from the Console packs (`setupAssignments.holders.*`,
 * beside the Position holders page's own `setupAssignments.positions*`), so a
 * reader gets them in the language the console serves: Traditional Chinese
 * included, which a built-in Simplified table chosen by a `zh` test served
 * as Simplified (objectstack#39833). Each key carries its English default, as
 * the Position holders page's keys do, for a host that mounts no
 * `I18nProvider`.
 */
function useCopy() {
  const { t } = useObjectTranslation();
  return React.useMemo(
    () => ({
      title: t('setupAssignments.holders.title', { defaultValue: 'Position holders' }),
      add: t('setupAssignments.holders.add', { defaultValue: 'Add holder' }),
      remove: t('setupAssignments.holders.remove', { defaultValue: 'Remove' }),
      empty: t('setupAssignments.holders.empty', { defaultValue: 'Nobody holds this position yet.' }),
      loading: t('common.loading', { defaultValue: 'Loading…' }),
      pickTitle: t('setupAssignments.holders.pickTitle', {
        defaultValue:
          'Select organization members to assign this position to (people who already hold it are not listed)',
      }),
      nameColumn: t('setupAssignments.holders.nameColumn', { defaultValue: 'Name' }),
      emailColumn: t('setupAssignments.holders.emailColumn', { defaultValue: 'Email' }),
      noMembers: t('setupAssignments.holders.noMembers', {
        defaultValue: 'This organization has no members to assign yet.',
      }),
      allMembersHold: t('setupAssignments.holders.allMembersHold', {
        defaultValue: 'Every member of this organization already holds this position.',
      }),
      membersFailed: t('setupAssignments.holders.membersFailed', {
        defaultValue: 'Could not read the members of this organization.',
      }),
      removeTitle: (who: string) => t('setupAssignments.holders.removeTitle', {
        defaultValue: 'Remove {{name}} from this position?',
        name: who,
      }),
      removeBody: (who: string) => t('setupAssignments.holders.removeBody', {
        defaultValue:
          '{{name}} will no longer hold this position or the permission sets it distributes. You can add them again later.',
        name: who,
      }),
      cancel: t('common.cancel', { defaultValue: 'Cancel' }),
      addFailed: t('setupAssignments.holders.addFailed', { defaultValue: 'Failed to assign. Please try again.' }),
      removeFailed: t('setupAssignments.holders.removeFailed', { defaultValue: 'Failed to remove. Please try again.' }),
      loadFailed: t('setupAssignments.holders.loadFailed', {
        defaultValue: 'Could not read the holders of this position.',
      }),
    }),
    [t],
  );
}

/**
 * Does the caller's delegable-scope report put `position` outside what it may
 * assign (module doc)? Shared with the position page's Members tab, which
 * owns it now.
 */
export { outsideDelegatedPositionScope };

export function PositionHoldersSection({ name }: PositionHoldersSectionProps): React.ReactElement {
  const adapter = useAdapter() as any;
  const c = useCopy();
  const [rows, setRows] = React.useState<HolderRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /**
   * The holders read failed (objectui#12706). A refused read is not an empty
   * list: while this is set, the section says the read failed, in the server's
   * words, and draws neither a count nor "Nobody holds this position yet." —
   * the empty copy follows only a read that succeeded. `said` is the server's
   * sentence, `''` when it gave none.
   */
  const [readFailure, setReadFailure] = React.useState<{ said: string } | null>(null);
  /** The holder whose Remove is being confirmed, or `null` while no confirm is open. */
  const [pendingRemove, setPendingRemove] = React.useState<HolderRow | null>(null);
  /**
   * The picker's hard filter: the active organization's members who do not
   * hold the position yet, by user id, or — where the server judges no
   * membership (see the module note) — everyone but the holders
   * ({@link PickerFilter}). Read when the picker opens, so a member added or
   * removed since is counted.
   */
  const [memberFilter, setMemberFilter] = React.useState<PickerFilter | undefined>(undefined);
  const [openingPicker, setOpeningPicker] = React.useState(false);
  const auth = useAuth();
  const activeOrganizationId = auth.activeOrganization?.id ?? null;
  const delegable = useDelegableScope(auth.describeDelegableScope, activeOrganizationId);
  /** The position is outside what the server reports the caller may assign (module doc). */
  const outsideScope = outsideDelegatedPositionScope(delegable, name);

  /**
   * May the caller add or remove a holder? Each is a write of a
   * {@link USER_POSITION_OBJECT} row, so each reads its row of the
   * affordance-to-grant map (`resolveAffordance` in `@object-ui/core`), asked
   * of that object with its schema as the registry serves it: ADD creates a
   * junction row under the position, the `relatedNew` row a related list's Add
   * existing reads; REMOVE deletes one, the `relatedRowDelete` row a related
   * list row's Delete reads.
   *
   * Setup's own gate is not this one. The Setup app asks `setup.access`, and
   * a caller can hold it while the server refuses their write of an assignment
   * row at its object CRUD step. So a closed row withholds its affordance: the
   * Add button and the picker it feeds, each row's Remove. With no permission
   * provider every grant reads open, as before. objectstack's shipped
   * organization administrator set (and its `_no_bypass` variant) holds both
   * rows open — it creates and removes assignment rows, never edits them (that
   * repo's pin `organization_admin creates and removes assignment rows, never
   * edits them — both variants`) — so it is offered Add and Remove; what it may
   * create or remove is bounded on the server by the delegated-administration
   * gate — and where its report puts the position outside what the caller may
   * assign, Add is not offered (`outsideScope`), and a row's Remove follows
   * what the report says may be taken away (module doc).
   */
  const { objects } = useMetadata();
  const perms = usePermissions();
  const holdingSource = {
    objectSchema: ((objects ?? []).find((o) => (o as { name?: unknown } | null)?.name === USER_POSITION_OBJECT) ??
      null) as SchemaLike | null,
    objectName: USER_POSITION_OBJECT,
    perms,
  };
  const canAdd = !outsideScope && resolveAffordance('relatedNew', holdingSource).allowed;
  const mayDeleteRows = resolveAffordance('relatedRowDelete', holdingSource).allowed;
  const canRemove = (row: HolderRow): boolean =>
    mayDeleteRows &&
    (reportedRemoval(delegable, { position: name, businessUnitId: row.businessUnitId }) ?? !outsideScope);
  const memberOrganization = membershipOrganization(activeOrganizationId, objects);
  /**
   * `sys_user` as the registry serves it, read from the metadata this section
   * already holds: the picker's name column resolves each person's title by it.
   */
  const userSchema = ((objects ?? []).find((o) => (o as { name?: unknown } | null)?.name === 'sys_user') ??
    null) as Record<string, unknown> | null;

  const load = React.useCallback(async () => {
    if (!adapter) return;
    setLoading(true);
    try {
      const assignments = asArray(
        await adapter.find(USER_POSITION_OBJECT, {
          $filter: { [USER_POSITION_NAME_FIELD]: name },
          $top: 1000,
        }),
      );
      const userIds = [...new Set(assignments.map((a: any) => a?.user_id).filter(Boolean).map(String))];
      const users = userIds.length
        ? asArray(await adapter.find('sys_user', { $filter: { id: { $in: userIds } }, $top: 1000 }))
        : [];
      const byId = new Map(users.map((u: any) => [String(u.id), u]));
      setRows(
        assignments
          .filter((a: any) => a?.id != null && a?.user_id != null)
          .map((a: any) => {
            const u = byId.get(String(a.user_id));
            return {
              assignmentId: String(a.id),
              userId: String(a.user_id),
              label: u ? personLabel(u) : String(a.user_id),
              email: u?.email ?? '',
              businessUnitId: a.business_unit_id ? String(a.business_unit_id) : null,
            };
          }),
      );
      setReadFailure(null);
    } catch (err) {
      setRows([]);
      setReadFailure({ said: refusalSentence(err) });
    } finally {
      setLoading(false);
    }
  }, [adapter, name]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const held = React.useMemo(() => new Set(rows.map((r) => r.userId)), [rows]);

  const addHolders = React.useCallback(
    async (records: any[]) => {
      setBusy(true);
      setError(null);
      try {
        for (const u of records || []) {
          const uid = u?.id != null ? String(u.id) : null;
          if (!uid || held.has(uid)) continue;
          // By NAME: the assignment names the catalog item (ADR-0131 D4).
          await adapter.create(USER_POSITION_OBJECT, { user_id: uid, [USER_POSITION_NAME_FIELD]: name });
        }
        await load();
      } catch (err) {
        setError(refusalSentence(err) || c.addFailed);
      } finally {
        setBusy(false);
        setPickerOpen(false);
      }
    },
    [adapter, name, held, load, c],
  );

  /**
   * Open the picker over the active organization's members. The user ids are
   * the server's `sys_member` rows of that organization, every page of them
   * (`readOrganizationMemberIds`, shared with `AssignedUsersSection`); a
   * refused read is said in the server's words and the picker stays shut,
   * since its list would otherwise offer people the server will refuse.
   */
  const openPicker = React.useCallback(async () => {
    setError(null);
    // The picker offers only people who do not hold the position yet: a
    // holder is one the add skips, so listing them offered a pick that does
    // nothing.
    const holders = [...held];
    if (!memberOrganization) {
      setMemberFilter(holders.length > 0 ? { id: { $nin: holders } } : undefined);
      setPickerOpen(true);
      return;
    }
    setOpeningPicker(true);
    try {
      const ids = await readOrganizationMemberIds(adapter, memberOrganization);
      if (ids.length === 0) {
        setError(c.noMembers);
        return;
      }
      const offered = ids.filter((id) => !held.has(id));
      if (offered.length === 0) {
        setError(c.allMembersHold);
        return;
      }
      setMemberFilter({ id: { $in: offered } });
      setPickerOpen(true);
    } catch (err) {
      setError(refusalSentence(err) || c.membersFailed);
    } finally {
      setOpeningPicker(false);
    }
  }, [adapter, memberOrganization, held, c]);

  const removeHolder = React.useCallback(
    async (assignmentId: string) => {
      setError(null);
      try {
        await adapter.delete(USER_POSITION_OBJECT, assignmentId);
        await load();
      } catch (err) {
        setError(refusalSentence(err) || c.removeFailed);
      }
    },
    [adapter, load, c],
  );

  return (
    <div className="mt-6 rounded-md border" data-testid="position-holders">
      <div className="flex items-center justify-between px-4 py-3 border-b">
        <div className="flex items-center gap-2 text-sm font-medium">
          <UserCheck className="h-4 w-4 text-muted-foreground" />
          <span>{c.title}</span>
          {!loading && !readFailure && (
            <span className="text-xs text-muted-foreground font-normal">{rows.length}</span>
          )}
        </div>
        {canAdd && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy || openingPicker || !adapter}
            onClick={() => void openPicker()}
            className="gap-1 h-8 text-xs"
          >
            {busy || openingPicker ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            {c.add}
          </Button>
        )}
      </div>
      <div className="px-4 py-3">
        {error && (
          <div
            className="mb-3 flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
            role="alert"
          >
            <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {c.loading}
          </div>
        ) : readFailure ? (
          <div
            className="flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
            role="alert"
            data-testid="position-holders-read-failed"
          >
            <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>{readFailure.said || c.loadFailed}</span>
          </div>
        ) : rows.length === 0 ? (
          <div className="text-xs text-muted-foreground italic py-2">{c.empty}</div>
        ) : (
          <ul className="divide-y rounded-md border">
            {rows.map((r) => (
              <li key={r.assignmentId} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm truncate">{r.label}</div>
                  {r.email && r.email !== r.label && (
                    <div className="text-xs text-muted-foreground truncate">{r.email}</div>
                  )}
                </div>
                {canRemove(r) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setError(null);
                      setPendingRemove(r);
                    }}
                    aria-label={c.remove}
                    title={c.remove}
                    className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive shrink-0"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {adapter && canAdd && (
        <RecordPickerDialog
          open={pickerOpen}
          onOpenChange={(o: boolean) => setPickerOpen(o)}
          multiple
          dataSource={adapter}
          objectName="sys_user"
          objectSchema={userSchema}
          columns={[
            { field: PICKER_NAME_FIELD, label: c.nameColumn },
            { field: PICKER_EMAIL_FIELD, label: c.emailColumn },
          ]}
          title={c.pickTitle}
          baseFilter={memberFilter}
          onSelect={() => {}}
          onSelectRecords={(records: any[]) => void addHolders(records)}
        />
      )}
      <AlertDialog
        open={pendingRemove !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRemove(null);
        }}
      >
        <AlertDialogContent data-testid="position-holder-remove-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{c.removeTitle(pendingRemove?.label ?? '')}</AlertDialogTitle>
            <AlertDialogDescription>{c.removeBody(pendingRemove?.label ?? '')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="position-holder-remove-cancel">{c.cancel}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              data-testid="position-holder-remove-confirm"
              onClick={() => {
                const target = pendingRemove;
                setPendingRemove(null);
                if (target) void removeHolder(target.assignmentId);
              }}
            >
              {c.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default PositionHoldersSection;
