// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/packages` — the knowledge source capability at the package write doors
 * (ADR-0161 K4, guard one; `refuseKnowledgeSourcePackageWrite`).
 *
 * A `/meta` write of a `knowledge_source` asks `manage_knowledge_sources`
 * beside `manage_metadata`. The package doors write many items at once, so the
 * rule is stated on the package: every write door of an existing package that
 * holds a knowledge source (an item, a pending draft, or for the verbs that
 * rewrite items from the timeline a commit) asks the same capability, and a
 * package that holds none answers exactly as before.
 *
 * Does NOT cover: the `manage_metadata` tier in front of this gate and the
 * anonymous floor (`packages-capability-gate.test.ts`), the wall
 * (`packages-walled-catalog-write.test.ts`), or the `/meta` doors' own row
 * (`meta-type-write-capability-parity.test.ts`).
 *
 * The driver is the sibling gate tests': `HttpDispatcher` over a fake kernel
 * whose services are `vi.fn()` doubles, so "the target never ran" is an
 * assertion, and every `/packages` transport converges on the one body driven
 * here (`handlePackagesRequest`).
 */

// Pays `@objectstack/metadata`'s first load at collection, never inside a clocked case.
import '@objectstack/metadata';
import { describe, it, expect, vi } from 'vitest';
import { ObjectKernel, ServiceLifecycle } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
// The platform's knowledge service, for the doors' wording of its own verdict.
import { KnowledgeServicePlugin, type KnowledgeService } from '@objectstack/service-knowledge';
import { HttpDispatcher } from '../http-dispatcher.js';

const ctx = (executionContext: any): any => ({ request: {}, environmentId: 'platform', executionContext });
const authed = (caps: string[], tenantId?: string) =>
    ctx({ userId: 'u_builder', isSystem: false, systemPermissions: caps, ...(tenantId ? { tenantId } : {}) });
const system = (tenantId?: string) => ctx({ isSystem: true, ...(tenantId ? { tenantId } : {}) });

const METADATA_ONLY = ['manage_metadata'];
const BOTH = ['manage_metadata', 'manage_knowledge_sources'];

/** What the package holds, as the three listings the gate reads answer it. */
interface Holding {
    items?: any[];
    drafts?: any[];
    commits?: any[];
    /** A listing that throws, by member name. */
    throws?: 'getMetaItemsPerPackage' | 'listDrafts' | 'listCommits';
}

function make(holding: Holding = {}, knowledge?: unknown) {
    const fail = (member: Holding['throws']) => () => {
        if (holding.throws === member) throw new Error('metadata store unreachable');
    };
    const protocol = {
        publishPackageDrafts: vi.fn().mockResolvedValue({ success: true, publishedCount: 0, published: [], failed: [] }),
        discardPackageDrafts: vi.fn().mockResolvedValue({ success: true, discardedCount: 2 }),
        revertCommit: vi.fn().mockResolvedValue({ success: true }),
        rollbackToPackageCommit: vi.fn().mockResolvedValue({ success: true }),
        moveIntoPackage: vi.fn().mockResolvedValue({ outcome: 'moved', targetPackageId: 'pkg-a', moved: [], refused: [] }),
        duplicatePackage: vi.fn().mockResolvedValue({ success: true, copiedCount: 0, failedCount: 0, targetPackageId: 'pkg-b', copied: [], failed: [] }),
        ensureCustomizationPackage: vi.fn().mockResolvedValue({ basePackageId: 'pkg-a', packageId: 'pkg-a.custom', namespace: 'pkg_custom', dependencyRange: '^1', created: true, writable: true }),
        updatePackage: vi.fn().mockResolvedValue({ package: { manifest: { id: 'com.example.pkg-a' } } }),
        deletePackage: vi.fn().mockResolvedValue({ deletedCount: 1 }),
        revertStoredPackage: vi.fn().mockResolvedValue({ stored: true }),
        // The three listings the gate reads.
        getMetaItemsPerPackage: vi.fn(async ({ type }: any) => {
            fail('getMetaItemsPerPackage')();
            return { items: type === 'knowledge_source' ? (holding.items ?? []) : [] };
        }),
        listDrafts: vi.fn(async ({ type }: any) => {
            fail('listDrafts')();
            return { drafts: (holding.drafts ?? []).filter((d) => !type || d.type === type) };
        }),
        listCommits: vi.fn(async () => {
            fail('listCommits')();
            return holding.commits ?? [{ id: 'c1', operation: 'apply', itemCount: 1, items: [{ type: 'object', name: 'ticket', existedBefore: false, prevVersion: null }] }];
        }),
    };
    const metadata = {
        publishPackage: vi.fn().mockResolvedValue({ success: true }),
        getPackageItems: vi.fn().mockResolvedValue([]),
    };
    const registry = {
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
                    : name === 'protocol' ? protocol
                        : name === 'metadata' ? metadata
                            : name === 'knowledge' ? (knowledge ?? null)
                                : null,
        },
    };
    return { dispatcher: new HttpDispatcher(kernel), protocol, metadata, registry, kernelServices: { objectql, protocol, metadata } };
}

type Stack = ReturnType<typeof make>;
interface Door {
    name: string; path: string; method: string; body?: any; tenantId?: string;
    target: (s: Stack) => any;
}

