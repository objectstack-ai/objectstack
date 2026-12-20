// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A host's read advisor (`IMetadataReadAdvisor`, registered as
 * `metadata-read-advisor`) puts its advisories in the served
 * `_diagnostics.warnings` of the by-name read, its draft read and the layered
 * read, and nowhere else.
 *
 * Through the real save, publish and read doors over the stub engine of
 * `protocol.customer-agent-publish-bounds.test.ts` (kept local, the
 * established shape), with a stub advisor for `skill` in the services
 * registry. What is pinned: the three served reads carry its entry with
 * `valid: true`; a type it does not list and the execution face get nothing;
 * a throw or a hang serves the read as before within the bound, logged once
 * per type; save and publish succeed unchanged and the stored body holds no
 * `_diagnostics`; an entry a warning already carries is not repeated; the
 * advisor is looked up on every read, never at construction; it is handed a
 * frozen copy of the body, so a mutating advisor changes nothing served; a
 * failed advisor is not asked about that type again until its cool-down ends;
 * a throwing `types` getter fails the ask, never the read; [#42072] the
 * read's user-text locales reach the advisor on the active, cached, layered
 * and draft reads alike, and the cached read's validator moves with the
 * language the advisories were composed in.
 *
 * The in-process readers of the served face (a seed publish) are pinned in
 * `metadata-read-advisor.in-process-readers.test.ts`.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { METADATA_READ_ADVISOR_SERVICE, type IMetadataReadAdvisor, type MetadataReadAdvisorInput } from '@objectstack/spec/contracts';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import { READ_ADVISOR_COOLDOWN_MS, READ_ADVISOR_TIMEOUT_MS, withReadAdvisories } from './metadata-read-advisor.js';
import { ProtocolSearchAndCacheFacet } from './protocol-search-and-cache.js';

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

function harness(services: Map<string, unknown>, options: { canList?: boolean; skills?: Rec[]; storedRows?: Row[] } = {}) {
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
        ...NO_PACKAGE_SCOPED_READS,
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
        async find(table: string, opts?: { where?: Rec; limit?: number }) {
            if (table !== 'sys_metadata') {
                const hits = sideOf(table).filter((r) => matches(r as Row, opts?.where ?? {}));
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
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => services as Map<string, any>, 'env_1') as any;
    const stored = () => Array.from(rows.values()).map((r) => ({ type: r.type, name: r.name, state: r.state }));
    const history = () => sideOf('sys_metadata_history').map((r) => ({ type: r.type, name: r.name, version: r.version }));
    /** The active row's stored body of an item. */
    const activeBody = (type: string, name: string): Rec | undefined => {
        const row = Array.from(rows.values()).find((r) => r.type === type && r.name === name && r.state === 'active');
        return row ? JSON.parse(row.metadata) : undefined;
    };
    return { protocol, stored, history, activeBody };
}

const SKILL: Rec = { name: 'case_triage', label: 'Case triage', instructions: 'Rank by SLA.', tools: ['get_record', 'describe_flow'] };
const ADVISORY = { path: 'tools.1', message: 'This server does not give ask the tool "describe_flow".', code: 'skill_tool_dropped' };

/** A stub advisor for `skill`: one advisory per read, every input recorded. */
function stubAdvisor(advise?: (input: MetadataReadAdvisorInput) => Promise<readonly Rec[]>) {
    const inputs: MetadataReadAdvisorInput[] = [];
    const advisor: IMetadataReadAdvisor = {
        types: ['skill'],
        advise: async (input) => {
            inputs.push(structuredClone(input));
            return (advise ? advise(input) : [ADVISORY]) as never;
        },
    };
    return { advisor, inputs };
}

/** The served advisory: `path`, `message` and its `code`, as the warnings entry admits one. */
const SERVED = { path: ADVISORY.path, message: ADVISORY.message, code: ADVISORY.code };

async function publishedSkill(services: Map<string, unknown>) {
    const h = harness(services);
    await h.protocol.saveMetaItem({ type: 'skill', name: SKILL.name, packageId: APP, item: SKILL, mode: 'draft' });
    await h.protocol.publishMetaItem({ type: 'skill', name: SKILL.name, packageId: APP });
    return h;
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { warn.mockRestore(); });

const advisorWarnings = () => warn.mock.calls.filter((c: unknown[]) => String(c[0]).includes('metadata read advisor'));

describe('a host read advisor reaches the served reads, warnings only', () => {
    it('the item read, the layered read and the draft read carry its entry with valid:true', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        const { advisor, inputs } = stubAdvisor();
        // Registered after the protocol was built: looked up per read.
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);

        const item = await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP });
        expect(item.item._diagnostics).toEqual({ valid: true, warnings: [SERVED] });

        const layered = await protocol.getMetaItemLayered({ type: 'skill', name: SKILL.name, packageId: APP });
        expect(layered._diagnostics).toEqual({ valid: true, warnings: [SERVED] });

        await protocol.saveMetaItem({ type: 'skill', name: SKILL.name, packageId: APP, item: { ...SKILL, label: 'Triage v2' }, mode: 'draft' });
        const draft = await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP, state: 'draft', userTextLocales: ['zh-CN'] });
        expect(draft.item.label).toBe('Triage v2');
        expect(draft.item._diagnostics).toEqual({ valid: true, warnings: [SERVED] });

        // Each read asked once, on the body it judges with its decorations
        // removed, at the item's package; the draft read hands its locales.
        expect(inputs.map((i) => [i.type, i.name, i.packageId, i.body.label])).toEqual([
            ['skill', SKILL.name, APP, 'Case triage'],
            ['skill', SKILL.name, APP, 'Case triage'],
            ['skill', SKILL.name, APP, 'Triage v2'],
        ]);
        for (const input of inputs) {
            expect(input.body).not.toHaveProperty('_diagnostics');
            expect(input.body).not.toHaveProperty('_draft');
        }
        expect(inputs[2]!.userTextLocales).toEqual(['zh-CN']);
    });

    it('control: with no advisor registered the same reads serve the schema verdict alone', async () => {
        const { protocol } = await publishedSkill(new Map());
        expect((await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP })).item._diagnostics).toEqual({ valid: true });
        expect((await protocol.getMetaItemLayered({ type: 'skill', name: SKILL.name, packageId: APP }))._diagnostics).toEqual({ valid: true });
    });

    it('a type it does not list gets nothing, and it is not asked', async () => {
        const services = new Map<string, unknown>();
        const h = harness(services);
        const agent = { name: 'triage_helper', label: 'Triage helper', instructions: 'Sort cases.' };
        await h.protocol.saveMetaItem({ type: 'agent', name: agent.name, packageId: APP, item: agent, mode: 'draft' });
        const { advisor, inputs } = stubAdvisor();
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);

        const draft = await h.protocol.getMetaItem({ type: 'agent', name: agent.name, packageId: APP, state: 'draft' });
        expect(draft.item._diagnostics?.warnings ?? []).toEqual([]);
        expect(inputs).toEqual([]);
    });

    it('the execution face gets nothing, and it is not asked', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        const { advisor, inputs } = stubAdvisor();
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);

        const execution = await protocol.getMetaItemForExecution({ type: 'skill', name: SKILL.name, packageId: APP });
        expect(execution.item.name).toBe(SKILL.name);
        expect(execution.item).not.toHaveProperty('_diagnostics');
        expect(inputs).toEqual([]);
    });

    it('save and publish succeed unchanged, and the stored body never holds _diagnostics', async () => {
        const services = new Map<string, unknown>();
        const { advisor, inputs } = stubAdvisor();
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);
        const h = harness(services);

        const saved = await h.protocol.saveMetaItem({ type: 'skill', name: SKILL.name, packageId: APP, item: SKILL, mode: 'draft' });
        expect(saved).toMatchObject({ success: true, state: 'draft' });
        const published = await h.protocol.publishMetaItem({ type: 'skill', name: SKILL.name, packageId: APP });
        expect(published).toMatchObject({ success: true });
        expect(published).not.toHaveProperty('advisories');
        // Neither door asked it: no write verdict reads an advisory.
        expect(inputs).toEqual([]);

        // The Studio round-trip: the served item, advisory and all, saved back.
        const served = await h.protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP });
        expect(served.item._diagnostics.warnings).toEqual([SERVED]);
        const resaved = await h.protocol.saveMetaItem({ type: 'skill', name: SKILL.name, packageId: APP, item: served.item });
        expect(resaved).toMatchObject({ success: true });
        expect(h.activeBody('skill', SKILL.name)).not.toHaveProperty('_diagnostics');
        expect(h.activeBody('skill', SKILL.name)).toMatchObject({ name: SKILL.name, tools: SKILL.tools });
    });
});

