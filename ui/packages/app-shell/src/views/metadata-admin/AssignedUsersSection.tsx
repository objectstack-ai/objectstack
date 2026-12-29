/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * AssignedUsersSection — "Manage Assignments" for a permission set.
 *
 * The admin's mental model is "who holds this role / AI seat" — so this is a
 * people-first list (name + email + remove), not a raw junction table. It reads
 * `sys_user_permission_set` for the set, resolves each `user_id` to a real
 * person, and lets the admin remove a direct grant. It adds no holder: it
 * links Setup's Usage tab for the set instead (objectstack#43085, below).
 *
 * ## By name, against the registry (objectui#7611, ADR-0131 D3/D4/D10)
 *
 * The set is addressed by its machine NAME throughout, and no
 * `sys_permission_set` row is read or written:
 *
 *  - direct grants are the `sys_user_permission_set` rows whose `permission_set`
 *    column names the set — the by-name column the platform's grant readers
 *    key on (a grant with no name grants nothing through them);
 *  - REMOVE deletes the direct grant's own row, by its id;
 *  - the positions that distribute the set are the registry's `position`
 *    definitions whose `permissionSets` list names it (ADR-0131 D4 — the
 *    binding is part of the position's definition), read through the console's
 *    metadata store, never `sys_position_permission_set` / `sys_position` rows.
 *
 * ## A name more than one package holds (objectstack#32537, ADR-0150 D4/D8)
 *
 * A permission set is identified by `(package, name)`. Where the host lists
 * more than one holder of the name it passes the one this section is for
 * ({@link AssignedUsersSectionProps.holding}); the reads are the same, and
 * each grant and position is kept when the resolver reads it as this holder's
 * (`permission-set-holder.ts`: a grant by its `permission_set_package`, a
 * position from the package that declared it). The Setup link names that
 * holder's package. A position whose declaring package holds no set of the
 * name is judged by that package's dependencies on the server, which this
 * section does not read; it is listed. With one holder the host passes none,
 * and every request and row is as before.
 *
 * Permission-set-agnostic: every role gets the same UI, and the AI seat
 * (`ai_seat`) is just one of them.
 *
 * ## No Add: a new grant needs an end date and a reason (objectstack#43085)
 *
 * Since objectstack#42648 the grant door refuses a new `sys_user_permission_set`
 * row that carries no `valid_until` or no `reason`. This section's Add sent
 * neither and had no field for them, so every Add it made was refused. Setup's
 * Usage tab for the set (`PersonalExceptionsSection`) is the door that asks for
 * both. So, under the list, this section draws the `SetupAssignmentsLink` that
 * Studio's area draws, and it offers no Add, no picker and no "click Add"
 * sentence. It is mounted only where no metadata area host is
 * (`PermissionMatrixEditor`); Setup and Studio both mount one, and there the
 * editor draws the link alone.
 *
 * ## Who may remove a holder (objectui#12082); Remove asks first (objectui#13408)
 *
 * REMOVE is offered only where the caller holds the grant the server asks of
 * them, on the grant object itself — see {@link GRANT_OBJECT} and the gate in
 * the component. Listing the holders asks only to read, so a caller who may
 * read but not write the grants sees the list with no Remove. The same shape
 * as `PositionHoldersSection` (objectui#13337): Remove on a direct grant opens
 * a confirm that names the person; nothing is sent until the admin confirms,
 * and Cancel writes nothing.
 *
 * ## A set outside a delegated scope (objectstack#34741, ADR-0090 D6/D12)
 *
 * The server's delegated-administration gate decides every grant write, and
 * this section only reflects what the server reports of the caller's own
 * authority: `my-delegable-scope`, read through
 * `useAuth().describeDelegableScope` as the invite dialog reads it. Where that
 * report names delegated scopes and the set is in none of their
 * `assignablePermissionSets`, the gate refuses every Remove of the set
 * (`DELEGATION_SCOPE_VIOLATION`), so no row offers one
 * ({@link outsideDelegatedScope}). Nothing else is judged here — no
 * business-unit subtree, no package holder, no containment: a set the report
 * allowlists keeps Remove, and a write the gate still refuses is refused by
 * the server, in its own words.
 *
 * Every other report keeps Remove as the affordance gate above draws it: none
 * yet (read in flight), none at all (no runtime serves it, or the read
 * failed), a tenant-level administrator (`isTenantAdmin`), and a caller
 * holding no delegated scope — which is how the report draws an organization
 * administrator. The report does not tell an organization administrator who
 * also holds a delegated scope from a delegate, so such a caller is read as
 * the delegate its scopes describe.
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
import { useAuth, type DelegableScope } from '@object-ui/auth';
import { resolveAffordance, type SchemaLike } from '@object-ui/core';
import { usePermissions } from '@object-ui/permissions';
import { extractWriteErrorMessage, useAdapter, useMetadata } from '@object-ui/react';
import { X, Users, Loader2, AlertCircle } from 'lucide-react';
import { useMetadataLocale } from './i18n.js';
import { isZhLocale } from './schema-field-label.js';
import { useInRouterContext } from 'react-router-dom';
import { SetupAssignmentsLink } from './SetupAssignmentsLink.js';
import {
  holderPackageOf,
  holdingPackage,
  positionReach,
  storedGrantHolders,
  type PermissionSetHolding,
} from './permission-set-holder.js';

/** The object a permission set's direct grants are rows of: REMOVE deletes one. */
const GRANT_OBJECT = 'sys_user_permission_set';

export interface AssignedUsersSectionProps {
  /** The permission set's machine name (e.g. `ai_seat`, `admin_full_access`). */
  permissionSetName: string;
  /**
   * Called after each successful read of the holders with how many people the
   * section lists (direct grants and holders via a position, one per person)
   * and the set that read was for — a read still in flight when the set
   * changes reports the set it read, never the one now shown. Not called when
   * the read fails: a failed read is not "held by nobody" (objectui#12706).
   * The permission-set editor uses it to retire the clone notice once the copy
   * is held (objectui#13272).
   */
  onHoldersRead?: (count: number, permissionSetName: string) => void;
  /**
   * objectstack#32537 — which holder of the name this section is for, where the
   * host lists more than one (module doc). Omitted, the set is the name's one
   * holder, addressed by the name alone. Read by its value, so a host may pass
   * a new object each render.
   */
  holding?: PermissionSetHolding;
}

interface AssignedRow {
  /** Junction row id for DIRECT grants; position-held rows are not removable here. */
  grantId: string | null;
  userId: string;
  name: string;
  email: string;
  /**
   * How the user holds the set: a direct grant, or via one or more positions.
   * A position carries its machine name and, where its registry definition
   * has one, its label (objectui#13477).
   */
  via: Array<{ kind: 'direct' } | { kind: 'position'; position: string; label?: string }>;
}

/**
 * Minimal locale-aware copy (zh vs everything-else) — keeps the surface in the user's language.
 *
 * The empty state is `empty` alone: it names no button, since the section
 * offers no Add (objectstack#43085, module doc).
 */
function useCopy() {
  const zh = isZhLocale(useMetadataLocale());
  return React.useMemo(
    () =>
      zh
        ? {
            title: '已分配用户',
            remove: '移除',
            empty: '还没有分配任何用户。',
            loading: '加载中…',
            removeTitle: (who: string) => `将 ${who} 从此权限集移除？`,
            removeBody: (who: string) =>
              `${who} 将不再直接持有此权限集；分配它的岗位仍会授予它。之后可以重新添加。`,
            cancel: '取消',
            removeFailed: '移除失败,请重试。',
            loadFailed: '无法读取已分配用户。',
            countOf: (n: number) => n + ' 人',
            direct: '直授',
            viaPosition: (p: string) => '经岗位 ' + p,
            everyoneNote: '所有登录成员都持有此权限集。',
            positionHeldHint: '经岗位持有 — 在岗位的指派中移除。',
            unresolvedTitle: '未归属的授权',
            unresolvedNote:
              '多个包持有此名称，而这些授权未指明其中任何一个包，因此不授予任何权限。请移除后，在要授予的持有者下重新添加。',
            overCountNote:
              '此列表包含经某些岗位持有的人：这些岗位所属的包也持有此名称，服务端可能将其读作该包的权限集。列表因此可能多计，但不会少计持有此权限集的人。',
          }
        : {
            title: 'Assigned Users',
            remove: 'Remove',
            empty: 'No users assigned yet.',
            loading: 'Loading…',
            removeTitle: (who: string) => `Remove ${who} from this permission set?`,
            removeBody: (who: string) =>
              `${who} will no longer hold this permission set directly; a position that distributes it still grants it. You can add them again later.`,
            cancel: 'Cancel',
            removeFailed: 'Failed to remove. Please try again.',
            loadFailed: 'Could not read the users assigned to this set.',
            countOf: (n: number) => String(n),
            direct: 'direct',
            viaPosition: (p: string) => 'via position ' + p,
            everyoneNote: 'Every signed-in member holds this set.',
            positionHeldHint: 'Held via a position — remove it on the position’s assignments.',
            unresolvedTitle: 'Unresolved grants',
            unresolvedNote:
              'More than one package holds this name, and these grants name none of them, so they grant nothing. Remove them and add the user again under the holder you mean.',
            overCountNote:
              'This list includes people who hold a position whose package also holds this name; the server may read that position as the package’s set instead. So the list may count more people than hold this set, never fewer.',
          },
    [zh],
  );
}

/**
 * objectstack#32807 — a grant row's own id, or `null` when the row was read
 * with none (a field-trimmed read, a host's fake): such a row has nothing for
 * Remove to delete, so it is shown without one — ⛔ never keyed or deleted as
 * the string `"undefined"`.
 */
function grantIdOf(grant: { id?: unknown } | null | undefined): string | null {
  const id = grant?.id;
  if (typeof id === 'number' && Number.isFinite(id)) return String(id);
  return typeof id === 'string' && id.trim() !== '' ? id : null;
}

/**
 * The rows of a `find()` answer, read as `QueryResult` declares them.
 *
 * `QueryResult` (`@object-ui/types`) declares exactly one rows member: `data`.
 * This reader used to try `records` and `items` FIRST and only then `data`
 * (objectui#5945) — two spellings the contract does not define, tried ahead of
 * the one it does. Measured across this repo, nothing produces either at this
 * seam: `ObjectStackAdapter.normalizeQueryResult` maps the server's `records`
 * envelope to `data` before returning, and `items` has no producer at all.
 * Accepting them anyway is AGENTS.md #0.1 — a tolerant reader that would let a
 * non-conforming producer (a raw SDK client handed in where a `DataSource`
 * belongs) keep working, so the wrong shape is never rejected anywhere and
 * becomes a second de-facto contract. Do not add spellings back: fix the
 * producer.
 *
 * The bare-array arm stays because it is LIVE — fakes at this seam answer with
 * a plain array (see `AssignedUsersSection.test.tsx`).
 */
const asArray = (res: any): any[] =>
  Array.isArray(res) ? res : res?.data ?? [];

/**
 * The server's own sentence out of a refused call, or `''` when it gave none.
 * Read through `@object-ui/react`'s shared reader, the one place the adapters'
 * error shapes are told apart (AGENTS #1), rather than a chain of guessed keys
 * here: the ObjectStack client puts the sentence on `message` and the parsed
 * body on `details`, and sets neither `body` nor `error` on the error.
 */
const refusalSentence = (err: unknown): string => extractWriteErrorMessage(err) ?? '';

const personLabel = (u: any): string =>
  u?.full_name || u?.name || u?.display_name || u?.email || String(u?.id ?? '');

/** The audience anchors: implicit memberships, noted rather than enumerated. */
const ANCHOR_POSITIONS = new Set(['everyone', 'guest']);

/**
 * The positions whose DEFINITION distributes `setName` — its `permissionSets`
 * list names the set (ADR-0131 D4; `PositionSchema.permissionSets`). Given a
 * `holding`, only those whose reference the resolver reads as that holder's
 * set, or judges by the declaring package's dependencies (`positionReach`).
 */
export function positionsDistributing(
  positions: readonly unknown[],
  setName: string,
  holding?: PermissionSetHolding,
): string[] {
  const out: string[] = [];
  for (const raw of positions) {
    const p = raw as { name?: unknown; permissionSets?: unknown } | null;
    if (typeof p?.name !== 'string' || !p.name) continue;
    if (!Array.isArray(p.permissionSets) || !p.permissionSets.includes(setName)) continue;
    if (holding) {
      const reach = positionReach(raw, holding.holders);
      if (reach !== 'closure' && !reach.includes(holding.packageId)) continue;
    }
    out.push(p.name);
  }
  return out;
}

/**
 * objectstack#32774 — of {@link positionsDistributing}'s positions for a
 * `holding`, those listed although the server may read them as another
 * holder's set: a position served under a package that holds the name, kept
 * for this holder as the environment's reference (an override of it would be,
 * the shipped position is not — `positionReach`), or one judged by its
 * package's dependencies. The section lists them so it never says fewer
 * people than hold the set, and says that it may say more.
 */
export function positionsMaybeOtherHolders(
  positions: readonly unknown[],
  setName: string,
  holding: PermissionSetHolding,
): string[] {
  const out: string[] = [];
  for (const raw of positions) {
    const p = raw as { name?: unknown; permissionSets?: unknown } | null;
    if (typeof p?.name !== 'string' || !p.name) continue;
    if (!Array.isArray(p.permissionSets) || !p.permissionSets.includes(setName)) continue;
    const reach = positionReach(raw, holding.holders);
    if (reach === 'closure' || (reach.length > 1 && reach.includes(holding.packageId) && reach[0] !== holding.packageId)) {
      out.push(p.name);
    }
  }
  return out;
}

/**
 * The labels of the registry's `position` definitions, by name — the list
 * {@link positionsDistributing} reads, which `/meta/position` serves in the
 * caller's language (objectui#13477). A definition with no label has no entry,
 * so its chip shows the name, as `CitedItemChip` in `AccessExplainPanel` does.
 */
function positionLabels(positions: readonly unknown[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of positions) {
    const p = raw as { name?: unknown; label?: unknown } | null;
    if (typeof p?.name !== 'string' || typeof p.label !== 'string' || !p.label.trim()) continue;
    out.set(p.name, p.label);
  }
  return out;
}

/**
 * Does the caller's delegable-scope report put `setName` outside every
 * delegated scope it holds (module doc)? Read off the report alone: `true`
 * only where it names delegated scopes and none of them lists the set among
 * its `assignablePermissionSets`. No report, a tenant-level administrator and
 * a caller holding no delegated scope answer `false` — the server decides.
 */
export function outsideDelegatedScope(report: DelegableScope | null | undefined, setName: string): boolean {
  if (!report || report.isTenantAdmin || report.scopes.length === 0) return false;
  return !report.scopes.some((scope) => scope.assignablePermissionSets.includes(setName));
}

/**
 * The caller's delegable-scope report, or `null` while it is read, where no
 * runtime serves it, and where the read fails. Read again when the active
 * organization changes, the organization the server resolves the report in,
 * and a report read for another organization is never answered. The reader is
 * held in a ref, never keyed on its identity (ui AGENTS.md #10). Also read by
 * `PositionHoldersSection` (objectstack#35393), against the same report.
 */
export function useDelegableScope(
  describe: (() => Promise<DelegableScope | null>) | undefined,
  organizationId: string | null,
): DelegableScope | null {
  const describeRef = React.useRef(describe);
  React.useEffect(() => {
    describeRef.current = describe;
  });
  const [read, setRead] = React.useState<{ organizationId: string | null; report: DelegableScope | null } | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    describeRef.current?.().then(
      (report) => {
        if (!cancelled) setRead({ organizationId, report });
      },
      () => {
        /* no report: the controls stay as the affordance gate draws them, and the server decides */
      },
    );
    return () => {
      cancelled = true;
    };
  }, [organizationId]);
  return read !== null && read.organizationId === organizationId ? read.report : null;
}

