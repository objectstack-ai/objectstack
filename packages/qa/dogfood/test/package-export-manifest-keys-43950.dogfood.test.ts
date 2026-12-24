// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION — a package moved to another server with
// `GET /packages/:id/export` and `POST /marketplace/install-local` keeps the
// menu entries it adds to another app, and every other manifest key an install
// reads (#43950).
//
// ## What was measured before the fix, over two boots
//
// The export of the package below answered its objects, its starting data and
// its id, name, version and namespace, and nothing else. On the target the
// menu entry was missing; the starting data of BOTH languages was loaded, not
// the app's own; the install said it could not check the platform version; an
// unmanaged install of the unchanged file was refused, because the file did
// not say that the package permits one. Every answer but the last was 200, and
// none named what was missing.
//
// ## What this file pins
//
//   1. the entry is in the other app on the target, under its group, and the
//      app reads as on the source: its language's records, its kind, its type;
//   2. the file holds each of those keys as declared, names the package's
//      functions and server settings, and holds no value of them;
//   3. an entry for an app the target does not have: the install answers 200
//      and says nothing about it, and the package keeps the entry;
//   4. the unchanged file installs unmanaged when the package permits it, and
//      a package with menu entries is refused there with that reason.
//
// Boots fixture stacks of its own (the install-local plugin mounted), so it
// stays out of `SHARED_SHOWCASE`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { PROTOCOL_VERSION } from '@objectstack/spec/kernel';
import { bootShowcase } from './showcase-boot.js';

const MENUS = 'com.dogfood.menus';
const STARTER = 'com.dogfood.starter';
const INSTALL = '/marketplace/install-local';
const MINUTES_10 = 600_000;

type Answer = { status: number; body: any };

const object = (name: string) => ({
  name, label: 'Item', sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, code: { type: 'text', label: 'Code' } },
});
const seed = (name: string, locale: string, code: string) => ({ object: name, externalId: 'code', locale: [locale], records: [{ code, name: code }] });
const entry = (app: string, id: string) => ({ id, type: 'object', objectName: 'menus_item', label: `Items in ${app}` });

/** Every key an install reads, each legal and each different from what an absent key means. */
const declared = (name: string) => ({
  type: 'app',
  scope: 'project',
  description: 'Adds a menu entry to another app',
  defaultDatasource: 'default',
  engines: { protocol: `^${PROTOCOL_VERSION.split('.')[0]}` },
  installModes: ['managed', 'unmanaged'],
  i18n: { defaultLocale: 'zh-CN', supportedLocales: ['en', 'zh-CN'], sourceLocale: 'en' },
  objects: [object(name)],
  data: [seed(name, 'zh-CN', 'zh'), seed(name, 'en', 'en')],
});

const MENUS_MANIFEST = {
  id: MENUS, namespace: 'menus', name: 'Menus', version: '1.2.0',
  ...declared('menus_item'),
  contributes: { kinds: [{ id: 'menus.kind', description: 'A kind of this package' }] },
  navigationContributions: [
    { app: 'showcase_app', group: 'grp_workspace', priority: 210, items: [entry('showcase_app', 'nav_menus_item')] },
    { app: 'not_installed_app', priority: 200, items: [entry('not_installed_app', 'nav_menus_far')] },
  ],
  functions: { sync_menu: 'sync_menu_ref' },
  requires: ['ai'],
  devLogins: [{ email: 'dev@menus.example', password: 'menus-dev-password', label: 'Dev' }],
};
const STARTER_MANIFEST = { id: STARTER, namespace: 'starter', name: 'Starter', version: '1.0.0', ...declared('starter_item') };

