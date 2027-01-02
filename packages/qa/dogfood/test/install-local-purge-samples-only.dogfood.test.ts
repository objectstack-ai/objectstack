// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION — an install-local `purge-sample-data` deletes sample
// records only, never a record a person entered under a sample's name (#47862).
//
// ## What was measured before the fix, on a real start
//
// An app with three ticket types installed, the sample data purged, the same
// three names entered by hand: the listing said the app had sample data, the
// count said 3, and the next purge deleted the three records somebody entered.
// The same happened to a record that was there before a later version of the app
// shipped a sample of its name.
//
// ## What this file pins, through the real doors, audit log and automation
//
//   1. the card's three steps: the entered records stay, the count is 0, and
//      the listing says no sample data;
//   2. a sample somebody edited is still a sample; one deleted by hand and
//      entered again is not, also under the deleted one's id, typed or
//      imported; purge, load again, purge leaves nothing;
//   3. a record entered before an upgrade ships its name stays;
//   4. a database from before the ids were kept: the audit log tells. A sample
//      with values of its own goes, a person's record is not counted, and what
//      neither shows stays and is answered as `kept.unclear`;
//   5. under an organization wall, each organization is judged by its own.
//
// Boots fixture stacks of its own (custom plugins, a walled posture), so it
// stays out of `SHARED_SHOWCASE`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { type VerifyStack } from '@objectstack/verify';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { bootShowcase } from './showcase-boot.js';
import { buildShapedArtifact } from './build-shaped-artifact.js';

const SYS = { isSystem: true } as ExecutionContext;
const BASE = '/marketplace/install-local';
const DESK = 'com.example.hdesk';
const CRM = 'com.example.crm';
const TYPES = ['Fault', 'Question', 'Refund'];
const LIMIT_MS = 60_000;

const named = (fields: Record<string, object>) =>
  Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, { name, label: name, ...field }]));

/** Ticket types, which carry a name only, and products, which carry a price; an automation adds a product for each log entry. */
function desk(version: string, types: string[], products: Array<Record<string, unknown>>) {
  return {
    manifest: {
      id: DESK, namespace: 'hdesk', name: 'Help desk', version, type: 'app',
      objects: [
        { name: 'hdesk_type', label: 'Ticket type', sharingModel: 'public_read_write', fields: named({ name: { type: 'text', required: true }, note: { type: 'text' } }) },
        { name: 'hdesk_log', label: 'Log', sharingModel: 'public_read_write', fields: named({ name: { type: 'text', required: true } }) },
        {
          name: 'hdesk_product', label: 'Product', sharingModel: 'public_read_write',
          fields: named({ name: { type: 'text', required: true }, price: { type: 'currency' }, active: { type: 'boolean', defaultValue: true }, type: { type: 'lookup', reference: 'hdesk_type' } }),
        },
      ],
      flows: [{
        name: 'hdesk_log_product', label: 'Add a product', type: 'record_change', status: 'active', runAs: 'system',
        nodes: [
          { id: 'start', type: 'start', label: 'On log', config: { objectName: 'hdesk_log', triggerType: 'record-after-insert' } },
          { id: 'add', type: 'create_record', label: 'Add', config: { objectName: 'hdesk_product', fields: { name: 'Service plan', price: 1 } } },
          { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'add' }, { id: 'e2', source: 'add', target: 'end' }],
      }],
      data: [
        { object: 'hdesk_type', externalId: 'name', records: types.map((name) => ({ name })) },
        { object: 'hdesk_product', externalId: 'name', records: products },
      ],
    },
  };
}

/** The doors and the rows of one boot, as the signed-in administrator. */
function doors(stack: VerifyStack, token: () => string) {
  const ql = stack.kernel.getService<IObjectQLEngine>('objectql');
  const call = async (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', path: string, body?: unknown) => {
    const res = await stack.apiAs(token(), method, path, body);
    const answer: any = await res.json().catch(() => null);
    expect(res.status, `${method} ${path}: ${JSON.stringify(answer)}`).toBeLessThan(300);
    return answer;
  };
  const rows = async (object: string, where?: Record<string, unknown>): Promise<any[]> =>
    await ql.find(object, { ...(where ? { where } : {}), context: SYS });
  return {
    ql, call, rows,
    names: async (object: string, where?: Record<string, unknown>) => (await rows(object, where)).map((row) => row.name).sort(),
    enter: (object: string, record: Record<string, unknown>) => call('POST', `/data/${object}`, record),
    install: (body: unknown) => call('POST', BASE, body),
    purge: async (id = DESK) => (await call('POST', `${BASE}/${id}/purge-sample-data`, {})).data,
    reload: async (id = DESK) => (await call('POST', `${BASE}/${id}/reseed-sample-data`, {})).data,
    /** What the count door and the listing say. */
    said: async (id = DESK) => {
      const { count, kept } = (await call('GET', `${BASE}/${id}/sample-data`)).data;
      const item = (await call('GET', BASE)).data.items.find((i: any) => i.manifestId === id);
      return { count, kept, withSampleData: item?.withSampleData };
    },
  };
}

