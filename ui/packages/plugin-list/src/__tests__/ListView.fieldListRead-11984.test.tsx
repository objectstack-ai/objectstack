/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11984 — every field list `ListView` and its toolbar offer asks the
 * field read, `canReadField` (objectui#11962's predicate), behind its
 * `isLoaded` gate.
 *
 * objectui#11925 gave the Filter panel's list the read and objectui#11943 the
 * Sort picker's. The list the hide-fields popover, the Group editor and the
 * Row color select share (`allFields`, which the compact toolbar's View
 * settings popover reads too) and the user-filter chips still offered a field
 * the caller may not read. This file pins three things:
 *
 * 1. **The enumeration pin.** A sweep opens every popover the toolbar renders
 *    (anything carrying `aria-haspopup`), opens every combobox inside it, and
 *    reads every option and checkbox it offers. A popover that offers a field
 *    of this view is a field list, and the set of them must equal
 *    `FIELD_LIST_TRIGGERS`, so a new field list fails here until it is listed.
 *    For a restricted caller, nothing the sweep reads, nor the toolbar's own
 *    text (the user-filter chips), may name a field they cannot read. The
 *    control runs the same sweep with full read: every listed popover then
 *    offers the unreadable field, so the sweep reaches each list.
 *    Its bound: it reads what an opened popover draws once every editor holds
 *    a value; a list behind a further click (a collapsed section) needs a row
 *    in `POSITIONS`.
 * 2. **One pin per position** (`POSITIONS`): restricted, the unreadable field
 *    is not offered and the list is otherwise today's; full read lists what no
 *    permission answer lists; before the answer loads, nothing is withheld.
 * 3. **Stored configuration** naming an unreadable field is kept as stored:
 *    a grouping level (objectstack#46825), a hidden-field entry and a
 *    row-color rule are withheld from the editors but never cleared by them,
 *    and a user-filter chip whose field a held selection names stays.
 *
 * The fixture is synthetic: one object, three readable fields and two the
 * restricted answer marks unreadable (`secret_note`, and the select
 * `secret_status`, which the derived user-filter chips would offer). Every
 * unreadable field's label and name carry "secret", which is what the sweep
 * looks for.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { SchemaRendererProvider } from '@object-ui/react';
import { attachObjectSortability } from '@object-ui/core';
import { MePermissionsProvider, ServerReadScope, type MePermissionsResponse, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { ListView } from '../ListView';

const OBJECT = 'fls_ticket';

const FIELDS: Record<string, Record<string, unknown>> = {
  title: { type: 'text', label: 'Title' },
  status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }] },
  priority: { type: 'number', label: 'Priority' },
  secret_note: { type: 'textarea', label: 'Secret Note' },
  secret_status: { type: 'select', label: 'Secret Status', options: [{ label: 'Hush', value: 'hush' }] },
};

const COLUMNS = Object.entries(FIELDS).map(([field, def]) => ({ field, label: def.label as string }));
const FIELD_LABELS = COLUMNS.map((c) => c.label);
const UNREADABLE = /secret/i;

function answer(fields: MePermissionsAuthenticatedResponse['fields']): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId: 'u1',
    tenantId: null,
    hasAnyQueue: false,
    objectsUsingQueues: [],
    positions: [],
    permissionSets: ['fls_member'],
    objects: { [OBJECT]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } },
    fields,
  };
}

const RESTRICTED = answer({
  [`${OBJECT}.secret_note`]: { readable: false, editable: false },
  [`${OBJECT}.secret_status`]: { readable: false, editable: false },
});
const FULL_READ = answer({});

/**
 * Every editor holds a value, so every list draws its rows: a filter
 * condition, a sort key, a grouping level, a row-color rule and a hidden field,
 * all on readable fields. The user-filter chips are derived from the
 * definition's select fields.
 */
const EVERY_EDITOR_HOLDS_A_VALUE: Record<string, unknown> = {
  sort: [{ field: 'title', order: 'asc' }],
  grouping: { fields: [{ field: 'status', order: 'asc', collapsed: false }] },
  rowColor: { field: 'status', colors: {} },
  hiddenFields: ['priority'],
  userFilters: { element: 'dropdown' },
};
const HELD_FILTER = {
  initialFilters: { logic: 'and', conditions: [{ id: 'c1', field: 'title', operator: 'contains', value: 'a' }] },
};

type Perms = MePermissionsResponse | undefined;

