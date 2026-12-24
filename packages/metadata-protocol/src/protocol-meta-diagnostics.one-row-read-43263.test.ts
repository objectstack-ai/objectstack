// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#43263] [#43260] The full diagnostics sweep reads the stored rows of every
// metadata type with ONE read, and answers what it answered when each type's
// list read its own.
//
// Each list asks `sys_metadata` for its type's rows scoped to the package and
// unscoped, and again under the type's other spelling where the first finds
// nothing. Sent one after another for 38 types, that was about 140 statements:
// 3.8 s of a 3.9 s sweep with 25 ms a statement. A sweep scoped to a package
// that is not installed sent them all as well, only to refuse.
//
// The answers are compared with the cache OFF (`OS_METADATA_OVERLAY_CACHE_TTL_MS=0`),
// where nothing is read ahead and every list still reads for itself.
//
// Reverse verification: take the `primeActiveOverlayRows` call out of
// `getMetaDiagnostics` and every case that counts one read goes red; the
// answer comparisons stay green.

import { afterEach, describe, expect, it, vi } from 'vitest';
// The source under test reaches a dynamic `@objectstack/lint` import; its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { META_OVERLAY_CACHE_TTL_ENV } from './meta-overlay-cache.js';

const INSTALLED = 'com.acme.crm';
const REMOVED = 'com.acme.removed';
const NOWHERE = 'com.qa.nosuch';

interface Row { id: string; type: string; name: string; package_id: string | null; state: string; metadata: string }
const row = (type: string, name: string, package_id: string | null, body: Record<string, unknown> = {}): Row => ({
    id: `${type}/${name}/${package_id}`, type, name, package_id, state: 'active',
    metadata: JSON.stringify({ name, label: name, ...body }),
});

const ROWS: readonly Row[] = [
    row('page', 'crm_home', INSTALLED, { regions: [] }),
    row('page', 'loose_page', null, { regions: [] }),
    // Stored under the plural spelling, which only the second read finds.
    row('dashboards', 'crm_pipeline', INSTALLED, { widgets: [] }),
    // Fails its schema, so it is an entry of the answer.
    row('dashboard', 'left_behind', REMOVED, { widgets: 'none' }),
];

type Middleware = (ctx: { object: string; operation: string }, next: () => Promise<void>) => Promise<void>;

/** An engine that licenses the overlay cache (epoch and middleware seams) and records each `sys_metadata` read. */
function boot(rows: readonly Row[] = ROWS, onFind: (where: Record<string, unknown>, nth: number) => void | Promise<void> = () => {}) {
    const finds: Array<Record<string, unknown>> = [];
    const middlewares: Middleware[] = [];
    let epoch = 0;
    const engine: any = {
        async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            const where = { ...(opts?.where ?? {}) };
            for (const key of Object.keys(where)) {
                if (key.startsWith('$')) throw new Error(`[test double] unsupported WHERE combinator '${key}'`);
            }
            finds.push(where);
            await onFind(where, finds.length);
            const matched = rows.filter((r) => Object.entries(where).every(([k, v]) => (r as any)[k] === v));
            return structuredClone(opts?.limit === undefined ? matched : matched.slice(0, opts.limit));
        },
        writeEpoch: { get current() { return epoch; }, bump: () => (epoch += 1), subscribe: () => () => {} },
        registerMiddleware: (fn: Middleware) => { middlewares.push(fn); },
        registry: {
            registerItem: () => undefined,
            registerObject: () => undefined,
            listItems: (type: string) => (type === 'package' ? [{ manifest: { id: INSTALLED, name: 'CRM' } }] : []),
            getItem: () => undefined,
            getObject: () => undefined,
            getPackage: () => undefined,
            getArtifactItem: () => undefined,
            isPackageDisabled: () => false,
            applyNavContributions: (app: unknown) => app,
            // [#44060] The unscoped sweep reads the live type set
            // (`listLiveMetadataTypes` → `registry.getRegisteredTypes`) before
            // its loop and unions it with the static registry; this double
            // registers no live type, so the swept set is the static one, as
            // before — the prime read stays `[{ state: 'active' }]`.
            getRegisteredTypes: () => [],
        },
    };
    /** A `sys_metadata` write as the engine shows it: the middleware chain around the driver step. */
    const write = async () => {
        for (const m of middlewares) await m({ object: 'sys_metadata', operation: 'update' }, async () => {});
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
    /** The answer, or the refusal, as a caller can tell them apart. */
    const sweep = async (request: Record<string, unknown> = {}) => {
        try {
            return { answer: await protocol.getMetaDiagnostics(request) };
        } catch (e: any) {
            return { refused: { status: e.status, code: e.code, message: e.message } };
        }
    };
    return { sweep, finds, write };
}

