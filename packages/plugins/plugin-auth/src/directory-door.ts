// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The directory door (ADR-0166 D8): the one way a directory sync writes an
 * identity. A vendor's package reads its organisation directory and decides;
 * this door creates, holds, disables and restores, and refuses what the record
 * says it must. It is a function in the process, on no HTTP route, and names no
 * vendor.
 *
 * ## What it writes
 *
 *  - **A person and their first binding**, in one unit of work (rule 1). No
 *    token, no password, no role, position or permission set (rule 4); an
 *    address is stored as not verified (rule 8).
 *  - **A hold** on one binding (rule 10): `sys_account.held_at` and its three
 *    companions. A held binding signs nobody in (`directory-hold.ts`); the
 *    person, their password, their other ways in and their sessions stay.
 *  - **A disable**: the platform's own ban under its own cause
 *    (`user-ban-write.ts`), with the hold, in one unit of work. After it lands
 *    the door ends what an administrator's ban ends. It revokes no key, removes
 *    no password and deletes no calendar link: the answer behind it may be wrong.
 *  - **The end of both**, and a platform administrator's answers.
 *
 * ## What it refuses
 *
 * Every refusal is an answer (`refused`), not an error, and writes nothing. What
 * cannot be read is refused (`unreadable`): this door never guesses towards an
 * account created or disabled. An error that is none of these is thrown.
 *
 * ## What it cannot check
 *
 * What the vendor answered, whether a run read everyone, the limits of a run,
 * the names, the mark "still there", whether an administrator was shown a list,
 * and whether a notice it is told of was given. The sync's own code keeps those
 * (ADR-0166 D8 rule 10, T12). A caller that is wrong about them writes no more
 * than {@link DirectoryDoorDeps.undecidedWriteCeiling} in each hour.
 *
 * ## The times of a hold
 *
 * `held_at` is when it started. What a ban did since is read from the person's
 * own row (`directory-ban-history.ts`), where a time at or after `held_at`
 * belongs to this hold. `hold_notice_at` is the door's own time when the sync
 * reported the last notice. `hold_return_from` is where the 30 days of a return
 * start, set by the first disable; unset, they run from `held_at`.
 */

import { randomUUID } from 'node:crypto';
import {
  isCloudManaged,
  isConfiguredPlatformAdminEmail,
  isUserBanInForce,
  resolvePlatformAdminEmails,
  resolveUserAuthzGrants,
} from '@objectstack/core';
import { SystemObjectName } from '@objectstack/spec/system';
import { endWhatTheBannedAccountRan, type BanEnded } from './admin-ban-endpoints.js';
import { DIRECTORY_SYNC_METHOD, type ResolvedAudience } from './audience-posture.js';
import { runAttributedToUser } from './auth-actor-attribution.js';
import { emitAuthSessionAuditEvent, type AuthEventAuditSurface } from './auth-session-audit.js';
import { instantOf, runAsBanLiftHand } from './directory-ban-history.js';
import { creatingSources, type CreatingSource } from './directory-creating-sources.js';
import { waysIn } from './directory-hold.js';
import { directorySyncPrincipal, runAsDirectorySync } from './directory-sync-actor.js';
import { forgetId, forgetProvidersIds, forgetUnreadableIds, oweList, owedList, readRememberedId, readRememberedIds, settleList, withoutRememberingIds, type RememberedIdEngine } from './directory-remembered-ids.js';
import type { EnvironmentUserHostAccessor } from './environment-user-host.js';
import { revokeSessionsAndApiKeys } from './forced-reset-revocation.js';
import { linkByIdentityProviderIds, type IdentityLinkConfig } from './identity-link.js';
import { writeDirectoryAddressRecord } from './implicit-account-linking.js';
import { resolveAdminUserIds, type LastAdminGuardEngine } from './last-admin-guard.js';
import { readIsLastLocalPassword } from './last-local-credential.js';
import { generatePlaceholderEmail, isPlaceholderEmail } from './placeholder-email.js';
import { applyUserBan, applyUserUnban, DIRECTORY_SYNC_BAN_CAUSE, engineUserBanWriter, isDirectorySyncBan } from './user-ban-write.js';
import { runInVendorEndpointScope } from './vendor-endpoint-scope.js';

const USER = SystemObjectName.USER;
const ACCOUNT = SystemObjectName.ACCOUNT;
const VERIFICATION = SystemObjectName.VERIFICATION;
const AUDIT = 'sys_audit_log';

/** The `sys_verification` row two acts of this door take turns on. */
const TURN_ID = 'directory-door-turn';
/** The vendor library's sweep deletes by expiry, so it has to be finite. */
const TURN_TTL_MS = 100 * 365 * 24 * 60 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** How long a binding is held before "not found" may disable the account, and how long after a notice. */
export const HOLD_BEFORE_DISABLE_MS = DAY_MS;
/** How long a return restores by itself. */
export const AUTOMATIC_RETURN_MS = 30 * DAY_MS;
/** The window the door counts its own undecided writes in. */
export const UNDECIDED_WRITE_WINDOW_MS = HOUR_MS;
/** How many creations, holds and disables no administrator decided it makes in one window. */
export const DEFAULT_UNDECIDED_WRITE_CEILING = 500;

/** Who a call names: the sync itself, or the platform administrator who decided it. */
export type DirectoryActor = { readonly kind: 'sync' } | { readonly kind: 'administrator'; readonly userId: string };

/**
 * The vendor's answer a disable rests on: the person has left, is disabled
 * there, or was not found with no cause named.
 */
export type DirectoryGoneKind = 'left' | 'disabled' | 'not_found';

