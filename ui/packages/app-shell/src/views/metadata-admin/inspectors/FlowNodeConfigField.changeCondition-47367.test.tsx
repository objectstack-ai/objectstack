// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47367 — a flow's start condition says "status becomes X".
 *
 * "equals" is true again at every later edit of the record, so a flow that
 * notifies on it notifies again and again. Mounted through the flow field with
 * the shipped descriptor and the scope `resolveFlowScope` computes, and every
 * emitted condition is evaluated by the engine.
 */

// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/lint';
import '@object-ui/core';
import * as React from 'react';
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@object-ui/i18n';
import { celEngine } from '@objectstack/formula';

const FIELDS = vi.hoisted(() => [
  {
    name: 'status', label: 'Status', type: 'select', hidden: false,
    options: [{ value: 'booked', label: 'Booked' }, { value: 'arrived', label: 'Arrived' }, { value: 'true', label: 'Yes' }],
  },
  { name: 'notes', label: 'Notes', type: 'text', hidden: false },
  { name: 'done', label: 'Done', type: 'boolean', hidden: false },
  { name: 'tags', label: 'Tags', type: 'multiselect', hidden: false, options: [{ value: 'a', label: 'A' }] },
  { name: 'total', label: 'Total', type: 'formula', hidden: false },
]);
vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: () => ({ fields: FIELDS, loading: false, error: null }),
}));
const state = vi.hoisted(() => ({
  metadataClient: { get: vi.fn(async () => undefined), list: vi.fn(async () => [] as unknown[]) },
}));
vi.mock('../useMetadata', () => ({ useMetadataClient: () => state.metadataClient }));

import { ConditionBuilder } from './ConditionBuilder';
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

function mount(initial = '', triggerType = 'record-after-update') {
  const draft = { nodes: [{ id: 'start', type: 'start', config: { triggerType, objectName: 'visitor' } }], edges: [] };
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

/** The selects on screen, in order: subject, operator, then a value picker. */
const selects = () => screen.getAllByRole('combobox');
async function pick(index: number, option: RegExp | string) {
  const user = userEvent.setup();
  await user.click(selects()[index]);
  await user.click(within(await screen.findByRole('listbox')).getByRole('option', { name: option }));
}
async function offered(index: number): Promise<string[]> {
  const user = userEvent.setup();
  await user.click(selects()[index]);
  const names = within(await screen.findByRole('listbox')).getAllByRole('option').map((o) => o.textContent ?? '');
  await user.keyboard('{Escape}');
  return names;
}
const addRow = () => userEvent.click(screen.getByRole('button', { name: /Add condition/ }));

function holds(source: string, record: Record<string, unknown>, previous: Record<string, unknown> | null): unknown {
  const out = celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...record, record, previous } } as never);
  return out.ok ? out.value : out.error.message;
}

const BECOMES = "status == 'arrived' && (previous == null || previous.status != 'arrived')";
const CHANGED = 'previous == null || status != previous.status';
const NOTES_CHANGED =
  "previous == null || (notes != previous.notes && !((notes == null || notes == '') && (previous.notes == null || previous.notes == '')))";

