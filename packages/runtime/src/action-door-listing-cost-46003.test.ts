// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46003] What `POST /actions/:object/:action` reads of the environment before
// it runs an action does not grow with the objects and actions the environment
// holds, and the answer is the one the whole listings give.
//
// The cost is counted, not timed: the items the protocol lists for one press,
// and the artifacts it looks up to list them.
//
// The answer is compared. Every press below is made twice, once as the door
// asks (`names`, `namesOf`) and once through a protocol that knows neither and
// answers the whole listings, as before this change. The two answers must be
// equal, and the expected one is stated beside them. The presses follow one
// environment through an install, a disable, an enable, a publish, a write by
// another server and an uninstall, on the two served topologies.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import { HttpDispatcher } from './http-dispatcher.js';
import { handlerOwnerNames, routedObjectNames } from './action-door-listings.js';

const CALLER = { userId: 'u_cost', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: [] };
const OBJECT = 'topa_obj';
const TOPA = 'com.qa.topa';
const TOPB = 'com.qa.topb';
const fields = { name: { name: 'name', type: 'text', label: 'Name' } };
const act = (name: string, target: string, extra: Record<string, unknown> = {}) => ({ name, label: name, type: 'script', target, ...extra });
const gate = { requiredPermissions: ['qa_gate'] };

/** The app of the card (one object, one embedded action), its other actions, and `more` objects of two actions each. */
const topa = (more = 0) => ({
    id: TOPA, name: 'topa', namespace: 'topa', version: '1.0.0', type: 'app',
    objects: [
        { name: OBJECT, label: 'Object', fields, actions: [act('approve', 'approve')] },
        ...Array.from({ length: more }, (_, i) => ({ name: `topa_more_${i}`, label: `More ${i}`, fields })),
    ],
    actions: [
        act('topa_note', 'shared_note', { objectName: OBJECT }),
        act('topa_sweep', 'shared_sweep'),
        ...Array.from({ length: more }, (_, i) => ['a', 'b'].map((n) => act(`topa_more_${i}_${n}`, `more_${i}_${n}`, { objectName: `topa_more_${i}` }))).flat(),
    ],
});
/** A second holder of `approve`, and a gated owner of the handler `topa_note` runs. */
const topb = {
    id: TOPB, name: 'topb', namespace: 'topb', version: '1.0.0', type: 'app',
    dependencies: { [TOPA]: '^1.0.0' },
    objects: [{ name: 'topb_obj', label: 'Other', fields }],
    actions: [act('approve', 'approve', { objectName: OBJECT }), act('topb_audit', 'shared_note', { objectName: OBJECT, ...gate })],
};

/** The `manifest` service door a package registers through. */
interface ManifestDoor { register(artifact: unknown): Promise<void> | void }

interface Booted { kernel: ObjectKernel; engine: ObjectQL; protocol: any; root: string }

async function bootKernel(environmentId: string | undefined, app: unknown): Promise<Booted> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const root = mkdtempSync(join(tmpdir(), 'os-action-door-cost-'));
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    if (environmentId === undefined) {
        await kernel.use(new MetadataPlugin({ watch: false, rootDir: root }));
        await kernel.use(new ObjectQLPlugin({ ql: engine }));
    } else {
        const artifact = join(root, 'objectstack.json');
        writeFileSync(artifact, JSON.stringify({
            manifest: { id: 'com.qa.empty', name: 'empty', version: '0.0.0', type: 'app' },
            objects: [], views: [], apps: [], flows: [], requires: [],
        }));
        await kernel.use(new MetadataPlugin({
            watch: false, artifactWatch: false, environmentId,
            artifactSource: { mode: 'local-file', path: artifact }, rootDir: root,
        } as any));
        await kernel.use(new ObjectQLPlugin({ ql: engine, environmentId, hydrateMetadataFromDb: true }));
    }
    const host: Plugin = {
        name: 'qa.cost-host',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (ctx: PluginContext) => { await ctx.getService<ManifestDoor>('manifest').register(app); },
    };
    await kernel.use(host);
    await kernel.bootstrap();
    await engine.syncSchemas();
    engine.registerAction(OBJECT, 'approve', async () => ({ from: TOPA }), `app:${TOPA}`);
    // Host code, no package's own: every declaration that dispatches to it owns it.
    engine.registerAction(OBJECT, 'shared_note', async () => ({ from: 'note' }));
    engine.registerAction('global', 'shared_sweep', async () => ({ from: 'sweep' }));
    engine.registerAction(OBJECT, 'loose_impl', async () => ({ from: 'loose' }));
    return { kernel, engine, protocol: await kernel.getServiceAsync('protocol'), root };
}

async function shutdown(booted: Booted | undefined) {
    if (!booted) return;
    if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
    rmSync(booted.root, { recursive: true, force: true });
}

