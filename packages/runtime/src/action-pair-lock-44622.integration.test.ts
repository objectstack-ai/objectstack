// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#44622, ADR-0150 D4, ADR-0010 §3.3] One app ships two actions of one name,
// on two objects, or on an object and on none, and a `_lock` on one of them.
// The lock binds that one: its namesake can be customized and its
// customization removed, and the locked one is refused whatever address the
// request uses. A real kernel on a SQLite file, both topologies, through the
// HTTP dispatcher; both orders of declaration, the lock on either side.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import { HttpDispatcher } from './http-dispatcher.js';

const CASE_MS = 60_000;
const APP = 'com.qa.app', CUSTOM = `${APP}.custom`;
/** An action on no object. */
const NONE = null;
type On = string | null;
const WHY = 'The author keeps this one as shipped.';
const LOCKED = '403 ITEM_LOCKED';
const MEMBER = { userId: 'u_admin', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };

interface Pair { readonly name: string; readonly order: readonly [On, On]; readonly locked: On; readonly open: On; readonly lock: string }
/** Both shapes, the lock on either side, both orders of declaration. */
const PAIRS: readonly Pair[] = ([['two_objects', 'qa_x', 'qa_y'], ['object_and_none', 'qa_x', NONE]] as const).flatMap(([shape, first, second]) =>
    ([[first, second], [second, first]] as const).flatMap(([locked, open], side) =>
        ([[locked, open], [open, locked]] as const).map((order, turn) => ({ name: `${shape}_${side}_${turn}`, order, locked, open, lock: 'full' }))));
/** A pair whose lock forbids one verb only. */
const ONE_VERB: readonly Pair[] = (['no_overlay', 'no_delete'] as const).map((lock) => ({ name: `one_verb_${lock}`, order: ['qa_x', 'qa_y'], locked: 'qa_x', open: 'qa_y', lock: lock.replace('_', '-') }));
const ALL = [...PAIRS, ...ONE_VERB];

const body = (name: string, on: On, says = 'shipped') => ({
    name, label: `${says} ${on ?? 'none'}`, type: 'script', ...(on === NONE ? {} : { objectName: on }),
    body: { language: 'js', source: `return { ran: '${says}' };`, capabilities: [] },
});
const lockOf = (lock: string) => ({ _lock: lock, _lockReason: WHY });
const objectOf = (name: string) => ({ name, label: name, sharingModel: 'private', fields: { name: { name: 'name', type: 'text', label: 'Name' } } });
const MANIFEST = {
    id: APP, name: 'app', namespace: 'qa', version: '1.0.0', type: 'app', objects: [objectOf('qa_x'), objectOf('qa_y'), objectOf('qa_z')],
    actions: [
        ...ALL.flatMap(({ name, order, locked, lock }) => order.map((on) => ({ ...body(name, on), ...(on === locked ? lockOf(lock) : {}) }))),
        { ...body('alone', 'qa_x'), ...lockOf('full') },
        body('free', 'qa_x'),
        ...['qa_x', 'qa_y'].map((on) => ({ ...body('both', on), ...lockOf('full') })),
    ],
};

