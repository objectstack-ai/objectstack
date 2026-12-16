// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Direct sign-in: with single sign-on configured, a person who opens the
 * deployment signed out goes straight to the identity provider instead of the
 * sign-in page, and comes back to the page they opened.
 *
 * ## The two halves
 *
 * - This module is the server half: the setting ({@link resolveDirectSignIn}),
 *   the provider it starts ({@link chooseDirectSignInProvider}), the return
 *   path it keeps ({@link keptReturnPath}), and the start door
 *   `GET {basePath}/sign-in/direct` ({@link runDirectSignIn}).
 * - The Console's `/login` route is the other half: it navigates to the door
 *   when `/auth/config` serves `features.directSignIn: true`, and draws the
 *   page instead whenever its loop guard says so (an `error` on the URL, a
 *   start that came back without a session, an explicit sign-out, `?local=1`
 *   while the local path is `hidden`, an OAuth client's hand-off).
 *
 * The redirect is only ever made by that page. No server route answers a
 * request with a redirect it did not answer with before: the API, `/mcp`,
 * API-key and bearer requests, the OAuth authorize and callback doors are
 * untouched, and with the setting off the start door is not mounted.
 *
 * ## It mints nothing
 *
 * The door is the `sso-third-party-initiated-login.ts` entry's shape: it hands
 * the vendor's OWN start (`POST /sign-in/social` for an `oidcProviders` entry,
 * which is where better-auth mounts a generic-OAuth provider, and
 * `POST /sign-in/sso` for a `sys_sso_provider` row) a fresh request with no
 * cookie and no `authorization`, and answers `302` to the authorization URL
 * the vendor returned, with the vendor's state cookie. State, PKCE, the code
 * exchange, the ID token check and the session are all the vendor's.
 *
 * ## The return path (no open redirect)
 *
 * Only a same-origin relative path is kept, judged before and after percent
 * decoding; anything else (an absolute URL, a protocol-relative one, a
 * backslash, a control character) is DROPPED and the sign-in returns to the
 * Console root. Dropped, not refused: a bad link still signs the person in.
 * The kept path is composed onto the deployment's canonical origin, so the
 * vendor's own origin check judges an absolute URL on a trusted origin.
 *
 * ## The local sign-in path
 *
 * `localSignIn: 'hidden'` keeps the sign-in page reachable at `/login?local=1`;
 * `'off'` stops the page from offering it. Either way the server's password
 * sign-in is unchanged, so the break-glass administrator of ADR-0135 D5.2
 * keeps a local credential reachable.
 *
 * ## Where an explicit sign-out returns
 *
 * `afterSignOut: 'hold'` (default) keeps the sign-out ruling on the sign-in
 * page: an identity provider that ends its own session sends the browser back
 * to `/login`, and the page holds with a button to sign in again.
 * `'identity-provider'` sends it back to the start door instead, so the person
 * lands on the identity provider's own sign-in page (a hosted environment
 * keeps no sign-in page of its own). The return is only ever used after the
 * provider has ended its session, and the door starts a fresh sign-in with no
 * cookie, so the provider asks for credentials again: the door cannot sign
 * the person straight back in, and it never sends the browser back to itself.
 */

import { repeatedQueryParamMessage, unknownQueryParamRefusalMessage } from '@objectstack/rest';
import { carryForwardedClientAddress } from './client-address-forwarding.js';
import { SSO_PROVIDER_OBJECT } from './sso-client-secret.js';
import type { SsoProviderReader } from './sso-sign-in-options.js';

