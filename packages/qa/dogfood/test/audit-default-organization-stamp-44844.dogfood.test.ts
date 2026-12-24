// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The organization on an activity row whose record and session name none is the
// answer of `tenancy.defaultOrgId()`. That door reads `sys_organization` at every
// question; the audit plugin asks the memo the grants resolver keeps instead, and
// the door only when the memo cannot vouch for the door's last answer.
//
// The stamps below are the door's, read on the audit plugin that asked it for
// every row. The real engine, audit plugin and tenancy service run here, because
// the memo is retired by the engine's own middleware and the door keeps an answer
// of its own.

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectKernel, type Plugin } from '@objectstack/core';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { createTenancyService } from '@objectstack/plugin-auth';

/** A record with no tenant column, written with no session organization: its activity row takes the derived one. */
const NOTE = 'stamp_note';
const SYS = { context: { isSystem: true } } as const;

let kernel: ObjectKernel | undefined;

async function boot(requested: 'single' | 'isolated') {
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'test.tenancy',
    async init(ctx) {
      ctx.registerService('tenancy', createTenancyService({
        requested,
        probeIsolation: () => requested !== 'single',
        getEngine: () => ctx.getService('objectql'),
      }));
    },
  } as Plugin);
  await kernel.use(new AuditPlugin());
  await kernel.bootstrap();

  const ql = kernel.getService<ObjectQL>('objectql') as any;
  const driver = new SqliteWasmDriver({ filename: ':memory:' }) as any;
  await driver.connect();
  ql.registerDriver(driver, true);
  ql.registry.registerObject(SysOrganization, 'com.example.stamp');
  ql.registry.registerObject(
    { name: NOTE, label: 'Note', managedBy: 'better-auth', fields: { title: { type: 'text', label: 'Title' } } },
    'com.example.stamp',
  );
  await ql.syncSchemas();
  const organizationReads: string[] = [];
  driver.knex.on('query', ({ sql }: { sql: string }) => {
    if (/^select\b.*\bfrom .?sys_organization\b/i.test(sql)) organizationReads.push(sql);
  });

  let count = 0;
  /** The organization on the activity row of `record`: `null` where no row was written. */
  const stampOf = async (object: string, record: string): Promise<string | null> => {
    const rows = (await ql.find('sys_activity', { where: { object_name: object, record_id: record }, ...SYS })) as Array<Record<string, any>>;
    return rows.at(-1)?.organization_id ?? null;
  };
  return {
    organizationReads,
    stampOf,
    /** Write one org-less record and read what its activity row was stamped with. */
    async stamp(): Promise<string | null> {
      const id = `note_${++count}`;
      await ql.insert(NOTE, { id, title: id }, SYS);
      return stampOf(NOTE, id);
    },
    create: (id: string, slug: string) => ql.insert('sys_organization', { id, name: id, slug }, SYS),
    rename: (id: string, slug: string) => ql.update('sys_organization', { slug }, { where: { id }, ...SYS }),
    /** The engine refuses to delete an organization that rows still name: the activity rows go first, as data at rest. */
    async remove(id: string) {
      const shards = await driver.knex('sqlite_master').where({ type: 'table' }).where('name', 'like', 'sys_activity%').pluck('name');
      for (const shard of shards) await driver.knex(shard).where({ organization_id: id }).delete();
      await ql.delete('sys_organization', { where: { id }, ...SYS });
    },
  };
}

afterEach(async () => {
  await kernel?.shutdown();
  kernel = undefined;
});

describe('the organization an activity row derives under `single`', () => {
  it('follows the organizations of this process as the tenancy door does, row by row', async () => {
    const h = await boot('single');
    const stamps: Array<[string, string | null]> = [];
    const step = async (what: string) => { stamps.push([what, await h.stamp()]); };

    await step('no organization');
    await h.create('org_a', 'acme');
    await step('one organization, not slugged default');
    await step('the same, asked again');
    await h.create('org_b', 'beta');
    await step('a second organization joined it');
    await h.create('org_d', 'default');
    await step('one slugged default was created');
    await h.remove('org_a');
    stamps.push(['the delete of the stamped organization itself', await h.stampOf('sys_organization', 'org_a')]);
    await step('after that delete');
    await step('the same, asked again');
    await h.rename('org_d', 'renamed');
    await step('the default organization lost its slug');
    await h.remove('org_d');
    stamps.push(['the delete of the default organization itself', await h.stampOf('sys_organization', 'org_d')]);
    await step('after that delete');
    await h.remove('org_b');
    stamps.push(['the delete of the last organization itself', await h.stampOf('sys_organization', 'org_b')]);
    await step('after that delete, with none left');
    await h.create('org_new', 'default');
    await step('the default organization was created again under another id');

    expect(stamps).toEqual([
      ['no organization', null],
      ['one organization, not slugged default', 'org_a'],
      ['the same, asked again', 'org_a'],
      ['a second organization joined it', 'org_a'],
      ['one slugged default was created', 'org_a'],
      ['the delete of the stamped organization itself', 'org_d'],
      ['after that delete', 'org_d'],
      ['the same, asked again', 'org_d'],
      ['the default organization lost its slug', 'org_d'],
      ['the delete of the default organization itself', 'org_b'],
      ['after that delete', 'org_b'],
      ['the delete of the last organization itself', null],
      ['after that delete, with none left', null],
      ['the default organization was created again under another id', 'org_new'],
    ]);
  });

  it('writes no activity row while several organizations stand and none is the default one', async () => {
    const h = await boot('single');
    await h.create('org_a', 'acme');
    await h.create('org_b', 'beta');
    // The two creates each wrote a row of their own, so the door has answered `org_a`: it goes, and a third comes.
    await h.create('org_c', 'gamma');
    await h.remove('org_a');
    expect(await h.stamp()).toBeNull();
    expect(await h.stamp()).toBeNull();
  });

  it('reads no organization for a row while the default one stands unchanged', async () => {
    const h = await boot('single');
    await h.create('org_d', 'default');
    expect(await h.stamp()).toBe('org_d');
    expect(await h.stamp()).toBe('org_d');
    h.organizationReads.length = 0;
    for (let i = 0; i < 5; i++) expect(await h.stamp()).toBe('org_d');
    expect(h.organizationReads).toEqual([]);
    // Firing control: a write to the organizations is read again at the next row.
    await h.rename('org_d', 'renamed');
    h.organizationReads.length = 0;
    expect(await h.stamp()).toBe('org_d');
    expect(h.organizationReads.length).toBeGreaterThan(0);
  });
});

it('under a wall no organization is derived, whatever the organizations are, and none is read', async () => {
  const h = await boot('isolated');
  await h.create('org_d', 'default');
  h.organizationReads.length = 0;
  expect(await h.stamp()).toBeNull();
  expect(await h.stamp()).toBeNull();
  expect(h.organizationReads).toEqual([]);
});
