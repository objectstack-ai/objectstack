import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { PAGE_COMPONENT_COPY_KEYS, FLOW_SCREEN_COPY_KEYS, FLOW_SCREEN_FIELD_COPY_KEYS, FLOW_TERMINAL_MESSAGE_KEYS, flowRefusalMessageKey, flowScreenCopyKey, flowTerminalMessageKey } from './i18n-resolver';
import { TEXT_SLOT_TEMPLATE_REFUSAL } from '../automation/flow-text-slot-template';
import { FlowSchema } from '../automation/flow.zod';
import { ScreenConfigSchema, ScreenFieldConfigSchema } from '../automation/builtin-node-config.zod';
import { ALL_CONVERSIONS } from '../conversions/registry';
import { applyConversionsToStoredItem } from '../conversions/stored';
import { SeedSchema } from '../data/seed.zod';
import { SeedLoaderConfigSchema } from '../data/seed-loader.zod';
import {
  TranslationDataSchema,
  TranslationBundleSchema,
  PlatformTranslationDataSchema,
  PlatformTranslationBundleSchema,
  ServedTranslationDataSchema,
  defineTranslationBundle,
  LocaleSchema,
  FieldTranslationSchema,
  ObjectTranslationDataSchema,
  TranslationConfigSchema,
  TranslationItemSchema,
  defineTranslation,
  TranslationDiffStatusSchema,
  TranslationDiffItemSchema,
  TranslationCoverageResultSchema,
  CoverageBreakdownEntrySchema,
  type TranslationBundle,
  type ObjectTranslationData,
  type TranslationConfig,
  type TranslationItem,
  type TranslationDiffItem,
  type TranslationCoverageResult,
  type CoverageBreakdownEntry,
} from './translation.zod';

describe('LocaleSchema', () => {
  it('should accept valid locale strings', () => {
    const validLocales = ['en-US', 'zh-CN', 'es-ES', 'fr-FR', 'de-DE', 'ja-JP'];

    validLocales.forEach(locale => {
      expect(() => LocaleSchema.parse(locale)).not.toThrow();
    });
  });

  it('should accept simple language codes', () => {
    const locales = ['en', 'zh', 'es', 'fr', 'de'];

    locales.forEach(locale => {
      expect(() => LocaleSchema.parse(locale)).not.toThrow();
    });
  });

  it.each(['en', 'zh-CN', 'zh-Hans-CN', 'es-419', 'yue-HK', 'zh-cn'])('accepts the tag %j (case is corrected, never refused)', (locale) => {
    expect(LocaleSchema.safeParse(locale).success).toBe(true);
  });

  // #25822: each of these saved green and was stored under a locale no session
  // ever asks for, so its strings never rendered.
  // #26463: a single-word language name passed the first 2–8 letter primary
  // subtag; the subtag is now the 2–3 letters real tags start with.
  it.each([
    'zh_CN', 'zh-CN ', ' en', 'zh CN', 'Chinese (Simplified)', 'not a locale!!', '', '-CN', '1zh', 'zh-Hansumlaut',
    'Chinese', 'English', 'Japanese', 'chinese-CN', 'null',
  ])(
    'refuses %j as a regex-format issue that names the release',
    (locale) => {
      const result = LocaleSchema.safeParse(locale);
      expect(result.success).toBe(false);
      const issue = result.error!.issues[0]!;
      expect(issue.code).toBe('invalid_format');
      expect(issue.message).toMatch(/^must be a BCP-47 language tag/);
      expect(issue.message).toContain('@objectstack/spec 18');
    },
  );

  it('refuses a non-tag locale at both translation doors and on the bundle key', () => {
    // The item door: `PUT /api/v1/meta/translation/:name` and `defineTranslation`.
    const item = TranslationItemSchema.safeParse({ name: 'qa_bad_locale', locale: 'not a locale!!', messages: { x: 'y' } });
    expect(item.success).toBe(false);
    expect(item.error!.issues.map((i) => i.path.join('.'))).toEqual(['locale']);
    expect(() => defineTranslation({ name: 'zh_cn', locale: 'zh_CN', messages: { x: 'y' } })).toThrow(/BCP-47 language tag/);
    // The card's reproduction: a single-word language name at the item door.
    const named = TranslationItemSchema.safeParse({ name: 'qa_bad_locale', locale: 'Chinese', objects: { t: { label: 'x' } } });
    expect(named.success).toBe(false);
    expect(named.error!.issues.map((i) => [i.path.join('.'), i.code])).toEqual([['locale', 'invalid_format']]);

    // The bundle door: the map key itself (`defineTranslationBundle`, `stack.translations`).
    const bundle = TranslationBundleSchema.safeParse({ zh_CN: { messages: { x: 'y' } } });
    expect(bundle.success).toBe(false);
    expect(bundle.error!.issues[0]!.code).toBe('invalid_key');
    expect(bundle.error!.issues[0]!.path).toEqual(['zh_CN']);
    expect(PlatformTranslationBundleSchema.safeParse({ 'en ': { messages: { x: 'y' } } }).success).toBe(false);
    expect(() => defineTranslationBundle({ zh_CN: { messages: { x: 'y' } } })).toThrow();
    expect(TranslationBundleSchema.safeParse({ Chinese: { messages: { x: 'y' } } }).success).toBe(false);

    // The stack's i18n configuration.
    const config = TranslationConfigSchema.safeParse({ defaultLocale: 'en', supportedLocales: ['en', 'zh_CN'] });
    expect(config.success).toBe(false);
    expect(config.error!.issues.map((i) => i.path.join('.'))).toEqual(['supportedLocales.1']);
  });

  // The refusal names `os migrate meta` for the spellings the conversion edits,
  // and leaves the rest to the author. Both halves are read from the conversion.
  it.each([
    ['zh_CN', 'zh-CN'],
    [' zh_Hans_CN ', 'zh-Hans-CN'],
    ['zh-CN ', 'zh-CN'],
    ['Chinese', undefined],
    ['Chinese (Simplified)', undefined],
  ])('the refusal of %j names the upgrade command, whose edit writes %j', (locale, written) => {
    const result = LocaleSchema.safeParse(locale);
    expect(result.error!.issues.map((i) => i.code)).toEqual(['invalid_format']);
    const text = result.error!.issues[0]!.message;
    expect(text).toContain('Run `os migrate meta --from 18.1` to list the mechanical edits for the underscore and surrounding-space cases in translations, in ');
    expect(text).toContain('and in the `locale` of a seed dataset; `--write` applies the ones it can prove, and you write the rest, such as a language name, by hand.');

    const conversion = ALL_CONVERSIONS.find((c) => c.id === 'translation-locale-tag-canonicalized')!;
    const edits: unknown[] = [];
    const todos: string[] = [];
    const out = conversion.apply(
      { translations: [{ name: 'qa_locale', locale, messages: { x: 'y' } }] },
      (n) => edits.push(n.to),
      { reportTodo: (t) => todos.push(t.path) },
    );
    expect(edits).toEqual(written === undefined ? [] : [JSON.stringify(written)]);
    expect(todos).toEqual(written === undefined ? ['translations[0].locale'] : []);
    expect(out.translations).toEqual([{ name: 'qa_locale', locale: written ?? locale, messages: { x: 'y' } }]);

    // The seed half of the sentence, read from the same conversion.
    const seeded: string[] = [];
    const seeds = conversion.apply(
      { data: [{ object: 'qa_plan', locale: [locale], records: [] }] },
      (n) => seeded.push(n.path),
      { reportTodo: () => {} },
    );
    expect(seeded).toEqual(written === undefined ? [] : ['data[0].locale[0]']);
    expect(seeds.data).toEqual([{ object: 'qa_plan', locale: [written ?? locale], records: [] }]);
  });

  it('the refusal names the `i18n` keys the conversion edits, and no other', () => {
    const text = LocaleSchema.safeParse('zh_CN').error!.issues[0]!.message;
    const conversion = ALL_CONVERSIONS.find((c) => c.id === 'translation-locale-tag-canonicalized')!;
    const paths: string[] = [];
    conversion.apply(
      { i18n: { defaultLocale: 'zh_CN', fallbackLocale: 'zh_CN', supportedLocales: ['zh_CN'], sourceLocale: 'zh_CN' } },
      (n) => paths.push(n.path),
    );
    const edited = paths.map((p) => p.replace(/\[\d+\]$/, ''));
    expect(edited).toEqual(['i18n.defaultLocale', 'i18n.fallbackLocale', 'i18n.supportedLocales']);
    expect([...text.matchAll(/`(i18n\.\w+)`/g)].map((m) => m[1])).toEqual(edited);
  });

  it('data at rest: the conversion reports what it cannot rewrite instead of guessing', () => {
    const conversion = ALL_CONVERSIONS.find((c) => c.id === 'translation-locale-tag-canonicalized')!;
    const todos: { path: string; from: string }[] = [];
    const notices: { path: string }[] = [];
    const stack = {
      translations: [
        { name: 'qa_bad_locale', locale: 'not a locale!!', messages: { x: 'y' } },
        // `zh_CN` means `zh-CN`, which the entry already holds with other strings.
        { zh_CN: { messages: { x: 'a' } }, 'zh-CN': { messages: { x: 'b' } } },
        // An identical twin is merged: nothing is lost.
        { ja_JP: { messages: { x: 'c' } }, 'ja-JP': { messages: { x: 'c' } } },
      ],
    };
    const out = conversion.apply(stack, (n) => notices.push(n), { reportTodo: (t) => todos.push(t) });
    expect(todos.map((t) => t.path)).toEqual(['translations[0].locale', 'translations[1].zh_CN']);
    expect(notices.map((n) => n.path)).toEqual(['translations[2].ja_JP']);
    expect(out.translations).toEqual([
      stack.translations[0],
      stack.translations[1],
      { 'ja-JP': { messages: { x: 'c' } } },
    ]);
  });
});

