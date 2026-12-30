/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46825 — what a stored view says about a field the reader may not
 * use, beside its filter (`ListView.closedFilterChip-46825`): its sort, its
 * grouping, a board's settings, the row colour and a quick filter's own label.
 *
 * Outside the design of a shared view a sort or group level on such a field
 * reads under the neutral name, with no direction. In the reader's own view
 * (the host passes `viewDefaults.filters`) they can remove it; one a shared
 * view stores is locked, and every edit of another level keeps it in place.
 */
import * as React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { ComponentRegistry, attachObjectSortability } from '@object-ui/core';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { MePermissionsProvider, ServerReadScope, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import '@object-ui/components';
import { ListView } from '../ListView';
import { ListConditionsBlock } from '../conditions/ListConditionsBlock';

registerAllFields();
/** The grid's and the board's props, newest: this file is about the list's own controls. */
let drawn: Record<string, any> = {};
const VIEWS = ['object-grid', 'object-kanban'];
const before = VIEWS.map((name) => ComponentRegistry.get(name));
beforeAll(() => VIEWS.forEach((name) => ComponentRegistry.register(name, ((props: Record<string, any>) => { drawn = props; return null; }) as never)));
afterAll(() => VIEWS.forEach((name, i) => (before[i] ? ComponentRegistry.register(name, before[i] as never) : ComponentRegistry.unregister(name))));
afterEach(() => {
  cleanup();
  drawn = {};
  vi.unstubAllGlobals();
});

const NEUTRAL = 'Field not available';
/** The closed fields' names and labels, and a direction word of theirs. */
const TOLD = /secret|budget|stage|hush|High → Low/i;

const FIELDS: Record<string, Record<string, unknown>> = {
  title: { type: 'text', label: 'Title' },
  spent: { type: 'number', label: 'Spent' },
  phase: { type: 'select', label: 'Phase', options: [{ value: 'a', label: 'A' }] },
  budget: { type: 'number', label: 'Secret Budget' },
  stage: { type: 'select', label: 'Secret Stage', options: [{ value: 'hush', label: 'Hush' }] },
};
const { budget: _b, stage: _s, ...SERVED } = FIELDS;
const CLOSED = { readable: false, editable: false };
const answer = (closed: string[], capabilities?: string[]): MePermissionsAuthenticatedResponse => ({
  authenticated: true,
  userId: 'u1',
  tenantId: null,
  hasAnyQueue: false,
  objectsUsingQueues: [],
  positions: [],
  permissionSets: ['member'],
  objects: { deal: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  fields: Object.fromEntries(closed.map((name) => [name, CLOSED])),
  ...(capabilities ? { systemPermissions: capabilities } : {}),
});
type Reader = { perms: MePermissionsAuthenticatedResponse; fields: typeof FIELDS };
const BY_ANSWER: Reader = { perms: answer(['deal.budget', 'deal.stage']), fields: FIELDS };
const MISSING: Reader = { perms: answer([], ['read_reports']), fields: SERVED };
const AUTHOR: Reader = { perms: answer([], ['manage_metadata']), fields: FIELDS };

let reader: Reader = BY_ANSWER;
const forEachReader = (cases: () => void) => describe.each([
  ['closed by their permission answer', BY_ANSWER],
  ['missing from the definition they are served', MISSING],
])('%s', (_name, who) => {
  beforeEach(() => { reader = who; });
  cases();
});

const SORT = [{ field: 'budget', order: 'desc' }, { field: 'title', order: 'asc' }];
const level = (field: string, rest: Record<string, unknown> = {}) => ({ field, order: 'asc', collapsed: false, ...rest });

function mount({ view = {}, own = false, who = reader, designed = [], definition, props = {} }: {
  view?: Record<string, unknown>;
  /** The reader's own view, as the host says it. */
  own?: boolean;
  who?: Reader;
  designed?: string[];
  /** In place of the definition's answer: one still on its way. */
  definition?: Promise<unknown>;
  props?: Record<string, unknown>;
}) {
  const def = { name: 'deal', fields: who.fields };
  attachObjectSortability(def, Object.fromEntries(Object.keys(who.fields).map((field) => [field, { sortable: true }])));
  const dataSource = {
    find: vi.fn(async () => ({ data: [{ id: 'r1', title: 'One', spent: 1, phase: 'a' }], total: 1 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async (): Promise<unknown> => definition ?? def),
  };
  const onSortChange = vi.fn();
  const onGroupingChange = vi.fn();
  const schema = {
    type: 'list-view', objectName: 'deal', viewType: 'grid', columns: ['title', 'spent'],
    userActions: { sort: true, group: true, rowColor: true }, ...view,
  };
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
        <MePermissionsProvider initialPermissions={who.perms}>
          <ServerReadScope objects={designed}>
            <ListView
              schema={schema as unknown as ListViewSchema}
              dataSource={dataSource}
              viewDefaults={{ sort: view.sort, grouping: view.grouping, ...(own ? { filters: undefined } : {}) } as never}
              onSortChange={onSortChange}
              onGroupingChange={onGroupingChange}
              {...props}
            />
          </ServerReadScope>
        </MePermissionsProvider>
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  return { dataSource, onSortChange, onGroupingChange };
}

const sortedBy = (fn: ReturnType<typeof vi.fn>) => fn.mock.lastCall![0].map((s: { field: string; order: string }) => `${s.field} ${s.order}`);
const groupedBy = (fn: ReturnType<typeof vi.fn>) => fn.mock.lastCall![0]?.fields.map((l: { field: string }) => l.field);
const phone = () => vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
  matches: query === '(max-width: 639.98px)', media: query,
  addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
})));
const sortChip = async () => {
  await waitFor(() => expect(screen.getByTestId('condition-sort')).toHaveTextContent(NEUTRAL));
  return screen.getByTestId('condition-sort');
};
const openSort = async () => {
  fireEvent.click(await sortChip());
  return screen.findByTestId('sort-chip-panel');
};

