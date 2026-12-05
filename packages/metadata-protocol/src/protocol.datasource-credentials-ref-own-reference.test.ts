// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27762] A `datasource` saved through the metadata door may name, in
 * `external.credentialsRef`, only the reference its own stored row already
 * holds. This is the own-reference rule #27582 set for the engine's secret
 * fields and #27722 applied to the datasource admin door's create: a
 * non-system write may only seal a new value or keep its own record's stored
 * reference. The metadata door seals nothing, so its one legal reference is
 * the one it keeps.
 *
 * Pinned at `saveMetaItem`, the one save the REST `PUT /api/v1/meta/:type/:name`
 * door and the runtime dispatcher's `/meta` door both call (`meta-envelope`,
 * `meta-dispatch`), and the in-process doors that write through it:
 *
 *  - refused, `VALIDATION_ERROR` / 400, before anything is written: a create
 *    naming any reference; an edit naming a reference other than the one its
 *    row holds, or naming one where its row holds none; a draft naming one the
 *    row it overlays does not hold. One answer whatever the reference names,
 *    and the reference is never echoed;
 *  - accepted: an edit or a draft that sends back its own stored reference
 *    (the GET → edit → PUT round trip), and a body that names none;
 *  - the server-stated rewrites (`source` set, the stored-metadata migration)
 *    keep their pass-through.
 *
 * Harness: the real write path over a stub engine, the shape of
 * `protocol.metadata-redaction.test.ts`; every row is seeded directly.
 */
import { describe, expect, it } from 'vitest';
// [#5619] The producer's own dispatch decisions, so the stub cannot accept a call ObjectQL refuses.
import { assertEngineFindOnePredicate, assertEngineUpdateDispatch, hashSpec } from '@objectstack/metadata-core';
import { getMetadataTypeRedactor } from '@objectstack/spec/kernel';
import { ObjectStackProtocolImplementation } from './protocol.js';
import type { MetadataWriteFace } from './protocol.js';
// Pays these dist-resolved deps' first load at collection, never inside a clocked case.
import '@objectstack/lint';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
    version?: number;
}

/** [#24371] One `where` value as the store reads it: `{ $in: [...] }` or equality. */
const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

const matches = (r: Row, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, v]) => v === undefined || whereValueMatches((r as any)[k], v));

const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;

const TEST_PKG = 'test_pkg';

/** A stub engine over one `sys_metadata` map, logging every write it is asked for. */
function makeStubEngine() {
    const rows = new Map<string, Row>();
    const writes: string[] = [];
    let nextId = 0;
    const findRow = (w: Record<string, unknown>) => {
        for (const [k, r] of rows) if (matches(r, w)) return { key: k, row: r };
        return null;
    };
    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            return findRow(opts.where)?.row ?? null;
        },
        async find(_table: string, opts: { where: Record<string, unknown>; limit?: number }) {
            const hits = Array.from(rows.values()).filter((r) => matches(r, opts.where));
            return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
        },
        async insert(table: string, data: Record<string, unknown>) {
            writes.push(`insert ${table}`);
            if (table !== 'sys_metadata') return { id: 'side_table' };
            const row = { id: `r_${++nextId}`, ...(data as any) } as Row;
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            writes.push(`update ${table}`);
            if (table !== 'sys_metadata') return { id: null };
            const found = findRow(opts.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as any) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        async syncObjectSchema() { /* no DDL in this stub */ },
        registry: {
            listItems: () => [],
            isPackageDisabled: () => false,
            getItem: () => undefined,
            registerItem: () => {},
            registerObject: () => {},
            // [#38174] a new item is saved into an installed writable package (ADR-0070 D1).
            getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined),
        },
    };
    return { engine, rows, writes };
}

/** A schema-valid datasource body, so every refusal below is this rule's and never a 422. */
const datasourceBody = (name: string, label: string, credentialsRef?: string) => ({
    name,
    label,
    driver: 'postgres',
    config: { host: 'db.internal', database: name, username: 'app' },
    ...(credentialsRef === undefined ? {} : { external: { credentialsRef } }),
});

