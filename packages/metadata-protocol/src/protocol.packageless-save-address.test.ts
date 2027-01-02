// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#23165, ADR-0048] Where a direct save that names no package writes.
 *
 * A `sys_metadata` row is keyed `(org, type, name, package_id)`. A save that
 * named no package wrote the package-unbound row, always: for an item a
 * package owns (`PUT /api/v1/meta/app/lanebapp_app` with no `?package=`, after
 * the item was saved into `com.qa.lanebapp`), it minted a second, package-less
 * row beside the package's and answered `200` "Saved app 'lanebapp_app'
 * (env-wide, state=active)", while the item read kept serving the package's
 * row. Measured on a booted showcase: the console's "Disable" showed success
 * and nothing changed. The draft save already resolved its address from the
 * package of the item's active row (#11087, `resolveWriteHead`); the direct
 * save did not.
 *
 * Pinned here, through the real save and read doors:
 *
 *  - the round trip: a package-less save of a single-package item writes the
 *    package's row, the item read serves it next, no second row is minted, and
 *    the receipt names the package;
 *  - the item read's `version` names the row that save writes, so a read
 *    followed by a save with the served token is accepted;
 *  - an item two packages hold: the package-less save is refused,
 *    `409 RESOURCE_CONFLICT`, naming both, and nothing is written; naming one
 *    package saves. The two-package state is measured reachable through the
 *    door first;
 *  - the save is a save naming the resolved package: the row keeps its stored
 *    lock family, and a read-only package answers what `?package=` naming it
 *    answers;
 *  - CONTROL: an item with no package binding keeps the package-unbound row,
 *    and its receipt reads byte for byte as before;
 *  - `packageId: null` names no package, as `undefined` does (the request
 *    contract states both);
 *  - CONTROL: a package-less row minted beside a package's row before the fix
 *    stays as it is, and a server-stated rewrite of that row (the
 *    stored-metadata migration passes `packageId: null`) still writes it;
 *  - [#28576, ADR-0146 D11] an item a code package ships: the package-less save
 *    is refused naming the base's pair and the migration ceremony, with no
 *    stored row or with an overlay row bound to the code package (stored
 *    before [#28905] closed the save naming the package too), and writes
 *    nothing;
 *  - the draft path: a package-less draft save still inherits the package
 *    (its own suite, `sys-metadata-repository.draft-package-inherit.test.ts`,
 *    holds the rest).
 *  - [#23291] the read naming no package serves the row that save writes,
 *    with a package-unbound row stored beside the package's: the card's five
 *    steps, both storage orders (the plain and the layered read), the draft
 *    reads and their corner, the stand-in for another package, and an item
 *    another package holds too.
 *  - [#23495] the per-item publish and the draft discard naming no package act
 *    on the draft the draft save naming none writes: the card's two states in
 *    both storage orders, the package-unbound draft of a package's item
 *    (promoted into the package), two packages (refused), and an item never
 *    published into a package; the draft save's receipt names the package it
 *    inherits.
 *
 * Refusals are asserted as the envelope an HTTP boundary answers with
 * (`resolveThrownHttpError`): `code` and `status`, never a bare throw.
 *
 * The engine below is a stub: this package cannot import `@objectstack/objectql`
 * (that package depends on this one). It keeps real rows, so the REAL save and
 * read doors run against it, and its write verbs route through the producer's
 * own dispatch predicates.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch, isCodeArtifactBody } from '@objectstack/metadata-core';
import { applyProtection } from '@objectstack/spec/shared';
import { GetMetaItemResponseSchema } from '@objectstack/spec/api';
import { resolveThrownHttpError } from '@objectstack/types';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import { resetEnvWritableMetadataTypes } from './sys-metadata-repository.js';

type Row = Record<string, any>;

/** A writable runtime package: no manifest booted it, and no read-only scope. */
const WRITABLE = 'com.qa.lanebapp';
const OTHER_WRITABLE = 'com.qa.otherapp';
/** A code package: its manifest was booted, so it is read-only (ADR-0070). */
const CODE_PACKAGE = 'com.example.showcase';
/** An installed package with a read-only manifest scope. */
const INSTALLED_READ_ONLY = 'com.vendor.installed';

/** Equality and `null`; any other operator is refused, so a matcher that ignored one cannot prove anything. */
/** [#24371] One `where` value as the store reads it: `{ $in: [...] }` (the by-name read's both-spellings `type`) or equality. */
const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

function matches(row: Row, where: Record<string, unknown> = {}): boolean {
    for (const [key, want] of Object.entries(where)) {
        if (want === undefined) continue;
        if (key.startsWith('$')) throw new Error(`stub engine: unsupported operator ${key}`);
        if (want !== null && typeof want === 'object' && !Array.isArray((want as { $in?: unknown }).$in)) {
            throw new Error(`stub engine: unsupported operator on ${key}`);
        }
        if (!whereValueMatches(row[key] ?? null, want)) return false;
    }
    return true;
}

/**
 * A stub engine that keeps rows, and a registry holding what a code package's
 * loader registered (each artifact as `applyProtection` leaves it).
 */
/** The objects the actions here are bound to, as the deployment serves them. */
const SERVED_OBJECTS = ['invoice', 'product', 'task'].map((name) => ({
    name, label: name, fields: { name: { type: 'text', label: 'Name' } },
}));

function makeProtocol(artifacts: Array<{ type: string; item: Record<string, unknown> }> = []) {
    const tables = new Map<string, Row[]>();
    const table = (name: string) => {
        if (!tables.has(name)) tables.set(name, []);
        return tables.get(name)!;
    };
    let nextId = 0;
    const writes: Array<{ op: string; table: string }> = [];
    const shipped = (type: string, name: string) => artifacts
        .filter((a) => a.type === type && a.item.name === name)
        .map((a) => a.item);
    const engine: any = {
        manifests: new Set([CODE_PACKAGE]),
        async find(t: string, q?: { where?: Record<string, unknown>; limit?: number }) {
            const rows = table(t).filter((r) => matches(r, q?.where));
            return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
        },
        async findOne(t: string, q: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(t, q);
            return table(t).find((r) => matches(r, q.where)) ?? null;
        },
        async insert(t: string, data: Row) {
            writes.push({ op: 'insert', table: t });
            nextId += 1;
            const row = { id: `r_${nextId}`, ...data };
            table(t).push(row);
            return { ...row };
        },
        async update(t: string, data: Row, q?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, q);
            writes.push({ op: 'update', table: t });
            const where = (q as { where?: Record<string, unknown> } | undefined)?.where;
            const hit = table(t).filter((r) => matches(r, where));
            for (const r of hit) Object.assign(r, data);
            return { id: hit[0]?.id ?? null };
        },
        async delete(t: string, q?: Record<string, unknown>) {
            assertEngineDeleteDispatch(q);
            writes.push({ op: 'delete', table: t });
            const where = (q as { where?: Record<string, unknown> } | undefined)?.where;
            const keep = table(t).filter((r) => !matches(r, where));
            const deleted = table(t).length - keep.length;
            tables.set(t, keep);
            return { deleted };
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => {},
            registerObject: () => {},
            unregisterItem: () => {},
            getArtifactItem: (type: string, name: string) => shipped(type, name).find((item) => isCodeArtifactBody(item)),
            getItem: (type: string, name: string) => shipped(type, name)[0],
            // [#35143] The deployment serves the objects this file's actions are
            // bound to: the action door refuses a binding to an object it does
            // not serve.
            listItems: (type: string) => [
                ...(type === 'object' ? SERVED_OBJECTS : []),
                ...artifacts.filter((a) => a.type === type).map((a) => a.item),
            ],
            getObject: () => undefined,
            // [#26708] Every package this file names is installed — an
            // authored base through the package door, the code package by its
            // boot — or a save naming it is refused before any rule here.
            // [#28576] The code package declares a namespace and a SemVer
            // version, so its pair can be ensured and `os migrate
            // packageless-overlays` could move its rows: the close applies.
            getPackage: (id: string) => (id === INSTALLED_READ_ONLY
                ? { manifest: { id, scope: 'cloud' } }
                : id === CODE_PACKAGE ? { manifest: { id, namespace: 'showcase', version: '0.1.0' } }
                    : [WRITABLE, OTHER_WRITABLE, 'com.qa.thirdapp'].includes(id) ? { manifest: { id } } : undefined),
            isPackageDisabled: () => false,
            applyNavContributions: (app: unknown) => app,
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
    const metadataWrites = () => writes.filter((w) => w.table === 'sys_metadata' && w.op !== 'delete');
    const rows = (type: string, name: string, state = 'active') =>
        table('sys_metadata').filter((r) => r.type === type && r.name === name && r.state === state);
    /** A row as an older build left it, written straight into the table. */
    const seedRow = (row: Row) => {
        nextId += 1;
        table('sys_metadata').push({ id: `seed_${nextId}`, organization_id: null, state: 'active', version: 1, ...row });
    };
    return { protocol, metadataWrites, rows, seedRow, engine };
}

const app = (name: string, extra: Record<string, unknown> = {}) => ({ name, label: `App ${name}`, ...extra });

/** The stored body of each row, by binding: `null` for the package-unbound row. */
function bodiesByBinding(rows: Row[]): Record<string, Record<string, unknown>> {
    return Object.fromEntries(rows.map((r) => [String(r.package_id ?? null), JSON.parse(r.metadata)]));
}

async function refusalOf(run: () => Promise<unknown>): Promise<any> {
    try {
        await run();
    } catch (e) {
        return e;
    }
    throw new Error('expected the call to be refused, but it resolved');
}

/** A view a code package ships, as its loader registers it. */
function packagedView(name: string) {
    const item: Record<string, unknown> = {
        name, label: `Packaged ${name}`, object: 'task', viewKind: 'list', columns: [{ field: 'name', label: 'Name' }],
    };
    applyProtection(item, { packageId: CODE_PACKAGE, packageVersion: '1.0.0' });
    return { type: 'view', item };
}

const viewBody = (name: string, label: string) => ({
    name, label, object: 'task', viewKind: 'list', columns: [{ field: 'name', label: 'Name' }],
});

const ENV_KEYS = ['OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED', 'OS_METADATA_WRITABLE'] as const;
const savedEnv: Record<string, string | undefined> = {};
beforeEach(() => {
    for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
    for (const k of ENV_KEYS) delete process.env[k];
    resetEnvWritableMetadataTypes();
});
afterEach(() => {
    for (const k of ENV_KEYS) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
    }
    resetEnvWritableMetadataTypes();
});

describe('a package-less direct save of an item ONE package owns writes that package\'s row', () => {
    it('the card\'s probe: the write is what the item read serves next, no second row, and the receipt names the package', async () => {
        const { protocol, rows } = makeProtocol();
        const name = 'lanebapp_app';
        await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE });

        const saved = await protocol.saveMetaItem({ type: 'app', name, item: app(name, { active: false }) });

        expect(saved.success).toBe(true);
        expect(saved.message).toBe(`Saved app '${name}' (env-wide, package=${WRITABLE}, state=active) [seq=${saved.seq}]`);
        expect(rows('app', name).map((r) => r.package_id ?? null)).toEqual([WRITABLE]);
        expect(bodiesByBinding(rows('app', name))[WRITABLE]).toMatchObject({ active: false });
        const read = await protocol.getMetaItem({ type: 'app', name });
        expect(read.item).toMatchObject({ active: false, _packageId: WRITABLE });
        // The read naming the package serves the same row.
        expect((await protocol.getMetaItem({ type: 'app', name, packageId: WRITABLE })).item).toMatchObject({ active: false });
    });

    it('packageId: null names no package too, as the request contract states', async () => {
        const { protocol, rows } = makeProtocol();
        const name = 'null_named_app';
        await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE });
        const saved = await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'Edited' }), packageId: null });
        expect(saved.message).toContain(`package=${WRITABLE}`);
        expect(rows('app', name).map((r) => r.package_id ?? null)).toEqual([WRITABLE]);
    });

    it('both author faces resolve the same address', async () => {
        for (const writeFace of ['meta-envelope', 'meta-dispatch'] as const) {
            const { protocol, rows } = makeProtocol();
            const name = `face_${writeFace.replace('-', '_')}`;
            await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE, writeFace });
            await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'Edited' }), writeFace });
            expect(rows('app', name).map((r) => r.package_id ?? null), writeFace).toEqual([WRITABLE]);
            expect((await protocol.getMetaItem({ type: 'app', name })).item.label, writeFace).toBe('Edited');
        }
    });

    it('the item read\'s version names the row that save writes, so read → save with the served token is accepted', async () => {
        const { protocol, rows } = makeProtocol();
        const name = 'token_app';
        await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE });

        const read = await protocol.getMetaItem({ type: 'app', name });
        expect(read.version).toEqual(expect.any(String));
        // The same token the read naming the package serves: one address.
        expect((await protocol.getMetaItem({ type: 'app', name, packageId: WRITABLE })).version).toBe(read.version);

        const saved = await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'Pinned' }), parentVersion: read.version });
        expect(saved.success).toBe(true);
        expect(rows('app', name).map((r) => r.package_id ?? null)).toEqual([WRITABLE]);

        // The token it replaced is stale now, and a create assertion meets a
        // row that exists: both are the optimistic lock's 409.
        for (const parentVersion of [read.version, null]) {
            const envelope = resolveThrownHttpError(await refusalOf(() => protocol.saveMetaItem({
                type: 'app', name, item: app(name, { label: 'Stale' }), parentVersion,
            })));
            expect(envelope.status, String(parentVersion)).toBe(409);
            expect(envelope.code, String(parentVersion)).toBe('METADATA_CONFLICT');
        }
        expect(rows('app', name)).toHaveLength(1);
    });

    it('the save is a save naming that package: the row keeps the lock family it stores', async () => {
        const { protocol, rows } = makeProtocol();
        const name = 'stamped_app';
        const stamped = { _lock: 'no-delete', _lockReason: 'Stamped by the platform.', _lockSource: 'package' };
        // A server face stamps the family onto the package's row.
        await protocol.saveMetaItem({
            type: 'app', name, item: app(name, stamped), packageId: WRITABLE, source: 'migrate-stored', force: true,
        });

        // An author save that says nothing about the lock.
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'Edited' }) });

        expect(rows('app', name)).toHaveLength(1);
        expect(bodiesByBinding(rows('app', name))[WRITABLE]).toMatchObject({ label: 'Edited', ...stamped });
        const read = await protocol.getMetaItem({ type: 'app', name });
        expect(read).toMatchObject({ lock: 'no-delete', deletable: false });
    });

    it('a read-only package answers what ?package= naming it answers', async () => {
        const { protocol, rows, seedRow, metadataWrites } = makeProtocol();
        const name = 'installed_app';
        seedRow({ type: 'app', name, package_id: INSTALLED_READ_ONLY, metadata: JSON.stringify(app(name)), checksum: 'sha-installed' });

        const named = resolveThrownHttpError(await refusalOf(() => protocol.saveMetaItem({
            type: 'app', name, item: app(name, { label: 'Edited' }), packageId: INSTALLED_READ_ONLY,
        })));
        const unnamed = resolveThrownHttpError(await refusalOf(() => protocol.saveMetaItem({
            type: 'app', name, item: app(name, { label: 'Edited' }),
        })));

        expect(named).toMatchObject({ status: 422, code: 'WRITABLE_PACKAGE_REQUIRED' });
        expect(unnamed).toMatchObject({ status: named.status, code: named.code });
        expect(rows('app', name).map((r) => r.package_id ?? null)).toEqual([INSTALLED_READ_ONLY]);
        expect(metadataWrites()).toEqual([]);
    });
});

/**
 * [ADR-0150 D4, ruling 6902014292] An ACTION is keyed `(package, objectName,
 * name)`, so the re-address above (the generic one, pinned for a type-agnostic
 * item) does not reach an action body bound to an object no package binds the
 * name to: that save writes the environment's own row on that object, and the
 * package's item stays where it is. Save, read and execution then key the
 * action alike.
 *
 * FROM (main): the save was re-addressed into the one holder, so its receipt
 * named the package and the package's action moved to the other object.
 */
