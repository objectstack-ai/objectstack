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

const { state } = vi.hoisted(() => ({
  state: { restricted: undefined as boolean | undefined, offered: undefined as boolean | undefined },
}));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      ...actual.usePermissions(),
      can: (object: string, action: string) => object === 'sys_attachment' && action === 'read',
      isLoaded: true,
      fileDownloadsRestricted: state.restricted,
      watermarkedCopiesOffered: state.offered,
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
/** What the ⋮ menu of `name` offers; it is closed again. */
async function menuOf(user: ReturnType<typeof userEvent.setup>, name: string): Promise<string[]> {
  await user.click(screen.getByRole('button', { name: `More for ${name}` }));
  const items = (await screen.findAllByRole('menuitem')).map((item) => item.textContent ?? '');
  await user.keyboard('{Escape}');
  return items;
}
const refuse = () =>
  new Response(JSON.stringify({ success: false, error: { code: 'FILE_DOWNLOAD_NOT_PERMITTED' } }), { status: 403 });
const serve = () => new Response(JSON.stringify({ success: true, data: { url: 'https://bucket.test/f1' } }));

beforeEach(() => {
  state.restricted = true;
  state.offered = undefined;
});
afterEach(() => vi.unstubAllGlobals());

describe('RecordAttachmentsPanel — view only (objectstack#46121)', () => {
  it('offers no download but of the reader\'s own upload', async () => {
    const user = userEvent.setup();
    await mount(refuse);
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(asked()[0]).toContain('/storage/files/f1/url');
    expect(await menuOf(user, 'contract.pdf')).toEqual(['Version history']);
    expect(await menuOf(user, 'mine.pdf')).toContain('Download');
  });

  it('a person the door serves sees the list as it was', async () => {
    const user = userEvent.setup();
    await mount(serve);
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(await menuOf(user, 'contract.pdf')).toContain('Download');
    expect(await menuOf(user, 'plan.pdf')).toContain('Download');
  });

  it('a question that fails offers no download but of the reader\'s own upload', async () => {
    const user = userEvent.setup();
    await mount(() => new Response('{}', { status: 503 }));
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(await menuOf(user, 'contract.pdf')).toEqual(['Version history']);
    expect(await menuOf(user, 'mine.pdf')).toContain('Download');
  });

  it('where nothing restricts downloads, nothing is asked', async () => {
    state.restricted = undefined;
    const user = userEvent.setup();
    await mount(refuse);
    expect(await menuOf(user, 'contract.pdf')).toContain('Download');
    expect(asked()).toEqual([]);
  });
});

describe('RecordAttachmentsPanel — the watermarked copy (objectstack#46319)', () => {
  const COPY = 'Download watermarked copy';
  /** The server refuses the original, and answers the watermarked door with `copy`. */
  const answering = (copy: () => Response) => {
    door.mockImplementation(async (url: string) => (String(url).endsWith('/watermarked') ? copy() : refuse()));
  };
  const take = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(screen.getByRole('button', { name: `More for ${name}` }));
    await user.click(await screen.findByRole('menuitem', { name: COPY }));
  };
  let saved: string[];
  beforeEach(() => {
    state.offered = true;
    saved = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:copy', revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('is offered on every file, beside the original only where that is offered', async () => {
    const user = userEvent.setup();
    await mount(refuse);
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(await menuOf(user, 'contract.pdf')).toEqual([COPY, 'Version history']);
    expect(await menuOf(user, 'mine.pdf')).toEqual(expect.arrayContaining(['Download original', COPY]));
  });

  it('saves the marked bytes and says what they leave out', async () => {
    const user = userEvent.setup();
    await mount(refuse);
    answering(() => new Response('marked', {
      headers: { 'Content-Disposition': 'attachment; filename="contract (watermarked).pdf"', 'x-objectstack-incomplete-copy': 'pages=50' },
    }));
    await take(user, 'contract.pdf');
    await waitFor(() => expect(saved).toEqual(['contract (watermarked).pdf']));
    expect(asked().at(-1)).toContain('/storage/files/f1/watermarked');
  });

  it('says a refusal in the server\'s words, and saves nothing', async () => {
    const user = userEvent.setup();
    await mount(refuse);
    answering(() => new Response(JSON.stringify({ error: { userMessage: 'Used up for this month.' } }), { status: 403 }));
    await take(user, 'contract.pdf');
    expect(await screen.findByText('Used up for this month.')).toBeInTheDocument();
    expect(saved).toEqual([]);
  });
});
