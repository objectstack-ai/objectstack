/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46825 — the filter of a view on a field the reader may not use.
 *
 * Outside the design of a shared view its chip stays, under a neutral name:
 * no field name, no operator and no value, in no text, title or accessible
 * name. It still filters. The reader removes it where the condition is theirs;
 * one of the view's own is locked, as every other one of the view's is. While
 * a shared view is designed (`ServerReadScope`) the field is named as usual.
 *
 * Two readers may not use a field: one whose permission answer closes it, and
 * one it is taken out of the served definition for, about whom the answer says
 * nothing. Every case runs for both.
 */
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { attachObjectSortability } from '@object-ui/core';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { MePermissionsProvider, ServerReadScope, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import '@object-ui/components';
import { ListView } from '../ListView';
import { isMissingFromServedDefinition } from '../servedDefinition';
import { ClosedUserFilters, UserFilters } from '../UserFilters';
import { ListConditionsBlock } from '../conditions/ListConditionsBlock';

registerAllFields();
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NEUTRAL = 'Field not available';
const TOLD = /secret|budget|7777|hush|rank|Account|greater|Alpha/i;

const DEFS: Record<string, { name: string; fields: Record<string, Record<string, unknown>> }> = {
  deal: {
    name: 'deal',
    fields: {
      title: { type: 'text', label: 'Title' },
      spent: { type: 'number', label: 'Spent' },
      budget: { type: 'number', label: 'Secret Budget' },
      stage: { type: 'select', label: 'Secret Stage', options: [{ value: 'hush', label: 'Hush' }] },
      account: { type: 'lookup', label: 'Account', reference: 'account' },
    },
  },
  account: { name: 'account', fields: { city: { type: 'text', label: 'City' }, rank: { type: 'number', label: 'Secret Rank' } } },
};
const CLOSED = { readable: false, editable: false };
const answer = (closed: string[], capabilities?: string[]): MePermissionsAuthenticatedResponse => ({
  authenticated: true,
  userId: 'u1',
  tenantId: null,
  hasAnyQueue: false,
  objectsUsingQueues: [],
  positions: [],
  permissionSets: ['member'],
  objects: Object.fromEntries(['deal', 'account'].map((name) => [name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true }])),
  fields: Object.fromEntries(closed.map((name) => [name, CLOSED])),
  ...(capabilities ? { systemPermissions: capabilities } : {}),
});
const RESTRICTED = answer(['deal.budget', 'deal.stage', 'account.rank']);
const FULL = answer([]);
/** An ordinary reader, and one who is served every definition whole. */
const MEMBER = answer([], ['read_reports']);
const AUTHOR = answer([], ['manage_metadata']);

type Defs = typeof DEFS;
const without = (defs: Defs, ...names: string[]): Defs => Object.fromEntries(Object.entries(defs).map(([object, def]) =>
  [object, { ...def, fields: Object.fromEntries(Object.entries(def.fields).filter(([field]) => !names.includes(`${object}.${field}`))) }]));
const SERVED = without(DEFS, 'deal.budget', 'deal.stage', 'account.rank');

/** Who the cases below are for: set by `forEachReader`. */
let reader: { perms: MePermissionsAuthenticatedResponse; defs: Defs } = { perms: RESTRICTED, defs: DEFS };
const forEachReader = (cases: () => void) => describe.each([
  ['closed by their permission answer', { perms: RESTRICTED, defs: DEFS }],
  ['missing from the definition they are served', { perms: MEMBER, defs: SERVED }],
])('%s', (_name, who) => {
  beforeEach(() => { reader = who; });
  cases();
});

type Row = { id: string; field: string; operator: string; value: unknown };
const TITLE: Row = { id: 'open', field: 'title', operator: 'contains', value: 'zz' };
const BUDGET: Row = { id: 'closed', field: 'budget', operator: 'greater_than', value: 7777 };
/** Every shape a condition on a closed field takes. */
const SHAPES: Array<[string, Row]> = [
  ['its own field', BUDGET],
  ['a select, whose value has a label', { id: 'closed', field: 'stage', operator: 'in', value: ['hush'] }],
  ['the second field of a comparison', { id: 'closed', field: 'spent', operator: 'greater_than', value: { $field: 'budget' } }],
];

