// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every session a single sign-on provider vouched for ends when the provider
 * is deleted, including sessions opened before this release and sessions
 * opened during an upgrade.
 *
 * Deleting a provider ends the live sessions that record it
 * (`sso-provider-lifecycle.ts`, "Deleting a provider"); each session an SSO
 * sign-in opens records its provider (`sso-session-provider.ts`). A session
 * that records no provider is either one that was not an SSO sign-in, or one
 * an earlier version opened, which recorded nothing: before this release, and
 * during a rolling upgrade on a node still running the earlier version. Nothing
 * else on the row tells them apart. So every session this version opens also
 * records how it was signed in, its provider or none (`sso_provider_recorded`,
 * `sso-session-provider.ts`, "The marker"), and a session with neither the
 * marker nor a provider is one nothing vouches for.
 *
 * On a deployment that uses single sign-on such a session is ended
 * ({@link SSO_SIGN_IN_RENEWAL_REVOKE_REASON}), whoever owns it and however it
 * was signed in (the maintainer's ruling):
 *
 *   - at every boot ({@link runSsoSignInRenewal}), after the sweep of what
 *     deleted providers left behind;
 *   - at every provider delete, beside the sessions that record the provider
 *     (`removeSsoProviderDependents`).
 *
 * Its owner signs in once more, and the new session carries the marker. The
 * price is one more sign-in for each session an earlier version opened, a
 * sign-in on an old node during an upgrade included. Nothing is recorded, and
 * nothing needs to be: a boot after every node runs this version finds no
 * session to end, so the check is idempotent and runs at every boot. A
 * session a sign-in on this version is opening while another node boots may
 * be ended before its provider is written; its owner signs in once more.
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
 * spelled the same way). Without any of the four nothing is read or ended: a
 * deployment that does not use single sign-on sees no change. An operator who
 * removed every single sign-on provider before this release ends all sessions
 * (has everyone sign in again) after upgrading.
 *
 * The `sys_audit_log` fact is read only where the engine says the object is
 * registered: an engine that cannot say so does not have it read, so a
 * kernel without the audit plugin does not fail the check at every boot.
 *
 * ## What a failure does
 *
 * A check that fails is said at `error` and tried again at the next boot;
 * what it already ended stays ended. Two nodes booting together may both run
 * it: each write matches only sessions still live. The check reads and writes
 * `sys_session` rows, as the delete does: a deployment that keeps sessions in
 * its own session store (a host-supplied better-auth `secondaryStorage`) ends
 * them through that store.
 */

import type { IDataEngine } from '@objectstack/core';
import { withSystemContext } from './objectql-adapter.js';
import { IDP_GROUP_MAPPING_OBJECT, SSO_MAPPING_SOURCE_KIND } from './scim-group-projection.js';
import { SSO_PROVIDER_OBJECT } from './sso-client-secret.js';
import { SESSION_SSO_PROVIDER_FIELD } from './sso-session-provider.js';
import { registered, revokeUnmarkedSessions, rowsOf, SSO_SIGN_IN_RENEWAL_REVOKE_REASON } from './sso-provider-lifecycle.js';

export { SSO_SIGN_IN_RENEWAL_REVOKE_REASON };

const SESSION_OBJECT = 'sys_session';

/** The audit plugin's ledger (`@objectstack/plugin-audit`), read only where it is registered. */
const AUDIT_LOG_OBJECT = 'sys_audit_log';

/** The `sys_audit_log.action` values of a write to a row: a create, update or delete of a provider row proves one existed. */
const ROW_WRITE_ACTIONS = ['create', 'update', 'delete'];

/** What one run of the check did. */
export interface SsoSignInRenewal {
  /** Whether the deployment uses single sign-on (the module doc's four facts); without it nothing is ended. */
  ssoSignIns: boolean;
  /** Live sessions ended. */
  revokedSessions: number;
}

/** The logger the check reports through. */
export interface SsoSignInRenewalLogger {
  info?: (message: string, meta?: Record<string, unknown>) => void;
  /** The fallback when the host's sink carries no `error`: a failed check is never silent. */
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error?: (message: string) => void;
}

/** What the check answers at boot. */
export type SsoSignInRenewalStatus =
  /** It ran to the end. */
  | 'ran'
  /** No engine, or no session object on it: nothing to judge. */
  | 'no-sessions'
  /** It failed part way: the next boot runs it again. */
  | 'failed';

