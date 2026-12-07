// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#10757] The serial ROUNDS an authenticated request pays inside
 * `resolveUserAuthzGrants`, pinned beside the envelope they produce.
 *
 * A local reading of an authenticated `GET /api/v1/data/OBJECT?$top=1` on the
 * stock showcase (local PostgreSQL, behind a +20 ms RTT proxy) counted, for
 * the seeded administrator, three rounds in this resolver: wave 1, then the
 * Default Organization read (`sys_organization` by slug), then the activation
 * ledger read (`sys_metadata_activation`), each awaited after the one before.
 * The last two depend on wave 1 only, so they are ONE wave now (leg 4).
 *
 * Every case below asserts three things together, because each alone passes
 * on a wrong implementation:
 *
 *  - the LEG count (the recording double opens a leg for a read that starts
 *    while nothing is in flight — `makeRecordingQl`), which is the win;
 *  - the resolved ENVELOPE, written out in full, which must not move;
 *  - the READS issued — objects, filters and limits — which must not move
 *    either, save the one recorded widening below.
 *
 * The envelopes and the reads were captured from the sequential version
 * (`origin/main` 913fd6df8a, `resolve-authz-context.ts` before this change)
 * on these exact fixtures; only the leg count differs (3 there, 2 here).
 *
 * [#39981] The ledger read then moved again, into wave 1: it is keyed by type
 * alone now and judged in process for the names it used to be asked about, so
 * it no longer waits on wave 1 at all. The Default Organization read is the
 * one read left after wave 1; a principal that does not ask it resolves in ONE
 * leg. Every envelope below is unchanged; the ledger read's filter and limit
 * moved, written out in {@link LEDGER_READ}.
 *
 * ⛔ The organization read's filter and the organization-less readings it
 * feeds (`grantAppliesInTenant`, `grantAnchorsPlatformStanding`) are NOT edited
 * by this leg — the Default Organization read is still `{ slug: 'default' }`
 * limit 1, and the anchor is still asked of the same rows. Each case pins the
 * `sys_organization` read byte-for-byte.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ADMIN_FULL_ACCESS } from '@objectstack/spec';

import { resetPlatformAdminEmailMemo } from './platform-admin.js';
import { resolveUserAuthzGrants } from './resolve-authz-context.js';
import { makeRecordingQl } from './__tests__/resolve-authz-context.batch-equivalence.testkit.js';

const NOW = Date.parse('2026-10-19T00:00:00.000Z');
const POSTURE_ENV = 'OS_TENANCY_POSTURE';
const MULTI_ORG_ENV = 'OS_MULTI_ORG_ENABLED';
const OWNER_ENV = 'OS_PLATFORM_OWNER_EMAIL';
const ENVS = [POSTURE_ENV, MULTI_ORG_ENV, OWNER_ENV] as const;

let ambient: Record<string, string | undefined> = {};
beforeEach(() => {
  ambient = Object.fromEntries(ENVS.map((k) => [k, process.env[k]]));
  // `single` — the stock showcase's posture — with no configured administrator.
  for (const k of ENVS) delete process.env[k];
  resetPlatformAdminEmailMemo();
});
afterEach(() => {
  for (const k of ENVS) {
    if (ambient[k] === undefined) delete process.env[k];
    else process.env[k] = ambient[k];
  }
  resetPlatformAdminEmailMemo();
});

/** The stock `single` promotion: the first user's `admin_full_access` grant, owned by the Default Organization. */
const promotedAdmin = (grantOrganization: string, organizations: Array<Record<string, unknown>>) => ({
  sys_user: [{ id: 'usr_1', email: 'admin@example.com' }],
  sys_member: [{ id: 'mem_1', user_id: 'usr_1', organization_id: 'org_default', role: 'owner' }],
  sys_user_position: [],
  sys_user_permission_set: [
    { id: 'ups_1', user_id: 'usr_1', permission_set: ADMIN_FULL_ACCESS, organization_id: grantOrganization },
  ],
  sys_permission_set: [{ id: 'pst_1', name: ADMIN_FULL_ACCESS, active: true }],
  sys_organization: organizations,
});
const DEFAULT_ONLY = [{ id: 'org_default', slug: 'default' }];

/**
 * [#39981] The ledger read, issued in wave 1: every position / permission row,
 * keyed by no name. Before, it was keyed by the names wave 1 produced
 * (`name: { $in: NAMES }`, two rows a name) and read after it; those names are
 * now the ones the rows are judged for, in process.
 */
