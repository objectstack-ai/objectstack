// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every session a single sign-on provider vouched for ends when the provider
 * is deleted, including sessions opened before this release.
 *
 * Deleting a provider ends the live sessions that record it
 * (`sso-provider-lifecycle.ts`, "Deleting a provider"); each session an SSO
 * sign-in opens records its provider (`sso-session-provider.ts`). A session
 * opened before sessions recorded their provider names none, and nothing on
 * the row tells how it was signed in. So once per deployment, at the first
 * boot that carries this step, the people who sign in through single sign-on
 * are asked to sign in once more: their live sessions that name no provider
 * are ended ({@link SSO_SIGN_IN_RENEWAL_REVOKE_REASON}). Every session they
 * open from then on names its provider, and the delete rule holds for all of
 * them. A session such a person opened with a password or a sign-in link
 * names no provider either, and ends with the rest: the price is one more
 * sign-in, once.
 *
 * ## Who signs in through single sign-on
 *
 * The deployment first has to have had SSO sign-ins: a `sys_sso_provider` row,
 * or a session that records a provider (ended ones included). Without either,
 * nothing is ended and the step is recorded as done. With one, a session's
 * owner counts when any of these holds:
 *
 *   - a `sys_account` row links them to a provider that exists;
 *   - a session of theirs records a provider (they signed in through one
 *     since sessions recorded it, perhaps one since deleted);
 *   - `sys_user.source` reads `idp_provisioned`: a federated identity with no
 *     local password, which stays so after a provider delete unlinks it;
 *   - no `sys_account` row links them to anything: deleting a provider deletes
 *     its links, so an SSO-only person whose provider is gone reads so. A
 *     person who signs in only by link or code reads so too, and signs in once
 *     more.
 *
 * ## Once, and what a failure does
 *
 * The step is recorded in the deployment ledger (`sys_migration`,
 * {@link SSO_SIGN_IN_RENEWAL_MIGRATION_ID}) through the helpers the membership
 * decisions use (`membership-backfill-ledger.ts`), after it ran to the end; a
 * later boot reads the record and ends nothing. Only sessions opened before
 * the step started are judged, so a sign-in during it is left alone. A step
 * that fails part way is not recorded and runs again at the next boot; what
 * it already ended stays ended. Two nodes booting together may both run it:
 * each write matches only sessions still live, and the second record is
 * refused by the ledger's key and read back as recorded.
 *
 * With no ledger on the kernel the step does not run (it could not be kept to
 * once), and with a ledger that cannot be read it waits for the next boot;
 * both are said at `warn`. A step that fails is said at `error`: sessions the
 * rule should reach stay live while nothing looks wrong. The step reads and
 * writes `sys_session` rows, as the delete does.
 */

import type { IDataEngine } from '@objectstack/core';
import { withSystemContext } from './objectql-adapter.js';
import { SSO_PROVIDER_OBJECT } from './sso-client-secret.js';
import { SESSION_SSO_PROVIDER_FIELD } from './sso-session-provider.js';
import {
  eachPage,
  isLiveSession,
  registered,
  revokeSessions,
  rowsOf,
  text,
} from './sso-provider-lifecycle.js';
import {
  buildLedgerDecisionRecord,
  readLedgerDecision,
  recordLedgerDecision,
} from './membership-backfill-ledger.js';

const ACCOUNT_OBJECT = 'sys_account';
const SESSION_OBJECT = 'sys_session';
const USER_OBJECT = 'sys_user';

/** The `sys_user.source` of a federated identity with no local password (`scim-identity-source.ts`). */
const FEDERATED_SOURCE = 'idp_provisioned';

/** The deployment-ledger row that records the step ran. */
export const SSO_SIGN_IN_RENEWAL_MIGRATION_ID = 'sso-sign-in-renewal';

/** The `sys_session.revoke_reason` of a session the step ended: its owner signs in once more. */
export const SSO_SIGN_IN_RENEWAL_REVOKE_REASON = 'sso_sign_in_renewal';

/** What one run of the step did. */
export interface SsoSignInRenewal {
  /** Whether the deployment has had SSO sign-ins; without them nothing is judged. */
  ssoSignIns: boolean;
  /** Live sessions ended. */
  revokedSessions: number;
}

