// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// sys_organization's rename door: a name/logo-only action a record page can
// offer.
//
// `update_organization` renames too, but it is declared at `record_row` only (a
// record page's header never offers it) and it bundles `slug`, which the cloud
// orchestrator's slug action governs where it exists — an action the
// composition serving that route declares itself, never this object. So the
// record page needs its own door for `name` and `logo`, one that sends no slug.
//
// What this file pins, from source:
//  - the new action's declaration: its params are exactly `name` and `logo`,
//    it sits at `record_page` and `record_row`, it targets better-auth's
//    `organization/update` exactly as `update_organization` does, and it is
//    gated on the grades that reach `organization/update` (owner, admin) like
//    it, but on the organization capability rather than `multiOrgEnabled`, so
//    a `single` deployment can rename its one organization (#25347);
//  - one door per field on the record header: no `record_page` action that
//    targets `organization/update` carries a `slug` param;
//  - the header order: the rename takes an inline slot, before leave, which
//    is declared for the `⋯` menu (the ordering model is described in
//    `sys-organization-invite-action.test.ts`);
//  - every door this object declares is better-auth's: no action targets the
//    cloud orchestrator, whose route no package in this repository serves;
//  - control: `update_organization`, the open-source slug door, is unchanged.
//
// The runtime half, a rename through better-auth that reads the slug back
// unchanged, is `organization-rename-door.dogfood.test.ts` in
// `packages/qa/dogfood`.
import { describe, expect, it } from 'vitest';
import { featureGatePredicate } from '@objectstack/spec/kernel';
import { membershipReachPredicate } from '@objectstack/spec/identity';
import { SysOrganization } from './sys-organization.object.js';

interface DeclaredParam {
  field?: string;
  name?: string;
  required?: boolean;
  defaultFromRow?: boolean;
}

interface DeclaredAction {
  name?: string;
  type?: string;
  target?: string;
  method?: string;
  recordIdParam?: string;
  bodyShape?: unknown;
  order?: number;
  locations?: string[];
  visible?: { source?: string };
  ai?: { exposed?: boolean; requiresConfirmation?: boolean };
  params?: DeclaredParam[];
}

const UPDATE_TARGET = '/api/v1/auth/organization/update';

/** objectui page:header's default desktop inline budget. */
const MAX_VISIBLE = 3;

const actions = (): DeclaredAction[] =>
  ((SysOrganization as { actions?: DeclaredAction[] }).actions) ?? [];

function action(name: string): DeclaredAction {
  const found = actions().find((a) => a.name === name);
  expect(found, `${name} is declared`).toBeDefined();
  return found as DeclaredAction;
}

const paramKeys = (a: DeclaredAction): string[] => (a.params ?? []).map((p) => (p.field ?? p.name) as string);

/** The object's `record_page` actions, in the order the stable `order` sort gives them. */
function headerOrder(): string[] {
  return actions()
    .filter((a) => ((a.locations ?? []).includes('record_page') || (a.locations ?? []).includes('record')))
    .map((a, i) => ({ a, i }))
    .sort((x, y) => (x.a.order ?? 0) - (y.a.order ?? 0) || x.i - y.i)
    .map(({ a }) => a.name as string);
}

describe('sys_organization.rename_organization: the declaration', () => {
  it('collects exactly `name` (required) and `logo`, both pre-filled from the row, and no `slug`', () => {
    const rename = action('rename_organization');
    expect(paramKeys(rename)).toEqual(['name', 'logo']);
    const [name, logo] = rename.params ?? [];
    expect(name).toMatchObject({ field: 'name', required: true, defaultFromRow: true });
    expect(logo).toMatchObject({ field: 'logo', defaultFromRow: true });
    expect(logo?.required).not.toBe(true);
  });

  it('is offered at the record header and on the list row', () => {
    expect(action('rename_organization').locations).toEqual(['record']);
  });

  it("targets better-auth's organization/update exactly as update_organization does", () => {
    const rename = action('rename_organization');
    const update = action('update_organization');
    expect(rename.type).toBe('api');
    expect(rename.target).toBe(UPDATE_TARGET);
    expect(rename.recordIdParam).toBe('organizationId');
    expect(rename.bodyShape).toEqual({ wrap: 'data' });
    expect({ type: rename.type, target: rename.target, method: rename.method, recordIdParam: rename.recordIdParam, bodyShape: rename.bodyShape })
      .toEqual({ type: update.type, target: update.target, method: update.method, recordIdParam: update.recordIdParam, bodyShape: update.bodyShape });
  });

  it('is gated on the update reach like update_organization, but on the organization capability, not multiOrgEnabled', () => {
    const reach = `(${membershipReachPredicate('update_organization')})`;
    expect(action('rename_organization').visible?.source).toBe(`${reach} && ${featureGatePredicate('organization')}`);
    // CONTROL: the slug door stays multi-organization only.
    expect(action('update_organization').visible?.source).toBe(`${reach} && ${featureGatePredicate('multiOrgEnabled')}`);
  });
});

describe('sys_organization: one door per field on the record header', () => {
  it('no record_page action that writes through organization/update collects a slug', () => {
    const headerWriters = actions()
      .filter((a) => ((a.locations ?? []).includes('record_page') || (a.locations ?? []).includes('record')))
      .filter((a) => a.target === UPDATE_TARGET);
    expect(headerWriters.map((a) => a.name)).toEqual(['rename_organization']);
    for (const a of headerWriters) {
      expect(paramKeys(a), `${a.name} sends a slug to better-auth`).not.toContain('slug');
    }
  });

  it('the rename takes an inline header slot, ahead of leave_organization', () => {
    const order = headerOrder();
    expect(order).toEqual(['invite_user', 'set_active_organization', 'rename_organization', 'leave_organization']);
    expect(order.indexOf('rename_organization')).toBeLessThan(MAX_VISIBLE);
  });
});

describe('sys_organization: every door it declares is one an open-source composition mounts', () => {
  it("every api action targets better-auth's organization routes, and none the cloud orchestrator", () => {
    const api = actions().filter((a) => a.type === 'api');
    expect(api.map((a) => a.name).sort()).toEqual([
      'create_organization', 'delete_organization', 'invite_user', 'leave_organization',
      'rename_organization', 'set_active_organization', 'update_organization',
    ]);
    for (const a of api) {
      expect(a.target, a.name).toMatch(/^\/api\/v1\/auth\/organization\/[a-z-]+$/);
    }
    // The slug action the cloud orchestrator serves is declared by the
    // composition that mounts its route, bound here by `objectName`.
    expect(actions().map((a) => a.name)).not.toContain('change_slug');
  });
});

describe('sys_organization: the open-source slug door is unchanged (control)', () => {
  it('update_organization keeps name / slug / logo, its target and record_row alone', () => {
    const update = action('update_organization');
    expect(update.locations).toEqual(['record_row']);
    expect(update.target).toBe(UPDATE_TARGET);
    expect(paramKeys(update)).toEqual(['name', 'slug', 'logo']);
  });
});

describe('sys_organization: an agent changes the organization only after the person confirms', () => {
  // Both actions reach the same endpoint, so a flag on one alone would leave
  // the other as the way around it.
  it.each(['rename_organization', 'update_organization'])('%s', (name) => {
    expect(action(name).target).toBe(UPDATE_TARGET);
    expect(action(name).ai).toMatchObject({ exposed: true, requiresConfirmation: true });
  });
});
