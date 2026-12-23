// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The assignment node's per-value text / expression choice (objectui#7588),
 * rendered through `FlowNodeConfigField`, the editor's only caller, so the
 * pins cover how the editor learns which map it is serving: the node type and
 * field path read against the spec's expression ledger.
 */

// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import {
  ASSIGNMENT_ARRAY_FORM_PRESCRIPTION,
  ASSIGNMENT_VALUE_ENVELOPE_REFUSAL,
  VALUE_SLOT_TEMPLATE_REFUSAL,
} from '@objectstack/spec/automation';
import { FlowNodeConfigField } from './FlowNodeConfigField';
import type { FlowConfigField } from './flow-node-config';
import { t } from '../i18n';

afterEach(cleanup);

const TOGGLE = 'Write as a formula';

const ASSIGNMENTS: FlowConfigField = {
  id: 'assignments',
  path: ['config', 'assignments'],
  label: 'Assignments',
  kind: 'keyValue',
};

const FIELD_VALUES: FlowConfigField = {
  id: 'fields',
  path: ['config', 'fields'],
  label: 'Field values',
  kind: 'keyValue',
};

function renderField(field: FlowConfigField, nodeType: string, value: unknown) {
  const onCommit = vi.fn();
  render(
    <FlowNodeConfigField
      field={field}
      value={value}
      onCommit={onCommit}
      context={{ draft: {}, node: { id: 'n1', type: nodeType } }}
    />,
  );
  return onCommit;
}

