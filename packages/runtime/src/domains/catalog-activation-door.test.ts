// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0126 §3 regime C, as ADR-0131 D6 amends it] The security catalog's
// activation door, `POST /security/_activation/:type/:name`, for `position` and
// `permission`.
//
// What is pinned, and why each half:
//
//   - the AUTHORITY is the flow and action doors' — `manage_metadata`, then the
//     ADR-0126 §5 posture rule — and every refusal leaves the ledger untouched
//     (a gate that refused after the write would be the measured leak, with
//     persistence);
//   - the CONTRACT: shape, body, the name resolving in the catalog the resolver
//     reads, a store failure or a hook refusal never reading as a flip;
//   - the EFFECT is measured through `resolveUserAuthzGrants` over the very
//     engine the door wrote, not by reading the row back: a row the resolver
//     does not honour would be a switch that switches nothing.

import { describe, it, expect } from 'vitest';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { METADATA_ACTIVATION_TABLE } from '@objectstack/core';
import { resolveUserAuthzGrants, securityCatalogReaderOf } from '@objectstack/core';
import { assertEngineUpdateDispatch } from '@objectstack/objectql';
// Paid at collection, not inside a case's clocked window: the dispatcher's
// package domain loads `@objectstack/metadata` lazily (`check:test-source-alias`).
import '@objectstack/metadata';

import { ActivationRequestSchema } from '@objectstack/spec/api';
import { HttpDispatcher } from '../http-dispatcher.js';
import { readActivationBody } from './activation-gate.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';
import { bindTestSecurityCatalog, type TestSecurityCatalog } from '../security/security-catalog.testkit.js';

const LEDGER = 'sys_metadata_activation';
const USER = 'u_holder';
/** The organization the holder's grants belong to, and the one the EFFECT is resolved in. */
const HOLDER_ORG = 'org_holder';
const POSITION = 'sales_rep';
const SET = 'sales_access';
const DIRECT_SET = 'report_reader';
/** A position and a set the ENVIRONMENT authored: no `_packageId` on either (#22621 → A). */
const ENV_POSITION = 'env_auditor';
const ENV_SET = 'env_audit_access';

const CATALOG: TestSecurityCatalog = {
    positions: [
        { name: POSITION, permissionSets: [SET], _packageId: 'crm' },
        { name: ENV_POSITION, permissionSets: [ENV_SET] },
        // The audience anchors are DECLARED here so a refusal of them cannot be
        // a 404 in disguise: the lookup would find them.
        { name: 'everyone', permissionSets: [] },
        { name: 'guest', permissionSets: [] },
    ],
    permissions: [
        { name: SET, systemPermissions: ['cap_sales'] },
        { name: DIRECT_SET, systemPermissions: ['cap_reports'] },
        { name: ENV_SET, systemPermissions: ['cap_audit'] },
        { name: 'admin_full_access', systemPermissions: ['manage_metadata'] },
    ],
};

type Row = Record<string, unknown>;

interface EngineOptions {
    /** No ledger object registered — a composition without `PlatformObjectsPlugin`. */
    omitLedger?: boolean;
    /** Bind no security catalog — an engine no security plugin started on. */
    unbound?: boolean;
    /** Throw this from every ledger write — a hook refusal or a store failure. */
    writeError?: Error;
    /** The metadata registry's declared items by type; absent, the registry cannot list. */
    registryItems?: Record<string, Row[]>;
}

/** A table-backed engine double: the store's keyed find/insert/update and the resolver's `$in` read. */
function makeEngine(opts: EngineOptions = {}) {
    const tables: Record<string, Row[]> = {
        sys_user: [{ id: USER }],
        sys_member: [],
        sys_user_position: [
            { user_id: USER, position: POSITION, organization_id: HOLDER_ORG },
            { user_id: USER, position: ENV_POSITION, organization_id: HOLDER_ORG },
        ],
        sys_user_permission_set: [
            { user_id: USER, permission_set_id: 'ps_direct', permission_set: DIRECT_SET, organization_id: HOLDER_ORG },
        ],
        [LEDGER]: [],
    };
    const writes: Array<{ op: 'insert' | 'update'; data: Row }> = [];
    /** The context each ledger write ran under, in write order — who the engine stamps the row with. */
    const writeContexts: unknown[] = [];
    const matches = (row: Row, where: Row | undefined): boolean =>
        Object.entries(where ?? {}).every(([k, v]) => {
            if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
            if (v && typeof v === 'object' && '$in' in (v as Row)) return ((v as Row).$in as unknown[]).includes(row[k]);
            if (v === null) return (row[k] ?? null) === null;
            return row[k] === v;
        });
    let nextId = 1;
    const engine: any = {
        registry: {
            getObject: (name: string) => (name === LEDGER && !opts.omitLedger ? { name: LEDGER } : undefined),
            ...(opts.registryItems
                ? { listItems: (type: string) => opts.registryItems![type] ?? [] }
                : {}),
        },
        async find(object: string, options: any) {
            const rows = (tables[object] ?? []).filter((r) => matches(r, options?.where));
            return typeof options?.limit === 'number' ? rows.slice(0, options.limit) : rows;
        },
        async insert(object: string, data: Row, options?: any) {
            if (opts.writeError) throw opts.writeError;
            writes.push({ op: 'insert', data });
            writeContexts.push(options?.context);
            const row = { id: `act_${nextId++}`, ...data };
            (tables[object] ??= []).push(row);
            return row;
        },
        async update(object: string, data: Row, options?: any) {
            // The real engine's dispatch: the store updates by id, and nothing
            // looser may pass here (`check:engine-double-contract`).
            const dispatch = assertEngineUpdateDispatch(data, options);
            if (dispatch.kind !== 'by-id') throw new Error('fake engine: only by-id updates are modelled');
            if (opts.writeError) throw opts.writeError;
            writes.push({ op: 'update', data });
            writeContexts.push(options?.context);
            const row = (tables[object] ?? []).find((r) => r.id === dispatch.id);
            if (row) Object.assign(row, data);
            return row;
        },
    };
    if (!opts.unbound) bindTestSecurityCatalog(engine, CATALOG);
    return { engine, tables, writes, writeContexts };
}

interface Harness {
    dispatcher: HttpDispatcher;
    engine: any;
    tables: Record<string, Row[]>;
    writes: Array<{ op: 'insert' | 'update'; data: Row }>;
    writeContexts: unknown[];
}

function boot(
    posture: 'single' | 'group' | 'isolated' | null,
    opts: EngineOptions = {},
    extraServices: Record<string, unknown> = {},
): Harness {
    const { engine, tables, writes, writeContexts } = makeEngine(opts);
    const services: Record<string, unknown> = { objectql: engine, data: engine, ...extraServices };
    if (posture) services.tenancy = { posture };
    const resolve = (name: string): unknown => services[name] ?? null;
    const kernel = {
        getService: resolve,
        getServiceAsync: async (name: string) => resolve(name),
        context: { getService: resolve },
    };
    return { dispatcher: new HttpDispatcher(kernel as never), engine, tables, writes, writeContexts };
}

/** A tenant org admin holding `manage_metadata` — the §5 gate is then the only thing left. */
const TENANT_ADMIN = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: {
        userId: 'u_northwind_owner',
        positions: ['org_owner', 'org_admin'],
        permissions: ['organization_admin'],
        systemPermissions: ['manage_metadata'],
        posture: 'TENANT_ADMIN',
        organizationId: 'org_northwind',
    },
} as unknown as HttpProtocolContext);

const PLAIN_MEMBER = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: { userId: 'u_member', positions: ['org_member'], systemPermissions: [] },
} as unknown as HttpProtocolContext);

const PLATFORM_OPERATOR = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: {
        userId: 'u_saas_operator',
        positions: ['platform_admin'],
        permissions: ['admin_full_access'],
        systemPermissions: ['manage_metadata'],
        posture: 'PLATFORM_ADMIN',
        organizationId: null,
    },
} as unknown as HttpProtocolContext);

const ANONYMOUS = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: { positions: [], systemPermissions: [] },
} as unknown as HttpProtocolContext);

