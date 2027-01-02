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
import { resolveFilterTokens } from './utils/filter-tokens.js';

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

  it('[#48317] answers the caller\'s own id as the placeholder that was sent', () => {
    expect(compared({ unit: { $ne: '{current_user_id}' } }, { 'owner.home': { $contains: '{current_user_id}' } }))
      .toEqual({ unit: ['{current_user_id}'], 'owner.home': ['{current_user_id}'] });
  });

  it.each([
    ['another field', { title: 'a' }],
    ['no value', { unit: null, 'owner.home': { $in: ['', ' '] } }],
    ['a token that is no login, a column reference, a bound and an existence test', { $and: [{ unit: { $in: ['{current_org_id}', '{record_id}', '{today}', '{now}', '{3_days_ago}', '{current_iso_week}', '{nobody}'] } }, { unit: { $eq: { $field: 'title' } } }, { unit: { $gte: 'a' } }, { unit: { $exists: true } }] }],
    ['a condition nested on the related record', { unit: { name: 'Sales' } }],
  ])('answers nothing for %s', (_case, filter) => {
    expect(compared(filter)).toEqual({});
  });
});

describe('[#47902] the one judgement of a reference value, for the dataset tool and the object tools', () => {
  /** Two records share a name; `hidden` is there and out of the caller's sight, so no read returns it. */
  const VISIBLE = [{ id: 'd1', name: 'Sales' }, { id: 'd2', name: 'Twin' }, { id: 'd3', name: 'Twin' }, { id: 7, name: 'Seven' }];
  const LOGIN = 'usr_1';
  const reads = (over: Partial<ReferenceTargetReads> = {}, visible: Array<Record<string, unknown>> = VISIBLE) => {
    const asked: string[] = [];
    // The engine resolves a placeholder wherever a read holds one, by the platform's own resolver.
    const resolved = <T>(filter: T): T => resolveFilterTokens(filter, { userId: LOGIN });
    const target: ReferenceTargetReads = {
      async rowsBy(groupBy, condition, mark) {
        asked.push(groupBy.join());
        const [[column, { $in }]] = Object.entries(resolved(condition)) as Array<[string, { $in: unknown[] }]>;
        const groups = new Map<string, Record<string, unknown>>();
        for (const row of visible) {
          if (!$in.includes(row[column]) && !$in.includes(String(row[column]))) continue;
          const key = JSON.stringify(groupBy.map((name) => row[name]));
          const group = groups.get(key);
          groups.set(key, {
            ...Object.fromEntries(groupBy.map((name) => [name, row[name]])),
            _c: Number(group?._c ?? 0) + 1,
            ...(mark ? { _m: Number(group?._m ?? 0) + Number(row[column] === resolved(mark)[column]) } : {}),
          });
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
  const judge = async (filter: unknown, over?: Partial<ReferenceTargetReads>, visible?: Array<Record<string, unknown>>) => {
    const { target, asked } = reads(over, visible);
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

  it('[#48317] {current_user_id} is judged as the login id written out, in the same reads, and shown as sent', async () => {
    const people = [{ id: 'e1', name: 'Mei' }, { id: 'e2', name: 'Bo' }];
    const cases: Array<[string, Array<Record<string, unknown>>, Partial<ReferenceTargetReads>?]> = [
      ['employees, none of which is the login', people],
      ['a target that holds the login', [...people, { id: LOGIN, name: 'Mei Lin' }]],
      ['an employee named by the login', [...people, { id: 'e3', name: LOGIN }]],
      ['two of them', [{ id: 'e3', name: LOGIN }, { id: 'e4', name: LOGIN }]],
      ['a numeric key', [{ id: 7, name: 'Seven' }], { idType: 'number' }],
      ['a refused object', people, { rowsBy: async () => { throw Object.assign(new Error('no'), { status: 403 }); } }],
    ];
    const notes: string[] = [];
    for (const [title, visible, over] of cases) {
      for (const filterOf of [
        (value: string) => ({ unit: value }),
        (value: string) => ({ unit: { $ne: value } }),
        // Beside values that are records, and one that is not.
        (value: string) => ({ unit: { $in: ['e1', value, 'Bo', 'made up'] } }),
      ]) {
        const written = await judge(filterOf(LOGIN), over, visible);
        const placeholder = await judge(filterOf('{current_user_id}'), over, visible);
        expect(JSON.stringify(placeholder), title).toBe(JSON.stringify(written).replaceAll(LOGIN, '{current_user_id}'));
        expect(placeholder.asked.length, title).toBeLessThanOrEqual(3);
        notes.push(JSON.stringify(placeholder.entries));
      }
    }
    expect(notes.slice(0, 2)).toEqual(Array(2).fill('[{"field":"unit","values":[{"value":"{current_user_id}"}],"reference":"department"}]'));
    expect(notes.slice(3, 5), 'the login itself').toEqual(['[]', '[]']);
    expect(notes[6], 'the one record it names').toContain('"storedValue":"e3"');
    expect(notes.join()).not.toContain(LOGIN);
    // The id and the placeholder in one filter.
    expect((await judge({ unit: { $in: [LOGIN, '{current_user_id}'] } }, undefined, people)).entries[0].values)
      .toEqual([{ value: LOGIN }, { value: '{current_user_id}' }]);
  });

  it('[#48317] both spellings of the placeholder are judged as the one id they stand for, each shown as sent', async () => {
    const SPELLINGS = ['{current_user_id}', '${current_user_id}'];
    const people = [{ id: 'e1', name: 'Mei' }];
    const both = { $or: [{ unit: SPELLINGS[0] }, { payer: { $in: ['e1', SPELLINGS[1]] } }] };
    // Two fields that hold the login: the filter is right, whichever spelling comes first.
    for (const filter of [both, { unit: { $in: [...SPELLINGS].reverse() } }]) {
      expect(await judge(filter, undefined, [...people, { id: LOGIN, name: 'Mei Lin' }])).toEqual({ entries: [], asked: ['id'], failed: [] });
    }
    // Two fields that hold an employee: one note, and where the login names a record, one id.
    for (const [visible, offer] of [[people, {}], [[...people, { id: 'e3', name: LOGIN }], { storedValue: 'e3' }]] as const) {
      const { entries, asked } = await judge(both, undefined, [...visible]);
      expect(entries).toEqual([
        { field: 'unit', values: [{ value: SPELLINGS[0], ...offer }], reference: 'department' },
        { field: 'payer', values: [{ value: SPELLINGS[1], ...offer }], reference: 'department' },
      ]);
      expect(asked.length).toBeLessThanOrEqual(3);
    }
    // No other spelling is the token: the resolver refuses the query that holds one, so none is judged.
    for (const other of ['{ current_user_id }', '{Current_User_Id}', '{current_user_id }', '$ {current_user_id}', '{{current_user_id}}']) {
      const { entries } = await judge({ unit: { $in: [SPELLINGS[1], other] } }, undefined, [{ id: LOGIN }]);
      let resolved: unknown = 'refused';
      try { resolved = resolveFilterTokens({ unit: other }, { userId: LOGIN }).unit; } catch { /* refused */ }
      expect(resolved, other).not.toBe(LOGIN);
      expect(JSON.stringify(entries), other).not.toContain(SPELLINGS[1]);
    }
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
