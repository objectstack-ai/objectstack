/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46128 — the preview dialog's one header, and its own PDF view:
 * pages, zoom and find in one bar, printing, and the way back to the browser's
 * viewer when pdf.js cannot draw a file.
 *
 * pdf.js itself is stood in for: jsdom has no canvas. What it draws was checked
 * in a browser; these pins hold what the console asks of it.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { FilePreviewDialog, type FilePreviewDialogProps, type FilePreviewItem } from './FilePreviewDialog';

const pdfjs = vi.hoisted(() => {
  type Handler = (event: Record<string, unknown>) => void;
  const state = {
    numPages: 6,
    /** What `getDocument` rejects with, when the file cannot be drawn. */
    refusal: null as Error | null,
    opened: [] as Array<Record<string, unknown>>,
    destroyed: 0,
    asked: [] as Array<Record<string, unknown>>,
    findClosed: 0,
    viewer: null as null | { currentPageNumber: number; currentScale: number; currentScaleValue: string },
  };
  class EventBus {
    handlers = new Map<string, Handler[]>();
    on(name: string, handler: Handler) {
      this.handlers.set(name, [...(this.handlers.get(name) ?? []), handler]);
    }
    dispatch(name: string, event: Record<string, unknown>) {
      if (name === 'find') {
        state.asked.push(event);
        const none = event.query === 'absent';
        this.emit('updatefindcontrolstate', { state: none ? 1 : 0, matchesCount: none ? { current: 0, total: 0 } : { current: 1, total: 3 } });
      }
      if (name === 'findbarclose') state.findClosed += 1;
    }
    emit(name: string, event: Record<string, unknown>) {
      for (const handler of this.handlers.get(name) ?? []) handler(event);
    }
  }
  class PDFLinkService {
    setViewer() {}
    setDocument() {}
  }
  class PDFFindController {}
  class PDFViewer {
    bus: EventBus;
    pagesCount = 0;
    page = 1;
    scale = 1;
    constructor({ eventBus }: { eventBus: EventBus }) {
      this.bus = eventBus;
      state.viewer = this as never;
    }
    setDocument(pdf: { numPages: number } | null) {
      this.pagesCount = pdf?.numPages ?? 0;
      if (pdf) this.bus.emit('pagesinit', {});
    }
    update() {}
    get currentPageNumber() {
      return this.page;
    }
    set currentPageNumber(value: number) {
      this.page = value;
      this.bus.emit('pagechanging', { pageNumber: value });
    }
    get currentScale() {
      return this.scale;
    }
    set currentScale(value: number) {
      this.scale = value;
      this.bus.emit('scalechanging', { scale: value });
    }
    get currentScaleValue() {
      return '';
    }
    set currentScaleValue(value: string) {
      this.scale = value === 'page-width' ? 1.75 : 1.25;
      this.bus.emit('scalechanging', { scale: this.scale, presetValue: value });
    }
  }
  const core = {
    getDocument(options: Record<string, unknown>) {
      state.opened.push(options);
      return {
        promise: state.refusal ? Promise.reject(state.refusal) : Promise.resolve({ numPages: state.numPages }),
        destroy: async () => {
          state.destroyed += 1;
        },
      };
    },
  };
  return { state, module: { core, viewer: { EventBus, PDFLinkService, PDFFindController, PDFViewer } } };
});

vi.mock('./pdfjs.js', () => ({
  loadPdfjs: async () => pdfjs.module,
  pdfjsAssetUrls: () => ({ cMapUrl: '/assets/pdfjs/cmaps/' }),
}));
const printPdf = vi.hoisted(() => vi.fn(async () => undefined as void));
vi.mock('./pdfPrint.js', () => ({ printPdf }));

const PDF: FilePreviewItem = { id: 'f1', name: 'contract.pdf', mimeType: 'application/pdf', size: 2048, detail: 'Li Wei · Dec 27' };

function dialogOf(props: Partial<FilePreviewDialogProps> & { files: FilePreviewItem[] }) {
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <FilePreviewDialog index={0} open onOpenChange={() => {}} resolveUrl={async (f) => `https://s/${f.id}`} {...props} />
    </I18nProvider>
  );
}
const button = (name: string) => within(screen.getByTestId('file-preview-dialog')).getByRole('button', { name });
const bar = () => screen.findByTestId('pdf-bar');

