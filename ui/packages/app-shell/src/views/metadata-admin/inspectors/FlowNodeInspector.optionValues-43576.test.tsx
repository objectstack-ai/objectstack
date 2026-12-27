// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43576 — the value a create / update record node writes to a
 * choice field is picked from the field's options, by label, and stored as the
 * option's value.
 *
 * The expression toggle stays beside the picker, a field that holds several
 * options stores a list, a stored value no option carries is shown and kept,
 * and a value of any other field stays typed. `update_record`'s `filter` keeps
 * its text cell, which also takes an operator object.
 */

// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/lint';
import * as React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../previews/useFlowNodePalette', () => ({
  useActionConfigSchemas: () => ({}),
  useFlowNodePalette: () => [],
}));
vi.mock('../previews/useObjectFields', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectFields: (objectName?: string) => ({
    fields:
      objectName === 'contract'
        ? [
            { name: 'status', label: 'Status', type: 'select', hidden: false, options: [{ value: 'draft', label: 'Draft' }, { value: 'signed', label: 'Signed off' }] },
            { name: 'code', label: 'Code', type: 'radio', hidden: false, options: [{ value: '007', label: 'Bond' }, { value: 'true', label: 'Yes' }] },
            { name: 'labels', label: 'Labels', type: 'multiselect', hidden: false, options: [{ value: 'urgent', label: 'Urgent' }, { value: 'vip', label: 'Key account' }] },
            { name: 'title', label: 'Title', type: 'text', hidden: false },
          ]
        : [],
    loading: false,
    error: null,
  }),
}));

import { FlowNodeInspector } from './FlowNodeInspector';
import type { MetadataSelection } from '../preview-registry';

beforeAll(() => {
  // Radix Select probes pointer-capture and scroll APIs the test DOM lacks.
  Object.assign(Element.prototype, { hasPointerCapture: () => false, setPointerCapture: () => {}, releasePointerCapture: () => {}, scrollIntoView: () => {} });
});
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ items: [] }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Node = { id: string; type: string; label: string; config: Record<string, unknown> };

function mount(type: string, config: Record<string, unknown>) {
  const initial: Node = { id: 'write', type, label: 'Write', config: { objectName: 'contract', ...config } };
  let current = initial;
  function Host() {
    const [draft, setDraft] = React.useState<{ nodes: Node[]; edges: unknown[] }>({ nodes: [initial], edges: [] });
    return (
      <FlowNodeInspector
        type="flow"
        name="sign_contract"
        draft={draft}
        selection={{ kind: 'node', id: initial.id } as MetadataSelection}
        onPatch={(patch) => {
          setDraft((d) => {
            const next = { ...d, ...(patch as Partial<typeof d>) };
            current = next.nodes[0];
            return next;
          });
        }}
        onClearSelection={vi.fn()}
        readOnly={false}
        locale="en-US"
      />
    );
  }
  render(<Host />);
  return { config: () => current.config };
}

const picker = () => screen.getByTestId('flow-kv-option-value');

describe('objectstack#43576 — a record node picks a choice field\'s value from its options', () => {
  it.each(['create_record', 'update_record'])('%s offers the options by label and stores the value', async (type) => {
    const user = userEvent.setup();
    const { config } = mount(type, { fields: { status: 'draft', title: 'Lease' } });
    expect(picker()).toHaveTextContent('Draft');
    await user.click(picker());
    await user.click(screen.getByRole('option', { name: /Signed off/ }));
    expect(config().fields).toEqual({ status: 'signed', title: 'Lease' });
    // The text field beside it stays typed.
    fireEvent.change(screen.getByDisplayValue('Lease'), { target: { value: 'Rent' } });
    fireEvent.blur(screen.getByDisplayValue('Rent'));
    expect(config().fields).toEqual({ status: 'signed', title: 'Rent' });
  });

  it('stores an option value that reads as a number or a boolean as the string it is', async () => {
    const user = userEvent.setup();
    const { config } = mount('create_record', { fields: { code: '007' } });
    expect(picker()).toHaveTextContent('Bond');
    await user.click(picker());
    await user.click(screen.getByRole('option', { name: /Yes/ }));
    expect(config().fields).toEqual({ code: 'true' });
    await user.click(picker());
    await user.click(screen.getByRole('option', { name: /Bond/ }));
    expect(config().fields).toEqual({ code: '007' });
  });

  it.each([['archived', false], ['Signed off', true]])('keeps the stored `%s`, which is no option value, and says so', (stored, isLabel) => {
    const { config } = mount('create_record', { fields: { status: stored, title: 'Lease' } });
    expect(picker()).toHaveTextContent(stored);
    // Another row's edit writes the whole map: the value goes back unchanged.
    fireEvent.change(screen.getByDisplayValue('Lease'), { target: { value: 'Rent' } });
    fireEvent.blur(screen.getByDisplayValue('Rent'));
    expect(config().fields).toEqual({ status: stored, title: 'Rent' });
    const use = within(screen.getByTestId('flow-kv-option-warning')).queryByRole('button');
    expect(use !== null).toBe(isLabel);
    if (use) {
      fireEvent.click(use);
      expect(config().fields).toEqual({ status: 'signed', title: 'Rent' });
    }
  });

  it('writes an expression in place of a picked value', () => {
    const { config } = mount('create_record', { fields: { status: 'draft' } });
    // The node's list box carries the same toggle, so the row's own is named.
    const valueLine = within(screen.getByTestId('flow-kv-value-line'));
    fireEvent.click(valueLine.getByRole('button', { name: 'Write as a formula' }));
    expect(screen.queryByTestId('flow-kv-option-value')).not.toBeInTheDocument();
    const source = screen.getByDisplayValue('draft');
    fireEvent.change(source, { target: { value: 'record.status' } });
    fireEvent.blur(source);
    expect(config().fields).toEqual({ status: { dialect: 'cel', source: 'record.status' } });
  });

  it('a field that holds several options stores the list of picked values', async () => {
    const user = userEvent.setup();
    const { config } = mount('create_record', { fields: { labels: ['urgent', 'old_code'] } });
    const several = screen.getByTestId('flow-kv-option-values');
    expect(several).toHaveTextContent('Urgent, old_code');
    await user.click(several);
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Key account/ }));
    expect(config().fields).toEqual({ labels: ['urgent', 'old_code', 'vip'] });
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'old_code' }));
    expect(config().fields).toEqual({ labels: ['urgent', 'vip'] });
  });

  it('update_record\'s filter keeps the text cell and its operator object', () => {
    mount('update_record', { filter: { status: { $in: ['draft', 'signed'] } } });
    expect(screen.queryByTestId('flow-kv-option-value')).not.toBeInTheDocument();
    expect(screen.getByDisplayValue('{"$in":["draft","signed"]}')).toBeInTheDocument();
  });
});
