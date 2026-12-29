/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#36442 — the in-page file preview (decision objectstack#34781,
 * option A): images, PDF, plain text and CSV preview in the page; Word, Excel,
 * PowerPoint and HTML are download only; past a size limit the dialog says
 * "too large"; a refusal reads as the download's refusal; SVG is only ever an
 * `img`; HTML never reaches an `iframe` and never becomes markup.
 *
 * These pins read the rendered dialog: which view mounted (`data-preview-state`),
 * which element carries the file, and which requests went out.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { FilePreviewDialog, filePreviewKind, type FilePreviewDialogProps, type FilePreviewItem } from './FilePreviewDialog';
import { FileValueAffordance } from './file-affordance';
import { readFileValue } from './file-value';

// Every PDF here is one pdf.js could not draw, so these pins read what the
// dialog falls back to: the browser's own viewer, or a new tab on a phone. The
// dialog's own PDF view is pinned in `FilePreviewDialog-46128.test.tsx`.
vi.mock('./PdfView.js', async () => {
  const { useLayoutEffect } = await import('react');
  return {
    PdfView: ({ onUnavailable }: { onUnavailable: () => void }) => {
      // Before anything is read from the page: no pin sees the moment between.
      useLayoutEffect(() => onUnavailable(), [onUnavailable]);
      return null;
    },
  };
});

const MB = 1024 * 1024;

function renderDialog(props: Partial<FilePreviewDialogProps> & { files: FilePreviewItem[] }) {
  const onOpenChange = vi.fn();
  const utils = render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <FilePreviewDialog index={0} open onOpenChange={onOpenChange} {...props} />
    </I18nProvider>,
  );
  return { ...utils, onOpenChange };
}

/** The view the dialog mounted, by the slot it marks. */
async function viewOf(): Promise<string | null> {
  const dialog = await screen.findByTestId('file-preview-dialog');
  await waitFor(() => expect(dialog.querySelector('[data-preview-state]')).not.toBeNull());
  return dialog.querySelector('[data-preview-state]')!.getAttribute('data-preview-state');
}

/** The PDF view's frame, if one mounted. */
function frameOf(): HTMLIFrameElement | null {
  return screen.getByTestId('file-preview-dialog').querySelector('iframe');
}

function textResponse(body: BodyInit, init: ResponseInit = {}) {
  return new Response(body, { status: 200, ...init });
}