const LEDGER_READ = {
  object: 'sys_metadata_activation',
  where: { metadata_type: { $in: ['position', 'permission'] } },
  limit: 500,
  isSystem: true,
};
const DEFAULT_ORGANIZATION_READ = {
  object: 'sys_organization',
  where: { slug: 'default' },
  limit: 1,
  isSystem: true,
};
const asMultiset = (calls: unknown[]) => calls.map((c) => JSON.stringify(c)).sort();

describe('[#10757 leg 4, #39981] the activation ledger read is a wave-1 read; the Default Organization read follows wave 1', () => {
  it('⭐ the promoted administrator with no active organization: 2 legs, the same envelope, the same reads', async () => {
    const ql = makeRecordingQl(promotedAdmin('org_default', DEFAULT_ONLY));
    const grants = await resolveUserAuthzGrants(ql, 'usr_1', { nowMs: NOW, seedEmail: 'admin@example.com' });

    expect(grants).toEqual({
      positions: ['platform_admin', 'org_owner', 'everyone'],
      permissions: [ADMIN_FULL_ACCESS],
      directPermissions: [ADMIN_FULL_ACCESS],
      systemPermissions: expect.any(Array),
      org_user_ids: ['usr_1'],
      accessible_org_ids: ['org_default'],
      email: 'admin@example.com',
      posture: 'PLATFORM_ADMIN',
      // [ADR-0150 D3] The address of the one set it holds; the catalog here
      // serves it from no package.
      permissionSetAddresses: [{ packageId: null, name: ADMIN_FULL_ACCESS }],
      ...(grants.tabPermissions ? { tabPermissions: grants.tabPermissions } : {}),
    });
    expect(asMultiset(ql.calls)).toEqual(asMultiset([
      { object: 'sys_user', where: { id: 'usr_1' }, limit: 1, isSystem: true },
      { object: 'sys_member', where: { user_id: 'usr_1' }, limit: 200, isSystem: true },
      { object: 'sys_user_position', where: { user_id: 'usr_1' }, limit: 200, isSystem: true },
      { object: 'sys_user_permission_set', where: { user_id: 'usr_1' }, limit: 100, isSystem: true },
      DEFAULT_ORGANIZATION_READ,
      LEDGER_READ,
    ]));
    // Was 3: wave 1, then the organization, then the ledger. Then 2 (#10757
    // leg 4: organization and ledger together). Still 2: the ledger joins wave
    // 1 (#39981), the organization read waits on wave 1's grant rows.
    expect(ql.legs).toBe(2);
    const second = ql.calls.filter((_, i) => ql.legOf[i] === 2).map((c) => c.object).sort();
    expect(second).toEqual(['sys_organization']);
    const first = ql.calls.filter((_, i) => ql.legOf[i] === 1).map((c) => c.object);
    expect(first).toContain('sys_metadata_activation');
  });

  it('the promoted administrator acting IN the Default Organization: 2 legs, the same envelope, the same reads', async () => {
    const ql = makeRecordingQl(promotedAdmin('org_default', DEFAULT_ONLY));
    const grants = await resolveUserAuthzGrants(ql, 'usr_1', {
      nowMs: NOW, tenantId: 'org_default', seedEmail: 'admin@example.com',
    });
    expect(grants.posture).toBe('PLATFORM_ADMIN');
    expect(grants.positions).toEqual(['platform_admin', 'org_owner', 'everyone']);
    expect(grants.permissions).toEqual([ADMIN_FULL_ACCESS]);
    expect(grants.org_user_ids).toEqual(['usr_1']);
    expect(asMultiset(ql.calls)).toEqual(asMultiset([
      { object: 'sys_user', where: { id: 'usr_1' }, limit: 1, isSystem: true },
      { object: 'sys_member', where: { user_id: 'usr_1' }, limit: 200, isSystem: true },
      { object: 'sys_user_position', where: { user_id: 'usr_1' }, limit: 200, isSystem: true },
      { object: 'sys_member', where: { organization_id: 'org_default' }, limit: 1000, isSystem: true },
      { object: 'sys_user_permission_set', where: { user_id: 'usr_1' }, limit: 100, isSystem: true },
      DEFAULT_ORGANIZATION_READ,
      LEDGER_READ,
    ]));
    expect(ql.legs).toBe(2);
  });

  it('a DEACTIVATED admin_full_access still confers nothing — the ledger verdict reaches the parallel anchor', async () => {
    const ql = makeRecordingQl({
      ...promotedAdmin('org_default', DEFAULT_ONLY),
      sys_metadata_activation: [{ metadata_type: 'permission', name: ADMIN_FULL_ACCESS, active: false }],
    });
    const grants = await resolveUserAuthzGrants(ql, 'usr_1', { nowMs: NOW, seedEmail: 'admin@example.com' });
    expect(grants.posture).toBe('MEMBER');
    expect(grants.positions).not.toContain('platform_admin');
    expect(grants.permissions).not.toContain(ADMIN_FULL_ACCESS);
    expect(ql.legs).toBe(2);
  });

  it('⚠️ the one recorded widening: another organization\'s grant asks the ledger about its name, and still confers nothing', async () => {
    // The anchoring is open until the organization read answers, so the ledger
    // is asked about `admin_full_access` too. The sequential version did not
    // ask (the grant turned out not to apply). The answer is unchanged: the
    // grant applies neither in this tenant nor as the anchor, so neither the
    // set nor standing is conferred, and the ledger's verdict on the name is
    // read by nobody.
    const orgs = [{ id: 'org_default', slug: 'default' }, { id: 'org_b', slug: 'b' }];
    const ql = makeRecordingQl(promotedAdmin('org_b', orgs));
    const grants = await resolveUserAuthzGrants(ql, 'usr_1', { nowMs: NOW, seedEmail: 'admin@example.com' });
    expect(grants.posture).toBe('MEMBER');
    expect(grants.permissions).toEqual([]);
    expect(grants.positions).toEqual(['org_owner', 'everyone']);
    expect(ql.calls.find((c) => c.object === 'sys_organization')).toEqual(DEFAULT_ORGANIZATION_READ);
    expect(ql.calls.find((c) => c.object === 'sys_metadata_activation')).toEqual(LEDGER_READ);
    expect(ql.legs).toBe(2);
  });

  it('a principal holding no organization-owned admin_full_access issues no organization read, as before', async () => {
    const ql = makeRecordingQl({
      ...promotedAdmin('org_default', DEFAULT_ONLY),
      sys_user_permission_set: [],
    });
    const grants = await resolveUserAuthzGrants(ql, 'usr_1', { nowMs: NOW, seedEmail: 'admin@example.com' });
    expect(grants.posture).toBe('MEMBER');
    expect(ql.calls.map((c) => c.object)).not.toContain('sys_organization');
    expect(ql.calls.find((c) => c.object === 'sys_metadata_activation')).toEqual(LEDGER_READ);
    // [#39981] Was 2 (wave 1, then the ledger): no read waits on wave 1 now.
    expect(ql.legs).toBe(1);
  });
});

