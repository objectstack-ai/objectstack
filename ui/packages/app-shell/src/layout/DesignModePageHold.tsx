// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46474 — what else a page of the app can write through while the
 * app is in Design mode (`./designMode.tsx`), past its records' data source
 * (`../views/designModeRecords.tsx`) and its actions (`DesignModeActions`):
 *
 * - **a picked file.** The file, image and avatar fields send the bytes the
 *   moment a file is picked, before any save, through the upload door around
 *   them. That door refuses here, and the field says why where it says any
 *   failed upload;
 * - **a page that is code**: an app's component pages and the shell's own pages
 *   that save ({@link isCodePagePath}). Each writes with calls of its own (a
 *   question to the assistant, an approval, a setting) and has nothing to
 *   design, so the whole page is held: drawn as it is, under one sentence, and
 *   nothing in it can be pressed. A page that hears keys on the window asks
 *   {@link useCodePageHeld} itself: `inert` does not stop those.
 *
 * `ConsoleLayout` puts the sentence among its banners, above the route slot, and
 * `RouteFader`, the element every page already stands in, takes the hold: the
 * page keeps its place in the slot, the inset that scrolls it stays live, and
 * entering or leaving the mode draws no page anew. A page that scrolls in a box
 * of its own is scrolled from outside the hold (`./heldPageScroll.ts`).
 */

import * as React from 'react';
import { useLocation } from 'react-router-dom';
import { UploadProvider, useUpload } from '@object-ui/fields';
import type { UploadAdapter } from '@object-ui/types';
import { cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useDesignModeRecordRefusal } from '../views/designModeRecords.js';
import { CanvasWriteRefusedError } from '../views/readOnlySource.js';
import { isCodePagePath } from './consoleRoutePaths.js';
import { useDesignModeActive } from './designMode.js';

/** Why nothing here can be pressed, over a page or a block that is held whole. */
export function DesignModeHeldNote({ className }: { className?: string }) {
  const { t } = useObjectTranslation();
  return (
    <p role="status" className={cn('py-2 text-sm text-muted-foreground', className)} data-testid="design-mode-held-note">
      {t('designMode.nothingChangedHere')}
    </p>
  );
}

/** Whether the page at the current address is code and the app is in Design mode. */
export function useCodePageHeld(): boolean {
  const { pathname } = useLocation();
  return useDesignModeActive() && isCodePagePath(pathname);
}

/** The sentence over a code page that is held, or nothing. */
export function DesignModePageNote() {
  return useCodePageHeld() ? <DesignModeHeldNote className="px-4" /> : null;
}

/** The upload door of the app's pages: the host's own, refusing while the mode is on. */
export function DesignModeUploads({ children }: { children: React.ReactNode }) {
  const refusal = useDesignModeRecordRefusal();
  const { adapter, upload } = useUpload();
  const uploads = React.useMemo<UploadAdapter>(
    () =>
      refusal === null
        ? { name: adapter.name, upload }
        : { name: 'design-mode', upload: () => Promise.reject(new CanvasWriteRefusedError(refusal)) },
    [adapter, upload, refusal],
  );
  return <UploadProvider adapter={uploads}>{children}</UploadProvider>;
}
