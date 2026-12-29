/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The tone vocabulary on the authoring face (ADR-0167 D5): `badge` takes
 * `tone` and the hero block's `statusTone` takes the same five words —
 * `neutral`, `info`, `success`, `warning`, `danger` — and each refuses any
 * other word at the parse, `error` (an alert severity) included.
 */

import { describe, expect, it } from 'vitest';

import { StrictAnyComponentSchema } from '../zod/index.zod.js';

const TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const;

const badge = (tone: unknown) => ({ type: 'badge', label: 'Active', tone });
const hero = (statusTone: unknown) => ({
  type: 'hero',
  properties: { title: 'Your workspace', status: 'Active', statusTone },
});

describe('badge tone', () => {
  it.each(TONES)('accepts tone %s', (tone) => {
    const result = StrictAnyComponentSchema.safeParse(badge(tone));
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it.each(['error', 'primary', 'Success', ''])('refuses tone %j', (tone) => {
    const result = StrictAnyComponentSchema.safeParse(badge(tone));
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('tone');
  });
});

describe('hero statusTone', () => {
  it.each(TONES)('accepts statusTone %s', (tone) => {
    const result = StrictAnyComponentSchema.safeParse(hero(tone));
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it('refuses a word outside the five', () => {
    const result = StrictAnyComponentSchema.safeParse(hero('error'));
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('statusTone');
  });
});
