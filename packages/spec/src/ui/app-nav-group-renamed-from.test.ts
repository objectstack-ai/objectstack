// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39053 — a navigation group's `renamedFrom`: the retired group ids a group
 * took over, so a navigation contribution still naming one lands there.
 *
 * Two halves. The key is a real authoring surface: a group carrying it parses
 * clean (no `unrecognized_keys`), on the group branch and inside a whole app.
 * And the five honesty rules of `app-nav-group-renamed-from.ts` refuse, each
 * located at the offending entry, while a valid Setup-shaped app (several
 * groups, one of them listing two retired ids) passes the full parse.
 */

import { describe, it, expect } from 'vitest';

import { AppSchema, GroupNavItemSchema, NavigationItemSchema } from './app.zod';

const group = (id: string, renamedFrom?: unknown) => ({
  id,
  type: 'group' as const,
  label: id,
  children: [],
  ...(renamedFrom === undefined ? {} : { renamedFrom }),
});

const app = (navigation: unknown[], extra: Record<string, unknown> = {}) => ({
  name: 'setup_like',
  label: 'Setup-like',
  navigation,
  ...extra,
});

/** The custom issues of one app parse, as `path :: message`. */
function renamedFromIssues(input: unknown): string[] {
  const result = AppSchema.safeParse(input);
  if (result.success) return [];
  return result.error.issues
    .filter((i) => i.path.includes('renamedFrom'))
    .map((i) => `${i.path.join('.')} :: ${i.message}`);
}

describe('#39053 renamedFrom is an authorable key on a navigation group', () => {
  it('parses on the group branch, on the recursive union, and keeps its entries', () => {
    const g = group('group_integrations_dev', ['group_integrations', 'group_advanced']);
    // The branch schema alone carries no `children` (the union member adds it).
    const { children: _children, ...branchOnly } = g;
    expect(GroupNavItemSchema.safeParse(branchOnly).success).toBe(true);
    const parsed = NavigationItemSchema.parse(g) as { renamedFrom?: string[] };
    expect(parsed.renamedFrom).toEqual(['group_integrations', 'group_advanced']);
  });

  it('is absent when not written (no default materialises)', () => {
    const parsed = NavigationItemSchema.parse(group('group_company')) as Record<string, unknown>;
    expect(parsed).not.toHaveProperty('renamedFrom');
  });

  it('a whole app with several renaming groups passes the full parse', () => {
    const result = AppSchema.safeParse(app([
      { id: 'nav_system_overview', type: 'dashboard', dashboardName: 'system_overview' },
      group('group_users_org', ['group_people_org']),
      group('group_company', ['group_configuration']),
      group('group_integrations_dev', ['group_integrations', 'group_advanced']),
    ]));
    expect(result.success).toBe(true);
  });

  it('entries keep the nav-id grammar', () => {
    const result = AppSchema.safeParse(app([group('group_users_org', ['Group-People'])]));
    expect(result.success).toBe(false);
    expect(result.error!.issues.some((i) => i.path.join('.') === 'navigation.0.renamedFrom.0')).toBe(true);
  });

  it('stays a key of the group variant only: an object item refuses it', () => {
    const result = NavigationItemSchema.safeParse({
      id: 'nav_users', type: 'object', objectName: 'sys_user', renamedFrom: ['nav_people'],
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
  });
});

describe('#39053 the renamedFrom honesty rules, judged on the app', () => {
  it("refuses the group's own id", () => {
    const issues = renamedFromIssues(app([group('group_company', ['group_company'])]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/^navigation\.0\.renamedFrom\.0 :: .*the group's own id/);
  });

  it('refuses a repeated entry', () => {
    const issues = renamedFromIssues(app([group('group_company', ['group_configuration', 'group_configuration'])]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/^navigation\.0\.renamedFrom\.1 :: .*already names/);
  });

  it('refuses an id another entry of the app still declares, at any depth', () => {
    const issues = renamedFromIssues(app([
      group('group_users_org', ['nav_users']),
      { ...group('group_access_sharing'), children: [{ id: 'nav_users', type: 'object', objectName: 'sys_user' }] },
    ]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/^navigation\.0\.renamedFrom\.0 :: .*still declares a navigation entry with that id/);
  });

  it('refuses an old id two groups claim', () => {
    const issues = renamedFromIssues(app([
      group('group_company', ['group_configuration']),
      group('group_currency_units', ['group_configuration']),
    ]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/^navigation\.1\.renamedFrom\.0 :: .*group `group_company` already claims/);
  });

  it('refuses the key on a group inside areas[].navigation, where no contribution folds', () => {
    const issues = renamedFromIssues(app([], {
      areas: [{ id: 'area_admin', label: 'Admin', navigation: [group('group_company', ['group_configuration'])] }],
    }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/^areas\.0\.navigation\.0\.renamedFrom :: .*navigation contributions fold into the app's `navigation` only/);
  });
});
