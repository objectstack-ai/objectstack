// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39405 — the Studio Rules tab hands the condition builder each
 * field's declared options, so a rule's condition on a choice field picks its
 * value from them and stores the value.
 *
 * The measured failure: an admin wrote "紧急程度 equals 紧急" on a single-choice
 * field whose options are 高 (`gao`) and 紧急 (`jinji`). The value cell was a
 * text box, so the condition saved as `record.jinji_chengdu == '紧急'`, the
 * row held `jinji`, and the rule never fired. The builder draws an option
 * picker only for a field whose catalog row carries `options`, and this panel
 * built its catalog without them.
 *
 * Each verdict is read off what the panel WRITES through `onPatch` and
 * evaluated with `@objectstack/formula`'s `ExpressionEngine.evaluate`, called
 * with `{ record, previous }` as objectql's `checkPredicate` calls it.
 */

// The builder reaches a dynamic `import()` of each module below: its first load
// is paid here, at collection, never inside a case's clocked window
// (`check:test-source-alias`).
import '@objectstack/lint';
import '@object-ui/core';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ExpressionEngine } from '@objectstack/formula';

import { ObjectValidationsPanel } from './ObjectValidationsPanel';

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

/** The card's object, as its draft declares it: option values derived from the labels in pinyin. */
function draftWith(condition: string) {
  return {
    name: 'repair_ticket',
    label: 'Repair ticket',
    fields: {
      jinji_chengdu: {
        type: 'radio',
        label: '紧急程度',
        options: [{ value: 'gao', label: '高' }, { value: 'jinji', label: '紧急' }],
      },
      title: { type: 'text', label: 'Title' },
    },
    validations: [
      { type: 'script', name: 'urgent_needs_title', message: 'An urgent ticket needs a title', condition, severity: 'error' },
    ],
  };
}

/** Evaluate `source` exactly as objectql's validation-rule evaluator does. */
function evaluate(source: string, record: Record<string, unknown>): unknown {
  const res = ExpressionEngine.evaluate<boolean>({ dialect: 'cel', source }, { record, previous: undefined });
  if (!res.ok) throw new Error(String(res.error?.message ?? res.error));
  return res.value;
}

/** The guard the panel last wrote for the one rule. */
function writtenCondition(onPatch: ReturnType<typeof vi.fn>): unknown {
  const patch = onPatch.mock.calls.at(-1)?.[0] as { validations: Array<{ condition?: unknown }> };
  return patch.validations[0].condition;
}

const picker = () => document.querySelector('[data-testid="condition-option-value"]') as HTMLElement | null;
const warning = () => document.querySelector('[data-testid="condition-option-literal-warning"]');

describe('the Rules tab hands the condition builder each field’s options (objectstack#39405)', () => {
  it('a radio field’s value is picked from its options: 紧急 is written as `jinji`, and the rule fires on the row that holds it', async () => {
    const onPatch = vi.fn();
    render(<ObjectValidationsPanel draft={draftWith("record.jinji_chengdu == 'gao'")} onPatch={onPatch} />);
    expect(picker(), 'expected the option picker in the rule’s condition row').not.toBeNull();
    expect(picker()).toHaveTextContent('高');

    await userEvent.click(picker()!);
    await userEvent.click(await screen.findByRole('option', { name: '紧急 jinji' }));

    const cel = writtenCondition(onPatch) as string;
    expect(cel).toBe("record.jinji_chengdu == 'jinji'");
    expect(evaluate(cel, { jinji_chengdu: 'jinji' })).toBe(true);
    expect(evaluate(cel, { jinji_chengdu: 'gao' })).toBe(false);
  });

  it('the card’s stored rule (label literal) opens as a row, warned with the value it names, and is not rewritten', () => {
    const onPatch = vi.fn();
    render(<ObjectValidationsPanel draft={draftWith("record.jinji_chengdu == '紧急'")} onPatch={onPatch} />);
    expect(picker()).toHaveTextContent('紧急');
    expect(warning()).toHaveTextContent('"jinji"');
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('CONTROL — a text field keeps the free text box', () => {
    render(<ObjectValidationsPanel draft={draftWith("record.title == 'x'")} onPatch={vi.fn()} />);
    expect(picker()).toBeNull();
    expect(warning()).toBeNull();
  });
});