/**
 * [#39981] What reading the ledger in wave 1, keyed by no name, must leave
 * exactly as it was: the verdict on a name, the read's widening past its first
 * bound, and WHEN a failed ledger read fails the resolution.
 */
describe('[#39981] the wave-1 ledger read answers what the keyed read answered', () => {
  /** A member of `org_a` holding the position `sales_rep`, acting in `org_a`. */
  const salesRep = (ledger: Array<Record<string, unknown>>) => ({
    sys_user: [{ id: 'usr_1', email: 'rep@example.com' }],
    sys_member: [{ id: 'mem_1', user_id: 'usr_1', organization_id: 'org_a', role: 'member' }],
    sys_user_position: [{ id: 'up_1', user_id: 'usr_1', position: 'sales_rep', organization_id: 'org_a' }],
    sys_user_permission_set: [],
    sys_position: [{ id: 'pos_1', name: 'sales_rep' }],
    sys_metadata_activation: ledger,
  });
  /** Ledger rows for `n` other positions, switched off: names no principal here holds. */
  const others = (n: number) => Array.from({ length: n }, (_, i) => ({
    id: `act_other_${i}`, metadata_type: 'position', name: `other_${i}`, active: false,
  }));

  it('a ledger past its first bound is read again wider, and a switched-off row past the bound still switches off', async () => {
    const ql = makeRecordingQl(salesRep([
      ...others(600),
      { id: 'act_rep', metadata_type: 'position', name: 'sales_rep', active: false },
    ]));
    const grants = await resolveUserAuthzGrants(ql, 'usr_1', { nowMs: NOW, tenantId: 'org_a' });
    expect(grants.positions).toEqual(['org_member', 'everyone']);
    expect(ql.calls.filter((c) => c.object === 'sys_metadata_activation').map((c) => c.limit)).toEqual([500, 2000]);
  });

  it('rows of names the principal does not hold change nothing — the same envelope as an empty ledger', async () => {
    const withOthers = await resolveUserAuthzGrants(makeRecordingQl(salesRep(others(3))), 'usr_1', { nowMs: NOW, tenantId: 'org_a' });
    const empty = await resolveUserAuthzGrants(makeRecordingQl(salesRep([])), 'usr_1', { nowMs: NOW, tenantId: 'org_a' });
    expect(withOthers).toEqual(empty);
    expect(withOthers.positions).toEqual(['org_member', 'sales_rep', 'everyone']);
  });

  it('a driver `0` reads as switched off, as the keyed read judged it', async () => {
    const grants = await resolveUserAuthzGrants(
      makeRecordingQl(salesRep([{ id: 'act_rep', metadata_type: 'position', name: 'sales_rep', active: 0 }])),
      'usr_1',
      { nowMs: NOW, tenantId: 'org_a' },
    );
    expect(grants.positions).toEqual(['org_member', 'everyone']);
  });

  /** The recording double, with every ledger read failing as an unreachable store does. */
  const ledgerDown = (tables: Record<string, unknown[]>) => {
    const ql = makeRecordingQl(tables);
    const find = ql.find.bind(ql);
    ql.find = async (object: string, opts: any) => {
      if (object === 'sys_metadata_activation') throw new Error('connect ECONNREFUSED 10.0.0.1:5432');
      return find(object, opts);
    };
    return ql;
  };

  it('a failed ledger read fails a principal holding a position, as the round after wave 1 did', async () => {
    const failure = await resolveUserAuthzGrants(ledgerDown(salesRep([])), 'usr_1', { nowMs: NOW, tenantId: 'org_a' })
      .then(() => undefined, (e: unknown) => e as { code?: unknown; status?: unknown });
    expect({ code: failure?.code, status: failure?.status }).toEqual({ code: 'SERVICE_UNAVAILABLE', status: 503 });
  });
});

