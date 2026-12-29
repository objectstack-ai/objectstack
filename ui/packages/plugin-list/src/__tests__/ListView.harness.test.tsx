/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ListView's shared harness: per-issue pins that render the real `ListView`
 * with no `vi.mock` at all, folded into one file (objectstack#29469, the
 * rollout of objectstack#25911's pilot).
 *
 * Each block below was its own file, named in its `describe`. Under the `dom`
 * project's `isolate: true`, each of those files paid the whole module graph's
 * import again, and the import was nearly all of a file's time. Here the graph
 * loads once. Every block keeps its fixtures, hooks and assertions as they
 * were, and its issue number in its `describe`.
 *
 * Isolation between blocks:
 *  - React Testing Library's `cleanup()` runs after every test (the `dom`
 *    setup registers it).
 *  - Every fixture, data source and call log is declared inside its block, and
 *    the hooks that were module-level in a former file are its block's own.
 *  - No block mocks a module. A block that needs a stand-in renderer registers
 *    it in `ComponentRegistry` in its own hooks, and those blocks sit after the
 *    ones that register nothing.
 *  - Every block's first line is `restoreAfterBlock()` (below). A former file
 *    got a fresh window and a fresh registry; a block shares both with the
 *    blocks after it, so after its last test the helper puts back what the
 *    block left: registry entries, a swapped-in `localStorage` or
 *    `window.print`, the contents of both storages, and the `lang` / `dir`
 *    that `I18nProvider` sets on `<html>`. The next block starts where its
 *    file did.
 *  - react-i18next's global instance, which a mounted `I18nProvider`
 *    installs, is put back after every test by `vitest.setup.i18n-global.ts`,
 *    so a block that mounts no provider still renders with none.
 *  - `I18nProvider` is imported once, from `@object-ui/i18n`; `@object-ui/react`
 *    re-exports that same binding, which is where some former files took it.
 *
 * A new `ListView` pin that needs no `vi.mock` joins this file as its own
 * top-level `describe` that opens with `restoreAfterBlock()`; one that
 * registers a stand-in renderer goes after the blocks that register nothing.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { render, waitFor, cleanup, screen, fireEvent, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { resolveObjectSortability } from '@objectstack/spec/api';
import { SchemaRendererProvider, FilterScopeProvider } from '@object-ui/react';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { ActiveListRecordProvider } from '@object-ui/components';
import {
  ComponentRegistry,
  attachObjectSortability,
  declaredNameField,
  getRecordDisplayName,
  recordDisplayValueAt,
} from '@object-ui/core';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import type { ListViewSchema } from '@object-ui/types';
import { ListView, LIST_DEFAULT_TRANSLATIONS, viewFilterRequiresOwner } from '../ListView';
import type { ListToolbarTrailingState, ListViewProps } from '../ListView';
import { filterNamesCurrentUser } from '../ListEmptyState';
import { openAdvancedSort } from './conditionPanels';

/**
 * Puts back, after the calling block's last test, what the block's hooks and
 * tests left behind, so the next block starts from the state its former file
 * started from. Measured before this existed: three blocks left stand-in
 * renderers registered or the real `object-grid` unregistered, one left its
 * `localStorage` stand-in installed, and a view preference one block saved was
 * still in storage for the four blocks after it. `printButtonSemantics` swaps
 * in a `window.print` spy, and the helper puts that back too.
 *
 * Declared first in the block, so its `beforeAll` runs before the block's own
 * and its `afterAll` after them (Vitest runs after-hooks in reverse order).
 */
function restoreAfterBlock() {
  let registered = new Map<string, ReturnType<typeof ComponentRegistry.getConfig>>();
  let storage: PropertyDescriptor | undefined;
  let print: PropertyDescriptor | undefined;
  beforeAll(() => {
    registered = new Map(ComponentRegistry.getAllTypes().map((type) => [type, ComponentRegistry.getConfig(type)]));
    storage = Object.getOwnPropertyDescriptor(window, 'localStorage');
    print = Object.getOwnPropertyDescriptor(window, 'print');
  });
  afterAll(() => {
    for (const type of ComponentRegistry.getAllTypes()) {
      if (!registered.has(type)) ComponentRegistry.unregister(type);
    }
    // Re-register each changed entry's own config; a bare key that falls back to
    // a namespaced one comes back with it.
    const restored = new Set<unknown>();
    for (const [type, config] of registered) {
      if (!config || ComponentRegistry.getConfig(type) === config || restored.has(config)) continue;
      restored.add(config);
      const { type: fullType, component, ...meta } = config;
      ComponentRegistry.register(meta.namespace ? fullType.slice(meta.namespace.length + 1) : fullType, component, meta);
    }
    if (storage) Object.defineProperty(window, 'localStorage', storage);
    // A block that swaps in a `window.print` spy leaves it installed otherwise.
    if (print) Object.defineProperty(window, 'print', print);
    else delete (window as { print?: unknown }).print;
    window.localStorage.clear();
    window.sessionStorage.clear();
    document.documentElement.removeAttribute('lang');
    document.documentElement.removeAttribute('dir');
  });
}

// ── ListView.cardReadExpand-41073 ──────────────────────────────────────────────

/**
 * objectstack#41073 — the list's fetch EXPANDS the reference fields a card
 * may draw beyond the shown columns: the object's `highlightFields` (a board
 * with no card field of its own, the phone card of a list that declares no
 * columns, objectstack#45792) and its declared name
 * field (the title, objectstack#40742). `$select` already asked for both, so a
 * `Field.user` assignee that a view leaves out of its columns (`sys_task`'s
 * "Assigned to Me") arrived as its bare id and the card drew the id with the
 * unresolved marker. `ObjectGrid`'s own fetch carries the same arm, pinned
 * with the card's face in plugin-grid's `phoneCardLookupName-41073.test.tsx`.
 *
 * Controls: a column-less list still expands every relation (adding the card
 * fields must not NARROW it), and an object with no `highlightFields` keeps
 * the shown columns' expansion.
 */
describe('ListView.cardReadExpand-41073', () => {
  restoreAfterBlock();

  const OBJECT = 'task_41073';
  const fields = {
    id: { name: 'id', type: 'text' },
    title: { name: 'title', type: 'text', label: 'Title' },
    status: { name: 'status', type: 'text', label: 'Status' },
    assignee_id: { name: 'assignee_id', type: 'user', reference: 'sys_user', label: 'Assignee' },
    owner_id: { name: 'owner_id', type: 'user', reference: 'sys_user', label: 'Owner' },
    project_id: { name: 'project_id', type: 'lookup', reference: 'project_41073', label: 'Project' },
  };
  const DEFINITION = { name: OBJECT, nameField: 'title', highlightFields: ['status', 'assignee_id'], fields };

  async function expandFor(columns: string[] | undefined, def: Record<string, unknown> = DEFINITION) {
    const dataSource = {
      find: vi.fn(async () => ({ data: [], total: 0 })),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async (name: string) => (name === OBJECT ? def : null)),
    } as any;
    render(
      <SchemaRendererProvider dataSource={dataSource}>
        <ListView
          schema={{ type: 'list-view', objectName: OBJECT, viewType: 'grid', ...(columns ? { columns } : {}) } as any}
          dataSource={dataSource}
        />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
    return [...((dataSource.find.mock.calls.at(-1)?.[1]?.$expand as string[] | undefined) ?? [])].sort();
  }

  it('expands a highlighted user field no column shows', async () => {
    // "Assigned to Me": the view shows the owner, not the assignee.
    expect(await expandFor(['title', 'status', 'owner_id'])).toEqual(['assignee_id', 'owner_id']);
  });

  it('control: a column-less list still expands every relation, not only the card fields', async () => {
    expect(await expandFor(undefined)).toEqual(['assignee_id', 'owner_id', 'project_id']);
  });

  it('control: an object with no highlightFields expands only its shown reference columns', async () => {
    const { highlightFields: _omit, ...plain } = DEFINITION;
    expect(await expandFor(['title', 'status', 'owner_id'], plain)).toEqual(['owner_id']);
  });
});

// ── ListView.dataBlockNoReread-35536 ────────────────────────────────────────────

/**
 * objectstack#35536 — the read is armed by what the query reads, not by the
 * identity of the view's `data` block. A host that hands the same view over
 * again (a late view answer re-serving the active view) gives `ListView` a
 * fresh `{ provider: 'object' }` block of equal content; nothing the read sends
 * changed, so no second read. The CONTROLS: a sort or a filter change reads
 * again with what changed, and rows handed in whole (`provider: 'value'`)
 * still replace the shown rows when the host hands in new ones. A control
 * asserts at least one more read carrying the change, never an exact count.
 */
describe('ListView.dataBlockNoReread-35536', () => {
  restoreAfterBlock();

  const OBJECT = 'task_35536';
  const DEFINITION = {
    name: OBJECT,
    label: 'Task',
    fields: {
      id: { name: 'id', type: 'text' },
      name: { name: 'name', type: 'text', label: 'Name' },
      stage: { name: 'stage', type: 'text', label: 'Stage' },
    },
  };
  // ONE columns array, so a re-render moves only the key a case names.
  const COLUMNS = ['name', 'stage'];
  const schemaWith = (extra: Record<string, unknown> = {}) =>
    ({
      type: 'list-view',
      objectName: OBJECT,
      viewType: 'grid',
      columns: COLUMNS,
      data: { provider: 'object', object: OBJECT },
      ...extra,
    }) as unknown as ListViewSchema;

  function mount(schema: ListViewSchema) {
    const ds = {
      find: vi.fn(async () => ({ data: [{ id: 't1', name: 'Ada', stage: 'a' }], total: 1 })),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async () => DEFINITION),
    };
    const onRowsChange = vi.fn();
    const tree = (s: ListViewSchema) => (
      <SchemaRendererProvider dataSource={ds as any}>
        <ListView schema={s} dataSource={ds as any} onRowsChange={onRowsChange} />
      </SchemaRendererProvider>
    );
    const utils = render(tree(schema));
    return {
      ds,
      onRowsChange,
      rerender: async (s: ListViewSchema) => {
        utils.rerender(tree(s));
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
      },
    };
  }

  const reads = (ds: { find: ReturnType<typeof vi.fn> }) => ds.find.mock.calls.filter(([object]) => object === OBJECT);
  const settled = async (ds: { find: ReturnType<typeof vi.fn> }) => {
    await waitFor(() => expect(reads(ds)).toHaveLength(1));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  };

  it('a new data block of equal content re-reads nothing', async () => {
    const host = mount(schemaWith());
    await settled(host.ds);
    await host.rerender(schemaWith());
    await host.rerender(schemaWith());
    expect(reads(host.ds)).toHaveLength(1);
  });

  it('CONTROL: a sort change reads again, with the sort', async () => {
    const host = mount(schemaWith());
    await settled(host.ds);
    await host.rerender(schemaWith({ sort: [{ field: 'name', order: 'desc' }] }));
    await waitFor(() => expect(reads(host.ds).length).toBeGreaterThanOrEqual(2));
    expect(reads(host.ds).at(-1)![1].$orderby).toEqual([{ field: 'name', order: 'desc' }]);
  });

  it('CONTROL: a filter change reads again, with the filter', async () => {
    const host = mount(schemaWith());
    await settled(host.ds);
    await host.rerender(schemaWith({ filter: [['stage', '=', 'b']] }));
    await waitFor(() => expect(reads(host.ds).length).toBeGreaterThanOrEqual(2));
    expect(JSON.stringify(reads(host.ds).at(-1)![1].$filter)).toContain('"b"');
  });

  it('CONTROL: rows handed in whole are replaced when the host hands in new ones, with no read', async () => {
    const valueSchema = (items: Array<{ id: string; name: string }>) =>
      schemaWith({ data: { provider: 'value', items } });
    const host = mount(valueSchema([{ id: 'v1', name: 'Ada' }]));
    await waitFor(() => expect(host.onRowsChange.mock.calls.at(-1)?.[0]?.map((r: { id: string }) => r.id)).toEqual(['v1']));
    await host.rerender(valueSchema([{ id: 'v2', name: 'Grace' }]));
    await waitFor(() => expect(host.onRowsChange.mock.calls.at(-1)?.[0]?.map((r: { id: string }) => r.id)).toEqual(['v2']));
    expect(reads(host.ds)).toHaveLength(0);
  });
});

// ── ListView.hostDrawnConditions-35727 ──────────────────────────────────────────

/**
 * objectstack#35727 — a list opened from a record's 「↗」 showed its one
 * condition twice: the data page's 「Filtered by」 tag, and under the view bar
 * a locked chip printing the lookup's raw id beside a second 「Reset」.
 *
 * The host now names the fields it draws itself (`hostDrawnConditionFields`):
 * the list still filters on them and draws no locked chip for them. A locked
 * chip the list does draw for a lookup (a saved view filtered on one) names
 * the record, read through the list's data source. 「Reset」 is drawn only
 * while the reader has something of their own to reset.
 */
describe('ListView.hostDrawnConditions-35727', () => {
  restoreAfterBlock();

  const ZH = { defaultLanguage: 'zh', detectBrowserLanguage: false };
  const EN = { defaultLanguage: 'en', detectBrowserLanguage: false };
  const OBJECT = 'contact_35727';
  const DEFINITION = {
    name: OBJECT,
    label: 'Contact',
    fields: {
      name: { type: 'text', label: 'Name' },
      account: { type: 'lookup', label: 'Account', reference: 'account_35727' },
    },
  };
  const ACCOUNT_DEFINITION = { name: 'account_35727', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } };

  function mount(config: typeof ZH, props: Partial<React.ComponentProps<typeof ListView>> = {}) {
    const ds = {
      find: vi.fn(async (object: string) =>
        object === 'account_35727'
          ? { data: [{ id: 'acc_1', name: 'Globex' }], total: 1 }
          : { data: [{ id: 'c1', name: 'Ada', account: 'acc_1' }], total: 1 },
      ),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async (object: string) =>
        structuredClone(object === 'account_35727' ? ACCOUNT_DEFINITION : DEFINITION),
      ),
    };
    const schema = {
      type: 'list-view',
      objectName: OBJECT,
      viewType: 'grid',
      columns: [{ field: 'name' }, { field: 'account' }],
      filter: [['account', '=', 'acc_1']],
    } as unknown as ListViewSchema;
    render(
      <I18nProvider config={config}>
        <SchemaRendererProvider dataSource={ds as any}>
          <ListView schema={schema} dataSource={ds as any} {...props} />
        </SchemaRendererProvider>
      </I18nProvider>,
    );
    return ds;
  }

  const slot = () => screen.getByTestId('list-condition-row');
  const recordReads = (ds: { find: ReturnType<typeof vi.fn> }) => ds.find.mock.calls.filter(([object]) => object === OBJECT);

  beforeEach(() => window.localStorage.clear());

  it.each([
    ['zh', ZH],
    ['en', EN],
  ])('%s: a condition the host draws is no locked chip and no Reset, and still filters the records', async (_lang, config) => {
    const ds = mount(config, { hostDrawnConditionFields: ['account'] });
    await waitFor(() => expect(recordReads(ds).length).toBeGreaterThan(0));
    await act(async () => {});
    expect(JSON.stringify(recordReads(ds).at(-1)![1])).toContain('acc_1');
    expect(within(slot()).queryByTestId('view-condition-chip')).toBeNull();
    expect(within(slot()).queryByTestId('condition-reset')).toBeNull();
    // The row is resident (objectstack#35878): no chip, only the dashed
    // 「Sort」 and 「Filter」 buttons.
    expect(within(slot()).getByTestId('condition-add-filter')).toHaveAttribute('data-empty', 'true');
  });

  it.each([
    ['zh', ZH, '：', 'Account：= Globex'],
    ['en', EN, ': ', 'Account: = Globex'],
  ])('%s: a saved view filtered on a lookup locks a chip that names the record, not its id, and draws no Reset', async (_lang, config, _sep, text) => {
    mount(config);
    const chip = await within(slot()).findByTestId('view-condition-chip');
    await waitFor(() => expect(chip.textContent).toBe(text));
    expect(chip.textContent).not.toContain('acc_1');
    expect(within(slot()).queryByTestId('condition-reset')).toBeNull();
  });

  it.each([
    ['zh', ZH, '重置'],
    ['en', EN, 'Reset'],
  ])('%s: once the reader adds a condition of their own, one Reset is drawn', async (_lang, config, label) => {
    mount(config, {
      hostDrawnConditionFields: ['account'],
      initialFilters: { id: 'root', logic: 'and', conditions: [{ id: 'c1', field: 'name', operator: 'contains', value: 'A' }] },
    });
    const reset = await within(slot()).findByTestId('condition-reset');
    expect(reset).toHaveTextContent(label);
    expect(within(slot()).getAllByTestId('condition-reset')).toHaveLength(1);
    expect(within(slot()).queryByTestId('view-condition-chip')).toBeNull();
  });
});

// ── ListView.concurrencyTokenProjection-12292 ───────────────────────────────────

/**
 * objectui#12292 — the SECOND projection build site, for the rows' concurrency
 * token.
 *
 * The grid's inline-edit save sends each row's `updated_at` as `If-Match`. In
 * the console the rows do not come from the grid's own query: `ListView`
 * fetches them and hands them down, and its `$select` was built from the
 * columns. A list that shows no `updated_at` column therefore handed the grid
 * rows with no token, and every save from it went out unguarded, exactly as
 * the card reproduced on the showcase task grid. `plugin-grid`'s
 * `inlineEditConcurrency-12292.test.tsx` pins the grid's own build site; this
 * pins this one.
 */
describe('ListView.concurrencyTokenProjection-12292', () => {
  restoreAfterBlock();

  const OBJECT = 'task_12292';

  const objectDef = {
    name: OBJECT,
    label: 'Task',
    fields: {
      id: { name: 'id', type: 'text' },
      title: { name: 'title', type: 'text', label: 'Title' },
      estimate_hours: { name: 'estimate_hours', type: 'number', label: 'Estimate' },
    },
  };

  const makeDataSource = () =>
    ({
      find: vi.fn(async () => ({ data: [], total: 0 })),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async () => objectDef),
    }) as any;

  /** Mount a list view; `lastSelect` reads the `$select` of its latest query. */
  async function mount(schemaExtra: Record<string, unknown>) {
    const dataSource = makeDataSource();
    const schema: any = {
      type: 'list-view',
      objectName: OBJECT,
      viewType: 'grid',
      columns: ['title', 'estimate_hours'],
      ...schemaExtra,
    };
    render(
      <SchemaRendererProvider dataSource={dataSource}>
        <ListView schema={schema} dataSource={dataSource} />
      </SchemaRendererProvider>,
    );
    const lastSelect = () => (dataSource.find.mock.calls.at(-1)?.[1]?.$select ?? []) as string[];
    // The projection reads the object's definition, so wait for a query that
    // was built with it: its `$select` names a declared column.
    await waitFor(() => expect(lastSelect()).toContain('estimate_hours'));
    return { dataSource, lastSelect };
  }

  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  describe('ListView — an inline-editable grid\'s rows carry their concurrency token (objectui#12292)', () => {
    it('asks for `updated_at` when the grid is editable in place, though no column shows it', async () => {
      // objectstack#35684 — a view that declares nothing is editable.
      const { lastSelect } = await mount({});
      await waitFor(() => expect(lastSelect()).toContain('updated_at'));
      expect(lastSelect()).toEqual(expect.arrayContaining(['id', 'title', 'estimate_hours']));
    });

    it('does not ask for it when the view turns in-place editing off', async () => {
      const { dataSource, lastSelect } = await mount({ userActions: { editInline: false } });
      await waitFor(() => expect(dataSource.getObjectSchema).toHaveBeenCalled());
      expect(dataSource.find.mock.calls.length).toBeGreaterThan(0);
      for (const call of dataSource.find.mock.calls) {
        expect(call[1]?.$select ?? []).not.toContain('updated_at');
      }
      expect(lastSelect()).toEqual(expect.arrayContaining(['id', 'title', 'estimate_hours']));
    });
  });
});

// ── ListView.contractEnvelope-6917 ───────────────────────────────────────────

/**
 * ListView reads its match total as `QueryResult` DECLARES it — and does NOT
 * read `count` (objectui#6917 arm B, following objectui#6840).
 *
 * `QueryResult` (`@object-ui/types`) declares exactly one count member:
 * `total`. Before this pin the fetch effect read
 *
 *     (results as any).total ?? (results as any).count
 *
 * — the same arm objectui#6840 deleted from `RelatedCountStore`, in a module
 * that card was not fenced to touch. It decides a rendered number (the record
 * count bar) and, through `serverTotal`, whether the grid pages server-side at
 * all.
 *
 * MEASURED on this tree for objectui#6917 — its OWN producer census. #6840's
 * zero is seam-local and must not be carried here: the same sweep read 0
 * producers for `value` at `ObjectView`'s seam and 5 at `extractRecords`'
 * seam (objectui#6839) in one and the same pass.
 *
 *   CELL      every `find()` producer body in the repo, bracket-scanned
 *             through chained calls .........................  592 producers
 *   CONTROL   `data`  emitted as an envelope member .........  312 producers
 *   CONTROL   `total` emitted as an envelope member .........  150 producers
 *   SUBJECT   `count` emitted as an envelope member ........     0 producers
 *
 * The controls sit on the JOIN — same cell, same pass, same extraction — so
 * the zero is a reading. Superset sweep too: of the 418 files holding a
 * `find()` producer, 25 contain the token `count:` anywhere and not one is an
 * envelope member (the DataSource's own sibling `count()` method, row fields,
 * i18n interpolation parameters, aggregate function names, React state, DOM
 * assertions, comments, and objectui#6840's own refusal pin).
 *
 * Both adapters' `normalizeQueryResult` fold `count` into `total` below the
 * fold; ListView calls `dataSource.find()` strictly above it, so the arm was
 * unreachable — exactly where a non-conforming producer keeps working
 * unrejected (AGENTS.md #0.1).
 *
 * ⛔ The fix is the deletion, NOT widening `QueryResult` to bless `count`.
 *
 * ⚠️ NOT fixed here, and deliberately: this same fetch effect ALSO unwraps rows
 * with `data → records → value`. That ladder is the `records`/`value` tolerance
 * set owned by objectui#6839's `extractRecords` family, not this card's
 * `count`/`value` residue, and objectui#6917 does not enumerate it. Reported
 * for #6839 rather than half-repaired here.
 */
