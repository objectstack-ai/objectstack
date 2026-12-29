/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#34989 — A standalone kanban's authored filter and sort on a field a DISABLED package contributes.
 *
 * The served object read leaves the field out and names it under
 * `_withheldFields`; the data door refuses the name on every axis
 * (`400 INVALID_FIELD` / `INVALID_SORT`). The data source below answers as the
 * door does: any read naming `crm_project` is refused while the package is
 * off. 
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
// Registers `object-kanban`; the board's chunk is imported at module scope (objectui#3010).
import '../index';
import '../KanbanImpl';
import { ObjectKanban } from '../ObjectKanban';

const OBJECT = 'crm_expense';
const WITHHELD = 'crm_project';

function servedDefinition(packageOff: boolean) {
  const fields: Record<string, unknown> = {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'number', label: 'Amount' },
    spent_on: { type: 'date', label: 'Spent on' },
    latitude: { type: 'number', label: 'Latitude' },
    longitude: { type: 'number', label: 'Longitude' },
    status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
  };
  if (!packageOff) fields[WITHHELD] = { type: 'text', label: 'Project' };
  const def: Record<string, unknown> = { name: OBJECT, label: 'Expense', fields };
  if (packageOff) def._withheldFields = { [WITHHELD]: { packageId: 'com.example.projects' } };
  return def;
}

function makeDataSource(packageOff: boolean) {
  return {
    find: vi.fn(async (_object: string, params: unknown) => {
      if (packageOff && JSON.stringify(params ?? {}).includes(WITHHELD)) {
        throw Object.assign(new Error(`Unknown field '${WITHHELD}' on object '${OBJECT}'`), { httpStatus: 400, code: 'INVALID_FIELD' });
      }
      return { data: [{ id: 'e1', name: 'Taxi', amount: 12, spent_on: '2026-12-01', latitude: 40, longitude: -74, status: 'open' }], total: 1 };
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => servedDefinition(packageOff)),
  } as any;
}

/** Every read the renderer asked of the data source, as one string. */
const everyRead = (ds: any) => JSON.stringify(ds.find.mock.calls);
const AUTHORED_FILTER = [[WITHHELD, '=', 'p1'], ['amount', '>', 1]];
const AUTHORED_SORT = [{ field: WITHHELD, order: 'asc' }, { field: 'name', order: 'desc' }];

function renderBoard(ds: any) {
  return render(
    <SchemaRendererProvider dataSource={ds}>
      <SchemaRenderer schema={{ type: 'object-kanban', objectName: OBJECT, groupBy: 'status', columns: [{ id: 'open', title: 'Open' }], filter: AUTHORED_FILTER, sort: AUTHORED_SORT } as any} />
    </SchemaRendererProvider>,
  );
}

describe('ObjectKanban over a field a disabled package withholds (objectstack#34989)', () => {
  afterEach(() => cleanup());

  it('leaves the withheld comparison and sort entry out of its read, and keeps the rest', async () => {
    const ds = makeDataSource(true);
    renderBoard(ds);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    await waitFor(() => expect(everyRead(ds)).toContain('amount'));
    expect(everyRead(ds)).not.toContain(WITHHELD);
    expect(everyRead(ds), 'positive control: the sort entry left reaches the read').toContain('"name":"desc"');
  });

  it('control: with the package on, the same read names it', async () => {
    const ds = makeDataSource(false);
    renderBoard(ds);
    await waitFor(() => expect(everyRead(ds)).toContain(WITHHELD));
  });
});

/**
 * The lane field itself withheld, on a board asked to page its lanes with
 * declared columns: every lane query would filter on it and be refused, so the
 * board keeps its one query, which names no lane field.
 */
describe('ObjectKanban paging its lanes on a lane field a disabled package withholds (objectstack#34989)', () => {
  afterEach(() => cleanup());
  const mountPaged = (ds: any) => render(
    <SchemaRendererProvider dataSource={ds}>
      <ObjectKanban
        schema={{ type: 'object-kanban', objectName: OBJECT, groupBy: WITHHELD, columns: [{ id: 'p1', title: 'P1' }, { id: 'p2', title: 'P2' }], filter: [['amount', '>', 1]] } as any}
        dataSource={ds}
        lanePaging={{}}
      />
    </SchemaRendererProvider>,
  );

  it('asks one query with no lane filter, and none of its reads names the lane field', async () => {
    const ds = makeDataSource(true);
    mountPaged(ds);
    await waitFor(() => expect(everyRead(ds)).toContain('amount'));
    expect(everyRead(ds)).not.toContain(WITHHELD);
    expect(ds.find.mock.calls.every(([, p]: [string, any]) => p?.$count !== true), 'no lane query (lane queries ask their count)').toBe(true);
  });

  it('control: with the package on, each lane is its own query on the lane field', async () => {
    const ds = makeDataSource(false);
    mountPaged(ds);
    await waitFor(() => expect(ds.find.mock.calls.filter(([, p]: [string, any]) => p?.$count === true).length).toBeGreaterThanOrEqual(3));
    expect(everyRead(ds)).toContain(WITHHELD);
  });
});

/**
 * objectstack#40991 — the same drop, said on screen. The list view draws a
 * notice line when its request leaves a withheld name out; a standalone view
 * left its filter comparison and sort entry out silently and showed more
 * records than its author's filter selects. It now draws the list view's line
 * (`role="status"`, the `list.withheldFieldsLeftOut` words) naming the field.
 */
describe('ObjectKanban says what its read left out (objectstack#40991)', () => {
  afterEach(() => cleanup());
  const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

  it('package off: the notice line names the withheld field', async () => {
    const ds = makeDataSource(true);
    renderBoard(ds);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.getAttribute('role')).toBe('status');
    expect(notice()!.textContent).toContain(WITHHELD);
    expect(notice()!.textContent).toContain('the package that adds it is disabled');
  });

  it('control: with the package on, the read names the field and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    renderBoard(ds);
    await waitFor(() => expect(JSON.stringify(ds.find.mock.calls)).toContain(WITHHELD));
    expect(notice()).toBeNull();
  });
});

