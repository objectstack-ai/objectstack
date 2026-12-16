// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the "Linked accounts" page draws, worked out from two reads and the
 * page's address (framework ADR-0166 D5): the person's own sign-in rows
 * (`listLinkedAccounts()`), the sign-in methods the deployment serves
 * (`/auth/config`'s `socialProviders`), and the `?link=` / `?error=` a sign-in
 * or a link left on the address. Pure, so the page computes nothing itself.
 */

import { CREDENTIAL_PROVIDER_ID, type AuthSocialProvider, type LinkedAccount } from '@object-ui/auth';

/** A sign-in method the deployment serves, as the page names it. */
export interface ServedProvider {
  id: string;
  name: string;
}

/** One linked row: the account and the name it is shown by. */
export interface LinkedRow {
  account: LinkedAccount;
  /** The served name, or the provider id when the deployment no longer serves it. */
  name: string;
}

export interface LinkedAccountsView {
  /** The password row, when the person has one. It is shown, never unlinked. */
  password: LinkedAccount | null;
  /** Every other row: the identities linked to the person's account. */
  linked: LinkedRow[];
  /** Served methods the person has not linked, in the order `/auth/config` lists them. */
  offered: ServedProvider[];
  /**
   * The person has one way in left, password included: better-auth refuses to
   * unlink the last account (`FAILED_TO_UNLINK_LAST_ACCOUNT`), so the page
   * does not offer it.
   */
  lastWayIn: boolean;
}

/** The enabled methods a deployment serves, by id. A provider without a name is named by its id. */
export function servedProviders(providers: readonly AuthSocialProvider[] | undefined): ServedProvider[] {
  const out: ServedProvider[] = [];
  const seen = new Set<string>();
  for (const p of providers ?? []) {
    if (!p || p.enabled === false || typeof p.id !== 'string' || !p.id || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push({ id: p.id, name: typeof p.name === 'string' && p.name.trim() ? p.name : p.id });
  }
  return out;
}

export function linkedAccountsView(
  accounts: readonly LinkedAccount[],
  served: readonly ServedProvider[],
): LinkedAccountsView {
  const nameOf = new Map(served.map((p) => [p.id, p.name]));
  const password = accounts.find((a) => a.providerId === CREDENTIAL_PROVIDER_ID) ?? null;
  const linked = accounts
    .filter((a) => a.providerId !== CREDENTIAL_PROVIDER_ID)
    .map((account) => ({ account, name: nameOf.get(account.providerId) ?? account.providerId }));
  const linkedIds = new Set(linked.map((row) => row.account.providerId));
  return {
    password,
    linked,
    offered: served.filter((p) => !linkedIds.has(p.id)),
    lastWayIn: accounts.length <= 1,
  };
}

/**
 * What the page says on arrival, read from `?link=` (ADR-0166 D3, D6 T2):
 *
 *  - `none`: no `link`, or it names a method already linked;
 *  - `confirm`: it names a method this person can link: the page asks them,
 *    and the link starts only when they press it;
 *  - `choose`: `link` is present but empty, which is how the sign-in page
 *    sends a person whose refused method it could not name: the page points
 *    at the list below and picks nothing;
 *  - `unknown`: it names a method this deployment does not serve. The value is
 *    never shown.
 *
 * A refusal on the address (`?error=`) is said instead of any of these.
 */
export type LinkArrival =
  | { kind: 'none' }
  | { kind: 'confirm'; provider: ServedProvider }
  | { kind: 'choose' }
  | { kind: 'unknown' };

export function linkArrival(link: string | null, view: LinkedAccountsView): LinkArrival {
  if (link === null) return { kind: 'none' };
  const id = link.trim();
  if (!id) return { kind: 'choose' };
  const provider = view.offered.find((p) => p.id === id);
  if (provider) return { kind: 'confirm', provider };
  if (view.linked.some((row) => row.account.providerId === id)) return { kind: 'none' };
  return { kind: 'unknown' };
}

/**
 * The refusal a link came back with (`?error=`), as the page names it. Only
 * better-auth's three link refusals have their own sentences, the same ones the
 * sign-in page uses (`auth.login.errors.link*`); any other code reads as the
 * general "could not be linked" one. Nothing from the address is shown as it
 * came: `providerName` is the served name of the `?link=` id, or `null`.
 */
export interface LinkRefusal {
  key: string;
  defaultValue: string;
  providerName: string | null;
}

const LINK_REFUSAL_COPY: Readonly<Record<string, { key: string; defaultValue: string }>> = {
  email_does_not_match: {
    key: 'auth.login.errors.linkEmailMismatch',
    defaultValue:
      "The account was not linked: its email address doesn't match the one on the account you're signed in with. Link an account that uses the same email address.",
  },
  account_already_linked_to_different_user: {
    key: 'auth.login.errors.linkAlreadyLinkedToOtherUser',
    defaultValue:
      'The account was not linked: it is already linked to a different user of this system. Link a different account, or sign in as the user it is linked to and unlink it there first.',
  },
  unable_to_link_account: {
    key: 'auth.login.errors.linkUnableToLink',
    defaultValue:
      'The account could not be linked. Check that its email address is verified with that sign-in service, then try again. If it still fails, ask your administrator.',
  },
};

export function linkRefusal(
  error: string | null,
  link: string | null,
  served: readonly ServedProvider[],
): LinkRefusal | null {
  if (!error) return null;
  const copy = Object.prototype.hasOwnProperty.call(LINK_REFUSAL_COPY, error)
    ? LINK_REFUSAL_COPY[error]
    : LINK_REFUSAL_COPY.unable_to_link_account;
  const providerName = (link && served.find((p) => p.id === link)?.name) || null;
  return { ...copy, providerName };
}

/** better-auth's refusal of an unlink from a session older than its fresh age. */
export const SESSION_NOT_FRESH = 'SESSION_NOT_FRESH';

/** better-auth's refusal to unlink the last account. */
export const FAILED_TO_UNLINK_LAST_ACCOUNT = 'FAILED_TO_UNLINK_LAST_ACCOUNT';

/** The thrown value's `code`, when the client carried one. */
export function refusalCode(err: unknown): string | undefined {
  const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

/** The page's own address with no query: where a link returns to, done or refused. */
export function pageReturnURL(location: { origin: string; pathname: string }): string {
  return `${location.origin}${location.pathname}`;
}
