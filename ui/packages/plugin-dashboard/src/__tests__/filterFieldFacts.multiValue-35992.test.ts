/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#35992 — the operator answer the dashboard hands
 * `buildWidgetScopedFilter`, read off a field DEFINITION through
 * `jsonColumnFilterOperators` (the helper the list quick filter and the filter
 * builder read), and the source a widget's definition comes from.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildFilterCondition, buildWidgetScopedFilter, resolveDashboardFilterDefs } from '@object-ui/core';
import {
  booleanComparandFieldVerdict,
  FIELD_TYPES,
  filterOperatorFieldTypeFit,
  numberComparandFieldVerdict,
} from '@objectstack/spec/data';
import {
  filterFieldSource,
  jsonColumnOperatorsFor,
  relatedOptionPaths,
  resetFilterFieldFactsWarnings,
  settleUntypedFilters,
  settleUntypedFiltersForWidget,
  untypedFilterReading,
  type FilterFieldFact,
  type FilterFieldFacts,
  type FilterFieldSite,
} from '../filterFieldFacts';

const facts: FilterFieldFacts = {
  status: 'ready',
  object: 'project',
  fields: {
    labels: { type: 'multiselect' },
    tags_select: { type: 'select', multiple: true },
    account_refs: { type: 'lookup', multiple: true },
    team_members: { type: 'user', multiple: true },
    status: { type: 'select' },
    owner: { type: 'lookup' },
  },
};

const defs = resolveDashboardFilterDefs({
  globalFilters: [
    { name: 'f', field: 'labels', type: 'select' },
  ],
});

/** Lower the one filter `f`, bound to `field`, with the facts above. */
const lower = (field: string, value: unknown, type: 'select' | 'lookup' = 'select') =>
  buildWidgetScopedFilter(
    { id: 'w', filterBindings: { f: field } },
    type === 'select' ? defs : resolveDashboardFilterDefs({ globalFilters: [{ name: 'f', field, type }] }),
    { f: value },
    undefined,
    jsonColumnOperatorsFor(facts),
  );

describe('jsonColumnOperatorsFor + buildWidgetScopedFilter (objectstack#35992)', () => {
  it('a multi-value select (multiselect, or select with multiple: true) takes $contains', () => {
    expect(lower('labels', 'frontend')).toEqual({ labels: { $contains: 'frontend' } });
    expect(lower('tags_select', ['a', 'b'])).toEqual({
      $or: [{ tags_select: { $contains: 'a' } }, { tags_select: { $contains: 'b' } }],
    });
  });

  it('a multi-value lookup / user field takes $contains', () => {
    expect(lower('account_refs', 'acc_1', 'lookup')).toEqual({ account_refs: { $contains: 'acc_1' } });
    expect(lower('team_members', ['usr_1', 'usr_2'], 'lookup')).toEqual({
      $or: [{ team_members: { $contains: 'usr_1' } }, { team_members: { $contains: 'usr_2' } }],
    });
  });

  it('a single-value field is unchanged: = for one value, $in for several', () => {
    expect(lower('status', 'open')).toEqual({ status: 'open' });
    expect(lower('owner', ['usr_1', 'usr_2'], 'lookup')).toEqual({ owner: { $in: ['usr_1', 'usr_2'] } });
  });

  it('a field the object does not declare keeps = / $in', () => {
    expect(lower('account.region', 'EMEA')).toEqual({ 'account.region': 'EMEA' });
  });

  it('facts that are pending or unavailable give no answer', () => {
    expect(jsonColumnOperatorsFor({ status: 'pending' })).toBeUndefined();
    expect(jsonColumnOperatorsFor({ status: 'unavailable', reason: 'x' })).toBeUndefined();
    expect(jsonColumnOperatorsFor(undefined)).toBeUndefined();
  });
});

describe('filterFieldSource (objectstack#35992)', () => {
  it('a dataset-bound widget resolves through its dataset', () => {
    expect(filterFieldSource({ type: 'bar', dataset: 'project_metrics' })).toEqual({
      key: 'dataset:project_metrics',
      kind: 'dataset',
      name: 'project_metrics',
    });
  });

  it('a provider: object widget names its object, under data or options.data', () => {
    expect(filterFieldSource({ type: 'bar', data: { provider: 'object', object: 'project' } })).toEqual({
      key: 'object:project',
      kind: 'object',
      name: 'project',
    });
    expect(filterFieldSource({ type: 'table', options: { data: { provider: 'object', object: 'task' } } })).toEqual({
      key: 'object:task',
      kind: 'object',
      name: 'task',
    });
  });

  it('a widget with inline rows has no source', () => {
    expect(filterFieldSource({ type: 'bar', options: { data: [{ name: 'a', value: 1 }] } })).toBeUndefined();
  });
});

