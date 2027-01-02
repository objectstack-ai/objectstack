// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48268 — the settings of the table a field group places.
 *
 * The group's panel edits them (nothing else on the object page does), and
 * every write that takes the table away takes them away too: the spec refuses
 * each of them on a group with no `relatedList`, so a key left behind made the
 * object impossible to save. Which keys those are is asked of the spec here,
 * so one it gains later turns this file red until the panel knows it.
 */

import '@testing-library/jest-dom/vitest';
// The form's widgets reach these through `import()`: pay their first load at
// collection, not inside a test's clock.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import React from 'react';
import { z } from 'zod';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import { MetadataCtx, type MetadataContextValue } from '@object-ui/react';
import { ObjectFieldGroupSchema, ObjectSchema, objectForm } from '@objectstack/spec/data';
import type { FormViewSpec } from '../metadata-admin/form-spec';
import { servedFormRows } from '../metadata-admin/inspectors/servedFormRows';
import { t } from '../metadata-admin/i18n';
import { ObjectGroupInspector } from './ObjectGroupInspector';

afterEach(cleanup);

type Row = Record<string, unknown>;

/** One accepted value for every key a field group may write. */
const SAMPLES: Row = {
  key: 'lines',
  label: 'Lines',
  icon: 'list',
  description: 'The lines',
  fields: ['name'],
  columns: 2,
  relatedList: 'quote_line',
  initialRows: 1,
  tableColumns: ['amount'],
  formColumns: [{ name: 'amount' }],
  inlineEdit: 'form',
  amountField: 'amount',
  detailEditableWhilePendingReason: 'A hook refuses the change',
  visibleWhen: 'record.name != null',
  requiresFeature: 'multiOrgEnabled',
  collapse: 'expanded',
  defaultExpanded: true,
  collapsible: true,
  collapsed: true,
};

const accepts = (group: Row) => ObjectFieldGroupSchema.safeParse({ key: 'lines', label: 'Lines', ...group }).success;
const shapeKeys = Object.keys(
  (z.toJSONSchema(ObjectFieldGroupSchema as z.ZodType, { unrepresentable: 'any', io: 'input' }) as { properties: Row }).properties,
);
/** The keys the spec accepts beside `relatedList` and refuses without it. */
const TABLE_KEYS = shapeKeys.filter(
  (key) => !accepts({ [key]: SAMPLES[key] }) && accepts({ relatedList: 'quote_line', [key]: SAMPLES[key] }),
);
const SETTINGS = Object.fromEntries(TABLE_KEYS.map((key) => [key, SAMPLES[key]]));

const quote: Row = { name: 'quote', label: 'Quote', fields: { name: { type: 'text', label: 'Name' } } };
const child = (name: string, label: string): Row => ({
  name,
  label,
  fields: {
    quote: { type: 'master_detail', reference: 'quote', label: 'Quote' },
    amount: { type: 'currency', label: 'Amount' },
  },
});
const STORE: MetadataContextValue = {
  apps: [],
  objects: [quote, child('quote_line', 'Quote Line'), child('schedule', 'Schedule')],
  dashboards: [],
  reports: [],
  pages: [],
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
  getTypeStatus: () => 'ready',
};
const OBJECT_FORM = objectForm as unknown as FormViewSpec;

/** The panel over a draft that takes its patches, as the object page does. */
function open(group: Row, readOnly = false) {
  const latest: { draft: Row } = { draft: { ...quote, fieldGroups: [{ key: 'lines', label: 'Lines', ...group }] } };
  function Host() {
    const [draft, setDraft] = React.useState(latest.draft);
    latest.draft = draft;
    return (
      <MetadataCtx.Provider value={STORE}>
        <ObjectGroupInspector
          draft={draft}
          objectName="quote"
          groupKey="lines"
          onPatch={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          onClose={() => {}}
          readOnly={readOnly}
          objectForm={OBJECT_FORM}
        />
      </MetadataCtx.Provider>
    );
  }
  render(<Host />);
  return {
    group: () => (latest.draft.fieldGroups as Row[])[0],
    saves: () => ObjectSchema.safeParse(latest.draft).success,
  };
}

async function pickTable(option: string) {
  fireEvent.keyDown(within(screen.getByTestId('group-related-table')).getByRole('combobox'), { key: 'ArrowDown' });
  fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: option }));
}
const NONE = t('engine.studio.designer.group.relatedListNone', 'en-US');
const settings = () => within(screen.getByTestId('group-table-settings'));