describe('the change operators of a start condition (objectstack#47367)', () => {
  it('"Status becomes Arrived" is built from pickers alone, and a later edit of the record does not match', async () => {
    const { last } = mount();
    await addRow();
    await pick(0, /^Status\s*status$/);
    expect(selects()[1].textContent).toBe('becomes'); // a new select row starts on it
    await pick(2, /Arrived/);
    expect(last()).toBe(BECOMES);

    expect(holds(BECOMES, { status: 'arrived' }, { status: 'booked' })).toBe(true);
    expect(holds(BECOMES, { status: 'arrived' }, { status: null })).toBe(true);
    // Another field of an arrived visitor is edited.
    expect(holds(BECOMES, { status: 'arrived', notes: 'x' }, { status: 'arrived', notes: null })).toBe(false);
    expect(holds(BECOMES, { status: 'booked' }, { status: 'arrived' })).toBe(false);
    // A record created as arrived, on a "created or updated" trigger.
    expect(holds(BECOMES, { status: 'arrived' }, null)).toBe(true);
  });

  it('"changed" takes no value', async () => {
    const { last } = mount();
    await addRow();
    await pick(0, /^Status\s*status$/);
    await pick(1, 'changed');
    expect(selects()).toHaveLength(2);
    expect(last()).toBe(CHANGED);
    expect(holds(CHANGED, { status: 'booked' }, { status: 'arrived' })).toBe(true);
    expect(holds(CHANGED, { status: null }, { status: 'arrived' })).toBe(true);
    expect(holds(CHANGED, { status: 'booked' }, { status: 'booked' })).toBe(false);
    expect(holds(CHANGED, { status: 'booked' }, null)).toBe(true);
  });

  it('an empty text stays unchanged when a form writes "" over null, and an empty list likewise', async () => {
    const { last } = mount();
    await addRow();
    await pick(0, /^Notes\s*notes$/);
    await pick(1, 'changed');
    const notes = last()!;
    expect(notes).toBe(NOTES_CHANGED);
    for (const [now, before, expected] of [
      ['', null, false], [null, '', false], [null, null, false], ['x', 'x', false],
      ['x', null, true], ['', 'x', true], [null, 'x', true], ['x', 'y', true],
    ] as const) {
      expect(holds(notes, { notes: now }, { notes: before }), `${before} -> ${now}`).toBe(expected);
    }
    expect(holds(notes, { notes: '' }, null)).toBe(true);
    cleanup();

    const list = mount();
    await addRow();
    await pick(0, /^Tags\s*tags$/);
    await pick(1, 'changed');
    const tags = list.last()!;
    for (const [now, before, expected] of [
      [[], null, false], [null, [], false], [['a'], ['a'], false], [['a'], null, true], [[], ['a'], true],
    ] as const) {
      expect(holds(tags, { tags: now }, { tags: before }), `${before} -> ${now}`).toBe(expected);
    }
  });

  it('a boolean picks its value; an option spelled like a literal stays text', async () => {
    const { last } = mount();
    await addRow();
    await pick(0, /^Done\s*done$/);
    expect(selects()[1].textContent).toBe('equals'); // only a select field starts on "becomes"
    await pick(1, 'becomes');
    await pick(2, /is true/);
    expect(last()).toBe('done == true && (previous == null || previous.done != true)');
    cleanup();

    const text = mount();
    await addRow();
    await pick(0, /^Status\s*status$/);
    await pick(2, /Yes/);
    expect(text.last()).toBe("status == 'true' && (previous == null || previous.status != 'true')");
  });

  it('a multi-select takes "changed" alone, a formula neither', async () => {
    mount('tags != previous.tags');
    expect(selects()[1].textContent).toBe('changed');
    expect(await offered(1)).not.toContain('becomes');
    expect(holds('previous == null || tags != previous.tags', { tags: ['a'] }, { tags: ['a'] })).toBe(false);
    cleanup();
    mount('total == 1');
    const ops = await offered(1);
    expect(ops).not.toContain('becomes');
    expect(ops).not.toContain('changed');
  });

  it.each([
    [BECOMES, 'becomes'],
    [CHANGED, 'changed'],
    [NOTES_CHANGED, 'changed'],
    ['notes != previous.notes', 'changed'],
    ["status == 'arrived' && previous.status != 'arrived'", 'becomes'],
    ['status == "arrived" && previous.status != "arrived"', 'becomes'],
    ["status == 'true' && previous.status != 'true'", 'becomes'],
    ['record.status == "arrived" && previous.status != "arrived"', 'becomes'],
    ['status == null && previous.status != null', 'becomes'],
    ['status != previous.status', 'changed'],
    ['record.status != previous.status', 'changed'],
  ])('a stored `%s` opens as one row and is not rewritten', (stored, op) => {
    const { commits } = mount(stored);
    expect(selects()[1].textContent).toBe(op);
    expect(screen.getAllByLabelText('Remove condition')).toHaveLength(1);
    expect(document.querySelector('div.font-mono')?.textContent).toBe(stored);
    expect(commits).toEqual([]);
  });

  it('beside another row each keeps its own text, and an edit of one leaves the other', async () => {
    const stored = `(${BECOMES}) && notes == 'x'`;
    const { last } = mount(stored);
    expect(screen.getAllByLabelText('Remove condition')).toHaveLength(2);
    expect(document.querySelector('div.font-mono')?.textContent).toBe(stored);
    await userEvent.type(screen.getByDisplayValue('x'), 'y');
    expect(last()).toBe(`(${BECOMES}) && notes == 'xy'`);
  });

  it('other conditions open as they did', () => {
    for (const [stored, rows] of [
      ["status == 'arrived'", 1],
      ["status == 'arrived' && previous.status != 'booked'", 2],
      ["status == 'arrived' && previous.notes != 'arrived'", 2],
      ["status == 'arrived' && previous.status != 'arrived' && notes == 'x'", 3],
      ['previous == null', 1],
    ] as const) {
      mount(stored);
      expect(screen.getAllByLabelText('Remove condition'), stored).toHaveLength(rows);
      expect(document.querySelector('div.font-mono')?.textContent).toBe(stored);
      cleanup();
    }
  });

  it('a stored "equals" row keeps its operator when its subject changes', async () => {
    const { last } = mount("notes == 'x'");
    await pick(0, /^Status\s*status$/);
    expect(selects()[1].textContent).toBe('equals');
    expect(last()).toBe("status == 'x'");
  });

  it.each([
    ['record-after-update', true],
    ['record-before-update', true],
    ['record-after-write', true],
    ['record-after-create', false],
    ['record-after-delete', false],
  ])('trigger %s offers them: %s', async (trigger, expected) => {
    mount("status == 'arrived'", trigger);
    const ops = await offered(1);
    expect(ops.includes('becomes')).toBe(expected);
    expect(ops.includes('changed')).toBe(expected);
  });

  it('no other mount of the builder offers them, `previous` in scope or not', async () => {
    for (const subjects of [undefined, { includePrevious: true }]) {
      render(<ConditionBuilder value="record.status == 'arrived' && previous.status != 'arrived'" onCommit={() => {}} fields={FIELDS} subjects={subjects} />);
      expect(screen.getAllByLabelText('Remove condition')).toHaveLength(2);
      expect(await offered(1)).not.toContain('becomes');
      cleanup();
    }
  });
});

