// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0164 D1, point 1] An agent saved in an environment is judged at
 * publish against the customer-agent bounds `os validate` judges at build.
 *
 * Through the real save, publish and batch doors over a stub engine whose
 * registry lists the platform's skills. What is pinned: the bounds refuse
 * with the rule `os validate` names (`agent-authoring-withdrawn`), and the
 * retired `access` / `permissions` are refused by the save door's own strict
 * parse with the tombstone's prescription, never by that rule (#40906); the
 * skill read is the host's whole skill universe (registry and stored rows
 * folded), so a platform skill registered at runtime resolves where a build
 * cannot see it; a skill drafted in the same batch resolves too; a host whose
 * registry cannot list judges skill existence not at all rather than refusing
 * every skill it cannot see.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import {
    agentSkillCallerScope,
    agentSkillHoldersFromRows,
    assertEngineDeleteDispatch,
    assertEngineFindOnePredicate,
    assertEngineUpdateDispatch,
    resolveAgentSkillName,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { sortAsAsked, type EngineOrder } from './engine-order.testkit.js';

type Rec = Record<string, any>;

/** A customer's app package: writable, takes runtime writes. */
const APP = 'com.acme.ops';
const PLATFORM = 'com.objectstack.ai';
/** [ADR-0150 D3] A package `APP` declares a dependency on, a second one, and one it does not declare. */
const DEP = 'com.acme.cases';
const DEP2 = 'com.acme.sla';
const OTHER = 'com.acme.elsewhere';
const MANIFESTS: Record<string, Rec> = {
    [APP]: { type: 'app', dependencies: { [DEP]: '^1.0.0', [DEP2]: '^1.0.0' }, version: '1.0.0', namespace: 'ops' },
    [PLATFORM]: { type: 'plugin', dependencies: {}, version: '1.0.0', namespace: 'ai', scope: 'system' },
    [DEP]: { type: 'module', dependencies: {}, version: '1.0.0', namespace: 'cases' },
    [DEP2]: { type: 'module', dependencies: {}, version: '1.0.0', namespace: 'sla' },
    [OTHER]: { type: 'app', dependencies: {}, version: '1.0.0', namespace: 'elsewhere' },
};

/**
 * The platform's skills as the registry lists them: registered at runtime by
 * the hosted AI runtime with the platform's origin (`_provenance: 'platform'`,
 * the name's bare slot, no package), never in a package body a build reads.
 */
const PLATFORM_SKILLS: Rec[] = [
    { name: 'record_summary', label: 'Summarize', surface: 'ask', tools: ['get_record'], _provenance: 'platform' },
    { name: 'metadata_authoring', label: 'Author', surface: 'build', tools: ['save_metadata_draft'], _provenance: 'platform' },
];

interface Row { type: string; name: string; package_id: string | null; state: string; metadata: string; id?: string }

function harness(options: { canList?: boolean; skills?: Rec[]; storedRows?: Row[] } = {}) {
    const rows = new Map<string, Row>();
    /** Every other table's rows, appended as written (history, commits, audit). */
    const side = new Map<string, Rec[]>();
    const sideOf = (table: string) => side.get(table) ?? (side.set(table, []), side.get(table)!);
    let nextId = 0;
    const keyOf = (w: Rec) => `${w.type}|${w.name}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;
    for (const r of options.storedRows ?? []) rows.set(keyOf(r), r);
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
        registry.listItems = (type: string) => (type === 'skill' ? [...PLATFORM_SKILLS, ...(options.skills ?? [])] : []);
    }
    const engine: Rec = {
        manifests: new Map([[PLATFORM, {}]]),
        async findOne(table: string, opts: { where: Rec }) {
            assertEngineFindOnePredicate(table, opts);
            if (table !== 'sys_metadata') return sideOf(table).find((r) => matches(r as Row, opts.where)) ?? null;
            return findRow(opts.where)?.row ?? null;
        },
        async find(table: string, opts?: { where?: Rec; orderBy?: EngineOrder; limit?: number }) {
            if (table !== 'sys_metadata') {
                const hits = sideOf(table).filter((r) => matches(r as Row, opts?.where ?? {}));
                sortAsAsked(hits, opts?.orderBy);
                return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
            }
            const hits = Array.from(rows.values()).filter((r) => matches(r, opts?.where ?? {}));
            return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
        },
        async insert(table: string, data: Rec) {
            nextId += 1;
            if (table !== 'sys_metadata') {
                sideOf(table).push({ ...data, id: `s_${nextId}` });
                return { id: `s_${nextId}` };
            }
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
    const stored = () => Array.from(rows.values()).map((r) => ({ type: r.type, name: r.name, state: r.state }));
    const history = () => sideOf('sys_metadata_history').map((r) => ({ type: r.type, name: r.name, version: r.version }));
    /** The active row's stored body of an item. */
    const activeBody = (type: string, name: string): Rec | undefined => {
        const row = Array.from(rows.values()).find((r) => r.type === type && r.name === name && r.state === 'active');
        return row ? JSON.parse(row.metadata) : undefined;
    };
    return { protocol, stored, history, activeBody };
}

const agent = (extra: Rec = {}): Rec => ({
    name: 'triage_helper',
    label: 'Triage helper',
    instructions: 'Sort incoming cases by urgency.',
    ...extra,
});
const thrown = (run: Promise<unknown>) => run.then(() => undefined, (e: any) => e);
const REFUSED = { code: 'INVALID_METADATA', status: 422 };
const shape = (e: any) => (e ? { code: e.code, status: e.status } : null);
const RULE = 'agent-authoring-withdrawn';
const errorsOf = (e: any) => ((e?.issues ?? []) as Rec[]).filter((i) => i.severity === 'error' || i.severity === undefined);

describe('[ADR-0164 D1] a customer agent is judged at publish against the bounds', () => {
    for (const [what, item, fragment] of [
        ['a platform agent name', agent({ name: 'ask' }), 'platform agent name'],
        ["`surface: 'build'`", agent({ surface: 'build' }), "`surface: 'build'`"],
        ['a skill that exists nowhere', agent({ skills: ['no_such_skill'] }), 'skill "no_such_skill" does not exist here'],
        ['a build-surface platform skill', agent({ skills: ['metadata_authoring'] }), 'skill "metadata_authoring" resolves to a skill of another surface'],
    ] as const) {
        it(`${what} is refused, and nothing is stored`, async () => {
            const { protocol, stored } = harness();
            const e = await thrown(protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item }));
            expect(shape(e), String(e?.message)).toEqual(REFUSED);
            const errors = errorsOf(e);
            expect(errors.map((i) => i.rule)).toEqual([RULE]);
            expect(errors[0]!.message).toContain(fragment);
            expect(stored()).toEqual([]);
        });
    }

    // `access` and `permissions` are no bounds of this rule any more: both keys
    // are retired from the agent (#40906), and the save door's strict parse
    // refuses each with the tombstone's own prescription before the authoring
    // rule reads the agent. One refusal per key, at the key, and no
    // `agent-authoring-withdrawn` row beside it.
    for (const [key, item] of [
        ['access', agent({ access: ['everyone'] })],
        ['permissions', agent({ permissions: ['modify_all_data'] })],
    ] as const) {
        it(`\`${key}\` is refused by the retired key's own parse, not by the bounds rule, and nothing is stored`, async () => {
            const { protocol, stored } = harness();
            const e = await thrown(protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item }));
            expect(shape(e), String(e?.message)).toEqual(REFUSED);
            const issues = (e?.issues ?? []) as Rec[];
            expect(issues.map((i) => i.path)).toEqual([key]);
            expect(issues[0]!.message).toContain(`\`agent.${key}\` was removed`);
            expect(issues.some((i) => i.rule === RULE)).toBe(false);
            expect(stored()).toEqual([]);
        });
    }

    it('an ask agent naming a platform skill the registry lists publishes, with a history row per version, and rolls back', async () => {
        const { protocol, stored, history, activeBody } = harness();
        const item = agent({ skills: ['record_summary'] });
        const result = await protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item });
        expect(result.success).toBe(true);
        expect(stored()).toEqual([{ type: 'agent', name: 'triage_helper', state: 'active' }]);
        await protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item: { ...item, label: 'Triage v2' } });
        expect(history()).toEqual([
            { type: 'agent', name: 'triage_helper', version: 1 },
            { type: 'agent', name: 'triage_helper', version: 2 },
        ]);
        expect(activeBody('agent', item.name)?.label).toBe('Triage v2');
        // Rollback is the generic door, and an agent now has the history it reads.
        const rolled = await protocol.rollbackMetaItem({ type: 'agent', name: item.name, packageId: APP, toVersion: 1 });
        expect(rolled).toMatchObject({ success: true, restoredFromVersion: 1 });
        expect(activeBody('agent', item.name)?.label).toBe('Triage helper');
        expect(history().map((h) => h.version)).toEqual([1, 2, 3]);
    });

    it('saved as a draft it lands, and its publish is refused the same way', async () => {
        const { protocol, stored } = harness();
        const item = agent({ skills: ['no_such_skill'] });
        await protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item, mode: 'draft' });
        const e = await thrown(protocol.publishMetaItem({ type: 'agent', name: item.name, packageId: APP }));
        expect(shape(e)).toEqual(REFUSED);
        expect(errorsOf(e).map((i) => i.rule)).toEqual([RULE]);
        expect(stored()).toEqual([{ type: 'agent', name: 'triage_helper', state: 'draft' }]);
    });

    it('a skill drafted in the same batch resolves for the agent that names it', async () => {
        const { protocol } = harness();
        const skill = { name: 'case_triage', label: 'Case triage', instructions: 'Rank by SLA.', tools: ['get_record'] };
        await protocol.saveMetaItem({ type: 'skill', name: skill.name, packageId: APP, item: skill, mode: 'draft' });
        const item = agent({ skills: ['case_triage'] });
        await protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item, mode: 'draft' });
        const result = await protocol.publishPackageDrafts({ packageId: APP });
        expect(result.failed, JSON.stringify(result.failed)).toEqual([]);
        expect(result.publishedCount).toBe(2);
    });

    it('without the skill draft the same batch refuses the agent, naming the skill', async () => {
        const { protocol } = harness();
        const item = agent({ skills: ['case_triage'] });
        await protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item, mode: 'draft' });
        const result = await protocol.publishPackageDrafts({ packageId: APP });
        expect(result.outcome).toBe('refused');
        expect(result.failed.map((f: Rec) => [f.name, f.code, f.issues.map((i: Rec) => i.rule)])).toEqual([
            ['triage_helper', 'INVALID_METADATA', [RULE]],
        ]);
        expect(result.failed[0].issues[0].message).toContain('skill "case_triage" does not exist here');
    });

    it('a host whose registry cannot list does not refuse a skill it cannot see', async () => {
        const { protocol } = harness({ canList: false });
        const item = agent({ skills: ['record_summary'] });
        const result = await protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item });
        expect(result.success).toBe(true);
    });

    it('the bounds still hold on a host whose registry cannot list', async () => {
        const { protocol } = harness({ canList: false });
        const item = agent({ surface: 'build' });
        const e = await thrown(protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item }));
        expect(shape(e)).toEqual(REFUSED);
        expect(errorsOf(e).map((i) => i.rule)).toEqual([RULE]);
    });
});

