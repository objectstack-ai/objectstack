/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { AuthPublicConfig } from '@object-ui/auth';
import { ACCESS_DENIED_CODE, REFUSAL_REASON_PARAM } from './ssoCallbackRefusal';

/**
 * Direct sign-in, the sign-in page's half. With the server's
 * `features.directSignIn` on, a signed-out visitor to `/login` is sent
 * straight to the identity provider through the server's start door,
 * `GET {authUrl}/sign-in/direct`, and the sign-in returns to this same `/login`
 * URL, marked `direct=returned`: the page's post-login steps then run as after
 * any sign-in (the OAuth and mobile hand-offs, the organization pick, the safe
 * `?redirect=`).
 *
 * The door keeps only a same-origin path as the return address, so this page
 * hands it the document's own path and query, never a URL.
 *
 * ## The loop guard
 *
 * The page draws instead of navigating when any of these holds:
 *
 *  - the URL carries `error`: an identity-provider error, a failed callback,
 *    an account refused at link, or the door's own `direct_sign_in_unavailable`
 *    all land here that way;
 *  - the URL carries the return mark and nobody is signed in: the sign-in came
 *    back without a session (a blocked cookie), and starting again would
 *    bounce forever;
 *  - an OAuth client's hand-off (`client_id` / `redirect_uri`) is on the URL:
 *    it keeps today's page, so MCP and OAuth clients are unaffected;
 *  - `?local=1` while the local sign-in path is `hidden`;
 *  - the person signed out in this tab just now: the identity provider's
 *    session usually outlives ours, so starting again would sign them straight
 *    back in. The page offers the sign-in instead, and starts it when asked.
 *
 * ## A wrong account goes back to the sign-in page
 *
 * One `error` is not held: the identity provider refused the account the
 * person signed in with for this environment (`access_denied` with the host's
 * reason `not_member` or `invitation_pending`). Holding on a refusal page there
 * leaves the person no way to choose another account, because the provider's
 * session would hand the same account straight back. So the page starts the
 * door again with `prompt=login`, which the door forwards to the provider
 * (plugin-auth `direct-sign-in.ts`), and the provider shows its sign-in form
 * even while it holds a session ({@link decideDirectSignIn} answers `restart`).
 *
 * It does so only where the door can forward the prompt and only once:
 *
 *  - the door starts an OIDC provider, never a SAML one, which it refuses
 *    `prompt` for with a JSON `400` a browser would show raw. The page knows
 *    the door's provider is not a SAML provider when the server serves no
 *    usable enterprise SSO (`features.sso` not `true`): the door then has no
 *    `sys_sso_provider` row to start, only an `oidcProviders` entry. With SSO
 *    usable, the page holds on the refusal as before;
 *  - the last start from this tab did not already carry `prompt=login`
 *    ({@link PROMPT_LOGIN_RESTART_KEY}): a person who picks the refused
 *    account again on the provider's form lands on the refusal, which then
 *    offers to sign in again, with `prompt=login`, only when asked;
 *  - the tab's storage can hold that note: without it the page cannot tell a
 *    second refusal from the first, so it holds.
 */

/** The query mark on the return address. */
export const DIRECT_SIGN_IN_RETURN_PARAM = 'direct';
export const DIRECT_SIGN_IN_RETURN_VALUE = 'returned';

/** The door's `error` code when it could not start a sign-in. */
export const DIRECT_SIGN_IN_UNAVAILABLE = 'direct_sign_in_unavailable';

/** The door's `error` code when the sign-in rate limit refused the start. */
export const DIRECT_SIGN_IN_RATE_LIMITED = 'direct_sign_in_rate_limited';

/** What the page does for a signed-out visitor. */
export type DirectSignInDecision =
  /** Direct sign-in is off: today's page. */
  | 'off'
  /** Navigate to the start door. */
  | 'start'
  /** `?local=1` under `hidden`: today's page, password form included. */
  | 'local'
  /** On, but an OAuth client's hand-off is on the URL: today's page. */
  | 'handoff'
  /** On, but the URL carries `error`: the page says so and offers a retry. */
  | 'hold'
  /** On, and the last start came back without a session. */
  | 'incomplete'
  /** On, and the person signed out in this tab: the page offers the sign-in. */
  | 'signedOut'
  /**
   * On, and the provider refused the account for this environment: start the
   * door again with `prompt=login`, so the person can choose another account.
   */
  | 'restart';

/** The `prompt` the page sends the door to make the provider ask who is signing in. */
export const DIRECT_SIGN_IN_PROMPT_LOGIN = 'login';

/**
 * The host's refusal reasons that mean "this account, not this environment":
 * the provider refused who signed in, so signing in as someone else is the way
 * on (plugin-auth `oauth-authorize-refusal.ts`).
 */
