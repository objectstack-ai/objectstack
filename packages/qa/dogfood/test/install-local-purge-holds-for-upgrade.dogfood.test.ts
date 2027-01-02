// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION — purged sample data stays away after an upgrade (#47863).
//
// ## What was measured before the fix
//
// An app with an English and a Chinese set of samples, installed by a company
// whose language was English, and purged. The company then changed its language
// to Chinese and installed a higher version: all Chinese samples loaded. What a
// purge left behind was the keys of the rows that had landed, and another
// language's rows, or a new version's, have other keys.
//
// ## What this file pins, through the real doors, settings service and engine
//
//   1. the card's four steps, with a version that also adds and renames samples
//      and adds a detail row: nothing loads, and nothing is refused;
//   2. *load again* loads the set of the company's language, and a later
//      upgrade adds its new samples again;
//   3. a row that is no sample, which the purge treats as one (today's line);
//   4. under an organization wall, a purge in one organization leaves another
//      organization, and another app on the same object, as they were.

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
const SHOP = 'com.example.pshop';
const LIMIT_MS = 120_000;

const named = (fields: Record<string, object>) =>
  Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, { name, label: name, ...field }]));
const set = (object: string, locale: string, records: Array<Record<string, unknown>>) => ({ object, externalId: 'name', locale: [locale], records });

/** Orders with their lines, one set for each language, and a settings row for every language. */
const shop = (version: string, en: string[], zh: string[], settings = ['general']) => ({
  manifest: {
    id: SHOP, namespace: 'pshop', name: 'Shop', version, type: 'app',
    objects: [
      { name: 'pshop_setting', label: 'Setting', sharingModel: 'public_read_write', fields: named({ name: { type: 'text', required: true } }) },
      { name: 'pshop_order', label: 'Order', sharingModel: 'public_read_write', fields: named({ name: { type: 'text', required: true } }) },
      {
        name: 'pshop_line', label: 'Line', sharingModel: 'controlled_by_parent',
        fields: named({ name: { type: 'text', required: true }, order: { type: 'master_detail', reference: 'pshop_order', required: true } }),
      },
    ],
    data: [
      { object: 'pshop_setting', externalId: 'name', records: settings.map((name) => ({ name })) },
      ...([['en', en], ['zh-CN', zh]] as const).flatMap(([locale, orders]) => [
        set('pshop_order', locale, orders.map((name) => ({ name }))),
        set('pshop_line', locale, orders.map((name) => ({ name: `${name} 1`, order: name }))),
      ]),
    ],
  },
});
/** An app without objects of its own that seeds orders too. */
const more = (version: string, orders: string[]) => ({
  manifest: { id: 'com.example.pmore', name: 'More', version, type: 'app', data: [{ object: 'pshop_order', externalId: 'name', records: orders.map((name) => ({ name })) }] },
});

let stack: VerifyStack;
let storageDir: string;
let token: string;

const ql = () => stack.kernel.getService<IObjectQLEngine>('objectql');
const call = async (method: 'GET' | 'POST', path: string, body?: unknown) => {
  const res = await stack.apiAs(token, method, path, body);
  const answer: any = await res.json().catch(() => null);
  expect(res.status, `${method} ${path}: ${JSON.stringify(answer)}`).toBeLessThan(300);
  return answer.data ?? answer;
};
const install = async (body: unknown) => (await call('POST', BASE, body)).seeded;
const purge = (id = SHOP) => call('POST', `${BASE}/${id}/purge-sample-data`, {});
const loadAgain = (id = SHOP) => call('POST', `${BASE}/${id}/reseed-sample-data`, {});
const names = async (object: string, where: Record<string, unknown> = {}) =>
  ((await ql().find(object, { where, context: SYS })) as Array<{ name: string }>).map(({ name }) => name).sort();
const speak = (locale: string) =>
  stack.kernel.getService<{ set(ns: string, key: string, value: unknown, ctx: object): Promise<unknown> }>('settings').set('localization', 'locale', locale, {});

const boot = async (opts: Parameters<typeof bootShowcase>[0] = {}) => {
  storageDir = mkdtempSync(join(tmpdir(), 'dogfood-purge-holds-'));
  stack = await bootShowcase({ ...opts, extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })] });
  token = await stack.signIn();
};
afterEach(async () => {
  await stack?.stop?.();
  if (storageDir) rmSync(storageDir, { recursive: true, force: true });
});

