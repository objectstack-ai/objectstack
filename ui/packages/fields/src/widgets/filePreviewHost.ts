/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The host's own page for one file (objectstack#46121). A file opened in a new
 * tab by its bare address leaves the console: the browser's viewer has its own
 * download and print, and no screen watermark lies over it. A host with such a
 * page names it here, and the preview opens that page instead for a person who
 * may only view the file, and for everyone while `marked`. Without one, a
 * person who may only view a file is offered no new tab.
 */

import * as React from 'react';
import type { FilePreviewItem } from './FilePreviewDialog.js';

export interface FilePreviewHost {
  /** The address of the host's page for this file, or `undefined` for none. */
  pageHref: (file: FilePreviewItem) => string | undefined;
  /** The screen carries a watermark, so nobody's file opens outside the host. */
  marked: boolean;
}

export const FilePreviewHostContext = React.createContext<FilePreviewHost | null>(null);

/** The server's refusal of a download to a person who may view the file. */
const VIEW_ONLY_CODE = 'FILE_DOWNLOAD_NOT_PERMITTED';

/** Whether a rejection, or its `cause`, is that refusal. */
export function isViewOnlyRefusal(err: unknown): boolean {
  const codeOf = (value: unknown) => (value as { code?: unknown } | null | undefined)?.code;
  return codeOf(err) === VIEW_ONLY_CODE || codeOf((err as { cause?: unknown } | null | undefined)?.cause) === VIEW_ONLY_CODE;
}

/** Whether a refused response is that refusal. Reads the body. */
export async function isViewOnlyAnswer(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  const body = (await res.json().catch(() => null)) as { code?: string; error?: { code?: string } } | null;
  return (body?.error?.code ?? body?.code) === VIEW_ONLY_CODE;
}