/**
 * objectstack#43067 — a filter that declares no `type` takes its type from the
 * field it is bound to.
 */
describe('untypedFilterReading (objectstack#43067)', () => {
  it('leaves text exactly where the engine door accepts a text filter, plus the types no filter compares', () => {
    const readAsText = FIELD_TYPES.filter((type) => untypedFilterReading(type) === 'text');
    const refusedYetText = readAsText.filter((type) => filterOperatorFieldTypeFit('$contains', { type }) === 'unfit');
    // `time` and the structured JSON types: refused as before, no filter type fits them.
    expect([...refusedYetText].sort()).toEqual(
      ['address', 'composite', 'json', 'location', 'record', 'repeater', 'time', 'vector'],
    );
    for (const type of FIELD_TYPES) {
      if (untypedFilterReading(type) === 'text') continue;
      expect([type, filterOperatorFieldTypeFit('$contains', { type })]).toEqual([type, 'unfit']);
    }
  });

  it('agrees with the spec on which fields a number and a boolean compare', () => {
    for (const type of FIELD_TYPES) {
      if (type === 'formula') continue;
      expect([type, untypedFilterReading(type) === 'number']).toEqual([type, numberComparandFieldVerdict({ type }) === 'judged']);
      expect([type, untypedFilterReading(type) === 'boolean']).toEqual([type, booleanComparandFieldVerdict({ type }) === 'judged']);
    }
    expect(untypedFilterReading('date')).toBe('date');
    expect(untypedFilterReading('datetime')).toBe('date');
    expect(untypedFilterReading(undefined)).toBe('text');
  });
});

