// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Record depth, post by post (ADR-0057 D1, ADR-0090 Addendum), driven end to end
// over HTTP on the showcase, with nothing registered beside it: the resolver is
// the one the sharing plugin brings.
//
// The rule: a post's `unit` / `unit_and_below` depth applies in the business unit
// the post is anchored to (`sys_user_position.business_unit_id`), and a depth held
// without a unit applies in the person's own units (`sys_business_unit_member`).
// The depths of a person's posts add up. A membership counts within its dates, and
// a unit with `active: false` gives its own people nothing.
//
// Setup: north ⊃ north_a, south ⊃ south_a, and home. lee is a MEMBER of home and
// holds two posts: `lead` (`unit_and_below`) in north and `staff` (`unit`) in
// south. hana, a member of home, holds the set of `staff` directly, at no unit.
// nia, sol and sam are the people of north_a, south and south_a.
//
// ivy holds `unit_and_below` directly, at no unit, and has three memberships:
// south_a (current), past (ended; lee is a member of it) and closed (current, in
// a unit with `active: false`; sol is a member of it).
//
// tom, a member of team, holds `unit` directly. una's membership of team is over
// and her membership of home is current; uma's membership of team has not begun.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { VerifyStack } from '@objectstack/verify';
import showcaseStack from '@objectstack/example-showcase';
import { bootShowcase } from './showcase-boot.js';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { definePosition } from '@objectstack/spec/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';

const OBJ = '/data/showcase_private_note';
const WHO = ['lee', 'hana', 'nia', 'sol', 'sam', 'ivy', 'tom', 'una', 'uma'] as const;
type Who = (typeof WHO)[number];

const GRANT = { allowRead: true, allowCreate: true, allowEdit: true } as const;

/** Everyone reads and edits their own notes; the profile brings no depth. */
const ownProfile = PermissionSetSchema.parse({
  name: 'anchor_own_profile', label: 'Anchor: own notes', isDefault: true, objects: { showcase_private_note: GRANT },
});
const depthSet = (name: string, scope: 'unit' | 'unit_and_below') => PermissionSetSchema.parse({
  name, label: `Anchor: ${scope}`, objects: { showcase_private_note: { ...GRANT, readScope: scope, writeScope: scope } },
});

/** The organization the caller of `token` acts in: a unit or a post counts only there. */
async function actingOrganization(stack: VerifyStack, token: string): Promise<string> {
  const org = (await stack.contextFor(token)).tenantId;
  if (typeof org !== 'string' || org === '') throw new Error('fixture: the caller resolves no active organization');
  return org;
}

interface World { stack: VerifyStack; tokens: Record<Who, string>; notes: Record<Who, string>; }