// #28993: a translation saved under `zh-cn` answered 200 and never reached a
// `zh-CN` session, because a resolver answers one locale, exact match first,
// and the stock `zh-CN` bundle won. The parse now corrects a tag's case.
describe('LocaleSchema corrects a tag to its BCP-47 case (#28993)', () => {
  it.each([
    ['zh-cn', 'zh-CN'],
    ['ZH-CN', 'zh-CN'],
    ['zh-hans-cn', 'zh-Hans-CN'],
    ['ZH-HANS-cn', 'zh-Hans-CN'],
    ['EN', 'en'],
    ['en-us', 'en-US'],
    ['yue-hk', 'yue-HK'],
    ['sr-LATN-rs', 'sr-Latn-RS'],
    ['es-419', 'es-419'],
    ['de-1996', 'de-1996'],
    // Every subtag after a singleton is lower case (RFC 5646 §2.1.1).
    ['en-US-u-CA-Gregory', 'en-US-u-ca-gregory'],
    ['en-x-US', 'en-x-us'],
  ])('%j parses to %j', (input, canonical) => {
    expect(LocaleSchema.parse(input)).toBe(canonical);
  });

  it.each(['en', 'zh-CN', 'zh-Hans-CN', 'es-419', 'pt-BR', 'en-US-u-ca-gregory'])('a canonical tag %j is returned unchanged', (locale) => {
    expect(LocaleSchema.parse(locale)).toBe(locale);
  });

  it('folds case only: no legacy-subtag replacement, and no throw on a tag the shape accepts', () => {
    // `Intl.getCanonicalLocales` answers `he`, `fil` and `zh` for these, which
    // would move a translation to a locale its author never named.
    expect(LocaleSchema.parse('iw')).toBe('iw');
    expect(LocaleSchema.parse('TL')).toBe('tl');
    expect(LocaleSchema.parse('cmn-cn')).toBe('cmn-CN');
    // ...and throws on this one, which the shape accepts.
    expect(LocaleSchema.parse('zh-hans-hans')).toBe('zh-Hans-Hans');
  });

  it('every reader of LocaleSchema sees the canonical spelling', () => {
    // The item door: `defineTranslation` and the metadata save door's parse.
    expect(TranslationItemSchema.parse({ name: 'zh_cn', locale: 'zh-cn', messages: { x: 'y' } }).locale).toBe('zh-CN');
    expect(defineTranslation({ name: 'zh_cn', locale: 'ZH-cn', messages: { x: 'y' } }).locale).toBe('zh-CN');
    // The stack's i18n configuration.
    expect(TranslationConfigSchema.parse({ defaultLocale: 'EN', supportedLocales: ['en', 'zh-cn'], fallbackLocale: 'en-us' }))
      .toEqual({ defaultLocale: 'en', supportedLocales: ['en', 'zh-CN'], fallbackLocale: 'en-US' });
    // A seed dataset's locale scope and the seed loader's own locale.
    expect(SeedSchema.parse({ object: 'crm_lead', locale: ['zh-cn'], records: [] }).locale).toEqual(['zh-CN']);
    expect(SeedLoaderConfigSchema.parse({ locale: 'zh-cn' }).locale).toBe('zh-CN');
  });

  it('a bundle\'s locale keys are folded, in authored order, values untouched', () => {
    const data = { messages: { commonSave: '保存' } };
    const parsed = TranslationBundleSchema.parse({ 'zh-cn': data, en: { messages: { commonSave: 'Save' } } });
    expect(Object.keys(parsed)).toEqual(['zh-CN', 'en']);
    expect(parsed['zh-CN']).toEqual(data);
    expect(Object.keys(defineTranslationBundle({ 'ja-jp': data }))).toEqual(['ja-JP']);
    expect(Object.keys(PlatformTranslationBundleSchema.parse({ 'zh-hans-cn': data }))).toEqual(['zh-Hans-CN']);
  });

  it.each([
    ['TranslationBundleSchema', TranslationBundleSchema],
    ['PlatformTranslationBundleSchema', PlatformTranslationBundleSchema],
  ] as const)('%s refuses two keys that fold to one tag, naming both, instead of dropping one', (_name, schema) => {
    const result = schema.safeParse({
      'zh-cn': { messages: { commonSave: '保存(lower)' } },
      'zh-CN': { messages: { commonSave: '保存' } },
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => [i.code, i.path.join('.')])).toEqual([['custom', 'zh-CN']]);
    const message = result.error!.issues[0]!.message;
    expect(message).toContain('`zh-cn`');
    expect(message).toContain('`zh-CN`');
  });

  it('CONTROL: distinct tags in one bundle, and one tag across two bundles, are both accepted', () => {
    // Distinct after the fold: nothing collides.
    const bundle = { 'zh-CN': { messages: { x: 'a' } }, 'zh-TW': { messages: { x: 'b' } }, 'zh-hans-cn': { messages: { x: 'c' } } };
    expect(Object.keys(TranslationBundleSchema.parse(bundle))).toEqual(['zh-CN', 'zh-TW', 'zh-Hans-CN']);
    // Two bundles of `stack.translations` are separate records; the runtime
    // deep-merges them per locale, so `zh-cn` in one and `zh-CN` in the other
    // is not a collision, it is one locale.
    expect(TranslationBundleSchema.safeParse({ 'zh-cn': { messages: { x: 'a' } } }).success).toBe(true);
    expect(TranslationBundleSchema.safeParse({ 'zh-CN': { messages: { x: 'b' } } }).success).toBe(true);
  });

  it('data at rest: a stored row under `zh-cn` is read back as `zh-CN` by the stored-row seam', () => {
    // `applyConversionsToStoredItem` is what every rehydration seam replays,
    // the runtime-authored translation sync included, before it keys the row
    // by its locale. The save door stores the authored body, so this is the
    // seam that carries the fold to a stored row.
    const row = { name: 'zh_cn', locale: 'zh-cn', objects: { project: { label: '项目(lower)' } } };
    expect(applyConversionsToStoredItem('translation', row)).toEqual({ ...row, locale: 'zh-CN' });
    // Canonical rows come back untouched: the pass is idempotent.
    const canonical = { name: 'zh_cn', locale: 'zh-CN', messages: { x: 'y' } };
    expect(applyConversionsToStoredItem('translation', canonical)).toEqual(canonical);
    // An underscore spelling is made a tag by the entry before and folded by
    // the case entry after it: the order is what takes `zh_cn` to `zh-CN`.
    const underscored = { name: 'zh_cn', locale: 'zh_cn', messages: { x: 'y' } };
    expect(applyConversionsToStoredItem('translation', underscored)).toEqual({ ...underscored, locale: 'zh-CN' });
  });

  it('data at rest: the case entry reports a case collision instead of guessing, and merges an identical twin', () => {
    const conversion = ALL_CONVERSIONS.find((c) => c.id === 'translation-locale-tag-case-folded')!;
    expect(conversion.retiredAfter).toBe('18.2.0');
    const todos: { path: string }[] = [];
    const notices: { path: string }[] = [];
    const stack = {
      translations: [
        // `zh-cn` is `zh-CN` in another case, which the entry already holds with other strings.
        { 'zh-cn': { messages: { x: 'a' } }, 'zh-CN': { messages: { x: 'b' } } },
        // An identical twin is merged: nothing is lost.
        { 'ja-jp': { messages: { x: 'c' } }, 'ja-JP': { messages: { x: 'c' } } },
      ],
    };
    const out = conversion.apply(stack, (n) => notices.push(n), { reportTodo: (t) => todos.push(t) });
    expect(todos.map((t) => t.path)).toEqual(['translations[0].zh-cn']);
    expect(notices.map((n) => n.path)).toEqual(['translations[1].ja-jp']);
    expect(out.translations).toEqual([stack.translations[0], { 'ja-JP': { messages: { x: 'c' } } }]);
  });
});

describe('TranslationDataSchema', () => {
  it('should accept empty translation data', () => {
    const data = TranslationDataSchema.parse({});

    expect(data).toBeDefined();
  });

  it('should accept object translations', () => {
    const data = TranslationDataSchema.parse({
      objects: {
        account: {
          label: 'Account',
          pluralLabel: 'Accounts',
        },
      },
    });

    expect(data.objects?.account.label).toBe('Account');
  });

  it('should accept field translations', () => {
    const data = TranslationDataSchema.parse({
      objects: {
        account: {
          label: 'Account',
          fields: {
            name: {
              label: 'Account Name',
              help: 'Enter the name of the account',
            },
            status: {
              label: 'Status',
              options: {
                active: 'Active',
                inactive: 'Inactive',
              },
            },
          },
        },
      },
    });

    expect(data.objects?.account.fields?.name.label).toBe('Account Name');
    expect(data.objects?.account.fields?.status.options?.active).toBe('Active');
  });

  it('should accept app translations', () => {
    const data = TranslationDataSchema.parse({
      apps: {
        sales: {
          label: 'Sales',
          description: 'Manage your sales pipeline',
        },
      },
    });

    expect(data.apps?.sales.label).toBe('Sales');
  });

  it('should accept message translations', () => {
    const data = TranslationDataSchema.parse({
      messages: {
        'common.save': 'Save',
        'common.cancel': 'Cancel',
        'error.required': 'This field is required',
      },
    });

    expect(data.messages?.['common.save']).toBe('Save');
  });

  it('should accept complete translation data', () => {
    const data = TranslationDataSchema.parse({
      objects: {
        account: {
          label: 'Account',
          pluralLabel: 'Accounts',
          fields: {
            name: {
              label: 'Name',
            },
          },
        },
      },
      apps: {
        sales: {
          label: 'Sales',
        },
      },
      messages: {
        'common.save': 'Save',
      },
    });

    expect(data.objects).toBeDefined();
    expect(data.apps).toBeDefined();
    expect(data.messages).toBeDefined();
  });
});

describe('TranslationBundleSchema', () => {
  it('should accept valid translation bundle', () => {
    const bundle: TranslationBundle = {
      'en-US': {
        objects: {
          account: {
            label: 'Account',
            pluralLabel: 'Accounts',
          },
        },
      },
    };

    expect(() => TranslationBundleSchema.parse(bundle)).not.toThrow();
  });

  it('should accept multi-language bundle', () => {
    const bundle = TranslationBundleSchema.parse({
      'en-US': {
        objects: {
          account: {
            label: 'Account',
          },
        },
        messages: {
          'common.save': 'Save',
        },
      },
      'zh-CN': {
        objects: {
          account: {
            label: '客户',
          },
        },
        messages: {
          'common.save': '保存',
        },
      },
    });

    expect(bundle['en-US'].objects?.account.label).toBe('Account');
    expect(bundle['zh-CN'].objects?.account.label).toBe('客户');
  });

  it('should handle English translations', () => {
    const bundle = TranslationBundleSchema.parse({
      'en-US': {
        objects: {
          account: {
            label: 'Account',
            pluralLabel: 'Accounts',
            fields: {
              name: {
                label: 'Account Name',
                help: 'The name of the account',
              },
              type: {
                label: 'Type',
                options: {
                  customer: 'Customer',
                  partner: 'Partner',
                  vendor: 'Vendor',
                },
              },
            },
          },
        },
        apps: {
          sales: {
            label: 'Sales',
            description: 'Manage your sales pipeline',
          },
        },
        messages: {
          'common.save': 'Save',
          'common.cancel': 'Cancel',
          'common.delete': 'Delete',
        },
      },
    });

    expect(bundle['en-US'].objects?.account.label).toBe('Account');
  });

  it('should handle Chinese translations', () => {
    const bundle = TranslationBundleSchema.parse({
      'zh-CN': {
        objects: {
          account: {
            label: '客户',
            pluralLabel: '客户',
            fields: {
              name: {
                label: '客户名称',
                help: '输入客户名称',
              },
            },
          },
        },
        messages: {
          'common.save': '保存',
          'common.cancel': '取消',
        },
      },
    });

    expect(bundle['zh-CN'].objects?.account.label).toBe('客户');
  });

  it('should handle Spanish translations', () => {
    const bundle = TranslationBundleSchema.parse({
      'es-ES': {
        objects: {
          account: {
            label: 'Cuenta',
            pluralLabel: 'Cuentas',
          },
        },
        messages: {
          'common.save': 'Guardar',
          'common.cancel': 'Cancelar',
        },
      },
    });

    expect(bundle['es-ES'].objects?.account.label).toBe('Cuenta');
  });

  it('should handle field option translations', () => {
    const bundle = TranslationBundleSchema.parse({
      'en-US': {
        objects: {
          opportunity: {
            label: 'Opportunity',
            fields: {
              stage: {
                label: 'Stage',
                options: {
                  prospecting: 'Prospecting',
                  qualification: 'Qualification',
                  proposal: 'Proposal',
                  closed_won: 'Closed Won',
                  closed_lost: 'Closed Lost',
                },
              },
            },
          },
        },
      },
      'zh-CN': {
        objects: {
          opportunity: {
            label: '商机',
            fields: {
              stage: {
                label: '阶段',
                options: {
                  prospecting: '寻找客户',
                  qualification: '资格审查',
                  proposal: '提案',
                  closed_won: '成交',
                  closed_lost: '失败',
                },
              },
            },
          },
        },
      },
    });

    expect(bundle['en-US'].objects?.opportunity.fields?.stage.options?.prospecting).toBe('Prospecting');
    expect(bundle['zh-CN'].objects?.opportunity.fields?.stage.options?.prospecting).toBe('寻找客户');
  });

  it('should handle app menu translations', () => {
    const bundle = TranslationBundleSchema.parse({
      'en-US': {
        apps: {
          sales: {
            label: 'Sales',
            description: 'Manage your sales pipeline and opportunities',
          },
          service: {
            label: 'Service',
            description: 'Handle customer support cases',
          },
        },
      },
      'fr-FR': {
        apps: {
          sales: {
            label: 'Ventes',
            description: 'Gérez votre pipeline de ventes',
          },
          service: {
            label: 'Service',
            description: 'Gérez les cas de support client',
          },
        },
      },
    });

    expect(bundle['en-US'].apps?.sales.label).toBe('Sales');
    expect(bundle['fr-FR'].apps?.sales.label).toBe('Ventes');
  });

  it('should handle UI message translations', () => {
    const bundle = TranslationBundleSchema.parse({
      'en-US': {
        messages: {
          'error.required': 'This field is required',
          'error.invalid_email': 'Invalid email address',
          'success.saved': 'Successfully saved',
          'confirm.delete': 'Are you sure you want to delete this record?',
        },
      },
      'de-DE': {
        messages: {
          'error.required': 'Dieses Feld ist erforderlich',
          'error.invalid_email': 'Ungültige E-Mail-Adresse',
          'success.saved': 'Erfolgreich gespeichert',
          'confirm.delete': 'Möchten Sie diesen Datensatz wirklich löschen?',
        },
      },
    });

    expect(bundle['en-US'].messages?.['error.required']).toBe('This field is required');
    expect(bundle['de-DE'].messages?.['error.required']).toBe('Dieses Feld ist erforderlich');
  });

  it('should accept empty locale data', () => {
    const bundle = TranslationBundleSchema.parse({
      'en-US': {},
      'zh-CN': {},
    });

    expect(bundle['en-US']).toBeDefined();
    expect(bundle['zh-CN']).toBeDefined();
  });

  it('should handle partial translations', () => {
    const bundle = TranslationBundleSchema.parse({
      'en-US': {
        objects: {
          account: {
            label: 'Account',
          },
        },
        messages: {
          'common.save': 'Save',
        },
      },
      'zh-CN': {
        objects: {
          account: {
            label: '客户',
          },
        },
        // messages not translated yet
      },
    });

    expect(bundle['zh-CN'].objects?.account.label).toBe('客户');
    expect(bundle['zh-CN'].messages).toBeUndefined();
  });
});

// ============================================================================
// Translation validationMessages — RETIRED in 17.0.0 (#4667)
// ============================================================================
//
// This block used to assert the group parsed at both doors. It was never read
// by any resolver, so a translated rule message was stored and never shown;
// the rejection now lives in the "retired translation.validationMessages"
// describe at the bottom of this file. Validation messages are authored on the
// rule itself (`object.validations[].message`).

// ============================================================================
// FieldTranslationSchema
// ============================================================================