beforeEach(() => {
  Object.assign(pdfjs.state, { numPages: 6, refusal: null, opened: [], destroyed: 0, asked: [], findClosed: 0, viewer: null });
  printPdf.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('FilePreviewDialog — the header (objectstack#46128)', () => {
  it('names the file, its size, and what the caller says about it', () => {
    render(dialogOf({ files: [PDF] }));
    expect(screen.getByRole('heading', { name: 'contract.pdf' })).toBeInTheDocument();
    expect(screen.getByText(/^2(\.0)? KB · Li Wei · Dec 27$/)).toBeInTheDocument();
  });

  it('a file with no size and no detail draws no empty line', () => {
    render(dialogOf({ files: [{ id: 'f1', name: 'a.png', mimeType: 'image/png' }] }));
    expect(screen.getByRole('heading', { name: 'a.png' }).parentElement!.children).toHaveLength(1);
  });
});

describe('FilePreviewDialog — the PDF view (objectstack#46128)', () => {
  it('draws the PDF itself, in one read, and frames nothing', async () => {
    render(dialogOf({ files: [PDF] }));
    expect(await bar()).toHaveTextContent('Page 1 of 6');
    expect(document.querySelector('iframe')).toBeNull();
    expect(pdfjs.state.opened).toEqual([expect.objectContaining({ url: 'https://s/f1', disableRange: true, cMapUrl: '/assets/pdfjs/cmaps/' })]);
  });

  it('the bar turns the page and zooms, and stops at the first and last page', async () => {
    render(dialogOf({ files: [PDF] }));
    await bar();
    expect(button('Previous page')).toBeDisabled();
    fireEvent.click(button('Next page'));
    expect(await bar()).toHaveTextContent('Page 2 of 6');
    act(() => {
      pdfjs.state.viewer!.currentPageNumber = 6;
    });
    expect(button('Next page')).toBeDisabled();
    expect(await bar()).toHaveTextContent('125%');
    fireEvent.click(button('Zoom in'));
    expect(await bar()).toHaveTextContent('150%');
    fireEvent.click(button('Fit to width'));
    expect(await bar()).toHaveTextContent('175%');
  });

  it('Ctrl+F opens the find; it counts, steps, and says when nothing matches', async () => {
    render(dialogOf({ files: [PDF] }));
    await bar();
    fireEvent.keyDown(screen.getByTestId('pdf-pages'), { key: 'f', ctrlKey: true });
    const find = await screen.findByTestId('pdf-find');
    const input = within(find).getByRole('textbox');
    fireEvent.change(input, { target: { value: 'party' } });
    expect(find).toHaveTextContent('1 / 3');
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(pdfjs.state.asked.at(-1)).toMatchObject({ type: 'again', query: 'party', findPrevious: true });
    fireEvent.change(input, { target: { value: 'absent' } });
    expect(within(find).getByRole('status')).not.toHaveTextContent('/');
    expect(within(find).getByRole('status')).not.toBeEmptyDOMElement();
  });

  it('the arrow keys in the find box do not change the file, and Escape closes the find alone', async () => {
    const onIndexChange = vi.fn();
    const onOpenChange = vi.fn();
    render(dialogOf({ files: [PDF, { ...PDF, id: 'f2' }], onIndexChange, onOpenChange }));
    await bar();
    fireEvent.keyDown(screen.getByTestId('pdf-pages'), { key: 'f', metaKey: true });
    const input = within(await screen.findByTestId('pdf-find')).getByRole('textbox');
    fireEvent.keyDown(input, { key: 'ArrowRight' });
    expect(onIndexChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByTestId('pdf-find')).toBeNull();
    expect(pdfjs.state.findClosed).toBe(1);
    expect(onOpenChange).not.toHaveBeenCalled();
    // CONTROL: outside the find, both keys are the dialog's.
    fireEvent.keyDown(screen.getByTestId('pdf-pages'), { key: 'ArrowRight' });
    expect(onIndexChange).toHaveBeenCalledWith(1);
    fireEvent.keyDown(screen.getByTestId('pdf-pages'), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('a file pdf.js cannot draw goes to the browser\'s viewer, with no print of ours', async () => {
    pdfjs.state.refusal = new Error('PasswordException');
    render(dialogOf({ files: [PDF] }));
    await waitFor(() => expect(document.querySelector('iframe')?.getAttribute('src')).toBe('https://s/f1'));
    expect(screen.queryByTestId('pdf-pages')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
  });

  it('moving on to another file lets go of the open document', async () => {
    const files = [PDF, { ...PDF, id: 'f2', name: 'second.pdf' }];
    const { rerender, unmount } = render(dialogOf({ files }));
    await bar();
    rerender(dialogOf({ files, index: 1 }));
    await waitFor(() => expect(pdfjs.state.opened.map((o) => o.url)).toEqual(['https://s/f1', 'https://s/f2']));
    expect(pdfjs.state.destroyed).toBe(1);
    unmount();
    expect(pdfjs.state.destroyed).toBe(2);
  });

  it('on a phone the pages fill the width under a page count, with no bar and no print', async () => {
    vi.stubGlobal('innerWidth', 375);
    render(dialogOf({ files: [PDF, { ...PDF, id: 'f2' }] }));
    expect(await screen.findByText('Page 1 of 6')).toBeInTheDocument();
    expect(screen.queryByTestId('pdf-bar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
    for (const name of ['Previous file', 'Next file', 'Download', 'Open in new tab']) expect(button(name)).toBeInTheDocument();
  });
});

describe('FilePreviewDialog — printing (objectstack#46128)', () => {
  it('is offered once the PDF is open, and prints that document', async () => {
    render(dialogOf({ files: [PDF] }));
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
    await bar();
    fireEvent.click(button('Print'));
    await waitFor(() => expect(printPdf).toHaveBeenCalledWith({ numPages: 6 }, expect.any(Function)));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so when it fails', async () => {
    printPdf.mockRejectedValue(new Error('no memory'));
    render(dialogOf({ files: [PDF] }));
    await bar();
    fireEvent.click(button('Print'));
    await waitFor(() => expect(screen.getByRole('alert')).not.toBeEmptyDOMElement());
  });

  it('an image offers no print', async () => {
    render(dialogOf({ files: [{ id: 'f1', name: 'a.png', mimeType: 'image/png' }] }));
    await screen.findByRole('img', { name: 'a.png' });
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
  });
});
