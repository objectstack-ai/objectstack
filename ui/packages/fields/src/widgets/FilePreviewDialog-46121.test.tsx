/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46121 — a person who may view a file and not download it. The
 * server's answer decides per file; where nothing restricts downloads the
 * dialog asks nothing more than it did.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';

const { state } = vi.hoisted(() => ({ state: { restricted: undefined as boolean | undefined } }));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...actual, usePermissions: () => ({ ...actual.usePermissions(), fileDownloadsRestricted: state.restricted }) };
});

import { FilePreviewDialog, type FilePreviewItem } from './FilePreviewDialog';
import { FilePreviewHostContext, type FilePreviewHost } from './filePreviewHost';

const FILE = '/api/v1/storage/files/f1';
const REFUSED = () =>
  new Response(JSON.stringify({ success: false, error: { code: 'FILE_DOWNLOAD_NOT_PERMITTED' } }), { status: 403 });
const json = (data: unknown, status = 200) => new Response(JSON.stringify({ success: true, data }), { status });

const TEXT: FilePreviewItem = { id: 'f1', name: 'a.txt', mimeType: 'text/plain', url: FILE };
const VIDEO: FilePreviewItem = { id: 'f1', name: 'a.mp4', mimeType: 'video/mp4', url: FILE };
const ZIP: FilePreviewItem = { id: 'f1', name: 'a.zip', mimeType: 'application/zip', url: FILE };

/** A server that lets the caller view the file and not download it. */
function viewOnlyServer(preview: () => Response = () => json({ status: 'ready', url: 'https://bucket.test/inline' })) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === `${FILE}/preview/url`) return preview();
    if (url === 'https://bucket.test/inline') return new Response('the words of the file');
    return REFUSED();
  });
}

const pageHref = vi.fn((file: FilePreviewItem) => `/files/${file.id}`);
function mount(
  file: FilePreviewItem,
  server: ReturnType<typeof vi.fn>,
  { host = { pageHref, marked: false } as FilePreviewHost | null, ...props }: Partial<React.ComponentProps<typeof FilePreviewDialog>> & { host?: FilePreviewHost | null } = {},
) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <FilePreviewHostContext.Provider value={host}>
        <FilePreviewDialog files={[file]} index={0} open onOpenChange={vi.fn()} fetchImpl={server as never} {...props} />
      </FilePreviewHostContext.Provider>
    </I18nProvider>,
  );
}
const asked = (server: ReturnType<typeof vi.fn>) => server.mock.calls.map(([url]) => String(url));
const button = (name: string) => screen.queryByRole('button', { name });

const width = window.innerWidth;
let open: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  state.restricted = true;
  open = vi.spyOn(window, 'open').mockReturnValue(null);
});
afterEach(() => {
  window.innerWidth = width;
  open.mockRestore();
});

describe('FilePreviewDialog — view only (objectstack#46121)', () => {
  it('shows the file through the preview door, with no download and no print', async () => {
    const server = viewOnlyServer();
    mount(TEXT, server);
    // Nothing is offered before the door has said which file this is.
    expect(button('Download')).toBeNull();
    expect(await screen.findByText('the words of the file')).toBeInTheDocument();
    expect(button('Download')).toBeNull();
    expect(button('Print')).toBeNull();
    // Off paper, and no "save as" from the browser's menu.
    const area = document.querySelector('[data-print-hide]')!;
    expect(area).toContainElement(screen.getByText('the words of the file'));
    expect(fireEvent.contextMenu(area)).toBe(false);
  });

  it('the new tab is the host\'s own page, and none without one', async () => {
    mount(TEXT, viewOnlyServer());
    await screen.findByText('the words of the file');
    fireEvent.click(button('Open in new tab')!);
    expect(open).toHaveBeenCalledWith('/files/f1', '_blank', 'noopener,noreferrer');
  });

  it('without a host page there is no new tab', async () => {
    mount(TEXT, viewOnlyServer(), { host: null });
    await screen.findByText('the words of the file');
    expect(button('Open in new tab')).toBeNull();
  });

  it('plays a video, with no download in the player', async () => {
    mount(VIDEO, viewOnlyServer());
    await waitFor(() => expect(document.querySelector('video')).not.toBeNull());
    expect(document.querySelector('video')).toHaveAttribute('controlslist', 'nodownload');
  });

  it('a file no view can draw says whom to ask, and never "download it"', async () => {
    const refusal = () => new Response(JSON.stringify({ error: { code: 'PREVIEW_TYPE_UNSUPPORTED' } }), { status: 415 });
    mount(ZIP, viewOnlyServer(refusal));
    expect(await screen.findByText(/Ask someone who can edit this record/)).toBeInTheDocument();
    expect(button('Download')).toBeNull();
    expect(screen.queryByText(/Please download/)).toBeNull();
  });

  it('a used-up monthly allowance is said without "download it"', async () => {
    const refusal = () => new Response(JSON.stringify({ error: { code: 'PREVIEW_LIMIT_REACHED' } }), { status: 403 });
    mount({ id: 'f1', name: 'a.docx', url: FILE }, viewOnlyServer(refusal));
    expect(await screen.findByText("This month's online previews are used up.")).toBeInTheDocument();
    expect(button('Download')).toBeNull();
    expect(screen.queryByText(/Please download/)).toBeNull();
  });

  it('on a phone there is no download either', async () => {
    window.innerWidth = 390;
    mount(TEXT, viewOnlyServer());
    expect(await screen.findByText('the words of the file')).toBeInTheDocument();
    expect(button('Download')).toBeNull();
  });

  it('a caller\'s own links are read the same way: its refusal is the answer', async () => {
    const resolveUrl = vi.fn(async () => {
      throw Object.assign(new Error('no'), { cause: { code: 'FILE_DOWNLOAD_NOT_PERMITTED' } });
    });
    const resolvePreviewUrl = vi.fn(async () => 'https://bucket.test/inline');
    mount(TEXT, viewOnlyServer(), { resolveUrl, resolvePreviewUrl });
    expect(await screen.findByText('the words of the file')).toBeInTheDocument();
    expect(resolveUrl).toHaveBeenCalledTimes(1);
  });

  it('a page that read its permissions before the restriction turns to viewing on the first refusal', async () => {
    state.restricted = undefined;
    mount(TEXT, viewOnlyServer());
    expect(await screen.findByText('the words of the file')).toBeInTheDocument();
    expect(button('Download')).toBeNull();
  });
});

