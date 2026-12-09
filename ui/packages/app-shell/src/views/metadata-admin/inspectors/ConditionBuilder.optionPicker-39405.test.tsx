// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39405 — `ConditionBuilder` on a CHOICE subject (`select` /
 * `radio` / `multiselect` / `checkboxes` whose catalog row carries options).
 *
 * A choice field stores the option's `value`, never its `label`. The value
 * cell was a free text box for every subject, so an admin typed the label
 * (`紧急`), the condition compiled to `record.jinji_chengdu == '紧急'`, the row
 * held `jinji`, and the rule never fired. The cell is now a picker over the
 * field's options that shows labels and stores values, and a row whose
 * literal is not an option value (a stored condition, a subject switched
 * under a typed value) is warned under the row. Every emitted condition is
 * evaluated by the engine against the row a record really holds.
 */

// The builder reaches a dynamic `import()` of each module below: its first load
// is paid here, at collection, never inside a case's clocked window
// (`check:test-source-alias`).
import '@objectstack/lint';
import '@object-ui/core';
import * as React from 'react';
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { celEngine } from '@objectstack/formula';

// ConditionBuilder calls useObjectFields(objectName) even when `fields` is
// supplied; stub the shared client so the mount-time fetch stays off the network.
const state = vi.hoisted(() => ({
  metadataClient: {
    get: vi.fn(async (): Promise<unknown> => undefined),
    list: vi.fn(async () => [] as unknown[]),
    withPreviewDrafts() { return this; },
  },
}));
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => state.metadataClient,
}));

import { ConditionBuilder } from './ConditionBuilder';

afterEach(() => cleanup());

beforeAll(() => {
  // Radix Select probes pointer-capture APIs the test DOM lacks.
  for (const m of ['hasPointerCapture', 'setPointerCapture', 'releasePointerCapture'] as const) {
    if (!Element.prototype[m]) {
      // @ts-expect-error test shim
      Element.prototype[m] = m === 'hasPointerCapture' ? () => false : () => {};
    }
  }
  // Radix Select scrolls the picked item into view on open.
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});

type CatalogRow = {
  name: string;
  label?: string;
  type?: string;
  multiple?: boolean;
  options?: Array<{ value: string; label: string }>;
};

/** The card's field: Studio derives option values from the labels in pinyin. */
const URGENCY: CatalogRow = {
  name: 'jinji_chengdu',
  label: '紧急程度',
  type: 'select',
  options: [{ value: 'gao', label: '高' }, { value: 'jinji', label: '紧急' }],
};

const FIELDS: CatalogRow[] = [
  URGENCY,
  { name: 'channel', label: 'Channel', type: 'radio', options: [{ value: 'web', label: 'Web form' }, { value: 'phone', label: 'Phone' }] },
  { name: 'labels', label: 'Labels', type: 'multiselect', options: [{ value: 'frontend', label: 'Front end' }, { value: 'qa', label: 'QA' }] },
  { name: 'regions', label: 'Regions', type: 'checkboxes', options: [{ value: 'emea', label: 'EMEA' }, { value: 'apac', label: 'APAC' }] },
  // Controls: no picker.
  { name: 'topic', label: 'Topic', type: 'tags', options: [{ value: 'billing', label: 'Billing' }] },
  { name: 'stage', label: 'Stage', type: 'select' },
  { name: 'title', label: 'Title', type: 'text' },
];

function Harness({ initial, onCount, disabled }: { initial: string; onCount?: (n: number) => void; disabled?: boolean }) {
  const [v, setV] = React.useState(initial);
  return (
    <div>
      <ConditionBuilder label="Condition" value={v} onCommit={setV} fields={FIELDS} onBlockingIssuesChange={onCount} disabled={disabled} />
      <pre data-testid="committed">{v}</pre>
    </div>
  );
}

const committed = () => screen.getByTestId('committed').textContent ?? '';
const comboboxes = (c: HTMLElement) => Array.from(c.querySelectorAll('[role="combobox"]')) as HTMLElement[];
const valuePicker = (c: HTMLElement) => c.querySelector('[data-testid="condition-option-value"]') as HTMLElement | null;
const warning = (c: HTMLElement) => c.querySelector('[data-testid="condition-option-literal-warning"]');
const rawEditor = (c: HTMLElement) => c.querySelector('textarea');

/** Add a row and pick `field` as its subject (one row: subject, operator, value). */
async function addRowOn(c: HTMLElement, field: CatalogRow) {
  fireEvent.click(screen.getByText('Add condition'));
  await userEvent.click(comboboxes(c)[0]);
  await userEvent.click(await screen.findByRole('option', { name: `${field.label} record.${field.name}` }));
}

