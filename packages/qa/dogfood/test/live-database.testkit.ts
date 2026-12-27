// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createHash } from 'node:crypto';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';

/** A database of one test file's own, and its drop. */
export interface OwnDatabase {
  url: string;
  drop: () => Promise<void>;
}

/**
 * An empty database of the calling test file's own on the PostgreSQL server
 * `serverUrl` names, and its drop. For a file that boots a whole stack (two such
 * boots in one database create the same platform tables) or that reads the whole
 * database (another file drops its tables in the middle of the read). The name is
 * derived from the file's path, so no two files share one, and what a killed run
 * left behind is dropped first.
 */
export function ownPostgresDatabase(serverUrl: string, testFileUrl: string): Promise<OwnDatabase> {
  return ownDatabase('pg', serverUrl, testFileUrl, (name) => ({ drop: `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`, create: `CREATE DATABASE "${name}"` }));
}

/** {@link ownPostgresDatabase} on the MySQL server `serverUrl` names. */
export function ownMysqlDatabase(serverUrl: string, testFileUrl: string): Promise<OwnDatabase> {
  return ownDatabase('mysql2', serverUrl, testFileUrl, (name) => ({ drop: `DROP DATABASE IF EXISTS \`${name}\``, create: `CREATE DATABASE \`${name}\`` }));
}

async function ownDatabase(
  client: 'pg' | 'mysql2',
  serverUrl: string,
  testFileUrl: string,
  statementsFor: (name: string) => { drop: string; create: string },
): Promise<OwnDatabase> {
  const file = relative(fileURLToPath(new URL('..', import.meta.url)), fileURLToPath(testFileUrl));
  const name = `os_lv_dogfood_${createHash('sha256').update(file).digest('hex').slice(0, 12)}`;
  const run = async (...statements: string[]) => {
    const admin = new SqlDriver({ client, connection: serverUrl } as never);
    try {
      for (const statement of statements) await admin.execute(statement);
    } finally {
      await admin.disconnect();
    }
  };
  const { drop, create } = statementsFor(name);
  await run(drop, create);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  return { url: url.toString(), drop: () => run(drop) };
}
