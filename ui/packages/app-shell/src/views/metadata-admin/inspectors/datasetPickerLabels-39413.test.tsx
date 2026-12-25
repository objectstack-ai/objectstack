// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39413 (items 2, 3) and objectstack#39427 (items 1, 4) — the
 * dataset pickers, as a Studio author meets them.
 *
 *   A. `InspectorComboField` ranks a real match first and the "Use «text»" row
 *      last, so typing a field's label (紧急) and pressing Enter binds that
 *      field, never the typed text. CONTROL: with no match the row is the only
 *      one, and Enter still commits the typed text.
 *   B. A dimension or measure name the field pick wrote follows the next pick
 *      (`紧急` → `jinji_chengdu`); a name the author typed is kept.
 *   C. A member with no label of its own is served under its source field's
 *      label by `useDatasetSemantics` (what the report and dashboard-widget
 *      pickers list); an authored label wins. A row `count`, which reads no
 *      field, takes the chart's built-in name for it (objectstack#44776).
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@object-ui/i18n';

const FIELD_OPTIONS = [
  { value: 'title', label: '标题', type: 'text', group: '报修单' },
  { value: 'yu_gu_feiyong', label: '预估费用', type: 'currency', group: '报修单' },
  { value: 'jinji_chengdu', label: '紧急程度', type: 'select', group: '报修单' },
  { value: 'bei_zhu', label: '备注（紧急时填写）', type: 'text', group: '报修单' },
  // A field with no label of its own: its catalog label is its name.
  { value: 'legacy_code', label: 'legacy_code', type: 'text', group: '报修单' },
];

const catalog = vi.hoisted(() => ({ calls: [] as Array<[string | undefined, string[]]> }));

vi.mock('./useDatasetFields', () => ({
  useObjectOptions: () => ({ options: [], loading: false }),
  useDatasetFieldCatalog: (object: string | undefined, include: string[]) => {
    catalog.calls.push([object, include]);
    return { relationships: [], fieldOptions: object === 'bao_xiu_dan' ? FIELD_OPTIONS : [], loading: false };
  },
  useDatasetUsage: () => ({ reports: 0, dashboards: 0, loading: false }),
  fieldTypeToDimensionType: (t: string) => (t === 'date' ? 'date' : 'string'),
}));
vi.mock('../useMetadata', () => ({ useMetadataClient: () => ({}) }));

import { InspectorComboField } from './InspectorComboField';
import { DatasetDefaultInspector, followFieldName } from './DatasetDefaultInspector';
import { useDatasetSemantics, withSourceFieldLabels, withSourceFieldTypes, type DatasetCatalogEntry } from '../previews/useDatasetCatalog';

afterEach(() => {
  cleanup();
  catalog.calls = [];
});

/* ─── A ─── */

