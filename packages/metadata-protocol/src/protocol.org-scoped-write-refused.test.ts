// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0131 D6] The identity pin of the protocol's organization-scope refusal:
 * NO organization-scoped metadata write is accepted, for any type.
 *
 * ## What it pins
 *
 * #6190 refused an org-scoped write of every type the registry declared
 * `allowOrgOverride: false`, and accepted exactly five — `view`, `dashboard`,
 * `report`, `translation`, `email_template` — plus whatever the
 * `OS_METADATA_WRITABLE` hatch opened. ADR-0131 D6 retires the
 * per-organization overlay axis, so that exemption is gone: the protocol now
 * refuses every organization-scoped write, `403 NOT_OVERRIDABLE`, on the save
 * door (draft and publish), the per-item promotion and the package publish,
 * and its first sentence names the tenancy posture in force. The set below is
 * ENUMERATED from `DEFAULT_METADATA_TYPE_REGISTRY` plus one plugin-registered
 * type, never hand-written, so a type the registry gains is pinned the day it
 * lands.
 *
 * Rows stored organization-scoped BEFORE this refusal are residue the
 * promotion ceremony (ADR-0131 C7) carries before its column-drops; since
 * ADR-0131 D7 the family declares no organization column, so no row this
 * protocol reads or writes carries one, and the runtime refuses to boot on a
 * database still holding it (the v18 boot refusal).
 *
 * ## Reverse verification, direction predicted BEFORE running
 *
 * Ordinary red with a deliberately green half: re-inserting the five-type
 * exemption (`if (isOverlayAllowed(type)) return null;` in the refusal) turns
 * the five tier-A cases of each enumerated door red and leaves every other
 * type's case and the environment-wide controls green.
 *
 * The green half is not slack: a "fix" that closed this by making the types
 * unwritable would pass the red half and fail the controls, and a harness that
 * could not save anything would pass the red half for the wrong reason.
 *
 * Harness: the real write path over a stub engine — the gate runs inside
 * `saveMetaItem` / `publishMetaItem` / `publishPackageDrafts`, so a harness
 * that mocks them cannot see it.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, describe, expect, it } from 'vitest';
// [#5619] The producer's OWN write-verb dispatch decisions (#4550 delete /
// #5480 update). Imported from `@objectstack/metadata-core`, never from
// `@objectstack/objectql`: objectql DEPENDS ON this package, so that import
// would close a dependency cycle turbo rejects outright.
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate, isCodeArtifactBody } from '@objectstack/metadata-core';
// The anonymous form doors' own verdict (`registerFormEndpoints` in
// `@objectstack/rest`), applied here to the protocol's real list reads.
import { anonymousFormIntakeCandidates, anonymousFormIntakeWithdrawnIn } from '@objectstack/metadata-core';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { expandViewContainer, formIntakeLayer, openFormAt } from '@objectstack/spec/ui';
import { ObjectStackProtocolImplementation } from './protocol.js';

/**
 * [#26708] The packages this file's saves name, installed: a save naming a
 * package no installed package has is refused (`WRITABLE_PACKAGE_REQUIRED`)
 * before any gate this file pins is reached. Each manifest declares the
 * packages whose objects its items bind, as a real one must: an installed
 * package's write is judged against its declared closure (ADR-0028).
 */
const INSTALLED_PACKAGES: ReadonlyMap<string, readonly string[]> = new Map([
    ['app.demo', []],
    ['pkg_a', ['pkg_b']],
    ['pkg_b', ['pkg_a']],
]);
const installedPackage = (id: string) => {
    const dependencies = INSTALLED_PACKAGES.get(id);
    return dependencies ? { manifest: { id, dependencies: Object.fromEntries(dependencies.map((d) => [d, '*'])) } } : undefined;
};

/** The `task` object the views here bind — tenant-authored, or owned by `owner`. */
const taskObject = (owner?: string) => ({
    name: 'task',
    ...(owner ? { _packageId: owner, _provenance: 'package' } : {}),
    fields: { name: { type: 'text' }, title: { type: 'text' } },
});


interface Row {
    id: string;
    type: string;
    name: string;
    package_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
    version?: number;
}

interface HistoryRow {
    id: string;
    type: string;
    name: string;
    version: number;
    metadata: string | null;
    checksum: string | null;
    operation_type: string;
    recorded_at: string;
}

/** ADR-0048 overlay key — (type, name, state, package_id); ADR-0131 D7: no organization part. */
const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;

/** Top-level eq + `$or` + explicit-NULL, the subset these paths emit. */
/** [#24371] One `where` value as the store reads it: `{ $in: [...] }` (the by-name read's both-spellings `type`) or equality. */
const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

function matchesWhere(r: Row, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (k === '$or') {
            const clauses = v as Array<Record<string, unknown>>;
            if (!clauses.some((c) => matchesWhere(r, c))) return false;
            continue;
        }
        if (v === undefined) continue;
        if (!whereValueMatches((r as unknown as Record<string, unknown>)[k], v)) return false;
    }
    return true;
}

function makeStubEngine(artifacts: Array<{ type: string; name: string }> = []) {
    const rows = new Map<string, Row>();
    const historyRows: HistoryRow[] = [];
    let nextId = 0;
    const artifactKeys = new Set(artifacts.map((a) => `${a.type}|${a.name}`));

    const findRow = (w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of rows) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        if (w.package_id !== undefined) {
            const k = keyOf(w);
            const r = rows.get(k);
            if (r) return { key: k, row: r };
        }
        for (const [k, r] of rows) if (matchesWhere(r, w)) return { key: k, row: r };
        return null;
    };

    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            if (table === 'sys_metadata_history') {
                return historyRows.find((h) => {
                    const w = opts.where;
                    if (w.type !== undefined && h.type !== w.type) return false;
                    if (w.name !== undefined && h.name !== w.name) return false;
                    if (w.version !== undefined && h.version !== w.version) return false;
                    return true;
                }) ?? null;
            }
            return findRow(opts.where)?.row ?? null;
        },
        async find(table: string, opts?: { where?: Record<string, unknown> }) {
            if (table === 'sys_metadata_history') return historyRows;
            return Array.from(rows.values()).filter((r) => matchesWhere(r, opts?.where ?? {}));
        },
        async insert(table: string, data: Record<string, unknown>) {
            if (table === 'sys_metadata_audit') return { id: 'audit_skip' };
            if (table === 'sys_metadata_history') {
                nextId += 1;
                const h = { ...(data as unknown as HistoryRow), id: `h_${nextId}` };
                historyRows.push(h);
                return { id: h.id };
            }
            if (table !== 'sys_metadata') return { id: 'side_effect_skip' };
            nextId += 1;
            const row = { ...(data as unknown as Row), id: `r_${nextId}` };
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(opts.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as unknown as Row) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async delete(_t: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const found = findRow(opts.where);
            if (!found) return { deleted: 0 };
            rows.delete(found.key);
            return { deleted: 1 };
        },
        async transaction<T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        async syncObjectSchema() { return true; },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            // [#26708] The `task` object every view here binds, tenant-authored
            // (no package): a save naming an installed package is judged
            // against its closure, which holds it.
            listItems: (type: string) => (type === 'object' ? [taskObject()] : []),
            getItem: () => undefined,
            getObject: () => undefined,
            getPackage: installedPackage,
            // The env-wide `view` list read (the public-form re-open refusal).
            isPackageDisabled: () => false,
            // `isArtifactBacked` prefers this lookup — a hit means the name is
            // shipped by a code package (`_packageId` provenance).
            getArtifactItem: (type: string, name: string) =>
                artifactKeys.has(`${type}|${name}`) ? { name, _packageId: 'showcase' } : undefined,
        },
    };
    return { engine, rows };
}

function makeProtocol(artifacts?: Array<{ type: string; name: string }>, environmentId?: string) {
    const { engine, rows } = makeStubEngine(artifacts);
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), environmentId) as any;
    return { protocol, rows };
}

const OBJECT = {
    name: 'org_widget',
    label: 'Org Widget',
    // [#8308] Authored OWD. This file pins the NOT_OVERRIDABLE org-scope
    // refusal, and the authoring gate runs BEFORE it — an OWD-less body would
    // swap the observed refusal for `security-owd-unset` 422 once #8310
    // declares `object` in `runtimeTypes`.
    sharingModel: 'private',
    fields: { title: { type: 'text', label: 'Title' } },
};