describe('dogfood: purged sample data stays away after an upgrade', () => {
  beforeEach(() => boot(), 300_000);

  it('the language changed and a higher version installed: nothing loads until somebody loads it again', async () => {
    await speak('en');
    expect(await install(shop('1.0.0', ['Desk', 'Lamp'], ['桌子', '台灯']))).toMatchObject({ inserted: 5, errors: 0 });
    expect(await purge()).toMatchObject({ deleted: 5, errors: 0 });
    await speak('zh-CN');

    // Chinese samples that never landed, one of them new; a renamed English one;
    // the lines under them; and a new settings row.
    const upgrade = shop('2.0.0', ['Desk', 'Floor lamp'], ['桌子', '台灯', '椅子'], ['general', 'tax']);
    expect(await install(upgrade)).toMatchObject({ mode: 'inline', inserted: 0, updated: 0, skipped: 8, errors: 0 });
    for (const object of ['pshop_order', 'pshop_line', 'pshop_setting']) expect(await names(object)).toEqual([]);
    // The same version once more, and in the first language.
    await speak('en');
    expect(await install(upgrade)).toMatchObject({ inserted: 0, errors: 0 });

    await speak('zh-CN');
    expect(await loadAgain()).toMatchObject({ inserted: 8, errors: 0 });
    expect(await names('pshop_order')).toEqual(['台灯', '桌子', '椅子'].sort());
    // The purge has ended: the next version adds its new sample.
    expect(await install(shop('3.0.0', ['Desk'], ['桌子', '台灯', '椅子', '书架']))).toMatchObject({ inserted: 2, errors: 0 });
    expect(await names('pshop_line')).toContain('书架 1');
    // Every one of them is a sample: a purge leaves none.
    expect(await purge()).toMatchObject({ deleted: 9, errors: 0, withSampleData: false });
  }, LIMIT_MS);

  it('a purge that finds no row is one, too', async () => {
    await install(shop('1.0.0', ['Desk'], []));
    await purge();
    for (const { id } of await ql().find('sys_seed_landed_key', { where: { object_name: 'sys_seed_landed_key' }, context: SYS })) {
      await ql().delete('sys_seed_landed_key', { where: { id }, context: SYS });
    }
    expect(await purge()).toMatchObject({ deleted: 0 });
    expect(await install(shop('1.1.0', ['Desk', 'Lamp'], []))).toMatchObject({ inserted: 0 });
  }, LIMIT_MS);
});

describe('dogfood: a purge holds for one organization and one app', () => {
  const [A, B] = ['org_holds_a', 'org_holds_b'];
  const as = (organizationId: string) => call('POST', '/auth/organization/set-active', { organizationId });

  beforeEach(async () => {
    await boot({ multiTenant: 'posture-only' });
    const [admin] = await ql().find('sys_user', { where: { email: 'admin@objectos.ai' }, context: SYS });
    for (const org of [A, B]) {
      await ql().insert('sys_organization', { id: org, name: org, slug: org }, { context: SYS });
      await ql().insert('sys_member', { id: `mem_${org}`, organization_id: org, user_id: admin.id, role: 'owner' }, { context: SYS });
    }
    token = await stack.signIn();
  }, 300_000);

  it('A purged, B did not, and another app seeds the same object', async () => {
    await as(A);
    await install(shop('1.0.0', ['Desk'], []));
    await install(more('1.0.0', ['Shelf']));
    await as(B);
    await loadAgain();
    await as(A);
    await purge();

    const upgrade = shop('2.0.0', ['Desk', 'Lamp'], []);
    expect(await install(upgrade)).toMatchObject({ inserted: 0, errors: 0 });
    expect(await install(more('2.0.0', ['Shelf', 'Chair']))).toMatchObject({ inserted: 1, errors: 0 });
    expect(await names('pshop_order', { organization_id: A })).toEqual(['Chair', 'Shelf']);

    await as(B);
    expect(await install(upgrade)).toMatchObject({ inserted: 2, errors: 0 });
    expect(await names('pshop_order', { organization_id: B })).toEqual(['Desk', 'Lamp']);
  }, LIMIT_MS);
});
