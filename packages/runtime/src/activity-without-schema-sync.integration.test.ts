// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// On SQLite the activity timeline is a view over daily tables. A server that
// starts with the schema sync skipped still writes to it: the plugins here are
// the real ones, and the first boot is the migration.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import '@objectstack/driver-sql';
import '@objectstack/metadata';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { DatasourceAdminServicePlugin, createDefaultDatasourceDriverFactory } from '@objectstack/service-datasource';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';

const app = {
  manifest: { id: 'com.test.activity-no-sync', name: 'Activity without a sync', version: '1.0.0' },
  objects: [{ name: 'note', label: 'Note', systemFields: false, fields: { title: { type: 'text' } } }],
};

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'os-activity-no-sync-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function served<T>(skipSchemaSync: boolean, use: (engine: IDataEngine) => Promise<T>): Promise<T> {
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  await kernel.use(new ObjectQLPlugin({ skipSchemaSync }));
  await kernel.use(new AuditPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite', config: { filename: join(dir, 'app.db') } }));
  await kernel.use(new AppPlugin(app));
  await kernel.use(new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory() }));
  await kernel.bootstrap();
  try {
    return await use(kernel.getService<IDataEngine>('data'));
  } finally {
    await kernel.shutdown();
  }
}

/** The writer stores no activity for a write that names no organization. */
const CALLER = { context: { isSystem: true, tenantId: 'org_1' } } as never;

const timeline = (engine: IDataEngine, id: string) =>
  engine.find('sys_activity', { where: { record_id: id }, context: { isSystem: true } } as never);

it('a record keeps its timeline growing on a start that skips the schema sync', async () => {
  const id = await served(false, async (engine) => {
    const note = await engine.insert('note', { title: 'one' }, CALLER) as { id: string };
    expect(await timeline(engine, note.id)).toHaveLength(1);
    return note.id;
  });

  await served(true, async (engine) => {
    await engine.update('note', { id, title: 'two' }, CALLER);
    expect(await timeline(engine, id)).toHaveLength(2);
  });
}, 60_000);
