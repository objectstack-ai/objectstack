/**
 * `grid.range.*` is the lazy `@object-ui/i18n/namespaces/grid-range` namespace
 * (objectstack#45404). A list whose cells can be selected fetches it when it
 * mounts and waits for nothing: until it is resident, a sentence is the grid's
 * English default, plural row included, and never a raw key.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

const zhChunk = vi.hoisted(() => {
  let release = () => {};
  const arrived = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { arrived, release: () => release() };
});

// The Chinese catalogue's chunk, on its way until the case releases it.
vi.mock('@object-ui/i18n/namespaces/grid-range/zh-Hans', async (importOriginal) => {
  await zhChunk.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});

import { I18nProvider } from '@object-ui/i18n';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import zhHans from '@object-ui/i18n/locales/zh-Hans';
import { isGridRangeCatalogueLoaded, loadGridRangeCatalogue } from '@object-ui/i18n/namespaces/grid-range';
import { useGridRangeSave } from '../objectGridRangeSave';
import { GRID_DEFAULT_TRANSLATIONS, useGridRangeTranslation } from '../objectGridTranslations';

registerBuiltInLocale('zh-Hans', zhHans);
afterEach(cleanup);

function RangeWords() {
  const { t } = useGridRangeTranslation();
  const { renderDialog } = useGridRangeSave();
  return (
    <>
      <p data-testid="one">{t('grid.range.changed', { count: 1 })}</p>
      <p data-testid="many">{t('grid.range.changed', { count: 3 })}</p>
      <p data-testid="column">{t('grid.range.readOnlyColumns', { fields: 'Owner' })}</p>
      {renderDialog()}
    </>
  );
}

const said = () => ['one', 'many', 'column'].map((id) => screen.getByTestId(id).textContent);

describe('grid.range.* in a list', () => {
  it('is English until its catalogue lands, then the language of the page', async () => {
    const list = () => (
      <I18nProvider config={{ defaultLanguage: 'zh-Hans', detectBrowserLanguage: false }} persistLanguage={false}>
        <RangeWords />
      </I18nProvider>
    );
    const { rerender } = render(list());
    expect(isGridRangeCatalogueLoaded('zh-Hans')).toBe(false);
    expect(said()).toEqual(['1 record changed', '3 records changed', 'Read-only columns, skipped: Owner']);

    await act(async () => {
      zhChunk.release();
    });
    await waitFor(() => expect(isGridRangeCatalogueLoaded('zh-Hans')).toBe(true));
    // A sentence is read when it is said, so the next one is in the page's language.
    rerender(list());
    await waitFor(() => expect(said()).toEqual(['已改 1 条记录', '已改 3 条记录', '只读列，没有改动：Owner']));
  });

  it('holds the same English as the defaults', async () => {
    const en = (await loadGridRangeCatalogue('en')) as { grid: { range: Record<string, string> } };
    const rows = Object.entries(GRID_DEFAULT_TRANSLATIONS).filter(([key]) => key.startsWith('grid.range.'));
    expect(Object.fromEntries(rows.map(([key, text]) => [key.slice('grid.range.'.length), text]))).toEqual(en.grid.range);
  });
});
