// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The people directory as a person uses it (`WorkbenchPeoplePage`): find a
 * colleague by name or by department, open their card, assign them a task.
 * The server's answers are stubbed at the data source; which rows and fields
 * it is asked for is `peopleDirectory.test.ts`'s to pin.
 *
 * `t` echoes the KEY, so a hardcoded word fails.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// Reached through a dynamic import by the shell under test: its first load is
// paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => `«${key}${o?.count === undefined ? '' : ` ${o.count}`}»`,
    language: 'en',
  }),
}));

const viewer = { positions: ['org_member'] };
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'me', name: 'Me', ...viewer }, session: { activeOrganizationId: 'org1' } }),
}));

const grant = { create: true, withheld: [] as string[] };
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({
    isLoaded: true,
    can: (_object: string, op: string) => op !== 'create' || grant.create,
    checkField: (_object: string, field: string) => !grant.withheld.includes(field),
  }),
}));

const objects = [{ name: 'sys_task', fields: {} }];
const registry: { current: Record<string, unknown> } = { current: { objects } };
vi.mock('../../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => registry.current,
}));

const find = vi.fn();
const aggregate = vi.fn();
const adapter = { find, aggregate };
vi.mock('../../../providers/AdapterProvider', () => ({ useAdapter: () => adapter }));

const viewport = { phone: false };
vi.mock('../../../hooks/usePhoneViewport', () => ({
  usePhoneViewport: () => viewport.phone,
  isPhoneViewportNow: () => viewport.phone,
}));

import { WorkbenchPeoplePage } from '../WorkbenchPeoplePage';

const PEOPLE = [
  { id: 'ann', name: 'Ann', email: 'ann@example.com', primary_business_unit_id: 'sales', manager_id: { id: 'zoe', name: 'Zoe' } },
  { id: 'bob', name: 'Bob', primary_business_unit_id: 'rd' },
  { id: 'zoe', name: 'Zoe', email: 'zoe@example.com' },
];

/** A small server: it applies the conditions the page varies, so the rows on show follow from what was asked. */
function serve(people: Array<Record<string, any>> = PEOPLE) {
  find.mockImplementation(async (object: string, p: Record<string, any>) => {
    // Everyone served is a member, none of them external.
    if (object === 'sys_member') return { data: [], total: JSON.stringify(p.$filter).includes('role') ? 0 : people.length };
    if (object === 'sys_business_unit') {
      return { data: [{ id: 'sales', name: 'Sales' }, { id: 'rd', name: 'Research' }], total: 2 };
    }
    const conditions = ((p.$filter ?? []) as unknown[]).slice(1) as any[];
    const value = (field: string, op: string) => conditions.find((c) => c[0] === field && c[1] === op)?.[2];
    const units = value('primary_business_unit_id', 'in');
    const rows = people.filter(
      (row) =>
        (!p.$search || row.name.toLowerCase().includes(String(p.$search).toLowerCase())) &&
        (!units || units.includes(row.primary_business_unit_id)) &&
        (!value('manager_id', '=') || row.manager_id?.id === value('manager_id', '=')) &&
        (!value('id', '=') || row.id === value('id', '=')),
    );
    const skip = p.$skip ?? 0;
    return { data: rows.slice(skip, skip + p.$top), total: rows.length };
  });
}

function Address() {
  const { search } = useLocation();
  return <output data-testid="address">{search}</output>;
}
const address = () => new URLSearchParams(screen.getByTestId('address').textContent ?? '');

