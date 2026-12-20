// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A team record's page lists no Sessions; a user's page still does.
 *
 * `sys_team` declares no record page, so its related lists are DERIVED: every
 * `lookup` / `master_detail` field whose `reference` is `sys_team` becomes a
 * related list on the team's detail page unless the field sets
 * `relatedList: false` (`FieldSchema.relatedList`; the reader is objectui's
 * `deriveRelatedLists`, cited in `packages/spec/liveness/field.json`).
 *
 * `sys_session.active_team_id` used to derive one. That list carried the
 * session object's only `list` action, "Sign out other devices",
 * which revokes the CALLER's own other sessions — on a team record it read as
 * a team action and was not one. The field, its lookup and its label stay
 * (better-auth writes `activeTeamId` into it); only the derived list goes.
 *
 * The user's own Sessions list is a curated tab on `SysUserDetailPage`, keyed
 * on `sys_session.user_id`, and is where that action belongs: pinned unchanged.
 */

import { describe, expect, it } from 'vitest';
import * as PlatformObjects from '../index.js';
import { SysSession } from './sys-session.object.js';
import { SysTeam } from './sys-team.object.js';
import { SysTeamMember } from './sys-team-member.object.js';
import { SysUser } from './sys-user.object.js';
import { SysUserDetailPage } from '../pages/sys-user.page.js';

type FieldDef = {
  type?: string;
  reference?: string;
  relatedList?: boolean | 'primary';
  label?: string;
};
type ActionDef = { name?: string; locations?: string[] };
type ObjectDef = { name?: string; fields?: Record<string, FieldDef>; actions?: ActionDef[] };

const CATALOGUE: ObjectDef[] = [
  ...new Set(
    (Object.values(PlatformObjects) as unknown[]).filter(
      (v): v is ObjectDef =>
        !!v && typeof v === 'object' && typeof (v as ObjectDef).name === 'string' && !!(v as ObjectDef).fields,
    ),
  ),
];

/** `<child>.<field>` for every relationship field that derives a related list on `parent`. */
function derivedRelatedLists(parent: string): string[] {
  const out: string[] = [];
  for (const obj of CATALOGUE) {
    for (const [name, field] of Object.entries(obj.fields ?? {})) {
      if (field.type !== 'lookup' && field.type !== 'master_detail') continue;
      if (field.reference !== parent || field.relatedList === false) continue;
      out.push(`${obj.name}.${name}`);
    }
  }
  return out.sort();
}

describe('sys_team derived related lists (Setup → Teams → a team → Related)', () => {
  it('exclude sys_session', () => {
    const lists = derivedRelatedLists('sys_team');
    expect(lists.filter((l) => l.startsWith('sys_session.'))).toEqual([]);
    // Guard against over-applying: the team's members are still listed.
    expect(lists).toContain('sys_team_member.team_id');
  });

  it('keep sys_session.active_team_id as a lookup to sys_team, suppressed only as a related list', () => {
    const field = SysSession.fields.active_team_id as FieldDef;
    expect(field.type).toBe('lookup');
    expect(field.reference).toBe('sys_team');
    expect(field.label).toBe('Active Team');
    expect(field.relatedList).toBe(false);
  });
});

/**
 * A team's Members list names its columns; the record title does not lead it.
 *
 * A derived related list with no authored columns leads with the child's
 * declared name (ADR-0079, objectui `leadWithNameField`) and then its
 * `highlightFields`. `sys_team_member`'s record title (`nameField:
 * 'display_title'`) read the two lookup ids, so the team page's Members list
 * opened on a Title column of `USER_ID in TEAM_ID` beside the readable User
 * column; read as names it would still repeat the User column and the team the
 * page is about.
 *
 * The columns are each PARENT's `relatedLists` entry `{ list, columns }`
 * (#41415: the relationship's `relatedListColumns` retired; the reader is
 * objectui's `deriveRelatedLists`, which hands them to the related list as its
 * authored columns). Authored columns are drawn as written, with no name lead;
 * the list drops only the key back to the parent record, so a column naming it
 * would vanish and leave one column.
 */
