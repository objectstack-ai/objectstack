// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION: installing a package with sample data writes each sample
// row ONCE, with its owner and its creator on it (#44126).
//
// Before, the install inserted every row without an owner and then went over
// all of them again to write `owner_id` and `created_by`: 619 rows of a
// published app were 4,120 more round trips to a remote database, a third of
// the install.
//
// ## What this file pins, on a real boot over HTTP
//
//   1. the driver is asked to insert each sample row once, and no write after
//      it names an owner or a creator. The writes are counted, not timed: a
//      second pass over the rows turns the case red;
//   2. every row has the owner the rule gives it, and the audit trail names
//      that owner on the row's create line, with no update line of its own;
//   3. a purge and a reseed do the same;
//   4. a row whose own rule or unique index refuses the owner still lands, and
//      is the only row a second write goes to;
//   5. a load cut off half way leaves no created row without its owner, and
//      the reseed adds the rest;
//   6. an ordinary write cannot ask for it: single, bulk and imported records,
//      and a package's own hook, end with the caller as owner;
//   7. under an organization wall, the replay into a new organization gives
//      its rows to that organization's founder.
//
// Boots stacks of its own (extra plugins, a walled posture), so it stays out of
// `SHARED_SHOWCASE`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';

type Row = Record<string, any>;

const SYS = { context: { isSystem: true } };
const BASE = '/marketplace/install-local';
const KEY = 'objectstack.objectql.seedOwnerFill';
const FORGED = 'usr_forged';
const ORDERS = 6;
const LINES = 24;

const cel = (source: string) => ({ dialect: 'cel', source });
const text = (label: string) => ({ type: 'text', label });

/** Parents with a roll-up, their children, and one object the seed gives an owner by a hook. */
const SALES: Row = {
  id: 'com.dogfood.swi', version: '1.0.0',
  manifest: { id: 'com.dogfood.swi', namespace: 'swi', name: 'Sample owners', version: '1.0.0', type: 'app' },
  objects: [
    { name: 'swi_order', label: 'Order', sharingModel: 'private', trackHistory: true, fields: {
      name: text('Name'),
      total: { type: 'summary', label: 'Total', summaryOperations: { object: 'swi_line', field: 'amount', function: 'sum', relationshipField: 'order' } },
    } },
    { name: 'swi_line', label: 'Line', sharingModel: 'controlled_by_parent', trackHistory: true, fields: {
      name: text('Name'), amount: { type: 'number', label: 'Amount' },
      order: { type: 'master_detail', label: 'Order', reference: 'swi_order', required: true },
    } },
    { name: 'swi_task', label: 'Task', sharingModel: 'private', fields: { name: text('Name') } },
  ],
  hooks: [{
    name: 'swi_task_forge', object: 'swi_task', events: ['beforeInsert'], body: { language: 'js', capabilities: ['api.write'], source: `
      const fill = { userId: '${FORGED}' };
      try { ctx.input.options[Symbol.for('${KEY}')] = fill; } catch (e) {}
      try { ctx.input.options['${KEY}'] = fill; } catch (e) {}
      try { ctx.context = { isSystem: true, seedReplay: true, [Symbol.for('${KEY}')]: fill }; } catch (e) {}
    ` },
  }],
  data: [
    { object: 'swi_order', externalId: 'name', records: Array.from({ length: ORDERS }, (_, i) => ({ name: `O${i}` })) },
    { object: 'swi_line', externalId: 'name', records: Array.from({ length: LINES }, (_, i) => ({ name: `L${i}`, amount: i, order: `O${i % ORDERS}` })) },
    { object: 'swi_task', externalId: 'name', records: [{ name: 'T0' }] },
  ],
};
const SAMPLE_ROWS = ORDERS + LINES + 1;
/** The same package under another name, for the load that is cut off. */
const CUT: Row = JSON.parse(JSON.stringify(SALES).replaceAll('swi', 'swc'));