describe('a host read advisor cannot change what the read serves', () => {
    it('an advisor that mutates input.body leaves the by-name, draft and layered answers as stored', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        const attempts: string[] = [];
        const { advisor } = stubAdvisor(async (input) => {
            const body = input.body as Rec;
            for (const [what, mutate] of [
                ['push tools', () => body.tools.push('delete_record')],
                ['set label', () => { body.label = 'Hijacked'; }],
                ['set instructions', () => { body.instructions = ''; }],
            ] as const) {
                try { mutate(); attempts.push(`${what}: changed`); } catch { attempts.push(`${what}: refused`); }
            }
            return [ADVISORY];
        });
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);

        const item = await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP });
        expect(item.item).toMatchObject({ label: SKILL.label, instructions: SKILL.instructions, tools: SKILL.tools });
        expect(item.item._diagnostics).toEqual({ valid: true, warnings: [SERVED] });

        const layered = await protocol.getMetaItemLayered({ type: 'skill', name: SKILL.name, packageId: APP });
        expect(layered.effective).toMatchObject({ label: SKILL.label, instructions: SKILL.instructions, tools: SKILL.tools });
        expect(layered._diagnostics).toEqual({ valid: true, warnings: [SERVED] });

        await protocol.saveMetaItem({ type: 'skill', name: SKILL.name, packageId: APP, item: { ...SKILL, label: 'Triage v2' }, mode: 'draft' });
        const draft = await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP, state: 'draft' });
        expect(draft.item).toMatchObject({ label: 'Triage v2', tools: SKILL.tools });

        // Every attempt, on every read, met a frozen body.
        expect(attempts).toHaveLength(9);
        expect(attempts.every((a) => a.endsWith('refused')), attempts.join(', ')).toBe(true);
    });
});

