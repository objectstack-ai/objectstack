// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45521 — the list page's half of creating a field: who is
 * offered it, where the new column goes, how the list reads a field that is
 * not saved yet, and which record pages show it by themselves.
 */

import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';

const gate = vi.hoisted(() => ({ posture: 'edit' as string | null, walled: false }));
vi.mock('../hooks/useStudioDesignGate', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useStudioEntryGate: (path: string | null) => (path && gate.posture ? { posture: gate.posture } : null),
}));
vi.mock('./studio-design/customizeOverride', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCustomizeDoorWalled: () => gate.walled,
}));

import {
  boardWithoutStaged,
  listStateWithoutStaged,
  recordPageTakesNewFields,
  objectWithFieldEdits,
  stagedFieldsDataSource,
  useNewFieldTarget,
  useObjectViewNewField,
  viewWithColumn,
  viewWithoutStaged,
  type NewFieldTarget,
  type ObjectViewNewField,
} from './objectViewNewField';
import { objectChangeKey, type ObjectChange } from '../layout/designModeObjectChange';
import { layKanbanDraft, type KanbanDraft } from './listDraftStore';
import { kanbanDraftToSave } from './objectViewOptions';
import { buildViewTabs } from './objectViewTabs';
import { DesignModeProvider, useDesignModeChange, useDesignModeController, type DesignModeValue } from '../layout/designMode';

const OBJECT = { name: 'account', _packageId: 'app.crm', fields: { name: { label: 'Name' }, phone: { label: 'Phone' } } };
const VIEW = { id: 'v1', columns: ['name'] };

/** What the last render answered. */
const seen = {} as { mode: DesignModeValue; offered: ObjectViewNewField; target: NewFieldTarget | null; stage: ReturnType<typeof useDesignModeChange<ObjectChange>>['stage'] };
function Probe() {
  const target = useNewFieldTarget();
  const { stage } = useDesignModeChange<ObjectChange>(objectChangeKey('account'));
  React.useLayoutEffect(() => { seen.target = target; seen.stage = stage; });
  return null;
}
type Args = Parameters<typeof useObjectViewNewField>[0];
function Page(props: Partial<Args>) {
  const offered = useObjectViewNewField({
    objectDef: OBJECT, dataSource: {} as never, appSegment: 'crm', offered: true, layout: 'grid', view: VIEW, columnsShown: {},
    shared: { stageable: true, reason: null, stage: () => {} }, personal: null, revealHidden: () => {}, ...props,
  });
  React.useLayoutEffect(() => { seen.offered = offered; });
  return <>{offered.provide(<Probe />)}</>;
}
function Shell(props: Partial<Args>) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  React.useLayoutEffect(() => { seen.mode = mode; });
  return <DesignModeProvider value={mode}><Page {...props} /></DesignModeProvider>;
}

beforeEach(() => {
  gate.posture = 'edit';
  gate.walled = false;
});
afterEach(cleanup);

describe('objectstack#45521 — who is offered a new field', () => {
  it('an administrator on a grid: the entry enters the design mode, and only there the table ends with 「+」', async () => {
    render(<Shell />);
    await waitFor(() => expect(seen.offered.fieldCreation).toBeDefined());
    expect(seen.offered.fieldCreation?.atTableEnd).toBe(false);
    act(() => { expect(seen.offered.fieldCreation?.onStart()).toBe(true); });
    expect(seen.mode.active).toBe(true);
    expect(seen.offered.fieldCreation?.atTableEnd).toBe(true);
  });

  it('an installed object too, unless its customization is refused to this reader', () => {
    gate.posture = 'view';
    render(<Shell />);
    expect(seen.target).toMatchObject({ installed: true });
    cleanup();
    gate.walled = true;
    render(<Shell />);
    expect(seen.target).toBeNull();
  });

  it.each<[string, Partial<Args>]>([
    ['a reader who may not change shared views', { offered: false }],
    ['a layout without columns', { layout: 'kanban' }],
    ['a list nothing stores', { shared: null }],
    ['an object of an external datasource', { objectDef: { ...OBJECT, external: { remoteName: 't' } } }],
  ])('not %s', (_who, props) => {
    render(<Shell {...props} />);
    expect(seen.target).toBeNull();
    expect(seen.offered.fieldCreation).toBeUndefined();
  });
});

