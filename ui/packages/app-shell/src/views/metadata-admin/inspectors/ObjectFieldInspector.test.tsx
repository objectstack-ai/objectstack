// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The source loads these lazily; pay that load at collection, not inside a
// case's clocked window.
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FieldSchema } from '@objectstack/spec/data';

// The inspector loads the object list (published + drafts) for the lookup
// picker; stub both surfaces.
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => ({
    list: vi.fn().mockResolvedValue([]),
    listDrafts: vi.fn().mockResolvedValue([]),
  }),
}));

// Lookup picker config reads the referenced object's fields; stub the catalog.
vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: (obj?: string) => ({
    fields: obj
      ? [
          { name: 'name', label: 'Name', type: 'text', hidden: false },
          { name: 'status', label: 'Status', type: 'select', hidden: false },
          { name: 'amount', label: 'Amount', type: 'currency', hidden: false },
          { name: 'billable', label: 'Billable', type: 'boolean', hidden: false },
        ]
      : [],
    loading: false,
    error: null,
  }),
}));

import { ObjectFieldInspector } from './ObjectFieldInspector';
import { valueForOperator } from './lookupFilterRows';
import { __setCelFormulaLoader } from '../celAuthoring';
import { t } from '../i18n';

afterEach(() => {
  cleanup();
  __setCelFormulaLoader(undefined);
});

function renderField(
  fields: Record<string, Record<string, unknown>>,
  selectedId: string,
  overrides: Record<string, unknown> = {},
) {
  const onPatch = vi.fn();
  const onSelectionChange = vi.fn();
  const utils = render(
    <ObjectFieldInspector
      type="object"
      name="account"
      draft={{ name: 'account', fields }}
      selection={{ kind: 'field', id: selectedId }}
      onPatch={onPatch}
      onClearSelection={vi.fn()}
      onSelectionChange={onSelectionChange}
      readOnly={false}
      locale={'en-US'}
      {...overrides}
    />,
  );
  return { onPatch, onSelectionChange, ...utils };
}

function controlFor(label: string): HTMLElement {
  const lab = screen.getByText(label);
  return lab.parentElement!.querySelector('input, textarea, select, [role="combobox"]') as HTMLElement;
}

describe('ObjectFieldInspector — duplicate field', () => {
  it('clones the field below itself with a unique name and selects it', () => {
    const { onPatch, onSelectionChange } = renderField(
      { email: { type: 'email', label: 'Email' } },
      'email',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate field' }));
    const patch = onPatch.mock.calls.at(-1)![0];
    expect(Object.keys(patch.fields)).toEqual(['email', 'email_copy']);
    expect(patch.fields.email_copy).toMatchObject({ type: 'email', label: 'Email copy' });
    expect(onSelectionChange).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'field', id: 'email_copy' }),
    );
  });

  it('avoids name collisions when a copy already exists', () => {
    const { onPatch } = renderField(
      { email: { type: 'email' }, email_copy: { type: 'email' } },
      'email',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate field' }));
    const patch = onPatch.mock.calls.at(-1)![0];
    expect(Object.keys(patch.fields)).toContain('email_copy_2');
  });
});

describe('ObjectFieldInspector — label derives API name until customised', () => {
  // One `change` event — the paste/autofill shape. This case was already
  // green while typing the same label key by key stopped at its first
  // character; the per-keystroke cases live in
  // ObjectFieldInspector.apiNameSync.test.tsx (objectui#7615).
  it('syncs field_<N> (the nextFieldName() auto-name) to the label in one input event', () => {
    const { onPatch, onSelectionChange } = renderField(
      { field_2: { type: 'text', label: '' } },
      'field_2',
    );
    fireEvent.change(controlFor('Label'), { target: { value: 'Status' } });
    const patch = onPatch.mock.calls.at(-1)![0];
    expect(Object.keys(patch.fields)).toEqual(['status']);
    expect(patch.fields.status).toMatchObject({ label: 'Status' });
    expect(onSelectionChange).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'field', id: 'status' }),
    );
  });

  it('stops deriving once the API name has been hand-edited', () => {
    // Simulate the real parent, which feeds each onPatch back into `draft` —
    // a single static-props render (like the other cases here) can't observe
    // this, since the second edit needs the FIRST edit's rename reflected in
    // `entry.name` before it decides whether the name is still auto-generated.
    function Stateful() {
      const [fields, setFields] = React.useState<Record<string, Record<string, unknown>>>({
        field_2: { type: 'text', label: '' },
      });
      return (
        <ObjectFieldInspector
          type="object"
          name="account"
          draft={{ name: 'account', fields }}
          selection={{ kind: 'field', id: Object.keys(fields)[0] }}
          onPatch={(patch: any) => setFields(patch.fields)}
          onClearSelection={() => {}}
          onSelectionChange={() => {}}
          readOnly={false}
          locale={'en-US'}
        />
      );
    }
    render(<Stateful />);
    fireEvent.change(controlFor('API name'), { target: { value: 'ticket_status' } });
    fireEvent.change(controlFor('Label'), { target: { value: 'Status' } });
    expect(controlFor('API name')).toHaveValue('ticket_status');
  });

  it('leaves an already-meaningful name untouched when the label changes', () => {
    const { onPatch } = renderField({ priority: { type: 'text', label: 'Priority' } }, 'priority');
    fireEvent.change(controlFor('Label'), { target: { value: 'Urgency' } });
    const patch = onPatch.mock.calls.at(-1)![0];
    expect(Object.keys(patch.fields)).toEqual(['priority']);
    expect(patch.fields.priority.label).toBe('Urgency');
  });
});

describe('ObjectFieldInspector — default value', () => {
  it('commits a text default for a text field', () => {
    const { onPatch } = renderField({ note: { type: 'text', label: 'Note' } }, 'note');
    fireEvent.change(controlFor('Default value'), { target: { value: 'hello' } });
    expect(onPatch).toHaveBeenCalledWith(
      expect.objectContaining({ fields: expect.anything() }),
    );
    const patch = onPatch.mock.calls.at(-1)![0];
    expect(patch.fields.note.defaultValue).toBe('hello');
  });

  it('offers a select (not a text box) default for a boolean field', () => {
    renderField({ active: { type: 'boolean', label: 'Active' } }, 'active');
    expect(screen.getByText('Default value')).toBeInTheDocument();
    // Boolean default uses a tri-state Select (— / True / False), so the
    // control is a combobox rather than a free-text input.
    const ctrl = controlFor('Default value');
    expect(ctrl.getAttribute('role')).toBe('combobox');
  });

  it('omits the default-value editor for computed fields', () => {
    renderField({ total: { type: 'formula', label: 'Total' } }, 'total');
    expect(screen.queryByText('Default value')).not.toBeInTheDocument();
  });

  it('omits the default-value editor for lookup fields', () => {
    renderField({ owner: { type: 'lookup', label: 'Owner' } }, 'owner');
    expect(screen.queryByText('Default value')).not.toBeInTheDocument();
  });
});