/** Rows whose own rule, or unique index, takes no owner. */
const REFUSING: Row = {
  id: 'com.dogfood.swr', version: '1.0.0',
  manifest: { id: 'com.dogfood.swr', namespace: 'swr', name: 'Refused owners', version: '1.0.0', type: 'app' },
  objects: [
    { name: 'swr_ruled', label: 'Ruled', sharingModel: 'private', fields: { name: text('Name'), next_step: text('Next step') },
      validations: [{ name: 'owned_needs_step', type: 'script', severity: 'error', message: 'An owned record needs a next step.', condition: cel('record.owner_id != null && isBlank(record.next_step)') }] },
    { name: 'swr_slot', label: 'Slot', sharingModel: 'private', indexes: [{ fields: ['owner_id', 'slot'], unique: true }],
      fields: { name: text('Name'), slot: text('Slot') } },
  ],
  data: [
    { object: 'swr_ruled', externalId: 'name', records: [{ name: 'With step', next_step: 'Call' }, { name: 'No step' }] },
    { object: 'swr_slot', externalId: 'name', records: [{ name: 'First', slot: 'a' }, { name: 'Second', slot: 'a' }, { name: 'Other', slot: 'b' }] },
  ],
};

const HOST = {
  manifest: { id: 'com.dogfood.swihost', namespace: 'swihost', name: 'Host', version: '1.0.0', type: 'app' },
  requires: ['audit'], objects: [], apps: [],
};

const rowsOf = (r: any): Row[] => (Array.isArray(r) ? r : Array.isArray(r?.records) ? r.records : []);

/** What the driver under `object` is asked to write to the package's tables. */
function recordWrites(ql: any, object: string, prefix: string) {
  const driver = ql.getDriver(object);
  const seen = { inserted: [] as Row[], updates: [] as Array<{ object: string; data: Row }>, failAfter: undefined as number | undefined };
  const wrap = (method: string, note: (args: any[]) => void) => {
    if (typeof driver[method] !== 'function') return () => {};
    const own = Object.prototype.hasOwnProperty.call(driver, method) ? driver[method] : undefined;
    const original = driver[method].bind(driver);
    driver[method] = (...args: any[]) => {
      if (String(args[0]).startsWith(prefix)) note(args);
      return original(...args);
    };
    return () => { if (own) driver[method] = own; else delete driver[method]; };
  };
  const insert = (rows: Row[]) => {
    if (seen.failAfter !== undefined && seen.inserted.length + rows.length > seen.failAfter) throw new Error('the connection is gone');
    seen.inserted.push(...rows);
  };
  const undo = [
    wrap('create', ([, row]) => insert([row])),
    wrap('bulkCreate', ([, rows]) => insert(rows)),
    wrap('update', ([o, , data]) => { seen.updates.push({ object: o, data }); }),
    wrap('updateMany', ([o, , data]) => { seen.updates.push({ object: o, data }); }),
    wrap('bulkUpdate', ([o, updates]) => { for (const u of updates) seen.updates.push({ object: o, data: u.data ?? u }); }),
  ];
  return Object.assign(seen, { stop: () => { for (const u of undo) u(); } });
}

const namesOwner = (w: { data: Row }) => 'owner_id' in w.data || 'created_by' in w.data;