describe('a stored sort on a field the reader may not use (objectstack#46825)', () => forEachReader(() => {
  it('own view: the chip and the panel say the neutral name and no direction; the level can be removed', async () => {
    const { onSortChange } = mount({ view: { sort: SORT }, own: true });
    const chip = await sortChip();
    expect(chip).toHaveTextContent('+1');
    expect(chip.outerHTML).not.toMatch(TOLD);
    const panel = await openSort();
    expect(panel.outerHTML).not.toMatch(TOLD);
    expect(within(panel).getAllByTestId('sort-builder-row')).toHaveLength(1);
    fireEvent.click(within(panel).getByRole('button', { name: `Remove ${NEUTRAL}` }));
    await waitFor(() => expect(onSortChange).toHaveBeenCalled());
    expect(sortedBy(onSortChange)).toEqual(['title asc']);
  });

  it('shared view: the level is locked, and an edit of the other one keeps it in place', async () => {
    const { onSortChange } = mount({ view: { sort: [SORT[1], SORT[0], { field: 'spent', order: 'asc' }] } });
    await waitFor(() => expect(screen.getByTestId('condition-sort')).toHaveTextContent('Sorted by Title'));
    fireEvent.click(screen.getByTestId('condition-sort'));
    const panel = await screen.findByTestId('sort-chip-panel');
    const line = within(panel).getByTestId('sort-closed-level');
    expect(line).toHaveTextContent(NEUTRAL);
    expect(line).toHaveAttribute('data-locked', 'true');
    expect(within(line).queryByRole('button')).toBeNull();
    expect(panel.outerHTML).not.toMatch(TOLD);
    const rows = within(panel).getAllByTestId('sort-builder-row');
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Remove sort' }));
    await waitFor(() => expect(onSortChange).toHaveBeenCalled());
    expect(sortedBy(onSortChange)).toEqual(['title asc', 'budget desc']);
  });

  it.each([[true, null], [false, 'true']])('on a phone, own view %s: the row says the neutral name, no direction and no menu', async (own, locked) => {
    phone();
    const { onSortChange } = mount({ view: { sort: SORT }, own });
    await waitFor(() => expect(screen.getByTestId('phone-sort-chip')).toHaveAttribute('data-count', '2'));
    fireEvent.click(screen.getByTestId('phone-sort-chip'));
    const line = await screen.findByTestId('sort-closed-level');
    expect(line).toHaveTextContent(NEUTRAL);
    expect(line.getAttribute('data-locked')).toBe(locked);
    expect(screen.getByTestId('phone-sort-panel').outerHTML).not.toMatch(TOLD);
    expect(within(line).queryByTestId('sort-builder-row-menu')).toBeNull();
    if (locked) {
      expect(within(line).queryByRole('button')).toBeNull();
      return;
    }
    fireEvent.click(within(line).getByRole('button', { name: `Remove ${NEUTRAL}` }));
    fireEvent.click(screen.getByTestId('phone-sort-panel-apply'));
    await waitFor(() => expect(onSortChange).toHaveBeenCalled());
    expect(sortedBy(onSortChange)).toEqual(['title asc']);
  });

  it('a sort picked in a column\'s header goes first and keeps the level, also when it was the only one', async () => {
    const { onSortChange } = mount({ view: { sort: [SORT[0]] } });
    await sortChip();
    await waitFor(() => expect(typeof drawn.onSortChange).toBe('function'));
    await act(async () => { drawn.onSortChange([{ field: 'title', order: 'asc' }]); });
    await waitFor(() => expect(onSortChange).toHaveBeenCalled());
    expect(sortedBy(onSortChange)).toEqual(['title asc', 'budget desc']);
  });

  it('a record page\'s related list says the same, locked', async () => {
    const onSortChange = vi.fn();
    render(
      <MePermissionsProvider initialPermissions={reader.perms}>
        <ListConditionsBlock
          objectName="deal"
          objectDef={{ name: 'deal', fields: reader.fields } as never}
          shownFields={['title']}
          sort={SORT.map((s, i) => ({ id: `s${i}`, ...s })) as never}
          onSortChange={onSortChange}
          filters={{ id: 'root', logic: 'and', conditions: [] } as never}
          onFiltersChange={() => {}}
        />
      </MePermissionsProvider>,
    );
    const chip = screen.getByTestId('condition-sort');
    expect(chip.getAttribute('aria-label')).toContain(NEUTRAL);
    expect(chip.outerHTML).not.toMatch(TOLD);
    fireEvent.click(chip);
    const panel = await screen.findByTestId('sort-chip-panel');
    expect(panel.outerHTML).not.toMatch(TOLD);
    expect(within(panel).getByTestId('sort-closed-level')).toHaveAttribute('data-locked', 'true');
  });

  it('while the definition is being read, the chip holds its place with no words', async () => {
    mount({ view: { sort: SORT }, definition: new Promise(() => {}) });
    const chip = await screen.findByTestId('condition-sort');
    expect(within(chip).getByTestId('condition-unread')).toBeInTheDocument();
    expect(chip).toHaveAccessibleName('Sort');
    expect(chip.outerHTML).not.toMatch(TOLD);
  });
}));