describe('[ADR-0150 D4] a package-less save of an ACTION on an object the holder does not bind', () => {
    const action = (name: string, label: string, objectName?: string) => ({
        name, label, type: 'url', target: `https://example.invalid/${label}`, ...(objectName ? { objectName } : {}),
    });
    const NAME = 'approve_p';
    /**
     * [#38174, ADR-0070 D1] The environment's own action is a NEW item at its
     * key (ADR-0150 D4), so no door creates it package-less any more: it is a
     * legacy loose row, laid as an older build left it, and each environment
     * save below runs in place over it.
     */
    const layEnv = (seed: (row: Row) => void, objectName: string | undefined, state: 'active' | 'draft') => seed({
        type: 'action', name: NAME, package_id: null, state,
        metadata: JSON.stringify(action(NAME, 'env0', objectName)), checksum: 'sha-env0',
    });
    /** The stored rows of the action, by binding: `[package or null, objectName, label]`. */
    const stored = (rows: Row[]) => rows
        .map((r) => [r.package_id ?? null, JSON.parse(r.metadata).objectName ?? null, JSON.parse(r.metadata).label])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

    it('[#38174, contract review 7396202327 M2] TO: with no environment row stored, the save on `task` is the environment\'s NEW item, refused 422 WRITABLE_PACKAGE_REQUIRED; nothing is written', async () => {
        const { protocol, rows, metadataWrites } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
        const before = metadataWrites().length;

        for (const mode of ['publish', 'draft'] as const) {
            const err = resolveThrownHttpError(await refusalOf(() => protocol.saveMetaItem({
                type: 'action', name: NAME, item: action(NAME, 'env', 'task'), ...(mode === 'draft' ? { mode } : {}),
            })));
            expect([mode, err.status, err.code]).toEqual([mode, 422, 'WRITABLE_PACKAGE_REQUIRED']);
        }
        // An object-less body is its own key too.
        const objectless = resolveThrownHttpError(await refusalOf(() => protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env') })));
        expect([objectless.status, objectless.code]).toEqual([422, 'WRITABLE_PACKAGE_REQUIRED']);
        expect(metadataWrites()).toHaveLength(before);
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p']]);
        expect(rows('action', NAME, 'draft')).toEqual([]);
    });

    it('[#38174] CONTROL: the save on `invoice`, the object P binds, is still P\'s customization, not a create', async () => {
        const { protocol, rows } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'edited', 'invoice') });
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'edited']]);
    });

    it('FROM/TO: P holds the name on `invoice`; the save on `task` writes the environment\'s row, and P\'s row is untouched', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });

        layEnv(seedRow, 'task', 'active');
        const saved = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') });

        // FROM: `(env-wide, package=com.qa.lanebapp, …)` and ONE row, P's, on `task`.
        expect(saved.message).toBe(`Saved action '${NAME}' (env-wide, state=active) [seq=${saved.seq}]`);
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, 'task', 'env']]);
    });

    it('the read after the save: `?package=P` still answers P\'s item on `invoice`', async () => {
        const { protocol, seedRow } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
        layEnv(seedRow, 'task', 'active');
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') });

        // FROM: `['task', 'env']`, the environment's body under P. The bare
        // read is pinned over HTTP on a real boot (its served item is the
        // registry's), `action-save-packageless-other-object.dogfood.test.ts`.
        const atPackage = (await protocol.getMetaItem({ type: 'action', name: NAME, packageId: WRITABLE })).item;
        expect([atPackage.objectName, atPackage.label]).toEqual(['invoice', 'p']);
    });

    it('a second package-less save on `task` edits the environment\'s row again; P\'s row is still untouched', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
        layEnv(seedRow, 'task', 'active');
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') });

        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env2', 'task') });

        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, 'task', 'env2']]);
    });

    it('an object-less body is its own key too: the environment\'s row, P\'s row untouched', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });

        layEnv(seedRow, undefined, 'active');
        const saved = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env') });

        expect(saved.message).not.toContain('package=');
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, null, 'env']]);
    });

    it('two packages holding the name on two other objects: the environment\'s row (FROM: 409 naming both)', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'q', 'product'), packageId: OTHER_WRITABLE });

        layEnv(seedRow, 'task', 'active');
        const saved = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') });

        expect(saved.success).toBe(true);
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [OTHER_WRITABLE, 'product', 'q'], [null, 'task', 'env']]);
    });

    it('a SOLE DISABLED holder on `invoice`: the save on `task` writes the environment\'s row (FROM: into the disabled package\'s row)', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
        protocol.engine.registry.isPackageDisabled = (id: string) => id === WRITABLE;

        layEnv(seedRow, 'task', 'active');
        const saved = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') });

        expect(saved.message).not.toContain('package=');
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, 'task', 'env']]);
    });

    it('a SOLE binding on `invoice` to a package that is NOT INSTALLED: the save on `task` writes the environment\'s row (FROM: 422 naming the package)', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        const GONE = 'com.qa.uninstalled';
        seedRow({ type: 'action', name: NAME, package_id: GONE, metadata: JSON.stringify(action(NAME, 'gone', 'invoice')), checksum: 'sha-gone' });

        layEnv(seedRow, 'task', 'active');
        const saved = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') });

        expect(saved.success).toBe(true);
        expect(stored(rows('action', NAME))).toEqual([[GONE, 'invoice', 'gone'], [null, 'task', 'env']]);
    });

    it('an ENABLED holder on `invoice` beside a DISABLED holder on `task`: the save on `task` is refused, never the enabled holder\'s item moved, nor the disabled holder\'s hidden row written (#42953)', async () => {
        const { protocol, rows } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'q', 'task'), packageId: OTHER_WRITABLE });
        protocol.engine.registry.isPackageDisabled = (id: string) => id === OTHER_WRITABLE;

        const error: any = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'edited', 'task') }).then(() => undefined, (e: any) => e);

        // The address at `task` holds only the disabled holder, whose row no read shows.
        expect(error).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(error.message).toContain('?package=');
        expect(error.message).not.toContain(OTHER_WRITABLE);
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [OTHER_WRITABLE, 'task', 'q']]);
    });

    it('the DRAFT save on `task` writes the environment\'s draft (FROM: P\'s draft), and P\'s rows are untouched', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });

        layEnv(seedRow, 'task', 'draft');
        const drafted = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' });

        // FROM: `(env-wide, package=com.qa.lanebapp, state=draft)`.
        expect(drafted.message).toBe(`Saved action '${NAME}' (env-wide, state=draft) [seq=${drafted.seq}]`);
        expect(stored(rows('action', NAME, 'draft'))).toEqual([[null, 'task', 'env']]);
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p']]);
    });

    it('the DRAFT save on `task` beside a sole binding on `invoice` to a package that is NOT INSTALLED: the environment\'s draft (FROM: 422 naming the package)', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        const GONE = 'com.qa.uninstalled';
        seedRow({ type: 'action', name: NAME, package_id: GONE, metadata: JSON.stringify(action(NAME, 'gone', 'invoice')), checksum: 'sha-gone' });

        layEnv(seedRow, 'task', 'draft');
        const drafted = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' });

        expect(drafted.success).toBe(true);
        expect(stored(rows('action', NAME, 'draft'))).toEqual([[null, 'task', 'env']]);
        expect(stored(rows('action', NAME))).toEqual([[GONE, 'invoice', 'gone']]);
    });

    it('the per-item publish naming no package promotes that draft into the environment\'s row (FROM: over P\'s item on `invoice`)', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
        layEnv(seedRow, 'task', 'draft');
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' });

        const published = await protocol.publishMetaItem({ type: 'action', name: NAME });

        expect(published.success).toBe(true);
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, 'task', 'env']]);
        expect(rows('action', NAME, 'draft')).toEqual([]);
    });

    it('the per-item publish of the draft beside a sole binding to a package that is NOT INSTALLED: the environment\'s row', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        const GONE = 'com.qa.uninstalled';
        seedRow({ type: 'action', name: NAME, package_id: GONE, metadata: JSON.stringify(action(NAME, 'gone', 'invoice')), checksum: 'sha-gone' });
        layEnv(seedRow, 'task', 'draft');
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' });

        await protocol.publishMetaItem({ type: 'action', name: NAME });

        expect(stored(rows('action', NAME))).toEqual([[GONE, 'invoice', 'gone'], [null, 'task', 'env']]);
        expect(rows('action', NAME, 'draft')).toEqual([]);
    });

    describe('two packages holding the name on two other objects: the draft save, its publish and its discard (FROM: 409 naming both at each door)', () => {
        async function twoHolders() {
            const fixture = makeProtocol();
            await fixture.protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            await fixture.protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'q', 'product'), packageId: OTHER_WRITABLE });
            return fixture;
        }

        it('the draft save writes the environment\'s draft', async () => {
            const { protocol, rows, seedRow } = await twoHolders();

            layEnv(seedRow, 'task', 'draft');
            const drafted = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' });

            expect(drafted.message).toBe(`Saved action '${NAME}' (env-wide, state=draft) [seq=${drafted.seq}]`);
            expect(stored(rows('action', NAME, 'draft'))).toEqual([[null, 'task', 'env']]);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [OTHER_WRITABLE, 'product', 'q']]);
        });

        it('the per-item publish naming no package promotes it into the environment\'s row', async () => {
            const { protocol, rows, seedRow } = await twoHolders();
            layEnv(seedRow, 'task', 'draft');
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' });

            const published = await protocol.publishMetaItem({ type: 'action', name: NAME });

            expect(published.success).toBe(true);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [OTHER_WRITABLE, 'product', 'q'], [null, 'task', 'env']]);
            expect(rows('action', NAME, 'draft')).toEqual([]);
        });

        it('the draft discard naming no package removes it; both packages\' rows untouched', async () => {
            const { protocol, rows, seedRow } = await twoHolders();
            layEnv(seedRow, 'task', 'draft');
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' });

            const receipt = await protocol.deleteMetaItem({ type: 'action', name: NAME, state: 'draft' });

            expect(receipt.success).toBe(true);
            expect(rows('action', NAME, 'draft')).toEqual([]);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [OTHER_WRITABLE, 'product', 'q']]);
        });
    });

    it('an ENABLED holder on `invoice`, and an ENABLED and a DISABLED holder on `task`: the save on `task` is refused naming the two enabled holders, as the CONTROL below without the disabled one', async () => {
        const { protocol, rows, metadataWrites } = makeProtocol();
        const THIRD = 'com.qa.thirdapp';
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'q', 'task'), packageId: OTHER_WRITABLE });
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'r', 'task'), packageId: THIRD });
        protocol.engine.registry.isPackageDisabled = (id: string) => id === THIRD;

        const before = metadataWrites().length;

        const err = await refusalOf(() => protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'edited', 'task') }));

        const envelope = resolveThrownHttpError(err);
        expect([envelope.status, envelope.code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(String(err.message)).toContain(`'${WRITABLE}', '${OTHER_WRITABLE}'`);
        expect(String(err.message)).not.toContain(THIRD);
        expect(metadataWrites()).toHaveLength(before);
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [OTHER_WRITABLE, 'task', 'q'], [THIRD, 'task', 'r']]);
    });

    describe('the one package-unbound slot per name: an environment-own write over a holder\'s customization is refused, over the environment\'s own item on another object it moves it', () => {
        it('P on `invoice` and a package-unbound row on `invoice` (P\'s customization): the save on `task` is refused 409, and nothing is written (FROM: that row rewritten onto `task`)', async () => {
            const { protocol, rows, seedRow, metadataWrites } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            seedRow({ type: 'action', name: NAME, package_id: null, metadata: JSON.stringify(action(NAME, 'custom', 'invoice')), checksum: 'sha-custom' });
            const before = metadataWrites().length;

            const err = await refusalOf(() => protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') }));

            const envelope = resolveThrownHttpError(err);
            expect([envelope.status, envelope.code]).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(String(err.message)).toContain(`'${WRITABLE}'`);
            expect(metadataWrites()).toHaveLength(before);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, 'invoice', 'custom']]);
        });

        it('P on `invoice` and a package-unbound DRAFT on `invoice` (P\'s pending change): the draft save on `task` is refused 409, and nothing is written (FROM: that draft rewritten onto `task`)', async () => {
            const { protocol, rows, seedRow, metadataWrites } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            seedRow({ type: 'action', name: NAME, state: 'draft', package_id: null, metadata: JSON.stringify(action(NAME, 'pending', 'invoice')), checksum: 'sha-pending' });
            const before = metadataWrites().length;

            const err = await refusalOf(() => protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' }));

            const envelope = resolveThrownHttpError(err);
            expect([envelope.status, envelope.code]).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(String(err.message)).toContain(`'${WRITABLE}'`);
            expect(metadataWrites()).toHaveLength(before);
            expect(stored(rows('action', NAME, 'draft'))).toEqual([[null, 'invoice', 'pending']]);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p']]);
        });

        it('P on `invoice` and a package-unbound row on `invoice` (P\'s customization), no draft stored: the DRAFT save on `task` is refused 409, since its publish would rewrite that row, and nothing is written (FROM: written as P\'s draft, whose publish moved P\'s action onto `task`)', async () => {
            const { protocol, rows, seedRow, metadataWrites } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            seedRow({ type: 'action', name: NAME, package_id: null, metadata: JSON.stringify(action(NAME, 'custom', 'invoice')), checksum: 'sha-custom' });
            const before = metadataWrites().length;

            const err = await refusalOf(() => protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' }));

            const envelope = resolveThrownHttpError(err);
            expect([envelope.status, envelope.code]).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(String(err.message)).toContain(`'${WRITABLE}'`);
            expect(String(err.message)).toContain('publishing this draft would move it');
            expect(metadataWrites()).toHaveLength(before);
            expect(rows('action', NAME, 'draft')).toEqual([]);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, 'invoice', 'custom']]);
        });

        it('the environment\'s draft on `task` stored beside P\'s customization row on `invoice`: the per-item publish naming no package is refused 409, and the row and the draft stay (FROM: promoted into P\'s row, moving P\'s action onto `task`; at the prior head of this change, that row rewritten onto `task`)', async () => {
            const { protocol, rows, seedRow, metadataWrites } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            layEnv(seedRow, 'task', 'draft');
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' });
            seedRow({ type: 'action', name: NAME, package_id: null, metadata: JSON.stringify(action(NAME, 'custom', 'invoice')), checksum: 'sha-custom' });
            const before = metadataWrites().length;

            const err = await refusalOf(() => protocol.publishMetaItem({ type: 'action', name: NAME }));

            const envelope = resolveThrownHttpError(err);
            expect([envelope.status, envelope.code]).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(String(err.message)).toContain(`Cannot publish action '${NAME}'`);
            expect(String(err.message)).toContain(`'${WRITABLE}'`);
            expect(metadataWrites()).toHaveLength(before);
            expect(stored(rows('action', NAME, 'draft'))).toEqual([[null, 'task', 'env']]);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, 'invoice', 'custom']]);
        });

        it('the same, the per-item publish stating `packageId: null` in process: refused 409 the same way, and the row and the draft stay', async () => {
            const { protocol, rows, seedRow, metadataWrites } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            layEnv(seedRow, 'task', 'draft');
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' });
            seedRow({ type: 'action', name: NAME, package_id: null, metadata: JSON.stringify(action(NAME, 'custom', 'invoice')), checksum: 'sha-custom' });
            const before = metadataWrites().length;

            const err = await refusalOf(() => protocol.publishMetaItem({ type: 'action', name: NAME, packageId: null } as any));

            const envelope = resolveThrownHttpError(err);
            expect([envelope.status, envelope.code]).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(String(err.message)).toContain(`Cannot publish action '${NAME}'`);
            expect(metadataWrites()).toHaveLength(before);
            expect(stored(rows('action', NAME, 'draft'))).toEqual([[null, 'task', 'env']]);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, 'invoice', 'custom']]);
        });

        it('the environment\'s own row on `task`: a package-less save on `product` rewrites it onto `product` (one row per name, as for a name no package holds); P\'s row is untouched', async () => {
            const { protocol, rows, seedRow } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            layEnv(seedRow, 'task', 'active');
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') });

            const saved = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env2', 'product') });

            expect(saved.message).not.toContain('package=');
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, 'product', 'env2']]);
        });

        it('the environment\'s own draft on `task`: a package-less draft save on `product` rewrites it onto `product`; P\'s row is untouched', async () => {
            const { protocol, rows, seedRow } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            layEnv(seedRow, 'task', 'draft');
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' });

            const drafted = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env2', 'product'), mode: 'draft' });

            expect(drafted.message).toBe(`Saved action '${NAME}' (env-wide, state=draft) [seq=${drafted.seq}]`);
            expect(stored(rows('action', NAME, 'draft'))).toEqual([[null, 'product', 'env2']]);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p']]);
        });
    });

    describe('P\'s own draft and the environment\'s draft both stored: the per-item publish and the draft discard naming no package act on P\'s draft (not moved)', () => {
        async function bothDrafts() {
            const fixture = makeProtocol();
            await fixture.protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            await fixture.protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p-draft', 'invoice'), packageId: WRITABLE, mode: 'draft' });
            layEnv(fixture.seedRow, 'task', 'draft');
            await fixture.protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' });
            expect(stored(fixture.rows('action', NAME, 'draft'))).toEqual([[WRITABLE, 'invoice', 'p-draft'], [null, 'task', 'env']]);
            return fixture;
        }

        it('the per-item publish promotes P\'s draft into P\'s row; the environment\'s draft stays', async () => {
            const { protocol, rows } = await bothDrafts();

            const published = await protocol.publishMetaItem({ type: 'action', name: NAME });

            expect(published.success).toBe(true);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p-draft']]);
            expect(stored(rows('action', NAME, 'draft'))).toEqual([[null, 'task', 'env']]);
        });

        it('the draft discard removes P\'s draft; the environment\'s draft stays', async () => {
            const { protocol, rows } = await bothDrafts();

            const receipt = await protocol.deleteMetaItem({ type: 'action', name: NAME, state: 'draft' });

            expect(receipt.success).toBe(true);
            expect(stored(rows('action', NAME, 'draft'))).toEqual([[null, 'task', 'env']]);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p']]);
        });

        it('with two holders on two other objects, the publish acts on the environment\'s draft, and P\'s draft stays', async () => {
            const { protocol, rows } = await bothDrafts();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'q', 'product'), packageId: OTHER_WRITABLE });

            await protocol.publishMetaItem({ type: 'action', name: NAME });

            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [OTHER_WRITABLE, 'product', 'q'], [null, 'task', 'env']]);
            expect(stored(rows('action', NAME, 'draft'))).toEqual([[WRITABLE, 'invoice', 'p-draft']]);
        });
    });

    // [#33904, ruling 6942962369] The read half: once the environment's own
    // row on `task` exists, the read naming no package serves it and its
    // version (FROM: P's item and P's version, so the save carrying it was
    // refused as a version conflict after the environment's row existed too).
    it('[#33904] the version the read naming no package serves is P\'s item\'s until the environment\'s row exists (a save on `task` carrying it is refused), then the environment\'s, which a save on `task` carries as its parent', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
        const atPackage = await protocol.getMetaItem({ type: 'action', name: NAME, packageId: WRITABLE });

        const before = await protocol.getMetaItem({ type: 'action', name: NAME });
        expect(before.version).toEqual(expect.any(String));
        expect(before.version).toBe(atPackage.version);
        const first = resolveThrownHttpError(await refusalOf(() => protocol.saveMetaItem({
            type: 'action', name: NAME, item: action(NAME, 'env', 'task'), parentVersion: before.version,
        })));
        // [#38174] Before the environment's row exists the save on `task` is
        // a package-less CREATE (ADR-0070 D1), refused before its version is
        // judged (FROM: 409 METADATA_CONFLICT on the version it carried).
        expect([first.status, first.code]).toEqual([422, 'WRITABLE_PACKAGE_REQUIRED']);
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p']]);

        layEnv(seedRow, 'task', 'active');
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') });
        const after = await protocol.getMetaItem({ type: 'action', name: NAME });
        expect([(after.item as any)?.objectName, (after.item as any)?.label]).toEqual(['task', 'env']);
        expect(after.version).toEqual(expect.any(String));
        expect(after.version).not.toBe(atPackage.version);
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env2', 'task'), parentVersion: after.version });
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, 'task', 'env2']]);
        expect(await protocol.getMetaItem({ type: 'action', name: NAME, packageId: WRITABLE })).toMatchObject({ version: atPackage.version });
    });

    // [#33904, ADR-0150 D4, ruling 6942962369] The environment's own action on
    // `task` beside P's on `invoice` is a second item of the name, in both save
    // orders: the list names both, the layered read's `effective` and
    // `/published` serve the environment's as the plain read does, and the
    // delete naming no package removes the environment's row, never P's.
    for (const order of ['P first', 'environment first'] as const) {
        it(`[#33904] ${order}: the list names both items, the layered and published reads serve the environment's, and the delete naming no package removes the environment's row`, async () => {
            const { protocol, rows, seedRow } = makeProtocol();
            const saveP = () => protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            const saveEnv = () => protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') });
            // [#38174] A package-less CREATE is refused (ADR-0070 D1): environment
            // first, the environment's row is seeded loose and its save runs in place.
            const seedEnv = () => seedRow({ type: 'action', name: NAME, package_id: null, metadata: JSON.stringify(action(NAME, 'seeded', 'task')), checksum: 'sha-seeded' });
            if (order === 'P first') { await saveP(); seedEnv(); await saveEnv(); } else { seedEnv(); await saveEnv(); await saveP(); }
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p'], [null, 'task', 'env']]);
            const face = (item: any) => [item?.objectName ?? null, item?.label ?? null];

            const listed = ((await protocol.getMetaItems({ type: 'action' })).items as any[])
                .filter((item) => item?.name === NAME).map(face)
                .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
            // FROM: `[['invoice', 'p']]`, the environment's item left out.
            expect(listed).toEqual([['invoice', 'p'], ['task', 'env']]);
            // FROM: P's item.
            expect(face((await protocol.getMetaItem({ type: 'action', name: NAME })).item)).toEqual(['task', 'env']);
            expect(face((await protocol.getMetaItemLayered({ type: 'action', name: NAME })).effective)).toEqual(['task', 'env']);
            expect(face((await protocol.getMetaItem({ type: 'action', name: NAME, packageId: WRITABLE })).item)).toEqual(['invoice', 'p']);

            const deleted = await protocol.deleteMetaItem({ type: 'action', name: NAME });
            // FROM: `Deleted action '…' (package=P)`, P's row removed and the environment's left.
            expect(deleted.message).not.toContain(`(package=${WRITABLE})`);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p']]);
        });
    }

    // [#33904, ADR-0150 D4] P's OBJECT-LESS action is a key of its own, so
    // the environment's row on `task` is its own item beside it: the list
    // names both, as the read and the delete naming no package already serve
    // and remove the environment's (BASE: the list named P's item only).
    it('[#33904] P\'s action OBJECT-LESS, the environment\'s on `task`: the list names both, the read naming no package serves the environment\'s, and the delete naming no package removes it', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p'), packageId: WRITABLE });
        layEnv(seedRow, 'task', 'active');
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') });
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, null, 'p'], [null, 'task', 'env']]);
        const face = (item: any) => [item?.objectName ?? null, item?.label ?? null];

        const listed = ((await protocol.getMetaItems({ type: 'action' })).items as any[])
            .filter((item) => item?.name === NAME).map(face)
            .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
        expect(listed).toEqual([[null, 'p'], ['task', 'env']]);
        expect(face((await protocol.getMetaItem({ type: 'action', name: NAME })).item)).toEqual(['task', 'env']);

        await protocol.deleteMetaItem({ type: 'action', name: NAME });
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, null, 'p']]);
    });

    it('[#33904] CONTROL: with no environment row on another object, the delete naming no package removes P\'s row, as the generic re-addressing does', async () => {
        const { protocol, rows } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
        const deleted = await protocol.deleteMetaItem({ type: 'action', name: NAME });
        expect(deleted.message).toContain(`package=${WRITABLE}`);
        expect(rows('action', NAME)).toEqual([]);
    });

    // The at-object judgment declines here (no disabled holder on `task`), so
    // the name's own judgment answers, as on main: the disabled holder on
    // `invoice` is not a served holder. Read through the at-object address
    // alone, the save fell to the two-binding refusal (409 naming both).
    it('an ENABLED holder on `task` beside a DISABLED holder on `invoice`: the save on `task` is the enabled holder\'s, as on main (never 409 naming both)', async () => {
        const { protocol, rows } = makeProtocol();
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'task'), packageId: WRITABLE });
        await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'q', 'invoice'), packageId: OTHER_WRITABLE });
        protocol.engine.registry.isPackageDisabled = (id: string) => id === OTHER_WRITABLE;

        const saved = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'edited', 'task') });

        expect(saved.message).toBe(`Saved action '${NAME}' (env-wide, package=${WRITABLE}, state=active) [seq=${saved.seq}]`);
        expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'task', 'edited'], [OTHER_WRITABLE, 'invoice', 'q']]);
    });

    describe('CONTROLs (unchanged)', () => {
        it('the draft save on `invoice`, the object P binds: P\'s draft, and its publish is P\'s row', async () => {
            const { protocol, rows } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });

            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'edited', 'invoice'), mode: 'draft' });
            expect(stored(rows('action', NAME, 'draft'))).toEqual([[WRITABLE, 'invoice', 'edited']]);

            await protocol.publishMetaItem({ type: 'action', name: NAME });
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'edited']]);
            expect(rows('action', NAME, 'draft')).toEqual([]);
        });

        it('the same save on `invoice`, the object P binds: re-addressed into P, as the generic pin above', async () => {
            const { protocol, rows } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });

            const saved = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'edited', 'invoice') });

            expect(saved.message).toBe(`Saved action '${NAME}' (env-wide, package=${WRITABLE}, state=active) [seq=${saved.seq}]`);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'edited']]);
        });

        it('an enabled holder on `invoice` and a disabled holder on `task`: the DRAFT save on `task` is refused 409, as the publish-mode save is', async () => {
            const { protocol, rows, metadataWrites } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'q', 'task'), packageId: OTHER_WRITABLE });
            protocol.engine.registry.isPackageDisabled = (id: string) => id === OTHER_WRITABLE;
            const before = metadataWrites().length;

            const err = await refusalOf(() => protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task'), mode: 'draft' }));

            const envelope = resolveThrownHttpError(err);
            expect([envelope.status, envelope.code]).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(metadataWrites().length).toBe(before);
            expect(rows('action', NAME, 'draft')).toEqual([]);
        });

        it('with the environment\'s DRAFT on `task` stored, a draft save on `invoice` is P\'s draft, and the environment\'s draft stays (FROM: adopted into P and rewritten on `invoice`)', async () => {
            const { protocol, rows, seedRow } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            seedRow({ type: 'action', name: NAME, state: 'draft', package_id: null, metadata: JSON.stringify(action(NAME, 'env', 'task')), checksum: 'sha-env-draft' });

            const drafted = await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'edited', 'invoice'), mode: 'draft' });

            expect(drafted.message).toBe(`Saved action '${NAME}' (env-wide, package=${WRITABLE}, state=draft) [seq=${drafted.seq}]`);
            expect(stored(rows('action', NAME, 'draft'))).toEqual([[WRITABLE, 'invoice', 'edited'], [null, 'task', 'env']]);
            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'p']]);
        });

        it('with the environment\'s row on `task` stored too, a save on `invoice` is still P\'s customization', async () => {
            const { protocol, rows, seedRow } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            // Stored as the other save order leaves it (the environment's save first).
            seedRow({ type: 'action', name: NAME, package_id: null, metadata: JSON.stringify(action(NAME, 'env', 'task')), checksum: 'sha-env' });

            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'edited', 'invoice') });

            expect(stored(rows('action', NAME))).toEqual([[WRITABLE, 'invoice', 'edited'], [null, 'task', 'env']]);
        });

        it('a package on `invoice` and another on `task`: the save on `task` is still refused 409 naming both', async () => {
            const { protocol, rows, metadataWrites } = makeProtocol();
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'p', 'invoice'), packageId: WRITABLE });
            await protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'q', 'task'), packageId: OTHER_WRITABLE });
            const before = metadataWrites().length;

            const envelope = resolveThrownHttpError(await refusalOf(() => protocol.saveMetaItem({ type: 'action', name: NAME, item: action(NAME, 'env', 'task') })));

            expect([envelope.status, envelope.code]).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(metadataWrites()).toHaveLength(before);
            expect(stored(rows('action', NAME))).toEqual([[OTHER_WRITABLE, 'task', 'q'], [WRITABLE, 'invoice', 'p']].sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
        });

        it('a managed (code) package\'s action on `invoice`: the package-less save on `task` is still refused 403 NOT_OVERRIDABLE, and nothing is written', async () => {
            const item: Record<string, unknown> = action('showcase_approve', 'managed', 'invoice');
            applyProtection(item, { packageId: CODE_PACKAGE, packageVersion: '1.0.0' });
            const { protocol, rows, metadataWrites } = makeProtocol([{ type: 'action', item }]);

            const envelope = resolveThrownHttpError(await refusalOf(() => protocol.saveMetaItem({
                type: 'action', name: 'showcase_approve', item: action('showcase_approve', 'env', 'task'),
            })));

            expect([envelope.status, envelope.code]).toEqual([403, 'NOT_OVERRIDABLE']);
            expect(rows('action', 'showcase_approve')).toEqual([]);
            expect(metadataWrites()).toEqual([]);
        });
    });
});

