// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0126 §6 wall 3] The marketplace door's access upgrade refusal: a
 * re-install over an installed package that would un-make an access choice
 * made in this system is refused `409 ACCESS_UPGRADE_CONFIRMATION_REQUIRED`,
 * before any write, until the same call carries the finding set's token.
 *
 * The door runs here against the security plugin's REAL check
 * (`createAccessUpgradeCheck`, aliased to this checkout's source), registered
 * under the service name the door asks for. The check reads an in-memory
 * access state: a registry holding version 1 of the vendor package as the boot
 * registered it, the activation ledger, the customer's own permission set and
 * the declared sharing rules. So each pin below is the comparison's real
 * answer, delivered through the door's real refusal.
 *
 * Pinned, for each of the four access types (permission set, position,
 * sharing rule, capability):
 *
 * - `single`: the administrator (a `manage_metadata` holder) is refused with
 *   the finding, and nothing is registered or written;
 * - walled (`isolated`, `group`): the platform operator is refused with the
 *   finding; a tenant administrator is refused by the D12 wall first (403) and
 *   is shown no finding — the check never runs for them;
 * - CONTROL: the same upgrade that keeps the name installs unchanged (200).
 *
 * And the confirmation: the token installs and is recorded; a stale token and
 * a bare `true` are refused again; a fresh install is never checked; a
 * finding that predates the upgrade does not block it; a check that could not
 * read answers 503 and writes nothing; a composition without the check
 * installs and says so.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// [#21321] An install binds the package's handlers through
// `@objectstack/runtime` (a lazy `import()` inside the plugin). Its first load
// is paid here, at module top — never inside a clocked `it`.
import '@objectstack/runtime';
import { ACCESS_UPGRADE_CHECK_SERVICE, createAccessUpgradeCheck } from '@objectstack/plugin-security';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { declareInstallerPlatformOwner, installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';
import { LocalManifestSource } from './local-manifest-source.js';

type Handler = (c: any) => Promise<any>;
type Row = Record<string, unknown>;

const VENDOR = 'com.acme.access';
const INSTALLER = 'usr_installer';
const POSTURE_ENV = 'OS_TENANCY_POSTURE';

// ── The vendor package, version 1 and the upgrades ──────────────────────────

interface Names { set: string; position: string; rule: string; capability: string | null }
const V1: Names = { set: 'acme_sales_rep', position: 'acme_lead', rule: 'acme_share_open', capability: 'acme.export' };

function vendorBody(version: string, names: Names): Row {
    return {
        id: VENDOR,
        namespace: 'acme',
        version,
        objects: [{ name: 'acme_deal', label: 'Deal', fields: { amount: { type: 'number' }, stage: { type: 'text' } } }],
        capabilities: names.capability ? [{ name: names.capability, label: 'Export deals' }] : [],
        permissions: [{
            name: names.set,
            label: 'Sales rep',
            objects: { acme_deal: { allowRead: true } },
            ...(names.capability ? { systemPermissions: [names.capability] } : {}),
        }],
        positions: [{ name: names.position, label: 'Lead', permissionSets: [names.set] }],
        sharingRules: [{ name: names.rule, object: 'acme_deal', type: 'criteria', criteria: { stage: 'open' }, accessLevel: 'read' }],
    };
}

// ── The access state the check reads ────────────────────────────────────────

interface AccessState {
    ledger: Row[];
    customerSets: Row[];
    failLedger?: boolean;
    /** [ADR-0168 D3] The adjustment rows of the vendor's pair, as the registry serves them. */
    pair?: { positionExtensions?: Row[]; permissionExtensions?: Row[]; objectExtensions?: Row[] };
    /** [M1] The pair of another member of a multi-package artifact, as the registry serves it. */
    memberPair?: { member: string; positionExtensions?: Row[]; objectExtensions?: Row[] };
}

const PAIR = `${VENDOR}.custom`;

/** The registry as the boot left it with version 1 installed, and the engine the check reads through. */
function accessEngine(state: AccessState, installed: Row) {
    const items = new Map<string, Map<string, Row>>();
    const put = (type: string, def: Row) => {
        if (!items.has(type)) items.set(type, new Map());
        items.get(type)!.set(def.name as string, { ...def, _packageId: VENDOR });
    };
    for (const def of installed.permissions as Row[]) put('permission', def);
    for (const def of installed.positions as Row[]) put('position', def);
    for (const def of (installed.capabilities as Row[] | undefined) ?? []) put('capability', def);
    // The registry injects system fields into every object it registers.
    const objects = new Map<string, Row>();
    for (const object of installed.objects as Row[]) {
        objects.set(object.name as string, {
            ...object,
            fields: { id: {}, owner: {}, organization_id: {}, created_at: {}, ...(object.fields as Row) },
        });
    }
    objects.set('sys_metadata_activation', { name: 'sys_metadata_activation', fields: {} });
    objects.set('sys_sharing_rule', { name: 'sys_sharing_rule', fields: {} });
    for (const [type, rows] of [
        ['position_extension', state.pair?.positionExtensions ?? []],
        ['permission_extension', state.pair?.permissionExtensions ?? []],
    ] as const) {
        if (!items.has(type)) items.set(type, new Map());
        for (const row of rows) items.get(type)!.set(row.extend as string, { name: row.extend, ...row, _packageId: PAIR });
    }
    const memberPairId = state.memberPair ? `${state.memberPair.member}.custom` : undefined;
    for (const row of state.memberPair?.positionExtensions ?? []) {
        items.get('position_extension')!.set(`${memberPairId}:${row.extend}`, { name: row.extend, ...row, _packageId: memberPairId });
    }
    const members = new Map(((installed.packages as Row[] | undefined) ?? []).map((e) => [(e.manifest as Row).id as string, e.manifest]));
    const registry = {
        getItem: (type: string, name: string) => items.get(type)?.get(name),
        listItems: (type: string) => [...(items.get(type)?.values() ?? [])],
        getObjectExtensionsOf: (id: string) => (id === PAIR ? state.pair?.objectExtensions ?? []
            : id === memberPairId ? state.memberPair?.objectExtensions ?? [] : []),
        getAllPackages: () => [
            ...(state.pair ? [{ manifest: { id: PAIR } }] : []),
            ...(memberPairId ? [{ manifest: { id: memberPairId } }] : []),
        ],
        isPackageDisabled: () => false,
        getPackage: (id: string) => (id === VENDOR || id === installed.id ? { manifest: installed } : members.has(id) ? { manifest: members.get(id) } : undefined),
    };
    const tables: Record<string, Row[]> = { sys_metadata_activation: state.ledger, sys_sharing_rule: [] };
    return {
        registry,
        getObject: (name: string) => objects.get(name),
        find: async (object: string, options: { limit?: number; offset?: number }) => {
            if (object === 'sys_metadata_activation' && state.failLedger) throw new Error('ledger store offline');
            const rows = tables[object] ?? [];
            const offset = options?.offset ?? 0;
            return rows.slice(offset, offset + (options?.limit ?? rows.length));
        },
    };
}

function accessCheck(state: AccessState, installed: Row) {
    const engine = accessEngine(state, installed);
    const declared = ((installed.sharingRules as Row[] | undefined) ?? []).map((r) => ({ name: r.name as string, object: r.object as string, packageId: VENDOR }));
    const check = createAccessUpgradeCheck({
        engine: () => engine,
        metadata: () => ({
            get: async (type: string, name: string) => (type === 'permission' ? state.customerSets.find((s) => s.name === name) : undefined),
            list: async (type: string) => (type === 'permission' ? state.customerSets : []),
        }),
        sharingRules: () => ({ listDeclaredRules: async () => declared }),
    });
    return { check: vi.fn(check.check) };
}

// ── The door ────────────────────────────────────────────────────────────────

function makeRawApp() {
    const routes = new Map<string, Handler>();
    return {
        routes,
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
}

function makeC(body: any, acceptLanguage?: string) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return {
        req: {
            url: 'http://localhost:3000/api/v1/marketplace/install-local',
            raw: new Request('http://localhost:3000/x', acceptLanguage ? { headers: { 'Accept-Language': acceptLanguage } } : {}),
            json: async () => body,
            param: () => undefined,
        },
        json,
    };
}

let dir: string;
let savedPosture: string | undefined;
let restoreOwner: (() => void) | undefined;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-access-'));
    savedPosture = process.env[POSTURE_ENV];
    delete process.env[POSTURE_ENV];
});
afterEach(() => {
    restoreOwner?.();
    restoreOwner = undefined;
    rmSync(dir, { recursive: true, force: true });
    if (savedPosture === undefined) delete process.env[POSTURE_ENV];
    else process.env[POSTURE_ENV] = savedPosture;
    vi.restoreAllMocks();
});