/** The logger the step reports through. */
export interface SsoSignInRenewalLogger {
  info?: (message: string, meta?: Record<string, unknown>) => void;
  /** The fallback when the host's sink carries no `error`: a failed step is never silent. */
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error?: (message: string, meta?: Record<string, unknown>) => void;
}

/** What the step answers at boot. */
export type SsoSignInRenewalStatus =
  /** It ran and its record landed (or another node's did). */
  | 'ran'
  /** It ran, and its record did not land: the next boot runs it again. */
  | 'ran-unrecorded'
  /** The ledger records it: nothing was read or ended. */
  | 'already-run'
  /** No ledger on this kernel: it did not run. */
  | 'ledger-unavailable'
  /** The ledger could not be read: it did not run, and waits for the next boot. */
  | 'ledger-unreadable'
  /** No session object on this kernel: nothing to judge, nothing recorded. */
  | 'no-sessions'
  /** It failed part way: not recorded, so the next boot runs it again. */
  | 'failed';

async function anyRow(reader: IDataEngine, object: string, where: Record<string, unknown>): Promise<boolean> {
  return rowsOf(await reader.find(object, { where, fields: ['id'], limit: 1 } as never)).length > 0;
}

/** Whether the deployment has had SSO sign-ins: a provider row, or a session that records a provider. */
async function hasSsoSignIns(engine: IDataEngine, reader: IDataEngine): Promise<boolean> {
  if (registered(engine, SSO_PROVIDER_OBJECT) && (await anyRow(reader, SSO_PROVIDER_OBJECT, {}))) return true;
  return anyRow(reader, SESSION_OBJECT, { [SESSION_SSO_PROVIDER_FIELD]: { $null: false } });
}

/** Of `userIds`, the people who sign in through single sign-on (the module doc's four tests). */
async function ssoUsersAmong(
  engine: IDataEngine,
  reader: IDataEngine,
  userIds: string[],
  providerIds: Set<string>,
): Promise<Set<string>> {
  const sso = new Set<string>();
  if (userIds.length === 0) return sso;
  const among = { $in: userIds };

  if (registered(engine, ACCOUNT_OBJECT)) {
    const linked = new Set<string>();
    for (const row of rowsOf(await reader.find(ACCOUNT_OBJECT, { where: { user_id: among }, fields: ['user_id', 'provider_id'] } as never))) {
      const userId = text(row.user_id);
      linked.add(userId);
      if (providerIds.has(text(row.provider_id))) sso.add(userId);
    }
    for (const userId of userIds) if (!linked.has(userId)) sso.add(userId);
  }
  for (const row of rowsOf(
    await reader.find(SESSION_OBJECT, { where: { user_id: among, [SESSION_SSO_PROVIDER_FIELD]: { $null: false } }, fields: ['user_id'] } as never),
  )) {
    sso.add(text(row.user_id));
  }
  if (registered(engine, USER_OBJECT)) {
    for (const row of rowsOf(await reader.find(USER_OBJECT, { where: { id: among, source: FEDERATED_SOURCE }, fields: ['id'] } as never))) {
      sso.add(text(row.id));
    }
  }
  return sso;
}

/**
 * End the live sessions that name no provider, of the people who sign in
 * through single sign-on, in a deployment that has had SSO sign-ins. Only
 * sessions opened at or before `now` are judged. Answers `undefined`, ending
 * nothing, when the session object is not registered. Throws on a failed read
 * or write.
 */