describe('ListView.contractEnvelope-6917', () => {
  restoreAfterBlock();

  const OBJECT = 'showcase_contact';
  const PAGE_SIZE = 10;
  /** Three rows — fewer than the page size, so the row count and any server
   *  total are free to disagree and the disagreement is the whole measurement. */
  const ROWS = [
    { id: 'c-0', name: 'Ada' },
    { id: 'c-1', name: 'Grace' },
    { id: 'c-2', name: 'Alan' },
  ];

  beforeAll(() => {
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn() as any;
    }
  });
  afterEach(cleanup);

  function makeDataSource(answer: unknown) {
    return {
      find: vi.fn(async () => answer),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: async (name: string) => ({
        name,
        fields: { id: { type: 'text' }, name: { type: 'text' } },
      }),
    } as any;
  }

  const listSchema = (): ListViewSchema => ({
    type: 'list-view',
    objectName: OBJECT,
    fields: ['name'],
    // A page size is what turns on ListView's server-paging branch — the branch
    // that reads a server total at all.
    pagination: { pageSize: PAGE_SIZE },
  } as unknown as ListViewSchema);

  /**
   * Render against a `find()` answering `answer` and return the record count's
   * text. A grid draws the count in its resident footer row
   * (`data-table-summary-lead`, objectstack#35702), and the record-count bar is
   * then not drawn; it showed here only for the frames before the grid said so,
   * so it is not read. Scoped by test id rather than queried globally: the
   * digits of a total can collide with row text, and `queryByText` throws on
   * multiple matches exactly as it does on none.
   */
  async function recordCountText(answer: unknown): Promise<string> {
    const ds = makeDataSource(answer);
    const { getByTestId } = render(
      // Without an English provider the `{{count}}` interpolation never runs and
      // the raw template reaches the DOM, which would make the count unassertable.
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <SchemaRendererProvider dataSource={ds}>
          <ListView schema={listSchema()} dataSource={ds} />
        </SchemaRendererProvider>
      </I18nProvider>,
    );
    let lead!: HTMLElement;
    await waitFor(() => {
      lead = getByTestId('data-table-summary-lead');
      expect(lead).toHaveTextContent(/record/);
    });
    return lead.textContent ?? '';
  }

  describe('ListView find() envelope — objectui#6917', () => {
    it('still reads the server-side `total` — the contract\'s count member', async () => {
      expect(await recordCountText({ data: ROWS, total: 42 })).toBe('42 records');
    });

    it('does NOT read `count` — falls back to the honest page-local row count', async () => {
      // Before the fix this bar read "7 records" off an undeclared key. It now
      // reports what it can actually see rather than legitimising a second
      // de-facto contract.
      expect(await recordCountText({ data: ROWS, count: 7 })).toBe('3 records');
    });

    it('does NOT let `count` stand in when `total` is absent, even alongside rows', async () => {
      // The caricature guard: a reader that returned any number it could find in
      // the envelope would answer "7 records" here.
      expect(await recordCountText({ data: ROWS, count: 99 })).toBe('3 records');
    });

    it('`total` still outranks `count` — unchanged, and the control for the two above', async () => {
      // Green before AND after the fix: the arm that was always correct. Its
      // presence is what makes the refusals above a reading of THIS deletion
      // rather than of a ListView that stopped counting.
      expect(await recordCountText({ data: ROWS, total: 42, count: 7 })).toBe('42 records');
    });
  });
});

// ── ListView.emptyStateAccess-25898 ──────────────────────────────────────────

/**
 * objectstack#25898 — the list empty state tells "no records you can see" and
 * "nothing of yours yet" apart from "no records".
 *
 * Measured on the console: a sales rep who may read none of 38 cases opened
 * the case list and was told "Nothing here yet / Create your first record to
 * get started." beside no New button; and every "my …" view (`owner` equals
 * the current user) told an owner of nothing "No records match this view's
 * filter."
 *
 * Three cases, chosen by what the list knows:
 * - no filter, and the caller holds the create grant: today's first-run copy
 *   and the add-record action;
 * - no filter, and the caller is KNOWN not to hold it (the `listNew` row of the
 *   affordance-to-grant map, once permissions have loaded): "No records you can
 *   see", and no add-record action even when the view enables one;
 * - the view's declared filter names the signed-in user: "Nothing of yours
 *   yet", with the action only under the create grant.
 *
 * SUITE DIRECTION, predicted before running: the read-only and "my view" cases
 * are RED against the base commit (first-run copy / view-filter copy, and the
 * action drawn for a read-only caller); the create-grant, no-provider and
 * plain-filter cases are green in both worlds and pin that the fix leaves them
 * alone.
 */
describe('ListView.emptyStateAccess-25898', () => {
  restoreAfterBlock();

  afterEach(cleanup);

  const OBJECT = 'crm_case';
  const USER = 'u-rep';

  function emptyDataSource() {
    return {
      find: vi.fn().mockResolvedValue([]),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };
  }

  const READ_ONLY = { allowCreate: false, allowRead: true, allowEdit: false, allowDelete: false };
  const FULL = { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true };

  const envelope = (bits: Record<string, boolean>): MePermissionsAuthenticatedResponse => ({
    authenticated: true,
    userId: USER,
    tenantId: null,
    hasAnyQueue: false,
    objectsUsingQueues: [],
    positions: ['member'],
    permissionSets: ['member'],
    objects: { [OBJECT]: bits },
    fields: {},
  });

  /** A `list-view` node as an author writes it (FilterNode-array filters). */
  const authored = (node: Record<string, unknown>): ListViewSchema =>
    ({ type: 'list-view', objectName: OBJECT, fields: ['name'], addRecord: { enabled: true }, ...node }) as unknown as ListViewSchema;

  async function emptyState(
    schema: ListViewSchema,
    { bits, currentUserId }: { bits?: Record<string, boolean>; currentUserId?: string } = {},
  ): Promise<HTMLElement> {
    const ds = emptyDataSource();
    let tree: React.ReactNode = (
      <SchemaRendererProvider dataSource={ds as any}>
        <ListView schema={schema} dataSource={ds as any} onAddRecord={() => {}} />
      </SchemaRendererProvider>
    );
    if (currentUserId) tree = <FilterScopeProvider currentUserId={currentUserId}>{tree}</FilterScopeProvider>;
    if (bits) tree = <MePermissionsProvider initialPermissions={envelope(bits)}>{tree}</MePermissionsProvider>;
    const { container } = render(<>{tree}</>);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="empty-state"]')).not.toBeNull();
    });
    return container.querySelector('[data-testid="empty-state"]') as HTMLElement;
  }

  const addAction = (panel: HTMLElement) => panel.querySelector('[data-testid="empty-state-add-record"]');

  describe('ListView empty state — no access vs no records (objectstack#25898)', () => {
    it('a caller without the create grant is told there is nothing they can see, and offered no Create', async () => {
      const panel = await emptyState(authored({}), { bits: READ_ONLY });
      expect(panel.textContent).toMatch(/No records you can see/);
      expect(panel.textContent).toMatch(/ask your administrator/);
      expect(panel.textContent).not.toMatch(/Nothing here yet/);
      expect(panel.textContent).not.toMatch(/Create your first record/);
      expect(addAction(panel)).toBeNull();
    });

    it('a caller with the create grant still gets the first-run copy and the action', async () => {
      const panel = await emptyState(authored({}), { bits: FULL });
      expect(panel.textContent).toMatch(/Nothing here yet/);
      expect(panel.textContent).toMatch(/Create your first record/);
      expect(addAction(panel)).not.toBeNull();
    });

    it('with no permission provider the copy is unchanged (fail-open)', async () => {
      const panel = await emptyState(authored({}));
      expect(panel.textContent).toMatch(/Nothing here yet/);
      expect(addAction(panel)).not.toBeNull();
    });

    it('a "my" view — its filter resolved to the caller\'s id — says the caller has none yet', async () => {
      const panel = await emptyState(
        authored({ filter: [['owner', '=', USER]] }),
        { bits: FULL, currentUserId: USER },
      );
      expect(panel.textContent).toMatch(/Nothing of yours yet/);
      expect(panel.textContent).not.toMatch(/No records match this view/);
      expect(addAction(panel)).not.toBeNull();
    });

    it('a "my" view for a caller without the create grant offers no Create', async () => {
      const panel = await emptyState(
        authored({ filter: [['owner', '=', USER]] }),
        { bits: READ_ONLY, currentUserId: USER },
      );
      expect(panel.textContent).toMatch(/Nothing of yours yet/);
      expect(addAction(panel)).toBeNull();
    });

    it('a filter that does not name the caller keeps the view-filter copy', async () => {
      const panel = await emptyState(
        authored({ filter: [['status', '=', 'open']] }),
        { bits: FULL, currentUserId: USER },
      );
      expect(panel.textContent).toMatch(/No matching records/);
      expect(panel.textContent).toMatch(/No records match this view/);
    });
  });

  describe('filterNamesCurrentUser (objectstack#25898)', () => {
    it('finds the caller in every filter shape a list receives', () => {
      expect(filterNamesCurrentUser([['owner', '=', USER]], USER)).toBe(true);
      expect(filterNamesCurrentUser([{ field: 'owner', operator: 'equals', value: USER }], USER)).toBe(true);
      expect(filterNamesCurrentUser({ owner: { $eq: USER } }, USER)).toBe(true);
      expect(filterNamesCurrentUser(['and', ['status', '=', 'open'], ['owner', '=', USER]], USER)).toBe(true);
    });

    it('reads the unresolved placeholder in both spellings', () => {
      expect(filterNamesCurrentUser([['owner', '=', '{current_user_id}']], undefined)).toBe(true);
      expect(filterNamesCurrentUser({ owner: '${current_user_id}' }, null)).toBe(true);
    });

    it('answers false for a filter about someone or something else, and with no id to compare', () => {
      expect(filterNamesCurrentUser([['owner', '=', 'u-other']], USER)).toBe(false);
      expect(filterNamesCurrentUser([['status', '=', 'open']], USER)).toBe(false);
      expect(filterNamesCurrentUser([['owner', '=', '']], '')).toBe(false);
      expect(filterNamesCurrentUser(undefined, USER)).toBe(false);
      expect(filterNamesCurrentUser([['note', '=', 'user-{current_user_id}']], USER)).toBe(false);
    });
  });
});

// ── ListView.emptyStateFilteredCopy ──────────────────────────────────────────

/**
 * objectui#4155 — a list emptied BY ITS OWN FILTER must not render the
 * first-run copy.
 *
 * The empty state already distinguished "filtered to empty" from "truly
 * empty", but it only counted SESSION filters: the search box, the user-filter
 * chips, and the filter panel's own conditions. The view's declared `filter`
 * was not counted, so a view returning nothing precisely because it is
 * filtered — `status not_in [archived, deleted]`, or a stale stored condition
 * — told the user "Nothing here yet / Create your first record" over an object
 * full of records.
 *
 * That is the misleading half of this issue: it reads as data loss or a
 * permission problem and sends triage away from the view layer. The copy is
 * the diagnosis the user gets, so the two cases must not share one string.
 *
 * SUITE DIRECTION, predicted before running: `a view filtered to empty says so`
 * is RED against `origin/main` (which renders the first-run copy) and green
 * after; the other two are green in both worlds — they pin that the fix does
 * not swallow the genuine first-run case or the author's own override.
 *
 * objectui#11687 — the second half: a view filter is not the USER's filter.
 * The "your current filters or search" message is said only when the user
 * applied one (search, user-filter chips, filter panel); a view emptied by its
 * own declared filter alone gets its own message (`list.viewFilterNoMatchesMessage`).
 * Measured on the console: Webhooks' Active view, zero rows, nothing applied.
 */
describe('ListView.emptyStateFilteredCopy', () => {
  restoreAfterBlock();

  /** A data source that answers every query with zero rows. */
  function emptyDataSource() {
    return {
      find: vi.fn().mockResolvedValue([]),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };
  }

  async function emptyState(
    schema: ListViewSchema,
    session: Pick<React.ComponentProps<typeof ListView>, 'initialFilters' | 'initialSearchTerm'> = {},
    wrapper?: React.ComponentType<{ children: React.ReactNode }>,
  ): Promise<HTMLElement> {
    const ds = emptyDataSource();
    const { container } = render(
      <SchemaRendererProvider dataSource={ds as any}>
        <ListView schema={schema} dataSource={ds as any} {...session} />
      </SchemaRendererProvider>,
      { wrapper },
    );
    await waitFor(() => {
      expect(container.querySelector('[data-testid="empty-state"]')).not.toBeNull();
    });
    return container.querySelector('[data-testid="empty-state"]') as HTMLElement;
  }

  const BASE: ListViewSchema = {
    type: 'list-view',
    objectName: 'work_order',
    fields: ['name'],
  };

  /**
   * A `list-view` node as an AUTHOR writes it, before `normalizeListViewSchema`
   * folds the legacy vocabulary onto the spec's (#2890).
   *
   * `ListViewSchema` describes the CANONICAL surface, so it types `filter` as the
   * spec's `ViewFilterRule[]` (`{ field, operator, value }` objects). What
   * objectui actually stores and passes to `$filter` is an ObjectQL FilterNode
   * array — `[['status', 'not_in', ['archived']]]`, the form used below and the
   * form the issue's repro carries. That divergence is stated outright in the
   * normalizer's own contract note ("the spec types `filter` as `ViewFilterRule[]`
   * … so objectui's field is typed from the spec but used as something else …
   * That mismatch is real and out of scope here"), and it is the reason these
   * fixtures cannot be re-spelled into the declared shape: re-spelling them would
   * stop testing the filter form the renderer actually receives.
   *
   * So the assertion is deliberately made about pre-normalization input, and the
   * cast says exactly that rather than widening `ListViewSchema` to admit both —
   * widening is what would re-fork the vocabulary #2890 unified. The legacy input
   * vocabulary has no declared type of its own today; filed as #4337.
   */
  const authored = (node: Record<string, unknown>): ListViewSchema =>
    node as unknown as ListViewSchema;

  describe('ListView empty state — a filtered view says it is filtered (#4155)', () => {
    it('a view filtered to empty says "no matching records", not "nothing here yet"', async () => {
      const panel = await emptyState(
        authored({
          ...BASE,
          // The source-declared filter from the issue's repro.
          filter: [['status', 'not_in', ['archived', 'deleted']]],
        }),
      );

      expect(panel.textContent).toMatch(/No matching records/i);
      expect(panel.textContent).not.toMatch(/Nothing here yet/i);
      expect(panel.textContent).not.toMatch(/Create your first record/i);
    });

    // objectui#11687 — the Webhooks "Active" view: its own filter, zero rows,
    // and no filter or search from the user.
    it('a view filtered to empty names the VIEW\'s filter, not "your current filters or search"', async () => {
      const panel = await emptyState(
        authored({ ...BASE, filter: [{ field: 'active', operator: 'equals', value: true }] }),
      );

      expect(panel.textContent).toContain('No records match this view’s filter.');
      expect(panel.textContent).not.toMatch(/your current filters or search/i);
      expect(panel.textContent).not.toMatch(/Create your first record/i);
    });

    it('a search the user typed still gets the "your current filters or search" copy', async () => {
      const panel = await emptyState(BASE, { initialSearchTerm: 'zzz' });

      expect(panel.textContent).toMatch(/No matching records/i);
      expect(panel.textContent).toMatch(/your current filters or search/i);
    });

    it('a filter the user applied over a filtered view is the user\'s, and says so', async () => {
      const panel = await emptyState(
        authored({ ...BASE, filter: [['status', 'not_in', ['archived']]] }),
        {
          initialFilters: {
            id: 'root',
            logic: 'and',
            conditions: [{ id: 'c1', field: 'name', operator: 'contains', value: 'zzz' }],
          } as never,
        },
      );

      expect(panel.textContent).toMatch(/your current filters or search/i);
      expect(panel.textContent).not.toContain('No records match this view’s filter.');
    });

    it('a genuinely unfiltered empty list still invites the user to create', async () => {
      const panel = await emptyState(BASE);

      expect(panel.textContent).toMatch(/Nothing here yet/i);
      expect(panel.textContent).not.toMatch(/No matching records/i);
    });

    it('an empty filter array is not "filtered" — it imposes nothing', async () => {
      const panel = await emptyState({ ...BASE, filter: [] } as ListViewSchema);

      expect(panel.textContent).toMatch(/Nothing here yet/i);
    });

    it("the author's own emptyState copy still wins over both", async () => {
      const panel = await emptyState(
        authored({
          ...BASE,
          filter: [['status', 'not_in', ['archived']]],
          emptyState: { title: 'No open work orders', message: 'Dispatch one to get started.' },
        }),
      );

      expect(panel.textContent).toMatch(/No open work orders/);
      expect(panel.textContent).not.toMatch(/No matching records/i);
    });
  });

  // objectstack#44879 — the declared text is about a list that is empty without
  // the reader's query. A reader who mistyped a search in an approvals list was
  // told that nothing waits for them, while something did.
  //
  // RED before the fix: every row that applies a reader's query. GREEN in both
  // worlds: the two that apply none, which pin that the declared text is kept.
  describe('ListView empty state — the declared text is not said over the reader\'s own query (objectstack#44879)', () => {
    const TITLE = 'Nothing waiting for your approval here';
    const MESSAGE = 'A request appears here once it is sent to you.';
    const DECLARED = authored({
      ...BASE,
      emptyState: {
        title: TITLE,
        message: MESSAGE,
        icon: 'package',
        link: { label: 'How approvals work', url: '/docs/approvals' },
      },
    });
    const SEARCH = { initialSearchTerm: 'zzz' };
    const READER_FILTER = {
      initialFilters: {
        id: 'root',
        logic: 'and',
        conditions: [{ id: 'c1', field: 'name', operator: 'contains', value: 'zzz' }],
      } as never,
    };
    const titleOf = (panel: HTMLElement) => panel.querySelector('h3')?.textContent;
    const messageOf = (panel: HTMLElement) => panel.querySelector('p')?.textContent;
    const NO_MATCHES = LIST_DEFAULT_TRANSLATIONS['list.noMatches'];
    const NO_MATCHES_MESSAGE = LIST_DEFAULT_TRANSLATIONS['list.noMatchesMessage'];

    /** The markup once the glyph, which may load after the first paint, has drawn. */
    async function drawn(panel: HTMLElement): Promise<string> {
      await waitFor(() => expect(panel.querySelector('svg')?.childElementCount ?? 0).toBeGreaterThan(0));
      return panel.outerHTML;
    }

    it.each([
      ['search', SEARCH, 'empty-state-clear-search'],
      ['filter', READER_FILTER, 'empty-state-clear-filters'],
    ])('the reader\'s %s: the platform\'s "no matches" words and the way out', async (_kind, session, clear) => {
      const panel = await emptyState(DECLARED, session);

      expect(titleOf(panel)).toBe(NO_MATCHES);
      expect(messageOf(panel)).toBe(NO_MATCHES_MESSAGE);
      expect(panel.querySelector(`[data-testid="${clear}"]`)).not.toBeNull();
    });

    it('under a search the whole face, icon and link included, is the one an undeclared list draws', async () => {
      const declared = await drawn(await emptyState(DECLARED, SEARCH));
      cleanup();
      const undeclared = await drawn(await emptyState(BASE, SEARCH));

      expect(declared).toBe(undeclared);
      expect(declared).not.toContain('How approvals work');
    });

    it('the view\'s own filter is not the reader\'s: the declared text is drawn', async () => {
      const panel = await emptyState(authored({ ...DECLARED, filter: [['status', '=', 'pending']] }));

      expect(titleOf(panel)).toBe(TITLE);
      expect(messageOf(panel)).toBe(MESSAGE);
    });

    it('no query at all: the declared text and its link are drawn', async () => {
      const panel = await emptyState(DECLARED);

      expect(titleOf(panel)).toBe(TITLE);
      expect(messageOf(panel)).toBe(MESSAGE);
      expect(panel.textContent).toContain('How approvals work');
    });

    it('a locale map as the declared text: its entry without a query, the platform\'s words under a search', async () => {
      const mapped = authored({
        ...BASE,
        emptyState: {
          title: { en: TITLE, 'zh-CN': '这里没有待你审批的内容' },
          message: { en: MESSAGE, 'zh-CN': '有人提交给你后会显示在这里。' },
        },
      });
      const zh = ({ children }: { children: React.ReactNode }) => (
        <LocalizationProvider value={{ locale: 'zh-CN' }}>{children}</LocalizationProvider>
      );

      const plain = await emptyState(mapped, {}, zh);
      expect(titleOf(plain)).toBe('这里没有待你审批的内容');
      expect(messageOf(plain)).toBe('有人提交给你后会显示在这里。');
      cleanup();

      const searched = await emptyState(mapped, SEARCH, zh);
      expect(titleOf(searched)).toBe(NO_MATCHES);
      expect(messageOf(searched)).toBe(NO_MATCHES_MESSAGE);
    });

    // What the view turns on by itself is the view, not the reader. RED before
    // `hasUserQuery` compared the chips and the panel rows with the view's own:
    // every untouched row, and the one that returns to the default tab. GREEN
    // in both worlds: the reader's added chip value and changed saved row.
    describe('what the view itself turns on is not the reader\'s query', () => {
      const FIELD = {
        field: 'status',
        options: [{ label: 'Pending', value: 'pending' }, { label: 'Done', value: 'done' }],
      };
      const chips = (element: 'dropdown' | 'toggle', defaultValues?: string[]) => ({
        userFilters: { element, fields: [{ ...FIELD, ...(defaultValues ? { defaultValues } : {}) }] },
      });
      const TABS = {
        userFilters: {
          element: 'tabs',
          tabs: [
            { name: 'pending', label: 'Pending', isDefault: true, filter: [{ field: 'status', operator: 'equals', value: 'pending' }] },
            { name: 'done', label: 'Done', filter: [{ field: 'status', operator: 'equals', value: 'done' }] },
          ],
        },
      };
      const FIRST_TAB = { userFilters: { ...TABS.userFilters, showAllRecords: false, tabs: TABS.userFilters.tabs.map(({ isDefault: _, ...tab }) => tab) } };
      const rows = (value: string) => ({
        id: 'root',
        logic: 'and',
        conditions: [{ id: `row-${value}`, field: 'status', operator: 'equals', value }],
      }) as never;
      /** A saved view as the console hands it: its rows in the panel, and named as the view's own. */
      const SAVED = { initialFilters: rows('pending'), viewDefaults: { filters: rows('pending') } };

      /**
       * The empty state once the list has ASKED with `value`: the chip bar
       * reports its defaults after the first paint, so an earlier reading would
       * judge a list no filter had reached yet.
       */
      async function settled(node: Record<string, unknown>, value: string, props: Partial<ListViewProps> = {}) {
        const ds = emptyDataSource();
        const { container } = render(
          <SchemaRendererProvider dataSource={ds as any}>
            <ListView schema={authored(node)} dataSource={ds as any} {...props} />
          </SchemaRendererProvider>,
        );
        const asked = async (wanted: string) => {
          await waitFor(() => {
            expect(JSON.stringify(ds.find.mock.calls.at(-1))).toContain(wanted);
            expect(container.querySelector('[data-testid="empty-state"]')).not.toBeNull();
          });
          return container.querySelector('[data-testid="empty-state"]') as HTMLElement;
        };
        return { panel: await asked(value), asked, container };
      }

      it.each<[string, Record<string, unknown>, Partial<ListViewProps>]>([
        ['a default dropdown chip', chips('dropdown', ['pending']), {}],
        ['a default toggle', chips('toggle', ['pending']), {}],
        ['a default tab', TABS, {}],
        ['the first tab, where no tab lists all records', FIRST_TAB, {}],
        ['a saved view\'s own filter rows', {}, SAVED],
      ])('%s, untouched: the declared text', async (_kind, node, props) => {
        const { panel } = await settled({ ...DECLARED, ...node }, 'pending', props);

        expect(titleOf(panel)).toBe(TITLE);
        expect(messageOf(panel)).toBe(MESSAGE);
        expect(panel.textContent).toContain('How approvals work');
      });

      it.each<[string, Record<string, unknown>, Partial<ListViewProps>]>([
        ['a default tab', TABS, {}],
        ['a saved view\'s own filter rows', {}, SAVED],
      ])('%s on a list that declares no text names the view\'s filter, not the reader\'s and not a first record', async (_kind, node, props) => {
        const { panel } = await settled({ ...BASE, ...node }, 'pending', props);

        expect(titleOf(panel)).toBe(NO_MATCHES);
        expect(messageOf(panel)).toBe(LIST_DEFAULT_TRANSLATIONS['list.viewFilterNoMatchesMessage']);
      });

      it('the reader adds a value to the default chip: the platform\'s words', async () => {
        const { asked, container } = await settled({ ...DECLARED, ...chips('dropdown', ['pending']) }, 'pending');
        fireEvent.click(container.querySelector('[data-testid="filter-badge-status"]')!);
        fireEvent.click((await screen.findByTestId('filter-options-status')).querySelectorAll('input')[1]);

        const panel = await asked('done');
        expect(titleOf(panel)).toBe(NO_MATCHES);
        expect(messageOf(panel)).toBe(NO_MATCHES_MESSAGE);
        expect(panel.querySelector('[data-testid="empty-state-clear-filters"]')).not.toBeNull();
      });

      it('the reader moves to another tab: the platform\'s words, and the declared text again on the default one', async () => {
        const { asked } = await settled({ ...DECLARED, ...TABS }, 'pending');
        fireEvent.click(screen.getByTestId('filter-tab-done'));

        const moved = await asked('done');
        expect(titleOf(moved)).toBe(NO_MATCHES);
        expect(messageOf(moved)).toBe(NO_MATCHES_MESSAGE);

        fireEvent.click(screen.getByTestId('filter-tab-pending'));
        expect(titleOf(await asked('pending'))).toBe(TITLE);
      });

      it('the panel holds other rows than the saved view: the platform\'s words', async () => {
        const { panel } = await settled(DECLARED, 'done', { ...SAVED, initialFilters: rows('done') });

        expect(titleOf(panel)).toBe(NO_MATCHES);
        expect(messageOf(panel)).toBe(NO_MATCHES_MESSAGE);
      });
    });
  });
});

