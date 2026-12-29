/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45528: a field's `nullLabel` is drawn where its value is `null`,
 * in the table cell and in the read-only form widget alike.
 *
 * Only `null` draws it. `undefined` (a create form, a row read without the
 * column) keeps the dash, and `0` is a value.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { getCellRenderer } from '../index';
import { NumberField } from '../widgets/NumberField';
import { CurrencyField } from '../widgets/CurrencyField';
import { PercentField } from '../widgets/PercentField';
import { FormulaField } from '../widgets/FormulaField';
import { SummaryField } from '../widgets/SummaryField';

afterEach(cleanup);

const WIDGETS: Record<string, React.ComponentType<any>> = {
  number: NumberField,
  currency: CurrencyField,
  percent: PercentField,
  formula: FormulaField,
  summary: SummaryField,
};

const CASES: Array<[string, Record<string, unknown>]> = [
  ['number', {}],
  ['currency', {}],
  ['percent', {}],
  ['formula', { returnType: 'currency' }],
  ['formula', { returnType: 'percent' }],
  ['formula', {}],
  ['summary', {}],
];

function draw(face: 'cell' | 'form', type: string, extra: Record<string, unknown>, value: unknown) {
  const field = { name: 'limit', type, ...extra } as any;
  const Face: React.ComponentType<any> = face === 'cell' ? getCellRenderer(type) : WIDGETS[type];
  const { container } = render(<Face value={value} field={field} readonly onChange={() => {}} />);
  return container.querySelector('[data-slot="empty-value"]') as HTMLElement | null;
}

describe.each(['cell', 'form'] as const)('the %s face of an empty value (objectstack#45528)', (face) => {
  it.each(CASES)('%s %o: `null` reads the word, as its own accessible name', (type, extra) => {
    const span = draw(face, type, { ...extra, nullLabel: '不限' }, null);
    expect(span).toHaveTextContent(/^不限$/);
    expect(span).not.toHaveAttribute('aria-label');
  });

  it.each(CASES)('%s %o: an absent value keeps the dash', (type, extra) => {
    const span = draw(face, type, { ...extra, nullLabel: '不限' }, undefined);
    expect(span).toHaveTextContent(/^—$/);
    expect(span).toHaveAttribute('aria-label', 'No value');
  });

  it.each(CASES)('%s %o: with no word declared, `null` keeps the dash', (type, extra) => {
    expect(draw(face, type, extra, null)).toHaveTextContent(/^—$/);
  });

  it.each(CASES)('%s %o: zero is a value', (type, extra) => {
    expect(draw(face, type, { ...extra, nullLabel: '不限' }, 0)).toBeNull();
  });
});