describe('ObjectGroupInspector — the settings of the placed table (objectstack#48268)', () => {
  it('this file holds a value for every key of a field group, and the spec ties some to the table', () => {
    expect(shapeKeys.filter((key) => !(key in SAMPLES))).toEqual([]);
    expect(TABLE_KEYS).toEqual(expect.arrayContaining(['initialRows', 'tableColumns', 'formColumns', 'inlineEdit', 'amountField']));
  });

  it('turning the table off removes every setting the spec ties to it, and the object can be saved', async () => {
    const panel = open({ relatedList: 'quote_line', ...SETTINGS });
    await pickTable(NONE);
    expect(panel.group()).toEqual({ key: 'lines', label: 'Lines' });
    expect(panel.saves()).toBe(true);
    expect(screen.queryByTestId('group-table-settings')).toBeNull();
  });

  it("placing another child's table removes every setting of the first", async () => {
    const panel = open({ relatedList: 'quote_line', ...SETTINGS });
    await pickTable('Schedule (schedule)');
    expect(panel.group()).toEqual({ key: 'lines', label: 'Lines', relatedList: 'schedule' });
  });

  it('another spelling of the same relationship keeps them', async () => {
    const panel = open({ relatedList: 'quote_line.quote', ...SETTINGS });
    await pickTable('Quote Line (quote_line)');
    expect(panel.group()).toEqual({ key: 'lines', label: 'Lines', relatedList: 'quote_line', ...SETTINGS });
  });

  it('draws a row for every one of them, with the label and help text of the object form', () => {
    open({ relatedList: 'quote_line', ...SETTINGS });
    const rows = (servedFormRows(OBJECT_FORM, ['fieldGroups'])[0].fields ?? []) as Array<{ field: string; label: string; helpText: string }>;
    for (const key of TABLE_KEYS) {
      const row = rows.find((r) => r.field === key)!;
      expect(settings().getAllByText(row.label).length, key).toBeGreaterThan(0);
      expect(settings().getByText(row.helpText), key).toBeInTheDocument();
    }
    // No row falls back to the JSON box, which shows a text in quotes.
    for (const box of screen.getByTestId('group-table-settings').querySelectorAll('textarea')) {
      expect(box).toHaveValue(SAMPLES.detailEditableWhilePendingReason as string);
    }
    for (const other of ['Key', 'Icon', 'Related List']) expect(settings().queryByText(other)).toBeNull();
  });

  it('an edit writes the key, clearing it removes the key, and the rest of the group stays', () => {
    const panel = open({ relatedList: 'quote_line', icon: 'list', inlineEdit: 'form' });
    const amount = settings().getByLabelText(/Amount Field/);
    fireEvent.change(amount, { target: { value: 'amount' } });
    fireEvent.blur(amount);
    expect(panel.group()).toEqual({ key: 'lines', label: 'Lines', relatedList: 'quote_line', icon: 'list', inlineEdit: 'form', amountField: 'amount' });
    fireEvent.change(amount, { target: { value: '' } });
    fireEvent.blur(amount);
    expect(panel.group()).toEqual({ key: 'lines', label: 'Lines', relatedList: 'quote_line', icon: 'list', inlineEdit: 'form' });
  });

  it('a reason typed in the text box is stored as the text it is', () => {
    const panel = open({ relatedList: 'quote_line' });
    const reason = settings().getByLabelText(/Editable While Pending Reason/);
    fireEvent.change(reason, { target: { value: 'A hook refuses it' } });
    fireEvent.blur(reason);
    expect(panel.group().detailEditableWhilePendingReason).toBe('A hook refuses it');
    expect(panel.saves()).toBe(true);
  });

  it('an emptied list of columns is not set, so the object can still be saved', () => {
    const panel = open({ relatedList: 'quote_line', tableColumns: ['amount'] });
    fireEvent.click(settings().getByRole('button', { name: /remove.*amount/i }));
    expect(panel.group()).toEqual({ key: 'lines', label: 'Lines', relatedList: 'quote_line' });
    expect(panel.saves()).toBe(true);
  });

  it('a group of fields shows none of them, and a read-only panel edits none', () => {
    open({});
    expect(screen.queryByTestId('group-table-settings')).toBeNull();
    cleanup();
    open({ relatedList: 'quote_line', amountField: 'amount' }, true);
    expect(settings().getByLabelText(/Amount Field/)).toHaveAttribute('readonly');
  });
});
