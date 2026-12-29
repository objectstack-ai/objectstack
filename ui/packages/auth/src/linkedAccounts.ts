/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { AuthClient, LinkedAccount, LinkSocialAccountOptions } from './types.js';

/**
 * The person's own ways of signing in, for the console's "Linked accounts"
 * page (framework ADR-0166 D5): list them, unlink one, and start a link.
 *
 * All three are better-auth's own routes under the auth mount, called as the
 * signed-in person with the client's bearer fetch: `GET /list-accounts`,
 * `POST /unlink-account` and `POST /link-social`. A refusal rejects with the
 * server's `code` and `status`, so the page names it in the reader's language.
 */

/** A refusal body as the auth routes answer it: better-auth's flat body, or the ADR-0112 envelope. */
type RefusalBody = { message?: string; code?: string; status?: number; error?: unknown };

/** Turns a refusal into the client's error; supplied by `createAuthClient`. */
export type ToAuthError = (error: RefusalBody, fallbackMessage?: string) => Error;

export interface LinkedAccountsTransport {
  /** The auth mount's absolute URL, e.g. `https://host/api/v1/auth`. */
  authUrl: string;
  /** The client's fetch, which carries the session. */
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  toError: ToAuthError;
  /** Navigates the browser; replaced in tests. */
  navigate?: (url: string) => void;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function refused(response: Response, toError: ToAuthError, what: string): Promise<Error> {
  const body = await readJson(response);
  const flat = body && typeof body === 'object' && !Array.isArray(body) ? (body as RefusalBody) : {};
  return toError({ ...flat, status: response.status }, `${what} failed with status ${response.status}`);
}

function asLinkedAccount(row: unknown): LinkedAccount | null {
  if (!row || typeof row !== 'object') return null;
  const { id, providerId, accountId, createdAt } = row as Record<string, unknown>;
  if (typeof id !== 'string' || typeof providerId !== 'string') return null;
  return {
    id,
    providerId,
    accountId: typeof accountId === 'string' ? accountId : '',
    ...(typeof createdAt === 'string' ? { createdAt } : {}),
  };
}

/** The three methods the client exposes, over one transport. */
export function linkedAccountsMethods(
  transport: LinkedAccountsTransport,
): Required<Pick<AuthClient, 'listLinkedAccounts' | 'unlinkAccount' | 'linkSocialAccount'>> {
  const { authUrl, fetch, toError } = transport;
  const navigate = transport.navigate ?? ((url: string) => {
    if (typeof window !== 'undefined') window.location.href = url;
  });
  const post = (path: string, body: unknown) =>
    fetch(`${authUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  return {
    async listLinkedAccounts() {
      const response = await fetch(`${authUrl}/list-accounts`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) throw await refused(response, toError, 'Listing linked accounts');
      const body = await readJson(response);
      // better-auth answers a bare array; a wrapped `{ data }` is read the same.
      const rows = Array.isArray(body)
        ? body
        : body && typeof body === 'object' && Array.isArray((body as { data?: unknown }).data)
          ? (body as { data: unknown[] }).data
          : null;
      if (!rows) throw toError({ status: response.status }, 'Listing linked accounts returned no list');
      return rows.map(asLinkedAccount).filter((row): row is LinkedAccount => row !== null);
    },

    async unlinkAccount(accountId: string) {
      const response = await post('/unlink-account', { accountId });
      if (!response.ok) throw await refused(response, toError, 'Unlinking the account');
    },

    async linkSocialAccount(providerId: string, options: LinkSocialAccountOptions = {}) {
      const response = await post('/link-social', {
        provider: providerId,
        ...(options.callbackURL ? { callbackURL: options.callbackURL } : {}),
        ...(options.errorCallbackURL ? { errorCallbackURL: options.errorCallbackURL } : {}),
      });
      if (!response.ok) throw await refused(response, toError, 'Starting the link');
      const body = await readJson(response);
      const url = body && typeof body === 'object' ? (body as { url?: unknown }).url : undefined;
      // Without the provider's address the link cannot go on: say so rather
      // than resolve and leave the button doing nothing.
      if (typeof url !== 'string' || !url) {
        throw toError({ status: response.status }, `Linking "${providerId}" did not return a redirect URL`);
      }
      navigate(url);
    },
  };
}

/**
 * The query parameter that carries a sign-in provider's id through a refused
 * sign-in to the "Linked accounts" page (framework ADR-0166 D3): the sign-in
 * page reads it beside `?error=`, and after the person signs in another way
 * the page offers to link that provider. It names a provider and never starts
 * a link by itself (D6 T2). plugin-auth's direct sign-in writes the same name.
 */
export const LINK_PROVIDER_PARAM = 'link';

/** The parameters a refusal leaves on the address it returns to. */
const REFUSAL_PARAMS = ['error', 'error_description', LINK_PROVIDER_PARAM] as const;

/**
 * The address a refused provider sign-in returns to: `base` without the
 * refusal a previous attempt left on it (`error`, `error_description`, `link`,
 * which the provider would otherwise append a second time), and with the
 * pressed provider as `link`. An address that does not parse is returned as
 * it came.
 */
export function refusalReturnURL(base: string, providerId: string): string {
  const relative = base.startsWith('/') && !base.startsWith('//');
  let url: URL;
  try {
    url = relative ? new URL(base, 'http://relative.invalid') : new URL(base);
  } catch {
    return base;
  }
  for (const name of REFUSAL_PARAMS) url.searchParams.delete(name);
  url.searchParams.set(LINK_PROVIDER_PARAM, providerId);
  return relative ? `${url.pathname}${url.search}${url.hash}` : url.toString();
}
