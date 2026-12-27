/**
 * The page direction follows the LANGUAGE of a tag that also names a region
 * (objectstack#43850).
 *
 * A workspace or a profile answers `ar-SA`, and the console boots in that tag
 * as stated. The texts came from the `ar` pack, but the page was laid out left
 * to right because the whole tag was compared with `ar`.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import React from 'react';
import { I18nProvider, useObjectTranslation, LOCALE_SEED_STORAGE_KEY } from '../provider';
import ar from '../locales/ar';

function mount() {
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(I18nProvider, { config: { defaultLanguage: 'en' }, children });
  return renderHook(() => useObjectTranslation(), { wrapper });
}

beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(window.navigator, 'language', { value: 'en-US', configurable: true });
});

afterEach(() => {
  document.documentElement.removeAttribute('dir');
  document.documentElement.lang = 'en';
});

describe('document direction for a tag with a region', () => {
  it('boots right to left, in Arabic, from a workspace locale of ar-SA', async () => {
    window.localStorage.setItem(LOCALE_SEED_STORAGE_KEY, 'ar-SA');
    const { result } = mount();

    expect(document.documentElement.lang).toBe('ar-SA');
    expect(document.documentElement.dir).toBe('rtl');
    expect(result.current.direction).toBe('rtl');
    await waitFor(() => expect(result.current.t('common.save')).toBe(ar.common.save));
  });

  it('turns the page when the language changes to ar-SA and back to en-US', async () => {
    const { result } = mount();
    expect(document.documentElement.dir).toBe('ltr');

    await act(async () => {
      await result.current.changeLanguage('ar-SA');
    });
    expect(document.documentElement.dir).toBe('rtl');
    expect(result.current.direction).toBe('rtl');

    await act(async () => {
      await result.current.changeLanguage('en-US');
    });
    expect(document.documentElement.dir).toBe('ltr');
    expect(result.current.direction).toBe('ltr');
  });
});