/** What a deployment declares to turn direct sign-in on. */
export interface DirectSignInOptions {
  /**
   * The identity provider a signed-out visit goes to: an `oidcProviders`
   * `providerId` (the platform identity provider is one, `objectstack-cloud`)
   * or a `sys_sso_provider` `provider_id`. Unset: the one provider configured,
   * when exactly one is; with none or several, nobody is redirected.
   */
  provider?: string;
  /**
   * The sign-in page behind direct sign-in: `hidden` (default) keeps it at
   * `/login?local=1`, `off` stops the page from offering it. The server's
   * password sign-in is the same either way.
   */
  localSignIn?: DirectSignInLocalPath;
  /**
   * Where the Console's explicit sign-out returns when the identity provider
   * ends its own session: `hold` (default) returns to the sign-in page, which
   * holds with a button to sign in again; `identity-provider` returns through
   * the start door, so the identity provider's own sign-in page is shown.
   */
  afterSignOut?: DirectSignInAfterSignOut;
}

/** The two states of the local sign-in path behind direct sign-in. */
export const DIRECT_SIGN_IN_LOCAL_PATHS = ['hidden', 'off'] as const;
export type DirectSignInLocalPath = (typeof DIRECT_SIGN_IN_LOCAL_PATHS)[number];

/** The two places an explicit sign-out returns to behind direct sign-in. */
export const DIRECT_SIGN_IN_AFTER_SIGN_OUT = ['hold', 'identity-provider'] as const;
export type DirectSignInAfterSignOut = (typeof DIRECT_SIGN_IN_AFTER_SIGN_OUT)[number];

/** The setting in force. */
export type ResolvedDirectSignIn =
  | { enabled: false }
  | { enabled: true; provider?: string; localSignIn: DirectSignInLocalPath; afterSignOut: DirectSignInAfterSignOut };

/** The environment variables a self-hosted deployment sets. */
export const DIRECT_SIGN_IN_ENV = {
  enabled: 'OS_AUTH_DIRECT_SIGN_IN_ENABLED',
  provider: 'OS_AUTH_DIRECT_SIGN_IN_PROVIDER',
  localSignIn: 'OS_AUTH_DIRECT_SIGN_IN_LOCAL_PATH',
  afterSignOut: 'OS_AUTH_DIRECT_SIGN_IN_AFTER_SIGN_OUT',
} as const;

/** The start door's path under the auth `basePath`. */
export const DIRECT_SIGN_IN_PATH = '/sign-in/direct';

/**
 * The start door's closed query-parameter set (AGENTS.md, route rule 5), each
 * name accepted at most once.
 *
 * - `callbackURL`: the return path ({@link keptReturnPath}).
 * - `state`: accepted and never read. Under `afterSignOut: 'identity-provider'`
 *   the door is the post-logout redirect URI, and an identity provider echoes
 *   there the opaque `state` a `/sign-out` body carried to its logout
 *   (OpenID Connect RP-Initiated Logout 1.0 §3). The door starts a fresh
 *   sign-in with the vendor's own state, so there is nothing to check it
 *   against, and it is never forwarded.
 * - `prompt`: `login` only ({@link DIRECT_SIGN_IN_PROMPTS}), forwarded to the
 *   identity provider so it asks for the sign-in again even while it holds a
 *   session of its own (OpenID Connect Core 1.0 §3.1.2.1). Any other value is
 *   refused, and so is `prompt` on a SAML provider
 *   ({@link DIRECT_SIGN_IN_PROMPT_SAML_REFUSAL}). Without it the start is the
 *   same as before.
 */
export const DIRECT_SIGN_IN_QUERY_PARAMS: readonly string[] = ['callbackURL', 'state', 'prompt'];

/**
 * The `prompt` values the door forwards: `login` alone. The rest of the
 * OpenID Connect vocabulary is refused, not passed through: `none` would turn
 * a sign-in navigation into a silent check, and `select_account` / `consent`
 * need pages the identity provider may not have, so each is a decision of its
 * own, never a side effect of an open set.
 */
export const DIRECT_SIGN_IN_PROMPTS = ['login'] as const;
export type DirectSignInPrompt = (typeof DIRECT_SIGN_IN_PROMPTS)[number];

