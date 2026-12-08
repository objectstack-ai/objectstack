// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0131 D6] Every metadata read is environment → code.
 *
 *  1. Whatever organization a caller still names, the item, list, layered,
 *     audit, drafts, commits, lock and ETag reads of each formerly
 *     org-overridable (tier-A) type serve the environment's rows:
 *     `overlayScope` is `'env'`, never `'org'`. [ADR-0131 D6/D7] No stored row
 *     carries an organization: the family declares no organization column,
 *     and the runtime refuses to boot on a database still holding one.
 *  2. [Triage ruling Q1 → C] An environment overlay row of SEALED managed
 *     content — a managed action or hook, written through the
 *     `OS_METADATA_WRITABLE` hatch before the seal — is not served: the
 *     package's definition wins. `permission` keeps its own fork ruling, so a
 *     fork of a packaged permission set is still served (the control).
 *  3. The boot report names the sealed overlays, per type, with their two
 *     remedies. Nothing is deleted or rewritten.
 *  4. [ADR-0131 C7] The anonymous form doors' `view` read of the Default
 *     Organization's layer (`legacyFormOrganizationId`) was deleted when the
 *     v18 ceremony began carrying those withdrawals onto the environment. A
 *     caller still passing the key reads the environment.
 *
 * Reverse verification (one-shot, recorded in the PR): removing the sealed arm
 * from `declinesStoredRow` turns §2 red.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    assertEngineDeleteDispatch,
    assertEngineFindOnePredicate,
    assertEngineUpdateDispatch,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

const ORG = 'org_a';
const PKG = 'app.pkg';
const TIER_A = ['view', 'dashboard', 'report', 'translation', 'email_template'] as const;

type Row = Record<string, unknown>;

/** Equality (NULL included), `$or`, `$and`, `$null`, `$in` and `$ne` — the subset these reads emit. */
function matches(row: Row, where: Record<string, unknown> = {}): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (k === '$or') {
            if (!(v as Row[]).some((clause) => matches(row, clause))) return false;
            continue;
        }
        if (k === '$and') {
            if (!(v as Row[]).every((clause) => matches(row, clause))) return false;
            continue;
        }
        // Any other combinator is refused, never read as a field name.
        if (k.startsWith('$')) throw new Error(`matches: unsupported combinator ${k}`);
        if (v === undefined) continue;
        const actual = row[k] ?? null;
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
            const ops = v as Record<string, unknown>;
            for (const op of Object.keys(ops)) {
                if (op !== '$null' && op !== '$in' && op !== '$ne') throw new Error(`matches: unsupported operator ${op}`);
            }
            if ('$null' in ops && (actual === null) !== ops.$null) return false;
            if ('$in' in ops && !(ops.$in as unknown[]).includes(actual)) return false;
            if ('$ne' in ops && actual === ops.$ne) return false;
            continue;
        }
        if (actual !== v) return false;
    }
    return true;
}

interface Artifact { type: string; name: string; body: Row }

