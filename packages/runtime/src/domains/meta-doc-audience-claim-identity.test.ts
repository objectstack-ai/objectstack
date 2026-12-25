// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0046 §6.7] A book's audience claim reaches only the doc it resolves to.
//
// A doc's effective audience is the union over the books that claim it, and a
// doc no authored book claims reads as `org`. A doc is the envelope a read
// serves: its owning package and its name. So a package book's claim reaches
// that package's doc, and the environment's own doc of the same name keeps its
// own audience — `org` when no environment book claims it, its own book's gate
// when one does. Pinned here on the plain read, on the runtime dispatcher and
// on `RestServer`, for the environment's own entry beside the one holder (a
// stamp-less registration in the registry's bare slot). A package-less STORED
// row beside exactly one holder is that holder's unserved leftover (ruling
// 7380913307): once the environment's reads settle, the bare address answers
// the holder's doc under the holder's audience, and never the row.
// With two holders, a list scoped to one package lists exactly what the
// by-name read at that package serves, with or without a package-less stored
// row of the name.
// CONTROL: the package's own doc, at its exact address, reads under the
// audience its book gives it, and with no namesake the package's doc reads as
// it did at the bare address, in the list, in the tree and from the app nav.
// The list, tree and nav-arm verdicts over a corpus that holds both docs are
// pinned in `@objectstack/rest` (`meta-doc-audience-claim-identity.test.ts`).
//
// Booted the way `createStandaloneStack` composes a compiled artifact, as the
// sibling `meta-bare-read-own-envelope-38659.test.ts` rig is.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RestServer } from '@objectstack/rest';
import { resolveThrownHttpError } from '@objectstack/types';
import { HttpDispatcher } from '../http-dispatcher.js';
import { AppPlugin } from '../app-plugin.js';
import { loadArtifactBundle } from '../load-artifact-bundle.js';

const ALPHA = 'com.qa.alpha';
const BETA = 'com.qa.beta';
const NAME = 'shared_doc';
const ALPHA_LABEL = 'alpha doc';
const APP = 'probe_app';

type Ctx = { userId?: string; isSystem: boolean; systemPermissions: string[]; permissions?: string[]; positions?: string[] };
const ANONYMOUS: Ctx = { isSystem: false, systemPermissions: [] };
const MEMBER: Ctx = { userId: 'u_member', isSystem: false, systemPermissions: [], permissions: [], positions: [] };

/**
 * The package ships the doc and one book of `audience` pinning it; with
 * `twoHolders`, a second package ships a doc of the same name and no book.
 */
function artifactOf(audience: unknown, twoHolders = false) {
    return {
        manifest: { id: 'com.qa.host', name: 'host', version: '0.0.1', type: 'app' },
        objects: [], views: [], flows: [], requires: [],
        apps: [{
            name: APP, label: 'Probe',
            navigation: [{ id: 'nav_shared', type: 'doc', label: 'Shared', doc: NAME }],
        }],
        packages: [{
            manifest: {
                id: ALPHA, name: 'alpha', namespace: 'alpha', version: '1.0.0', type: 'app',
                docs: [{ name: NAME, label: ALPHA_LABEL, content: '# alpha' }],
                books: [{ name: 'alpha_manual', label: 'Alpha manual', audience, groups: [{ key: 'start', label: 'Start', pages: [NAME] }] }],
            },
        }, ...(twoHolders ? [{
            manifest: {
                id: BETA, name: 'beta', namespace: 'beta', version: '1.0.0', type: 'app',
                docs: [{ name: NAME, label: 'beta doc', content: '# beta' }],
            },
        }] : [])],
    };
}

interface Booted { kernel: ObjectKernel; engine: ObjectQL; root: string }

const bootArtifactKernel = (audience: unknown, twoHolders = false): Promise<Booted> => bootArtifact(artifactOf(audience, twoHolders));