/** The refusal of a `prompt` value outside {@link DIRECT_SIGN_IN_PROMPTS}. */
export const DIRECT_SIGN_IN_PROMPT_VALUE_REFUSAL =
  'The "prompt" query parameter accepts only the value login, which makes the identity provider ask for the sign-in '
  + 'again even while it holds a session of its own. This endpoint will not silently drop a value it does not '
  + 'understand. Send prompt=login, or no prompt.';

/**
 * The refusal of `prompt` when the provider the door starts is a SAML
 * provider. A SAML sign-in request is signed by this deployment and carries
 * no parameter from the caller, so there is nowhere to put the prompt, and
 * starting without it would sign the same account straight back in, the very
 * thing the caller asked to avoid. The door says so instead.
 */
export const DIRECT_SIGN_IN_PROMPT_SAML_REFUSAL =
  'The "prompt" query parameter cannot be sent to this deployment\'s identity provider: it is a SAML provider, and a '
  + 'SAML sign-in request carries no parameters from the caller. Start the sign-in without prompt.';

/**
 * The start of the sentence the vendor's SSO start (`POST /sign-in/sso`,
 * `@better-auth/sso`) refuses `additionalParams` on a SAML provider with. The
 * vendor alone reads the provider's protocol (it lives in the row's internal
 * `saml_config` / `oidc_config`), so the door learns "SAML" from this refusal.
 * The mounted pin in `direct-sign-in.test.ts` runs the real vendor, so a
 * vendor that rewords it fails that test. Missed anyway, the start lands on
 * the sign-in page as any refused start does, and the prompt still reaches
 * no SAML provider: the vendor refused it.
 */
export const VENDOR_SAML_ADDITIONAL_PARAMS_REFUSAL = 'additionalParams is not supported for SAML providers';

/**
 * The `error` code the door lands on the sign-in page with when it cannot
 * start a sign-in (no single provider to start, or the vendor refused the
 * start). The page draws, and does not navigate again.
 */
export const DIRECT_SIGN_IN_UNAVAILABLE = 'direct_sign_in_unavailable';

/**
 * The `error` code the door lands on the sign-in page with when the vendor's
 * sign-in rate limit refused the start (`429`): too many starts from one
 * address just now. Told apart from {@link DIRECT_SIGN_IN_UNAVAILABLE} so the
 * page says "wait and try again", not "ask your administrator".
 */
export const DIRECT_SIGN_IN_RATE_LIMITED = 'direct_sign_in_rate_limited';

/**
 * The `error` code the sign-in page is sent to when the deployment's IP
 * allow-list (ADR-0069 D5) refused the client at the start door: the
 * refusal's own code, so the page names it as the network refusal it is and
 * does not navigate again ({@link directSignInNetworkRefusal}).
 */
export const DIRECT_SIGN_IN_NETWORK_REFUSED = 'IP_NOT_ALLOWED';

/** The longest return path kept; a longer one is dropped. */
export const RETURN_PATH_MAX = 2048;

const FALSE_WORDS = ['0', 'false', 'off', 'no'];

function readEnvBoolean(raw: string | undefined): boolean | undefined {
  if (raw == null) return undefined;
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === '') return undefined;
  return !FALSE_WORDS.includes(normalized);
}

function readEnvText(raw: string | undefined): string | undefined {
  if (raw == null) return undefined;
  const trimmed = String(raw).trim();
  return trimmed === '' ? undefined : trimmed;
}

function isLocalPath(value: unknown): value is DirectSignInLocalPath {
  return (DIRECT_SIGN_IN_LOCAL_PATHS as readonly unknown[]).includes(value);
}

function isAfterSignOut(value: unknown): value is DirectSignInAfterSignOut {
  return (DIRECT_SIGN_IN_AFTER_SIGN_OUT as readonly unknown[]).includes(value);
}

/**
 * The setting in force: the environment wins over the option, field by field
 * (the `OS_AUTH_SSO_ONLY` parity rule), so a deployment can turn it on or off
 * whatever the host passed. Absent everywhere ⇒ off.
 *
 * An off-vocabulary `localSignIn` (option or env) THROWS: a typo there must
 * not quietly reopen, or quietly close, the local sign-in page. So does an
 * off-vocabulary `afterSignOut`: a typo must not quietly send sign-out
 * somewhere the deployment did not choose.
 */
