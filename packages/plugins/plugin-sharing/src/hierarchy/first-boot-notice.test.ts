// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The line of the first boot on which a declared record depth begins to apply:
// who is named, when nothing is said, and that it is said once. On a real engine
// over a SQLite FILE, opened again for the boots after the first.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectKernel, runAfterBoot, afterBootSettled, type PluginContext } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SysMigration } from '@objectstack/platform-objects/system';
import * as ledger from '@objectstack/spec/system';
import { declaredDepths, noticeRecordDepthsApply, recordDepthsApplyNotice, RECORD_DEPTHS_APPLY_ID } from './first-boot-notice.js';
import { installHierarchy } from './hierarchy-wiring.js';

const SETS = [
  { name: 'sales_lead', objects: { deal: { allowRead: true, readScope: 'unit_and_below', writeScope: 'unit' }, account: { allowRead: true, readScope: 'own_and_reports' } } },
  { name: 'support', objects: { ticket: { allowRead: true, readScope: 'unit' } } },
  { name: 'plain', objects: { deal: { allowRead: true, readScope: 'own' }, ticket: { allowRead: true, readScope: 'org' } } },
];

let dir: string;
let open: ObjectQL[];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'first-boot-notice-')); open = []; });
afterEach(async () => {
  for (const engine of open) await (engine as unknown as { destroy?: () => Promise<void> }).destroy?.();
  rmSync(dir, { recursive: true, force: true });
});

/** One boot on the file: the engine up and its tables there. */
async function boot(): Promise<ObjectQL> {
  const engine = new ObjectQL();
  open.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'app.db') }, useNullAsDefault: true }) as never, true);
  await engine.init();
  engine.registerApp({ id: 'platform-objects', name: 'Platform', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysMigration] } as never);
  await engine.syncSchemas();
  return engine;
}

async function notice(engine: ObjectQL, options: { sets?: unknown; distributionResolver?: boolean } = {}) {
  const warn = vi.fn();
  const outcome = await noticeRecordDepthsApply({
    engine: engine as never, metadata: { list: async () => ('sets' in options ? options.sets : SETS) },
    distributionResolver: options.distributionResolver ?? false, logger: { warn },
  });
  return { outcome, lines: warn.mock.calls.map(([line]) => String(line)) };
}

const receipt = async (engine: ObjectQL): Promise<any> => {
  const row: any = await (engine as any).findOne('sys_migration', { where: { id: RECORD_DEPTHS_APPLY_ID }, context: { isSystem: true } });
  return row && { ...row, details: JSON.parse(row.details) };
};

describe('a database an earlier release created', () => {
  beforeEach(async () => { await boot(); });

  it('names each permission set and its objects in one line, once', async () => {
    const first = await notice(await boot());
    expect(first.outcome).toBe('told');
    expect(first.lines).toHaveLength(1);
    expect(first.lines[0]).toContain("'sales_lead' (account, deal); 'support' (ticket)");
    expect(first.lines[0]).not.toContain('plain');
    expect(first.lines[0]).toContain('`os migrate record-depth`');
    expect(first.lines[0]).not.toContain('\n');

    const second = await boot();
    expect(await notice(second)).toEqual({ outcome: 'settled_before', lines: [] });
    expect(await receipt(second)).toMatchObject({
      verified_at: null, blocking: 0,
      details: { outcome: 'told', permissionSets: [{ permissionSet: 'sales_lead', objects: ['account', 'deal'] }, { permissionSet: 'support', objects: ['ticket'] }] },
    });
  });

  it('says nothing when no set declares a depth, nor later when one is authored: that is no upgrade', async () => {
    expect(await notice(await boot(), { sets: [SETS[2]] })).toEqual({ outcome: 'nothing_declared', lines: [] });
    expect(await notice(await boot())).toEqual({ outcome: 'settled_before', lines: [] });
  });

  it('says nothing where a distribution’s resolver applied the depths already', async () => {
    const engine = await boot();
    expect(await notice(engine, { distributionResolver: true })).toEqual({ outcome: 'distribution_resolver', lines: [] });
    expect((await receipt(engine)).details).toEqual({ outcome: 'distribution_resolver' });
  });

  it('records nothing when the permission sets cannot be read, and the next boot says the line', async () => {
    const engine = await boot();
    expect(await notice(engine, { sets: undefined })).toEqual({ outcome: 'unreadable', lines: [] });
    expect(await receipt(engine)).toBeNull();
    expect((await notice(await boot())).outcome).toBe('told');
  });
});

