// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40942] A `skill` item's `instructions` reach only a caller who may author
 * metadata (`manage_metadata` or `studio.access`) — the
 * maintainer's decision 「只对成员藏技能指令」. Every other key of the skill,
 * and every other type, is served as before.
 *
 * Driven through `RestServer`'s own route table, one row per read door that
 * serves a skill's body: the list, the plain read's cached arm (the default
 * door) and its uncached arm, `?state=draft`, `/layers`, `?layers=true` and
 * `/published`. The authoring trail (`/history`, `/audit`, `/diff`) is pinned
 * as refusing a non-author before any read, which is why it needs no strip.
 * The two shared chains the runtime dispatcher calls (`createMetaListAnswer`,
 * `createMetaItemAnswer`) are driven directly too.
 *
 * The regression half: the strip is a projection of what a door SENDS. The
 * stored item is never mutated, and a system caller (the in-process reader)
 * is served it whole, so the runtime that loads skills is unaffected.
 */

import { describe, it, expect, vi } from 'vitest';
// Loaded at module top so collection, not a clocked case, pays the transform
// of the dependency `rest-server.ts` reaches lazily (`check:test-source-alias`).
import '@objectstack/objectql';
import { RestServer } from './rest-server.js';
import {
    createMetaItemAnswer,
    createMetaListAnswer,
    createMetaItemReadGate,
    createMetaListReadGate,
    mayReadSkillInstructions,
} from './meta-item-read-gate.js';

const SECRET = 'Never discount below 18% without the CFO; escalate any deal over 2M.';

const SKILL = {
    name: 'deal_desk',
    label: 'Deal desk',
    description: 'Helps the sales team price a deal.',
    instructions: SECRET,
    tools: ['query_records'],
    _packageId: 'crm',
};

const STORE: Record<string, any[]> = { skill: [SKILL] };

const CALLERS = {
    member: { userId: 'u_member', systemPermissions: [] as string[] },
    // An organization administrator: `setup.access` reads drafts, but admits
    // neither the authoring trail nor a `/meta` write.
    'setup-admin': { userId: 'u_org_admin', systemPermissions: ['setup.access'] },
    studio: { userId: 'u_studio', systemPermissions: ['studio.access'] },
    author: { userId: 'u_author', systemPermissions: ['manage_metadata'] },
} as const;
type CallerName = keyof typeof CALLERS;
const ADMITTED: readonly CallerName[] = ['studio', 'author'];
const WITHHELD: readonly CallerName[] = ['member', 'setup-admin'];

// ── Harness (the census's shape: `meta-alternate-door-read-gates.test.ts`) ────

function createMockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
}

function makeRes() {
    const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: any) => { res.body = b; return res; });
    res.send = vi.fn(() => res);
    res.header = vi.fn((k: string, v: string) => { res.headers[k] = v; return res; });
    res.setHeader = vi.fn(); res.write = vi.fn(); res.end = vi.fn();
    return res;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const singular = (type: unknown): string => String(type ?? '').replace(/s$/, '');
const find = (type: unknown, name: unknown): any => (STORE[singular(type)] ?? []).find((i) => i.name === name);

