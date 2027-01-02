/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43828 — every place that builds a request from a column list,
 * each given a column of the related record (`customer.industry`).
 *
 * The server serves no dotted `$select`: one such name fails the whole list.
 * So a related column must reach the wire as its lookup, selected and
 * expanded, on every surface. The export door is the one exception: it writes
 * a related column under its own name (#43831). Three parts:
 *
 *  1. DRIVEN: each surface is mounted over a data source that records what it
 *     is asked. No dotted name may appear in a read, and the export door is
 *     handed the column as the list writes it.
 *  2. UNCHANGED: the same surfaces over lists with no related column send
 *     exactly the requests written out here, taken before related columns
 *     existed.
 *  3. ROSTER: a scan of the sources for every line that writes a projection or
 *     an expansion. A new one is red until it goes through the shared reader
 *     or is listed with the reason no column reaches it.
 *
 * It lives in `app-shell` because the surfaces sit in packages that do not
 * depend on each other, and `app-shell` depends on all of them.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { PermissionProvider } from '@object-ui/permissions';
import { registerAllFields } from '@object-ui/fields';
import { ListView } from '@object-ui/plugin-list';
import { ObjectGrid } from '@object-ui/plugin-grid';
import { RelatedList } from '@object-ui/plugin-detail';
import { ObjectDataTable } from '@object-ui/plugin-dashboard';
import '@object-ui/plugin-kanban';
import '../../../plugin-kanban/src/KanbanImpl';

const OBJECT = 'crm_case';

const FIELDS = {
  name: { type: 'text', label: 'Subject' },
  status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
  amount: { type: 'number', label: 'Amount' },
  photo: { type: 'image', label: 'Photo' },
  customer: { type: 'lookup', reference: 'crm_account', label: 'Customer' },
  order: { type: 'master_detail', reference: 'sales_order', label: 'Order' },
  // No column names it: what expands it expands every relation.
  site: { type: 'lookup', reference: 'crm_site', label: 'Site' },
};

/** What every related object declares. */
const RELATED_FIELDS = { industry: { type: 'text', label: 'Industry' }, total: { type: 'number', label: 'Total' } };

const ROWS = Array.from({ length: 60 }, (_, i) => ({
  id: `c${i}`,
  name: `Case ${i}`,
  status: 'open',
  amount: i,
  customer: { id: 'a1', name: 'Acme', industry: 'Retail' },
  order: 'o1',
  // Not something the server answers: a related list draws no column whose
  // every cell is empty, and these cases are about columns it would draw.
  'customer.industry': 'Retail',
  'order.total': 10,
}));

type Call = { door: string; object: string; query: Record<string, unknown> };

/** A server that records every question it is asked. */
function recorder() {
  const calls: Call[] = [];
  const record = (door: string, answer: (query: any) => unknown) =>
    vi.fn(async (object: string, query: Record<string, unknown> = {}) => {
      calls.push({ door, object, query });
      return answer(query);
    });
  const dataSource = {
    find: record('find', (query) => ({ data: ROWS.slice(0, query.$top ?? 25), total: ROWS.length })),
    queryGroupHeaders: record('queryGroupHeaders', () => [{ status: 'open', count: ROWS.length }]),
    exportDownload: record('exportDownload', () => new Blob(['x'], { type: 'text/csv' })),
    findOne: vi.fn(async () => null),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async (name: string) => ({ name, label: name, fields: name === OBJECT ? FIELDS : RELATED_FIELDS })),
  };
  return { calls, dataSource: dataSource as any };
}

/**
 * The projection half of every request about the listed object: what was asked
 * for, not of which rows. A board asks one question per lane; one stands for all.
 */
const projections = (calls: Call[]) => {
  const distinct = new Map<string, Record<string, any>>();
  for (const { door, object, query } of calls) {
    if (object !== OBJECT) continue;
    const projection = {
      door,
      ...(query.$select !== undefined ? { select: query.$select } : {}),
      ...(query.$expand !== undefined ? { expand: query.$expand } : {}),
      ...(query.fields !== undefined ? { fields: query.fields } : {}),
      ...(query.aggregations !== undefined ? { aggregations: query.aggregations } : {}),
    };
    distinct.set(JSON.stringify(projection), projection);
  }
  return [...distinct.values()];
};