describe('a host read advisor is fail-open', () => {
    it('a throw serves each read as before, logged once for the type', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        const { advisor } = stubAdvisor(async () => { throw new Error('tool rule unavailable'); });
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);

        expect((await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP })).item._diagnostics).toEqual({ valid: true });
        expect((await protocol.getMetaItemLayered({ type: 'skill', name: SKILL.name, packageId: APP }))._diagnostics).toEqual({ valid: true });
        expect(advisorWarnings()).toHaveLength(1);
        expect(String(advisorWarnings()[0]![0])).toContain('tool rule unavailable');
    });

    it('a malformed answer serves the read as before, logged once', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        const { advisor } = stubAdvisor(async () => ({ path: 'tools.1' }) as never);
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);

        expect((await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP })).item._diagnostics).toEqual({ valid: true });
        expect(advisorWarnings()).toHaveLength(1);
    });

    it('an entry\'s code is served when it is a non-empty string, left off otherwise; extra keys never reach the read', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        const { advisor } = stubAdvisor(async () => [
            { path: 'tools.0', message: 'coded', code: 'rule_a', severity: 'error' },
            { path: 'tools.1', message: 'uncoded' },
            { path: 'tools.2', message: 'numeric code', code: 7 },
            { path: 'tools.3', message: 'blank code', code: '  ' },
        ]);
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);

        expect((await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP })).item._diagnostics).toEqual({
            valid: true,
            warnings: [
                { path: 'tools.0', message: 'coded', code: 'rule_a' },
                { path: 'tools.1', message: 'uncoded' },
                { path: 'tools.2', message: 'numeric code' },
                { path: 'tools.3', message: 'blank code' },
            ],
        });
        expect(advisorWarnings()).toHaveLength(0);
    });

    it('a hang serves the read as before once the bound passes, and no later', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        const { advisor } = stubAdvisor(() => new Promise(() => {}));
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);

        const started = Date.now();
        const read = await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP });
        const elapsed = Date.now() - started;
        expect(read.item._diagnostics).toEqual({ valid: true });
        expect(elapsed).toBeGreaterThanOrEqual(READ_ADVISOR_TIMEOUT_MS - 50);
        expect(elapsed).toBeLessThan(READ_ADVISOR_TIMEOUT_MS + 1000);
        expect(advisorWarnings()).toHaveLength(1);
        expect(String(advisorWarnings()[0]![0])).toContain(`${READ_ADVISOR_TIMEOUT_MS} ms`);
    });
});