async function pickValue(c: HTMLElement, optionName: string) {
  await userEvent.click(valuePicker(c)!);
  await userEvent.click(await screen.findByRole('option', { name: optionName }));
}

const evaluate = (cel: string, record: Record<string, unknown>) => {
  const r = celEngine.evaluate({ dialect: 'cel', source: cel }, { record });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};

describe('a choice subject’s value cell lists its options by label and stores the value', () => {
  it('the card’s repro: picking 紧急 writes `jinji`, and the condition matches the row that holds it', async () => {
    const { container } = render(<Harness initial="" />);
    await addRowOn(container, URGENCY);
    expect(valuePicker(container), 'a select field with options draws the option picker').not.toBeNull();
    expect(container.querySelector('input'), 'no free text box beside it').toBeNull();

    await userEvent.click(valuePicker(container)!);
    const offered = (await screen.findAllByRole('option')).map((o) => o.textContent);
    // The label leads, the stored code beside it.
    expect(offered).toEqual(['高gao', '紧急jinji']);
    await userEvent.click(screen.getByRole('option', { name: '紧急 jinji' }));

    const cel = committed();
    expect(cel).toBe("record.jinji_chengdu == 'jinji'");
    expect(evaluate(cel, { jinji_chengdu: 'jinji' })).toBe(true);
    expect(evaluate(cel, { jinji_chengdu: 'gao' })).toBe(false);
    expect(warning(container)).toBeNull();
  });

  it('INSTRUMENT CONTROL — the label this replaces matches no row that holds the value', () => {
    expect(evaluate("record.jinji_chengdu == '紧急'", { jinji_chengdu: 'jinji' })).toBe(false);
  });

  it('radio: the same picker, the value stored', async () => {
    const { container } = render(<Harness initial="" />);
    await addRowOn(container, FIELDS[1]);
    await pickValue(container, 'Web form web');
    expect(committed()).toBe("record.channel == 'web'");
  });

  it.each([FIELDS[2], FIELDS[3]])('$type: `contains` picks one option, written as membership of its value', async (field) => {
    const { container } = render(<Harness initial="" />);
    await addRowOn(container, field);
    const [first] = field.options!;
    await pickValue(container, `${first.label} ${first.value}`);
    const s = `record.${field.name}`;
    const cel = committed();
    expect(cel).toBe(`has(${s}) && ${s} != null && '${first.value}' in ${s}`);
    expect(evaluate(cel, { [field.name]: [first.value] })).toBe(true);
    expect(evaluate(cel, { [field.name]: [first.label] })).toBe(false);
  });

  it.each([
    ['tags (free-form values)', FIELDS[4]],
    ['a select whose catalog row carries no options', FIELDS[5]],
    ['a text field', FIELDS[6]],
  ])('CONTROL — %s keeps the free text box', async (_name, field) => {
    const { container } = render(<Harness initial="" />);
    await addRowOn(container, field);
    expect(valuePicker(container)).toBeNull();
    expect(container.querySelector('input')).not.toBeNull();
  });
});

