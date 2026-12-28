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
 * - **a page that is code**: an app's component pages and the approvals pages
 *   its inbox opens ({@link isCodePagePath}). Each writes with calls of its
 *   own (a question to the assistant, a public form switched off, an approval)
 *   and has nothing to design, so the whole page is held: drawn as it is,
 *   under one sentence, and nothing in it can be pressed.
 *
 * `ConsoleLayout` draws its route in {@link DesignModePageHold}, the mode on or
 * off, so that entering or leaving the mode draws no page anew.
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

export function DesignModePageHold({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const held = useDesignModeActive() && isCodePagePath(pathname);
  const refusal = useDesignModeRecordRefusal();
  const { adapter, upload } = useUpload();
  const uploads = React.useMemo<UploadAdapter>(
    () =>
      refusal === null
        ? { name: adapter.name, upload }
        : { name: 'design-mode', upload: () => Promise.reject(new CanvasWriteRefusedError(refusal)) },
    [adapter, upload, refusal],
  );
  return (
    <UploadProvider adapter={uploads}>
      {/* `contents`: with nothing held, the page stands in the route slot as if these two were not there. */}
      <div className={held ? 'flex h-full min-h-0 flex-col' : 'contents'}>
        {held && <DesignModeHeldNote className="px-4" />}
        <div inert={held} className={held ? 'min-h-0 flex-1 overflow-auto' : 'contents'}>
          {children}
        </div>
      </div>
    </UploadProvider>
  );
}
