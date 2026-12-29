/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#35490 (ADR-0158 R1 display): a quantity's `unitConfig` reaches
 * the DETAIL cells through each place this package hand-copies field metadata
 * for them, and the row they read the unit off carries its code:
 *
 *  - `ENRICHED_FIELD_METADATA_KEYS` (`enrichDetailField`), which `DetailSection`
 *    and `HeaderHighlight` share;
 *  - `buildRecordDetailFields` (`RecordDetailPanel`), the quick-look overlay;
 *  - `RelatedList`'s cell bag and its `$select`, for a code column not shown.
 *
 * The unit rows come from the host's data source, as the console provides it.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { InlineEditProvider, RecordContextProvider, SchemaRendererProvider, useInlineEdit } from '@object-ui/react';
import '@object-ui/components';
import type { DetailViewSection } from '@object-ui/types';
import { DetailSection } from '../DetailSection';
import { DetailView } from '../DetailView';
import { RecordDetailPanel } from '../RecordDetailPanel';
import { HeaderHighlight } from '../HeaderHighlight';
import { RelatedList } from '../RelatedList';
import { INLINE_PLAIN_TEXT_INPUT_TESTID } from '../InlineFieldInput';
import { DefaultRecordPageContext } from '../defaultRecordPage';

vi.stubGlobal(
  'fetch',
  vi.fn(async () => ({ ok: true, json: async () => ({ record: { visible: true } }) })),
);

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(cleanup);

