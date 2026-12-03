// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34225] With SSO-only mode on, Setup → Users does not offer Set Password
 * (`sys_user.set_user_password`) on a row its door refuses. The door,
 * plugin-auth's `admin/set-user-password`, refuses an IdP-provisioned user
 * (`source == 'idp_provisioned'`) under SSO-only mode unless the platform
 * administrator is setting their own break-glass password
 * (`sso-only-local-password.ts`, `judgeSsoOnlyLocalPassword`). The predicate
 * reads the two facts that door reads: `features.ssoEnforced` (served from the
 * same SSO-only accessor) and the row's `source`.
 *
 * CONTROLs: a local-password row keeps the offer under SSO-only mode, the
 * administrator's own IdP-provisioned row keeps it (break-glass), and with
 * SSO-only mode off, or no flag served, or `source` not projected, every row
 * keeps today's offer. The cloud-managed and platform-admin terms are pinned
 * by `cloud-managed-visibility.test.ts` and `action-state-visibility.test.ts`.
 *
 * The predicate is EVALUATED through the canonical engine the console
 * delegates to (`@objectstack/formula`), on the parsed object.
 */

import { describe, expect, it } from 'vitest';
import { celEngine } from '@objectstack/formula';
import { SysUser } from './sys-user.object.js';

const ADMIN = { id: 'u_admin', email: 'admin@example.com', positions: ['org_owner'], isPlatformAdmin: true };

/** What a self-hosted kernel serves, SSO-only mode on. */
const SSO_ONLY = { admin: true, cloudManaged: false, ssoEnforced: true };

const IDP_ROW = { id: 'usr_idp', email: 'idp@example.com', source: 'idp_provisioned' };

function visibleSource(): string {
  const action = ((SysUser.actions ?? []) as Array<Record<string, unknown>>).find((a) => a.name === 'set_user_password');
  if (!action) throw new Error('sys_user declares no action named "set_user_password"');
  const raw = action.visible;
  const source = typeof raw === 'string' ? raw : (raw as { source?: unknown } | undefined)?.source;
  if (typeof source !== 'string') throw new Error('set_user_password has no CEL source');
  return source;
}

/** The verdict, or the fault spelled out so a faulting predicate fails loudly. */
function offered(record: Record<string, unknown>, features: Record<string, unknown>, subject = ADMIN): boolean | string {
  const r = celEngine.evaluate(
    { dialect: 'cel', source: visibleSource() },
    { record, extra: { current_user: subject, user: subject, ctx: { user: subject }, features } },
  );
  if (!r.ok) return `FAULT ${r.error.message.split('\n')[0].trim()}`;
  return typeof r.value === 'boolean' ? r.value : `NON-BOOLEAN ${JSON.stringify(r.value)}`;
}

describe('Set Password is not offered on a row SSO-only mode refuses', () => {
  it('is hidden on an IdP-provisioned row while SSO-only mode is on', () => {
    expect(offered(IDP_ROW, SSO_ONLY)).toBe(false);
  });

  it.each([
    ['a local-password row (env_native)', { ...IDP_ROW, source: 'env_native' }],
    ['a row with no stored source (null)', { ...IDP_ROW, source: null }],
    ['a pending row (idp_pending), which this rule does not refuse', { ...IDP_ROW, source: 'idp_pending' }],
    ["the administrator's own IdP-provisioned row (break-glass)", { ...IDP_ROW, id: ADMIN.id }],
    ['a row the console did not project source for', { id: 'usr_idp', email: 'idp@example.com' }],
  ])('CONTROL: is offered on %s while SSO-only mode is on', (_row, record) => {
    expect(offered(record, SSO_ONLY)).toBe(true);
  });

  it.each([
    ['SSO-only mode is off', { ...SSO_ONLY, ssoEnforced: false }],
    ['no ssoEnforced flag is served', { admin: true, cloudManaged: false }],
  ])('CONTROL: every row keeps today\'s offer when %s', (_case, features) => {
    for (const source of ['idp_provisioned', 'env_native', null]) {
      expect(offered({ ...IDP_ROW, source }, features), String(source)).toBe(true);
    }
  });

  it('CONTROL: a platform admin is still required, and cloud-managed still hides it', () => {
    const notAdmin = { ...ADMIN, isPlatformAdmin: false };
    expect(offered({ ...IDP_ROW, source: 'env_native' }, SSO_ONLY, notAdmin)).toBe(false);
    expect(offered({ ...IDP_ROW, source: 'env_native' }, { ...SSO_ONLY, cloudManaged: true })).toBe(false);
  });
});
