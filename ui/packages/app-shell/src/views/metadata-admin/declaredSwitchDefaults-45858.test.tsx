// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45858 — a switch nobody set is drawn as the page behaves.
 *
 * The first half draws the served view form: an unset switch whose key declares
 * `default: true` is on, one press writes `false`, the next one `true`. The
 * second half holds each declared default equal to what its reader does without
 * the key, so a renderer's default and the declared one cannot part. The Gantt
 * keys are held in `@object-ui/plugin-gantt`, a report's `includeHeaders` in
 * `@object-ui/plugin-report`.
 *
 * objectstack#46035 — the same two halves for an object's `pinOverview` and
 * `userActions.exportCsv`, drawn from the served object form.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { z } from 'zod';
import { FieldSchema, ObjectSchema, objectForm } from '@objectstack/spec/data';
import { InterfacePageConfigSchema, KanbanConfigSchema, ListViewSchema, viewForm } from '@objectstack/spec/ui';
// SchemaForm reaches these through dynamic imports; their first load is paid
// here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import { isObjectExportOffered } from '@object-ui/core';
import { SchemaRendererProvider } from '@object-ui/react';
import { RECORD_PAGE_PIN_MIN_WIDTH, recordPagePinsDetails } from '@object-ui/plugin-detail';
import { ObjectKanban } from '@object-ui/plugin-kanban';
import { ListView } from '@object-ui/plugin-list';
import '@object-ui/plugin-grid';
import { isFieldAskedOnFlow } from '../../utils/recordFormNavigation';
import { buildRecordDuplicate } from '../../utils/recordDuplicate';
import { SchemaForm, type FormFieldSpec } from './SchemaForm';

beforeEach(() => window.sessionStorage.clear());
afterEach(cleanup);

type Face = { form: { sections?: ReadonlyArray<{ fields?: unknown }> }; served: Record<string, any> };
const face = (form: Face['form'], schema: unknown): Face => ({
  form,
  served: z.toJSONSchema(schema as z.ZodType, { unrepresentable: 'any', io: 'output' }) as Record<string, any>,
});
const VIEW = face(viewForm as Face['form'], ListViewSchema);
const OBJECT_FORM = face(objectForm as Face['form'], ObjectSchema);
const row = ({ form }: Face, field: string) =>
  (form.sections ?? [])
    .flatMap((s) => (s.fields ?? []) as Array<string | FormFieldSpec>)
    .find((f) => typeof f === 'object' && f.field === field) as FormFieldSpec;

let draft: Record<string, any>;
function Harness({ field, initial, of = VIEW }: { field: string; initial: Record<string, unknown>; of?: Face }) {
  const [value, setValue] = React.useState(initial);
  React.useEffect(() => { draft = value; }, [value]);
  const { visibleWhen: _gate, ...drawn } = row(of, field);
  return (
    <SchemaForm
      schema={{ type: 'object', properties: { [field]: of.served.properties[field] }, $defs: of.served.$defs }}
      form={{ type: 'simple', sections: [{ label: 'Layout', fields: [drawn] }] }}
      value={value}
      onChange={setValue}
    />
  );
}
const switchAt = (path: string) => document.getElementById(`mdf-${path}`) as HTMLElement;

