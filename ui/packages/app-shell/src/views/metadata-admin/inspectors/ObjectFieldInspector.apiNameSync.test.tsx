// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ObjectFieldInspector — the API name follows the Label for as long as the
 * Label owns it (objectui#7615).
 *
 * The measurement that opened the card is a CONTRAST, and this file keeps it:
 * the same target string reached two ways used to give two answers.
 *
 *   • `fill("Health Score")` — ONE input event  -> `health_score`  ✅ (always did)
 *   • `pressSequentially`    — one event per key -> `h`            ❌ (the bug)
 *
 * A single-`change` test therefore cannot see this defect; every case below
 * that asserts syncing types the label ONE CHARACTER AT A TIME, which is what
 * a person at a keyboard actually does.
 *
 * The three boundaries under test (PM ruling on #7615, restating #2260):
 *   1. new + untouched API name -> re-derive on EVERY label change;
 *   2. a field that arrived already named (i.e. saved) -> never re-derive;
 *   3. once the AUTHOR types in the API name box -> never re-derive, even when
 *      what they typed happens to look like an auto-generated placeholder.
 */

// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

vi.mock('../useMetadata', () => ({
  useMetadataClient: () => ({
    list: vi.fn().mockResolvedValue([]),
    listDrafts: vi.fn().mockResolvedValue([]),
  }),
}));

vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: () => ({ fields: [], loading: false, error: null }),
}));

import { ObjectFieldInspector } from './ObjectFieldInspector';
// The pinyin dictionary a Chinese label derives through, resident before any
// case, as it is once a Console door has fetched it (objectstack#29690).
import { loadHanRomanizer } from '../romanizeHan';
await loadHanRomanizer();

afterEach(cleanup);

/**
 * A host that behaves like the real one (StudioDesignSurface): it feeds every
 * patch back in as the next `draft` AND follows the rename with the selection.
 * Static props cannot express this defect — each keystroke has to see the
 * PREVIOUS keystroke's rename in `entry.name`.
 */
function Host({ fields: initial, id }: { fields: Record<string, Record<string, unknown>>; id: string }) {
  const [fields, setFields] = React.useState(initial);
  const [selection, setSelection] = React.useState<any>({ kind: 'field', id });
  return (
    <ObjectFieldInspector
      type="object"
      name="account"
      draft={{ name: 'account', fields }}
      selection={selection}
      onPatch={(patch: any) => setFields(patch.fields)}
      onClearSelection={() => {}}
      onSelectionChange={(next: any) => next && setSelection(next)}
      readOnly={false}
      locale={'en-US'}
    />
  );
}

function controlFor(label: string): HTMLInputElement {
  const lab = screen.getByText(label);
  return lab.parentElement!.querySelector('input, textarea') as HTMLInputElement;
}

/** One `change` event per character — the `pressSequentially` shape. */
function typeInto(label: string, text: string): void {
  for (let i = 1; i <= text.length; i += 1) {
    fireEvent.change(controlFor(label), { target: { value: text.slice(0, i) } });
  }
}

describe('ObjectFieldInspector — API name follows the label while the label owns it (#7615)', () => {
  it('keeps syncing on EVERY keystroke, not just the first one', () => {
    render(<Host fields={{ field_10: { type: 'text', label: 'New field' } }} id="field_10" />);
    typeInto('Label', 'Health Score');
    expect(controlFor('Label')).toHaveValue('Health Score');
    // Pre-fix this reads `h`: the first keystroke renamed `field_10` -> `h`,
    // which destroyed the very placeholder shape the derivation gated on.
    expect(controlFor('API name')).toHaveValue('health_score');
  });

  it('reaches the same API name as a single paste of the same label (the contrast)', () => {
    render(<Host fields={{ field_10: { type: 'text', label: 'New field' } }} id="field_10" />);
    // One input event — the `fill()` half of the card's measurement. Green
    // before and after the fix; it is the control, not the detector.
    fireEvent.change(controlFor('Label'), { target: { value: 'Health Score' } });
    expect(controlFor('API name')).toHaveValue('health_score');
  });

  it('tracks a label the author keeps editing (backspace and retype)', () => {
    render(<Host fields={{ field_3: { type: 'text', label: '' } }} id="field_3" />);
    typeInto('Label', 'Close Dat');
    expect(controlFor('API name')).toHaveValue('close_dat');
    // Author backspaces the typo and finishes the word.
    fireEvent.change(controlFor('Label'), { target: { value: 'Close Da' } });
    typeInto('Label', 'Close Date');
    expect(controlFor('API name')).toHaveValue('close_date');
  });

  it('stops the moment the author edits the API name themselves', () => {
    render(<Host fields={{ field_4: { type: 'text', label: '' } }} id="field_4" />);
    typeInto('Label', 'Health');
    expect(controlFor('API name')).toHaveValue('health');
    typeInto('API name', 'hs_code');
    typeInto('Label', 'Health Score');
    expect(controlFor('Label')).toHaveValue('Health Score');
    expect(controlFor('API name')).toHaveValue('hs_code');
  });

  it('stops even when the author typed something SHAPED like an auto name', () => {
    // The third state the triage seat flagged: a hand-typed `field_9` is the
    // author's value. Answering "is this still auto?" by pattern-matching the
    // string alone cannot tell it apart from `nextFieldName()`'s output.
    render(<Host fields={{ field_5: { type: 'text', label: '' } }} id="field_5" />);
    typeInto('API name', 'field_9');
    expect(controlFor('API name')).toHaveValue('field_9');
    typeInto('Label', 'Health Score');
    expect(controlFor('Label')).toHaveValue('Health Score');
    expect(controlFor('API name')).toHaveValue('field_9');
  });

  it('never renames a field that arrived already named (the saved case)', () => {
    // A field loaded from a saved object: its name is authoritative, and a
    // rename here would break the REST API, formulas and exports pointing at
    // it. This is #2260's "lock it on first save" boundary.
    render(<Host fields={{ priority: { type: 'text', label: 'Priority' } }} id="priority" />);
    typeInto('Label', 'Urgency');
    expect(controlFor('Label')).toHaveValue('Urgency');
    expect(controlFor('API name')).toHaveValue('priority');
  });

  // A Chinese label derives through its pinyin since objectstack#29690 (the
  // next block); a Japanese one is the label that still derives nothing.
  it('leaves the placeholder name in place for a label that derives no name', () => {
    render(<Host fields={{ field_6: { type: 'text', label: '' } }} id="field_6" />);
    typeInto('Label', 'ヘルススコア');
    expect(controlFor('Label')).toHaveValue('ヘルススコア');
    expect(controlFor('API name')).toHaveValue('field_6');
  });
});

