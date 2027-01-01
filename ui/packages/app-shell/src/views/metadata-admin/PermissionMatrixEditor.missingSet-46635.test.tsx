// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46635: in Studio's metadata area the address of a permission set
 * that does not exist says so. It opened an empty matrix that could be edited
 * and never saved: the server refuses a new set that names no package. A set
 * that is only a draft exists,
 * and a read that was refused or failed decides nothing.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/spec/kernel';
import '@objectstack/metadata-core';

const SET = { name: 'ghost', label: 'Ghost', objects: {}, fields: {} };
/** `MetadataClient.layered`'s answer for a 404: every layer null. */
const NO_LAYER = { effective: null, code: null, overlay: null, overlayScope: null };

let layered: (name: string) => Promise<unknown>;
let getDraft: () => Promise<unknown>;
const CLIENT = {
  layered: async (_type: string, name: string) => layered(name),
  getDraft: async () => getDraft(),
  list: async (type: string) => (type === 'object' ? [{ item: { name: 'a_account' } }] : []),
  get: async () => null,
  save: async () => ({}),
};

vi.mock('./useMetadata', () => ({
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [{ type: 'permission', label: 'Permission', allowEnvironmentOverlay: false, allowRuntimeCreate: true }],
  }),
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));

import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';
import { PermissionMatrixEditPage } from './PermissionMatrixEditor';

const AREA: MetadataAreaHost = { packageId: null, readOnly: false, basePath: '/studio/~all/metadata' };

const page = (name = 'ghost') => (
  <MemoryRouter initialEntries={['/studio/~all/metadata/permission/ghost']}>
    <MetadataAreaHostContext.Provider value={AREA}>
      <PermissionMatrixEditPage type="permission" name={name} />
    </MetadataAreaHostContext.Provider>
  </MemoryRouter>
);
const open = () => render(page());
const refusal = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

beforeEach(() => {
  layered = async () => NO_LAYER;
  getDraft = async () => null;
});
afterEach(cleanup);

describe('the address of a permission set nobody made (objectstack#46635)', () => {
  it('says the set was not found, and opens no matrix', async () => {
    open();
    await waitFor(() =>
      expect(screen.getByTestId('perm-set-not-found')).toHaveTextContent('Permission set "ghost" was not found.'),
    );
    expect(screen.queryByText('a_account')).toBeNull();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
  });

  it.each([
    ['a set the server holds', () => { layered = async () => ({ ...NO_LAYER, effective: SET }); }],
    ['a set that is only a draft', () => { getDraft = async () => ({ type: 'permission', name: 'ghost', item: SET }); }],
    ['a set the reader may not read', () => { layered = async () => { throw refusal(403); }; }],
    ['a read of the set that failed', () => { layered = async () => { throw refusal(500); }; }],
    ['a draft the reader may not read', () => { getDraft = async () => { throw refusal(403); }; }],
    ['a draft read that failed', () => { getDraft = async () => { throw new Error('offline'); }; }],
  ])('control: %s opens the editor', async (_case, arrange) => {
    arrange();
    open();
    expect(await screen.findByText('a_account')).toBeInTheDocument();
    expect(screen.queryByTestId('perm-set-not-found')).toBeNull();
  });

  it('a failed load says nothing, and the next load that finds no set says so', async () => {
    layered = async () => { throw refusal(500); };
    const first = open();
    expect(await screen.findByText('a_account')).toBeInTheDocument();
    expect(screen.queryByTestId('perm-set-not-found')).toBeNull();
    first.unmount();

    layered = async () => NO_LAYER;
    open();
    expect(await screen.findByTestId('perm-set-not-found')).toBeInTheDocument();
  });

  it('a wrong address left for a set that was just made or copied opens that set', async () => {
    layered = async (name) => (name === 'ghost_copy' ? { ...NO_LAYER, effective: { ...SET, name } } : NO_LAYER);
    const view = open();
    expect(await screen.findByTestId('perm-set-not-found')).toBeInTheDocument();
    view.rerender(page('ghost_copy'));
    expect(await screen.findByText('a_account')).toBeInTheDocument();
    expect(screen.queryByTestId('perm-set-not-found')).toBeNull();
  });
});