/** Every dotted string anywhere in the requests about the listed object. */
function dottedNames(calls: Call[]): string[] {
  const found: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === 'string') {
      if (/^[a-z_]+\.[a-z_.]+(?: |$)/.test(value)) found.push(value);
    } else if (value && typeof value === 'object') {
      Object.keys(value).forEach(walk);
      Object.values(value).forEach(walk);
    }
  };
  calls.filter((call) => call.object === OBJECT).forEach((call) => walk(call.query));
  return found;
}

type Column = string | Record<string, unknown>;
type Mounted = ReturnType<typeof recorder>;

/** A card's field list is names only. */
const namesOf = (columns: Column[]) => columns.map((column) => (typeof column === 'string' ? column : column.field));

/** Fields the reader of the next mount may not read. */
let denied: string[] = [];

const mount = (server: Mounted, surface: React.ReactElement) =>
  render(
    <PermissionProvider
      roles={[{ name: 'staff', label: 'Staff' }]}
      permissions={[{
        object: OBJECT,
        roles: { staff: { actions: ['create', 'read', 'update', 'delete'], fieldPermissions: denied.map((field) => ({ field, read: false })) } },
      }]}
      userRoles={['staff']}
    >
      <SchemaRendererProvider dataSource={server.dataSource}>
        <ActionProvider>{surface}</ActionProvider>
      </SchemaRendererProvider>
    </PermissionProvider>,
  );

const mountList = (schema: Record<string, unknown>): Mounted => {
  const server = recorder();
  mount(server, (
    <ListView
      schema={{ type: 'list-view', objectName: OBJECT, viewType: 'grid', compactToolbar: false, ...schema } as any}
      dataSource={server.dataSource}
    />
  ));
  return server;
};

const mountGrid = (schema: Record<string, unknown>): Mounted => {
  const server = recorder();
  mount(server, <ObjectGrid schema={{ type: 'object-grid', objectName: OBJECT, ...schema } as any} dataSource={server.dataSource} />);
  return server;
};

const mountRelated = (props: Record<string, unknown>): Mounted => {
  const server = recorder();
  mount(server, (
    <RelatedList
      title="Cases"
      type="table"
      api={OBJECT}
      objectName={OBJECT}
      referenceField="order"
      parentId="o1"
      dataSource={server.dataSource}
      {...props}
    />
  ));
  return server;
};

/** A drawn column's header cell. */
const header = (column: string) => document.querySelector<HTMLElement>(`th[data-column-key="${column}"]`);

const asked = (server: Mounted, door: string) =>
  waitFor(() => expect(server.calls.some((call) => call.object === OBJECT && call.door === door)).toBe(true));

const exportCsv = async (server: Mounted) => {
  await asked(server, 'find');
  fireEvent.click(await screen.findByRole('button', { name: /export/i }));
  fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));
  await asked(server, 'exportDownload');
  // objectstack#45725 — after the download, one read for how many records match.
  await waitFor(() => expect(server.calls.some((call) => call.door === 'find' && call.query?.$top === 0)).toBe(true));
};

const GROUPED = { grouping: { fields: [{ field: 'status', order: 'asc' }] } };

/**
 * One entry per surface that turns a column list into a request. `run` mounts
 * it over `columns` and settles once the request is out; `door` is the call
 * that carries the column names.
 */