function open(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/apps/w/component/workbench/people${search}`]}>
      <WorkbenchPeoplePage />
      <Address />
    </MemoryRouter>,
  );
}
const listed = () =>
  screen.queryAllByTestId('workbench-people-row').map((row) => within(row).getByRole('button').dataset.person);

beforeEach(() => {
  viewer.positions = ['org_member'];
  grant.withheld = [];
  viewport.phone = false;
  grant.create = true;
  registry.current = { objects };
  find.mockReset();
  aggregate.mockReset();
  aggregate.mockResolvedValue([{ primary_business_unit_id: 'sales', people: 1 }]);
  serve();
});
afterEach(() => cleanup());

describe('finding a colleague', () => {
  it('lists the colleagues with their department, manager and address, and says how many', async () => {
    open();
    const [ann] = await screen.findAllByTestId('workbench-people-row');
    expect(ann).toHaveTextContent('Ann');
    expect(ann).toHaveTextContent('Sales');
    expect(ann).toHaveTextContent('Zoe');
    expect(ann).toHaveTextContent('ann@example.com');
    expect(screen.getByTestId('workbench-people-total')).toHaveTextContent('«workbench.people.total 3»');
  });

  it('searches by name, and offers the way back when nobody matches', async () => {
    open();
    await screen.findAllByTestId('workbench-people-row');
    const field = screen.getByTestId('workbench-people-search');
    fireEvent.change(field, { target: { value: 'bo' } });
    await waitFor(() => expect(listed()).toEqual(['bob']));
    expect(address().get('q')).toBe('bo');

    fireEvent.change(field, { target: { value: 'nobody' } });
    await screen.findByTestId('workbench-people-empty');
    fireEvent.click(screen.getByText('«detail.clearSearch»'));
    await waitFor(() => expect(listed()).toHaveLength(3));
    expect(field).toHaveValue('');
  });

  it('keeps the space at the end of what is typed, and asks for the words alone', async () => {
    open();
    await screen.findAllByTestId('workbench-people-row');
    const field = screen.getByTestId('workbench-people-search');
    fireEvent.change(field, { target: { value: 'ann ' } });
    await waitFor(() => expect(address().get('q')).toBe('ann'));
    await waitFor(() => expect(listed()).toEqual(['ann']));
    expect(field).toHaveValue('ann ');
  });

  it('asks nothing half-way through an input method composition', async () => {
    open();
    await screen.findAllByTestId('workbench-people-row');
    const reads = find.mock.calls.length;
    const field = screen.getByTestId('workbench-people-search');
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: 'w a n g' } });
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- the time is the point: past the search pause, nothing was asked
    await new Promise((done) => setTimeout(done, 350));
    expect(find.mock.calls.length).toBe(reads);
    fireEvent.change(field, { target: { value: 'ann' } });
    fireEvent.compositionEnd(field);
    await waitFor(() => expect(listed()).toEqual(['ann']));
  });

  it('works without the fields the reader may not read: no filter or search by them', async () => {
    grant.withheld = ['email', 'manager_id', 'primary_business_unit_id'];
    open('?unit=sales&person=zoe&q=o');
    await waitFor(() => expect(listed()).toEqual(['bob', 'zoe']));
    await screen.findByTestId('workbench-person-name');
    expect(screen.queryByTestId('workbench-people-unit-filter')).toBeNull();
    const conditions = find.mock.calls.filter(([object]) => object === 'sys_user').map(([, p]) => p);
    for (const p of conditions) {
      expect(JSON.stringify([p.$filter, p.$searchFields])).not.toMatch(/email|manager_id|primary_business_unit_id/);
    }
  });

  it('cuts to a department picked from the tree', async () => {
    open();
    await screen.findAllByTestId('workbench-people-row');
    expect(aggregate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('workbench-people-unit-filter'));
    const [sales] = await screen.findAllByTestId('workbench-people-unit');
    await waitFor(() => expect(sales).toHaveTextContent('Sales1'));
    fireEvent.click(sales);
    await waitFor(() => expect(listed()).toEqual(['ann']));
    expect(address().get('unit')).toBe('sales');
    expect(screen.getByTestId('workbench-people-unit-filter')).toHaveTextContent('Sales');
  });

  it('shows the next page after the first, and stops at the end', async () => {
    serve(Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, name: `P${i}` })));
    open();
    await waitFor(() => expect(listed()).toHaveLength(50));
    fireEvent.click(screen.getByTestId('workbench-people-more'));
    await waitFor(() => expect(listed()).toHaveLength(60));
    expect(screen.queryByTestId('workbench-people-more')).toBeNull();
  });

  it('says so when the directory cannot be read, and reads again on request', async () => {
    find.mockRejectedValue(new Error('500'));
    open();
    await screen.findByTestId('workbench-people-failed');
    expect(listed()).toEqual([]);
    serve();
    fireEvent.click(screen.getByText('«common.retry»'));
    await waitFor(() => expect(listed()).toHaveLength(3));
  });
});

describe('the card of one colleague', () => {
  it('opens from a row, and goes on to the manager and back to a report', async () => {
    open();
    const [ann] = await screen.findAllByTestId('workbench-people-row');
    fireEvent.click(ann);
    const card = await screen.findByTestId('workbench-person-card');
    expect(within(card).getByTestId('workbench-person-name')).toHaveTextContent('Ann');
    expect(within(card).getByTestId('workbench-person-email')).toHaveAttribute('href', 'mailto:ann@example.com');
    expect(within(card).queryByTestId('workbench-person-reports')).toBeNull();

    fireEvent.click(within(card).getByTestId('workbench-person-link'));
    await waitFor(() => expect(within(card).getByTestId('workbench-person-name')).toHaveTextContent('Zoe'));
    const reports = await within(card).findByTestId('workbench-person-reports');
    expect(reports).toHaveTextContent('Ann');
    expect(address().get('person')).toBe('zoe');
  });

  it('offers no email to someone whose address the reader is not served', async () => {
    open('?person=bob');
    const card = await screen.findByTestId('workbench-person-card');
    await waitFor(() => expect(within(card).getByTestId('workbench-person-name')).toHaveTextContent('Bob'));
    expect(within(card).queryByTestId('workbench-person-email')).toBeNull();
  });

  it('says a link names nobody in the directory', async () => {
    open('?person=gone');
    expect(await screen.findByText('«workbench.people.notListed»')).toBeInTheDocument();
  });

  it('assigns a task through the platform task form, with the person filled in', async () => {
    open('?person=ann');
    fireEvent.click(await screen.findByTestId('workbench-person-assign'));
    expect(address().get('form')).toBe('new');
    expect(address().get('formObject')).toBe('sys_task');
    expect(address().get('formLink')).toBe('assignee_id:ann');
    expect(address().get('person')).toBe('ann');
  });

  it('asks for the task object alone, never for the list of every object', async () => {
    const everyObject = vi.fn(() => objects);
    const readObjectScope = vi.fn(() => ({ objects, status: 'ready' }));
    registry.current = {
      readObjectScope,
      getTypeStatus: () => 'idle',
      get objects() {
        return everyObject();
      },
    };
    open('?person=ann');
    await screen.findByTestId('workbench-person-assign');
    expect(readObjectScope).toHaveBeenCalledWith({ names: ['sys_task'], views: false });
    expect(everyObject).not.toHaveBeenCalled();
  });

  it.each(['error', 'ready'])('offers no task when the object did not arrive (%s), and still shows the people', async (status) => {
    registry.current = { objects, getTypeStatus: () => 'idle', readObjectScope: () => ({ objects: [], status }) };
    open('?person=ann');
    await screen.findByTestId('workbench-person-name');
    expect(screen.queryByTestId('workbench-person-assign')).toBeNull();
    expect(listed()).toEqual(['ann', 'bob', 'zoe']);
  });

  it('offers no task to a reader who may not create one', async () => {
    grant.create = false;
    open('?person=ann');
    await screen.findByTestId('workbench-person-name');
    expect(screen.queryByTestId('workbench-person-assign')).toBeNull();
  });
});

it('draws people as lines on a phone, with the same way into the card', async () => {
  viewport.phone = true;
  open();
  const [ann] = await screen.findAllByTestId('workbench-people-row');
  expect(screen.queryByRole('table')).toBeNull();
  fireEvent.click(within(ann).getByRole('button'));
  await waitFor(() => expect(screen.getByTestId('workbench-person-name')).toHaveTextContent('Ann'));
});

it('is not offered to an external user, and asks the server nothing for them', async () => {
  viewer.positions = ['org_external'];
  open('?person=ann');
  expect(await screen.findByTestId('workbench-people-not-offered')).toBeInTheDocument();
  expect(find).not.toHaveBeenCalled();
});
