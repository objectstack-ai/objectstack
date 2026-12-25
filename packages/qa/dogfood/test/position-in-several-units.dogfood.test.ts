// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44073] One person in one position in several business units, through the
 * doors an administrator uses: the data API behind a position's Members tab and
 * the user page.
 *
 *  - The same position in a second unit is a second assignment, and both count.
 *  - The same unit a second time is refused, on create and by re-anchoring.
 *  - An assignment without a unit stands beside them, once.
 *  - Taking one away leaves the others.
 *
 * The indexes behind it are pinned in `packages/metadata-protocol`
 * (`user-position-unitless-index.test.ts`) and, through a booted kernel, in
 * `packages/plugins/plugin-security`
 * (`user-position-guard-at-schema-sync.test.ts`).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SYS = { isSystem: true };
const EMAIL = 'several-units@verify.test';
const POSITION = 'showcase_manager';
const ASSIGNMENT = '/data/sys_user_position';
const UNIT = '/data/sys_business_unit';

describe('the same position in several business units over HTTP', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let userId: string;
  const units: Record<string, string> = {};

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(admin, method, path, body);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  };
  const created = (r: { body: any }): string => r.body?.id ?? r.body?.record?.id ?? r.body?.data?.id ?? r.body?.data?.record?.id;
  const assign = (unit?: string) =>
    call('POST', ASSIGNMENT, { user_id: userId, position: POSITION, ...(unit ? { business_unit_id: units[unit] } : {}) });
  /** The units the person holds the position in, by name; `none` for an assignment without one. */
  const held = async (): Promise<string[]> =>
    (await ql.find('sys_user_position', { where: { user_id: userId, position: POSITION }, context: SYS }))
      .map((r: any) => Object.keys(units).find((name) => units[name] === r.business_unit_id) ?? 'none')
      .sort();
  const refusedAsDuplicate = (r: { status: number; body: any }) => {
    expect(r.status, JSON.stringify(r.body)).toBe(409);
    expect(JSON.stringify(r.body)).toContain('UNIQUE_VIOLATION');
  };

  beforeAll(async () => {
    stack = await bootShowcase({});
    admin = await stack.signIn();
    await stack.signUp(EMAIL);
    ql = await stack.kernel.getServiceAsync('objectql');
    userId = (await ql.findOne('sys_user', { where: { email: EMAIL }, context: SYS }))?.id;
    expect(userId, 'the signed-up user resolves').toBeTruthy();
    for (const name of ['East', 'South', 'West']) {
      const res = await call('POST', UNIT, { name: `Several ${name}`, kind: 'department' });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      units[name] = created(res);
    }
  }, 120_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('is one assignment for each unit and at most one without a unit; removing one leaves the others', async () => {
    const east = await assign('East');
    expect(east.status, JSON.stringify(east.body)).toBe(201);
    const south = await assign('South');
    expect(south.status, JSON.stringify(south.body)).toBe(201);
    refusedAsDuplicate(await assign('East'));

    const without = await assign();
    expect(without.status, JSON.stringify(without.body)).toBe(201);
    refusedAsDuplicate(await assign());
    expect(await held()).toEqual(['East', 'South', 'none']);

    // Re-anchoring into a unit the person holds the position in already is the same refusal.
    refusedAsDuplicate(await call('PATCH', `${ASSIGNMENT}/${created(south)}`, { business_unit_id: units.East }));
    expect((await call('PATCH', `${ASSIGNMENT}/${created(south)}`, { business_unit_id: units.West })).status).toBe(200);

    expect((await call('DELETE', `${ASSIGNMENT}/${created(east)}`)).status).toBe(200);
    expect(await held()).toEqual(['West', 'none']);
  });
});