describe('an item TWO packages hold: a save naming neither is refused', () => {
    async function twoPackageItem(name: string) {
        const fixture = makeProtocol();
        // Reachable through the door: each package-scoped save writes its own row.
        await fixture.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'A' }), packageId: WRITABLE });
        await fixture.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'B' }), packageId: OTHER_WRITABLE });
        return fixture;
    }

    it('two package-scoped saves leave one active row per package', async () => {
        const { rows } = await twoPackageItem('shared_app');
        expect(rows('app', 'shared_app').map((r) => r.package_id).sort()).toEqual([WRITABLE, OTHER_WRITABLE].sort());
    });

    it('409 RESOURCE_CONFLICT naming both packages, and nothing is written', async () => {
        const name = 'shared_app';
        const { protocol, rows, metadataWrites } = await twoPackageItem(name);
        const before = metadataWrites().length;
        const bodiesBefore = bodiesByBinding(rows('app', name));

        const err = await refusalOf(() => protocol.saveMetaItem({ type: 'app', name, item: app(name, { active: false }) }));

        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(409);
        expect(envelope.code).toBe('RESOURCE_CONFLICT');
        expect(err.message).toContain(`'${WRITABLE}'`);
        expect(err.message).toContain(`'${OTHER_WRITABLE}'`);
        expect(err.message).toContain('?package=');
        expect(metadataWrites()).toHaveLength(before);
        expect(rows('app', name)).toHaveLength(2);
        expect(bodiesByBinding(rows('app', name))).toEqual(bodiesBefore);
    });

    it('naming one of them saves that package\'s row', async () => {
        const name = 'shared_app';
        const { protocol, rows } = await twoPackageItem(name);
        const saved = await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'A2' }), packageId: WRITABLE });
        expect(saved.message).toContain(`package=${WRITABLE}`);
        expect(bodiesByBinding(rows('app', name))).toMatchObject({ [WRITABLE]: { label: 'A2' }, [OTHER_WRITABLE]: { label: 'B' } });
    });
});

describe('CONTROL: what the resolution leaves alone', () => {
    it('an item with no package binding keeps the package-unbound row, and its receipt reads as before', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        const name = 'plain_app';
        // [#38174] A package-less CREATE is refused (ADR-0070 D1): the item's
        // package-unbound row is seeded, and the package-less saves run in place.
        seedRow({ type: 'app', name, package_id: null, metadata: JSON.stringify(app(name, { label: 'Seeded' })), checksum: 'sha-seeded' });
        const first = await protocol.saveMetaItem({ type: 'app', name, item: app(name) });
        const second = await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'Edited' }) });

        expect(first.message).toBe(`Saved app '${name}' (env-wide, state=active) [seq=${first.seq}]`);
        expect(second.message).toBe(`Saved app '${name}' (env-wide, state=active) [seq=${second.seq}]`);
        expect(rows('app', name).map((r) => r.package_id ?? null)).toEqual([null]);
        expect((await protocol.getMetaItem({ type: 'app', name })).item.label).toBe('Edited');
    });

    it('a package-less row minted beside the package\'s row stays as it is; the save writes the package\'s row', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        const name = 'residue_app';
        await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE });
        seedRow({ type: 'app', name, package_id: null, metadata: JSON.stringify(app(name, { active: false })), checksum: 'sha-residue' });

        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'Edited' }) });

        const bodies = bodiesByBinding(rows('app', name));
        expect(Object.keys(bodies).sort()).toEqual([WRITABLE, 'null'].sort());
        expect(bodies[WRITABLE]).toMatchObject({ label: 'Edited' });
        expect(bodies.null).toEqual(app(name, { active: false }));
    });

    it('a server-stated rewrite of the package-unbound row (the stored-metadata migration, packageId: null) still writes that row', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        const name = 'residue_app';
        await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE });
        seedRow({ type: 'app', name, package_id: null, metadata: JSON.stringify(app(name)), checksum: 'sha-residue' });

        await protocol.saveMetaItem({
            type: 'app', name, item: app(name, { label: 'Rewritten' }), packageId: null, source: 'migrate-stored', force: true,
        });

        const bodies = bodiesByBinding(rows('app', name));
        expect(bodies.null).toMatchObject({ label: 'Rewritten' });
        expect(bodies[WRITABLE]).toEqual(app(name));
    });

    it('a package-less DRAFT save still inherits the package of the active row (#11087)', async () => {
        const { protocol, rows } = makeProtocol();
        const name = 'draft_app';
        await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE });

        const saved = await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'Pending' }), mode: 'draft' });

        expect(saved.state).toBe('draft');
        expect(rows('app', name, 'draft').map((r) => r.package_id ?? null)).toEqual([WRITABLE]);
        expect(rows('app', name).map((r) => r.package_id ?? null)).toEqual([WRITABLE]);
    });
});

describe('an item a CODE package ships: the package-less write is closed (ADR-0146 D11)', () => {
    const PAIR = `${CODE_PACKAGE}.custom`;
    const closed = (e: unknown) => {
        expect(resolveThrownHttpError(e)).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
        expect(String((e as Error).message)).toContain(`'${PAIR}'`);
        expect(String((e as Error).message)).toContain('os migrate packageless-overlays');
        // The REST door cuts a refusal's text at 500 characters
        // (`CLIENT_MESSAGE_MAX`, `@objectstack/types`), and Setup shows it as
        // sent: the whole sentence fits, the ceremony included.
        expect(String((e as Error).message).length).toBeLessThan(500);
    };

    it('with no stored row: the package-less save is refused naming the pair, and nothing is written', async () => {
        const name = 'showcase_task_grid';
        const { protocol, rows } = makeProtocol([packagedView(name)]);

        const refused = await protocol.saveMetaItem({ type: 'view', name, item: viewBody(name, 'Overlaid') }).then(() => undefined, (e: unknown) => e);

        closed(refused);
        expect(rows('view', name)).toEqual([]);
        expect((await protocol.getMetaItem({ type: 'view', name })).item.label).not.toBe('Overlaid');
    });

    it('with an overlay row bound to the code package: the package-less save is refused, and that row is untouched', async () => {
        const name = 'showcase_task_grid';
        // [#26708] The code package ships the object its view binds: a save
        // naming the (installed) package is judged against its closure.
        const { protocol, rows, seedRow } = makeProtocol([
            packagedView(name),
            { type: 'object', item: { name: 'task', _packageId: CODE_PACKAGE, fields: { name: { type: 'text' } } } },
        ]);
        // [#28905, ADR-0146 D1] A save naming the read-only code package is
        // closed too now, naming the same pair
        // (`protocol.named-base-overlay-write.test.ts` holds that close), so
        // the row bound to the package is one stored before it, as an older
        // build left it.
        const named = await refusalOf(() => protocol.saveMetaItem({ type: 'view', name, item: viewBody(name, 'Named'), packageId: CODE_PACKAGE }));
        expect(resolveThrownHttpError(named)).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
        expect(String(named.message)).toContain(`'${PAIR}'`);
        expect(rows('view', name)).toEqual([]);
        seedRow({ type: 'view', name, package_id: CODE_PACKAGE, metadata: JSON.stringify(viewBody(name, 'Named')), checksum: 'sha-named' });

        const refused = await protocol.saveMetaItem({ type: 'view', name, item: viewBody(name, 'Unnamed') }).then(() => undefined, (e: unknown) => e);

        closed(refused);
        expect(rows('view', name).map((r) => r.package_id ?? null)).toEqual([CODE_PACKAGE]);
        expect((await protocol.getMetaItem({ type: 'view', name })).item.label).toBe('Named');
    });
});