export function resolveDirectSignIn(
  option: DirectSignInOptions | undefined,
  env: Record<string, string | undefined>,
): ResolvedDirectSignIn {
  const enabledFromEnv = readEnvBoolean(env[DIRECT_SIGN_IN_ENV.enabled]);
  const enabled = enabledFromEnv ?? (option !== undefined);
  const localRaw = readEnvText(env[DIRECT_SIGN_IN_ENV.localSignIn]) ?? option?.localSignIn;
  if (localRaw !== undefined && !isLocalPath(localRaw)) {
    throw new Error(
      `[auth] Direct sign-in: the local sign-in path is ${JSON.stringify(localRaw)}, which is not one of `
      + `${DIRECT_SIGN_IN_LOCAL_PATHS.join(', ')}. Set ${DIRECT_SIGN_IN_ENV.localSignIn} (or directSignIn.localSignIn) `
      + 'to hidden, to keep the sign-in page at /login?local=1, or to off.',
    );
  }
  const afterRaw = readEnvText(env[DIRECT_SIGN_IN_ENV.afterSignOut]) ?? option?.afterSignOut;
  if (afterRaw !== undefined && !isAfterSignOut(afterRaw)) {
    throw new Error(
      `[auth] Direct sign-in: the sign-out return is ${JSON.stringify(afterRaw)}, which is not one of `
      + `${DIRECT_SIGN_IN_AFTER_SIGN_OUT.join(', ')}. Set ${DIRECT_SIGN_IN_ENV.afterSignOut} (or directSignIn.afterSignOut) `
      + 'to hold, to return an explicit sign-out to the sign-in page, or to identity-provider, to return it through the '
      + "identity provider's sign-in page.",
    );
  }
  if (!enabled) return { enabled: false };
  const provider = readEnvText(env[DIRECT_SIGN_IN_ENV.provider]) ?? readEnvText(option?.provider);
  return {
    enabled: true,
    ...(provider !== undefined ? { provider } : {}),
    localSignIn: localRaw ?? 'hidden',
    afterSignOut: afterRaw ?? 'hold',
  };
}

/** Characters that never appear in a kept return path. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

/** One decoding layer: is this spelling a same-origin path, read literally? */
function isPlainSameOriginPath(path: string): boolean {
  if (!path.startsWith('/')) return false;
  if (path.startsWith('//')) return false;
  if (path.includes('\\')) return false;
  if (CONTROL_CHARACTER.test(path)) return false;
  return true;
}

/**
 * The return path a sign-in comes back to, or `undefined` when `raw` is not a
 * same-origin relative path and must be dropped.
 *
 * Kept only when, at every layer of percent-decoding (up to three), it starts
 * with exactly one `/`, carries no backslash and no control character (a tab or
 * a newline included), and when a URL parser resolving it against an
 * arbitrary origin stays on that origin with a path that does not start with
 * `//`. A path that does not decode cleanly is dropped too.
 */
export function keptReturnPath(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > RETURN_PATH_MAX) return undefined;
  let layer = raw;
  for (let i = 0; i < 3; i++) {
    if (!isPlainSameOriginPath(layer)) return undefined;
    let decoded: string;
    try {
      decoded = decodeURIComponent(layer);
    } catch {
      return undefined;
    }
    if (decoded === layer) break;
    layer = decoded;
  }
  if (!isPlainSameOriginPath(layer)) return undefined;
  const probe = 'https://return-path.invalid';
  try {
    const resolved = new URL(raw, probe);
    if (resolved.origin !== probe) return undefined;
    // Judge the path the parser resolved too (`/..//x` resolves to `//x`).
    if (resolved.pathname.startsWith('//')) return undefined;
  } catch {
    return undefined;
  }
  return raw;
}

