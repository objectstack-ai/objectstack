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
 * boot that carries this step, on a deployment that uses single sign-on,
 * everyone whose session was opened before sign-ins recorded their provider is
 * asked to sign in once more: every live session that names no provider and
 * was opened before the step started is ended
 * ({@link SSO_SIGN_IN_RENEWAL_REVOKE_REASON}), whoever owns it and however it
 * was signed in (the maintainer's ruling). A session that already records its
 * provider is left to the delete rule. Every session opened through single
 * sign-on from then on names its provider, and the delete rule holds for all
 * of them. The price is one more sign-in, once.
 *
 * ## Which deployments use single sign-on
 *
 * A deployment counts when any of these is stored:
 *
 *   - a `sys_sso_provider` row;
 *   - a session that records a provider, ended ones included (an ended
 *     session's row is kept: `sys_session`'s reaper spares revoked rows);
 *   - a `sys_idp_group_mapping` row of an SSO provider (`source_kind: 'sso'`):
 *     saving one needs the provider to exist, and the boot sweep leaves
 *     mappings in place;
 *   - a `sys_audit_log` row written about a `sys_sso_provider` row (its
 *     create, update or delete), where the audit plugin is installed.
 *
 * Each is a stored fact only single sign-on writes. Not counted, because each
 * also reads so where single sign-on was never configured: `sys_user.source`
 * `idp_provisioned` (stamped by any non-password link: a social sign-in, the
 * hosting platform's identity provider, a SCIM directory), and a `sys_account`
 * row of a provider id that is not `credential` (a social provider's id is
 * spelled the same way). Without any of the four the step ends nothing and is
 * recorded as done. An operator who removed every single sign-on provider
 * before this release ends all sessions (has everyone sign in again) after
 * upgrading.
 *
 * The `sys_audit_log` fact is read only where the engine says the object is
 * registered: an engine that cannot say so does not have it read, so a
 * kernel without the audit plugin does not fail the step at every boot.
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
 * both are said at `warn`, the first only where the deployment uses single
 * sign-on or that could not be read. A step that fails is said at `error`:
 * sessions the rule should reach stay live while nothing looks wrong. The step
 * reads and writes `sys_session` rows, as the delete does: a deployment that
 * keeps sessions in its own session store (a host-supplied better-auth
 * `secondaryStorage`) ends them through that store.
 */

import type { IDataEngine } from '@objectstack/core';
import { withSystemContext } from './objectql-adapter.js';
import { IDP_GROUP_MAPPING_OBJECT, SSO_MAPPING_SOURCE_KIND } from './scim-group-projection.js';
import { SSO_PROVIDER_OBJECT } from './sso-client-secret.js';
import { SESSION_SSO_PROVIDER_FIELD } from './sso-session-provider.js';
import {
  eachPage,
  isLiveSession,
  registered,
  revokeSessions,
  rowsOf,
} from './sso-provider-lifecycle.js';
import {
  buildLedgerDecisionRecord,
  readLedgerDecision,
  recordLedgerDecision,
} from './membership-backfill-ledger.js';

const SESSION_OBJECT = 'sys_session';

/** The audit plugin's ledger (`@objectstack/plugin-audit`), read only where it is registered. */
const AUDIT_LOG_OBJECT = 'sys_audit_log';

/** The `sys_audit_log.action` values of a write to a row: a create, update or delete of a provider row proves one existed. */
const ROW_WRITE_ACTIONS = ['create', 'update', 'delete'];

/** The deployment-ledger row that records the step ran. */
export const SSO_SIGN_IN_RENEWAL_MIGRATION_ID = 'sso-sign-in-renewal';

/** The `sys_session.revoke_reason` of a session the step ended: its owner signs in once more. */
export const SSO_SIGN_IN_RENEWAL_REVOKE_REASON = 'sso_sign_in_renewal';

/** What one run of the step did. */
export interface SsoSignInRenewal {
  /** Whether the deployment uses single sign-on (the module doc's four facts); without it nothing is ended. */
  ssoSignIns: boolean;
  /** Live sessions ended. */
  revokedSessions: number;
}

/** The logger the step reports through. */
export interface SsoSignInRenewalLogger {
  info?: (message: string, meta?: Record<string, unknown>) => void;
  /** The fallback when the host's sink carries no `error`: a failed step is never silent. */
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error?: (message: string) => void;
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

/**
 * Whether the engine says `object` is registered. Unlike `registered()`, an
 * engine that cannot say (neither `getSchema` nor `getObject`) answers no: for
 * an object of a plugin that may not be installed, an unasked read would fail
 * the step at every boot.
 */
function saysRegistered(engine: IDataEngine, object: string): boolean {
  const e = engine as unknown as { getSchema?: (name: string) => unknown; getObject?: (name: string) => unknown };
  if (typeof e.getSchema === 'function') return Boolean(e.getSchema.call(engine, object));
  if (typeof e.getObject === 'function') return Boolean(e.getObject.call(engine, object));
  return false;
}

/** Whether the deployment uses single sign-on: any of the four stored facts the module doc lists. */
async function usesSingleSignOn(engine: IDataEngine, reader: IDataEngine): Promise<boolean> {
  if (registered(engine, SSO_PROVIDER_OBJECT) && (await anyRow(reader, SSO_PROVIDER_OBJECT, {}))) return true;
  if (await anyRow(reader, SESSION_OBJECT, { [SESSION_SSO_PROVIDER_FIELD]: { $null: false } })) return true;
  if (registered(engine, IDP_GROUP_MAPPING_OBJECT) && (await anyRow(reader, IDP_GROUP_MAPPING_OBJECT, { source_kind: SSO_MAPPING_SOURCE_KIND }))) {
    return true;
  }
  return saysRegistered(engine, AUDIT_LOG_OBJECT)
    && anyRow(reader, AUDIT_LOG_OBJECT, { object_name: SSO_PROVIDER_OBJECT, action: { $in: ROW_WRITE_ACTIONS } });
}

/**
 * On a deployment that uses single sign-on, end every live session that names
 * no provider and was opened at or before `now`, whoever owns it. Answers
 * `undefined`, ending nothing, when the session object is not registered.
 * Throws on a failed read or write.
 */
export async function renewSsoSignIns(engine: IDataEngine, now: number = Date.now()): Promise<SsoSignInRenewal | undefined> {
  if (!registered(engine, SESSION_OBJECT)) return undefined;
  const reader: IDataEngine = withSystemContext(engine);
  if (!(await usesSingleSignOn(engine, reader))) return { ssoSignIns: false, revokedSessions: 0 };

  const openedBy = (row: Record<string, unknown>): boolean => {
    const created = row.created_at;
    return !created || new Date(created as string | number | Date).getTime() <= now;
  };

  let revokedSessions = 0;
  await eachPage(
    reader,
    SESSION_OBJECT,
    { [SESSION_SSO_PROVIDER_FIELD]: { $null: true }, revoked_at: { $null: true } },
    ['id', 'expires_at', 'revoked_at', 'created_at'],
    async (page) => {
      revokedSessions += await revokeSessions(
        engine,
        page.filter((row) => isLiveSession(row, now) && openedBy(row)),
        now,
        SSO_SIGN_IN_RENEWAL_REVOKE_REASON,
      );
    },
  );
  return { ssoSignIns: true, revokedSessions };
}

/**
 * Whether the step would have had sessions to end: the session object is
 * registered and the deployment uses single sign-on. A read that fails
 * answers yes, so a warning is not lost to it. Never throws.
 */
async function mayUseSingleSignOn(engine: IDataEngine): Promise<boolean> {
  try {
    if (!registered(engine, SESSION_OBJECT)) return false;
    return await usesSingleSignOn(engine, withSystemContext(engine));
  } catch {
    return true;
  }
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
    if (await mayUseSingleSignOn(engine)) {
      logger?.warn(
        '[auth] The one-time sign-in renewal for single sign-on did NOT run: the deployment ledger (sys_migration) is '
          + 'not available on this kernel, so it could not be kept to once. Sessions people opened through single '
          + 'sign-on before this release stay live, and deleting their provider does not end them. Compose '
          + 'PlatformObjectsPlugin (it provisions the ledger), or end all sessions (have everyone sign in again).',
      );
    }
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
      `[auth] Single sign-on: ended ${plural(renewal.revokedSessions, 'live session')} opened before this release; `
        + 'their owners sign in once more, so every session opened through single sign-on records its provider.',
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
    'The next boot runs it AGAIN, and asks everyone whose session records no provider to sign in once more, again.',
  );
  return { status: recorded ? 'ran' : 'ran-unrecorded', renewal };
}
