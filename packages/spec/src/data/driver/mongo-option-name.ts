// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How `MongoClient` reads the names inside the mongodb driver's `options`.
 *
 * Measured on `mongodb@7.10.0`, each name written in another letter case:
 *
 *  - an option name, directly under `options`, is read in ANY letter case
 *    (`PROXYPASSWORD`, `Auth`, `AuthMechanismProperties`): the client collects
 *    the options into a map keyed by the lower-cased name. `autoEncryption` is
 *    recognised the same way, and the client then refuses to start unless the
 *    name is also there as documented;
 *  - every name BELOW that is read as documented and in no other case:
 *    `auth.password`, the members of `authMechanismProperties`, and in
 *    `autoEncryption` its blocks, the provider names and their members. In
 *    another case the client refuses the block or ignores the name;
 *  - one option written twice in two letter cases: the LAST in the object wins,
 *    whole. A value of `null` or `undefined` does not count.
 *
 * This is the one place the first rule is written; the write refusal
 * (`common.zod.ts`), the read redaction (`datasource-credential-redaction.ts`)
 * and the save's carry-forward (`kernel/metadata-type-redaction.ts`) ask it.
 */

/** Every key of `options` the client reads as the option `name`, as written there. */
export function mongoOptionSpellings(options: unknown, name: string): string[] {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return [];
  return Object.keys(options).filter((key) => key.toLowerCase() === name.toLowerCase());
}
