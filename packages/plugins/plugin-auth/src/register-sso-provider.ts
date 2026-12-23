// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Shared `register-sso-provider` (form) handler.
 *
 * `@better-auth/sso`'s `POST /sso/register` expects the OIDC protocol fields
 * NESTED under `oidcConfig` ({ clientId, clientSecret, discoveryEndpoint,
 * scopes, mapping }). The `sys_sso_provider` `register_sso_provider` UI action
 * collects FLAT form fields (the action param schema has no nested-path
 * support), so posting them straight to `/sso/register` drops
 * clientId/clientSecret at the top level (Zod-stripped) and persists an
 * unusable `oidc_config = null` provider that can never complete a login
 * (ADR-0135 D6).
 *
 * This helper reshapes the flat form body into the nested shape and
 * RE-DISPATCHES it through the real `/sso/register` endpoint (via the
 * better-auth universal handler passed in) so the admin gate, the
 * public-routable `trustedOrigins` allowance, discovery hydration, and secret
 * handling all still run — no logic is duplicated. It is the single source of
 * truth for the two mount points that must stay in lockstep: the full
 * `AuthPlugin` (self-host / OSS host kernel) and the cloud `AuthProxyPlugin`
 * (per-environment runtime) — mirroring `runSetInitialPassword`.
 */

import { carryForwardedClientAddress } from './client-address-forwarding.js';
import { inProcessRedispatchUrl } from './in-process-redispatch.js';
import { readJsonRequestBody } from './request-json-body.js';
import { recoverInternalFieldsForSystemRead, type InternalFieldResolvingEngine } from './internal-field-readback.js';
import { SSO_GROUPS_USER_INFO_KEY } from './sso-group-projection.js';
import { standardErrorCodeForHttpStatus } from '@objectstack/spec/api';
import { repeatedQueryParamMessage, unknownQueryParamRefusalMessage } from '@objectstack/rest';
import type { IDataEngine } from '@objectstack/core';
import { NO_UNLINKED_SIGN_IN, type UnlinkedSignInWays } from './unlinked-sign-in.js';
import { readSsoProviderDeleteImpact, ssoProviderDeleteSummary, type SsoProviderDeleteImpact } from './sso-provider-lifecycle.js';
import { samlLogoutServiceOf } from './sso-sign-out-of-idp.js';
import { mappingWithAccountKeyAttribute } from './sso-saml-account-key.js';

export interface RegisterSsoFormResult {
  /** HTTP status to return to the caller. */
  status: number;
  /** JSON body; mirrors the `{ success, data?, error? }` envelope the client parses. */
  body: {
    success: boolean;
    data?: { providerId: string };
    error?: { code: string; message: string; field?: string; heldBy?: string };
  };
}

/** A better-auth universal handler: `(request) => Response`. */
export type AuthRequestHandler = (request: Request) => Promise<Response>;

/**
 * [#32085] The register bridges' failure answer. A register onto a domain
 * another provider already serves is refused by plugin-auth's before-hook
 * with a located `409 RESOURCE_CONFLICT` (`field: 'domain'`, and `heldBy`,
 * the provider that serves it); the bridge relays that refusal as it came,
 * so the form can mark the field. Every other refusal keeps the bridge's own
 * code and the vendor's message, as before.
 */
function registerRefusal(parsed: any, fallbackCode: string, fallbackMessage: string): NonNullable<RegisterSsoFormResult['body']['error']> {
  const message = typeof parsed?.message === 'string' && parsed.message ? parsed.message : fallbackMessage;
  if (parsed?.code === 'RESOURCE_CONFLICT' && parsed?.field === 'domain') {
    return { code: 'RESOURCE_CONFLICT', message, field: 'domain', ...(typeof parsed.heldBy === 'string' ? { heldBy: parsed.heldBy } : {}) };
  }
  return { code: fallbackCode, message };
}

/**
 * [#24032] The four bridges' body read. A declared-JSON body that does not
 * parse is answered `400 INVALID_REQUEST` before the vendor is called; it was
 * read as `{}`, which answered "Missing required field(s)" for a form that
 * carried every field (see request-json-body.ts).
 */
async function readFormBody(request: Request): Promise<{ ok: true; body: any } | { ok: false; refusal: RegisterSsoFormResult }> {
  const reading = await readJsonRequestBody(request);
  if (reading.ok) return { ok: true, body: reading.body };
  return {
    ok: false,
    refusal: { status: 400, body: { success: false, error: { code: 'INVALID_REQUEST', message: reading.message } } },
  };
}

/**
 * Resolve the caller's active organization id by re-dispatching a
 * `/get-session` through the same better-auth handler. Returns `undefined` on
 * any failure / when no active org is set — callers fall back to an org-less
 * (registrar-only) provider, so this is strictly best-effort. `registerUrl` is
 * the resolved `…/sso/register` URL; we swap the trailing path for
 * `…/get-session` on the same origin/basePath.
 */