describe('objectstack#45521 — where the new column goes', () => {
  it('into the shared view, staged', () => {
    const stage = vi.fn();
    render(<Shell shared={{ stageable: true, reason: null, stage }} />);
    act(() => seen.target!.showColumn('grade'));
    expect(stage).toHaveBeenCalledWith({ id: 'v1', columns: ['name', 'grade'] });
  });

  it('into the reader\'s own view when that is open, saved with the mode\'s 「Save」 and not before', async () => {
    const save = vi.fn(async () => true);
    render(<Shell shared={null} personal={{ id: 'p1', label: 'Mine', save }} />);
    expect(seen.target?.ownView).toBe(true);
    act(() => { seen.mode.enter(); });
    act(() => seen.target!.showColumn('grade'));
    expect(seen.mode.notes.join()).toContain('Mine');
    expect(save).not.toHaveBeenCalled();
    await act(async () => { await seen.mode.save(); });
    expect(save).toHaveBeenCalledWith(['grade']);
  });

  it('what the reader\'s list holds of a field that is not saved stays out of the view they save', () => {
    const state = {
      preference: { addedFields: ['phone', 'grade'] },
      url: { grouping: { fields: [{ field: 'grade', order: 'asc' as const, collapsed: false }] } },
      toolbarFilters: { conditions: [['grade', '=', 'a'], ['or', ['phone', '=', '1'], ['grade', '=', 'b']], ['phone', 'in', ['grade']]], chipsChanged: true },
      display: {
        viewType: 'kanban',
        rowColor: { field: 'grade' },
      },
    };
    expect(listStateWithoutStaged(state, { grade: {} })).toStrictEqual({
      preference: { addedFields: ['phone'] },
      url: { grouping: undefined },
      toolbarFilters: { conditions: [['phone', 'in', ['grade']]], chipsChanged: true },
      display: { viewType: 'kanban' },
    });
    const kept = { display: { rowColor: null } };
    expect(listStateWithoutStaged(kept, { grade: {} })).toStrictEqual(kept);
    expect(listStateWithoutStaged(state, undefined)).toBe(state);
  });

  it('a board they save keeps its own lanes: those of a lane field that is not saved go with it', () => {
    const staged = { stage: {}, paid: {} };
    const stored = (own: object, board: KanbanDraft) => layKanbanDraft({ ...own }, boardWithoutStaged(board, staged));
    const own = { groupByField: 'status', lanes: ['new', 'paid'] };
    expect(stored(own, { groupByField: 'stage', lanes: null })).toStrictEqual(own);
    expect(stored(own, { groupByField: 'stage', lanes: ['one'] })).toStrictEqual(own);
    // A lane is an option's value, whatever a field not saved yet is called.
    expect(stored(own, { lanes: ['paid'] })).toStrictEqual({ groupByField: 'status', lanes: ['paid'] });
    expect(stored(own, { groupByField: 'owner', lanes: null })).toStrictEqual({ groupByField: 'owner' });
    expect(stored(own, { columns: ['name', 'stage'], summary: { function: 'sum', field: 'paid' }, hideEmptyFields: false }))
      .toStrictEqual({ ...own, columns: ['name'], hideEmptyFields: false });
    expect(boardWithoutStaged({ groupByField: 'stage' }, staged)).toBeUndefined();
    // Chosen on a lane field that is staged, not picked in this draft.
    expect(boardWithoutStaged({ lanes: ['one'] }, staged, 'stage')).toBeUndefined();
    // A view that names no lane field keeps the one its board draws.
    const object = { fields: { status: { type: 'select', options: [{ value: 'new' }] } } };
    expect(kanbanDraftToSave({}, object, boardWithoutStaged({ groupByField: 'stage', showFieldLabels: false }, staged)))
      .toMatchObject({ groupByField: 'status', showFieldLabels: false });
  });

  it('a hidden column is shown again; the column objects of a view stay objects', () => {
    expect(viewWithColumn({ columns: ['name', 'phone'], hiddenFields: ['phone'] }, 'phone')).toEqual({ columns: ['name', 'phone'] });
    expect(viewWithColumn({ columns: [{ field: 'name' }] }, 'grade')).toEqual({ columns: [{ field: 'name' }, { field: 'grade' }] });
  });

  it('a view saved apart from the mode is stored without the fields that are not saved', () => {
    expect(viewWithoutStaged({ columns: ['name', { field: 'grade' }] }, { grade: {} })).toEqual({ columns: ['name'] });
    expect(viewWithoutStaged(VIEW, { grade: {} })).toEqual(VIEW);
    // The open shared view as changed and staged: a part that names the field is the stored view's again.
    const stored = { type: 'grid', columns: ['name'], grouping: { fields: [{ field: 'phone' }] } };
    expect(viewWithoutStaged({
      type: 'kanban', kanban: { groupByField: 'grade' }, columns: ['name', 'grade'], sort: [{ field: 'name', order: 'asc' }],
      grouping: { fields: [{ field: 'grade' }] }, rowColor: { field: 'grade' }, filter: [['upgrade', '=', 1]],
    }, { grade: {} }, stored)).toStrictEqual({ ...stored, sort: [{ field: 'name', order: 'asc' }], filter: [['upgrade', '=', 1]] });
    // The layout goes back in whatever order the body has the two, and stands when another lane field was picked since.
    const board = { kanban: { groupByField: 'grade', lanes: ['a'], columns: ['name'] }, type: 'kanban' };
    expect(viewWithoutStaged(board, { grade: {} }, { type: 'grid' })).toStrictEqual({ type: 'grid' });
    expect(viewWithoutStaged(board, { grade: {} }, { type: 'grid' }, 'grade')).toStrictEqual({ type: 'grid' });
    expect(viewWithoutStaged(board, { grade: {} }, { type: 'grid' }, 'status')).toEqual({ type: 'kanban', kanban: { groupByField: 'status', columns: ['name'] } });
    // An any-of group that names the field goes whole.
    const anyOf = (field: string) => ({ or: [{ field, operator: 'equals', value: true }, { field, operator: 'equals', value: false }] });
    expect(viewWithoutStaged({ filter: [anyOf('grade'), anyOf('active')] }, { grade: {} })).toEqual({ filter: [anyOf('active')] });
    expect(viewWithoutStaged({ filter: [anyOf('grade')] }, { grade: {} })).toEqual({});
    // Beside it, everything else the reader changed stays; a value or a direction is no field, whatever it is spelled like.
    const rest = {
      sort: [{ field: 'name', order: 'asc' }], filter: [{ field: 'status', operator: 'equals', value: 'order' }],
      kanban: { groupByField: 'status', lanes: ['order'], columns: ['name'] },
    };
    expect(viewWithoutStaged({
      sort: [...rest.sort, { field: 'order', order: 'asc' }], filter: [...rest.filter, { field: 'value', operator: 'equals', value: 1 }],
      kanban: { ...rest.kanban, columns: ['name', 'order'], summary: { function: 'sum', field: 'value' } },
      userFilters: { fields: [{ field: 'status' }, { field: 'order' }] },
    }, { order: {}, value: {} })).toStrictEqual({ ...rest, userFilters: { fields: [{ field: 'status' }] } });
  });
});