/**
 * Every door that writes an existing package, each with the writer it must not
 * reach when refused. The install door and the ensure-customization door are
 * not here: neither is asked (pinned under "what the gate leaves alone").
 */
const DOORS: Door[] = [
    { name: 'PATCH /:id/enable', path: '/pkg-a/enable', method: 'PATCH', target: (s) => s.registry.enablePackage },
    { name: 'PATCH /:id/disable', path: '/pkg-a/disable', method: 'PATCH', target: (s) => s.registry.disablePackage },
    { name: 'POST /:id/publish', path: '/pkg-a/publish', method: 'POST', target: (s) => s.metadata.publishPackage },
    { name: 'POST /:id/publish-drafts', path: '/pkg-a/publish-drafts', method: 'POST', target: (s) => s.protocol.publishPackageDrafts },
    { name: 'POST /:id/discard-drafts', path: '/pkg-a/discard-drafts', method: 'POST', target: (s) => s.protocol.discardPackageDrafts },
    { name: 'POST /:id/commits/:c/revert', path: '/pkg-a/commits/c1/revert', method: 'POST', target: (s) => s.protocol.revertCommit },
    { name: 'POST /:id/rollback', path: '/pkg-a/rollback', method: 'POST', body: { commitId: 'c1' }, target: (s) => s.protocol.rollbackToPackageCommit },
    { name: 'POST /:id/revert', path: '/pkg-a/revert', method: 'POST', target: (s) => s.protocol.revertStoredPackage },
    // [#38150] The move door replaced `adopt-orphans` (retired); same guard one.
    { name: 'POST /:id/move-in', path: '/pkg-a/move-in', method: 'POST', body: { items: [{ type: 'flow', name: 'f1' }] }, target: (s) => s.protocol.moveIntoPackage },
    { name: 'POST /:id/duplicate', path: '/pkg-a/duplicate', method: 'POST', body: { targetPackageId: 'pkg-b' }, target: (s) => s.protocol.duplicatePackage },
    { name: 'PATCH /:id (manifest)', path: '/pkg-a', method: 'PATCH', body: { name: 'renamed' }, target: (s) => s.protocol.updatePackage },
    { name: 'DELETE /:id', path: '/pkg-a', method: 'DELETE', tenantId: 'org_a', target: (s) => s.protocol.deletePackage },
];

const call = (s: Stack, door: Door, context: any) =>
    s.dispatcher.handlePackages(door.path, door.method, door.body ?? {}, {}, context);

const SOURCE_ITEM = { name: 'faq', label: 'FAQ', adapter: 'memory', source: { kind: 'object', object: 'article', content: ['body'] } };
const SOURCE_DRAFT = { type: 'knowledge_source', name: 'faq', label: null, packageId: 'pkg-a', updatedAt: null, updatedBy: null };

describe('/packages — a package that holds a knowledge source is written by a holder of `manage_knowledge_sources`', () => {
    for (const door of DOORS) {
        it(`${door.name}: refuses a manage_metadata-only caller when the package holds a knowledge source, and the writer never runs`, async () => {
            for (const holding of [{ items: [SOURCE_ITEM] }, { drafts: [SOURCE_DRAFT] }] as Holding[]) {
                const s = make(holding);
                const r = await call(s, door, authed(METADATA_ONLY, door.tenantId));
                expect(r.response?.status, JSON.stringify(holding)).toBe(403);
                const message = r.response?.body?.error?.message as string;
                expect(message).toContain('`manage_knowledge_sources`');
                expect(message).toContain('knowledge source "faq"');
                expect(message).toContain('Nothing was changed.');
                expect(door.target(s)).not.toHaveBeenCalled();
            }
        });

        it(`${door.name}: a holder of both capabilities goes on, and the capability gate reads no draft listing for it`, async () => {
            // A host that mounts a knowledge service admitting each source: the duplicate copies them as the caller,
            // on a host with none a duplicate copies them unserved, which is pinned below.
            const s = make({ items: [SOURCE_ITEM], drafts: [SOURCE_DRAFT] }, { admitAuthoredSource: async () => ({ admitted: true }) });
            const r = await call(s, door, authed(BOTH, door.tenantId));
            expect(r.response?.status).not.toBe(403);
            expect(door.target(s)).toHaveBeenCalled();
            expect(s.protocol.listDrafts).not.toHaveBeenCalled();
        });

        it(`${door.name}: CONTROL — a package that holds no knowledge source answers a manage_metadata caller as before`, async () => {
            const s = make({ items: [], drafts: [{ ...SOURCE_DRAFT, type: 'object', name: 'ticket' }] });
            const r = await call(s, door, authed(METADATA_ONLY, door.tenantId));
            expect(r.response?.status).not.toBe(403);
            expect(r.response?.status).not.toBe(503);
            expect(door.target(s)).toHaveBeenCalled();
        });

        it(`${door.name}: fails closed — a listing that throws refuses 503, and the writer never runs`, async () => {
            const s = make({ throws: 'getMetaItemsPerPackage' });
            const r = await call(s, door, authed(METADATA_ONLY, door.tenantId));
            expect(r.response?.status).toBe(503);
            expect(r.response?.body?.error?.message).toContain('could not be read');
            expect(door.target(s)).not.toHaveBeenCalled();
        });

        it(`${door.name}: the engine's own call is not asked`, async () => {
            const s = make({ items: [SOURCE_ITEM] });
            const r = await call(s, door, system(door.tenantId));
            expect(r.response?.status).not.toBe(403);
            expect(door.target(s)).toHaveBeenCalled();
        });
    }
});