describe('A. a real match ranks before the free-text row (objectstack#39413 item 2, #39427 item 4)', () => {
  function renderCombo(onCommit = vi.fn()) {
    render(
      <InspectorComboField
        label="Field"
        value=""
        onCommit={onCommit}
        options={FIELD_OPTIONS.map((o) => ({ value: o.value, label: o.label, group: o.group }))}
        mono
      />,
    );
    return { onCommit, trigger: screen.getByRole('combobox', { name: 'Field' }) };
  }

  it('typing a label lists the prefix match first and the "Use" row last', async () => {
    const user = userEvent.setup();
    const { trigger } = renderCombo();
    await user.click(trigger);
    await user.keyboard('紧急');
    const options = await screen.findAllByRole('option');
    const texts = options.map((o) => o.textContent ?? '');
    expect(texts[0]).toContain('紧急程度');
    expect(texts[1]).toContain('备注（紧急时填写）');
    expect(texts[texts.length - 1]).toMatch(/^Use .*紧急/);
    expect(texts).toHaveLength(3);
  });

  it('Enter commits the real match, not the typed text', async () => {
    const user = userEvent.setup();
    const { trigger, onCommit } = renderCombo();
    await user.click(trigger);
    await user.keyboard('紧急');
    await screen.findAllByRole('option');
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('jinji_chengdu');
  });

  it('an exact label match ranks above a value that only starts with the text', async () => {
    const user = userEvent.setup();
    render(
      <InspectorComboField
        label="Dataset"
        value=""
        onCommit={() => {}}
        options={[
          { value: 'bao_xiu_tongji_2024', label: '报修统计（旧）' },
          { value: 'bao_xiu_tongji', label: '报修统计' },
        ]}
      />,
    );
    await user.click(screen.getByRole('combobox', { name: 'Dataset' }));
    await user.keyboard('报修统计');
    const options = await screen.findAllByRole('option');
    expect(options[0]).toHaveTextContent('bao_xiu_tongji');
    expect(options[0]).not.toHaveTextContent('bao_xiu_tongji_2024');
    expect(options[options.length - 1]).toHaveTextContent(/^Use /);
  });

  it('a value typed in full is that value, ahead of an earlier option whose label reads the same (objectstack#45137)', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(
      <InspectorComboField
        label="Field"
        value=""
        onCommit={onCommit}
        options={[
          { value: 'organization_id', label: 'Organization' },
          { value: 'external_ref', label: 'ID' },
          { value: 'id', label: 'Record ID' },
        ]}
      />,
    );
    await user.click(screen.getByRole('combobox', { name: 'Field' }));
    await user.keyboard('id');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Record ID id', 'ID external_ref', 'Organization organization_id']);
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledWith('id');
  });

  it('CONTROL — with no match the "Use" row is the only one, and Enter commits the typed text', async () => {
    const user = userEvent.setup();
    const { trigger, onCommit } = renderCombo();
    await user.click(trigger);
    await user.keyboard('custom.path');
    const options = await screen.findAllByRole('option');
    expect(options).toHaveLength(1);
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledWith('custom.path');
  });
});

/* ─── B ─── */

describe('B. a field-pick name follows the next pick; an authored name is kept (objectstack#39413 item 2)', () => {
  it('followFieldName: blank, or the previous field’s leaf, follows; anything else stays', () => {
    expect(followFieldName({ name: '', field: undefined }, 'jinji_chengdu')).toBe('jinji_chengdu');
    expect(followFieldName({ name: '紧急', field: '紧急' }, 'jinji_chengdu')).toBe('jinji_chengdu');
    expect(followFieldName({ name: 'region', field: 'account.region' }, 'account.country')).toBe('country');
    expect(followFieldName({ name: 'urgency', field: 'jinji_chengdu' }, 'title')).toBeUndefined();
    expect(followFieldName({ name: 'urgency' }, 'title')).toBeUndefined();
    expect(followFieldName({ name: '', field: 'title' }, '')).toBeUndefined();
  });

  function renderInspector(draft: Record<string, unknown>) {
    const onPatch = vi.fn();
    render(<DatasetDefaultInspector type="dataset" name="bao_xiu_tongji" locale="en-US" draft={draft} onPatch={onPatch} readOnly={false} />);
    return onPatch;
  }

  async function pick(comboIndex: number, typed: string) {
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('combobox', { name: 'Field' })[comboIndex]);
    await user.keyboard(typed);
    await screen.findAllByRole('option');
    await user.keyboard('{Enter}');
  }

  it('a dimension auto-named from a typed value takes the real field’s name', async () => {
    const onPatch = renderInspector({
      object: 'bao_xiu_dan',
      dimensions: [{ name: '紧急', field: '紧急', type: 'string' }],
      measures: [],
    });
    await pick(0, '紧急程度');
    const dims = onPatch.mock.calls.at(-1)![0].dimensions;
    expect(dims[0]).toMatchObject({ name: 'jinji_chengdu', field: 'jinji_chengdu' });
  });

  it('a measure auto-named from its previous field takes the new field’s name', async () => {
    const onPatch = renderInspector({
      object: 'bao_xiu_dan',
      dimensions: [],
      measures: [{ name: 'title', field: 'title', aggregate: 'sum' }],
    });
    await pick(0, '预估');
    const measures = onPatch.mock.calls.at(-1)![0].measures;
    expect(measures[0]).toMatchObject({ name: 'yu_gu_feiyong', field: 'yu_gu_feiyong' });
  });

  it('CONTROL — a name the author typed is kept when the field changes', async () => {
    const onPatch = renderInspector({
      object: 'bao_xiu_dan',
      dimensions: [{ name: 'urgency', field: 'title', type: 'string' }],
      measures: [],
    });
    await pick(0, '紧急程度');
    const dims = onPatch.mock.calls.at(-1)![0].dimensions;
    expect(dims[0]).toMatchObject({ name: 'urgency', field: 'jinji_chengdu' });
  });

  it('an unlabelled member’s Label box shows its source field’s label as the placeholder', () => {
    renderInspector({
      object: 'bao_xiu_dan',
      dimensions: [{ name: 'jinji_chengdu', field: 'jinji_chengdu', type: 'string' }],
      measures: [],
    });
    expect(screen.getByPlaceholderText('紧急程度')).toBeInTheDocument();
  });
});