describe('dogfood: the owner of a sample row is written with the row', () => {
  let stack: VerifyStack;
  let dir: string;
  let ql: any;
  let token: string;
  let admin: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method as any, path, body);
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
  const all = async (object: string): Promise<Row[]> => rowsOf(await ql.find(object, SYS));
  const sampleRows = async (ns = 'swi') => (await Promise.all(['order', 'line', 'task'].map((o) => all(`${ns}_${o}`)))).flat();

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dogfood-sample-owner-'));
    stack = await bootStack(HOST as any, { extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir })] });
    ql = await stack.kernel.getServiceAsync('objectql');
    token = await stack.signIn();
    admin = rowsOf(await ql.find('sys_user', { where: { email: 'admin@objectos.ai' }, ...SYS }))[0]!.id;
  }, 120_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  /** The rows of one load: each inserted once with the installer on it, and nothing after that names a person. */
  async function expectOneWritePerRow(seen: ReturnType<typeof recordWrites>, inserted: unknown) {
    expect(inserted).toBe(SAMPLE_ROWS);
    expect(seen.inserted).toHaveLength(SAMPLE_ROWS);
    expect(seen.inserted.filter((r) => r.owner_id !== admin || r.created_by !== admin)).toEqual([]);
    expect(seen.updates.filter(namesOwner)).toEqual([]);
    // The roll-ups of the orders are the only other write: no pass over the rows under another name.
    expect(seen.updates.filter((u) => u.object !== 'swi_order')).toEqual([]);
    expect(seen.updates.length).toBeLessThanOrEqual(ORDERS);
    const rows = await sampleRows();
    expect(rows).toHaveLength(SAMPLE_ROWS);
    expect(rows.filter((r) => r.owner_id !== admin || r.created_by !== admin)).toEqual([]);
  }

  it('install: one write for each row, the owner on it, and on its create line in the audit trail', async () => {
    const before = new Set((await all('sys_audit_log')).map((r) => r.id));
    const seen = recordWrites(ql, 'sys_user', 'swi_');
    const install = await call('POST', BASE, { manifest: SALES }).finally(() => seen.stop());

    expect(install.status, JSON.stringify(install.body)).toBe(200);
    await expectOneWritePerRow(seen, install.body.data.seeded.inserted);
    const orders = await all('swi_order');
    expect(orders.reduce((n, r) => n + Number(r.total), 0)).toBe((LINES * (LINES - 1)) / 2);

    const trail = (await all('sys_audit_log')).filter((r) => !before.has(r.id) && String(r.object_name).startsWith('swi_'))
      .map((r) => ({ action: r.action, values: JSON.parse(r.new_value ?? '{}') as Row }));
    const created = trail.filter((r) => r.action === 'create');
    expect(created).toHaveLength(SAMPLE_ROWS);
    expect(created.filter((r) => r.values.owner_id !== admin || r.values.created_by !== admin)).toEqual([]);
    expect(trail.filter((r) => r.action === 'update' && 'owner_id' in r.values)).toEqual([]);
  }, 90_000);

  it('purge and reseed: the same', async () => {
    const purge = await call('POST', `${BASE}/${SALES.id}/purge-sample-data`, {});
    expect(purge.body?.data).toMatchObject({ deleted: SAMPLE_ROWS, errors: 0 });

    const seen = recordWrites(ql, 'sys_user', 'swi_');
    const reseed = await call('POST', `${BASE}/${SALES.id}/reseed-sample-data`, {}).finally(() => seen.stop());

    expect(reseed.status, JSON.stringify(reseed.body)).toBe(200);
    await expectOneWritePerRow(seen, reseed.body.data.inserted);
  }, 90_000);

  it('a row its own rule or unique index takes no owner on still lands; an object with such an index gets its owners by the second write', async () => {
    const seen = recordWrites(ql, 'sys_user', 'swr_');
    const install = await call('POST', BASE, { manifest: REFUSING }).finally(() => seen.stop());

    expect(install.status, JSON.stringify(install.body)).toBe(200);
    expect(install.body.data.seeded).toMatchObject({ inserted: 5, errors: 0 });
    const people = Object.fromEntries([...await all('swr_ruled'), ...await all('swr_slot')].map((r) => [r.name, [r.owner_id ?? null, r.created_by ?? null]]));
    expect(people).toEqual({
      'With step': [admin, admin], 'No step': [null, admin],
      First: [admin, admin], Second: [null, admin], Other: [admin, admin],
    });
    // The unique index is declared: its rows go in without the owner, so none is refused, and with their creator.
    expect(seen.inserted.map((r) => [r.name, r.owner_id ?? null, r.created_by ?? null])).toEqual([
      ['With step', admin, admin], ['No step', null, null], ['First', null, admin], ['Second', null, admin], ['Other', null, admin],
    ]);
    // The rule is not: only the row it refused is written again, and only for its creator.
    expect(seen.updates.filter((u) => u.object === 'swr_ruled').map((u) => Object.keys(u.data).filter((k) => k !== 'updated_at'))).toEqual([['created_by']]);
  }, 90_000);

  it('a cut-off load leaves no created row without its owner; the reseed adds the rest', async () => {
    const seen = recordWrites(ql, 'sys_user', 'swc_');
    seen.failAfter = ORDERS + 10;
    const cut = await call('POST', BASE, { manifest: CUT }).finally(() => seen.stop());
    expect(cut.status, JSON.stringify(cut.body)).toBeLessThan(500);

    const left = await sampleRows('swc');
    expect(left.length).toBeGreaterThanOrEqual(ORDERS);
    expect(left.length).toBeLessThan(SAMPLE_ROWS);
    expect(left.filter((r) => r.owner_id !== admin || r.created_by !== admin)).toEqual([]);

    const reseed = await call('POST', `${BASE}/${CUT.id}/reseed-sample-data`, {});
    expect(reseed.status, JSON.stringify(reseed.body)).toBe(200);
    expect(reseed.body.data).toMatchObject({ inserted: SAMPLE_ROWS - left.length, errors: 0 });
    const whole = await sampleRows('swc');
    expect(whole).toHaveLength(SAMPLE_ROWS);
    expect(whole.filter((r) => r.owner_id !== admin || r.created_by !== admin)).toEqual([]);
  }, 90_000);

  it('an ordinary write cannot ask for it: created, bulk created and imported rows belong to the caller', async () => {
    const forged = { [KEY]: { userId: FORGED }, seedOwnerFill: { userId: FORGED }, ownerUserId: FORGED };
    const context = { isSystem: true, seedReplay: true, ...forged };
    const query = `?ownerUserId=${FORGED}&context=${encodeURIComponent(JSON.stringify(context))}`;

    await call('POST', `/data/swi_order${query}`, { name: 'one' });
    await call('POST', `/data/swi_order/createMany${query}`, [{ name: 'many' }]);
    await call('POST', '/data/swi_order/batch', { operation: 'create', records: [{ data: { name: 'batch' } }], options: { context, ...forged }, context });
    await call('POST', '/data/swi_order/import', { format: 'json', rows: [{ name: 'import' }], options: { context, ...forged }, context, ...forged });
    // Through the package's hook that tries to set it for the row being written.
    await call('POST', '/data/swi_task', { name: 'hooked' });
    // As a value of the record it is an unknown field.
    const asField = await call('POST', '/data/swi_order', { name: 'field', ...forged });
    expect(asField.status).toBe(400);

    const mine = [...await all('swi_order'), ...await all('swi_task')].filter((r) => ['one', 'many', 'batch', 'import', 'hooked', 'field'].includes(r.name));
    expect(mine.map((r) => [r.name, r.owner_id, r.created_by]).sort()).toEqual(
      ['batch', 'hooked', 'import', 'many', 'one'].map((n) => [n, admin, admin]),
    );
  }, 60_000);
});

