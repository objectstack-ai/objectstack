// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The host seam for environment users: a host (the cloud, on a hosted
 * environment) is told when a person is added, deactivated, reactivated or,
 * while still pending, removed, so it can forward an invitation or cancel
 * one. See `pending-sso-users.ts` for the add and remove halves and
 * `admin-ban-endpoints.ts` for the deactivate / reactivate half. Each door
 * calls the host once: a host that must not lose a call (an unreachable
 * mail relay, an outage of its own) queues and retries it on its side.
 *
 * Two kinds of host failure are told apart:
 *
 *  - a **typed refusal** ({@link EnvironmentUserHostRefusal}: an organization
 *    owner or admin who cannot be removed from the environment side (`409`),
 *    or the developer organization's member cap (`403`
 *    `DEVELOPER_ORGANIZATION_MEMBER_LIMIT_REACHED`)) is the host saying the
 *    operation must not happen. Deactivation and reactivation ask the host
 *    BEFORE their write, so a refusal leaves the row as it was; an add asks
 *    after its write and undoes that one person. The door answers with the
 *    host's own status, code and sentence.
 *  - any other throw (the host is unreachable, times out, fails) is logged at
 *    `warn`. On a deactivation it refuses the deactivation (`503`, nothing
 *    written): only the host can say whether the person is an organization
 *    owner or admin, whom ruling 5 keeps out of reach from the environment
 *    side. On a removal it refuses the removal (`503`, nothing removed): the
 *    door calls the host once and keeps no record to ask again from. On an
 *    add or a reactivation it never undoes or blocks the operation: the
 *    answer carries `host: { notified: false, reason: 'host_failed' }`.
 *
 * A host may also **accept a deactivation as deferred**: `userDeactivated`
 * resolves `{ deferred: true }` when the host took the deactivation but
 * delivers it to the organization later (it cannot reach it now, and queues
 * it). The deactivation goes ahead; the answer carries `host: { notified:
 * true, deferred: true }`, and the ban door adds `outcome: 'host_deferred'`
 * to its `data` so the administrator is told the sync is still owed. A host
 * defers only after it has itself settled that the person is not one it
 * would refuse (an organization owner or admin, ruling 5): the door cannot
 * check that once the answer is deferred. Only that exact value
 * defers: any other value a member resolves is read as a plain answer, and
 * only `userDeactivated` is read for it (on a removal it stands in for, its
 * value is not read).
 *
 * The host is never called inside a database transaction: each door calls it
 * outside its unit of work.
 */

import { PLATFORM_IDP_PROVIDER_ID } from './implicit-account-linking.js';

/** What a host is told about one person. */
export interface EnvironmentUserEvent {
  userId: string;
  email: string;
  name: string;
  /** The row's `sys_user.source` when the event fired (`idp_pending` for an added person). */
  source: string | null;
  /** The administrator who acted: the session's user. */
  actorId: string;
  /**
   * The administrator at the keyboard when the session is an impersonation
   * (`session.impersonatedBy`, read from the session, never the request);
   * absent otherwise. The host attributes the operation to this person.
   * A session minted by a host's own sign-in handoff carries no record of
   * who entered through it: the host that minted it attributes those.
   */
  impersonatedBy?: string;
  /**
   * The administrator's cloud user id: the `account_id` of their linked
   * `objectstack-cloud` account, read from `sys_account` on every call and
   * never from the request. Absent when they hold no such link (a
   * self-hosted deployment, or a local administrator).
   */
  actorCloudUserId?: string;
  /**
   * ISO-8601 time the host was called: after the person was written for an
   * add, before the ban or unban is written for a deactivation or
   * reactivation.
   */
  occurredAt: string;
}

/**
 * What `userDeactivated` may resolve to instead of nothing: the host accepted
 * the deactivation but delivers it to the organization later (it queued it).
 * The deactivation goes ahead, and the door tells the administrator the sync
 * is still owed (`data.outcome: 'host_deferred'` on `admin/ban-user`).
 *
 * ⛔ A host resolves it only after it has itself settled that the person is
 * not one it would refuse — an organization owner or admin, whom ruling 5
 * keeps out of reach from the environment side. A host that cannot settle
 * that throws instead (the door then refuses with `503`, nothing written):
 * once the answer is deferred the door writes the ban, and nothing after it
 * asks again.
 */
