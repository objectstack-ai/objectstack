// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /api/v1/auth/admin/roster-states` — `{ userIds }`. The roster states
 * the environment-user host reports for the named people, for Setup → Users
 * on a cloud-managed environment to draw: 「邀请已失效」
 * (`invitation_lapsed`) and 「已移出组织 · 已停用」
 * (`removed_from_organization`). See `environment-user-host.ts` for the
 * seam member (`readRosterStates`) and the two names.
 *
 * The Users list asks once per page of rows it draws, at most
 * {@link ROSTER_STATE_READ_MAX_IDS} ids. The answer names only the people
 * with a state: `{ states: { <userId>: { state, since } } }`.
 *
 * It never fails the list. Off a managed environment, with no host wired, or
 * with a host that has no `readRosterStates`, the answer is `{ states: {} }`
 * and no host is asked (a self-hosted Users list is unchanged). A host that
 * throws, answers late or answers something the framework cannot read gives
 * the affected people no state — never 「已移出组织」 — and the answer is
 * still `200` (`readEnvironmentUserRosterStates`).
 *
 * Read-only, and platform-admin gated like every other Users door
 * (ADR-0068 D4): the gate runs before this. A malformed body is `400`.
 */

import {
  ROSTER_STATE_READ_MAX_IDS,
  readEnvironmentUserRosterStates,
  type EnvironmentUserHostAccessor,
} from './environment-user-host.js';
import { readJsonRequestBody } from './request-json-body.js';

export interface RosterStatesDeps {
  isCloudManaged(): boolean;
  host?: EnvironmentUserHostAccessor;
  logger?: { warn(msg: string): void };
}

interface EndpointResult {
  status: number;
  body: Record<string, unknown>;
}

const BODY_KEYS = new Set(['userIds']);

const badRequest = (message: string): EndpointResult => ({
  status: 400,
  body: { success: false, error: { code: 'INVALID_REQUEST', message } },
});

/** The door. The caller already passed the platform-admin gate. */
export async function runReadRosterStates(deps: RosterStatesDeps, request: Request): Promise<EndpointResult> {
  const reading = await readJsonRequestBody(request);
  if (!reading.ok) return badRequest(reading.message);
  const body = reading.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest('Send { userIds }.');
  const unknown = Object.keys(body).filter((key) => !BODY_KEYS.has(key));
  if (unknown.length > 0) return badRequest(`Unknown field(s): ${unknown.join(', ')}. This door takes userIds.`);
  const raw = (body as { userIds?: unknown }).userIds;
  if (!Array.isArray(raw) || !raw.every((id) => typeof id === 'string' && id.length > 0)) {
    return badRequest('userIds must be an array of user ids.');
  }
  const userIds = [...new Set(raw as string[])];
  if (userIds.length > ROSTER_STATE_READ_MAX_IDS) {
    return badRequest(`At most ${ROSTER_STATE_READ_MAX_IDS} user ids are read at once; ask again for the next page.`);
  }
  const states = deps.isCloudManaged()
    ? await readEnvironmentUserRosterStates(deps.host, userIds, deps.logger)
    : {};
  return { status: 200, body: { success: true, data: { states } } };
}