/** The reference `ledger`'s own row holds. */
const OWN_REF = 'sys_secret:ledger_own_27762';
/** The reference another datasource's row (`vault`) holds. */
const OTHER_REF = 'sys_secret:vault_own_27762';
/** A reference no row holds. */
const UNHELD_REF = 'sys_secret:held_by_no_row_27762';

function seed(rows: Map<string, Row>, name: string, credentialsRef?: string) {
    const where = { type: 'datasource', name, organization_id: null, package_id: null, state: 'active' };
    const body = datasourceBody(name, name, credentialsRef);
    rows.set(keyOf(where), {
        id: `r_seed_${name}`,
        ...where,
        metadata: JSON.stringify(body),
        // A real row carries its own checksum, which the save's parent read compares.
        checksum: hashSpec(body),
        version: 1,
    });
}

/** `ledger` holds its own reference, `vault` another, `plain` none. */
function session() {
    const stub = makeStubEngine();
    seed(stub.rows, 'ledger', OWN_REF);
    seed(stub.rows, 'vault', OTHER_REF);
    seed(stub.rows, 'plain');
    return { ...stub, protocol: new ObjectStackProtocolImplementation(stub.engine) };
}

const rowOf = (rows: Map<string, Row>, name: string, state: 'active' | 'draft' = 'active') =>
    Array.from(rows.values()).find((r) => r.type === 'datasource' && r.name === name && r.state === state);

const storedRefOf = (rows: Map<string, Row>, name: string, state: 'active' | 'draft' = 'active') => {
    const row = rowOf(rows, name, state);
    return row ? JSON.parse(row.metadata).external?.credentialsRef : undefined;
};

/** The store as a comparable value, so "nothing was written" is a reading, not a claim. */
const snapshot = (rows: Map<string, Row>) => JSON.stringify(Array.from(rows.entries()).sort());

/** Runs a save expected to be refused; returns the refusal after asserting nothing was written. */
async function refused(
    s: ReturnType<typeof session>,
    request: Parameters<ObjectStackProtocolImplementation['saveMetaItem']>[0],
): Promise<{ code: unknown; status: unknown; message: string }> {
    const before = snapshot(s.rows);
    const writesBefore = s.writes.length;
    let caught: any;
    try {
        await s.protocol.saveMetaItem(request);
    } catch (err) {
        caught = err;
    }
    expect(caught, 'the save was accepted').toBeDefined();
    expect(snapshot(s.rows)).toBe(before);
    expect(s.writes.slice(writesBefore)).toEqual([]);
    return { code: caught.code, status: caught.status, message: String(caught.message) };
}

const expectRuleRefusal = (r: { code: unknown; status: unknown; message: string }) => {
    expect({ code: r.code, status: r.status }, r.message).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
    for (const ref of [OWN_REF, OTHER_REF, UNHELD_REF]) expect(r.message).not.toContain(ref);
};

