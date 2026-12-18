// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41302] Setup → Users on a cloud-managed environment: the row actions that
 * follow the roster states its host reports (「邀请已失效」,
 * 「已移出组织 · 已停用」).
 *
 * - A pending row (`source == 'idp_pending'`) is offered Resend Invitation
 *   (`resend_sso_invitation`, the re-add of `admin/add-sso-user`, which tells
 *   the host again) beside Remove Pending User, and no deactivation.
 * - A person's row is offered Deactivate User (`deactivate_managed_user`),
 *   whose confirmation names the hosting organization's consequence, and once
 *   deactivated Reactivate (Resend Invitation) (`reactivate_managed_user`).
 *   The plain Ban / Unban pair is hidden there, and stays on an AI service
 *   account's row.
 * - CONTROL: off a managed environment nothing changes: the plain pair, and
 *   none of the three.
 *
 * Every predicate is EVALUATED through the canonical engine the console
 * delegates to (`@objectstack/formula`), as `remove-pending-sso-user-visibility.test.ts`
 * does, so a predicate that faults fails here loudly.
 */

import { describe, expect, it } from 'vitest';
import { celEngine } from '@objectstack/formula';
import { SysUser } from './sys-user.object.js';

const ADMIN = { id: 'u_admin', email: 'admin@example.com', positions: ['org_owner'], isPlatformAdmin: true };
const ORG_OWNER = { id: 'u_owner', email: 'owner@example.com', positions: ['org_owner'], isPlatformAdmin: false };

const MANAGED = { organization: true, admin: false, cloudManaged: true };
const SELF_HOSTED = { organization: true, admin: true, cloudManaged: false };
/** A console that was served no `cloudManaged` at all: a self-hosted kernel. */
const NO_FLAG = { organization: true, admin: true };

const PENDING = { id: 'usr_p', email: 'p@example.com', source: 'idp_pending', banned: false };
const PERSON = { id: 'usr_m', email: 'm@example.com', source: 'idp_provisioned', banned: false };
const REMOVED = { ...PERSON, banned: true };
const AGENT = { id: 'usr_a', email: 'a@example.com', source: 'env_native', principal_kind: 'agent', banned: false };

type Action = Record<string, unknown>;

function action(name: string): Action {
  const found = ((SysUser.actions ?? []) as Action[]).find((a) => a.name === name);
  if (!found) throw new Error(`sys_user declares no action named "${name}"`);
  return found;
}

function offered(name: string, record: Record<string, unknown>, features: Record<string, unknown>, subject = ADMIN): boolean | string {
  const raw = action(name).visible;
  const source = typeof raw === 'string' ? raw : (raw as { source?: unknown } | undefined)?.source;
  if (typeof source !== 'string') return `NO PREDICATE on ${name}`;
  const r = celEngine.evaluate(
    { dialect: 'cel', source },
    { record, extra: { current_user: subject, user: subject, ctx: { user: subject }, features } },
  );
  if (!r.ok) return `FAULT ${r.error.message.split('\n')[0].trim()}`;
  return typeof r.value === 'boolean' ? r.value : `NON-BOOLEAN ${JSON.stringify(r.value)}`;
}

const LIFECYCLE = ['ban_user', 'unban_user', 'deactivate_managed_user', 'reactivate_managed_user', 'remove_sso_user', 'resend_sso_invitation'] as const;

/** The lifecycle actions offered on `record`, in declaration-independent order. */
function offeredOn(record: Record<string, unknown>, features: Record<string, unknown>, subject = ADMIN): string[] {
  return LIFECYCLE.filter((name) => {
    const v = offered(name, record, features, subject);
    if (typeof v === 'string') throw new Error(`${name} on ${JSON.stringify(record)}: ${v}`);
    return v;
  });
}

