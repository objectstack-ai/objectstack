// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D4] The synced-row purge's run-level ledger row, written through
 * the real `audit` slot and read back (a `sys_audit_log` field is `readonly`,
 * so only the row at rest says it landed right).
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { AuditPlugin } from './audit-plugin.js';
import { buildSyncPurgeAuditRow, createSyncPurgeAuditWriter, type SyncPurgeAuditEvent, type SyncPurgeAuditWriter } from './sync-purge-audit.js';

const EVENT: SyncPurgeAuditEvent = {
  context: { userId: 'u_admin', tenantId: 'org_a', impersonatedBy: 'u_support' } as SyncPurgeAuditEvent['context'],
  objectName: 'erp_order_copy', mapping: 'orders_pull', package: 'com.acme.erp', runId: 'sync_1', rows: 3, left: 1,
};

describe('the synced-row purge writer', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();
    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    await engine.syncSchemas();
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('writes one row: who, where, which source, and the run that says how it ended', async () => {
    await kernel.getService<SyncPurgeAuditWriter>('audit').recordSyncPurge(EVENT);
    const rows = await engine.find('sys_audit_log', { where: { object_name: 'erp_order_copy' }, context: { isSystem: true } }) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'delete', user_id: 'u_admin', actor: 'u_admin', tenant_id: 'org_a' });
    expect(rows[0].record_id ?? null).toBeNull();
    expect(JSON.parse(String(rows[0].metadata))).toMatchObject({
      purge: 'sync_source', sync_source: 'orders_pull', sync_source_package: 'com.acme.erp', sync_run_id: 'sync_1', row_count: 3, left_count: 1, impersonated_by: 'u_support',
    });
  });

  it('a purge of the rows with no source records that there was none', () => {
    const row = buildSyncPurgeAuditRow({ ...EVENT, mapping: null, package: null });
    expect(JSON.parse(String(row.metadata))).toMatchObject({ purge: 'sync_source', sync_source: null, sync_source_package: null, row_count: 3 });
  });

  it('never throws, and reports a lost row at error once per cause', async () => {
    const logger = { error: vi.fn(), warn: vi.fn() };
    const writer = createSyncPurgeAuditWriter({
      getEngine: () => ({ insert: async () => { throw new Error('disk full'); } }) as never, logger: logger as never,
    });
    await writer.recordSyncPurge(EVENT);
    await writer.recordSyncPurge(EVENT);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).toContain("mapping 'orders_pull' (package com.acme.erp)");
  });
});
