// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Two small fixes of the package sweep, through the real doors over a stub
 * engine:
 *
 *  - [ADR-0168 D4.7] the layered read, the by-name draft preview and the list's
 *    draft preview name a pair adjustment row whose body cannot be read
 *    (`code: 'unreadable_body'`), as the item and list reads do. They
 *    answered `503` for a body that does not parse, and never serve the stored
 *    body of a damaged row, whichever way it is damaged;
 *  - [ADR-0146 D11] the refusal of an overlay write that names no package, or
 *    the read-only base, names the step that creates the base's `.custom`
 *    package while that package is not installed. The save it prescribes
 *    answers `422 WRITABLE_PACKAGE_REQUIRED` until then.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { resolveThrownHttpError } from '@objectstack/types';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import { namedBaseOverlayWriteRefusal, packagelessOverlayWriteRefusal } from './protocol-packaged-base-refusal.js';

const BASE = 'com.acme.crm';
const PAIR = `${BASE}.custom`;
const BOARD = { name: 'crm_board', label: 'Packaged', widgets: [] };

type Row = Record<string, any>;

function matches(row: Row, where: Record<string, unknown> = {}): boolean {
    return Object.entries(where).every(([k, v]) => {
        if (v === undefined) return true;
        if (k === '$or') return (v as Array<Record<string, unknown>>).some((c) => matches(row, c));
        if (v !== null && typeof v === 'object' && Array.isArray((v as { $in?: unknown }).$in)) {
            return (v as { $in: unknown[] }).$in.includes(row[k] ?? null);
        }
        if (v !== null && typeof v === 'object') throw new Error(`stub engine: unsupported operator on ${k}`);
        return (row[k] ?? null) === v;
    });
}