describe('/packages — the verbs that rewrite items from the timeline read the commits too', () => {
    const touching = (id: string, type: string) => ({
        id, operation: 'apply', itemCount: 1, items: [{ type, name: type === 'knowledge_source' ? 'faq' : 'ticket', existedBefore: true, prevVersion: 1 }],
    });
    const revert = (commitId: string): Door => ({
        name: 'revert', path: `/pkg-a/commits/${commitId}/revert`, method: 'POST', target: (s) => s.protocol.revertCommit,
    });
    const rollback: Door = { name: 'rollback', path: '/pkg-a/rollback', method: 'POST', body: { commitId: 'c1' }, target: (s) => s.protocol.rollbackToPackageCommit };

    it('the per-commit revert is judged on the commit it names: one that touched a knowledge source is refused, another goes on', async () => {
        const commits = [touching('c2', 'knowledge_source'), touching('c1', 'object')];
        const refused = make({ commits });
        const r = await call(refused, revert('c2'), authed(METADATA_ONLY));
        expect(r.response?.status).toBe(403);
        expect(r.response?.body?.error?.message).toContain('knowledge source "faq" in its commit history');
        expect(refused.protocol.revertCommit).not.toHaveBeenCalled();

        const other = make({ commits });
        expect((await call(other, revert('c1'), authed(METADATA_ONLY))).response?.status).not.toBe(403);
        expect(other.protocol.revertCommit).toHaveBeenCalled();
    });

    it('a commit the timeline does not list is judged on the whole timeline, never waved through', async () => {
        const s = make({ commits: [touching('c2', 'knowledge_source')] });
        expect((await call(s, revert('c_unlisted'), authed(METADATA_ONLY))).response?.status).toBe(403);
        expect(s.protocol.revertCommit).not.toHaveBeenCalled();
    });

    it('the rollback is judged on the whole timeline: a knowledge source a past commit touched refuses it though the package holds none now', async () => {
        const s = make({ items: [], drafts: [], commits: [touching('c3', 'object'), touching('c2', 'knowledge_source'), touching('c1', 'object')] });
        const r = await call(s, rollback, authed(METADATA_ONLY));
        expect(r.response?.status).toBe(403);
        expect(s.protocol.rollbackToPackageCommit).not.toHaveBeenCalled();
        // A holder rolls the same package back.
        const held = make({ commits: [touching('c2', 'knowledge_source')] });
        expect((await call(held, rollback, authed(BOTH))).response?.status).not.toBe(403);
        expect(held.protocol.rollbackToPackageCommit).toHaveBeenCalled();
    });

    it('fails closed: a timeline that cannot be read refuses the rollback 503', async () => {
        const s = make({ throws: 'listCommits' });
        expect((await call(s, rollback, authed(METADATA_ONLY))).response?.status).toBe(503);
        expect(s.protocol.rollbackToPackageCommit).not.toHaveBeenCalled();
    });
});