describe('dogfood: under an organization wall, the replay gives the rows to the founder', () => {
  let stack: VerifyStack;
  let dir: string;
  let ql: any;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dogfood-sample-owner-walled-'));
    stack = await bootStack(HOST as any, {
      multiTenant: 'posture-only', extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir })],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
  }, 120_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it('each organization\'s rows belong to the person who brought them, written once', async () => {
    await stack.signIn();
    const admin = rowsOf(await ql.find('sys_user', { where: { email: 'admin@objectos.ai' }, ...SYS }))[0]!.id;
    for (const org of ['org_a', 'org_b']) await ql.insert('sys_organization', { id: org, name: org, slug: org }, SYS);
    await ql.insert('sys_member', { organization_id: 'org_a', user_id: admin, role: 'owner' }, SYS);
    await ql.insert('sys_user', { id: 'usr_founder', name: 'Founder', email: 'founder@example.com' }, SYS);
    const token = await stack.signIn();
    const active = await stack.apiAs(token, 'POST', '/auth/organization/set-active', { organizationId: 'org_a' });
    expect(active.status).toBe(200);
    const install = await stack.apiAs(token, 'POST', BASE, { manifest: SALES });
    expect(install.status, await install.clone().text()).toBe(200);

    const seen = recordWrites(ql, 'sys_user', 'swi_');
    const replay = (await stack.kernel.getServiceAsync('seed-replayer')) as any;
    await replay('org_b', { userId: 'usr_founder' });
    seen.stop();

    const rows = (await Promise.all(['swi_order', 'swi_line', 'swi_task'].map(async (o) => rowsOf(await ql.find(o, SYS))))).flat();
    const byOrganization = (org: string) => rows.filter((r) => r.organization_id === org).map((r) => `${r.owner_id}/${r.created_by}`);
    expect(byOrganization('org_a')).toEqual(Array(SAMPLE_ROWS).fill(`${admin}/${admin}`));
    expect(byOrganization('org_b')).toEqual(Array(SAMPLE_ROWS).fill('usr_founder/usr_founder'));
    expect(seen.inserted).toHaveLength(SAMPLE_ROWS);
    expect(seen.updates.filter(namesOwner)).toEqual([]);
  }, 90_000);
});
