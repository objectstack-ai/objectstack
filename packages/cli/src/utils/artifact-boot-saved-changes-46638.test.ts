// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46638] The artifact-pinned start over fields added in Studio.
 *
 * Such a field is declared by its saved record alone. Where the record could not
 * be read, the gate refused the boot over the field's column and named the
 * command that drops it. What the gate asks is the engine's own reading, pinned
 * over a real database in `studio-field-drift-advice-46638.integration.test.ts`
 * (`@objectstack/runtime`).
 */

import { describe, expect, it } from 'vitest';
import type { ManagedDriftEntry } from '@objectstack/driver-sql';
import { createArtifactBootMigrationGatePlugin } from './artifact-boot-migration.js';

// Paid at module load, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/runtime';
import '@objectstack/service-datasource';
import '@objectstack/spec/migrations';

const REMEDY = ' — "os migrate apply --allow-destructive" to drop it.';
const entry = (category: string, op: Record<string, unknown>, message: string, actual = ''): ManagedDriftEntry =>
  ({ table: 'crm_account', column: op.column, category, op: { table: 'crm_account', ...op }, message, actual }) as never;
const drop = (column: string) => entry('destructive', { type: 'drop_column', column }, `crm_account.${column}: orphaned${REMEDY}`);
const INDEX = entry('destructive', { type: 'drop_index', column: 'organization_id', indexName: 'uniq_zone' }, `crm_account: index 'uniq_zone' orphaned${REMEDY}`, 'UNIQUE (organization_id, zone)');
const NARROW = entry('destructive', { type: 'narrow_varchar', column: 'name' }, 'crm_account.name: narrowing may truncate.');
const RELAX = entry('safe', { type: 'relax_not_null', column: 'title' }, 'crm_account.title: relax.');

const UNREAD_ROW = { state: 'record_not_read', notRead: [{ type: 'object_extension', name: 'crm_account', packageId: 'com.qa.crm.custom' }] };
const STORE_UNREAD = { state: 'store_not_read', notRead: [] };
const READ = { state: 'read', notRead: [] };

async function start(reading: unknown, drift: ManagedDriftEntry[]) {
  const applied: string[] = [];
  const warned: string[] = [];
  let refused: string | undefined;
  const hooks: Array<() => Promise<void>> = [];
  const ctx = {
    hook: (_name: string, run: () => Promise<void>) => { hooks.push(run); },
    getService: (name: string) => (name === 'objectql' ? { [Symbol.for('objectstack.objectql.savedMetadata')]: { reading: () => reading } } : undefined),
  };
  const gate = createArtifactBootMigrationGatePlugin({
    driver: () => ({
      detectManagedDrift: async () => drift,
      applyMigrationEntries: async (entries: ManagedDriftEntry[]) => {
        applied.push(...entries.map((d) => d.op.type));
        return { applied: entries, skipped: [] };
      },
    }) as never,
    artifactDisplay: 'artifact', info: () => {}, warn: (m) => { warned.push(m); },
    onRefusal: (m) => { refused = m.replace(/\u001b\[[0-9;]*m/g, ''); },
  }) as { init(ctx: unknown): Promise<void>; start(ctx: unknown): Promise<void> };
  await gate.init(ctx);
  await gate.start(ctx);
  let error: string | undefined;
  for (const hook of hooks) await hook().catch((e: Error) => { error = e.message; });
  return { applied, warned: warned.join('\n'), refused, error };
}

describe('the artifact-pinned start over the changes saved in Studio (#46638)', () => {
  it.each([
    ['one saved row is damaged', UNREAD_ROW, "object_extension 'crm_account' of package com.qa.crm.custom"],
    ['sys_metadata cannot be read', STORE_UNREAD, 'the table sys_metadata'],
  ])('%s: no drop is judged, the log names it, the other changes are made, and the boot goes on', async (_label, reading, named) => {
    const { applied, warned, refused, error } = await start(reading, [RELAX, drop('region__c'), INDEX]);
    expect([refused, error]).toEqual([undefined, undefined]);
    expect(applied).toEqual(['relax_not_null']);
    expect(warned).toContain(named);
    expect(warned).toContain('crm_account.region__c, crm_account.uniq_zone');
    expect(warned).not.toContain('--allow-destructive');
  });

  it('another destructive change still refuses, and says to settle the record before the command', async () => {
    const { refused, error } = await start(UNREAD_ROW, [drop('region__c'), NARROW]);
    expect(refused).toContain('1 destructive schema change(s) required');
    expect(refused).toContain('crm_account.name');
    expect(refused).not.toContain('region__c');
    expect(refused!.indexOf('could not be read')).toBeGreaterThan(0);
    expect(refused!.indexOf('could not be read')).toBeLessThan(refused!.indexOf('--allow-destructive'));
    expect(error).toContain('settle that first');
  });

  it('everything is read: a column nobody declares refuses as before', async () => {
    const { refused, error } = await start(READ, [drop('old_stage')]);
    expect(refused).toContain('crm_account.old_stage');
    expect(refused).toContain('Resolve deliberately, with a backup taken first:');
    expect(error).toContain("Run 'os migrate apply --allow-destructive' deliberately, then restart.");
  });

  it('a field of a saved record that is not in effect is kept, as the command keeps it', async () => {
    const reading = { ...READ, unservedObjects: [{ name: 'crm_account', packageId: null, fields: ['zone'] }] };
    const kept = await start(reading, [drop('zone'), INDEX]);
    expect(kept.refused).toBeUndefined();
    expect(kept.warned).toContain('crm_account.zone, crm_account.uniq_zone');
    expect((await start(reading, [drop('zone'), drop('old_stage')])).refused).toContain('1 destructive schema change(s) required');
  });
});
