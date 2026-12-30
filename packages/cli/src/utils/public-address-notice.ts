// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { normalizePublicOrigin, resolveEnvPublicOrigin, type PublicOriginEnv, type PublicOriginEnvName } from '@objectstack/core';

/**
 * The remedy for a base URL that is not usable, by the variable that supplied
 * it (`null`: the built-in default). `OS_BASE_URL` is the name to set. An older
 * name is read before it, so the remedy also says to remove that one: setting
 * `OS_BASE_URL` beside it would change nothing.
 */
export function formatBaseUrlFix(source: PublicOriginEnvName | null): string {
  return '    Fix: set OS_BASE_URL to this deployment\'s public origin (e.g.\n'
    + '    https://app.example.com)'
    + (source === 'OS_AUTH_URL' || source === 'BETTER_AUTH_URL'
      ? ` and remove the variable ${source},\n`
        + '    an older name for the same setting that is read first.'
      : ', or remove the variable entirely to fall back to\n'
        + '    http://localhost:<port>.');
}

/**
 * The boot-time notice that `OS_BASE_URL` names one address and an older name
 * of the same setting names another, or `null` when they agree.
 *
 * The older name keeps winning (`PUBLIC_ORIGIN_ENV_NAMES`, `@objectstack/core`),
 * because the other order would move the links and the OAuth issuer of a
 * running deployment. An operator who set the recommended variable would
 * otherwise see it ignored without a word, so the notice says which address is
 * in use and which variable to remove. Compared as normalised origins: two
 * spellings of one address are no disagreement. An address in use that is not
 * usable is `formatUnusableAuthBaseUrlDiagnostic`'s to report, not this one's.
 */
export function formatDifferingBaseUrlNotice(env: PublicOriginEnv = process.env): string | null {
  const { origin: used, source } = resolveEnvPublicOrigin(env);
  const ignored = normalizePublicOrigin(env.OS_BASE_URL);
  if (!used || !ignored || used === ignored) return null;

  return '\n'
    + `  ⚠ OS_BASE_URL (${ignored}) is ignored: ${source} is set to another address.\n`
    + `    ${source} is an older name for the same setting and is read first, so sign-in,\n`
    + `    invitation, approval and e-mail links are built under ${used}.\n`
    + `    Fix: put the right address in OS_BASE_URL and remove ${source}.`;
}
