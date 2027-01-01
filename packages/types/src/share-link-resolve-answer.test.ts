// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#26991] The share-link resolve answer builder, on its own. Both mounts of
 * the route are pinned through their real entries in
 * `runtime/src/domains/share-links-field-projection.test.ts`; this file holds
 * the builder's boundary and its redaction to their shapes.
 */

import { describe, it, expect } from 'vitest';
import type { ResolveShareLinkResult } from '@objectstack/spec/contracts';
import {
  buildShareLinkResolveAnswer, projectSharedRecordFields, readSharedRecordUnitLabels, redactSharedRecord,
} from './share-link-resolve-answer.js';

const SCHEMA = {
  name: 'deal',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' },
    title: { name: 'title', label: 'Deal Name', type: 'text', required: true, maxLength: 80 },
    stage: {
      name: 'stage',
      label: 'Stage',
      type: 'select',
      multiple: true,
      options: [{ value: 'open', label: 'Open', color: '#000', default: true, visibleWhen: 'x' }],
    },
    amount: { name: 'amount', type: 'currency', currencyConfig: { currencyMode: 'dynamic', defaultCurrency: 'CNY' } },
    account: { name: 'account', label: 'Account', type: 'lookup', reference: 'account', displayField: 'name', lookupFilters: [] },
    secret: { name: 'secret', label: 'Secret', type: 'text' },
    never_served: { name: 'never_served', label: 'Never Served', type: 'text' },
  },
};

const RESOLVED = {
  link: {
    id: 'shl_1',
    token: 'tok',
    object_name: 'deal',
    record_id: 'd1',
    permission: 'view',
    audience: 'public',
    expires_at: null,
    label: null,
    created_at: '2026-10-28T00:00:00.000Z',
    password_hash: 'hash',
    email_allowlist: ['a@example.test'],
    created_by: 'usr_1',
  },
  redactFields: ['secret'],
} as unknown as ResolveShareLinkResult;

const RECORD = { id: 'd1', title: 'T', stage: ['open'], amount: 3, account: 'a1', secret: 's', computed_extra: 1 };

describe('[#26991] buildShareLinkResolveAnswer', () => {
  it('projects exactly the served keys the object declares, redacted ones excluded', () => {
    const answer = buildShareLinkResolveAnswer(RECORD, RESOLVED, SCHEMA);
    expect(answer.record).toEqual({ id: 'd1', title: 'T', stage: ['open'], amount: 3, account: 'a1', computed_extra: 1 });
    expect(Object.keys(answer.fields).sort()).toEqual(['account', 'amount', 'id', 'stage', 'title']);
  });

  it('carries only the display keys of each field', () => {
    const { fields } = buildShareLinkResolveAnswer(RECORD, RESOLVED, SCHEMA);
    expect(fields.title).toEqual({ label: 'Deal Name', type: 'text' });
    expect(fields.stage).toEqual({ label: 'Stage', type: 'select', multiple: true, options: [{ value: 'open', label: 'Open', color: '#000' }] });
    expect(fields.amount).toEqual({ type: 'currency', currencyConfig: { currencyMode: 'dynamic', defaultCurrency: 'CNY' } });
    expect(fields.account).toEqual({ label: 'Account', type: 'lookup', reference: 'account', displayField: 'name' });
  });

  it('serves the nine link columns and never the hash, the allowlist or the creator (an unlabelled object adds no object_label)', () => {
    const { link, redactFields } = buildShareLinkResolveAnswer(RECORD, RESOLVED, SCHEMA);
    expect(Object.keys(link).sort()).toEqual(
      ['audience', 'created_at', 'expires_at', 'id', 'label', 'object_name', 'permission', 'record_id', 'token'],
    );
    expect(redactFields).toEqual(['secret']);
  });

  it('an object schema the engine cannot return projects nothing', () => {
    expect(buildShareLinkResolveAnswer(RECORD, RESOLVED, undefined).fields).toEqual({});
    expect(projectSharedRecordFields({ name: 'deal' }, RECORD, [])).toEqual({});
  });

  it('a redacted key is skipped even when the record still carries it', () => {
    expect(Object.keys(projectSharedRecordFields(SCHEMA, { secret: 's', id: 'd1' }, ['secret']))).toEqual(['id']);
  });
});

describe('[#26991] redactSharedRecord keeps the redaction both mounts served', () => {
  it('strips the named keys, and from each object of a top-level array', () => {
    expect(redactSharedRecord({ a: 1, b: 2 }, ['b'])).toEqual({ a: 1 });
    expect(redactSharedRecord([{ a: 1, b: 2 }], ['b'])).toEqual([{ a: 1 }]);
  });

  it('returns the input itself when there is nothing to strip', () => {
    const record = { a: 1 };
    expect(redactSharedRecord(record, [])).toBe(record);
    expect(redactSharedRecord(null, ['a'])).toBeNull();
  });
});