describe('settleUntypedFilters (objectstack#43067)', () => {
  beforeEach(() => resetFilterFieldFactsWarnings());
  afterEach(() => vi.restoreAllMocks());

  const ready = (fields: Record<string, FilterFieldFact>): FilterFieldFacts => ({
    status: 'ready',
    object: 'invoice',
    fields,
  });
  const invoice = ready({
    total: { type: 'currency' },
    issued_on: { type: 'date' },
    created_at: { type: 'datetime' },
    paid: { type: 'boolean' },
    region: { type: 'select' },
    account: { type: 'lookup' },
    payload: { type: 'json' },
    starts: { type: 'time' },
  });
  const LABELS = { yes: 'Yes', no: 'No' };
  const site = (id: string, filterBindings?: Record<string, string | false>, object = 'invoice'): FilterFieldSite => ({
    widget: { id, ...(filterBindings ? { filterBindings } : {}) },
    source: { key: `object:${object}`, kind: 'object', name: object },
  });
  const settle = (
    filter: { field: string; defaultValue?: string | number | boolean; type?: 'text' | 'number' | 'select'; options?: Array<{ value: string | boolean; label: string }> },
    { sites = [site('w')], facts = { invoice } as Record<string, FilterFieldFacts>, value }: {
      sites?: FilterFieldSite[];
      facts?: Record<string, FilterFieldFacts>;
      value?: unknown;
    } = {},
  ) => {
    const defs = resolveDashboardFilterDefs({ globalFilters: [{ name: 'f', ...filter }] });
    // The renderer seeds the variable with the def's default, before any fact.
    const values = { f: value === undefined ? defs[0].defaultValue ?? '' : value };
    const settled = settleUntypedFilters(defs, values, sites, (source) => facts[source.name], LABELS);
    /** The condition one site's query carries. */
    const lowered = (index = 0) => {
      const own = settleUntypedFiltersForWidget(sites[index].widget, defs, settled.values, facts[sites[index].source.name]);
      return buildWidgetScopedFilter(sites[index].widget, own.defs, own.values);
    };
    return { ...settled, def: settled.defs[0], lowered };
  };

  it('a numeric field takes the number filter', () => {
    const { def, lowered } = settle({ field: 'total' }, { value: 5 });
    expect(def.type).toBe('number');
    expect(lowered()).toEqual({ total: 5 });
  });

  it('a date and a datetime field take the date filter', () => {
    for (const field of ['issued_on', 'created_at']) {
      const { def, lowered } = settle({ field }, { value: { from: '2026-01-01', to: '2026-01-31' } });
      expect(def.type).toBe('date');
      expect(lowered()).toEqual({ [field]: { $gte: '2026-01-01', $lte: '2026-01-31' } });
    }
  });

  it('a boolean field takes a Yes / No select', () => {
    const { def, lowered } = settle({ field: 'paid' }, { value: 'false' });
    expect(def.type).toBe('select');
    expect(def.options).toEqual([{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]);
    expect(lowered()).toEqual({ paid: 'false' });
    const named = settle({ field: 'paid', options: [{ value: true, label: 'Settled' }, { value: false, label: 'Open' }] });
    expect(named.def.options?.map((o) => o.label)).toEqual(['Settled', 'Open']);
  });

  it.each(['region', 'account', 'payload', 'starts', 'no_such_field', 'account.region'])(
    '`%s` keeps the text filter',
    (field) => {
      const { def, lowered } = settle({ field }, { value: 'am' });
      expect(def.type).toBe('text');
      expect(lowered()).toEqual({ [field]: { $contains: 'am' } });
    },
  );

  it('an unreadable definition keeps the text filter, a pending one settles nothing yet', () => {
    const unavailable = settle({ field: 'total' }, { value: '5', facts: { invoice: { status: 'unavailable', reason: 'x' } } });
    expect(unavailable.def.type).toBe('text');
    expect(unavailable.lowered()).toEqual({ total: { $contains: '5' } });
    const pending = settle({ field: 'total' }, { facts: { invoice: { status: 'pending' } } });
    expect([...pending.settling]).toEqual(['f']);
    expect([...unavailable.settling]).toEqual([]);
  });

  it('a filter that declares its type is untouched, whatever the field', () => {
    const { def, lowered } = settle({ field: 'total', type: 'text' }, { value: '5' });
    expect(def.type).toBe('text');
    expect(lowered()).toEqual({ total: { $contains: '5' } });
  });

  // objectstack#43576: the label a viewer would type matches no stored value.
  describe('a choice field that declares its options', () => {
    const OPTIONS = [{ value: 'draft', label: 'Draft' }, { value: 'signed', label: 'Signed off' }];
    const choices = { invoice: ready({ status: { type: 'select', options: OPTIONS }, labels: { type: 'multiselect', options: OPTIONS }, tags: { type: 'tags', options: OPTIONS }, total: { type: 'currency' } }) };

    it('takes a select over them and compares the stored value', () => {
      const { def, lowered } = settle({ field: 'status' }, { facts: choices, value: 'signed' });
      expect([def.type, def.options]).toEqual(['select', OPTIONS]);
      expect(lowered()).toEqual({ status: 'signed' });
    });

    it('takes the select on a field that holds several of them', () => {
      expect(settle({ field: 'labels' }, { facts: choices }).def.options).toEqual(OPTIONS);
    });

    it('keeps a default that is no option value, and its text condition', () => {
      const { def, values, lowered } = settle({ field: 'status', defaultValue: 'sign' }, { facts: choices });
      expect([def.type, def.defaultValue, values.f]).toEqual(['select', 'sign', 'sign']);
      expect(lowered()).toEqual({ status: { $contains: 'sign' } });
    });

    it('keeps the options the filter declares, and lends its own to a declared select without any', () => {
      const own = [{ value: 'signed', label: 'Done' }];
      expect(settle({ field: 'status', options: own }, { facts: choices }).def.options).toEqual(own);
      expect(settle({ field: 'status', type: 'select', options: own }, { facts: choices }).def.options).toEqual(own);
      expect(settle({ field: 'status', type: 'select' }, { facts: choices }).def.options).toEqual(OPTIONS);
    });

    it('offers the options of every choice field its widgets bind, each once', () => {
      const other = ready({ state: { type: 'radio', options: [{ value: 'signed', label: 'Signed' }, { value: 'void', label: 'Void' }] } });
      const sites = [site('w1'), site('w2', { f: 'state' }, 'other')];
      const { def } = settle({ field: 'status' }, { sites, facts: { ...choices, other } });
      expect(def.options?.map((o) => o.label)).toEqual(['Draft', 'Signed off', 'Void']);
    });

    it('stays a text box on free-form tags, on a declared text filter, and beside a field of another kind', () => {
      expect(settle({ field: 'tags' }, { facts: choices }).def.type).toBe('text');
      expect(settle({ field: 'status', type: 'text' }, { facts: choices, value: 'sig' }).lowered()).toEqual({ status: { $contains: 'sig' } });
      expect(settle({ field: 'status' }, { facts: choices, sites: [site('w1'), site('w2', { f: 'total' })] }).def.type).toBe('text');
    });
  });

  // objectstack#43733: these two shapes offered nothing but "All".
  describe('a declared select with no options', () => {
    const YES_NO = [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }];
    const REGIONS = [{ value: 'amer', label: 'AMER' }, { value: 'emea', label: 'EMEA' }];
    const related: Record<string, FilterFieldFacts> = {
      invoice: {
        status: 'ready',
        object: 'invoice',
        fields: { account: { type: 'lookup' }, region: { type: 'select', options: [{ value: 'apac', label: 'APAC' }] } },
        related: {
          'account.region': { type: 'select', options: REGIONS },
          'account.active': { type: 'boolean' },
          'account.segments': { type: 'multiselect', options: REGIONS },
        },
      },
    };

    it('offers Yes / No on a yes/no field and compares it', () => {
      const { def, lowered } = settle({ field: 'paid', type: 'select' }, { value: 'false' });
      expect(def.options).toEqual(YES_NO);
      expect(lowered()).toEqual({ paid: 'false' });
    });

    it('reads a default written as a boolean as the option it names, and keeps any other', () => {
      const no = settle({ field: 'paid', type: 'select', defaultValue: false });
      expect([no.def.defaultValue, no.values.f, no.lowered()]).toEqual(['false', 'false', { paid: 'false' }]);
      const other = settle({ field: 'paid', type: 'select', defaultValue: 'maybe' });
      expect([other.def.defaultValue, other.values.f]).toEqual(['maybe', 'maybe']);
    });

    it('offers no Yes / No beside a field of another kind, or one not read yet', () => {
      const sites = [site('w1'), site('w2', { f: 'total' })];
      expect(settle({ field: 'paid', type: 'select' }, { sites }).def.options).toBeUndefined();
      const pending = { invoice, other: { status: 'pending' } as FilterFieldFacts };
      expect(settle({ field: 'paid', type: 'select' }, { sites: [site('w1'), site('w2', undefined, 'other')], facts: pending }).def.options).toBeUndefined();
    });

    it("offers a related field's options on a dotted path, alone and beside the object's own", () => {
      const { def, lowered } = settle({ field: 'account.region', type: 'select' }, { facts: related, value: 'emea' });
      expect(def.options).toEqual(REGIONS);
      expect(lowered()).toEqual({ 'account.region': 'emea' });
      const both = settle({ field: 'region', type: 'select' }, { facts: related, sites: [site('w1'), site('w2', { f: 'account.region' })] });
      expect(both.def.options?.map((o) => o.value)).toEqual(['apac', 'amer', 'emea']);
      expect(settle({ field: 'account.active', type: 'select' }, { facts: related }).def.options).toEqual(YES_NO);
    });

    it('sends $contains for a related field that holds several values', () => {
      const defs = resolveDashboardFilterDefs({ globalFilters: [{ name: 'f', field: 'account.segments', type: 'select' }] });
      expect(buildWidgetScopedFilter({ id: 'w' }, defs, { f: 'emea' }, undefined, jsonColumnOperatorsFor(related.invoice)))
        .toEqual({ 'account.segments': { $contains: 'emea' } });
    });

    it('leaves an untyped filter on the same path a text box', () => {
      expect(settle({ field: 'account.region' }, { facts: related }).def.type).toBe('text');
    });

    // objectstack#44061: only a select without options had the path read, so any other sent the refused `=`.
    it('asks for the path of every declared select and lookup, and of no other filter, following filterBindings', () => {
      const paths = (filter: Record<string, unknown>, sites = [site('w')]) =>
        relatedOptionPaths(resolveDashboardFilterDefs({ globalFilters: [{ name: 'f', field: 'account.region', ...filter }] }), sites);
      expect(paths({ type: 'select' })).toEqual(['account.region']);
      expect(paths({ type: 'select' }, [site('w', { f: false })])).toEqual([]);
      expect(paths({ type: 'select', field: 'region' }, [site('w1'), site('w2', { f: 'account.region' })])).toEqual(['account.region']);
      const optionsFrom = { object: 'account', valueField: 'region', labelField: 'region' };
      expect(paths({ type: 'select', options: REGIONS })).toEqual(['account.region']);
      expect(paths({ type: 'select', optionsFrom })).toEqual(['account.region']);
      expect(paths({ type: 'lookup', optionsFrom })).toEqual(['account.region']);
      expect(paths({ type: 'lookup', field: 'region', optionsFrom })).toEqual([]);
      for (const type of ['text', 'number', 'date', undefined]) expect(paths({ type })).toEqual([]);
    });
  });

  it('fields of two classes keep one text box, each widget reading the text for its own field', () => {
    const sites = [site('w1'), site('w2', { f: 'total' }), site('w3', { f: 'issued_on' }), site('w4', { f: false })];
    const day = settle({ field: 'region' }, { sites, value: '2026-01-15' });
    expect(day.def.type).toBe('text');
    expect(day.lowered(0)).toEqual({ region: { $contains: '2026-01-15' } });
    expect(day.lowered(2)).toEqual({ issued_on: { $gte: '2026-01-15', $lte: '2026-01-15' } });
    expect(day.lowered(3)).toBeUndefined();
    const five = settle({ field: 'region' }, { sites, value: '5' });
    expect(five.lowered(1)).toEqual({ total: 5 });
    // A value the field cannot be compared with is never dropped: it is refused, as before.
    const word = settle({ field: 'region' }, { sites, value: 'emea' });
    expect(word.lowered(1)).toEqual({ total: { $contains: 'emea' } });
    expect(word.lowered(2)).toEqual({ issued_on: { $contains: 'emea' } });
  });

  it('a widget that opts out has no say in the control', () => {
    const { def } = settle({ field: 'total' }, { sites: [site('w1'), site('w2', { f: false }, 'other')], facts: { invoice, other: { status: 'pending' } } });
    expect(def.type).toBe('number');
  });

  it.each([
    ['total', '5', 5, { total: 5 }],
    ['total', 5, 5, { total: 5 }],
    ['issued_on', 'last_7_days', { preset: 'last_7_days' }, { issued_on: { $gte: '{7_days_ago}', $lte: '{today}' } }],
    ['issued_on', '2026-01-15', { from: '2026-01-15', to: '2026-01-15' }, { issued_on: { $gte: '2026-01-15', $lte: '2026-01-15' } }],
    ['paid', true, 'true', { paid: 'true' }],
    ['paid', false, 'false', { paid: 'false' }],
  ])('a default written for the text reading: %s = %j', (field, defaultValue, value, condition) => {
    const { def, values, lowered } = settle({ field, defaultValue });
    expect(def.defaultValue).toEqual(value);
    // The control and the query read one value.
    expect(values.f).toEqual(value);
    expect(lowered()).toEqual(condition);
  });

  it.each([
    ['total', 'abc'],
    ['issued_on', 'abc'],
    ['issued_on', 5],
    ['paid', 'maybe'],
  ])('a default the field cannot be compared with is not applied, and is named once: %s = %j', (field, defaultValue) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { def, values, lowered } = settle({ field, defaultValue });
    settle({ field, defaultValue });
    expect(def.defaultValue).toBeUndefined();
    expect(values.f).toBeUndefined();
    expect(lowered()).toBeUndefined();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('"f"'))).toHaveLength(1);
  });

  it('reads as a date what the declared date filter accepts', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [declared] = resolveDashboardFilterDefs({ globalFilters: [{ field: 'issued_on', type: 'date' }] });
    for (const text of ['2026-01-15', '2026-01-15T08:30:00Z', '2026-01-15 08:30', '2026-13-45', 'March 5, 2026', '2026', 'abc']) {
      const { values } = settle({ field: 'issued_on' }, { value: text });
      expect([text, values.f !== undefined]).toEqual([text, buildFilterCondition(declared, text) !== undefined]);
    }
  });
});
