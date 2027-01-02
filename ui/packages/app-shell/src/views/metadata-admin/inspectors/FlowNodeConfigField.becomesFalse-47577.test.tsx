// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47577 — "becomes … is false" on a yes/no field of a flow's start
 * condition means "was yes, is no longer yes", so an emptied box counts as the
 * plain "is false" counts it. Every condition is evaluated by the engine.
 *
 * Beside it: a start condition the check refuses states the refusal once.
 */

// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/lint';
import '@object-ui/core';
import * as React from 'react';
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { render, screen, cleanup, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { celEngine } from '@objectstack/formula';

const FIELDS = vi.hoisted(() => [
  { name: 'status', label: 'Status', type: 'select', hidden: false, options: [{ value: 'false', label: 'No' }, { value: 'x', label: 'X' }] },
  { name: 'notes', label: 'Notes', type: 'text', hidden: false },
  { name: 'done', label: 'Done', type: 'boolean', hidden: false },
]);
vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: () => ({ fields: FIELDS, loading: false, error: null }),
}));
const state = vi.hoisted(() => ({
  metadataClient: { get: vi.fn(async () => undefined), list: vi.fn(async () => [] as unknown[]) },
}));
vi.mock('../useMetadata', () => ({ useMetadataClient: () => state.metadataClient }));

import { FlowNodeConfigField } from './FlowNodeConfigField';
import { fieldsForNodeType } from './flow-node-config';
import { resolveFlowScope } from './flow-scope';

afterEach(cleanup);

beforeAll(() => {
  // Radix Select probes pointer-capture APIs the test DOM lacks.
  for (const m of ['hasPointerCapture', 'setPointerCapture', 'releasePointerCapture'] as const) {
    if (!Element.prototype[m]) {
      // @ts-expect-error test shim
      Element.prototype[m] = m === 'hasPointerCapture' ? () => false : () => {};
    }
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});

const CONDITION = fieldsForNodeType('start').find((f) => f.id === 'condition')!;

function mount(initial: unknown = '') {
  const draft = { nodes: [{ id: 'start', type: 'start', config: { triggerType: 'record-after-update', objectName: 'visitor' } }], edges: [] };
  const commits: string[] = [];
  function Host() {
    const [value, setValue] = React.useState<unknown>(initial);
    return (
      <FlowNodeConfigField
        field={CONDITION}
        value={value}
        onCommit={(v) => { commits.push(String(v)); setValue(v); }}
        locale="en-US"
        context={{ draft, node: draft.nodes[0] }}
        triggerScope={resolveFlowScope(draft, 'start').trigger}
      />
    );
  }
  render(<Host />);
  return { last: () => commits.at(-1), commits };
}

const selects = () => screen.getAllByRole('combobox');
async function pick(index: number, option: RegExp | string) {
  const user = userEvent.setup();
  await user.click(selects()[index]);
  await user.click(within(await screen.findByRole('listbox')).getByRole('option', { name: option }));
}
const compiledLine = () => document.querySelector('div.font-mono')?.textContent;

function holds(source: string, now: Record<string, unknown>, previous: Record<string, unknown> | null): unknown {
  const out = celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...now, record: now, previous } } as never);
  return out.ok ? out.value : out.error.message;
}

const NOW = 'done != true && (previous == null || previous.done == true)';
const STORED = 'done == false && (previous == null || previous.done != false)';

describe('"becomes … is false" is "was yes, is no longer yes" (objectstack#47577)', () => {
  it('is built from pickers alone', async () => {
    const { last } = mount("done == 'x'");
    await pick(1, 'becomes');
    await pick(2, /is false/);
    expect(last()).toBe(NOW);
    expect(selects()[2].textContent).toMatch(/^is false/);
  });

  // before, after, holds
  it.each([
    [true, false, true], [true, null, true], [true, true, false],
    [false, false, false], [false, null, false], [false, true, false],
    [null, false, false], [null, null, false], [null, true, false],
  ])('%s -> %s: %s', (before, after, expected) => {
    expect(holds(NOW, { done: after }, { done: before })).toBe(expected);
  });

  it.each([[false, true], [null, true], [true, false]])('a record created with %s: %s', (after, expected) => {
    expect(holds(NOW, { done: after }, null)).toBe(expected);
  });

  it.each([
    NOW,
    STORED,
    'done != true && previous.done == true',
    'done == false && previous.done != false',
  ])('a stored `%s` opens as the one row and is not rewritten', (stored) => {
    const { commits } = mount(stored);
    expect(screen.getAllByLabelText('Remove condition')).toHaveLength(1);
    expect(selects()[1].textContent).toBe('becomes');
    expect(selects()[2].textContent).toMatch(/^is false/);
    expect(compiledLine()).toBe(stored);
    expect(commits).toEqual([]);
  });

  it('a stored row keeps its text while another row is edited, and takes the new one when it is edited itself', async () => {
    const { last } = mount(`(${STORED}) && notes == 'x'`);
    await userEvent.type(screen.getByDisplayValue('x'), 'y');
    expect(last()).toBe(`(${STORED}) && notes == 'xy'`);
    await pick(2, /is true/);
    await pick(2, /is false/);
    expect(last()).toBe(`(${NOW}) && notes == 'xy'`);
  });

  it('"is true" keeps its text, and so does an option spelled `false`', async () => {
    const { last } = mount(STORED);
    await pick(2, /is true/);
    expect(last()).toBe('done == true && (previous == null || previous.done != true)');
    cleanup();
    const option = mount("status == 'x' && (previous == null || previous.status != 'x')");
    await pick(2, /No/);
    expect(option.last()).toBe("status == 'false' && (previous == null || previous.status != 'false')");
  });

  it.each([
    ['done != true && previous.notes == true', 2],
    // `record.` is not the spelling this trigger's catalog types: as for a plain "is false".
    ['record.done != true && previous.done == true', 2],
    ['record.done == false && previous.done != false', 1],
  ])('`%s` opens as it did: %s', (stored, rows) => {
    const { commits } = mount(stored);
    expect(screen.getAllByLabelText('Remove condition')).toHaveLength(rows);
    expect(compiledLine()).toBe(stored);
    expect(commits).toEqual([]);
  });
});

describe('a refused start condition states it once', () => {
  it.each([
    ['record.?done > 1', /optional read/],
    ['done ==', /can't be worked out/],
    ['{record.done} == true', /template brace/],
  ])('`%s` in the expression editor: the field says it, and is marked', async (source, sentence) => {
    mount(source);
    await waitFor(() => expect(screen.getAllByText(sentence)).toHaveLength(1), { timeout: 4000 });
    const box = document.querySelector('textarea')!;
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(sentence).closest('[aria-live="polite"]')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('under the rows, which mark nothing themselves, it is still said', () => {
    mount("notes == '{record.done}'");
    expect(screen.getAllByLabelText('Remove condition')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toMatch(/template brace/);
  });

  it('a condition stored in another dialect is still named', () => {
    mount({ dialect: 'js', source: 'a' });
    expect(screen.getByRole('alert').textContent).toMatch(/js/);
  });
});