const SITES: Record<string, { door: string; run: (columns: Column[]) => Promise<Mounted> }> = {
  'list view, as a table': {
    door: 'find',
    run: async (columns) => {
      const server = mountList({ columns });
      await asked(server, 'find');
      return server;
    },
  },
  'list view, grouped': {
    door: 'find',
    run: async (columns) => {
      const server = mountList({ columns, ...GROUPED });
      await asked(server, 'find');
      return server;
    },
  },
  'list view, kanban cards': {
    door: 'find',
    run: async (columns) => {
      const server = mountList({ columns: ['name'], viewType: 'kanban', kanban: { groupByField: 'status', columns: namesOf(columns) } });
      // The list's own page, then the board's lanes.
      await waitFor(() => expect(projections(server.calls)).toHaveLength(2));
      return server;
    },
  },
  'list view, gallery cards': {
    door: 'find',
    run: async (columns) => {
      const server = mountList({ columns: ['name'], viewType: 'gallery', gallery: { coverField: 'photo', visibleFields: namesOf(columns) } });
      await asked(server, 'find');
      return server;
    },
  },
  'list view, export': {
    door: 'exportDownload',
    run: async (columns) => {
      const server = mountList({ columns, exportOptions: { formats: ['csv'] } });
      await exportCsv(server);
      return server;
    },
  },
  "grid's own load": {
    door: 'find',
    run: async (columns) => {
      const server = mountGrid({ columns });
      await asked(server, 'find');
      return server;
    },
  },
  "grid's own load, grouped": {
    door: 'find',
    run: async (columns) => {
      const server = mountGrid({ columns, ...GROUPED });
      await asked(server, 'find');
      return server;
    },
  },
  'grid, export': {
    door: 'exportDownload',
    run: async (columns) => {
      const server = mountGrid({ columns, exportOptions: { formats: ['csv'] } });
      await exportCsv(server);
      return server;
    },
  },
  'related list': {
    door: 'find',
    run: async (columns) => {
      const server = mountRelated({ columns });
      await asked(server, 'find');
      return server;
    },
  },
  'dashboard table': {
    door: 'find',
    run: async (columns) => {
      const server = recorder();
      mount(server, (
        <ObjectDataTable
          schema={{ type: 'object-data-table', objectName: OBJECT, columns } as any}
          dataSource={server.dataSource}
        />
      ));
      await asked(server, 'find');
      return server;
    },
  },
};

beforeAll(() => {
  registerAllFields();
  // A related list below the phone breakpoint draws a gallery.
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  URL.createObjectURL ??= () => 'blob:x';
  URL.revokeObjectURL ??= () => {};
});
beforeEach(() => {
  denied = [];
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a column of the related record never reaches a read by its dotted name', () => {
  for (const [site, { door, run }] of Object.entries(SITES)) {
    if (door === 'exportDownload') continue;
    it.each([
      ['alone', ['name', 'customer.industry']],
      ['beside its lookup', [{ field: 'name' }, { field: 'customer.industry', label: 'Industry' }, { field: 'customer' }]],
    ])(`${site}: %s`, async (_label, columns) => {
      const { calls } = await run(columns);
      expect(dottedNames(calls)).toEqual([]);
      const sent = projections(calls).filter((call) => call.door === door);
      expect(sent.length).toBeGreaterThan(0);
      for (const call of sent) {
        // The dashboard table sends no projection, only the expansion.
        const names = 'select' in call ? call.select : call.expand;
        expect((names as string[]).filter((name) => name === 'customer')).toEqual(['customer']);
        expect(call.expand).toContain('customer');
      }
    });
  }
});

describe('the export door is handed a related column as the list writes it', () => {
  it.each(Object.entries(SITES).filter(([, { door }]) => door === 'exportDownload'))('%s', async (_site, { run }) => {
    const { calls } = await run([{ field: 'name' }, { field: 'customer.industry', label: 'Industry' }, { field: 'customer.site.name' }, { field: 'customer' }]);
    const sent = calls.filter((call) => call.door === 'exportDownload');
    expect(sent.map((call) => call.query.fields)).toEqual([['name', 'customer.industry', 'customer']]);
    expect(dottedNames(calls.filter((call) => call.door !== 'exportDownload'))).toEqual([]);
  });
});

