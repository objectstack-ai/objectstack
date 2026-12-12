// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D6] An AI service account's stop is lifted only through resume:
 * the rule the `sys_user` row guard applies to every writer
 * (`service-account-stop-guard.ts`). Refusals assert `code` AND `status`
 * (ADR-0112). The vendor write and the doors are pinned on a real engine in
 * `scim-deactivation-reconcile-user.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import {
  judgeServiceAccountStopInsert,
  judgeServiceAccountStopWrite,
  runAsPlatformAdministratorBan,
  runAsServiceAccountResume,
} from './service-account-stop-guard.js';
import { isServiceAccountSuspensionReason, SERVICE_ACCOUNT_SUSPENDED_REASON } from './service-account-lifecycle.js';

const ID = 'usr_agent';
const SUSPENDED = { id: ID, principal_kind: 'agent', banned: true, ban_reason: 'Accountable owner banned by an administrator', ban_expires: null };
const RUNNING = { id: ID, principal_kind: 'agent', banned: false, ban_reason: null, ban_expires: null };

const verdict = (data: Record<string, unknown>, previous: Record<string, unknown>): { code?: string; status?: number } | 'admitted' => {
  try {
    judgeServiceAccountStopWrite(data, previous);
    return 'admitted';
  } catch (e) {
    const err = e as { code?: string; status?: number };
    return { code: err.code, status: err.status };
  }
};

const REFUSED = { code: 'PERMISSION_DENIED', status: 403 };

describe('ADR-0151 D6 judgeServiceAccountStopWrite', () => {
  it('refuses lifting a stop, in either spelling of the columns', () => {
    expect(verdict({ banned: false, ban_reason: null, ban_expires: null }, SUSPENDED)).toEqual(REFUSED);
    expect(verdict({ banned: false, banReason: null, banExpires: null }, SUSPENDED)).toEqual(REFUSED);
  });

  it('refuses giving a stop an expiry, on a running account too', () => {
    expect(verdict({ ban_expires: new Date(Date.now() + 2_000) }, SUSPENDED)).toEqual(REFUSED);
    expect(verdict({ banned: true, banReason: 'x', banExpires: new Date(Date.now() + 2_000) }, RUNNING)).toEqual(REFUSED);
  });

  it('refuses relabelling a stop in force, and admits writing its own reason again', () => {
    expect(verdict({ ban_reason: 'Relabelled' }, SUSPENDED)).toEqual(REFUSED);
    expect(verdict({ banned: true, ban_reason: SUSPENDED.ban_reason }, SUSPENDED)).toBe('admitted');
  });

  it('admits stopping a running account, a lapsed stop being renewed, and clearing an expiry', () => {
    expect(verdict({ banned: true, ban_reason: 'AI service account suspended', ban_expires: null }, RUNNING)).toBe('admitted');
    const lapsed = { ...SUSPENDED, ban_reason: 'Cooling off', ban_expires: new Date(Date.now() - 60_000).toISOString() };
    expect(verdict({ banned: true, ban_reason: 'Accountable owner banned by an administrator', ban_expires: null }, lapsed)).toBe('admitted');
    expect(verdict({ ban_expires: null }, { ...SUSPENDED, ban_expires: new Date(Date.now() + 60_000).toISOString() })).toBe('admitted');
  });

  it('judges every spelling of a column the write names: one that fails refuses the write', () => {
    const later = new Date(Date.now() + 60_000);
    expect(verdict({ ban_expires: null, banExpires: later }, RUNNING)).toEqual(REFUSED);
    expect(verdict({ banned: true, ban_reason: SUSPENDED.ban_reason, banReason: 'Relabelled' }, SUSPENDED)).toEqual(REFUSED);
    // CONTROL: both spellings, each one the rule admits.
    expect(verdict({ banned: true, ban_reason: SUSPENDED.ban_reason, banReason: SUSPENDED.ban_reason, ban_expires: null, banExpires: null }, SUSPENDED)).toBe('admitted');
  });

  it('refuses creating an account whose stop has an expiry, in either spelling; CONTROL: one with no expiry', () => {
    const insertVerdict = (data: Record<string, unknown>) => {
      try {
        judgeServiceAccountStopInsert(data);
        return 'admitted';
      } catch (e) {
        const err = e as { code?: string; status?: number };
        return { code: err.code, status: err.status };
      }
    };
    const later = new Date(Date.now() + 60_000);
    expect(insertVerdict({ banned: true, ban_expires: later })).toEqual(REFUSED);
    expect(insertVerdict({ banned: true, ban_expires: null, banExpires: later })).toEqual(REFUSED);
    expect(insertVerdict({ banned: true, ban_reason: 'Cooling off', ban_expires: null })).toBe('admitted');
  });

  it('admits a write that names no ban column', () => {
    expect(verdict({ name: 'Renamed' }, SUSPENDED)).toBe('admitted');
  });

  it('admits the lift inside the resume scope of that account only', async () => {
    const lift = { banned: false, ban_reason: null, ban_expires: null };
    await runAsServiceAccountResume(ID, async () => {
      expect(verdict(lift, SUSPENDED)).toBe('admitted');
      expect(verdict(lift, { ...SUSPENDED, id: 'usr_other_agent' })).toEqual(REFUSED);
    });
    expect(verdict(lift, SUSPENDED)).toEqual(REFUSED);
  });

  it('spends the resume admission on the first write of a ban column on that account: a second write in the scope is refused', async () => {
    const lift = { banned: false, ban_reason: null, ban_expires: null };
    await runAsServiceAccountResume(ID, async () => {
      expect(verdict({ name: 'Renamed' }, SUSPENDED), 'a write naming no ban column spends nothing').toBe('admitted');
      expect(verdict(lift, SUSPENDED)).toBe('admitted');
      expect(verdict(lift, SUSPENDED)).toEqual(REFUSED);
    });
  });

  it('admits no write the resume scope scheduled to land after its work returned', async () => {
    const lift = { banned: false, ban_reason: null, ban_expires: null };
    let deferred: Promise<ReturnType<typeof verdict>> | undefined;
    await runAsServiceAccountResume(ID, async () => {
      deferred = new Promise((resolve) => setTimeout(() => resolve(verdict(lift, SUSPENDED)), 0));
    });
    expect(await deferred).toEqual(REFUSED);
  });

  it('a platform administrator\'s ban admits relabelling a stop in force to the reason it named, once, and nothing else', async () => {
    await runAsPlatformAdministratorBan(ID, 'Abuse', isServiceAccountSuspensionReason, async () => {
      expect(verdict({ banned: true, banReason: 'Abuse', banExpires: null }, SUSPENDED)).toBe('admitted');
      expect(verdict({ banned: true, banReason: 'Abuse', banExpires: null }, SUSPENDED), 'spent').toEqual(REFUSED);
    });
    await runAsPlatformAdministratorBan(ID, 'Abuse', isServiceAccountSuspensionReason, async () => {
      expect(verdict({ banned: true, banReason: 'Something else' }, SUSPENDED)).toEqual(REFUSED);
    });
    await runAsPlatformAdministratorBan(ID, 'Abuse', isServiceAccountSuspensionReason, async () => {
      expect(verdict({ banned: false, banReason: null, banExpires: null }, SUSPENDED)).toEqual(REFUSED);
    });
    await runAsPlatformAdministratorBan(ID, 'Abuse', isServiceAccountSuspensionReason, async () => {
      expect(verdict({ banned: true, banReason: 'Abuse', banExpires: new Date(Date.now() + 60_000) }, SUSPENDED)).toEqual(REFUSED);
    });
    await runAsPlatformAdministratorBan(ID, 'Abuse', isServiceAccountSuspensionReason, async () => {
      expect(verdict({ banned: true, banReason: 'Abuse' }, { ...SUSPENDED, id: 'usr_other_agent' })).toEqual(REFUSED);
    });
    expect(verdict({ banned: true, banReason: 'Abuse' }, SUSPENDED), 'outside the scope').toEqual(REFUSED);
  });

  it('a platform administrator\'s ban admits only a relabel from a reason this family wrote to one it does not write', async () => {
    const adminStop = { ...SUSPENDED, ban_reason: 'Cooling off' };
    await runAsPlatformAdministratorBan(ID, 'Abuse', isServiceAccountSuspensionReason, async () => {
      expect(verdict({ banned: true, banReason: 'Abuse', banExpires: null }, adminStop), 'a platform administrator\'s stop').toEqual(REFUSED);
    });
    await runAsPlatformAdministratorBan(ID, SERVICE_ACCOUNT_SUSPENDED_REASON, isServiceAccountSuspensionReason, async () => {
      expect(
        verdict({ banned: true, banReason: SERVICE_ACCOUNT_SUSPENDED_REASON, banExpires: null }, SUSPENDED),
        'to a reason this family writes',
      ).toEqual(REFUSED);
    });
    // CONTROL: the same write from this family's stop to the administrator's reason.
    await runAsPlatformAdministratorBan(ID, 'Abuse', isServiceAccountSuspensionReason, async () => {
      expect(verdict({ banned: true, banReason: 'Abuse', banExpires: null }, SUSPENDED)).toBe('admitted');
    });
  });
});
