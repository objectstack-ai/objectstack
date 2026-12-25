// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0109 amendment, the M2 row's publish half; ruled A′ on
 * objectstack#40552] A tool record saved in an environment is judged at
 * publish by the rule `os validate` runs on project files.
 *
 * Through the real save, publish and batch doors over a stub engine whose
 * registry lists each package's items with the `_packageId` stamp a code
 * package's items carry, and whose `sys_metadata` double holds stored rows.
 * What is pinned: the host's read on a `tool` write (registry and stored rows
 * folded, bucketed by package, the pair's base app read beside its pair), the
 * batch's own action drafts joining it, the G-f listing fed from the same
 * read, the verdict equal to the CLI's on the same packages, and the two
 * cases where nothing is judged (a host that cannot list says so; a write
 * bound to no package is the tool-record door's to refuse at call time).
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { validateAiToolRecords } from '@objectstack/lint';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { TOOL_RECORD_BINDING_UNJUDGED } from './protocol-tool-record-targets.js';

type Rec = Record<string, any>;

const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const SIBLING = 'com.acme.billing';
/** A base app installed but declaring nothing, and its pair. */
const EMPTY_BASE = 'com.acme.blank';
const EMPTY_PAIR = 'com.acme.blank.custom';
/** A pair whose base app is not installed on this host. */
const ORPHAN_PAIR = 'com.acme.gone.custom';
const MANIFESTS: Record<string, Rec> = {
    [BASE]: { type: 'app', dependencies: {}, version: '3.2.0', namespace: 'acme' },
    [PAIR]: { type: 'module', dependencies: { [BASE]: '^3' }, version: '0.1.0', namespace: 'acme_custom' },
    [SIBLING]: { type: 'app', dependencies: {}, version: '1.0.0', namespace: 'billing' },
    [EMPTY_BASE]: { type: 'app', dependencies: {}, version: '1.0.0', namespace: 'blank' },
    [EMPTY_PAIR]: { type: 'module', dependencies: { [EMPTY_BASE]: '^1' }, version: '0.1.0', namespace: 'blank_custom' },
    [ORPHAN_PAIR]: { type: 'module', dependencies: { 'com.acme.gone': '^1' }, version: '0.1.0', namespace: 'gone_custom' },
};

/** What the code packages ship, as their bodies: the CLI's per-package pass reads these. */
const BODIES: Record<string, Rec> = {
    [BASE]: {
        objects: [{
            name: 'crm_case',
            fields: { subject: { type: 'text', required: true } },
            actions: [{ name: 'close_case', label: 'Close', type: 'script', target: 'close_handler', params: [{ field: 'subject' }] }],
        }],
        actions: [{ name: 'sync_all', label: 'Sync', type: 'script', target: 'sync_handler' }],
        flows: [{ name: 'crm_case_escalation', label: 'Escalate', type: 'autolaunched' }],
    },
    [PAIR]: {},
    [SIBLING]: { actions: [{ name: 'invoice', label: 'Invoice', type: 'script', target: 'invoice_handler' }] },
};

/** The registry's listing of a type: each package's items, `_packageId` stamped as the registry stamps them. */
function registryItems(type: string): Rec[] {
    const items: Rec[] = [];
    for (const [id, body] of Object.entries(BODIES)) {
        const key = type === 'object' ? 'objects' : type === 'action' ? 'actions' : type === 'flow' ? 'flows' : undefined;
        for (const item of key ? (body[key] ?? []) : []) {
            items.push({
                ...item,
                _packageId: id,
                _provenance: 'package',
                ...(type === 'object' ? { actions: (item.actions ?? []).map((a: Rec) => ({ ...a, _packageId: id })) } : {}),
            });
        }
    }
    return items;
}

interface Row { type: string; name: string; package_id: string | null; state: string; metadata: string; id?: string }

function harness(options: { canList?: boolean } = {}) {
    const rows = new Map<string, Row>();
    let nextId = 0;
    const keyOf = (w: Rec) => `${w.type}|${w.name}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;
    const matches = (r: Row, where: Rec): boolean => Object.entries(where).every(([k, v]) => {
        if (v === undefined) return true;
        if (k === '$or') return (v as Rec[]).some((c) => matches(r, c));
        if (v !== null && typeof v === 'object' && Array.isArray(v.$in)) return v.$in.includes((r as Rec)[k]);
        return (r as Rec)[k] === v;
    });
    const findRow = (w: Rec) => {
        if (w.id !== undefined) {
            for (const [k, r] of rows) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        for (const [k, r] of rows) if (matches(r, w)) return { key: k, row: r };
        return null;
    };
    const packageRecord = (id: string) => (MANIFESTS[id] ? { manifest: { id, ...MANIFESTS[id] } } : undefined);
    // Each collection listing of a type, registry and stored halves apart:
    // what a write paid to read, by the type it listed.
    const listed: Rec = { registry: [] as string[], stored: [] as string[] };
    const registry: Rec = {
        registerItem: () => {},
        registerObject: () => {},
        unregisterItem: () => {},
        getItem: () => undefined,
        getObject: () => undefined,
        getPackage: packageRecord,
        getAllPackages: () => Object.keys(MANIFESTS).map(packageRecord),
        isPackageDisabled: () => false,
        getArtifactItem: () => undefined,
    };
    if (options.canList !== false) {
        registry.listItems = (type: string) => {
            listed.registry.push(type);
            return registryItems(type);
        };
    }
    const engine: Rec = {
        // The base app is a booted code package (read-only); the sibling app takes runtime writes.
        manifests: new Map([[BASE, {}]]),
        async findOne(table: string, opts: { where: Rec }) {
            assertEngineFindOnePredicate(table, opts);
            if (table !== 'sys_metadata') return null;
            return findRow(opts.where)?.row ?? null;
        },
        async find(table: string, opts?: { where?: Rec; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            // A listing names a type and no item: the stored half of a collection read.
            if (typeof opts?.where?.type === 'string' && opts.where.name === undefined) listed.stored.push(opts.where.type);
            const hits = Array.from(rows.values()).filter((r) => matches(r, opts?.where ?? {}));
            return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
        },
        async insert(table: string, data: Rec) {
            if (table !== 'sys_metadata') return { id: 'side_effect_skip' };
            nextId += 1;
            const row = { ...(data as Row), id: `r_${nextId}` };
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Rec, opts: { where: Rec }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(opts.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as Row) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async delete(_t: string, opts: { where: Rec }) {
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
        registry,
    };
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map(), 'env_1') as any;
    const seedRow = (type: string, name: string, packageId: string | null, state: string, body: Rec) => {
        nextId += 1;
        const row: Row = { type, name, package_id: packageId, state, metadata: JSON.stringify(body), id: `r_${nextId}` };
        rows.set(keyOf(row as Rec), row);
    };
    const seedDraft = (type: string, name: string, packageId: string, body: Rec) => seedRow(type, name, packageId, 'draft', body);
    const stored = () => Array.from(rows.values()).map((r) => ({ type: r.type, name: r.name, package_id: r.package_id, state: r.state }));
    /** The listings of `types` this harness answered since it was built, `registry` and `stored` apart. */
    const listings = (types: readonly string[]) => ({
        registry: (listed.registry as string[]).filter((t) => types.includes(t)),
        stored: (listed.stored as string[]).filter((t) => types.includes(t)),
    });
    return { protocol, seedDraft, seedRow, stored, listings };
}

const record = (name: string, binding: Rec, extra: Rec = {}): Rec => ({
    name,
    label: name,
    description: `Runs ${String(binding.name)}.`,
    parameters: { type: 'object', properties: {} },
    binding,
    ...extra,
});
const thrown = (run: Promise<unknown>) => run.then(() => undefined, (e: any) => e);
const REFUSED = { code: 'INVALID_METADATA', status: 422 };
const shape = (e: any) => (e ? { code: e.code, status: e.status } : null);
const rulesOf = (issues: ReadonlyArray<Rec> | undefined) => (issues ?? []).map((i) => i.rule);

/** `os validate`'s per-package pass over the same packages: the package body as the stack, the artifact's packages. */
const cliVerdict = (packageId: string, tool: Rec, carried: string[]) => {
    const body = { id: packageId, ...MANIFESTS[packageId], ...BODIES[packageId] };
    const stack = {
        ...body,
        manifest: body,
        packages: carried.map((id) => (id === packageId ? { manifest: body } : { manifest: { id, ...MANIFESTS[id], ...BODIES[id] } })),
        tools: [tool],
    };
    return validateAiToolRecords(stack).map((f) => ({ rule: f.rule, severity: f.severity, message: f.message }));
};
const doorVerdict = (issues: ReadonlyArray<Rec>) =>
    issues.map((i) => ({ rule: i.rule, severity: i.severity, message: i.message }));

// The #40552 scenario: a customer in the CRM's `.custom` pair asks the
// assistant for a tool and it writes `crm_case_escalate` for the base app's
// flow `crm_case_escalation`.
const MISSPELT = record('escalate_case', { type: 'flow', name: 'crm_case_escalate' }, { effect: 'write' });
const CORRECTED = record('escalate_case', { type: 'flow', name: 'crm_case_escalation' }, { effect: 'write' });

describe('a tool record saved in an environment is judged at publish (ADR-0109 M2 publish half)', () => {
    it('the #40552 record saved active is refused with the prescription, and nothing is stored', async () => {
        const { protocol, stored } = harness();
        const e = await thrown(protocol.saveMetaItem({ type: 'tool', name: 'escalate_case', packageId: PAIR, item: MISSPELT }));
        expect(shape(e)).toEqual(REFUSED);
        expect(rulesOf(e.issues)).toEqual(['ai-tool-binding-target-unknown']);
        expect(e.issues[0].message).toContain('Did you mean "crm_case_escalation"?');
        expect(stored()).toEqual([]);
    });

    it('saved as a draft (the MCP save) it lands, and its publish is refused the same way', async () => {
        const { protocol, stored } = harness();
        await protocol.saveMetaItem({ type: 'tool', name: 'escalate_case', packageId: PAIR, item: MISSPELT, mode: 'draft' });
        const e = await thrown(protocol.publishMetaItem({ type: 'tool', name: 'escalate_case', packageId: PAIR }));
        expect(shape(e)).toEqual(REFUSED);
        expect(rulesOf(e.issues)).toEqual(['ai-tool-binding-target-unknown']);
        expect(stored()).toEqual([{ type: 'tool', name: 'escalate_case', package_id: PAIR, state: 'draft' }]);
    });

    it('the corrected record publishes clean and carries the G-f advisory naming what it opens', async () => {
        const { protocol, stored } = harness();
        const result = await protocol.saveMetaItem({ type: 'tool', name: 'escalate_case', packageId: PAIR, item: CORRECTED });
        expect(rulesOf(result.advisories)).toEqual(['tool-record-opens-base-target']);
        expect(result.advisories[0].message).toContain("flow 'crm_case_escalation'");
        expect(stored()).toEqual([{ type: 'tool', name: 'escalate_case', package_id: PAIR, state: 'active' }]);
    });

    // The same two verdicts `os validate` gives the same records in the pair's
    // package pass, the base app carried: one rule, two doors.
    for (const [what, tool, packageId] of [
        ['the misspelt flow', MISSPELT, PAIR],
        ['the corrected flow', CORRECTED, PAIR],
        ['an object-bound base action with no objectName (A8)', record('close', { type: 'action', name: 'close_case' }), PAIR],
        ['a required input with no source', record('close', { type: 'action', objectName: 'crm_case', name: 'close_case' }), PAIR],
        ['another app\'s action', record('bill', { type: 'action', name: 'invoice' }), PAIR],
        ['an app\'s own action', record('bill', { type: 'action', name: 'invoice' }), SIBLING],
        ['an app reaching into another app', record('sync', { type: 'action', name: 'sync_all' }), SIBLING],
    ] as const) {
        it(`${what}: the publish verdict is os validate's`, async () => {
            const { protocol } = harness();
            const cli = cliVerdict(packageId, tool, [BASE, PAIR, SIBLING]);
            const e = await thrown(protocol.saveMetaItem({ type: 'tool', name: tool.name, packageId, item: tool }));
            const errors = cli.filter((f) => f.severity === 'error');
            if (errors.length === 0) {
                expect(e, String(e?.message)).toBeUndefined();
                return;
            }
            expect(shape(e)).toEqual(REFUSED);
            expect(doorVerdict(e.issues)).toEqual(errors);
        });
    }

    it('a target the package holds only as a stored row resolves (registry and stored rows folded)', async () => {
        const { protocol } = harness();
        await protocol.saveMetaItem({
            type: 'flow', name: 'pair_flow', packageId: PAIR,
            item: { name: 'pair_flow', label: 'Pair flow', type: 'autolaunched', nodes: [{ id: 'start', type: 'start', label: 'Start' }], edges: [] },
        });
        const result = await protocol.saveMetaItem({
            type: 'tool', name: 'run_pair_flow', packageId: PAIR, item: record('run_pair_flow', { type: 'flow', name: 'pair_flow' }, { effect: 'write' }),
        });
        expect(rulesOf(result.advisories)).toEqual([]);
    });

    // A stored target bound to no package belongs to no package's reach, so a
    // record binding it is refused as unknown, as the tool-record door finds
    // nothing for it at call time. CONTROL: the same row stored under the
    // record's package resolves, so the refusal is the holder's, not a row
    // the read never saw.
    for (const [type, target, tool] of [
        ['flow', { name: 'loose_flow', label: 'Loose', type: 'autolaunched', nodes: [{ id: 'start', type: 'start', label: 'Start' }], edges: [] },
            record('run_loose', { type: 'flow', name: 'loose_flow' }, { effect: 'write' })],
        ['action', { name: 'loose_ping', label: 'Ping', type: 'script', body: { language: 'js', source: 'return { success: true };' } },
            record('run_loose', { type: 'action', name: 'loose_ping' })],
    ] as const) {
        it(`a record bound to a package-less stored ${type} is refused as unknown; stored under its package it resolves`, async () => {

            const loose = harness();
            loose.seedRow(type, target.name, null, 'active', target);
            const e = await thrown(loose.protocol.saveMetaItem({ type: 'tool', name: 'run_loose', packageId: SIBLING, item: tool }));
            expect(shape(e)).toEqual(REFUSED);
            expect(rulesOf(e.issues)).toEqual(['ai-tool-binding-target-unknown']);

            const held = harness();
            held.seedRow(type, target.name, SIBLING, 'active', target);
            const result = await held.protocol.saveMetaItem({ type: 'tool', name: 'run_loose', packageId: SIBLING, item: tool });
            expect(rulesOf(result.advisories)).toEqual([]);
        });
    }

    it('a batch publishing an action beside the record that binds it resolves its sibling; without it the batch is refused', async () => {
        const action = { name: 'pair_ping', label: 'Ping', type: 'script', body: { language: 'js', source: 'return { success: true };' } };
        const tool = record('ping', { type: 'action', name: 'pair_ping' });

        const withSibling = harness();
        withSibling.seedDraft('action', 'pair_ping', PAIR, action);
        withSibling.seedDraft('tool', 'ping', PAIR, tool);
        const res = await withSibling.protocol.publishPackageDrafts({ packageId: PAIR });
        expect(res.success, JSON.stringify(res)).toBe(true);
        expect(withSibling.stored().filter((r) => r.state === 'active').map((r) => `${r.type}/${r.name}`).sort())
            .toEqual(['action/pair_ping', 'tool/ping']);

        const alone = harness();
        alone.seedDraft('tool', 'ping', PAIR, tool);
        const refused = await alone.protocol.publishPackageDrafts({ packageId: PAIR });
        expect(refused.success).toBe(false);
        expect(refused.outcome).toBe('refused');
        const failedTool = (refused.failed ?? []).find((f: Rec) => f.type === 'tool' && f.name === 'ping');
        expect(failedTool?.code, JSON.stringify(refused.failed)).toBe('INVALID_METADATA');
        expect(JSON.stringify(refused)).toContain('ai-tool-binding-target-unknown');
        expect(alone.stored().filter((r) => r.state === 'active')).toEqual([]);
    });

    // Before anything is promoted: the draft verdict ("Publish all" asks it of
    // each draft) judges the record against its package's other drafts.
    it('the draft verdict reads the package\'s action drafts: the sibling resolves before either is promoted', async () => {
        const action = { name: 'pair_ping', label: 'Ping', type: 'script', body: { language: 'js', source: 'return { success: true };' } };
        const tool = record('ping', { type: 'action', name: 'pair_ping' });

        const withSibling = harness();
        withSibling.seedDraft('action', 'pair_ping', PAIR, action);
        withSibling.seedDraft('tool', 'ping', PAIR, tool);
        const judged = await withSibling.protocol.draftPublishJudgement({ type: 'tool', name: 'ping', packageId: PAIR });
        expect(rulesOf(judged.refusals)).toEqual([]);

        const alone = harness();
        alone.seedDraft('tool', 'ping', PAIR, tool);
        const refused = await alone.protocol.draftPublishJudgement({ type: 'tool', name: 'ping', packageId: PAIR });
        expect(rulesOf(refused.refusals)).toEqual(['ai-tool-binding-target-unknown']);
    });

    it('a host whose registry cannot list judges nothing, and says so on the verdict', async () => {
        const { protocol } = harness({ canList: false });
        const result = await protocol.saveMetaItem({ type: 'tool', name: 'escalate_case', packageId: PAIR, item: MISSPELT });
        expect(rulesOf(result.advisories)).toEqual([TOOL_RECORD_BINDING_UNJUDGED]);
        expect(result.advisories[0].severity).toBe('warning');
    });

    // Whether the pair's base app is read is the host's call: installed, it is
    // read even when it declares nothing (a missing target is then an error);
    // not installed, it reads as unreadable (a warning, as `os validate` says
    // of a base the artifact does not carry).
    it('a pair whose base app is installed but declares nothing: the base is read, an unknown target is refused', async () => {
        const { protocol } = harness();
        const e = await thrown(protocol.saveMetaItem({
            type: 'tool', name: 'run_blank', packageId: EMPTY_PAIR, item: record('run_blank', { type: 'flow', name: 'blank_flow' }, { effect: 'write' }),
        }));
        expect(shape(e)).toEqual(REFUSED);
        expect(rulesOf(e.issues)).toEqual(['ai-tool-binding-target-unknown']);
    });

    it('a pair whose base app is not installed: the base reads as unreadable, warned and not refused', async () => {
        const { protocol, stored } = harness();
        const result = await protocol.saveMetaItem({
            type: 'tool', name: 'run_gone', packageId: ORPHAN_PAIR, item: record('run_gone', { type: 'flow', name: 'gone_flow' }, { effect: 'write' }),
        });
        const issues = [...(result.advisories ?? [])];
        expect(issues.length, JSON.stringify(issues)).toBeGreaterThan(0);
        expect(issues.every((i: Rec) => i.severity === 'warning'), JSON.stringify(issues)).toBe(true);
        expect(rulesOf(issues)).not.toContain(TOOL_RECORD_BINDING_UNJUDGED);
        expect(stored()).toEqual([{ type: 'tool', name: 'run_gone', package_id: ORPHAN_PAIR, state: 'active' }]);
    });

    it('a write bound to no package is not judged here (the tool-record door refuses it at call time)', async () => {
        // A package-less create is refused before any judging (ADR-0070), so
        // the write here is an update of a package-less row already stored.
        const { protocol, seedRow, stored } = harness();
        seedRow('tool', 'escalate_case', null, 'active', CORRECTED);
        const result = await protocol.saveMetaItem({ type: 'tool', name: 'escalate_case', item: MISSPELT });
        expect(rulesOf(result.advisories)).toEqual([]);
        expect(stored()).toEqual([{ type: 'tool', name: 'escalate_case', package_id: null, state: 'active' }]);
    });

    it('another write type reads no tool targets and hears nothing of them', async () => {
        const { protocol } = harness({ canList: false });
        const result = await protocol.saveMetaItem({
            type: 'flow', name: 'pair_flow', packageId: PAIR,
            item: { name: 'pair_flow', label: 'Pair flow', type: 'autolaunched', nodes: [{ id: 'start', type: 'start', label: 'Start' }], edges: [] },
        });
        expect(rulesOf(result.advisories)).not.toContain(TOOL_RECORD_BINDING_UNJUDGED);
    });

    // The read itself, not only its absent advisory: the tool targets are two
    // collection listings (actions, flows), each a registry half and a stored
    // half, paid on a `tool` write and on no other.
    it('another write type pays no action or flow listing for tool targets; a tool write pays both', async () => {
        const TARGET_TYPES = ['action', 'actions', 'flow', 'flows'];
        const other = harness();
        await other.protocol.saveMetaItem({
            // A permission-set write lists flows for a reason of its own
            // (`flow-decider-write-ungranted`), so the other type is a position.
            type: 'position', name: 'pair_reader', packageId: PAIR,
            item: { name: 'pair_reader', label: 'Pair reader' },
        });
        expect(other.listings(TARGET_TYPES)).toEqual({ registry: [], stored: [] });
        // The write did reach the gate's read: its objects were listed.
        expect(other.listings(['object']).registry).toEqual(['object']);

        // CONTROL: the same harness reads both collections, both halves, on a tool write.
        const tool = harness();
        await tool.protocol.saveMetaItem({ type: 'tool', name: 'escalate_case', packageId: PAIR, item: CORRECTED });
        const paid = tool.listings(TARGET_TYPES);
        expect(new Set(paid.registry)).toEqual(new Set(['action', 'flow']));
        expect(new Set(paid.stored.map((t) => t.replace(/s$/, '')))).toEqual(new Set(['action', 'flow']));
    });
});

