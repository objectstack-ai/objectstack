// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43572 — Studio's own previews are drawn by the renderer the
 * published app uses, in the build the published app ships. Each one marks
 * itself as a preview, so the person building the page still reads which block
 * is unknown where the app's users read one sentence.
 */

import '@testing-library/jest-dom/vitest';
// The previews reach these through dynamic imports: their first load is paid at collection.
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-dashboard';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';

vi.mock('@object-ui/react', async (importOriginal) => {
  const real = await importOriginal<typeof import('@object-ui/react')>();
  return {
    ...real,
    // The page frame is not under test: draw the one unknown block it holds, for real.
    SchemaRenderer: () => <real.SchemaRenderer schema={{ type: 'object-metirc' } as never} />,
  };
});
vi.mock('@object-ui/plugin-dashboard', async (importOriginal) => {
  const { SchemaRenderer } = await vi.importActual<typeof import('@object-ui/react')>('@object-ui/react');
  return { ...(await importOriginal<typeof import('@object-ui/plugin-dashboard')>()), DashboardRenderer: () => <SchemaRenderer schema={{ type: 'object-metirc' } as never} /> };
});
vi.mock('./canvasDataSource', () => ({ useCanvasDataSource: () => ({}) }));

import { PagePreview } from './PagePreview';
import { SourcePageEditor } from './SourcePageEditor';
import { DashboardPreview } from './DashboardPreview';

beforeEach(() => vi.stubEnv('NODE_ENV', 'production'));
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const page = { name: 'home', type: 'home', regions: [{ name: 'main', components: [{ type: 'object-metirc' }] }] };
const source = { name: 'home', type: 'home', kind: 'html', source: '<object-metirc />' };
const dashboard = { name: 'd', label: 'D', widgets: [{ id: 'w', type: 'object-metirc' }] };

describe('Studio previews of a published build explain an unknown block to its builder', () => {
  it.each([
    ['page', <PagePreview type="page" name="home" draft={page} />],
    ['source page', <SourcePageEditor draft={source} mode="preview" readOnly />],
    ['dashboard', <DashboardPreview type="dashboard" name="d" draft={dashboard} />],
  ])('%s', async (_surface, preview) => {
    render(preview);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Unknown component type: object-metirc'));
    expect(screen.queryByTestId('component-unavailable')).toBeNull();
  });
});
