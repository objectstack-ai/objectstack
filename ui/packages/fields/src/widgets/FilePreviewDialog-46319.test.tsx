/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46319 — the watermarked copy in the preview: who is offered it,
 * what is saved, and that a refusal is said over the file and never becomes
 * the original.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';

const { state } = vi.hoisted(() => ({
  state: { restricted: undefined as boolean | undefined, offered: undefined as boolean | undefined, noPreview: false },
}));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      ...actual.usePermissions(),
      fileDownloadsRestricted: state.restricted,
      watermarkedCopiesOffered: state.offered,
    }),
  };
});

import { FilePreviewDialog, type FilePreviewItem } from './FilePreviewDialog';

const FILE = '/api/v1/storage/files/f1';
const COPY = 'Download watermarked copy';
const TEXT: FilePreviewItem = { id: 'f1', name: 'a.txt', mimeType: 'text/plain', url: FILE };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const marked = (headers: Record<string, string> = {}) =>
  new Response('marked', {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': "attachment; filename=\"a.pdf\"; filename*=UTF-8''%E5%90%88%E5%90%8C.pdf", ...headers },
  });

/** A server that draws the file, and answers the watermarked door with `copies` in turn. */
function server(...copies: Array<() => Response>) {
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    if (url === `${FILE}/watermarked`) return (copies.length > 1 ? copies.shift()! : copies[0]!)();
    if (url === `${FILE}/preview/url` && state.noPreview) return json({ error: { code: 'PREVIEW_TYPE_UNSUPPORTED' } }, 415);
    if (url === `${FILE}/preview/url`) return json({ success: true, data: { status: 'ready', url: 'https://bucket.test/inline' } });
    if (state.restricted && url.startsWith(`${FILE}/url`)) return json({ error: { code: 'FILE_DOWNLOAD_NOT_PERMITTED' } }, 403);
    return new Response('the words of the file');
  });
}
const mount = (fetchImpl: ReturnType<typeof server>, file = TEXT, props: Partial<React.ComponentProps<typeof FilePreviewDialog>> = {}) =>
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <FilePreviewDialog files={[file]} index={0} open onOpenChange={vi.fn()} fetchImpl={fetchImpl as never} {...props} />
    </I18nProvider>,
  );
const button = (name: string) => screen.queryByRole('button', { name });
const asked = (fetchImpl: ReturnType<typeof server>) => fetchImpl.mock.calls.filter(([url]) => String(url) === `${FILE}/watermarked`);

