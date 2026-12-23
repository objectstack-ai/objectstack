// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Users on a managed environment (objectui#13330).
 *
 * The environment serves `features.cloudManaged: true` when the cloud's
 * control plane runs it (`isCloudManaged()` server-side; the
 * objectstack-ai/objectstack#25083 ruling, Q1 B and Q3 A). People sign in
 * through the hosting organisation's identity provider, so the platform's own
 * invitation and Create User are refused here. A platform administrator adds
 * them on this page instead, with `sys_user`'s Add User (`add_sso_user`) and
 * Import Users. So the Users list:
 *
 * - says that people are added here, in one line above the list
 *   (`ManagedUsersInviteLine`); a reader the page does not offer Add User is
 *   told who adds them (objectstack#43482);
 * - marks a user who holds no permission set beyond the baseline
 *   (`UnauthorizedUserMarker`), so the admin sees who arrived with nothing
 *   granted yet. No default-set control lives on this page (the ruling).
 *
 * ## "Beyond the baseline", read from the server's rows
 *
 * Every signed-in human holds the baseline: the sets the `everyone` anchor
 * position lists (the platform's `member_default` and the defaults the
 * environment accepted). A user holds something BEYOND it when either is true,
 * for a grant active now (`valid_from` / `valid_until`, half-open, the window
 * the server enforces):
 *
 * - a `sys_user_permission_set` row of theirs names a set the anchor does not
 *   list;
 * - a `sys_user_position` row of theirs names a position, other than an anchor,
 *   whose registry definition lists such a set.
 *
 * A position grants only the sets its definition lists: a set that merely
 * shares the position's name is not granted (the position-name fold is
 * retired, objectstack-ai/objectstack#24757), so it says nothing here.
 *
 * These are the reads the permission set's Assigned Users section makes
 * (`AssignedUsersSection`), asked by user instead of by set, batched: every
 * marker the list draws asks for its user, and one read per object answers a
 * whole page of them.
 *
 * ⛔ Unknown is never said as "not authorized". A refused read, a page of grant
 * rows the server reports as longer than one read, or a position the registry
 * does not define all leave the user unmarked.
 *
 * ## The roster state the host reports (objectstack#41302)
 *
 * The hosting cloud reconciles its organization roster into the environment
 * and reports, per person, one of two roster states through the
 * environment-user host seam (`readRosterStates`, plugin-auth): the
 * invitation lapsed (「邀请已失效」), or the person was removed from the
 * hosting organization (「已移出组织 · 已停用」). The list reads them
 * through `POST /api/v1/auth/admin/roster-states`, one read per page of rows
 * (`RosterStateLoader`), and draws the state as a badge beside the name in
 * place of the 「未授权」 marker (`ManagedUserRowMarkers`). The row actions
 * that answer each state (Resend Invitation, Reactivate (Resend Invitation))
 * are `sys_user`'s own metadata actions.
 *
 * ⛔ A state that cannot be read is no state, never 「已移出组织」: a refused
 * or failed read, an answer that is not the expected shape, and a value
 * outside the two names all leave the row drawn as it is with no host.
 *
 * @module
 */

import * as React from 'react';
import { Badge } from '@object-ui/components';
import { useCapabilityGate, usePredicateScope } from '@object-ui/react';
import { Info } from 'lucide-react';
import { listToolbarDrawsAction } from '../utils/managedByEmptyState.js';

/** The object whose list carries the line and the marker. */
export const MANAGED_USERS_OBJECT = 'sys_user';

/** Is this a managed environment, as `/auth/config` serves it? Absent ⇒ no. */
export function isManagedEnvironment(features: { cloudManaged?: unknown } | null | undefined): boolean {
  return features?.cloudManaged === true;
}

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** The `sys_user` action that adds one person on a managed environment. */
const ADD_USER_ACTION = 'add_sso_user';

/**
 * The one line above the Users list that says people are added on this page.
 *
 * `actions` is the list's own actions, the ones its toolbar is given. Whether
 * Add User is offered is the toolbar's verdict on them
 * (`listToolbarDrawsAction`), never a second statement of the action's rule
 * here: a reader without the button is told who adds people, not to do it.
 */
export function ManagedUsersInviteLine({ t, actions }: { t: Translate; actions: readonly unknown[] | null | undefined }) {
  const mayInvoke = useCapabilityGate();
  const predicateScope = usePredicateScope();
  const offersAddUser = listToolbarDrawsAction(
    actions?.filter((action) => (action as { name?: unknown } | null)?.name === ADD_USER_ACTION),
    mayInvoke,
    predicateScope,
  );
  return (
    <div
      className="flex items-start gap-2 border-b bg-muted/30 px-3 sm:px-4 py-2 text-sm text-muted-foreground"
      data-testid="managed-users-invite-line"
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0">
        {offersAddUser
          ? t('console.objectView.managedUsers.inviteLine', {
              defaultValue:
                'Managed from the cloud: add people here, on this page. Users marked “Not authorized” have only basic access; give them a permission set or a position.',
            })
          : t('console.objectView.managedUsers.inviteLineNoAdd', {
              defaultValue:
                'Managed from the cloud: a platform administrator adds people on this page. Users marked “Not authorized” have only basic access; give them a permission set or a position.',
            })}
      </p>
    </div>
  );
}

// ─── The grant read ──────────────────────────────────────────────────────────

/** The slice of a `DataSource` the read uses. */
export interface UserGrantReadSource {
  find(resource: string, params?: Record<string, unknown>): Promise<unknown>;
}

/**
 * The slice of the metadata store the read uses. `ensureType` answers `[]` on a
 * failed read; a held position then has no definition, which leaves its user
 * unknown.
 */
export interface PositionRegistrySource {
  ensureType(type: string): Promise<unknown[]>;
}

/** The audience anchors: implicit memberships every user holds. */
const ANCHOR_POSITIONS = new Set(['everyone', 'guest']);
/** The anchor whose sets ARE the baseline every signed-in human holds. */
const BASELINE_ANCHOR = 'everyone';

/** How many users one batch asks about; with this, one read stays well under its row cap. */
const USERS_PER_READ = 50;
/** How many rows one read asks for; a longer answer leaves its users unknown. */
const ROWS_PER_READ = 1000;

/** What the read says of one user. */
export type UserGrantState = 'beyond-baseline' | 'baseline-only' | 'unknown';

function rowsOf(res: unknown): Record<string, unknown>[] {
  if (Array.isArray(res)) return res as Record<string, unknown>[];
  const data = (res as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
}

/** Did the server hold more rows than this answer carries? */
function truncatedAnswer(res: unknown, rows: readonly unknown[]): boolean {
  const r = (Array.isArray(res) ? null : res) as { hasMore?: unknown; total?: unknown } | null;
  if (r?.hasMore === true) return true;
  if (typeof r?.total === 'number' && r.total > rows.length) return true;
  return rows.length >= ROWS_PER_READ;
}

function instant(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const ms = new Date(value as string | number).getTime();
  return Number.isFinite(ms) ? ms : NaN;
}

/**
 * Is a grant row active at `now`? Half-open `[valid_from, valid_until)`, an
 * absent bound open. A bound that does not parse reads as active: the marker
 * says "nothing granted", and a row of uncertain standing is not nothing.
 */
export function isGrantActive(row: Record<string, unknown>, now: number): boolean {
  const from = instant(row.valid_from);
  const until = instant(row.valid_until);
  if (from !== null && !Number.isNaN(from) && from > now) return false;
  if (until !== null && !Number.isNaN(until) && until <= now) return false;
  return true;
}

/**
 * What each of `userIds` holds, beyond the baseline or not. Rejects when any
 * read is refused; the caller then leaves every one of them unmarked.
 */
export async function readUserGrantStates(
  source: UserGrantReadSource,
  registry: PositionRegistrySource,
  userIds: readonly string[],
  now: number = Date.now(),
): Promise<Map<string, UserGrantState>> {
  const out = new Map<string, UserGrantState>();
  if (userIds.length === 0) return out;

  // The registry: which sets the anchor lists, and which sets each position lists.
  const positions = await registry.ensureType('position');
  const setsByPosition = new Map<string, readonly unknown[]>();
  for (const raw of positions) {
    const p = raw as { name?: unknown; permissionSets?: unknown } | null;
    if (typeof p?.name !== 'string' || !p.name) continue;
    setsByPosition.set(p.name, Array.isArray(p.permissionSets) ? p.permissionSets : []);
  }
  const baseline = new Set((setsByPosition.get(BASELINE_ANCHOR) ?? []).filter((s): s is string => typeof s === 'string'));
  const beyondBaseline = (set: unknown) => typeof set === 'string' && set !== '' && !baseline.has(set);

  const [grantsRes, assignmentsRes] = await Promise.all([
    source.find('sys_user_permission_set', { $filter: { user_id: { $in: [...userIds] } }, $top: ROWS_PER_READ }),
    source.find('sys_user_position', { $filter: { user_id: { $in: [...userIds] } }, $top: ROWS_PER_READ }),
  ]);
  const grants = rowsOf(grantsRes);
  const assignments = rowsOf(assignmentsRes);

  const beyond = new Set<string>();
  const uncertain = new Set<string>();
  for (const g of grants) {
    const uid = g?.user_id;
    if (uid === undefined || uid === null || uid === '') continue;
    if (!isGrantActive(g, now)) continue;
    if (beyondBaseline(g.permission_set)) beyond.add(String(uid));
  }
  for (const a of assignments) {
    const uid = a?.user_id;
    const position = a?.position;
    if (uid === undefined || uid === null || uid === '' || typeof position !== 'string') continue;
    if (ANCHOR_POSITIONS.has(position) || !isGrantActive(a, now)) continue;
    const sets = setsByPosition.get(position);
    if (sets?.some(beyondBaseline)) beyond.add(String(uid));
    else if (sets === undefined) uncertain.add(String(uid));
  }

  // A page longer than one read may hold a row of any user it did not return.
  const truncated = truncatedAnswer(grantsRes, grants) || truncatedAnswer(assignmentsRes, assignments);
  for (const id of userIds) {
    if (beyond.has(id)) out.set(id, 'beyond-baseline');
    else if (truncated || uncertain.has(id)) out.set(id, 'unknown');
    else out.set(id, 'baseline-only');
  }
  return out;
}

// ─── The batching loader the markers share ──────────────────────────────────

/**
 * One per Users list: every marker asks it for its user, and it answers a
 * page's worth of them with one read per object. Lives outside React state so
 * no correctness rests on a memoised identity (AGENTS.md #10).
 */
export class UserGrantLoader {
  private readonly states = new Map<string, UserGrantState>();
  private readonly pending = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private scheduled = false;

  constructor(
    private readonly source: UserGrantReadSource,
    private readonly registry: PositionRegistrySource,
  ) {}

  /** What is known of `userId` now; `undefined` while it is being read. */
  state(userId: string): UserGrantState | undefined {
    return this.states.get(userId);
  }

  /** Ask for `userId`; a user already read or in flight is not asked twice. */
  request(userId: string): void {
    if (!userId || this.states.has(userId) || this.pending.has(userId)) return;
    this.pending.add(userId);
    if (this.scheduled) return;
    this.scheduled = true;
    // One macrotask: every marker a render commits has asked by then.
    setTimeout(() => {
      this.scheduled = false;
      void this.flush();
    }, 0);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private async flush(): Promise<void> {
    const ids = [...this.pending];
    this.pending.clear();
    for (let i = 0; i < ids.length; i += USERS_PER_READ) {
      const batch = ids.slice(i, i + USERS_PER_READ);
      try {
        const states = await readUserGrantStates(this.source, this.registry, batch);
        for (const id of batch) this.states.set(id, states.get(id) ?? 'unknown');
      } catch {
        for (const id of batch) this.states.set(id, 'unknown');
      }
      for (const listener of this.listeners) listener();
    }
  }
}

/** The 「未授权」 marker beside one user's name; draws nothing unless the read says baseline only. */
export function UnauthorizedUserMarker({
  loader,
  userId,
  t,
}: {
  loader: UserGrantLoader;
  userId: string;
  t: Translate;
}) {
  React.useEffect(() => {
    loader.request(userId);
  }, [loader, userId]);
  const state = React.useSyncExternalStore(
    loader.subscribe,
    () => loader.state(userId),
    () => undefined,
  );
  if (state !== 'baseline-only') return null;
  return (
    <Badge
      variant="outline"
      className="shrink-0 border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
      title={t('console.objectView.managedUsers.unauthorizedHint', {
        defaultValue:
          'Holds no permission set beyond the baseline every signed-in member has. Give them a permission set or a position.',
      })}
      data-testid="managed-users-unauthorized"
    >
      {t('console.objectView.managedUsers.unauthorized', { defaultValue: 'Not authorized' })}
    </Badge>
  );
}

// ─── The roster state the host reports (objectstack#41302) ──────────────────

/** The two roster states a host reports; anything else reads as `none`. */
export type UserRosterState = 'invitation_lapsed' | 'removed_from_organization' | 'none';

/** The door the loader reads, one page of ids per call. */
export const ROSTER_STATES_PATH = '/api/v1/auth/admin/roster-states';

/** The door's ceiling on ids per call. */
const ROSTER_IDS_PER_READ = 500;

/** Reads the states of a batch of ids: the door's `data.states`, or a rejection. */
export type RosterStateRead = (userIds: readonly string[]) => Promise<unknown>;

/**
 * The read through the console's authenticated fetch. Rejects on a non-2xx
 * answer, so the loader leaves the batch with no state.
 */
export function rosterStateReadVia(
  authFetch: (url: string, init?: RequestInit) => Promise<Response>,
  baseUrl: string,
): RosterStateRead {
  return async (userIds) => {
    const res = await authFetch(`${baseUrl}${ROSTER_STATES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userIds }),
    });
    if (!res.ok) throw new Error(`roster-states answered ${res.status}`);
    const body = (await res.json()) as { data?: { states?: unknown } } | null;
    return body?.data?.states;
  };
}

/**
 * Each id's state from one answer. ⛔ Only an entry whose `state` is one of
 * the two names counts; a non-object answer, an entry of any other shape and
 * an unknown name are all `none`.
 */
export function rosterStatesFrom(answer: unknown, userIds: readonly string[]): Map<string, UserRosterState> {
  const out = new Map<string, UserRosterState>();
  const entries = answer && typeof answer === 'object' && !Array.isArray(answer) ? (answer as Record<string, unknown>) : {};
  for (const id of userIds) {
    let state: unknown;
    try {
      const entry = Object.prototype.hasOwnProperty.call(entries, id) ? entries[id] : undefined;
      state = entry && typeof entry === 'object' ? (entry as { state?: unknown }).state : undefined;
    } catch {
      state = undefined;
    }
    out.set(id, state === 'invitation_lapsed' || state === 'removed_from_organization' ? state : 'none');
  }
  return out;
}

/**
 * Is the row deactivated? A list answers the stored boolean as `true` (the
 * memory driver) or as `1` (a SQL store), like the host reads it.
 */
export function isDeactivatedRow(row: Record<string, unknown>): boolean {
  const v = row.banned;
  return v === true || v === 1 || v === '1' || v === 'true';
}

/**
 * One per Users list, like `UserGrantLoader`: every row's marker asks it for
 * its user, and one read answers a page of them. A failed read leaves its
 * batch `none`.
 */
export class RosterStateLoader {
  private readonly states = new Map<string, UserRosterState>();
  private readonly pending = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private scheduled = false;

  constructor(private readonly read: RosterStateRead) {}

  /** What is known of `userId` now; `undefined` while it is being read. */
  state(userId: string): UserRosterState | undefined {
    return this.states.get(userId);
  }

  /** Ask for `userId`; a user already read or in flight is not asked twice. */
  request(userId: string): void {
    if (!userId || this.states.has(userId) || this.pending.has(userId)) return;
    this.pending.add(userId);
    if (this.scheduled) return;
    this.scheduled = true;
    setTimeout(() => {
      this.scheduled = false;
      void this.flush();
    }, 0);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private async flush(): Promise<void> {
    const ids = [...this.pending];
    this.pending.clear();
    for (let i = 0; i < ids.length; i += ROSTER_IDS_PER_READ) {
      const batch = ids.slice(i, i + ROSTER_IDS_PER_READ);
      let states: Map<string, UserRosterState>;
      try {
        states = rosterStatesFrom(await this.read(batch), batch);
      } catch {
        states = rosterStatesFrom(undefined, batch);
      }
      for (const id of batch) this.states.set(id, states.get(id) ?? 'none');
      for (const listener of this.listeners) listener();
    }
  }
}

/**
 * The badge words for a state; `null` for `none`. 「已移出组织 · 已停用」 is
 * drawn only on a row that really is deactivated: the host keeps reporting
 * `removed_from_organization` after a reactivation until the new invitation
 * is accepted, and on the last-admin exception it leaves active, and neither
 * row should read as removed with a hint to reactivate it.
 */
export function rosterStateBadge(
  state: UserRosterState | undefined,
  banned: boolean,
  t: Translate,
): { label: string; hint: string } | null {
  if (state === 'invitation_lapsed') {
    return {
      label: t('console.objectView.managedUsers.invitationLapsed', { defaultValue: 'Invitation lapsed' }),
      hint: t('console.objectView.managedUsers.invitationLapsedHint', {
        defaultValue:
          'The invitation to the hosting organization was cancelled, declined or expired. Resend it from the row menu, or remove this person.',
      }),
    };
  }
  if (state === 'removed_from_organization' && banned) {
    return {
      label: t('console.objectView.managedUsers.removedDeactivated', { defaultValue: 'Removed from organization · Deactivated' }),
      hint: t('console.objectView.managedUsers.removedHint', {
        defaultValue:
          'No longer a member of the hosting organization. Reactivating them from the row menu sends a new invitation.',
      }),
    };
  }
  return null;
}

/**
 * The markers beside one user's name on a managed environment: the host's
 * roster state when it reports one, else the 「未授权」 marker. While the
 * state is being read, nothing is drawn for it.
 */
export function ManagedUserRowMarkers({
  grantLoader,
  rosterLoader,
  row,
  t,
}: {
  grantLoader: UserGrantLoader;
  rosterLoader: RosterStateLoader | undefined;
  row: Record<string, unknown>;
  t: Translate;
}) {
  const userId = String(row.id ?? row._id ?? '');
  React.useEffect(() => {
    rosterLoader?.request(userId);
  }, [rosterLoader, userId]);
  const subscribe = React.useCallback(
    (listener: () => void) => (rosterLoader ? rosterLoader.subscribe(listener) : () => {}),
    [rosterLoader],
  );
  const state = React.useSyncExternalStore(
    subscribe,
    () => rosterLoader?.state(userId),
    () => undefined,
  );
  const badge = rosterStateBadge(state, isDeactivatedRow(row), t);
  if (!badge) return <UnauthorizedUserMarker loader={grantLoader} userId={userId} t={t} />;
  return (
    <Badge
      variant="outline"
      className="shrink-0 border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
      title={badge.hint}
      data-testid="managed-users-roster-state"
      data-roster-state={state}
    >
      {badge.label}
    </Badge>
  );
}