async function resolveActiveOrganizationId(
  handle: AuthRequestHandler,
  registerUrl: string,
  headers: Headers,
): Promise<string | undefined> {
  try {
    const sessionUrl = registerUrl.replace(/\/sso\/register$/, '/get-session');
    if (sessionUrl === registerUrl) return undefined;
    const h = new Headers({ accept: 'application/json' });
    const cookie = headers.get('cookie');
    if (cookie) h.set('cookie', cookie);
    const authz = headers.get('authorization');
    if (authz) h.set('authorization', authz);
    carryForwardedClientAddress(headers, h);
    // [#22398] A cookie request reads without renewal: this response's cookie
    // is never sent (`in-process-redispatch.ts`).
    const resp = await handle(new Request(inProcessRedispatchUrl(sessionUrl, h), { method: 'GET', headers: h }));
    if (!resp.ok) return undefined;
    const data: any = await resp.json().catch(() => null);
    const org = data?.session?.activeOrganizationId ?? data?.activeOrganizationId;
    return typeof org === 'string' && org.length > 0 ? org : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The `oidcConfig` endpoint members `/sso/register` takes, which the bridge
 * takes as flat fields of the same names: every member the untrusted-endpoint
 * refusal can name (`sso-discovery-companion-origins.ts`).
 */
const OIDC_NAMED_ENDPOINTS = ['discoveryEndpoint', 'authorizationEndpoint', 'tokenEndpoint', 'jwksEndpoint', 'userInfoEndpoint'] as const;

/**
 * Reshape a flat SSO-provider registration form body and register it.
 *
 * @param handle  the better-auth universal handler (`AuthManager.handleRequest`
 *                on the host kernel, or the resolved per-env handler in the
 *                cloud proxy). Used to re-dispatch the nested body to the real
 *                `/sso/register` route so all of its gates run.
 * @param request the raw Web `Request` — its headers carry the caller's session
 *                cookie / bearer + Origin; its body carries the flat form
 *                fields ({ providerId, issuer, domain, clientId, clientSecret,
 *                discoveryEndpoint?, authorizationEndpoint?, tokenEndpoint?,
 *                jwksEndpoint?, userInfoEndpoint?, scopes?, mapEmail?,
 *                mapName?, mapGroups?, skipUserInfo? }).
 *                `mapId` is NOT among them any more: #8222 removed it from the
 *                `register_sso_provider` action, so the admin form no longer
 *                offers a user-ID claim mapping. The guard below is kept as
 *                belt-and-braces for the callers the form does not cover — a
 *                direct API client, a script, a stale cached console bundle —
 *                which can still put `mapId` on the wire. It is accepted only as
 *                the (empty or `sub`) no-op it now is; see the mapping block.
 */
export async function runRegisterSsoProviderFromForm(
  handle: AuthRequestHandler,
  request: Request,
): Promise<RegisterSsoFormResult> {
  const read = await readFormBody(request);
  if (!read.ok) return read.refusal;
  const body = read.body;
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const providerId = str(body?.providerId);
  const issuer = str(body?.issuer);
  const domain = str(body?.domain);
  const clientId = str(body?.clientId);
  const clientSecret = str(body?.clientSecret);
  const scopesRaw = str(body?.scopes);

  const missing = (
    [
      ['providerId', providerId],
      ['issuer', issuer],
      ['domain', domain],
      ['clientId', clientId],
      ['clientSecret', clientSecret],
    ] as const
  )
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) {
    return {
      status: 400,
      body: { success: false, error: { code: 'INVALID_REQUEST', message: `Missing required field(s): ${missing.join(', ')}` } },
    };
  }

  const oidcConfig: Record<string, unknown> = { clientId, clientSecret };
  // The endpoints a registration can name, each sent under the same member
  // name in `oidcConfig`. `/sso/register` keeps a named endpoint over the one
  // the discovery document names, and trusts its origin for this registration
  // (`AuthManager.ssoDiscoveryTrustedOrigins`): the remedy the refusal of an
  // untrusted discovery endpoint names (`sso-discovery-companion-origins.ts`).
  // An identity provider whose token, key or userinfo endpoint sits on another
  // host than its issuer (Google: `oauth2.googleapis.com`,
  // `www.googleapis.com`, `openidconnect.googleapis.com`) registers only when
  // each of them is named. The vendor's schema judges each value (a URL).
  for (const member of OIDC_NAMED_ENDPOINTS) {
    const value = str(body?.[member]);
    if (value) oidcConfig[member] = value;
  }
  oidcConfig.scopes = scopesRaw ? scopesRaw.split(/[\s,]+/).filter(Boolean) : ['openid', 'email', 'profile'];

  // `oidcConfig.mapping` is a `z.strictObject`. Measured 2026-08-20 against the
  // installed `@better-auth/sso@1.7.1` (`dist/index.mjs:1852`,
  // `oidcMappingSchema`): members { email, emailVerified?, name, image?,
  // extraFields? }, with `email` and `name` REQUIRED and NO `id`
  // member. Emitting `id` is therefore a hard 400 on EVERY registration:
  //   [body.oidcConfig.mapping] Unrecognized key: "id"
  //
  // `id` is not a key that moved — it was RETIRED upstream, so there is nowhere
  // to re-home it. 1.6.20 declared the mapping as a plain (non-strict)
  // `z.object` that DID carry `id`, and honoured it at login
  // (`id: rawUserInfo[mapping.id || "sub"]`). 1.7.0-rc.2 deletes the member and
  // hard-wires the federated subject to the OIDC `sub` claim
  // (`id: readStringClaim(rawUserInfo, "sub")` / `id: idToken.sub`), then
  // cross-checks it (`id_token_subject_missing`,
  // `id_token_userinfo_subject_mismatch`). `extraFields` is NOT a substitute:
  // it parses, but it is spread BEFORE `id` in the profile literal, so an
  // `extraFields.id` is silently overwritten by `sub` — a no-op that reads as
  // configured. The subject claim is simply not configurable any more, so a
  // caller that asks for a different one is told so instead of being ignored.
  //
  // The two sentences above name rc.2 because that is WHEN the member was
  // retired; the state they describe is still the installed one. Re-measured
  // 2026-08-20 against `@better-auth/sso@1.7.1`, `dist/index.mjs`: the
  // `extraFields` spread at `:3921` precedes `id: readStringClaim(rawUserInfo,
  // "sub")` at `:3922` (and `:3932` precedes `id: idToken.sub` at `:3933`),
  // with the cross-checks at `:3907` (`id_token_subject_missing`) and `:3918`
  // (`id_token_userinfo_subject_mismatch`).
  const mapId = str(body?.mapId);
  if (mapId && mapId !== 'sub') {
    return {
      status: 400,
      body: {
        success: false,
        error: {
          code: 'INVALID_REQUEST',
          message:
            'The user ID claim is not configurable: the federated subject is always read from the OIDC "sub" claim. Leave the user-ID claim mapping empty (or set it to "sub").',
        },
      },
    };
  }
  // The groups claim lands where `/sso/register` keeps every other claim of the
  // provider, `mapping.extraFields.groups`, the member the sign-in grant reads
  // (`sso-group-projection.ts`). Blank leaves it out: the provider maps no groups.
  oidcConfig.mapping = mappingWithGroupsClaim(
    { email: str(body?.mapEmail) || 'email', name: str(body?.mapName) || 'name' },
    str(body?.mapGroups),
  );

  // The OIDC userinfo opt-out (`sso-sign-in-options.ts`): a provider additional
  // field, sent at the top level of the register body where the vendor reads
  // it. Claims then come from the verified ID token only.
  const skipUserInfo = body?.skipUserInfo === true || body?.skipUserInfo === 'true';

  // Re-dispatch to the real /sso/register (same origin, sibling path) so the
  // admin gate + public-IdP trustedOrigins allowance + discovery hydration run.
  let innerUrl: string;
  let origin: string;
  try {
    const url = new URL(request.url);
    origin = url.origin;
    innerUrl = `${origin}${url.pathname.replace(/\/admin\/sso\/register$/, '/sso/register')}`;
  } catch {
    return { status: 400, body: { success: false, error: { code: 'INVALID_REQUEST', message: 'Bad request URL' } } };
  }
  const headers = forwardAuthHeaders(request, origin);

  // Org-scope the provider to the caller's active organization (best-effort).
  // `@better-auth/sso`'s management endpoints (delete / update / domain
  // verification) gate org-scoped providers on `isOrgAdmin` but gate ORG-LESS
  // ones on `provider.userId === caller` — i.e. only the original registrar can
  // manage them. Scoping to the org means ANY org owner/admin can manage the
  // env's IdPs (the env is single-org in V1). Resolved by re-dispatching a
  // `/get-session` through the same handler; falls back to org-less (no
  // regression) when no active org is set.
  const organizationId = await resolveActiveOrganizationId(handle, innerUrl, headers);

  // [#22398] `/sso/register` reads the session too (the ADR-0135 D6 before-hook
  // and `sessionMiddleware`), and only status and body come back from here.
  const innerReq = new Request(inProcessRedispatchUrl(innerUrl, headers), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      providerId,
      issuer,
      domain,
      oidcConfig,
      ...(skipUserInfo ? { skipUserInfo: true } : {}),
      ...(organizationId ? { organizationId } : {}),
    }),
  });

  const resp = await handle(innerReq);
  let parsed: any = {};
  try {
    const t = await resp.text();
    parsed = t ? JSON.parse(t) : {};
  } catch {
    parsed = {};
  }
  if (!resp.ok) {
    return {
      status: resp.status,
      body: { success: false, error: registerRefusal(parsed, 'SSO_REGISTER_FAILED', 'SSO provider registration failed') },
    };
  }
  return { status: 200, body: { success: true, data: { providerId: parsed?.providerId ?? providerId } } };
}


/**
 * ADR-0069 P3 — SAML 2.0 sibling of {@link runRegisterSsoProviderFromForm}.
 *
 * `@better-auth/sso` (samlify-backed) registers a SAML IdP via the SAME
 * `/sso/register` endpoint, with the protocol fields nested under `samlConfig`
 * ({ entryPoint, cert, callbackUrl, idpMetadata: { entityID }, spMetadata,
 * identifierFormat? }) instead of `oidcConfig`.
 * The UI action collects FLAT fields; this helper reshapes them, derives the
 * per-provider ACS callback URL (`/sso/saml2/sp/acs/<providerId>`), and
 * re-dispatches through `/sso/register` so the admin gate + provisioning run.
 * Returns the SP ACS + metadata URLs the admin must configure on the IdP.
 */
export async function runRegisterSamlProviderFromForm(
  handle: AuthRequestHandler,
  request: Request,
): Promise<RegisterSsoFormResult & { body: RegisterSsoFormResult['body'] & { acsUrl?: string; spMetadataUrl?: string } }> {
  const read = await readFormBody(request);
  if (!read.ok) return read.refusal;
  const body = read.body;
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const providerId = str(body?.providerId);
  const issuer = str(body?.issuer);
  const domain = str(body?.domain);
  const entryPoint = str(body?.entryPoint);
  const cert = str(body?.cert);
  const identifierFormat = str(body?.identifierFormat);
  const logoutUrl = str(body?.logoutUrl);

  const missing = (
    [
      ['providerId', providerId],
      ['issuer', issuer],
      ['domain', domain],
      ['entryPoint', entryPoint],
      ['cert', cert],
    ] as const
  ).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    return { status: 400, body: { success: false, error: { code: 'INVALID_REQUEST', message: `Missing required field(s): ${missing.join(', ')}` } } };
  }
  // The IdP's single logout address (ruling record 6866334319), stored where
  // the vendor's own single logout reads it: `idpMetadata.singleLogoutService`.
  let singleLogoutService: Array<{ Binding: string; Location: string }> | undefined;
  if (logoutUrl) {
    const read = samlLogoutServiceOf(logoutUrl);
    if ('refusal' in read) return { status: 400, body: { success: false, error: { code: 'INVALID_REQUEST', message: read.refusal } } };
    singleLogoutService = read.service;
  }

  let origin: string;
  let prefix: string;
  let innerUrl: string;
  try {
    const url = new URL(request.url);
    origin = url.origin;
    prefix = url.pathname.replace(/\/admin\/sso\/register-saml$/, '');
    innerUrl = `${origin}${prefix}/sso/register`;
  } catch {
    return { status: 400, body: { success: false, error: { code: 'INVALID_REQUEST', message: 'Bad request URL' } } };
  }
  const acsUrl = `${origin}${prefix}/sso/saml2/sp/acs/${encodeURIComponent(providerId)}`;
  const spMetadataUrl = `${origin}${prefix}/sso/saml2/sp/metadata?providerId=${encodeURIComponent(providerId)}`;

  const samlConfig: Record<string, unknown> = {
    entryPoint,
    cert,
    callbackUrl: acsUrl,
    // The IdP descriptor. The form carries no metadata XML, so this is the
    // vendor's manual-configuration arm, which requires the IdP's own EntityID
    // (`idpMetadata.entityID`) — the form's `issuer` field ("IdP Entity ID").
    // Without it `/sso/register` refuses every form with 400. The IdP SSO URL
    // and signing cert stay top-level (`entryPoint`, `cert`), which the vendor
    // reads when `idpMetadata` names no `singleSignOnService` / `cert`.
    idpMetadata: { entityID: issuer, ...(singleLogoutService ? { singleLogoutService } : {}) },
    // better-auth requires an SP descriptor (its inner fields are optional). Use
    // the SP metadata URL as our EntityID — the value the IdP keys this SP on.
    spMetadata: { entityID: spMetadataUrl },
  };
  if (identifierFormat) samlConfig.identifierFormat = identifierFormat;
  // Who a sign-in resolves to: the assertion attributes the vendor reads the
  // user's email and name from (`mapping.email` / `firstName` / `lastName` /
  // `name`, see "The attribute mapping" below), and, as on the OIDC form, the
  // groups attribute under `mapping.extraFields.groups`. A blank field sends no
  // member, so the vendor's default applies to it; a form with none of them
  // sends no mapping, as before.
  const attributes = mappingWithAttributes(undefined, {
    email: str(body?.mapEmail),
    firstName: str(body?.mapFirstName),
    lastName: str(body?.mapLastName),
    name: str(body?.mapName),
  });
  // The attribute the provider keys its accounts on instead of the NameID,
  // under `mapping.extraFields.accountKey` (`sso-saml-account-key.ts`);
  // blank keeps the default (Entra's object id for an Entra issuer, else the
  // NameID).
  const mapping = mappingWithAccountKeyAttribute(
    mappingWithGroupsClaim(attributes, str(body?.mapGroups)),
    str(body?.mapAccountKey),
  );
  if (Object.keys(mapping).length > 0) samlConfig.mapping = mapping;

  const headers = forwardAuthHeaders(request, origin);

  // Org-scope to the caller's active org (best-effort) so any org owner/admin
  // can manage the provider — see the OIDC helper above.
  const organizationId = await resolveActiveOrganizationId(handle, innerUrl, headers);

  // [#22398] Same rule as the OIDC bridge's inner `/sso/register`.
  const innerReq = new Request(inProcessRedispatchUrl(innerUrl, headers), {
    method: 'POST',
    headers,
    body: JSON.stringify({ providerId, issuer, domain, samlConfig, ...(organizationId ? { organizationId } : {}) }),
  });
  const resp = await handle(innerReq);
  let parsed: any = {};
  try { const t = await resp.text(); parsed = t ? JSON.parse(t) : {}; } catch { parsed = {}; }
  if (!resp.ok) {
    return { status: resp.status, body: { success: false, error: registerRefusal(parsed, 'SAML_REGISTER_FAILED', 'SAML provider registration failed') } };
  }
  return { status: 200, body: { success: true, data: { providerId: parsed?.providerId ?? providerId }, acsUrl, spMetadataUrl } };
}