describe('ObjectFieldInspector — power props (conditional & validation)', () => {
  it('commits inline help text', () => {
    const { onPatch } = renderField({ note: { type: 'text', label: 'Note' } }, 'note');
    fireEvent.change(controlFor('Help text'), { target: { value: 'Enter the note' } });
    expect(onPatch.mock.calls.at(-1)![0].fields.note.inlineHelpText).toBe('Enter the note');
  });

  it('commits min length for text fields (alongside max length)', () => {
    const { onPatch } = renderField({ note: { type: 'text' } }, 'note');
    expect(screen.getByText('Min length')).toBeInTheDocument();
    expect(screen.getByText('Max length')).toBeInTheDocument();
    fireEvent.change(controlFor('Min length'), { target: { value: '3' } });
    expect(onPatch.mock.calls.at(-1)![0].fields.note.minLength).toBe(3);
  });

  it('commits a required-when CEL predicate (as requiredWhen)', () => {
    const { onPatch } = renderField({ note: { type: 'text' } }, 'note');
    fireEvent.change(controlFor('Required when'), { target: { value: 'record.x == 1' } });
    const field = onPatch.mock.calls.at(-1)![0].fields.note;
    expect(field.requiredWhen).toBe('record.x == 1');
    expect(field.conditionalRequired).toBeUndefined();
  });

  it('offers the conditional rules for non-text types too', () => {
    renderField({ active: { type: 'boolean' } }, 'active');
    expect(screen.getByText('Conditional rules (CEL)')).toBeInTheDocument();
    expect(screen.getByText('Visible when')).toBeInTheDocument();
    expect(screen.getByText('Read-only when')).toBeInTheDocument();
    expect(screen.getByText('Required when')).toBeInTheDocument();
    // Min length is text-only, so it should not show for a boolean.
    expect(screen.queryByText('Min length')).not.toBeInTheDocument();
  });
});

describe('ObjectFieldInspector — conditional rules (CEL editors, #1582)', () => {
  // Deterministic fake engine — the editors' live lint/autocomplete against the
  // REAL engine is covered by CelPredicateField.test.tsx; here we test the
  // inspector's wiring (read/write shapes, legacy migration).
  const stubEngine = () =>
    __setCelFormulaLoader(() =>
      Promise.resolve({
        validateExpression: () => ({ ok: true, errors: [], warnings: [] }),
        introspectScope: () => ({
          fields: ['note', 'status'],
          roots: ['record', 'previous', 'parent'],
          functions: ['has'],
        }),
      }),
    );

  it('commits a visibleWhen predicate as the bare-string shorthand', () => {
    stubEngine();
    const { onPatch } = renderField({ note: { type: 'text' } }, 'note');
    fireEvent.change(controlFor('Visible when'), { target: { value: "record.status != 'draft'" } });
    const field = onPatch.mock.calls.at(-1)![0].fields.note;
    expect(field.visibleWhen).toBe("record.status != 'draft'");
  });

  it('reads an Expression envelope and preserves its extra keys on write', () => {
    stubEngine();
    const envelope = { dialect: 'cel', source: 'record.a == 1', meta: { rationale: 'AI draft' } };
    const { onPatch } = renderField({ note: { type: 'text', readonlyWhen: envelope } }, 'note');
    expect(controlFor('Read-only when')).toHaveValue('record.a == 1');
    fireEvent.change(controlFor('Read-only when'), { target: { value: 'record.a == 2' } });
    expect(onPatch.mock.calls.at(-1)![0].fields.note.readonlyWhen).toEqual({
      dialect: 'cel',
      source: 'record.a == 2',
      meta: { rationale: 'AI draft' },
    });
  });

  it('clears a rule when the editor is emptied', () => {
    stubEngine();
    const { onPatch } = renderField(
      { note: { type: 'text', visibleWhen: 'record.a == 1' } },
      'note',
    );
    fireEvent.change(controlFor('Visible when'), { target: { value: '' } });
    expect(onPatch.mock.calls.at(-1)![0].fields.note.visibleWhen).toBeUndefined();
  });

  // The retired `conditionalRequired` alias (@objectstack/spec 17, #3855) is no
  // longer read into the editor: it is not a required-predicate slot, and a
  // draft carrying it is rejected by the spec parse with the rename
  // prescription (see clientValidation.fieldRules.test.ts).
  it('does not read the retired conditionalRequired alias into Required when', () => {
    stubEngine();
    renderField({ note: { type: 'text', conditionalRequired: 'record.x == 1' } }, 'note');
    expect(controlFor('Required when')).toHaveValue('');
  });
});

describe('ObjectFieldInspector — read-only', () => {
  it('hides the duplicate action when read-only', () => {
    renderField({ email: { type: 'email' } }, 'email', { readOnly: true });
    expect(screen.queryByRole('button', { name: 'Duplicate field' })).not.toBeInTheDocument();
  });

  it('disables the power-prop inputs when read-only', () => {
    renderField({ note: { type: 'text' } }, 'note', { readOnly: true });
    expect(controlFor('Help text')).toBeDisabled();
    expect(controlFor('Required when')).toBeDisabled();
  });
});

describe('ObjectFieldInspector — lookup picker config', () => {
  const lookupFields = {
    account: { type: 'lookup', label: 'Account', reference: 'crm_account' },
    name: { type: 'text' },
  };

  it('surfaces displayField / selectable-records / depends-on for a lookup field', () => {
    renderField(lookupFields, 'account');
    expect(screen.getByText('Picker config')).toBeInTheDocument();
    expect(screen.getByText('Display field')).toBeInTheDocument();
    expect(screen.getByText('Description field')).toBeInTheDocument();
    expect(screen.getByText('Selectable records')).toBeInTheDocument();
    expect(screen.getByText(/Depends on/)).toBeInTheDocument();
    expect(screen.getByText('Allow quick-create')).toBeInTheDocument();
  });

  it('does NOT render picker config for a non-lookup field', () => {
    renderField({ amount: { type: 'number' } }, 'amount');
    expect(screen.queryByText('Picker config')).not.toBeInTheDocument();
  });

  it('reads an existing structured filter and renders its row', () => {
    renderField(
      { account: { type: 'lookup', reference: 'crm_account', lookupFilters: [{ field: 'status', operator: 'eq', value: 'active' }] } },
      'account',
    );
    expect(screen.getByText('Filter 1')).toBeInTheDocument();
    expect(screen.getByDisplayValue('active')).toBeInTheDocument();
  });
});

