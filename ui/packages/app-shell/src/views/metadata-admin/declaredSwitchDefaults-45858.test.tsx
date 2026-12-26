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
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { z } from 'zod';
import { FieldSchema } from '@objectstack/spec/data';
import { InterfacePageConfigSchema, KanbanConfigSchema, ListViewSchema, viewForm } from '@objectstack/spec/ui';
// SchemaForm reaches these through dynamic imports; their first load is paid
// here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { SchemaRendererProvider } from '@object-ui/react';
import { ObjectKanban } from '@object-ui/plugin-kanban';
import { ListView } from '@object-ui/plugin-list';
import '@object-ui/plugin-grid';
import { isFieldAskedOnFlow } from '../../utils/recordFormNavigation';
import { SchemaForm, type FormFieldSpec } from './SchemaForm';

beforeEach(() => window.sessionStorage.clear());
afterEach(cleanup);

const row = (field: string) =>
  (viewForm.sections ?? [])
    .flatMap((s) => (s.fields ?? []) as Array<string | FormFieldSpec>)
    .find((f) => typeof f === 'object' && f.field === field) as FormFieldSpec;
const served = z.toJSONSchema(ListViewSchema as unknown as z.ZodType, { unrepresentable: 'any', io: 'output' }) as Record<string, any>;

let draft: Record<string, any>;
function Harness({ field, initial }: { field: string; initial: Record<string, unknown> }) {
  const [value, setValue] = React.useState(initial);
  React.useEffect(() => { draft = value; }, [value]);
  const { visibleWhen: _gate, ...drawn } = row(field);
  return (
    <SchemaForm
      schema={{ type: 'object', properties: { [field]: served.properties[field] }, $defs: served.$defs }}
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
];

describe('the declared default of a switch is what its reader does without the key', () => {
  it.each(READERS)('%s', async (_name, declaration, does) => {
    const without = await does(undefined);
    cleanup();
    expect(declaration()).toBe(without);
    expect(await does(!without)).toBe(!without);
  });
});
