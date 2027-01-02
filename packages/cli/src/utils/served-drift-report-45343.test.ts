// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45343] When the held drift report and the artifact-pinned gate run, on a
 * real kernel with the real install-local door: after the door's rehydrate,
 * whatever order the plugins are composed in and whatever dependency makes the
 * door start late. What they then print on a real served boot is
 * `test/installed-app-drift-report-45343.integration.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type Plugin } from '@objectstack/core';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import type { ManagedDriftEntry } from '@objectstack/driver-sql';
import { createArtifactBootMigrationGatePlugin } from './artifact-boot-migration.js';
import { createServedDriftReportPlugin, INSTALL_DOOR_PLUGIN } from './served-drift-report.js';

// Pay the first load of what these modules reach through a dynamic `import()` at
// module load, not inside a case (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/service-datasource';
import '@objectstack/metadata-protocol';
import '@objectstack/driver-turso';
import '@objectstack/driver-sql';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/spec/migrations';

const HOLD_KEY = Symbol.for('objectstack.driverSql.heldDriftReport');
const slots = globalThis as unknown as Record<symbol, Map<object, Map<string, unknown>> | undefined>;
const INST = 'com.example.inst';

const drop = (column: string): ManagedDriftEntry => ({
  kind: 'extra_column', severity: 'info', table: 'hst_deal', column, category: 'destructive',
  op: { type: 'drop_column', table: 'hst_deal', column },
  message: `hst_deal.${column}: column exists in the database but not in metadata (orphaned) — "os migrate apply --allow-destructive" to drop it.`,
} as unknown as ManagedDriftEntry);
const relax: ManagedDriftEntry = {
  kind: 'nullability_mismatch', severity: 'warning', table: 'hst_deal', column: 'title', category: 'safe',
  op: { type: 'relax_not_null', table: 'hst_deal', column: 'title' }, message: 'hst_deal.title: relax',
} as unknown as ManagedDriftEntry;
const narrow: ManagedDriftEntry = {
  kind: 'type_mismatch', severity: 'error', table: 'hst_deal', column: 'stage', category: 'destructive',
  op: { type: 'narrow_varchar', table: 'hst_deal', column: 'stage', to: 20, from: 40 },
  message: 'hst_deal.stage: narrowing may truncate. "os migrate apply --allow-destructive".',
} as unknown as ManagedDriftEntry;
const relaxApps: ManagedDriftEntry = { ...relax, column: 'inst_score', op: { type: 'relax_not_null', table: 'hst_deal', column: 'inst_score' } } as ManagedDriftEntry;

describe('the served drift report and the pinned gate, by the door (#45343)', () => {
  let storageDir: string;
  /** What happened, in order. */
  let events: string[];
  /** What the engine declares: the app's column once the door has registered it. */
  let declared: string[];
  let drift: ManagedDriftEntry[];
  let applied: string[];
  /** Whether the schema sync the door asks for after registering the app succeeds. */
  let resyncs: boolean;

  beforeEach(() => {
    storageDir = mkdtempSync(join(tmpdir(), 'os-served-drift-45343-'));
    events = []; declared = []; applied = []; resyncs = true;
    drift = [drop('inst_score'), drop('old_stage')];
  });
  afterEach(() => {
    delete slots[HOLD_KEY];
    rmSync(storageDir, { recursive: true, force: true });
  });

  const install = (manifest: object = {}): void => {
    mkdirSync(storageDir, { recursive: true });
    writeFileSync(join(storageDir, `${INST}.json`), JSON.stringify({
      manifestId: INST, version: '1.4.0',
      manifest: { id: INST, version: '1.4.0', objectExtensions: [{ extend: 'hst_deal', fields: { inst_score: { type: 'number' } } }], ...manifest },
    }));
  };

  /** The real door over this ledger; its rehydrate is replaced by its one effect that matters here. */
  function realDoor(loads: boolean): Plugin {
    const door = new MarketplaceInstallLocalPlugin({ storageDir, controlPlaneUrl: 'off' } as never);
    expect(door.name).toBe(INSTALL_DOOR_PLUGIN);
    (door as any).rehydrate = async () => {
      // Not only first in line: whatever waits for it waits for its last step.
      await new Promise((done) => setTimeout(done, 20));
      // The door syncs the schema again for each app it registers.
      if (loads) { declared.push('inst_score'); if (resyncs) syncTable(); }
      events.push('rehydrated');
    };
    return door as unknown as Plugin;
  }
  const engine: Plugin = {
    name: 'test.engine', version: '1.0.0',
    init: async (ctx) => {
      ctx.registerService('objectql', {
        // [#46638] Every change saved in Studio was read.
        [Symbol.for('objectstack.objectql.savedMetadata')]: { reading: () => ({ state: 'read', notRead: [] }) },
        registry: {
          getPackage: (id: string) => (id === INST && declared.length > 0 ? { source: 'marketplace' } : undefined),
          getAllObjects: () => [{ name: 'hst_deal', fields: {}, _packageId: 'com.example.hst' }],
        },
      });
    },
  } as Plugin;
  const driver = {
    detectManagedDrift: async () => {
      events.push('gate read the drift');
      return drift.filter((d) => !(d.op.type === 'drop_column' && declared.includes(d.column!)));
    },
    applyMigrationEntries: async (entries: ManagedDriftEntry[]) => {
      applied.push(...entries.map((d) => d.column!));
      return { applied: entries, skipped: [] };
    },
  };
  /** The sync's part: this table's latest drops go in the hold, if one is open. */
  const tableOf = {};
  const syncTable = (): void => {
    slots[HOLD_KEY]?.set(tableOf, new Map([['hst_deal', {
      entries: drift.filter((d) => d.op.type === 'drop_column' && !declared.includes(d.column!)),
      report: async (entries: ManagedDriftEntry[]) => { events.push(`reported ${entries.map((d) => d.column).join()}`); },
      say: (_entry: unknown, text: string) => { events.push(`said ${text}`); },
    }]]));
  };
  const sync: Plugin = {
    name: 'test.sync', version: '1.0.0', init: async () => {},
    start: async () => {
      events.push(slots[HOLD_KEY] ? 'synced, held' : 'synced');
      syncTable();
    },
  } as Plugin;

  async function boot(order: (door: Plugin, report: Plugin, gate: Plugin) => Plugin[], loads = true): Promise<{ refused?: string; warned: string[] }> {
    const door = realDoor(loads);
    const warned: string[] = [];
    let refused: string | undefined;
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, skipSystemValidation: true, gracefulShutdown: false } as never);
    const gate = createArtifactBootMigrationGatePlugin({
      driver: () => driver as never, artifactDisplay: 'artifact', installDoor: door,
      info: () => {}, warn: (m) => { warned.push(m); }, onRefusal: (m) => { refused = m; },
    }) as Plugin;
    for (const plugin of [engine, sync, ...order(door, createServedDriftReportPlugin(door) as Plugin, gate)]) await kernel.use(plugin);
    await kernel.bootstrap().catch((error: Error) => { expect(error.message).toContain('Refusing to boot'); });
    await kernel.shutdown().catch(() => {});
    return { refused, warned };
  }

  /** A plugin the door waits for, itself waiting for one composed last. */
  const late = (name: string, dependencies: string[] = []): Plugin => ({ name, version: '1.0.0', dependencies, init: async () => {} } as Plugin);
  const ORDERS: Array<[string, (door: Plugin, report: Plugin, gate: Plugin) => Plugin[]]> = [
    ['the door first', (door, report, gate) => [door, report, gate]],
    ['the door last', (door, report, gate) => [report, gate, door]],
    ['the door between them', (door, report, gate) => [report, door, gate]],
    ['the door held back by its own dependencies', (door, report, gate) => {
      Object.assign(door, { dependencies: ['test.a'] });
      return [report, door, gate, late('test.a', ['test.b']), late('test.b')];
    }],
  ];

  it.each(ORDERS)('%s: both judge after the rehydrate, and the app\'s column is nobody\'s orphan', async (_label, order) => {
    install();
    const { refused } = await boot(order);
    // The gate's first reading takes no drop; everything about one is behind the door.
    expect(events).toEqual(['synced, held', 'gate read the drift', 'rehydrated', 'reported old_stage', 'gate read the drift']);
    expect(refused).toContain('1 destructive schema change(s) required');
    expect(refused).toContain('hst_deal.old_stage');
    expect(refused).not.toContain('inst_score');
    expect(slots[HOLD_KEY]).toBeUndefined();
  });

  it('with no app installed nothing is held, and the gate decides once, before the door', async () => {
    const { refused } = await boot(ORDERS[0]![1]);
    expect(events).toEqual(['synced', 'gate read the drift']); // The refusal ends the hook, so the door never ran.
    expect(refused).toContain('2 destructive schema change(s) required');
  });

  it('an app that is not loaded: every drop is kept and named, the gate warns, and the boot goes on', async () => {
    install();
    const { refused, warned } = await boot(ORDERS[1]![1], false);
    expect(refused).toBeUndefined();
    const said = events.filter((e) => e.startsWith('said '));
    expect(said).toHaveLength(2);
    expect(said.join('\n')).not.toContain('--allow-destructive');
    expect(warned.join('\n')).toContain(`did not load the installed app ${INST}@1.4.0`);
  });

  it('the sync behind the app\'s registration failed: its column is still not reported', async () => {
    install();
    resyncs = false;
    await boot(ORDERS[0]![1]);
    expect(events).toContain('reported old_stage');
  });

  it('another destructive change with an app not loaded: refused, the app first and the command after it', async () => {
    install();
    drift = [relax, narrow, drop('old_stage')];
    const { refused } = await boot(ORDERS[0]![1], false);
    // What is not destructive was applied at the first moment, before the door.
    expect(applied).toEqual(['title']);
    expect(events.slice(0, 3)).toEqual(['synced, held', 'gate read the drift', 'rehydrated']);
    const text = refused!.replace(/\u001b\[[0-9;]*m/g, '');
    expect(text).toContain('1 destructive schema change(s) required');
    expect(text).toContain('• hst_deal.stage — hst_deal.stage: narrowing may truncate.\n');
    expect(text).toContain([
      `     This start did not load the installed app ${INST}@1.4.0.`,
      '     Settle that first: install a version of it that this release loads, or',
      '     uninstall it. To do so, start this runtime on the artifact it ran before.',
      '     An install record that cannot be read is repaired, or removed.',
      '',
      '     Only then, with a backup taken first:',
      '       os migrate plan                          # review',
      '       os migrate apply --allow-destructive     # apply',
      '     Run both with the OS_HOME of this deployment: its installed apps are read there.',
    ].join('\n'));
    // The one place that names the command is behind the app.
    expect(text.split('--allow-destructive')).toHaveLength(2);
  });

  it('another destructive change and an orphan with every app loaded: one refusal over both', async () => {
    install();
    drift = [narrow, drop('inst_score'), drop('old_stage')];
    const { refused } = await boot(ORDERS[0]![1]);
    expect(refused).toContain('2 destructive schema change(s) required');
    expect(refused).toContain('hst_deal.stage');
    expect(refused).toContain('hst_deal.old_stage');
    expect(refused).toContain('Resolve deliberately, with a backup taken first:');
    expect(refused).not.toContain('did not load');
  });

  it('the gate applies the artifact\'s own change, and leaves one on a column the app declares', async () => {
    install();
    drift = [relax, relaxApps];
    const { refused } = await boot(ORDERS[0]![1]);
    expect(refused).toBeUndefined();
    expect(applied).toEqual(['title']);
  });

  it('a boot that fails before `kernel:ready` leaves no hold open', async () => {
    install();
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, skipSystemValidation: true, gracefulShutdown: false } as never);
    const door = realDoor(true);
    const failing = { name: 'test.fails', version: '1.0.0', init: async () => {}, start: async () => { throw new Error('no start'); } } as Plugin;
    const report = createServedDriftReportPlugin(door) as Plugin;
    for (const plugin of [engine, door, report, failing]) await kernel.use(plugin);
    await expect(kernel.bootstrap()).rejects.toThrow();
    await kernel.shutdown().catch(() => {});
    expect(slots[HOLD_KEY]).toBeUndefined();
  });
});
