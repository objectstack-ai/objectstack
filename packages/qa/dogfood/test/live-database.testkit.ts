// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createHash } from 'node:crypto';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';

/**
 * An empty database of the calling test file's own on the PostgreSQL server
 * `serverUrl` names, and its drop. For a file that boots a whole stack: two such
 * boots in one database create the same platform tables. The name is derived from
 * the file's path, so no two files share one, and what a killed run left behind
 * is dropped first.
 */
export async function ownPostgresDatabase(serverUrl: string, testFileUrl: string): Promise<{ url: string; drop: () => Promise<void> }> {
  const file = relative(fileURLToPath(new URL('..', import.meta.url)), fileURLToPath(testFileUrl));
  const name = `os_lv_dogfood_${createHash('sha256').update(file).digest('hex').slice(0, 12)}`;
  const run = async (...statements: string[]) => {
    const admin = new SqlDriver({ client: 'pg', connection: serverUrl } as never);
    try {
      for (const statement of statements) await admin.execute(statement);
    } finally {
      await admin.disconnect();
    }
  };
  const drop = `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`;
  await run(drop, `CREATE DATABASE "${name}"`);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  return { url: url.toString(), drop: () => run(drop) };
}