const statusOf = (r: any): unknown => r?.response?.status;
const codeOf = (r: any): unknown => r?.response?.body?.error?.code ?? r?.response?.body?.error?.details?.code;
const messageOf = (r: any): string => String(r?.response?.body?.error?.message ?? '');

const flip = (h: Harness, ctx: HttpProtocolContext, path: string, body: unknown = { enabled: false }) =>
    h.dispatcher.handleSecurity(path, 'POST', body, {}, ctx);

// A grant applies only in its own organization, so the effect is read there.
const grantsOf = (h: Harness) => resolveUserAuthzGrants(h.engine, USER, { tenantId: HOLDER_ORG });

describe('the catalog activation door — authority', () => {
    for (const [type, name] of [['position', POSITION], ['permission', SET]] as const) {
        describe(`\`${type}\``, () => {
            it('`single`: a tenant admin holding `manage_metadata` flips it', async () => {
                const h = boot('single');

                const res = await flip(h, TENANT_ADMIN(), `/_activation/${type}/${name}`);

                expect(statusOf(res)).toBe(200);
                expect(res.response?.body?.data).toEqual({ type, name, enabled: false });
                expect(h.tables[LEDGER]).toEqual([
                    expect.objectContaining({ metadata_type: type, name, active: false }),
                ]);
            });

            it('no tenancy service behaves like `single` (ADR-0093 D4/D5)', async () => {
                const h = boot(null);

                expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/${type}/${name}`))).toBe(200);
                expect(h.writes).toHaveLength(1);
            });

            it('REFUSES a caller without `manage_metadata` 403, and writes nothing', async () => {
                const h = boot('single');

                const res = await flip(h, PLAIN_MEMBER(), `/_activation/${type}/${name}`);

                expect(statusOf(res)).toBe(403);
                expect(codeOf(res)).toBe('PERMISSION_DENIED');
                expect(messageOf(res)).toContain('manage_metadata');
                expect(h.writes).toEqual([]);
            });

            it('REFUSES an anonymous caller at the domain floor 401, and writes nothing', async () => {
                const h = boot('single');

                const res = await flip(h, ANONYMOUS(), `/_activation/${type}/${name}`);

                expect(statusOf(res)).toBe(401);
                expect(h.writes).toEqual([]);
            });

            for (const posture of ['group', 'isolated'] as const) {
                it(`\`${posture}\`: REFUSES a tenant admin 403, naming the posture, and writes nothing`, async () => {
                    const h = boot(posture);

                    const res = await flip(h, TENANT_ADMIN(), `/_activation/${type}/${name}`);

                    expect(statusOf(res)).toBe(403);
                    expect(codeOf(res)).toBe('PERMISSION_DENIED');
                    expect(messageOf(res)).toContain(posture);
                    expect(messageOf(res)).toContain('ADR-0126 §5');
                    // #7450 — nothing about the caller's own positions or sets.
                    expect(messageOf(res)).not.toContain('org_owner');
                    expect(messageOf(res)).not.toContain('organization_admin');
                    expect(h.writes).toEqual([]);
                });

                it(`\`${posture}\`: ALLOWS the platform operator`, async () => {
                    const h = boot(posture);

                    expect(statusOf(await flip(h, PLATFORM_OPERATOR(), `/_activation/${type}/${name}`))).toBe(200);
                    expect(h.writes).toHaveLength(1);
                });
            }
        });
    }

    it('the refusal names what is being switched, per type', async () => {
        const position = messageOf(await flip(boot('group'), TENANT_ADMIN(), `/_activation/position/${POSITION}`));
        const set = messageOf(await flip(boot('group'), TENANT_ADMIN(), `/_activation/permission/${SET}`));

        expect(position).toContain('a position');
        expect(set).toContain('a permission set');
    });

    it('a refused caller learns nothing about the shape or the name: refused before both', async () => {
        const h = boot('group');

        const unknownName = await flip(h, TENANT_ADMIN(), '/_activation/position/no_such_position');
        const badShape = await flip(h, TENANT_ADMIN(), '/_activation/capability/x', { enable: false });

        expect(statusOf(unknownName)).toBe(403);
        expect(statusOf(badShape)).toBe(403);
        expect(h.writes).toEqual([]);
    });
});