describe('[#27762] datasource `external.credentialsRef`: a non-system save may only keep its own stored reference', () => {
    describe('refused before anything is written, with one answer whatever the reference names', () => {
        it('a create naming a reference another datasource holds, and one naming a reference no row holds', async () => {
            const s = session();
            const other = await refused(s, { type: 'datasource', name: 'fresh', item: datasourceBody('fresh', 'Fresh', OTHER_REF) });
            const unheld = await refused(s, { type: 'datasource', name: 'fresh', item: datasourceBody('fresh', 'Fresh', UNHELD_REF) });
            expectRuleRefusal(other);
            expect(unheld).toEqual(other);
            expect(rowOf(s.rows, 'fresh')).toBeUndefined();
        });

        it('an edit naming a reference other than the one its own row holds', async () => {
            const s = session();
            const other = await refused(s, { type: 'datasource', name: 'ledger', item: datasourceBody('ledger', 'Ledger', OTHER_REF) });
            const unheld = await refused(s, { type: 'datasource', name: 'ledger', item: datasourceBody('ledger', 'Ledger', UNHELD_REF) });
            expectRuleRefusal(other);
            expect(unheld).toEqual(other);
            expect(storedRefOf(s.rows, 'ledger')).toBe(OWN_REF);
        });

        it('an edit naming a reference where its own row holds none', async () => {
            const s = session();
            expectRuleRefusal(await refused(s, { type: 'datasource', name: 'plain', item: datasourceBody('plain', 'Plain', OTHER_REF) }));
            expect(storedRefOf(s.rows, 'plain')).toBeUndefined();
        });

        it('a draft naming a reference the active row it overlays does not hold', async () => {
            const s = session();
            expectRuleRefusal(await refused(s, {
                type: 'datasource', name: 'ledger', mode: 'draft', item: datasourceBody('ledger', 'Ledger', OTHER_REF),
            }));
            expect(rowOf(s.rows, 'ledger', 'draft')).toBeUndefined();
        });

        it('a reference with the plural type spelling is judged the same', async () => {
            const s = session();
            expectRuleRefusal(await refused(s, { type: 'datasources', name: 'fresh', item: datasourceBody('fresh', 'Fresh', OTHER_REF) }));
        });

        const faces: Array<{ face: string; extra: { writeFace?: MetadataWriteFace; surface?: 'mcp' | 'studio' } }> = [
            { face: 'the REST `PUT` door (`meta-envelope`)', extra: { writeFace: 'meta-envelope' } },
            { face: 'the runtime dispatcher\'s `/meta` door (`meta-dispatch`)', extra: { writeFace: 'meta-dispatch' } },
            { face: 'the package copy (`package-duplicate`)', extra: { writeFace: 'package-duplicate' } },
            { face: 'the unmanaged import (`package-unmanaged-import`)', extra: { writeFace: 'package-unmanaged-import' } },
            { face: 'an MCP save', extra: { surface: 'mcp' } },
        ];
        for (const { face, extra } of faces) {
            it(`on ${face}`, async () => {
                const s = session();
                expectRuleRefusal(await refused(s, {
                    type: 'datasource', name: 'fresh', item: datasourceBody('fresh', 'Fresh', OTHER_REF), ...extra,
                }));
            });
        }
    });

    describe('accepted', () => {
        it('an edit that sends back its own stored reference (the GET → edit → PUT round trip) keeps it', async () => {
            const s = session();
            const served: any = (await s.protocol.getMetaItem({ type: 'datasource', name: 'ledger' })).item;
            expect(served.external?.credentialsRef).toBe(OWN_REF);
            await s.protocol.saveMetaItem({ type: 'datasource', name: 'ledger', item: { ...served, label: 'Ledger (edited)' } });
            expect(JSON.parse(rowOf(s.rows, 'ledger')!.metadata).label).toBe('Ledger (edited)');
            expect(storedRefOf(s.rows, 'ledger')).toBe(OWN_REF);
        });

        it('a first draft that sends back the reference the active row holds keeps it on the draft', async () => {
            const s = session();
            await s.protocol.saveMetaItem({
                type: 'datasource', name: 'ledger', mode: 'draft', item: datasourceBody('ledger', 'Ledger (draft)', OWN_REF),
            });
            expect(storedRefOf(s.rows, 'ledger', 'draft')).toBe(OWN_REF);
        });

        it('a body that names no reference saves as before', async () => {
            const s = session();
            await s.protocol.saveMetaItem({ type: 'datasource', name: 'fresh', packageId: TEST_PKG, item: datasourceBody('fresh', 'Fresh') });
            expect(rowOf(s.rows, 'fresh')).toBeDefined();
            expect(storedRefOf(s.rows, 'fresh')).toBeUndefined();
        });

        it('a server-stated rewrite (`source: \'migrate-stored\'`) keeps its pass-through', async () => {
            const s = session();
            await s.protocol.saveMetaItem({
                type: 'datasource', name: 'plain', item: datasourceBody('plain', 'Plain', OTHER_REF), source: 'migrate-stored',
            });
            expect(storedRefOf(s.rows, 'plain')).toBe(OTHER_REF);
        });
    });
});

/** A reference the datasource admin door has just minted: no stored row holds it. */
const MINTED_REF = 'sys_secret:minted_39398';