describe('what a related column cannot carry', () => {
  it.each([
    ['grid', () => mountGrid({ columns: [{ field: 'name' }, { field: 'customer.industry', label: 'Industry' }], pagination: { pageSize: 25 } })],
    ['related list', () => mountRelated({ columns: [{ field: 'name' }, { field: 'customer.industry', label: 'Industry' }], pageSize: 25 })],
  ])('%s: its header sorts nothing, and its neighbour still sorts', async (_site, mountSite) => {
    const server = mountSite();
    await screen.findByText('Case 0');
    // The table marks a sortable header with the pointer cursor.
    await waitFor(() => expect(header('name')).toHaveClass('cursor-pointer'));
    expect(header('customer.industry')).not.toHaveClass('cursor-pointer');
    fireEvent.click(header('customer.industry')!);
    fireEvent.click(header('name')!);
    await waitFor(() => expect(JSON.stringify(server.calls.at(-1)!.query.$orderby)).toContain('name'));
    expect(dottedNames(server.calls)).toEqual([]);
  });

  it('a calculation over it is not asked, and the other columns keep theirs', async () => {
    const server = mountGrid({
      pagination: { pageSize: 25 },
      columns: [
        { field: 'name' },
        { field: 'amount', summary: 'sum' },
        { field: 'customer.industry', summary: 'count_unique' },
      ],
    });
    await asked(server, 'queryGroupHeaders');
    expect(dottedNames(server.calls)).toEqual([]);
    const { aggregations } = projections(server.calls).find((call) => call.door === 'queryGroupHeaders')!;
    expect(aggregations.map((node: any) => node.field).filter(Boolean)).toEqual(['amount']);
  });
});

describe('a related column stands and falls with its lookup', () => {
  const COLUMNS: Column[] = [{ field: 'name' }, { field: 'customer.industry', label: 'Industry' }];
  const settledFind = async (server: Mounted) => {
    await waitFor(() => expect(header('name')).toBeInTheDocument());
    return projections(server.calls).filter((call) => call.door === 'find').at(-1)!;
  };

  it.each([
    ['list view', () => mountList({ columns: COLUMNS })],
    ["grid's own load", () => mountGrid({ columns: COLUMNS })],
    ['related list', () => mountRelated({ columns: COLUMNS })],
  ])('%s: a lookup the reader may not read is neither selected nor expanded', async (_site, mountSite) => {
    denied = ['customer'];
    const last = await settledFind(mountSite());
    expect(last.select).toContain('name');
    expect(last.select).not.toContain('customer');
    expect(last.select).not.toContain('customer.industry');
    expect(last.expand ?? []).toEqual([]);
  });

  it.each([
    ['list view', () => mountList({ columns: COLUMNS })],
    ['related list', () => mountRelated({ columns: COLUMNS })],
  ])('%s: and its column is not drawn', async (_site, mountSite) => {
    mountSite();
    await waitFor(() => expect(header('customer.industry')).toBeInTheDocument());
    cleanup();
    denied = ['customer'];
    mountSite();
    await screen.findByText('Case 0');
    await waitFor(() => expect(header('customer.industry')).toBeNull());
  });

  it('related list: one through a lookup the block redacts, or through the key to its own parent, is dropped', async () => {
    const server = mountRelated({
      columns: [...COLUMNS, { field: 'order.total', label: 'Order total' }],
      redactFields: ['customer'],
    });
    const last = await settledFind(server);
    await screen.findByText('Case 0');
    expect(last.select).not.toContain('order');
    expect(last.expand).not.toContain('order');
    expect([header('customer.industry'), header('order.total')]).toEqual([null, null]);
  });
});

describe('a dotted column no request can carry', () => {
  it('is left out, and a list of nothing else still asks for no more than its rows', async () => {
    const server = mountList({ columns: ['customer.site.name'] });
    await asked(server, 'find');
    expect(dottedNames(server.calls)).toEqual([]);
    expect(projections(server.calls)[0].select).toEqual(['id', 'updated_at']);
  });
});

/**
 * Lists with no related column: the object's own, and one with a column a host
 * joined on its own, whose dotted name starts at nothing the object declares.
 * The export door refuses a file that names such a column, so the export goes
 * without it and says so (#43831).
 */
const PLAIN: Column[] = [{ field: 'name' }, { field: 'customer', width: 200 }, { field: 'amount' }];
const HOST_JOINED: Column[] = ['name', 'customer', 'joined.total'];

describe('a list without a related column sends the request it always sent', () => {
  for (const [site, { run }] of Object.entries(SITES)) {
    it(site, async () => {
      const plain = projections((await run(PLAIN)).calls);
      cleanup();
      const joined = projections((await run(HOST_JOINED)).calls);
      expect({ plain, joined }).toEqual(UNCHANGED[site]);
    });
  }
});

