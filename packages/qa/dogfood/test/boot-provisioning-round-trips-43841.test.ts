// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43841] What a kernel boot sends a REMOTE database to provision the audit and
 * messaging system tables: nothing beyond the engine's own batched schema sync.
 *
 * Both plugins provision their tables at `kernel:ready` through
 * `syncObjectSchema`, one table at a time. On a remote `TursoDriver` that was
 * three sequential round trips per table, for tables `ObjectQLPlugin` had put
 * through `syncSchemasBatch` moments before, on every cold start of a hosted
 * environment.
 *
 * It runs here because the count belongs to the composition: the engine plugin,
 * both provisioning plugins and the remote driver, over a real SQLite database
 * wearing the libSQL client interface. A batch is ONE round trip, so the
 * recorder keeps single statements and batches apart.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { DriverPlugin } from '@objectstack/runtime';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { MessagingServicePlugin } from '@objectstack/service-messaging';
import { TursoDriver } from '@objectstack/driver-turso';
import { asLibsqlClient, makeLibsqlSqliteStub } from '../../../drivers/driver-turso/src/libsql-sqlite-stub.testkit.js';

const AUDIT_TABLES = [
  'sys_audit_log', 'sys_activity', 'sys_comment', 'sys_comment_reaction',
  'sys_audit_checkpoint', 'sys_audit_signing_key', 'sys_audit_amendment',
];
const MESSAGING_TABLES = [
  'sys_notification', 'sys_inbox_message', 'sys_notification_receipt', 'sys_notification_delivery',
  'sys_notification_preference', 'sys_notification_template', 'sys_http_delivery', 'sys_user_device',
  'sys_channel_account', 'sys_channel_user_link',
];
const TABLES = [...AUDIT_TABLES, ...MESSAGING_TABLES];

interface Sent { sql: string; args: unknown[] }
const shape = (stmt: unknown): Sent =>
  typeof stmt === 'string' ? { sql: stmt, args: [] } : { args: [], ...(stmt as { sql: string; args?: unknown[] }) };

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

/** One boot over the database at `file`, with every statement it sent recorded. */
async function boot(file: string) {
  const stub = makeLibsqlSqliteStub(file);
  const singles: Sent[] = [];
  const batches: Sent[][] = [];
  const client = {
    ...stub,
    execute(stmt: unknown) { singles.push(shape(stmt)); return stub.execute(stmt); },
    batch(stmts: unknown[]) { batches.push(stmts.map(shape)); return stub.batch(stmts); },
  };
  const driver = new TursoDriver({ url: 'libsql://boot.turso.io', client: asLibsqlClient(client) });
  expect(driver.transportMode).toBe('remote');

  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
  await kernel.use(new DriverPlugin(driver));
  await kernel.use(new ObjectQLPlugin({ skipSchemaSync: false }));
  await kernel.use(new AuditPlugin());
  await kernel.use(new MessagingServicePlugin({ reliableDelivery: false }));
  await kernel.bootstrap();
  let open = true;
  const shutdown = async () => {
    if (!open) return;
    open = false;
    await kernel.shutdown();
  };
  cleanups.push(shutdown);

  const tables = new Set(
    (stub.raw.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as Array<{ name: string }>).map((r) => r.name),
  );
  return { singles, batches, tables, shutdown };
}

/** The single-statement probes `RemoteTransport.syncSchema` opens with, per system table named. */
const perTableProbes = (singles: Sent[]) =>
  singles.filter(({ sql, args }) =>
    TABLES.some((t) => sql === `PRAGMA table_info("${t}")` || (sql.startsWith('SELECT name FROM sqlite_master') && args[0] === t)));

describe('boot provisioning on a remote driver (#43841)', () => {
  it('creates all 17 tables on an empty database, and probes none of them one by one on either boot', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'os-43841-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'env.db');

    const first = await boot(file);
    expect(TABLES.filter((t) => !first.tables.has(t))).toEqual([]);
    expect(perTableProbes(first.singles)).toEqual([]);
    await first.shutdown();

    const second = await boot(file);
    expect(perTableProbes(second.singles)).toEqual([]);
    // The absence above is not an unseen boot: the batched sync did look at
    // every one of these tables on this same boot.
    const batched = new Set(second.batches.flat().map(({ args }) => args[0]));
    expect(TABLES.filter((t) => !batched.has(t))).toEqual([]);
  });
});
