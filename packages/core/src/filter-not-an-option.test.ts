// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
  filterValuesNotAnOption,
  NOT_AN_OPTION_MAX_OPTIONS,
  notAnOptionMembers,
  readReferenceValues,
  referenceValuesCompared,
  referenceValuesNotRecords,
  type FilterFieldDefinition,
  type ReferenceTargetReads,
} from './filter-not-an-option.js';

const STAGES = [
  { value: 'prospecting', label: 'Prospecting' },
  { value: 'closed_won', label: 'Closed Won' },
  { value: 'closed_lost', label: 'Closed Lost' },
];
const FIELDS: Record<string, FilterFieldDefinition> = {
  stage: { type: 'select', options: STAGES },
  阶段: { type: 'radio', options: [{ value: 'closed_won', label: '赢 单' }] },
  channels: { type: 'multiselect', options: [{ value: 'web', label: 'Website' }] },
  regions: { type: 'select', multiple: true, options: [{ value: 'emea', label: 'Europe' }] },
  // Two options read alike; `swapped` is labelled as `open` is stored.
  outcome: {
    type: 'select',
    options: [{ value: 'won', label: 'Closed' }, { value: 'lost', label: 'Closed' }, { value: 'open', label: 'Open' }, { value: 'swapped', label: 'open' }],
  },
  size: { type: 'select', options: Array.from({ length: NOT_AN_OPTION_MAX_OPTIONS + 1 }, (_, i) => ({ value: `s${i}`, label: `Size ${i}` })) },
  bare: { type: 'select', options: ['red', { value: 'blue' }] },
  unresolved: { type: 'select', options: [] },
  title: { type: 'text' },
  // Options on a type that stores no option code are not its stored values.
  account: { type: 'lookup', options: [{ value: 'a1', label: 'Acme' }] },
};
const judge = (...filters: unknown[]) => filterValuesNotAnOption(filters, (name) => FIELDS[name]);
const WON = [{ field: 'stage', values: [{ value: 'Closed Won', storedValue: 'closed_won' }] }];

describe('[#45413] filterValuesNotAnOption', () => {
  it.each([
    ['a plain value', { stage: 'Closed Won' }],
    ['$eq', { stage: { $eq: 'Closed Won' } }],
    ['$ne', { stage: { $ne: 'Closed Won' } }],
    ['$in, beside a right value', { stage: { $in: ['prospecting', 'Closed Won'] } }],
    ['$nin', { stage: { $nin: ['Closed Won'] } }],
    ['$and, $or and $not', { $and: [{ title: 'x' }, { $or: [{ $not: { stage: 'Closed Won' } }] }] }],
  ])('%s: the field, the value sent and the stored value it names', (_case, filter) => {
    expect(judge(filter)).toEqual(WON);
  });

  it('letter case and spaces aside, the stored value itself among the spellings', () => {
    for (const value of ['closed won', ' CLOSED  WON ', 'Closed_Won', 'ClosedWon', 'Ｃｌｏｓｅｄ Won']) {
      expect(judge({ stage: value })).toEqual([{ field: 'stage', values: [{ value, storedValue: 'closed_won' }] }]);
    }
    expect(judge({ 阶段: '赢单' })).toEqual([{ field: '阶段', values: [{ value: '赢单', storedValue: 'closed_won' }] }]);
  });

  it('a value that names no option, or two, gets the options instead', () => {
    expect(judge({ stage: { $in: ['Won', 'Closed Won'] } })).toEqual([
      { field: 'stage', values: [{ value: 'Won' }, { value: 'Closed Won', storedValue: 'closed_won' }], options: STAGES },
    ]);
    expect(judge({ outcome: 'Closed' })[0]).toMatchObject({ values: [{ value: 'Closed' }], options: { length: 4 } });
    // The exact label decides before a spelling does.
    expect(judge({ outcome: 'Open' })[0].values).toEqual([{ value: 'Open', storedValue: 'open' }]);
    expect(judge({ outcome: 'OPEN' })[0].values).toEqual([{ value: 'OPEN' }]);
    expect(judge({ stage: '--' })[0].values).toEqual([{ value: '--' }]);
  });

  it('lists the first options up to the cap and says there are more', () => {
    const [entry] = judge({ size: 'huge' });
    expect(entry.options).toHaveLength(NOT_AN_OPTION_MAX_OPTIONS);
    expect(entry.truncated).toBe(true);
    expect(judge({ stage: 'huge' })[0]).not.toHaveProperty('truncated');
  });

  it('$contains and $notContains are judged on a field that stores a list, and on no other', () => {
    expect(judge({ channels: { $contains: 'Website' } })).toEqual([{ field: 'channels', values: [{ value: 'Website', storedValue: 'web' }] }]);
    expect(judge({ regions: { $notContains: 'Europe' } })).toEqual([{ field: 'regions', values: [{ value: 'Europe', storedValue: 'emea' }] }]);
    expect(judge({ stage: { $contains: 'Closed' } })).toEqual([]);
  });

  it('one entry per field over several filters, each value once', () => {
    expect(judge({ stage: 'Closed Won' }, undefined, { $or: [{ stage: 'Closed Won' }, { stage: 'closed lost' }] })).toEqual([
      { field: 'stage', values: [{ value: 'Closed Won', storedValue: 'closed_won' }, { value: 'closed lost', storedValue: 'closed_lost' }] },
    ]);
  });

  it.each([
    ['every option as stored', { stage: { $in: ['prospecting', 'closed_won'] }, channels: { $contains: 'web' }, bare: { $in: ['red', 'blue'] } }],
    ['no value', { stage: null, outcome: { $ne: '' }, size: { $eq: ' ' } }],
    ['a token, a column reference, a bound and an existence test', { stage: '{current_user_id}', outcome: { $eq: { $field: 'title' } }, size: { $gte: 'S' }, bare: { $exists: true } }],
    ['a field with no options, unresolved options or no option type', { title: 'Closed Won', unresolved: 'x', account: 'Acme' }],
    ['a field the reader does not know', { hidden_stage: 'Closed Won' }],
    ['a condition nested on a related record', { account: { stage: 'Closed Won' } }],
    ['no filter', undefined],
  ])('says nothing for %s', (_case, filter) => {
    expect(judge(filter)).toEqual([]);
  });
});