describe('/packages — duplicate admits each knowledge source it copies for the caller (guard two)', () => {
    const DUPLICATE = DOORS.find((d) => d.name === 'POST /:id/duplicate')!;
    const REFUSAL = {
        admitted: false, status: 403, code: 'PERMISSION_DENIED',
        message: "The knowledge source \"faq\" was not saved: you may not query field 'salary' of object 'article'.",
    };
    /** A stack whose kernel also serves a knowledge service answering `admit`. */
    function withKnowledge(holding: Holding, admit: (item: unknown, ctx: unknown, options?: { door?: unknown }) => unknown) {
        const admitAuthoredSource = vi.fn(async (item: unknown, c: unknown, options?: { door?: unknown }) => admit(item, c, options));
        return { ...make(holding, { admitAuthoredSource }), admitAuthoredSource };
    }

    it('a holder of both capabilities who may not search what a source indexes is refused with the gate\'s sentence, and nothing is copied', async () => {
        const s = withKnowledge({ items: [SOURCE_ITEM] }, () => REFUSAL);
        const caller = authed(BOTH);
        const r = await call(s, DUPLICATE, caller);
        expect(r.response?.status).toBe(403);
        expect(r.response?.body?.error?.message).toContain('nothing was copied');
        expect(r.response?.body?.error?.message).toContain(REFUSAL.message);
        expect(s.protocol.duplicatePackage).not.toHaveBeenCalled();
        // Judged as the caller, on the item the package holds, and asked for this door's wording.
        expect(s.admitAuthoredSource).toHaveBeenCalledWith(SOURCE_ITEM, caller.executionContext, { door: 'duplicate' });
    });

    // The refusal of a source whose `adapter` the deployment does not mount is
    // a `400`, where the gates' own are `403`: the door answers the service's
    // status and its sentence for this door, worded for the duplicate's caller
    // (the service is asked with `door: 'duplicate'`), never one of its own.
    it('a source naming an adapter the deployment does not mount refuses the duplicate 400 VALIDATION_ERROR with the service\'s duplicate-door sentence, and nothing is copied', async () => {
        const verdictFor = (door: unknown) => ({
            admitted: false, status: 400, code: 'VALIDATION_ERROR',
            message: door === 'duplicate'
                ? "The knowledge source \"faq\" cannot be copied: it names adapter 'ragflow', which this deployment does not mount (mounted: memory), and a source's `adapter` must name a mounted store. Mount the 'ragflow' store and duplicate the package again."
                : "The knowledge source \"faq\" was not saved: it names adapter 'ragflow', which this deployment does not mount (mounted: memory), and a source's `adapter` must name a mounted store. Mount the 'ragflow' store and save it again.",
        });
        const held = { ...SOURCE_ITEM, adapter: 'ragflow' };
        const s = withKnowledge({ items: [held] }, (_item: unknown, _ctx: unknown, options?: { door?: unknown }) => verdictFor(options?.door));
        const caller = authed(BOTH);
        const r = await call(s, DUPLICATE, caller);
        expect(r.response?.status).toBe(400);
        expect(r.response?.body?.error?.code).toBe('VALIDATION_ERROR');
        const message: string = r.response?.body?.error?.message;
        expect(message).toContain(verdictFor('duplicate').message);
        expect(message).toContain('cannot be copied');
        expect(message).toMatch(/duplicate the package again/i);
        expect(message).not.toMatch(/save the source|save it again|Nothing was written|was not saved/);
        expect(message.match(/nothing was copied/gi)).toHaveLength(1);
        expect(s.protocol.duplicatePackage).not.toHaveBeenCalled();
        expect(s.admitAuthoredSource).toHaveBeenCalledWith(held, caller.executionContext, { door: 'duplicate' });
    });

    it('every source is asked about: the second one refused refuses the duplicate', async () => {
        const second = { ...SOURCE_ITEM, name: 'handbook' };
        const s = withKnowledge({ items: [SOURCE_ITEM, second] }, (item: any) => (item.name === 'handbook' ? REFUSAL : { admitted: true }));
        expect((await call(s, DUPLICATE, authed(BOTH))).response?.status).toBe(403);
        expect(s.admitAuthoredSource).toHaveBeenCalledTimes(2);
        expect(s.protocol.duplicatePackage).not.toHaveBeenCalled();
    });

    it('fails closed: a verdict that throws, and a listing that throws, refuse 503', async () => {
        const thrown = withKnowledge({ items: [SOURCE_ITEM] }, () => { throw new Error('registry unavailable'); });
        expect((await call(thrown, DUPLICATE, authed(BOTH))).response?.status).toBe(503);
        expect(thrown.protocol.duplicatePackage).not.toHaveBeenCalled();

        const unread = withKnowledge({ throws: 'getMetaItemsPerPackage' }, () => ({ admitted: true }));
        const r = await call(unread, DUPLICATE, authed(BOTH));
        expect(r.response?.status).toBe(503);
        expect(r.response?.body?.error?.message).toContain('Nothing was copied');
        expect(unread.protocol.duplicatePackage).not.toHaveBeenCalled();
    });

    it('CONTROL: admitted sources are copied; a package with none copies as before', async () => {
        const admitted = withKnowledge({ items: [SOURCE_ITEM] }, () => ({ admitted: true }));
        expect((await call(admitted, DUPLICATE, authed(BOTH))).response?.status).not.toBe(403);
        expect(admitted.protocol.duplicatePackage).toHaveBeenCalled();

        const none = withKnowledge({ items: [] }, () => REFUSAL);
        expect((await call(none, DUPLICATE, authed(METADATA_ONLY))).response?.status).not.toBe(403);
        expect(none.admitAuthoredSource).not.toHaveBeenCalled();
        expect(none.protocol.duplicatePackage).toHaveBeenCalled();
    });

    /**
     * [ADR-0161 K8, the dated note of 2026-12-03] On a deployment with no
     * knowledge service the duplicate is not refused for that reason: each
     * source is copied unserved, as the source it copies is there. Nothing on
     * that host can judge whether the caller may search what a source indexes,
     * so that is not asked; the capability gate still is. An author's save of
     * a source there is still refused, at the `/meta` save and at the package
     * move-in.
     */
    it('a host with no knowledge service copies a package that holds a source: the duplicate is not refused, the capability gate is still asked, and an author\'s save is still refused 503', async () => {
        const noService = make({ items: [SOURCE_ITEM] });
        const r = await call(noService, DUPLICATE, authed(BOTH));
        expect(r.response?.status, JSON.stringify(r.response?.body)).toBe(200);
        expect(r.response?.body?.error).toBeUndefined();
        expect(noService.protocol.duplicatePackage).toHaveBeenCalledTimes(1);
        expect(noService.protocol.duplicatePackage.mock.calls[0][0]).toMatchObject({ sourcePackageId: 'pkg-a', targetPackageId: 'pkg-b' });

        // Guard one needs no knowledge service: a caller without `manage_knowledge_sources` is refused as on any host.
        const gated = make({ items: [SOURCE_ITEM] });
        const refused = await call(gated, DUPLICATE, authed(METADATA_ONLY));
        expect(refused.response?.status).toBe(403);
        expect(refused.response?.body?.error?.message).toContain('`manage_knowledge_sources`');
        expect(gated.protocol.duplicatePackage).not.toHaveBeenCalled();

        // CONTROL — the save doors on the same host: ruling D stands.
        const saving = make({ items: [SOURCE_ITEM] });
        const saveMetaItem = vi.fn(async ({ name }: any) => ({ success: true, name }));
        const getMetaItem = vi.fn(async () => ({ item: JSON.parse(JSON.stringify(SOURCE_ITEM)) }));
        Object.assign(saving.protocol, { saveMetaItem, getMetaItem });
        const save = await saving.dispatcher.handleMetadata('/knowledge_source/faq', authed(BOTH), 'PUT', JSON.parse(JSON.stringify(SOURCE_ITEM)));
        expect(save.response?.status).toBe(503);
        expect(save.response?.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
        expect(save.response?.body?.error?.message).toMatch(/^The knowledge source 'faq' was not saved: this deployment runs no knowledge service/);
        expect(saveMetaItem).not.toHaveBeenCalled();
        const moveIn = await saving.dispatcher.handlePackages('/pkg-a/move-in', 'POST', { items: [{ type: 'knowledge_source', name: 'faq' }] }, {}, authed(BOTH));
        expect(moveIn.response?.status).toBe(503);
        expect(moveIn.response?.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
        expect(moveIn.response?.body?.error?.message).toContain('this deployment runs no knowledge service');
        expect(saving.protocol.moveIntoPackage).not.toHaveBeenCalled();

        // A package with no source, and the engine's own call, copy as before.
        const none = make({ items: [] });
        expect((await call(none, DUPLICATE, authed(BOTH))).response?.status).not.toBe(503);
        expect(none.protocol.duplicatePackage).toHaveBeenCalled();
        const engine = make({ items: [SOURCE_ITEM] });
        expect((await call(engine, DUPLICATE, system())).response?.status).not.toBe(503);
        expect(engine.protocol.duplicatePackage).toHaveBeenCalled();
    });

    /**
     * A host that registers `knowledge` per environment and serves no instance
     * for this request's: the deployment runs a knowledge service, so the
     * caller is told what is true and the stack's `requires` is not named.
     */
    it('a knowledge service registered with no instance in the request\'s environment refuses 503 with its own sentence; the plain instance is the control', async () => {
        const scoped = make({ items: [SOURCE_ITEM] });
        const kernel = new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true });
        for (const name of ['objectql', 'protocol', 'metadata'] as const) {
            kernel.registerService(name, scoped.kernelServices[name]);
        }
        kernel.registerServiceFactory('knowledge', () => undefined, ServiceLifecycle.SCOPED);
        const r = await new HttpDispatcher(kernel as any).handlePackages('/pkg-a/duplicate', 'POST', { targetPackageId: 'pkg-b' }, {}, authed(BOTH));
        expect(r.response?.status).toBe(503);
        expect(r.response?.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
        const message: string = r.response?.body?.error?.message;
        expect(message).toMatch(
            /^Duplicating package "pkg-a" is refused, and nothing was copied\. The knowledge source 'faq' cannot be copied: the knowledge service registered on this deployment serves no instance for environment 'platform'/,
        );
        expect(message).not.toMatch(/runs no knowledge service|requires: \['knowledge'\]|save the source|Nothing was written/);
        expect(scoped.protocol.duplicatePackage).not.toHaveBeenCalled();

        // CONTROL: a plain instance, as the platform's plugin registers it, is asked and admits.
        const plain = make({ items: [SOURCE_ITEM] });
        const plainKernel = new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true });
        for (const name of ['objectql', 'protocol', 'metadata'] as const) {
            plainKernel.registerService(name, plain.kernelServices[name]);
        }
        const admitAuthoredSource = vi.fn(async () => ({ admitted: true }));
        plainKernel.registerService('knowledge', { admitAuthoredSource });
        const ok = await new HttpDispatcher(plainKernel as any).handlePackages('/pkg-a/duplicate', 'POST', { targetPackageId: 'pkg-b' }, {}, authed(BOTH));
        expect(ok.response?.status).not.toBe(503);
        expect(admitAuthoredSource).toHaveBeenCalledTimes(1);
        expect(plain.protocol.duplicatePackage).toHaveBeenCalled();
    });

    it('the engine\'s own call is not asked', async () => {
        const s = withKnowledge({ items: [SOURCE_ITEM] }, () => REFUSAL);
        expect((await call(s, DUPLICATE, system())).response?.status).not.toBe(403);
        expect(s.admitAuthoredSource).not.toHaveBeenCalled();
        expect(s.protocol.duplicatePackage).toHaveBeenCalled();
    });
});