function source(find: (object: string) => unknown = async () => ({ data: [], total: 0 }), defs: Defs = reader.defs) {
  return {
    find: vi.fn(find),
    findOne: vi.fn(async () => null),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async (name: string): Promise<unknown> => defs[name]),
  };
}

function mount({ rows, logic = 'and', view = {}, perms = reader.perms, designed = [], dataSource = source(), props = {} }: {
  rows?: Row[];
  logic?: 'and' | 'or';
  view?: Record<string, unknown>;
  perms?: MePermissionsAuthenticatedResponse;
  designed?: string[];
  dataSource?: ReturnType<typeof source>;
  props?: Record<string, unknown>;
}) {
  const onFilterChange = vi.fn();
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
        <MePermissionsProvider initialPermissions={perms}>
          <ServerReadScope objects={designed}>
            <ListView
              schema={{ type: 'list-view', objectName: 'deal', viewType: 'grid', columns: ['title', 'spent'], ...view } as unknown as ListViewSchema}
              dataSource={dataSource}
              initialFilters={rows ? ({ id: 'root', logic, conditions: rows } as never) : undefined}
              onFilterChange={onFilterChange}
              {...props}
            />
          </ServerReadScope>
        </MePermissionsProvider>
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  return { dataSource, onFilterChange };
}

/** Everything an element says or carries: its text, titles, accessible names and data attributes. */
const saidBy = (el: Element) => el.outerHTML;
const sentFilter = (dataSource: ReturnType<typeof source>) => JSON.stringify(dataSource.find.mock.lastCall);
const rowIds = (group: { conditions: Row[] }) => group.conditions.map((row) => row.id);