describe('objectstack#45521 — a field not saved yet', () => {
  it('is drawn read-only from the object, and no read asks the server for it', async () => {
    const find = vi.fn(async () => ({ data: [], total: 0 }));
    const source = { find, getObjectSchema: async () => ({ name: 'account', fields: OBJECT.fields }) };
    const read = stagedFieldsDataSource(source as never, 'account', { added: { grade: { type: 'text', label: 'Grade' } } });
    const schema = await read.getObjectSchema('account');
    expect(schema.fields.grade).toMatchObject({ label: 'Grade', readonly: true, _draftOnly: true });
    await read.find('account', { $select: ['name', 'grade'], $top: 5 });
    expect(find).toHaveBeenLastCalledWith('account', { $select: ['name'], $top: 5 });
    await read.find('contact', { $select: ['grade'] });
    expect(find).toHaveBeenLastCalledWith('contact', { $select: ['grade'] });
  });

  it('shows by itself on the record page the platform builds, and on a designed one that takes the object\'s layout', () => {
    const details = (properties: object) => ({ regions: [{ components: [{ type: 'record:details', properties }] }] });
    expect(recordPageTakesNewFields({ page: null, slots: null })).toBe(true);
    expect(recordPageTakesNewFields({ page: null, slots: { header: [] } })).toBe(true);
    expect(recordPageTakesNewFields({ page: details({}), slots: null })).toBe(true);
    expect(recordPageTakesNewFields({ page: details({ sections: [{ fields: ['name'] }, { group: '*' }] }), slots: null })).toBe(true);
    expect(recordPageTakesNewFields({ page: details({ sections: [{ fields: ['name'] }] }), slots: null })).toBe(false);
    expect(recordPageTakesNewFields({ page: details({ fields: ['name'] }), slots: null })).toBe(false);
    expect(recordPageTakesNewFields({ page: { regions: [] }, slots: null })).toBe(false);
  });
});