describe('ObjectFieldInspector — API name derives from label while auto-named', () => {
  it('derives from a generic field_N auto name (Data pillar "+ Add field")', () => {
    const { onPatch, onSelectionChange } = renderField(
      { field_2: { type: 'text', label: 'New field' } },
      'field_2',
    );
    fireEvent.change(screen.getByTestId('field-label-input'), { target: { value: 'Status' } });
    const patch = onPatch.mock.calls.at(-1)![0];
    expect(Object.keys(patch.fields)).toContain('status');
    expect(Object.keys(patch.fields)).not.toContain('field_2');
    expect(onSelectionChange).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'field', id: 'status' }),
    );
  });

  it('derives from a type-based auto name (canvas add)', () => {
    const { onPatch } = renderField(
      { text_2: { type: 'text', label: 'New field' }, name: { type: 'text' } },
      'text_2',
    );
    fireEvent.change(screen.getByTestId('field-label-input'), { target: { value: 'Serial No' } });
    const patch = onPatch.mock.calls.at(-1)![0];
    expect(Object.keys(patch.fields)).toContain('serial_no');
    expect(Object.keys(patch.fields)).not.toContain('text_2');
  });

  it('does NOT rename once the user customised the API name', () => {
    const { onPatch } = renderField(
      { my_field: { type: 'text', label: 'New field' } },
      'my_field',
    );
    fireEvent.change(screen.getByTestId('field-label-input'), { target: { value: 'Status' } });
    const renamed = onPatch.mock.calls.some((c) => Object.keys(c[0].fields ?? {}).includes('status'));
    expect(renamed).toBe(false);
  });

  it('keeps the unique auto name for a CJK-only label (slugify yields nothing)', () => {
    const { onPatch } = renderField(
      { field_2: { type: 'text', label: 'New field' } },
      'field_2',
    );
    fireEvent.change(screen.getByTestId('field-label-input'), { target: { value: '状态' } });
    const renamed = onPatch.mock.calls.some((c) => !Object.keys(c[0].fields ?? {}).includes('field_2'));
    expect(renamed).toBe(false);
  });

  it('does not steal an existing sibling name on collision', () => {
    const { onPatch } = renderField(
      { status: { type: 'select' }, field_2: { type: 'text', label: 'New field' } },
      'field_2',
    );
    fireEvent.change(screen.getByTestId('field-label-input'), { target: { value: 'Status' } });
    const stolen = onPatch.mock.calls.some((c) => !Object.keys(c[0].fields ?? {}).includes('field_2'));
    expect(stolen).toBe(false);
  });
});

/* ─────────────── Formula expression editor (#1582 follow-up) ─────────────── */

/** A no-op engine stub with a canned type verdict — inspector tests stay deterministic. */
const stubEngine = (inferred: string) => () =>
  Promise.resolve({
    validateExpression: () => ({ ok: true, errors: [], warnings: [] }),
    introspectScope: () => ({ fields: [], roots: ['record'], functions: [] }),
    inferExpressionType: () => inferred as 'number',
  });

/**
 * Real-parent harness: feeds each onPatch back into `draft`, so the
 * controlled editor sees its own edits and the debounced type inference
 * runs against the NEW expression (a static-props render can't observe the
 * async `returnType` stamp).
 */
function StatefulFormulaHarness({
  initialFields,
  selected,
  patches,
}: {
  initialFields: Record<string, Record<string, unknown>>;
  selected: string;
  patches: Array<Record<string, any>>;
}) {
  const [fields, setFields] = React.useState(initialFields);
  return (
    <ObjectFieldInspector
      type="object"
      name="account"
      draft={{ name: 'account', fields }}
      selection={{ kind: 'field', id: selected }}
      onPatch={(patch: any) => {
        patches.push(patch);
        setFields(patch.fields);
      }}
      onClearSelection={() => {}}
      onSelectionChange={() => {}}
      readOnly={false}
      locale={'en-US'}
    />
  );
}

describe('ObjectFieldInspector — formula expression editor', () => {
  it('renders the CEL editor seeded from the spec `expression` (envelope shape)', () => {
    renderField(
      {
        amount: { type: 'number' },
        total: { type: 'formula', expression: { dialect: 'cel', source: 'record.amount * 0.2' } },
      },
      'total',
    );
    const ta = controlFor('Formula (CEL)') as HTMLTextAreaElement;
    expect(ta).toHaveValue('record.amount * 0.2');
    // The CEL editor (combobox textarea), not the old plain textarea.
    expect(ta.getAttribute('role')).toBe('combobox');
  });

  it('commits edits to `expression` and migrates the legacy `formula` key', () => {
    const { onPatch } = renderField(
      { amount: { type: 'number' }, total: { type: 'formula', formula: 'record.amount' } },
      'total',
    );
    const ta = controlFor('Formula (CEL)') as HTMLTextAreaElement;
    // The engine-dead legacy key still seeds the editor…
    expect(ta).toHaveValue('record.amount');
    fireEvent.change(ta, { target: { value: 'record.amount * 0.2' } });
    const patch = onPatch.mock.calls.at(-1)![0];
    // …but the edit lands on the spec key and retires the alias.
    expect(patch.fields.total.expression).toBe('record.amount * 0.2');
    // ABSENT, not an own `undefined`: the spec check counts a present key
    // whatever its value (objectui#12681).
    expect(patch.fields.total).not.toHaveProperty('formula');
  });

  it('preserves an envelope (dialect, meta) when editing over it', () => {
    const { onPatch } = renderField(
      {
        amount: { type: 'number' },
        total: {
          type: 'formula',
          expression: { dialect: 'cel', source: 'record.amount', meta: { rationale: 'ai draft' } },
        },
      },
      'total',
    );
    fireEvent.change(controlFor('Formula (CEL)'), { target: { value: 'record.amount * 2.0' } });
    expect(onPatch.mock.calls.at(-1)![0].fields.total.expression).toEqual({
      dialect: 'cel',
      source: 'record.amount * 2.0',
      meta: { rationale: 'ai draft' },
    });
  });

  it('stamps `returnType` from the inferred type after an edit', async () => {
    __setCelFormulaLoader(stubEngine('number'));
    const patches: Array<Record<string, any>> = [];
    render(
      <StatefulFormulaHarness
        initialFields={{ amount: { type: 'number' }, total: { type: 'formula' } }}
        selected="total"
        patches={patches}
      />,
    );
    fireEvent.change(controlFor('Formula (CEL)'), { target: { value: 'record.amount * 0.2' } });
    await waitFor(
      () => expect(patches.some((p) => p.fields?.total?.returnType === 'number')).toBe(true),
      { timeout: 3000 },
    );
  });

  it('does NOT stamp `returnType` on mere selection (no edit this session)', async () => {
    __setCelFormulaLoader(stubEngine('number'));
    const patches: Array<Record<string, any>> = [];
    render(
      <StatefulFormulaHarness
        initialFields={{
          amount: { type: 'number' },
          total: { type: 'formula', expression: 'record.amount * 0.2' },
        }}
        selected="total"
        patches={patches}
      />,
    );
    // Let the debounced lint + inference land, then confirm nothing patched.
    await new Promise((r) => setTimeout(r, 500));
    expect(patches).toEqual([]);
  });

  it('clears `returnType` when the inference degrades to unknown', async () => {
    __setCelFormulaLoader(stubEngine('unknown'));
    const patches: Array<Record<string, any>> = [];
    render(
      <StatefulFormulaHarness
        initialFields={{
          amount: { type: 'number' },
          total: { type: 'formula', expression: 'record.amount * 0.2', returnType: 'number' },
        }}
        selected="total"
        patches={patches}
      />,
    );
    fireEvent.change(controlFor('Formula (CEL)'), { target: { value: 'record.amount + record.name' } });
    await waitFor(
      () =>
        expect(
          patches.some(
            (p) => p.fields?.total && 'returnType' in p.fields.total && p.fields.total.returnType === undefined,
          ),
        ).toBe(true),
      { timeout: 3000 },
    );
  });
});

