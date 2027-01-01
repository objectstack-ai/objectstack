// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `GET /meta/:type/:name/history` and `POST /meta/:type/:name/rollback` take
 * `?package=` — the `/layers?package=` spelling — naming whose versions of a
 * by-package name (ADR-0150 D3/D4) the door reads or restores. Which slot a
 * package names, and the `409` for a bare name two holders' rows hold, is the
 * protocol's to judge (`historySlotOf`); the real-boot pins live in
 * `history-rollback-two-holders.dogfood.test.ts`. This file pins the route's
 * half, both ways round as route rule 5 asks:
 *
 *  - PRESERVATION: the request the protocol received carries `packageId`, and
 *    the `all`/empty spellings `/layers` folds to "no package" send none;
 *  - REFUSAL: a repeated `?package=` is a located 400 and the protocol is never
 *    called; the protocol's package-scoped refusal is rendered `409` with
 *    `details.candidates` naming every holder, as the plain read renders it;
 *    and, through the real protocol, `?package=` on a type not stored per
 *    package is a 400 naming the parameter, never accepted and dropped.
 */

import { describe, it, expect, vi } from 'vitest';
// The route modules load ObjectQL lazily; pay that load at collection, never in a clocked case.
import '@objectstack/objectql';
import { PackageScopedNameRefusedError, packageScopedRefusalMessage, type PackageScopedRefusal } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer, META_ITEM_AUDIT_PARAMS, META_ITEM_DIFF_PARAMS, META_ITEM_HISTORY_PARAMS, META_ITEM_ROLLBACK_PARAMS } from './rest-server.js';

const ITEM = '/api/v1/meta/:type/:name';
const PARAMS = { type: 'flow', name: 'shared_flow' };

function mockRes() {
    const res: any = {
        statusCode: 200,
        json: vi.fn(function (this: any) { return this; }),
        send: vi.fn(function (this: any) { return this; }),
        end: vi.fn(function (this: any) { return this; }),
        setHeader: vi.fn(function (this: any) { return this; }),
        header: vi.fn(function (this: any) { return this; }),
        status: vi.fn(function (this: any, code: number) { this.statusCode = code; return this; }),
    };
    return res;
}

function twoHolderRefusal(): PackageScopedNameRefusedError {
    const base: Omit<PackageScopedRefusal, 'message'> = {
        status: 'refused',
        reason: 'ambiguous-in-environment',
        type: 'flow',
        name: 'shared_flow',
        callerPackageId: null,
        candidates: [
            { kind: 'package', packageId: 'com.acme.alpha.custom' },
            { kind: 'package', packageId: 'com.acme.beta.custom' },
        ],
    };
    return new PackageScopedNameRefusedError({ ...base, message: packageScopedRefusalMessage(base) });
}

function boot(options: { refuse?: boolean; real?: boolean; caller?: Record<string, unknown> } = {}) {
    const answer = (value: unknown) => vi.fn(() => (options.refuse ? Promise.reject(twoHolderRefusal()) : Promise.resolve(value)));
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn().mockResolvedValue({ items: [] }),
        getMetaItem: vi.fn().mockResolvedValue({ type: 'flow', name: 'shared_flow', item: { name: 'shared_flow' }, lock: 'none' }),
        historyMetaItem: answer({ events: [] }),
        rollbackMetaItem: answer({ success: true, version: 'v', seq: 2, restoredFromVersion: 1 }),
        // [#33308] The diff door, pinned in its own describe below.
        diffMetaItem: answer({ type: 'flow', name: 'shared_flow', fromVersion: 1, toVersion: 3, added: [], removed: [], changed: [] }),
        // [#44363] The audit door, pinned in its own describe below.
        auditMetaItem: answer({ type: 'flow', name: 'shared_flow', events: [] }),
    };
    // The real protocol judges the selector; only the plain read the history
    // door asks first (its read-refusal gate) is answered by the stub.
    const served = options.real
        ? Object.assign(new ObjectStackProtocolImplementation({} as any), { getMetaItem: protocol.getMetaItem })
        : protocol;
    const server = {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
    const rest = new RestServer(server as any, served, { api: { requireAuth: false }, metadata: { enableCache: false } } as any);
    // `isSystem` clears the capability and authoring gates that run before the query is read;
    // `caller` stands in an authoring caller the per-caller read gate judges.
    (rest as any).resolveExecCtx = async () => ({ ...(options.caller ?? { isSystem: true, userId: 'u1' }) });
    rest.registerRoutes();
    const drive = async (method: string, path: string, query: Record<string, unknown>, body: unknown = {}, params: Record<string, string> = PARAMS) => {
        const found = (rest as any).getRoutes().find((r: any) => r.method === method && r.path === path);
        if (!found) throw new Error(`route not registered: ${method} ${path}`);
        const res = mockRes();
        await found.handler({ method, path, params, query, headers: {}, body } as any, res);
        return { status: res.statusCode, body: res.json.mock.calls.at(-1)?.[0] };
    };
    return { protocol: served, drive };
}