// ── ListView.emptyVsErrorRole-7132 ──────────────────────────────────────────────

/**
 * objectui#7132 — a list that is EMPTY and a list that FAILED TO LOAD must not
 * be the same node shape.
 *
 * Measured on `origin/main` by rendering both branches: each one is a
 * `data-slot="data-empty-state"` div with **no `role` at all**. A 403 telling
 * the user "You don't have access" and a young object telling them "Nothing
 * here yet" were structurally indistinguishable — the precise failure the
 * #7063 / #7064 rulings put first, and the reason `ListView` was the
 * "unmeasured" row on #7132's own table.
 *
 * Two things are pinned here because they are separable and either can regress
 * alone: the empty branch takes the platform default (#7132), and the error
 * branch declares `alert` at its own call site so no default can mislabel a
 * failure as a status.
 *
 * ⚠️ Since objectui#7143 the error branch is a `DataErrorState`, not a borrowed
 * `DataEmptyState` — the migration this suite's original prose said had not
 * happened yet. That does NOT retire either arm: `role="alert"` is still typed
 * at the call site rather than inherited, which is what keeps this suite a pin
 * on the CALL SITE and not on whichever primitive it currently draws with.
 * Component identity is pinned separately, in `ListView.errorStateComponent-7143`.
 *
 * SUITE DIRECTION, predicted before running (against #7132's base): the EMPTY
 * arm is red against `origin/main`; the ERROR arm is green in both worlds, and
 * is here as the negative control that keeps a suite collapsed to "no tests"
 * from reading as the fix.
 */
describe('ListView.emptyVsErrorRole-7132', () => {
  restoreAfterBlock();

  const schema: ListViewSchema = {
    type: 'list-view',
    objectName: 'work_order',
    fields: ['name'],
  };

  function renderWith(find: () => Promise<unknown>) {
    const ds = {
      find: vi.fn().mockImplementation(find),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };
    return render(
      <SchemaRendererProvider dataSource={ds as any}>
        <ListView schema={schema} dataSource={ds as any} />
      </SchemaRendererProvider>,
    );
  }

  async function panel(container: HTMLElement, testId: string): Promise<HTMLElement> {
    await waitFor(() => {
      expect(container.querySelector(`[data-testid="${testId}"]`)).not.toBeNull();
    });
    return container.querySelector(`[data-testid="${testId}"]`) as HTMLElement;
  }

  describe('ListView — an empty list is not a failed list (#7132)', () => {
    it('EMPTY: the empty state is announced as role="status"', async () => {
      const { container } = renderWith(() => Promise.resolve([]));
      const box = await panel(container, 'empty-state');
      expect(box.getAttribute('role')).toBe('status');
      // Guard against the arm passing over a collapsed render: the empty copy
      // must actually be present in the box being measured.
      expect(box.textContent).toMatch(/nothing here yet/i);
    });

    it('ERROR: the load-failure panel is announced as role="alert"', async () => {
      const { container } = renderWith(() =>
        Promise.reject(Object.assign(new Error('Forbidden'), { httpStatus: 403 })),
      );
      const box = await panel(container, 'list-error-state');
      expect(box.getAttribute('role')).toBe('alert');
      expect(box.getAttribute('data-error-kind')).toBe('forbidden');
    });

    it('the two branches carry DIFFERENT roles, by exact value', async () => {
      const { container: emptyC } = renderWith(() => Promise.resolve([]));
      const emptyRole = (await panel(emptyC, 'empty-state')).getAttribute('role');
      const { container: errC } = renderWith(() =>
        Promise.reject(Object.assign(new Error('Forbidden'), { httpStatus: 403 })),
      );
      const errorRole = (await panel(errC, 'list-error-state')).getAttribute('role');
      // Asserted by exact value, not by inequality: on `origin/main` the roles
      // were `null` and `null`, but a partial fix leaving the empty branch at
      // `null` would still satisfy `null !== 'alert'` and pass a mere-difference
      // assertion. Both values must be named for this arm to be able to fail.
      expect(emptyRole).toBe('status');
      expect(errorRole).toBe('alert');
    });
  });
});

// ── ListView.errorStateComponent-7143 ───────────────────────────────────────────

/**
 * objectui#7143 — the load-failure panel is rendered by `DataErrorState`.
 *
 * `ListView` drew its load FAILURE with `DataEmptyState`, the component named
 * for the *empty* case, passing it a destructive icon, error copy and a retry
 * control — while `DataErrorState`, in the same file with the same layout and
 * `role="alert"` already declared, had no consumer anywhere in the repo. The
 * maintainer ruling of 2026-09-01 approved the migration and excluded the
 * alternative (a comment recording that one component does the other's job).
 *
 * WHAT IS PINNED HERE, and why each half can regress alone:
 *
 *  1. COMPONENT IDENTITY — the panel's `data-slot` is `data-error-state`. This
 *     is the whole of the rendered delta and the only arm red on `origin/main`.
 *  2. EVERYTHING ELSE IS UNCHANGED — `role="alert"`, `data-testid`,
 *     `data-error-kind`, the per-kind glyph, the stripped icon wrapper, the copy
 *     and the retry button all survive the swap. These arms are green in both
 *     worlds on purpose: a migration that "passes" by dropping the panel's
 *     affordances is the failure mode a bare identity assertion cannot see.
 *  3. THE CONTROL — the genuine empty branch is STILL `DataEmptyState` with
 *     `role="status"`. Without it, a change that swapped both panels (or the
 *     wrong one) reads as a pass.
 *
 * SUITE DIRECTION, MEASURED by reverting both source files to the base commit
 * and re-running: RED against `origin/main` are the two arms that read the
 * panel's `data-slot` (it is `data-empty-state` there) and the glyph arm, which
 * selects the icon wrapper by a `data-slot` that only exists after this change.
 * GREEN in both worlds are the role/test-id arm, the retry arm, and the
 * empty-branch control — the affordances a migration must carry over, which a
 * bare identity assertion cannot see going missing.
 */
describe('ListView.errorStateComponent-7143', () => {
  restoreAfterBlock();

  const schema: ListViewSchema = {
    type: 'list-view',
    objectName: 'account',
    fields: ['name'],
  };

  function renderWith(find: () => Promise<unknown>) {
    const ds = {
      find: vi.fn().mockImplementation(find),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };
    return render(
      <SchemaRendererProvider dataSource={ds as any}>
        <ListView schema={schema} dataSource={ds as any} />
      </SchemaRendererProvider>,
    );
  }

  const failing = (error: unknown) => renderWith(() => Promise.reject(error));
  const forbidden = () => Object.assign(new Error('Forbidden'), { httpStatus: 403 });

  async function panel(container: HTMLElement, testId: string): Promise<HTMLElement> {
    await waitFor(() => {
      expect(container.querySelector(`[data-testid="${testId}"]`)).not.toBeNull();
    });
    return container.querySelector(`[data-testid="${testId}"]`) as HTMLElement;
  }

  describe('ListView — the load failure is a DataErrorState (#7143)', () => {
    it('IDENTITY: the panel is data-slot="data-error-state"', async () => {
      const { container } = failing(forbidden());
      const box = await panel(container, 'list-error-state');
      expect(box.getAttribute('data-slot')).toBe('data-error-state');
      // Named in both directions: the component it used to borrow must be gone
      // from this node, not merely joined by a second slot value.
      expect(box.getAttribute('data-slot')).not.toBe('data-empty-state');
    });

    it('UNCHANGED: role, test id and error kind survive the swap', async () => {
      const { container } = failing(forbidden());
      const box = await panel(container, 'list-error-state');
      expect(box.getAttribute('role')).toBe('alert');
      expect(box.getAttribute('data-error-kind')).toBe('forbidden');
      expect(box.textContent).toMatch(/permission|access/i);
    });

    it('UNCHANGED: the per-kind glyph still reaches the panel, in a stripped wrapper', async () => {
      // The reason `DataErrorState` needed props at all: this panel draws an
      // outage differently from a denial, and it removes the primitive's box.
      const { container } = failing(new TypeError('Failed to fetch'));
      const box = await panel(container, 'list-error-state');
      const icon = box.querySelector('[data-slot="data-error-state-icon"]');
      expect(icon).not.toBeNull();
      expect(icon!.querySelector('svg')).not.toBeNull();
      // `iconWrapperClassName` REPLACES rather than merges, so the destructive
      // square the primitive draws by default must not have survived.
      expect(icon!.className).toBe('mb-3');
    });

    it('UNCHANGED: the retry button is still rendered inside the panel', async () => {
      const { container } = failing(Object.assign(new Error('Internal error'), { httpStatus: 500 }));
      const box = await panel(container, 'list-error-state');
      const retry = box.querySelector('[data-testid="list-error-retry"]');
      expect(retry).not.toBeNull();
      expect(retry!.textContent).toMatch(/retry/i);
    });

    it('UNCHANGED: an enable-block denial still offers no retry', async () => {
      const err = Object.assign(new Error('Object API is disabled'), {
        httpStatus: 404,
        code: 'OBJECT_API_DISABLED',
      });
      const { container } = failing(err);
      const box = await panel(container, 'list-error-state');
      expect(box.querySelector('[data-testid="list-error-retry"]')).toBeNull();
      // The panel itself is still there — "no retry" must not be reached by
      // rendering nothing at all.
      expect(box.getAttribute('data-slot')).toBe('data-error-state');
    });

    it('CONTROL: the genuine empty branch is still a DataEmptyState with role="status"', async () => {
      const { container } = renderWith(() => Promise.resolve([]));
      const box = await panel(container, 'empty-state');
      expect(box.getAttribute('data-slot')).toBe('data-empty-state');
      expect(box.getAttribute('role')).toBe('status');
    });
  });
});

// ── ListView.forbiddenNoRetry ───────────────────────────────────────────────────

/**
 * A permission refusal (403) on a list read offers no Retry: the grant is one
 * only an administrator can give, so a retry re-reaches the same refusal. A
 * transient failure (5xx, network) keeps the Retry.
 */
describe('ListView.forbiddenNoRetry', () => {
  restoreAfterBlock();

  const schema: ListViewSchema = {
    type: 'list-view',
    objectName: 'invoice',
    fields: ['name'],
  };

  function renderFailing(error: unknown) {
    const ds = {
      find: vi.fn().mockRejectedValue(error),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };
    return render(
      <SchemaRendererProvider dataSource={ds as any}>
        <ListView schema={schema} dataSource={ds as any} />
      </SchemaRendererProvider>,
    );
  }

  async function errorState(container: HTMLElement): Promise<HTMLElement> {
    await waitFor(() => {
      expect(container.querySelector('[data-testid="list-error-state"]')).not.toBeNull();
    });
    return container.querySelector('[data-testid="list-error-state"]') as HTMLElement;
  }

  describe('ListView — a permission refusal offers no Retry', () => {
    it('a 403 draws the no-access panel without Retry', async () => {
      const err = Object.assign(new Error('Forbidden'), { httpStatus: 403, code: 'PERMISSION_DENIED' });
      const { container } = renderFailing(err);
      const panel = await errorState(container);
      expect(panel.getAttribute('data-error-kind')).toBe('forbidden');
      expect(panel.querySelector('[data-testid="list-error-retry"]')).toBeNull();
      // "No Retry" is not reached by drawing nothing: the panel still says why.
      expect(panel.textContent).toMatch(/permission/i);
    });

    it('CONTROL: a 500 still draws Retry', async () => {
      const err = Object.assign(new Error('Internal error'), { httpStatus: 500 });
      const { container } = renderFailing(err);
      const panel = await errorState(container);
      expect(panel.getAttribute('data-error-kind')).toBe('network');
      expect(panel.querySelector('[data-testid="list-error-retry"]')).not.toBeNull();
    });

    it('CONTROL: a network failure still draws Retry', async () => {
      const { container } = renderFailing(new TypeError('Failed to fetch'));
      const panel = await errorState(container);
      expect(panel.querySelector('[data-testid="list-error-retry"]')).not.toBeNull();
    });
  });
});

// ── ListView.galleryBlockCanonical-6152 ─────────────────────────────────────────

/**
 * objectui#6152 round 12 — the gallery capability gate asked the `options` bag
 * for the LEGACY cover spelling only.
 *
 * `availableViews` resolved gallery from three rungs: `schema.gallery`'s two
 * spellings, and `schema.options.gallery.imageField`. There was no canonical
 * rung for the bag, so a bag binding its cover under the spec's `coverField`
 * rendered a gallery (`ObjectGallery` reads the nested `coverField` first) that
 * the switcher never offered. The same shape as objectui#8193 for kanban.
 *
 * It became reachable in the same round: app-shell's `galleryViewOptions` now
 * writes `coverField` alone (the legacy `imageField` is refused by name in the
 * bag `@object-ui/types` judges). Measured before the rung existed, on
 * objectui#6152 (report 6070437445): a `{ coverField }` bag was not offered, the
 * `{ imageField, coverField }` bag was, and a top-level `gallery.coverField` was.
 *
 * ⛔ NO ALIAS READ WAS REMOVED by round 12. Stored metadata written before the
 * view write door judged the bag may still carry `imageField`, and the readers'
 * retirement was its own round: objectui#6152 round 14 removed the alias rungs,
 * and the legacy-bag CONTROL below was re-judged into a refusal arm then.
 *
 * objectstack#25923 retired the bag: a stored `options.gallery` is folded onto
 * the view's `gallery` block by the server before the row is served, and the
 * gate reads the block alone. So the arms below are the same bindings written
 * where they live now, the top-level `gallery` block (renamed from
 * `ListView.galleryOptionsBagCanonical-6152`), plus one arm pinning that a bag
 * no longer resolves the capability.
 *
 * Both directions are pinned: the canonical arms answer YES, and the arms at
 * the bottom answer NO for a block with no cover binding, so the rung cannot
 * degrade into "offer the gallery whenever it is whitelisted".
 */
describe('ListView.galleryBlockCanonical-6152', () => {
  restoreAfterBlock();

  /** objectui#12423 — Display is the toolbar default; this file drives the WIDE form's buttons. */
  const WIDE_TOOLBAR = { compactToolbar: false } as const;

  const makeDataSource = () => ({
    find: vi.fn().mockResolvedValue([]),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn().mockResolvedValue({ name: 'deal', fields: {} }),
  });

  // `viewType: 'grid'` on purpose: the gate's "always allow switching back to the
  // schema's own viewType" rung would otherwise resolve gallery for a reason that
  // has nothing to do with the binding under test.
  const BASE = {
    type: 'list-view',
    objectName: 'deal',
    viewType: 'grid',
    columns: ['name'],
  } as const;

  const renderSwitcher = (view: Record<string, unknown>) => {
    const dataSource = makeDataSource() as any;
    render(
      <SchemaRendererProvider dataSource={dataSource}>
        {/* `as never`: some arms carry the legacy `imageField`, which the typed
            block refuses by name, or the retired `options` bag; this file pins
            how the gate answers for them. */}
        <ListView schema={{ ...WIDE_TOOLBAR, ...BASE, ...view } as never} dataSource={dataSource} showViewSwitcher />
      </SchemaRendererProvider>,
    );
    const trigger = screen.queryByTestId('view-switcher-dropdown');
    if (trigger) fireEvent.click(trigger);
  };

  /** Mirrors the helper in `ListView.kanbanBlockCanonical-8193.test.tsx`. */
  const queryViewOption = (name: string) =>
    screen.queryByRole('tab', { name }) ?? screen.queryByRole('button', { name });

  /** Is `gallery` offered for a view whitelisting exactly `['grid', 'gallery']`? */
  const galleryOffered = (view: Record<string, unknown>) => {
    renderSwitcher({ appearance: { allowedVisualizations: ['grid', 'gallery'] }, ...view });
    return Boolean(queryViewOption('Gallery'));
  };

  describe('the capability gate resolves gallery from the CANONICAL key of the `gallery` block (objectui#6152 round 12, objectstack#25923)', () => {
    // THE DISCRIMINATING ARM of round 12, written where the binding lives now.
    it('offers Gallery for `gallery.coverField`', () => {
      expect(galleryOffered({ gallery: { coverField: 'logo' } })).toBe(true);
    });

    it('offers Gallery for the block app-shell\'s ObjectView now writes', () => {
      // ⛔ One `galleryOffered` per test: it renders into the shared screen.
      expect(galleryOffered({ gallery: { coverField: 'logo', titleField: 'name' } })).toBe(true);
    });

    it('does NOT offer Gallery for the retired LEGACY `gallery.imageField` (objectui#6152 round 14)', () => {
      // Round 12's CONTROL here proved its change ADDED a rung. Round 14 retired
      // the alias rung itself: a stored `imageField` binds no cover, so the gate
      // must not offer a gallery for it.
      expect(galleryOffered({ gallery: { imageField: 'logo' } })).toBe(false);
    });

    it('RETIRED (objectstack#25923): does NOT offer Gallery for a cover bound in the legacy `options.gallery` bag', () => {
      // The bag was this file's subject. It is folded onto `gallery` before a
      // stored row is served, so one that still reaches the gate binds nothing.
      expect(galleryOffered({ options: { gallery: { coverField: 'logo' } } })).toBe(false);
    });

    // THE OTHER HALF.
    it('does NOT offer Gallery with no gallery block anywhere', () => {
      expect(galleryOffered({})).toBe(false);
    });

    it('does NOT offer Gallery for a gallery block carrying no cover binding', () => {
      expect(galleryOffered({ gallery: { titleField: 'name' } })).toBe(false);
    });

    it('does NOT offer Gallery for an empty gallery block', () => {
      expect(galleryOffered({ gallery: {} })).toBe(false);
    });
  });
});

// ── ListView.mutationRefresh ────────────────────────────────────────────────────

/**
 * Regression: ListView must refetch on `dataSource.onMutation` events EVEN when
 * an external `refreshTrigger` is provided.
 *
 * Real-world symptom (framework app-showcase): inline-edit a grid cell, click
 * "全部保存" (Save All) — the write persisted but the list did not auto-refresh.
 * ObjectView drives the grid with `refreshTrigger`, which is bumped by
 * form-success / delete handlers but NOT by inline-edit saves (ObjectGrid
 * writes those straight through `dataSource.update`). The only signal for that
 * path is `onMutation`; ListView used to skip subscribing whenever a
 * refreshTrigger was present, so inline edits never repainted.
 */
describe('ListView.mutationRefresh', () => {
  restoreAfterBlock();

  beforeAll(() => {
    Object.defineProperty(window, 'localStorage', {
      value: (() => {
        let store: Record<string, string> = {};
        return {
          getItem: (k: string) => store[k] ?? null,
          setItem: (k: string, v: string) => { store[k] = v; },
          clear: () => { store = {}; },
          removeItem: (k: string) => { delete store[k]; },
        };
      })(),
      configurable: true,
    });
  });

  function makeDataSource() {
    let listeners: Array<(e: any) => void> = [];
    const find = vi.fn().mockResolvedValue({ data: [], total: 0 });
    return {
      find,
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      onMutation: (cb: (e: any) => void) => {
        listeners.push(cb);
        return () => { listeners = listeners.filter((l) => l !== cb); };
      },
      // test helper to fire an event
      __emit: (e: any) => listeners.forEach((l) => l(e)),
    } as any;
  }

  describe('ListView — refetch on onMutation with an external refreshTrigger', () => {
    it('refetches when the bound object is mutated even though refreshTrigger is set', async () => {
      const ds = makeDataSource();
      const schema: ListViewSchema = {
        type: 'list-view',
        objectName: 'showcase_project',
        // ObjectView always passes this for grid-driven views; it used to disable
        // the onMutation subscription.
        refreshTrigger: 0,
        fields: ['name'],
      } as any;

      render(
        <SchemaRendererProvider dataSource={ds}>
          <ListView schema={schema} dataSource={ds} />
        </SchemaRendererProvider>,
      );

      // Initial fetch(es) settle.
      await waitFor(() => expect(ds.find).toHaveBeenCalled());
      const callsBefore = ds.find.mock.calls.length;

      // Simulate an inline-edit save landing on the SAME object.
      ds.__emit({ type: 'update', resource: 'showcase_project', id: 'r1' });

      await waitFor(() => {
        expect(ds.find.mock.calls.length).toBeGreaterThan(callsBefore);
      });
    });

    it('ignores mutations on a different object', async () => {
      const ds = makeDataSource();
      const schema: ListViewSchema = {
        type: 'list-view',
        objectName: 'showcase_project',
        refreshTrigger: 0,
        fields: ['name'],
      } as any;

      render(
        <SchemaRendererProvider dataSource={ds}>
          <ListView schema={schema} dataSource={ds} />
        </SchemaRendererProvider>,
      );

      await waitFor(() => expect(ds.find).toHaveBeenCalled());
      const callsBefore = ds.find.mock.calls.length;

      ds.__emit({ type: 'update', resource: 'some_other_object', id: 'x' });

      // Give any (unwanted) refetch a chance to fire, then assert none did.
      await new Promise((r) => setTimeout(r, 50));
      expect(ds.find.mock.calls.length).toBe(callsBefore);
    });
  });
});