describe('FieldTranslationSchema', () => {
  it('should accept label only', () => {
    const result = FieldTranslationSchema.parse({ label: 'Account Name' });
    expect(result.label).toBe('Account Name');
    expect(result.help).toBeUndefined();
    expect(result.options).toBeUndefined();
  });

  it('should accept label with help text', () => {
    const result = FieldTranslationSchema.parse({
      label: 'Industry',
      help: 'Select the primary industry',
    });
    expect(result.help).toBe('Select the primary industry');
  });

  it('should accept field with options', () => {
    const result = FieldTranslationSchema.parse({
      label: 'Status',
      options: { active: 'Active', inactive: 'Inactive' },
    });
    expect(result.options?.active).toBe('Active');
  });

  it('should accept empty object', () => {
    const result = FieldTranslationSchema.parse({});
    expect(result).toBeDefined();
  });

  it('should accept field with placeholder', () => {
    const result = FieldTranslationSchema.parse({
      label: 'Email',
      placeholder: 'Enter your email address',
    });
    expect(result.placeholder).toBe('Enter your email address');
  });

  it('should accept field with all properties including placeholder', () => {
    const result = FieldTranslationSchema.parse({
      label: '邮箱',
      help: '输入您的电子邮箱地址',
      placeholder: '例如：user@example.com',
      options: { work: '工作邮箱', personal: '个人邮箱' },
    });
    expect(result.label).toBe('邮箱');
    expect(result.placeholder).toBe('例如：user@example.com');
  });
});

// ============================================================================
// ObjectTranslationDataSchema — per-object file validation
// ============================================================================

describe('ObjectTranslationDataSchema', () => {
  it('should accept minimal object translation', () => {
    const data: ObjectTranslationData = {
      label: 'Account',
    };
    const result = ObjectTranslationDataSchema.parse(data);
    expect(result.label).toBe('Account');
    expect(result.pluralLabel).toBeUndefined();
    expect(result.fields).toBeUndefined();
  });

  it('should accept full object translation (en/account.json)', () => {
    const data = ObjectTranslationDataSchema.parse({
      label: 'Account',
      pluralLabel: 'Accounts',
      fields: {
        name: { label: 'Account Name', help: 'Legal name of the company' },
        type: {
          label: 'Type',
          options: { customer: 'Customer', partner: 'Partner', vendor: 'Vendor' },
        },
        industry: { label: 'Industry' },
      },
    });
    expect(data.label).toBe('Account');
    expect(data.pluralLabel).toBe('Accounts');
    expect(data.fields?.name.label).toBe('Account Name');
    expect(data.fields?.type.options?.customer).toBe('Customer');
  });

  it('should accept Chinese object translation (zh-CN/account.json)', () => {
    const data = ObjectTranslationDataSchema.parse({
      label: '客户',
      pluralLabel: '客户',
      fields: {
        name: { label: '客户名称', help: '公司或组织的法定名称' },
        type: {
          label: '类型',
          options: { customer: '正式客户', partner: '合作伙伴' },
        },
      },
    });
    expect(data.label).toBe('客户');
    expect(data.fields?.name.help).toBe('公司或组织的法定名称');
  });

  it('should accept a partial object translation with no label', () => {
    // Partial translation is the normal state — see the schema's note on why
    // `label` is optional.
    const data = ObjectTranslationDataSchema.parse({
      fields: { name: { label: 'Account Name' } },
    });
    expect(data.label).toBeUndefined();
    expect(data.fields?.name.label).toBe('Account Name');
  });

  it('should compose into TranslationDataSchema via objects record', () => {
    const localeData = TranslationDataSchema.parse({
      objects: {
        account: { label: 'Account', pluralLabel: 'Accounts' },
        contact: { label: 'Contact' },
      },
    });
    expect(localeData.objects?.account.label).toBe('Account');
    expect(localeData.objects?.contact.label).toBe('Contact');
  });
});

// ============================================================================
// TranslationConfigSchema
// ============================================================================

describe('TranslationConfigSchema', () => {
  it('should accept minimal config', () => {
    const config: TranslationConfig = TranslationConfigSchema.parse({
      defaultLocale: 'en',
      supportedLocales: ['en'],
    });
    expect(config.defaultLocale).toBe('en');
    expect(config.supportedLocales).toEqual(['en']);
    expect(config.fallbackLocale).toBeUndefined();
  });

  it('should accept full multi-language config', () => {
    const config = TranslationConfigSchema.parse({
      defaultLocale: 'en',
      supportedLocales: ['en', 'zh-CN', 'ja-JP', 'es-ES'],
      fallbackLocale: 'en',
    });
    expect(config.supportedLocales).toHaveLength(4);
    expect(config.fallbackLocale).toBe('en');
  });

  it('should reject config without defaultLocale', () => {
    expect(() =>
      TranslationConfigSchema.parse({
        supportedLocales: ['en'],
      }),
    ).toThrow();
  });

  it('should reject config without supportedLocales', () => {
    expect(() =>
      TranslationConfigSchema.parse({
        defaultLocale: 'en',
      }),
    ).toThrow();
  });

  describe('sourceLocale — the language the inline text is written in', () => {
    it('is optional: a config that declares none parses exactly as before', () => {
      const result = TranslationConfigSchema.safeParse({ defaultLocale: 'zh-CN', supportedLocales: ['en', 'zh-CN'] });
      expect(result.success).toBe(true);
      expect(result.data).toEqual({ defaultLocale: 'zh-CN', supportedLocales: ['en', 'zh-CN'] });
      expect(result.data).not.toHaveProperty('sourceLocale');
    });

    it('is accepted beside a different users\' default, and canonicalised like defaultLocale', () => {
      const result = TranslationConfigSchema.safeParse({
        defaultLocale: 'zh-CN',
        sourceLocale: 'EN-us',
        supportedLocales: ['zh-CN', 'es-ES'],
      });
      expect(result.success).toBe(true);
      // Same LocaleSchema as defaultLocale, and — like defaultLocale — not
      // required to be one of supportedLocales.
      expect(result.data?.sourceLocale).toBe('en-US');
    });

    it('refuses a value that is not a locale tag, as defaultLocale does', () => {
      const result = TranslationConfigSchema.safeParse({
        defaultLocale: 'zh-CN',
        sourceLocale: 'en_US',
        supportedLocales: ['zh-CN'],
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues.map((i) => i.path.join('.'))).toContain('sourceLocale');
    });

    it.each(['sourceLanguage', 'authoringLocale', 'authoringLanguage'])(
      'answers the near-miss `%s` with sourceLocale',
      (key) => {
        const result = TranslationConfigSchema.safeParse({
          defaultLocale: 'zh-CN',
          supportedLocales: ['zh-CN'],
          [key]: 'en',
        });
        expect(result.success).toBe(false);
        expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message).toContain('sourceLocale');
      },
    );
  });
});

// ============================================================================
// TranslationItemSchema — the runtime-authored `translation` metadata type
// ============================================================================

