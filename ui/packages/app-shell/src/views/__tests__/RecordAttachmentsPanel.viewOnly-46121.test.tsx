// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46121 — where the organization restricts downloads, a list of
 * files the reader may only view offers no download, except of
 * their own uploads. One question is asked for the whole list, and none where
 * nothing restricts downloads.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';

const { state } = vi.hoisted(() => ({ state: { restricted: undefined as boolean | undefined } }));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      ...actual.usePermissions(),
      can: (object: string, action: string) => object === 'sys_attachment' && action === 'read',
      isLoaded: true,
      fileDownloadsRestricted: state.restricted,
    }),
  };
});

import { RecordAttachmentsPanel } from '../RecordAttachmentsPanel';

const ROWS = [
  { id: 'a0', file_id: 'f0', file_name: 'mine.pdf', mime_type: 'application/pdf', size: 10, uploaded_by: 'u1' },
  { id: 'a1', file_id: 'f1', file_name: 'contract.pdf', mime_type: 'application/pdf', size: 10, uploaded_by: 'u2' },
  { id: 'a2', file_id: 'f2', file_name: 'plan.pdf', mime_type: 'application/pdf', size: 10, uploaded_by: 'u2' },
];
const metadata = {
  apps: [], dashboards: [], reports: [], pages: [], loading: false, error: null,
  objects: [{ name: 'crm_deal', enable: { files: true, feeds: false } }],
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem: async () => null,
  getItemsByType: () => [], getTypeStatus: () => 'ready' as const,
};
let door: ReturnType<typeof vi.fn>;
const asked = () => door.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('/storage/files/'));

async function mount(answer: () => Response) {
  door = vi.fn(async () => answer());
  vi.stubGlobal('fetch', door);
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MetadataCtx.Provider value={metadata as never}>
        <RecordAttachmentsPanel
          objectName="crm_deal"
          recordId="r1"
          dataSource={{ find: vi.fn(async () => ({ data: ROWS })) } as never}
          currentUserId="u1"
        />
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
  await screen.findByText('contract.pdf');
}
const refuse = () =>
  new Response(JSON.stringify({ success: false, error: { code: 'FILE_DOWNLOAD_NOT_PERMITTED' } }), { status: 403 });
const serve = () => new Response(JSON.stringify({ success: true, data: { url: 'https://bucket.test/f1' } }));

beforeEach(() => {
  state.restricted = true;
});
afterEach(() => vi.unstubAllGlobals());

describe('RecordAttachmentsPanel — view only (objectstack#46121)', () => {
  it('offers no download but of the reader\'s own upload', async () => {
    const user = userEvent.setup();
    await mount(refuse);
    // Nothing is left to offer on the others.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'More for contract.pdf' })).toBeNull());
    expect(asked()).toHaveLength(1);
    expect(asked()[0]).toContain('/storage/files/f1/url');
    await user.click(screen.getByRole('button', { name: 'More for mine.pdf' }));
    expect(await screen.findByRole('menuitem', { name: 'Download' })).toBeInTheDocument();
  });

  it('a person the door serves sees the list as it was', async () => {
    await mount(serve);
    expect(await screen.findByRole('button', { name: 'More for contract.pdf' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More for plan.pdf' })).toBeInTheDocument();
    expect(asked()).toHaveLength(1);
  });

  it('a question that fails offers no download but of the reader\'s own upload', async () => {
    await mount(() => new Response('{}', { status: 503 }));
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(screen.queryByRole('button', { name: 'More for contract.pdf' })).toBeNull();
    expect(screen.getByRole('button', { name: 'More for mine.pdf' })).toBeInTheDocument();
  });

  it('where nothing restricts downloads, nothing is asked', async () => {
    state.restricted = undefined;
    await mount(refuse);
    expect(screen.getByRole('button', { name: 'More for contract.pdf' })).toBeInTheDocument();
    expect(asked()).toEqual([]);
  });
});
