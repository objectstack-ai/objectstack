/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The file preview's own PDF view (objectstack#46128): the pages on a light
 * ground, with page, zoom and find in one bar, instead of the browser's viewer
 * and its second toolbar. Drawn by pdf.js, which loads with the first PDF.
 *
 * It draws what pdf.js can read in the page. When it cannot (a bucket without
 * the CORS rule, a password, a damaged file, a browser too old), it calls
 * `onUnavailable` and the dialog draws the PDF as it did before.
 */

import * as React from 'react';
import { Button, cn, Input } from '@object-ui/components';
import { ChevronLeft, ChevronRight, Loader2, Minus, MoveHorizontal, Plus, Search, X } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { loadPdfjs, pdfjsAssetUrls } from './pdfjs.js';

export interface PdfViewProps {
  url: string;
  name: string;
  /** A phone: the pages fill the width, and the bar is the page count alone. */
  compact?: boolean;
  t: (key: string, params?: Record<string, unknown>) => string;
  /** The PDF cannot be drawn here: draw it another way. */
  onUnavailable: () => void;
  /** The open document, and `null` when it closes: what a print reads. */
  onDocument?: (pdf: PDFDocumentProxy | null) => void;
}

type PdfjsViewerModule = Awaited<ReturnType<typeof loadPdfjs>>['viewer'];

interface Live {
  viewer: InstanceType<PdfjsViewerModule['PDFViewer']>;
  bus: InstanceType<PdfjsViewerModule['EventBus']>;
}

/** The view's zoom limits; pdf.js's own go to 10 %, where nothing is legible. */
const MIN_SCALE = 0.25;
const MAX_SCALE = 5;
/** pdf.js's `AnnotationMode.ENABLE`: links work, a form is shown and not filled. */
const SHOW_ANNOTATIONS = 1;
/** pdf.js's `LinkTarget.BLANK`: a link in a PDF never replaces the console. */
const LINK_TARGET_BLANK = 2;
/** pdf.js's `FindState.NOT_FOUND`. */
const FIND_NOT_FOUND = 1;

/**
 * The part of pdf.js's stylesheet this view uses. Its own file also styles
 * `.sidebar`, `.dialog` and other names the console has, so it is not loaded.
 */
const PDF_CSS = `
.os-pdf .pdfViewer { padding-bottom: 72px; }
.os-pdf .page { --user-unit: 1; --total-scale-factor: calc(var(--scale-factor) * var(--user-unit)); --scale-round-x: 1px; --scale-round-y: 1px; position: relative; direction: ltr; margin: 20px auto 0; overflow: visible; background-color: #fff; box-shadow: 0 1px 3px rgb(0 0 0 / .12), 0 8px 24px rgb(0 0 0 / .08); }
.os-pdf-compact .page { margin-top: 12px; }
.os-pdf-compact .pdfViewer { padding-bottom: 56px; }
.os-pdf .canvasWrapper { overflow: hidden; width: 100%; height: 100%; }
.os-pdf .canvasWrapper canvas { position: absolute; top: 0; left: 0; margin: 0; display: block; width: 100%; height: 100%; max-width: none; contain: content; }
.os-pdf .textLayer { color-scheme: only light; position: absolute; text-align: initial; inset: 0; overflow: clip; line-height: 1; letter-spacing: normal; word-spacing: normal; -webkit-text-size-adjust: none; text-size-adjust: none; forced-color-adjust: none; transform-origin: 0 0; z-index: 0; --min-font-size: 1; --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size)); --min-font-size-inv: calc(1 / var(--min-font-size)); }
.os-pdf .textLayer :is(span, br) { color: transparent; position: absolute; white-space: pre; cursor: text; transform-origin: 0% 0%; user-select: text; -webkit-user-select: text; }
.os-pdf .textLayer > :not(.markedContent), .os-pdf .textLayer .markedContent span:not(.markedContent) { z-index: 1; --font-height: 0; font-size: calc(var(--text-scale-factor) * var(--font-height)); --scale-x: 1; --rotate: 0deg; transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv)); }
.os-pdf .textLayer .markedContent { display: contents; }
.os-pdf .textLayer .highlight { margin: -1px; padding: 1px; border-radius: 3px; background-color: rgb(250 204 21 / .45); }
.os-pdf .textLayer .highlight.appended { position: initial; }
.os-pdf .textLayer .highlight.selected { background-color: rgb(249 115 22 / .55); scroll-margin-top: 80px; }
.os-pdf .textLayer ::selection { background: rgb(37 99 235 / .3); color: transparent; }
.os-pdf .textLayer br::selection { background: transparent; }
.os-pdf .textLayer .endOfContent { display: block; position: absolute; inset: 100% 0 0; z-index: 0; cursor: default; user-select: none; -webkit-user-select: none; }
.os-pdf .textLayer.selecting .endOfContent { top: 0; }
.os-pdf .annotationLayer { color-scheme: only light; position: absolute; top: 0; left: 0; pointer-events: none; transform-origin: 0 0; }
.os-pdf .annotationLayer section { position: absolute; text-align: initial; pointer-events: auto; box-sizing: border-box; transform-origin: 0 0; user-select: none; }
.os-pdf .annotationLayer .linkAnnotation > a { position: absolute; inset: 0; }
.os-pdf .annotationLayer .popupAnnotation, .os-pdf .annotationLayer [hidden] { display: none; }
`;

