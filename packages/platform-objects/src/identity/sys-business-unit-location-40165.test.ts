// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40165] `sys_business_unit.location`: where the unit is (province and
 * city), read by `resolveCallerIdentity` (`@objectstack/core`) for MCP
 * `get_current_user`. Pinned: optional free text with no format validation
 * and no default (empty means "take the parent unit's"), in the Identity
 * group, capped at 80 (the per-conversation asker block's cut, and
 * `CALLER_LOCATION_MAX_LENGTH` in core), and the help says it is read once per
 * conversation (ruling 7486249942 item 2) in English and in the served zh-CN.
 */

import { describe, expect, it } from 'vitest';
import { SetupAppTranslations } from '../apps/translations/setup.translation.js';
import { SysBusinessUnit } from './sys-business-unit.object.js';

describe('[#40165] sys_business_unit.location', () => {
  const field = (SysBusinessUnit.fields as Record<string, any>).location;

  it('is optional free text with no default and no format validation, in the Identity group', () => {
    expect(field).toBeDefined();
    expect(field.type).toBe('text');
    expect(field.required).toBe(false);
    expect(field.defaultValue).toBeUndefined();
    expect(field.valueDomain).toBeUndefined();
    expect(field.format).toBeUndefined();
    expect(field.group).toBe('Identity');
    expect(field.maxLength).toBe(80);
  });

  it('the help says empty takes the parent unit\'s and a change applies from the next conversation', () => {
    expect(field.description).toMatch(/parent unit/);
    expect(field.description).toMatch(/once per conversation/);
    expect(field.description).toMatch(/next conversation/);
  });

  it('the served zh-CN label is 所在地 and its help carries the once-per-conversation sentence', () => {
    const zh = (SetupAppTranslations['zh-CN'] as any).objects.sys_business_unit.fields.location;
    expect(zh.label).toBe('所在地');
    expect(zh.help).toMatch(/每次对话/);
  });
});
