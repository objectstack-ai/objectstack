/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 */

import { describe, it, expect } from 'vitest';
import {
  interpolate,
  composeDrillFilter,
  computeDrillFilter,
  resolveDrillTitle,
  isDrillEnabled,
  measuredFieldsOf,
} from '../drill-down.js';

describe('drill-down helpers', () => {
  describe('interpolate', () => {
    it('replaces ${event.x} placeholders', () => {
      expect(interpolate('Hello ${event.name}', { name: 'world' } as any)).toBe('Hello world');
    });

    it('returns input unchanged when no placeholder is present', () => {
      expect(interpolate('plain text', {} as any)).toBe('plain text');
    });

    it('replaces unknown keys with empty string', () => {
      expect(interpolate('a=${event.missing}b', {} as any)).toBe('a=b');
    });
  });

  describe('isDrillEnabled', () => {
    it('false when undefined', () => expect(isDrillEnabled(undefined)).toBe(false));
    it('true when {} (treated as enabled)', () => expect(isDrillEnabled({})).toBe(true));
    it('true when enabled:true', () => expect(isDrillEnabled({ enabled: true })).toBe(true));
    it('false when enabled:false', () => expect(isDrillEnabled({ enabled: false })).toBe(false));
  });

  describe('computeDrillFilter', () => {
    it('uses explicit filter and interpolates string templates', () => {
      const f = computeDrillFilter(
        { filter: { stage: '${event.rowKey}', source: '${event.colKey}' } },
        { rowKey: 'won', colKey: 'web' },
      );
      expect(f).toEqual({ stage: 'won', source: 'web' });
    });

    it('preserves typed (number) values in whole-string templates', () => {
      const f = computeDrillFilter(
        { filter: { count: '${event.value}' } },
        { value: 42 },
      );
      expect(f.count).toBe(42);
    });

    it('falls back to defaults when no filter config', () => {
      const f = computeDrillFilter(undefined, { rowKey: 'won', colKey: 'web', scope: 'cell' }, {
        rowField: 'stage',
        columnField: 'lead_source',
      });
      expect(f).toEqual({ stage: 'won', lead_source: 'web' });
    });

    it('row scope only emits row filter', () => {
      const f = computeDrillFilter(undefined, { rowKey: 'won', scope: 'row' }, {
        rowField: 'stage',
        columnField: 'lead_source',
      });
      expect(f).toEqual({ stage: 'won' });
    });

    it('column scope only emits column filter', () => {
      const f = computeDrillFilter(undefined, { colKey: 'web', scope: 'column' }, {
        rowField: 'stage',
        columnField: 'lead_source',
      });
      expect(f).toEqual({ lead_source: 'web' });
    });

    it('total scope emits empty filter', () => {
      const f = computeDrillFilter(undefined, { scope: 'total' }, {
        rowField: 'stage',
        columnField: 'lead_source',
      });
      expect(f).toEqual({});
    });

    it('chart-style category resolves via groupByField', () => {
      const f = computeDrillFilter(undefined, { category: 'won' }, { groupByField: 'stage' });
      expect(f).toEqual({ stage: 'won' });
    });

    // A bare `null` under a field is dropped on the way to the list request,
    // so the group without a value has to be said as a condition.
    it.each([null, ''])('the group without a value (%j) is "has no value", in the default filter', (empty) => {
      const none = { $null: true };
      expect(computeDrillFilter(undefined, { rowKey: empty, scope: 'row' } as any, { rowField: 'stage' })).toEqual({ stage: none });
      expect(computeDrillFilter(undefined, { rowKey: 'won', colKey: empty } as any, { rowField: 'stage', columnField: 'source' }))
        .toEqual({ stage: 'won', source: none });
      expect(computeDrillFilter(undefined, { category: empty } as any, { groupByField: 'stage' })).toEqual({ stage: none });
    });

    it.each([null, ''])('the group without a value (%j) is "has no value", in an authored filter', (empty) => {
      const filter = {
        stage: '${event.category}',
        phase: { $eq: '${event.category}' },
        account: { region: '${event.category}' },
        $and: [{ step: '${event.category}' }],
        note: 'in ${event.category}',
      };
      expect(computeDrillFilter({ filter }, { category: empty } as any)).toEqual({
        stage: { $null: true },
        phase: { $null: true },
        account: { region: { $null: true } },
        $and: [{ step: { $null: true } }],
        note: 'in ',
      });
    });

    it('an authored filter keeps the plain value under any other operator, and a key the event does not name states nothing', () => {
      const filter = { stage: { $ne: '${event.category}' }, owner: { $in: ['${event.category}', 'x'] }, source: '${event.colKey}' };
      expect(computeDrillFilter({ filter }, { category: null } as any)).toEqual({
        stage: { $ne: null },
        owner: { $in: [null, 'x'] },
        source: undefined,
      });
    });

    describe('a category that stands for a condition', () => {
      const span = { $gte: '2026-11-01', $lt: '2026-12-01' };
      const defaults = { groupByField: 'closed_on', categoryCondition: span };

      it('is that condition, in the default and in an authored filter', () => {
        const event = { category: '2026-11' };
        expect(computeDrillFilter(undefined, event, defaults)).toEqual({ closed_on: span });
        expect(computeDrillFilter({ filter: { signed_on: '${event.category}', due_on: { $eq: '${event.category}' } } }, event, defaults))
          .toEqual({ signed_on: span, due_on: span });
      });

      it('leaves text, other operators and other event keys as they are', () => {
        const filter = { label: 'm-${event.category}', month: { $in: ['${event.category}'] }, count: '${event.value}' };
        expect(computeDrillFilter({ filter }, { category: '2026-11', value: 3 }, defaults))
          .toEqual({ label: 'm-2026-11', month: { $in: ['2026-11'] }, count: 3 });
      });

      it('says the empty text a record stores, which alone reads as the group without a value', () => {
        const stored = { groupByField: 'stage', categoryCondition: { $eq: '' } };
        expect(computeDrillFilter(undefined, { category: '' }, stored)).toEqual({ stage: { $eq: '' } });
        expect(computeDrillFilter({ filter: { stage: '${event.category}' } }, { category: '' }, stored)).toEqual({ stage: { $eq: '' } });
      });
    });
  });

  // objectstack-ai/objectstack#45832: the converter every list request goes
  // through drops a bare `null`, and with it a whole `$or` that holds one.
  describe('composeDrillFilter says "has no value" as a condition the list keeps', () => {
    const none = { $null: true };
    const past = { read_on: { $lte: '2026-11-26' } };

    it.each([
      ['alone', { read_on: null }, { read_on: none }],
      ['as { $eq: null }', { read_on: { $eq: null } }, { read_on: none }],
      ['in $or', { $or: [{ read_on: null }, past] }, { $or: [{ read_on: none }, past] }],
      ['in $or, as { $eq: null }', { $or: [{ read_on: { $eq: null } }, past] }, { $or: [{ read_on: none }, past] }],
      ['in $and', { $and: [{ read_on: null }, past] }, { $and: [{ read_on: none }, past] }],
      ['deeper', { $or: [{ $and: [{ read_on: null }, { kind: 'a' }] }, past] }, { $or: [{ $and: [{ read_on: none }, { kind: 'a' }] }, past] }],
      ['in a rule array', [{ field: 'read_on', operator: 'equals', value: null }], { read_on: none }],
      ['in an AST node', ['read_on', '=', null], { read_on: none }],
    ])('%s, on either side', (_label, filter, stated) => {
      expect(composeDrillFilter(filter, undefined)).toEqual(stated);
      expect(composeDrillFilter(filter, { stage: 'won' })).toEqual({ $and: [stated, { stage: 'won' }] });
      expect(composeDrillFilter(undefined, filter as Record<string, unknown>)).toEqual(stated);
    });

    it('a related record\'s condition is handed on as written', () => {
      const filter = { $or: [{ account: { owner: null } }, past] };
      expect(composeDrillFilter(filter, undefined)).toEqual(filter);
    });

    it('a key the event does not name still states nothing', () => {
      const clicked = computeDrillFilter({ filter: { source: '${event.colKey}', stage: '${event.category}' } }, { category: 'won' } as any);
      expect(composeDrillFilter({ owner: 'me' }, clicked)).toEqual({ $and: [{ owner: 'me' }, { stage: 'won' }] });
    });
  });

  describe('resolveDrillTitle', () => {
    it('uses interpolated config.title', () => {
      const t = resolveDrillTitle({ title: '${event.rowLabel} × ${event.colLabel}' }, { rowLabel: 'Won', colLabel: 'Web' });
      expect(t).toBe('Won × Web');
    });

    it('falls back to row/col labels when title omitted', () => {
      expect(resolveDrillTitle(undefined, { rowLabel: 'Won', colLabel: 'Web' })).toBe('Won × Web');
    });

    it('returns generic fallback when nothing useful', () => {
      expect(resolveDrillTitle(undefined, {}, 'X')).toBe('X');
    });
  });

  describe('measuredFieldsOf', () => {
    it('names the field of a measure with no filter of its own', () => {
      expect(measuredFieldsOf({ amount: { $null: false } })).toEqual(['amount']);
      expect(measuredFieldsOf({})).toEqual([]);
      expect(measuredFieldsOf(undefined)).toEqual([]);
    });

    it('names it beside the measure\'s own filter, at any depth of `$and` (objectstack#46781)', () => {
      expect(measuredFieldsOf({ $and: [{ reason: { $in: ['sale'] } }, { quantity: { $null: false } }] })).toEqual(['quantity']);
      expect(measuredFieldsOf({ $and: [{ $and: [{ kind: 'x' }, { a: { $null: false } }] }, { b: { $null: false } }] })).toEqual(['a', 'b']);
    });

    it('does not name a field that only a branch, or more than "has a value", speaks of', () => {
      expect(measuredFieldsOf({ $or: [{ a: { $null: false } }, { b: 1 }] })).toEqual([]);
      expect(measuredFieldsOf({ a: { $null: true }, b: { $null: false, $gt: 1 }, c: null })).toEqual([]);
    });
  });
});
