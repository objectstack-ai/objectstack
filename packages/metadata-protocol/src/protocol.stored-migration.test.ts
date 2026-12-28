// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #4327 — `os migrate meta --stored`: the read-path conversion chain gets a
 * finish line.
 *
 * #3903/#4317 made every stored-row rehydration seam replay the full chain, so
 * a legacy row *reads* canonical forever. It stayed legacy on disk, though —
 * re-lowered on every load, warning once per boot. `migrateStoredMetadata`
 * writes the canonical body back through the normal write path so the row
 * itself stops carrying the old dialect.
 *
 * Rows are seeded straight into the stub engine, deliberately bypassing
 * `saveMetaItem`'s schema gate — exactly like a real row written years ago
 * under an older protocol. What the pass then does with them is the contract
 * under test: preview writes nothing, apply rewrites through the repository
 * (history row + fresh checksum + `source: 'migrate-stored'`), and everything
 * it declines to touch says so instead of being silently counted clean.
 */
import { describe, expect, it } from 'vitest';
// The protocol's diagnostics load `@objectstack/lint` with a dynamic
// `import()` (`metadata-diagnostics.ts`). Paid here, at collection, so no
// case's `testTimeout` window pays that first load
// (`scripts/check-test-source-alias.mjs`, "The source reach").
import '@objectstack/lint';
// [#5619] The producer's OWN write-verb dispatch decisions (#4550 delete /
// #5480 update), so the fake engine below cannot accept a call ObjectQL
// refuses. Imported from `@objectstack/metadata-core` and not from
// `@objectstack/objectql`: objectql DEPENDS ON this package, so that import
// would close a dependency cycle turbo rejects outright — which is why all 26
// of this package's (file, verb) pairs sat in the gate's DEBT ledger until
// #5619 sank the two predicates into a package both sides already depend on.
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { applyConversionsToFlow, type ConversionNotice, type ConversionTodoNotice } from '@objectstack/spec';
import { applyMetaMigrations } from '@objectstack/spec/migrations';
import { ObjectStackProtocolImplementation } from './protocol.js';
import {
    DECISION_MODE_REVIEW_CONVERSION_ID,
    VIEW_ALL_FIELDS_REVIEW_CONVERSION_ID,
    collectDecisionModeReview,
    collectViewAllFieldsReview,
    formatStoredMigrationReport,
    storedMigrationClean,
} from './stored-migration.js';

interface Row {
    id: string;
    type: string;
    name: string;
    package_id: string | null;
    state: string;
    checksum: string | null;
    metadata: string;
}

function matches(r: Record<string, any>, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (v === undefined) continue;
        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
        if ((r[k] ?? null) !== v) return false;
    }
    return true;
}

/**
 * A multi-table stub engine: `sys_metadata` seeded from `seedRows`, every other
 * table (`sys_metadata_history`, `sys_metadata_audit`) created on first write.
 * The repository write path needs all of them, and the history table is where
 * this feature's central claim — "re-saved through the normal write path" — is
 * actually observable.
 */
function makeStubEngine(
    // `metadata` is `Omit`-ed out of the `Partial<Row>` half, never merely
    // intersected over it: on the row `metadata` is the STORED string, and
    // `string & unknown` is `string`, so a plain intersection refuses every
    // body written as an object literal — which is the seeding convenience
    // this harness exists for, and what it already does at runtime below.
    seedRows: Array<Omit<Partial<Row>, 'metadata'> & { type: string; name: string; metadata: unknown }>,
) {
    let nextId = 0;
    const tables = new Map<string, Record<string, any>[]>();
    tables.set(
        'sys_metadata',
        seedRows.map((r) => ({
            id: `r_${++nextId}`,
            package_id: null,
            state: 'active',
            checksum: `sha256:seed_${nextId}`,
            ...r,
            metadata: typeof r.metadata === 'string' ? r.metadata : JSON.stringify(r.metadata),
        })),
    );
    const rowsOf = (t: string): Record<string, any>[] => {
        let rows = tables.get(t);
        if (!rows) tables.set(t, (rows = []));
        return rows;
    };

    const engine: any = {
        async find(t: string, opts?: { where?: Record<string, unknown> }) {
            return rowsOf(t).filter((r) => matches(r, opts?.where ?? {}));
        },
        async findOne(t: string, opts?: { where?: Record<string, unknown> }) {
            assertEngineFindOnePredicate(t, opts);
            return rowsOf(t).find((r) => matches(r, opts?.where ?? {})) ?? null;
        },
        async insert(t: string, row: Record<string, any>) {
            const withId = { id: row.id ?? `r_${++nextId}`, ...row };
            rowsOf(t).push(withId);
            return withId;
        },
        async update(t: string, patch: Record<string, any>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(patch, opts);
            const target = rowsOf(t).find((r) => matches(r, opts.where));
            if (target) Object.assign(target, patch);
            return target ?? { id: 'x' };
        },
        async delete(_t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            return { deleted: 0 };
        },
        registry: {
            listItems: () => [],
            isPackageDisabled: () => false,
            registerItem: () => { /* no-op */ },
            registerObject: () => { /* no-op */ },
        },
    };
    return { engine, tables };
}

const metaRows = (tables: Map<string, Record<string, any>[]>) => tables.get('sys_metadata')!;
const historyRows = (tables: Map<string, Record<string, any>[]>) =>
    tables.get('sys_metadata_history') ?? [];

/**
 * A protocol-17 object row: the field key `reference_to` was renamed to
 * `reference` in 17 and its conversion (`field-reference-to-alias`, retired
 * from the load path after 17.2.0) is `retiredFromLoadPath` — the authored
 * load seam refuses it, the stored seam keeps lowering it, and this pass
 * persists the lowering. (Until #25767 this row rode the ≤16.x
 * `conditionalRequired` → `requiredWhen` kit; that kit aged out of the
 * registry with the one-major rule, so the row rides a 17.x kit now — the
 * seam under test is the same.)
 */
const legacyObjectRow = {
    type: 'object',
    name: 'crm_invoice',
    metadata: {
        name: 'crm_invoice',
        label: 'Invoice',
        fields: {
            status: { type: 'select', label: 'Status', options: [{ label: 'Sent', value: 'sent' }] },
            amount: { type: 'currency', label: 'Amount' },
            account_id: { type: 'lookup', label: 'Account', reference_to: 'crm_account' },
        },
    },
};

/** The same object, already canonical — the shape every row ends up in. */
const canonicalObjectRow = {
    type: 'object',
    name: 'crm_quote',
    metadata: {
        name: 'crm_quote',
        label: 'Quote',
        fields: {
            status: { type: 'select', label: 'Status', options: [{ label: 'Sent', value: 'sent' }] },
            amount: { type: 'currency', label: 'Amount', requiredWhen: "record.status == 'sent'" },
        },
    },
};

/** The retired `aria` block the legacy action row still carries (`action-aria-removed`, 17.4.0). */
const RETIRED_ACTION_ARIA = { label: 'Convert the invoice' };

/** A protocol-17 standalone action row still carrying the removed `aria` block. */
const legacyActionRow = {
    type: 'action',
    name: 'convert',
    metadata: {
        name: 'convert', label: 'Convert', type: 'script', objectName: 'crm_invoice', target: 'convertHandler',
        aria: RETIRED_ACTION_ARIA,
    },
};