export async function renewSsoSignIns(engine: IDataEngine, now: number = Date.now()): Promise<SsoSignInRenewal | undefined> {
  if (!registered(engine, SESSION_OBJECT)) return undefined;
  const reader: IDataEngine = withSystemContext(engine);
  if (!(await hasSsoSignIns(engine, reader))) return { ssoSignIns: false, revokedSessions: 0 };

  const providerIds = registered(engine, SSO_PROVIDER_OBJECT)
    ? new Set(rowsOf(await reader.find(SSO_PROVIDER_OBJECT, { fields: ['provider_id'] } as never)).map((row) => text(row.provider_id)).filter(Boolean))
    : new Set<string>();

  const openedBy = (row: Record<string, unknown>): boolean => {
    const created = row.created_at;
    return !created || new Date(created as string | number | Date).getTime() <= now;
  };

  let revokedSessions = 0;
  await eachPage(
    reader,
    SESSION_OBJECT,
    { [SESSION_SSO_PROVIDER_FIELD]: { $null: true }, revoked_at: { $null: true } },
    ['id', 'user_id', 'expires_at', 'revoked_at', 'created_at'],
    async (page) => {
      const candidates = page.filter((row) => isLiveSession(row, now) && openedBy(row) && text(row.user_id));
      const sso = await ssoUsersAmong(engine, reader, [...new Set(candidates.map((row) => text(row.user_id)))], providerIds);
      revokedSessions += await revokeSessions(
        engine,
        candidates.filter((row) => sso.has(text(row.user_id))),
        now,
        SSO_SIGN_IN_RENEWAL_REVOKE_REASON,
      );
    },
  );
  return { ssoSignIns: true, revokedSessions };
}

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/**
 * The boot step: run {@link renewSsoSignIns} unless the ledger records it,
 * and record it once it ran to the end. Never throws into boot.
 */
export async function runSsoSignInRenewalOnce(
  engine: IDataEngine | null | undefined,
  logger: SsoSignInRenewalLogger | undefined,
  now: number = Date.now(),
): Promise<{ status: SsoSignInRenewalStatus; renewal?: SsoSignInRenewal }> {
  if (!engine) return { status: 'ledger-unavailable' };
  const reading = await readLedgerDecision(engine, SSO_SIGN_IN_RENEWAL_MIGRATION_ID);
  if (reading === 'recorded') return { status: 'already-run' };
  if (reading === 'unavailable') {
    logger?.warn(
      '[auth] The one-time sign-in renewal for single sign-on did NOT run: the deployment ledger (sys_migration) is '
        + 'not available on this kernel, so it could not be kept to once. Sessions people opened through single '
        + 'sign-on before this release stay live, and deleting their provider does not end them. Compose '
        + 'PlatformObjectsPlugin (it provisions the ledger), or have those people sign out and in again.',
    );
    return { status: 'ledger-unavailable' };
  }
  if (reading === 'unreadable') {
    logger?.warn(
      '[auth] The one-time sign-in renewal for single sign-on did NOT run: its record in sys_migration could not be '
        + 'read, and running it without knowing whether it ran would ask people to sign in again. It is retried at '
        + 'the next boot.',
    );
    return { status: 'ledger-unreadable' };
  }

  let renewal: SsoSignInRenewal | undefined;
  try {
    renewal = await renewSsoSignIns(engine, now);
  } catch (error) {
    const message =
      '[auth] The one-time sign-in renewal for single sign-on FAILED at boot: some sessions people opened through '
        + 'single sign-on before this release are still live, and deleting their provider does not end them. It is '
        + 'not recorded, so the next boot runs it again. Remedy: fix the cause and restart. '
        + `Cause: ${(error as Error)?.message ?? String(error)}`;
    if (logger?.error) logger.error(message);
    else logger?.warn(message);
    return { status: 'failed' };
  }
  if (!renewal) return { status: 'no-sessions' };

  if (renewal.revokedSessions > 0) {
    logger?.info?.(
      `[auth] Single sign-on: ended ${plural(renewal.revokedSessions, 'live session')} opened before this release by `
        + 'people who sign in through single sign-on; each signs in once more.',
      { revokedSessions: renewal.revokedSessions },
    );
  }
  const recorded = await recordLedgerDecision(
    engine,
    buildLedgerDecisionRecord(
      SSO_SIGN_IN_RENEWAL_MIGRATION_ID,
      { outcome: renewal.ssoSignIns ? 'renewed' : 'no-sso-sign-ins', revokedSessions: renewal.revokedSessions },
      new Date(now).toISOString(),
    ),
    'The one-time sign-in renewal for single sign-on',
    logger,
    'The next boot runs it AGAIN, and asks the people who sign in through single sign-on to sign in once more again.',
  );
  return { status: recorded ? 'ran' : 'ran-unrecorded', renewal };
}
