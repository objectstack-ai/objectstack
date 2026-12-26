/**
 * objectstack#45728 — an action over the whole selection, refused because one of
 * the selected records is gone, says how many are. The sentence lives in the
 * lazy `grid-range` namespace, not in the eager pack: the window fetches it when
 * it opens, whatever the list behind it has fetched.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import zhHans from '@object-ui/i18n/locales/zh-Hans';
import { isGridRangeCatalogueLoaded } from '@object-ui/i18n/namespaces/grid-range';
import { BulkActionDialog } from '../components/BulkActionDialog';

registerBuiltInLocale('zh-Hans', zhHans);
afterEach(cleanup);

it('fetches its words when it opens, and says the number in the language of the page', async () => {
  expect(isGridRangeCatalogueLoaded('zh-Hans')).toBe(false);
  render(
    <I18nProvider config={{ defaultLanguage: 'zh-Hans', detectBrowserLanguage: false }} persistLanguage={false}>
      <BulkActionDialog
        def={{ name: 'order', label: 'Order', operation: 'custom', execution: 'aggregate', actionDef: { name: 'order', label: 'Order', type: 'script' } } as never}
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
  await waitFor(() => expect(isGridRangeCatalogueLoaded('zh-Hans')).toBe(true));
  fireEvent.click(screen.getByRole('button', { name: '执行' }));
  await waitFor(() => expect(screen.getByTestId('bulk-aggregate-rejection-message'))
    .toHaveTextContent('所选的 3 条记录中，有 1 条已不存在，或者你没有权限查看。'));
});
