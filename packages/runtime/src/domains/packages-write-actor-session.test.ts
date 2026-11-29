// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#28414] The package write doors record the request's authenticated user on
 * the history rows and package commits their protocol call writes — never a
 * name the request body supplies.
 *
 * Measured before this change, driving `dispatch()`: each door below passed
 * `body.actor` straight into its protocol request, so a caller holding
 * `manage_metadata` who sent `{ actor: 'u_someone_else' }` had the protocol
 * stamp `u_someone_else` into `sys_metadata_history.recorded_by` and the
 * package commit. The single-item door already took the session identity
 * (`RestServer.resolveMetaWriteActor`); these doors now read the same
 * identity through the one helper the publish-drafts door already used,
 * `resolvePackageWriteActor`.
 *
 * Both halves per door: the session user is what the protocol receives when
 * the body names another user, and a caller with no user id (a system
 * context) keeps the actor-less fallback — no `actor` key, so the protocol
 * records `null` (#4556) — whether or not its body names one.
 *
 * The publish-drafts door's own `publishPackageDrafts` call is not pinned
 * here (#28406 pinned it beside the door); its ADR-0045 visibility flip,
 * which re-saves each `_unpublished` app through `saveMetaItem`, is.
 */

import { describe, it, expect, vi } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { HttpDispatcher } from '../http-dispatcher.js';
import { PACKAGE_STATE_UNINSTALL_CLEANUP } from '../package-state-host-store.js';
// Paid during collection, not inside a case's clock: the package-state store's
// `standalone-stack.ts` loads it lazily.
import '@objectstack/metadata';

const PKG = 'com.acme.app';
const SESSION_USER = 'u_author';
const SPOOFED = 'u_someone_else';

/** Admitted by the write doors' capability gate. */
const AUTHOR = { userId: SESSION_USER, isSystem: false, systemPermissions: ['manage_metadata', 'studio.access'] };
/** A system context: admitted by `isSystem`, and no user id to record. */
const SYSTEM = { isSystem: true, systemPermissions: [] as string[] };

/**
 * The dispatcher over a REAL registry holding one installed, writable package
 * and a recording protocol: each door's protocol call is a spy, so "what was
 * recorded" is the request that spy received.
 */
function boot(caller: Record<string, unknown>) {
    const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (registry as any).logLevel = 'silent';
    registry.installPackage({ id: PKG, name: PKG, namespace: 'app', version: '1.0.0', type: 'app' } as any, 'authored');
    const protocol = {
        discardPackageDrafts: vi.fn(async (_r: any) => ({ success: true, discardedCount: 1, failedCount: 0, discarded: [], failed: [] })),
        revertCommit: vi.fn(async (_r: any) => ({ success: true })),
        rollbackToPackageCommit: vi.fn(async (_r: any) => ({ success: true, revertedCommits: [], failed: [] })),
        duplicatePackage: vi.fn(async (r: any) => ({ success: true, copiedCount: 0, failedCount: 0, targetPackageId: r.targetPackageId, copied: [], failed: [] })),
        moveIntoPackage: vi.fn(async (r: any) => ({ outcome: 'moved', targetPackageId: r.targetPackageId, moved: [], refused: [] })),
        // [#31023] Its outcome names the runtime's disable-record cleanup, so the
        // door leaves the record to the verb and writes no state file here.
        deletePackage: vi.fn(async (_r: any) => ({
            success: true, deletedCount: 1, failedCount: 0, deleted: [], failed: [],
            cleanups: [{ name: PACKAGE_STATE_UNINSTALL_CLEANUP, success: true, removed: 0 }],
        })),
    };
    const services: Record<string, unknown> = { objectql: { registry }, protocol };
    const get = (n: string) => services[n] ?? null;
    const kernel: any = { context: { getService: get, trigger: vi.fn() }, getService: get, getServiceAsync: async (n: string) => get(n) };
    const dispatcher = new HttpDispatcher(kernel);
    // The seam `dispatch()` resolves identity through (as the sibling dispatch-level pins do).
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...caller });
    return { dispatcher, protocol };
}

type Protocol = ReturnType<typeof boot>['protocol'];

interface Door {
    door: string;
    path: string;
    /** The door's own body, without any `actor`. */
    body: Record<string, unknown>;
    act: keyof Protocol;
}