export interface EnvironmentUserDeactivationDeferred {
  deferred: true;
}

/**
 * The host's side of the seam. `userAdded` is called after the person is
 * written; `userDeactivated`, `userReactivated` and `userRemoved` before the
 * ban, unban or removal is written. A member that throws
 * {@link EnvironmentUserHostRefusal} refuses the operation. Any other throw
 * refuses a deactivation or a removal (`503`) and is reported on the answer
 * for an add or a reactivation, which it never undoes or blocks.
 * `userDeactivated` may resolve {@link EnvironmentUserDeactivationDeferred}
 * when it accepted the deactivation but delivers it later.
 */
export interface EnvironmentUserHost {
  /** A person was added (or re-added while still pending) to this environment. */
  userAdded(event: EnvironmentUserEvent): void | Promise<void>;
  /**
   * A person was deactivated (`admin/ban-user`). Resolve
   * `{ deferred: true }` when the deactivation is accepted but reaches the
   * organization later; the door then says so. Defer only after settling,
   * on the host's own side, that the person is not an organization owner or
   * admin it would refuse (ruling 5): a deferred answer lets the ban through,
   * and the door cannot check that itself. Unable to settle it, throw.
   */
  userDeactivated(
    event: EnvironmentUserEvent,
  ): void | EnvironmentUserDeactivationDeferred | Promise<void | EnvironmentUserDeactivationDeferred>;
  /** A person was reactivated (`admin/unban-user`). */
  userReactivated(event: EnvironmentUserEvent): void | Promise<void>;
  /**
   * A pending person was removed (`admin/remove-sso-user`): cancel their
   * invitation. Optional: a host without it is called on `userDeactivated`
   * for the pending person instead, which the hosting rulings make the same
   * thing ("deleting or deactivating a pending row cancels its cloud
   * invitation"). A host should implement it.
   */
  userRemoved?(event: EnvironmentUserEvent): void | Promise<void>;
  /**
   * The roster state of each named user that has one; users with no state
   * are left out of the answer. Read-only: the host decides the state on its
   * own schedule and writes nothing here. Optional: a host without it
   * reports nothing, and Setup → Users draws as it does with no host.
   *
   * Called by the framework (`readEnvironmentUserRosterStates`) with at most
   * {@link ROSTER_STATE_READ_MAX_IDS} ids, once per page of rows the Users
   * list draws. It fails open: a host that throws, answers late, answers a
   * non-object, or names a value outside {@link EnvironmentUserRosterStateName}
   * gives the affected rows no state, and the list still draws.
   */
  readRosterStates?(userIds: readonly string[]): Promise<Readonly<Record<string, EnvironmentUserRosterState>>>;
}

/**
 * The two roster states a host may report for a person (the roster-state
 * contract of the hosting cloud). No third value: a value outside these two is
 * read as no state, never as either of them.
 *
 *  - `invitation_lapsed` — added here and never signed in; the invitation the
 *    host forwarded was cancelled, declined or expired, and none is live.
 *  - `removed_from_organization` — linked to a host account that is no longer
 *    a member of the hosting organization, with no invitation pending. The
 *    host deactivates the row itself; the row's own `banned` says whether it
 *    did.
 */
export type EnvironmentUserRosterStateName = 'invitation_lapsed' | 'removed_from_organization';

/** Every {@link EnvironmentUserRosterStateName}, the one list a reader checks against. */
export const ENVIRONMENT_USER_ROSTER_STATE_NAMES: readonly EnvironmentUserRosterStateName[] = Object.freeze([
  'invitation_lapsed',
  'removed_from_organization',
]);

/** One person's roster state, as the host reports it. */
export interface EnvironmentUserRosterState {
  state: EnvironmentUserRosterStateName;
  /** ISO-8601: when the host first recorded this state for the person. */
  since: string;
}

