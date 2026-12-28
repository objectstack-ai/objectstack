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
import { ObjectQL } from '@objectstack/objectql';
import { SysMigration } from '@objectstack/platform-objects/system';
import * as ledger from '@objectstack/spec/system';
import { declaredDepths, noticeRecordDepthsApply, recordDepthsApplyNotice, RECORD_DEPTHS_APPLY_ID } from './first-boot-notice.js';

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
    expect(await noticeRecordDepthsApply({ ...input, engine: refusing })).toBe('told');
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

it('the line stays one line for many sets and objects, and says how many it leaves out', () => {
  const objects = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`obj_${String(i).padStart(2, '0')}`, { readScope: 'unit' }]));
  const line = recordDepthsApplyNotice(declaredDepths(Array.from({ length: 23 }, (_, i) => ({ name: `set_${String(i).padStart(2, '0')}`, objects }))));
  expect(line).toContain("obj_09, and 3 more)");
  expect(line).toContain("; and 3 more. To keep");
  expect(line).not.toContain('set_20');
});
