import { describe, it, expect } from 'vitest';
import { SeedSchema, SeedMode, SeedColumnSchema, defineSeed, type Seed } from './seed.zod';
import { ColumnApplyOnSchema } from './column-apply-on.zod';
import { FieldMappingEntrySchema } from '../api/export.zod';

describe('SeedMode', () => {
  it('should accept valid dataset modes', () => {
    const validModes = ['update', 'upsert', 'ignore'];
    
    validModes.forEach(mode => {
      expect(() => SeedMode.parse(mode)).not.toThrow();
    });
  });

  // [#34613] The two unkeyed modes are retired (ADR-0049 enforce-or-remove):
  // each refusal names the mode, the version and the keyed fix.
  it.each([
    ['insert', /`seed\.mode: 'insert'` was removed in @objectstack\/spec 19\.0\.0.*every replay.*inserted each record again.*`mode: 'ignore'`.*`externalId`/s],
    ['replace', /`seed\.mode: 'replace'` was removed in @objectstack\/spec 19\.0\.0.*no load ever clears one.*`mode: 'ignore'`.*`externalId`/s],
  ])('refuses the retired mode %s with its prescription', (mode, prescription) => {
    expect(() => SeedMode.parse(mode)).toThrow(prescription);
    const parsed = SeedSchema.safeParse({ object: 'task', mode, records: [{ name: 'a' }] });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(['mode']);
    expect(parsed.error?.issues[0]?.message).toMatch(prescription);
  });

  it('should reject invalid modes', () => {
    expect(() => SeedMode.parse('merge')).toThrow();
    expect(() => SeedMode.parse('delete')).toThrow();
    expect(() => SeedMode.parse('')).toThrow();
  });
});