/**
 * [#23165, ADR-0048] The DELETE door takes the same address.
 *
 * `deleteMetaItem` handed the repository no package, so its probe and its
 * delete each took the first row a package-agnostic `findOne` met: one
 * package's row of an item two packages hold (the other package's row then
 * served, while the receipt said "it no longer exists"), or the package's row
 * when a package-less row sat beside it. Named, a delete now removes that
 * package's row and no other; naming none, it resolves through the save
 * door's function: one binding removes that row, two or more are refused,
 * none removes the package-unbound row as before.
 */
describe('a delete that names no package removes the row the save door addresses', () => {
    it('the round trip: a package-less delete of an item ONE package owns removes that row, and the read serves nothing', async () => {
        const { protocol, rows } = makeProtocol();
        const name = 'deleted_app';
        await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE });

        const receipt = await protocol.deleteMetaItem({ type: 'app', name });

        expect(receipt).toMatchObject({ success: true, reset: true });
        expect(receipt.message).toContain(`package=${WRITABLE}`);
        expect(receipt.message).toContain('it no longer exists');
        expect(rows('app', name)).toEqual([]);
        const read = await protocol.getMetaItem({ type: 'app', name }).catch((e: unknown) => e);
        expect(read?.item ?? null).toBeNull();
    });

    it('the item read\'s version names the row that delete removes, so read → delete with the served token is accepted', async () => {
        const { protocol, rows } = makeProtocol();
        const name = 'pinned_delete_app';
        await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE });
        const { version } = await protocol.getMetaItem({ type: 'app', name });
        expect(version).toEqual(expect.any(String));

        const receipt = await protocol.deleteMetaItem({ type: 'app', name, parentVersion: version });

        expect(receipt.reset).toBe(true);
        expect(rows('app', name)).toEqual([]);
    });

    it('a draft discard naming no package removes the draft the package-less draft save put in the package', async () => {
        const { protocol, rows } = makeProtocol();
        const name = 'draft_discard_app';
        await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'Pending' }), mode: 'draft' });
        expect(rows('app', name, 'draft').map((r) => r.package_id ?? null)).toEqual([WRITABLE]);

        const receipt = await protocol.deleteMetaItem({ type: 'app', name, state: 'draft' });

        expect(receipt.reset).toBe(true);
        expect(rows('app', name, 'draft')).toEqual([]);
        expect(rows('app', name).map((r) => r.package_id ?? null)).toEqual([WRITABLE]);
    });
});

describe('an item TWO packages hold: a delete naming neither is refused', () => {
    async function twoPackageItem(name: string) {
        const fixture = makeProtocol();
        await fixture.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'A' }), packageId: WRITABLE });
        await fixture.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'B' }), packageId: OTHER_WRITABLE });
        return fixture;
    }

    it('409 RESOURCE_CONFLICT naming both packages, and nothing is deleted', async () => {
        const name = 'shared_delete_app';
        const { protocol, rows } = await twoPackageItem(name);
        const bodiesBefore = bodiesByBinding(rows('app', name));

        const err = await refusalOf(() => protocol.deleteMetaItem({ type: 'app', name }));

        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(409);
        expect(envelope.code).toBe('RESOURCE_CONFLICT');
        expect(err.message).toContain(`'${WRITABLE}'`);
        expect(err.message).toContain(`'${OTHER_WRITABLE}'`);
        expect(err.message).toContain('?package=');
        expect(bodiesByBinding(rows('app', name))).toEqual(bodiesBefore);
    });

    it('a draft discard naming no package is refused when drafts sit in both packages', async () => {
        const name = 'shared_draft_app';
        const { protocol, rows } = await twoPackageItem(name);
        for (const packageId of [WRITABLE, OTHER_WRITABLE]) {
            await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: `Draft ${packageId}` }), packageId, mode: 'draft' });
        }

        const envelope = resolveThrownHttpError(await refusalOf(() => protocol.deleteMetaItem({ type: 'app', name, state: 'draft' })));

        expect(envelope).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(rows('app', name, 'draft')).toHaveLength(2);
    });

    it('naming one removes that package\'s row only, the other is served, and the receipt names what remains', async () => {
        const name = 'shared_delete_app';
        const { protocol, rows } = await twoPackageItem(name);

        const receipt = await protocol.deleteMetaItem({ type: 'app', name, packageId: WRITABLE });

        expect(receipt.reset).toBe(true);
        expect(rows('app', name).map((r) => r.package_id)).toEqual([OTHER_WRITABLE]);
        expect(receipt.message).toContain(`package=${WRITABLE}`);
        expect(receipt.message).toContain(`'${OTHER_WRITABLE}'`);
        expect(receipt.message).not.toContain('no longer exists');
        expect((await protocol.getMetaItem({ type: 'app', name })).item).toMatchObject({ label: 'B', _packageId: OTHER_WRITABLE });
    });

    it('naming a package that holds no row removes nothing and says the other rows remain', async () => {
        const name = 'shared_delete_app';
        const { protocol, rows } = await twoPackageItem(name);

        const receipt = await protocol.deleteMetaItem({ type: 'app', name, packageId: 'com.qa.thirdapp' });

        expect(receipt).toMatchObject({ success: true, reset: false });
        expect(receipt.message).toContain(`'${WRITABLE}'`);
        expect(receipt.message).toContain(`'${OTHER_WRITABLE}'`);
        expect(receipt.message).not.toContain('nothing to delete');
        expect(rows('app', name)).toHaveLength(2);
    });

    it('uninstalling one package removes its row, never the other package\'s', async () => {
        const name = 'shared_uninstall_app';
        const { protocol, rows } = await twoPackageItem(name);

        const out = await protocol.deletePackage({ packageId: OTHER_WRITABLE, keepData: true });

        expect(out.failed ?? []).toEqual([]);
        expect(rows('app', name).map((r) => r.package_id)).toEqual([WRITABLE]);
        expect(bodiesByBinding(rows('app', name))[WRITABLE]).toMatchObject({ label: 'A' });
    });

    it('discarding one package\'s drafts removes its draft, never the other package\'s', async () => {
        const name = 'shared_discard_app';
        const { protocol, rows } = await twoPackageItem(name);
        for (const packageId of [WRITABLE, OTHER_WRITABLE]) {
            await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: `Draft ${packageId}` }), packageId, mode: 'draft' });
        }

        const out = await protocol.discardPackageDrafts({ packageId: OTHER_WRITABLE });

        expect(out).toMatchObject({ discardedCount: 1, failedCount: 0 });
        expect(rows('app', name, 'draft').map((r) => r.package_id)).toEqual([WRITABLE]);
    });
});

describe('CONTROL: what the delete resolution leaves alone', () => {
    it('an item with no package binding: the package-unbound row is removed, and the receipt reads as before', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        const name = 'plain_delete_app';
        // [#38174] A package-less CREATE is refused (ADR-0070 D1): the
        // package-unbound row is seeded, and the package-less save runs in place.
        seedRow({ type: 'app', name, package_id: null, metadata: JSON.stringify(app(name, { label: 'Seeded' })), checksum: 'sha-seeded' });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name) });

        const receipt = await protocol.deleteMetaItem({ type: 'app', name });

        expect(receipt.message).toBe(`Deleted app '${name}' — it no longer exists. [seq=${receipt.seq}]`);
        expect(rows('app', name)).toEqual([]);
    });

    it('a package-less row beside the package\'s row stays: the delete removes the package\'s row and says the other remains', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        const name = 'residue_delete_app';
        await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE });
        seedRow({ type: 'app', name, package_id: null, metadata: JSON.stringify(app(name, { active: false })), checksum: 'sha-residue' });

        const receipt = await protocol.deleteMetaItem({ type: 'app', name });

        expect(rows('app', name).map((r) => r.package_id ?? null)).toEqual([null]);
        expect(receipt.message).toContain(`package=${WRITABLE}`);
        expect(receipt.message).toContain('package-less row');
        expect(receipt.message).not.toContain('no longer exists');
        expect((await protocol.getMetaItem({ type: 'app', name })).item).toMatchObject({ active: false });
    });
});

/**
 * [#23297, ADR-0048] The DRAFT save naming no package, of an item two packages
 * hold.
 *
 * The draft save resolves its address in the repository: a draft that names no
 * package is stored in the package of the item's active row (#11087,
 * `SysMetadataRepository.resolveWriteHead`). That resolution read ONE active
 * row with a package-agnostic `findOne`, so with two packages' rows the draft
 * went into whichever package the store returned first, and the save answered
 * `200` "(env-wide, state=draft)" without naming it. Measured on a booted
 * showcase (SQLite): the draft landed in the package whose id sorts first,
 * whichever package was saved first. The direct save and the delete refuse
 * that request since #23165; the draft save now refuses it the same way, with
 * the same `409 RESOURCE_CONFLICT` and the same `?package=` remedy.
 *
 * Both orders are pinned, so a fix that merely flips which package wins
 * cannot pass: the draft is refused under both.
 */
describe('[#23297] an item TWO packages hold: a DRAFT save naming neither is refused', () => {
    const ORDERS = [
        { order: `${WRITABLE} saved first`, packages: [WRITABLE, OTHER_WRITABLE] },
        { order: `${OTHER_WRITABLE} saved first`, packages: [OTHER_WRITABLE, WRITABLE] },
    ] as const;

    for (const { order, packages } of ORDERS) {
        it(`409 RESOURCE_CONFLICT naming both packages, and no draft is written (${order})`, async () => {
            const name = 'shared_draft_save_app';
            const { protocol, rows, metadataWrites } = makeProtocol();
            for (const packageId of packages) {
                await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: `Active ${packageId}` }), packageId });
            }
            const before = metadataWrites().length;

            const err = await refusalOf(() => protocol.saveMetaItem({
                type: 'app', name, item: app(name, { label: 'Pending' }), mode: 'draft',
            }));

            const envelope = resolveThrownHttpError(err);
            expect(envelope.status).toBe(409);
            expect(envelope.code).toBe('RESOURCE_CONFLICT');
            expect(err.message).toContain(`'${WRITABLE}'`);
            expect(err.message).toContain(`'${OTHER_WRITABLE}'`);
            expect(err.message).toContain('?package=');
            expect(rows('app', name, 'draft')).toEqual([]);
            expect(metadataWrites()).toHaveLength(before);
        });
    }

    it('naming one of them saves that package\'s draft, and the other package has none', async () => {
        const name = 'shared_draft_save_app';
        const { protocol, rows } = makeProtocol();
        for (const packageId of [WRITABLE, OTHER_WRITABLE]) {
            await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: `Active ${packageId}` }), packageId });
        }

        const saved = await protocol.saveMetaItem({
            type: 'app', name, item: app(name, { label: 'Pending' }), mode: 'draft', packageId: OTHER_WRITABLE,
        });

        expect(saved.state).toBe('draft');
        expect(rows('app', name, 'draft').map((r) => r.package_id ?? null)).toEqual([OTHER_WRITABLE]);
    });
});

/**
 * [#23297] CONTROL: with ONE package the draft still inherits it (#11087), and
 * now whichever row the store returns first. A package-less active row beside
 * the package's is not a second package (#23165's rule for the direct save):
 * the draft goes into the package. Before, the inheritance read one active row,
 * so with the package-less row first in storage the draft stayed package-less.
 */
describe('[#23297] CONTROL: one package and a package-less active row — the draft inherits the package in either storage order', () => {
    for (const residueFirst of [false, true]) {
        it(`the package-less row stored ${residueFirst ? 'first' : 'second'}`, async () => {
            const { protocol, rows, seedRow } = makeProtocol();
            const name = 'residue_draft_app';
            const residue = () => seedRow({
                type: 'app', name, package_id: null, metadata: JSON.stringify(app(name, { active: false })), checksum: 'sha-residue',
            });
            if (residueFirst) residue();
            await protocol.saveMetaItem({ type: 'app', name, item: app(name), packageId: WRITABLE });
            if (!residueFirst) residue();

            const saved = await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'Pending' }), mode: 'draft' });

            expect(saved.state).toBe('draft');
            expect(rows('app', name, 'draft').map((r) => r.package_id ?? null)).toEqual([WRITABLE]);
        });
    }
});

/**
 * [#23291, ADR-0048 §3.3, ADR-0070 TL;DR 1] The read that names no package
 * serves the row a save naming none writes.
 *
 * A save naming a package, of an item whose only row is the package-unbound
 * one, stores the package's row beside it, the unbound row first. The read
 * naming no package took the first row of any package, so it kept serving the
 * unbound body while the package-less save wrote the package's row (#23165),
 * the package-less delete removed it, the list served it, and the read's own
 * `version` named it: one name, two rows.
 *
 * The read now resolves the address the save and the delete resolve
 * (`packagelessAddress`): for an item bound to exactly one package it serves
 * what the read naming that package serves. The package-unbound row is kept:
 * ADR-0070 leaves it as a read-side detail and a migration source, and it still
 * stands in for every package with no row of its own (ADR-0048 prefer-local),
 * which `protocol.org-scoped-write-refused.test.ts` pins for view containers.
 *
 * Each step's read is asserted against the address its save resolved.
 */