let saved: string[];
beforeEach(() => {
  state.restricted = true;
  state.offered = true;
  state.noPreview = false;
  saved = [];
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:copy', revokeObjectURL: () => {} }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(`${this.download} ${this.getAttribute('href')}`);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('FilePreviewDialog — the watermarked copy (objectstack#46319)', () => {
  it('is the only download of a person who may only view, and is saved under the server\'s name', async () => {
    const fetchImpl = server(marked);
    mount(fetchImpl);
    await screen.findByText('the words of the file');
    expect(button('Download')).toBeNull();
    expect(button('Download original')).toBeNull();
    expect(button(COPY)).toHaveTextContent(COPY);
    fireEvent.click(button(COPY)!);
    await waitFor(() => expect(saved).toEqual(['合同.pdf blob:copy']));
    await waitFor(() => expect(button(COPY)).toBeEnabled());
    expect(asked(fetchImpl)).toHaveLength(1);
  });

  it('stands beside the original for a person who may download it', async () => {
    state.restricted = undefined;
    mount(server(marked));
    await screen.findByText('the words of the file');
    expect(button('Download original')).not.toBeNull();
    expect(button(COPY)).not.toBeNull();
    expect(button('Download')).toBeNull();
  });

  it('is not there where the organization does not offer it', async () => {
    state.offered = undefined;
    state.restricted = undefined;
    mount(server(marked));
    await screen.findByText('the words of the file');
    expect(button(COPY)).toBeNull();
    expect(button('Download')).not.toBeNull();
  });

  it('waits for the PDF copy of an Office file, one request at a time', async () => {
    const generating = () => json({ success: true, data: { status: 'generating', retryAfterSeconds: 0.05, giveUpAfterSeconds: 60 } }, 202);
    const fetchImpl = server(generating, marked);
    mount(fetchImpl);
    await screen.findByText('the words of the file');
    fireEvent.click(button(COPY)!);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Adding the watermark…' })).toBeDisabled());
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(asked(fetchImpl)).toHaveLength(2);
  });

  it('says a refusal in the server\'s words over the file, saves nothing, and can be dismissed', async () => {
    mount(server(() => json({ success: false, error: { code: 'WATERMARKED_COPY_TOO_LARGE', userMessage: 'Larger than 10 MB.' } }, 413)));
    await screen.findByText('the words of the file');
    fireEvent.click(button(COPY)!);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Larger than 10 MB.'));
    expect(screen.getByText('the words of the file')).toBeInTheDocument();
    expect(saved).toEqual([]);
    fireEvent.click(button('Dismiss')!);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('has its own words for an answer without any', async () => {
    mount(server(() => new Response('<html>', { status: 502 })));
    await screen.findByText('the words of the file');
    fireEvent.click(button(COPY)!);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('could not be downloaded'));
    expect(saved).toEqual([]);
  });

  it('says what the saved copy leaves out', async () => {
    mount(server(() => marked({ 'x-objectstack-incomplete-copy': 'pages=50; sheet-rows=1000' })));
    await screen.findByText('the words of the file');
    fireEvent.click(button(COPY)!);
    const said = await screen.findByText(/only the first 50 pages/);
    expect(said).toHaveTextContent('only the first 1000 rows of each sheet');
    expect(saved).toHaveLength(1);
  });

  it('points a viewer to the copy of a file too large to draw, and not of one nothing marks', async () => {
    const { unmount } = mount(server(marked), { id: 'f1', name: 'a.pdf', mimeType: 'application/pdf', url: FILE, size: 1e9 });
    expect(await screen.findByText(/You can download a watermarked copy of it/)).toBeInTheDocument();
    unmount();
    state.noPreview = true;
    mount(server(marked), { id: 'f1', name: 'a.zip', mimeType: 'application/zip', url: FILE });
    expect(await screen.findByText(/Ask someone who can edit this record/)).toBeInTheDocument();
  });

  it('reads it through the host where the host reads its own files', async () => {
    const fetchImpl = server(marked);
    const resolveWatermarkedCopy = vi.fn(async () => ({ blob: new Blob(['x'], { type: 'application/pdf' }) }));
    mount(fetchImpl, { ...TEXT, name: 'plan.docx.txt' }, { resolveWatermarkedCopy });
    await screen.findByText('the words of the file');
    fireEvent.click(button(COPY)!);
    // No name from the server: the original's, ending as the copy's type does.
    await waitFor(() => expect(saved).toEqual(['plan.docx.txt.pdf blob:copy']));
    expect(asked(fetchImpl)).toHaveLength(0);
  });

  it('saves nothing after the dialog was closed', async () => {
    let answer!: (copy: { blob: Blob }) => void;
    const resolveWatermarkedCopy = vi.fn((_file: FilePreviewItem, _signal: AbortSignal) => new Promise<{ blob: Blob }>((resolve) => { answer = resolve; }));
    const { unmount } = mount(server(marked), TEXT, { resolveWatermarkedCopy });
    await screen.findByText('the words of the file');
    fireEvent.click(button(COPY)!);
    unmount();
    expect(resolveWatermarkedCopy.mock.calls[0]![1].aborted).toBe(true);
    answer({ blob: new Blob(['x']) });
    // One macrotask: nothing is to happen, so there is nothing to wait for.
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing is saved
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(saved).toEqual([]);
  });
});