describe('assignment value cell — text or CEL expression (objectui#7588)', () => {
  it('offers the toggle on the assignment map, on the other value-role maps the ledger names, and on no other key/value map', () => {
    renderField(ASSIGNMENTS, 'assignment', {
      label: 'Weekly digest',
      digest: { dialect: 'cel', source: 'joinNonEmpty(names, ", ")' },
    });
    const toggles = screen.getAllByRole('button', { name: TOGGLE });
    expect(toggles.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    expect(screen.getByDisplayValue('joinNonEmpty(names, ", ")')).toBeTruthy();
    // A stdlib call is not refused and not flagged.
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();

    // `@objectstack/spec` 17.5.0 declares `create_record` / `update_record`
    // `fields.*` as `value`-role slots in its expression ledger, so the same
    // choice reaches those maps (objectui#11073). Through 17.4.0 this row
    // asserted NO toggle on `create_record`'s field values. 18.0.0-next.0 adds
    // `screen` `defaults.*`, `script` `inputs.*` and `subflow` `input.*`
    // (objectui#12030); through 17.x `subflow`'s `input` was this case's control.
    const VALUE_ROLE_MAPS: Array<[string, FlowConfigField]> = [
      ['create_record', FIELD_VALUES],
      ['update_record', FIELD_VALUES],
      ['screen', { id: 'defaults', path: ['config', 'defaults'], label: 'Defaults', kind: 'keyValue' }],
      ['script', { id: 'inputs', path: ['config', 'inputs'], label: 'Inputs', kind: 'keyValue' }],
      ['subflow', { id: 'input', path: ['config', 'input'], label: 'Input mapping', kind: 'keyValue' }],
    ];
    for (const [nodeType, field] of VALUE_ROLE_MAPS) {
      renderField(field, nodeType, { name: 'Acme', total: { dialect: 'cel', source: 'a + b' } });
      expect(
        screen.getAllByRole('button', { name: TOGGLE }).map((b) => b.getAttribute('aria-pressed')),
        `${nodeType}: one toggle per value, the envelope pressed`,
      ).toEqual(['false', 'true']);
      expect(screen.getByDisplayValue('a + b')).toBeTruthy();
      cleanup();
    }

    // Control: a key/value map the ledger gives no `value` role keeps plain
    // text cells — an object naming a `dialect` there is just data.
    renderField({ id: 'headers', path: ['config', 'headers'], label: 'Headers', kind: 'keyValue' }, 'http', {
      name: '{record.name}',
    });
    expect(screen.queryAllByRole('button', { name: TOGGLE })).toHaveLength(0);
  });

  it('commits a `{token}` string unchanged on blur, and shows the spec refusal of it', () => {
    const onCommit = renderField(ASSIGNMENTS, 'assignment', { label: '{record.first} {record.last}' });
    fireEvent.blur(screen.getByDisplayValue('{record.first} {record.last}'));
    expect(onCommit).toHaveBeenLastCalledWith({ label: '{record.first} {record.last}' });
    // `@objectstack/spec` 18 (ADR-0032 §3) reads a value-slot string as the
    // literal it spells and refuses a `{…}` token in it; the cell shows that
    // sentence, as it shows any other refusal (objectui#12030). Through 17.x a
    // `{token}` string drew no alert here.
    expect(screen.getByRole('alert').textContent).toContain(VALUE_SLOT_TEMPLATE_REFUSAL);
  });

  it('stores an expression as a `{ dialect, source }` envelope and leaves the text values alone', () => {
    const onCommit = renderField(ASSIGNMENTS, 'assignment', { total: 'amount * 2', label: '{name}' });
    fireEvent.click(screen.getAllByRole('button', { name: TOGGLE })[0]);
    expect(onCommit).toHaveBeenLastCalledWith({ total: { dialect: 'cel', source: 'amount * 2' }, label: '{name}' });
    expect(screen.getAllByRole('button', { name: TOGGLE })[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('shows the spec refusal inline for a malformed envelope, and for a blank expression', () => {
    renderField(ASSIGNMENTS, 'assignment', { bad: { dialect: 'template', source: 'Hi {name}' } });
    expect(screen.getByRole('alert').textContent).toContain(ASSIGNMENT_VALUE_ENVELOPE_REFUSAL);
    cleanup();

    const onCommit = renderField(ASSIGNMENTS, 'assignment', { empty: '' });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: TOGGLE }));
    expect(onCommit).toHaveBeenLastCalledWith({ empty: { dialect: 'cel', source: '' } });
    // objectstack#27799 — the spec's refusal of a blank expression, said in
    // business words rather than the envelope's wire shape.
    const alert = screen.getByRole('alert').textContent ?? '';
    expect(alert).toBe(t('engine.inspector.flowNode.kv.expressionNeeded'));
    expect(alert).not.toContain(ASSIGNMENT_VALUE_ENVELOPE_REFUSAL);
  });

  it('names the legacy array form with the spec prescription, and an expression writes the map', () => {
    const onCommit = renderField(ASSIGNMENTS, 'assignment', [
      { variable: 'label', value: '{name}' },
      { variable: 'total', value: 'amount' },
    ]);
    expect(screen.getByRole('note').textContent).toBe(ASSIGNMENT_ARRAY_FORM_PRESCRIPTION);
    fireEvent.click(screen.getAllByRole('button', { name: TOGGLE })[1]);
    expect(onCommit).toHaveBeenLastCalledWith({ label: '{name}', total: { dialect: 'cel', source: 'amount' } });
  });
});

/**
 * objectstack#42689 — a row the map cannot store (no key, or a key an earlier
 * row already has) was left out of the saved flow with nothing said. It now
 * stays in the editor and says so. The stored value is fed back through JSON,
 * as a save hands the inspector a fresh copy of it.
 */
describe('a row the map cannot store is flagged, not dropped silently (objectstack#42689)', () => {
  const MISSING = t('engine.inspector.flowNode.kv.missingKey');
  const DUPLICATE = t('engine.inspector.flowNode.kv.duplicateKey');

  function renderStored(nodeType: string, stored: Record<string, unknown> | undefined) {
    const onCommit = vi.fn();
    function Host() {
      const [value, setValue] = React.useState<unknown>(stored);
      return (
        <FlowNodeConfigField
          field={FIELD_VALUES}
          value={value}
          onCommit={(v) => {
            onCommit(v);
            setValue(v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
          }}
          context={{ draft: {}, node: { id: 'n1', type: nodeType } }}
        />
      );
    }
    render(<Host />);
    return onCommit;
  }

  const keyCells = () => screen.getAllByPlaceholderText(t('engine.inspector.flowNode.kv.key'));
  const valueCells = () => screen.getAllByPlaceholderText(t('engine.inspector.flowNode.kv.value'));
  const add = () => fireEvent.click(screen.getByRole('button', { name: t('engine.inspector.flowNode.kv.add') }));
  const type = (el: HTMLElement, text: string) => {
    fireEvent.change(el, { target: { value: text } });
    fireEvent.blur(el);
  };

  it('a value with no key keeps its row, its text and a sentence, and loses the sentence once a key is given', () => {
    const onCommit = renderStored('create_record', undefined);
    add();
    // The row just added says nothing.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(keyCells()[0]!.getAttribute('aria-invalid')).toBeNull();

    type(valueCells()[0]!, 'Acme');
    expect(onCommit).toHaveBeenLastCalledWith(undefined);
    expect((valueCells()[0] as HTMLInputElement).value).toBe('Acme');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(MISSING);
    expect(keyCells()[0]!.getAttribute('aria-invalid')).toBe('true');
    expect(keyCells()[0]!.getAttribute('aria-describedby')).toBe(alert.id);

    type(keyCells()[0]!, 'name');
    expect(onCommit).toHaveBeenLastCalledWith({ name: 'Acme' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(keyCells()[0]!.getAttribute('aria-invalid')).toBeNull();
  });

  it('a repeated key flags the later row; the first one is the stored one', () => {
    const onCommit = renderStored('create_record', { name: 'Acme' });
    add();
    type(keyCells()[1]!, 'name');
    type(valueCells()[1]!, 'Other');
    expect(onCommit).toHaveBeenLastCalledWith({ name: 'Acme' });
    expect(screen.getByRole('alert').textContent).toBe(DUPLICATE);
    expect(keyCells().map((c) => c.getAttribute('aria-invalid'))).toEqual([null, 'true']);

    fireEvent.click(screen.getAllByRole('button', { name: t('engine.inspector.flowNode.kv.remove') })[1]!);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
