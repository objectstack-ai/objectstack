// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37401 — `developer:packages` mounts the route element
 * (`PackagesRoute`), which redirects the retired development face's addresses,
 * never `PackagesPage` directly. Every other test of the retirement mounts
 * `PackagesRoute` itself, so this is the one pin on the registration: with
 * `PackagesPage` registered again, a bookmarked dev-face address would draw
 * Setup → Packages' admin list in place instead of redirecting.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../../views/metadata-admin/PackagesRoute.js', () => ({
  PackagesRoute: () => <div data-testid="mounted">PackagesRoute</div>,
}));
vi.mock('../../views/metadata-admin/PackagesPage.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  PackagesPage: () => <div data-testid="mounted">PackagesPage</div>,
}));

// builtinComponents reaches `celAuthoring`'s `import('@objectstack/lint')`: paid at
// collection, never inside a clocked case (`pnpm check:test-source-alias`).
import '@objectstack/lint';
import '../builtinComponents';
import { getAppComponent } from '../componentRegistry';

afterEach(cleanup);

describe('developer:packages mounts the retired-face redirect (objectstack#37401)', () => {
  it('the registered component draws PackagesRoute, not PackagesPage', async () => {
    const entry = getAppComponent('developer:packages');
    expect(entry).toBeDefined();
    const Component = entry!.component as React.ComponentType<Record<string, unknown>>;
    render(
      <React.Suspense fallback={null}>
        <Component />
      </React.Suspense>,
    );
    expect(await screen.findByTestId('mounted')).toHaveTextContent('PackagesRoute');
  });
});
