// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The environment names the platform keeps for itself.
 *
 * Metadata may name a credential (a connector's `auth.credentialRef`, an `api`
 * flow's `config.secretRef`), and in the open tier such a reference is read from
 * the environment variable of that name. A reference in metadata names a
 * credential of the app, never a setting of the platform. This module is the one
 * place that says which names are the platform's: the automation service asks it
 * before it reads the environment, and the authoring rules
 * `connector-credential-platform-name` and `flow-secret-platform-name`
 * (`@objectstack/lint`) ask it where the name is written.
 *
 * The older bare names are held complete by
 * `packages/types/src/platform-env-names.pin.test.ts`, which reads the sources:
 * an unprefixed name read anywhere there is on {@link PLATFORM_ENV_OLDER_NAMES}
 * or on that test's list of names left open, with its reason. A name only a client
 * library reads is on that test's second list.
 *
 * Pure; imports nothing.
 */

/** Every name that starts with one of these is the platform's. */
export const PLATFORM_ENV_PREFIXES: readonly string[] = Object.freeze(['OS_', 'OBJECTSTACK_']);

/** The platform's own settings that carry no prefix. */
export const PLATFORM_ENV_OLDER_NAMES: readonly string[] = Object.freeze([
  'AUTH_SECRET',
  'BETTER_AUTH_SECRET',
  'DATABASE_URL',
  'PGPASSWORD',
  'TURSO_AUTH_TOKEN',
  'TURSO_DATABASE_URL',
]);

/**
 * Whether `name` is a setting of the platform, in any case (an environment may
 * ignore case). Judged as the environment reads it.
 */
export function isPlatformEnvName(name: string): boolean {
  const upper = name.split('\0', 1)[0]!.toUpperCase();
  return PLATFORM_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix)) || PLATFORM_ENV_OLDER_NAMES.includes(upper);
}

/** The most of a reference that is no plain name {@link shownCredentialReference} prints. */
const SHOWN_LENGTH = 80;

/**
 * A credential reference in quotes, for a sentence a person reads. A name of ASCII
 * letters, digits, `_`, `-` and `.` is shown whole. In any other text only
 * printable ASCII other than a space, `'` and `\` is shown as written, the rest as
 * `\uXXXX`, and a long one is cut with `…`: what an author wrote as a reference
 * never reads as words of the sentence around it.
 */
export function shownCredentialReference(ref: string): string {
  if (/^[A-Za-z0-9_.-]*$/.test(ref)) return `'${ref}'`;
  let shown = '';
  for (const unit of ref.split('')) {
    const next = /[!-&(-[\]-~]/.test(unit) ? unit : `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`;
    if (shown.length + next.length > SHOWN_LENGTH) return `'${shown}…'`;
    shown += next;
  }
  return `'${shown}'`;
}

/**
 * Why a reference to `name` is not read from the environment, and what to do.
 * The same sentence at every door, whether or not the variable is set. No
 * closing full stop, so a caller can end or continue it.
 */
export function platformEnvNameReason(name: string): string {
  return `credential ${shownCredentialReference(name)} names a setting of the platform, never a credential of the app. Give the credential a `
    + "name of its own, such as 'BILLING_API_TOKEN', and set its value under that name";
}

/**
 * What no environment variable's name holds: a control character, `=`, or half of
 * a surrogate pair. ⛔ Not the letters-digits-underscore grammar: a host's variable
 * may have a dash or a dot.
 */
const NO_VARIABLE_NAME = /[\p{Cc}\p{Cs}=]/u;

/**
 * Why the environment is not read for the reference `ref`, and what to do:
 * {@link platformEnvNameReason} for a name of the platform, a sentence of its own
 * for a reference that is no variable name, `undefined` for one that is read. The
 * environment arm asks this before it reads, and each door that explains a
 * reference with no value asks it for its words. No closing full stop.
 */
export function unreadEnvReferenceReason(ref: string): string | undefined {
  if (isPlatformEnvName(ref)) return platformEnvNameReason(ref);
  if (!NO_VARIABLE_NAME.test(ref)) return undefined;
  return `credential ${shownCredentialReference(ref)} is not a name an environment variable can have. Give the credential a name of its own, `
    + "such as 'BILLING_API_TOKEN', and set its value under that name, or answer this one from a stored credential or the "
    + "host's credential resolver, where the server has them";
}
