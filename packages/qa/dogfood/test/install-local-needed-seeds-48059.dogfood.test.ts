// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION — the seed rows an app needs are no sample data (#48059).
//
// ## What was measured before the fix
//
// Every seed row of an installed app was a sample: "Purge sample data" deleted
// the settings record and the default plan with it, no upgrade brought them
// back, and an unmanaged copy without the sample data started without them.
//
// ## What this file pins, through the real doors and engine
//
// A dataset with `sample: false`, next to one without the key in every case:
//
//   1. the purge leaves its rows, with the company's own value, and the counts
//      and the listing leave them out; a needed row a person deletes after
//      that stays deleted, as does one deleted before the purge, and a new one
//      of a later version loads;
//   2. a company that purged before its app declared the key gets the rows
//      back with the upgrade, and no sample;
//   3. a sample keyed on a needed row is still found and purged, and a sample
//      that a needed row requires stays;
//   4. an app whose every dataset has the key has no sample data;
//   5. an install that holds its samples because an earlier install left some
//      loads the needed rows at once, and a failure of that load is said beside
//      the choice;
//   6. an unmanaged copy without the sample data has the needed rows alone, and
//      a link of theirs to a sample is empty and no error, renamed or not;
//   7. an app restored into an empty database gets them back, and one restored
//      over data that holds such a row leaves it as it is, whatever its `mode`;
//   8. under an organization wall: what one organization purged leaves a new
//      organization with everything, and its own upgrade loads the needed rows;
//   9. the key on an object the package does not define is refused.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { bootShowcase } from './showcase-boot.js';

const SYS = { isSystem: true } as ExecutionContext;
const BASE = '/marketplace/install-local';
const ERP = 'com.example.nerp';
const LIMIT_MS = 120_000;

const object = (name: string, fields: Record<string, object>) => ({
  name, label: name, sharingModel: 'public_read_write',
  fields: Object.fromEntries(Object.entries({ name: { type: 'text', required: true }, ...fields }).map(([field, def]) => [field, { name: field, label: field, ...def }])),
});
const OBJECTS = [
  object('nerp_setting', { day_limit: { type: 'number' } }),
  object('nerp_product', {}),
  object('nerp_price', { product: { type: 'lookup', reference: 'nerp_product' }, setting: { type: 'lookup', reference: 'nerp_setting' } }),
];
const NEEDED = { sample: false };
const settings = (names: string[], extra: object = NEEDED) =>
  ({ object: 'nerp_setting', externalId: 'name', ...extra, records: names.map((name) => ({ name, day_limit: 5 })) });
const products = (names: string[], extra: object = {}) => ({ object: 'nerp_product', externalId: 'name', ...extra, records: names.map((name) => ({ name })) });
/** Keyed on the setting it belongs to. */
const prices = { object: 'nerp_price', externalId: ['name', 'setting'], records: [{ name: 'List', setting: 'default', product: 'Desk' }] };
const erp = (version: string, data: object[], objects = OBJECTS) =>
  ({ manifest: { id: ERP, namespace: 'nerp', name: 'ERP', version, type: 'app', installModes: ['managed', 'unmanaged'], objects, data } });

let stack: VerifyStack;
let token: string;
let dir: string;
let plugin: MarketplaceInstallLocalPlugin;

const ql = () => stack.kernel.getService<IObjectQLEngine>('objectql');
const call = async (method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, status = 200) => {
  const res = await stack.apiAs(token, method, path, body);
  const answer: any = await res.json().catch(() => null);
  expect(res.status, `${method} ${path}: ${JSON.stringify(answer)}`).toBe(status);
  return status === 200 ? answer.data ?? answer : answer.error;
};
const install = async (body: object, options: object = {}) => (await call('POST', BASE, { ...body, ...options })).seeded;
const purge = (status?: number) => call('POST', `${BASE}/${ERP}/purge-sample-data`, {}, status);
const count = () => call('GET', `${BASE}/${ERP}/sample-data`);
const listed = async () => {
  const answer = await call('GET', BASE);
  return (answer.items ?? answer.packages ?? answer).find((entry: any) => entry.manifestId === ERP);
};
const rows = async (name: string) => (await ql().find(name, { context: SYS })) as Array<Record<string, any>>;
const names = async (name: string) => (await rows(name)).map((row) => row.name).sort();
const remove = async (name: string, row: string) => {
  for (const { id } of (await rows(name)).filter((r) => r.name === row)) await ql().delete(name, { where: { id }, context: SYS });
};