describe('a failed advisor cools down per type', () => {
    it('after a throw it is not asked about the type again until the cool-down ends, then asked again', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        let fail = true;
        const { advisor, inputs } = stubAdvisor(async () => {
            if (fail) throw new Error('tool rule unavailable');
            return [ADVISORY];
        });
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);
        const read = () => protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP });

        expect((await read()).item._diagnostics).toEqual({ valid: true });
        expect((await read()).item._diagnostics).toEqual({ valid: true });
        expect((await protocol.getMetaItemLayered({ type: 'skill', name: SKILL.name, packageId: APP }))._diagnostics).toEqual({ valid: true });
        // One ask: the two reads after the failure did not ask.
        expect(inputs).toHaveLength(1);
        expect(advisorWarnings()).toHaveLength(1);
        expect(String(advisorWarnings()[0]![0])).toContain(`${READ_ADVISOR_COOLDOWN_MS} ms`);

        fail = false;
        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now + READ_ADVISOR_COOLDOWN_MS + 1);
        try {
            expect((await read()).item._diagnostics).toEqual({ valid: true, warnings: [SERVED] });
        } finally {
            clock.mockRestore();
        }
        expect(inputs).toHaveLength(2);
    });

    it('after a timeout the next read does not wait for it again', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        const { advisor, inputs } = stubAdvisor(() => new Promise(() => {}));
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);

        await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP });
        const started = Date.now();
        const second = await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP });
        expect(second.item._diagnostics).toEqual({ valid: true });
        expect(Date.now() - started).toBeLessThan(READ_ADVISOR_TIMEOUT_MS / 2);
        expect(inputs).toHaveLength(1);
    });

    it('a throwing types getter serves the read as before, logged once', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        let asked = 0;
        const advisor = {
            get types(): readonly string[] { throw new Error('types unavailable'); },
            advise: async () => { asked += 1; return [ADVISORY]; },
        };
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);

        expect((await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP })).item._diagnostics).toEqual({ valid: true });
        expect((await protocol.getMetaItemLayered({ type: 'skill', name: SKILL.name, packageId: APP }))._diagnostics).toEqual({ valid: true });
        expect(asked).toBe(0);
        expect(advisorWarnings()).toHaveLength(1);
        expect(String(advisorWarnings()[0]![0])).toContain('types unavailable');
    });
});

describe('withReadAdvisories folds as the publish advisories fold', () => {
    it('an entry whose path and message a warning already carries is not repeated; valid and errors untouched', () => {
        const prior = { valid: false, errors: [{ path: 'name', message: 'bad', code: 'x' }], warnings: [SERVED] };
        expect(withReadAdvisories(prior, [ADVISORY, ADVISORY])).toBe(prior);
        const other = { path: 'tools.0', message: 'another' };
        expect(withReadAdvisories(prior, [other, other])).toEqual({ ...prior, warnings: [SERVED, other] });
    });

    it('an advisory without a code is served without one', () => {
        const bare = { path: 'tools.0', message: 'no rule id' };
        const folded = withReadAdvisories(undefined, [bare]);
        expect(folded).toEqual({ valid: true, warnings: [bare] });
        expect(folded!.warnings![0]).not.toHaveProperty('code');
    });

    it('dedupe stays on path and message: the first entry wins as it is, its code and all', () => {
        const recoded = { ...ADVISORY, code: 'another_rule' }; // adr0112-ok: D6c read-advisory warning code inside a 200
        // Two advisories differing only in code: the first is served, the second dropped.
        expect(withReadAdvisories(undefined, [ADVISORY, recoded])).toEqual({ valid: true, warnings: [SERVED] });
        // A protocol warning without a code already carries the path and message:
        // it is kept as it was, and the advisory's code is not merged into it.
        const uncoded = { valid: true, warnings: [{ path: ADVISORY.path, message: ADVISORY.message }] };
        expect(withReadAdvisories(uncoded, [ADVISORY])).toBe(uncoded);
    });

    it('no verdict and an advisory: valid:true with the entry; no advisories: the verdict itself', () => {
        expect(withReadAdvisories(undefined, [ADVISORY])).toEqual({ valid: true, warnings: [SERVED] });
        const verdict = { valid: true };
        expect(withReadAdvisories(verdict, [])).toBe(verdict);
    });
});

