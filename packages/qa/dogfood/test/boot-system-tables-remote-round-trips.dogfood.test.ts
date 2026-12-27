// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A boot over a REMOTE database asks about each system table once: the tables
// `AuditPlugin` and `MessagingServicePlugin` provision at `kernel:ready` are
// not probed again after the engine's batched schema sync covered them.
//
// ## Why
//
// Both plugins call `syncObjectSchema` per object. On driver-turso's remote
// face each call is three sequential round trips, and the first visitor to an
// idle hosted environment waits for all of them. The plugins read what the
// boot sync covered from the engine (`schemaSyncCovers`,
// `@objectstack/objectql`'s `schema-sync-coverage.ts`).
//
// ## What is read, and how it is kept non-vacuous
//
// The statements the remote transport sends, at the `@libsql/client` seam. A
// `batch` is one round trip; an `execute` is one each. "No probe" is an absence,
// so each case also requires the batched sync to have named every one of the
// tables in the same boot: that is the coverage the absence rests on, and the
// proof that the recorder sees this boot's schema statements at all.
//
// The tables are the ones the two packages register, read from the registry.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { TursoDriver } from '@objectstack/driver-turso';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { DriverPlugin } from '@objectstack/runtime';
import { MessagingServicePlugin } from '@objectstack/service-messaging';

const PROVISIONING_PACKAGES = ['com.objectstack.audit', 'com.objectstack.service.messaging'];

type Statement = string | { sql: string; args?: unknown[] };
interface Sent { sql: string; args: unknown[]; batched: boolean }

/** A SQLite file behind the three `@libsql/client` members the remote transport calls, recording each statement. */
function recordingClient(file: string) {
  const db = new DatabaseSync(file);
  const sent: Sent[] = [];
  const run = (statement: Statement, batched: boolean) => {
    const sql = typeof statement === 'string' ? statement : statement.sql;
    const args = typeof statement === 'string' ? [] : [...(statement.args ?? [])];
    sent.push({ sql, args, batched });
    const prepared = db.prepare(sql);
    const bound = args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a)) as SQLInputValue[];
    const columns = prepared.columns().map((c) => String(c.name));
    if (columns.length > 0) return { rows: prepared.all(...bound), columns, rowsAffected: 0 };
    return { rows: [], columns, rowsAffected: Number(prepared.run(...bound).changes) };
  };
  const client = {
    async execute(statement: Statement) { return run(statement, false); },
    async batch(statements: Statement[]) {
      db.exec('BEGIN');
      try {
        const results = statements.map((s) => run(s, true));
        db.exec('COMMIT');
        return results;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    close() { if (db.isOpen) db.close(); },
  };
  return { client, sent };
}

const TABLE_PROBE = /^SELECT name FROM sqlite_master WHERE type='table' AND name=\?$/;
const COLUMN_PROBE = /^PRAGMA table_info\("([^"]+)"\)$/;

/** The table a schema-sync probe asks about, or `undefined` for any other statement. */
const probedTable = ({ sql, args }: Sent): string | undefined =>
  TABLE_PROBE.test(sql) ? String(args[0]) : COLUMN_PROBE.exec(sql)?.[1];

const dirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function databaseFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'os-boot-round-trips-'));
  dirs.push(dir);
  return join(dir, 'remote.db');
}

async function boot(file: string, extra: Plugin[] = []) {
  const { client, sent } = recordingClient(file);
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  const stop = async () => {
    if (kernel.getState() === 'running') await kernel.shutdown();
    client.close();
  };
  cleanups.push(stop);
  await kernel.use(new DriverPlugin(new TursoDriver({ url: 'libsql://round-trips.example.turso.io', client: client as never })));
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new MessagingServicePlugin({ reliableDelivery: false }));
  await kernel.use(new AuditPlugin());
  for (const plugin of extra) await kernel.use(plugin);
  await kernel.bootstrap();

  const engine = await kernel.getServiceAsync<ObjectQL>('objectql');
  const tables = engine.registry.getAllObjects()
    .filter((o) => PROVISIONING_PACKAGES.includes(String((o as { _packageId?: unknown })._packageId)))
    .map((o) => o.name);
  const probes = (batched: boolean) =>
    sent.filter((s) => s.batched === batched).map(probedTable).filter((t): t is string => t !== undefined && tables.includes(t));
  return { tables, batchedProbes: probes(true), singleProbes: probes(false), stop };
}

const existing = (file: string, table: string): string[] => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(`PRAGMA table_info("${table}")`).all().map((r) => String((r as { name: unknown }).name));
  } finally {
    db.close();
  }
};

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('boot over a remote database: the system tables two plugins provision', () => {
  it('creates every table on an empty database, and probes none of them one by one on either boot', async () => {
    const file = databaseFile();
    const first = await boot(file);

    // Controls: the two packages' tables are what is being read.
    expect(first.tables).toContain('sys_audit_log');
    expect(first.tables).toContain('sys_notification');
    for (const table of first.tables) expect(existing(file, table), table).toContain('id');
    expect(first.singleProbes).toEqual([]);
    await first.stop();

    const second = await boot(file);
    expect([...second.tables].sort()).toEqual([...first.tables].sort());
    // The coverage the absence below rests on: the batched sync asked about every one.
    expect([...new Set(second.batchedProbes)].sort()).toEqual([...second.tables].sort());
    expect(second.singleProbes).toEqual([]);
  }, 60_000);

  it('still provisions what the boot sync missed: a field an extension adds after it gets its column', async () => {
    const file = databaseFile();
    const late: Plugin = {
      name: 'dogfood.late-extension',
      version: '1.0.0',
      dependencies: ['com.objectstack.engine.objectql'],
      async init() {},
      async start(ctx: PluginContext) {
        // This plugin's `start()` runs after the engine's, so after its schema sync.
        ctx.getService<{ register(m: unknown): void }>('manifest').register({
          id: 'com.dogfood.late-extension',
          name: 'Late Extension',
          version: '1.0.0',
          type: 'app',
          namespace: 'late',
          objectExtensions: [{ extend: 'sys_comment', fields: { late_note: { type: 'text', label: 'Late note' } } }],
        });
      },
    };
    const { singleProbes } = await boot(file, [late]);

    expect(existing(file, 'sys_comment')).toContain('late_note');
    // …and it is the only table asked about again.
    expect([...new Set(singleProbes)]).toEqual(['sys_comment']);
  }, 60_000);
});
