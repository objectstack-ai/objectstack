// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#38659, ruling 6942962369] A bare read (`GET /meta/doc/NAME`, no
// `?package=`) that answers the environment's own doc entry beside one or more
// enabled holders of the name carries the ENVIRONMENT's envelope: no
// `_packageId` or `_packageVersion` on the item, the entry's own
// `_provenance`, no `packageId` and the entry's own `provenance` on the
// envelope. Its lock is the write doors' answer at that address, which refuse
// a save and a delete there while a holder ships the name, so the envelope
// keeps reporting both refused. Pinned in every cell: one holder and two
// holders, each in both registration orders, on the runtime dispatcher, on
// `RestServer`'s registered handler and in process (`protocol.getMetaItem`),
// for every form of the environment's entry (a stamp-less registration in the
// registry's bare slot, and a package-less stored row in both hydration
// orders: registered before the artifacts then hydrated, and hydrated after
// them). CONTROL: each holder's exact address (`?package=X`) reads X's doc
// under X's envelope.
//
// [#38952, ruling 7380913307 (B), ADR-0131 D6, ADR-0150 D4] …except a
// package-less STORED row beside exactly one enabled holder: it is that
// holder's unserved leftover, not the environment's entry. In both hydration
// orders every read naming no package (the plain read on the three
// transports, `/layers` and `/published` on both, the registry's read and the
// metadata facade's) answers the holder's doc under the holder's envelope, and
// the row stays at rest. ⛔ The stamp-less registration (no stored row) and
// every entry beside two or more holders keep the environment's envelope.
//
// [#40387, ruling 7520215027 (A)] …and the same holds when the holder set
// changes AFTER the hydration: the leftover's entry is taken down inside the
// registry verb that leaves one enabled holder, so every read answers the
// holder's doc right after it, with no hydration between. Pinned for a late
// install (the row hydrated while no package held the name), a late enable
// (hydrated while the one holder was disabled: the entry no longer wears the
// disabled holder's envelope) and an uninstall that leaves one of two holders,
// and for a late install whose artifact run a later member refuses: the run
// puts the entry back still recorded, so the retried install takes it down.
// CONTROL: a stamp-less registration (no stored row) keeps the environment's
// envelope across a late install. ⛔ A disable that leaves one of two holders
// is not pinned: the registry announces no disable (reported on the card).
//
// Booted the way `createStandaloneStack` composes a compiled artifact, as the
// sibling `meta-disabled-holder-artifact-door.test.ts` rig is.
//
// FROM (origin/main 8338d070, this rig, all four cells, both forms, measured):
// every transport's plain read served the entry's body under the FIRST
// registered holder's envelope (`item._packageId` and `packageId` that
// holder, `_provenance` and `provenance` `package`), so with two holders the
// package it named followed registration order. `/layers` and `/published`
// carried no package envelope; the save naming no package answered `403
// NOT_OVERRIDABLE` (and the delete, where a stored row exists), and the
// envelope said `lock: full`, `editable` and `deletable` false.
//
// FROM (#40387, origin/main 6ebbd5cb4b on this rig, measured): late install,
// the plain read and the registry's `getItem` and `resolveItem` answered the
// stored row (`environment doc`, `_provenance` `org`) until the next
// hydration; late enable, the registry's two reads answered the row's body
// stamped `com.qa.alpha` (`_provenance` `package`), and a hydration did not
// heal it; uninstall of one of two holders, the plain read and the registry's
// two reads answered the row until the next hydration.
//
// FROM (#38952, origin/main 57357aba's hydration on this rig, measured by
// reverting it): beside one holder, in both hydration orders, the plain read
// on the three transports, `/layers` and `/published` answered the holder's
// doc, while the registry's read served the stored row's body under the
// holder's envelope (`environment doc` stamped `com.qa.alpha`).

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
import type { IMetadataService } from '@objectstack/spec/contracts';
import { HttpDispatcher } from '../http-dispatcher.js';
import { AppPlugin } from '../app-plugin.js';
import { loadArtifactBundle } from '../load-artifact-bundle.js';
import { createPackageDocMembers, packageDocsReadGate } from './mcp-package-docs.js';

const CALLER = { userId: 'u_bare_read_envelope', tenantId: 'org_qa', isSystem: true, positions: [], permissions: [], systemPermissions: ['manage_metadata'] };
const ALPHA = 'com.qa.alpha';
const BETA = 'com.qa.beta';
const NAME = 'shared_doc';
const labelOf = (id: string) => `${id.split('.').pop()} doc`;

/** One package body; it ships the doc only when `ships` names it, and the books `books` gives it. */
const docBodyOf = (ships: readonly string[], books: Readonly<Record<string, unknown[]>> = {}) => (id: string) => ({
    manifest: {
        id, name: id.split('.').pop(), namespace: id.split('.').pop(), version: '1.0.0', type: 'app',
        docs: ships.includes(id) ? [{ name: NAME, label: labelOf(id), content: `# ${id.split('.').pop()}` }] : [],
        ...(books[id] ? { books: books[id] } : {}),
    },
});

interface Booted { kernel: ObjectKernel; engine: ObjectQL; root: string }

