/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `alert` block's `severity` on the authoring face (ADR-0167 D5): the
 * spec's four alert severity words are accepted; the tone words `danger` and
 * `neutral` are refused at the parse (no alias between the two sets); and
 * `variant` beside `severity` keeps parsing, because a stored page that has
 * `variant` must keep parsing when `severity` is added to it.
 */

import { describe, expect, it } from 'vitest';

import { StrictAnyComponentSchema } from '../zod/index.zod.js';

const alert = (extra: Record<string, unknown>) => ({ type: 'alert', title: 'Heads up', ...extra });

describe('alert severity', () => {
  it.each(['info', 'warning', 'error', 'success'])('accepts severity %s', (severity) => {
    const result = StrictAnyComponentSchema.safeParse(alert({ severity }));
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it.each(['danger', 'neutral', 'Error', ''])('refuses severity %j', (severity) => {
    const result = StrictAnyComponentSchema.safeParse(alert({ severity }));
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('severity');
  });

  it('accepts variant and severity together', () => {
    const result = StrictAnyComponentSchema.safeParse(alert({ variant: 'destructive', severity: 'warning' }));
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it('keeps an old variant: destructive alert parsing', () => {
    const result = StrictAnyComponentSchema.safeParse(alert({ variant: 'destructive' }));
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });
});
