// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D8 / #3697] The scope-bounded issuance path gets a caller — proven
 * over the real HTTP route, not against a hook in isolation.
 *
 * The gap: D8 authorizes invitation *placement* against the issuer's
 * `adminScope` (ADR-0090 D12), but nobody could reach that gate in a state
 * where it narrowed anything. better-auth grants `invitation: ["create"]` to
 * `owner`/`admin` only, and under a wall-enforcing posture those two are
 * auto-elevated to tenant admins — for whom the gate short-circuits. The
 * `delegated_admin` org role is the missing principal.
 *
 * Registering it alone would have been a four-step privilege escalation:
 * better-auth's `creatorRole` guard (default `owner`) blocks inviting an
 * **owner** but not an **admin**, and an accepted `admin` membership is
 * auto-elevated to `organization_admin` → wildcard `modifyAllRecords` →
 * `isTenantAdmin()`. So the role ships with a role cap in the framework's own
 * `beforeCreateInvitation` hook, and this file pins BOTH halves end to end:
 *
 *  1. a `delegated_admin` may actually issue an invitation (the role reaches
 *     the endpoint — the unit tests can only prove the roles map was built);
 *  2. the same principal issuing `role: "admin"` is refused, with no
 *     invitation row left behind;
 *  3. a plain `member` still cannot invite at all — so it is the ROLE that
 *     opened the endpoint, not some unrelated loosening.
 *
 * [#23945] Each cap refusal is pinned on its ADR-0112 `code`, the way
 * better-auth's own `owner` refusal on this endpoint carries one — a client
 * (the console's Invite User dialog) branches on it, never on the prose. The
 * cap's third code, `INVITE_ISSUER_UNVERIFIED`, has no input that reaches it
 * through this door (better-auth refuses a non-member before the hook runs);
 * it is pinned at the unit level in plugin-auth's `auth-manager.test.ts`.
 *
 * [#24243] The placement gate behind the cap is pinned on its code here too:
 * the delegate's out-of-scope placement answers
 * `INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE`. Its two other answers have no door
 * on this boot and are pinned at the unit level beside the cap's: the harness
 * always registers plugin-security's placement service, so
 * `INVITE_PLACEMENT_UNSUPPORTED` is unreachable, and a store fault (503
 * `SERVICE_UNAVAILABLE`) needs a store that cannot answer.
 *
 * Harness note: `bootStack` boots the production `single` shape, so the
 * Default Organization exists from the boot (ADR-0131 D3); this file sets
 * membership roles in system context, which is the only writer
 * better-auth-managed tables accept (ADR-0092).
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SYSTEM_CTX = { isSystem: true };

async function findRows(ql: any, object: string, where: any, limit = 50): Promise<any[]> {
  const rows = await ql.find(object, { where, limit }, { context: SYSTEM_CTX });
  return Array.isArray(rows) ? rows : (rows?.records ?? []);
}

/** The membership row the sign-up reconciler writes lands asynchronously
 *  (better-auth defers `user.create.after` past the signup transaction). */
async function waitForMembership(ql: any, userId: string): Promise<any> {
  for (let i = 0; i < 40; i++) {
    const rows = await findRows(ql, 'sys_member', { user_id: userId }, 5);
    if (rows.length > 0) return rows[0];
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no sys_member row appeared for ${userId}`);
}

describe('#3697: delegated_admin may invite — as `member` only', () => {
  let stack: VerifyStack;
  let ql: any;
  let orgId: string;
  let adminToken: string;
  let delegateToken: string;
  let plainMemberToken: string;

  beforeAll(async () => {
    stack = await bootShowcase({});
    adminToken = await stack.signIn(); // the seeded dev admin
    ql = await stack.kernel.getServiceAsync<any>('objectql');

    // [ADR-0131 D3] The Default Organization is a boot invariant under
    // `single`: the boot created it before the seeds loaded. Read it — minting
    // a second `slug: 'default'` row is refused as a duplicate.
    const [org] = await findRows(ql, 'sys_organization', { slug: 'default' }, 1);
    expect(org?.id, 'the boot created the Default Organization').toBeTruthy();
    orgId = String(org.id);

    // The owner bind made the dev admin the Default Organization's owner; this
    // re-asserts it. They are who PROVISIONS a delegate, and the reference for
    // "an org owner's behavior is unchanged by any of this".
    const [adminUser] = await findRows(ql, 'sys_user', { email: 'admin@objectos.ai' }, 1);
    const adminMembers = await findRows(ql, 'sys_member', { user_id: adminUser.id }, 5);
    if (adminMembers.length > 0) {
      await ql.update(
        'sys_member',
        { id: adminMembers[0].id, organization_id: orgId, role: 'owner' },
        { context: SYSTEM_CTX },
      );
    } else {
      await ql.insert(
        'sys_member',
        { user_id: adminUser.id, organization_id: orgId, role: 'owner' },
        { context: SYSTEM_CTX },
      );
    }

    // The delegate: an ordinary user promoted to the delegated issuer grade.
    // Deliberately NOT owner/admin — that is the whole point of the role.
    delegateToken = await stack.signUp('delegate.3697@example.com', 'Delegate!Pass123', 'Delegate 3697');
    const [delegateUser] = await findRows(ql, 'sys_user', { email: 'delegate.3697@example.com' }, 1);
    const delegateMember = await waitForMembership(ql, String(delegateUser.id));
    expect(delegateMember.role).toBe('member'); // the reconciler's default
    await ql.update(
      'sys_member',
      { id: delegateMember.id, role: 'delegated_admin' },
      { context: SYSTEM_CTX },
    );

    // The control: an ordinary member, left alone.
    plainMemberToken = await stack.signUp('plain.3697@example.com', 'Plain!Pass123', 'Plain 3697');
    const [plainUser] = await findRows(ql, 'sys_user', { email: 'plain.3697@example.com' }, 1);
    await waitForMembership(ql, String(plainUser.id));
  }, 180_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  it('a delegated_admin CAN issue an invitation — the gate finally has a caller', async () => {
    const res = await stack.apiAs(delegateToken, 'POST', '/auth/organization/invite-member', {
      email: 'invitee.member.3697@example.com',
      role: 'member',
      organizationId: orgId,
    });

    expect(res.status, await res.clone().text()).toBe(200);
    const rows = await findRows(ql, 'sys_invitation', { email: 'invitee.member.3697@example.com' }, 5);
    expect(rows.length).toBe(1);
    expect(rows[0].role).toBe('member');
  }, 30_000);

  it('the same delegate issuing `admin` is REFUSED, with no invitation row left behind', async () => {
    // The escalation chain in one request: were this to succeed, acceptance
    // would write sys_member(role='admin') and auto-org-admin-grant would turn
    // a subtree-scoped delegate's invitee into a tenant admin.
    const res = await stack.apiAs(delegateToken, 'POST', '/auth/organization/invite-member', {
      email: 'invitee.admin.3697@example.com',
      role: 'admin',
      organizationId: orgId,
    });

    const body = await res.clone().json();
    expect(res.status, JSON.stringify(body)).toBe(403);
    expect(body?.code).toBe('INVITE_ROLE_ABOVE_ISSUER');
    // Rejecting throws out of the endpoint BEFORE the row is written.
    expect(
      (await findRows(ql, 'sys_invitation', { email: 'invitee.admin.3697@example.com' }, 5)).length,
    ).toBe(0);
  }, 30_000);

  it('the same delegate minting another delegate is REFUSED as member-only, with no invitation row', async () => {
    // [#23945] Not outranked — `delegated_admin` grades as a member — but a
    // delegated issuer may invite only as `member`: a distinct refusal, so a
    // distinct code.
    const res = await stack.apiAs(delegateToken, 'POST', '/auth/organization/invite-member', {
      email: 'invitee.subdelegate.3697@example.com',
      role: 'delegated_admin',
      organizationId: orgId,
    });

    const body = await res.clone().json();
    expect(res.status, JSON.stringify(body)).toBe(403);
    expect(body?.code).toBe('INVITE_ISSUER_MEMBER_ONLY');
    expect(
      (await findRows(ql, 'sys_invitation', { email: 'invitee.subdelegate.3697@example.com' }, 5)).length,
    ).toBe(0);
  }, 30_000);

  it('the same delegate requesting PLACEMENT outside their scope is REFUSED by the gate, on its code, with no invitation row', async () => {
    // [ADR-0105 D8, #24243] A plain `member` invitation passes the role cap, so
    // the only thing left to judge is the placement intent: the delegated
    // administration gate dry-runs the `sys_user_position` rows acceptance would
    // write, against the ISSUER's adminScope (ADR-0090 D12). This delegate holds
    // the org role and no adminScope at all, so any unit is outside it. The
    // refusal is the gate's own `PermissionDeniedError`, so it answers the
    // registered `INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE`, not a store outage.
    const res = await stack.apiAs(delegateToken, 'POST', '/auth/organization/invite-member', {
      email: 'invitee.placed.3697@example.com',
      role: 'member',
      organizationId: orgId,
      businessUnitId: 'bu_outside_24243',
      positions: ['placement_probe_24243'],
    });

    const body = await res.clone().json();
    expect(res.status, JSON.stringify(body)).toBe(403);
    expect(body?.code).toBe('INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE');
    expect(
      (await findRows(ql, 'sys_invitation', { email: 'invitee.placed.3697@example.com' }, 5)).length,
    ).toBe(0);
  }, 30_000);

  it('the same delegate naming a unit and no position is judged on the unit, and REFUSED outside their scope', async () => {
    const res = await stack.apiAs(delegateToken, 'POST', '/auth/organization/invite-member', {
      email: 'invitee.unitonly.44075@example.com',
      role: 'member',
      organizationId: orgId,
      businessUnitId: 'bu_outside_44075',
    });

    const body = await res.clone().json();
    expect(res.status, JSON.stringify(body)).toBe(403);
    expect(body?.code).toBe('INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE');
    expect(
      (await findRows(ql, 'sys_invitation', { email: 'invitee.unitonly.44075@example.com' }, 5)).length,
    ).toBe(0);
  }, 30_000);

  it('an invitation into a unit that is switched off is REFUSED, for an organization owner too', async () => {
    const email = 'invitee.unitoff.44075@example.com';
    await ql.insert(
      'sys_business_unit',
      { id: 'bu_off_44075', name: 'Closed Branch', kind: 'department', organization_id: orgId, active: false },
      { context: SYSTEM_CTX },
    );
    const res = await stack.apiAs(adminToken, 'POST', '/auth/organization/invite-member', {
      email,
      role: 'member',
      organizationId: orgId,
      businessUnitId: 'bu_off_44075',
    });

    const body = await res.clone().json();
    expect(res.status, JSON.stringify(body)).toBe(403);
    expect(body?.code).toBe('INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE');
    expect(body?.message).toMatch(/is switched off/);
    expect((await findRows(ql, 'sys_invitation', { email }, 5)).length).toBe(0);
  }, 30_000);

  /**
   * The owner invites `email` into a new unit (`null`: into none), the person
   * signs up, `meanwhile` happens, and the person accepts over HTTP. Answers
   * their user id.
   */
  const inviteIntoUnitAndAccept = async (
    email: string,
    unitId: string | null,
    positions: string[],
    meanwhile: (userId: string) => Promise<unknown> = async () => {},
  ): Promise<string> => {
    if (unitId) {
      await ql.insert(
        'sys_business_unit',
        { id: unitId, name: unitId, kind: 'department', organization_id: orgId },
        { context: SYSTEM_CTX },
      );
    }
    const invite = await stack.apiAs(adminToken, 'POST', '/auth/organization/invite-member', {
      email,
      role: 'member',
      organizationId: orgId,
      ...(unitId ? { businessUnitId: unitId } : {}),
      ...(positions.length > 0 ? { positions } : {}),
    });
    expect(invite.status, await invite.clone().text()).toBe(200);
    const [invitation] = await findRows(ql, 'sys_invitation', { email }, 5);

    const inviteeToken = await stack.signUp(email, 'Invitee!Pass123', 'Invitee 44075');
    const [invitee] = await findRows(ql, 'sys_user', { email }, 1);
    // Accepting needs a verified address.
    await ql.update('sys_user', { id: invitee.id, email_verified: true }, { context: SYSTEM_CTX });
    await meanwhile(String(invitee.id));
    const accept = await stack.apiAs(inviteeToken, 'POST', '/auth/organization/accept-invitation', {
      invitationId: String(invitation.id),
    });
    expect(accept.status, await accept.clone().text()).toBe(200);
    return String(invitee.id);
  };

  it('accepting an invitation that names a unit puts the person in it, as their one primary unit', async () => {
    const userId = await inviteIntoUnitAndAccept('invitee.joins.44075@example.com', 'bu_south_44075', []);

    const memberships = await findRows(ql, 'sys_business_unit_member', { user_id: userId });
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ business_unit_id: 'bu_south_44075', organization_id: orgId });
    expect(Boolean(memberships[0].is_primary)).toBe(true);
  }, 30_000);

  it('a person who already has a primary unit joins the invited one and keeps theirs', async () => {
    const userId = await inviteIntoUnitAndAccept('invitee.second.44075@example.com', 'bu_east_44075', [], async (id) => {
      await ql.insert(
        'sys_business_unit',
        { id: 'bu_home_44075', name: 'Home', kind: 'department', organization_id: orgId },
        { context: SYSTEM_CTX },
      );
      await ql.insert(
        'sys_business_unit_member',
        { user_id: id, business_unit_id: 'bu_home_44075', organization_id: orgId },
        { context: SYSTEM_CTX },
      );
    });

    const memberships = await findRows(ql, 'sys_business_unit_member', { user_id: userId });
    expect(Object.fromEntries(memberships.map((m) => [m.business_unit_id, Boolean(m.is_primary)]))).toEqual({
      bu_home_44075: true,
      bu_east_44075: false,
    });
  }, 30_000);

  it('a unit switched off after the invitation was sent: the person joins the organization, and nothing of the placement is written', async () => {
    const positions = ['showcase_contributor'];
    // The same invitation into a unit that stays on writes both, so the
    // absence below is the switch's doing.
    const placed = await inviteIntoUnitAndAccept('invitee.on.44075@example.com', 'bu_on_44075', positions);
    expect(await findRows(ql, 'sys_business_unit_member', { user_id: placed })).toHaveLength(1);
    expect(await findRows(ql, 'sys_user_position', { user_id: placed, business_unit_id: 'bu_on_44075' })).toHaveLength(1);

    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const userId = await inviteIntoUnitAndAccept('invitee.closed.44075@example.com', 'bu_closed_44075', positions, () =>
        ql.update('sys_business_unit', { id: 'bu_closed_44075', active: false }, { context: SYSTEM_CTX }),
      );

      expect(await findRows(ql, 'sys_member', { user_id: userId, organization_id: orgId })).toHaveLength(1);
      expect((await findRows(ql, 'sys_invitation', { email: 'invitee.closed.44075@example.com' }))[0].status).toBe('accepted');
      expect(await findRows(ql, 'sys_business_unit_member', { user_id: userId })).toEqual([]);
      expect(await findRows(ql, 'sys_user_position', { user_id: userId, business_unit_id: 'bu_closed_44075' })).toEqual([]);
      // One error says so, with the reason.
      expect(errors.mock.calls.filter(([m]) => String(m).includes('invitation placement failed'))).toEqual([
        [
          expect.stringContaining('If the placement was refused, do not write it as it stands'),
          expect.objectContaining({ userId, businessUnitId: 'bu_closed_44075', reason: expect.stringMatching(/is switched off/) }),
        ],
      ]);
    } finally {
      errors.mockRestore();
    }
  }, 60_000);

  it('positions with no unit are given on acceptance, as an assignment made by hand without a unit is stored', async () => {
    const userId = await inviteIntoUnitAndAccept('invitee.nounit.46626@example.com', null, ['showcase_contributor']);

    const [owner] = await findRows(ql, 'sys_user', { email: 'admin@objectos.ai' }, 1);
    const held = await findRows(ql, 'sys_user_position', { user_id: userId, position: 'showcase_contributor' });
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ organization_id: orgId, granted_by: owner.id });
    expect(held[0].business_unit_id ?? null).toBeNull();
    expect(await findRows(ql, 'sys_business_unit_member', { user_id: userId })).toEqual([]);
  }, 30_000);

  it('a position no catalog entry carries is REFUSED by name, as the direct assignment is, with no invitation row and no mail', async () => {
    const unknown = 'no_such_position_47127';
    await ql.insert(
      'sys_business_unit',
      { id: 'bu_named_47127', name: 'Named Branch', kind: 'department', organization_id: orgId },
      { context: SYSTEM_CTX },
    );
    const [owner] = await findRows(ql, 'sys_user', { email: 'admin@objectos.ai' }, 1);
    const direct = await stack.apiAs(adminToken, 'POST', '/data/sys_user_position', {
      user_id: owner.id,
      position: unknown,
      organization_id: orgId,
    });
    const directBody: any = await direct.json();
    expect([direct.status, directBody?.error?.code ?? directBody?.code]).toEqual([400, 'VALIDATION_FAILED']);

    const sent: unknown[] = [];
    let live = true;
    const auth = await stack.kernel.getServiceAsync<any>('auth');
    auth.setEmailService({
      isConfigured: () => live,
      send: async () => ({ id: 'e', status: 'sent' }),
      sendTemplate: async (input: unknown) => (sent.push(input), { id: `e${sent.length}`, status: 'sent' }),
    });
    // With a unit and without one; the real position beside it is not blamed.
    for (const [email, unit] of [
      ['invitee.unknown.47127@example.com', {}],
      ['invitee.unknown.unit.47127@example.com', { businessUnitId: 'bu_named_47127' }],
    ] as const) {
      const res = await stack.apiAs(adminToken, 'POST', '/auth/organization/invite-member', {
        email,
        role: 'member',
        organizationId: orgId,
        positions: ['showcase_contributor', unknown],
        ...unit,
      });
      const body: any = await res.clone().json();
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(body?.code).toBe('VALIDATION_FAILED');
      expect(body?.fields).toEqual([
        expect.objectContaining({ field: 'positions', code: 'reference_not_found', value: unknown }),
      ]);
      expect(await findRows(ql, 'sys_invitation', { email }, 5)).toEqual([]);
    }
    expect(sent).toEqual([]);

    // The delegate has no scope: refused on that, whether or not the name exists.
    const asDelegate = async (position: string) => {
      const res = await stack.apiAs(delegateToken, 'POST', '/auth/organization/invite-member', {
        email: 'invitee.unknown.delegate.47127@example.com', role: 'member', organizationId: orgId, positions: [position],
      });
      return [res.status, await res.json()];
    };
    const refused = await asDelegate('showcase_contributor');
    expect(refused).toMatchObject([403, { code: 'INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE' }]);
    expect(await asDelegate(unknown)).toEqual(refused);

    // The same request with the real position alone is stored, and its mail goes out.
    const res = await stack.apiAs(adminToken, 'POST', '/auth/organization/invite-member', {
      email: 'invitee.known.47127@example.com', role: 'member', organizationId: orgId, positions: ['showcase_contributor'],
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(sent).toHaveLength(1);
    live = false;
  }, 30_000);

  it('a position that is switched off is still a position: accepted, as the direct assignment accepts it', async () => {
    const position = 'showcase_contributor';
    const [owner] = await findRows(ql, 'sys_user', { email: 'admin@objectos.ai' }, 1);
    const entry = await ql.insert(
      'sys_metadata_activation',
      { metadata_type: 'position', name: position, active: false },
      { context: SYSTEM_CTX },
    );
    try {
      const direct = await stack.apiAs(adminToken, 'POST', '/data/sys_user_position', {
        user_id: owner.id, position, organization_id: orgId,
      });
      expect(direct.status, await direct.clone().text()).toBe(201);
      const invite = await stack.apiAs(adminToken, 'POST', '/auth/organization/invite-member', {
        email: 'invitee.off.47127@example.com', role: 'member', organizationId: orgId, positions: [position],
      });
      expect(invite.status, await invite.clone().text()).toBe(200);
    } finally {
      await ql.delete('sys_metadata_activation', { where: { id: entry.id }, context: SYSTEM_CTX });
    }
  }, 30_000);

  it('an invitation stored with an unknown position before the check existed is still sent again and accepted', async () => {
    const email = 'invitee.stored.47127@example.com';
    const userId = await inviteIntoUnitAndAccept(email, null, ['showcase_contributor'], async () => {
      const [invitation] = await findRows(ql, 'sys_invitation', { email }, 5);
      await ql.update('sys_invitation', { id: invitation.id, positions: ['gone_47127'] }, { context: SYSTEM_CTX });
    });
    expect(await findRows(ql, 'sys_member', { user_id: userId, organization_id: orgId })).toHaveLength(1);
    expect((await findRows(ql, 'sys_invitation', { email }, 5))[0].status).toBe('accepted');
    expect((await findRows(ql, 'sys_user_position', { user_id: userId })).map((r) => r.position)).toContain('gone_47127');

    // Sent again while it is pending: renewed, its positions as they are.
    const pending = 'invitee.resent.47127@example.com';
    const invite = (extra: Record<string, unknown>) => stack.apiAs(adminToken, 'POST', '/auth/organization/invite-member', {
      email: pending, role: 'member', organizationId: orgId, ...extra,
    });
    expect((await invite({ positions: ['showcase_contributor'] })).status).toBe(200);
    const [row] = await findRows(ql, 'sys_invitation', { email: pending }, 5);
    await ql.update('sys_invitation', { id: row.id, positions: ['gone_47127'] }, { context: SYSTEM_CTX });
    const resend = await invite({ resend: true });
    expect(resend.status, await resend.clone().text()).toBe(200);
    expect((await resend.json() as any).id).toBe(row.id);
  }, 30_000);

  it('the same delegate naming positions and no unit is REFUSED, with no invitation row', async () => {
    const email = 'invitee.nounit.delegate.46626@example.com';
    const res = await stack.apiAs(delegateToken, 'POST', '/auth/organization/invite-member', {
      email,
      role: 'member',
      organizationId: orgId,
      positions: ['showcase_contributor'],
    });

    const body = await res.clone().json();
    expect(res.status, JSON.stringify(body)).toBe(403);
    expect(body?.code).toBe('INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE');
    expect(await findRows(ql, 'sys_invitation', { email }, 5)).toEqual([]);
  }, 30_000);

  it('an org owner CAN invite someone AS a delegated_admin — the provisioning flow', async () => {
    // How a delegate comes to exist in the first place. Both `sys_invitation.role`
    // and `sys_member.role` are enforced selects, so this is also the proof that
    // the new role is storable on the invitation as well as the membership — a
    // role missing from either list is a role that cannot be handed out.
    const res = await stack.apiAs(adminToken, 'POST', '/auth/organization/invite-member', {
      email: 'invitee.delegate.3697@example.com',
      role: 'delegated_admin',
      organizationId: orgId,
    });

    expect(res.status, await res.clone().text()).toBe(200);
    const rows = await findRows(ql, 'sys_invitation', { email: 'invitee.delegate.3697@example.com' }, 5);
    expect(rows.length).toBe(1);
    expect(rows[0].role).toBe('delegated_admin');
  }, 30_000);

  it('a plain member still cannot invite at all — the ROLE is what opened the endpoint', async () => {
    const res = await stack.apiAs(plainMemberToken, 'POST', '/auth/organization/invite-member', {
      email: 'invitee.frommember.3697@example.com',
      role: 'member',
      organizationId: orgId,
    });

    expect(res.status).toBe(403);
    expect(
      (await findRows(ql, 'sys_invitation', { email: 'invitee.frommember.3697@example.com' }, 5))
        .length,
    ).toBe(0);
  }, 30_000);
});
