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
    // [#38174] Each create names an installed writable package (ADR-0070 D1).

    it('control — an environment-wide view save succeeds and stores no organization_id', async () => {
        const { protocol, rows } = makeProtocol([], 'env_prod');
        expect((await protocol.saveMetaItem({ type: 'view', name: 'org_grid', item: VIEW, packageId: 'app.demo' })).success).toBe(true);
        expect(orgRows(rows)).toEqual([{ type: 'view', name: 'org_grid', org: false, state: 'active' }]);
    });

    it('control — an environment-wide object save succeeds', async () => {
        const { protocol, rows } = makeProtocol([], 'env_prod');
        expect((await protocol.saveMetaItem({ type: 'object', name: 'org_widget', item: OBJECT, packageId: 'app.demo' })).success).toBe(true);
        expect(orgRows(rows)).toEqual([{ type: 'object', name: 'org_widget', org: false, state: 'active' }]);
    });

    it('control — an environment-wide brand-new flow saves (the runtime-create tier is intact)', async () => {
        const { protocol, rows } = makeProtocol([], 'env_prod');
        expect((await protocol.saveMetaItem({ type: 'flow', name: 'org_sweep', item: FLOW, packageId: 'app.demo' })).success).toBe(true);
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
    // [#38174] a create names an installed writable package (ADR-0070 D1).
    const PUBLISH_PKG = 'app.demo';
    const judged = { ...VIEW, label: 'Org grid (judged)' };
    const later = { ...VIEW, label: 'Org grid (saved after the gate read)' };

    /** A draft save that lands after the gate's read and before the promotion's read. */
    function saveBeforePromotion(protocol: any, body: unknown) {
        const repo = protocol.getOverlayRepo(null);
        const promote = repo.promoteDraft.bind(repo);
        repo.promoteDraft = async (...args: unknown[]) => {
            expect((await protocol.saveMetaItem({ type: 'view', name: VIEW.name, item: body, mode: 'draft', packageId: PUBLISH_PKG })).success)
                .toBe(true);
            return promote(...args);
        };
    }

    const labelsIn = (rows: Map<string, Row>, state: string) => Array.from(rows.values())
        .filter((r) => r.type === 'view' && r.name === VIEW.name && r.state === state)
        .map((r) => (typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata).label);

    it('a draft saved after the gate read is not promoted, and the conflict answers', async () => {
        const { protocol, rows } = makeProtocol();
        expect((await protocol.saveMetaItem({ type: 'view', name: VIEW.name, item: judged, mode: 'draft', packageId: PUBLISH_PKG })).success)
            .toBe(true);
        saveBeforePromotion(protocol, later);

        await expect(protocol.publishMetaItem({ type: 'view', name: VIEW.name, packageId: PUBLISH_PKG }))
            .rejects.toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(labelsIn(rows, 'active')).toEqual([]);
        expect(labelsIn(rows, 'draft')).toEqual([later.label]);
    });

    it('a draft saved where the gate judged none is not promoted, and the conflict answers', async () => {
        const { protocol, rows } = makeProtocol();
        saveBeforePromotion(protocol, later);

        await expect(protocol.publishMetaItem({ type: 'view', name: VIEW.name, packageId: PUBLISH_PKG }))
            .rejects.toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(labelsIn(rows, 'active')).toEqual([]);
        expect(labelsIn(rows, 'draft')).toEqual([later.label]);
    });

    it('control: with no save in between, the judged draft is promoted and its draft row drained', async () => {
        const { protocol, rows } = makeProtocol();
        expect((await protocol.saveMetaItem({ type: 'view', name: VIEW.name, item: judged, mode: 'draft', packageId: PUBLISH_PKG })).success)
            .toBe(true);

        expect((await protocol.publishMetaItem({ type: 'view', name: VIEW.name, packageId: PUBLISH_PKG })).success).toBe(true);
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

// Each package's copy of a view container, from protocol 19 (ADR-0159 D7).
// Before 19 two packages shipped the container `task`, the source registrars
// registered its form `task.intake_form` once per package, and an env-wide
// copy of the container stored for one package (or package-less) wrote that
// package's slot of each name it expanded. From 19 a package ships the form as
// a `form` item named `OBJECT.KEY` and a `view` holds lists only, so:
//  - a copy of the container that holds a form is refused at the view door
//    (422, the `forms:` prescription, no row), and a package-bound `form` save
//    of a name the package ships is refused by the managed seal (403, no row);
//  - such a copy exists on 19 only as the row a release before 19 stored, so
//    every pin below stands on that seeded row;
//  - the anonymous doors judge the 19 composition (`doorsServeAt`): the
//    candidates are the `form` items, and a stored copy's withdrawal, read raw
//    with the stored forms (`getViewItemsWithStoredForms`), closes the form of
//    its expanded name in every package. A stored copy opens nothing.
describe('each package\'s copy of a view container expands into its own package\'s slot', () => {
    const NAME = 'task.intake_form';
    const SLUG = 'shared-intake';
    const sharing = (allowAnonymous: boolean) => ({ enabled: true, allowAnonymous, publicLink: `/forms/${SLUG}` });
    // Each body of the form is told apart by its title.
    const container = (allowAnonymous: boolean, title = 'Intake') => ({
        name: 'task', object: 'task', formViews: { intake_form: { title, sharing: sharing(allowAnonymous) } },
    });
    /** A flat `viewKind: 'form'` row of the form's own name, as a release before 19 stored it. */
    const formView = (allowAnonymous: boolean, title: string) => ({
        name: NAME, label: title, object: 'task', viewKind: 'form', config: { title, sharing: sharing(allowAnonymous) },
    });
    const titleOf = (v: any): unknown => v?.config?.title ?? v?.config?.label ?? v?.title;

    /**
     * What a package ships for a container body on protocol 19: the container
     * with its lists (`views:`), and each form member as the `form` item of
     * the name the loaders served it under (`forms:`).
     */
    const shippedItems = (body: Record<string, unknown>) => {
        const { form: _form, formViews: _formViews, ...lists } = body;
        const forms = expandViewContainer('task', body)
            .filter((vi) => vi.viewKind === 'form')
            .map((vi: any) => ({ name: String(vi.name), object: 'task', ...(vi.config ?? {}) }));
        const views = expandViewContainer('task', lists).map((vi) => ({ ...(vi as any) }));
        return { container: { ...lists, name: 'task' }, views, forms };
    };

    /**
     * The registry where these pins turn on it, held as the real
     * `SchemaRegistry` holds it, per type: each package's entries under
     * `<package>:<name>`, a row an unscoped kernel hydrates under the bare
     * name, `getItem` bare slot first, and `getArtifactItem`'s package-scoped
     * code-artifact lookup. `owner` is the code package that owns the object.
     */
    function packagesRegistry(shipped: Array<[string, Record<string, unknown>]>, owner?: string) {
        const byType = new Map<string, Map<string, Record<string, any>>>();
        const of = (type: string) => byType.get(type) ?? byType.set(type, new Map()).get(type)!;
        const register = (type: string, item: Record<string, any>, packageId?: string) => {
            if (packageId) {
                if (item._packageId === undefined) item._packageId = packageId;
                if (item._provenance === undefined) item._provenance = 'package';
            }
            of(type).set(packageId ? `${packageId}:${String(item.name)}` : String(item.name), item);
        };
        for (const [packageId, body] of shipped) {
            const items = shippedItems(body);
            register('view', { ...items.container }, packageId);
            for (const vi of items.views) register('view', vi, packageId);
            for (const form of items.forms) register('form', form, packageId);
        }
        const composite = (type: string, name: string) => [...of(type)].filter(([key]) => key.endsWith(`:${name}`)).map(([, it]) => it);
        const typed = (type: string) => type === 'view' || type === 'form';
        return {
            registerItem: (type: string, item: Record<string, any>, _keyField?: string, packageId?: string) => {
                if (typed(type)) register(type, item, packageId);
            },
            listItems: (type: string, packageId?: string) => (typed(type)
                ? [...of(type).values()].filter((it) => !packageId || it._packageId === packageId)
                // [#26708] The `task` object, owned by `owner` when a code package owns it.
                : type === 'object' ? [taskObject(owner)] : []),
            getItem: (type: string, name: string, packageId?: string) => (!typed(type)
                ? undefined
                : of(type).get(name) ?? (packageId ? of(type).get(`${packageId}:${name}`) : undefined) ?? composite(type, name)[0]),
            getArtifactItem: (type: string, name: string, packageId?: string) => {
                if (!typed(type)) return undefined;
                const shippedAs = composite(type, name).filter((it) => isCodeArtifactBody(it));
                return (packageId ? shippedAs.find((it) => it._packageId === packageId) : undefined) ?? shippedAs[0];
            },
            getPackagedObjectOwner: (name: string) => (owner && name === 'task' ? { packageId: owner, ownership: 'own' } : undefined),
            // [#22057] The delete's heal, as `SchemaRegistry` holds it.
            removeRuntimeShadow: (type: string, name: string) => {
                if (!typed(type) || !of(type).has(name)) return false;
                if (!composite(type, name).some((it) => it._packageId && it._packageId !== 'sys_metadata')) return false;
                of(type).delete(name);
                return true;
            },
            removeOverlayEntry: (type: string, name: string) => {
                if (!typed(type) || !of(type).has(name) || isCodeArtifactBody(of(type).get(name))) return false;
                of(type).delete(name);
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
    type Harness = ReturnType<typeof harness>;

    /** A row as a release before 19 stored it, written straight to the store. */
    function seedStored(h: Harness, type: string, name: string, packageId: string | undefined, body: Record<string, unknown>) {
        h.rows.set(`${type}|${name}|active|${packageId ?? '__nopkg__'}`, {
            id: `r_stored_${h.rows.size + 1}`, type, name, package_id: packageId ?? null,
            state: 'active', metadata: JSON.stringify(body),
        });
    }

    /** [ADR-0159 D7] The view door refuses a body that holds a form: 422, the `forms:` prescription, no row. */
    async function expectViewSaveRefused(h: Harness, name: string, body: Record<string, unknown>, packageId: string | undefined) {
        const before = JSON.stringify([...h.rows.keys()]);
        const error = await h.protocol.saveMetaItem({
            type: 'view', name, item: body, ...(packageId ? { packageId } : {}),
        }).then(() => null, (e: any) => e);
        expect({ code: error?.code, status: error?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(String(error?.message)).toContain('was removed in @objectstack/spec 19.0.0 (ADR-0159 D7)');
        expect(JSON.stringify([...h.rows.keys()]), 'a refused save stores nothing').toBe(before);
    }

    /** The managed seal: a package-bound `form` save of a name the package ships is refused 403, no row. */
    async function expectFormCopySealed(h: Harness, name: string, packageId: string, body: Record<string, unknown>) {
        const before = JSON.stringify([...h.rows.keys()]);
        const error = await h.protocol.saveMetaItem({
            type: 'form', name, packageId, item: { name, object: 'task', ...body },
        }).then(() => null, (e: any) => e);
        expect({ code: error?.code, status: error?.status }).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
        expect(JSON.stringify([...h.rows.keys()]), 'a sealed save stores nothing').toBe(before);
    }

    /**
     * An env-wide copy of the container for `packageId` (package-less when
     * undefined): the view door refuses it, the package's `form` copy of the
     * name is sealed where the package ships it, and the copy stands as the
     * row a release before 19 stored.
     */
    async function storedCopy(h: Harness, packageId: string | undefined, allowAnonymous: boolean, title: string, ships = true) {
        const body = container(allowAnonymous, title);
        await expectViewSaveRefused(h, 'task', body, packageId);
        if (packageId && ships) await expectFormCopySealed(h, NAME, packageId, { title, sharing: sharing(allowAnonymous) });
        seedStored(h, 'view', 'task', packageId, body);
    }

    /** Each body of the form in the layer the doors read for withdrawals, raw: [package, allowAnonymous, title]. */
    async function storedBodies(protocol: any): Promise<Array<[unknown, unknown, unknown]>> {
        const raw: any = await protocol.getViewItemsWithStoredForms({});
        return (raw.items as any[]).filter((v) => v?.name === NAME)
            .map((v): [unknown, unknown, unknown] => [v._packageId ?? null, v.config?.sharing?.allowAnonymous, v.config?.title])
            .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    }
    /** Each package's `form` item of the name, per-package: [package, allowAnonymous, title]. */
    async function formBodies(protocol: any, name = NAME): Promise<Array<[unknown, unknown, unknown]>> {
        const layer: any = await protocol.getMetaItemsPerPackage({ type: 'form' });
        return (layer.items as any[]).filter((f) => f?.name === name)
            .map((f): [unknown, unknown, unknown] => [f._packageId ?? null, f.sharing?.allowAnonymous, titleOf(f)])
            .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    }
    /** The view doors serve no form: the served list and the by-name read answer nothing of `name`. */
    async function expectNoViewOf(protocol: any, name: string, packageId?: string) {
        const served: any = await protocol.getMetaItems({ type: 'view' });
        expect((served.items as any[]).filter((v) => v?.name === name), `${name}: no view in the served list`).toEqual([]);
        const read = await protocol.getMetaItem({ type: 'view', name, ...(packageId ? { packageId } : {}) });
        expect(read?.item, `${name}: no view by name`).toBeUndefined();
    }
    const doorsServe = (protocol: any) => doorsServeAt(protocol, SLUG);

    describe('(a) one package\'s env-wide copy is saved with the form open, and another package ships it withdrawn', () => {
        for (const [kernel, environmentId] of KERNELS) {
            for (const owner of [undefined, 'pkg_a'] as const) {
                const where = `${kernel}, ${owner ? 'the copy\'s package owns the object' : 'no code package owns the object'}`;
                it(`${where}: the layer holds the shipped withdrawal beside the stored copy, and the doors serve no copy`, async () => {
                    const h = harness([['pkg_a', container(true)], ['pkg_b', container(false)]], environmentId, owner);
                    await storedCopy(h, 'pkg_a', true, 'Intake (pkg_a copy)');

                    expect(await formBodies(h.protocol)).toEqual([['pkg_a', true, 'Intake'], ['pkg_b', false, 'Intake']]);
                    expect(await storedBodies(h.protocol)).toContainEqual(['pkg_a', true, 'Intake (pkg_a copy)']);
                    expect(await doorsServe(h.protocol)).toEqual([]);
                });
            }
        }

        it('control: with no package withdrawing the form, the doors serve the shipped form, and the stored copy closes nothing', async () => {
            const h = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], 'env_prod');
            await storedCopy(h, 'pkg_a', true, 'Intake (pkg_a copy)');
            const served = await doorsServe(h.protocol);
            expect(served.length).toBeGreaterThan(0);
            expect(served.map(titleOf), 'the doors serve a shipped form, never the stored copy').not.toContain('Intake (pkg_a copy)');
        });
    });

    describe('(b) the same, with the withdrawal saved in the other package\'s own env-wide copy', () => {
        for (const [kernel, environmentId] of KERNELS) {
            for (const order of [['pkg_a', 'pkg_b'], ['pkg_b', 'pkg_a']] as const) {
                it(`${kernel}, ${order[0]}'s copy stored first: each stored copy is read in its own package's slot, and the doors serve no copy`, async () => {
                    const h = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                    for (const pkg of order) await storedCopy(h, pkg, pkg === 'pkg_a', `Intake (${pkg} copy)`);

                    expect(await storedBodies(h.protocol)).toEqual([
                        ['pkg_a', true, 'Intake (pkg_a copy)'],
                        ['pkg_b', false, 'Intake (pkg_b copy)'],
                    ]);
                    expect(await formBodies(h.protocol), 'the shipped forms are untouched').toEqual([['pkg_a', true, 'Intake'], ['pkg_b', true, 'Intake']]);
                    expect(await doorsServe(h.protocol)).toEqual([]);
                });
            }
        }
    });

    describe('(c) a package-less env-wide copy stands in for every package with no copy of its own', () => {
        for (const [kernel, environmentId] of KERNELS) {
            // [ADR-0159 D7] Before 19 the administrator's open package-less copy
            // replaced pkg_b's shipped withdrawal and opened the form. The
            // withdrawal is now pkg_b's shipped `form` item, which no stored
            // copy replaces: a stored copy opens nothing.
            it(`${kernel}: the package-less copy is read in each package's slot, and a stored copy opens nothing: pkg_b's shipped withdrawal keeps the doors closed`, async () => {
                const h = harness([['pkg_a', container(true)], ['pkg_b', container(false)]], environmentId);
                await storedCopy(h, undefined, true, 'Intake (env-wide copy)');

                expect((await storedBodies(h.protocol)).map(([, open, title]) => [open, title]))
                    .toContainEqual([true, 'Intake (env-wide copy)']);
                expect(await formBodies(h.protocol)).toEqual([['pkg_a', true, 'Intake'], ['pkg_b', false, 'Intake']]);
                expect(await doorsServe(h.protocol)).toEqual([]);
            });

            for (const order of [[undefined, 'pkg_b'], ['pkg_b', undefined]] as const) {
                it(`${kernel}, ${order[0] ?? 'the package-less'} copy stored first: a package's own stored copy is read in that package's slot, and its withdrawal closes the doors`, async () => {
                    const h = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                    for (const pkg of order) {
                        await storedCopy(h, pkg, pkg === undefined, pkg ? `Intake (${pkg} copy)` : 'Intake (env-wide copy)');
                    }

                    expect(await storedBodies(h.protocol)).toContainEqual(['pkg_b', false, 'Intake (pkg_b copy)']);
                    expect(await doorsServe(h.protocol)).toEqual([]);
                });
            }
        }
    });

    describe('(d) the list\'s slot for a package and the by-name read naming that package serve the same item', () => {
        const projection = (f: any) => (f ? { name: f.name, title: titleOf(f), sharing: f.sharing, _packageId: f._packageId } : f);

        /**
         * [ADR-0159 D6 rule 11, D7] For each package whose address of the name
         * a stored copy holds: the stored row replaces the package's shipped
         * form and the projection serves no content, so the by-name read
         * naming the package and the list scoped to it agree on serving
         * nothing. The per-package layer the doors judge withdrawals over
         * still holds the shipped body. The `view` doors serve no form.
         */
        async function expectAgreement(protocol: any) {
            const layer: any = await protocol.getMetaItemsPerPackage({ type: 'form' });
            for (const pkg of ['pkg_a', 'pkg_b']) {
                const slot = (layer.items as any[]).filter((f) => f?.name === NAME && f._packageId === pkg);
                expect(slot.map(titleOf), `${pkg}: its one item in the per-package layer`).toEqual(['Intake']);
                const byName = (await protocol.getMetaItem({ type: 'form', name: NAME, packageId: pkg })).item;
                expect(projection(byName), `${pkg}: the by-name read naming the package serves nothing`).toBeUndefined();
                const scoped: any = await protocol.getMetaItems({ type: 'form', packageId: pkg });
                expect((scoped.items as any[]).filter((f) => f?.name === NAME).map(projection), `${pkg}: the list scoped to the package agrees`)
                    .toEqual([]);
                await expectNoViewOf(protocol, NAME, pkg);
            }
        }

        for (const [kernel, environmentId] of KERNELS) {
            it(`${kernel}: a name two packages' own stored copies expand`, async () => {
                const h = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                await storedCopy(h, 'pkg_a', true, 'Intake (pkg_a copy)');
                await storedCopy(h, 'pkg_b', false, 'Intake (pkg_b copy)');
                await expectAgreement(h.protocol);
            });

            it(`${kernel}: a name a stored package-less copy expands, standing in for each package`, async () => {
                const h = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                await storedCopy(h, undefined, true, 'Intake (env-wide copy)');
                await expectAgreement(h.protocol);
            });
        }
    });

    // A stored row under exactly the form's name is that name's own row
    // (ADR-0005), and the row of its own package's slot (ADR-0048). From 19
    // the view door refuses the flat form row; it stands as the row a release
    // before 19 stored, and its withdrawal and the copy's are both read.
    describe('(e) a stored row of the form\'s own name serves its own package\'s slot, and hides no other package\'s copy', () => {
        for (const [kernel, environmentId] of KERNELS) {
            it(`${kernel}: one package's stored row of the name and another package's stored withdrawing copy are both in the layer, and the doors serve no copy`, async () => {
                const h = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                await expectViewSaveRefused(h, NAME, formView(true, 'Intake (pkg_a row)'), 'pkg_a');
                seedStored(h, 'view', NAME, 'pkg_a', formView(true, 'Intake (pkg_a row)'));
                await storedCopy(h, 'pkg_b', false, 'Intake (pkg_b copy)');

                const stored = await storedBodies(h.protocol);
                expect(stored).toContainEqual(['pkg_a', true, 'Intake (pkg_a row)']);
                expect(stored).toContainEqual(['pkg_b', false, 'Intake (pkg_b copy)']);
                expect(await doorsServe(h.protocol)).toEqual([]);
                await expectNoViewOf(h.protocol, NAME, 'pkg_b');
            });

            it(`${kernel}, control: a stored package-less row of the name is read in the layer, and opens nothing over the stored withdrawing copy`, async () => {
                const h = harness([['pkg_a', container(true)], ['pkg_b', container(true)]], environmentId);
                await expectViewSaveRefused(h, NAME, formView(true, 'Intake (env-wide row)'), undefined);
                seedStored(h, 'view', NAME, undefined, formView(true, 'Intake (env-wide row)'));
                await storedCopy(h, 'pkg_b', false, 'Intake (pkg_b copy)');

                expect((await storedBodies(h.protocol)).map(([, open, title]) => [open, title])).toContainEqual([true, 'Intake (env-wide row)']);
                expect(await doorsServe(h.protocol)).toEqual([]);
                // [ADR-0159 D6 rule 11] pkg_b's stored copy holds pkg_b's address: its form read serves nothing.
                const byName = (await h.protocol.getMetaItem({ type: 'form', name: NAME, packageId: 'pkg_b' })).item;
                expect(byName, 'pkg_b\'s address, held by its stored copy').toBeUndefined();
            });
        }
    });

    // The family's closing enumeration, on protocol 19. Every placement a
    // package's stored copy can take is derived as a cross product: who owns
    // the object (the copying package, another package, none), whether the
    // copying package ships the container, and which member the copy changes
    // (the bare list, a keyed member, the default form). For each one, on
    // both kernels:
    //  - the bare list saves through the view door and is served under the
    //    name its placement gives it, in the copying package's slot of the
    //    env-wide list and on the by-name read naming that package;
    //  - a form member is refused by the view door and stands as the stored
    //    row: the view doors serve none of it, the raw read the doors judge
    //    withdrawals over reads it under the name its placement gives it, and
    //    every form the other package ships keeps that package's body on the
    //    `form` doors;
    //  - for a form, where the copying package ships the form of that name
    //    open, the withdrawal stored in the copy closes the anonymous doors,
    //    and the same copy stored open leaves them serving the shipped form.
    //    Where it ships none, a stored copy opens nothing, open or withdrawn.
    describe('(f) every placement a package\'s stored copy of a view container can take', () => {
        const COPYING = 'pkg_b';
        const OTHER = 'pkg_a';
        // The other package's own form is its own to serve: it gets a slug of
        // its own, so the doors' answer at SLUG is the copying package's alone.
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
         * The name the copy's member is served (a list) or read raw (a form)
         * under: the name the loaders gave the copying package where it ships
         * the container, the own-name arm on another package's object
         * otherwise, and `<object>.<key>` on an object of its own or of none.
         */
        const servedName = (p: Placement) => (p.owner === OTHER && !p.ships
            ? p.m.ownNameAs
            : loaderNames(p.m.body(COPY_TITLE, true, SLUG))[0]);
        const label = (p: Placement) => `${p.ownership}, ${p.shipping}, ${p.m.member}`;

        /**
         * The copying package's env-wide copy of the container. A list saves
         * through the view door. A form member is refused there, the
         * package's `form` copy of the name it ships is sealed, and the copy
         * stands as the row a release before 19 stored.
         */
        async function saveCopyOf(h: Harness, p: Placement, allowAnonymous: boolean) {
            const body = { name: 'task', object: 'task', ...p.m.body(COPY_TITLE, allowAnonymous, SLUG) };
            if (!p.m.isForm) {
                expect((await h.protocol.saveMetaItem({ type: 'view', name: 'task', packageId: COPYING, item: body })).success).toBe(true);
                return;
            }
            await expectViewSaveRefused(h, 'task', body, COPYING);
            if (p.ships) {
                const [name] = loaderNames(body);
                await expectFormCopySealed(h, name, COPYING, form(allowAnonymous, COPY_TITLE, SLUG));
            }
            seedStored(h, 'view', 'task', COPYING, body);
        }
        /** The titles a package's slot of `name` serves: the env-wide `view` list, or (a form) the per-package `form` layer. */
        async function slotTitles(protocol: any, name: string, pkg: string, type: 'view' | 'form' = 'view'): Promise<unknown[]> {
            const list: any = type === 'view'
                ? await protocol.getMetaItems({ type: 'view' })
                : await protocol.getMetaItemsPerPackage({ type: 'form' });
            return (list.items as any[]).filter((v) => v?.name === name && v._packageId === pkg).map(titleOf);
        }
        /** Every item through which a read serves the copy's body for the copying package. */
        async function itemsOfTheCopy(protocol: any, raw = false): Promise<any[]> {
            const list: any = raw ? await protocol.getViewItemsWithStoredForms({}) : await protocol.getMetaItems({ type: 'view' });
            return (list.items as any[]).filter((v) => v?._packageId === COPYING && titleOf(v) === COPY_TITLE);
        }
        async function byNameTitle(protocol: any, name: string, pkg: string | undefined, type: 'view' | 'form' = 'view'): Promise<unknown> {
            return titleOf((await protocol.getMetaItem({ type, name, ...(pkg ? { packageId: pkg } : {}) })).item);
        }

        it('the population is the cross product of the three dimensions, each placement once', () => {
            expect(PLACEMENTS).toHaveLength(OWNERS.length * SHIPPING.length * MEMBERS.length);
            expect(new Set(PLACEMENTS.map(label)).size).toBe(PLACEMENTS.length);
            // The three members, as the loaders placed them before 19: the bare list, a keyed member, the default form.
            expect(MEMBERS.map((m) => expandViewContainer('task', m.body('x', true, SLUG))
                .map((vi) => [vi.name, vi.viewKind, vi.isDefault === true])))
                .toEqual([[['task.default', 'list', true]], [['task.intake_form', 'form', false]], [['task.form', 'form', true]]]);
        });

        for (const [kernel, environmentId] of KERNELS) {
            for (const p of PLACEMENTS) {
                const read = p.m.isForm
                    ? `refused at the view door; stored, it is read raw as ${servedName(p)} in the copying package's slot, the view doors serve none of it`
                    : `served as ${servedName(p)} in the copying package's slot on both read doors`;
                it(`${kernel}; ${label(p)}: ${read}, writing no other package's name`, async () => {
                    const h = harness(shippedIn(p), environmentId, p.owner);
                    const { protocol } = h;
                    await saveCopyOf(h, p, false);
                    const name = servedName(p);

                    const copyItems = await itemsOfTheCopy(protocol, p.m.isForm);
                    // [ADR-0159 D6 rule 10, D7] Read raw, a form member of a copy on another
                    // package's object is also held under the name that package ships its form
                    // under, for the doors' withdrawal judgement alone (no view door serves it).
                    const alsoReadAs = p.m.isForm && p.owner === OTHER && !p.ships ? loaderNames(p.m.body(COPY_TITLE, true, SLUG)) : [];
                    expect(copyItems.map((v) => v.name), 'the names the copy is read under').toEqual([name, ...alsoReadAs]);
                    // The seat's answer on the own-name arm stands for every container on
                    // another package's object, a copy included: it declares no default.
                    const declaresDefault = expandViewContainer('task', p.m.body(COPY_TITLE, false, SLUG))[0]?.isDefault === true;
                    expect(copyItems.map((v) => v.isDefault === true), 'the default it declares')
                        .toEqual([p.owner !== OTHER && declaresDefault, ...alsoReadAs.map(() => false)]);
                    if (p.m.isForm) {
                        // [ADR-0159 D7] A view holds lists only: no view door serves the stored form member.
                        expect(await itemsOfTheCopy(protocol), 'the served view list holds none of the copy').toEqual([]);
                        await expectNoViewOf(protocol, name, COPYING);
                    } else {
                        expect(await slotTitles(protocol, name, COPYING), 'the copying package\'s slot').toEqual([COPY_TITLE]);
                        expect(await byNameTitle(protocol, name, COPYING), 'the by-name read naming the copying package').toBe(COPY_TITLE);
                    }

                    const otherNames = p.owner === OTHER ? loaderNames(shippedBy(p, OTHER)) : [];
                    const ownNames = p.ships ? loaderNames(shippedBy(p, COPYING)) : [];
                    expect(otherNames.includes(name) && !ownNames.includes(name), 'a name only another package ships').toBe(false);
                    const type = p.m.isForm ? 'form' : 'view';
                    for (const shipped of otherNames) {
                        expect(await slotTitles(protocol, shipped, OTHER, type), `${OTHER}'s slot of ${shipped}`).toEqual([SHIPPED_TITLE(OTHER)]);
                        expect(await byNameTitle(protocol, shipped, OTHER, type), `the by-name read of ${shipped} naming ${OTHER}`)
                            .toBe(SHIPPED_TITLE(OTHER));
                    }
                });

                if (p.m.isForm) {
                    // [ADR-0159 D6 rule 11] Where the copying package ships the form, the
                    // copy expands to that form's name (on another package's object too)
                    // and the stored row holds that address: withdrawn it closes the doors,
                    // and open it opens nothing.
                    const holdsShipped = p.ships;
                    const verdict = holdsShipped
                        ? (p.owner === OTHER
                            ? 'the withdrawal stored in the copy closes the anonymous doors, and stored open the copy opens nothing (it holds the shipped form\'s address)'
                            : 'the withdrawal stored in the copy keeps the doors closed, and stored open the copy opens nothing (it holds the shipped form\'s address)')
                        : 'the copying package ships no form there, and a stored copy opens nothing, open or withdrawn';
                    it(`${kernel}; ${label(p)}: ${verdict}`, async () => {
                        for (const allowAnonymous of [false, true]) {
                            const h = harness(shippedIn(p), environmentId, p.owner);
                            await saveCopyOf(h, p, allowAnonymous);
                            const served = await doorsServe(h.protocol);
                            if (!allowAnonymous) expect(served, 'withdrawn in the stored copy: the doors serve no copy').toEqual([]);
                            else expect(served, 'a stored copy opens nothing').toEqual([]);
                            // The stored copy is read where the doors judge withdrawals.
                            const raw = (await itemsOfTheCopy(h.protocol, true)).filter((v) => v.name === servedName(p));
                            expect(raw.map((v) => v.config?.sharing?.allowAnonymous), 'the stored copy, read raw').toEqual([allowAnonymous]);
                        }
                    });
                }
            }
        }

        /** A copy for `copying` of a container both packages ship (shipped open at SLUG): saved (a list), or refused, sealed and stored (a form). */
        async function copyOfShared(h: Harness, m: Member, copying: string, title: string, allowAnonymous: boolean) {
            const body = { name: 'task', object: 'task', ...m.body(title, allowAnonymous, SLUG) };
            if (!m.isForm) {
                expect((await h.protocol.saveMetaItem({ type: 'view', name: 'task', packageId: copying, item: body })).success).toBe(true);
                return;
            }
            await expectViewSaveRefused(h, 'task', body, copying);
            await expectFormCopySealed(h, loaderNames(body)[0], copying, form(allowAnonymous, title, SLUG));
            seedStored(h, 'view', 'task', copying, body);
        }

        // Two packages ship the container on an object no code package owns,
        // and only one of them stores a copy. Each package's by-name read
        // answers its own item, on both kernels, whichever package stores the
        // copy: the view doors for the list, the `form` doors for a form.
        describe('(g) two packages ship the container and one stores a copy: the by-name read naming each package answers its own item', () => {
            const PACKAGES = [OTHER, COPYING] as const;
            for (const [kernel, environmentId] of KERNELS) {
                for (const m of MEMBERS) {
                    for (const copying of PACKAGES) {
                        it(`${kernel}; ${m.member}; ${copying} stores the copy`, async () => {
                            const copyTitle = `Intake (${copying} copy)`;
                            const shipped = PACKAGES.map((pkg): [string, Record<string, unknown>] =>
                                [pkg, { object: 'task', ...m.body(SHIPPED_TITLE(pkg), true, SLUG) }]);
                            const h = harness(shipped, environmentId);
                            await copyOfShared(h, m, copying, copyTitle, false);
                            const [name] = loaderNames(m.body('x', true, SLUG));
                            const type = m.isForm ? 'form' : 'view';
                            for (const pkg of PACKAGES) {
                                // [ADR-0159 D6 rule 11, D7] A stored form copy is served by no door and
                                // holds its package's address: that package's form read serves nothing,
                                // the other keeps its shipped form, and the per-package layer the doors
                                // judge withdrawals over holds each shipped body.
                                const own = pkg === copying && !m.isForm ? copyTitle : SHIPPED_TITLE(pkg);
                                const read = pkg === copying && m.isForm ? undefined : own;
                                expect(await byNameTitle(h.protocol, name, pkg, type), `the by-name read of ${name} naming ${pkg}`).toBe(read);
                                expect(await slotTitles(h.protocol, name, pkg, type), `${pkg}'s slot of ${name}`).toEqual([own]);
                                if (m.isForm) await expectNoViewOf(h.protocol, name, pkg);
                            }
                        });
                    }
                }
            }
        });

        // The by-name read that names NO package, for a name two packages
        // ship, after one of them stores a copy: it answers on both kernels,
        // never an absence; both kernels answer the same body; and that body
        // is one its type's list serves under the name.
        describe('(h) a name two packages ship: the by-name read naming no package answers on both kernels, with the same body', () => {
            const ORDERS = [[OTHER, COPYING], [COPYING, OTHER]] as const;
            for (const m of MEMBERS) {
                for (const owner of [OTHER, undefined] as const) {
                    for (const order of ORDERS) {
                        const ownership = owner ? 'another package owns the object' : 'no code package owns the object';
                        it(`${m.member}; ${ownership}; ${order[0]} registered first`, async () => {
                            const [name] = loaderNames(m.body('x', true, SLUG));
                            const type = m.isForm ? 'form' : 'view';
                            const answers: unknown[] = [];
                            for (const [kernel, environmentId] of KERNELS) {
                                const shipped = order.map((pkg): [string, Record<string, unknown>] =>
                                    [pkg, { object: 'task', ...m.body(SHIPPED_TITLE(pkg), true, pkg === COPYING ? SLUG : OTHER_SLUG) }]);
                                const h = harness(shipped, environmentId, owner);
                                const placement = PLACEMENTS.find((q) => q.m === m && q.owner === owner && q.ships);
                                if (!placement) throw new Error(`no placement for ${ownership}, ${m.member}`);
                                await saveCopyOf(h, placement, false);
                                const item = (await h.protocol.getMetaItem({ type, name })).item;
                                expect(item, `${kernel}: the read naming no package answers ${name}`).toBeTruthy();
                                const list: any = type === 'view'
                                    ? await h.protocol.getMetaItems({ type: 'view' })
                                    : await h.protocol.getMetaItemsPerPackage({ type: 'form' });
                                const listed = (list.items as any[]).filter((v) => v?.name === name).map(titleOf);
                                expect(listed, `${kernel}: a body the list serves under ${name}`).toContain(titleOf(item));
                                if (m.isForm) expect(titleOf(item), `${kernel}: never the stored copy`).not.toBe(COPY_TITLE);
                                answers.push(titleOf(item));
                            }
                            expect(answers[1], 'the unscoped kernel answers what the environment-scoped kernel answers').toBe(answers[0]);
                        });
                    }
                }
            }
        });

        // The read naming no package wears the envelope of the package whose
        // body it serves, as its type's list wears it for that body; the read
        // naming each package keeps its own body and its own envelope. For a
        // list that body is the copy's. [ADR-0159 D7] For a form a stored copy
        // or a stored flat row serves no body: it is a shipped form's.
        describe('(i) the by-name read naming no package wears the envelope of the package whose body it serves', () => {
            const ORDERS = [[OTHER, COPYING], [COPYING, OTHER]] as const;
            const envelopeOf = (v: any) => [titleOf(v), v?._packageId, v?._provenance];
            const shippedFor = (m: Member, order: readonly string[]) => order.map((pkg): [string, Record<string, unknown>] =>
                [pkg, { object: 'task', ...m.body(SHIPPED_TITLE(pkg), true, pkg === COPYING ? SLUG : OTHER_SLUG) }]);
            /** Its type's list's [title, package, provenance] for every item it serves under `name`. */
            async function listedEnvelopes(protocol: any, name: string, type: 'view' | 'form'): Promise<unknown[][]> {
                const list: any = type === 'view'
                    ? await protocol.getMetaItems({ type: 'view' })
                    : await protocol.getMetaItemsPerPackage({ type: 'form' });
                return (list.items as any[]).filter((v) => v?.name === name).map(envelopeOf);
            }
            /** The envelope the read naming no package must wear: the copy's for a list, a shipped form's (its own package's) for a form. */
            const expectedEnvelope = (type: 'view' | 'form', read: any) => (type === 'view'
                ? [COPY_TITLE, COPYING, 'package']
                : [SHIPPED_TITLE(String(read?._packageId)), read?._packageId, 'package']);

            interface Cell {
                readonly label: string;
                readonly named: boolean;
                readonly type: 'view' | 'form';
                /** A form cell: its stored copy holds COPYING's address (it expands to COPYING's shipped form). */
                readonly holds: boolean;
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
                        type: m.isForm ? 'form' : 'view',
                        holds: m.isForm,
                        setUp: async (environmentId) => {
                            const h = harness(shippedFor(m, order), environmentId, owner);
                            await saveCopyOf(h, placement, false);
                            return { protocol: h.protocol, name: loaderNames(m.body('x', true, SLUG))[0] };
                        },
                    };
                }))),
                ...ORDERS.map((order): Cell => ({
                    label: `${KEYED.member}; ${order[0]} registered first; a stored row of the name, bound to ${COPYING}`,
                    named: false,
                    type: 'form',
                    holds: true,
                    setUp: async (environmentId) => {
                        const [name] = loaderNames(KEYED.body('x', true, SLUG));
                        const h = harness(shippedFor(KEYED, order), environmentId);
                        const row = { name, label: COPY_TITLE, object: 'task', viewKind: 'form', config: { title: COPY_TITLE } };
                        await expectViewSaveRefused(h, name, row, COPYING);
                        seedStored(h, 'view', name, COPYING, row);
                        return { protocol: h.protocol, name };
                    },
                })),
            ];

            for (const cell of CELLS) {
                it(`(a) ${cell.label}: the read naming no package serves a body under that body's package's envelope, on both kernels`, async () => {
                    for (const [kernel, environmentId] of KERNELS) {
                        const { protocol, name } = await cell.setUp(environmentId);
                        const read = await protocol.getMetaItem({ type: cell.type, name });
                        expect(envelopeOf(read.item), `${kernel}: the item`).toEqual(expectedEnvelope(cell.type, read.item));
                        expect(read.packageId, `${kernel}: the envelope the read reports`).toBe(read.item?._packageId);
                        if (cell.type === 'form') await expectNoViewOf(protocol, name);
                    }
                });

                if (cell.named) it(`(b) ${cell.label}: the read naming each package keeps its own body and its own envelope, on both kernels`, async () => {
                    for (const [kernel, environmentId] of KERNELS) {
                        const { protocol, name } = await cell.setUp(environmentId);
                        for (const pkg of [OTHER, COPYING]) {
                            const named = await protocol.getMetaItem({ type: cell.type, name, packageId: pkg });
                            if (pkg === COPYING && cell.holds) {
                                // [ADR-0159 D6 rule 11] The stored copy holds COPYING's address: nothing is served there.
                                expect(named.item, `${kernel}: the read naming ${pkg}`).toBeUndefined();
                                continue;
                            }
                            const own = pkg === COPYING && cell.type === 'view' ? COPY_TITLE : SHIPPED_TITLE(pkg);
                            expect(envelopeOf(named.item), `${kernel}: the read naming ${pkg}`).toEqual([own, pkg, 'package']);
                            expect(named.packageId, `${kernel}: the envelope the read naming ${pkg} reports`).toBe(pkg);
                        }
                    }
                });

                it(`(c) ${cell.label}: its type's list wears the same envelope for the body the read naming no package serves, on both kernels`, async () => {
                    for (const [kernel, environmentId] of KERNELS) {
                        const { protocol, name } = await cell.setUp(environmentId);
                        const read = await protocol.getMetaItem({ type: cell.type, name });
                        expect(await listedEnvelopes(protocol, name, cell.type), `${kernel}: the list's envelope of that body`)
                            .toContainEqual(envelopeOf(read.item));
                    }
                });
            }

            for (const order of ORDERS) {
                it(`control: a stored package-less copy holds both packages' addresses; ${order[0]} registered first: no form read serves a body there`, async () => {
                    const [name] = loaderNames(KEYED.body('x', true, SLUG));
                    for (const [kernel, environmentId] of KERNELS) {
                        const h = harness(shippedFor(KEYED, order), environmentId);
                        const body = { name: 'task', object: 'task', ...KEYED.body('Intake (env-wide copy)', true, SLUG) };
                        await expectViewSaveRefused(h, 'task', body, undefined);
                        seedStored(h, 'view', 'task', undefined, body);

                        // [ADR-0159 D6 rule 11] A package-less stored copy holds every package's
                        // address: no form read serves its body, or a shipped one in its place.
                        const read = await h.protocol.getMetaItem({ type: 'form', name });
                        expect(read.item, `${kernel}: the read naming no package`).toBeUndefined();
                        for (const pkg of [OTHER, COPYING]) {
                            expect((await h.protocol.getMetaItem({ type: 'form', name, packageId: pkg })).item, `${kernel}: the read naming ${pkg}`).toBeUndefined();
                        }
                        const listed = await listedEnvelopes(h.protocol, name, 'form');
                        expect(listed.map(([, pkg]) => pkg).sort(), `${kernel}: the per-package layer holds both packages' shipped forms`).toEqual([OTHER, COPYING]);
                        await expectNoViewOf(h.protocol, name);
                    }
                });
            }
        });

        // [#22057] A stored flat form row of a name two packages ship, bound to
        // one of them. Before 19 the view door saved it and the reads answered
        // it from its row. [ADR-0159 D7] The view door refuses a `viewKind:
        // 'form'` row now; it stands as the row a release before 19 stored. The
        // `form` read naming each package answers that package's shipped form,
        // the view doors serve no form, and the raw read the doors judge
        // withdrawals over still reads the row. A cold boot hydrates it on
        // either kernel.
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
            /** The view door refuses the flat form row; it stands as the row a release before 19 stored. */
            async function saveRow(h: Harness, name: string, packageId: string | undefined, title: string) {
                await expectViewSaveRefused(h, name, rowOf(name, title), packageId);
                seedStored(h, 'view', name, packageId, rowOf(name, title));
            }
            /** A cold boot over the stored rows: a fresh registry of the shipped items, then the boot's hydration. */
            async function bootOver(
                rows: Map<string, Row>,
                shipped: Array<[string, Record<string, unknown>]>,
                environmentId: string | undefined,
            ): Promise<Harness> {
                const booted = harness(shipped, environmentId);
                for (const [key, row] of rows) booted.rows.set(key, row);
                expect((await booted.protocol.loadMetaFromDb()).errors, 'the boot hydrates every stored row').toBe(0);
                return booted;
            }
            /** The raw read the doors judge withdrawals over: the row's [package, title] under `name`. */
            async function rawRows(protocol: any, name: string): Promise<unknown[][]> {
                const raw: any = await protocol.getViewItemsWithStoredForms({});
                return (raw.items as any[]).filter((v) => v?.name === name && titleOf(v) === ROW_TITLE).map((v) => [v._packageId ?? null, titleOf(v)]);
            }
            const STARTS = [['stored on the running kernel', false], ['after a cold boot over the stored row', true]] as const;

            for (const [kernel, environmentId] of KERNELS) {
                for (const order of ORDERS) {
                    for (const [start, boot] of STARTS) {
                        const where = `${kernel}; ${order[0]} registered first; ${start}`;
                        const setUp = async () => {
                            const saved = harness(shippedBy(order), environmentId);
                            await saveRow(saved, SHARED, COPYING, ROW_TITLE);
                            return boot ? bootOver(saved.rows, shippedBy(order), environmentId) : saved;
                        };

                        it(`(a) ${where}: the form read naming ${OTHER} serves ${OTHER}'s own form under ${OTHER}'s envelope`, async () => {
                            const { protocol, registry } = await setUp();
                            const read = await protocol.getMetaItem({ type: 'form', name: SHARED, packageId: OTHER });
                            expect(envelopeOf(read.item), `the read naming ${OTHER}`).toEqual([SHIPPED_TITLE(OTHER), OTHER, 'package']);
                            expect(read.packageId, 'the envelope the read reports').toBe(OTHER);
                            expect(await slotTitles(protocol, SHARED, OTHER, 'form'), `${OTHER}'s slot in the per-package layer`).toEqual([SHIPPED_TITLE(OTHER)]);
                            // ADR-0048 §3.3: a registry read that carries its package id never mis-resolves.
                            expect(titleOf(registry.getItem('form', SHARED, OTHER)), `the registry read naming ${OTHER}`).toBe(SHIPPED_TITLE(OTHER));
                            await expectNoViewOf(protocol, SHARED, OTHER);
                        });

                        it(`(b) ${where}: the form read naming ${COPYING} serves nothing, the view doors serve no form, and the raw read holds the row`, async () => {
                            const { protocol } = await setUp();
                            // [ADR-0159 D6 rule 11] The stored row holds COPYING's address: nothing is served there.
                            const named = await protocol.getMetaItem({ type: 'form', name: SHARED, packageId: COPYING });
                            expect(named.item, `the read naming ${COPYING}`).toBeUndefined();
                            const read = await protocol.getMetaItem({ type: 'form', name: SHARED });
                            // MEASURED: the read naming no package answers one of the two shipped forms
                            // (ADR-0048's ambiguous case, by registry order), under its own envelope.
                            const pkg = String(read.item?._packageId);
                            expect([OTHER, COPYING], 'the read naming no package').toContain(pkg);
                            expect(envelopeOf(read.item), 'its envelope').toEqual([SHIPPED_TITLE(pkg), pkg, 'package']);
                            for (const packageId of [COPYING, undefined]) await expectNoViewOf(protocol, SHARED, packageId);
                            const scoped: any = await protocol.getMetaItems({ type: 'view', packageId: COPYING });
                            expect((scoped.items as any[]).filter((v) => v?.name === SHARED), `the view list scoped to ${COPYING}`).toEqual([]);
                            expect(await rawRows(protocol, SHARED), 'the raw read holds the stored row').toEqual([[COPYING, ROW_TITLE]]);
                        });
                    }
                }
            }

            // Before 19 these rows were served from the row and registered under
            // the bare name. MEASURED on 19 (seeded, the view door refuses them):
            // the reads serve no view of the name; the raw read holds the row.
            const STAYS = [
                { row: 'a package-less row of a name one package ships', shipped: [OTHER], bound: undefined, name: SHARED, reads: [OTHER, undefined] },
                { row: 'a package-less row of a name two packages ship', shipped: [OTHER, COPYING], bound: undefined, name: SHARED, reads: [OTHER, COPYING, undefined] },
                { row: `a row bound to ${OTHER}, the one package that ships the name`, shipped: [OTHER], bound: OTHER, name: SHARED, reads: [OTHER, undefined] },
                { row: `a row bound to ${COPYING}, of a name no package ships`, shipped: [OTHER], bound: COPYING, name: 'task.own_form', reads: [COPYING, undefined] },
            ] as const;
            for (const [kernel, environmentId] of KERNELS) {
                for (const [start, boot] of STARTS) {
                    for (const stays of STAYS) {
                        it(`(c) ${kernel}; ${start}; ${stays.row}: no view door serves it, the raw read holds it, and it is registered under the bare name as before`, async () => {
                            const saved = harness(shippedBy(stays.shipped), environmentId);
                            await saveRow(saved, stays.name, stays.bound, ROW_TITLE);
                            const { protocol, registry } = boot ? await bootOver(saved.rows, shippedBy(stays.shipped), environmentId) : saved;
                            for (const packageId of stays.reads) await expectNoViewOf(protocol, stays.name, packageId);
                            expect(await rawRows(protocol, stays.name), 'the raw read holds the stored row').toEqual([[stays.bound ?? null, ROW_TITLE]]);
                            // MEASURED: the boot hydrates the stored flat form row under the bare view
                            // name on either kernel, and an unscoped kernel's read registers it too; the
                            // view doors still serve no form.
                            const registers = environmentId === undefined || boot;
                            expect(titleOf(registry.getItem('view', stays.name)) === ROW_TITLE, 'the bare entry holds the row').toBe(registers);
                        });
                    }
                }
            }

            // The delete's heal ({@link restoreArtifactRegistryView}) after the
            // stored row is deleted: the registry read naming the other package,
            // and the `form` read naming it, still answer that package's form.
            for (const order of ORDERS) {
                it(`(d) an unscoped kernel; ${order[0]} registered first: after the stored row is deleted, the form read naming the other package keeps its own form`, async () => {
                    const service = {
                        get: async (type: string, name: string, packageId?: string) => (type === 'view' && name === SHARED && packageId === undefined
                            ? { ...rowOf(SHARED, SHIPPED_TITLE(COPYING)), _packageId: COPYING, _provenance: 'package' }
                            : undefined),
                    };
                    const h = harness(shippedBy(order), undefined, undefined, service);
                    await saveRow(h, SHARED, COPYING, ROW_TITLE);
                    const deleted = await h.protocol.deleteMetaItem({ type: 'view', name: SHARED }).then((r: any) => r, (e: any) => e);
                    expect(deleted?.success, 'the stored row is deleted').toBe(true);

                    expect(titleOf(h.registry.getItem('form', SHARED, OTHER)), `the registry read naming ${OTHER}`).toBe(SHIPPED_TITLE(OTHER));
                    const read = await h.protocol.getMetaItem({ type: 'form', name: SHARED, packageId: OTHER });
                    expect(envelopeOf(read.item), `the read naming ${OTHER}`).toEqual([SHIPPED_TITLE(OTHER), OTHER, 'package']);
                    // MEASURED: the heal re-registers the service's answer under the bare view name
                    // (no package ships a view of the name now); no view door serves that form.
                    await expectNoViewOf(h.protocol, SHARED, OTHER);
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
