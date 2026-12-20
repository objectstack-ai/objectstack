// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The edit page passes its own write verdict to the related-item drawer
 * (objectstack#42402, row 3).
 *
 * An item embedded in this page's document (a validation rule in
 * `object.validations`) is saved by a PUT of THIS document, so a page that
 * will not write its document — here a package-locked object, `editable:
 * false` with `lock: 'full'` on the layered read — must not have its drawer
 * offer that write. The drawer is a stand-in that records its props; that
 * the drawer forwards them is `MetadataDetailDrawer.hostVerdict-42402.test.tsx`.
 */

import '@testing-library/jest-dom/vitest';
// The source this file reaches loads these lazily: paid here, at collection,
// never inside a clocked case (`pnpm check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const drawerProps = vi.hoisted(() => ({ all: [] as Array<Record<string, unknown>> }));

vi.mock('./MetadataDetailDrawer', () => ({
  MetadataDetailDrawer: (props: Record<string, unknown>) => {
    drawerProps.all.push(props);
    return null;
  },
}));

const objectDef = {
  name: 'showcase_project',
  label: 'Project',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
};

const layeredImpl = { current: vi.fn() };

const mockClient = {
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  get: vi.fn(async () => null),
  getDraft: vi.fn(async () => null),
  references: vi.fn(async () => []),
  layered: vi.fn(async (...args: unknown[]) => layeredImpl.current(...args)),
};

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => mockClient,
    useMetadataTypes: () => ({
      loading: false,
      error: null,
      entries: [
        {
          type: 'object',
          name: 'object',
          label: 'Object',
          allowEnvironmentOverlay: true,
          allowRuntimeCreate: true,
          schema: {
            type: 'object',
            properties: { name: { type: 'string' }, label: { type: 'string' } },
          },
        },
      ],
    }),
  };
});

import { MetadataResourceEditPage } from './ResourceEditPage';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  drawerProps.all = [];
});

async function mount(envelope: Record<string, unknown>) {
  layeredImpl.current = vi.fn(async () => ({
    code: { ...objectDef, _packageId: 'com.example.base', _provenance: 'org' },
    overlay: null,
    overlayScope: null,
    effective: objectDef,
    provenance: 'org',
    packageId: 'com.example.base',
    ...envelope,
  }));
  render(
    <MemoryRouter initialEntries={['/metadata/object/showcase_project']}>
      <MetadataResourceEditPage type="object" name="showcase_project" />
    </MemoryRouter>,
  );
  await waitFor(() => expect(mockClient.layered).toHaveBeenCalled());
}

describe('the page hands its write verdict to the related-item drawer (objectstack#42402)', () => {
  it('a package-locked document reaches the drawer read-only, with the lock\'s sentence', async () => {
    await mount({ editable: false, lock: 'full', lockReason: 'Shipped by com.example.base.' });
    await waitFor(() => expect(drawerProps.all.at(-1)?.parentReadOnly).toBe(true));
    const reason = String(drawerProps.all.at(-1)!.parentReadOnlyReason);
    expect(reason).toContain('This item is locked and cannot be edited or deleted.');
    expect(reason).toContain('Shipped by com.example.base.');
  });

  it('control: a lock that still lets this page write reaches the drawer writable', async () => {
    // `no-delete` draws the lock banner, which also says the layered read has
    // landed, and leaves the document editable.
    await mount({ editable: true, deletable: false, lock: 'no-delete' });
    await screen.findByTestId('lock-banner-title');
    expect(drawerProps.all.at(-1)?.parentReadOnly).toBe(false);
    expect(drawerProps.all.at(-1)!.parentReadOnlyReason).toBeUndefined();
  });
});