/** What the stable storage endpoint answers a grant with: a redirect, not followed. */
const REDIRECT = { type: 'opaqueredirect', status: 0, ok: false, body: null } as unknown as Response;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('filePreviewKind — which view a file gets (objectstack#36442)', () => {
  it.each([
    [{ name: 'a.png', mimeType: 'image/png' }, 'image'],
    [{ name: 'a.jpg', mimeType: 'image/jpeg' }, 'image'],
    [{ name: 'a.gif', mimeType: 'image/gif' }, 'image'],
    [{ name: 'a.webp', mimeType: 'image/webp' }, 'image'],
    [{ name: 'logo.svg', mimeType: 'image/svg+xml' }, 'image'],
    [{ name: 'a.pdf', mimeType: 'application/pdf' }, 'pdf'],
    [{ name: 'notes.txt', mimeType: 'text/plain; charset=utf-8' }, 'text'],
    [{ name: 'data.csv', mimeType: 'text/csv' }, 'csv'],
    [{ name: 'data.csv', mimeType: 'application/vnd.ms-excel' }, 'csv'],
    // Office files are asked of the storage preview door (objectstack#42549),
    // which keeps the list of types it converts; see the door's own pins below.
    [{ name: 'report.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }, 'office'],
    [{ name: 'sheet.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, 'office'],
    [{ name: 'deck.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }, 'office'],
    [{ name: 'old.doc', mimeType: 'application/msword' }, 'office'],
    [{ name: 'page.html', mimeType: 'text/html' }, 'unsupported'],
    // A declared HTML type wins over a harmless-looking name, and the name wins
    // over a declared plain-text type: neither is ever drawn or framed.
    [{ name: 'page.pdf', mimeType: 'text/html' }, 'unsupported'],
    [{ name: 'page.html', mimeType: 'text/plain' }, 'unsupported'],
    // A PDF name with a non-PDF declared type is not framed as a PDF: it is
    // the door's to judge, and the door converts only its own list.
    [{ name: 'a.pdf', mimeType: 'application/octet-stream' }, 'office'],
    // The name decides only when no type is declared.
    [{ name: 'a.pdf' }, 'pdf'],
    [{ name: 'a.PNG' }, 'image'],
    [{ name: 'File' }, 'office'],
  ] as Array<[FilePreviewItem, string]>)('%o → %s', (file, kind) => {
    expect(filePreviewKind(file)).toBe(kind);
  });
});

describe('FilePreviewDialog — the four views (objectstack#36442)', () => {
  it('draws an image through an img element, from the resolved link', async () => {
    renderDialog({ files: [{ name: 'a.png', mimeType: 'image/png' }], resolveUrl: async () => 'https://store.example/a.png?sig=1' });
    expect(await viewOf()).toBe('image');
    const img = screen.getByRole('img', { name: 'a.png' }) as HTMLImageElement;
    expect(img.src).toBe('https://store.example/a.png?sig=1');
  });

  it('draws an SVG only through an img element: no inline svg, no iframe, no object', async () => {
    const fetchSpy = vi.fn();
    renderDialog({
      files: [{ name: 'logo.svg', mimeType: 'image/svg+xml' }],
      resolveUrl: async () => 'https://store.example/logo.svg',
      fetchImpl: fetchSpy,
    });
    expect(await viewOf()).toBe('image');
    const dialog = screen.getByTestId('file-preview-dialog');
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe('https://store.example/logo.svg');
    expect(dialog.querySelector('iframe, object, embed')).toBeNull();
    // The dialog's own icons are lucide `svg`s; none carries the file.
    dialog.querySelectorAll('svg').forEach((svg) => expect(svg.getAttribute('aria-hidden')).toBe('true'));
    // The bytes are never fetched into the page.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('frames a PDF on the desktop', async () => {
    renderDialog({ files: [{ name: 'contract.pdf', mimeType: 'application/pdf' }], resolveUrl: async () => '/api/v1/storage/_local/raw/tok' });
    expect(await viewOf()).toBe('pdf');
    const frame = frameOf()!;
    expect(frame.getAttribute('title')).toBe('contract.pdf');
    expect(frame.getAttribute('src')).toBe('/api/v1/storage/_local/raw/tok');
  });

  it('on a phone, a PDF is offered in a new tab (the system viewer), never framed', async () => {
    vi.stubGlobal('innerWidth', 375);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderDialog({ files: [{ name: 'contract.pdf', mimeType: 'application/pdf' }], resolveUrl: async () => 'https://store.example/c.pdf' });
    expect(await viewOf()).toBe('pdf-outside');
    expect(screen.getByTestId('file-preview-dialog').querySelector('iframe')).toBeNull();
    const view = screen.getByTestId('file-preview-dialog').querySelector('[data-preview-state="pdf-outside"]') as HTMLElement;
    fireEvent.click(within(view).getByRole('button', { name: 'Open in new tab' }));
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://store.example/c.pdf', '_blank', 'noopener,noreferrer'));
  });

  it('on a phone, an image and a text file still preview in the page', async () => {
    vi.stubGlobal('innerWidth', 375);
    const fetchImpl = vi.fn(async () => textResponse('hello'));
    renderDialog({
      files: [{ name: 'a.png', mimeType: 'image/png' }, { name: 'n.txt', mimeType: 'text/plain' }],
      resolveUrl: async (f) => `https://store.example/${f.name}`,
      fetchImpl,
    });
    expect(await viewOf()).toBe('image');
  });

  it('reads plain text through the resolved link and draws it as text, not markup', async () => {
    const fetchImpl = vi.fn(async () => textResponse('line one\n<script>window.__x = 1</script>\n<b>bold</b>'));
    renderDialog({ files: [{ name: 'notes.txt', mimeType: 'text/plain' }], resolveUrl: async () => 'https://store.example/notes.txt', fetchImpl });
    expect(await viewOf()).toBe('text');
    expect(fetchImpl).toHaveBeenCalledWith('https://store.example/notes.txt', expect.anything());
    const dialog = screen.getByTestId('file-preview-dialog');
    expect(dialog.querySelector('pre')?.textContent).toContain('<script>window.__x = 1</script>');
    expect(dialog.querySelector('script, b')).toBeNull();
    expect((window as unknown as { __x?: number }).__x).toBeUndefined();
  });

  it('reads a GBK CSV with the import wizard\'s decoder and draws a table', async () => {
    // 「姓名,城市\n张三,北京\n」 in GBK, as zh-CN Excel saves a CSV.
    const gbk = new Uint8Array([208, 213, 195, 251, 44, 179, 199, 202, 208, 10, 213, 197, 200, 253, 44, 177, 177, 190, 169, 10]);
    const fetchImpl = vi.fn(async () => textResponse(gbk));
    renderDialog({ files: [{ name: 'people.csv', mimeType: 'text/csv' }], resolveUrl: async () => 'https://store.example/p.csv', fetchImpl });
    expect(await viewOf()).toBe('csv');
    expect(screen.getByRole('columnheader', { name: '姓名' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '北京' })).toBeInTheDocument();
  });

  it('shows the first 1000 rows of a long CSV and says so', async () => {
    const csv = ['id,name', ...Array.from({ length: 1500 }, (_, i) => `${i},n${i}`)].join('\n');
    const fetchImpl = vi.fn(async () => textResponse(csv));
    renderDialog({ files: [{ name: 'big.csv', mimeType: 'text/csv' }], resolveUrl: async () => 'https://store.example/b.csv', fetchImpl });
    expect(await viewOf()).toBe('csv');
    expect(screen.getByText('Showing the first 1000 rows.')).toBeInTheDocument();
    // Header row + 1000 data rows.
    expect(screen.getAllByRole('row')).toHaveLength(1001);
  });
});

describe('FilePreviewDialog — download only, and too large (objectstack#36442)', () => {
  // An Office file with neither a stable storage URL nor an id has no preview
  // door to ask: it is download only, as before the door existed.
  it.each([
    ['report.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['sheet.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['deck.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    ['page.html', 'text/html'],
  ])('%s offers the download only: nothing is resolved, fetched or framed', async (name, mimeType) => {
    const resolveUrl = vi.fn(async () => 'https://store.example/x');
    const fetchImpl = vi.fn();
    const onDownload = vi.fn();
    renderDialog({ files: [{ name, mimeType }], resolveUrl, fetchImpl, onDownload });
    expect(await viewOf()).toBe('unsupported');
    expect(screen.getByText('This file type cannot be previewed. Please download it.')).toBeInTheDocument();
    const dialog = screen.getByTestId('file-preview-dialog');
    expect(dialog.querySelector('iframe, img, pre, table')).toBeNull();
    expect(resolveUrl).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    const view = dialog.querySelector('[data-preview-state="unsupported"]') as HTMLElement;
    fireEvent.click(within(view).getByRole('button', { name: 'Download' }));
    expect(onDownload).toHaveBeenCalledWith(expect.objectContaining({ name }), 0);
  });

  it.each([
    ['photo.png', 'image/png', 20 * MB + 1],
    ['scan.pdf', 'application/pdf', 20 * MB + 1],
    ['log.txt', 'text/plain', 2 * MB + 1],
    ['rows.csv', 'text/csv', 2 * MB + 1],
  ])('%s past its limit shows "too large" with a download, and nothing is read', async (name, mimeType, size) => {
    const resolveUrl = vi.fn(async () => 'https://store.example/x');
    const fetchImpl = vi.fn();
    const onDownload = vi.fn();
    renderDialog({ files: [{ name, mimeType, size }], resolveUrl, fetchImpl, onDownload });
    expect(await viewOf()).toBe('too-large');
    expect(screen.getByText('This file is too large to preview. Please download it.')).toBeInTheDocument();
    expect(resolveUrl).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    const view = screen.getByTestId('file-preview-dialog').querySelector('[data-preview-state="too-large"]') as HTMLElement;
    fireEvent.click(within(view).getByRole('button', { name: 'Download' }));
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('CONTROL: at exactly its limit a file still previews', async () => {
    renderDialog({ files: [{ name: 'photo.png', mimeType: 'image/png', size: 20 * MB }], resolveUrl: async () => 'https://store.example/p.png' });
    expect(await viewOf()).toBe('image');
  });

  it('a text file whose size was not declared is judged on the bytes it answers', async () => {
    const fetchImpl = vi.fn(async () => textResponse(new Uint8Array(2 * MB + 10)));
    renderDialog({ files: [{ name: 'huge.txt', mimeType: 'text/plain' }], resolveUrl: async () => 'https://store.example/h.txt', fetchImpl });
    expect(await viewOf()).toBe('too-large');
  });
});

describe('FilePreviewDialog — the refusal is the download\'s refusal (objectstack#36442)', () => {
  it('a resolveUrl rejection is shown with its own message, for every view', async () => {
    const resolveUrl = vi.fn(async () => {
      throw new Error("You don't have access to download this attachment.");
    });
    renderDialog({ files: [{ name: 'a.pdf', mimeType: 'application/pdf' }], resolveUrl });
    expect(await viewOf()).toBe('error');
    expect(screen.getByRole('alert')).toHaveTextContent("You don't have access to download this attachment.");
    expect(screen.getByTestId('file-preview-dialog').querySelector('iframe')).toBeNull();
  });

  it('by default, the stable storage endpoint is asked without following its redirect; a 403 is refused', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ success: false, error: { code: 'FILE_DOWNLOAD_DENIED' } }), { status: 403 }));
    renderDialog({ files: [{ name: 'a.png', mimeType: 'image/png', url: '/api/v1/storage/files/f1' }], fetchImpl });
    expect(await viewOf()).toBe('error');
    expect(screen.getByRole('alert')).toHaveTextContent('You do not have access to this file.');
    expect(fetchImpl).toHaveBeenCalledWith('/api/v1/storage/files/f1?purpose=view', expect.objectContaining({ redirect: 'manual' }));
    expect(screen.getByTestId('file-preview-dialog').querySelector('img')).toBeNull();
  });

  it('CONTROL: by default, a redirect (a grant) previews the stable URL itself', async () => {
    const fetchImpl = vi.fn(async () => REDIRECT);
    renderDialog({ files: [{ name: 'a.png', mimeType: 'image/png', url: '/api/v1/storage/files/f1' }], fetchImpl });
    expect(await viewOf()).toBe('image');
    expect((screen.getByRole('img', { name: 'a.png' }) as HTMLImageElement).getAttribute('src')).toBe('/api/v1/storage/files/f1?purpose=view');
  });

  it('a 403 on the text read is the same refusal', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 403 }));
    renderDialog({ files: [{ name: 'n.txt', mimeType: 'text/plain' }], resolveUrl: async () => 'https://store.example/n.txt', fetchImpl });
    expect(await viewOf()).toBe('error');
    expect(screen.getByRole('alert')).toHaveTextContent('You do not have access to this file.');
  });

  it('a read the browser blocks (a bucket without CORS) offers the new tab', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    renderDialog({ files: [{ name: 'p.csv', mimeType: 'text/csv' }], resolveUrl: async () => 'https://bucket.example/p.csv?sig=1', fetchImpl });
    expect(await viewOf()).toBe('blocked');
    const view = screen.getByTestId('file-preview-dialog').querySelector('[data-preview-state="blocked"]') as HTMLElement;
    fireEvent.click(within(view).getByRole('button', { name: 'Open in new tab' }));
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://bucket.example/p.csv?sig=1', '_blank', 'noopener,noreferrer'));
  });
});

