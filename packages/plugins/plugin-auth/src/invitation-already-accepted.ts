// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33681] `GET /organization/get-invitation` — an invitee who opens an
 * invitation they have already accepted is told so, by name of the
 * organization, instead of reading the same not-found as an unknown id.
 *
 * ## What the vendor answers
 *
 * better-auth 1.7.29's `getInvitation`
 * (`dist/plugins/organization/routes/crud-invites.mjs`) refuses every
 * invitation whose status is not `pending`, and every expired one, with the
 * `400 INVITATION_NOT_FOUND` it gives an unknown id — and it does so BEFORE
 * its recipient check. So reopening the accept link after accepting (or
 * refreshing the page right after) leaves the console unable to say "you have
 * joined"; it can only print its generic used / expired / revoked sentence.
 *
 * ## The rule
 *
 * One branch is added, and it runs only where the vendor answered
 * `INVITATION_NOT_FOUND`. When ALL of these hold:
 *
 *  - the caller is signed in (the vendor's own 401 answers everyone else);
 *  - the invitation exists and its status is `accepted`;
 *  - its address is the session's address (the vendor's own comparison,
 *    case-insensitive);
 *  - the session's user is a member of the invitation's organization now;
 *  - the organization exists,
 *
 * the answer is `409 INVITATION_ALREADY_ACCEPTED`, carrying
 * `organizationId`, `organizationName` and `organizationSlug` so the console
 * can offer the way in. Every other caller and state — someone else, a
 * rejected / canceled / expired / unknown invitation, a recipient who has
 * since left the organization — gets the vendor's answer, byte for byte. The
 * branch tells the recipient only about an organization they belong to, so it
 * reveals nothing the uniform not-found hides from anyone else (ADR-0138 D2).
 *
 * ## Why a coded refusal, not a 200 read
 *
 * Today's console treats any 200 from this route as an invitation it may
 * accept, so a successful read of an accepted invitation would put an Accept
 * button back on screen. A coded refusal reaches a console that does not know
 * the code as one more refusal: it shows the refusal's own message (this
 * module's English sentence below) rather than offering Accept, until the
 * console reads the code by name. The envelope is the vendor's flat `{ message, code }` (the shape
 * `invitation-accept-verified-email.ts` keeps on purpose), plus the three
 * organization fields.
 *
 * ## Why this shape: the endpoint is rebuilt IN PLACE, and the vendor still answers
 *
 * The same door `list-user-invitations-verification.ts` takes: the endpoint is
 * replaced on the organization plugin's own `endpoints` record under the
 * vendor's key, from the vendor's own `options` object, so one plugin owns the
 * path and every hook keyed on it still fires. Unlike that rebuild, nothing of
 * the vendor's handler is restated here: the new handler CALLS the vendor
 * endpoint (the internal-call shape better-auth's own `getSessionFromCtx`
 * uses) and returns its body; only a thrown `INVITATION_NOT_FOUND` is looked
 * at again. The session is read on the outer context first, so the response
 * headers the session read sets (the sliding-refresh cookie) reach the
 * response: an inner endpoint call keeps its own header bag. The reads in that branch are the vendor's exported
 * `getOrgAdapter(ctx.context, options)` — `findInvitationById`,
 * `findMemberByOrgId`, `findOrganizationById` — the same reads the vendor
 * handler makes.
 */

/** The vendor's path for reading one invitation by id. */
export const GET_INVITATION_PATH = '/organization/get-invitation';

/**
 * The refusal for a signed-in recipient's own already-accepted invitation.
 * An ObjectStack code: the vendor has none for this state.
 */
export const INVITATION_ALREADY_ACCEPTED = {
  code: 'INVITATION_ALREADY_ACCEPTED',
  message: 'You have already accepted this invitation and are a member of the organization',
} as const;

/** The vendor's code for an unknown, non-pending or expired invitation. */
const INVITATION_NOT_FOUND_CODE = 'INVITATION_NOT_FOUND';