type Caller = 'administrator' | 'operator' | 'tenant-administrator';

/**
 * Mount the door with version 1 already installed through it (so the next
 * install is a re-install), then switch to `posture` and `caller`.
 */
async function mountWithV1(
    state: AccessState,
    options: { posture?: 'single' | 'isolated' | 'group'; caller?: Caller; withCheck?: boolean; installed?: Row; registered?: Row[]; security?: Row } = {},
) {
    const installed = options.installed ?? vendorBody('1.0.0', V1);
    const { check } = accessCheck(state, installed);
    const register = vi.fn();
    const rawApp = makeRawApp();
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const services: Record<string, any> = {
        manifest: { register },
        auth: installerAuthService(INSTALLER),
        objectql: withInstallerGrants({
            syncSchemas: vi.fn(async () => undefined),
            // [M3/S5] The registry's packages, as the door's holder reads see them: the ones listed at `kernel:ready`
            // are this runtime's local code, one pushed after it a registered package no ledger entry records.
            ...(options.registered ? { registry: { getAllPackages: () => options.registered } } : {}),
        }, INSTALLER),
        ...(options.withCheck === false ? {} : { [ACCESS_UPGRADE_CHECK_SERVICE]: { check } }),
        ...(options.security ? { security: options.security } : {}),
    };
    const hooks = new Map<string, any>();
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            if (!(name in services)) throw new Error(`no ${name}`);
            return services[name];
        },
        logger,
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start(ctx as any);
    await hooks.get('kernel:ready')?.();
    const install = rawApp.routes.get('POST /api/v1/marketplace/install-local')!;

    const first = await install(makeC({ manifest: installed }));
    expect(first.status).toBe(200);
    expect(check).not.toHaveBeenCalled(); // a fresh install has no choice of the customer's to un-make
    register.mockClear();
    logger.warn.mockClear();

    const posture = options.posture ?? 'single';
    if (posture !== 'single') process.env[POSTURE_ENV] = posture;
    if (options.caller !== 'tenant-administrator') restoreOwner = declareInstallerPlatformOwner(INSTALLER);
    return { install, register, check, logger, plugin };
}

const ledgerVersion = (): string | undefined => new LocalManifestSource(dir).read(VENDOR).entry?.version;

// ── The four types ──────────────────────────────────────────────────────────

interface TypeCase {
    type: string;
    state: () => AccessState;
    /** The upgrade that would un-make the choice. */
    upgrade: Names;
    /** What the refusal names. */
    expected: Row;
}

const TYPES: TypeCase[] = [
    {
        type: 'permission set',
        state: () => ({ ledger: [{ id: 'a1', metadata_type: 'permission', name: V1.set, package_id: VENDOR, active: false }], customerSets: [] }),
        upgrade: { ...V1, set: 'acme_sales_representative' },
        expected: {
            kind: 're-enablement', type: 'permission', name: V1.set, packageId: VENDOR,
            candidates: [{ name: 'acme_sales_representative', positions: [V1.position] }],
        },
    },
    {
        type: 'position',
        state: () => ({ ledger: [{ id: 'a1', metadata_type: 'position', name: V1.position, package_id: VENDOR, active: false }], customerSets: [] }),
        upgrade: { ...V1, position: 'acme_team_lead' },
        expected: {
            kind: 're-enablement', type: 'position', name: V1.position, packageId: VENDOR,
            candidates: [{ name: 'acme_team_lead', positions: [] }],
        },
    },
    {
        type: 'sharing rule',
        state: () => ({ ledger: [{ id: 'a1', metadata_type: 'sharing_rule', name: V1.rule, package_id: VENDOR, active: false }], customerSets: [] }),
        upgrade: { ...V1, rule: 'acme_share_open_deals' },
        expected: {
            kind: 're-enablement', type: 'sharing_rule', name: V1.rule, packageId: VENDOR,
            candidates: [{ name: 'acme_share_open_deals', positions: [] }],
        },
    },
    {
        type: 'capability',
        state: () => ({
            ledger: [],
            customerSets: [{ name: 'cust_exporter', label: 'Exporter', _provenance: 'org', objects: {}, systemPermissions: [V1.capability] }],
        }),
        upgrade: { ...V1, capability: null },
        expected: {
            kind: 'broken-reference', type: 'permission', name: 'cust_exporter',
            missing: [{ kind: 'capability', name: V1.capability }],
        },
    },
];

describe('[ADR-0126 §6 wall 3] install-local refuses an upgrade that would un-make an access choice', () => {
    for (const t of TYPES) {
        describe(t.type, () => {
            it('single: the administrator is refused 409 with the finding, and nothing is registered or written', async () => {
                const { install, register, check } = await mountWithV1(t.state());
                const res = await install(makeC({ manifest: vendorBody('2.0.0', t.upgrade) }));
                expect(res.status).toBe(409);
                expect(res.payload.error.code).toBe('ACCESS_UPGRADE_CONFIRMATION_REQUIRED');
                const findings = res.payload.error.details.findings;
                expect(findings).toHaveLength(1);
                expect(findings[0]).toMatchObject(t.expected);
                expect(typeof findings[0].describe).toBe('string');
                expect(res.payload.error.details.confirmWith.body).toEqual({ confirmAccessUpgrade: res.payload.error.details.findingSet });
                expect(check).toHaveBeenCalledTimes(1);
                expect(register).not.toHaveBeenCalled();
                expect(ledgerVersion()).toBe('1.0.0');
            });

            it('single CONTROL: the upgrade that keeps the name installs unchanged', async () => {
                const { install, register, check } = await mountWithV1(t.state());
                const res = await install(makeC({ manifest: vendorBody('2.0.0', V1) }));
                expect(res.status).toBe(200);
                expect(res.payload.data.upgradedFrom).toBe('previous-marketplace-version');
                expect(check).toHaveBeenCalledTimes(1);
                expect(register).toHaveBeenCalledTimes(1);
                expect(ledgerVersion()).toBe('2.0.0');
                expect(new LocalManifestSource(dir).read(VENDOR).entry?.accessUpgradeConfirmation).toBeUndefined();
            });

            for (const posture of ['isolated'] as const) {
                it(`${posture}: the operator is refused 409 with the finding`, async () => {
                    const { install, register } = await mountWithV1(t.state(), { posture, caller: 'operator' });
                    const res = await install(makeC({ manifest: vendorBody('2.0.0', t.upgrade) }));
                    expect(res.status).toBe(409);
                    expect(res.payload.error.code).toBe('ACCESS_UPGRADE_CONFIRMATION_REQUIRED');
                    expect(res.payload.error.details.findings[0]).toMatchObject(t.expected);
                    expect(register).not.toHaveBeenCalled();
                    expect(ledgerVersion()).toBe('1.0.0');
                });

                it(`${posture}: a tenant administrator is refused by the wall first, and shown no finding`, async () => {
                    const { install, register, check } = await mountWithV1(t.state(), { posture, caller: 'tenant-administrator' });
                    const res = await install(makeC({ manifest: vendorBody('2.0.0', t.upgrade) }));
                    expect(res.status).toBe(403);
                    expect(res.payload.error.code).toBe('FORBIDDEN');
                    expect(res.payload.error.details?.findings).toBeUndefined();
                    expect(check).not.toHaveBeenCalled();
                    expect(register).not.toHaveBeenCalled();
                });
            }

            it('isolated CONTROL: the operator installs the upgrade that keeps the name', async () => {
                const { install, register } = await mountWithV1(t.state(), { posture: 'isolated', caller: 'operator' });
                const res = await install(makeC({ manifest: vendorBody('2.0.0', V1) }));
                expect(res.status).toBe(200);
                expect(register).toHaveBeenCalledTimes(1);
                expect(ledgerVersion()).toBe('2.0.0');
            });
        });
    }
});

