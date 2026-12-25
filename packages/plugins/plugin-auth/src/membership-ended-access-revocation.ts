// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * When a membership ends, the person's calendar links and AI client
 * connections of that organization end with it, as their API keys do
 * (`membership-ended-session.ts`, "The keys").
 *
 * Both were only refused, or answered nothing, while the person was out: each
 * read checks the membership. The link row, the consent and the refresh tokens
 * stayed, so the old link and the old connection served the organization's data
 * again the moment the person was added back, with nobody having decided it.
 * The road back is the person's own: a new link from the calendar view, and
 * the consent page in the AI client again.
 *
 *  - **Calendar links** (`sys_calendar_feed`) made in that organization are
 *    deleted ({@link endCalendarFeeds}). A link always names one: the create
 *    door writes it, and the feed door serves none without it.
 *  - **AI client connections**: a connection is an OAuth grant, which is the
 *    consent and the client's refresh tokens, both naming the organization that
 *    was active when the person consented. The grants of that organization are
 *    revoked the way the person's own withdraw does it ({@link revokeMcpGrant}):
 *    the MCP door refuses the client's access token on its next call, and its
 *    refresh token mints nothing. A grant that names no organization is revoked
 *    only when no membership is left, the rule such an API key follows.
 *
 * The person's links and connections in their other organizations are not
 * touched. A path that ends a membership below the engine's hooks is missed
 * here, as it is for the keys, so a host that has one calls
 * {@link endLinksAndConnectionsOfEndedMembership} itself.
 */

import { SystemObjectName } from '@objectstack/spec/system';
import { isMissingTableError, isObjectAbsentError } from '@objectstack/types';
import { authSystemWriteContext } from './auth-actor-attribution.js';
import { CALENDAR_FEED_REVOKE_OBJECT, endCalendarFeeds } from './calendar-feed-revocation.js';
import { revokeMcpGrant, type McpGrantKey } from './mcp-token-revocation.js';
import type { EndedMembership, MembershipEndedSessionEngine, MembershipEndedSessionOptions } from './membership-ended-session.js';
import { oauthGrantEngineStore } from './oauth-grant-engine-store.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The two provider models a grant is made of, and the object each is stored in. */
const GRANT_MODELS = [
  { model: 'oauthConsent', object: SystemObjectName.OAUTH_CONSENT },
  { model: 'oauthRefreshToken', object: SystemObjectName.OAUTH_REFRESH_TOKEN },
] as const;

/** What the end of one membership did to the person's links and connections. */
export interface EndedMembershipAccessOutcome {
  /** Calendar links deleted. */
  calendarLinks: number;
  /** AI client connections revoked: one per client, whatever number of tokens it held. */
  connections: number;
  /** `true` only when every link and connection to end was read, and every write landed. */
  complete: boolean;
}

/** The slice of the engine this module uses. */
type AccessEngine = Pick<MembershipEndedSessionEngine, 'find' | 'delete'>;

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/**
 * The person's grants that end with the membership, one per client and
 * organization. Read off the refresh tokens as well as the consents, so a
 * refresh token whose consent is already gone (an earlier revoke that stopped
 * half way) is ended too.
 *
 * Only a grant that names no organization depends on the memberships that are
 * left. When those cannot be read, the grants that name the ended organization
 * are answered all the same, with the failure as `unread`.
 */