// ── Domain verification (ADR-0135 D6, opt-in OS_SSO_DOMAIN_VERIFICATION) ──────
//
// `@better-auth/sso` proves an external IdP's email DOMAIN is controlled by the
// registrant via a DNS-TXT challenge, mounted ONLY when `domainVerification` is
// enabled on `sso()`. The two endpoints are:
//   • POST /sso/request-domain-verification {providerId} → 201 {domainVerificationToken}
//   • POST /sso/verify-domain {providerId}               → 204 (or 502 if the TXT
//     record is absent / not yet propagated)
// The token alone is not actionable — the admin needs the full DNS record
// (name `_better-auth-token-<providerId>.<domain>`, value
// `_better-auth-token-<providerId>=<token>`; the prefix is @better-auth/sso's
// default `tokenPrefix`, which we do not override). `<domain>` is the
// provider's REGISTERED domain, read back from the vendor: verify-domain looks
// for the record under each domain the provider lists, and nowhere else. These bridges re-dispatch
// through the real endpoints (so the per-provider admin gate runs) and reshape
// the response into the `{ success, data }` envelope the action `resultDialog`
// reads — request returns the ready-to-paste DNS record; verify returns a
// friendly success/error message.
//
// [#22463] The vendor answers two different `404`s, neither with a `code`: the
// feature OFF (the inner route is not mounted, empty body) and, with it ON, an
// unknown `providerId` (`checkProviderAccess`). The bridge does not tell them
// apart by the body — its wording is the vendor's, not a contract — but by the
// environment's own setting, which the caller hands in
// (`AuthManager.isSsoDomainVerificationEnabled()`, the decision
// `buildPluginList` makes for `sso({ domainVerification })`):
//   • `false` → `400 DOMAIN_VERIFICATION_DISABLED`, without calling the vendor;
//   • `true`  → the inner route exists, so a code-less `404` is the provider
//               lookup missing → `404 RESOURCE_NOT_FOUND`;
//   • omitted → the two cannot be told apart, and both keep the earlier answer,
//               `400 DOMAIN_VERIFICATION_DISABLED` (a caller that hands no flag,
//               such as the cloud auth proxy, sees no change).

/** @better-auth/sso default verification token prefix (we don't override `tokenPrefix`). */
const SSO_DOMAIN_TOKEN_PREFIX = 'better-auth-token';

/** What the caller knows about this environment's domain-verification setting. */
interface SsoDomainVerificationBridgeOptions {
  /**
   * Whether `@better-auth/sso` mounted the inner domain-verification routes on
   * this environment. Omitted: the bridge cannot tell a feature-off `404` from
   * an unknown provider's, and answers both as `DOMAIN_VERIFICATION_DISABLED`.
   */
  domainVerificationEnabled?: boolean;
}

type DomainVerificationBridgeResult = RegisterSsoFormResult & { body: RegisterSsoFormResult['body'] & { data?: any } };

/** The feature is off on this environment — one answer for both routes (#10859). */
function domainVerificationDisabled(): DomainVerificationBridgeResult {
  return { status: 400, body: { success: false, error: { code: 'DOMAIN_VERIFICATION_DISABLED', message: 'Domain verification is not enabled (set OS_SSO_DOMAIN_VERIFICATION).' } } };
}

/**
 * The answer to a vendor `404` that carries no `code` (see the block above).
 * Only a caller that says the feature is on gets the not-found answer; with no
 * flag the earlier mapping stands.
 */
function codelessVendorNotFound(providerId: string, options: SsoDomainVerificationBridgeOptions): DomainVerificationBridgeResult {
  if (options.domainVerificationEnabled === true) {
    return { status: 404, body: { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: `SSO provider "${providerId}" was not found.` } } };
  }
  return domainVerificationDisabled();
}

/**
 * Strip protocol / path / port so `https://acme.com/` → `acme.com` for the DNS
 * record. Regex-free on purpose — `domain` is request-controlled input, so a
 * backtracking pattern here would be a ReDoS vector (CodeQL js/polynomial-redos).
 */
function bareHostname(domain: string): string {
  let d = domain.trim();
  if (!d) return d;
  const schemeIdx = d.indexOf('://');
  if (schemeIdx !== -1) {
    try {
      return new URL(d).hostname;
    } catch {
      d = d.slice(schemeIdx + 3); // malformed URL — drop the scheme and strip manually
    }
  }
  // Truncate at the first path / port / query / fragment separator.
  for (const sep of ['/', ':', '?', '#']) {
    const i = d.indexOf(sep);
    if (i !== -1) d = d.slice(0, i);
  }
  return d;
}

function rewriteSsoAdminUrl(request: Request, fromSuffix: RegExp, toPath: string): { innerUrl: string; origin: string } | null {
  try {
    const url = new URL(request.url);
    return { origin: url.origin, innerUrl: `${url.origin}${url.pathname.replace(fromSuffix, toPath)}` };
  } catch {
    return null;
  }
}

/**
 * The headers every re-dispatch below carries: the caller's credential
 * (cookie / bearer), its `Origin` (or the request's own), and its forwarding
 * facts.
 */
function forwardAuthHeaders(request: Request, origin: string): Headers {
  const headers = new Headers({ 'content-type': 'application/json' });
  const cookie = request.headers.get('cookie');
  if (cookie) headers.set('cookie', cookie);
  const authz = request.headers.get('authorization');
  if (authz) headers.set('authorization', authz);
  headers.set('origin', request.headers.get('origin') || origin);
  carryForwardedClientAddress(request.headers, headers);
  return headers;
}

/**
 * The host names the vendor's verify-domain checks for a provider's stored
 * `domain`, in its order: the comma-separated entries, trimmed, each reduced to
 * its host name and lower-cased, duplicates dropped (`parseProviderDomains` in
 * `@better-auth/sso`, which reads each entry with `tldts`; {@link bareHostname}
 * reads the bare host and the URL forms the same way).
 *
 * `null` when the list names no host, or when ANY non-empty entry yields no
 * host: the vendor's parse answers `null` for such a list and verify-domain
 * then refuses the whole provider (`INVALID_DOMAIN`), so no record shown for
 * the other entries could ever verify it.
 */
function providerDomainHosts(domain: string): string[] | null {
  const hosts: string[] = [];
  for (const entry of domain.split(',')) {
    if (!entry.trim()) continue;
    const host = bareHostname(entry).toLowerCase();
    if (!host) return null;
    if (!hosts.includes(host)) hosts.push(host);
  }
  return hosts.length > 0 ? hosts : null;
}

/**
 * The provider's registered `domain`, as `/sso/get-provider` answers it, read
 * through the same handler and with the same credential as the challenge (the
 * vendor's `checkProviderAccess` gates both alike).
 */
async function readRegisteredDomain(
  handle: AuthRequestHandler,
  challengeUrl: string,
  headers: Headers,
  providerId: string,
): Promise<{ ok: true; domain: string } | { ok: false; status: number }> {
  const url = new URL(challengeUrl.replace(/\/sso\/request-domain-verification$/, '/sso/get-provider'));
  url.searchParams.set('providerId', providerId);
  const h = new Headers(headers);
  h.delete('content-type');
  const resp = await handle(new Request(inProcessRedispatchUrl(url.href, h), { method: 'GET', headers: h }));
  const parsed: any = await resp.json().catch(() => null);
  if (!resp.ok) return { ok: false, status: resp.status };
  return { ok: true, domain: typeof parsed?.domain === 'string' ? parsed.domain.trim() : '' };
}