describe('migrateStoredMetadata — preview (#4327)', () => {
    it('reports the rows carrying a pre-protocol shape and writes nothing', async () => {
        const { engine, tables } = makeStubEngine([legacyObjectRow, canonicalObjectRow]);
        const before = JSON.stringify(metaRows(tables));
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        expect(report.apply).toBe(false);
        expect(report.scanned).toBe(2);
        expect(report.pending).toBe(1);
        expect(report.canonical).toBe(1);
        expect(report.rewritten).toBe(0);
        // The whole point of a preview: the bytes are exactly as they were, and
        // no history row was appended either.
        expect(JSON.stringify(metaRows(tables))).toBe(before);
        expect(historyRows(tables)).toHaveLength(0);
    });

    it('names the conversion per row, so a preview is actionable rather than a count', async () => {
        const { engine } = makeStubEngine([legacyObjectRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        expect(report.rows).toHaveLength(1);
        const row = report.rows[0]!;
        expect(row).toMatchObject({ type: 'object', name: 'crm_invoice', outcome: 'pending', state: 'active' });
        expect(row.notices.length).toBeGreaterThan(0);
        expect(row.notices[0]!.from).toBe('reference_to');
        expect(row.notices[0]!.to).toBe('reference');
        // An already-canonical row is counted, never itemised — otherwise a
        // healthy deployment's report is a wall of rows that need nothing.
        expect(report.rows.every((r) => r.outcome !== 'canonical')).toBe(true);
    });

    it('is not "clean" while work remains — that verdict is what a CI gate reads', async () => {
        const { engine } = makeStubEngine([legacyObjectRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        expect(storedMigrationClean(await protocol.migrateStoredMetadata())).toBe(false);
    });
});

describe('migrateStoredMetadata — apply (#4327)', () => {
    it('rewrites the row in place with the canonical body', async () => {
        const { engine, tables } = makeStubEngine([legacyObjectRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.rewritten).toBe(1);
        expect(report.pending).toBe(0);
        expect(storedMigrationClean(report)).toBe(true);

        const stored = JSON.parse(metaRows(tables)[0]!.metadata);
        expect(stored.fields.account_id.reference).toBe('crm_account');
        expect('reference_to' in stored.fields.account_id).toBe(false);
    });

    it('goes through the normal write path — history row, fresh checksum, migrate-stored source', async () => {
        const { engine, tables } = makeStubEngine([legacyObjectRow]);
        const seededChecksum = metaRows(tables)[0]!.checksum;
        const protocol = new ObjectStackProtocolImplementation(engine);

        await protocol.migrateStoredMetadata({ apply: true });

        const history = historyRows(tables);
        expect(history).toHaveLength(1);
        expect(history[0]).toMatchObject({
            type: 'object',
            name: 'crm_invoice',
            source: 'migrate-stored',
            // The lineage is intact: the new version's parent is the row's
            // pre-migration checksum, not a null "created from nothing".
            previous_checksum: seededChecksum,
        });
        // A rewritten body is a new content hash — the row is no longer
        // addressed by the checksum its legacy bytes had.
        expect(metaRows(tables)[0]!.checksum).not.toBe(seededChecksum);
        expect(metaRows(tables)[0]!.checksum).toBe(history[0]!.checksum);
    });

    it('re-running is a no-op — the second pass finds every row canonical', async () => {
        const { engine, tables } = makeStubEngine([legacyObjectRow, legacyActionRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const first = await protocol.migrateStoredMetadata({ apply: true });
        expect(first.rewritten).toBe(2);

        const second = await protocol.migrateStoredMetadata({ apply: true });
        expect(second.scanned).toBe(2);
        expect(second.canonical).toBe(2);
        expect(second.rewritten).toBe(0);
        expect(second.rows).toHaveLength(0);
        // Idempotence is the operator's verifiable statement: nothing new was
        // written on the second run either.
        expect(historyRows(tables)).toHaveLength(2);
    });

    it('rewrites a DRAFT row as a draft — the pass never promotes staged work live', async () => {
        const { engine, tables } = makeStubEngine([{ ...legacyObjectRow, state: 'draft' }]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.rewritten).toBe(1);
        expect(report.rows[0]).toMatchObject({ state: 'draft', outcome: 'rewritten' });
        expect(metaRows(tables)[0]!.state).toBe('draft');
    });

    /**
     * [ADR-0131 D6/D7] The real engine shapes every read to the declared
     * columns, and the family declares no `organization_id`: no row the pass
     * reads carries the key. On a database the ceremony has not migrated the
     * physical column still holds the organization, so the stub's driver seam
     * answers the catalog and the legacy select the way a v17-shape SQLite
     * file does. The real-engine pin over such a file is in `@objectstack/cli`
     * (`meta-stored-legacy-organization.integration.test.ts`).
     */
    function withPhysicalOrganizationColumn(engine: any, legacy: Record<string, string>): void {
        engine.getDriverForObject = (objectName: string) => objectName !== 'sys_metadata' ? undefined : {
            dialectName: 'sqlite',
            async execute(sql: string) {
                return /column_name/.test(sql)
                    ? [{ column_name: 'id' }, { column_name: 'organization_id' }]
                    : Object.entries(legacy).map(([id, organization_id]) => ({ id, organization_id }));
            },
        };
    }

    it('a legacy organization row that names a field the platform no longer adds is listed with its organization', async () => {
        const { engine } = makeStubEngine([{
            type: 'view', name: 'crm_quote.by_unit',
            metadata: { name: 'crm_quote.by_unit', object: 'crm_quote', viewKind: 'list', config: { type: 'grid', columns: ['owning_business_unit_id'] } },
        }]);
        engine.registry.getObject = () => ({ name: 'crm_quote', fields: { status: {} } });
        engine.registry.getAllObjects = () => [];
        withPhysicalOrganizationColumn(engine, { r_1: 'org_a' });

        const report = await new ObjectStackProtocolImplementation(engine).migrateStoredMetadata();

        expect(report.retiredFieldReferences).toMatchObject([
            { organizationId: 'org_a', path: 'config.columns[0]', object: 'crm_quote', status: 'missing' },
        ]);
    });

    it('a legacy organization row — told apart by the PHYSICAL column, not the engine row — is reported, never re-saved', async () => {
        const { engine, tables } = makeStubEngine([legacyObjectRow, legacyActionRow]);
        const actionRow = metaRows(tables).find((r) => r.type === 'action')!;
        expect(actionRow).not.toHaveProperty('organization_id');
        withPhysicalOrganizationColumn(engine, { [actionRow.id]: 'org_a' });
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.scanned).toBe(2);
        expect(report.rewritten).toBe(1);
        expect(report.skipped).toBe(1);
        expect(report.failed).toBe(0);

        const orgReport = report.rows.find((r: any) => r.type === 'action')!;
        expect(orgReport).toMatchObject({ outcome: 'skipped', organizationId: 'org_a' });
        expect(orgReport.reason).toContain('promotion ceremony (ADR-0131 C7)');

        // Non-destructive: the stored bytes are exactly as they were.
        const stored = metaRows(tables).find((r) => r.id === actionRow.id)!;
        expect(JSON.parse(stored.metadata).aria).toEqual(RETIRED_ACTION_ARIA);
    });

    it('a driver seam that cannot answer refuses the pass before any row is written', async () => {
        const { engine, tables } = makeStubEngine([legacyObjectRow]);
        engine.getDriverForObject = () => ({ dialectName: 'sqlite', async execute() { return null; } });
        const protocol = new ObjectStackProtocolImplementation(engine);
        const before = JSON.stringify(metaRows(tables));

        await expect(protocol.migrateStoredMetadata({ apply: true })).rejects.toThrow(/legacy organization rows/);
        expect(JSON.stringify(metaRows(tables))).toBe(before);
    });

    it('leaves archived rows alone — they are a record of what was, not served metadata', async () => {
        const { engine, tables } = makeStubEngine([{ ...legacyObjectRow, state: 'archived' }]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.scanned).toBe(0);
        expect(JSON.parse(metaRows(tables)[0]!.metadata).fields.account_id.reference_to).toBeDefined();
    });

    it('restricts to the requested types', async () => {
        const { engine } = makeStubEngine([legacyObjectRow, legacyActionRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true, types: ['action'] });

        expect(report.scanned).toBe(1);
        expect(report.rows[0]).toMatchObject({ type: 'action', outcome: 'rewritten' });
    });
});

/**
 * [#23068] Who a rewritten row records. The pass's `actor` becomes
 * `PutOptions.actor`, which lands in `sys_metadata_history.recorded_by` and in
 * the row's own `updated_by` — both `lookup('sys_user')` columns. So it is the
 * acting user's id, or nothing (`null`, #4556's "system-initiated"). The pass
 * names ITSELF on `source: 'migrate-stored'`, the column that exists for an
 * origin label, and never in the actor: a label there is a reference to no
 * user, and no engine check stops it (`put` writes under `isSystem`).
 */
describe('migrateStoredMetadata — a rewrite records the user who ran it, or nobody (#23068)', () => {
    it('a pass run by a user records that user id in recorded_by and in the row\'s updated_by', async () => {
        const { engine, tables } = makeStubEngine([legacyObjectRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true, actor: 'usr_operator' });

        expect(report.rewritten).toBe(1);
        expect(historyRows(tables).map((h) => h.recorded_by)).toEqual(['usr_operator']);
        expect(metaRows(tables).map((r) => r.updated_by)).toEqual(['usr_operator']);
    });

    it('a pass with no user records null in both columns — no label reaches either one', async () => {
        const { engine, tables } = makeStubEngine([legacyObjectRow, legacyActionRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.rewritten).toBe(2);
        expect(historyRows(tables).map((h) => h.recorded_by)).toEqual([null, null]);
        expect(metaRows(tables).map((r) => r.updated_by)).toEqual([null, null]);
        // The pass's own name is still on every history row, where it belongs.
        expect(historyRows(tables).map((h) => h.source)).toEqual(['migrate-stored', 'migrate-stored']);
    });
});

describe('migrateStoredMetadata — flow rows via the canonicalizeFlow hook (#4454)', () => {
    // A body the write path's schema gate accepts — the hook canonicalizes the
    // shape, it does not exempt the row from validation.
    const flowBody = (config: Record<string, unknown>) => ({
        name: 'purge_flow',
        label: 'Purge Stale Leads',
        type: 'autolaunched',
        status: 'active',
        nodes: [{ id: 'n1', type: 'delete_record', label: 'Purge', config }],
        edges: [],
    });
    const flowRow = {
        type: 'flow',
        name: 'purge_flow',
        metadata: flowBody({ objectName: 'lead', filters: { status: 'stale' } }),
    };
    /** Stands in for `AutomationEngine.canonicalizeStoredFlow` — same contract. */
    const canonicalizeFlow = (_name: string, body: any) => {
        const node = body?.nodes?.[0];
        if (!node || !('filters' in (node.config ?? {}))) {
            // Copy-on-write: an unchanged body comes back BY REFERENCE, which is
            // what the pass reads as "already canonical".
            return { storable: body, notices: [] };
        }
        const { filters, ...rest } = node.config;
        return {
            storable: { ...body, nodes: [{ ...node, config: { ...rest, filter: filters } }] },
            notices: [{
                conversionId: 'flow-node-crud-filter-alias',
                surface: 'flow.node.config.filter',
                from: 'filters',
                to: 'filter',
                path: 'flows[0].nodes[0].config',
                message: 'filters → filter',
            }],
        };
    };

    it('rewrites a flow row when the caller supplies the engine hook', async () => {
        const { engine, tables } = makeStubEngine([flowRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true, canonicalizeFlow });

        expect(report.rewritten).toBe(1);
        expect(report.skipped).toBe(0);
        const stored = JSON.parse(metaRows(tables)[0]!.metadata);
        expect(stored.nodes[0].config.filter).toEqual({ status: 'stale' });
        expect('filters' in stored.nodes[0].config).toBe(false);
        expect(historyRows(tables)[0]).toMatchObject({ type: 'flow', source: 'migrate-stored' });
    });

    it('still skips — with the reason — when no hook is supplied', async () => {
        const { engine, tables } = makeStubEngine([flowRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.skipped).toBe(1);
        expect(report.rows[0]!.reason).toMatch(/registerFlow/);
        expect(historyRows(tables)).toHaveLength(0);
    });

    it("writes 'fail' for a stored `strategy: 'continue'`, and names the flow", async () => {
        const row = { ...flowRow, metadata: { ...flowBody({ objectName: 'lead', filter: { status: 'stale' } }), errorHandling: { strategy: 'continue' } } };
        const { engine, tables } = makeStubEngine([row]);
        const byTheChain = (_name: string, body: unknown) => {
            const notices: ConversionNotice[] = [];
            return { storable: applyConversionsToFlow(body, { includeRetired: true, onNotice: (n) => { notices.push(n); } }), notices };
        };
        // The save door the pass writes through holds the same canonicalizer, as on a host with an engine.
        const services = new Map([['automation', { canonicalizeStoredFlow: byTheChain }]]);
        const report = await new ObjectStackProtocolImplementation(engine, () => services).migrateStoredMetadata({ apply: true, canonicalizeFlow: byTheChain });

        expect(report.rewritten).toBe(1);
        expect(JSON.parse(metaRows(tables)[0]!.metadata).errorHandling.strategy).toBe('fail');
        expect(report.rows[0]!.notices).toMatchObject([{ conversionId: 'flow-error-strategy-continue-removed', from: `strategy "continue" in flow 'purge_flow'` }]);
    });

    it('counts an already-canonical flow as canonical, not as a rewrite', async () => {
        const canonicalFlow = {
            type: 'flow',
            name: 'purge_flow',
            metadata: flowBody({ objectName: 'lead', filter: { status: 'stale' } }),
        };
        const { engine, tables } = makeStubEngine([canonicalFlow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true, canonicalizeFlow });

        expect(report.canonical).toBe(1);
        expect(report.rewritten).toBe(0);
        expect(historyRows(tables)).toHaveLength(0);
    });

    it('rewrites a flow the hook changed WITHOUT emitting a notice — the condition envelope case', async () => {
        // The `{dialect, source}` envelope is a schema transform, not a
        // conversion, so it reports no notice while still changing the body.
        // Reading notices alone would call this row canonical and leave it
        // re-deriving on every boot — the exact thing the pass exists to end.
        const envelopeOnly = (_n: string, body: any) => ({
            storable: {
                ...body,
                edges: [{ ...body.edges[0], condition: { dialect: 'cel', source: "x == 'y'" } }],
            },
            notices: [],
        });
        const row = {
            type: 'flow',
            name: 'purge_flow',
            metadata: {
                ...flowBody({ objectName: 'lead', filter: { status: 'stale' } }),
                edges: [{ id: 'e1', source: 'n1', target: 'n1', condition: "x == 'y'" }],
            },
        };
        const { engine, tables } = makeStubEngine([row]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true, canonicalizeFlow: envelopeOnly });

        expect(report.rewritten).toBe(1);
        expect(JSON.parse(metaRows(tables)[0]!.metadata).edges[0].condition)
            .toEqual({ dialect: 'cel', source: "x == 'y'" });
    });

    it('reports a flow that cannot canonicalize instead of persisting a guess', async () => {
        const throwing = () => { throw new Error('Unrecognized key(s) on this flow: `_uiPosition`'); };
        const { engine, tables } = makeStubEngine([flowRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true, canonicalizeFlow: throwing });

        expect(report.failed).toBe(1);
        expect(report.rows[0]!.reason).toMatch(/does not canonicalize/);
        expect(report.rows[0]!.reason).toMatch(/_uiPosition/);
        expect(historyRows(tables)).toHaveLength(0);
    });
});

describe('migrateStoredMetadata — what it declines to touch, loudly (#4327)', () => {
    it('skips flow rows and names the seam that owns them', async () => {
        const legacyFlow = {
            type: 'flow',
            name: 'purge_flow',
            metadata: {
                // A flow the runtime serves valid apart from its legacy D2 spelling,
                // so the skip alone is what this pins (#38923 judges served validity).
                name: 'purge_flow',
                label: 'Purge',
                type: 'autolaunched',
                nodes: [{ id: 'n1', type: 'delete_record', label: 'Delete', config: { objectName: 'lead', filters: { status: 'stale' } } }],
                edges: [],
            },
        };
        const { engine, tables } = makeStubEngine([legacyFlow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.skipped).toBe(1);
        expect(report.rewritten).toBe(0);
        expect(report.rows[0]!.reason).toMatch(/registerFlow/);
        expect(JSON.parse(metaRows(tables)[0]!.metadata).nodes[0].config.filters).toEqual({ status: 'stale' });
        // A skipped row is a documented carve-out, not unfinished work: it does
        // not fail the run's verdict, but the report always names it.
        expect(storedMigrationClean(report)).toBe(true);
    });

    it('skips a type with no repository write path rather than rewriting it without history', async () => {
        // `queue` is allowEnvironmentOverlay:false + allowRuntimeCreate:false. The
        // skip is what this test pins, and it is unchanged; only its rationale
        // moved. It used to be "`saveMetaItem` would take the legacy raw-engine
        // branch: no history row and a forced `state: 'active'`" — #5086
        // (PR #5263) then made `saveMetaItem` refuse a code-only type with 403
        // before persistence, and #5264 deleted the now-unreachable branch. So
        // today the pass declines a write that would be refused anyway, which
        // keeps it a reported `skipped` row instead of `failed` noise. (The
        // fixture was an `agent` row until ADR-0164 D1 made agents creatable,
        // then a `job` row until ADR-0153 D11 opened its `pull` form.)
        const { engine, tables } = makeStubEngine([
            { type: 'queue', name: 'legacy_queue', metadata: { name: 'legacy_queue', label: 'Legacy' } },
        ]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.skipped).toBe(1);
        expect(report.rows[0]!.reason).toMatch(/no repository write path/);
        expect(historyRows(tables)).toHaveLength(0);
    });

    it('reports a row whose body is not JSON instead of throwing the whole run away', async () => {
        const { engine } = makeStubEngine([
            { type: 'object', name: 'broken', metadata: '{ not json' },
            legacyObjectRow,
        ]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.failed).toBe(1);
        expect(report.rewritten).toBe(1);
        expect(report.rows.find((r) => r.name === 'broken')!.reason).toMatch(/not valid JSON/);
        expect(storedMigrationClean(report)).toBe(false);
    });

    it('reports — and does not write — a row that still fails the schema after conversion', async () => {
        // `fields` as a number is a genuine contract violation no conversion
        // owns. `saveMetaItem`'s 422 is correct, and the row keeps reading
        // through the chain: this pass records the refusal rather than
        // bypassing the gate that new rows are held to.
        const { engine, tables } = makeStubEngine([
            {
                type: 'object',
                name: 'corrupt_thing',
                metadata: {
                    name: 'corrupt_thing',
                    label: 'Corrupt',
                    fields: { account_id: { type: 'lookup', reference_to: 'x' } },
                    // an off-contract key the schema rejects and no conversion lowers
                    listViews: 42,
                },
            },
        ]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.failed).toBe(1);
        expect(report.rewritten).toBe(0);
        expect(report.rows[0]!.reason).toMatch(/failed spec validation/);
        expect(historyRows(tables)).toHaveLength(0);
        expect(JSON.parse(metaRows(tables)[0]!.metadata).fields.account_id.reference_to).toBe('x');
    });

    it('marks a legacy row whose select has no option source `failed` and leaves its bytes alone', async () => {
        // The choice door (ruling record 5910124148): the conversion chain
        // lowers the retired alias, but no entry can invent the options an
        // author meant, so the rewritten body still fails `FieldSchema`. The
        // pass records the refusal; the row keeps reading through the chain
        // and is named by its diagnostics until an option or a picklist is added.
        const { engine, tables } = makeStubEngine([{
            ...legacyObjectRow,
            metadata: {
                ...legacyObjectRow.metadata,
                fields: { ...legacyObjectRow.metadata.fields, status: { type: 'select', label: 'Status' } },
            },
        }]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.failed).toBe(1);
        expect(report.rewritten).toBe(0);
        expect(report.rows[0]!.reason).toMatch(/failed spec validation/);
        expect(historyRows(tables)).toHaveLength(0);
        const stored = JSON.parse(metaRows(tables)[0]!.metadata);
        expect(stored.fields.status).toEqual({ type: 'select', label: 'Status' });
        expect(stored.fields.account_id.reference_to).toBe('crm_account');
    });

    it('does not clobber a row a concurrent writer moved — the optimistic lock is real', async () => {
        const { engine, tables } = makeStubEngine([legacyObjectRow]);
        // Someone else saved between the pass's scan and its write: the scan is
        // handed the checksum the body was read under, the row on disk has
        // already moved on.
        metaRows(tables)[0]!.checksum = 'sha256:moved_by_someone_else';
        const protocol = new ObjectStackProtocolImplementation(engine);
        const originalFind = engine.find.bind(engine);
        let served = false;
        engine.find = async (t: string, opts?: any) => {
            const rows = await originalFind(t, opts);
            if (t === 'sys_metadata' && !served) {
                served = true;
                return rows.map((r: any) => ({ ...r, checksum: 'sha256:stale' }));
            }
            return rows;
        };

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.failed).toBe(1);
        expect(report.rows[0]!.reason).toMatch(/has been modified since you loaded it/);
        // The other writer's row is untouched.
        expect(metaRows(tables)[0]!.checksum).toBe('sha256:moved_by_someone_else');
    });
});

describe('formatStoredMigrationReport (#4327)', () => {
    it('leads with the verdict when everything is already canonical', async () => {
        const { engine } = makeStubEngine([canonicalObjectRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const lines = formatStoredMigrationReport(await protocol.migrateStoredMetadata());
        expect(lines.join('\n')).toMatch(/already on protocol/);
    });

    it('refuses to call an empty scan clean — that is the wrong-directory reading too', async () => {
        const { engine } = makeStubEngine([]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const report = await protocol.migrateStoredMetadata();
        expect(report.scanned).toBe(0);
        const text = formatStoredMigrationReport(report).join('\n');
        expect(text).toMatch(/attests nothing/);
        expect(text).not.toMatch(/already on protocol/);
    });

    it('prints each pending row with the conversion that would fire', async () => {
        const { engine } = makeStubEngine([legacyObjectRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const text = formatStoredMigrationReport(await protocol.migrateStoredMetadata()).join('\n');
        expect(text).toMatch(/object\/crm_invoice \[env-wide\]/);
        expect(text).toMatch(/reference_to → reference/);
    });
});

describe('migrateStoredMetadata — a site the chain leaves as stored is a TODO, not silence (#17321)', () => {
    // Ruling item 2 (decision batch #121 item 4, B): a stored page filter
    // carrying `$and` / `$or` / `$not` is passed through unchanged and
    // reported as a structured TODO naming the page/block and the combinator —
    // `os migrate meta --stored` prints the list, so the operator can answer
    // "did it convert my row" from that output.
    //
    // Before the TODO lane existed, the conversion emitted NO notice for such a
    // site, this pass reads notices as its change signal, and so a page whose
    // only legacy filter carried a combinator was counted `canonical` —
    // "already on protocol" about a row whose next save is refused.
    const COMBINATOR = { $or: [{ stage: 'open' }, { stage: 'won' }] };
    const pageRow = (name: string, components: unknown[]) => ({
        type: 'page',
        name,
        metadata: { name, label: 'Pipeline', type: 'app', regions: [{ name: 'main', components }] },
    });
    const kanban = (filter: unknown) => ({ type: 'object-kanban', properties: { objectName: 'deal', filter } });
    const grid = (filter: unknown) => ({ type: 'object-grid', properties: { objectName: 'deal', filter } });
    const combinatorPage = pageRow('pipeline_board', [kanban(COMBINATOR)]);
    const losslessPage = pageRow('open_deals', [grid({ stage: 'open' })]);
    const mixedPage = pageRow('deal_desk', [grid({ stage: 'open' }), kanban(COMBINATOR)]);
    const canonicalPage = pageRow('won_deals', [grid([{ field: 'stage', operator: 'equals', value: 'won' }])]);

    it('a combinator-only page is listed with a TODO naming its path and the combinator — not counted canonical', async () => {
        const { engine, tables } = makeStubEngine([combinatorPage]);
        const before = JSON.stringify(metaRows(tables));
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        expect(report.canonical).toBe(0);
        expect(report.skipped).toBe(1);
        expect(report.rows).toHaveLength(1);
        const row = report.rows[0]!;
        expect(row).toMatchObject({ type: 'page', name: 'pipeline_board', outcome: 'skipped', notices: [] });
        expect(row.reason).toMatch(/left 1 site\(s\) of this row as stored/);
        expect(row.todos).toHaveLength(1);
        const todo = row.todos[0]!;
        expect(todo.conversionId).toBe('page-component-filter-record-to-rule-array');
        expect(todo.path).toBe('pages[0].regions[0].components[0].properties.filter');
        expect(todo.from).toBe(JSON.stringify(COMBINATOR));
        expect(todo.reason).toContain('the `object-kanban` block');
        expect(todo.reason).toContain('the combinator `$or`');
        // A TODO is reporting only: nothing written, and the filter is never flattened.
        expect(JSON.stringify(metaRows(tables))).toBe(before);

        // The operator reads it off the rendered report: the row, the path, the combinator.
        const text = formatStoredMigrationReport(report).join('\n');
        expect(text).toContain('page/pipeline_board [env-wide]');
        expect(text).toContain(`TODO page-component-filter-record-to-rule-array: ${JSON.stringify(COMBINATOR)} left as stored at pages[0].regions[0].components[0].properties.filter`);
        expect(text).toContain('`$or`');
        expect(text).toMatch(/☐ TODO: 1 site\(s\) in 1 row\(s\) are left as stored/);
        // …and is never told the opposite in the same breath.
        expect(text).not.toMatch(/already on protocol/);
    });

    it('does not flip `storedMigrationClean` — a skip class this pass has no lever for, by ruling', async () => {
        const { engine, tables } = makeStubEngine([combinatorPage]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const preview = await protocol.migrateStoredMetadata();
        expect(storedMigrationClean(preview)).toBe(true);

        // An apply run writes nothing for it either, and says the same thing.
        const applied = await protocol.migrateStoredMetadata({ apply: true });
        expect(applied.rows[0]).toMatchObject({ outcome: 'skipped' });
        expect(applied.rows[0]!.todos).toHaveLength(1);
        expect(storedMigrationClean(applied)).toBe(true);
        expect(historyRows(tables)).toHaveLength(0);
    });

    it('CONTROL — a losslessly folded filter produces no TODO, and its outcome is unchanged', async () => {
        const { engine, tables } = makeStubEngine([losslessPage]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const preview = await protocol.migrateStoredMetadata();
        expect(preview.rows).toHaveLength(1);
        expect(preview.rows[0]).toMatchObject({ outcome: 'pending', todos: [] });
        expect(preview.rows[0]!.notices.map((n) => n.path)).toEqual([
            'pages[0].regions[0].components[0].properties.filter',
        ]);
        expect(formatStoredMigrationReport(preview).join('\n')).not.toMatch(/TODO/);

        const applied = await protocol.migrateStoredMetadata({ apply: true });
        expect(applied.rows[0]).toMatchObject({ outcome: 'rewritten', todos: [] });
        expect(storedMigrationClean(applied)).toBe(true);
        const stored = JSON.parse(metaRows(tables)[0]!.metadata);
        expect(stored.regions[0].components[0].properties.filter).toEqual([
            { field: 'stage', operator: 'equals', value: 'open' },
        ]);
    });

    it('CONTROL — an already-canonical page is counted, never itemised, and reports no TODO', async () => {
        const { engine } = makeStubEngine([canonicalPage]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        expect(report.canonical).toBe(1);
        expect(report.rows).toHaveLength(0);
        const text = formatStoredMigrationReport(report).join('\n');
        expect(text).toMatch(/already on protocol/);
        expect(text).not.toMatch(/TODO/);
    });

    it('one row, two filters: the lossless one converts, the combinator one is a TODO on the same row', async () => {
        const { engine } = makeStubEngine([mixedPage]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        // The outcome is what the notice alone makes it — TODOs never move it.
        expect(report.pending).toBe(1);
        expect(storedMigrationClean(report)).toBe(false);
        const row = report.rows[0]!;
        expect(row.outcome).toBe('pending');
        expect(row.notices.map((n) => n.path)).toEqual(['pages[0].regions[0].components[0].properties.filter']);
        expect(row.todos.map((t) => t.path)).toEqual(['pages[0].regions[0].components[1].properties.filter']);
        expect(row.todos[0]!.reason).toContain('the combinator `$or`');

        const text = formatStoredMigrationReport(report).join('\n');
        const rowAt = text.indexOf('page/deal_desk');
        const noticeAt = text.indexOf('page-component-filter-record-to-rule-array: {"stage":"open"} →');
        const todoAt = text.indexOf('TODO page-component-filter-record-to-rule-array:');
        // Both nested under the row, the conversion first.
        expect(rowAt).toBeGreaterThanOrEqual(0);
        expect(noticeAt).toBeGreaterThan(rowAt);
        expect(todoAt).toBeGreaterThan(noticeAt);
    });

    it('MEASURED — the write path judges the two door kinds differently, and the TODO rides on either outcome', async () => {
        // `properties.filter` sits in the page component's open `properties` bag:
        // the runtime save door does not parse it by `type` (the props gate is
        // `@objectstack/lint`'s, an error at the CLI doors only).
        // `dataSource.filter` is a declared key of the strict component schema,
        // so the save door refuses it there.
        const bindingMixed = pageRow('deal_room', [
            grid({ stage: 'open' }),
            { type: 'object-kanban', dataSource: { object: 'deal', filter: COMBINATOR }, properties: { objectName: 'deal' } },
        ]);
        // The third shape: the grid's `defaultFilters`, the same open bag. The key
        // retired in v18 (#11509): with no `filter` beside it the fallback WAS the
        // filter, so its retirement moves it onto `filter` — where the combinator
        // is the record-form conversion's TODO, at the door it moved to.
        const defaultsMixed = pageRow('deal_grid', [
            { type: 'object-grid', properties: { objectName: 'deal', defaultFilters: COMBINATOR } },
        ]);
        const { engine, tables } = makeStubEngine([mixedPage, bindingMixed, defaultsMixed]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        const props = report.rows.find((r) => r.name === 'deal_desk')!;
        expect(props.outcome).toBe('rewritten');
        expect(props.todos.map((t) => t.path)).toEqual(['pages[0].regions[0].components[1].properties.filter']);
        const binding = report.rows.find((r) => r.name === 'deal_room')!;
        expect(binding.outcome).toBe('failed');
        expect(binding.todos.map((t) => t.path)).toEqual(['pages[0].regions[0].components[1].dataSource.filter']);
        const defaults = report.rows.find((r) => r.name === 'deal_grid')!;
        expect(defaults.outcome).toBe('rewritten');
        expect(defaults.todos.map((t) => t.path)).toEqual(['pages[0].regions[0].components[0].properties.filter']);
        const storedDefaults = JSON.parse(metaRows(tables).find((r) => r.name === 'deal_grid')!.metadata);
        expect(storedDefaults.regions[0].components[0].properties.filter).toEqual(COMBINATOR);
        expect(storedDefaults.regions[0].components[0].properties).not.toHaveProperty('defaultFilters');

        // The rewritten row persisted its lossless half; the combinator is byte-identical.
        const stored = JSON.parse(metaRows(tables).find((r) => r.name === 'deal_desk')!.metadata);
        expect(stored.regions[0].components[0].properties.filter).toEqual([
            { field: 'stage', operator: 'equals', value: 'open' },
        ]);
        expect(stored.regions[0].components[1].properties.filter).toEqual(COMBINATOR);

        // Re-run: what is left of the rewritten row is its TODO — skipped, never canonical.
        const again = await protocol.migrateStoredMetadata({ apply: true, types: ['page'] });
        const rerun = again.rows.find((r) => r.name === 'deal_desk')!;
        expect(rerun.outcome).toBe('skipped');
        expect(rerun.todos).toHaveLength(1);
        expect(again.canonical).toBe(0);
    });
});

describe('migrateStoredMetadata — the decision review list: stored rows take first-match, and are LISTED, never rewritten (#15429, ruling C)', () => {
    // Maintainer ruling letter C on #15429: a stored decision with no
    // `conditions` list, no `mode` and two or more conditioned out-edges takes
    // the protocol-18 meaning (first match) on upgrade — no stored-row rewrite,
    // no cutoff, no read-path completion — and `os migrate meta --stored` lists
    // every such node, report only, so an operator can review candidates
    // before and after the upgrade.
    //
    // The hotcrm#1555 shape: both predicates hold for a confirmed lead.
    const OVERLAP = { a: "lead.status != 'suspected'", b: "lead.status == 'confirmed'" };
    const gatewayBody = (name: string, opts: {
        config?: Record<string, unknown>;
        b?: string;
        bType?: string;
        withDefault?: boolean;
        withLegacyPurge?: boolean;
    } = {}) => ({
        name,
        label: 'Lead Verdict',
        type: 'autolaunched',
        status: 'active',
        nodes: [
            // A second, unrelated pre-protocol shape the canonicalizer rewrites,
            // so an apply run DOES write this row — and must still write no `mode`.
            ...(opts.withLegacyPurge
                ? [{ id: 'purge', type: 'delete_record', label: 'Purge', config: { objectName: 'lead', filters: { status: 'stale' } } }]
                : []),
            { id: 'check', type: 'decision', label: 'Verdict?', ...(opts.config ? { config: opts.config } : {}) },
            { id: 'refuse', type: 'end', label: 'Refuse' },
            { id: 'convert', type: 'end', label: 'Convert' },
            ...(opts.withDefault ? [{ id: 'fallback', type: 'end', label: 'Fallback' }] : []),
        ],
        edges: [
            { id: 'e_refuse', source: 'check', target: 'refuse', condition: OVERLAP.a },
            {
                id: 'e_convert', source: 'check', target: 'convert',
                ...(opts.bType ? { type: opts.bType } : {}),
                ...(opts.b === '' ? {} : { condition: opts.b ?? OVERLAP.b }),
            },
            ...(opts.withDefault ? [{ id: 'e_fallback', source: 'check', target: 'fallback', isDefault: true }] : []),
        ],
    });
    const flowRow = (name: string, body: unknown, extra: Record<string, unknown> = {}) =>
        ({ type: 'flow', name, metadata: body, ...extra });
    /**
     * Stands in for `AutomationEngine.canonicalizeStoredFlow`, and answers what
     * the real seam answers for these bodies: it refuses the D2 entry by id, so
     * a two-branch decision comes back WITHOUT `mode`. It rewrites only the
     * legacy `filters` alias, so a row carrying one is a real rewrite.
     */
    const canonicalizeFlow = (_name: string, body: any) => {
        const purge = body?.nodes?.find((n: any) => n.id === 'purge');
        if (!purge || !('filters' in (purge.config ?? {}))) return { storable: body, notices: [] };
        return {
            storable: {
                ...body,
                nodes: body.nodes.map((n: any) => (n === purge
                    ? { ...n, config: { objectName: 'lead', filter: purge.config.filters } }
                    : n)),
            },
            notices: [{
                conversionId: 'flow-node-crud-filter-alias',
                surface: 'flow.node.config.filter',
                from: 'filters',
                to: 'filter',
                path: 'flows[0].nodes[0].config',
                message: 'filters → filter',
            }],
        };
    };

    it('a stored two-branch decision with no `mode` is LISTED — row, flow, node, label and path — and the row is canonical', async () => {
        const { engine, tables } = makeStubEngine([flowRow('lead_verdict', gatewayBody('lead_verdict'))]);
        const before = JSON.stringify(metaRows(tables));
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ canonicalizeFlow });

        expect(report.decisionModeReview).toEqual([{
            id: metaRows(tables)[0]!.id,
            name: 'lead_verdict',
            organizationId: null,
            packageId: null,
            state: 'active',
            nodeId: 'check',
            nodeLabel: 'Verdict?',
            path: 'nodes[0]',
        }]);
        // ON protocol: listed, not pending — the list moves no count and no verdict.
        expect(report).toMatchObject({ scanned: 1, canonical: 1, pending: 0, skipped: 0, failed: 0, rows: [] });
        expect(storedMigrationClean(report)).toBe(true);
        expect(JSON.stringify(metaRows(tables))).toBe(before);
    });

    it('`--apply` changes nothing for it: no rewrite, no history row, the stored bytes identical — and the list is the same', async () => {
        const { engine, tables } = makeStubEngine([flowRow('lead_verdict', gatewayBody('lead_verdict'))]);
        const before = JSON.stringify(metaRows(tables));
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true, canonicalizeFlow });

        expect(report.decisionModeReview.map((r) => `${r.name}:${r.nodeId}`)).toEqual(['lead_verdict:check']);
        expect(report).toMatchObject({ canonical: 1, rewritten: 0, failed: 0 });
        expect(historyRows(tables)).toHaveLength(0);
        expect(JSON.stringify(metaRows(tables))).toBe(before);
        expect(JSON.parse(metaRows(tables)[0]!.metadata).nodes[0]).not.toHaveProperty('config');
    });

    it('a row `--apply` DOES rewrite for another conversion persists no `mode` — the list never rides into the write', async () => {
        const { engine, tables } = makeStubEngine([flowRow('lead_verdict', gatewayBody('lead_verdict', { withLegacyPurge: true }))]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true, canonicalizeFlow });

        expect(report.rewritten).toBe(1);
        expect(report.rows[0]!.notices.map((n) => n.conversionId)).toEqual(['flow-node-crud-filter-alias']);
        const stored = JSON.parse(metaRows(tables)[0]!.metadata);
        expect(stored.nodes.find((n: any) => n.id === 'purge').config).toEqual({ objectName: 'lead', filter: { status: 'stale' } });
        expect(stored.nodes.find((n: any) => n.id === 'check')).not.toHaveProperty('config');
        expect(report.decisionModeReview.map((r) => `${r.nodeId}@${r.path}`)).toEqual(['check@nodes[1]']);
    });

    it('needs no engine: with no canonicalizer the flow row is `skipped` and its decision is STILL listed', async () => {
        const { engine } = makeStubEngine([flowRow('lead_verdict', gatewayBody('lead_verdict'))]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        expect(report.skipped).toBe(1);
        expect(report.rows[0]!.reason).toMatch(/no automation service/);
        expect(report.decisionModeReview.map((r) => r.nodeId)).toEqual(['check']);
    });

    it('lists a decision inside a loop body, judged against the region\'s own edges, at its region path', async () => {
        const body = {
            name: 'lead_sweep',
            label: 'Sweep',
            type: 'autolaunched',
            status: 'active',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                {
                    id: 'sweep', type: 'loop', label: 'Sweep',
                    config: {
                        collection: { dialect: 'cel', source: 'leads' },
                        iteratorVariable: 'lead',
                        body: {
                            nodes: [
                                { id: 'gate', type: 'decision' },
                                { id: 'x', type: 'end', label: 'X' },
                                { id: 'y', type: 'end', label: 'Y' },
                            ],
                            edges: [
                                { id: 'g1', source: 'gate', target: 'x', condition: OVERLAP.a },
                                { id: 'g2', source: 'gate', target: 'y', condition: { dialect: 'cel', source: OVERLAP.b } },
                            ],
                        },
                    },
                },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'sweep' }],
        };

        expect(collectDecisionModeReview(body)).toEqual([{ nodeId: 'gate', path: 'nodes[1].config.body.nodes[0]' }]);
    });

    it('CONTROLS — a declared `mode` (either member), one conditioned edge beside a default, a `conditions` list and a `fault` second edge are NOT listed', () => {
        expect(collectDecisionModeReview(gatewayBody('f', { config: { mode: 'exclusive' } }))).toEqual([]);
        expect(collectDecisionModeReview(gatewayBody('f', { config: { mode: 'inclusive' } }))).toEqual([]);
        expect(collectDecisionModeReview(gatewayBody('f', { b: '', withDefault: true }))).toEqual([]);
        expect(collectDecisionModeReview(gatewayBody('f', {
            config: { conditions: [{ label: 'Refuse', expression: OVERLAP.a }] },
        }))).toEqual([]);
        expect(collectDecisionModeReview(gatewayBody('f', { bType: 'fault' }))).toEqual([]);
        // …and the POSITIVE for the same builder, so the controls cannot pass vacuously.
        expect(collectDecisionModeReview(gatewayBody('f')).map((r) => r.nodeId)).toEqual(['check']);
    });

    it('ONE PREDICATE — the list is exactly what the `--from 17` chain writes `mode` at, through the same registry entry', () => {
        const body = gatewayBody('lead_verdict');
        const bodyBytes = JSON.stringify(body);

        const listed = collectDecisionModeReview(body).map((r) => `flows[0].${r.path}.config.mode`);
        const chain = applyMetaMigrations({ flows: [body] }, 17, 18);
        const written = chain.applied
            .filter((a) => a.conversionId === DECISION_MODE_REVIEW_CONVERSION_ID)
            .map((a) => a.path);

        expect(written).toEqual(['flows[0].nodes[0].config.mode']);
        expect(listed).toEqual(written);
        // The listing ran the entry and discarded its output: the body is untouched.
        expect(JSON.stringify(body)).toBe(bodyBytes);
    });

    it('the renderer prints the list with the one-line fix, beside — not instead of — the on-protocol verdict', async () => {
        const { engine } = makeStubEngine([flowRow('lead_verdict', gatewayBody('lead_verdict'), { state: 'draft' })]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const text = formatStoredMigrationReport(await protocol.migrateStoredMetadata({ canonicalizeFlow })).join('\n');

        expect(text).toMatch(/1 decision node\(s\) in 1 flow row\(s\) take the FIRST matching branch since protocol 18/);
        expect(text).toContain(`flow/lead_verdict [env-wide, draft] — decision 'check' "Verdict?" at nodes[0]`);
        expect(text).toContain("declare `mode: 'inclusive'`");
        expect(text).toMatch(/already on protocol/);
    });

    it('CONTROL — a run with nothing to review prints no review section', async () => {
        const { engine } = makeStubEngine([flowRow('lead_verdict', gatewayBody('lead_verdict', { config: { mode: 'exclusive' } }))]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ canonicalizeFlow });

        expect(report.decisionModeReview).toEqual([]);
        expect(formatStoredMigrationReport(report).join('\n')).not.toMatch(/FIRST matching branch/);
    });
});

describe('migrateStoredMetadata — the View All Fields review list: stored permission sets take the 19 meaning, and are LISTED, never rewritten (ruling A on #36055)', () => {
    // Maintainer ruling option A on #36055: a stored permission set whose
    // `objects` entry carries View All or Modify All and no `viewAllFields`
    // takes the protocol-19 meaning on upgrade (the bits widen records only and
    // cast no field vote) — no stored-row rewrite — and the upgrade text gives
    // operators a one-step check of which stored sets are affected. This is it.
    const setBody = (name: string, objects: Record<string, Record<string, unknown>>) => ({
        name,
        label: 'Ops Auditor',
        objects,
        fields: { 'ops_ticket.cost': { readable: false } },
    });
    /** View All alone, Modify All alone and the wildcard entry with both: all three listed. */
    const affected = () => setBody('ops_auditor', {
        ops_ticket: { allowRead: true, viewAllRecords: true },
        ops_asset: { allowRead: true, allowEdit: true, allowDelete: true, modifyAllRecords: true },
        '*': { allowRead: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true },
        ops_note: { allowRead: true, allowEdit: true },
    });
    const permissionRow = (name: string, body: unknown, extra: Record<string, unknown> = {}) =>
        ({ type: 'permission', name, metadata: body, ...extra });

    it('a stored set with View All / Modify All and no `viewAllFields` is LISTED — row, set, entry and bits — and the row is canonical', async () => {
        const { engine, tables } = makeStubEngine([permissionRow('ops_auditor', affected())]);
        const before = JSON.stringify(metaRows(tables));
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        const scope = { id: metaRows(tables)[0]!.id, name: 'ops_auditor', organizationId: null, packageId: null, state: 'active' };
        expect(report.viewAllFieldsReview).toEqual([
            { ...scope, object: 'ops_ticket', bits: ['viewAllRecords'] },
            { ...scope, object: 'ops_asset', bits: ['modifyAllRecords'] },
            { ...scope, object: '*', bits: ['viewAllRecords', 'modifyAllRecords'] },
        ]);
        // ON protocol: listed, not pending — the list moves no count and no verdict.
        expect(report).toMatchObject({ scanned: 1, canonical: 1, pending: 0, skipped: 0, failed: 0, rows: [] });
        expect(storedMigrationClean(report)).toBe(true);
        expect(JSON.stringify(metaRows(tables))).toBe(before);
    });

    it('`--apply` changes nothing for it: no rewrite, no history row, no `viewAllFields` written — and the list is the same', async () => {
        const { engine, tables } = makeStubEngine([permissionRow('ops_auditor', affected())]);
        const before = JSON.stringify(metaRows(tables));
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ apply: true });

        expect(report.viewAllFieldsReview.map((r) => `${r.name}:${r.object}`))
            .toEqual(['ops_auditor:ops_ticket', 'ops_auditor:ops_asset', 'ops_auditor:*']);
        expect(report).toMatchObject({ canonical: 1, rewritten: 0, failed: 0 });
        expect(historyRows(tables)).toHaveLength(0);
        expect(JSON.stringify(metaRows(tables))).toBe(before);
        expect(JSON.parse(metaRows(tables)[0]!.metadata).objects.ops_ticket).not.toHaveProperty('viewAllFields');
    });

    it('CONTROLS — `viewAllFields` declared either way, no record bypass, and a non-permission row are NOT listed', async () => {
        expect(collectViewAllFieldsReview(setBody('s', {
            ops_secret: { allowRead: true, viewAllRecords: true, viewAllFields: false },
            ops_report: { allowRead: true, modifyAllRecords: true, allowEdit: true, allowDelete: true, viewAllFields: true },
            ops_note: { allowRead: true, allowEdit: true, viewAllRecords: false },
        }))).toEqual([]);
        // A flow that happens to carry an `objects` map is not a permission set.
        const { engine } = makeStubEngine([{ type: 'flow', name: 'f', metadata: affected() }]);
        const report = await new ObjectStackProtocolImplementation(engine).migrateStoredMetadata();
        expect(report.viewAllFieldsReview).toEqual([]);
        // …and the POSITIVE for the same builder, so the controls cannot pass vacuously.
        expect(collectViewAllFieldsReview(affected()).map((r) => r.object)).toEqual(['ops_ticket', 'ops_asset', '*']);
    });

    it('an `objects` key holding a line terminator or a dot is still named, and the pass still answers a report', async () => {
        // `objects` is a record of arbitrary strings, so a stored key may hold any
        // of these. Each entry below carries a bypass bit and no `viewAllFields`,
        // so the conversion emits a path for every one of them.
        const keys = ['crm\nlead', 'crm\rlead', 'crm lead', 'crm lead', 'crm.lead'];
        const body = setBody('odd_keys', Object.fromEntries(keys.map((k) => [k, { allowRead: true, viewAllRecords: true }])));
        const { engine } = makeStubEngine([permissionRow('odd_keys', body)]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        expect(report.viewAllFieldsReview.map((r) => r.object)).toEqual(keys);
        expect(report.viewAllFieldsReview.every((r) => r.bits.join() === 'viewAllRecords')).toBe(true);
        expect(report).toMatchObject({ scanned: 1, canonical: 1, failed: 0 });
    });

    it('`--type` narrows it like every other part of the report: a run over flows alone lists no permission set', async () => {
        const { engine } = makeStubEngine([permissionRow('ops_auditor', affected())]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        expect((await protocol.migrateStoredMetadata({ types: ['flow'] })).viewAllFieldsReview).toEqual([]);
        expect((await protocol.migrateStoredMetadata({ types: ['permission'] })).viewAllFieldsReview).toHaveLength(3);
    });

    it('ONE PREDICATE — the list is exactly what the `--from 18` chain writes `viewAllFields` at, through the same registry entry', () => {
        const body = affected();
        const bodyBytes = JSON.stringify(body);

        const listed = collectViewAllFieldsReview(body).map((r) => `permissions[0].objects.${r.object}.viewAllFields`);
        const chain = applyMetaMigrations({ permissions: [body] }, 18, 19);
        const written = chain.applied
            .filter((a) => a.conversionId === VIEW_ALL_FIELDS_REVIEW_CONVERSION_ID)
            .map((a) => a.path);

        expect(written).toHaveLength(3);
        expect(listed).toEqual(written);
        // The listing ran the entry and discarded its output: the body is untouched.
        expect(JSON.stringify(body)).toBe(bodyBytes);
    });

    it('the renderer prints the list with the one-line fix, beside — not instead of — the on-protocol verdict', async () => {
        const { engine } = makeStubEngine([permissionRow('ops_auditor', affected(), { state: 'draft' })]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const text = formatStoredMigrationReport(await protocol.migrateStoredMetadata()).join('\n');

        expect(text).toMatch(/3 object entry\(ies\) in 1 stored permission set row\(s\) hold View All or Modify All and no `viewAllFields`/);
        expect(text).toContain("permission/ops_auditor [env-wide, draft] — objects entry 'ops_ticket' (viewAllRecords)");
        expect(text).toContain("permission/ops_auditor [env-wide, draft] — objects entry '*' (viewAllRecords, modifyAllRecords)");
        expect(text).toContain('add `viewAllFields: true` to the entry through the metadata API');
        expect(text).toMatch(/already on protocol/);
    });

    it('CONTROL — a run with nothing to review prints no review section', async () => {
        const { engine } = makeStubEngine([permissionRow('ops_auditor', setBody('ops_auditor', {
            ops_ticket: { allowRead: true, viewAllRecords: true, viewAllFields: true },
        }))]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        expect(report.viewAllFieldsReview).toEqual([]);
        expect(formatStoredMigrationReport(report).join('\n')).not.toMatch(/stored permission set row\(s\) hold View All/);
    });
});

describe('migrateStoredMetadata — the v18 stored shapes refused with no lossless rewrite are LISTED, never rewritten (#23269, #23270, #23271)', () => {
    // Each of these rows reads as on protocol to every conversion — nothing
    // rewrites it — while the parse or the boot refuses it after the upgrade.
    // Before the refused-shape list, the preview counted each one `canonical`.
    // The retired view-level provider, spelled through a constant (a tree-scoped
    // absence pin in @objectstack/spec reads `provider: 'api'` literals).
    const API = 'api' as const;
    const cbpObject = (name: string, fields: Record<string, unknown>) => ({
        type: 'object',
        name,
        metadata: { name, label: name, sharingModel: 'controlled_by_parent', fields: { title: { type: 'text', label: 'Title' }, ...fields } },
    });
    const md = (reference: string, extra: Record<string, unknown> = {}) => ({ type: 'master_detail', label: reference, reference, ...extra });
    const crudFlow = (name: string, operand: unknown) => ({
        type: 'flow',
        name,
        metadata: {
            name,
            label: name,
            type: 'autolaunched',
            status: 'active',
            nodes: [{ id: 'get', type: 'get_record', label: 'Get', config: { objectName: 'lead', filter: { id: operand } } }],
            edges: [],
        },
    });
    /** Stands in for `AutomationEngine.canonicalizeStoredFlow`: the same chain, the same TODO sink. */
    const canonicalizeFlow = (_name: string, body: unknown) => {
        const todos: ConversionTodoNotice[] = [];
        const storable = applyConversionsToFlow(body, { includeRetired: true, onTodo: (t) => todos.push(t) });
        return { storable, notices: [], todos };
    };

    it('#23270 — each refused controlled_by_parent shape is listed by object; a conforming object is counted canonical', async () => {
        // [ADR-0055 §1 as amended · #30905 ruling A] `crm_false` — its only
        // `master_detail` declared `required: false` — is an optional master
        // now, so it is counted canonical beside `crm_ok`, no longer listed.
        // Its twin `crm_two` (two masters) still is.
        const { engine, tables } = makeStubEngine([
            cbpObject('crm_two', { quote: md('crm_quote', { required: true }), order: md('crm_order', { required: true }) }),
            cbpObject('crm_none', {}),
            cbpObject('crm_lookup', { quote: { type: 'lookup', label: 'Quote', reference: 'crm_quote', required: true } }),
            cbpObject('crm_false', { quote: md('crm_quote', { required: false }) }),
            cbpObject('crm_ok', { quote: md('crm_quote', { required: true }) }),
        ]);
        const before = JSON.stringify(metaRows(tables));
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        expect(report.canonical).toBe(2);
        expect(report.rows.map((r) => [r.name, r.outcome, r.todos.map((t) => [t.conversionId, t.path])])).toEqual([
            ['crm_two', 'skipped', [['cbp-master-relation-tiers-retired', 'objects[0].fields']]],
            ['crm_none', 'skipped', [['cbp-master-relation-tiers-retired', 'objects[0].sharingModel']]],
            ['crm_lookup', 'skipped', [['cbp-master-relation-tiers-retired', 'objects[0].sharingModel']]],
        ]);
        const text = formatStoredMigrationReport(report).join('\n');
        expect(text).toContain('object/crm_two [env-wide]');
        expect(text).toContain('TODO cbp-master-relation-tiers-retired:');
        expect(text).toMatch(/which of them is the master is the owner's choice: the upgrade never picks one/);
        expect(text).toMatch(/☐ TODO: 3 site\(s\) in 3 row\(s\) are left as stored/);
        // Listed, never written — on --apply too. Protocol 19 serves each of
        // the three invalid, so the run is not clean (#38923): the verdict and
        // the runtime's own predicate agree, and each row's line names it.
        expect(report.servedInvalid).toBe(3);
        expect(report.rows.every((r) => r.servedInvalid !== undefined)).toBe(true);
        expect(storedMigrationClean(report)).toBe(false);
        const applied = await protocol.migrateStoredMetadata({ apply: true });
        expect(applied.rewritten).toBe(0);
        expect(JSON.stringify(metaRows(tables))).toBe(before);
        expect(historyRows(tables)).toHaveLength(0);
    });

    it('#23271 — a view bound to the retired API source is listed by view, without its headers; another provider is canonical', async () => {
        const apiView = {
            type: 'view',
            name: 'partner_cases',
            metadata: {
                object: 'crm_case',
                list: {
                    type: 'grid',
                    columns: ['name'],
                    data: { provider: API, read: { url: 'https://partner.example.com/cases', headers: { Authorization: 'Bearer s3cr3t' } } },
                },
            },
        };
        const objectView = {
            type: 'view',
            name: 'open_cases',
            metadata: { object: 'crm_case', list: { type: 'grid', columns: ['name'], data: { provider: 'object', object: 'crm_case' } } },
        };
        const { engine } = makeStubEngine([apiView, objectView]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        expect(report.canonical).toBe(1);
        expect(report.rows).toHaveLength(1);
        const row = report.rows[0]!;
        expect(row).toMatchObject({ type: 'view', name: 'partner_cases', outcome: 'skipped' });
        expect(row.todos.map((t) => [t.conversionId, t.path])).toEqual([['view-data-api-provider-retired', 'views[0].list.data']]);
        const text = formatStoredMigrationReport(report).join('\n');
        expect(text).toContain('view/partner_cases [env-wide]');
        expect(text).toMatch(/No mechanical move: the replacement is a `dataSource` binding on a page component/);
        expect(text).not.toContain('s3cr3t');
    });

    it('#23317 — a page whose component binds the retired API source in its data prop is listed by page and component, without its headers', async () => {
        const block = (type: string, data: unknown) => ({ id: 'cases', type, properties: { objectName: 'crm_case', data } });
        const page = (name: string, data: unknown) => ({
            type: 'page',
            name,
            metadata: { name, label: name, type: 'app', regions: [{ name: 'main', components: [block('object-grid', data)] }] },
        });
        const { engine, tables } = makeStubEngine([
            page('partner_page', { provider: API, read: { url: 'https://partner.example.com/cases', headers: { Authorization: 'Bearer s3cr3t' } } }),
            page('case_page', { provider: 'object', object: 'crm_case' }),
        ]);
        const before = JSON.stringify(metaRows(tables));
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata();

        expect(report.canonical).toBe(1);
        expect(report.rows.map((r) => [r.type, r.name, r.outcome, r.todos.map((t) => [t.conversionId, t.path])])).toEqual([
            ['page', 'partner_page', 'skipped', [['view-data-api-provider-retired', 'pages[0].regions[0].components[0].properties.data']]],
        ]);
        const text = formatStoredMigrationReport(report).join('\n');
        expect(text).toContain('page/partner_page [env-wide]');
        expect(text).toContain('The `object-grid` component `cases` of page `partner_page`');
        expect(text).not.toContain('s3cr3t');
        // Listed, never written.
        expect(storedMigrationClean(report)).toBe(true);
        const applied = await protocol.migrateStoredMetadata({ apply: true });
        expect(applied.rewritten).toBe(0);
        expect(JSON.stringify(metaRows(tables))).toBe(before);
    });

    it('#23269 — a flow whose CRUD filter operand is a {…} token is listed by flow and node; the CEL form is canonical', async () => {
        const { engine, tables } = makeStubEngine([
            crudFlow('fd_refused_filter', '{record.id}'),
            crudFlow('fd_cel_filter', { dialect: 'cel', source: 'record.id' }),
        ]);
        const before = JSON.stringify(metaRows(tables));
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({ canonicalizeFlow });

        expect(report.canonical).toBe(1);
        expect(report.rows).toHaveLength(1);
        const row = report.rows[0]!;
        expect(row).toMatchObject({ type: 'flow', name: 'fd_refused_filter', outcome: 'skipped', notices: [] });
        expect(row.todos.map((t) => [t.conversionId, t.path, t.from])).toEqual([
            ['flow-value-slot-template-dialect-refused', 'flows[0].nodes[0].config.filter.id', JSON.stringify('{record.id}')],
        ]);
        const text = formatStoredMigrationReport(report).join('\n');
        expect(text).toContain('flow/fd_refused_filter [env-wide]');
        expect(text).toContain("Flow `fd_refused_filter`, node 'get' (get_record), get_record filter operand at config.filter.id");
        expect(text).toContain('registerFlow refuses the flow: it is not registered at boot and never runs');
        // Listed, never written.
        const applied = await protocol.migrateStoredMetadata({ apply: true, canonicalizeFlow });
        expect(applied.rewritten).toBe(0);
        expect(JSON.stringify(metaRows(tables))).toBe(before);
    });

    it('a flow canonicalizer that reports no `todos` still fits the contract, and reads as none', async () => {
        const { engine } = makeStubEngine([crudFlow('fd_refused_filter', '{record.id}')]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const report = await protocol.migrateStoredMetadata({
            canonicalizeFlow: (_n, body) => ({ storable: body, notices: [] }),
        });

        expect(report.canonical).toBe(1);
        expect(report.rows).toEqual([]);
    });
});

describe('migrateStoredMetadata — a row that names a field the platform no longer adds', () => {
    const FIELD = 'owning_business_unit_id';
    const ruleRow = {
        type: 'permission',
        name: 'unit_reader',
        metadata: {
            name: 'unit_reader',
            label: 'Unit reader',
            objects: { crm_quote: { allowRead: true } },
            rowLevelSecurity: [
                { name: 'unit', object: 'crm_quote', operation: 'select', using: `${FIELD} in current_user.org_user_ids` },
            ],
        },
    };
    /** `ruleRow` over a registry that serves `crm_quote` with `fields`; without `fields` it serves no such object. */
    function stored(fields?: Record<string, unknown>) {
        const made = makeStubEngine([ruleRow]);
        const quote = fields && { name: 'crm_quote', fields };
        made.engine.registry.getObject = (name: string) => (name === 'crm_quote' ? quote : undefined);
        made.engine.registry.getAllObjects = () => (quote ? [quote] : []);
        return { ...made, protocol: new ObjectStackProtocolImplementation(made.engine) };
    }

    it('lists the row with its place, is not clean, and no run rewrites it', async () => {
        const { protocol, tables } = stored({ status: { type: 'text' } });
        const before = JSON.stringify(metaRows(tables));

        const preview = await protocol.migrateStoredMetadata();
        expect(preview.retiredFieldReferences).toEqual([{
            id: 'r_1', type: 'permission', name: 'unit_reader', organizationId: null, packageId: null, state: 'active',
            field: FIELD, path: 'rowLevelSecurity[0].using', object: 'crm_quote', status: 'missing',
        }]);
        expect(storedMigrationClean(preview)).toBe(false);
        const text = formatStoredMigrationReport(preview).join('\n');
        expect(text).toContain(`permission/unit_reader [env-wide] id=r_1 — rowLevelSecurity[0].using: \`${FIELD}\` on \`crm_quote\``);
        expect(text).toContain('Use the unit field your app declares');

        const applied = await protocol.migrateStoredMetadata({ apply: true });
        expect(applied.retiredFieldReferences).toHaveLength(1);
        expect(JSON.stringify(metaRows(tables))).toBe(before);
    });

    it('is clean and silent when the object declares the field itself', async () => {
        const { protocol } = stored({ [FIELD]: { type: 'lookup', reference: 'sys_business_unit' } });
        const report = await protocol.migrateStoredMetadata();
        expect(report.retiredFieldReferences).toEqual([]);
        expect(storedMigrationClean(report)).toBe(true);
        expect(formatStoredMigrationReport(report).join('\n')).not.toContain(FIELD);
    });

    it('says an object it cannot read was not judged, and is not clean', async () => {
        const { protocol } = stored();
        const report = await protocol.migrateStoredMetadata();
        expect(report.retiredFieldReferences?.[0]).toMatchObject({ object: 'crm_quote', status: 'unread' });
        expect(storedMigrationClean(report)).toBe(false);
        expect(formatStoredMigrationReport(report).join('\n')).toContain('were NOT judged');
    });

    it('stays clean for the one place no edit could clear: a flow record of an unnamed object', () => {
        const row = { id: 'r', type: 'flow', name: 'f', organizationId: null, packageId: null, state: 'active' as const };
        const report = {
            apply: false, protocol: '19.0.0', scanned: 1, canonical: 1, pending: 0, rewritten: 0, skipped: 0, failed: 0,
            servedInvalid: 0, rows: [], decisionModeReview: [], viewAllFieldsReview: [],
            retiredFieldReferences: [{ ...row, field: FIELD, path: 'edges[0].condition', object: null, status: 'unread' as const }],
        };
        expect(storedMigrationClean(report)).toBe(true);
        expect(formatStoredMigrationReport(report).join('\n')).toContain('edges[0].condition');
    });
});