describe('/packages — what the gate leaves alone', () => {
    it('the draft listing\'s own answer for an id nothing carries is not a fault: the door answers that id as before', async () => {
        const s = make();
        s.protocol.listDrafts.mockImplementation(async () => {
            const err: any = new Error("'pkg-a' is not an installed package");
            err.code = 'INVALID_REQUEST';
            err.status = 400;
            throw err;
        });
        const door = DOORS.find((d) => d.name === 'POST /:id/discard-drafts')!;
        const r = await call(s, door, authed(METADATA_ONLY));
        expect(r.response?.status).not.toBe(503);
        expect(s.protocol.discardPackageDrafts).toHaveBeenCalled();
    });

    it('a host with no metadata store holds no knowledge source: a missing table, and a store object the engine does not hold, are not faults', async () => {
        const absent: Array<() => Error> = [
            () => new Error('no such table: sys_metadata'),
            () => Object.assign(new Error("Object 'sys_metadata' not found"), { code: 'OBJECT_NOT_FOUND', status: 404, object: 'sys_metadata' }),
        ];
        const door = DOORS.find((d) => d.name === 'PATCH /:id/disable')!;
        for (const error of absent) {
            const s = make();
            s.protocol.listDrafts.mockImplementation(async () => { throw error(); });
            s.protocol.getMetaItemsPerPackage.mockImplementation(async () => { throw error(); });
            const r = await call(s, door, authed(METADATA_ONLY));
            expect(r.response?.status, error().message).toBe(200);
            expect(s.registry.disablePackage).toHaveBeenCalled();
        }
        // CONTROL: the same envelope naming another object is a listing that
        // could not be read, and refuses.
        const s = make();
        s.protocol.listDrafts.mockImplementation(async () => {
            throw Object.assign(new Error("Object 'ghost' not found"), { code: 'OBJECT_NOT_FOUND', status: 404, object: 'ghost' });
        });
        const r = await call(s, door, authed(METADATA_ONLY));
        expect(r.response?.status).toBe(503);
        expect(s.registry.disablePackage).not.toHaveBeenCalled();
    });

    it('the ensure-customization door is not asked: it writes nothing of the base, and the pair it creates is empty', async () => {
        const s = make({ items: [SOURCE_ITEM], drafts: [SOURCE_DRAFT] });
        const r = await s.dispatcher.handlePackages('/pkg-a/ensure-customization', 'POST', {}, {}, authed(METADATA_ONLY));
        expect(r.response?.status).toBe(201);
        expect(s.protocol.ensureCustomizationPackage).toHaveBeenCalledWith({ basePackageId: 'pkg-a' });
        expect(s.protocol.getMetaItemsPerPackage).not.toHaveBeenCalled();
        expect(s.protocol.listDrafts).not.toHaveBeenCalled();
    });

    it('the install door is not asked: a packaged source arrives by that door\'s own admission (ADR-0161 K4)', async () => {
        const s = make({ items: [SOURCE_ITEM] });
        const manifest = { id: 'com.example.pkg-new', name: 'n', version: '1.0.0', type: 'app' };
        const r = await s.dispatcher.handlePackages('/', 'POST', { manifest }, { overwrite: 'true' }, authed(METADATA_ONLY));
        expect(r.response?.status).not.toBe(403);
        expect(s.registry.installPackage).toHaveBeenCalled();
    });
});