describe('a condition the reader holds on a field they may not use (objectstack#46825)', () => forEachReader(() => {
  it.each(SHAPES)('%s: a neutral chip that still filters and can be removed, which keeps the other one', async (_name, closed) => {
    const { dataSource, onFilterChange } = mount({ rows: [closed, TITLE] });
    const chip = await screen.findByTestId('filter-chip-closed');
    expect(chip).toHaveTextContent(NEUTRAL);
    expect(saidBy(chip)).not.toMatch(TOLD);
    expect(within(chip).getAllByRole('button')).toHaveLength(1);
    await waitFor(() => expect(sentFilter(dataSource)).toContain(closed.field));
    fireEvent.click(within(chip).getByRole('button', { name: `Remove ${NEUTRAL}` }));
    await waitFor(() => expect(screen.queryByTestId('filter-chip-closed')).toBeNull());
    expect(rowIds(onFilterChange.mock.lastCall![0])).toEqual(['open']);
    expect(screen.getByTestId('filter-chip-open-title')).toBeInTheDocument();
  });

  it('through a lookup that is closed, to a related record\'s field: the chip names neither, and can be removed', async () => {
    const { onFilterChange } = mount({ rows: [{ id: 'closed', field: 'account.city', operator: 'contains', value: 'Alpha' }], ...(reader.defs === DEFS ? { perms: answer(['deal.account']) } : { dataSource: source(undefined, without(DEFS, 'deal.account')) }) });
    const open = await screen.findByRole('button', { name: NEUTRAL });
    expect(open).toHaveAttribute('title', NEUTRAL);
    fireEvent.click(screen.getByRole('button', { name: `Remove ${NEUTRAL}` }));
    await waitFor(() => expect(onFilterChange.mock.lastCall![0].conditions).toEqual([]));
  });

  it('removing another condition, or changing it, keeps the closed one', async () => {
    const { onFilterChange } = mount({ rows: [BUDGET, TITLE] });
    fireEvent.click(await screen.findByTestId('filter-chip-remove-title'));
    expect(onFilterChange.mock.lastCall![0].conditions).toEqual([BUDGET]);
  });

  it('in an any-of filter: the one chip of the group tells nothing, and the advanced panel lists a neutral line in its place', async () => {
    const { onFilterChange } = mount({ rows: [BUDGET, TITLE], logic: 'or' });
    const chips = await screen.findByTestId('condition-chips');
    await waitFor(() => expect(within(chips).getByTestId('filter-chip-advanced')).toBeInTheDocument());
    expect(saidBy(chips)).not.toMatch(TOLD);
    fireEvent.click(within(chips).getByTestId('filter-chip-open-advanced'));
    const line = await screen.findByTestId('filter-closed-condition');
    const panel = line.parentElement!;
    expect(line).toHaveTextContent(NEUTRAL);
    expect(panel.outerHTML).not.toMatch(TOLD);
    // An edit of the other condition keeps the closed one, in its place.
    fireEvent.change(within(panel).getByDisplayValue('zz'), { target: { value: 'zzz' } });
    await waitFor(() => expect(onFilterChange).toHaveBeenCalled());
    expect(onFilterChange.mock.lastCall![0]).toMatchObject({ logic: 'or', conditions: [BUDGET, { ...TITLE, value: 'zzz' }] });
    fireEvent.click(screen.getByTestId('filter-closed-condition-remove'));
    await waitFor(() => expect(rowIds(onFilterChange.mock.lastCall![0])).toEqual(['open']));
  });

  it('on a phone: the filter sheet lists it under the neutral name, to be removed and not opened', async () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 639.98px)', media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
    })));
    const { onFilterChange } = mount({ rows: [BUDGET, TITLE] });
    const trigger = await screen.findByTestId('phone-filter-chip');
    expect(trigger).toHaveAttribute('data-count', '2');
    fireEvent.click(trigger);
    const [item, other] = await screen.findAllByTestId('phone-filter-item');
    expect(item).toHaveTextContent(NEUTRAL);
    expect(saidBy(item)).not.toMatch(TOLD);
    expect(within(item).queryByTestId('phone-filter-item-open')).toBeNull();
    expect(within(other).getByTestId('phone-filter-item-open')).toBeInTheDocument();
    fireEvent.click(within(item).getByRole('button', { name: `Remove ${NEUTRAL}` }));
    fireEvent.click(screen.getByTestId('phone-filter-panel-apply'));
    await waitFor(() => expect(onFilterChange).toHaveBeenCalled());
    expect(rowIds(onFilterChange.mock.lastCall![0])).toEqual(['open']);
  });

  it('a list the server refuses over that field: the sentence does not name it, and the chip stays to be removed', async () => {
    const refusal = Object.assign(new Error('refused'), { code: 'INVALID_FIELD', httpStatus: 400, details: { error: 'refused', code: 'INVALID_FIELD', field: 'budget', object: 'deal' } });
    mount({ rows: [BUDGET], dataSource: source(async () => { throw refusal; }) });
    const panel = await screen.findByTestId('list-error-state');
    await waitFor(() => expect(screen.getByTestId('filter-chip-closed')).toBeInTheDocument());
    expect(saidBy(panel)).not.toMatch(TOLD);
    expect(screen.getByTestId('filter-chip-remove-closed')).toBeInTheDocument();
  });

  it('a record page\'s related list draws the same chip', () => {
    const onFiltersChange = vi.fn();
    render(
      <MePermissionsProvider initialPermissions={reader.perms}>
        <ListConditionsBlock
          objectName="deal"
          objectDef={reader.defs.deal}
          shownFields={['title']}
          sort={[]}
          onSortChange={() => {}}
          filters={{ id: 'root', logic: 'and', conditions: [BUDGET, TITLE] } as never}
          onFiltersChange={onFiltersChange}
        />
      </MePermissionsProvider>,
    );
    expect(saidBy(screen.getByTestId('filter-chip-closed'))).not.toMatch(TOLD);
    fireEvent.click(screen.getByTestId('filter-chip-remove-closed'));
    expect(rowIds(onFiltersChange.mock.lastCall![0])).toEqual(['open']);
  });

  it('CONTROL: a reader who may use the field, and the design of a shared view, read the field, the operator and the value', async () => {
    mount({ rows: [BUDGET], perms: FULL, dataSource: source(undefined, DEFS) });
    await waitFor(() => expect(screen.getByTestId('filter-chip-open-budget')).toHaveTextContent(/Secret Budget.*7,?777/));
    expect(screen.queryByTestId('filter-chip-closed')).toBeNull();
    cleanup();
    mount({ rows: [BUDGET], designed: ['deal', 'account'], perms: RESTRICTED, dataSource: source(undefined, DEFS) });
    await waitFor(() => expect(screen.getByTestId('filter-chip-open-budget')).toHaveTextContent(/Secret Budget.*7,?777/));
    expect(screen.queryByTestId('filter-chip-closed')).toBeNull();
  });
}));