// ── ListView.onRowsChange-26679 ─────────────────────────────────────────────────

/**
 * objectstack#26679 — `ListView` reports the rows it shows (`onRowsChange`),
 * in the order it shows them, so the console's record drawer can step through
 * them with ↑ ↓ at its root.
 *
 * Answered where `onTotalChange` is: a paged grid that draws the rows it
 * fetched. A kind with no single row order (here a calendar) answers with no
 * rows, so a host never steps through a stale set.
 */
describe('ListView.onRowsChange-26679', () => {
  restoreAfterBlock();

  const OBJECT = 'crm_lead';
  const objectDef = {
    name: OBJECT,
    label: 'Lead',
    fields: {
      id: { name: 'id', type: 'text' },
      name: { name: 'name', type: 'text', label: 'Name' },
      status: {
        name: 'status', type: 'select', label: 'Status',
        options: [{ value: 'new', label: 'New' }, { value: 'won', label: 'Won' }],
      },
      created_at: { name: 'created_at', type: 'datetime', label: 'Created' },
    },
  };
  const ROWS = [
    { id: 'l_3', name: 'Mira Costa', status: 'new' },
    { id: 'l_1', name: 'Kai Watanabe', status: 'won' },
    { id: 'l_2', name: 'Lena Fischer', status: 'new' },
  ];

  const makeDataSource = () =>
    ({
      find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async (name: string) => (name === OBJECT ? objectDef : null)),
    }) as any;

  function mount(schemaExtra: Record<string, unknown>) {
    const dataSource = makeDataSource();
    const onRowsChange = vi.fn();
    render(
      <SchemaRendererProvider dataSource={dataSource}>
        <ListView
          schema={{ type: 'list-view', objectName: OBJECT, columns: ['name', 'status'], ...schemaExtra } as any}
          dataSource={dataSource}
          onRowsChange={onRowsChange}
        />
      </SchemaRendererProvider>,
    );
    return { dataSource, onRowsChange };
  }

  const lastIds = (fn: ReturnType<typeof vi.fn>) =>
    (fn.mock.calls.at(-1)?.[0] as Array<{ id: string }> | undefined)?.map((r) => r.id);

  afterEach(() => cleanup());

  describe('ListView onRowsChange (objectstack#26679)', () => {
    it('a paged grid reports the rows it shows, in their shown order', async () => {
      const { dataSource, onRowsChange } = mount({ viewType: 'grid' });
      await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
      await waitFor(() => expect(lastIds(onRowsChange)).toEqual(['l_3', 'l_1', 'l_2']));
    });

    // A board reports its rows lane by lane since objectstack#28461
    // (`ListView.rowGroups-28461.test.tsx`); a calendar still has no row order.
    it('control: a calendar has no single row order and reports no rows', async () => {
      const { dataSource, onRowsChange } = mount({
        viewType: 'calendar',
        options: { calendar: { startDateField: 'created_at' } },
      });
      await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
      await waitFor(() => expect(onRowsChange).toHaveBeenCalled());
      expect(onRowsChange.mock.calls.every(([rows, groups]) => rows.length === 0 && groups === undefined)).toBe(true);
    });
  });
});

// ── ListView.onFindParamsChange-36554 ───────────────────────────────────────────

/**
 * objectstack-ai/objectstack#36554 — `ListView` reports the query behind the
 * rows it shows (`onFindParamsChange`): the exact params of the read that
 * drew them, so a host can re-issue it past the page drawn (the dashboard
 * drill reads its whole result's ids with it). Answered where `onRowsChange`
 * answers with rows; a kind with no row sequence (a calendar) answers `null`.
 */
describe('ListView.onFindParamsChange-36554', () => {
  restoreAfterBlock();

  const OBJECT = 'crm_lead';
  const objectDef = {
    name: OBJECT,
    label: 'Lead',
    fields: {
      id: { name: 'id', type: 'text' },
      name: { name: 'name', type: 'text', label: 'Name' },
      status: {
        name: 'status', type: 'select', label: 'Status',
        options: [{ value: 'new', label: 'New' }, { value: 'won', label: 'Won' }],
      },
      created_at: { name: 'created_at', type: 'datetime', label: 'Created' },
    },
  };
  const ROWS = [
    { id: 'l_3', name: 'Mira Costa', status: 'new' },
    { id: 'l_1', name: 'Kai Watanabe', status: 'won' },
  ];

  function mount(schemaExtra: Record<string, unknown>) {
    const dataSource = {
      find: vi.fn(async () => ({ data: ROWS, total: 12 })),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async (name: string) => (name === OBJECT ? objectDef : null)),
    } as any;
    const onFindParamsChange = vi.fn();
    render(
      <SchemaRendererProvider dataSource={dataSource}>
        <ListView
          schema={{ type: 'list-view', objectName: OBJECT, columns: ['name', 'status'], ...schemaExtra } as any}
          dataSource={dataSource}
          onFindParamsChange={onFindParamsChange}
        />
      </SchemaRendererProvider>,
    );
    return { dataSource, onFindParamsChange };
  }

  afterEach(() => cleanup());

  it('a paged grid reports the params of the read that drew its rows', async () => {
    const { dataSource, onFindParamsChange } = mount({
      viewType: 'grid',
      filter: [['status', '=', 'new']],
      sort: [{ field: 'name', order: 'asc' }],
    });
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
    await waitFor(() => expect(onFindParamsChange.mock.calls.at(-1)?.[0]).toBeTruthy());
    expect(onFindParamsChange.mock.calls.at(-1)?.[0]).toEqual(dataSource.find.mock.calls.at(-1)?.[1]);
    expect(JSON.stringify(onFindParamsChange.mock.calls.at(-1)?.[0].$filter)).toContain('new');
  });

  it('control: a calendar has no row sequence and reports no query', async () => {
    const { dataSource, onFindParamsChange } = mount({
      viewType: 'calendar',
      options: { calendar: { startDateField: 'created_at' } },
    });
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
    await waitFor(() => expect(onFindParamsChange).toHaveBeenCalled());
    expect(onFindParamsChange.mock.calls.every(([params]) => params === null)).toBe(true);
  });
});

// ── ListView.onEffectiveFilterChange-39085 ───────────────────────────────────

/**
 * objectstack#39085 — the list tells its host the filter it applies, for the
 * list page's comments column: the saved view's filter AND the reader's
 * choices, exactly the `$filter` its own read sends, on a grid and on a board
 * alike (a board answers `onFindParamsChange` with `null`). The search box is
 * not in it. A filter the list cannot lower is reported as such, never as no
 * filter.
 */
describe('ListView.onEffectiveFilterChange-39085', () => {
  restoreAfterBlock();

  const OBJECT = 'crm_lead';
  const objectDef = {
    name: OBJECT,
    label: 'Lead',
    fields: {
      id: { name: 'id', type: 'text' },
      name: { name: 'name', type: 'text', label: 'Name' },
      status: {
        name: 'status', type: 'select', label: 'Status',
        options: [{ value: 'new', label: 'New' }, { value: 'won', label: 'Won' }],
      },
    },
  };
  const ROWS = [
    { id: 'l_3', name: 'Mira Costa', status: 'new' },
    { id: 'l_1', name: 'Kai Watanabe', status: 'won' },
  ];

  function mount(schemaExtra: Record<string, unknown>, props: Record<string, unknown> = {}) {
    const dataSource = {
      find: vi.fn(async () => ({ data: ROWS, total: 2 })),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async (name: string) => (name === OBJECT ? objectDef : null)),
    } as any;
    const onEffectiveFilterChange = vi.fn();
    render(
      <SchemaRendererProvider dataSource={dataSource}>
        <ListView
          schema={{ type: 'list-view', objectName: OBJECT, columns: ['name', 'status'], ...schemaExtra } as any}
          dataSource={dataSource}
          onEffectiveFilterChange={onEffectiveFilterChange}
          {...props}
        />
      </SchemaRendererProvider>,
    );
    return { dataSource, onEffectiveFilterChange };
  }

  afterEach(() => cleanup());

  it('a grid reports the $filter its own read sends, once', async () => {
    const { dataSource, onEffectiveFilterChange } = mount({ viewType: 'grid', filter: [['status', '=', 'new']] });
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
    await waitFor(() => expect(onEffectiveFilterChange).toHaveBeenCalled());
    const report = onEffectiveFilterChange.mock.calls.at(-1)?.[0];
    expect(report.kind).toBe('filter');
    expect(report.filter).toEqual(dataSource.find.mock.calls.at(-1)?.[1].$filter);
    expect(JSON.stringify(report.filter)).toContain('new');
    // A re-render with an equal filter is no change.
    expect(onEffectiveFilterChange).toHaveBeenCalledTimes(1);
  });

  it('a board reports its filter too', async () => {
    const { onEffectiveFilterChange } = mount({
      viewType: 'kanban',
      filter: [['status', '=', 'won']],
      options: { kanban: { groupBy: 'status' } },
    });
    await waitFor(() => expect(onEffectiveFilterChange).toHaveBeenCalled());
    const report = onEffectiveFilterChange.mock.calls.at(-1)?.[0];
    expect(report.kind).toBe('filter');
    expect(JSON.stringify(report.filter)).toContain('won');
  });

  it('leaves the search term out', async () => {
    const { dataSource, onEffectiveFilterChange } = mount(
      { viewType: 'grid', filter: [['status', '=', 'new']] },
      { initialSearchTerm: 'Mira' },
    );
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
    await waitFor(() => expect(onEffectiveFilterChange).toHaveBeenCalled());
    const report = onEffectiveFilterChange.mock.calls.at(-1)?.[0];
    expect(report.kind).toBe('filter');
    expect(JSON.stringify(report.filter)).toContain('new');
    expect(JSON.stringify(report.filter)).not.toContain('Mira');
  });

  it('reports a filter it cannot lower as unlowerable, never as no filter', async () => {
    const { onEffectiveFilterChange } = mount({ viewType: 'grid', filter: { name: { $regex: '^A' } } });
    await waitFor(() => expect(onEffectiveFilterChange).toHaveBeenCalled());
    expect(onEffectiveFilterChange.mock.calls.map(([report]) => report)).toEqual([{ kind: 'unlowerable' }]);
  });
});

// ── ListView.printButtonSemantics ────────────────────────────────────────────

/**
 * objectui#4462 — the list toolbar's Print button says what it does.
 *
 * ## The defect
 *
 * The button was a bare `window.print()` with a bare "Print" label and no
 * tooltip. Acceptance testers at the reporting project read it as the
 * product's "export to PDF" entry point; in headless browsers and several
 * embedded WebViews `window.print()` is a silent no-op, so the same button
 * also reads as simply broken. The real print/PDF primitive was closed
 * NOT_PLANNED as objectstack#1301, so the fix is honesty, not a feature:
 * the control keeps working and now states that it opens the BROWSER's print
 * dialog and is not a PDF export.
 *
 * ## ⚠ What this file cannot assert
 *
 * Nothing here observes the printed PAGE. `@media print` does not apply under
 * happy-dom (no layout engine, no media emulation), so the shared print
 * stylesheet that makes the resulting page usable is pinned STRUCTURALLY, in
 * `packages/app-shell/src/__tests__/print-stylesheet-4462.test.ts`, and that
 * file states the same limitation at greater length. This file pins only what
 * a DOM assertion can actually see: the button carries the sentence, through
 * the i18n channel, on the accessible name and the tooltip.
 *
 * ## Path under test, and the one it does not cover
 *
 * Provider-less — no `I18nProvider` — which is `createSafeTranslation`'s
 * fallback path and therefore reads `LIST_DEFAULT_TRANSLATIONS`. The
 * provider-mounted path reads `en.common.printDialogHint`, and the two are
 * held byte-identical by
 * `app-shell/src/__tests__/defaults-maps-mirror-en-pack.test.tsx` (#4401), so
 * asserting the map row here pins both without mounting `createI18n` — whose
 * registration as react-i18next's module-global default survives `cleanup()`
 * and would leak into the sibling cases (the reason
 * `ListView.overlayTitleI18n` and `…NoProviderFallback` are two files).
 *
 * ## Direction, predicted before running (#4118)
 *
 * All four cases fail on `origin/main`: the button has no `title` and no
 * `aria-label` there, and `LIST_DEFAULT_TRANSLATIONS` has no
 * `common.printDialogHint` row — so the accessible name is just "Print" and
 * the raw key would render if the row were dropped.
 */
describe('ListView.printButtonSemantics', () => {
  restoreAfterBlock();

  const HINT_KEY = 'common.printDialogHint';

  beforeAll(() => {
    Object.defineProperty(window, 'localStorage', {
      value: (() => {
        let store: Record<string, string> = {};
        return {
          getItem: (k: string) => store[k] ?? null,
          setItem: (k: string, v: string) => { store[k] = v; },
          clear: () => { store = {}; },
          removeItem: (k: string) => { delete store[k]; },
        };
      })(),
      configurable: true,
    });
  });

  function makeDataSource() {
    return {
      find: vi.fn().mockResolvedValue({ data: [], total: 0 }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    } as any;
  }

  function renderList(schema: Partial<ListViewSchema>, ds: any) {
    return render(
      <SchemaRendererProvider dataSource={ds}>
        <ListView
          schema={{ type: 'list-view', objectName: 'proj', fields: ['name'], ...schema } as any}
          dataSource={ds}
        />
      </SchemaRendererProvider>,
    );
  }

  describe('ListView — Print button semantics (objectui#4462)', () => {
    it('carries the print-dialog sentence as its tooltip', async () => {
      const ds = makeDataSource();
      renderList({ allowPrinting: true } as any, ds);
      await waitFor(() => expect(ds.find).toHaveBeenCalled());

      const btn = screen.getByTestId('print-button');
      const hint = LIST_DEFAULT_TRANSLATIONS[HINT_KEY];

      expect(btn).toHaveAttribute('title', hint);
      // Not the raw key: a missing defaults-map row degrades to the key string,
      // which would satisfy a bare "has a title" assertion.
      expect(btn.getAttribute('title')).not.toBe(HINT_KEY);
    });

    it('names the disambiguation on its accessible name, not just the tooltip', async () => {
      // `title` alone is not exposed to every assistive technology, and it never
      // reaches touch users. The accessible name is the one channel that always
      // carries it.
      const ds = makeDataSource();
      renderList({ allowPrinting: true } as any, ds);
      await waitFor(() => expect(ds.find).toHaveBeenCalled());

      const btn = screen.getByTestId('print-button');
      const accessibleName = btn.getAttribute('aria-label') ?? '';

      expect(accessibleName).toContain(LIST_DEFAULT_TRANSLATIONS['list.print']);
      expect(accessibleName).toContain(LIST_DEFAULT_TRANSLATIONS[HINT_KEY]);
    });

    it('says "browser" and "not a PDF export" — the two facts the issue is about', () => {
      // Pins MEANING, not just presence: a tooltip reading "Print this view"
      // would pass both cases above and leave the misreading exactly where it
      // was. Case-insensitive substring, so wording may still be edited.
      const hint = LIST_DEFAULT_TRANSLATIONS[HINT_KEY];
      expect(hint).toBeTypeOf('string');
      expect(hint.toLowerCase()).toContain('browser');
      expect(hint.toLowerCase()).toContain('print dialog');
      expect(hint.toLowerCase()).toContain('not a pdf export');
    });

    it('still opens the browser dialog — no removal, no headless gating', async () => {
      // The ruling on #4462 forbids both alternatives the issue offered as
      // fallbacks. Clicking must still reach `window.print()`.
      const printSpy = vi.fn();
      Object.defineProperty(window, 'print', { value: printSpy, configurable: true });

      const ds = makeDataSource();
      renderList({ allowPrinting: true } as any, ds);
      await waitFor(() => expect(ds.find).toHaveBeenCalled());

      fireEvent.click(screen.getByTestId('print-button'));
      expect(printSpy).toHaveBeenCalledTimes(1);
    });

    it('marks the tool cluster for the shared print sheet to hide', async () => {
      // The rule lives in `@object-ui/app-shell/styles.css`; this is the marker
      // it selects on. The left half of the toolbar (view tabs, active filter
      // chips) is deliberately NOT marked — it says which slice of the data is
      // on the page.
      const ds = makeDataSource();
      const { container } = renderList({ allowPrinting: true } as any, ds);
      await waitFor(() => expect(ds.find).toHaveBeenCalled());

      const cluster = container.querySelector('[data-print-hide]');
      expect(cluster).not.toBeNull();
      expect(cluster).toContainElement(screen.getByTestId('print-button'));
    });
  });
});

// ── ListView.queueToggleOwnerPin-34580 ──────────────────────────────────────

/**
 * objectstack#34580 — the "In a queue" toggle (ADR-0142 D3) is withheld on a
 * view whose own filter requires `owner_id` to hold a value. The toggle AND-s
 * `owner_id is_empty`, so beside `owner_id equals {current_user_id}` (HotCRM's
 * "My Open Deals") it could only ever empty the list. A condition inside an OR
 * group does not pin. Withheld, the toggle adds nothing to the query, and a
 * view that offers it again shows it off.
 *
 * The toggle's own offer rules (the injected column, `hasAnyQueue`, `objectsUsingQueues`, storage)
 * are pinned in `ListView.queueSittingFilter-25769.test.tsx`.
 */
describe('ListView.queueToggleOwnerPin-34580', () => {
  restoreAfterBlock();

  const OBJECT = 'opportunity_34580';
  const USER = 'u_34580';
  const OWNER_IS_ME = { field: 'owner_id', operator: 'equals', value: '{current_user_id}' };
  const STAGE_OPEN = { field: 'stage', operator: 'not_in', value: ['closed_won', 'closed_lost'] };
  /** HotCRM's "My Open Deals" filter, as the view stores it. */
  const MY_OPEN_DEALS = [OWNER_IS_ME, STAGE_OPEN];
  /** "All Opportunities": no owner condition. */
  const ALL_OPEN = [STAGE_OPEN];

  const makeDataSource = () =>
    ({
      find: vi.fn(async () => []),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async () => ({
        name: OBJECT,
        fields: {
          name: { name: 'name', type: 'text' },
          stage: { name: 'stage', type: 'select' },
          owner_id: { name: 'owner_id', type: 'lookup' },
          queue: { name: 'queue', type: 'text', system: true, hidden: true },
        },
      })),
    }) as any;

  const session: MePermissionsAuthenticatedResponse = {
    authenticated: true,
    userId: USER,
    tenantId: 'org_34580',
    hasAnyQueue: true,
    objectsUsingQueues: [OBJECT],
    positions: [],
    permissionSets: ['member_default'],
    objects: { [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
    fields: {},
  };

  const tree = (dataSource: any, filter: unknown) => {
    const schema = { type: 'list-view', objectName: OBJECT, columns: ['name', 'stage'], filter } as unknown as ListViewSchema;
    return (
      <SchemaRendererProvider dataSource={dataSource}>
        <FilterScopeProvider currentUserId={USER}>
          <MePermissionsProvider initialPermissions={session}>
            <ListView schema={schema} dataSource={dataSource} />
          </MePermissionsProvider>
        </FilterScopeProvider>
      </SchemaRendererProvider>
    );
  };

  const lastFilter = (dataSource: any) => JSON.stringify(dataSource.find.mock.calls.at(-1)?.[1]?.$filter ?? null);
  const QUEUE_SITTING = '["owner_id","is_empty",true],["queue","is_not_empty",true]';

  /** A mount that renders no toggle: wait for the definition and a query built after it. */
  async function settled(dataSource: any) {
    await waitFor(() => expect(dataSource.getObjectSchema).toHaveBeenCalled());
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
  }

  afterEach(() => cleanup());

  describe('viewFilterRequiresOwner — a top-level AND condition that needs a value', () => {
    it('pins on equals, in and is_not_empty, in every filter shape the list lowers', () => {
      expect(viewFilterRequiresOwner([{ field: 'owner_id', operator: 'equals', value: USER }, STAGE_OPEN])).toBe(true);
      expect(viewFilterRequiresOwner([{ field: 'owner_id', operator: 'in', value: [USER, 'u2'] }])).toBe(true);
      expect(viewFilterRequiresOwner([{ field: 'owner_id', operator: 'is_not_empty' }])).toBe(true);
      expect(viewFilterRequiresOwner(['owner_id', '=', USER])).toBe(true);
      expect(viewFilterRequiresOwner(['and', ['stage', '=', 'open'], ['and', ['owner_id', 'eq', USER]]])).toBe(true);
      expect(viewFilterRequiresOwner([['stage', '=', 'open'], ['owner_id', 'isNotEmpty', true]])).toBe(true);
      expect(viewFilterRequiresOwner({ owner_id: USER, stage: 'open' })).toBe(true);
    });

    it('does not pin inside an OR group, nor on a condition an unowned row can meet', () => {
      expect(viewFilterRequiresOwner([{ or: [OWNER_IS_ME, { field: 'stage', operator: 'equals', value: 'new' }] }])).toBe(false);
      expect(viewFilterRequiresOwner(['or', ['owner_id', '=', USER], ['stage', '=', 'new']])).toBe(false);
      expect(viewFilterRequiresOwner([{ field: 'owner_id', operator: 'not_equals', value: USER }])).toBe(false);
      expect(viewFilterRequiresOwner([{ field: 'owner_id', operator: 'is_empty' }])).toBe(false);
      expect(viewFilterRequiresOwner(['owner_id', '=', null])).toBe(false);
      expect(viewFilterRequiresOwner(['owner_id', 'in', [USER, null]])).toBe(false);
      expect(viewFilterRequiresOwner(ALL_OPEN)).toBe(false);
      expect(viewFilterRequiresOwner(undefined)).toBe(false);
    });
  });

  describe('ListView — the toggle on a view that pins the owner (objectstack#34580)', () => {
    it('"My Open Deals": no toggle, and the query carries no queue condition', async () => {
      const dataSource = makeDataSource();
      render(tree(dataSource, MY_OPEN_DEALS));
      await settled(dataSource);
      await waitFor(() => expect(lastFilter(dataSource)).toContain(USER));
      expect(screen.queryByTestId('queue-sitting-filter')).toBeNull();
      expect(lastFilter(dataSource)).not.toContain('is_empty');
    });

    it('"All Opportunities": the toggle, and pressing it still narrows to the rows sitting in a queue', async () => {
      const dataSource = makeDataSource();
      render(tree(dataSource, ALL_OPEN));
      const toggle = await screen.findByTestId('queue-sitting-filter');
      expect(toggle.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(toggle);
      await waitFor(() => expect(lastFilter(dataSource)).toContain(QUEUE_SITTING));
      expect(lastFilter(dataSource)).toContain('closed_won');
    });

    it('an owner condition inside an OR group keeps the toggle', async () => {
      const dataSource = makeDataSource();
      render(tree(dataSource, [{ or: [OWNER_IS_ME, { field: 'stage', operator: 'equals', value: 'new' }] }]));
      expect(await screen.findByTestId('queue-sitting-filter')).toBeTruthy();
    });

    it('switching views: a pressed toggle leaves no hidden filter on the pinned view, and comes back off', async () => {
      const dataSource = makeDataSource();
      const { rerender } = render(tree(dataSource, ALL_OPEN));
      fireEvent.click(await screen.findByTestId('queue-sitting-filter'));
      await waitFor(() => expect(lastFilter(dataSource)).toContain(QUEUE_SITTING));

      rerender(tree(dataSource, MY_OPEN_DEALS));
      await waitFor(() => expect(lastFilter(dataSource)).toContain(USER));
      expect(screen.queryByTestId('queue-sitting-filter')).toBeNull();
      expect(lastFilter(dataSource)).not.toContain('is_empty');

      rerender(tree(dataSource, ALL_OPEN));
      await waitFor(() => expect(lastFilter(dataSource)).not.toContain(USER));
      const toggle = await screen.findByTestId('queue-sitting-filter');
      expect(toggle.getAttribute('aria-pressed')).toBe('false');
      expect(lastFilter(dataSource)).not.toContain('is_empty');
    });
  });
});

// ── ListView.refreshIndicatorLocale-10580 ───────────────────────────────────────

/**
 * objectui#10580 — the bar `ListView` draws over its rows while it re-reads
 * them is named in the active locale.
 *
 * `RefreshIndicator` used to default its accessible name to the English
 * literal "Refreshing", and this view passed none, so a screen reader
 * announced English in every locale. The view now names the bar with
 * `list.refreshing`, the key its pull-to-refresh text already reads, and the
 * component has no default left to fall to.
 *
 * The re-read is the toolbar's own refresh button (`ListView.refreshButton.test.tsx`).
 * The second `find` is held open by hand, so the bar is read while the query
 * really is in flight.
 */
describe('ListView.refreshIndicatorLocale-10580', () => {
  restoreAfterBlock();

  /** objectui#12423 — Display is the toolbar default; this file drives the WIDE form's buttons. */
  const WIDE_TOOLBAR = { compactToolbar: false } as const;

  beforeEach(() => {
    // The provider persists the last language; keep one case from leaking into the next.
    window.localStorage.clear();
  });

  // Module constants: `I18nProvider` rebuilds its i18next instance whenever the
  // `config` object changes identity, so an inline literal would re-boot it on
  // every render.
  const ZH = { defaultLanguage: 'zh', detectBrowserLanguage: false };
  const EN = { defaultLanguage: 'en', detectBrowserLanguage: false };

  /** The first `find` answers at once; every later one stays in flight. */
  function makeDataSource() {
    let calls = 0;
    const find = vi.fn(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve({ data: [{ _id: 'p1', name: 'Alpha' }], total: 1 });
      return new Promise<never>(() => {});
    });
    return {
      find,
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    } as any;
  }

  const indicator = () => screen.queryByTestId('refresh-indicator');
  const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));

  async function readBarNameDuringReRead(config: typeof ZH) {
    const ds = makeDataSource();
    render(
      <I18nProvider config={config}>
        <SchemaRendererProvider dataSource={ds}>
          <ListView
            schema={{ ...WIDE_TOOLBAR, type: 'list-view', objectName: 'proj', fields: ['name'] } as any}
            dataSource={ds}
          />
        </SchemaRendererProvider>
      </I18nProvider>,
    );
    await waitFor(() => expect(ds.find).toHaveBeenCalledTimes(1));
    await settle();
    expect(indicator(), 'no bar while nothing is in flight').toBeNull();

    fireEvent.click(screen.getByTestId('refresh-button'));
    await waitFor(() => expect(ds.find).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(indicator()).not.toBeNull());
  }

  describe('ListView names its refresh bar in the active locale (objectui#10580)', () => {
    it('zh: the bar is named by the zh pack, not by an English literal', async () => {
      await readBarNameDuringReRead(ZH);
      await waitFor(() => expect(screen.getByRole('progressbar', { name: '刷新中…' })).toBeInTheDocument());
      expect(indicator()!.getAttribute('aria-label')).not.toMatch(/Refreshing/);
    });

    it('en control: the bar is named by the en pack value', async () => {
      await readBarNameDuringReRead(EN);
      await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Refreshing…' })).toBeInTheDocument());
    });
  });
});