/* ─────────────── Roll-up summary editor (summaryOperations) ─────────────── */

describe('ObjectFieldInspector — summary roll-up editor', () => {
  it('renders the structured roll-up editor (no CEL formula editor) for a summary field', () => {
    renderField(
      {
        total: {
          type: 'summary',
          summaryOperations: { object: 'crm_order', function: 'sum', field: 'amount' },
        },
      },
      'total',
    );
    expect(screen.getByText('Child object')).toBeInTheDocument();
    expect(screen.getByText('Aggregation')).toBeInTheDocument();
    expect(screen.getByText('Child field to aggregate')).toBeInTheDocument();
    expect(screen.queryByText('Formula (CEL)')).not.toBeInTheDocument();
  });

  it('commits the child object into summaryOperations', () => {
    const { onPatch } = renderField({ total: { type: 'summary' } }, 'total');
    // objectui#11783 — the object picker commits on blur or Enter, never on a
    // keystroke, so the typed name is committed by leaving the input.
    const input = controlFor('Child object');
    fireEvent.change(input, { target: { value: 'crm_order' } });
    fireEvent.blur(input);
    expect(onPatch.mock.calls.at(-1)![0].fields.total.summaryOperations).toEqual({
      object: 'crm_order',
    });
  });

  // #27462 — a count reads no child field, so the spec no longer requires
  // `summaryOperations.field` for it (`summaryFunctionReadsField`). The editor
  // reads that same predicate: no child-field control for a count.
  it('offers no aggregate-field picker for count, only the note that a count needs none', () => {
    renderField(
      { total: { type: 'summary', summaryOperations: { object: 'crm_order', function: 'count' } } },
      'total',
    );
    expect(screen.queryByText('Child field to aggregate')).not.toBeInTheDocument();
    expect(screen.getByText('Count counts the child rows, so it needs no child field.')).toBeInTheDocument();
    expect(screen.getByText('Child relationship field (optional)')).toBeInTheDocument();
  });

  it('saves a count roll-up with no child field, and the spec accepts what it saves', async () => {
    const { onPatch } = renderField(
      { total: { type: 'summary', summaryOperations: { object: 'crm_order' } } },
      'total',
    );
    // Before a function is picked the control is still offered (an unset
    // function answers "reads a field").
    expect(screen.getByText('Child field to aggregate')).toBeInTheDocument();
    fireEvent.keyDown(controlFor('Aggregation'), { key: 'ArrowDown' });
    fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: 'Count — child records' }));
    const total = onPatch.mock.calls.at(-1)![0].fields.total;
    expect(total.summaryOperations).toEqual({ object: 'crm_order', function: 'count' });
    expect(FieldSchema.safeParse({ name: 'total', ...total }).success).toBe(true);
  });

  it('control: a sum still offers the picker, and the spec still refuses it without a field', () => {
    renderField(
      { total: { type: 'summary', summaryOperations: { object: 'crm_order', function: 'sum' } } },
      'total',
    );
    expect(screen.getByText('Child field to aggregate')).toBeInTheDocument();
    const parsed = FieldSchema.safeParse({
      name: 'total', type: 'summary', summaryOperations: { object: 'crm_order', function: 'sum' },
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues[0].path).toEqual(['summaryOperations', 'field']);
  });

  /* ── filter editor (framework#1868): summaryOperations.filter ── */

  it('renders the filter section for a summary field', () => {
    renderField(
      { total: { type: 'summary', summaryOperations: { object: 'crm_order', function: 'sum', field: 'amount' } } },
      'total',
    );
    expect(screen.getByText('Filter (rows to aggregate)')).toBeInTheDocument();
    expect(screen.getByText('No filter — every child row is aggregated.')).toBeInTheDocument();
  });

  it('adds a condition, defaulting the field to the first child field', () => {
    const { onPatch } = renderField(
      { total: { type: 'summary', summaryOperations: { object: 'crm_order', function: 'sum', field: 'amount' } } },
      'total',
    );
    fireEvent.click(screen.getByText('Add condition'));
    expect(onPatch.mock.calls.at(-1)![0].fields.total.summaryOperations.filter).toEqual({ name: '' });
  });

  it('reads an existing filter into a row', () => {
    renderField(
      { total: { type: 'summary', summaryOperations: { object: 'crm_order', function: 'sum', field: 'amount', filter: { status: 'approved' } } } },
      'total',
    );
    expect(screen.getByText('Filter 1')).toBeInTheDocument();
    expect(screen.getByDisplayValue('approved')).toBeInTheDocument();
  });

  it('coerces a boolean child field value to a real boolean in the emitted FilterCondition', () => {
    const { onPatch } = renderField(
      { total: { type: 'summary', summaryOperations: { object: 'crm_order', function: 'sum', field: 'amount', filter: { billable: '' } } } },
      'total',
    );
    fireEvent.change(controlFor('Value'), { target: { value: 'true' } });
    fireEvent.blur(controlFor('Value'));
    expect(onPatch.mock.calls.at(-1)![0].fields.total.summaryOperations.filter).toEqual({ billable: true });
  });

  it('coerces a numeric operator value to a number (amount >= 500)', () => {
    const { onPatch } = renderField(
      { total: { type: 'summary', summaryOperations: { object: 'crm_order', function: 'count', field: 'amount', filter: { amount: { $gte: 0 } } } } },
      'total',
    );
    fireEvent.change(controlFor('Value'), { target: { value: '500' } });
    fireEvent.blur(controlFor('Value'));
    expect(onPatch.mock.calls.at(-1)![0].fields.total.summaryOperations.filter).toEqual({ amount: { $gte: 500 } });
  });

  it('shows a read-only note for an advanced ($or) filter instead of clobbering it', () => {
    renderField(
      { total: { type: 'summary', summaryOperations: { object: 'crm_order', function: 'sum', field: 'amount', filter: { $or: [{ status: 'approved' }, { status: 'submitted' }] } } } },
      'total',
    );
    expect(screen.getByText(/advanced shape/i)).toBeInTheDocument();
    expect(screen.queryByText('Filter 1')).not.toBeInTheDocument();
  });
});

