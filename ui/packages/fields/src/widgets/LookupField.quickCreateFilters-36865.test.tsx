/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A record made through the picker's quick-create is selected only when the
 * picker could have offered it (objectstack#36865, half 2).
 *
 * ## The defect
 *
 * The create form takes whatever the user enters, so the record it returns can
 * fail the field's `lookupFilters` — measured in an expense app: the field asks
 * for an `approved` request, the form saves a `draft`. The picker selected it
 * anyway; the action that read the field then refused the run.
 *
 * ## What holds it now
 *
 * The new id is re-read through the picker's own filter (the field's
 * `lookupFilters` merged with the id), the same query the recents rail sends,
 * so the server decides. Absent from the answer: the record is not selected,
 * and the picker reopens with a line saying why, in the slot a failed create
 * already uses.
 *
 * ## The rows
 *
 * - modal create, the record fails the filters: not selected, the line shows;
 * - CONTROL, modal create, the record passes: selected, no line;
 * - the one-field inline create (no modal host) is held the same way;
 * - the re-read carries the field's filter AND the new id;
 * - CONTROL, a field with no filter selects without a re-read.
 */
import { render, screen, fireEvent, waitFor, act, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ActionProvider } from '@object-ui/react';
import { Dialog, DialogContent, DialogTitle } from '@object-ui/components';
import { LookupField } from './LookupField';
import { withLineHeader, withRecordBeingEdited } from './lookupRecordReference';

// A selected record joins the picker's recently-used list in localStorage, and
// the rail re-reads those ids on the next open: cleared, so each row starts
// with no recents and the only id-carrying query is the one under test.
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const TARGET = 'crm_expense_request';
const OUTSIDE = "The record was created, but it does not match this field's filters, so it cannot be chosen here.";
const UNCHECKED = "The record was created, but it could not be checked against this field's filters, so it was not chosen. Search for it here rather than creating it again.";

const filteredField = {
  name: 'crm_expense_request',
  label: 'Travel Request',
  reference: TARGET,
  reference_field: 'name',
  lookupFilters: [{ field: 'status', operator: 'eq', value: 'approved' }],
} as any;

/**
 * The server, as the picker sees it: a query answers the rows of `table` its
 * `$filter` admits. The picker sends either an object filter (field equality,
 * bare or `$eq`) or a filter AST (`['and', …]`, `[field, '=', value]`, a list
 * of conditions); equality under any nesting is all these rows need.
 */
function admits(row: Record<string, unknown>, filter: unknown): boolean {
  if (!filter || typeof filter !== 'object') return true;
  if (Array.isArray(filter)) {
    const [head, ...rest] = filter as unknown[];
    if (head === 'and') return rest.every((part) => admits(row, part));
    if (head === 'or') return rest.some((part) => admits(row, part));
    if (typeof head === 'string' && filter.length === 3) {
      const [, op, value] = filter as [string, string, unknown];
      if (op === '=' || op === '==' || op === 'eq') return row[head] === value;
      if (op === 'in') return Array.isArray(value) && value.includes(row[head]);
      throw new Error(`test server: unhandled operator ${op}`);
    }
    return (filter as unknown[]).every((part) => admits(row, part));
  }
  return Object.entries(filter as Record<string, unknown>).every(([key, cond]) => {
    if (key === '$and' && Array.isArray(cond)) return cond.every((part) => admits(row, part));
    const want = cond && typeof cond === 'object' && '$eq' in (cond as object) ? (cond as any).$eq : cond;
    return row[key] === want;
  });
}