const storage: string[] = [];
function boot(): Promise<VerifyStack> {
  const storageDir = mkdtempSync(join(tmpdir(), 'dogfood-export-keys-'));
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

/** What a person meets: the other app's workspace menu, the records, the registered kind, the package's type. */
async function holds(stack: VerifyStack, token: string) {
  const app = await ok(stack, token, 'GET', '/meta/app/showcase_app');
  const group = (app.item ?? app).navigation.find((item: any) => item.id === 'grp_workspace');
  const rows = await ok(stack, token, 'GET', '/data/menus_item');
  // Refused as an unknown type while no package has registered a kind.
  const kinds = await call(stack, token, 'GET', '/meta/kind');
  const listed = await ok(stack, token, 'GET', '/packages');
  const row = (listed.packages ?? listed).find((p: any) => p.manifest?.id === MENUS);
  return {
    entries: (group?.children ?? []).filter((item: any) => item.objectName === 'menus_item').map((item: any) => `${item.id} ${item.label}`),
    codes: rows.records.map((r: any) => r.code).sort(),
    kinds: (kinds.body?.data?.items ?? kinds.body?.items ?? []).map((k: any) => k.id).filter((id: string) => id === 'menus.kind'),
    type: row.manifest.type,
    description: row.manifest.description,
  };
}

describe('dogfood: an exported package keeps its menu entries in other apps and what an install reads (#43950)', () => {
  const source: Record<string, any> = {};
  const target: Record<string, any> = {};

  beforeAll(async () => {
    const stack = await boot();
    try {
      const token = await stack.signIn();
      await ok(stack, token, 'POST', INSTALL, { manifest: MENUS_MANIFEST });
      await ok(stack, token, 'POST', INSTALL, { manifest: STARTER_MANIFEST });
      source.holds = await holds(stack, token);
      source.menus = await ok(stack, token, 'GET', `/packages/${MENUS}/export`);
      source.starter = await ok(stack, token, 'GET', `/packages/${STARTER}/export`);
    } finally {
      await stack.stop();
    }
  }, MINUTES_10);

  beforeAll(async () => {
    const stack = await boot();
    try {
      const token = await stack.signIn();
      target.install = await ok(stack, token, 'POST', INSTALL, { manifest: source.menus });
      target.holds = await holds(stack, token);
      target.reexport = await ok(stack, token, 'GET', `/packages/${MENUS}/export`);
      target.unmanaged = await call(stack, token, 'POST', INSTALL, { manifest: source.starter, installMode: 'unmanaged' });
      target.refused = await call(stack, token, 'POST', INSTALL, { manifest: source.menus, installMode: 'unmanaged' });
    } finally {
      await stack.stop();
    }
  }, MINUTES_10);

  afterAll(() => {
    for (const dir of storage) rmSync(dir, { recursive: true, force: true });
  });

  it('CONTROL: on the source the entry is in the other app, and only the records of the app\'s language are loaded', () => {
    expect(source.holds).toEqual({
      entries: ['nav_menus_item Items in showcase_app'], codes: ['zh'], kinds: ['menus.kind'],
      type: 'app', description: MENUS_MANIFEST.description,
    });
  });

  it('the target reads as the source: the entry in the other app, the records of one language, the kind, the type', () => {
    expect(target.holds).toEqual(source.holds);
    expect(target.install.seeded).toMatchObject({ inserted: 1 });
    expect(target.install, 'the version was checked').not.toHaveProperty('protocolCheckSkipped');
  });

  it('the file holds each key as declared, and names the functions and the settings without a value of them', () => {
    const { functions: _f, requires: _r, devLogins: _d, objects: _o, ...carried } = MENUS_MANIFEST;
    expect(source.menus).toMatchObject(carried);
    expect(source.menus.leftOut).toEqual([
      { type: 'functions', count: 1, names: ['sync_menu'], reason: 'code' },
      { type: 'requires', count: 1, names: ['ai'], reason: 'deployment_settings' },
      { type: 'devLogins', count: 1, reason: 'deployment_settings' },
    ]);
    expect(JSON.stringify(source.menus)).not.toMatch(/sync_menu_ref|menus-dev-password|dev@menus/);
  });

  it('an entry for an app the target does not have: the install says nothing, and the package keeps it', () => {
    expect(JSON.stringify(target.install)).not.toContain('not_installed_app');
    expect(target.reexport.navigationContributions).toEqual(MENUS_MANIFEST.navigationContributions);
  });

  it('the unchanged file installs unmanaged when the package permits it, and one with menu entries is refused with that reason', () => {
    expect(target.unmanaged.status, JSON.stringify(target.unmanaged.body)).toBe(200);
    expect(target.unmanaged.body.data.installMode).toBe('unmanaged');
    expect(target.refused.status).toBe(422);
    expect(target.refused.body.error.code).toBe('UNMANAGED_INSTALL_UNCOPYABLE');
    expect(target.refused.body.error.details.findings.map((f: any) => f.key)).toEqual(['contributes', 'navigationContributions']);
  });
});