describe('TranslationItemSchema', () => {
  it('should accept a single-locale item in the runtime `objects.` shape', () => {
    const item: TranslationItem = defineTranslation({
      locale: 'zh-CN',
      objects: {
        account: {
          label: '客户',
          fields: { name: { label: '客户名称' } },
          _views: { all_accounts: { label: '全部客户' } },
          _actions: { merge: { label: '合并客户', confirmText: '确认合并？' } },
        },
      },
      apps: { crm: { label: '客户关系管理' } },
      messages: { 'common.save': '保存' },
    });
    expect(item.locale).toBe('zh-CN');
    expect(item.objects?.account.label).toBe('客户');
    expect(item.objects?.account._actions?.merge.confirmText).toBe('确认合并？');
    expect(item.apps?.crm.label).toBe('客户关系管理');
  });

  it('should require a locale — an unresolvable one is silently skipped at runtime', () => {
    const result = TranslationItemSchema.safeParse({
      objects: { account: { label: '客户' } },
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.some((i) => i.path[0] === 'locale')).toBe(true);
  });

  it('should accept a partial item that translates one field and nothing else', () => {
    const item = TranslationItemSchema.parse({
      locale: 'ja-JP',
      objects: { account: { fields: { name: { label: '取引先名' } } } },
    });
    expect(item.objects?.account.label).toBeUndefined();
    expect(item.objects?.account.fields?.name.label).toBe('取引先名');
  });

  it.each([
    ['o', 'objects.<object_name>'],
    ['app', 'apps.<app_name>'],
    ['nav', 'apps.<app_name>.navigation'],
    ['dashboard', 'dashboards.<dashboard_name>'],
    ['_globalOptions', 'objects.<object_name>.fields.<field_name>.options'],
    ['_meta', "top-level 'locale'"],
    ['namespace', 'omit it'],
  ])('should reject the retired object-first key `%s` with an actionable message', (key, hint) => {
    const result = TranslationItemSchema.safeParse({
      locale: 'zh-CN',
      [key]: { account: { label: '客户' } },
    });
    expect(result.success).toBe(false);
    // The prescriptions used to come from a bespoke `z.preprocess` that scanned
    // for these ten keys; since #4001 they ride the strict unknown-key error as
    // `guidance`, so the issue is `unrecognized_keys` naming the key rather than
    // a custom issue at `path: [key]`. The message is what an author reads, and
    // it still has to carry the destination.
    const issue = result.error?.issues.find((i) => i.code === 'unrecognized_keys');
    expect(issue).toBeDefined();
    expect((issue as { keys?: string[] } | undefined)?.keys).toContain(key);
    expect(issue?.message).toContain(hint);
  });

  it('should not offer `app` → `apps` as a rename — the inner shapes differ', () => {
    // Edit distance 1, so without a `guidance` entry the suggester would call
    // this a typo. It is not: the object-first `app.<object>` and the current
    // `apps.<app_name>` hold different content, so the fix is a rewrite. A
    // guidance entry suppresses the rename, which is the point of having one.
    const result = TranslationItemSchema.safeParse({ locale: 'en', app: { account: { label: 'Account' } } });
    expect(result.success).toBe(false);
    const message = result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message ?? '';
    expect(message).not.toContain('Did you mean');
    expect(message).toContain('apps.<app_name>');
  });

  it('should reject an unknown key the retired-key list never named', () => {
    // What the #3778 guard could not do. It enumerated ten keys someone had
    // thought of; `object` for `objects` was not one of them, and a bundle
    // written that way saved clean and resolved to nothing.
    const result = TranslationItemSchema.safeParse({
      locale: 'zh-CN',
      object: { account: { label: '客户' } },
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
      .toContain('`object` → `objects`');
  });

  it('should round-trip its own identity keys (the Studio create seed sends both)', () => {
    // `metadata-create-seeds.ts` ships `{ name, label, locale, objects }` as the
    // authoritative minimal create shape, and its test asserts every seed is
    // spec-valid — the canonical guard for "designer create shape ≠ spec".
    // That guard could only ever catch a MISSING required key: an extra key the
    // schema did not declare was stripped, so the seed validated while two
    // thirds of it was being thrown away. Closing the shape made it fail, which
    // is the guard finally working in both directions.
    const item = TranslationItemSchema.parse({ name: 'zh-CN', label: '简体中文', locale: 'zh-CN' });
    expect(item.name).toBe('zh-CN');
    expect(item.label).toBe('简体中文');
  });

  it('should declare the ADR-0010 protection envelope', () => {
    // The loader stamps these on every registered type; undeclared, they were
    // dropped on each parse, and `authored-translation-sync` strips them by
    // hand on the read side because the schema could not hold them.
    const item = TranslationItemSchema.parse({
      locale: 'en',
      objects: { account: { label: 'Account' } },
      _packageId: 'com.example.pkg',
      _provenance: 'package',
      _lock: 'no-overlay',
    });
    expect(item._packageId).toBe('com.example.pkg');
    expect(item._lock).toBe('no-overlay');
  });

  it('should reject the retired object-first `o.` shape rather than silently stripping it', () => {
    // The pre-fix failure mode: Zod strips undeclared keys, so an `o.`-shaped
    // item saved cleanly and then resolved to nothing. A save that succeeds
    // must be a save that renders.
    const result = TranslationItemSchema.safeParse({
      locale: 'zh-CN',
      o: { account: { label: '客户' } },
    });
    expect(result.success).toBe(false);
  });

  it('should not leak the retired keys into a parsed item', () => {
    const item = TranslationItemSchema.parse({
      locale: 'en',
      objects: { account: { label: 'Account' } },
    });
    expect(Object.keys(item)).toEqual(expect.arrayContaining(['locale', 'objects']));
    for (const key of ['o', 'app', 'nav', 'dashboard', '_meta', 'namespace']) {
      expect(item).not.toHaveProperty(key);
    }
  });

  it('should not advertise the retired keys in its generated JSON Schema', () => {
    // The JSON Schema is what `/meta/types/:type` hands the Studio editor and
    // any agent authoring metadata — listing a retired key there would teach
    // the shape the refinement then rejects.
    for (const io of ['input', 'output'] as const) {
      const json = z.toJSONSchema(TranslationItemSchema, { io, unrepresentable: 'any' }) as {
        properties?: Record<string, unknown>;
        required?: string[];
      };
      expect(json.required).toContain('locale');
      expect(Object.keys(json.properties ?? {})).toEqual(
        expect.not.arrayContaining(['o', 'app', 'nav', 'dashboard', '_meta', 'namespace']),
      );
      expect(json.properties).toHaveProperty('objects');
    }
  });

  it('should compose into a TranslationBundle entry (item == one bundle locale)', () => {
    const item = TranslationItemSchema.parse({
      locale: 'zh-CN',
      objects: { account: { label: '客户' } },
    });
    const { locale, ...data } = item;
    const bundle = TranslationBundleSchema.parse({ [locale]: data });
    expect(bundle['zh-CN'].objects?.account.label).toBe('客户');
  });
});

// ============================================================================
// Unknown-key strictness across the translation groups (#4001)
// ============================================================================

describe('translation unknown-key strictness', () => {
  // The failure this file is closing is unusually cruel: a translation that
  // resolves to nothing is indistinguishable from a translation nobody wrote.
  // There is no wrong string on screen to notice — just the source language,
  // forever, exactly as if the key were still on the backlog.

  it('rejects a retired key on the file-authored BUNDLE path, which the guard never covered', () => {
    // #3778's `z.preprocess` ran on the item door only. The examples and the
    // platform apps author bundles (`defineTranslationBundle`), and the same
    // ten keys were stripped there in silence. Same asymmetry #4522 found in
    // #1535's object guard: closed at one door, open at the other.
    const result = TranslationBundleSchema.safeParse({
      en: { o: { account: { label: 'Account' } } },
    });
    expect(result.success).toBe(false);
    const message = result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message ?? '';
    expect(message).toContain('objects.<object_name>');
  });

  it.each([
    ['a top-level group', { messsages: { 'common.save': 'Save' } }, 'messages'],
    ['an app translation', { apps: { crm: { label: 'CRM', nagivation: {} } } }, 'navigation'],
    ['a page translation', { pages: { home: { subtitel: 'Welcome' } } }, 'subtitle'],
    ['a dashboard widget', { dashboards: { sales: { widgets: { rev: { titel: 'Revenue' } } } } }, 'title'],
    ['a widget empty state', { dashboards: { sales: { widgets: { rev: { emptyState: { mesage: 'None' } } } } } }, 'message'],
    ['a widget empty-state link', { dashboards: { sales: { widgets: { rev: { emptyState: { link: { lable: 'Go' } } } } } } }, 'label'],
    ['a dashboard global filter', { dashboards: { sales: { globalFilters: { region: { lable: 'Region' } } } } }, 'label'],
    ['a metadata form field', { metadataForms: { object: { fields: { name: { helpTxt: 'x' } } } } }, 'helpText'],
  ])('rejects a typo in %s and names the key it meant', (_what, body, expected) => {
    const result = TranslationDataSchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
      .toContain(`→ \`${expected}\``);
  });

  it.each([
    ['a settings key', { settings: { mail: { keys: { host: { lable: 'Host' } } } } }, 'label'],
  ])('rejects a typo in %s on the PLATFORM face and names the key it meant', (_what, body, expected) => {
    // Same probe as the per-app battery above, moved rather than deleted: the
    // group left the per-app door with #15178, so the per-app schema answers
    // `settings` itself now (the battery two blocks down) and the nested-key
    // suggester can only be exercised where the group still exists.
    const result = PlatformTranslationDataSchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
      .toContain(`\u2192 \`${expected}\``);
  });

  it.each([
    ['object', { objects: { account: { views: {} } } }, '_views'],
    ['object', { objects: { account: { actions: {} } } }, '_actions'],
    ['object', { objects: { account: { sections: {} } } }, '_sections'],
  ])('points the un-prefixed %s group at its `_`-prefixed name', (_what, body, expected) => {
    const result = TranslationDataSchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
      .toContain(`→ \`${expected}\``);
  });

  it('sends `help` on an action param to `helpText`, the spelling that surface uses', () => {
    // `help` is correct on a FIELD translation and on a settings key; on an
    // action param it is `helpText`. Borrowing from a neighbouring surface
    // reads as a real word, not a slip, so edit distance cannot rule on it —
    // this is what the alias tables are for.
    const result = TranslationDataSchema.safeParse({
      globalActions: { export_csv: { params: { format: { help: 'CSV or XLSX' } } } },
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
      .toContain('`help` → `helpText`');
  });

  // ──────────────────────────────────────────────────────────────────────────
  // #16772 — `dashboards.<name>.globalFilters.<key>`, the filter bar's copy
  // ──────────────────────────────────────────────────────────────────────────
  describe('dashboard global-filter copy, addressable from a bundle by filter name', () => {
    const parse = (globalFilters: unknown) =>
      TranslationDataSchema.safeParse({ dashboards: { sales: { label: 'Sales', globalFilters } } });

    it('accepts the key face — `label` and an option value→label map — keyed by filter name', () => {
      const result = parse({
        region: { label: 'Region', options: { emea: 'EMEA', apac: 'APAC' } },
        // A filter keyed by its `field` (no authored `name`), label only.
        category: { label: 'Category' },
        // Options only — a translator may translate the values and keep the
        // authored label.
        status: { options: { '1': 'Active', 'true': 'Yes' } },
      });
      expect(result.success).toBe(true);
      expect(result.success && result.data.dashboards?.sales.globalFilters).toEqual({
        region: { label: 'Region', options: { emea: 'EMEA', apac: 'APAC' } },
        category: { label: 'Category' },
        status: { options: { '1': 'Active', 'true': 'Yes' } },
      });
    });

    it('CONTROL: the group was unaddressable before — the same face on a 17.3-shaped bundle is what the strict object refused', () => {
      // Not a phantom check: the assertion below is the accept side of the
      // widening, and the reject side is the `unrecognized_keys` the group's
      // members still produce for any spelling outside the face.
      const result = parse({ region: { label: 'Region', title: 'Region' } });
      expect(result.success).toBe(false);
      const issue = result.error?.issues.find((i) => i.code === 'unrecognized_keys');
      expect(issue?.message).toContain('this dashboard global-filter translation');
      expect(issue?.message).toContain('`title` → `label`');
    });

    it.each([
      ['choices', 'options'],
      ['values', 'options'],
      ['name', 'label'],
    ])('points the dashboard-document spelling `%s` at `%s`', (alias, expected) => {
      const result = parse({ region: { [alias]: {} } });
      expect(result.success).toBe(false);
      expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
        .toContain(`\`${alias}\` → \`${expected}\``);
    });

    it('points `filters` / `globalFilter` on the dashboard entry at `globalFilters`, as the dashboard schema does', () => {
      for (const alias of ['filters', 'globalFilter']) {
        const result = TranslationDataSchema.safeParse({ dashboards: { sales: { [alias]: {} } } });
        expect(result.success).toBe(false);
        expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
          .toContain(`\`${alias}\` → \`globalFilters\``);
      }
    });

    it('rejects a non-string option label — the map is value → translated label, nothing deeper', () => {
      const result = parse({ region: { options: { emea: { label: 'EMEA' } } } });
      expect(result.success).toBe(false);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // #6080 — `pages.<name>.components.<id>`, the page half of `dashboards.widgets`
  // ──────────────────────────────────────────────────────────────────────────
  describe('page component copy, keyed by component id', () => {
    const parse = (components: unknown) =>
      TranslationDataSchema.safeParse({ pages: { sales_home_page: { label: 'Sales', components } } });

    it('accepts the measured key face, keyed by component id', () => {
      const result = parse({
        quick_create: { title: 'Quick Create' },
        kpi_revenue_won: { label: 'Revenue (Won)' },
        ai_briefing: { title: 'Ask the AI', description: 'Open the panel.' },
        lead_picker: { placeholder: 'Search…', emptyText: 'No records' },
      });
      expect(result.success).toBe(true);
    });

    it('refuses `submitLabel` with the retirement prescription', () => {
      // Flipped, not deleted: until commit d173125fb this case pinned `submitLabel` as
      // an accepted copy key (latterly on a bespoke component type, after
      // #9249 retired `element:form`, its only spec-declared carrier). The
      // maintainer ruled retire over re-anchor, so the same authored shape now
      // pins the rejection — and the rejection must carry the upgrade.
      const result = parse({ new_lead_form: { submitLabel: 'Create' } });
      expect(result.success).toBe(false);
      const message = result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message;
      expect(message).toContain('`submitLabel` was removed in @objectstack/spec 17 (ADR-0049)');
      expect(message).toContain('`submitText`');
    });

    it('refuses the retired `submit` alias spelling with the same story', () => {
      // `submit` was an alias (rejection-path suggestion) pointing at
      // `submitLabel`; with the target retired the alias converts to guidance
      // so the spelling lands on the prescription instead of a dangling
      // rename suggestion.
      const result = parse({ new_lead_form: { submit: 'Create' } });
      expect(result.success).toBe(false);
      const message = result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message;
      expect(message).toContain('`submit` was the alias spelling of `submitLabel`');
    });

    it('stays `.strict()` — an invented key is still refused', () => {
      const result = parse({ quick_create: { tooltip: 'Create a record' } });
      expect(result.success).toBe(false);
      expect(result.error?.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
    });

    it('sends `help` to `description` rather than declaring a key no component has', () => {
      // The issue proposed `help` in this face. No component in
      // `ComponentPropsMap` declares it, so declaring it would parse clean and
      // translate nothing (ADR-0078). It is an alias instead.
      const result = parse({ ai_briefing: { help: 'Open the panel.' } });
      expect(result.success).toBe(false);
      expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
        .toContain('`help` → `description`');
    });

    it('keeps `subtitle` at the page level — one string, one spelling', () => {
      // `page:header` is `subtitle`'s only declarer and is addressed by page
      // name, so a per-component `subtitle` would be a second route to it.
      expect(parse({ some_header: { subtitle: 'Welcome back' } }).success).toBe(false);
      expect(TranslationDataSchema.safeParse({
        pages: { sales_home_page: { subtitle: 'Welcome back' } },
      }).success).toBe(true);
    });

    it('names this surface in the error, not the dashboard widget one', () => {
      const result = parse({ quick_create: { titel: 'Quick Create' } });
      expect(result.error?.issues[0]?.message).toContain('this page component translation');
      expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
        .toContain('→ `title`');
    });

    it('declares exactly the keys the resolver and the extractor act on', () => {
      // `PAGE_COMPONENT_COPY_KEYS` drives both `translatePage`'s overlay and
      // the CLI's skeleton extraction. If this schema declared a key missing
      // from that list the extractor would offer a slot nothing reads; if the
      // list carried one this schema lacks, `.strict()` would reject the very
      // key the extractor just wrote. Pin the two together.
      for (const key of PAGE_COMPONENT_COPY_KEYS) {
        expect(parse({ some_component: { [key]: 'x' } }).success, `\`${key}\` must be declared`).toBe(true);
      }
      const declared = Object.keys(
        (TranslationDataSchema.safeParse({
          pages: { p: { components: { c: Object.fromEntries(PAGE_COMPONENT_COPY_KEYS.map((k) => [k, 'x'])) } } },
        }) as { success: true; data: any }).data.pages.p.components.c,
      ).sort();
      expect(declared).toEqual([...PAGE_COMPONENT_COPY_KEYS].sort());
    });

    it('accepts a `page:tabs` item label keyed by the item `value` under the tabs component id', () => {
      const result = parse({
        home_tabs: { label: 'Work', items: { my_leads: { label: 'My Leads' }, my_deals: { label: 'My Open Deals' } } },
      });
      expect(result.success).toBe(true);
    });

    it('keeps the tab-item entry closed — `label` is its one key', () => {
      const result = parse({ home_tabs: { items: { my_leads: { label: 'My Leads', icon: 'user' } } } });
      expect(result.success).toBe(false);
      const issue = result.error?.issues.find((i) => i.code === 'unrecognized_keys');
      expect(issue?.message).toContain('this page tab item translation');
      expect(issue?.path).toEqual(['pages', 'sales_home_page', 'components', 'home_tabs', 'items', 'my_leads']);
    });

    it('names `title` and `name` on a tab item as renames onto `label`', () => {
      const result = parse({ home_tabs: { items: { my_leads: { title: 'My Leads' } } } });
      expect(result.success).toBe(false);
      expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message).toContain('`title` → `label`');
    });

    it('carries the `label`/`title` trap alias the dashboard widget face carries', () => {
      // A page's headline is `label`; a component's is `title`. One level
      // apart, opposite spellings — the same trap `dashboards.widgets` names.
      const result = parse({ quick_create: { name: 'Quick Create' } });
      expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
        .toContain('`name` → `title`');
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // The metric sub-caption, RETIRED at both ends (#21257; ruling C on
  // objectui#11389, which reverses #5428 item 4). `subCaption` was added by
  // #7862 to translate the widget's `options.description`; it is now a
  // `retiredKey()` tombstone, and its former `subtitle` alias carries the
  // retirement as `guidance` rather than a rename onto a tombstone. A widget
  // keeps one authored description, `widget.description`.
  // ──────────────────────────────────────────────────────────────────────────
  describe('dashboard widget sub-caption — retired', () => {
    const parse = (widgets: unknown) =>
      TranslationDataSchema.safeParse({ dashboards: { sales: { widgets } } });

    it('refuses `subCaption` with the retirement prescription, at the key', () => {
      // Flipped, not deleted: until #21257 this case pinned `subCaption` as an
      // accepted member of the widget node. The same authored shape now pins
      // the refusal, and the refusal must carry the upgrade.
      const result = parse({
        rev: { title: '营收', description: '本季度确认的营收', subCaption: '较上季度' },
      });
      expect(result.success).toBe(false);
      const issue = result.error?.issues.find((i) => i.path.at(-1) === 'subCaption');
      expect(issue?.code).toBe('invalid_type');
      expect(issue?.path).toEqual(['dashboards', 'sales', 'widgets', 'rev', 'subCaption']);
      expect(issue?.message).toMatch(/^`dashboards\.<name>\.widgets\.<id>\.subCaption` was removed in @objectstack\/spec 17\.7\.0/);
      expect(issue?.message).toContain("translate it through this widget's `description` entry");
      // Only the retired key is refused: the live siblings raise nothing.
      expect(result.error?.issues).toHaveLength(1);
    });

    it('is refused on every face the widget node is spread into — bundle entry, platform bundle, item', () => {
      const dashboards = { sales: { widgets: { rev: { subCaption: 'vs last quarter' } } } };
      for (const result of [
        TranslationDataSchema.safeParse({ dashboards }),
        PlatformTranslationDataSchema.safeParse({ dashboards }),
        TranslationItemSchema.safeParse({ locale: 'en', dashboards }),
      ]) {
        expect(result.success).toBe(false);
        expect(result.error?.issues.map((i) => i.path.at(-1))).toEqual(['subCaption']);
      }
    });

    it('keeps `title`/`description` byte-identical through the parse', () => {
      const body = { rev: { title: 'Revenue', description: 'Recognized revenue this quarter' } };
      const result = parse(body);
      expect(result.success).toBe(true);
      expect((result as { success: true; data: any }).data.dashboards.sales.widgets)
        .toEqual(body);
    });

    it('stays `.strict()` — an invented key is still refused, with substance', () => {
      const result = parse({ rev: { footnote: 'x' } });
      expect(result.success).toBe(false);
      const message = result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message ?? '';
      expect(message).toContain('this widget translation');
      expect(message).toContain('`footnote`');
    });

    it('refuses `subtitle` with the retirement, renaming it onto neither `subCaption` nor `description`', () => {
      // `subtitle` was the alias of `subCaption`. An alias onto a tombstone
      // sends the author into a second rejection, and repointing it at
      // `description` would silently change what the word is taken to mean —
      // so the refusal names both readings and lets the author choose.
      const result = parse({ rev: { subtitle: '较上季度' } });
      expect(result.success).toBe(false);
      const message = result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message ?? '';
      expect(message).toContain('`subtitle` was the alias spelling of `subCaption`');
      expect(message).toContain("belongs under this widget's `description` entry");
      expect(message).not.toContain('`subtitle` → `subCaption`');
      expect(message).not.toContain('`subtitle` → `description`');
    });

    it('no longer suggests the tombstone for a near-miss spelling', () => {
      // The edit-distance fallback excludes keys that accept nothing, so a
      // misspelling of the retired key is not sent to it.
      const result = parse({ rev: { subCaptoin: '较上季度' } });
      expect(result.success).toBe(false);
      const message = result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message ?? '';
      expect(message).toContain('`subCaptoin`');
      expect(message).not.toContain('→ `subCaption`');
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // #7646 — `flows.<name>.screens.<nodeId>`, the screen-flow wizard's copy
  // ──────────────────────────────────────────────────────────────────────────
  describe('screen-flow copy — a `flows` bundle group, runner chrome kept out', () => {
    const parse = (flows: unknown) => TranslationDataSchema.safeParse({ flows });

    it('accepts a fully-populated flow entry', () => {
      const result = parse({
        lead_conversion: {
          label: '转化线索',
          screens: {
            conversion_details: {
              title: '转化详情',
              fields: {
                create_opportunity: { label: '创建商机？' },
                opportunity_name: { label: '商机名称', placeholder: '输入商机名称' },
                opportunity_amount: { label: '商机金额' },
              },
            },
          },
        },
      });
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    });

    it('accepts partial entries at every level — the family\'s partial-locale semantics', () => {
      // Every key on this surface is optional for the same reason
      // `ObjectTranslationDataSchema.label` is: partial translation is the
      // normal state, and requiring a level to be complete would force
      // translators to restate source strings just to pass validation.
      expect(parse({ lead_conversion: {} }).success).toBe(true);
      expect(parse({ lead_conversion: { label: '转化线索' } }).success).toBe(true);
      expect(parse({ lead_conversion: { screens: {} } }).success).toBe(true);
      expect(parse({ lead_conversion: { screens: { s1: {} } } }).success).toBe(true);
      expect(parse({ lead_conversion: { screens: { s1: { fields: { f: {} } } } } }).success).toBe(true);
      // …and one locale of a bundle may carry `flows` while another does not.
      expect(TranslationBundleSchema.safeParse({
        en: {},
        'zh-CN': { flows: { lead_conversion: { screens: { s1: { title: '转化详情' } } } } },
      }).success).toBe(true);
    });

    it('addresses flows/screens/fields by the identifiers the runner resolves against', () => {
      // The trap this pins is declared-but-unresolvable: a translation surface
      // keyed by names nothing produces parses clean and translates nothing.
      // Each level's key is taken from the flow schema itself, and the two
      // inner ones reach the client verbatim on the `ScreenSpec`
      // (`nodeId` / `fields[].name`, contracts/automation-service.ts).
      const flow = FlowSchema.parse({
        name: 'lead_conversion',
        label: 'Convert Lead',
        type: 'screen',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          {
            id: 'conversion_details',
            type: 'screen',
            label: 'Conversion Details',
            config: {
              title: 'Conversion Details',
              fields: [{ name: 'opportunity_name', label: 'Opportunity Name', placeholder: 'Enter a name' }],
            },
          },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'conversion_details' }],
      });
      const screenNode = flow.nodes.find((n) => n.type === 'screen')!;
      const screenConfig = ScreenConfigSchema.parse(screenNode.config);
      const fieldName = screenConfig.fields![0]!.name;

      const result = parse({
        [flow.name]: {
          label: 'Convert Lead',
          screens: { [screenNode.id]: { title: '转化详情', fields: { [fieldName]: { label: '商机名称' } } } },
        },
      });
      expect(result.success).toBe(true);
    });

    it('stays `.strict()` — an invented key is refused at each of the three levels', () => {
      for (const body of [
        { lead_conversion: { labell: 'x' } },
        { lead_conversion: { screens: { s1: { titel: 'x' } } } },
        { lead_conversion: { screens: { s1: { fields: { f: { lable: 'x' } } } } } },
      ]) {
        const result = parse(body);
        expect(result.success, JSON.stringify(body)).toBe(false);
        expect(result.error?.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
      }
    });

    it('carries the `label`/`title` trap alias one level down, as its two siblings do', () => {
      // A flow's headline is `label`; a screen's is `title`. One level apart,
      // opposite spellings — the trap `dashboards.widgets` and
      // `pages.components` both name.
      expect(parse({ lead_conversion: { screens: { s1: { label: 'x' } } } })
        .error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
        .toContain('`label` → `title`');
      expect(parse({ lead_conversion: { title: 'x' } })
        .error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
        .toContain('`title` → `label`');
    });

    it('translates a screen field\'s help text under the key the field itself declares', () => {
      // The report proposed label/placeholder/help. The face carries the help
      // line as `inlineHelpText` — the screen field's own key (the object
      // field's spelling), declared on `ScreenFieldConfigSchema` by #17306 —
      // because the overlay writes each translation back onto the key it names.
      const declared = Object.keys((ScreenFieldConfigSchema as unknown as z.ZodObject<z.ZodRawShape>).shape);
      for (const key of FLOW_SCREEN_FIELD_COPY_KEYS) expect(declared).toContain(key);
      expect(FLOW_SCREEN_FIELD_COPY_KEYS).toContain('inlineHelpText');

      const result = parse({ lead_conversion: { screens: { s1: { fields: { f: { inlineHelpText: '介于 1 到 10 之间' } } } } } });
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    });

    it('refuses the neighbouring help spellings by name, with the rename to `inlineHelpText`', () => {
      // `help` is right on an object FIELD translation, `helpText` on an action
      // param; here each is refused (`.strict()`) and the message names the key
      // that would have been read. `description` rides the same rename: an object
      // field uses it for tooltip copy, and a screen field has no description.
      for (const spelling of ['help', 'helpText', 'hint', 'tooltip', 'description']) {
        const issue = parse({ lead_conversion: { screens: { s1: { fields: { f: { [spelling]: 'x' } } } } } })
          .error?.issues.find((i) => i.code === 'unrecognized_keys');
        expect(issue, spelling).toBeDefined();
        expect(issue?.message).toContain(`\`${spelling}\` → \`inlineHelpText\``);
        // …never re-pointed at `placeholder`, the in-input hint, a different string.
        expect(issue?.message).not.toContain('→ `placeholder`');
      }
    });

    it('keys a screen field\'s option labels by the option value read as text (#22507)', () => {
      // The face's own convention for an option map (an object field's
      // `options`, an action param's): value → translated label. A screen
      // field's value is `z.unknown()`, so a number or boolean value is
      // addressed as `String(value)` — the key `1`, the key `true`.
      const result = parse({
        contract_intake: {
          screens: { details: { fields: { our_entity: { options: { hq: '总部', '1': '一级', true: '是' } } } } },
        },
      });
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
      expect((result as { data: any }).data.flows.contract_intake.screens.details.fields.our_entity.options)
        .toEqual({ hq: '总部', '1': '一级', true: '是' });
      // The map holds labels — a non-string label is refused like any leaf.
      expect(parse({ f: { screens: { s: { fields: { n: { options: { hq: 1 } } } } } } }).success).toBe(false);
    });

    it('renames the option-map spellings of its neighbouring surfaces onto `options`', () => {
      for (const spelling of ['choices', 'values']) {
        const issue = parse({ f: { screens: { s: { fields: { n: { [spelling]: { hq: 'x' } } } } } } })
          .error?.issues.find((i) => i.code === 'unrecognized_keys');
        expect(issue, spelling).toBeDefined();
        expect(issue?.message).toContain(`\`${spelling}\` → \`options\``);
      }
    });

    it('keys the flow\'s terminal toasts, and renames their action-face spellings (#22507)', () => {
      const result = parse({ contract_intake: { successMessage: '合同已发起。', errorMessage: '发起失败。' } });
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
      for (const [spelling, key] of [['success', 'successMessage'], ['successText', 'successMessage'], ['error', 'errorMessage'], ['errorText', 'errorMessage']]) {
        const issue = parse({ f: { [spelling!]: 'x' } }).error?.issues.find((i) => i.code === 'unrecognized_keys');
        expect(issue?.message, spelling).toContain(`\`${spelling}\` → \`${key}\``);
      }
    });

    // #28054 — the engine renders the flow's terminal text as a `{{ }}`
    // template and picks its translation before it fills the holes, so the
    // translation is the same text slot as the source.
    it('keys the terminal toasts as translated templates that keep the `{{ }}` holes (#28054)', () => {
      const result = parse({ enrol: { successMessage: '已登记 {{ enrolledCount }} 位联系人', errorMessage: '登记失败' } });
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
      expect(flowTerminalMessageKey('enrol', 'successMessage')).toBe('flows.enrol.successMessage');
      expect(flowTerminalMessageKey('enrol', 'errorMessage')).toBe('flows.enrol.errorMessage');
    });

    it('refuses a single-brace `{token}` in a translated toast, through the one text-slot judge (#28054)', () => {
      for (const key of FLOW_TERMINAL_MESSAGE_KEYS) {
        const result = parse({ enrol: { [key]: '已登记 {enrolledCount} 位联系人' } });
        expect(result.success, key).toBe(false);
        const issue = result.error!.issues[0]!;
        expect(issue.code).toBe('custom');
        expect(issue.path).toEqual(['flows', 'enrol', key]);
        expect(issue.message.slice(0, issue.message.indexOf('. ') + 1)).toBe(TEXT_SLOT_TEMPLATE_REFUSAL);
        expect(issue.message).toContain('{{ enrolledCount }}');
      }
      // An empty string is the untranslated skeleton slot.
      expect(parse({ enrol: { successMessage: '' } }).success).toBe(true);
    });

    it('keys a screen\'s `description` — a translated template that keeps the `{{ }}` holes (#22507)', () => {
      // Ruling A on #22507: the engine picks this template in the run's locale
      // before it fills the holes, so a translation carries the holes of the
      // body text it translates, and the address is the one the engine asks for.
      const result = parse({ quick_add_task: { screens: { success_screen: { description: '任务“{{ subject }}”已创建。' } } } });
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
      expect((result as { data: any }).data.flows.quick_add_task.screens.success_screen.description)
        .toBe('任务“{{ subject }}”已创建。');
      expect(flowScreenCopyKey('quick_add_task', 'success_screen', 'description'))
        .toBe('flows.quick_add_task.screens.success_screen.description');
      expect(flowScreenCopyKey('quick_add_task', 'success_screen', 'title'))
        .toBe('flows.quick_add_task.screens.success_screen.title');
    });

    it('refuses a single-brace `{token}` in a translated `description`, through the one text-slot judge', () => {
      const result = parse({ quick_add_task: { screens: { success_screen: { description: '任务 {subject} 已创建' } } } });
      expect(result.success).toBe(false);
      const issue = result.error!.issues[0]!;
      expect(issue.code).toBe('custom');
      expect(issue.path).toEqual(['flows', 'quick_add_task', 'screens', 'success_screen', 'description']);
      expect(issue.message.slice(0, issue.message.indexOf('. ') + 1)).toBe(TEXT_SLOT_TEMPLATE_REFUSAL);
      expect(issue.message).toContain('{{ subject }}');
      // The metadata-item door reads the same shape.
      const item = TranslationItemSchema.safeParse({
        locale: 'zh-CN',
        flows: { quick_add_task: { screens: { success_screen: { description: '任务 {subject} 已创建' } } } },
      });
      expect(item.success).toBe(false);
      expect(item.error!.issues[0]!.path).toEqual(['flows', 'quick_add_task', 'screens', 'success_screen', 'description']);
    });

    it('accepts an empty `description` — the untranslated slot `os i18n extract` writes into a skeleton', () => {
      expect(parse({ quick_add_task: { screens: { success_screen: { description: '' } } } }).success).toBe(true);
    });

    // #22627 — the heading is the same kind of slot as the body text beside it:
    // the engine picks it in the run's locale and renders it through
    // `renderTextSlot`, so a `{name}` refused in `description` must not be
    // accepted here and drawn literally.
    it('refuses a single-brace `{token}` in a translated `title`, through the one text-slot judge (#22627)', () => {
      const result = parse({ quick_add_task: { screens: { success_screen: { title: 'Welcome, {name}' } } } });
      expect(result.success).toBe(false);
      const issue = result.error!.issues[0]!;
      expect(issue.code).toBe('custom');
      expect(issue.path).toEqual(['flows', 'quick_add_task', 'screens', 'success_screen', 'title']);
      expect(issue.message.startsWith(TEXT_SLOT_TEMPLATE_REFUSAL)).toBe(true);
      // …and the remedy names the hole spelling of the very token.
      expect(issue.message).toContain('{{ name }}');
      // The metadata-item door reads the same shape.
      const item = TranslationItemSchema.safeParse({
        locale: 'zh-CN',
        flows: { quick_add_task: { screens: { success_screen: { title: 'Welcome, {name}' } } } },
      });
      expect(item.success).toBe(false);
      expect(item.error!.issues[0]!.path).toEqual(['flows', 'quick_add_task', 'screens', 'success_screen', 'title']);
    });

    it('accepts a translated `title` that keeps the `{{ }}` holes, and an empty one (the skeleton slot)', () => {
      const result = parse({ quick_add_task: { screens: { success_screen: { title: 'Welcome, {{ record.name }}' } } } });
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
      expect((result as { data: any }).data.flows.quick_add_task.screens.success_screen.title)
        .toBe('Welcome, {{ record.name }}');
      expect(parse({ quick_add_task: { screens: { success_screen: { title: '' } } } }).success).toBe(true);
    });

    it('judges every engine-picked template key alike — one dialect, one judge (#22627)', () => {
      // The screen copy keys the engine asks for (`flowScreenCopyKey`) and the
      // refusing `end` node's message (`flowRefusalMessageKey`): a key added to
      // `FLOW_SCREEN_COPY_KEYS` without the judge fails here.
      const faces: Array<[string, unknown, Array<string>]> = [
        ...FLOW_SCREEN_COPY_KEYS.map((key): [string, unknown, Array<string>] => [
          key,
          { f: { screens: { s: { [key]: 'Hi {name}' } } } },
          ['flows', 'f', 'screens', 's', key],
        ]),
        ['message', { f: { refusals: { r: { message: 'Hi {name}' } } } }, ['flows', 'f', 'refusals', 'r', 'message']],
      ];
      // A floor, so an emptied key list cannot pass this vacuously.
      expect(faces.map(([key]) => key)).toEqual(expect.arrayContaining(['title', 'description', 'message']));
      for (const [key, flows, path] of faces) {
        const result = parse(flows);
        expect(result.success, `\`${key}\` must be judged`).toBe(false);
        const issue = result.error!.issues[0]!;
        expect(issue.path, key).toEqual(path);
        expect(issue.message.startsWith(TEXT_SLOT_TEMPLATE_REFUSAL), key).toBe(true);
      }
    });

    it('keeps runner chrome out of the bundle', () => {
      // Cancel/Submit are the CONSOLE's words in every app; the maintainer
      // ruling on #7646 keeps them in its own message catalog rather than
      // asking each app to re-translate the platform. There is no key for them
      // on any of the three levels.
      expect(parse({ lead_conversion: { submitLabel: 'Submit', cancelLabel: 'Cancel' } }).success).toBe(false);
      expect(parse({ lead_conversion: { screens: { s1: { submitLabel: 'Submit' } } } }).success).toBe(false);
    });

    it('states what the runner applies, and that chrome is not here', () => {
      // The describes are the authoring surface's documentation — the JSON
      // Schema and the generated reference are built from them.
      const json = z.toJSONSchema(TranslationDataSchema as unknown as z.ZodType, { io: 'input' }) as any;
      const flowsNode = json.properties.flows;
      expect(flowsNode.description).toContain('flow name');
      expect(flowsNode.additionalProperties.properties.screens.description).toContain('node id');
      expect(
        flowsNode.additionalProperties.properties.screens.additionalProperties.properties.fields.description,
      ).toContain('field name');
    });

    it('sends a top-level `screens` group down to the flow that owns it', () => {
      // A rename would be wrong: screen copy nests under its flow, so the
      // content has to move, not be re-spelled — the `app`/`apps` distinction
      // the guidance table was built to draw.
      const message = TranslationDataSchema.safeParse({ screens: { s1: { title: 'x' } } })
        .error?.issues.find((i) => i.code === 'unrecognized_keys')?.message ?? '';
      expect(message).toContain('flows.<flow_name>.screens.<node_id>');
      expect(message).not.toContain('`screens` → `flows`');
    });

    it('offers `flow` → `flows` as the rename it actually is', () => {
      expect(TranslationDataSchema.safeParse({ flow: { lead_conversion: {} } })
        .error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
        .toContain('`flow` → `flows`');
    });

    it('reaches the metadata-item door too, not just the file-authored bundle', () => {
      // #3778's guard closed one door and left the other open; a group added
      // to the shared shape has to land on both by construction.
      const flows = { lead_conversion: { screens: { s1: { title: '转化详情' } } } };
      expect(TranslationItemSchema.safeParse({ locale: 'zh-CN', flows }).success).toBe(true);
      expect(TranslationItemSchema.safeParse({ locale: 'zh-CN', flows: { f: { titel: 'x' } } }).success).toBe(false);
    });

    it('declares exactly the keys the resolver and the extractor act on', () => {
      // `FLOW_SCREEN_COPY_KEYS` / `FLOW_SCREEN_FIELD_COPY_KEYS` drive
      // `translateFlow`'s overlay and (downstream card) the CLI's skeleton
      // extraction — the same one-list-both-sides rule the #6080 pin above
      // holds for `PAGE_COMPONENT_COPY_KEYS`. If this schema declared a copy
      // key missing from the lists the extractor would offer a slot nothing
      // reads; if a list carried one this schema lacks, `.strict()` would
      // reject the very key the extractor just wrote.
      for (const key of FLOW_SCREEN_COPY_KEYS) {
        expect(parse({ f: { screens: { s: { [key]: 'x' } } } }).success, `screen \`${key}\` must be declared`).toBe(true);
      }
      for (const key of FLOW_SCREEN_FIELD_COPY_KEYS) {
        expect(parse({ f: { screens: { s: { fields: { n: { [key]: 'x' } } } } } }).success, `field \`${key}\` must be declared`).toBe(true);
      }
      for (const key of FLOW_TERMINAL_MESSAGE_KEYS) {
        expect(parse({ f: { [key]: 'x' } }).success, `flow \`${key}\` must be declared`).toBe(true);
      }
      const full = (parse({
        f: {
          label: 'x',
          ...Object.fromEntries(FLOW_TERMINAL_MESSAGE_KEYS.map((k) => [k, 'x'])),
          screens: {
            s: {
              ...Object.fromEntries(FLOW_SCREEN_COPY_KEYS.map((k) => [k, 'x'])),
              fields: { n: { ...Object.fromEntries(FLOW_SCREEN_FIELD_COPY_KEYS.map((k) => [k, 'x'])), options: { v: 'x' } } },
            },
          },
        },
      }) as { success: true; data: any }).data.flows.f;
      // The flow face is `label`, the toast pair + the `screens` drill (the
      // `refusals` drill is pinned in its own block); the screen face is the
      // copy list + the `fields` drill; the field face is its string list plus
      // the `options` map, which `resolveFlowScreenFieldOptions` resolves.
      expect(Object.keys(full).sort()).toEqual(['label', ...FLOW_TERMINAL_MESSAGE_KEYS, 'screens'].sort());
      expect(Object.keys(full.screens.s).sort()).toEqual([...FLOW_SCREEN_COPY_KEYS, 'fields'].sort());
      expect(Object.keys(full.screens.s.fields.n).sort()).toEqual([...FLOW_SCREEN_FIELD_COPY_KEYS, 'options'].sort());
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // #22450 — a refused `end` node's message has a key, judged as a text slot
  // ──────────────────────────────────────────────────────────────────────────
  describe('flow refusals — `flows.<flow>.refusals.<node_id>.message`', () => {
    const parse = (flows: unknown) => TranslationDataSchema.safeParse({ flows });
    const firstSentence = (message: string) => message.slice(0, message.indexOf('. ') + 1);

    it('accepts a translated refusal that keeps the `{{ }}` holes of the message it translates', () => {
      const result = parse({ quote_generation: { refusals: { refuse_held: { message: '须先完成资格审批:{{ record.name }}。' } } } });
      expect(result.success).toBe(true);
    });

    it('is the address the engine asks the i18n service for', () => {
      // The one spelling, read by the engine (`flowRefusalMessageKey`) and
      // written by a bundle: the parsed path and the key are the same string.
      const result = parse({ quote_generation: { refusals: { refuse_held: { message: 'x' } } } }) as { success: true; data: any };
      expect(result.data.flows.quote_generation.refusals.refuse_held.message).toBe('x');
      expect(flowRefusalMessageKey('quote_generation', 'refuse_held')).toBe('flows.quote_generation.refusals.refuse_held.message');
    });

    it('refuses a single-brace `{token}` in a translation, through the one text-slot judge', () => {
      const result = parse({ quote_generation: { refusals: { refuse_held: { message: '已拒绝:{record.name}' } } } });
      expect(result.success).toBe(false);
      const issue = result.error!.issues[0]!;
      expect(issue.path).toEqual(['flows', 'quote_generation', 'refusals', 'refuse_held', 'message']);
      // The judge's lead sentence is the whole of `TEXT_SLOT_TEMPLATE_REFUSAL`.
      expect(firstSentence(issue.message)).toBe(TEXT_SLOT_TEMPLATE_REFUSAL);
      // …and the remedy names the hole spelling of the very token.
      expect(issue.message).toContain('{{ record.name }}');
    });

    it('reaches the metadata-item door too', () => {
      const flows = { quote_generation: { refusals: { refuse_held: { message: '已拒绝:{record.name}' } } } };
      const item = TranslationItemSchema.safeParse({ locale: 'zh-CN', flows });
      expect(item.success).toBe(false);
      expect(item.error!.issues[0]!.path).toEqual(['flows', 'quote_generation', 'refusals', 'refuse_held', 'message']);
    });

    it('accepts an empty message — the untranslated slot `os i18n extract` writes into a skeleton', () => {
      expect(parse({ quote_generation: { refusals: { refuse_held: { message: '' } } } }).success).toBe(true);
    });

    it('refuses a `title` with the guidance that an `end` node has no heading', () => {
      const result = parse({ quote_generation: { refusals: { refuse_held: { title: 'Refused' } } } });
      expect(result.success).toBe(false);
      const issue = result.error!.issues.find((i) => i.code === 'unrecognized_keys')!;
      expect(issue.path).toEqual(['flows', 'quote_generation', 'refusals', 'refuse_held']);
      expect(issue.message).toContain('An `end` node has no heading');
    });

    it('names `reason` as the rename onto `message` it is', () => {
      const result = parse({ quote_generation: { refusals: { refuse_held: { reason: 'x' } } } });
      expect(result.success).toBe(false);
      expect(result.error!.issues.find((i) => i.code === 'unrecognized_keys')?.message).toContain('`reason` → `message`');
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // An approval node's step label has a key: `flows.<flow>.approvals.<node_id>.label`
  // ──────────────────────────────────────────────────────────────────────────
  describe('flow approvals — `flows.<flow>.approvals.<node_id>.label`', () => {
    const parse = (flows: unknown) => TranslationDataSchema.safeParse({ flows });

    it('accepts and keeps a translated approval-step label, at both doors', () => {
      const flows = { opportunity_approval: { approvals: { manager_review: { label: '销售经理审批' } } } };
      const result = parse(flows) as { success: boolean; data: any; error?: unknown };
      expect(result.success, JSON.stringify(result.error)).toBe(true);
      expect(result.data.flows.opportunity_approval.approvals.manager_review.label).toBe('销售经理审批');
      expect(TranslationItemSchema.safeParse({ locale: 'zh-CN', flows }).success).toBe(true);
    });

    it('accepts an empty label — the untranslated skeleton slot', () => {
      expect(parse({ f: { approvals: { n: { label: '' } } } }).success).toBe(true);
    });

    it('names `title` as the rename onto `label` it is — the spelling a screen key carries', () => {
      const result = parse({ f: { approvals: { n: { title: 'x' } } } });
      expect(result.success).toBe(false);
      const issue = result.error!.issues.find((i) => i.code === 'unrecognized_keys')!;
      expect(issue.path).toEqual(['flows', 'f', 'approvals', 'n']);
      expect(issue.message).toContain('`title` → `label`');
    });

    it('closes the entry: a key the approval node does not declare is refused', () => {
      const result = parse({ f: { approvals: { n: { instructions: 'x' } } } });
      expect(result.success).toBe(false);
      expect(result.error!.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
    });

    it('names `approval` as the rename onto the `approvals` group', () => {
      const result = parse({ f: { approval: { n: { label: 'x' } } } });
      expect(result.success).toBe(false);
      expect(result.error!.issues.find((i) => i.code === 'unrecognized_keys')?.message).toContain('`approval` → `approvals`');
    });
  });

  it('names which action surface the key landed on', () => {
    const onObject = TranslationDataSchema.safeParse({
      objects: { account: { _actions: { merge: { confirm: 'ok?' } } } },
    });
    const onGlobal = TranslationDataSchema.safeParse({
      globalActions: { log_call: { confirm: 'ok?' } },
    });
    expect(onObject.error?.issues[0]?.message).toContain('this object action translation');
    expect(onGlobal.error?.issues[0]?.message).toContain('this global action translation');
  });

  it('still accepts every declared group together', () => {
    // The shape is spread into three schemas (per-app bundle entry, platform
    // bundle entry, metadata item); this is the guard against closing one of
    // them against a stale key list. `settings` is the one group only the
    // PLATFORM face takes (the item left it with #19620), so it is authored
    // separately below and its refusal at both application doors is pinned in
    // the block after this one.
    const body = {
      objects: { account: { label: 'Account', _views: { all: { label: 'All', emptyState: { title: 'None' } } } } },
      apps: { crm: { label: 'CRM', navigation: { sales: { label: 'Sales' } } } },
      messages: { 'common.save': 'Save' },
      globalActions: { export_csv: { label: 'Export', params: { format: { label: 'Format' } } } },
      dashboards: { sales: { label: 'Sales', widgets: { rev: { title: 'Revenue', description: 'vs last quarter' } }, globalFilters: { region: { label: 'Region', options: { emea: 'EMEA' } } } } },
      pages: { home: { label: 'Home', title: 'Welcome' } },
      flows: { lead_conversion: { label: 'Convert Lead', screens: { details: { title: 'Details', fields: { name: { label: 'Name', placeholder: 'Enter a name' } } } }, refusals: { duplicate: { message: 'Refused: {{ record.name }} is a duplicate' } } } },
      metadataForms: { object: { label: 'Object', fields: { name: { label: 'Name' } } } },
      settingsCommon: { sourceLabels: { env: 'Env', tenant: 'Tenant' } },
    };
    const settings = { mail: { title: 'Mail', keys: { host: { label: 'Host' } } } };
    expect(() => TranslationDataSchema.parse(body)).not.toThrow();
    expect(() => PlatformTranslationDataSchema.parse({ ...body, settings })).not.toThrow();
    expect(() => TranslationItemSchema.parse({ locale: 'en', ...body })).not.toThrow();
    // #19620: the SAME full body plus `settings` is refused on the item — and
    // only for `settings`, so the refusal cannot be a stale key list elsewhere.
    const item = TranslationItemSchema.safeParse({ locale: 'en', ...body, settings });
    expect(item.success).toBe(false);
    expect(item.error?.issues.map((i) => [i.code, (i as { keys?: string[] }).keys])).toEqual([
      ['unrecognized_keys', ['settings']],
    ]);
  });

  // ──────────────────────────────────────────────────────────────────────────
  // #15178 — `settings` is a PLATFORM group; the per-app door refuses it
  // ──────────────────────────────────────────────────────────────────────────
  describe('per-app `settings` is refused with the platform-only prescription', () => {
    const settings = { mail: { title: 'Mail', keys: { host: { label: 'Host' } } } };

    it.each([
      ['`settings`', 'settings'],
      // The singular used to be an ALIAS for `settings`; an alias whose target
      // the shape no longer accepts is a suggestion the author cannot take, so
      // it rides the same prescription instead.
      ['the singular `setting`', 'setting'],
    ])('refuses %s on a per-app bundle entry', (_what, key) => {
      const result = TranslationDataSchema.safeParse({ [key]: settings });
      expect(result.success).toBe(false);
      const message = result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message ?? '';
      // The prescription, not a rename: naming a key this door rejects would
      // send the author into a second rejection.
      expect(message).toContain('PLATFORM group');
      expect(message).toContain('PlatformTranslationData');
      expect(message).not.toContain(`\`${key}\` \u2192`);
    });

    it('names every group a per-app bundle may carry', () => {
      const result = TranslationDataSchema.safeParse({ settings });
      const message = result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message ?? '';
      const groups = Object.keys(TranslationDataSchema.shape);
      expect(groups).toContain('packages');
      expect(groups.filter((group) => !message.includes(`'${group}'`))).toEqual([]);
    });

    it('refuses it at the bundle door too, which is the one an app actually authors', () => {
      // `defineTranslationBundle` and `stack.translations` both parse through
      // `TranslationBundleSchema`; #3778's asymmetry was a guard that closed
      // one door and left the other open.
      const result = TranslationBundleSchema.safeParse({ 'zh-CN': { settings } });
      expect(result.success).toBe(false);
      expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message ?? '')
        .toContain('PLATFORM group');
      expect(() => defineTranslationBundle({ 'zh-CN': { settings } } as never)).toThrow(/PLATFORM group/s);
    });

    it('still accepts it on the platform face', () => {
      // The over-acceptance control for the refusals above and below: the
      // group did not leave the contract, it left the two APPLICATION faces
      // and stays on the platform's.
      expect(() => PlatformTranslationDataSchema.parse({ settings })).not.toThrow();
      expect(() => PlatformTranslationBundleSchema.parse({ 'zh-CN': { settings } })).not.toThrow();
    });

    it("carries a toggle's turn-off question beside its label on the platform face (#30418)", () => {
      // The manifest key `confirmOffText` is translated at the toggle's own
      // address, as its `label` is; a strict `keys` entry that did not declare
      // the leaf would refuse that bundle here, and `tsc` would refuse the
      // service's `PlatformTranslationData`-typed bundle literals.
      const withConfirm = { auth: { keys: { email_password_enabled: { label: 'Login', confirmOffText: 'Sure?' } } } };
      const result = PlatformTranslationDataSchema.safeParse({ settings: withConfirm });
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
      expect(result.data?.settings?.auth?.keys?.email_password_enabled?.confirmOffText).toBe('Sure?');
    });

    describe("a map setting's column headers (#31453)", () => {
      // Spelled as the `map` specifier spells them: `keyColumn` is the key
      // column, `columns` the value columns keyed by column `name`; each
      // carries the column's `label` and its `description` as `help`.
      const keys = (entry: Record<string, unknown>) => ({ lifecycle: { keys: { retention_overrides: entry } } });
      const issuesOf = (entry: Record<string, unknown>) =>
        PlatformTranslationDataSchema.safeParse({ settings: keys(entry) }).error?.issues ?? [];

      it('carries the key column and each value column beside the setting label', () => {
        const entry = {
          label: '保留期覆盖',
          keyColumn: { label: '对象', help: '要覆盖的对象' },
          columns: { maxAge: { label: '保留时长' }, expireAfter: { label: '过期时长', help: '行过期前的时长' } },
        };
        const result = PlatformTranslationDataSchema.safeParse({ settings: keys(entry) });
        expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
        const parsed = result.data?.settings?.lifecycle?.keys?.retention_overrides;
        expect(parsed?.keyColumn).toEqual({ label: '对象', help: '要覆盖的对象' });
        expect(parsed?.columns?.expireAfter).toEqual({ label: '过期时长', help: '行过期前的时长' });
        // The served document and the platform bundle read the same shape.
        expect(ServedTranslationDataSchema.safeParse({ settings: keys(entry) }).success).toBe(true);
        expect(PlatformTranslationBundleSchema.safeParse({ 'zh-CN': { settings: keys(entry) } }).success).toBe(true);
      });

      it.each([
        ['headers', 'columns'],
        ['columnLabels', 'columns'],
        ['keyHeader', 'keyColumn'],
      ])('refuses `%s` on the setting entry, naming `%s`', (wrong, right) => {
        const issue = issuesOf({ [wrong]: {} }).find((i) => i.code === 'unrecognized_keys');
        expect(issue?.message).toContain(`\`${wrong}\` → \`${right}\``);
      });

      it('is strict on a column, as the setting entry is: an undeclared leaf is refused', () => {
        const inColumn = issuesOf({ columns: { maxAge: { label: 'Keep', description: 'x' } } })
          .find((i) => i.code === 'unrecognized_keys');
        expect(inColumn?.message).toContain('`description` → `help`');
        expect(inColumn?.path).toEqual(['settings', 'lifecycle', 'keys', 'retention_overrides', 'columns', 'maxAge']);
        const inKey = issuesOf({ keyColumn: { title: 'Object' } }).find((i) => i.code === 'unrecognized_keys');
        expect(inKey?.message).toContain('`title` → `label`');
        expect(inKey?.path).toEqual(['settings', 'lifecycle', 'keys', 'retention_overrides', 'keyColumn']);
      });

      it('refuses a bare string where a column entry is an object', () => {
        // A column header is two strings, not one: a plain string would leave
        // no place for its `help`, so the shape refuses it rather than coerce.
        const at = ['settings', 'lifecycle', 'keys', 'retention_overrides'];
        expect(issuesOf({ keyColumn: 'Object' }).map((i) => [i.code, i.path]))
          .toEqual([['invalid_type', [...at, 'keyColumn']]]);
        expect(issuesOf({ columns: { maxAge: 'Keep rows for' } }).map((i) => [i.code, i.path]))
          .toEqual([['invalid_type', [...at, 'columns', 'maxAge']]]);
      });

      it("refuses a specifier column pasted in whole, saying where its `name` goes instead of renaming it", () => {
        // `name` is the record key, never the header: a rename to `label`
        // would tell the author to overwrite the header with the identifier.
        const issue = issuesOf({ columns: { maxAge: { name: 'maxAge', label: '保留时长', kind: 'duration' } } })
          .find((i) => i.code === 'unrecognized_keys');
        expect(issue?.message).toContain('`columns.<name>`');
        expect(issue?.message).toContain('the `map` specifier declares it');
        expect(issue?.message).not.toContain('`name` → `label`');
      });
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // #19620 — the `translation` ITEM door refuses `settings` too (ruling batch
  // #210 item 2 letter B: two authoring doors, one app metadata type, one
  // accepted shape). It used to ACCEPT it — and there it overrode the
  // platform's copy, not merely filled gaps.
  // ──────────────────────────────────────────────────────────────────────────
  describe('item-door `settings` is refused with the platform-only prescription', () => {
    const settings = { mail: { title: 'Mail', keys: { host: { label: 'Host' } } } };

    it.each([
      ['`settings`', 'settings'],
      // The singular was an ALIAS for `settings` on this door too; it rides
      // the prescription now, never a rename into a second rejection.
      ['the singular `setting`', 'setting'],
    ])('refuses %s on a `translation` item', (_what, key) => {
      const result = TranslationItemSchema.safeParse({ locale: 'zh-CN', [key]: settings });
      expect(result.success).toBe(false);
      const issue = result.error?.issues.find((i) => i.code === 'unrecognized_keys');
      expect(issue?.path).toEqual([]);
      expect((issue as { keys?: string[] } | undefined)?.keys).toEqual([key]);
      const message = issue?.message ?? '';
      // The prescription names the group platform-only and the face that
      // takes it — not a rename, which would send the author into a second
      // rejection.
      expect(message).toContain('PLATFORM group');
      expect(message).toContain('PlatformTranslationData');
      expect(message).not.toContain(`\`${key}\` →`);
    });

    it('refuses it through `defineTranslation`, the file-authored item door', () => {
      expect(() => defineTranslation({ locale: 'zh-CN', settings } as never)).toThrow(/PLATFORM group/s);
    });

    it('CONTROL — the same item without `settings` parses, `settingsCommon` included', () => {
      expect(() => TranslationItemSchema.parse({
        locale: 'zh-CN',
        settingsCommon: { sourceLabels: { tenant: '租户' } },
        apps: { crm: { label: '客户关系管理' } },
      })).not.toThrow();
    });
  });

  it.each(['fileOrganization', 'messageFormat', 'lazyLoad', 'cache'])(
    'tells an author upgrading from <17 where the removed i18n knob `%s` went',
    (key) => {
      // #3494 removed these four because no runtime read them. Removing a key
      // that was already a no-op leaves the author with the same silence and one
      // more reason for it — the tombstone is the only thing that says why.
      const result = TranslationConfigSchema.safeParse({
        defaultLocale: 'en',
        supportedLocales: ['en'],
        [key]: true,
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
        .toContain(`\`${key}\` was removed`);
    },
  );
});

// ============================================================================
// TranslationDiffStatusSchema
// ============================================================================

describe('TranslationDiffStatusSchema', () => {
  it('should accept valid statuses', () => {
    expect(TranslationDiffStatusSchema.parse('missing')).toBe('missing');
    expect(TranslationDiffStatusSchema.parse('redundant')).toBe('redundant');
    expect(TranslationDiffStatusSchema.parse('stale')).toBe('stale');
  });

  it('should reject invalid status', () => {
    expect(() => TranslationDiffStatusSchema.parse('outdated')).toThrow();
  });
});

// ============================================================================
// TranslationDiffItemSchema
// ============================================================================

describe('TranslationDiffItemSchema', () => {
  it('should accept a missing translation diff item', () => {
    const item: TranslationDiffItem = TranslationDiffItemSchema.parse({
      key: 'objects.account.fields.website.label',
      status: 'missing',
      objectName: 'account',
      locale: 'zh-CN',
    });
    expect(item.key).toBe('objects.account.fields.website.label');
    expect(item.status).toBe('missing');
    expect(item.objectName).toBe('account');
    expect(item.locale).toBe('zh-CN');
  });

  it('should accept a redundant diff item without objectName', () => {
    const item = TranslationDiffItemSchema.parse({
      key: 'messages.old_key',
      status: 'redundant',
      locale: 'en',
    });
    expect(item.objectName).toBeUndefined();
    expect(item.status).toBe('redundant');
  });

  it('should accept a stale diff item', () => {
    const item = TranslationDiffItemSchema.parse({
      key: 'objects.contact.label',
      status: 'stale',
      objectName: 'contact',
      locale: 'ja',
    });
    expect(item.status).toBe('stale');
  });

  it('should reject diff item without key', () => {
    expect(() =>
      TranslationDiffItemSchema.parse({ status: 'missing', locale: 'en' }),
    ).toThrow();
  });

  it('should accept diff item with sourceHash', () => {
    const item = TranslationDiffItemSchema.parse({
      key: 'objects.account.label',
      status: 'stale',
      locale: 'zh-CN',
      sourceHash: 'sha256:abc123',
    });
    expect(item.sourceHash).toBe('sha256:abc123');
  });

  it('should accept diff item with AI suggestion fields', () => {
    const item: TranslationDiffItem = TranslationDiffItemSchema.parse({
      key: 'objects.account.fields.website.label',
      status: 'missing',
      locale: 'zh-CN',
      aiSuggested: '网站',
      aiConfidence: 0.92,
    });
    expect(item.aiSuggested).toBe('网站');
    expect(item.aiConfidence).toBe(0.92);
  });

  it('should reject AI confidence above 1', () => {
    expect(() =>
      TranslationDiffItemSchema.parse({
        key: 'objects.account.label',
        status: 'missing',
        locale: 'en',
        aiConfidence: 1.5,
      }),
    ).toThrow();
  });

  it('should reject AI confidence below 0', () => {
    expect(() =>
      TranslationDiffItemSchema.parse({
        key: 'objects.account.label',
        status: 'missing',
        locale: 'en',
        aiConfidence: -0.1,
      }),
    ).toThrow();
  });
});

// ============================================================================
// TranslationCoverageResultSchema
// ============================================================================

describe('TranslationCoverageResultSchema', () => {
  it('should accept a full coverage result', () => {
    const result: TranslationCoverageResult = TranslationCoverageResultSchema.parse({
      locale: 'zh-CN',
      totalKeys: 120,
      translatedKeys: 105,
      missingKeys: 12,
      redundantKeys: 3,
      staleKeys: 0,
      coveragePercent: 87.5,
      items: [
        { key: 'objects.account.fields.website.label', status: 'missing', objectName: 'account', locale: 'zh-CN' },
        { key: 'messages.old_key', status: 'redundant', locale: 'zh-CN' },
      ],
    });

    expect(result.locale).toBe('zh-CN');
    expect(result.totalKeys).toBe(120);
    expect(result.translatedKeys).toBe(105);
    expect(result.missingKeys).toBe(12);
    expect(result.redundantKeys).toBe(3);
    expect(result.staleKeys).toBe(0);
    expect(result.coveragePercent).toBe(87.5);
    expect(result.items).toHaveLength(2);
    expect(result.items[0].status).toBe('missing');
  });

  it('should accept a scoped coverage result for a single object', () => {
    const result = TranslationCoverageResultSchema.parse({
      locale: 'de',
      objectName: 'account',
      totalKeys: 15,
      translatedKeys: 15,
      missingKeys: 0,
      redundantKeys: 0,
      staleKeys: 0,
      coveragePercent: 100,
      items: [],
    });

    expect(result.objectName).toBe('account');
    expect(result.coveragePercent).toBe(100);
    expect(result.items).toHaveLength(0);
  });

  it('should reject result with negative counts', () => {
    expect(() =>
      TranslationCoverageResultSchema.parse({
        locale: 'en',
        totalKeys: -1,
        translatedKeys: 0,
        missingKeys: 0,
        redundantKeys: 0,
        staleKeys: 0,
        coveragePercent: 0,
        items: [],
      }),
    ).toThrow();
  });

  it('should reject result with coverage percent above 100', () => {
    expect(() =>
      TranslationCoverageResultSchema.parse({
        locale: 'en',
        totalKeys: 10,
        translatedKeys: 10,
        missingKeys: 0,
        redundantKeys: 0,
        staleKeys: 0,
        coveragePercent: 101,
        items: [],
      }),
    ).toThrow();
  });

  it('should accept result with breakdown', () => {
    const result: TranslationCoverageResult = TranslationCoverageResultSchema.parse({
      locale: 'zh-CN',
      totalKeys: 100,
      translatedKeys: 80,
      missingKeys: 20,
      redundantKeys: 0,
      staleKeys: 0,
      coveragePercent: 80,
      items: [],
      breakdown: [
        { group: 'fields', totalKeys: 60, translatedKeys: 50, coveragePercent: 83.3 },
        { group: 'views', totalKeys: 20, translatedKeys: 15, coveragePercent: 75 },
        { group: 'actions', totalKeys: 10, translatedKeys: 10, coveragePercent: 100 },
        { group: 'messages', totalKeys: 10, translatedKeys: 5, coveragePercent: 50 },
      ],
    });
    expect(result.breakdown).toHaveLength(4);
    expect(result.breakdown![0].group).toBe('fields');
    expect(result.breakdown![0].coveragePercent).toBe(83.3);
    expect(result.breakdown![2].coveragePercent).toBe(100);
  });

  it('should accept result without breakdown (optional)', () => {
    const result = TranslationCoverageResultSchema.parse({
      locale: 'en',
      totalKeys: 10,
      translatedKeys: 10,
      missingKeys: 0,
      redundantKeys: 0,
      staleKeys: 0,
      coveragePercent: 100,
      items: [],
    });
    expect(result.breakdown).toBeUndefined();
  });
});

// ============================================================================
// CoverageBreakdownEntrySchema
// ============================================================================

describe('CoverageBreakdownEntrySchema', () => {
  it('should accept a valid breakdown entry', () => {
    const entry: CoverageBreakdownEntry = CoverageBreakdownEntrySchema.parse({
      group: 'fields',
      totalKeys: 50,
      translatedKeys: 45,
      coveragePercent: 90,
    });
    expect(entry.group).toBe('fields');
    expect(entry.totalKeys).toBe(50);
    expect(entry.translatedKeys).toBe(45);
    expect(entry.coveragePercent).toBe(90);
  });

  it('should reject breakdown entry with negative totalKeys', () => {
    expect(() =>
      CoverageBreakdownEntrySchema.parse({
        group: 'fields',
        totalKeys: -1,
        translatedKeys: 0,
        coveragePercent: 0,
      }),
    ).toThrow();
  });

  it('should reject breakdown entry with coverage above 100', () => {
    expect(() =>
      CoverageBreakdownEntrySchema.parse({
        group: 'fields',
        totalKeys: 10,
        translatedKeys: 10,
        coveragePercent: 101,
      }),
    ).toThrow();
  });
});

// ── `validationMessages` retired in 17.0.0 (#4667, ADR-0049) ────────────────
describe('retired translation.validationMessages', () => {
  it('rejects the group at BOTH doors — bundle entry and registered item', () => {
    // #3778's original guard ran on the item door only, which is exactly how
    // this key survived in file-authored bundles. It now lives in the shared
    // `translationDataShape()`, so retiring it closes both at once — that
    // symmetry is what these two assertions pin.
    const payload = { validationMessages: { discount_limit: '折扣不能超过40%' } };
    expect(() => TranslationDataSchema.parse(payload))
      .toThrow(/validationMessages.*removed.*17\.0\.0/s);
    expect(() => TranslationItemSchema.parse({ name: 'zh_cn', locale: 'zh-CN', ...payload }))
      .toThrow(/validationMessages.*removed.*17\.0\.0/s);
  });

  it('points at the rule, which is where a validation message actually renders', () => {
    expect(() => TranslationDataSchema.parse({ validationMessages: { x: 'y' } }))
      .toThrow(/object\.validations\[\]\.message/s);
  });

  /**
   * The tombstone stopped at "author it on the rule" while the rule's own text
   * had no translation route at all — true when written, and the reason a
   * `zh-CN` deployment read author-written refusals in English. There is a
   * route now, and a tombstone that does not name it sends an author to a dead
   * end a second time.
   */
  it('names the live replacement group as well as the authoring site', () => {
    for (const payload of [{ validationMessages: { x: 'y' } }, { errors: { x: 'y' } }]) {
      let msg = '';
      try { TranslationDataSchema.parse(payload); } catch (e) { msg = String(e); }
      expect(msg).toMatch(/_validations\.<rule_name>\.message/s);
      // …and stays free of internal issue ids: this text is printed AT the
      // author, verbatim, where `#NNNN` resolves to nothing (check:doc-authoring).
      expect(msg).not.toMatch(/#\d{3,}/);
    }
  });

  it('the retired `errors` dialect no longer signposts a dead key', () => {
    // #3778 retired `errors` by telling authors to use `validationMessages` —
    // a signpost into another unread group. Taking that advice moved content
    // from one dead place to another. The replacement guidance must NOT name
    // `validationMessages`.
    let msg = '';
    try { TranslationDataSchema.parse({ errors: { x: 'y' } }); } catch (e) { msg = String(e); }
    expect(msg).toMatch(/`errors` is the retired object-first dialect/s);
    expect(msg).not.toMatch(/use 'validationMessages'/s);
    expect(msg).toMatch(/object\.validations\[\]\.message/s);
  });

  it('still accepts the live sibling groups', () => {
    expect(() => TranslationDataSchema.parse({
      messages: { 'common.save': '保存' },
      apps: { crm: { label: 'CRM' } },
    })).not.toThrow();
  });
});

// ──────────────────────────────────────────────────────────────────────────
// `_views.<view>.title` — a form view's heading (`FormViewSchema.title`),
// RETIRED in protocol 19 (ADR-0159 D8): a form's heading is `forms.NAME.title`
// ──────────────────────────────────────────────────────────────────────────
describe('`objects.<object>._views.<view>.title`, the key a form view\'s title was translated through', () => {
  const parse = (view: unknown) =>
    ObjectTranslationDataSchema.safeParse({ label: 'Lead', _views: { web_to_lead: view } });

  // [ADR-0159 D8] Accepted as its own key until protocol 19; tombstoned now,
  // with the prescription naming the `forms` address. The `label` beside it stays.
  it('refuses `title` at its own path with the D8 prescription; the view\'s `label` stays', () => {
    const result = parse({ label: '网页线索', title: '联系我们' });
    expect(result.success).toBe(false);
    const issue = result.error?.issues.find((i) => i.path.join('.') === '_views.web_to_lead.title');
    expect(issue?.message, JSON.stringify(result.error?.issues)).toMatch(
      /^`translation\.objects\.OBJECT\._views\.KEY\.title` was removed in @objectstack\/spec 19\.0\.0 \(ADR-0159 D8\)/,
    );
    expect(issue?.message).toContain("forms['OBJECT.KEY'].title");
    expect(parse({ label: '网页线索' }).success).toBe(true);
  });

  // [ADR-0159 D8] Named as a rename onto `title` until protocol 19; the
  // neighbour now carries the same retirement prescription, never a rename
  // onto a key that is itself refused, and never onto `label`.
  it('a heading-shaped neighbour carries the retirement prescription, not a rename', () => {
    const result = parse({ heading: '联系我们' });
    expect(result.success).toBe(false);
    const text = JSON.stringify(result.error?.issues);
    expect(text).toContain("forms['OBJECT.KEY'].title");
    expect(text).not.toContain('`heading` → `title`');
    expect(text).not.toContain('`heading` → `label`');
  });

  it('CONTROL: the entry stays closed — a key it does not declare is still refused', () => {
    const result = parse({ subtitle: 'x' });
    expect(result.success).toBe(false);
    expect(result.error?.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
  });
});

// ============================================================================
// `objects.<object>._sections.<section>.fields.<field>` — a form section
// entry's override copy
// ============================================================================

describe('form section entry copy, addressable under its section by the entry\'s `field`', () => {
  const parse = (fields: unknown) =>
    ObjectTranslationDataSchema.safeParse({ _sections: { submitter: { label: '关于您', fields } } });

  it('accepts `label`, `placeholder` and `helpText` keyed by the entry\'s `field`', () => {
    const result = parse({ contact_name: { label: '您的姓名', placeholder: '张三', helpText: '与证件一致' } });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.success && result.data._sections?.submitter.fields?.contact_name).toEqual({
      label: '您的姓名', placeholder: '张三', helpText: '与证件一致',
    });
  });

  it('stays `.strict()` — an invented key is refused', () => {
    const result = parse({ contact_name: { lable: 'x' } });
    expect(result.success).toBe(false);
    expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message).toContain('→ `label`');
  });

  it('sends `help` to `helpText`, the spelling a section entry declares', () => {
    const result = parse({ contact_name: { help: 'x' } });
    expect(result.success).toBe(false);
    expect(result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message)
      .toContain('`help` → `helpText`');
  });
});
