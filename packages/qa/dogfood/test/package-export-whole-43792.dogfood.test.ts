// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION — an app moved to another environment with
// `GET /packages/:id/export` and `POST /marketplace/install-local` arrives
// with its starting data, its translations and its email texts, and what the
// export does not carry is named in its answer (#43792).
//
// ## What was measured before the fix, over two boots
//
// The export of an app holding three seeded records, a Chinese label and one
// email template in two languages answered its objects and nothing else. The
// target server held no record, no translated label and no template, the
// install answered 200, and neither answer named what was missing. The same
// held for an app installed through its manifest, whose datasource was
// dropped without a word too, and for a customization package.
//
// ## What this file pins
//
//   1. an app built in Studio (`com.dogfood.whole`): on the target, each
//      seeded record once, the label, both languages of the template; a second
//      install of the same export adds no record;
//   2. an app installed through its manifest (`com.dogfood.shipped`): both
//      seed sets of its ONE object, the label, both languages of the template,
//      the base's own text in the language its pair overrides; its datasource
//      is named in `leftOut` and no setting of it is in the answer;
//   3. its `.custom` pair: the templates and the translation travel (#43949:
//      the target serves the pair's text), the install says its seed was not
//      loaded;
//   4. an unmanaged install accepts the export as it came, and the copy's own
//      export carries each seed set and translation once;
//   5. (#46409) an export by an account that may not read every item whole
//      names the items it holds in part, and a target refuses the action
//      that arrives without its code.
//
// Boots fixture stacks of its own (the install-local plugin mounted), so it
// stays out of `SHARED_SHOWCASE`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { bootShowcase } from './showcase-boot.js';
import { declaredOverride, ensurePair, inPair, pairOf } from './customization-pair.js';

const BUILT = 'com.dogfood.whole';
const SHIPPED = 'com.dogfood.shipped';
const PARTIAL = 'com.dogfood.partial';
const INSTALL = '/marketplace/install-local';
const MINUTES_10 = 600_000;

type Answer = { status: number; body: any };

const object = (name: string) => ({
  name, label: 'Item', sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, code: { type: 'text', label: 'Code' } },
});
const template = (name: string, locale: string, subject: string) => ({ name, label: 'Welcome', locale, subject, bodyHtml: '<p>hi</p>' });
const seed = (name: string, codes: string[]) => ({ object: name, externalId: 'code', records: codes.map((code) => ({ code, name: code.toUpperCase() })) });

const SHIPPED_MANIFEST = {
  id: SHIPPED, namespace: 'shipped', name: 'Shipped', version: '1.0.0', type: 'app',
  objects: [object('shipped_item')],
  data: [seed('shipped_item', ['a']), seed('shipped_item', ['b'])],
  translations: [{ 'zh-CN': { objects: { shipped_item: { label: '物品' } } } }],
  emailTemplates: [template('shipped.welcome', 'en-US', 'Welcome'), template('shipped.welcome', 'zh-CN', '欢迎')],
  datasources: [{
    name: 'shipped_ext', label: 'Ext', driver: 'postgres', schemaMode: 'external',
    config: { host: 'db.internal.example', database: 'warehouse_x', username: 'app_login' },
  }],
};

/** What a reader without `manage_metadata` is served without its text: an action's code, a skill's instructions. */
const PARTIAL_MANIFEST = {
  id: PARTIAL, namespace: 'partial', name: 'Partial', version: '1.0.0', type: 'app',
  objects: [object('partial_item')],
  actions: [{ name: 'partial_ping', label: 'Ping', type: 'script', body: { language: 'js', source: 'return { pong: 1 };', capabilities: [] } }],
  skills: [{ name: 'partial_help', label: 'Help', description: 'Helps', instructions: 'PROMPT' }],
};
const READER = 'export-reader@example.com';
const SYSTEM = { isSystem: true } as const;

const storage: string[] = [];
function boot(): Promise<VerifyStack> {
  const storageDir = mkdtempSync(join(tmpdir(), 'dogfood-export-whole-'));
  storage.push(storageDir);
  return bootShowcase({ extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })] });
}