const DOORS = [
    { door: 'GET /history', method: 'GET', path: `${ITEM}/history`, call: 'historyMetaItem', body: {} },
    { door: 'POST /rollback', method: 'POST', path: `${ITEM}/rollback`, call: 'rollbackMetaItem', body: { toVersion: 1 } },
] as const;

describe('the history and rollback doors take `?package=`, the `/layers` spelling', () => {
    it('both doors declare `package` in their closed query set', () => {
        expect(META_ITEM_HISTORY_PARAMS).toContain('package');
        expect(META_ITEM_ROLLBACK_PARAMS).toContain('package');
    });

    it('GET /history: PRESERVATION — the package reaches `historyMetaItem` beside the paging pair', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('GET', `${ITEM}/history`, { package: 'com.acme.alpha.custom', sinceSeq: '3', limit: '10' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.historyMetaItem.mock.calls[0][0]).toEqual({
            type: 'flow', name: 'shared_flow', sinceSeq: 3, limit: 10, packageId: 'com.acme.alpha.custom',
        });
    });

    it('POST /rollback: PRESERVATION — the package reaches `rollbackMetaItem` beside `toVersion`', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('POST', `${ITEM}/rollback`, { package: 'com.acme.alpha.custom' }, { toVersion: 3 });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.rollbackMetaItem.mock.calls[0][0]).toMatchObject({
            type: 'flow', name: 'shared_flow', toVersion: 3, packageId: 'com.acme.alpha.custom',
        });
    });

    for (const { door, method, path, call, body } of DOORS) {
        it(`${door}: CONTROL — no package, \`all\` and the empty string send no \`packageId\``, async () => {
            for (const query of [{}, { package: 'all' }, { package: '' }]) {
                const { protocol, drive } = boot();
                const answer = await drive(method, path, query, body);
                expect(answer.status, `${JSON.stringify(query)}: ${JSON.stringify(answer.body)}`).toBe(200);
                expect(Object.keys(protocol[call].mock.calls[0][0]), JSON.stringify(query)).not.toContain('packageId');
            }
        });

        it(`${door}: REFUSAL — a repeated \`?package=\` is a located 400 and the protocol is never called`, async () => {
            const { protocol, drive } = boot();
            const answer = await drive(method, path, { package: ['com.acme.alpha.custom', 'com.acme.beta.custom'] }, body);
            expect(answer.status).toBe(400);
            expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
            expect(answer.body?.error?.message).toContain('"package" query parameter was supplied 2 times');
            expect(protocol[call]).not.toHaveBeenCalled();
        });

        it(`${door}: REFUSAL — the protocol's two-holder refusal is a 409 naming every holder in \`details.candidates\``, async () => {
            const { drive } = boot({ refuse: true });
            const answer = await drive(method, path, {}, body);
            expect(answer.status, JSON.stringify(answer.body)).toBe(409);
            expect([...(answer.body?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(answer.body))
                .toEqual(['com.acme.alpha.custom', 'com.acme.beta.custom']);
        });
    }

    for (const { door, method, path, body } of DOORS) {
        it(`${door}: REFUSAL — \`?package=\` on a type not stored per package is a 400 naming the parameter`, async () => {
            const { drive } = boot({ real: true });
            const answer = await drive(method, path, { package: 'com.acme.alpha' }, body, { type: 'capability', name: 'shared_capability' });
            expect(answer.status, JSON.stringify(answer.body)).toBe(400);
            expect(answer.body?.code, JSON.stringify(answer.body)).toBe('VALIDATION_ERROR');
            expect(answer.body?.error, JSON.stringify(answer.body)).toContain('"package" selector');
        });

        // [#42948] The selector's gate runs before any store read, so past it
        // this engine-less protocol answers some other way: never that 400.
        it(`${door}: PRESERVATION — a page and a dashboard take \`?package=\` (#42948)`, async () => {
            for (const type of ['page', 'dashboard']) {
                const { drive } = boot({ real: true });
                const answer = await drive(method, path, { package: 'com.acme.alpha' }, body, { type, name: 'shared_item' });
                expect(JSON.stringify(answer.body), type).not.toContain('"package\\" selector');
                expect(answer.status, `${type}: ${JSON.stringify(answer.body)}`).not.toBe(400);
            }
        });
    }
});