const FIELDS = {
  name: { type: 'text', label: 'Name' },
  qty: { type: 'number', label: 'Qty', unitConfig: { unitMode: 'record', unitField: 'unit_code' } },
  weight: { type: 'number', label: 'Weight', unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
  unit_code: { type: 'text', label: 'Unit' },
};
const RECORD = { id: 'r1', name: 'Tower', qty: 4, weight: 1.25, unit_code: 'BOX_12', organization_id: 'org_a' };

function unitSource(rows: Record<string, unknown>[] = [RECORD]) {
  const calls: Array<{ object: string; params: Record<string, unknown> }> = [];
  return {
    calls,
    getObjectSchema: vi.fn(async () => ({ name: 'line', fields: FIELDS })),
    find: vi.fn(async (object: string, params: Record<string, unknown>) => {
      calls.push({ object, params });
      if (object === 'sys_unit') return { data: [{ code: 'BOX_12', label: 'Box of 12', decimal_places: 1, retired: false, organization_id: 'org_a' }] };
      if (object === 'sys_standard_unit_setting') return { data: [{ code: 'KGM', decimal_places: 1, organization_id: 'org_a' }] };
      const sel = Array.isArray(params?.$select) ? (params.$select as string[]) : undefined;
      const data = rows.map((r) => (sel ? Object.fromEntries(Object.entries(r).filter(([k]) => k === 'id' || sel.includes(k))) : r));
      return { data, total: data.length };
    }),
  };
}

const flat = (s: string | null | undefined) => (s ?? '').replace(/\u00a0/g, ' ');

describe('the declared unitConfig reaches the detail cells (objectstack#35490)', () => {
  it('DetailSection: a record-mode and a fixed-mode quantity, with their unit labels', async () => {
    const ds = unitSource();
    const section = { title: 'S', fields: [{ name: 'qty' }, { name: 'weight' }] } as unknown as DetailViewSection;
    const { container } = render(
      <SchemaRendererProvider dataSource={ds as never}>
        <DetailSection section={section} data={RECORD} objectSchema={{ fields: FIELDS }} />
      </SchemaRendererProvider>,
    );
    await waitFor(() => {
      expect(flat(container.textContent)).toContain('4.0 Box of 12');
      expect(flat(container.textContent)).toContain('1.3 kilogram');
    });
  });

  it("RecordDetailPanel: through the panel's own field build", async () => {
    const ds = unitSource();
    const { container } = render(
      <SchemaRendererProvider dataSource={ds as never}>
        <RecordDetailPanel record={RECORD} objectName="line" recordId="r1" objectSchema={{ fields: FIELDS }} />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(flat(container.textContent)).toContain('4.0 Box of 12'));
  });

  it("RelatedList: through the cell bag, with the unit column not shown, so the read carries it", async () => {
    const ds = unitSource();
    const { container } = render(
      <SchemaRendererProvider dataSource={ds as never}>
        <RelatedList
          title="Lines"
          type="table"
          api="line"
          objectName="line"
          referenceField="parent"
          parentId="P-1"
          columns={['name', 'qty'] as never}
          dataSource={ds as never}
        />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(container.textContent).toContain('Tower'));
    await waitFor(() => {
      const cells = Array.from(container.querySelectorAll('tbody td')).map((td) => flat(td.textContent).trim());
      expect(cells, `cells: ${JSON.stringify(cells)}`).toContain('4.0 Box of 12');
    });
    const read = ds.calls.find((c) => c.object === 'line');
    expect(read?.params.$select).toEqual(expect.arrayContaining(['unit_code', 'organization_id']));
  });
});

/*
 * objectstack#44374 — a unit field reads by its unit's name on the record page
 * and in the related list: one that declares `unitMode: 'code'`, and one that
 * is a unit only because a quantity points at it. The row's organization
 * arrives as text or, from a list that expands its lookups, as a record.
 */
const DELIVERY_FIELDS = {
  name: { name: 'name', type: 'text', label: 'Item' },
  unit: { name: 'unit', type: 'text', label: 'Unit', unitConfig: { unitMode: 'code' } },
  weight: { name: 'weight', type: 'number', label: 'Weight', unitConfig: { unitMode: 'record', unitField: 'weight_unit' } },
  weight_unit: { name: 'weight_unit', type: 'text', label: 'Weight unit' },
};
const ORG_A = { id: 'org_a', name: 'Acme' };
const DELIVERY_ROWS = [
  { id: 'd1', name: 'Mug', unit: 'H87', weight: 8, weight_unit: 'KGM', organization_id: ORG_A },
  { id: 'd2', name: 'Tea', unit: 'BOX', weight: 15, weight_unit: 'JIN', organization_id: ORG_A },
  { id: 'd3', name: 'Tea B', unit: 'BOX', weight: 15, weight_unit: 'JIN', organization_id: 'org_b' },
  { id: 'd4', name: 'Old', unit: 'OLD', weight: 1, weight_unit: 'NOPE', organization_id: ORG_A },
];
const DELIVERY_UNITS = [
  { code: 'BOX', label: 'Box of 12', retired: false, organization_id: 'org_a' },
  { code: 'BOX', label: 'Box of 24', retired: false, organization_id: 'org_b' },
  { code: 'JIN', label: 'Jin', retired: false, organization_id: 'org_a' },
  { code: 'JIN', label: 'Jin B', retired: false, organization_id: 'org_b' },
  { code: 'OLD', label: 'Old box', retired: true, organization_id: 'org_a' },
];
function deliverySource() {
  const reads: Array<Record<string, unknown>> = [];
  return {
    reads,
    getObjectSchema: vi.fn(async () => ({ name: 'delivery_line', fields: DELIVERY_FIELDS })),
    find: vi.fn(async (object: string, params: Record<string, unknown>) => {
      if (object === 'sys_unit') return { data: DELIVERY_UNITS };
      if (object === 'sys_standard_unit_setting') return { data: [] };
      reads.push(params);
      const sel = Array.isArray(params?.$select) ? (params.$select as string[]) : undefined;
      const data = DELIVERY_ROWS.map((r) => (sel ? Object.fromEntries(Object.entries(r).filter(([k]) => k === 'id' || sel.includes(k))) : r));
      return { data, total: data.length };
    }),
  };
}

describe('a unit field reads by its unit name on the record page (objectstack#44374)', () => {
  const [mug, tea, teaB, old] = DELIVERY_ROWS;
  const section = { title: 'S', fields: [{ name: 'unit' }, { name: 'weight_unit' }] } as unknown as DetailViewSection;
  const faces = {
    DetailSection: (data: Record<string, unknown>) => (
      <DetailSection section={section} data={data} objectSchema={{ fields: DELIVERY_FIELDS }} />
    ),
    HeaderHighlight: (data: Record<string, unknown>) => (
      <HeaderHighlight fields={[{ name: 'unit' }, { name: 'weight_unit' }] as never} data={data} objectSchema={{ fields: DELIVERY_FIELDS }} />
    ),
  };

  it.each([
    ['DetailSection', 'standard units', mug, ['piece', 'kilogram']],
    ['DetailSection', 'own units, expanded organization', tea, ['Box of 12', 'Jin']],
    ['DetailSection', 'own units, organization as text', teaB, ['Box of 24', 'Jin B']],
    ['DetailSection', 'a retired unit and an unknown code', old, ['OLD', 'NOPE']],
    ['HeaderHighlight', 'standard units', mug, ['piece', 'kilogram']],
    ['HeaderHighlight', 'own units, expanded organization', tea, ['Box of 12', 'Jin']],
    ['HeaderHighlight', 'own units, organization as text', teaB, ['Box of 24', 'Jin B']],
    ['HeaderHighlight', 'a retired unit and an unknown code', old, ['OLD', 'NOPE']],
  ] as const)('%s: %s', async (face, _case, record, expected) => {
    render(<SchemaRendererProvider dataSource={deliverySource() as never}>{faces[face](record)}</SchemaRendererProvider>);
    for (const text of expected) expect(await screen.findByText(text)).toBeInTheDocument();
  });
});

describe('a unit field reads by its unit name in the related list (objectstack#44374)', () => {
  it('each row in its own organization, with the quantity not a shown column', async () => {
    const ds = deliverySource();
    const { container } = render(
      <SchemaRendererProvider dataSource={ds as never}>
        <RelatedList
          title="Lines"
          type="table"
          api="delivery_line"
          objectName="delivery_line"
          referenceField="delivery"
          parentId="D-1"
          columns={['name', 'unit', 'weight_unit'] as never}
          dataSource={ds as never}
        />
      </SchemaRendererProvider>,
    );
    const cellsOf = () =>
      Array.from(container.querySelectorAll('tbody tr')).map((tr) =>
        Array.from(tr.querySelectorAll('td')).map((td) => flat(td.textContent).trim()).filter(Boolean),
      );
    await waitFor(() => {
      const cells = cellsOf();
      expect(cells[0]).toEqual(expect.arrayContaining(['Mug', 'piece', 'kilogram']));
      expect(cells[1]).toEqual(expect.arrayContaining(['Tea', 'Box of 12', 'Jin']));
      expect(cells[2]).toEqual(expect.arrayContaining(['Tea B', 'Box of 24', 'Jin B']));
      expect(cells[3]).toEqual(expect.arrayContaining(['Old', 'OLD', 'NOPE']));
    });
    // A pointed-at unit column alone brings the organization that names it.
    expect(ds.reads[0]?.$select).toEqual(expect.arrayContaining(['weight_unit', 'organization_id']));
  });
});

/*
 * objectstack#44599 — the summary chips beside the record's title, the one band
 * of the page that prints a string: a unit reads by its name there too, and a
 * quantity with its unit.
 */
describe('a summary chip draws a unit by its name (objectstack#44599)', () => {
  const UNITS = [...DELIVERY_UNITS, { code: 'CRATE', label: 'Crate B', retired: false, organization_id: 'org_b' }];
  const page = (record: Record<string, unknown>) => {
    const ds = {
      ...deliverySource(),
      find: vi.fn(async (object: string) => ({ data: object === 'sys_unit' ? UNITS : [] })),
      findOne: vi.fn(async () => record),
    };
    const { container } = render(
      <SchemaRendererProvider dataSource={ds as never}>
        <DetailView
          dataSource={ds as never}
          schema={{
            type: 'record:details',
            objectName: 'delivery_line',
            summaryFields: ['unit', 'weight', 'weight_unit'],
            fields: [],
            data: record,
          } as never}
        />
      </SchemaRendererProvider>,
    );
    return { container, find: ds.find };
  };
  const chip = (c: HTMLElement, name: string) => flat(c.querySelector(`[data-summary-chip="${name}"]`)?.textContent);

  it.each([
    ['own units, expanded organization', DELIVERY_ROWS[1], ['Unit: Box of 12', 'Weight: 15 Jin', 'Weight unit: Jin']],
    ['own units, organization as text', DELIVERY_ROWS[2], ['Unit: Box of 24', 'Weight: 15 Jin B', 'Weight unit: Jin B']],
    [
      "a code only another organization names",
      { id: 'd5', name: 'Foreign', unit: 'CRATE', weight: 2, weight_unit: 'CRATE', organization_id: 'org_a' },
      ['Unit: CRATE', 'Weight: 2 CRATE', 'Weight unit: CRATE'],
    ],
    ['a retired unit and an unknown code', DELIVERY_ROWS[3], ['Unit: OLD', 'Weight: 1 NOPE', 'Weight unit: NOPE']],
  ])('%s', async (_case, record, expected) => {
    const { container: c, find } = page(record);
    // The units are in, so a code that stays a code was decided, not still loading.
    await waitFor(() => expect(find.mock.calls.map(([object]) => object)).toContain('sys_unit'));
    await act(async () => {
      await Promise.all(find.mock.results.map((read) => read.value));
    });
    await waitFor(() => expect(['unit', 'weight', 'weight_unit'].map((name) => chip(c, name))).toEqual(expected));
  });
});

/*
 * objectstack#44586 — a unit field a quantity points at is EDITED in the
 * form's unit picker on the record page: in place, in the section's edit
 * session and in the highlight strip. A text field nothing points at keeps its
 * text box.
 */
describe('a unit field is edited in the unit picker on the record page (objectstack#44586)', () => {
  const FIELDS_44586 = {
    note: { name: 'note', type: 'text', label: 'Note' },
    weight: { name: 'weight', type: 'number', label: 'Weight', unitConfig: { unitMode: 'record', unitField: 'weight_unit', unitDimension: 'mass' } },
    weight_unit: { name: 'weight_unit', type: 'text', label: 'Weight unit' } as Record<string, unknown>,
    unit: { name: 'unit', type: 'text', label: 'Unit', unitConfig: { unitMode: 'code' } },
  };
  const RECORD_44586 = { id: 'e1', note: 'plain', weight: 2, weight_unit: 'KGM', unit: 'H87', organization_id: ORG_A, updated_at: 'v1' };
  const section = { title: 'S', fields: ['note', 'weight', 'weight_unit', 'unit'].map((name) => ({ name })) } as unknown as DetailViewSection;
  const picker = () => document.querySelector<HTMLElement>('[data-unit-code]');
  /** The unit field's own value, not the unit beside the quantity. */
  const unitValue = () =>
    waitFor(() => {
      const value = [...document.querySelectorAll('[data-detail-field="weight_unit"] span')].find((el) => el.textContent === 'kilogram');
      expect(value).toBeDefined();
      return value!;
    });
  const pick = (code: string) =>
    fireEvent.click(screen.getAllByRole('option').find((o) => o.textContent?.includes(code))!);

  function Body({ fields, strip }: { fields: typeof FIELDS_44586; strip?: boolean }) {
    const inline = useInlineEdit()!;
    const data = { ...RECORD_44586, ...(inline.draft ?? {}) };
    return (
      <>
        <button type="button" onClick={() => inline.enter('weight_unit')}>edit</button>
        <output data-testid="draft">{JSON.stringify(inline.draft ?? {})}</output>
        {strip ? (
          <HeaderHighlight fields={[{ name: 'note' }, { name: 'weight_unit' }] as never} data={RECORD_44586} objectName="line" objectSchema={{ fields }} />
        ) : (
          <DetailSection
            section={section}
            data={data}
            objectName="line"
            objectSchema={{ fields }}
            isEditing={inline.editing}
            onFieldChange={inline.setField}
            onEnterInlineEdit={inline.enter}
          />
        )}
      </>
    );
  }
  function mount(opts: { inPlace?: boolean; strip?: boolean; fields?: typeof FIELDS_44586 } = {}) {
    const ds = { ...deliverySource(), update: vi.fn(async () => ({})) };
    const fields = opts.fields ?? FIELDS_44586;
    render(
      <SchemaRendererProvider dataSource={ds as never}>
        <RecordContextProvider objectName="line" recordId="e1" data={RECORD_44586} objectSchema={{ name: 'line', fields } as never} dataSource={ds as never} reread={vi.fn(async () => {})}>
          <InlineEditProvider canEdit>
            <DefaultRecordPageContext.Provider value={!!opts.inPlace}>
              <Body fields={fields} strip={opts.strip} />
            </DefaultRecordPageContext.Provider>
          </InlineEditProvider>
        </RecordContextProvider>
      </SchemaRendererProvider>,
    );
    return ds;
  }

  it('in place: Enter opens the list, a pick then Enter saves the code in one write', async () => {
    const ds = mount({ inPlace: true });
    fireEvent.click(await unitValue());
    await waitFor(() => expect(picker()).toHaveAttribute('data-unit-code', 'KGM'));
    // Enter on the closed picker is left to the button, which opens its list.
    expect(fireEvent.keyDown(picker()!, { key: 'Enter' })).toBe(true);
    expect(picker()).not.toBeNull();
    fireEvent.click(picker()!);
    expect(screen.getAllByRole('option').some((o) => o.textContent?.includes('H87'))).toBe(false);
    pick('GRM');
    expect(ds.update).not.toHaveBeenCalled();
    await waitFor(() => expect(picker()).toHaveAttribute('data-unit-code', 'GRM'));
    fireEvent.keyDown(picker()!, { key: 'Enter' });
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect((ds.update.mock.calls as unknown[][])[0][2]).toEqual({ weight_unit: 'GRM' });
  });

  it('in place: a text field nothing points at keeps its text box', async () => {
    mount({ inPlace: true });
    fireEvent.click(await screen.findByText('plain'));
    await waitFor(() => expect(document.querySelector('[data-field-in-place-editor="note"] input')).toHaveValue('plain'));
    expect(picker()).toBeNull();
  });

  it('in place: a read-only pointed-at field opens no editor', async () => {
    mount({ inPlace: true, fields: { ...FIELDS_44586, weight_unit: { ...FIELDS_44586.weight_unit, readonly: true } } });
    fireEvent.click(await unitValue());
    expect(document.querySelector('[data-field-in-place-editor]')).toBeNull();
    expect(picker()).toBeNull();
  });

  it.each([['section session', false, ['KGM', 'H87']], ['highlight strip', true, ['KGM']]] as const)(
    '%s: the unit fields are pickers, the plain text field a text box, and a pick drafts the code',
    async (_name, strip, codes) => {
      mount({ strip });
      fireEvent.click(screen.getByText('edit'));
      await waitFor(() => expect(picker()).not.toBeNull());
      expect([...document.querySelectorAll('[data-unit-code]')].map((b) => b.getAttribute('data-unit-code'))).toEqual(codes);
      expect(screen.getAllByTestId(INLINE_PLAIN_TEXT_INPUT_TESTID)).toHaveLength(1);
      expect(screen.getByTestId(INLINE_PLAIN_TEXT_INPUT_TESTID)).toHaveValue('plain');
      fireEvent.click(picker()!);
      pick('GRM');
      expect(screen.getByTestId('draft')).toHaveTextContent('{"weight_unit":"GRM"}');
    },
  );
});