/** A schema-VALID flow body — a minimal one 422s before the gate is reached. */
const FLOW = {
    name: 'org_sweep',
    label: 'Org sweep',
    type: 'record_change',
    status: 'active',
    nodes: [
        {
            id: 'start',
            type: 'start',
            label: 'Start',
            config: { objectName: 'task', triggerType: 'record-after-update' },
        },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
};

/**
 * The control specimen: one of the five overlay-enabled types, which the
 * retired exemption gave a per-org channel. Its organization-scoped write is
 * refused like every other since ADR-0131 D6.
 */
const VIEW = {
    name: 'org_grid',
    label: 'Org grid',
    object: 'task',
    viewKind: 'list', // [#7741] the inline arm requires the object binding pair
    columns: [{ field: 'title', label: 'Title' }],
};

/** The stored rows; `org` says whether a row carries an organization column at all (ADR-0131 D7: none does). */
const orgRows = (rows: Map<string, Row>) =>
    Array.from(rows.values()).map((r) => ({ type: r.type, name: r.name, org: 'organization_id' in r, state: r.state }));

/** One plugin-registered type: no `DEFAULT_METADATA_TYPE_REGISTRY` entry. */
const PLUGIN_TYPE = 'acme_widget';

/** Every registry type plus the plugin-registered one — the refused set, derived. */
const ALL_TYPES = [...DEFAULT_METADATA_TYPE_REGISTRY.map((e) => e.type), PLUGIN_TYPE];

/**
 * The five types the retired exemption accepted — the registry's
 * overlay-enabled set (`allowEnvironmentOverlay: true`, then spelled
 * `allowOrgOverride`). The flag now decides no organization; it is how the set
 * is read.
 */
const TIER_A = ['view', 'dashboard', 'report', 'translation', 'email_template'];

const REFUSED = { code: 'NOT_OVERRIDABLE', status: 403, organizationId: 'org_a' };

describe('[ADR-0131 D6] no organization-scoped metadata write is accepted', () => {
    afterEach(() => {
        delete process.env.OS_METADATA_WRITABLE;
        delete process.env.OS_TENANCY_POSTURE;
        ObjectStackProtocolImplementation.resetEnvWritableCache();
    });

    it('the enumeration covers the registry, the five formerly exempt types and a plugin-registered one', () => {
        expect(DEFAULT_METADATA_TYPE_REGISTRY.filter((e) => e.allowEnvironmentOverlay).map((e) => e.type)).toEqual(TIER_A);
        for (const t of TIER_A) expect(ALL_TYPES).toContain(t);
        expect(DEFAULT_METADATA_TYPE_REGISTRY.some((e) => (e.type as string) === PLUGIN_TYPE)).toBe(false);
    });

    // ── the save door, publish and draft ──────────────────────────────────

    for (const type of ALL_TYPES) {
        for (const mode of ['publish', 'draft'] as const) {
            it(`saveMetaItem (${mode}) of '${type}' org-scoped → 403 NOT_OVERRIDABLE, nothing persisted`, async () => {
                const { protocol, rows } = makeProtocol([], 'env_prod');
                await expect(protocol.saveMetaItem({
                    type, name: 'org_item', item: { name: 'org_item', label: 'Org item' },
                    organizationId: 'org_a', mode,
                })).rejects.toMatchObject(REFUSED);
                expect(orgRows(rows)).toEqual([]);
            });
        }
    }

    // ── the per-item promotion ────────────────────────────────────────────

    // The refusal precedes every read, so no draft needs to exist for it.
    for (const type of ALL_TYPES) {
        it(`publishMetaItem of '${type}' org-scoped → 403 NOT_OVERRIDABLE, nothing persisted`, async () => {
            const { protocol, rows } = makeProtocol([], 'env_prod');
            await expect(
                protocol.publishMetaItem({ type, name: 'org_item', organizationId: 'org_a' }),
            ).rejects.toMatchObject(REFUSED);
            expect(orgRows(rows)).toEqual([]);
        });
    }

    // ── the package publish ───────────────────────────────────────────────

    it('publishPackageDrafts naming an organization → 403 NOT_OVERRIDABLE, nothing promoted', async () => {
        const { protocol, rows } = makeProtocol([], 'env_prod');
        await protocol.saveMetaItem({ type: 'view', name: 'org_grid', item: VIEW, packageId: 'app.demo', mode: 'draft' });
        await expect(
            protocol.publishPackageDrafts({ packageId: 'app.demo', organizationId: 'org_a' }),
        ).rejects.toMatchObject(REFUSED);
        expect(orgRows(rows).filter((r) => r.state === 'active')).toEqual([]);
    });

    it('the operator hatch does not open organization scope: OS_METADATA_WRITABLE=view,object still refuses', async () => {
        process.env.OS_METADATA_WRITABLE = 'view,object';
        ObjectStackProtocolImplementation.resetEnvWritableCache();
        const { protocol, rows } = makeProtocol([], 'env_prod');
        await expect(protocol.saveMetaItem({ type: 'object', name: 'org_widget', item: OBJECT, organizationId: 'org_a' }))
            .rejects.toMatchObject(REFUSED);
        await expect(protocol.saveMetaItem({ type: 'view', name: 'org_grid', item: VIEW, organizationId: 'org_a' }))
            .rejects.toMatchObject(REFUSED);
        expect(orgRows(rows)).toEqual([]);
    });

    it('the refusal does not depend on deployment topology (no environmentId either)', async () => {
        const { protocol, rows } = makeProtocol();
        await expect(protocol.saveMetaItem({ type: 'view', name: 'org_grid', item: VIEW, organizationId: 'org_a' }))
            .rejects.toMatchObject(REFUSED);
        expect(orgRows(rows)).toEqual([]);
    });

    for (const posture of ['single', 'group', 'isolated'] as const) {
        it(`the first sentence names the posture in force: '${posture}'`, async () => {
            process.env.OS_TENANCY_POSTURE = posture;
            const { protocol } = makeProtocol([], 'env_prod');
            const err = await protocol
                .saveMetaItem({ type: 'view', name: 'org_grid', item: VIEW, organizationId: 'org_a' })
                .catch((e: any) => e);
            expect(err).toMatchObject(REFUSED);
            expect(err.message.split(' (ADR-0131 D6). ')[0]).toBe(
                "Metadata item 'view/org_grid' cannot be written organization-scoped (organization 'org_a'): "
                + `under the '${posture}' tenancy posture, as under every posture, environment metadata belongs `
                + 'to the whole deployment and no organization holds its own copy',
            );
        });
    }

    // ── the controls: environment-wide writes are accepted ─────────────────

    it('control — an environment-wide view save succeeds and stores no organization_id', async () => {
        const { protocol, rows } = makeProtocol([], 'env_prod');
        expect((await protocol.saveMetaItem({ type: 'view', name: 'org_grid', item: VIEW })).success).toBe(true);
        expect(orgRows(rows)).toEqual([{ type: 'view', name: 'org_grid', org: false, state: 'active' }]);
    });

    it('control — an environment-wide object save succeeds', async () => {
        const { protocol, rows } = makeProtocol([], 'env_prod');
        expect((await protocol.saveMetaItem({ type: 'object', name: 'org_widget', item: OBJECT })).success).toBe(true);
        expect(orgRows(rows)).toEqual([{ type: 'object', name: 'org_widget', org: false, state: 'active' }]);
    });

    it('control — an environment-wide brand-new flow saves (the runtime-create tier is intact)', async () => {
        const { protocol, rows } = makeProtocol([], 'env_prod');
        expect((await protocol.saveMetaItem({ type: 'flow', name: 'org_sweep', item: FLOW })).success).toBe(true);
        expect(orgRows(rows)).toEqual([{ type: 'flow', name: 'org_sweep', org: false, state: 'active' }]);
    });

    it('control — an environment-wide draft publishes through the package publish', async () => {
        const { protocol, rows } = makeProtocol([], 'env_prod');
        await protocol.saveMetaItem({
            type: 'view', name: 'org_grid', item: VIEW, packageId: 'app.demo', mode: 'draft',
        });

        const res = await protocol.publishPackageDrafts({ packageId: 'app.demo' });

        expect(res.failed).toEqual([]);
        expect(res).toMatchObject({ success: true, publishedCount: 1, failedCount: 0 });
        expect(orgRows(rows).sort((a, b) => a.name.localeCompare(b.name))).toEqual([
            { type: 'view', name: 'org_grid', org: false, state: 'active' },
        ]);
    });
});

/**
 * The anonymous doors' own judgement at `slug` (`registerFormEndpoints` in
 * `@objectstack/rest`), applied to the protocol's real reads, as protocol 19
 * composes it: the candidates are the effective `form` list; the withdrawal
 * layer is the effective and per-package lists of both `form` and `view`, the
 * `view` list read with its stored old-shape forms (`getViewItemsWithStoredForms`).
 * Answers every candidate the doors would serve: one the layer does not close.
 */
async function doorsServeAt(protocol: any, slug: string): Promise<Array<Record<string, any>>> {
    const listOf = (r: any): any[] => (Array.isArray(r?.items) ? r.items : []);
    const forms = listOf(await protocol.getMetaItems({ type: 'form' }));
    const layer = formIntakeLayer({
        forms: [...forms, ...listOf(await protocol.getMetaItemsPerPackage({ type: 'form' }))],
        views: [
            ...listOf(await protocol.getViewItemsWithStoredForms({})),
            ...listOf(await protocol.getMetaItemsPerPackage({ type: 'view' })),
        ],
        unreadable: await protocol.getUnreadableFormBodies(),
    });
    return forms.filter((form) => openFormAt([form], layer, slug) !== null);
}

/**
 * [ADR-0159] Two packages ship one form name. From protocol 19 a form is a
 * `form` item, so each package ships `task.intake_form` as one. The `form`
 * type takes no environment overlay, so a package's env-wide save of the
 * name is refused (the managed seal); the withdrawal a release before 19
 * stored as that package's `view` row of the name is still read, and still
 * closes the form in every package.
 */
describe('two packages shipping a form name', () => {
    const NAME = 'task.intake_form';
    const LINK = '/forms/shared-intake';
    const sharing = (allowAnonymous: boolean) => ({ enabled: true, allowAnonymous, publicLink: LINK });
    const formItem = (allowAnonymous: boolean, label = 'Intake') => ({
        name: NAME,
        label,
        object: 'task',
        type: 'simple',
        sections: [{ label: 'Main', fields: ['title'] }],
        sharing: sharing(allowAnonymous),
    });
    /** The `view` row a release before 19 stored for a package's env-wide copy of the form. */
    const storedFormView = (allowAnonymous: boolean, label = 'Intake') => ({
        name: NAME, label, object: 'task', viewKind: 'form', config: { sharing: sharing(allowAnonymous) },
    });
    const shippedA = { ...formItem(true), _packageId: 'pkg_a', _provenance: 'package' };
    const shippedB = { ...formItem(true), _packageId: 'pkg_b', _provenance: 'package' };

    /** Package A first in registry order: a lookup naming no package answers A's artifact. */
    function makeTwoPackageProtocol() {
        const { engine, rows } = makeStubEngine();
        const listItems = engine.registry.listItems;
        engine.registry.listItems = (type: string, packageId?: string) => (type === 'form'
            ? [shippedA, shippedB].filter((f) => !packageId || f._packageId === packageId)
            : listItems(type));
        engine.registry.getArtifactItem = (type: string, name: string, pkg?: string) => {
            if (type !== 'form' || name !== NAME) return undefined;
            return pkg === 'pkg_b' ? shippedB : shippedA;
        };
        const services = new Map<string, unknown>([['tenancy', { defaultOrgId: async () => 'org_a' }]]);
        const protocol = new ObjectStackProtocolImplementation(engine, () => services, 'env_prod') as any;
        return { protocol, rows };
    }

    /** Each package's body of the form: the per-package `form` layer the doors judge withdrawals in. */
    async function perPackageCopies(protocol: any): Promise<Array<Record<string, any>>> {
        const layer: any = await protocol.getMetaItemsPerPackage({ type: 'form' });
        return (layer.items as any[]).filter((f) => f?.name === NAME);
    }

    it('the doors serve the shipped form, and the per-package layer holds each package\'s copy', async () => {
        const { protocol } = makeTwoPackageProtocol();
        const copies = await perPackageCopies(protocol);
        expect(copies.map((f) => f.label)).toEqual(['Intake', 'Intake']);
        expect(copies.map((f) => f._packageId).sort()).toEqual(['pkg_a', 'pkg_b']);
        // Control: before any withdrawal the doors serve the form.
        expect((await doorsServeAt(protocol, 'shared-intake')).map((f) => f.name)).toContain(NAME);
    });

    for (const [order, withdrawing] of [['first', 'pkg_a'], ['second', 'pkg_b']] as const) {
        describe(`the package ${order} in registry order withdraws the name env-wide`, () => {
            /**
             * The 19 door refuses the package's env-wide `form` save of the
             * name, and stores nothing; the withdrawal stands as the `view`
             * row a release before 19 stored for that package.
             */
            async function withdrawnBeforeTheUpgrade() {
                const { protocol, rows } = makeTwoPackageProtocol();
                const refusal = await protocol.saveMetaItem({
                    type: 'form', name: NAME, item: formItem(false), packageId: withdrawing,
                }).then(() => null, (e: any) => e);
                expect({ code: refusal?.code, status: refusal?.status }).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
                expect(Array.from(rows.values()), 'the refused save stores nothing').toEqual([]);
                rows.set(`view|${NAME}|active|${withdrawing}`, {
                    id: `r_stored_${withdrawing}`, type: 'view', name: NAME, package_id: withdrawing,
                    state: 'active', metadata: JSON.stringify(storedFormView(false)),
                });
                return { protocol, rows };
            }

            it('the stored withdrawal is in the view layer the doors read, beside each package\'s open form', async () => {
                const { protocol } = await withdrawnBeforeTheUpgrade();
                const views: any = await protocol.getViewItemsWithStoredForms({});
                const named = (views.items as any[]).filter((v) => v?.name === NAME)
                    .map((v) => [v._packageId, v.config?.sharing?.allowAnonymous]);
                expect(named).toEqual([[withdrawing, false]]);
                expect((await perPackageCopies(protocol)).map((f) => [f._packageId, f.sharing.allowAnonymous]).sort())
                    .toEqual([['pkg_a', true], ['pkg_b', true]]);
            });

            it('the doors serve no copy once one package withdraws the name', async () => {
                const { protocol } = await withdrawnBeforeTheUpgrade();
                expect((await perPackageCopies(protocol)).map((f) => f._packageId).sort()).toEqual(['pkg_a', 'pkg_b']);
                expect(await doorsServeAt(protocol, 'shared-intake')).toEqual([]);
            });

            it('an organization-scoped save of the name is refused (no write is organization-scoped), and nothing changes', async () => {
                const { protocol, rows } = await withdrawnBeforeTheUpgrade();
                const before = Array.from(rows.values());
                await expect(protocol.saveMetaItem({
                    type: 'form', name: NAME, item: formItem(true, 'Intake (org, again)'), organizationId: 'org_a',
                })).rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403, organizationId: 'org_a' });
                expect(Array.from(rows.values())).toEqual(before);
                expect(await doorsServeAt(protocol, 'shared-intake')).toEqual([]);
            });
        });
    }
});

