// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Setup → Teams: a created team can be opened, the create dialog asks only for
// the name, and a team opens on its members.
//
// 1. The list's first column is the link that opens a row's record (objectui's
//    grid auto-links the first shown column). `by_org`, the first and so the
//    default view, led with `organization_id`, so a team's name was plain text
//    and the list offered no way to open the team. Every grid leads with
//    `name`, the object's `nameField`.
// 2. `create_team` asked for the organization although better-auth creates the
//    team in the caller's active organization when none is sent, the only
//    one an admin creates teams in from Setup. The dialog asks for the name.
// 3. On a wide record page the details are pinned and the other tabs open on
//    their first. With no `relatedLists` the derived order put Invitations
//    first; the object declares Team Members first, and names every list a
//    relationship into sys_team derives, so declaring the order hides none.
import { describe, expect, it } from 'vitest';
import * as PlatformObjects from '../index.js';
import { SysTeam } from './sys-team.object.js';

interface ViewLike {
  type?: string;
  columns?: unknown[];
  sort?: Array<{ field?: string }>;
  grouping?: { fields?: Array<{ field?: string }> };
}
interface ParamLike { name?: string; field?: string }
interface ActionLike { name?: string; params?: ParamLike[]; ai?: { description?: string } }
type FieldDef = { type?: string; reference?: string; relatedList?: boolean | 'primary' };
type ObjectDef = { name?: string; fields?: Record<string, FieldDef> };

const team = SysTeam as unknown as {
  nameField?: string;
  listViews?: Record<string, ViewLike>;
  actions?: ActionLike[];
  relatedLists?: unknown[];
};

describe('sys_team list views — the name opens the team', () => {
  const views = Object.entries(team.listViews ?? {});

  it('declares grid views', () => {
    expect(views.length).toBeGreaterThan(0);
  });

  it.each(views.map(([name, view]) => ({ name, view })))('$name leads with the name field', ({ view }) => {
    expect(team.nameField).toBe('name');
    expect(view.columns?.[0]).toBe('name');
  });
});

describe('sys_team by_org — groups by organization, sorts by name', () => {
  const view = team.listViews?.by_org;

  it('groups by the organization and sorts only by the team name', () => {
    expect(view?.grouping?.fields?.map((f) => f.field)).toEqual(['organization_id']);
    expect(view?.sort?.map((s) => s.field)).toEqual(['name']);
  });
});

describe('sys_team.create_team — the dialog asks only for the name', () => {
  const create = (team.actions ?? []).find((a) => a.name === 'create_team');

  it('collects the name and no organization', () => {
    expect(create).toBeDefined();
    expect((create?.params ?? []).map((p) => p.field ?? p.name)).toEqual(['name']);
  });

  it('tells an AI caller the team lands in the active organization', () => {
    expect(create?.ai?.description).not.toMatch(/organizationId/);
  });
});

describe('sys_team record page — Team Members is the first tab', () => {
  const catalogue: ObjectDef[] = [
    ...new Set(
      (Object.values(PlatformObjects) as unknown[]).filter(
        (v): v is ObjectDef =>
          !!v && typeof v === 'object' && typeof (v as ObjectDef).name === 'string' && !!(v as ObjectDef).fields,
      ),
    ),
  ];
  const derivedChildren = [
    ...new Set(
      catalogue.flatMap((obj) =>
        Object.values(obj.fields ?? {})
          .filter((f) => (f.type === 'lookup' || f.type === 'master_detail') && f.reference === 'sys_team' && f.relatedList !== false)
          .map(() => obj.name as string),
      ),
    ),
  ];

  /** An entry's list name: a bare string, or the object form's `list` (#41415: the Members entry names its columns). */
  const names = () => (team.relatedLists ?? []).map((e) => (typeof e === 'string' ? e : (e as { list?: string }).list));

  it('lists the members first', () => {
    expect(names()[0]).toBe('sys_team_member');
  });

  it('names every list a relationship into sys_team derives, so none is hidden', () => {
    expect(derivedChildren).toContain('sys_team_member');
    expect([...names()].sort()).toEqual([...derivedChildren].sort());
  });
});