function makeProtocol({ pairInstalled }: { pairInstalled: boolean }) {
    const tables = new Map<string, Row[]>();
    const table = (name: string) => {
        if (!tables.has(name)) tables.set(name, []);
        return tables.get(name)!;
    };
    const manifests: Record<string, Record<string, unknown>> = {
        [BASE]: { version: '3.2.0', namespace: 'acme', dependencies: {} },
        ...(pairInstalled ? { [PAIR]: { version: '0.1.0', namespace: 'acme_custom', dependencies: { [BASE]: '^3' } } } : {}),
    };
    const packageRecord = (id: string) => (manifests[id] ? { manifest: { id, ...manifests[id] } } : undefined);
    const artifact = (type: string, name: string) => (type === 'dashboard' && name === BOARD.name
        ? { ...BOARD, _packageId: BASE, _provenance: 'package' } : undefined);
    const engine: any = {
        // A booted code package is read-only (`isWritablePackage` reads `manifests` first).
        manifests: new Map([[BASE, {}]]),
        async find(t: string, q?: { where?: Record<string, unknown>; limit?: number }) {
            const hit = table(t).filter((r) => matches(r, q?.where));
            return typeof q?.limit === 'number' ? hit.slice(0, q.limit) : hit;
        },
        async findOne(t: string, q: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(t, q);
            return table(t).find((r) => matches(r, q.where)) ?? null;
        },
        async insert(t: string, data: Row) {
            const row = { id: `r_${table(t).length + 1}`, ...data };
            table(t).push(row);
            return { ...row };
        },
        async update(t: string, data: Row, q?: { where?: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, q);
            const hit = table(t).filter((r) => matches(r, q?.where));
            for (const r of hit) Object.assign(r, data);
            return { id: hit[0]?.id ?? null };
        },
        async delete(_t: string, q?: { where?: Record<string, unknown> }) {
            assertEngineDeleteDispatch(q);
            throw new Error('stub engine: no case here deletes');
        },
        async transaction<T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        async syncObjectSchema() { return true; },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => {},
            registerObject: () => {},
            unregisterItem: () => {},
            listItems: (type: string) => (type === 'dashboard' ? [artifact(type, BOARD.name)] : []),
            getItem: artifact,
            getArtifactItem: artifact,
            getObject: () => undefined,
            getPackage: packageRecord,
            getAllPackages: () => Object.keys(manifests).map(packageRecord),
            isPackageDisabled: () => false,
            applyNavContributions: (a: unknown) => a,
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_1') as any;
    const store = (type: string, name: string, state: 'active' | 'draft', metadata: string) => table('sys_metadata').push({
        id: `s_${table('sys_metadata').length + 1}`, type, name, organization_id: null, package_id: PAIR, state, version: 1, metadata, checksum: 'sha',
    });
    return { protocol, rows: table('sys_metadata'), store };
}

const refusal = (run: () => Promise<unknown>) => run().then(() => undefined, (e: any) => e);

/** The stand-in and nothing of the stored body: the target and the verdict. */
function expectUnreadable(item: any, name: string) {
    expect(item?.extend).toBe(name);
    expect(item._diagnostics).toMatchObject({ valid: false });
    expect(item._diagnostics.errors.map((e: { code?: string }) => e.code)).toContain('unreadable_body');
    expect(Object.keys(item).filter((key) => !key.startsWith('_'))).toEqual(['extend']);
}

describe('[ADR-0168 D4.7] a pair adjustment row whose body cannot be read, in the layered read and the draft previews', () => {
    const NAME = 'crm_target';
    const READABLE = JSON.stringify({ extend: NAME, basedOn: '3.2.0' });
    const DAMAGED = [
        { label: 'does not parse', bytes: '{not json' },
        { label: 'parses and names no target', bytes: '{"note":"kept at rest"}' },
    ];

    for (const type of ['object_extension', 'position_extension', 'permission_extension']) {
        for (const { label, bytes } of DAMAGED) {
            it(`${type}, a published row that ${label}: the layered read serves it as unreadable, in overlay, effective and its own verdict`, async () => {
                const { protocol, store } = makeProtocol({ pairInstalled: true });
                store(type, NAME, 'active', bytes);
                for (const address of [{ packageId: PAIR }, {}]) {
                    const layers = await protocol.getMetaItemLayered({ type, name: NAME, ...address });
                    expectUnreadable(layers.overlay, NAME);
                    expectUnreadable(layers.effective, NAME);
                    expect(layers.overlayScope).toBe('env');
                    expect(layers._diagnostics).toEqual(layers.effective._diagnostics);
                }
            });

            it(`${type}, a draft that ${label}: the draft layer and both previews serve it as unreadable; the published row is served as before`, async () => {
                const { protocol, store } = makeProtocol({ pairInstalled: true });
                store(type, NAME, 'active', READABLE);
                store(type, NAME, 'draft', bytes);

                const layers = await protocol.getMetaItemLayered({ type, name: NAME, packageId: PAIR }, { withDraft: true });
                expectUnreadable(layers.draft, NAME);
                expect(layers.overlay).toEqual(JSON.parse(READABLE));
                expect(layers._diagnostics?.errors ?? []).toEqual([]);

                const previewed = await protocol.getMetaItem({ type, name: NAME, packageId: PAIR, previewDrafts: true });
                expectUnreadable(previewed.item, NAME);
                expect(previewed.item).toMatchObject({ _draft: true, _packageId: PAIR });

                for (const scope of [{}, { packageId: PAIR }]) {
                    const listed = await protocol.getMetaItems({ type, previewDrafts: true, ...scope });
                    expect(listed.items).toHaveLength(1);
                    expectUnreadable(listed.items[0], NAME);
                    expect(listed.items[0]).toMatchObject({ _draft: true, _packageId: PAIR });
                }
            });
        }
    }

    it('CONTROL a row of any other type whose body does not parse still fails each of the three reads', async () => {
        const { protocol, store } = makeProtocol({ pairInstalled: true });
        store('dashboard', 'own_board', 'active', JSON.stringify({ name: 'own_board', label: 'Own', widgets: [] }));
        store('dashboard', 'own_board', 'draft', '{not json');
        const address = { type: 'dashboard', name: 'own_board', packageId: PAIR };
        for (const read of [
            () => protocol.getMetaItemLayered(address, { withDraft: true }),
            () => protocol.getMetaItem({ ...address, previewDrafts: true }),
            () => protocol.getMetaItems({ type: 'dashboard', previewDrafts: true }),
        ]) {
            expect(resolveThrownHttpError(await refusal(read))).toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        }
    });
});

describe('[ADR-0146 D11] the closed overlay write names the step that creates the pair while the pair is not installed', () => {
    const STEP = `(create that package first, with POST /api/v1/packages/${BASE}/ensure-customization)`;
    const save = (protocol: any, packageId?: string) => refusal(() => protocol.saveMetaItem({
        type: 'dashboard', name: BOARD.name, item: { ...BOARD, label: 'Mine' }, ...(packageId ? { packageId } : {}),
    }));

    for (const [label, packageId] of [['naming no package', undefined], ['naming the base', BASE]] as const) {
        it(`a save ${label}: the step is named while the pair is missing, and not once it is installed`, async () => {
            const missing = makeProtocol({ pairInstalled: false });
            const before = await save(missing.protocol, packageId);
            expect(resolveThrownHttpError(before)).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
            expect(before.message).toContain(`save it into '${PAIR}' (?package=${PAIR}) ${STEP}, declaring overrides: { package: '${BASE}', basedOn }.`);
            expect(before.message).toContain('`os migrate packageless-overlays`');
            expect(missing.rows).toEqual([]);

            const after = await save(makeProtocol({ pairInstalled: true }).protocol, packageId);
            expect(resolveThrownHttpError(after)).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
            expect(after.message).toContain(`save it into '${PAIR}' (?package=${PAIR}), declaring overrides`);
            expect(after.message).not.toContain('ensure-customization');
        });
    }

    it('a 30-character base id and a 40-character name keep each sentence that names the step under the 500 characters a client is sent', () => {
        const base = 'com.objectstack.enterprise_crm';
        const closed = { base, pair: `${base}.custom`, pairMissing: true as const };
        const request = { type: 'email_template', name: `crm_${'x'.repeat(36)}` };
        const sentences = [
            ...(['save', 'publish', 'rollback'] as const).map((op) => namedBaseOverlayWriteRefusal(request, closed, op).message),
            ...(['save', 'publish'] as const).map((op) => packagelessOverlayWriteRefusal(request, closed, op, false).message),
        ];
        for (const sentence of sentences) {
            expect(sentence).toContain(`POST /api/v1/packages/${base}/ensure-customization`);
            expect(sentence.length, sentence).toBeLessThan(500);
        }
        // Nothing is saved into the pair by hand there: no step to name.
        for (const op of ['delete', 'rollback'] as const) {
            expect(packagelessOverlayWriteRefusal(request, closed, op, false).message).not.toContain('ensure-customization');
        }
    });
});
