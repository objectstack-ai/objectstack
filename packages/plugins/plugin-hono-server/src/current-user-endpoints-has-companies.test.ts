// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #44083, ADR-0117: `/auth/me/permissions` carries `hasSeveralCompanies`, one
// boolean: does the caller's organization have two or more business units of
// kind company? The console shows the company a record belongs to only then.
//
//   - from the second company on, the top one and a switched-off one included;
//   - the caller's own organization alone, named in the read's own filter;
//   - read as the system, two rows at most, no name disclosed;
//   - on a security-wired body only to a caller who may read units: the others
//     learn nothing, and would see no company's name anyway;
//   - `false` outside every organization, with no active organization behind a
//     wall, with no unit object, and on a failed read, which is logged and
//     costs nothing else of the body;
//   - on every authenticated body, and on none other.
//
// Same mount shape as `current-user-endpoints-has-any-queue.test.ts`. The whole
// path through the real HTTP door is in dogfood's
// `owning-company-interface-44083.dogfood.test.ts`.

import { describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';
import { MePermissionsResponseSchema } from '@objectstack/spec/api';
import { registerCurrentUserEndpoints } from './current-user-endpoints';

const USER = 'usr_member';
const ACTIVE_ORG = 'org_active';
const UNITS = 'sys_business_unit';

type Row = Record<string, any>;

/** Scalar equality only; any combinator is refused rather than misread. */
function matches(row: Row, where: Row | undefined): boolean {
    return Object.entries(where ?? {}).every(([key, cond]) => {
        if (key.startsWith('$') || (cond !== null && typeof cond === 'object')) {
            throw new Error(`fake driver: unsupported predicate on ${key}`);
        }
        return (row[key] ?? null) === (cond ?? null);
    });
}

const company = (id: string, organization_id: string | null = ACTIVE_ORG, extra: Row = {}): Row =>
    ({ id, kind: 'company', organization_id, active: true, ...extra });

function mount(units: Row[], options: {
    security?: boolean; signedIn?: boolean; mergeThrows?: boolean; member?: boolean;
    activeOrganization?: string | null; tenancy?: Record<string, unknown>;
    /** false: no `sys_business_unit` is registered. */
    registered?: boolean;
    /** What the unit read throws. */
    unitsThrow?: Error;
    /** false: the caller's sets grant no read of units, as an external member's may not. */
    readsUnits?: boolean;
} = {}) {
    const {
        security = true, signedIn = true, mergeThrows = false, member = true,
        activeOrganization = ACTIVE_ORG, tenancy, registered = true, unitsThrow, readsUnits = true,
    } = options;
    const tables: Record<string, Row[]> = {
        sys_user: [{ id: USER, email: 'member@example.com' }],
        sys_member: member ? [{ user_id: USER, organization_id: ACTIVE_ORG, role: 'member' }] : [],
        [UNITS]: units,
    };
    const asked: Row[] = [];
    const ql = {
        find: async (object: string, opts: any) => {
            // The session resolver reads units of its own; only the question here names a kind.
            if (object === UNITS && opts?.where?.kind) {
                asked.push(opts);
                if (unitsThrow) throw unitsThrow;
            }
            const rows = (tables[object] ?? []).filter((r) => matches(r, opts?.where));
            return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
        },
        registry: { getAllApps: () => [], getAllObjects: () => [] },
        getSchema: (name: string) => (name === UNITS && registered ? { name: UNITS, fields: {} } : undefined),
    };
    const services: Record<string, unknown> = {
        auth: {
            api: {
                getSession: async () => (signedIn
                    ? { user: { id: USER, email: 'member@example.com' }, session: { activeOrganizationId: activeOrganization } }
                    : null),
            },
        },
        objectql: ql,
        metadata: { list: async () => [] as unknown[] },
        ...(tenancy ? { tenancy } : {}),
        ...(security ? {
            security: {
                resolvePermissionSetsForContext: async () => (mergeThrows
                    ? [{ name: 'member_default', objects: { x: null } }]
                    : [{ name: 'member_default', systemPermissions: [], objects: readsUnits ? { [UNITS]: { allowRead: true } } : {}, fields: {} }]),
            },
        } : {}),
    };
    const warn = vi.fn();
    const app = new Hono();
    registerCurrentUserEndpoints({
        rawApp: app,
        ctx: {
            logger: { debug() {}, warn },
            getService: <T,>(name: string): T => {
                if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
                return services[name] as T;
            },
        },
    });
    return { app, warn, asked };
}

/** Every body here also parses through the STRICT declared contract. */
async function read(app: Hono): Promise<Row> {
    const res = await app.request('http://localhost/api/v1/auth/me/permissions');
    expect(res.status).toBe(200);
    const body = await res.json() as Row;
    const parsed = MePermissionsResponseSchema.safeParse(body);
    expect(parsed.success ? [] : parsed.error.issues).toEqual([]);
    return body;
}

const answerOf = async (...args: Parameters<typeof mount>) => (await read(mount(...args).app)).hasSeveralCompanies;

describe('[#44083] /auth/me/permissions carries hasSeveralCompanies', () => {
    it('is true from the second company on', async () => {
        const department = company('sales', ACTIVE_ORG, { kind: 'department' });
        expect(await answerOf([])).toBe(false);
        expect(await answerOf([department, company('one')])).toBe(false);
        expect(await answerOf([department, company('one'), company('two')])).toBe(true);
        expect(await answerOf([company('one'), company('two'), company('three')])).toBe(true);
    });

    it('counts the top unit and a switched-off company: records can carry both', async () => {
        expect(await answerOf([company('top'), company('below', ACTIVE_ORG, { parent_business_unit_id: 'top' })])).toBe(true);
        expect(await answerOf([company('one'), company('closed', ACTIVE_ORG, { active: false })])).toBe(true);
    });

    it('counts the caller\'s own organization alone', async () => {
        expect(await answerOf([company('ours'), company('theirs', 'org_other'), company('nobody', null)])).toBe(false);
    });

    it('asks once, as the system, for two ids at most, and the body names no company', async () => {
        const { app, asked } = mount([company('one'), company('two')]);
        const body = await read(app);
        expect(asked).toEqual([{
            where: { kind: 'company', organization_id: ACTIVE_ORG }, fields: ['id'], limit: 2, context: { isSystem: true },
        }]);
        expect(Object.keys(body).filter((key) => /compan/i.test(key))).toEqual(['hasSeveralCompanies']);
        expect(JSON.stringify(body)).not.toMatch(/"(one|two)"/);
    });

    it('a person outside every organization is answered false without a read', async () => {
        const { app, asked } = mount([company('one', null), company('two', null)], { member: false, activeOrganization: null });
        expect((await read(app)).hasSeveralCompanies).toBe(false);
        expect(asked).toEqual([]);
    });

    it('no active organization behind a tenancy wall is answered false without a read', async () => {
        const { app, asked } = mount([company('one', null), company('two', null)], {
            activeOrganization: null, tenancy: { posture: 'isolated' },
        });
        expect((await read(app)).hasSeveralCompanies).toBe(false);
        expect(asked.filter((opts) => opts.where.organization_id === null)).toEqual([]);
    });

    it('with no active organization and no wall, the units of no organization count', async () => {
        const options = { activeOrganization: null, tenancy: { posture: 'single' } };
        expect(await answerOf([company('one', null), company('two', null)], options)).toBe(true);
        expect(await answerOf([company('one', null), company('two', ACTIVE_ORG)], options)).toBe(false);
    });

    it('a caller who may not read units is not told, on the body that says so', async () => {
        const units = [company('one'), company('two')];
        const body = await read(mount(units, { readsUnits: false }).app);
        expect(body.objects[UNITS]?.allowRead).not.toBe(true);
        expect(body.hasSeveralCompanies).toBe(false);
        // The degraded body serves no object grants, and the server enforces none there.
        expect(await answerOf(units, { readsUnits: false, security: false })).toBe(true);
    });

    it('a unit table registered and never created holds no company, and is no fault', async () => {
        const { app, warn } = mount([], { unitsThrow: new Error(`no such table: ${UNITS}`) });
        expect((await read(app)).hasSeveralCompanies).toBe(false);
        expect(warn).not.toHaveBeenCalled();
    });

    it('no unit object registered is answered false, and is no fault', async () => {
        const { app, asked, warn } = mount([company('one'), company('two')], { registered: false });
        expect((await read(app)).hasSeveralCompanies).toBe(false);
        expect(asked).toEqual([]);
        expect(warn).not.toHaveBeenCalled();
    });

    it('a failed read is answered false and logged, and the rest of the body stands', async () => {
        const { app, warn } = mount([], { unitsThrow: new Error('unit read failed') });
        const body = await read(app);
        expect(body.hasSeveralCompanies).toBe(false);
        expect(body.permissionSets).toEqual(['member_default']);
        const lines = warn.mock.calls.map(([line]) => line);
        expect(lines).toContain('[hono] /auth/me/permissions: hasSeveralCompanies could not be resolved — answering false');
        expect(lines).not.toContain('[hono] /auth/me/permissions failed');
    });

    it('is on the degraded body, false on the closed one, and absent for an anonymous caller', async () => {
        const units = [company('one'), company('two')];
        const degraded = await read(mount(units, { security: false }).app);
        expect(degraded.hasSeveralCompanies).toBe(true);
        expect('systemPermissions' in degraded).toBe(false);
        expect(await answerOf(units, { mergeThrows: true })).toBe(false);
        expect(await read(mount(units, { signedIn: false }).app)).toEqual({ authenticated: false });
    });
});
