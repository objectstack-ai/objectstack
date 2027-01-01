/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46927 — a preset tab whose filter holds an any-of group
 * (`{ or: [rule, ...] }`, `ViewFilterOrGroupSchema`) was drawn and listed every
 * record: the bar kept only the entries that carry a `field` of their own.
 *
 * Three readers of a preset are pinned: the tab the bar opens on, a tab that is
 * clicked, and `defaultUserFilterConditions`. The last block reads the filter
 * the list asks the server with, on the real `ListView`.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { isFilterAST } from '@objectstack/spec/data';
import { UserFiltersSchema } from '@objectstack/spec/ui';
import { SchemaRendererProvider } from '@object-ui/react';
import type { ListViewSchema } from '@object-ui/types';
import { UserFilters, defaultUserFilterConditions } from '../UserFilters';
import { ListView, buildEffectiveFilter } from '../ListView';

const urgent = { field: 'priority', operator: 'equals', value: 'urgent' };
const overdue = { field: 'due', operator: 'before', value: '2026-01-01' };
const unowned = { field: 'owner', operator: 'is_empty' };
const URGENT = ['priority', 'equals', 'urgent'];
const OVERDUE = ['due', 'before', '2026-01-01'];

type Config = React.ComponentProps<typeof UserFilters>['config'];

/** A bar with one preset; the shapes the spec refuses are the subject of half the cases, hence the cast. */
const barOf = (filter: unknown, isDefault = true) =>
  ({ element: 'tabs', tabs: [{ name: 'preset', label: 'Preset', isDefault, filter }] }) as unknown as Config;

const specAccepts = (filter: unknown) => UserFiltersSchema.safeParse(barOf(filter)).success;

/** What each reader of the preset answers: the tab opened on, the tab clicked, the bar's own defaults. */
function readersOf(filter: unknown): Record<'opened' | 'clicked' | 'defaults', unknown> {
  const opened = vi.fn();
  render(<UserFilters config={barOf(filter)} data={[]} onFilterChange={opened} />);
  cleanup();
  const clicked = vi.fn();
  render(<UserFilters config={barOf(filter, false)} data={[]} onFilterChange={clicked} />);
  fireEvent.click(screen.getByTestId('filter-tab-preset'));
  cleanup();
  return {
    opened: opened.mock.calls.at(-1)?.[0],
    clicked: clicked.mock.calls.at(-1)?.[0],
    defaults: defaultUserFilterConditions(barOf(filter)),
  };
}

const inEveryReader = (conditions: unknown[]) => ({ opened: conditions, clicked: conditions, defaults: conditions });

/** The filter a list with no other filter sends for these conditions. */
const queryOf = (conditions: unknown[]) =>
  buildEffectiveFilter(undefined, { id: 'root', logic: 'and', conditions: [] }, conditions);

describe('a preset with an any-of group applies it (objectstack#46927)', () => {
  it.each([
    ['one group', [{ or: [urgent, overdue] }], [['or', URGENT, OVERDUE]]],
    ['a group of one rule', [{ or: [urgent] }], [URGENT]],
    ['a group before a rule', [{ or: [urgent, overdue] }, unowned], [['or', URGENT, OVERDUE], ['owner', 'is_empty', undefined]]],
    ['a group after a rule', [unowned, { or: [urgent, overdue] }], [['owner', 'is_empty', undefined], ['or', URGENT, OVERDUE]]],
    ['two groups', [{ or: [urgent, overdue] }, { or: [overdue, unowned] }], [['or', URGENT, OVERDUE], ['or', OVERDUE, ['owner', 'is_empty']]]],
    ['a rule that lists values', [{ or: [{ field: 'status', operator: 'in', value: ['new', 'open'] }, overdue] }], [['or', ['status', 'in', ['new', 'open']], OVERDUE]]],
    ['a rule that names another field', [{ or: [{ field: 'spent', operator: 'greater_than', value: { $field: 'budget' } }, urgent] }], [['or', ['spent', 'greater_than', { $field: 'budget' }], URGENT]]],
    ['a rule in a legacy operator spelling', [{ or: [{ field: 'status', operator: 'nin', value: ['done'] }, overdue] }], [['or', ['status', 'not_in', ['done']], OVERDUE]]],
  ])('%s', (_what, filter, conditions) => {
    expect(specAccepts(filter)).toBe(true);
    expect(readersOf(filter)).toEqual(inEveryReader(conditions));
    expect(isFilterAST(queryOf(conditions))).toBe(true);
  });

  it('rules alone give the triples they gave', () => {
    const filter = [urgent, overdue, unowned, { field: 'status', operator: 'eq', value: 'open', id: 'row-1' }, { field: '', operator: 'equals', value: 1 }];
    expect(readersOf(filter)).toEqual(inEveryReader([
      URGENT, OVERDUE, ['owner', 'is_empty', undefined], ['status', 'equals', 'open'], ['', 'equals', 1],
    ]));
    expect(readersOf([])).toEqual(inEveryReader([]));
    expect(defaultUserFilterConditions(barOf(undefined))).toEqual([]);
  });
});