export type DirectoryRefusal =
  /** The hosting organisation manages this environment's people, or could not be asked. */
  | 'host_managed'
  /** The provider has no entry here that declares `linkByIdentity` and `disableSignUp`. */
  | 'not_bind_only'
  /** The call names nobody, or a person who is no platform administrator now. */
  | 'not_an_administrator'
  /** The administrator named is the person the call is about. */
  | 'own_binding'
  | 'no_platform_administrator'
  /** No platform administrator has a way in other than this provider. */
  | 'no_other_way_in'
  /** Another source creates people here (rule 12). */
  | 'creating_source'
  /** The store cannot write several rows as one. */
  | 'no_unit_of_work'
  /** Something the decision needs could not be read. */
  | 'unreadable'
  /** The door's own ceiling is reached. */
  | 'ceiling'
  | 'no_name'
  | 'address_unusable'
  | 'address_taken'
  /** The address is one the deployment declares as a platform administrator's. */
  | 'address_of_declared_administrator'
  /** The id's binding was removed here, by an unlink, a reset or a deletion. */
  | 'remembered'
  /** Removed ids were dropped, and no platform administrator has confirmed a list since. */
  | 'list_unconfirmed'
  | 'not_bound'
  | 'not_held'
  | 'held_by_administrator'
  | 'platform_administrator'
  | 'last_local_password'
  | 'ban_in_force'
  | 'held_too_short'
  /** Administrators have to be told again first, and a day has to pass. */
  | 'notice_due'
  /** An administrator lifted, by hand, a ban that was not the sync's. */
  | 'ban_lifted_by_hand'
  | 'return_expired';

export interface DirectoryRefused {
  readonly ok: false;
  readonly refused: DirectoryRefusal;
  /** For an operator: what was refused and why. Never an id of the vendor's. */
  readonly message: string;
  /** `creating_source` only. */
  readonly sources?: readonly CreatingSource[];
  /** `remembered` only: when the binding was removed. */
  readonly removedAt?: Date;
}

/** One person bound to the provider, as the door's rules read them. */
export interface BoundDirectoryPerson {
  readonly accountId: string;
  readonly userId: string;
  readonly name: string;
  readonly platformAdministrator: boolean;
  readonly banInForce: boolean;
  /** The ban in force is the sync's own disable. */
  readonly disabledBySync: boolean;
  readonly hold: null | {
    readonly since: Date;
    readonly byAdministrator: boolean;
    readonly noticeAt: Date | null;
    readonly automaticReturnUntil: Date;
    /** When the last ban that is not the sync's ended during this hold. */
    readonly banEndedAt: Date | null;
    /** An administrator lifted that ban by hand. */
    readonly banLiftedByHand: boolean;
    /** An administrator lifted the sync's own disable during this hold. */
    readonly disableLiftedAt: Date | null;
  };
}

interface Target {
  readonly providerId: string;
  /** The person's id at the vendor: the one the provider's sign-in resolves to (`accountSubject`). */
  readonly accountId: string;
}

export interface DirectoryDoor {
  /**
   * Whether a run may start for this provider, every reason it may not otherwise.
   * It does not ask whether the removed ids can be read: where they cannot,
   * nobody is created, and {@link removedIds} says why, while the rest of a run
   * goes on. Nor does it say that a list is owed; that answer is there too. It writes the row the acts take turns on, where that is missing.
   */
  readiness(providerId: string): Promise<{ ready: true } | { ready: false; reasons: readonly DirectoryRefused[] }>;
  /** Everyone bound to the provider. */
  boundPeople(providerId: string): Promise<{ ok: true; people: readonly BoundDirectoryPerson[] } | DirectoryRefused>;
  /**
   * Of these ids, the ones whose binding was removed here, and when. `listOwed`
   * names the last drop of such records while no platform administrator has
   * confirmed a list since: this run is a first run again, and {@link confirmList}
   * takes the name with the confirmation of its list.
   */
  removedIds(providerId: string, accountIds: readonly string[]): Promise<{ ok: true; removed: ReadonlyMap<string, Date>; listOwed: string | null } | DirectoryRefused>;
  /**
   * Create one person with their binding. `by` is the sync, or the platform
   * administrator who confirmed this person; the sync is who acts either way.
   * An id already bound answers the person it is bound to, and writes nothing.
   */
  createPerson(input: Target & { name: string; email?: string | null; by: DirectoryActor }): Promise<{ ok: true; created: boolean; userId: string } | DirectoryRefused>;
  hold(input: Target & { by: DirectoryActor }): Promise<{ ok: true; heldAt: Date; alreadyHeld: boolean } | DirectoryRefused>;
  disable(input: Target & { kind: DirectoryGoneKind; by: DirectoryActor }): Promise<{ ok: true; ended: BanEnded } | DirectoryRefused>;
  /** The sync told the platform administrators of this hold. Not kept while a ban is in force. */
  noticeGiven(input: Target): Promise<{ ok: true; kept: boolean } | DirectoryRefused>;
  /** End the hold and lift the sync's own disable: a return, or an administrator's decision. */
  restore(input: Target & { by: DirectoryActor }): Promise<{ ok: true; holdEnded: boolean; disableLifted: boolean } | DirectoryRefused>;
  /**
   * The vendor has given this id to someone else: remove the binding from the
   * old account and end what an administrator's forced reset ends. The id may
   * then be created for as a new person's.
   */
  releaseId(input: Target & { by: DirectoryActor }): Promise<{ ok: true; complete: boolean } | DirectoryRefused>;
  /** A platform administrator allows an id whose binding was removed here. */
  allowRemovedId(input: Target & { by: DirectoryActor }): Promise<{ ok: true } | DirectoryRefused>;
  /**
   * A platform administrator drops the removed ids of one provider, one with no
   * entry here any more included. `unreadable`: those made under another crypto
   * key or under none, which stop every creation; the others stay removed. `all`:
   * every one. What is dropped is forgotten, so from then on the sync's own
   * creations are refused (`list_unconfirmed`) until {@link confirmList}; one a
   * platform administrator confirmed is not.
   */
  dropRemovedIds(input: { providerId: string; which: 'unreadable' | 'all'; by: DirectoryActor }): Promise<{ ok: true } | DirectoryRefused>;
  /**
   * A platform administrator confirmed the whole list of a first run after
   * removed ids were dropped. `listOwed` is what {@link removedIds} answered in
   * that run: a list made before a later drop is refused (`list_unconfirmed`).
   * Answers `ok` where none is owed. That they were shown the list is the sync's
   * to see to.
   */
  confirmList(input: { providerId: string; listOwed: string | null; by: DirectoryActor }): Promise<{ ok: true } | DirectoryRefused>;
  /**
   * Say that this provider has a sync, and how to ask whether it is on. While
   * one is on, no new SCIM credential is minted (rule 12).
   */
  declareSync(providerId: string, isOn: () => Promise<boolean>): void;
  /** Whether any declared sync is on. One that cannot be asked counts as on. */
  isAnySyncOn(): Promise<boolean>;
}

