/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * 「Back to APP」 tells the app's root where the reader comes from
 * (objectstack#46632). The root reads `cameFromAppDocs` and draws the menu of
 * an app that opens on a document; that half is pinned in app-shell's
 * `AppContent.docOnlyLanding-29678.test.tsx`.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AppDocsBackLink } from './AppDocsBackLink';

function Arrival() {
  const { state } = useLocation();
  return <div data-testid="arrival">{JSON.stringify(state)}</div>;
}

afterEach(() => cleanup());

describe('AppDocsBackLink', () => {
  it('hands the app root the page it comes from', () => {
    render(
      <MemoryRouter initialEntries={['/apps/handbook/docs/manual']}>
        <Routes>
          <Route path="/apps/handbook/docs/manual" element={<AppDocsBackLink backTo={{ to: '/apps/handbook', label: 'Handbook' }} />} />
          <Route path="/apps/handbook" element={<Arrival />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('docs-nav-back'));
    expect(screen.getByTestId('arrival')).toHaveTextContent('{"cameFromAppDocs":true}');
  });
});