/**
 * [ADR-0150 D3; cloud#5879] The publish door judges each skill an agent names
 * by the rule the hosted run resolves it with (`resolveAgentSkillNames`,
 * `@objectstack/metadata-core`), so an agent it admits never fails a run on a
 * skill name. The four cases the card names, and ruling A (an own skill
 * switched off still holds the name), through the real save door.
 */
describe('[ADR-0150 D3] the publish door resolves an agent\'s skills as the run does', () => {
    const skill = (name: string, extra: Rec = {}): Rec => ({ name, label: name, instructions: 'x', tools: ['get_record'], ...extra });
    const publish = async (skills: Rec[], names: string[]) => {
        const { protocol, stored } = harness({ skills });
        const item = agent({ skills: names });
        const e = await thrown(protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item }));
        return { e, stored: stored() };
    };

    it('admits a skill a declared dependency holds', async () => {
        const { e, stored } = await publish([skill('triage', { _packageId: DEP })], ['triage']);
        expect(e).toBeUndefined();
        expect(stored).toEqual([{ type: 'agent', name: 'triage_helper', state: 'active' }]);
    });

    for (const [what, skills, fragment] of [
        ['a skill only an undeclared package holds', [skill('triage', { _packageId: OTHER })], `held only by "${OTHER}", outside the dependencies`],
        ['a skill two packages in reach hold', [skill('triage', { _packageId: DEP }), skill('triage', { _packageId: DEP2 })], `more than one holder the agent's package reaches ("${DEP}", "${DEP2}")`],
        ['a platform skill beside a reachable package holder', [skill('record_summary', { _packageId: DEP })], `("${DEP}", the platform)`],
        ['the agent\'s own skill switched off, a dependency holding the name too', [skill('triage', { _packageId: APP, active: false }), skill('triage', { _packageId: DEP })], 'is switched off in'],
    ] as const) {
        it(`refuses ${what}, naming the skill, and stores nothing`, async () => {
            const names = [skills[0]!.name as string];
            const { e, stored } = await publish([...skills], names);
            expect(shape(e), String(e?.message)).toEqual(REFUSED);
            const errors = errorsOf(e);
            expect(errors.map((i) => [i.rule, i.path])).toEqual([[RULE, 'agents[0].skills[0]']]);
            expect(errors[0]!.message).toContain(`skill "${names[0]}"`);
            expect(errors[0]!.message).toContain(fragment);
            expect(stored).toEqual([]);
        });
    }

    it("admits the agent's own skill over a dependency's and the platform's of the same name", async () => {
        const { e } = await publish([skill('record_summary', { _packageId: APP }), skill('record_summary', { _packageId: DEP })], ['record_summary']);
        expect(e).toBeUndefined();
    });

    it('a skill drafted in the same batch is the written package\'s own, beside a dependency\'s of the name', async () => {
        const { protocol } = harness({ skills: [skill('case_triage', { _packageId: DEP })] });
        await protocol.saveMetaItem({ type: 'skill', name: 'case_triage', packageId: APP, item: skill('case_triage'), mode: 'draft' });
        const item = agent({ skills: ['case_triage'] });
        await protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item, mode: 'draft' });
        const result = await protocol.publishPackageDrafts({ packageId: APP });
        expect(result.failed, JSON.stringify(result.failed)).toEqual([]);
        expect(result.publishedCount).toBe(2);
    });
});

