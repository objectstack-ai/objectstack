// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #47437 — a knowledge source's name on its `sys_knowledge_sync_state` row
 * reads in the language of the person who opens the list, on a REAL kernel:
 * `ObjectQLPlugin` over better-sqlite3 and `KnowledgeServicePlugin`. The row
 * itself keeps the label its author wrote.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { KnowledgeSource } from '@objectstack/spec/ai';
import { KnowledgeServicePlugin } from '../knowledge-service-plugin.js';
import type { KnowledgeService } from '../knowledge-service.js';
import { bindSourceLabelHook, indexedSourcesOf } from '../knowledge-source-labels.js';
import { indexKeyOf } from '../knowledge-source-registry.js';
import { KNOWLEDGE_SYNC_STATE_OBJECT } from '../knowledge-sync-state.js';

type Row = Record<string, unknown>;

const SYSTEM = { isSystem: true, positions: [], permissions: [], systemPermissions: [] };
const reader = (locale?: string) => ({
  userId: 'u_admin', positions: [], permissions: [], systemPermissions: ['manage_platform_settings'], isSystem: false,
  ...(locale === undefined ? {} : { locale }),
});

const source = (name: string, label: string): KnowledgeSource => ({
  name,
  label,
  adapter: 'memory',
  source: { kind: 'object', object: 'kb_article', content: ['title'] },
}) as KnowledgeSource;

const BUNDLES: Record<string, Row> = {
  en: {},
  'zh-CN': { knowledgeSources: { kb_articles: { label: '知识文章' } } },
};

const kernels: ObjectKernel[] = [];
afterEach(async () => {
  for (const kernel of kernels.splice(0)) await kernel.shutdown();
});

async function boot(i18n?: Row) {
  const kernel = new ObjectKernel({ logger: { level: 'fatal' }, gracefulShutdown: false } as never);
  kernels.push(kernel);
  await kernel.use(new ObjectQLPlugin());
  const host: Plugin = {
    name: 'test.host',
    version: '1.0.0',
    type: 'standard',
    init: async (ctx: PluginContext) => {
      const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
      ctx.registerService('driver.default', driver);
      ctx.getService<{ register(m: unknown): void }>('manifest').register({
        id: 'com.example.kb', namespace: 'kb', version: '1.0.0', type: 'app', name: 'KB',
        objects: [{ name: 'kb_article', label: 'Article', fields: { title: { name: 'title', type: 'text', label: 'Title' } } }],
      });
    },
  };
  await kernel.use(host);
  await kernel.use(new KnowledgeServicePlugin({
    sources: [source('kb_articles', 'Help articles'), source('kb_policies', 'Policies')],
    buildAtBoot: false,
    reconcile: false,
  }));
  // Last, so the hook is shown to ask for the service per read, not at its own init.
  if (i18n) {
    await kernel.use({ name: 'test.i18n', version: '1.0.0', type: 'standard', init: async (ctx: PluginContext) => { ctx.registerService('i18n', i18n); } } as Plugin);
  }
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  const read = async (context: unknown, query: Row = {}): Promise<unknown[]> =>
    ((await ql.find(KNOWLEDGE_SYNC_STATE_OBJECT, { orderBy: [{ field: 'source', order: 'asc' }], ...query, context } as never)) as Row[])
      .map((row) => row.source_label);
  return { ql, read, service: kernel.getService<KnowledgeService>('knowledge') };
}

const i18nService = (over: Row = {}): Row => ({
  getLocales: () => Object.keys(BUNDLES),
  getTranslations: (code: string) => BUNDLES[code],
  t: (key: string) => key,
  ...over,
});