// [ADR-0109 amendment, the M2 row's two advisories] The warnings the rule
// gives a record ride the publish verdict as they ride `os validate`: a policy
// key on an action that also declares `ai.exposed` (A12), and `effect: 'read'`
// on a flow holding a record-write node. Warnings never refuse the publish.
describe('the M2 advisories ride the publish verdict as os validate gives them', () => {
    const writingFlow = {
        name: 'close_flow', label: 'Close', type: 'autolaunched', edges: [],
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'close', type: 'update_record', label: 'Close it', config: { objectName: 'invoice_doc', fields: { status: 'closed' } } },
        ],
    };
    const readingFlow = {
        ...writingFlow, name: 'look_flow',
        nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'look', type: 'get_record', label: 'Look', config: { objectName: 'invoice_doc' } }],
    };
    const exposedAction = {
        name: 'notify_billing', label: 'Notify', type: 'script', body: { language: 'js', source: 'return { success: true };' },
        ai: { exposed: true, description: 'Notifies billing' },
    };
    /** The CLI's per-package pass over the sibling app holding the same targets the stored rows hold. */
    const cliWarnings = (tool: Rec) => {
        const body = {
            id: SIBLING, ...MANIFESTS[SIBLING],
            actions: [...BODIES[SIBLING].actions, exposedAction], flows: [writingFlow, readingFlow],
        };
        return validateAiToolRecords({ ...body, manifest: body, packages: [{ manifest: body }], tools: [tool] })
            .map((f) => ({ rule: f.rule, severity: f.severity, message: f.message }));
    };
    const seeded = () => {
        const h = harness();
        h.seedRow('flow', writingFlow.name, SIBLING, 'active', writingFlow);
        h.seedRow('flow', readingFlow.name, SIBLING, 'active', readingFlow);
        h.seedRow('action', exposedAction.name, SIBLING, 'active', exposedAction);
        return h;
    };
    const ruleWarnings = (issues: ReadonlyArray<Rec> | undefined) =>
        doorVerdict((issues ?? []).filter((i) => String(i.rule).startsWith('ai-tool-')));

    for (const [what, tool, rule] of [
        ['`effect: \'read\'` on a flow holding an update_record node',
            record('close_billing', { type: 'flow', name: 'close_flow' }, { effect: 'read' }), 'ai-tool-effect-read-flow-writes'],
        ['`requiresConfirmation` on an action that also declares ai.exposed',
            record('notify', { type: 'action', name: 'notify_billing' }, { requiresConfirmation: true }), 'ai-tool-binding-mcp-unnarrowed'],
    ] as const) {
        it(`${what}: warned at publish, stored, and the warning is os validate's`, async () => {
            const { protocol, stored } = seeded();
            const result = await protocol.saveMetaItem({ type: 'tool', name: tool.name, packageId: SIBLING, item: tool });
            const cli = cliWarnings(tool);
            expect(cli.map((f) => `${f.severity}:${f.rule}`)).toEqual([`warning:${rule}`]);
            expect(ruleWarnings(result.advisories)).toEqual(cli);
            expect(stored()).toContainEqual({ type: 'tool', name: tool.name, package_id: SIBLING, state: 'active' });
        });
    }

    it('control: `effect: \'write\'` on the writing flow and `read` on a reading flow publish with no advisory', async () => {
        for (const tool of [
            record('close_billing', { type: 'flow', name: 'close_flow' }, { effect: 'write' }),
            record('look_billing', { type: 'flow', name: 'look_flow' }, { effect: 'read' }),
            record('notify', { type: 'action', name: 'notify_billing' }),
        ]) {
            const { protocol } = seeded();
            const result = await protocol.saveMetaItem({ type: 'tool', name: tool.name, packageId: SIBLING, item: tool });
            expect(ruleWarnings(result.advisories), tool.name).toEqual([]);
            expect(cliWarnings(tool), tool.name).toEqual([]);
        }
    });
});
