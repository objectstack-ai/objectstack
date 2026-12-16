/**
 * An OAuth/OIDC hand-off that asks this sign-in page to sign the person in
 * again (OIDC Core 1.0 §3.1.2.1 `prompt=login`).
 *
 * When a client sends `/oauth2/authorize?…&prompt=login`, better-auth's
 * oauth-provider redirects the browser here with the signed authorize request
 * in the query — even when the browser already holds a session, because the
 * client asked for a fresh sign-in (an environment does this to let a person
 * switch away from an account it refused). Replaying that request at once, as
 * the page does for an ordinary hand-off, sends it straight back to the
 * provider with `prompt=login` still in it, and the provider sends it back
 * here: the page and the provider bounce forever and the form never shows.
 *
 * So, on such a hand-off, the page:
 *
 *  1. **Shows its sign-in form** while the session it holds is older than the
 *     signed request ({@link useOauthPromptLogin}). The provider stamps the
 *     request with when it issued it (`ba_iat`, epoch milliseconds on the
 *     server's clock), and the session row carries when it was created on the
 *     same clock, so the comparison never trusts the device's clock. It is the
 *     provider's own rule (`isSessionFreshForSignedQuery`: created at or after
 *     the request was issued).
 *  2. **Replays the request without `login`** once the session is newer —
 *     after the form's sign-in, or after a social / SSO sign-in that came back
 *     to this page ({@link withoutPromptLogin}). That replay is an ordinary
 *     authorize request for a session that has just signed in: the provider
 *     answers it as it would any other, and every host gate on the authorize
 *     door judges it.
 *
 * A request without the provider's stamp is judged by the session alone: the
 * form shows for the session the page arrived with, and a session that
 * replaced it on this page counts as the new sign-in.
 */

import { useLayoutEffect, useState } from 'react';
import { sessionCreatedAtMs } from './handoffRedirect';

/**
 * The parameter on the provider's signed request that says when it was issued,
 * in epoch milliseconds (`@better-auth/oauth-provider` `signedQueryIssuedAtParam`).
 */
export const OAUTH_SIGNED_REQUEST_ISSUED_AT_PARAM = 'ba_iat';

/** The `prompt` value that asks for a fresh sign-in. */
const PROMPT_LOGIN = 'login';

/**
 * Whether `search` is an OAuth hand-off (it names `client_id` and
 * `redirect_uri`) whose every `prompt` names `login` among its space-separated
 * values. A hand-off with no `prompt`, or one that does not name `login`, is
 * an ordinary hand-off.
 */
export function oauthPromptAsksForSignIn(search: string): boolean {
  const params = new URLSearchParams(search);
  if (!params.has('client_id') || !params.has('redirect_uri')) return false;
  const prompts = params.getAll('prompt');
  return prompts.length > 0 && prompts.every((one) => one.split(' ').includes(PROMPT_LOGIN));
}

/** When the provider issued the signed request in `search`, or `null` when it carries no usable stamp. */
export function oauthSignedRequestIssuedAt(search: string): number | null {
  const raw = new URLSearchParams(search).get(OAUTH_SIGNED_REQUEST_ISSUED_AT_PARAM);
  if (raw === null || !/^\d+$/.test(raw)) return null;
  const issuedAt = Number(raw);
  return Number.isSafeInteger(issuedAt) && issuedAt > 0 ? issuedAt : null;
}

/**
 * Whether `session` satisfies the hand-off's `prompt=login`: created at or
 * after the provider issued the request. Without a creation time or a stamp,
 * only a session that replaced the one the page arrived with does.
 */
export function isOauthPromptSessionFresh(
  session: unknown,
  { arrival, issuedAt }: { arrival: { session: unknown } | null; issuedAt: number | null },
): boolean {
  const createdAt = sessionCreatedAtMs(session);
  if (createdAt !== null && issuedAt !== null) return createdAt >= issuedAt;
  return arrival !== null && session !== arrival.session;
}

/**
 * `search` with `login` taken out of its `prompt` (the parameter dropped when
 * nothing else is left), every other parameter as it was, the provider's
 * signature included: the provider takes `prompt=login` out the same way once
 * a sign-in satisfied it.
 */
export function withoutPromptLogin(search: string): string {
  const params = new URLSearchParams(search);
  const prompts = params.getAll('prompt');
  if (prompts.length === 0) return search;
  params.delete('prompt');
  for (const one of prompts) {
    const rest = one.split(' ').filter((value) => value !== '' && value !== PROMPT_LOGIN);
    if (rest.length > 0) params.append('prompt', rest.join(' '));
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** What the sign-in page does with a hand-off that carries `prompt=login`. */
export interface OauthPromptLogin {
  /** The hand-off asks for a fresh sign-in. */
  asks: boolean;
  /**
   * The signed-in session is older than the request: the page shows its form
   * instead of replaying. Always `false` when nobody is signed in or `asks` is
   * `false`.
   */
  holdForSignIn: boolean;
}

/** The page's judgement of one session, and the session the first session check answered. */
interface SessionVerdict {
  session: unknown;
  fresh: boolean;
  arrival: { session: unknown };
}

/**
 * Reads the page's hand-off and judges the signed-in session against it. Each
 * new session is judged once, in a layout effect, so the page never paints a
 * replay spinner for a session it is about to hold the form for.
 */
export function useOauthPromptLogin(
  search: string,
  { user, session, isLoading }: { user: unknown; session: unknown; isLoading: boolean },
): OauthPromptLogin {
  const asks = oauthPromptAsksForSignIn(search);
  const [verdict, setVerdict] = useState<SessionVerdict | null>(null);
  useLayoutEffect(() => {
    if (!asks) return;
    // The first session check has not answered yet: nothing has arrived.
    if (verdict === null && isLoading) return;
    if (verdict !== null && verdict.session === session) return;
    const arrival = verdict?.arrival ?? { session };
    setVerdict({
      session,
      arrival,
      fresh: isOauthPromptSessionFresh(session, { arrival, issuedAt: oauthSignedRequestIssuedAt(search) }),
    });
  }, [asks, isLoading, session, verdict, search]);

  const judgedFresh = verdict !== null && verdict.session === session && verdict.fresh;
  return { asks, holdForSignIn: asks && !!user && !judgedFresh };
}
