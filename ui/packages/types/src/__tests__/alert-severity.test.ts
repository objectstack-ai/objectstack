/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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

type Issue = { code: string; path: PropertyKey[]; values?: unknown[]; errors?: Issue[][] };

/** A union's issues sit under `errors`, one list per arm; read them all. */
const flatIssues = (issues: readonly Issue[]): Issue[] =>
  issues.flatMap((issue) => [issue, ...(issue.errors ?? []).flatMap((arm) => flatIssues(arm))]);

const pathIs = (path: PropertyKey[], expected: PropertyKey[]) =>
  path.length === expected.length && path.every((key, i) => key === expected[i]);

const alert = (extra: Record<string, unknown>) => ({ type: 'alert', title: 'Heads up', ...extra });

describe('alert severity', () => {
  it.each(['info', 'warning', 'error', 'success'])('accepts severity %s', (severity) => {
    const result = StrictAnyComponentSchema.safeParse(alert({ severity }));
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  // The refusal is the enum's, not the unknown-key one the strict face gave
  // before `severity` was declared: an `invalid_value` issue at `severity`
  // that lists the four words.
  it.each(['danger', 'neutral', 'Error', ''])('refuses severity %j as a value outside the enum', (severity) => {
    const result = StrictAnyComponentSchema.safeParse(alert({ severity }));
    expect(result.success).toBe(false);
    const issues = flatIssues(result.error?.issues ?? []);
    expect(issues.some((issue) => issue.code === 'unrecognized_keys')).toBe(false);
    const atSeverity = issues.find((issue) => issue.code === 'invalid_value' && pathIs(issue.path, ['severity']));
    expect(atSeverity, JSON.stringify(result.error?.issues)).toBeDefined();
    expect(atSeverity?.values).toEqual(['info', 'warning', 'error', 'success']);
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