/** objectstack#45725 — the count read after a download names no column. */
const COUNT_AFTER_EXPORT = { door: 'find' };

const UNCHANGED: Record<string, unknown> = {
  'list view, as a table': {
    plain: [
      { door: 'find', select: ['id', 'name', 'customer', 'amount', 'updated_at'], expand: ['customer'] },
    ],
    joined: [
      { door: 'find', select: ['id', 'name', 'customer', 'joined.total', 'updated_at'], expand: ['customer'] },
    ],
  },
  'list view, grouped': {
    plain: [
      { door: 'queryGroupHeaders', aggregations: [{ function: 'count', alias: 'count' }] },
      { door: 'find', select: ['id', 'name', 'customer', 'amount', 'status', 'updated_at'], expand: ['customer'] },
    ],
    joined: [
      { door: 'queryGroupHeaders', aggregations: [{ function: 'count', alias: 'count' }] },
      { door: 'find', select: ['id', 'name', 'customer', 'joined.total', 'status', 'updated_at'], expand: ['customer'] },
    ],
  },
  'list view, kanban cards': {
    plain: [
      { door: 'find', select: ['id', 'name', 'customer', 'status', 'amount', 'updated_at'], expand: ['customer'] },
      { door: 'find', expand: ['customer', 'order', 'site'] },
    ],
    joined: [
      { door: 'find', select: ['id', 'name', 'customer', 'status', 'updated_at'], expand: ['customer'] },
      { door: 'find', expand: ['customer', 'order', 'site'] },
    ],
  },
  'list view, gallery cards': {
    plain: [
      { door: 'find', select: ['id', 'name', 'customer', 'photo', 'amount', 'updated_at'], expand: ['customer'] },
    ],
    joined: [
      { door: 'find', select: ['id', 'name', 'customer', 'photo', 'updated_at'], expand: ['customer'] },
    ],
  },
  'list view, export': {
    plain: [
      { door: 'find', select: ['id', 'name', 'customer', 'amount', 'updated_at'], expand: ['customer'] },
      { door: 'exportDownload', fields: ['name', 'customer', 'amount'] },
      COUNT_AFTER_EXPORT,
    ],
    joined: [
      { door: 'find', select: ['id', 'name', 'customer', 'joined.total', 'updated_at'], expand: ['customer'] },
      { door: 'exportDownload', fields: ['name', 'customer'] },
      COUNT_AFTER_EXPORT,
    ],
  },
  "grid's own load": {
    plain: [
      { door: 'find', select: ['id', 'name', 'customer', 'amount'], expand: ['customer'] },
    ],
    joined: [
      { door: 'find', select: ['id', 'name', 'customer', 'joined.total'], expand: ['customer'] },
    ],
  },
  "grid's own load, grouped": {
    plain: [
      { door: 'queryGroupHeaders', aggregations: [{ function: 'count', alias: 'count' }] },
      { door: 'find', select: ['id', 'name', 'customer', 'amount', 'status'], expand: ['customer'] },
    ],
    joined: [
      { door: 'queryGroupHeaders', aggregations: [{ function: 'count', alias: 'count' }] },
      { door: 'find', select: ['id', 'name', 'customer', 'joined.total', 'status'], expand: ['customer'] },
    ],
  },
  'grid, export': {
    plain: [
      { door: 'find', select: ['id', 'name', 'customer', 'amount'], expand: ['customer'] },
      { door: 'exportDownload', fields: ['name', 'customer', 'amount'] },
      COUNT_AFTER_EXPORT,
    ],
    joined: [
      { door: 'find', select: ['id', 'name', 'customer', 'joined.total'], expand: ['customer'] },
      { door: 'exportDownload', fields: ['name', 'customer'] },
      COUNT_AFTER_EXPORT,
    ],
  },
  'related list': {
    plain: [
      { door: 'find', select: ['id', 'name', 'customer', 'amount'], expand: ['customer'] },
    ],
    joined: [
      { door: 'find', select: ['id', 'name', 'customer', 'joined.total'], expand: ['customer'] },
    ],
  },
  'dashboard table': {
    plain: [
      { door: 'find', expand: ['customer'] },
    ],
    joined: [
      { door: 'find', expand: ['customer'] },
    ],
  },
};

