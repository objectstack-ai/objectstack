// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The settings routes declare that their pages read none of the metadata lists
 * (objectstack#42692), so the shell draws them without waiting for the whole
 * `object`, `page`, `report` and `dashboard` lists.
 *
 * Two halves, both read from the routes the console mounts (`systemRoutes`):
 *   - which routes declare it, so no other route gives up its wait by accident;
 *   - that the declaration is true: the real pages are drawn under a metadata
 *     provider that records every whole-list read, and record none.
 *
 * What the shell does with the declaration is pinned beside it
 * (`AppContent.objectScope-12811.test.tsx` in `@object-ui/app-shell`).
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Routes } from 'react-router-dom';
import { MetadataCtx, type MetadataContextValue } from '@object-ui/react';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { systemRoutes } from '../AppContent';
// The routes load these lazily: pay the load at collection, not in a case's window.
import '../pages/settings/SettingsHub';
import '../pages/settings/SettingsView';

/** The routes that carry a `metadataReads` declaration, with it. */
function declarations(node: ReactNode, parent = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  Children.forEach(node, (child) => {
    if (!isValidElement(child)) return;
    const props = child.props as { path?: string; handle?: { metadataReads?: unknown }; children?: ReactNode };
    const path = child.type === Fragment ? parent : [parent, props.path].filter(Boolean).join('/');
    if (props.handle?.metadataReads) out[path] = props.handle.metadataReads;
    if (props.children) Object.assign(out, declarations(props.children, path));
  });
  return out;
}

/** Every whole-list read made off the metadata context. */
let reads: string[] = [];
function recordingMetadata(): MetadataContextValue {
  const list = (type: string) => {
    reads.push(type);
    return [];
  };
  return {
    apps: [],
    get objects() { return list('object'); },
    get dashboards() { return list('dashboard'); },
    get reports() { return list('report'); },
    get pages() { return list('page'); },
    loading: false,
    error: null,
    getItemsByType: (type: string) => list(type),
    ensureType: async (type: string) => list(type),
    getTypeStatus: () => 'idle',
    getItem: async () => null,
    refresh: async () => {},
    invalidate: () => {},
  } as unknown as MetadataContextValue;
}

const COMPANY = {
  manifest: {
    namespace: 'company',
    version: 1,
    label: 'Company information',
    specifiers: [{ type: 'text', key: 'legal_name', label: 'Legal name' }],
  },
  values: { legal_name: { value: 'Acme', source: 'default', locked: false } },
};

beforeEach(() => {
  reads = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers(),
      json: async () => ({
        success: true,
        data: String(input).includes('/company') ? COMPANY : { manifests: [{ ...COMPANY.manifest, category: 'Workspace' }] },
      }),
    })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openRoute(path: string) {
  render(
    <MetadataCtx.Provider value={recordingMetadata()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>{systemRoutes}</Routes>
      </MemoryRouter>
    </MetadataCtx.Provider>,
  );
}

describe('the settings routes read no metadata list (objectstack#42692)', () => {
  it('the two settings routes declare it, and no other route does', () => {
    expect(declarations(systemRoutes)).toEqual({
      'system/settings': [],
      'system/settings/:namespace': [],
    });
  });

  it('the settings hub draws without reading one', async () => {
    openRoute('/system/settings');
    expect(await screen.findByText('Company information')).toBeInTheDocument();
    expect(reads).toEqual([]);
  });

  it('a settings page draws its form without reading one', async () => {
    openRoute('/system/settings/company');
    expect(await screen.findByDisplayValue('Acme')).toBeInTheDocument();
    expect(reads).toEqual([]);
  });
});
