// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Deleting a business unit that still anchors a position assignment or a
 * pending invitation is REFUSED.
 *
 * `sys_user_position.business_unit_id` (the ADR-0090 Addendum assignment-level
 * anchor) and `sys_invitation.business_unit_id` (the ADR-0105 D8 placement
 * unit) used to declare no `deleteBehavior`, so they took the lookup default
 * `set_null`: deleting a unit answered 200 and nulled both references. The
 * assignment became unanchored, which the delegated-admin gate then refuses to
 * let the unit's delegated administrator modify or revoke, and a pending
 * invitation lost its placement, so its invitee joined with none of the
 * positions the issuer chose (`readPlacementIntent` answers `null` for a row
 * with no unit).
 *
 *   - `sys_user_position.business_unit_id` now declares `restrict`.
 *   - `sys_invitation.business_unit_id` keeps `set_null`: only a PENDING,
 *     unexpired invitation carries live placement, and `restrict` cannot be
 *     conditioned on status. `registerBusinessUnitPendingInvitationDeleteRefusal`
 *     refuses the unit's delete while one holds it; an accepted, rejected,
 *     canceled or expired invitation does not block.
 *
 * Measured on a REAL engine (ObjectQL + SqlDriver over in-memory SQLite)
 * carrying the SHIPPED objects, because the position refusal is the engine's
 * referential pass reading the built declaration and the invitation refusal is
 * a `beforeDelete` hook on that same engine: a fake engine would pin only
 * itself. Lives in plugin-security, which ships `sys_user_position` and the
 * hook, rather than beside the parent-link pin in plugin-sharing, which can
 * reach neither.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysInvitation, SysOrganization } from '@objectstack/platform-objects/identity';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { registerBusinessUnitPendingInvitationDeleteRefusal } from './business-unit-pending-invitation-delete-refusal.js';

const SYS = { isSystem: true, userId: 'usr_admin' } as any;
const ORG = 'org_qa';
const HOUR = 3_600_000;

