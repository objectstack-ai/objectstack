// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41801 — an adjustment's one write: only the door is called, with
 * the four maps, the flag and the note (dry run for the check); a widening
 * comes back as a confirm step and is resubmitted with the flag; a refusal
 * keeps the server's sentence and its cell.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../utils/apiBase.js', () => ({ apiBase: () => '/api/v1' }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => vi.fn(),
}));

import { adjustmentDoorUrl, refusedCellOf, submitAdjustment } from './permissionSetAdjustmentWrites.js';
import type { SetDefinition } from './permissionSetsModel.js';

const EDITED: SetDefinition = {
  name: 'crm_sales_user',
  label: 'CRM 销售用户',
  objects: { crm_account: { allowRead: true, allowExport: false } },
  systemPermissions: ['crm.forecast'],
  rowLevelSecurity: [{ name: 'own_region', object: 'crm_account', using: 'region == $user.region' }],
} as SetDefinition;

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

const fallback = (status: number) => `HTTP ${status}`;

afterEach(() => vi.clearAllMocks());

describe('[#41801] only the adjustment door is called', () => {
  it('PUTs the four adjustable maps to the door, with the package and the note', async () => {
    const fetchImpl = vi.fn(async () =>
      json(200, { success: true, data: { outcome: 'saved', dryRun: false, cells: [], widened: [], holders: null } }),
    );
    const outcome = await submitAdjustment({ name: 'crm_sales_user', packageId: 'com.example.crm' }, EDITED, { note: ' 合规要求 ' }, fallback, fetchImpl);
    expect(outcome).toMatchObject({ kind: 'saved', outcome: 'saved', dryRun: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/security/permission-sets/crm_sales_user/adjustment?package=com.example.crm');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({
      permissionSet: { objects: EDITED.objects, systemPermissions: ['crm.forecast'] },
      note: '合规要求',
    });
    // Never the generic item doors, never the row.
    expect(url).not.toContain('/meta/');
  });

  it('the check before the dialog is a dry run of the same request', async () => {
    expect(adjustmentDoorUrl('crm_sales_user', 'com.example.crm', true)).toBe(
      '/api/v1/security/permission-sets/crm_sales_user/adjustment?package=com.example.crm&dryRun=true',
    );
    expect(adjustmentDoorUrl('crm_sales_user', null)).toBe('/api/v1/security/permission-sets/crm_sales_user/adjustment');
    const widened = [{ kind: 'object', target: 'showcase_project', cell: 'allowRead', from: false, to: true }];
    const holders = {
      anchors: [],
      guestDoorRequested: false,
      externalMembers: { held: true, positions: [{ position: 'showcase_client_portal_user', people: 7 }] },
      delegatedAdmins: { assignable: true, scopes: [{ permissionSet: 'showcase_guest_portal', package: null }] },
    };
    const fetchImpl = vi.fn(async () =>
      json(200, { success: true, data: { outcome: 'saved', dryRun: true, cells: [], widened, holders, confirmationRequired: true } }),
    );
    const outcome = await submitAdjustment({ name: 'showcase_guest_portal' }, EDITED, { dryRun: true }, fallback, fetchImpl);
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toContain('?dryRun=true');
    expect(outcome).toMatchObject({ kind: 'saved', dryRun: true, widened, holders });
  });
});

describe('[#41801] a widening asks to be confirmed, and the request is sent again with the flag', () => {
  it('reads the confirm answer, then resubmits with confirmWidening', async () => {
    const widened = [{ kind: 'object', target: 'showcase_inquiry', cell: 'writeScope', from: 'own', to: 'org' }];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        json(400, {
          success: false,
          error: {
            code: 'VALIDATION_FAILED',
            message: 'This change gives the holders more than they have now.',
            details: {
              fields: [{ field: 'confirmWidening', code: 'required', message: 'a widening needs confirmation' }],
              widened,
              holders: { anchors: ['everyone'], guestDoorRequested: false, externalMembers: null, delegatedAdmins: { assignable: false, scopes: [] } },
            },
          },
        }),
      )
      .mockResolvedValueOnce(json(200, { success: true, data: { outcome: 'saved', cells: [], widened, holders: null } }));
    const first = await submitAdjustment({ name: 'showcase_manager' }, EDITED, {}, fallback, fetchImpl);
    expect(first).toMatchObject({ kind: 'confirm', widened, message: 'This change gives the holders more than they have now.' });
    expect(first.kind === 'confirm' && first.holders?.anchors).toEqual(['everyone']);
    expect(JSON.parse(String((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body)).confirmWidening).toBeUndefined();
    const second = await submitAdjustment({ name: 'showcase_manager' }, EDITED, { confirmWidening: true }, fallback, fetchImpl);
    expect(second.kind).toBe('saved');
    expect(JSON.parse(String((fetchImpl.mock.calls[1] as [string, RequestInit])[1].body)).confirmWidening).toBe(true);
  });
});

describe('[#41801] a refusal keeps the server\'s sentence and its cell', () => {
  it('reads reason and path', async () => {
    const fetchImpl = vi.fn(async () =>
      json(400, {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: "'sys_user' is a platform object, and the app's set carries no entry for it.",
          details: { reason: 'platform_object', path: 'objects.sys_user' },
        },
      }),
    );
    const outcome = await submitAdjustment({ name: 'crm_sales_user' }, EDITED, {}, fallback, fetchImpl);
    expect(outcome).toEqual({
      kind: 'refused',
      status: 400,
      code: 'VALIDATION_ERROR',
      reason: 'platform_object',
      path: 'objects.sys_user',
      message: "'sys_user' is a platform object, and the app's set carries no entry for it.",
    });
  });

  it('a refusal without a sentence says the status', async () => {
    const outcome = await submitAdjustment({ name: 'x' }, EDITED, {}, fallback, vi.fn(async () => json(500, null)));
    expect(outcome).toMatchObject({ kind: 'refused', status: 500, message: 'HTTP 500' });
  });

  it('maps a refusal path to the cell the page draws', () => {
    expect(refusedCellOf('objects.crm_account.allowEdit')).toEqual({ kind: 'object', target: 'crm_account', cell: 'allowEdit' });
    expect(refusedCellOf('objects.sys_user')).toEqual({ kind: 'object', target: 'sys_user' });
    expect(refusedCellOf('fields.showcase_project.budget.readable')).toEqual({ kind: 'field', target: 'showcase_project.budget', cell: 'readable' });
    expect(refusedCellOf('tabPermissions.crm')).toEqual({ kind: 'tab', target: 'crm' });
    expect(refusedCellOf('systemPermissions')).toBeNull();
    expect(refusedCellOf(undefined)).toBeNull();
  });
});