function setup(who: CallerName) {
    const ctx = CALLERS[who];
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn(async ({ type }: any) => ({ type: singular(type), items: clone(STORE[singular(type)] ?? []) })),
        getMetaItem: vi.fn(async ({ type, name }: any) => {
            const found = find(type, name);
            return { type: singular(type), name, item: found ? clone(found) : undefined, lock: 'none', editable: true, deletable: true, resettable: false };
        }),
        // The shared cache's read: it serves the UNGATED document, so a type
        // the cached arm does not judge would ship the instructions here.
        getMetaItemCached: vi.fn(async ({ type, name }: any) => ({
            data: clone(find(type, name)),
            etag: { value: `etag-${singular(type)}-${name}`, weak: false },
        })),
        getMetaItemLayered: vi.fn(async ({ type, name }: any) => {
            const found = find(type, name);
            const layer = () => (found ? clone(found) : null);
            return { type: singular(type), name, code: layer(), overlay: layer(), effective: layer() };
        }),
        historyMetaItem: vi.fn(async () => ({ events: [] })),
        auditMetaItem: vi.fn(async () => ({ events: [] })),
        diffMetaItem: vi.fn(async () => ({ added: [], removed: [], changed: [] })),
        findData: vi.fn().mockResolvedValue([]),
    };
    const rest: any = new RestServer(createMockServer() as any, protocol, {} as any);
    rest.resolveExecCtx = async () => clone(ctx);
    rest.securityServiceProvider = async () => ({ resolvePermissionSetNames: async () => [] });
    rest.serviceExistsProvider = () => true;
    rest.metadataServiceProvider = async () => ({
        getPublished: async (type: string, name: string) => clone(find(type, name)),
    });
    rest.registerRoutes();
    return { rest, protocol };
}

const META = '/api/v1/meta';

async function driveItem(rest: any, suffix: string, query: Record<string, string> = {}, headers: Record<string, string> = {}) {
    const path = `${META}/:type/:name${suffix}`;
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
    if (!route) throw new Error(`GET ${path} is not registered`);
    const res = makeRes();
    await route.handler({
        method: 'GET', path: `${META}/skill/deal_desk${suffix}`,
        params: { type: 'skill', name: 'deal_desk' }, query, body: {}, headers,
    }, res);
    return res;
}

