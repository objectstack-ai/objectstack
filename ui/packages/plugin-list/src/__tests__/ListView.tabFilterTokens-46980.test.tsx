/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46980 — what a preset tab or a chip adds to the list's query is
 * resolved as the view's own filter is (`useResolvedFilter`): the same tokens,
 * and the same answer while a value is not known. What the list tells a host
 * that saves it stays as written.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { FilterScopeProvider, RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import type { ListViewSchema } from '@object-ui/types';
import { ListView, type ListViewProps } from '../ListView';

const USER = 'usr_42';
const TOKEN = '{current_user_id}';
const mine = (value: unknown = TOKEN, operator = 'equals') => [{ field: 'owner', operator, value }];

const tabs = (filter: unknown[], rest: Record<string, unknown> = {}) => ({
  element: 'tabs', showAllRecords: true, tabs: [{ name: 'mine', label: 'My records', filter, ...rest }],
});

type Params = { $filter?: unknown };

let stubbed: Array<[string, ReturnType<typeof ComponentRegistry.get>]> = [];
let drawn: Array<{ type: string; filter?: unknown }> = [];

beforeEach(() => {
  drawn = [];
  stubbed = ['object-grid', 'object-gantt'].map((type) => [type, ComponentRegistry.get(type)]);
  for (const [type] of stubbed) {
    ComponentRegistry.register(type, (props: { schema: { type: string; filter?: unknown } }) => {
      drawn.push(props.schema);
      return <div data-testid="view-stub" />;
    });
  }
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const [type, previous] of stubbed) {
    if (previous) ComponentRegistry.register(type, previous as never);
    else ComponentRegistry.unregister(type);
  }
});

function mount(schema: Record<string, unknown>, { user = USER as string | null, record, ...props }: Partial<ListViewProps> & { user?: string | null; record?: string } = {}) {
  const find = vi.fn(async (_object: string, _params?: Params) => ({ data: [{ id: '1', name: 'A' }], total: 1 }));
  const queryGroupHeaders = vi.fn(async (_object: string, _query?: { where?: unknown }) => []);
  const exportDownload = vi.fn(async (_object: string, _request?: { filter?: unknown }) => new Blob(['x']));
  const dataSource = {
    find, queryGroupHeaders, exportDownload,
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: vi.fn(async () => ({
      name: 'ticket',
      fields: {
        name: { type: 'text' }, owner: { type: 'text' }, due: { type: 'date' }, start: { type: 'date' }, end: { type: 'date' },
        status: { type: 'select', options: [{ value: '{open}', label: 'Open' }, { value: 'done', label: 'Done' }] },
      },
    })),
  } as never;
  const node = { type: 'list-view', objectName: 'ticket', viewType: 'grid', columns: ['name'], ...schema } as unknown as ListViewSchema;
  const list = <ListView schema={node} dataSource={dataSource} {...props} />;
  const ui = (who: string | null) => (
    <FilterScopeProvider currentUserId={who} currentOrgId="org_7">
      <SchemaRendererProvider dataSource={dataSource}>
        {record ? <RecordContextProvider objectName="project" recordId={record}>{list}</RecordContextProvider> : list}
      </SchemaRendererProvider>
    </FilterScopeProvider>
  );
  const view = render(ui(user));
  return {
    find, queryGroupHeaders, exportDownload,
    signIn: (who: string) => view.rerender(ui(who)),
    sent: () => find.mock.calls.map((call) => call[1]?.$filter),
    last: () => find.mock.calls.at(-1)?.[1]?.$filter,
  };
}

const open = async () => fireEvent.click(await screen.findByTestId('filter-tab-mine'));