describe('the catalog activation door — contract', () => {
    it.each([
        ['/_activation/position', 'missing name'],
        ['/_activation/position/a/b', 'one segment too many'],
        ['/_activation/capability/manage_metadata', 'a type with no switch'],
        ['/_activation/permission_set/sales_access', 'a type spelled other than the ledger spells it'],
    ])('refuses %s (%s) 400, naming the shape', async (path) => {
        const h = boot('single');

        const res = await flip(h, TENANT_ADMIN(), path);

        expect(statusOf(res)).toBe(400);
        expect(messageOf(res)).toContain('/security/_activation/:type/:name');
        expect(h.writes).toEqual([]);
    });

    for (const anchor of ['everyone', 'guest']) {
        for (const enabled of [false, true]) {
            it(`refuses the audience anchor \`${anchor}\` with enabled: ${enabled} — 400, nothing written`, async () => {
                const h = boot('single');

                const res = await flip(h, TENANT_ADMIN(), `/_activation/position/${anchor}`, { enabled });

                expect(statusOf(res)).toBe(400);
                expect(messageOf(res)).toContain(`'${anchor}' is an audience anchor`);
                expect(messageOf(res)).toContain('not switchable through this door');
                expect(h.writes).toEqual([]);
                expect(h.tables[LEDGER]).toEqual([]);
            });
        }

        it(`the authority gates still answer first for \`${anchor}\` — a walled tenant admin gets 403, not the anchor 400`, async () => {
            const h = boot('isolated');

            const res = await flip(h, TENANT_ADMIN(), `/_activation/position/${anchor}`);

            expect(statusOf(res)).toBe(403);
            expect(codeOf(res)).toBe('PERMISSION_DENIED');
            expect(h.writes).toEqual([]);
        });
    }

    it('an anchor NAME under `permission` is not an anchor — it is looked up like any set (404 here)', async () => {
        const h = boot('single');

        const res = await flip(h, TENANT_ADMIN(), '/_activation/permission/everyone');

        expect(statusOf(res)).toBe(404);
        expect(h.writes).toEqual([]);
    });

    it('refuses a one-letter-off body key rather than inverting it into "enable"', async () => {
        const h = boot('single');

        const res = await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`, { enable: false });

        expect(statusOf(res)).toBe(400);
        expect(codeOf(res)).toBe('VALIDATION_FAILED');
        expect(h.writes).toEqual([]);
    });

    it('refuses a string `enabled`', async () => {
        const h = boot('single');

        const res = await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`, { enabled: 'false' });

        expect(statusOf(res)).toBe(400);
        expect(codeOf(res)).toBe('VALIDATION_FAILED');
        expect(h.writes).toEqual([]);
    });

    // A body that names no direction used to switch the item ON and record it
    // as the administrator's choice. `enabled` is required
    // (`ActivationRequestSchema`, spec `api/activation-api.zod.ts`).
    it.each([
        ['an empty object', {}],
        ['a null body', null],
        ['`enabled` explicitly undefined', { enabled: undefined }],
    ])('%s is refused 400 VALIDATION_FAILED on `enabled` (`required`), and writes nothing', async (_label, body) => {
        const h = boot('single');

        const res = await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`, body);

        expect(statusOf(res)).toBe(400);
        expect(codeOf(res)).toBe('VALIDATION_FAILED');
        expect((res as any)?.response?.body?.error?.details?.fields).toMatchObject([{ field: 'enabled', code: 'required' }]);
        expect(h.writes).toEqual([]);
    });

    it('no body at all is refused the same way, and writes nothing', async () => {
        const h = boot('single');

        // `flip` defaults its body; the dispatcher is called directly so the body is truly absent.
        const res = await h.dispatcher.handleSecurity(`/_activation/position/${POSITION}`, 'POST', undefined, {}, TENANT_ADMIN());

        expect(statusOf(res)).toBe(400);
        expect((res as any)?.response?.body?.error?.details?.fields).toMatchObject([{ field: 'enabled', code: 'required' }]);
        expect(h.writes).toEqual([]);
    });

    it('SECURITY — an empty body sent to a switched-OFF permission set leaves it off, and its grant stays withheld', async () => {
        const h = boot('single');

        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/permission/${DIRECT_SET}`, { enabled: false }))).toBe(200);
        const rowsAfterOff = JSON.stringify(h.tables[LEDGER]);
        const writesAfterOff = h.writes.length;
        expect((await grantsOf(h)).systemPermissions).not.toContain('cap_reports');

        const res = await flip(h, TENANT_ADMIN(), `/_activation/permission/${DIRECT_SET}`, {});

        expect(statusOf(res)).toBe(400);
        expect(h.writes).toHaveLength(writesAfterOff);
        expect(JSON.stringify(h.tables[LEDGER])).toBe(rowsAfterOff);
        expect(h.tables[LEDGER]).toEqual([expect.objectContaining({ metadata_type: 'permission', name: DIRECT_SET, active: false })]);
        expect((await grantsOf(h)).systemPermissions).not.toContain('cap_reports');
    });

    it('an undeclared name is 404 and writes nothing', async () => {
        const h = boot('single');

        const res = await flip(h, TENANT_ADMIN(), '/_activation/permission/no_such_set');

        expect(statusOf(res)).toBe(404);
        expect(messageOf(res)).toContain("'no_such_set'");
        expect(h.writes).toEqual([]);
    });

    it('a name of the OTHER type is 404 — the ledger row is keyed by type', async () => {
        const h = boot('single');

        const res = await flip(h, TENANT_ADMIN(), `/_activation/position/${SET}`);

        expect(statusOf(res)).toBe(404);
        expect(h.writes).toEqual([]);
    });

    it('no catalog bound is 503 SERVICE_UNAVAILABLE, never a write for an unconfirmed name', async () => {
        const h = boot('single', { unbound: true });

        const res = await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`);

        expect(statusOf(res)).toBe(503);
        expect(codeOf(res)).toBe('SERVICE_UNAVAILABLE');
        expect(h.writes).toEqual([]);
    });

    it('no ledger object in the composition is 501: the resolver would read no row, so no 200', async () => {
        const h = boot('single', { omitLedger: true });

        const res = await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`);

        expect(statusOf(res)).toBe(501);
        expect(h.writes).toEqual([]);
    });

    it('carries the definition\'s package onto the row', async () => {
        const h = boot('single');

        await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`);

        expect(h.tables[LEDGER][0]).toEqual(expect.objectContaining({ package_id: 'crm' }));
    });

    it('re-enabling UPDATES the one row — the ledger keeps the choice, it does not grow a second row', async () => {
        const h = boot('single');

        await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`, { enabled: false });
        const res = await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`, { enabled: true });

        expect(statusOf(res)).toBe(200);
        expect(h.tables[LEDGER]).toHaveLength(1);
        expect(h.tables[LEDGER][0]).toEqual(expect.objectContaining({ metadata_type: 'position', active: true }));
        expect(h.writes.map((w) => w.op)).toEqual(['insert', 'update']);
    });

    it('a hook refusal on the ledger keeps its own status and code (the last-admin guard\'s 403)', async () => {
        const refusal = Object.assign(
            new Error("PERMISSION_DENIED: Refusing this 'sys_metadata_activation' write"),
            { code: 'PERMISSION_DENIED', status: 403 },
        );
        const h = boot('single', { writeError: refusal });

        const res = await flip(h, TENANT_ADMIN(), '/_activation/permission/admin_full_access');

        expect(statusOf(res)).toBe(403);
        expect(codeOf(res)).toBe('PERMISSION_DENIED');
        expect(h.tables[LEDGER]).toEqual([]);
    });

    // [ADR-0112] The code and the status say the same thing. The ledger's
    // record validation refuses a write with `VALIDATION_FAILED` and no status
    // of its own; the door used to keep that code under its 503 default, a pair
    // that contradicts itself (a client input refusal served as an outage).
    it('a record validation refusal on the ledger is 400 VALIDATION_FAILED — code and status agree', async () => {
        const refusal = Object.assign(new Error('Package is required'), {
            code: 'VALIDATION_FAILED',
            fields: [{ field: 'package_id', code: 'required', message: 'Package is required' }],
        });
        const h = boot('single', { writeError: refusal });

        const res = await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`);

        expect(statusOf(res)).toBe(400);
        expect(codeOf(res)).toBe('VALIDATION_FAILED');
        expect(h.tables[LEDGER]).toEqual([]);
    });

    it('a store failure is 503 SERVICE_UNAVAILABLE, never a 200', async () => {
        const h = boot('single', { writeError: new Error('connection reset') });

        const res = await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`);

        expect(statusOf(res)).toBe(503);
        expect(codeOf(res)).toBe('SERVICE_UNAVAILABLE');
    });

    it('leaves every other `/security` route to the security service', async () => {
        const h = boot('single');

        const res = await h.dispatcher.handleSecurity('/suggested-bindings', 'GET', undefined, {}, TENANT_ADMIN());

        // No `security` service in this composition: the existing 503, not this door.
        expect(statusOf(res)).toBe(503);
        expect(messageOf(res)).toBe('Security service not available');
    });
});

// [#22621 → A] Under `single` the administrator switches every position and
// permission set from the same Setup page, the environment's own included. No
// package ships those, and the row says so with no package value — never a
// placeholder — while the resolver honours it exactly like a packaged one.
describe('the catalog activation door — an environment-authored item', () => {
    it('anti-vacuity: the catalog holds both items, and neither names a package', async () => {
        const h = boot('single');
        const reader = securityCatalogReaderOf(h.engine);

        const position = await reader!.resolve('position', ENV_POSITION);
        const set = await reader!.resolve('permission', ENV_SET);

        expect(position?.name).toBe(ENV_POSITION);
        expect(set?.name).toBe(ENV_SET);
        expect(position?.packageId).toBeUndefined();
        expect(set?.packageId).toBeUndefined();
        // CONTROL: the packaged position beside them does name its package.
        expect((await reader!.resolve('position', POSITION))?.packageId).toBe('crm');
    });

    for (const [type, name] of [['position', ENV_POSITION], ['permission', ENV_SET]] as const) {
        it(`\`${type}\`: switches off and back on, one row with NO package`, async () => {
            const h = boot('single');

            const off = await flip(h, TENANT_ADMIN(), `/_activation/${type}/${name}`, { enabled: false });
            expect(statusOf(off)).toBe(200);
            expect(off.response?.body?.data).toEqual({ type, name, enabled: false });
            expect(h.writes[0]).toEqual({
                op: 'insert',
                data: { metadata_type: type, name, package_id: null, active: false },
            });

            const on = await flip(h, TENANT_ADMIN(), `/_activation/${type}/${name}`, { enabled: true });
            expect(statusOf(on)).toBe(200);
            expect(h.tables[LEDGER]).toHaveLength(1);
            expect(h.tables[LEDGER][0]).toEqual(expect.objectContaining({ package_id: null, active: true }));
        });
    }

    it('the resolver honours its row: the position switched off stops granting, back on grants again', async () => {
        const h = boot('single');

        const before = await grantsOf(h);
        expect(before.positions).toContain(ENV_POSITION);
        expect(before.permissions).toContain(ENV_SET);
        expect(before.systemPermissions).toContain('cap_audit');

        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/position/${ENV_POSITION}`, { enabled: false }))).toBe(200);
        const off = await grantsOf(h);
        expect(off.positions).not.toContain(ENV_POSITION);
        expect(off.permissions).not.toContain(ENV_SET);
        expect(off.systemPermissions).not.toContain('cap_audit');
        // Only that position: the packaged one still grants.
        expect(off.positions).toContain(POSITION);

        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/position/${ENV_POSITION}`, { enabled: true }))).toBe(200);
        const on = await grantsOf(h);
        expect(on.positions).toContain(ENV_POSITION);
        expect(on.permissions).toContain(ENV_SET);
    });

    it('the resolver honours its row: the set switched off stops granting while its position stays held', async () => {
        const h = boot('single');

        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/permission/${ENV_SET}`, { enabled: false }))).toBe(200);
        const off = await grantsOf(h);
        expect(off.positions).toContain(ENV_POSITION);
        expect(off.permissions).not.toContain(ENV_SET);
        expect(off.systemPermissions).not.toContain('cap_audit');
    });
});

// [#26474] The row is written ON BEHALF of the administrator who asked, so the
// door hands the store that caller's own envelope, elevated: the elevation keeps
// the engine-owned ledger writable, and the caller's `userId` is what the engine
// stamps on `created_by` / `updated_by` and the audit plugin records as
// `user_id` / `actor`. The store's bare system context names nobody.
describe('the catalog activation door — the write names the caller who asked for it', () => {
    for (const [type, name] of [['position', POSITION], ['permission', SET]] as const) {
        it(`\`${type}\`: the insert AND the later update run under the caller's envelope, elevated`, async () => {
            const h = boot('isolated');
            const ctx = PLATFORM_OPERATOR();
            const expected = { ...(ctx.executionContext as object), isSystem: true };

            expect(statusOf(await flip(h, ctx, `/_activation/${type}/${name}`, { enabled: false }))).toBe(200);
            expect(statusOf(await flip(h, PLATFORM_OPERATOR(), `/_activation/${type}/${name}`, { enabled: true }))).toBe(200);

            expect(h.writes.map((w) => w.op)).toEqual(['insert', 'update']);
            expect(h.writeContexts).toEqual([expected, expected]);
        });
    }
});

