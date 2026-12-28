// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41301 — `${ctx.browserTimeZone}`, the viewer's browser time zone, is a
 * member of the `${ctx.X}` scope an action `target` interpolates. The parse
 * accepts it and refuses a misspelling of it by name, on a declared action, an
 * inline action and the four page-block rows (`action:button`, `action:icon`,
 * `action:group` / `action:menu` members). A host's own `ctx` member of a
 * near-miss name is refused too; every other `ctx` hole stays as it was (the
 * scope is host-extensible, so an unknown root is not by itself an error).
 */

import { describe, it, expect } from 'vitest';
import { ActionSchema, InlineActionSchema } from './action.zod';
import {
  ActionButtonPropsSchema,
  ActionIconPropsSchema,
  ActionGroupPropsSchema,
  ActionMenuPropsSchema,
} from './component.zod';
import {
  ACTION_TARGET_CONTEXT_DESCRIPTIONS,
  ACTION_TARGET_CONTEXT_MEMBERS,
  isBrowserTimeZoneName,
  misspeltBrowserTimeZoneHole,
} from './action-target-context';

const base = { name: 'create_workspace', label: 'Create workspace', type: 'api' as const };

describe('${ctx.browserTimeZone} (#41301)', () => {
  it('is a listed member of the action-target ctx scope, described', () => {
    expect(ACTION_TARGET_CONTEXT_MEMBERS).toContain('browserTimeZone');
    for (const member of ACTION_TARGET_CONTEXT_MEMBERS) {
      expect(ACTION_TARGET_CONTEXT_DESCRIPTIONS[member]).toBeTruthy();
    }
  });

  it.each(['UTC', 'Asia/Singapore', 'Etc/GMT+5', 'America/Argentina/Buenos_Aires', 'America/Port-au-Prince', 'A'.repeat(64)])(
    '`%s` is shaped like an IANA name (#41475)',
    (zone) => expect(isBrowserTimeZoneName(zone)).toBe(true),
  );

  it.each(['', '+01:00', '-05:30', '..', 'Asia/../../admin', 'UTC?x=1', '/Asia/Singapore', 'Asia/', 'Asia/Ho Chi Minh', 'A'.repeat(65)])(
    '`%s` is not (#41475)',
    (zone) => expect(isBrowserTimeZoneName(zone)).toBe(false),
  );

  it('is accepted in an api target', () => {
    const parsed = ActionSchema.safeParse({
      ...base,
      target: '/api/v1/auth/organization/create?timezone=${ctx.browserTimeZone}',
    });
    expect(parsed.success).toBe(true);
  });

  it.each([
    'timezone', 'timeZone', 'time_zone', 'tz', 'browserTimezone', 'browser_time_zone', 'browserTz', 'browserZone',
    'userTimeZone', 'userTz', 'clientTimeZone', 'localTimeZone', 'ianaTimeZone',
  ])(
    'a misspelt `${ctx.%s}` is refused, naming ${ctx.browserTimeZone}',
    (root) => {
      const parsed = ActionSchema.safeParse({ ...base, target: `/api/v1/x?timezone=\${ctx.${root}}` });
      expect(parsed.success).toBe(false);
      const issue = parsed.error!.issues.find((i) => i.path.join('.') === 'target');
      expect(issue?.message).toContain(`\${ctx.${root}}`);
      expect(issue?.message).toContain('${ctx.browserTimeZone}');
      // A host's own `ctx` member of this name is refused too, and the sentence says so.
      expect(issue?.message).toContain('must rename it');
    },
  );

  it('an inline action is held to the same refusal', () => {
    const parsed = InlineActionSchema.safeParse({ ...base, target: '/api/v1/x?tz=${ctx.tz}' });
    expect(parsed.success).toBe(false);
  });

  it('every other ctx hole is untouched, a host extension included', () => {
    for (const target of [
      '/api/v1/data/task/${ctx.recordId}',
      '/api/v1/x?org=${ctx.org.id}&u=${ctx.user.id}',
      '/api/v1/x?ids=${ctx.selection.ids}',
      '/api/v1/x?ext=${ctx.tenantRegion}',
      // a plain business noun a host may own, not a spelling of "time zone"
      '/api/v1/x?zone=${ctx.zone}',
      '/api/v1/x?region=${ctx.salesZone}',
    ]) {
      expect(misspeltBrowserTimeZoneHole(target)).toBeUndefined();
      expect(ActionSchema.safeParse({ ...base, target }).success).toBe(true);
    }
  });

  describe('a page-block row is held to the same refusal (the undeclared click blanks it silently)', () => {
    const misspelt = '/api/v1/x?timezone=${ctx.timezone}';
    const exact = '/api/v1/x?timezone=${ctx.browserTimeZone}';
    const targetIssue = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
      r.error?.issues.find((i) => i.path.map(String).includes('target'));

    it.each([
      ['action:button', (target: string) => ActionButtonPropsSchema.safeParse({ label: 'Go', actionType: 'api', target })],
      ['action:icon', (target: string) => ActionIconPropsSchema.safeParse({ icon: 'globe', label: 'Go', actionType: 'api', target })],
      ['action:group member', (target: string) => ActionGroupPropsSchema.safeParse({ actions: [{ name: 'go', label: 'Go', type: 'api', target }] })],
      ['action:menu member', (target: string) => ActionMenuPropsSchema.safeParse({ actions: [{ name: 'go', label: 'Go', type: 'api', target }] })],
    ])('%s: refused misspelt, accepted exact', (_site, parse) => {
      const refused = parse(misspelt);
      expect(refused.success).toBe(false);
      expect(targetIssue(refused)?.message).toContain('${ctx.browserTimeZone}');
      expect(parse(exact).success).toBe(true);
    });
  });
});
