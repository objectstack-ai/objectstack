// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// How many database round trips a kernel REBUILD waits for, with a ceiling.
//
// ## Why
//
// A hosted environment that went idle is rebuilt while its next visitor waits,
// over a remote database where every statement is a network round trip. A boot
// check that reads one row looks free on local SQLite, and the sum of such
// checks grows unseen. This file is where it is seen.
//
// ## What is counted
//
// Round trips at the `@libsql/client` seam of the remote transport: an
// `execute` is one, a `batch` is one. Counted on the second boot over one
// database file, from the first statement to `kernel:listening`, which is what
// a visitor waits for. The count is of statements, not of time, so it does not
// depend on the machine.
//
// ## When the ceiling fails
//
// The failure lists the statements of this boot, most frequent first. If the
// new trip only reads and reports, hand it to `runAfterBoot`
// (`@objectstack/core`). If it asks what another check already asked, read it
// once. Raise the ceiling only for a trip that a request has to wait for, and
// say which one in the change. Lower it when the count falls.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext, afterBootSettled } from '@objectstack/core';
import { TursoDriver } from '@objectstack/driver-turso';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { DriverPlugin } from '@objectstack/runtime';
import { AutomationServicePlugin } from '@objectstack/service-automation';
import { MessagingServicePlugin } from '@objectstack/service-messaging';

/**
 * The most round trips a rebuild of this composition may wait for. Measured:
 * 133 in each of 9 runs, four at a time. The margin of 2 is for work the boot
 * starts without waiting for it, whose statement may land on either side of the
 * count. See "When the ceiling fails".
 */
const REBUILD_ROUND_TRIP_CEILING = 133 + 2;

type Statement = string | { sql: string; args?: unknown[] };

/** A SQLite file behind the `@libsql/client` members the remote transport calls, recording each round trip. */
function countingClient(file: string) {
  const db = new DatabaseSync(file);
  const trips: string[] = [];
  const run = (statement: Statement) => {
    const sql = typeof statement === 'string' ? statement : statement.sql;
    const args = typeof statement === 'string' ? [] : [...(statement.args ?? [])];
    const prepared = db.prepare(sql);
    const bound = args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a)) as SQLInputValue[];
    const columns = prepared.columns().map((c) => String(c.name));
    if (columns.length > 0) return { rows: prepared.all(...bound), columns, rowsAffected: 0 };
    return { rows: [], columns, rowsAffected: Number(prepared.run(...bound).changes) };
  };
  const client = {
    async execute(statement: Statement) {
      trips.push(typeof statement === 'string' ? statement : statement.sql);
      return run(statement);
    },
    async batch(statements: Statement[]) {
      trips.push(`batch of ${statements.length}`);
      db.exec('BEGIN');
      try {
        const results = statements.map(run);
        db.exec('COMMIT');
        return results;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    close() { if (db.isOpen) db.close(); },
  };
  return { client, trips };
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function boot(file: string, rootDir: string) {
  const { client, trips } = countingClient(file);
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  const stop = async () => {
    if (kernel.getState() === 'running') await kernel.shutdown();
    client.close();
  };
  cleanups.push(stop);

  let context!: PluginContext;
  let waitedFor: string[] | undefined;
  // First in, so its `kernel:listening` handler runs before the after-boot queue opens.
  const recorder: Plugin = {
    name: 'dogfood.round-trip-recorder',
    version: '1.0.0',
    async init(ctx) {
      context = ctx;
      ctx.hook('kernel:listening', () => { waitedFor = [...trips]; });
    },
  };
  const plugins = [
    recorder,
    new DriverPlugin(new TursoDriver({ url: 'libsql://rebuild.example.turso.io', client: client as never })),
    new ObjectQLPlugin(),
    new MetadataPlugin({ watch: false, config: { bootstrap: 'lazy' }, rootDir }),
    new PlatformObjectsPlugin(),
    new AuthPlugin({ secret: 'rebuild-round-trips-test-secret-32-chars', baseUrl: 'http://localhost:3000', registerRoutes: false }),
    new SecurityPlugin(),
    new SharingServicePlugin(),
    new MessagingServicePlugin({ reliableDelivery: false }),
    new AuditPlugin(),
    new AutomationServicePlugin(),
  ];
  for (const plugin of plugins) await kernel.use(plugin as Plugin);
  await kernel.bootstrap();
  await afterBootSettled(context);
  if (!waitedFor) throw new Error('kernel:listening did not fire: nothing was counted');
  return { waitedFor, all: trips, stop };
}

/** The statements of a boot, most frequent first, for the failure message. */
function tally(trips: string[]): string {
  const counts = new Map<string, number>();
  for (const sql of trips) {
    const line = sql.replace(/\s+/g, ' ').slice(0, 160);
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([sql, n]) => `${String(n).padStart(4)}  ${sql}`).join('\n');
}

describe('a kernel rebuild over a remote database', () => {
  it('waits for no more round trips than the ceiling, and leaves the reports for after the boot', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'os-rebuild-round-trips-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'remote.db');

    const first = await boot(file, dir);
    await first.stop();
    const rebuild = await boot(file, dir);

    // Controls: the first boot created the database, and the rebuild found it
    // and still read rows.
    expect(rebuild.waitedFor.length).toBeLessThan(first.waitedFor.length);
    expect(rebuild.waitedFor.filter((sql) => sql.includes('sys_organization')).length).toBeGreaterThan(0);

    expect(
      rebuild.waitedFor.length,
      `a rebuild waits for ${rebuild.waitedFor.length} database round trips:\n${tally(rebuild.waitedFor)}`,
    ).toBeLessThanOrEqual(REBUILD_ROUND_TRIP_CEILING);
    // The reports still run, on the same client, once nobody waits.
    expect(rebuild.all.length).toBeGreaterThan(rebuild.waitedFor.length);
  }, 60_000);
});
