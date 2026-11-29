// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 item 7, #37766 slice N45] `addAuthoringGate`: a gate added beside a
 * type's owner gate (`registerAuthoringGate`). It runs after the owner gate,
 * in the order the gates were added, on every write the owner gate runs on,
 * and also when a draft is promoted to `active`, which the owner gate does not
 * run on. The single slot and its replace rule stay as published.
 *
 * The harness (a table-keyed stub engine and the approval flow bodies) is the
 * one `protocol.runtime-authoring-gate.test.ts` drives the save and publish
 * doors with, copied so the two files move apart.
 */

import { describe, expect, it, vi } from 'vitest';
// Pay the lazy `@objectstack/lint` load during collection, not inside a clocked case.
import '@objectstack/lint';
import {
    assertEngineDeleteDispatch,
    assertEngineUpdateDispatch,
    assertEngineFindOnePredicate,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import type { MetadataAuthoringChannel } from './protocol.js';

const INSTALLED_PACKAGES: ReadonlySet<string> = new Set(['app.fx']);
const installedPackage = (id: string) => (INSTALLED_PACKAGES.has(id) ? { manifest: { id } } : undefined);

/** The issue's body. Zod-valid: `approvers[].value` is just a string to the schema. */
const brokenApprovalFlow = () => ({
    name: 'leave_approval',
    label: 'Leave Approval',
    type: 'autolaunched',
    status: 'active',
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        {
            id: 'approve',
            type: 'approval',
            label: 'Approve',
            config: { approvers: [{ type: 'expression', value: 'record.owner ==' }] },
        },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'approve' }],
});

/** The same flow with an approver expression that parses and uses a legal root. */
const validApprovalFlow = () => {
    const flow = brokenApprovalFlow();
    flow.nodes[1]!.config = {
        approvers: [{ type: 'expression', value: 'current.owner' }],
    } as any;
    return flow;
};

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
}

