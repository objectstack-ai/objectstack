// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `{{record.field_name}}` token of a form's `submitBehavior`, and the
 * reading of which fields a `thank-you` panel names.
 *
 * Moved verbatim out of `./view.zod.ts` (#40029) so a browser consumer can read
 * it without linking zod: `./view.zod.ts` re-exports every name from here, so
 * `@objectstack/spec/ui` serves the SAME objects it always did, and
 * `@objectstack/spec/browser-safe` serves them too. This module is in the
 * `./browser-safe` graph, which `check:browser-reachable-entries` holds zod-free
 * across every chunk it reaches — ⛔ no `zod` import here, direct or through a
 * relative hop.
 *
 * `SUBMIT_REDIRECT_URL_TOKEN_RE` gained `export` so `./view.zod.ts` can import
 * it; `./view.zod.ts` does not re-export it, so no public entry serves it.
 */

/** The ONE interpolation `submitBehavior.url` accepts. Global — used to strip. */
export const SUBMIT_REDIRECT_URL_TOKEN_RE = /\{\{record\.[a-z_][a-z0-9_]*\}\}/g;

/**
 * The field names a `submitBehavior` block's `thank-you` panel interpolates as
 * `{{record.field_name}}`, across `title` then `message`, each named once in
 * order of first appearance. Any other kind, or a panel with no token, answers
 * `[]`.
 *
 * This is the one reading of which fields the panel names: the authoring rule
 * judges exactly these names, and the anonymous submit answer carries exactly
 * these fields (`PublicFormSubmitResponseSchema.fields`). A pure function of the
 * block — no schema, no object — so a server door and a renderer call the same
 * code instead of each re-reading the token.
 */
export function thankYouRecordFieldNames(submitBehavior: unknown): string[] {
  if (!submitBehavior || typeof submitBehavior !== 'object') return [];
  const block = submitBehavior as { kind?: unknown; title?: unknown; message?: unknown };
  if (block.kind !== 'thank-you') return [];
  const names: string[] = [];
  for (const text of [block.title, block.message]) {
    if (typeof text !== 'string') continue;
    for (const token of text.matchAll(SUBMIT_REDIRECT_URL_TOKEN_RE)) {
      // `{{record.` is 9 characters and `}}` is 2: the field segment between.
      const name = token[0].slice(9, -2);
      if (!names.includes(name)) names.push(name);
    }
  }
  return names;
}
