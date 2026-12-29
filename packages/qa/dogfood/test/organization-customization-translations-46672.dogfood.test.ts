// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46672, ADR-0146 D3] An administrator renames a field of Users in their own
// language. The name is a `translation` item of the organization customization
// package, so readers of that language see it and everyone else keeps the name
// they had. The item is undone, exported and installed with the package.
//
// The package takes such an item for `sys_user` and `sys_organization` only:
// a body that names anything else is refused at every door that takes one, and
// a file that carries one installs nothing.
//
// Two items may name one key for one locale. They merge in the order of their
// names, and two of the same name in the order of their package ids; the last
// one is served.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';

const ORG = 'com.objectstack.organization-customization';
/** Sorts before the organization package, so that package's item of the same name is served. */
const OTHER = 'com.example.other-words';
const INSTALL = '/marketplace/install-local';
const RENAME = 'sys_user_fields_zh_cn';
const ORGANIZATION = 'sys_organization_fields_zh_cn';

const app = (id: string, namespace: string) => defineStack({
  manifest: { id, namespace, version: '0.0.1', type: 'app', name: 'Translated words' },
  objects: [{
    name: `${namespace}_note`, label: 'Note', sharingModel: 'public_read_write', fields: { title: { type: 'text', label: 'Title' } },
  }],
} as never);

type Answer = { status: number; body: any };

async function call(stack: VerifyStack, token: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const res = await stack.apiAs(token, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
}
const told = ({ body }: Answer) => ({
  code: body?.error?.code ?? body?.code,
  message: String(body?.error?.message ?? body?.error ?? body?.message),
});
const words = (name: string, objects: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ name, locale: 'zh-CN', objects, ...over });
const userName = (label: string) => words(RENAME, { sys_user: { fields: { name: { label } } } });

const save = (stack: VerifyStack, token: string, body: { name: string }, packageId = ORG, mode = '') =>
  call(stack, token, 'PUT', `/meta/translation/${body.name}?package=${encodeURIComponent(packageId)}${mode}`, body);
const remove = (stack: VerifyStack, token: string, name: string, packageId = ORG) =>
  call(stack, token, 'DELETE', `/meta/translation/${name}?package=${encodeURIComponent(packageId)}`);

/** An object as the item read serves it to a reader of `locale`. */
async function served(stack: VerifyStack, token: string, object: string, locale: string): Promise<any> {
  const res = await stack.api(`/meta/object/${object}`, { headers: { authorization: `Bearer ${token}`, 'accept-language': locale } });
  const body: any = await res.json();
  return body?.data?.item ?? body?.item ?? body?.data ?? body;
}
const nameOfUser = async (stack: VerifyStack, token: string, locale: string): Promise<string> =>
  (await served(stack, token, 'sys_user', locale)).fields.name.label;