describe('[ADR-0126 §6 wall 3] the confirmation is the finding set\'s token, on the same call', () => {
    const renameSet = TYPES[0];

    it('the token installs the upgrade, and the ledger entry records who confirmed which set', async () => {
        const { install, register, logger } = await mountWithV1(renameSet.state());
        const upgrade = vendorBody('2.0.0', renameSet.upgrade);
        const refused = await install(makeC({ manifest: upgrade }));
        const findingSet = refused.payload.error.details.findingSet;
        expect(findingSet).toMatch(/^security\.access_upgrade:[0-9a-f]{32}$/);

        const res = await install(makeC({ manifest: upgrade, confirmAccessUpgrade: findingSet }));
        expect(res.status).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
        const entry = new LocalManifestSource(dir).read(VENDOR).entry;
        expect(entry?.version).toBe('2.0.0');
        expect(entry?.accessUpgradeConfirmation).toMatchObject({ findingSet, confirmedBy: INSTALLER });
        expect(logger.warn.mock.calls.some(([m]: any[]) => String(m).includes(`confirmed by ${INSTALLER}`))).toBe(true);
    });

    it('[#42711] the refusal says its findings in the request\'s Accept-Language; its token is the English one, and installs', async () => {
        const state = TYPES[0].state();
        const { install, check } = await mountWithV1(state);
        const v2 = vendorBody('2.0.0', TYPES[0].upgrade);
        const details = async (language?: string) => {
            const res = await install(makeC({ manifest: v2 }, language));
            expect(res.status).toBe(409);
            return res.payload.error.details as { findingSet: string; findings: Row[] };
        };
        const none = await details();
        const zh = await details('zh-CN,zh;q=0.9,en;q=0.8');
        expect(zh.findings).toHaveLength(1);
        expect(zh.findings[0]).toEqual({ ...none.findings[0], describe: expect.stringMatching(/^权限集「acme_sales_rep」：你已停用它/) });
        expect(zh.findingSet).toBe(none.findingSet);
        // The CLI sends no language (`*`), an English console `en`: today's English.
        expect(none.findings[0].describe).toMatch(/^permission 'acme_sales_rep' is switched off in this system/);
        expect(await details('*')).toEqual(none);
        expect(await details('en-US')).toEqual(none);
        expect(check.mock.calls.map(([request]) => request.locale)).toEqual([undefined, 'zh-CN', undefined, 'en-US']);

        const ok = await install(makeC({ manifest: v2, confirmAccessUpgrade: zh.findingSet }));
        expect(ok.status).toBe(200);
    });

    it('a bare `true` confirms nothing', async () => {
        const { install, register } = await mountWithV1(renameSet.state());
        const res = await install(makeC({ manifest: vendorBody('2.0.0', renameSet.upgrade), confirmAccessUpgrade: true }));
        expect(res.status).toBe(409);
        expect(res.payload.error.message).toContain('`true` confirms nothing');
        expect(register).not.toHaveBeenCalled();
    });

    it('a stale token — the findings changed since it was issued — is refused again with the fresh set', async () => {
        const { install, register } = await mountWithV1(renameSet.state());
        const refused = await install(makeC({ manifest: vendorBody('2.0.0', renameSet.upgrade) }));
        const stale = refused.payload.error.details.findingSet;
        // A different upgrade: the set is renamed to another name.
        const res = await install(makeC({ manifest: vendorBody('2.0.1', { ...V1, set: 'acme_sales_agent' }), confirmAccessUpgrade: stale }));
        expect(res.status).toBe(409);
        expect(res.payload.error.details.findingSet).not.toBe(stale);
        expect(res.payload.error.details.findings[0].candidates).toEqual([{ name: 'acme_sales_agent', positions: [V1.position] }]);
        expect(register).not.toHaveBeenCalled();
    });
});

describe('[ADR-0126 §6 wall 3] what the door refuses on, and what it does not', () => {
    it('a finding that predates the upgrade does not block it: only what the upgrade creates is refused', async () => {
        // A switch-off whose name nothing ships any more, left by some other
        // package long ago: the boot report raises it; this upgrade did not make it.
        const state: AccessState = {
            ledger: [{ id: 'old', metadata_type: 'permission', name: 'gone_set', package_id: 'com.other.pkg', active: false }],
            customerSets: [],
        };
        const { install, register } = await mountWithV1(state);
        const res = await install(makeC({ manifest: vendorBody('2.0.0', V1) }));
        expect(res.status).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
    });

    it('a check that could not read refuses 503 and writes nothing — an unread store is never "no finding"', async () => {
        const state = { ...TYPES[0].state(), failLedger: false };
        const { install, register } = await mountWithV1(state);
        state.failLedger = true;
        const res = await install(makeC({ manifest: vendorBody('2.0.0', V1) }));
        expect(res.status).toBe(503);
        expect(res.payload.error.code).toBe('SERVICE_UNAVAILABLE');
        expect(res.payload.error.details.reading).toBe('sys_metadata_activation');
        expect(register).not.toHaveBeenCalled();
        expect(ledgerVersion()).toBe('1.0.0');
    });

    it('a composition with no access check installs the upgrade and says no check ran', async () => {
        const { install, register, logger } = await mountWithV1(TYPES[0].state(), { withCheck: false });
        const res = await install(makeC({ manifest: vendorBody('2.0.0', TYPES[0].upgrade) }));
        expect(res.status).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
        expect(logger.warn.mock.calls.some(([m]: any[]) => String(m).includes('no access upgrade check ran'))).toBe(true);
    });
});

/**
 * [ADR-0168 D2, D4] The door lists the customer's access adjustments the
 * upgrade meets — what the plan lists, from the real check — every standing
 * one, the fail-open classes first. Here version 1 already held the app value
 * the customer's adjustment is wider than, so it is unchanged by the upgrade:
 * listed, never asked, and not part of the finding set's token (the gate on a
 * changed one is the next describe).
 */