/**
 * Request a DNS-TXT domain-verification challenge for a registered provider and
 * return the ready-to-paste DNS record (for a one-shot `resultDialog`).
 *
 * Body: `{ providerId }`. A `domain` in the body is not read: the record goes
 * under the provider's registered domain, the one verify-domain checks, and the
 * answer's `domain` is that registered domain.
 *
 * A provider that lists several domains (`a.example,b.example`) is verified
 * only when the record is published under EACH of them (verify-domain checks
 * every listed domain and refuses at the first without it), with the same
 * value. So `dnsRecords` carries one record per listed domain, and
 * `dnsRecordName` names every one of them, comma-separated, the one field the
 * Setup dialog shows; for one domain it is that one record's name.
 *
 * @param options `domainVerificationEnabled` — the environment's own setting
 *                (see the block above); omitted keeps the earlier mapping.
 */
export async function runRequestDomainVerification(
  handle: AuthRequestHandler,
  request: Request,
  options: SsoDomainVerificationBridgeOptions = {},
): Promise<DomainVerificationBridgeResult> {
  const read = await readFormBody(request);
  if (!read.ok) return read.refusal;
  const body = read.body;
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const providerId = str(body?.providerId);
  if (!providerId) {
    return { status: 400, body: { success: false, error: { code: 'INVALID_REQUEST', message: 'Missing required field: providerId' } } };
  }

  const rw = rewriteSsoAdminUrl(request, /\/admin\/sso\/request-domain-verification$/, '/sso/request-domain-verification');
  if (!rw) return { status: 400, body: { success: false, error: { code: 'INVALID_REQUEST', message: 'Bad request URL' } } };
  // [#22463] Off: the inner route is not mounted, so there is nothing to ask.
  if (options.domainVerificationEnabled === false) return domainVerificationDisabled();
  const headers = forwardAuthHeaders(request, rw.origin);

  // [#22398] The inner route reads the session (`sessionMiddleware`); only its
  // status and body come back from here.
  const resp = await handle(new Request(inProcessRedispatchUrl(rw.innerUrl, headers), { method: 'POST', headers, body: JSON.stringify({ providerId }) }));
  let parsed: any = {};
  try { const t = await resp.text(); parsed = t ? JSON.parse(t) : {}; } catch { parsed = {}; }
  if (!resp.ok) {
    if (resp.status === 404 && !parsed?.code) return codelessVendorNotFound(providerId, options);
    // ADR-0112: `parsed?.code` is better-auth's own code passing through — never
    // overwritten. The DEFAULT is ours, so it is the registered SCREAMING ledger
    // entry for this feature (`DOMAIN_VERIFICATION_FAILED`, @objectstack/plugin-auth)
    // rather than a bespoke lowercase spelling (#10716).
    return { status: resp.status, body: { success: false, error: { code: parsed?.code || 'DOMAIN_VERIFICATION_FAILED', message: parsed?.message || 'Failed to request domain verification' } } };
  }

  const token = str(parsed?.domainVerificationToken);
  const label = `_${SSO_DOMAIN_TOKEN_PREFIX}-${providerId}`;
  const dnsRecordValue = `${label}=${token}`;

  // Where the record goes: under the provider's registered domain. A challenge
  // already issued is answered again on the next request (the vendor keeps it
  // a week), so a failed read here loses nothing a retry does not recover.
  const registered = await readRegisteredDomain(handle, rw.innerUrl, headers, providerId);
  if (!registered.ok) {
    return {
      status: registered.status,
      body: {
        success: false,
        error: {
          code: 'DOMAIN_VERIFICATION_FAILED',
          message: `The DNS record for SSO provider "${providerId}" could not be shown: its registered domain could not be read (HTTP ${registered.status}). Try again.`,
        },
      },
    };
  }
  const hosts = providerDomainHosts(registered.domain);
  if (hosts === null) {
    // The vendor's verify-domain refuses such a provider too (`INVALID_DOMAIN`).
    return {
      status: 400,
      body: {
        success: false,
        error: {
          code: 'DOMAIN_VERIFICATION_FAILED',
          message: `SSO provider "${providerId}" has no domain to verify: its registered domain, or an entry of it, names no host name. Set the provider's domain to bare host names, such as acme.com.`,
        },
      },
    };
  }
  const dnsRecords = hosts.map((host) => ({ domain: host, type: 'TXT' as const, name: `${label}.${host}`, value: dnsRecordValue }));
  return {
    status: 200,
    body: {
      success: true,
      data: {
        providerId,
        domain: registered.domain,
        token,
        dnsRecordType: 'TXT',
        dnsRecordName: dnsRecords.map((r) => r.name).join(', '),
        dnsRecordValue,
        dnsRecords,
      },
    },
  };
}

/**
 * Verify a provider's domain ownership (re-checks the DNS-TXT record). Reshapes
 * @better-auth/sso's empty `204` / `502` into a `{ success, data:{ message } }`
 * envelope so the action surfaces a clear toast.
 *
 * Body: `{ providerId }`.
 *
 * @param options `domainVerificationEnabled` — the environment's own setting
 *                (see the block above); omitted keeps the earlier mapping.
 */
export async function runVerifyDomain(
  handle: AuthRequestHandler,
  request: Request,
  options: SsoDomainVerificationBridgeOptions = {},
): Promise<DomainVerificationBridgeResult> {
  const read = await readFormBody(request);
  if (!read.ok) return read.refusal;
  const body = read.body;
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const providerId = str(body?.providerId);
  if (!providerId) {
    return { status: 400, body: { success: false, error: { code: 'INVALID_REQUEST', message: 'Missing required field: providerId' } } };
  }

  const rw = rewriteSsoAdminUrl(request, /\/admin\/sso\/verify-domain$/, '/sso/verify-domain');
  if (!rw) return { status: 400, body: { success: false, error: { code: 'INVALID_REQUEST', message: 'Bad request URL' } } };
  // [#22463] Off: the inner route is not mounted, so there is nothing to ask.
  if (options.domainVerificationEnabled === false) return domainVerificationDisabled();
  const headers = forwardAuthHeaders(request, rw.origin);

  // [#22398] The inner route reads the session (`sessionMiddleware`); only its
  // status and body come back from here.
  const resp = await handle(new Request(inProcessRedispatchUrl(rw.innerUrl, headers), { method: 'POST', headers, body: JSON.stringify({ providerId }) }));
  let parsed: any = {};
  try { const t = await resp.text(); parsed = t ? JSON.parse(t) : {}; } catch { parsed = {}; }
  if (resp.ok) {
    return { status: 200, body: { success: true, data: { providerId, verified: true, message: 'Domain ownership verified — this provider can now sign users in.' } } };
  }
  // A code-less `404`: with the feature on, the provider lookup missed; with no
  // flag, the earlier answer (see the block above). When the feature is OFF,
  // `@better-auth/sso` never mounted the inner endpoint, so its `404` describes
  // the INNER route, while THIS route is mounted unconditionally: passing that
  // status through would say "no such endpoint" about a resource that exists,
  // so the off case answers the sibling's answer — same condition, same code,
  // same status (#10859). A `404` that carries a code (`NO_PENDING_VERIFICATION`)
  // is the vendor's own diagnosis and passes through below.
  if (resp.status === 404 && !parsed?.code) return codelessVendorNotFound(providerId, options);
  // Friendlier copy for the expected failure modes.
  let message = parsed?.message || 'Domain verification failed';
  if (parsed?.code === 'NO_PENDING_VERIFICATION') {
    message = 'No pending verification — click “Request Domain Verification” first to get the DNS record.';
  } else if (parsed?.code === 'DOMAIN_VERIFICATION_FAILED') {
    message = 'DNS TXT record not found yet. Add the record shown when you requested verification, allow time for DNS to propagate, then retry.';
  }
  // ADR-0112, as above: the vendor's code passes through untouched; our default
  // is the registered ledger entry (#10716). The `message` above still carries
  // the specific diagnosis for each expected failure mode.
  return { status: resp.status, body: { success: false, error: { code: parsed?.code || 'DOMAIN_VERIFICATION_FAILED', message } } };
}


// ── The groups claim (IdP group → permission set) ───────────────────────────
//
// An SSO sign-in grants the permission sets its IdP groups are mapped to
// (`sso-group-projection.ts`), reading the groups from `userInfo.groups`, which
// `@better-auth/sso` fills from the provider's own `mapping.extraFields.groups`:
// the OIDC claim or SAML attribute name. That member is the ONE place the claim
// is stored — the register door writes it there, and so do the forms: the two
// register bridges above take it as `mapGroups`, and the bridges below show and
// change it on a provider that already exists.
//
// Neither the record nor the vendor carries it back out: `oidc_config` /
// `saml_config` are `internal` (stripped from every generic read), and
// `/sso/get-provider` answers no mapping. So these bridges read the stored blob
// themselves, through the system read seam, and answer ONLY the claim name —
// never another member of the blob (client secret, certificates, endpoints).
//
// The vendor's `/sso/update-provider` REPLACES the whole mapping it is handed
// (`mergeOIDCConfig` / `mergeSAMLConfig`: `mapping: updates.mapping ??
// current.mapping`), so the set bridge sends the stored mapping back with only
// `extraFields.groups` changed; every other member is kept as stored.

/** The `extraFields` member the sign-in grant reads (`userInfo.groups`). */
const GROUPS_EXTRA_FIELD = SSO_GROUPS_USER_INFO_KEY;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * `mapping` with its groups claim set to `claim`, or removed when `claim` is
 * blank. A copy: every other member, and every other `extraFields` member, is
 * kept as it was. An `extraFields` left empty is dropped, so a cleared mapping
 * is the mapping a provider saved without the claim has.
 */
