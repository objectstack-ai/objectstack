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

const CALLER = { userId: 'u_bare_read_envelope', tenantId: 'org_qa', isSystem: true, positions: [], permissions: [], systemPermissions: ['manage_metadata'] };
const ALPHA = 'com.qa.alpha';
const BETA = 'com.qa.beta';
const NAME = 'shared_doc';
const labelOf = (id: string) => `${id.split('.').pop()} doc`;

/** One package body; it ships the doc only when `ships` names it. */
const docBodyOf = (ships: readonly string[]) => (id: string) => ({
    manifest: {
        id, name: id.split('.').pop(), namespace: id.split('.').pop(), version: '1.0.0', type: 'app',
        docs: ships.includes(id) ? [{ name: NAME, label: labelOf(id), content: `# ${id.split('.').pop()}` }] : [],
    },
});

interface Booted { kernel: ObjectKernel; engine: ObjectQL; root: string }

async function bootArtifactKernel(order: readonly string[], ships: readonly string[]): Promise<Booted> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const root = mkdtempSync(join(tmpdir(), 'os-meta-bare-read-envelope-'));
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: { id: 'com.qa.host', name: 'host', version: '0.0.1', type: 'app' },
        objects: [], views: [], apps: [], flows: [], requires: [],
        packages: order.map(docBodyOf(ships)),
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