describe('[#23291] the read naming no package serves the row the save naming none writes', () => {
    it('the card\'s five steps: every read serves the row the save addressed', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        const name = 's6_app';
        // [#38174] A package-less CREATE is refused (ADR-0070 D1): the
        // package-unbound row is seeded, and the package-less save runs in place.
        seedRow({ type: 'app', name, package_id: null, metadata: JSON.stringify(app(name, { label: 'Seeded' })), checksum: 'sha-seeded' });

        // 1. A package-less save of an item with no binding: the unbound row.
        const first = await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'unbound' }) });
        expect(first.message).toBe(`Saved app '${name}' (env-wide, state=active) [seq=${first.seq}]`);
        expect(rows('app', name).map((r) => r.package_id ?? null)).toEqual([null]);
        expect((await protocol.getMetaItem({ type: 'app', name })).item.label).toBe('unbound');

        // 2. A save naming the package writes the package's row; the unbound row stays, first.
        const named = await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'pkg' }), packageId: WRITABLE });
        expect(named.message).toContain(`package=${WRITABLE}`);
        expect(rows('app', name).map((r) => [r.package_id ?? null, JSON.parse(r.metadata).label]))
            .toEqual([[null, 'unbound'], [WRITABLE, 'pkg']]);

        // 3. The read naming no package serves the package's row, with the
        //    content and the version token of the read naming the package.
        const unnamedRead = await protocol.getMetaItem({ type: 'app', name });
        const namedRead = await protocol.getMetaItem({ type: 'app', name, packageId: WRITABLE });
        expect(unnamedRead.item).toMatchObject({ label: 'pkg', _packageId: WRITABLE });
        expect(namedRead.item).toMatchObject({ label: 'pkg' });
        expect(unnamedRead.version).toEqual(expect.any(String));
        expect(unnamedRead.version).toBe(namedRead.version);
        const layered = await protocol.getMetaItemLayered({ type: 'app', name });
        expect(layered.overlay).toMatchObject({ label: 'pkg' });
        expect(layered.effective).toMatchObject({ label: 'pkg' });

        // 4. A package-less save, pinned to that token, writes the package's
        //    row (#23165), and the reads and the list serve what it wrote.
        const third = await protocol.saveMetaItem({
            type: 'app', name, item: app(name, { label: 'third' }), parentVersion: unnamedRead.version,
        });
        expect(third.message).toBe(`Saved app '${name}' (env-wide, package=${WRITABLE}, state=active) [seq=${third.seq}]`);
        expect(bodiesByBinding(rows('app', name))).toEqual({ null: app(name, { label: 'unbound' }), [WRITABLE]: app(name, { label: 'third' }) });
        expect((await protocol.getMetaItem({ type: 'app', name })).item.label).toBe('third');
        expect((await protocol.getMetaItem({ type: 'app', name, packageId: WRITABLE })).item.label).toBe('third');
        const listed = (await protocol.getMetaItems({ type: 'app' })).items.filter((i: any) => i?.name === name);
        expect(listed.map((i: any) => i.label)).toEqual(['third']);

        // 5. A package-less delete removes the package's row and says the
        //    package-less row remains; that row is now the address of the
        //    read and of the next package-less save alike.
        const receipt = await protocol.deleteMetaItem({ type: 'app', name });
        expect(receipt.message).toBe(
            `Deleted app '${name}' (package=${WRITABLE}), and it still exists: its package-less row remains. `
            // [#44202] …and what shows now, with the delete that removes it, sent below.
            + `That row is an older version of the item, and it is in effect again. To remove it too: send this delete once more, naming no package. [seq=${receipt.seq}]`,
        );
        expect(rows('app', name).map((r) => r.package_id ?? null)).toEqual([null]);
        expect((await protocol.getMetaItem({ type: 'app', name })).item.label).toBe('unbound');
        const after = await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'unbound again' }) });
        expect(after.message).toBe(`Saved app '${name}' (env-wide, state=active) [seq=${after.seq}]`);
        expect((await protocol.getMetaItem({ type: 'app', name })).item.label).toBe('unbound again');
        // And a second package-less delete removes it: the item is gone.
        const last = await protocol.deleteMetaItem({ type: 'app', name });
        expect(last.message).toBe(`Deleted app '${name}' — it no longer exists. [seq=${last.seq}]`);
        expect(rows('app', name)).toEqual([]);
    });

    for (const unboundFirst of [true, false]) {
        it(`whichever order the store holds the two rows in (package-unbound row ${unboundFirst ? 'first' : 'second'})`, async () => {
            const { protocol, seedRow } = makeProtocol();
            const name = 's6_order_app';
            const unbound = () => seedRow({ type: 'app', name, package_id: null, metadata: JSON.stringify(app(name, { label: 'unbound' })), checksum: 'sha-unbound' });
            if (unboundFirst) unbound();
            seedRow({ type: 'app', name, package_id: WRITABLE, metadata: JSON.stringify(app(name, { label: 'pkg' })), checksum: 'sha-pkg' });
            if (!unboundFirst) unbound();

            const read = await protocol.getMetaItem({ type: 'app', name });

            expect(read.item).toMatchObject({ label: 'pkg', _packageId: WRITABLE });
            expect(read.version).toBe((await protocol.getMetaItem({ type: 'app', name, packageId: WRITABLE })).version);

            // The layered read (`/layers`, `?layers=`, `/published`): its
            // overlay is the package's row, and `effective` is what the plain
            // read returns.
            const layered = await protocol.getMetaItemLayered({ type: 'app', name });
            expect(layered.overlay).toMatchObject({ label: 'pkg' });
            expect(layered.effective).toMatchObject({ name, label: 'pkg' });
            expect((layered.effective as any).label).toBe(read.item.label);
            expect(layered.overlay).toEqual((await protocol.getMetaItemLayered({ type: 'app', name, packageId: WRITABLE })).overlay);
        });
    }

    it('the layered read naming a package with no row of its own still reports the package-unbound row (the stand-in)', async () => {
        const { protocol, seedRow } = makeProtocol();
        const name = 's6_layered_standin_app';
        // [#38174] A package-less CREATE is refused (ADR-0070 D1): the
        // package-unbound row is seeded, and the package-less save runs in place.
        seedRow({ type: 'app', name, package_id: null, metadata: JSON.stringify(app(name, { label: 'Seeded' })), checksum: 'sha-seeded' });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'unbound' }) });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'pkg' }), packageId: WRITABLE });

        const layered = await protocol.getMetaItemLayered({ type: 'app', name, packageId: OTHER_WRITABLE });

        expect(layered.overlay).toMatchObject({ label: 'unbound' });
        expect(layered.effective).toMatchObject({ label: 'unbound' });
    });

    it('the corner: active rows bound to the package, the only draft bound to ANOTHER package — the strict draft read naming none answers 404 NO_DRAFT, the preview serves the active row', async () => {
        const { protocol, rows } = makeProtocol();
        const name = 's6_draft_corner_app';
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'pkg' }), packageId: WRITABLE });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'other draft' }), packageId: OTHER_WRITABLE, mode: 'draft' });
        expect(rows('app', name, 'draft').map((r) => r.package_id ?? null)).toEqual([OTHER_WRITABLE]);

        // The address a package-less draft save writes is the package's draft,
        // and there is none: the absence answer, as its version token was.
        const envelope = resolveThrownHttpError(await refusalOf(() => protocol.getMetaItem({ type: 'app', name, state: 'draft' })));
        expect(envelope).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        // That draft is read by naming its package.
        expect((await protocol.getMetaItem({ type: 'app', name, state: 'draft', packageId: OTHER_WRITABLE })).item.label).toBe('other draft');
        // The preview naming none falls back to the active row.
        const preview = await protocol.getMetaItem({ type: 'app', name, previewDrafts: true });
        expect(preview.item.label).toBe('pkg');
        expect(preview.item._draft).toBeUndefined();
    });

    it('the package-unbound row still stands in for a package with no row of its own (ADR-0048 prefer-local)', async () => {
        const { protocol, seedRow } = makeProtocol();
        const name = 's6_standin_app';
        // [#38174] A package-less CREATE is refused (ADR-0070 D1): the
        // package-unbound row is seeded, and the package-less save runs in place.
        seedRow({ type: 'app', name, package_id: null, metadata: JSON.stringify(app(name, { label: 'Seeded' })), checksum: 'sha-seeded' });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'unbound' }) });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'pkg' }), packageId: WRITABLE });

        expect((await protocol.getMetaItem({ type: 'app', name, packageId: OTHER_WRITABLE })).item.label).toBe('unbound');
    });

    it('the draft reads serve the draft a package-less draft save writes: the package\'s', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        const name = 's6_draft_app';
        // [#38174] A package-less CREATE is refused (ADR-0070 D1): the
        // package-unbound row is seeded, and the package-less save runs in place.
        seedRow({ type: 'app', name, package_id: null, metadata: JSON.stringify(app(name, { label: 'Seeded' })), checksum: 'sha-seeded' });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'unbound' }) });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'pkg' }), packageId: WRITABLE });
        // Drafts stored before this: the package-unbound one first, the package's beside it.
        seedRow({ type: 'app', name, state: 'draft', package_id: null, metadata: JSON.stringify(app(name, { label: 'unbound draft' })), checksum: 'sha-ud' });
        seedRow({ type: 'app', name, state: 'draft', package_id: WRITABLE, metadata: JSON.stringify(app(name, { label: 'pkg draft' })), checksum: 'sha-pd' });

        const strict = await protocol.getMetaItem({ type: 'app', name, state: 'draft' });
        expect(strict.item.label).toBe('pkg draft');
        expect(strict.version).toBe((await protocol.getMetaItem({ type: 'app', name, state: 'draft', packageId: WRITABLE })).version);
        expect((await protocol.getMetaItem({ type: 'app', name, previewDrafts: true })).item).toMatchObject({ label: 'pkg draft', _draft: true });

        // The package-less draft save, pinned to that token, writes that draft
        // (it inherits the package of the active rows, #11087).
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'pkg draft 2' }), mode: 'draft', parentVersion: strict.version });
        expect(bodiesByBinding(rows('app', name, 'draft'))).toEqual({
            null: app(name, { label: 'unbound draft' }),
            [WRITABLE]: app(name, { label: 'pkg draft 2' }),
        });
        expect((await protocol.getMetaItem({ type: 'app', name, state: 'draft' })).item.label).toBe('pkg draft 2');
    });

    it('edge: another package holds a row too — the read is ADR-0048 §3.3\'s best effort, and the package-less save and delete are refused', async () => {
        const { protocol, rows, seedRow } = makeProtocol();
        const name = 's6_shared_app';
        // [#38174] A package-less CREATE is refused (ADR-0070 D1): the
        // package-unbound row is seeded, and the package-less save runs in place.
        seedRow({ type: 'app', name, package_id: null, metadata: JSON.stringify(app(name, { label: 'Seeded' })), checksum: 'sha-seeded' });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'unbound' }) });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'pkg' }), packageId: WRITABLE });
        await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'other' }), packageId: OTHER_WRITABLE });
        const before = bodiesByBinding(rows('app', name));
        expect(Object.keys(before).sort()).toEqual([WRITABLE, OTHER_WRITABLE, 'null'].sort());

        // No package-less write address exists, so neither write is guessed.
        for (const run of [
            () => protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'x' }) }),
            () => protocol.deleteMetaItem({ type: 'app', name }),
        ]) {
            expect(resolveThrownHttpError(await refusalOf(run))).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        }
        expect(bodiesByBinding(rows('app', name))).toEqual(before);
        // Each read naming a package serves its own row; the read naming none serves a stored row.
        expect((await protocol.getMetaItem({ type: 'app', name, packageId: WRITABLE })).item.label).toBe('pkg');
        expect((await protocol.getMetaItem({ type: 'app', name, packageId: OTHER_WRITABLE })).item.label).toBe('other');
        expect(['unbound', 'pkg', 'other']).toContain((await protocol.getMetaItem({ type: 'app', name })).item.label);

        // A delete naming one package leaves a one-package item: the reads and
        // the package-less doors address that package's row again.
        await protocol.deleteMetaItem({ type: 'app', name, packageId: OTHER_WRITABLE });
        expect((await protocol.getMetaItem({ type: 'app', name })).item.label).toBe('pkg');
        const saved = await protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'pkg 2' }) });
        expect(saved.message).toContain(`package=${WRITABLE}`);
        expect((await protocol.getMetaItem({ type: 'app', name })).item.label).toBe('pkg 2');
    });
});

/**
 * [#23291] The `object` save's destructive-change check (409
 * `DESTRUCTIVE_CHANGE`) judges the row the save overwrites: the read at the
 * save's own address. With a package-unbound row stored before the package's,
 * the check used to read naming no package and judge the unbound row, which no
 * package-less save writes, and a save naming a third package was judged
 * against whichever row was stored first.
 */
describe('[#23291] an object\'s destructive-change check judges the row the save overwrites', () => {
    const objectBody = (name: string, fields: readonly string[]) => ({
        name, label: name, sharingModel: 'private', fields: Object.fromEntries(fields.map((f) => [f, { name: f, type: 'text' }])),
    });
    /** Unbound `{a, d}` stored first, the package's `{a, c}` beside it. */
    function pairFixture(name: string) {
        const fixture = makeProtocol();
        fixture.seedRow({ type: 'object', name, package_id: null, metadata: JSON.stringify(objectBody(name, ['a', 'd'])), checksum: 'sha-unbound' });
        fixture.seedRow({ type: 'object', name, package_id: WRITABLE, metadata: JSON.stringify(objectBody(name, ['a', 'c'])), checksum: 'sha-pkg' });
        return fixture;
    }
    const fieldsOf = (row: Row) => Object.keys(JSON.parse(row.metadata).fields ?? {}).sort();

    it('a package-less save dropping a field only the package\'s row has is refused 409 DESTRUCTIVE_CHANGE, and accepted with force', async () => {
        const name = 's6_obj_pkg_field';
        const { protocol, rows } = pairFixture(name);
        const before = rows('object', name).map((r) => [r.package_id ?? null, fieldsOf(r)]);

        const envelope = resolveThrownHttpError(await refusalOf(() => protocol.saveMetaItem({
            type: 'object', name, item: objectBody(name, ['a', 'd']),
        })));
        expect(envelope).toMatchObject({ status: 409, code: 'DESTRUCTIVE_CHANGE' });
        expect(rows('object', name).map((r) => [r.package_id ?? null, fieldsOf(r)])).toEqual(before);

        await protocol.saveMetaItem({ type: 'object', name, item: objectBody(name, ['a', 'd']), force: true });
        expect(Object.fromEntries(rows('object', name).map((r) => [String(r.package_id ?? null), fieldsOf(r)])))
            .toEqual({ null: ['a', 'd'], [WRITABLE]: ['a', 'd'] });
    });

    it('a package-less save dropping a field only the package-unbound row has is accepted: it writes the package\'s row', async () => {
        const name = 's6_obj_unbound_field';
        const { protocol, rows } = pairFixture(name);

        const saved = await protocol.saveMetaItem({ type: 'object', name, item: objectBody(name, ['a', 'c']) });

        expect(saved.success).toBe(true);
        expect(Object.fromEntries(rows('object', name).map((r) => [String(r.package_id ?? null), fieldsOf(r)])))
            .toEqual({ null: ['a', 'd'], [WRITABLE]: ['a', 'c'] });
    });

    it('a save naming a third package with no row of its own is judged against the package-unbound stand-in it overlays', async () => {
        const name = 's6_obj_third_pkg';
        const { protocol, rows } = pairFixture(name);

        // Drops `c`, which only the OTHER package's row has: not this save's row.
        const saved = await protocol.saveMetaItem({ type: 'object', name, item: objectBody(name, ['a', 'd']), packageId: OTHER_WRITABLE });
        expect(saved.success).toBe(true);
        expect(fieldsOf(rows('object', name).find((r) => r.package_id === OTHER_WRITABLE)!)).toEqual(['a', 'd']);

        // Drops `d`, which the stand-in it overlays has: refused.
        const { protocol: second, rows: secondRows } = pairFixture(`${name}_2`);
        const secondBefore = secondRows('object', `${name}_2`).map((r) => [r.package_id ?? null, fieldsOf(r)]);
        const envelope = resolveThrownHttpError(await refusalOf(() => second.saveMetaItem({
            type: 'object', name: `${name}_2`, item: objectBody(`${name}_2`, ['a', 'c']), packageId: OTHER_WRITABLE,
        })));
        expect(envelope).toMatchObject({ status: 409, code: 'DESTRUCTIVE_CHANGE' });
        expect(secondRows('object', `${name}_2`).map((r) => [r.package_id ?? null, fieldsOf(r)])).toEqual(secondBefore);
    });
});

/**
 * [#23495, ADR-0048, ADR-0070 TL;DR 1] The draft doors that name no package
 * act on ONE draft: the one the draft save naming no package writes.
 *
 * The draft save inherits the package of the item's active rows (#11087), and
 * since #23291 the strict draft read and the preview follow it. The per-item
 * publish took the first draft row a package-agnostic `findOne` met, and the
 * draft discard read its address from the draft rows alone. Measured on a real
 * stack (better-sqlite3, the real routes) before the fix, over an item whose
 * active rows are bound to `P`:
 *
 *  - drafts `[package-unbound, P]`: the save, the read and the discard named
 *    `P`'s draft; the publish promoted the package-unbound draft into a
 *    package-less active row, which no read naming no package serves;
 *  - the only draft bound to `Q`: the read answered `404 NO_DRAFT` and the
 *    save wrote `P`'s draft; the publish promoted `Q`'s draft into a second
 *    package's active row, and the discard removed it.
 *
 * Every door below is driven on its own fixture, built through the save door,
 * in both storage orders where a package-agnostic read could tell them apart,
 * and the draft each one acts on is compared with the draft the save writes.
 */