/**
 * The `redirect` the sign-in page was opened with, read from the kept return
 * path (the page hands the door its own path and query), so a landing back on
 * the page (the door's own error, or the identity provider's) still knows where
 * the person was going. Carried only when it is sent once and is itself a kept
 * return path ({@link keptReturnPath}); otherwise none.
 */
export function carriedRedirect(kept: string | undefined): string | undefined {
  if (kept === undefined) return undefined;
  let values: string[];
  try {
    values = new URL(kept, 'https://return-path.invalid').searchParams.getAll('redirect');
  } catch {
    return undefined;
  }
  return values.length === 1 ? keptReturnPath(values[0]) : undefined;
}

/**
 * The parameter naming the provider a refused sign-in was started with, on
 * the sign-in page's error address (framework ADR-0166 D3). The console reads
 * it beside `error=signup_disabled`: after the person signs in another way it
 * offers to link that provider, and only on their own press (D6 T2). Same
 * name as `@object-ui/auth`'s `LINK_PROVIDER_PARAM`.
 */
export const DIRECT_SIGN_IN_LINK_PARAM = 'link';

/**
 * The Console's `/login`, with the carried `redirect`, the `error` code and
 * the provider to offer linking (`link`), when there are any.
 */
function signInPageUrl(
  host: Pick<DirectSignInHost, 'consolePageUrl'>,
  redirect: string | undefined,
  error?: string,
  link?: string,
): string {
  const params = new URLSearchParams();
  if (error !== undefined) params.set('error', error);
  if (redirect !== undefined) params.set('redirect', redirect);
  if (link !== undefined) params.set(DIRECT_SIGN_IN_LINK_PARAM, link);
  const query = params.toString();
  return `${host.consolePageUrl('/login')}${query ? `?${query}` : ''}`;
}

/** Which vendor start a provider takes. */
export type DirectSignInProvider =
  | { kind: 'oauth'; providerId: string }
  | { kind: 'sso'; providerId: string };

/** Why no provider was chosen. */
export const DIRECT_SIGN_IN_PROVIDER_MISSES = ['provider_not_found', 'no_provider', 'several_providers'] as const;
export type DirectSignInProviderMiss = (typeof DIRECT_SIGN_IN_PROVIDER_MISSES)[number];

/**
 * The provider a signed-out visit goes to.
 *
 * - Named (`provider`): an `oidcProviders` entry of that id, else a
 *   `sys_sso_provider` row of that id; neither ⇒ `provider_not_found`.
 * - Unnamed: the one candidate across `oidcProviders` and the registered
 *   `sys_sso_provider` rows; none ⇒ `no_provider`, several ⇒
 *   `several_providers`. Built-in social providers (Google, …) are never
 *   candidates: they are a person's choice on the page, not the deployment's
 *   identity provider.
 */
export function chooseDirectSignInProvider(input: {
  provider?: string;
  oauthProviderIds: readonly string[];
  ssoProviderIds: readonly string[];
}): DirectSignInProvider | { miss: DirectSignInProviderMiss } {
  const { provider, oauthProviderIds, ssoProviderIds } = input;
  if (provider !== undefined) {
    if (oauthProviderIds.includes(provider)) return { kind: 'oauth', providerId: provider };
    if (ssoProviderIds.includes(provider)) return { kind: 'sso', providerId: provider };
    return { miss: 'provider_not_found' };
  }
  const oauth = [...new Set(oauthProviderIds)];
  const sso = [...new Set(ssoProviderIds)].filter((id) => !oauth.includes(id));
  const count = oauth.length + sso.length;
  if (count === 0) return { miss: 'no_provider' };
  if (count > 1) return { miss: 'several_providers' };
  return oauth.length === 1 ? { kind: 'oauth', providerId: oauth[0] } : { kind: 'sso', providerId: sso[0] };
}

/**
 * The `sys_sso_provider` ids a choice reads: the named one alone, or up to two
 * rows (enough to tell one from several). A failed read answers none, so the
 * choice misses and nobody is redirected.
 */
