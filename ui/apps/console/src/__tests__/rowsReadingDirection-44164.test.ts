/**
 * objectstack#44164 — the console's own pages follow the reading direction. The same
 * rule as app-shell's `rowsReadingDirection-44164.test.ts`.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { stripComments } from '../../../../scripts/js-comment-mask.mjs';

const SRC = path.resolve(import.meta.dirname, '..');

/** The code without its comments, which may name the old spelling. */
const code = (file: string): string =>
  stripComments(readFileSync(path.join(SRC, file), 'utf-8'));

const MARGIN_PADDING_TEXT = /(?<=[\s"'`:])(?:-?[mp][lr]-(?:\d[\w.]*|auto)|text-(?:left|right))(?=[\s"'`])/g;
/** `left-1/2` centres a box and has no reading direction. */
const POSITION = /(?<=[\s"'`:])-?(?:left|right)-(?!1\/2)\d[\w.]*(?=[\s"'`])/g;

describe('the rows of the console pages read with the page (objectstack#44164)', () => {
  it.each([
    'pages/developer/FlowRunsPage.tsx',
    'pages/settings/FirstRunChecklistPill.tsx',
    'pages/system/AuditLogPage.tsx',
  ])('%s', (file) => {
    const src = code(file);
    expect(src.match(MARGIN_PADDING_TEXT) ?? []).toEqual([]);
    expect(src.match(POSITION) ?? []).toEqual([]);
  });

  // The approve and reject column is pinned to a side of the scrolling table, and
  // the shadow of its seam is drawn for that side.
  it('pages/system/ApprovalsInboxPage.tsx: every side but the pinned column', () => {
    const src = code('pages/system/ApprovalsInboxPage.tsx');
    expect(src.match(MARGIN_PADDING_TEXT) ?? []).toEqual([]);
    expect(src.match(/(?:sticky )?(?<=[\s"'`:])(?:left|right)-\d[\w.]*/g)).toEqual(['sticky right-0']);
  });

  // Two left-to-right texts side by side in one line, a record's number and its
  // object's name, are one run in a right-to-left page: the run keeps its order and
  // `ms-*` falls on its outer edge. Isolated, the note is a run of its own, and the
  // gap stands between the two.
  it.each([
    ['pages/system/ApprovalsInboxPage.tsx', 7],
  ])('%s: %i notes in a line of text are runs of their own', (file, count) => {
    expect(code(file).match(/m[se]-[\d.]+ \[unicode-bidi:isolate\]/g)).toHaveLength(count);
  });
});
