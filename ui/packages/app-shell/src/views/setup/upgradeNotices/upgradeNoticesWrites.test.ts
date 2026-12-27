// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41804 — each upgrade-notice action goes through the door that
 * owns the row, with the body that door takes: which door, which body. Never
 * a generic item door (`/meta/`), which refuses a change of an adjustment row.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../utils/apiBase.js', () => ({ apiBase: () => '/api/v1' }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => vi.fn(),
}));

import { fetchUpgradeFindings, keepRow, runNoticeAction, type NoticeWriteIo } from './upgradeNoticesWrites.js';
import type { UpgradeFinding } from './upgradeNoticesModel.js';
import type { ServedPermissionSetUsage } from '../permission-sets/permissionSetsModel.js';

const CRM = 'com.example.crm';
const PAIR = `${CRM}.custom`;

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

const ok = () => json(200, { success: true, data: { outcome: 'saved', cells: [], widened: [], holders: null } });

/** `crm_sales_user` as served: the customer let reps delete leads and stopped account exports. */
const SALES_USER: ServedPermissionSetUsage = {
  name: 'crm_sales_user',
  label: 'CRM Sales User',
  _packageId: CRM,
  objects: {
    crm_account: { allowRead: true, allowEdit: true, allowExport: true },
    crm_lead: { allowRead: true, allowDelete: false },
  },
  _adjustment: {
    status: 'adjusted',
    packageId: PAIR,
    composed: {
      objects: {
        crm_account: { allowRead: true, allowEdit: true, allowExport: false },
        crm_lead: { allowRead: true, allowDelete: true },
      },
    },
    cells: [],
  },
};

function rig(rows: Record<string, Record<string, unknown> | null> = {}) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), method: String(init?.method), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return ok();
  });
  const io: NoticeWriteIo = {
    fetchImpl,
    sets: [SALES_USER],
    pairOf: () => PAIR,
    readPositionRow: async (position, pair) => {
      expect(pair).toBe(PAIR);
      return rows[position] ?? null;
    },
    fallback: (status) => `HTTP ${status}`,
  };
  return { calls, io, fetchImpl };
}

const finding = (over: Partial<UpgradeFinding> & Pick<UpgradeFinding, 'class' | 'type' | 'name'>): UpgradeFinding => ({
  package: CRM,
  requiresAcknowledgement: false,
  ...over,
});

afterEach(() => vi.clearAllMocks());

describe('[#41804] the findings read', () => {
  it('reads the door; a 403 is the caller\'s authority, not a failure', async () => {
    const answer = await fetchUpgradeFindings(async () => json(200, { success: true, data: { findings: [], apps: [] } }));
    expect(answer).toEqual({ state: 'ready', answer: { findings: [], apps: [], planOnlyVendorAddedSets: [] } });
    expect(await fetchUpgradeFindings(async () => json(403, { success: false }))).toEqual({ state: 'forbidden' });
    expect((await fetchUpgradeFindings(async () => json(503, { success: false, error: { message: 'no registry' } }))).state).toBe('failed');
  });
});

describe('[#41804] default visibility: the object door, `sharingModel: null`', () => {
  it('采用 (S8) and 清理 both take the stored value off', async () => {
    for (const [cls, action] of [['in_force_wider_than_app', 'adopt'], ['orphan_harmless', 'cleanup']] as const) {
      const { calls, io } = rig();
      const outcome = await runNoticeAction(finding({ class: cls, type: 'object_extension', name: 'crm_account', cell: 'sharingModel' }), action, io);
      expect(outcome).toEqual({ kind: 'done' });
      expect(calls).toEqual([{ url: '/api/v1/security/object-default-visibility/crm_account', method: 'PUT', body: { sharingModel: null } }]);
    }
  });

  it('a refusal keeps the door\'s sentence', async () => {
    const { io } = rig();
    io.fetchImpl = async () => json(400, { success: false, error: { code: 'VALIDATION_ERROR', message: 'Object takes no default visibility.' } });
    const outcome = await runNoticeAction(finding({ class: 'in_force_wider_than_app', type: 'object_extension', name: 'crm_account', cell: 'sharingModel' }), 'adopt', io);
    expect(outcome).toEqual({ kind: 'refused', message: 'Object takes no default visibility.' });
  });
});

