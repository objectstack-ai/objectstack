// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Around a page's "not found" or "no access": when the page was opened because
 * it was the last one open in the app (objectstack#46560, `useAppOpenings`),
 * nobody asked for this very page, so the app's landing opens instead. An
 * address a person followed or typed keeps its answer.
 *
 * `stays` keeps the answer of an address that carries the mark, for a face that
 * is not about the remembered page being gone: a record or a dashboard the
 * person has had on the screen since, a view inside the page (a drawer), or an
 * app that did not answer.
 *
 * @module
 */

import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

/** The history-state key of a page opened from memory: the address of its app. */
export const REMEMBERED_PAGE_STATE = 'rememberedPageOf';

export interface RememberedPageFallbackProps {
  /** Whether `children` stand, although the page was opened from memory. */
  stays?: boolean;
  children: ReactNode;
}

export function RememberedPageFallback({ stays = false, children }: RememberedPageFallbackProps) {
  const state = useLocation().state as Record<string, unknown> | null | undefined;
  const app = state?.[REMEMBERED_PAGE_STATE];
  return typeof app === 'string' && !stays ? <Navigate to={app} replace /> : <>{children}</>;
}
