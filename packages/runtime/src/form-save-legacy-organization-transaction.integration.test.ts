// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A published `form` save runs in one engine transaction: the `form` row and
 * the removal of the old-shape row that carried the form commit together
 * (ADR-0159 D5). On SQLite that transaction holds the pool's one connection.
 * On a database the organization-ownership ceremony has not migrated
 * (`sys_metadata` still carries the physical `organization_id` column), the
 * reads inside it leave the legacy organization's rows out, off that column,
 * through the driver directly (`readLegacyOrganizationRows`). Those reads
 * must join the save's transaction: a read that asks the pool for a second
 * connection waits for one a single-connection pool never grants, and the
 * save hangs until the pool's acquire timeout refuses it.
 *
 * Pinned on a real engine over a real SQLite file (this package may import
 * both the engine and the protocol; `@objectstack/metadata-protocol` may not
 * import the engine):
 *
 *  1. a published `form` save into a `.custom` pair, while a legacy
 *     organization's row is stored, completes and stores the pair's row;
 *  2. a `form` draft saved into a pair and then published, with the
 *     organization column on disk, completes and stores the active row.
 *
 * Each case runs at the suite's default timeout, far under the pool's acquire
 * timeout: a save that waits for a second connection fails the case.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import {
  SysMetadataObject,
  SysMetadataHistoryObject,
  SysMetadataAuditObject,
} from '@objectstack/metadata-core';

const BASE = 'com.example.lgtx';
const PAIR = `${BASE}.custom`;
const OBJECT = 'lgtx_task';
const FORM = `${OBJECT}.intake`;

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

const taskObject = {
  name: OBJECT,
  label: 'Task',
  fields: { title: { type: 'text', label: 'Title' } },
};

const formBody = (label: string) => ({
  name: FORM,
  label,
  object: OBJECT,
  sections: [{ name: 'main', label: 'Main', fields: ['title'] }],
});

/**
 * A real engine over a SQLite file shaped like v17: the physical
 * `organization_id` column added raw, outside the declared object, and the
 * given legacy rows written into it the way a 17.x runtime stored them.
 */
async function boot(legacyRows: Array<{ id: string; type: string; name: string; organization_id: string }>) {
  const dir = mkdtempSync(join(tmpdir(), 'os-lgtx-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: join(dir, 'data.sqlite') },
    useNullAsDefault: true,
  });
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, taskObject] as any[];
  await driver.initObjects(objects);
  const k = (driver as any).knex;
  await k.raw('ALTER TABLE sys_metadata ADD COLUMN organization_id TEXT');
  const now = new Date().toISOString();
  for (const row of legacyRows) {
    await k('sys_metadata').insert({
      id: row.id, type: row.type, name: row.name, organization_id: row.organization_id, package_id: PAIR,
      state: 'active', version: 1, checksum: `sha256:seed_${row.id}`, created_at: now, updated_at: now,
      metadata: JSON.stringify({ name: row.name, label: row.name, object: OBJECT, type: 'grid', columns: ['title'] }),
    });
  }
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  for (const o of objects) engine.registry.registerObject(o, '@objectstack/platform-objects');
  // The pair: a writable package the deployment holds (authored, no manifest
  // booted it), beside the read-only base it customizes.
  engine.registry.installPackage({ id: BASE, name: 'lgtx', version: '1.0.0', type: 'app' } as any, 'code');
  engine.registry.installPackage({ id: PAIR, name: 'lgtx-custom', version: '0.1.0', type: 'app', dependencies: { [BASE]: '1.0.0' } } as any, 'authored');
  cleanup.push(() => engine.destroy());
  const protocol = new ObjectStackProtocolImplementation(engine as any, undefined, undefined, 'package-author');
  const rows = async (type: string) =>
    ((await k('sys_metadata').select('id', 'type', 'name', 'state', 'package_id', 'organization_id', 'metadata').where({ type })) as any[])
      .map((r) => ({ ...r, metadata: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata }));
  return { protocol, rows };
}

describe('a form save on SQLite joins its own transaction when legacy organization rows are read', () => {
  it('a published form save into a pair completes while a legacy organization row is stored', async () => {
    const { protocol, rows } = await boot([{ id: 'org_view', type: 'view', name: `${OBJECT}_grid`, organization_id: 'org_a' }]);

    const saved: any = await (protocol as any).saveMetaItem({ type: 'form', name: FORM, item: formBody('Intake'), packageId: PAIR });

    expect(saved).toMatchObject({ success: true });
    const forms = await rows('form');
    expect(forms.map((r) => [r.name, r.state, r.package_id, r.organization_id ?? null, r.metadata.label]))
      .toEqual([[FORM, 'active', PAIR, null, 'Intake']]);
    // The legacy organization's row is read past, never rewritten.
    expect((await rows('view')).map((r) => [r.id, r.organization_id])).toEqual([['org_view', 'org_a']]);
  });

  it('a form draft saved into a pair and then published completes with the organization column on disk', async () => {
    const { protocol, rows } = await boot([]);

    const drafted: any = await (protocol as any).saveMetaItem({ type: 'form', name: FORM, item: formBody('Drafted'), packageId: PAIR, mode: 'draft' });
    expect(drafted).toMatchObject({ success: true, state: 'draft' });
    const published: any = await (protocol as any).publishMetaItem({ type: 'form', name: FORM, packageId: PAIR });

    expect(published).toMatchObject({ success: true });
    const active = (await rows('form')).filter((r) => r.state === 'active');
    expect(active.map((r) => [r.name, r.package_id, r.organization_id ?? null, r.metadata.label]))
      .toEqual([[FORM, PAIR, null, 'Drafted']]);
  });
});
