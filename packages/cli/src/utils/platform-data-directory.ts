// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import path from 'node:path';

/**
 * The platform's data directory for a project: where its default database is,
 * by the ONE shared resolution (`resolveProjectDatabaseUrl`), which `OS_HOME`
 * moves. Handed to the datasource connection service, whose own default is
 * `.objectstack/data` under the working directory.
 *
 * Only `OS_HOME` of the environment is read: a database named by
 * `OS_DATABASE_URL` says where the data is, not where this directory is.
 */
export async function platformDataDirectory(
  projectRoot: string | undefined,
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  const { resolveProjectDatabaseUrl } = await import('@objectstack/runtime');
  const { url } = resolveProjectDatabaseUrl({ projectRoot, env: { OS_HOME: env.OS_HOME } });
  return path.dirname(url.slice('file:'.length));
}
