import { describe, expect, it } from 'vitest';
import { BUILTIN_VALIDATION_MESSAGES, interpolateValidationMessage } from '@objectstack/spec/system';
import { inSheetRows, sheetRowNumber } from './importSheetRows';

describe('sheetRowNumber (objectstack#47114)', () => {
  it('reads the number the file gives the row, blank rows counted', () => {
    expect([0, 1].map((i) => sheetRowNumber([2, 5], i))).toEqual([2, 5]);
  });

  it('counts the header for a row the file does not have', () => {
    expect(sheetRowNumber([], 0)).toBe(2);
  });
});

describe('inSheetRows (objectstack#47114)', () => {
  const sheetRow = (rowIdx: number) => [2, 3, 7][rowIdx] ?? rowIdx + 2;
  /** Labels with numbers in them, which are never taken for rows. */
  const labels = { label: '1, 2 (Rows 1)', object: 'Order 1' };

  // Every sentence of the server that names rows, in every language it has.
  const naming = Object.entries(BUILTIN_VALIDATION_MESSAGES).flatMap(([locale, messages]) => (
    Object.entries(messages)
      .filter(([, template]) => template.includes('{{rows}}'))
      .map(([key, template]) => ({ name: `${locale} ${key}`, template }))
  ));

  it('has sentences to check', () => {
    expect(naming.length).toBeGreaterThan(0);
  });

  it.each(naming)('$name', ({ name, template }) => {
    const say = (rows: string) => interpolateValidationMessage(template, { ...labels, rows });
    expect(inSheetRows(say('1'), sheetRow)).toBe(say('2'));
    expect(inSheetRows(say('1, 3'), sheetRow)).toBe(say('2, 7'));
    // A document's list of rows is cut after a few of them.
    if (/refused|split/.test(name)) expect(inSheetRows(say('1, 3, …'), sheetRow)).toBe(say('2, 7, …'));
  });

  it("leaves every other sentence alone, an app's own numbers included", () => {
    for (const text of ['Quantity must be one of 1, 2, 5', 'Rows 1, 2 are reserved', '第 1 行不能为空']) {
      expect(inSheetRows(text, sheetRow)).toBe(text);
    }
  });
});