describe('[#23495] the draft doors naming no package act on the draft the draft save writes', () => {
    const P = WRITABLE;
    const Q = OTHER_WRITABLE;
    const R = 'com.qa.thirdapp';
    type Fixture = ReturnType<typeof makeProtocol> & { name: string };

    /** `label@binding` of every row of the item at one state, in storage order. */
    const stored = (f: Fixture, state: 'active' | 'draft') =>
        f.rows('app', f.name, state).map((r) => `${JSON.parse(r.metadata).label}@${r.package_id ?? 'null'}`);

    const saveDraft = (f: Fixture, label: string) =>
        f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label }), mode: 'draft' });
    const publish = (f: Fixture) => f.protocol.publishMetaItem({ type: 'app', name: f.name });
    const discard = (f: Fixture) => f.protocol.deleteMetaItem({ type: 'app', name: f.name, state: 'draft' });

    /** The binding of the draft row that changed between two readings: the draft a door acted on. */
    const actedOn = (before: string[], after: string[]): string[] =>
        [...before.filter((r) => !after.includes(r)), ...after.filter((r) => !before.includes(r))]
            .map((r) => r.slice(r.lastIndexOf('@') + 1))
            .filter((binding, i, all) => all.indexOf(binding) === i);

    /**
     * Drafts `[package-unbound, P]` over an active row bound to `P`, reached
     * through the save door in either storage order: a package-less draft
     * saved before the item had an active row stays package-unbound.
     */
    async function stateOne(name: string, unboundFirst: boolean): Promise<Fixture> {
        const f = { ...makeProtocol(), name };
        if (unboundFirst) {
            // [#38174] Seeded: a package-less draft CREATE is refused (ADR-0070 D1).
            f.seedRow({ type: 'app', name, state: 'draft', package_id: null, metadata: JSON.stringify(app(name, { label: 'stale' })), checksum: 'sha-stale' });
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'live' }), packageId: P });
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'pending' }), packageId: P, mode: 'draft' });
        } else {
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'pending' }), packageId: P, mode: 'draft' });
            // [#23657] Seeded, as an older build left it: a draft save naming no
            // package over an item whose only draft is P's now updates P's draft.
            f.seedRow({ type: 'app', name, state: 'draft', package_id: null, metadata: JSON.stringify(app(name, { label: 'stale' })), checksum: 'sha-stale' });
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'live' }), packageId: P });
        }
        return f;
    }

    /** The active row bound to `P`, the only draft bound to `Q` (reached through `?mode=draft&package=Q`). */
    async function stateTwo(name: string): Promise<Fixture> {
        const f = { ...makeProtocol(), name };
        await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'live' }), packageId: P });
        await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'other' }), packageId: Q, mode: 'draft' });
        return f;
    }

    for (const unboundFirst of [true, false]) {
        const order = unboundFirst ? 'the package-unbound draft stored first' : 'P\'s draft stored first';

        it(`drafts [package-unbound, P] over P (${order}): the read, the publish and the discard act on the draft the save writes`, async () => {
            const name = `s1_${unboundFirst ? 'unbound_first' : 'pkg_first'}`;
            const precondition = await stateOne(name, unboundFirst);
            expect(stored(precondition, 'draft')).toEqual(unboundFirst ? ['stale@null', `pending@${P}`] : [`pending@${P}`, 'stale@null']);
            expect(stored(precondition, 'active')).toEqual([`live@${P}`]);

            // The reference: the draft the save naming no package writes, and its receipt.
            const s = await stateOne(name, unboundFirst);
            const before = stored(s, 'draft');
            const saved = await saveDraft(s, 'saved');
            const saveAddress = actedOn(before, stored(s, 'draft'));
            expect(saveAddress).toEqual([P]);
            expect(saved.message).toBe(`Saved app '${name}' (env-wide, package=${P}, state=draft) [seq=${saved.seq}]`);

            // The strict draft read serves it.
            const r = await stateOne(name, unboundFirst);
            expect((await r.protocol.getMetaItem({ type: 'app', name, state: 'draft' })).item.label).toBe('pending');

            // The publish promotes it into P's active row, and the package-unbound draft stays.
            const p = await stateOne(name, unboundFirst);
            const published = await publish(p);
            expect(published.success).toBe(true);
            expect(actedOn(before, stored(p, 'draft'))).toEqual(saveAddress);
            expect(stored(p, 'active')).toEqual([`pending@${P}`]);
            expect(stored(p, 'draft')).toEqual(['stale@null']);
            expect((await p.protocol.getMetaItem({ type: 'app', name })).item.label).toBe('pending');

            // The discard removes it, and the package-unbound draft stays.
            const d = await stateOne(name, unboundFirst);
            expect((await discard(d)).reset).toBe(true);
            expect(actedOn(before, stored(d, 'draft'))).toEqual(saveAddress);
            expect(stored(d, 'draft')).toEqual(['stale@null']);
        });
    }

    it('the active row bound to P, the only draft bound to Q: the publish answers 404 NO_DRAFT and the discard removes nothing, as the read finds no draft', async () => {
        const name = 's2_other_pkg_draft';

        // The reference: the save writes P's draft, beside Q's.
        const s = await stateTwo(name);
        await saveDraft(s, 'saved');
        expect(stored(s, 'draft')).toEqual(['other@' + Q, `saved@${P}`]);

        // The read answers 404 NO_DRAFT (#23291).
        const r = await stateTwo(name);
        expect(resolveThrownHttpError(await refusalOf(() => r.protocol.getMetaItem({ type: 'app', name, state: 'draft' }))))
            .toMatchObject({ status: 404, code: 'NO_DRAFT' });

        // The publish answers the same, names Q's draft and the request that reaches it, and writes nothing.
        const p = await stateTwo(name);
        const err = await refusalOf(() => publish(p));
        expect(resolveThrownHttpError(err)).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        expect(err.message).toContain(`'${Q}'`);
        expect(err.message).toContain('?package=');
        expect(stored(p, 'active')).toEqual([`live@${P}`]);
        expect(stored(p, 'draft')).toEqual([`other@${Q}`]);
        expect(p.metadataWrites().filter((w) => w.op === 'insert' || w.op === 'update')).toHaveLength(2);

        // The discard removes nothing and says Q's draft remains.
        const d = await stateTwo(name);
        const receipt = await discard(d);
        expect(receipt).toMatchObject({ success: true, reset: false });
        expect(receipt.message).toContain(`'${Q}'`);
        expect(stored(d, 'draft')).toEqual([`other@${Q}`]);

        // CONTROL: naming Q reaches Q's draft on both doors.
        const pq = await stateTwo(name);
        await pq.protocol.publishMetaItem({ type: 'app', name, packageId: Q });
        expect(stored(pq, 'active')).toEqual([`live@${P}`, `other@${Q}`]);
        const dq = await stateTwo(name);
        expect((await dq.protocol.deleteMetaItem({ type: 'app', name, state: 'draft', packageId: Q })).reset).toBe(true);
        expect(stored(dq, 'draft')).toEqual([]);
    });

    it('the only draft of an item bound to P is package-unbound: the publish promotes it INTO P\'s active row, as the save adopts it', async () => {
        const name = 's3_unbound_draft';
        const build = async (): Promise<Fixture> => {
            const f = { ...makeProtocol(), name };
            // [#38174] Seeded: a package-less draft CREATE is refused (ADR-0070 D1).
            f.seedRow({ type: 'app', name, state: 'draft', package_id: null, metadata: JSON.stringify(app(name, { label: 'stale' })), checksum: 'sha-stale' });
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'live' }), packageId: P });
            return f;
        };

        // The reference: the save writes that draft and adopts it into P; the read serves it.
        const s = await build();
        await saveDraft(s, 'saved');
        expect(stored(s, 'draft')).toEqual([`saved@${P}`]);
        const r = await build();
        expect((await r.protocol.getMetaItem({ type: 'app', name, state: 'draft' })).item.label).toBe('stale');

        // The publish promotes it into P's active row, the row the read naming no package serves next.
        const p = await build();
        await publish(p);
        expect(stored(p, 'active')).toEqual([`stale@${P}`]);
        expect(stored(p, 'draft')).toEqual([]);
        expect((await p.protocol.getMetaItem({ type: 'app', name })).item).toMatchObject({ label: 'stale', _packageId: P });

        // The discard removes it.
        const d = await build();
        expect((await discard(d)).reset).toBe(true);
        expect(stored(d, 'draft')).toEqual([]);
    });

    it('the active rows bound to two packages: the publish and the discard are refused 409 RESOURCE_CONFLICT, as the draft save is, and change nothing', async () => {
        const name = 's7_two_packages';
        const build = async (): Promise<Fixture> => {
            const f = { ...makeProtocol(), name };
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'live P' }), packageId: P });
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'live Q' }), packageId: Q });
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'pending' }), packageId: P, mode: 'draft' });
            return f;
        };

        const s = await build();
        expect(resolveThrownHttpError(await refusalOf(() => saveDraft(s, 'saved')))).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });

        for (const [door, run] of [['publish', publish], ['discard', discard]] as const) {
            const f = await build();
            const err = await refusalOf(() => run(f));
            expect(resolveThrownHttpError(err), door).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
            expect(err.message, door).toContain(`'${P}'`);
            expect(err.message, door).toContain(`'${Q}'`);
            expect(err.message, door).toContain('?package=');
            expect(stored(f, 'active'), door).toEqual([`live P@${P}`, `live Q@${Q}`]);
            expect(stored(f, 'draft'), door).toEqual([`pending@${P}`]);
        }

        // Naming the package publishes its draft.
        const named = await build();
        await named.protocol.publishMetaItem({ type: 'app', name, packageId: P });
        expect(stored(named, 'active')).toEqual([`pending@${P}`, `live Q@${Q}`]);
    });

    describe('an item never published into a package: the package-unbound draft the save writes, else the one package\'s draft', () => {
        for (const unboundFirst of [true, false]) {
            it(`drafts [package-unbound, Q], ${unboundFirst ? 'the package-unbound one' : 'Q\'s'} stored first: both doors act on the package-unbound draft`, async () => {
                const name = `s4_${unboundFirst ? 'unbound_first' : 'pkg_first'}`;
                const build = async (): Promise<Fixture> => {
                    const f = { ...makeProtocol(), name };
                    // [#38174] Seeded: a package-less draft CREATE is refused (ADR-0070 D1).
                    if (unboundFirst) f.seedRow({ type: 'app', name, state: 'draft', package_id: null, metadata: JSON.stringify(app(name, { label: 'unbound' })), checksum: 'sha-unbound' });
                    await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'other' }), packageId: Q, mode: 'draft' });
                    // [#23657] Seeded, as an older build left it: a draft save naming
                    // no package over Q's only draft now updates Q's draft.
                    if (!unboundFirst) f.seedRow({ type: 'app', name, state: 'draft', package_id: null, metadata: JSON.stringify(app(name, { label: 'unbound' })), checksum: 'sha-unbound' });
                    return f;
                };

                const s = await build();
                const before = stored(s, 'draft');
                const saved = await saveDraft(s, 'saved');
                expect(actedOn(before, stored(s, 'draft'))).toEqual(['null']);
                // CONTROL: no package to inherit, so the receipt reads as before.
                expect(saved.message).toBe(`Saved app '${name}' (env-wide, state=draft) [seq=${saved.seq}]`);

                const p = await build();
                await publish(p);
                expect(stored(p, 'active')).toEqual(['unbound@null']);
                expect(stored(p, 'draft')).toEqual([`other@${Q}`]);

                const d = await build();
                await discard(d);
                expect(stored(d, 'draft')).toEqual([`other@${Q}`]);
            });
        }

        it('only Q\'s draft: both doors act on it (the draft the read naming no package serves)', async () => {
            const name = 's6_only_pkg_draft';
            const build = async (): Promise<Fixture> => {
                const f = { ...makeProtocol(), name };
                await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'other' }), packageId: Q, mode: 'draft' });
                return f;
            };
            const r = await build();
            expect((await r.protocol.getMetaItem({ type: 'app', name, state: 'draft' })).item.label).toBe('other');
            const p = await build();
            await publish(p);
            expect(stored(p, 'active')).toEqual([`other@${Q}`]);
            const d = await build();
            expect((await discard(d)).reset).toBe(true);
            expect(stored(d, 'draft')).toEqual([]);
        });

        it('drafts bound to two packages and none package-unbound: both doors are refused 409 RESOURCE_CONFLICT', async () => {
            const name = 's8_two_pkg_drafts';
            const build = async (): Promise<Fixture> => {
                const f = { ...makeProtocol(), name };
                await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'other' }), packageId: Q, mode: 'draft' });
                await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'third' }), packageId: R, mode: 'draft' });
                return f;
            };
            for (const [door, run] of [['publish', publish], ['discard', discard]] as const) {
                const f = await build();
                expect(resolveThrownHttpError(await refusalOf(() => run(f))), door).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
                expect(stored(f, 'active'), door).toEqual([]);
                expect(stored(f, 'draft'), door).toEqual([`other@${Q}`, `third@${R}`]);
            }
        });
    });
});