export function mappingWithGroupsClaim(mapping: unknown, claim: string): Record<string, unknown> {
  const next: Record<string, unknown> = isPlainObject(mapping) ? { ...mapping } : {};
  const extra: Record<string, unknown> = isPlainObject(next.extraFields) ? { ...next.extraFields } : {};
  if (claim) extra[GROUPS_EXTRA_FIELD] = claim;
  else delete extra[GROUPS_EXTRA_FIELD];
  if (Object.keys(extra).length > 0) next.extraFields = extra;
  else delete next.extraFields;
  return next;
}

/** The groups claim a stored mapping names, or `null` when it names none. */
export function groupsClaimOfMapping(mapping: unknown): string | null {
  const extra = isPlainObject(mapping) ? mapping.extraFields : undefined;
  const claim = isPlainObject(extra) ? extra[GROUPS_EXTRA_FIELD] : undefined;
  return typeof claim === 'string' && claim.trim() !== '' ? claim : null;
}

/**
 * The claim a stored OIDC config's mapping reads the email address from
 * (`mapping.email`), or the vendor's default `email` when it names none.
 */
export function emailClaimOfStoredOidcConfig(config: unknown): string {
  const parsed = parseStoredConfig(config);
  const claim = isPlainObject(parsed?.mapping) ? parsed!.mapping.email : undefined;
  return typeof claim === 'string' && claim.trim() !== '' ? claim : 'email';
}

/** A stored protocol blob (JSON text, or an object on a driver that hands one back); `null` when unusable. */
function parseStoredConfig(value: unknown): Record<string, unknown> | null {
  if (isPlainObject(value)) return value;
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** One provider's two stored protocol blobs, as the store holds them, and its stored issuer. */
export interface StoredSsoProviderConfigs {
  oidcConfig: unknown;
  samlConfig: unknown;
  /** The row's `issuer` (for SAML, the IdP entity ID the register form stored). Read by the edit bridge only. */
  issuer?: unknown;
}

/** Reads a provider's stored blobs by its `providerId`; `null` when no provider has that id. */
export type SsoProviderConfigReader = (providerId: string) => Promise<StoredSsoProviderConfigs | null>;

/** The engine surface {@link createEngineSsoProviderConfigReader} needs. */
export interface SsoProviderConfigEngine extends InternalFieldResolvingEngine {
  findOne(object: string, query: Record<string, unknown>, options?: unknown): Promise<unknown>;
}

/**
 * The reader over the data engine: a system read of the `sys_sso_provider` row,
 * with the two `internal` blobs recovered through the system read seam
 * (`internal-field-readback.ts`). Nothing it reads leaves this module except
 * the claim name and, from the edit bridge, the names of the fields it changed.
 */
export function createEngineSsoProviderConfigReader(getEngine: () => SsoProviderConfigEngine | null | undefined): SsoProviderConfigReader {
  return async (providerId) => {
    const engine = getEngine();
    if (!engine) throw new Error('no data engine to read the SSO provider through');
    const row = (await engine.findOne(
      'sys_sso_provider',
      { where: { provider_id: providerId } },
      { context: { isSystem: true } },
    )) as Record<string, unknown> | null;
    if (!row || row.provider_id !== providerId) return null;
    await recoverInternalFieldsForSystemRead(engine, 'sys_sso_provider', row, ['oidc_config', 'saml_config']);
    return { oidcConfig: row.oidc_config, samlConfig: row.saml_config, issuer: row.issuer };
  };
}

type SsoGroupsClaimProtocol = 'oidc' | 'saml';

/** A bridge's refusal, in the `{ success, error }` envelope every bridge here answers. */
interface SsoBridgeRefusal {
  status: number;
  body: { success: false; error: { code: string; message: string } };
}

/** A provider's protocol and stored mapping, or why there is none. */
async function readProviderMapping(
  read: SsoProviderConfigReader,
  providerId: string,
): Promise<{ ok: true; protocol: SsoGroupsClaimProtocol; mapping: unknown } | { ok: false; refusal: SsoBridgeRefusal }> {
  const stored = await read(providerId);
  if (!stored) {
    return { ok: false, refusal: { status: 404, body: { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: `SSO provider "${providerId}" was not found.` } } } };
  }
  // A SAML provider carries a `saml_config`; any other is OIDC (the vendor's
  // own reading, `sanitizeProvider`).
  const saml = parseStoredConfig(stored.samlConfig);
  if (saml) return { ok: true, protocol: 'saml', mapping: saml.mapping };
  const oidc = parseStoredConfig(stored.oidcConfig);
  if (oidc) return { ok: true, protocol: 'oidc', mapping: oidc.mapping };
  return {
    ok: false,
    refusal: {
      status: 400,
      body: { success: false, error: { code: 'INVALID_REQUEST', message: `SSO provider "${providerId}" has no OIDC or SAML configuration to map anything in.` } },
    },
  };
}

/** Every groups-claim bridge's answer: the provider and its stored claim, nothing else. */
export interface SsoGroupsClaimResult {
  status: number;
  body: {
    success: boolean;
    data?: { providerId: string; groupsClaim: string | null };
    error?: { code: string; message: string };
  };
}

const groupsClaimRefusal = (status: number, code: string, message: string): SsoGroupsClaimResult => ({
  status,
  body: { success: false, error: { code, message } },
});

/** The body the two POST bridges read: `providerId`, and for the set bridge `groupsClaim` and `removeGroupsClaim`. */
async function readGroupsClaimBody(
  request: Request,
): Promise<{ ok: true; providerId: string; groupsClaim: unknown; removeGroupsClaim: unknown } | { ok: false; refusal: SsoGroupsClaimResult }> {
  const read = await readFormBody(request);
  if (!read.ok) return { ok: false, refusal: read.refusal as SsoGroupsClaimResult };
  const providerId = typeof read.body?.providerId === 'string' ? read.body.providerId.trim() : '';
  if (!providerId) return { ok: false, refusal: groupsClaimRefusal(400, 'INVALID_REQUEST', 'Missing required field: providerId') };
  return { ok: true, providerId, groupsClaim: read.body?.groupsClaim, removeGroupsClaim: read.body?.removeGroupsClaim };
}

/** The claim a provider stores now, as every groups-claim bridge answers it. */
async function answerStoredGroupsClaim(read: SsoProviderConfigReader, providerId: string): Promise<SsoGroupsClaimResult> {
  const stored = await readProviderMapping(read, providerId);
  if (!stored.ok) return stored.refusal;
  return { status: 200, body: { success: true, data: { providerId, groupsClaim: groupsClaimOfMapping(stored.mapping) } } };
}

/**
 * Show a provider's groups claim. Body: `{ providerId }`. Answers
 * `{ providerId, groupsClaim }` (`null` when the provider maps no groups);
 * `404 RESOURCE_NOT_FOUND` for an unknown provider.
 */
export async function runShowSsoGroupsClaim(request: Request, read: SsoProviderConfigReader): Promise<SsoGroupsClaimResult> {
  const body = await readGroupsClaimBody(request);
  if (!body.ok) return body.refusal;
  return answerStoredGroupsClaim(read, body.providerId);
}

/** The groups-claim read's closed query-parameter set (AGENTS.md route rule 5). */
export const SSO_GROUPS_CLAIM_QUERY_PARAMS: readonly string[] = ['providerId'];

/**
 * `GET /admin/sso/groups-claim?providerId=…`: the claim a provider stores now,
 * for the "Edit Groups Claim" dialog, which shows it before anyone confirms
 * (its preflight read, and a preflight is sent as `GET` only). The same answer
 * as {@link runShowSsoGroupsClaim}, and the caller has passed the same
 * platform-admin gate.
 *
 * `queries` is the request's parsed query, every value a list: an unknown
 * parameter, or a repeated or missing `providerId`, is refused
 * `400 VALIDATION_ERROR`; an unknown provider `404 RESOURCE_NOT_FOUND`.
 */
export async function runReadSsoGroupsClaim(
  queries: Record<string, readonly string[]>,
  read: SsoProviderConfigReader,
): Promise<SsoGroupsClaimResult> {
  const unknown = unknownQueryParamRefusalMessage(queries, SSO_GROUPS_CLAIM_QUERY_PARAMS);
  if (unknown !== undefined) return groupsClaimRefusal(400, 'VALIDATION_ERROR', unknown);
  const ids = queries.providerId ?? [];
  if (ids.length > 1) return groupsClaimRefusal(400, 'VALIDATION_ERROR', repeatedQueryParamMessage('providerId', ids.length));
  const providerId = (ids[0] ?? '').trim();
  if (!providerId) {
    return groupsClaimRefusal(400, 'VALIDATION_ERROR', 'The "providerId" query parameter is required: the provider whose groups claim is read.');
  }
  return answerStoredGroupsClaim(read, providerId);
}