describe('FilePreviewDialog — previous, next, download, new tab (objectstack#36442)', () => {
  const files: FilePreviewItem[] = [
    { id: 'f1', name: 'a.png', mimeType: 'image/png' },
    { id: 'f2', name: 'b.pdf', mimeType: 'application/pdf' },
    { id: 'f3', name: 'c.docx', mimeType: 'application/msword' },
  ];

  it('previous and next walk the set and wrap; the arrow keys do the same', () => {
    const onIndexChange = vi.fn();
    renderDialog({ files, index: 0, onIndexChange, resolveUrl: async (f) => `https://s/${f.id}` });
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next file' }));
    expect(onIndexChange).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: 'Previous file' }));
    expect(onIndexChange).toHaveBeenLastCalledWith(2);
    fireEvent.keyDown(screen.getByTestId('file-preview-dialog'), { key: 'ArrowRight' });
    expect(onIndexChange).toHaveBeenLastCalledWith(1);
  });

  it('in a right-to-left page the left arrow key is the next one (objectstack#44399)', () => {
    const onIndexChange = vi.fn();
    renderDialog({ files, index: 0, onIndexChange, resolveUrl: async (f) => `https://s/${f.id}` });
    const dialog = screen.getByTestId('file-preview-dialog');
    dialog.style.direction = 'rtl';
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(onIndexChange).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(onIndexChange).toHaveBeenLastCalledWith(2);
  });

  it('each file gets its own view and its own link as the index moves', async () => {
    const resolveUrl = vi.fn(async (f: FilePreviewItem) => `https://s/${f.id}`);
    const { rerender } = renderDialog({ files, index: 0, resolveUrl });
    expect(await viewOf()).toBe('image');
    rerender(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <FilePreviewDialog files={files} index={1} open onOpenChange={() => {}} resolveUrl={resolveUrl} />
      </I18nProvider>,
    );
    await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('https://s/f2'));
    expect(screen.getByTestId('file-preview-dialog').querySelector('img')).toBeNull();
  });

  it('a single file draws no previous / next', () => {
    renderDialog({ files: [files[0]!], resolveUrl: async () => 'https://s/f1' });
    expect(screen.queryByRole('button', { name: 'Next file' })).toBeNull();
    expect(screen.queryByText('1 / 1')).toBeNull();
  });

  it('the header download hands the file to onDownload; the new tab opens the resolved link', async () => {
    const onDownload = vi.fn();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderDialog({ files, index: 1, onDownload, resolveUrl: async (f) => `https://s/${f.id}` });
    const header = screen.getByTestId('file-preview-dialog');
    fireEvent.click(within(header).getAllByRole('button', { name: 'Download' })[0]!);
    expect(onDownload).toHaveBeenCalledWith(files[1], 1);
    fireEvent.click(within(header).getAllByRole('button', { name: 'Open in new tab' })[0]!);
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://s/f2', '_blank', 'noopener,noreferrer'));
  });
});

