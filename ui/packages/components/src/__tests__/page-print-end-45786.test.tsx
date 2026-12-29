/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45786 — a document ends on the sheet that holds its last content.
 * Space below that content which found no room on the sheet made another one,
 * with nothing but its page number. Read as text: the sheets are counted on
 * saved PDFs, in the pull request.
 */
import { describe, expect, it } from 'vitest';
import { buildPagePrintStylesheet, PRINT_PAGE_ATTRIBUTE, PRINT_RUNNING_ATTRIBUTE } from '../renderers/layout/page-print';

const RUNNING = `[${PRINT_PAGE_ATTRIBUTE}] table[${PRINT_RUNNING_ATTRIBUTE}]`;

describe('the end of a printed document (objectstack#45786)', () => {
  it('what is around the page keeps no space below it', () => {
    expect(buildPagePrintStylesheet({})).toMatch(new RegExp(`:has\\(\\[${PRINT_PAGE_ATTRIBUTE}\\]\\) \\{[^}]*padding-bottom: 0 !important;`));
  });

  it('the last region keeps no distance to a next one, and every other region does', () => {
    const css = buildPagePrintStylesheet({ repeatHeader: true });
    const every = `${RUNNING} > * > tr > td { display: table-cell !important; padding: 0 0 4mm 0;`;
    const last = `${RUNNING} > tbody:last-child > tr:last-child > td { padding-bottom: 0; }`;
    expect(css).toContain(every);
    expect(css.indexOf(last)).toBeGreaterThan(css.indexOf(every));
  });
});