describe('[ADR-0168 D2] install-local lists the access adjustments an upgrade meets', () => {
    /** Version 1 with acme_deal readable by everyone; version 2 tightens it and adds a set to the position. */
    const withAccess = (body: Row, sharingModel: string, addedSet?: string): Row => ({
        ...body,
        objects: (body.objects as Row[]).map((o) => ({ ...o, sharingModel })),
        ...(addedSet ? {
            permissions: [...(body.permissions as Row[]), { name: addedSet, label: 'Quote user', objects: { acme_deal: { allowRead: true } } }],
            positions: (body.positions as Row[]).map((p) => ({ ...p, permissionSets: [...(p.permissionSets as string[]), addedSet] })),
        } : {}),
    });
    const pair = {
        // S8: the customer opened the deal wider than version 2's `private`.
        objectExtensions: [{ extend: 'acme_deal', sharingModel: 'public_read' }],
        // S9-shaped: the customer took the sales set off the lead position.
        positionExtensions: [{ extend: V1.position, removeSets: [V1.set] }],
    };
    const v2 = () => withAccess(vendorBody('2.0.0', V1), 'private', 'acme_quote_user');
    const classes = (list: Row[]) => list.map((f) => [f.class, f.type, f.name, f.cell ?? f.set]);
    const EXPECTED = [
        ['in_force_wider_than_app', 'object_extension', 'acme_deal', 'sharingModel'],
        ['in_force_narrower_than_app', 'position_extension', V1.position, `removeSets.${V1.set}`],
        ['vendor_added_set', 'position_extension', V1.position, 'acme_quote_user'],
    ];

    async function mountV1(state: AccessState) {
        const h = await mountWithV1(state);
        // Version 1 as the ledger holds it, with its sharing model.
        const entry = new LocalManifestSource(dir).read(VENDOR).entry!;
        new LocalManifestSource(dir).write({ ...entry, manifest: withAccess(entry.manifest, 'private') });
        return h;
    }

    it('a clean upgrade installs, and its answer lists every standing adjustment, the fail-open ones first', async () => {
        const { install, register } = await mountV1({ ledger: [], customerSets: [], pair });
        const res = await install(makeC({ manifest: v2() }));
        expect(res.status).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
        const listed = res.payload.data.accessAdjustments as Row[];
        expect(classes(listed)).toEqual(EXPECTED);
        expect(listed.map((f) => f.requiresAcknowledgement)).toEqual([true, false, false]);
        expect(listed.map((f) => (f.acknowledgement as Row | undefined)?.required)).toEqual([false, undefined, undefined]);
        expect(listed[0]).toMatchObject({ appValue: 'private', value: 'public_read' });
        expect(listed[0]).not.toHaveProperty('appValueBefore');
        expect(listed[0].describe).toContain('is still in force and is wider than the app\'s');
        expect(listed[2].describe).toContain('adds the permission set acme_quote_user');
    });

    it('a refusal lists them in details.adjustments, beside the findings, and the unchanged ones are not part of its token', async () => {
        const capability = TYPES[3];
        const upgrade = withAccess(vendorBody('2.0.0', capability.upgrade), 'private', 'acme_quote_user');
        const without = await mountV1(capability.state());
        const plain = await without.install(makeC({ manifest: upgrade }));
        rmSync(dir, { recursive: true, force: true });
        dir = mkdtempSync(join(tmpdir(), 'mil-access-'));
        const { install, register } = await mountV1({ ...capability.state(), pair });
        const res = await install(makeC({ manifest: upgrade }));
        expect(res.status).toBe(409);
        expect(res.payload.error.details.findings).toHaveLength(1);
        expect(classes(res.payload.error.details.adjustments)).toEqual(EXPECTED);
        expect(res.payload.error.message).toContain('3 access adjustment(s) made in this system stand beside the upgrade');
        expect(res.payload.error.message).toContain('None of them is part of this confirmation.');
        expect(res.payload.error.message).toContain(
            "Unchanged from the installed version, so needing no acknowledgement: object_extension 'acme_deal', sharingModel.");
        expect(res.payload.error.details.findingSet).toBe(plain.payload.error.details.findingSet);
        expect(plain.payload.error.details).not.toHaveProperty('adjustments');
        expect(register).not.toHaveBeenCalled();

        const confirmed = await install(makeC({ manifest: upgrade, confirmAccessUpgrade: res.payload.error.details.findingSet }));
        expect(confirmed.status).toBe(200);
        expect(classes(confirmed.payload.data.accessAdjustments)).toEqual(EXPECTED);
    });

    it('an app with no adjustment adds no key to the answer', async () => {
        const { install } = await mountV1({ ledger: [], customerSets: [] });
        const res = await install(makeC({ manifest: v2() }));
        expect(res.status).toBe(200);
        expect(res.payload.data).not.toHaveProperty('accessAdjustments');
    });

    /**
     * [ruling 7877990623, S32 = B] The door records the plan's
     * `vendor_added_set` findings in the package's ledger entry, and serves
     * them read-only to the boot's access upgrade report under the name that
     * report asks for (plugin-security's `ACCESS_UPGRADE_RECORD_SERVICE`; the
     * replay itself is pinned in `access-upgrade-report.test.ts` and, wired, in
     * `access-upgrade-report.wiring.test.ts`).
     */
    type UpgradeRecord = { vendorAddedSets(id: string): Array<{ position: string; set: string }> | undefined };
    async function recordService(plugin: MarketplaceInstallLocalPlugin): Promise<UpgradeRecord> {
        const registered: Record<string, unknown> = {};
        await plugin.init({
            registerService: (name: string, service: unknown) => { registered[name] = service; },
            getService: (name: string) => { throw new Error(`no ${name}`); },
            logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        } as any);
        expect(plugin.providesServices).toContain('marketplace.accessUpgradeRecord');
        return registered['marketplace.accessUpgradeRecord'] as UpgradeRecord;
    }
    const recorded = () => new LocalManifestSource(dir).read(VENDOR).entry?.accessUpgradeVendorAddedSets;
    /** Deep-frozen, so a write to a stored adjustment row would throw; the bytes are compared too. */
    const frozen = <T>(value: T): T => {
        if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
        return value;
    };

    it('S32: the upgrade records the plan\'s information line in the ledger entry, and the record answers it; the rows stay byte-identical', async () => {
        const frozenPair = frozen(structuredClone(pair));
        const rowsBefore = JSON.stringify(frozenPair);
        const { install, plugin } = await mountV1({ ledger: [], customerSets: [], pair: frozenPair });
        expect(recorded()).toBeUndefined(); // a fresh install has no previous version, so no such line
        const res = await install(makeC({ manifest: v2() }));
        expect(res.status).toBe(200);
        const listed = (res.payload.data.accessAdjustments as Row[]).filter((f) => f.class === 'vendor_added_set');
        expect(recorded()).toEqual(listed.map((f) => ({ position: f.name, set: f.set })));
        expect(recorded()).toEqual([{ position: V1.position, set: 'acme_quote_user' }]);
        const record = await recordService(plugin);
        expect(record.vendorAddedSets(VENDOR)).toEqual([{ position: V1.position, set: 'acme_quote_user' }]);
        // An app the door never installed (loaded from code) has no record.
        expect(record.vendorAddedSets('com.acme.from_code')).toBeUndefined();
        expect(JSON.stringify(frozenPair)).toBe(rowsBefore);
    });

    /**
     * The cells an upgrade left as they were, with nothing owed on them before
     * it (`marketplace-install-local-adjustment-record.ts`): Setup's upgrade
     * notices leave them out.
     */
    it('records the settled cells the upgrade left as they were; a change not dealt with stays out of the record across later upgrades', async () => {
        const settled = () => new LocalManifestSource(dir).read(VENDOR).entry?.accessUpgradeUnchangedAdjustments;
        const rows = {
            // Written under 1.0.0. Version 2 tightens the deal under it; the customer's own set stays as it was.
            objectExtensions: [{ extend: 'acme_deal', sharingModel: 'public_read_write', basedOn: '1.0.0' }],
            positionExtensions: [{ extend: V1.position, addSets: [{ name: 'own_set' }], basedOn: '1.0.0' }],
            // Records no version: never settled.
            permissionExtensions: [{ extend: V1.set, package: VENDOR, systemPermissions: { add: ['own_capability'] } }],
        };
        const { install, plugin } = await mountWithV1({ ledger: [], customerSets: [], pair: rows });
        const entry = new LocalManifestSource(dir).read(VENDOR).entry!;
        new LocalManifestSource(dir).write({ ...entry, manifest: withAccess(entry.manifest, 'public_read') });
        expect(settled()).toBeUndefined();

        const first = await install(makeC({ manifest: v2() }));
        expect(first.status).toBe(409); // the deal is the one change
        const ok = await install(makeC({ manifest: v2(), confirmAccessUpgrade: first.payload.error.details.findingSet }));
        expect(ok.status).toBe(200);
        const ownSet = { type: 'position_extension', name: V1.position, cell: 'addSets.own_set', basedOn: '1.0.0' };
        expect(settled()).toEqual([ownSet]);

        // Version 3 changes nothing. The deal is unchanged by it, but version 2's change is still owed a notice.
        expect((await install(makeC({ manifest: { ...v2(), version: '3.0.0' } }))).status).toBe(200);
        expect(settled()).toEqual([ownSet]);
        const record = await recordService(plugin) as unknown as { unchangedAdjustments(id: string): unknown };
        expect(record.unchangedAdjustments(VENDOR)).toEqual([ownSet]);
        expect(record.unchangedAdjustments('com.acme.from_code')).toBeUndefined();

        // Kept under 3.0.0, the deal is settled: the next upgrade that leaves it records it.
        rows.objectExtensions[0].basedOn = '3.0.0';
        expect((await install(makeC({ manifest: { ...v2(), version: '4.0.0' } }))).status).toBe(200);
        expect(settled()).toHaveLength(2);
        expect(settled()).toEqual(expect.arrayContaining([
            ownSet, { type: 'object_extension', name: 'acme_deal', cell: 'sharingModel', basedOn: '3.0.0' },
        ]));
    });

    it('S32: the next upgrade replaces the line — with its own sets, or with none', async () => {
        const { install, plugin } = await mountV1({ ledger: [], customerSets: [], pair });
        expect((await install(makeC({ manifest: v2() }))).status).toBe(200);
        expect(recorded()).toEqual([{ position: V1.position, set: 'acme_quote_user' }]);

        const v3 = withAccess({ ...v2(), version: '3.0.0' }, 'private', 'acme_export_user');
        expect((await install(makeC({ manifest: v3 }))).status).toBe(200);
        expect(recorded()).toEqual([{ position: V1.position, set: 'acme_export_user' }]);

        expect((await install(makeC({ manifest: { ...v3, version: '3.1.0' } }))).status).toBe(200);
        expect(recorded()).toBeUndefined();
        expect((await recordService(plugin)).vendorAddedSets(VENDOR)).toEqual([]);
    });
});

/**
 * [ruling 7882563871, option A 「全部列出,只确认有变化的」] The door lists every
 * standing adjustment, and asks an acknowledgement only for a fail-open one
 * (`orphan_tightening_lost`, `in_force_wider_than_app`) this upgrade CHANGES
 * against the installed version (the ledger entry): new at its cell, or with
 * another class or app value. That subset is a finding: it refuses the upgrade
 * `409 ACCESS_UPGRADE_CONFIRMATION_REQUIRED` and is in the finding set's token.
 * The real check, through the door's real refusal.
 */