describe('the catalog activation door — the resolver honours what it writes', () => {
    it('CONTROL: before any flip the holder is granted through the position and the direct set', async () => {
        const h = boot('single');

        const grants = await grantsOf(h);

        expect(grants.permissions).toEqual(expect.arrayContaining([SET, DIRECT_SET]));
        expect(grants.systemPermissions).toEqual(expect.arrayContaining(['cap_sales', 'cap_reports']));
    });

    it('a position switched off stops granting through it; switched back on, it grants again', async () => {
        const h = boot('single');

        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`, { enabled: false }))).toBe(200);
        const off = await grantsOf(h);
        expect(off.positions).not.toContain(POSITION);
        expect(off.permissions).not.toContain(SET);
        expect(off.systemPermissions).not.toContain('cap_sales');
        // Only that position: the direct set still grants.
        expect(off.permissions).toContain(DIRECT_SET);

        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/position/${POSITION}`, { enabled: true }))).toBe(200);
        const on = await grantsOf(h);
        expect(on.positions).toContain(POSITION);
        expect(on.permissions).toContain(SET);
        expect(on.systemPermissions).toContain('cap_sales');
    });

    it('a permission set switched off stops granting, by every path that reaches it', async () => {
        const h = boot('single');

        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/permission/${DIRECT_SET}`))).toBe(200);
        const directOff = await grantsOf(h);
        expect(directOff.permissions).not.toContain(DIRECT_SET);
        expect(directOff.systemPermissions).not.toContain('cap_reports');
        expect(directOff.permissions).toContain(SET);

        // The set a position distributes: the position stays held, the set stops granting.
        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/permission/${SET}`))).toBe(200);
        const viaPositionOff = await grantsOf(h);
        expect(viaPositionOff.positions).toContain(POSITION);
        expect(viaPositionOff.permissions).not.toContain(SET);
        expect(viaPositionOff.systemPermissions).not.toContain('cap_sales');
    });
});

