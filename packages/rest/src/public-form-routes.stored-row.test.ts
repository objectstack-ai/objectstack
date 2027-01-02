// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#7134] The acceptance surface for the `groups` save-path fold: the three
 * public-form routes, on the STORED-ROW path.
 *
 * #6926 / PR #7128 folded `FormViewSchema.groups` onto `sections` at the
 * producer, which fixed every consumer of a CODE-authored form. It did not
 * reach a form authored in Studio: `saveMetaItem` parses through the same
 * schema and then discards `parsed.data`, so the row kept the authored `groups`
 * and the three routes here — which walk `sections` only — degraded exactly as
 * #6926 described:
 *
 *   - `GET  /forms/:slug`               published an EMPTY field schema (#6601)
 *   - `POST /forms/:slug/submit`        computed an empty `allowedFields` and
 *                                       refused the submit outright (#6920)
 *   - the anonymous lookup-picker route answered 403 for every field (#3022)
 *
 * The first two clear on the stored-row path and are pinned below. The THIRD
 * cleared later (#7467 made its per-field opt-in declarable, and a flipped pin
 * here showed a stored form getting a real lookup answer) and then left
 * entirely: [#21180] ruling E on #21079 retired the anonymous picker and
 * deleted the route, so there is no third route to pin — the resolve route's
 * unconditional strip of lookup / master_detail / user fields is pinned in
 * `public-form-routes.test.ts`.
 *
 * ⛔ The fix is NOT `?? match.form?.groups` here. The #6926 guardrail stands: a
 * lenient consumer is where AI-authored metadata errors hide, and it leaves the
 * next consumer blind. `packages/rest` is untouched by this card — these tests
 * assert that the routes ALREADY work once the producer's fold survives the
 * save, which is the whole claim.
 *
 * ## What is real here and what is stubbed, exactly
 *
 * The form body fed to the routes is not a fixture: it is the body a REAL
 * `saveMetaItem` persisted into the stub repository's `sys_metadata` row, read
 * back out of that row. That is the seam this card changed, and it is genuine.
 *
 * The READER is stubbed, as in `public-form-routes.test.ts` — `getMetaItems`
 * hands the routes the stored body directly rather than replaying the ADR-0087
 * stored-row conversion chain. That chain is a different seam, and this card
 * did not touch it; stubbing it keeps the pin pointed at the save.
 *
 * ⚠️ Rows persisted BEFORE this change still carry `groups` and are not healed
 * by it — they heal on the author's next save, exactly as #4542's flow rows do.
 * That is a deliberate scope line, not an oversight.
 */
import { describe, expect, it, vi } from 'vitest';
// The producer's OWN write-verb dispatch decisions (#4550 delete / #5480
// update), so this fake cannot accept a call ObjectQL itself refuses — a double
// LOOSER than the real engine is a defect generator, which is how #4434 shipped
// a dead REST route with a green suite. That failure mode is this very card's
// subject, so the gate is defending the thing being fixed here.
//
// From `@objectstack/metadata-core` and NOT `@objectstack/objectql`: objectql
// depends in this direction, and that reverse edge is a cycle turbo refuses.
import {
    assertEngineDeleteDispatch,
    assertEngineUpdateDispatch, assertEngineFindOnePredicate, type EngineFindOneQueryInput,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
// `.js` extension required under `moduleResolution: nodenext`. Without it the
// import does not resolve, `RestServer` becomes `any`, and every callback over
// it reports TS7006 — one broken extension reading as two type errors in this
// package's TEST_DEBT re-measure.
import { RestServer } from './rest-server.js';

// Pay the first transform of `@objectstack/objectql`, which the route source
// reaches through a dynamic `import()`, at MODULE LOAD rather than inside a
// clocked `it()` body (`scripts/check-test-source-alias.mjs`).
import '@objectstack/objectql';

// ─── the real save path ──────────────────────────────────────────────────────

/** [#38174] An installed, writable package (no namespace, so no name prefix is required). */
const TEST_PACKAGE_ID = 'test_pkg';

/** The slice of the engine the `sys_metadata` write path touches. */
function stubEngine() {
    const rows: Array<Record<string, any>> = [];
    let nextId = 0;
    return {
        rows,
        engine: {
            async findOne(object: string, query?: EngineFindOneQueryInput) {
                              assertEngineFindOnePredicate(object, query); return null; },
            async find() { return rows.slice(); },
            async insert(table: string, data: Record<string, any>) {
                if (table === 'sys_metadata_audit') return { id: 'audit_skip' };
                nextId += 1;
                rows.push({ id: `r_${nextId}`, ...data });
                return { id: `r_${nextId}` };
            },
            async update(_table: string, data: Record<string, any>, options: Record<string, any>) {
                assertEngineUpdateDispatch(data, options);
                return { id: null };
            },
            async delete(_table: string, options: Record<string, any>) {
                assertEngineDeleteDispatch(options);
                return { deleted: 0 };
            },
            registry: {
                registerItem: () => {}, registerObject: () => {},
                // The object the form is on: a form on no object is refused (#47977).
                listItems: (type: string) => (type === 'object' ? [{ ...leadObject, _packageId: TEST_PACKAGE_ID }] : []),
                // [#38174] The writable package the form is saved into.
                getPackage: (id: string) => (id === TEST_PACKAGE_ID ? { manifest: { id } } : undefined),
            },
        } as any,
    };
}

/**
 * Save a form through the real `saveMetaItem` and return the body the
 * `sys_metadata` row holds — what a consumer of that row will read. From
 * protocol 19 a form is its own type (ADR-0159 D7), so the save is a `form`
 * save and the row is a `form` row.
 */
async function persistedBody(name: string, item: unknown): Promise<any> {
    const { engine, rows } = stubEngine();
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
    // [#38174] a package-less create is refused (ADR-0070 D1): the form is saved into a package.
    const result = await protocol.saveMetaItem({ type: 'form', name, item, packageId: TEST_PACKAGE_ID });
    expect(result.success, JSON.stringify(result)).toBe(true);
    const row = rows.find((r) => r.type === 'form');
    expect(row, 'the save persisted no form row').toBeDefined();
    return JSON.parse(row!.metadata);
}

// ─── the fixtures an author writes in Studio ────────────────────────────────

const SHARING = { enabled: true, allowAnonymous: true, publicLink: '/forms/contact' };

/** The section every case declares. */
const SECTION = {
    label: 'About you',
    fields: ['company', { field: 'owner' }],
};

/**
 * A public form saved from Studio. From protocol 19 that is a `form` item
 * (ADR-0159 D7): the form body at the top level, bound by `object`, named
 * `OBJECT.KEY`. Before 19 Studio saved it as a `ViewItem` with
 * `viewKind: 'form'`, which the `view` door now refuses.
 */
const studioForm = (sectionKey: 'groups' | 'sections') => ({
    name: 'lead.contact',
    object: 'lead',
    label: 'Contact us',
    type: 'simple',
    sharing: SHARING,
    [sectionKey]: [SECTION],
});

const leadObject = {
    name: 'lead',
    label: 'Lead',
    fields: {
        id: { type: 'text' },
        company: { type: 'text', label: 'Company' },
        owner: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
        internal_score: { type: 'formula', label: 'Score', formula: '(a - b) / a' },
        owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner Id' },
    },
};

// ─── the real routes ────────────────────────────────────────────────────────

function mockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
        use: vi.fn(), listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
}

function mockRes() {
    const res: any = { statusCode: 200, body: undefined };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: any) => { res.body = b; return res; });
    res.header = vi.fn(() => res);
    res.end = vi.fn(() => res);
    return res;
}

/** Mount the real routes over a protocol that serves the STORED form body. */
function routesOver(storedForm: any) {
    const createData = vi.fn().mockResolvedValue({ object: 'lead', id: 'rec_1', record: {} });
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn(async ({ type }: { type: string }) => {
            // [ADR-0159 D7] The `form` read serves the stored form; the `view` read holds no list here.
            if (type === 'form') return [storedForm];
            if (type === 'view') return [];
            if (type === 'object') return [leadObject];
            return [];
        }),
        createData,
    };
    const rest = new RestServer(mockServer() as any, protocol, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
    rest.registerRoutes();
    const find = (method: string, suffix: string) =>
        rest.getRoutes().find((r) => r.method === method && r.path.endsWith(suffix))!;
    return {
        createData,
        resolve: find('GET', '/forms/:slug'),
        submit: find('POST', '/forms/:slug/submit'),
    };
}

describe('#7134 a Studio-saved form authored with `groups` no longer degrades on the public routes', () => {
    // Each case saves through the REAL write path first, so what the routes
    // read is what an author's save actually leaves in the row.

    it('GET /forms/:slug publishes the declared field schema, not an empty one', async () => {
        const { resolve } = routesOver(await persistedBody('lead.contact', studioForm('groups')));
        const res = mockRes();
        await resolve.handler({ params: { slug: 'contact' }, headers: {} } as any, res);
        expect(res.statusCode).toBe(200);
        expect(Object.keys(res.body.objectSchema.fields).sort()).toEqual(['company', 'owner']);
        // …and still publishes ONLY the declared set — #6601's narrowing is not
        // loosened by the fold, it is finally reached by it.
        expect(res.body.objectSchema.fields.internal_score).toBeUndefined();
    });

    it('POST /forms/:slug/submit accepts the declared fields instead of refusing', async () => {
        const { submit, createData } = routesOver(await persistedBody('lead.contact', studioForm('groups')));
        const res = mockRes();
        await submit.handler(
            { params: { slug: 'contact' }, body: { company: 'Acme', owner: 'usr_1', owner_id: 'usr_victim' } } as any,
            res,
        );
        expect(res.statusCode).toBe(201);
        expect(createData).toHaveBeenCalledTimes(1);
        // The #3022 anchor boundary is untouched — a wider `allowedFields` must
        // not become a wider forgeable set.
        expect(createData.mock.calls[0][0].data).toEqual({ company: 'Acme', owner: 'usr_1' });
    });

    it('the stored row itself is the canonical spelling — nothing here reads `groups`', async () => {
        // The claim under both routes above, stated directly: the fix is
        // that the ROW changed, not that `rest-server.ts` learned a second key.
        const stored = await persistedBody('lead.contact', studioForm('groups'));
        expect(stored).not.toHaveProperty('groups');
        expect(stored.sections).toEqual([SECTION]);
    });

    it('an EMPTY `groups` folds to an empty `sections` — a declaration, still empty', async () => {
        // The row half of the empty-declaration guard below. Evidence: on revert
        // the row carries `groups: []` and no `sections` at all.
        const stored = await persistedBody('lead.contact', { ...studioForm('groups'), groups: [] });
        expect(stored.sections).toEqual([]);
        expect(stored).not.toHaveProperty('groups');
    });
});

describe('#7134 GUARD — a form authored with canonical `sections` is unaffected', () => {
    // Green in BOTH directions: these forms never carried the alias, so they
    // never degraded and the graft has nothing to do. Here to prove the change
    // did not disturb the path that already worked.

    it('GUARD: the published schema is the declared set, as it always was', async () => {
        const { resolve } = routesOver(await persistedBody('lead.contact', studioForm('sections')));
        const res = mockRes();
        await resolve.handler({ params: { slug: 'contact' }, headers: {} } as any, res);
        expect(res.statusCode).toBe(200);
        expect(Object.keys(res.body.objectSchema.fields).sort()).toEqual(['company', 'owner']);
    });

    it('GUARD: submit still accepts exactly the declared fields', async () => {
        const { submit, createData } = routesOver(await persistedBody('lead.contact', studioForm('sections')));
        const res = mockRes();
        await submit.handler(
            { params: { slug: 'contact' }, body: { company: 'Acme', owner_id: 'usr_victim' } } as any,
            res,
        );
        expect(res.statusCode).toBe(201);
        expect(createData.mock.calls[0][0].data).toEqual({ company: 'Acme' });
    });

    it('GUARD: a form that declares NOTHING still publishes and accepts nothing', async () => {
        // GUARD, green in BOTH directions: #6601 / #6920's refusal must survive
        // the fold. An empty `groups` folds to an empty `sections`, and an empty
        // declaration is an empty declaration either way — so this asserts ROUTE
        // behaviour only. (An `expect(stored.sections).toEqual([])` here
        // would be fix-evidence under a guard's label; it lives in the evidence
        // block above, where reverse verification can read it correctly.)
        const stored = await persistedBody('lead.contact', { ...studioForm('groups'), groups: [] });
        const { resolve, submit, createData } = routesOver(stored);

        const readRes = mockRes();
        await resolve.handler({ params: { slug: 'contact' }, headers: {} } as any, readRes);
        expect(Object.keys(readRes.body.objectSchema.fields)).toEqual([]);

        const writeRes = mockRes();
        await submit.handler({ params: { slug: 'contact' }, body: { company: 'Acme' } } as any, writeRes);
        expect(writeRes.statusCode).toBe(400);
        expect(writeRes.body.code).toBe('VALIDATION_ERROR');
        expect(createData).toHaveBeenCalledTimes(0);
    });
});
