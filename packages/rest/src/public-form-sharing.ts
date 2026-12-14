// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the anonymous form doors (`GET {basePath}/forms/:slug` and
 * `POST {basePath}/forms/:slug/submit`, `form-routes.ts`) serve of a form's
 * body, and which of the form's declared `sharing` restrictions they honour
 * before either door answers. One module, read by both doors through the one
 * form resolution, so neither door keeps its own copy of either rule.
 *
 * ## The served body is an allow-list
 *
 * The resolve door answers an anonymous caller, so it serves only the body
 * keys an anonymous renderer needs to draw and submit the form
 * ({@link PUBLIC_FORM_SERVED_BODY_KEYS}). Every other key is withheld,
 * `sharing` above all: the sharing block is the door's own access
 * configuration, never the form's content. A key the form body gains later is
 * withheld until it is named here (`public-form-sharing.test.ts` holds every
 * `FormViewSchema` key to one of the two sides). An input-only alias the
 * parse folds away (`groups`, folded onto `sections`) is withheld too: a
 * form's steps are served from `sections` alone.
 *
 * ## The declared restrictions
 *
 * `SharingConfigSchema.expiresAt` is honoured on both doors: a form whose
 * expiry has passed is closed, answered as a form that is not public at all
 * (`404 FORM_NOT_FOUND`), so a caller learns nothing more about it. An expiry
 * the server cannot read as a date closes the form too: a restriction the
 * server cannot judge is never read as no restriction.
 */

/**
 * The keys of a form body the anonymous resolve door serves. Everything else
 * the body carries is withheld. Each is a `FormViewSchema` key the public
 * renderer reads to draw the form, step through it, or finish a submission.
 */
export const PUBLIC_FORM_SERVED_BODY_KEYS: ReadonlySet<string> = new Set([
  'type',
  'layout',
  'columns',
  'title',
  'description',
  'defaultTab',
  'tabPosition',
  'allowSkip',
  'showStepIndicator',
  'sections',
  'submitBehavior',
  'buttons',
  'defaults',
]);

/**
 * The form body as the anonymous resolve door serves it: the allow-listed
 * keys of `body` only, in the body's own key order. A body that is not an
 * object is served as it is (there is nothing to withhold from it).
 */
export function publicFormServedBody(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const served: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (PUBLIC_FORM_SERVED_BODY_KEYS.has(key)) served[key] = value;
  }
  return served;
}

/**
 * Whether the form's declared sharing restrictions close it to an anonymous
 * caller at `now` (epoch milliseconds). Both doors ask this once, through the
 * one form resolution, and a closed form is answered as no public form.
 *
 * - `expiresAt` set and at or before `now`: closed.
 * - `expiresAt` set and not readable as a date: closed.
 */
export function publicFormSharingClosed(sharing: unknown, now: number): boolean {
  if (!sharing || typeof sharing !== 'object') return false;
  const expiresAt = (sharing as { expiresAt?: unknown }).expiresAt;
  if (expiresAt === undefined || expiresAt === null) return false;
  if (typeof expiresAt !== 'string' || expiresAt.trim() === '') return true;
  const at = Date.parse(expiresAt);
  if (Number.isNaN(at)) return true;
  return at <= now;
}