describe('[#27188] a record-mode amount (ADR-0144 D2)', () => {
  const RECORD_SCHEMA = {
    name: 'deal',
    fields: {
      amount: { name: 'amount', type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
      currency_code: { name: 'currency_code', label: 'Currency', type: 'text', valueDomain: 'iso_4217_currency' },
    },
  };

  it('projects the currencyField pointer when the record carries the code field', () => {
    const fields = projectSharedRecordFields(RECORD_SCHEMA, { amount: 5, currency_code: 'EUR' }, []);
    expect(fields.amount.currencyConfig).toEqual({ currencyMode: 'record', currencyField: 'currency_code' });
    expect(fields.currency_code).toEqual({ label: 'Currency', type: 'text' });
  });

  it('never names a redacted code field', () => {
    const answer = buildShareLinkResolveAnswer(
      { amount: 5, currency_code: 'EUR' },
      { ...RESOLVED, redactFields: ['currency_code'] } as ResolveShareLinkResult,
      RECORD_SCHEMA,
    );
    expect(answer.record).toEqual({ amount: 5 });
    expect(answer.fields.amount.currencyConfig).toEqual({ currencyMode: 'record' });
    expect(answer.fields.currency_code).toBeUndefined();
  });
});

describe('the unit a value is in (ADR-0158)', () => {
  const UNIT_SCHEMA = {
    name: 'order',
    fields: {
      weight: { name: 'weight', type: 'number', unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
      quantity: { name: 'quantity', type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code' } },
      unit_code: { name: 'unit_code', type: 'text' },
      pack_unit: { name: 'pack_unit', type: 'text', unitConfig: { unitMode: 'code' } },
      note: { name: 'note', type: 'text' },
    },
  };
  const ROW = { weight: 18.5, quantity: 4, unit_code: 'BOX_12', pack_unit: 'H87', note: 'KGM', organization_id: 'org_a' };
  const NO_REDACTION = { ...RESOLVED, redactFields: [] } as ResolveShareLinkResult;
  const NOTHING_HIDDEN = { withheld: new Set<string>(), masked: {} };
  const unitsOf = (fields: Record<string, { unit?: unknown }>) =>
    Object.fromEntries(Object.entries(fields).flatMap(([name, field]) => (field.unit ? [[name, field.unit]] : [])));

  it('names standard units with no read, and leaves an organization\'s own code bare until its name is handed in', () => {
    expect(unitsOf(buildShareLinkResolveAnswer(ROW, NO_REDACTION, UNIT_SCHEMA).fields)).toEqual({
      weight: { code: 'KGM', label: 'kilogram' },
      quantity: { code: 'BOX_12' },
      unit_code: { code: 'BOX_12' },
      pack_unit: { code: 'H87', label: 'piece' },
    });
    const named = buildShareLinkResolveAnswer(ROW, NO_REDACTION, UNIT_SCHEMA, undefined, undefined, new Map([['BOX_12', 'Box of 12']]));
    expect(named.fields.quantity.unit).toEqual({ code: 'BOX_12', label: 'Box of 12' });
  });

  it('a masked unit field is no code: the quantity carries no unit', () => {
    const answer = buildShareLinkResolveAnswer(ROW, NO_REDACTION, {
      ...UNIT_SCHEMA,
      fields: { ...UNIT_SCHEMA.fields, unit_code: { ...UNIT_SCHEMA.fields.unit_code, maskingRule: { keepHead: 1, keepTail: 0 } } },
    });
    expect(answer.record).toMatchObject({ quantity: 4, unit_code: expect.stringContaining('*') });
    expect(answer.fields.quantity).not.toHaveProperty('unit');
    expect(answer.fields.unit_code).not.toHaveProperty('unit');
  });

  it('a blank code, and a quantity the record does not carry, name no unit', () => {
    const { fields } = buildShareLinkResolveAnswer({ quantity: 4, unit_code: ' ' }, NO_REDACTION, UNIT_SCHEMA);
    expect(unitsOf(fields)).toEqual({});
  });

  /** An engine that records its reads, over one organization unit. */
  function unitEngine(find: (object: string, options: any) => Promise<unknown>) {
    const reads: Array<{ object: string; options: any }> = [];
    return {
      reads,
      getSchema: (name: string) => (name === 'sys_unit' ? { name } : undefined),
      find: async (object: string, options: any) => { reads.push({ object, options }); return find(object, options); },
    };
  }
  const OWNER = { userId: 'usr_1', permissions: [] } as any;
  const read = (engine: any, over: Record<string, unknown> = {}) => readSharedRecordUnitLabels({
    record: ROW, resolved: NO_REDACTION, schema: UNIT_SCHEMA, shape: NOTHING_HIDDEN, engine, owner: async () => OWNER, ...over,
  } as any);

  it('reads only the organization codes the answer shows, in the record\'s organization, as the link\'s owner', async () => {
    const engine = unitEngine(async () => [{ code: 'BOX_12', label: 'Box of 12', retired: 0, organization_id: 'org_a' }]);
    expect(await read(engine)).toEqual(new Map([['BOX_12', 'Box of 12']]));
    expect(engine.reads).toEqual([
      { object: 'sys_unit', options: { where: { code: { $in: ['BOX_12'] }, organization_id: 'org_a' }, context: OWNER } },
    ]);
  });

  it('reads nothing for a unit field the link redacts, or when every unit is a standard one', async () => {
    const engine = unitEngine(async () => []);
    await read(engine, { resolved: { ...RESOLVED, redactFields: ['unit_code'] } });
    await read(engine, { record: { ...ROW, unit_code: 'KGM' } });
    expect(engine.reads).toEqual([]);
  });

  it('a read that is refused or fails names nothing and does not fail the answer', async () => {
    expect(await read(unitEngine(async () => { throw new Error('refused'); }))).toEqual(new Map());
    expect(await read(undefined)).toEqual(new Map());
  });
});

describe('the object label and the hidden flag', () => {
  const LABELLED = {
    name: 'deal',
    label: 'Deal',
    fields: {
      title: { name: 'title', label: 'Deal Name', type: 'text' },
      score: { name: 'score', label: 'Score', type: 'number', hidden: true },
      queue: { name: 'queue', label: 'Queue', type: 'text', hidden: true, system: true },
      shown: { name: 'shown', label: 'Shown', type: 'text', hidden: false },
    },
  };
  const ROW = { title: 'T', score: 7, queue: 'q', shown: 's' };
  const I18N = {
    getLocales: () => ['en', 'zh-CN'],
    getTranslations: (locale: string) =>
      locale === 'zh-CN' ? { objects: { deal: { label: '商机' } } } : { objects: {} },
    getDefaultLocale: () => 'en',
  };

  it('a field the object declares hidden reports hidden; any other field carries no flag', () => {
    const { fields } = buildShareLinkResolveAnswer(ROW, { ...RESOLVED, redactFields: [] } as ResolveShareLinkResult, LABELLED);
    expect(fields.score).toEqual({ label: 'Score', type: 'number', hidden: true });
    expect(fields.queue.hidden).toBe(true);
    expect(fields.title).not.toHaveProperty('hidden');
    expect(fields.shown).not.toHaveProperty('hidden');
  });

  it('link.object_label is the object label translated into the request locale', () => {
    const answer = buildShareLinkResolveAnswer(ROW, RESOLVED, LABELLED, {
      acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.8',
      i18n: I18N,
    });
    expect(answer.link.object_label).toBe('商机');
  });

  it('the declared label stands with no i18n service, a locale the bundle does not cover, or a throwing service', () => {
    expect(buildShareLinkResolveAnswer(ROW, RESOLVED, LABELLED).link.object_label).toBe('Deal');
    expect(buildShareLinkResolveAnswer(ROW, RESOLVED, LABELLED, { acceptLanguage: 'ja-JP', i18n: I18N }).link.object_label).toBe('Deal');
    const throwing = { ...I18N, getTranslations: () => { throw new Error('boom'); } };
    expect(buildShareLinkResolveAnswer(ROW, RESOLVED, LABELLED, { acceptLanguage: 'zh-CN', i18n: throwing }).link.object_label).toBe('Deal');
  });

  it('[#43800] a third-language reader reads the authored label unless the object\'s package declares a source language', () => {
    const labelIn = (acceptLanguage: string, declared: Record<string, string>) => buildShareLinkResolveAnswer(
      ROW, RESOLVED, { ...LABELLED, _packageId: 'com.example.crm' },
      { acceptLanguage, i18n: { ...I18N, getFallbackLocale: () => 'zh-CN', getPackageSourceLocale: (id: string) => declared[id] } },
    ).link.object_label;
    expect(labelIn('ja', {})).toBe('Deal');
    expect(labelIn('zh-CN', {})).toBe('商机');
    expect(labelIn('ja', { 'com.example.crm': 'en' })).toBe('商机');
  });

  it('with no Accept-Language the label is read in the i18n default locale, as the meta door reads it', () => {
    const zhDefault = { ...I18N, getDefaultLocale: () => 'zh-CN' };
    expect(buildShareLinkResolveAnswer(ROW, RESOLVED, LABELLED, { i18n: zhDefault }).link.object_label).toBe('商机');
  });

  it('an object that declares no label carries no object_label', () => {
    const answer = buildShareLinkResolveAnswer(ROW, RESOLVED, { name: 'deal', fields: LABELLED.fields }, { acceptLanguage: 'zh-CN', i18n: I18N });
    expect(answer.link).not.toHaveProperty('object_label');
  });
});

describe('the object label keeps a rename, as the meta door serves it (packagedBase)', () => {
  // The served schema carries the tenant's rename; the packaged declaration the
  // old label, which the deployment catalog translates.
  const RENAMED = { name: 'deal', label: 'Prospect', fields: {} };
  const I18N = {
    getLocales: () => ['en', 'zh-CN'],
    getTranslations: (locale: string) => (locale === 'zh-CN' ? { objects: { deal: { label: '商机' } } } : {}),
    getDefaultLocale: () => 'en',
  };
  const protocol = { getPackagedObjectBase: (name: string) => (name === 'deal' ? { name: 'deal', label: 'Deal' } : undefined) };

  it('a renamed object with a bundle entry for its packaged label keeps the rename', () => {
    const answer = buildShareLinkResolveAnswer({}, RESOLVED, RENAMED, { acceptLanguage: 'zh-CN', i18n: I18N, protocol });
    expect(answer.link.object_label).toBe('Prospect');
  });

  it('an object whose label is the packaged one is still translated', () => {
    const answer = buildShareLinkResolveAnswer({}, RESOLVED, { ...RENAMED, label: 'Deal' }, { acceptLanguage: 'zh-CN', i18n: I18N, protocol });
    expect(answer.link.object_label).toBe('商机');
  });

  it('a protocol that cannot answer the packaged base is read as no baseline known', () => {
    const throwing = { getPackagedObjectBase: () => { throw new Error('boom'); } };
    expect(buildShareLinkResolveAnswer({}, RESOLVED, RENAMED, { acceptLanguage: 'zh-CN', i18n: I18N, protocol: throwing }).link.object_label).toBe('商机');
  });
});

describe('[#46047] the word of an empty amount', () => {
  const ACCOUNT = {
    name: 'account',
    label: 'Account',
    fields: {
      credit_limit: { type: 'currency', label: 'Credit limit', nullLabel: 'Unlimited' },
      seats: { type: 'number', label: 'Seats', nullLabel: '' },
      secret_limit: { type: 'number', label: 'Secret limit', nullLabel: 'None agreed' },
      other: { type: 'number', label: 'Other', nullLabel: 'Not shown' },
    },
  };
  const ROW = { id: 'a1', credit_limit: null, seats: null, secret_limit: null };
  const RESOLVED = { link: { id: 'l', object_name: 'account' }, redactFields: ['secret_limit'] } as never;
  const i18n = {
    getLocales: () => ['en', 'zh-CN'],
    getDefaultLocale: () => 'en',
    getTranslations: (locale: string) => (locale === 'zh-CN'
      ? { objects: { account: { fields: { credit_limit: { label: '信用额度', nullLabel: '不限' } } } } }
      : {}),
  };

  it('is served in the request locale, for a field the record shows and no other; the entry gains nothing else', () => {
    const answer = buildShareLinkResolveAnswer(ROW, RESOLVED, ACCOUNT, { acceptLanguage: 'zh-CN', i18n });
    expect(answer.fields).toEqual({
      credit_limit: { label: 'Credit limit', type: 'currency', nullLabel: '不限' },
      seats: { label: 'Seats', type: 'number' },
    });
    expect(JSON.stringify(answer)).not.toMatch(/None agreed|Not shown/);
    expect(answer.record).toEqual({ id: 'a1', credit_limit: null, seats: null });
  });

  it('the authored word stands with no i18n service, or a throwing one', () => {
    const throwing = { ...i18n, getTranslations: () => { throw new Error('boom'); } };
    for (const request of [undefined, { acceptLanguage: 'zh-CN', i18n: throwing }]) {
      expect(buildShareLinkResolveAnswer(ROW, RESOLVED, ACCOUNT, request).fields.credit_limit.nullLabel).toBe('Unlimited');
    }
  });

  it('a word the environment changed keeps the change: the packaged word\'s translation is not laid over it', () => {
    const protocol = { getPackagedObjectBase: () => ACCOUNT };
    const changed = { ...ACCOUNT, fields: { ...ACCOUNT.fields, credit_limit: { ...ACCOUNT.fields.credit_limit, nullLabel: 'No cap' } } };
    expect(buildShareLinkResolveAnswer(ROW, RESOLVED, changed, { acceptLanguage: 'zh-CN', i18n, protocol }).fields.credit_limit.nullLabel).toBe('No cap');
  });
});