describe('[ADR-0168 D2] install-local asks an acknowledgement only for the fail-open adjustments the upgrade changes', () => {
    const withModel = (body: Row, sharingModel: string): Row => ({
        ...body, objects: (body.objects as Row[]).map((o) => ({ ...o, sharingModel })),
    });
    /** Mount with version 1 installed, and the ledger's version 1 given `sharingModel`. */
    async function mountV1(state: AccessState, sharingModel = 'private') {
        const h = await mountWithV1(state);
        const entry = new LocalManifestSource(dir).read(VENDOR).entry!;
        new LocalManifestSource(dir).write({ ...entry, manifest: withModel(entry.manifest, sharingModel) });
        return h;
    }
    const asked = (res: any): Row[] => (res.payload.error.details.findings as Row[]).filter((f) => f.kind === 'access-adjustment');
    const ident = (f: Row) => [f.class, f.type, f.name, f.cell ?? null];
    const ledgerEntry = () => new LocalManifestSource(dir).read(VENDOR).entry;
    // Shipped by no version: the customer's removal of it is a tightening a rename left behind, before and after.
    const RETIRED = { extend: V1.position, removeSets: ['acme_retired_set'] };

    it('a NEW orphan_tightening_lost needs the acknowledgement: refused 409 naming it; its token installs', async () => {
        // Version 2 renames the position the customer took the sales set off.
        const state: AccessState = { ledger: [], customerSets: [], pair: { positionExtensions: [{ extend: V1.position, removeSets: [V1.set] }] } };
        const { install, register } = await mountV1(state);
        const v2 = withModel(vendorBody('2.0.0', V1), 'private');
        v2.positions = [{ name: 'acme_team_lead', label: 'Team lead', renamedFrom: [V1.position], permissionSets: [V1.set] }];
        const res = await install(makeC({ manifest: v2 }));
        expect(res.status).toBe(409);
        expect(res.payload.error.code).toBe('ACCESS_UPGRADE_CONFIRMATION_REQUIRED');
        expect(asked(res).map(ident)).toEqual([['orphan_tightening_lost', 'position_extension', V1.position, null]]);
        expect(asked(res)[0]).toMatchObject({ renamedTo: 'acme_team_lead', acknowledgement: { required: true } });
        expect(asked(res)[0].describe).toMatch(/needs your acknowledgement of it\.$/);
        expect(res.payload.error.details.findings).toHaveLength(1); // nothing else: the subset alone refuses
        expect(res.payload.error.message).toContain(String(asked(res)[0].describe));
        expect(res.payload.error.message).toContain('1 of them this upgrade changes compared with the installed version');
        expect(register).not.toHaveBeenCalled();
        expect(ledgerEntry()?.version).toBe('1.0.0');

        const findingSet = res.payload.error.details.findingSet;
        const ok = await install(makeC({ manifest: v2, confirmAccessUpgrade: findingSet }));
        expect(ok.status).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
        expect(ledgerEntry()?.accessUpgradeConfirmation).toMatchObject({ findingSet, confirmedBy: INSTALLER });
        expect((ok.payload.data.accessAdjustments as Row[]).map(ident)).toEqual(asked(res).map(ident));
    });

    it('an UNCHANGED orphan_tightening_lost needs none: it stays listed, and the upgrade installs with no acknowledgement', async () => {
        const state: AccessState = { ledger: [], customerSets: [], pair: { positionExtensions: [RETIRED] } };
        const { install, register } = await mountV1(state);
        const res = await install(makeC({ manifest: withModel(vendorBody('2.0.0', V1), 'private') }));
        expect(res.status).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
        const listed = res.payload.data.accessAdjustments as Row[];
        expect(listed.map(ident)).toEqual([['orphan_tightening_lost', 'position_extension', V1.position, 'removeSets.acme_retired_set']]);
        expect(listed[0].acknowledgement).toEqual({
            required: false,
            key: 'messages.securityAccessUpgradeAdjustmentAcknowledgeUnchanged',
            describe: 'It is unchanged from the installed version, so it needs no acknowledgement.',
        });
        expect(ledgerEntry()?.accessUpgradeConfirmation).toBeUndefined();
    });

    it('a CHANGED in_force_wider_than_app needs it — the app value moved under it; the refusal names the unchanged one as needing none', async () => {
        // Version 1 shares the deal public_read, version 2 private; the customer's public_read_write is wider than both.
        const state: AccessState = {
            ledger: [], customerSets: [],
            pair: { objectExtensions: [{ extend: 'acme_deal', sharingModel: 'public_read_write' }], positionExtensions: [RETIRED] },
        };
        const { install, register } = await mountV1(state, 'public_read');
        const res = await install(makeC({ manifest: withModel(vendorBody('2.0.0', V1), 'private') }));
        expect(res.status).toBe(409);
        expect(asked(res).map(ident)).toEqual([['in_force_wider_than_app', 'object_extension', 'acme_deal', 'sharingModel']]);
        expect(asked(res)[0]).toMatchObject({ value: 'public_read_write', appValue: 'private', appValueBefore: 'public_read' });
        const listed = res.payload.error.details.adjustments as Row[];
        expect(listed.map((f) => [...ident(f), (f.acknowledgement as Row).required])).toEqual([
            ['orphan_tightening_lost', 'position_extension', V1.position, 'removeSets.acme_retired_set', false],
            ['in_force_wider_than_app', 'object_extension', 'acme_deal', 'sharingModel', true],
        ]);
        expect(res.payload.error.message).toContain(
            `Unchanged from the installed version, so needing no acknowledgement: position_extension '${V1.position}', removeSets.acme_retired_set.`);
        expect(register).not.toHaveBeenCalled();
    });

    it('a stale acknowledgement is refused once the subset changes, and the fresh token installs', async () => {
        const state: AccessState = { ledger: [], customerSets: [], pair: { objectExtensions: [{ extend: 'acme_deal', sharingModel: 'public_read_write' }] } };
        const { install, register } = await mountV1(state, 'public_read');
        const v2 = withModel(vendorBody('2.0.0', V1), 'private');
        const first = await install(makeC({ manifest: v2 }));
        expect(first.status).toBe(409);
        const stale = first.payload.error.details.findingSet;
        // The customer's adjustment changes after the token was issued: the same upgrade asks about another value.
        state.pair!.objectExtensions![0].sharingModel = 'public_read';
        const again = await install(makeC({ manifest: v2, confirmAccessUpgrade: stale }));
        expect(again.status).toBe(409);
        expect(again.payload.error.details.findingSet).not.toBe(stale);
        expect(asked(again).map((f) => [f.class, f.value])).toEqual([['in_force_wider_than_app', 'public_read']]);
        expect(again.payload.error.message).toContain('does not confirm these findings');
        expect(register).not.toHaveBeenCalled();

        const ok = await install(makeC({ manifest: v2, confirmAccessUpgrade: again.payload.error.details.findingSet }));
        expect(ok.status).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
    });

    it('an upgrade whose subset is empty installs with no acknowledgement — a new information line and an unchanged wider value are listed only', async () => {
        const state: AccessState = {
            ledger: [], customerSets: [],
            pair: { objectExtensions: [{ extend: 'acme_deal', sharingModel: 'public_read' }], positionExtensions: [{ extend: V1.position, removeSets: [V1.set] }] },
        };
        const { install, register } = await mountV1(state, 'private');
        const v2 = withModel(vendorBody('2.0.0', V1), 'private');
        v2.permissions = [...(v2.permissions as Row[]), { name: 'acme_quote_user', label: 'Quote user', objects: { acme_deal: { allowRead: true } } }];
        v2.positions = [{ name: V1.position, label: 'Lead', permissionSets: [V1.set, 'acme_quote_user'] }];
        const res = await install(makeC({ manifest: v2 }));
        expect(res.status).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
        const listed = res.payload.data.accessAdjustments as Row[];
        expect(listed.map((f) => [f.class, (f.acknowledgement as Row | undefined)?.required])).toEqual([
            ['in_force_wider_than_app', false],
            ['in_force_narrower_than_app', undefined],
            ['vendor_added_set', undefined],
        ]);
        expect(ledgerEntry()?.accessUpgradeConfirmation).toBeUndefined();
    });
});