const DOORS: Door[] = [
    { door: 'POST /packages/:id/discard-drafts', path: `/packages/${PKG}/discard-drafts`, body: {}, act: 'discardPackageDrafts' },
    { door: 'POST /packages/:id/commits/:c/revert', path: `/packages/${PKG}/commits/c_1/revert`, body: {}, act: 'revertCommit' },
    { door: 'POST /packages/:id/rollback', path: `/packages/${PKG}/rollback`, body: { commitId: 'c_1' }, act: 'rollbackToPackageCommit' },
    // [#38150] `adopt-orphans` retired. The move door that replaced it records the
    // session user too, but its strict body refuses an `actor` key outright (400):
    // its own describe below.
    { door: 'POST /packages/:id/duplicate', path: `/packages/${PKG}/duplicate`, body: { targetPackageId: 'com.acme.copy' }, act: 'duplicatePackage' },
];

async function post(caller: Record<string, unknown>, door: Door, body: Record<string, unknown>) {
    const { dispatcher, protocol } = boot(caller);
    const res = await dispatcher.dispatch('POST', door.path, body, {}, { request: { headers: {} } } as any);
    const status = res.response?.status ?? (res.handled ? 200 : 0);
    expect(status, `expected 200, got ${JSON.stringify(res.response)}`).toBe(200);
    const spy = protocol[door.act];
    expect(spy).toHaveBeenCalledTimes(1);
    return spy.mock.calls[0][0] as Record<string, unknown>;
}

describe.each(DOORS)('[#28414] $door records the session user, never a body actor', (door) => {
    it('a body naming another user records the session user', async () => {
        const request = await post(AUTHOR, door, { ...door.body, actor: SPOOFED });
        expect(request.actor).toBe(SESSION_USER);
    });

    it('a body naming no one records the session user too', async () => {
        const request = await post(AUTHOR, door, { ...door.body });
        expect(request.actor).toBe(SESSION_USER);
    });

    it('a system context keeps the actor-less fallback, whatever its body names', async () => {
        const plain = await post(SYSTEM, door, { ...door.body });
        expect(plain).not.toHaveProperty('actor');
        const named = await post(SYSTEM, door, { ...door.body, actor: SPOOFED });
        expect(named).not.toHaveProperty('actor');
    });
});

/**
 * [#28414, #38150] `POST /packages/:id/move-in`, the door that replaced
 * `adopt-orphans`, hands the protocol the session user as the move's actor:
 * the package commit and each history row the move writes are credited to the
 * caller. Its body is strict (`MoveIntoPackageRequestSchema`), so where the
 * other doors IGNORE a body `actor`, this one REFUSES it: 400, and the
 * protocol is never called.
 */
describe('[#28414] POST /packages/:id/move-in records the session user, and refuses a body actor', () => {
    const PATH = `/packages/${PKG}/move-in`;
    const ITEMS = [{ type: 'flow', name: 'loose_flow' }];

    async function move(caller: Record<string, unknown>, body: Record<string, unknown>) {
        const { dispatcher, protocol } = boot(caller);
        const res = await dispatcher.dispatch('POST', PATH, body, {}, { request: { headers: {} } } as any);
        return { res, protocol, status: res.response?.status ?? (res.handled ? 200 : 0) };
    }

    it('a signed-in caller\'s move hands the protocol the session user as its actor', async () => {
        const { status, protocol, res } = await move(AUTHOR, { items: ITEMS });
        expect(status, JSON.stringify(res.response)).toBe(200);
        expect(protocol.moveIntoPackage).toHaveBeenCalledTimes(1);
        expect(protocol.moveIntoPackage.mock.calls[0][0]).toEqual({ targetPackageId: PKG, items: ITEMS, actor: SESSION_USER });
    });

    it('so does a dry run', async () => {
        const { status, protocol } = await move(AUTHOR, { items: ITEMS, dryRun: true });
        expect(status).toBe(200);
        expect(protocol.moveIntoPackage.mock.calls[0][0]).toEqual({ targetPackageId: PKG, items: ITEMS, dryRun: true, actor: SESSION_USER });
    });

    it('CONTROL: a system context sends no actor — none is invented', async () => {
        const { status, protocol } = await move(SYSTEM, { items: ITEMS });
        expect(status).toBe(200);
        expect(protocol.moveIntoPackage.mock.calls[0][0]).toEqual({ targetPackageId: PKG, items: ITEMS });
        expect(protocol.moveIntoPackage.mock.calls[0][0]).not.toHaveProperty('actor');
    });

    it.each([
        ['another user', SPOOFED],
        ['the session user itself', SESSION_USER],
    ])('a body actor naming %s answers 400, located at the key, and the protocol is never called', async (_label, actor) => {
        const { status, protocol, res } = await move(AUTHOR, { items: ITEMS, actor });
        expect(status).toBe(400);
        const error = (res.response as any)?.body?.error;
        expect(error?.message).toMatch(/^Invalid move-in body — /);
        expect(error?.message).toContain('actor');
        expect(protocol.moveIntoPackage).not.toHaveBeenCalled();
    });
});