describe('ObjectFieldInspector — delete behavior (objectstack#29807)', () => {
  // Radix Select reads pointer capture and scrollIntoView, which jsdom lacks.
  const proto = Element.prototype as unknown as Record<string, unknown>;
  for (const m of ['hasPointerCapture', 'setPointerCapture', 'releasePointerCapture']) {
    if (!proto[m]) proto[m] = m === 'hasPointerCapture' ? () => false : () => {};
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

  type Def = Record<string, unknown>;
  const LABEL = t('designer.field.deleteBehavior', 'en-US');
  const NONE = t('engine.form.none', 'en-US');
  const SET_NULL = t('designer.field.deleteBehavior.set_null', 'en-US');
  const CASCADE = t('designer.field.deleteBehavior.cascade', 'en-US');
  const RESTRICT = t('designer.field.deleteBehavior.restrict', 'en-US');
  const LOOKUP: Def = { type: 'lookup', label: 'Parent', reference: 'account' };
  const USER: Def = { type: 'user', label: 'Assignee' };
  const MASTER: Def = { type: 'master_detail', label: 'Master', reference: 'account' };
  const has = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

  /** A host that feeds each patch back into the draft, as Studio's editor does. */
  function renderStateful(def: Def) {
    const onPatch = vi.fn();
    function Host() {
      const [draft, setDraft] = React.useState<Record<string, unknown>>({
        name: 'ticket',
        fields: { title: { type: 'text', label: 'Title' }, ref: def },
      });
      return (
        <ObjectFieldInspector
          type="object"
          name="ticket"
          draft={draft}
          selection={{ kind: 'field', id: 'ref' }}
          onPatch={(patch: Record<string, unknown>) => {
            onPatch(patch);
            setDraft((d) => ({ ...d, ...patch }));
          }}
          onClearSelection={vi.fn()}
          onSelectionChange={vi.fn()}
          readOnly={false}
          locale={'en-US'}
        />
      );
    }
    render(<Host />);
    /** The `ref` definition the editor's Save would persist after the last edit. */
    const saved = () => (onPatch.mock.calls.at(-1)![0].fields as Record<string, Def>).ref;
    return { onPatch, saved };
  }

  const control = () => screen.queryByRole('combobox', { name: LABEL });

  async function optionNames(): Promise<string[]> {
    await userEvent.click(control()!);
    const list = await screen.findByRole('listbox');
    return within(list).getAllByRole('option').map((o) => o.textContent ?? '');
  }

  async function pick(name: string) {
    await userEvent.click(control()!);
    const list = await screen.findByRole('listbox');
    await userEvent.click(within(list).getByRole('option', { name }));
  }

  async function retypeTo(typeLabel: string) {
    await userEvent.click(screen.getByRole('combobox', { name: t('designer.field.type', 'en-US') }));
    const list = await screen.findByRole('listbox', { name: t('designer.field.type', 'en-US') });
    await userEvent.click(within(list).getByRole('option', { name: typeLabel }));
  }

  it.each([
    ['lookup', LOOKUP, [NONE, SET_NULL, CASCADE, RESTRICT]],
    ['user', USER, [NONE, SET_NULL, CASCADE, RESTRICT]],
    // The spec refuses an authored `set_null` on a master_detail.
    ['master_detail', MASTER, [NONE, CASCADE, RESTRICT]],
  ] as const)('draws the row on a %s field with the values the spec accepts there', async (_type, def, expected) => {
    renderStateful(def);
    expect(screen.getByTestId('field-delete-behavior')).toBeTruthy();
    expect(await optionNames()).toEqual(expected);
  });

  it.each([
    ['text', { type: 'text', label: 'Title' }],
    ['tree', { type: 'tree', label: 'Parent' }],
  ] as const)('CONTROL: draws no row on a %s field', (_type, def) => {
    renderStateful(def);
    expect(screen.queryByTestId('field-delete-behavior')).toBeNull();
    expect(control()).toBeNull();
  });

  it('picking a value writes it to the draft', async () => {
    const { saved } = renderStateful(USER);
    await pick(CASCADE);
    expect(saved().deleteBehavior).toBe('cascade');
  });

  it('picking None removes the key outright (absent, never empty or null)', async () => {
    const { saved } = renderStateful({ ...LOOKUP, deleteBehavior: 'restrict' });
    await pick(NONE);
    expect(has(saved(), 'deleteBehavior')).toBe(false);
    expect(saved().reference).toBe('account');
  });

  it('a retype to text drops the key', async () => {
    const { saved } = renderStateful({ ...LOOKUP, deleteBehavior: 'cascade' });
    await retypeTo(t('engine.fieldType.text', 'en-US'));
    expect(saved().type).toBe('text');
    expect(has(saved(), 'deleteBehavior')).toBe(false);
  });

  it('a retype to master_detail drops set_null and keeps cascade', async () => {
    const first = renderStateful({ ...LOOKUP, deleteBehavior: 'set_null' });
    await retypeTo(t('engine.fieldType.master_detail', 'en-US'));
    expect(first.saved().type).toBe('master_detail');
    expect(has(first.saved(), 'deleteBehavior')).toBe(false);
    cleanup();

    const second = renderStateful({ ...LOOKUP, deleteBehavior: 'cascade' });
    await retypeTo(t('engine.fieldType.master_detail', 'en-US'));
    expect(second.saved().deleteBehavior).toBe('cascade');
  });
});

/* ─────────── Stored expression editor (objectstack#32576) ─────────── */

/**
 * `FieldSchema.expression` on a field that is not a `formula` makes it computed
 * from the row each write stores, and stored: the remedy a refused `sum` / `avg`
 * over a formula prescribes. The inspector offers that editor on every type a
 * client otherwise writes (the complement of the spec's `COMPUTED_VALUE_TYPES`),
 * and reads the field as computed and read-only once it carries one.
 */
describe('ObjectFieldInspector — stored expression editor (objectstack#32576)', () => {
  const EDITOR = () => t('designer.field.storedExpression', 'en-US');

  function StoredHost({
    initialFields,
    selected,
    patches,
  }: {
    initialFields: Record<string, Record<string, unknown>>;
    selected: string;
    patches: Array<Record<string, any>>;
  }) {
    const [fields, setFields] = React.useState(initialFields);
    return (
      <ObjectFieldInspector
        type="object"
        name="account"
        draft={{ name: 'account', fields }}
        selection={{ kind: 'field', id: selected }}
        onPatch={(patch: any) => {
          patches.push(patch);
          setFields(patch.fields);
        }}
        onClearSelection={() => {}}
        onSelectionChange={() => {}}
        readOnly={false}
        locale={'en-US'}
      />
    );
  }

  it('offers the editor on a number field, with the hint and no formula editor', () => {
    renderField({ amount: { type: 'number' }, fee: { type: 'number', label: 'Fee' } }, 'fee');
    expect((controlFor(EDITOR()) as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByTestId('field-stored-expression-hint')).toHaveTextContent(
      t('designer.field.storedExpression.hint', 'en-US'),
    );
    expect(screen.queryByTestId('field-stored-expression-computed')).not.toBeInTheDocument();
    expect(screen.queryByText('Formula (CEL)')).not.toBeInTheDocument();
    // Not yet computed: a person enters the value, so a default still applies.
    expect(screen.getByText('Default value')).toBeInTheDocument();
  });

  it('a number field with an expression saves, round-trips and reads as computed and read-only', () => {
    const patches: Array<Record<string, any>> = [];
    render(
      <StoredHost
        initialFields={{ amount: { type: 'number' }, fee: { type: 'number', label: 'Fee' } }}
        selected="fee"
        patches={patches}
      />,
    );
    fireEvent.change(controlFor(EDITOR()), { target: { value: 'record.amount * 0.2' } });

    const saved = patches.at(-1)!.fields.fee;
    expect(saved).toEqual({ type: 'number', label: 'Fee', expression: 'record.amount * 0.2' });
    // The spec accepts what the inspector wrote, whole.
    expect(FieldSchema.safeParse({ name: 'fee', ...saved }).success).toBe(true);

    // Round-trip: the re-rendered inspector reads the stored key back.
    expect((controlFor(EDITOR()) as HTMLTextAreaElement).value).toBe('record.amount * 0.2');
    expect(screen.getByTestId('field-stored-expression-computed')).toHaveTextContent(
      t('designer.field.storedExpression.computed', 'en-US'),
    );
    expect(screen.queryByText('Default value')).not.toBeInTheDocument();
    const readonlyBox = controlFor(t('designer.field.readonly', 'en-US'));
    expect(readonlyBox).toBeDisabled();
    expect(readonlyBox).toBeChecked();
    // Nothing was written for the read-only reading.
    expect(patches.at(-1)!.fields.fee).not.toHaveProperty('readonly');
  });

  it('emptying the editor removes the key outright and the field reads as entered again', () => {
    const patches: Array<Record<string, any>> = [];
    render(
      <StoredHost
        initialFields={{ amount: { type: 'number' }, fee: { type: 'number', expression: 'record.amount' } }}
        selected="fee"
        patches={patches}
      />,
    );
    fireEvent.change(controlFor(EDITOR()), { target: { value: '' } });
    expect(patches.at(-1)!.fields.fee).not.toHaveProperty('expression');
    expect(screen.getByTestId('field-stored-expression-hint')).toBeInTheDocument();
    expect(controlFor(t('designer.field.readonly', 'en-US'))).not.toBeDisabled();
  });

  it('preserves an expression envelope when editing over it', () => {
    const { onPatch } = renderField(
      {
        amount: { type: 'number' },
        fee: { type: 'number', expression: { dialect: 'cel', source: 'record.amount', meta: { rationale: 'ai' } } },
      },
      'fee',
    );
    fireEvent.change(controlFor(EDITOR()), { target: { value: 'record.amount * 2.0' } });
    expect(onPatch.mock.calls.at(-1)![0].fields.fee.expression).toEqual({
      dialect: 'cel',
      source: 'record.amount * 2.0',
      meta: { rationale: 'ai' },
    });
  });

  it('a formula keeps its own editor, says it stores nothing, and gets no stored editor', () => {
    renderField({ amount: { type: 'number' }, total: { type: 'formula', expression: 'record.amount' } }, 'total');
    expect(controlFor('Formula (CEL)')).toBeTruthy();
    expect(screen.getByTestId('field-formula-stored-hint')).toBeInTheDocument();
    expect(screen.queryByText(EDITOR())).not.toBeInTheDocument();
  });

  it.each(['summary', 'autonumber'])('a %s field, whose value has its producer, is not offered one', (type) => {
    renderField({ total: { type } }, 'total');
    expect(screen.queryByText(EDITOR())).not.toBeInTheDocument();
  });

  it('an expression a summary already carries is still shown, never invisible', () => {
    renderField({ total: { type: 'summary', expression: 'record.amount' } }, 'total');
    expect((controlFor(EDITOR()) as HTMLTextAreaElement).value).toBe('record.amount');
  });

  it('the remedy: retyping a formula to number keeps its expression in the stored editor', async () => {
    const patches: Array<Record<string, any>> = [];
    render(
      <StoredHost
        initialFields={{ amount: { type: 'number' }, total: { type: 'formula', expression: 'record.amount * 2.0' } }}
        selected="total"
        patches={patches}
      />,
    );
    await userEvent.click(screen.getByRole('combobox', { name: t('designer.field.type', 'en-US') }));
    const list = await screen.findByRole('listbox', { name: t('designer.field.type', 'en-US') });
    await userEvent.click(within(list).getByRole('option', { name: t('engine.fieldType.number', 'en-US') }));
    expect(patches.at(-1)!.fields.total).toMatchObject({ type: 'number', expression: 'record.amount * 2.0' });
    expect((controlFor(EDITOR()) as HTMLTextAreaElement).value).toBe('record.amount * 2.0');
    expect(screen.getByTestId('field-stored-expression-computed')).toBeInTheDocument();
  });

  it('a lint error in the stored editor gates Save, and stops gating once the editor is gone', async () => {
    __setCelFormulaLoader(() =>
      Promise.resolve({
        validateExpression: (_role: string, input: unknown) =>
          /\*\s*$/.test(String(typeof input === 'string' ? input : (input as { source?: string })?.source ?? ''))
            ? { ok: false, errors: [{ message: 'Parse error' }], warnings: [] }
            : { ok: true, errors: [], warnings: [] },
        introspectScope: () => ({ fields: ['amount'], roots: ['record'], functions: [] }),
        inferExpressionType: () => 'number' as const,
      }),
    );
    const onBlocking = vi.fn();
    const fields = { amount: { type: 'number' }, fee: { type: 'number', expression: 'record.amount *' } };
    const { rerender } = renderField(fields, 'fee', { onBlockingIssuesChange: onBlocking });
    await waitFor(() => expect(onBlocking).toHaveBeenLastCalledWith(1), { timeout: 3000 });
    rerender(
      <ObjectFieldInspector
        type="object"
        name="account"
        draft={{ name: 'account', fields: { ...fields, fee: { type: 'formula', expression: 'record.amount' } } }}
        selection={{ kind: 'field', id: 'fee' }}
        onPatch={vi.fn()}
        onClearSelection={vi.fn()}
        onSelectionChange={vi.fn()}
        onBlockingIssuesChange={onBlocking}
        readOnly={false}
        locale={'en-US'}
      />,
    );
    // The stored editor is gone, so the error it reported no longer counts:
    // only the formula editor's clean verdict is left.
    await waitFor(() => expect(onBlocking).toHaveBeenLastCalledWith(0), { timeout: 3000 });
  });
});

describe('ObjectFieldInspector — label first, API name under Developer info, delete behind ⋯ (objectstack#34794)', () => {
  it('the label is the first input; the API name is in a Developer info section that opens collapsed', async () => {
    renderField({ title: { type: 'text', label: 'Meeting' } }, 'title');
    // The first input in document order, so the first one an author meets.
    const inputs = Array.from(document.querySelectorAll('input, textarea'));
    expect(inputs[0]).toBe(screen.getByTestId('field-label-input'));
    expect(screen.getByTestId('field-apiname-input')).not.toBeVisible();
    const toggle = screen.getByTestId('field-developer-toggle');
    expect(toggle).toHaveTextContent(t('designer.field.section.developer', 'en-US'));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('field-apiname-input')).toBeVisible();
    expect(screen.getByTestId('field-apiname-input')).toHaveValue('title');
  });

  it('renaming from the opened section still renames, and a taken name is still refused', async () => {
    const { onPatch } = renderField(
      { title: { type: 'text', label: 'Meeting' }, place: { type: 'text', label: 'Place' } },
      'title',
    );
    await userEvent.click(screen.getByTestId('field-developer-toggle'));
    const box = screen.getByTestId('field-apiname-input');
    fireEvent.change(box, { target: { value: 'meeting_name' } });
    expect(Object.keys(onPatch.mock.calls.at(-1)![0].fields)).toEqual(['meeting_name', 'place']);
    fireEvent.change(box, { target: { value: 'place' } });
    expect(screen.getByTestId('field-apiname-refusal')).toBeInTheDocument();
  });

  it('no Remove button in the panel; Delete is in the header ⋯ menu and asks first — Cancel keeps the field, Delete removes it', async () => {
    const onClearSelection = vi.fn();
    const { onPatch } = renderField(
      { title: { type: 'text', label: 'Meeting' }, place: { type: 'text', label: 'Place' } },
      'place',
      { onClearSelection },
    );
    const removeName = `Remove “Place”`;
    expect(screen.queryByRole('button', { name: removeName })).not.toBeInTheDocument();

    const more = screen.getByTestId('field-more-menu');
    await userEvent.click(more);
    await userEvent.click(await screen.findByRole('menuitem', { name: removeName }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Delete the field “Place”?');
    await userEvent.click(within(dialog).getByTestId('field-remove-confirm-cancel'));
    expect(onPatch).not.toHaveBeenCalled();
    expect(onClearSelection).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('field-more-menu'));
    await userEvent.click(await screen.findByRole('menuitem', { name: removeName }));
    const remove = within(await screen.findByRole('alertdialog')).getByTestId('field-remove-confirm-action');
    // Offered once what uses the field has been looked up.
    await waitFor(() => expect(remove).toBeEnabled());
    await userEvent.click(remove);
    expect(Object.keys(onPatch.mock.calls.at(-1)![0].fields)).toEqual(['title']);
    expect(onClearSelection).toHaveBeenCalled();
  });

  it('a read-only inspector draws the ⋯ menu disabled; an external object offers no Delete at all', () => {
    renderField({ title: { type: 'text', label: 'Meeting' } }, 'title', { readOnly: true });
    expect(screen.getByTestId('field-more-menu')).toBeDisabled();
    cleanup();

    render(
      <ObjectFieldInspector
        type="object"
        name="remote_account"
        draft={{ name: 'remote_account', external: {}, fields: { title: { type: 'text', label: 'Meeting' } } }}
        selection={{ kind: 'field', id: 'title' }}
        onPatch={vi.fn()}
        onClearSelection={vi.fn()}
        readOnly={false}
        locale={'en-US'}
      />,
    );
    expect(screen.getByTestId('field-label-input')).toBeInTheDocument();
    expect(screen.queryByTestId('field-more-menu')).not.toBeInTheDocument();
  });
});

describe('ObjectFieldInspector — the required visibleWhen formula advisory names only a formula the form cannot compute (ADR-0113 D1)', () => {
  const ADVISORY = 'field-required-visiblewhen-formula';
  const fields = (visibleWhen: string) => ({
    account: { type: 'lookup', label: 'Account', reference: 'account' },
    amount: { type: 'number', label: 'Amount' },
    risk: { type: 'formula', label: 'Risk', expression: "record.amount > 100 ? 'high' : 'low'" },
    tier_name: { type: 'formula', label: 'Tier', expression: 'record.account.tier' },
    org_flag: { type: 'formula', label: 'Org', expression: "os.org.id == 'acme'" },
    po_number: { type: 'text', label: 'PO', required: true, visibleWhen },
  });
  // The verdict lands from a lazily loaded parser; once it has loaded, a
  // macrotask flushes every promise the effect chains on it.
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

  it('advises a formula the server cannot compute either, and draws nothing once the predicate reads only one the form computes', async () => {
    const { rerender } = renderField(fields("record.tier_name == 'gold'"), 'po_number');
    const advisory = await screen.findByTestId(ADVISORY);
    expect(advisory.textContent).toContain('tier_name reads through a reference');
    expect(advisory.textContent).toContain('keeps it required');
    expect(advisory.textContent).not.toContain('The form computes the same formula');

    rerender(
      <ObjectFieldInspector
        type="object"
        name="account"
        draft={{ name: 'account', fields: fields("record.risk == 'high'") }}
        selection={{ kind: 'field', id: 'po_number' }}
        onPatch={vi.fn()}
        onClearSelection={vi.fn()}
        onSelectionChange={vi.fn()}
        readOnly={false}
        locale={'en-US'}
      />,
    );
    await settle();
    expect(screen.queryByTestId(ADVISORY)).not.toBeInTheDocument();
  });

  it('advises a formula only the form cannot compute (it reads os): the server can waive the field', async () => {
    renderField(fields('record.org_flag'), 'po_number');
    const advisory = await screen.findByTestId(ADVISORY);
    expect(advisory.textContent).toContain('org_flag reads os');
    expect(advisory.textContent).toContain('can waive this field');
  });
});

describe('ObjectFieldInspector — a lookup filter without a field is never stored', () => {
  const done = { field: 'status', operator: 'eq', value: 'active' };
  const lookup = (lookupFilters?: unknown[]) => ({
    type: 'lookup',
    label: 'Account',
    reference: 'crm_account',
    ...(lookupFilters ? { lookupFilters } : {}),
  });

  /** The inspector over a draft that takes every patch, as the designer's does. */
  function renderLive(fields: Record<string, Record<string, unknown>>, selected: string) {
    const live = { draft: { name: 'account', fields } as Record<string, any>, id: selected, patches: 0 };
    const view = () => (
      <ObjectFieldInspector
        type="object"
        name="account"
        draft={live.draft}
        selection={{ kind: 'field', id: live.id }}
        onPatch={(patch) => {
          live.patches += 1;
          live.draft = { ...live.draft, ...patch };
          rerender(view());
        }}
        onClearSelection={vi.fn()}
        onSelectionChange={vi.fn()}
        readOnly={false}
        locale="en-US"
      />
    );
    const { rerender } = render(view());
    return {
      live,
      select: (id: string) => {
        live.id = id;
        rerender(view());
      },
      setDraft: (next: Record<string, unknown>) => {
        live.draft = next;
        rerender(view());
      },
      stored: (name = selected) => live.draft.fields[name].lookupFilters,
    };
  }

  const rows = () => screen.queryAllByTestId('lookup-filter-row');
  const add = () => fireEvent.click(screen.getByText('Add filter'));
  const removeRow = (i: number) => fireEvent.click(within(rows()[i]).getByRole('button', { name: 'Remove filter' }));
  const type = (i: number, value: string) =>
    fireEvent.change(within(rows()[i]).getByLabelText('Value'), { target: { value } });
  const pick = (i: number, name: RegExp) => {
    fireEvent.click(within(rows()[i]).getByLabelText('Field'));
    fireEvent.click(screen.getByRole('option', { name }));
  };

  it('shows the added row, says it is not saved, and leaves the draft alone', () => {
    const { live } = renderLive({ account: lookup() }, 'account');
    add();
    expect(rows()).toHaveLength(1);
    expect(within(rows()[0]).getByTestId('lookup-filter-no-field')).toHaveTextContent(
      t('engine.studio.rules.notSavedField', 'en-US'),
    );
    type(0, 'active');
    expect(live.patches).toBe(0);
  });

  it('stores the row, with the value typed before, once a field is picked', () => {
    const { live, stored } = renderLive({ account: lookup() }, 'account');
    add();
    type(0, 'active');
    pick(0, /Status/);
    expect(stored()).toEqual([done]);
    expect(FieldSchema.safeParse(live.draft.fields.account).success).toBe(true);
    expect(screen.queryByTestId('lookup-filter-no-field')).toBeNull();
  });

  it('keeps each row its own while others are added, finished and removed', () => {
    const { stored } = renderLive({ account: lookup([done]) }, 'account');
    add();
    type(1, 'second');
    add();
    type(2, 'third');
    pick(2, /Amount/);
    // A finished row after an unfinished one: only the unfinished one is held back.
    expect(stored()).toEqual([done, { field: 'amount', operator: 'eq', value: 'third' }]);
    const secondNode = rows()[1];
    removeRow(0);
    expect(rows()[0]).toBe(secondNode);
    expect(within(rows()[0]).getByLabelText('Value')).toHaveValue('second');
    expect(stored()).toEqual([{ field: 'amount', operator: 'eq', value: 'third' }]);
    removeRow(1);
    expect(stored()).toBeUndefined();
    expect(rows()).toHaveLength(1);
  });

  it('does not carry a row to another field, nor back', () => {
    const { select, live } = renderLive({ account: lookup(), partner: lookup() }, 'account');
    add();
    select('partner');
    expect(rows()).toHaveLength(0);
    add();
    select('account');
    expect(rows()).toHaveLength(0);
    expect(live.patches).toBe(0);
  });

  it('flags an entry stored without a field and drops it with the next filter edit', () => {
    const { stored } = renderLive({ account: lookup([{ field: '', operator: 'eq', value: '' }, done]) }, 'account');
    expect(rows()).toHaveLength(2);
    expect(within(rows()[0]).getByTestId('lookup-filter-no-field')).toHaveTextContent(
      t('designer.field.lookup.filterStoredNoField', 'en-US'),
    );
    type(1, 'open');
    expect(stored()).toEqual([{ ...done, value: 'open' }]);
    // Still on screen, now as a row that is not saved.
    expect(within(rows()[0]).getByTestId('lookup-filter-no-field')).toHaveTextContent(
      t('engine.studio.rules.notSavedField', 'en-US'),
    );
  });

  it('removes a sole stored entry without a field outright', () => {
    const { stored } = renderLive({ account: lookup([{ field: '', operator: 'eq', value: '' }]) }, 'account');
    removeRow(0);
    expect(stored()).toBeUndefined();
    expect(rows()).toHaveLength(0);
  });

  it('changes the value with the operator, so a list operator never stores one value', () => {
    // The server refuses `$in` over a single value, the empty one included.
    expect(valueForOperator('in', '')).toEqual([]);
    expect(valueForOperator('notIn', 'a, b')).toEqual(['a', 'b']);
    expect(valueForOperator('in', 5)).toEqual([5]);
    expect(valueForOperator('eq', ['a', 'b'])).toBe('a, b');
    expect(valueForOperator('ne', 5)).toBe(5);
    const reference = { $record: 'team.refused' };
    expect(valueForOperator('notIn', reference)).toBe(reference);
  });

  it('follows a definition changed from outside and keeps the open row', () => {
    const { setDraft } = renderLive({ account: lookup() }, 'account');
    add();
    type(0, 'mine');
    setDraft({ name: 'account', fields: { account: lookup([done]) } });
    expect(rows()).toHaveLength(2);
    expect(within(rows()[0]).getByLabelText('Value')).toHaveValue('active');
    expect(within(rows()[1]).getByLabelText('Value')).toHaveValue('mine');
  });

  describe('a list value typed key by key', () => {
    const listed = (value: unknown[], operator = 'in') => lookup([{ field: 'status', operator, value }]);
    const box = (i = 0) => within(rows()[i]).getByLabelText('Value');

    it.each(['in', 'notIn'])('keeps the typed text under "%s" and stores the list', async (operator) => {
      const user = userEvent.setup();
      const { live, stored } = renderLive({ account: listed([], operator) }, 'account');
      await user.type(box(), 'a,');
      await waitFor(() => expect(box()).toHaveValue('a,'));
      expect(stored()[0].value).toEqual(['a']);
      await user.type(box(), ' b');
      await waitFor(() => expect(box()).toHaveValue('a, b'));
      expect(stored()).toEqual([{ field: 'status', operator, value: ['a', 'b'] }]);
      expect(FieldSchema.safeParse(live.draft.fields.account).success).toBe(true);
    });

    it('shows the stored list again once the box loses focus', async () => {
      const user = userEvent.setup();
      const { stored } = renderLive({ account: listed(['a']) }, 'account');
      await user.type(box(), ',b,');
      await waitFor(() => expect(box()).toHaveValue('a,b,'));
      await user.tab();
      await waitFor(() => expect(box()).toHaveValue('a, b'));
      expect(stored()[0].value).toEqual(['a', 'b']);
    });

    it('gives way to a list changed from outside while the box is edited', async () => {
      const user = userEvent.setup();
      const { setDraft } = renderLive({ account: listed(['a']) }, 'account');
      await user.type(box(), ',b,');
      await waitFor(() => expect(box()).toHaveValue('a,b,'));
      setDraft({ name: 'account', fields: { account: listed(['a']) } });
      await waitFor(() => expect(box()).toHaveValue('a'));
    });

    it('does not carry the typed text to another field', async () => {
      const user = userEvent.setup();
      const { select } = renderLive({ account: listed(['a']), partner: listed(['a']) }, 'account');
      await user.type(box(), ',');
      await waitFor(() => expect(box()).toHaveValue('a,'));
      select('partner');
      await waitFor(() => expect(box()).toHaveValue('a'));
    });

    it('keeps the text of a row that names no field yet', async () => {
      const user = userEvent.setup();
      const { live } = renderLive({ account: lookup() }, 'account');
      add();
      await user.click(within(rows()[0]).getByLabelText('Operator'));
      await user.click(await screen.findByRole('option', { name: t('engine.inspector.condition.op.inAnyOf', 'en-US') }));
      await user.type(box(), 'a, b');
      await waitFor(() => expect(box()).toHaveValue('a, b'));
      expect(live.patches).toBe(0);
      pick(0, /Status/);
      expect(live.draft.fields.account.lookupFilters).toEqual([{ field: 'status', operator: 'in', value: ['a', 'b'] }]);
    });
  });
});