describe('[#23715] the strict draft read naming no package serves its content from the draft its version names', () => {
    const P = WRITABLE;
    const Q = OTHER_WRITABLE;
    const R = 'com.qa.thirdapp';
    type Fixture = ReturnType<typeof makeProtocol> & { name: string };

    /** `label@binding` of every draft row of the item, in storage order. */
    const drafts = (f: Fixture) =>
        f.rows('app', f.name, 'draft').map((r) => `${JSON.parse(r.metadata).label}@${r.package_id ?? 'null'}`);
    const readDraft = (f: Fixture) => f.protocol.getMetaItem({ type: 'app', name: f.name, state: 'draft' });
    /** The draft read naming the row's own package (`null`: none), the read whose content and `version` are one row's. */
    const readDraftAt = (f: Fixture, packageId: string) =>
        f.protocol.getMetaItem({ type: 'app', name: f.name, state: 'draft', packageId });
    const unboundDraft = (f: Fixture, label: string) => f.seedRow({
        type: 'app', name: f.name, state: 'draft', package_id: null,
        metadata: JSON.stringify(app(f.name, { label })), checksum: `sha-${label}`,
    });

    /**
     * No active row; drafts `[package-unbound, Q]` in either storage order.
     * The package-unbound draft is reached through the door when it is stored
     * first (a draft save naming no package of a new item); stored second it
     * is seeded, as an older build left it (#23657: that save now updates Q's
     * only draft).
     */
    async function unboundBesideQ(name: string, unboundFirst: boolean): Promise<Fixture> {
        const f = { ...makeProtocol(), name };
        // [#38174] Seeded: a package-less draft CREATE is refused (ADR-0070 D1).
        if (unboundFirst) unboundDraft(f, 'unbound');
        await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'q' }), packageId: Q, mode: 'draft' });
        if (!unboundFirst) unboundDraft(f, 'unbound');
        return f;
    }

    for (const unboundFirst of [true, false]) {
        const order = unboundFirst ? 'the package-unbound draft stored first' : 'Q\'s draft stored first';

        it(`drafts [package-unbound, Q], no active row (${order}): content and version are the package-unbound draft's, and an If-Match save edits the row read`, async () => {
            const f = await unboundBesideQ(`u23715_${unboundFirst ? 'unbound_first' : 'q_first'}`, unboundFirst);
            expect(drafts(f)).toEqual(unboundFirst ? ['unbound@null', `q@${Q}`] : [`q@${Q}`, 'unbound@null']);
            expect(f.rows('app', f.name, 'active')).toEqual([]);

            const read = await readDraft(f);
            expect(read.item.label).toBe('unbound');
            expect(read.item._packageId).toBeUndefined();
            expect(read.version).toEqual(expect.any(String));
            // Q's draft is still reachable by naming Q, under its own token.
            const q = await readDraftAt(f, Q);
            expect(q.item.label).toBe('q');
            expect(q.version).not.toBe(read.version);

            // The token names the row read: a save pinned to it edits that row, and Q's draft is untouched.
            const saved = await f.protocol.saveMetaItem({
                type: 'app', name: f.name, item: app(f.name, { label: 'edited' }), mode: 'draft', parentVersion: read.version,
            });
            expect(saved.success).toBe(true);
            expect(drafts(f)).toEqual(unboundFirst ? ['edited@null', `q@${Q}`] : [`q@${Q}`, 'edited@null']);
            const again = await readDraft(f);
            expect(again.item.label).toBe('edited');
            expect(again.version).toBe(saved.version);
            // The draft-overlay preview naming no package serves the same draft.
            expect((await f.protocol.getMetaItem({ type: 'app', name: f.name, previewDrafts: true })).item)
                .toMatchObject({ label: 'edited', _draft: true });
        });
    }

    it('active rows bound to two packages, drafts [package-unbound, P] in either storage order: the read serves the package-unbound draft its version names', async () => {
        for (const unboundFirst of [true, false]) {
            const name = `u23715_two_active_${unboundFirst ? 'unbound_first' : 'p_first'}`;
            const f = { ...makeProtocol(), name };
            // [#38174] Seeded: a package-less draft CREATE is refused (ADR-0070 D1).
            if (unboundFirst) unboundDraft(f, 'unbound');
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'live P' }), packageId: P });
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'live Q' }), packageId: Q });
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: 'p' }), packageId: P, mode: 'draft' });
            if (!unboundFirst) unboundDraft(f, 'unbound');
            expect(drafts(f), name).toEqual(unboundFirst ? ['unbound@null', `p@${P}`] : [`p@${P}`, 'unbound@null']);

            const read = await readDraft(f);
            expect(read.item.label, name).toBe('unbound');
            expect(read.version, name).toEqual(expect.any(String));
            expect(read.version, name).not.toBe((await readDraftAt(f, P)).version);
        }
    });

    it('CONTROL: a single draft is served as before — the package-unbound one, or the one package\'s', async () => {
        const u = { ...makeProtocol(), name: 'u23715_only_unbound' };
        // [#38174] Seeded: a package-less draft CREATE is refused (ADR-0070 D1); the save runs in place.
        unboundDraft(u, 'seeded');
        const saved = await u.protocol.saveMetaItem({ type: 'app', name: u.name, item: app(u.name, { label: 'unbound' }), mode: 'draft' });
        const ur = await readDraft(u);
        expect(ur.item.label).toBe('unbound');
        expect(ur.version).toBe(saved.version);

        const q = { ...makeProtocol(), name: 'u23715_only_q' };
        const qSaved = await q.protocol.saveMetaItem({ type: 'app', name: q.name, item: app(q.name, { label: 'q' }), packageId: Q, mode: 'draft' });
        const qr = await readDraft(q);
        expect(qr.item).toMatchObject({ label: 'q', _packageId: Q });
        expect(qr.version).toBe(qSaved.version);
    });

    it('CONTROL: an item with an active binding serves the draft of its package, beside another package\'s draft', async () => {
        const f = { ...makeProtocol(), name: 'u23715_bound' };
        await f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label: 'q' }), packageId: Q, mode: 'draft' });
        await f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label: 'live' }), packageId: P });
        await f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label: 'p' }), mode: 'draft' });
        expect(drafts(f)).toEqual([`q@${Q}`, `p@${P}`]);
        const read = await readDraft(f);
        expect(read.item).toMatchObject({ label: 'p', _packageId: P });
        expect(read.version).toBe((await readDraftAt(f, P)).version);
    });

    it('[#42621] drafts bound to two packages, none package-unbound, no active row: refused 409 naming both draft holders, in either save order; naming a package serves its draft', async () => {
        for (const [first, second] of [[Q, R], [R, Q]] as const) {
            const f = { ...makeProtocol(), name: `u42621_two_drafts_${first === Q ? 'q_first' : 'r_first'}` };
            await f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label: first }), packageId: first, mode: 'draft' });
            await f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label: second }), packageId: second, mode: 'draft' });
            expect(f.rows('app', f.name, 'active'), f.name).toEqual([]);

            const refused = await refusalOf(() => readDraft(f));
            const envelope = resolveThrownHttpError(refused);
            expect(envelope.status, f.name).toBe(409);
            expect(envelope.code, f.name).toBe('RESOURCE_CONFLICT');
            expect(refused.refusal, f.name).toMatchObject({
                reason: 'ambiguous-in-environment',
                candidates: [Q, R].sort().map((packageId) => ({ kind: 'package', packageId })),
            });
            expect(refused.message, f.name).toContain(Q);
            expect(refused.message, f.name).toContain(R);

            // Naming a package serves that package's draft, as before.
            for (const pkg of [Q, R]) {
                const read = await readDraftAt(f, pkg);
                expect(read.item, `${f.name} ${pkg}`).toMatchObject({ label: pkg, _packageId: pkg });
                expect(read.version, `${f.name} ${pkg}`).toEqual(expect.any(String));
            }

            // The other doors naming no package already refuse the same rows, and still do.
            const save = resolveThrownHttpError(await refusalOf(() => f.protocol.saveMetaItem({
                type: 'app', name: f.name, item: app(f.name, { label: 'x' }), mode: 'draft',
            })));
            expect(save.status, f.name).toBe(409);
            const discard = resolveThrownHttpError(await refusalOf(() => f.protocol.deleteMetaItem({
                type: 'app', name: f.name, state: 'draft',
            } as any)));
            expect(discard.status, f.name).toBe(409);
            const publish = resolveThrownHttpError(await refusalOf(() => f.protocol.publishMetaItem({ type: 'app', name: f.name })));
            expect(publish.status, f.name).toBe(409);
            expect(publish.code, f.name).toBe('RESOURCE_CONFLICT');
            // Refused, nothing moved: both drafts stand as they were.
            expect(drafts(f).sort(), f.name).toEqual([`${Q}@${Q}`, `${R}@${R}`].sort());
        }
    });

    /** Drafts of one new name saved into each package, in order; no active row. */
    async function draftsIn(name: string, packages: readonly string[]): Promise<Fixture> {
        const f = { ...makeProtocol(), name };
        for (const pkg of packages) {
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: pkg }), packageId: pkg, mode: 'draft' });
        }
        expect(f.rows('app', name, 'active'), name).toEqual([]);
        return f;
    }
    /** The registry reads `app` by package, and `disabled` are disabled packages. */
    const disable = (f: Fixture, disabled: readonly string[]) => Object.assign(f.engine.registry, {
        readsByPackage: (type: string) => type === 'app',
        isPackageDisabled: (id: string) => disabled.includes(id),
    });
    const refusedNaming = async (f: Fixture, read: () => Promise<unknown>, holders: readonly string[]) => {
        const refused = await refusalOf(read);
        const envelope = resolveThrownHttpError(refused);
        expect(envelope.status, f.name).toBe(409);
        expect(envelope.code, f.name).toBe('RESOURCE_CONFLICT');
        expect(refused.refusal, f.name).toMatchObject({
            reason: 'ambiguous-in-environment',
            candidates: [...holders].sort().map((packageId) => ({ kind: 'package', packageId })),
        });
        expect(refused.message, f.name).toMatch(/^Drafts of app '/);
    };

    it('[#42621] three draft holders: refused naming all three; the execution read refuses the same', async () => {
        const f = await draftsIn('u42621_three', [P, Q, R]);
        await refusedNaming(f, () => readDraft(f), [P, Q, R]);
        await refusedNaming(f, () => f.protocol.getMetaItemForExecution({ type: 'app', name: f.name, state: 'draft' }), [P, Q, R]);
    });

    it('[#42621] a disabled package is no draft holder: one enabled holder beside it is served at its address, with its version', async () => {
        for (const order of [[Q, R], [R, Q]] as const) {
            const f = await draftsIn(`u42621_one_enabled_${order[0] === Q ? 'q_first' : 'r_first'}`, order);
            disable(f, [R]);
            const read = await readDraft(f);
            expect(read.item, f.name).toMatchObject({ label: Q, _packageId: Q });
            expect(read.version, f.name).toEqual(expect.any(String));
            expect(read.version, f.name).toBe((await readDraftAt(f, Q)).version);
        }
    });

    it('[#42621] two enabled draft holders beside a disabled one: refused naming only the enabled two', async () => {
        const f = await draftsIn('u42621_two_enabled_one_disabled', [R, P, Q]);
        disable(f, [R]);
        await refusedNaming(f, () => readDraft(f), [P, Q]);
    });

    /** [#42667] The three draft doors naming no package: the preview, and the layered read with its draft layer. */
    const preview = (f: Fixture) => f.protocol.getMetaItem({ type: 'app', name: f.name, previewDrafts: true });
    const layeredDraft = (f: Fixture) => f.protocol.getMetaItemLayered({ type: 'app', name: f.name }, { withDraft: true });

    it('[#42667] two enabled draft holders: the preview and the layered draft layer refuse naming them, as the strict read does', async () => {
        const f = await draftsIn('u42667_two', [Q, R]);
        await refusedNaming(f, () => readDraft(f), [Q, R]);
        await refusedNaming(f, () => preview(f), [Q, R]);
        await refusedNaming(f, () => layeredDraft(f), [Q, R]);
        // Beside a disabled holder: only the enabled two are named, on every door.
        const g = await draftsIn('u42667_two_beside_disabled', [R, P, Q]);
        disable(g, [R]);
        for (const read of [readDraft, preview, layeredDraft]) await refusedNaming(g, () => read(g), [P, Q]);
    });

    it('[#42667] one enabled draft holder beside a disabled one: every door serves its draft, the strict read under its version', async () => {
        const f = await draftsIn('u42667_one_enabled', [R, Q]);
        disable(f, [R]);
        const read = await readDraft(f);
        expect(read.item).toMatchObject({ label: Q, _packageId: Q });
        expect(read.version).toBe((await readDraftAt(f, Q)).version);
        expect((await preview(f)).item).toMatchObject({ label: Q, _draft: true });
        expect((await layeredDraft(f)).draft).toMatchObject({ label: Q });
    });

    it('[#42667] one enabled draft holder while the registry counts a second enabled holder: served at its address on every door', async () => {
        const f = await draftsIn('u42667_registry_second', [R, Q]);
        disable(f, [R]);
        Object.assign(f.engine.registry, { packageScopedHoldersOf: () => [P] });
        const read = await readDraft(f);
        expect(read.item).toMatchObject({ label: Q, _packageId: Q });
        expect(read.version).toBe((await readDraftAt(f, Q)).version);
        expect((await preview(f)).item).toMatchObject({ label: Q, _draft: true });
        expect((await layeredDraft(f)).draft).toMatchObject({ label: Q });
    });

    it('[#42667] only disabled packages hold drafts: no pending draft on any door', async () => {
        const f = await draftsIn('u42667_only_disabled', [Q, R]);
        disable(f, [Q, R]);
        const envelope = resolveThrownHttpError(await refusalOf(() => readDraft(f)));
        expect(envelope).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        // The preview degrades to the published read (none here), and the layer holds no draft.
        expect((await preview(f)).item).toBeUndefined();
        expect((await layeredDraft(f)).draft).toBeNull();
    });

    it('[#42667] active rows bound to two packages, a draft in only one: every door serves that draft, the strict read under its version', async () => {
        const f = { ...makeProtocol(), name: 'u42667_active_two_draft_one' };
        await f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label: 'live P' }), packageId: P });
        await f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label: 'live Q' }), packageId: Q });
        await f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label: 'p' }), packageId: P, mode: 'draft' });
        expect(drafts(f)).toEqual([`p@${P}`]);
        const read = await readDraft(f);
        expect(read.item).toMatchObject({ label: 'p', _packageId: P });
        expect(read.version).toEqual(expect.any(String));
        expect(read.version).toBe((await readDraftAt(f, P)).version);
        expect((await preview(f)).item).toMatchObject({ label: 'p', _draft: true });
        expect((await layeredDraft(f)).draft).toMatchObject({ label: 'p' });
    });

    /** [#42708] The strict draft read's answer to a name with no pending draft. */
    const expectNoDraft = async (f: Fixture, packageId?: string) => {
        const refused = await refusalOf(() => (packageId ? readDraftAt(f, packageId) : readDraft(f)));
        expect(resolveThrownHttpError(refused), f.name).toMatchObject({ status: 404, code: 'NO_DRAFT' });
    };

    it('[#42708] the only draft is a disabled package\'s: no pending draft on any door, naming no package or naming it; enabled again, every door serves it', async () => {
        const f = await draftsIn('u42708_lone', [R]);
        const previewAtR = () => f.protocol.getMetaItem({ type: 'app', name: f.name, packageId: R, previewDrafts: true });
        const layeredAtR = () => f.protocol.getMetaItemLayered({ type: 'app', name: f.name, packageId: R }, { withDraft: true });
        disable(f, [R]);
        await expectNoDraft(f);
        expect((await preview(f)).item).toBeUndefined();
        expect((await layeredDraft(f)).draft).toBeNull();
        await expectNoDraft(f, R);
        expect((await previewAtR()).item).toBeUndefined();
        expect((await layeredAtR()).draft).toBeNull();

        // The row stays: the same reads serve it once the package is enabled.
        expect(drafts(f)).toEqual([`${R}@${R}`]);
        disable(f, []);
        expect((await readDraft(f)).item).toMatchObject({ label: R, _packageId: R });
        for (const read of [() => preview(f), previewAtR]) expect((await read()).item).toMatchObject({ label: R, _draft: true });
        for (const read of [() => layeredDraft(f), layeredAtR]) expect((await read()).draft).toMatchObject({ label: R });
    });

    it('[#42708] a disabled package\'s only draft beside a published row of no package: the preview serves the published item, the layers keep it, and no draft is pending', async () => {
        const f = await draftsIn('u42708_published', [R]);
        f.seedRow({
            type: 'app', name: f.name, state: 'active', package_id: null,
            metadata: JSON.stringify(app(f.name, { label: 'live' })), checksum: 'sha-live',
        });
        disable(f, [R]);
        await expectNoDraft(f);
        const previewed = (await preview(f)).item;
        expect(previewed).toMatchObject({ label: 'live' });
        expect(previewed).not.toHaveProperty('_draft');
        const layers = await layeredDraft(f);
        expect(layers.draft).toBeNull();
        expect(layers.effective).toMatchObject({ label: 'live' });
    });

    it('[#42824] a disabled package\'s only draft beside its own published row: no draft is pending, and the preview withholds the published item with the package', async () => {
        const f = { ...makeProtocol(), name: 'u42824_own_published' };
        await f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label: 'live' }), packageId: R });
        await f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label: 'pending' }), packageId: R, mode: 'draft' });
        disable(f, []);
        expect((await layeredDraft(f)).draft).toMatchObject({ label: 'pending' });
        disable(f, [R]);
        await expectNoDraft(f);
        expect((await preview(f)).item).toBeUndefined();
        expect((await layeredDraft(f)).draft).toBeNull();
    });

    it('[#42824] a package-unbound draft of a name only disabled packages hold: no draft is pending on any door; served while a holder is enabled', async () => {
        const f = { ...makeProtocol(), name: 'u42824_unbound' };
        unboundDraft(f, 'unbound');
        let off: readonly string[] = [R];
        Object.assign(f.engine.registry, {
            isPackageDisabled: (id: string) => off.includes(id),
            packageScopedHoldersOf: (_type: string, _name: string, _caller: unknown, options?: { includeDisabledPackages?: boolean }) =>
                (options?.includeDisabledPackages ? [R] : [R].filter((id) => !off.includes(id))),
            overlayRowBinding: () => R,
        });
        await expectNoDraft(f);
        expect((await preview(f)).item).toBeUndefined();
        expect((await layeredDraft(f)).draft).toBeNull();
        off = [];
        expect((await readDraft(f)).item).toMatchObject({ label: 'unbound' });
        expect((await preview(f)).item).toMatchObject({ label: 'unbound', _draft: true });
        expect((await layeredDraft(f)).draft).toMatchObject({ label: 'unbound' });
    });

    it('[#42824] a never-published object drafted in a disabled package: no pending draft on any door, as the lists leave it out; enabled again, every door serves it', async () => {
        const f = { ...makeProtocol(), name: 'u42824_object' };
        const at = { type: 'object', name: f.name };
        f.seedRow({
            ...at, state: 'draft', package_id: R, checksum: 'sha-object',
            metadata: JSON.stringify({ name: f.name, label: 'drafted', fields: { name: { type: 'text', label: 'Name' } } }),
        });
        const listed = async () => (await f.protocol.getMetaItems({ type: 'object', previewDrafts: true })).items
            .filter((item: { name?: string }) => item.name === f.name);
        const pending = async () => (await f.protocol.listDrafts({ type: 'object' })).drafts.map((draft: { name: string }) => draft.name);
        f.engine.registry.isPackageDisabled = (id: string) => id === R;
        for (const address of [at, { ...at, packageId: R }]) {
            for (const read of [
                () => f.protocol.getMetaItem({ ...address, state: 'draft' }),
                () => f.protocol.getMetaItemForExecution({ ...address, state: 'draft' }),
            ]) expect(resolveThrownHttpError(await refusalOf(read))).toMatchObject({ status: 404, code: 'NO_DRAFT' });
            expect((await f.protocol.getMetaItem({ ...address, previewDrafts: true })).item).toBeUndefined();
            expect((await f.protocol.getMetaItemLayered(address, { withDraft: true })).draft).toBeNull();
        }
        expect(await listed()).toEqual([]);
        expect(await pending()).toEqual([]);

        f.engine.registry.isPackageDisabled = () => false;
        for (const address of [at, { ...at, packageId: R }]) {
            expect((await f.protocol.getMetaItem({ ...address, state: 'draft' })).item).toMatchObject({ label: 'drafted' });
            expect((await f.protocol.getMetaItem({ ...address, previewDrafts: true })).item).toMatchObject({ label: 'drafted', _draft: true });
            expect((await f.protocol.getMetaItemLayered(address, { withDraft: true })).draft).toMatchObject({ label: 'drafted' });
        }
        expect(await listed()).toHaveLength(1);
        expect(await pending()).toEqual([f.name]);
    });

    /** A pending draft of `type` bound to `packageId`, labelled with it, written straight into the store. */
    const seedDraft = (f: Fixture, type: string, packageId: string) => f.seedRow({
        type, name: f.name, state: 'draft', package_id: packageId, checksum: `sha-${packageId}`,
        metadata: JSON.stringify({ name: f.name, label: packageId }),
    });
    /** The three draft doors of `(type, f.name)`, naming `packageId` when given. */
    const doorsOf = (f: Fixture, type: string, packageId?: string) => {
        const at = { type, name: f.name, ...(packageId ? { packageId } : {}) };
        return {
            strict: () => f.protocol.getMetaItem({ ...at, state: 'draft' }),
            preview: () => f.protocol.getMetaItem({ ...at, previewDrafts: true }),
            layered: () => f.protocol.getMetaItemLayered(at, { withDraft: true }),
        };
    };

    // Types the registry does not read by package. `app` above is one it does.
    for (const type of ['object', 'view', 'action', 'doc', 'job', 'position']) {
        it(`[#42922] ${type}, not read by package: a disabled package's draft is no holder, so the enabled package's draft is served on every door, as the lists show it`, async () => {
            for (const order of [[Q, R], [R, Q]] as const) {
                const f = { ...makeProtocol(), name: `u42922_${type}_${order[0] === Q ? 'q_first' : 'r_first'}` };
                for (const pkg of order) seedDraft(f, type, pkg);
                const doors = doorsOf(f, type);
                f.engine.registry.isPackageDisabled = (id: string) => id === R;
                const read = await doors.strict();
                expect(read.item, f.name).toMatchObject({ label: Q, _packageId: Q });
                expect(read.version, f.name).toBe((await doorsOf(f, type, Q).strict()).version);
                expect((await doors.preview()).item, f.name).toMatchObject({ label: Q, _draft: true });
                expect((await doors.layered()).draft, f.name).toMatchObject({ label: Q });
                const listed = (await f.protocol.getMetaItems({ type, previewDrafts: true })).items
                    .filter((item: { name?: string }) => item.name === f.name);
                expect(listed.map((item: { label?: string }) => item.label), f.name).toEqual([Q]);
                expect((await f.protocol.listDrafts({ type })).drafts.map((draft: { packageId: string }) => draft.packageId), f.name).toEqual([Q]);

                // Both enabled: two holders, refused naming both.
                f.engine.registry.isPackageDisabled = () => false;
                for (const door of Object.values(doors)) {
                    expect((await refusalOf(door)).refusal.candidates, f.name)
                        .toEqual([Q, R].sort().map((packageId) => ({ kind: 'package', packageId })));
                }
            }
        });
    }

    it('[#42922] an object drafted in two enabled packages and a disabled one: refused naming only the enabled two; in disabled packages only: no pending draft', async () => {
        const f = { ...makeProtocol(), name: 'u42922_three' };
        for (const pkg of [R, P, Q]) seedDraft(f, 'object', pkg);
        const doors = doorsOf(f, 'object');
        f.engine.registry.isPackageDisabled = (id: string) => id === R;
        for (const door of Object.values(doors)) {
            const refused = await refusalOf(door);
            expect(resolveThrownHttpError(refused)).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
            expect(refused.refusal.candidates).toEqual([P, Q].sort().map((packageId) => ({ kind: 'package', packageId })));
            expect(refused.message).not.toContain(R);
        }
        f.engine.registry.isPackageDisabled = () => true;
        expect(resolveThrownHttpError(await refusalOf(doors.strict))).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        expect((await doors.preview()).item).toBeUndefined();
        expect((await doors.layered()).draft).toBeNull();
    });

    it('[#42922] an object drafted in the enabled customization pair of a disabled holder: the pair still counts, alone it is served, beside an enabled package\'s draft both are named', async () => {
        const BASE = 'com.qa.pairbase';
        const PAIR = `${BASE}.custom`;
        for (const beside of [false, true]) {
            const f = { ...makeProtocol(), name: `u42922_pair_${beside ? 'beside' : 'alone'}` };
            Object.assign(f.engine.registry, {
                isPackageDisabled: (id: string) => id === BASE,
                packageScopedHoldersOf: (_type: string, _name: string, _caller: unknown, options?: { includeDisabledPackages?: boolean }) =>
                    (options?.includeDisabledPackages ? [BASE] : []),
            });
            for (const pkg of [BASE, Q]) {
                f.seedRow({
                    type: 'object', name: f.name, state: 'active', package_id: pkg, checksum: `sha-live-${pkg}`,
                    metadata: JSON.stringify({ name: f.name, label: `live ${pkg}` }),
                });
            }
            seedDraft(f, 'object', PAIR);
            if (beside) seedDraft(f, 'object', Q);
            const doors = doorsOf(f, 'object');
            if (beside) {
                for (const door of Object.values(doors)) {
                    expect((await refusalOf(door)).refusal.candidates).toEqual([PAIR, Q].sort().map((packageId) => ({ kind: 'package', packageId })));
                }
            } else {
                expect((await doors.strict()).item).toMatchObject({ label: PAIR });
                expect((await doors.preview()).item).toMatchObject({ label: PAIR, _draft: true });
                expect((await doors.layered()).draft).toMatchObject({ label: PAIR });
            }
        }
    });

    it('[#42922] a disabled package\'s draft of an object an enabled package ships in code: no pending draft, naming no package or naming it, and the shipped object is served', async () => {
        const name = 'u42922_shipped';
        const item: Record<string, unknown> = { name, label: 'shipped', fields: { name: { type: 'text', label: 'Name' } } };
        applyProtection(item, { packageId: CODE_PACKAGE, packageVersion: '1.0.0' });
        const f = { ...makeProtocol([{ type: 'object', item }]), name };
        seedDraft(f, 'object', R);
        for (const packageId of [undefined, R]) {
            const doors = doorsOf(f, 'object', packageId);
            f.engine.registry.isPackageDisabled = () => false;
            expect((await doors.strict()).item).toMatchObject({ label: R });
            expect((await doors.preview()).item).toMatchObject({ label: R, _draft: true });
            expect((await doors.layered()).draft).toMatchObject({ label: R });
            f.engine.registry.isPackageDisabled = (id: string) => id === R;
            expect(resolveThrownHttpError(await refusalOf(doors.strict))).toMatchObject({ status: 404, code: 'NO_DRAFT' });
            const previewed = (await doors.preview()).item;
            expect(previewed).toMatchObject({ label: 'shipped' });
            expect(previewed).not.toHaveProperty('_draft');
            const layers = await doors.layered();
            expect(layers.draft).toBeNull();
            expect(layers.effective).toMatchObject({ label: 'shipped' });
        }
    });

    it('[#42922] a disabled package\'s draft of an object an enabled package holds as a published row: no pending draft, naming no package or naming it', async () => {
        const f = { ...makeProtocol(), name: 'u42922_published' };
        f.seedRow({
            type: 'object', name: f.name, state: 'active', package_id: Q, checksum: 'sha-live',
            metadata: JSON.stringify({ name: f.name, label: 'live' }),
        });
        seedDraft(f, 'object', R);
        expect((await doorsOf(f, 'object', R).strict()).item).toMatchObject({ label: R });
        f.engine.registry.isPackageDisabled = (id: string) => id === R;
        for (const packageId of [undefined, R]) {
            const doors = doorsOf(f, 'object', packageId);
            expect(resolveThrownHttpError(await refusalOf(doors.strict))).toMatchObject({ status: 404, code: 'NO_DRAFT' });
            expect((await doors.preview()).item ?? {}).not.toHaveProperty('_draft');
            expect((await doors.layered()).draft).toBeNull();
        }
        expect((await doorsOf(f, 'object').preview()).item).toMatchObject({ label: 'live' });
    });

    it('[#42707] one enabled draft holder beside a disabled one: the bare publish promotes its draft, as the bare save and discard act there', async () => {
        const s = await draftsIn('u42707_one_enabled_save', [R, Q]);
        disable(s, [R]);
        const saved = await s.protocol.saveMetaItem({ type: 'app', name: s.name, item: app(s.name, { label: 'edited' }), mode: 'draft' });
        expect(saved.success).toBe(true);
        expect(drafts(s).sort()).toEqual([`${R}@${R}`, `edited@${Q}`].sort());
        await s.protocol.deleteMetaItem({ type: 'app', name: s.name, state: 'draft' } as any);
        expect(drafts(s)).toEqual([`${R}@${R}`]);
        // The publish, at the same holder: Q's draft becomes Q's active row, and R's draft stays.
        const f = await draftsIn('u42707_one_enabled_publish', [R, Q]);
        disable(f, [R]);
        const published = await f.protocol.publishMetaItem({ type: 'app', name: f.name });
        expect(published.success).toBe(true);
        expect(f.rows('app', f.name, 'active').map((r) => `${JSON.parse(r.metadata).label}@${r.package_id}`)).toEqual([`${Q}@${Q}`]);
        expect(drafts(f)).toEqual([`${R}@${R}`]);
    });

    it('[#42707] drafts in an enabled package and in a disabled holder\'s customization pair: the bare publish promotes the enabled draft, as the bare save and discard act there', async () => {
        const PAIR = `${CODE_PACKAGE}.custom`;
        const arrange = async (name: string) => {
            const f = { ...makeProtocol(), name };
            await f.protocol.saveMetaItem({ type: 'app', name, item: app(name, { label: Q }), packageId: Q, mode: 'draft' });
            f.seedRow({
                type: 'app', name, state: 'draft', package_id: PAIR,
                metadata: JSON.stringify(app(name, { label: 'pair' })), checksum: 'sha-pair',
            });
            const registry = f.engine.registry;
            const getPackage = registry.getPackage;
            disable(f, [CODE_PACKAGE]);
            Object.assign(registry, {
                packageScopedHoldersOf: (_t: string, _n: string, _c: unknown, opts?: { includeDisabledPackages?: boolean }) =>
                    (opts?.includeDisabledPackages ? [CODE_PACKAGE] : []),
                getPackage: (id: string) => (id === PAIR ? { manifest: { id } } : getPackage(id)),
            });
            expect(drafts(f).sort()).toEqual([`pair@${PAIR}`, `${Q}@${Q}`].sort());
            return f;
        };
        const s = await arrange('u42707_pair_save');
        expect((await s.protocol.saveMetaItem({ type: 'app', name: s.name, item: app(s.name, { label: 'edited' }), mode: 'draft' })).success).toBe(true);
        expect(drafts(s).sort()).toEqual([`pair@${PAIR}`, `edited@${Q}`].sort());
        await s.protocol.deleteMetaItem({ type: 'app', name: s.name, state: 'draft' } as any);
        expect(drafts(s)).toEqual([`pair@${PAIR}`]);
        const f = await arrange('u42707_pair_publish');
        expect((await f.protocol.publishMetaItem({ type: 'app', name: f.name })).success).toBe(true);
        expect(f.rows('app', f.name, 'active').map((r) => `${JSON.parse(r.metadata).label}@${r.package_id}`)).toEqual([`${Q}@${Q}`]);
        expect(drafts(f)).toEqual([`pair@${PAIR}`]);
    });

    it('[#42707] two enabled draft holders beside a disabled one: the bare publish refuses naming only the enabled two, as the bare save and discard do', async () => {
        const f = await draftsIn('u42707_two_enabled', [R, P, Q]);
        disable(f, [R]);
        const doors = {
            publish: () => f.protocol.publishMetaItem({ type: 'app', name: f.name }),
            save: () => f.protocol.saveMetaItem({ type: 'app', name: f.name, item: app(f.name, { label: 'x' }), mode: 'draft' }),
            discard: () => f.protocol.deleteMetaItem({ type: 'app', name: f.name, state: 'draft' } as any),
        };
        for (const [door, run] of Object.entries(doors)) {
            const refused = await refusalOf(run);
            const envelope = resolveThrownHttpError(refused);
            expect(envelope.status, door).toBe(409);
            expect(envelope.code, door).toBe('RESOURCE_CONFLICT');
            expect(refused.message, door).toContain(P);
            expect(refused.message, door).toContain(Q);
            expect(refused.message, door).not.toContain(R);
        }
        expect(f.rows('app', f.name, 'active')).toEqual([]);
        expect(drafts(f).sort()).toEqual([`${P}@${P}`, `${Q}@${Q}`, `${R}@${R}`].sort());
    });
});