const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}`;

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
        async find(table: string, opts: { where: Record<string, unknown>; limit?: number }) {
            // Every stated key of the `where` is matched (`$in` or equality), then the bound.
            const matched = Array.from(tableOf(table).values()).filter((r) =>
                Object.entries(opts.where).every(([k, v]) => v === undefined || whereValueMatches((r as unknown as Record<string, unknown>)[k], v)));
            return typeof opts?.limit === 'number' ? matched.slice(0, opts.limit) : matched;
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
        // [#30635] A publish syncs the object's storage, and a refused sync
        // rides the answer's `advisories`. This double's sync succeeds, so the
        // advisories these pins read are the gate's alone.
        async syncObjectSchema() {
            return true;
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => {},
            registerObject: () => {},
            // The live object universe the rules resolve names against — the
            // input `os lint` cannot have and this surface can (#4463 D2).
            listItems: (type: string) =>
                type === 'object'
                    ? [{ name: 'leave_request', fields: { owner: { type: 'text' } } }]
                    : [],
            getItem: () => undefined,
            getPackage: installedPackage as (id: string) => { manifest: Record<string, unknown> } | undefined,
        },
    };
    return { engine, rows };
}

/** [#24371] One `where` value as the store reads it: `{ $in: [...] }` (the by-name read's both-spellings `type`) or equality. */
const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

function makeProtocolOn(authoringChannel?: MetadataAuthoringChannel) {
    const { engine, rows } = makeStubEngine();
    const protocol = authoringChannel === undefined
        ? new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_test')
        : new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_test', authoringChannel);
    return { protocol: protocol as any, rows };
}

const flowRows = (rows: Map<string, Row>) => Array.from(rows.values()).filter((r) => r.type === 'flow');

const gateEvent = (over: Record<string, unknown> = {}) => ({
    type: 'object', name: 'crm_account', state: 'active' as const, body: { sharingModel: 'private' }, ...over,
});

describe('addAuthoringGate: a gate beside the owner gate (#37766)', () => {
    it('runs after the owner gate, and the added gates run in the order they were added', async () => {
        const { protocol } = makeProtocolOn();
        const order: string[] = [];
        protocol.addAuthoringGate('object', () => { order.push('added-1'); });
        protocol.registerAuthoringGate('object', () => { order.push('owner'); });
        protocol.addAuthoringGate('object', () => { order.push('added-2'); });
        await protocol.runAuthoringGate(gateEvent());
        expect(order).toEqual(['owner', 'added-1', 'added-2']);
    });

    it('hands every gate the same context: type, name, state, body, locales and package', async () => {
        const { protocol } = makeProtocolOn();
        const seen: any[] = [];
        protocol.registerAuthoringGate('object', (ctx: any) => { seen.push(ctx); });
        protocol.addAuthoringGate('object', (ctx: any) => { seen.push(ctx); });
        await protocol.runAuthoringGate(gateEvent({ state: 'draft', userTextLocales: ['zh-CN', ''], packageId: 'app.fx' }));
        expect(seen).toHaveLength(2);
        expect(seen[1]).toMatchObject({
            type: 'object', name: 'crm_account', state: 'draft', body: { sharingModel: 'private' },
            isArtifactBacked: false, userTextLocales: ['zh-CN'], packageId: 'app.fx',
        });
        expect(seen[1]).toEqual(seen[0]);
    });

    it('does not displace the owner gate, and a second owner registration still replaces only the owner', async () => {
        const { protocol } = makeProtocolOn();
        const first = vi.fn(); const second = vi.fn(); const added = vi.fn();
        protocol.registerAuthoringGate('object', first);
        protocol.addAuthoringGate('object', added);
        protocol.registerAuthoringGate('object', second);
        await protocol.runAuthoringGate(gateEvent());
        expect(first).not.toHaveBeenCalled();
        expect(second).toHaveBeenCalledTimes(1);
        expect(added).toHaveBeenCalledTimes(1);
    });

    it('runs with no owner gate registered, and a plural type resolves to the singular', async () => {
        const { protocol } = makeProtocolOn();
        const added = vi.fn();
        protocol.addAuthoringGate('flows', added);
        await protocol.runAuthoringGate(gateEvent({ type: 'flow', name: 'f' }));
        expect(added).toHaveBeenCalledTimes(1);
    });

    it('a throw of an added gate PROPAGATES with its status and code', async () => {
        const { protocol } = makeProtocolOn();
        protocol.addAuthoringGate('object', () => {
            const err: any = new Error('refused');
            err.code = 'VALIDATION_FAILED'; err.status = 400;
            throw err;
        });
        await expect(protocol.runAuthoringGate(gateEvent())).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
    });

    it('a throw of the owner gate stops the write before any added gate runs', async () => {
        const { protocol } = makeProtocolOn();
        const added = vi.fn();
        protocol.registerAuthoringGate('object', () => { throw Object.assign(new Error('owner'), { status: 403 }); });
        protocol.addAuthoringGate('object', added);
        await expect(protocol.runAuthoringGate(gateEvent())).rejects.toMatchObject({ status: 403 });
        expect(added).not.toHaveBeenCalled();
    });
});

describe('addAuthoringGate through the save and publish doors (#37766)', () => {
    it('a draft save runs the added gate with state draft, and an active save with state active', async () => {
        const { protocol } = makeProtocolOn();
        const states: string[] = [];
        protocol.addAuthoringGate('flow', (ctx: any) => { states.push(ctx.state); });
        await protocol.saveMetaItem({ type: 'flow', name: 'leave_approval', item: validApprovalFlow(), mode: 'draft' });
        await protocol.saveMetaItem({ type: 'flow', name: 'leave_approval', item: validApprovalFlow() });
        expect(states).toEqual(['draft', 'active']);
    });

    it('the promotion of a draft runs the added gate with state active, and not the owner gate', async () => {
        const { protocol } = makeProtocolOn();
        const owner: string[] = [];
        const added: Array<{ state: string; name: string }> = [];
        protocol.registerAuthoringGate('flow', (ctx: any) => { owner.push(ctx.state); });
        protocol.addAuthoringGate('flow', (ctx: any) => { added.push({ state: ctx.state, name: ctx.name }); });
        await protocol.saveMetaItem({ type: 'flow', name: 'leave_approval', item: validApprovalFlow(), mode: 'draft' });
        const result = await protocol.publishMetaItem({ type: 'flow', name: 'leave_approval' });
        expect(result.success).toBe(true);
        expect(owner, 'the owner gate ran at the draft save only').toEqual(['draft']);
        expect(added).toEqual([{ state: 'draft', name: 'leave_approval' }, { state: 'active', name: 'leave_approval' }]);
    });

    it('a throw of the added gate at promotion refuses the publish before it writes', async () => {
        const { protocol, rows } = makeProtocolOn();
        protocol.addAuthoringGate('flow', (ctx: any) => {
            if (ctx.state !== 'active') return;
            throw Object.assign(new Error('VALIDATION_FAILED: refused'), { code: 'VALIDATION_FAILED', status: 400 });
        });
        await protocol.saveMetaItem({ type: 'flow', name: 'leave_approval', item: validApprovalFlow(), mode: 'draft' });
        const err = await protocol.publishMetaItem({ type: 'flow', name: 'leave_approval' }).catch((e: any) => e);
        expect(err).toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
        expect(flowRows(rows).map((r) => r.state), 'no active row').not.toContain('active');
    });

    it('hands the gates a package publish\'s other object and flow drafts, and nothing on a write that has none', async () => {
        const { protocol } = makeProtocolOn();
        const seen: any[] = [];
        protocol.addAuthoringGate('object', (ctx: any) => { seen.push(ctx); });
        const pending = { objects: [{ name: 'crm_account' }], flows: [{ name: 'f1', nodes: [] }], permissions: [{ name: 'p' }] };
        await protocol.runAuthoringGate(gateEvent({ pending }));
        await protocol.runAuthoringGate(gateEvent());
        expect(seen[0].pending).toEqual({ objects: pending.objects, flows: pending.flows });
        expect(seen[1]).not.toHaveProperty('pending');
    });

    it('a declared package-author channel runs no added gate, at save or at promotion', async () => {
        const { protocol } = makeProtocolOn('package-author');
        const added = vi.fn();
        protocol.addAuthoringGate('flow', added);
        await protocol.saveMetaItem({ type: 'flow', name: 'leave_approval', item: validApprovalFlow(), mode: 'draft' });
        await protocol.publishMetaItem({ type: 'flow', name: 'leave_approval' });
        expect(added).not.toHaveBeenCalled();
    });
});