export function PdfView({ url, name, compact = false, t, onUnavailable, onDocument }: PdfViewProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const live = React.useRef<Live | null>(null);
  const [pages, setPages] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [percent, setPercent] = React.useState(100);
  const [finding, setFinding] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [found, setFound] = React.useState<{ current: number; total: number; none: boolean }>({ current: 0, total: 0, none: false });
  // Read through a ref: a caller's fresh closure must not reopen the document.
  const latest = React.useRef({ onUnavailable, onDocument });
  React.useEffect(() => {
    latest.current = { onUnavailable, onDocument };
  });

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let closed = false;
    const abort = new AbortController();
    let task: { destroy(): Promise<void> } | undefined;
    let resize: ResizeObserver | undefined;
    // `auto` follows the window; a zoom the reader chose does not.
    let follow: string | null = compact ? 'page-width' : 'auto';

    (async () => {
      const { core, viewer: ui } = await loadPdfjs();
      if (closed) return;
      const loading = core.getDocument({
        url,
        ...pdfjsAssetUrls(),
        // One read: the link is signed for a short time, so a page asked for
        // later could be refused.
        disableRange: true,
      });
      task = loading;
      const pdf = await loading.promise;
      if (closed) return;
      const bus = new ui.EventBus();
      const linkService = new ui.PDFLinkService({ eventBus: bus, externalLinkTarget: LINK_TARGET_BLANK });
      const findController = new ui.PDFFindController({ eventBus: bus, linkService });
      const viewer = new ui.PDFViewer({
        container,
        eventBus: bus,
        linkService,
        findController,
        annotationMode: SHOW_ANNOTATIONS,
        removePageBorders: true,
        // Read by the viewer, absent from its typings: it drops the viewer's
        // window and scroll listeners when the preview closes.
        ...{ abortSignal: abort.signal },
      });
      linkService.setViewer(viewer);
      bus.on('pagesinit', () => {
        viewer.currentScaleValue = follow ?? 'auto';
        setPages(pdf.numPages);
      });
      bus.on('pagechanging', (e: { pageNumber: number }) => setPage(e.pageNumber));
      bus.on('scalechanging', (e: { scale: number; presetValue?: string }) => {
        follow = e.presetValue ?? null;
        setPercent(Math.round(e.scale * 100));
      });
      const count = (e: { matchesCount?: { current: number; total: number }; state?: number }) =>
        setFound({
          current: e.matchesCount?.current ?? 0,
          total: e.matchesCount?.total ?? 0,
          none: e.state === FIND_NOT_FOUND,
        });
      bus.on('updatefindmatchescount', count);
      bus.on('updatefindcontrolstate', count);
      viewer.setDocument(pdf);
      linkService.setDocument(pdf, null);
      live.current = { viewer, bus };
      latest.current.onDocument?.(pdf);
      resize = new ResizeObserver(() => {
        if (follow && viewer.pagesCount > 0) viewer.currentScaleValue = follow;
        viewer.update();
      });
      resize.observe(container);
    })().catch(() => {
      if (!closed) latest.current.onUnavailable();
    });

    return () => {
      closed = true;
      resize?.disconnect();
      if (live.current) {
        latest.current.onDocument?.(null);
        // pdf.js types the document as present; `null` is how it is told to let go.
        live.current.viewer.setDocument(null as never);
        live.current = null;
      }
      abort.abort();
      void task?.destroy().catch(() => undefined);
    };
  }, [url, compact]);

  const find = React.useCallback((text: string, step?: 'next' | 'previous') => {
    live.current?.bus.dispatch('find', {
      source: null,
      type: step ? 'again' : '',
      query: text,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: step === 'previous',
      matchDiacritics: false,
    });
  }, []);

  const closeFind = React.useCallback(() => {
    setFinding(false);
    setQuery('');
    setFound({ current: 0, total: 0, none: false });
    live.current?.bus.dispatch('findbarclose', { source: null });
  }, []);

  const goTo = (next: number) => {
    if (live.current && next >= 1 && next <= pages) live.current.viewer.currentPageNumber = next;
  };
  const zoom = (factor: number) => {
    const viewer = live.current?.viewer;
    if (viewer) viewer.currentScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(viewer.currentScale * factor * 100) / 100));
  };
  const fitWidth = () => {
    if (live.current) live.current.viewer.currentScaleValue = 'page-width';
  };

  const toggleFind = () => {
    if (finding) closeFind();
    else setFinding(true);
  };

  const barButton = (label: string, icon: React.ReactNode, onClick: () => void, disabled = false) => (
    <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      {icon}
    </Button>
  );
  const divider = <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />;
  const pageCount = t('fields.filePreview.pageOf', { current: page, total: pages });

  return (
    <div
      className={cn('os-pdf relative size-full', compact && 'os-pdf-compact')}
      onKeyDown={(e) => {
        // Only drawn pages hold text, so the browser's find misses the rest.
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f' && pages > 0) {
          e.preventDefault();
          e.stopPropagation();
          setFinding(true);
        }
      }}
    >
      <style>{PDF_CSS}</style>
      <div
        ref={containerRef}
        tabIndex={0}
        role="document"
        aria-label={name}
        className="absolute inset-0 overflow-auto outline-none"
        data-testid="pdf-pages"
      >
        <div className="pdfViewer" />
      </div>
      {pages === 0 && (
        <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          {t('fields.filePreview.loading')}
        </div>
      )}
      {pages > 0 && compact && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <span className="rounded-full bg-foreground/85 px-3 py-1 text-xs tabular-nums text-background">{pageCount}</span>
        </div>
      )}
      {pages > 0 && !compact && (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 flex flex-col items-center gap-2">
          {finding && (
            <div className="pointer-events-auto flex h-11 items-center gap-1 rounded-xl border bg-background px-2 text-sm shadow-lg" data-testid="pdf-find">
              <Input
                autoFocus
                value={query}
                placeholder={t('fields.filePreview.find')}
                aria-label={t('fields.filePreview.find')}
                className="h-8 w-52"
                onChange={(e) => {
                  setQuery(e.target.value);
                  find(e.target.value);
                }}
                onKeyDown={(e) => {
                  // The arrows move the caret here, not the file; Escape closes
                  // the find, not the preview.
                  e.stopPropagation();
                  if (e.key === 'Enter' && query) find(query, e.shiftKey ? 'previous' : 'next');
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    closeFind();
                  }
                }}
              />
              <span className="min-w-16 px-1 text-center text-xs tabular-nums text-muted-foreground" role="status">
                {query && (found.none ? t('fields.filePreview.findNone') : t('fields.image.counter', { current: found.current, total: found.total }))}
              </span>
              {barButton(t('fields.filePreview.findPrevious'), <ChevronLeft className="size-4" aria-hidden="true" />, () => find(query, 'previous'), !found.total)}
              {barButton(t('fields.filePreview.findNext'), <ChevronRight className="size-4" aria-hidden="true" />, () => find(query, 'next'), !found.total)}
              {barButton(t('fields.filePreview.findClose'), <X className="size-4" aria-hidden="true" />, closeFind)}
            </div>
          )}
          <div className="pointer-events-auto flex h-11 items-center rounded-xl border bg-background px-2 text-sm shadow-lg" data-testid="pdf-bar">
            {barButton(t('fields.filePreview.previousPage'), <ChevronLeft className="size-4" aria-hidden="true" />, () => goTo(page - 1), page <= 1)}
            <span className="px-1.5 tabular-nums">{pageCount}</span>
            {barButton(t('fields.filePreview.nextPage'), <ChevronRight className="size-4" aria-hidden="true" />, () => goTo(page + 1), page >= pages)}
            {divider}
            {barButton(t('fields.filePreview.zoomOut'), <Minus className="size-4" aria-hidden="true" />, () => zoom(1 / 1.2))}
            <span className="min-w-12 text-center tabular-nums">{percent}%</span>
            {barButton(t('fields.filePreview.zoomIn'), <Plus className="size-4" aria-hidden="true" />, () => zoom(1.2))}
            {barButton(t('fields.filePreview.fitWidth'), <MoveHorizontal className="size-4" aria-hidden="true" />, fitWidth)}
            {divider}
            {barButton(t('fields.filePreview.find'), <Search className="size-4" aria-hidden="true" />, toggleFind)}
          </div>
        </div>
      )}
    </div>
  );
}