describe("sys_team_member's related lists name their columns on each parent (Setup → Teams → a team → Members)", () => {
  const fields = SysTeamMember.fields as Record<string, FieldDef>;
  const nameField = (SysTeamMember as { nameField?: string }).nameField;
  const parents: Record<string, { relatedLists?: unknown[] }> = { sys_team: SysTeam, sys_user: SysUser };

  it.each([
    // The team page's Members list: who, and since when.
    { fk: 'team_id', parent: 'sys_team', columns: ['user_id', 'created_at'] },
    // A user page's Teams list: which team, and since when.
    { fk: 'user_id', parent: 'sys_user', columns: ['team_id', 'created_at'] },
  ])('the $parent list over $fk shows $columns', ({ fk, parent, columns }) => {
    const field = fields[fk];
    expect(field.type).toBe('lookup');
    expect(field.reference).toBe(parent);
    expect(field).not.toHaveProperty('relatedListColumns');
    const entry = (parents[parent]!.relatedLists ?? []).find(
      (e): e is { list: string; columns?: string[] } => typeof e === 'object' && e !== null && (e as { list?: string }).list === 'sys_team_member',
    );
    expect(entry?.columns).toEqual(columns);
    // The record title (two raw ids) is not one of the columns.
    expect(nameField).toBe('display_title');
    expect(entry?.columns).not.toContain(nameField);
    // Every column is a field of the member row, and none is the key the list drops.
    for (const column of entry?.columns ?? []) expect(Object.keys(fields)).toContain(column);
    expect(entry?.columns).not.toContain(fk);
  });
});

/**
 * #41415 — `sys_user` names its Teams list's columns as the 19.1 conversion
 * writes them: the lists drawn before Teams named bare ahead of it, then
 * `'*'`, so no tab of a page that derives the user's lists moves.
 */
describe("sys_user's Teams entry keeps the tab order", () => {
  it('names only lists a relationship into sys_user derives ahead of Teams, and closes with the remainder', () => {
    const entries = (SysUser.relatedLists ?? []) as unknown[];
    const names = entries.map((e) => (typeof e === 'string' ? e : (e as { list?: string }).list));
    const teams = names.indexOf('sys_team_member');
    expect(names.slice(teams + 1)).toEqual(['*']);
    const derived = derivedRelatedLists('sys_user');
    for (const name of names.slice(0, teams)) {
      expect(derived.some((l) => l === name || l.startsWith(`${name}.`)), name).toBe(true);
    }
    // Exactly the seven lists drawn ahead of Teams, in the order plugin-auth registers
    // their objects; plugin-auth's `sys-user-related-lists-order.test.ts` derives the
    // same list from its registration order with the 19.1 conversion itself.
    expect(names.slice(0, teams)).toEqual([
      'sys_user.accountable_user_id',
      'sys_user.manager_id',
      'sys_session.user_id',
      'sys_session.impersonated_by',
      'sys_account',
      'sys_member',
      'sys_invitation',
    ]);
  });
});

describe("the user's own Sessions related list is unchanged", () => {
  it('SysUserDetailPage lists sys_session by user_id', () => {
    const lists: Array<{ objectName?: string; relationshipField?: string }> = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      const n = node as { type?: string; properties?: { objectName?: string; relationshipField?: string } };
      if (n.type === 'record:related_list' && n.properties) lists.push(n.properties);
      Object.values(node).forEach(walk);
    };
    walk(SysUserDetailPage);
    expect(lists).toContainEqual(expect.objectContaining({ objectName: 'sys_session', relationshipField: 'user_id' }));
  });

  it('sys_session.user_id still derives a related list on sys_user', () => {
    expect(derivedRelatedLists('sys_user')).toContain('sys_session.user_id');
  });

  it('"Sign out other devices" stays the session list toolbar action', () => {
    const action = (SysSession.actions as ActionDef[]).find((a) => a.name === 'revoke_my_other_sessions');
    expect(action?.locations).toEqual(['list']);
  });
});