async function driveList(rest: any, type = 'skill') {
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}/:type`);
    if (!route) throw new Error(`GET ${META}/:type is not registered`);
    const res = makeRes();
    await route.handler({ method: 'GET', path: `${META}/${type}`, params: { type }, query: {}, body: {}, headers: {} }, res);
    return res;
}

const text = (res: any): string => JSON.stringify(res.body ?? null);

/** The skill bodies a door's answer carries, wherever its shape puts them. */
function skillBodies(body: any): any[] {
    if (!body || typeof body !== 'object') return [];
    if (Array.isArray(body)) return body.flatMap(skillBodies);
    const out: any[] = [];
    if (body.name === 'deal_desk' && 'description' in body) out.push(body);
    for (const value of Object.values(body)) if (value && typeof value === 'object') out.push(...skillBodies(value));
    return out;
}

/** What a door owes: 200, at least one skill body, every body without (or with) `instructions`, the rest intact. */
function expectServed(res: any, instructions: 'withheld' | 'served') {
    expect(res.statusCode).toBe(200);
    const bodies = skillBodies(res.body);
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
        expect(body.description).toBe(SKILL.description);
        expect(body.tools).toEqual(SKILL.tools);
        if (instructions === 'withheld') expect(body).not.toHaveProperty('instructions');
        else expect(body.instructions).toBe(SECRET);
    }
    if (instructions === 'withheld') expect(text(res)).not.toContain(SECRET);
}

// ── The doors ─────────────────────────────────────────────────────────────────

interface Door { suffix: string; query?: Record<string, string> }
const DOORS: Record<string, Door> = {
    // The default door: `metadata.enableCache` is on and the protocol has a
    // cached read, so a plain read takes the cached arm.
    'plain (cached arm)': { suffix: '' },
    // A `?package=` read bypasses the cache: the uncached arm, THE item chain.
    'plain (uncached arm)': { suffix: '', query: { package: 'crm' } },
    '/layers': { suffix: '/layers' },
    '?layers=true': { suffix: '', query: { layers: 'true' } },
    '/published': { suffix: '/published' },
};

describe('[#40942] skill instructions on the REST read doors', () => {
    describe('GET /meta/skill (the list)', () => {
        for (const who of WITHHELD) {
            it(`withholds instructions from ${who}`, async () => {
                const { rest } = setup(who);
                expectServed(await driveList(rest), 'withheld');
            });
        }
        for (const who of ADMITTED) {
            it(`serves instructions to ${who}`, async () => {
                const { rest } = setup(who);
                expectServed(await driveList(rest), 'served');
            });
        }
        it('withholds them under the plural spelling too', async () => {
            const { rest } = setup('member');
            expectServed(await driveList(rest, 'skills'), 'withheld');
        });
    });

    for (const [doorName, door] of Object.entries(DOORS)) {
        describe(`GET /meta/skill/:name — ${doorName}`, () => {
            for (const who of WITHHELD) {
                it(`withholds instructions from ${who}`, async () => {
                    const { rest } = setup(who);
                    expectServed(await driveItem(rest, door.suffix, door.query), 'withheld');
                });
            }
            for (const who of ADMITTED) {
                it(`serves instructions to ${who}`, async () => {
                    const { rest } = setup(who);
                    expectServed(await driveItem(rest, door.suffix, door.query), 'served');
                });
            }
        });
    }

    it('the cached arm is the one the plain read took, and the uncached arm is not', async () => {
        const cached = setup('member');
        await driveItem(cached.rest, '');
        expect(cached.protocol.getMetaItemCached).toHaveBeenCalled();
        const uncached = setup('member');
        await driveItem(uncached.rest, '', { package: 'crm' });
        expect(uncached.protocol.getMetaItemCached).not.toHaveBeenCalled();
    });

    it('?state=draft withholds instructions from a draft reader who may not author (setup.access)', async () => {
        const { rest, protocol } = setup('setup-admin');
        const res = await driveItem(rest, '', { state: 'draft' });
        // The draft switch was admitted (the uncached arm read the draft row) …
        expect(protocol.getMetaItem).toHaveBeenCalledWith(expect.objectContaining({ state: 'draft' }));
        // … and the row is served without its instructions.
        expectServed(res, 'withheld');
    });

    it('?state=draft serves the whole draft to an author, who saves back what it loads', async () => {
        const { rest } = setup('author');
        expectServed(await driveItem(rest, '', { state: 'draft' }), 'served');
    });

    it('the cached arm answers a member and an author two different validators', async () => {
        const member = await driveItem(setup('member').rest, '');
        const author = await driveItem(setup('author').rest, '');
        expect(member.headers.ETag).toBeDefined();
        expect(author.headers.ETag).toBeDefined();
        expect(member.headers.ETag).not.toBe(author.headers.ETag);
        // A member revalidating with the author's validator is served a body, never a 304.
        const revalidated = await driveItem(setup('member').rest, '', {}, { 'if-none-match': author.headers.ETag });
        expect(revalidated.statusCode).toBe(200);
        expect(text(revalidated)).not.toContain(SECRET);
    });

    for (const suffix of ['/history', '/audit', '/diff']) {
        it(`${suffix} refuses a non-author before any read (the authoring trail needs no strip)`, async () => {
            for (const who of WITHHELD) {
                const { rest, protocol } = setup(who);
                const res = await driveItem(rest, suffix);
                expect(res.statusCode).toBe(403);
                expect(res.body?.error?.code).toBe('FORBIDDEN');
                expect(text(res)).not.toContain(SECRET);
                expect(protocol.historyMetaItem).not.toHaveBeenCalled();
                expect(protocol.auditMetaItem).not.toHaveBeenCalled();
                expect(protocol.diffMetaItem).not.toHaveBeenCalled();
            }
        });
    }
});

// ── The shared chains the runtime dispatcher calls ────────────────────────────

function chainSources(caller: unknown) {
    return {
        resolveCaller: async () => caller,
        resolveSecurityService: async () => undefined,
        serviceProbe: () => undefined,
        listMetaItems: () => undefined,
        requestLocale: () => undefined,
        translateList: async (_type: string, items: unknown) => items,
        translateEnvelope: async (envelope: any, document: unknown) => ({ ...envelope, item: document }),
        resolveEndpointMatcher: async () => undefined,
        notifyMissingEndpointMatcher: () => undefined,
        resolveObjectMasker: async () => async () => ({ kind: 'passthrough' }),
    } as any;
}

describe('[#40942] skill instructions on the shared chains (both transports)', () => {
    it('createMetaListAnswer withholds them from a member and serves them to an author', async () => {
        const member = await createMetaListAnswer(chainSources(CALLERS.member), { metaType: 'skill', query: {}, previewDrafts: false })(
            { type: 'skill', items: [clone(SKILL)] },
        );
        expect(member.ok).toBe(true);
        expect(JSON.stringify((member as any).data)).not.toContain(SECRET);
        expect((member as any).data.items[0]).toMatchObject({ name: 'deal_desk', description: SKILL.description });

        const author = await createMetaListAnswer(chainSources(CALLERS.author), { metaType: 'skill', query: {}, previewDrafts: false })(
            { type: 'skill', items: [clone(SKILL)] },
        );
        expect((author as any).data.items[0].instructions).toBe(SECRET);
    });

    it('createMetaItemAnswer withholds them from a member and serves them to a studio.access holder', async () => {
        const request = {
            metaType: 'skill', name: 'deal_desk',
            policy: { arms: 'all', app: 'gate' } as const,
            maskPosture: { kind: 'passthrough' } as any,
        };
        const member = await createMetaItemAnswer(chainSources(CALLERS.member), request)({ item: clone(SKILL) });
        expect(member.kind).toBe('serve');
        expect(JSON.stringify((member as any).envelope)).not.toContain(SECRET);
        expect((member as any).envelope.item).toMatchObject({ name: 'deal_desk', tools: SKILL.tools });

        const studio = await createMetaItemAnswer(chainSources(CALLERS.studio), request)({ item: clone(SKILL) });
        expect((studio as any).envelope.item.instructions).toBe(SECRET);
    });

    it('only the skill type is touched: an agent item keeps its instructions for a member', async () => {
        const agent = { name: 'helper', instructions: SECRET };
        const verdict = await createMetaItemReadGate(chainSources(CALLERS.member), 'agent', 'helper', [agent], { arms: 'all', app: 'gate' })(agent);
        expect(verdict).toEqual({ kind: 'serve', document: agent });
        const listed = await createMetaListReadGate(chainSources(CALLERS.member), 'agent')([agent]);
        expect(listed[0]).toBe(agent);
    });
});

// ── Regression: the runtime that loads skills is unaffected ───────────────────

describe('[#40942] regression — the store and the in-process reader keep the whole skill', () => {
    it('a member read never mutates the stored item it was handed', async () => {
        const stored = clone(SKILL);
        const verdict = await createMetaItemReadGate(chainSources(CALLERS.member), 'skill', 'deal_desk', [stored], { arms: 'all', app: 'gate' })(stored);
        expect(verdict.kind).toBe('serve');
        expect((verdict as any).document).not.toHaveProperty('instructions');
        expect(stored.instructions).toBe(SECRET);

        const items = [clone(SKILL)];
        const listed = await createMetaListReadGate(chainSources(CALLERS.member), 'skill')(items);
        expect(listed[0]).not.toHaveProperty('instructions');
        expect(items[0].instructions).toBe(SECRET);
    });

    it('a system caller with no signed-in user (the in-process reader) is served the whole skill', async () => {
        const system = { isSystem: true };
        expect(mayReadSkillInstructions(system)).toBe(true);
        const items = [clone(SKILL)];
        expect(await createMetaListReadGate(chainSources(system), 'skill')(items)).toBe(items);
    });

    it('a signed-in caller is admitted only by a held capability, read as every gate arm reads it', () => {
        expect(mayReadSkillInstructions({ userId: 'u', systemPermissions: 'manage_metadata' })).toBe(false);
        expect(mayReadSkillInstructions({ userId: 'u', systemPermissions: ['setup.access'] })).toBe(false);
        expect(mayReadSkillInstructions({ userId: 'u', systemPermissions: ['studio.access'] })).toBe(true);
        expect(mayReadSkillInstructions({ userId: 'u', systemPermissions: ['manage_metadata'] })).toBe(true);
    });
});