describe('[ADR-0070 D1, ruling record 7408558495 (A2)] the admin door\'s minted reference, stated by server code', () => {
    describe('accepted: the body names exactly the stated reference and no other stored row holds it', () => {
        it('a create into a package stores the minted reference with the row', async () => {
            const s = session();
            await s.protocol.saveMetaItem({
                type: 'datasource', name: 'fresh', packageId: TEST_PKG, parentVersion: null,
                item: { ...datasourceBody('fresh', 'Fresh', MINTED_REF), origin: 'runtime' }, mintedCredentialsRef: MINTED_REF,
            });
            expect(rowOf(s.rows, 'fresh')?.package_id).toBe(TEST_PKG);
            expect(storedRefOf(s.rows, 'fresh')).toBe(MINTED_REF);
            expect(JSON.parse(rowOf(s.rows, 'fresh')!.metadata).origin).toBe('runtime');
        });

        it('an edit of a row holding its old reference, and a first bind on a row holding none', async () => {
            const s = session();
            await s.protocol.saveMetaItem({
                type: 'datasource', name: 'ledger', item: datasourceBody('ledger', 'Ledger', MINTED_REF), mintedCredentialsRef: MINTED_REF,
            });
            expect(storedRefOf(s.rows, 'ledger')).toBe(MINTED_REF);
            const second = 'sys_secret:minted_39398_b';
            await s.protocol.saveMetaItem({
                type: 'datasource', name: 'plain', item: datasourceBody('plain', 'Plain', second), mintedCredentialsRef: second,
            });
            expect(storedRefOf(s.rows, 'plain')).toBe(second);
        });
    });

    describe('every other judge still runs, and nothing is written', () => {
        it('a create naming no package is still 422 WRITABLE_PACKAGE_REQUIRED', async () => {
            const s = session();
            const r = await refused(s, {
                type: 'datasource', name: 'fresh', parentVersion: null,
                item: datasourceBody('fresh', 'Fresh', MINTED_REF), mintedCredentialsRef: MINTED_REF,
            });
            expect({ code: r.code, status: r.status }, r.message).toEqual({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422 });
        });

        it('a body reference other than the stated one is still 400', async () => {
            const s = session();
            expectRuleRefusal(await refused(s, {
                type: 'datasource', name: 'fresh', packageId: TEST_PKG,
                item: datasourceBody('fresh', 'Fresh', UNHELD_REF), mintedCredentialsRef: MINTED_REF,
            }));
            expectRuleRefusal(await refused(s, {
                type: 'datasource', name: 'ledger', item: datasourceBody('ledger', 'Ledger', OTHER_REF), mintedCredentialsRef: MINTED_REF,
            }));
        });

        it('(A2) a stated reference another stored datasource row holds is refused 400, as an unstated one is', async () => {
            const s = session();
            expectRuleRefusal(await refused(s, {
                type: 'datasource', name: 'fresh', packageId: TEST_PKG,
                item: datasourceBody('fresh', 'Fresh', OTHER_REF), mintedCredentialsRef: OTHER_REF,
            }));
            expectRuleRefusal(await refused(s, {
                type: 'datasource', name: 'plain', item: datasourceBody('plain', 'Plain', OWN_REF), mintedCredentialsRef: OWN_REF,
            }));
        });

        it('the reference written into the body, not stated by the caller, passes nothing', async () => {
            const s = session();
            const before = snapshot(s.rows);
            const caught: any = await s.protocol.saveMetaItem({
                type: 'datasource', name: 'fresh', packageId: TEST_PKG,
                item: { ...datasourceBody('fresh', 'Fresh', UNHELD_REF), mintedCredentialsRef: UNHELD_REF },
            }).then(() => undefined, (err: unknown) => err);
            expect(caught, 'the save was accepted').toBeDefined();
            expect([caught.code, caught.status], String(caught.message)).toEqual(['INVALID_METADATA', 422]);
            expect(snapshot(s.rows)).toBe(before);
        });

        it('(A2) a reference only a draft row holds is held', async () => {
            const s = session();
            const draftRef = 'sys_secret:held_by_a_draft_39398';
            await s.protocol.saveMetaItem({
                type: 'datasource', name: 'vault', mode: 'draft', item: datasourceBody('vault', 'Vault', draftRef), mintedCredentialsRef: draftRef,
            });
            expect(storedRefOf(s.rows, 'vault', 'draft')).toBe(draftRef);
            expectRuleRefusal(await refused(s, {
                type: 'datasource', name: 'fresh', packageId: TEST_PKG,
                item: datasourceBody('fresh', 'Fresh', draftRef), mintedCredentialsRef: draftRef,
            }));
        });
    });
});