/**
 * [M1, contract review 7888817074] A multi-package artifact through the door:
 * a changed fail-open adjustment in another member's pair is asked like the
 * artifact id's own, and the S32 record of a member's position resolves to the
 * artifact's ledger entry, so the boot report does not read the member as
 * loaded from code.
 */
describe('[ADR-0168 D2] install-local reads every member\'s pair of a multi-package artifact', () => {
    const MEMBER = 'com.acme.helper';
    const memberBody = (version: string, sharingModel: string, positionSets: string[] = ['helper_user']): Row => ({
        id: MEMBER, namespace: 'helper', version, type: 'app', name: 'Helper',
        objects: [{ name: 'helper_note', label: 'Note', sharingModel, fields: { title: { type: 'text' } } }],
        permissions: [
            { name: 'helper_user', label: 'Helper user', objects: { helper_note: { allowRead: true } } },
            ...(positionSets.includes('helper_editor') ? [{ name: 'helper_editor', label: 'Helper editor', objects: { helper_note: { allowRead: true, allowEdit: true } } }] : []),
        ],
        positions: [{ name: 'helper_lead', label: 'Helper lead', permissionSets: positionSets }],
    });
    const bundle = (version: string, member: Row): Row => {
        const vendor = { ...vendorBody(version, V1), type: 'app', name: 'Acme', sharingRules: [] };
        return { ...vendor, packages: [{ manifest: vendor }, { manifest: member }] };
    };
    const memberPair = {
        member: MEMBER,
        objectExtensions: [{ extend: 'helper_note', sharingModel: 'public_read_write' }],
        positionExtensions: [{ extend: 'helper_lead', removeSets: ['helper_retired'] }],
    };
    const ident = (f: Row) => [f.class, f.type, f.package, f.name, f.cell ?? f.set ?? null];

    it('a member\'s CHANGED wider adjustment refuses the upgrade 409 naming it; its token installs', async () => {
        const v1 = bundle('1.0.0', memberBody('1.0.0', 'public_read'));
        const { install, register } = await mountWithV1({ ledger: [], customerSets: [], memberPair }, { installed: v1 });
        const v2 = bundle('2.0.0', memberBody('2.0.0', 'private'));
        const res = await install(makeC({ manifest: v2 }));
        expect(res.status, JSON.stringify(res.payload).slice(0, 800)).toBe(409);
        const asked = (res.payload.error.details.findings as Row[]).filter((f) => f.kind === 'access-adjustment');
        expect(asked.map(ident)).toEqual([['in_force_wider_than_app', 'object_extension', MEMBER, 'helper_note', 'sharingModel']]);
        expect(register).not.toHaveBeenCalled();
        const ok = await install(makeC({ manifest: v2, confirmAccessUpgrade: res.payload.error.details.findingSet }));
        expect(ok.status).toBe(200);
    });

    it('CONTROL: the member\'s app value unchanged installs with no acknowledgement, the adjustment listed and recorded as the member\'s', async () => {
        const v1 = bundle('1.0.0', memberBody('1.0.0', 'public_read'));
        const stamped = { ...memberPair, objectExtensions: [{ ...memberPair.objectExtensions[0], basedOn: '1.0.0' }] };
        const { install, register } = await mountWithV1({ ledger: [], customerSets: [], memberPair: stamped }, { installed: v1 });
        const res = await install(makeC({ manifest: bundle('2.0.0', memberBody('2.0.0', 'public_read')) }));
        expect(res.status, JSON.stringify(res.payload).slice(0, 800)).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
        const listed = res.payload.data.accessAdjustments as Row[];
        expect(listed.map((f) => [...ident(f), (f.acknowledgement as Row | undefined)?.required ?? null])).toEqual([
            ['orphan_tightening_lost', 'position_extension', MEMBER, 'helper_lead', 'removeSets.helper_retired', false],
            ['in_force_wider_than_app', 'object_extension', MEMBER, 'helper_note', 'sharingModel', false],
        ]);
        // The tightening left on a retired name is never recorded.
        expect(new LocalManifestSource(dir).read(VENDOR).entry?.accessUpgradeUnchangedAdjustments).toEqual([
            { type: 'object_extension', name: 'helper_note', cell: 'sharingModel', basedOn: '1.0.0', package: MEMBER },
        ]);
    });

    // [M3, contract review 7890281103] One package, one install unit: an artifact that delivers a package
    // another install holds is refused before any write, so no package has two installed bodies.
    const SUITE = 'com.acme.suite';
    const suite = (member: Row): Row => ({ id: SUITE, namespace: 'suite', version: '1.0.0', type: 'app', name: 'Suite', packages: [{ manifest: member }] });

    it('[M3] a new artifact delivering a package installed on its own id is refused 409 MANIFEST_CONFLICT before any write, naming both', async () => {
        const { install, register, check } = await mountWithV1({ ledger: [], customerSets: [], memberPair }, { installed: memberBody('1.0.0', 'public_read') });
        const res = await install(makeC({ manifest: suite(memberBody('2.0.0', 'private')) }));
        expect(res.status).toBe(409);
        expect(res.payload.error.code).toBe('MANIFEST_CONFLICT');
        expect(res.payload.error.message).toBe(`Package '${SUITE}' cannot be installed: it delivers '${MEMBER}', which the install of `
            + `'${MEMBER}' holds. A package is held by one install at a time. Install it through the install that holds it, `
            + 'or uninstall that one first. Nothing was installed or written.');
        expect(res.payload.error.details).toEqual({ manifestId: SUITE, heldElsewhere: [{ package: MEMBER, kind: 'install', install: MEMBER, heldBy: `the install of '${MEMBER}'` }] });
        expect(check).not.toHaveBeenCalled();
        expect(register).not.toHaveBeenCalled();
        expect(new LocalManifestSource(dir).read(SUITE).entry).toBeNull();
    });

    it('[M3] a package a bundle carries, installed again on its own id, is refused naming the bundle\'s install', async () => {
        const v1 = bundle('1.0.0', memberBody('1.0.0', 'public_read'));
        const { install, register } = await mountWithV1({ ledger: [], customerSets: [], memberPair }, { installed: v1 });
        const res = await install(makeC({ manifest: memberBody('2.0.0', 'private') }));
        expect(res.status).toBe(409);
        expect(res.payload.error.code).toBe('MANIFEST_CONFLICT');
        expect(res.payload.error.details.heldElsewhere).toEqual([{ package: MEMBER, kind: 'install', install: VENDOR, heldBy: `the install of '${VENDOR}'` }]);
        expect(register).not.toHaveBeenCalled();
        expect(new LocalManifestSource(dir).read(MEMBER).entry).toBeNull();
    });

    it('[M3] CONTROL: a new artifact delivering no package another install holds installs', async () => {
        const { install, register } = await mountWithV1({ ledger: [], customerSets: [] }, { installed: memberBody('1.0.0', 'public_read') });
        const other = { ...memberBody('1.0.0', 'public_read'), id: 'com.acme.other', namespace: 'other', objects: [], permissions: [], positions: [] };
        const res = await install(makeC({ manifest: suite(other) }));
        expect(res.status, JSON.stringify(res.payload).slice(0, 800)).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
    });

    // [N16, contract review 7896477984] Every holder kind has its own pin and its own remedy.
    const tail = 'Nothing was installed or written.';
    const lone = (id: string): Row => ({ ...memberBody('1.0.0', 'public_read'), id, namespace: id.split('.').pop(), objects: [], permissions: [], positions: [] });

    it('[N16] a refused artifact is refused the same under dryRun: true, and nothing is written', async () => {
        const { install, register, check } = await mountWithV1({ ledger: [], customerSets: [], memberPair }, { installed: memberBody('1.0.0', 'public_read') });
        const res = await install(makeC({ manifest: suite(memberBody('2.0.0', 'private')), dryRun: true }));
        expect(res.status).toBe(409);
        expect(res.payload.error.code).toBe('MANIFEST_CONFLICT');
        expect(res.payload.error.details.heldElsewhere.map((h: Row) => h.kind)).toEqual(['install']);
        expect(check).not.toHaveBeenCalled();
        expect(register).not.toHaveBeenCalled();
        expect(new LocalManifestSource(dir).read(SUITE).entry).toBeNull();
    });

    it('[N16] a package this runtime\'s local code holds is refused naming local code, with its own remedy', async () => {
        const LOCAL = 'com.acme.local';
        const { install, register } = await mountWithV1({ ledger: [], customerSets: [] }, { registered: [{ manifest: { id: LOCAL } }] });
        const res = await install(makeC({ manifest: suite(lone(LOCAL)) }));
        expect(res.status).toBe(409);
        expect(res.payload.error.details.heldElsewhere).toEqual([{ package: LOCAL, kind: 'local-code', heldBy: "this runtime's local code" }]);
        expect(res.payload.error.message).toBe(`Package '${SUITE}' cannot be installed: it delivers '${LOCAL}', which this runtime's local code `
            + `holds. A package is held by one install at a time. Remove it from this runtime's configuration first; a package the `
            + `platform itself registers cannot be delivered by an install. ${tail}`);
        expect(register).not.toHaveBeenCalled();
    });

    it('[N16] a registered package no install record accounts for is refused as unrecorded, with the restart remedy', async () => {
        const ORPHAN = 'com.acme.orphan';
        const registered: Row[] = [];
        const { install, register } = await mountWithV1({ ledger: [], customerSets: [] }, { registered });
        registered.push({ manifest: { id: ORPHAN } });
        const res = await install(makeC({ manifest: suite(lone(ORPHAN)) }));
        expect(res.status).toBe(409);
        expect(res.payload.error.details.heldElsewhere).toEqual([{ package: ORPHAN, kind: 'unrecorded', heldBy: 'an earlier install whose record this runtime no longer holds' }]);
        expect(res.payload.error.message.endsWith('Restart this runtime (this door then registers again only what its install records hold), then install again. '
            + tail)).toBe(true);
        expect(register).not.toHaveBeenCalled();
    });

    it('[S5, M4] the same artifact\'s own leftover (registered by it, its record lost) is its own unit, and its re-delivery runs both upgrade gates; another artifact is still refused', async () => {
        const PART = 'com.acme.part';
        const registered: Row[] = [];
        const { install, register, check } = await mountWithV1({ ledger: [], customerSets: [] }, { registered });
        const first = await install(makeC({ manifest: suite(lone(PART)) }));
        expect(first.status, JSON.stringify(first.payload).slice(0, 800)).toBe(200);
        // The real registry holds one row per `packages[]` entry and none under a composed artifact's own id
        // (`@objectstack/objectql` plugin.ts): only the part is registered.
        registered.push({ manifest: { id: PART } });
        const ledger = new LocalManifestSource(dir);
        unlinkSync(join(ledger.dir, ledger.fileNameOf(SUITE)));
        register.mockClear();
        check.mockClear();
        const again = await install(makeC({ manifest: suite(lone(PART)) }));
        // Not refused as held elsewhere: the access check runs, and the schema gate, with no installed body for
        // the suite, asks its `installed_record_missing` finding before any write.
        expect(again.status, JSON.stringify(again.payload).slice(0, 800)).toBe(409);
        expect(again.payload.error.code).toBe('SCHEMA_UPGRADE_CONFIRMATION_REQUIRED');
        expect(again.payload.error.details.findings.map((f: Row) => f.kind)).toEqual(['installed_record_missing']);
        expect(check).toHaveBeenCalledTimes(1);
        expect(register).not.toHaveBeenCalled();
        const confirmed = await install(makeC({ manifest: suite(lone(PART)), confirmSchemaUpgrade: again.payload.error.details.findingSet }));
        expect(confirmed.status, JSON.stringify(confirmed.payload).slice(0, 800)).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
        expect(ledger.read(SUITE).entry?.schemaUpgradeConfirmation?.findingSet).toBe(again.payload.error.details.findingSet);
        // CONTROL: the leftover is not another artifact's to take.
        const other = { id: 'com.acme.other', namespace: 'other', version: '1.0.0', type: 'app', name: 'Other', packages: [{ manifest: lone(PART) }] };
        unlinkSync(join(ledger.dir, ledger.fileNameOf(SUITE)));
        const refused = await install(makeC({ manifest: other }));
        expect(refused.status).toBe(409);
        expect(refused.payload.error.details.heldElsewhere.map((h: Row) => [h.package, h.kind])).toEqual([[PART, 'unrecorded']]);
    });

    // [S4, ruling 7897899114 「列为已知限制」] A runtime from before this change: the bundle VENDOR carries
    // MEMBER, and MEMBER is also installed on its own id. The way out is to remove the standalone install.
    const doubleHeld = async () => {
        const v1 = bundle('1.0.0', memberBody('1.0.0', 'public_read'));
        const mounted = await mountWithV1({ ledger: [], customerSets: [], memberPair }, { installed: v1 });
        const ledger = new LocalManifestSource(dir);
        writeFileSync(join(ledger.dir, ledger.fileNameOf(MEMBER)), JSON.stringify({
            packageId: MEMBER, versionId: 'v1', manifestId: MEMBER, version: '1.0.0',
            manifest: memberBody('1.0.0', 'public_read'), installedAt: '2026-01-01T00:00:00.000Z', installedBy: null,
        }));
        expect(ledger.read(MEMBER).entry?.manifestId).toBe(MEMBER);
        return mounted;
    };
    const consequences = `That uninstall is refused, naming what blocks it, while a customization package of '${MEMBER}' `
        + 'is installed, another package extends its objects, or an active validation rule of another package reads a field it '
        + 'adds. A customization package must be deleted first, and the customizations made in it are lost. If the package that '
        + `extends the objects belongs to the install of '${VENDOR}', uninstall that whole install first, and install it again `
        + `afterwards. The uninstall also withdraws '${MEMBER}' from the `
        + `running runtime and revokes the grants that name its permission sets; '${MEMBER}' is served again once the install `
        + `that still holds it is upgraded or the runtime restarts, and those grants must be made again. ${tail}`;

    it('[S4] the carrying artifact\'s upgrade is refused, naming the standalone install as the one to remove', async () => {
        const { install, register } = await doubleHeld();
        const res = await install(makeC({ manifest: bundle('2.0.0', memberBody('2.0.0', 'public_read')) }));
        expect(res.status, JSON.stringify(res.payload).slice(0, 800)).toBe(409);
        expect(res.payload.error.details.heldElsewhere).toEqual([
            { package: MEMBER, kind: 'install', install: MEMBER, alsoHeldBy: VENDOR, heldBy: `the install of '${MEMBER}'` },
        ]);
        expect(res.payload.error.message).not.toContain('Install it through the install that holds it');
        expect(res.payload.error.message.endsWith(`'${MEMBER}' is already held by two installs here, '${MEMBER}' and '${VENDOR}', `
            + 'so neither can be upgraded with a version that still delivers it. The way out is to uninstall the standalone '
            + `install of '${MEMBER}', then install this artifact again. ${consequences}`)).toBe(true);
        expect(register).not.toHaveBeenCalled();
    });

    it('[S4] the standalone install\'s own upgrade is refused, saying to remove it and upgrade through the carrier', async () => {
        const { install, register } = await doubleHeld();
        const res = await install(makeC({ manifest: memberBody('2.0.0', 'public_read') }));
        expect(res.status, JSON.stringify(res.payload).slice(0, 800)).toBe(409);
        expect(res.payload.error.details.heldElsewhere).toEqual([
            { package: MEMBER, kind: 'install', install: VENDOR, alsoHeldBy: MEMBER, heldBy: `the install of '${VENDOR}'` },
        ]);
        expect(res.payload.error.message.endsWith(`'${MEMBER}' is already held by two installs here, '${VENDOR}' and '${MEMBER}', `
            + 'so neither can be upgraded with a version that still delivers it. The way out is to uninstall this standalone '
            + `install of '${MEMBER}' and upgrade '${MEMBER}' through the install of '${VENDOR}' from then on: installing `
            + `'${MEMBER}' on its own again is refused while that install delivers it. ${consequences}`)).toBe(true);
        expect(register).not.toHaveBeenCalled();
    });

    it('[N17] a package whose install record file cannot be read is refused naming that file', async () => {
        const { install, register } = await mountWithV1({ ledger: [], customerSets: [] });
        const ledger = new LocalManifestSource(dir);
        const file = ledger.fileNameOf(MEMBER);
        writeFileSync(join(ledger.dir, file), '{ not json');
        const res = await install(makeC({ manifest: suite(memberBody('1.0.0', 'public_read')) }));
        expect(res.status).toBe(409);
        expect(res.payload.error.details.heldElsewhere).toEqual([{ package: MEMBER, kind: 'unreadable', file, heldBy: `an install whose record file '${file}' cannot be read` }]);
        expect(res.payload.error.message.endsWith(`Repair or remove the unreadable install record file first. ${tail}`)).toBe(true);
        expect(register).not.toHaveBeenCalled();
    });

    it('S32: a set the upgrade adds to a member\'s adjusted position is recorded under that member, and its record answers', async () => {
        const v1 = bundle('1.0.0', memberBody('1.0.0', 'public_read'));
        const { install, plugin } = await mountWithV1({ ledger: [], customerSets: [], memberPair }, { installed: v1 });
        const res = await install(makeC({ manifest: bundle('2.0.0', memberBody('2.0.0', 'public_read', ['helper_user', 'helper_editor'])) }));
        expect(res.status, JSON.stringify(res.payload).slice(0, 800)).toBe(200);
        expect(new LocalManifestSource(dir).read(VENDOR).entry?.accessUpgradeVendorAddedSets)
            .toEqual([{ position: 'helper_lead', set: 'helper_editor', package: MEMBER }]);
        const registered: Record<string, any> = {};
        await plugin.init({
            registerService: (name: string, service: unknown) => { registered[name] = service; },
            getService: (name: string) => { throw new Error(`no ${name}`); },
            logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        } as any);
        const record = registered['marketplace.accessUpgradeRecord'];
        expect(record.vendorAddedSets(MEMBER)).toEqual([{ position: 'helper_lead', set: 'helper_editor' }]);
        expect(record.vendorAddedSets(VENDOR)).toEqual([]);
        expect(record.vendorAddedSets('com.acme.from_code')).toBeUndefined();
    });
});