async function bootArtifactKernel(
    order: readonly string[],
    ships: readonly string[],
    books: Readonly<Record<string, unknown[]>> = {},
): Promise<Booted> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const root = mkdtempSync(join(tmpdir(), 'os-meta-bare-read-envelope-'));
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: { id: 'com.qa.host', name: 'host', version: '0.0.1', type: 'app' },
        objects: [], views: [], apps: [], flows: [], requires: [],
        packages: order.map(docBodyOf(ships, books)),
    }));
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    const bundle = await loadArtifactBundle(artifact, { tag: '[#38659 rig]', unwrapEnvelope: true });
    await kernel.use(new AppPlugin(bundle, undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    return { kernel, engine, root };
}

const errorCodeOf = (body: any): unknown => (body?.error && typeof body.error === 'object' ? body.error.code : body?.code);

/** The plain read (or, with `suffix`, its `/layers` or `/published` twin) on the runtime dispatcher. */
async function viaDispatcher(kernel: ObjectKernel, query: Record<string, string>, suffix = '') {
    const path = `/meta/doc/${NAME}${suffix}`;
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
    try {
        const out: any = await dispatcher.dispatch('GET', path, {}, query, { request: new Request(`http://localhost/api/v1${path}`) } as any, '/api/v1');
        return { status: out.response?.status as number | undefined, body: out.response?.body?.data ?? out.response?.body };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { status: thrown.status, body: { code: thrown.code, message: String((e as Error)?.message ?? '') } };
    }
}

/** The plain read (or, with `suffix`, its `/layers` or `/published` twin) on `RestServer`, through its registered handler. */
async function viaRest(booted: Booted, query: Record<string, string>, suffix = '') {
    const noop = () => {};
    const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest: any = new RestServer(server as any, booted.kernel.getService('protocol') as any, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => ({ ...CALLER });
    rest.objectQLProvider = async () => booted.engine;
    rest.metadataServiceProvider = async () => booted.kernel.getService('metadata');
    rest.registerRoutes();
    const handler = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `/api/v1/meta/:type/:name${suffix}`)?.handler;
    expect(handler, `precondition: RestServer registers GET /meta/:type/:name${suffix}`).toBeTruthy();
    const res: any = { statusCode: 200, body: undefined };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (out: unknown) => { res.body = out; return res; };
    res.header = () => res; res.setHeader = noop; res.send = () => res; res.end = () => res;
    await handler({ method: 'GET', path: `/api/v1/meta/doc/${NAME}${suffix}`, params: { type: 'doc', name: NAME }, headers: {}, query }, res);
    return { status: res.statusCode as number, body: res.body?.data ?? res.body };
}

/** The plain read in process, through the kernel's protocol. */
async function inProcess(booted: Booted, query: Record<string, string>) {
    const protocol = booted.kernel.getService<any>('protocol');
    try {
        return { status: 200, body: await protocol.getMetaItem({ type: 'doc', name: NAME, ...(query.package ? { packageId: query.package } : {}) }) };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { status: thrown.status, body: { code: thrown.code } };
    }
}

/** The plain read of the doc on the three transports. */
async function plainReads(booted: Booted, query: Record<string, string> = {}) {
    const at = query.package ? `?package=${query.package}` : '';
    return [
        { door: `dispatcher doc/${NAME}${at}`, ...(await viaDispatcher(booted.kernel, query)) },
        { door: `rest doc/${NAME}${at}`, ...(await viaRest(booted, query)) },
        { door: `in-process getMetaItem doc/${NAME}${at}`, ...(await inProcess(booted, query)) },
    ];
}

/** The `/layers` and `/published` doors of the doc, naming no package, on both transports. */
async function layerAndPublishedReads(booted: Booted) {
    const answers: Array<{ door: string; status: number | undefined; body: any }> = [];
    for (const suffix of ['/layers', '/published'] as const) {
        answers.push({ door: `dispatcher doc/${NAME}${suffix}`, ...(await viaDispatcher(booted.kernel, {}, suffix)) });
        answers.push({ door: `rest doc/${NAME}${suffix}`, ...(await viaRest(booted, {}, suffix)) });
    }
    return answers;
}

/** What an answer says about whose item it is: its body's stamp and its envelope. */
const envelopeOf = (answer: { status: number | undefined; body: any }) => {
    const item = answer.body?.item;
    return {
        status: answer.status,
        label: item?.label,
        itemPackageId: item?._packageId,
        itemPackageVersion: item?._packageVersion,
        itemProvenance: item?._provenance,
        packageId: answer.body?.packageId,
        packageVersion: answer.body?.packageVersion,
        provenance: answer.body?.provenance,
    };
};

/** An outcome of a write door: resolved, or its refusal's code and status. */
const settle = (write: Promise<unknown>) => write.then(
    () => ({ ok: true as const }),
    (e: any) => ({ ok: false as const, code: e?.code, status: e?.status }),
);

/** The environment's package-less `sys_metadata` row of the name. */
async function storeEnvironmentRow(booted: Booted): Promise<void> {
    await booted.engine.insert('sys_metadata', {
        type: 'doc', name: NAME, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
        metadata: JSON.stringify({ name: NAME, label: 'environment doc', content: '# env' }),
    }, { context: { isSystem: true } } as any);
}

/** The boot hydration of the stored rows (`loadMetaFromDb`), run after the artifacts as a boot runs it. */
async function hydrate(booted: Booted): Promise<void> {
    const load = await booted.kernel.getService<any>('protocol').loadMetaFromDb();
    expect(load.errors, 'the boot hydration').toBe(0);
}

/** The environment's own entry, in each form it takes in the registry's bare slot. */
const ENTRY_FORMS = [
    {
        form: 'a stamp-less registration in the bare slot',
        label: 'bare entry',
        provenance: undefined,
        storedRow: false,
        lay: async (booted: Booted) => {
            booted.engine.registry.registerItem('doc', { name: NAME, label: 'bare entry', content: '# bare' } as never, 'name' as never);
        },
    },
    {
        form: 'a package-less stored row, registered before the artifacts, then the boot hydration',
        label: 'environment doc',
        provenance: 'org',
        storedRow: true,
        lay: async (booted: Booted) => {
            await storeEnvironmentRow(booted);
            booted.engine.registry.registerItem('doc', { name: NAME, label: 'environment doc', content: '# env', _provenance: 'org' } as never, 'name' as never);
            await hydrate(booted);
        },
    },
    {
        form: 'a package-less stored row, hydrated after the artifacts',
        label: 'environment doc',
        provenance: 'org',
        storedRow: true,
        lay: async (booted: Booted) => {
            await storeEnvironmentRow(booted);
            await hydrate(booted);
        },
    },
] as const;

/**
 * [#38952, ruling 7380913307 (B)] Which doc a read naming no package answers
 * for a form: beside exactly ONE enabled holder a package-less stored row is
 * that holder's unserved leftover (ADR-0131 D6, ADR-0150 D4), so the holder's
 * doc answers; the stamp-less registration (no stored row) and every entry
 * beside two or more holders stay the environment's entry.
 */
const servesHolder = (form: { storedRow: boolean }, ships: readonly string[]): boolean => form.storedRow && ships.length === 1;

async function clearEntry(booted: Booted): Promise<void> {
    (booted.engine.registry as unknown as { metadata: Map<string, Map<string, unknown>> }).metadata.get('doc')?.delete(NAME);
    await booted.engine.delete('sys_metadata', { where: { type: 'doc', name: NAME }, multi: true, context: { isSystem: true } } as any);
}

describe.each([
    { cell: 'one holder, registered first', order: [ALPHA, BETA], ships: [ALPHA] },
    { cell: 'one holder, registered last', order: [BETA, ALPHA], ships: [ALPHA] },
    { cell: 'two holders, alpha registered first', order: [ALPHA, BETA], ships: [ALPHA, BETA] },
    { cell: 'two holders, beta registered first', order: [BETA, ALPHA], ships: [ALPHA, BETA] },
])('[#38659] the bare doc read of the environment\'s own entry: $cell', ({ order, ships }) => {
    let booted: Booted | undefined;

    beforeAll(async () => {
        booted = await bootArtifactKernel(order, ships);
    }, 120_000);

    afterAll(async () => {
        if (!booted) return;
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(booted.root, { recursive: true, force: true });
    });

    it.each(ENTRY_FORMS)('$form: every transport serves the entry under the environment\'s envelope, or [#38952] beside one holder a stored row is unserved and the holder\'s doc answers', async (form) => {
        const { label, provenance, lay } = form;
        await lay(booted!);
        try {
            if (servesHolder(form, ships)) {
                const holder = ships[0]!;
                for (const answer of await plainReads(booted!)) {
                    const seen = envelopeOf(answer);
                    expect([answer.door, seen.status, seen.label, seen.itemPackageId, seen.itemProvenance, seen.packageId, seen.provenance], JSON.stringify(answer.body))
                        .toEqual([answer.door, 200, labelOf(holder), holder, 'package', holder, 'package']);
                    expect(JSON.stringify(answer.body), answer.door).not.toContain('environment doc');
                }
                // `/layers` and `/published` naming no package answer the holder's
                // doc too: its code layer is the effective one, under its envelope.
                // `/layers` still reports the row at rest as its stored overlay
                // layer, the stored fact it reads whether or not a read adopts it.
                for (const answer of await layerAndPublishedReads(booted!)) {
                    const served = answer.door.endsWith('/layers') ? answer.body?.effective : answer.body;
                    expect([answer.door, answer.status, served?.label, served?._packageId, served?._provenance], JSON.stringify(answer.body))
                        .toEqual([answer.door, 200, labelOf(holder), holder, 'package']);
                    if (answer.door.endsWith('/layers')) {
                        expect([answer.door, answer.body?.code?.label, answer.body?.packageId, answer.body?.provenance, answer.body?.overlay?.label])
                            .toEqual([answer.door, labelOf(holder), holder, 'package', 'environment doc']);
                    }
                }
                // The registry's own read and the facade read agree with the doors.
                const direct: any = booted!.engine.registry.getItem('doc', NAME);
                expect([direct?.label, direct?._packageId], 'registry.getItem').toEqual([labelOf(holder), holder]);
                const facade = await booted!.kernel.getService<IMetadataService>('metadata').get('doc', NAME) as { label?: unknown; _packageId?: unknown } | undefined;
                expect([facade?.label, facade?._packageId], 'metadata facade get').toEqual([labelOf(holder), holder]);
                // The row is declined by the judgment the sealed sibling types'
                // rows are declined by, the reads' own predicate.
                const protocol = booted!.kernel.getService<any>('protocol');
                expect(protocol.declinesStoredRow('doc', NAME, { type: 'doc', package_id: null, metadata: { name: NAME, label: 'environment doc' } }), 'declinesStoredRow').toBe(true);
                // The row stays at rest, untouched.
                const rows: any[] = await booted!.engine.find('sys_metadata', { where: { type: 'doc', name: NAME }, context: { isSystem: true } });
                expect(rows.map((r) => [r.package_id ?? null, r.state, JSON.parse(String(r.metadata)).label]), 'the stored row').toEqual([[null, 'active', 'environment doc']]);
                return;
            }
            for (const answer of await plainReads(booted!)) {
                expect([answer.door, envelopeOf(answer)], JSON.stringify(answer.body)).toEqual([answer.door, {
                    status: 200,
                    label,
                    itemPackageId: undefined,
                    itemPackageVersion: undefined,
                    itemProvenance: provenance,
                    packageId: undefined,
                    packageVersion: undefined,
                    provenance,
                }]);
                for (const holder of ships) expect(JSON.stringify(answer.body), answer.door).not.toContain(holder);
            }
        } finally {
            await clearEntry(booted!);
        }
    });

    // The lock is not this card's change: the envelope keeps reporting the
    // write doors' verdict. The save naming no package is refused in both
    // forms; the delete is asked only where a stored row exists, since with
    // none this host-config rig's delete door has no row to remove.
    it.each(ENTRY_FORMS)('$form: the envelope\'s lock is the write doors\' answer at the same address', async ({ storedRow, lay }) => {
        await lay(booted!);
        try {
            const protocol = booted!.kernel.getService<any>('protocol');
            const save = await settle(protocol.saveMetaItem({ type: 'doc', name: NAME, item: { name: NAME, label: 'saved', content: '# saved' } }));
            expect(save).toEqual({ ok: false, code: 'NOT_OVERRIDABLE', status: 403 });
            if (storedRow) {
                const remove = await settle(protocol.deleteMetaItem({ type: 'doc', name: NAME }));
                expect(remove).toEqual({ ok: false, code: 'NOT_OVERRIDABLE', status: 403 });
            }
            for (const answer of await plainReads(booted!)) {
                expect([answer.door, answer.status, answer.body?.lock, answer.body?.editable, answer.body?.deletable], JSON.stringify(answer.body))
                    .toEqual([answer.door, 200, 'full', false, false]);
            }
        } finally {
            await clearEntry(booted!);
        }
    });

    it.each(ENTRY_FORMS)('CONTROL ($form present): each holder\'s `?package=` reads its own doc under its own envelope', async ({ lay }) => {
        await lay(booted!);
        try {
            for (const holder of ships) {
                for (const answer of await plainReads(booted!, { package: holder })) {
                    const seen = envelopeOf(answer);
                    expect([answer.door, seen.status, seen.label, seen.itemPackageId, seen.itemProvenance, seen.packageId, seen.provenance], JSON.stringify(answer.body))
                        .toEqual([answer.door, 200, labelOf(holder), holder, 'package', holder, 'package']);
                }
            }
        } finally {
            await clearEntry(booted!);
        }
    });

    it('CONTROL (no entry): one holder is served under its own envelope; two holders are refused 409 naming both', async () => {
        for (const answer of await plainReads(booted!)) {
            if (ships.length === 1) {
                const seen = envelopeOf(answer);
                expect([answer.door, seen.status, seen.label, seen.itemPackageId, seen.packageId, seen.provenance], JSON.stringify(answer.body))
                    .toEqual([answer.door, 200, labelOf(ships[0]!), ships[0], ships[0], 'package']);
            } else {
                expect([answer.door, answer.status, errorCodeOf(answer.body)], JSON.stringify(answer.body))
                    .toEqual([answer.door, 409, 'RESOURCE_CONFLICT']);
            }
        }
    });
});

// [#38977, ruling 6942962369, maintainer's answer B "list it"] The list door
// (`GET /meta/doc`, no `?package=`) lists the environment's own doc entry
// beside one and beside two enabled holders of its name, under the
// ENVIRONMENT's envelope (no `_packageId` or `_packageVersion`, the entry's
// own `_provenance`), as the bare by-name read above serves it; each holder's
// doc keeps its own envelope in the same list (#22024), and a list scoped to a
// holder (`?package=X`) is unchanged. Pinned on the runtime dispatcher, on
// `RestServer`'s registered handler and in process (`protocol.getMetaItems`
// and its execution face), for both forms of the entry, except the stored row
// beside ONE holder: under ruling 7380913307 (B) that row is the holder's
// unserved leftover, not the environment's entry, and the list read's own
// hydration still stamps it as the holder's (#38952), so that cell is
// #38952's. CONTROL: another sealed type (`book`) keeps declining the same
// arrangement, as it does today.
//
// FROM (origin/main c524352c, this rig, every cell pinned here, measured):
// each transport's list left the environment's entry out — only the holders'
// docs, each under its own envelope — while the bare by-name read served it.

/** The plain list read on the runtime dispatcher. */
async function listViaDispatcher(kernel: ObjectKernel, type: string, query: Record<string, string>) {
    const path = `/meta/${type}`;
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
    const out: any = await dispatcher.dispatch('GET', path, {}, query, { request: new Request(`http://localhost/api/v1${path}`) } as any, '/api/v1');
    return { status: out.response?.status as number | undefined, body: out.response?.body?.data ?? out.response?.body };
}

/** The plain list read on `RestServer`, through its registered handler. */
async function listViaRest(booted: Booted, type: string, query: Record<string, string>) {
    const noop = () => {};
    const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest: any = new RestServer(server as any, booted.kernel.getService('protocol') as any, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => ({ ...CALLER });
    rest.objectQLProvider = async () => booted.engine;
    rest.metadataServiceProvider = async () => booted.kernel.getService('metadata');
    rest.registerRoutes();
    const handler = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type')?.handler;
    expect(handler, 'precondition: RestServer registers GET /meta/:type').toBeTruthy();
    const res: any = { statusCode: 200, body: undefined };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (out: unknown) => { res.body = out; return res; };
    res.header = () => res; res.setHeader = noop; res.send = () => res; res.end = () => res;
    await handler({ method: 'GET', path: `/api/v1/meta/${type}`, params: { type }, headers: {}, query }, res);
    return { status: res.statusCode as number, body: res.body?.data ?? res.body };
}

/** The list read of `type` on the three transports, and the in-process execution face. */
async function listReads(booted: Booted, type: string, query: Record<string, string> = {}) {
    const at = query.package ? `?package=${query.package}` : '';
    const protocol = booted.kernel.getService<any>('protocol');
    return [
        { door: `dispatcher ${type}${at}`, ...(await listViaDispatcher(booted.kernel, type, query)) },
        { door: `rest ${type}${at}`, ...(await listViaRest(booted, type, query)) },
        { door: `in-process getMetaItems ${type}${at}`, status: 200, body: await protocol.getMetaItems({ type, ...(query.package ? { packageId: query.package } : {}) }) },
        { door: `in-process getMetaItemsForExecution ${type}${at}`, status: 200, body: await protocol.getMetaItemsForExecution({ type, ...(query.package ? { packageId: query.package } : {}) }) },
    ];
}

/** Each listed item of the name, as whose item the list says it is, in a stable order. */
const listedOf = (answer: { body: any }, name: string) => {
    const items: any[] = Array.isArray(answer.body) ? answer.body : (answer.body?.items ?? []);
    return items
        .filter((it) => it?.name === name)
        .map((it) => ({ label: it.label, packageId: it._packageId, packageVersion: it._packageVersion, provenance: it._provenance }))
        .sort((x, y) => String(x.packageId ?? '').localeCompare(String(y.packageId ?? '')));
};

describe.each([
    { cell: 'one holder, registered first', order: [ALPHA, BETA], ships: [ALPHA] },
    { cell: 'one holder, registered last', order: [BETA, ALPHA], ships: [ALPHA] },
    { cell: 'two holders, alpha registered first', order: [ALPHA, BETA], ships: [ALPHA, BETA] },
    { cell: 'two holders, beta registered first', order: [BETA, ALPHA], ships: [ALPHA, BETA] },
])('[#38977] the doc list lists the environment\'s own entry: $cell', ({ order, ships }) => {
    let booted: Booted | undefined;

    beforeAll(async () => {
        booted = await bootArtifactKernel(order, ships);
    }, 120_000);

    afterAll(async () => {
        if (!booted) return;
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(booted.root, { recursive: true, force: true });
    });

    const holderEntries = () => ships.map((holder) => ({ label: labelOf(holder), packageId: holder, packageVersion: '1.0.0', provenance: 'package' }));

    // The stored-row form beside one holder is #38952's cell (header).
    const forms = ENTRY_FORMS.filter((form) => !form.storedRow || ships.length > 1);

    it.each(forms)('$form: every transport lists the entry under the environment\'s envelope, beside each holder\'s own', async ({ label, provenance, lay }) => {
        await lay(booted!);
        try {
            const entry = { label, packageId: undefined, packageVersion: undefined, provenance };
            for (const answer of await listReads(booted!, 'doc')) {
                expect([answer.door, answer.status, listedOf(answer, NAME)], JSON.stringify(answer.body))
                    .toEqual([answer.door, 200, [entry, ...holderEntries()]]);
            }
            // The same envelope the bare by-name read serves the entry under.
            const byName = envelopeOf(await inProcess(booted!, {}));
            expect([byName.label, byName.itemPackageId, byName.itemPackageVersion, byName.itemProvenance])
                .toEqual([entry.label, entry.packageId, entry.packageVersion, entry.provenance]);
        } finally {
            await clearEntry(booted!);
        }
    });

    it.each(ENTRY_FORMS)('CONTROL ($form present): each holder\'s `?package=` list holds its own doc under its own envelope, and no entry', async ({ lay }) => {
        await lay(booted!);
        try {
            for (const holder of ships) {
                for (const answer of await listReads(booted!, 'doc', { package: holder })) {
                    expect([answer.door, answer.status, listedOf(answer, NAME)], JSON.stringify(answer.body))
                        .toEqual([answer.door, 200, [{ label: labelOf(holder), packageId: holder, packageVersion: '1.0.0', provenance: 'package' }]]);
                }
            }
        } finally {
            await clearEntry(booted!);
        }
    });

    it('CONTROL (no entry): the list holds each holder\'s doc under its own envelope, and nothing else of the name', async () => {
        for (const answer of await listReads(booted!, 'doc')) {
            expect([answer.door, answer.status, listedOf(answer, NAME)], JSON.stringify(answer.body))
                .toEqual([answer.door, 200, holderEntries()]);
        }
    });
});

describe('[#38977] CONTROL: another sealed type keeps declining the environment\'s bare-slot entry in its list', () => {
    const BOOK = 'shared_book';
    let booted: Booted | undefined;

    beforeAll(async () => {
        const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
        const root = mkdtempSync(join(tmpdir(), 'os-meta-list-sealed-book-'));
        const engine = new ObjectQL();
        engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
        const artifact = join(root, 'objectstack.json');
        writeFileSync(artifact, JSON.stringify({
            manifest: { id: 'com.qa.host', name: 'host', version: '0.0.1', type: 'app' },
            objects: [], views: [], apps: [], flows: [], requires: [],
            packages: [ALPHA].map((id) => ({
                manifest: {
                    id, name: id.split('.').pop(), namespace: id.split('.').pop(), version: '1.0.0', type: 'app',
                    books: [{ name: BOOK, label: 'alpha book', groups: [] }],
                },
            })),
        }));
        await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root } as any));
        await kernel.use(new ObjectQLPlugin({ ql: engine }));
        const bundle = await loadArtifactBundle(artifact, { tag: '[#38977 rig]', unwrapEnvelope: true });
        await kernel.use(new AppPlugin(bundle, undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
        await kernel.bootstrap();
        await engine.syncSchemas();
        booted = { kernel, engine, root };
    }, 120_000);

    afterAll(async () => {
        if (!booted) return;
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(booted.root, { recursive: true, force: true });
    });

    it('a stamp-less `book` entry beside its one holder is not listed; the holder\'s book is, under its own envelope', async () => {
        booted!.engine.registry.registerItem('book', { name: BOOK, label: 'bare entry', groups: [] } as never, 'name' as never);
        expect(booted!.kernel.getService<any>('protocol').isStoredEntryOfDeclinedName('book', { name: BOOK }), 'precondition: the book entry is declined').toBe(true);
        for (const answer of await listReads(booted!, 'book')) {
            expect([answer.door, answer.status, listedOf(answer, BOOK)], JSON.stringify(answer.body))
                .toEqual([answer.door, 200, [{ label: 'alpha book', packageId: ALPHA, packageVersion: '1.0.0', provenance: 'package' }]]);
        }
    });
});

// [#38977, ruling 6942962369, maintainer's ruling B] The MCP docs door
// (`read_package_doc`, `search_package_docs`) reads the same list, so with no
// `package` sent it answers the environment's own entry beside one and beside
// two enabled holders, as the bare by-name read does; `package` still reads
// each holder's own page; a search hit for the entry reads back as the entry.
// Driven through the members the `/mcp` door builds, over this rig's protocol
// and the `/meta` read gate as this caller. CONTROL: with no entry, one
// holder's page is read with no package and two holders' name is refused
// until `package` names one, the refusal naming only the holders.
//
// FROM (f207f62d, this rig, measured): beside one holder plus the entry the
// read with no package answered 400 VALIDATION_ERROR naming the holder and
// '(none)'; beside two holders it answered the same 400 naming all three.

/** The MCP docs members over a booted rig, as `/mcp` builds them for {@link CALLER}. */
function mcpDocsOf(booted: Booted) {
    const protocol = booted.kernel.getService<any>('protocol');
    return createPackageDocMembers(async () => ({
        protocol,
        readGate: packageDocsReadGate(protocol, { ...CALLER }, async (name) => {
            try { return booted.kernel.getService(name); } catch { return undefined; }
        }),
    }));
}

const MCP_MAX = { maxResults: 10, maxContents: 50 };

describe.each([
    { cell: 'one holder, registered first', order: [ALPHA, BETA], ships: [ALPHA] },
    { cell: 'one holder, registered last', order: [BETA, ALPHA], ships: [ALPHA] },
    { cell: 'two holders, alpha registered first', order: [ALPHA, BETA], ships: [ALPHA, BETA] },
    { cell: 'two holders, beta registered first', order: [BETA, ALPHA], ships: [ALPHA, BETA] },
])('[#38977] the MCP docs door answers the environment\'s own entry first: $cell', ({ order, ships }) => {
    let booted: Booted | undefined;

    beforeAll(async () => {
        booted = await bootArtifactKernel(order, ships);
    }, 120_000);

    afterAll(async () => {
        if (!booted) return;
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(booted.root, { recursive: true, force: true });
    });

    // The stored-row form beside one holder is #38952's cell (the list pin's header).
    const forms = ENTRY_FORMS.filter((form) => !form.storedRow || ships.length > 1);

    it.each(forms)('$form: read_package_doc with no package answers the entry; package reads each holder\'s own page', async ({ label, lay }) => {
        await lay(booted!);
        try {
            const docs = mcpDocsOf(booted!);
            const read = await docs.readPackageDoc({ name: NAME });
            expect([read.name, read.title, 'package' in read, 'url' in read]).toEqual([NAME, label, false, false]);
            for (const holder of ships) {
                const own = await docs.readPackageDoc({ name: NAME, package: holder });
                expect([own.package, own.title]).toEqual([holder, labelOf(holder)]);
            }
        } finally {
            await clearEntry(booted!);
        }
    });

    it.each(forms)('$form: a search_package_docs hit for the entry, read back with read_package_doc, is the entry', async ({ label, lay }) => {
        await lay(booted!);
        try {
            const docs = mcpDocsOf(booted!);
            const found = await docs.searchPackageDocs({ terms: [label] }, MCP_MAX);
            const hits = found.results.filter((hit: any) => hit.name === NAME);
            expect(hits.map((hit: any) => [hit.title, hit.package])).toEqual([[label, undefined]]);
            const [hit] = hits;
            const read = await docs.readPackageDoc({ name: hit.name, ...(hit.package ? { package: hit.package } : {}) });
            expect([read.name, read.title, 'package' in read]).toEqual([NAME, label, false]);
        } finally {
            await clearEntry(booted!);
        }
    });

    it('CONTROL (no entry): one holder\'s page is read with no package; two holders\' name is refused 400 naming only the holders', async () => {
        const docs = mcpDocsOf(booted!);
        const outcome = await docs.readPackageDoc({ name: NAME }).then(
            (read: any) => ({ ok: true, package: read.package }),
            (e: any) => ({ ok: false, code: e?.code, status: e?.status, message: String(e?.message) }),
        );
        if (ships.length === 1) {
            expect(outcome).toEqual({ ok: true, package: ships[0] });
        } else {
            expect(outcome).toMatchObject({ ok: false, code: 'VALIDATION_ERROR', status: 400 });
            const { message } = outcome as { message: string };
            for (const holder of ships) expect(message).toContain(holder);
            expect(message).not.toContain('(none)');
        }
    });
});

// [#38977, ruling 7511624561 on ADR-0046 §6.2.1 / ADR-0048 §3.3] The book tree
// reads the same doc list, so beside the environment's entry a book of a
// package that ships the name shows that package's own doc: its pinned page
// keeps the package's label and its implicit book lists the name once. A
// package that ships no doc of the name still gets the entry in its implicit
// book, as every package-less doc does.
//
// FROM (b0f81eac, this rig, measured): the pinned page read the entry's label
// and the holder's implicit book listed the name twice.
describe.each([
    { cell: 'one holder', order: [ALPHA, BETA], ships: [ALPHA] },
    { cell: 'two holders', order: [BETA, ALPHA], ships: [ALPHA, BETA] },
])('[#38977] the book tree shows a package\'s own doc beside the environment\'s entry: $cell', ({ order, ships }) => {
    const MANUAL = 'alpha_manual';
    let booted: Booted | undefined;

    beforeAll(async () => {
        booted = await bootArtifactKernel(order, ships, {
            [ALPHA]: [{ name: MANUAL, label: 'Alpha manual', audience: 'org', groups: [{ key: 'start', label: 'Start', pages: [NAME] }] }],
        });
    }, 120_000);

    afterAll(async () => {
        if (!booted) return;
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(booted.root, { recursive: true, force: true });
    });

    async function treeOf(name: string) {
        const path = `/meta/book/${name}/tree`;
        const dispatcher = new HttpDispatcher(booted!.kernel as any, undefined, { enforceProjectMembership: false });
        (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
        const out: any = await dispatcher.dispatch('GET', path, {}, {}, { request: new Request(`http://localhost/api/v1${path}`) } as any, '/api/v1');
        const tree = out.response?.body?.data ?? out.response?.body;
        return [out.response?.status, Object.fromEntries((tree?.groups ?? []).map((g: any) => [g.key, g.entries.map((e: any) => e.label)]))];
    }

    const forms = ENTRY_FORMS.filter((form) => !form.storedRow || ships.length > 1);

    it.each(forms)('$form: each holder\'s book shows its own doc; a non-holder\'s implicit book shows the entry', async ({ label, lay }) => {
        await lay(booted!);
        try {
            expect(await treeOf(MANUAL)).toEqual([200, { start: [labelOf(ALPHA)] }]);
            for (const holder of ships) expect(await treeOf(holder)).toEqual([200, { all: [labelOf(holder)] }]);
            if (!ships.includes(BETA)) expect(await treeOf(BETA)).toEqual([200, { all: [label] }]);
        } finally {
            await clearEntry(booted!);
        }
    });

    it('CONTROL (no entry): the same trees', async () => {
        expect(await treeOf(MANUAL)).toEqual([200, { start: [labelOf(ALPHA)] }]);
        for (const holder of ships) expect(await treeOf(holder)).toEqual([200, { all: [labelOf(holder)] }]);
    });
});

/**
 * [#40387, ruling 7520215027 (A)] The holder set changes after the hydration.
 * Each cell boots its own kernel: the transition is the thing under test.
 */
describe('[#40387] a package-less stored doc row is taken down when a late install, enable or uninstall leaves one enabled holder', () => {
    const live: Booted[] = [];
    const bootCell = async (order: readonly string[], ships: readonly string[]) => {
        const booted = await bootArtifactKernel(order, ships);
        live.push(booted);
        return booted;
    };

    afterAll(async () => {
        for (const booted of live) {
            if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
            rmSync(booted.root, { recursive: true, force: true });
        }
    });

    /** Alpha's package body, shipping the doc, as a late install door hands it to the engine. */
    const alphaBody = () => docBodyOf([ALPHA])(ALPHA).manifest;

    /** Every read naming no package answers alpha's doc under alpha's envelope, and the row stays at rest. */
    async function expectHolderServed(booted: Booted, transition: string): Promise<void> {
        for (const answer of await plainReads(booted)) {
            const seen = envelopeOf(answer);
            expect([transition, answer.door, seen.status, seen.packageId, seen.provenance], JSON.stringify(answer.body))
                .toEqual([transition, answer.door, 200, ALPHA, 'package']);
            expect(JSON.stringify(answer.body), `${transition} ${answer.door}`).not.toContain('environment doc');
        }
        const direct: any = booted.engine.registry.getItem('doc', NAME);
        expect([transition, 'registry.getItem', direct?.label, direct?._packageId]).toEqual([transition, 'registry.getItem', labelOf(ALPHA), ALPHA]);
        const resolved: any = booted.engine.registry.resolveItem('doc', NAME);
        expect([transition, 'registry.resolveItem', resolved?.label, resolved?._packageId]).toEqual([transition, 'registry.resolveItem', labelOf(ALPHA), ALPHA]);
        const rows: any[] = await booted.engine.find('sys_metadata', { where: { type: 'doc', name: NAME }, context: { isSystem: true } });
        expect(rows.map((r) => [r.package_id ?? null, r.state, JSON.parse(String(r.metadata)).label]), `${transition}: the stored row`).toEqual([[null, 'active', 'environment doc']]);
    }

    it('late install: a row hydrated while no package held the name is taken down inside the install', async () => {
        const booted = await bootCell([BETA], []);
        await storeEnvironmentRow(booted);
        await hydrate(booted);
        // Precondition: no holder, the environment's own doc.
        const before: any = booted.engine.registry.getItem('doc', NAME);
        expect([before?.label, before?._provenance, before?._packageId]).toEqual(['environment doc', 'org', undefined]);
        booted.engine.registerApp(alphaBody());
        await expectHolderServed(booted, 'after the install');
        // The metadata facade is not asserted here: it does not see a body
        // registered after the boot through the engine (it answers no doc of
        // the name, row or none), which is no part of this card.
    }, 120_000);

    it('late install refused by a later member of its artifact, then installed again: the put-back entry is still taken down', async () => {
        // An artifact registers its packages in ONE run (the `manifest`
        // service): alpha's install announces inside it and the heal takes the
        // entry down, then a later member is refused and the run puts the
        // entry back. The retried install must still find it to heal.
        const booted = await bootCell([BETA], []);
        await storeEnvironmentRow(booted);
        await hydrate(booted);
        const manifests = booted.kernel.getService<{ register(artifact: unknown): unknown }>('manifest');
        const alphaWithObject = () => ({ ...alphaBody(), objects: [{ name: 'qa_alpha_thing', label: 'Thing', fields: { title: { name: 'title', label: 'Title', type: 'text' } } }] });
        const colliding = { id: 'com.qa.alpha.extra', name: 'alpha_extra', namespace: 'alpha', version: '1.0.0', type: 'app',
            objects: [{ name: 'qa_alpha_thing', label: 'Thing (extra)', fields: { size: { name: 'size', label: 'Size', type: 'number' } } }] };
        const refused = await settle(Promise.resolve().then(() => manifests.register({ packages: [{ manifest: alphaWithObject() }, { manifest: colliding }] })));
        expect(refused, 'the later member is refused, and the run with it').toEqual({ ok: false, code: 'DUPLICATE_ARTIFACT_OBJECT_NAME', status: 422 });
        // Precondition: the refused run left nothing of alpha, and the entry back as it was.
        expect(booted.engine.registry.getPackage(ALPHA), 'alpha after the refused run').toBeUndefined();
        const putBack: any = booted.engine.registry.getItem('doc', NAME);
        expect([putBack?.label, putBack?._provenance, putBack?._packageId], 'the entry after the refused run').toEqual(['environment doc', 'org', undefined]);
        // The artifact, corrected, is installed again.
        await manifests.register({ packages: [{ manifest: alphaWithObject() }] });
        await expectHolderServed(booted, 'after the retried install');
    }, 120_000);

    it('late enable: a row hydrated while the one holder was disabled wears no envelope, and is taken down inside the enable', async () => {
        const booted = await bootCell([ALPHA, BETA], [ALPHA]);
        booted.engine.registry.disablePackage(ALPHA);
        try {
            await storeEnvironmentRow(booted);
            await hydrate(booted);
            // While the holder is disabled it holds no name (ADR-0150 D3): the
            // registry answers the environment's row as its own, never stamped
            // as the disabled holder's doc.
            const disabled: any = booted.engine.registry.getItem('doc', NAME);
            expect([disabled?.label, disabled?._provenance, disabled?._packageId]).toEqual(['environment doc', 'org', undefined]);
        } finally {
            booted.engine.registry.enablePackage(ALPHA);
        }
        await expectHolderServed(booted, 'after the enable');
        const facade = await booted.kernel.getService<IMetadataService>('metadata').get('doc', NAME) as { label?: unknown; _packageId?: unknown } | undefined;
        expect([facade?.label, facade?._packageId], 'metadata facade get').toEqual([labelOf(ALPHA), ALPHA]);
    }, 120_000);

    it('uninstall of one of two holders: the environment\'s entry becomes the remaining holder\'s leftover and is taken down inside the uninstall', async () => {
        const booted = await bootCell([ALPHA, BETA], [ALPHA, BETA]);
        await storeEnvironmentRow(booted);
        await hydrate(booted);
        // Precondition: beside two holders the row is the environment's own entry.
        const before: any = booted.engine.registry.getItem('doc', NAME);
        expect([before?.label, before?._provenance, before?._packageId]).toEqual(['environment doc', 'org', undefined]);
        booted.engine.registry.uninstallPackage(BETA);
        await expectHolderServed(booted, 'after the uninstall');
    }, 120_000);

    it('CONTROL: a stamp-less registration (no stored row) keeps the environment\'s envelope across a late install', async () => {
        const booted = await bootCell([BETA], []);
        booted.engine.registry.registerItem('doc', { name: NAME, label: 'bare entry', content: '# bare' } as never, 'name' as never);
        booted.engine.registerApp(alphaBody());
        for (const answer of await plainReads(booted)) {
            const seen = envelopeOf(answer);
            expect([answer.door, seen.status, seen.label, seen.packageId], JSON.stringify(answer.body)).toEqual([answer.door, 200, 'bare entry', undefined]);
        }
        const direct: any = booted.engine.registry.getItem('doc', NAME);
        expect(direct?.label, 'registry.getItem').toBe('bare entry');
    }, 120_000);
});

/**
 * [#40496] Every holder-set change after the hydration, the ones #40387 left
 * out included: a disable that leaves one of two holders, and the reverse
 * transitions, which put a declined row back (a second holder installed or
 * enabled beside it, its one holder uninstalled or disabled). Right after the
 * registry verb, with no hydration between, every read naming no package
 * answers as a fresh hydration would: the answers are read, the boot
 * hydration is run again, and the two readings are equal, besides the doc
 * each names. The row stays at rest.
 *
 * Beside a sole holder that is disabled, the registry holds the row as the
 * environment's entry (as the hydration lays it), and the read doors withhold
 * it with that holder (seat ruling 6882483833: the holder's customization,
 * withheld with it): both HTTP doors answer 404, and the in-process read
 * answers the withheld envelope those doors map to 404, as before this card
 * and after a fresh hydration alike.
 *
 * FROM (origin/main 13a9a5f8, this rig, measured): after the disable of one
 * of two holders the registry's getItem and resolveItem answered the row
 * (`environment doc`, `_provenance` `org`) while the doors answered the other
 * holder's doc; after a second holder's install beside a declined row the
 * doors answered 409 RESOURCE_CONFLICT; after the one holder's uninstall the
 * registry's two reads answered nothing; after its disable the registry
 * answered the disabled holder's doc. A hydration changed each answer.
 */
describe('[#40496] every holder-set change after the hydration answers as a fresh hydration would', () => {
    const live: Booted[] = [];
    const bootCell = async (order: readonly string[], ships: readonly string[]) => {
        const booted = await bootArtifactKernel(order, ships);
        live.push(booted);
        return booted;
    };

    afterAll(async () => {
        for (const booted of live) {
            if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
            rmSync(booted.root, { recursive: true, force: true });
        }
    });

    /** A package body shipping the doc, as a late install door hands it to the engine. */
    const bodyOf = (id: string) => docBodyOf([id])(id).manifest;

    const registryRead = (read: () => unknown) => {
        try {
            const item = read() as { label?: unknown; _packageId?: unknown; _provenance?: unknown } | undefined;
            return { label: item?.label, packageId: item?._packageId, provenance: item?._provenance };
        } catch (e) {
            return { code: resolveThrownHttpError(e).code };
        }
    };

    /** What every read naming no package answers: the doors on the three transports, and the registry's two reads. */
    async function answersOf(booted: Booted) {
        const doors = (await plainReads(booted)).map((answer) => {
            const seen = envelopeOf(answer);
            return [answer.door, seen.status, seen.status === 200 ? seen.label : errorCodeOf(answer.body), seen.packageId];
        });
        return {
            doors,
            getItem: registryRead(() => booted.engine.registry.getItem('doc', NAME)),
            resolveItem: registryRead(() => booted.engine.registry.resolveItem('doc', NAME)),
        };
    }

    type Expected = { registry: { label: string; packageId: string | undefined }; doors: ReadonlyArray<readonly [number, string | undefined, string | undefined]> };
    const ENVIRONMENT_ROW = { label: 'environment doc', packageId: undefined };
    const ENVIRONMENT: Expected = { registry: ENVIRONMENT_ROW, doors: [[200, 'environment doc', undefined], [200, 'environment doc', undefined], [200, 'environment doc', undefined]] };
    const HOLDER = (id: string): Expected => ({ registry: { label: labelOf(id), packageId: id }, doors: [[200, labelOf(id), id], [200, labelOf(id), id], [200, labelOf(id), id]] });
    /** The sole holder is disabled: the registry holds the row as the environment's entry, and the doors withhold it with the holder. */
    const WITHHELD_WITH = (id: string): Expected => ({ registry: ENVIRONMENT_ROW, doors: [[404, 'RESOURCE_NOT_FOUND', undefined], [404, 'RESOURCE_NOT_FOUND', undefined], [200, undefined, id]] });

    /** Right after `transition`, every read answers `expected`, and a fresh hydration changes none of them. The row stays at rest. */
    async function expectAsFreshHydration(booted: Booted, transition: string, expected: Expected): Promise<void> {
        const after = await answersOf(booted);
        expect([transition, after.doors.map(([, ...answer]) => answer)]).toEqual([transition, expected.doors]);
        expect([transition, 'registry.getItem', after.getItem]).toEqual([transition, 'registry.getItem', expect.objectContaining(expected.registry)]);
        expect([transition, 'registry.resolveItem', after.resolveItem]).toEqual([transition, 'registry.resolveItem', expect.objectContaining(expected.registry)]);
        await hydrate(booted);
        expect(await answersOf(booted), `${transition}: a fresh hydration answers the same`).toEqual(after);
        const rows: any[] = await booted.engine.find('sys_metadata', { where: { type: 'doc', name: NAME }, context: { isSystem: true } });
        expect(rows.map((r) => [r.package_id ?? null, r.state, JSON.parse(String(r.metadata)).label]), `${transition}: the stored row`).toEqual([[null, 'active', 'environment doc']]);
    }

    it('the disable of one of two holders takes the entry down, and the enable that serves both again puts it back', async () => {
        const booted = await bootCell([ALPHA, BETA], [ALPHA, BETA]);
        await storeEnvironmentRow(booted);
        await hydrate(booted);
        booted.engine.registry.disablePackage(BETA);
        await expectAsFreshHydration(booted, 'after the disable of beta', HOLDER(ALPHA));
        booted.engine.registry.enablePackage(BETA);
        await expectAsFreshHydration(booted, 'after the enable of beta', ENVIRONMENT);
    }, 120_000);

    it('a second holder installed beside a declined row puts it back as the environment\'s entry, and its uninstall takes it down again', async () => {
        const booted = await bootCell([ALPHA, BETA], [ALPHA]);
        await storeEnvironmentRow(booted);
        await hydrate(booted);
        booted.engine.registerApp(bodyOf('com.qa.gamma'));
        await expectAsFreshHydration(booted, 'after the install of gamma', ENVIRONMENT);
        booted.engine.registry.uninstallPackage('com.qa.gamma');
        await expectAsFreshHydration(booted, 'after the uninstall of gamma', HOLDER(ALPHA));
    }, 120_000);

    it('the one holder uninstalled beside a declined row puts it back as the environment\'s entry', async () => {
        const booted = await bootCell([ALPHA, BETA], [ALPHA]);
        await storeEnvironmentRow(booted);
        await hydrate(booted);
        booted.engine.registry.uninstallPackage(ALPHA);
        await expectAsFreshHydration(booted, 'after the uninstall of alpha', ENVIRONMENT);
    }, 120_000);

    it('the one holder disabled beside a declined row: the registry holds the row as the environment\'s entry, never the disabled holder\'s doc; the enable takes it down again', async () => {
        const booted = await bootCell([ALPHA, BETA], [ALPHA]);
        await storeEnvironmentRow(booted);
        await hydrate(booted);
        booted.engine.registry.disablePackage(ALPHA);
        await expectAsFreshHydration(booted, 'after the disable of alpha', WITHHELD_WITH(ALPHA));
        booted.engine.registry.enablePackage(ALPHA);
        await expectAsFreshHydration(booted, 'after the enable of alpha', HOLDER(ALPHA));
    }, 120_000);

    it('a second holder\'s install refused by a later member of its artifact leaves the row declined; installed again, the row is put back', async () => {
        const booted = await bootCell([ALPHA, BETA], [ALPHA]);
        await storeEnvironmentRow(booted);
        await hydrate(booted);
        const manifests = booted.kernel.getService<{ register(artifact: unknown): unknown }>('manifest');
        const gammaWithObject = () => ({ ...bodyOf('com.qa.gamma'), objects: [{ name: 'qa_gamma_thing', label: 'Thing', fields: { title: { name: 'title', label: 'Title', type: 'text' } } }] });
        const colliding = { id: 'com.qa.gamma.extra', name: 'gamma_extra', namespace: 'gamma', version: '1.0.0', type: 'app',
            objects: [{ name: 'qa_gamma_thing', label: 'Thing (extra)', fields: { size: { name: 'size', label: 'Size', type: 'number' } } }] };
        const refused = await settle(Promise.resolve().then(() => manifests.register({ packages: [{ manifest: gammaWithObject() }, { manifest: colliding }] })));
        expect(refused, 'the later member is refused, and the run with it').toEqual({ ok: false, code: 'DUPLICATE_ARTIFACT_OBJECT_NAME', status: 422 });
        expect(booted.engine.registry.getPackage('com.qa.gamma'), 'gamma after the refused run').toBeUndefined();
        await expectAsFreshHydration(booted, 'after the refused run', HOLDER(ALPHA));
        await manifests.register({ packages: [{ manifest: gammaWithObject() }] });
        await expectAsFreshHydration(booted, 'after the retried install', ENVIRONMENT);
    }, 120_000);

    it('CONTROL: the heal leaves a stamp-less registration (no stored row) in the bare slot across a disable and an enable', async () => {
        // The registry's own read only: no stored row, so nothing is recorded
        // and nothing here is the heal's. (The doors beside one enabled holder
        // and one disabled answer the enabled holder's doc for such an entry,
        // before this card and after it; that is no holder-set heal's.)
        const booted = await bootCell([ALPHA, BETA], [ALPHA, BETA]);
        booted.engine.registry.registerItem('doc', { name: NAME, label: 'bare entry', content: '# bare' } as never, 'name' as never);
        booted.engine.registry.disablePackage(BETA);
        expect((booted.engine.registry.getItem('doc', NAME) as { label?: unknown } | undefined)?.label, 'after the disable: registry.getItem').toBe('bare entry');
        booted.engine.registry.enablePackage(BETA);
        expect((booted.engine.registry.getItem('doc', NAME) as { label?: unknown } | undefined)?.label, 'after the enable: registry.getItem').toBe('bare entry');
    }, 120_000);
});

/**
 * [#40496] The sealed sibling types of `doc` (ADR-0131 D6): a package-less
 * stored `app`, `page`, `dataset`, `book` or `mapping` row hydrated while no package shipped its name is
 * declined by the reads' own judgment once a package that ships the name is
 * installed, and served again once that package is uninstalled. Right after
 * each registry verb, every read naming no package (the plain read on the
 * dispatcher and in process, and the registry's `getItem`) answers as a fresh
 * hydration would, and the row stays at rest.
 *
 * FROM (origin/main 13a9a5f8, this rig, measured): after the late install,
 * both doors served the row's body (`environment app`) under the package's
 * envelope (`packageId` `com.qa.alpha`, `_provenance` `package`), and the
 * registry's `getItem` the row; after the uninstall, `getItem` answered
 * nothing while the doors answered the row. A hydration changed each answer.
 */
describe.each([
    { type: 'app', name: 'shared_app', row: { name: 'shared_app', label: 'environment app' }, shipped: { apps: [{ name: 'shared_app', label: 'alpha app' }] } },
    { type: 'page', name: 'shared_page', row: { name: 'shared_page', label: 'environment page', type: 'app', regions: [] }, shipped: { pages: [{ name: 'shared_page', label: 'alpha page', type: 'app', regions: [] }] } },
    { type: 'book', name: 'shared_book', row: { name: 'shared_book', label: 'environment book', groups: [] }, shipped: { books: [{ name: 'shared_book', label: 'alpha book', groups: [] }] } },
    { type: 'dataset', name: 'shared_dataset', row: { name: 'shared_dataset', label: 'environment dataset', object: 'sys_metadata', dimensions: [{ name: 'kind', label: 'Kind', field: 'type', type: 'string' }], measures: [] }, shipped: { datasets: [{ name: 'shared_dataset', label: 'alpha dataset', object: 'sys_metadata', dimensions: [{ name: 'kind', label: 'Kind', field: 'type', type: 'string' }], measures: [] }] } },
    { type: 'mapping', name: 'shared_mapping', row: { name: 'shared_mapping', label: 'environment mapping', sourceFormat: 'csv', targetObject: 'sys_metadata', fieldMapping: [] }, shipped: { mappings: [{ name: 'shared_mapping', label: 'alpha mapping', sourceFormat: 'csv', targetObject: 'sys_metadata', fieldMapping: [] }] } },
])('[#40496] a package-less stored $type row across a late install, a disable, an enable and an uninstall of a package that ships its name', ({ type, name, row, shipped }) => {
    let booted: Booted | undefined;

    afterAll(async () => {
        if (!booted) return;
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(booted.root, { recursive: true, force: true });
    });

    async function answersOf(at: Booted) {
        const protocol = at.kernel.getService<any>('protocol');
        const inProcessAnswer = await protocol.getMetaItem({ type, name }).then((out: any) => [200, out?.item?.label, out?.packageId], (e: unknown) => [resolveThrownHttpError(e).status]);
        const path = `/meta/${type}/${name}`;
        const dispatcher = new HttpDispatcher(at.kernel as any, undefined, { enforceProjectMembership: false });
        (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
        const out: any = await dispatcher.dispatch('GET', path, {}, {}, { request: new Request(`http://localhost/api/v1${path}`) } as any, '/api/v1')
            .catch((e: unknown) => ({ response: { status: resolveThrownHttpError(e).status } }));
        const body = out.response?.body?.data ?? out.response?.body;
        const registryItem = at.engine.registry.getItem(type, name) as { label?: unknown; _packageId?: unknown } | undefined;
        return {
            dispatcher: [out.response?.status, body?.item?.label, body?.packageId],
            inProcess: inProcessAnswer,
            getItem: [registryItem?.label, registryItem?._packageId],
        };
    }

    async function expectAsFreshHydration(transition: string, expected: Awaited<ReturnType<typeof answersOf>>): Promise<void> {
        const after = await answersOf(booted!);
        expect([transition, after]).toEqual([transition, expected]);
        await hydrate(booted!);
        expect(await answersOf(booted!), `${transition}: a fresh hydration answers the same`).toEqual(after);
        const rows: any[] = await booted!.engine.find('sys_metadata', { where: { type, name }, context: { isSystem: true } });
        expect(rows.map((r) => [r.package_id ?? null, r.state, JSON.parse(String(r.metadata)).label]), `${transition}: the stored row`).toEqual([[null, 'active', row.label]]);
    }

    it('each transition answers as a fresh hydration would', async () => {
        booted = await bootArtifactKernel([BETA], []);
        await booted.engine.insert('sys_metadata', {
            type, name, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
            metadata: JSON.stringify(row),
        }, { context: { isSystem: true } } as any);
        await hydrate(booted);
        const environment = { dispatcher: [200, row.label, undefined], inProcess: [200, row.label, undefined], getItem: [row.label, undefined] };
        const alpha = `alpha ${type}`;
        const holder = { dispatcher: [200, alpha, ALPHA], inProcess: [200, alpha, ALPHA], getItem: [alpha, ALPHA] };
        // Precondition: no package ships the name, the environment's own item.
        expect(await answersOf(booted)).toEqual(environment);
        booted.engine.registerApp({ id: ALPHA, name: 'alpha', namespace: 'alpha', version: '1.0.0', type: 'app', ...shipped } as any);
        await expectAsFreshHydration('after the install of alpha', holder);
        // The one shipper disabled: the doors withhold its item (404, and the
        // withheld envelope in process), and the registry keeps its artifact.
        booted.engine.registry.disablePackage(ALPHA);
        await expectAsFreshHydration('after the disable of alpha', { dispatcher: [404, undefined, undefined], inProcess: [200, undefined, ALPHA], getItem: [alpha, ALPHA] });
        booted.engine.registry.enablePackage(ALPHA);
        await expectAsFreshHydration('after the enable of alpha', holder);
        booted.engine.registry.uninstallPackage(ALPHA);
        await expectAsFreshHydration('after the uninstall of alpha', environment);
    }, 120_000);
});

/**
 * [#40496, contract review 7881683198 M1] A declined package-less row that
 * leaves the store leaves the holder-set heal nothing to lay back: after a
 * later uninstall of the one shipper, every read naming no package answers as
 * a fresh hydration does (nothing), not the removed row's body. For app, page,
 * dataset and book the row leaves through the delete naming no package, which
 * the boot report prescribes for them. A doc or mapping row is sealed against
 * that delete while a package ships the name (403 NOT_OVERRIDABLE, asserted),
 * so it leaves the way a peer replica's removal reaches this one: the row is
 * gone from the shared store and the convergence signal names no package
 * (`applyRemoteMetadataMutation`, the unknown-binding heal).
 *
 * FROM (59560d53, measured): after the uninstall, the registry's `getItem`
 * and both doors answered the deleted row's body until the next hydration.
 */
describe.each([
    { type: 'doc', removal: 'peer', name: 'gone_doc', row: { name: 'gone_doc', label: 'environment doc', content: '# environment' }, shipped: { docs: [{ name: 'gone_doc', label: 'alpha doc', content: '# alpha' }] } },
    { type: 'mapping', removal: 'peer', name: 'gone_mapping', row: { name: 'gone_mapping', label: 'environment mapping', sourceFormat: 'csv', targetObject: 'sys_metadata', fieldMapping: [] }, shipped: { mappings: [{ name: 'gone_mapping', label: 'alpha mapping', sourceFormat: 'csv', targetObject: 'sys_metadata', fieldMapping: [] }] } },
    { type: 'app', removal: 'delete', name: 'gone_app', row: { name: 'gone_app', label: 'environment app' }, shipped: { apps: [{ name: 'gone_app', label: 'alpha app' }] } },
    { type: 'page', removal: 'delete', name: 'gone_page', row: { name: 'gone_page', label: 'environment page', type: 'app', regions: [] }, shipped: { pages: [{ name: 'gone_page', label: 'alpha page', type: 'app', regions: [] }] } },
    { type: 'dataset', removal: 'delete', name: 'gone_dataset', row: { name: 'gone_dataset', label: 'environment dataset', object: 'sys_metadata', dimensions: [{ name: 'kind', label: 'Kind', field: 'type', type: 'string' }], measures: [] }, shipped: { datasets: [{ name: 'gone_dataset', label: 'alpha dataset', object: 'sys_metadata', dimensions: [{ name: 'kind', label: 'Kind', field: 'type', type: 'string' }], measures: [] }] } },
    { type: 'book', removal: 'delete', name: 'gone_book', row: { name: 'gone_book', label: 'environment book', groups: [] }, shipped: { books: [{ name: 'gone_book', label: 'alpha book', groups: [] }] } },
])('[#40496] a declined package-less $type row removed ($removal), then its one shipper uninstalled', ({ type, removal, name, row, shipped }) => {
    let booted: Booted | undefined;

    afterAll(async () => {
        if (!booted) return;
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(booted.root, { recursive: true, force: true });
    });

    async function answersOf(at: Booted) {
        const protocol = at.kernel.getService<any>('protocol');
        const inProcess = await protocol.getMetaItem({ type, name }).then((out: any) => [200, out?.item?.label], (e: unknown) => [resolveThrownHttpError(e).status]);
        const path = `/meta/${type}/${name}`;
        const dispatcher = new HttpDispatcher(at.kernel as any, undefined, { enforceProjectMembership: false });
        (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
        const out: any = await dispatcher.dispatch('GET', path, {}, {}, { request: new Request(`http://localhost/api/v1${path}`) } as any, '/api/v1')
            .catch((e: unknown) => ({ response: { status: resolveThrownHttpError(e).status } }));
        const body = out.response?.body?.data ?? out.response?.body;
        const registryItem = at.engine.registry.getItem(type, name) as { label?: unknown } | undefined;
        return { dispatcher: [out.response?.status, body?.item?.label], inProcess, getItem: registryItem?.label };
    }

    it('the uninstall answers as a fresh hydration would: no item, not the removed row', async () => {
        booted = await bootArtifactKernel([BETA], []);
        await booted.engine.insert('sys_metadata', {
            type, name, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
            metadata: JSON.stringify(row),
        }, { context: { isSystem: true } } as any);
        booted.engine.registerApp({ id: ALPHA, name: 'alpha', namespace: 'alpha', version: '1.0.0', type: 'app', ...shipped } as any);
        await hydrate(booted);
        // Precondition: the hydration declined the row beside its one shipper.
        expect((await answersOf(booted)).getItem, 'precondition: the shipper\'s item').toBe(`alpha ${type}`);
        const protocol = booted.kernel.getService<any>('protocol');
        if (removal === 'delete') {
            expect(await settle(protocol.deleteMetaItem({ type, name })), 'the delete naming no package').toEqual({ ok: true });
        } else {
            expect(await settle(protocol.deleteMetaItem({ type, name })), 'the delete naming no package is sealed').toEqual({ ok: false, code: 'NOT_OVERRIDABLE', status: 403 });
            const stored: any[] = await booted.engine.find('sys_metadata', { where: { type, name }, context: { isSystem: true } });
            for (const r of stored) await booted.engine.delete('sys_metadata', { where: { id: r.id }, context: { isSystem: true } } as any);
            await protocol.applyRemoteMetadataMutation({ type, name, state: 'deleted', organizationId: null });
        }
        const rows: any[] = await booted.engine.find('sys_metadata', { where: { type, name }, context: { isSystem: true } });
        expect(rows.filter((r) => r.state === 'active'), 'the row is removed').toEqual([]);
        booted.engine.registry.uninstallPackage(ALPHA);
        const after = await answersOf(booted);
        expect(after.getItem, 'after the uninstall: registry.getItem').toBeUndefined();
        expect(after.dispatcher[0], 'after the uninstall: the dispatcher').toBe(404);
        await hydrate(booted);
        expect(await answersOf(booted), 'a fresh hydration answers the same').toEqual(after);
    }, 120_000);
});
