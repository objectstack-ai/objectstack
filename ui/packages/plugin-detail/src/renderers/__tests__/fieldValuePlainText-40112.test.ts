/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The plain-text face of a rich-content change side (objectstack#40112). The
 * readings and their unit tests live in `@objectstack/spec/data`
 * (`field-plain-text.test.ts`, objectstack#40138); what stays here is what only
 * objectui can hold: the type table equals the field read face's, type for
 * type, and the change line's import path still answers.
 */

import { describe, expect, it } from 'vitest';
import { HtmlCellRenderer, MarkdownCellRenderer, RICH_TEXT_FIELD_TYPES, getCellRenderer } from '@object-ui/fields';
import { PLAIN_TEXT_READING_OF_TYPE, fieldValuePlainText } from '../fieldValuePlainText';

describe('fieldValuePlainText: which reading a field type takes (objectstack#40112)', () => {
  it('a richtext side as the toolbar editor stores it reads as its words, line breaks kept', () => {
    const stored = '<p>回电要点：<strong>报价</strong></p><ul><li><p>确认交期</p></li></ul>';
    expect(fieldValuePlainText(stored, 'richtext')).toBe('回电要点：报价\n• 确认交期');
  });

  it("the table is the field read face's: the same three types, each through the same pipeline", () => {
    expect(Object.keys(PLAIN_TEXT_READING_OF_TYPE).sort()).toEqual([...RICH_TEXT_FIELD_TYPES].sort());
    for (const type of RICH_TEXT_FIELD_TYPES) {
      const face = getCellRenderer(type);
      const pipeline = face === MarkdownCellRenderer ? 'markdown' : face === HtmlCellRenderer ? 'html' : undefined;
      expect(PLAIN_TEXT_READING_OF_TYPE[type], type).toBe(pipeline);
    }
  });
});