function harness(seed: Record<string, Row[]>, artifacts: Artifact[] = []) {
    const tables = new Map<string, Row[]>(Object.entries(seed).map(([t, rows]) => [t, rows.map((r) => ({ ...r }))]));
    const table = (t: string) => {
        if (!tables.has(t)) tables.set(t, []);
        return tables.get(t)!;
    };
    let nextId = 0;
    const artifactOf = (type: string, name: string) =>
        artifacts.find((a) => a.type === type && a.name === name)?.body;
    /** Every `find` the protocol made: the object, its predicate, and the columns it asked for. */
    const finds: Array<{ object: string; where?: Row; fields?: string[] }> = [];
    const engine: any = {
        async find(t: string, q?: { where?: Row; limit?: number; fields?: string[] }) {
            finds.push({ object: t, where: q?.where, fields: q?.fields });
            const rows = table(t).filter((r) => matches(r, q?.where));
            const page = typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
            // A projection hands back only the columns asked for, as a driver does.
            const fields = q?.fields;
            return fields ? page.map((r) => Object.fromEntries(fields.map((f) => [f, r[f]]))) : page;
        },
        async count(t: string, q?: { where?: Row }) {
            return table(t).filter((r) => matches(r, q?.where)).length;
        },
        async findOne(t: string, q: { where: Row }) {
            assertEngineFindOnePredicate(t, q);
            return table(t).find((r) => matches(r, q.where)) ?? null;
        },
        async insert(t: string, data: Row) {
            nextId += 1;
            const row = { ...data, id: data.id ?? `i_${nextId}` };
            table(t).push(row);
            return { id: row.id };
        },
        async update(_t: string, data: Row, o: { where: Row }) {
            assertEngineUpdateDispatch(data, o);
            return { id: null };
        },
        async delete(_t: string, o: { where: Row }) {
            assertEngineDeleteDispatch(o);
            return { deleted: 0 };
        },
        async transaction<T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            // [#31699] `SchemaRegistry` reads an email template by package (its
            // name is scoped to the namespace), so a bare read resolves through
            // the package-scoped resolver: none of this double's names is held.
            readsByPackage: (type: string) => type === 'email_template',
            resolveItem: (type: string, name: string) => artifactOf(type, name),
            registerItem: () => {},
            registerObject: () => {},
            getObject: () => undefined,
            getPackage: () => undefined,
            isPackageDisabled: () => false,
            listItems: (type: string) => artifacts.filter((a) => a.type === type).map((a) => ({ ...a.body })),
            getItem: (type: string, name: string) => artifactOf(type, name),
            getArtifactItem: (type: string, name: string) => artifactOf(type, name),
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_prod') as any;
    return { protocol, tables, finds };
}

const metaRow = (type: string, name: string, body: Row, over: Row = {}): Row => ({
    id: `r_${type}_${name}_env_${String(over.state ?? 'active')}`,
    type,
    name,
    package_id: null,
    state: 'active',
    version: 1,
    metadata: JSON.stringify({ name, ...body }),
    ...over,
});

/** The two spellings a caller may still send: none, and a retired organization key. */
const CALLERS = [{}, { organizationId: ORG }] as const;
const asCaller = <R extends object>(request: R, caller: object) => ({ ...request, ...caller }) as R;

afterEach(() => vi.restoreAllMocks());

describe('§1 [ADR-0131 D6] every read serves the environment\'s rows, whatever organization the caller names', () => {
    for (const type of TIER_A) {
        const seed = () => ({
            sys_metadata: [metaRow(type, 'shared', { label: 'env' })],
            sys_metadata_audit: [
                { id: 'a_env', type, name: 'shared', operation: 'save', outcome: 'allowed', code: 'ok' },
            ],
            sys_metadata_commit: [
                { id: 'c_env', package_id: PKG, operation: 'apply', items: '[]', item_count: 0 },
            ],
        });

        for (const caller of CALLERS) {
            const who = 'organizationId' in caller ? `a caller naming ${ORG}` : 'a caller naming none';
            it(`${type} · ${who}: item, list, layered, audit, drafts, commits, lock and ETag`, async () => {
                const { protocol } = harness(seed());

                // item: the environment's row, its lock
                const shared = await protocol.getMetaItem(asCaller({ type, name: 'shared' }, caller));
                expect(shared.item?.label).toBe('env');
                expect(shared.lock).toBe('none');

                // list
                const list = await protocol.getMetaItems(asCaller({ type }, caller));
                const listed = (list.items as Row[]).map((i) => `${String(i.name)}=${String(i.label)}`);
                expect(listed).toEqual(['shared=env']);

                // layered: overlayScope is 'env', never 'org'
                const layeredShared = await protocol.getMetaItemLayered(asCaller({ type, name: 'shared' }, caller));
                expect({ label: layeredShared.overlay?.label, scope: layeredShared.overlayScope, lock: layeredShared.lock })
                    .toEqual({ label: 'env', scope: 'env', lock: 'none' });

                // audit
                const audit = await protocol.auditMetaItem(asCaller({ type, name: 'shared' }, caller));
                expect(audit.events.map((e: Row) => e.id)).toEqual(['a_env']);

                // drafts
                const drafts = await protocol.listDrafts(asCaller({ type }, caller));
                expect(drafts.drafts).toEqual([]);

                // commits
                const commits = await protocol.listCommits(asCaller({ packageId: PKG }, caller));
                expect(commits.map((c: Row) => c.id)).toEqual(['c_env']);

                // ETag: one validator, whoever asks
                const cached = await protocol.getMetaItemCached(asCaller({ type, name: 'shared' }, caller));
                const unscoped = await protocol.getMetaItemCached({ type, name: 'shared' });
                expect(cached.etag.value).toBe(unscoped.etag.value);
                expect(cached.data?.label).toBe('env');
            });
        }
    }
});

describe('§2 [triage ruling Q1 → C] an environment overlay of sealed managed content is not served: the package definition wins', () => {
    const packaged = (type: string, name: string): Artifact => ({
        type, name, body: { name, label: 'packaged', _packageId: PKG },
    });

    for (const type of ['action', 'hook'] as const) {
        it(`a managed ${type}: the item, list and layered reads serve the package's definition, not the hatch-written row`, async () => {
            const { protocol } = harness(
                { sys_metadata: [metaRow(type, 'managed', { label: 'hatch-written' })] },
                [packaged(type, 'managed')],
            );
            expect(protocol.declinesStoredRow(type, 'managed')).toBe(true);

            const item = await protocol.getMetaItem({ type, name: 'managed' });
            expect(item.item?.label).toBe('packaged');

            const list = await protocol.getMetaItems({ type });
            expect((list.items as Row[]).filter((i) => i.name === 'managed').map((i) => i.label)).toEqual(['packaged']);

            const layered = await protocol.getMetaItemLayered({ type, name: 'managed' });
            expect(layered.effective?.label).toBe('packaged');
        });

        it(`control: an environment ${type} no managed package ships is served from its row`, async () => {
            const { protocol } = harness({ sys_metadata: [metaRow(type, 'authored', { label: 'authored' })] });
            expect(protocol.declinesStoredRow(type, 'authored')).toBe(false);
            expect((await protocol.getMetaItem({ type, name: 'authored' })).item?.label).toBe('authored');
        });
    }

    it('control: a regime-O type keeps its overlay of a packaged item (a view)', async () => {
        const { protocol } = harness(
            { sys_metadata: [metaRow('view', 'managed', { label: 'overlay' })] },
            [packaged('view', 'managed')],
        );
        expect(protocol.declinesStoredRow('view', 'managed')).toBe(false);
        expect((await protocol.getMetaItem({ type: 'view', name: 'managed' })).item?.label).toBe('overlay');
    });

    it('control: a fork of a packaged permission set keeps its own ruling and is still served', async () => {
        const { protocol } = harness(
            { sys_metadata: [metaRow('permission', 'managed', { label: 'fork', objects: {} })] },
            [packaged('permission', 'managed')],
        );
        expect(protocol.declinesStoredRow('permission', 'managed')).toBe(false);
    });
});

describe('§3 the boot report names the sealed overlays, per type, with their remedies', () => {
    async function boot(seed: Record<string, Row[]>, artifacts: Artifact[] = []) {
        const warns: string[] = [];
        vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { warns.push(a.map(String).join(' ')); });
        const { protocol, finds } = harness(seed, artifacts);
        const result = await protocol.loadMetaFromDb();
        return { result, warns, finds };
    }

    it('one line: the sealed overlays, with the remedy the delete door allows', async () => {
        const { warns } = await boot(
            {
                sys_metadata: [
                    metaRow('action', 'managed', { label: 'hatch-written' }),
                    metaRow('hook', 'managed', { label: 'hatch-written' }),
                    metaRow('view', 'env_grid', { label: 'env' }),
                ],
            },
            [
                { type: 'action', name: 'managed', body: { name: 'managed', _packageId: PKG } },
                { type: 'hook', name: 'managed', body: { name: 'managed', _packageId: PKG } },
            ],
        );

        expect(warns.filter((w) => w.includes('[metadata_org_scoped_unserved]'))).toEqual([]);

        const sealed = warns.filter((w) => w.includes('[metadata_sealed_overlay_unserved]'));
        expect(sealed).toHaveLength(1);
        expect(sealed[0]).toContain('action×1 (managed)');
        expect(sealed[0]).toContain('hook×1 (managed)');
        expect(sealed[0]).toContain('linkage-free clone');
        // [#39652] Both types' package-less delete is refused 403 NOT_OVERRIDABLE
        // (sealed against removal), so the line prescribes no delete for them.
        expect(sealed[0]).toContain('A row of type action or hook is sealed against removal as well');
        expect(sealed[0]).not.toContain('delete the stored row');
        expect(sealed[0]).not.toContain('env_grid');
    });

    it('[#39652] an environment kernel: a job row is sealed against removal, so no delete is prescribed', async () => {
        const { protocol } = harness({}, [{ type: 'job', name: 'nightly', body: { name: 'nightly', _packageId: PKG } }]);
        expect(protocol.environmentId).toBe('env_prod');
        expect(protocol.packagedBaseRefusal({ type: 'job', name: 'nightly', operation: 'delete' })).toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
        const { warns } = await boot(
            { sys_metadata: [metaRow('job', 'nightly', { label: 'env job' })] },
            [{ type: 'job', name: 'nightly', body: { name: 'nightly', _packageId: PKG } }],
        );
        const sealed = warns.filter((w) => w.includes('[metadata_sealed_overlay_unserved]'));
        expect(sealed).toHaveLength(1);
        expect(sealed[0]).toContain('job×1 (nightly)');
        expect(sealed[0]).toContain('A row of type job is sealed against removal as well');
        expect(sealed[0]).not.toContain('delete the stored row');
    });

    it('[#37013] the platform\'s own record beside a shipped item is not named for deletion; a hatch-written row still is', async () => {
        const { warns } = await boot(
            {
                sys_metadata: [
                    metaRow('action', 'managed', { name: 'managed', label: 'platform', _provenance: 'platform' }),
                    metaRow('hook', 'managed', { label: 'hatch-written' }),
                ],
            },
            [
                { type: 'action', name: 'managed', body: { name: 'managed', _packageId: PKG } },
                { type: 'hook', name: 'managed', body: { name: 'managed', _packageId: PKG } },
            ],
        );
        const sealed = warns.filter((w) => w.includes('[metadata_sealed_overlay_unserved]'));
        expect(sealed).toHaveLength(1);
        expect(sealed[0]).toContain('hook×1 (managed)');
        expect(sealed[0]).not.toContain('action×');
    });

    it('silence on a store with neither population', async () => {
        const { warns } = await boot({ sys_metadata: [metaRow('view', 'env_grid', { label: 'env' })] });
        expect(warns.filter((w) => w.includes('_unserved]'))).toEqual([]);
    });

    it('[#15206] a row under a datasource name the host defines in code is left to the datasource restore\'s warning; a package-declared one is still listed', async () => {
        const warns: string[] = [];
        vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { warns.push(a.map(String).join(' ')); });
        const { protocol } = harness({
            sys_metadata: [
                metaRow('datasource', 'host_ds', { label: 'stored' }),
                metaRow('datasource', 'pkg_ds', { label: 'stored' }),
            ],
        });
        protocol.getServicesRegistry = () => new Map([['code-datasource-names', new Set(['host_ds'])]]);
        protocol.engine.registry.getAllPackages = () => [{ manifest: { datasources: [{ name: 'pkg_ds' }] } }];
        // Both rows are still declined at read; only the boot line's membership moves.
        expect(protocol.declinesStoredRow('datasource', 'host_ds')).toBe(true);
        expect(protocol.declinesStoredRow('datasource', 'pkg_ds')).toBe(true);

        await protocol.loadMetaFromDb();

        const sealed = warns.filter((w) => w.includes('[metadata_sealed_overlay_unserved]'));
        expect(sealed).toHaveLength(1);
        expect(sealed[0]).toContain('datasource×1 (pkg_ds)');
        expect(sealed[0]).not.toContain('host_ds');
    });

    // [#28771, ADR-0146 D2] The shipping package's declared `.custom` override
    // of a shipped flow is served (and armed) since #28412, so the census that
    // says "no read serves them … delete the stored row" does not count it. The
    // judgement is `isServedOverrideRowOf` on the row's `package_id` column.
    describe('[#28771] a served .custom override is not counted as unserved', () => {
        const FLOW = 'managed_flow';
        const PAIR = `${PKG}.custom`;
        const DECLARED = { overrides: { package: PKG, basedOn: '1.0.0' } };
        const flowArtifact: Artifact = { type: 'flow', name: FLOW, body: { name: FLOW, _packageId: PKG } };
        const override = (over: Row = {}, body: Row = DECLARED) =>
            metaRow('flow', FLOW, { label: 'override', ...body }, { id: 'r_flow_override', package_id: PAIR, ...over });
        const legacy = () => metaRow('flow', FLOW, { label: 'legacy' }, { id: 'r_flow_legacy' });
        const sealedLines = (warns: string[]) => warns.filter((w) => w.includes('[metadata_sealed_overlay_unserved]'));

        it('a boot holding only the declared override prints no sealed-overlay line', async () => {
            const { warns } = await boot({ sys_metadata: [override()] }, [flowArtifact]);
            expect(sealedLines(warns)).toEqual([]);
        });

        it('a boot holding the override and a legacy package-less row reports the legacy row alone, with its remedies', async () => {
            const { warns } = await boot({ sys_metadata: [override(), legacy()] }, [flowArtifact]);
            const sealed = sealedLines(warns);
            expect(sealed).toHaveLength(1);
            expect(sealed[0]).toContain(`1 active environment sys_metadata row(s)`);
            expect(sealed[0]).toContain(`flow×1 (${FLOW})`);
            expect(sealed[0]).toContain('linkage-free clone');
            // [#39652] A flow's package-less delete is refused 403 NOT_OVERRIDABLE: no delete prescribed.
            expect(sealed[0]).toContain('stays at rest, served by no read');
            expect(sealed[0]).not.toContain('delete the stored row');
        });

        it('control: a legacy row alone is reported as before', async () => {
            const { warns } = await boot({ sys_metadata: [legacy()] }, [flowArtifact]);
            const sealed = sealedLines(warns);
            expect(sealed).toHaveLength(1);
            expect(sealed[0]).toContain(`flow×1 (${FLOW})`);
        });

        for (const [label, row] of [
            ['the pair\'s undeclared row', () => override({}, {})],
            ['a dependent package\'s declaration', () => override({ package_id: 'app.partner' })],
            ['a package-less row whose body stamps the pair', () => metaRow('flow', FLOW, { label: 'stamped', _packageId: PAIR, ...DECLARED }, { id: 'r_flow_stamped' })],
        ] as const) {
            it(`control: ${label} is served by no rule, so it is still reported`, async () => {
                const { warns } = await boot({ sys_metadata: [row()] }, [flowArtifact]);
                const sealed = sealedLines(warns);
                expect(sealed).toHaveLength(1);
                expect(sealed[0]).toContain(`flow×1 (${FLOW})`);
            });
        }
    });
});