const settings = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'View settings' }));
  return screen.findByTestId('options-menu');
};
const GROUPING = { fields: [level('stage', { label: 'Secret heading' }), level('phase')] };

describe('a stored grouping on a field missing from the definition the reader is served (objectstack#46825)', () => {
  beforeEach(() => { reader = MISSING; });

  it('own view: the Group row and its panel say the neutral name; the level can be removed', async () => {
    const { onGroupingChange } = mount({ view: { grouping: GROUPING }, own: true });
    const menu = await settings();
    const row = within(menu).getByTestId('options-row-group');
    await waitFor(() => expect(row).toHaveTextContent(`${NEUTRAL} › Phase`));
    expect(menu.outerHTML).not.toMatch(TOLD);
    fireEvent.click(row);
    const page = await screen.findByTestId('options-page-group');
    expect(page.outerHTML).not.toMatch(TOLD);
    fireEvent.click(within(page).getByRole('button', { name: `Remove ${NEUTRAL}` }));
    expect(groupedBy(onGroupingChange)).toEqual(['phase']);
  });

  it('shared view: locked; an edit of the other level and "Clear" both keep it, as stored', async () => {
    const { onGroupingChange } = mount({ view: { grouping: GROUPING } });
    const menu = await settings();
    await waitFor(() => expect(within(menu).getByTestId('options-row-group')).toHaveTextContent(NEUTRAL));
    fireEvent.click(within(menu).getByTestId('options-row-group'));
    const page = await screen.findByTestId('options-page-group');
    const line = within(page).getByTestId('group-closed-level');
    expect(line).toHaveAttribute('data-locked', 'true');
    expect(within(line).queryByRole('button')).toBeNull();
    fireEvent.click(within(page).getByTestId('grouping-order-0'));
    expect(onGroupingChange.mock.lastCall![0]).toEqual({ fields: [GROUPING.fields[0], level('phase', { order: 'desc' })] });
    fireEvent.click(within(page).getByTestId('options-group-clear'));
    expect(onGroupingChange.mock.lastCall![0]).toEqual({ fields: [GROUPING.fields[0]] });
    // Nothing left to clear.
    expect(within(page).queryByTestId('options-group-clear')).toBeNull();
  });

  it('the wide toolbar\'s Group popover does the same', async () => {
    const { onGroupingChange } = mount({ view: { grouping: GROUPING, compactToolbar: false } });
    fireEvent.click(await screen.findByRole('button', { name: /^Group/ }));
    const line = await screen.findByTestId('group-closed-level');
    expect(line).toHaveTextContent(NEUTRAL);
    expect(line.parentElement!.outerHTML).not.toMatch(TOLD);
    expect(within(line).queryByRole('button')).toBeNull();
    fireEvent.click(screen.getByTestId('clear-grouping'));
    expect(onGroupingChange.mock.lastCall![0]).toEqual({ fields: [GROUPING.fields[0]] });
  });
});

