// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#43792] A package made on one server keeps its translations, its seed data
// and its email templates when it is moved to another: what
// `GET /packages/:id/export` answers, installed through
// `POST /api/v1/marketplace/install-local`, is there and is used.
//
// ## What was measured before the fix
//
// The export of the package below carried its object and nothing else, and
// said nothing about the rest. The second server answered 200 with
// `translationsLoaded: 0` and `seeded: { mode: 'skipped', reason:
// 'no-datasets' }`: English labels, no rows, no template.
//
// ## What this file pins, on real servers
//
//   1. source: the package holds an object, a translation, a two-row seed, one
//      email template in two languages and a datasource, all published; its
//      export carries the first four and names the datasource, with no
//      connection detail;
//   2. target: a second server installs the file as it came. The translated
//      labels are served, the seed's two rows are there, each language of the
//      template is sent, and the package's own export answers the same content;
//   3. after a restart, and after a second install of the same file, all of it
//      still holds and there are still two rows;
//   4. a customization package's translation travels the same way, and its
//      seed, which that install does not load, is named in the export;
//   5. the same file installs as an unmanaged copy, both languages included.
//
// Boots fixture stacks of its own, so it stays out of `SHARED_SHOWCASE`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { EmailServicePlugin } from '@objectstack/plugin-email';
import { bootShowcase } from './showcase-boot.js';
import { ensurePair, pairOf } from './customization-pair.js';

const PKG = 'com.dogfood.carry';
const SHOWCASE = 'com.example.showcase';
const PAIR = pairOf(SHOWCASE);
const INSTALL = '/marketplace/install-local';
const SYS = { isSystem: true, positions: [], permissions: [] };
const BOOT_MS = 300_000;
const CASE_MS = 120_000;

type Answer = { status: number; body: any };

