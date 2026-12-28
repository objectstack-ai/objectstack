// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SchemaIssueDetail } from './i18n.js';

/**
 * The codes whose Zod wording does not say that a value is missing.
 * `invalid_type` does (`received undefined`), so it needs no `detail`.
 */
const SILENT_ON_MISSING_CODES: ReadonlySet<unknown> = new Set(['invalid_value', 'invalid_union']);

/** Zod's own wording for those codes; a sentence a schema wrote itself is shown as written. */
const ZOD_DEFAULT_WORDING = /^Invalid (?:input|option)(?:$|: expected )/;

/**
 * objectstack#45235 — the `detail` of an issue about a value that is not there,
 * where only the judged body can say so; `undefined` for every other issue.
 * `path` is the issue's place in `body`. A path whose parent does not resolve
 * proves nothing, so it is not read as a missing value.
 */
export function missingValueDetail(
  issue: { code?: unknown; message: string },
  body: unknown,
  path: ReadonlyArray<string | number>,
): SchemaIssueDetail | undefined {
  if (path.length === 0 || !SILENT_ON_MISSING_CODES.has(issue.code) || !ZOD_DEFAULT_WORDING.test(issue.message)) {
    return undefined;
  }
  let at: unknown = body;
  for (const seg of path) {
    if (at === null || typeof at !== 'object') return undefined;
    at = (at as Record<string | number, unknown>)[seg];
  }
  return at === undefined ? { code: String(issue.code), missing: true } : undefined;
}