/** The most ids one `readRosterStates` call names. */
export const ROSTER_STATE_READ_MAX_IDS = 500;

/** How long the framework waits for `readRosterStates` before it reads no state. */
export const ROSTER_STATE_READ_TIMEOUT_MS = 2500;

/** Whether `value` is one of the two roster state names. */
export function isEnvironmentUserRosterStateName(value: unknown): value is EnvironmentUserRosterStateName {
  return typeof value === 'string' && (ENVIRONMENT_USER_ROSTER_STATE_NAMES as readonly string[]).includes(value);
}

/**
 * Ask the host for the roster states of `userIds`. Never throws and never
 * waits longer than `timeoutMs`: a host that is not wired, has no
 * `readRosterStates`, throws, answers late or answers a non-object gives
 * every id no state (an empty answer, logged at `warn` when the host failed).
 * Each entry is checked on its own: one naming an id that was not asked
 * about, a state outside the two names, or a `since` that is not a string is
 * dropped, so a state the framework cannot read never draws as either state.
 * Ids are de-duplicated; more than {@link ROSTER_STATE_READ_MAX_IDS} is the
 * caller's error and throws before the host is asked.
 */
export async function readEnvironmentUserRosterStates(
  accessor: EnvironmentUserHostAccessor | undefined,
  userIds: readonly string[],
  logger?: { warn(msg: string): void },
  timeoutMs: number = ROSTER_STATE_READ_TIMEOUT_MS,
): Promise<Record<string, EnvironmentUserRosterState>> {
  const ids = [...new Set(userIds.filter((id) => typeof id === 'string' && id.length > 0))];
  if (ids.length > ROSTER_STATE_READ_MAX_IDS) {
    throw new RangeError(`At most ${ROSTER_STATE_READ_MAX_IDS} user ids are read at once; ${ids.length} were named.`);
  }
  const out: Record<string, EnvironmentUserRosterState> = {};
  if (ids.length === 0 || !accessor) return out;
  let answer: unknown;
  try {
    const host = await accessor();
    if (typeof host?.readRosterStates !== 'function') return out;
    answer = await withTimeout(host.readRosterStates(ids), timeoutMs);
  } catch (error) {
    logger?.warn(
      `[AuthPlugin] the environment-user host did not report the roster states of ${ids.length} user(s), so Setup → Users `
        + `draws them with no state. Cause: ${describe(error)}`,
    );
    return out;
  }
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
    logger?.warn(
      `[AuthPlugin] the environment-user host answered a roster-state read with ${Array.isArray(answer) ? 'an array' : typeof answer}, `
        + 'not an object keyed by user id, so Setup → Users draws those users with no state.',
    );
    return out;
  }
  const asked = new Set(ids);
  try {
    for (const [id, entry] of Object.entries(answer as Record<string, unknown>)) {
      if (!asked.has(id) || !entry || typeof entry !== 'object') continue;
      const { state, since } = entry as { state?: unknown; since?: unknown };
      if (!isEnvironmentUserRosterStateName(state) || typeof since !== 'string') continue;
      out[id] = { state, since };
    }
  } catch (error) {
    // An answer whose keys or properties throw when read (a proxy, a getter)
    // is no answer: never throws, never half a page.
    logger?.warn(
      `[AuthPlugin] the environment-user host answered a roster-state read that could not be read, so Setup → Users `
        + `draws those users with no state. Cause: ${describe(error)}`,
    );
    return {};
  }
  return out;
}

/** Settles with `promise`, or rejects once `ms` have passed. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  return Promise.race([Promise.resolve(promise), late]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * How the plugin reaches the host: read per call, so a host wired late is still
 * found. An accessor that answers no host is treated as no host wired, and a
 * deactivation then goes ahead. A managed host must therefore answer a host or
 * throw; it must never answer `undefined` while it is still starting.
 */
export type EnvironmentUserHostAccessor = () =>
  | EnvironmentUserHost
  | undefined
  | Promise<EnvironmentUserHost | undefined>;

/** The statuses a host may refuse with: an owner / admin conflict, or the member cap. */
export type EnvironmentUserHostRefusalStatus = 403 | 409;