/**
 * A row stored before #8078: cleartext in `config` under the canonical key, a
 * former alias spelling and a URL userinfo password, each refused by the
 * datasource schema today.
 */
const LEGACY_CONFIG = {
    host: 'db.internal',
    database: 'legacy',
    username: 'app',
    password: 'hunter2',
    passwd: 'alias-secret',
    url: 'postgresql://app:url-secret@db.internal/legacy',
};
const legacyBody = () => ({ name: 'legacy', label: 'Legacy', driver: 'postgres', origin: 'runtime', config: { ...LEGACY_CONFIG } });

function legacySession() {
    const s = session();
    const where = { type: 'datasource', name: 'legacy', organization_id: null, package_id: null, state: 'active' };
    const body = legacyBody();
    s.rows.set(keyOf(where), { id: 'r_seed_legacy', ...where, metadata: JSON.stringify(body), checksum: hashSpec(body), version: 1 });
    return s;
}

const storedBodyOf = (rows: Map<string, Row>, name: string) => JSON.parse(rowOf(rows, name)!.metadata);

describe('[#39398 M1] the admin door\'s edit of a legacy row: the served form, saved on the real save', () => {
    it('control: the at-rest body itself, with a new label, is refused 422 INVALID_METADATA and nothing is written', async () => {
        const s = legacySession();
        const before = snapshot(s.rows);
        const caught: any = await s.protocol.saveMetaItem({
            type: 'datasource', name: 'legacy', item: { ...legacyBody(), label: 'Legacy (edited)' },
        }).then(() => undefined, (err: unknown) => err);
        expect(caught, 'the save was accepted').toBeDefined();
        expect([caught.code, caught.status], String(caught.message)).toEqual(['INVALID_METADATA', 422]);
        expect(snapshot(s.rows)).toBe(before);
    });

    it('the door\'s served form is what a read serves for the row', async () => {
        const s = legacySession();
        const { _diagnostics, ...served }: any = (await s.protocol.getMetaItem({ type: 'datasource', name: 'legacy' })).item;
        expect(getMetadataTypeRedactor('datasource')!(legacyBody()).item).toEqual(served);
        expect(Object.keys(served.config).sort()).toEqual(['database', 'host', 'url', 'username']);
    });

    const edits: Array<[string, Record<string, unknown>]> = [
        ['a label edit', { label: 'Legacy (edited)' }],
        ['`active: false`', { active: false }],
    ];
    for (const [edit, patch] of edits) {
        it(`${edit} saves, and every credential the row holds is carried forward`, async () => {
            const s = legacySession();
            const servedForm = getMetadataTypeRedactor('datasource')!(legacyBody()).item;
            await s.protocol.saveMetaItem({ type: 'datasource', name: 'legacy', item: { ...servedForm, ...patch } });
            const stored = storedBodyOf(s.rows, 'legacy');
            expect(stored).toMatchObject(patch);
            expect(stored.config).toEqual(LEGACY_CONFIG);
        });
    }
});

/** Seeds one package-less runtime row under `name` with exactly `body`. */
function seedBody(rows: Map<string, Row>, name: string, body: Record<string, unknown>) {
    const where = { type: 'datasource', name, organization_id: null, package_id: null, state: 'active' };
    rows.set(keyOf(where), { id: `r_seed_${name}`, ...where, metadata: JSON.stringify(body), checksum: hashSpec(body), version: 1 });
}

/** The positions an answer names as dropped (`withheld-key-dropped`), in the advisory's own path spelling. */
const droppedOn = (answer: unknown) =>
    (((answer as { advisories?: Array<{ rule?: string; path?: string }> })?.advisories) ?? [])
        .filter((a) => a.rule === 'withheld-key-dropped')
        .map((a) => a.path);

const servedFormOf = (body: Record<string, unknown>) => getMetadataTypeRedactor('datasource')!(body).item;