describe('SeedSchema', () => {
  it('should accept valid minimal dataset', () => {
    const validDataset: Seed = {
      object: 'user',
      records: [
        { name: 'John', email: 'john@example.com' },
        { name: 'Jane', email: 'jane@example.com' }
      ]
    };

    expect(() => SeedSchema.parse(validDataset)).not.toThrow();
  });

  it('should accept dataset with all fields', () => {
    const fullDataset: Seed = {
      object: 'account',
      externalId: 'code',
      mode: 'upsert',
      env: ['prod', 'dev', 'test'],
      records: [
        { code: 'ACC001', name: 'Acme Corp' },
        { code: 'ACC002', name: 'Beta Inc' }
      ]
    };

    expect(() => SeedSchema.parse(fullDataset)).not.toThrow();
  });

  it('should apply default values', () => {
    const dataset = SeedSchema.parse({
      object: 'product',
      records: [{ name: 'Widget' }]
    });

    expect(dataset.externalId).toBe('name');
    // Create-only by default (ruling 6631016988 on #30081): a replay inserts
    // the missing rows and leaves an existing row as the customer left it.
    expect(dataset.mode).toBe('ignore');
    expect(dataset.env).toEqual(['prod', 'dev', 'test']);
  });

  it('keeps every authored mode as written — only an omitted mode takes the default', () => {
    for (const mode of ['update', 'upsert', 'ignore'] as const) {
      expect(SeedSchema.parse({ object: 'product', mode, records: [] }).mode).toBe(mode);
    }
  });

  it('should validate object name format (snake_case)', () => {
    expect(() => SeedSchema.parse({
      object: 'valid_object_name',
      records: []
    })).not.toThrow();

    expect(() => SeedSchema.parse({
      object: 'InvalidObject',
      records: []
    })).toThrow();

    expect(() => SeedSchema.parse({
      object: 'invalid-object',
      records: []
    })).toThrow();
  });

  it('should accept different modes', () => {
    const modes: Array<Seed['mode']> = ['update', 'upsert', 'ignore'];
    
    modes.forEach(mode => {
      const dataset = SeedSchema.parse({
        object: 'test_object',
        mode,
        records: []
      });
      expect(dataset.mode).toBe(mode);
    });
  });

  it('should accept environment scopes', () => {
    const dataset1 = SeedSchema.parse({
      object: 'test_object',
      env: ['dev'],
      records: []
    });
    expect(dataset1.env).toEqual(['dev']);

    const dataset2 = SeedSchema.parse({
      object: 'test_object',
      env: ['prod', 'test'],
      records: []
    });
    expect(dataset2.env).toEqual(['prod', 'test']);
  });

  it('should reject invalid environment values', () => {
    expect(() => SeedSchema.parse({
      object: 'test_object',
      env: ['production'],
      records: []
    })).toThrow();

    expect(() => SeedSchema.parse({
      object: 'test_object',
      env: ['staging'],
      records: []
    })).toThrow();
  });

  it('should accept empty records array', () => {
    const dataset = SeedSchema.parse({
      object: 'empty_table',
      records: []
    });

    expect(dataset.records).toEqual([]);
  });

  it('should accept records with various data types', () => {
    const dataset = SeedSchema.parse({
      object: 'mixed_data',
      records: [
        {
          string: 'text',
          number: 42,
          boolean: true,
          null_value: null,
          object: { nested: 'value' },
          array: [1, 2, 3]
        }
      ]
    });

    expect(dataset.records[0]).toHaveProperty('string', 'text');
    expect(dataset.records[0]).toHaveProperty('number', 42);
    expect(dataset.records[0]).toHaveProperty('boolean', true);
  });

  it('should validate externalId field name', () => {
    const validExternalIds = ['name', 'code', 'external_id', 'username', 'slug'];

    validExternalIds.forEach(externalId => {
      expect(() => SeedSchema.parse({
        object: 'test_object',
        externalId,
        records: []
      })).not.toThrow();
    });
  });

  it('should accept a composite externalId (join-table natural key)', () => {
    const dataset = SeedSchema.parse({
      object: 'team_project_membership',
      externalId: ['team', 'project'],
      mode: 'ignore',
      records: [{ team: 'Experience', project: 'Website Relaunch' }],
    });

    expect(dataset.externalId).toEqual(['team', 'project']);
    expect(dataset.mode).toBe('ignore');
  });

  it('should reject an empty composite externalId', () => {
    expect(() => SeedSchema.parse({
      object: 'test_object',
      externalId: [],
      records: [],
    })).toThrow();
  });

  it('should handle seed data use case', () => {
    const seedData = SeedSchema.parse({
      object: 'country',
      externalId: 'code',
      mode: 'upsert',
      env: ['prod', 'dev', 'test'],
      records: [
        { code: 'US', name: 'United States' },
        { code: 'CA', name: 'Canada' },
        { code: 'MX', name: 'Mexico' }
      ]
    });

    expect(seedData.records).toHaveLength(3);
    expect(seedData.mode).toBe('upsert');
  });

  it('should handle demo data use case', () => {
    const demoData = SeedSchema.parse({
      object: 'project',
      externalId: 'name',
      mode: 'ignore',
      env: ['dev'],
      records: [
        { name: 'Demo Project 1', status: 'active' },
        { name: 'Demo Project 2', status: 'completed' }
      ]
    });

    expect(demoData.env).toEqual(['dev']);
    expect(demoData.mode).toBe('ignore');
  });

  it('should handle test data use case', () => {
    const testData = SeedSchema.parse({
      object: 'test_user',
      mode: 'ignore',
      env: ['test'],
      records: [
        { name: 'Test User', email: 'test@example.com' }
      ]
    });

    expect(testData.env).toEqual(['test']);
    expect(testData.mode).toBe('ignore');
  });

  it('should reject dataset without required fields', () => {
    expect(() => SeedSchema.parse({
      records: []
    })).toThrow();

    expect(() => SeedSchema.parse({
      object: 'test_object'
    })).toThrow();
  });

  it('should reject invalid mode value', () => {
    expect(() => SeedSchema.parse({
      object: 'test_object',
      mode: 'invalid_mode',
      records: []
    })).toThrow();
  });

  // ── Locale scope (#16510) ────────────────────────────────────────────────
  //
  // The shape is `strictObject`, so before this key existed an app could not
  // add it at all: `locale` was REJECTED, and the only place to select between
  // two language markets' datasets was application code, at config-assembly
  // time. These pin the accept/reject behaviour that changed.

  describe('locale scope', () => {
    const withLocale = (locale: unknown) =>
      SeedSchema.safeParse({ object: 'plan', locale, records: [] });

    it('accepts a locale scope', () => {
      // Key REACHABILITY: the shape is strict, so a key it does not declare
      // surfaces as `unrecognized_keys`. Assert the WHOLE parse succeeds, so
      // this cannot pass while the key is rejected for some other reason.
      const parsed = withLocale(['zh-CN']);
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data.locale).toEqual(['zh-CN']);
    });

    it('accepts a multi-locale scope', () => {
      const parsed = withLocale(['en', 'en-GB']);
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data.locale).toEqual(['en', 'en-GB']);
    });

    it('leaves locale ABSENT when it is not written — absence is "every locale"', () => {
      // Deliberately NOT defaulted the way `env` is: locales are open-ended
      // BCP-47 tags with no enumerable universe to spell out as a default, so
      // the unrestricted spelling has to be absence.
      const parsed = SeedSchema.parse({ object: 'plan', records: [] });
      expect(parsed.locale).toBeUndefined();
      expect('locale' in parsed).toBe(false);
    });

    it('rejects an empty locale array — a dataset that applies nowhere is a mistake', () => {
      expect(withLocale([]).success).toBe(false);
    });

    it('rejects a bare string — the scope is a LIST, like env', () => {
      expect(withLocale('zh-CN').success).toBe(false);
    });

    it('points the plural and language spellings at `locale`', () => {
      for (const alias of ['locales', 'language', 'languages']) {
        const parsed = SeedSchema.safeParse({
          object: 'plan',
          [alias]: ['zh-CN'],
          records: [],
        });
        expect(parsed.success, `${alias} should be rejected`).toBe(false);
        const message = parsed.success ? '' : JSON.stringify(parsed.error.issues);
        expect(message, `${alias} should be pointed at \`locale\``).toContain('locale');
      }
    });
  });

  // ── Fallback locale set ──────────────────────────────────────────────────
  //
  // `fallback: true` marks the set an organization receives when its locale
  // matches no locale-scoped set of the object. The loader decides when it
  // loads; the schema owns the one per-dataset rule: the marker needs `locale`.

  describe('fallback locale set', () => {
    const withFallback = (extra: Record<string, unknown>) =>
      SeedSchema.safeParse({ object: 'price_book', records: [], ...extra });

    it('accepts `fallback: true` on a locale-scoped dataset, and keeps it', () => {
      // Value reachability: the WHOLE parse succeeds, not only "no unrecognized key".
      const parsed = withFallback({ locale: ['en', 'en-US'], fallback: true });
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data.fallback).toBe(true);
      expect(parsed.success && parsed.data.locale).toEqual(['en', 'en-US']);
    });

    it('is optional with no default: a seed without it parses to no key', () => {
      const parsed = SeedSchema.parse({ object: 'price_book', locale: ['zh-CN'], records: [] });
      expect('fallback' in parsed).toBe(false);
    });

    it('refuses `fallback: true` with no `locale`, at the fallback key, naming the fix', () => {
      const parsed = withFallback({ fallback: true });
      expect(parsed.success).toBe(false);
      const issue = !parsed.success ? parsed.error.issues[0] : undefined;
      expect(issue?.code).toBe('custom');
      expect(issue?.path).toEqual(['fallback']);
      expect(issue?.message.split('. ')[0]).toBe('`fallback: true` needs `locale`');
    });

    it('takes only `true`: `false` and a string are refused at the key', () => {
      for (const value of [false, 'true', 1]) {
        const parsed = withFallback({ locale: ['en'], fallback: value });
        expect(parsed.success, `fallback: ${JSON.stringify(value)}`).toBe(false);
        expect(!parsed.success && parsed.error.issues[0]?.path).toEqual(['fallback']);
      }
    });

    it('defineSeed carries the marker onto the seed and refuses it without a locale', () => {
      const PriceBook = { name: 'price_book', fields: { name: { type: 'text' } } } as const;
      const seed = defineSeed(PriceBook, { locale: ['en'], fallback: true, records: [{ name: 'Standard' }] });
      expect(seed.fallback).toBe(true);
      expect(() => defineSeed(PriceBook, { fallback: true, records: [{ name: 'Standard' }] }))
        .toThrow(/fallback: true` needs `locale`/);
    });
  });

  describe('rows the app needs (#48059)', () => {
    const seed = (extra: object) => SeedSchema.safeParse({ object: 'erp_setting', records: [], ...extra });

    it('takes `sample: false` and keeps it; without it there is no key', () => {
      expect(seed({ sample: false })).toMatchObject({ success: true, data: { sample: false } });
      expect('sample' in SeedSchema.parse({ object: 'erp_setting', records: [] })).toBe(false);
      const Setting = { name: 'erp_setting', fields: { name: { type: 'text' } } } as const;
      expect(defineSeed(Setting, { sample: false, records: [{ name: 'default' }] }).sample).toBe(false);
    });

    it('takes only `false`', () => {
      for (const value of [true, 'false', 0, null]) {
        const parsed = seed({ sample: value });
        expect(!parsed.success && parsed.error.issues[0]?.path, `sample: ${JSON.stringify(value)}`).toEqual(['sample']);
      }
    });

    it('names the key to an author who wrote another word for it', () => {
      for (const extra of [{ essential: true }, { needed: true }, { sample: true }]) {
        const parsed = seed(extra);
        expect(!parsed.success && parsed.error.issues[0]?.message, JSON.stringify(extra)).toContain('declare `sample: false`. For sample data, omit the key.');
      }
    });
  });

  // ── Column policies (#25761) ─────────────────────────────────────────────
  //
  // `columns.<field>.applyOn: 'create'` is the import door's create-only column
  // (`FieldMappingEntry.applyOn`) on a seed dataset: one vocabulary, one schema.

  describe('column policies (columns.<field>.applyOn)', () => {
    const withColumns = (columns: unknown) =>
      SeedSchema.safeParse({ object: 'clm_instalment', columns, records: [] });

    it.each(['create', 'always'] as const)('accepts applyOn %s, the whole parse green', (applyOn) => {
      const parsed = withColumns({ status: { applyOn } });
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data.columns).toEqual({ status: { applyOn } });
    });

    it('defaults a declared column to always, and leaves the map ABSENT when it is not written', () => {
      const declared = withColumns({ status: {} });
      expect(declared.success && declared.data.columns).toEqual({ status: { applyOn: 'always' } });
      const parsed = SeedSchema.parse({ object: 'clm_instalment', records: [] });
      expect('columns' in parsed).toBe(false);
    });

    it('refuses a value outside create / always at the applyOn path', () => {
      const parsed = withColumns({ status: { applyOn: 'insert' } });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]).toMatchObject({ code: 'invalid_value', path: ['columns', 'status', 'applyOn'] });
    });

    it('refuses an unknown key on a column — the policy shape is closed', () => {
      const parsed = withColumns({ status: { applyOn: 'create', writeOnce: true } });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]).toMatchObject({ code: 'unrecognized_keys', path: ['columns', 'status'] });
    });

    it('points a dataset-level applyOn at columns', () => {
      const parsed = SeedSchema.safeParse({ object: 'clm_instalment', applyOn: 'create', records: [] });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]).toMatchObject({ code: 'unrecognized_keys' });
      expect(parsed.error?.issues[0]?.message).toContain('`columns`');
    });

    it('is the import door\'s vocabulary: one enum, the same values and default on both doors', () => {
      expect(ColumnApplyOnSchema.options).toEqual(['create', 'always']);
      for (const value of [...ColumnApplyOnSchema.options, 'insert', 'never', '']) {
        const seedColumn = SeedColumnSchema.safeParse({ applyOn: value }).success;
        const importEntry = FieldMappingEntrySchema.safeParse({ sourceField: 'a', targetField: 'b', applyOn: value }).success;
        expect(seedColumn, `seed column, applyOn ${JSON.stringify(value)}`).toBe(importEntry);
      }
      expect(SeedColumnSchema.parse({}).applyOn).toBe(FieldMappingEntrySchema.parse({ sourceField: 'a', targetField: 'b' }).applyOn);
    });
  });

  it('should handle large datasets', () => {
    const largeDataset = SeedSchema.parse({
      object: 'bulk_data',
      records: Array.from({ length: 1000 }, (_, i) => ({
        id: i,
        name: `Record ${i}`
      }))
    });

    expect(largeDataset.records).toHaveLength(1000);
  });
});

/**
 * `Seed.dependsOn` — the objects a dataset loads after. The schema holds each
 * name to an object machine name; `defineSeed` refuses the one declaration it
 * can judge alone (the dataset's own object). The refusals that need the whole
 * load (a name the load does not seed, an edge that closes a cycle) are the
 * seed loader's, pinned in `@objectstack/metadata-protocol`
 * (`seed-loader-depends-on-33812.test.ts`).
 */
const Rating = {
  name: 'crm_customer_rating',
  fields: { name: { type: 'text' }, total_score: { type: 'number' } },
} as const;

describe('SeedSchema.dependsOn', () => {
  it('is an authorable key: a list of object names parses and is kept', () => {
    const parsed = SeedSchema.safeParse({ object: 'crm_customer_rating', records: [], dependsOn: ['crm_rating_band'] });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.dependsOn).toEqual(['crm_rating_band']);
  });

  it('is optional, with no default: a seed without it parses to no key', () => {
    const parsed = SeedSchema.safeParse({ object: 'crm_customer_rating', records: [] });
    expect(parsed.success).toBe(true);
    expect(parsed.success && 'dependsOn' in parsed.data).toBe(false);
  });

  it('refuses a name that is not an object machine name', () => {
    const parsed = SeedSchema.safeParse({ object: 'crm_customer_rating', records: [], dependsOn: ['CrmRatingBand'] });
    expect(parsed.success).toBe(false);
    expect(!parsed.success && parsed.error.issues[0]?.path).toEqual(['dependsOn', 0]);
  });

  it('refuses a single string where the list belongs', () => {
    const parsed = SeedSchema.safeParse({ object: 'crm_customer_rating', records: [], dependsOn: 'crm_rating_band' });
    expect(parsed.success).toBe(false);
    expect(!parsed.success && parsed.error.issues[0]?.path).toEqual(['dependsOn']);
  });
});

describe('defineSeed: dependsOn', () => {
  it('carries the declared objects onto the seed', () => {
    const seed = defineSeed(Rating, { dependsOn: ['crm_rating_band'], records: [{ name: 'Acme' }] });
    expect(seed.dependsOn).toEqual(['crm_rating_band']);
  });

  it('refuses a dataset that names its own object, naming it', () => {
    expect(() => defineSeed(Rating, { dependsOn: ['crm_customer_rating'], records: [{ name: 'Acme' }] }))
      .toThrow(/defineSeed\('crm_customer_rating'\).*dependsOn/);
  });
});