// ── ListView.refusedSortNotSent-30024 ────────────────────────────────────────

/**
 * objectstack#30024 — a stored view `sort` the platform's sortability
 * projection refuses never reaches the server.
 *
 * `currentSort` is seeded from the view's `sort`, and the data fetch used to
 * map it into `$orderby` unfiltered. The projection's verdict was applied to
 * the header display and to the persist path (#6455) only, so a list whose
 * stored sort named a refused field asked the server for that sort, and the
 * Data API answers it `400 INVALID_SORT`: the list failed its first fetch
 * instead of loading.
 *
 * Two refused fields: a `formula`, which the platform's own resolver
 * (`resolveObjectSortability`, the one the REST layer serves from) refuses as
 * `virtual-type`, and a `text` field marked `sortable: false`, refused as
 * `author-declared` since objectstack#30021. The projection is built by that
 * resolver, not hand-written.
 *
 * Every negative cell sits beside a control: a sortable field's sort is sent
 * unchanged, and a deployment that serves no projection sends what it sent
 * before.
 */
describe('ListView.refusedSortNotSent-30024', () => {
  restoreAfterBlock();

  const objectDef = {
    name: 'crm_opportunity',
    label: 'Opportunity',
    fields: {
      name: { type: 'text', label: 'Name' },
      amount: { type: 'currency', label: 'Amount' },
      expected_revenue: { type: 'formula', label: 'Expected Revenue', expression: 'amount * 2' },
      // A stored `text` field its author marked unsortable: refused by the
      // projection as `author-declared` since objectstack#30021.
      internal_code: { type: 'text', label: 'Internal Code', sortable: false },
    },
  };

  /**
   * The data source answers as the Data API does: a `$orderby` naming a field
   * the projection refuses is a `400 INVALID_SORT`, so a list that sends one
   * shows its load error. Any other request answers one row.
   */
  const REFUSED = new Set(['expected_revenue', 'internal_code']);

  function makeDataSource(opts: { servesSignal?: boolean } = {}) {
    return {
      find: vi.fn(async (_object: string, params: any) => {
        const orderby = Array.isArray(params?.$orderby) ? params.$orderby : [];
        if (orderby.some((item: any) => REFUSED.has(item?.field))) {
          throw Object.assign(new Error('Field is not sortable'), {
            status: 400,
            code: 'INVALID_SORT',
          });
        }
        return { data: [{ id: 'r1', name: 'Acme deal', amount: 100, expected_revenue: 200 }], total: 1 };
      }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async () => {
        const schema = JSON.parse(JSON.stringify(objectDef));
        if (opts.servesSignal !== false) {
          attachObjectSortability(schema, resolveObjectSortability(objectDef));
        }
        return schema;
      }),
    };
  }

  async function renderList(
    sort: Array<{ field: string; order: 'asc' | 'desc' }>,
    dsOpts: { servesSignal?: boolean } = {},
  ) {
    const dataSource = makeDataSource(dsOpts);
    const schema: ListViewSchema = {
      type: 'list-view',
      objectName: 'crm_opportunity',
      viewType: 'grid',
      columns: ['name', 'amount', 'expected_revenue', 'internal_code'] as any,
      sort,
    } as any;
    render(
      <SchemaRendererProvider dataSource={dataSource as any}>
        <ListView schema={schema} dataSource={dataSource as any} />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
    // Let every request the mount made settle before reading the screen.
    await Promise.allSettled(dataSource.find.mock.results.map((r: any) => r.value));
    return dataSource;
  }

  /** Whether the list drew its load-error panel (what a `400` answer shows). */
  const showsLoadError = () => screen.queryByTestId('list-error-state') !== null;

  async function expectLoaded() {
    // Give a rejected request the chance to paint its error panel.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(showsLoadError()).toBe(false);
  }

  /** The `$orderby` of every request the list sent, each as `field order` pairs. */
  function sentOrderBys(ds: ReturnType<typeof makeDataSource>) {
    return ds.find.mock.calls.map((call: any[]) => {
      const orderby = call[1]?.$orderby;
      return Array.isArray(orderby)
        ? orderby.map((item: any) => `${item.field} ${item.order}`)
        : orderby;
    });
  }

  describe('ListView — a refused stored sort never reaches the server (objectstack#30024)', () => {
    it('sanity: the served projection refuses the formula and offers the stored fields', () => {
      const served = resolveObjectSortability(objectDef) as { fields: Record<string, any> };
      expect(served.fields.expected_revenue?.sortable).toBe(false);
      expect(served.fields.amount).toEqual({ sortable: true });
      expect(served.fields.name).toEqual({ sortable: true });
      expect(served.fields.internal_code).toEqual({ sortable: false, reason: 'author-declared' });
    });

    it('sends no sort entry for a stored sort naming a sortable: false field, and the list loads', async () => {
      const ds = await renderList([
        { field: 'internal_code', order: 'asc' },
        { field: 'amount', order: 'desc' },
      ]);
      const sent = sentOrderBys(ds);
      expect(sent.length).toBeGreaterThan(0);
      for (const orderby of sent) {
        expect(orderby).toEqual(['amount desc']);
      }
      await expectLoaded();
    });

    it('sends no sort entry for a stored sort naming only a refused field, and the list loads', async () => {
      const ds = await renderList([{ field: 'expected_revenue', order: 'desc' }]);
      const sent = sentOrderBys(ds);
      expect(sent.length).toBeGreaterThan(0);
      for (const orderby of sent) {
        expect(orderby).toBeUndefined();
      }
      await expectLoaded();
    });

    it('CONTROL: a sortable field\'s stored sort is sent unchanged', async () => {
      const ds = await renderList([{ field: 'amount', order: 'desc' }]);
      const sent = sentOrderBys(ds);
      expect(sent.length).toBeGreaterThan(0);
      for (const orderby of sent) {
        expect(orderby).toEqual(['amount desc']);
      }
      await expectLoaded();
    });

    it('a mixed sort sends only the allowed entries, in their original order', async () => {
      const ds = await renderList([
        { field: 'name', order: 'asc' },
        { field: 'expected_revenue', order: 'desc' },
        { field: 'amount', order: 'desc' },
      ]);
      const sent = sentOrderBys(ds);
      expect(sent.length).toBeGreaterThan(0);
      for (const orderby of sent) {
        expect(orderby).toEqual(['name asc', 'amount desc']);
      }
      await expectLoaded();
    });

    /**
     * The harness's own control: with no projection there is no verdict to
     * filter by, so the refused entry is sent as before, and the server double
     * answers it `400` — the load-error panel is what the fixed cells above are
     * proven NOT to show.
     */
    it('CONTROL: with no projection served the stored sort is sent as before, and the 400 shows', async () => {
      const ds = await renderList(
        [
          { field: 'expected_revenue', order: 'desc' },
          { field: 'amount', order: 'asc' },
        ],
        { servesSignal: false },
      );
      const sent = sentOrderBys(ds);
      expect(sent.length).toBeGreaterThan(0);
      for (const orderby of sent) {
        expect(orderby).toEqual(['expected_revenue desc', 'amount asc']);
      }
      await waitFor(() => expect(showsLoadError()).toBe(true));
    });
  });
});

// ── ListView.draftOnlyColumn-34807 ───────────────────────────────────────────

/**
 * objectstack#34807 (ruling 6946403206) — under the console's draft preview a
 * list column on a field that exists only in the draft made the data door
 * refuse the whole list query (`400 INVALID_FIELD`): it validates every
 * `$select`, `$filter` and `$orderby` name against the PUBLISHED object.
 *
 * In the preview the host's data source answers `getObjectSchema` with the
 * published document plus each draft-only field, marked with the
 * underscore-private `_draftOnly` key (`@object-ui/app-shell`'s
 * `preview/unpublishedObjectReads.ts` sets it; the literal is pinned here and
 * there). `ListView` keeps such a name out of every request and out of the
 * Filter and Sort pickers, draws the column empty under the draft label, and
 * says in one line that a filter or sort on it was left out.
 *
 * The data source below answers as the data door does: any request that names
 * `priority` is refused with `400 INVALID_FIELD`. CONTROL: the same view with
 * `priority` published (no marker) asks for it exactly as before, with no note.
 */
describe('ListView.draftOnlyColumn-34807', () => {
  restoreAfterBlock();

  const OBJECT = 'tracker_task';
  const PUBLISHED_FIELDS = {
    title: { name: 'title', type: 'text', label: 'Title' },
    status: { name: 'status', type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }] },
  };
  /** The field the draft adds: its draft definition, marked by the preview's data source. */
  const DRAFT_PRIORITY = {
    name: 'priority',
    type: 'select',
    label: 'Priority (draft)',
    options: [{ label: 'High', value: 'high' }],
    _draftOnly: true,
  };

  function makeDataSource(opts: { draft: boolean; servesSignal?: boolean }) {
    const published = opts.draft
      ? PUBLISHED_FIELDS
      : { ...PUBLISHED_FIELDS, priority: { name: 'priority', type: 'select', label: 'Priority', options: DRAFT_PRIORITY.options } };
    return {
      find: vi.fn(async (_object: string, params: Record<string, unknown>) => {
        if (opts.draft && JSON.stringify(params ?? {}).includes('"priority')) {
          throw Object.assign(new Error(`Unknown field 'priority' on object '${OBJECT}'`), {
            status: 400,
            code: 'INVALID_FIELD',
          });
        }
        return { data: [{ id: 't1', title: 'Write the spec', status: 'open' }], total: 1 };
      }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async () => {
        const schema = {
          name: OBJECT,
          label: 'Task',
          fields: opts.draft ? { ...published, priority: { ...DRAFT_PRIORITY } } : published,
        };
        // The published projection: it names no draft-only field.
        if (opts.servesSignal) attachObjectSortability(schema, resolveObjectSortability({ name: OBJECT, fields: published } as any));
        return schema;
      }),
    };
  }

  async function mountList(
    opts: { draft: boolean; servesSignal?: boolean },
    schemaExtra: Record<string, unknown> = {},
    props: Record<string, unknown> = {},
  ) {
    const dataSource = makeDataSource(opts);
    const schema = {
      type: 'list-view',
      objectName: OBJECT,
      viewType: 'grid',
      columns: ['title', 'priority'],
      compactToolbar: false,
      // Read-only: an editable list also asks for `updated_at` (ListView.harness, concurrencyTokenProjection-12292).
      userActions: { editInline: false },
      ...schemaExtra,
    } as unknown as ListViewSchema;
    render(
      <SchemaRendererProvider dataSource={dataSource as any}>
        <ListView schema={schema} dataSource={dataSource as any} {...props} />
      </SchemaRendererProvider>,
    );
    await screen.findByText('Write the spec');
    await Promise.allSettled(dataSource.find.mock.results.map((r: any) => r.value));
    const lastParams = () => (dataSource.find.mock.calls.at(-1)?.[1] ?? {}) as Record<string, any>;
    return { dataSource, lastParams };
  }

  const notice = () => screen.queryByTestId('list-draft-only-query-notice');
  const everyRequestOmitsPriority = (dataSource: ReturnType<typeof makeDataSource>) => {
    expect(dataSource.find).toHaveBeenCalled();
    for (const [, params] of dataSource.find.mock.calls) {
      expect(JSON.stringify(params ?? {})).not.toContain('"priority');
    }
  };

  const text = (el: Element | null | undefined) => el?.textContent?.trim() ?? '';
  async function comboboxOptions(trigger: HTMLElement): Promise<string[]> {
    fireEvent.click(trigger);
    const listbox = await screen.findByRole('listbox');
    const labels = within(listbox).getAllByRole('option').map(text);
    fireEvent.keyDown(listbox, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    return labels;
  }
  async function popoverFirstComboboxOptions(name: RegExp): Promise<string[]> {
    const trigger = screen.getByRole('button', { name });
    fireEvent.click(trigger);
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'));
    const content = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
    if (!content) throw new Error(`no popover content for "${text(trigger)}"`);
    try {
      // The trigger opens the shared field list (objectstack#35549); its
      // advanced step is the builder, whose first picker reads the same list.
      // Both are read, so a field either offers is caught.
      const listed = Array.from(content.querySelectorAll('[role="option"][data-field]')).map(text);
      // A sort in force: the one sort chip opens every level at once
      // (objectstack#35878 on objectstack#35876), no field list before it.
      const direct = within(content).queryByTestId('sort-chip-panel');
      if (!direct) fireEvent.click(within(content).getByTestId(/^(filter|sort)-panel-open-advanced$/));
      const advanced = direct ?? (await within(content).findByTestId(/^(filter|sort)-panel-advanced$/));
      return [...listed, ...(await comboboxOptions(within(advanced).getAllByRole('combobox')[0]))];
    } finally {
      fireEvent.click(trigger);
      await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
    }
  }

  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it('draws the draft-only column empty under its draft label, and never asks for it', async () => {
    const { dataSource, lastParams } = await mountList({ draft: true });
    expect(screen.queryByTestId('list-error-state')).toBeNull();
    expect(screen.getAllByText('Priority (draft)').length).toBeGreaterThan(0);
    everyRequestOmitsPriority(dataSource);
    expect(lastParams().$select).toEqual(['id', 'title']);
    expect(notice()).toBeNull();
  });

  it('leaves a viewer filter on it out of $filter, keeps the rest, and says so', async () => {
    const { dataSource, lastParams } = await mountList({ draft: true }, {}, {
      initialFilters: {
        id: 'root',
        logic: 'and',
        conditions: [
          { id: 'c1', field: 'priority', operator: 'equals', value: 'high' },
          { id: 'c2', field: 'title', operator: 'contains', value: 'spec' },
        ],
      },
    });
    expect(screen.queryByTestId('list-error-state')).toBeNull();
    everyRequestOmitsPriority(dataSource);
    expect(JSON.stringify(lastParams().$filter)).toContain('"title"');
    expect(notice()).not.toBeNull();
    expect(text(notice())).toContain('Priority (draft)');
  });

  it('leaves a sort on it out of $orderby with no projection served, and says so', async () => {
    const { dataSource, lastParams } = await mountList({ draft: true }, {
      sort: [{ field: 'priority', order: 'desc' }, { field: 'title', order: 'asc' }],
    });
    expect(screen.queryByTestId('list-error-state')).toBeNull();
    everyRequestOmitsPriority(dataSource);
    expect(lastParams().$orderby).toEqual([{ field: 'title', order: 'asc' }]);
    expect(text(notice())).toContain('Priority (draft)');
  });

  it('the served published projection refuses it too: the sort leaves it out (readObjectSortability)', async () => {
    const { dataSource, lastParams } = await mountList({ draft: true, servesSignal: true }, {
      sort: [{ field: 'priority', order: 'desc' }, { field: 'title', order: 'asc' }],
    });
    everyRequestOmitsPriority(dataSource);
    expect(lastParams().$orderby).toEqual([{ field: 'title', order: 'asc' }]);
  });

  it('offers it in neither the Filter panel nor the Sort picker', async () => {
    await mountList({ draft: true }, { sort: [{ field: 'title', order: 'asc' }] }, {
      initialFilters: { id: 'root', logic: 'and', conditions: [{ id: 'c1', field: 'title', operator: 'contains', value: 'a' }] },
    });
    const filterOptions = await popoverFirstComboboxOptions(/^(add )?filter$/i);
    expect(filterOptions).toContain('Title');
    expect(filterOptions).not.toContain('Priority (draft)');
    const sortOptions = await popoverFirstComboboxOptions(/^sort/i);
    expect(sortOptions).toContain('Title');
    expect(sortOptions).not.toContain('Priority (draft)');
  });

  it('leaves it out of $searchFields, keeping the search and the rest of the declared fields', async () => {
    const { dataSource, lastParams } = await mountList({ draft: true }, { searchableFields: ['title', 'priority'] }, {
      initialSearchTerm: 'spec',
    });
    expect(screen.queryByTestId('list-error-state')).toBeNull();
    everyRequestOmitsPriority(dataSource);
    expect(lastParams().$search).toBe('spec');
    expect(lastParams().$searchFields).toEqual(['title']);
  });

  it('CONTROL: with the field published, $searchFields carries it as declared', async () => {
    const { lastParams } = await mountList({ draft: false }, { searchableFields: ['title', 'priority'] }, {
      initialSearchTerm: 'spec',
    });
    expect(lastParams().$search).toBe('spec');
    expect(lastParams().$searchFields).toEqual(['title', 'priority']);
  });

  it('CONTROL: the same view with the field published asks for it as before, with no note', async () => {
    const { lastParams } = await mountList({ draft: false }, {
      sort: [{ field: 'priority', order: 'desc' }],
    }, {
      initialFilters: { id: 'root', logic: 'and', conditions: [{ id: 'c1', field: 'priority', operator: 'equals', value: 'high' }] },
    });
    expect(lastParams().$select).toEqual(['id', 'title', 'priority']);
    expect(lastParams().$orderby).toEqual([{ field: 'priority', order: 'desc' }]);
    expect(JSON.stringify(lastParams().$filter)).toContain('"priority"');
    expect(notice()).toBeNull();
    const filterOptions = await popoverFirstComboboxOptions(/^(add )?filter$/i);
    expect(filterOptions).toContain('Priority');
  });
});

// ── ListView.switcherChrome-7547 ─────────────────────────────────────────────

/**
 * objectui#7547 — switcher chrome around a single entry.
 *
 * `showViewSwitcher` reaches this component already decided, and both faces
 * that decide it compute the same wrong number: `app-shell/ObjectView` and
 * `app-shell/InterfaceListPage` count the LENGTH of
 * `appearance.allowedVisualizations`. That is the whitelist BEFORE this
 * component intersects it with the ADR-0047 capability gate — so a view
 * whitelisting `['grid', 'timeline']` with no timeline block whitelisted two,
 * resolved one, and drew the border / dropdown / separator cluster around a
 * Grid entry that could not switch to anything.
 *
 * Neither face can compute it: the gate that answers "does this type resolve?"
 * lives here, in `availableViews`. So the predicate is applied at the one site
 * holding both halves (`viewSwitcherOffered`), which is also why one change
 * covers BOTH doors.
 *
 * ⚠️ THE DISCRIMINATING PAIR IS THE POINT. A fix that simply stopped drawing
 * the switcher would pass every "no chrome" case below, so each of them is
 * matched by a control that whitelists the SAME two types and DECLARES the
 * second one's binding — chrome must still be drawn there. The two arms differ
 * in exactly one thing: whether the whitelisted second type resolves.
 *
 * REVERSE VERIFICATION — direction predicted before running, then observed:
 * restore `{showViewSwitcher && (` at the render site and the "no chrome" arms
 * go RED (the cluster reappears around one entry) while every control stays
 * GREEN in either world — a resolvable second type was always offered.
 */