const openEngines: ObjectQL[] = [];
afterEach(async () => {
  while (openEngines.length) {
    try { await openEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

/** A real engine carrying the shipped unit, assignment and invitation objects. */
async function boot(opts: { refusal?: boolean } = {}): Promise<ObjectQL> {
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  await driver.connect();
  const engine = new ObjectQL();
  openEngines.push(engine);
  engine.registerDriver(driver as never, true);
  await engine.init();
  for (const def of [SysOrganization, SysBusinessUnit, SysInvitation]) {
    engine.registry.registerObject(def as never, 'platform-objects', 'sys');
  }
  engine.registry.registerObject(SysUserPosition as never, 'plugin-security', 'sys');
  await engine.syncSchemas();
  if (opts.refusal !== false) registerBusinessUnitPendingInvitationDeleteRefusal(engine as never);
  await engine.insert('sys_organization', { id: ORG, name: 'QA Org', slug: 'qa-org' }, { context: SYS });
  for (const id of ['bu_plant', 'bu_other']) {
    await engine.insert(
      'sys_business_unit',
      { id, name: id, kind: 'department', organization_id: ORG },
      { context: SYS },
    );
  }
  return engine;
}

async function assign(engine: ObjectQL, id: string, unit: string | null): Promise<void> {
  await engine.insert(
    'sys_user_position',
    // One holder per row: (user_id, position, organization_id) is unique.
    { id, user_id: `usr_${id}`, position: 'plant_manager', business_unit_id: unit, organization_id: ORG },
    { context: SYS },
  );
}

async function invite(
  engine: ObjectQL,
  id: string,
  status: string,
  opts: { unit?: string; expiresInMs?: number } = {},
): Promise<void> {
  await engine.insert(
    'sys_invitation',
    {
      id,
      email: `${id}@example.com`,
      role: 'member',
      status,
      inviter_id: 'usr_admin',
      expires_at: new Date(Date.now() + (opts.expiresInMs ?? 24 * HOUR)).toISOString(),
      organization_id: ORG,
      business_unit_id: opts.unit ?? 'bu_plant',
      positions: ['plant_manager'],
    },
    { context: SYS },
  );
}

const del = (engine: ObjectQL, id: string, context: any = SYS) =>
  engine.delete('sys_business_unit', { where: { id }, context });

async function units(engine: ObjectQL): Promise<string[]> {
  const rows = (await engine.find('sys_business_unit', { where: {}, context: SYS })) as Array<Record<string, any>>;
  return rows.map((r) => String(r.id)).sort();
}

async function anchorOf(engine: ObjectQL, object: string, id: string): Promise<unknown> {
  const row = (await engine.findOne(object, { where: { id }, context: SYS })) as Record<string, any> | null;
  return row?.business_unit_id ?? null;
}

describe('a business unit anchoring a position assignment refuses its delete (real engine, shipped object)', () => {
  it('declares restrict on the assignment anchor', () => {
    expect((SysUserPosition.fields as any).business_unit_id.deleteBehavior).toBe('restrict');
  });

  it('refuses with 409 DELETE_RESTRICTED naming sys_user_position and the count, and the anchors stay', async () => {
    const engine = await boot();
    await assign(engine, 'up_1', 'bu_plant');
    await assign(engine, 'up_2', 'bu_plant');

    const err: any = await del(engine, 'bu_plant').catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('DELETE_RESTRICTED');
    expect(err.status).toBe(409);
    expect(err.dependentObject).toBe('sys_user_position');
    expect(err.dependentCount).toBe(2);

    expect(await units(engine)).toEqual(['bu_other', 'bu_plant']);
    expect(await anchorOf(engine, 'sys_user_position', 'up_1')).toBe('bu_plant');
    expect(await anchorOf(engine, 'sys_user_position', 'up_2')).toBe('bu_plant');
  });

  it('deletes once its assignments are re-anchored, and they keep the new anchor', async () => {
    const engine = await boot();
    await assign(engine, 'up_1', 'bu_plant');
    await engine.update(
      'sys_user_position',
      { id: 'up_1', business_unit_id: 'bu_other' },
      { where: { id: 'up_1' }, context: SYS } as any,
    );

    await expect(del(engine, 'bu_plant')).resolves.toBe(true);
    expect(await units(engine)).toEqual(['bu_other']);
    expect(await anchorOf(engine, 'sys_user_position', 'up_1')).toBe('bu_other');
  });

  it('an assignment anchored elsewhere or unanchored does not block', async () => {
    const engine = await boot();
    await assign(engine, 'up_1', 'bu_other');
    await assign(engine, 'up_2', null);

    await expect(del(engine, 'bu_plant')).resolves.toBe(true);
    expect(await anchorOf(engine, 'sys_user_position', 'up_1')).toBe('bu_other');
  });
});

describe('a business unit holding a pending invitation refuses its delete (real engine, shipped object)', () => {
  it('refuses with 409 DELETE_RESTRICTED naming sys_invitation and the pending count, and the placement stays', async () => {
    const engine = await boot();
    await invite(engine, 'inv_1', 'pending');
    await invite(engine, 'inv_2', 'pending');
    // Not counted: settled or expired rows carry no live placement.
    await invite(engine, 'inv_3', 'accepted');

    const err: any = await del(engine, 'bu_plant').catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('DELETE_RESTRICTED');
    expect(err.status).toBe(409);
    expect(err.dependentObject).toBe('sys_invitation');
    expect(err.dependentCount).toBe(2);

    expect(await units(engine)).toEqual(['bu_other', 'bu_plant']);
    expect(await anchorOf(engine, 'sys_invitation', 'inv_1')).toBe('bu_plant');
    expect(await anchorOf(engine, 'sys_invitation', 'inv_2')).toBe('bu_plant');
    expect(await anchorOf(engine, 'sys_invitation', 'inv_3')).toBe('bu_plant');
  });

  it('accepted, rejected, canceled and expired invitations do not block', async () => {
    const engine = await boot();
    await invite(engine, 'inv_a', 'accepted');
    await invite(engine, 'inv_r', 'rejected');
    await invite(engine, 'inv_c', 'canceled');
    await invite(engine, 'inv_e', 'expired');
    // Still reads `pending`, but past `expires_at`: the accept route refuses it.
    await invite(engine, 'inv_p', 'pending', { expiresInMs: -HOUR });

    await expect(del(engine, 'bu_plant')).resolves.toBe(true);
    expect(await units(engine)).toEqual(['bu_other']);
  });

  it('a pending invitation placing into another unit does not block', async () => {
    const engine = await boot();
    await invite(engine, 'inv_1', 'pending', { unit: 'bu_other' });

    await expect(del(engine, 'bu_plant')).resolves.toBe(true);
    expect(await anchorOf(engine, 'sys_invitation', 'inv_1')).toBe('bu_other');
  });

  it('a bulk delete reaching the unit is refused too, and removes nothing', async () => {
    const engine = await boot();
    await invite(engine, 'inv_1', 'pending');

    const err: any = await engine
      .delete('sys_business_unit', { where: { kind: 'department' }, multi: true, context: SYS } as any)
      .catch((e) => e);
    expect(err.code).toBe('DELETE_RESTRICTED');
    expect(err.status).toBe(409);
    expect(err.dependentObject).toBe('sys_invitation');
    expect(await units(engine)).toEqual(['bu_other', 'bu_plant']);
  });

  it("words the refusal in the caller's locale, and withholds the count from a caller who cannot read the invitations", async () => {
    const engine = await boot({ refusal: false });
    registerBusinessUnitPendingInvitationDeleteRefusal(engine as never, undefined, {
      labelsIn: (doc: any) => ({
        ...doc,
        label: doc.name === 'sys_invitation' ? '邀请' : '业务单元',
        fields: { business_unit_id: { label: '落位业务单元' } },
      }),
    });
    await invite(engine, 'inv_1', 'pending');
    // The caller's own read of the invitations is refused; the system read is not.
    engine.registerHook('beforeFind', (ctx: any) => {
      if (ctx?.session?.isSystem !== true) throw Object.assign(new Error('no read'), { code: 'PERMISSION_DENIED', status: 403 });
    }, { object: 'sys_invitation' });

    const caller = { userId: 'usr_delegate', tenantId: ORG, locale: 'zh-CN' } as any;
    const err: any = await del(engine, 'bu_plant', caller).catch((e) => e);
    expect(err.code).toBe('DELETE_RESTRICTED');
    expect(err.status).toBe(409);
    expect(err.dependentObject).toBe('sys_invitation');
    expect(err).not.toHaveProperty('dependentCount');
    expect(err.message).toContain('邀请');
    expect(err.message).not.toMatch(/\d/);
    expect(await units(engine)).toEqual(['bu_other', 'bu_plant']);
  });

  it('CONTROL: without the refusal the delete answers success and nulls the pending placement', async () => {
    const engine = await boot({ refusal: false });
    await invite(engine, 'inv_1', 'pending');

    await expect(del(engine, 'bu_plant')).resolves.toBe(true);
    expect(await anchorOf(engine, 'sys_invitation', 'inv_1')).toBeNull();
  });
});
