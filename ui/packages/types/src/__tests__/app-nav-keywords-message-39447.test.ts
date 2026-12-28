/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39447 — the mirror refuses an empty nav `keywords` list with the
 * spec's prescription, not zod's default text.
 *
 * The mirror restates the spec's accept set for a navigation entry's
 * `keywords` (at least 1, at most 20) so `objectui validate` refuses what the
 * platform's save door refuses. Its `.min(1)` carried no message, so the
 * refusal read as zod's generic "too small" instead of saying what to write.
 * The pin compares against the spec door's own refusal of the same entry, so
 * the two cannot drift apart silently.
 */

import { describe, it, expect } from 'vitest';
import { AppSchema as SpecAppSchema } from '@objectstack/spec/ui';
import { NavigationItemSchema } from '../zod/app.zod';

type Issue = { code: string; path: PropertyKey[]; message: string };
const issuesOf = (r: { success: boolean; error?: unknown }): Issue[] =>
  ((r.error as { issues?: Issue[] } | undefined)?.issues ?? []);

const ENTRY = { id: 'nav_accounts', type: 'object', objectName: 'account', label: 'Accounts' };

describe('nav item `keywords: []` refusal text (objectstack#39447)', () => {
  it('the mirror refuses an empty list with one issue on `keywords` carrying the spec door\'s message', () => {
    const mirror = NavigationItemSchema.safeParse({ ...ENTRY, keywords: [] });
    expect(mirror.success).toBe(false);
    const issues = issuesOf(mirror);
    expect(issues.map((i) => ({ code: i.code, path: i.path }))).toEqual([{ code: 'too_small', path: ['keywords'] }]);

    const spec = SpecAppSchema.safeParse({ name: 'probe_app', label: 'Probe', navigation: [{ ...ENTRY, keywords: [] }] });
    expect(spec.success).toBe(false);
    const specIssue = issuesOf(spec).find((i) => i.path[i.path.length - 1] === 'keywords');
    expect(specIssue, JSON.stringify(issuesOf(spec))).toBeDefined();
    expect(issues[0].message).toBe(specIssue!.message);
  });

  it('CONTROL: one keyword is accepted and kept', () => {
    const r = NavigationItemSchema.safeParse({ ...ENTRY, keywords: ['Clients'] });
    expect(r.success, JSON.stringify(issuesOf(r))).toBe(true);
    expect((r.data as { keywords?: string[] }).keywords).toEqual(['Clients']);
  });
});