describe('ListView.switcherChrome-7547', () => {
  restoreAfterBlock();

  /** objectui#12423 — Display is the toolbar default; this file drives the WIDE form's buttons. */
  const WIDE_TOOLBAR = { compactToolbar: false } as const;

  const makeDataSource = () =>
    ({
      find: vi.fn().mockResolvedValue([]),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn().mockResolvedValue({ name: 'task', fields: {} }),
    }) as any;

  const BASE = {
    type: 'list-view',
    objectName: 'task',
    viewType: 'grid',
    columns: ['name'],
  } as const;

  /**
   * Is switcher chrome on the page, in EITHER of its two forms?
   *
   * `ViewSwitcherDropdown` renders a segmented control for 2–4 visualizations and
   * a collapsed "List (chevron)" dropdown otherwise — which is why the one-entry
   * case this card is about drew the DROPDOWN form: a menu affordance whose menu
   * holds a single item. Asking for both forms is what keeps these cases about
   * "was a switcher offered", not about which shape it took.
   */
  const anySwitcher = () =>
    screen.queryByTestId('view-switcher-segmented') ?? screen.queryByTestId('view-switcher-dropdown');

  /**
   * Mount a view with the switcher ENABLED by the host — the state both app-shell
   * faces stamp — and report whether the switcher chrome was drawn.
   */
  const chromeDrawn = (view: Record<string, unknown>) => {
    const dataSource = makeDataSource();
    render(
      <SchemaRendererProvider dataSource={dataSource}>
        <ListView schema={{ ...WIDE_TOOLBAR, ...BASE, ...view } as never} dataSource={dataSource} showViewSwitcher />
      </SchemaRendererProvider>,
    );
    return Boolean(anySwitcher());
  };

  describe('the switcher is drawn for the RESOLVED list, not the whitelist (objectui#7547)', () => {
    it('draws NO chrome for `[grid, timeline]` with no timeline block', () => {
      // THE DEFECT, verbatim from the card. Two whitelisted, one resolvable.
      expect(
        chromeDrawn({ appearance: { allowedVisualizations: ['grid', 'timeline'] } }),
      ).toBe(false);
    });

    it('CONTROL: the SAME whitelist WITH a declared timeline axis keeps its chrome', () => {
      // The discriminating half. Nothing about this pair differs except whether
      // the second whitelisted type resolves, so a fix that just stopped drawing
      // the cluster cannot pass both.
      expect(
        chromeDrawn({
          appearance: { allowedVisualizations: ['grid', 'timeline'] },
          timeline: { startDateField: 'due_date' },
        }),
      ).toBe(true);
    });

    it('draws NO chrome for `[grid, kanban]` with no groupBy', () => {
      expect(
        chromeDrawn({ appearance: { allowedVisualizations: ['grid', 'kanban'] } }),
      ).toBe(false);
    });

    it('CONTROL: the same whitelist WITH a declared kanban lane keeps its chrome', () => {
      expect(
        chromeDrawn({
          appearance: { allowedVisualizations: ['grid', 'kanban'] },
          kanban: { groupByField: 'stage' },
        }),
      ).toBe(true);
    });

    it('draws NO chrome when every whitelisted extra type is unbound', () => {
      // Three whitelisted, still one resolvable — the length test read three.
      expect(
        chromeDrawn({ appearance: { allowedVisualizations: ['grid', 'kanban', 'calendar'] } }),
      ).toBe(false);
    });

    it('CONTROL: chrome for two resolvable types is untouched by this card', () => {
      expect(
        chromeDrawn({
          appearance: { allowedVisualizations: ['grid', 'kanban', 'calendar'] },
          kanban: { groupByField: 'stage' },
          calendar: { startDateField: 'due_date' },
        }),
      ).toBe(true);
    });

    it('CONTROL: the host can still switch the cluster OFF entirely', () => {
      // `viewSwitcherOffered` narrows the author's intent; it never widens it.
      const dataSource = makeDataSource();
      render(
        <SchemaRendererProvider dataSource={dataSource}>
          <ListView
            schema={
              {
                ...WIDE_TOOLBAR,
                ...BASE,
                appearance: { allowedVisualizations: ['grid', 'kanban'] },
                kanban: { groupByField: 'stage' },
              } as never
            }
            dataSource={dataSource}
          />
        </SchemaRendererProvider>,
      );
      expect(anySwitcher()).toBeNull();
    });

    it('draws NO chrome for a whitelist of one, as before', () => {
      expect(chromeDrawn({ appearance: { allowedVisualizations: ['grid'] } })).toBe(false);
    });
  });
});

// ── ListView.exportCsvGate-35619 ────────────────────────────────────────────────

/**
 * objectstack#35619 — the object's `userActions.exportCsv: false` hides the
 * list's Export entry, every format, in both toolbar forms: the wide form's
 * Export button and the Display panel's export footer. The verdict is the
 * object's, read off the definition the list fetches, so each case waits for
 * the row read, which runs only once that definition has settled. The
 * CONTROLS render the same view over an object that does not author the key,
 * and over one that authors `true`, and find the entry: the probe can see it.
 */