/**
 * Set, keep or remove a provider's groups claim. Body:
 * `{ providerId, groupsClaim?, removeGroupsClaim? }`.
 *
 *   - `groupsClaim` with text sets it.
 *   - `removeGroupsClaim: true` removes it, after which the provider signs
 *     users in exactly as one saved without it. With a `groupsClaim` as well,
 *     the two contradict each other: `400`, nothing written.
 *   - Neither: the stored claim is kept and nothing is written. An absent
 *     `groupsClaim` is what the "Edit Groups Claim" dialog posts for a field
 *     nobody typed in, so absent never removes.
 *   - `removeGroupsClaim` absent and `groupsClaim` given blank (or `null`)
 *     removes it: how a caller that predates `removeGroupsClaim` removes the
 *     claim. The dialog always posts `removeGroupsClaim`, so a field typed in
 *     and emptied again posts `removeGroupsClaim: false` beside the blank, and
 *     that keeps the stored claim.
 *
 * Writes through the vendor's own `/sso/update-provider` (so its
 * provider-access check and plugin-auth's mutation guards run), handing it the
 * stored mapping with only the claim changed. Answers the claim now stored,
 * read back.
 */
export async function runSetSsoGroupsClaim(
  handle: AuthRequestHandler,
  request: Request,
  read: SsoProviderConfigReader,
): Promise<SsoGroupsClaimResult> {
  const body = await readGroupsClaimBody(request);
  if (!body.ok) return body.refusal;
  const { providerId } = body;
  if (body.groupsClaim !== undefined && body.groupsClaim !== null && typeof body.groupsClaim !== 'string') {
    return groupsClaimRefusal(400, 'INVALID_REQUEST', 'groupsClaim must be text: the OIDC claim or SAML attribute name that carries the user\'s groups.');
  }
  const remove = body.removeGroupsClaim ?? undefined;
  if (remove !== undefined && typeof remove !== 'boolean') {
    return groupsClaimRefusal(400, 'INVALID_REQUEST', 'removeGroupsClaim must be true or false: true removes the stored groups claim.');
  }
  const claim = typeof body.groupsClaim === 'string' ? body.groupsClaim.trim() : '';
  if (remove === true && claim) {
    return groupsClaimRefusal(
      400,
      'INVALID_REQUEST',
      `The new groups claim "${claim}" and the removal of the groups claim were sent together, so nothing was changed. Send one of them: a new claim in groupsClaim, or removeGroupsClaim: true.`,
    );
  }
  const removes = remove === true || (remove === undefined && body.groupsClaim !== undefined && !claim);
  if (!claim && !removes) return answerStoredGroupsClaim(read, providerId);

  const stored = await readProviderMapping(read, providerId);
  if (!stored.ok) return stored.refusal;

  const rw = rewriteSsoAdminUrl(request, /\/admin\/sso\/set-groups-claim$/, '/sso/update-provider');
  if (!rw) return { status: 400, body: { success: false, error: { code: 'INVALID_REQUEST', message: 'Bad request URL' } } };
  const headers = forwardAuthHeaders(request, rw.origin);
  const configKey = stored.protocol === 'saml' ? 'samlConfig' : 'oidcConfig';
  const update = { providerId, [configKey]: { mapping: mappingWithGroupsClaim(stored.mapping, claim) } };

  // [#22398] The inner route reads the session (`sessionMiddleware`); only its
  // status comes back from here. Its body is not relayed: a vendor refusal can
  // describe the stored configuration, and this bridge answers the claim alone.
  const resp = await handle(new Request(inProcessRedispatchUrl(rw.innerUrl, headers), { method: 'POST', headers, body: JSON.stringify(update) }));
  await resp.text().catch(() => '');
  if (!resp.ok) {
    return {
      status: resp.status,
      body: { success: false, error: { code: standardErrorCodeForHttpStatus(resp.status), message: `The groups claim of SSO provider "${providerId}" was not saved: the provider update was refused (HTTP ${resp.status}).` } },
    };
  }

  return answerStoredGroupsClaim(read, providerId);
}


// ── Editing a provider (#32085) ─────────────────────────────────────────────
//
// Rotating an IdP signing certificate, or an OIDC client secret, used to mean
// delete and re-register, and the delete unlinks every user of the provider.
// The edit bridge writes through the vendor's own `/sso/update-provider` (so
// its provider-access check, plugin-auth's held-caller refusal and the domain
// check run), from the flat fields the two `sys_sso_provider` edit actions
// post. Measured on the then-installed `@better-auth/sso` 1.7.12: the vendor merges
// an update member by member (`mergeSAMLConfig` / `mergeOIDCConfig`:
// `updates.X ?? current.X`; `idpMetadata` and `spMetadata` shallow-merged),
// and replaces only `mapping` whole. So the bridge sends exactly the members
// the form changed and never `mapping`; every member it does not send is kept
// as stored. A blank field means "keep what is stored", so a write-only secret
// is never read back into the form.
//
// What the vendor treats as the provider's identity (the SAML IdP entity ID
// and SSO URL, the OIDC client ID) changes only while no account is linked to
// the provider; otherwise it answers `409`, which the bridge relays with that
// reason. A certificate or a client secret is not identity and changes with
// users linked: that is the rotation the door exists for.
//
// Not offered: an OIDC issuer or discovery URL. The vendor resolves an OIDC
// provider's endpoints from its discovery document at registration only, and
// an update keeps the stored endpoints, so a new issuer would be saved while
// sign-in kept going to the old IdP. A new issuer is a new identity provider,
// refused anyway while users are linked; with none linked, re-registering it
// loses nothing.

/** The flat fields each protocol's edit action posts, besides `providerId`. */
const SAML_EDIT_FIELDS = ['issuer', 'entryPoint', 'cert', 'keepCurrentCert', 'logoutUrl'] as const;
const OIDC_EDIT_FIELDS = ['clientId', 'clientSecret', 'scopes'] as const;

/** The members the vendor treats as the provider's identity, by the form field that changes them. */
const IDENTITY_EDIT_FIELDS: ReadonlySet<string> = new Set(['issuer', 'entryPoint', 'clientId']);

/** The edit bridge's answer: what changed, by field name; never a value. */
export interface UpdateSsoProviderResult {
  status: number;
  body: {
    success: boolean;
    data?: { providerId: string; protocol: 'oidc' | 'saml'; updated: string[]; message: string };
    error?: { code: string; message: string; field?: string };
  };
}

function updateRefusal(status: number, code: string, message: string, field?: string): UpdateSsoProviderResult {
  return { status, body: { success: false, error: { code, message, ...(field ? { field } : {}) } } };
}

/** The certificate's PEM body, whitespace and armour removed: two spellings of one certificate compare equal. */
function certificateBody(pem: string): string {
  return pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');
}

/** Whether `pem` parses as an X.509 certificate, with or without its armour (the vendor's own reading). */
async function isX509Certificate(pem: string): Promise<boolean> {
  try {
    const { X509Certificate } = await import('node:crypto');
    new X509Certificate(pem.includes('-----BEGIN') ? pem : `-----BEGIN CERTIFICATE-----\n${pem}\n-----END CERTIFICATE-----`);
    return true;
  } catch {
    return false;
  }
}

/** The stored signing certificates of a SAML config's top-level `cert`: one string or a list. */
function storedCertificates(saml: Record<string, unknown>): string[] {
  const cert = saml.cert;
  if (typeof cert === 'string' && cert.trim()) return [cert];
  if (Array.isArray(cert)) return cert.filter((c): c is string => typeof c === 'string' && c.trim() !== '');
  return [];
}

/**
 * Edit a registered provider from the flat form of "Edit SAML Settings" or
 * "Edit OIDC Settings". Body: `providerId`, then the protocol's own fields,
 * each optional and blank meaning "keep":
 *
 *   - SAML: `issuer` (the IdP entity ID), `entryPoint` (the IdP SSO URL),
 *     `cert` (a new signing certificate), `keepCurrentCert` (true to keep
 *     trusting the stored certificate beside the new one while the IdP
 *     switches over; false or absent replaces it) and `logoutUrl` (the IdP's
 *     single logout address, ruling record 6866334319);
 *   - OIDC: `clientId`, `clientSecret` (write-only), `scopes` (space- or
 *     comma-separated).
 *
 * The stored configuration says which protocol the provider speaks; a field
 * of the other protocol is refused `400` naming the action to use. Answers
 * the names of the members it changed, never a value.
 */