async function bootArtifact(composed: unknown): Promise<Booted> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const root = mkdtempSync(join(tmpdir(), 'os-meta-doc-audience-identity-'));
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify(composed));
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    const bundle = await loadArtifactBundle(artifact, { tag: '[doc audience identity rig]', unwrapEnvelope: true });
    await kernel.use(new AppPlugin(bundle, undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    return { kernel, engine, root };
}

async function shutdown(booted: Booted | undefined): Promise<void> {
    if (!booted) return;
    if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
    rmSync(booted.root, { recursive: true, force: true });
}

const errorCodeOf = (body: any): unknown => (body?.error && typeof body.error === 'object' ? body.error.code : body?.code);

interface Answer { door: string; status: number | undefined; body: any }

/** A GET on the runtime dispatcher, as `ctx`. */
async function viaDispatcher(kernel: ObjectKernel, ctx: Ctx, path: string, query: Record<string, string> = {}): Promise<Answer> {
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => (ctx.userId ? { ...ctx } : undefined);
    const door = `dispatcher ${path}${query.package ? `?package=${query.package}` : ''}`;
    try {
        const out: any = await dispatcher.dispatch('GET', path, {}, query, { request: new Request(`http://localhost/api/v1${path}`) } as any, '/api/v1');
        return { door, status: out.response?.status as number | undefined, body: out.response?.body?.data ?? out.response?.body };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { door, status: thrown.status, body: { code: thrown.code } };
    }
}

/** A GET on `RestServer`, through its registered handler, as `ctx`. */
async function viaRest(booted: Booted, ctx: Ctx, routePath: string, path: string, params: Record<string, string>, query: Record<string, string> = {}): Promise<Answer> {
    const noop = () => {};
    const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest: any = new RestServer(server as any, booted.kernel.getService('protocol') as any, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => (ctx.userId ? { ...ctx } : undefined);
    rest.objectQLProvider = async () => booted.engine;
    rest.metadataServiceProvider = async () => booted.kernel.getService('metadata');
    rest.registerRoutes();
    const handler = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `/api/v1${routePath}`)?.handler;
    expect(handler, `precondition: RestServer registers GET ${routePath}`).toBeTruthy();
    const res: any = { statusCode: 200, body: undefined };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (out: unknown) => { res.body = out; return res; };
    res.header = () => res; res.setHeader = noop; res.send = () => res; res.end = () => res;
    await handler({ method: 'GET', path: `/api/v1${path}`, params, headers: {}, query }, res);
    return { door: `rest ${path}${query.package ? `?package=${query.package}` : ''}`, status: res.statusCode as number, body: res.body?.data ?? res.body };
}

/** The plain doc read on both transports. */
async function docReads(booted: Booted, ctx: Ctx, query: Record<string, string> = {}): Promise<Answer[]> {
    return [
        await viaDispatcher(booted.kernel, ctx, `/meta/doc/${NAME}`, query),
        await viaRest(booted, ctx, '/meta/:type/:name', `/meta/doc/${NAME}`, { type: 'doc', name: NAME }, query),
    ];
}

/**
 * The plain doc read on both transports, the environment laid afresh for
 * each: a door's own gate reads the doc list, and that read may fold the
 * stored row into the registry, so each door is asked over the state the
 * other has not touched.
 */
async function docReadsEachFresh(booted: Booted, ctx: Ctx, lay: (b: Booted) => Promise<void>, query: Record<string, string> = {}): Promise<Answer[]> {
    return eachFresh(booted, lay, [
        () => viaDispatcher(booted.kernel, ctx, `/meta/doc/${NAME}`, query),
        () => viaRest(booted, ctx, '/meta/:type/:name', `/meta/doc/${NAME}`, { type: 'doc', name: NAME }, query),
    ]);
}

/** The `/meta/doc` list on both transports. */
async function docLists(booted: Booted, ctx: Ctx, query: Record<string, string> = {}): Promise<Answer[]> {
    return [
        await viaDispatcher(booted.kernel, ctx, '/meta/doc', query),
        await viaRest(booted, ctx, '/meta/:type', '/meta/doc', { type: 'doc' }, query),
    ];
}

/** Each door asked over an environment laid afresh for it (see {@link docReadsEachFresh}). */
async function eachFresh(booted: Booted, lay: (b: Booted) => Promise<void>, doors: Array<() => Promise<Answer>>): Promise<Answer[]> {
    const answers: Answer[] = [];
    for (const door of doors) {
        await lay(booted);
        try {
            answers.push(await door());
        } finally {
            await clearEnvironment(booted);
        }
    }
    return answers;
}

/** The book tree on both transports. */
async function treeReads(booted: Booted, ctx: Ctx, book: string, query: Record<string, string> = {}): Promise<Answer[]> {
    return [
        await viaDispatcher(booted.kernel, ctx, `/meta/book/${book}/tree`, query),
        await viaRest(booted, ctx, '/meta/book/:name/tree', `/meta/book/${book}/tree`, { name: book }, query),
    ];
}

/** The app read on both transports. */
async function appReads(booted: Booted, ctx: Ctx): Promise<Answer[]> {
    return [
        await viaDispatcher(booted.kernel, ctx, `/meta/app/${APP}`),
        await viaRest(booted, ctx, '/meta/:type/:name', `/meta/app/${APP}`, { type: 'app', name: APP }),
    ];
}

const listItemsOf = (body: any): any[] => (Array.isArray(body) ? body : Array.isArray(body?.items) ? body.items : []);
const treeLabelsOf = (body: any): unknown[] => (body?.groups ?? []).flatMap((g: any) => (g.entries ?? []).map((e: any) => e.label));
const navDocsOf = (body: any): unknown[] => {
    const app = body?.item ?? body;
    return (app?.navigation ?? []).filter((e: any) => e?.type === 'doc').map((e: any) => e.doc);
};

/**
 * The environment's own doc of the shared name beside the one holder. A
 * package-less stored row there is not one: it is the holder's leftover
 * (ruling 7380913307), pinned on its own below.
 */
const ENTRY_FORMS = [
    {
        form: 'a stamp-less registration in the bare slot',
        label: 'bare entry',
        lay: async (booted: Booted) => {
            booted.engine.registry.registerItem('doc', { name: NAME, label: 'bare entry', content: '# bare' } as never, 'name' as never);
        },
    },
] as const;

/** A package-less stored row of the shared name, as a bare-slot copy of it reached the registry. */
async function layStoredRow(booted: Booted, register = true): Promise<void> {
    await booted.engine.insert('sys_metadata', {
        type: 'doc', name: NAME, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
        metadata: JSON.stringify({ name: NAME, label: 'environment doc', content: '# env' }),
    }, { context: { isSystem: true } } as any);
    if (register) {
        booted.engine.registry.registerItem('doc', { name: NAME, label: 'environment doc', content: '# env', _provenance: 'org' } as never, 'name' as never);
    }
}

async function clearEnvironment(booted: Booted): Promise<void> {
    const slots = (booted.engine.registry as unknown as { metadata: Map<string, Map<string, unknown>> }).metadata;
    slots.get('doc')?.delete(NAME);
    slots.get('book')?.delete('env_manual');
    await booted.engine.delete('sys_metadata', { where: { type: 'doc', name: NAME }, multi: true, context: { isSystem: true } } as any);
}

describe('a package book\'s public claim reaches only its own package\'s doc', () => {
    let booted: Booted | undefined;
    beforeAll(async () => { booted = await bootArtifactKernel('public'); }, 120_000);
    afterAll(async () => { await shutdown(booted); });

    it.each(ENTRY_FORMS)('$form: an anonymous caller is refused the environment\'s doc of the same name', async ({ label, lay }) => {
        for (const answer of await docReadsEachFresh(booted!, ANONYMOUS, lay)) {
            expect([answer.door, answer.status, errorCodeOf(answer.body)], JSON.stringify(answer.body))
                .toEqual([answer.door, 401, 'UNAUTHENTICATED']);
            expect(JSON.stringify(answer.body ?? null), answer.door).not.toContain(label);
        }
    });

    it.each(ENTRY_FORMS)('CONTROL ($form present): the package\'s own doc, at its exact address, stays public', async ({ lay }) => {
        await lay(booted!);
        try {
            for (const answer of await docReads(booted!, ANONYMOUS, { package: ALPHA })) {
                expect([answer.door, answer.status, answer.body?.item?.label], JSON.stringify(answer.body))
                    .toEqual([answer.door, 200, ALPHA_LABEL]);
            }
        } finally {
            await clearEnvironment(booted!);
        }
    });

    it('CONTROL (no environment doc): the package\'s doc is public at the bare address, in the list and in the tree', async () => {
        for (const answer of await docReads(booted!, ANONYMOUS)) {
            expect([answer.door, answer.status, answer.body?.item?.label], JSON.stringify(answer.body))
                .toEqual([answer.door, 200, ALPHA_LABEL]);
        }
        for (const answer of await docLists(booted!, ANONYMOUS)) {
            const labels = listItemsOf(answer.body).filter((d) => d?.name === NAME).map((d) => d.label);
            expect([answer.door, answer.status, labels], JSON.stringify(answer.body)).toEqual([answer.door, 200, [ALPHA_LABEL]]);
        }
        for (const answer of await treeReads(booted!, ANONYMOUS, 'alpha_manual')) {
            expect([answer.door, answer.status, treeLabelsOf(answer.body)], JSON.stringify(answer.body))
                .toEqual([answer.door, 200, [ALPHA_LABEL]]);
        }
    });
});

describe('an environment book\'s gate on its own doc is not opened by a package book claiming the same name', () => {
    let booted: Booted | undefined;
    beforeAll(async () => { booted = await bootArtifactKernel('org'); }, 120_000);
    afterAll(async () => { await shutdown(booted); });

    /** The environment's own book, gated, pinning its own doc. */
    const layGatedEnvironmentBook = (b: Booted) => {
        b.engine.registry.registerItem('book', {
            name: 'env_manual', label: 'Environment manual', audience: { permissionSet: 'env_ops' },
            groups: [{ key: 'ops', label: 'Ops', pages: [NAME] }],
        } as never, 'name' as never);
    };

    it.each(ENTRY_FORMS)('$form: a member outside the gate is refused the environment\'s doc', async ({ label, lay }) => {
        const layWithBook = async (b: Booted) => {
            await lay(b);
            layGatedEnvironmentBook(b);
        };
        for (const answer of await docReadsEachFresh(booted!, MEMBER, layWithBook)) {
            expect([answer.door, answer.status, errorCodeOf(answer.body)], JSON.stringify(answer.body))
                .toEqual([answer.door, 403, 'PERMISSION_DENIED']);
            expect(JSON.stringify(answer.body ?? null), answer.door).not.toContain(label);
        }
        await layWithBook(booted!);
        try {
            // CONTROL: the package's own doc keeps the package book's `org`.
            for (const answer of await docReads(booted!, MEMBER, { package: ALPHA })) {
                expect([answer.door, answer.status, answer.body?.item?.label], JSON.stringify(answer.body))
                    .toEqual([answer.door, 200, ALPHA_LABEL]);
            }
        } finally {
            await clearEnvironment(booted!);
        }
    });

    it('CONTROL (no environment doc or book): the member is served the nav entry to the package\'s doc', async () => {
        for (const answer of await appReads(booted!, MEMBER)) {
            expect([answer.door, answer.status, navDocsOf(answer.body)], JSON.stringify(answer.body))
                .toEqual([answer.door, 200, [NAME]]);
        }
    });
});

describe('a package-less stored row beside the one holder is the holder\'s leftover: the bare address answers the holder\'s doc', () => {
    let booted: Booted | undefined;
    beforeAll(async () => { booted = await bootArtifactKernel('public'); }, 120_000);
    afterAll(async () => { await shutdown(booted); });

    it('once the environment\'s reads settle, an anonymous caller is served the package\'s public doc and never the row', async () => {
        await layStoredRow(booted!);
        // The environment's doc list is read the way every docs door's gate reads it.
        await viaDispatcher(booted!.kernel, MEMBER, '/meta/doc');
        for (const answer of await docReads(booted!, ANONYMOUS)) {
            expect([answer.door, answer.status, answer.body?.item?.label, answer.body?.item?._packageId], JSON.stringify(answer.body))
                .toEqual([answer.door, 200, ALPHA_LABEL, ALPHA]);
            expect(JSON.stringify(answer.body ?? null), answer.door).not.toContain('environment doc');
        }
    });
});

describe('two packages hold the name: a list scoped to one lists exactly what the by-name read at that package serves', () => {
    let booted: Booted | undefined;
    beforeAll(async () => { booted = await bootArtifactKernel('public', true); }, 120_000);
    afterAll(async () => { await shutdown(booted); });

    const FORMS = [
        { form: 'no environment row', lay: async () => {} },
        { form: 'a package-less stored row of the name', lay: (b: Booted) => layStoredRow(b, false) },
    ];

    it.each(FORMS)('$form: the other holder\'s doc is refused an anonymous caller on the by-name read and left out of the scoped list', async ({ lay }) => {
        const scoped = { package: BETA, include: 'content' };
        const answers = await eachFresh(booted!, lay, [
            () => viaDispatcher(booted!.kernel, ANONYMOUS, `/meta/doc/${NAME}`, { package: BETA }),
            () => viaRest(booted!, ANONYMOUS, '/meta/:type/:name', `/meta/doc/${NAME}`, { type: 'doc', name: NAME }, { package: BETA }),
        ]);
        for (const answer of answers) {
            expect([answer.door, answer.status, errorCodeOf(answer.body)], JSON.stringify(answer.body))
                .toEqual([answer.door, 401, 'UNAUTHENTICATED']);
        }
        const lists = await eachFresh(booted!, lay, [
            () => viaDispatcher(booted!.kernel, ANONYMOUS, '/meta/doc', scoped),
            () => viaRest(booted!, ANONYMOUS, '/meta/:type', '/meta/doc', { type: 'doc' }, scoped),
        ]);
        for (const answer of lists) {
            const listed = listItemsOf(answer.body).filter((d) => d?.name === NAME);
            expect([answer.door, answer.status, listed.length], JSON.stringify(answer.body)).toEqual([answer.door, 200, 0]);
        }
    });

    it.each(FORMS)('CONTROL ($form): the claiming package\'s doc is served at its exact address and in its scoped list', async ({ lay }) => {
        const scoped = { package: ALPHA, include: 'content' };
        const answers = await eachFresh(booted!, lay, [
            () => viaDispatcher(booted!.kernel, ANONYMOUS, `/meta/doc/${NAME}`, { package: ALPHA }),
            () => viaRest(booted!, ANONYMOUS, '/meta/:type/:name', `/meta/doc/${NAME}`, { type: 'doc', name: NAME }, { package: ALPHA }),
            () => viaDispatcher(booted!.kernel, ANONYMOUS, '/meta/doc', scoped),
            () => viaRest(booted!, ANONYMOUS, '/meta/:type', '/meta/doc', { type: 'doc' }, scoped),
        ]);
        const [byNameDispatcher, byNameRest, ...lists] = answers;
        for (const answer of [byNameDispatcher!, byNameRest!]) {
            expect([answer.door, answer.status, answer.body?.item?._packageId], JSON.stringify(answer.body)).toEqual([answer.door, 200, ALPHA]);
        }
        for (const answer of lists) {
            const listed = listItemsOf(answer.body).filter((d) => d?.name === NAME).map((d) => d._packageId);
            expect([answer.door, answer.status, listed], JSON.stringify(answer.body)).toEqual([answer.door, 200, [ALPHA]]);
        }
    });
});

describe('`?package=` picks the book and scopes no other read of its tree', () => {
    const pkg = (id: string, namespace: string, docs: string[], books: unknown[]) => ({
        manifest: {
            id, name: namespace, namespace, version: '1.0.0', type: 'app',
            docs: docs.map((name) => ({ name, label: name, content: `# ${name}` })), books,
        },
    });
    const manual = (label: string, groups: unknown[]) => ({ name: 'field_manual', label, groups });
    let booted: Booted | undefined;
    beforeAll(async () => {
        booted = await bootArtifact({
            manifest: { id: 'com.qa.host', name: 'host', version: '0.0.1', type: 'app' },
            objects: [], views: [], flows: [], requires: [], apps: [],
            packages: [
                pkg(ALPHA, 'alpha', ['alpha_guide', 'alpha_note'], [
                    manual('Alpha field manual', [
                        { key: 'own', label: 'Own', include: '*_guide' },
                        { key: 'theirs', label: 'Theirs', include: 'beta_*_guide', package: BETA },
                        { key: 'pinned', label: 'Pinned', pages: ['beta_note'], package: BETA },
                    ]),
                    { name: 'alpha_only_manual', label: 'Alpha only', groups: [{ key: 'theirs', label: 'Theirs', include: 'beta_*', package: BETA }] },
                ]),
                pkg(BETA, 'beta', ['beta_guide', 'beta_field_guide', 'beta_note'], [
                    manual('Beta field manual', [{ key: 'own', label: 'Own', include: '*_guide' }]),
                ]),
            ],
        });
    }, 120_000);
    afterAll(async () => { await shutdown(booted); });

    const shape = (body: any): unknown => [body?.label, Object.fromEntries((body?.groups ?? []).map((g: any) => [g.key, g.entries.map((e: any) => e.doc)]))];

    it('a group that names another package lists its docs, and the default rule stays in the book\'s own package', async () => {
        for (const answer of await treeReads(booted!, MEMBER, 'field_manual', { package: ALPHA })) {
            expect([answer.door, answer.status, shape(answer.body)]).toEqual([answer.door, 200, ['Alpha field manual', {
                own: ['alpha_guide'], theirs: ['beta_field_guide'], pinned: ['beta_note'],
                // The book's packages' other docs, as the read naming no package lists them.
                uncategorized: ['alpha_note'],
            }]]);
        }
    });

    it('of two packages\' books of one name, the package picks its own', async () => {
        for (const answer of await treeReads(booted!, MEMBER, 'field_manual', { package: BETA })) {
            expect([answer.door, answer.status, (shape(answer.body) as any)[0], (shape(answer.body) as any)[1].own])
                .toEqual([answer.door, 200, 'Beta field manual', ['beta_field_guide', 'beta_guide']]);
        }
    });

    it('the tree of one book is the same with and without the package that holds it', async () => {
        const bare = await treeReads(booted!, MEMBER, 'alpha_only_manual');
        const scoped = await treeReads(booted!, MEMBER, 'alpha_only_manual', { package: ALPHA });
        expect((shape(bare[0]!.body) as any)[1].theirs).toEqual(['beta_field_guide', 'beta_guide', 'beta_note']);
        for (const answer of [...bare, ...scoped]) {
            expect([answer.door, answer.status, answer.body]).toEqual([answer.door, 200, bare[0]!.body]);
        }
    });
});
