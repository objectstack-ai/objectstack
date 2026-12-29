/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */
/**
 * objectstack#44828 — a flow step with an object form and no data source, and
 * a page whose module is still loading, read the bundle.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { LazyPageFallback } from '../services/lazyPage';
import { ScreenView } from './ScreenView';
// The screen's source reach loads this lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

afterEach(cleanup);

const providerFor = (language: string) =>
  function Provider({ children }: { children: React.ReactNode }) {
    return (
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        {children}
      </I18nProvider>
    );
  };

const EN = { none: 'This step renders an object form but no data source is available.', loading: 'Loading…' };
const DE: typeof EN = {
  none: 'Dieser Schritt zeigt ein Objektformular, aber es ist keine Datenquelle verfügbar.',
  loading: 'Wird geladen…',
};

describe.each([
  ['German', providerFor('de'), DE],
  ['English', providerFor('en'), EN],
  ['no provider', undefined, EN],
] as const)('the shell in %s', (_name, wrapper, w) => {
  it('an object form step with no data source', () => {
    const screenSpec = { nodeId: 'n', kind: 'object-form', objectName: 'task', fields: [] };
    render(<ScreenView screen={screenSpec as never} values={{}} onValueChange={vi.fn()} />, { wrapper });
    expect(screen.getByText(w.none)).toBeInTheDocument();
  });

  it('a page still loading', () => {
    render(<LazyPageFallback />, { wrapper });
    expect(screen.getByText(w.loading)).toBeInTheDocument();
  });
});