describe('ObjectFieldInspector — a Chinese label derives the API name by pinyin (objectstack#29690)', () => {
  it('a fresh field_N follows the label keystroke by keystroke, and the name stays editable', () => {
    render(<Host fields={{ field_6: { type: 'text', label: '' } }} id="field_6" />);
    typeInto('Label', '客户列表');
    expect(controlFor('Label')).toHaveValue('客户列表');
    expect(controlFor('API name')).toHaveValue('kehu_liebiao');
    // The author's own name wins, and the label no longer moves it.
    fireEvent.change(controlFor('API name'), { target: { value: 'customer_list' } });
    typeInto('Label', '客户列表二');
    expect(controlFor('API name')).toHaveValue('customer_list');
  });
});

describe('ObjectFieldInspector — a saved API name never follows the label (objectstack#47288)', () => {
  /** The host above, which also says what is saved: `saved` at first, then whatever Save stored. */
  function SavingHost({ saved, fields: initial, id }: {
    saved: Record<string, Record<string, unknown>> | null;
    fields: Record<string, Record<string, unknown>>;
    id: string;
  }) {
    const [fields, setFields] = React.useState(initial);
    const [selection, setSelection] = React.useState<any>({ kind: 'field', id });
    const savedRef = React.useRef(saved);
    return (
      <>
        <button type="button" onClick={() => { savedRef.current = fields; }}>Save</button>
        <ObjectFieldInspector
          type="object"
          name="account"
          draft={{ name: 'account', fields }}
          savedItem={() => (savedRef.current ? { name: 'account', fields: savedRef.current } : null)}
          selection={selection}
          onPatch={(patch: any) => setFields(patch.fields)}
          onClearSelection={() => {}}
          onSelectionChange={(next: any) => next && setSelection(next)}
          readOnly={false}
          locale={'en-US'}
        />
      </>
    );
  }

  // Each saved name is spelled like the placeholder a NEW field of its type gets.
  it.each([
    ['status', 'select', '状态', '审批状态'],
    ['status_2', 'select', 'Status', 'Approval status'],
    ['date', 'date', 'Date', 'Start date'],
    ['field_10', 'text', 'Phone', 'Mobile phone'],
    // The card's controls: names that never looked like a placeholder.
    ['days', 'number', '天数', '请假天数'],
    ['leave_type', 'select', '类型', '请假类型'],
  ])('%s (%s) keeps its name when 「%s」 becomes 「%s」', (name, type, label, next) => {
    const fields = { [name]: { type, label } };
    render(<SavingHost saved={fields} fields={fields} id={name} />);
    typeInto('Label', next);
    expect(controlFor('Label')).toHaveValue(next);
    expect(controlFor('API name')).toHaveValue(name);
  });

  it('a new select field still follows its label, beside saved ones, until it is saved', () => {
    const saved = { days: { type: 'number', label: 'Days' } };
    render(<SavingHost saved={saved} fields={{ ...saved, status: { type: 'select', label: '' } }} id="status" />);
    typeInto('Label', 'Approval');
    expect(controlFor('API name')).toHaveValue('approval');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    typeInto('Label', 'Approval state');
    expect(controlFor('Label')).toHaveValue('Approval state');
    expect(controlFor('API name')).toHaveValue('approval');
  });

  it('the author still renames a saved field in the API name box', () => {
    const fields = { status: { type: 'select', label: '状态' } };
    render(<SavingHost saved={fields} fields={fields} id="status" />);
    fireEvent.change(controlFor('API name'), { target: { value: 'approval_state' } });
    expect(controlFor('API name')).toHaveValue('approval_state');
  });
});