/**
 * A switched-off permission set grants nothing, whoever holds it — a principal
 * holding no position included. Such a principal (an AI service account never
 * holds the `everyone` anchor) asks the ledger about its direct grants' sets
 * all the same, in the same single leg, and a failed ledger read fails it
 * closed exactly as it fails a person.
 */
describe('a switched-off permission set grants nothing, whoever holds it', () => {
  /** `u` holds one direct grant of `set` in `org_a`, and no position; `kind` is its `principal_kind`. */
  const holder = (kind: string | undefined, set: string, ledger: Array<Record<string, unknown>>) => ({
    sys_user: [{ id: 'u', ...(kind ? { principal_kind: kind } : {}) }],
    sys_user_permission_set: [{ user_id: 'u', permission_set: set, organization_id: 'org_a' }],
    sys_permission_set: [{ name: 'dead_set' }, { name: 'live_set' }],
    sys_metadata_activation: ledger,
  });
  const deadSetOff = [{ metadata_type: 'permission', name: 'dead_set', active: false }];

  it('a principal holding no position: its direct grant of a switched-off set confers nothing, in one leg', async () => {
    const ql = makeRecordingQl(holder('agent', 'dead_set', deadSetOff));
    const grants = await resolveUserAuthzGrants(ql, 'u', { nowMs: NOW, tenantId: 'org_a' });
    expect(grants.positions).toEqual([]);
    expect(grants.permissions).toEqual([]);
    expect(grants.directPermissions).toEqual([]);
    expect(ql.legs).toBe(1);
  });

  it('CONTROL — the same principal\'s grant of a set still switched on confers it', async () => {
    const grants = await resolveUserAuthzGrants(makeRecordingQl(holder('agent', 'live_set', deadSetOff)), 'u', { nowMs: NOW, tenantId: 'org_a' });
    expect(grants.permissions).toEqual(['live_set']);
  });

  it('CONTROL — a person holding the same grant of the switched-off set: nothing', async () => {
    const grants = await resolveUserAuthzGrants(makeRecordingQl(holder(undefined, 'dead_set', deadSetOff)), 'u', { nowMs: NOW, tenantId: 'org_a' });
    expect(grants.positions).toEqual(['everyone']);
    expect(grants.permissions).toEqual([]);
  });

  /** The recording double, with every ledger read failing as an unreachable store does. */
  const ledgerDown = (tables: Record<string, unknown[]>) => {
    const ql = makeRecordingQl(tables);
    const find = ql.find.bind(ql);
    ql.find = async (object: string, opts: any) => {
      if (object === 'sys_metadata_activation') throw new Error('connect ECONNREFUSED 10.0.0.1:5432');
      return find(object, opts);
    };
    return ql;
  };

  it('a failed ledger read fails a principal holding no position closed, as it fails a person', async () => {
    for (const kind of ['agent', undefined]) {
      const failure = await resolveUserAuthzGrants(ledgerDown(holder(kind, 'dead_set', [])), 'u', { nowMs: NOW, tenantId: 'org_a' })
        .then(() => undefined, (e: unknown) => e as { code?: unknown; status?: unknown });
      expect({ code: failure?.code, status: failure?.status }, String(kind)).toEqual({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    }
  });
});