export async function runUpdateSsoProviderFromForm(
  handle: AuthRequestHandler,
  request: Request,
  read: SsoProviderConfigReader,
): Promise<UpdateSsoProviderResult> {
  const reading = await readFormBody(request);
  if (!reading.ok) return reading.refusal as UpdateSsoProviderResult;
  const body = reading.body ?? {};
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const providerId = str(body.providerId);
  if (!providerId) return updateRefusal(400, 'INVALID_REQUEST', 'Missing required field: providerId', 'providerId');

  const stored = await read(providerId);
  if (!stored) return updateRefusal(404, 'RESOURCE_NOT_FOUND', `SSO provider "${providerId}" was not found.`, 'providerId');
  const saml = parseStoredConfig(stored.samlConfig);
  const oidc = saml ? null : parseStoredConfig(stored.oidcConfig);
  if (!saml && !oidc) {
    return updateRefusal(400, 'INVALID_REQUEST', `SSO provider "${providerId}" has no OIDC or SAML configuration to edit.`, 'providerId');
  }
  const protocol: 'saml' | 'oidc' = saml ? 'saml' : 'oidc';
  const [ownFields, otherFields, otherAction, ownAction] = protocol === 'saml'
    ? [SAML_EDIT_FIELDS, OIDC_EDIT_FIELDS, 'Edit OIDC Settings', 'Edit SAML Settings']
    : [OIDC_EDIT_FIELDS, SAML_EDIT_FIELDS, 'Edit SAML Settings', 'Edit OIDC Settings'];
  const providerLabel = protocol === 'saml' ? 'a SAML provider' : 'an OIDC provider';
  if (protocol === 'oidc' && str(body.issuer) && str(body.issuer) !== str(stored.issuer)) {
    return updateRefusal(
      400,
      'INVALID_REQUEST',
      `The issuer of OIDC provider "${providerId}" is not edited here: its endpoints come from the issuer's discovery document at registration, `
        + 'and an edit keeps the stored ones, so sign-in would keep going to the old identity provider. A new issuer is a new identity provider: '
        + 'register it as a new provider.',
      'issuer',
    );
  }
  // An unchanged issuer (the SAML form fills it from the row) is not a field of the other protocol.
  const foreign = (otherFields as readonly string[]).filter(
    (k) => !(ownFields as readonly string[]).includes(k)
      && !(k === 'issuer' && str(body.issuer) === str(stored.issuer))
      && body[k] !== undefined && body[k] !== null && body[k] !== '' && body[k] !== false,
  );
  if (foreign.length > 0) {
    return updateRefusal(
      400,
      'INVALID_REQUEST',
      `SSO provider "${providerId}" is ${providerLabel}, so ${foreign.join(', ')} ${foreign.length === 1 ? 'does' : 'do'} not apply to it`
        + ` (that is "${otherAction}"). Use "${ownAction}".`,
      foreign[0],
    );
  }

  const updated: string[] = [];
  const update: Record<string, unknown> = { providerId };
  if (protocol === 'saml') {
    const samlUpdate: Record<string, unknown> = {};
    const entityId = str(body.issuer);
    if (entityId && entityId !== str(stored.issuer)) {
      update.issuer = entityId;
      samlUpdate.idpMetadata = { entityID: entityId };
      updated.push('issuer');
    }
    const entryPoint = str(body.entryPoint);
    if (entryPoint && entryPoint !== str(saml!.entryPoint)) {
      samlUpdate.entryPoint = entryPoint;
      updated.push('entryPoint');
    }
    const cert = str(body.cert);
    if (cert) {
      const idp = isPlainObject(saml!.idpMetadata) ? saml!.idpMetadata : {};
      if (idp.cert !== undefined || (typeof idp.metadata === 'string' && idp.metadata.trim() !== '')) {
        return updateRefusal(
          400,
          'INVALID_REQUEST',
          `SSO provider "${providerId}" reads its signing certificates from its IdP metadata, which take precedence over a certificate set here, `
            + 'so this edit would change nothing. Update the certificate in the IdP metadata instead.',
          'cert',
        );
      }
      if (!(await isX509Certificate(cert))) {
        return updateRefusal(400, 'INVALID_REQUEST', 'cert is not an X.509 certificate: paste the IdP signing certificate (PEM, with or without its BEGIN/END lines).', 'cert');
      }
      const keep = body.keepCurrentCert === true || body.keepCurrentCert === 'true';
      const certs = keep ? [...storedCertificates(saml!), cert] : [cert];
      const unique = certs.filter((c, i) => certs.findIndex((d) => certificateBody(d) === certificateBody(c)) === i);
      samlUpdate.cert = unique.length === 1 ? unique[0] : unique;
      updated.push('cert');
    }
    const logoutUrl = str(body.logoutUrl);
    if (logoutUrl) {
      const read = samlLogoutServiceOf(logoutUrl);
      if ('refusal' in read) return updateRefusal(400, 'INVALID_REQUEST', read.refusal, 'logoutUrl');
      const idp = isPlainObject(saml!.idpMetadata) ? saml!.idpMetadata : {};
      const current = Array.isArray(idp.singleLogoutService) ? idp.singleLogoutService : [];
      const same = current.length === read.service.length && current.every((c) => (c as { Location?: unknown })?.Location === read.service[0]!.Location);
      if (!same) {
        samlUpdate.idpMetadata = { ...(isPlainObject(samlUpdate.idpMetadata) ? samlUpdate.idpMetadata : {}), singleLogoutService: read.service };
        updated.push('logoutUrl');
      }
    }
    if (Object.keys(samlUpdate).length > 0) update.samlConfig = samlUpdate;
  } else {
    const oidcUpdate: Record<string, unknown> = {};
    const clientId = str(body.clientId);
    if (clientId && clientId !== str(oidc!.clientId)) {
      oidcUpdate.clientId = clientId;
      updated.push('clientId');
    }
    const clientSecret = str(body.clientSecret);
    if (clientSecret) {
      oidcUpdate.clientSecret = clientSecret;
      updated.push('clientSecret');
    }
    const scopesRaw = str(body.scopes);
    if (scopesRaw) {
      oidcUpdate.scopes = scopesRaw.split(/[\s,]+/).filter(Boolean);
      updated.push('scopes');
    }
    if (Object.keys(oidcUpdate).length > 0) update.oidcConfig = oidcUpdate;
  }
  if (updated.length === 0) {
    return updateRefusal(400, 'INVALID_REQUEST', `Nothing to change on SSO provider "${providerId}": every field was left blank or equal to what is stored.`);
  }

  const rw = rewriteSsoAdminUrl(request, /\/admin\/sso\/update-provider$/, '/sso/update-provider');
  if (!rw) return updateRefusal(400, 'INVALID_REQUEST', 'Bad request URL');
  const headers = forwardAuthHeaders(request, rw.origin);
  // [#22398] The inner route reads the session (`sessionMiddleware`); only its
  // status and body come back from here.
  const resp = await handle(new Request(inProcessRedispatchUrl(rw.innerUrl, headers), { method: 'POST', headers, body: JSON.stringify(update) }));
  let parsed: any = {};
  try { const t = await resp.text(); parsed = t ? JSON.parse(t) : {}; } catch { parsed = {}; }
  if (!resp.ok) {
    const reason = typeof parsed?.message === 'string' && parsed.message.trim() ? parsed.message.trim() : `the provider update was refused (HTTP ${resp.status})`;
    const identity = updated.filter((f) => IDENTITY_EDIT_FIELDS.has(f));
    const hint = resp.status === 409 && identity.length > 0
      ? ` ${identity.join(', ')} identif${identity.length === 1 ? 'ies' : 'y'} the IdP account each linked user signs in with, so ${identity.length === 1 ? 'it changes' : 'they change'} only while no user is linked to the provider.`
      : '';
    return {
      status: resp.status,
      body: {
        success: false,
        error: {
          code: standardErrorCodeForHttpStatus(resp.status),
          message: `SSO provider "${providerId}" was not updated: ${reason}${/[.!?]$/.test(reason) ? '' : '.'}${hint}`,
          ...(typeof parsed?.field === 'string' ? { field: parsed.field } : {}),
        },
      },
    };
  }
  return {
    status: 200,
    body: {
      success: true,
      data: { providerId, protocol, updated, message: `SSO provider "${providerId}" updated: ${updated.join(', ')}.` },
    },
  };
}

/** The delete-impact read's closed query-parameter set (AGENTS.md route rule 5). */
export const SSO_PROVIDER_DELETE_IMPACT_QUERY_PARAMS: readonly string[] = ['providerId'];

/** The delete-impact read's answer: the counts and one sentence naming them. */
export interface SsoProviderDeleteImpactResult {
  status: number;
  body: {
    success: boolean;
    data?: SsoProviderDeleteImpact & { summary: string };
    error?: { code: string; message: string };
  };
}

function impactRefusal(status: number, code: string, message: string): SsoProviderDeleteImpactResult {
  return { status, body: { success: false, error: { code, message } } };
}

/**
 * `GET /admin/sso/delete-impact?providerId=…` — what deleting the provider
 * would remove, for the delete action's confirmation (its preflight read):
 * the users it unlinks, those of them with no other sign-in method linked,
 * and the group mappings and projected grants that go with it
 * (`sso-provider-lifecycle.ts`). `ways` is what the deployment serves a user
 * with no linked account (`unlinked-sign-in.ts`); absent, it serves neither
 * way, and the links of every user left with no linked account are counted.
 * Reads only; the delete door counts again
 * when it runs. The caller has passed the platform-admin gate.
 *
 * `queries` is the request's parsed query, every value a list: an unknown
 * parameter or a repeated `providerId` is refused `400 VALIDATION_ERROR`; an
 * unknown provider `404`.
 */
export async function runSsoProviderDeleteImpact(
  queries: Record<string, readonly string[]>,
  read: SsoProviderConfigReader,
  engine: IDataEngine,
  ways: UnlinkedSignInWays = NO_UNLINKED_SIGN_IN,
): Promise<SsoProviderDeleteImpactResult> {
  const unknown = unknownQueryParamRefusalMessage(queries, SSO_PROVIDER_DELETE_IMPACT_QUERY_PARAMS);
  if (unknown !== undefined) return impactRefusal(400, 'VALIDATION_ERROR', unknown);
  const ids = queries.providerId ?? [];
  if (ids.length > 1) return impactRefusal(400, 'VALIDATION_ERROR', repeatedQueryParamMessage('providerId', ids.length));
  const providerId = (ids[0] ?? '').trim();
  if (!providerId) {
    return impactRefusal(400, 'VALIDATION_ERROR', 'The "providerId" query parameter is required: the provider whose delete is being confirmed.');
  }
  if (!(await read(providerId))) return impactRefusal(404, 'RESOURCE_NOT_FOUND', `SSO provider "${providerId}" was not found.`);
  const impact = await readSsoProviderDeleteImpact(engine, providerId, ways);
  return { status: 200, body: { success: true, data: { ...impact, summary: ssoProviderDeleteSummary(impact, false) } } };
}