describe('"is false" in a start condition takes the box nobody answered (objectstack#47547)', () => {
  it.each(['done', 'previous.done'])('on `%s` it writes `S != true`, true for null and for false', async (subject) => {
    const { last } = mount(`${subject} == false`);
    expect(selects()[1].textContent).toBe('equals');
    await pick(1, 'is false');
    const cel = last()!;
    expect(cel).toBe(`${subject} != true`);
    for (const [value, expected] of [[null, true], [false, true], [true, false]] as const) {
      expect(holds(cel, { done: value }, { done: value })).toBe(expected);
    }
  });

  it.each(['done != true', '!done', 'previous.done != true', '!previous.done'])('a stored `%s` opens as "is false" and is not rewritten', (stored) => {
    const { commits } = mount(stored);
    expect(selects()[1].textContent).toBe('is false');
    expect(document.querySelector('div.font-mono')?.textContent).toBe(stored);
    expect(commits).toEqual([]);
  });

  it('an undeclared formula keeps `!S`', async () => {
    const { last } = mount('total == 1');
    await pick(1, 'is empty / false');
    expect(last()).toBe('!total');
  });
});

describe('a notify step names its channels in words (objectstack#47367)', () => {
  const CHANNELS = fieldsForNodeType('notify').find((f) => f.id === 'channels')!;
  it('shows the name, edits and stores the id, and shows an unknown channel as it is', async () => {
    const onCommit = vi.fn();
    const node = { id: 'n', type: 'notify', config: {} };
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <FlowNodeConfigField field={CHANNELS} value={['inbox', 'pager']} onCommit={onCommit} locale="en-US" context={{ draft: { nodes: [node] }, node }} />
      </I18nProvider>,
    );
    const box = screen.getByDisplayValue('In-app') as HTMLInputElement;
    expect(screen.getByDisplayValue('pager')).toBeTruthy();
    await userEvent.click(box);
    expect(box.value).toBe('inbox');
    await userEvent.tab();
    expect(box.value).toBe('In-app');
    expect(onCommit).toHaveBeenLastCalledWith(['inbox', 'pager']);
  });
});