// A publish promotes only the draft its gate judged. The gate reads the draft
// to judge it, and the promotion reads the draft row again to write it; the
// promotion is handed the judged draft's hash, so a draft saved between the
// two reads is refused as a conflict, never promoted unjudged.
describe('a publish promotes only the draft its gate judged', () => {
    const judged = { ...VIEW, label: 'Org grid (judged)' };
    const later = { ...VIEW, label: 'Org grid (saved after the gate read)' };

    /** A draft save that lands after the gate's read and before the promotion's read. */
    function saveBeforePromotion(protocol: any, body: unknown) {
        const repo = protocol.getOverlayRepo(null);
        const promote = repo.promoteDraft.bind(repo);
        repo.promoteDraft = async (...args: unknown[]) => {
            expect((await protocol.saveMetaItem({ type: 'view', name: VIEW.name, item: body, mode: 'draft' })).success)
                .toBe(true);
            return promote(...args);
        };
    }

    const labelsIn = (rows: Map<string, Row>, state: string) => Array.from(rows.values())
        .filter((r) => r.type === 'view' && r.name === VIEW.name && r.state === state)
        .map((r) => (typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata).label);

    it('a draft saved after the gate read is not promoted, and the conflict answers', async () => {
        const { protocol, rows } = makeProtocol();
        expect((await protocol.saveMetaItem({ type: 'view', name: VIEW.name, item: judged, mode: 'draft' })).success)
            .toBe(true);
        saveBeforePromotion(protocol, later);

        await expect(protocol.publishMetaItem({ type: 'view', name: VIEW.name }))
            .rejects.toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(labelsIn(rows, 'active')).toEqual([]);
        expect(labelsIn(rows, 'draft')).toEqual([later.label]);
    });

    it('a draft saved where the gate judged none is not promoted, and the conflict answers', async () => {
        const { protocol, rows } = makeProtocol();
        saveBeforePromotion(protocol, later);

        await expect(protocol.publishMetaItem({ type: 'view', name: VIEW.name }))
            .rejects.toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(labelsIn(rows, 'active')).toEqual([]);
        expect(labelsIn(rows, 'draft')).toEqual([later.label]);
    });

    it('control: with no save in between, the judged draft is promoted and its draft row drained', async () => {
        const { protocol, rows } = makeProtocol();
        expect((await protocol.saveMetaItem({ type: 'view', name: VIEW.name, item: judged, mode: 'draft' })).success)
            .toBe(true);

        expect((await protocol.publishMetaItem({ type: 'view', name: VIEW.name })).success).toBe(true);
        expect(labelsIn(rows, 'active')).toEqual([judged.label]);
        expect(labelsIn(rows, 'draft')).toEqual([]);
    });
});

// The lock a publish consults is the one at the address it promotes: the
// package key the publish resolved (the caller's stated binding, else the
// draft address it resolves), not only the package the request stated. With
// two packages' env-wide rows of one view both locked, the refusal of a
// publish naming its package carries that package's lock.
describe('a publish consults the lock of the package key it resolved', () => {
    const locked = (pkg: string) => ({ ...VIEW, _lock: 'full', _lockReason: `${pkg} keeps this view as shipped` });

    async function seedLockedRowsAndDraft(draftPackage: string) {
        const { protocol, rows } = makeProtocol();
        await protocol.ensureOverlayIndex();
        const repo = protocol.getOverlayRepo(null);
        const ref = { type: 'view', name: VIEW.name, org: 'env' };
        const opts = { parentVersion: null, actor: null, source: 'test.seed', intent: 'runtime-only' as const };
        for (const pkg of ['pkg_a', 'pkg_b']) {
            await repo.put(ref, locked(pkg), { ...opts, state: 'active', packageId: pkg });
        }
        await repo.put(ref, { ...VIEW, label: 'Org grid (draft)' }, { ...opts, state: 'draft', packageId: draftPackage });
        const draftsOf = () => Array.from(rows.values()).filter((r) => r.state === 'draft').map((r) => r.package_id);
        return { protocol, draftsOf };
    }

    // [#23495] Replaced, not respelled: this case pinned a publish naming no
    // package consulting the lock of the draft row a package-agnostic read met
    // (`pkg_b`), over an item whose active rows two packages hold. Naming no
    // package, the publish now takes the draft save's address, and an item two
    // packages hold has none: the publish is judged by the lock the draft save
    // naming no package is judged by, and answers what that save answers.
    it('a publish that states no package, of an item two packages hold, is judged by the lock the draft save naming none is', async () => {
        const { protocol, draftsOf } = await seedLockedRowsAndDraft('pkg_b');
        const saveRefusal = await protocol.saveMetaItem({
            type: 'view', name: VIEW.name, item: { ...VIEW, label: 'Org grid (edited)' }, mode: 'draft',
        }).then(() => undefined, (e: any) => e);
        expect(saveRefusal).toMatchObject({ code: 'ITEM_LOCKED', status: 403, lock: 'full' });
        await expect(protocol.publishMetaItem({ type: 'view', name: VIEW.name }))
            .rejects.toMatchObject({ code: 'ITEM_LOCKED', status: 403, lock: 'full', lockReason: saveRefusal.lockReason });
        expect(draftsOf()).toEqual(['pkg_b']);
    });

    it('control: a publish that states its package consults that package\'s lock', async () => {
        const { protocol, draftsOf } = await seedLockedRowsAndDraft('pkg_a');
        await expect(protocol.publishMetaItem({ type: 'view', name: VIEW.name, packageId: 'pkg_a' }))
            .rejects.toMatchObject({ code: 'ITEM_LOCKED', status: 403, lock: 'full', lockReason: 'pkg_a keeps this view as shipped' });
        expect(draftsOf()).toEqual(['pkg_a']);
    });
});