// [ADR-0131 D6 regime C] A DECLARED sharing rule is switched through the same
// door and the same ledger: `:type` `sharing_rule`, the name resolved by the
// sharing-rule service (`sharingRules`, plugin-sharing's `declaredRuleNamed`),
// which serves no declaration the ledger switches off. The effect on grants is
// pinned beside that service (`sharing-rule.test.ts`, "regime C").
describe('the catalog activation door — a declared sharing rule', () => {
    const RULE = 'share_red_projects';
    const sharingRules = (declared: Record<string, { packageId?: string }> = { [RULE]: { packageId: 'crm' } }) => ({
        sharingRules: {
            async declaredRuleNamed(name: string) {
                return declared[name] ? { name, ...declared[name] } : null;
            },
        },
    });

    it('`single`: a tenant admin holding `manage_metadata` switches it off — one ledger row, its package recorded', async () => {
        const h = boot('single', {}, sharingRules());
        const res = await flip(h, TENANT_ADMIN(), `/_activation/sharing_rule/${RULE}`);
        expect(statusOf(res)).toBe(200);
        expect(res.response?.body?.data).toEqual({ type: 'sharing_rule', name: RULE, enabled: false });
        expect(h.tables[LEDGER]).toEqual([
            expect.objectContaining({ metadata_type: 'sharing_rule', name: RULE, package_id: 'crm', active: false }),
        ]);
    });

    for (const posture of ['group', 'isolated'] as const) {
        it(`\`${posture}\`: the switch is the platform operator's — a tenant admin is refused 403 and nothing is written`, async () => {
            const h = boot(posture, {}, sharingRules());
            const refused = await flip(h, TENANT_ADMIN(), `/_activation/sharing_rule/${RULE}`);
            expect(statusOf(refused)).toBe(403);
            expect(codeOf(refused)).toBe('PERMISSION_DENIED');
            expect(messageOf(refused)).toContain('a declared sharing rule');
            expect(h.writes).toEqual([]);

            expect(statusOf(await flip(h, PLATFORM_OPERATOR(), `/_activation/sharing_rule/${RULE}`))).toBe(200);
            expect(h.writes).toHaveLength(1);
        });
    }

    it('a name no declaration holds is 404 and writes nothing — an organization\'s own rule has its own switch', async () => {
        const h = boot('single', {}, sharingRules());
        const res = await flip(h, TENANT_ADMIN(), '/_activation/sharing_rule/red_to_exec_ours');
        expect(statusOf(res)).toBe(404);
        expect(h.writes).toEqual([]);
    });

    it('no sharing-rule service is 503 SERVICE_UNAVAILABLE, never a write for an unconfirmed name', async () => {
        const h = boot('single');
        const res = await flip(h, TENANT_ADMIN(), `/_activation/sharing_rule/${RULE}`);
        expect(statusOf(res)).toBe(503);
        expect(codeOf(res)).toBe('SERVICE_UNAVAILABLE');
        expect(h.writes).toEqual([]);
    });

    it('a declared-rule read that fails is 503, never a write', async () => {
        const h = boot('single', {}, {
            sharingRules: { async declaredRuleNamed() { throw new Error('registry down'); } },
        });
        const res = await flip(h, TENANT_ADMIN(), `/_activation/sharing_rule/${RULE}`);
        expect(statusOf(res)).toBe(503);
        expect(h.writes).toEqual([]);
    });

    it('a declaration no package names is switched too, its row carrying no package', async () => {
        const h = boot('single', {}, sharingRules({ [RULE]: {} }));
        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/sharing_rule/${RULE}`))).toBe(200);
        expect(h.tables[LEDGER][0].package_id ?? null).toBeNull();
    });
});

// [ADR-0131 D2/D6 regime C] A DECLARED webhook is switched through the same door
// and the same ledger: `:type` `webhook`, the name resolved by plugin-webhooks'
// declared-webhook reader (`declaredWebhooks`, `declaredWebhookNamed`), which the
// dispatcher reads its switch through. The effect on dispatch is pinned beside
// that reader (`declared-webhooks.test.ts`).
describe('the catalog activation door — a declared webhook', () => {
    const HOOK = 'crm_contact_changed';
    const declaredWebhooks = (declared: Record<string, { packageId?: string }> = { [HOOK]: { packageId: 'crm' } }) => ({
        declaredWebhooks: {
            async declaredWebhookNamed(name: string) {
                return declared[name]
                    ? { webhook: { name, triggers: ['create'] }, active: true, ...declared[name] }
                    : null;
            },
        },
    });

    it('`single`: a tenant admin holding `manage_metadata` switches it — one ledger row of type webhook, its package recorded', async () => {
        const h = boot('single', {}, declaredWebhooks());
        const res = await flip(h, TENANT_ADMIN(), `/_activation/webhook/${HOOK}`, { enabled: true });
        expect(statusOf(res)).toBe(200);
        expect(res.response?.body?.data).toEqual({ type: 'webhook', name: HOOK, enabled: true });
        expect(h.tables[LEDGER]).toEqual([
            expect.objectContaining({ metadata_type: 'webhook', name: HOOK, package_id: 'crm', active: true }),
        ]);
    });

    for (const posture of ['group', 'isolated'] as const) {
        it(`\`${posture}\`: the switch is the platform operator's — a tenant admin is refused 403 and nothing is written`, async () => {
            const h = boot(posture, {}, declaredWebhooks());
            const refused = await flip(h, TENANT_ADMIN(), `/_activation/webhook/${HOOK}`);
            expect(statusOf(refused)).toBe(403);
            expect(codeOf(refused)).toBe('PERMISSION_DENIED');
            expect(messageOf(refused)).toContain('a declared webhook');
            expect(h.writes).toEqual([]);

            expect(statusOf(await flip(h, PLATFORM_OPERATOR(), `/_activation/webhook/${HOOK}`))).toBe(200);
            expect(h.writes).toHaveLength(1);
        });
    }

    it('a name no declaration holds is 404 and writes nothing — an organization\'s own webhook has its own switch', async () => {
        const h = boot('single', {}, declaredWebhooks());
        const res = await flip(h, TENANT_ADMIN(), '/_activation/webhook/our_own_hook');
        expect(statusOf(res)).toBe(404);
        expect(h.writes).toEqual([]);
    });

    it('no declared-webhook reader is 503 SERVICE_UNAVAILABLE, never a write for an unconfirmed name', async () => {
        const h = boot('single');
        const res = await flip(h, TENANT_ADMIN(), `/_activation/webhook/${HOOK}`);
        expect(statusOf(res)).toBe(503);
        expect(codeOf(res)).toBe('SERVICE_UNAVAILABLE');
        expect(h.writes).toEqual([]);
    });

    it('a declared-webhook read that fails is 503, never a write', async () => {
        const h = boot('single', {}, {
            declaredWebhooks: { async declaredWebhookNamed() { throw new Error('registry down'); } },
        });
        const res = await flip(h, TENANT_ADMIN(), `/_activation/webhook/${HOOK}`);
        expect(statusOf(res)).toBe(503);
        expect(codeOf(res)).toBe('SERVICE_UNAVAILABLE');
        expect(h.writes).toEqual([]);
    });

    it('a declaration no package names is switched too, its row carrying no package', async () => {
        const h = boot('single', {}, declaredWebhooks({ [HOOK]: {} }));
        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/webhook/${HOOK}`))).toBe(200);
        expect(h.tables[LEDGER][0].package_id ?? null).toBeNull();
    });
});

// [ADR-0150 D3/D4/D5, #31699 PR 2] A declared webhook name two packages of two
// namespaces declare: each holder's switch is its own row, `(webhook,
// package_id, name)`; the bare address refuses the name naming both (it was a
// 503), and `webhook/:ns/:name` addresses one holder. The reader double
// answers as plugin-webhooks' `DeclaredWebhookSource` does (its pins in
// `declared-webhooks.test.ts`); the booted pin is the flow-family dogfood.
describe('the catalog activation door — a declared webhook two packages declare (ADR-0150, #31699)', () => {
    const HOOK = 'task_changed';
    const A = 'com.acme.alpha';
    const B = 'com.acme.beta';
    const OWNERS: Record<string, string[]> = { alpha: [A], beta: [B], gamma: ['com.acme.gamma'], shared: [A, B] };
    const refusalOf = (holders: string[]) => ({
        status: 'refused', reason: 'ambiguous-in-environment', type: 'webhook', name: HOOK, callerPackageId: null,
        candidates: holders.map((packageId) => ({ kind: 'package', packageId })),
        message: `The webhook "${HOOK}" is held by ${holders.length} packages: ${holders.join('; ')}.`,
    });
    /**
     * The reader over `holders` of {@link HOOK} (the served set), and a harness
     * whose registry knows {@link OWNERS}. `every` is every holder, a disabled
     * package's included (`holdersOf`, #31699 round 2); omitted, the reader has
     * no such read.
     */
    const bootWith = (holders: string[], rows: Row[] = [], every?: string[]) => {
        const slots = holders.map((packageId) => ({ webhook: { name: HOOK, triggers: ['create'] }, packageId, active: true }));
        const h = boot('single', {}, {
            declaredWebhooks: {
                ...(every ? { async holdersOf(name: string) { return name === HOOK ? every : []; } } : {}),
                async list() { return slots; },
                async declaredWebhookNamed(name: string) {
                    if (name !== HOOK || slots.length === 0) return null;
                    if (slots.length === 1) return slots[0];
                    throw Object.assign(new Error('ambiguous'), { code: 'RESOURCE_CONFLICT', status: 409, refusal: refusalOf(holders) });
                },
            },
        });
        h.engine.registry.getNamespaceOwners = (ns: string) => OWNERS[ns] ?? [];
        h.tables[LEDGER].push(...rows.map((r, i) => ({ id: `seed_${i}`, metadata_type: 'webhook', name: HOOK, ...r })));
        return h;
    };
    const ledger = (h: Harness) => h.tables[LEDGER].map((r) => [r.package_id ?? null, r.active]);
    const candidatesOf = (r: any) => (r?.response?.body?.error?.details?.candidates ?? r?.response?.body?.error?.candidates ?? [])
        .map((c: any) => c.packageId);

    // The reader's refusal carries `refusal` since #31699 (it was a 503 without it:
    // `declared-webhooks.test.ts` pins the field, the flow-family dogfood the booted door).
    it('the bare address of a name two packages declare is refused 409 naming both, nothing written', async () => {
        const h = bootWith([A, B]);
        const res = await flip(h, TENANT_ADMIN(), `/_activation/webhook/${HOOK}`);
        expect([statusOf(res), codeOf(res)]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(candidatesOf(res)).toEqual([A, B]);
        expect(h.writes).toEqual([]);
    });

    it('`webhook/:ns/:name` switches exactly that namespace\'s holder: its own row, the other\'s untouched', async () => {
        const h = bootWith([A, B], [{ package_id: B, active: false }]);
        const res = await flip(h, TENANT_ADMIN(), `/_activation/webhook/alpha/${HOOK}`);
        expect(statusOf(res)).toBe(200);
        expect(res.response?.body?.data).toEqual({ type: 'webhook', name: HOOK, packageId: A, enabled: false });
        expect(ledger(h)).toEqual([[B, false], [A, false]]);

        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/webhook/beta/${HOOK}`, { enabled: true }))).toBe(200);
        expect(ledger(h)).toEqual([[B, true], [A, false]]);
    });

    it('[Q1] under two holders a row naming no package is neither\'s: a holder\'s switch writes its own row beside it', async () => {
        const h = bootWith([A, B], [{ package_id: null, active: false }]);
        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/webhook/alpha/${HOOK}`, { enabled: true }))).toBe(200);
        expect(ledger(h)).toEqual([[null, false], [A, true]]);
    });

    it('a namespace whose packages declare none of it is 409 naming the holders; two co-owners holding it are 409 naming each; an unknown namespace is 404', async () => {
        const h = bootWith([A, B]);
        const notHeld = await flip(h, TENANT_ADMIN(), `/_activation/webhook/gamma/${HOOK}`);
        expect([statusOf(notHeld), candidatesOf(notHeld)]).toEqual([409, [A, B]]);
        expect(messageOf(notHeld)).toContain('is not held by package "com.acme.gamma"');
        const shared = await flip(h, TENANT_ADMIN(), `/_activation/webhook/shared/${HOOK}`);
        expect([statusOf(shared), candidatesOf(shared)]).toEqual([409, [A, B]]);
        expect(messageOf(shared)).toContain('share the namespace');
        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/webhook/nowhere/${HOOK}`))).toBe(404);
        expect(statusOf(await flip(h, TENANT_ADMIN(), '/_activation/webhook/alpha/our_own_hook'))).toBe(404);
        expect(h.writes).toEqual([]);
    });

    it('CONTROL — one holder: the bare address answers as before, and takes its row naming no package over (D8)', async () => {
        const h = bootWith([A], [{ package_id: null, active: true }]);
        const res = await flip(h, TENANT_ADMIN(), `/_activation/webhook/${HOOK}`);
        expect(statusOf(res)).toBe(200);
        expect(res.response?.body?.data).toEqual({ type: 'webhook', name: HOOK, enabled: false });
        expect(ledger(h)).toEqual([[A, false]]);
    });

    it('CONTROL — one holder: its namespace address writes the same row', async () => {
        const h = bootWith([A], [{ package_id: null, active: true }]);
        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/webhook/alpha/${HOOK}`))).toBe(200);
        expect(ledger(h)).toEqual([[A, false]]);
    });

    // [#31699 round 2, epic red line 1] The door reads the served set, but the
    // write's `adoptPackageless` is durable and counts every holder: the row a
    // disabled co-holder shares is never re-attributed to the enabled holder.
    it('[FROM adopted TO beside it] B disabled: a switch of A, bare or by namespace, writes A\'s own row beside the row naming no package', async () => {
        for (const path of [`/_activation/webhook/${HOOK}`, `/_activation/webhook/alpha/${HOOK}`]) {
            const h = bootWith([A], [{ package_id: null, active: false }], [A, B]);
            expect(statusOf(await flip(h, TENANT_ADMIN(), path, { enabled: true })), path).toBe(200);
            expect(ledger(h), path).toEqual([[null, false], [A, true]]);
        }
    });

    it('CONTROL — every holder is one: the row naming no package is taken over, bare or by namespace (D8)', async () => {
        for (const path of [`/_activation/webhook/${HOOK}`, `/_activation/webhook/alpha/${HOOK}`]) {
            const h = bootWith([A], [{ package_id: null, active: true }], [A]);
            expect(statusOf(await flip(h, TENANT_ADMIN(), path)), path).toBe(200);
            expect(ledger(h), path).toEqual([[A, false]]);
        }
    });

    it('B disabled and alone: its namespace address and the bare one are 404 (nothing served), nothing written', async () => {
        const h = bootWith([], [], [B]);
        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/webhook/beta/${HOOK}`))).toBe(404);
        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/webhook/${HOOK}`))).toBe(404);
        expect(h.writes).toEqual([]);
    });

    // [#33016 S3] The lone case above is 404; beside an enabled holder of another
    // namespace, the disabled namespace holds nothing and is refused naming the holder.
    it('B disabled beside A enabled: B\'s namespace address is 409 `not-held-by-qualifier` naming A, nothing written', async () => {
        const h = bootWith([A], [], [A, B]);
        const res = await flip(h, TENANT_ADMIN(), `/_activation/webhook/beta/${HOOK}`);
        expect([statusOf(res), codeOf(res), candidatesOf(res)]).toEqual([409, 'RESOURCE_CONFLICT', [A]]);
        expect(messageOf(res)).toContain('is not held by package "com.acme.beta"');
        expect(h.writes).toEqual([]);
    });

    // [#33016 S1] Two holders the namespace address cannot tell apart: two
    // co-owners of one namespace (or a package with no namespace beside another
    // holder, which has only the bare address). Both are served, the bare and
    // the namespace address both refuse naming both, and `?package=PKG`, the
    // exact qualifier, switches exactly one. Both registration orders.
    describe('[FROM 409 TO switched] two holders one namespace cannot tell apart: `webhook/:name?package=PKG`', () => {
        const flipAt = (h: Harness, path: string, query: Record<string, unknown>, body: unknown = { enabled: false }) =>
            h.dispatcher.handleSecurity(path, 'POST', body, query, TENANT_ADMIN());
        for (const order of [[A, B], [B, A]]) {
            it(`registered ${order.map((p) => p.split('.').pop()).join(', ')}: both doors refuse naming both, and \`?package=\` switches each holder's own row`, async () => {
                const h = bootWith(order, [{ package_id: null, active: false }]);
                for (const path of [`/_activation/webhook/${HOOK}`, `/_activation/webhook/shared/${HOOK}`]) {
                    const refused = await flip(h, TENANT_ADMIN(), path);
                    expect([statusOf(refused), [...candidatesOf(refused)].sort()], path).toEqual([409, [A, B]]);
                }
                expect(h.writes).toEqual([]);

                const res = await flipAt(h, `/_activation/webhook/${HOOK}`, { package: A }, { enabled: true });
                expect(statusOf(res)).toBe(200);
                expect(res.response?.body?.data).toEqual({ type: 'webhook', name: HOOK, packageId: A, enabled: true });
                expect(ledger(h)).toEqual([[null, false], [A, true]]);

                expect(statusOf(await flipAt(h, `/_activation/webhook/${HOOK}`, { package: B }))).toBe(200);
                expect(ledger(h)).toEqual([[null, false], [A, true], [B, false]]);
                expect(statusOf(await flipAt(h, `/_activation/webhook/${HOOK}`, { package: A }))).toBe(200);
                expect(ledger(h)).toEqual([[null, false], [A, false], [B, false]]);
            });
        }

        // The second state: a package that declares no namespace beside another
        // holder. Its only address is the bare one, which refuses naming both;
        // `?package=` switches each holder's own row.
        const N = 'com.acme.nons';
        for (const order of [[A, N], [N, A]]) {
            it(`a package with no namespace beside a holder, registered ${order.map((p) => p.split('.').pop()).join(', ')}: the bare address refuses naming both, and \`?package=\` switches each holder's own row`, async () => {
                const h = bootWith(order, [{ package_id: null, active: false }]);
                const refused = await flip(h, TENANT_ADMIN(), `/_activation/webhook/${HOOK}`);
                expect([statusOf(refused), [...candidatesOf(refused)].sort()]).toEqual([409, [A, N]]);
                expect(h.writes).toEqual([]);

                const res = await flipAt(h, `/_activation/webhook/${HOOK}`, { package: N }, { enabled: true });
                expect(statusOf(res)).toBe(200);
                expect(res.response?.body?.data).toEqual({ type: 'webhook', name: HOOK, packageId: N, enabled: true });
                expect(ledger(h)).toEqual([[null, false], [N, true]]);

                expect(statusOf(await flipAt(h, `/_activation/webhook/${HOOK}`, { package: A }, { enabled: true }))).toBe(200);
                expect(ledger(h)).toEqual([[null, false], [N, true], [A, true]]);
                expect(statusOf(await flipAt(h, `/_activation/webhook/${HOOK}`, { package: N }))).toBe(200);
                expect(ledger(h)).toEqual([[null, false], [N, false], [A, true]]);
            });
        }

        it('a package that does not hold the name is 409 naming the holders; nothing served is 404; nothing written', async () => {
            const h = bootWith([A, B]);
            const notHeld = await flipAt(h, `/_activation/webhook/${HOOK}`, { package: 'com.acme.gamma' });
            expect([statusOf(notHeld), codeOf(notHeld), candidatesOf(notHeld)]).toEqual([409, 'RESOURCE_CONFLICT', [A, B]]);
            expect(messageOf(notHeld)).toContain('is not held by package "com.acme.gamma"');
            expect(statusOf(await flipAt(h, '/_activation/webhook/our_own_hook', { package: A }))).toBe(404);
            expect(h.writes).toEqual([]);
        });

        it('a disabled package holds nothing: beside an enabled holder 409 naming it, alone 404', async () => {
            const beside = bootWith([A], [], [A, B]);
            const res = await flipAt(beside, `/_activation/webhook/${HOOK}`, { package: B });
            expect([statusOf(res), candidatesOf(res)]).toEqual([409, [A]]);
            expect(beside.writes).toEqual([]);
            const alone = bootWith([], [], [B]);
            expect(statusOf(await flipAt(alone, `/_activation/webhook/${HOOK}`, { package: B }))).toBe(404);
            expect(alone.writes).toEqual([]);
        });

        it('CONTROL — one holder: `?package=` writes the row the bare address writes, taking the row naming no package over (D8)', async () => {
            const h = bootWith([A], [{ package_id: null, active: true }], [A]);
            expect(statusOf(await flipAt(h, `/_activation/webhook/${HOOK}`, { package: A }))).toBe(200);
            expect(ledger(h)).toEqual([[A, false]]);
        });

        it('the query is closed: an empty or repeated `package`, an unknown name, or `package` on the namespace address is 400, nothing written', async () => {
            const h = bootWith([A, B]);
            for (const [path, query] of [
                [`/_activation/webhook/${HOOK}`, { package: '' }],
                [`/_activation/webhook/${HOOK}`, { package: [A, B] }],
                [`/_activation/webhook/${HOOK}`, { packages: A }],
                [`/_activation/webhook/alpha/${HOOK}`, { package: A }],
                [`/_activation/sharing_rule/${HOOK}`, { package: A }],
            ] as const) {
                const res = await flipAt(h, path, query as Record<string, unknown>);
                expect([statusOf(res), codeOf(res)], `${path} ${JSON.stringify(query)}`).toEqual([400, 'VALIDATION_ERROR']);
            }
            expect(h.writes).toEqual([]);
        });
    });

    // [#33016 nit 4] The one-holder widening the #31699 changeset declares: a
    // row naming no package beside the holder's own row was a 409; the holder's
    // own row is written, and the row naming no package is left as it is.
    it('[FROM 409 TO written] one holder with its own row beside a row naming no package: the bare address writes the holder\'s own row', async () => {
        const h = bootWith([A], [{ package_id: null, active: false }, { package_id: A, active: false }], [A]);
        const res = await flip(h, TENANT_ADMIN(), `/_activation/webhook/${HOOK}`, { enabled: true });
        expect(statusOf(res)).toBe(200);
        expect(ledger(h)).toEqual([[null, false], [A, true]]);
    });

    // [ADR-0150 D3, #33263] A name the reader refuses WHOLE: it serves no slot
    // of the name, yet refuses the bare read naming its holders (plugin-webhooks'
    // `wholeNameRefusal`: the metadata service lists the environment's
    // declaration beside a package's; that reader's own pins are in
    // `declared-webhooks.test.ts`). The double answers as it does. BASE: the
    // bare address was 409 naming both, but the exact and the namespace address
    // answered 404 "no enabled package declares the name" for a package that
    // does. Every address now answers the refusal, naming both.
    it('[FROM 404 TO 409] a name refused whole: the bare, the exact and the namespace address all answer 409 naming both holders, nothing written', async () => {
        const whole = {
            status: 'refused', reason: 'ambiguous-in-environment', type: 'webhook', name: HOOK, callerPackageId: null,
            candidates: [{ kind: 'environment' }, { kind: 'package', packageId: A }],
            message: `The webhook "${HOOK}" is refused whole.`,
        };
        const h = boot('single', {}, {
            declaredWebhooks: {
                async holdersOf(name: string) { return name === HOOK ? [null, A] : []; },
                async list() { return []; },
                async declaredWebhookNamed(name: string) {
                    if (name !== HOOK) return null;
                    throw Object.assign(new Error(whole.message), { code: 'RESOURCE_CONFLICT', status: 409, refusal: whole });
                },
            },
        });
        h.engine.registry.getNamespaceOwners = (ns: string) => OWNERS[ns] ?? [];
        for (const [path, query] of [
            [`/_activation/webhook/${HOOK}`, {}],
            [`/_activation/webhook/${HOOK}`, { package: A }],
            [`/_activation/webhook/alpha/${HOOK}`, {}],
        ] as const) {
            const res = await h.dispatcher.handleSecurity(path, 'POST', { enabled: false }, query, TENANT_ADMIN());
            const candidates = (res?.response?.body?.error?.details?.candidates ?? res?.response?.body?.error?.candidates ?? []);
            expect([statusOf(res), codeOf(res), candidates], `${path} ${JSON.stringify(query)}`)
                .toEqual([409, 'RESOURCE_CONFLICT', whole.candidates]);
            expect(messageOf(res), path).toBe(whole.message);
        }
        // A name nothing declares is still the miss, at either qualified address.
        expect(statusOf(await h.dispatcher.handleSecurity('/_activation/webhook/our_own_hook', 'POST', { enabled: false }, { package: A }, TENANT_ADMIN()))).toBe(404);
        expect(statusOf(await flip(h, TENANT_ADMIN(), '/_activation/webhook/alpha/our_own_hook'))).toBe(404);
        expect(h.writes).toEqual([]);
    });

    it('a read that fails while the exact address looks for a whole refusal is 503, never a 404 or a write', async () => {
        const h = boot('single', {}, {
            declaredWebhooks: {
                async list() { return []; },
                async declaredWebhookNamed() { throw new Error('registry down'); },
            },
        });
        const res = await h.dispatcher.handleSecurity(`/_activation/webhook/${HOOK}`, 'POST', { enabled: false }, { package: A }, TENANT_ADMIN());
        expect([statusOf(res), codeOf(res)]).toEqual([503, 'SERVICE_UNAVAILABLE']);
        expect(h.writes).toEqual([]);
    });

    it('the namespace address is the webhook\'s alone: any other type with four segments is the shape 400', async () => {
        const h = bootWith([A]);
        expect(statusOf(await flip(h, TENANT_ADMIN(), `/_activation/sharing_rule/alpha/${HOOK}`))).toBe(400);
        expect(h.writes).toEqual([]);
    });
});

