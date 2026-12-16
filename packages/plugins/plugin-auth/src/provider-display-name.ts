// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The name a person reads for a sign-in provider: the one `/auth/config`
 * serves for each sign-in button (`AuthManager.getPublicConfig`), and the one
 * an administrator's unlink notice names (`admin-unlink-account.ts`). One
 * rule in one place, so the notice names a provider as its button does.
 *
 *  - an `oidcProviders` entry: its `name`, else its id with a capital first
 *    letter;
 *  - a built-in social provider: its brand name ({@link SOCIAL_PROVIDER_NAMES});
 *  - any other id (an SSO provider row, a provider no longer configured): the
 *    id with a capital first letter.
 */

/** The brand names of the built-in social providers, by provider id. */
export const SOCIAL_PROVIDER_NAMES: Readonly<Record<string, string>> = Object.freeze({
  google: 'Google',
  github: 'GitHub',
  microsoft: 'Microsoft',
  apple: 'Apple',
  facebook: 'Facebook',
  twitter: 'Twitter',
  discord: 'Discord',
  gitlab: 'GitLab',
  linkedin: 'LinkedIn',
});

const capitalized = (id: string): string => id.charAt(0).toUpperCase() + id.slice(1);

/** The display name of `providerId`, read against the deployment's `oidcProviders` entries. */
export function providerDisplayName(
  providerId: string,
  oidcProviders?: ReadonlyArray<{ providerId: string; name?: string }>,
): string {
  const entry = oidcProviders?.find((p) => p.providerId === providerId);
  if (entry) return entry.name ?? capitalized(providerId);
  return SOCIAL_PROVIDER_NAMES[providerId] ?? capitalized(providerId);
}