async function call(stack: VerifyStack, token: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const res = await stack.apiAs(token, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function ok(stack: VerifyStack, token: string, method: string, path: string, body?: unknown): Promise<any> {
  const answer = await call(stack, token, method, path, body);
  expect([200, 201], `${method} ${path}: ${JSON.stringify(answer.body)}`).toContain(answer.status);
  return answer.body?.data ?? answer.body;
}

/** What a person of the environment meets: the app's records, its Chinese label and its email texts. */
async function holds(stack: VerifyStack, token: string, objectName: string, templateName: string) {
  const rows = await ok(stack, token, 'GET', `/data/${objectName}`);
  const texts = await ok(stack, token, 'GET', '/i18n/translations/zh-CN');
  const templates = await ok(stack, token, 'GET', '/meta/email_template');
  return {
    codes: rows.records.map((r: any) => r.code).sort(),
    label: texts.translations?.objects?.[objectName]?.label,
    subjects: templates.items.filter((t: any) => t.name === templateName).map((t: any) => `${t.locale} ${t.subject}`).sort(),
  };
}

describe('dogfood: an exported app arrives whole on another server, or the export names what it leaves out (#43792)', () => {
  const source: Record<string, any> = {};
  const target: Record<string, any> = {};
  const copy: Record<string, any> = {};

  beforeAll(async () => {
    const stack = await boot();
    try {
      const token = await stack.signIn();
      await ok(stack, token, 'POST', '/packages', { manifest: { id: BUILT, name: 'Whole', version: '0.1.0', type: 'app', namespace: 'whole' } });
      const draft = (type: string, name: string, body: unknown) =>
        ok(stack, token, 'PUT', `/meta/${type}/${name}?mode=draft&package=${BUILT}`, body);
      await draft('object', 'whole_item', object('whole_item'));
      await draft('seed', 'whole_item_seed', seed('whole_item', ['a', 'b']));
      await draft('seed', 'whole_item_more', seed('whole_item', ['c']));
      await draft('translation', 'whole_zh_cn', { name: 'whole_zh_cn', label: 'Chinese', locale: 'zh-CN', objects: { whole_item: { label: '物件' } } });
      await draft('email_template', 'whole.welcome', template('whole.welcome', 'en-US', 'Welcome'));
      await draft('email_template', 'whole.welcome', template('whole.welcome', 'zh-CN', '欢迎'));
      await ok(stack, token, 'POST', `/packages/${BUILT}/publish-drafts`, {});
      source.built = await holds(stack, token, 'whole_item', 'whole.welcome');

      await ok(stack, token, 'POST', INSTALL, { manifest: SHIPPED_MANIFEST });
      source.shipped = await holds(stack, token, 'shipped_item', 'shipped.welcome');
      await ensurePair(stack, token, SHIPPED);
      const inShippedPair = (type: string, name: string, body: unknown) =>
        ok(stack, token, 'PUT', inPair(`/meta/${type}/${name}`, SHIPPED), body);
      await inShippedPair('translation', 'shipped_custom_zh', { name: 'shipped_custom_zh', locale: 'zh-CN', objects: { shipped_item: { label: '改' } } });
      await inShippedPair('seed', 'shipped_item_more', seed('shipped_item', ['p']));
      await inShippedPair('email_template', 'shipped_custom.note', template('shipped_custom.note', 'en-US', 'Note'));
      await inShippedPair('email_template', 'shipped_custom.note', template('shipped_custom.note', 'zh-CN', '通知'));
      await inShippedPair('email_template', 'shipped.welcome', declaredOverride(template('shipped.welcome', 'zh-CN', '你好'), SHIPPED, '1.0.0'));

      source.exportBuilt = await ok(stack, token, 'GET', `/packages/${BUILT}/export`);
      source.exportShipped = await ok(stack, token, 'GET', `/packages/${SHIPPED}/export`);
      source.exportPair = await ok(stack, token, 'GET', `/packages/${pairOf(SHIPPED)}/export`);
      source.bundle = await ok(stack, token, 'GET', '/packages/export');

      await ok(stack, token, 'POST', INSTALL, { manifest: PARTIAL_MANIFEST });
      await ok(stack, token, 'PUT', `/meta/permission/whole_setup_reader?package=${BUILT}`, {
        name: 'whole_setup_reader', label: 'Setup reader', objects: {}, systemPermissions: ['setup.access'],
      });
      const reader = await stack.signUp(READER);
      const ql = await stack.kernel.getServiceAsync<any>('objectql');
      const user = await ql.findOne('sys_user', { where: { email: READER }, context: SYSTEM });
      await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: 'whole_setup_reader' }, { context: SYSTEM });
      source.exportPartial = await ok(stack, reader, 'GET', `/packages/${PARTIAL}/export`);
      source.exportPartialWhole = await ok(stack, token, 'GET', `/packages/${PARTIAL}/export`);
    } finally {
      await stack.stop();
    }
  }, MINUTES_10);

  beforeAll(async () => {
    const stack = await boot();
    try {
      const token = await stack.signIn();
      target.installBuilt = await ok(stack, token, 'POST', INSTALL, { manifest: source.exportBuilt });
      target.built = await holds(stack, token, 'whole_item', 'whole.welcome');
      target.installPartial = await call(stack, token, 'POST', INSTALL, { manifest: source.exportPartial });
      await ok(stack, token, 'POST', INSTALL, { manifest: source.exportBuilt });
      target.builtAgain = await holds(stack, token, 'whole_item', 'whole.welcome');
      target.installShipped = await ok(stack, token, 'POST', INSTALL, { manifest: source.exportShipped });
      target.shipped = await holds(stack, token, 'shipped_item', 'shipped.welcome');
      target.reexport = await ok(stack, token, 'GET', `/packages/${SHIPPED}/export`);
      target.installPair = await ok(stack, token, 'POST', INSTALL, { manifest: source.exportPair });
      target.pair = await holds(stack, token, 'shipped_item', 'shipped_custom.note');
      // [#43949] The served texts are re-read after a translation is written,
      // without the write waiting for it: asked again until the text is there.
      for (let tries = 0; target.pair.label !== '改' && tries < 40; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        target.pair = await holds(stack, token, 'shipped_item', 'shipped_custom.note');
      }
    } finally {
      await stack.stop();
    }
  }, MINUTES_10);

  beforeAll(async () => {
    const stack = await boot();
    try {
      const token = await stack.signIn();
      copy.install = await ok(stack, token, 'POST', INSTALL, {
        manifest: { ...source.exportShipped, type: 'app', installModes: ['managed', 'unmanaged'] },
        installMode: 'unmanaged',
        seedSampleData: true,
      });
      copy.shipped = await holds(stack, token, 'shipped_item', 'shipped.welcome');
      copy.export = await ok(stack, token, 'GET', `/packages/${SHIPPED}-copy/export`);
    } finally {
      await stack.stop();
    }
  }, MINUTES_10);

  afterAll(() => {
    for (const dir of storage) rmSync(dir, { recursive: true, force: true });
  });

  it('CONTROL: the source holds the records, the label and both languages of the template of each app', () => {
    expect(source.built).toEqual({ codes: ['a', 'b', 'c'], label: '物件', subjects: ['en-US Welcome', 'zh-CN 欢迎'] });
    expect(source.shipped).toEqual({ codes: ['a', 'b'], label: '物品', subjects: ['en-US Welcome', 'zh-CN 欢迎'] });
  });

  it('an app built in Studio arrives with each record once, its label and both languages, and a second install adds none', () => {
    expect(source.exportBuilt).not.toHaveProperty('leftOut');
    expect(target.built).toEqual(source.built);
    expect(target.builtAgain).toEqual(source.built);
    expect(target.installBuilt.translationsLoaded).toBeGreaterThan(0);
    expect(target.installBuilt.seeded).toMatchObject({ inserted: 3 });
  });

  it('an app installed through its manifest arrives with both seed sets of its object, its label and its own two texts', () => {
    expect(source.exportShipped.data).toEqual(SHIPPED_MANIFEST.data);
    expect(source.exportShipped.translations).toEqual(SHIPPED_MANIFEST.translations);
    expect(target.shipped).toEqual(source.shipped);
    // Exported again from the target, it carries the same content once.
    expect(target.reexport.data).toEqual(source.exportShipped.data);
    expect(target.reexport.translations).toEqual(source.exportShipped.translations);
  });

  it('names the datasource it leaves out, and carries no setting of it and no key of the store', () => {
    expect(source.exportShipped.leftOut).toEqual([{ type: 'datasource', count: 1, names: ['shipped_ext'], reason: 'connection_details' }]);
    expect(JSON.stringify(source.bundle)).not.toMatch(/db\.internal|warehouse_x|app_login/);
    // Seeds, translations and templates are exactly what their author wrote:
    // no provenance key, no organization, no record id of this environment.
    // (An object's served schema lists its system fields, so it is not read here.)
    for (const { data, translations, emailTemplates } of source.bundle.packages) {
      expect(JSON.stringify({ data, translations, emailTemplates })).not.toMatch(/"(?:_\w+|id|organization_id|tenant_id|created_by|owner)"/);
    }
  });

  it('its customization package carries its texts and its translation, and its install says the seed was not loaded', () => {
    expect(source.exportPair.translations).toEqual([{ 'zh-CN': { objects: { shipped_item: { label: '改' } } } }]);
    expect(source.exportPair).not.toHaveProperty('leftOut');
    expect(target.pair.label).toBe('改');
    expect(source.exportPair.data).toEqual([seed('shipped_item', ['p'])]);
    expect(target.installPair.seeded, JSON.stringify(target.installPair)).toMatchObject({ mode: 'skipped' });
    expect(target.pair.subjects).toEqual(['en-US Note', 'zh-CN 通知']);
    expect(target.pair.codes).toEqual(['a', 'b']);
  });

  it('the bundle read answers the same entries', () => {
    const byId = new Map(source.bundle.packages.map((p: any) => [p.id, p]));
    expect(byId.get(BUILT)).toEqual(source.exportBuilt);
    expect(byId.get(SHIPPED)).toEqual(source.exportShipped);
    expect(byId.get(pairOf(SHIPPED))).toEqual(source.exportPair);
  });

  it('an unmanaged install accepts the export with its `leftOut`, and the copy exports each seed set and translation once', () => {
    expect(copy.install.installMode).toBe('unmanaged');
    expect(copy.shipped).toEqual(source.shipped);
    const byRecord = (sets: any[]) => sets.map((set) => JSON.stringify([set.object, set.records])).sort();
    expect(byRecord(copy.export.data)).toEqual(byRecord(source.exportShipped.data));
    expect(copy.export.translations).toEqual(source.exportShipped.translations);
    expect(copy.export).not.toHaveProperty('leftOut');
  });

  it('[#46409] an export by an account that may not read every item whole names the items it holds in part', () => {
    expect(source.exportPartial.leftOut).toEqual(expect.arrayContaining([
      { type: 'action', count: 1, names: ['partial_ping'], reason: 'served_in_part' },
      { type: 'skill', count: 1, names: ['partial_help'], reason: 'served_in_part' },
    ]));
    expect(source.exportPartial.leftOut).toHaveLength(2);
    expect(JSON.stringify(source.exportPartial)).not.toMatch(/PROMPT|pong/);
    expect(source.exportPartialWhole).not.toHaveProperty('leftOut');
    expect(source.exportPartialWhole.actions[0].body.source).toBe('return { pong: 1 };');
    // Installed as it is, the action that arrives without its code is refused by name.
    expect(target.installPartial.status).toBe(422);
    expect(target.installPartial.body.error.message).toContain('partial_ping');
  });
});