// [ADR-0142 D1] A DECLARED ownership queue is switched through the same door and
// the same ledger: `:type` `queue`, the name resolved by the `ownership-queue`
// service's `declaredQueueNamed`, which answers a switched-off queue too so the
// switch can be turned back on. The effect on resolution and on queue-recipient
// grants is pinned beside that service (plugin-sharing `ownership-queue.test.ts`).
describe('the catalog activation door — a declared queue', () => {
    const QUEUE = 'support_intake';
    const ownershipQueue = (declared: Record<string, { packageId?: string }> = { [QUEUE]: { packageId: 'crm' } }) => ({
        'ownership-queue': {
            async declaredQueueNamed(name: string) {
                return declared[name] ? { name, ...declared[name] } : null;
            },
        },
    });

    it('`single`: a tenant admin holding `manage_metadata` switches it off — one ledger row of type queue, its package recorded', async () => {
        const h = boot('single', {}, ownershipQueue());
        const res = await flip(h, TENANT_ADMIN(), `/_activation/queue/${QUEUE}`);
        expect(statusOf(res)).toBe(200);
        expect(res.response?.body?.data).toEqual({ type: 'queue', name: QUEUE, enabled: false });
        expect(h.tables[LEDGER]).toEqual([
            expect.objectContaining({ metadata_type: 'queue', name: QUEUE, package_id: 'crm', active: false }),
        ]);
    });

    it('`group`: the switch is the platform operator\'s — a tenant admin is refused 403 and nothing is written', async () => {
        const h = boot('group', {}, ownershipQueue());
        const refused = await flip(h, TENANT_ADMIN(), `/_activation/queue/${QUEUE}`);
        expect(statusOf(refused)).toBe(403);
        expect(messageOf(refused)).toContain('a declared queue');
        expect(h.writes).toEqual([]);
        expect(statusOf(await flip(h, PLATFORM_OPERATOR(), `/_activation/queue/${QUEUE}`))).toBe(200);
    });

    it('an organization\'s own queue is 404 and writes nothing; no queue service is 503', async () => {
        const h = boot('single', {}, ownershipQueue());
        const unknown = await flip(h, TENANT_ADMIN(), '/_activation/queue/our_own_queue');
        expect(statusOf(unknown)).toBe(404);
        expect(messageOf(unknown)).toContain('sys_queue');
        const bare = boot('single');
        const unavailable = await flip(bare, TENANT_ADMIN(), `/_activation/queue/${QUEUE}`);
        expect(statusOf(unavailable)).toBe(503);
        expect(codeOf(unavailable)).toBe('SERVICE_UNAVAILABLE');
        expect([...h.writes, ...bare.writes]).toEqual([]);
    });
});