/**
 * The verdict the platform's own knowledge service answers, through both doors
 * that ask it: the package duplicate and the `/meta` save. A real kernel runs
 * `KnowledgeServicePlugin` over host doubles (the engine, the security
 * service, the metadata protocol), so the sentence each door returns is the
 * one `admitAuthoredSource` composes for that door, not a double's.
 *
 * The duplicate's caller copies a package: never told to save a source, and
 * told once, by the door's prefix, that nothing was copied. The `/meta`
 * save's sentences are the control, pinned byte for byte.
 */
describe('/packages duplicate and /meta save on a real kernel running KnowledgeServicePlugin: each door words the service\'s own verdict', () => {
    const ARTICLE = {
        name: 'article',
        fields: { id: { type: 'text' }, title: { type: 'text' }, body: { type: 'textarea' }, salary: { type: 'textarea' } },
    };
    const FIELDS = Object.keys(ARTICLE.fields);
    type Arm = 'transient' | 'content' | 'where' | 'title';
    const sourceFor = (arm: Arm) => ({
        name: 'faq', label: 'FAQ', adapter: 'memory',
        source: {
            kind: 'object', object: 'article', content: arm === 'content' ? ['body', 'salary'] : ['body'],
            ...(arm === 'where' ? { where: { salary: { $ne: null } } } : {}),
        },
    });
    /** What the save door answers today, byte for byte. */
    const SAVE_VERDICT: Record<Arm, { status: number; code: string; message: string }> = {
        transient: {
            status: 503, code: 'SERVICE_UNAVAILABLE',
            message: 'The knowledge source "faq" was not saved: whether you may search object \'article\' could not be judged '
                + '(registry unavailable), and an author must be allowed to search what their source indexes. Nothing was written; try again.',
        },
        content: {
            status: 403, code: 'PERMISSION_DENIED',
            message: 'The knowledge source "faq" was not saved: you may not query field \'salary\' of object \'article\' (it is hidden '
                + 'from you, or served to you masked), and the index would hold its text unmasked. Remove the field from `content` '
                + 'and `metadataFields`, or have someone who may query it save the source.',
        },
        where: {
            status: 403, code: 'PERMISSION_DENIED',
            message: 'The knowledge source "faq" was not saved: its `where` reads field \'salary\' of object \'article\', which you may '
                + 'not query (it is hidden from you, or served to you masked), and the source would select its records by that '
                + 'field. Remove the field from `where`, or have someone who may query it save the source.',
        },
        title: {
            status: 403, code: 'PERMISSION_DENIED',
            message: 'The knowledge source "faq" was not saved: you may not query field \'title\' of object \'article\' (it is hidden '
                + 'from you, or served to you masked), and the index would hold its text unmasked. The source does not list it: '
                + "it is the object's display field, which every document carries as its title. Have someone who may query it save the source.",
        },
    };

    async function bootPlatformKnowledge(arm: Arm) {
        const s = make({ items: [sourceFor(arm)] });
        const saveMetaItem = vi.fn(async ({ name }: any) => ({ success: true, name }));
        Object.assign(s.protocol, { saveMetaItem });
        // The engine the knowledge service reads schemas through; the package registry rides on it.
        Object.assign(s.kernelServices.objectql, {
            getSchema: (name: string) => {
                if (arm === 'transient') throw new Error('registry unavailable');
                return name === 'article' ? ARTICLE : undefined;
            },
            find: vi.fn(async () => []),
        });
        const hidden = arm === 'title' ? 'title' : arm === 'transient' ? undefined : 'salary';
        const security = {
            getQueryableFields: vi.fn(async () => FIELDS.filter((f) => f !== hidden)),
            getReadableFields: vi.fn(async () => FIELDS),
        };
        const doubles: Record<string, unknown> = { ...s.kernelServices, security };
        const host: Plugin = {
            name: 'test.duplicate-door.host',
            version: '1.0.0',
            type: 'standard',
            async init(ctx: PluginContext) {
                for (const [name, service] of Object.entries(doubles)) ctx.registerService(name, service);
            },
        } as Plugin;
        const kernel = new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true });
        await kernel.use(host);
        await kernel.use(new KnowledgeServicePlugin({ enableEventSync: false }));
        await kernel.bootstrap();
        const knowledge = kernel.getService<KnowledgeService>('knowledge');
        knowledge.registerAdapter('memory', { id: 'memory', upsert: async () => undefined, delete: async () => undefined, search: async () => [] });
        const dispatcher = new HttpDispatcher(kernel as any);
        return {
            ...s, kernel, saveMetaItem,
            duplicate: (caller: any) => dispatcher.handlePackages('/pkg-a/duplicate', 'POST', { targetPackageId: 'pkg-b' }, {}, caller),
            save: (caller: any) => dispatcher.handleMetadata('/knowledge_source/faq', caller, 'PUT', JSON.parse(JSON.stringify(sourceFor(arm)))),
        };
    }

    for (const arm of ['transient', 'content', 'where', 'title'] as const) {
        it(`${arm}: the duplicate is told nothing was copied once and to duplicate the package, never to save, and nothing is copied`, async () => {
            const stack = await bootPlatformKnowledge(arm);
            try {
                const expected = SAVE_VERDICT[arm];
                const r = await stack.duplicate(authed(BOTH));
                expect(r.response?.status).toBe(expected.status);
                expect(r.response?.body?.error?.code).toBe(expected.code);
                const message: string = r.response?.body?.error?.message;
                expect(message.startsWith('Duplicating package "pkg-a" is refused, and nothing was copied. The knowledge source "faq" cannot be copied: '), message).toBe(true);
                expect(message).not.toMatch(/save the source|save it again|Nothing was written|was not saved|the save /);
                expect(message.match(/nothing was copied/gi)).toHaveLength(1);
                expect(message).toMatch(arm === 'title' ? /Have someone who may query it duplicate the package\.$/ : /duplicate the package again/i);
                expect(stack.protocol.duplicatePackage).not.toHaveBeenCalled();
            } finally {
                await stack.kernel.shutdown();
            }
        });

        it(`${arm}: CONTROL — the same verdict at the /meta save door is byte for byte what it was, and nothing is saved`, async () => {
            const stack = await bootPlatformKnowledge(arm);
            try {
                const expected = SAVE_VERDICT[arm];
                const saved = await stack.save(authed(BOTH));
                expect(saved.response?.status).toBe(expected.status);
                expect(saved.response?.body?.error?.code).toBe(expected.code);
                expect(saved.response?.body?.error?.message).toBe(expected.message);
                expect(stack.saveMetaItem).not.toHaveBeenCalled();
            } finally {
                await stack.kernel.shutdown();
            }
        });
    }
});

