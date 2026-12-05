// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39282 — `os migrate meta --stored` reads a stored flow row AT REST, as the
 * automation engine arms it. A row carrying one of the two durable-pause shapes
 * (#38875 sequential, #38838 concurrent) is armed and runs after #39282, so the
 * pass must not report it `failed` as a row that "cannot register at all": the
 * preview lists it with a TODO naming the rule's D3 entry, beside the D2
 * conversions the same row still needs. A rewrite (`apply`) still goes through
 * the save door, which refuses the shape until the flow is rewritten.
 *
 * Boots the REAL stack the command boots, as
 * `meta.stored-flow-resolution.integration.test.ts` does, and seeds the row
 * straight into `sys_metadata`, the way a row saved before #38970 is stored.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
// Pay the boot's dynamic loads during collection, never inside the clocked case.
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/spec/migrations';

/**
 * `SchemaStack.kernel` is untyped, so a type argument is a TS2347 — the slot's
 * contract is stated on the RESULT instead. Narrowing, not erasing: `: any`
 * here would switch off checking on every `ql.*` call below while looking
 * identical to code that has it (the `slot-lookup` rule's whole point).
 */
const engineOf = (stack: { kernel: any }): IObjectQLEngine =>
  stack.kernel.getService('objectql') as IObjectQLEngine;

/** Elevated so the seed write bypasses RLS on a system object. */
const SYSTEM = { context: { isSystem: true } };

const ARTIFACT = {
  // #8687: manifest fields under `manifest:` — the flat spelling is refused.
  manifest: { id: 'com.example.stored-flow-smoke', name: 'Stored Flow Smoke', version: '0.0.0', type: 'app' },
  objects: [{ name: 'sfs_lead', fields: { title: { type: 'text' } } }],
};

const screen = (id: string) => ({ id, type: 'screen', label: id, config: { fields: [{ name: 'note', label: 'Note', type: 'text' }] } });

/**
 * HotCRM 7.0.1's `quote_generation` shape (two complementary CEL edges, or the
 * same two unconditional, to two `screen` nodes), behind a pre-17
 * `delete_record` `config.filters` the `flow-node-crud-filter-alias`
 * conversion renames.
 */
function storedFlow(edges: 'complementary' | 'unconditional') {
  return {
    name: 'sfs_quote',
    label: 'Generate Quote',
    type: 'screen',
    status: 'active',
    variables: [{ name: 'skippedCount', type: 'number', isInput: true, isOutput: false }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'purge', type: 'delete_record', label: 'Purge', config: { objectName: 'sfs_lead', filters: { title: 'stale' } } },
      { id: 'notify_owner', type: 'assignment', label: 'Notify owner', config: {} },
      screen('result'),
      screen('result_partial'),
    ],
    edges: [
      { id: 'e0', source: 'start', target: 'purge' },
      { id: 'e1', source: 'purge', target: 'notify_owner' },
      { id: 'e6', source: 'notify_owner', target: 'result', ...(edges === 'complementary' ? { condition: 'skippedCount == 0' } : {}) },
      { id: 'e16', source: 'notify_owner', target: 'result_partial', ...(edges === 'complementary' ? { condition: '!(skippedCount == 0)' } : {}) },
    ],
  };
}

describe.each([
  ['sequential (#38875)', 'complementary', 'flow-sequential-branch-durable-pause-refused'],
  ['concurrent (#38838)', 'unconditional', 'flow-concurrent-branch-durable-pause-refused'],
] as const)('os migrate meta --stored reads a stored %s row at rest (#39282)', (_label, edges, ruleId) => {
  let dir: string;
  let dbFile: string;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'os-stored-flow-'));
    mkdirSync(join(dir, 'dist'), { recursive: true });
    mkdirSync(join(dir, 'data'), { recursive: true });
    dbFile = join(dir, 'data', 'app.db');
    writeFileSync(join(dir, 'dist', 'objectstack.json'), JSON.stringify(ARTIFACT));

    savedEnv.OS_ARTIFACT_PATH = process.env.OS_ARTIFACT_PATH;
    savedEnv.NODE_ENV = process.env.NODE_ENV;
    process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
    process.env.NODE_ENV = 'production';
  });

  afterEach(() => {
    process.env.OS_ARTIFACT_PATH = savedEnv.OS_ARTIFACT_PATH;
    process.env.NODE_ENV = savedEnv.NODE_ENV;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('the preview lists the row pending with its D2 conversion and a TODO naming the rule; apply is refused by the save door', async () => {
    const stack = await bootSchemaStack({
      jsonOutput: false,
      databaseUrl: `file:${dbFile}`,
      projectRoot: dir,
      extraPlugins: await buildDataMigrationPlugins({ automation: true }),
    });
    try {
      const ql = engineOf(stack);
      await ql.insert('sys_metadata', {
        type: 'flow',
        name: 'sfs_quote',
        state: 'active',
        metadata: JSON.stringify(storedFlow(edges)),
      }, SYSTEM);
      const protocol: any = stack.kernel.getService('protocol');

      const preview = await protocol.migrateStoredMetadata({ types: ['flow'] });
      expect(preview.failed, JSON.stringify(preview.rows)).toBe(0);
      const [row] = preview.rows.filter((r: any) => r.name === 'sfs_quote');
      expect(row.outcome).toBe('pending');
      expect(row.notices.map((n: any) => n.conversionId)).toContain('flow-node-crud-filter-alias');
      const todo = row.todos.find((t: any) => t.conversionId === ruleId);
      expect(todo, JSON.stringify(row.todos)).toBeDefined();
      expect(todo.message).toContain('`notify_owner`');
      expect(todo.path).toMatch(/^edges\.\d$/);

      // The rewrite goes through the save door, which still refuses the shape:
      // the row is reported failed with the door's own refusal, and not written.
      const applied = await protocol.migrateStoredMetadata({ types: ['flow'], apply: true });
      const [appliedRow] = applied.rows.filter((r: any) => r.name === 'sfs_quote');
      expect(appliedRow.outcome).toBe('failed');
      expect(appliedRow.reason).toContain('parks the run');
      const [stored] = await ql.find('sys_metadata', { where: { type: 'flow', name: 'sfs_quote', state: 'active' } }, SYSTEM);
      const body = typeof stored.metadata === 'string' ? JSON.parse(stored.metadata) : stored.metadata;
      expect(body.nodes.find((n: any) => n.id === 'purge').config).toHaveProperty('filters');
    } finally {
      await stack.shutdown();
    }
  }, 120_000);
});