async function anyRow(reader: IDataEngine, object: string, where: Record<string, unknown>): Promise<boolean> {
  return rowsOf(await reader.find(object, { where, fields: ['id'], limit: 1 } as never)).length > 0;
}

/**
 * Whether the engine says `object` is registered. Unlike `registered()`, an
 * engine that cannot say (neither `getSchema` nor `getObject`) answers no: for
 * an object of a plugin that may not be installed, an unasked read would fail
 * the check at every boot.
 */
function saysRegistered(engine: IDataEngine, object: string): boolean {
  const e = engine as unknown as { getSchema?: (name: string) => unknown; getObject?: (name: string) => unknown };
  if (typeof e.getSchema === 'function') return Boolean(e.getSchema.call(engine, object));
  if (typeof e.getObject === 'function') return Boolean(e.getObject.call(engine, object));
  return false;
}

/** Whether the deployment uses single sign-on: any of the four stored facts the module doc lists. */
async function usesSingleSignOn(engine: IDataEngine, reader: IDataEngine): Promise<boolean> {
  // Asked together, since most deployments use none and ask all of them; the
  // audit log can be large, so it is asked only when these say no.
  const facts = await Promise.all([
    registered(engine, SSO_PROVIDER_OBJECT) && anyRow(reader, SSO_PROVIDER_OBJECT, {}),
    anyRow(reader, SESSION_OBJECT, { [SESSION_SSO_PROVIDER_FIELD]: { $null: false } }),
    registered(engine, IDP_GROUP_MAPPING_OBJECT) && anyRow(reader, IDP_GROUP_MAPPING_OBJECT, { source_kind: SSO_MAPPING_SOURCE_KIND }),
  ]);
  if (facts.some(Boolean)) return true;
  return saysRegistered(engine, AUDIT_LOG_OBJECT)
    && anyRow(reader, AUDIT_LOG_OBJECT, { object_name: SSO_PROVIDER_OBJECT, action: { $in: ROW_WRITE_ACTIONS } });
}

/**
 * On a deployment that uses single sign-on, end every live session that
 * records neither how it was signed in nor a provider, whoever owns it.
 * Answers `undefined`, ending nothing, when the session object is not
 * registered. Throws on a failed read or write.
 */
export async function renewSsoSignIns(engine: IDataEngine, now: number = Date.now()): Promise<SsoSignInRenewal | undefined> {
  if (!registered(engine, SESSION_OBJECT)) return undefined;
  if (!(await usesSingleSignOn(engine, withSystemContext(engine)))) return { ssoSignIns: false, revokedSessions: 0 };
  return { ssoSignIns: true, revokedSessions: await revokeUnmarkedSessions(engine, now) };
}

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** The boot check: run {@link renewSsoSignIns} and say what it ended. Never throws into boot. */
export async function runSsoSignInRenewal(
  engine: IDataEngine | null | undefined,
  logger: SsoSignInRenewalLogger | undefined,
  now: number = Date.now(),
): Promise<{ status: SsoSignInRenewalStatus; renewal?: SsoSignInRenewal }> {
  if (!engine) return { status: 'no-sessions' };
  let renewal: SsoSignInRenewal | undefined;
  try {
    renewal = await renewSsoSignIns(engine, now);
  } catch (error) {
    const message =
      '[auth] Ending the sessions that record no sign-in, on a deployment that uses single sign-on, FAILED at boot: '
        + 'such a session stays live, and deleting an SSO provider it was opened through may not end it. It is tried '
        + 'again at the next boot. Remedy: fix the cause and restart, or end all sessions (have everyone sign in again). '
        + `Cause: ${(error as Error)?.message ?? String(error)}`;
    if (logger?.error) logger.error(message);
    else logger?.warn(message);
    return { status: 'failed' };
  }
  if (!renewal) return { status: 'no-sessions' };
  if (renewal.revokedSessions > 0) {
    logger?.info?.(
      `[auth] Single sign-on: ended ${plural(renewal.revokedSessions, 'live session')} that recorded no sign-in `
        + '(opened by an earlier version, or a single sign-on whose provider was never recorded); their owners sign in once more, so every session records how it was signed in.',
      { revokedSessions: renewal.revokedSessions },
    );
  }
  return { status: 'ran', renewal };
}
