/**
 * A change line names several options and money as the record page draws them
 * (objectstack#46632). plugin-audit serves both sides as the stored value:
 * `red,blue`, `1234.5`.
 */
import * as React from 'react';
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { useFieldChangeWording } from './fieldChangeText';

const options = [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Deep blue' }];
const schema = {
  fields: {
    tags: { type: 'multiselect', options },
    picks: { type: 'select', multiple: true, options },
    one: { type: 'select', options },
    total: { type: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } },
    yen: { type: 'currency', currency: 'JPY' },
    budget: { type: 'currency' },
    mixed: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'code' } },
    note: { type: 'text' },
  },
};

function side(field: string, served: string, currency?: string): string | null {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ locale: 'en-US', ...(currency ? { currency } : {}) }}>{children}</LocalizationProvider>
    </I18nProvider>
  );
  const { result } = renderHook(() => useFieldChangeWording('task', schema), { wrapper });
  return result.current.changeSideText({ field, oldValue: null, newValue: served, newDisplayValue: served } as never, 'new');
}

describe('a stored value in a change line (objectstack#46632)', () => {
  it.each(['tags', 'picks'])('names every option of %s', (field) => {
    expect(side(field, 'red,blue')).toBe('Red, Deep blue');
    expect(side(field, 'blue')).toBe('Deep blue');
  });

  it('leaves a side as served when a part is no declared option', () => {
    expect(side('tags', 'red,gone')).toBe('red,gone');
    expect(side('tags', 'Red, Deep blue')).toBe('Red, Deep blue');
    expect(side('one', 'red,blue')).toBe('red,blue');
  });

  it('draws money in its currency, at the currency\'s own decimals', () => {
    expect(side('total', '1234.5')).toBe('$1,234.50');
    expect(side('yen', '-1234')).toBe('-¥1,234');
    expect(side('budget', '1234.5', 'EUR')).toBe('€1,234.50');
  });

  it('names no currency it does not know, and rounds nothing then', () => {
    expect(side('budget', '1234.5')).toBe('1,234.50');
    expect(side('mixed', '1.234', 'EUR')).toBe('1.234');
  });

  it('leaves money already written for the reader, and a number in a text, alone', () => {
    expect(side('total', '1.234,50 €')).toBe('1.234,50 €');
    expect(side('note', '1234.5')).toBe('1234.5');
  });
});
