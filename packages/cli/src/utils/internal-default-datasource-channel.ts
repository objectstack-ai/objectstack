// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The CLI's INTERNAL parent-to-child channel for the project's declared
 * default datasource (#41907).
 *
 * `os start` and `os dev` resolve the project's database once
 * (`resolveProjectDatabaseUrl`, `@objectstack/runtime`) and hand their `serve`
 * child its URL as `OS_DATABASE_URL`. A URL alone cannot say where it came
 * from: when the parent read it from a datasource the project declares, that
 * datasource's password lives in `OS_DATASOURCE_<NAME>_PASSWORD`, and the child
 * needs the NAME to read it. When an operator typed the URL, no such variable
 * applies.
 *
 * The channel carries the name and the URL it belongs to, `NAME URL`, and the
 * child believes it only while `OS_DATABASE_URL` is still that URL. So a copy
 * inherited by some other `os serve` that was given its own URL never pairs a
 * datasource's password with a database an operator named. It never carries a
 * secret: the name is set only for a declared URL with no credential in it
 * (`ResolvedProjectDatabaseUrl.credentialDatasource`).
 *
 * Same naming and ownership rule as `internal-ceremony-database-channel.ts`:
 * private to the two processes, undocumented, and the parent OWNS the variable
 * in the child env, set or deleted.
 */

import type { ResolvedProjectDatabaseUrl } from '@objectstack/runtime';

export const INTERNAL_DEFAULT_DATASOURCE_ENV = 'OS_INTERNAL_DEFAULT_DATASOURCE';

/** Write the channel into a `serve` child's environment, or make sure it is absent. */
export function writeDefaultDatasourceChannel(
  env: NodeJS.ProcessEnv,
  resolved: Pick<ResolvedProjectDatabaseUrl, 'url' | 'credentialDatasource'>,
): void {
  if (resolved.credentialDatasource) {
    env[INTERNAL_DEFAULT_DATASOURCE_ENV] = `${resolved.credentialDatasource} ${resolved.url}`;
  } else {
    delete env[INTERNAL_DEFAULT_DATASOURCE_ENV];
  }
}

/**
 * Read the channel: the declared datasource `OS_DATABASE_URL` was resolved
 * from, or `undefined` when no parent named one or the URL is another one.
 */
export function readDefaultDatasourceChannel(env: NodeJS.ProcessEnv): string | undefined {
  const value = env[INTERNAL_DEFAULT_DATASOURCE_ENV];
  const split = value?.indexOf(' ') ?? -1;
  if (value === undefined || split <= 0) return undefined;
  return value.slice(split + 1) === env.OS_DATABASE_URL ? value.slice(0, split) : undefined;
}