export const WRONG_ACCOUNT_REFUSAL_REASONS: readonly string[] = ['not_member', 'invitation_pending'];

/**
 * The tab-scoped note that the last start of the door from this tab carried
 * `prompt=login`. Written before each start, so it always describes the last
 * one, and read when a refusal lands. It holds `1` and nothing about a person.
 *
 * A refusal lands signed out, so the signed-out purge runs first: the key is on
 * that purge's keep list (`SIGNED_OUT_KEPT_KEYS` in `@object-ui/auth`), or the
 * page would read every refusal as the first and restart without end
 * (objectstack#43979). It goes with a start without the prompt, and with a
 * sign-in that works ({@link clearPromptLoginStart}).
 */
export const PROMPT_LOGIN_RESTART_KEY = 'objectstack.directSignIn.promptLogin';

function tabStore(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Whether the last start of the door from this tab carried `prompt=login`, or
 * `null` when the tab's storage cannot be read.
 */
export function readPromptLoginRestart(): boolean | null {
  const store = tabStore();
  if (!store) return null;
  try {
    return store.getItem(PROMPT_LOGIN_RESTART_KEY) !== null;
  } catch {
    return null;
  }
}

/**
 * Note whether this start of the door carries `prompt=login`. Answers whether
 * the note was kept; a start that carries the prompt is made only when it was.
 */
export function notePromptLoginStart(prompt: boolean): boolean {
  const store = tabStore();
  if (!store) return false;
  try {
    if (prompt) store.setItem(PROMPT_LOGIN_RESTART_KEY, '1');
    else store.removeItem(PROMPT_LOGIN_RESTART_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Drop the note: the sign-in it was written for worked, so a later refusal is a first one. */
export function clearPromptLoginStart(): void {
  notePromptLoginStart(false);
}

/**
 * Whether `search` is a return the provider refused for the account that
 * signed in (`error=access_denied` with a {@link WRONG_ACCOUNT_REFUSAL_REASONS}
 * reason), on a deployment whose door starts no SAML provider. A start of the
 * door from such a page carries `prompt=login`.
 */
export function isWrongAccountRefusal(
  features: AuthPublicConfig['features'] | undefined,
  search: string,
): boolean {
  if (features?.directSignIn !== true || features.sso === true) return false;
  const params = new URLSearchParams(search);
  if (params.getAll('error').join() !== ACCESS_DENIED_CODE) return false;
  const reasons = params.getAll(REFUSAL_REASON_PARAM);
  return reasons.length === 1 && WRONG_ACCOUNT_REFUSAL_REASONS.includes(reasons[0]);
}

export function decideDirectSignIn(input: {
  features: AuthPublicConfig['features'] | undefined;
  search: string;
  /** `useAuth().sessionEndedBySignOut`: an explicit sign-out ended the session. */
  signedOut?: boolean;
  /**
   * {@link readPromptLoginRestart}: whether the last start from this tab
   * carried `prompt=login` (`null`: the tab cannot say).
   */
  promptLoginRestarted?: boolean | null;
}): DirectSignInDecision {
  const { features } = input;
  if (features?.directSignIn !== true) return 'off';
  const params = new URLSearchParams(input.search);
  if (params.get('local') === '1' && features.localSignIn !== 'off') return 'local';
  if (params.has('client_id') || params.has('redirect_uri')) return 'handoff';
  if (params.has('error')) {
    return isWrongAccountRefusal(features, input.search) && input.promptLoginRestarted === false ? 'restart' : 'hold';
  }
  if (params.get(DIRECT_SIGN_IN_RETURN_PARAM) === DIRECT_SIGN_IN_RETURN_VALUE) return 'incomplete';
  if (input.signedOut === true) return 'signedOut';
  return 'start';
}

/**
 * The start door's URL for this page. The return address is the document's
 * own path and query with the return mark set, and without `local` or a
 * previous attempt's `error` (with its description, the host's reason and the
 * provider it named, `link`). `promptLogin` adds `prompt=login` to the door's
 * own query, never to the return address.
 */
export function directSignInStartUrl(
  authUrl: string,
  pathname: string,
  search: string,
  options: { promptLogin?: boolean } = {},
): string {
  const params = new URLSearchParams(search);
  params.delete('local');
  params.delete('error');
  params.delete('error_description');
  params.delete(REFUSAL_REASON_PARAM);
  params.delete('link');
  params.set(DIRECT_SIGN_IN_RETURN_PARAM, DIRECT_SIGN_IN_RETURN_VALUE);
  const returnPath = `${pathname}?${params.toString()}`;
  const prompt = options.promptLogin === true ? `&prompt=${DIRECT_SIGN_IN_PROMPT_LOGIN}` : '';
  return `${authUrl}/sign-in/direct?callbackURL=${encodeURIComponent(returnPath)}${prompt}`;
}
