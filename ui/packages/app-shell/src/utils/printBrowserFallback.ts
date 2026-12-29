/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The browser-print fallback of a print button (objectstack#42539).
 *
 * An app's print button is a `type: 'api'` action whose `target` is the print
 * door, `POST /api/v1/print/records`, with the body `{ recordId, app, object,
 * page }` (`recordIdParam` plus `bodyExtra`). A deployment that cannot print
 * to a file answers that request with one of three refusals:
 *
 * - `404 ENDPOINT_NOT_FOUND` — no print service on a single-kernel server: the
 *   route is not mounted and the transport answers its own miss;
 * - `501 NOT_IMPLEMENTED` — no print service on a hosted kernel: the
 *   dispatcher's `/print` bridge finds no `print` slot
 *   (`packages/runtime/src/domains/print.ts`);
 * - `503 SERVICE_UNAVAILABLE` — the service is composed but has no engine, or
 *   its engine does not answer (`service-print`'s `print-service.ts`).
 *
 * The console already prints a print page with the browser: the record view
 * of a page that declares `print` shows a Print button that opens the
 * browser's preview (`content/docs/ui/print-pages.mdx`, "Print in the
 * browser"). So for those three answers the click opens the record's print
 * page, `/apps/APP/OBJECT/record/ID/page/PAGE`, built from the action's own
 * body, and tells the user in their language to print it from the browser.
 * It never calls `window.print()` itself: the user sees the document first.
 *
 * Every other refusal of the door (`403` for an impersonation session or a
 * held sign-in, `404 RESOURCE_NOT_FOUND` / `RECORD_NOT_FOUND`, `400` for a
 * page that is not a print page, `504 TIMEOUT`) is shown as it always was:
 * the print service is there and answered.
 *
 * The door is recognised by the action's `target`, never by an action name,
 * so every app's print button gets the fallback with no change to the app.
 *
 * Over several rows (the grid's per-record bulk fan-out, `reportsRefusal`)
 * nothing is opened: each row is refused with the same sentence, so the run's
 * result panel lists it, and no page is opened in the middle of a run.
 */

import type { ActionDef, ActionResult } from '@object-ui/core';
import { errorCodeIs } from '@object-ui/types';

/**
 * How long the sentence stays up beside the opened page: it explains a page
 * the user did not ask for, so it outlasts the default toast.
 */
export const PRINT_FALLBACK_TOAST_MS = 10_000;

/** The print door's path, as an app's print action names it in `target`. */
export const PRINT_DOOR_PATH = '/api/v1/print/records';

/**
 * The `status` / `code` pairs that say this deployment cannot print to a
 * file. The code is read with the status, so a `404 RESOURCE_NOT_FOUND`
 * (no such page) or `RECORD_NOT_FOUND` stays the door's own refusal.
 */
const NO_PRINT_ENGINE_ANSWERS: ReadonlyArray<readonly [number, string]> = [
  [404, 'ENDPOINT_NOT_FOUND'],
  [501, 'NOT_IMPLEMENTED'],
  [503, 'SERVICE_UNAVAILABLE'],
];

/** `true` when `target` is the print door: the rooted path, a trailing slash allowed. */
export function isPrintDoorTarget(target: unknown): boolean {
  if (typeof target !== 'string') return false;
  const path = target.split(/[?#]/, 1)[0].replace(/\/+$/, '');
  return path === PRINT_DOOR_PATH;
}

/** `true` when a non-2xx answer says printing to a file is not set up here. */
export function isNoPrintEngineAnswer(res: { status: number }, json: unknown): boolean {
  const envelope = (json as { error?: unknown } | null | undefined)?.error;
  return NO_PRINT_ENGINE_ANSWERS.some(([status, code]) => res.status === status && errorCodeIs(envelope, code));
}

/**
 * The print door's request as the action writes it: the params bag, the
 * clicked record's id under `recordIdParam`, then `bodyExtra`, which wins, as
 * the door and the direct fetch both assemble it.
 */
export function printDoorBody(
  action: ActionDef,
  params: Record<string, unknown>,
  recordId: unknown,
): Record<string, unknown> {
  const body: Record<string, unknown> = { ...params };
  delete body._rowRecord;
  if (action.recordIdParam && recordId != null && recordId !== '') body[action.recordIdParam] = recordId;
  if (action.bodyExtra && typeof action.bodyExtra === 'object') Object.assign(body, action.bodyExtra);
  return body;
}

/**
 * The console route of the record's print page, from the door's body, or
 * `undefined` when the body does not name all four of `app`, `object`,
 * `recordId` and `page` (the refusal is then shown as it is).
 */
export function printPagePath(body: Record<string, unknown>): string | undefined {
  const part = (value: unknown): string | undefined =>
    (typeof value === 'string' && value.trim()) || typeof value === 'number' ? encodeURIComponent(String(value)) : undefined;
  const app = part(body.app);
  const object = part(body.object);
  const recordId = part(body.recordId);
  const page = part(body.page);
  if (!app || !object || !recordId || !page) return undefined;
  return `/apps/${app}/${object}/record/${recordId}/page/${page}`;
}

export interface BrowserPrintFallbackInput {
  /** The action's `target`. */
  target: unknown;
  /** The non-2xx answer. */
  res: { status: number };
  json: unknown;
  /** The print door's request ({@link printDoorBody}, or the body the direct fetch sent). */
  body: Record<string, unknown>;
  /** The caller lists refusals itself (the grid's per-record bulk fan-out). */
  reportsRefusal?: boolean;
  /** The sentence, in the user's language (`actions.printInBrowser`). */
  message: string;
  /** The host's router navigation (react-router applies the basename). */
  navigate: (path: string) => void;
  /** Shows `message` to the user beside the opened page. */
  notify: (message: string) => void;
}

/**
 * The click's result when it falls back to the browser, else `undefined`
 * (the caller shows the refusal as it always did).
 *
 * The fallback answers `success: false` with no `error`, which the runner
 * reads as "the handler told the user itself" (no error toast, and no success
 * toast claiming a PDF was downloaded).
 */
export function browserPrintFallback(input: BrowserPrintFallbackInput): ActionResult | undefined {
  if (!isPrintDoorTarget(input.target) || !isNoPrintEngineAnswer(input.res, input.json)) return undefined;
  const path = printPagePath(input.body);
  if (!path) return undefined;
  if (input.reportsRefusal === true) return { success: false, error: input.message };
  input.navigate(path);
  input.notify(input.message);
  return { success: false };
}
