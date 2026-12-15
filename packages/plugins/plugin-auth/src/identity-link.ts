// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Identity-based explicit linking — ADR-0166 D1.
 *
 * A provider entry of `oidcProviders` may declare `linkByIdentity: true`.
 * Through such a provider, and only through it, a person who is signed in may
 * bind an identity whose address differs from the account's, or which carries
 * a placeholder. The binding is the `sys_account` row of the provider and the
 * identity's id, as every binding is. The six rules of D1 are all enforced
 * here or wired from here; none is left to the host (ADR-0049):
 *
 *  1. A declaring provider reaches a person only through the binding. That
 *     follows from rule 2 (no implicit link) and from `disableSignUp` (no new
 *     person), which rule 6 makes mandatory.
 *  2. Only an explicit link binds. An implicit link through a declaring
 *     provider is refused with `account_not_linked`, whatever the address
 *     ({@link refuseLinkAcrossAddresses}). A link is explicit only when the
 *     OAuth state the callback parsed names this person's link.
 *  3. plugin-auth holds the vendor's `accountLinking.allowDifferentEmails`. It
 *     is one boolean for the whole instance, so the auth instance pins it on
 *     after the host's `accountLinking` is spread, and a host that sets it, to
 *     any value, is refused when the server starts
 *     ({@link assertIdentityLinkConfig}).
 *  4. The address check comes back in plugin-auth's own `validateUserInfo`
 *     gate, on EVERY link through a provider that does not declare
 *     `linkByIdentity` ({@link refuseLinkAcrossAddresses}). It does not first
 *     ask whether the link is explicit, and it fails closed.
 *  5. The id-token form of `/link-social` is refused for every provider
 *     ({@link refuseIdTokenLinkSocial}): it is the vendor's second reader of
 *     the option and never calls the gate.
 *  6. A declaring provider is trusted (the auth instance adds it to
 *     `trustedProviders`, so the vendor's refusal of an untrusted provider
 *     that does not vouch for the address does not refuse a placeholder), and
 *     an entry that declares `linkByIdentity` without `disableSignUp: true` is
 *     refused when the server starts. So is a declaring id that more than one
 *     entry carries, or that is also a `socialProviders` key: the trust and
 *     the exemption go by id, and the vendor serves the first entry of an id
 *     (which need not be the declaring one), or the built-in provider of that
 *     id when the entry could not be built.
 *
 * ## The vendor's readers of the option (better-auth 1.7.29)
 *
 * Exactly two: `oauth2/link-account.mjs` (`linkOAuthAccount`, the redirect
 * form of an explicit link, which asks the gate first) and
 * `api/routes/account.mjs` (the id-token form of `/link-social`, which never
 * asks it). `identity-link.test.ts` pins the count, so a vendor upgrade that
 * adds a third reader goes red there instead of quietly opening it.
 *
 * ## "No state" is not "unreadable"
 *
 * The vendor's `getOAuthState()` answers `null` inside a request that carries
 * no OAuth state (an id-token `/sign-in/social`, a SAML callback): that is no
 * state, and such a request is simply not an explicit link. It throws only
 * outside the vendor's request scope, which plugin-auth opens around every
 * request it serves (`auth-manager-request-routing.ts`); that is a state that
 * cannot be read, and every link judged then is refused (rule 4's fail-closed
 * half, and rule 2's for a declaring provider).
 *
 * ## "Declares" is the provider id AND the OAuth method
 *
 * The exemption is bound to a generic-OAuth sign-in (`source.method ===
 * 'oauth'`) through an entry that declares it, as the platform identity
 * provider's exception is (`isPlatformIdpSource`). An SSO provider row
 * registered under the same id carries `sso-oidc` / `sso-saml` and gets no
 * exemption: it is compared like any other provider.
 */

import { linkSourceProviderId, PLATFORM_IDP_PROVIDER_ID, type LinkingContextResolver, authContextOf } from './implicit-account-linking.js';

/** The decision record every refusal and comment here points at. */
export const IDENTITY_LINK_DECISION = 'ADR-0166 D1';

/**
 * The vendor's own code for an explicit link whose identity address differs
 * from the account's (`OAUTH_CALLBACK_ERROR_CODES.EMAIL_DOES_NOT_MATCH`), so
 * the console's sentence for it and every client that branches on it stand
 * unchanged.
 */
export const LINK_ADDRESS_MISMATCH = 'email_does_not_match';

/** Rule 2's refusal: the vendor's implicit-link refusal code, as `implicit-account-linking.ts` answers it. */
export const LINK_BY_IDENTITY_IMPLICIT_REFUSED = 'account_not_linked';

/**
 * Rule 5's refusal code, registered in the ADR-0112 ledger under
 * `@objectstack/plugin-auth`. A 400: the request names a form the server does
 * not serve, whoever sends it and whatever account it names.
 */
export const LINK_SOCIAL_ID_TOKEN_REFUSED = 'ACCOUNT_LINK_ID_TOKEN_REFUSED';

/** The vendor path rule 5 judges. */
export const LINK_SOCIAL_PATH = '/link-social';

export const LINK_ADDRESS_MISMATCH_DESCRIPTION =
  "The sign-in method's email address is not this account's, and this sign-in method links only an identity " +
  'with the same address. The account was not linked.';

export const LINK_BY_IDENTITY_IMPLICIT_DESCRIPTION =
  'This sign-in method signs in only an account it is already linked to. Sign in another way and link it from ' +
  'your account settings.';

export const LINK_SOCIAL_ID_TOKEN_DESCRIPTION =
  'Linking a sign-in method with an ID token is not supported. Start the link with a redirect instead: send ' +
  '/link-social without idToken and open the URL it answers.';

/** The slice of an `oidcProviders` entry this module reads. */
interface IdentityLinkEntry {
  providerId?: unknown;
  linkByIdentity?: unknown;
  disableSignUp?: unknown;
}

/** The slice of the auth manager's options this module reads. */
export interface IdentityLinkConfig {
  oidcProviders?: ReadonlyArray<unknown> | null;
  socialProviders?: unknown;
  account?: unknown;
}

/**
 * The provider ids whose entry declares `linkByIdentity: true`. Only the
 * literal `true` declares: anything else leaves the provider under the
 * address check, the safe side (and {@link assertIdentityLinkConfig} refuses
 * a value that is not a boolean anyway).
 */
export function linkByIdentityProviderIds(config: IdentityLinkConfig | undefined): Set<string> {
  const ids = new Set<string>();
  for (const raw of config?.oidcProviders ?? []) {
    const entry = raw as IdentityLinkEntry | null;
    if (entry?.linkByIdentity === true && typeof entry.providerId === 'string' && entry.providerId.length > 0) {
      ids.add(entry.providerId);
    }
  }
  return ids;
}

const entryName = (entry: IdentityLinkEntry, index: number): string =>
  typeof entry.providerId === 'string' && entry.providerId.length > 0
    ? `oidcProviders entry "${entry.providerId}"`
    : `oidcProviders[${index}]`;

/**
 * The start-time half of D1: rules 3 and 6, and the platform identity
 * provider. Run by the auth manager where a configuration enters it: in its
 * constructor, and on the merged result of `applyConfigPatch` when the patch
 * carries `oidcProviders` or `account`. Each refusal names what it refuses and
 * the remedy, as the manager's other entry assertions do.
 */
export function assertIdentityLinkConfig(config: IdentityLinkConfig | undefined): void {
  const linking = (config?.account as { accountLinking?: unknown } | undefined)?.accountLinking;
  if (
    linking &&
    typeof linking === 'object' &&
    Object.prototype.hasOwnProperty.call(linking, 'allowDifferentEmails') &&
    (linking as { allowDifferentEmails?: unknown }).allowDifferentEmails !== undefined
  ) {
    throw new Error(
      '[auth] account.accountLinking.allowDifferentEmails is set by plugin-auth and cannot be set by the host ' +
        `(${IDENTITY_LINK_DECISION}, rule 3). The option is one switch for every sign-in method at once: on, it would ` +
        'link an identity with another email address through any provider. Remove it. To let one provider link an ' +
        'identity whose address differs from the account\'s, declare `linkByIdentity: true` (with `disableSignUp: true`) ' +
        'on that provider\'s oidcProviders entry; every other provider keeps the same-address rule.',
    );
  }
  (config?.oidcProviders ?? []).forEach((raw, index) => {
    const entry = (raw ?? {}) as IdentityLinkEntry;
    if (entry.linkByIdentity === undefined) return;
    const name = entryName(entry, index);
    if (typeof entry.linkByIdentity !== 'boolean') {
      throw new Error(`[auth] ${name}: linkByIdentity must be true or false (${IDENTITY_LINK_DECISION}).`);
    }
    if (!entry.linkByIdentity) return;
    if (entry.providerId === PLATFORM_IDP_PROVIDER_ID) {
      throw new Error(
        `[auth] ${name}: the platform identity provider cannot declare linkByIdentity (${IDENTITY_LINK_DECISION}). ` +
          'It signs in the environment\'s own people by their address. Remove linkByIdentity from this entry.',
      );
    }
    if (entry.disableSignUp !== true) {
      throw new Error(
        `[auth] ${name} declares linkByIdentity without disableSignUp: true (${IDENTITY_LINK_DECISION}, rule 6). ` +
          'A provider that may link an identity of any address must not create anyone: an identity it does not know ' +
          'would otherwise become a new person on its first sign-in. Add disableSignUp: true to the entry.',
      );
    }
  });
  // The exemption and the automatic trust are granted per provider id, while
  // rule 6's stop is checked per entry, and the vendor serves the FIRST entry
  // of an id (a duplicate id only warns). So a declaring id that another entry
  // also carries could be served by an entry without `disableSignUp: true`:
  // trusted, linking any address, and still creating people. Refused here.
  const entries = (config?.oidcProviders ?? []).map((raw) => (raw ?? {}) as IdentityLinkEntry);
  for (const providerId of linkByIdentityProviderIds(config)) {
    const carriers = entries.filter((entry) => entry.providerId === providerId).length;
    if (carriers > 1) {
      throw new Error(
        `[auth] oidcProviders: ${carriers} entries carry the id "${providerId}", and at least one of them declares ` +
          `linkByIdentity (${IDENTITY_LINK_DECISION}, rule 6). The sign-in flow serves only the first entry of an id, ` +
          'so the declaration and its disableSignUp: true may not be the entry that runs. Keep one entry for this id.',
      );
    }
  }
  // A built-in social provider of the same id is the other carrier: the vendor
  // puts generic providers first (a shadow only warns), so the declaring entry
  // normally hides it, but an entry whose discovery fails is not built and the
  // built-in provider of that id then serves, under the declaring id, exempt
  // from the address check and trusted. Refused here.
  const social = config?.socialProviders;
  if (social && typeof social === 'object') {
    for (const providerId of linkByIdentityProviderIds(config)) {
      if (Object.prototype.hasOwnProperty.call(social, providerId)) {
        throw new Error(
          `[auth] oidcProviders entry "${providerId}" declares linkByIdentity, and socialProviders also carries the ` +
            `id "${providerId}" (${IDENTITY_LINK_DECISION}, rules 4 and 6). When the entry cannot be built, the ` +
            'built-in provider of that id serves under it, trusted and free of the address check. Give the entry ' +
            'an id that no socialProviders key uses.',
        );
      }
    }
  }
}

/** Is this `validateUserInfo` source a generic-OAuth sign-in through a declaring provider? */
export function isLinkByIdentitySource(source: unknown, declaring: ReadonlySet<string>): boolean {
  const method = (source as { method?: unknown } | undefined)?.method;
  const providerId = linkSourceProviderId(source);
  return method === 'oauth' && providerId !== undefined && declaring.has(providerId);
}

/** The slice of the vendor's OAuth state this module reads: the link `/link-social` wrote. */
interface OAuthLinkState {
  link?: { userId?: unknown; email?: unknown } | null;
}

/** Reads the OAuth state of the current request: `null` for no state; throws when it cannot be read. */
export type OAuthStateReader = () => Promise<OAuthLinkState | null | undefined>;

const vendorOAuthState: OAuthStateReader = async () => {
  const { getOAuthState } = await import('better-auth/api');
  return (await getOAuthState()) as OAuthLinkState | null;
};

export interface LinkAcrossAddressesOptions {
  /** The provider ids that declare `linkByIdentity`, read from the current configuration. */
  declaring: ReadonlySet<string>;
  /** Fallback for the store when the endpoint context carries none (a server-side call). */
  resolveContext?: LinkingContextResolver;
  /** Test seam; the vendor's `getOAuthState` otherwise. */
  readState?: OAuthStateReader;
  logInfo?: (message: string, meta?: Record<string, unknown>) => void;
}

/** Two addresses are one when they are equal ignoring case, as the vendor compares them. */
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * The `validateUserInfo` half of D1 rules 2 and 4, for every call with the
 * action `link-account` (an explicit link through `linkOAuthAccount`, and an
 * implicit link through `handleOAuthUserInfo`). Answers the refusal, or
 * `undefined` to let the next rule judge. Throws when it cannot read what it
 * judges, and the vendor's `assertValidUserInfo` turns a throw into a refusal
 * (`validation_failed`): fail closed.
 *
 *  - Through a declaring provider (id AND `oauth` method): the link passes
 *    only when the OAuth state carries this person's link; any other link
 *    through it is implicit and refused with `account_not_linked`. The
 *    address is not compared.
 *  - Through any other provider: the identity's address is compared with the
 *    account's, ignoring case, and a difference is refused with
 *    `email_does_not_match`. The account's address is the one the link
 *    recorded in the OAuth state when the state carries this person's link
 *    (what the vendor's own check compares), and the stored address of the
 *    person the link would be written to otherwise. An identity with no
 *    address is refused; a person or an address that cannot be read throws.
 */
export async function refuseLinkAcrossAddresses(
  data: { user?: Record<string, unknown>; source?: { action?: string; method?: string } } | undefined,
  ctx: unknown,
  options: LinkAcrossAddressesOptions,
): Promise<{ error: string; errorDescription: string } | undefined> {
  if (data?.source?.action !== 'link-account') return undefined;
  const userId = nonEmpty(data.user?.id) ? data.user.id : undefined;
  const providerId = linkSourceProviderId(data.source);
  if (!userId || !providerId) {
    throw new Error('account link: the provider or the person is missing — refusing');
  }
  let state: OAuthLinkState | null | undefined;
  try {
    state = await (options.readState ?? vendorOAuthState)();
  } catch {
    throw new Error('account link: the OAuth state cannot be read — refusing');
  }
  const link = state?.link && state.link.userId === userId ? state.link : undefined;

  if (isLinkByIdentitySource(data.source, options.declaring)) {
    if (link) return undefined;
    options.logInfo?.('[auth] implicit link refused: the provider links by identity only', { providerId });
    return { error: LINK_BY_IDENTITY_IMPLICIT_REFUSED, errorDescription: LINK_BY_IDENTITY_IMPLICIT_DESCRIPTION };
  }

  const identityAddress = data.user?.email;
  if (!nonEmpty(identityAddress)) {
    options.logInfo?.('[auth] link refused: the identity carries no email address', { providerId });
    return { error: LINK_ADDRESS_MISMATCH, errorDescription: LINK_ADDRESS_MISMATCH_DESCRIPTION };
  }
  let accountAddress: unknown;
  if (link) {
    accountAddress = link.email;
  } else {
    const auth = authContextOf(ctx) ?? (await options.resolveContext?.(ctx));
    if (!auth) throw new Error('account link: store unavailable — refusing');
    accountAddress = (await auth.internalAdapter.findUserById(userId))?.email;
  }
  if (!nonEmpty(accountAddress)) {
    throw new Error("account link: the account's email address cannot be read — refusing");
  }
  if (sameAddress(identityAddress, accountAddress)) return undefined;
  options.logInfo?.('[auth] link refused: the identity address is not the account\'s', { providerId });
  return { error: LINK_ADDRESS_MISMATCH, errorDescription: LINK_ADDRESS_MISMATCH_DESCRIPTION };
}

/**
 * Rule 5, from the global before-hook: a `/link-social` request whose body
 * carries an `idToken` is refused before the vendor's handler runs, for every
 * provider, with a located 400. The hook runs for an HTTP request and for a
 * server-side `auth.api.linkSocialAccount` call alike, so neither reaches the
 * vendor's id-token branch. Only the key's presence is judged; nothing it
 * carries is read.
 */
export async function refuseIdTokenLinkSocial(ctx: unknown): Promise<void> {
  const c = ctx as { path?: unknown; body?: unknown } | undefined;
  if (c?.path !== LINK_SOCIAL_PATH) return;
  const body = c.body as { idToken?: unknown } | null | undefined;
  if (!body || typeof body !== 'object' || body.idToken === undefined || body.idToken === null) return;
  const { APIError } = await import('better-auth/api');
  throw new APIError('BAD_REQUEST', {
    code: LINK_SOCIAL_ID_TOKEN_REFUSED,
    message: LINK_SOCIAL_ID_TOKEN_DESCRIPTION,
    details: { location: 'body.idToken' },
  });
}
