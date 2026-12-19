// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An `oidcProviders` entry as plugin-auth takes it — the runtime provider
 * fields of ADR-0166 D2 — and the three things plugin-auth does with one:
 *
 *  1. **Entry validation** ({@link assertOidcProviderEntries}). Nothing parses
 *     `OidcProviderConfigSchema` when the server runs, so an entry reaches the
 *     vendor as the object the host wrote. This is where a bad entry is
 *     refused, at start: a function field that holds something other than a
 *     function (ADR-0166 D6 T8), an `authorizationUrlParams` name the vendor's
 *     URL builder would drop without a word (D2), and a `storeTokens` opt-in
 *     with no function `getToken` for it to qualify (ADR-0049: a declared
 *     key nothing reads is refused, never ignored). The `AuthManager`
 *     constructor runs it, and `applyConfigPatch` runs it again on the merged
 *     result, so an `auth:configure` handler's contribution (the hook fires
 *     before the manager is built) and a later patch are judged alike;
 *     `addOidcProvider` runs it on a plugin's entry alone and then, through
 *     the patch, on the merged list (`auth-manager-oidc-contributions.ts`).
 *
 *  2. **What reaches the vendor** ({@link toGenericOAuthConfig}). The static
 *     fields plus the five vendor fields of D2: `getToken`, `getUserInfo`,
 *     `accountSubject`, `authorizationUrlParams`, `disableSignUp`. Picked by
 *     name, so `overrideUserInfo`, `mapProfileToUser` and
 *     `disableImplicitSignUp` never reach the vendor whatever an untyped entry
 *     carries (D2 "What is not forwarded"), and plugin-auth's own keys
 *     (`storeTokens`, `name`, `iconUrl`) stay here.
 *
 *  3. **The token stop** ({@link withheldTokenColumns}). For an entry with a
 *     function `getToken` and no `storeTokens: true`, no token the function
 *     answers is stored, on a link or on a sign-in (D2, point 18 of
 *     "Decided here"; D6 T4). The stop sits in the `sys_account` write hooks
 *     (`account.create.before` and `account.update.before`,
 *     `auth-manager-database-hooks.ts`), never around `getToken`: the
 *     function's answer still reaches `getUserInfo` and `accountSubject`
 *     whole. Measured against better-auth 1.7.29: the vendor writes a
 *     binding's tokens through `createAccount` / `linkAccount` (create hooks)
 *     and `updateAccount` (update hooks) only, and both its link and its
 *     sign-in update carry `providerId` in the update data, which is what the
 *     stop is keyed by. The update writes an explicit NULL into every token
 *     column, so a token stored before the stop existed is cleared on the
 *     next link or sign-in rather than kept (the vendor keeps a column its
 *     update omits).
 */

import { RESERVED_AUTHORIZATION_PARAMS } from '@better-auth/core/oauth2';
import type { GenericOAuthConfig } from 'better-auth/plugins/generic-oauth';
import type { OidcProviderConfig } from '@objectstack/spec/system';

/**
 * One `oidcProviders` entry as plugin-auth takes it: the spec's published
 * entry plus the three vendor functions and the token-storage opt-in. The
 * functions are code, so they arrive only as a plugin option written in code,
 * from an `auth:configure` handler or through `AuthManager.addOidcProvider` —
 * never through a settings store, an environment variable or any metadata
 * (ADR-0166 D2).
 */
export interface OidcProviderEntry extends OidcProviderConfig {
  /**
   * Turns the authorization code into tokens, in place of the token request.
   * Answers only the person's OWN tokens, or only their id inside `raw` —
   * never a token that speaks for the organisation or its app (ADR-0166 D2,
   * D6 T4). Its answer is stored only with {@link storeTokens}.
   */
  getToken?: GenericOAuthConfig['getToken'];
  /**
   * Turns the tokens into the person's profile, in place of the userinfo
   * request. Answers an address it can stand behind, or a fresh random
   * placeholder under the `.invalid` top-level domain that never says it is
   * verified.
   */
  getUserInfo?: GenericOAuthConfig['getUserInfo'];
  /**
   * Chooses the identity's id at the vendor, which keys the binding. A stable
   * id for the person's lifetime at the vendor, never an address.
   */
  accountSubject?: GenericOAuthConfig['accountSubject'];
  /**
   * Store the tokens the entry's function {@link getToken} answers. Off by
   * default: without it no token column of a binding of this provider holds
   * anything after a link or a sign-in, while the answer still reaches
   * `getUserInfo` and `accountSubject` whole. Set it only when the vendor
   * package calls the vendor later on the person's behalf with the person's
   * own tokens. Refused at start on an entry with no function `getToken`.
   */
  storeTokens?: boolean;
}

/** The function fields of an entry, each refused at start when present and not a function. */
export const OIDC_PROVIDER_FUNCTION_FIELDS = ['getToken', 'getUserInfo', 'accountSubject'] as const;

/**
 * The `sys_account` token columns the stop clears, by the vendor's field
 * name: the three tokens and both expiries. `scope` is not a credential and
 * is left as the vendor writes it.
 */
export const OIDC_PROVIDER_TOKEN_FIELDS = [
  'accessToken',
  'refreshToken',
  'idToken',
  'accessTokenExpiresAt',
  'refreshTokenExpiresAt',
] as const;

const RESERVED = new Set<string>(RESERVED_AUTHORIZATION_PARAMS);