export async function readSsoProviderIds(
  reader: SsoProviderReader | undefined,
  provider: string | undefined,
): Promise<string[]> {
  if (!reader || typeof reader.find !== 'function') return [];
  try {
    const rows = await reader.find(
      SSO_PROVIDER_OBJECT,
      provider !== undefined ? { where: { provider_id: provider }, limit: 1 } : { limit: 2 },
    );
    if (!Array.isArray(rows)) return [];
    return rows
      .map((row) => (row as Record<string, unknown> | undefined)?.provider_id)
      .filter((id): id is string => typeof id === 'string' && id !== '');
  } catch {
    return [];
  }
}

/** What the start door needs from its host (`AuthManager`). */
export interface DirectSignInHost {
  /** The setting in force. */
  setting: () => ResolvedDirectSignIn;
  /** The provider a visit goes to, or why none. */
  chooseProvider: () => Promise<DirectSignInProvider | { miss: DirectSignInProviderMiss }>;
  /** The deployment's canonical origin (`https://host`). */
  origin: () => string;
  /** The absolute URL of a Console page. */
  consolePageUrl: (path: string) => string;
  /** The vendor's start, as an absolute URL, for a provider kind. */
  startUrl: (kind: DirectSignInProvider['kind']) => string;
  /** Re-dispatch one request to the vendor, never back through the route table. */
  dispatch: (request: Request) => Promise<Response>;
  logger?: { warn: (message: string, meta?: Record<string, unknown>) => void; debug?: (message: string, meta?: Record<string, unknown>) => void };
}

/** Why the door did not start a sign-in: the `reason` of its one `warn` line. */
export type DirectSignInMiss = DirectSignInProviderMiss | 'start_refused' | 'rate_limited';

function startHeaders(request: Request, origin: string): Headers {
  const headers = new Headers({ 'content-type': 'application/json', origin });
  carryForwardedClientAddress(request.headers, headers);
  return headers;
}