describe('[#47764] referenceValuesCompared', () => {
  const compared = (...filters: unknown[]) => Object.fromEntries(referenceValuesCompared(filters, (name) => name === 'unit' || name === 'owner.home'));

  it('answers the values of each reference field, each once, whatever the operator and the nesting', () => {
    expect(compared(
      { unit: 'a' },
      { $and: [{ unit: { $in: ['a', 'b'] } }, { $or: [{ $not: { unit: { $ne: 'c' } } }, { 'owner.home': { $nin: [7] } }] }] },
      { unit: { $eq: 'd', $contains: 'e', $notContains: 'f', $icontains: 'g', $startsWith: 'h', $endsWith: 'i' } },
    )).toEqual({ unit: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], 'owner.home': [7] });
  });

  it.each([
    ['another field', { title: 'a' }],
    ['no value', { unit: null, 'owner.home': { $in: ['', ' '] } }],
    ['a token, a column reference, a bound and an existence test', { $and: [{ unit: '{current_user_id}' }, { unit: { $eq: { $field: 'title' } } }, { unit: { $gte: 'a' } }, { unit: { $exists: true } }] }],
    ['a condition nested on the related record', { unit: { name: 'Sales' } }],
  ])('answers nothing for %s', (_case, filter) => {
    expect(compared(filter)).toEqual({});
  });
});