/* ─── C ─── */

const DATASET: DatasetCatalogEntry = {
  name: 'bao_xiu_tongji',
  object: 'bao_xiu_dan',
  label: '报修统计',
  dimensions: [
    { name: 'jinji_chengdu', field: 'jinji_chengdu', type: 'string' },
    { name: 'biaoti', label: '标题（自定义）', field: 'title', type: 'string' },
    { name: 'legacy', field: 'legacy_code', type: 'string' },
  ],
  measures: [
    { name: 'count', aggregate: 'count' },
    { name: 'yu_gu_feiyong', aggregate: 'sum', field: 'yu_gu_feiyong' },
  ],
};

describe('C. an unlabelled member reads as its source field (objectstack#39413 item 3, #39427 item 1)', () => {
  it('useDatasetSemantics serves the field label where the member declares none', async () => {
    const override = [DATASET];
    const { result } = renderHook(() =>
      useDatasetSemantics('bao_xiu_tongji', { datasets: override, loading: false, error: null }),
    );
    await waitFor(() => expect(result.current.dimensions[0].label).toBe('紧急程度'));
    expect(result.current.dimensions.map((d) => [d.name, d.label])).toEqual([
      ['jinji_chengdu', '紧急程度'],
      // CONTROL: the authored label wins.
      ['biaoti', '标题（自定义）'],
      // CONTROL: a field whose label is only its own name lends none.
      ['legacy', undefined],
    ]);
    expect(result.current.measures.map((m) => [m.name, m.label])).toEqual([
      // A row count reads no field: it takes the chart's own name for it (objectstack#44776).
      ['count', 'Count'],
      ['yu_gu_feiyong', '预估费用'],
    ]);
    // The catalog read is the dataset's base object.
    expect(catalog.calls.some(([object]) => object === 'bao_xiu_dan')).toBe(true);
  });

  it('a label-less row count reads as the chart names it, in the reader\'s language (objectstack#44776)', async () => {
    const override: DatasetCatalogEntry[] = [
      {
        ...DATASET,
        measures: [
          { name: 'count', aggregate: 'count' },
          { name: 'open_orders', label: '未结工单', aggregate: 'count' },
          // CONTROL: a derived measure carries no aggregate and keeps its name.
          { name: 'close_rate' },
        ],
      },
    ];
    const { result } = renderHook(
      () => useDatasetSemantics('bao_xiu_tongji', { datasets: override, loading: false, error: null }),
      {
        wrapper: ({ children }) => (
          <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>{children}</I18nProvider>
        ),
      },
    );
    await waitFor(() => expect(result.current.measures[0].label).toBe('计数'));
    expect(result.current.measures.map((m) => [m.name, m.label])).toEqual([
      ['count', '计数'],
      ['open_orders', '未结工单'],
      ['close_rate', undefined],
    ]);
  });

  /** The bound dataset's measures as `[name, label]`, read in an `en` session. */
  async function measureLabels(measures: DatasetCatalogEntry['measures']) {
    const override: DatasetCatalogEntry[] = [{ ...DATASET, measures }];
    const { result } = renderHook(() =>
      useDatasetSemantics('bao_xiu_tongji', { datasets: override, loading: false, error: null }),
    );
    // The field catalog has landed once a label-less dimension reads as its field.
    await waitFor(() => expect(result.current.dimensions[0].label).toBe('紧急程度'));
    return result.current.measures.map((m) => [m.name, m.label]);
  }

  it('several label-less row counts keep their names, so a picker tells them apart (objectstack#44776)', async () => {
    // What sets `won_count` and `lost_count` apart in the document is their
    // filter; the catalog does not carry it, so only the names can.
    expect(
      await measureLabels([
        { name: 'won_count', aggregate: 'count' },
        { name: 'lost_count', aggregate: 'count', field: '*' },
        { name: 'open_orders', label: '未结工单', aggregate: 'count' },
      ]),
    ).toEqual([
      ['won_count', undefined],
      ['lost_count', undefined],
      ['open_orders', '未结工单'],
    ]);
  });

  it("a count over the row wildcard is a row count; a count over a field is not (objectstack#44776)", async () => {
    expect(
      await measureLabels([
        { name: 'all_orders', aggregate: 'count', field: '*' },
        { name: 'legacy_count', aggregate: 'count', field: 'legacy_code' },
      ]),
    ).toEqual([
      ['all_orders', 'Count'],
      ['legacy_count', undefined],
    ]);
  });

  it('withSourceFieldLabels resolves a relationship.field path through the catalog', () => {
    const out = withSourceFieldLabels<{ name: string; label?: string; field?: string }>(
      [{ name: 'region', field: 'account.region' }],
      [{ value: 'account.region', label: 'Region', group: 'Account' }],
    );
    expect(out[0].label).toBe('Region');
  });

  it('the report panel’s add-dimension popover lists the field label', async () => {
    // What a picker draws from those members: label first.
    const { result } = renderHook(() =>
      useDatasetSemantics('bao_xiu_tongji', { datasets: [DATASET], loading: false, error: null }),
    );
    await waitFor(() => expect(result.current.dimensions[0].label).toBe('紧急程度'));
    render(
      <InspectorComboField
        label="Group by"
        value=""
        onCommit={() => {}}
        options={result.current.dimensions.map((d) => ({ value: d.name, label: d.label ?? d.name }))}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Group by' }));
    const listbox = await screen.findByRole('listbox');
    expect(within(listbox).getByText('紧急程度')).toBeInTheDocument();
  });
});

/**
 * objectstack#42096 — a dashboard filter row judges a dimension by the
 * declared type of the OBJECT FIELD it reads, as the publish rule does, so
 * the semantics hook carries that type beside the dimension's own.
 */
describe('D. a dimension carries the declared type of the field it reads (objectstack#42096)', () => {
  it('useDatasetSemantics serves each dimension its field\'s declared type', async () => {
    const { result } = renderHook(() =>
      useDatasetSemantics('bao_xiu_tongji', { datasets: [DATASET], loading: false, error: null }),
    );
    await waitFor(() => expect(result.current.dimensions[0].fieldType).toBe('select'));
    // The dimension's own analytics type stays as authored beside it.
    expect(result.current.dimensions.map((d) => [d.name, d.type, d.fieldType])).toEqual([
      ['jinji_chengdu', 'string', 'select'],
      ['biaoti', 'string', 'text'],
      ['legacy', 'string', 'text'],
    ]);
  });

  it('withSourceFieldTypes reads a dimension of no field by its name, a dotted path through the catalog, and leaves an unlisted one alone', () => {
    const out = withSourceFieldTypes<{ name: string; field?: string; fieldType?: string }>(
      [{ name: 'signed_on' }, { name: 'owner_hired', field: 'owner.hired_on' }, { name: 'gone', field: 'nowhere' }],
      [
        { value: 'signed_on', label: 'Signed On', type: 'date', group: 'Account' },
        { value: 'owner.hired_on', label: 'Hired On', type: 'datetime', group: 'Owner' },
      ],
    );
    expect(out.map((d) => d.fieldType)).toEqual(['date', 'datetime', undefined]);
    expect('fieldType' in out[2]).toBe(false);
  });
});
