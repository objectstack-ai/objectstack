/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createAuthClient as createBetterAuthClient, parseJSON } from 'better-auth/client';
import { organizationClient, twoFactorClient } from 'better-auth/client/plugins';
import type {
  AuthClient, AuthClientConfig, AuthUser, AuthClientSession, SignInCredentials, SignUpData,
  AuthOrganization, AuthOrganizationMember, AuthInvitation, AuthInvitationPreview, AuthInvitationOneStepInput, AuthInvitationOneStepOutcome, AuthPublicConfig,
  SignInWithProviderOptions, SignOutOptions, SignInTwoFactorCodeKind, TwoFactorChallenge, TwoFactorMethod,
} from './types.js';
import { AUTH_INVITATION_STATUSES, isAuthInvitationStatus } from './invitation-status.js';
import { clearSignOutRoundTrip, markSignOutReturnTo, markSignOutRoundTrip } from './signOutRoundTrip.js';
import { linkedAccountsMethods } from './linkedAccounts.js';
import { takeEarlyBootRead } from './earlyBootReads.js';
import { isApiPath, stateConsoleLanguage } from './consoleLanguageHeader.js';

const TOKEN_STORAGE_KEY = 'auth-session-token';

/**
 * Simple token storage backed by localStorage.
 * Falls back to in-memory storage when localStorage is unavailable (SSR, tests).
 *
 * ## Rotation notifications (objectui#4467)
 *
 * `subscribeRotation` fires when a token WE ALREADY HELD is replaced by a
 * different one — i.e. the server rotated the session under a request nobody
 * was watching. That is the only case with no owner: sign-in, sign-up and
 * sign-out all set/clear this storage from `AuthProvider`, which updates its
 * own identity state in the same breath, so those transitions deliberately
 * stay silent (first store: no notify; `clear()`: no notify; re-storing the
 * same value, as `getSession` does on every boot: no notify).
 *
 * A rotation with no owner is exactly what impersonation produces — the
 * console POSTs `/auth/admin/impersonate-user` through a generic metadata
 * action, the server hands back a NEW session token in `set-auth-token`, and
 * nothing in that code path knows the identity just changed. See
 * `AuthProvider`'s subscription and `__tests__/impersonation-lane-4467.test.tsx`.
 */
export const TokenStorage = {
  _memoryToken: null as string | null,
  _rotationListeners: new Set<() => void>(),

  get(): string | null {
    try {
      if (typeof localStorage !== 'undefined') {
        return localStorage.getItem(TOKEN_STORAGE_KEY);
      }
    } catch { /* SSR / test */ }
    return this._memoryToken;
  },

  set(token: string): void {
    const previous = this.get();
    this._memoryToken = token;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(TOKEN_STORAGE_KEY, token);
      }
    } catch { /* SSR / test */ }
    // Rotation = a token we were already using got replaced. See the header.
    if (previous && previous !== token) {
      for (const listener of [...this._rotationListeners]) {
        try {
          listener();
        } catch { /* a listener must never break the write that triggered it */ }
      }
    }
  },

  clear(): void {
    this._memoryToken = null;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    } catch { /* SSR / test */ }
  },

  /**
   * Observe session-token ROTATIONS (see the header for what does and does not
   * count as one). Returns an unsubscribe function.
   */
  subscribeRotation(listener: () => void): () => void {
    this._rotationListeners.add(listener);
    return () => {
      this._rotationListeners.delete(listener);
    };
  },
};

/**
 * Better-auth client error shape: a human message plus an HTTP status and an
 * optional machine-readable `code` (e.g. `INVALID_EMAIL_OR_PASSWORD`). The rest
 * of the JSON body rides along (better-fetch spreads it), which is where
 * `dependents` and `userMessage` arrive from.
 */
interface BetterAuthErrorLike {
  message?: string;
  status?: number;
  code?: string;
  dependents?: unknown;
  userMessage?: unknown;
  details?: unknown;
  organizationId?: unknown;
  organizationName?: unknown;
  organizationSlug?: unknown;
  /** The ADR-0112 envelope's `error` object, when the body is `{ success: false, error }`. */
  error?: unknown;
}

/**
 * One table a refused delete names: plugin-auth's 409 `DELETE_RESTRICTED`
 * body lists `dependents: [{ object, count }]`, `count` absent where the
 * server withholds it.
 */
interface AuthErrorDependent {
  object: string;
  count?: number;
}

/** The thrown value of every auth-client rejection that goes through {@link toAuthError}. */
type AuthClientError = Error & {
  code?: string;
  status?: number;
  dependents?: AuthErrorDependent[];
  userMessage?: string;
  details?: Record<string, unknown>;
  /**
   * The organization a refusal names, from plugin-auth's flat body: the 409
   * `INVITATION_ALREADY_ACCEPTED` of `get-invitation` names the organization
   * the recipient already joined, so the console can welcome them by name and
   * open it. Strings only; a non-string value is not carried.
   */
  organizationId?: string;
  organizationName?: string;
  organizationSlug?: string;
};

/**
 * The `dependents` list in the shape the server declares, or `undefined` when
 * the body carries none: an entry without a non-empty `object` is dropped, as
 * plugin-auth's `wireDependents` drops it on the server side of the same list,
 * and a `count` that is not a non-negative integer is left out.
 */
function readDependents(raw: unknown): AuthErrorDependent[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: AuthErrorDependent[] = [];
  for (const entry of raw) {
    const object = (entry as { object?: unknown } | null)?.object;
    if (typeof object !== 'string' || object === '') continue;
    const count = (entry as { count?: unknown }).count;
    out.push(typeof count === 'number' && Number.isInteger(count) && count >= 0 ? { object, count } : { object });
  }
  return out.length > 0 ? out : undefined;
}

/** The organization fields a refusal's flat body may name, carried as sent. */
const REFUSAL_ORGANIZATION_KEYS = ['organizationId', 'organizationName', 'organizationSlug'] as const;

/**
 * Build an `Error` from a better-auth client error, preserving the machine
 * `code` on the thrown Error so callers (LoginForm/RegisterForm, and every
 * organization screen) can map it to a localized message instead of surfacing
 * the raw English server text. Falls back to the server message, then
 * `fallbackMessage`, then the HTTP status.
 *
 * ## Why every organization route now comes through here (objectui#4474)
 *
 * This helper existed for sign-in/sign-up only. Every `organization.*` method
 * below threw `new Error(error.message ?? '…')` directly and therefore **dropped
 * `code` at the boundary** — so a console screen holding the rejection had the
 * English sentence and nothing else to key on. That is what forced the
 * organization UI to echo better-auth's English verbatim in a zh session: the
 * only remaining way to localize it would have been matching the English text,
 * which binds the console to a third party's copy-editing and breaks silently
 * the day they reword a sentence.
 *
 * The repair belongs HERE rather than at the console call sites: the code is
 * produced at this boundary, and a consumer cannot recover information the
 * producer discarded. `message` is unchanged for every caller — this only stops
 * throwing away the half of the pair that was already being computed.
 * `packages/auth/src/__tests__/org-error-code-4474.test.ts` pins both halves.
 *
 * ## The structured half of a refusal survives too (objectstack#32648)
 *
 * The same reasoning covers the rest of the body. An organization delete the
 * server refuses because the organization still owns records answers 409
 * `DELETE_RESTRICTED` with `dependents: [{ object, count }]`; the console
 * renders that list itself, by object label, so it is carried on the thrown
 * error ({@link readDependents}). So is `userMessage`, the producer-marked
 * user-facing sentence of the error envelope, when the server sends one.
 *
 * ## And so is `details` (objectstack#32432)
 *
 * One code can name more than one cause. plugin-auth answers a password
 * sign-in by an account its identity provider deactivated through SCIM with
 * better-auth's own `403 BANNED_USER` and adds `details: { cause:
 * 'scim_deactivated' }`; an administrator's ban answers the same code with no
 * `details`. The server's instruction to clients is to branch on `code` and
 * `details.cause`, never on the message, so the body's `details` object is
 * carried on the thrown error as the server sent it. A `details` that is not a
 * plain object is not carried.
 *
 * ## And so is the HTTP `status` (objectstack#33650)
 *
 * Not every refusal carries a code. better-auth 1.7.12's `GET
 * /organization/get-invitation` answers an unknown, used, expired or revoked
 * invitation with a 400 whose body is `{ message: "Invitation not found!" }`
 * and nothing else, while every other 400 on that route names its code. The
 * console can tell that answer apart only by the route it called, the status
 * and the absence of a code, never by the English sentence, so the status is
 * carried as well. The two-factor and invitation-preview errors in this file
 * already carry theirs.
 *
 * ## And the ADR-0112 envelope is read too (objectstack#34171)
 *
 * Not every refusal on these routes is better-auth's own flat body. A door
 * the runtime answers before better-auth runs answers in the platform's
 * ADR-0112 envelope, `{ success: false, error: { code, message, details } }`:
 * a cloud-managed runtime's 409 `RESOURCE_CONFLICT` on the password doors is
 * one (plugin-auth `cloudManagedRefusal`, and the hosted relay in front of
 * it). better-fetch spreads that body too, so its half arrives nested under
 * `error.error`. Each of `code`, `message`, `details` and `userMessage` is
 * read from the flat body first and from the envelope's `error` only when the
 * flat body has none, so a better-auth refusal answers exactly as before. Read
 * at the top level only, the envelope's code was dropped and the page drew
 * `Auth request failed with status 409` in every language.
 *
 * ## And the organization a refusal names (objectstack#40719)
 *
 * plugin-auth answers a signed-in recipient who reopens an invitation they
 * already accepted with `409 INVITATION_ALREADY_ACCEPTED` and the joined
 * organization's `organizationId`, `organizationName` and `organizationSlug`
 * in the flat body. The console welcomes them to that organization by name
 * and opens it, so the three are carried on the thrown error, strings only.
 */
