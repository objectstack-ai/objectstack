// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41301 — `${ctx.browserTimeZone}`, the viewer's browser time zone, is a
 * member of the `${ctx.X}` scope an action `target` interpolates. The parse
 * accepts it and refuses a misspelling of it by name; every other `ctx` hole
 * stays as it was (the scope is host-extensible, so an unknown root is not by
 * itself an error).
 */

import { describe, it, expect } from 'vitest';
import { ActionSchema, InlineActionSchema } from './action.zod';
import {
  ACTION_TARGET_CONTEXT_DESCRIPTIONS,
  ACTION_TARGET_CONTEXT_MEMBERS,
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

  it('is accepted in an api target', () => {
    const parsed = ActionSchema.safeParse({
      ...base,
      target: '/api/v1/auth/organization/create?timezone=${ctx.browserTimeZone}',
    });
    expect(parsed.success).toBe(true);
  });

  it.each(['timezone', 'timeZone', 'time_zone', 'tz', 'browserTimezone', 'browser_time_zone', 'userTimeZone'])(
    'a misspelt `${ctx.%s}` is refused, naming ${ctx.browserTimeZone}',
    (root) => {
      const parsed = ActionSchema.safeParse({ ...base, target: `/api/v1/x?timezone=\${ctx.${root}}` });
      expect(parsed.success).toBe(false);
      const issue = parsed.error!.issues.find((i) => i.path.join('.') === 'target');
      expect(issue?.message).toContain(`\${ctx.${root}}`);
      expect(issue?.message).toContain('${ctx.browserTimeZone}');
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
    ]) {
      expect(misspeltBrowserTimeZoneHole(target)).toBeUndefined();
      expect(ActionSchema.safeParse({ ...base, target }).success).toBe(true);
    }
  });
});