describe('dogfood: Users and Organizations renamed in one language', () => {
  let source: VerifyStack;
  let target: VerifyStack;
  let storageDir: string;
  let admin: string;
  let targetAdmin: string;
  let shipped: { en: string; zh: string };

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-org-translations-'));
    source = await bootStack(app('com.example.translated', 'p46672') as never);
    admin = await source.signIn();
    target = await bootStack(app('com.example.translated-target', 'q46672') as never, {
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    targetAdmin = await target.signIn();
    for (const [door, body] of [
      ['/packages/ensure-organization-customization', {}],
      ['/packages', { manifest: { id: OTHER, name: 'Other words', version: '0.1.0', type: 'module', scope: 'project', namespace: 'other_words' } }],
    ] as const) {
      const made = await call(source, admin, 'POST', door, body);
      expect(made.status, JSON.stringify(made.body)).toBe(201);
    }
    shipped = { en: await nameOfUser(source, admin, 'en'), zh: await nameOfUser(source, admin, 'zh-CN') };
  }, 600_000);

  afterAll(async () => {
    await source?.stop();
    await target?.stop();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('CONTROL: the platform ships the name in both languages', () => {
    expect(shipped).toEqual({ en: 'Name', zh: '名称' });
  });

  it('a published name is served to readers of its language, and to nobody else', async () => {
    const draft = await save(source, admin, userName('姓名'), ORG, '&mode=draft');
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    expect(await nameOfUser(source, admin, 'zh-CN')).toBe(shipped.zh);
    const published = await call(source, admin, 'POST', `/meta/translation/${RENAME}/publish?package=${encodeURIComponent(ORG)}`, {});
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect(await nameOfUser(source, admin, 'zh-CN')).toBe('姓名');
    expect(await nameOfUser(source, admin, 'en')).toBe(shipped.en);
  });

  it('the object itself and a field of Organizations are renamed the same way', async () => {
    const before = await served(source, admin, 'sys_organization', 'en');
    const saved = await save(source, admin, words(ORGANIZATION, {
      sys_organization: { label: '公司', fields: { name: { label: '公司名称' } } },
    }));
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const zh = await served(source, admin, 'sys_organization', 'zh-CN');
    expect([zh.label, zh.fields.name.label]).toEqual(['公司', '公司名称']);
    const en = await served(source, admin, 'sys_organization', 'en');
    expect([en.label, en.fields.name.label]).toEqual([before.label, before.fields.name.label]);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['an object of the app', words('org_probe_zh_cn', { sys_user: {}, p46672_note: { label: '便笺' } }), 'objects.p46672_note'],
    ['another object of the platform', words('org_probe_zh_cn', { sys_team: { label: '小组' } }), 'objects.sys_team'],
    ['a group that is no object', words('org_probe_zh_cn', {}, { messages: { hello: '你好' } }), 'messages'],
  ])('refused, live and as a draft: a translation of %s', async (_what, body, key) => {
    for (const mode of ['', '&mode=draft']) {
      const refused = await save(source, admin, body as { name: string }, ORG, mode);
      expect(refused.status, JSON.stringify(refused.body)).toBe(422);
      expect(told(refused).code).toBe('WRITABLE_PACKAGE_REQUIRED');
      expect(told(refused).message).toContain(key);
    }
    expect((await call(source, admin, 'GET', `/meta/translation/org_probe_zh_cn?package=${encodeURIComponent(ORG)}`)).status).toBe(404);
  });

  it('CONTROL: another writable package takes the translation this one refuses', async () => {
    const saved = await save(source, admin, words('org_probe_zh_cn', { p46672_note: { label: '便笺' } }), OTHER);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const moved = await call(source, admin, 'POST', `/packages/${ORG}/move-in`, { items: [{ type: 'translation', name: 'org_probe_zh_cn' }] });
    expect(moved.status, JSON.stringify(moved.body)).toBeGreaterThanOrEqual(400);
    expect((await remove(source, admin, 'org_probe_zh_cn', OTHER)).status).toBe(200);
  });

  it('an earlier name is restored by a commit revert and by an item rollback', async () => {
    const publishName = async (label: string) => {
      expect((await save(source, admin, userName(label), ORG, '&mode=draft')).status).toBe(200);
      const published = await call(source, admin, 'POST', `/packages/${ORG}/publish-drafts`, {});
      expect(published.status, JSON.stringify(published.body)).toBe(200);
      expect(await nameOfUser(source, admin, 'zh-CN')).toBe(label);
      return published.body?.data?.commitId as string;
    };
    await publishName('第二');
    const commitId = await publishName('第三');
    const reverted = await call(source, admin, 'POST', `/packages/${ORG}/commits/${commitId}/revert`, {});
    expect(reverted.body?.data, JSON.stringify(reverted.body)).toMatchObject({ success: true, revertedCount: 1, failedCount: 0 });
    expect(await nameOfUser(source, admin, 'zh-CN')).toBe('第二');

    const history = await call(source, admin, 'GET', `/meta/translation/${RENAME}/history`);
    const versions = (history.body?.data?.events ?? history.body?.events ?? history.body?.data ?? []).map((row: any) => row.version);
    const rolledBack = await call(source, admin, 'POST', `/meta/translation/${RENAME}/rollback`, { toVersion: Math.min(...versions) });
    expect(rolledBack.status, JSON.stringify(rolledBack.body)).toBe(200);
    expect(await nameOfUser(source, admin, 'zh-CN')).toBe('姓名');
  });

  it('one key in two packages: the later item name is served, then the later package id', async () => {
    expect((await save(source, admin, { ...userName('同名'), name: RENAME }, OTHER)).status).toBe(200);
    expect(await nameOfUser(source, admin, 'zh-CN')).toBe('姓名');
    expect((await remove(source, admin, RENAME, OTHER)).status).toBe(200);

    expect((await save(source, admin, { ...userName('后名'), name: 'zh_cn' }, OTHER)).status).toBe(200);
    expect(await nameOfUser(source, admin, 'zh-CN')).toBe('后名');
    expect((await remove(source, admin, 'zh_cn', OTHER)).status).toBe(200);
    expect(await nameOfUser(source, admin, 'zh-CN')).toBe('姓名');
  });

  it('the export carries the names into another environment, over the ones it holds', async () => {
    const exported = await call(source, admin, 'GET', `/packages/${ORG}/export`);
    expect(exported.status, JSON.stringify(exported.body)).toBe(200);
    const manifest = exported.body.data;

    // A file that names another object installs nothing.
    const stray = structuredClone(manifest);
    stray.translations[0]['zh-CN'].objects.q46672_note = { label: '便笺' };
    const refused = await call(target, targetAdmin, 'POST', INSTALL, { manifest: stray });
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('objects.q46672_note');
    // Nor does one that declares an override, which only a pair may.
    const declaring = structuredClone(manifest);
    declaring.translations[0]['zh-CN'].overrides = { package: 'com.example.translated-target' };
    const undeclared = await call(target, targetAdmin, 'POST', INSTALL, { manifest: declaring });
    expect(undeclared.status, JSON.stringify(undeclared.body)).toBe(422);
    expect(JSON.stringify(undeclared.body)).toContain('overrides');
    expect(await nameOfUser(target, targetAdmin, 'zh-CN')).toBe(shipped.zh);

    const ensured = await call(target, targetAdmin, 'POST', '/packages/ensure-organization-customization', {});
    expect([200, 201]).toContain(ensured.status);
    // A name the file words another way, and one it does not carry.
    const local = words(RENAME, { sys_user: { fields: { name: { label: '本地' }, email: { label: '邮件' } } } });
    expect((await save(target, targetAdmin, local)).status).toBe(200);
    expect(await nameOfUser(target, targetAdmin, 'zh-CN')).toBe('本地');

    const installed = await call(target, targetAdmin, 'POST', INSTALL, { manifest });
    expect(installed.status, JSON.stringify(installed.body)).toBe(200);
    expect(await nameOfUser(target, targetAdmin, 'zh-CN')).toBe('姓名');
    expect(installed.body.data.replacedTexts).toEqual([{
      type: 'translation', name: RENAME, locale: 'zh-CN', removed: [{ key: 'sys_user.fields.email.label', held: '邮件' }],
    }]);
    // The same file again takes nothing away.
    const again = await call(target, targetAdmin, 'POST', INSTALL, { manifest });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body.data).not.toHaveProperty('replacedTexts');
    expect(await nameOfUser(target, targetAdmin, 'en')).toBe(shipped.en);
    expect((await served(target, targetAdmin, 'sys_organization', 'zh-CN')).label).toBe('公司');

    // Without the item, the shipped name is served again.
    expect((await remove(target, targetAdmin, RENAME)).status).toBe(200);
    expect(await nameOfUser(target, targetAdmin, 'zh-CN')).toBe(shipped.zh);
  });
});