/** The answer with nothing read ahead: every list reads for itself. */
async function answerReadPerType(request: Record<string, unknown>) {
    vi.stubEnv(META_OVERLAY_CACHE_TTL_ENV, '0');
    const { sweep, finds } = boot();
    const answer = await sweep(request);
    vi.unstubAllEnvs();
    return { answer, reads: finds.length };
}

afterEach(() => {
    vi.unstubAllEnvs();
});

describe('[#43263] the full sweep reads the stored rows once', () => {
    it.each([
        ['every package', {}],
        ['an installed package', { packageId: INSTALLED }],
        ['warnings too', { packageId: INSTALLED, severity: 'warning' }],
    ])('%s: one read, and the answer of a read per type', async (_label, request) => {
        const perType = await answerReadPerType(request);
        expect(perType.reads).toBeGreaterThan(50); // the control: what one read stands in for
        const { sweep, finds } = boot();
        expect(await sweep(request)).toEqual(perType.answer);
        expect(finds).toEqual([{ state: 'active' }]);
    });

    it('counts a row stored under the plural spelling, and only the package\'s own rows', async () => {
        const { sweep } = boot();
        const { answer } = await sweep({ packageId: INSTALLED }) as any;
        expect(answer.stats.dashboard).toMatchObject({ count: 1, packages: [INSTALLED] });
        expect(answer.stats.page.packages).toEqual([INSTALLED]);
    });

    it('a repeated sweep reads nothing; another package\'s sweep reads that package\'s rows alone', async () => {
        const { sweep, finds } = boot();
        await sweep({ packageId: INSTALLED });
        await sweep({ packageId: INSTALLED });
        expect(finds).toHaveLength(1);
        await sweep({ packageId: REMOVED });
        expect(finds.slice(1)).toEqual([{ state: 'active', package_id: REMOVED }]);
    });

    it('a write retires what was read: the next sweep reads again', async () => {
        const { sweep, finds, write } = boot();
        await sweep();
        await write();
        await sweep();
        expect(finds).toEqual([{ state: 'active' }, { state: 'active' }]);
    });

    it('a write that lands during the read: nothing from it is kept, and each list reads for itself', async () => {
        const booted: { write?: () => Promise<void> } = {};
        const { sweep, finds, write } = boot(ROWS, async (_where, nth) => {
            if (nth === 1) await booted.write!();
        });
        booted.write = write;
        const perType = await answerReadPerType({ packageId: INSTALLED });
        expect(await sweep({ packageId: INSTALLED })).toEqual(perType.answer);
        expect(finds.length).toBeGreaterThan(50);
    });

    it('a named type reads its own rows, not everybody\'s', async () => {
        const { sweep, finds } = boot();
        await sweep({ type: 'page' });
        expect(finds.length).toBeGreaterThan(0);
        expect(finds.every((where) => where.type !== undefined)).toBe(true);
    });

    it('a store that cannot be read is still refused with 503, not read as empty', async () => {
        const { sweep } = boot(ROWS, () => { throw new Error('connection terminated unexpectedly'); });
        expect(await sweep({ packageId: INSTALLED })).toMatchObject({ refused: { status: 503 } });
    });
});

describe('[#43260] a package that is not installed', () => {
    it('holding nothing: the same 400 and the same text, after one read', async () => {
        const perType = await answerReadPerType({ packageId: NOWHERE });
        const { sweep, finds } = boot();
        const refusal = await sweep({ packageId: NOWHERE });
        expect(refusal).toEqual(perType.answer);
        expect(refusal).toMatchObject({
            refused: { status: 400, code: 'INVALID_REQUEST', message: expect.stringMatching(/^'com\.qa\.nosuch' is not an installed package,/) },
        });
        expect(finds).toEqual([{ state: 'active' }]);
    });

    it('holding a stored item: the sweep still answers it (#27514)', async () => {
        const perType = await answerReadPerType({ packageId: REMOVED });
        const { sweep } = boot();
        const swept = await sweep({ packageId: REMOVED }) as any;
        expect(swept).toEqual(perType.answer);
        expect(swept.answer).toMatchObject({ scannedItems: 1, total: 1 });
        expect(swept.answer.entries[0]).toMatchObject({ type: 'dashboard', name: 'left_behind' });
    });

    it('CONTROL — an installed package that holds nothing answers zeros', async () => {
        const { sweep } = boot([]);
        expect(await sweep({ packageId: INSTALLED })).toMatchObject({ answer: { scannedItems: 0, total: 0 } });
    });
});