// ── The attribute mapping (who a sign-in resolves to) ───────────────────────
//
// `@better-auth/sso` reads the user's email and name off the IdP's answer
// through the provider's own `mapping` (measured on the then-installed 1.7.12, `dist/index.mjs`):
//
//  - SAML: email = attribute `mapping.email` (default `email`), else the
//    NameID; name = `mapping.firstName` (default `givenName`) + `mapping.lastName`
//    (default `surname`), else `mapping.name` (default `displayName`), else the
//    NameID. An IdP whose attribute names differ from those defaults (Okta's
//    `name`) names every user after their NameID until the provider maps them.
//    A member left unset reads the standard claim first when the assertion
//    carries it (Entra ID's and AD FS's `http://schemas.xmlsoap.org/ws/2005/05/
//    identity/claims/emailaddress`, `givenname`, `surname`, `name`), at the ACS
//    only (`sso-saml-standard-claims.ts`); the stored mapping is unchanged, so
//    the get bridge below still answers `null` for such a member.
//  - OIDC: email = claim `mapping.email` (default `email`), name = claim
//    `mapping.name` (default `name`). The OIDC mapping has no first/last-name
//    member (`oidcMappingSchema` is strict).
//
// The register forms write these members; the two bridges below show and change
// them on a provider that already exists, the way the groups-claim bridges show
// and change `extraFields.groups`, and for the same reasons: the stored blob is
// `internal`, `/sso/get-provider` answers no mapping, and `/sso/update-provider`
// replaces the whole mapping it is handed — so the set bridge hands it the
// stored mapping with only the members it was given changed (`extraFields`,
// `emailVerified` and `image` are carried as stored).
//
// The email member decides which local account a signed assertion is linked to
// (account linking is by email), so both bridges are platform-admin gated, as
// the register forms are, and the edit is not offered to an AI caller.

/** One member of an attribute mapping the bridges below show and change. */
export type SsoAttributeMappingMember = 'email' | 'firstName' | 'lastName' | 'name';

/**
 * The members each protocol's mapping carries, in display order — the vendor's
 * own `samlMappingSchema` / `oidcMappingSchema` members for the user's email
 * and name.
 */
export const SSO_ATTRIBUTE_MAPPING_MEMBERS: Readonly<Record<SsoGroupsClaimProtocol, readonly SsoAttributeMappingMember[]>> = {
  saml: ['email', 'firstName', 'lastName', 'name'],
  oidc: ['email', 'name'],
};

const ALL_ATTRIBUTE_MEMBERS = SSO_ATTRIBUTE_MAPPING_MEMBERS.saml;

/**
 * `mapping` with the given members set, or removed where the value is blank. A
 * copy: a member not named in `attributes`, and every other member of the
 * mapping (`extraFields`, `emailVerified`, `image`), is kept as it was.
 */
export function mappingWithAttributes(
  mapping: unknown,
  attributes: Partial<Record<SsoAttributeMappingMember, string>>,
): Record<string, unknown> {
  const next: Record<string, unknown> = isPlainObject(mapping) ? { ...mapping } : {};
  for (const member of ALL_ATTRIBUTE_MEMBERS) {
    if (!(member in attributes)) continue;
    const value = attributes[member]?.trim() ?? '';
    if (value) next[member] = value;
    else delete next[member];
  }
  return next;
}

/** The email and name members a stored mapping names, `null` for each it leaves to the vendor's default. */
export interface SsoAttributeMapping {
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  name: string | null;
}

/** Read the attribute members off a stored mapping; a member the protocol does not carry reads `null`. */
export function attributeMappingOf(mapping: unknown, protocol: SsoGroupsClaimProtocol): SsoAttributeMapping {
  const carried = new Set(SSO_ATTRIBUTE_MAPPING_MEMBERS[protocol]);
  const read = (member: SsoAttributeMappingMember): string | null => {
    const value = carried.has(member) && isPlainObject(mapping) ? mapping[member] : undefined;
    return typeof value === 'string' && value.trim() !== '' ? value : null;
  };
  return { email: read('email'), firstName: read('firstName'), lastName: read('lastName'), name: read('name') };
}

/** The two attribute-mapping bridges' answer: the provider, its protocol and its mapped members, nothing else. */
export interface SsoAttributeMappingResult {
  status: number;
  body: {
    success: boolean;
    data?: { providerId: string; protocol: SsoGroupsClaimProtocol } & SsoAttributeMapping;
    error?: { code: string; message: string };
  };
}

const invalidAttributeMapping = (message: string): SsoBridgeRefusal => ({
  status: 400,
  body: { success: false, error: { code: 'INVALID_REQUEST', message } },
});

/** The body both bridges read: `providerId`, and for the set bridge the members to change. */
async function readAttributeMappingBody(
  request: Request,
): Promise<{ ok: true; providerId: string; body: Record<string, unknown> } | { ok: false; refusal: SsoBridgeRefusal }> {
  const read = await readFormBody(request);
  if (!read.ok) return { ok: false, refusal: read.refusal as SsoBridgeRefusal };
  const body: Record<string, unknown> = isPlainObject(read.body) ? read.body : {};
  const providerId = typeof body.providerId === 'string' ? body.providerId.trim() : '';
  if (!providerId) return { ok: false, refusal: invalidAttributeMapping('Missing required field: providerId') };
  return { ok: true, providerId, body };
}

/**
 * Show a provider's attribute mapping. Body: `{ providerId }`. Answers
 * `{ providerId, protocol, email, firstName, lastName, name }`, each member
 * `null` where the provider leaves it to the vendor's default (and
 * `firstName` / `lastName` always `null` for OIDC); `404 RESOURCE_NOT_FOUND`
 * for an unknown provider.
 */
export async function runShowSsoAttributeMapping(request: Request, read: SsoProviderConfigReader): Promise<SsoAttributeMappingResult> {
  const body = await readAttributeMappingBody(request);
  if (!body.ok) return body.refusal;
  const stored = await readProviderMapping(read, body.providerId);
  if (!stored.ok) return stored.refusal;
  return {
    status: 200,
    body: { success: true, data: { providerId: body.providerId, protocol: stored.protocol, ...attributeMappingOf(stored.mapping, stored.protocol) } },
  };
}

/**
 * Change a provider's attribute mapping. Body: `{ providerId, email?,
 * firstName?, lastName?, name? }`, each the IdP attribute (SAML) or claim
 * (OIDC) name. A member that is absent or `null` keeps its stored value; a
 * blank one is removed, so the vendor's default applies to it again; at least
 * one member must be given. `firstName` / `lastName` on an OIDC provider are
 * refused (its mapping has no such member). Writes through the vendor's own
 * `/sso/update-provider`, handing it the stored mapping with only those members
 * changed, and answers the mapping now stored, read back.
 */
export async function runSetSsoAttributeMapping(
  handle: AuthRequestHandler,
  request: Request,
  read: SsoProviderConfigReader,
): Promise<SsoAttributeMappingResult> {
  const parsed = await readAttributeMappingBody(request);
  if (!parsed.ok) return parsed.refusal;
  const { providerId, body } = parsed;

  const given: Partial<Record<SsoAttributeMappingMember, string>> = {};
  for (const member of ALL_ATTRIBUTE_MEMBERS) {
    const value = body[member];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') {
      return invalidAttributeMapping(`${member} must be text: the name of the IdP attribute or claim it is read from.`);
    }
    given[member] = value;
  }
  if (Object.keys(given).length === 0) {
    return invalidAttributeMapping('Nothing to change: give at least one of email, firstName, lastName or name.');
  }

  const stored = await readProviderMapping(read, providerId);
  if (!stored.ok) return stored.refusal;
  const carried = new Set(SSO_ATTRIBUTE_MAPPING_MEMBERS[stored.protocol]);
  const foreign = Object.keys(given).filter((member) => !carried.has(member as SsoAttributeMappingMember));
  if (foreign.length > 0) {
    return invalidAttributeMapping(
      `SSO provider "${providerId}" is an OIDC provider, whose mapping reads the user's name from one claim: map "name", not ${foreign.join(' or ')}.`,
    );
  }

  const rw = rewriteSsoAdminUrl(request, /\/admin\/sso\/set-attribute-mapping$/, '/sso/update-provider');
  if (!rw) return invalidAttributeMapping('Bad request URL');
  const headers = forwardAuthHeaders(request, rw.origin);
  const configKey = stored.protocol === 'saml' ? 'samlConfig' : 'oidcConfig';
  const update = { providerId, [configKey]: { mapping: mappingWithAttributes(stored.mapping, given) } };

  // [#22398] As for the groups claim: only the inner route's status comes back,
  // never its body, which can describe the stored configuration.
  const resp = await handle(new Request(inProcessRedispatchUrl(rw.innerUrl, headers), { method: 'POST', headers, body: JSON.stringify(update) }));
  await resp.text().catch(() => '');
  if (!resp.ok) {
    return {
      status: resp.status,
      body: { success: false, error: { code: standardErrorCodeForHttpStatus(resp.status), message: `The attribute mapping of SSO provider "${providerId}" was not saved: the provider update was refused (HTTP ${resp.status}).` } },
    };
  }

  const saved = await readProviderMapping(read, providerId);
  if (!saved.ok) return saved.refusal;
  return {
    status: 200,
    body: { success: true, data: { providerId, protocol: saved.protocol, ...attributeMappingOf(saved.mapping, saved.protocol) } },
  };
}
