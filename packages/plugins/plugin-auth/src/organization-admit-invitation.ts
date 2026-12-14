// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /api/v1/auth/organization/admit-invitation` — a platform administrator
 * adds the person a pending invitation names, who already has an account, to
 * the invitation's organization, and the invitation ends `accepted`.
 *
 * ── Why this door exists ────────────────────────────────────────────────────
 *
 * Accepting an invitation needs a verified address, on every deployment
 * (`invitation-accept-verified-email.ts`). On a deployment that delivers no
 * mail, an invitee who registered from the link cannot verify, so they cannot
 * accept, and the invitation stays pending. ADR-0093's D1 amendment names the
 * second way in: such an account "joins by accepting the invitation once its
 * address is verified … or a platform administrator adds it". `add-member`
 * already adds it, but leaves the invitation pending and skips what
 * acceptance does. This door is that second way, done as acceptance does it:
 * the `sys_invitation` row action 「直接加入组织」 ("Add to Organization
 * Directly") posts it.
 *
 * ── What it writes, and in what order ───────────────────────────────────────
 *
 * The order is the vendor's own accept route's
 * (`dist/plugins/organization/routes/crud-invites.mjs`, `acceptInvitation`):
 *
 *  1. The invitation moves `pending` → `accepted` with a guarded write
 *     (`incrementOne` with `status: 'pending'` in its `where`, the call the
 *     vendor's `updateInvitation({ fromStatus: 'pending' })` makes). A row
 *     that left `pending` meanwhile, accepted by the invitee, canceled or
 *     admitted by another administrator, is not touched and the door refuses.
 *  2. The membership is written by the vendor's server-only
 *     `auth.api.addMember`, with the invitation's role, organization and team.
 *     Its own checks stay the vendor's (already a member, membership limit,
 *     team lookup, member hooks), as on `add-member`.
 *  3. When `addMember` refuses or fails, the invitation is moved back
 *     `accepted` → `pending` (guarded the same way), as the vendor's accept
 *     route compensates; a compensation that fails too is logged at error
 *     level, because the row then reads accepted with no membership.
 *  4. The accept-time effects run: the ADR-0105 D8 placement and the host's
 *     `onInvitationAccepted`. They run through the registered
 *     `afterAcceptInvitation` hook itself (read off the organization plugin's
 *     options on the auth context), whose body is
 *     `applyInvitationAcceptedEffects` in `auth-manager-organization-plugin.ts`.
 *     So acceptance and admission share one follow-up, and a change to one
 *     reaches the other. A composition whose hook cannot be found is refused
 *     before anything is written.
 *
 * ⛔ It never writes the account's verified flag (the address stays
 * unproven, D1 amendment) and never edits a session: the admitted person's
 * open session keeps no organization until they sign in again (ADR-0093 D9,
 * the active organization is stamped when a session is created).
 *
 * ── Who may call it ─────────────────────────────────────────────────────────
 *
 * The mount in auth-plugin.ts runs the shared ADR-0068 platform-admin gate
 * (`gateAdmin`, the one `add-member` runs) before this handler, and opens the
 * attribution seam (`runAttributedToUser`), so the invitation write and the
 * membership row are both credited to the acting administrator.
 *
 * ── Refusals, in order (ADR-0112 codes; nothing is written by any) ──────────
 *
 *  - cloud-managed: `409 RESOURCE_CONFLICT`, as `accept-invitation` is
 *    refused there (`cloud-managed.ts`): membership is the hosting
 *    organisation's;
 *  - the organization plugin or its accept hook is absent: `501 NOT_IMPLEMENTED`;
 *  - no `invitationId`: `400 MISSING_REQUIRED_FIELD`;
 *  - no such invitation: `404 RECORD_NOT_FOUND`;
 *  - not pending, or past `expires_at`: `409 RESOURCE_CONFLICT`;
 *  - more than one team named: `409 RESOURCE_CONFLICT` (`addMember` places in
 *    one team; the vendor's invite route accepts a list);
 *  - no account uses the address: `404 RESOURCE_NOT_FOUND`, sending the
 *    administrator to Create User;
 *  - the vendor's verdicts from `addMember`, forwarded with their code and
 *    status; `USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION` carries a message
 *    naming Cancel Invitation as the way to clear the row.
 */

import { isCloudManaged } from '@objectstack/core';
import { inProcessSessionReadInput } from '@objectstack/types';
import { InvitationStatus } from '@objectstack/spec/identity';
import { mapAuthApiError, type EndpointResult } from './admin-user-endpoints.js';
import { CLOUD_MANAGED_REFUSAL_CODE, CLOUD_MANAGED_REFUSAL_STATUS } from './cloud-managed.js';
import { isBeforeExpiry } from './invitation-link-action.js';
import type { AddMemberCapableApi } from './organization-add-member.js';
import type { InvitationAcceptedEffectsInput } from './auth-manager-organization-plugin.js';
import { readJsonRequestBody } from './request-json-body.js';

/** The better-auth model name of `sys_invitation`. */
const INVITATION_MODEL = 'invitation';

/** The vendor's verdict for an account that already belongs to the organization. */
export const ALREADY_A_MEMBER_CODE = 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION';

/** The refusal sentences, kept together so the wording can be read in one place. */
export const ADMIT_INVITATION_MESSAGES = {
  cloudManaged:
    'This environment is cloud-managed: its members and their roles are managed in the organisation that hosts it, '
    + 'so an invitation cannot be admitted here. Add the person in that organisation instead. No membership was created.',
  pluginOff: 'The better-auth organization plugin is not enabled (auth.plugins.organization)',
  hookUnreachable:
    "The organization plugin's accept hook (afterAcceptInvitation) cannot be found, so the placement and the host "
    + 'callback an acceptance runs could not run here. Nothing was written.',
  missingId: 'Name the invitation to admit with invitationId.',
  notFound: (id: string) => `No invitation '${id}' exists.`,
  notPending: (status: string) =>
    `This invitation is no longer pending (it is ${status}). Refresh the page and try again. Nothing was written.`,
  expired:
    'This invitation has expired, so it cannot be admitted. Resend the invitation, then add the person again. '
    + 'Nothing was written.',
  severalTeams:
    'This invitation names more than one team, and adding a person directly places them in one team only, so it was '
    + 'not admitted. Ask the person to accept the invitation, or use Add Member and add the teams afterwards. '
    + 'Nothing was written.',
  noAccount:
    'No account is registered with this email address yet, so the person cannot be added directly. '
    + 'Use Create User to create an account for them instead. Nothing was written.',
  alreadyMember:
    'The person this invitation names is already a member of this organization. '
    + 'Use Cancel Invitation to clear this invitation. Nothing was written.',
} as const;

/** One `where` clause of the better-auth adapter. */
interface AdapterWhere {
  field: string;
  value: unknown;
}

/** The better-auth adapter calls this door reads and writes through (`$context.adapter`). */
interface InvitationAdapter {
  findOne(args: { model: string; where: AdapterWhere[] }): Promise<any>;
  incrementOne(args: {
    model: string;
    where: AdapterWhere[];
    increment: Record<string, number>;
    set?: Record<string, unknown>;
  }): Promise<any>;
}

/** The slice of better-auth's `$context` this door reads. */
interface AdmitAuthContext {
  adapter?: Partial<InvitationAdapter>;
  internalAdapter?: { findUserByEmail?(email: string): Promise<{ user?: { id?: unknown } } | null> };
  options?: { plugins?: Array<{ id?: unknown; options?: any } | null | undefined> };
}

export interface OrganizationAdmitInvitationDeps {
  getAuthApi(): Promise<AddMemberCapableApi | Record<string, unknown>>;
  /** better-auth's `$context` (`AuthManager.getAuthContext`). */
  getAuthContext(): Promise<unknown>;
  /** The mount's logger: an unclassified failure and a failed compensation are handed here. */
  logger?: { warn(msg: string): void; error?(message: string, error?: Error): void };
}

const refused = (status: number, code: string, message: string): EndpointResult => ({
  status,
  body: { success: false, error: { code, message } },
});

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/**
 * The registered `afterAcceptInvitation` hook: the organization plugin's own
 * options, as the vendor's accept route calls them. `undefined` when the
 * composition carries no organization plugin or no such hook.
 */
export function resolveAcceptHook(
  context: unknown,
): ((input: InvitationAcceptedEffectsInput) => Promise<void>) | undefined {
  const plugins = (context as AdmitAuthContext | null)?.options?.plugins;
  const organization = (Array.isArray(plugins) ? plugins : []).find((p) => p?.id === 'organization');
  const hook = organization?.options?.organizationHooks?.afterAcceptInvitation;
  return typeof hook === 'function' ? hook : undefined;
}

/**
 * `POST /api/v1/auth/organization/admit-invitation` — the caller is already
 * gated (platform admin only) and attributed; see the module header.
 */
export async function runOrganizationAdmitInvitation(
  deps: OrganizationAdmitInvitationDeps,
  request: Request,
): Promise<EndpointResult> {
  if (isCloudManaged()) {
    return refused(CLOUD_MANAGED_REFUSAL_STATUS, CLOUD_MANAGED_REFUSAL_CODE, ADMIT_INVITATION_MESSAGES.cloudManaged);
  }

  // Capability before body validation (ADR-0112 ordering), as add-member.
  const authApi = (await deps.getAuthApi()) as Partial<AddMemberCapableApi>;
  const context = (await deps.getAuthContext()) as AdmitAuthContext | null;
  const adapter = context?.adapter;
  const findUserByEmail = context?.internalAdapter?.findUserByEmail;
  if (
    typeof authApi.addMember !== 'function'
    || typeof adapter?.findOne !== 'function'
    || typeof adapter.incrementOne !== 'function'
    || typeof findUserByEmail !== 'function'
  ) {
    return refused(501, 'NOT_IMPLEMENTED', ADMIT_INVITATION_MESSAGES.pluginOff);
  }
  const acceptHook = resolveAcceptHook(context);
  if (!acceptHook) return refused(501, 'NOT_IMPLEMENTED', ADMIT_INVITATION_MESSAGES.hookUnreachable);

  const reading = await readJsonRequestBody(request);
  if (!reading.ok) return refused(400, 'INVALID_FORMAT', reading.message);
  const body = reading.body && typeof reading.body === 'object' ? (reading.body as Record<string, unknown>) : {};
  const invitationId = nonEmptyString(body.invitationId);
  if (!invitationId) return refused(400, 'MISSING_REQUIRED_FIELD', ADMIT_INVITATION_MESSAGES.missingId);

  const byId: AdapterWhere = { field: 'id', value: invitationId };
  const invitation = await adapter.findOne({ model: INVITATION_MODEL, where: [byId] });
  if (!invitation) return refused(404, 'RECORD_NOT_FOUND', ADMIT_INVITATION_MESSAGES.notFound(invitationId));
  if (invitation.status !== InvitationStatus.enum.pending) {
    return refused(409, 'RESOURCE_CONFLICT', ADMIT_INVITATION_MESSAGES.notPending(String(invitation.status)));
  }
  if (!isBeforeExpiry(invitation.expiresAt)) {
    return refused(409, 'RESOURCE_CONFLICT', ADMIT_INVITATION_MESSAGES.expired);
  }
  const teamIds = (nonEmptyString(invitation.teamId) ?? '').split(',').map((t) => t.trim()).filter(Boolean);
  if (teamIds.length > 1) return refused(409, 'RESOURCE_CONFLICT', ADMIT_INVITATION_MESSAGES.severalTeams);

  const email = nonEmptyString(invitation.email);
  const found = email ? await findUserByEmail.call(context!.internalAdapter, email) : null;
  const userId = nonEmptyString(found?.user?.id);
  if (!found || !userId) return refused(404, 'RESOURCE_NOT_FOUND', ADMIT_INVITATION_MESSAGES.noAccount);

  // 1. Claim the invitation, guarded on `pending` (the vendor's order).
  const claimed = await adapter.incrementOne({
    model: INVITATION_MODEL,
    where: [byId, { field: 'status', value: InvitationStatus.enum.pending }],
    increment: {},
    set: { status: InvitationStatus.enum.accepted },
  });
  if (!claimed) {
    const now = await adapter.findOne({ model: INVITATION_MODEL, where: [byId] });
    return refused(409, 'RESOURCE_CONFLICT', ADMIT_INVITATION_MESSAGES.notPending(String(now?.status ?? 'gone')));
  }

  // 2. The membership, through the vendor's own server-only endpoint.
  let member: Record<string, unknown> | null;
  try {
    member = await authApi.addMember({
      body: {
        userId,
        role: invitation.role,
        organizationId: invitation.organizationId,
        ...(teamIds.length === 1 ? { teamId: teamIds[0] } : {}),
      },
      ...inProcessSessionReadInput(request.headers),
    });
  } catch (error) {
    // 3. Compensate, as the vendor's accept route does, then answer the verdict.
    await releaseClaim(adapter as InvitationAdapter, byId, deps.logger);
    const answer = mapAuthApiError(error, 'organization/admit-invitation failed', deps.logger);
    const envelope = (answer.body as { error?: { code?: string; message?: string } }).error;
    // The vendor's verdict keeps its code and status; only its sentence is
    // replaced, so the administrator is told how to clear the row.
    if (envelope?.code === ALREADY_A_MEMBER_CODE) {
      return {
        status: answer.status,
        body: { ...answer.body, error: { ...envelope, code: envelope.code, message: ADMIT_INVITATION_MESSAGES.alreadyMember } },
      };
    }
    return answer;
  }

  // 4. The accept-time effects, through the accept hook itself. Failure-isolated
  // inside (`applyInvitationAcceptedEffects`), as on acceptance.
  const accepted = { ...invitation, ...claimed, status: InvitationStatus.enum.accepted };
  await acceptHook({
    invitation: accepted,
    member: member ?? undefined,
    user: found.user,
    organization: { id: invitation.organizationId },
  });

  return { status: 200, body: { success: true, data: { email, invitation: accepted, member: member ?? null } } };
}

/**
 * Move a claimed invitation back to `pending`, guarded on `accepted`. A
 * failure here leaves the row reading accepted with no membership behind it,
 * which looks normal from the outside, so it is logged at error level, once,
 * with the remedy.
 */
async function releaseClaim(
  adapter: InvitationAdapter,
  byId: AdapterWhere,
  logger: OrganizationAdmitInvitationDeps['logger'],
): Promise<void> {
  try {
    await adapter.incrementOne({
      model: INVITATION_MODEL,
      where: [byId, { field: 'status', value: InvitationStatus.enum.accepted }],
      increment: {},
      set: { status: InvitationStatus.enum.pending },
    });
  } catch (err) {
    const failure = err instanceof Error ? err : new Error(String(err));
    const message =
      `[AuthPlugin] organization/admit-invitation: adding the member failed, and invitation '${String(byId.value)}' `
      + 'could not be set back to pending, so it reads accepted with no membership behind it. Resend the invitation '
      + 'to issue a new one.';
    if (logger?.error) logger.error(message, failure);
    else logger?.warn(`${message} ${failure.message}`);
  }
}