async function bootAnchorWorld(): Promise<World> {
  const stack = await bootShowcase(
    { security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ownProfile] }) },
    {
      ...showcaseStack,
      permissions: [
        ...((showcaseStack as any).permissions ?? []), depthSet('anchor_unit', 'unit'), depthSet('anchor_unit_and_below', 'unit_and_below'),
      ],
      positions: [
        ...((showcaseStack as any).positions ?? []),
        definePosition({ name: 'anchor_staff', label: 'Anchor: staff', permissionSets: ['anchor_unit'] }),
        definePosition({ name: 'anchor_lead', label: 'Anchor: lead', permissionSets: ['anchor_unit_and_below'] }),
      ],
    },
  );
  await stack.signIn();
  const tokens = {} as Record<Who, string>;
  for (const who of WHO) tokens[who] = await stack.signUp(`anchor-${who}@verify.test`);

  const ql: any = await stack.kernel.getServiceAsync('objectql');
  const sys = (o: string, d: Record<string, unknown>) => ql.insert(o, d, { context: { isSystem: true } });

  const id = {} as Record<Who, string>;
  for (const who of WHO) {
    id[who] = (await ql.findOne('sys_user', { where: { email: `anchor-${who}@verify.test` }, context: { isSystem: true } }))?.id;
  }

  // The hierarchy lives in the organization the callers act in (see
  // `actingOrganization`); the resolver reads units and anchors only there.
  const org = await actingOrganization(stack, tokens.lee);
  const unit = (unitId: string, parent?: string) =>
    sys('sys_business_unit', { id: unitId, name: unitId, kind: 'department', parent_business_unit_id: parent, organization_id: org, active: true });
  await unit('bu_north');
  await unit('bu_north_a', 'bu_north');
  await unit('bu_south');
  await unit('bu_south_a', 'bu_south');
  await unit('bu_home');
  await unit('bu_past');
  await unit('bu_closed');
  await unit('bu_team');

  const member = (who: Who, unitId: string, dates: { effective_from?: string; effective_to?: string } = {}) =>
    sys('sys_business_unit_member', { id: `bm_${who}_${unitId}`, business_unit_id: unitId, user_id: id[who], ...dates });
  await member('lee', 'bu_home');
  await member('hana', 'bu_home');
  await member('nia', 'bu_north_a');
  await member('sol', 'bu_south');
  await member('sam', 'bu_south_a');
  await member('lee', 'bu_past');
  await member('sol', 'bu_closed');
  await member('ivy', 'bu_south_a', { effective_from: '2000-01-01T00:00:00Z', effective_to: '2999-01-01T00:00:00Z' });
  await member('ivy', 'bu_past', { effective_from: '2000-01-01T00:00:00Z', effective_to: '2001-01-01T00:00:00Z' });
  await member('ivy', 'bu_closed');
  await member('tom', 'bu_team');
  await member('una', 'bu_team', { effective_to: '2001-01-01T00:00:00Z' });
  await member('una', 'bu_home', { effective_from: '2001-01-01T00:00:00Z' });
  await member('uma', 'bu_team', { effective_from: '2999-01-01T00:00:00Z' });
  // Switched off once it has its members: nobody joins a unit that is off (#44260).
  await ql.update('sys_business_unit', { id: 'bu_closed', active: false }, { where: { id: 'bu_closed' }, context: { isSystem: true } });

  // `position` is the position's machine name; there is no catalog row to seed.
  const post = (position: string, unitId: string) =>
    sys('sys_user_position', { id: `up_${position}`, user_id: id.lee, position, business_unit_id: unitId, organization_id: org, valid_from: '2000-01-01T00:00:00Z' });
  await post('anchor_lead', 'bu_north');
  await post('anchor_staff', 'bu_south');
  await sys('sys_user_permission_set', { id: 'ups_hana', user_id: id.hana, permission_set: 'anchor_unit', organization_id: org });
  await sys('sys_user_permission_set', { id: 'ups_tom', user_id: id.tom, permission_set: 'anchor_unit', organization_id: org });
  await sys('sys_user_permission_set', { id: 'ups_ivy', user_id: id.ivy, permission_set: 'anchor_unit_and_below', organization_id: org });

  const notes = {} as Record<Who, string>;
  for (const who of WHO) {
    const r = await stack.apiAs(tokens[who], 'POST', OBJ, { title: `${who} note` });
    expect(r.status, `${who} creates note`).toBeLessThan(300);
    const b = (await r.json()) as { id?: string; record?: { id?: string } };
    const noteId = b.id ?? b.record?.id;
    expect(noteId, `${who} note id`).toBeTruthy();
    notes[who] = String(noteId);
  }
  return { stack, tokens, notes };
}

async function titles(stack: VerifyStack, token: string): Promise<string[]> {
  const r = await stack.apiAs(token, 'GET', OBJ);
  expect(r.status).toBe(200);
  const b: any = await r.json();
  return (b.records ?? b.data ?? b ?? []).map((x: any) => x.title).filter(Boolean).sort();
}

describe('each post\'s depth applies in its own unit', () => {
  let world: World;
  beforeAll(async () => { world = await bootAnchorWorld(); }, 120_000);
  afterAll(async () => { await world?.stack?.stop(); });

  /** Whether `who` may edit the note `owner` owns. */
  async function edits(who: Who, owner: Who): Promise<boolean> {
    const r = await world.stack.apiAs(world.tokens[who], 'PATCH', `${OBJ}/${world.notes[owner]}`, { body: `edited by ${who}` });
    return r.status < 300;
  }

  it('reads: the unit below for the post in north, the unit alone for the post in south, nothing from home', async () => {
    expect(await titles(world.stack, world.tokens.lee)).toEqual(['lee note', 'nia note', 'sol note']);
  });

  /** Whose notes `who` may edit. */
  const editsOf = async (who: Who) => {
    const reach = await Promise.all(WHO.map(async (owner) => ((await edits(who, owner)) ? [owner] : [])));
    return reach.flat().sort();
  };

  it('edits: the same units, post by post', async () => {
    expect(await editsOf('lee')).toEqual(['lee', 'nia', 'sol']);
  });

  it('a depth held at no unit applies in the person\'s own units, and does not ascend or descend', async () => {
    expect(await titles(world.stack, world.tokens.hana)).toEqual(['hana note', 'lee note', 'una note']);
    expect(await titles(world.stack, world.tokens.sam)).toEqual(['sam note']);
  });

  it('a membership counts within its dates, and a unit with `active: false` gives its people nothing', async () => {
    expect(await titles(world.stack, world.tokens.ivy)).toEqual(['ivy note', 'sam note']);
    expect(await editsOf('ivy')).toEqual(['ivy', 'sam']);
  });

  it('a person\'s records count in the unit they belong to today, and in no other', async () => {
    expect(await titles(world.stack, world.tokens.tom)).toEqual(['tom note']);
    expect(await editsOf('tom')).toEqual(['tom']);
    expect(await editsOf('hana')).toEqual(['hana', 'lee', 'una']);
  });
});
