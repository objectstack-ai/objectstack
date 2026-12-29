/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ONE `code` -> message mapping for every server-echoed organization error
 * (objectui#4474).
 *
 * ## The stable half of the pair
 *
 * better-auth answers a refused organization call with BOTH an English sentence
 * and a machine `code` (`ORGANIZATION_ALREADY_EXISTS`,
 * `YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION`, …). Only the code is stable:
 * the sentence is a third party's copy, free to be reworded in any release. So
 * this maps the code and never reads the text. Translating by matching the
 * English would go silently English again the day upstream rewrites a string,
 * with no test able to see it — which is the failure mode the ruling forbids by
 * name.
 *
 * ## The code has to survive the client boundary to be readable here
 *
 * It did not, before this change. `packages/auth/src/createAuthClient.ts` had a
 * `toAuthError` helper that preserves `code` — used by sign-in and sign-up only —
 * while every `organization.*` method threw `new Error(error.message ?? '…')` and
 * dropped it. The three sites in the card therefore held an English sentence and
 * nothing else, so no consumer-side cleverness short of string matching could
 * have localized them. That producer now routes through `toAuthError` too; this
 * module is the consumer half, and the two are useless apart.
 *
 * ## Prefer mapped, degrade to verbatim
 *
 * The shape mirrors what `LoginForm`/`RegisterForm` already do —
 * `(code && map[code]) || error.message`. An unmapped code still shows the
 * server's own sentence: English is worse than Chinese and far better than a
 * blank box or a generic "something went wrong", both of which delete the only
 * diagnostic the user has. Never swallow an error.
 *
 * ## Why these codes and not better-auth's sixty
 *
 * Every row is a rejection the five console files under
 * `console/organizations/` can actually provoke — the three the card measured,
 * plus siblings on the same three call paths (the role-cap refusal that
 * `invitableOrgRoles` narrows for but the server re-checks; a duplicate invite;
 * an invite to someone already in the organization (objectstack#33650);
 * the slug collision that is the create dialog's other outcome; the
 * multi-org-disabled refusal `CreateWorkspaceDialog` already comments about; and
 * the expired link `AcceptInvitationPage` already has a hand-written fallback
 * for; the per-user creation cap, which a hosted deployment sets low enough
 * that an ordinary user reaches it), and one objectstack registered code (ADR-0112) on the create path:
 * `ORGANIZATION_CREATION_DISABLED`, the server's refusal for the same
 * deployment posture `CreateWorkspaceDialog`'s own guard reads from
 * `/auth/config` (objectui#12977); and the hosted control plane's
 * `UNPAID_ORGANIZATION_LIMIT_REACHED`, the create refused past its cap on free
 * organizations, whose own localized sentence is preferred. The rest are teams, dynamic roles and org
 * surfaces this console has no screen for. Each row costs ten pack
 * translations (that one reuses an existing key), and an unlisted code
 * already degrades correctly, so the cost of omitting one is bounded and the
 * cost of speculating is not.
 */

/**
 * The translate function shape this module needs — structurally what
 * `useObjectTranslation().t` and `createSafeTranslation()` both provide.
 */
export type OrgTranslate = (key: string, options?: Record<string, unknown>) => string;

export interface OrgErrorEntry {
  /**
   * i18n key — normally in the `organization.errors` namespace; a row reuses a
   * sentence the console already shows for the same condition elsewhere.
   */
  key: string;
  /** English fallback, for a pack that does not (yet) define the key. */
  defaultValue: string;
  /**
   * The producer composes this refusal's sentence itself, in the request's
   * language, and marks it `userMessage`: that sentence wins, and the pack
   * key is the fallback for a refusal that arrives without one. Set only on a
   * row whose producer owns the copy (an objectstack or cloud code, never a
   * better-auth one, whose `message` is a third party's English).
   */
  preferUserMessage?: boolean;
}

/** The not-found sentence, shared by the code row and the invitation lookup below. */
const INVITATION_NOT_FOUND_ENTRY: OrgErrorEntry = {
  key: 'organization.errors.invitationNotFound',
  defaultValue:
    'This invitation has already been used, has expired, or was revoked. If you accepted it, the organization is in your organization list.',
};

/** The hosted control plane's refusal of a create past its free-organization cap. */
export const UNPAID_ORGANIZATION_LIMIT_REACHED = 'UNPAID_ORGANIZATION_LIMIT_REACHED';

/**
 * better-auth's code for an invitation read or answered by a signed-in account
 * whose address is not the invited one. The accept page answers it with a way
 * to sign out and continue as the invited address (objectstack#42701).
 */
export const NOT_THE_INVITATION_RECIPIENT_CODE = 'YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION';

/**
 * Organization error code (better-auth's, an objectstack registered code, or
 * the hosted control plane's)
 * -> the console's own i18n key.
 *
 * Keyed by the code, valued by a key of OUR naming rather than a transliteration
 * of theirs: the pack vocabulary stays camelCase like every other namespace, and
 * an upstream constant rename becomes a one-line edit here instead of a rename
 * across ten packs.
 */
export const ORG_ERROR_MESSAGE_KEYS: Record<string, OrgErrorEntry> = {
  // --- invite path (InviteMemberDialog) ---
  YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION: {
    key: 'organization.errors.notAllowedToInvite',
    defaultValue: 'You are not allowed to invite users to this organization',
  },
  YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE: {
    key: 'organization.errors.notAllowedToInviteWithRole',
    defaultValue: 'You are not allowed to invite a user with this role',
  },
  USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: {
    key: 'organization.errors.alreadyInvited',
    defaultValue: 'This user has already been invited to this organization',
  },
  // Inviting an address that already holds a membership: better-auth 1.7.12
  // `create-invitation` (`crud-invites.mjs`) refuses it with this code before
  // it looks for a pending invitation (objectstack#33650).
  USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: {
    key: 'organization.errors.alreadyMember',
    defaultValue: 'This user is already a member of this organization',
  },

  // --- create-workspace path (CreateWorkspaceDialog) ---
  ORGANIZATION_ALREADY_EXISTS: {
    key: 'organization.errors.organizationExists',
    defaultValue: 'Organization already exists',
  },
  ORGANIZATION_SLUG_ALREADY_TAKEN: {
    key: 'organization.errors.slugTaken',
    defaultValue: 'That URL slug is already taken',
  },
  YOU_ARE_NOT_ALLOWED_TO_CREATE_A_NEW_ORGANIZATION: {
    key: 'organization.errors.notAllowedToCreate',
    defaultValue: 'You are not allowed to create a new organization',
  },
  // The per-user creation cap (`OS_ORG_LIMIT`, better-auth's
  // `organizationLimit`): only organizations the caller OWNS count, never ones
  // they were invited into, and the sentence says so because that is the part
  // a refused user cannot guess. It names no number on purpose: the refusal
  // body is better-auth's bare `{ code, message }` and `/auth/config` does not
  // publish the cap, so the console has no number to show, and a number baked
  // into every pack would be wrong on every deployment that sets another one.
  YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS: {
    key: 'organization.errors.organizationLimitReached',
    defaultValue:
      'You have reached the limit on organizations you can create. Organizations you were invited to do not count toward it.',
  },
  // objectstack's registered code (ADR-0112) for a deployment whose tenancy
  // posture refuses organization creation for every caller — a deployment
  // setting, not a missing grant, so it reuses the sentence the dialog's own
  // `multiOrgEnabled === false` guard shows rather than `notAllowedToCreate`.
  ORGANIZATION_CREATION_DISABLED: {
    key: 'workspace.multiOrgDisabled',
    defaultValue: 'Creating new organizations is disabled on this instance.',
  },
  // The hosted control plane's cap on free (unpaid) organizations one account
  // may own (cloud#4308): 403 with `{ code, message, userMessage, details:
  // { unpaid_organization_limit, unpaid_organizations, next_step } }`. The
  // cloud writes the sentence in the request's language and names the next
  // step (upgrade a Free organization, or the contact address), so its
  // `userMessage` is shown as sent (ruling C on objectstack#32440, as
  // `SettingsPage` does for the delete refusal). The pack sentence below is
  // only the fallback for a refusal without one: it names no number and no
  // plan, since neither is the console's to know. The next step itself is
  // read by {@link readOrgCreateNextStep}.
  [UNPAID_ORGANIZATION_LIMIT_REACHED]: {
    key: 'organization.errors.unpaidOrganizationLimitReached',
    defaultValue:
      'You already own as many free organizations as one account may. To create another, upgrade one of them to a paid plan or contact support. Organizations you were invited to do not count.',
    preferUserMessage: true,
  },

  // --- accept path (AcceptInvitationPage) ---
  [NOT_THE_INVITATION_RECIPIENT_CODE]: {
    key: 'organization.errors.notTheRecipient',
    defaultValue: 'You are not the recipient of the invitation',
  },
  // One sentence for every state the server folds into "not found": an
  // unknown id, an invitation already accepted, declined or cancelled, and one
  // past its expiry. The server answers all of them alike, so the sentence
  // names them all, and tells the invitee who already accepted where the
  // organization is (objectstack#33650).
  INVITATION_NOT_FOUND: {
    key: INVITATION_NOT_FOUND_ENTRY.key,
    defaultValue: INVITATION_NOT_FOUND_ENTRY.defaultValue,
  },
};

/** Last-resort text when the rejection carries neither a known code nor a message. */
const UNKNOWN_ERROR = {
  key: 'organization.errors.unknown',
  defaultValue: 'Something went wrong. Please try again.',
};

/** Read the machine code off a thrown value, if it carries one. */
function errorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && code ? code : undefined;
}

/**
 * better-auth's code for an accept or a decline refused because the session's
 * address is not verified. objectstack answers it on every deployment
 * (plugin-auth `invitation-accept-verified-email.ts`).
 */
export const ACCEPT_NEEDS_VERIFIED_EMAIL_CODE =
  'EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION';

/**
 * Was this rejection an accept or a decline refused for an unverified address?
 * Read by code only. The accept page answers it with the verification screen
 * rather than a toast: the person's next step is to verify, not to retry.
 */
export function isAcceptNeedsVerifiedEmail(err: unknown): boolean {
  return errorCode(err) === ACCEPT_NEEDS_VERIFIED_EMAIL_CODE;
}

/**
 * Was this rejection the signed-in account not being the invitation's
 * recipient? Read by code only, never by the sentence.
 */
export function isNotTheInvitationRecipient(err: unknown): boolean {
  return errorCode(err) === NOT_THE_INVITATION_RECIPIENT_CODE;
}

/**
 * The verification screen that answers {@link isAcceptNeedsVerifiedEmail}, as a
 * router path: `/verify-email-prompt` with the account's address (`email`) and
 * the router path the verification mail's link returns to (`redirect`). Each
 * is left out when absent.
 *
 * The route is the host's: the console declares it, and a host that mounts
 * the accept page or the console's action runtime without it sends the person
 * nowhere (the package README, "Hosting the invitation pages").
 */
export function verifyEmailPromptPath(
  email: string | null | undefined,
  redirect: string | null | undefined,
): string {
  const sp = new URLSearchParams();
  if (email) sp.set('email', email);
  if (redirect) sp.set('redirect', redirect);
  return `/verify-email-prompt?${sp.toString()}`;
}

/**
 * {@link verifyEmailPromptPath} for a refusal that did not come from the accept
 * page — the invitation inbox's `accept_invitation` action: the mail's link
 * returns to the accept page for that invitation, where the person accepts
 * once verified. No invitation id, no `redirect`.
 */
export function invitationVerifyEmailPromptPath(
  email: string | null | undefined,
  invitationId: unknown,
): string {
  const redirect = typeof invitationId === 'string' && invitationId
    ? `/accept-invitation/${encodeURIComponent(invitationId)}`
    : undefined;
  return verifyEmailPromptPath(email, redirect);
}

/**
 * Resolve a rejected organization call into the message to show the user.
 *
 * Order — mapped code, then the server's own sentence, then the site's own
 * fallback, then a translated last resort:
 *
 *   1. a code this console maps  -> the localized message (for a row marked
 *      `preferUserMessage`, the producer's `userMessage` first)
 *   2. any other `Error` message -> verbatim, whatever language it is in
 *   3. `fallback`, when given    -> the caller's own localized sentence
 *   4. none of the above         -> `organization.errors.unknown`
 *
 * Step 3 exists so adopting this helper cannot *lose* information: several call
 * sites already carried a specific translated fallback ("Failed to update role")
 * for the non-`Error` branch, and collapsing those into one generic sentence
 * would have been a regression bought with the fix.
 *
 * @param err      - the value a rejected auth-client promise threw
 * @param t        - the active translator
 * @param fallback - the caller's own message for a rejection carrying no text
 */
export function resolveOrgErrorMessage(
  err: unknown,
  t: OrgTranslate,
  fallback?: OrgErrorEntry,
): string {
  const code = errorCode(err);
  if (code) {
    const entry = ORG_ERROR_MESSAGE_KEYS[code];
    if (entry) {
      if (entry.preferUserMessage) {
        const userMessage = producerUserMessage(err);
        if (userMessage) return userMessage;
      }
      return t(entry.key, { defaultValue: entry.defaultValue });
    }
  }
  const message = err instanceof Error ? err.message : undefined;
  if (typeof message === 'string' && message.trim()) return message;
  if (fallback) return t(fallback.key, { defaultValue: fallback.defaultValue });
  return t(UNKNOWN_ERROR.key, { defaultValue: UNKNOWN_ERROR.defaultValue });
}

/** The producer-marked user-facing sentence on a thrown value, if it carries a non-blank one. */
function producerUserMessage(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const userMessage = (err as { userMessage?: unknown }).userMessage;
  return typeof userMessage === 'string' && userMessage.trim() ? userMessage : undefined;
}

/**
 * What a refused create tells the account to do next: the hosted control
 * plane's `details.next_step` on {@link UNPAID_ORGANIZATION_LIMIT_REACHED}.
 * `upgrade_to_team` means upgrading one of the account's Free organizations
 * frees a slot; `contact_support` means no upgrade would, and the sentence
 * names the address.
 */
export type OrgCreateNextStep = 'upgrade_to_team' | 'contact_support';

const ORG_CREATE_NEXT_STEPS: ReadonlySet<string> = new Set<OrgCreateNextStep>(['upgrade_to_team', 'contact_support']);

/**
 * Read the next step off a rejected organization create, or `undefined` when
 * the rejection is not {@link UNPAID_ORGANIZATION_LIMIT_REACHED} or names no
 * step this console knows. Keyed on the code, like every row of
 * {@link ORG_ERROR_MESSAGE_KEYS}, and read from `details` as the auth client
 * carries it (flat body or ADR-0112 envelope alike); the sentence is never
 * parsed for it.
 */
export function readOrgCreateNextStep(err: unknown): OrgCreateNextStep | undefined {
  if (errorCode(err) !== UNPAID_ORGANIZATION_LIMIT_REACHED) return undefined;
  const details = (err as { details?: unknown }).details;
  if (typeof details !== 'object' || details === null) return undefined;
  const step = (details as { next_step?: unknown }).next_step;
  return typeof step === 'string' && ORG_CREATE_NEXT_STEPS.has(step) ? (step as OrgCreateNextStep) : undefined;
}

/** Read the HTTP status off a thrown value, if it carries one. */
function errorStatus(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const status = (err as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * Resolve a rejected invitation LOOKUP (`getInvitation`, better-auth's
 * `GET /organization/get-invitation`) into the message to show the invitee.
 *
 * That route is the one organization route whose not-found answer carries no
 * code: better-auth 1.7.12 (`crud-invites.mjs`, `getInvitation`) throws
 * `APIError.fromStatus("BAD_REQUEST", { message: "Invitation not found!" })`
 * for an unknown id and for an invitation that is accepted, rejected,
 * canceled or expired, where `accept-invitation` throws the coded
 * `INVITATION_NOT_FOUND` for the same states. Every other 400 the route can
 * answer names its code (`ORGANIZATION_NOT_FOUND`,
 * `INVITER_IS_NO_LONGER_A_MEMBER_OF_THE_ORGANIZATION`, better-call's
 * `VALIDATION_ERROR`). So a 400 with NO code, from this route only, is that
 * answer, and it reads as the not-found sentence. The English text is never
 * read, for the reason the header gives.
 *
 * Everything else goes through {@link resolveOrgErrorMessage} unchanged: a
 * coded refusal maps by its code, and a code-less answer with another status
 * (a 401 from a session that ended, a 5xx) keeps its own message.
 *
 * Only the caller knows which route it called, so this is a separate entry
 * point rather than a status rule inside {@link resolveOrgErrorMessage}: a
 * code-less 400 from any other organization route is not a not-found.
 */
export function resolveInvitationLookupMessage(err: unknown, t: OrgTranslate): string {
  if (errorCode(err) === undefined && errorStatus(err) === 400) {
    return t(INVITATION_NOT_FOUND_ENTRY.key, { defaultValue: INVITATION_NOT_FOUND_ENTRY.defaultValue });
  }
  return resolveOrgErrorMessage(err, t, INVITATION_NOT_FOUND_ENTRY);
}

/** plugin-auth's code for a signed-in recipient's own already-accepted invitation. */
export const INVITATION_ALREADY_ACCEPTED_CODE = 'INVITATION_ALREADY_ACCEPTED';

/** The organization an invitee already joined, as the invitation lookup's refusal names it. */
export interface JoinedOrganization {
  organizationId: string;
  organizationName: string;
}

/**
 * Read a rejected invitation LOOKUP as the invitee's own already-accepted
 * invitation, or `undefined` for any other rejection (objectstack#40719).
 *
 * plugin-auth answers `get-invitation` for a signed-in recipient who accepted
 * the invitation, and is a member of its organization now, with `409
 * INVITATION_ALREADY_ACCEPTED` naming that organization; `@object-ui/auth`
 * carries the names on the thrown error. Keyed on the code alone, never the
 * sentence. A refusal that names no organization id and name is not read as
 * joined: the page would have nothing to welcome the invitee to or to open,
 * so it falls to {@link resolveInvitationLookupMessage} like any other.
 */
export function readInvitationAlreadyAccepted(err: unknown): JoinedOrganization | undefined {
  if (errorCode(err) !== INVITATION_ALREADY_ACCEPTED_CODE) return undefined;
  const { organizationId, organizationName } = err as { organizationId?: unknown; organizationName?: unknown };
  if (typeof organizationId !== 'string' || !organizationId) return undefined;
  if (typeof organizationName !== 'string' || !organizationName.trim()) return undefined;
  return { organizationId, organizationName };
}

// ---------------------------------------------------------------------------
// The organization delete that the server refuses (objectstack#32648)
// ---------------------------------------------------------------------------

/**
 * One table a refused organization delete still holds rows in: an entry of
 * plugin-auth's 409 `DELETE_RESTRICTED` `dependents` list, as `@object-ui/auth`
 * carries it on the thrown error. `count` is absent where the server withholds it.
 */
export interface OrgDeleteDependent {
  object: string;
  count?: number;
}

/** A refused organization delete, as the settings page draws it. */
export interface OrgDeleteRefusal {
  dependents: OrgDeleteDependent[];
  /** The producer-marked user-facing sentence, when the server sent one. */
  userMessage?: string;
}

function isOrgDeleteDependent(entry: unknown): entry is OrgDeleteDependent {
  if (typeof entry !== 'object' || entry === null) return false;
  const { object, count } = entry as { object?: unknown; count?: unknown };
  return typeof object === 'string' && object !== '' && (count === undefined || typeof count === 'number');
}

/**
 * Read a rejected organization delete as the refusal of an organization that
 * still owns records, or `undefined` for any other rejection. Keyed on the
 * code alone, like every row of {@link ORG_ERROR_MESSAGE_KEYS}: the server's
 * English `message` names API names (`sys_billing_invoice_line (1)`) and is
 * never read, translated or shown. The refusal is the delete's contract, so a
 * `DELETE_RESTRICTED` with no list is still this refusal, just with nothing
 * to enumerate.
 */
export function readOrgDeleteRefusal(err: unknown): OrgDeleteRefusal | undefined {
  if (errorCode(err) !== 'DELETE_RESTRICTED') return undefined;
  const raw = (err as { dependents?: unknown }).dependents;
  const dependents = Array.isArray(raw) ? raw.filter(isOrgDeleteDependent) : [];
  const userMessage = (err as { userMessage?: unknown }).userMessage;
  return typeof userMessage === 'string' && userMessage.trim() ? { dependents, userMessage } : { dependents };
}

/** One line of the refusal's list. `object` is `null` on the "other records" line. */
export interface OrgDeleteRefusalRow {
  object: string | null;
  label: string;
  count?: number;
}

/**
 * The refusal's list as the user reads it: each dependent under its object
 * label, in the server's order, then ONE line for every dependent no label
 * resolves for, under `otherLabel`. An API name is never shown in a label's
 * place: an unresolved object is counted on that line, not named. The line's
 * count is the sum of its members' counts, and absent when any member's count
 * was withheld, since a partial sum would read as the total.
 *
 * @param labelOf    - the object's label in the active language, `''` when none resolves
 * @param otherLabel - the localized name of the line that gathers the rest
 */
export function orgDeleteRefusalRows(
  dependents: readonly OrgDeleteDependent[],
  labelOf: (object: string) => string,
  otherLabel: string,
): OrgDeleteRefusalRow[] {
  const rows: OrgDeleteRefusalRow[] = [];
  let unlabelled = 0;
  let unlabelledCount: number | undefined = 0;
  for (const { object, count } of dependents) {
    const label = labelOf(object).trim();
    if (label) {
      rows.push(count === undefined ? { object, label } : { object, label, count });
      continue;
    }
    unlabelled += 1;
    unlabelledCount = unlabelledCount === undefined || count === undefined ? undefined : unlabelledCount + count;
  }
  if (unlabelled > 0) {
    rows.push(
      unlabelledCount === undefined
        ? { object: null, label: otherLabel }
        : { object: null, label: otherLabel, count: unlabelledCount },
    );
  }
  return rows;
}