const REFUSAL_BRAND = Symbol.for('objectstack.environmentUserHostRefusal');

/**
 * Thrown by a host member to refuse the operation, with the answer the door
 * gives: the status (`409` for an organization owner or admin, `403` for the
 * member cap), the machine code and the sentence the administrator reads.
 * Recognised by a registered symbol, so a host built against another copy of
 * this package is still understood.
 */
export class EnvironmentUserHostRefusal extends Error {
  readonly [REFUSAL_BRAND] = true;
  constructor(
    readonly status: EnvironmentUserHostRefusalStatus,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'EnvironmentUserHostRefusal';
  }
}

/** Whether `error` is a host's typed refusal with a status the seam honours. */
export function isEnvironmentUserHostRefusal(error: unknown): error is EnvironmentUserHostRefusal {
  if (!error || typeof error !== 'object' || (error as Record<symbol, unknown>)[REFUSAL_BRAND] !== true) return false;
  const { status, code, message } = error as { status?: unknown; code?: unknown; message?: unknown };
  return (status === 403 || status === 409) && typeof code === 'string' && code.length > 0 && typeof message === 'string';
}

/**
 * What a door answers about the host call, on the row it concerns.
 * `deferred`: the host accepted a deactivation and delivers it to the
 * organization later (`userDeactivated` resolved `{ deferred: true }`).
 * `deactivated`: the person is deactivated, so the host was not asked to
 * invite them (a re-add of a deactivated pending person); reactivating them
 * is what sends the invitation again.
 */
export type EnvironmentUserHostOutcome =
  | { notified: true; deferred?: true }
  | { notified: false; reason: 'no_host' | 'host_failed' | 'deactivated' };

/** A host's typed refusal, as the door answers it. */
export interface EnvironmentUserHostRefused {
  refused: { status: EnvironmentUserHostRefusalStatus; code: string; message: string };
}

export type EnvironmentUserEventKind = 'added' | 'deactivated' | 'reactivated' | 'removed';

/** The four event members; `readRosterStates` is a read, never an event. */
type EnvironmentUserEventMember = 'userAdded' | 'userDeactivated' | 'userReactivated' | 'userRemoved';

const HOST_MEMBER: Record<EnvironmentUserEventKind, EnvironmentUserEventMember> = {
  added: 'userAdded',
  deactivated: 'userDeactivated',
  reactivated: 'userReactivated',
  removed: 'userRemoved',
};

/**
 * The member `kind` calls on `host`: its own, or for a removal on a host
 * without `userRemoved`, `userDeactivated` (a pending person's deactivation
 * cancels the invitation by ruling, which is what a removal asks).
 */
function hostMember(
  host: EnvironmentUserHost | undefined,
  kind: EnvironmentUserEventKind,
): ((event: EnvironmentUserEvent) => unknown) | undefined {
  const own = host?.[HOST_MEMBER[kind]];
  if (typeof own === 'function') return own;
  if (kind === 'removed' && typeof host?.userDeactivated === 'function') return host.userDeactivated;
  return undefined;
}

/** The engine slice the actor's cloud id is read through. */
export interface ActorCloudIdReader {
  find(objectName: string, query?: unknown): Promise<unknown[]>;
}

/**
 * The acting administrator's cloud user id: the `account_id` of their
 * `sys_account` row for the platform identity provider. Never read from
 * request input. `undefined` when there is no such link, and when the read
 * fails (logged): the host then sees no cloud actor and decides itself.
 */
export async function readActorCloudUserId(
  engine: ActorCloudIdReader | undefined | null,
  actorId: string,
  logger?: { warn(msg: string): void },
): Promise<string | undefined> {
  if (!engine) return undefined;
  try {
    const rows = await engine.find('sys_account', {
      where: { user_id: actorId, provider_id: PLATFORM_IDP_PROVIDER_ID },
      fields: ['account_id'],
      limit: 1,
      context: { isSystem: true, positions: [], permissions: [] },
    });
    const accountId = Array.isArray(rows) ? (rows[0] as { account_id?: unknown } | undefined)?.account_id : undefined;
    return typeof accountId === 'string' && accountId.length > 0 ? accountId : undefined;
  } catch (error) {
    logger?.warn(
      `[AuthPlugin] the linked cloud account of administrator ${actorId} could not be read, so the environment-user `
        + `host is told without their cloud id. Cause: ${describe(error)}`,
    );
    return undefined;
  }
}