/**
 * [#24395] The draft save records `draftChanges` and the strict draft read
 * serves it — through the real save, read, publish and discard doors over this
 * file's row-keeping engine (the write path is the same `resolveWriteHead`
 * transaction the package-address rows above pin). The rules themselves (path
 * grammar, keep rule, stored form) are `draft-changes.test.ts`'s.
 */
describe('[#24395] the draft save records per-key provenance, the strict draft read serves it', () => {
    // [#38174] A new item is saved into an installed writable package (ADR-0070 D1):
    // every authoring save here names `WRITABLE`.
    const view = (name: string, extra: Record<string, unknown> = {}) => ({ ...viewBody(name, 'Base'), ...extra });
    const TWO_COLUMNS = [{ field: 'name', label: 'Name' }, { field: 'title', label: 'Title' }];
    const readDraft = (protocol: any, name: string) => protocol.getMetaItem({ type: 'view', name, state: 'draft' });
    const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

    it('each surface is stamped as `by`; an absent surface stamps `api`; the actor is the save\'s', async () => {
        const { protocol } = makeProtocol();
        for (const surface of ['copilot', 'mcp', 'studio', 'api', undefined] as const) {
            const name = `v_${surface ?? 'none'}`;
            await protocol.saveMetaItem({
                packageId: WRITABLE, type: 'view', name, item: view(name), mode: 'draft', actor: 'u_1', ...(surface ? { surface } : {}),
            });
            const read = await readDraft(protocol, name);
            expect(read.draftChanges).toEqual([{ path: [], by: surface ?? 'api', actor: 'u_1', at: expect.stringMatching(ISO_Z) }]);
            expect(GetMetaItemResponseSchema.safeParse(read).success).toBe(true);
        }
        // No actor recorded → `null`, never a sentinel.
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_anon', item: view('v_anon'), mode: 'draft' });
        expect((await readDraft(protocol, 'v_anon')).draftChanges[0].actor).toBeNull();
    });

    it('the first save is compared with the active row; the second replaces at or under what it changes', async () => {
        const { protocol } = makeProtocol();
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_b', item: view('v_b', { description: 'pub' }) });
        await protocol.saveMetaItem({
            packageId: WRITABLE, type: 'view', name: 'v_b', mode: 'draft', surface: 'copilot', actor: 'u_1',
            item: view('v_b', { description: 'pub', label: 'AI', columns: TWO_COLUMNS }),
        });
        const first = (await readDraft(protocol, 'v_b')).draftChanges;
        expect(first.map((e: any) => [e.path, e.by])).toEqual([[['label'], 'copilot'], [['columns'], 'copilot']]);
        await protocol.saveMetaItem({
            packageId: WRITABLE, type: 'view', name: 'v_b', mode: 'draft', surface: 'studio', actor: 'u_1',
            item: view('v_b', { description: 'pub', label: 'Hand', columns: TWO_COLUMNS }),
        });
        const second = (await readDraft(protocol, 'v_b')).draftChanges;
        // `columns` keeps the copilot's entry; `label` is restamped once, never twice.
        expect(second.map((e: any) => [e.path, e.by])).toEqual([[['columns'], 'copilot'], [['label'], 'studio']]);
        expect(second[0]).toEqual(first[1]);
    });

    it('a save that changes no key path leaves the entries as they were', async () => {
        const { protocol, rows } = makeProtocol();
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_same', item: view('v_same'), mode: 'draft', surface: 'copilot' });
        const stored = rows('view', 'v_same', 'draft')[0].draft_changes;
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_same', item: view('v_same'), mode: 'draft', surface: 'studio' });
        expect(rows('view', 'v_same', 'draft')[0].draft_changes).toBe(stored);
    });

    it('ABSENT on the active read, the ?preview=draft read, and a draft row saved before the writer', async () => {
        const { protocol, seedRow } = makeProtocol();
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_abs', item: view('v_abs') });
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_abs', item: view('v_abs', { label: 'D' }), mode: 'draft', surface: 'studio' });
        expect((await readDraft(protocol, 'v_abs')).draftChanges).toHaveLength(1);
        expect('draftChanges' in (await protocol.getMetaItem({ type: 'view', name: 'v_abs' }))).toBe(false);
        expect('draftChanges' in (await protocol.getMetaItem({ type: 'view', name: 'v_abs', previewDrafts: true }))).toBe(false);
        seedRow({ type: 'view', name: 'v_legacy', state: 'draft', metadata: JSON.stringify(view('v_legacy')), checksum: null });
        const legacy = await readDraft(protocol, 'v_legacy');
        expect(legacy.item.name).toBe('v_legacy');
        expect('draftChanges' in legacy).toBe(false);
    });

    it('publish and discard leave no entry behind: the next draft starts from the published body', async () => {
        const { protocol, rows } = makeProtocol();
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_p', item: view('v_p') });
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_p', item: view('v_p', { label: 'AI' }), mode: 'draft', surface: 'copilot' });
        await protocol.publishMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_p' });
        expect(rows('view', 'v_p', 'draft')).toEqual([]);
        expect(rows('view', 'v_p', 'active').map((r) => r.draft_changes ?? null)).toEqual([null]);
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_p', item: view('v_p', { label: 'AI', description: 'd' }), mode: 'draft', surface: 'studio' });
        expect((await readDraft(protocol, 'v_p')).draftChanges.map((e: any) => [e.path, e.by])).toEqual([[['description'], 'studio']]);

        expect((await protocol.deleteMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_p', state: 'draft' })).reset).toBe(true);
        expect(rows('view', 'v_p', 'draft')).toEqual([]);
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_p', item: view('v_p', { label: 'AI', columns: TWO_COLUMNS }), mode: 'draft' });
        expect((await readDraft(protocol, 'v_p')).draftChanges.map((e: any) => [e.path, e.by])).toEqual([[['columns'], 'api']]);
    });

    it('a draft whose body equals the published one records nothing, and the read answers it ABSENT, never []', async () => {
        const { protocol } = makeProtocol();
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_eq', item: view('v_eq') });
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_eq', item: view('v_eq'), mode: 'draft', surface: 'copilot' });
        const read = await readDraft(protocol, 'v_eq');
        expect(read.item.name).toBe('v_eq');
        expect('draftChanges' in read).toBe(false);
    });

    it('a `migrate-stored` rewrite of a draft row records no path: it is not authoring', async () => {
        const { protocol, rows } = makeProtocol();
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_m', item: view('v_m'), mode: 'draft', surface: 'copilot' });
        const stored = rows('view', 'v_m', 'draft')[0].draft_changes;
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_m', item: view('v_m', { label: 'Rewritten' }), mode: 'draft', source: 'migrate-stored' });
        expect(JSON.parse(rows('view', 'v_m', 'draft')[0].metadata).label).toBe('Rewritten');
        expect(rows('view', 'v_m', 'draft')[0].draft_changes).toBe(stored);
    });

    it('an active save records nothing', async () => {
        const { protocol, rows } = makeProtocol();
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_a', item: view('v_a'), surface: 'studio' });
        expect(rows('view', 'v_a', 'active')[0].draft_changes ?? null).toBeNull();
    });

    it('a surface outside the closed set is refused 400 INVALID_REQUEST before anything is written', async () => {
        const { protocol, metadataWrites } = makeProtocol();
        const envelope = resolveThrownHttpError(await refusalOf(() => protocol.saveMetaItem({
            type: 'view', name: 'v_bad', item: view('v_bad'), mode: 'draft', surface: 'robot',
        })));
        expect(envelope).toMatchObject({ status: 400, code: 'INVALID_REQUEST' });
        expect(metadataWrites()).toEqual([]);
    });

    it('[#27176] an `mcp` save stamps its OAuth client beside `by` on every path it changes; a later save keeps it on the paths it leaves', async () => {
        const { protocol } = makeProtocol();
        const client = { id: 'cli_claude', name: 'Claude' };
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_mcp', item: view('v_mcp', { description: 'pub' }) });
        await protocol.saveMetaItem({
            packageId: WRITABLE, type: 'view', name: 'v_mcp', mode: 'draft', surface: 'mcp', client, actor: 'u_1',
            item: view('v_mcp', { description: 'pub', label: 'Agent', columns: TWO_COLUMNS }),
        });
        const first = (await readDraft(protocol, 'v_mcp'));
        expect(first.draftChanges).toEqual([
            { path: ['label'], by: 'mcp', actor: 'u_1', at: expect.stringMatching(ISO_Z), client },
            { path: ['columns'], by: 'mcp', actor: 'u_1', at: expect.stringMatching(ISO_Z), client },
        ]);
        expect(GetMetaItemResponseSchema.safeParse(first).success).toBe(true);
        await protocol.saveMetaItem({
            packageId: WRITABLE, type: 'view', name: 'v_mcp', mode: 'draft', surface: 'studio', actor: 'u_1',
            item: view('v_mcp', { description: 'pub', label: 'Hand', columns: TWO_COLUMNS }),
        });
        const second = (await readDraft(protocol, 'v_mcp')).draftChanges;
        expect(second[0]).toEqual(first.draftChanges[1]);
        expect(second[1]).toEqual({ path: ['label'], by: 'studio', actor: 'u_1', at: expect.stringMatching(ISO_Z) });
        // A client with no registered name is recorded by its id alone.
        await protocol.saveMetaItem({
            packageId: WRITABLE, type: 'view', name: 'v_mcp_id', item: view('v_mcp_id'), mode: 'draft', surface: 'mcp', client: { id: 'cli_x' },
        });
        expect((await readDraft(protocol, 'v_mcp_id')).draftChanges[0].client).toEqual({ id: 'cli_x' });
        // An `mcp` save that states no client records none — absent, never a placeholder.
        await protocol.saveMetaItem({ packageId: WRITABLE, type: 'view', name: 'v_mcp_none', item: view('v_mcp_none'), mode: 'draft', surface: 'mcp' });
        expect('client' in (await readDraft(protocol, 'v_mcp_none')).draftChanges[0]).toBe(false);
    });

    it('[#27176] a `client` beside any surface but `mcp`, or of the wrong shape, is refused 400 INVALID_REQUEST before anything is written', async () => {
        const { protocol, metadataWrites } = makeProtocol();
        const cases: Array<Record<string, unknown>> = [
            { surface: 'copilot', client: { id: 'cli_1' } },
            { surface: 'studio', client: { id: 'cli_1' } },
            { client: { id: 'cli_1' } },
            { surface: 'mcp', client: { id: '' } },
            { surface: 'mcp', client: { id: 'cli_1', name: '' } },
            { surface: 'mcp', client: { id: 'cli_1', secret: 's' } },
            { surface: 'mcp', client: 'cli_1' },
        ];
        for (const extra of cases) {
            const envelope = resolveThrownHttpError(await refusalOf(() => protocol.saveMetaItem({
                type: 'view', name: 'v_cli', item: view('v_cli'), mode: 'draft', ...extra,
            } as any)));
            expect(envelope, JSON.stringify(extra)).toMatchObject({ status: 400, code: 'INVALID_REQUEST' });
        }
        expect(metadataWrites()).toEqual([]);
    });
});