describe('[#47902] the one judgement of a reference value, for the dataset tool and the object tools', () => {
  /** Two records share a name; `hidden` is there and out of the caller's sight, so no read returns it. */
  const VISIBLE = [{ id: 'd1', name: 'Sales' }, { id: 'd2', name: 'Twin' }, { id: 'd3', name: 'Twin' }, { id: 7, name: 'Seven' }];
  const reads = (over: Partial<ReferenceTargetReads> = {}) => {
    const asked: string[] = [];
    const target: ReferenceTargetReads = {
      async rowsBy(groupBy, condition) {
        asked.push(groupBy.join());
        const [[column, { $in }]] = Object.entries(condition) as Array<[string, { $in: unknown[] }]>;
        const groups = new Map<string, Record<string, unknown>>();
        for (const row of VISIBLE as Array<Record<string, unknown>>) {
          if (!$in.includes(row[column]) && !$in.includes(String(row[column]))) continue;
          const key = JSON.stringify(groupBy.map((name) => row[name]));
          groups.set(key, { ...Object.fromEntries(groupBy.map((name) => [name, row[name]])), _c: Number(groups.get(key)?._c ?? 0) + 1 });
        }
        return [...groups.values()];
      },
      nameField: 'name',
      isRefusal: (e) => (e as { status?: number }).status === 403,
      nameReadFailed: () => {},
      ...over,
    };
    return { target, asked };
  };
  const judge = async (filter: unknown, over?: Partial<ReferenceTargetReads>) => {
    const { target, asked } = reads(over);
    const failed: string[] = [];
    const entries = await referenceValuesNotRecords([filter], {
      targetOf: (key) => (key === 'unit' || key === 'payer' ? 'department' : undefined),
      read: (_target, values) => readReferenceValues(values, target),
      readFailed: (name) => { failed.push(name); },
    });
    return { entries, asked, failed };
  };

  it('asks an object once for every field that points at it, and offers the id of the one record a value names', async () => {
    const { entries, asked } = await judge({ unit: { $in: ['d1', 'Sales', 7] }, payer: { $ne: 'Twin' } });
    expect(entries).toEqual([
      { field: 'unit', values: [{ value: 'Sales', storedValue: 'd1' }], reference: 'department' },
      { field: 'payer', values: [{ value: 'Twin' }], reference: 'department' },
    ]);
    expect(asked).toEqual(['id', 'name', 'id,name']);
    expect((await judge({ unit: 'd1' })).asked).toEqual(['id']);
    expect((await judge({ title: 'Sales' })).asked).toEqual([]);
  });

  it('SECURITY: a record the read does not return and a made-up value are one case', async () => {
    const entryOf = async (value: string) => JSON.stringify((await judge({ unit: value })).entries).replaceAll(value, 'VALUE');
    expect(new Set(await Promise.all(['hidden', 'Night shift', 'made up'].map(entryOf))).size).toBe(1);
    // A refused object: one answer whatever the value, and the object is not named.
    const refused = async () => { throw Object.assign(new Error('no'), { status: 403 }); };
    expect((await judge({ unit: { $in: ['d1', 'Sales'] } }, { rowsBy: refused })).entries).toEqual([{ field: 'unit', values: [{ value: 'd1' }, { value: 'Sales' }] }]);
  });

  it('a read that breaks makes no entry up, and one that breaks on the name costs the offer alone', async () => {
    const broken = async () => { throw new Error('down'); };
    expect(await judge({ unit: 'Sales' }, { rowsBy: broken })).toMatchObject({ entries: [], failed: ['department'] });
    const faults: unknown[] = [];
    const nameBreaks = reads({ nameReadFailed: (e) => { faults.push(e); } });
    const { rowsBy } = nameBreaks.target;
    const answer = await readReferenceValues(['d1', 'Sales'], { ...nameBreaks.target, rowsBy: (groupBy, condition) => (groupBy.includes('name') ? broken() : rowsBy(groupBy, condition)) });
    expect([[...answer.ids], answer.idByName.size, faults.length]).toEqual([['d1'], 0, 1]);
    // No name field to look by: no second read.
    expect((await judge({ unit: 'Sales' }, { nameField: undefined })).asked).toEqual(['id']);
  });
});

describe('[#45413] notAnOptionMembers', () => {
  it('writes one sentence in the caller\'s language, `en` below all', () => {
    const sentence = (...locales: string[]) => notAnOptionMembers(WON, locales).ifNotAnOption!;
    expect(notAnOptionMembers(WON, []).notAnOption).toEqual(WON);
    expect(sentence('zh-CN')).toMatch(/^notAnOption 中的值/);
    expect(sentence('fr', 'ja-JP')).toMatch(/^notAnOption の値/);
    expect(sentence('fr')).toBe(sentence('en'));
    expect(new Set(['en', 'zh-CN', 'zh-TW', 'ja'].map((l) => sentence(l))).size).toBe(4);
    // It names both members it points at, in every language.
    for (const l of ['en', 'zh-CN', 'zh-TW', 'ja']) expect(sentence(l)).toMatch(/storedValue[^]*options/);
  });

  it('[#47764] a reference field has a sentence of its own, and the choice sentence stays as it was beside it', () => {
    const named = [{ field: 'unit', values: [{ value: 'Sales', storedValue: 'd1' }], reference: 'department' }];
    // The object the caller may not read is not named.
    const unnamed = [{ field: 'vault', values: [{ value: 'x' }] }];
    const open = { field: 'stage', values: [{ value: 'x' }], options: STAGES };
    for (const locale of ['en', 'zh-CN', 'zh-TW', 'ja']) {
      const sentence = (entries: Parameters<typeof notAnOptionMembers>[0]) => notAnOptionMembers(entries, [locale]).ifNotAnOption!;
      const choice = sentence(WON);
      const reference = sentence(named);
      expect(reference).toMatch(/notAnOption[^]*storedValue[^]*reference/);
      expect(sentence(unnamed)).toBe(reference);
      expect(reference).not.toBe(choice);
      expect(sentence([open])).toBe(choice);
      expect(sentence([...WON, ...named])).toBe(choice + (locale === 'en' ? ' ' : '') + reference);
    }
  });

  it('adds nothing when there is nothing to say', () => {
    expect(notAnOptionMembers([], ['en'])).toEqual({});
    expect(notAnOptionMembers(undefined, ['en'])).toEqual({});
  });
});