function toAuthError(
  error: BetterAuthErrorLike,
  fallbackMessage?: string,
): AuthClientError {
  const envelope: BetterAuthErrorLike = isPlainObject(error.error) ? (error.error as BetterAuthErrorLike) : {};
  const message = error.message ?? stringOrUndefined(envelope.message);
  const code = error.code || stringOrUndefined(envelope.code);
  const userMessage = error.userMessage ?? envelope.userMessage;
  const details = error.details ?? envelope.details;
  const err = new Error(
    message ?? fallbackMessage ?? `Auth request failed with status ${error.status}`,
  ) as AuthClientError;
  if (code) err.code = code;
  if (typeof error.status === 'number') err.status = error.status;
  const dependents = readDependents(error.dependents);
  if (dependents) err.dependents = dependents;
  if (typeof userMessage === 'string' && userMessage.trim()) err.userMessage = userMessage;
  if (isPlainObject(details)) err.details = details;
  for (const key of REFUSAL_ORGANIZATION_KEYS) {
    const value = error[key];
    if (typeof value === 'string' && value) err[key] = value;
  }
  return err;
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The error half of a better-auth `twoFactor.*` answer. */
type TwoFactorWireError = { message?: string; status?: number; code?: string };

/**
 * The error an enrollment call (`enrollTotp`, `verifyTotp`) rejects with: the
 * server's `message` (`WHAT (STATUS)` when it sent none), plus the machine
 * `code` and the HTTP `status`, so the console can say in the user's language
 * what happened instead of echoing English text. A `404` is the answer that
 * matters most: the `/two-factor/*` endpoints are mounted only while two-factor
 * is on for the deployment, so it means enrollment does not exist there, not
 * that the request was wrong.
 */
function twoFactorEnrollError(
  error: TwoFactorWireError,
  what: string,
): Error & { code?: string; status?: number } {
  const err = new Error(error.message ?? `${what} (${error.status ?? '?'})`) as Error & {
    code?: string;
    status?: number;
  };
  if (error.code) err.code = error.code;
  if (typeof error.status === 'number') err.status = error.status;
  return err;
}

/**
 * The wire boundary for invitations (objectui#3879).
 *
 * better-auth's client hands these routes back as `any`, so `as AuthInvitation`
 * was a claim nothing checked — and with `status` narrowed to a closed union,
 * an unchecked cast would make that union a comment again the day a backend
 * stored a fifth value. This is the ONE place the claim is verified.
 *
 * It fails LOUDLY, naming the offending value, rather than degrading: a status
 * outside better-auth's own `InvitationStatus` is a producer defect, and the
 * alternatives all hide it — a neutral badge label renders it as UI copy in ten
 * packs (the objectui#3879 symptom), and dropping the row deletes an invitation
 * from an administrative ledger without saying so. Both call paths already
 * render a rejection with a retry (`InvitationsPage`, `AcceptInvitationPage`),
 * so the throw lands on a designed surface; `resolveOrgErrorMessage` shows the
 * sentence verbatim, which is that module's own stated preference over
 * swallowing an error.
 */
function asAuthInvitation(raw: unknown, method: string): AuthInvitation {
  const status = (raw as { status?: unknown } | null | undefined)?.status;
  if (!isAuthInvitationStatus(status)) {
    throw new Error(
      `${method}: unexpected invitation status ${JSON.stringify(status)} — ` +
        `expected one of ${AUTH_INVITATION_STATUSES.join(' | ')}`,
    );
  }
  return raw as AuthInvitation;
}

/**
 * The `error.code` of the invitation-preview door's one not-found body
 * (`INVITATION_PREVIEW_NOT_FOUND` in objectstack `plugin-auth`
 * `invitation-preview.ts`). A 404 without it did not come from the door.
 */
const INVITATION_PREVIEW_NOT_FOUND_CODE = 'RESOURCE_NOT_FOUND';

/**
 * The boundary for the signed-out invitation preview's success body,
 * `{ success: true, data: { organizationName, inviterName, email } }`
 * (objectstack `plugin-auth` `invitation-preview.ts`). Anything else is a
 * producer defect and fails loudly, naming the method — the page that asked
 * treats a rejection as "no preview" and keeps its generic copy, so a wrong
 * shape never reaches the screen as a half-filled sentence.
 */
function asAuthInvitationPreview(raw: unknown): AuthInvitationPreview {
  const body = raw as { success?: unknown; data?: Record<string, unknown> } | null | undefined;
  const data = body?.success === true ? body.data : undefined;
  if (
    !data ||
    typeof data.organizationName !== 'string' ||
    !(data.inviterName === null || typeof data.inviterName === 'string') ||
    typeof data.email !== 'string'
  ) {
    throw new Error('getInvitationPreview: unexpected response body');
  }
  return {
    organizationName: data.organizationName,
    inviterName: data.inviterName as string | null,
    email: data.email,
  };
}

/** Same boundary, per row, for the list-returning invitation routes. */
function asAuthInvitations(raw: unknown, method: string): AuthInvitation[] {
  const rows = Array.isArray(raw) ? (raw as unknown[]) : [];
  return rows.map((row) => asAuthInvitation(row, method));
}

/**
 * Resolve a baseURL (which may be relative or absolute) into the
 * `{ origin, basePath }` pair required by the better-auth client.
 *
 * - Absolute URLs (e.g. `http://localhost:3000/api/auth`) are split into origin + pathname.
 * - Relative paths (e.g. `/api/v1/auth`) use `window.location.origin` in
 *   browser environments, falling back to `http://localhost` elsewhere.
 */
function resolveAuthURL(baseURL: string): { origin: string; basePath: string } {
  try {
    const url = new URL(baseURL);
    return { origin: url.origin, basePath: url.pathname.replace(/\/$/, '') };
  } catch {
    // Relative URL – resolve against the current origin when available
    const origin = getWindowOrigin() ?? 'http://localhost';
    return { origin, basePath: baseURL.replace(/\/$/, '') };
  }
}

/** Safely read window.location.origin when available (browser environments). */
function getWindowOrigin(): string | undefined {
  try {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
  } catch {
    // window may be defined but accessing location can throw in some SSR environments
  }
  return undefined;
}

/**
 * Resolve one of the SPA's own routes as a path the server can send the
 * browser back to — including the SPA basename when mounted under a subpath
 * (e.g. `/_console/reset-password`, `/_console/login`). Its callers:
 *
 *   - password-reset emails carry it as `?callbackURL=<value>`; better-auth
 *     sends users to `<value>?token=…` after verifying the token.
 *   - sign-out sends it as `callbackURL`; better-auth turns it into the
 *     provider's `post_logout_redirect_uri`, where the identity provider
 *     sends the browser once it has ended its own session. The root (`/`) is
 *     where the direct sign-in door lands a person it signed in.
 *
 * Resolution order:
 *   1. `<base href="…">` in the document head (matches how Console &
 *      Account derive React Router's basename) — preferred since it
 *      tracks whatever path the host SPA is served from.
 *   2. `route` as given — sensible default for a SPA at the origin root.
 */
function resolveSpaRoute(route: '/' | '/reset-password' | '/login'): string {
  try {
    if (typeof document !== 'undefined') {
      const baseEl = document.querySelector('base');
      const href = baseEl?.getAttribute('href');
      if (href) {
        const url = new URL(href, getWindowOrigin() ?? 'http://localhost');
        const path = url.pathname.replace(/\/$/, '');
        return `${path}${route}`;
      }
    }
  } catch {
    // ignore — fall through to default
  }
  return route;
}

/**
 * The provider-logout URL a sign-out answer asks the browser to follow, or
 * `null` when there is none to follow.
 *
 * better-auth's `POST /sign-out` answers `{ success: true }` alone when the
 * user has no account linked through a provider that can end its own session.
 * For one that can (an OIDC provider with an `end_session_endpoint`, e.g. a
 * hosted environment signed in through ObjectOS Cloud), it answers
 * `{ success: true, url, redirect: true }`, where `url` is that endpoint with
 * the `id_token_hint`. Only an absolute `http:` / `https:` URL is followed:
 * the answer decides where the whole window goes, so a `javascript:` or
 * `data:` URL, or anything that does not parse, is dropped.
 */
function providerLogoutURL(data: { url?: unknown; redirect?: unknown } | null | undefined): string | null {
  if (data?.redirect !== true || typeof data.url !== 'string') return null;
  try {
    const { protocol } = new URL(data.url);
    return protocol === 'http:' || protocol === 'https:' ? data.url : null;
  } catch {
    return null;
  }
}

/**
 * Clients whose last `getSession()` answered `null` without the server having
 * said there is no session: the request failed in transport or the server
 * answered with an error other than 401. `getSession()` still answers `null`
 * there (the tab reads as signed out for now), but that answer is not a
 * sign-out, and what this browser holds for its user must not be cleared on
 * it. Read through {@link sessionReadWasInconclusive}.
 */
const inconclusiveSessionReads = new WeakSet<AuthClient>();

/**
 * Of those, the ones the server did not judge at all: a transport error, no
 * answer in time, a page in place of JSON, or a status {@link isServerFault} names. Asking again can
 * still find the session (see `bootSession.ts`).
 */
const unjudgedSessionReads = new WeakSet<AuthClient>();

/**
 * A status by which the server says it could not answer now. The console's
 * pre-React check spells it again (`apps/console/src/lib/auth-preflight.ts`).
 */
function isServerFault(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

/**
 * Whether `client`'s last `getSession()` answered `null` without the server
 * saying "no session". `false` for any client this module did not build: for
 * an injected client, `null` is its own statement that there is no session.
 */
export function sessionReadWasInconclusive(client: AuthClient): boolean {
  return inconclusiveSessionReads.has(client);
}

/**
 * Whether `client`'s last `getSession()` answered `null` because the server
 * could not answer, so the stored token is still unjudged. `false` for any
 * client this module did not build.
 */
export function sessionReadWasUnjudged(client: AuthClient): boolean {
  return unjudgedSessionReads.has(client);
}

/**
 * `client.getSession()`, given up when `signal` aborts. Only a client this
 * module built listens to the signal; any other is asked as it always was.
 */
export function getSessionWithin(client: AuthClient, signal: AbortSignal): ReturnType<AuthClient['getSession']> {
  return (client as { getSession: (signal?: AbortSignal) => ReturnType<AuthClient['getSession']> }).getSession(signal);
}

/**
 * The slot the console's pre-React auth preflight (`apps/console/src/lib/
 * auth-preflight.ts`) leaves its `get-session` answer in: the auth URL it
 * asked, the token it sent and the body as JSON text. With a stored Bearer the
 * slot is written only for a valid one; with none (`token: null`) it carries
 * the cookie session's answer, a signed-out one included (objectstack#35455).
 * The preflight runs before any bundle chunk that could import this package,
 * so the slot is spelled by hand on both sides; the console's
 * `sessionBootDedup.test.tsx` runs the preflight against this reader.
 */
const PREFLIGHT_SESSION_KEY = Symbol.for('objectui.authPreflightSession');

interface PreflightSessionSlot {
  authUrl: string;
  token: string | null;
  body: string;
  taken?: boolean;
}

/**
 * A `get-session` answer handed on by the preflight: the session, or — only
 * for the cookie session's question — the server's word that there is none.
 */
export type PreflightSessionAnswer =
  | { user: AuthUser; session: AuthClientSession }
  | { user: null; session: null };

/**
 * Take the preflight's `get-session` answer, once per page load (objectui#12808).
 *
 * Returns it only when it answers what the caller would ask: the same auth URL,
 * and the Bearer still stored is the one the preflight asked with — or, for the
 * cookie session's question, still none (objectstack#35455). Parsed exactly as
 * `getSession()` parses the wire body, with the same token sync. A body naming
 * no user is a signed-out answer only for the cookie question: with a Bearer,
 * the preflight hands on valid sessions alone. Anything else, or a second call,
 * returns `null` and the caller asks the server as before.
 */
export function takePreflightSession(authUrl: string): PreflightSessionAnswer | null {
  const holder = globalThis as unknown as Record<symbol, PreflightSessionSlot | undefined>;
  const slot = holder[PREFLIGHT_SESSION_KEY];
  if (!slot || slot.taken) return null;
  slot.taken = true;
  if (slot.authUrl !== authUrl || (slot.token || null) !== (TokenStorage.get() || null)) return null;
  type Payload = { user?: AuthUser | null; session?: AuthClientSession | null } | null;
  let payload: Payload;
  try {
    payload = parseJSON(slot.body, { strict: false }) as Payload;
  } catch {
    return null;
  }
  if (!payload?.user) return slot.token === null ? { user: null, session: null } : null;
  if (!payload.session) return null;
  if (payload.session.token) TokenStorage.set(payload.session.token);
  return { user: payload.user, session: payload.session };
}

/**
 * Create a fetch wrapper that injects Bearer token from localStorage, states
 * the console's language (`stateConsoleLanguage`), and captures updated tokens from the `set-auth-token` response header
 * (provided by better-auth's server-side bearer plugin).
 */
function createBearerFetch(baseFetch?: typeof fetch): typeof fetch {
  const fetchImpl = baseFetch || globalThis.fetch.bind(globalThis);
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    const token = TokenStorage.get();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    // Only inject Bearer token for API paths to avoid triggering CORS preflight
    // on public endpoints like /.well-known/objectstack
    if (token && isApiPath(url)) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    // The server words a refused sign-in, password change or invitation in this
    // language (objectstack#45074).
    stateConsoleLanguage(headers, url);
    // A boot read `index.html` already asked, the same question to the header,
    // is adopted instead of asked again (objectstack#41808); `earlyBootReads.ts`
    // holds the rules, and the rotation capture below still reads it.
    const early = typeof Request !== 'undefined' && input instanceof Request ? null : takeEarlyBootRead(url, init, headers);
    const response = (early && (await early)) || (await fetchImpl(input, { ...init, headers }));
    // Capture rotated tokens from the bearer plugin's response header
    const newToken = response.headers.get('set-auth-token');
    if (newToken) {
      TokenStorage.set(newToken);
    }
    return response;
  };
}

/**
 * Create an auth client instance backed by the official better-auth client.
 *
 * Uses Bearer token authentication: tokens are stored in localStorage and
 * sent via `Authorization: Bearer <token>` header on every request. This
 * works across origins (no cookie dependency) and is compatible with mobile
 * clients.
 *
 * Requires the server to have the better-auth `bearer()` plugin enabled.
 *
 * @example
 * ```ts
 * const authClient = createAuthClient({ baseURL: '/api/v1/auth' });
 * const result = await authClient.signIn({ email, password });
 * if (result.twoFactor) {
 *   // ask for the code, then: await authClient.verifySignInTwoFactor(code, 'totp');
 * }
 * ```
 */
export function createAuthClient(config: AuthClientConfig): AuthClient {
  const { baseURL, fetchFn } = config;
  const { origin, basePath } = resolveAuthURL(baseURL);

  const bearerFetch = createBearerFetch(fetchFn);

  const betterAuth = createBetterAuthClient({
    baseURL: origin,
    basePath,
    disableDefaultFetchPlugins: true,
    fetchOptions: { customFetchImpl: bearerFetch },
    plugins: [organizationClient(), twoFactorClient()],
  });

  // The better-auth client exposes methods whose TS return types are narrower
  // than the runtime JSON the server actually sends (e.g. `session` on signIn).
  // We deliberately cast through `unknown` to bridge from better-auth types
  // to the ObjectUI AuthClient contract.

  /**
   * objectstack#29105 — the one reader of better-auth's two-factor challenge.
   * For an account with two-factor sign-in on, the `twoFactor()` plugin's
   * after-hook deletes the session the credential step made,
   * holds the pending sign-in in a signed `two_factor` cookie and answers
   * `{ twoFactorRedirect: true, twoFactorMethods }`. The same answer still
   * carries `set-auth-token` naming the DELETED session (measured: it
   * resolves to no session), which `bearerFetch` has just stored; it is
   * dropped here, because no credential exists until the code is verified.
   * Answers the challenge, or `null` when the answer is not one.
   */
  function readTwoFactorChallenge(data: unknown): TwoFactorChallenge | null {
    const challenge = data as { twoFactorRedirect?: boolean; twoFactorMethods?: unknown } | null | undefined;
    if (challenge?.twoFactorRedirect !== true) return null;
    TokenStorage.clear();
    const methods = Array.isArray(challenge.twoFactorMethods)
      ? challenge.twoFactorMethods.filter(
          (m): m is TwoFactorMethod => m === 'totp' || m === 'otp',
        )
      : [];
    return { methods };
  }

  /**
   * POST one of the phoneNumber plugin's endpoints (framework#2780) and
   * return the parsed JSON. Throws an Error carrying the better-auth `code`
   * and HTTP `status` so the forms can special-case the per-number cooldown
   * (429 TOO_MANY_REQUESTS) with an honest "retry in Ns" message.
   */
  async function postPhoneNumberEndpoint(
    path: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const response = await bearerFetch(`${origin}${basePath}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown> & {
      message?: string;
      code?: string;
    };
    if (!response.ok) {
      // `toAuthError` keeps the refusal's code, status and `details` (its cause).
      throw toAuthError({ ...payload, status: response.status });
    }
    return payload ?? {};
  }

  /**
   * Fetch `GET {authUrl}/config` once, with a per-attempt timeout so a
   * request that HANGS (a freshly provisioned environment whose kernel is
   * still cold-starting) converts into a retryable failure instead of
   * stalling the login page forever.
   */
  async function fetchConfigAttempt(timeoutMs: number): Promise<AuthPublicConfig> {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      const url = `${origin}${basePath}/config`;
      const response = await bearerFetch(url, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!response.ok) {
        throw new Error(`Failed to load auth config (status ${response.status})`);
      }
      const body = (await response.json()) as
        | { success?: boolean; data?: AuthPublicConfig; error?: { message?: string } }
        | AuthPublicConfig;
      // Server wraps the payload as `{ success, data }`; tolerate both shapes.
      if (body && typeof body === 'object' && 'data' in body && body.data) {
        return body.data as AuthPublicConfig;
      }
      return body as AuthPublicConfig;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  // Single-flight + cache the success so the login page's multiple consumers
  // (LoginForm, SocialSignInButtons, RegisterForm) share ONE request instead
  // of three. Failures RETRY with a short backoff before rejecting — a
  // first-load failure used to render the page without its SSO buttons, which
  // strands SSO-only users on a password wall they have no password for
  // (#2625). A final failure clears the cache so the next caller starts a
  // fresh cycle.
  //
  // The config is NOT static per server boot: an administrator changes the
  // sign-in doors from the settings page (email and password, the Google
  // provider) and the server answers the new set at once. So the cache lives
  // for one signed-in stretch only — `forgetConfig()` runs whenever this tab
  // is left without a session (sign-out, or a session read that finds none),
  // and the sign-in page that follows reads the doors the server has now
  // instead of the ones it had when the tab was opened.
  const CONFIG_RETRY_DELAYS_MS = [500, 1500, 3500];
  const CONFIG_ATTEMPT_TIMEOUT_MS = 8_000;
  let configPromise: Promise<AuthPublicConfig> | null = null;
  const forgetConfig = () => {
    configPromise = null;
  };

  async function loadConfigWithRetry(): Promise<AuthPublicConfig> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= CONFIG_RETRY_DELAYS_MS.length; attempt++) {
      try {
        return await fetchConfigAttempt(CONFIG_ATTEMPT_TIMEOUT_MS);
      } catch (err) {
        lastError = err;
        if (attempt < CONFIG_RETRY_DELAYS_MS.length) {
          await new Promise((resolve) => setTimeout(resolve, CONFIG_RETRY_DELAYS_MS[attempt]));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  /** How long sign-out waits for `/auth/config` when this tab holds none: one attempt, never the retry ladder. */
  const SIGN_OUT_CONFIG_TIMEOUT_MS = 3_000;

  /**
   * Where the identity provider sends the browser back after an explicit
   * sign-out: the start door `{basePath}/sign-in/direct` when the deployment
   * serves `afterSignOut: 'identity-provider'` and `directSignIn: true` (the
   * door is mounted and can start), otherwise `loginPath`, the sign-in page
   * (the `hold` ruling). The door starts a fresh sign-in with no cookie, and
   * the provider has just ended its session, so the person meets the
   * provider's own sign-in page; the door never sends the browser back to
   * itself. Read from the config this tab holds; with none, one bounded
   * attempt. A config that cannot be read keeps `loginPath`.
   */
  async function signOutReturn(loginPath: string): Promise<string> {
    let config: AuthPublicConfig | null;
    try {
      config = configPromise ? await configPromise : await fetchConfigAttempt(SIGN_OUT_CONFIG_TIMEOUT_MS);
    } catch {
      config = null;
    }
    const features = config?.features;
    return features?.directSignIn === true && features.afterSignOut === 'identity-provider'
      ? `${basePath}/sign-in/direct`
      : loginPath;
  }

  const client: AuthClient = {
    async signIn(credentials: SignInCredentials) {
      const { data, error } = await betterAuth.signIn.email({
        email: credentials.email,
        password: credentials.password,
      });
      if (error) {
        throw toAuthError(error);
      }
      // objectstack#29105 — two-factor sign-in on: the caller asks for the code.
      const twoFactor = readTwoFactorChallenge(data);
      if (twoFactor) return { twoFactor };
      const payload = data as unknown as { user: AuthUser; token?: string | null; session?: AuthClientSession };
      // Persist token for cross-origin session persistence
      if (payload.session?.token) {
        TokenStorage.set(payload.session.token);
      }
      // `/sign-in/email` answers a flat `token` and no `session`. The caller
      // needs it to know which session it holds (objectstack#46346);
      // `set-auth-token` already stored its signed spelling.
      const session = payload.session ?? ({ token: payload.token } as AuthClientSession);
      return { user: payload.user, session };
    },

    async verifySignInTwoFactor(code: string, kind: SignInTwoFactorCodeKind) {
      // The sign-in lane of better-auth's `/two-factor/verify-totp` and
      // `/two-factor/verify-backup-code`: with no session on the request, the
      // server finds the pending sign-in through its `two_factor` cookie,
      // creates the session and answers `{ token, user }`. A wrong code keeps
      // the challenge (INVALID_CODE / INVALID_BACKUP_CODE); a spent or expired
      // one does not (TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE /
      // INVALID_TWO_FACTOR_COOKIE). `toAuthError` keeps that `code`.
      type VerifyFn = (opts: { code: string }) =>
        Promise<{ data?: { token?: string; user?: AuthUser } | null; error?: BetterAuthErrorLike | null }>;
      const tf = (betterAuth as unknown as {
        twoFactor?: { verifyTotp?: VerifyFn; verifyBackupCode?: VerifyFn };
      }).twoFactor;
      const verify = kind === 'backup-code' ? tf?.verifyBackupCode : tf?.verifyTotp;
      if (typeof verify !== 'function') {
        throw new Error('two-factor sign-in is not available on this auth backend');
      }
      const { data, error } = await verify({ code });
      if (error) throw toAuthError(error);
      const token = typeof data?.token === 'string' ? data.token : undefined;
      const user = data?.user;
      if (!token || !user) {
        throw new Error('The server did not complete the two-factor sign-in.');
      }
      // `set-auth-token` already stored it through `bearerFetch`; storing the
      // body's token too keeps this path independent of header exposure.
      TokenStorage.set(token);
      return { user, session: { token } as AuthClientSession };
    },

    async signUp(signUpData: SignUpData) {
      const { data, error } = await betterAuth.signUp.email({
        email: signUpData.email,
        password: signUpData.password,
        name: signUpData.name,
        // objectui#10893 — the verification mail's link lands here. Without
        // it better-auth writes `callbackURL=/`, and an invitee who registers
        // from an invitation link is dropped on the workspace picker instead
        // of the invitation. Only sent when the caller has somewhere to go,
        // so the server default is untouched otherwise.
        ...(signUpData.callbackURL ? { callbackURL: signUpData.callbackURL } : {}),
        // The invitation the sign-up presents, from the link the invitee
        // arrived on: under `invite_only` the server admits a sign-up only by
        // it. Only sent when there is one.
        ...(signUpData.invitationId ? { invitationId: signUpData.invitationId } : {}),
        // The opt-in Turnstile challenge reads its token from this header
        // (better-auth's `captcha` plugin), not from the body.
        ...(signUpData.captchaToken
          ? { fetchOptions: { headers: { 'x-captcha-response': signUpData.captchaToken } } }
          : {}),
      });
      if (error) {
        throw toAuthError(error);
      }
      // better-auth's /sign-up/email returns { token: string | null, user }.
      // - When auto sign-in is enabled and verification is not required, `token`
      //   is the new session token (cookie also set server-side).
      // - When `requireEmailVerification` is on (or `autoSignIn: false`),
      //   `token` is null — no session, no cookie. The user must verify their
      //   email before signing in.
      // Some deployments / older mocks return a `{ user, session }` shape; we
      // accept either to stay compatible.
      const payload = data as unknown as {
        user: AuthUser;
        token?: string | null;
        session?: AuthClientSession | null;
      };
      const token = payload.token ?? payload.session?.token ?? null;
      if (token) {
        TokenStorage.set(token);
      }
      // Synthesize a session object when the server returned a flat token so
      // existing callers that read `result.session` keep working.
      let session: AuthClientSession | null = payload.session ?? null;
      if (!session && token) {
        session = { token } as AuthClientSession;
      }
      return {
        user: payload.user,
        session,
        requiresVerification: token === null,
      };
    },

    async sendVerificationEmail(email: string, callbackURL?: string) {
      // better-auth client exposes this on the root, not under a namespace.
      const baseAuth = betterAuth as unknown as {
        sendVerificationEmail: (args: { email: string; callbackURL?: string }) => Promise<{ error?: { message?: string; status?: number } | null }>;
      };
      const { error } = await baseAuth.sendVerificationEmail({ email, callbackURL });
      // `toAuthError` keeps the refusal's code, flat or in the ADR-0112 envelope.
      if (error) throw toAuthError(error);
    },

    async signOut(options?: SignOutOptions) {
      // `callbackURL` is where the identity provider sends the browser after
      // ending its own session: this SPA's sign-in page, or, under the
      // deployment's `afterSignOut: 'identity-provider'`, the direct sign-in
      // start door (`signOutReturn`). better-auth uses it only when it answers
      // with a provider-logout URL (see `providerLogoutURL`); without a
      // provider the answer is `{ success: true }` and the caller's in-app
      // route to the sign-in page stays as it was.
      //
      // The sign-in page comes next, so it must read the doors the server
      // has now; forgotten before the request, so a failed sign-out (which
      // still leaves this tab without its token) forgets it too. The return
      // is read first, from the config this tab already holds.
      //
      // An earlier sign-out's note goes first: this one writes its own, or
      // none (a page restored by the Back button can sign out twice).
      clearSignOutRoundTrip();
      const loginPath = resolveSpaRoute('/login');
      const callbackURL = await signOutReturn(loginPath);
      forgetConfig();
      const { data, error } = await betterAuth.signOut({ callbackURL });
      TokenStorage.clear();
      if (error) throw toAuthError(error);
      // `disableDefaultFetchPlugins: true` drops better-auth's `redirectPlugin`,
      // so the provider-logout redirect is followed here, the same way
      // `signInWithProvider` follows its `{ url, redirect }`. Without it the
      // provider session survives, and the next "continue with" on this
      // browser signs straight back in as the user who just signed out.
      //
      // `AuthProvider.signOut` still resets its state and purges the tab's
      // caches after this resolves, before the page unloads: `assign` only
      // starts the navigation, and the document is unloaded in a later task,
      // after the microtasks that run that purge.
      //
      // The provider brings the browser back to the sign-in page as a full
      // page load, so `AuthProvider`'s in-memory "ended by sign-out" is gone by
      // then; the tab's note carries it across (`./signOutRoundTrip`), and the
      // page holds instead of starting a direct sign-in (objectstack#33183).
      // Returning through the door instead, the browser never lands on the
      // sign-in page on the way back, so there is no hold to carry.
      //
      // A `returnTo` never becomes the `callbackURL`: a provider redirects
      // only to an address registered with it, and answers any other with its
      // own signed-out page. The tab's note carries it instead
      // (objectstack#42893).
      const url = providerLogoutURL(data);
      if (url && typeof window !== 'undefined') {
        if (callbackURL === loginPath) markSignOutRoundTrip(loginPath, Date.now(), options?.returnTo);
        else markSignOutReturnTo(options?.returnTo, [resolveSpaRoute('/'), loginPath]);
        window.location.assign(url);
      }
    },

    // `signal` is this module's own, for `getSessionWithin`; not in the contract.
    async getSession(signal?: AbortSignal) {
      // better-fetch RETHROWS transport errors (it does not wrap them in
      // `{ error }`); a network hiccup must read as "signed out for now",
      // not an exception in every AuthProvider boot.
      // Whether every request made below was ANSWERED by the server: a JSON
      // body, or a 401. A transport error, a page in place of JSON or any other
      // error status leaves it false, and a `null` answer then is not a statement that there is no
      // session (see `sessionReadWasInconclusive`).
      let answered = true;
      // Whether one of them met a server that could not answer now.
      let faulted = false;
      inconclusiveSessionReads.delete(client);
      unjudgedSessionReads.delete(client);
      let data: unknown = null;
      try {
        const res = await betterAuth.getSession(signal ? { fetchOptions: { signal } } : undefined);
        if (!res.error) {
          const body = res.data as { user?: unknown; session?: unknown } | null;
          if (body && Object.getPrototypeOf(body) !== Object.prototype) {
            // A 200 that is not JSON (text, or a Blob, by its content type)
            // came from something in between (a proxy, a network's own sign-in
            // page), so this server has not answered.
            answered = false;
            faulted = true;
          } else if (body?.user && body.session) {
            data = body;
          }
        } else if (res.error.status !== 401) {
          answered = false;
          faulted = isServerFault(res.error.status);
        }
      } catch {
        answered = false; /* transport error — fall through to the null path */
        faulted = true;
      }
      if (data) {
        const payload = data as unknown as { user: AuthUser; session: AuthClientSession };
        // Keep localStorage in sync if the server returns a fresh token
        if (payload.session?.token) {
          TokenStorage.set(payload.session.token);
        }
        return { user: payload.user, session: payload.session };
      }

      // Stale-bearer self-heal: every request injects the localStorage
      // bearer, and an INVALID bearer shadows a perfectly valid cookie
      // session. SSO landings (e.g. the cloud console's sso-exchange into a
      // tenant environment) only set the cookie — they cannot touch this
      // origin's localStorage — so a leftover token from an earlier login
      // bounces a freshly signed-in user back to the login page forever.
      // Retry once WITHOUT the bearer: a cookie session means the stored
      // token was stale — adopt the live session (and its token) instead.
      // Only once the server has judged the bearer: after a fault the cookie's
      // "no session" says nothing about the token, and must not remove it
      // (objectstack#43338).
      if (TokenStorage.get() && !faulted) {
        try {
          const rawFetch = fetchFn || globalThis.fetch.bind(globalThis);
          const retryUrl = `${origin}${basePath}/get-session`;
          const retryHeaders = new Headers({ 'Content-Type': 'application/json' });
          stateConsoleLanguage(retryHeaders, retryUrl);
          const resp = await rawFetch(retryUrl, {
            method: 'GET',
            credentials: 'include',
            headers: retryHeaders,
            ...(signal ? { signal } : {}),
          });
          if (resp.ok) {
            const body = (await resp.json().catch((err: Error) => {
              // Not JSON names no user; a body cut off on the way is a network
              // error, and must not read as "no session".
              if (err.name === 'SyntaxError') return null;
              throw err;
            })) as { user?: AuthUser; session?: AuthClientSession } | null;
            if (body?.user && body?.session) {
              if (body.session.token) TokenStorage.set(body.session.token);
              else TokenStorage.clear();
              return { user: body.user, session: body.session };
            }
            // The server affirmatively says the cookie has no session either
            // — the stored bearer is dead weight; drop it so the next
            // sign-in starts clean. (Transport errors keep the token: they
            // prove nothing about its validity.)
            TokenStorage.clear();
          } else if (resp.status === 401) {
            // The same answer in the other form (ADR-0112 UNAUTHENTICATED).
            TokenStorage.clear();
          } else {
            answered = false;
            faulted = isServerFault(resp.status);
          }
        } catch {
          answered = false; /* network hiccup — treat as signed out, keep the token */
          faulted = true;
        }
      }
      if (!answered) inconclusiveSessionReads.add(client);
      if (faulted) unjudgedSessionReads.add(client);
      // No session: whatever reads the config next is the sign-in page (a
      // session that expired lands there without a sign-out), so it reads it
      // fresh rather than the copy cached while signed in.
      forgetConfig();
      return null;
    },

    async forgotPassword(email: string) {
      // better-auth 1.6+ renamed the endpoint from `/forget-password` to
      // `/request-password-reset` (client method `requestPasswordReset`).
      // Older builds only exposed `forgetPassword` → `/forget-password`, which
      // 404s on newer servers. Prefer the current method and fall back to the
      // legacy one so we stay compatible across better-auth versions. Neither
      // method is present in the default client TS types, so cast through
      // unknown.
      //
      // The `redirectTo` here is appended to the email link as
      // `?callbackURL=<redirectTo>`. When the user clicks the email,
      // better-auth verifies the token then 302s to
      // `<redirectTo>?token=…`. We resolve the basename from the
      // `<base href>` tag at runtime so the SPA mounted at e.g.
      // `/_console/` lands on `/_console/reset-password?token=…`.
      type RequestPasswordResetFn = (opts: { email: string; redirectTo: string }) =>
        Promise<{ error: { message?: string; status: number } | null }>;
      const ba = betterAuth as unknown as {
        requestPasswordReset?: RequestPasswordResetFn;
        forgetPassword?: RequestPasswordResetFn;
      };
      const requestReset = ba.requestPasswordReset ?? ba.forgetPassword;
      if (typeof requestReset !== 'function') {
        throw new Error('password reset is not available on this auth backend');
      }
      const { error } = await requestReset({
        email,
        redirectTo: resolveSpaRoute('/reset-password'),
      });
      // `toAuthError` keeps the refusal's code (objectstack#34171): a
      // cloud-managed runtime refuses this door with 409 RESOURCE_CONFLICT.
      if (error) throw toAuthError(error);
    },

    async resetPassword(token: string, newPassword: string) {
      const { error } = await betterAuth.resetPassword({ token, newPassword });
      if (error) throw toAuthError(error);
    },

    // --- Phone-number OTP (framework#2780) -------------------------------
    // The better-auth phoneNumber plugin's endpoints, called directly (the
    // phoneNumberClient plugin adds nothing we need beyond these four POSTs,
    // and direct fetch keeps the error `code`/status handy for the cooldown
    // 429 UX). Server availability is gated by `features.phoneNumberOtp`.

    async sendPhoneOtp(phoneNumber: string) {
      await postPhoneNumberEndpoint('/phone-number/send-otp', { phoneNumber });
    },

    async signInWithPhoneOtp(phoneNumber: string, code: string) {
      const payload = await postPhoneNumberEndpoint('/phone-number/verify', { phoneNumber, code });
      // An account with an enrolled second factor is not signed in by the
      // code alone: the server answers the same two-factor challenge the
      // password doors answer, and the code step follows.
      const twoFactor = readTwoFactorChallenge(payload);
      if (twoFactor) return { twoFactor };
      // Response: `{ status, token: string|null, user: object|null }` —
      // token/user are null when the number belongs to no account (the
      // endpoint also serves the change-phone verification flow).
      const token = typeof payload.token === 'string' ? payload.token : undefined;
      const user = (payload.user ?? null) as AuthUser | null;
      if (!token || !user) {
        // better-auth's own code for a number no account holds, so the console
        // can say it in the user's language (objectstack#47402).
        throw toAuthError({
          code: 'PHONE_NUMBER_NOT_EXIST',
          message: 'No account is registered for this phone number.',
        });
      }
      TokenStorage.set(token);
      return { user, session: { token } as AuthClientSession };
    },

    async signInWithPhonePassword(phoneNumber: string, password: string) {
      // Phone + password sign-in (better-auth `/sign-in/phone-number`). Needs
      // no SMS service — gated server-side by `features.phoneNumber` (plugin
      // on), NOT `features.phoneNumberOtp`. Response: `{ token, user }`, mirror
      // of signInWithPhoneOtp — or, for an account with two-factor sign-in on,
      // the same challenge the email path answers (objectstack#32107).
      const payload = await postPhoneNumberEndpoint('/sign-in/phone-number', { phoneNumber, password });
      const twoFactor = readTwoFactorChallenge(payload);
      if (twoFactor) return { twoFactor };
      const token = typeof payload.token === 'string' ? payload.token : undefined;
      const user = (payload.user ?? null) as AuthUser | null;
      if (!token || !user) {
        throw toAuthError({
          code: 'INVALID_PHONE_NUMBER_OR_PASSWORD',
          message: 'Invalid phone number or password.',
        });
      }
      TokenStorage.set(token);
      return { user, session: { token } as AuthClientSession };
    },

    async requestPhonePasswordReset(phoneNumber: string) {
      // Always answers `{status:true}` (no account-existence oracle) — the
      // OTP only arrives when the number belongs to an account.
      await postPhoneNumberEndpoint('/phone-number/request-password-reset', { phoneNumber });
    },

    async resetPasswordWithPhoneOtp(phoneNumber: string, otp: string, newPassword: string) {
      await postPhoneNumberEndpoint('/phone-number/reset-password', { phoneNumber, otp, newPassword });
    },

    async changePassword(currentPassword: string, newPassword: string, options?: { revokeOtherSessions?: boolean }) {
      // better-auth exposes /change-password under the bound client as
      // `changePassword`. The runtime method exists but its TS type is
      // sometimes missing depending on plugin order; cast through unknown.
      type ChangePwFn = (opts: { currentPassword: string; newPassword: string; revokeOtherSessions?: boolean }) =>
        Promise<{ error: BetterAuthErrorLike | null }>;
      const fn = (betterAuth as unknown as { changePassword: ChangePwFn }).changePassword;
      if (typeof fn !== 'function') {
        throw new Error('change-password is not available on this auth backend');
      }
      const { error } = await fn({
        currentPassword,
        newPassword,
        ...(options?.revokeOtherSessions != null ? { revokeOtherSessions: options.revokeOtherSessions } : {}),
      });
      // toAuthError keeps better-auth's `code` (a wrong current password is
      // INVALID_PASSWORD) so the console can localise it (#27869).
      if (error) throw toAuthError(error);
    },

    // ADR-0069 — enforced-MFA enrollment. Returns the otpauth:// URI (for a QR)
    // and one-time backup codes. Runtime methods come from the twoFactorClient
    // plugin; cast through unknown to bridge loose better-auth client types.
    async enrollTotp(password: string) {
      type EnableFn = (opts: { password: string }) =>
        Promise<{ data?: { totpURI?: string; backupCodes?: string[] } | null; error?: TwoFactorWireError | null }>;
      const tf = (betterAuth as unknown as { twoFactor?: { enable?: EnableFn } }).twoFactor;
      if (!tf || typeof tf.enable !== 'function') {
        throw new Error('two-factor enrollment is not available on this auth backend');
      }
      const { data, error } = await tf.enable({ password });
      if (error) throw twoFactorEnrollError(error, 'Two-factor enable failed');
      return { totpURI: data?.totpURI ?? '', backupCodes: data?.backupCodes ?? [] };
    },

    // ADR-0069 — verify the first TOTP code to activate enrollment.
    async verifyTotp(code: string) {
      type VerifyFn = (opts: { code: string }) =>
        Promise<{ error?: TwoFactorWireError | null }>;
      const tf = (betterAuth as unknown as { twoFactor?: { verifyTotp?: VerifyFn } }).twoFactor;
      if (!tf || typeof tf.verifyTotp !== 'function') {
        throw new Error('two-factor verification is not available on this auth backend');
      }
      const { error } = await tf.verifyTotp({ code });
      if (error) throw twoFactorEnrollError(error, 'Two-factor verification failed');
    },

    async setInitialPassword(newPassword: string) {
      // Custom route registered by AuthPlugin (framework). Used by users
      // who came in via SSO and have no credential account yet — server
      // refuses with credential_account_exists (409) if one is already set,
      // pushing the caller to changePassword instead.
      const url = `${origin}${basePath}/set-initial-password`;
      const response = await bearerFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword }),
      });
      if (!response.ok) {
        let body: BetterAuthErrorLike = {};
        try {
          const parsed: unknown = await response.json();
          if (isPlainObject(parsed)) body = parsed;
        } catch { /* not JSON */ }
        // `toAuthError` reads the ADR-0112 envelope's code (objectstack#34171):
        // a cloud-managed runtime refuses this door with 409 RESOURCE_CONFLICT.
        throw toAuthError({ ...body, status: response.status }, `Set password failed with status ${response.status}`);
      }
    },

    // ADR-0166 D5 — the person's own ways of signing in (`./linkedAccounts`).
    ...linkedAccountsMethods({ authUrl: `${origin}${basePath}`, fetch: bearerFetch, toError: toAuthError }),

    async hasLocalPassword() {
      // /list-accounts is provided by better-auth and returns the linked
      // accounts for the authenticated user. We treat the presence of any
      // providerId === 'credential' entry as "has a local password".
      const url = `${origin}${basePath}/list-accounts`;
      try {
        const response = await bearerFetch(url, {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        });
        if (!response.ok) return false;
        const body = (await response.json()) as Array<{ providerId?: string }> | { data?: Array<{ providerId?: string }> } | null;
        const list = Array.isArray(body) ? body : (body && 'data' in body && Array.isArray((body as any).data) ? (body as any).data : []);
        return (list as Array<{ providerId?: string }>).some((a) => a?.providerId === 'credential');
      } catch {
        return false;
      }
    },

    async updateUser(userData: Partial<AuthUser>): Promise<void> {
      const { data, error } = await betterAuth.updateUser(userData);
      if (error) {
        throw new Error(error.message ?? `Auth request failed with status ${error.status}`);
      }
      if (!data) {
        // Kept although nothing is returned: an empty 2xx is still an anomaly
        // a caller should hear about, not a silent success.
        throw new Error('Update user returned no data');
      }
      // better-auth's `/update-user` answers the receipt `{ status: true }`,
      // never the user (`dist/api/routes/update-user.mjs`), so nothing is
      // passed on. It used to be cast to `AuthUser` and returned, and the
      // provider installed it as the session user (objectstack#36972,
      // objectstack#36987). Re-read the session for the stored fields.
    },

    /**
     * [framework ADR-0090 D12 / ADR-0105 D8] What the caller may delegate.
     *
     * Sits next to the auth base path (`…/auth` → `…/security/…`) rather than
     * taking a second base URL, so a deployment that relocates its API prefix
     * moves both together. Never throws: a deployment without the
     * delegated-administration runtime answers 501, and any failure yields
     * `null` so the caller HIDES placement instead of offering a form the
     * server would refuse.
     */
    async describeDelegableScope(): Promise<import('./types.js').DelegableScope | null> {
      try {
        const securityBase = basePath.replace(/\/auth$/, '/security');
        const response = await bearerFetch(`${origin}${securityBase}/my-delegable-scope`, {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        });
        if (!response.ok) return null;
        const body = (await response.json()) as any;
        // The server wraps some payloads as `{ success, data }`; tolerate both.
        const scope = body && typeof body === 'object' && 'data' in body ? body.data : body;
        return scope && typeof scope === 'object' && Array.isArray(scope.placeableBusinessUnitIds)
          ? (scope as import('./types.js').DelegableScope)
          : null;
      } catch {
        return null;
      }
    },

    async getConfig(): Promise<AuthPublicConfig> {
      if (!configPromise) {
        configPromise = loadConfigWithRetry().catch((err) => {
          configPromise = null;
          throw err;
        });
      }
      return configPromise;
    },

    async refreshConfig(): Promise<AuthPublicConfig> {
      // objectstack#39255 — an administrator's settings save can move what the
      // config serves (`features.emailDelivery` once mail is set up, the
      // sign-in doors, …) while this tab stays signed in, so the cached answer
      // above would outlive it. Drop it and read once more; every later
      // `getConfig()` shares this read.
      forgetConfig();
      return this.getConfig();
    },

    async signInWithProvider(providerId: string, options: SignInWithProviderOptions = {}) {
      const { type = 'social', callbackURL, errorCallbackURL } = options;
      // Watchdog (#2626): a sign-in request that HANGS (e.g. the environment
      // kernel is cold-starting on first open) used to leave the provider
      // button spinning forever — no error, no way to retry. Convert a
      // no-response into a rejection so the button contract (#2458 pending +
      // inline error) can recover it. The abandoned request may still land
      // later; the user retrying just starts a fresh redirect, which is safe.
      const SIGN_IN_TIMEOUT_MS = 20_000;
      const withTimeout = <T,>(p: Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Sign-in timed out — the server did not respond. Please try again.')),
          SIGN_IN_TIMEOUT_MS,
        );
        p.then(
          (v) => { clearTimeout(timer); resolve(v); },
          (e) => { clearTimeout(timer); reject(e); },
        );
      });
      // We pass `disableDefaultFetchPlugins: true` to better-auth above,
      // which also disables better-auth's `redirectPlugin` (the one that
      // navigates the browser to `data.url` when the server responds with
      // `{ url, redirect: true }`). The server still returns that payload
      // for OAuth/OIDC providers — we just have to honour it ourselves.
      const signInSocial = async () => await withTimeout(betterAuth.signIn.social({
        provider: providerId as Parameters<typeof betterAuth.signIn.social>[0]['provider'],
        callbackURL,
        errorCallbackURL,
      })) as { data: { url?: string; redirect?: boolean } | null; error: { message?: string; status: number } | null };
      let result: Awaited<ReturnType<typeof signInSocial>>;
      if (type === 'oidc') {
        // better-auth ≥ 1.7 registers generic OAuth/OIDC providers through
        // the core social sign-in flow — `POST /sign-in/social` with the
        // provider id — and no longer mounts the dedicated
        // `/sign-in/oauth2` endpoint. Try the social route first; when it
        // rejects the provider (an older < 1.7 server that only knows OIDC
        // providers via `/sign-in/oauth2`), fall back to the legacy route.
        result = await signInSocial();
        if (result.error) {
          const oauth2 = (betterAuth as unknown as {
            signIn: { oauth2?: (args: Record<string, unknown>) => Promise<{ data: { url?: string; redirect?: boolean } | null; error: { message?: string; status: number } | null }> };
          }).signIn.oauth2;
          const legacy = oauth2
            ? await withTimeout(oauth2({ providerId, callbackURL, errorCallbackURL })).catch(() => null)
            : null;
          if (legacy && !legacy.error) {
            result = legacy;
          }
          // Legacy also failed (or is unavailable) — keep the social-route
          // error below: on a ≥ 1.7 server it is the real failure, while the
          // legacy route only 404s.
        }
      } else {
        result = await signInSocial();
      }
      const { data, error } = result;
      if (error) throw toAuthError(error);
      // A missing redirect URL means the flow CANNOT continue — surface it
      // instead of resolving silently (the user would see a dead button).
      if (!data?.url) {
        throw new Error(`Sign-in with "${providerId}" did not return a redirect URL — please try again or contact your administrator.`);
      }
      if (typeof window !== 'undefined') {
        window.location.href = data.url;
      }
    },

    // --- Organization / Workspace methods ---

    async listOrganizations(): Promise<AuthOrganization[]> {
      const { data, error } = await (betterAuth as any).organization.list();
      if (error) throw toAuthError(error, 'Failed to list organizations');
      return (data ?? []) as AuthOrganization[];
    },

    async createOrganization(orgData: {
      name: string;
      slug: string;
      logo?: string;
      timezone?: string;
      edition?: string;
    }): Promise<AuthOrganization> {
      // objectui#11908: the creator's zone rides the QUERY (`?timezone=`), the
      // shape the server's create route reads it from; the body stays
      // `{ name, slug, logo }`. better-auth's client proxy lifts
      // `fetchOptions.query` onto the URL and keeps it out of the body. The
      // edition (`?edition=VALUE`) rides the same query. An absent or
      // empty value sends no parameter at all, and with neither there is no
      // query object.
      const { timezone, edition } = orgData;
      const query = {
        ...(timezone ? { timezone } : {}),
        ...(edition ? { edition } : {}),
      };
      const { data, error } = await (betterAuth as any).organization.create({
        name: orgData.name,
        slug: orgData.slug,
        logo: orgData.logo,
        ...(Object.keys(query).length > 0 ? { fetchOptions: { query } } : {}),
      });
      if (error) throw toAuthError(error, 'Failed to create organization');
      return data as unknown as AuthOrganization;
    },

    async setActiveOrganization(orgId: string): Promise<AuthOrganization | null> {
      const { data, error } = await (betterAuth as any).organization.setActive({
        organizationId: orgId,
      });
      if (error) throw toAuthError(error, 'Failed to set active organization');
      return (data ?? null) as AuthOrganization | null;
    },

    async getActiveOrganization(): Promise<AuthOrganization | null> {
      // `/organization/get-full-organization` is the endpoint that returns the
      // active organization record in full. `getActiveMember` returns only the
      // current user's member row (organizationId, role) — not the org itself.
      const { data, error } = await (betterAuth as any).organization.getFullOrganization();
      if (error || !data) return null;
      return data as unknown as AuthOrganization;
    },

    async getActiveMember(): Promise<AuthOrganizationMember | null> {
      // Returns the current user's member row for the active organization
      // (id, organizationId, userId, role). Used to gate UI affordances that
      // require owner/admin role.
      const fn = (betterAuth as any).organization?.getActiveMember;
      if (typeof fn !== 'function') return null;
      const { data, error } = await fn();
      if (error || !data) return null;
      return data as unknown as AuthOrganizationMember;
    },

    async getMembers(orgId: string): Promise<AuthOrganizationMember[]> {
      const { data, error } = await (betterAuth as any).organization.listMembers({
        query: { organizationId: orgId },
      });
      if (error) throw toAuthError(error, 'Failed to get members');
      const result = data as unknown as { members?: AuthOrganizationMember[] } | AuthOrganizationMember[];
      if (Array.isArray(result)) return result;
      return (result?.members ?? []) as AuthOrganizationMember[];
    },

    async inviteMember(inviteData: {
      organizationId: string;
      email: string;
      role: string;
      businessUnitId?: string;
      positions?: string[];
    }): Promise<AuthInvitation> {
      const { data, error } = await (betterAuth as any).organization.inviteMember({
        organizationId: inviteData.organizationId,
        email: inviteData.email,
        role: inviteData.role,
        // [framework ADR-0105 D8] Placement intent rides better-auth's own
        // `additionalFields` on the invitation. Omitted entirely when absent so
        // an ordinary invite is byte-identical to before; when present, the
        // server authorizes it against the ISSUER's adminScope and rejects the
        // whole invitation if it is out of scope.
        ...(inviteData.businessUnitId ? { businessUnitId: inviteData.businessUnitId } : {}),
        ...(inviteData.positions?.length ? { positions: inviteData.positions } : {}),
      });
      if (error) throw toAuthError(error, 'Failed to invite member');
      return asAuthInvitation(data, 'inviteMember');
    },

    async removeMember(removeData: { organizationId: string; memberIdOrEmail: string }): Promise<void> {
      // Typed against better-auth's own `organization.removeMember` (no `as any`):
      // its remove-member endpoint reads `memberIdOrEmail`, so the compiler now
      // refuses any other spelling of the key at this call site.
      const { error } = await betterAuth.organization.removeMember({
        organizationId: removeData.organizationId,
        memberIdOrEmail: removeData.memberIdOrEmail,
      });
      if (error) throw toAuthError(error, 'Failed to remove member');
    },

    async updateMemberRole(payload: { organizationId: string; memberId: string; role: string }): Promise<void> {
      const { error } = await (betterAuth as any).organization.updateMemberRole({
        organizationId: payload.organizationId,
        memberId: payload.memberId,
        role: payload.role,
      });
      if (error) throw toAuthError(error, 'Failed to update member role');
    },

    async updateOrganization(orgId: string, orgData: Partial<Pick<AuthOrganization, 'name' | 'slug' | 'logo' | 'metadata'>>): Promise<AuthOrganization> {
      const { data, error } = await (betterAuth as any).organization.update({
        organizationId: orgId,
        data: orgData,
      });
      if (error) throw toAuthError(error, 'Failed to update organization');
      return data as unknown as AuthOrganization;
    },

    async deleteOrganization(orgId: string): Promise<void> {
      const { error } = await (betterAuth as any).organization.delete({
        organizationId: orgId,
      });
      if (error) throw toAuthError(error, 'Failed to delete organization');
    },

    async leaveOrganization(orgId: string): Promise<void> {
      const { error } = await (betterAuth as any).organization.leave({
        organizationId: orgId,
      });
      if (error) throw toAuthError(error, 'Failed to leave organization');
    },

    // --- Invitation methods ---

    async listInvitations(orgId: string): Promise<AuthInvitation[]> {
      const { data, error } = await (betterAuth as any).organization.listInvitations({
        query: { organizationId: orgId },
      });
      if (error) throw toAuthError(error, 'Failed to list invitations');
      return asAuthInvitations(data, 'listInvitations');
    },

    async cancelInvitation(invitationId: string): Promise<void> {
      const { error } = await (betterAuth as any).organization.cancelInvitation({ invitationId });
      if (error) throw toAuthError(error, 'Failed to cancel invitation');
    },

    async getInvitation(invitationId: string): Promise<AuthInvitation> {
      const { data, error } = await (betterAuth as any).organization.getInvitation({
        query: { id: invitationId },
      });
      if (error) throw toAuthError(error, 'Failed to load invitation');
      return asAuthInvitation(data, 'getInvitation');
    },

    async getInvitationPreview(invitationId: string): Promise<AuthInvitationPreview | null> {
      // objectstack's own signed-out read (#26473): better-auth's
      // `get-invitation` above answers 401 without a session. The server
      // gives one uniform 404 for an unknown, expired, accepted, rejected or
      // cancelled id (ADR-0138 D2), which is an answer — "this invitation is
      // no longer valid" — not a failure.
      const url = `${origin}${basePath}/organization/invitation-preview?id=${encodeURIComponent(invitationId)}`;
      const response = await bearerFetch(url, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      const body = (await response.json().catch(() => null)) as
        | { error?: { code?: string; message?: string } }
        | null;
      // #27509 — only the door's own not-found body (`RESOURCE_NOT_FOUND`) is
      // that answer. A server without the route answers 404 too, from
      // better-auth's router with an empty body: that is "the read did not
      // happen", and it rejects below like any other failure, so a page never
      // tells a valid invitation's holder that their link is dead.
      if (response.status === 404 && body?.error?.code === INVITATION_PREVIEW_NOT_FOUND_CODE) {
        return null;
      }
      if (!response.ok) {
        const err = new Error(
          body?.error?.message ?? `Invitation preview failed with status ${response.status}`,
        ) as Error & { code?: string; status?: number };
        if (body?.error?.code) err.code = body.error.code;
        err.status = response.status;
        throw err;
      }
      return asAuthInvitationPreview(body);
    },

    async acceptInvitation(invitationId: string): Promise<void> {
      const { error } = await (betterAuth as any).organization.acceptInvitation({ invitationId });
      if (error) throw toAuthError(error, 'Failed to accept invitation');
    },

    async acceptInvitationOneStep(input: AuthInvitationOneStepInput): Promise<AuthInvitationOneStepOutcome> {
      const url = `${origin}${basePath}/organization/accept-invitation-one-step`;
      const response = await bearerFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(input),
      });
      const body = (await response.json().catch(() => null)) as
        | {
            data?: { outcome?: unknown; organizationId?: unknown };
            code?: string;
            message?: string;
            error?: { code?: string; message?: string };
          }
        | null;
      if (!response.ok) {
        // `toAuthError` keeps the refusal's code, status and `details` (its cause).
        throw toAuthError(
          { ...body, status: response.status },
          `Invitation acceptance failed with status ${response.status}`,
        );
      }
      // A success answers in the envelope, `{ success: true, data }`.
      const data = body?.data;
      if (data?.outcome === 'accepted' && typeof data.organizationId === 'string') {
        return { outcome: 'accepted', organizationId: data.organizationId };
      }
      if (data?.outcome === 'sign_in' || data?.outcome === 'verify_email') return { outcome: data.outcome };
      throw new Error('acceptInvitationOneStep: unexpected response body');
    },

    async rejectInvitation(invitationId: string): Promise<void> {
      const { error } = await (betterAuth as any).organization.rejectInvitation({ invitationId });
      if (error) throw toAuthError(error, 'Failed to reject invitation');
    },

    async listUserInvitations(): Promise<AuthInvitation[]> {
      const { data, error } = await (betterAuth as any).organization.listUserInvitations();
      if (error) throw toAuthError(error, 'Failed to list invitations');
      return asAuthInvitations(data, 'listUserInvitations');
    },
  };
  return client;
}