describe('Studio draws an unset switch by its declared default', () => {
  const GANTT = { startDateField: 'starts', endDateField: 'ends', titleField: 'name' };

  it.each([
    ['kanban', 'showFieldLabels', { groupByField: 'status', columns: ['name'] }],
    ['kanban', 'hideEmptyFields', { groupByField: 'status', columns: ['name'] }],
    ['gantt', 'autoZoomToFilter', GANTT],
    ['gantt', 'dependencyTypes', GANTT],
  ])('%s.%s: on while unset; a press writes false, the next one true', (field, key, stored) => {
    render(<Harness field={field} initial={{ [field]: stored }} />);
    expect(switchAt(`${field}.${key}`)).toHaveAttribute('aria-checked', 'true');
    expect(draft).toEqual({ [field]: stored });
    fireEvent.click(switchAt(`${field}.${key}`));
    expect(draft).toEqual({ [field]: { ...stored, [key]: false } });
    expect(switchAt(`${field}.${key}`)).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(switchAt(`${field}.${key}`));
    expect(draft).toEqual({ [field]: { ...stored, [key]: true } });
  });

  it.each(['move', 'resize', 'progress', 'link'])('gantt.interactions.%s: on in a block nobody wrote', (key) => {
    render(<Harness field="gantt" initial={{ gantt: GANTT }} />);
    expect(switchAt(`gantt.interactions.${key}`)).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(switchAt(`gantt.interactions.${key}`));
    expect(draft).toEqual({ gantt: { ...GANTT, interactions: { [key]: false } } });
  });

  it('gantt.timeSegments.showMidnight: on while unset', () => {
    render(<Harness field="gantt" initial={{ gantt: GANTT }} />);
    expect(switchAt('gantt.timeSegments.showMidnight')).toHaveAttribute('aria-checked', 'true');
  });

  it('a switch that is off by default, or declares none, stays off', () => {
    render(<Harness field="kanban" initial={{ kanban: { groupByField: 'status', columns: ['name'] } }} />);
    expect(switchAt('kanban.cardFooter.comments')).toHaveAttribute('aria-checked', 'false');
    cleanup();
    render(<Harness field="gantt" initial={{ gantt: GANTT }} />);
    expect(switchAt('gantt.resourceView')).toHaveAttribute('aria-checked', 'false');
  });

  it("an object's pinOverview: on while unset; a press writes false, the next one true", () => {
    render(<Harness of={OBJECT_FORM} field="pinOverview" initial={{ name: 'deal' }} />);
    expect(switchAt('pinOverview')).toHaveAttribute('aria-checked', 'true');
    expect(draft).toEqual({ name: 'deal' });
    fireEvent.click(switchAt('pinOverview'));
    expect(draft).toEqual({ name: 'deal', pinOverview: false });
    fireEvent.click(switchAt('pinOverview'));
    expect(draft).toEqual({ name: 'deal', pinOverview: true });
  });

  it("an object's userActions.exportCsv: on in a block nobody wrote; the entries whose default follows the object stay off", () => {
    render(<Harness of={OBJECT_FORM} field="userActions" initial={{ name: 'deal' }} />);
    expect(switchAt('userActions.exportCsv')).toHaveAttribute('aria-checked', 'true');
    for (const key of ['create', 'import', 'edit', 'delete', 'transfer']) {
      expect(switchAt(`userActions.${key}`)).toHaveAttribute('aria-checked', 'false');
    }
    expect(draft).toEqual({ name: 'deal' });
    fireEvent.click(switchAt('userActions.exportCsv'));
    expect(draft).toEqual({ name: 'deal', userActions: { exportCsv: false } });
    fireEvent.click(switchAt('userActions.exportCsv'));
    expect(draft).toEqual({ name: 'deal', userActions: { exportCsv: true } });
  });
});

const OBJECT = {
  name: 'deal',
  fields: {
    id: { type: 'text' },
    name: { type: 'text', label: 'Name' },
    region: { type: 'text', label: 'Region' },
    stage: { name: 'stage', type: 'select', label: 'Stage', options: [{ value: 'open', label: 'Open' }] },
  },
};
const ROWS = [{ id: 'd1', name: 'Alpha', stage: 'open', region: 'North' }, { id: 'd2', name: 'Beta', stage: 'open', region: null }];
// One identity for the file: the readers key their effects on it.
const dataSource = {
  find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
  findOne: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  getObjectSchema: vi.fn(async () => OBJECT),
} as any;

async function drawn(node: React.ReactElement): Promise<HTMLElement> {
  const { container } = render(<SchemaRendererProvider dataSource={dataSource}>{node}</SchemaRendererProvider>);
  await waitFor(() => expect(container.textContent).toContain('Beta'));
  return container;
}
const board = (extra: Record<string, unknown>) =>
  drawn(<ObjectKanban schema={{ type: 'object-kanban', objectName: 'deal', groupBy: 'stage', cardFields: ['region'], ...extra } as any} dataSource={dataSource} />);
