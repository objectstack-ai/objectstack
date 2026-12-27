// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — a boolean condition's chip says Yes or No only for a
 * value the server reads as one.
 *
 * `done = "maybe"` is refused, and its chip read `No`: every value that was
 * not `true` did. The words are reconciled here with the server's own door
 * (`booleanComparandDoorVerdict`), so a spelling it starts or stops accepting
 * turns this red.
 */

import { describe, it, expect } from 'vitest';
import { booleanComparandDoorVerdict } from '@objectstack/spec/data';
import { describeConditionValue } from '../ListConditionControls';
import { LIST_CONDITION_DEFAULT_TRANSLATIONS } from '../conditionTranslations';
import type { ConditionField } from '../conditionModel';

const DONE: ConditionField = { value: 'done', label: 'Done', type: 'boolean' };
const t = ((key: string) => LIST_CONDITION_DEFAULT_TRANSLATIONS[key] ?? key) as never;
const chip = (value: unknown, operator = 'equals') =>
  describeConditionValue(DONE, operator, value, t, undefined, 'en-US');

describe('a boolean condition\'s chip (objectstack#42846)', () => {
  it.each([true, false, 'true', 'false', 1, 0, '1', '0', 'maybe', 'yes', 'no', 'TRUE', 2, 'on'])(
    '%j reads as the server reads it, or as it was written',
    (value) => {
      const door = booleanComparandDoorVerdict({ type: 'boolean' }, value);
      const read = typeof value === 'boolean' ? value : door.verdict === 'narrows' ? door.value : undefined;
      expect(chip(value)).toBe(read === undefined ? String(value) : read ? 'Yes' : 'No');
    },
  );

  it('the reported filter: a refused value is shown as written', () => {
    expect(chip('maybe')).toBe('maybe');
  });

  it('a list names each value on its own', () => {
    expect(chip([true, 'maybe'], 'in')).toBe('Yes, maybe');
  });
});