describe('#47437 — a source is named in the reader\'s language on its sync-state row', () => {
  it('overlays the translated label for the reader, a source without one keeps its own', async () => {
    const { read } = await boot(i18nService());
    expect(await read(reader('zh-Hans'))).toEqual(['知识文章', 'Policies']);
    expect(await read(reader('en'))).toEqual(['Help articles', 'Policies']);
    // The Setup list asks for its columns only, the row's `source` not among them.
    expect(await read(reader('zh-Hans'), { fields: ['id', 'source_label'] })).toContain('知识文章');
  });

  it('names one record the same way', async () => {
    const { ql, read, service } = await boot(i18nService());
    const [row] = (await ql.find(KNOWLEDGE_SYNC_STATE_OBJECT, { where: { source_label: 'Help articles' }, context: SYSTEM } as never)) as Row[];
    expect(indexedSourcesOf(service)(row!.id as string)?.source.name).toBe('kb_articles');
    const one = (await ql.findOne(KNOWLEDGE_SYNC_STATE_OBJECT, { where: { id: row!.id }, context: reader('zh-Hans') } as never)) as Row;
    expect(one.source_label).toBe('知识文章');
    // The stored text is the author's, and the service's own reads get it.
    expect(await read({ ...SYSTEM, locale: 'zh-Hans' })).toEqual(['Help articles', 'Policies']);
  });

  it('keeps the stored labels of two packages\' sources of one name', async () => {
    const { ql, read, service } = await boot(i18nService());
    const hold = async (packageId: string, label: string) => {
      service.registerMetadataSource(source('kb_articles', label), { packageId });
      const id = indexKeyOf(packageId, 'kb_articles');
      if (!(await ql.findOne(KNOWLEDGE_SYNC_STATE_OBJECT, { where: { id }, context: SYSTEM } as never))) {
        await ql.insert(KNOWLEDGE_SYNC_STATE_OBJECT, { id, source: packageId, source_label: label, adapter: 'memory' }, { context: SYSTEM } as never);
      }
    };
    service.unregisterSource('kb_articles');
    await hold('com.acme.kb', 'Acme articles');
    expect(await read(reader('zh-Hans'))).toContain('知识文章');
    await hold('com.globex.kb', 'Globex articles');
    const both = await read(reader('zh-Hans'));
    expect(both).toEqual(expect.arrayContaining(['Acme articles', 'Globex articles']));
    expect(both).not.toContain('知识文章');
  });

  it.each([
    ['A: declares en, reads German', ['en'], 'de', 'Wissensartikel'],
    ['B: declares en and zh-Hans, reads Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', '知識文章'],
    ['CONTROL: declares en and zh-Hans, reads zh-Hans', ['en', 'zh-Hans'], 'zh-Hans', '知识文章'],
  ])('[#47514] in a language the project does not declare. %s', async (_case, declared, locale, label) => {
    const held: Record<string, string> = { 'zh-CN': '知识文章', 'zh-Hans': '知识文章', 'zh-Hant': '知識文章', de: 'Wissensartikel' };
    const { read } = await boot(i18nService({
      getLocales: () => declared,
      getTranslations: (code: string) => (held[code] ? { knowledgeSources: { kb_articles: { label: held[code] } } } : {}),
      // No package declares `i18n`: the service holds the platform's own source.
      getPackageSourceLocale: () => undefined,
    }));
    expect(await read(reader(locale))).toEqual([label, 'Policies']);
  });

  it('keeps the stored label with no locale, no i18n service, or one that throws', async () => {
    const authored = ['Help articles', 'Policies'];
    expect(await (await boot(i18nService())).read(reader())).toEqual(authored);
    expect(await (await boot()).read(reader('zh-Hans'))).toEqual(authored);
    const broken = i18nService({ getTranslations: () => { throw new Error('unreadable bundle'); } });
    expect(await (await boot(broken)).read(reader('zh-Hans'))).toEqual(authored);
  });

  it('binds nothing on an engine without hooks', () => {
    const none = () => undefined;
    expect(bindSourceLabelHook(undefined, none, () => undefined)).toBe(false);
    expect(bindSourceLabelHook({} as never, none, () => undefined)).toBe(false);
  });
});
