// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#23287 — ruling C′ item 2] The administrator's forced password reset
 * carries an explicit "revoke the user's sessions and API keys" switch.
 *
 * ## Why an explicit revocation, and why it is not the posture gate
 *
 * The forced reset raises `PASSWORD_RESET_REQUIRED`, a `credential`-scope
 * posture (`AUTH_GATE_SCOPES`): it holds the user's password sign-in until
 * they change the password, and it does NOT hold their API keys. That is right
 * for a routine reset and wrong for the reset an administrator issues because
 * they suspect the account is compromised — a key that outlives that reset is
 * the hole the reset was meant to close. So the act itself carries the
 * revocation, as an explicit switch, rather than the posture gate silently
 * widening to every credential.
 *
 * ## What this module does
 *
 * Every way back in (keys, linked sign-ins, authorized apps) is ended before
 * any session is, every set is read whole a page at a time with no row cap,
 * and the revocation goes round again until a round ends nothing
 * ({@link revokeSessionsAndApiKeys}).
 *
 * - Every live `sys_session` row that acts for the user is revoked through the
 *   existing mechanism (ADR-0069 D4, the shape `enforceSessionControls` and
 *   `membership-ended-session.ts` write): `expires_at` a second in the past,
 *   plus `revoked_at` / `revoke_reason` for the audit trail. better-auth's
 *   session read then answers `null` and the next request is unauthenticated.
 *   That is the user's own sessions and every session the user opened acting
 *   as another account (`impersonated_by`, {@link endSessionsActingFor}), walked
 *   by key, so every one is reached however many rows the user holds and
 *   whatever rows leave the set while it is read.
 * - Every unrevoked `sys_api_key` row the user owns is revoked: `revoked: true`,
 *   the flag the key-admission seam (`resolveApiKeyAdmission`) filters on, so
 *   the very next call with the key resolves no principal. The same write
 *   stamps `revoked_reason: admin_password_reset`, the one place that reason
 *   is ever set: it is what tells the restore door
 *   (`api-key-restore-guard.ts`) that only a platform administrator may reopen
 *   the key, because the reset may answer a compromise and the owner's account
 *   is the one in question. A key already revoked before the reset is not
 *   written, so its reason (none) stays truthful.
 *   The boot-time retirement of a development-seed credential
 *   (`dev-seed-credential-retirement.ts`) runs this same revocation with its
 *   own reason, `dev_seed_retired` ({@link DEV_SEED_RETIRED_REVOKE_REASON}),
 *   on sessions and keys alike, since no administrator reset anything there;
 *   a key it revoked is restored by a platform administrator only, as one a
 *   forced reset revoked.
 *
 * - Every sign-in account linked to the user other than its password
 *   (`sys_account` rows of a provider other than `credential`: a social,
 *   generic OAuth or single-sign-on link) is deleted, as a completed
 *   self-service reset deletes them (`password-reset-ends-added-access.ts`):
 *   a reset ends what the account added before it, and a link someone else
 *   added is a way in that would outlive the reset. The password row the
 *   reset just wrote is never touched.
 * - Every app authorized to the user and every device sign-in approved for it
 *   and not yet collected is ended, as a completed self-service reset ends
 *   them, through the same arm (`password-reset-ends-added-access.ts`
 *   {@link endOAuthGrants}), in the store every reset chooses the same way
 *   ({@link resetOAuthGrantStore}): the user's stored consents, refresh
 *   tokens, stored access tokens and device codes, read and deleted through
 *   this engine as the project database holds them, whatever plugins are
 *   mounted now. A grant row is the user's whether or not the plugin that
 *   wrote it is mounted; a store whose table the database does not hold has
 *   no row to end. With no engine that can read, they are ended through the
 *   vendor's adapter the caller hands (`opts.oauthFallback`: the
 *   administrator's route hands better-auth's own; the operator's reset has
 *   none), and the outcome stays incomplete.
 * - Every OAuth application the user registered is disabled and every SCIM
 *   connection credential the user minted is revoked, as a completed
 *   self-service reset does, through the same arm
 *   (`password-reset-ends-added-access.ts` {@link endWhatTheAccountRegistered}),
 *   read and written through this engine by the rows' own `user_id`: an app
 *   another account registered and a credential another administrator minted
 *   are never touched. A platform administrator may enable a disabled app
 *   again; a revoked credential stays revoked, and its connection's
 *   provisioning waits for a new one. With `opts.auditActorId` (the
 *   administrator's route hands its actor), each credential revoked writes
 *   the `scim_credential_revoked` audit row the credential door's own revoke
 *   writes, naming that actor; the operator's command names no actor and
 *   writes none.
 *
 * Unlike the posture refusal (ruling item 4, "the refusal is not a
 * revocation"), this IS a revocation: a revoked key stays revoked after the
 * password change, and the owner mints a replacement; an unlinked provider is
 * linked again by its owner; an app is authorized again by its owner; a
 * disabled application is enabled again by a platform administrator; a
 * revoked SCIM credential is replaced by a newly minted one.
 *
 * ## The outcome is the CALLER's, and it is never silent
 *
 * The password is already set when this runs, so a refused write must not turn
 * the reset into a failure. But an administrator who switched revocation on
 * believes the credentials are dead, so every write that did not land is
 * counted in the returned outcome (`complete: false`, `failed`), which the
 * endpoint returns in its response body — the requester is told. The warn line
 * is the operator's copy of the same fact.
 */

import { SystemObjectName } from '@objectstack/spec/system';
import {
  endOAuthGrants,
  endWhatTheAccountRegistered,
  type EndedOAuthGrants,
  type EndedRegistrations,
  type MountedOAuthGrants,
  type RegistrationStore,
  resetOAuthGrantStore,
} from './password-reset-ends-added-access.js';

/**
 * The reason an administrator's forced reset records: `sys_session.revoke_reason`
 * on each session it ends, and `sys_api_key.revoked_reason` on each key it
 * revokes. One value, both tables.
 */
export const FORCED_RESET_REVOKE_REASON = 'admin_password_reset';

/**
 * The reason the boot-time retirement of a development-seed credential
 * records (`dev-seed-credential-retirement.ts`), on the same two columns: a
 * server outside development mode retired what the seed issued, and no
 * administrator reset any password. A key carrying it is restored by a
 * platform administrator only, exactly as one carrying
 * {@link FORCED_RESET_REVOKE_REASON} (`api-key-restore-guard.ts`).
 */
export const DEV_SEED_RETIRED_REVOKE_REASON = 'dev_seed_retired';

/** The reasons this module's revocation can record. */
export type ForcedRevocationReason = typeof FORCED_RESET_REVOKE_REASON | typeof DEV_SEED_RETIRED_REVOKE_REASON;

/** How many rows of one kind one read of this revocation asks for; every row is read, a page at a time. */
const DEFAULT_PAGE_SIZE = 500;

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The provider id of the account's local password row, which the revocation never touches. */
const CREDENTIAL_PROVIDER_ID = 'credential';

/** The slice of the data engine this module uses. */
export interface ForcedResetRevocationEngine {
  find?(object: string, query?: unknown, opts?: unknown): Promise<unknown>;
  findOne?(object: string, query?: unknown, opts?: unknown): Promise<unknown>;
  update(object: string, doc: Record<string, unknown>, opts?: unknown): Promise<unknown>;
  delete?(object: string, options?: unknown): Promise<unknown>;
  /** The audit row a revoked SCIM credential writes; absent ⇒ none written. */
  insert?(object: string, data: Record<string, unknown>, opts?: unknown): Promise<unknown>;
  getSchema?(object: string): unknown;
}

/** What the revocation did. Counts are rows really written. */
export interface ForcedResetRevocationOutcome {
  /** Sessions revoked: the user's own, and those it opened acting as another account. */
  sessions: number;
  /** API keys revoked. */
  apiKeys: number;
  /** Linked sign-in accounts (any provider but `credential`) deleted. */
  signInAccounts: number;
  /**
   * Apps the user had authorized whose consent was deleted. Their refresh
   * tokens, stored access tokens and the user's approved device sign-ins are
   * ended with them; a grant that could not be ended counts in `failed`.
   */
  authorizedApps: number;
  /** OAuth applications the user registered that were disabled. */
  ownedApps: number;
  /** SCIM connection credentials the user minted that were revoked. */
  scimCredentials: number;
  /** Rows the revocation meant to write and could not (read or write refused). */
  failed: number;
  /**
   * `true` only when every live session, every unrevoked key, every linked
   * sign-in account, every OAuth grant, every enabled OAuth application the
   * user registered and every active SCIM credential it minted was ended. `false`
   * whenever a read or a write did not land, or the
   * engine offers no read surface at all — a revocation that cannot be
   * measured is never reported as complete.
   */
  complete: boolean;
}

function rowsOf(result: unknown): Array<Record<string, any>> {
  if (Array.isArray(result)) return result as Array<Record<string, any>>;
  const value = (result as { value?: unknown } | null)?.value;
  if (Array.isArray(value)) return value as Array<Record<string, any>>;
  const records = (result as { records?: unknown } | null)?.records;
  return Array.isArray(records) ? (records as Array<Record<string, any>>) : [];
}

/**
 * The self-service reset's own arm for the OAuth grants and device sign-ins;
 * it throws on a read or a delete that does not land, which the outcome
 * counts in `failed` instead. The apps whose consent was deleted before the
 * failure are counted all the same: the arm counts each row as it deletes it.
 */
async function endAuthorizedApps(
  outcome: ForcedResetRevocationOutcome,
  oauth: MountedOAuthGrants | undefined,
  userId: string,
): Promise<{ ended: number; failed: number }> {
  const ended: EndedOAuthGrants = { authorizedApps: 0, oauthTokens: 0, deviceCodes: 0 };
  let failed = 0;
  try {
    await endOAuthGrants(oauth, userId, ended);
  } catch {
    failed = 1;
  }
  outcome.authorizedApps += ended.authorizedApps;
  return { ended: ended.authorizedApps + ended.oauthTokens + ended.deviceCodes, failed };
}

/**
 * The self-service reset's own arm for the OAuth applications the user
 * registered and the SCIM credentials it minted; it throws on a read or a
 * write that does not land, which the outcome counts in `failed` instead. What
 * it ended before the failure is counted all the same: the arm names each row
 * as it ends it. An engine with no single-row read is read through `find`.
 * With an `auditActorId`, each credential revoked is recorded against it.
 */
async function endRegistrations(
  outcome: ForcedResetRevocationOutcome,
  engine: ForcedResetRevocationEngine & { find(object: string, query?: unknown, opts?: unknown): Promise<unknown> },
  userId: string,
  opts: { logger?: { warn(msg: string): void }; auditActorId?: string },
): Promise<void> {
  const store = registrationStoreOf(engine);
  const ended: EndedRegistrations = { ownedApps: [], scimCredentials: [] };
  const trail = opts.auditActorId
    ? { actorId: opts.auditActorId, warn: opts.logger ? (message: string) => opts.logger?.warn(message) : undefined }
    : undefined;
  try {
    await endWhatTheAccountRegistered(store, userId, ended, trail);
  } catch {
    outcome.failed += 1;
  }
  outcome.ownedApps = ended.ownedApps.length;
  outcome.scimCredentials = ended.scimCredentials.length;
}

/**
 * The data engine as the store {@link endWhatTheAccountRegistered} reads and
 * writes through: an engine with no single-row read is read through `find`.
 * Shared by every caller of that arm that holds a plain engine: the forced
 * resets here, and the removal of an account (`removed-account-registrations.ts`).
 */
export function registrationStoreOf(
  engine: ForcedResetRevocationEngine & { find(object: string, query?: unknown, opts?: unknown): Promise<unknown> },
): RegistrationStore {
  return {
    find: (object, query, opts) => engine.find(object, query, opts),
    findOne: async (object, query, opts) =>
      (engine.findOne
        ? ((await engine.findOne(object, query, opts)) as Record<string, unknown> | null)
        : (rowsOf(await engine.find(object, { ...query, limit: 1 }, opts))[0] ?? null)),
    update: (object, data, opts) => engine.update(object, data, opts),
    ...(typeof engine.insert === 'function' ? { insert: engine.insert.bind(engine) } : {}),
    ...(typeof engine.getSchema === 'function' ? { getSchema: engine.getSchema.bind(engine) } : {}),
  };
}

/** Whether a `sys_session` row still admits: not tombstoned, not expired. */
export function isLiveSession(row: Record<string, any>, now: number): boolean {
  if (row.revoked_at) return false;
  if (row.expires_at && new Date(row.expires_at).getTime() <= now) return false;
  return true;
}

/**
 * Read every row of `object` that `where` selects, a page at a time, and hand
 * each row to `visit` once. Returns `false` when a read did not finish, so a
 * selected row may remain unread. Never throws on a read; `visit` must not
 * throw.
 *
 * The walk goes by key, never by offset: a page is the next rows ordered by
 * `id` whose `id` is past the last one read, so a row that leaves the set
 * between two reads (deleted, revoked, tombstoned, by this walk or by another
 * writer) cannot shift a later row out of reach, and no number of rows stops
 * it short. A full page that brings no row not already read means the engine
 * is not paging; the walk stops there and reports the read unfinished, so no
 * caller claims a completeness it did not reach.
 */
async function walkByKey(
  engine: ForcedResetRevocationEngine & { find(object: string, query?: unknown, opts?: unknown): Promise<unknown> },
  object: string,
  where: Record<string, unknown>,
  fields: string[],
  pageSize: number,
  visit: (row: Record<string, any>, id: string) => Promise<void>,
): Promise<boolean> {
  const seen = new Set<string>();
  let after: string | undefined;
  for (;;) {
    const query: Record<string, unknown> = { ...where };
    if (after !== undefined) query.id = { $gt: after };
    let page: Array<Record<string, any>>;
    try {
      page = rowsOf(
        await engine.find(
          object,
          { where: query, fields, orderBy: [{ field: 'id', order: 'asc' }], limit: pageSize },
          { context: SYSTEM_CTX },
        ),
      );
    } catch {
      return false;
    }
    let fresh = 0;
    for (const row of page) {
      const id = row?.id ? String(row.id) : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      fresh += 1;
      await visit(row, id);
    }
    if (page.length < pageSize) return true;
    const last = page[page.length - 1]?.id;
    if (fresh === 0 || !last) return false;
    after = String(last);
  }
}

/** What {@link endSessionsActingFor} did. */
export interface EndedSessions {
  /** Live sessions tombstoned. */
  ended: number;
  /** Live sessions whose tombstone write was refused. */
  failed: number;
  /** `false` when a read did not finish, so a live session may remain. */
  read: boolean;
}

/**
 * Tombstone every live `sys_session` row that acts for `userId`: the rows it
 * signed in as itself (`user_id`), and the rows it opened acting as another
 * account (`impersonated_by`), which read as that account and act for this
 * one. Never throws.
 *
 * Each set is walked by key ({@link walkByKey}), so every row is reached
 * however many the user holds and whatever rows leave the set while it is
 * read. That is also why the query itself filters to unrevoked rows
 * (`revoked_at: null`): the walk does not depend on the set staying put.
 * Expiry is judged on each row read ({@link isLiveSession}), not in the query:
 * a row with no readable `expires_at` reads as live, which an
 * `expires_at: { $gt: … }` predicate would narrow away.
 */
export async function endSessionsActingFor(
  engine: ForcedResetRevocationEngine & { find(object: string, query?: unknown, opts?: unknown): Promise<unknown> },
  userId: string,
  opts: {
    pageSize?: number;
    now?: number;
    /** The `revoke_reason` each tombstone records. Absent ⇒ {@link FORCED_RESET_REVOKE_REASON}. */
    reason?: ForcedRevocationReason;
    /** Sessions an earlier pass already ended: neither written nor counted again. */
    endedIds?: Set<string>;
  } = {},
): Promise<EndedSessions> {
  const endedIds = opts.endedIds ?? new Set<string>();
  const reason = opts.reason ?? FORCED_RESET_REVOKE_REASON;
  const pageSize = Math.max(1, opts.pageSize ?? DEFAULT_PAGE_SIZE);
  const now = opts.now ?? Date.now();
  const result: EndedSessions = { ended: 0, failed: 0, read: true };
  for (const column of ['user_id', 'impersonated_by'] as const) {
    const read = await walkByKey(
      engine,
      SystemObjectName.SESSION,
      { [column]: userId, revoked_at: null },
      ['id', 'expires_at', 'revoked_at'],
      pageSize,
      async (row, id) => {
        if (endedIds.has(id) || !isLiveSession(row, now)) return;
        try {
          await engine.update(
            SystemObjectName.SESSION,
            {
              id,
              expires_at: new Date(now - 1000),
              revoked_at: new Date(now),
              revoke_reason: reason,
            },
            { context: SYSTEM_CTX },
          );
          endedIds.add(id);
          result.ended += 1;
        } catch {
          result.failed += 1;
        }
      },
    );
    if (!read) result.read = false;
  }
  return result;
}

/** What one pass over one kind of row did. */
interface ArmPass {
  /** Rows ended for the first time: a row an earlier pass ended is neither written nor counted again. */
  ended: number;
  failed: number;
  read: boolean;
}

/**
 * Revoke every unrevoked `sys_api_key` row of `userId`, walked by key
 * ({@link walkByKey}): every key the admission seam would admit, a `revoked`
 * flag that is false or null (it refuses only `true`/`1`, and a null reads as
 * live).
 */
async function revokeApiKeys(
  engine: ForcedResetRevocationEngine & { find(object: string, query?: unknown, opts?: unknown): Promise<unknown> },
  userId: string,
  pageSize: number,
  reason: ForcedRevocationReason,
  endedIds: Set<string>,
): Promise<ArmPass> {
  const pass: ArmPass = { ended: 0, failed: 0, read: true };
  pass.read = await walkByKey(
    engine,
    SystemObjectName.API_KEY,
    { user_id: userId, $or: [{ revoked: false }, { revoked: null }] },
    ['id', 'revoked'],
    pageSize,
    async (row, id) => {
      if (endedIds.has(id) || row.revoked === true || row.revoked === 1) return;
      try {
        await engine.update(SystemObjectName.API_KEY, { id, revoked: true, revoked_reason: reason }, { context: SYSTEM_CTX });
        endedIds.add(id);
        pass.ended += 1;
      } catch {
        pass.failed += 1;
      }
    },
  );
  return pass;
}

/**
 * Delete every `sys_account` row of `userId` other than its password, walked
 * by key ({@link walkByKey}). The password row is never touched.
 */
async function unlinkSignInAccounts(engine: ForcedResetRevocationEngine & { find(object: string, query?: unknown, opts?: unknown): Promise<unknown> }, userId: string, pageSize: number, endedIds: Set<string>): Promise<ArmPass> {
  const pass: ArmPass = { ended: 0, failed: 0, read: true };
  pass.read = await walkByKey(
    engine,
    SystemObjectName.ACCOUNT,
    { user_id: userId, provider_id: { $ne: CREDENTIAL_PROVIDER_ID } },
    ['id', 'provider_id'],
    pageSize,
    async (row, id) => {
      if (endedIds.has(id) || row.provider_id === CREDENTIAL_PROVIDER_ID) return;
      if (typeof engine.delete !== 'function') {
        pass.failed += 1;
        return;
      }
      try {
        await engine.delete(SystemObjectName.ACCOUNT, { where: { id }, context: SYSTEM_CTX });
        endedIds.add(id);
        pass.ended += 1;
      } catch {
        pass.failed += 1;
      }
    },
  );
  return pass;
}

/**
 * How many times the revocation goes round (the ways back in, then the
 * sessions) before it stops and reports itself incomplete. A round that ends
 * nothing closes the revocation; an ordinary reset needs two.
 */
const MAX_REVOCATION_ROUNDS = 3;

/**
 * Revoke every unrevoked API key of `userId`, unlink every sign-in account
 * linked to it other than its password, end its OAuth grants and then revoke
 * every live session that acts for it ({@link endSessionsActingFor}), in that
 * order, round after round until a round ends nothing (at most
 * {@link MAX_REVOCATION_ROUNDS}; one that never settles is reported
 * incomplete); then disable the OAuth applications it registered and revoke
 * the SCIM credentials it minted. Every set is read whole, by key. Never
 * throws; the outcome says what landed.
 */
export async function revokeSessionsAndApiKeys(
  engine: ForcedResetRevocationEngine | undefined,
  userId: string,
  opts: {
    logger?: { warn(msg: string): void };
    /** How many rows of one kind one read asks for: the page size; every row is read, a page at a time. */
    maxRowScan?: number;
    /**
     * better-auth's own grant store ({@link vendorOAuthGrants}), where the
     * user's OAuth grants are ended when the engine cannot read
     * ({@link resetOAuthGrantStore}). Absent there, no grant is read.
     */
    oauthFallback?: MountedOAuthGrants;
    /** Who each revoked SCIM credential's audit row names: the administrator who forced the reset. Absent ⇒ none written. */
    auditActorId?: string;
    /**
     * The reason each ended session (`revoke_reason`) and each revoked key
     * (`revoked_reason`) records. Absent ⇒ {@link FORCED_RESET_REVOKE_REASON},
     * an administrator's forced reset; the development-seed retirement passes
     * {@link DEV_SEED_RETIRED_REVOKE_REASON}.
     */
    reason?: ForcedRevocationReason;
  } = {},
): Promise<ForcedResetRevocationOutcome> {
  const reason = opts.reason ?? FORCED_RESET_REVOKE_REASON;
  const outcome: ForcedResetRevocationOutcome = {
    sessions: 0,
    apiKeys: 0,
    signInAccounts: 0,
    authorizedApps: 0,
    ownedApps: 0,
    scimCredentials: 0,
    failed: 0,
    complete: false,
  };
  if (!engine || typeof engine.find !== 'function' || !userId) {
    const grants = userId ? resetOAuthGrantStore(engine, opts.oauthFallback) : undefined;
    opts.logger?.warn(
      '[AuthPlugin] forced reset: the user\'s sessions, API keys, linked sign-in accounts, '
        + (grants ? '' : 'authorized apps, ')
        + 'registered OAuth applications and minted SCIM credentials were NOT revoked — the data '
        + 'engine offers no read surface, so they could not be found. The password reset itself landed. '
        + 'Remedy: wire the ObjectQL engine into the auth plugin.',
    );
    // The grants are ended all the same in the store the caller handed, and
    // the outcome stays incomplete.
    if (grants) outcome.failed += (await endAuthorizedApps(outcome, grants, userId)).failed;
    return outcome;
  }
  const pageSize = Math.max(1, opts.maxRowScan ?? DEFAULT_PAGE_SIZE);
  const now = Date.now();
  const reading = engine as Parameters<typeof endSessionsActingFor>[0];
  const grants = resetOAuthGrantStore(engine, opts.oauthFallback);
  let incomplete = false;
  let failed = 0;
  const ended = { keys: new Set<string>(), links: new Set<string>(), sessions: new Set<string>() };

  // Every way back in is ended before any session is: a session an unended
  // way in opens after the session walk is past it would outlive the reset.
  // And a round ends only once a whole round ends nothing, since a session
  // that was live while the ways in were read can add one back before it is
  // ended. Only the last round's refusals and unfinished reads stand: a row a
  // later round ended is ended. A round settles when it ends no row an
  // earlier round had not.
  let settled = false;
  for (let round = 0; round < MAX_REVOCATION_ROUNDS && !settled; round += 1) {
    failed = 0;
    incomplete = false;

    // ── API keys ──────────────────────────────────────────────────────────
    const keys = await revokeApiKeys(reading, userId, pageSize, reason, ended.keys);
    outcome.apiKeys += keys.ended;

    // ── Linked sign-in accounts ───────────────────────────────────────────
    const links = await unlinkSignInAccounts(reading, userId, pageSize, ended.links);
    outcome.signInAccounts += links.ended;

    // ── Authorized apps and device sign-ins ──────────────────────────────
    const apps = await endAuthorizedApps(outcome, grants, userId);

    // ── Sessions, last ────────────────────────────────────────────────────
    const sessions = await endSessionsActingFor(reading, userId, { pageSize, now, reason, endedIds: ended.sessions });
    outcome.sessions += sessions.ended;

    failed = keys.failed + links.failed + apps.failed + sessions.failed;
    incomplete = !keys.read || !links.read || !sessions.read;
    settled = keys.ended + links.ended + apps.ended + sessions.ended === 0;
  }
  if (!settled) incomplete = true;
  outcome.failed += failed;

  // ── Registered OAuth applications and minted SCIM credentials ──────────
  await endRegistrations(outcome, engine as Parameters<typeof endRegistrations>[1], userId, opts);

  outcome.complete = !incomplete && outcome.failed === 0;
  if (!outcome.complete) {
    opts.logger?.warn(
      `[AuthPlugin] forced reset for user ${userId}: revocation INCOMPLETE — ${outcome.sessions} session(s) `
        + `and ${outcome.apiKeys} API key(s) revoked, ${outcome.signInAccounts} linked sign-in account(s) `
        + `unlinked, ${outcome.authorizedApps} authorized app(s) ended, ${outcome.ownedApps} registered OAuth `
        + `application(s) disabled, ${outcome.scimCredentials} minted SCIM credential(s) revoked, `
        + `${outcome.failed} write(s) refused`
        + (incomplete ? ', and a read did not finish or the revocation did not settle' : '')
        + '. The password reset itself landed; credentials that were not revoked still work. '
        + 'Remedy: revoke the remaining sessions and keys, unlink the remaining sign-in accounts and '
        + 'withdraw the remaining authorized apps, disable the remaining OAuth applications the user registered '
        + 'and revoke the remaining SCIM credentials it minted by hand, and check write access on sys_session / '
        + 'sys_api_key / sys_account / the OAuth and device stores / sys_oauth_application / '
        + 'sys_scim_connection_credential.',
    );
  }
  return outcome;
}