/** The `url` of the vendor's `{ url, redirect }` answer, when it is an absolute http(s) URL. */
async function authorizationUrlOf(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as { url?: unknown } | null;
    const url = body?.url;
    if (typeof url !== 'string') return undefined;
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

function redirect(location: string, cookies: readonly string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
}

/**
 * The query a request carries, each name with every value it was sent.
 * Collected into an object with no prototype: a name like `constructor`,
 * `toString` or `__proto__` is a parameter like any other here, refused 400 as
 * unknown, never an inherited member.
 */
function queryOf(url: URL): Record<string, string[]> {
  const query: Record<string, string[]> = Object.create(null);
  for (const [name, value] of url.searchParams) (query[name] ??= []).push(value);
  return query;
}

function isDirectSignInPrompt(value: string): value is DirectSignInPrompt {
  return (DIRECT_SIGN_IN_PROMPTS as readonly string[]).includes(value);
}

/** The door's `400 VALIDATION_ERROR` body, the envelope every refusal of a request it cannot start carries. */
function validationRefusal(message: string): Response {
  return new Response(JSON.stringify({ success: false, error: { code: 'VALIDATION_ERROR', message } }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Whether the vendor's SSO start refused the forwarded `prompt` because the
 * provider is a SAML provider ({@link VENDOR_SAML_ADDITIONAL_PARAMS_REFUSAL}).
 * Read from a clone, so a start that is not this refusal is judged as before.
 */
async function isVendorSamlPromptRefusal(started: Response): Promise<boolean> {
  if (started.status !== 400) return false;
  try {
    const body = (await started.clone().json()) as { message?: unknown } | null;
    return typeof body?.message === 'string' && body.message.startsWith(VENDOR_SAML_ADDITIONAL_PARAMS_REFUSAL);
  } catch {
    return false;
  }
}

/**
 * Answer one `GET {basePath}/sign-in/direct` request.
 *
 * - An unknown query parameter, or `callbackURL`, `state` or `prompt` sent
 *   more than once ⇒ `400 VALIDATION_ERROR` (the door's closed set,
 *   {@link DIRECT_SIGN_IN_QUERY_PARAMS}); a single `state` changes nothing.
 * - `prompt` with a value other than `login` ⇒ `400 VALIDATION_ERROR`,
 *   starting nothing. `prompt=login` is handed to the vendor's start as
 *   `additionalParams.prompt`, and nothing else in the start changes; on a
 *   SAML provider, which the vendor refuses it for, ⇒ `400 VALIDATION_ERROR`
 *   ({@link DIRECT_SIGN_IN_PROMPT_SAML_REFUSAL}).
 * - Otherwise `302` to the identity provider with the vendor's state cookie,
 *   returning to the kept path ({@link keptReturnPath}) or the Console root;
 *   every failure of the sign-in lands on the Console's `/login` with `error`.
 * - No provider to start, or a start the vendor refused ⇒ `302` to the
 *   Console's `/login?error=direct_sign_in_unavailable`, and one `warn` line;
 *   a start the vendor's rate limit refused (`429`) ⇒ the same, with
 *   `error=direct_sign_in_rate_limited` and the reason `rate_limited`.
 * - Every landing on `/login`, the door's and the vendor's error return
 *   address alike, carries the page's `?redirect=` ({@link carriedRedirect}).
 *
 * The caller mounts the door only while the setting is on; a call with it off
 * answers `404 RESOURCE_NOT_FOUND` like an unmounted route.
 */
export async function runDirectSignIn(request: Request, host: DirectSignInHost): Promise<Response> {
  const setting = host.setting();
  if (!setting.enabled) {
    return new Response(JSON.stringify({ success: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'Not found' } }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }
  const url = new URL(request.url);
  const query = queryOf(url);
  // The shared sentences every route answers these two refusals with
  // (`@objectstack/rest`); the unknown name outranks the repeated one.
  const repeated = DIRECT_SIGN_IN_QUERY_PARAMS
    .map((name) => [name, query[name]?.length ?? 0] as const)
    .find(([, count]) => count > 1);
  const message = unknownQueryParamRefusalMessage(query, DIRECT_SIGN_IN_QUERY_PARAMS)
    ?? (repeated !== undefined ? repeatedQueryParamMessage(...repeated) : undefined);
  if (message !== undefined) return validationRefusal(message);
  const promptValue = query.prompt?.[0];
  if (promptValue !== undefined && !isDirectSignInPrompt(promptValue)) {
    return validationRefusal(DIRECT_SIGN_IN_PROMPT_VALUE_REFUSAL);
  }
  const prompt: DirectSignInPrompt | undefined = promptValue;

  const requested = url.searchParams.get('callbackURL');
  const kept = keptReturnPath(requested);
  // Every landing on the sign-in page keeps the page's own `?redirect=`.
  const redirectTo = carriedRedirect(kept);

  const unavailable = (reason: DirectSignInMiss, providerId?: string): Response => {
    const text = `[auth] Direct sign-in not started: ${reason}. The sign-in page is shown instead.`;
    const meta = { entry: 'direct_sign_in', reason, ...(providerId ? { providerId } : {}) };
    if (host.logger) host.logger.warn(text, meta);
    else console.warn(text, meta);
    const code = reason === 'rate_limited' ? DIRECT_SIGN_IN_RATE_LIMITED : DIRECT_SIGN_IN_UNAVAILABLE;
    return redirect(signInPageUrl(host, redirectTo, code));
  };

  let chosen: DirectSignInProvider | { miss: DirectSignInProviderMiss };
  try {
    chosen = await host.chooseProvider();
  } catch {
    return unavailable('start_refused');
  }
  if ('miss' in chosen) return unavailable(chosen.miss);

  if (requested !== null && kept === undefined) {
    host.logger?.debug?.('[auth] Direct sign-in: the return path is not a same-origin path and was dropped.', {
      entry: 'direct_sign_in',
    });
  }
  const origin = host.origin();
  const callbackURL = kept !== undefined ? `${origin}${kept}` : host.consolePageUrl('/');
  // Defence in depth: whatever was kept, the sign-in returns to this origin.
  if (new URL(callbackURL).origin !== new URL(origin).origin) return unavailable('start_refused');
  // ADR-0166 D3 — a social / generic-OAuth start names its provider on the
  // error address, so a sign-in the vendor refuses (`signup_disabled`: no
  // account is linked to that identity and sign-up through it is off) lands
  // on a page that can offer to link it once the person signs in another way.
  // An SSO row is not linked through `/link-social`, so it names nothing.
  const errorCallbackURL = signInPageUrl(
    host,
    redirectTo,
    undefined,
    chosen.kind === 'oauth' ? chosen.providerId : undefined,
  );

  // `prompt` is the one thing a caller adds to the start; nothing else moves.
  const forwarded = prompt !== undefined ? { additionalParams: { prompt } } : {};
  const body = chosen.kind === 'oauth'
    ? { provider: chosen.providerId, callbackURL, errorCallbackURL, disableRedirect: true, ...forwarded }
    : { providerId: chosen.providerId, callbackURL, errorCallbackURL, ...forwarded };
  let started: Response;
  try {
    started = await host.dispatch(
      new Request(host.startUrl(chosen.kind), {
        method: 'POST',
        headers: startHeaders(request, new URL(origin).origin),
        body: JSON.stringify(body),
      }),
    );
  } catch {
    return unavailable('start_refused', chosen.providerId);
  }
  // The vendor's sign-in limiter counts each start against the caller's
  // address; a refusal there is load, not configuration, and is said so.
  if (started.status === 429) return unavailable('rate_limited', chosen.providerId);
  if (prompt !== undefined && chosen.kind === 'sso' && await isVendorSamlPromptRefusal(started)) {
    return validationRefusal(DIRECT_SIGN_IN_PROMPT_SAML_REFUSAL);
  }
  const location = started.status === 200 ? await authorizationUrlOf(started) : undefined;
  if (!location) return unavailable('start_refused', chosen.providerId);
  return redirect(location, started.headers.getSetCookie?.() ?? []);
}

/**
 * Whether a request is a browser's navigation to the start door
 * (`GET {basePath}/sign-in/direct`), the one auth request the IP allow-list
 * answers with a landing instead of a JSON body ({@link directSignInNetworkRefusal}).
 */
export function isDirectSignInDoorNavigation(method: string, path: string, basePath: string): boolean {
  return method.toUpperCase() === 'GET' && path === `${basePath}${DIRECT_SIGN_IN_PATH}`;
}

/**
 * The answer the IP allow-list gives a client it refused at the start door:
 * `302` to the Console's `/login?error=IP_NOT_ALLOWED`, carrying the page's
 * `?redirect=` like every other landing ({@link carriedRedirect}), instead of
 * the raw `403 IP_NOT_ALLOWED` body a top-level navigation would show.
 *
 * The refusal stands: nothing is started, no provider is read and nothing
 * reaches the door. The page reads the code, holds (an `error` on the URL),
 * and says the network is not allowed; every sign-in door it offers is judged
 * by the allow-list as before. Only the query's `callbackURL` is read, and a
 * query the door would refuse `400` still lands here: the client is refused
 * either way, and the network refusal is the one that tells it why.
 */
export function directSignInNetworkRefusal(requestUrl: string, consolePageUrl: (path: string) => string): Response {
  let redirectTo: string | undefined;
  try {
    const values = new URL(requestUrl).searchParams.getAll('callbackURL');
    redirectTo = values.length === 1 ? carriedRedirect(keptReturnPath(values[0])) : undefined;
  } catch {
    redirectTo = undefined;
  }
  return redirect(signInPageUrl({ consolePageUrl }, redirectTo, DIRECT_SIGN_IN_NETWORK_REFUSED));
}