/** Open the picker, type a name nothing matches, and quick-create `created`. */
async function quickCreate(opts: {
  field?: any;
  created: Record<string, unknown>;
  modal: boolean;
  /** Rows already in the table before the create. */
  existing?: Array<Record<string, unknown>>;
  /** The re-read of the new id fails (a transport error). */
  reReadFails?: boolean;
}) {
  const table: Array<Record<string, unknown>> = [...(opts.existing ?? [])];
  const ds = {
    find: vi.fn(async (_object: string, params: any) => {
      if (opts.reReadFails && JSON.stringify(params?.$filter ?? {}).includes(String(opts.created.id))) {
        throw new Error('network down');
      }
      const data = table.filter((r) => admits(r, params?.$filter));
      return { data, total: data.length };
    }),
    findOne: vi.fn(),
    create: vi.fn(async () => {
      table.push(opts.created);
      return opts.created;
    }),
    update: vi.fn(),
    delete: vi.fn(),
  };
  // The console's create-modal host: the user saved `created` in the form.
  const onModal = vi.fn(async () => {
    table.push(opts.created);
    return { success: true, data: opts.created };
  });
  const onChange = vi.fn();
  const widget = (
    <LookupField field={opts.field ?? filteredField} value={undefined} onChange={onChange} readonly={false} dataSource={ds as any} />
  );
  render(opts.modal ? <ActionProvider onModal={onModal as any}>{widget}</ActionProvider> : widget);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Select/i }));
  });
  const input = await screen.findByRole('combobox');
  await act(async () => {
    fireEvent.change(input, { target: { value: 'Trip' } });
  });
  await act(async () => {
    fireEvent.click(await screen.findByText('Create new "Trip"'));
  });
  return { ds, onChange, onModal };
}

describe('LookupField selects a quick-created record only when the field\'s filters admit it (objectstack#36865)', () => {
  it('modal create, the record fails the filters: not selected, and the picker says why', async () => {
    const { onChange, onModal } = await quickCreate({
      modal: true,
      created: { id: 'req_draft', name: 'Trip', status: 'draft' },
    });
    await waitFor(() => expect(onModal).toHaveBeenCalled());
    expect(await screen.findByText(OUTSIDE)).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('CONTROL — modal create, the record passes the filters: selected, and no line', async () => {
    const { onChange } = await quickCreate({
      modal: true,
      created: { id: 'req_ok', name: 'Trip', status: 'approved' },
    });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('req_ok'));
    expect(screen.queryByText(OUTSIDE)).toBeNull();
  });

  it('the one-field inline create (no modal host) is held the same way', async () => {
    const { ds, onChange } = await quickCreate({
      modal: false,
      created: { id: 'req_draft', name: 'Trip', status: 'draft' },
    });
    await waitFor(() => expect(ds.create).toHaveBeenCalled());
    expect(await screen.findByText(OUTSIDE)).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('the re-read asks for the new id under the field\'s own filter', async () => {
    const { ds, onModal } = await quickCreate({
      modal: true,
      created: { id: 'req_draft', name: 'Trip', status: 'draft' },
    });
    await waitFor(() => expect(onModal).toHaveBeenCalled());
    await screen.findByText(OUTSIDE);
    const reRead = ds.find.mock.calls.find(([, p]: any[]) => JSON.stringify(p?.$filter ?? {}).includes('req_draft'));
    expect(reRead).toBeDefined();
    const filterText = JSON.stringify(reRead![1].$filter);
    expect(filterText).toContain('approved');
    expect(filterText).toContain('req_draft');
  });

  it('CONTROL — a field with no filter selects the created record without a re-read', async () => {
    const { lookupFilters: _f, ...plain } = filteredField;
    const { ds, onChange } = await quickCreate({
      modal: true,
      field: plain,
      created: { id: 'req_draft', name: 'Trip', status: 'draft' },
    });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('req_draft'));
    expect(ds.find.mock.calls.some(([, p]: any[]) => JSON.stringify(p?.$filter ?? {}).includes('req_draft'))).toBe(false);
  });
});

describe('after a quick-created record is turned away, the picker still lists and picks (objectstack#36865 review S1, N1)', () => {
  const existing = [{ id: 'req_old', name: 'Shanghai trip', status: 'approved' }];

  it('the notice sits above the list: the existing candidates stay listed, and one can be picked at once', async () => {
    const { onChange, onModal } = await quickCreate({
      modal: true,
      existing,
      created: { id: 'req_draft', name: 'Trip', status: 'draft' },
    });
    await waitFor(() => expect(onModal).toHaveBeenCalled());
    const notice = await screen.findByText(OUTSIDE);
    const panel = screen.getByTestId('lookup-popover');
    expect(panel).toContainElement(notice);
    const option = await waitFor(() => within(panel).getByRole('option', { name: /Shanghai trip/ }));
    await act(async () => {
      fireEvent.click(option);
    });
    expect(onChange).toHaveBeenCalledWith('req_old');
    expect(onChange).not.toHaveBeenCalledWith('req_draft');
  });

  it('closing the picker clears the notice; reopened, it lists the candidates with no notice', async () => {
    const { onModal } = await quickCreate({
      modal: true,
      existing,
      created: { id: 'req_draft', name: 'Trip', status: 'draft' },
    });
    await waitFor(() => expect(onModal).toHaveBeenCalled());
    await screen.findByText(OUTSIDE);
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    });
    await waitFor(() => expect(screen.queryByTestId('lookup-popover')).toBeNull());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Select/i }));
    });
    const panel = await screen.findByTestId('lookup-popover');
    await waitFor(() => expect(within(panel).getByRole('option', { name: /Shanghai trip/ })).toBeInTheDocument());
    expect(screen.queryByText(OUTSIDE)).toBeNull();
  });

  it('the re-read fails: not selected, and the line says the record exists and could not be checked', async () => {
    const { onChange, onModal } = await quickCreate({
      modal: true,
      reReadFails: true,
      created: { id: 'req_new', name: 'Trip', status: 'approved' },
    });
    await waitFor(() => expect(onModal).toHaveBeenCalled());
    expect(await screen.findByText(UNCHECKED)).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});