describe('dogfood: a purge deletes sample records only', () => {
  let stack: VerifyStack;
  let storageDir: string;
  let at: ReturnType<typeof doors>;

  /** The record of loaded sample rows as an install from before the ids were kept left it. */
  const forgetIds = async () => {
    for (const row of await at.rows('sys_seed_landed_key')) {
      await at.ql.update('sys_seed_landed_key', { id: row.id, record_id: null }, { context: SYS } as never);
    }
  };
  const empty = async () => {
    for (const object of ['hdesk_product', 'hdesk_type', 'hdesk_log']) {
      for (const { id } of await at.rows(object)) await at.ql.delete(object, { where: { id }, context: SYS });
    }
  };

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-samples-only-'));
    stack = await bootShowcase({
      extraPlugins: [new AuditPlugin(), new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    const token = await stack.signIn();
    at = doors(stack, () => token);
    await at.install(desk('1.0.0', TYPES, []));
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('the three samples purged, their names entered by hand: the entered records stay and are no sample data', async () => {
    expect(await at.said()).toEqual({ count: 3, kept: undefined, withSampleData: true });
    expect(await at.purge()).toMatchObject({ deleted: 3, withSampleData: false });

    for (const name of TYPES) await at.enter('hdesk_type', { name });

    expect(await at.said()).toEqual({ count: 0, kept: undefined, withSampleData: false });
    expect(await at.purge()).toEqual({ manifestId: DESK, deleted: 0, skipped: 3, errors: 0, withSampleData: false });
    expect(await at.names('hdesk_type')).toEqual(TYPES);
  }, LIMIT_MS);

  it('purge, load again, purge leaves nothing: the records loaded again are samples', async () => {
    await empty();
    expect(await at.reload()).toMatchObject({ inserted: 3 });
    expect(await at.said()).toEqual({ count: 3, kept: undefined, withSampleData: true });
    expect(await at.purge()).toMatchObject({ deleted: 3, errors: 0 });
    expect(await at.names('hdesk_type')).toEqual([]);
  }, LIMIT_MS);

  it('a sample somebody edited goes; one deleted by hand and entered again stays', async () => {
    await at.reload();
    const idOf = async (name: string) => (await at.rows('hdesk_type', { name }))[0].id;
    await at.call('PATCH', `/data/hdesk_type/${await idOf('Fault')}`, { note: 'ours' });
    await at.call('DELETE', `/data/hdesk_type/${await idOf('Refund')}`);
    await at.enter('hdesk_type', { name: 'Refund' });

    expect((await at.said()).count).toBe(2);
    expect(await at.purge()).toMatchObject({ deleted: 2, withSampleData: false });
    expect(await at.names('hdesk_type')).toEqual(['Refund']);
  }, LIMIT_MS);

  it('a record entered or imported under the id of a deleted sample stays', async () => {
    await empty();
    await at.reload();
    const samples = await at.rows('hdesk_type');
    const [fault] = samples.filter(({ name }) => name === 'Fault');
    await at.call('DELETE', `/data/hdesk_type/${fault.id}`);
    await at.enter('hdesk_type', { id: fault.id, name: 'Fault', note: 'ours' });
    // PRECONDITION: the create door keeps the id the caller sends.
    expect((await at.rows('hdesk_type', { name: 'Fault' })).map(({ id }) => id)).toEqual([fault.id]);

    expect(await at.said()).toEqual({ count: 2, kept: undefined, withSampleData: true });
    expect(await at.purge()).toMatchObject({ deleted: 2, withSampleData: false });
    expect(await at.names('hdesk_type')).toEqual(['Fault']);

    await empty();
    await at.reload();
    const again = await at.rows('hdesk_type');
    expect(await at.purge()).toMatchObject({ deleted: 3 });
    await at.call('POST', '/data/hdesk_type/import', { format: 'csv', csv: ['id,name,note', ...again.map(({ id, name }) => `${id},${name},ours`)].join('\n') });
    // PRECONDITION: so does the import.
    expect((await at.rows('hdesk_type')).map(({ id }) => id).sort()).toEqual(again.map(({ id }) => id).sort());

    expect(await at.said()).toEqual({ count: 0, kept: undefined, withSampleData: false });
    expect(await at.purge()).toMatchObject({ deleted: 0 });
    expect(await at.names('hdesk_type')).toEqual(TYPES);
  }, LIMIT_MS);

  it('a record that was there before a newer version ships a sample of its name stays', async () => {
    await empty();
    await at.reload();
    await at.enter('hdesk_type', { name: 'Billing' });
    await at.install(desk('1.1.0', [...TYPES, 'Billing'], []));

    expect((await at.said()).count).toBe(3);
    expect(await at.purge()).toMatchObject({ deleted: 3, withSampleData: false });
    expect(await at.names('hdesk_type')).toEqual(['Billing']);
  }, LIMIT_MS);

  it('a sample whose audit entry is gone is told by its age, loaded again or not; a younger record under its id is unclear', async () => {
    await empty();
    await at.reload();
    await at.install(desk('1.1.1', [...TYPES, 'Praise'], []));
    const [fault] = await at.rows('hdesk_type', { name: 'Fault' });
    await at.call('DELETE', `/data/hdesk_type/${fault.id}`);
    await at.enter('hdesk_type', { id: fault.id, name: 'Fault' });
    for (const { id } of await at.rows('sys_audit_log', { object_name: 'hdesk_type', action: 'create' })) {
      await at.ql.delete('sys_audit_log', { where: { id }, context: SYS });
    }
    // [#47863] Loading Question and Refund again gave their keys the time of that load.
    const kept = { count: 1, holdingRecords: 0, needed: 0, unclear: 1 };
    expect(await at.said()).toEqual({ count: 3, kept, withSampleData: true });
    expect(await at.purge()).toMatchObject({ deleted: 3, kept });
    // Billing came with the version before, whose samples the reload was of.
    expect(await at.names('hdesk_type')).toEqual(['Billing', 'Fault']);
  }, LIMIT_MS);

  describe('a database from before the ids were kept', () => {
    const PRODUCTS = [
      { name: 'Repair', price: 80, type: 'Fault' },
      { name: 'Service plan', price: 55 },
      { name: 'Deposit', price: 20 },
      { name: 'Gift card', active: true },
      { name: 'Trial', price: { dialect: 'cel', source: '1 + 1' } },
    ];

    it('the audit log tells: samples with values of their own go, records people entered are not counted, the rest stays as unclear', async () => {
      await empty();
      await at.install(desk('1.2.0', TYPES, PRODUCTS));
      await at.reload();
      // Loaded again once more, so every row is younger than its recorded key.
      await at.purge();
      await at.reload();
      expect(await at.names('hdesk_product')).toEqual(['Deposit', 'Gift card', 'Repair', 'Service plan', 'Trial']);
      const replaced = async (object: string, name: string, again: () => Promise<unknown>) => {
        const [sample] = await at.rows(object, { name });
        await at.call('DELETE', `/data/${object}/${sample.id}`);
        await again();
        const [row] = await at.rows(object, { name });
        const [entry] = await at.rows('sys_audit_log', { object_name: object, record_id: row.id, action: 'create' });
        return { user: entry.user_id, actor: entry.actor };
      };
      // An automation nobody started is named in the log, by its flow.
      expect(await replaced('hdesk_product', 'Service plan', () => at.ql.insert('hdesk_log', { name: 'go' }, { context: SYS })))
        .toEqual({ user: null, actor: 'svc:flow:hdesk_log_product' });
      // ⛔ Code that writes as the system names nobody, as a load does: only the values tell them apart.
      expect(await replaced('hdesk_product', 'Deposit', () => at.ql.insert('hdesk_product', { name: 'Deposit', price: 1 }, { context: SYS })))
        .toEqual({ user: null, actor: null });
      expect(await replaced('hdesk_type', 'Refund', () => at.enter('hdesk_type', { name: 'Refund' }))).toMatchObject({ user: expect.any(String) });
      await forgetIds();

      // Repair goes. Unclear: Deposit, the two products whose only value is a
      // default or computed, and the two types left, which carry a name alone.
      // Service plan and Refund are not samples, and are not counted.
      const kept = { count: 5, holdingRecords: 0, needed: 0, unclear: 5 };
      expect(await at.said()).toEqual({ count: 1, kept, withSampleData: true });
      expect(await at.purge()).toMatchObject({ deleted: 1, errors: 0, kept, withSampleData: true });
      expect(await at.names('hdesk_product')).toEqual(['Deposit', 'Gift card', 'Service plan', 'Trial']);
      expect(await at.names('hdesk_type')).toEqual(TYPES);
    }, LIMIT_MS);

    it('a newer version changed a sample: the record created with the old values is unclear', async () => {
      await empty();
      await at.install(desk('1.3.0', [], [{ name: 'Repair', price: 80 }]));
      await at.reload();
      await forgetIds();
      expect((await at.said()).count).toBe(1);
      await at.install(desk('1.4.0', [], [{ name: 'Repair', price: 90 }]));
      expect(await at.said()).toEqual({ count: 0, kept: { count: 1, holdingRecords: 0, needed: 0, unclear: 1 }, withSampleData: true });
    }, LIMIT_MS);

    it('without the audit entry the record is unclear, and stays', async () => {
      const [repair] = await at.rows('hdesk_product', { name: 'Repair' });
      await at.install(desk('1.5.0', [], [{ name: 'Repair', price: 80 }]));
      expect((await at.said()).count).toBe(1);
      const [entry] = await at.rows('sys_audit_log', { object_name: 'hdesk_product', record_id: repair.id, action: 'create' });
      await at.ql.delete('sys_audit_log', { where: { id: entry.id }, context: SYS });
      expect(await at.said()).toEqual({ count: 0, kept: { count: 1, holdingRecords: 0, needed: 0, unclear: 1 }, withSampleData: true });
    }, LIMIT_MS);

    it('the example CRM: every one of its 28 samples is still told from its values', async () => {
      const { artifact } = buildShapedArtifact(crmStack as unknown as Record<string, unknown>);
      const { id, version } = artifact.manifest as { id?: string; version?: string };
      await at.install({ manifest: { ...artifact, id, version } });
      expect(await at.said(CRM)).toEqual({ count: 28, kept: undefined, withSampleData: true });
      await forgetIds();
      expect(await at.said(CRM)).toEqual({ count: 28, kept: undefined, withSampleData: true });
    }, LIMIT_MS);
  });
});

describe('dogfood: a purge deletes sample records only, one organization at a time', () => {
  const [A, B] = ['org_samples_a', 'org_samples_b'];
  let stack: VerifyStack;
  let storageDir: string;
  let at: ReturnType<typeof doors>;
  const as = (organizationId: string) => at.call('POST', '/auth/organization/set-active', { organizationId });

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-samples-only-wall-'));
    stack = await bootShowcase({
      multiTenant: 'posture-only',
      extraPlugins: [new AuditPlugin(), new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    let token = await stack.signIn();
    at = doors(stack, () => token);
    const [admin] = await at.rows('sys_user', { email: 'admin@objectos.ai' });
    for (const org of [A, B]) {
      await at.ql.insert('sys_organization', { id: org, name: org, slug: org }, { context: SYS });
      await at.ql.insert('sys_member', { id: `mem_${org}`, organization_id: org, user_id: admin.id, role: 'owner' }, { context: SYS });
    }
    token = await stack.signIn();
    await as(A);
    await at.install(desk('1.0.0', TYPES, []));
    await as(B);
    await at.reload();
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('records entered in A stay there, while B\'s samples of the same names are still B\'s to purge', async () => {
    await as(A);
    expect(await at.purge()).toMatchObject({ deleted: 3 });
    for (const name of TYPES) await at.enter('hdesk_type', { name });
    expect(await at.said()).toEqual({ count: 0, kept: undefined, withSampleData: false });
    expect(await at.purge()).toMatchObject({ deleted: 0 });

    await as(B);
    expect(await at.said()).toEqual({ count: 3, kept: undefined, withSampleData: true });
    expect(await at.purge()).toMatchObject({ deleted: 3 });
    expect(await at.names('hdesk_type', { organization_id: A })).toEqual(TYPES);
    expect(await at.names('hdesk_type', { organization_id: B })).toEqual([]);
  }, LIMIT_MS);
});
