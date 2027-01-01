/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A page tells the blocks drawn on it which package it belongs to.
 *
 * When two packages each have a dataset of one name, the server answers a query
 * that names no package with a `409`. A page named none, so its chart never
 * loaded. The chart reads the package off `SchemaRendererContext`; the probe
 * below stands in for it.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';
import { CAP_REACT_PAGES, ComponentRegistry, enableCapability } from '@object-ui/core';
import { AdapterCtx, SchemaRenderer, SchemaRendererProvider, SchemaRendererContext } from '@object-ui/react';
import type { ApiFetch } from '@object-ui/react';
import type { BaseSchema, DataSource, PageDocumentNode } from '@object-ui/types';
// The react page's runtime, loaded here so no test waits for it.
import '@object-ui/react-runtime';
import '../renderers';

declare module '@object-ui/types' {
  interface CustomNodeRegistry {
    'package-probe': BaseSchema;
  }
}

// React pages are off by default.
enableCapability(CAP_REACT_PAGES);

type Seen = React.ContextType<typeof SchemaRendererContext>;
const seen: Seen[] = [];

function Probe() {
  seen.push(React.useContext(SchemaRendererContext));
  return <div data-testid="probe" />;
}

beforeAll(() => {
  ComponentRegistry.register('package-probe', Probe);
  // The name a react page's `<ObjectChart>` resolves to.
  ComponentRegistry.register('object-chart', Probe);
});
afterAll(() => {
  ComponentRegistry.unregister('package-probe');
  ComponentRegistry.unregister('object-chart');
});
beforeEach(() => {
  seen.length = 0;
});

const adapter = { id: 'adapter' } as unknown as DataSource;
const apiFetch: ApiFetch = async () => new Response('{}');

/** `_packageId` is the server's read decoration, so no authored type names it. */
const served = (page: PageDocumentNode, packageId?: string): PageDocumentNode =>
  Object.assign({}, page, packageId === undefined ? {} : { _packageId: packageId });

const ordinary: PageDocumentNode = {
  type: 'home',
  name: 'plain',
  label: 'Plain',
  regions: [{ name: 'main', components: [{ type: 'package-probe' }] }],
};
const react: PageDocumentNode = {
  type: 'home',
  kind: 'react',
  name: 'coded',
  label: 'Coded',
  source: 'function Page() { return <ObjectChart dataset="shared_metrics" />; }',
};

const draw = (page: PageDocumentNode, hostPackage?: string | null) =>
  render(
    <AdapterCtx.Provider value={adapter}>
      <SchemaRendererProvider dataSource={adapter} debug apiFetch={apiFetch} packageId={hostPackage}>
        <SchemaRenderer schema={page} />
      </SchemaRendererProvider>
    </AdapterCtx.Provider>,
  );

describe.each([
  ['an ordinary page', ordinary],
  ['a react page', react],
])('%s names its package to its blocks', (_kind, page) => {
  it('supplies the package it is served from', async () => {
    const { findByTestId } = draw(served(page, 'com.example.alpha'));
    await findByTestId('probe');
    expect(seen.at(-1)?.packageId).toBe('com.example.alpha');
  });

  it.each([
    ['no `_packageId`', undefined],
    ['the package-less sentinel', 'sys_metadata'],
  ])('names none when made in the environment (%s), even inside a packaged page', async (_label, id) => {
    const { findByTestId } = draw(served(page, id), 'com.example.outer');
    await findByTestId('probe');
    expect(seen.at(-1)?.packageId).toBeNull();
  });
});

describe('what an ordinary page leaves alone', () => {
  it('passes the rest of the host context through', async () => {
    const { findByTestId } = draw(served(ordinary, 'com.example.alpha'));
    await findByTestId('probe');
    expect(seen.at(-1)).toMatchObject({ dataSource: adapter, debug: true, apiFetch });
  });

  it('adds no context for a page with no package and no host', async () => {
    const { findByTestId } = render(<SchemaRenderer schema={ordinary} />);
    await findByTestId('probe');
    expect(seen.at(-1)).toBeNull();
  });
});