/** The slice of better-auth's `$context` the door uses. */
interface DoorAuthContext {
  adapter: Record<string, unknown>;
  internalAdapter: {
    createUser(user: Record<string, unknown>, source: Record<string, unknown>): Promise<{ id?: unknown } | null>;
    createAccount(account: Record<string, unknown>): Promise<{ id?: unknown } | null>;
    deleteUserSessions(userId: string): Promise<unknown>;
  };
}

type DoorEngine = RememberedIdEngine & {
  update(object: string, data: Record<string, unknown>, options?: unknown): Promise<unknown>;
  getSchema?(object: string): unknown;
  canRequireTransaction?(object: string): boolean;
  transaction?<T>(callback: () => Promise<T>, baseContext?: unknown, options?: { require?: boolean }): Promise<T>;
};

export interface DirectoryDoorDeps {
  getDataEngine(): unknown;
  getAuthContext(): Promise<unknown>;
  config(): IdentityLinkConfig;
  audience(): ResolvedAudience;
  isScimWired(): boolean;
  isSsoEnabled(): boolean;
  isSsoDomainVerificationEnabled(): boolean;
  host?: EnvironmentUserHostAccessor;
  getAuditSink(): AuthEventAuditSurface | undefined;
  logger?: { warn(message: string, meta?: Record<string, unknown>): void };
  undecidedWriteCeiling?: number;
  /** The clock, for tests. */
  now?(): Date;
}

const SYSTEM_CONTEXT = { isSystem: true, positions: [], permissions: [] } as const;
const SYSTEM = { context: SYSTEM_CONTEXT } as const;

const PAGE = 500;

/** Thrown inside a unit of work, so that it is rolled back; answered by {@link answering}. */
class Refusal extends Error {
  constructor(readonly answer: DirectoryRefused) {
    super(answer.message);
  }
}

const refusal = (refused: DirectoryRefusal, message: string, extra?: Partial<DirectoryRefused>): DirectoryRefused => ({
  ok: false,
  refused,
  message: `${message} Nothing was changed.`,
  ...extra,
});

function refuse(refused: DirectoryRefusal, message: string, extra?: Partial<DirectoryRefused>): never {
  throw new Refusal(refusal(refused, message, extra));
}

async function answering<T extends { ok: true }>(work: () => Promise<T>): Promise<T | DirectoryRefused> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Refusal) return error.answer;
    throw error;
  }
}

/** A read the decision rests on: one that fails refuses the act. */
async function reading<T>(what: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Refusal) throw error;
    return refuse('unreadable', `${what} could not be read (${(error as Error)?.message ?? String(error)}).`);
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

interface BindingRow {
  readonly id: string;
  readonly userId: string;
  readonly heldAt: Date | null;
  readonly heldBy: string | null;
  readonly noticeAt: Date | null;
  readonly returnFrom: Date | null;
}

const BINDING_FIELDS = ['id', 'user_id', 'account_id', 'held_at', 'held_by', 'hold_notice_at', 'hold_return_from'];
const PERSON_FIELDS = [
  'id', 'name', 'banned', 'ban_reason', 'ban_expires', 'ban_cause', 'ban_ended_at', 'ban_lifted_at', 'directory_disable_lifted_at',
];

const bindingOf = (row: Record<string, unknown>): BindingRow => ({
  id: text(row.id),
  userId: text(row.user_id),
  heldAt: instantOf(row.held_at),
  heldBy: text(row.held_by) || null,
  noticeAt: instantOf(row.hold_notice_at),
  returnFrom: instantOf(row.hold_return_from),
});

/** What the person's bans did since `heldAt`. */
function bansDuring(heldAt: Date, person: Record<string, unknown>, now: Date): { endedAt: Date | null; liftedByHand: boolean; disableLiftedAt: Date | null } {
  const since = (value: unknown): Date | null => {
    const at = instantOf(value);
    return at && at.getTime() >= heldAt.getTime() ? at : null;
  };
  // A ban that ran out and that no sign-in has cleared yet still shows on the row.
  const ranOut = person.banned && !isDirectorySyncBan(person) && !isUserBanInForce(person as never, now.getTime());
  const ended = since(ranOut ? person.ban_expires : person.ban_ended_at);
  return {
    // A time still to come is the end of a ban in force, not one that ended.
    endedAt: ended && ended.getTime() <= now.getTime() ? ended : null,
    liftedByHand: since(person.ban_lifted_at) !== null,
    disableLiftedAt: since(person.directory_disable_lifted_at),
  };
}

const later = (a: Date | null, b: Date | null): Date | null => (!a ? b : !b ? a : a.getTime() >= b.getTime() ? a : b);

