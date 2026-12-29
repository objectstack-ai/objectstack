/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The line `Label: old → new` in a right-to-left language (objectstack#44676).
 * It is one text, so no class can turn its arrow: the arrow is written pointing
 * left, and each side is isolated. Without that, two sides in Latin letters
 * read as one left-to-right run and the arrow points at the old value.
 */

import * as React from 'react';
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { useFieldChangeWording } from './fieldChangeText';

const schema = { fields: { subject: { type: 'text', label: 'Subject' } } };

function line(language: string, change: { oldValue: unknown; newValue: unknown }): string {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      {children}
    </I18nProvider>
  );
  const { result } = renderHook(() => useFieldChangeWording('task', schema), { wrapper });
  return result.current.changeLineText({ field: 'subject', ...change } as never);
}

describe('a changed field in one line (objectstack#44676)', () => {
  it('left to right: the text stays as it was', () => {
    expect(line('en', { oldValue: 'Draft', newValue: 'Sent' })).toMatch(/ Draft → Sent$/);
  });

  it('right to left: the arrow points on, and each side is isolated', () => {
    expect(line('ar', { oldValue: 'Draft', newValue: 'Sent' })).toMatch(/ \u2068Draft\u2069 ← \u2068Sent\u2069$/);
  });

  it('right to left, an empty side is isolated as well', () => {
    expect(line('ar', { oldValue: null, newValue: 'Sent' })).toMatch(/ \u2068[^\u2068\u2069]+\u2069 ← \u2068Sent\u2069$/);
  });
});