interface Rig { kernel: ObjectKernel; engine: ObjectQL; dispatcher: HttpDispatcher; ctx: PluginContext; protocol: any }
async function boot(root: string, environmentId: string | undefined, manifest: any = MANIFEST): Promise<Rig> {
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(root, 'db.sqlite') }, useNullAsDefault: true }) as any, true);
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, rootDir: root, ...(environmentId ? { environmentId } : {}) } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine, ...(environmentId ? { environmentId, hydrateMetadataFromDb: true, bridgeLateManifests: true } : {}) } as any));
    let ctx: PluginContext | undefined;
    await kernel.use({
        name: 'qa.app', dependencies: ['com.objectstack.engine.objectql'],
        init: async (pluginCtx: PluginContext) => {
            ctx = pluginCtx;
            await pluginCtx.getService<{ register(m: unknown): void | Promise<void> }>('manifest').register(JSON.parse(JSON.stringify(manifest)));
        },
    } as Plugin);
    await kernel.bootstrap();
    await engine.syncSchemas();
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...MEMBER });
    return { kernel, engine, dispatcher, ctx: ctx!, protocol: kernel.getService('protocol') };
}
async function http(rig: Rig, method: string, path: string, sent?: unknown, query: Record<string, unknown> = {}) {
    try {
        const out: any = await rig.dispatcher.dispatch(method, path, sent, query, { request: new Request(`http://localhost/api/v1${path}`, { method }) } as any, '/api/v1');
        const answer = out.response?.body;
        return { status: out.response?.status as number, code: answer?.error?.code, message: answer?.error?.message, data: answer?.data ?? answer };
    } catch (err) {
        const thrown = resolveThrownHttpError(err);
        return { status: thrown.status, code: thrown.code, message: (err as Error).message, data: undefined as any };
    }
}
const said = ({ status, code }: { status: number; code?: string }) => (status === 200 ? '200' : `${status} ${code}`);
const custom = (name: string, on: On, says: string) => ({ ...body(name, on, says), overrides: { package: APP, basedOn: '1.0.0' } });
const AT = { package: CUSTOM };
const save = async (rig: Rig, name: string, sent: unknown, query: Record<string, unknown> = AT) => said(await http(rig, 'PUT', `/meta/action/${name}`, sent, query));
/** The doors the REST server mounts and the dispatcher does not: its own protocol call, answered as its error mapping answers. */
async function door(call: () => Promise<unknown>) {
    try {
        await call();
        return '200';
    } catch (err) {
        return said(resolveThrownHttpError(err));
    }
}
const item = (name: string, query: Record<string, unknown>) => ({ type: 'action', name, ...(query.package ? { packageId: query.package } : {}) });
const remove = (rig: Rig, name: string, query: Record<string, unknown> = AT) => door(() => rig.protocol.deleteMetaItem(item(name, query)));
const publish = (rig: Rig, name: string, query: Record<string, unknown> = AT) => door(() => rig.protocol.publishMetaItem(item(name, query)));
const rollback = (rig: Rig, name: string, toVersion: number, query: Record<string, unknown> = AT) => door(() => rig.protocol.rollbackMetaItem({ ...item(name, query), toVersion }));
const rowsOf = async (rig: Rig, name: string, state = 'active') =>
    ((await rig.engine.find('sys_metadata', { where: { type: 'action', name, state }, context: { isSystem: true } } as any)) as any[])
        .map((row) => (typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata));
const KERNELS = [
    { environmentId: 'env_local', title: 'a kernel with an environmentId' },
    { environmentId: undefined, title: 'a kernel with no environmentId' },
] as const;

