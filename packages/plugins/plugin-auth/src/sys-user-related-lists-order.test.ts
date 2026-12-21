// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41415 (L2 N8 on PR #42445): `sys_user` names its Teams list's columns as
 * the 19.1 conversion writes them, over the objects as THIS plugin registers
 * them (`authIdentityObjects`, the registration order). The pin is the
 * conversion's own output: every list drawn ahead of Teams, named in
 * registration order, then Teams with its columns, then `'*'`. A list that
 * comes to register ahead of Teams later turns this red, where a check that
 * each named list is derived would stay green with the new list moved behind
 * Teams.
 */

import { describe, expect, it } from 'vitest';
import { ALL_CONVERSIONS } from '@objectstack/spec';
import { authIdentityObjects } from './manifest.js';

type ObjectDef = { name?: string; relatedLists?: unknown[]; fields?: Record<string, Record<string, unknown>> };

describe("sys_user's relatedLists: the lists drawn ahead of Teams, in registration order", () => {
  it('equals the 19.1 conversion over the registered identity objects with the columns back on the relationship', () => {
    const conversion = ALL_CONVERSIONS.find((c) => c.id === 'field-related-list-columns-to-parent')!;
    const user = authIdentityObjects.find((o: ObjectDef) => o.name === 'sys_user') as ObjectDef;
    const teams = (user.relatedLists ?? []).find(
      (e): e is { list: string; columns: string[] } => typeof e === 'object' && e !== null && (e as { list?: string }).list === 'sys_team_member',
    )!;
    // The pre-change stack: no relatedLists on sys_user, the columns on sys_team_member.user_id.
    const objects = (authIdentityObjects as ObjectDef[]).map((o) => {
      if (o.name === 'sys_user') {
        const { relatedLists: _written, ...rest } = o;
        return rest;
      }
      if (o.name === 'sys_team_member') {
        return { ...o, fields: { ...o.fields, user_id: { ...o.fields!.user_id, relatedListColumns: teams.columns } } };
      }
      return o;
    });
    const out = conversion.apply(structuredClone({ objects }), () => {}, {}) as { objects: ObjectDef[] };
    const converted = out.objects.find((o) => o.name === 'sys_user')!;
    expect(user.relatedLists).toEqual(converted.relatedLists);
    // The seven lists ahead of Teams, by name, in the order they register.
    expect(user.relatedLists).toEqual([
      'sys_user.accountable_user_id',
      'sys_user.manager_id',
      'sys_session.user_id',
      'sys_session.impersonated_by',
      'sys_account',
      'sys_member',
      'sys_invitation',
      { list: 'sys_team_member', columns: ['team_id', 'created_at'] },
      '*',
    ]);
  });
});
