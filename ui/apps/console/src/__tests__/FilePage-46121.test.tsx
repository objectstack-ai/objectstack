// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46121 — the console's own page for one file: the address every
 * preview under the host is given, and the page that address opens.
 */
import { useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FilePreviewHostContext, type FilePreviewItem } from '@object-ui/fields';
import { I18nProvider } from '@object-ui/i18n';

const { auth, door } = vi.hoisted(() => ({ auth: { session: undefined as unknown }, door: vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
  createAuthenticatedFetch: () => door,
}));

import { FilePageHost, fileFromFragment } from '../components/FilePageHost';
import { LoginRedirect } from '../components/ProtectedRoute';
import FilePage from '../pages/FilePage';

const FILE: FilePreviewItem = { id: 'f 1', name: 'Q4 & plan.txt', mimeType: 'text/plain', size: 12 };

function Probe({ file }: { file: FilePreviewItem }) {
  const host = useContext(FilePreviewHostContext);
  return <output>{JSON.stringify([host?.marked, host?.pageHref(file) ?? null])}</output>;
}
function said(file: FilePreviewItem): [boolean, string | null] {
  render(
    <MemoryRouter basename="/_console" initialEntries={['/_console/home']}>
      <FilePageHost><Probe file={file} /></FilePageHost>
    </MemoryRouter>,
  );
  return JSON.parse(screen.getByRole('status').textContent!);
}

beforeEach(() => {
  auth.session = undefined;
  door.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('FilePageHost (objectstack#46121)', () => {
  it('names the page under the console\'s base, and the page reads the file back', () => {
    const [marked, href] = said(FILE);
    expect(marked).toBe(false);
    const [path, hash] = href!.split('#');
    expect(path).toBe('/_console/files/f%201');
    expect(fileFromFragment('f 1', `#${hash}`)).toEqual(FILE);
  });

  it('reads the id out of a stored file\'s address, and names no page for any other', () => {
    expect(said({ name: 'a.pdf', url: '/api/v1/storage/files/f9' })[1]).toBe('/_console/files/f9#name=a.pdf');
  });

  it('names no page for a file this server does not hold', () => {
    expect(said({ name: 'a.pdf', url: 'https://elsewhere.test/api/v1/storage/files/f9' })[1]).toBeNull();
    cleanup();
    expect(said({ name: 'a.pdf', url: '/api/v1/storage/files/%' })[1]).toBeNull();
  });

  it('is marked while the session carries a watermark', () => {
    auth.session = { screenWatermark: { account: 'li.wei' } };
    expect(said(FILE)[0]).toBe(true);
  });
});

describe('FilePage (objectstack#46121)', () => {
  it('draws the file the address names, as the page', async () => {
    door.mockImplementation(async (url: string) =>
      url === '/api/v1/storage/files/f1/url?purpose=view'
        ? new Response(JSON.stringify({ success: true, data: { url: '/api/v1/storage/_local/raw/tok' } }))
        : new Response(url === '/api/v1/storage/_local/raw/tok' ? 'the words of the file' : 'elsewhere'),
    );
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <MemoryRouter initialEntries={['/files/f1#name=a.txt&type=text%2Fplain']}>
          <Routes><Route path="/files/:fileId" element={<FilePage />} /></Routes>
        </MemoryRouter>
      </I18nProvider>,
    );
    expect(await screen.findByText('the words of the file')).toBeTruthy();
    expect(document.title).toBe('a.txt');
    expect(screen.queryByRole('button', { name: 'Open in new tab' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('says so to a person who may not read the file', async () => {
    door.mockImplementation(async () => new Response(JSON.stringify({ error: { code: 'PERMISSION_DENIED' } }), { status: 403 }));
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <MemoryRouter initialEntries={['/files/f1#name=a.txt&type=text%2Fplain']}>
          <Routes><Route path="/files/:fileId" element={<FilePage />} /></Routes>
        </MemoryRouter>
      </I18nProvider>,
    );
    expect(await screen.findByText('You do not have access to this file.')).toBeTruthy();
  });

  it('a person signed out on the way comes back to the file with its name and type', async () => {
    function Login() {
      return <output>{new URLSearchParams(useLocation().search).get('redirect')}</output>;
    }
    render(
      <MemoryRouter initialEntries={['/files/f1#name=a.txt&type=text%2Fplain']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="*" element={<LoginRedirect />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('/files/f1#name=a.txt&type=text%2Fplain')).toBeTruthy();
  });
});
