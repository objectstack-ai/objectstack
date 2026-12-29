/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39768 — the marks a body-table editor draws on a refused save's
 * reasons and the selector the record page finds them by live in two packages
 * that do not depend on each other: `@object-ui/plugin-form` draws them,
 * `@object-ui/plugin-detail` reads them (a refused save opens the tab that
 * holds one). This package depends on both, so the pin lives here: renaming
 * either side alone turns this red instead of leaving the record page on a
 * tab that shows no error.
 */
import { describe, it, expect } from 'vitest';
import { BODY_TABLE_ROW_ERROR_ATTR, BODY_TABLE_ERROR_ATTR } from '@object-ui/plugin-form';
import { BODY_TABLE_ERROR_SELECTOR } from '@object-ui/plugin-detail';

describe('body-table error marks: plugin-form draws what plugin-detail reads', () => {
  it('the selector is built from exactly the two attribute names the editor draws', () => {
    expect(BODY_TABLE_ERROR_SELECTOR).toBe(`[${BODY_TABLE_ROW_ERROR_ATTR}], [${BODY_TABLE_ERROR_ATTR}]`);
  });

  it('the selector finds a line reason and a table reason marked by those names', () => {
    const host = document.createElement('ul');
    const line = document.createElement('li');
    line.setAttribute(BODY_TABLE_ROW_ERROR_ATTR, '0');
    const table = document.createElement('li');
    table.setAttribute(BODY_TABLE_ERROR_ATTR, '');
    host.append(line, table, document.createElement('li'));
    expect(Array.from(host.querySelectorAll(BODY_TABLE_ERROR_SELECTOR))).toEqual([line, table]);
  });
});