// The draft-key read runs ahead of the lock check, so an unreadable store is
// answered there as the lock read answers it: a 503, never a driver error.
describe('a publish that states no package, over a store that cannot be read', () => {
    it('answers 503 SERVICE_UNAVAILABLE, and promotes nothing', async () => {
        const { protocol, rows } = makeProtocol();
        await protocol.ensureOverlayIndex();
        await protocol.getOverlayRepo(null).put(
            { type: 'view', name: VIEW.name, org: 'env' },
            VIEW,
            { parentVersion: null, actor: null, source: 'test.seed', intent: 'runtime-only', state: 'draft', packageId: null },
        );
        const unreadable = () => { throw new Error('connection reset by peer'); };
        protocol.engine.findOne = unreadable;
        protocol.engine.find = unreadable;
        await expect(protocol.publishMetaItem({ type: 'view', name: VIEW.name }))
            .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
        expect(Array.from(rows.values()).filter((r) => r.state === 'active')).toEqual([]);
    });
});

// Each package's copy of a view container expands into that package's own
// slot. Two packages ship the container `task`, and the source registrars
// register its form `task.intake_form` once per package. An env-wide copy of
// the container stored for one package writes that package's item of each
// name it expands, and a package-less copy stands in for every package with
// no copy of its own (ADR-0048). So the env-wide view list the anonymous doors
// judge against holds every package's body of the form, and any package's
// withdrawal of it, shipped or saved, closes it. The by-name read naming a
// package serves the item that package's slot in the list serves.
describe('each package\'s copy of a view container expands into its own package\'s slot', () => {
    const NAME = 'task.intake_form';
    const SLUG = 'shared-intake';
    const sharing = (allowAnonymous: boolean) => ({ enabled: true, allowAnonymous, publicLink: `/forms/${SLUG}` });
    // Each body of the form is told apart by its title.
    const container = (allowAnonymous: boolean, title = 'Intake') => ({
        name: 'task', object: 'task', formViews: { intake_form: { title, sharing: sharing(allowAnonymous) } },
    });
    const formView = (allowAnonymous: boolean, title: string) => ({
        name: NAME, label: title, object: 'task', viewKind: 'form', config: { title, sharing: sharing(allowAnonymous) },
    });

    /**
     * The registry where these pins turn on it, held as the real
     * `SchemaRegistry` holds it: each package's entries under
     * `<package>:<name>` (the container and the views the source registrars
     * expand from it), a row an unscoped kernel hydrates under the bare name,
     * `getItem` bare slot first, and `getArtifactItem`'s package-scoped
     * code-artifact lookup. `owner` is the code package that owns the object.
     */
    function packagesRegistry(shipped: Array<[string, Record<string, unknown>]>, owner?: string) {
        const entries = new Map<string, Record<string, any>>();
        const register = (item: Record<string, any>, packageId?: string) => {
            if (packageId) {
                if (item._packageId === undefined) item._packageId = packageId;
                if (item._provenance === undefined) item._provenance = 'package';
            }
            entries.set(packageId ? `${packageId}:${String(item.name)}` : String(item.name), item);
        };
        for (const [packageId, body] of shipped) {
            register({ ...body, name: 'task' }, packageId);
            for (const vi of expandViewContainer('task', body)) register({ ...(vi as any) }, packageId);
        }
        const composite = (name: string) => [...entries].filter(([key]) => key.endsWith(`:${name}`)).map(([, it]) => it);
        return {
            registerItem: (type: string, item: Record<string, any>, _keyField?: string, packageId?: string) => {
                if (type === 'view') register(item, packageId);
            },
            listItems: (type: string, packageId?: string) => (type === 'view'
                ? [...entries.values()].filter((it) => !packageId || it._packageId === packageId)
                // [#26708] The `task` object, owned by `owner` when a code package owns it.
                : type === 'object' ? [taskObject(owner)] : []),
            getItem: (type: string, name: string, packageId?: string) => (type !== 'view'
                ? undefined
                : entries.get(name) ?? (packageId ? entries.get(`${packageId}:${name}`) : undefined) ?? composite(name)[0]),
            getArtifactItem: (type: string, name: string, packageId?: string) => {
                if (type !== 'view') return undefined;
                const shippedAs = composite(name).filter((it) => isCodeArtifactBody(it));
                return (packageId ? shippedAs.find((it) => it._packageId === packageId) : undefined) ?? shippedAs[0];
            },
            getPackagedObjectOwner: (name: string) => (owner && name === 'task' ? { packageId: owner, ownership: 'own' } : undefined),
            // [#22057] The delete's heal, as `SchemaRegistry` holds it: the
            // bare entry goes when a package's own entry is under it, and an
            // entry that is no packaged artifact goes when nothing is.
            removeRuntimeShadow: (type: string, name: string) => {
                if (type !== 'view' || !entries.has(name)) return false;
                if (!composite(name).some((it) => it._packageId && it._packageId !== 'sys_metadata')) return false;
                entries.delete(name);
                return true;
            },
            removeOverlayEntry: (type: string, name: string) => {
                if (type !== 'view' || !entries.has(name) || isCodeArtifactBody(entries.get(name))) return false;
                entries.delete(name);
                return true;
            },
            getObject: () => undefined,
            registerObject: () => {},
            getPackage: installedPackage,
            isPackageDisabled: () => false,
            isObjectPackageDisabled: () => false,
            applyNavContributions: (app: unknown) => app,
        };
    }

    const KERNELS = [
        ['an environment-scoped kernel', 'env_prod'],
        ['an unscoped kernel (write-through hydrates the registry)', undefined],
    ] as const;

    function harness(
        shipped: Array<[string, Record<string, unknown>]>,
        environmentId: string | undefined,
        owner?: string,
        metadataService?: unknown,
    ) {
        const { engine, rows } = makeStubEngine();
        engine.registry = packagesRegistry(shipped, owner);
        const services = new Map<string, unknown>([['tenancy', { defaultOrgId: async () => 'org_a' }]]);
        if (metadataService !== undefined) services.set('metadata', metadataService);
        const protocol = new ObjectStackProtocolImplementation(engine, () => services, environmentId) as any;
        return { protocol, rows, registry: engine.registry };
    }

    /** An env-wide copy of the container, stored for `packageId` (package-less when undefined). */
    async function saveCopy(protocol: any, packageId: string | undefined, allowAnonymous: boolean, title: string) {
        expect((await protocol.saveMetaItem({
            type: 'view', name: 'task', item: container(allowAnonymous, title), ...(packageId ? { packageId } : {}),
        })).success).toBe(true);
    }

    /**
     * [#23165] A package-less copy stored BESIDE a package's copy. An author
     * save naming no package now writes the row of the one package the item is
     * bound to, so after pkg_b's copy it would update that copy instead. The
     * row this pin reads is the package-less row such a save left before, and
     * the door still writes it for a server-stated rewrite of that row
     * (`packageId: null` with `source`, the stored-metadata migration's
     * spelling), write-through included.
     */
    async function saveUnboundCopyBeside(protocol: any, allowAnonymous: boolean, title: string) {
        expect((await protocol.saveMetaItem({
            type: 'view', name: 'task', item: container(allowAnonymous, title), packageId: null,
            source: 'migrate-stored', force: true,
        })).success).toBe(true);
    }

    /** Each body of the form in the env-wide view list: [package, allowAnonymous, title]. */
    async function envWideBodies(protocol: any): Promise<Array<[unknown, unknown, unknown]>> {
        const envWide: any = await protocol.getMetaItems({ type: 'view' });
        return (envWide.items as any[]).filter((v) => v?.name === NAME)
            .map((v): [unknown, unknown, unknown] => [v._packageId ?? null, v.config?.sharing?.allowAnonymous, v.config?.title])
            .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    }

    /**
     * What the anonymous doors serve for the slug, by their own composition
     * (`registerFormEndpoints`): the env-wide read, each open candidate
     * judged over that same list (the legacy organization read is deleted,
     * ADR-0131 C7).
     */
    async function doorsServe(protocol: any): Promise<unknown[]> {
        const envWide: any = await protocol.getMetaItems({ type: 'view' });
        return (envWide.items as any[]).filter((view) => anonymousFormIntakeCandidates(view)
            .some((c) => c.slug === SLUG && !anonymousFormIntakeWithdrawnIn(envWide.items, view, c)));
    }

    describe('(a) one package\'s env-wide copy is saved with the form open, and another package ships it withdrawn', () => {
        for (const [kernel, environmentId] of KERNELS) {
            for (const owner of [undefined, 'pkg_a'] as const) {
                const where = `${kernel}, ${owner ? 'the copy\'s package owns the object' : 'no code package owns the object'}`;
                it(`${where}: the env-wide list holds the shipped withdrawal beside the copy, and the doors serve no copy`, async () => {
                    const { protocol } = harness([['pkg_a', container(true)], ['pkg_b', container(false)]], environmentId, owner);
                    await saveCopy(protocol, 'pkg_a', true, 'Intake (pkg_a copy)');

                    expect(await envWideBodies(protocol)).toEqual([
                        ['pkg_a', true, 'Intake (pkg_a copy)'],
                        ['pkg_b', false, 'Intake'],
                    ]);
                    expect(await doorsServe(protocol)).toEqual([]);
                });
            }
        }

        it('control: with no package withdrawing the form, the doors serve the copy', async () => {
            const { protocol } = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], 'env_prod');
            await saveCopy(protocol, 'pkg_a', true, 'Intake (pkg_a copy)');
            expect((await doorsServe(protocol)).length).toBeGreaterThan(0);
        });
    });

    describe('(b) the same, with the withdrawal saved in the other package\'s own env-wide copy', () => {
        for (const [kernel, environmentId] of KERNELS) {
            for (const order of [['pkg_a', 'pkg_b'], ['pkg_b', 'pkg_a']] as const) {
                it(`${kernel}, ${order[0]}'s copy saved first: each copy serves its own package's slot, and the doors serve no copy`, async () => {
                    const { protocol } = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                    for (const pkg of order) await saveCopy(protocol, pkg, pkg === 'pkg_a', `Intake (${pkg} copy)`);

                    expect(await envWideBodies(protocol)).toEqual([
                        ['pkg_a', true, 'Intake (pkg_a copy)'],
                        ['pkg_b', false, 'Intake (pkg_b copy)'],
                    ]);
                    expect(await doorsServe(protocol)).toEqual([]);
                });
            }
        }
    });

    describe('(c) a package-less env-wide copy stands in for every package with no copy of its own', () => {
        for (const [kernel, environmentId] of KERNELS) {
            it(`${kernel}: the package-less copy serves each package's slot, so the administrator's switch opens the form for every package`, async () => {
                const { protocol } = harness([['pkg_a', container(true)], ['pkg_b', container(false)]], environmentId);
                await saveCopy(protocol, undefined, true, 'Intake (env-wide copy)');

                expect(await envWideBodies(protocol)).toEqual([
                    ['pkg_a', true, 'Intake (env-wide copy)'],
                    ['pkg_b', true, 'Intake (env-wide copy)'],
                ]);
                expect((await doorsServe(protocol)).length).toBeGreaterThan(0);
            });

            for (const order of [[undefined, 'pkg_b'], ['pkg_b', undefined]] as const) {
                it(`${kernel}, ${order[0] ?? 'the package-less'} copy saved first: a package's own copy serves that package's slot ahead of the package-less copy`, async () => {
                    const { protocol } = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                    for (const pkg of order) {
                        if (pkg === undefined && order[0] === 'pkg_b') {
                            await saveUnboundCopyBeside(protocol, true, 'Intake (env-wide copy)');
                            continue;
                        }
                        await saveCopy(protocol, pkg, pkg === undefined, pkg ? `Intake (${pkg} copy)` : 'Intake (env-wide copy)');
                    }

                    expect(await envWideBodies(protocol)).toEqual([
                        ['pkg_a', true, 'Intake (env-wide copy)'],
                        ['pkg_b', false, 'Intake (pkg_b copy)'],
                    ]);
                    expect(await doorsServe(protocol)).toEqual([]);
                });
            }
        }
    });

    describe('(d) the list\'s slot for a package and the by-name read naming that package serve the same item', () => {
        const projection = (v: any) => (v ? { name: v.name, viewKind: v.viewKind, config: v.config, _packageId: v._packageId } : v);

        /** For each package: one item in the env-wide list, and the by-name read and the list scoped to the package serve it. */
        async function expectAgreement(protocol: any, titles: Record<string, string>) {
            const envWide: any = await protocol.getMetaItems({ type: 'view' });
            for (const [pkg, title] of Object.entries(titles)) {
                const slot = (envWide.items as any[]).filter((v) => v?.name === NAME && v._packageId === pkg);
                expect(slot.map((v) => v.config?.title), `${pkg}: its one item in the env-wide list`).toEqual([title]);
                const byName = (await protocol.getMetaItem({ type: 'view', name: NAME, packageId: pkg })).item;
                expect(projection(byName), `${pkg}: the by-name read naming the package`).toEqual(projection(slot[0]));
                const scoped: any = await protocol.getMetaItems({ type: 'view', packageId: pkg });
                expect((scoped.items as any[]).filter((v) => v?.name === NAME).map(projection), `${pkg}: the list scoped to the package`)
                    .toEqual([projection(slot[0])]);
            }
        }

        for (const [kernel, environmentId] of KERNELS) {
            it(`${kernel}: a name two packages' own copies expand`, async () => {
                const { protocol } = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                await saveCopy(protocol, 'pkg_a', true, 'Intake (pkg_a copy)');
                await saveCopy(protocol, 'pkg_b', false, 'Intake (pkg_b copy)');
                await expectAgreement(protocol, { pkg_a: 'Intake (pkg_a copy)', pkg_b: 'Intake (pkg_b copy)' });
            });

            it(`${kernel}: a name a package-less copy expands, standing in for each package`, async () => {
                const { protocol } = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                await saveCopy(protocol, undefined, true, 'Intake (env-wide copy)');
                await expectAgreement(protocol, { pkg_a: 'Intake (env-wide copy)', pkg_b: 'Intake (env-wide copy)' });
            });
        }
    });

    // A stored row under exactly the form's name is that name's own row
    // (ADR-0005), and it is the row of its own package's slot (ADR-0048): it
    // keeps another package's copy out of that package's slot only when it is
    // package-less, as the by-name read naming that package decides.
    describe('(e) a stored row of the form\'s own name serves its own package\'s slot, and hides no other package\'s copy', () => {
        for (const [kernel, environmentId] of KERNELS) {
            it(`${kernel}: one package's row of the name and another package's withdrawing copy are both in the env-wide list, and the doors serve no copy`, async () => {
                const { protocol } = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                expect((await protocol.saveMetaItem({
                    type: 'view', name: NAME, item: formView(true, 'Intake (pkg_a row)'), packageId: 'pkg_a',
                })).success).toBe(true);
                await saveCopy(protocol, 'pkg_b', false, 'Intake (pkg_b copy)');

                expect(await envWideBodies(protocol)).toEqual([
                    ['pkg_a', true, 'Intake (pkg_a row)'],
                    ['pkg_b', false, 'Intake (pkg_b copy)'],
                ]);
                expect(await doorsServe(protocol)).toEqual([]);
                const byName = (await protocol.getMetaItem({ type: 'view', name: NAME, packageId: 'pkg_b' })).item;
                expect([byName?.config?.title, byName?.config?.sharing?.allowAnonymous]).toEqual(['Intake (pkg_b copy)', false]);
            });

            it(`${kernel}, control: a package-less row of the name serves every package's slot, ahead of any copy`, async () => {
                const { protocol } = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                expect((await protocol.saveMetaItem({
                    type: 'view', name: NAME, item: formView(true, 'Intake (env-wide row)'),
                })).success).toBe(true);
                await saveCopy(protocol, 'pkg_b', false, 'Intake (pkg_b copy)');

                expect(await envWideBodies(protocol)).toEqual([
                    ['pkg_a', true, 'Intake (env-wide row)'],
                    ['pkg_b', true, 'Intake (env-wide row)'],
                ]);
                const byName = (await protocol.getMetaItem({ type: 'view', name: NAME, packageId: 'pkg_b' })).item;
                expect(byName?.config?.title).toBe('Intake (env-wide row)');
            });
        }
    });

    // The family's closing enumeration. The loaders register a container a
    // package ships as `<object>.<key>` for that package, whichever package
    // owns the object, so a stored copy of that container overlays those
    // names, in that package's own slot. Any other container on another
    // package's object keeps the own-name arm. Every placement a package's
    // stored copy can take is derived below as a cross product: who owns the
    // object (the copying package, another package, none), whether the
    // copying package ships the container, and which member the copy changes
    // (the bare list, a keyed member, the default form). For each one, on
    // both kernels:
    //  - the copy's member is served under the name its placement gives it,
    //    in the copying package's slot of the env-wide list and on the
    //    by-name read naming that package;
    //  - no name it writes is another package's, and every name the other
    //    package ships keeps that package's body on both read doors;
    //  - for a form, the withdrawal saved in the copy closes the anonymous
    //    doors (their own composition, as above), and the same copy saved
    //    open leaves them serving. A list carries no anonymous intake
    //    (`anonymousFormIntakeCandidates` reads forms only), so the bare
    //    list's reach is pinned on the two read doors alone.
    describe('(f) every placement a package\'s stored copy of a view container can take', () => {
        const COPYING = 'pkg_b';
        const OTHER = 'pkg_a';
        // The other package's own form is its own to serve: it gets a slug of
        // its own, so the doors' answer at SLUG is the copy's alone.
        const OTHER_SLUG = 'owner-intake';
        const COPY_TITLE = `Intake (${COPYING} copy)`;
        const SHIPPED_TITLE = (pkg: string) => `Intake (shipped by ${pkg})`;
        const OWNERS = [
            ['the copying package owns the object', COPYING],
            ['another package owns the object', OTHER],
            ['no code package owns the object', undefined],
        ] as const;
        const SHIPPING = [
            ['the copying package ships the container', true],
            ['the copying package ships no container of that name', false],
        ] as const;
        const form = (allowAnonymous: boolean, title: string, slug: string) => ({
            title, sharing: { enabled: true, allowAnonymous, publicLink: `/forms/${slug}` },
        });
        interface Member {
            readonly member: string;
            readonly isForm: boolean;
            /** The name the own-name arm gives it: the container's own name, `task`, under the object. */
            readonly ownNameAs: string;
            readonly body: (title: string, allowAnonymous: boolean, slug: string) => Record<string, unknown>;
        }
        const MEMBERS: readonly Member[] = [
            {
                member: 'the bare list', isForm: false, ownNameAs: 'task.task',
                body: (title) => ({ list: { type: 'grid', label: title, columns: ['name'] } }),
            },
            {
                member: 'a keyed member', isForm: true, ownNameAs: 'task.task.intake_form',
                body: (title, allowAnonymous, slug) => ({ formViews: { intake_form: form(allowAnonymous, title, slug) } }),
            },
            {
                member: 'the default form', isForm: true, ownNameAs: 'task.task.form',
                body: (title, allowAnonymous, slug) => ({ form: form(allowAnonymous, title, slug) }),
            },
        ];
        const PLACEMENTS = OWNERS.flatMap(([ownership, owner]) => SHIPPING.flatMap(([shipping, ships]) =>
            MEMBERS.map((m) => ({ ownership, owner, shipping, ships, m }))));
        type Placement = (typeof PLACEMENTS)[number];

        /** The names a source loader registers for a container body: the spec's expander under the object's name. */
        const loaderNames = (body: Record<string, unknown>) => expandViewContainer('task', body).map((vi) => String(vi.name));
        const shippedBy = (p: Placement, pkg: string) => ({
            object: 'task', ...p.m.body(SHIPPED_TITLE(pkg), true, pkg === COPYING ? SLUG : OTHER_SLUG),
        });
        /** What each package ships in the placement: the object's other owner its own member, the copying package the container it copies. */
        const shippedIn = (p: Placement): Array<[string, Record<string, unknown>]> => [
            ...(p.owner === OTHER ? [[OTHER, shippedBy(p, OTHER)] as [string, Record<string, unknown>]] : []),
            ...(p.ships ? [[COPYING, shippedBy(p, COPYING)] as [string, Record<string, unknown>]] : []),
        ];
        /**
         * The name the copy's member is served under: the name the loaders
         * gave the copying package where it ships the container, the own-name
         * arm on another package's object otherwise, and `<object>.<key>`
         * on an object of its own or of none.
         */
        const servedName = (p: Placement) => (p.owner === OTHER && !p.ships
            ? p.m.ownNameAs
            : loaderNames(p.m.body(COPY_TITLE, true, SLUG))[0]);
        const label = (p: Placement) => `${p.ownership}, ${p.shipping}, ${p.m.member}`;

        async function saveCopyOf(protocol: any, p: Placement, allowAnonymous: boolean) {
            expect((await protocol.saveMetaItem({
                type: 'view', name: 'task', packageId: COPYING,
                item: { name: 'task', object: 'task', ...p.m.body(COPY_TITLE, allowAnonymous, SLUG) },
            })).success).toBe(true);
        }
        const titleOf = (v: any): unknown => v?.config?.title ?? v?.config?.label;
        /** The titles a package's slot of `name` serves in the env-wide list. */
        async function slotTitles(protocol: any, name: string, pkg: string): Promise<unknown[]> {
            const envWide: any = await protocol.getMetaItems({ type: 'view' });
            return (envWide.items as any[]).filter((v) => v?.name === name && v._packageId === pkg).map(titleOf);
        }
        /** Every item through which the env-wide list serves the copy's body for the copying package. */
        async function itemsOfTheCopy(protocol: any): Promise<any[]> {
            const envWide: any = await protocol.getMetaItems({ type: 'view' });
            return (envWide.items as any[]).filter((v) => v?._packageId === COPYING && titleOf(v) === COPY_TITLE);
        }
        async function byNameTitle(protocol: any, name: string, pkg: string): Promise<unknown> {
            return titleOf((await protocol.getMetaItem({ type: 'view', name, packageId: pkg })).item);
        }

        it('the population is the cross product of the three dimensions, each placement once', () => {
            expect(PLACEMENTS).toHaveLength(OWNERS.length * SHIPPING.length * MEMBERS.length);
            expect(new Set(PLACEMENTS.map(label)).size).toBe(PLACEMENTS.length);
            // The three members, as the loaders place them: the bare list, a keyed member, the default form.
            expect(MEMBERS.map((m) => expandViewContainer('task', m.body('x', true, SLUG))
                .map((vi) => [vi.name, vi.viewKind, vi.isDefault === true])))
                .toEqual([[['task.default', 'list', true]], [['task.intake_form', 'form', false]], [['task.form', 'form', true]]]);
        });

        for (const [kernel, environmentId] of KERNELS) {
            for (const p of PLACEMENTS) {
                it(`${kernel}; ${label(p)}: served as ${servedName(p)} in the copying package's slot on both read doors, writing no other package's name`, async () => {
                    const { protocol } = harness(shippedIn(p), environmentId, p.owner);
                    await saveCopyOf(protocol, p, false);
                    const name = servedName(p);

                    const copyItems = await itemsOfTheCopy(protocol);
                    expect(copyItems.map((v) => v.name), 'the names the copy is served under').toEqual([name]);
                    // The seat's answer on the own-name arm stands for every container on
                    // another package's object, a copy included: it declares no default.
                    const declaresDefault = expandViewContainer('task', p.m.body(COPY_TITLE, false, SLUG))[0]?.isDefault === true;
                    expect(copyItems.map((v) => v.isDefault === true), 'the default it declares')
                        .toEqual([p.owner !== OTHER && declaresDefault]);
                    expect(await slotTitles(protocol, name, COPYING), 'the copying package\'s slot').toEqual([COPY_TITLE]);
                    expect(await byNameTitle(protocol, name, COPYING), 'the by-name read naming the copying package').toBe(COPY_TITLE);

                    const otherNames = p.owner === OTHER ? loaderNames(shippedBy(p, OTHER)) : [];
                    const ownNames = p.ships ? loaderNames(shippedBy(p, COPYING)) : [];
                    expect(otherNames.includes(name) && !ownNames.includes(name), 'a name only another package ships').toBe(false);
                    for (const shipped of otherNames) {
                        expect(await slotTitles(protocol, shipped, OTHER), `${OTHER}'s slot of ${shipped}`).toEqual([SHIPPED_TITLE(OTHER)]);
                        expect(await byNameTitle(protocol, shipped, OTHER), `the by-name read of ${shipped} naming ${OTHER}`)
                            .toBe(SHIPPED_TITLE(OTHER));
                    }
                });

                if (p.m.isForm) {
                    it(`${kernel}; ${label(p)}: the withdrawal saved in the copy closes the anonymous doors, and saved open the doors serve`, async () => {
                        for (const allowAnonymous of [false, true]) {
                            const { protocol } = harness(shippedIn(p), environmentId, p.owner);
                            await saveCopyOf(protocol, p, allowAnonymous);
                            const served = await doorsServe(protocol);
                            if (allowAnonymous) expect(served.length, 'saved open: the doors serve the copy').toBeGreaterThan(0);
                            else expect(served, 'withdrawn in the copy: the doors serve no copy').toEqual([]);
                        }
                    });
                }
            }
        }

        // Two packages ship the container on an object no code package owns,
        // and only one of them stores a copy. On an unscoped kernel the copy's
        // expansion used to be registered under the bare name, which the
        // registry answers ahead of either package's own entry, so the by-name
        // read naming the OTHER package served the copy while the list served
        // that package's own item. Each package's by-name read answers its own
        // item, on both kernels, whichever package stores the copy.
        describe('(g) two packages ship the container and one stores a copy: the by-name read naming each package answers its own item', () => {
            const PACKAGES = [OTHER, COPYING] as const;
            for (const [kernel, environmentId] of KERNELS) {
                for (const m of MEMBERS) {
                    for (const copying of PACKAGES) {
                        it(`${kernel}; ${m.member}; ${copying} stores the copy`, async () => {
                            const copyTitle = `Intake (${copying} copy)`;
                            const shipped = PACKAGES.map((pkg): [string, Record<string, unknown>] =>
                                [pkg, { object: 'task', ...m.body(SHIPPED_TITLE(pkg), true, SLUG) }]);
                            const { protocol } = harness(shipped, environmentId);
                            expect((await protocol.saveMetaItem({
                                type: 'view', name: 'task', packageId: copying,
                                item: { name: 'task', object: 'task', ...m.body(copyTitle, false, SLUG) },
                            })).success).toBe(true);
                            const [name] = loaderNames(m.body('x', true, SLUG));
                            for (const pkg of PACKAGES) {
                                const own = pkg === copying ? copyTitle : SHIPPED_TITLE(pkg);
                                expect(await byNameTitle(protocol, name, pkg), `the by-name read of ${name} naming ${pkg}`).toBe(own);
                                expect(await slotTitles(protocol, name, pkg), `${pkg}'s slot of ${name}`).toEqual([own]);
                            }
                        });
                    }
                }
            }
        });

        // The condition on the hydration line above: the by-name read that
        // names NO package is the generic reader of a hydrated bare entry. For
        // a name two packages ship, after one of them stores a copy, it answers
        // on both kernels, never an absence; both kernels answer the same body;
        // and that body is one the env-wide list serves under the name. Which
        // package's body it is stays ADR-0048's ambiguous case (two packages
        // ship one name): it is the copy's, the last expansion of the name, as
        // the read naming no package selects (servedViewExpansion).
        describe('(h) a name two packages ship: the by-name read naming no package answers on both kernels, with the same body', () => {
            const ORDERS = [[OTHER, COPYING], [COPYING, OTHER]] as const;
            for (const m of MEMBERS) {
                for (const owner of [OTHER, undefined] as const) {
                    for (const order of ORDERS) {
                        const ownership = owner ? 'another package owns the object' : 'no code package owns the object';
                        it(`${m.member}; ${ownership}; ${order[0]} registered first`, async () => {
                            const [name] = loaderNames(m.body('x', true, SLUG));
                            const answers: unknown[] = [];
                            for (const [kernel, environmentId] of KERNELS) {
                                const shipped = order.map((pkg): [string, Record<string, unknown>] =>
                                    [pkg, { object: 'task', ...m.body(SHIPPED_TITLE(pkg), true, pkg === COPYING ? SLUG : OTHER_SLUG) }]);
                                const { protocol } = harness(shipped, environmentId, owner);
                                const placement = PLACEMENTS.find((q) => q.m === m && q.owner === owner && q.ships);
                                if (!placement) throw new Error(`no placement for ${ownership}, ${m.member}`);
                                await saveCopyOf(protocol, placement, false);
                                const item = (await protocol.getMetaItem({ type: 'view', name })).item;
                                expect(item, `${kernel}: the read naming no package answers ${name}`).toBeTruthy();
                                const envWide: any = await protocol.getMetaItems({ type: 'view' });
                                const listed = (envWide.items as any[]).filter((v) => v?.name === name).map(titleOf);
                                expect(listed, `${kernel}: a body the env-wide list serves under ${name}`).toContain(titleOf(item));
                                answers.push(titleOf(item));
                            }
                            expect(answers[1], 'the unscoped kernel answers what the environment-scoped kernel answers').toBe(answers[0]);
                        });
                    }
                }
            }
        });

        // The body (h) pins is the copy's, and the read wears the envelope of
        // the package whose copy it serves: the copy's own `_packageId`, as the
        // env-wide list's slot of that body wears it, never the first-registered
        // package's. The read naming each package keeps its own body and its
        // own envelope. A stored row of the name bound to one package is served
        // the same way. A package-less copy names no package: its read wears
        // the envelope of a package whose list slot serves that same body.
        describe('(i) the by-name read naming no package wears the envelope of the package whose body it serves', () => {
            const ORDERS = [[OTHER, COPYING], [COPYING, OTHER]] as const;
            const envelopeOf = (v: any) => [titleOf(v), v?._packageId, v?._provenance];
            const shippedFor = (m: Member, order: readonly string[]) => order.map((pkg): [string, Record<string, unknown>] =>
                [pkg, { object: 'task', ...m.body(SHIPPED_TITLE(pkg), true, pkg === COPYING ? SLUG : OTHER_SLUG) }]);
            /** The env-wide list's [title, package, provenance] for every item it serves under `name`. */
            async function listedEnvelopes(protocol: any, name: string): Promise<unknown[][]> {
                const envWide: any = await protocol.getMetaItems({ type: 'view' });
                return (envWide.items as any[]).filter((v) => v?.name === name).map(envelopeOf);
            }

            /**
             * One store the read naming no package serves COPYING's body from, written on a fresh harness of one
             * kernel. `named`: the reads naming each package are pinned on it too (the copies of a container,
             * the measured case).
             */
            interface Cell {
                readonly label: string;
                readonly named: boolean;
                readonly setUp: (environmentId: string | undefined) => Promise<{ protocol: any; name: string }>;
            }
            const KEYED = MEMBERS.find((m) => m.member === 'a keyed member');
            if (!KEYED) throw new Error('no keyed member');
            const CELLS: readonly Cell[] = [
                ...MEMBERS.flatMap((m) => ([OTHER, undefined] as const).flatMap((owner) => ORDERS.map((order): Cell => {
                    const ownership = owner ? 'another package owns the object' : 'no code package owns the object';
                    const placement = PLACEMENTS.find((q) => q.m === m && q.owner === owner && q.ships);
                    if (!placement) throw new Error(`no placement for ${ownership}, ${m.member}`);
                    return {
                        label: `${m.member}; ${ownership}; ${order[0]} registered first; ${COPYING} stores a copy of the container`,
                        named: true,
                        setUp: async (environmentId) => {
                            const { protocol } = harness(shippedFor(m, order), environmentId, owner);
                            await saveCopyOf(protocol, placement, false);
                            return { protocol, name: loaderNames(m.body('x', true, SLUG))[0] };
                        },
                    };
                }))),
                ...ORDERS.map((order): Cell => ({
                    label: `${KEYED.member}; ${order[0]} registered first; a stored row of the name, bound to ${COPYING}`,
                    named: false,
                    setUp: async (environmentId) => {
                        const [name] = loaderNames(KEYED.body('x', true, SLUG));
                        const { protocol } = harness(shippedFor(KEYED, order), environmentId);
                        expect((await protocol.saveMetaItem({
                            type: 'view', name, packageId: COPYING,
                            item: { name, label: COPY_TITLE, object: 'task', viewKind: 'form', config: { title: COPY_TITLE } },
                        })).success).toBe(true);
                        return { protocol, name };
                    },
                })),
            ];

            for (const cell of CELLS) {
                it(`(a) ${cell.label}: the read naming no package serves that body under ${COPYING}'s envelope, on both kernels`, async () => {
                    for (const [kernel, environmentId] of KERNELS) {
                        const { protocol, name } = await cell.setUp(environmentId);
                        const read = await protocol.getMetaItem({ type: 'view', name });
                        expect(envelopeOf(read.item), `${kernel}: the item`).toEqual([COPY_TITLE, COPYING, 'package']);
                        expect(read.packageId, `${kernel}: the envelope the read reports`).toBe(COPYING);
                    }
                });

                if (cell.named) it(`(b) ${cell.label}: the read naming each package keeps its own body and its own envelope, on both kernels`, async () => {
                    for (const [kernel, environmentId] of KERNELS) {
                        const { protocol, name } = await cell.setUp(environmentId);
                        for (const pkg of [OTHER, COPYING]) {
                            const named = await protocol.getMetaItem({ type: 'view', name, packageId: pkg });
                            const own = pkg === COPYING ? COPY_TITLE : SHIPPED_TITLE(pkg);
                            expect(envelopeOf(named.item), `${kernel}: the read naming ${pkg}`).toEqual([own, pkg, 'package']);
                            expect(named.packageId, `${kernel}: the envelope the read naming ${pkg} reports`).toBe(pkg);
                        }
                    }
                });

                it(`(c) ${cell.label}: the env-wide list wears the same envelope for the body the read naming no package serves, on both kernels`, async () => {
                    for (const [kernel, environmentId] of KERNELS) {
                        const { protocol, name } = await cell.setUp(environmentId);
                        const read = await protocol.getMetaItem({ type: 'view', name });
                        expect(await listedEnvelopes(protocol, name), `${kernel}: the list's envelope of that body`)
                            .toContainEqual(envelopeOf(read.item));
                    }
                });
            }

            for (const order of ORDERS) {
                it(`control: a package-less copy stands in for both packages; ${order[0]} registered first: the read wears a package whose list slot serves it`, async () => {
                    const [name] = loaderNames(KEYED.body('x', true, SLUG));
                    for (const [kernel, environmentId] of KERNELS) {
                        const { protocol } = harness(shippedFor(KEYED, order), environmentId);
                        expect((await protocol.saveMetaItem({
                            type: 'view', name: 'task', item: { name: 'task', object: 'task', ...KEYED.body('Intake (env-wide copy)', true, SLUG) },
                        })).success).toBe(true);

                        const read = await protocol.getMetaItem({ type: 'view', name });
                        expect(titleOf(read.item), `${kernel}: the read naming no package`).toBe('Intake (env-wide copy)');
                        const listed = await listedEnvelopes(protocol, name);
                        expect(listed.map(([, pkg]) => pkg).sort(), `${kernel}: the list serves the copy in both packages' slots`).toEqual([OTHER, COPYING]);
                        expect(listed, `${kernel}: the env-wide list wears the same envelope for the same body`).toContainEqual(envelopeOf(read.item));
                    }
                });
            }
        });

        // [#22057] A stored row of a view item name two packages ship, bound to
        // one of them. The hydration used to register it under the bare name,
        // which the registry answers ahead of either package's own entry, so
        // the by-name read naming the OTHER package found no row of its own,
        // expanded nothing, and served this row's body under that package's
        // envelope, while the list's slot for that package served its own item.
        // A cold boot hydrates the stored rows through the same door on either
        // kernel. Such a row is not registered: the reads answer it from its
        // row, for its own package and for a read naming none, on every kernel.
        // ⛔ View only: a row of any other type keeps the bare entry (#4624),
        // pinned as the control (e) below.
        describe('(j) a stored row bound to one package, of a name another package ships: the read naming each package answers its own item', () => {
            const ORDERS = [[OTHER, COPYING], [COPYING, OTHER]] as const;
            const KEYED_MEMBER = MEMBERS.find((m) => m.member === 'a keyed member');
            if (!KEYED_MEMBER) throw new Error('no keyed member');
            const [SHARED] = loaderNames(KEYED_MEMBER.body('x', true, SLUG));
            const ROW_TITLE = `Intake (${COPYING} row)`;
            const envelopeOf = (v: any) => [titleOf(v), v?._packageId, v?._provenance];
            const shippedBy = (packages: readonly string[]) => packages.map((pkg): [string, Record<string, unknown>] =>
                [pkg, { object: 'task', ...KEYED_MEMBER.body(SHIPPED_TITLE(pkg), true, pkg === COPYING ? SLUG : OTHER_SLUG) }]);
            const rowOf = (name: string, title: string) => ({ name, label: title, object: 'task', viewKind: 'form', config: { title } });
            async function saveRow(protocol: any, name: string, packageId: string | undefined, title: string) {
                expect((await protocol.saveMetaItem({
                    type: 'view', name, item: rowOf(name, title), ...(packageId ? { packageId } : {}),
                })).success).toBe(true);
            }
            /** A cold boot over the stored rows: a fresh registry of the shipped items, then the boot's hydration. */
            async function bootOver(
                rows: Map<string, Row>,
                shipped: Array<[string, Record<string, unknown>]>,
                environmentId: string | undefined,
            ): Promise<ReturnType<typeof harness>> {
                const booted = harness(shipped, environmentId);
                for (const [key, row] of rows) booted.rows.set(key, row);
                expect((await booted.protocol.loadMetaFromDb()).errors, 'the boot hydrates every stored row').toBe(0);
                return booted;
            }
            const STARTS = [['saved on the running kernel', false], ['after a cold boot over the stored row', true]] as const;

            for (const [kernel, environmentId] of KERNELS) {
                for (const order of ORDERS) {
                    for (const [start, boot] of STARTS) {
                        const where = `${kernel}; ${order[0]} registered first; ${start}`;
                        const setUp = async () => {
                            const saved = harness(shippedBy(order), environmentId);
                            await saveRow(saved.protocol, SHARED, COPYING, ROW_TITLE);
                            return boot ? bootOver(saved.rows, shippedBy(order), environmentId) : saved;
                        };

                        it(`(a) ${where}: the read naming ${OTHER} serves ${OTHER}'s own item under ${OTHER}'s envelope`, async () => {
                            const { protocol, registry } = await setUp();
                            const read = await protocol.getMetaItem({ type: 'view', name: SHARED, packageId: OTHER });
                            expect(envelopeOf(read.item), `the read naming ${OTHER}`).toEqual([SHIPPED_TITLE(OTHER), OTHER, 'package']);
                            expect(read.packageId, 'the envelope the read reports').toBe(OTHER);
                            expect(await slotTitles(protocol, SHARED, OTHER), `${OTHER}'s slot in the env-wide list`).toEqual([SHIPPED_TITLE(OTHER)]);
                            // ADR-0048 §3.3: a registry read that carries its package id never mis-resolves.
                            expect(titleOf(registry.getItem('view', SHARED, OTHER)), `the registry read naming ${OTHER}`).toBe(SHIPPED_TITLE(OTHER));
                        });

                        it(`(b) ${where}: the read naming ${COPYING}, the read naming no package and the list scoped to ${COPYING} serve the row`, async () => {
                            const { protocol } = await setUp();
                            for (const packageId of [COPYING, undefined]) {
                                const named = packageId ?? 'no package';
                                const read = await protocol.getMetaItem({ type: 'view', name: SHARED, ...(packageId ? { packageId } : {}) });
                                expect(envelopeOf(read.item), `the read naming ${named}`).toEqual([ROW_TITLE, COPYING, 'package']);
                                expect(read.packageId, `the envelope the read naming ${named} reports`).toBe(COPYING);
                            }
                            const scoped: any = await protocol.getMetaItems({ type: 'view', packageId: COPYING });
                            expect((scoped.items as any[]).filter((v) => v?.name === SHARED).map(envelopeOf), `the list scoped to ${COPYING}`)
                                .toEqual([[ROW_TITLE, COPYING, 'package']]);
                            expect(await slotTitles(protocol, SHARED, COPYING), `${COPYING}'s slot in the env-wide list`).toEqual([ROW_TITLE]);
                        });
                    }
                }
            }

            // What stays registered under the bare name: a package-less row (the
            // overlay of every package's item of the name, ADR-0005, standing in
            // for each package, ADR-0048), and a row bound to a package of a name
            // only that package ships, or no package ships. The unscoped kernel
            // registers on save; a cold boot registers on either kernel.
            const STAYS = [
                { row: 'a package-less row of a name one package ships', shipped: [OTHER], bound: undefined, name: SHARED, reads: [OTHER, undefined] },
                { row: 'a package-less row of a name two packages ship', shipped: [OTHER, COPYING], bound: undefined, name: SHARED, reads: [OTHER, COPYING, undefined] },
                { row: `a row bound to ${OTHER}, the one package that ships the name`, shipped: [OTHER], bound: OTHER, name: SHARED, reads: [OTHER, undefined] },
                { row: `a row bound to ${COPYING}, of a name no package ships`, shipped: [OTHER], bound: COPYING, name: 'task.own_form', reads: [COPYING, undefined] },
            ] as const;
            for (const [kernel, environmentId] of KERNELS) {
                for (const [start, boot] of STARTS) {
                    for (const stays of STAYS) {
                        it(`(c) ${kernel}; ${start}; ${stays.row}: served from the row, and registered under the bare name as before`, async () => {
                            const saved = harness(shippedBy(stays.shipped), environmentId);
                            await saveRow(saved.protocol, stays.name, stays.bound, ROW_TITLE);
                            const { protocol, registry } = boot ? await bootOver(saved.rows, shippedBy(stays.shipped), environmentId) : saved;
                            for (const packageId of stays.reads) {
                                const read = await protocol.getMetaItem({ type: 'view', name: stays.name, ...(packageId ? { packageId } : {}) });
                                expect(titleOf(read.item), `the read naming ${packageId ?? 'no package'}`).toBe(ROW_TITLE);
                            }
                            const registers = environmentId === undefined || boot;
                            expect(titleOf(registry.getItem('view', stays.name)) === ROW_TITLE, 'the bare entry holds the row').toBe(registers);
                        });
                    }
                }
            }

            // The delete's heal ({@link restoreArtifactRegistryView}): with no
            // bare entry to drop, it re-registers the metadata service's answer
            // for the name, read naming no package. Where that is one package's
            // body under a name another package ships, it is not registered
            // either. The service here answers that read alone, so the registry
            // is the only thing the read naming the other package can reach.
            for (const order of ORDERS) {
                it(`(d) an unscoped kernel; ${order[0]} registered first: after the row is deleted, the heal registers no package's body under the name`, async () => {
                    const service = {
                        get: async (type: string, name: string, packageId?: string) => (type === 'view' && name === SHARED && packageId === undefined
                            ? { ...rowOf(SHARED, SHIPPED_TITLE(COPYING)), _packageId: COPYING, _provenance: 'package' }
                            : undefined),
                    };
                    const { protocol, registry } = harness(shippedBy(order), undefined, undefined, service);
                    await saveRow(protocol, SHARED, COPYING, ROW_TITLE);
                    expect((await protocol.deleteMetaItem({ type: 'view', name: SHARED })).success).toBe(true);

                    expect(titleOf(registry.getItem('view', SHARED, OTHER)), `the registry read naming ${OTHER}`).toBe(SHIPPED_TITLE(OTHER));
                    const read = await protocol.getMetaItem({ type: 'view', name: SHARED, packageId: OTHER });
                    expect(envelopeOf(read.item), `the read naming ${OTHER}`).toEqual([SHIPPED_TITLE(OTHER), OTHER, 'package']);
                });
            }

            /**
             * A registry double for any type, held as `SchemaRegistry` holds it:
             * each package's entry under `<package>:<name>`, a hydrated row under
             * the bare name, `getItem` bare slot first, and `getArtifactItem`'s
             * package-scoped code-artifact lookup.
             */
            function typedRegistry() {
                const byType = new Map<string, Map<string, Record<string, any>>>();
                const of = (type: string) => byType.get(type) ?? byType.set(type, new Map()).get(type)!;
                const composite = (type: string, name: string) => [...of(type)].filter(([key]) => key.endsWith(`:${name}`)).map(([, it]) => it);
                return {
                    registerItem: (type: string, item: Record<string, any>, _keyField?: string, packageId?: string) => {
                        if (packageId) {
                            if (item._packageId === undefined) item._packageId = packageId;
                            if (item._provenance === undefined) item._provenance = 'package';
                        }
                        of(type).set(packageId ? `${packageId}:${String(item.name)}` : String(item.name), item);
                    },
                    bare: (type: string, name: string) => of(type).get(name),
                    listItems: (type: string, packageId?: string) => [...of(type).values()].filter((it) => !packageId || it._packageId === packageId),
                    getItem: (type: string, name: string, packageId?: string) => of(type).get(name)
                        ?? (packageId ? of(type).get(`${packageId}:${name}`) : undefined) ?? composite(type, name)[0],
                    getArtifactItem: (type: string, name: string, packageId?: string) => {
                        const shippedAs = composite(type, name).filter((it) => isCodeArtifactBody(it));
                        return (packageId ? shippedAs.find((it) => it._packageId === packageId) : undefined) ?? shippedAs[0];
                    },
                    getObject: () => undefined,
                    registerObject: () => {},
                    getPackage: installedPackage,
                    isPackageDisabled: () => false,
                    isObjectPackageDisabled: () => false,
                    applyNavContributions: (app: unknown) => app,
                };
            }

            // ⛔ View only. A row of any other type, bound to one package, of a
            // name two packages ship, holds the bare entry with its own body and
            // its own package's envelope, as #4624 rules (ADR-0048; `objectql`'s
            // `protocol-boot-hydration-scoped.test.ts`), through either hydration.
            for (const order of ORDERS) {
                it(`(e) control, an unscoped kernel; ${order[0]} registered first: a page row bound to ${COPYING}, of a name both ship, holds the bare entry with its own body and envelope`, async () => {
                    for (const hydration of ['the cold boot', 'the list read'] as const) {
                        const { engine, rows } = makeStubEngine();
                        const registry = typedRegistry();
                        for (const pkg of order) registry.registerItem('page', { name: 'home', label: `Home (shipped by ${pkg})` }, 'name', pkg);
                        engine.registry = registry;
                        rows.set(`page|home|__env__|active|${COPYING}`, {
                            id: 'r_page_home', type: 'page', name: 'home', package_id: COPYING, state: 'active',
                            metadata: JSON.stringify({ name: 'home', label: ROW_TITLE }),
                        });
                        const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), undefined) as any;
                        if (hydration === 'the cold boot') expect((await protocol.loadMetaFromDb()).errors, 'the boot hydrates the row').toBe(0);
                        else await protocol.getMetaItems({ type: 'page' });
                        const bare = registry.bare('page', 'home');
                        expect([bare?.label, bare?._packageId, bare?._provenance], `${hydration}: the bare entry`).toEqual([ROW_TITLE, COPYING, 'package']);
                    }
                });
            }
        });
    });
});