/**
 * "+ New" in the empty dropdown of a lookup whose `lookupFilters` read the
 * record being edited (objectstack#41086), inside a create dialog.
 *
 * The nested create opens for the target object with every `eq` entry's
 * `{ $record }` value as an opening value, so the record the user makes is
 * one this picker lists; the record saved there is then selected. Before, the
 * nested form opened with only the `dependsOn` values, so a line made from a
 * Certification's empty Production Lines dropdown started with no Plant.
 *
 * - a multi-select lookup in a create dialog, no rows for the chosen plant:
 *   the nested create opens with `plant` filled, and the saved line is
 *   selected;
 * - the plant held as an expanded row seeds its id;
 * - with `dependsOn` beside it, both seed;
 * - the one-field inline create (no modal host) sends the same values;
 * - CONTROL, an operator other than `eq` seeds nothing;
 * - CONTROL, a picker no record form stamped (a bulk dialog) seeds nothing;
 * - CONTROL, the plant not yet chosen seeds nothing.
 */
describe('a lookup\'s "+ New" opens the nested create with its { $record } filter values (objectstack#41086)', () => {
  const LINE = 'crm_production_line';
  const linesField = (extra: Record<string, unknown> = {}, operator = 'eq') =>
    withRecordBeingEdited(
      {
        name: 'production_lines',
        label: 'Production Lines',
        reference: LINE,
        reference_field: 'name',
        multiple: true,
        lookupFilters: [{ field: 'plant', operator, value: { $record: 'plant' } }],
        ...extra,
      } as any,
      { plant: { type: 'lookup', reference: 'crm_plant' } },
    );

  /** A New dialog holding the lookup; the dropdown is opened and "+ New" clicked with nothing typed. */
  async function clickNewInCreateDialog(opts: {
    field: any;
    record: Record<string, unknown>;
    modal?: boolean;
    search?: string;
    saved?: Record<string, unknown>;
  }) {
    const table: Array<Record<string, unknown>> = [];
    const saved = opts.saved ?? { id: 'line_new', name: 'Line 3', plant: 'p1' };
    const ds = {
      find: vi.fn(async (_object: string, params: any) => {
        const data = table.filter((r) => admits(r, params?.$filter));
        return { data, total: data.length };
      }),
      findOne: vi.fn(),
      create: vi.fn(async (_object: string, body: Record<string, unknown>) => {
        const row = { ...saved, ...body };
        table.push(row);
        return row;
      }),
      update: vi.fn(),
      delete: vi.fn(),
    };
    // The console's create-modal host: the user saves the nested form.
    const onModal = vi.fn(async () => {
      table.push(saved);
      return { success: true, data: saved };
    });
    const onChange = vi.fn();
    const lookup = (
      <LookupField field={opts.field} value={[]} onChange={onChange} readonly={false} dataSource={ds as any} dependentValues={opts.record} />
    );
    const dialog = (
      <Dialog open>
        <DialogContent>
          <DialogTitle>New Certification</DialogTitle>
          {lookup}
        </DialogContent>
      </Dialog>
    );
    render(opts.modal === false ? dialog : <ActionProvider onModal={onModal as any}>{dialog}</ActionProvider>);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Select/i }));
    });
    if (opts.search) {
      const input = await screen.findByRole('combobox');
      await act(async () => {
        fireEvent.change(input, { target: { value: opts.search } });
      });
    }
    const button = await screen.findByRole('button', { name: opts.search ? `Create new "${opts.search}"` : 'Create new' });
    await act(async () => {
      fireEvent.click(button);
    });
    return { ds, onModal, onChange };
  }

  /** The descriptor the lookup handed the modal host. */
  const opened = (onModal: { mock: { calls: any[][] } }) => onModal.mock.calls[0]?.[0];

  it('in a create dialog with no matching rows: the nested create opens with plant filled, and the saved line is selected', async () => {
    const { onModal, onChange } = await clickNewInCreateDialog({ field: linesField(), record: { plant: 'p1' } });
    await waitFor(() => expect(onModal).toHaveBeenCalledTimes(1));
    expect(opened(onModal)).toEqual({ objectName: LINE, mode: 'create', initialValues: { plant: 'p1' } });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(['line_new']));
  });

  it('the plant held as an expanded row seeds its id', async () => {
    const { onModal } = await clickNewInCreateDialog({ field: linesField(), record: { plant: { id: 'p1', name: 'Suzhou' } } });
    await waitFor(() => expect(onModal).toHaveBeenCalledTimes(1));
    expect(opened(onModal).initialValues).toEqual({ plant: 'p1' });
  });

  it('a value of the header a new line is entered under seeds too (objectstack#45389)', async () => {
    const byHeader = withRecordBeingEdited(
      { ...linesField(), lookupFilters: [{ field: 'plant', operator: 'eq', value: { $record: 'order.plant' } }] } as any,
      { order: { type: 'master_detail', reference: 'sales_order' } },
    );
    const { onModal } = await clickNewInCreateDialog({
      field: withLineHeader(byHeader, { field: 'order', record: { plant: 'p1' } }),
      record: {},
    });
    await waitFor(() => expect(onModal).toHaveBeenCalledTimes(1));
    expect(opened(onModal).initialValues).toEqual({ plant: 'p1' });
  });

  it('with dependsOn beside it, both seed', async () => {
    const { onModal } = await clickNewInCreateDialog({
      field: linesField({ dependsOn: ['site'] }),
      record: { plant: 'p1', site: 's9' },
      saved: { id: 'line_new', name: 'Line 3', plant: 'p1', site: 's9' },
    });
    await waitFor(() => expect(onModal).toHaveBeenCalledTimes(1));
    expect(opened(onModal).initialValues).toEqual({ plant: 'p1', site: 's9' });
  });

  it('the one-field inline create (no modal host) sends the same values', async () => {
    const { ds, onChange } = await clickNewInCreateDialog({ field: linesField(), record: { plant: 'p1' }, modal: false, search: 'Line 3' });
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toEqual({ plant: 'p1', name: 'Line 3' });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(['line_new']));
  });

  it('CONTROL — an operator other than eq seeds nothing', async () => {
    const { onModal } = await clickNewInCreateDialog({ field: linesField({}, 'ne'), record: { plant: 'p1' } });
    await waitFor(() => expect(onModal).toHaveBeenCalledTimes(1));
    expect(opened(onModal)).toEqual({ objectName: LINE, mode: 'create' });
  });

  it('CONTROL — a picker no record form stamped (a bulk dialog) seeds nothing', async () => {
    const plain = {
      name: 'production_lines',
      label: 'Production Lines',
      reference: LINE,
      reference_field: 'name',
      multiple: true,
      lookupFilters: [{ field: 'plant', operator: 'eq', value: { $record: 'plant' } }],
    };
    const { onModal } = await clickNewInCreateDialog({ field: plain, record: { plant: 'p1' } });
    await waitFor(() => expect(onModal).toHaveBeenCalledTimes(1));
    expect(opened(onModal)).toEqual({ objectName: LINE, mode: 'create' });
  });

  it('CONTROL — the plant not yet chosen seeds nothing', async () => {
    const { onModal } = await clickNewInCreateDialog({ field: linesField(), record: { plant: null } });
    await waitFor(() => expect(onModal).toHaveBeenCalledTimes(1));
    expect(opened(onModal)).toEqual({ objectName: LINE, mode: 'create' });
  });
});