describe('a preset tab resolves the placeholders of its filter (objectstack#46980)', () => {
  it('the token alone', async () => {
    const list = mount({ userFilters: tabs(mine()) });
    await open();
    await waitFor(() => expect(list.last()).toEqual(['owner', 'equals', USER]));
  });

  it('on the tab the list opens on, the literal is never asked', async () => {
    const list = mount({ userFilters: tabs(mine(), { isDefault: true }) });
    await waitFor(() => expect(list.last()).toEqual(['owner', 'equals', USER]));
    expect(JSON.stringify(list.sent())).not.toContain(TOKEN);
  });

  it('beside the view\'s own filter, in a list value, and with the other vocabularies', async () => {
    const list = mount({
      filter: [['name', '=', 'A']],
      userFilters: tabs([...mine([TOKEN, 'usr_9'], 'in'), { field: 'org', operator: 'equals', value: '{current_org_id}' }, { field: 'due', operator: 'after', value: '{today}' }]),
    });
    await open();
    await waitFor(() => expect(JSON.stringify(list.last())).toContain(USER));
    const sent = JSON.stringify(list.last());
    expect(sent).toContain('usr_9');
    expect(sent).toContain('"org_7"');
    expect(sent).toMatch(/"due","after","\d{4}-\d\d-\d\d"/);
    expect(sent).not.toContain('{');
  });

  it('inside an any-of group', async () => {
    const list = mount({ userFilters: { element: 'tabs', tabs: [{ id: 'mine', label: 'Mine', filters: [['or', ['owner', '=', TOKEN], ['name', '=', 'A']]] }] } });
    await open();
    await waitFor(() => expect(list.last()).toEqual(['or', ['owner', '=', USER], ['name', '=', 'A']]));
  });

  it('a record page\'s record, in the filter a gantt queries with itself', async () => {
    mount(
      { viewType: 'gantt', gantt: { startDateField: 'start', endDateField: 'end', titleField: 'name' }, userFilters: tabs([{ field: 'project', operator: 'equals', value: '{record_id}' }]) },
      { record: 'prj_1' },
    );
    await open();
    await waitFor(() => expect(drawn.at(-1)?.filter).toEqual(['project', 'equals', 'prj_1']));
  });

  it('the filter told to the host', async () => {
    const told = vi.fn();
    mount({ userFilters: tabs(mine()) }, { onEffectiveFilterChange: told });
    await open();
    await waitFor(() => expect(told.mock.calls.at(-1)?.[0]).toEqual({ kind: 'filter', filter: ['owner', 'equals', USER] }));
    expect(JSON.stringify(told.mock.calls)).not.toContain(TOKEN);
  });

  it('the filter of an export', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const list = mount({ userFilters: tabs(mine()), exportOptions: { formats: ['csv'] }, compactToolbar: false });
    await open();
    await waitFor(() => expect(list.last()).toEqual(['owner', 'equals', USER]));
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));
    await waitFor(() => expect(list.exportDownload.mock.calls[0]?.[1]?.filter).toEqual(['owner', 'equals', USER]));
  });
});

describe('while the user is not known, a tab does what the view\'s own filter does', () => {
  it('sends the same condition, never the whole object, and asks again once the user is known', async () => {
    const own = mount({ filter: mine() }, { user: null });
    await waitFor(() => expect(own.find).toHaveBeenCalled());
    const pending = own.last();
    cleanup();

    const tab = mount({ userFilters: tabs(mine(), { isDefault: true }) }, { user: null });
    await waitFor(() => expect(tab.find).toHaveBeenCalled());
    expect(JSON.stringify(tab.last())).toContain(TOKEN);
    expect(JSON.stringify(pending)).toContain(TOKEN);
    tab.signIn(USER);
    await waitFor(() => expect(tab.last()).toEqual(['owner', 'equals', USER]));
    expect(tab.sent().every((filter) => filter !== undefined)).toBe(true);
  });
});

describe('chips', () => {
  const chips = { element: 'dropdown', fields: [{ field: 'owner', defaultValues: [TOKEN] }, { field: 'status', showCount: true }] };

  it('an authored default resolves in the rows and in the counts beside it', async () => {
    const list = mount({ userFilters: chips });
    await waitFor(() => expect(list.last()).toEqual(['owner', '=', USER]));
    await waitFor(() => expect(list.queryGroupHeaders).toHaveBeenCalled());
    const asked = JSON.stringify(list.queryGroupHeaders.mock.calls);
    expect(asked).toContain(USER);
    expect(asked).not.toContain(TOKEN);
  });

  it('a picked option whose value only looks like a token goes out as it is', async () => {
    const list = mount({ userFilters: { element: 'dropdown', fields: [{ field: 'status' }] } });
    fireEvent.click(await screen.findByTestId('filter-badge-status'));
    fireEvent.click((await screen.findByTestId('filter-options-status')).querySelectorAll('input')[0]);
    await waitFor(() => expect(list.last()).toEqual(['status', '=', '{open}']));
  });

  it('a host that saves the list is told the token as written', async () => {
    const told = vi.fn();
    mount({ userFilters: tabs(mine()) }, { onToolbarFiltersChange: told });
    await open();
    await waitFor(() => expect(told.mock.calls.at(-1)?.[0]).toEqual({ conditions: [['owner', 'equals', TOKEN]], chipsChanged: true }));
  });
});

describe('a tab without a placeholder', () => {
  it('sends what its rules say, embedded braces included', async () => {
    const list = mount({ userFilters: tabs([{ field: 'name', operator: 'equals', value: 'for {today} on' }]) });
    await open();
    await waitFor(() => expect(list.last()).toEqual(['name', 'equals', 'for {today} on']));
  });
});
