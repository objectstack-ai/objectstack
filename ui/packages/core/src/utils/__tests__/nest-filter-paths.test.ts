// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40381 — `nestWidgetFilterPaths`: a `relationship.field` key in a
 * drill's filter is written as the nested-relation condition the drill list
 * serves, and a path that form cannot say exactly answers `unavailable`. The
 * drill-level behaviour is pinned beside each caller: `DatasetWidget.test.tsx`
 * in `@object-ui/plugin-dashboard` (the list read, the notice) and
 * `DatasetReportRenderer.test.tsx` in `@object-ui/plugin-report`
 * (objectstack#40423).
 */

import { describe, it, expect } from 'vitest';
import { nestWidgetFilterPaths } from '../nest-filter-paths';

describe('nestWidgetFilterPaths — a relationship path in the widget filter (objectstack#40381)', () => {
  it('writes a two-hop and a one-hop path nested, one level per hop', () => {
    expect(nestWidgetFilterPaths({ 'parent.order.status': { $ne: 'cancelled' } })).toEqual({
      status: 'resolved',
      filter: { parent: { order: { status: { $ne: 'cancelled' } } } },
    });
    expect(nestWidgetFilterPaths({ 'parent.status': 'open', plant: 'north' })).toEqual({
      status: 'resolved',
      filter: { parent: { status: 'open' }, plant: 'north' },
    });
  });

  it('writes paths inside $and and $or in place', () => {
    expect(nestWidgetFilterPaths({ $or: [{ 'parent.status': 'open' }, { $and: [{ 'parent.order.status': 'paid' }] }] })).toEqual({
      status: 'resolved',
      filter: { $or: [{ parent: { status: 'open' } }, { $and: [{ parent: { order: { status: 'paid' } } }] }] },
    });
  });

  it('keeps two conditions on one relationship as two conditions, ANDed', () => {
    expect(nestWidgetFilterPaths({ parent: 'p1', 'parent.status': 'open' })).toEqual({
      status: 'resolved',
      filter: { $and: [{ parent: 'p1' }, { parent: { status: 'open' } }] },
    });
    expect(nestWidgetFilterPaths({ 'parent.status': 'open', 'parent.kind': 'bolt' })).toEqual({
      status: 'resolved',
      filter: { $and: [{ parent: { status: 'open' } }, { parent: { kind: 'bolt' } }] },
    });
  });

  it('lowers the rule-array arm first', () => {
    const answer = nestWidgetFilterPaths([['parent.status', '=', 'open']]);
    expect(answer.status).toBe('resolved');
    expect(JSON.stringify(answer.status === 'resolved' && answer.filter)).not.toContain('parent.status');
    expect(JSON.stringify(answer.status === 'resolved' && answer.filter)).toContain(JSON.stringify({ parent: { status: 'open' } }));
  });

  it('answers unavailable for a path past the hop limit, or with an empty segment', () => {
    expect(nestWidgetFilterPaths({ 'a.b.c.d.status': 'open' })).toEqual({ status: 'unavailable', reason: 'hop-limit', field: 'a.b.c.d.status' });
    expect(nestWidgetFilterPaths({ 'parent..status': 'open' })).toMatchObject({ status: 'unavailable', reason: 'hop-limit' });
    // Three hops is the limit itself, and is written.
    expect(nestWidgetFilterPaths({ 'a.b.c.status': 'open' })).toEqual({ status: 'resolved', filter: { a: { b: { c: { status: 'open' } } } } });
  });

  it('answers unavailable for a path under $not, at any depth', () => {
    expect(nestWidgetFilterPaths({ $not: { 'parent.status': 'closed' } })).toEqual({ status: 'unavailable', reason: 'negated', field: 'parent.status' });
    expect(nestWidgetFilterPaths({ $and: [{ plant: 'north' }, { $not: { $or: [{ 'parent.status': 'closed' }] } }] }))
      .toMatchObject({ status: 'unavailable', reason: 'negated' });
  });

  it('answers unavailable for a $field comparand under a path, and for a dotted $field reference', () => {
    expect(nestWidgetFilterPaths({ 'parent.budget': { $gt: { $field: 'amount' } } }))
      .toEqual({ status: 'unavailable', reason: 'field-reference', field: 'parent.budget' });
    expect(nestWidgetFilterPaths({ amount: { $gt: { $field: 'parent.budget' } } }))
      .toEqual({ status: 'unavailable', reason: 'field-reference', field: 'parent.budget' });
  });

  it('CONTROL: a filter that names no path is handed back as the same value', () => {
    for (const filter of [undefined, { plant: { $ne: 'south' } }, { note: 'a.b.c' }, [['plant', '=', 'north']], { amount: { $gt: { $field: 'budget' } } }]) {
      const answer = nestWidgetFilterPaths(filter);
      expect(answer.status).toBe('resolved');
      expect(answer.status === 'resolved' && answer.filter).toBe(filter);
    }
  });
});