function makeDataSource() {
  return {
    find: vi.fn().mockResolvedValue({ data: [], total: 0 }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn().mockResolvedValue({ name: OBJECT, fields: FIELDS }),
  };
}

function listFor(schemaExtra: Record<string, unknown>, props: Record<string, unknown>, dataSource: ReturnType<typeof makeDataSource>) {
  const schema = {
    type: 'list-view',
    objectName: OBJECT,
    viewType: 'grid',
    columns: COLUMNS,
    userActions: { hideFields: true, rowColor: true },
    // Derived from the definition's select fields, so they also say when it has loaded.
    userFilters: { element: 'dropdown' },
    // objectui#12423 — the Display form is the toolbar's default; these cases
    // reach the WIDE form's per-control popovers unless they set
    // `compactToolbar: true` themselves.
    compactToolbar: false,
    ...schemaExtra,
  } as unknown as ListViewSchema;
  return <ListView schema={schema} dataSource={dataSource} {...props} />;
}

function mount(perms: Perms, schemaExtra: Record<string, unknown> = {}, props: Record<string, unknown> = {}) {
  const dataSource = makeDataSource();
  const list = listFor(schemaExtra, props, dataSource);
  render(
    <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
      {perms ? <MePermissionsProvider initialPermissions={perms}>{list}</MePermissionsProvider> : list}
    </SchemaRendererProvider>,
  );
  return dataSource;
}

/** The definition has loaded once the derived user-filter chips are drawn. */
async function definitionLoaded(): Promise<void> {
  await screen.findByTestId('filter-badge-status');
}

const text = (el: Element | null | undefined) => el?.textContent?.trim() ?? '';

/** Open a Radix `Select` trigger and return the labels its listbox offers. */
async function comboboxOptions(trigger: HTMLElement): Promise<string[]> {
  fireEvent.click(trigger);
  const listbox = await screen.findByRole('listbox');
  const labels = within(listbox).getAllByRole('option').map(text);
  fireEvent.keyDown(listbox, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  return labels;
}

/** Click a popover trigger and return the content it controls. */
async function openPopover(trigger: HTMLElement): Promise<HTMLElement> {
  fireEvent.click(trigger);
  await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'));
  const content = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
  if (!content) throw new Error(`no popover content for trigger "${text(trigger)}"`);
  return content;
}

async function closePopover(trigger: HTMLElement): Promise<void> {
  fireEvent.click(trigger);
  await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
}

/** Open a popover, read it, and close it again, so a retry starts closed. */
async function inPopover<T>(trigger: HTMLElement, read: (content: HTMLElement) => Promise<T> | T): Promise<T> {
  const content = await openPopover(trigger);
  try {
    return await read(content);
  } finally {
    await closePopover(trigger);
  }
}

const toolbarButton = (name: RegExp) => screen.getByRole('button', { name });

/** The rows of the shared field list (objectstack#35549), in the order it draws them. */
function fieldListLabels(scope: HTMLElement): string[] {
  return Array.from(scope.querySelectorAll('[role="option"][data-field]')).map(text);
}

/** Step from the field list into its advanced panel (today's builder) and read its first field picker. */
async function advancedFieldOptions(content: HTMLElement, kind: 'filter' | 'sort'): Promise<string[]> {
  // A sort in force: the row's one sort chip opens every level, the builder,
  // at once (objectstack#35878 on objectstack#35876).
  const direct = kind === 'sort' ? within(content).queryByTestId('sort-chip-panel') : null;
  if (!direct) fireEvent.click(within(content).getByTestId(`${kind}-panel-open-advanced`));
  const advanced = direct ?? (await within(content).findByTestId(`${kind}-panel-advanced`));
  return comboboxOptions(within(advanced).getAllByRole('combobox')[0]);
}

function checkboxLabels(scope: HTMLElement): string[] {
  // The Display panel's Edit inline entry is a `role="switch"` button since
  // objectui#12423, so every checkbox here is a field's.
  return Array.from(scope.querySelectorAll('input[type="checkbox"]'))
    .map((box) => text(box.closest('label')));
}

/** The Options menu's Fields level: the shown fields' names, then the hidden and addable ones'. */
function fieldsLevelLabels(scope: HTMLElement): string[] {
  const shown = Array.from(scope.querySelectorAll('[data-testid="options-fields-shown"] li')).map(text);
  const hidden = Array.from(scope.querySelectorAll('[data-testid="options-fields-hidden"] li, [data-testid="options-fields-addable"] li')).map(text);
  return [...shown, ...hidden];
}

/**
 * Open one level of the Options menu, read it, and go back to the menu. The
 * Display panel is a menu whose rows open a second level, so Group, Row
 * color and the field list sit one click below the panel.
 */
/** The entry that opens a level: Fields is behind 「+ Add column」 since objectstack#35878. */
const levelEntry = (row: string) => (row === 'fields' ? 'options-add-column' : `options-row-${row}`);

async function optionsLevel<T>(content: HTMLElement, row: string, read: (level: HTMLElement) => Promise<T> | T): Promise<T> {
  fireEvent.click(within(content).getByTestId(levelEntry(row)));
  const level = await within(content).findByTestId(`options-page-${row}`);
  try {
    return await read(level);
  } finally {
    fireEvent.click(within(content).getByTestId('options-back'));
    await within(content).findByTestId('options-menu');
  }
}

/** The Options menu levels that carry a field list. */
const FIELD_LEVELS = ['fields', 'group', 'color'] as const;

/**
 * Both Row color pickers, the toolbar's and the View settings popover's, are
 * the shared `Select` (objectui#11865), not native selects: read the fields
 * the listbox offers, leaving out "None".
 */
async function pickerLabels(trigger: HTMLElement): Promise<string[]> {
  return (await comboboxOptions(trigger)).filter((label) => label !== 'None');
}

// ---------------------------------------------------------------------------
// The enumeration pin
// ---------------------------------------------------------------------------

/**
 * Every toolbar popover that offers a field list, per toolbar layout, by its
 * trigger's name. A popover the sweep finds offering a field that is not
 * named here fails the pin: list it here, and give it the field read.
 */
const FIELD_LIST_TRIGGERS: Record<'wide' | 'compact', string[]> = {
  // The Filter panel (`filterFields`), the Sort picker (`sortFields`), and
  // the three `allFields` lists: hide fields, the Group editor, Row color.
  wide: ['Color', 'Filter', 'Group', 'Hide fields', 'Sort'],
  // The compact toolbar folds Group, Row color and Hide fields into Display
  // (objectui#12423; "View settings" before it), which reads `allFields` for
  // all three.
  // Display reads View settings since objectstack#35878 (Options since
  // objectstack#35548); Filter and Sort are the condition row's.
  compact: ['Filter', 'Sort', 'View settings'],
};

interface Sweep {
  /** What each opened popover offers, by its trigger's name. */
  offered: Map<string, string[]>;
  /** The toolbar's own text: the user-filter chips live here. */
  toolbarText: string;
}

async function sweepToolbar(): Promise<Sweep> {
  const cluster = document.querySelector('[data-print-hide]');
  const toolbar = cluster?.parentElement;
  if (!toolbar) throw new Error('no toolbar around the tool cluster');
  const offered = new Map<string, string[]>();
  // Since objectstack#35878 Filter and Sort open from the condition row under
  // the bar: its triggers are swept too.
  const conditionRow = document.querySelector('[data-testid="list-condition-row"]');
  const triggers = [
    ...Array.from(toolbar.querySelectorAll<HTMLElement>('[aria-haspopup]')),
    ...Array.from(conditionRow?.querySelectorAll<HTMLElement>('[aria-haspopup]') ?? []),
  ];
  for (const trigger of triggers) {
    // Keyed by the label: a count badge's digits are dropped, and so is the
    // ", 1 active" the Filter trigger's name carries while a filter is held
    // (objectui#12500).
    const name = (trigger.getAttribute('aria-label') ?? text(trigger)).split(',')[0].replace(/\d+/g, '').trim().replace(/^Add filter$/, 'Filter').replace(/^Sorted by .*$/, 'Sort');
    const content = await openPopover(trigger);
    const items = [
      ...Array.from(content.querySelectorAll('option')).map(text),
      // The shared field list the Filter and Sort triggers open
      // (objectstack#35549, objectstack#35550): a row per field, `role="option"`.
      ...fieldListLabels(content),
      ...checkboxLabels(content),
    ];
    for (const combobox of Array.from(content.querySelectorAll<HTMLElement>('[role="combobox"]'))) {
      items.push(...(await comboboxOptions(combobox)));
    }
    // The Options menu draws its field lists one level down: walk each level.
    if (within(content).queryByTestId('options-menu')) {
      for (const row of FIELD_LEVELS) {
        if (!within(content).queryByTestId(levelEntry(row))) continue;
        items.push(...(await optionsLevel(content, row, async (level) => {
          const found = [
            ...Array.from(level.querySelectorAll('option')).map(text),
            ...checkboxLabels(level),
            ...fieldsLevelLabels(level),
          ];
          for (const combobox of Array.from(level.querySelectorAll<HTMLElement>('[role="combobox"]'))) {
            found.push(...(await comboboxOptions(combobox)));
          }
          return found;
        })));
      }
    }
    offered.set(name, items);
    await closePopover(trigger);
  }
  return { offered, toolbarText: text(toolbar) };
}

const fieldListsOf = (sweep: Sweep) =>
  [...sweep.offered]
    .filter(([, items]) => items.some((item) => FIELD_LABELS.includes(item)))
    .map(([name]) => name)
    .sort();

describe('every field list ListView and its toolbar offer asks the field read (objectui#11984)', () => {
  afterEach(() => cleanup());

  for (const layout of ['wide', 'compact'] as const) {
    const schemaExtra = { ...EVERY_EDITOR_HOLDS_A_VALUE, ...(layout === 'compact' ? { compactToolbar: true } : {}) };

    it(`${layout} toolbar: no list offers a field the caller may not read, and the field lists are the ones enumerated`, async () => {
      mount(RESTRICTED, schemaExtra, HELD_FILTER);
      await definitionLoaded();
      const sweep = await sweepToolbar();
      expect(fieldListsOf(sweep)).toEqual(FIELD_LIST_TRIGGERS[layout]);
      for (const [name, items] of sweep.offered) {
        expect(items.filter((item) => UNREADABLE.test(item)), `"${name}" offers an unreadable field`).toEqual([]);
      }
      expect(sweep.toolbarText).not.toMatch(UNREADABLE);
    });

    it(`${layout} toolbar, control: with full read every enumerated list offers the field, so the sweep reaches each`, async () => {
      mount(FULL_READ, schemaExtra, HELD_FILTER);
      await definitionLoaded();
      const sweep = await sweepToolbar();
      expect(fieldListsOf(sweep)).toEqual(FIELD_LIST_TRIGGERS[layout]);
      for (const name of FIELD_LIST_TRIGGERS[layout]) {
        // The Group editor offers only fields that can group (objectstack#36204):
        // the textarea `secret_note` is not one, the select `secret_status` is.
        expect(sweep.offered.get(name), name).toContain(name === 'Group' ? 'Secret Status' : 'Secret Note');
      }
      expect(sweep.toolbarText).toContain('Secret Status');
    });
  }
});

// ---------------------------------------------------------------------------
// One pin per position
// ---------------------------------------------------------------------------

interface Position {
  name: string;
  schemaExtra?: Record<string, unknown>;
  props?: Record<string, unknown>;
  /** The field labels the position offers, in its order. */
  read: () => Promise<string[]>;
}

const viewSettings = () => screen.getByTestId('toolbar-display-trigger');

const POSITIONS: Position[] = [
  {
    name: 'the Filter panel (objectui#11925)',
    props: HELD_FILTER,
    read: () => inPopover(toolbarButton(/^(add )?filter$/i), fieldListLabels),
  },
  {
    name: 'the Filter panel, advanced step',
    props: HELD_FILTER,
    read: () => inPopover(toolbarButton(/^(add )?filter$/i), (c) => advancedFieldOptions(c, 'filter')),
  },
  {
    name: 'the Sort picker (objectui#11943)',
    // No sort in force: the dashed 「Sort」 opens the field list
    // (objectstack#35878); with one, the chip opens the levels (next case).
    read: () => inPopover(toolbarButton(/^sort/i), fieldListLabels),
  },
  {
    name: 'the Sort picker, advanced step',
    schemaExtra: { sort: [{ field: 'title', order: 'asc' }] },
    read: () => inPopover(toolbarButton(/^sort/i), (c) => advancedFieldOptions(c, 'sort')),
  },
  {
    name: 'the hide-fields popover',
    read: () => inPopover(toolbarButton(/^hide fields/i), checkboxLabels),
  },
  {
    name: 'the Group editor',
    schemaExtra: { grouping: { fields: [{ field: 'status', order: 'asc', collapsed: false }] } },
    read: () => inPopover(toolbarButton(/^group/i), (c) => comboboxOptions(within(c).getByTestId('grouping-field-0'))),
  },
  {
    name: 'the Row color select',
    read: () => inPopover(toolbarButton(/^color/i), (c) => pickerLabels(within(c).getByTestId('color-field-select'))),
  },
  {
    name: 'the user-filter chips, derived from the definition',
    schemaExtra: { userFilters: { element: 'dropdown' } },
    read: async () => Array.from(document.querySelectorAll('[data-testid^="filter-badge-"]')).map(text),
  },
  {
    name: 'the user-filter chips, named by the author',
    schemaExtra: { userFilters: { element: 'dropdown', fields: [{ field: 'status' }, { field: 'secret_status' }] } },
    read: async () => Array.from(document.querySelectorAll('[data-testid^="filter-badge-"]')).map(text),
  },
  {
    name: 'View settings: the Group editor',
    schemaExtra: { compactToolbar: true, grouping: { fields: [{ field: 'status', order: 'asc', collapsed: false }] } },
    read: () => inPopover(viewSettings(), (c) => optionsLevel(c, 'group', (l) => comboboxOptions(within(l).getByTestId('grouping-field-0')))),
  },
  {
    name: 'View settings: the Row color select',
    schemaExtra: { compactToolbar: true, rowColor: { field: 'status', colors: {} } },
    read: () => inPopover(viewSettings(), (c) => optionsLevel(c, 'color', (l) => pickerLabels(within(l).getByTestId('color-field-select')))),
  },
  {
    name: 'View settings: the Fields level',
    schemaExtra: { compactToolbar: true, hiddenFields: ['priority'] },
    read: () => inPopover(viewSettings(), (c) => optionsLevel(c, 'fields', fieldsLevelLabels)),
  },
];

async function readPosition(position: Position, perms: Perms): Promise<string[]> {
  mount(perms, position.schemaExtra, position.props);
  await definitionLoaded();
  let labels: string[] = [];
  // The Filter and Sort lists are built from the definition once it loads.
  await waitFor(async () => {
    labels = await position.read();
    expect(labels).toContain('Status');
  });
  cleanup();
  return labels;
}

describe('each field list, one pin per position (objectui#11984)', () => {
  afterEach(() => cleanup());

  for (const position of POSITIONS) {
    it(`${position.name}: withholds an unreadable field and is otherwise today's list`, async () => {
      const today = await readPosition(position, undefined);
      const fullRead = await readPosition(position, FULL_READ);
      const restricted = await readPosition(position, RESTRICTED);
      // Control: with full read the list is what it is with no permission
      // answer at all, and it does offer an unreadable field.
      expect(fullRead).toEqual(today);
      expect(fullRead.some((label) => UNREADABLE.test(label))).toBe(true);
      expect(restricted).toEqual(fullRead.filter((label) => !UNREADABLE.test(label)));
    });
  }

  it('before the permission answer loads, nothing is withheld, as the columns defer', async () => {
    // The real "not loaded" state with children mounted: the provider is
    // refetching. It still holds the RESTRICTED answer, so `checkField` would
    // deny, but `isLoaded` is false and every list must offer every field.
    const dataSource = makeDataSource();
    let calls = 0;
    const fetcher = vi.fn(() => {
      calls += 1;
      return calls === 1
        ? Promise.resolve(new Response(JSON.stringify(RESTRICTED), { status: 200 }))
        : new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    const schemaExtra = { grouping: { fields: [{ field: 'status', order: 'asc', collapsed: false }] } };
    const tree = (endpoint: string) => (
      <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
        <MePermissionsProvider endpoint={endpoint} fetcher={fetcher} maxRetries={0}>
          {listFor(schemaExtra, {}, dataSource)}
        </MePermissionsProvider>
      </SchemaRendererProvider>
    );
    const { rerender } = render(tree('/me/permissions?first'));
    await definitionLoaded();
    const hideFields = () => inPopover(toolbarButton(/^hide fields/i), checkboxLabels);
    const chips = () => Array.from(document.querySelectorAll('[data-testid^="filter-badge-"]')).map(text);
    // Loaded and restricted: withheld.
    await waitFor(async () => expect(await hideFields()).toEqual(['Title', 'Status', 'Priority']));
    expect(chips()).toEqual(['Status']);
    // A refetch that never settles: the provider keeps its data, `isLoaded` drops.
    rerender(tree('/me/permissions?second'));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    await waitFor(async () => expect(await hideFields()).toEqual(FIELD_LABELS));
    expect(chips()).toEqual(['Status', 'Secret Status']);
    // The Group editor offers the select fields only (objectstack#36204), so
    // both selects are, the unreadable one included.
    const group = await inPopover(toolbarButton(/^group/i), (c) => comboboxOptions(within(c).getByTestId('grouping-field-0')));
    expect(group).toEqual(['Status', 'Secret Status']);
  });
});

// ---------------------------------------------------------------------------
// Stored configuration naming an unreadable field
// ---------------------------------------------------------------------------

describe('a stored configuration on an unreadable field is kept as stored (objectui#11984)', () => {
  afterEach(() => cleanup());

  it('a grouping level on it is not shown, counted, cleared or offered (objectstack#46825)', async () => {
    const onGroupingChange = vi.fn();
    const onPersonalizationChange = vi.fn();
    mount(RESTRICTED, { grouping: { fields: [{ field: 'secret_note', order: 'asc', collapsed: false }] } }, { onGroupingChange, onPersonalizationChange });
    await definitionLoaded();
    const trigger = toolbarButton(/^group/i);
    // No level of this caller's: no badge, no Clear, no row.
    expect(trigger).toHaveTextContent(/^Group$/);
    const content = await openPopover(trigger);
    expect(within(content).queryByTestId('grouping-field-0')).toBeNull();
    expect(within(content).queryByTestId('clear-grouping')).toBeNull();
    expect(content.textContent).not.toMatch(UNREADABLE);
    fireEvent.click(within(content).getByTestId('grouping-add'));
    const offered = await screen.findByRole('listbox');
    expect(within(offered).getAllByRole('option').map(text)).toEqual(['Status']);
    expect(onGroupingChange).not.toHaveBeenCalled();
    // The pick is this caller's one level: the host's save puts the other back.
    fireEvent.click(within(offered).getByRole('option', { name: 'Status' }));
    expect(onGroupingChange).toHaveBeenLastCalledWith({ fields: [{ field: 'status', order: 'asc', collapsed: false }] });
    // The level left out was no change of theirs before the pick.
    expect(onPersonalizationChange.mock.calls[0]?.[0] ?? []).not.toContain('grouping');
  });

  it('beside a level on it, the other levels are read, counted and edited as their own', async () => {
    const onGroupingChange = vi.fn();
    mount(RESTRICTED, { grouping: { fields: [
      { field: 'secret_note', order: 'asc', collapsed: false },
      { field: 'status', order: 'asc', collapsed: false },
    ] } }, { onGroupingChange });
    await definitionLoaded();
    const trigger = toolbarButton(/^group/i);
    expect(trigger).toHaveTextContent(/^Group1$/);
    const content = await openPopover(trigger);
    expect(within(content).getByTestId('grouping-field-0')).toHaveTextContent('Status');
    expect(within(content).queryByTestId('grouping-field-1')).toBeNull();
    fireEvent.click(within(content).getByTestId('grouping-remove-0'));
    expect(onGroupingChange).toHaveBeenCalled();
    expect(onGroupingChange.mock.lastCall?.[0]?.fields ?? []).toEqual([]);
  });

  it('control: with full read the same level is shown, counted and offered', async () => {
    mount(FULL_READ, { grouping: { fields: [{ field: 'secret_status', order: 'asc', collapsed: false }] } });
    await definitionLoaded();
    const trigger = toolbarButton(/^group/i);
    expect(trigger).toHaveTextContent(/^Group1$/);
    const content = await openPopover(trigger);
    expect(within(content).getByTestId('grouping-field-0')).toHaveTextContent('Secret Status');
  });

  it('a condition picked on it while the shared view was designed ends with the design; another stays (objectstack#46825)', async () => {
    const onFilterChange = vi.fn();
    const dataSource = makeDataSource();
    const conditions = [
      { id: 'c1', field: 'secret_note', operator: 'contains', value: 'a' },
      { id: 'c2', field: 'title', operator: 'contains', value: 'b' },
    ];
    const tree = (designed: boolean) => (
      <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
        <MePermissionsProvider initialPermissions={RESTRICTED}>
          <ServerReadScope objects={designed ? [OBJECT] : []}>
            {listFor({}, { onFilterChange, initialFilters: { logic: 'and', conditions } }, dataSource)}
          </ServerReadScope>
        </MePermissionsProvider>
      </SchemaRendererProvider>
    );
    const { rerender } = render(tree(true));
    await definitionLoaded();
    expect(onFilterChange).not.toHaveBeenCalled();
    rerender(tree(false));
    await waitFor(() => expect(onFilterChange).toHaveBeenCalledTimes(1));
    expect(onFilterChange.mock.lastCall?.[0].conditions.map((c: { field: string }) => c.field)).toEqual(['title']);
  });

  describe('what is picked while a shared view is designed, on fields the answer closes (objectstack#46825)', () => {
    /** The list under the design of a shared view, and the same list once the design ends. */
    async function design(schemaExtra: Record<string, unknown>, props: Record<string, unknown> = {}, servedSorts?: string[]) {
      const dataSource = makeDataSource();
      if (servedSorts) {
        const sortability = { fields: Object.fromEntries(servedSorts.map((field) => [field, { sortable: true }])) };
        dataSource.getObjectSchema.mockImplementation(async (name: string) =>
          attachObjectSortability({ name, fields: FIELDS }, sortability));
      }
      const tree = (designed: boolean) => (
        <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
          <MePermissionsProvider initialPermissions={RESTRICTED}>
            <ServerReadScope objects={designed ? [OBJECT] : []}>{listFor(schemaExtra, props, dataSource)}</ServerReadScope>
          </MePermissionsProvider>
        </SchemaRendererProvider>
      );
      const { rerender } = render(tree(true));
      await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
      return { dataSource, end: () => rerender(tree(false)), lastRead: () => JSON.stringify(dataSource.find.mock.lastCall?.[1]) };
    }

    it('the Sort picker offers what the answer opens, in both of its steps', async () => {
      await design({});
      await definitionLoaded();
      const offered = await inPopover(toolbarButton(/^sort/i), fieldListLabels);
      expect(offered).toEqual(['Title', 'Status', 'Priority']);
      cleanup();
      await design({ sort: [{ field: 'title', order: 'asc' }] });
      await definitionLoaded();
      expect(await inPopover(toolbarButton(/^sort/i), (c) => advancedFieldOptions(c, 'sort'))).toEqual(offered);
    });

    // The server's list of the fields it sorts by is this reader's own, so it
    // does not name the closed one; that is no reason to drop the view's level.
    it.each([
      ['no list of sortable fields served', undefined],
      ['a served list without it', ['title', 'status', 'priority']],
    ])('a level the view itself sorts by stays, and a change of another level keeps it (%s)', async (_case, served) => {
      const onSortChange = vi.fn();
      const { lastRead } = await design(
        { sort: [{ field: 'secret_status', order: 'asc' }, { field: 'title', order: 'asc' }] }, { onSortChange }, served);
      await definitionLoaded();
      const content = await openPopover(toolbarButton(/^sort/i));
      const levels = await within(content).findByTestId('sort-chip-panel');
      const [first, , second] = within(levels).getAllByRole('combobox');
      expect(first).toHaveTextContent('Secret Status');
      expect(second).toHaveTextContent('Title');
      fireEvent.click(second);
      fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: 'Priority' }));
      await waitFor(() => expect(onSortChange).toHaveBeenCalled());
      expect(onSortChange.mock.lastCall?.[0].map((l: { field: string }) => l.field)).toEqual(['secret_status', 'priority']);
      if (served) expect(JSON.parse(lastRead()).$orderby).toEqual([{ field: 'priority', order: 'asc' }]);
    });

    it.each(['dropdown', 'toggle'])('a quick filter chip picked on one ends with the design; another stays (%s)', async (element) => {
      const onUserFilterSelectionsChange = vi.fn();
      const fields = ['status', 'secret_status'].map((field) => ({ field }));
      const { end, lastRead } = await design({ userFilters: { element, fields } }, { onUserFilterSelectionsChange });
      const chip = (field: string) => (element === 'toggle' ? `filter-toggle-${field}` : `filter-badge-${field}`);
      for (const field of ['status', 'secret_status']) {
        fireEvent.click(await screen.findByTestId(chip(field)));
        if (element === 'dropdown') {
          fireEvent.click(within(await screen.findByTestId(`filter-options-${field}`)).getByRole('checkbox'));
          fireEvent.click(screen.getByTestId(chip(field)));
        }
        await waitFor(() => expect(lastRead()).toContain(`"${field}"`));
      }
      end();
      await waitFor(() => expect(lastRead()).not.toContain('secret_status'));
      expect(lastRead()).toContain('"status"');
      await waitFor(() => expect(screen.queryByTestId(chip('secret_status'))).toBeNull());
      expect(screen.getByTestId(chip('status'))).toBeInTheDocument();
      // A host that keeps the selections drops the ended one and keeps the other.
      if (element === 'dropdown') {
        expect(onUserFilterSelectionsChange).toHaveBeenLastCalledWith({ status: ['open'], secret_status: [] });
      }
    });

    it('no count is asked over one of its chips', async () => {
      const queryGroupHeaders = vi.fn(async (_object: string, _query: { groupBy?: string[] }) => []);
      const dataSource = Object.assign(makeDataSource(), { queryGroupHeaders });
      render(
        <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
          <MePermissionsProvider initialPermissions={RESTRICTED}>
            <ServerReadScope objects={[OBJECT]}>
              {listFor({ userFilters: { element: 'dropdown', fields: [{ field: 'status', showCount: true }, { field: 'secret_status', showCount: true }] } }, {}, dataSource)}
            </ServerReadScope>
          </MePermissionsProvider>
        </SchemaRendererProvider>,
      );
      await waitFor(() => expect(queryGroupHeaders).toHaveBeenCalled());
      expect(queryGroupHeaders.mock.calls.map(([, query]) => query.groupBy)).toEqual([['status']]);
    });

    it('a condition on a related record\'s field that the answer closes ends with the design too', async () => {
      const onFilterChange = vi.fn();
      const conditions = ['account.secret_rank', 'account.city'].map((field, i) => ({ id: `r${i}`, field, operator: 'contains', value: 'a' }));
      const account = { type: 'lookup', label: 'Account', reference: 'fls_account' };
      const target = { city: { type: 'text', label: 'City' }, secret_rank: { type: 'text', label: 'Secret Rank' } };
      const dataSource = makeDataSource();
      dataSource.getObjectSchema.mockImplementation(async (name: string) => (name === OBJECT
        ? { name, fields: { ...FIELDS, account } }
        : { name, fields: target }));
      const answer: MePermissionsAuthenticatedResponse = {
        ...RESTRICTED,
        objects: { ...RESTRICTED.objects, fls_account: RESTRICTED.objects[OBJECT] },
        fields: { ...RESTRICTED.fields, 'fls_account.secret_rank': { readable: false, editable: false } },
      };
      const tree = (objects: string[]) => (
        <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
          <MePermissionsProvider initialPermissions={answer}>
            <ServerReadScope objects={objects}>
              {listFor({}, { onFilterChange, initialFilters: { logic: 'and', conditions } }, dataSource)}
            </ServerReadScope>
          </MePermissionsProvider>
        </SchemaRendererProvider>
      );
      const { rerender } = render(tree([OBJECT, 'fls_account']));
      await waitFor(() => expect(JSON.stringify(dataSource.find.mock.lastCall?.[1])).toContain('secret_rank'));
      rerender(tree([]));
      await waitFor(() => expect(onFilterChange).toHaveBeenCalledTimes(1));
      expect(onFilterChange.mock.lastCall?.[0].conditions.map((c: { field: string }) => c.field)).toEqual(['account.city']);
    });
  });

  it('a hidden-field entry on it is not listed, counted or cleared, and every write keeps it', async () => {
    const onHiddenFieldsChange = vi.fn();
    mount(RESTRICTED, { hiddenFields: ['secret_note', 'priority'] }, { onHiddenFieldsChange });
    await definitionLoaded();
    const trigger = toolbarButton(/^hide fields/i);
    // The badge counts the one entry this caller can see.
    expect(trigger).toHaveTextContent(/^Hide fields1$/);
    const content = await openPopover(trigger);
    expect(checkboxLabels(content)).toEqual(['Title', 'Status', 'Priority']);
    expect(within(content).getByRole('checkbox', { name: 'Priority' })).not.toBeChecked();
    fireEvent.click(within(content).getByRole('checkbox', { name: 'Status' }));
    expect(new Set(onHiddenFieldsChange.mock.lastCall?.[0])).toEqual(new Set(['priority', 'status', 'secret_note']));
    fireEvent.click(within(content).getByRole('button', { name: 'Show all' }));
    expect(onHiddenFieldsChange).toHaveBeenLastCalledWith(['secret_note']);
  });

  it('control: with full read the same entry is listed, counted and cleared, as today', async () => {
    const onHiddenFieldsChange = vi.fn();
    mount(FULL_READ, { hiddenFields: ['secret_note', 'priority'] }, { onHiddenFieldsChange });
    await definitionLoaded();
    const trigger = toolbarButton(/^hide fields/i);
    expect(trigger).toHaveTextContent(/^Hide fields2$/);
    const content = await openPopover(trigger);
    expect(within(content).getByRole('checkbox', { name: 'Secret Note' })).not.toBeChecked();
    fireEvent.click(within(content).getByRole('button', { name: 'Show all' }));
    expect(onHiddenFieldsChange).toHaveBeenLastCalledWith([]);
  });

  it('a row-color rule on it is withheld from the select: None, with no Clear', async () => {
    mount(RESTRICTED, { rowColor: { field: 'secret_note', colors: {} } });
    await definitionLoaded();
    const content = await openPopover(toolbarButton(/^color/i));
    const picker = within(content).getByTestId('color-field-select');
    expect(picker).toHaveTextContent(/^None$/);
    expect(within(content).queryByTestId('clear-row-color')).toBeNull();
    // Nor does the picker offer it, as its own field or as the rule's.
    expect(await comboboxOptions(picker)).toEqual(['None', 'Title', 'Status', 'Priority']);
    cleanup();
    // Control: with full read the select shows the rule and offers Clear.
    mount(FULL_READ, { rowColor: { field: 'secret_note', colors: {} } });
    await definitionLoaded();
    const full = await openPopover(toolbarButton(/^color/i));
    const fullPicker = within(full).getByTestId('color-field-select');
    expect(fullPicker).toHaveTextContent(/^Secret Note$/);
    expect(within(full).getByTestId('clear-row-color')).toBeInTheDocument();
    expect(await comboboxOptions(fullPicker)).toEqual(['None', ...FIELD_LABELS]);
  });

  it('a row-color rule on it outside the columns gets no item of its own: the picker never names it', async () => {
    // The picker shows a field none of its options carries as an item of its
    // own (objectui#11865). It is handed the OFFERED rule, so a rule on a field
    // the caller may not read never reaches that item.
    const columns = COLUMNS.filter((c) => c.field !== 'secret_note');
    mount(RESTRICTED, { columns, rowColor: { field: 'secret_note', colors: {} } });
    await definitionLoaded();
    const content = await openPopover(toolbarButton(/^color/i));
    const picker = within(content).getByTestId('color-field-select');
    expect(picker).toHaveTextContent(/^None$/);
    expect(within(content).queryByTestId('clear-row-color')).toBeNull();
    expect(await comboboxOptions(picker)).toEqual(['None', 'Title', 'Status', 'Priority']);
    cleanup();
    // Control: with full read the same rule is the picker's own outside item.
    mount(FULL_READ, { columns, rowColor: { field: 'secret_note', colors: {} } });
    await definitionLoaded();
    const full = await openPopover(toolbarButton(/^color/i));
    const fullPicker = within(full).getByTestId('color-field-select');
    expect(fullPicker).toHaveTextContent(/^secret_note$/);
    expect(await comboboxOptions(fullPicker)).toEqual(['secret_note', 'None', 'Title', 'Status', 'Priority', 'Secret Status']);
  });

  it('a user-filter chip whose field a restored selection names stays until that selection is cleared', async () => {
    const dataSource = makeDataSource();
    const schema = {
      type: 'list-view',
      objectName: OBJECT,
      viewType: 'grid',
      columns: COLUMNS,
      // Named by the author, so the chips exist before the definition loads
      // and the restored selection is applied at mount.
      userFilters: { element: 'dropdown', fields: [{ field: 'status' }, { field: 'secret_status' }] },
    } as unknown as ListViewSchema;
    // A host that stores the selections and hands them back, as the console does.
    function Host() {
      const [selections, setSelections] = React.useState<Record<string, Array<string | number | boolean>>>({
        secret_status: ['hush'],
      });
      return (
        <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
          <MePermissionsProvider initialPermissions={RESTRICTED}>
            <ListView
              schema={schema}
              dataSource={dataSource}
              userFilterSelections={selections}
              onUserFilterSelectionsChange={setSelections}
            />
          </MePermissionsProvider>
        </SchemaRendererProvider>
      );
    }
    render(<Host />);
    // Under a neutral name (objectstack#46825).
    const chip = await screen.findByTestId('filter-badge-closed');
    expect(chip.outerHTML).not.toMatch(UNREADABLE);
    await act(async () => {
      fireEvent.click(screen.getByTestId('filter-clear-closed'));
    });
    await waitFor(() => expect(screen.queryByTestId('filter-badge-closed')).toBeNull());
    expect(screen.getByTestId('filter-badge-status')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// objectstack#30077 — adding a field the reader may read to their own list
// ---------------------------------------------------------------------------

describe('both hide-fields lists offer the fields a reader may add, and only fields they may read (objectstack#30077)', () => {
  afterEach(() => cleanup());

  const TITLE_ONLY = [{ field: 'title', label: 'Title' }];

  /** Mount with `getObjectSchema` answering `fields`, for a definition this file's fixture does not have. */
  function mountWithFields(perms: Perms, fields: Record<string, Record<string, unknown>>, schemaExtra: Record<string, unknown>, props: Record<string, unknown>) {
    const dataSource = makeDataSource();
    dataSource.getObjectSchema = vi.fn().mockResolvedValue({ name: OBJECT, fields });
    render(
      <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
        <MePermissionsProvider initialPermissions={perms as MePermissionsResponse}>
          {listFor(schemaExtra, props, dataSource)}
        </MePermissionsProvider>
      </SchemaRendererProvider>,
    );
  }

  /** The Options menu's Fields level. */
  async function displayHideFields(read: (level: HTMLElement) => Promise<string[]> | string[] | void): Promise<unknown> {
    return inPopover(viewSettings(), (content) => optionsLevel(content, 'fields', read));
  }

  const LAYOUTS = {
    wide: { schemaExtra: {}, read: () => inPopover(toolbarButton(/^hide fields/i), checkboxLabels) },
    compact: { schemaExtra: { compactToolbar: true }, read: () => displayHideFields(fieldsLevelLabels) as Promise<string[]> },
  } as const;

  for (const [layout, { schemaExtra, read }] of Object.entries(LAYOUTS)) {
    it(`${layout} toolbar: after the view's columns, the object's other readable fields, unticked; an unreadable one is not offered`, async () => {
      const onAddedFieldsChange = vi.fn();
      mount(RESTRICTED, { columns: TITLE_ONLY, ...schemaExtra }, { onAddedFieldsChange });
      await definitionLoaded();
      let labels: string[] = [];
      await waitFor(async () => {
        labels = await read();
        expect(labels).toContain('Status');
      });
      expect(labels).toEqual(['Title', 'Status', 'Priority']);
      cleanup();

      // Control: with full read the same list offers the field the restricted caller was not offered.
      mount(FULL_READ, { columns: TITLE_ONLY, ...schemaExtra }, { onAddedFieldsChange });
      await definitionLoaded();
      await waitFor(async () => {
        labels = await read();
        expect(labels).toContain('Status');
      });
      expect(labels).toEqual(FIELD_LABELS);
      expect(onAddedFieldsChange).not.toHaveBeenCalled();
    });

    it(`${layout} toolbar, control: without the host's door the list offers the view's columns alone, as before`, async () => {
      mount(FULL_READ, { columns: TITLE_ONLY, ...schemaExtra });
      await definitionLoaded();
      expect(await read()).toEqual(['Title']);
    });
  }

  it('ticking an offered field adds it through the door; hiding and showing a column of the view are unchanged', async () => {
    const onAddedFieldsChange = vi.fn();
    const onHiddenFieldsChange = vi.fn();
    mount(FULL_READ, { columns: TITLE_ONLY }, { onAddedFieldsChange, onHiddenFieldsChange });
    await definitionLoaded();
    const content = await openPopover(toolbarButton(/^hide fields/i));
    await waitFor(() => expect(within(content).getByRole('checkbox', { name: 'Priority' })).not.toBeChecked());
    fireEvent.click(within(content).getByRole('checkbox', { name: 'Priority' }));
    expect(onAddedFieldsChange).toHaveBeenLastCalledWith(['priority']);
    expect(onHiddenFieldsChange).not.toHaveBeenCalled();
    fireEvent.click(within(content).getByRole('checkbox', { name: 'Title' }));
    expect(onHiddenFieldsChange).toHaveBeenLastCalledWith(['title']);
    expect(onAddedFieldsChange).toHaveBeenCalledTimes(1);
  });

  it('unticking a column the reader added takes it off their list instead of hiding it', async () => {
    const onAddedFieldsChange = vi.fn();
    const onHiddenFieldsChange = vi.fn();
    // The host hands the added column appended to the view's, and names it.
    mount(
      FULL_READ,
      { columns: [...TITLE_ONLY, { field: 'priority' }, { field: 'status' }] },
      { addedFields: ['priority', 'status'], onAddedFieldsChange, onHiddenFieldsChange },
    );
    await definitionLoaded();
    const content = await openPopover(toolbarButton(/^hide fields/i));
    expect(within(content).getByRole('checkbox', { name: 'Priority' })).toBeChecked();
    fireEvent.click(within(content).getByRole('checkbox', { name: 'Priority' }));
    expect(onAddedFieldsChange).toHaveBeenLastCalledWith(['status']);
    expect(onHiddenFieldsChange).not.toHaveBeenCalled();
  });

  it('adding a field a stale hidden entry names clears that entry too, or the column would be drawn hidden', async () => {
    const onAddedFieldsChange = vi.fn();
    const onHiddenFieldsChange = vi.fn();
    mount(FULL_READ, { columns: TITLE_ONLY, hiddenFields: ['priority'] }, { onAddedFieldsChange, onHiddenFieldsChange });
    await definitionLoaded();
    const content = await openPopover(toolbarButton(/^hide fields/i));
    await waitFor(() => expect(within(content).getByRole('checkbox', { name: 'Priority' })).not.toBeChecked());
    fireEvent.click(within(content).getByRole('checkbox', { name: 'Priority' }));
    expect(onAddedFieldsChange).toHaveBeenLastCalledWith(['priority']);
    expect(onHiddenFieldsChange).toHaveBeenLastCalledWith([]);
  });

  it('the Display panel adds through the same door', async () => {
    const onAddedFieldsChange = vi.fn();
    mount(FULL_READ, { columns: TITLE_ONLY, compactToolbar: true }, { onAddedFieldsChange });
    await definitionLoaded();
    await waitFor(async () => expect(await displayHideFields(fieldsLevelLabels)).toContain('Priority'));
    await displayHideFields((level) => {
      fireEvent.click(within(level).getByTestId('options-fields-item-priority'));
    });
    expect(onAddedFieldsChange).toHaveBeenLastCalledWith(['priority']);
  });

  it('an added lookup column is fetched and expanded as a declared column is, and listed under its definition label', async () => {
    // A host that stores the added names and appends them to the view's columns, as the console does.
    const fields = {
      title: { type: 'text', label: 'Title' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }] },
      account: { type: 'lookup', label: 'Account', reference: 'account' },
    };
    const dataSource = makeDataSource();
    dataSource.getObjectSchema = vi.fn().mockResolvedValue({ name: OBJECT, fields });
    function Host() {
      const [added, setAdded] = React.useState<string[]>([]);
      const schema = {
        type: 'list-view',
        objectName: OBJECT,
        viewType: 'grid',
        columns: [...TITLE_ONLY, ...added.map((field) => ({ field }))],
        userActions: { hideFields: true },
        userFilters: { element: 'dropdown' },
        compactToolbar: false,
      } as unknown as ListViewSchema;
      return <ListView schema={schema} dataSource={dataSource} addedFields={added} onAddedFieldsChange={setAdded} />;
    }
    render(
      <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
        <MePermissionsProvider initialPermissions={FULL_READ}>
          <Host />
        </MePermissionsProvider>
      </SchemaRendererProvider>,
    );
    await definitionLoaded();
    const lastQuery = () => dataSource.find.mock.calls.at(-1)?.[1] ?? {};
    await waitFor(() => expect(lastQuery().$select).toEqual(expect.arrayContaining(['title'])));
    expect(lastQuery().$select).not.toContain('account');

    const content = await openPopover(toolbarButton(/^hide fields/i));
    await waitFor(() => expect(within(content).getByRole('checkbox', { name: 'Account' })).not.toBeChecked());
    fireEvent.click(within(content).getByRole('checkbox', { name: 'Account' }));
    await waitFor(() => expect(lastQuery().$select).toEqual(expect.arrayContaining(['title', 'account'])));
    expect(lastQuery().$expand).toEqual(['account']);
    // Now a column of the reader's list, ticked, under the definition's label.
    expect(within(content).getByRole('checkbox', { name: 'Account' })).toBeChecked();
    expect(checkboxLabels(content)).toEqual(['Title', 'Account', 'Status']);
  });

  it('a column with no label of its own is listed under the definition\'s label, not its machine name', async () => {
    // A bare `{ field }` and a bare name, neither labelled and with no translation: the grid's header falls back to
    // the definition's label, and so does the list.
    mount(FULL_READ, { columns: [{ field: 'title' }, { field: 'status' }, 'priority'] });
    await definitionLoaded();
    let labels: string[] = [];
    await waitFor(async () => {
      labels = await inPopover(toolbarButton(/^hide fields/i), checkboxLabels);
      expect(labels).toContain('Status');
    });
    expect(labels).toEqual(['Title', 'Status', 'Priority']);
  });

  it('a field the definition marks hidden is not offered; system fields follow the business fields', async () => {
    mountWithFields(
      FULL_READ,
      {
        title: { type: 'text', label: 'Title' },
        owner_id: { type: 'lookup', label: 'Owner', system: true },
        organization_id: { type: 'lookup', label: 'Organization', hidden: true, system: true },
        discount: { type: 'percent', label: 'Discount' },
        status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }] },
      },
      { columns: TITLE_ONLY },
      { onAddedFieldsChange: vi.fn() },
    );
    await definitionLoaded();
    let labels: string[] = [];
    await waitFor(async () => {
      labels = await inPopover(toolbarButton(/^hide fields/i), checkboxLabels);
      expect(labels).toContain('Discount');
    });
    expect(labels).toEqual(['Title', 'Discount', 'Status', 'Owner']);
  });
});