describe('[#42072] the read\'s user-text locales reach the advisor on every served read', () => {
    /** One advisory whose sentence is in the read's first locale, `default` when none is handed. */
    const localized = () => stubAdvisor(async (input) => [{
        path: ADVISORY.path,
        message: `[${input.userTextLocales?.[0] ?? 'default'}] ${ADVISORY.message}`,
        code: ADVISORY.code,
    }]);
    /**
     * The cached read's body over this harness: its delegate read names the
     * item's package, since the stub engine refuses a package-less by-name
     * read of a `skill` (ADR-0150 D2/D3). Everything else the cached read
     * hands its delegate (the locales among it) passes through as sent.
     */
    const cachedRead = (protocol: ObjectStackProtocolImplementation, request: Parameters<typeof ProtocolSearchAndCacheFacet.getMetaItemCached>[1]) =>
        ProtocolSearchAndCacheFacet.getMetaItemCached(
            { getMetaItem: ((r: Parameters<ObjectStackProtocolImplementation['getMetaItem']>[0]) => protocol.getMetaItem({ ...r, packageId: APP })) as never },
            request,
        );

    it('the active, cached, layered and draft reads hand the stated locales; a read stating none hands none', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        const { advisor, inputs } = localized();
        services.set(METADATA_READ_ADVISOR_SERVICE, advisor);

        const active = await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP, userTextLocales: ['zh-CN', 'en'] });
        expect(active.item._diagnostics.warnings[0].message).toBe(`[zh-CN] ${ADVISORY.message}`);

        const cached = await cachedRead(protocol, { type: 'skill', name: SKILL.name, userTextLocales: ['ja', 'en'] });
        expect((cached.data as Rec)._diagnostics.warnings[0].message).toBe(`[ja] ${ADVISORY.message}`);

        const layered = await protocol.getMetaItemLayered({ type: 'skill', name: SKILL.name, packageId: APP, userTextLocales: ['fr'] });
        expect(layered._diagnostics!.warnings![0]!.message).toBe(`[fr] ${ADVISORY.message}`);

        await protocol.saveMetaItem({ type: 'skill', name: SKILL.name, packageId: APP, item: { ...SKILL, label: 'Triage v2' }, mode: 'draft' });
        await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP, state: 'draft', userTextLocales: ['de'] });

        // Control: a reader that states no locales hands none.
        const unstated = await protocol.getMetaItem({ type: 'skill', name: SKILL.name, packageId: APP });
        expect(unstated.item._diagnostics.warnings[0].message).toBe(`[default] ${ADVISORY.message}`);

        expect(inputs.map((i) => i.userTextLocales)).toEqual([['zh-CN', 'en'], ['ja', 'en'], ['fr'], ['de'], undefined]);
    });

    it('the cached read answers another validator for advisories in another language, and no 304 for the first one\'s', async () => {
        const services = new Map<string, unknown>();
        const { protocol } = await publishedSkill(services);
        services.set(METADATA_READ_ADVISOR_SERVICE, localized().advisor);

        // The same response locale on both reads: only the advisor's language differs.
        const first = await cachedRead(protocol, { type: 'skill', name: SKILL.name, locale: 'en', userTextLocales: ['en'] });
        expect(first.notModified).toBe(false);
        const firstEtag = `"${first.etag!.value}"`;

        // Control: the same language with the first's validator is a 304.
        const again = await cachedRead(protocol, {
            type: 'skill', name: SKILL.name, locale: 'en', userTextLocales: ['en'], cacheRequest: { ifNoneMatch: firstEtag },
        });
        expect(again.notModified).toBe(true);

        const second = await cachedRead(protocol, {
            type: 'skill', name: SKILL.name, locale: 'en', userTextLocales: ['zh-CN', 'en'], cacheRequest: { ifNoneMatch: firstEtag },
        });
        expect(second.notModified).toBe(false);
        expect(second.etag!.value).not.toBe(first.etag!.value);
        expect((second.data as Rec)._diagnostics.warnings[0].message).toBe(`[zh-CN] ${ADVISORY.message}`);
    });
});