/**
 * [ADR-0168 D4.7] A set whose adjustment stops composing grants nothing. The
 * upgrade that causes it installs (ruling 7882563871 asks no acknowledgement
 * for it) and warns: the set, how many people hold it, and the way back. The
 * holders are the security service's own count, asked as the caller.
 */
describe('[ADR-0168 D4.7] install-local warns when the upgrade leaves an adjusted set granting nothing', () => {
    const RULE = 'access-adjustment-set-grants-nothing';
    /** The customer ticked Delete on the deal, in the app's sales set. */
    const TICKED = { extend: V1.set, package: VENDOR, objects: { acme_deal: { allowDelete: true } } };
    const state = (over: Partial<AccessState> = {}): AccessState => ({ ledger: [], customerSets: [], pair: { permissionExtensions: [TICKED] }, ...over });
    /** The version whose sales set no longer lists the deal. */
    const delisted = (version = '2.0.0', names: Names = V1): Row => {
        const body = vendorBody(version, names);
        return { ...body, permissions: (body.permissions as Row[]).map((p) => ({ ...p, objects: {} })) };
    };
    const usage = (holderCount: number | null) => ({
        describePermissionSetUsage: vi.fn(async (sets: string[], _context?: Row) =>
            sets.map((permissionSet) => ({ permissionSet, positions: [V1.position], holderCount, directHolderCount: 0 }))),
    });
    const warned = (advisories: unknown): Row[] => ((advisories ?? []) as Row[]).filter((a) => a.rule === RULE);

    it('the upgrade installs, and its answer warns with the set, its holders and the way back', async () => {
        const security = usage(12);
        const { install, register, logger } = await mountWithV1(state(), { security });
        const res = await install(makeC({ manifest: delisted() }));
        expect(res.status).toBe(200);
        expect(register).toHaveBeenCalledTimes(1);
        expect(res.payload.data.accessAdjustments).toMatchObject([{ class: 'unreadable', name: V1.set, requiresAcknowledgement: false }]);
        const [advisory, ...rest] = warned(res.payload.data.advisories);
        expect(rest).toEqual([]);
        expect(advisory).toMatchObject({ severity: 'warning', permissionSet: V1.set, label: 'Sales rep', packageId: VENDOR, holderCount: 12 });
        expect(advisory.message).toContain(`'${V1.set}'`);
        expect(advisory.message).toContain('grants nothing now');
        expect(advisory.message).toContain('12 people');
        // The way back first; the schema's own words for why come last.
        expect(advisory.reason).toBeTruthy();
        expect(advisory.message).not.toContain(advisory.reason);
        expect(String(advisory.hint)).toMatch(/Delete this adjustment/);
        expect(String(advisory.hint).endsWith(`Reason: ${advisory.reason}`)).toBe(true);
        // Asked as the person installing, never as the system: the service decides whether they may see the count.
        expect(security.describePermissionSetUsage).toHaveBeenCalledTimes(1);
        const [sets, context] = security.describePermissionSetUsage.mock.calls[0];
        expect(sets).toEqual([V1.set]);
        expect(context).toMatchObject({ userId: INSTALLER });
        expect(context?.isSystem).not.toBe(true);
        expect(logger.warn.mock.calls.some(([m]: any[]) => String(m).includes(V1.set) && String(m).includes('grants nothing now'))).toBe(true);
    });

    it.each([
        ['the service may not tell this caller', () => usage(null)],
        ['the read fails', () => ({ describePermissionSetUsage: vi.fn(async () => { throw new Error('store offline'); }) })],
        ['the service describes no usage', () => ({})],
    ])('holders that were not read are said to be unread, never 0: %s', async (_name, security) => {
        const { install } = await mountWithV1(state(), { security: security() });
        const res = await install(makeC({ manifest: delisted() }));
        expect(res.status).toBe(200);
        const [advisory] = warned(res.payload.data.advisories);
        expect(advisory.holderCount).toBeNull();
        expect(advisory.message).toContain('could not be read');
        expect(advisory.message).not.toMatch(/\b0\b/);
    });

    it('nobody holds it: a read 0 is said as nobody', async () => {
        const { install } = await mountWithV1(state(), { security: usage(0) });
        const [advisory] = warned((await install(makeC({ manifest: delisted() }))).payload.data.advisories);
        expect(advisory.holderCount).toBe(0);
        expect(advisory.message).toContain('Nobody');
    });

    it('stopped for another finding, the refusal says it too, and the confirmed install warns', async () => {
        const { install, register } = await mountWithV1(
            { ...TYPES[3].state(), pair: { permissionExtensions: [TICKED] } }, { security: usage(1) });
        const upgrade = delisted('2.0.0', TYPES[3].upgrade);
        const res = await install(makeC({ manifest: upgrade }));
        expect(res.status).toBe(409);
        expect(register).not.toHaveBeenCalled();
        // Not a finding to acknowledge: the token covers the other one alone.
        expect(res.payload.error.details.findings).toHaveLength(1);
        const [advisory] = warned(res.payload.error.details.advisories);
        expect(advisory).toMatchObject({ permissionSet: V1.set, holderCount: 1 });
        // Nothing was written: what would follow, never what did.
        expect(advisory.message).toContain('would grant nothing');
        expect(advisory.message).toContain('1 person');
        expect(res.payload.error.message).toContain(String(advisory.message));
        const ok = await install(makeC({ manifest: upgrade, confirmAccessUpgrade: res.payload.error.details.findingSet }));
        expect(ok.status).toBe(200);
        expect(warned(ok.payload.data.advisories)).toHaveLength(1);
    });

    it('a set that granted nothing before this upgrade is not this upgrade\'s warning', async () => {
        const { install } = await mountWithV1(state(), { security: usage(12), installed: delisted('1.0.0') });
        const res = await install(makeC({ manifest: delisted() }));
        expect(res.status).toBe(200);
        expect(res.payload.data.accessAdjustments).toMatchObject([{ class: 'unreadable', unchanged: true }]);
        expect(warned(res.payload.data.advisories)).toEqual([]);
        // It stays owed in Upgrade Notices: the record of settled adjustments never holds it.
        expect(new LocalManifestSource(dir).read(VENDOR).entry).not.toHaveProperty('accessUpgradeUnchangedAdjustments');
    });

    it('CONTROL: an adjustment that still applies, and an app with none, warn of nothing and count nobody', async () => {
        for (const over of [{}, { pair: undefined }]) {
            rmSync(dir, { recursive: true, force: true });
            dir = mkdtempSync(join(tmpdir(), 'mil-access-'));
            const security = usage(12);
            const { install } = await mountWithV1(state(over), { security });
            const res = await install(makeC({ manifest: vendorBody('2.0.0', V1) }));
            expect(res.status).toBe(200);
            expect(res.payload.data).not.toHaveProperty('advisories');
            expect(security.describePermissionSetUsage).not.toHaveBeenCalled();
        }
    });
});