interface Answer { status?: number; code?: unknown; message: string; data: unknown }

async function press({ kernel }: Booted, path: string): Promise<Answer> {
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
    const request = new Request(`http://localhost/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    try {
        const out: any = await dispatcher.dispatch('POST', path, {}, {}, { request } as any, '/api/v1');
        const { body, status } = out.response;
        return { status, code: body?.error?.code ?? body?.code, message: String(body?.error?.message ?? body?.error ?? body?.message ?? ''), data: body?.data };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { status: thrown.status, code: thrown.code, message: String((e as Error)?.message ?? ''), data: undefined };
    }
}

type ListRead = (request: { type: string; names?: string[] }, options?: any) => Promise<{ items: any[] }>;

/** Runs `during` with the protocol's `getMetaItems` replaced; `read` is the real one. */
async function withListing<T>({ protocol }: Booted, replaced: (read: ListRead) => ListRead, during: () => Promise<T>): Promise<T> {
    const read: ListRead = protocol.getMetaItems;
    protocol.getMetaItems = replaced((...args) => read.apply(protocol, args));
    try {
        return await during();
    } finally {
        protocol.getMetaItems = read;
    }
}

/** A protocol that knows neither `names` nor `namesOf`: the listings the door read before. */
const wholeListings = (read: ListRead): ListRead => (request, options) =>
    read({ type: request.type }, options === undefined ? undefined : { diagnostics: options.diagnostics });

/** One press, answered alike by the door's own reading and by the whole listings. */
async function pressBothWays(booted: Booted, path: string): Promise<Answer> {
    const asked = await press(booted, path);
    const whole = await withListing(booted, wholeListings, () => press(booted, path));
    expect(asked, `${path}: the answer the whole listings give`).toEqual(whole);
    return asked;
}

const APPROVE = `/actions/${OBJECT}/approve`;
const NOTE = `/actions/${OBJECT}/topa_note`;
const LOOSE = `/actions/${OBJECT}/qa_loose`;
const SWEEP = '/actions/global/topa_sweep';

const SHAPES = [
    { shape: 'environmentId env_local (createStandaloneStack)', environmentId: 'env_local' },
    { shape: 'no environmentId', environmentId: undefined },
] as const;

describe.each(SHAPES)('[#46003] what one press reads, on a kernel with $shape', ({ environmentId }) => {
    let small: Booted | undefined;
    let large: Booted | undefined;
    beforeAll(async () => {
        small = await bootKernel(environmentId, topa());
        large = await bootKernel(environmentId, topa(200));
    }, 240_000);
    afterAll(async () => { await shutdown(small); await shutdown(large); });

    /** The items the protocol lists for one press, and the artifacts it looks up to list them. */
    async function costOf(booted: Booted, path: string, reading: (read: ListRead) => ListRead = (read) => read) {
        let items = 0;
        const lookups = vi.spyOn(booted.engine.registry as any, 'getArtifactItem');
        try {
            const answer = await withListing(booted, (read) => reading(async (...args) => {
                const listed = await read(...args);
                items += listed.items.length;
                return listed;
            }), () => press(booted, path));
            expect(answer.status, answer.message).toBe(200);
            return { items, lookups: lookups.mock.calls.length };
        } finally {
            lookups.mockRestore();
        }
    }

    it.each([['an action on its object', APPROVE], ['an action beside it', NOTE], ['an object-less action', SWEEP]])(
        '%s: 200 more objects and 400 more actions add no item and no lookup', async (_label, path) => {
            const ofSmall = await costOf(small!, path);
            expect(ofSmall.items, 'the door reads the listings (anti-vacuity)').toBeGreaterThan(0);
            expect(await costOf(large!, path)).toEqual(ofSmall);
        });

    it('CONTROL — the whole listings add every one of them, more than once', async () => {
        const [ofSmall, ofLarge] = [await costOf(small!, APPROVE, wholeListings), await costOf(large!, APPROVE, wholeListings)];
        expect(ofLarge.items - ofSmall.items).toBeGreaterThanOrEqual(600);
        expect(ofLarge.lookups - ofSmall.lookups).toBeGreaterThanOrEqual(600);
    });
});

describe.each(SHAPES)('[#46003] who may press what, from one press to the next, on a kernel with $shape', ({ environmentId }) => {
    let booted: Booted;
    beforeAll(async () => { booted = await bootKernel(environmentId, topa(3)); }, 120_000);
    afterAll(() => shutdown(booted));

    const ran = (from: string) => (answer: Answer) => {
        expect(answer.status, answer.message).toBe(200);
        expect(JSON.stringify(answer.data)).toContain(from);
    };
    const refused = (status: number, code: string, ...named: string[]) => (answer: Answer) => {
        expect([answer.status, answer.code], answer.message).toEqual([status, code]);
        for (const name of named) expect(answer.message).toContain(name);
    };
    const layRow = (type: string, item: { name: string }) => booted.engine.insert('sys_metadata', {
        type, name: item.name, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge',
        state: 'active', version: 1, metadata: JSON.stringify(item),
    }, { context: { isSystem: true } } as any);

    it('one holder: its actions run', async () => {
        ran(TOPA)(await pressBothWays(booted, APPROVE));
        ran('note')(await pressBothWays(booted, NOTE));
        ran('sweep')(await pressBothWays(booted, SWEEP));
        refused(404, 'RESOURCE_NOT_FOUND')(await pressBothWays(booted, `/actions/${OBJECT}/nowhere`));
    });

    it('a second package is installed: the pair is refused naming both, and its gate stands on the shared handler', async () => {
        await booted.kernel.getService<ManifestDoor>('manifest').register(topb);
        await booted.engine.syncSchemas();
        booted.engine.registerAction(OBJECT, 'approve', async () => ({ from: TOPB }), `app:${TOPB}`);
        refused(409, 'RESOURCE_CONFLICT', TOPA, TOPB)(await pressBothWays(booted, APPROVE));
        refused(403, 'PERMISSION_DENIED')(await pressBothWays(booted, NOTE));
    });

    it('it is disabled: the first holder\'s action runs again, and its gate on the shared handler still stands', async () => {
        booted.engine.registry.disablePackage(TOPB);
        ran(TOPA)(await pressBothWays(booted, APPROVE));
        refused(403, 'PERMISSION_DENIED')(await pressBothWays(booted, NOTE));
    });

    it('it is enabled: refused again; the first one is disabled: nothing of its object runs', async () => {
        booted.engine.registry.enablePackage(TOPB);
        refused(409, 'RESOURCE_CONFLICT', TOPA, TOPB)(await pressBothWays(booted, APPROVE));
        booted.engine.registry.disablePackage(TOPA);
        expect((await pressBothWays(booted, APPROVE)).status).toBe(404);
        expect((await pressBothWays(booted, SWEEP)).status).not.toBe(200);
        booted.engine.registry.enablePackage(TOPA);
        refused(409, 'RESOURCE_CONFLICT', TOPA, TOPB)(await pressBothWays(booted, APPROVE));
    });

    it('it is uninstalled: one holder again, and its gate is gone', async () => {
        await booted.protocol.deletePackage({ packageId: TOPB });
        // The runtime host withdraws an uninstalled package's handlers; this one composes none.
        booted.engine.removeActionsByPackage(`app:${TOPB}`);
        ran(TOPA)(await pressBothWays(booted, APPROVE));
        ran('note')(await pressBothWays(booted, NOTE));
    });

    it('a publish gates an authored action: the next press is refused', async () => {
        const loose = act('qa_loose', 'loose_impl', { objectName: OBJECT });
        await layRow('action', loose);
        await booted.protocol.saveMetaItem({ type: 'action', name: loose.name, item: loose });
        ran('loose')(await pressBothWays(booted, LOOSE));
        await booted.protocol.saveMetaItem({ type: 'action', name: loose.name, item: { ...loose, ...gate } });
        refused(403, 'PERMISSION_DENIED')(await pressBothWays(booted, LOOSE));
        await booted.protocol.saveMetaItem({ type: 'action', name: loose.name, item: loose });
        ran('loose')(await pressBothWays(booted, LOOSE));
    });

    it('a row another server wrote gates the handlers it owns, on an object and object-less, whatever its name', async () => {
        await layRow('action', act('qa_other_note', 'shared_note', { objectName: OBJECT, ...gate }));
        await layRow('action', act('qa_other_sweep', 'shared_sweep', gate));
        refused(403, 'PERMISSION_DENIED')(await pressBothWays(booted, NOTE));
        refused(403, 'PERMISSION_DENIED')(await pressBothWays(booted, SWEEP));
        ran(TOPA)(await pressBothWays(booted, APPROVE));
    });

    it('two package-less actions of one name, on two objects, beside a stored row: each address answers as the whole listings do', async () => {
        for (const objectName of ['topa_more_0', OBJECT]) booted.engine.registry.registerItem('action', act('qa_twice', 'loose_impl', { objectName }), 'name');
        booted.engine.registerAction('topa_more_0', 'loose_impl', async () => ({ from: 'loose' }));
        // The list folds the two into one, so the other one's address answers nothing.
        expect((await pressBothWays(booted, `/actions/_env/${OBJECT}/qa_twice`)).status).toBe(404);
        ran('loose')(await pressBothWays(booted, '/actions/_env/topa_more_0/qa_twice'));
    });

    it('the objects are read a second time and that read fails: the press is answered as when it does not', async () => {
        booted.engine.registerAction('global', 'shared_late', async () => ({ from: 'late' }));
        await layRow('action', act('qa_late', 'shared_late'));
        await layRow('object', { name: 'qa_late_obj', label: 'Late', fields, actions: [act('qa_late_owner', 'shared_late', gate)] } as { name: string });
        const LATE = '/actions/global/qa_late';
        let reads = 0;
        const secondFails = (read: ListRead): ListRead => async (request, options) => {
            if (request.type === 'object' && options?.namesOf && ++reads === 2) throw new Error('the store is down');
            return read(request, options);
        };
        const answer = await withListing(booted, secondFails, () => press(booted, LATE));
        refused(403, 'PERMISSION_DENIED')(answer);
        expect(reads, 'a row held by the store alone is named by the actions only, so the objects are read again').toBe(environmentId === undefined ? 1 : 2);
        expect(answer).toEqual(await pressBothWays(booted, LATE));
    });

    it('a listing that cannot be read is refused 503, whichever half of the reading fails', async () => {
        const failing = (type: string) => (read: ListRead): ListRead => async (request, options) => {
            if (request.type === type) throw new Error('the store is down');
            return read(request, options);
        };
        for (const type of ['object', 'action']) {
            refused(503, 'SERVICE_UNAVAILABLE', 'the store is down')(await withListing(booted, failing(type), () => press(booted, APPROVE)));
        }
    });

    it('a `namesOf` that throws answers what a failed read of that listing answers', async () => {
        const down = new Error('the owners could not be picked');
        // The handler an authored action's row registered: its owners are rows, so an unread plane refuses.
        booted.engine.registerAction(OBJECT, 'qa_other_note', async () => ({ from: 'authored' }), 'metadata-service');
        await layRow('action', act('qa_via_row', 'qa_other_note', { objectName: OBJECT }));
        const failedRead = (read: ListRead): ListRead => async (request, options) => {
            if (options?.namesOf) throw down;
            return read(request, options);
        };
        const failedPick = (read: ListRead): ListRead => (request, options) =>
            read(request, options?.namesOf ? { ...options, namesOf: () => { throw down; } } : options);
        // The row owning the sweep's handler is held in memory where the rows read are registered.
        const sweep = environmentId === undefined ? 403 : 200;
        for (const [path, status] of [[`/actions/${OBJECT}/qa_via_row`, 503], [APPROVE, 200], [SWEEP, sweep]] as const) {
            const answer = await withListing(booted, failedPick, () => press(booted, path));
            expect(answer).toEqual(await withListing(booted, failedRead, () => press(booted, path)));
            expect([path, answer.status], answer.message).toEqual([path, status]);
        }
    });

    it('a stored action that cannot be parsed refuses the press, as the whole listings do', async () => {
        await booted.engine.insert('sys_metadata', {
            type: 'action', name: 'qa_corrupt', namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge',
            state: 'active', version: 1, metadata: '{"name":',
        }, { context: { isSystem: true } } as any);
        const answer = await pressBothWays(booted, APPROVE);
        expect(answer.status, answer.message).toBe(503);
    });
});

describe('[#46003] the names an owner of a handler can have', () => {
    const embedding = (name: string, ...actions: unknown[]) => ({ name, actions });

    it('are those of the declarations that reach it, by name or by target, and of no other', () => {
        const owners = handlerOwnerNames('global:sweep', { objects: [embedding('a', act('held', 'sweep'))], actions: [act('sweep', 'elsewhere')] });
        expect([...owners.actions([act('listed', 'sweep'), act('other', 'other_impl'), { name: 7, target: 'sweep' }, null])].sort())
            .toEqual(['held', 'listed', 'sweep']);
    });

    it('keep an object that embeds an action of such a name, whatever handler that one names', () => {
        const owners = handlerOwnerNames('global:sweep', { objects: [], actions: [act('purge', 'sweep')] });
        const kept = owners.objects([embedding('same', act('purge', 'its_own')), embedding('reaches', act('x', 'sweep')), embedding('not', act('y', 'y'))]);
        expect([...kept].sort()).toEqual(['reaches', 'same']);
        expect(owners.objectsMissedAName()).toBe(false);
        expect(owners.actions([]).has('x'), 'a name found on an object is kept among the actions').toBe(true);
        owners.actions([act('late', 'sweep')]);
        expect(owners.objectsMissedAName(), 'an owner only the actions named').toBe(true);
    });

    it('miss nothing when the listing was read whole', () => {
        const owners = handlerOwnerNames('global:sweep', { objects: [], actions: [] });
        owners.actions([act('late', 'sweep')]);
        expect(owners.objectsMissedAName()).toBe(false);
    });

    it('a route reaches the actions embedded in its object and under the object-less key', () => {
        expect(routedObjectNames(OBJECT)).toEqual([OBJECT, 'global', '*']);
        expect(routedObjectNames('global')).toEqual(['global', '*']);
    });
});
