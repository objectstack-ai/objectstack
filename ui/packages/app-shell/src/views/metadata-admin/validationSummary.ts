// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43585 — the summary of a save refused for invalid content.
 *
 * A count names nothing: where a problem's field is not on the form, the
 * reader is told only that something is wrong. So the count is followed by
 * each problem no row draws, one to a line, as "field: message". A problem
 * the form draws on its field is counted and not said twice, and with every
 * problem drawn the summary is the count alone, `undrawn` false.
 */

import { t, tFormat } from './i18n.js';
import { issuePathDrawnBy } from './issuePath.js';
import type { SchemaFormIssue } from './SchemaForm.js';

export interface ValidationSummary {
  text: string;
  /** The text names at least one problem, a line each: to be shown whole. */
  undrawn: boolean;
}

export function validationSummary(input: {
  issues: readonly SchemaFormIssue[];
  /** The path prefixes the form reports it draws ({@link issuePathDrawnBy}). */
  drawn: ReadonlySet<string>;
  /** The reader's name for a problem's path; a problem at the root is its message alone. */
  labelFor: (path: string) => string;
  locale: string;
}): ValidationSummary {
  const { issues, drawn, labelFor, locale } = input;
  const head =
    issues.length === 1
      ? t('engine.validation.failedOne', locale)
      : tFormat('engine.validation.failed', locale, { count: issues.length });
  const lines = issues
    .filter((issue) => !issuePathDrawnBy(drawn, issue.path))
    .map((issue) => (issue.path ? `${labelFor(issue.path)}: ${issue.message}` : issue.message));
  return { text: [head, ...lines].join('\n'), undrawn: lines.length > 0 };
}