const list = (extra: Record<string, unknown>, props: Record<string, unknown> = {}) =>
  drawn(<ListView {...props} schema={{ type: 'list-view', objectName: 'deal', viewType: 'grid', columns: ['name', 'region'], ...extra } as any} dataSource={dataSource} />);

const declared = (schema: any, key: string): unknown => schema.shape[key].meta()?.default;
const at = (key: string, value: boolean | undefined) => (value === undefined ? {} : { [key]: value });

/** Whether the list says how many records it holds, as the page header it hands the count to is told. */
const countsRecords = async (value: boolean | undefined) => {
  const heading = ({ recordCount }: { recordCount: number | null }) => <i data-testid="count">{recordCount ?? 'none'}</i>;
  await list(at('showRecordCount', value), { toolbarLeading: heading });
  return screen.getByTestId('count').textContent === '2';
};

/** Every `managedBy` bucket the object schema declares, and none. */
const BUCKETS: ReadonlyArray<string | undefined> = [undefined, ...(OBJECT_FORM.served.properties.managedBy.enum as string[])];
/** Whether Export is offered, one answer over every bucket: a declared default holds only if they agree. */
const offersExport = async (value: boolean | undefined) => {
  const answers = new Set(BUCKETS.map((managedBy) =>
    isObjectExportOffered({ ...at('managedBy', managedBy as never), userActions: at('exportCsv', value) } as never)));
  expect([...answers]).toHaveLength(1);
  return [...answers][0];
};
/** Whether a wide full record page with another tab pins its overview. */
const pinsOverview = async (value: boolean | undefined) =>
  recordPagePinsDetails(RECORD_PAGE_PIN_MIN_WIDTH, { details: [], timeline: [{ type: 'record:activity' }], related: [] } as never, true, value);

/** Whether the page does what the switch names, with the key at `value`. */
const READERS: ReadonlyArray<[string, () => unknown, (value: boolean | undefined) => Promise<boolean>]> = [
  ['kanban.showFieldLabels', () => declared(KanbanConfigSchema, 'showFieldLabels'),
    async (v) => (await board(at('showFieldLabels', v))).querySelectorAll('dt').length > 0],
  ['kanban.hideEmptyFields', () => declared(KanbanConfigSchema, 'hideEmptyFields'),
    async (v) => (await board(at('hideEmptyFields', v))).querySelector('[data-kanban-card-field-empty]') === null],
  ['resizable', () => declared(ListViewSchema, 'resizable'),
    async (v) => (await list(at('resizable', v))).querySelector('.cursor-col-resize') !== null],
  ['showRecordCount', () => declared(ListViewSchema, 'showRecordCount'),
    countsRecords],
  // A list page hands its own key to the same list unchanged (`InterfaceListPage`).
  ['interfaceConfig.showRecordCount', () => declared(InterfacePageConfigSchema, 'showRecordCount'),
    countsRecords],
  ['compactToolbar', () => declared(ListViewSchema, 'compactToolbar'),
    async (v) => { await list(at('compactToolbar', v)); return screen.queryByTestId('toolbar-display-trigger') !== null; }],
  ['showOnCreate', () => declared(FieldSchema, 'showOnCreate'),
    async (v) => isFieldAskedOnFlow(at('showOnCreate', v), 'create')],
  ['field clone', () => declared(FieldSchema, 'clone'),
    async (v) => 'note' in buildRecordDuplicate({
      object: { name: 'o', fields: { note: { type: 'text', ...at('clone', v) } } }, source: { id: 's', note: 'x' }, perms: null,
    }).values],
  ['object pinOverview', () => declared(ObjectSchema, 'pinOverview'),
    pinsOverview],
  ['object userActions.exportCsv', () => OBJECT_FORM.served.properties.userActions.properties.exportCsv.default,
    offersExport],
];

describe('the declared default of a switch is what its reader does without the key', () => {
  it.each(READERS)('%s', async (_name, declaration, does) => {
    const without = await does(undefined);
    cleanup();
    expect(declaration()).toBe(without);
    expect(await does(!without)).toBe(!without);
  });
});
