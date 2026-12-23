// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40165] Where the caller's business unit is, as `resolveCallerIdentity`
 * resolves `location` on its parent walk, in the maintainer's order (the card
 * body, and ruling 7486249942 on it):
 *
 *   own unit → nearest ancestor with a value → (a `kind = company` unit with
 *   no value STOPS: nothing) → Company Settings' state + city → nothing.
 *
 * Pinned here: each step of that order and its source label; the stop at a
 * company unit; a row with no `location` key reads as "no value" (units
 * saved before the column) unless the field is masked from the caller, or
 * whether it is could not be read, which stops the walk, as does a chain that
 * ends before the top (a company unit may sit above); the Company Settings
 * stand-in is read through the host's reader, not as the caller, so it
 * applies for a member who may not read Company Settings (the bridge's
 * trusted read is pinned in the runtime's `mcp-asker-location-40165.test.ts`);
 * a failed or empty settings read answers nothing; the value is cut at the
 * field's `maxLength`.
 */

import { describe, expect, it } from 'vitest';
import {
  CALLER_LOCATION_MAX_LENGTH,
  resolveCallerIdentity,
  type CallerCompanyAddressReader,
  type CallerRecordReader,
} from './caller-identity.js';

type Rows = Record<string, Record<string, Record<string, unknown>>>;

/**
 * A group with a company in Shaoxing (located), one in Ningbo (not located),
 * and a department directly under the root (no company unit on its chain).
 */
const TREE: Rows = {
  sys_user: {
    u_own: { id: 'u_own', name: 'Own', primary_business_unit_id: 'bu_sx_sales' },
    u_parent: { id: 'u_parent', name: 'Parent', primary_business_unit_id: 'bu_sx_team' },
    u_stop: { id: 'u_stop', name: 'Stop', primary_business_unit_id: 'bu_nb_dept' },
    u_fallback: { id: 'u_fallback', name: 'Fallback', primary_business_unit_id: 'bu_hq_dept' },
    u_none: { id: 'u_none', name: 'None', primary_business_unit_id: null },
  },
  sys_organization: { org_1: { id: 'org_1', name: 'Acme' } },
  sys_business_unit: {
    // The root is a division, so a chain that never passes a company unit reaches Company Settings.
    bu_root: { id: 'bu_root', name: 'Acme Holdings', kind: 'division', parent_business_unit_id: null, location: null },
    bu_sx: { id: 'bu_sx', name: '绍兴公司', kind: 'company', parent_business_unit_id: 'bu_root', location: '浙江省绍兴市' },
    bu_sx_team: { id: 'bu_sx_team', name: 'Team', kind: 'department', parent_business_unit_id: 'bu_sx', location: '' },
    bu_sx_sales: { id: 'bu_sx_sales', name: 'Sales', kind: 'department', parent_business_unit_id: 'bu_sx', location: '  浙江省杭州市 ' },
    bu_nb: { id: 'bu_nb', name: '宁波公司', kind: 'company', parent_business_unit_id: 'bu_root', location: null },
    bu_nb_dept: { id: 'bu_nb_dept', name: 'Ops', kind: 'department', parent_business_unit_id: 'bu_nb', location: null },
    bu_hq_dept: { id: 'bu_hq_dept', name: 'HQ Finance', kind: 'department', parent_business_unit_id: 'bu_root', location: null },
  },
};

function readerOver(rows: Rows, hidden: ReadonlySet<string> = new Set()): CallerRecordReader {
  return async (object, id) => {
    if (hidden.has(id)) return undefined;
    const row = rows[object]?.[id];
    return row ? { ...row } : undefined;
  };
}

/** Company Settings as the host reads it, counting the reads. */
function companyAddress(address: { state?: unknown; city?: unknown } | undefined) {
  const calls: number[] = [];
  const reader: CallerCompanyAddressReader = async () => {
    calls.push(1);
    return address;
  };
  return { reader, calls };
}

const ec = (userId: string) => ({ userId, tenantId: 'org_1' });

describe('[#40165] resolveCallerIdentity — the caller\'s location and its source', () => {
  it('own unit: the primary unit\'s own value, trimmed, labelled own_unit, Company Settings never read', async () => {
    const settings = companyAddress({ state: '北京市', city: '北京市' });
    const out = await resolveCallerIdentity(ec('u_own'), readerOver(TREE), { companyAddress: settings.reader });
    expect(out.location).toEqual({
      value: '浙江省杭州市',
      source: 'own_unit',
      businessUnit: { id: 'bu_sx_sales', name: 'Sales' },
    });
    expect(settings.calls).toHaveLength(0);
  });

  it('nearest ancestor: an empty own unit takes the first unit above it with a value, and names it', async () => {
    const out = await resolveCallerIdentity(ec('u_parent'), readerOver(TREE), {
      companyAddress: companyAddress({ state: '北京市', city: '北京市' }).reader,
    });
    expect(out.location).toEqual({
      value: '浙江省绍兴市',
      source: 'parent_unit',
      businessUnit: { id: 'bu_sx', name: '绍兴公司' },
    });
  });

  it('ruling (1): a company unit with no location stops the walk; Company Settings is not read', async () => {
    const settings = companyAddress({ state: '浙江省', city: '杭州市' });
    const out = await resolveCallerIdentity(ec('u_stop'), readerOver(TREE), { companyAddress: settings.reader });
    expect(out.location).toBeUndefined();
    expect(settings.calls).toHaveLength(0);
    // The unit chain itself is unchanged by the stop.
    expect(out.businessUnits?.map((u) => u.id)).toEqual(['bu_nb_dept', 'bu_nb', 'bu_root']);
  });

  it('Company Settings: no unit has a value and no company unit sits on the chain → state + city, labelled company_settings', async () => {
    const out = await resolveCallerIdentity(ec('u_fallback'), readerOver(TREE), {
      companyAddress: companyAddress({ state: '浙江省', city: '绍兴市' }).reader,
    });
    expect(out.location).toEqual({ value: '浙江省绍兴市', source: 'company_settings' });
  });

  it('Company Settings in a non-CJK script reads city, state', async () => {
    const out = await resolveCallerIdentity(ec('u_fallback'), readerOver(TREE), {
      companyAddress: companyAddress({ state: 'Zhejiang', city: 'Shaoxing' }).reader,
    });
    expect(out.location).toEqual({ value: 'Shaoxing, Zhejiang', source: 'company_settings' });
  });

  it('Company Settings with one of the two keys answers that one', async () => {
    const out = await resolveCallerIdentity(ec('u_fallback'), readerOver(TREE), {
      companyAddress: companyAddress({ state: '浙江省', city: '' }).reader,
    });
    expect(out.location).toEqual({ value: '浙江省', source: 'company_settings' });
  });

  it('a caller with no primary unit falls back to Company Settings', async () => {
    const out = await resolveCallerIdentity(ec('u_none'), readerOver(TREE), {
      companyAddress: companyAddress({ state: '浙江省', city: '绍兴市' }).reader,
    });
    expect(out.businessUnitNote).toBe('No primary business unit is recorded for you.');
    expect(out.location).toEqual({ value: '浙江省绍兴市', source: 'company_settings' });
  });

  it('none: nothing on the order answers → no location key at all', async () => {
    const empty = await resolveCallerIdentity(ec('u_fallback'), readerOver(TREE), {
      companyAddress: companyAddress({ state: '', city: null }).reader,
    });
    expect(empty).not.toHaveProperty('location');
    const unset = await resolveCallerIdentity(ec('u_fallback'), readerOver(TREE), {
      companyAddress: companyAddress(undefined).reader,
    });
    expect(unset).not.toHaveProperty('location');
    // A host with no settings reader at all.
    const noHost = await resolveCallerIdentity(ec('u_fallback'), readerOver(TREE));
    expect(noHost).not.toHaveProperty('location');
  });

  it('a failed Company Settings read answers no location, never a failed identity', async () => {
    const out = await resolveCallerIdentity(ec('u_fallback'), readerOver(TREE), {
      companyAddress: async () => { throw new Error('settings down'); },
    });
    expect(out.location).toBeUndefined();
    expect(out.user).toEqual({ id: 'u_fallback', name: 'Fallback' });
  });

  const withoutKey: Rows = {
    ...TREE,
    sys_business_unit: {
      ...TREE.sys_business_unit,
      // As a driver that omits null keys serves a unit saved before the column existed.
      bu_sx_team: { id: 'bu_sx_team', name: 'Team', kind: 'department', parent_business_unit_id: 'bu_sx' },
      bu_hq_dept: { id: 'bu_hq_dept', name: 'HQ Finance', kind: 'department', parent_business_unit_id: 'bu_root' },
      bu_root: { id: 'bu_root', name: 'Acme Holdings', kind: 'division', parent_business_unit_id: null },
    },
  };

  it('a row with no location key is "no value", not a mask: the walk goes on (units saved before the column)', async () => {
    const parent = await resolveCallerIdentity(ec('u_parent'), readerOver(withoutKey));
    expect(parent.location).toEqual({ value: '浙江省绍兴市', source: 'parent_unit', businessUnit: { id: 'bu_sx', name: '绍兴公司' } });
    const fallback = await resolveCallerIdentity(ec('u_fallback'), readerOver(withoutKey), {
      companyAddress: companyAddress({ state: '浙江省', city: '绍兴市' }).reader,
      locationReadable: async () => true,
    });
    expect(fallback.location).toEqual({ value: '浙江省绍兴市', source: 'company_settings' });
  });

  it('a readability check that answers nothing (no security service) is not a mask either', async () => {
    const out = await resolveCallerIdentity(ec('u_fallback'), readerOver(withoutKey), {
      companyAddress: companyAddress({ state: '浙江省', city: '绍兴市' }).reader,
      locationReadable: async () => undefined,
    });
    expect(out.location).toEqual({ value: '浙江省绍兴市', source: 'company_settings' });
  });

  it('a readability check that throws counts as a mask: the walk stops with no location, and the identity still answers', async () => {
    const settings = companyAddress({ state: '北京市', city: '北京市' });
    let asked = 0;
    const out = await resolveCallerIdentity(ec('u_parent'), readerOver(withoutKey), {
      companyAddress: settings.reader,
      locationReadable: async () => { asked++; throw new Error('no answer'); },
    });
    expect(out).not.toHaveProperty('location');
    expect(settings.calls).toHaveLength(0);
    expect(asked).toBe(1);
    // The unit chain itself is unchanged by the stop.
    expect(out.user).toEqual({ id: 'u_parent', name: 'Parent' });
    expect(out.businessUnits?.map((u) => u.id)).toEqual(['bu_sx_team', 'bu_sx', 'bu_root']);
  });

  it('a field-level mask (locationReadable answers false) stops the walk: a unit may carry one the caller may not read', async () => {
    const settings = companyAddress({ state: '北京市', city: '北京市' });
    let asked = 0;
    const out = await resolveCallerIdentity(ec('u_parent'), readerOver(withoutKey), {
      companyAddress: settings.reader,
      locationReadable: async () => { asked++; return false; },
    });
    expect(out.location).toBeUndefined();
    expect(settings.calls).toHaveLength(0);
    expect(asked).toBe(1);
  });

  it('the readability check is not asked when every row carries the key', async () => {
    let asked = 0;
    await resolveCallerIdentity(ec('u_parent'), readerOver(TREE), { locationReadable: async () => { asked++; return false; } });
    expect(asked).toBe(0);
  });

  it('a chain that ends before the top (an unreadable unit) never reaches Company Settings', async () => {
    const settings = companyAddress({ state: '北京市', city: '北京市' });
    const out = await resolveCallerIdentity(ec('u_fallback'), readerOver(TREE, new Set(['bu_root'])), {
      companyAddress: settings.reader,
    });
    expect(out.businessUnitNote).toBe('The chain ends here: the next unit up is not readable with your permissions.');
    expect(out.location).toBeUndefined();
    expect(settings.calls).toHaveLength(0);
  });

  it('the walk reads location on the same unit reads, one per unit', async () => {
    const fields: string[][] = [];
    const read: CallerRecordReader = async (object, id, f) => {
      if (object === 'sys_business_unit') fields.push([...f]);
      return readerOver(TREE)(object, id, f);
    };
    await resolveCallerIdentity(ec('u_parent'), read);
    expect(fields).toHaveLength(3);
    for (const f of fields) expect(f).toContain('location');
  });

  it(`a value longer than the field's maxLength is cut at ${CALLER_LOCATION_MAX_LENGTH}`, async () => {
    const long: Rows = {
      ...TREE,
      sys_business_unit: {
        ...TREE.sys_business_unit,
        bu_sx_sales: { ...TREE.sys_business_unit.bu_sx_sales, location: 'x'.repeat(200) },
      },
    };
    const out = await resolveCallerIdentity(ec('u_own'), readerOver(long));
    expect(out.location?.value).toHaveLength(CALLER_LOCATION_MAX_LENGTH);
  });
});