describe('FileValueAffordance — a file field opens the preview (objectstack#36442)', () => {
  function renderAffordance(value: unknown) {
    return render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <div data-testid="row" onClick={rowClick}>
          <FileValueAffordance view={readFileValue(value)} fallback={<span>none</span>} />
        </div>
      </I18nProvider>,
    );
  }
  const rowClick = vi.fn();

  it('a plain click opens the dialog in the page, on the same link the download uses', async () => {
    rowClick.mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => REDIRECT));
    renderAffordance({ id: 'f9', name: 'scan.pdf', mimeType: 'application/pdf', url: '/api/v1/storage/files/f9' });
    const link = screen.getByRole('link', { name: 'scan.pdf' });
    expect(link.getAttribute('href')).toBe('/api/v1/storage/files/f9');
    fireEvent.click(link);
    expect(await viewOf()).toBe('pdf');
    expect(frameOf()?.getAttribute('src')).toBe('/api/v1/storage/files/f9?purpose=view');
    expect(rowClick).not.toHaveBeenCalled();
    // A click inside the dialog does not reach the row behind it either.
    fireEvent.click(screen.getAllByRole('button', { name: 'Download' })[0]!);
    expect(rowClick).not.toHaveBeenCalled();
  });

  it('a modified click keeps the browser\'s own new tab and opens no dialog', () => {
    renderAffordance({ id: 'f9', name: 'scan.pdf', mimeType: 'application/pdf', url: '/api/v1/storage/files/f9' });
    fireEvent.click(screen.getByRole('link', { name: 'scan.pdf' }), { ctrlKey: true });
    expect(screen.queryByTestId('file-preview-dialog')).toBeNull();
  });

  it('a field file the reader may not download gets the refusal in the preview', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })));
    renderAffordance({ id: 'f9', name: 'scan.png', mimeType: 'image/png', url: '/api/v1/storage/files/f9' });
    fireEvent.click(screen.getByRole('link', { name: 'scan.png' }));
    expect(await viewOf()).toBe('error');
    expect(screen.getByRole('alert')).toHaveTextContent('You do not have access to this file.');
  });

  it('a Word file from a field, on a server with no converter, offers the download only', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: false, error: { code: 'PREVIEW_NOT_CONFIGURED' } }), { status: 404 })),
    );
    renderAffordance({ id: 'f9', name: 'memo.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', url: '/api/v1/storage/files/f9' });
    fireEvent.click(screen.getByRole('link', { name: 'memo.docx' }));
    expect(await viewOf()).toBe('unsupported');
    expect(screen.getByText('This file type cannot be previewed. Please download it.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});


/**
 * objectstack#42549 — Word, Excel and PowerPoint preview as the PDF copy the
 * storage preview door converts, in the existing PDF view. The door keeps the
 * list of types it converts and answers why a file has no copy; each answer
 * is its own state with the download, and the download is always the
 * original file.
 */
describe('FilePreviewDialog — Office through the storage preview door (objectstack#42549)', () => {
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

  function doorRefusal(code: string) {
    return Object.assign(new Error(code), { code });
  }

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (err: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  it.each([
    ['report.docx', DOCX],
    ['sheet.xlsx', XLSX],
    ['deck.pptx', PPTX],
  ])('%s frames the PDF copy on the desktop, never the original', async (name, mimeType) => {
    const resolveUrl = vi.fn(async () => 'https://s/original');
    const resolvePreviewUrl = vi.fn(async () => 'https://s/copy.pdf');
    renderDialog({ files: [{ id: 'f1', name, mimeType }], resolveUrl, resolvePreviewUrl });
    expect(await viewOf()).toBe('office');
    expect(frameOf()?.getAttribute('src')).toBe('https://s/copy.pdf');
    expect(frameOf()?.getAttribute('title')).toBe(name);
    expect(resolveUrl).not.toHaveBeenCalled();
  });

  it('while the door converts, the dialog says it is generating the preview', async () => {
    const pending = deferred<string>();
    renderDialog({ files: [{ id: 'f1', name: 'report.docx', mimeType: DOCX }], resolvePreviewUrl: () => pending.promise });
    const dialog = await screen.findByTestId('file-preview-dialog');
    await waitFor(() => expect(dialog.querySelector('[data-preview-state="generating"]')).not.toBeNull());
    expect(screen.getByText('Generating the preview…')).toBeInTheDocument();
    pending.resolve('https://s/copy.pdf');
    await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('https://s/copy.pdf'));
  });

  it.each([
    ['PREVIEW_SOURCE_TOO_LARGE', 'too-large', 'This file is too large to preview. Please download it.'],
    ['PREVIEW_PASSWORD_PROTECTED', 'password-protected', 'This file is password-protected and cannot be previewed. Please download it.'],
    ['PREVIEW_CONVERSION_FAILED', 'preview-failed', 'A preview of this file could not be generated. Please download it.'],
    ['PREVIEW_CONVERTER_TIMEOUT', 'preview-failed', 'A preview of this file could not be generated. Please download it.'],
    ['PREVIEW_CONVERTER_BUSY', 'converter-busy', 'The preview service is busy. Try again in a moment, or download the file.'],
    ['PREVIEW_CONVERTER_UNREACHABLE', 'converter-busy', 'The preview service is busy. Try again in a moment, or download the file.'],
    ['PREVIEW_LIMIT_REACHED', 'limit-reached', "This month's online previews are used up. Please download the file."],
    ['PREVIEW_TYPE_UNSUPPORTED', 'unsupported', 'This file type cannot be previewed. Please download it.'],
    ['PREVIEW_NOT_CONFIGURED', 'unsupported', 'This file type cannot be previewed. Please download it.'],
  ])('the door\'s %s draws %s, with the download of the original', async (code, slot, copy) => {
    const onDownload = vi.fn();
    const file = { id: 'f1', name: 'report.docx', mimeType: DOCX };
    renderDialog({
      files: [file],
      onDownload,
      resolvePreviewUrl: async () => {
        throw doorRefusal(code);
      },
    });
    expect(await viewOf()).toBe(slot);
    expect(screen.getByText(copy)).toBeInTheDocument();
    expect(frameOf()).toBeNull();
    const view = screen.getByTestId('file-preview-dialog').querySelector(`[data-preview-state="${slot}"]`) as HTMLElement;
    fireEvent.click(within(view).getByRole('button', { name: 'Download' }));
    expect(onDownload).toHaveBeenCalledWith(file, 0);
  });

  it('a busy converter offers a retry, which asks the door again', async () => {
    const resolvePreviewUrl = vi
      .fn<(file: FilePreviewItem, index: number) => Promise<string>>()
      .mockRejectedValueOnce(doorRefusal('PREVIEW_CONVERTER_BUSY'))
      .mockResolvedValueOnce('https://s/copy.pdf');
    renderDialog({ files: [{ id: 'f1', name: 'report.docx', mimeType: DOCX }], resolvePreviewUrl });
    expect(await viewOf()).toBe('converter-busy');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('https://s/copy.pdf'));
    expect(resolvePreviewUrl).toHaveBeenCalledTimes(2);
  });

  it('a refusal by the download gate is the download\'s refusal, shown as it is', async () => {
    renderDialog({
      files: [{ id: 'f1', name: 'report.docx', mimeType: DOCX }],
      resolvePreviewUrl: async () => {
        throw Object.assign(new Error("You don't have access to download this attachment."), {
          cause: { code: 'ATTACHMENT_DOWNLOAD_DENIED' },
        });
      },
    });
    expect(await viewOf()).toBe('error');
    expect(screen.getByRole('alert')).toHaveTextContent("You don't have access to download this attachment.");
    expect(frameOf()).toBeNull();
  });

  it('the download is the original file even once the PDF copy is framed', async () => {
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.getAttribute('href') ?? '');
    });
    renderDialog({
      files: [{ id: 'f1', name: 'report.docx', mimeType: DOCX }],
      resolveUrl: async () => 'https://s/original.docx',
      resolvePreviewUrl: async () => 'https://s/copy.pdf',
    });
    expect(await viewOf()).toBe('office');
    fireEvent.click(within(screen.getByTestId('file-preview-dialog')).getAllByRole('button', { name: 'Download' })[0]!);
    await waitFor(() => expect(clicked).toEqual(['https://s/original.docx']));
  });

  it('once the door says no converter is configured, the next Office file is download only without asking', async () => {
    const files: FilePreviewItem[] = [
      { id: 'f1', name: 'a.docx', mimeType: DOCX },
      { id: 'f2', name: 'b.xlsx', mimeType: XLSX },
    ];
    const resolvePreviewUrl = vi.fn(async () => {
      throw doorRefusal('PREVIEW_NOT_CONFIGURED');
    });
    const { rerender } = renderDialog({ files, resolvePreviewUrl });
    expect(await viewOf()).toBe('unsupported');
    rerender(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <FilePreviewDialog files={files} index={1} open onOpenChange={() => {}} resolvePreviewUrl={resolvePreviewUrl} />
      </I18nProvider>,
    );
    expect(await viewOf()).toBe('unsupported');
    expect(screen.getByText('This file type cannot be previewed. Please download it.')).toBeInTheDocument();
    expect(resolvePreviewUrl).toHaveBeenCalledTimes(1);
  });

  it('on a phone, the PDF copy opens in a new tab from the click itself', async () => {
    vi.stubGlobal('innerWidth', 375);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderDialog({ files: [{ id: 'f1', name: 'deck.pptx', mimeType: PPTX }], resolvePreviewUrl: async () => 'https://s/copy.pdf' });
    expect(await viewOf()).toBe('pdf-outside');
    expect(frameOf()).toBeNull();
    const view = screen.getByTestId('file-preview-dialog').querySelector('[data-preview-state="pdf-outside"]') as HTMLElement;
    fireEvent.click(within(view).getByRole('button', { name: 'Open in new tab' }));
    // Synchronous: a phone's browser opens a tab only inside the gesture.
    expect(openSpy).toHaveBeenCalledWith('https://s/copy.pdf', '_blank', 'noopener,noreferrer');
  });

  it('a workbook copy cut to its first rows says so above the frame (objectstack#42573)', async () => {
    renderDialog({
      files: [{ id: 'f1', name: 'ledger.xlsx', mimeType: XLSX }],
      resolvePreviewUrl: async () => ({ url: 'https://s/copy.pdf', truncation: { maxSheetRows: 1000, maxWorkbookRows: 10000 } }),
    });
    expect(await viewOf()).toBe('office');
    expect(frameOf()?.getAttribute('src')).toBe('https://s/copy.pdf');
    expect(
      screen.getByText('Showing the first 1000 rows of each sheet. Download the file for the full content.'),
    ).toBeInTheDocument();
  });

  it('a whole copy, as a bare link or an answer without truncation, carries no such line (objectstack#42573)', async () => {
    const files: FilePreviewItem[] = [
      { id: 'f1', name: 'a.xlsx', mimeType: XLSX },
      { id: 'f2', name: 'b.xlsx', mimeType: XLSX },
    ];
    const resolvePreviewUrl = vi.fn(async (file: FilePreviewItem) =>
      file.id === 'f1' ? 'https://s/a.pdf' : { url: 'https://s/b.pdf' },
    );
    const { rerender } = renderDialog({ files, resolvePreviewUrl });
    expect(await viewOf()).toBe('office');
    expect(document.querySelector('[data-preview-truncation]')).toBeNull();
    rerender(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <FilePreviewDialog files={files} index={1} open onOpenChange={() => {}} resolvePreviewUrl={resolvePreviewUrl} />
      </I18nProvider>,
    );
    await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('https://s/b.pdf'));
    expect(document.querySelector('[data-preview-truncation]')).toBeNull();
  });

  it('on a phone, the cut copy says so beside the new-tab button (objectstack#42573)', async () => {
    vi.stubGlobal('innerWidth', 375);
    renderDialog({
      files: [{ id: 'f1', name: 'ledger.xlsx', mimeType: XLSX }],
      resolvePreviewUrl: async () => ({ url: 'https://s/copy.pdf', truncation: { maxSheetRows: 500, maxWorkbookRows: 2000 } }),
    });
    expect(await viewOf()).toBe('pdf-outside');
    const view = screen.getByTestId('file-preview-dialog').querySelector('[data-preview-state="pdf-outside"]') as HTMLElement;
    expect(within(view).getByText('Showing the first 500 rows of each sheet. Download the file for the full content.')).toBeInTheDocument();
  });

  it('previous and next across an image, a PDF and a docx never draw one file\'s answer for another', async () => {
    const files: FilePreviewItem[] = [
      { id: 'f1', name: 'a.png', mimeType: 'image/png' },
      { id: 'f2', name: 'b.pdf', mimeType: 'application/pdf' },
      { id: 'f3', name: 'c.docx', mimeType: DOCX },
    ];
    const copy = deferred<string>();
    const resolveUrl = vi.fn(async (f: FilePreviewItem) => `https://s/${f.id}`);
    const resolvePreviewUrl = vi.fn(() => copy.promise);
    const at = (index: number) => (
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <FilePreviewDialog files={files} index={index} open onOpenChange={() => {}} resolveUrl={resolveUrl} resolvePreviewUrl={resolvePreviewUrl} />
      </I18nProvider>
    );
    const { rerender } = renderDialog({ files, index: 2, resolveUrl, resolvePreviewUrl });
    const dialog = await screen.findByTestId('file-preview-dialog');
    await waitFor(() => expect(dialog.querySelector('[data-preview-state="generating"]')).not.toBeNull());
    // Moved on to the PDF while the docx converts; the docx's answer arrives late.
    rerender(at(1));
    await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('https://s/f2'));
    copy.resolve('https://s/c-copy.pdf');
    await new Promise((r) => setTimeout(r, 20));
    expect(frameOf()?.getAttribute('src')).toBe('https://s/f2');
    expect(dialog.querySelector('[data-preview-state="pdf"]')).not.toBeNull();
    // Back to the image, then the docx: each draws its own.
    rerender(at(0));
    await waitFor(() => expect((screen.getByRole('img', { name: 'a.png' }) as HTMLImageElement).getAttribute('src')).toBe('https://s/f1'));
    expect(frameOf()).toBeNull();
    rerender(at(2));
    await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('https://s/c-copy.pdf'));
    expect(dialog.querySelector('[data-preview-state="office"]')).not.toBeNull();
  });

  /**
   * objectstack#42570 — the door never waits for a conversion: it answers
   * "generating", and the dialog asks again until it is ready, refused, or out
   * of time.
   */
  describe('while the door answers "generating", the dialog asks again', () => {
    const GENERATING = { status: 'generating' as const, retryAfterSeconds: 2, giveUpAfterSeconds: 5 };
    const READY = { status: 'ready' as const, url: 'https://s/copy.pdf' };
    const files = [
      { id: 'f1', name: 'a.docx', mimeType: DOCX },
      { id: 'f2', name: 'b.docx', mimeType: DOCX },
    ];
    const drawn = () => screen.getByTestId('file-preview-dialog').querySelector('[data-preview-state]')?.getAttribute('data-preview-state');
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('generating, then ready: one ask per interval, and the copy is remembered', async () => {
      const resolvePreviewUrl = vi.fn().mockResolvedValueOnce(GENERATING).mockResolvedValueOnce(GENERATING).mockResolvedValue(READY);
      renderDialog({ files, resolvePreviewUrl });
      await pass(0);
      // Said at once, not after the slow-answer delay.
      expect(drawn()).toBe('generating');
      await pass(1999);
      expect(resolvePreviewUrl).toHaveBeenCalledTimes(1);
      await pass(1);
      expect(resolvePreviewUrl).toHaveBeenCalledTimes(2);
      expect(drawn()).toBe('generating');
      await pass(2000);
      expect(drawn()).toBe('office');
      expect(frameOf()?.getAttribute('src')).toBe('https://s/copy.pdf');
      await pass(20_000);
      expect(resolvePreviewUrl).toHaveBeenCalledTimes(3);
    });

    it('generating, then a refusal: its own state, and no further ask', async () => {
      const resolvePreviewUrl = vi.fn().mockResolvedValueOnce(GENERATING).mockRejectedValue(doorRefusal('PREVIEW_PASSWORD_PROTECTED'));
      renderDialog({ files, resolvePreviewUrl });
      await pass(2000);
      expect(drawn()).toBe('password-protected');
      await pass(20_000);
      expect(resolvePreviewUrl).toHaveBeenCalledTimes(2);
    });

    it('past the time the door gives it: the busy state, whose retry starts over', async () => {
      const resolvePreviewUrl = vi.fn(async (): Promise<typeof GENERATING | typeof READY> => GENERATING);
      renderDialog({ files, resolvePreviewUrl });
      await pass(4999);
      expect(drawn()).toBe('generating');
      await pass(1);
      expect(drawn()).toBe('converter-busy');
      // 0 s, 2 s, 4 s, and the last one on the ceiling.
      expect(resolvePreviewUrl).toHaveBeenCalledTimes(4);
      await pass(20_000);
      expect(resolvePreviewUrl).toHaveBeenCalledTimes(4);

      resolvePreviewUrl.mockResolvedValue(READY);
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await pass(0);
      expect(drawn()).toBe('office');
    });

    it('closing the dialog stops the asking', async () => {
      const resolvePreviewUrl = vi.fn(async () => GENERATING);
      const at = (open: boolean) => (
        <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
          <FilePreviewDialog files={files} index={0} open={open} onOpenChange={() => {}} resolvePreviewUrl={resolvePreviewUrl} />
        </I18nProvider>
      );
      const { rerender } = render(at(true));
      await pass(0);
      rerender(at(false));
      await pass(20_000);
      expect(resolvePreviewUrl).toHaveBeenCalledTimes(1);
    });

    it('moving to another file stops the first one\'s asking, and draws no answer of one for the other', async () => {
      const resolvePreviewUrl = vi.fn(async (file: FilePreviewItem) => (file.id === 'f1' ? GENERATING : { status: 'ready' as const, url: 'https://s/b.pdf' }));
      const at = (index: number) => (
        <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
          <FilePreviewDialog files={files} index={index} open onOpenChange={() => {}} resolvePreviewUrl={resolvePreviewUrl} />
        </I18nProvider>
      );
      const { rerender } = render(at(0));
      await pass(0);
      expect(drawn()).toBe('generating');
      rerender(at(1));
      await pass(20_000);
      expect(frameOf()?.getAttribute('src')).toBe('https://s/b.pdf');
      expect(resolvePreviewUrl.mock.calls.map(([f]) => f.id)).toEqual(['f1', 'f2']);
    });
  });

  describe('by default, the door\'s JSON route beside the stable storage endpoint', () => {
    const file = { id: 'f9', name: 'memo.docx', mimeType: DOCX, url: '/api/v1/storage/files/f9' };
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const ready = (extra = {}) => json(200, { success: true, data: { status: 'ready', url: '/raw/copy-f9', ...extra } });

    it('is asked, and the link it answers is framed', async () => {
      const fetchImpl = vi.fn(async () => ready());
      renderDialog({ files: [file], fetchImpl });
      expect(await viewOf()).toBe('office');
      expect(fetchImpl).toHaveBeenCalledWith('/api/v1/storage/files/f9/preview/url', expect.anything());
      expect(frameOf()?.getAttribute('src')).toBe('/raw/copy-f9');
    });

    it('a cut workbook says so, with no host wiring at all (objectstack#42570)', async () => {
      renderDialog({ files: [file], fetchImpl: vi.fn(async () => ready({ truncation: { maxSheetRows: 1000, maxWorkbookRows: 10000 } })) });
      expect(await viewOf()).toBe('office');
      expect(screen.getByText('Showing the first 1000 rows of each sheet. Download the file for the full content.')).toBeInTheDocument();
    });

    it('a 202 "generating" is asked again', async () => {
      const fetchImpl = vi
        .fn()
        .mockImplementationOnce(async () => json(202, { success: true, data: { status: 'generating', retryAfterSeconds: 0.02, giveUpAfterSeconds: 40 } }))
        .mockImplementation(async () => ready());
      renderDialog({ files: [file], fetchImpl });
      await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('/raw/copy-f9'));
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('a success with no link in it is a failed load, never a frame without a source', async () => {
      renderDialog({ files: [file], fetchImpl: vi.fn(async () => json(200, { success: true, data: {} })) });
      expect(await viewOf()).toBe('error');
      expect(frameOf()).toBeNull();
    });

    it('on a phone, the new tab points at the link it answers', async () => {
      vi.stubGlobal('innerWidth', 375);
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
      renderDialog({ files: [file], fetchImpl: vi.fn(async () => ready()) });
      expect(await viewOf()).toBe('pdf-outside');
      const view = screen.getByTestId('file-preview-dialog').querySelector('[data-preview-state="pdf-outside"]') as HTMLElement;
      fireEvent.click(within(view).getByRole('button', { name: 'Open in new tab' }));
      expect(openSpy).toHaveBeenCalledWith('/raw/copy-f9', '_blank', 'noopener,noreferrer');
    });

    it('a reader the download refuses gets the download\'s refusal', async () => {
      renderDialog({ files: [file], fetchImpl: vi.fn(async () => json(403, { success: false, error: { code: 'FILE_DOWNLOAD_DENIED' } })) });
      expect(await viewOf()).toBe('error');
      expect(screen.getByRole('alert')).toHaveTextContent('You do not have access to this file.');
    });

    it.each([
      ['PREVIEW_PASSWORD_PROTECTED', 422, 'password-protected'],
      ['PREVIEW_CONVERTER_BUSY', 503, 'converter-busy'],
      ['PREVIEW_LIMIT_REACHED', 403, 'limit-reached'],
      ['PREVIEW_NOT_CONFIGURED', 404, 'unsupported'],
    ])('the door\'s %s (%d) draws %s', async (code, status, slot) => {
      renderDialog({ files: [file], fetchImpl: vi.fn(async () => json(status, { success: false, error: { code } })) });
      expect(await viewOf()).toBe(slot);
    });

    it('a server older than the door (no such route) leaves the file download only, as before', async () => {
      renderDialog({ files: [file], fetchImpl: vi.fn(async () => new Response('Not Found', { status: 404 })) });
      expect(await viewOf()).toBe('unsupported');
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('CONTROL: a file the server does not have is a failed load, not "unsupported"', async () => {
      renderDialog({ files: [file], fetchImpl: vi.fn(async () => json(404, { success: false, error: { code: 'FILE_NOT_FOUND' } })) });
      expect(await viewOf()).toBe('error');
      expect(screen.getByRole('alert')).toHaveTextContent('The preview could not be loaded.');
    });
  });
});
