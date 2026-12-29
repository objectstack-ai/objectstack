/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44828 — the dismiss buttons of the notification surfaces and an
 * action group with no label of its own read the bundle.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { NotificationProvider, SchemaRenderer, useNotifications } from '@object-ui/react';
import { NotificationBanners } from './NotificationBanners';
import { NotificationInline } from './NotificationInline';
import { NotificationSnackbar } from './NotificationSnackbar';
import '../renderers';
// `react-page` loads this lazily; pay that load during collection (check:test-source-alias).
import '@object-ui/react-runtime';

afterEach(cleanup);

let raise: ReturnType<typeof useNotifications>['notify'];
function Raiser() {
  const { notify } = useNotifications();
  React.useEffect(() => {
    raise = notify;
  }, [notify]);
  return null;
}

const draw = (node: React.ReactNode, language?: string) =>
  render(
    language ? (
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        {node}
      </I18nProvider>
    ) : (
      <>{node}</>
    ),
  );

describe.each([
  ['German', 'de', 'Gespeichert ausblenden', 'Aktionen'],
  ['English', 'en', 'Dismiss Gespeichert', 'Actions'],
  ['no provider', undefined, 'Dismiss Gespeichert', 'Actions'],
] as const)('the notification surfaces in %s', (_name, language, dismiss, actions) => {
  it.each(['banner', 'inline', 'snackbar'] as const)('a %s names its dismiss button', (displayType) => {
    draw(
      <NotificationProvider onToast={vi.fn()}>
        <Raiser />
        <NotificationBanners />
        <NotificationInline />
        <NotificationSnackbar />
      </NotificationProvider>,
      language,
    );
    act(() => {
      raise({ title: 'Gespeichert', severity: 'info', displayType });
    });
    expect(screen.getByRole('button', { name: dismiss })).toBeInTheDocument();
  });

  it('an action group without a label', () => {
    draw(
      <SchemaRenderer
        schema={{ type: 'action:group', display: 'dropdown', actions: [{ name: 'a', label: 'A', type: 'script' }] } as never}
      />,
      language,
    );
    expect(screen.getByRole('button', { name: actions })).toBeInTheDocument();
  });
});
