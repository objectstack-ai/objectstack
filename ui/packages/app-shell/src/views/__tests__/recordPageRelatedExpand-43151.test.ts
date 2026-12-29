/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43151 — each related list of the record page's follow-up asks
 * the lookups its own columns draw, as the list's own read does
 * (`RelatedList`'s `expandFields`), not every lookup the child declares.
 */
import { describe, it, expect } from 'vitest';
import { recordPageRelatedLists } from '../recordPagePayload';

const EXPANDABLE = ['account', 'owner', 'approver'];
const expandOf = () => EXPANDABLE;

const list = (columns?: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'record:related_list',
  properties: { objectName: 'line', relationshipField: 'order', ...(columns === undefined ? {} : { columns }), ...extra },
});
const page = (...components: unknown[]) => ({ regions: [{ name: 'main', components }] });
const expandsOf = (...args: Parameters<typeof recordPageRelatedLists>) => recordPageRelatedLists(...args).map((l) => l.expand);

describe('recordPageRelatedLists — the lookups a list asks (objectstack#43151)', () => {
  it('a list that names its columns asks the lookups among them, whichever way a column is spelled', () => {
    expect(expandsOf(page(list(['name', 'owner'])), undefined, expandOf)).toEqual([['owner']]);
    expect(expandsOf(page(list([{ field: 'owner' }, { name: 'account' }])), undefined, expandOf)).toEqual([['account', 'owner']]);
    expect(expandsOf(page(list([{ accessorKey: 'approver', field: 'name' }])), undefined, expandOf)).toEqual([['approver']]);
  });

  it('a column of the related record asks its lookup', () => {
    expect(expandsOf(page(list(['name', 'account.industry'])), undefined, expandOf)).toEqual([['account']]);
  });

  it('a list whose columns hold no lookup asks none', () => {
    const [only] = recordPageRelatedLists(page(list(['name', 'amount'])), undefined, expandOf);
    expect(only).not.toHaveProperty('expand');
  });

  it('a list that names no column asks every lookup, as before', () => {
    expect(expandsOf(page(list()), undefined, expandOf)).toEqual([EXPANDABLE]);
    expect(expandsOf(page(list([])), undefined, expandOf)).toEqual([EXPANDABLE]);
    expect(expandsOf(page(list([{ label: 'No field' }])), undefined, expandOf)).toEqual([EXPANDABLE]);
  });

  it('two lists of one relationship share their rows, so the entry asks what either draws', () => {
    expect(expandsOf(page(list(['owner']), list(['name', 'account'])), undefined, expandOf)).toEqual([['account', 'owner']]);
    expect(expandsOf(page(list(['name']), list(['owner'])), undefined, expandOf)).toEqual([['owner']]);
    expect(expandsOf(page(list(['owner']), list()), undefined, expandOf)).toEqual([EXPANDABLE]);
  });

  it('two lists under different filters stay two entries, each with its own lookups', () => {
    expect(expandsOf(page(
      list(['owner'], { filter: { status: 'open' } }),
      list(['account'], { filter: { status: 'done' } }),
    ), undefined, expandOf)).toEqual([['owner'], ['account']]);
  });

  it('a rail card names no column, so the entry it shares asks every lookup', () => {
    const rail = { type: 'record:reference_rail', properties: { entries: [{ objectName: 'line', relationshipField: 'order' }] } };
    expect(expandsOf(page(list(['owner']), rail), undefined, expandOf)).toEqual([EXPANDABLE]);
  });

  it('a derived list asks its own columns and those of the table a field group places', () => {
    const relation = { childObject: 'line', referenceField: 'order' };
    expect(expandsOf(undefined, [{ ...relation, columns: ['name', 'owner'] }], expandOf)).toEqual([['owner']]);
    expect(expandsOf(undefined, [{ ...relation, columns: ['owner'], tableColumns: ['account'] }], expandOf)).toEqual([['account', 'owner']]);
    expect(expandsOf(undefined, [relation], expandOf)).toEqual([EXPANDABLE]);
  });
});