// [ADR-0142 D5] A DECLARED assignment rule is switched through the same door:
// `:type` `assignment_rule`, the name resolved in the engine's metadata registry,
// the one the engine's evaluator lists on every insert and skips a switched-off
// rule from (objectql `assignment-rules.ts`).
describe('the catalog activation door — a declared assignment rule', () => {
    const RULE = 'case_intake';
    const registryItems = { assignment_rule: [{ name: RULE, object: 'crm_case', _packageId: 'crm' }] };

    it('`single`: a tenant admin holding `manage_metadata` switches it off — one ledger row, its package recorded', async () => {
        const h = boot('single', { registryItems });
        const res = await flip(h, TENANT_ADMIN(), `/_activation/assignment_rule/${RULE}`);
        expect(statusOf(res)).toBe(200);
        expect(res.response?.body?.data).toEqual({ type: 'assignment_rule', name: RULE, enabled: false });
        expect(h.tables[LEDGER]).toEqual([
            expect.objectContaining({ metadata_type: 'assignment_rule', name: RULE, package_id: 'crm', active: false }),
        ]);
    });

    it('an undeclared name is 404; an engine whose registry cannot list is 503 — never a write', async () => {
        const h = boot('single', { registryItems });
        expect(statusOf(await flip(h, TENANT_ADMIN(), '/_activation/assignment_rule/nowhere'))).toBe(404);
        const bare = boot('single');
        const unavailable = await flip(bare, TENANT_ADMIN(), `/_activation/assignment_rule/${RULE}`);
        expect(statusOf(unavailable)).toBe(503);
        expect([...h.writes, ...bare.writes]).toEqual([]);
    });
});

