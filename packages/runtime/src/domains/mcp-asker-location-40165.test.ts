// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40165] The HTTP MCP bridge's `currentUser` answers the caller's location,
 * and its Company Settings stand-in works for a member without
 * `setup.access`.
 *
 * Company Settings (`company` namespace) declares `readPermission:
 * 'setup.access'`, so a read made as the signed-in member would come back
 * refused for an ordinary employee and the fallback would silently never
 * apply. The bridge reads only `state` and `city`, through the settings
 * service's trusted in-process `get` (no `enforced`), scoped to the caller's
 * own organization — the way the request's timezone is read. The fake service
 * below refuses an enforced read without `setup.access` exactly as the real
 * one does, so a bridge that read as the caller would go red here.
 *
 * The resolution order itself is pinned in `@objectstack/core`'s
 * `caller-identity-location-40165.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';
import { buildMcpBridge } from './mcp.js';

const ROWS: Record<string, Record<string, Record<string, unknown>>> = {
    sys_user: {
        u_member: { id: 'u_member', name: 'Member', primary_business_unit_id: 'bu_dept' },
        u_located: { id: 'u_located', name: 'Located', primary_business_unit_id: 'bu_team' },
        u_legacy: { id: 'u_legacy', name: 'Legacy', primary_business_unit_id: 'bu_legacy' },
    },
    sys_organization: { org_1: { id: 'org_1', name: 'Acme' } },
    sys_business_unit: {
        bu_root: { id: 'bu_root', name: 'Acme Holdings', kind: 'division', parent_business_unit_id: null, location: null },
        bu_dept: { id: 'bu_dept', name: 'Finance', kind: 'department', parent_business_unit_id: 'bu_root', location: null },
        bu_team: { id: 'bu_team', name: 'Team', kind: 'department', parent_business_unit_id: 'bu_root', location: '浙江省绍兴市' },
        // As a driver that omits null keys serves a unit saved before the column existed.
        bu_legacy: { id: 'bu_legacy', name: 'Legacy', kind: 'department', parent_business_unit_id: 'bu_root' },
    },
};

/** A settings service that refuses an enforced read without `setup.access`, as the real `company` namespace does. */
function settingsService(values: Record<string, Record<string, unknown>>) {
    return {
        get: vi.fn(async (ns: string, key: string, ctx: { tenantId?: string; enforced?: boolean; permissions?: string[] }) => {
            if (ctx.enforced && !(ctx.permissions ?? []).includes('setup.access')) {
                throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
            }
            const v = values[ctx.tenantId ?? '']?.[`${ns}.${key}`];
            return v === undefined ? undefined : { value: v };
        }),
    };
}

function harness(ec: Record<string, unknown>, settings?: unknown, security?: unknown) {
    const protocol = {
        findData: vi.fn(async (req: any) => {
            const row = ROWS[req.object]?.[req.query?.where?.id];
            return { object: req.object, records: row ? [row] : [] };
        }),
    };
    const services: Record<string, unknown> = { protocol, ...(settings ? { settings } : {}), ...(security ? { security } : {}) };
    const kernel: any = { context: { getService: (n: string) => services[n] ?? null } };
    const ctx: any = {
        request: { method: 'POST', url: '/api/v1/mcp', headers: { host: 'acme.test' } },
        environmentId: 'platform',
        executionContext: ec,
    };
    const deps = (new HttpDispatcher(kernel) as any).domainDeps;
    return { bridge: buildMcpBridge(deps, ctx), protocol };
}

const COMPANY = {
    org_1: { 'company.state': '浙江省', 'company.city': '绍兴市', 'company.legal_name': 'Acme Ltd' },
    org_2: { 'company.state': '北京市', 'company.city': '北京市' },
};

describe('[#40165] the HTTP bridge\'s currentUser answers location', () => {
    it('a member without setup.access gets the Company Settings stand-in, read trusted and scoped to their organization', async () => {
        const settings = settingsService(COMPANY);
        const ec = { userId: 'u_member', tenantId: 'org_1', positions: [], permissions: [] };
        const { bridge } = harness(ec, settings);
        const out = await bridge.currentUser();
        expect(out.location).toEqual({ value: '浙江省绍兴市', source: 'company_settings' });
        // Only state and city, each through a trusted read of THIS caller's organization.
        expect(settings.get.mock.calls.map(([ns, key]) => `${ns}.${key}`).sort()).toEqual(['company.city', 'company.state']);
        for (const [, , sctx] of settings.get.mock.calls) {
            expect(sctx.enforced).toBeUndefined();
            expect(sctx.tenantId).toBe('org_1');
        }
        // Nothing else of the namespace reaches the answer.
        expect(JSON.stringify(out)).not.toContain('Acme Ltd');
    });

    it('each organization reads its own Company Settings', async () => {
        const settings = settingsService(COMPANY);
        const { bridge } = harness({ userId: 'u_member', tenantId: 'org_2', positions: [], permissions: [] }, settings);
        const out = await bridge.currentUser();
        expect(out.location).toEqual({ value: '北京市北京市', source: 'company_settings' });
    });

    it('a unit\'s own value wins and Company Settings is not read', async () => {
        const settings = settingsService(COMPANY);
        const { bridge } = harness({ userId: 'u_located', tenantId: 'org_1', positions: [], permissions: [] }, settings);
        const out = await bridge.currentUser();
        expect(out.location).toEqual({ value: '浙江省绍兴市', source: 'own_unit', businessUnit: { id: 'bu_team', name: 'Team' } });
        expect(settings.get).not.toHaveBeenCalled();
    });

    it('the unit reads carry location and still run as the caller', async () => {
        const ec = { userId: 'u_member', tenantId: 'org_1', positions: [], permissions: [] };
        const { bridge, protocol } = harness(ec, settingsService(COMPANY));
        await bridge.currentUser();
        const unitReads = protocol.findData.mock.calls.map(([req]) => req).filter((req: any) => req.object === 'sys_business_unit');
        expect(unitReads).toHaveLength(2);
        for (const req of unitReads) {
            expect(req.query.fields).toContain('location');
            expect(req.context).toBe(ec);
        }
    });

    it('settings getMany: one grouped trusted read of state and city', async () => {
        const getMany = vi.fn(async (_ns: string, keys: string[], ctx: { tenantId?: string; enforced?: boolean }) => {
            expect(ctx.enforced).toBeUndefined();
            const vals = (COMPANY as any)[ctx.tenantId ?? ''] ?? {};
            return Object.fromEntries(keys.map((k) => [k, { value: vals[`company.${k}`] }]));
        });
        const get = vi.fn();
        const { bridge } = harness({ userId: 'u_member', tenantId: 'org_1', positions: [], permissions: [] }, { get, getMany });
        const out = await bridge.currentUser();
        expect(out.location).toEqual({ value: '浙江省绍兴市', source: 'company_settings' });
        expect(getMany).toHaveBeenCalledTimes(1);
        expect(getMany.mock.calls[0]!.slice(0, 2)).toEqual(['company', ['state', 'city']]);
        expect(get).not.toHaveBeenCalled();
    });

    it('a unit row with no location key and a readable field walks on to Company Settings', async () => {
        const security = { getReadableFields: vi.fn(async () => ['id', 'name', 'kind', 'parent_business_unit_id', 'location']) };
        const { bridge } = harness({ userId: 'u_legacy', tenantId: 'org_1', positions: [], permissions: [] }, settingsService(COMPANY), security);
        const out = await bridge.currentUser();
        expect(out.location).toEqual({ value: '浙江省绍兴市', source: 'company_settings' });
        expect(security.getReadableFields).toHaveBeenCalledWith('sys_business_unit', expect.objectContaining({ userId: 'u_legacy' }));
    });

    it('the same row with location masked from the caller stops: no location, Company Settings not read', async () => {
        const security = { getReadableFields: vi.fn(async () => ['id', 'name', 'kind', 'parent_business_unit_id']) };
        const settings = settingsService(COMPANY);
        const { bridge } = harness({ userId: 'u_legacy', tenantId: 'org_1', positions: [], permissions: [] }, settings, security);
        const out = await bridge.currentUser();
        expect(out).not.toHaveProperty('location');
        expect(settings.get).not.toHaveBeenCalled();
    });

    it('with no security service, a row with no location key is no value', async () => {
        const { bridge } = harness({ userId: 'u_legacy', tenantId: 'org_1', positions: [], permissions: [] }, settingsService(COMPANY));
        const out = await bridge.currentUser();
        expect(out.location).toEqual({ value: '浙江省绍兴市', source: 'company_settings' });
    });

    it('a host with no settings service answers no location, and the identity still answers', async () => {
        const { bridge } = harness({ userId: 'u_member', tenantId: 'org_1', positions: [], permissions: [] });
        const out = await bridge.currentUser();
        expect(out).not.toHaveProperty('location');
        expect(out.user).toEqual({ id: 'u_member', name: 'Member' });
    });
});
