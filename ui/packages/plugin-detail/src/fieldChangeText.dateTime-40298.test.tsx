/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A change to a `date` or `datetime` field reads as the record page reads that
 * field (objectstack#40298): the shared change wording draws each side through
 * the record page's own date and datetime cells' faces, in the display locale.
 * Before, it drew the served text, so the workbench home feed, the record
 * page's activity tab and a field's change-history card all showed
 * `2026-12-08T02:44:57.206Z` where the record page showed the local
 * date and time.
 *
 * The expectation is the record page's own cell, rendered in the same session
 * (`DateCellRenderer` with the record section's `alwaysShowYear` and
 * `absoluteDate`, `DateTimeCellRenderer`), so this pins "reads as the record
 * page reads" and not one spelling of a date. The sides come through the real
 * `activityFieldChangesOf`, as plugin-audit serves them (`{ text }`).
 *
 * Direction, written before the run: on the base the datetime and date cells
 * go RED (the served ISO text comes back); the text-field CONTROL, the empty
 * side and the unparseable date stay GREEN.
 */

import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, renderHook } from '@testing-library/react';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { DateCellRenderer, DateTimeCellRenderer } from '@object-ui/fields';
import { useFieldChangeWording } from './fieldChangeText';
import { activityFieldChangesOf } from './renderers/recordActivityFeed';

afterEach(() => cleanup());

const OBJECT = 'sys_task';

const objectSchema = {
  name: OBJECT,
  fields: {
    completed_at: { type: 'datetime', label: 'Completed at' },
    due_date: { type: 'date', label: 'Due date' },
    subject: { type: 'text', label: 'Subject' },
  },
};

function session(locale: string) {
  return function Session({ children }: { children: React.ReactNode }) {
    return (
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <LocalizationProvider value={{ locale }}>{children}</LocalizationProvider>
      </I18nProvider>
    );
  };
}

/** One served change, read by the real reader of a `sys_activity` row. */
function servedChange(field: string, from: string, to: string) {
  const changes = activityFieldChangesOf({
    id: `act-${field}`,
    type: 'updated',
    metadata: JSON.stringify({
      summary_message: { key: 'fieldChanges', object: OBJECT, changes: [{ field, from: { text: from }, to: { text: to } }] },
    }),
  } as never);
  if (!changes) throw new Error('the served change did not read');
  return changes[0];
}

function sides(locale: string, change: ReturnType<typeof servedChange>) {
  const { result } = renderHook(() => useFieldChangeWording(OBJECT, objectSchema), { wrapper: session(locale) });
  return { old: result.current.changeSideText(change, 'old'), new: result.current.changeSideText(change, 'new') };
}

/** What the record page's section row shows for the value, in the same session. */
function recordPageText(locale: string, field: keyof typeof objectSchema.fields, value: string): string {
  const def = { name: field, ...objectSchema.fields[field] };
  const Session = session(locale);
  const cell =
    def.type === 'date' ? (
      <DateCellRenderer value={value} field={def as never} alwaysShowYear absoluteDate />
    ) : (
      <DateTimeCellRenderer value={value} field={def as never} alwaysShowYear />
    );
  const { container, unmount } = render(<Session>{cell}</Session>);
  const text = container.textContent ?? '';
  unmount();
  return text;
}

describe('a date or datetime change reads as the record page reads the field (objectstack#40298)', () => {
  for (const locale of ['zh-CN', 'en-US']) {
    it(`a datetime side is the record page's datetime face, in ${locale}`, () => {
      const read = sides(locale, servedChange('completed_at', '2026-11-30T09:15:00.000Z', '2026-12-08T02:44:57.206Z'));
      expect(read.new).toBe(recordPageText(locale, 'completed_at', '2026-12-08T02:44:57.206Z'));
      expect(read.old).toBe(recordPageText(locale, 'completed_at', '2026-11-30T09:15:00.000Z'));
      expect(read.new).not.toContain('T02:44');
    });

    it(`a date side is the record page's date face, in ${locale}`, () => {
      const read = sides(locale, servedChange('due_date', '2026-03-04', '2026-12-08'));
      expect(read.new).toBe(recordPageText(locale, 'due_date', '2026-12-08'));
      expect(read.old).toBe(recordPageText(locale, 'due_date', '2026-03-04'));
      expect(read.new).not.toBe('2026-12-08');
    });
  }

  it('an empty side stays empty, so the line draws the pack word for empty', () => {
    const read = sides('zh-CN', servedChange('completed_at', '∅', '2026-12-08T02:44:57.206Z'));
    expect(read.old).toBeNull();
  });

  it('a date side that does not parse keeps its served text', () => {
    const read = sides('en-US', servedChange('due_date', 'next week', '2026-12-08'));
    expect(read.old).toBe('next week');
  });

  // The record page's audit history hands sides it already wrote for the
  // reader (`formatAuditValue`). Re-read through `Date`, `4.3.2020` (4 March
  // in de-CH) would become 3 April.
  for (const [locale, from, to] of [
    ['de-CH', '3.3.2020', '4.3.2020'],
    ['en-US', '3/3/2020', '3/4/2020'],
  ] as const) {
    it(`a side its caller already wrote for the reader stays as written, in ${locale}`, () => {
      const change = {
        field: 'due_date',
        fieldLabel: 'Due date',
        oldValue: from,
        newValue: to,
        oldDisplayValue: from,
        newDisplayValue: to,
      };
      expect(sides(locale, change)).toEqual({ old: from, new: to });
    });
  }

  it('CONTROL: a text field holding an ISO-looking string keeps it verbatim', () => {
    const read = sides('zh-CN', servedChange('subject', 'draft', '2026-12-08T02:44:57.206Z'));
    expect(read.new).toBe('2026-12-08T02:44:57.206Z');
  });
});