describe('a board\'s settings on a field missing from the definition the reader is served (objectstack#46825)', () => {
  it('the lane field reads under the neutral name; a card field and a statistic say nothing, and a write keeps them', async () => {
    const onKanbanChange = vi.fn();
    mount({
      who: MISSING,
      view: { viewType: 'kanban', columns: ['title'], kanban: { groupByField: 'stage', columns: ['title', 'budget', 'spent'], summary: { type: 'sum', field: 'budget' } } },
      props: { onKanbanChange },
    });
    const menu = await settings();
    await waitFor(() => expect(within(menu).getByTestId('options-row-lane-field')).toHaveTextContent(NEUTRAL));
    expect(menu.outerHTML).not.toMatch(TOLD);
    fireEvent.click(within(menu).getByRole('button', { name: /Hide.*Spent/ }));
    expect(onKanbanChange).toHaveBeenCalledWith({ columns: ['title', 'budget'] });
    fireEvent.click(within(menu).getByTestId('options-row-lane-field'));
    await waitFor(() => expect(screen.getByTestId('options-page-lane-field').outerHTML).not.toMatch(TOLD));
  });
});

describe('the row colour on a field missing from the definition the reader is served (objectstack#46825)', () => {
  it('says nothing, as one the permission answer closes', async () => {
    mount({ who: MISSING, view: { rowColor: { field: 'stage', colors: { hush: 'red' } } } });
    const menu = await settings();
    await waitFor(() => expect(within(menu).getByTestId('options-row-color')).toHaveTextContent('None'));
    expect(menu.outerHTML).not.toMatch(TOLD);
  });
});

describe('a quick filter\'s declared label on such a field (objectstack#46825)', () => {
  const view = { userFilters: { element: 'dropdown', fields: [{ field: 'phase', label: 'Phase of it' }, { field: 'stage', label: 'Secret word' }] } };

  forEachReader(() => it('is not said once the definition is read, held or not', async () => {
    mount({ view });
    await waitFor(() => expect(screen.queryByTestId('user-filters')?.outerHTML ?? '').not.toMatch(TOLD));
    expect(screen.getByTestId('user-filters')).toHaveTextContent('Phase of it');
    cleanup();
    mount({ view, props: { userFilterSelections: { stage: ['hush'] } } });
    await waitFor(() => expect(screen.getByTestId('filter-badge-closed')).toHaveTextContent(NEUTRAL));
    expect(screen.getByTestId('user-filters').outerHTML).not.toMatch(TOLD);
  }));
});

describe('CONTROL: who is told the field (objectstack#46825)', () => {
  it.each<[string, Reader, string[]]>([
    ['a reader served the whole definition', AUTHOR, []],
    ['the design of a shared view', { ...BY_ANSWER }, ['deal']],
  ])('%s reads the sort and the grouping as before', async (_name, who, designed) => {
    mount({ who, designed, view: { sort: SORT, grouping: GROUPING } });
    await waitFor(() => expect(screen.getByTestId('condition-sort')).toHaveTextContent('Sorted by Secret Budget'));
    fireEvent.click(screen.getByTestId('condition-sort'));
    const panel = await screen.findByTestId('sort-chip-panel');
    expect(within(panel).getAllByTestId('sort-builder-row')).toHaveLength(2);
    expect(within(panel).queryByTestId('sort-closed-level')).toBeNull();
    fireEvent.keyDown(panel, { key: 'Escape' });
    const menu = await settings();
    expect(within(menu).getByTestId('options-row-group')).toHaveTextContent('Secret Stage › Phase');
  });
});