/** The acting administrator, as the platform-admin gate admits them. */
export interface EnvironmentUserActor {
  id: string;
  /** Present on an impersonation session: the administrator at the keyboard. */
  impersonatedBy?: string;
}

/** The event's attribution fields for `actor`: never read from the request. */
export async function environmentUserAttribution(
  engine: ActorCloudIdReader | undefined | null,
  actor: EnvironmentUserActor,
  logger?: { warn(msg: string): void },
): Promise<Pick<EnvironmentUserEvent, 'actorId' | 'actorCloudUserId' | 'impersonatedBy'>> {
  const actorCloudUserId = await readActorCloudUserId(engine, actor.id, logger);
  const impersonatedBy =
    typeof actor.impersonatedBy === 'string' && actor.impersonatedBy.trim() !== '' ? actor.impersonatedBy.trim() : undefined;
  return {
    actorId: actor.id,
    ...(actorCloudUserId ? { actorCloudUserId } : {}),
    ...(impersonatedBy ? { impersonatedBy } : {}),
  };
}

/** Whether `answer` is the host's deferred acceptance: that exact value, nothing looser. */
function isDeactivationDeferred(answer: unknown): answer is EnvironmentUserDeactivationDeferred {
  return !!answer && typeof answer === 'object' && (answer as { deferred?: unknown }).deferred === true;
}

/**
 * Tell the host, once. Never throws. A typed refusal is answered as
 * `{ refused }` for the door to return; any other failure as `host_failed`
 * on the caller's row, logged at `warn` with its message. A deactivation the
 * host resolved `{ deferred: true }` is answered `{ notified: true,
 * deferred: true }`; for every other kind the member's value is not read.
 */
export async function notifyEnvironmentUserHost(
  accessor: EnvironmentUserHostAccessor | undefined,
  kind: EnvironmentUserEventKind,
  event: EnvironmentUserEvent,
  logger?: { warn(msg: string): void },
): Promise<EnvironmentUserHostOutcome | EnvironmentUserHostRefused> {
  let host: EnvironmentUserHost | undefined;
  try {
    host = await accessor?.();
  } catch (error) {
    logger?.warn(
      `[AuthPlugin] the environment-user host could not be resolved, so it was not told that user ${event.userId} `
        + `was ${kind}. ${goesAhead(kind)} Cause: ${describe(error)}`,
    );
    return { notified: false, reason: 'host_failed' };
  }
  const member = hostMember(host, kind);
  if (!member) return { notified: false, reason: 'no_host' };
  try {
    const answer = await member.call(host, event);
    // Only the deactivation's own member defers: on a removal it stands in
    // for (a host without `userRemoved`), its value is not read.
    if (kind === 'deactivated' && isDeactivationDeferred(answer)) return { notified: true, deferred: true };
    return { notified: true };
  } catch (error) {
    if (isEnvironmentUserHostRefusal(error)) {
      return { refused: { status: error.status, code: error.code, message: error.message } };
    }
    logger?.warn(
      `[AuthPlugin] the environment-user host refused or failed to take the news that user ${event.userId} was `
        + `${kind}. ${goesAhead(kind)} The answer says so. `
        + (kind === 'added' ? 'Adding the person again while they are still pending tells the host again. ' : '')
        + `Cause: ${describe(error)}`,
    );
    return { notified: false, reason: 'host_failed' };
  }
}

const goesAhead = (kind: EnvironmentUserEventKind): string =>
  kind === 'added'
    ? 'The addition itself stands.'
    : kind === 'deactivated'
      ? 'The deactivation is refused: only the host can say whether this person may be removed.'
      : kind === 'removed'
        ? 'The removal is refused: the door keeps no record to ask the host again from.'
        : 'The change goes ahead.';

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));