describe('a preset filter that cannot be read is refused aloud, never left out (objectstack#46927)', () => {
  it.each([
    ['a group outside a list', { or: [urgent, overdue] }, { or: [urgent, overdue] }],
    ['a rule outside a list', urgent, urgent],
    ['an `and` group', [{ and: [urgent, overdue] }], { and: [urgent, overdue] }],
    ['a group in a group', [{ or: [{ or: [urgent, overdue] }, unowned] }], { or: [{ or: [urgent, overdue] }, unowned] }],
    ['an empty group', [{ or: [] }], { or: [] }],
    ['a group that is also a rule', [{ or: [urgent, overdue], ...unowned }], { or: [urgent, overdue], ...unowned }],
    ['a group with a word of its own', [{ or: [urgent, overdue], logic: 'and' }], { or: [urgent, overdue], logic: 'and' }],
    ['an unknown operator in a group', [{ or: [{ ...urgent, operator: 'equal_to' }, overdue] }], { or: [{ ...urgent, operator: 'equal_to' }, overdue] }],
    ['a list where one value belongs, in a group', [{ or: [{ ...urgent, value: ['urgent'] }, overdue] }], { or: [{ ...urgent, value: ['urgent'] }, overdue] }],
    ['a rule with no field', [{ operator: 'equals', value: 1 }], { operator: 'equals', value: 1 }],
    ['a condition in the query\'s own form', [URGENT], URGENT],
    ['a hole', [null], null],
  ])('%s', (_what, filter, written) => {
    expect(specAccepts(filter)).toBe(false);
    const conditions = [[{ filter: written }]];
    expect(readersOf(filter)).toEqual(inEveryReader(conditions));
    const query = queryOf(conditions);
    expect(query).toEqual(conditions[0]);
    expect(isFilterAST(query)).toBe(false);
  });

  it('beside a rule that can be read, the rule does not hide it', () => {
    const conditions = readersOf([urgent, { and: [overdue] }]).opened as unknown[];
    expect(queryOf(conditions)).toEqual(['and', URGENT, [{ filter: { and: [overdue] } }]]);
    expect(isFilterAST(queryOf(conditions))).toBe(false);
  });
});

