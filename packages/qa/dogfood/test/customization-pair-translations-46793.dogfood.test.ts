// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46793, ADR-0146 D2] An app's customization package (`<base>.custom`) with
// names given in one language, exported and installed into another environment.
//
// Published translations of one language merge in the order of their item
// names, and the later name wins. The install used to put every text of a
// language into one item named after the package (`showcase_custom_zh_cn`),
// while Studio stores a rename under the renamed thing
// (`showcase_account_fields_zh_cn`). So a later rename was hidden where the
// thing's name sorts before the package's, and the file's text was hidden
// where it sorts after it, and nothing said so. Each case here therefore runs
// for a name on either side:
//  - a rename after the install, and an install over a held rename, show the
//    newer text;
//  - the item an earlier install left is taken over: its texts are the file's
//    now, the ones the file does not carry are named, and the item is gone;
//  - an item somebody named by hand is left alone and keeps its place.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { bootShowcase } from './showcase-boot.js';
import { ensurePair, inPair, pairOf } from './customization-pair.js';

const SHOWCASE = 'com.example.showcase';
const PAIR = pairOf(SHOWCASE);
/** What an install named every Chinese text of the package before. */
const EARLIER = 'showcase_custom_zh_cn';
/** Each case installs over HTTP on one booted server, some twice. */
const CASE = 120_000;

/** What is renamed: how readers are served it, and the item Studio stores its name in. */
interface Renamed { type: string; name: string; item: string; texts: (text: string) => Record<string, unknown>; read: (served: any) => unknown }
const field = (object: string, name: string): Renamed => ({
  type: 'object', name: object, item: `${object}_fields_zh_cn`,
  texts: (label) => ({ objects: { [object]: { fields: { [name]: { label } } } } }), read: (served) => served.fields[name].label,
});
/** Its name sorts before the package's `showcase_custom`… */
const BEFORE = field('showcase_account', 'industry');
/** …and this one's after it. */
const AFTER = field('showcase_task', 'title');
const DASHBOARD_BEFORE: Renamed = {
  type: 'dashboard', name: 'showcase_chart_gallery', item: 'showcase_chart_gallery_dashboard_zh_cn',
  texts: (label) => ({ dashboards: { showcase_chart_gallery: { label } } }), read: (served) => served.label,
};
const VIEW_BEFORE: Renamed = {
  type: 'view', name: 'showcase_contact.default', item: 'showcase_contact_default_view_zh_cn',
  texts: (label) => ({ objects: { showcase_contact: { _views: { default: { label } } } } }), read: (served) => served.label,
};
const ALL: Array<[string, Renamed]> = [
  ['a field of an object that sorts before the package', BEFORE],
  ['a field of an object that sorts after the package', AFTER],
  ['a dashboard', DASHBOARD_BEFORE],
  ['a view', VIEW_BEFORE],
];

type Answer = { status: number; body: any };