// ---------------------------------------------------------------------------
// 3. The roster
// ---------------------------------------------------------------------------

const UI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

/** The shared readers of a column list. A file naming none of them reads no related column. */
const READERS = /\b(columnRequestFields?|columnExportFields|buildExpandFields)\(/;

/** A line that writes a projection or an expansion, or hands the export door its columns. */
const WRITES = /\$(?:select|expand)(?:['"]\])?\s*[:=](?!=|>)|\.set\(['"]\$(?:select|expand)['"]|\bexportDownload!?(?:\?\.)?\(/;

/** A projection spelled out as names: no column can reach it. */
const SPELLED_OUT = /\$(?:select|expand)\s*:\s*\[(?:\s*'[a-z_]+'\s*,?)*\s*\]/;

/**
 * Every file with such a line, and how many it has.
 *
 * `reader` files feed those lines from the shared readers. When a count here
 * goes up, the new line's names must come from them too: send a column list
 * through `columnRequestFields` for `$select`, `columnExportFields` for the
 * export door's `fields` and `buildExpandFields` for `$expand`, add the surface to `SITES` above, then
 * raise the count. For any other file say in `why` what the names are.
 */
const ROSTER: Record<string, { writes: number; why: string }> = {
  'apps/console/src/pages/developer/ApiConsolePage.tsx': { writes: 1, why: 'a hint beside a parameter box, not a request' },
  'apps/console/src/pages/system/AuditLogPage.tsx': { writes: 1, why: "the audit row's own actor" },
  'packages/app-shell/src/console/connect/AuthorizedAccessList.tsx': { writes: 1, why: "the API key list's fixed fields" },
  'packages/app-shell/src/console/connect/connectedAccess.ts': { writes: 1, why: "the API key list's fixed fields" },
  'packages/app-shell/src/console/workbench/peopleDirectory.ts': { writes: 2, why: "a person's fixed fields, in the list and on the card" },
  'packages/app-shell/src/views/RecordDetailView.tsx': { writes: 3, why: 'reader' },
  'packages/app-shell/src/views/RecordFormPage.tsx': { writes: 1, why: "the reference that names the record, or those a titleFormat may draw, from the object's own field list" },
  'packages/app-shell/src/views/metadata-admin/previews/PagePreview.tsx': { writes: 1, why: 'reader' },
  'packages/app-shell/src/views/objectViewNewField.tsx': { writes: 1, why: "the projection the list built, less the fields created and not saved yet" },
  'packages/app-shell/src/views/organizationRoleColumn.tsx': { writes: 1, why: 'the projection the list built, less the column the console fills' },
  'packages/app-shell/src/views/record-preview/RecordPreviewCard.tsx': { writes: 1, why: 'reader' },
  'packages/app-shell/src/views/recordPageReread.ts': { writes: 2, why: "the relations the record page's own read expands, handed on as they are" },
  'packages/app-shell/src/views/widget-ref-cells/refLabelDirectory.ts': { writes: 1, why: "a flow run's id and flow name, for the job that wakes it" },
  'packages/core/src/adapters/ApiDataSource.ts': { writes: 2, why: 'an adapter: it sends what the surface asked' },
  'packages/data-objectstack/src/find-request.ts': { writes: 1, why: 'an adapter: it sends what the surface asked' },
  'packages/data-objectstack/src/index.ts': { writes: 1, why: 'an adapter: it sends what the surface asked' },
  'packages/fields/src/RecordHoverCard.tsx': { writes: 1, why: 'reader' },
  'packages/fields/src/widgets/LookupField.tsx': { writes: 1, why: 'reader' },
  'packages/fields/src/widgets/followedParentRow.ts': { writes: 1, why: 'the one code field an amount follows' },
  'packages/fields/src/widgets/lookupRecordReference.ts': { writes: 1, why: 'the fields a record title is read from' },
  'packages/fields/src/widgets/useQuantityUnit.ts': { writes: 1, why: "the unit table's fixed fields" },
  'packages/fields/src/widgets/useRecordQuery.ts': { writes: 1, why: 'the expansion its dialogs hand it, built by buildExpandFields' },
  'packages/plugin-calendar/src/ObjectCalendar.tsx': { writes: 1, why: 'reader' },
  'packages/plugin-dashboard/src/DashboardFilterBar.tsx': { writes: 1, why: "a filter's value and label fields" },
  'packages/plugin-dashboard/src/ObjectDataTable.tsx': { writes: 1, why: 'reader' },
  'packages/plugin-detail/src/DetailView.tsx': { writes: 1, why: 'reader' },
  'packages/plugin-detail/src/RelatedList.tsx': { writes: 2, why: 'reader' },
  'packages/plugin-detail/src/renderers/recordBinding.tsx': { writes: 1, why: 'reader' },
  'packages/plugin-gantt/src/ObjectGantt.tsx': { writes: 1, why: 'reader' },
  'packages/plugin-grid/src/ObjectGrid.tsx': { writes: 2, why: 'reader' },
  'packages/plugin-grid/src/RecordPointerCell.tsx': { writes: 1, why: 'reader' },
  'packages/plugin-grid/src/hooks/bulkUndo.ts': { writes: 1, why: 'the fields a bulk update writes, on the record itself, read before it runs' },
  'packages/plugin-grid/src/objectGridRowLoad.ts': { writes: 2, why: 'reader' },
  'packages/plugin-kanban/src/ObjectKanban.tsx': { writes: 4, why: 'reader' },
  'packages/plugin-list/src/ListView.tsx': { writes: 3, why: 'reader' },
  'packages/plugin-list/src/ObjectGallery.tsx': { writes: 1, why: 'reader' },
  'packages/plugin-map/src/ObjectMap.tsx': { writes: 1, why: 'reader' },
  'packages/plugin-timeline/src/ObjectTimeline.tsx': { writes: 1, why: 'reader' },
  'packages/plugin-timesheet/src/ObjectTimesheet.tsx': { writes: 1, why: 'reader' },
  'packages/plugin-tree/src/ObjectTree.tsx': { writes: 1, why: 'reader' },
  'packages/plugin-view/src/ObjectView.tsx': { writes: 1, why: 'reader' },
};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === '__tests__' ? [] : sources(path);
    return /\.tsx?$/.test(entry) && !/\.(test|stories|d)\.tsx?$/.test(entry) ? [path] : [];
  });
}

