// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46324 — what the page editor draws a page in, whatever its kind,
 * and the view editor its view (`ViewPreview.tsx`): a preview in which nothing
 * is saved.
 *
 * What a page writes through reaches it by context, so each is replaced here
 * once and a block needs no check of its own:
 *
 * - the data source, on both contexts that carry one: a block composed on the
 *   page reads `SchemaRendererContext`; a react page's own code, an interface
 *   list page and a few console blocks read `useAdapter()`
 *   (`readOnlyCanvasDataSource.ts`);
 * - the upload door of the file, image and avatar fields;
 * - the reader's record-page choices ("Show N empty fields"). With no store a
 *   block keeps the choice itself, until the preview closes;
 * - the action runner, held by `PreviewModeProvider`.
 *
 * ⚠️ A block that writes with a fetch of its own is not stopped here. It asks
 * `usePreviewMode()`, as `RecordAttachmentsPanel` does.
 *
 * Internal to app-shell: not exported from the package root.
 */

import * as React from 'react';
import { toast } from 'sonner';
import {
  AdapterCtx,
  PreviewModeProvider,
  RecordPagePreferencesProvider,
  SchemaRendererProvider,
  type ContextAdapter,
} from '@object-ui/react';
import { UploadProvider } from '@object-ui/fields';
import type { UploadAdapter } from '@object-ui/types';
import { CanvasWriteRefusedError } from '../../readOnlySource.js';
import { canvasRefusalSentence, useReadOnlyCanvasDataSource } from './readOnlyCanvasDataSource.js';

/**
 * A refusal nobody caught: a react page's own code that saves and handles no
 * error. The platform's blocks say theirs. One id, so however often it is
 * pressed the sentence is on screen once.
 */
function sayUncaughtRefusal(event: PromiseRejectionEvent): void {
  if (!(event.reason instanceof CanvasWriteRefusedError)) return;
  event.preventDefault();
  toast.error(event.reason.userMessage, { id: 'canvas-write-refused' });
}

/** How many previews are mounted: a canvas mounts one per block, and they share the one listener. */
let mounted = 0;

export function ReadOnlyPreview({ locale, children }: { locale?: string; children: React.ReactNode }) {
  const dataSource = useReadOnlyCanvasDataSource(locale);
  const sentence = canvasRefusalSentence(locale);
  const uploads = React.useMemo<UploadAdapter>(
    () => ({ name: 'preview', upload: () => Promise.reject(new CanvasWriteRefusedError(sentence)) }),
    [sentence],
  );
  React.useEffect(() => {
    if (mounted === 0) window.addEventListener('unhandledrejection', sayUncaughtRefusal);
    mounted += 1;
    return () => {
      mounted -= 1;
      if (mounted === 0) window.removeEventListener('unhandledrejection', sayUncaughtRefusal);
    };
  }, []);

  const page = (
    <UploadProvider adapter={uploads}>
      <RecordPagePreferencesProvider value={null}>
        <PreviewModeProvider>{children}</PreviewModeProvider>
      </RecordPagePreferencesProvider>
    </UploadProvider>
  );
  // With no adapter mounted there is nothing to write through, and the page
  // keeps what the host gave it.
  if (!dataSource) return page;
  return (
    // The adapter's type names members the read-only source leaves out on
    // purpose; a reader asks for those before it calls them.
    <AdapterCtx.Provider value={dataSource as ContextAdapter}>
      <SchemaRendererProvider dataSource={dataSource}>{page}</SchemaRendererProvider>
    </AdapterCtx.Provider>
  );
}