/** The slice of better-auth's `organization` plugin this module rewrites. */
export interface OrganizationPluginLike {
  id: string;
  endpoints: Record<string, any>;
}

/**
 * Replace `organization`'s `/organization/get-invitation` with an endpoint
 * that answers {@link INVITATION_ALREADY_ACCEPTED} for a signed-in recipient's
 * own accepted invitation, and the vendor's answer for everything else.
 *
 * `options` MUST be the very object handed to `organization(options)`: it is
 * what the vendor's own `getOrgAdapter(ctx.context, options)` reads.
 *
 * Returns `false`, leaving the plugin untouched, when the vendor endpoint is
 * gone or moved — the caller says so loudly.
 */
export async function answerAlreadyAcceptedInvitation(
  plugin: OrganizationPluginLike,
  options: Record<string, any>,
): Promise<boolean> {
  const vendor = plugin?.endpoints?.getInvitation;
  if (!vendor || vendor.path !== GET_INVITATION_PATH || !vendor.options || typeof vendor !== 'function') {
    return false;
  }

  const [{ createAuthEndpoint, APIError, getSessionFromCtx }, { getOrgAdapter }] = await Promise.all([
    import('better-auth/api'),
    import('better-auth/plugins/organization'),
  ]);

  plugin.endpoints.getInvitation = createAuthEndpoint(
    GET_INVITATION_PATH,
    vendor.options,
    async (ctx: any) => {
      // The session is read HERE, on the outer context, before the vendor is
      // called. better-call gives every endpoint call its own response-header
      // bag, so a session read made only inside the vendor call would append
      // the sliding-refresh `Set-Cookie` to the inner bag, which this handler
      // discards: the stored session would be extended while the cookie is
      // not renewed. Read here, the refresh cookie lands on the outer bag (the
      // one the response carries) and the session is cached on the shared
      // `ctx.context.session`, which the vendor's own read then returns.
      await getSessionFromCtx(ctx);
      try {
        // The vendor's body, returned as the vendor built it: this module
        // builds no success body of its own.
        return await vendor({ ...ctx, asResponse: false, returnHeaders: false, returnStatus: false });
      } catch (error: any) {
        if (error?.body?.code !== INVITATION_NOT_FOUND_CODE) throw error;
        const joined = await joinedOrganization(ctx, getSessionFromCtx, getOrgAdapter(ctx.context, options as any));
        if (!joined) throw error;
        throw new APIError('CONFLICT', {
          code: INVITATION_ALREADY_ACCEPTED.code,
          message: INVITATION_ALREADY_ACCEPTED.message,
          organizationId: joined.id,
          organizationName: joined.name,
          organizationSlug: joined.slug,
        });
      }
    },
  );

  return true;
}

/**
 * The organization the session's user already joined through this
 * invitation, or `null` when any condition of the rule fails. A read that
 * throws reads as `null`: the vendor's not-found then stands.
 */
async function joinedOrganization(
  ctx: any,
  getSessionFromCtx: (ctx: any) => Promise<any>,
  adapter: any,
): Promise<{ id: string; name: string; slug: string } | null> {
  try {
    const session = await getSessionFromCtx(ctx);
    const email = session?.user?.email;
    const userId = session?.user?.id;
    const id = ctx.query?.id;
    if (typeof email !== 'string' || !userId || typeof id !== 'string') return null;

    const invitation = await adapter.findInvitationById(id);
    if (!invitation || invitation.status !== 'accepted') return null;
    if (String(invitation.email ?? '').toLowerCase() !== email.toLowerCase()) return null;

    const member = await adapter.findMemberByOrgId({ userId, organizationId: invitation.organizationId });
    if (!member) return null;
    const organization = await adapter.findOrganizationById(invitation.organizationId);
    if (!organization) return null;
    return { id: organization.id, name: organization.name, slug: organization.slug };
  } catch {
    return null;
  }
}
