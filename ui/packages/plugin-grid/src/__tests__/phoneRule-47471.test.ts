/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** objectstack#47471 — a wrong phone number in a grid is refused before the write. */
import { describe, it, expect } from 'vitest';
import { inlineEditRuleRefusals } from '../objectGridInlineRules';
import { cellValueRefusal } from '../objectGridCellFacts';

const FIELDS = { tel: { type: 'phone', label: 'Tel' } };
const t = (key: string) => key;

describe('a phone number typed in a grid', () => {
  it('is refused with the phone sentence, in a row save and in a cell', () => {
    expect(inlineEditRuleRefusals({ tel: 'abc' }, FIELDS, (f) => f, t)).toEqual([
      { field: 'tel', code: 'pattern', message: 'validation.phone' },
    ]);
    expect(cellValueRefusal(FIELDS.tel, 'tel', 'abc', t)).toBe('validation.phone');
  });

  it('is let through in the shape the server accepts', () => {
    expect(inlineEditRuleRefusals({ tel: '12345' }, FIELDS, (f) => f, t)).toEqual([]);
    expect(cellValueRefusal(FIELDS.tel, 'tel', '12345', t)).toBeNull();
  });
});