/**
 * [cloud#5879, M1 of the L2 on objectstack#41779] Through the REAL fold: the
 * served skill list folds a package-less platform row stored in `sys_metadata`
 * into the slot of a package that ships the name (or hides it behind that
 * package's own stored row), where the run still reads the platform's skill
 * from its catalog. The door reads the platform's rows beside the list, so it
 * judges the name as the run does, in both directions.
 */
describe('[cloud#5879] a stored platform skill a package\'s skill of the same name folds away', () => {
    const body = (extra: Rec): string => JSON.stringify({ name: 'record_summary', label: 'Summarize', instructions: 'x', surface: 'ask', tools: ['get_record'], ...extra });
    const storedPlatform: Row = { type: 'skill', name: 'record_summary', package_id: null, state: 'active', metadata: body({ _provenance: 'platform' }) };
    const shipped = (pkg: string): Rec => ({ name: 'record_summary', label: 'Theirs', instructions: 'x', surface: 'ask', tools: ['get_record'], _packageId: pkg });
    const publish = async (opts: { skills: Rec[]; storedRows: Row[] }) => {
        // The registry lists the package's skill only: the platform's lives in the store.
        const { protocol, stored } = harness({ ...opts, canList: true });
        const item = agent({ skills: ['record_summary'] });
        const e = await thrown(protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item }));
        return { e, stored: stored().filter((r) => r.type === 'agent') };
    };

    it('the platform\'s skill beside a declared dependency\'s is refused, as the run fails it', async () => {
        const { e, stored } = await publish({ skills: [shipped(DEP)], storedRows: [storedPlatform] });
        expect(shape(e), String(e?.message)).toEqual(REFUSED);
        expect(errorsOf(e)[0]!.message).toContain(`("${DEP}", the platform)`);
        expect(stored).toEqual([]);
    });

    it('…also when the dependency\'s own stored row hides the platform\'s row from the served list', async () => {
        const depRow: Row = { type: 'skill', name: 'record_summary', package_id: DEP, state: 'active', metadata: body({ label: 'Theirs' }) };
        const { e } = await publish({ skills: [shipped(DEP)], storedRows: [storedPlatform, depRow] });
        expect(shape(e), String(e?.message)).toEqual(REFUSED);
        expect(errorsOf(e)[0]!.message).toContain('the platform');
    });

    it('the platform\'s skill beside an undeclared package\'s is admitted, as the run resolves it to the platform\'s', async () => {
        const { e, stored } = await publish({ skills: [shipped(OTHER)], storedRows: [storedPlatform] });
        expect(e, String(e?.message)).toBeUndefined();
        expect(stored).toEqual([{ type: 'agent', name: 'triage_helper', state: 'active' }]);
    });
});