// [#37811] This door's 501 sentence is the operation-message catalog's, in the
// request's top `Accept-Language` tag: byte-identical English with no header,
// the catalog's Japanese under `ja-JP`, and `Vary: Accept-Language` either way.
const JA_37811 = { request: { headers: { 'accept-language': 'ja-JP,ja;q=0.9' } } };
const LANGS_37811 = [['en', {}], ['ja-JP', JA_37811]] as const;
const sentence37811 = (locale: 'en' | 'ja-JP', key: string, params: Record<string, string> = {}): string =>
    BUILTIN_OPERATION_MESSAGES[locale][key].replace(/\{\{(\w+)\}\}/g, (_m, name: string) => params[name] ?? '');
const vary37811 = (response: unknown): unknown => (response as any)?.headers?.Vary;

describe('[#37811] the no-ledger 501 follows the request\'s language, its noun included', () => {
    it('catalog_activation_ledger_missing_off / _on, with the catalog\'s noun for a position', async () => {
        for (const [locale, extra] of LANGS_37811) {
            for (const [enabled, key] of [[false, 'catalog_activation_ledger_missing_off'], [true, 'catalog_activation_ledger_missing_on']] as const) {
                const h = boot('single', { omitLedger: true });
                const res = await flip(h, { ...TENANT_ADMIN(), ...extra } as HttpProtocolContext, `/_activation/position/${POSITION}`, { enabled });
                expect(statusOf(res)).toBe(501);
                expect(messageOf(res)).toBe(sentence37811(locale, key, {
                    table: METADATA_ACTIVATION_TABLE,
                    noun: sentence37811(locale, 'catalog_activation_noun_position'),
                    name: POSITION,
                }));
                expect(vary37811(res.response)).toBe('Accept-Language');
            }
        }
    });
});

// [#37864] Every type the door accepts names its noun through the catalog, in
// every catalog locale. The type list is read off the door's own shape refusal
// (it enumerates `CatalogActivationType`), so a type added there without a
// `catalog_activation_noun_<type>` key, or without a row here, fails.
describe('[#37864] the no-ledger 501 names every activation type\'s noun in the request\'s language', () => {
    const RULE = 'share_red_projects';
    const HOOK = 'crm_contact_changed';
    const QUEUE = 'support_intake';
    const ASSIGN = 'route_new_cases';
    const declared = (name: string) => ({ name, packageId: 'crm' });
    const TYPES: ReadonlyArray<readonly [string, string, EngineOptions, Record<string, unknown>]> = [
        ['position', POSITION, {}, {}],
        ['permission', SET, {}, {}],
        ['sharing_rule', RULE, {}, { sharingRules: { async declaredRuleNamed(n: string) { return n === RULE ? declared(n) : null; } } }],
        ['webhook', HOOK, {}, {
            declaredWebhooks: {
                async declaredWebhookNamed(n: string) { return n === HOOK ? { webhook: { name: n, triggers: ['create'] }, active: true, packageId: 'crm' } : null; },
            },
        }],
        ['queue', QUEUE, {}, { 'ownership-queue': { async declaredQueueNamed(n: string) { return n === QUEUE ? declared(n) : null; } } }],
        ['assignment_rule', ASSIGN, { registryItems: { assignment_rule: [{ name: ASSIGN, object: 'crm_case', _packageId: 'crm' }] } }, {}],
        ['agent', 'ticket_triage', { registryItems: { agent: [{ name: 'ticket_triage', _packageId: 'crm' }] } }, {}],
    ];
    const LANGS = [
        ['en', {}],
        ['ja-JP', { request: { headers: { 'accept-language': 'ja-JP,ja;q=0.9' } } }],
        ['zh-CN', { request: { headers: { 'accept-language': 'zh-CN' } } }],
        ['es-ES', { request: { headers: { 'accept-language': 'es-ES' } } }],
    ] as const;
    const fill = (locale: string, key: string, params: Record<string, string> = {}): string =>
        BUILTIN_OPERATION_MESSAGES[locale][key].replace(/\{\{(\w+)\}\}/g, (_m, name: string) => params[name] ?? '');

    it('the rows here are exactly the types the door accepts', async () => {
        const refusal = await flip(boot('single'), TENANT_ADMIN(), '/_activation/no_such_type/x');
        expect(statusOf(refusal)).toBe(400);
        const accepted = [...String(messageOf(refusal)).matchAll(/`([a-z_]+)`/g)].map((m) => m[1]);
        expect(accepted.sort()).toEqual(TYPES.map(([type]) => type).sort());
    });

    it.each(TYPES)('%s: the catalog defines its noun in every locale, and the door renders it in the request\'s', async (type, name, opts, services) => {
        for (const locale of Object.keys(BUILTIN_OPERATION_MESSAGES)) {
            expect(BUILTIN_OPERATION_MESSAGES[locale][`catalog_activation_noun_${type}`], `${locale} ${type}`).toBeTruthy();
        }
        for (const [locale, extra] of LANGS) {
            const h = boot('single', { ...opts, omitLedger: true }, services);
            const res = await flip(h, { ...TENANT_ADMIN(), ...extra } as HttpProtocolContext, `/_activation/${type}/${name}`, { enabled: false });
            expect(statusOf(res), `${locale} ${type}`).toBe(501);
            expect(messageOf(res), `${locale} ${type}`).toBe(fill(locale, 'catalog_activation_ledger_missing_off', {
                table: METADATA_ACTIVATION_TABLE,
                noun: fill(locale, `catalog_activation_noun_${type}`),
                name,
            }));
            expect(vary37811(res.response), `${locale} ${type}`).toBe('Accept-Language');
            expect(h.writes).toEqual([]);
        }
    });
});

/**
 * The one activation body reader (`readActivationBody`, both `_activation`
 * doors) and the spec contract it reads its member set from
 * (`ActivationRequestSchema`) accept exactly the same bodies: the reader may
 * not default a member the schema requires, nor read one it does not declare.
 */
describe('the activation body reader accepts exactly what `ActivationRequestSchema` accepts', () => {
    const deps = { error: (message: string, status: number) => ({ status, body: { error: { message } } }) } as never;
    const BODIES: Array<[string, unknown]> = [
        ['{ enabled: true }', { enabled: true }],
        ['{ enabled: false }', { enabled: false }],
        ['{}', {}],
        ['no body', undefined],
        ['null', null],
        ['{ enabled: undefined }', { enabled: undefined }],
        ['{ enabled: null }', { enabled: null }],
        ['{ enabled: "false" }', { enabled: 'false' }],
        ['{ enabled: 1 }', { enabled: 1 }],
        ['{ enable: false }', { enable: false }],
        ['{ enabled: true, reason }', { enabled: true, reason: 'x' }],
        ['a string', 'garbage'],
        ['an array', [true]],
    ];

    it.each(BODIES)('%s', (_label, body) => {
        const reading = readActivationBody(deps, body);
        const parsed = ActivationRequestSchema.safeParse(body);

        expect(reading.refusal === undefined).toBe(parsed.success);
        if (parsed.success && reading.refusal === undefined) expect(reading.enabled).toBe(parsed.data.enabled);
    });
});