describe('[#41804] permission set: the set door, the set in force with one cell at the app\'s value', () => {
  it('S35 采用: 线索 × 删除 goes back to the app\'s "not allowed"; the other adjusted cell stays', async () => {
    const { calls, io } = rig();
    const outcome = await runNoticeAction(
      finding({ class: 'in_force_wider_than_app', type: 'permission_extension', name: 'crm_sales_user', cell: 'objects.crm_lead.allowDelete', value: true, appValue: false }),
      'adopt',
      io,
    );
    expect(outcome).toEqual({ kind: 'done' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/v1/security/permission-sets/crm_sales_user/adjustment?package=com.example.crm');
    expect(calls[0]!.body).toEqual({
      permissionSet: {
        objects: {
          crm_account: { allowRead: true, allowEdit: true, allowExport: false },
          crm_lead: { allowRead: true, allowDelete: false },
        },
      },
    });
  });

  it('a widening the door asks about comes back as confirm, with the cells it names; confirmed, it is sent with the flag', async () => {
    const { io, calls } = rig();
    const widened = [{ kind: 'object', target: 'crm_account', cell: 'allowExport', from: false, to: true }];
    io.fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      calls.push({ url: String(url), method: String(init?.method), body });
      return body.confirmWidening
        ? ok()
        : json(400, { success: false, error: { code: 'VALIDATION_FAILED', message: 'widens', details: { fields: [{ field: 'confirmWidening' }], widened } } });
    });
    const narrower = finding({ class: 'in_force_narrower_than_app', type: 'permission_extension', name: 'crm_sales_user', cell: 'objects.crm_account.allowExport', value: false, appValue: true });
    expect(await runNoticeAction(narrower, 'adopt', io)).toEqual({ kind: 'confirm', widened });
    expect(await runNoticeAction(narrower, 'adopt', io, true)).toEqual({ kind: 'done' });
    expect(calls[1]!.body).toMatchObject({ confirmWidening: true, permissionSet: { objects: { crm_account: { allowExport: true } } } });
  });

  it('清理 of a set the app no longer ships sends content that grants nothing; 删除这份调整 sends the app\'s set', async () => {
    const gone = rig();
    await runNoticeAction(finding({ class: 'orphan_tightening_lost', type: 'permission_extension', name: 'crm_old_set' }), 'cleanup', gone.io);
    expect(gone.calls).toEqual([{ url: '/api/v1/security/permission-sets/crm_old_set/adjustment?package=com.example.crm', method: 'PUT', body: { permissionSet: {} } }]);

    const broken = rig();
    await runNoticeAction(finding({ class: 'unreadable', type: 'permission_extension', name: 'crm_sales_user', reason: 'bad json' }), 'deleteAdjustment', broken.io);
    expect(broken.calls[0]!.body).toEqual({ permissionSet: { objects: SALES_USER.objects } });
  });
});

describe('[#41804] position: the position door, the row less one cell, or both lists empty', () => {
  const REP = { extend: 'crm_sales_rep', addSets: [{ name: 'crm_member', package: CRM }], removeSets: ['crm_sales_user'], basedOn: '4.0.0' };

  it('采用 on an added set drops it; on a left-out set gives it back', async () => {
    const one = rig({ crm_sales_rep: REP });
    await runNoticeAction(finding({ class: 'in_force_wider_than_app', type: 'position_extension', name: 'crm_sales_rep', cell: 'addSets.crm_member' }), 'adopt', one.io);
    expect(one.calls).toEqual([{ url: '/api/v1/security/positions/crm_sales_rep/adjustment', method: 'PUT', body: { removeSets: ['crm_sales_user'] } }]);

    const two = rig({ crm_sales_rep: REP });
    await runNoticeAction(finding({ class: 'in_force_narrower_than_app', type: 'position_extension', name: 'crm_sales_rep', cell: 'removeSets.crm_sales_user' }), 'adopt', two.io, true);
    expect(two.calls[0]!.body).toEqual({ addSets: [{ name: 'crm_member', package: CRM }] });
  });

  it('清理 and 删除这份调整 on a whole row send both lists empty', async () => {
    for (const [cls, action] of [['orphan_harmless', 'cleanup'], ['unreadable', 'deleteAdjustment']] as const) {
      const { calls, io } = rig();
      await runNoticeAction(finding({ class: cls, type: 'position_extension', name: 'crm_gone_rep' }), action, io);
      expect(calls).toEqual([{ url: '/api/v1/security/positions/crm_gone_rep/adjustment', method: 'PUT', body: {} }]);
    }
  });

  it('S34 迁到新名字: the same body under the new name, then the old row deleted; exactly one row remains', async () => {
    const { calls, io } = rig({ crm_sales_rep: { extend: 'crm_sales_rep', removeSets: ['crm_sales_user'] }, crm_account_rep: null });
    const outcome = await runNoticeAction(
      finding({ class: 'orphan_tightening_lost', type: 'position_extension', name: 'crm_sales_rep', renamedTo: 'crm_account_rep', requiresAcknowledgement: true }),
      'moveToNewName',
      io,
      true,
    );
    expect(outcome).toEqual({ kind: 'done' });
    expect(calls).toEqual([
      { url: '/api/v1/security/positions/crm_account_rep/adjustment', method: 'PUT', body: { removeSets: ['crm_sales_user'] } },
      { url: '/api/v1/security/positions/crm_sales_rep/adjustment', method: 'PUT', body: {} },
    ]);
  });

  it('S34: when the write under the new name is refused, the old row is not deleted', async () => {
    const { calls, io } = rig({ crm_sales_rep: { extend: 'crm_sales_rep', removeSets: ['crm_sales_user'] } });
    io.fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), method: String(init?.method), body: JSON.parse(String(init?.body)) });
      return json(400, { success: false, error: { code: 'VALIDATION_ERROR', message: 'not declared' } });
    });
    const outcome = await runNoticeAction(
      finding({ class: 'orphan_tightening_lost', type: 'position_extension', name: 'crm_sales_rep', renamedTo: 'crm_account_rep' }),
      'moveToNewName',
      io,
      true,
    );
    expect(outcome.kind).toBe('refused');
    expect(calls).toHaveLength(1);
  });

  it('never a generic item door', async () => {
    const { calls, io } = rig({ crm_sales_rep: REP });
    await runNoticeAction(finding({ class: 'equal_to_app', type: 'position_extension', name: 'crm_sales_rep', cell: 'addSets.crm_member' }), 'cleanup', io);
    expect(calls.every((call) => !call.url.includes('/meta/'))).toBe(true);
  });
});