describe('the row in the deployment ledger is no migration', () => {
  it('it opens no gate that reads the ledger, and bears the id of no migration a reader asks for', async () => {
    const engine = await boot();
    await notice(engine);
    const row = await receipt(engine);
    expect(ledger.isDataMigrationFlagVerified(row)).toBe(false);
    expect(ledger.authorisesIrreversibleAction(row)).toBe(false);
    // Every reader asks by one id. These are the ids the platform's gates ask for.
    const asked = Object.entries(ledger).filter(([name]) => name.endsWith('_MIGRATION_ID')).map(([, id]) => id);
    expect(asked.length).toBeGreaterThan(3);
    expect(asked).not.toContain(RECORD_DEPTHS_APPLY_ID);
    expect(ledger.CREATION_ATTESTED_MIGRATION_IDS).not.toContain(RECORD_DEPTHS_APPLY_ID);
  });
});

describe('what cannot be recorded or read is told', () => {
  it('a database created by this boot is settled without a line', async () => {
    const engine = await boot();
    expect(await notice(engine)).toEqual({ outcome: 'new_database', lines: [] });
    expect((await notice(await boot())).outcome).toBe('settled_before');
  });

  it('with no ledger on the kernel, or one that refuses, the line is said and nothing is thrown', async () => {
    const warn = vi.fn();
    const input = { metadata: { list: async () => SETS }, distributionResolver: false, logger: { warn } };
    expect(await noticeRecordDepthsApply({ ...input, engine: {} })).toBe('told');
    const refusing = { getObject: () => ({}), findOne: async () => { throw new Error('down'); }, insert: async () => { throw new Error('down'); }, getDriverForObject: () => { throw new Error('down'); } };
    expect(warn).toHaveBeenCalledTimes(1);
    expect(await noticeRecordDepthsApply({ ...input, engine: refusing })).toBe('told');
    // The line again, and the receipt that was refused, with the store's reason.
    expect(warn).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls[2]![0]).toContain(RECORD_DEPTHS_APPLY_ID);
    expect(warn.mock.calls[2]![0]).toContain('down');
  });

  it('a receipt another replica wrote first is no failure: nothing is logged', async () => {
    const engine = await boot();
    const warn = vi.fn();
    // Both replicas ask before either has written.
    let asked = 0;
    const raced = new Proxy(engine as any, {
      get: (target, key) => key === 'findOne' && asked++ === 0
        ? async () => { expect((await notice(engine)).outcome).toBe('new_database'); return null; }
        : typeof target[key] === 'function' ? target[key].bind(target) : target[key],
    });
    expect(await noticeRecordDepthsApply({ engine: raced, metadata: null, distributionResolver: false, logger: { warn } })).toBe('new_database');
    expect(asked).toBe(2); // the refused insert read the ledger again
    expect(warn).not.toHaveBeenCalled();
    expect((await receipt(engine)).details).toEqual({ outcome: 'new_database' });
  });
});

describe('a first boot that shuts down at once', () => {
  /** A kernel on the file whose after-boot queue is held by the task ahead of the notice until the shutdown. */
  async function kernelOn() {
    const engine = await boot();
    const inserted: unknown[] = [];
    engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
      if (op.object === 'sys_migration' && op.operation === 'insert') inserted.push(op.data.id);
      await next();
    });
    const warn: string[] = [];
    let context!: PluginContext;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false, skipSystemValidation: true });
    await kernel.use({
      name: 'sharing-under-test', version: '1.0.0', async init() {},
      async start(ctx: PluginContext) {
        context = ctx;
        vi.spyOn(ctx.logger, 'warn').mockImplementation((line: string) => { warn.push(line); });
        ctx.registerService('metadata', { listObjects: async () => [], list: async () => SETS });
        runAfterBoot(ctx, 'the task ahead', () => held);
        installHierarchy(ctx, engine as never);
      },
    });
    await kernel.bootstrap();
    return { engine, inserted, warn, queueDone: async () => { release(); await afterBootSettled(context); }, stop: async () => { const down = kernel.shutdown(); release(); await down; } };
  }

  it('has recorded that the database is new, so the second boot writes nothing and announces no upgrade', async () => {
    const first = await kernelOn();
    await first.stop();
    expect(first.inserted).toEqual([RECORD_DEPTHS_APPLY_ID]);
    expect((await receipt(first.engine)).details).toEqual({ outcome: 'new_database' });

    const second = await kernelOn();
    await second.queueDone();
    await second.stop();
    expect(second.inserted).toEqual([]);
    expect(second.warn.join('\n')).not.toContain('apply on this deployment from now on');
  });
});

it('the line stays one line for many sets and objects, and says how many it leaves out', () => {
  const objects = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`obj_${String(i).padStart(2, '0')}`, { readScope: 'unit' }]));
  const line = recordDepthsApplyNotice(declaredDepths(Array.from({ length: 23 }, (_, i) => ({ name: `set_${String(i).padStart(2, '0')}`, objects }))));
  expect(line).toContain("obj_09, and 3 more)");
  expect(line).toContain("; and 3 more. To keep");
  expect(line).not.toContain('set_20');
});
