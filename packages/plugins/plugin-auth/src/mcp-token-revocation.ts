// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Revoking an MCP access token, through the OAuth consent the installed
 * provider already records (objectstack-ai/cloud#3606, ruling A).
 *
 * The ruling, verbatim:
 *
 * > 方案 A（推荐）： 以平台已有的「授权同意」记录为准。撤销或撤回时删掉这条记录，每次 MCP 请求都查一次，记录不在就拒绝。不新增对象、表或门禁，控制台的撤回也随之真正生效。代价是每次 MCP 请求多一次带索引的读取，撤销后用户下次连接要重新同意。
 *
 * An MCP access token is a JWT the provider signs and never stores, so there
 * is no token row to delete. The grant it was minted under IS stored: the
 * consent row (`oauthConsent`, `sys_oauth_consent`) keyed by client, user and
 * the organization the consent bound (`reference_id`, the token's
 * `organization_id` claim). So the consent is the revocable record:
 *
 *  - **The MCP door reads it on every request** ({@link mcpConsentAdmits},
 *    called by `verifyMcpAccessToken`). A token whose consent is gone, or
 *    whose consent was created after the token was issued (revoked, then
 *    granted again), verifies as no principal, and so does a token whose
 *    client is disabled (objectstack-ai/cloud#3820, card 2), and a token
 *    issued before its subject's password last changed. A store error
 *    refuses too. `@objectstack/spec` `IAuthService.verifyMcpAccessToken`
 *    already says this: a falsy value when the token is revoked, and callers
 *    fail CLOSED.
 *  - **`/oauth2/revoke` deletes it** ({@link answerMcpTokenRevocation}) and
 *    revokes the grant's refresh family: the client's refresh tokens for that
 *    user, except those minted under another organization
 *    ({@link revokeMcpGrant}).
 *  - **The Console's withdraw** (`authorized-clients-withdraw.ts`, the own and
 *    the admin door) revokes a grant through {@link revokeMcpGrant} too, keyed
 *    by the consent id; the read above refuses on the next request.
 *  - **The end of an organization membership**
 *    (`membership-ended-access-revocation.ts`) revokes the person's grants made
 *    in that organization through {@link revokeMcpGrant} too, so a client they
 *    connected there is not connected again when they are added back.
 *
 * No object, table or gate is added. The costs the ruling accepts: one
 * indexed read per MCP request (`client_id` and `user_id` are both indexed
 * columns of the provider's schema), and after a revoke the person consents
 * again on the next connect.
 *
 * ## The revoke wrap runs AFTER the provider, and reads only its answer
 *
 * Client authentication on `/oauth2/revoke` stays the provider's and runs
 * first, unchanged: this module never authenticates a client. It acts on two
 * answers the provider gives only once the client has authenticated:
 *
 *  - `unsupported_token_type`: the provider found a JWT access token that
 *    verifies for this issuer and carries an `azp`, and says it cannot revoke
 *    it (`@better-auth/oauth-provider` 1.7.12, `revokeJwtAccessToken`). This
 *    module verifies the token itself as an MCP access token
 *    (`verifyMcpAccessTokenClaims`: signature against this deployment's key
 *    set, issuer, MCP audience, a delegated subject) and compares its `azp`
 *    with the client the provider authenticated. A match deletes the consent
 *    and the refresh family and answers 200. Another client's token answers
 *    a 200 that touches nothing (RFC 7009 section 2.1). A token that is not an
 *    MCP access token, or a server-only `skip_consent` client, which has no
 *    consent row to delete, keeps the provider's honest answer.
 *  - `invalid_request` with one of the provider's "this token is not one I
 *    know" descriptions ({@link UNKNOWN_TOKEN_DESCRIPTIONS}): the provider
 *    searched only where the `token_type_hint` pointed, and RFC 7009 section
 *    2.1 requires a hint that does not locate the token to widen the search
 *    to every token type the server supports. So this module looks for an MCP
 *    access token first, exactly as above (same client: revoked; another
 *    client: a 200 that touches nothing; a `skip_consent` client: the honest
 *    `unsupported_token_type`). Only a token that is not one answers 200 as
 *    unknown (RFC 7009 section 2.2). Every other `invalid_request` (a
 *    malformed request, a repeated parameter) and every `invalid_client`
 *    passes through unchanged.
 *
 * A store error while revoking answers 503 (RFC 7009 section 2.2.1: the
 * token still stands and the client may retry later), and a retry completes
 * the revoke, because every step is idempotent.
 *
 * Which client authenticated is read off the request in the provider's own
 * order (`extractClientCredentials`): a JWT client assertion's `sub`, else
 * the `Basic` credentials, else the one form `client_id`. The provider's
 * `unsupported_token_type` proves those credentials authenticated, so
 * reading the identifier they name is not a second authentication. A shape
 * this module cannot read the same way (an assertion type it does not know,
 * another authorization scheme) keeps the provider's answer.
 *
 * ⛔ Never move this wrap before the provider, and ⛔ never answer from it a
 * request the provider has not answered first.
 */

import { decodeJwt } from 'jose';
import {
  issuedBeforeCredentialChange,
  readCredentialChangedAt,
  type CredentialClockReader,
} from './credential-change-ends-prior-access.js';
import {
  CLIENT_ASSERTION_TYPE,
  decodeBasicCredentials,
  stripAccessTokenAuthorizationScheme,
} from '@better-auth/core/oauth2';

/** The provider endpoint path (`betterAuthEndpointPath`) the wrap answers. */
export const OAUTH_REVOKE_PATH = '/oauth2/revoke';

/**
 * The `error_description` values `@better-auth/oauth-provider` 1.7.12 answers
 * on `/oauth2/revoke` with `invalid_request` AFTER the client authenticated,
 * when the token is one it does not know: `revokeAccessToken` ("Invalid access
 * token"), `revokeEndpoint` and `revokeRefreshToken` ("token not found"), and
 * a refresh token already revoked ("refresh token revoked").
 *
 * A closed list, so an answer outside it passes through: a provider bump that
 * rewords one of these keeps its 400 and the pin in
 * `mcp-token-revocation.test.ts` goes red, rather than a new refusal becoming
 * a 200 nobody chose.
 */
export const UNKNOWN_TOKEN_DESCRIPTIONS: ReadonlySet<string> = new Set([
  'Invalid access token',
  'token not found',
  'refresh token revoked',
]);

/** One `where` clause, in better-auth's adapter dialect. */
interface AdapterWhere {
  field: string;
  value: unknown;
  operator?: string;
}

/**
 * The part of better-auth's storage adapter (`$context.adapter`) this module
 * uses: the adapter the provider itself reads and writes these rows through,
 * so the model names and field mapping are the provider's own.
 */
export interface OAuthGrantStore {
  findOne(query: { model: string; where: AdapterWhere[] }): Promise<unknown>;
  findMany(query: { model: string; where: AdapterWhere[] }): Promise<unknown[]>;
  delete(query: { model: string; where: AdapterWhere[] }): Promise<unknown>;
  deleteMany(query: { model: string; where: AdapterWhere[] }): Promise<unknown>;
}

/** The grant a verified MCP access token was minted under. */
export interface McpGrantKey {
  /** The token's `azp`: the client the consent was given to. */
  clientId: string;
  /** The token's `sub`: the person who consented. */
  userId: string;
  /** The token's `organization_id` claim: the consent's `reference_id`. Absent ⇒ a consent with none. */
  organizationId?: string;
}

/**
 * A consent or refresh-token row as the adapter answers it (camelCase, the
 * provider's field names). Both models store the organization reference the
 * grant was made under in `referenceId`.
 */
interface GrantRow {
  id?: unknown;
  referenceId?: unknown;
  createdAt?: unknown;
}

/**
 * Whether a consent row is the one for this organization reference — the
 * provider's own rule (`findConsent`): with a reference, the row carrying
 * exactly it; without one, a row whose reference is missing, null or empty.
 */
function isConsentFor(row: GrantRow, organizationId: string | undefined): boolean {
  return organizationId ? row.referenceId === organizationId : !row.referenceId;
}

/**
 * Whether a refresh-token row is in the family a revoke of this organization
 * reference deletes: a row of the grant's own organization (the consent rule
 * above: the provider copies the consent's reference onto the authorization
 * code, the refresh token it starts and every rotation of it), AND every row
 * with no reference, whatever organization is revoked.
 *
 * ⛔ A row with no reference dies on every revoke of the client for that
 * person. Which grant it was minted under cannot be read off it (a row from
 * before consents bound an organization, or from any path that leaves the
 * reference unset, looks the same), so keeping it alive could leave the
 * withdrawn assistant a live refresh token: fail closed, as every revoke did
 * before refresh families were scoped. Only a row that names ANOTHER
 * organization is kept.
 */
function isRefreshFamilyRow(row: GrantRow, organizationId: string | undefined): boolean {
  return !row.referenceId || isConsentFor(row, organizationId);
}

/** The rows of `model` for (client, user) that `belongs` admits for the grant's organization. */
async function grantRowsOf(
  store: OAuthGrantStore,
  model: string,
  grant: McpGrantKey,
  belongs: (row: GrantRow, organizationId: string | undefined) => boolean,
): Promise<GrantRow[]> {
  const rows = await store.findMany({
    model,
    where: [
      { field: 'clientId', value: grant.clientId },
      { field: 'userId', value: grant.userId },
    ],
  });
  return (Array.isArray(rows) ? rows : []).filter(
    (row): row is GrantRow => !!row && typeof row === 'object' && belongs(row as GrantRow, grant.organizationId),
  );
}

const consentsOf = (store: OAuthGrantStore, grant: McpGrantKey) =>
  grantRowsOf(store, 'oauthConsent', grant, isConsentFor);

/** The client row as the adapter answers it (the provider's field names), or `null` when there is none. */
async function clientOf(
  store: OAuthGrantStore,
  clientId: string,
): Promise<{ skipConsent?: unknown; disabled?: unknown } | null> {
  return (await store.findOne({
    model: 'oauthClient',
    where: [{ field: 'clientId', value: clientId }],
  })) as { skipConsent?: unknown; disabled?: unknown } | null;
}

/** Whether the client is a server-only `skip_consent` client: one that never has a consent row. */
async function isSkipConsentClient(store: OAuthGrantStore, clientId: string): Promise<boolean> {
  return (await clientOf(store, clientId))?.skipConsent === true;
}

/**
 * The access-token claim that carries the token's issue time in milliseconds,
 * which the credential-change rule compares (`iat` is whole seconds). It is
 * written by this deployment's authorization server alone
 * ({@link issuedAtMsAccessTokenClaim}) into the JWT it signs, so a client
 * cannot set or alter it, and it is read only off a token whose signature has
 * verified (`verifyMcpAccessTokenClaims`), one spelling for both ends. It is
 * not in the provider's reserved access-token claim set. It has the lowest
 * precedence in the provider's claim merge: extension contributors are merged
 * first, and the per-issuance claims, `customAccessTokenClaims` and a
 * resource's `customClaims` override them.
 *
 * It is read only for a token admitted on a consent row
 * ({@link mcpConsentAdmits}); every other token is compared in whole seconds.
 */
export const MCP_ISSUED_AT_MS_CLAIM = 'iat_ms';

/**
 * The access-token claims contributor (`oauthProvider({ extensions })`,
 * `claims.accessToken`) that writes {@link MCP_ISSUED_AT_MS_CLAIM}: the
 * server's clock, read while the provider mints the token. The provider
 * stamps `iat` first, then derives the claims, then signs, so the value is
 * the mint's own instant, never earlier than the second `iat` names. It can
 * lie in a later second: the provider awaits store reads between the two
 * clock reads ({@link mcpTokenIssuedAtMs} places such a claim).
 *
 * Only at a mint: the provider hands every mint its grant type, and calls
 * the same contributor again with none when it re-derives an opaque token's
 * claims at introspection, long after the mint. There the clock would name
 * the introspection, not the issue, so nothing is contributed.
 */
export function issuedAtMsAccessTokenClaim(
  input: { grantType?: unknown },
  now: () => number = Date.now,
): Record<string, number> {
  return typeof input.grantType === 'string' && input.grantType ? { [MCP_ISSUED_AT_MS_CLAIM]: now() } : {};
}

/**
 * A verified MCP access token's issue time in milliseconds, for the
 * credential-change rule on a token admitted on a consent row (a token
 * admitted without one is compared on `iat * 1000`, {@link mcpConsentAdmits}):
 * the {@link MCP_ISSUED_AT_MS_CLAIM} the token was signed with, held inside
 * the second the token's own `iat` names. With `S` the start of that second:
 *
 *  - a claim inside the second is read as it is;
 *  - a claim LATER than the second is read as its last millisecond,
 *    `S + 999`. The provider reads the clock for `iat`, awaits store reads,
 *    then reads it for the claim, so a mint that crosses a second boundary
 *    signs such a claim. This is the latest time a token can be read as
 *    issued;
 *  - no claim, one that is not an integer number of milliseconds, or one
 *    EARLIER than the second is read as `S`, the whole-second rule.
 *
 * What that admits: the reading is never later than the claim, the instant
 * the server wrote before it signed. So a token whose claim was written
 * before a change is refused, in whichever second the change fell. A mint
 * that was already running when the password changed, and wrote its claim
 * after the change, is admitted when the change fell in the second of `iat`.
 * That was already so inside one second; now it also holds when that mint
 * ends in a later one. A change in any later second than `iat` still refuses
 * the token.
 *
 * ⛔ The fallback is the whole-second rule, never an admit: a token minted
 * before the claim shipped carries none, and an unreadable or earlier claim
 * cannot be placed, so the token is read as issued at the start of its second
 * and is refused in the second of a change, as it was before the claim
 * existed. ⛔ Never return a later claim as it is: no reading goes past the
 * second `iat` names. Both arguments come from the same verified payload;
 * nothing outside the signature reaches this function.
 */
export function mcpTokenIssuedAtMs(issuedAt: number, issuedAtMsClaim: unknown): number {
  const secondStartMs = issuedAt * 1000;
  if (typeof issuedAtMsClaim !== 'number' || !Number.isSafeInteger(issuedAtMsClaim) || issuedAtMsClaim < secondStartMs) {
    return secondStartMs;
  }
  return Math.min(issuedAtMsClaim, secondStartMs + 999);
}

/**
 * The grant read the MCP door makes on every request: does the grant a
 * verified token was minted under still stand?
 *
 * First the client (objectstack-ai/cloud#3820, card 2): a token whose client
 * is disabled (`sys_oauth_application.disabled`, the Disable action and
 * `POST /auth/admin/oauth2/toggle-disabled`), or whose client row is gone, is
 * refused. The provider already refuses a disabled client a new token
 * (`invalid_client` at the token endpoint, `client_disabled` at authorize)
 * and answers its tokens inactive at introspection, by the same truthy test
 * on the same column. Only this door read none of it, so a token minted
 * before the disable was served until it expired, up to the provider's
 * 3600 s access-token life. Disabling pauses the grant; it does not end it:
 * the consent and the refresh family stay, so once the client is enabled
 * again the same token and its refresh are served again. Ending the grant is
 * the withdraw (`authorized-clients-withdraw.ts`) or `/oauth2/revoke`.
 *
 * Then the account's password (`credential-change-ends-prior-access.ts`, the
 * one clock every credential rule reads): a token issued before the last
 * change of its subject's password is refused, whatever grant it was minted
 * under. A password reset ends the grant and every token minted under it; a
 * password change, and an administrator's routine set, keep the grant, so the
 * app gets a new token with its refresh token, issued after the change. The
 * comparison is that module's (`issuedBeforeCredentialChange`, strict `<`), in
 * milliseconds. For a token admitted on a consent row, the issue time is the
 * one {@link mcpTokenIssuedAtMs} reads: the server-written
 * {@link MCP_ISSUED_AT_MS_CLAIM} inside the signed token, so a token minted in
 * the second of the change, after it, is admitted (also when its mint ended
 * in a later second), and one minted in that second before it is refused. A
 * token whose claim is absent (minted before the claim shipped) or cannot be
 * placed keeps the whole-second rule on its `iat`, which refuses every token
 * minted in the second of the change: an issue time that cannot be placed is
 * never read as after the change. A token admitted
 * without a consent row (a server-only `skip_consent` client, below) is
 * compared on its `iat` in whole seconds, whatever claim it carries, so every
 * such token minted in the second of the change is refused. A clock that
 * cannot be read refuses, and so does no clock reader at all.
 *
 * Then the consent: admits when the consent for (`azp`, `sub`,
 * organization) exists and was created no later than the token was issued
 * (compared in whole seconds, the unit of `iat`). Refuses when it is missing,
 * when it is newer than the token (revoked and granted again: the old token
 * belongs to the old grant), when `iat` or the row's `createdAt` cannot be
 * read, and when there is no store. A server-only `skip_consent` client,
 * which has no consent row at all, is admitted without one (ruling A,
 * step 5), read off the client row already in hand. A store error
 * propagates, and the verifier answers it as a refusal.
 *
 * Three indexed reads per call: the client by its unique `client_id`, the
 * subject's password row (better-auth's `findCredentialAccount`), and the
 * consent by (`client_id`, `user_id`). The consent is read before the
 * password comparison, because the comparison's unit depends on it.
 */
export async function mcpConsentAdmits(
  store: OAuthGrantStore | undefined,
  grant: McpGrantKey,
  issuedAt: number | undefined,
  clock: CredentialClockReader | undefined,
  issuedAtMsClaim?: unknown,
): Promise<boolean> {
  if (!store || !clock) return false;
  const client = await clientOf(store, grant.clientId);
  if (!client || client.disabled) return false;
  if (typeof issuedAt !== 'number' || !Number.isFinite(issuedAt)) return false;
  const changedAtMs = await readCredentialChangedAt(clock, grant.userId);
  const [consent] = await consentsOf(store, grant);
  // The millisecond placement only for a token admitted on a consent row;
  // every other token is compared on `iat` in whole seconds.
  const issuedAtMs = consent ? mcpTokenIssuedAtMs(issuedAt, issuedAtMsClaim) : issuedAt * 1000;
  if (issuedBeforeCredentialChange(issuedAtMs, changedAtMs)) return false;
  if (!consent) return client.skipConsent === true;
  const createdAtMs =
    consent.createdAt instanceof Date || typeof consent.createdAt === 'string' || typeof consent.createdAt === 'number'
      ? new Date(consent.createdAt).getTime()
      : Number.NaN;
  if (!Number.isFinite(createdAtMs)) return false;
  return Math.floor(createdAtMs / 1000) <= issuedAt;
}

/**
 * How many times {@link revokeMcpGrant} reads and deletes the refresh family.
 * The second read finds the row a rotation racing the first pass wrote: that
 * rotation started from a row the first read returned and wrote its successor
 * after the read. A rotation needs a live row to start from, and the first
 * pass deletes every row it read, so a rotation that starts after it finds
 * none. The provider's own family delete, by filter, catches a successor
 * written before its delete runs; the second read runs later than that.
 */
const REFRESH_FAMILY_PASSES = 2;

/**
 * Revokes the grant: deletes the consent for (client, user, organization),
 * then that grant's refresh family — the client's refresh tokens for that
 * user that name no other organization, and the opaque access tokens
 * minted from them, as the provider's own `invalidateRefreshFamily` does for
 * a whole (client, user) pair. The consent goes first because it is what the
 * MCP door reads; a failure after it leaves the access token already refused,
 * and the client's retry finishes the rest (every step is idempotent).
 *
 * ⛔ A person can authorize the same client in two organizations: withdrawing
 * it in one must not sign the client out of the other, so a refresh row that
 * names another organization is kept. Every row this grant minted is deleted,
 * and so is every row with no reference ({@link isRefreshFamilyRow}).
 */
export async function revokeMcpGrant(store: OAuthGrantStore, grant: McpGrantKey): Promise<void> {
  for (const consent of await consentsOf(store, grant)) {
    await store.delete({ model: 'oauthConsent', where: [{ field: 'id', value: consent.id }] });
  }
  for (let pass = 0; pass < REFRESH_FAMILY_PASSES; pass += 1) {
    const refreshIds = (await grantRowsOf(store, 'oauthRefreshToken', grant, isRefreshFamilyRow))
      .map((row) => row.id)
      .filter((id) => id !== undefined && id !== null);
    if (!refreshIds.length) return;
    await store.deleteMany({
      model: 'oauthAccessToken',
      where: [{ field: 'refreshId', operator: 'in', value: refreshIds }],
    });
    await store.deleteMany({
      model: 'oauthRefreshToken',
      where: [{ field: 'id', operator: 'in', value: refreshIds }],
    });
  }
}

/**
 * The client the provider authenticated, read off the request in the
 * provider's own order (`extractClientCredentials`, 1.7.12): a JWT client
 * assertion names it in `sub` (else `iss`), else `Basic` credentials name it,
 * else the one form `client_id` does. `undefined` when the request is a shape
 * this function cannot read the way the provider did.
 */
export function authenticatedClientIdOf(request: Request, form: URLSearchParams): string | undefined {
  const single = (name: string): string | undefined => {
    const values = form.getAll(name).filter((value) => value.length > 0);
    return values.length === 1 ? values[0] : undefined;
  };
  const assertion = single('client_assertion');
  const assertionType = single('client_assertion_type');
  if (form.getAll('client_assertion').some(Boolean) || form.getAll('client_assertion_type').some(Boolean)) {
    if (!assertion || assertionType !== CLIENT_ASSERTION_TYPE) return undefined;
    try {
      const claims = decodeJwt(assertion);
      const id = claims.sub ?? claims.iss;
      return typeof id === 'string' && id ? id : undefined;
    } catch {
      return undefined;
    }
  }
  const authorization = request.headers.get('authorization');
  if (authorization) {
    if (!/^Basic +/i.test(authorization)) return undefined;
    try {
      return decodeBasicCredentials(authorization).clientId || undefined;
    } catch {
      return undefined;
    }
  }
  return single('client_id');
}

/** What the revoke wrap needs from the manager. */
export interface McpTokenRevocationDeps {
  /**
   * The verified grant of an MCP access token, WITHOUT the consent read
   * (`verifyMcpAccessTokenClaims`): a revoke must still find the grant of a
   * token whose consent is already gone. `null` when the token is not an MCP
   * access token of this deployment.
   */
  verifyClaims(token: string): Promise<McpGrantKey | null>;
  /** better-auth's storage adapter; `undefined` when the instance has none. */
  getStore(): Promise<OAuthGrantStore | undefined>;
}

/** The provider's own success answer: `200` and the JSON `null` (its endpoint returns `null`). */
function revoked(vendor: Response): Response {
  const headers = new Headers(vendor.headers);
  headers.delete('content-length');
  headers.set('content-type', 'application/json');
  return new Response('null', { status: 200, headers });
}

/** A JSON OAuth error answer, never cached. */
function oauthError(status: number, error: string, description: string): Response {
  return new Response(JSON.stringify({ error, error_description: description }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

/**
 * The `/oauth2/revoke` answer, given the request (unread) and the provider's
 * response to it. See the module header for each branch.
 */
export async function answerMcpTokenRevocation(
  deps: McpTokenRevocationDeps,
  request: Request,
  vendor: Response,
): Promise<Response> {
  if (vendor.status !== 400) return vendor;
  let refusal: { error?: unknown; error_description?: unknown } | null;
  try {
    refusal = (await vendor.clone().json()) as typeof refusal;
  } catch {
    return vendor;
  }
  const unknownToProvider =
    refusal?.error === 'invalid_request'
    && typeof refusal.error_description === 'string'
    && UNKNOWN_TOKEN_DESCRIPTIONS.has(refusal.error_description);
  if (!unknownToProvider && refusal?.error !== 'unsupported_token_type') return vendor;
  // What a token that is not an MCP access token of this deployment is
  // answered: unknown to the provider too → 200 (RFC 7009 §2.2); otherwise
  // the provider's own answer.
  const notMcpToken = unknownToProvider ? revoked(vendor) : vendor;

  if (!(request.headers.get('content-type') ?? '').toLowerCase().includes('application/x-www-form-urlencoded')) {
    return notMcpToken;
  }
  let form: URLSearchParams;
  try {
    form = new URLSearchParams(await request.text());
  } catch {
    return notMcpToken;
  }
  const raw = form.get('token');
  if (!raw) return notMcpToken;
  // RFC 7009 §2.1: a hint that did not locate the token does not end the
  // search, so an MCP access token is looked for whatever the hint said.
  const grant = await deps.verifyClaims(stripAccessTokenAuthorizationScheme(raw));
  if (!grant) return notMcpToken;
  // A verified token whose client this module cannot read off the request is
  // never answered 200: that would claim a revoke that did not happen.
  const clientId = authenticatedClientIdOf(request, form);
  if (!clientId) return vendor;
  // Another client's token: nothing of the owner's is touched (RFC 7009 §2.1).
  if (grant.clientId !== clientId) return revoked(vendor);

  try {
    const store = await deps.getStore();
    if (!store) throw new Error('better-auth exposes no storage adapter');
    if (await isSkipConsentClient(store, clientId)) {
      return unknownToProvider
        ? oauthError(400, 'unsupported_token_type', 'JWT access tokens are self-contained and cannot be revoked server-side')
        : vendor;
    }
    await revokeMcpGrant(store, grant);
  } catch {
    // Handed to the caller, never swallowed: RFC 7009 §2.2.1's 503 tells the
    // client the token still stands and to retry (every step above is
    // idempotent), and `handleRequest` logs it with its body as it logs every
    // 5xx.
    return oauthError(503, 'server_error', 'the grant could not be revoked; retry the request');
  }
  return revoked(vendor);
}
