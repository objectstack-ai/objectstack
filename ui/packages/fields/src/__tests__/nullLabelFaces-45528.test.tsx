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
 * column) keeps the dash, and `0` is a value. A reference (objectstack#48380)
 * also reads it on a stored empty list, and never on an id: a target the
 * reader may not read keeps its id, and that record has somebody.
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
import { LookupField } from '../widgets/LookupField';
import { UserField } from '../widgets/UserField';

afterEach(cleanup);

const WIDGETS: Record<string, React.ComponentType<any>> = {
  number: NumberField,
  currency: CurrencyField,
  percent: PercentField,
  formula: FormulaField,
  summary: SummaryField,
  lookup: LookupField,
  master_detail: LookupField,
  tree: LookupField,
  user: UserField,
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

/** The reference types (objectstack#48380): one cell face and one widget between them. */
const REFERENCES: Array<[string, Record<string, unknown>]> = [
  ['lookup', { reference: 'account' }],
  ['master_detail', { reference: 'account' }],
  ['tree', { reference: 'account' }],
  ['user', {}],
];

function draw(face: 'cell' | 'form', type: string, extra: Record<string, unknown>, value: unknown) {
  const field = { name: 'limit', type, ...extra } as any;
  const Face: React.ComponentType<any> = face === 'cell' ? getCellRenderer(type) : WIDGETS[type];
  const { container } = render(<Face value={value} field={field} readonly onChange={() => {}} />);
  return container.querySelector('[data-slot="empty-value"]') as HTMLElement | null;
}

describe.each(['cell', 'form'] as const)('the %s face of an empty value (objectstack#45528)', (face) => {
  it.each([...CASES, ...REFERENCES])('%s %o: `null` reads the word, as its own accessible name', (type, extra) => {
    const span = draw(face, type, { ...extra, nullLabel: '不限' }, null);
    expect(span).toHaveTextContent(/^不限$/);
    expect(span).not.toHaveAttribute('aria-label');
  });

  it.each([...CASES, ...REFERENCES])('%s %o: an absent value keeps the dash', (type, extra) => {
    const span = draw(face, type, { ...extra, nullLabel: '不限' }, undefined);
    expect(span).toHaveTextContent(/^—$/);
    expect(span).toHaveAttribute('aria-label', 'No value');
  });

  it.each([...CASES, ...REFERENCES])('%s %o: with no word declared, `null` keeps the dash', (type, extra) => {
    expect(draw(face, type, extra, null)).toHaveTextContent(/^—$/);
  });

  it.each(CASES)('%s %o: zero is a value', (type, extra) => {
    expect(draw(face, type, { ...extra, nullLabel: '不限' }, 0)).toBeNull();
  });

  it.each(REFERENCES)('%s %o: an empty list of a multi-value field reads the word', (type, extra) => {
    expect(draw(face, type, { ...extra, multiple: true, nullLabel: '无人' }, [])).toHaveTextContent(/^无人$/);
  });

  it.each(REFERENCES)('%s %o: an id nobody could resolve is not empty', (type, extra) => {
    const field = { name: 'owner_id', type, ...extra, nullLabel: '无人' } as any;
    const Face: React.ComponentType<any> = face === 'cell' ? getCellRenderer(type) : WIDGETS[type];
    const { container } = render(<Face value="u_hidden" field={field} readonly onChange={() => {}} />);
    expect(container.textContent).not.toBe('');
    expect(container).not.toHaveTextContent('无人');
  });
});
