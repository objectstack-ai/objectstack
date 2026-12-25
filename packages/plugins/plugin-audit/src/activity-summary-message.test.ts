// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#26167] The summary code's composer, and the read-side overlay, against a
 * REAL locale: `createMemoryI18n` (what the kernel registers as the `i18n`
 * fallback) loaded with this plugin's shipped bundle plus an app's labels, so
 * the key shapes asked are the bundles' own. The real read path is pinned in
 * `activity-summary-reader-locale.integration.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { SchemaRegistry } from '@objectstack/objectql';
import { translateMetadataDocument } from '@objectstack/spec/system';

import { AuditTranslations } from './translations/index.js';
import {
  ACTIVITY_SUMMARY_MESSAGE_KEY,
  composeActivitySummary,
  composeStoredSummary,
  installActivitySummaryLocale,
  localizeActivityRow,
  readActivitySummaryMessage,
  readerSummaryLocale,
  type ActivitySummaryMessage,
} from './activity-summary-message.js';

const DEFS: Record<string, any> = {
  biz_deal: {
    name: 'biz_deal',
    label: 'Deal',
    fields: {
      stage: { label: 'Stage', options: [{ value: 'won', label: 'Won' }] },
      amount: { label: 'Amount' },
      owner: { label: 'Owner' },
    },
  },
};
const getObjectDef = (name: string) => DEFS[name] ?? null;

function makeI18n() {
  const i18n = createMemoryI18n();
  for (const [locale, data] of Object.entries(AuditTranslations)) {
    i18n.loadTranslations(locale, data as Record<string, any>);
  }
  i18n.loadTranslations('zh-CN', {
    objects: {
      biz_deal: {
        label: '商机',
        fields: { stage: { label: '阶段', options: { won: '赢单' } }, amount: { label: '金额' } },
      },
    },
  });
  return i18n;
}

const zh = () => readerSummaryLocale(makeI18n(), 'zh-CN', getObjectDef)!;
const ja = () => readerSummaryLocale(makeI18n(), 'ja-JP', getObjectDef)!;

const CREATED: ActivitySummaryMessage = { key: 'activityCreated', object: 'biz_deal', label: 'Acme' };
const NAMED: ActivitySummaryMessage = {
  key: 'activityUpdatedFields',
  object: 'biz_deal',
  label: 'Acme',
  fields: ['amount', 'owner'],
  more: 2,
};
const CHANGES: ActivitySummaryMessage = {
  key: 'fieldChanges',
  object: 'biz_deal',
  changes: [
    { field: 'stage', from: { text: '∅' }, to: { text: 'Won', option: 'won' } },
    { field: 'owner', from: { text: '张伟' }, to: { text: 'Ana' } },
  ],
};

describe('composeActivitySummary — one code, each reader\'s language (#26167)', () => {
  it('composes every template in the reader locale, labels resolved per reader', () => {
    expect(composeActivitySummary(CREATED, zh())).toBe('创建了 商机 "Acme"');
    expect(composeActivitySummary({ ...CREATED, key: 'activityDeleted' }, zh())).toBe('删除了 商机 "Acme"');
    expect(composeActivitySummary({ ...CREATED, key: 'activityUpdated' }, zh())).toBe('更新了 商机 "Acme"');
    // `owner` has no zh-CN label: the authored one answers; the list is zh-CN's.
    expect(composeActivitySummary(NAMED, zh())).toBe('更新了 商机 "Acme"：金额、Owner和另外 2 个字段');
    // An option value is the reader's option label; a title is the record's own datum.
    expect(composeActivitySummary(CHANGES, zh())).toBe('阶段: ∅ → 赢单; Owner: 张伟 → Ana');
  });

  it('falls back to the authored labels where the reader\'s pack has none', () => {
    expect(composeActivitySummary(CREATED, ja())).toBe('Deal「Acme」を作成しました');
    expect(composeActivitySummary(CHANGES, ja())).toBe('Stage: ∅ → Won; Owner: 张伟 → Ana');
  });

  it('answers undefined for a locale with no template, and the field-less frame where only that exists', () => {
    const fr = createMemoryI18n();
    const none = readerSummaryLocale(fr, 'fr-FR', getObjectDef)!;
    expect(composeActivitySummary(CREATED, none)).toBeUndefined();
    fr.loadTranslations('fr-FR', { messages: { activityUpdated: 'A mis à jour {{object}} « {{label}} »' } });
    const older = readerSummaryLocale(fr, 'fr-FR', getObjectDef)!;
    expect(composeActivitySummary(NAMED, older)).toBe('A mis à jour Deal « Acme »');
  });

  it('the stored sentence is the write locale\'s, else the English catalog\'s — never a second spelling', () => {
    expect(composeStoredSummary(NAMED, zh())).toBe('更新了 商机 "Acme"：金额、Owner和另外 2 个字段');
    const none = readerSummaryLocale(createMemoryI18n(), 'fr-FR', getObjectDef)!;
    expect(composeStoredSummary(CREATED, none)).toBe('Created Deal "Acme"');
    expect(composeStoredSummary(NAMED, none)).toBe('Updated Deal "Acme": Amount, Owner, and 2 more');
  });
});

describe('a record with no title (#45078)', () => {
  const ID = 'qD0dCeXLa5XPv7hH';
  const untitled = (key: 'activityCreated' | 'activityDeleted' | 'activityUpdated'): ActivitySummaryMessage => ({
    key,
    object: 'biz_deal',
    label: ID,
  });

  it('names the object alone, in Chinese and in English', () => {
    const en = readerSummaryLocale(makeI18n(), 'en', getObjectDef)!;
    expect(composeActivitySummary(untitled('activityCreated'), zh(), ID)).toBe('创建了 商机');
    expect(composeActivitySummary(untitled('activityDeleted'), zh(), ID)).toBe('删除了 商机');
    expect(composeActivitySummary(untitled('activityUpdated'), zh(), ID)).toBe('更新了 商机');
    expect(composeActivitySummary({ ...NAMED, label: ID }, zh(), ID)).toBe('更新了 商机：金额、Owner和另外 2 个字段');
    expect(composeActivitySummary(untitled('activityCreated'), en, ID)).toBe('Created Deal');
    expect(composeActivitySummary(untitled('activityDeleted'), en, ID)).toBe('Deleted Deal');
    expect(composeActivitySummary({ ...NAMED, label: ID }, en, ID)).toBe('Updated Deal: Amount, Owner, and 2 more');
  });

  it('quotes no id and leaves no empty quotation marks in any language the plugin ships', () => {
    const i18n = makeI18n();
    const locales = Object.keys(AuditTranslations);
    expect(locales).toContain('ja-JP');
    for (const code of locales) {
      const locale = readerSummaryLocale(i18n, code, getObjectDef)!;
      const label = code === 'zh-CN' ? '商机' : 'Deal';
      for (const message of [
        untitled('activityCreated'),
        untitled('activityDeleted'),
        untitled('activityUpdated'),
        { ...NAMED, label: ID },
      ]) {
        const text = composeActivitySummary(message, locale, ID);
        expect(text, `${code} ${message.key}`).toContain(label);
        expect(text, `${code} ${message.key}`).not.toContain(ID);
        expect(text, `${code} ${message.key}`).not.toMatch(/["「」«»„“]|\{\{/);
      }
    }
  });

  it('a title reads as before, also when no record id is known', () => {
    expect(composeActivitySummary(CREATED, zh(), ID)).toBe('创建了 商机 "Acme"');
    expect(composeActivitySummary(NAMED, zh(), ID)).toBe('更新了 商机 "Acme"：金额、Owner和另外 2 个字段');
    expect(composeActivitySummary(CREATED, zh())).toBe('创建了 商机 "Acme"');
  });

  it('a locale with the template and not its untitled twin keeps its own frame', () => {
    const it_ = createMemoryI18n();
    it_.loadTranslations('it-IT', {
      messages: {
        activityCreated: 'Ha creato {{object}} "{{label}}"',
        activityUpdatedFields: 'Ha aggiornato {{object}} "{{label}}": {{fields}}',
      },
    });
    const own = readerSummaryLocale(it_, 'it-IT', getObjectDef)!;
    expect(composeActivitySummary(untitled('activityCreated'), own, ID)).toBe(`Ha creato Deal "${ID}"`);
    expect(composeActivitySummary({ ...NAMED, label: ID, more: 0 }, own, ID)).toBe(
      `Ha aggiornato Deal "${ID}": Amount e Owner`,
    );
  });

  it('the stored sentence names the object alone, a write that reported no id included', () => {
    const none = readerSummaryLocale(createMemoryI18n(), 'fr-FR', getObjectDef)!;
    expect(composeStoredSummary(untitled('activityCreated'), none, ID)).toBe('Created Deal');
    expect(composeStoredSummary({ ...untitled('activityDeleted'), label: '' } as ActivitySummaryMessage, none)).toBe(
      'Deleted Deal',
    );
  });
});

describe('readerSummaryLocale — the reader\'s negotiated locale', () => {
  it('negotiates against the held packs: a bare `zh` reads the zh-CN pack', () => {
    expect(composeActivitySummary(CREATED, readerSummaryLocale(makeI18n(), 'zh', getObjectDef)!)).toBe(
      '创建了 商机 "Acme"',
    );
  });

  it('composes nothing without a locale or a `t()`', () => {
    expect(readerSummaryLocale(makeI18n(), undefined, getObjectDef)).toBeUndefined();
    expect(readerSummaryLocale(makeI18n(), '', getObjectDef)).toBeUndefined();
    expect(readerSummaryLocale(undefined, 'zh-CN', getObjectDef)).toBeUndefined();
  });

  it('a throwing service is a miss, never a failed read', () => {
    const throwing = readerSummaryLocale(
      {
        t: () => {
          throw new Error('boom');
        },
      },
      'zh-CN',
      getObjectDef,
    )!;
    expect(composeActivitySummary(CREATED, throwing)).toBeUndefined();
  });
});

describe('readActivitySummaryMessage — only a code this version can compose', () => {
  it('accepts each stored shape and refuses anything else', () => {
    for (const m of [CREATED, NAMED, CHANGES]) expect(readActivitySummaryMessage(m)).toEqual(m);
    expect(readActivitySummaryMessage({ key: 'activityArchived', object: 'biz_deal', label: 'x' })).toBeNull();
    expect(readActivitySummaryMessage({ key: 'activityCreated', object: 'biz_deal' })).toBeNull();
    expect(readActivitySummaryMessage({ ...NAMED, fields: [1] })).toBeNull();
    expect(readActivitySummaryMessage({ key: 'fieldChanges', object: 'biz_deal', changes: [{ field: 'x' }] })).toBeNull();
    expect(readActivitySummaryMessage('activityCreated')).toBeNull();
  });
});

describe('localizeActivityRow — the read-side overlay', () => {
  const row = (metadata: unknown, summary = 'Created Deal "Acme"') => ({ summary, metadata });
  const stored = (message: unknown) => JSON.stringify({ old: null, new: { name: 'Acme' }, [ACTIVITY_SUMMARY_MESSAGE_KEY]: message });

  it('overlays the summary and drops the code from what a caller is served', () => {
    const r: Record<string, unknown> = row(stored(CREATED));
    localizeActivityRow(r, zh(), true);
    expect(r.summary).toBe('创建了 商机 "Acme"');
    expect(JSON.parse(r.metadata as string)).toEqual({ old: null, new: { name: 'Acme' } });
  });

  it('keeps the code for the system, and works on a parsed `metadata` object too', () => {
    const r: Record<string, unknown> = row({ old: null, new: {}, [ACTIVITY_SUMMARY_MESSAGE_KEY]: CREATED });
    localizeActivityRow(r, zh(), false);
    expect(r.summary).toBe('创建了 商机 "Acme"');
    expect((r.metadata as Record<string, unknown>)[ACTIVITY_SUMMARY_MESSAGE_KEY]).toEqual(CREATED);
  });

  it('keeps the stored sentence with no locale, an unknown code, or a missing template — and still drops the code', () => {
    for (const [message, locale] of [
      [CREATED, undefined],
      [{ key: 'activityArchived', object: 'biz_deal', label: 'Acme' }, zh()],
      [CREATED, readerSummaryLocale(createMemoryI18n(), 'fr-FR', getObjectDef)],
    ] as const) {
      const r: Record<string, unknown> = row(stored(message));
      localizeActivityRow(r, locale, true);
      expect(r.summary).toBe('Created Deal "Acme"');
      expect(JSON.parse(r.metadata as string)).not.toHaveProperty(ACTIVITY_SUMMARY_MESSAGE_KEY);
    }
  });

  it('a row written before the change (no code) and a row whose summary was not projected are left alone', () => {
    const legacy: Record<string, unknown> = row(JSON.stringify({ old: null, new: { name: 'Acme' } }));
    localizeActivityRow(legacy, zh(), true);
    expect(legacy).toEqual(row(JSON.stringify({ old: null, new: { name: 'Acme' } })));

    const unprojected: Record<string, unknown> = { metadata: stored(CREATED) };
    localizeActivityRow(unprojected, zh(), true);
    expect(unprojected).not.toHaveProperty('summary');
  });
});

/**
 * [#35384] The object, field and option labels inside a reader's summary are
 * resolved the way the metadata route serves them — `translateObject` over
 * every locale the service holds, with `/meta`'s `ResolveOptions` (the
 * reader's locale, the declared fallback chain, and the authored language:
 * the declared `sourceLocale`, else `defaultLocale`) — and never through
 * `t()`.
 *
 * The scenario: an app authored in English (`sourceLocale: 'en'`) that
 * defaults its users to Chinese (`defaultLocale: 'zh-CN'`, the fallback `t()`
 * falls to) and ships `zh-CN` labels only. `/meta` answers an `en` request
 * with the authored labels (`packages/rest/src/meta-i18n-declared-fallback-chain.test.ts`
 * §6 pins that half); the summary must name the same ones. CONTROLS: a
 * `zh-CN` reader still reads the `zh-CN` labels, and for a package whose
 * source language is `zh-CN` an `en` reader walks the declared fallback to
 * them, as `/meta` does.
 */
describe('[#35384] a reader in the declared sourceLocale reads the labels as authored', () => {
  /** The real in-memory service, declared as `AppPlugin.loadTranslations` declares it. */
  const declaredMemory = () => {
    const i18n = makeI18n();
    i18n.setDefaultLocale('zh-CN');
    i18n.setFallbackLocale('zh-CN');
    i18n.setSourceLocale('en');
    return i18n;
  };
  /** The served adapter's shape (`FileI18nAdapter`): the declared fallback, read back by `getFallbackLocale()`. */
  const served = (declared: { sourceLocale?: string }) => {
    const i18n = makeI18n();
    i18n.setDefaultLocale('zh-CN');
    i18n.setFallbackLocale('zh-CN');
    if (declared.sourceLocale) i18n.setSourceLocale(declared.sourceLocale);
    return Object.assign(i18n, { getFallbackLocale: () => 'zh-CN' });
  };

  /** {@link getObjectDef} as the engine serves a package's object: with the package that owns it. */
  const ownedDef: typeof getObjectDef = (name) => {
    const def = getObjectDef(name);
    return def && { ...def, _packageId: 'com.acme.crm' };
  };

  it('an en reader names the object, the fields and the option as authored', () => {
    const i18n = declaredMemory();
    // The defect's precondition, read at the same service: `t()` falls to the zh-CN rows.
    expect(i18n.t('objects.biz_deal.label', 'en')).toBe('商机');
    expect(i18n.t('objects.biz_deal.fields.stage.options.won', 'en')).toBe('赢单');
    const en = readerSummaryLocale(i18n, 'en', getObjectDef)!;
    expect(composeActivitySummary(CREATED, en)).toBe('Created Deal "Acme"');
    expect(composeActivitySummary(NAMED, en)).toBe('Updated Deal "Acme": Amount, Owner, and 2 more');
    expect(composeActivitySummary(CHANGES, en)).toBe('Stage: ∅ → Won; Owner: 张伟 → Ana');
  });

  it('the same, through a service that declares its fallback chain', () => {
    const en = readerSummaryLocale(served({ sourceLocale: 'en' }), 'en', getObjectDef)!;
    expect(composeActivitySummary(CREATED, en)).toBe('Created Deal "Acme"');
    expect(composeActivitySummary(CHANGES, en)).toBe('Stage: ∅ → Won; Owner: 张伟 → Ana');
  });

  it('CONTROL: a zh-CN reader still reads the zh-CN labels', () => {
    const zhReader = readerSummaryLocale(declaredMemory(), 'zh-CN', getObjectDef)!;
    expect(composeActivitySummary(CREATED, zhReader)).toBe('创建了 商机 "Acme"');
    expect(composeActivitySummary(CHANGES, zhReader)).toBe('阶段: ∅ → 赢单; Owner: 张伟 → Ana');
  });

  it('CONTROL: with no sourceLocale declared, an en reader walks the declared fallback to the zh-CN labels', () => {
    const i18n = served({});
    i18n.setPackageSourceLocale('com.acme.crm', 'zh-CN');
    const en = readerSummaryLocale(i18n, 'en', ownedDef)!;
    expect(composeActivitySummary(CREATED, en)).toBe('Created 商机 "Acme"');
    expect(composeActivitySummary(CHANGES, en)).toBe('阶段: ∅ → 赢单; Owner: 张伟 → Ana');
  });

  it('[#43800] an object whose package declares no source language reads as authored, whatever the deployment falls back to', () => {
    const en = readerSummaryLocale(served({}), 'en', ownedDef)!;
    expect(composeActivitySummary(CREATED, en)).toBe('Created Deal "Acme"');
    expect(composeActivitySummary(CHANGES, en)).toBe('Stage: ∅ → Won; Owner: 张伟 → Ana');
    const zhReader = readerSummaryLocale(served({}), 'zh-CN', ownedDef)!;
    expect(composeActivitySummary(CREATED, zhReader)).toBe('创建了 商机 "Acme"');
  });

  it('reads no label through t(): a service that cannot hand its translations over keeps the authored labels', () => {
    const i18n = makeI18n();
    const tOnly = { t: i18n.t.bind(i18n), getLocales: i18n.getLocales.bind(i18n) };
    const zhReader = readerSummaryLocale(tOnly, 'zh-CN', getObjectDef)!;
    expect(composeActivitySummary(CREATED, zhReader)).toBe('创建了 Deal "Acme"');
  });

  it('a service whose translations throw keeps the authored labels, never a failed read', () => {
    const i18n = makeI18n();
    const throwing = {
      t: i18n.t.bind(i18n),
      getLocales: i18n.getLocales.bind(i18n),
      getTranslations: () => { throw new Error('translations exploded'); },
    };
    expect(composeActivitySummary(CREATED, readerSummaryLocale(throwing, 'zh-CN', getObjectDef)!)).toBe('创建了 Deal "Acme"');
  });
});

/**
 * [#35384] A renamed packaged object is named by its rename in a reader's
 * activity summary, as `/meta` names it: the reader's object definition is
 * translated with the object's packaged base as `packagedBase` (ADR-0029
 * D9.2a), read off the engine's registry (`getPackagedObjectBase`, the body
 * the metadata protocol's accessor reads). The bundle's
 * `objects.biz_deal.label` translates the PACKAGED label, so it says nothing
 * about the rename, in any locale.
 *
 * Driven through the installed `sys_activity` middleware over the real
 * `SchemaRegistry` — a packaged `Opportunity` a code extension renames
 * `Deal` — so the wiring from the engine to the translator is what is pinned.
 * The oracle is the call `/meta` makes, `translateMetadataDocument('object',
 * served, bundle, { …resolveOptions, packagedBase })`. CONTROLS: the
 * unrenamed object reads the bundle, and the field labels still translate.
 */
describe('[#35384] a renamed packaged object is named by its rename, as /meta names it', () => {
  const PKG = 'com.acme.crm';
  const PAIR = 'com.acme.crm.custom';
  const engineWith = (renamed: boolean) => {
    const registry = new SchemaRegistry({ multiTenant: false });
    registry.logLevel = 'silent';
    registry.registerObject(
      { name: 'biz_deal', label: 'Opportunity', fields: { amount: { name: 'amount', type: 'number', label: 'Amount' } } } as never,
      PKG, undefined, 'own',
    );
    if (renamed) registry.registerObjectExtension({ extend: 'biz_deal', label: 'Deal' } as never, PAIR);
    let middleware: ((ctx: any, next: () => Promise<void>) => Promise<void>) | undefined;
    const engine = {
      registerMiddleware: (fn: typeof middleware) => { middleware = fn; },
      getSchema: (name: string) => registry.getObject(name),
      registry,
    };
    return { engine, registry, read: () => middleware! };
  };
  const i18n = () => {
    const service = createMemoryI18n();
    for (const [locale, data] of Object.entries(AuditTranslations)) service.loadTranslations(locale, data as Record<string, any>);
    service.loadTranslations('zh-CN', { objects: { biz_deal: { label: '商机', fields: { amount: { label: '金额' } } } } });
    service.loadTranslations('en', { objects: { biz_deal: { label: 'Opportunity' } } });
    service.setDefaultLocale('zh-CN');
    service.setFallbackLocale('zh-CN');
    service.setSourceLocale('en');
    return Object.assign(service, { getFallbackLocale: () => 'zh-CN' });
  };
  /** The summary a reader in `locale` is served for one stored code, through the installed middleware. */
  const summaryRead = async (renamed: boolean, locale: string, message: ActivitySummaryMessage): Promise<unknown> => {
    const { engine, read } = engineWith(renamed);
    const service = i18n();
    installActivitySummaryLocale(engine, () => service);
    const ctx: any = { operation: 'find', ast: {}, context: { locale } };
    await read()(ctx, async () => {
      ctx.result = [{ summary: 'stored', metadata: { [ACTIVITY_SUMMARY_MESSAGE_KEY]: message } }];
    });
    return ctx.result[0].summary;
  };
  const created: ActivitySummaryMessage = { key: 'activityCreated', object: 'biz_deal', label: 'Acme' };
  const named: ActivitySummaryMessage = { key: 'activityUpdatedFields', object: 'biz_deal', label: 'Acme', fields: ['amount'], more: 0 };

  it('the fixture: /meta serves the rename in every locale', () => {
    const { registry } = engineWith(true);
    const service = i18n();
    const bundle = Object.fromEntries(service.getLocales().map((code) => [code, service.getTranslations(code)]));
    for (const locale of ['en', 'zh-CN']) {
      expect(translateMetadataDocument('object', registry.getObject('biz_deal'), bundle as never, {
        locale, fallbackChain: ['zh-CN'], defaultLocale: 'en', packagedBase: registry.getPackagedObjectBase('biz_deal'),
      }).label).toBe('Deal');
    }
  });

  it('an en reader reads the rename', async () => {
    expect(await summaryRead(true, 'en', created)).toBe('Created Deal "Acme"');
  });

  it('an en-US reader reads the rename', async () => {
    expect(await summaryRead(true, 'en-US', created)).toBe('Created Deal "Acme"');
  });

  it('a zh-CN reader reads the rename, and the field label still translates', async () => {
    expect(await summaryRead(true, 'zh-CN', created)).toBe('创建了 Deal "Acme"');
    expect(await summaryRead(true, 'zh-CN', named)).toContain('金额');
  });

  it('CONTROL: the unrenamed object reads the bundle', async () => {
    expect(await summaryRead(false, 'zh-CN', created)).toBe('创建了 商机 "Acme"');
    expect(await summaryRead(false, 'en', created)).toBe('Created Opportunity "Acme"');
  });

  it('CONTROL: a registry whose packaged-base read throws is no baseline known, and the read does not throw', async () => {
    let middleware: ((ctx: any, next: () => Promise<void>) => Promise<void>) | undefined;
    const { engine } = engineWith(true);
    const failing = {
      registerMiddleware: (fn: typeof middleware) => { middleware = fn; },
      getSchema: engine.getSchema,
      registry: { getPackagedObjectBase: () => { throw new Error('registry exploded'); } },
    };
    const service = i18n();
    installActivitySummaryLocale(failing, () => service);
    const ctx: any = { operation: 'find', ast: {}, context: { locale: 'zh-CN' } };
    await middleware!(ctx, async () => {
      ctx.result = [{ summary: 'stored', metadata: { [ACTIVITY_SUMMARY_MESSAGE_KEY]: created } }];
    });
    // No baseline known: the catalog applies to the served label, as before the base was read.
    expect(ctx.result[0].summary).toBe('创建了 商机 "Acme"');
  });
});

describe('composeActivitySummary — a fired milestone (#37524)', () => {
  const MILESTONE_DEFS: Record<string, any> = {
    biz_deal: {
      ...DEFS.biz_deal,
      activityMilestones: [{ field: 'stage', value: 'won', summary: 'Deal won: {name} ({stage})' }],
    },
  };
  const WON: ActivitySummaryMessage = {
    key: 'activityMilestone',
    object: 'biz_deal',
    field: 'stage',
    value: 'won',
    tokens: { name: { text: 'Acme' }, stage: { text: 'Won', option: 'won' } },
    names: ['name', 'stage'],
  };
  function milestoneI18n(summary = '赢单：{name}（{stage}）') {
    const i18n = makeI18n();
    i18n.loadTranslations('zh-CN', {
      objects: { biz_deal: { _milestones: { stage: { won: { summary } } } } },
    });
    return i18n;
  }
  const zhLocale = (summary?: string) =>
    readerSummaryLocale(milestoneI18n(summary), 'zh-CN', (n) => MILESTONE_DEFS[n] ?? null)!;

  it('composes the translated template, a select token by the reader\'s option label', () => {
    expect(composeActivitySummary(WON, zhLocale())).toBe('赢单：Acme（赢单）');
  });

  it('[#37635] a token the fired template held whose value was empty renders empty, as in the stored sentence', () => {
    // Written from `Deal won: {name} ({stage}) {note}` with `note` empty: the
    // stored sentence has an empty there too, so the translation may.
    const emptyNote: ActivitySummaryMessage = { ...WON, names: ['name', 'stage', 'note'] };
    expect(composeActivitySummary(emptyNote, zhLocale('赢单：{name}（{stage}）{note}'))).toBe('赢单：Acme（赢单）');
  });

  it('[#37635] red first: a token the template gained after the row was written keeps the stored sentence', () => {
    // The app added `{note}` to the template (and its translation) after this
    // row was written from `Deal won: {name} ({stage})`: the row has no value
    // for it, and its stored sentence is whole, so the reader reads that.
    expect(composeActivitySummary(WON, zhLocale('赢单：{name}（{stage}），备注：{note}'))).toBeUndefined();
  });

  it('[#37635] a token only the translation names keeps the stored sentence', () => {
    expect(composeActivitySummary(WON, zhLocale('赢单：{name}（{stage}）{extra}'))).toBeUndefined();
  });

  it('[#37635] a row written before token names were stored composes only when every token has a value', () => {
    const { names: _names, ...legacy } = WON;
    expect(composeActivitySummary(legacy as ActivitySummaryMessage, zhLocale())).toBe('赢单：Acme（赢单）');
    expect(composeActivitySummary(legacy as ActivitySummaryMessage, zhLocale('赢单：{name}（{stage}）{note}'))).toBeUndefined();
  });

  it('[#37635] answers each milestone once per read: one packaged-base read per object for many rows', () => {
    let packagedReads = 0;
    const packaged = (n: string) => {
      packagedReads += 1;
      return MILESTONE_DEFS[n];
    };
    const locale = readerSummaryLocale(milestoneI18n(), 'zh-CN', (n) => MILESTONE_DEFS[n] ?? null, packaged)!;
    for (let i = 0; i < 5; i++) expect(composeActivitySummary(WON, locale)).toBe('赢单：Acme（赢单）');
    expect(packagedReads).toBe(1);
    // A different milestone of the same object is its own answer, from the same base.
    expect(composeActivitySummary({ ...WON, value: 'lost' }, locale)).toBeUndefined();
    expect(packagedReads).toBe(1);
  });

  it('composes nothing — the stored sentence stands — for a locale with no entry, and on the writer\'s locale', () => {
    const ja = readerSummaryLocale(milestoneI18n(), 'ja-JP', (n) => MILESTONE_DEFS[n] ?? null)!;
    expect(composeActivitySummary(WON, ja)).toBeUndefined();
    const { milestoneSummary: _none, ...writer } = ja;
    expect(composeActivitySummary(WON, writer)).toBeUndefined();
  });

  it('keeps a tenant\'s rewording of a packaged milestone (ADR-0029 D9.2a)', () => {
    const reworded = { biz_deal: { ...MILESTONE_DEFS.biz_deal, activityMilestones: [{ field: 'stage', value: 'won', summary: 'Closed! {name}' }] } };
    const packaged = (n: string) => MILESTONE_DEFS[n];
    const tenant = readerSummaryLocale(milestoneI18n(), 'zh-CN', (n) => (reworded as any)[n] ?? null, packaged)!;
    expect(composeActivitySummary(WON, tenant)).toBeUndefined();
    const untouched = readerSummaryLocale(milestoneI18n(), 'zh-CN', (n) => MILESTONE_DEFS[n] ?? null, packaged)!;
    expect(composeActivitySummary(WON, untouched)).toBe('赢单：Acme（赢单）');
    // An empty served summary is no rewording: the resolver's one predicate
    // reads it as nothing to protect, so the catalog still applies.
    const blank = { biz_deal: { ...MILESTONE_DEFS.biz_deal, activityMilestones: [{ field: 'stage', value: 'won', summary: '' }] } };
    const emptied = readerSummaryLocale(milestoneI18n(), 'zh-CN', (n) => (blank as any)[n] ?? null, packaged)!;
    expect(composeActivitySummary(WON, emptied)).toBe('赢单：Acme（赢单）');
  });

  it('reads the stored code back, and refuses a malformed one', () => {
    expect(readActivitySummaryMessage(WON)).toEqual(WON);
    expect(readActivitySummaryMessage({ ...WON, tokens: { name: 'Acme' } })).toBeNull();
    expect(readActivitySummaryMessage({ ...WON, value: 1 })).toBeNull();
    expect(readActivitySummaryMessage({ ...WON, names: 'name' })).toBeNull();
    expect(readActivitySummaryMessage({ ...WON, names: ['name', 1] })).toBeNull();
    const { names: _names, ...legacy } = WON;
    expect(readActivitySummaryMessage(legacy)).toEqual(legacy);
  });
});
