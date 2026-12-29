/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */
/**
 * objectstack#44828 — the view picker with nothing picked reads the bundle.
 */

import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { ViewSwitcher } from '../ViewSwitcher';

afterEach(cleanup);

const switcher = <ViewSwitcher schema={{ type: 'view-switcher', variant: 'dropdown', views: [] } as never} />;

describe('ViewSwitcher with nothing picked', () => {
  it.each([
    ['de', 'Ansicht auswählen'],
    ['en', 'Select view'],
  ])('%s', (language, words) => {
    render(
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        {switcher}
      </I18nProvider>,
    );
    expect(screen.getByRole('combobox')).toHaveTextContent(words);
  });

  it('no provider', () => {
    render(switcher);
    expect(screen.getByRole('combobox')).toHaveTextContent('Select view');
  });
});