describe('[#41804] 「保持我的设置」: the row as it is in force, through its own door, no value changed', () => {
  it('a default visibility: the object door with `{ acknowledge: true }` alone', async () => {
    const { calls, io } = rig();
    expect(await keepRow({ type: 'object_extension', name: 'crm_account', package: CRM }, io)).toEqual({ kind: 'done' });
    expect(calls).toEqual([{ url: '/api/v1/security/object-default-visibility/crm_account', method: 'PUT', body: { acknowledge: true } }]);
  });

  it('a permission set: the set door with the set in force, every adjusted cell as it is, and `acknowledge: true`', async () => {
    const { calls, io } = rig();
    expect(await keepRow({ type: 'permission_extension', name: 'crm_sales_user', package: CRM }, io)).toEqual({ kind: 'done' });
    expect(calls).toEqual([{
      url: '/api/v1/security/permission-sets/crm_sales_user/adjustment?package=com.example.crm',
      method: 'PUT',
      body: {
        permissionSet: {
          objects: {
            crm_account: { allowRead: true, allowEdit: true, allowExport: false },
            crm_lead: { allowRead: true, allowDelete: true },
          },
        },
        confirmWidening: true,
        acknowledge: true,
      },
    }]);
  });

  it('a position: the position door with the row\'s own lists, unchanged', async () => {
    const { calls, io } = rig({ crm_sales_rep: { extend: 'crm_sales_rep', addSets: [{ name: 'crm_member', package: CRM }], removeSets: ['crm_sales_user'], basedOn: '4.0.0' } });
    expect(await keepRow({ type: 'position_extension', name: 'crm_sales_rep', package: CRM }, io)).toEqual({ kind: 'done' });
    expect(calls).toEqual([{
      url: '/api/v1/security/positions/crm_sales_rep/adjustment',
      method: 'PUT',
      body: { addSets: [{ name: 'crm_member', package: CRM }], removeSets: ['crm_sales_user'] },
    }]);
  });

  it('a refusal keeps the door\'s sentence; a set or a row it cannot read writes nothing', async () => {
    const { io } = rig();
    io.fetchImpl = vi.fn(async () => json(400, { success: false, error: { code: 'VALIDATION_FAILED', message: 'the content sent is not the adjusted set in force' } }));
    const refused = await keepRow({ type: 'permission_extension', name: 'crm_sales_user', package: CRM }, io);
    expect(refused).toEqual({ kind: 'refused', message: expect.stringContaining('not the adjusted set in force') });

    const none = rig();
    expect((await keepRow({ type: 'permission_extension', name: 'crm_gone', package: CRM }, none.io)).kind).toBe('refused');
    expect((await keepRow({ type: 'position_extension', name: 'crm_gone_rep', package: CRM }, none.io)).kind).toBe('refused');
    expect(none.calls).toEqual([]);
  });
});