describe('§4 [ADR-0131 C7] the anonymous form doors\' legacy organization read is deleted', () => {
    const seed = () => ({
        sys_metadata: [
            metaRow('view', 'intake', { label: 'env intake' }),
        ],
    });

    for (const type of ['view', 'dashboard'] as const) {
        it(`a ${type} list read passing the deleted legacyFormOrganizationId key reads the environment`, async () => {
            const { protocol } = harness(seed());
            const list = await protocol.getMetaItems({ type, legacyFormOrganizationId: ORG } as { type: string });
            expect((list.items as Row[]).map((i) => i.label)).toEqual(type === 'view' ? ['env intake'] : []);
        });
    }
});

/**
 * [ADR-0150 addendum 2026-11-25, "Overlays"] The overlay consequence of a
 * context pack, measured. `ai_context` opens no overlay channel (ADR-0160 D1)
 * and is not among the sealed types whose declared override is served from
 * its row, so a package-less row under a name a package ships is that
 * holder's customization, never a second pack — today and with `ai_context`
 * package-scoped. The rule is read at `(type, name)`, whatever the row's
 * root: an environment pack rooted on one object stops being served when a
 * package holding its name installs, though the package's pack roots on
 * another object.
 */
describe('§5 [ADR-0150 addendum 2026-11-25] a package-less context pack under a name a package ships is not served, whatever its root', () => {
    const shipped: Artifact = {
        type: 'ai_context',
        name: 'brief',
        body: { name: 'brief', label: 'packaged', object: 'policy', fields: ['title'], _packageId: PKG },
    };
    const envPack = (name: string) => metaRow('ai_context', name, { label: 'environment', object: 'claim', fields: ['number'] });

    it('the environment pack on another root is declined: the item and list reads serve the package\'s pack alone', async () => {
        const { protocol } = harness({ sys_metadata: [envPack('brief')] }, [shipped]);
        expect(protocol.declinesStoredRow('ai_context', 'brief')).toBe(true);
        expect((await protocol.getMetaItem({ type: 'ai_context', name: 'brief' })).item?.label).toBe('packaged');
        const listed = ((await protocol.getMetaItems({ type: 'ai_context' })).items as Row[]).filter((i) => i.name === 'brief');
        expect(listed.map((i) => `${String(i.label)}@${String(i.object)}`)).toEqual(['packaged@policy']);
    });

    it('control: an environment pack under a name no package ships is served from its row', async () => {
        const { protocol } = harness({ sys_metadata: [envPack('our_brief')] }, [shipped]);
        expect(protocol.declinesStoredRow('ai_context', 'our_brief')).toBe(false);
        expect((await protocol.getMetaItem({ type: 'ai_context', name: 'our_brief' })).item?.label).toBe('environment');
    });
});