describe('[ruling record 7416154891, F1 A] a body that binds a credentials reference does not get the inline credential slot carried forward', () => {
    const bothBody = () => ({ ...legacyBody(), name: 'both', external: { credentialsRef: OWN_REF } });

    it('/meta GET → edit → PUT of a row holding a reference and an inline copy: the copy is dropped and named; the aliases and the URL password are carried', async () => {
        const s = session();
        seedBody(s.rows, 'both', bothBody());
        const served: any = (await s.protocol.getMetaItem({ type: 'datasource', name: 'both' })).item;
        const { _diagnostics, ...item } = served;

        const answer = await s.protocol.saveMetaItem({ type: 'datasource', name: 'both', item: { ...item, label: 'Both (edited)' } });

        const stored = storedBodyOf(s.rows, 'both');
        const { password: _dropped, ...kept } = LEGACY_CONFIG;
        expect(stored.config).toEqual(kept);
        expect(stored.external).toEqual({ credentialsRef: OWN_REF });
        expect(rowOf(s.rows, 'both')!.metadata).not.toContain('hunter2');
        expect(droppedOn(answer)).toEqual(['datasources[0].config.password']);
    });

    it('the credential migration\'s body (served form, the minted reference bound and stated): the stored row holds the reference and no inline password', async () => {
        const s = legacySession();
        const { password: _bound, ...rest } = LEGACY_CONFIG;
        const migrated = { ...legacyBody(), config: rest, external: { credentialsRef: MINTED_REF } };

        const answer = await s.protocol.saveMetaItem({
            type: 'datasource', name: 'legacy', item: servedFormOf(migrated), mintedCredentialsRef: MINTED_REF,
        });

        const stored = storedBodyOf(s.rows, 'legacy');
        expect(stored.config).toEqual(rest);
        expect(stored.external).toEqual({ credentialsRef: MINTED_REF });
        expect(rowOf(s.rows, 'legacy')!.metadata).not.toContain('hunter2');
        expect(droppedOn(answer)).toEqual(['datasources[0].config.password']);

        // A restart reads the row at rest: a fresh save door serves it clean.
        const restarted = new ObjectStackProtocolImplementation(s.engine);
        const { _diagnostics, ...reread }: any = (await restarted.getMetaItem({ type: 'datasource', name: 'legacy' })).item;
        expect(reread).toEqual(servedFormOf(stored));
        expect(reread.external).toEqual({ credentialsRef: MINTED_REF });
    });

    it('control: the same body with no reference bound keeps the inline credential, and names no drop', async () => {
        const s = legacySession();
        const answer = await s.protocol.saveMetaItem({ type: 'datasource', name: 'legacy', item: { ...servedFormOf(legacyBody()), label: 'Legacy (edited)' } });
        expect(storedBodyOf(s.rows, 'legacy').config).toEqual(LEGACY_CONFIG);
        expect(droppedOn(answer)).toEqual([]);
    });
});

describe('[ruling record 7416154891, F2 A] a row the schema refuses for a non-credential key saves once the edit sends the config corrected', () => {
    const residueBody = () => ({ ...legacyBody(), name: 'residue', config: { ...LEGACY_CONFIG, legacyOption: 'x' } });

    it('`active: false` alone is refused; with the config sent without the refused key it saves, and the credentials are carried forward', async () => {
        const s = session();
        seedBody(s.rows, 'residue', residueBody());
        const served = servedFormOf(residueBody()) as { config: Record<string, unknown> };

        const before = snapshot(s.rows);
        const caught: any = await s.protocol.saveMetaItem({ type: 'datasource', name: 'residue', item: { ...served, active: false } })
            .then(() => undefined, (err: unknown) => err);
        expect([caught?.code, caught?.status], String(caught?.message)).toEqual(['INVALID_METADATA', 422]);
        expect(String(caught.message)).toContain('legacyOption');
        expect(snapshot(s.rows)).toBe(before);

        const { legacyOption: _refused, ...corrected } = served.config;
        await s.protocol.saveMetaItem({ type: 'datasource', name: 'residue', item: { ...served, config: corrected, active: false } });

        const stored = storedBodyOf(s.rows, 'residue');
        expect(stored.active).toBe(false);
        expect(stored.config).toEqual(LEGACY_CONFIG);
    });
});