const writesIn = (text: string): number =>
  text
    .split('\n')
    .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line) && WRITES.test(line) && !SPELLED_OUT.test(line)).length;

describe('the roster of lines that write a projection or an expansion', () => {
  const measured: Record<string, number> = {};
  const texts: Record<string, string> = {};
  for (const group of ['packages', 'apps']) {
    for (const name of readdirSync(join(UI_ROOT, group))) {
      const src = join(UI_ROOT, group, name, 'src');
      if (!statSync(src, { throwIfNoEntry: false })?.isDirectory()) continue;
      for (const path of sources(src)) {
        const text = readFileSync(path, 'utf8');
        const writes = writesIn(text);
        if (writes === 0) continue;
        const key = relative(UI_ROOT, path).split('\\').join('/');
        measured[key] = writes;
        texts[key] = text;
      }
    }
  }

  it('holds every one of them', () => {
    expect(measured).toEqual(Object.fromEntries(Object.entries(ROSTER).map(([file, { writes }]) => [file, writes])));
  });

  it('every file listed as going through the shared reader calls it', () => {
    const strays = Object.entries(ROSTER)
      .filter(([file, { why }]) => why === 'reader' && !READERS.test(texts[file] ?? ''))
      .map(([file]) => file);
    expect(strays).toEqual([]);
  });

  it('CONTROL: sees a new site, and passes over names spelled out and prose', () => {
    expect(writesIn('const p = { $select: columns.map((c) => c.field) };')).toBe(1);
    expect(writesIn('params.$expand = roots;')).toBe(1);
    expect(writesIn("params['$select'] = names;")).toBe(1);
    expect(writesIn('await dataSource.exportDownload!(object, { fields });')).toBe(1);
    expect(writesIn("const p = { $select: ['id', 'name'] };")).toBe(0);
    expect(writesIn('  // $select: columns')).toBe(0);
  });
});