describe('objectstack#45521 — a field edited and not saved yet', () => {
  const options = [{ value: 'a', label: 'A', color: '#111111' }, { value: 'b', label: 'B' }];

  it('is drawn as it will be saved: its options renamed and recoloured in the cells, its new name on the header', async () => {
    const schema = objectWithFieldEdits({ name: 'account', fields: { ...OBJECT.fields, grade: { type: 'select', options } } }, {
      grade: { shown: 'Grade', own: true, options: [{ value: 'b', label: 'Best' }, { value: 'a', withdrawn: true }] },
      gone: { shown: 'Gone', own: true, label: 'Gone' },
    }) as { fields: Record<string, { options: object[] }> };
    expect(schema.fields.grade.options).toEqual([
      { value: 'b', label: 'Best' },
      { value: 'a', label: 'A', color: '#111111', visibleWhen: { dialect: 'cel', source: 'false' } },
    ]);
    expect(schema.fields.gone).toBeUndefined();
  });

  it('of an installed app keeps the options that were not renamed', () => {
    const schema = objectWithFieldEdits({ fields: { grade: { type: 'select', options } } }, {
      grade: { shown: 'Grade', own: false, options: [{ value: 'b', label: 'Best' }] },
    }) as { fields: Record<string, { options: object[] }> };
    expect(schema.fields.grade.options).toEqual([options[0], { value: 'b', label: 'Best' }]);
  });

  it('is marked, under its new name unless the view names the column; the entry is for the object\'s own fields', async () => {
    const edit = { shown: 'Title', own: true, label: 'Title' };
    const stage = () => act(() => {
      seen.mode.enter();
      seen.stage({ objectName: 'account', packageId: 'app.crm', fieldEdits: { edited: { name: edit } } }, async () => {});
    });
    const objectDef = { ...OBJECT, fields: { ...OBJECT.fields, created_at: { type: 'datetime' }, kept: { type: 'text', system: true } } };
    render(<Shell objectDef={objectDef} />);
    await waitFor(() => expect(seen.offered.fieldEditing).toBeDefined());
    const { offers } = seen.offered.fieldEditing!;
    expect(['name', 'created_at', 'kept', 'account.name'].filter(offers)).toEqual(['name']);
    stage();
    expect(seen.offered.stagedFields?.edited).toEqual({ name: edit });
    expect(Object.keys(seen.offered.fieldCreation!.columnMarks!)).toEqual(['name']);
    expect(seen.offered.fieldCreation!.columnLabels).toEqual({ name: 'Title' });
    cleanup();
    render(<Shell view={{ ...VIEW, columns: [{ field: 'name', label: 'Mine' }] }} />);
    stage();
    await waitFor(() => expect(seen.offered.fieldCreation?.columnMarks).toBeDefined());
    expect(seen.offered.fieldCreation!.columnLabels).toBeUndefined();
  });
});

describe('objectstack#45521 — the generated list once it is kept as a shared view', () => {
  const tabs = (savedViews: object[]) => buildViewTabs({
    definedViews: {}, savedViews, viewOverrides: {}, fallbackTab: () => ({ id: 'all', type: 'grid' }),
  }).map((tab) => tab.id);

  it('is drawn once, as that view; another shared view stands beside it as before', () => {
    expect(tabs([])).toEqual(['all']);
    expect(tabs([{ name: 'account.all', object: 'account' }])).toEqual(['account.all']);
    expect(tabs([{ name: 'account.mine', object: 'account' }])).toEqual(['all', 'account.mine']);
    // Kept, it stays first: what everyone opens on does not move.
    expect(tabs([{ name: 'account.active', object: 'account' }, { name: 'account.all', object: 'account' }])).toEqual(['account.all', 'account.active']);
  });
});
