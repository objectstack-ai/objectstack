// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48156 — the candidates of a lookup come in the order of the
 * referenced object's default list view, as a derived related list has it, in
 * the dropdown, the browse-all table and the people picker. They came in the order of their
 * ids, so the record a person looked for stood at a random place.
 */

import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MetadataCtx } from '@object-ui/react';
import { LookupField } from './LookupField';
import { PeoplePicker } from './PeoplePicker';
import { RecordPickerDialog } from './RecordPickerDialog';

const permissions = vi.hoisted(() => ({ denied: new Set<string>() }));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      ...(actual.usePermissions as any)(),
      isLoaded: true,
      check: () => ({ allowed: true }),
      checkField: (_object: string, field: string) => !permissions.denied.has(field),
    }),
  };
});

type Row = Record<string, any>;
type Sort = Array<{ field: string; order: 'asc' | 'desc' }>;

/** Twelve trips whose ids say nothing of their dates. */
const TRIPS: Row[] = [7, 2, 11, 4, 9, 1, 12, 6, 3, 10, 5, 8].map((month, i) => ({
  id: `t${String(i + 1).padStart(2, '0')}`,
  name: `Trip ${String(month).padStart(2, '0')}`,
  start_date: `2026-${String(month).padStart(2, '0')}-01`,
}));
const newestFirst = [...TRIPS].map((t) => t.name).sort().reverse();
const byId = TRIPS.map((t) => t.name);

const FIELDS: Record<string, any> = {
  name: { type: 'text', label: 'Name' },
  start_date: { type: 'date', label: 'Start' },
};
const DATE_DESC: Sort = [{ field: 'start_date', order: 'desc' }];

/** A server that filters by `$search`, orders by `$orderby` and then by id, and pages. */
function makeSource(fields = FIELDS) {
  const find = vi.fn(async (_object: string, params: any) => {
    const order: Sort = Array.isArray(params.$orderby)
      ? params.$orderby
      : Object.entries(params.$orderby ?? {}).map(([field, dir]) => ({ field, order: dir as 'asc' }));
    const rows = TRIPS.filter((t) => !params.$search || t.name.includes(params.$search)).sort((a, b) => {
      for (const { field, order: dir } of [...order, { field: 'id', order: 'asc' as const }]) {
        if (a[field] !== b[field]) return (a[field] < b[field] ? -1 : 1) * (dir === 'desc' ? -1 : 1);
      }
      return 0;
    });
    const from = params.$skip ?? 0;
    return { data: rows.slice(from, from + params.$top), total: rows.length };
  });
  return { find, findOne: vi.fn(async () => null), getObjectSchema: vi.fn(async () => ({ name: 'trip', nameField: 'name', fields })) } as any;
}

const trip = (sort?: unknown) => ({ name: 'trip', nameField: 'name', fields: FIELDS, list: { type: 'grid', ...(sort ? { sort } : {}) } });
const withObjects = (node: React.ReactNode, metadata: Record<string, unknown>) => (
  <MetadataCtx.Provider value={metadata as any}>{node}</MetadataCtx.Provider>
);
const lookup = (dataSource: any) => (
  <LookupField value={undefined} onChange={() => {}} dataSource={dataSource} field={{ name: 'trip', type: 'lookup', label: 'Trip', reference: 'trip' } as any} />
);
const dialog = (dataSource: any) => (
  <RecordPickerDialog open onOpenChange={() => {}} dataSource={dataSource} objectName="trip" columns={['name', 'start_date']}
    fieldsMeta={FIELDS} objectSchema={{ name: 'trip', nameField: 'name', fields: FIELDS }} pageSize={5} onSelect={() => {}} />
);
const shown = () => (document.body.textContent?.match(/Trip \d\d/g) ?? []);
const open = async () => {
  await act(async () => {});
  await act(async () => { fireEvent.click(screen.getByTestId('lookup-trigger-trip')); });
};
const orders = (dataSource: any) => dataSource.find.mock.calls.map(([, params]: any) => params.$orderby);

beforeEach(() => {
  permissions.denied.clear();
  localStorage.clear();
});