function entryName(entry: unknown, index: number): string {
  const id = (entry as { providerId?: unknown } | null | undefined)?.providerId;
  return typeof id === 'string' && id ? `"${id}"` : `#${index}`;
}

/** The refusals one entry earns, each naming the field and the remedy. */
function entryProblems(entry: unknown): string[] {
  if (entry === null || typeof entry !== 'object') return ['is not an object'];
  const e = entry as Record<string, unknown>;
  const problems: string[] = [];
  for (const field of OIDC_PROVIDER_FUNCTION_FIELDS) {
    if (e[field] !== undefined && typeof e[field] !== 'function') {
      problems.push(
        `${field} is ${e[field] === null ? 'null' : typeof e[field]}, not a function — a provider function is code ` +
          'and comes only from a plugin option written in code, an auth:configure handler or addOidcProvider; remove the ' +
          'field or pass the function',
      );
    }
  }
  const params = e.authorizationUrlParams;
  if (params !== undefined) {
    if (params === null || typeof params !== 'object' || Array.isArray(params)) {
      problems.push('authorizationUrlParams must be a map of parameter names to string values');
    } else {
      for (const [name, value] of Object.entries(params as Record<string, unknown>)) {
        if (RESERVED.has(name)) {
          problems.push(
            `authorizationUrlParams names "${name}", which the sign-in flow sets itself and the authorization URL ` +
              `builder would drop without a word (reserved: ${[...RESERVED].join(', ')}); remove it, or front the ` +
              'provider with a relay route that renames the parameter',
          );
        } else if (typeof value !== 'string') {
          problems.push(`authorizationUrlParams.${name} must be a string`);
        }
      }
    }
  }
  if (e.disableSignUp !== undefined && typeof e.disableSignUp !== 'boolean') {
    problems.push('disableSignUp must be true or false');
  }
  if (e.storeTokens !== undefined) {
    if (typeof e.storeTokens !== 'boolean') {
      problems.push('storeTokens must be true or false');
    } else if (typeof e.getToken !== 'function') {
      problems.push(
        'storeTokens is set but the entry has no getToken function, and storeTokens means nothing without one ' +
          '(tokens from the provider\'s own token request are stored as always); remove storeTokens',
      );
    }
  }
  return problems;
}

/**
 * Entry validation for `oidcProviders`, at start and on every patch that
 * carries the list: throws one error naming every refused entry, its field
 * and the remedy. An absent list passes.
 */
export function assertOidcProviderEntries(entries: unknown): void {
  if (entries === undefined || entries === null) return;
  if (!Array.isArray(entries)) {
    throw new Error('[auth] oidcProviders must be an array of provider entries.');
  }
  const problems = entries.flatMap((entry, index) =>
    entryProblems(entry).map((why) => `oidcProviders entry ${entryName(entry, index)}: ${why}`),
  );
  if (problems.length > 0) {
    throw new Error(`[auth] invalid oidcProviders: ${problems.join('; ')}.`);
  }
}

/**
 * The vendor generic-OAuth config for one entry: the static fields and the
 * five forwarded fields of ADR-0166 D2, picked by name. Nothing else an entry
 * carries reaches the vendor.
 */
export function toGenericOAuthConfig(p: OidcProviderEntry): GenericOAuthConfig {
  return {
    providerId: p.providerId,
    ...(p.discoveryUrl ? { discoveryUrl: p.discoveryUrl } : {}),
    ...(p.issuer ? { issuer: p.issuer } : {}),
    ...(p.authorizationUrl ? { authorizationUrl: p.authorizationUrl } : {}),
    ...(p.tokenUrl ? { tokenUrl: p.tokenUrl } : {}),
    ...(p.userInfoUrl ? { userInfoUrl: p.userInfoUrl } : {}),
    clientId: p.clientId,
    clientSecret: p.clientSecret,
    ...(p.scopes ? { scopes: p.scopes } : {}),
    ...(p.pkce != null ? { pkce: p.pkce } : {}),
    ...(p.getToken ? { getToken: p.getToken } : {}),
    ...(p.getUserInfo ? { getUserInfo: p.getUserInfo } : {}),
    ...(p.accountSubject ? { accountSubject: p.accountSubject } : {}),
    ...(p.authorizationUrlParams ? { authorizationUrlParams: { ...p.authorizationUrlParams } } : {}),
    ...(p.disableSignUp != null ? { disableSignUp: p.disableSignUp } : {}),
  };
}

/**
 * The token columns to clear on a `sys_account` write, or `undefined` when
 * the write is left as it is. Cleared when the row's `providerId` names an
 * entry with a function `getToken` and no `storeTokens: true`; every token
 * column is set to an explicit NULL, so an update clears what an earlier
 * write stored. Read on every write, against the entries in force then.
 */
export function withheldTokenColumns(
  entries: readonly unknown[] | undefined,
  write: { providerId?: unknown } | null | undefined,
): Record<(typeof OIDC_PROVIDER_TOKEN_FIELDS)[number], null> | undefined {
  const providerId = write?.providerId;
  if (typeof providerId !== 'string' || !providerId || !entries?.length) return undefined;
  const entry = entries.find(
    (e) => (e as { providerId?: unknown } | null | undefined)?.providerId === providerId,
  ) as OidcProviderEntry | undefined;
  if (!entry || typeof entry.getToken !== 'function' || entry.storeTokens === true) return undefined;
  return {
    accessToken: null,
    refreshToken: null,
    idToken: null,
    accessTokenExpiresAt: null,
    refreshTokenExpiresAt: null,
  };
}