describe('the list ANDs the tab with its other filters (objectstack#46927)', () => {
  it('the view\'s filter stays outside the group, with a search beside it', async () => {
    const dataSource = {
      find: vi.fn().mockResolvedValue({ data: [], total: 0 }),
      getObjectSchema: vi.fn().mockResolvedValue({
        name: 'ticket',
        fields: {
          name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' },
          priority: { type: 'text', label: 'Priority' }, due: { type: 'date', label: 'Due' },
        },
      }),
    };
    render(
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ListView
          schema={{
            type: 'list-view', objectName: 'ticket', viewType: 'grid', fields: ['name'], searchableFields: ['name'],
            filter: [{ field: 'status', operator: 'equals', value: 'open' }],
            userFilters: { ...barOf([{ or: [urgent, overdue] }], false), showAllRecords: true },
          } as unknown as ListViewSchema}
          dataSource={dataSource as never}
        />
      </SchemaRendererProvider>,
    );
    const asked = () => dataSource.find.mock.calls.at(-1)?.[1] as { $filter?: unknown; $search?: unknown } | undefined;
    const VIEW = [['status', 'equals', 'open']];
    await waitFor(() => expect(asked()?.$filter).toEqual(VIEW));
    fireEvent.click(await screen.findByTestId('filter-tab-preset'));
    await waitFor(() => expect(asked()?.$filter).toEqual(['and', VIEW, ['or', URGENT, OVERDUE]]));
    if (!screen.queryByPlaceholderText(/search/i)) fireEvent.click(screen.getByTestId('search-icon-button'));
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'roof' } });
    await waitFor(() => expect(asked()).toMatchObject({ $search: 'roof', $filter: ['and', VIEW, ['or', URGENT, OVERDUE]] }));
    fireEvent.click(screen.getByTestId('filter-tab-__all__'));
    await waitFor(() => expect(asked()?.$filter).toEqual(VIEW));
  });

  it('the Filter panel\'s own rows stay outside the group', () => {
    const panel = { id: 'root', logic: 'and' as const, conditions: [{ id: 'a', field: 'status', operator: 'equals' as const, value: 'open' }] };
    const conditions = readersOf([{ or: [urgent, overdue] }]).opened as unknown[];
    expect(buildEffectiveFilter(undefined, panel, conditions)).toEqual(['and', ['status', '=', 'open'], ['or', URGENT, OVERDUE]]);
  });
});

describe('a rule whose list is empty is asked as written (objectstack#46981)', () => {
  const rule = (operator: 'in' | 'not_in') => ({ field: 'status', operator, value: [] });
  const noPanel = { id: 'root', logic: 'and' as const, conditions: [] };

  it.each(['in', 'not_in'] as const)('%s: alone, beside a rule and in a group, from every reader of the preset', (operator) => {
    const EMPTY = ['status', operator, []];
    for (const [filter, query] of [
      [[rule(operator)], EMPTY],
      [[rule(operator), urgent], ['and', EMPTY, URGENT]],
      [[{ or: [rule(operator), urgent] }], ['or', EMPTY, URGENT]],
    ] as const) {
      expect(specAccepts(filter)).toBe(true);
      for (const conditions of Object.values(readersOf(filter))) {
        expect(queryOf(conditions as unknown[])).toEqual(query);
        expect(isFilterAST(queryOf(conditions as unknown[]))).toBe(true);
      }
    }
  });

  it('on a field that holds several values it goes out whole too, for the server to refuse', () => {
    expect(buildEffectiveFilter(undefined, noPanel, [['labels', 'in', []]], [], undefined, new Set(['labels']))).toEqual(['labels', 'in', []]);
  });

  it('a dropdown chip a person emptied asks for no filter', () => {
    const told = vi.fn();
    const config = { element: 'dropdown', fields: [{ field: 'status', label: 'Status', options: [{ value: 'new', label: 'New' }], defaultValues: ['new'] }] } as unknown as Config;
    render(<UserFilters config={config} data={[]} onFilterChange={told} />);
    expect(queryOf(told.mock.calls.at(-1)?.[0])).toEqual(['status', '=', 'new']);
    fireEvent.click(screen.getByTestId('filter-badge-status'));
    fireEvent.click(screen.getByRole('checkbox', { name: /New/ }));
    expect(told.mock.calls.at(-1)?.[0]).toEqual([]);
    expect(queryOf(told.mock.calls.at(-1)?.[0])).toBeUndefined();
  });

  it.each(['in', 'notIn'] as const)('a Filter panel row (%s) with no value chosen asks for no filter', (operator) => {
    const panel = { ...noPanel, conditions: [{ id: 'a', field: 'status', operator, value: [] }] };
    expect(buildEffectiveFilter(undefined, panel as never, [])).toBeUndefined();
  });

  it('a toggle whose `defaultValues` is empty adds no condition when pressed', () => {
    const told = vi.fn();
    const config = { element: 'toggle', fields: [{ field: 'status', label: 'Status', defaultValues: [] }] } as unknown as Config;
    render(<UserFilters config={config} data={[]} onFilterChange={told} />);
    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    expect(told).toHaveBeenCalled();
    expect(queryOf(told.mock.calls.at(-1)?.[0])).toBeUndefined();
  });
});