const boot = async (databaseFile?: string, opts: Parameters<typeof bootShowcase>[0] = {}) => {
  plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(dir, 'ledger') });
  stack = await bootShowcase({
    ...opts,
    ...(databaseFile ? { databaseFile } : {}),
    extraPlugins: [plugin],
  });
  token = await stack.signIn();
};
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'dogfood-needed-seeds-')); });
afterEach(async () => {
  await stack?.stop?.();
  rmSync(dir, { recursive: true, force: true });
});

describe('dogfood: seed rows an app needs are no sample data', () => {
  it('the purge, its counts and the next version', async () => {
    await boot();
    const report = await install(erp('1.0.0', [settings(['default', 'plan']), products(['Desk', 'Lamp']), prices]));
    expect(report).toMatchObject({ inserted: 5, errors: 0 });
    expect(report.objects.find((o: any) => o.object === 'nerp_setting')).toMatchObject({ inserted: 2, sample: false });
    expect(report.objects.filter((o: any) => o.object !== 'nerp_setting').every((o: any) => !('sample' in o))).toBe(true);
    const [setting] = (await rows('nerp_setting')).filter((row) => row.name === 'default');
    await ql().update('nerp_setting', { id: setting.id, day_limit: 9 }, { context: SYS });
    expect(await count()).toMatchObject({ count: 3, unidentified: 0 });

    // The price is keyed on the needed setting, and is found by it.
    expect(await purge()).toMatchObject({ deleted: 3, errors: 0, withSampleData: false });
    expect(await rows('nerp_setting')).toMatchObject([{ name: 'default', day_limit: 9 }, { name: 'plan' }]);
    expect(await count()).toMatchObject({ count: 0, unidentified: 0 });
    expect(await listed()).toMatchObject({ withSampleData: false });

    // A person's removal after the purge holds; a new needed row loads; no sample does.
    await remove('nerp_setting', 'plan');
    expect(await install(erp('2.0.0', [settings(['default', 'plan', 'tax']), products(['Desk', 'Chair']), prices]))).toMatchObject({ inserted: 1, errors: 0 });
    expect(await names('nerp_setting')).toEqual(['default', 'tax']);
    expect(await names('nerp_product')).toEqual([]);
    expect(await count()).toMatchObject({ count: 0 });

    // Loading the samples again counts the samples.
    expect(await call('POST', `${BASE}/${ERP}/reseed-sample-data`, {})).toMatchObject({ inserted: 3, skipped: 0, withSampleData: true });
  }, LIMIT_MS);

  it('purged before the app declared the key, then upgraded', async () => {
    await boot();
    await install(erp('1.0.0', [settings(['default'], {}), products(['Desk'])]));
    expect(await purge()).toMatchObject({ deleted: 2 });
    expect(await names('nerp_setting')).toEqual([]);

    expect(await install(erp('2.0.0', [settings(['default']), products(['Desk', 'Chair'])]))).toMatchObject({ inserted: 1, errors: 0 });
    expect(await names('nerp_setting')).toEqual(['default']);
    expect(await names('nerp_product')).toEqual([]);
    await remove('nerp_setting', 'default');
    expect(await install(erp('3.0.0', [settings(['default']), products(['Desk'])]))).toMatchObject({ inserted: 0 });
  }, LIMIT_MS);

  it('a needed row a person deleted stays away over a purge', async () => {
    await boot();
    const data = [settings(['default', 'plan']), products(['Desk'])];
    await install(erp('1.0.0', data));
    await remove('nerp_setting', 'plan');
    await install(erp('1.1.0', data));
    expect(await names('nerp_setting')).toEqual(['default']);
    await purge();
    await install(erp('2.0.0', data));
    expect(await names('nerp_setting')).toEqual(['default']);
    expect(await names('nerp_product')).toEqual([]);
  }, LIMIT_MS);

  it('a needed row that requires a sample keeps it; an app without samples has nothing to purge', async () => {
    await boot();
    const objects = [OBJECTS[0], OBJECTS[1], object('nerp_price', { product: { type: 'lookup', reference: 'nerp_product', required: true } })];
    const needed = { object: 'nerp_price', externalId: 'name', sample: false, records: [{ name: 'List', product: 'Desk' }] };
    await install(erp('1.0.0', [products(['Desk', 'Lamp']), needed], objects));
    expect(await count()).toMatchObject({ count: 1, kept: { count: 1 } });
    expect(await purge()).toMatchObject({ deleted: 1, kept: { count: 1 } });
    expect([await names('nerp_product'), await names('nerp_price')]).toEqual([['Desk'], ['List']]);

    await install(erp('2.0.0', [products(['Desk', 'Lamp'], NEEDED), needed], objects));
    expect(await count()).toMatchObject({ count: 0 });
    expect(await listed()).toMatchObject({ withSampleData: false });
    expect(await purge(400)).toMatchObject({ code: 'NOTHING_TO_PURGE' });
    expect(await names('nerp_product')).toEqual(['Desk', 'Lamp']);
  }, LIMIT_MS);

  it('an install that holds its samples loads the needed rows', async () => {
    await boot();
    await install(erp('1.0.0', [settings(['default']), products(['Desk'])]));
    await call('DELETE', `${BASE}/${ERP}`);
    const held = await install(erp('2.0.0', [settings(['default', 'tax']), products(['Desk', 'Chair'])]), { earlierSampleData: 'ask' });
    expect(held).toMatchObject({ mode: 'skipped', reason: 'earlier-sample-data', earlierSampleData: { count: 1 } });
    expect(await names('nerp_setting')).toEqual(['default', 'tax']);
    expect(await names('nerp_product')).toEqual(['Desk']);

    await call('DELETE', `${BASE}/${ERP}`);
    (plugin as unknown as { runInlineSeed: () => Promise<never> }).runInlineSeed = async () => { throw new Error('no language'); };
    expect(await install(erp('3.0.0', [settings(['default']), products(['Desk', 'Chair'])]), { earlierSampleData: 'ask' })).toMatchObject({
      reason: 'earlier-sample-data', earlierSampleData: { count: 1 }, errors: 1, errorSample: expect.stringContaining('no language'),
    });
  }, LIMIT_MS);

  it('the key on an object the package does not define', async () => {
    await boot();
    for (const installMode of ['managed', 'unmanaged']) {
      const body = erp('1.0.0', [settings(['default']), { ...settings(['Ops']), object: 'sys_team' }]);
      expect(await call('POST', BASE, { ...body, installMode }, 422)).toMatchObject({ code: 'VALIDATION_ERROR', details: { refusals: [{ path: 'data[1].sample' }] } });
    }
    expect(await listed()).toBeUndefined();
  }, LIMIT_MS);

  it.each([undefined, 'nerp_two'])('a needed row that links to a sample, in an unmanaged copy (namespace %s)', async (targetNamespace) => {
    await boot();
    const needed = { object: 'nerp_price', externalId: 'name', ...NEEDED, records: [{ name: 'List', product: 'Desk' }] };
    const answer = await call('POST', BASE, { ...erp('1.0.0', [products(['Desk']), needed]), installMode: 'unmanaged', ...(targetNamespace ? { targetNamespace } : {}) });
    expect(answer.seeded).toMatchObject({ inserted: 1, errors: 0 });
    const [price] = await rows(`${targetNamespace ?? 'nerp'}_price`);
    expect(price.product ?? null).toBeNull();
  }, LIMIT_MS);

  it('an unmanaged copy without the sample data', async () => {
    await boot();
    const body = erp('1.0.0', [settings(['default'], { ...NEEDED, dependsOn: ['nerp_product'] }), products(['Desk'])]);
    const answer = await call('POST', BASE, { ...body, installMode: 'unmanaged' });
    expect(answer.seeded).toMatchObject({ mode: 'inline', inserted: 1, errors: 0 });
    expect(answer.copied.filter((item: any) => item.type === 'seed')).toHaveLength(1);
    expect(await names('nerp_setting')).toEqual(['default']);
    expect(await names('nerp_product')).toEqual([]);

    const copy = `${BASE}/${answer.targetPackageId}`;
    expect(await call('GET', `${copy}/sample-data`)).toMatchObject({ count: 0 });
    expect(await call('POST', `${copy}/purge-sample-data`, {}, 400)).toMatchObject({ code: 'NOTHING_TO_PURGE' });
    expect(await names('nerp_setting')).toEqual(['default']);
  }, LIMIT_MS);

  it('two organizations behind a wall', async () => {
    await boot(undefined, { multiTenant: 'posture-only' });
    const [A, B] = ['org_needed_a', 'org_needed_b'];
    const [admin] = await ql().find('sys_user', { where: { email: 'admin@objectos.ai' }, context: SYS });
    await ql().insert('sys_organization', { id: A, name: A, slug: A }, { context: SYS });
    await ql().insert('sys_member', { id: `mem_${A}`, organization_id: A, user_id: admin.id, role: 'owner' }, { context: SYS });
    token = await stack.signIn();
    await call('POST', '/auth/organization/set-active', { organizationId: A });
    const of = async (name: string, org: string) => (await rows(name)).filter((row) => row.organization_id === org).map((row) => row.name).sort();

    // The key comes after A's purge, so A's rows went with it.
    await install(erp('1.0.0', [settings(['default'], {}), products(['Desk'])]));
    await purge();
    expect(await of('nerp_setting', A)).toEqual([]);
    expect(await install(erp('2.0.0', [settings(['default']), products(['Desk'])]))).toMatchObject({ inserted: 1, errors: 0 });
    await stack.kernel.getService<(org: string) => Promise<unknown>>('seed-replayer')(B);
    expect([await of('nerp_setting', A), await of('nerp_product', A)]).toEqual([['default'], []]);
    expect([await of('nerp_setting', B), await of('nerp_product', B)]).toEqual([['default'], ['Desk']]);
  }, LIMIT_MS);

  it('an app restored into an empty database', async () => {
    await boot(join(dir, 'one.db'));
    await install(erp('1.0.0', [settings(['default']), products(['Desk'])]));
    await stack.stop();
    await boot(join(dir, 'two.db'));
    expect(await names('nerp_setting')).toEqual(['default']);
    expect(await names('nerp_product')).toEqual([]);
    expect(await listed()).toMatchObject({ withSampleData: false, sampleDataNotLoaded: { reason: 'restored' } });
  }, LIMIT_MS);

  it.each(['upsert', 'ignore'])('an app restored over data that holds its needed row leaves that row as it is (mode %s)', async (mode) => {
    const data = [settings(['default'], { ...NEEDED, mode }), products(['Desk'])];
    await boot(join(dir, 'theirs.db'));
    await install(erp('1.0.0', data));
    await purge();
    const [setting] = await rows('nerp_setting');
    await ql().update('nerp_setting', { id: setting.id, day_limit: 9 }, { context: SYS });
    await stack.stop();
    // The install record of another place: its samples were not purged there.
    rmSync(join(dir, 'ledger'), { recursive: true, force: true });
    await boot(join(dir, 'other.db'));
    await install(erp('1.0.0', data));
    await stack.stop();

    await boot(join(dir, 'theirs.db'));
    expect(await rows('nerp_setting')).toMatchObject([{ id: setting.id, name: 'default', day_limit: 9 }]);
    expect(await names('nerp_product')).toEqual([]);
  }, LIMIT_MS);
});