/**
 * [ADR-0161 K8, the dated note on item 12: ◆ an author's save, points 1 and 4]
 * A real kernel runs the platform's `KnowledgeServicePlugin` as the runtime
 * composes it (`runtimeComposed`), with no embedder: the boot reads the
 * service as not enabled and holds its sources. Each door that saves an
 * author's source refuses it with the service's sentence, naming the missing
 * half and the ruled remedy, and writes nothing: the `/meta` save and the
 * package move-in of a package-less source (an author's save, with the save's
 * remedy). The package duplicate is not refused for it: its copies are held
 * like every other source. The engine's own call is not asked.
 */
describe('a runtime-composed knowledge service held for want of an embedder: the save doors refuse, the duplicate copies', () => {
    const ARTICLE = { name: 'article', fields: { id: { type: 'text' }, title: { type: 'text' }, body: { type: 'textarea' } } };
    const SOURCE = { name: 'faq', label: 'FAQ', source: { kind: 'object', object: 'article', content: ['body'] } };
    const HELD = /^The knowledge source "faq" was not saved: the knowledge service is not enabled on this deployment: no embedder is configured \(/;
    const REMEDY = 'To have it served, save an embedder provider, restart, then save the source. Nothing was written.';

    async function bootHeld(runtimeComposed: { declared: boolean } | undefined) {
        const s = make({ items: [SOURCE] });
        const saveMetaItem = vi.fn(async ({ name }: any) => ({ success: true, name }));
        // The loose source the move-in reads before it moves it.
        const getMetaItem = vi.fn(async () => ({ item: JSON.parse(JSON.stringify(SOURCE)) }));
        Object.assign(s.protocol, { saveMetaItem, getMetaItem });
        Object.assign(s.kernelServices.objectql, {
            getSchema: (name: string) => (name === 'article' ? ARTICLE : undefined),
            find: vi.fn(async () => []),
        });
        const fields = Object.keys(ARTICLE.fields);
        const security = { getQueryableFields: vi.fn(async () => fields), getReadableFields: vi.fn(async () => fields) };
        const doubles: Record<string, unknown> = { ...s.kernelServices, security };
        const host: Plugin = {
            name: 'test.held-knowledge.host',
            version: '1.0.0',
            type: 'standard',
            async init(ctx: PluginContext) {
                for (const [name, service] of Object.entries(doubles)) ctx.registerService(name, service);
            },
        } as Plugin;
        const kernel = new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true });
        await kernel.use(host);
        await kernel.use(new KnowledgeServicePlugin({ enableEventSync: false, buildAtBoot: false, ...(runtimeComposed ? { runtimeComposed } : {}) }));
        await kernel.bootstrap();
        const knowledge = kernel.getService<KnowledgeService>('knowledge');
        const dispatcher = new HttpDispatcher(kernel as any);
        const moveIn = (caller: any) =>
            dispatcher.handlePackages('/pkg-a/move-in', 'POST', { items: [{ type: 'knowledge_source', name: 'faq' }] }, {}, caller);
        return {
            ...s, kernel, knowledge, saveMetaItem,
            save: (caller: any) => dispatcher.handleMetadata('/knowledge_source/faq', caller, 'PUT', JSON.parse(JSON.stringify(SOURCE))),
            moveIn,
            duplicate: (caller: any) => dispatcher.handlePackages('/pkg-a/duplicate', 'POST', { targetPackageId: 'pkg-b' }, {}, caller),
        };
    }

    it('the boot reads the service as held: no embedder', async () => {
        const stack = await bootHeld({ declared: false });
        try {
            expect(stack.knowledge.heldReading()?.embedder).toBeDefined();
        } finally {
            await stack.kernel.shutdown();
        }
    });

    it('PUT /meta/knowledge_source/:name: refused 503 SERVICE_UNAVAILABLE with the ruled remedy, and nothing is saved', async () => {
        const stack = await bootHeld({ declared: false });
        try {
            const r = await stack.save(authed(BOTH));
            expect(r.response?.status).toBe(503);
            expect(r.response?.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
            expect(r.response?.body?.error?.message).toMatch(HELD);
            expect(r.response?.body?.error?.message).toContain(REMEDY);
            expect(stack.saveMetaItem).not.toHaveBeenCalled();
        } finally {
            await stack.kernel.shutdown();
        }
    });

    it('POST /packages/:id/move-in of a package-less source is an author\'s save: refused with the save\'s remedy, and nothing is moved', async () => {
        const stack = await bootHeld({ declared: false });
        try {
            const r = await stack.moveIn(authed(BOTH));
            expect(r.response?.status).toBe(503);
            expect(r.response?.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
            const message: string = r.response?.body?.error?.message;
            expect(message.startsWith('Nothing was moved into package "pkg-a": knowledge_source \'faq\' — The knowledge source "faq" was not saved: the knowledge service is not enabled'), message).toBe(true);
            expect(message).toContain(REMEDY);
            expect(stack.protocol.moveIntoPackage).not.toHaveBeenCalled();
            // The engine's own move is not asked.
            expect((await stack.moveIn(system())).response?.status).not.toBe(503);
            expect(stack.protocol.moveIntoPackage).toHaveBeenCalledTimes(1);
        } finally {
            await stack.kernel.shutdown();
        }
    });

    it('POST /packages/:id/duplicate is not refused for the held state: the package is copied', async () => {
        const stack = await bootHeld({ declared: false });
        try {
            const r = await stack.duplicate(authed(BOTH));
            expect(r.response?.status).not.toBe(503);
            expect(r.response?.body?.error?.message ?? '').not.toContain('not enabled');
            expect(stack.protocol.duplicatePackage).toHaveBeenCalled();
        } finally {
            await stack.kernel.shutdown();
        }
    });

    it('CONTROL: a knowledge service a host mounts itself (no runtimeComposed) is never held, and the same save and move-in go on', async () => {
        const stack = await bootHeld(undefined);
        try {
            expect(stack.knowledge.heldReading()).toBeUndefined();
            expect((await stack.save(authed(BOTH))).response?.status).toBe(200);
            expect(stack.saveMetaItem).toHaveBeenCalledTimes(1);
            expect((await stack.moveIn(authed(BOTH))).response?.status).not.toBe(503);
            expect(stack.protocol.moveIntoPackage).toHaveBeenCalledTimes(1);
        } finally {
            await stack.kernel.shutdown();
        }
    });
});