describe('the filter a shared view stores on such a field (objectstack#46825)', () => forEachReader(() => {
  const rule = ({ field, operator, value }: Row) => ({ field, operator, value });
  const viewChips = () => screen.findAllByTestId('view-condition-chip');

  it.each(SHAPES)('%s: a locked neutral chip, and the filter is still sent', async (_name, closed) => {
    const { dataSource, onFilterChange } = mount({ view: { filter: [rule(closed), rule(TITLE)] } });
    await waitFor(async () => expect((await viewChips())[0]).toHaveTextContent(NEUTRAL));
    const [chip, other] = await viewChips();
    expect(saidBy(chip)).not.toMatch(TOLD);
    expect(chip).toHaveAttribute('data-locked', 'true');
    expect(within(chip).queryByRole('button')).toBeNull();
    expect(other).toHaveAttribute('data-field', 'title');
    await waitFor(() => expect(sentFilter(dataSource)).toContain(closed.field));
    expect(onFilterChange).not.toHaveBeenCalled();
  });

  it('inside an any-of group: that member is neutral, the other is worded', async () => {
    mount({ view: { filter: [{ or: [rule(BUDGET), rule(TITLE)] }] } });
    await waitFor(async () => expect((await viewChips())[0]).toHaveTextContent(NEUTRAL));
    const [chip] = await viewChips();
    expect(chip).toHaveTextContent('Title');
    expect(saidBy(chip)).not.toMatch(TOLD);
  });

  it('CONTROL: while the shared view is designed, the chip names the field', async () => {
    mount({ view: { filter: [rule(BUDGET)] }, designed: ['deal', 'account'], perms: RESTRICTED, dataSource: source(undefined, DEFS) });
    await waitFor(async () => expect((await viewChips())[0]).toHaveTextContent(/Secret Budget.*7,?777/));
  });
}));

describe('a quick filter a selection holds on such a field (objectstack#46825)', () => {
  forEachReader(() => it('dropdown: one neutral chip, which clears it', async () => {
    mount({ view: { userFilters: { element: 'dropdown', fields: [{ field: 'title' }, { field: 'stage' }] } }, props: { userFilterSelections: { stage: ['hush'] } } });
    const chip = await screen.findByTestId('filter-badge-closed');
    expect(chip).toHaveTextContent(NEUTRAL);
    expect(saidBy(screen.getByTestId('user-filters'))).not.toMatch(TOLD);
    fireEvent.click(within(chip).getByRole('button', { name: `Remove ${NEUTRAL}` }));
    await waitFor(() => expect(screen.queryByTestId('filter-badge-closed')).toBeNull());
  }));

  it('toggle: one neutral chip while it is on, which turns it off', () => {
    const onFilterChange = vi.fn();
    render(
      <ClosedUserFilters.Provider value={new Set(['stage'])}>
        <UserFilters config={{ element: 'toggle', fields: [{ field: 'stage', defaultValues: ['hush'] }] } as never} objectDef={DEFS.deal} onFilterChange={onFilterChange} />
      </ClosedUserFilters.Provider>,
    );
    const chip = screen.getByTestId('filter-badge-closed');
    expect(saidBy(screen.getByTestId('user-filters-toggle'))).not.toMatch(TOLD);
    fireEvent.click(within(chip).getByRole('button', { name: `Remove ${NEUTRAL}` }));
    expect(screen.queryByTestId('filter-badge-closed')).toBeNull();
    expect(onFilterChange).toHaveBeenLastCalledWith([]);
  });
});