describe('dogfood: an app\'s names in one language, moved with its customization package', () => {
  let target: VerifyStack;
  let storageDir: string;
  let token: string;
  let protocol: any;
  let manifest: Record<string, any>;

  const callOn = async (stack: VerifyStack, as: string, method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(as, method, path, body);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const call = (method: string, path: string, body?: unknown) => callOn(target, token, method, path, body);
  /** Save and publish a translation item in the pair, as Studio does. */
  const saveOn = async (stack: VerifyStack, as: string, name: string, groups: Record<string, unknown>) => {
    const saved = await callOn(stack, as, 'PUT', inPair(`/meta/translation/${name}`, SHOWCASE), { name, locale: 'zh-CN', ...groups });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  };
  const save = (name: string, groups: Record<string, unknown>) => saveOn(target, token, name, groups);
  const rename = (what: Renamed, text: string) => save(what.item, what.texts(text));
  /** What a reader of `locale` is served. */
  const shown = async (what: Renamed, locale = 'zh-CN'): Promise<unknown> => {
    const res = await target.api(`/meta/${what.type}/${what.name}`, { headers: { authorization: `Bearer ${token}`, 'accept-language': locale } });
    const body: any = await res.json();
    return what.read(body?.data?.item ?? body?.item ?? body?.data ?? body);
  };
  const install = async (file: Record<string, any> = manifest) => {
    const installed = await call('POST', '/marketplace/install-local', { manifest: file });
    expect(installed.status, JSON.stringify(installed.body)).toBe(200);
    return installed.body.data;
  };
  /** The names of the pair's published translations. */
  const held = async (): Promise<string[]> => {
    const ql: any = await target.kernel.getServiceAsync('objectql');
    const rows = await ql.find('sys_metadata', { where: { package_id: PAIR, type: 'translation', state: 'active' }, context: { isSystem: true } });
    return rows.map((row: any) => row.name).sort();
  };
  const clear = async () => {
    for (const name of await held()) expect((await call('DELETE', inPair(`/meta/translation/${name}`, SHOWCASE))).status).toBe(200);
  };
  const STUDIO_NAMES = ALL.map(([, what]) => what.item).sort();

  beforeAll(async () => {
    const source = await bootShowcase();
    try {
      const admin = await source.signIn();
      await ensurePair(source, admin, SHOWCASE);
      for (const [, what] of ALL) await saveOn(source, admin, what.item, what.texts('文件里的名字'));
      const exported = await callOn(source, admin, 'GET', `/packages/${PAIR}/export`);
      expect(exported.status, JSON.stringify(exported.body)).toBe(200);
      manifest = exported.body.data;
    } finally {
      await source.stop();
    }
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-pair-translations-'));
    target = await bootShowcase({ extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })] });
    token = await target.signIn();
    protocol = await target.kernel.getServiceAsync('protocol');
    await ensurePair(target, token, SHOWCASE);
  }, 600_000);

  afterAll(async () => {
    await target?.stop();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('CONTROL: the export names no item, and one of each pair of names sorts on either side of the package', () => {
    expect(JSON.stringify(manifest.translations)).not.toContain('zh_cn');
    expect([BEFORE.item, EARLIER, AFTER.item]).toEqual([BEFORE.item, EARLIER, AFTER.item].sort());
  });

  it.each(ALL)('%s: a rename after the install is seen at once, in its language alone', async (_what, what) => {
    await clear();
    const english = await shown(what, 'en');
    const answer = await install();
    expect(await shown(what)).toBe('文件里的名字');
    await rename(what, '安装后改名');
    expect(await shown(what)).toBe('安装后改名');
    expect(await shown(what, 'en')).toBe(english);
    // One item for each thing and language, and none named after the package.
    expect(await held()).toEqual(STUDIO_NAMES);
    expect(answer).not.toHaveProperty('replacedTexts');
  }, CASE);

  it.each(ALL)('%s: an install over a held rename shows the file\'s name', async (_what, what) => {
    await clear();
    await rename(what, '本地的名字');
    expect(await shown(what)).toBe('本地的名字');
    await install();
    expect(await shown(what)).toBe('文件里的名字');
  }, CASE);

  describe('the item an earlier install left', () => {
    /** Every text of the file as it was then, and one the file does not carry. */
    const earlier = () => ({
      objects: {
        showcase_account: { fields: { industry: { label: '旧文件的名字' }, website: { label: '网址' } } },
        showcase_task: { fields: { title: { label: '旧文件的名字' } } },
      },
    });

    it('is taken over: the file\'s texts are served, what it does not carry is named, and the item is gone', async () => {
      await clear();
      await save(EARLIER, earlier());
      // A rename made since, hidden by the earlier item; and a text the file does not carry.
      await save(BEFORE.item, { objects: { showcase_account: { fields: { industry: { label: '后来改的' }, status: { label: '状态甲' } } } } });
      expect(await shown(BEFORE)).toBe('旧文件的名字');

      const answer = await install();
      for (const [, what] of ALL) expect(await shown(what)).toBe('文件里的名字');
      expect(await held()).toEqual(STUDIO_NAMES);
      expect(answer.replacedTexts).toEqual(expect.arrayContaining([
        { type: 'translation', name: BEFORE.item, locale: 'zh-CN', removed: [{ key: 'showcase_account.fields.status.label', held: '状态甲' }] },
        { type: 'translation', name: EARLIER, locale: 'zh-CN', removed: [{ key: 'showcase_account.fields.website.label', held: '网址' }] },
      ]));
      expect(answer.replacedTexts).toHaveLength(2);
      expect(answer.replacedTextsNote).toContain('网址');
      expect(answer.written.map((row: any) => row.name)).not.toContain(EARLIER);

      // The rename after it is seen, and the same file again takes nothing away.
      await rename(BEFORE, '安装后改名');
      expect(await shown(BEFORE)).toBe('安装后改名');
      const again = await install();
      expect(again).not.toHaveProperty('replacedTexts');
      expect(await held()).toEqual(STUDIO_NAMES);
      expect(await shown(BEFORE)).toBe('文件里的名字');
    }, CASE);

    it('is as it was after an install that failed half way', async () => {
      await clear();
      await save(EARLIER, earlier());
      const saveMetaItem = protocol.saveMetaItem.bind(protocol);
      const written: string[] = [];
      protocol.saveMetaItem = async (request: any) => {
        // The last write of the install fails.
        if (written.length === STUDIO_NAMES.length) throw new Error('the store is gone');
        written.push(request.name);
        return saveMetaItem(request);
      };
      let failed: Answer;
      try {
        failed = await call('POST', '/marketplace/install-local', { manifest });
      } finally {
        delete protocol.saveMetaItem;
      }
      expect(failed.status, JSON.stringify(failed.body)).toBe(500);
      expect(failed.body.error.details.undone.notUndone).toEqual([]);
      expect(await held()).toEqual([EARLIER]);
      expect(await shown(BEFORE)).toBe('旧文件的名字');
      expect(await shown(AFTER)).toBe('旧文件的名字');
      // The next install takes it over.
      await install();
      expect(await held()).toEqual(STUDIO_NAMES);
      expect(await shown(BEFORE)).toBe('文件里的名字');
    }, CASE);

    it('is left alone by a file that carries no text of its language', async () => {
      await clear();
      await save(EARLIER, earlier());
      const { translations: _none, ...rest } = manifest;
      const answer = await install({ ...rest, translations: [{ 'ja-JP': { objects: { showcase_task: { label: 'タスク' } } } }] });
      expect(await held()).toEqual([EARLIER, 'showcase_task_fields_ja_jp']);
      expect(await shown(BEFORE)).toBe('旧文件的名字');
      expect(answer).not.toHaveProperty('replacedTexts');
    }, CASE);

    /** The Chinese bundle of an export whose one rename was made and then cleared, as Studio leaves its item. */
    let cleared: Record<string, unknown>;
    it('CONTROL: Studio leaves a cleared rename as an item without a text, and the export carries it', async () => {
      await clear();
      await save(BEFORE.item, { objects: { showcase_account: { fields: {} } } });
      const exported = await call('GET', `/packages/${PAIR}/export`);
      expect(exported.status, JSON.stringify(exported.body)).toBe(200);
      expect(exported.body.data.translations).toEqual([{ 'zh-CN': { objects: { showcase_account: { fields: {} } } } }]);
      cleared = exported.body.data.translations[0]['zh-CN'];
    }, CASE);

    it.each([
      ['a rename made and then cleared', () => cleared],
      ['an empty bundle', () => ({})],
    ])('is left alone, and so is a held rename, by a file that holds %s and no other text', async (_what, bundle) => {
      await clear();
      await save(EARLIER, earlier());
      await rename(BEFORE, '本地的名字');
      const served = [await shown(BEFORE), await shown(AFTER)];
      const answer = await install({ ...manifest, translations: [{ 'zh-CN': bundle() }] });
      expect(await held()).toEqual([BEFORE.item, EARLIER]);
      expect([await shown(BEFORE), await shown(AFTER)]).toEqual(served);
      expect(answer).not.toHaveProperty('replacedTexts');
      // The held rename kept its text: it is served once the earlier item is out of its way.
      expect((await call('DELETE', inPair(`/meta/translation/${EARLIER}`, SHOWCASE))).status).toBe(200);
      expect(await shown(BEFORE)).toBe('本地的名字');
    }, CASE);

    it('stays without a text when its removal fails, the answer says so, and the next install removes it', async () => {
      await clear();
      await save(EARLIER, earlier());
      protocol.deleteMetaItem = async () => { throw new Error('the store is gone'); };
      let answer: any;
      try {
        answer = await install();
      } finally {
        delete protocol.deleteMetaItem;
      }
      expect(answer.note).toContain(EARLIER);
      expect(answer.written).toContainEqual({ type: 'translation', name: EARLIER });
      expect(await held()).toEqual([EARLIER, ...STUDIO_NAMES].sort());
      for (const [, what] of ALL) expect(await shown(what)).toBe('文件里的名字');
      const again = await install();
      expect(again).not.toHaveProperty('replacedTexts');
      expect(await held()).toEqual(STUDIO_NAMES);
    }, CASE);
  });

  it('an item somebody named by hand is neither renamed nor removed, and wins where its name sorts later', async () => {
    await clear();
    await save('zh_cn', AFTER.texts('手写的名字'));
    const answer = await install();
    expect(await held()).toEqual([...STUDIO_NAMES, 'zh_cn'].sort());
    expect(await shown(AFTER)).toBe('手写的名字');
    expect(await shown(BEFORE)).toBe('文件里的名字');
    expect(answer).not.toHaveProperty('replacedTexts');
  }, CASE);

  it('the package deleted: every name it brought goes with it', async () => {
    await clear();
    await install();
    expect((await call('DELETE', `/packages/${PAIR}`)).status).toBe(200);
    expect(await held()).toEqual([]);
    expect(await shown(BEFORE)).toBe('行业');
    await ensurePair(target, token, SHOWCASE);
  }, CASE);
});
