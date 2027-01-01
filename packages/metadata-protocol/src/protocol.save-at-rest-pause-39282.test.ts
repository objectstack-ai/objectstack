// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39282 — the at-rest tolerance of the two durable-pause rules (#38875
 * sequential, #38838 concurrent) is a LOAD posture only. Every write door of
 * `saveMetaItem` still refuses a flow carrying either shape, 422
 * `INVALID_METADATA` at the edge the rule anchors, and writes nothing:
 *
 * - a CREATE (no row at the address),
 * - a RE-SAVE of a stored row that carries the shape (the row the boot now
 *   arms at rest — its next save is refused until it is rewritten),
 * - a Studio DRAFT over that stored active row,
 * - the MCP `save_metadata_draft` door's request (`mode: 'draft'`,
 *   `writeFace: 'meta-dispatch'`, `surface: 'mcp'`), as `mcp-authoring.ts` builds it.
 *
 * Each runs under three canonicalizer postures, because `protocol-save.ts`
 * falls back to the raw body when the canonicalizer throws or is absent:
 * no automation service; a canonicalizer that parses as the engine's
 * `canonicalizeStoredFlow` does (strict unless told otherwise, so it throws on
 * the shape and the door judges the raw body); and one that parses AT REST and
 * hands the body back — the door's own schema gate is still the arbiter.
 *
 * Harness: the stub repository engine of `protocol.save-flow-canonicalization.test.ts`.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    assertEngineDeleteDispatch,
    assertEngineUpdateDispatch, assertEngineFindOnePredicate, hashSpec,
} from '@objectstack/metadata-core';
import { FlowSchema, parseWithPosture, type ParsePosture } from '@objectstack/spec/automation';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

const NAME = 'quote_generation';
const screen = (id: string) => ({ id, type: 'screen', label: id, config: { fields: [{ name: 'note', label: 'Note', type: 'text' }] } });

/** HotCRM 7.0.1's `quote_generation`: two complementary CEL edges (sequential), or the same two unconditional (concurrent). */
function hotcrmShape(edges: 'complementary' | 'unconditional') {
    const conditions = edges === 'complementary'
        ? [{ condition: 'skippedCount == 0' }, { condition: '!(skippedCount == 0)' }]
        : [{}, {}];
    return {
        name: NAME,
        label: 'Generate Quote',
        type: 'screen',
        variables: [{ name: 'skippedCount', type: 'number', isInput: false, isOutput: false, defaultValue: 0 }],
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'notify_owner', type: 'assignment', label: 'Notify owner', config: {} },
            screen('result'),
            screen('result_partial'),
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'notify_owner' },
            { id: 'e6', source: 'notify_owner', target: 'result', ...conditions[0] },
            { id: 'e16', source: 'notify_owner', target: 'result_partial', ...conditions[1] },
        ],
    };
}

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
}

function keyOf(w: Record<string, unknown>) {
    return `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}`;
}

/** The engine surface the repository write path touches. */
function makeStubEngine() {
    // ⚠️ Keyed BY TABLE, and that is a correctness property of this harness
    // rather than tidiness. One flat row map answers a read of `sys_metadata`
    // with rows the protocol wrote to `sys_metadata_history` and
    // `sys_metadata_commit`: a DRAFT save appends a history row carrying no
    // `state`, the declared `defaultValue: 'active'` modelled below fills it
    // in, and the draft comes back as an ACTIVE metadata row. Measured in
    // #16223, where one assertion's polarity was the only thing that caught it.
    const tables = new Map<string, Map<string, Row>>();
    const tableOf = (table: string): Map<string, Row> => {
        const existing = tables.get(table);
        if (existing) return existing;
        const created = new Map<string, Row>();
        tables.set(table, created);
        return created;
    };
    /** The store table these tests assert on; the journals get their own. */
    const rows = tableOf('sys_metadata');
    let nextId = 0;
    const findRow = (table: string, w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of tableOf(table)) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        for (const [k, r] of tableOf(table)) {
            if (w.type !== undefined && r.type !== w.type) continue;
            if (w.name !== undefined && r.name !== w.name) continue;
            if (w.organization_id !== undefined && r.organization_id !== w.organization_id) continue;
            if (w.state !== undefined && r.state !== w.state) continue;
            return { key: k, row: r };
        }
        return null;
    };
    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            return findRow(table, opts.where)?.row ?? null;
        },
        async find(table: string, opts: { where?: Record<string, unknown>; limit?: number }) {
            const where = opts?.where ?? {};
            const rows = Array.from(tableOf(table).values()).filter((r) => Object.entries(where)
                .every(([k, v]) => v === undefined || whereValueMatches((r as unknown as Record<string, unknown>)[k], v)));
            return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            const row = { id: `r_${nextId}`, ...(data as any) } as Row;
            tableOf(table).set(keyOf(data), row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(table, opts.where);
            if (!found) return { id: null };
            tableOf(table).set(found.key, { ...found.row, ...(data as any) });
            return { id: found.row.id };
        },
        async delete(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const found = findRow(table, opts.where);
            if (!found) return { deleted: 0 };
            tableOf(table).delete(found.key);
            return { deleted: 1 };
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => {},
            registerObject: () => {},
        },
    };
    return { engine, rows };
}