export function AssignedUsersSection({ permissionSetName, onHoldersRead, holding: holdingProp }: AssignedUsersSectionProps) {
  const adapter = useAdapter() as any;
  // The holding by its value: `load` re-keys when the holder changes, never
  // when a host rebuilds the same holding.
  const holdingValue = holdingProp ? JSON.stringify([holdingProp.packageId, holdingProp.holders]) : '';
  const holding = React.useMemo<PermissionSetHolding | undefined>(() => {
    if (!holdingValue) return undefined;
    const [packageId, holders] = JSON.parse(holdingValue) as [PermissionSetHolding['packageId'], PermissionSetHolding['holders']];
    return { packageId, holders };
  }, [holdingValue]);
  // Read through a ref so a host's inline callback does not re-key `load`.
  const onHoldersReadRef = React.useRef(onHoldersRead);
  onHoldersReadRef.current = onHoldersRead;
  const c = useCopy();

  const metadataStore = useMetadata();
  // Read through a ref: the store's context value is rebuilt whenever any
  // cached type settles, and AGENTS.md #10 forbids keying `load` on it.
  const metadataStoreRef = React.useRef(metadataStore);
  metadataStoreRef.current = metadataStore;
  const [rows, setRows] = React.useState<AssignedRow[]>([]);
  const [everyoneBound, setEveryoneBound] = React.useState(false);
  /**
   * objectstack#32774 — direct grants the resolver reads as no holder's
   * (`storedGrantHolders` is empty: a grant naming no package, or one that
   * holds no set of the name, under a name more than one package holds). They
   * grant nothing, so they are not this holder's rows and are not counted;
   * they are shown apart, for the administrator to remove. Always empty with
   * no holding.
   */
  const [unresolved, setUnresolved] = React.useState<AssignedRow[]>([]);
  /** Some listed position may be another holder's set on the server (`positionsMaybeOtherHolders`). */
  const [mayOverCount, setMayOverCount] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  /**
   * The holders read failed (objectui#12706). A refused read is not an empty
   * list: while this is set, the section says the read failed, in the server's
   * words as `PositionHoldersSection` does, and draws neither a count nor the
   * empty copy. `said` is the server's sentence, `''` when it gave none.
   */
  const [readFailure, setReadFailure] = React.useState<{ said: string } | null>(null);
  /** The direct grant whose Remove is being confirmed, or `null` while no confirm is open. */
  const [pendingRemove, setPendingRemove] = React.useState<AssignedRow | null>(null);
  const auth = useAuth();
  const activeOrganizationId = auth.activeOrganization?.id ?? null;
  const delegable = useDelegableScope(auth.describeDelegableScope, activeOrganizationId);
  /** The set is outside every delegated scope the server reports the caller holding (module doc). */
  const outsideScope = outsideDelegatedScope(delegable, permissionSetName);

  /**
   * May the caller remove a holder? Removing deletes a {@link GRANT_OBJECT}
   * row, so it reads its row of the affordance-to-grant map
   * (`resolveAffordance` in `@object-ui/core`), asked of that object with its
   * schema as the registry serves it: the `relatedRowDelete` row a related
   * list row's Delete reads.
   *
   * Setup's own gate is not this one. The Setup app asks `setup.access`, and
   * a caller can hold it while the server refuses their write of a grant row
   * at its object CRUD step. So a closed row withholds each row's Remove. With
   * no permission provider every grant reads open, as before. objectstack's
   * shipped organization administrator set (and its `_no_bypass` variant)
   * holds the row open — it creates and removes grant rows, never edits them
   * (that repo's pin `organization_admin creates and removes assignment rows,
   * never edits them — both variants`) — so it is offered Remove; what it may
   * remove is bounded on the server by the delegated-administration gate — and
   * where its report puts the set outside every delegated scope the caller
   * holds, Remove is not offered (`outsideScope`, module doc).
   */
  const perms = usePermissions();
  const grantSource = {
    objectSchema: ((metadataStore.objects ?? []).find((o) => (o as { name?: unknown } | null)?.name === GRANT_OBJECT) ??
      null) as SchemaLike | null,
    objectName: GRANT_OBJECT,
    perms,
  };
  const canRemove = !outsideScope && resolveAffordance('relatedRowDelete', grantSource).allowed;

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      // Direct grants, by the set's NAME — under more than one holder, the
      // ones the resolver reads as this holder's (module doc).
      const allGrants = asArray(
        await adapter.find(GRANT_OBJECT, { $filter: { permission_set: permissionSetName }, $top: 500 }),
      );
      const reachOf = (g: { permission_set_package?: unknown } | null) =>
        holding ? storedGrantHolders(holderPackageOf(g?.permission_set_package), holding.holders) : null;
      const grants = allGrants.filter((g: { permission_set_package?: unknown } | null) => {
        const reach = reachOf(g);
        return reach === null || reach.includes(holding!.packageId);
      });
      const unresolvedGrants = allGrants.filter((g: { permission_set_package?: unknown } | null) => {
        const reach = reachOf(g);
        return reach !== null && reach.length === 0;
      });

      // Effective holders = direct grants ∪ holders of every position that
      // distributes the set (objectui#2382). In the ADR-0090 model positions
      // are THE distribution channel — a direct-grants-only list told the
      // admin "0 users" for any normally-administered set.
      let positionNames: string[] = [];
      let labelByPosition = new Map<string, string>();
      let boundEveryone = false;
      let overCount = false;
      try {
        const positions = await metadataStoreRef.current.ensureType('position');
        labelByPosition = positionLabels(positions);
        const names = positionsDistributing(positions, permissionSetName, holding);
        overCount =
          !!holding &&
          positionsMaybeOtherHolders(positions, permissionSetName, holding).some((n) => !ANCHOR_POSITIONS.has(n));
        // The audience anchors are implicit memberships — `everyone` is every
        // signed-in member; enumerating them as rows would be noise. Surface
        // a note instead and expand only the explicit positions.
        boundEveryone = names.includes('everyone');
        positionNames = names.filter((n) => !ANCHOR_POSITIONS.has(n));
      } catch {
        /* position expansion is additive — direct grants still render */
      }

      const assignments = positionNames.length
        ? asArray(
            await adapter.find('sys_user_position', { $filter: { position: { $in: positionNames } }, $top: 1000 }),
          )
        : [];

      const viaByUser = new Map<string, AssignedRow['via']>();
      const grantIdByUser = new Map<string, string | null>();
      for (const g of grants) {
        if (!g?.user_id) continue;
        const uid = String(g.user_id);
        // objectstack#32807 — a grant read with no `id` has no row to delete:
        // it never displaces a removable grant of the same user.
        const id = grantIdOf(g);
        if (id !== null || !grantIdByUser.has(uid)) grantIdByUser.set(uid, id);
        viaByUser.set(uid, [...(viaByUser.get(uid) ?? []), { kind: 'direct' as const }]);
      }
      for (const a of assignments) {
        if (!a?.user_id || !a?.position) continue;
        const uid = String(a.user_id);
        const position = String(a.position);
        // One tag for each position, however many departments the person holds it in (objectstack#44073).
        if (viaByUser.get(uid)?.some((v) => v.kind === 'position' && v.position === position)) continue;
        viaByUser.set(uid, [
          ...(viaByUser.get(uid) ?? []),
          { kind: 'position' as const, position, label: labelByPosition.get(position) },
        ]);
      }

      const userIds = [...viaByUser.keys()];
      const unresolvedIds = unresolvedGrants
        .map((g: { user_id?: unknown } | null) => (g?.user_id ? String(g.user_id) : ''))
        .filter((uid: string) => uid !== '');
      const readIds = [...userIds, ...unresolvedIds.filter((uid: string) => !viaByUser.has(uid))].filter(
        (uid, i, all) => all.indexOf(uid) === i,
      );
      const users = readIds.length
        ? asArray(await adapter.find('sys_user', { $filter: { id: { $in: readIds } }, $top: 1000 }))
        : [];
      const byId = new Map(users.map((u: any) => [String(u.id), u]));
      setRows(
        userIds.map((uid) => {
          const u = byId.get(uid);
          return {
            grantId: grantIdByUser.get(uid) ?? null,
            userId: uid,
            name: u ? personLabel(u) : uid,
            email: u?.email ?? '',
            via: viaByUser.get(uid) ?? [],
          };
        }),
      );
      setUnresolved(
        unresolvedGrants
          .filter((g: { user_id?: unknown } | null) => !!g?.user_id)
          .map((g: { id?: unknown; user_id?: unknown }) => {
            const uid = String(g.user_id);
            const u = byId.get(uid);
            return {
              grantId: grantIdOf(g),
              userId: uid,
              name: u ? personLabel(u) : uid,
              email: u?.email ?? '',
              via: [{ kind: 'direct' as const }],
            };
          }),
      );
      setMayOverCount(overCount);
      setEveryoneBound(boundEveryone);
      setReadFailure(null);
      onHoldersReadRef.current?.(userIds.length, permissionSetName);
    } catch (err) {
      setRows([]);
      setUnresolved([]);
      setMayOverCount(false);
      setEveryoneBound(false);
      setReadFailure({ said: refusalSentence(err) });
    } finally {
      setLoading(false);
    }
  }, [adapter, permissionSetName, holding]);

  React.useEffect(() => {
    void load();
  }, [load]);

  /** The holder the Setup link opens on, named only where the name alone does not address it. */
  const addressing = holdingPackage(holding);
  /**
   * The Setup link is a router link, so it is drawn only inside a router: the
   * console always mounts one, and a host with no router has no Setup to
   * open.
   */
  const inRouter = useInRouterContext();

  const removeUser = React.useCallback(
    async (grantId: string) => {
      setError(null);
      try {
        await adapter.delete(GRANT_OBJECT, grantId);
        await load();
      } catch (err) {
        // The row stays, and the refusal is said in the server's words
        // (objectui#12706).
        setError(refusalSentence(err) || c.removeFailed);
      }
    },
    [adapter, load, c],
  );

  return (
    <div className="px-4 py-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Users className="h-4 w-4 text-muted-foreground" />
          <span>{c.title}</span>
          {!loading && !readFailure && (
            <span className="text-xs text-muted-foreground font-normal">{c.countOf(rows.length)}</span>
          )}
        </div>
      </div>

      {error && (
        <div
          className="mb-3 flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
          role="alert"
        >
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!loading && readFailure && (
        <div
          className="mb-3 flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
          role="alert"
          data-testid="assigned-users-read-failed"
        >
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{readFailure.said || c.loadFailed}</span>
        </div>
      )}

      {everyoneBound && (
        <div className="mb-3 flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <Users className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{c.everyoneNote}</span>
        </div>
      )}

      {!loading && !readFailure && mayOverCount && (
        <div
          className="mb-3 flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
          data-testid="assigned-users-over-count"
        >
          <Users className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{c.overCountNote}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground py-3">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {c.loading}
        </div>
      ) : readFailure ? null : rows.length === 0 ? (
        !everyoneBound && (
          <div className="text-xs text-muted-foreground italic py-3">
            {c.empty}
          </div>
        )
      ) : (
        <ul className="divide-y rounded-md border">
          {rows.map((r) => (
            <li key={r.userId} className="flex items-center gap-3 px-3 py-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-medium shrink-0">
                {(r.name || '?').slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-sm truncate">{r.name}</span>
                  {r.via.map((v, i) => {
                    // A position reads by its label, with its name on `title`;
                    // with no label the name is the text (objectui#13477).
                    const shown = v.kind === 'position' ? v.label ?? v.position : '';
                    return (
                      <span
                        key={i}
                        className="shrink-0 rounded border bg-muted/40 px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground"
                        title={v.kind === 'position' && shown !== v.position ? v.position : undefined}
                      >
                        {v.kind === 'direct' ? c.direct : c.viaPosition(shown)}
                      </span>
                    );
                  })}
                </div>
                {r.email && r.email !== r.name && (
                  <div className="text-xs text-muted-foreground truncate">{r.email}</div>
                )}
              </div>
              {r.grantId ? (
                // A direct grant: removable only where the delete grant on
                // the grant object is held (`canRemove`, above).
                canRemove && (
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
                )
              ) : r.via.some((v) => v.kind === 'position') ? (
                // No removable grant, and a position holds the set: the hint
                // says where to remove it. objectstack#32868 — whatever the
                // direct grant's shape: one read with no `id`
                // (objectstack#32807) has no Remove, so beside a position the
                // row still says the position holds the set.
                <span className="shrink-0 text-[10px] text-muted-foreground/70" title={c.positionHeldHint}>
                  —
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {!loading && !readFailure && unresolved.length > 0 && (
        <div className="mt-4" data-testid="assigned-users-unresolved">
          <div className="mb-1 flex items-center gap-2 text-sm font-medium">
            <AlertCircle className="h-4 w-4 text-muted-foreground" />
            <span>{c.unresolvedTitle}</span>
          </div>
          <p className="mb-2 text-xs text-muted-foreground">{c.unresolvedNote}</p>
          <ul className="divide-y rounded-md border">
            {unresolved.map((r) => (
              <li key={r.grantId ?? r.userId} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <span className="text-sm truncate">{r.name}</span>
                  {r.email && r.email !== r.name && (
                    <div className="text-xs text-muted-foreground truncate">{r.email}</div>
                  )}
                </div>
                {/* objectstack#32807 — a grant read with no `id` has no row to delete: no Remove. */}
                {canRemove && r.grantId && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setError(null);
                      setPendingRemove(r);
                    }}
                    aria-label={c.remove}
                    title={c.remove}
                    data-testid={`assigned-users-unresolved-remove-${r.userId}`}
                    className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive shrink-0"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* objectstack#43085 — a new holder is added in Setup, which asks for the
          grant's end date and reason (module doc). */}
      {inRouter && <SetupAssignmentsLink kind="permission" name={permissionSetName} holderPackage={addressing} />}
      <AlertDialog
        open={pendingRemove !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRemove(null);
        }}
      >
        <AlertDialogContent data-testid="assigned-user-remove-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{c.removeTitle(pendingRemove?.name ?? '')}</AlertDialogTitle>
            <AlertDialogDescription>{c.removeBody(pendingRemove?.name ?? '')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="assigned-user-remove-cancel">{c.cancel}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              data-testid="assigned-user-remove-confirm"
              onClick={() => {
                const target = pendingRemove;
                setPendingRemove(null);
                if (target?.grantId) void removeUser(target.grantId);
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

export default AssignedUsersSection;