describe('ObjectKanban handed its cards by a host (objectstack#40991)', () => {
  afterEach(() => cleanup());

  it('draws no notice of its own: the host prunes its request and says so itself', async () => {
    const ds = makeDataSource(true);
    render(
      <SchemaRendererProvider dataSource={ds}>
        <ObjectKanban
          schema={{ type: 'object-kanban', objectName: OBJECT, groupBy: 'status', columns: [{ id: 'open', title: 'Open' }], filter: AUTHORED_FILTER, sort: AUTHORED_SORT } as any}
          dataSource={ds}
          data={[{ id: 'e1', name: 'Taxi', amount: 12, status: 'open' }]}
        />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalled());
    await waitFor(() => expect(document.body.textContent).toContain('Taxi'));
    expect(document.querySelector('[data-testid="view-withheld-fields-notice"]')).toBeNull();
  });
});

/**
 * objectstack#41020 — A board whose card fields name a withheld field cannot draw it. The view's filter and sort name no withheld
 * field here, so only the binding can put the name on the line.
 */
describe('ObjectKanban names its own withheld binding (objectstack#41020)', () => {
  afterEach(() => cleanup());
  const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

  it('package off: the notice line names the withheld binding', async () => {
    const ds = makeDataSource(true);
    render(<SchemaRendererProvider dataSource={ds}><ObjectKanban schema={{ type: 'object-kanban', objectName: OBJECT, groupBy: 'status', columns: [{ id: 'open', title: 'Open' }], cardFields: ['name', WITHHELD] } as any} dataSource={ds} /></SchemaRendererProvider>);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
  });

  it('control: with the package on, the read is issued and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    render(<SchemaRendererProvider dataSource={ds}><ObjectKanban schema={{ type: 'object-kanban', objectName: OBJECT, groupBy: 'status', columns: [{ id: 'open', title: 'Open' }], cardFields: ['name', WITHHELD] } as any} dataSource={ds} /></SchemaRendererProvider>);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(notice()).toBeNull();
  });
});

/**
 * objectstack#41020 — the lane statistic read (`queryGroupHeaders`) is judged
 * as the board's own read is: its `where` goes without the comparison on a
 * withheld field, so the door does not refuse it and the lanes keep their
 * totals; a withheld lane field asks nothing.
 */
describe('ObjectKanban lane statistic read over a withheld field (objectstack#41020)', () => {
  afterEach(() => cleanup());
  const withHeaders = (packageOff: boolean) => {
    const ds = makeDataSource(packageOff);
    ds.queryGroupHeaders = vi.fn(async (_object: string, query: unknown) => {
      if (packageOff && JSON.stringify(query ?? {}).includes(WITHHELD)) {
        throw Object.assign(new Error(`Unknown field '${WITHHELD}' on object '${OBJECT}'`), { httpStatus: 400, code: 'INVALID_FIELD' });
      }
      return { groups: [], hasMore: false };
    });
    return ds;
  };
  const mount = (ds: any, groupBy = 'status') => render(
    <SchemaRendererProvider dataSource={ds}>
      <ObjectKanban
        schema={{ type: 'object-kanban', objectName: OBJECT, groupBy, columns: [{ id: 'open', title: 'Open' }], summary: { type: 'sum', field: 'amount' }, filter: AUTHORED_FILTER } as any}
        dataSource={ds}
      />
    </SchemaRendererProvider>,
  );
  const headerReads = (ds: any) => JSON.stringify(ds.queryGroupHeaders.mock.calls);

  it('package off: the lane read keeps the rest of the filter and leaves the withheld comparison out', async () => {
    const ds = withHeaders(true);
    mount(ds);
    await waitFor(() => expect(ds.queryGroupHeaders).toHaveBeenCalled());
    expect(headerReads(ds)).toContain('amount');
    expect(headerReads(ds)).not.toContain(WITHHELD);
  });

  it('control: with the package on, the lane read names it', async () => {
    const ds = withHeaders(false);
    mount(ds);
    await waitFor(() => expect(headerReads(ds)).toContain(WITHHELD));
  });

  it('package off, lane field withheld: no lane read is asked', async () => {
    const ds = withHeaders(true);
    mount(ds, WITHHELD);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ds.queryGroupHeaders).not.toHaveBeenCalled();
  });
});
