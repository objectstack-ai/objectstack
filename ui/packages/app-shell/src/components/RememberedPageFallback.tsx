// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Around a page's "not found" or "no access": when the page was opened because
 * it was the last one open in the app (objectstack#46560, `useAppOpenings`),
 * nobody asked for this very page, so the app's landing opens instead. An
 * address a person followed or typed keeps its answer, and so does a page the
 * person has had on the screen since (`shown`): the history entry still carries
 * the mark when its record is deleted, here or by somebody else.
 *
 * @module
 */

import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

/** The history-state key of a page opened from memory: the address of its app. */
export const REMEMBERED_PAGE_STATE = 'rememberedPageOf';

export interface RememberedPageFallbackProps {
  /** Whether the page has drawn its content since it was opened: then `children` stand. */
  shown?: boolean;
  children: ReactNode;
}

export function RememberedPageFallback({ shown = false, children }: RememberedPageFallbackProps) {
  const state = useLocation().state as Record<string, unknown> | null | undefined;
  const app = state?.[REMEMBERED_PAGE_STATE];
  return typeof app === 'string' && !shown ? <Navigate to={app} replace /> : <>{children}</>;
}