describe('[#44622] the lock of an action binds that action only', () => {
    const priorHome = process.env.OS_HOME;
    let root: string;
    let rig: Rig | undefined;
    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'os-44622-'));
        process.env.OS_HOME = join(root, 'home');
    });
    afterEach(async () => {
        await rig?.kernel.shutdown();
        rig = undefined;
        if (priorHome === undefined) delete process.env.OS_HOME; else process.env.OS_HOME = priorHome;
        rmSync(root, { recursive: true, force: true });
    });
    const started = async (environmentId: string | undefined): Promise<Rig> => {
        rig = await boot(root, environmentId);
        expect((await http(rig, 'POST', `/packages/${APP}/ensure-customization`, {})).data).toMatchObject({ packageId: CUSTOM });
        return rig;
    };
    /** Stores a customization of the locked action past the gate, as one saved before its author locked it. */
    const storedBeforeTheLock = async (at: Rig, name: string, on: On, state: 'active' | 'draft' = 'active') => {
        const gate = at.protocol.assertLockAllowsWrite;
        at.protocol.assertLockAllowsWrite = async () => null;
        try {
            expect(await save(at, name, custom(name, on, 'earlier'), { ...AT, ...(state === 'draft' ? { mode: 'draft' } : {}) })).toBe('200');
        } finally {
            at.protocol.assertLockAllowsWrite = gate;
        }
    };

    describe.each(KERNELS)('$title', ({ environmentId }) => {
        it('the open one is saved, read, drafted, published, rolled back and removed; the locked one is refused', async () => {
            const at = await started(environmentId);
            const got: Record<string, unknown> = {};
            const want: Record<string, unknown> = {};
            for (const { name, locked, open } of PAIRS) {
                got[name] = {
                    saveLocked: await save(at, name, custom(name, locked, 'c')),
                    draftLocked: await save(at, name, custom(name, locked, 'c'), { ...AT, mode: 'draft' }),
                    saveOpen: await save(at, name, custom(name, open, 'first')),
                    saveOpenAgain: await save(at, name, custom(name, open, 'second')),
                    lockedOverOpen: await save(at, name, custom(name, locked, 'c')),
                    draftOpen: await save(at, name, custom(name, open, 'third'), { ...AT, mode: 'draft' }),
                    publishOpen: await publish(at, name),
                    rollbackOpen: await rollback(at, name, 1),
                    stored: (await rowsOf(at, name)).map((row) => [row.objectName ?? NONE, row.label]),
                    removeOpen: await remove(at, name),
                    left: (await rowsOf(at, name)).length,
                };
                want[name] = {
                    saveLocked: LOCKED, draftLocked: LOCKED, saveOpen: '200', saveOpenAgain: '200', lockedOverOpen: LOCKED,
                    draftOpen: '200', publishOpen: '200', rollbackOpen: '200', stored: [[open, `first ${open ?? 'none'}`]], removeOpen: '200', left: 0,
                };
            }
            expect(got).toEqual(want);
        }, CASE_MS);

        it('the locked one is refused through every address, and nothing is written', async () => {
            const at = await started(environmentId);
            for (const { name, locked, open } of PAIRS) {
                const { objectName: _on, ...unbound } = custom(name, locked, 'c') as Record<string, unknown>;
                const sent: Record<string, unknown> = {
                    'objectName': custom(name, locked, 'c'),
                    // The older key of the same thing, and the two words for no object.
                    'object': locked === NONE ? { ...unbound, objectName: 'global' } : { ...unbound, object: locked },
                    'wildcard or both keys': locked === NONE ? { ...unbound, objectName: '*' } : { ...unbound, objectName: locked, object: open ?? 'global' },
                    // The older key naming the open one: the package door reads an action on no object.
                    'older key, the open one': { ...unbound, [open === NONE ? 'objectName' : 'object']: open ?? 'global' },
                    // An object the app ships no action of the name on.
                    'another object': { ...unbound, objectName: 'qa_z' },
                    // Two answers in one body: the envelope's and the body's own.
                    'an envelope around the other': { ...custom(name, locked, 'c'), metadata: custom(name, open, 'c') },
                    'the other around an envelope': { ...custom(name, open, 'c'), metadata: custom(name, locked, 'c') },
                };
                const got: Record<string, unknown> = {};
                for (const [how, body] of Object.entries(sent)) {
                    got[how] = [await save(at, name, body), await save(at, name, body, { package: APP }), await save(at, name, body, {})];
                }
                // At the app's own address, and at none, the sealed base refuses first. So does an
                // address at the customization package the app ships no action of the name on.
                const sealed = '403 NOT_OVERRIDABLE';
                const at3 = (first: string) => [first, sealed, sealed];
                expect(got, name).toEqual({
                    'objectName': at3(LOCKED),
                    'object': at3(open === NONE ? LOCKED : sealed),
                    'wildcard or both keys': at3(locked === NONE ? sealed : LOCKED),
                    'older key, the open one': at3(locked === NONE ? LOCKED : sealed),
                    'another object': at3(sealed),
                    'an envelope around the other': at3(LOCKED),
                    'the other around an envelope': at3(LOCKED),
                });
                // A delete names no object: with no row stored, either lock binds.
                expect(await remove(at, name), name).toBe(LOCKED);
                expect(await rowsOf(at, name), name).toEqual([]);
                expect(await rowsOf(at, name, 'draft'), name).toEqual([]);
            }
        }, CASE_MS);

        it('a request that names no object of a pair on two objects is refused', async () => {
            const at = await started(environmentId);
            for (const { name } of PAIRS.filter(({ order }) => !order.includes(NONE))) {
                expect(await save(at, name, custom(name, NONE, 'c')), name).toBe('403 NOT_OVERRIDABLE');
                expect(await remove(at, name), name).toBe(LOCKED);
                expect(await rollback(at, name, 1), name).not.toBe('200');
                expect(await rowsOf(at, name), name).toEqual([]);
            }
        }, CASE_MS);

        it('a customization of the locked one, stored before the lock, is neither removed nor replaced', async () => {
            const at = await started(environmentId);
            for (const { name, locked, open } of PAIRS) {
                await storedBeforeTheLock(at, name, locked);
                expect(await save(at, name, custom(name, open, 'c')), name).toBe(LOCKED);
                expect(await save(at, name, custom(name, open, 'c'), { ...AT, mode: 'draft' }), name).toBe(LOCKED);
                expect(await remove(at, name), name).toBe(LOCKED);
                expect(await rollback(at, name, 1), name).toBe(LOCKED);
                expect((await rowsOf(at, name)).map((row) => [row.objectName ?? NONE, row.label]), name).toEqual([[locked, `earlier ${locked ?? 'none'}`]]);
            }
        }, CASE_MS);

        it('a draft of the locked one is not published, nor a version of it restored over the open one', async () => {
            const at = await started(environmentId);
            for (const { name, locked } of PAIRS) {
                await storedBeforeTheLock(at, name, locked, 'draft');
                expect(await publish(at, name), name).toBe(LOCKED);
                expect(await rowsOf(at, name), name).toEqual([]);
            }
        }, CASE_MS);

        it('a version of the locked one is not restored over the open one, and the open one\'s own is', async () => {
            const at = await started(environmentId);
            for (const { name, locked, open } of PAIRS) {
                // Version 1 is the locked one's, stored before its lock; the open one's then took the row.
                const gate = at.protocol.assertLockAllowsWrite;
                at.protocol.assertLockAllowsWrite = async () => null;
                expect(await save(at, name, custom(name, locked, 'earlier')), name).toBe('200');
                expect(await save(at, name, custom(name, open, 'later')), name).toBe('200');
                at.protocol.assertLockAllowsWrite = gate;
                expect(await rollback(at, name, 1), name).toBe(LOCKED);
                expect(await rollback(at, name, 2), name).toBe('200');
                expect((await rowsOf(at, name)).map((row) => row.label), name).toEqual([`later ${open ?? 'none'}`]);
            }
        }, CASE_MS);

        it('a by-name read and the list say of each action what its own lock says', async () => {
            const at = await started(environmentId);
            const flags = (read: any) => ({ on: (read.item ?? read.effective)?.objectName ?? NONE, body: (read.item ?? read.effective)?._lock ?? 'none', lock: read.lock, why: read.lockReason, editable: read.editable, deletable: read.deletable });
            expect(await save(at, 'free', custom('free', 'qa_x', 'c'))).toBe('200');
            for (const { name, order, locked, open } of PAIRS) {
                // The one by-name reads answer: on no object, else the one declared last.
                const served = order.includes(NONE) ? NONE : order[1];
                const isLocked = served === locked;
                const item = isLocked ? { on: served, body: 'full', why: WHY } : { on: served, body: 'none', why: undefined };
                // An action nobody customized is sealed at every address, lock or none: its reason tells them apart.
                for (const where of [{}, { packageId: APP }, { packageId: CUSTOM }]) {
                    const expected = { ...item, lock: 'full', editable: false, deletable: false };
                    const at3 = `${name} ${JSON.stringify(where)}`;
                    expect(flags(await at.protocol.getMetaItem({ type: 'action', name, ...where })), at3).toEqual(expected);
                    expect(flags(await at.protocol.getMetaItemLayered({ type: 'action', name, ...where })), at3).toEqual(expected);
                }
                for (const where of [{}, { packageId: APP }]) {
                    const listed = (await at.protocol.getMetaItems({ type: 'action', ...where })).items.filter((entry: any) => entry.name === name);
                    expect(Object.fromEntries(listed.map((entry: any) => [entry.objectName ?? 'none', entry._lock ?? 'none'])), name)
                        .toEqual({ [locked ?? 'none']: 'full', [open ?? 'none']: 'none' });
                }
                // Customized, the open one is what the name answers, and it says what an unlocked action says.
                expect(await save(at, name, custom(name, open, 'c')), name).toBe('200');
                // ...and the locked one beside it is as its author shipped it.
                const beside = (await at.protocol.getMetaItems({ type: 'action' })).items.filter((entry: any) => entry.name === name);
                expect(Object.fromEntries(beside.map((entry: any) => [entry.objectName ?? 'none', [entry.label, entry._lock ?? 'none']])), name)
                    .toEqual({ [locked ?? 'none']: [`shipped ${locked ?? 'none'}`, 'full'], [open ?? 'none']: [`c ${open ?? 'none'}`, 'none'] });
                for (const where of [{}, { packageId: CUSTOM }]) {
                    const { on, ...says } = flags(await at.protocol.getMetaItem({ type: 'action', name, ...where }));
                    const { on: _free, ...free } = flags(await at.protocol.getMetaItem({ type: 'action', name: 'free', ...where }));
                    expect([on, says], name).toEqual([open, free]);
                }
            }
        }, CASE_MS);

        it('a lock that forbids one verb forbids that verb of its own action', async () => {
            const at = await started(environmentId);
            for (const { name, locked, open, lock } of ONE_VERB) {
                expect(await save(at, name, custom(name, open, 'c')), name).toBe('200');
                expect(await remove(at, name), name).toBe('200');
                expect(await save(at, name, custom(name, locked, 'c')), name).toBe(lock === 'no-delete' ? '200' : LOCKED);
                if (lock === 'no-delete') expect(await remove(at, name), name).toBe(LOCKED);
            }
        }, CASE_MS);

        it('an app\'s one action of a name, and a pair locked alike, answer as before', async () => {
            const at = await started(environmentId);
            for (const [name, on] of [['alone', 'qa_x'], ['both', 'qa_x'], ['both', 'qa_y']] as const) {
                expect(await save(at, name, custom(name, on, 'c')), `${name} ${on}`).toBe(LOCKED);
                expect(await remove(at, name), name).toBe(LOCKED);
            }
        }, CASE_MS);
    });
});
