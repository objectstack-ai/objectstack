// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46318] The `download` writer stores a REAL, READ-BACK ledger row for each
 * download, and a ledger it cannot write never reaches the caller.
 *
 * The rows are read back through the engine because every `sys_audit_log` field
 * is `readonly`: "the call did not throw" is equally true when the row landed
 * wrong or was never attempted. Which request is a download is decided by the
 * storage service and pinned in its `file-download-permission.integration.test.ts`;
 * both halves together in the dogfood suite's `file-download-audit-row.dogfood.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { AuditPlugin } from './audit-plugin.js';
import {
  AUDIT_FILE_NAME_MAX,
  buildFileDownloadAuditRow,
  createFileDownloadAuditWriter,
  type FileDownloadAuditEvent,
  type FileDownloadAuditWriter,
} from './file-download-audit.js';

const LEDGER = 'sys_audit_log';
const SYS = { isSystem: true } as const;

function downloadEvent(overrides: Partial<FileDownloadAuditEvent> = {}): FileDownloadAuditEvent {
  return {
    context: { userId: 'u_reader', tenantId: 'org_a' },
    file: { id: 'f1', name: 'contract.pdf', mimeType: 'application/pdf', size: 2048, organizationId: 'org_a' },
    record: { object: 'fda_contract', id: 'c1', field: 'doc' },
    via: 'session',
    ...overrides,
  };
}

const metadataOf = (row: Record<string, unknown>): Record<string, any> => JSON.parse(String(row.metadata));

describe('[#46318] the download writer on the real `audit` slot', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  let audit: FileDownloadAuditWriter;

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
    audit = kernel.getService<FileDownloadAuditWriter>('audit');
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('writes one row naming the person, the file and the record', async () => {
    await audit.recordFileDownload(downloadEvent());
    const rows = (await engine.find(LEDGER, { where: { action: 'download' }, context: SYS })) as Array<Record<string, any>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'download',
      user_id: 'u_reader',
      actor: 'u_reader',
      object_name: 'fda_contract',
      record_id: 'c1',
      file_name: 'contract.pdf',
      tenant_id: 'org_a',
    });
    expect(rows[0].created_at).toBeTruthy();
    expect(rows[0].old_value ?? null).toBeNull();
    expect(rows[0].new_value ?? null).toBeNull();
    expect(metadataOf(rows[0])).toEqual({ file_id: 'f1', mime_type: 'application/pdf', size: 2048, field: 'doc', via: 'session' });
  });
});

describe('[#46318] the row for one download', () => {
  it('names the file itself when no record holds it, and the caller’s organization when the file has none', () => {
    const row = buildFileDownloadAuditRow(downloadEvent({ record: undefined, file: { id: 'f9' } }));
    expect(row).toMatchObject({ object_name: 'sys_file', record_id: 'f9', file_name: null, tenant_id: 'org_a' });
    expect(metadataOf(row)).toEqual({ file_id: 'f9', mime_type: null, size: null, via: 'session' });
  });

  it('names the file’s organization before the caller’s', () => {
    expect(buildFileDownloadAuditRow(downloadEvent({ file: { id: 'f1', organizationId: 'org_b' } })).tenant_id).toBe('org_b');
  });

  it('records the agent that asked, who is impersonating, the PDF copy and a shared file', () => {
    const row = buildFileDownloadAuditRow(downloadEvent({
      context: { userId: 'u_reader', performedBy: { agentId: 'assistant' }, impersonatedBy: 'u_admin' } as any,
      via: 'record_file_read',
      rendition: 'pdf',
      recordCount: 3,
    }));
    expect(row.user_id).toBe('u_reader');
    expect(metadataOf(row)).toMatchObject({ via: 'record_file_read', rendition: 'pdf', record_count: 3 });
    expect(metadataOf(row)).toMatchObject({ performed_by: 'assistant', on_behalf_of: 'u_reader', impersonated_by: 'u_admin' });
  });

  it('[#46319] says when the copy taken was a watermarked one', () => {
    expect(metadataOf(buildFileDownloadAuditRow(downloadEvent({ rendition: 'watermarked' })))).toMatchObject({ rendition: 'watermarked' });
  });

  it('bounds the name without splitting a character', () => {
    const name = String(buildFileDownloadAuditRow(downloadEvent({
      file: { id: 'f1', name: `${'a'.repeat(AUDIT_FILE_NAME_MAX - 1)}😀.pdf` },
    })).file_name);
    expect(name).toBe('a'.repeat(AUDIT_FILE_NAME_MAX - 1));
  });

  it('leaves out a column the ledger table does not have yet', () => {
    const row = buildFileDownloadAuditRow(downloadEvent(), () => false);
    expect(row).not.toHaveProperty('file_name');
    expect(row).not.toHaveProperty('actor');
  });
});

describe('[#46318] a ledger that cannot be written', () => {
  it('never throws, and reports a lost row once per cause', async () => {
    const logger = { error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
    const insert = vi.fn(async () => { throw new Error('disk full'); });
    const writer = createFileDownloadAuditWriter({ getEngine: () => ({ insert }) as any, logger: logger as any });
    await writer.recordFileDownload(downloadEvent());
    await writer.recordFileDownload(downloadEvent());
    expect(insert).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(String(logger.error.mock.calls[0][0])).toContain('disk full');
  });

  it('does nothing before the engine exists', async () => {
    await expect(createFileDownloadAuditWriter({ getEngine: () => undefined }).recordFileDownload(downloadEvent())).resolves.toBeUndefined();
  });
});