describe('[#41302] Setup → Users on a managed environment offers the actions each roster state needs', () => {
  it('a pending row (where 「邀请已失效」 is drawn): Resend Invitation and Remove Pending User, nothing else', () => {
    expect(offeredOn(PENDING, MANAGED)).toEqual(['remove_sso_user', 'resend_sso_invitation']);
  });

  it('a person who has signed in: Deactivate User, the managed one', () => {
    expect(offeredOn(PERSON, MANAGED)).toEqual(['deactivate_managed_user']);
  });

  it('a deactivated person (where 「已移出组织 · 已停用」 is drawn): Reactivate (Resend Invitation) alone', () => {
    expect(offeredOn(REMOVED, MANAGED)).toEqual(['reactivate_managed_user']);
  });

  it('a deactivated pending person: Reactivate (Resend Invitation) and Remove Pending User, never Resend Invitation (the door would not send it)', () => {
    // L2 S1: a person deactivated while still pending (Ban User was offered on
    // a pending row before the managed pair) is not left with removal alone.
    expect(offeredOn({ ...PENDING, banned: true }, MANAGED)).toEqual(['reactivate_managed_user', 'remove_sso_user']);
  });

  it('an AI service account keeps the plain Ban / Unban pair', () => {
    expect(offeredOn(AGENT, MANAGED)).toEqual(['ban_user']);
    expect(offeredOn({ ...AGENT, banned: true }, MANAGED)).toEqual(['unban_user']);
  });

  it('CONTROL: self-hosted, flag off or never served, is unchanged: the plain pair only', () => {
    for (const features of [SELF_HOSTED, NO_FLAG]) {
      expect(offeredOn(PERSON, features)).toEqual(['ban_user']);
      expect(offeredOn(REMOVED, features)).toEqual(['unban_user']);
      expect(offeredOn(PENDING, features)).toEqual(['ban_user']);
    }
  });

  it('CONTROL: an organization owner without platform-admin standing is offered none of them', () => {
    for (const record of [PENDING, PERSON, REMOVED, AGENT]) {
      expect(offeredOn(record, MANAGED, ORG_OWNER)).toEqual([]);
    }
  });

  it('the managed pair posts to the Ban / Unban doors; Resend posts the row email to the add door', () => {
    expect(action('deactivate_managed_user')).toMatchObject({ type: 'api', target: '/api/v1/auth/admin/ban-user', recordIdParam: 'userId' });
    expect(action('reactivate_managed_user')).toMatchObject({ type: 'api', target: '/api/v1/auth/admin/unban-user', recordIdParam: 'userId' });
    expect(action('resend_sso_invitation')).toMatchObject({
      type: 'api',
      target: '/api/v1/auth/admin/add-sso-user',
      recordIdParam: 'email',
      recordIdField: 'email',
    });
    // The add door's closed key set: the resend sends no params.
    expect(action('resend_sso_invitation').params ?? []).toEqual([]);
  });

  it("the managed deactivation's confirmation names the hosting organization; the plain one does not", () => {
    const words = (name: string) => {
      const d = action(name).description;
      return typeof d === 'string' ? d : String((d as { source?: unknown } | undefined)?.source ?? '');
    };
    expect(words('deactivate_managed_user')).toContain('removed from the hosting organization');
    expect(words('ban_user')).not.toContain('hosting organization');
    const confirm = action('reactivate_managed_user').confirmText;
    expect(typeof confirm === 'string' ? confirm : (confirm as { source?: string }).source).toContain('new invitation');
  });
});

/**
 * ADR-0151: surfaces that mean people, not principals, filter by
 * `principal_kind`. An AI service account's row is not offered the three
 * person-only admin actions — Set Password (it holds no password), Set
 * Manager (its accountable owner is `accountable_user_id`, never a reporting
 * line) and Impersonate User (it never holds a session) — managed or not.
 *
 * CONTROLs: a person's row, a row stamped `human`, and a row the console did
 * not project `principal_kind` for keep every offer each action's other terms
 * allow (Set Password stays hidden on a managed environment, its own rule).
 */
describe('[ADR-0151] the person-only admin actions are not offered on an AI service account row', () => {
  const PERSON_ONLY = ['set_user_password', 'set_user_manager', 'impersonate_user'] as const;

  function personOnlyOn(record: Record<string, unknown>, features: Record<string, unknown>, subject = ADMIN): string[] {
    return PERSON_ONLY.filter((name) => {
      const v = offered(name, record, features, subject);
      if (typeof v === 'string') throw new Error(`${name} on ${JSON.stringify(record)}: ${v}`);
      return v;
    });
  }

  it('an AI service account row is offered none of the three, self-hosted or managed', () => {
    for (const features of [SELF_HOSTED, NO_FLAG, MANAGED]) {
      expect(personOnlyOn(AGENT, features), JSON.stringify(features)).toEqual([]);
    }
  });

  it.each([
    ["a person's local row (principal_kind 'human')", { ...PERSON, source: 'env_native', principal_kind: 'human' }],
    ["a person's IdP-provisioned row (principal_kind 'human')", { ...PERSON, principal_kind: 'human' }],
    ['a row with no stored principal_kind, which reads as a person', { ...PERSON, source: 'env_native' }],
    ['the sparse face (no column projected but the id)', { id: 'usr_x' }],
  ])('CONTROL: %s is offered all three self-hosted', (_row, record) => {
    expect(personOnlyOn(record, SELF_HOSTED)).toEqual(['set_user_password', 'set_user_manager', 'impersonate_user']);
  });

  it("CONTROL: a person's row on a managed environment keeps Set Manager; Set Password and Impersonate stay hidden by their own rules", () => {
    // `MANAGED` serves `admin: false`, the impersonation door's plugin gate.
    expect(personOnlyOn(PERSON, MANAGED)).toEqual(['set_user_manager']);
  });

  it('CONTROL: an organization owner without platform-admin standing is offered none of them on a person row', () => {
    expect(personOnlyOn({ ...PERSON, source: 'env_native' }, SELF_HOSTED, ORG_OWNER)).toEqual([]);
  });
});
