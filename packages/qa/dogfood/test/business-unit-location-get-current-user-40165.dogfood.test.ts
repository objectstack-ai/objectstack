// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#40165] `get_current_user` answers where the asker's business unit is,
// measured on a booted showcase through the live `/api/v1/mcp` transport, as
// ordinary signed-up members (no `setup.access`), against real rows:
//
//   root (division, no location)
//   ├── 绍兴公司 (company, 浙江省绍兴市)
//   │   └── Team (department, no location)      ← member "parent"
//   │       └── Sales (department, 浙江省杭州市) ← member "own"
//   ├── 宁波公司 (company, no location)
//   │   └── Ops (department, no location)       ← member "stop"
//   └── HQ Finance (department, no location)    ← member "fallback"
//
// plus "Legacy Dept" (department, under Holdings) inserted with NO `location`
// key, as every unit saved before the column was ← member "legacy".
//
// Company Settings (state 浙江省, city 绍兴市) is written for each member's own
// organization through the settings service, as an administrator would.
// Expected (card body + ruling 7486249942): own unit → nearest ancestor →
// stop at a company unit without a location → Company Settings → nothing.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { bootShowcase } from './showcase-boot.js';

const SYS = { context: { isSystem: true } };

const MEMBERS = {
  own: { email: 'bu-loc-own-40165@verify.test', unit: 'bu_loc_sales' },
  parent: { email: 'bu-loc-parent-40165@verify.test', unit: 'bu_loc_team' },
  stop: { email: 'bu-loc-stop-40165@verify.test', unit: 'bu_loc_ops' },
  fallback: { email: 'bu-loc-fallback-40165@verify.test', unit: 'bu_loc_hq' },
  legacy: { email: 'bu-loc-legacy-40165@verify.test', unit: 'bu_loc_legacy' },
} as const;

describe('[#40165] get_current_user answers the asker\'s location and its source', () => {
  let stack: VerifyStack;
  let ql: any;
  let settings: any;
  const tokens: Record<string, string> = {};
  const answers: Record<string, any> = {};

  const currentUser = async (token: string) => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_current_user', arguments: {} } }),
    });
    expect(res.status).toBe(200);
    const rpc: any = await res.json();
    expect(rpc.error, JSON.stringify(rpc.error)).toBeUndefined();
    expect(rpc.result?.isError, JSON.stringify(rpc.result)).not.toBe(true);
    return JSON.parse(String(rpc.result?.content?.[0]?.text ?? '{}'));
  };

  beforeAll(async () => {
    stack = await bootShowcase({ companies: 'any-number', extraPlugins: [new MCPServerPlugin()] });
    await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    settings = await stack.kernel.getServiceAsync('settings');

    const org = (await ql.find('sys_organization', { fields: ['id'], limit: 1, context: { isSystem: true } }))?.[0];
    const orgId = org?.id;
    const unit = (id: string, name: string, kind: string, parent: string | null, location: string | null) =>
      ql.insert('sys_business_unit', {
        id, name, kind, parent_business_unit_id: parent, location, active: true,
        ...(orgId ? { organization_id: orgId } : {}),
      }, SYS);
    await unit('bu_loc_root', 'Holdings', 'division', null, null);
    await unit('bu_loc_sx', '绍兴公司', 'company', 'bu_loc_root', '浙江省绍兴市');
    await unit('bu_loc_team', 'Team', 'department', 'bu_loc_sx', null);
    await unit('bu_loc_sales', 'Sales', 'department', 'bu_loc_team', '浙江省杭州市');
    await unit('bu_loc_nb', '宁波公司', 'company', 'bu_loc_root', null);
    await unit('bu_loc_ops', 'Ops', 'department', 'bu_loc_nb', null);
    await unit('bu_loc_hq', 'HQ Finance', 'department', 'bu_loc_root', null);
    // A unit saved the way every unit before this column was: no `location` key at all.
    await ql.insert('sys_business_unit', {
      id: 'bu_loc_legacy', name: 'Legacy Dept', kind: 'department', parent_business_unit_id: 'bu_loc_root', active: true,
      ...(orgId ? { organization_id: orgId } : {}),
    }, SYS);
    const legacyRow = (await ql.find('sys_business_unit', {
      where: { id: 'bu_loc_legacy' }, fields: ['id', 'location'], limit: 1, context: { isSystem: true },
    }))?.[0];
    console.log('[#40165] legacy unit as read back:', JSON.stringify(legacyRow));

    for (const [key, m] of Object.entries(MEMBERS)) {
      tokens[key] = await stack.signUp(m.email);
      const uid = (await ql.find('sys_user', { where: { email: m.email }, fields: ['id'], limit: 1, context: { isSystem: true } }))?.[0]?.id;
      expect(uid, `${m.email} resolves`).toBeTruthy();
      await ql.insert('sys_business_unit_member', { id: `mem_${key}_40165`, user_id: uid, business_unit_id: m.unit, is_primary: true }, SYS);
    }
    // Company Settings for every organization a member is signed into, as an administrator writes it.
    const tenants = new Set<string | undefined>();
    for (const key of Object.keys(MEMBERS)) tenants.add((await currentUser(tokens[key]!)).organization?.id);
    for (const tenantId of tenants) {
      await settings.setMany('company', { state: '浙江省', city: '绍兴市' }, tenantId ? { tenantId } : {});
    }
    for (const key of Object.keys(MEMBERS)) answers[key] = await currentUser(tokens[key]!);
    // The real-shape reading for the PR.
    console.log('[#40165] get_current_user answers:\n' + JSON.stringify(answers, null, 2));
  }, 300_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('own unit: the member\'s own unit\'s location', () => {
    expect(answers.own.location).toEqual({ value: '浙江省杭州市', source: 'own_unit', businessUnit: { id: 'bu_loc_sales', name: 'Sales' } });
  });

  it('nearest ancestor: an empty own unit takes the company above it, named', () => {
    expect(answers.parent.location).toEqual({ value: '浙江省绍兴市', source: 'parent_unit', businessUnit: { id: 'bu_loc_sx', name: '绍兴公司' } });
  });

  it('a company unit with no location stops the walk: no location, though Company Settings has one', () => {
    expect(answers.stop.businessUnits?.map((u: any) => u.id)).toEqual(['bu_loc_ops', 'bu_loc_nb', 'bu_loc_root']);
    expect(answers.stop).not.toHaveProperty('location');
  });

  it('Company Settings: no unit has one and no company unit on the chain, for a member without setup.access', () => {
    expect(answers.fallback.businessUnits?.map((u: any) => u.id)).toEqual(['bu_loc_hq', 'bu_loc_root']);
    expect(answers.fallback.location).toEqual({ value: '浙江省绍兴市', source: 'company_settings' });
  });

  it('a unit saved with no location key (as before the column existed) is "no value": Company Settings answers', () => {
    expect(answers.legacy.businessUnits?.map((u: any) => u.id)).toEqual(['bu_loc_legacy', 'bu_loc_root']);
    expect(answers.legacy.location).toEqual({ value: '浙江省绍兴市', source: 'company_settings' });
  });

  it('control: the same member cannot read Company Settings through the settings door', async () => {
    const res = await stack.raw('/api/settings/company', { headers: { Authorization: `Bearer ${tokens.fallback}` } });
    const text = await res.text();
    expect(res.status === 403 || !text.includes('绍兴市'), `${res.status} ${text}`).toBe(true);
  });
});