describe('a name the definition lacks that a filter rightly holds (objectstack#46825)', () => {
  const rule = (field: string) => ({ field, operator: 'equals', value: '7777' });
  const chipText = async () => (await screen.findByTestId('view-condition-chip')).textContent;
  const LISTED = { deal: { name: 'deal', fields: { title: { type: 'text', label: 'Title' } } } } as Defs;

  it.each(['id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'owner_id', 'organization_id'])('the platform column %s', async (field) => {
    mount({ view: { filter: [rule(field), rule('budget')] }, perms: MEMBER, dataSource: source(undefined, LISTED) });
    // The other chip turned neutral: the definition has been judged.
    await waitFor(() => expect(screen.getAllByTestId('view-condition-chip')[1]).toHaveTextContent(NEUTRAL));
    expect(screen.getAllByTestId('view-condition-chip')[0]).toHaveAttribute('data-field', field);
  });

  it('a field of a related record and a key inside a field, by their path', async () => {
    const defs = { ...SERVED, deal: { ...SERVED.deal, fields: { ...SERVED.deal.fields, address: { type: 'address', label: 'Address' } } } };
    mount({ view: { filter: [rule('account.city'), rule('address.town'), rule('budget')] }, perms: MEMBER, dataSource: source(undefined, defs) });
    await waitFor(() => expect(screen.getAllByTestId('view-condition-chip')[2]).toHaveTextContent(NEUTRAL));
    const [path, key] = screen.getAllByTestId('view-condition-chip');
    await waitFor(() => expect(path).toHaveTextContent(/City/));
    expect(key).toHaveAttribute('data-field', 'address.town');
  });

  it.each<[string, () => Promise<unknown>]>([
    ['an object whose definition lists no field', async () => ({ name: 'deal', fields: {} })],
    ['an object the server serves no definition of', async () => undefined],
    ['a definition that failed to load', async () => { throw new Error('offline'); }],
    ['a field of a package that is switched off', async () => ({ ...LISTED.deal, _withheldFields: { budget: 'com.example.off' } })],
  ])('%s', async (_name, served) => {
    const dataSource = source();
    dataSource.getObjectSchema = vi.fn(served) as never;
    mount({ view: { filter: [rule('budget')] }, perms: MEMBER, dataSource });
    await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
    expect(await chipText()).toMatch(/budget/);
  });

  it('the definition still in hand is the one of the object shown before', () => {
    const perms = { isLoaded: true, hasCapabilities: () => false };
    expect(isMissingFromServedDefinition(perms, 'deal', SERVED.deal, 'budget')).toBe(true);
    expect(isMissingFromServedDefinition(perms, 'account', SERVED.deal, 'budget')).toBe(false);
  });

  it('a key of the rows the host handed in', async () => {
    mount({ view: { filter: [rule('budget')], data: [{ id: '1', title: 'A' }, { id: '2', budget: '7777' }] }, perms: MEMBER, dataSource: source(undefined, LISTED) });
    await screen.findAllByText('Title');
    expect(await chipText()).toMatch(/budget/);
  });

  it('a condition says nothing until the definition that answers for its field is read, then its label or the neutral name', async () => {
    const answers: Record<string, (def: unknown) => void> = {};
    const dataSource = source();
    dataSource.getObjectSchema = vi.fn((name: string) => new Promise((done) => { answers[name] = done; })) as never;
    const said: string[] = [];
    const watch = new MutationObserver(() => said.push(document.body.innerHTML));
    watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    mount({ rows: [TITLE, BUDGET], view: { filter: [rule('spent'), rule('stage'), { or: [rule('budget'), rule('title')] }, rule('account.city'), rule('account.rank')] }, perms: MEMBER, dataSource });
    const row = await screen.findByTestId('condition-chips');
    expect(within(row).getAllByTestId('condition-unread')).toHaveLength(7);
    expect(row.textContent).toBe('SortReset');
    expect(saidBy(row)).not.toMatch(/budget|stage|spent|account|7777|zz/);

    await act(async () => { answers.deal(SERVED.deal); });
    await waitFor(() => expect(within(row).getAllByTestId('condition-unread')).toHaveLength(2));
    expect(screen.getAllByTestId('view-condition-chip').map((chip) => chip.textContent)).toEqual([expect.stringMatching(/^Spent.*7777/), NEUTRAL, expect.stringContaining(NEUTRAL)]);
    expect(saidBy(row)).not.toMatch(/›|rank/i);

    await act(async () => { answers.account(SERVED.account); });
    await waitFor(() => expect(within(row).queryByTestId('condition-unread')).toBeNull());
    expect(row).toHaveTextContent(/Account › City.*7777/);
    watch.disconnect();
    expect(said.join('')).not.toMatch(/budget|rank|hush/i);
  });

  it('a reader who is served the whole definition reads the unknown name, as an author who mistyped it must', async () => {
    mount({ rows: [{ ...BUDGET, id: 'own' }], view: { filter: [rule('stage')], userFilters: { element: 'dropdown', fields: [{ field: 'stagee' }] } }, perms: AUTHOR, designed: ['deal'], dataSource: source(undefined, SERVED) });
    expect(await screen.findByTestId('filter-chip-open-budget')).toHaveTextContent(/budget.*7777/);
    expect(await chipText()).toMatch(/stage/);
    expect(screen.queryByText(NEUTRAL)).toBeNull();
  });
});

