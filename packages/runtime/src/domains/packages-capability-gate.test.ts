// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/packages` — authorization posture (#7033 / #7023).
 *
 * The `/packages` domain shipped with ZERO authorization predicates: a survey
 * drove a guest-principal caller to a 200 on the DESTRUCTIVE `discard-drafts`
 * and the whole-package `export`, while its five sibling dispatcher domains
 * (/meta, /actions, /automation, /ai, /security) all carried the
 * anonymous-deny floor. The maintainer's 2026-08-09 ruling: a domain-wide
 * anonymous floor, `manage_metadata` on every state-changing route (mirroring
 * #6603 / #7019 on `/meta` writes), and the ADR-0106 D4 read set
 * (`studio.access` / `setup.access`) on every read.
 *
 * [#23546] Except the commit history: ruling 6187280122 (letter A), amended by
 * 6190477105, narrows `GET /packages/:id/commits` to `studio.access` (or
 * `isSystem`), the data door's rule on `sys_metadata_commit`. A
 * `setup.access`-only caller (the organization admin's shape) is refused it
 * and still reads the other three (section 4b).
 *
 * ## One handler, every transport
 *
 * Unlike `/meta` — whose REST and dispatcher transports are two SEPARATE handler
 * bodies, which is why #6603's REST gate had to be re-added on the dispatcher
 * side by #7019 — every `/packages` transport (the dispatcher-plugin explicit
 * mounts, the `@objectstack/hono` catch-all, and the legacy
 * `HttpDispatcher.handlePackages` method) converges on ONE body,
 * `handlePackagesRequest`. So the gate placed there covers them all, and driving
 * `handlePackages()` here exercises the identical gate the HTTP path runs.
 *
 * The driver is the one the sibling gate tests use
 * (`meta-migrate-stored.test.ts`, `anonymous-gate-actions-automation.test.ts`):
 * `HttpDispatcher` over a fake kernel whose services are `vi.fn()` doubles, so
 * "the target function never ran" is an assertion, not an inference.
 */

// Pays `@objectstack/metadata`'s first load at collection, never inside a clocked case.
import '@objectstack/metadata';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MULTI_REPLICA_PACKAGE_CHANGE_REFUSED } from '@objectstack/service-cluster';
import { HttpDispatcher } from '../http-dispatcher.js';
import { loadDisabledPackageIds } from '../package-state-store.js';

// ── caller contexts ──────────────────────────────────────────────────────────
const ctx = (executionContext?: any): any => ({
    request: {},
    environmentId: 'platform',
    ...(executionContext ? { executionContext } : {}),
});
/** No identity resolved at all — the `principalKind: 'guest'` shape. */
const anon = () => ctx();
/** Identity resolved but sessionless (no `userId`) — also anonymous. */
const anonResolved = () => ctx({ isSystem: false, positions: [], permissions: [], systemPermissions: [] });
/** Authenticated, holding exactly `caps` — in `tenantId` when one is given. */
const authed = (caps: string[] = [], tenantId?: string) =>
    ctx({ userId: 'u_portal', isSystem: false, systemPermissions: caps, ...(tenantId ? { tenantId } : {}) });
/** Engine self-invocation — never settable from the wire. */
const system = (tenantId?: string) => ctx({ isSystem: true, ...(tenantId ? { tenantId } : {}) });

// ── fake kernel ──────────────────────────────────────────────────────────────
function make(overrides: { protocol?: any; metadata?: any; registry?: any; cluster?: any } = {}) {
    const registry = overrides.registry ?? {
        getAllPackages: vi.fn().mockReturnValue([{ id: 'com.example.pkg-a', status: 'active' }]),
        getPackage: vi.fn().mockReturnValue({ id: 'com.example.pkg-a', manifest: { id: 'com.example.pkg-a', name: 'A' } }),
        installPackage: vi.fn().mockImplementation((m: any) => ({ id: m.id, manifest: m })),
        enablePackage: vi.fn().mockReturnValue({ id: 'com.example.pkg-a' }),
        disablePackage: vi.fn().mockReturnValue({ id: 'com.example.pkg-a' }),
        uninstallPackage: vi.fn().mockReturnValue(true),
        updatePackageManifest: vi.fn().mockReturnValue({ id: 'com.example.pkg-a' }),
    };
    const objectql = { registry };
    const kernel: any = {
        context: {
            getService: (name: string) =>
                name === 'objectql' ? objectql
                    : name === 'protocol' ? (overrides.protocol ?? null)
                        : name === 'metadata' ? (overrides.metadata ?? null)
                            : name === 'cluster' ? (overrides.cluster ?? null)
                                : null,
        },
    };
    return { dispatcher: new HttpDispatcher(kernel), registry };
}

/** A protocol double carrying every method the package routes call. */
function fullProtocol() {
    return {
        publishPackageDrafts: vi.fn().mockResolvedValue({ success: true, publishedCount: 0, published: [], failed: [] }),
        discardPackageDrafts: vi.fn().mockResolvedValue({ success: true, discardedCount: 2 }),
        listCommits: vi.fn().mockResolvedValue([{ id: 'c1' }]),
        revertCommit: vi.fn().mockResolvedValue({ success: true }),
        rollbackToPackageCommit: vi.fn().mockResolvedValue({ success: true }),
        moveIntoPackage: vi.fn().mockResolvedValue({ outcome: 'moved', targetPackageId: 'pkg-a', moved: [], refused: [] }),
        duplicatePackage: vi.fn().mockResolvedValue({ success: true, copiedCount: 0, failedCount: 0, targetPackageId: 'pkg-b', copied: [], failed: [] }),
        ensureCustomizationPackage: vi.fn().mockResolvedValue({ basePackageId: 'pkg-a', packageId: 'pkg-a.custom', namespace: 'pkg_custom', dependencyRange: '^1', created: true, writable: true }),
        updatePackage: vi.fn().mockResolvedValue({ package: { manifest: { id: 'com.example.pkg-a' } } }),
        deletePackage: vi.fn().mockResolvedValue({ deletedCount: 1 }),
        getMetaItems: vi.fn().mockResolvedValue({ items: [] }),
    };
}

// ══════════════════════════════════════════════════════════════════════════════
// 1. Domain-wide anonymous floor — every route, before the registry probe
// ══════════════════════════════════════════════════════════════════════════════

describe('/packages — anonymous-deny floor (#7033/#7023)', () => {
    it('401s an anonymous GET /packages and never reads the registry', async () => {
        const { dispatcher, registry } = make();
        const r = await dispatcher.handlePackages('/', 'GET', undefined, {}, anon());
        expect(r.response?.status).toBe(401);
        expect(r.response?.body?.error?.code).toBe('UNAUTHENTICATED');
        expect(registry.getAllPackages).not.toHaveBeenCalled();
    });

    it('401s the sessionless (resolved-but-no-user) shape too', async () => {
        const { dispatcher, registry } = make();
        const r = await dispatcher.handlePackages('/', 'GET', undefined, {}, anonResolved());
        expect(r.response?.status).toBe(401);
        expect(registry.getAllPackages).not.toHaveBeenCalled();
    });

    it('401s an anonymous DESTRUCTIVE discard-drafts and never calls the protocol', async () => {
        const protocol = fullProtocol();
        const { dispatcher } = make({ protocol });
        const r = await dispatcher.handlePackages('/pkg-a/discard-drafts', 'POST', {}, {}, anon());
        expect(r.response?.status).toBe(401);
        expect(protocol.discardPackageDrafts).not.toHaveBeenCalled();
    });

    it('answers the anonymous floor BEFORE the 503 registry probe — no 401-vs-503 fingerprint', async () => {
        // Registry ABSENT: an authenticated caller gets 503, but an anonymous one
        // must still get 401, so the difference cannot reveal whether the package
        // service is mounted.
        const objectqlNoRegistry = { find: vi.fn() }; // no `.registry`
        const { dispatcher } = make({ registry: undefined });
        // rebuild kernel with a registry-less objectql
        const kernel: any = { context: { getService: (n: string) => (n === 'objectql' ? objectqlNoRegistry : null) } };
        const d = new HttpDispatcher(kernel);
        expect((await d.handlePackages('/', 'GET', undefined, {}, anon())).response?.status).toBe(401);
        expect((await d.handlePackages('/', 'GET', undefined, {}, authed(['studio.access']))).response?.status).toBe(503);
        void dispatcher;
    });

    it('does not turn a CORS preflight (OPTIONS) into a 401 — it passes the floor', async () => {
        const { dispatcher } = make();
        const r = await dispatcher.handlePackages('/', 'OPTIONS', undefined, {}, anon());
        // No OPTIONS route matches → not handled; crucially NOT a 401.
        expect(r.response?.status).not.toBe(401);
    });
});

// ══════════════════════════════════════════════════════════════════════════════
// 2. Write gate — `manage_metadata` on every state-changing route
// ══════════════════════════════════════════════════════════════════════════════

type WriteCase = {
    name: string; path: string; method: string; body?: any; query?: any;
    /** The organization the ALLOW-path callers act in, for a route that refuses a caller with none. */
    tenantId?: string;
    target: (p: any, r: any) => any;
};
const WRITE_ROUTES: WriteCase[] = [
    // `overwrite` so the allow-path clears the 409 duplicate guard (the shared
    // registry double answers `getPackage` truthy for any id); the write gate
    // runs FIRST, so the deny cases still 403/401 before this is consulted.
    // [#19328] `type: 'app'` because the door now parses the whole body and
    // `ManifestSchema` declares `type` required — the allow-path must reach the
    // writer, not a 400 on the fixture.
    { name: 'POST /packages (install)', path: '/', method: 'POST', body: { manifest: { id: 'com.example.pkg-new', name: 'n', version: '1.0.0', type: 'app' } }, query: { overwrite: 'true' }, target: (_p, r) => r.installPackage },
    { name: 'PATCH /:id/enable', path: '/pkg-a/enable', method: 'PATCH', target: (_p, r) => r.enablePackage },
    { name: 'PATCH /:id/disable', path: '/pkg-a/disable', method: 'PATCH', target: (_p, r) => r.disablePackage },
    { name: 'POST /:id/publish-drafts', path: '/pkg-a/publish-drafts', method: 'POST', target: (p) => p.publishPackageDrafts },
    { name: 'POST /:id/discard-drafts', path: '/pkg-a/discard-drafts', method: 'POST', target: (p) => p.discardPackageDrafts },
    { name: 'POST /:id/commits/:c/revert', path: '/pkg-a/commits/c1/revert', method: 'POST', target: (p) => p.revertCommit },
    { name: 'POST /:id/rollback', path: '/pkg-a/rollback', method: 'POST', body: { commitId: 'c1' }, target: (p) => p.rollbackToPackageCommit },
    // [#38150] The move door replaced `adopt-orphans` (retired); same gate.
    { name: 'POST /:id/move-in', path: '/pkg-a/move-in', method: 'POST', body: { items: [{ type: 'flow', name: 'f1' }] }, target: (p) => p.moveIntoPackage },
    { name: 'POST /:id/duplicate', path: '/pkg-a/duplicate', method: 'POST', body: { targetPackageId: 'pkg-b' }, target: (p) => p.duplicatePackage },
    { name: 'POST /:id/ensure-customization', path: '/pkg-a/ensure-customization', method: 'POST', target: (p) => p.ensureCustomizationPackage },
    { name: 'PATCH /:id (manifest)', path: '/pkg-a', method: 'PATCH', body: { name: 'renamed' }, target: (p) => p.updatePackage },
    // [#20492] The uninstall's allow-path acts in an organization: the door
    // refuses one that names none before anything else runs, as the persisted
    // delete itself does, so an org-less caller never reaches the target.
    // Pinned in `packages-uninstall-refuse-before-mutate.test.ts`.
    { name: 'DELETE /:id', path: '/pkg-a', method: 'DELETE', tenantId: 'org_a', target: (p) => p.deletePackage },
];

describe('/packages — write gate: every state-changing route demands `manage_metadata`', () => {
    for (const wc of WRITE_ROUTES) {
        it(`403s a zero-capability caller on ${wc.name} and the target never runs`, async () => {
            const protocol = fullProtocol();
            const { dispatcher, registry } = make({ protocol });
            const r = await dispatcher.handlePackages(wc.path, wc.method, wc.body ?? {}, wc.query ?? {}, authed([]));
            expect(r.response?.status).toBe(403);
            expect(wc.target(protocol, registry)).not.toHaveBeenCalled();
        });

        it(`403s a READ-capability-only caller on ${wc.name} — studio.access is not the write key`, async () => {
            const protocol = fullProtocol();
            const { dispatcher, registry } = make({ protocol });
            const r = await dispatcher.handlePackages(wc.path, wc.method, wc.body ?? {}, wc.query ?? {}, authed(['studio.access', 'setup.access']));
            expect(r.response?.status).toBe(403);
            expect(wc.target(protocol, registry)).not.toHaveBeenCalled();
        });

        it(`lets a manage_metadata caller through on ${wc.name}`, async () => {
            const protocol = fullProtocol();
            const { dispatcher, registry } = make({ protocol });
            const r = await dispatcher.handlePackages(wc.path, wc.method, wc.body ?? {}, wc.query ?? {}, authed(['manage_metadata'], wc.tenantId));
            expect(r.response?.status).not.toBe(403);
            expect(r.response?.status).not.toBe(401);
            expect(wc.target(protocol, registry)).toHaveBeenCalled();
        });

        it(`lets an isSystem caller through on ${wc.name}`, async () => {
            const protocol = fullProtocol();
            const { dispatcher, registry } = make({ protocol });
            const r = await dispatcher.handlePackages(wc.path, wc.method, wc.body ?? {}, wc.query ?? {}, system(wc.tenantId));
            expect(r.response?.status).not.toBe(403);
            expect(wc.target(protocol, registry)).toHaveBeenCalled();
        });
    }

    // The publish route that needs the metadata service (not the protocol).
    it('403s POST /:id/publish (metadata-service publish) and never calls publishPackage', async () => {
        const metadata = { publishPackage: vi.fn().mockResolvedValue({ success: true }) };
        const { dispatcher } = make({ metadata });
        const r = await dispatcher.handlePackages('/pkg-a/publish', 'POST', {}, {}, authed([]));
        expect(r.response?.status).toBe(403);
        expect(metadata.publishPackage).not.toHaveBeenCalled();
    });

    it('403s POST /:id/revert (metadata-service revert) and never calls revertPackage', async () => {
        const metadata = { revertPackage: vi.fn().mockResolvedValue(undefined) };
        const { dispatcher } = make({ metadata });
        const r = await dispatcher.handlePackages('/pkg-a/revert', 'POST', {}, {}, authed([]));
        expect(r.response?.status).toBe(403);
        expect(metadata.revertPackage).not.toHaveBeenCalled();
    });
});

// ══════════════════════════════════════════════════════════════════════════════
// 3. `discard-drafts` — the "delete first, refuse second" shape, pinned directly
// ══════════════════════════════════════════════════════════════════════════════

describe('/packages discard-drafts — the destructive route refuses BEFORE any delete', () => {
    /** A protocol whose discard mutates a stand-in draft store (the "库"). */
    function discardWithStore() {
        const store = { drafts: ['app.hr:account', 'app.hr:salary_review'] };
        const discardPackageDrafts = vi.fn(async () => {
            const n = store.drafts.length;
            store.drafts = [];
            return { success: true, discardedCount: n };
        });
        return { store, discardPackageDrafts };
    }

    it('a zero-capability caller gets 403 and NOT ONE draft is deleted', async () => {
        const { store, discardPackageDrafts } = discardWithStore();
        const { dispatcher } = make({ protocol: { discardPackageDrafts } });
        const r = await dispatcher.handlePackages('/app.hr/discard-drafts', 'POST', {}, {}, authed([]));
        expect(r.response?.status).toBe(403);
        // The load-bearing assertion: the delete never ran, so the drafts survive.
        expect(discardPackageDrafts).not.toHaveBeenCalled();
        expect(store.drafts).toEqual(['app.hr:account', 'app.hr:salary_review']);
    });

    it('an anonymous caller gets 401 and NOT ONE draft is deleted', async () => {
        const { store, discardPackageDrafts } = discardWithStore();
        const { dispatcher } = make({ protocol: { discardPackageDrafts } });
        const r = await dispatcher.handlePackages('/app.hr/discard-drafts', 'POST', {}, {}, anon());
        expect(r.response?.status).toBe(401);
        expect(discardPackageDrafts).not.toHaveBeenCalled();
        expect(store.drafts).toEqual(['app.hr:account', 'app.hr:salary_review']);
    });

    it('a manage_metadata caller DOES discard (the gate is not over-blocking)', async () => {
        const { store, discardPackageDrafts } = discardWithStore();
        const { dispatcher } = make({ protocol: { discardPackageDrafts } });
        const r = await dispatcher.handlePackages('/app.hr/discard-drafts', 'POST', {}, {}, authed(['manage_metadata']));
        expect(r.response?.status).toBe(200);
        expect(discardPackageDrafts).toHaveBeenCalledTimes(1);
        expect(store.drafts).toEqual([]);
    });
});

// ══════════════════════════════════════════════════════════════════════════════
// 4. Read gate — `studio.access` / `setup.access` on every read but the commits
// ══════════════════════════════════════════════════════════════════════════════

type ReadCase = { name: string; path: string; target: (p: any, r: any) => any };
const READ_ROUTES: ReadCase[] = [
    { name: 'GET /packages (enumeration)', path: '/', target: (_p, r) => r.getAllPackages },
    { name: 'GET /:id (detail)', path: '/pkg-a', target: (_p, r) => r.getPackage },
    { name: 'GET /:id/export', path: '/pkg-a/export', target: (p) => p.getMetaItems },
];

describe('/packages — read gate: every read but the commit history demands studio.access or setup.access', () => {
    for (const rc of READ_ROUTES) {
        it(`403s a zero-capability caller on ${rc.name} and the target never runs`, async () => {
            const protocol = fullProtocol();
            const { dispatcher, registry } = make({ protocol });
            const r = await dispatcher.handlePackages(rc.path, 'GET', undefined, {}, authed([]));
            expect(r.response?.status).toBe(403);
            expect(rc.target(protocol, registry)).not.toHaveBeenCalled();
        });

        it(`403s a WRITE-only caller (manage_metadata) on ${rc.name} — the read cohort is a different set`, async () => {
            const protocol = fullProtocol();
            const { dispatcher, registry } = make({ protocol });
            const r = await dispatcher.handlePackages(rc.path, 'GET', undefined, {}, authed(['manage_metadata']));
            expect(r.response?.status).toBe(403);
            expect(rc.target(protocol, registry)).not.toHaveBeenCalled();
        });

        it(`lets a studio.access caller read ${rc.name}`, async () => {
            const protocol = fullProtocol();
            const { dispatcher } = make({ protocol });
            const r = await dispatcher.handlePackages(rc.path, 'GET', undefined, {}, authed(['studio.access']));
            expect(r.response?.status).not.toBe(403);
            expect(r.response?.status).not.toBe(401);
        });

        it(`lets a setup.access caller read ${rc.name}`, async () => {
            const protocol = fullProtocol();
            const { dispatcher } = make({ protocol });
            const r = await dispatcher.handlePackages(rc.path, 'GET', undefined, {}, authed(['setup.access']));
            expect(r.response?.status).not.toBe(403);
            expect(r.response?.status).not.toBe(401);
        });

        it(`lets an isSystem caller read ${rc.name}`, async () => {
            const protocol = fullProtocol();
            const { dispatcher } = make({ protocol });
            const r = await dispatcher.handlePackages(rc.path, 'GET', undefined, {}, system());
            expect(r.response?.status).not.toBe(403);
            expect(r.response?.status).not.toBe(401);
        });
    }
});

// ══════════════════════════════════════════════════════════════════════════════
// 4b. [#23546] The commit history — `studio.access` (or `isSystem`) alone
// ══════════════════════════════════════════════════════════════════════════════

describe('[#23546] /packages/:id/commits — the commit trail demands studio.access; setup.access no longer reads it', () => {
    const COMMITS = '/pkg-a/commits';

    for (const [label, caps] of [
        ['zero-capability', []],
        ['setup.access-only (the organization admin\'s capability)', ['setup.access']],
        ['the organization admin\'s full grant (setup.access, setup.write, manage_org_users, manage_mailboxes, manage_connector_connections)', ['setup.access', 'setup.write', 'manage_org_users', 'manage_mailboxes', 'manage_connector_connections']],
        ['WRITE-only (manage_metadata), which this door never admitted', ['manage_metadata']],
        ['setup.access + manage_metadata', ['setup.access', 'manage_metadata']],
    ] as const) {
        it(`403 PERMISSION_DENIED for a ${label} caller, and listCommits never runs`, async () => {
            const protocol = fullProtocol();
            const { dispatcher } = make({ protocol });
            const r = await dispatcher.handlePackages(COMMITS, 'GET', undefined, {}, authed([...caps]));
            expect(r.response?.status).toBe(403);
            expect(r.response?.body?.error?.code).toBe('PERMISSION_DENIED');
            expect(protocol.listCommits).not.toHaveBeenCalled();
        });
    }

    it('200 for a studio.access caller, and listCommits runs', async () => {
        const protocol = fullProtocol();
        const { dispatcher } = make({ protocol });
        const r = await dispatcher.handlePackages(COMMITS, 'GET', undefined, {}, authed(['studio.access']));
        expect(r.response?.status).toBe(200);
        expect(protocol.listCommits).toHaveBeenCalledTimes(1);
    });

    it('200 for an isSystem caller, and listCommits runs', async () => {
        const protocol = fullProtocol();
        const { dispatcher } = make({ protocol });
        const r = await dispatcher.handlePackages(COMMITS, 'GET', undefined, {}, system());
        expect(r.response?.status).toBe(200);
        expect(protocol.listCommits).toHaveBeenCalledTimes(1);
    });

    it('the same setup.access-only caller still reads GET /packages, /:id and /:id/export — only the commits door narrowed', async () => {
        const protocol = fullProtocol();
        const { dispatcher } = make({ protocol });
        for (const rc of READ_ROUTES) {
            const r = await dispatcher.handlePackages(rc.path, 'GET', undefined, {}, authed(['setup.access']));
            expect(r.response?.status, rc.name).not.toBe(403);
            expect(r.response?.status, rc.name).not.toBe(401);
        }
        const commits = await dispatcher.handlePackages(COMMITS, 'GET', undefined, {}, authed(['setup.access']));
        expect(commits.response?.status).toBe(403);
    });
});

// ══════════════════════════════════════════════════════════════════════════════
// 5. The two cohorts are genuinely different (write ≠ read)
// ══════════════════════════════════════════════════════════════════════════════

describe('/packages — the write cohort and the read cohort do not collapse into one', () => {
    it('a setup.access-only caller (org-admin shape) may READ but not PUBLISH', async () => {
        const protocol = fullProtocol();
        const { dispatcher } = make({ protocol });
        const read = await dispatcher.handlePackages('/', 'GET', undefined, {}, authed(['setup.access']));
        expect(read.response?.status).toBe(200);
        const write = await dispatcher.handlePackages('/pkg-a/publish-drafts', 'POST', {}, {}, authed(['setup.access']));
        expect(write.response?.status).toBe(403);
        expect(protocol.publishPackageDrafts).not.toHaveBeenCalled();
    });

    it('a manage_metadata-only caller may PUBLISH but not READ the export', async () => {
        const protocol = fullProtocol();
        const { dispatcher } = make({ protocol });
        const write = await dispatcher.handlePackages('/pkg-a/publish-drafts', 'POST', {}, {}, authed(['manage_metadata']));
        expect(write.response?.status).toBe(200);
        const read = await dispatcher.handlePackages('/pkg-a/export', 'GET', undefined, {}, authed(['manage_metadata']));
        expect(read.response?.status).toBe(403);
        expect(protocol.getMetaItems).not.toHaveBeenCalled();
    });
});

// ══════════════════════════════════════════════════════════════════════════════
// 6. [cloud#3814 D1] Declared replicas on the Redis driver — every package
//    change is refused, before anything is written
// ══════════════════════════════════════════════════════════════════════════════

describe('[cloud#3814 D1] /packages — declared replicas on the Redis driver refuse every runtime package change', () => {
    /** The doors that change the package registry or the per-replica enable/disable state. */
    const PACKAGE_DOORS = [
        'POST /packages (install)',
        'PATCH /:id/enable',
        'PATCH /:id/disable',
        'POST /:id/duplicate',
        'POST /:id/ensure-customization',
        'PATCH /:id (manifest)',
        'DELETE /:id',
    ];
    const packageDoors = WRITE_ROUTES.filter((wc) => PACKAGE_DOORS.includes(wc.name));
    /** Metadata writes to the shared store: every replica reads them, so they are not refused. */
    const metadataDoors = WRITE_ROUTES.filter((wc) => !PACKAGE_DOORS.includes(wc.name));

    const ENV = ['OS_CLUSTER_REPLICAS', 'OS_EXPECT_MULTI_NODE', 'OS_ALLOW_MEMORY_CLUSTER_MULTINODE', 'OS_HOME'] as const;
    const prior: Partial<Record<(typeof ENV)[number], string | undefined>> = {};
    let home: string;
    beforeEach(() => {
        for (const k of ENV) { prior[k] = process.env[k]; delete process.env[k]; }
        // enable/disable keep their state under OS_HOME when the host registers no store.
        home = mkdtempSync(join(tmpdir(), 'os-packages-multi-replica-'));
        process.env.OS_HOME = home;
    });
    afterEach(() => {
        for (const k of ENV) {
            if (prior[k] === undefined) delete process.env[k];
            else process.env[k] = prior[k];
        }
        rmSync(home, { recursive: true, force: true });
    });

    /** Every write a package door can make, on the registry and the protocol doubles. */
    const WRITERS = {
        registry: ['installPackage', 'enablePackage', 'disablePackage', 'uninstallPackage', 'updatePackageManifest'],
        protocol: ['duplicatePackage', 'ensureCustomizationPackage', 'updatePackage', 'deletePackage'],
    } as const;

    const DECLARATIONS = [
        ['OS_CLUSTER_REPLICAS=3', { OS_CLUSTER_REPLICAS: '3' }],
        ['OS_EXPECT_MULTI_NODE=true', { OS_EXPECT_MULTI_NODE: 'true' }],
    ] as const;

    it('the doors this describe pins are all the package doors of the write gate\'s table', () => {
        expect(packageDoors.map((wc) => wc.name)).toEqual(PACKAGE_DOORS);
    });

    for (const [label, env] of DECLARATIONS) {
        for (const wc of packageDoors) {
            it(`${label} on redis: ${wc.name} answers 409 ${MULTI_REPLICA_PACKAGE_CHANGE_REFUSED} with the recipe, and writes nothing`, async () => {
                Object.assign(process.env, env);
                const protocol = fullProtocol();
                const { dispatcher, registry } = make({ protocol, cluster: { driver: 'redis' } });
                const r = await dispatcher.handlePackages(wc.path, wc.method, wc.body ?? {}, wc.query ?? {}, authed(['manage_metadata'], wc.tenantId));
                expect(r.response?.status).toBe(409);
                expect(r.response?.body?.error?.code).toBe(MULTI_REPLICA_PACKAGE_CHANGE_REFUSED);
                const message = String(r.response?.body?.error?.message);
                expect(message).toContain('maintenance window');
                expect(message).toContain('restart every replica');
                for (const name of WRITERS.registry) expect(registry[name], name).not.toHaveBeenCalled();
                for (const name of WRITERS.protocol) expect(protocol[name], name).not.toHaveBeenCalled();
                // No package-state file either.
                expect(readdirSync(home)).toEqual([]);
            });
        }
    }

    /**
     * [#32265] The settings the refusal's remedy tells the operator to give the
     * one replica that makes the change: each `NAME=value` it assigns and each
     * `NAME unset`, read from the recipe (the text after `instead:`), never from
     * the sentence that describes the declaration. A remedy that names none is
     * an empty map, which the callers refuse.
     */
    function remedySettings(message: string): Record<string, string | undefined> {
        const recipe = message.split(' instead: ')[1] ?? '';
        const settings: Record<string, string | undefined> = {};
        for (const m of recipe.matchAll(/\b(OS_[A-Z0-9_]+)=([^\s,;]+)/g)) settings[m[1]] = m[2];
        for (const m of recipe.matchAll(/\b(OS_[A-Z0-9_]+) unset\b/g)) settings[m[1]] = undefined;
        return settings;
    }

    /** Restart the one replica with `settings` applied over the current environment (`undefined` unsets). */
    function applySettings(settings: Record<string, string | undefined>): void {
        for (const [k, v] of Object.entries(settings)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    }

    // [#32265] The remedy names steps that work: on the one replica restarted with
    // the settings it names, the same request goes through; with the replica
    // count and the declaration restored, the next one is refused again.
    for (const [label, env] of DECLARATIONS) {
        for (const wc of packageDoors) {
            it(`${label} on redis: the remedy ${wc.name}'s refusal names lets the same request through, and the restored declaration refuses it again`, async () => {
                Object.assign(process.env, env);
                const send = () => {
                    const protocol = fullProtocol();
                    const { dispatcher, registry } = make({ protocol, cluster: { driver: 'redis' } });
                    const sent = dispatcher.handlePackages(wc.path, wc.method, wc.body ?? {}, wc.query ?? {}, authed(['manage_metadata'], wc.tenantId));
                    return { sent, protocol, registry };
                };
                const refused = await send().sent;
                expect(refused.response?.status).toBe(409);
                const message = String(refused.response?.body?.error?.message);
                const remedy = remedySettings(message);
                expect(Object.keys(remedy), message).not.toEqual([]);

                applySettings(remedy);
                const remedied = send();
                const r = await remedied.sent;
                expect(r.response?.status, JSON.stringify(r.response?.body)).not.toBe(409);
                expect(wc.target(remedied.protocol, remedied.registry)).toHaveBeenCalled();

                Object.assign(process.env, env);
                const again = await send().sent;
                expect(again.response?.status).toBe(409);
                expect(again.response?.body?.error?.code).toBe(MULTI_REPLICA_PACKAGE_CHANGE_REFUSED);
            });
        }
    }

    it('[#32265] the condition the remedy states for the enable/disable choice: a replica restarted over the same OS_HOME and directory reads it, one over another OS_HOME does not', async () => {
        process.env.OS_CLUSTER_REPLICAS = '3';
        const refused = await make({ protocol: fullProtocol(), cluster: { driver: 'redis' } })
            .dispatcher.handlePackages('/pkg-a/disable', 'PATCH', {}, {}, authed(['manage_metadata']));
        expect(refused.response?.status).toBe(409);
        applySettings(remedySettings(String(refused.response?.body?.error?.message)));
        const r = await make({ protocol: fullProtocol(), cluster: { driver: 'redis' } })
            .dispatcher.handlePackages('/pkg-a/disable', 'PATCH', {}, {}, authed(['manage_metadata']));
        expect(r.response?.status).toBe(200);

        // The declaration restored; each replica's boot seed reads the file store when the host registers none.
        process.env.OS_CLUSTER_REPLICAS = '3';
        expect([...loadDisabledPackageIds('platform')]).toEqual(['pkg-a']);
        const elsewhere = mkdtempSync(join(tmpdir(), 'os-packages-multi-replica-other-'));
        try {
            process.env.OS_HOME = elsewhere;
            expect([...loadDisabledPackageIds('platform')]).toEqual([]);
        } finally {
            rmSync(elsewhere, { recursive: true, force: true });
        }
    });

    it('an isSystem caller is refused too: the change would still reach one replica', async () => {
        process.env.OS_CLUSTER_REPLICAS = '3';
        const protocol = fullProtocol();
        const { dispatcher, registry } = make({ protocol, cluster: { driver: 'redis' } });
        const r = await dispatcher.handlePackages('/pkg-a/disable', 'PATCH', {}, {}, system());
        expect(r.response?.status).toBe(409);
        expect(registry.disablePackage).not.toHaveBeenCalled();
    });

    it('the capability gate still answers first: a caller without manage_metadata gets 403, not the 409', async () => {
        process.env.OS_CLUSTER_REPLICAS = '3';
        const { dispatcher } = make({ protocol: fullProtocol(), cluster: { driver: 'redis' } });
        const r = await dispatcher.handlePackages('/pkg-a/enable', 'PATCH', {}, {}, authed([]));
        expect(r.response?.status).toBe(403);
    });

    const CONTROLS: Array<[string, Record<string, string>, unknown]> = [
        ['a single node on redis', {}, { driver: 'redis' }],
        ['OS_CLUSTER_REPLICAS=1 on redis', { OS_CLUSTER_REPLICAS: '1' }, { driver: 'redis' }],
        ['declared replicas on the in-process driver (escape hatch)', { OS_CLUSTER_REPLICAS: '3', OS_ALLOW_MEMORY_CLUSTER_MULTINODE: 'true' }, { driver: 'memory' }],
        ['declared replicas with no cluster service composed', { OS_CLUSTER_REPLICAS: '3' }, undefined],
    ];
    for (const [label, env, cluster] of CONTROLS) {
        for (const wc of packageDoors) {
            it(`CONTROL — ${label}: ${wc.name} runs as before`, async () => {
                Object.assign(process.env, env);
                const protocol = fullProtocol();
                const { dispatcher, registry } = make({ protocol, cluster });
                const r = await dispatcher.handlePackages(wc.path, wc.method, wc.body ?? {}, wc.query ?? {}, authed(['manage_metadata'], wc.tenantId));
                expect(r.response?.status).not.toBe(409);
                expect(wc.target(protocol, registry)).toHaveBeenCalled();
            });
        }
    }

    it('CONTROL — the same single node writes the enable/disable state file the refusal leaves unwritten', async () => {
        const { dispatcher } = make({ protocol: fullProtocol(), cluster: { driver: 'redis' } });
        const r = await dispatcher.handlePackages('/pkg-a/disable', 'PATCH', {}, {}, authed(['manage_metadata']));
        expect(r.response?.status).toBe(200);
        expect(readdirSync(home)).toEqual(['package-state']);
    });

    for (const wc of metadataDoors) {
        it(`unchanged — ${wc.name} is a shared metadata write and is not refused under declared replicas on redis`, async () => {
            process.env.OS_CLUSTER_REPLICAS = '3';
            const protocol = fullProtocol();
            const { dispatcher, registry } = make({ protocol, cluster: { driver: 'redis' } });
            const r = await dispatcher.handlePackages(wc.path, wc.method, wc.body ?? {}, wc.query ?? {}, authed(['manage_metadata'], wc.tenantId));
            expect(r.response?.status).not.toBe(409);
            expect(wc.target(protocol, registry)).toHaveBeenCalled();
        });
    }
});