export function createDirectoryDoor(deps: DirectoryDoorDeps): DirectoryDoor {
  const clock = (): Date => deps.now?.() ?? new Date();
  const ceiling = deps.undecidedWriteCeiling ?? DEFAULT_UNDECIDED_WRITE_CEILING;
  const syncs = new Map<string, () => Promise<boolean>>();

  const engineOf = (): DoorEngine => {
    const engine = deps.getDataEngine() as DoorEngine | undefined;
    if (!engine || typeof engine.find !== 'function') return refuse('unreadable', 'No data engine is composed.');
    return engine;
  };

  const find = async (engine: DoorEngine, object: string, query: Record<string, unknown>, options: Record<string, unknown> = {}) => {
    const found = await engine.find(object, query, { ...options, ...SYSTEM });
    if (!Array.isArray(found)) throw new Error(`${object} answered no rows`);
    return found as Array<Record<string, unknown>>;
  };

  /** Every row of a read, a page at a time by id. */
  const findAll = async (engine: DoorEngine, object: string, where: Record<string, unknown>, fields: string[]) => {
    const all: Array<Record<string, unknown>> = [];
    let after: string | undefined;
    for (;;) {
      const page = await find(engine, object, {
        where: after === undefined ? where : { ...where, id: { $gt: after } },
        fields,
        orderBy: [{ field: 'id', order: 'asc' }],
        limit: PAGE,
      });
      all.push(...page);
      if (page.length < PAGE) return all;
      after = text(page[page.length - 1]?.id);
      if (!after) throw new Error(`${object} answered a row without an id`);
    }
  };

  const assertUnitOfWork = (engine: DoorEngine): void => {
    if (typeof engine.transaction !== 'function' || engine.canRequireTransaction?.(USER) !== true || engine.canRequireTransaction(ACCOUNT) !== true) {
      refuse('no_unit_of_work', 'The store cannot write a person and their sign-in method as one unit of work.');
    }
  };

  /** Several rows as one write, or a refusal where the store cannot. */
  const unit = async <T>(engine: DoorEngine, work: () => Promise<T>): Promise<T> => {
    assertUnitOfWork(engine);
    return engine.transaction!(() => work(), undefined, { require: true });
  };

  const isPlatformAdministrator = async (engine: DoorEngine, userId: string): Promise<boolean> =>
    (await resolveUserAuthzGrants(engine, userId)).posture === 'PLATFORM_ADMIN';

  /** The platform administrators whose account no ban stops. */
  const administrators = async (engine: DoorEngine): Promise<string[]> => {
    const ids = [...(await resolveAdminUserIds(engine as unknown as LastAdminGuardEngine, { standing: 'platform-admins' }))];
    if (ids.length === 0) return [];
    const people = await find(engine, USER, { where: { id: { $in: ids } }, fields: ['id', 'banned', 'ban_expires'], limit: ids.length });
    const standing: string[] = [];
    for (const person of people) {
      const id = text(person.id);
      if (id && !isUserBanInForce(person) && (await isPlatformAdministrator(engine, id))) standing.push(id);
    }
    return standing;
  };

  /** Refuse unless a platform administrator exists, and one has a way in that is not this provider and is not held. */
  const assertAdministratorCanSignInOtherwise = async (engine: DoorEngine, providerId: string): Promise<void> => {
    const ids = await reading('The platform administrators', () => administrators(engine));
    if (ids.length === 0) refuse('no_platform_administrator', 'This deployment has no platform administrator.');
    const ways = await reading('The platform administrators\' ways in', () =>
      findAll(engine, ACCOUNT, { user_id: { $in: ids }, provider_id: { $ne: providerId } }, ['id', 'user_id', 'provider_id', 'held_at']));
    if (!waysIn(ways).some((way) => way.provider_id !== providerId)) {
      refuse('no_other_way_in', 'No platform administrator has a way to sign in other than this provider.');
    }
  };

  const assertOwnPeople = async (): Promise<void> => {
    let hosted: boolean;
    try {
      hosted = isCloudManaged() || Boolean(await deps.host?.());
    } catch {
      hosted = true;
    }
    if (hosted) refuse('host_managed', 'The people of this environment are managed by its hosting organisation.');
  };

  const assertServed = async (providerId: string): Promise<void> => {
    await assertOwnPeople();
    if (!linkByIdentityProviderIds(deps.config()).has(providerId)) {
      refuse('not_bind_only', `The sign-in provider '${providerId}' is not one that only signs in people it is already linked to.`);
    }
  };

  /** Refuse a call that names nobody, a person without the standing, or the person it is about. */
  const assertActor = async (engine: DoorEngine, by: DirectoryActor, opts: { administratorOnly?: boolean } = {}): Promise<void> => {
    const named = by?.kind === 'administrator' && typeof by.userId === 'string' && by.userId !== '';
    if (by?.kind === 'sync' && !opts.administratorOnly) return;
    if (!named) refuse('not_an_administrator', 'This has to name the platform administrator who decided it.');
    const { userId } = by as { userId: string };
    const stands = await reading('The administrator\'s own access', async () => {
      const [row] = await find(engine, USER, { where: { id: userId }, fields: ['id', 'banned', 'ban_expires'], limit: 1 });
      return row !== undefined && !isUserBanInForce(row) && (await isPlatformAdministrator(engine, userId));
    });
    if (!stands) refuse('not_an_administrator', 'The person named as having decided this is not a platform administrator.');
  };

  const assertNotOwn = (by: DirectoryActor, userId: string): void => {
    if (by.kind === 'administrator' && by.userId === userId) {
      refuse('own_binding', 'Nobody decides about their own sign-in method here; another platform administrator has to.');
    }
  };

  const bindingRow = async (engine: DoorEngine, target: Target, lock = false): Promise<BindingRow | undefined> => {
    const [row] = await reading('The sign-in method', () =>
      find(engine, ACCOUNT, { where: { provider_id: target.providerId, account_id: target.accountId }, fields: BINDING_FIELDS, limit: 1 }, lock ? { lockRows: true } : {}));
    return row ? bindingOf(row) : undefined;
  };

  /** The binding and its person, both held until the unit of work ends, so a ban cannot land between this read and the write. */
  const lockedTarget = async (engine: DoorEngine, target: Target): Promise<{ binding: BindingRow; person: Record<string, unknown> }> => {
    const binding = await bindingRow(engine, target, true);
    if (!binding) return refuse('not_bound', 'Nobody is bound to this id.');
    const [person] = await reading('The person', () =>
      find(engine, USER, { where: { id: binding.userId }, fields: PERSON_FIELDS, limit: 1 }, { lockRows: true }));
    if (!person) return refuse('not_bound', 'The person bound to this id no longer exists.');
    return { binding, person };
  };

  /**
   * {@link unit}, with the acts of this door one after the other. What they judge
   * is about other people's rows (the last local password, another way in, the
   * ceiling), and two at once could each rely on what the other takes away.
   *
   * The turn is a row of its own, so nobody's account is held for another's
   * sake. It is named by its id and held before this door reads anything else.
   * Every unit of work of the engine is opened at read committed
   * (`begin-unit.ts` in objectql), so what an act reads after that is as it
   * stands once its turn has come.
   */
  const turn = async <T>(engine: DoorEngine, work: () => Promise<T>): Promise<T> => {
    // First, so that a store without one is refused with nothing written.
    assertUnitOfWork(engine);
    const held = (options: Record<string, unknown> = {}) =>
      reading('The turn of this door', () => find(engine, VERIFICATION, { where: { id: TURN_ID }, fields: ['id'], limit: 1 }, options));
    if ((await held()).length === 0) {
      const now = clock();
      try {
        await engine.insert(VERIFICATION, { id: TURN_ID, identifier: `${TURN_ID}:${randomUUID()}`, value: TURN_ID, expires_at: new Date(now.getTime() + TURN_TTL_MS), created_at: now, updated_at: now }, SYSTEM);
      } catch {
        // Another server wrote it first, or nobody can: the held read below says which.
      }
    }
    return unit(engine, async () => {
      if ((await held({ lockRows: true })).length === 0) refuse('unreadable', 'The row that keeps two acts of this door apart is missing.');
      return work();
    });
  };

  /** Count one write nobody decided, or refuse it once the window is full. */
  const countUndecided = async (engine: DoorEngine, providerId: string, by: DirectoryActor): Promise<void> => {
    if (by.kind === 'administrator') return;
    // One row for each write, each with an identifier of its own.
    const counted = `directory-door-write:${encodeURIComponent(providerId)}:`;
    const now = clock();
    const recent = await reading('What this door wrote lately', () =>
      find(engine, VERIFICATION, { where: { identifier: { $startsWith: counted }, expires_at: { $gt: now } }, fields: ['id'], limit: ceiling }));
    if (recent.length >= ceiling) {
      refuse('ceiling', `The directory sync of '${providerId}' already made ${ceiling} changes nobody decided within an hour.`);
    }
    await engine.insert(
      VERIFICATION,
      { identifier: `${counted}${randomUUID()}`, value: '1', expires_at: new Date(now.getTime() + UNDECIDED_WRITE_WINDOW_MS), created_at: now, updated_at: now },
      SYSTEM,
    );
  };

  const writeHold = async (engine: DoorEngine, binding: BindingRow, patch: Record<string, unknown>): Promise<void> => {
    await engine.update(ACCOUNT, { id: binding.id, ...patch }, SYSTEM);
  };

  /** The ledger row of an act that landed. It never undoes the act; a row that was refused is reported. */
  const audit = async (
    engine: DoorEngine,
    entry: { action: 'create' | 'update' | 'delete'; providerId: string; userId: string | null; by: DirectoryActor; event: string; detail?: Record<string, unknown>; actsAsSync?: boolean },
  ): Promise<void> => {
    if (engine.getSchema && !engine.getSchema(AUDIT)) return;
    const administrator = entry.by.kind === 'administrator' ? entry.by.userId : undefined;
    const sync = directorySyncPrincipal(entry.providerId);
    const asSync = entry.actsAsSync || !administrator;
    try {
      await engine.insert(
        AUDIT,
        {
          action: entry.action,
          user_id: asSync ? null : administrator,
          actor: asSync ? sync : administrator,
          object_name: entry.userId === null ? VERIFICATION : USER,
          record_id: entry.userId,
          metadata: JSON.stringify({
            event: entry.event,
            provider_id: entry.providerId,
            ...(asSync && administrator ? { confirmedBy: administrator } : {}),
            ...entry.detail,
          }),
        },
        { context: { ...SYSTEM_CONTEXT, ...(asSync ? { actor: sync } : {}) } },
      );
    } catch (error) {
      deps.logger?.warn(
        `[directory] the ${AUDIT} row '${entry.event}'${entry.userId === null ? '' : ` for user ${entry.userId}`} was NOT written; the act itself landed. `
          + `Restore write access to ${AUDIT} and treat this line as the record.`,
        { provider_id: entry.providerId, actor: asSync ? sync : administrator, error: (error as Error)?.message },
      );
    }
  };

  /** Run `work` as whoever the call names, so every write in it is attributed. */
  const acting = <T>(providerId: string, by: DirectoryActor, work: () => Promise<T>): Promise<T> =>
    by.kind === 'administrator' ? runAttributedToUser(by.userId, work) : runAsDirectorySync(providerId, work);

  const readSources = (engine: DoorEngine): Promise<readonly CreatingSource[]> =>
    reading('Whether another source creates people', () =>
      creatingSources(
        { find: (object, query) => find(engine, object, query) },
        {
          oidcProviders: deps.config().oidcProviders ?? [],
          audience: deps.audience(),
          scimWired: deps.isScimWired(),
          ssoEnabled: deps.isSsoEnabled(),
          ssoDomainVerification: deps.isSsoDomainVerificationEnabled(),
        },
      ));

  const assertSoleSource = async (engine: DoorEngine): Promise<void> => {
    const sources = await readSources(engine);
    if (sources.length > 0) {
      refuse('creating_source', `Another source creates people here (${sources.map((s) => s.label).join(', ')}).`, { sources });
    }
  };

  const door: DirectoryDoor = {
    async readiness(providerId) {
      const reasons: DirectoryRefused[] = [];
      const check = async (step: () => Promise<void>): Promise<boolean> => {
        const answer = await answering(async () => {
          await step();
          return { ok: true as const };
        });
        if (!answer.ok) reasons.push(answer);
        return answer.ok;
      };
      if (await check(() => assertServed(providerId))) {
        // Every act begins so, and a store may open a unit of work and lock no row.
        await check(() => turn(engineOf(), async () => undefined));
        await check(() => assertSoleSource(engineOf()));
        await check(() => assertAdministratorCanSignInOtherwise(engineOf(), providerId));
      }
      return reasons.length === 0 ? { ready: true } : { ready: false, reasons };
    },

    boundPeople: (providerId) => answering(async () => {
      await assertServed(providerId);
      const engine = engineOf();
      const now = clock();
      const bindings = await reading('The sign-in methods', () => findAll(engine, ACCOUNT, { provider_id: providerId }, BINDING_FIELDS));
      const people = new Map<string, Record<string, unknown>>();
      const userIds = [...new Set(bindings.map((row) => text(row.user_id)).filter(Boolean))];
      for (let at = 0; at < userIds.length; at += PAGE) {
        const chunk = userIds.slice(at, at + PAGE);
        for (const row of await reading('The people', () => find(engine, USER, { where: { id: { $in: chunk } }, fields: PERSON_FIELDS, limit: chunk.length }))) {
          people.set(text(row.id), row);
        }
      }
      const admins = new Set(await reading('The platform administrators', () =>
        resolveAdminUserIds(engine as unknown as LastAdminGuardEngine, { standing: 'platform-admins' })));
      const out: BoundDirectoryPerson[] = [];
      for (const row of bindings) {
        const binding = bindingOf(row);
        const person = people.get(binding.userId);
        if (!person) continue;
        const banInForce = isUserBanInForce(person, now.getTime());
        const during = binding.heldAt ? bansDuring(binding.heldAt, person, now) : undefined;
        out.push({
          accountId: text(row.account_id),
          userId: binding.userId,
          name: text(person.name),
          platformAdministrator: admins.has(binding.userId),
          banInForce,
          disabledBySync: banInForce && isDirectorySyncBan(person),
          hold: binding.heldAt && during
            ? {
                since: binding.heldAt,
                byAdministrator: binding.heldBy !== null,
                noticeAt: binding.noticeAt,
                automaticReturnUntil: new Date((binding.returnFrom ?? binding.heldAt).getTime() + AUTOMATIC_RETURN_MS),
                banEndedAt: during.endedAt,
                banLiftedByHand: during.liftedByHand,
                disableLiftedAt: during.disableLiftedAt,
              }
            : null,
        });
      }
      return { ok: true, people: out };
    }),

    removedIds: (providerId, accountIds) => answering(async () => {
      await assertServed(providerId);
      const engine = engineOf();
      // First, so that a drop in between is one this run does not know of.
      const listOwed = await reading('Whether a list has to be confirmed', () => owedList(engine, providerId));
      return { ok: true, removed: await reading('The removed sign-in methods', () => readRememberedIds(engine, providerId, accountIds)), listOwed };
    }),

    createPerson: (input) => answering(async () => {
      const { providerId, accountId, by } = input;
      await assertServed(providerId);
      const engine = engineOf();
      await assertActor(engine, by);
      if (!accountId) refuse('not_bound', 'The person has no id at the vendor.');
      const bound = await bindingRow(engine, input);
      if (bound) return { ok: true, created: false, userId: bound.userId };

      const name = text(input.name).trim();
      // An id sent in place of a name says nothing about who they are.
      // Compared as sent: "Zhang Wei" under the id "zhangwei" is a name.
      if (!name || name === accountId) refuse('no_name', 'The person has no name.');
      const given = text(input.email).trim().toLowerCase();
      if (given && (!/^[^\s@]+@[^\s@]+$/.test(given) || isPlaceholderEmail(given))) refuse('address_unusable', 'The address is not one mail can be sent to.');
      if (given && isConfiguredPlatformAdminEmail(given, resolvePlatformAdminEmails())) {
        refuse('address_of_declared_administrator', 'The address is declared as a platform administrator\'s (OS_PLATFORM_OWNER_EMAIL).');
      }
      const context = (await deps.getAuthContext()) as DoorAuthContext;
      const { runWithTransaction } = await import('@better-auth/core/context');
      // The vendor's own unit of work, on the engine's: what its after-create
      // hooks do (the membership, the audit row) runs once both rows are stored.
      const adapter = {
        ...context.adapter,
        transaction: <T>(work: (trx: unknown) => Promise<T>) => turn(engine, () => work(context.adapter)),
      };
      try {
        const userId = await runAsDirectorySync(providerId, () =>
          runInVendorEndpointScope(context, undefined, () =>
            runWithTransaction(adapter as never, async () => {
              await assertSoleSource(engine);
              await assertAdministratorCanSignInOtherwise(engine, providerId);
              const removedAt = await reading('The removed sign-in methods', () => readRememberedId(engine, providerId, accountId));
              if (removedAt) refuse('remembered', 'This id was linked here before and its sign-in method was removed.', { removedAt });
              if (by.kind === 'sync' && (await reading('Whether a list has to be confirmed', () => owedList(engine, providerId))) !== null) {
                refuse('list_unconfirmed', 'Removed ids of this provider were dropped, so a platform administrator has to confirm the sync\'s list first.');
              }
              if (given) {
                const taken = await reading('The address', () => find(engine, USER, { where: { email: given }, fields: ['id'], limit: 1 }));
                if (taken.length > 0) refuse('address_taken', 'The address already belongs to someone here.');
              }
              await countUndecided(engine, providerId, by);
              const user = await context.internalAdapter.createUser(
                { name, email: given || generatePlaceholderEmail(), emailVerified: false },
                { method: DIRECTORY_SYNC_METHOD },
              );
              const id = text(user?.id);
              if (!id) throw new Error('[directory] the person was not created: a host hook refused the user');
              const account = await context.internalAdapter.createAccount({ userId: id, providerId, accountId });
              if (!account) throw new Error('[directory] the person was not created: a host hook refused the sign-in method');
              if (given) await writeDirectoryAddressRecord(context.adapter as never, id);
              return id;
            })));
        await audit(engine, { action: 'create', providerId, userId, by, event: 'user.directory_created', actsAsSync: true, detail: { placeholderEmail: !given } });
        return { ok: true, created: true, userId };
      } catch (error) {
        // Two runs at once: the store's unique index let one of them in.
        const winner = error instanceof Refusal ? undefined : await bindingRow(engine, input).catch(() => undefined);
        if (winner) return { ok: true, created: false, userId: winner.userId };
        if (given && !(error instanceof Refusal)) {
          const taken = await find(engine, USER, { where: { email: given }, fields: ['id'], limit: 1 }).catch(() => []);
          if (taken.length > 0) refuse('address_taken', 'The address already belongs to someone here.');
        }
        throw error;
      }
    }),

    hold: (input) => answering(async () => {
      const { providerId, by } = input;
      await assertServed(providerId);
      const engine = engineOf();
      await assertActor(engine, by);
      const landed = await acting(providerId, by, () => turn(engine, async () => {
        const { binding, person } = await lockedTarget(engine, input);
        assertNotOwn(by, binding.userId);
        if (binding.heldAt) {
          // An administrator's decision makes a standing hold theirs; the sync's own changes nothing.
          if (by.kind === 'administrator' && !binding.heldBy) await writeHold(engine, binding, { held_by: by.userId });
          return { userId: binding.userId, heldAt: binding.heldAt, alreadyHeld: true };
        }
        await assertAdministratorCanSignInOtherwise(engine, providerId);
        const now = clock();
        if (!isUserBanInForce(person, now.getTime())) await countUndecided(engine, providerId, by);
        await writeHold(engine, binding, {
          held_at: now,
          held_by: by.kind === 'administrator' ? by.userId : null,
          hold_notice_at: null,
          hold_return_from: null,
        });
        return { userId: binding.userId, heldAt: now, alreadyHeld: false };
      }));
      if (!landed.alreadyHeld || by.kind === 'administrator') {
        await audit(engine, { action: 'update', providerId, userId: landed.userId, by, event: 'user.directory_held' });
      }
      return { ok: true, heldAt: landed.heldAt, alreadyHeld: landed.alreadyHeld };
    }),

    disable: (input) => answering(async () => {
      const { providerId, by, kind } = input;
      await assertServed(providerId);
      const engine = engineOf();
      await assertActor(engine, by);
      const userId = await acting(providerId, by, () => turn(engine, async () => {
        const { binding, person } = await lockedTarget(engine, input);
        const now = clock();
        const at = now.getTime();
        assertNotOwn(by, binding.userId);
        if (isUserBanInForce(person, at)) refuse('ban_in_force', 'The person is already banned, and that ban stays as it is.');
        if (await reading('The person\'s own access', () => isPlatformAdministrator(engine, binding.userId))) {
          refuse('platform_administrator', 'The person is a platform administrator, whom a directory sync never disables.');
        }
        if (await reading('The local passwords', () => readIsLastLocalPassword(engine, binding.userId))) {
          refuse('last_local_password', 'The person holds the last local password.');
        }
        const during = binding.heldAt ? bansDuring(binding.heldAt, person, now) : undefined;
        if (by.kind === 'sync' && during?.liftedByHand) {
          refuse('ban_lifted_by_hand', 'An administrator lifted a ban on this person by hand since the sign-in method was held.');
        }
        if (kind !== 'left' && kind !== 'disabled') {
          if (!binding.heldAt || at - binding.heldAt.getTime() < HOLD_BEFORE_DISABLE_MS) {
            refuse('held_too_short', 'A person the directory does not find is disabled only after the sign-in method has been held for a day.');
          }
          const since = later(during?.endedAt ?? null, during?.disableLiftedAt ?? null);
          const noticed = binding.noticeAt;
          if (since && (!noticed || noticed.getTime() <= since.getTime() || at - noticed.getTime() < HOLD_BEFORE_DISABLE_MS)) {
            refuse('notice_due', 'The administrators have to be told again, and a day has to pass, since a ban on this person ended.');
          }
        }
        if (!binding.heldAt) await assertAdministratorCanSignInOtherwise(engine, providerId);
        await countUndecided(engine, providerId, by);
        // The 30 days run from the first disable of this absence, or from the
        // hold where a ban that is not the sync's stood before it.
        const returnFrom = binding.returnFrom ?? (binding.heldAt && during?.endedAt ? binding.heldAt : now);
        await writeHold(engine, binding, {
          ...(binding.heldAt ? {} : { held_at: now, held_by: null, hold_notice_at: null }),
          // What an administrator decides is theirs to end, over a hold the sync placed too.
          ...(by.kind === 'administrator' && !binding.heldBy ? { held_by: by.userId } : {}),
          hold_return_from: returnFrom,
        });
        await applyUserBan(engineUserBanWriter(engine), binding.userId, { banReason: null, banExpires: null, banCause: DIRECTORY_SYNC_BAN_CAUSE });
        return binding.userId;
      }));
      // The ban has landed: what fails from here on is reported, never undone.
      const ended = await acting(providerId, by, async () => {
        const context = (await deps.getAuthContext()) as DoorAuthContext;
        let sessionsEnded = true;
        try {
          await runInVendorEndpointScope(context, undefined, () => context.internalAdapter.deleteUserSessions(userId));
        } catch (error) {
          sessionsEnded = false;
          deps.logger?.warn(`[directory] user ${userId} was disabled, but their sessions were not all ended. Ban them by hand to end the rest.`, {
            error: (error as Error)?.message,
          });
        }
        const ran = await endWhatTheBannedAccountRan(
          { getDataEngine: () => engine, ...(deps.logger ? { logger: deps.logger } : {}) },
          by.kind === 'administrator' ? { id: by.userId } : { id: directorySyncPrincipal(providerId), servicePrincipal: true },
          userId,
        );
        return sessionsEnded ? ran : { ...ran, failed: ran.failed + 1, complete: false };
      });
      await audit(engine, {
        action: 'update', providerId, userId, by, event: 'user.directory_disabled',
        detail: {
          answer: kind,
          suspendedServiceAccounts: ended.serviceAccounts,
          revokedOwnedApps: ended.ownedApps,
          revokedScimCredentials: ended.scimCredentials,
          revocationComplete: ended.complete,
        },
      });
      return { ok: true, ended };
    }),

    noticeGiven: (input) => answering(async () => {
      await assertServed(input.providerId);
      const engine = engineOf();
      const kept = await runAsDirectorySync(input.providerId, () => turn(engine, async () => {
        const { binding, person } = await lockedTarget(engine, input);
        if (!binding.heldAt) refuse('not_held', 'The sign-in method is not held.');
        const now = clock();
        if (isUserBanInForce(person, now.getTime())) return false;
        await writeHold(engine, binding, { hold_notice_at: now });
        return true;
      }));
      return { ok: true, kept };
    }),

    restore: (input) => answering(async () => {
      const { providerId, by } = input;
      await assertServed(providerId);
      const engine = engineOf();
      await assertActor(engine, by);
      const landed = await acting(providerId, by, () => turn(engine, async () => {
        const { binding, person } = await lockedTarget(engine, input);
        assertNotOwn(by, binding.userId);
        const disabled = Boolean(person.banned) && isDirectorySyncBan(person);
        if (by.kind === 'sync') {
          if (binding.heldBy) refuse('held_by_administrator', 'An administrator held this sign-in method, and an administrator ends that.');
          if (await reading('The person\'s own access', () => isPlatformAdministrator(engine, binding.userId))) {
            refuse('platform_administrator', 'The person is a platform administrator, whose return another platform administrator confirms.');
          }
          // A disable with no hold is none the sync can date, so it is an administrator's to lift.
          const from = binding.returnFrom ?? binding.heldAt;
          if ((disabled && !from) || (from && clock().getTime() - from.getTime() > AUTOMATIC_RETURN_MS)) {
            refuse('return_expired', 'The 30 days in which a return restores by itself have passed.');
          }
        }
        if (binding.heldAt) await writeHold(engine, binding, { held_at: null, held_by: null, hold_notice_at: null, hold_return_from: null });
        if (disabled) await runAsBanLiftHand('directory-restore', () => applyUserUnban(engineUserBanWriter(engine), binding.userId));
        return { userId: binding.userId, holdEnded: binding.heldAt !== null, disableLifted: disabled };
      }));
      if (landed.holdEnded || landed.disableLifted) {
        await audit(engine, {
          action: 'update', providerId, userId: landed.userId, by, event: 'user.directory_restored',
          detail: { holdEnded: landed.holdEnded, disableLifted: landed.disableLifted },
        });
      }
      return { ok: true, holdEnded: landed.holdEnded, disableLifted: landed.disableLifted };
    }),

    releaseId: (input) => answering(async () => {
      const { providerId, accountId, by } = input;
      await assertServed(providerId);
      const engine = engineOf();
      await assertActor(engine, by, { administratorOnly: true });
      const administrator = (by as { userId: string }).userId;
      return runAttributedToUser(administrator, async () => {
        const userId = await turn(engine, async () => {
          const { binding } = await lockedTarget(engine, input);
          assertNotOwn(by, binding.userId);
          await withoutRememberingIds(() => engine.delete(ACCOUNT, { where: { id: binding.id }, ...SYSTEM }));
          await forgetId(engine, providerId, accountId);
          return binding.userId;
        });
        await emitAuthSessionAuditEvent(deps.getAuditSink(), {
          action: 'identity_unlinked',
          userId,
          actor: administrator,
          context: { provider_id: providerId },
        });
        const ended = await revokeSessionsAndApiKeys(engine as never, userId, {
          auditActorId: administrator,
          ...(deps.logger ? { logger: deps.logger } : {}),
        });
        await audit(engine, {
          action: 'update', providerId, userId, by, event: 'user.directory_id_released',
          detail: {
            revokedSessions: ended.sessions,
            revokedApiKeys: ended.apiKeys,
            revokedSignInAccounts: ended.signInAccounts,
            revokedAuthorizedApps: ended.authorizedApps,
            revokedOwnedApps: ended.ownedApps,
            revokedScimCredentials: ended.scimCredentials,
            revokedCalendarLinks: ended.calendarLinks,
            revocationComplete: ended.complete,
          },
        });
        return { ok: true as const, complete: ended.complete };
      });
    }),

    allowRemovedId: (input) => answering(async () => {
      await assertServed(input.providerId);
      const engine = engineOf();
      await assertActor(engine, input.by, { administratorOnly: true });
      await reading('The removed sign-in methods', () => readRememberedId(engine, input.providerId, input.accountId));
      await acting(input.providerId, input.by, () => forgetId(engine, input.providerId, input.accountId));
      // The id itself is nobody's to read here, so the row names the provider alone.
      await audit(engine, { action: 'delete', providerId: input.providerId, userId: null, by: input.by, event: 'directory.removed_id_allowed' });
      return { ok: true };
    }),

    dropRemovedIds: (input) => answering(async () => {
      await assertOwnPeople();
      const engine = engineOf();
      await assertActor(engine, input.by, { administratorOnly: true });
      const count = await acting(input.providerId, input.by, () => turn(engine, async () => {
        await oweList(engine, input.providerId);
        return input.which === 'all'
          ? forgetProvidersIds(engine, input.providerId)
          : reading('The removed ids', () => forgetUnreadableIds(engine, input.providerId));
      }));
      await audit(engine, { action: 'delete', providerId: input.providerId, userId: null, by: input.by, event: 'directory.removed_ids_dropped', detail: { which: input.which, count } });
      return { ok: true };
    }),

    confirmList: (input) => answering(async () => {
      await assertServed(input.providerId);
      const engine = engineOf();
      await assertActor(engine, input.by, { administratorOnly: true });
      const owed = await acting(input.providerId, input.by, () => turn(engine, async () => {
        const standing = await reading('Whether a list has to be confirmed', () => owedList(engine, input.providerId));
        if (standing === null) return false;
        if (standing !== input.listOwed) refuse('list_unconfirmed', 'Removed ids of this provider were dropped after this list was made.');
        await settleList(engine, input.providerId);
        return true;
      }));
      if (owed) await audit(engine, { action: 'update', providerId: input.providerId, userId: null, by: input.by, event: 'directory.list_confirmed' });
      return { ok: true };
    }),

    declareSync(providerId, isOn) {
      syncs.set(providerId, isOn);
    },

    async isAnySyncOn() {
      for (const isOn of syncs.values()) {
        try {
          if (await isOn()) return true;
        } catch {
          return true;
        }
      }
      return false;
    },
  };
  return door;
}