describe('a literal that is not one of the field’s option values is warned under the row', () => {
  it('a stored label literal still opens as a row, shows itself in the picker, and is warned with the value it names', () => {
    const stored = "record.jinji_chengdu == '紧急'";
    const { container } = render(<Harness initial={stored} />);
    expect(rawEditor(container), 'it opened in the raw editor').toBeNull();
    expect(valuePicker(container)!.textContent).toBe('紧急');
    const w = warning(container);
    expect(w, 'expected the option-literal warning').not.toBeNull();
    expect(w!.textContent).toContain('"jinji"');
    expect(w!.textContent).toContain('"紧急"');
    // Loading it writes nothing.
    expect(committed()).toBe(stored);
  });

  it('“Use jinji” swaps the label for its value and the warning goes', () => {
    const { container } = render(<Harness initial="record.jinji_chengdu == '紧急'" />);
    fireEvent.click(screen.getByRole('button', { name: 'Use jinji' }));
    expect(committed()).toBe("record.jinji_chengdu == 'jinji'");
    expect(warning(container)).toBeNull();
  });

  it('a literal that is neither a value nor a label gets the plain statement, and no swap', () => {
    const { container } = render(<Harness initial="record.jinji_chengdu != 'urgent'" />);
    const w = warning(container);
    expect(w!.textContent).toContain('"urgent" is not one of this field\'s option values');
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
  });

  it('a label on a list subject’s membership is warned too', () => {
    const { container } = render(
      <Harness initial="has(record.labels) && record.labels != null && 'Front end' in record.labels" />,
    );
    expect(rawEditor(container)).toBeNull();
    expect(warning(container)!.textContent).toContain('"frontend"');
  });

  it('a value typed on a text field, then moved onto a choice field, is warned there', async () => {
    const { container } = render(<Harness initial="" />);
    await addRowOn(container, FIELDS[6]);
    fireEvent.change(container.querySelector('input')!, { target: { value: '高' } });
    expect(warning(container)).toBeNull();
    await userEvent.click(comboboxes(container)[0]);
    await userEvent.click(await screen.findByRole('option', { name: '紧急程度 record.jinji_chengdu' }));
    expect(committed()).toBe("record.jinji_chengdu == '高'");
    expect(warning(container)!.textContent).toContain('"gao"');
  });

  it('the warning is advisory: it never counts as a blocking issue', () => {
    const counts: number[] = [];
    render(<Harness initial="record.jinji_chengdu == '紧急'" onCount={(n) => counts.push(n)} />);
    expect(counts.every((n) => n === 0)).toBe(true);
  });

  it('a disabled builder still shows the warning, and offers no swap', () => {
    const { container } = render(<Harness initial="record.jinji_chengdu == '紧急'" disabled />);
    expect(warning(container)).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Use jinji' })).toBeNull();
  });

  it.each([
    ['an option value', "record.jinji_chengdu == 'jinji'"],
    ['a comparison with null', 'record.jinji_chengdu == null'],
    ['a reference to another field', 'record.jinji_chengdu == record.stage'],
    ['an ordering operator', "record.jinji_chengdu != null && record.jinji_chengdu > 'a'"],
    ['a tags field’s free-form value', "has(record.topic) && record.topic != null && 'refunds' in record.topic"],
  ])('CONTROL — %s is not warned', (_name, stored) => {
    const { container } = render(<Harness initial={stored} />);
    expect(rawEditor(container), 'it opened in the raw editor').toBeNull();
    expect(warning(container)).toBeNull();
  });
});

/**
 * objectstack#39456 — an option value is the string the field stores, whatever
 * it is spelled like. The spec's option-value pattern accepts `true`, `null`,
 * `123` and a dotted `user.x`; written bare, the first three compiled to a
 * bool, null and a number and the last to a field reference, so the condition
 * never matched the record holding that option.
 */
const LOOKALIKE: CatalogRow = {
  name: 'answer',
  label: 'Answer',
  type: 'select',
  options: [
    { value: 'true', label: 'Yes' },
    { value: 'null', label: 'None' },
    { value: '123', label: 'Code' },
    { value: 'user.x', label: 'Dotted' },
    { value: 'plain', label: 'Plain' },
  ],
};

function LookalikeHarness({ initial }: { initial: string }) {
  const [v, setV] = React.useState(initial);
  return (
    <div>
      <ConditionBuilder label="Condition" value={v} onCommit={setV} fields={[LOOKALIKE]} />
      <pre data-testid="committed">{v}</pre>
    </div>
  );
}

describe('an option value spelled like a bool, null, a number or a path is written as a string (objectstack#39456)', () => {
  it.each(LOOKALIKE.options!.map((o) => [o.value, o.label] as const))(
    'picking `%s` writes a quoted literal, and the condition matches the row that holds it',
    async (value, label) => {
      const { container } = render(<LookalikeHarness initial="" />);
      await addRowOn(container, LOOKALIKE);
      await pickValue(container, `${label} ${value}`);
      const cel = committed();
      expect(cel).toBe(`record.answer == '${value}'`);
      expect(evaluate(cel, { answer: value })).toBe(true);
      expect(evaluate(cel, { answer: 'other' })).toBe(false);
    },
  );

  it('INSTRUMENT CONTROL — the bare spellings the builder used to write match no row holding the option', () => {
    expect(evaluate('record.answer == true', { answer: 'true' })).toBe(false);
    expect(evaluate('record.answer == null', { answer: 'null' })).toBe(false);
    expect(evaluate('record.answer == 123', { answer: '123' })).toBe(false);
  });

  it.each(["record.answer == 'true'", "record.answer != 'null'", "record.answer == 'user.x'"])(
    'a stored `%s` opens as a row and loading it writes nothing',
    (stored) => {
      const { container } = render(<LookalikeHarness initial={stored} />);
      expect(rawEditor(container), 'it opened in the raw editor').toBeNull();
      expect(committed()).toBe(stored);
    },
  );

  it.each([
    ['a comparison with null', 'record.answer == null'],
    ['a reference to a field', 'record.answer == user.id'],
  ])('CONTROL — %s, which is no option value, still reads bare', (_name, stored) => {
    const { container } = render(<LookalikeHarness initial={stored} />);
    expect(rawEditor(container), 'it opened in the raw editor').toBeNull();
    expect(committed()).toBe(stored);
  });
});