describe('the dropdown', () => {
  it('lists the candidates in the order of the default list view', async () => {
    const ds = makeSource();
    render(withObjects(lookup(ds), { objects: [trip(DATE_DESC)] }));
    await open();
    await waitFor(() => expect(shown()).toEqual(newestFirst.slice(0, shown().length || 1)));
    expect(orders(ds)).toEqual([DATE_DESC]);
  });

  it('keeps that order in a search', async () => {
    const ds = makeSource();
    render(withObjects(lookup(ds), { objects: [trip(DATE_DESC)] }));
    await open();
    await act(async () => { fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'Trip 1' } }); });
    await waitFor(() => expect(shown()).toEqual(['Trip 12', 'Trip 11', 'Trip 10']));
    expect(ds.find).toHaveBeenLastCalledWith('trip', expect.objectContaining({ $search: 'Trip 1', $orderby: DATE_DESC }));
  });

  it('asks for no order where the default list view declares none, or the object is not known', async () => {
    for (const objects of [[trip()], [trip([])], []]) {
      const ds = makeSource();
      const view = render(withObjects(lookup(ds), { objects }));
      await open();
      await waitFor(() => expect(shown()[0]).toBe(byId[0]));
      expect(orders(ds)).toEqual([undefined]);
      view.unmount();
    }
  });

  it('never orders by a field the reader may not read, one masked for some readers, or one the server cannot sort by', async () => {
    const byName = { field: 'name', order: 'desc' as const };
    const cases: Array<[string, Record<string, any>]> = [
      ['denied', FIELDS],
      ['not served', { name: FIELDS.name }],
      ['masked', { ...FIELDS, start_date: { ...FIELDS.start_date, maskingRule: 'partial' } }],
      ['formula', { ...FIELDS, start_date: { type: 'formula', label: 'Start' } }],
    ];
    for (const [why, fields] of cases) {
      permissions.denied = new Set(why === 'denied' ? ['start_date'] : []);
      const ds = makeSource(fields);
      const view = render(withObjects(lookup(ds), { objects: [trip([...DATE_DESC, byName])] }));
      await open();
      await waitFor(() => expect(ds.find).toHaveBeenCalled());
      expect(orders(ds), why).toEqual([[byName]]);
      view.unmount();
    }
  });
});

describe('a list view that is not in hand when the dropdown opens', () => {
  /** A provider that has loaded no registry: it is asked by name, and answers when told to. */
  function lateMetadata() {
    let answer: unknown[] = [];
    const readObjectScope = vi.fn(() => ({ objects: answer, served: answer, missing: [], settled: answer.length > 0 }));
    const value = () => ({ getTypeStatus: () => 'idle', readObjectScope, get objects(): unknown[] { throw new Error('the whole registry was read'); } });
    return { readObjectScope, value, land: () => { answer = [trip(DATE_DESC)]; } };
  }

  it('is asked for on opening only, and the candidates do not wait for it', async () => {
    const ds = makeSource();
    const late = lateMetadata();
    render(withObjects(lookup(ds), late.value()));
    await act(async () => {});
    expect(late.readObjectScope).not.toHaveBeenCalled();
    await open();
    expect(late.readObjectScope).toHaveBeenCalledWith({ names: ['trip'] });
    await waitFor(() => expect(shown()[0]).toBe(byId[0]));
  });

  it('never moves the rows already on screen; the next opening has the order', async () => {
    const ds = makeSource();
    const late = lateMetadata();
    const view = render(withObjects(lookup(ds), late.value()));
    await open();
    await waitFor(() => expect(shown()[0]).toBe(byId[0]));
    late.land();
    await act(async () => { view.rerender(withObjects(lookup(ds), late.value())); });
    expect(orders(ds)).toEqual([undefined]);
    expect(shown()[0]).toBe(byId[0]);
    // Nor does a search in the same opening change the order.
    await act(async () => { fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'Trip 1' } }); });
    await waitFor(() => expect(orders(ds)).toEqual([undefined, undefined]));

    await act(async () => { fireEvent.keyDown(screen.getByPlaceholderText(/search/i), { key: 'Escape' }); });
    await open();
    await waitFor(() => expect(shown()[0]).toBe(newestFirst[0]));
  });
});

describe('the browse-all table', () => {
  it('has the same order on every page, and a clicked column takes over', async () => {
    const ds = makeSource();
    render(withObjects(dialog(ds), { objects: [trip(DATE_DESC)] }));
    await waitFor(() => expect(shown()).toEqual(newestFirst.slice(0, 5)));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /next/i })); });
    await waitFor(() => expect(shown()).toEqual(newestFirst.slice(5, 10)));

    await act(async () => { fireEvent.click(screen.getByRole('columnheader', { name: /Name/ })); });
    await waitFor(() => expect(shown()).toEqual([...newestFirst].reverse().slice(0, 5)));
    expect(orders(ds)).toEqual([DATE_DESC, DATE_DESC, { name: 'asc' }]);
  });
});

describe('the people picker', () => {
  it('has the order of the default list view, in a search too', async () => {
    const ds = makeSource();
    render(withObjects(
      <PeoplePicker open onOpenChange={() => {}} title="Pick" dataSource={ds} objectName="trip" onSelect={() => {}} />,
      { objects: [trip(DATE_DESC)] },
    ));
    await waitFor(() => expect(shown()).toEqual(newestFirst));
    await act(async () => { fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'Trip 1' } }); });
    await waitFor(() => expect(shown()).toEqual(['Trip 12', 'Trip 11', 'Trip 10']));
    expect(orders(ds)).toEqual([DATE_DESC, DATE_DESC]);
  });
});