/**
 * [#41812] Studio's skill picker judges a name by the rule the publish door
 * judges it with, so it must be handed the same rows: the served skill list and
 * the platform's own skills, unfolded (`GET /meta/skill?package=_platform`).
 * Pinned over the real fold: what that list answers where the served list
 * hides the platform's row, and that the rule over the two lists reaches the
 * door's verdict in both directions. ⛔ The address is spelled out: Studio
 * sends it from another package, so a rename here breaks its picker.
 */
describe('[#41812] the skill list answers the platform\'s own skills unfolded at `_platform`', () => {
    const NAME = 'case_digest';
    const body = (extra: Rec): string => JSON.stringify({ name: NAME, label: 'Digest', instructions: 'x', surface: 'ask', tools: ['get_record'], ...extra });
    const platformRow: Row = { type: 'skill', name: NAME, package_id: null, state: 'active', metadata: body({ label: 'Built-in digest', _provenance: 'platform' }) };
    const rowOf = (pkg: string): Row => ({ type: 'skill', name: NAME, package_id: pkg, state: 'active', metadata: body({ label: 'Theirs' }) });
    const listed = async (protocol: any, extra: Rec = {}): Promise<Rec[]> => (await protocol.getMetaItems({ type: 'skill', ...extra })).items;
    const named = (rows: Rec[]) => rows.filter((r) => r.name === NAME).map((r) => [r.label, r._packageId ?? null, r._provenance ?? null]);

    it('answers the platform\'s row the served list hides behind a package\'s stored one, and no package\'s row', async () => {
        const { protocol } = harness({ storedRows: [platformRow, rowOf(DEP)] });
        expect(named(await listed(protocol))).toEqual([['Theirs', DEP, null]]);
        const platform = await listed(protocol, { packageId: '_platform' });
        expect(named(platform)).toEqual([['Built-in digest', null, 'platform']]);
        // The registry's half too, each row decorated as a listed item is.
        expect(platform.map((r) => r.name).sort()).toEqual([NAME, 'metadata_authoring', 'record_summary']);
        for (const r of platform) expect(r._diagnostics, r.name).toBeDefined();
    });

    it('narrows by `names`, takes the plural spelling, and stays a package that holds nothing on every other type', async () => {
        const { protocol } = harness({ storedRows: [platformRow, rowOf(DEP)] });
        expect((await listed(protocol, { packageId: '_platform', names: [NAME] })).map((r) => r.name)).toEqual([NAME]);
        expect((await protocol.getMetaItems({ type: 'skills', packageId: '_platform', names: [NAME] })).items).toHaveLength(1);
        expect((await protocol.getMetaItems({ type: 'tool', packageId: '_platform' })).items).toEqual([]);
    });

    it('a store that cannot be read is refused as the served list refuses it, never answered in part', async () => {
        const { protocol } = harness({ storedRows: [platformRow] });
        protocol.engine.find = async () => { throw new Error('connection reset'); };
        const served = await thrown(protocol.getMetaItems({ type: 'skill' }));
        const platform = await thrown(protocol.getMetaItems({ type: 'skill', packageId: '_platform' }));
        expect(shape(platform)).toEqual(shape(served));
        expect(shape(platform)).toMatchObject({ status: 503 });
    });

    for (const [what, holder, verdict] of [
        ['a declared dependency', DEP, { status: 'unresolved', reason: 'ambiguous-in-closure' }],
        ['a package the app does not depend on', OTHER, { status: 'resolved', via: 'platform' }],
    ] as const) {
        it(`the rule over the two lists reaches the door's verdict when the holder is ${what}`, async () => {
            const { protocol } = harness({ storedRows: [platformRow, rowOf(holder)] });
            const rows = [...await listed(protocol), ...await listed(protocol, { packageId: '_platform' })];
            const scope = agentSkillCallerScope(APP, protocol.engine.registry);
            const picked = resolveAgentSkillName(NAME, agentSkillHoldersFromRows(rows)(NAME), scope);
            expect(picked).toMatchObject(verdict);
            const item = agent({ skills: [NAME] });
            const e = await thrown(protocol.saveMetaItem({ type: 'agent', name: item.name, packageId: APP, item }));
            expect(shape(e), String(e?.message)).toEqual(picked.status === 'resolved' ? null : REFUSED);
        });
    }
});