describe('what a member is offered beside it (objectstack#46825)', () => {
  it('a quick filter the view offers on a missing field is not drawn, and the others are', async () => {
    mount({ view: { userFilters: { element: 'dropdown', fields: [{ field: 'title' }, { field: 'stage' }] } }, perms: MEMBER, dataSource: source(undefined, SERVED) });
    await waitFor(() => expect(saidBy(screen.getByTestId('user-filters'))).not.toMatch(/stage/));
    expect(screen.getByTestId('user-filters')).toHaveTextContent('Title');
  });

  it('the second field of a comparison on a related record is read off the related object\'s definition', async () => {
    mount({ view: { filter: [{ field: 'account.city', operator: 'equals', value: { $field: 'rank' } }] }, perms: MEMBER, dataSource: source(undefined, SERVED) });
    await waitFor(() => expect(screen.getByTestId('view-condition-chip')).toHaveTextContent(NEUTRAL));
    expect(saidBy(screen.getByTestId('view-condition-chip'))).not.toMatch(TOLD);
  });

  it('a change of one sort level keeps the level the view stores on a missing field', async () => {
    const onSortChange = vi.fn();
    const deal = attachObjectSortability({ ...SERVED.deal }, { fields: { title: { sortable: true }, spent: { sortable: true } } });
    const asc = (field: string) => ({ field, order: 'asc' });
    mount({ view: { sort: [asc('budget'), asc('title'), asc('spent')] }, perms: MEMBER, dataSource: source(undefined, { ...SERVED, deal }), props: { onSortChange } });
    fireEvent.click(await screen.findByTestId('condition-sort'));
    const rows = await screen.findAllByTestId('sort-builder-row');
    fireEvent.click(within(rows[rows.length - 1]).getByRole('button', { name: /remove sort/i }));
    await waitFor(() => expect(onSortChange).toHaveBeenCalled());
    expect(onSortChange.mock.lastCall![0]).toMatchObject([asc('budget'), asc('title')]);
  });
});