describe('[#28414] the publish-drafts visibility flip re-saves each app as the session user', () => {
    function makeDoor(executionContext: Record<string, unknown>) {
        const publishPackageDrafts = vi.fn().mockResolvedValue({
            success: true, outcome: 'published', publishedCount: 0, failedCount: 0, published: [], failed: [],
            seedApplied: { success: true, inserted: 0 },
        });
        const getMetaItems = vi.fn().mockResolvedValue({ items: [{ name: 'hidden_app', label: 'Hidden', _unpublished: true }] });
        const saveMetaItem = vi.fn().mockResolvedValue({ success: true });
        const services: Record<string, unknown> = {
            protocol: { publishPackageDrafts, getMetaItems, saveMetaItem },
            objectql: { registry: { getAllPackages: () => [] } },
        };
        const kernel: any = {
            getService: (name: string) => (name in services ? Promise.resolve(services[name]) : null),
            context: { getService: () => null, trigger: vi.fn() },
        };
        const context = { request: {}, executionContext } as any;
        return { dispatcher: new HttpDispatcher(kernel), saveMetaItem, context };
    }

    async function flip(executionContext: Record<string, unknown>, body: Record<string, unknown>) {
        const { dispatcher, saveMetaItem, context } = makeDoor(executionContext);
        const { response } = await dispatcher.handlePackages(`/${PKG}/publish-drafts`, 'POST', body, {}, context);
        expect((response as any)?.status).toBe(200);
        expect(((response as any)?.body?.data ?? (response as any)?.body)?.unhiddenApps).toEqual(['hidden_app']);
        expect(saveMetaItem).toHaveBeenCalledTimes(1);
        return saveMetaItem.mock.calls[0][0] as Record<string, unknown>;
    }

    it('a body naming another user re-saves the app as the session user', async () => {
        const saved = await flip({ ...AUTHOR }, { actor: SPOOFED });
        expect(saved).toMatchObject({ type: 'app', name: 'hidden_app', packageId: PKG });
        expect(saved.actor).toBe(SESSION_USER);
    });

    it('a system context keeps the actor-less fallback, whatever its body names', async () => {
        expect(await flip({ ...SYSTEM }, {})).not.toHaveProperty('actor');
        expect(await flip({ ...SYSTEM }, { actor: SPOOFED })).not.toHaveProperty('actor');
    });
});

/**
 * [#31023, ADR-0146 D1] `DELETE /packages/:id` hands the uninstall verb the
 * session user, as its sibling doors do, so each metadata delete the verb
 * performs is credited to that user. It sent no actor at all. Its query takes
 * `keepData` alone, so no request-supplied name can reach the actor.
 */
describe('[#31023] DELETE /packages/:id hands the uninstall verb the session user', () => {
    async function del(caller: Record<string, unknown>, query: Record<string, string> = {}) {
        const { dispatcher, protocol } = boot(caller);
        const res = await dispatcher.dispatch('DELETE', `/packages/${PKG}`, undefined, query, { request: { headers: {} } } as any);
        const status = res.response?.status ?? (res.handled ? 200 : 0);
        expect(status, `expected 200, got ${JSON.stringify(res.response)}`).toBe(200);
        expect(protocol.deletePackage).toHaveBeenCalledTimes(1);
        return protocol.deletePackage.mock.calls[0][0] as Record<string, unknown>;
    }

    it('a signed-in caller\'s delete names the caller', async () => {
        expect(await del(AUTHOR)).toEqual({ packageId: PKG, actor: SESSION_USER });
    });

    it('beside keepData, the caller is still named', async () => {
        expect(await del(AUTHOR, { keepData: 'true' })).toEqual({ packageId: PKG, keepData: true, actor: SESSION_USER });
    });

    it('CONTROL: a system context names no one — no actor is invented', async () => {
        expect(await del(SYSTEM)).toEqual({ packageId: PKG });
    });
});