async function grantsOfEndedMembership(
  engine: AccessEngine,
  userId: string,
  endedOrg: string | undefined,
): Promise<{ grants: McpGrantKey[]; unread?: { error: unknown } }> {
  const store = oauthGrantEngineStore(engine);
  const grants = new Map<string, McpGrantKey>();
  for (const { model, object } of GRANT_MODELS) {
    let rows: unknown[];
    try {
      rows = await store.findMany({ model, where: [{ field: 'userId', value: userId }] });
    } catch (error) {
      if (isObjectAbsentError(error, object) || isMissingTableError(error, object)) continue;
      throw error;
    }
    for (const row of rows as Array<{ clientId?: unknown; referenceId?: unknown }>) {
      const clientId = textOf(row.clientId);
      const organizationId = textOf(row.referenceId);
      if (!clientId || (organizationId && organizationId !== endedOrg)) continue;
      grants.set(JSON.stringify([clientId, organizationId ?? null]), { clientId, userId, ...(organizationId ? { organizationId } : {}) });
    }
  }
  const found = [...grants.values()];
  const named = found.filter((grant) => grant.organizationId);
  if (named.length === found.length) return { grants: found };
  try {
    const memberships = await engine.find(
      SystemObjectName.MEMBER,
      { where: { user_id: userId }, fields: ['id'], limit: 1 },
      { context: SYSTEM_CTX },
    );
    if (!Array.isArray(memberships)) throw new Error(`the read of ${SystemObjectName.MEMBER} did not answer a list of rows`);
    return { grants: memberships.length > 0 ? named : found };
  } catch (error) {
    return { grants: named, unread: { error } };
  }
}

/**
 * Delete the calendar links and revoke the AI client connections `ended` ends;
 * the module header says which those are. Call it after the membership has
 * ended.
 *
 * Never throws, so it does not fail the removal; inside a caller's transaction
 * the database decides, as for the keys (`revokeApiKeysOfEndedMembership`).
 * The two halves do not depend on each other, and each one that did not finish
 * is logged once at `error`: what is left works again when the person is added
 * back, and no later check makes up for it.
 */
export async function endLinksAndConnectionsOfEndedMembership(
  engine: AccessEngine,
  ended: EndedMembership,
  opts: Pick<MembershipEndedSessionOptions, 'logger'> = {},
): Promise<EndedMembershipAccessOutcome> {
  const outcome: EndedMembershipAccessOutcome = { calendarLinks: 0, connections: 0, complete: true };
  const userId = textOf(ended.userId);
  if (!userId) return outcome;
  const endedOrg = textOf(ended.organizationId);

  const incomplete = (what: string, remedy: string, object: string, error: unknown): void => {
    outcome.complete = false;
    const message =
      `[MembershipEndedSession] ${what} INCOMPLETE: user '${userId}' is no longer a member of organization `
      + `'${endedOrg ?? '(none)'}'. The removal itself reported no failure (it stands unless its caller's transaction is `
      + 'rolled back), so nothing looks wrong, but what is left works again if they become a member again. '
      + `Remedy: ${remedy}, and check read and delete access on ${object}.`;
    const cause = error instanceof Error ? error : undefined;
    const meta = { object, userId, organizationId: endedOrg ?? null, ...outcome };
    if (typeof opts.logger?.error === 'function') opts.logger.error(message, cause, meta);
    else console.error(message, cause, meta);
  };

  if (endedOrg) {
    try {
      await endCalendarFeeds(
        engine,
        userId,
        () => { outcome.calendarLinks += 1; },
        { ...(await authSystemWriteContext()), tenantId: endedOrg },
        endedOrg,
      );
    } catch (error) {
      incomplete(
        'calendar link deletion',
        `delete their remaining links (${CALENDAR_FEED_REVOKE_OBJECT} rows of user_id '${userId}' and organization_id '${endedOrg}') in the system context`,
        CALENDAR_FEED_REVOKE_OBJECT,
        error,
      );
    }
  }

  let failure: { error: unknown } | undefined;
  try {
    const store = oauthGrantEngineStore(engine);
    const { grants, unread } = await grantsOfEndedMembership(engine, userId, endedOrg);
    failure = unread;
    for (const grant of grants) {
      try {
        await revokeMcpGrant(store, grant);
        outcome.connections += 1;
      } catch (error) {
        failure ??= { error };
      }
    }
  } catch (error) {
    failure ??= { error };
  }
  if (failure) {
    incomplete(
      'AI client connection revocation',
      'withdraw the remaining AI clients the person authorized in that organization '
      + `(POST /api/v1/auth/admin/authorized-clients/withdraw), or delete the ${SystemObjectName.OAUTH_CONSENT} and `
      + `${SystemObjectName.OAUTH_REFRESH_TOKEN} rows of user_id '${userId}' and that reference_id in the system context`,
      SystemObjectName.OAUTH_CONSENT,
      failure.error,
    );
  }
  return outcome;
}
