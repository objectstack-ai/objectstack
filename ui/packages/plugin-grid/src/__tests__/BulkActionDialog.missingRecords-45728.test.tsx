/**
 * objectstack#45728 — an action over the whole selection, refused because one of
 * the selected records is gone, says how many are. The sentence lives in the
 * lazy `grid-range` namespace, not in the eager pack: the window fetches it when
 * it opens, whatever the list behind it has fetched. Said before the words have
 * landed, it is English, and turns to the language of the page once they have.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/** The catalogues' chunks, each on its way until a case releases it. */
const chunks = vi.hoisted(() => {
  const held = () => {
    let release = () => {};
    const arrived = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { arrived, release: () => release() };
  };
  return { 'zh-Hans': held(), de: held() };
});
vi.mock('@object-ui/i18n/namespaces/grid-range/zh-Hans', async (importOriginal) => {
  await chunks['zh-Hans'].arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});
vi.mock('@object-ui/i18n/namespaces/grid-range/de', async (importOriginal) => {
  await chunks.de.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});

import { I18nProvider } from '@object-ui/i18n';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import de from '@object-ui/i18n/locales/de';
import zhHans from '@object-ui/i18n/locales/zh-Hans';
import { isGridRangeCatalogueLoaded } from '@object-ui/i18n/namespaces/grid-range';
import { BulkActionDialog } from '../components/BulkActionDialog';

registerBuiltInLocale('zh-Hans', zhHans);
registerBuiltInLocale('de', de);
afterEach(cleanup);

const ZH = '所选的 3 条记录中，有 1 条已不存在，或者你没有权限查看。';
const DE = '1 der 3 ausgewählten Datensätze existiert nicht mehr, oder Sie haben keinen Zugriff darauf.';
const EN = '1 of the 3 selected records no longer exists, or you do not have access to it.';

const openWindow = (language: string) => render(
  <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
    <BulkActionDialog
      def={{ name: 'order', label: 'Order', operation: 'custom', execution: 'aggregate', confirmLabel: 'GO', actionDef: { name: 'order', label: 'Order', type: 'script' } } as never}
      rows={[{ id: 'a' }, { id: 'b' }, { id: 'c' }]}
      open
      onClose={() => {}}
      resource="task"
      dataSource={{ find: vi.fn(async () => ({ data: [{ id: 'b' }, { id: 'c' }] })) } as never}
      runAggregate={async () => {
        throw Object.assign(new Error('Record a not found'), { recordNotFound: true });
      }}
    />
  </I18nProvider>,
);
const land = (language: keyof typeof chunks) => act(async () => {
  chunks[language].release();
});
const said = (text: string) => waitFor(() => expect(screen.getByTestId('bulk-aggregate-rejection-message')).toHaveTextContent(text));

it('fetches its words when it opens, and says the number in the language of the page', async () => {
  openWindow('zh-Hans');
  expect(isGridRangeCatalogueLoaded('zh-Hans')).toBe(false);
  await land('zh-Hans');
  await waitFor(() => expect(isGridRangeCatalogueLoaded('zh-Hans')).toBe(true));
  fireEvent.click(screen.getByRole('button', { name: 'GO' }));
  await said(ZH);
});

it('refused before the words have landed: English, then the language of the page', async () => {
  openWindow('de');
  fireEvent.click(screen.getByRole('button', { name: 'GO' }));
  await said(EN);
  await land('de');
  await said(DE);
});