/**
 * [ADR-0150 D3/D4, #33308] `GET /meta/:type/:name/diff`, the third door of the
 * family, takes `?package=` the same way: the holder whose versions it
 * compares. The real-boot pins live in
 * `history-diff-two-holders-33308.dogfood.test.ts`.
 */
describe('the diff door takes `?package=`, the `/layers` spelling (#33308)', () => {
    const DIFF = `${ITEM}/diff`;

    it('declares `package` in its closed query set', () => {
        expect(META_ITEM_DIFF_PARAMS).toContain('package');
    });

    it('PRESERVATION — the package reaches `diffMetaItem` beside both bounds, under either spelling', async () => {
        for (const query of [{ from: '1', to: '3' }, { fromVersion: '1', toVersion: '3' }]) {
            const { protocol, drive } = boot();
            const answer = await drive('GET', DIFF, { ...query, package: 'com.acme.alpha.custom' });
            expect(answer.status, JSON.stringify(answer.body)).toBe(200);
            expect(protocol.diffMetaItem.mock.calls[0][0], JSON.stringify(query)).toEqual({
                type: 'flow', name: 'shared_flow', fromVersion: 1, toVersion: 3, packageId: 'com.acme.alpha.custom',
            });
        }
    });

    it('CONTROL — no package, `all` and the empty string send no `packageId`', async () => {
        for (const query of [{}, { package: 'all' }, { package: '' }]) {
            const { protocol, drive } = boot();
            const answer = await drive('GET', DIFF, query);
            expect(answer.status, `${JSON.stringify(query)}: ${JSON.stringify(answer.body)}`).toBe(200);
            expect(Object.keys(protocol.diffMetaItem.mock.calls[0][0]), JSON.stringify(query)).not.toContain('packageId');
        }
    });

    it('REFUSAL — a repeated `?package=` is a located 400 and the protocol is never called', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('GET', DIFF, { package: ['com.acme.alpha.custom', 'com.acme.beta.custom'] });
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.body?.error?.message).toContain('"package" query parameter was supplied 2 times');
        expect(protocol.diffMetaItem).not.toHaveBeenCalled();
    });

    it('REFUSAL — the protocol\'s two-holder refusal is a 409 naming every holder in `details.candidates`', async () => {
        const { drive } = boot({ refuse: true });
        const answer = await drive('GET', DIFF, {});
        expect(answer.status, JSON.stringify(answer.body)).toBe(409);
        expect([...(answer.body?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(answer.body))
            .toEqual(['com.acme.alpha.custom', 'com.acme.beta.custom']);
    });

    it('REFUSAL — `?package=` on a type not stored per package is a 400 naming the parameter', async () => {
        const { drive } = boot({ real: true });
        const answer = await drive('GET', DIFF, { package: 'com.acme.alpha' }, {}, { type: 'capability', name: 'shared_capability' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(400);
        expect(answer.body?.code, JSON.stringify(answer.body)).toBe('VALIDATION_ERROR');
        expect(answer.body?.error, JSON.stringify(answer.body)).toContain('"package" selector');
    });
});

/**
 * [#44063 L1 review 8006850490 / 8010685622] A gated-per-caller door reads the
 * item's CURRENT document FIRST, and that read now carries `?package=` — so it
 * is a PRECISE qualifier read. When the named package holds no item of the name
 * while ANOTHER holder does, the read refuses `409 not-held-by-qualifier`.
 *
 * The name IS held, so `fetchCurrentMetaDocument` reads AGAIN by name alone and
 * carries on with what THAT read answers — exactly how `main` judged this door
 * before the current read took the selector: by name first, finding the other
 * holder's document, which the per-caller gate then judges. The `?package=`
 * VERSIONS read keeps the selector (the holder whose log is served). So:
 *
 *  - (a) a `dashboard`, `app`, `book`, `doc` or `view` (since #43742) — a
 *    package-addressed history type — whose named package stored then deleted the name while another
 *    ships it in code: the by-name current read finds the other holder's
 *    document, the gate serves it, and the versions read (`historyMetaItem` /
 *    `diffMetaItem`, which take `?package=`) answers the named holder's log —
 *    `main`'s answer again, not `409`. `doc` is the N1 reach: same path;
 *  - (b) a type that is NOT package-addressed answers its own `400` ("drop the
 *    `package` selector"), never that `409`. It was a `view` until #43742 gave
 *    views versions per package; every type gated per caller is
 *    package-addressed since, so a `capability` stands here.
 *
 * The by-name read's OWN refusals stand: when it too refuses the caller (a bare
 * name of two OTHER holders is still ambiguous), both doors answer that refusal
 * rather than inventing a fall-through. And a BARE name of two holders (no
 * `?package=`) still refuses `409` at the first read, unchanged.
 */
describe('a named-package current read that refuses `not-held-by-qualifier` re-reads by name (#44063)', () => {
    const NAMED = 'com.acme.alpha.custom';
    const OTHER = 'com.acme.beta.custom';

    function currentReadRefusal(
        reason: 'not-held-by-qualifier' | 'ambiguous-in-environment',
        type: string,
        name: string,
    ): PackageScopedNameRefusedError {
        const base: Omit<PackageScopedRefusal, 'message'> = {
            status: 'refused',
            reason,
            type: type as PackageScopedRefusal['type'],
            name,
            // The qualifier the caller named holds nothing; the bare refusal names no one.
            callerPackageId: reason === 'not-held-by-qualifier' ? NAMED : null,
            candidates: reason === 'not-held-by-qualifier'
                ? [{ kind: 'package', packageId: OTHER }]
                : [{ kind: 'package', packageId: NAMED }, { kind: 'package', packageId: OTHER }],
        };
        return new PackageScopedNameRefusedError({ ...base, message: packageScopedRefusalMessage(base) });
    }

    // The current read: the PRECISE (named) read refuses `not-held-by-qualifier`,
    // and the by-name re-read then answers however `byName()` says. Keyed on the
    // request shape, so call order and count never matter.
    function currentReadByName(type: string, name: string, byName: () => Promise<any>) {
        return (r: any): Promise<any> =>
            r?.packageId === NAMED
                ? Promise.reject(currentReadRefusal('not-held-by-qualifier', type, name))
                : byName();
    }

    // (a) The package-addressed, gated-per-caller history types — `doc` is N1.
    for (const type of ['dashboard', 'app', 'book', 'doc', 'view']) {
        it(`(a) GET /history: a ${type} the named package no longer holds is judged by the other holder's document and answers its versions, not 409`, async () => {
            const { protocol, drive } = boot();
            protocol.getMetaItem.mockImplementation(currentReadByName(type, 'shared_item',
                () => Promise.resolve({ type, name: 'shared_item', item: { name: 'shared_item' }, lock: 'none' })));
            protocol.historyMetaItem.mockResolvedValue({ events: [{ version: 1 }, { version: 2 }] });
            const answer = await drive('GET', `${ITEM}/history`, { package: NAMED }, {}, { type, name: 'shared_item' });
            expect(answer.status, JSON.stringify(answer.body)).toBe(200);
            expect((answer.body?.events ?? []).map((e: any) => e.version), type).toEqual([1, 2]);
            // The current read was retried by name alone — a call carrying no package.
            expect(protocol.getMetaItem.mock.calls.some((c: any[]) => !('packageId' in (c[0] ?? {}))), type).toBe(true);
            // The versions read still carries the named package.
            expect(protocol.historyMetaItem).toHaveBeenCalledTimes(1);
            expect(protocol.historyMetaItem.mock.calls[0][0], type).toMatchObject({ type, name: 'shared_item', packageId: NAMED });
        });

        it(`(a) GET /diff: a ${type} the named package no longer holds is judged by the other holder's document and compares its versions, not 409`, async () => {
            const { protocol, drive } = boot();
            protocol.getMetaItem.mockImplementation(currentReadByName(type, 'shared_item',
                () => Promise.resolve({ type, name: 'shared_item', item: { name: 'shared_item' }, lock: 'none' })));
            protocol.diffMetaItem.mockResolvedValue({ type, name: 'shared_item', fromVersion: 1, toVersion: 2, added: [], removed: [], changed: [] });
            const answer = await drive('GET', `${ITEM}/diff`, { package: NAMED }, {}, { type, name: 'shared_item' });
            expect(answer.status, JSON.stringify(answer.body)).toBe(200);
            expect([answer.body?.fromVersion, answer.body?.toVersion], type).toEqual([1, 2]);
            expect(protocol.getMetaItem.mock.calls.some((c: any[]) => !('packageId' in (c[0] ?? {}))), type).toBe(true);
            expect(protocol.diffMetaItem).toHaveBeenCalledTimes(1);
            expect(protocol.diffMetaItem.mock.calls[0][0], type).toMatchObject({ type, name: 'shared_item', packageId: NAMED });
        });
    }

    // (b) A capability takes no `?package=`: whatever a current read naming the
    // package would refuse, the door reaches its own versions read, where the
    // REAL protocol answers the `400` selector refusal.
    const capabilityByName = () => Promise.resolve({ type: 'capability', name: 'shared_capability', item: { name: 'shared_capability' }, lock: 'none' });
    it('(b) GET /history: a capability addressed with `?package=` reaches its own 400, never 409', async () => {
        const { protocol, drive } = boot({ real: true });
        protocol.getMetaItem.mockImplementation(currentReadByName('capability', 'shared_capability', capabilityByName));
        const answer = await drive('GET', `${ITEM}/history`, { package: NAMED }, {}, { type: 'capability', name: 'shared_capability' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(400);
        expect(answer.body?.code, JSON.stringify(answer.body)).toBe('VALIDATION_ERROR');
        expect(answer.body?.error, JSON.stringify(answer.body)).toContain('"package" selector');
    });

    it('(b) GET /diff: a capability addressed with `?package=` reaches its own 400, never 409', async () => {
        const { protocol, drive } = boot({ real: true });
        protocol.getMetaItem.mockImplementation(currentReadByName('capability', 'shared_capability', capabilityByName));
        const answer = await drive('GET', `${ITEM}/diff`, { package: NAMED }, {}, { type: 'capability', name: 'shared_capability' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(400);
        expect(answer.body?.code, JSON.stringify(answer.body)).toBe('VALIDATION_ERROR');
        expect(answer.body?.error, JSON.stringify(answer.body)).toContain('"package" selector');
    });

    // The by-name re-read's OWN refusal stands: the named package holds nothing
    // and TWO OTHER packages hold the name, so the by-name read is ambiguous.
    // Both doors answer that refusal — no invented fall-through. [#44063 8010685622]
    for (const { door, path } of [{ door: 'history', path: `${ITEM}/history` }, { door: 'diff', path: `${ITEM}/diff` }]) {
        it(`GET /${door}: when the by-name re-read also refuses the caller, the door answers 409`, async () => {
            const { protocol, drive } = boot();
            protocol.getMetaItem.mockImplementation(currentReadByName('dashboard', 'shared_item',
                () => Promise.reject(currentReadRefusal('ambiguous-in-environment', 'dashboard', 'shared_item'))));
            const answer = await drive('GET', path, { package: NAMED }, {}, { type: 'dashboard', name: 'shared_item' });
            expect(answer.status, JSON.stringify(answer.body)).toBe(409);
        });
    }

    // The by-name re-read FINDS a document, and the per-caller gate judges it:
    // an author who lacks the dashboard's own `requiredPermissions` is refused
    // the item whole, so neither door serves a version. The re-read
    // hands the gate a document; it never hands the caller past the gate.
    function gatedDashboardBoot(systemPermissions: string[]) {
        const booted = boot({ caller: { userId: 'u_author', systemPermissions } });
        booted.protocol.getMetaItem.mockImplementation(currentReadByName('dashboard', 'shared_item', () => Promise.resolve({
            type: 'dashboard', name: 'shared_item', lock: 'none',
            item: { name: 'shared_item', requiredPermissions: ['finance.access'] },
        })));
        return booted;
    }
    for (const { door, path, call } of [
        { door: 'history', path: `${ITEM}/history`, call: 'historyMetaItem' },
        { door: 'diff', path: `${ITEM}/diff`, call: 'diffMetaItem' },
    ] as const) {
        it(`GET /${door}: when the by-name re-read finds a dashboard the caller lacks the permission for, the door refuses and serves no versions`, async () => {
            const { protocol, drive } = gatedDashboardBoot(['manage_metadata']);
            const answer = await drive('GET', path, { package: NAMED }, {}, { type: 'dashboard', name: 'shared_item' });
            // The dashboard gate's refusal (an author is admitted to the door, so it is not the authoring one).
            expect(answer.status, JSON.stringify(answer.body)).toBe(403);
            expect(answer.body?.error?.code, JSON.stringify(answer.body)).toBe('PERMISSION_DENIED');
            // The refusal came from the re-read's document: the by-name read ran.
            expect(protocol.getMetaItem.mock.calls.some((c: any[]) => !('packageId' in (c[0] ?? {})))).toBe(true);
            // History gates before its versions read; diff compares first and
            // judges the sides after, so it is held to serving none of them.
            if (call === 'historyMetaItem') expect(protocol[call]).not.toHaveBeenCalled();
            for (const key of ['events', 'fromVersion', 'toVersion', 'added', 'removed', 'changed']) {
                expect(answer.body, key).not.toHaveProperty(key);
            }
        });

        it(`CONTROL — GET /${door}: the same author holding the dashboard's permission is served`, async () => {
            const { protocol, drive } = gatedDashboardBoot(['manage_metadata', 'finance.access']);
            const answer = await drive('GET', path, { package: NAMED }, {}, { type: 'dashboard', name: 'shared_item' });
            expect(answer.status, JSON.stringify(answer.body)).toBe(200);
            expect(protocol[call]).toHaveBeenCalledTimes(1);
        });
    }

    // The fall-through is narrow: only `not-held-by-qualifier`, only with a
    // package named. A bare name of two holders keeps its 409 at both doors.
    for (const { door, path } of [{ door: 'history', path: `${ITEM}/history` }, { door: 'diff', path: `${ITEM}/diff` }]) {
        it(`CONTROL — GET /${door}: a bare two-holder name still answers 409 (the current read's ambiguous refusal is unchanged)`, async () => {
            const { protocol, drive } = boot();
            protocol.getMetaItem.mockRejectedValue(currentReadRefusal('ambiguous-in-environment', 'dashboard', 'shared_item'));
            const answer = await drive('GET', path, {}, {}, { type: 'dashboard', name: 'shared_item' });
            expect(answer.status, JSON.stringify(answer.body)).toBe(409);
        });
    }
});

/**
 * [#44363, ruling A 8095983439] The audit door's two-holder `409` names its
 * holders in `details.candidates`, as the history and diff doors' does. Both places the
 * refusal can come from: the protocol's audit read, and the current-document
 * read the door judges a gated type (`dashboard`, `app`, `book`, …) by first.
 */
describe('the audit door\'s two-holder 409 names its holders (#44363)', () => {
    const AUDIT = `${ITEM}/audit`;

    it('REFUSAL — the protocol\'s two-holder refusal is a 409 naming every holder in `details.candidates`', async () => {
        const { drive } = boot({ refuse: true });
        const answer = await drive('GET', AUDIT, {});
        expect(answer.status, JSON.stringify(answer.body)).toBe(409);
        expect([...(answer.body?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(answer.body))
            .toEqual(['com.acme.alpha.custom', 'com.acme.beta.custom']);
    });

    it('REFUSAL — a dashboard whose current read is the two-holder refusal answers 409 naming every holder', async () => {
        const { protocol, drive } = boot();
        protocol.getMetaItem.mockImplementation(() => Promise.reject(twoHolderRefusal()));
        const answer = await drive('GET', AUDIT, {}, {}, { type: 'dashboard', name: 'shared_board' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(409);
        expect([...(answer.body?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(answer.body))
            .toEqual(['com.acme.alpha.custom', 'com.acme.beta.custom']);
        expect(protocol.auditMetaItem).not.toHaveBeenCalled();
    });

    it('CONTROL — a one-holder name is served as before', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('GET', AUDIT, {});
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.auditMetaItem).toHaveBeenCalledTimes(1);
    });
});

/**
 * [#44363] `GET /meta/:type/:name/audit`, the fourth door of the family, takes
 * `?package=` the same way: the holder whose rows it reads. The real-boot pins
 * live in `audit-by-package-44363.dogfood.test.ts`.
 */
describe('the audit door takes `?package=`, the `/layers` spelling (#44363)', () => {
    const AUDIT = `${ITEM}/audit`;
    const NAMED = 'com.acme.alpha.custom';
    const BOARD = { type: 'dashboard', name: 'shared_board' };

    it('declares `package` in its closed query set', () => {
        expect(META_ITEM_AUDIT_PARAMS).toContain('package');
    });

    it('PRESERVATION — the package reaches `auditMetaItem` beside `limit`', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('GET', AUDIT, { package: NAMED, limit: '5' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.auditMetaItem.mock.calls[0][0]).toEqual({
            type: 'flow', name: 'shared_flow', limit: 5, packageId: NAMED,
        });
    });

    it('CONTROL — no package, `all` and the empty string send no `packageId`', async () => {
        for (const query of [{}, { package: 'all' }, { package: '' }]) {
            const { protocol, drive } = boot();
            const answer = await drive('GET', AUDIT, query);
            expect(answer.status, `${JSON.stringify(query)}: ${JSON.stringify(answer.body)}`).toBe(200);
            expect(Object.keys(protocol.auditMetaItem.mock.calls[0][0]), JSON.stringify(query)).not.toContain('packageId');
        }
    });

    it('REFUSAL — a repeated `?package=` is a located 400 and the protocol is never called', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('GET', AUDIT, { package: [NAMED, 'com.acme.beta.custom'] });
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.body?.error?.message).toContain('"package" query parameter was supplied 2 times');
        expect(protocol.auditMetaItem).not.toHaveBeenCalled();
    });

    it('the named package reaches the current-document read a gated type is judged by', async () => {
        const { protocol, drive } = boot();
        protocol.getMetaItem.mockImplementation((r: any) => (r.packageId === NAMED
            ? Promise.resolve({ ...BOARD, item: { name: BOARD.name }, lock: 'none' })
            : Promise.reject(twoHolderRefusal())));
        const answer = await drive('GET', AUDIT, { package: NAMED }, {}, BOARD);
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.auditMetaItem.mock.calls[0][0]).toEqual({ ...BOARD, packageId: NAMED });
    });

    it('a dashboard of the named package the caller may not open is refused, and no row is read', async () => {
        const gated = (systemPermissions: string[]) => {
            const booted = boot({ caller: { userId: 'u_author', systemPermissions } });
            // Only the NAMED package's dashboard carries a permission; its namesake is open.
            booted.protocol.getMetaItem.mockImplementation((r: any) => Promise.resolve({
                ...BOARD, lock: 'none',
                item: { name: BOARD.name, ...(r.packageId === NAMED ? { requiredPermissions: ['finance.access'] } : {}) },
            }));
            return booted;
        };
        const refused = gated(['manage_metadata']);
        const answer = await refused.drive('GET', AUDIT, { package: NAMED }, {}, BOARD);
        expect(answer.status, JSON.stringify(answer.body)).toBe(403);
        expect(answer.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(refused.protocol.auditMetaItem).not.toHaveBeenCalled();
        const admitted = gated(['manage_metadata', 'finance.access']);
        expect((await admitted.drive('GET', AUDIT, { package: NAMED }, {}, BOARD)).status).toBe(200);
    });
});