/** [#24371] One `where` value as the store reads it: `{ $in: [...] }` (the by-name read's both-spellings `type`) or equality. */
const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;


function makeProtocol(services: Map<string, any>) {
    const { engine, rows } = makeStubEngine();
    const protocol = new ObjectStackProtocolImplementation(engine, () => services);
    return { protocol, rows, engine };
}

async function seedStoredFlow(engine: any, body: Record<string, unknown>) {
    await engine.insert('sys_metadata', {
        type: 'flow', name: NAME, organization_id: null, package_id: null, state: 'active',
        metadata: JSON.stringify(body), checksum: hashSpec(body, 'flow'), version: 1,
    });
}

/** As `AutomationEngine.canonicalizeStoredFlow` parses: `posture` defaults to strict, a refused parse throws. */
const enginePostured = (forced?: ParsePosture) => (_name: string, body: any, options: { posture?: ParsePosture } = {}) => {
    const verdict = parseWithPosture(FlowSchema, body, forced ?? options.posture ?? 'strict');
    if (!verdict.success) throw verdict.error;
    return { storable: body, notices: [] };
};

const CANONICALIZERS = [
    ['no automation service', () => new Map<string, any>()],
    ['the engine\'s canonicalizer (strict by default: throws, the door judges the raw body)', () => new Map<string, any>([['automation', { canonicalizeStoredFlow: enginePostured() }]])],
    ['a canonicalizer that parses at rest and hands the body back', () => new Map<string, any>([['automation', { canonicalizeStoredFlow: enginePostured('at-rest') }]])],
] as const;

const DOORS = [
    ['create', false, {}],
    ['re-save of the stored row', true, {}],
    ['Studio draft over the stored row', true, { mode: 'draft' }],
    ['MCP save_metadata_draft', true, { mode: 'draft', writeFace: 'meta-dispatch', surface: 'mcp' }],
] as const;

const SHAPES = [
    ['sequential (#38875)', 'complementary', 'edges.1'],
    ['concurrent (#38838)', 'unconditional', 'edges.2'],
] as const;

async function refusalOf(promise: Promise<unknown>) {
    try {
        await promise;
    } catch (err) {
        return err as { code?: unknown; status?: unknown; message?: string; issues?: Array<{ path: string; message?: string }> };
    }
    throw new Error('expected the save to be refused');
}

describe.each(SHAPES)('the %s shape: every write door still refuses it (#39282)', (_label, edges, anchor) => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
    afterEach(() => { warn.mockRestore(); });

    describe.each(CANONICALIZERS)('with %s', (_c, services) => {
        it.each(DOORS)('%s: 422 INVALID_METADATA at the anchoring edge, nothing written', async (_door, seeded, extra) => {
            const { protocol, rows, engine } = makeProtocol(services());
            const body = hotcrmShape(edges);
            if (seeded) await seedStoredFlow(engine, body);
            const before = [...rows.values()].map((r) => ({ ...r }));

            const err = await refusalOf((protocol as any).saveMetaItem({ type: 'flow', name: NAME, item: body, ...extra }));

            expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
            const issue = (err.issues ?? []).find((i) => i.path === anchor);
            expect(issue, JSON.stringify(err.issues)).toBeDefined();
            expect(issue!.message).toContain('parks the run');
            expect([...rows.values()]).toEqual(before);
        });
    });
});

describe('an approver with the retired `organization`: every write door refuses it, also over a stored flow that carries it', () => {
    const body = {
        name: NAME, label: 'Claim approval', type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'position', value: 'cfo', organization: '$root' }] } },
            { id: 'done', type: 'end', label: 'Done' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'review' },
            { id: 'e2', source: 'review', target: 'done', label: 'approve' },
            { id: 'e3', source: 'review', target: 'done', label: 'reject' },
        ],
    };

    describe.each(CANONICALIZERS)('with %s', (_c, services) => {
        it.each(DOORS)('%s: 422 INVALID_METADATA at the approver, nothing written', async (_door, seeded, extra) => {
            const { protocol, rows, engine } = makeProtocol(services());
            if (seeded) await seedStoredFlow(engine, body);
            const before = [...rows.values()].map((r) => ({ ...r }));
            const err = await refusalOf((protocol as any).saveMetaItem({ type: 'flow', name: NAME, item: body, ...extra }));
            expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
            const issue = (err.issues ?? []).find((i) => i.path === 'nodes.1.config.approvers.0.organization');
            expect(issue?.message, JSON.stringify(err.issues)).toContain('Delete `organization` from this approver');
            expect([...rows.values()]).toEqual(before);
        });
    });
});