describe('FilePreviewDialog — who may download (objectstack#46121)', () => {
  const served = () => vi.fn(async (_input: RequestInfo | URL) => new Response('the words of the file'));

  it('where downloads are restricted, a person the door serves keeps the dialog as it was', async () => {
    const server = served();
    mount(TEXT, server);
    expect(await screen.findByText('the words of the file')).toBeInTheDocument();
    expect(button('Download')).not.toBeNull();
    expect(asked(server)).toContain(`${FILE}/url?purpose=view`);
  });

  it.each([
    ['a file the preview door would serve', { id: 'f1', name: 'a.docx', url: FILE }],
    ['a file with no preview', { id: 'f1', name: 'a.zip', url: FILE }],
    ['a file too large to preview', { id: 'f1', name: 'a.txt', url: FILE, size: 1e9 }],
  ])('a question that fails is an error to try again, never a yes: %s', async (_case, file) => {
    let up = false;
    const server = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/preview/url')) return json({ status: 'ready', url: 'https://bucket.test/inline' });
      return up ? json({ url: 'https://bucket.test/signed' }) : new Response('{}', { status: 503 });
    });
    mount(file, server);
    expect(await screen.findByText('The preview could not be loaded.')).toBeInTheDocument();
    expect(button('Download')).toBeNull();
    expect(button('Print')).toBeNull();
    expect(asked(server)).toEqual([`${FILE}/url?purpose=view`]);

    up = true;
    fireEvent.click(button('Try again')!);
    await waitFor(() => expect(screen.queryAllByRole('button', { name: 'Download' }).length).toBeGreaterThan(0));
  });

  it('where nothing restricts them, the download door is not asked, and the new tab is the file itself', async () => {
    state.restricted = undefined;
    const server = served();
    mount(TEXT, server);
    expect(await screen.findByText('the words of the file')).toBeInTheDocument();
    expect(asked(server)).not.toContainEqual(expect.stringContaining('/url'));
    expect(button('Download')).not.toBeNull();
    fireEvent.click(button('Open in new tab')!);
    await waitFor(() => expect(open).toHaveBeenCalledWith(`${FILE}?purpose=view`, '_blank', 'noopener,noreferrer'));
  });

  it('tells the server what each link is for: a view, a copy, a tab that saves the file (objectstack#46318)', async () => {
    state.restricted = undefined;
    const clicked: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.getAttribute('href') ?? '');
    });
    try {
      mount(TEXT, served());
      await screen.findByText('the words of the file');
      fireEvent.click(button('Download')!);
      await waitFor(() => expect(clicked).toEqual([`${FILE}?purpose=download`]));
      cleanup();
      // A tab saves a zip, so its link is asked for as `open` and the server records the copy.
      mount(ZIP, served());
      await waitFor(() => expect(button('Open in new tab')).not.toBeNull());
      fireEvent.click(button('Open in new tab')!);
      await waitFor(() => expect(open).toHaveBeenCalledWith(`${FILE}?purpose=open`, '_blank', 'noopener,noreferrer'));
    } finally {
      click.mockRestore();
    }
  });

  it('hands a caller that mints its own links the purpose, and never reuses the view\'s link for a copy (objectstack#46318)', async () => {
    state.restricted = undefined;
    const resolveUrl = vi.fn(async (_file: unknown, _index: number, purpose?: string) => `https://bucket.test/${purpose}`);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      mount(TEXT, served(), { resolveUrl });
      await screen.findByText('the words of the file');
      fireEvent.click(button('Download')!);
      await waitFor(() => expect(resolveUrl.mock.calls.map((call) => call[2])).toEqual(['view', 'download']));
    } finally {
      click.mockRestore();
    }
  });

  it('with the screen marked, the new tab is the host\'s own page for everyone', async () => {
    state.restricted = undefined;
    mount(TEXT, served(), { host: { pageHref, marked: true } });
    await screen.findByText('the words of the file');
    fireEvent.click(button('Open in new tab')!);
    expect(open).toHaveBeenCalledWith('/files/f1', '_blank', 'noopener,noreferrer');
    expect(button('Download')).not.toBeNull();
  });

  it('as a page it has no new tab and does not close', async () => {
    const onOpenChange = vi.fn();
    mount(TEXT, served(), { page: true, onOpenChange });
    await screen.findByText('the words of the file');
    expect(button('Open in new tab')).toBeNull();
    fireEvent.keyDown(screen.getByTestId('file-preview-dialog'), { key: 'Escape' });
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
