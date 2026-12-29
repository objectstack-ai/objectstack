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
 * datasource's password with a database an operator named. The name is set only
 * for a declared URL with no login credential in it
 * (`ResolvedProjectDatabaseUrl.credentialDatasource`). Any other declared URL
 * is handed on as `-NAME URL`: declared, with no variable to read. That URL may
 * carry a credential, so it is written and compared redacted.
 *
 * Same naming and ownership rule as `internal-ceremony-database-channel.ts`:
 * private to the two processes, undocumented, and the parent OWNS the variable
 * in the child env, set or deleted.
 */

import type { ResolvedProjectDatabaseUrl } from '@objectstack/runtime';
import { redactUrlCredentials } from '@objectstack/spec/data';

export const INTERNAL_DEFAULT_DATASOURCE_ENV = 'OS_INTERNAL_DEFAULT_DATASOURCE';

/** Write the channel into a `serve` child's environment, or make sure it is absent. */
export function writeDefaultDatasourceChannel(
  env: NodeJS.ProcessEnv,
  resolved: Pick<ResolvedProjectDatabaseUrl, 'url' | 'credentialDatasource'> & Partial<Pick<ResolvedProjectDatabaseUrl, 'datasourceName'>>,
): void {
  if (resolved.credentialDatasource) {
    env[INTERNAL_DEFAULT_DATASOURCE_ENV] = `${resolved.credentialDatasource} ${resolved.url}`;
  } else if (resolved.datasourceName) {
    env[INTERNAL_DEFAULT_DATASOURCE_ENV] = `-${resolved.datasourceName} ${redactUrlCredentials(resolved.url)}`;
  } else {
    delete env[INTERNAL_DEFAULT_DATASOURCE_ENV];
  }
}

/**
 * Read the channel: the declared datasource `OS_DATABASE_URL` was resolved
 * from, or `undefined` when no parent named one or the URL is another one.
 */
export function readDefaultDatasourceChannel(env: NodeJS.ProcessEnv): string | undefined {
  const name = readChannel(env);
  return name?.startsWith('-') ? undefined : name;
}

/**
 * The declared datasource `OS_DATABASE_URL` was resolved from, whether or not
 * its password has a variable to read. The empty string when a parent resolved
 * the URL from the project and no name came with it.
 */
export function readDefaultDatasourceDeclared(env: NodeJS.ProcessEnv): string | undefined {
  return readChannel(env)?.replace(/^-/, '') ?? (readProjectDatabaseChannel(env) ? '' : undefined);
}

/** The name as the channel carries it. */
function readChannel(env: NodeJS.ProcessEnv): string | undefined {
  const value = env[INTERNAL_DEFAULT_DATASOURCE_ENV];
  const split = value?.indexOf(' ') ?? -1;
  if (value === undefined || split <= 0 || !env.OS_DATABASE_URL) return undefined;
  const name = value.slice(0, split);
  const url = name.startsWith('-') ? redactUrlCredentials(env.OS_DATABASE_URL) : env.OS_DATABASE_URL;
  return value.slice(split + 1) === url ? name : undefined;
}

/**
 * [#46604] The second fact the child cannot read off a URL: whether the PROJECT
 * resolved it (its declared default datasource, its default database file) or
 * an operator named it (`--database`, `--fresh`, `$OS_DATABASE_URL`). An
 * operator's URL wins over the project's declared default datasource, so the
 * child must not take the project's own answer for one. Carries the URL it
 * speaks of, under the same rules as the channel above.
 */
export const INTERNAL_PROJECT_DATABASE_ENV = 'OS_INTERNAL_PROJECT_DATABASE';

/** Write it into a `serve` child's environment, or make sure it is absent. */
export function writeProjectDatabaseChannel(
  env: NodeJS.ProcessEnv,
  resolved: Pick<ResolvedProjectDatabaseUrl, 'url' | 'source'>,
): void {
  if (resolved.source === 'explicit' || resolved.source === 'env') delete env[INTERNAL_PROJECT_DATABASE_ENV];
  else env[INTERNAL_PROJECT_DATABASE_ENV] = resolved.url;
}

/** Did a parent resolve this process's `OS_DATABASE_URL` from the project itself? */
export function readProjectDatabaseChannel(env: NodeJS.ProcessEnv): boolean {
  const url = env[INTERNAL_PROJECT_DATABASE_ENV];
  return url !== undefined && url !== '' && url === env.OS_DATABASE_URL;
}