describe('ListView.exportCsvGate-35619', () => {
  restoreAfterBlock();

  function makeDataSource(userActions?: Record<string, unknown>) {
    return {
      find: vi.fn().mockResolvedValue({ data: [{ id: '1', name: 'Acme' }], total: 1 }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn().mockResolvedValue({
        name: 'account',
        fields: { name: { type: 'text', label: 'Name' } },
        ...(userActions ? { userActions } : {}),
      }),
    } as any;
  }

  async function renderList(compactToolbar: boolean, userActions?: Record<string, unknown>) {
    const ds = makeDataSource(userActions);
    render(
      <SchemaRendererProvider dataSource={ds}>
        <ListView
          schema={{
            type: 'list-view',
            objectName: 'account',
            viewType: 'grid',
            fields: ['name'],
            exportOptions: { formats: ['csv', 'json'] },
            compactToolbar,
          } as ListViewSchema}
          dataSource={ds}
        />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledWith('account'));
    // The row read waits for the definition, so once it runs the verdict is the settled one.
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
  }

  const wideExport = () => screen.queryByRole('button', { name: /^export$/i });

  function displayExportEntries() {
    fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
    const panel = screen.getByTestId('view-settings-content');
    return within(panel).queryAllByTestId(/^display-export-(csv|xlsx|json)$/);
  }

  it('wide toolbar: exportCsv false draws no Export button', async () => {
    await renderList(false, { exportCsv: false });
    expect(wideExport()).toBeNull();
  });

  it('wide toolbar CONTROL: an object that does not author exportCsv keeps the Export button', async () => {
    await renderList(false);
    expect(wideExport()).toBeInTheDocument();
  });

  it('wide toolbar CONTROL: exportCsv true keeps the Export button', async () => {
    await renderList(false, { exportCsv: true });
    expect(wideExport()).toBeInTheDocument();
  });

  it('Display panel: exportCsv false draws no export entry, in any format', async () => {
    await renderList(true, { exportCsv: false });
    expect(displayExportEntries()).toHaveLength(0);
  });

  it('Display panel CONTROL: an object that does not author exportCsv keeps both formats', async () => {
    await renderList(true);
    expect(displayExportEntries().map((el) => el.getAttribute('data-testid'))).toEqual([
      'display-export-csv',
      'display-export-json',
    ]);
  });
});

// ── ListView.exportDefaultOn-39475 ──────────────────────────────────────────────

/**
 * objectstack#39475 — a list view that declares no `exportOptions` offers
 * export. The undeclared block is the default block: the default formats
 * (`csv` and `json`; `xlsx` only when a view names it), every other member at
 * its own default. Who may export is unchanged: the caller's export grant,
 * which the server folds into the object's effective `export` operation
 * (`/me/permissions` `apiOperations`), so a caller whose permission sets
 * withhold `allowExport` still sees no export on such a list. The off switches
 * are the view's `exportOptions: { formats: [] }` and the object's
 * `userActions.exportCsv: false`.
 */
describe('ListView.exportDefaultOn-39475', () => {
  restoreAfterBlock();

  const OBJECT = 'account';

  function makeDataSource(userActions?: Record<string, unknown>) {
    return {
      find: vi.fn().mockResolvedValue({ data: [{ id: '1', name: 'Acme' }], total: 1 }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      // The server stream is wired, so `xlsx` would be deliverable: the
      // default list leaving it out is the default formats, not the path.
      exportDownload: vi.fn().mockResolvedValue(new Blob(['x'], { type: 'text/csv' })),
      getObjectSchema: vi.fn().mockResolvedValue({
        name: OBJECT,
        fields: { name: { type: 'text', label: 'Name' } },
        ...(userActions ? { userActions } : {}),
      }),
    } as any;
  }

  /**
   * The `/me/permissions` envelope for a reader of the object. `apiOperations`
   * is the server's effective set: for a caller whose sets withhold
   * `allowExport` the server annotates the entry without `export`; for one
   * holding the grant on an unrestricted object it leaves the entry
   * unannotated.
   */
  const session = (apiOperations?: string[]): MePermissionsAuthenticatedResponse => ({
    authenticated: true,
    userId: 'u1',
    tenantId: null,
    hasAnyQueue: false,
    objectsUsingQueues: [],
    positions: ['member'],
    permissionSets: ['member'],
    objects: { [OBJECT]: { allowRead: true, ...(apiOperations ? { apiOperations } : {}) } as never },
    fields: {},
  });

  async function renderList(opts: {
    compactToolbar: boolean;
    exportOptions?: ListViewSchema['exportOptions'];
    userActions?: Record<string, unknown>;
    apiOperations?: string[] | 'no-provider';
  }) {
    const ds = makeDataSource(opts.userActions);
    let tree = (
      <SchemaRendererProvider dataSource={ds}>
        <ListView
          schema={{
            type: 'list-view',
            objectName: OBJECT,
            viewType: 'grid',
            fields: ['name'],
            compactToolbar: opts.compactToolbar,
            ...(opts.exportOptions !== undefined ? { exportOptions: opts.exportOptions } : {}),
          } as ListViewSchema}
          dataSource={ds}
        />
      </SchemaRendererProvider>
    );
    if (opts.apiOperations !== undefined && opts.apiOperations !== 'no-provider') {
      tree = <MePermissionsProvider initialPermissions={session(opts.apiOperations)}>{tree}</MePermissionsProvider>;
    }
    render(tree);
    await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledWith(OBJECT));
    // The row read waits for the definition, so once it runs the verdict is the settled one.
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
  }

  const wideExport = () => screen.queryByRole('button', { name: /^export$/i });

  function displayExportEntries() {
    fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
    const panel = screen.getByTestId('view-settings-content');
    return within(panel).queryAllByTestId(/^display-export-(csv|xlsx|json)$/).map((el) => el.getAttribute('data-testid'));
  }

  it('THE CHANGE — wide toolbar: no exportOptions declared, the Export button is drawn', async () => {
    await renderList({ compactToolbar: false });
    expect(wideExport()).toBeInTheDocument();
  });

  it('THE CHANGE — Display panel: no exportOptions declared, the default formats are offered, csv and json', async () => {
    await renderList({ compactToolbar: true });
    expect(displayExportEntries()).toEqual(['display-export-csv', 'display-export-json']);
  });

  it('a caller the server serves no `export` operation (no `allowExport` grant) sees no export on an undeclared list', async () => {
    await renderList({ compactToolbar: false, apiOperations: ['get', 'list', 'aggregate', 'search'] });
    expect(wideExport()).toBeNull();
  });

  it('the same caller sees no export entry in the Display panel either', async () => {
    await renderList({ compactToolbar: true, apiOperations: ['get', 'list', 'aggregate', 'search'] });
    expect(displayExportEntries()).toEqual([]);
  });

  it('CONTROL — a caller the server serves `export` sees the Export button on an undeclared list', async () => {
    await renderList({ compactToolbar: false, apiOperations: ['get', 'list', 'aggregate', 'search', 'export'] });
    expect(wideExport()).toBeInTheDocument();
  });

  it('`exportOptions: { formats: [] }` turns the export off', async () => {
    await renderList({ compactToolbar: false, exportOptions: { formats: [] } });
    expect(wideExport()).toBeNull();
  });

  it('the object\'s `userActions.exportCsv: false` turns it off on an undeclared list', async () => {
    await renderList({ compactToolbar: false, userActions: { exportCsv: false } });
    expect(wideExport()).toBeNull();
  });

  it('CONTROL — a declared block keeps its own formats', async () => {
    await renderList({ compactToolbar: true, exportOptions: { formats: ['xlsx'] } });
    expect(displayExportEntries()).toEqual(['display-export-xlsx']);
  });

  // The grid half (`plugin-grid`, ObjectGrid.exportDefaultOn-39475): a grid
  // over an object offers Export unasked, so the list page's grid child is
  // handed `exportOptions: { formats: [] }` — the list's own toolbar, Display
  // panel and page bar stay the one export door. With the compact toolbar the
  // list draws no Export button of its own, so a drawn one is the grid's.
  it('the grid child draws no Export of its own: the list keeps the one export door', async () => {
    await renderList({ compactToolbar: true });
    await waitFor(() => expect(screen.getByText('Acme')).toBeInTheDocument());
    expect(wideExport()).toBeNull();
    expect(displayExportEntries()).toEqual(['display-export-csv', 'display-export-json']);
  });
});

// ── ListView.toolbarTrailingExportDoor-36113 ────────────────────────────────────

/**
 * objectstack#36113 — `toolbarTrailing` is handed the list's export door with
 * its tools, so a host draws 「Import / Export」 at the view bar's end. The door
 * is the export verdict the 视图设置 footer reads: absent where that footer
 * would offer no export, and its `run` is the footer's export. The footer then
 * draws no entry of its own (objectstack#46212).
 */
describe('ListView.toolbarTrailingExportDoor-36113', () => {
  restoreAfterBlock();

  function makeDataSource(userActions?: Record<string, unknown>) {
    return {
      find: vi.fn().mockResolvedValue({ data: [{ id: '1', name: 'Acme' }], total: 1 }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      exportDownload: vi.fn().mockResolvedValue(new Blob(['name\nAcme'])),
      getObjectSchema: vi.fn().mockResolvedValue({
        name: 'account',
        fields: { name: { type: 'text', label: 'Name' } },
        ...(userActions ? { userActions } : {}),
      }),
    } as any;
  }

  async function renderList(userActions?: Record<string, unknown>) {
    const ds = makeDataSource(userActions);
    const seen: Array<ListToolbarTrailingState> = [];
    render(
      <SchemaRendererProvider dataSource={ds}>
        <ListView
          schema={{
            type: 'list-view',
            objectName: 'account',
            viewType: 'grid',
            fields: ['name'],
            exportOptions: { formats: ['csv', 'json'] },
          } as ListViewSchema}
          dataSource={ds}
          toolbarTrailing={(tools, state) => {
            seen.push(state);
            return <span data-testid="host-end">{tools}{state.export ? <button type="button" data-testid="host-export" onClick={() => state.export!.run('csv')}>{state.export.formats.join(',')}</button> : null}</span>;
          }}
        />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledWith('account'));
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    return { ds, seen };
  }

  it('the host is handed the formats, and the footer beside it repeats none', async () => {
    await renderList();
    expect(await screen.findByTestId('host-export')).toHaveTextContent('csv,json');
    fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
    const panel = screen.getByTestId('view-settings-content');
    expect(within(panel).getByTestId('display-reset-button')).toBeInTheDocument();
    expect(within(panel).queryAllByTestId(/^display-export-/)).toHaveLength(0);
  });

  it('the door runs the list\'s export', async () => {
    const { ds } = await renderList();
    fireEvent.click(await screen.findByTestId('host-export'));
    await waitFor(() => expect(ds.exportDownload).toHaveBeenCalledWith('account', expect.objectContaining({ format: 'csv' })));
  });

  it('the door refuses a format it does not offer', async () => {
    const { ds, seen } = await renderList();
    await screen.findByTestId('host-export');
    const door = seen.at(-1)!.export!;
    expect(door.formats).not.toContain('xlsx');
    await act(async () => {
      door.run('xlsx');
      door.run('pdf');
    });
    expect(ds.exportDownload).not.toHaveBeenCalled();
    // The control: an offered format through the same handle does export.
    await act(async () => {
      door.run('json');
    });
    await waitFor(() => expect(ds.exportDownload).toHaveBeenCalledWith('account', expect.objectContaining({ format: 'json' })));
    expect(ds.exportDownload).toHaveBeenCalledTimes(1);
  });

  it('exportCsv false: no door, as the footer draws no entry', async () => {
    const { seen } = await renderList({ exportCsv: false });
    await screen.findByTestId('host-end');
    expect(screen.queryByTestId('host-export')).toBeNull();
    expect(seen.at(-1)?.export).toBeUndefined();
  });
});

// ── ListView.displayMenuClose-12621 ─────────────────────────────────────────────

/**
 * objectui#12621 — the list toolbar's Display menu closes once a layout is
 * chosen, and on Escape, returning focus to the Display trigger. The panel's
 * own settings keep it open: the control below clears the row colour and
 * picks a row height, and finds the panel still drawn. The panel is a menu whose rows open a second
 * level; the Layout level lists every layout as a radio, at any count.
 */
describe('ListView.displayMenuClose-12621', () => {
  restoreAfterBlock();

  const RECORDS = [{ id: '1', name: 'Acme', stage: 'won', closes: '2026-10-16', cover: 'x.png' }];

  function makeDataSource() {
    return {
      find: vi.fn().mockResolvedValue({ data: RECORDS, total: 1 }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn().mockResolvedValue({ name: 'opportunity', fields: {} }),
    };
  }

  /** Two visualizations: the switcher draws as a segmented control. */
  const TWO: ListViewSchema = {
    type: 'list-view',
    objectName: 'opportunity',
    viewType: 'grid',
    fields: ['name', 'stage'],
    kanban: { groupByField: 'stage' },
    appearance: { allowedVisualizations: ['grid', 'kanban'] },
  } as ListViewSchema;

  /** Five visualizations: the switcher draws as a nested dropdown. */
  const FIVE: ListViewSchema = {
    ...TWO,
    gallery: { coverField: 'cover' },
    calendar: { startDateField: 'closes' },
    timeline: { startDateField: 'closes' },
    appearance: { allowedVisualizations: ['grid', 'kanban', 'gallery', 'calendar', 'timeline'] },
  } as ListViewSchema;

  const STUBBED = ['object-grid', 'object-kanban', 'object-gallery', 'object-calendar', 'object-timeline'];
  let previous: Array<[string, ReturnType<typeof ComponentRegistry.get>]> = [];

  beforeEach(() => {
    previous = STUBBED.map((type) => [type, ComponentRegistry.get(type)]);
    for (const type of STUBBED) {
      ComponentRegistry.register(type, () => <div data-testid={`${type}-stub`} />);
    }
  });

  afterEach(() => {
    cleanup();
    for (const [type, impl] of previous) if (impl) ComponentRegistry.register(type, impl as any);
  });

  function mount(schema: ListViewSchema) {
    const dataSource = makeDataSource();
    render(
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ListView schema={schema} dataSource={dataSource as never} showViewSwitcher onInlineEditChange={vi.fn()} />
      </SchemaRendererProvider>,
    );
  }

  async function openDisplay(): Promise<{ trigger: HTMLElement; content: HTMLElement }> {
    await screen.findByTestId('object-grid-stub');
    const trigger = screen.getByTestId('toolbar-display-trigger');
    fireEvent.click(trigger);
    const content = await screen.findByTestId('view-settings-content');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    return { trigger, content };
  }

  async function expectClosedWithFocusOn(trigger: HTMLElement) {
    await waitFor(() => expect(screen.queryByTestId('view-settings-content')).toBeNull());
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  }

  /** Open the menu's Layout level and choose Kanban among its radios. */
  async function chooseKanban(content: HTMLElement, layouts: string[]) {
    fireEvent.click(within(content).getByTestId('options-row-layout'));
    const list = await within(content).findByTestId('view-switcher-list');
    expect(within(list).getAllByRole('radio').map((r) => r.textContent?.trim())).toEqual(layouts);
    fireEvent.click(within(list).getByRole('radio', { name: 'Kanban' }));
  }

  describe('the Display menu closes when its work is done (objectui#12621)', () => {
    it('choosing Kanban on the Layout level closes the menu and focuses the trigger', async () => {
      mount(TWO);
      const { trigger, content } = await openDisplay();
      await chooseKanban(content, ['Grid', 'Kanban']);
      await screen.findByTestId('object-kanban-stub');
      await expectClosedWithFocusOn(trigger);
    });

    it('with five layouts the level is the same list, and choosing Kanban closes the menu and focuses the trigger', async () => {
      mount(FIVE);
      const { trigger, content } = await openDisplay();
      await chooseKanban(content, ['Grid', 'Kanban', 'Gallery', 'Calendar', 'Timeline']);
      await screen.findByTestId('object-kanban-stub');
      await expectClosedWithFocusOn(trigger);
    });

    it('Escape closes the menu and focuses the trigger', async () => {
      mount(TWO);
      const { trigger, content } = await openDisplay();
      fireEvent.keyDown(within(content).getByTestId('options-row-row-height'), { key: 'Escape' });
      await expectClosedWithFocusOn(trigger);
    });

    it('control: clearing the row colour and choosing a row height keep the menu open', async () => {
      // objectstack#35684 took the last switch (Edit inline) off the menu.
      mount({ ...TWO, userActions: { rowColor: true }, rowColor: { field: 'stage', colors: {} } } as ListViewSchema);
      const { trigger, content } = await openDisplay();
      fireEvent.click(within(content).getByTestId('options-row-color'));
      fireEvent.click(await within(content).findByTestId('options-color-clear'));
      fireEvent.click(within(content).getByTestId('options-back'));
      fireEvent.click(await within(content).findByTestId('options-row-row-height'));
      fireEvent.click(await within(content).findByTestId('options-row-height-spacious'));
      await waitFor(() => expect(screen.getByTestId('toolbar-display-count')).toHaveTextContent('2'));
      expect(screen.getByTestId('view-settings-content')).toBe(content);
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
    });
  });
});

// ── ListView.inPageScroll-12463 ─────────────────────────────────────────────────

/**
 * objectui#12463 — the list's half of the bounded height chain.
 *
 * On desktop the grid's rows scroll inside the table's own box while the
 * toolbar above and the record-count footer below stay put. `ListView`'s part
 * is: a full-height flex column root, the toolbar and the footer as
 * non-scrolling siblings OUTSIDE the view body, and a view body that is the
 * column's `flex-1 min-h-0` item handing the visualization `h-full`. The
 * table's own scroll box is `data-table`'s and is pinned beside it
 * (`data-table-scroll-shadow-12463.test.tsx`); jsdom does no layout, so the
 * scrolling itself was read in a real browser and is reported on the PR.
 *
 * The grid is a stub: what is pinned here is where ListView puts it.
 */
describe('ListView.inPageScroll-12463', () => {
  restoreAfterBlock();

  const RECORDS = Array.from({ length: 50 }, (_, i) => ({ id: String(i + 1), name: `Lead ${i + 1}`, stage: 'new' }));

  function makeDataSource() {
    return {
      find: vi.fn().mockResolvedValue({ data: RECORDS, total: RECORDS.length }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn().mockResolvedValue({ name: 'lead', fields: {} }),
    };
  }

  const SCHEMA = {
    type: 'list-view',
    objectName: 'lead',
    viewType: 'grid',
    fields: ['name', 'stage'],
    kanban: { groupByField: 'stage' },
  } as ListViewSchema;

  const stubbed = ['object-grid', 'object-kanban'] as const;
  const previous: Record<string, ReturnType<typeof ComponentRegistry.get>> = {};

  beforeEach(() => {
    for (const type of stubbed) {
      previous[type] = ComponentRegistry.get(type);
      ComponentRegistry.register(type, (props: { schema?: { className?: string } }) => (
        <div data-testid={`${type}-stub`} className={props.schema?.className} />
      ));
    }
  });

  afterEach(() => {
    cleanup();
    for (const type of stubbed) {
      if (previous[type]) ComponentRegistry.register(type, previous[type] as never);
    }
  });

  function mount(schema: Partial<ListViewSchema> = {}) {
    render(
      <div className="h-[600px]">
        <SchemaRendererProvider dataSource={makeDataSource() as never}>
          <ListView schema={{ ...SCHEMA, ...schema } as ListViewSchema} dataSource={makeDataSource() as never} />
        </SchemaRendererProvider>
      </div>,
    );
  }

  function viewBodyOf(el: HTMLElement): HTMLElement {
    const body = el.closest('.min-h-0') as HTMLElement | null;
    if (!body) throw new Error('no bounded view body above the visualization');
    return body;
  }

  describe('ListView bounds the visualization between a fixed toolbar and footer (objectui#12463)', () => {
    it('grid: the body is the flex-1 min-h-0 item; toolbar above and the 50-record footer below stay outside it', async () => {
      mount();
      const grid = await screen.findByTestId('object-grid-stub');
      expect(grid).toHaveClass('h-full', 'w-full');

      const body = viewBodyOf(grid);
      expect(body).toHaveClass('flex-1', 'min-h-0', 'overflow-hidden');
      const root = body.parentElement as HTMLElement;
      expect(root).toHaveClass('flex', 'flex-col', 'h-full', 'overflow-hidden');

      const footer = await screen.findByTestId('record-count-bar');
      expect(footer).toHaveTextContent('50');
      expect(footer).toHaveClass('shrink-0');
      expect(footer.parentElement).toBe(root);
      expect(body.contains(footer)).toBe(false);
      expect(body.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      const toolbar = document.querySelector('[data-print-hide]') as HTMLElement;
      expect(toolbar).not.toBeNull();
      expect(body.contains(toolbar)).toBe(false);
      expect(body.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    });

    it('a non-grid visualization (kanban) sits in the same body, unchanged, with no table scroll box', async () => {
      mount({ viewType: 'kanban' } as Partial<ListViewSchema>);
      const board = await screen.findByTestId('object-kanban-stub');
      expect(board).toHaveClass('h-full', 'w-full');
      expect(viewBodyOf(board)).toHaveClass('flex-1', 'min-h-0', 'overflow-hidden');
      expect(document.querySelector('[data-testid="data-table-scroll-box"]')).toBeNull();
    });
  });
});

// ── ListView.nameFieldSelect-13116 ───────────────────────────────────────────

/**
 * objectui#13116 — an ungrouped list asks for the object's declared
 * `nameField`.
 *
 * The bulk confirm step (`plugin-grid` `BulkActionDialog`, objectui#13107)
 * names each affected record from the rows the grid holds: the declared
 * `nameField` value when the row carries it, else the resolver's
 * `Record #ID` floor. An ungrouped list's rows come from `ListView`'s own
 * fetch, and its `$select` harvest had no arm for `nameField`, so a list whose
 * columns omit it fetched rows without it and the step listed `Record #ID`.
 *
 * A grouped grid that owns its fetch projects through `ObjectGrid`'s
 * `getSelectFields`, pinned with the real dialog in plugin-grid's
 * `bulkConfirmNameField-13107.test.tsx`. plugin-list does not depend on
 * plugin-grid, so a stub grid stands in here and the confirm step's name is
 * asked of the rule that step applies, against the rows the grid is handed:
 * the declared value via `recordDisplayValueAt(row, declaredNameField(def))`,
 * then `getRecordDisplayName`.
 *
 * What is pinned:
 *   - a formula `nameField` that is not a column is in `$select`, is not drawn
 *     as a column, and the rows handed to the grid name each record;
 *   - control: an object with no `nameField` sends the same `$select` as
 *     before;
 *   - control: a `nameField` that is a column is sent once.
 */
describe('ListView.nameFieldSelect-13116', () => {
  restoreAfterBlock();

  const CONTACT = 'crm_contact';
  const NOTE = 'crm_note';

  const contactDef = {
    name: CONTACT,
    label: 'Contact',
    nameField: 'full_name',
    fields: {
      id: { name: 'id', type: 'text' },
      first_name: { name: 'first_name', type: 'text', label: 'First Name' },
      last_name: { name: 'last_name', type: 'text', label: 'Last Name' },
      title: { name: 'title', type: 'text', label: 'Title' },
      full_name: { name: 'full_name', type: 'formula', label: 'Full Name', expression: "first_name + ' ' + last_name" },
    },
  };

  // The same shape with no declared pointer: the control.
  const noteDef = {
    name: NOTE,
    label: 'Note',
    fields: {
      id: { name: 'id', type: 'text' },
      subject: { name: 'subject', type: 'text', label: 'Subject' },
      body: { name: 'body', type: 'text', label: 'Body' },
      full_name: { name: 'full_name', type: 'text', label: 'Full Name' },
    },
  };

  const CONTACT_ROWS = [
    { id: 'c1', first_name: 'John', last_name: 'Smith', title: 'VP of Engineering', full_name: 'John Smith' },
    { id: 'c2', first_name: 'Marcus', last_name: 'Reed', title: 'Director of Commercial Systems', full_name: 'Marcus Reed' },
  ];
  const NOTE_ROWS = [{ id: 'n1', subject: 'Kickoff', body: 'Agenda', full_name: 'unused' }];

  let lastGridProps: any = null;
  let prevObjectGrid: any;
  beforeAll(() => {
    prevObjectGrid = ComponentRegistry.get('object-grid');
    ComponentRegistry.register('object-grid', (props: any) => {
      lastGridProps = props;
      return <div data-testid="grid-stub" />;
    });
  });
  afterAll(() => {
    if (prevObjectGrid) ComponentRegistry.register('object-grid', prevObjectGrid);
    else ComponentRegistry.unregister('object-grid');
  });

  /** Honours `$select` the way a server does: a row carries the selected keys only. */
  const makeDataSource = (def: Record<string, unknown>, rows: Array<Record<string, unknown>>) =>
    ({
      find: vi.fn(async (_object: string, params: Record<string, any>) => {
        const select = params?.$select as string[] | undefined;
        const data = rows.map((row) =>
          select ? Object.fromEntries(select.filter((k) => k in row).map((k) => [k, row[k]])) : { ...row },
        );
        return { data, total: data.length };
      }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async (name: string) => (name === def.name ? def : null)),
    }) as any;

  async function mount(def: Record<string, unknown>, rows: Array<Record<string, unknown>>, columns: string[]) {
    const dataSource = makeDataSource(def, rows);
    render(
      <SchemaRendererProvider dataSource={dataSource}>
        <ListView
          // Read-only: an editable list also asks for `updated_at` (concurrencyTokenProjection-12292 above).
          schema={{ type: 'list-view', objectName: def.name as string, viewType: 'grid', columns, userActions: { editInline: false } } as any}
          dataSource={dataSource}
        />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
    const raw = (dataSource.find.mock.calls.at(-1)?.[1]?.$select as string[] | undefined) ?? [];
    return { raw, select: [...raw].sort() };
  }

  /** The rows the grid was handed, once it has been handed some. */
  async function gridRows(): Promise<Array<Record<string, unknown>>> {
    await waitFor(() => expect(Array.isArray(lastGridProps?.data) && lastGridProps.data.length > 0).toBe(true));
    return lastGridProps.data;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    lastGridProps = null;
  });
  afterEach(() => {
    cleanup();
    lastGridProps = null;
  });

  describe('ListView — an ungrouped list asks for the declared nameField (objectui#13116)', () => {
    it('asks for a formula nameField no column shows, does not draw it, and the rows name each record', async () => {
      const { select } = await mount(contactDef, CONTACT_ROWS, ['first_name', 'last_name', 'title']);
      expect(select).toEqual(['first_name', 'full_name', 'id', 'last_name', 'title']);

      // Fetched, never drawn: the grid's columns are the authored three.
      const drawn = (lastGridProps?.columns ?? lastGridProps?.fields ?? []) as unknown[];
      expect(JSON.stringify(drawn)).not.toContain('full_name');

      // The confirm step's rule: the declared value when the row carries it.
      const rows = await gridRows();
      expect(rows.map((row) => recordDisplayValueAt(row, declaredNameField(contactDef)))).toEqual(['John Smith', 'Marcus Reed']);
      expect(rows.map((row) => getRecordDisplayName(contactDef, row))).toEqual(['John Smith', 'Marcus Reed']);
    });

    it('control: an object with no nameField sends the same $select as before', async () => {
      const { select } = await mount(noteDef, NOTE_ROWS, ['subject', 'body']);
      expect(select).toEqual(['body', 'id', 'subject']);
    });

    it('control: a nameField that is a column is sent once', async () => {
      const { raw } = await mount(contactDef, CONTACT_ROWS, ['full_name', 'title']);
      expect(raw.filter((f) => f === 'full_name')).toHaveLength(1);
      expect([...raw].sort()).toEqual(['full_name', 'id', 'title']);
    });
  });
});

// ── ListView.highlightFieldsSelect-37891 ───────────────────────────────────────

/**
 * objectstack#37891 — an ungrouped list asks for the object's
 * `highlightFields` (ADR-0085). A board whose view leaves it no card field
 * draws them, and so does the phone card of a list that declares no columns
 * (objectstack#45792); without this arm those rows arrived without the values.
 * Fetched, never drawn as columns. A grouped grid
 * that owns its fetch projects through `ObjectGrid`'s `getSelectFields`,
 * pinned in plugin-grid's `phoneCardAmount-34615.test.tsx`.
 *
 * Directions on the base tree, measured by reverting the fix:
 *   a highlighted field no column shows is in `$select`, not drawn    RED
 *   control: an object with no highlightFields sends the same select GREEN
 */
describe('ListView.highlightFieldsSelect-37891', () => {
  restoreAfterBlock();

  const LINE = 'crm_sales_order_line';
  const lineFields = {
    id: { name: 'id', type: 'text' },
    product_title: { name: 'product_title', type: 'text', label: 'Product Title' },
    quantity: { name: 'quantity', type: 'number', label: 'Quantity' },
    unit_price: { name: 'unit_price', type: 'currency', label: 'Sales Price' },
    discount: { name: 'discount', type: 'percent', label: 'Discount %' },
    total_price: { name: 'total_price', type: 'formula', returnType: 'currency', label: 'Total', expression: 'record.quantity * record.unit_price' },
  };
  const ROWS = [{ id: 'l1', product_title: 'Workshop', quantity: 2, unit_price: 6000, discount: 10, total_price: 10800 }];

  let lastGridProps: any = null;
  let prevObjectGrid: any;
  beforeAll(() => {
    prevObjectGrid = ComponentRegistry.get('object-grid');
    ComponentRegistry.register('object-grid', (props: any) => {
      lastGridProps = props;
      return <div data-testid="grid-stub" />;
    });
  });
  afterAll(() => {
    if (prevObjectGrid) ComponentRegistry.register('object-grid', prevObjectGrid);
    else ComponentRegistry.unregister('object-grid');
  });
  beforeEach(() => {
    vi.clearAllMocks();
    lastGridProps = null;
  });
  afterEach(() => {
    cleanup();
    lastGridProps = null;
  });

  async function mount(def: Record<string, unknown>, columns: string[]) {
    const dataSource = {
      find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async (name: string) => (name === def.name ? def : null)),
    } as any;
    render(
      <SchemaRendererProvider dataSource={dataSource}>
        <ListView
          schema={{ type: 'list-view', objectName: def.name as string, viewType: 'grid', columns, userActions: { editInline: false } } as any}
          dataSource={dataSource}
        />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
    return [...((dataSource.find.mock.calls.at(-1)?.[1]?.$select as string[] | undefined) ?? [])].sort();
  }

  it('asks for a highlighted field no column shows, and does not draw it as a column', async () => {
    const def = { name: LINE, nameField: 'product_title', highlightFields: ['total_price', 'quantity', 'unit_price', 'discount'], fields: lineFields };
    const select = await mount(def, ['product_title', 'quantity', 'unit_price']);
    expect(select).toEqual(['discount', 'id', 'product_title', 'quantity', 'total_price', 'unit_price']);
    const drawn = (lastGridProps?.columns ?? lastGridProps?.fields ?? []) as unknown[];
    expect(JSON.stringify(drawn)).not.toContain('total_price');
  });

  it('control: an object with no highlightFields sends the same $select as before', async () => {
    const def = { name: LINE, nameField: 'product_title', fields: lineFields };
    const select = await mount(def, ['product_title', 'quantity', 'unit_price']);
    expect(select).toEqual(['id', 'product_title', 'quantity', 'unit_price']);
  });
});

// ── ListView.recordDrawerCount-27545 ────────────────────────────────────────────

/**
 * objectstack#27545 — a list under an open record counts its records once,
 * and objectstack#28915 — that count is the list's own.
 *
 * The split pane narrowed the list beside it and printed the count under it
 * (its `record-count-footer`, objectui#10636), so `ListView`'s bar held its
 * count back while a pane narrowed the list. The split pane retired: a record
 * opens in the drawer over the list, which keeps its full width, so the bar
 * prints the count whether or not a record is open (the drawer publishes the
 * open row, `ActiveListRecordProvider`), beside the grid's column summaries.
 */
describe('ListView.recordDrawerCount-27545', () => {
  restoreAfterBlock();

  const OBJECT = 'account';
  const FIELDS = {
    name: { type: 'text', label: 'Name' },
    employees: { type: 'number', label: 'Number of Employees' },
  };
  const ROWS = Array.from({ length: 4 }, (_, i) => ({ id: `a${i}`, name: `Acme ${i}`, employees: 10 }));
  const SUMMARIES = [{ key: 'employees', header: 'Number of Employees', label: 'Avg: 10' }];

  function GridProbe(props: { onColumnSummaryChange?: (s: typeof SUMMARIES | null) => void }) {
    const { onColumnSummaryChange } = props;
    const [summaries, setSummaries] = React.useState<typeof SUMMARIES | null>(null);
    React.useEffect(() => {
      onColumnSummaryChange?.(summaries);
    }, [onColumnSummaryChange, summaries]);
    return <button type="button" data-testid="grid-probe" onClick={() => setSummaries(SUMMARIES)} />;
  }

  beforeAll(() => {
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn() as never;
    }
  });
  beforeEach(() => {
    ComponentRegistry.register('object-grid', GridProbe as never);
  });
  afterEach(() => {
    ComponentRegistry.unregister?.('object-grid');
    cleanup();
  });

  function renderList(openRecordId: string | null) {
    const ds = {
      find: vi.fn(async () => ({ data: ROWS, total: ROWS.length, hasMore: false })),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async (name: string) => ({ name, label: 'Account', fields: FIELDS })),
    };
    const schema = {
      type: 'list-view',
      objectName: OBJECT,
      viewType: 'grid',
      columns: ['name', 'employees'],
    } as unknown as ListViewSchema;
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <SchemaRendererProvider dataSource={ds as never}>
          <ActiveListRecordProvider recordId={openRecordId}>
            <ListView schema={schema} dataSource={ds as never} />
          </ActiveListRecordProvider>
        </SchemaRendererProvider>
      </I18nProvider>,
    );
    return ds;
  }

  describe('ListView under the record drawer counts its records once (objectstack#27545, objectstack#28915)', () => {
    it('CONTROL — no record open: the bar prints the count', async () => {
      renderList(null);
      const bar = await screen.findByTestId('record-count-bar');
      await waitFor(() => expect(within(bar).getByText('4 records')).toBeInTheDocument());
    });

    it('a record open in the drawer: the bar still prints the count', async () => {
      renderList('a1');
      const bar = await screen.findByTestId('record-count-bar');
      await waitFor(() => expect(within(bar).getByText('4 records')).toBeInTheDocument());
    });

    // objectstack#35548 — the column summaries left this bar: the grid draws
    // them as its table's own last row, each under its column, so the list
    // hands it no `onColumnSummaryChange` and the bar holds the count alone.
    it('a record open in the drawer: the bar holds the count alone; the summaries are the grid\'s own row', async () => {
      renderList('a1');
      (await screen.findByTestId('grid-probe')).click();
      const bar = await screen.findByTestId('record-count-bar');
      await waitFor(() => expect(within(bar).getByText('4 records')).toBeInTheDocument());
      expect(within(bar).queryByTestId('record-count-summaries')).toBeNull();
    });
  });
});

// ── ListView.resetSortToDefaultNoProviderFallback ────────────────────────────

/**
 * `ListView`'s reset-to-declared-sort control resolves to ENGLISH when no
 * `I18nProvider` is mounted — objectui#4396.
 *
 * `list.resetSortToDefault` is one of the six keys PR #4372's census measured
 * as reading **outside** its hook's defaults table with **no inline
 * `defaultValue`** at the call site. #4372 taught `createSafeTranslation`'s
 * fallback to honour an inline default, which fixed the other 20 outside-table
 * keys; these six carry neither, so until this card they fell through to
 * `fallbackT`'s last resort — the raw key. The control in the sort popover was
 * labelled `list.resetSortToDefault`.
 *
 * The call site is bare on purpose and stays bare
 * (`t('list.resetSortToDefault')`, `ListView.tsx`); the fix is the row in
 * `LIST_DEFAULT_TRANSLATIONS`, byte-identical to `en.list.resetSortToDefault`.
 * That table is the same one objectui#4294 pinned byte-for-byte one row above,
 * for the same reason: on a provider-less host it is this copy that renders.
 *
 * Direction: this file was RED before the change (the button's accessible name
 * was the raw key) and is GREEN after.
 *
 * ── Why this is its own FILE, not a describe block ────────────────────────
 * `createI18n` calls `instance.use(initReactI18next)`, and `initReactI18next`
 * registers that instance as **react-i18next's module-global default**. The
 * registration survives unmount and `cleanup()`, so one `<I18nProvider>` mount
 * anywhere in a file silently resolves every later "no provider" render in that
 * same file against it — a green-looking file that asserts nothing about the
 * fallback. Vitest's `dom` project runs with `isolate: true`, so a file that
 * never mounts a provider gets a genuinely clean global. Keep it that way:
 * **do not import or mount `I18nProvider` here.**
 *
 * Folded into the shared harness (objectstack#29469), where other blocks do
 * mount an `I18nProvider`: that no longer reaches this block.
 * `vitest.setup.i18n-global.ts` (objectui#4514) puts react-i18next's global
 * back to the pointer the file inherited after every test, so each test here
 * still renders with no global instance at all, exactly as this file did.
 */
describe('ListView.resetSortToDefaultNoProviderFallback', () => {
  restoreAfterBlock();

  const objectDef = {
    name: 'projects',
    label: 'Projects',
    fields: {
      name: { type: 'text', label: 'Name' },
      plan_start_date: { type: 'date', label: 'Plan Start Date' },
      status: { type: 'select', label: 'Status' },
    },
  };

  // Rows matter: with an empty result set ListView renders `DataEmptyState`
  // instead of the grid, and the toolbar the sort popover hangs off never mounts.
  const ROWS = [
    { id: 'p-1', name: 'Alpha', plan_start_date: '2026-01-01', status: 'open' },
    { id: 'p-2', name: 'Beta', plan_start_date: '2026-02-01', status: 'done' },
  ];

  /**
   * The control renders only when the view DECLARES a sort — with nothing
   * declared there is no default to return to, so the fixture must declare one.
   */
  const DECLARED_SORT = [
    { field: 'plan_start_date', order: 'asc' },
    { field: 'name', order: 'asc' },
  ];

  let prevObjectGrid: ReturnType<typeof ComponentRegistry.get>;

  beforeAll(() => {
    // plugin-grid is not a dependency of plugin-list (that would be a cycle), so
    // the grid is stubbed — the same device the neighbouring sort tests use.
    prevObjectGrid = ComponentRegistry.get('object-grid');
    ComponentRegistry.register('object-grid', () => <div data-testid="grid-stub" />);
  });

  afterAll(() => {
    if (prevObjectGrid) ComponentRegistry.register('object-grid', prevObjectGrid);
    else ComponentRegistry.unregister('object-grid');
  });

  afterEach(() => cleanup());

  async function openSortPanel() {
    const dataSource = {
      find: vi.fn().mockResolvedValue({ data: ROWS, total: ROWS.length }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn().mockResolvedValue(objectDef),
    };
    render(
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ListView
          schema={
            {
              type: 'list-view',
              objectName: 'projects',
              viewType: 'grid',
              columns: ['name', 'plan_start_date', 'status'],
              sort: DECLARED_SORT,
            } as unknown as ListViewSchema
          }
          dataSource={dataSource as never}
        />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(dataSource.getObjectSchema).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /^sort/i }));
    await openAdvancedSort();
  }

  describe('ListView reset-sort control — English fallback with no provider (objectui#4396)', () => {
    it('names the reset control in English, never the raw key', async () => {
      await openSortPanel();

      const reset = screen.getByTestId('sort-reset-default');
      expect(reset.textContent).toBe('Reset to view default');
      expect(reset.textContent).not.toBe('list.resetSortToDefault');
    });

    it('leaves no `list.` raw key anywhere in the sort popover', async () => {
      // Non-vacuity: `Sort Records` (already in the table) proves the popover is
      // genuinely mounted, so the absence below is a fact about the keys rather
      // than about an empty DOM.
      await openSortPanel();

      expect(screen.getByText('Sort Records')).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/list\.[a-zA-Z]/);
    });
  });
});

// ── ListView.rowAdornment-13330 ─────────────────────────────────────────────────

/**
 * objectui#13330 — `rowAdornment`, the host prop the console's Users list sets
 * on a managed environment, reaches the grid as the grid's own `rowAdornment`
 * (a React prop a host passes, never a view key), and only the grid: a board
 * draws no title cell to put it beside. The control mounts the same schema
 * without the prop and the grid is handed none.
 */
describe('ListView.rowAdornment-13330', () => {
  restoreAfterBlock();

  const GRID = { type: 'list-view', objectName: 'sys_user', viewType: 'grid', fields: ['name'] } as ListViewSchema;
  const BOARD = {
    type: 'list-view',
    objectName: 'sys_user',
    viewType: 'kanban',
    fields: ['name'],
    kanban: { groupBy: 'status' },
  } as unknown as ListViewSchema;

  let gridProps: Record<string, unknown> | undefined;
  let boardProps: Record<string, unknown> | undefined;
  let previousGrid: ReturnType<typeof ComponentRegistry.get>;
  let previousBoard: ReturnType<typeof ComponentRegistry.get>;

  function mount(schema: ListViewSchema, props: Record<string, unknown> = {}) {
    const dataSource = {
      find: vi.fn().mockResolvedValue({ data: [{ id: '1', name: 'Ada', status: 'active' }], total: 1 }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn().mockResolvedValue({
        name: 'sys_user',
        fields: { name: { type: 'text' }, status: { type: 'select', options: [{ value: 'active', label: 'Active' }] } },
      }),
    };
    render(
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ListView schema={schema} dataSource={dataSource as never} {...props} />
      </SchemaRendererProvider>,
    );
  }

  beforeEach(() => {
    gridProps = undefined;
    boardProps = undefined;
    previousGrid = ComponentRegistry.get('object-grid');
    previousBoard = ComponentRegistry.get('object-kanban');
    ComponentRegistry.register('object-grid', (props: any) => {
      gridProps = props;
      return <div data-testid="grid-stub" />;
    });
    ComponentRegistry.register('object-kanban', (props: any) => {
      boardProps = props;
      return <div data-testid="board-stub" />;
    });
  });

  afterEach(() => {
    cleanup();
    if (previousGrid) ComponentRegistry.register('object-grid', previousGrid as any);
    if (previousBoard) ComponentRegistry.register('object-kanban', previousBoard as any);
  });

  describe('ListView rowAdornment reaches the grid (objectui#13330)', () => {
    it('the grid is handed the host’s function as its own rowAdornment', async () => {
      const rowAdornment = vi.fn(() => null);
      mount(GRID, { rowAdornment });
      await screen.findByTestId('grid-stub');
      expect(gridProps?.rowAdornment).toBe(rowAdornment);
    });

    it('a board is not handed it', async () => {
      mount(BOARD, { rowAdornment: vi.fn(() => null) });
      await screen.findByTestId('board-stub');
      expect(boardProps).toBeDefined();
      expect(boardProps && 'rowAdornment' in boardProps).toBe(false);
    });

    it('CONTROL — without the prop the grid is handed none', async () => {
      mount(GRID);
      await screen.findByTestId('grid-stub');
      expect(gridProps).toBeDefined();
      expect(gridProps && 'rowAdornment' in gridProps).toBe(false);
    });
  });
});

// ── ListView.setupChrome-12606 ──────────────────────────────────────────────────

/**
 * objectui#12606 — the console's Setup app opened its record lists without the
 * `#` numbers through a host prop, `defaultRowNumbers`. objectstack#35663 took
 * row numbers off every list, so the prop is gone: no list hands the grid row
 * numbers, and the Display control still draws (the maintainer's ruling C on
 * #12606 withdrew the Display hide rule).
 */
describe('ListView.setupChrome-12606', () => {
  restoreAfterBlock();

  const SCHEMA = {
    type: 'list-view',
    objectName: 'sys_user',
    viewType: 'grid',
    fields: ['name'],
  } as ListViewSchema;

  let gridProps: Record<string, unknown> | undefined;
  let previousGrid: ReturnType<typeof ComponentRegistry.get>;

  function mount(props: Record<string, unknown> = {}) {
    const dataSource = {
      find: vi.fn().mockResolvedValue({ data: [{ id: '1', name: 'Ada' }], total: 1 }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn().mockResolvedValue({ name: 'sys_user', fields: {} }),
    };
    render(
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ListView schema={SCHEMA} dataSource={dataSource as never} {...props} />
      </SchemaRendererProvider>,
    );
  }

  beforeEach(() => {
    gridProps = undefined;
    previousGrid = ComponentRegistry.get('object-grid');
    ComponentRegistry.register('object-grid', (props: any) => {
      gridProps = props;
      return <div data-testid="grid-stub" />;
    });
  });

  afterEach(() => {
    cleanup();
    if (previousGrid) ComponentRegistry.register('object-grid', previousGrid as any);
  });

  describe('no list numbers its rows (objectui#12606, objectstack#35663)', () => {
    it('the grid is handed no row numbers; Display still draws, and nothing counts as changed', async () => {
      mount();
      await screen.findByTestId('grid-stub');
      expect(gridProps).toBeDefined();
      expect(gridProps).not.toHaveProperty('showRowNumbers');
      expect(screen.getByTestId('toolbar-display-trigger')).toBeTruthy();
      expect(screen.queryByTestId('toolbar-display-count')).toBeNull();
    });
  });
});

// ── ListView.headerMenuHide-35955 ───────────────────────────────────────────────

/**
 * objectstack#35955 — "Hide column" in the grid's column menu is the same
 * choice as the eye in the hide-fields lists. The grid hands the column's
 * field back (`onColumnHide`, pinned through the real grid and table in
 * plugin-grid's `ObjectGrid.headerMenuHide-35955.test.tsx`); here: the list
 * writes it through the eye's own writer, so its host hears it on
 * `onHiddenFieldsChange` (the console holds it in the list's draft, which is
 * what draws Discard and Save) and the grid is handed the columns without it.
 * An added column leaves the reader's added fields, as unticking it does. A
 * key naming no column the list draws reports nothing.
 *
 * plugin-grid is not a dependency of plugin-list, so a stub `object-grid`
 * captures what ListView hands it.
 */
describe('ListView.headerMenuHide-35955', () => {
  restoreAfterBlock();

  const OBJECT = 'meeting_35955';
  const DEFINITION = {
    name: OBJECT,
    label: 'Meeting',
    fields: {
      name: { type: 'text', label: 'Name' },
      meeting_date: { type: 'date', label: 'Date' },
      location: { type: 'text', label: 'Location' },
      room: { type: 'text', label: 'Room' },
    },
  };

  let gridProps: any = null;
  let previousGrid: ReturnType<typeof ComponentRegistry.get>;
  beforeAll(() => {
    previousGrid = ComponentRegistry.get('object-grid');
    ComponentRegistry.register('object-grid', (props: any) => {
      gridProps = props;
      return <div data-testid="grid-stub" />;
    });
  });
  afterAll(() => {
    if (previousGrid) ComponentRegistry.register('object-grid', previousGrid);
  });
  beforeEach(() => { gridProps = null; });

  const drawn = () => (gridProps?.columns ?? []).map((c: any) => (typeof c === 'string' ? c : c.field));

  function mount(opts: { hiddenFields?: string[]; added?: string[] } = {}) {
    const onHiddenFieldsChange = vi.fn();
    const onAddedFieldsChange = vi.fn();
    const dataSource = {
      find: vi.fn().mockResolvedValue({ data: [{ id: '1', name: 'A' }], total: 1 }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async () => structuredClone(DEFINITION)),
    };
    const schema = {
      type: 'list-view',
      objectName: OBJECT,
      viewType: 'grid',
      columns: ['name', 'meeting_date', 'location', ...(opts.added ?? [])],
      ...(opts.hiddenFields ? { hiddenFields: opts.hiddenFields } : {}),
    } as unknown as ListViewSchema;
    render(
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ListView
          schema={schema}
          dataSource={dataSource as never}
          onHiddenFieldsChange={onHiddenFieldsChange}
          onAddedFieldsChange={onAddedFieldsChange}
          addedFields={opts.added ?? []}
        />
      </SchemaRendererProvider>,
    );
    return { onHiddenFieldsChange, onAddedFieldsChange, dataSource };
  }

  async function hideFromMenu(field: string) {
    await waitFor(() => expect(typeof gridProps?.onColumnHide).toBe('function'));
    await act(async () => { gridProps.onColumnHide(field); });
  }

  it('hands the grid the column menu\'s hide, and reports it as the eye does: the hidden list, the column gone', async () => {
    const { onHiddenFieldsChange } = mount();
    await waitFor(() => expect(drawn()).toEqual(['name', 'meeting_date', 'location']));
    await hideFromMenu('location');
    expect(onHiddenFieldsChange.mock.calls.at(-1)![0]).toEqual(['location']);
    await waitFor(() => expect(drawn()).toEqual(['name', 'meeting_date']));
  });

  it('adds to the columns already hidden, and hiding a hidden one again reports nothing', async () => {
    const { onHiddenFieldsChange } = mount({ hiddenFields: ['meeting_date'] });
    await waitFor(() => expect(drawn()).toEqual(['name', 'location']));
    await hideFromMenu('location');
    expect(onHiddenFieldsChange).toHaveBeenCalledTimes(1);
    expect([...onHiddenFieldsChange.mock.calls[0][0]].sort()).toEqual(['location', 'meeting_date']);
    await hideFromMenu('meeting_date');
    expect(onHiddenFieldsChange).toHaveBeenCalledTimes(1);
  });

  it('a column the reader added leaves their added fields instead of being hidden', async () => {
    const { onHiddenFieldsChange, onAddedFieldsChange } = mount({ added: ['room'] });
    await waitFor(() => expect(drawn()).toContain('room'));
    await hideFromMenu('room');
    expect(onAddedFieldsChange.mock.calls.at(-1)![0]).toEqual([]);
    expect(onHiddenFieldsChange).not.toHaveBeenCalled();
  });

  it('a key that names no column the list draws reports nothing', async () => {
    const { onHiddenFieldsChange, onAddedFieldsChange } = mount();
    await waitFor(() => expect(drawn()).toEqual(['name', 'meeting_date', 'location']));
    await hideFromMenu('_row_number');
    expect(onHiddenFieldsChange).not.toHaveBeenCalled();
    expect(onAddedFieldsChange).not.toHaveBeenCalled();
    expect(drawn()).toEqual(['name', 'meeting_date', 'location']);
  });
});

// ── ListView.groupPickerUnstored-32631 ──────────────────────────────────────────

/**
 * objectstack#32631 — the server refuses a group key naming a VIRTUAL field
 * (a `formula`: computed on read, no stored column) with `400 INVALID_FIELD`.
 * Two halves are pinned here, each beside its control:
 *
 *   - neither Group editor offers such a field (the wide toolbar's Group panel
 *     and the Display popover's Group section); a stored field is still
 *     offered;
 *   - a grouping the READER brought (laid over the view's own, as the console
 *     lays a URL grouping) that names one is left out of the query: the grid
 *     is handed the grouping without it, a notice says so, and its button
 *     writes that grouping back. A grouping the VIEW declares is handed down
 *     as declared, so its refusal stays the grid's error.
 */
describe('ListView.groupPickerUnstored-32631', () => {
  restoreAfterBlock();

  const OBJECT = 'leave_32631';
  const TITLE = { field: 'display_title', order: 'asc' as const, collapsed: false };
  const STATUS = { field: 'status', order: 'asc' as const, collapsed: false };

  // objectstack#36204 — the Group editors offer select-like fields only, so
  // the stored fields here are selects: the formula is what these pins are
  // about, and a select formula (`returnType`) is still a formula.
  const objectDef = (titleType: 'formula' | 'text' | 'select') => ({
    name: OBJECT,
    fields: {
      display_title: { type: titleType, label: 'Title', ...(titleType === 'formula' ? { expression: 'subject' } : {}) },
      subject: { type: 'select', label: 'Subject' },
      status: { type: 'select', label: 'Status' },
    },
  });

  let gridProps: any;
  let previousGrid: ReturnType<typeof ComponentRegistry.get>;

  function mount(opts: {
    titleType?: 'formula' | 'text' | 'select';
    compactToolbar?: boolean;
    grouping?: { fields: Array<typeof TITLE> };
    viewGrouping?: { fields: Array<typeof TITLE> } | undefined;
  } = {}) {
    const dataSource = {
      find: vi.fn().mockResolvedValue({ data: [{ id: '1', subject: 'Leave', status: 'open' }], total: 1 }),
      queryGroupHeaders: vi.fn().mockResolvedValue([]),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn().mockResolvedValue(objectDef(opts.titleType ?? 'formula')),
    };
    const onGroupingChange = vi.fn();
    const schema = {
      type: 'list-view',
      objectName: OBJECT,
      viewType: 'grid',
      columns: ['display_title', 'subject', 'status'],
      compactToolbar: opts.compactToolbar ?? false,
      ...(opts.grouping ? { grouping: opts.grouping } : {}),
    } as unknown as ListViewSchema;
    render(
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ListView
          schema={schema}
          dataSource={dataSource as never}
          onGroupingChange={onGroupingChange}
          viewDefaults={{ grouping: opts.viewGrouping } as never}
        />
      </SchemaRendererProvider>,
    );
    return { onGroupingChange };
  }

  async function openOptions(trigger: HTMLElement): Promise<string[]> {
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const listbox = await screen.findByRole('listbox');
    return within(listbox).getAllByRole('option').map((o) => o.textContent ?? '');
  }

  beforeEach(() => {
    gridProps = undefined;
    previousGrid = ComponentRegistry.get('object-grid');
    ComponentRegistry.register('object-grid', (props: any) => {
      gridProps = props;
      return <div data-testid="grid-stub" />;
    });
  });

  afterEach(() => {
    cleanup();
    if (previousGrid) ComponentRegistry.register('object-grid', previousGrid as any);
  });

  describe('the Group editors do not offer a formula field (objectstack#32631)', () => {
    // objectstack#36204 — "Add group field" groups by nothing yet: it opens
    // the field dropdown, and that list is the one these pins read.
    async function addAndRead(scope: { getByTestId: (id: string) => HTMLElement }): Promise<string[]> {
      fireEvent.click(scope.getByTestId('grouping-add'));
      const listbox = await screen.findByRole('listbox');
      return within(listbox).getAllByRole('option').map((o) => o.textContent ?? '');
    }

    it('the toolbar Group panel: "Add group field" lists stored fields only, and the pick is the level', async () => {
      const { onGroupingChange } = mount();
      await screen.findByTestId('grid-stub');
      fireEvent.click(screen.getByRole('button', { name: /group/i }));
      await screen.findByTestId('group-field-list');
      expect(await addAndRead(screen)).toEqual(['Subject', 'Status']);
      expect(onGroupingChange).not.toHaveBeenCalled();
      fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Subject' }));
      expect(onGroupingChange).toHaveBeenLastCalledWith({ fields: [{ field: 'subject', order: 'asc', collapsed: false }] });
      expect(await openOptions(screen.getByTestId('grouping-field-0'))).toEqual(['Subject', 'Status']);
    });

    it('the Display popover\'s Group level offers the same', async () => {
      const { onGroupingChange } = mount({ compactToolbar: true });
      await screen.findByTestId('grid-stub');
      fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
      const content = await screen.findByTestId('view-settings-content');
      fireEvent.click(within(content).getByTestId('options-row-group'));
      await within(content).findByTestId('grouping-add');
      expect(await addAndRead(within(content))).toEqual(['Subject', 'Status']);
      expect(onGroupingChange).not.toHaveBeenCalled();
    });

    it('CONTROL — the same field stored (a `select`) is offered first', async () => {
      const { onGroupingChange } = mount({ titleType: 'select' });
      await screen.findByTestId('grid-stub');
      fireEvent.click(screen.getByRole('button', { name: /group/i }));
      await screen.findByTestId('group-field-list');
      expect(await addAndRead(screen)).toEqual(['Title', 'Subject', 'Status']);
      fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Title' }));
      expect(onGroupingChange).toHaveBeenLastCalledWith({ fields: [TITLE] });
      expect(await openOptions(screen.getByTestId('grouping-field-0'))).toEqual(['Title', 'Subject', 'Status']);
    });
  });

  describe('a refused grouping the reader brought falls back to the list without it (objectstack#32631)', () => {
    it('a grouping by the formula alone: the grid is handed no grouping, the notice names the field, and its button clears it', async () => {
      const { onGroupingChange } = mount({ grouping: { fields: [TITLE] }, viewGrouping: undefined });
      await screen.findByTestId('grid-stub');
      expect(gridProps.schema.grouping).toBeUndefined();
      const notice = screen.getByTestId('list-grouping-unstored-notice');
      expect(notice.getAttribute('role')).toBe('status');
      expect(notice.textContent).toContain('Title');
      fireEvent.click(within(notice).getByTestId('list-grouping-unstored-remove'));
      expect(onGroupingChange).toHaveBeenCalledTimes(1);
      expect(onGroupingChange).toHaveBeenCalledWith(undefined);
    });

    it('a stored level beside it is kept: the grid groups by that level, and the button writes it alone', async () => {
      const { onGroupingChange } = mount({ grouping: { fields: [STATUS, TITLE] }, viewGrouping: undefined });
      await screen.findByTestId('grid-stub');
      await waitFor(() => expect(gridProps.schema.grouping?.fields).toEqual([STATUS]));
      fireEvent.click(screen.getByTestId('list-grouping-unstored-remove'));
      expect(onGroupingChange).toHaveBeenCalledWith({ fields: [STATUS] });
    });

    it('CONTROL — the VIEW declares that grouping: it is handed down as declared, and no notice is drawn', async () => {
      mount({ grouping: { fields: [TITLE] }, viewGrouping: { fields: [TITLE] } });
      await screen.findByTestId('grid-stub');
      expect(gridProps.schema.grouping?.fields).toEqual([TITLE]);
      expect(screen.queryByTestId('list-grouping-unstored-notice')).toBeNull();
    });

    it('CONTROL — the reader groups by the field stored (`text`): handed down, and no notice is drawn', async () => {
      mount({ titleType: 'text', grouping: { fields: [TITLE] }, viewGrouping: undefined });
      await screen.findByTestId('grid-stub');
      expect(gridProps.schema.grouping?.fields).toEqual([TITLE]);
      expect(screen.queryByTestId('list-grouping-unstored-notice')).toBeNull();
    });
  });
});

// ── ListView.refreshOnlyDisplay-36002 ───────────────────────────────────────────

/**
 * objectstack#36002 — the default (Display) toolbar has no Refresh
 * (objectstack#35878, 「刷新去掉」), so `userActions.refresh` is not a reason to
 * draw the Display entry. A non-grid view whose every other Display control is
 * off (no layout switch, Group, Row height, Hide fields, Row colour or Export)
 * draws no Display entry at all, instead of one that opens a panel with only
 * its footer. The grid always offers Display (its columns), so the fixture is
 * a kanban. The CONTROLS: the key still draws the wide toolbar's Refresh, and
 * the same fixture with one Display control on draws the entry again.
 */
describe('ListView.refreshOnlyDisplay-36002', () => {
  restoreAfterBlock();

  /**
   * Every Display control off; `refresh` is left at its default, on. The
   * export entries the Display panel's footer carries are off too
   * (`formats: []`): an undeclared block offers export (objectstack#39475).
   */
  const REFRESH_ONLY: ListViewSchema = {
    type: 'list-view',
    objectName: 'opportunity',
    viewType: 'kanban',
    fields: ['name', 'stage'],
    kanban: { groupByField: 'stage' },
    userActions: { group: false, rowHeight: false, hideFields: false },
    exportOptions: { formats: [] },
  } as ListViewSchema;

  let previousKanban: ReturnType<typeof ComponentRegistry.get>;

  beforeEach(() => {
    previousKanban = ComponentRegistry.get('object-kanban');
    ComponentRegistry.register('object-kanban', () => <div data-testid="kanban-stub" />);
  });

  afterEach(() => {
    cleanup();
    if (previousKanban) ComponentRegistry.register('object-kanban', previousKanban as any);
  });

  function mount(schema: Partial<ListViewSchema> = {}) {
    const dataSource = {
      find: vi.fn().mockResolvedValue({ data: [{ id: '1', name: 'Acme', stage: 'won' }], total: 1 }),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn().mockResolvedValue({
        name: 'opportunity',
        fields: { name: { type: 'text', label: 'Name' }, stage: { type: 'text', label: 'Stage' } },
      }),
    };
    render(
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ListView schema={{ ...REFRESH_ONLY, ...schema } as ListViewSchema} dataSource={dataSource as never} />
      </SchemaRendererProvider>,
    );
  }

  it('the default toolbar draws no Display entry when Refresh was its only option', async () => {
    mount();
    await screen.findByTestId('kanban-stub');
    expect(screen.queryByTestId('toolbar-display-trigger')).toBeNull();
    expect(screen.queryByTestId('refresh-button')).toBeNull();
  });

  it('CONTROL — the wide toolbar (`compactToolbar: false`) still draws Refresh for the same view', async () => {
    mount({ compactToolbar: false } as Partial<ListViewSchema>);
    await screen.findByTestId('kanban-stub');
    expect(screen.getByTestId('refresh-button')).toBeInTheDocument();
  });

  it('CONTROL — the same view with Row height on draws the Display entry', async () => {
    mount({ userActions: { group: false, rowHeight: true, hideFields: false } } as Partial<ListViewSchema>);
    await screen.findByTestId('kanban-stub');
    expect(screen.getByTestId('toolbar-display-trigger')).toBeInTheDocument();
  });
});

// ── ListView.userConditionChip-45048 ───────────────────────────────────────────

/**
 * objectstack#45048 — a condition on a `user` field names the person whether or
 * not the definition writes `reference` out: the type fixes the target
 * (`sys_user`). The chip printed the raw id for the short spelling.
 *
 * Controls: the written-out spelling, and a lookup, which keeps its own target.
 * A `reference` that is no name leaves that chip its id and the list standing.
 */
describe('ListView.userConditionChip-45048', () => {
  restoreAfterBlock();

  const RECORDS: Record<string, Array<Record<string, unknown>>> = {
    work_order: [{ id: 'w1', name: 'Replace belt' }],
    sys_user: [{ id: 'usr_omar', name: 'Omar Haddad' }],
    account: [{ id: 'acc_1', name: 'Globex' }],
  };

  function mountWith(field: Record<string, unknown>, value: string) {
    const find = vi.fn(async (object: string) => {
      if (!RECORDS[object]) throw new Error(`Object '${object}' not found`);
      return { data: RECORDS[object], total: RECORDS[object].length };
    });
    const dataSource = {
      find,
      findOne: vi.fn(async () => null),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async (object: string) => ({
        name: object,
        nameField: 'name',
        fields: { name: { type: 'text', label: 'Name' }, ...(object === 'work_order' ? { target: { label: 'Target', ...field } } : {}) },
      })),
    };
    render(
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ListView
          schema={{ type: 'list-view', objectName: 'work_order', viewType: 'grid', columns: ['name'] } as unknown as ListViewSchema}
          dataSource={dataSource as never}
          initialFilters={{ id: 'root', logic: 'and', conditions: [{ id: 'c1', field: 'target', operator: 'equals', value }] } as never}
        />
      </SchemaRendererProvider>,
    );
    return find;
  }

  it.each([
    ['a `user` field without `reference`', { type: 'user' }, 'usr_omar', 'Omar Haddad'],
    ['control: a `user` field that writes it out', { type: 'user', reference: 'sys_user' }, 'usr_omar', 'Omar Haddad'],
    ['control: a lookup, by its own target', { type: 'lookup', reference: 'account' }, 'acc_1', 'Globex'],
  ])('%s: the chip shows the name', async (_name, field, id, shown) => {
    mountWith(field, id);
    const chip = await screen.findByTestId('filter-chip-target');
    await waitFor(() => expect(chip).toHaveTextContent(shown));
    expect(chip).not.toHaveTextContent(id);
  });

  it('a `reference` that is no name: the chip keeps the id and the list still draws', async () => {
    const find = mountWith({ type: 'lookup', reference: { object: 'account' } }, 'acc_1');
    const chip = await screen.findByTestId('filter-chip-target');
    await waitFor(() => expect(find).toHaveBeenCalledWith('work_order', expect.anything()));
    expect(chip).toHaveTextContent('acc_1');
  });
});