async function call(stack: VerifyStack, token: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const res = await stack.apiAs(token, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
}
const ok = (answer: Answer, what: string): any => {
  expect(answer.status, `${what}: ${JSON.stringify(answer.body)}`).toBe(200);
  return answer.body?.data ?? answer.body;
};

/** The subject of each mail that reached the transport, last one last. */
const sent: string[] = [];
const emailPlugin = () => new EmailServicePlugin({
  transport: { async send(message: { subject?: string }) { sent.push(String(message.subject)); return { messageId: `m-${sent.length}` }; } } as never,
  defaultFrom: { address: 'no-reply@example.test', name: 'Carry Fixture' },
});

/** The labels a reader of `language` is served for an object and one of its fields. */
async function labels(stack: VerifyStack, token: string, object: string, field: string, language: string) {
  const res = await stack.api(`/meta/object/${object}`, { headers: { authorization: `Bearer ${token}`, 'accept-language': language } });
  const body: any = await res.json();
  const served = body?.data?.item ?? body?.item ?? body?.data ?? body;
  return { object: served?.label, field: served?.fields?.[field]?.label };
}
async function titles(stack: VerifyStack): Promise<string[]> {
  const ql: any = await stack.kernel.getServiceAsync('objectql');
  return (await ql.find('carry_note', { context: SYS })).map((row: any) => row.title).sort();
}
async function subject(stack: VerifyStack, locale: string): Promise<string | undefined> {
  const email: any = await stack.kernel.getServiceAsync('email');
  const result = await email.sendTemplate({ to: 'someone@example.com', template: 'carry_welcome', locale, data: {} });
  expect(result.status, `sendTemplate(${locale}): ${result.error ?? ''}`).not.toBe('failed');
  return sent.at(-1);
}
/** Everything the package brings, as the server uses it. */
async function inUse(stack: VerifyStack, token: string) {
  return {
    zh: await labels(stack, token, 'carry_note', 'title', 'zh-CN'),
    en: await labels(stack, token, 'carry_note', 'title', 'en'),
    rows: await titles(stack),
    mail: { en: await subject(stack, 'en-US'), zh: await subject(stack, 'zh-CN') },
  };
}
const IN_USE = {
  zh: { object: '便签', field: '标题' },
  en: { object: 'Note', field: 'Title' },
  rows: ['One', 'Two'],
  mail: { en: 'Hello from Carry', zh: '你好' },
};

describe('[#43792] a package keeps its translations, seed data and email templates across an export and an install', () => {
  const dirs: string[] = [];
  const dir = (tag: string) => { const d = mkdtempSync(join(tmpdir(), `os-43792-${tag}-`)); dirs.push(d); return d; };
  let file: any;
  let pairFile: any;
  let target: VerifyStack | undefined;
  let token: string;
  const bootTarget = async (databaseFile: string, storageDir: string) => {
    target = await bootShowcase({
      databaseFile,
      extraPlugins: [emailPlugin(), new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    token = await target.signIn();
  };
  let databaseFile: string;
  let storageDir: string;

  beforeAll(async () => {
    const source = await bootShowcase();
    try {
      const t = await source.signIn();
      const made = await call(source, t, 'POST', '/packages', { manifest: { id: PKG, name: 'Carry', version: '0.1.0', type: 'app', namespace: 'carry' } });
      expect([200, 201], JSON.stringify(made.body)).toContain(made.status);
      const put = async (packageId: string, type: string, name: string, body: unknown) =>
        ok(await call(source, t, 'PUT', `/meta/${type}/${name}?mode=draft&package=${packageId}`, body), `${type}/${name}`);
      await put(PKG, 'object', 'carry_note', {
        name: 'carry_note', label: 'Note', sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } },
      });
      await put(PKG, 'translation', 'carry_zh_cn', {
        name: 'carry_zh_cn', locale: 'zh-CN', objects: { carry_note: { label: '便签', fields: { title: { label: '标题' } } } },
      });
      await put(PKG, 'seed', 'carry_note_seed', { object: 'carry_note', externalId: 'title', records: [{ title: 'One' }, { title: 'Two' }] });
      await put(PKG, 'email_template', 'carry_welcome', { name: 'carry_welcome', label: 'Welcome', locale: 'en-US', subject: 'Hello from Carry', bodyHtml: '<p>Hello</p>' });
      await put(PKG, 'email_template', 'carry_welcome', { name: 'carry_welcome', label: 'Welcome', locale: 'zh-CN', subject: '你好', bodyHtml: '<p>你好</p>' });
      await put(PKG, 'datasource', 'carry_erp', { name: 'carry_erp', label: 'ERP', driver: 'sqlite', config: { filename: '/srv/carry-private/erp.db' }, active: false });
      ok(await call(source, t, 'POST', `/packages/${PKG}/publish-drafts`, {}), 'publish');

      await ensurePair(source, t, SHOWCASE);
      await put(PAIR, 'translation', 'custom_strings', { name: 'custom_strings', locale: 'zh-CN', objects: { showcase_task: { label: '我们的任务' } } });
      await put(PAIR, 'seed', 'custom_rows', { object: 'showcase_task', externalId: 'title', records: [] });
      ok(await call(source, t, 'POST', `/packages/${PAIR}/publish-drafts`, {}), 'publish the pair');

      file = ok(await call(source, t, 'GET', `/packages/${PKG}/export`), 'export');
      pairFile = ok(await call(source, t, 'GET', `/packages/${PAIR}/export`), 'export of the pair');
    } finally {
      await source.stop();
    }
    databaseFile = join(dir('db'), 'data.db');
    storageDir = dir('store');
    await bootTarget(databaseFile, storageDir);
  }, 2 * BOOT_MS);

  afterAll(async () => {
    await target?.stop();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }, CASE_MS);

  it('the export carries the translation, the seed and both templates, and names the datasource without its connection', () => {
    expect(file.translations).toEqual([{ 'zh-CN': { objects: { carry_note: { label: '便签', fields: { title: { label: '标题' } } } } } }]);
    expect(file.data).toHaveLength(1);
    expect(file.data[0]).toMatchObject({ object: 'carry_note', externalId: 'title', records: [{ title: 'One' }, { title: 'Two' }] });
    expect(file.emailTemplates.map((t: any) => [t.name, t.locale]).sort()).toEqual([['carry_welcome', 'en-US'], ['carry_welcome', 'zh-CN']]);
    expect(file.leftOut).toEqual([{ type: 'datasource', names: ['carry_erp'], reason: expect.stringContaining('connection details') }]);
    expect(JSON.stringify(file)).not.toContain('carry-private');
  });

  it('a second server installs the file as it came, and serves the labels, the rows and both languages of the template', async () => {
    const answer = ok(await call(target!, token, 'POST', INSTALL, { manifest: file }), 'install');
    expect(answer.translationsLoaded).toBeGreaterThan(0);
    expect(await inUse(target!, token)).toEqual(IN_USE);
    // The package answers for what it brought: its own export is the file it came from.
    const { leftOut: _named, ...content } = file;
    expect(ok(await call(target!, token, 'GET', `/packages/${PKG}/export`), 'second export')).toEqual(content);
    const listed = ok(await call(target!, token, 'GET', `/meta/email_template?package=${PKG}`), 'templates');
    expect((listed.items ?? listed).map((t: any) => t.locale).sort()).toEqual(['en-US', 'zh-CN']);
  }, CASE_MS);

  it('holds after a restart and after a second install of the same file: the same labels and mail, and two rows, not four', async () => {
    await target!.stop();
    await bootTarget(databaseFile, storageDir);
    expect(await inUse(target!, token)).toEqual(IN_USE);
    ok(await call(target!, token, 'POST', INSTALL, { manifest: file }), 'second install');
    expect(await inUse(target!, token)).toEqual(IN_USE);
  }, BOOT_MS + CASE_MS);

  it('carries the translation of a customization package, and names its seed, which that install does not load', async () => {
    expect(pairFile.translations).toEqual([{ 'zh-CN': { objects: { showcase_task: { label: '我们的任务' } } } }]);
    expect(pairFile.data).toBeUndefined();
    expect(pairFile.leftOut).toEqual([{ type: 'seed', names: ['custom_rows'], reason: expect.stringContaining('does not load sample data') }]);
    // CONTROL: this server says the showcase's own word until the customization is installed.
    expect((await labels(target!, token, 'showcase_task', 'title', 'zh-CN')).object).not.toBe('我们的任务');
    ok(await call(target!, token, 'POST', INSTALL, { manifest: pairFile }), 'install of the pair');
    expect((await labels(target!, token, 'showcase_task', 'title', 'zh-CN')).object).toBe('我们的任务');
  }, CASE_MS);

  it('installs as an unmanaged copy on another server, the seed and both languages of the template included', async () => {
    await target!.stop();
    await bootTarget(join(dir('db2'), 'data.db'), dir('store2'));
    const { targetPackageId } = ok(await call(target!, token, 'POST', INSTALL, {
      // An export writes neither key: a package that states no mode permits the managed install only,
      // and a copy asks for the type. The rest is the file as it came.
      manifest: { ...file, type: 'app', installModes: ['managed', 'unmanaged'] }, installMode: 'unmanaged', seedSampleData: true,
    }), 'unmanaged install');
    expect(await inUse(target!, token)).toEqual(IN_USE);
    const copy = ok(await call(target!, token, 'GET', `/packages/${targetPackageId}/export`), 'export of the copy');
    expect(copy.translations).toEqual(file.translations);
    expect(copy.data).toMatchObject(file.data);
    expect(copy.emailTemplates).toHaveLength(2);
  }, BOOT_MS + CASE_MS);
});
