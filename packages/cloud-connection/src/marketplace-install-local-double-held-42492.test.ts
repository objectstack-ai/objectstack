// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #42492 — what the install-local door says of a package something else holds,
 * and of a package this artifact left behind, on a REAL engine, registry and
 * `manifest` service (an `ObjectKernel` with `ObjectQLPlugin`).
 *
 * A package id belongs to one install. The refusals, their text and the
 * admitted own leftovers were built with the access upgrade check
 * (`marketplace-install-local-access-upgrade.test.ts`, on doubles). This file
 * pins the parts left unpinned, by the state names of that work's holder table:
 *
 *   - the remedy of a double-held package (ruling 7897899114 「列为已知限制」):
 *     its third branch, and that the uninstall it sends the administrator to is
 *     refused, and goes through, as the sentence says — asked of the real
 *     registry, so the sentence cannot name a cause that does not refuse;
 *   - T3 (a member here and a member there), a refusal naming two kinds, the
 *     T18 fallback (this artifact's own record is unreadable);
 *   - the registered-by record of the rehydrate, and T8 (an own leftover beside
 *     a readable own entry);
 *   - an unreadable `packages`, which the resolver refuses, not this step;
 *   - T15, a known limit: a member only an unreadable record carried;
 *   - the dry run of a package whose install record is gone while it still
 *     runs, which says what the install does, for an artifact of several
 *     packages and for a package that is its own artifact.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The plugin reaches `@objectstack/runtime` through a lazy `import()`; its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/runtime';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { LocalManifestSource } from './local-manifest-source.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Bag = Record<string, any>;
type Handler = (c: any) => Promise<any>;

const ROUTE = '/api/v1/marketplace/install-local';
const SUITE = 'com.probe.suite';
const OTHER_SUITE = 'com.probe.other';
const PART = 'com.probe.part';
const MODULE = 'com.probe.module';
const PART_OBJECT = 'probepart_note';
const TAIL = 'Nothing was installed or written.';

/** One package on its own: `PART` owns an object the others can extend. */
const part = (version = '1.0.0'): Bag => ({
    id: PART, name: 'probepart', namespace: 'probepart', version, type: 'app',
    objects: [{ name: PART_OBJECT, label: 'Note', fields: { title: { type: 'text' } } }],
});
/** A module extending `PART`'s object. */
const extender = (): Bag => ({
    id: MODULE, name: 'probemodule', namespace: 'probemodule', version: '1.0.0', type: 'module',
    objectExtensions: [{ extend: PART_OBJECT, fields: { probemodule_score: { type: 'number' } } }],
});
/** A package that carries nothing but its id. */
const plain = (id: string): Bag => ({ id, name: id.split('.').pop(), namespace: `probe${id.split('.').pop()}`, version: '1.0.0', type: 'module' });
/** An artifact of several packages; its own id is none of them. */
const artifact = (id: string, version: string, ...members: Bag[]): Bag => ({
    id, name: id.split('.').pop(), namespace: `probe${id.split('.').pop()}`, version, type: 'app', packages: members.map((manifest) => ({ manifest })),
});

let dir: string;
const kernels: ObjectKernel[] = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-double-held-')); });
afterEach(async () => {
    while (kernels.length) {
        const k = kernels.pop()!;
        if (k.getState() === 'running') await k.shutdown();
    }
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
});

const ledger = () => new LocalManifestSource(dir);
const fileOf = (id: string) => join(ledger().dir, ledger().fileNameOf(id));
const ledgerIds = () => ledger().list().entries.map((e) => e.manifestId).sort();
/** The record an earlier version of this door left: it admitted a second install of a package already held. */
const recordInstall = (manifest: Bag) => writeFileSync(fileOf(manifest.id), JSON.stringify({
    packageId: manifest.id, versionId: 'v1', manifestId: manifest.id, version: manifest.version,
    manifest, installedAt: '2026-01-01T00:00:00.000Z', installedBy: null,
}));

/** One process: the door over a real engine, booted to `kernel:ready` over the ledger on disk. */
async function boot() {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    kernels.push(kernel);
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    const ql = kernel.getService<ObjectQL>('objectql');
    ql.registry.logLevel = 'silent';
    const manifest = kernel.getService<{ register(manifest: unknown, options?: unknown): Promise<void> | void }>('manifest');
    const register = vi.spyOn(manifest, 'register');
    const routes = new Map<string, Handler>();
    const rawApp = {
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
    const hooks = new Map<string, () => Promise<void>>();
    const services: Record<string, unknown> = {
        manifest,
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            convertPackageBodyForward: (b: unknown) => ql.convertPackageBodyForward(b),
            registry: ql.registry,
            syncSchemas: async () => undefined,
        }),
    };
    const ctx = {
        hook: (e: string, h: () => Promise<void>) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            if (!(name in services)) throw new Error(`no ${name}`);
            return services[name];
        },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        trigger: async () => undefined,
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    // Side readers that need services this harness does not carry; what is pinned is the answer, the registry and the ledger.
    const inner = plugin as unknown as Record<string, any>;
    inner.bindArtifactHandlers = async () => undefined;
    inner.applySideEffects = async () => ({ seeded: { mode: 'none' } });
    inner.maybeHealSampleData = async () => ({ seeded: { mode: 'none' } });
    await plugin.start(ctx as never);
    await hooks.get('kernel:ready')?.();
    register.mockClear();
    const request = (manifestId?: string, body?: Bag) => ({
        req: {
            url: `http://localhost:3000${ROUTE}${manifestId ? `/${manifestId}` : ''}`,
            raw: new Request('http://localhost:3000/x'),
            json: async () => body ?? {},
            param: (name: string) => (name === 'manifestId' ? manifestId : undefined),
        },
        json: (payload: any, status?: number) => ({ payload, status: status ?? 200 }),
    });
    return {
        ql, register, inner,
        install: async (body: Bag, extra: Bag = {}) => routes.get(`POST ${ROUTE}`)!(request(undefined, { manifest: body, ...extra })),
        uninstall: async (id: string) => routes.get(`DELETE ${ROUTE}/:manifestId`)!(request(id)),
        registered: (id: string) => ql.registry.getPackage(id) !== undefined,
    };
}

const said = (res: any) => JSON.stringify(res.payload).slice(0, 900);
const installed = async (door: Awaited<ReturnType<typeof boot>>, body: Bag) => {
    const res = await door.install(body);
    expect(res.status, said(res)).toBe(200);
    door.register.mockClear();
};

describe('[#42492] the way out of a double-held package', () => {
    /** SUITE carries PART (and `members`), and PART is also installed on its own. */
    const doubleHeld = async (...members: Bag[]) => {
        const door = await boot();
        await installed(door, artifact(SUITE, '1.0.0', part(), ...members));
        recordInstall(part());
        expect(ledgerIds()).toEqual([PART, SUITE]);
        return door;
    };
    const standaloneConsequences = `That uninstall is refused, naming what blocks it, while a customization package of '${PART}' is installed, `
        + 'another package extends its objects, or an active validation rule of another package reads a field it adds. A customization '
        + 'package must be deleted first, and the customizations made in it are lost. If the package that extends the objects belongs to '
        + `the install of '${SUITE}', uninstall that whole install first, and install it again afterwards. The uninstall also withdraws `
        + `'${PART}' from the running runtime and revokes the grants that name its permission sets; '${PART}' is served again once the `
        + `install that still holds it is upgraded or the runtime restarts, and those grants must be made again. ${TAIL}`;

    it('the standalone install is named from both sides, with the three things that refuse its uninstall', async () => {
        const door = await doubleHeld();
        const carrier = await door.install(artifact(SUITE, '2.0.0', part('2.0.0')));
        expect(carrier.status).toBe(409);
        expect(carrier.payload.error.code).toBe('MANIFEST_CONFLICT');
        expect(carrier.payload.error.message.endsWith(`The way out is to uninstall the standalone install of '${PART}', then install this `
            + `artifact again. ${standaloneConsequences}`), carrier.payload.error.message).toBe(true);
        const alone = await door.install(part('2.0.0'));
        expect(alone.status).toBe(409);
        expect(alone.payload.error.code).toBe('MANIFEST_CONFLICT');
        expect(alone.payload.error.message.endsWith(`is refused while that install delivers it. ${standaloneConsequences}`), alone.payload.error.message).toBe(true);
        expect(door.register).not.toHaveBeenCalled();
    });

    it('two carrying artifacts (T17′): the other install is the one to remove, with every package it carries', async () => {
        const door = await boot();
        await installed(door, artifact(SUITE, '1.0.0', part()));
        recordInstall(artifact(OTHER_SUITE, '1.0.0', part()));
        const res = await door.install(artifact(SUITE, '2.0.0', part('2.0.0')));
        expect(res.status, said(res)).toBe(409);
        expect(res.payload.error.code).toBe('MANIFEST_CONFLICT');
        expect(res.payload.error.details.heldElsewhere).toEqual([
            { package: PART, kind: 'install', install: OTHER_SUITE, alsoHeldBy: SUITE, heldBy: `the install of '${OTHER_SUITE}'` },
        ]);
        expect(res.payload.error.message).toBe(`Package '${SUITE}' cannot be installed: it delivers '${PART}', which the install of `
            + `'${OTHER_SUITE}' holds. A package is held by one install at a time. '${PART}' is already held by two installs here, `
            + `'${OTHER_SUITE}' and '${SUITE}', so neither can be upgraded with a version that still delivers it. The way out is to `
            + `uninstall the install of '${OTHER_SUITE}', with every package it carries, then install this artifact again. That uninstall `
            + 'is refused, naming what blocks it, while a customization package of any package it carries is installed, a package outside '
            + 'it extends their objects, or an active validation rule of another package reads a field one of them adds. A customization '
            + 'package must be deleted first, and the customizations made in it are lost. If the package that extends the objects belongs '
            + `to the install of '${SUITE}', uninstall that whole install first, and install it again afterwards. The uninstall also `
            + `withdraws every package of that install, '${PART}' included, from the running runtime and revokes the grants that name `
            + `their permission sets; '${PART}' is served again once the install that still holds it is upgraded or the runtime restarts, `
            + `and those grants must be made again. ${TAIL}`);
        expect(door.register).not.toHaveBeenCalled();
    });

    it('the standalone uninstall is refused for the package\'s OWN customization package, and not for that of an app it was delivered with', async () => {
        const door = await doubleHeld(plain(MODULE));
        // MODULE is the other package of the suite: its customization package refuses nothing here.
        door.ql.registry.installPackage({ id: `${MODULE}.custom`, name: 'modulecustom', version: '1.0.0', type: 'module' } as any, 'authored');
        door.ql.registry.installPackage({ id: `${PART}.custom`, name: 'partcustom', version: '1.0.0', type: 'module' } as any, 'authored');
        const refused = await door.uninstall(PART);
        expect(refused.status, said(refused)).toBe(409);
        expect(refused.payload.error.code).toBe('RESOURCE_CONFLICT');
        expect(refused.payload.error.message).toContain(`${PART}.custom`);
        expect(refused.payload.error.message).not.toContain(`${MODULE}.custom`);
        expect(ledgerIds()).toEqual([PART, SUITE]);

        door.ql.registry.uninstallPackage(`${PART}.custom`);
        const gone = await door.uninstall(PART);
        expect(gone.status, said(gone)).toBe(200);
        expect(ledgerIds()).toEqual([SUITE]);
        expect(door.registered(`${MODULE}.custom`)).toBe(true);
    });

    it('the package that extends its objects is a member of the suite: the whole suite goes first, and is installed again afterwards', async () => {
        const door = await doubleHeld(extender());
        const refused = await door.uninstall(PART);
        expect(refused.status, said(refused)).toBe(409);
        expect(refused.payload.error.code).toBe('RESOURCE_CONFLICT');
        expect(refused.payload.error.message).toContain(MODULE);
        // A member is no install of its own, so the suite is what can be removed.
        expect((await door.uninstall(MODULE)).status).toBe(404);

        const suite = await door.uninstall(SUITE);
        expect(suite.status, said(suite)).toBe(200);
        const alone = await door.uninstall(PART);
        expect(alone.status, said(alone)).toBe(200);
        expect(ledgerIds()).toEqual([]);
        const again = await door.install(artifact(SUITE, '2.0.0', part('2.0.0'), extender()));
        expect(again.status, said(again)).toBe(200);
        expect([PART, MODULE].map(door.registered)).toEqual([true, true]);
    });

    it('T18: this artifact\'s own record cannot be read — the ordinary remedy, and it can be followed', async () => {
        const door = await doubleHeld();
        writeFileSync(fileOf(SUITE), '{ not json');
        const res = await door.install(artifact(SUITE, '2.0.0', part('2.0.0')));
        expect(res.status, said(res)).toBe(409);
        expect(res.payload.error.code).toBe('MANIFEST_CONFLICT');
        expect(res.payload.error.details.heldElsewhere).toEqual([{ package: PART, kind: 'install', install: PART, heldBy: `the install of '${PART}'` }]);
        expect(res.payload.error.message.endsWith(`Install it through the install that holds it, or uninstall that one first. ${TAIL}`)).toBe(true);
        expect(door.register).not.toHaveBeenCalled();
        const followed = await door.install(part('2.0.0'));
        expect(followed.status, said(followed)).toBe(200);
        expect(ledger().read(PART).entry?.version).toBe('2.0.0');
    });
});

describe('[#42492] which install holds a delivered package', () => {
    it('T3: a member here and a member of another install is refused naming that install', async () => {
        const door = await boot();
        await installed(door, artifact(OTHER_SUITE, '1.0.0', part()));
        const res = await door.install(artifact(SUITE, '1.0.0', part()));
        expect(res.status, said(res)).toBe(409);
        expect(res.payload.error.code).toBe('MANIFEST_CONFLICT');
        expect(res.payload.error.details.heldElsewhere).toEqual([
            { package: PART, kind: 'install', install: OTHER_SUITE, heldBy: `the install of '${OTHER_SUITE}'` },
        ]);
        expect(door.register).not.toHaveBeenCalled();
        expect(ledgerIds()).toEqual([OTHER_SUITE]);
    });

    it('a refusal naming two kinds of holder gives each kind\'s remedy once, in a fixed order', async () => {
        const door = await boot();
        const [first, second] = ['com.probe.first', 'com.probe.second'];
        await installed(door, plain(first));
        await installed(door, plain(second));
        writeFileSync(fileOf(MODULE), '{ not json');
        const file = ledger().fileNameOf(MODULE);
        const res = await door.install(artifact(SUITE, '1.0.0', plain(MODULE), plain(first), plain(second)));
        expect(res.status, said(res)).toBe(409);
        expect(res.payload.error.code).toBe('MANIFEST_CONFLICT');
        expect(res.payload.error.details.heldElsewhere.map((h: Bag) => [h.package, h.kind]).sort())
            .toEqual([[first, 'install'], [MODULE, 'unreadable'], [second, 'install']]);
        expect(res.payload.error.message).toContain(`'${MODULE}', which an install whose record file '${file}' cannot be read holds`);
        expect(res.payload.error.message.endsWith('A package is held by one install at a time. Install it through the install that holds it, '
            + `or uninstall that one first. Repair or remove the unreadable install record file first. ${TAIL}`), res.payload.error.message).toBe(true);
        expect(door.register).not.toHaveBeenCalled();
    });

    it('a `packages` that cannot be read is refused by the resolver before this step; the step itself names nothing for it', async () => {
        const door = await boot();
        const step = vi.spyOn(door.inner, 'packagesHeldElsewhere');
        for (const [packages, code] of [
            ['nope', 'INVALID_ARTIFACT_PACKAGES'],
            [[{}], 'INVALID_ARTIFACT_PACKAGE_ENTRY'],
            [[{ manifest: part() }, { manifest: part() }], 'DUPLICATE_ARTIFACT_PACKAGE'],
        ] as const) {
            const body = { ...artifact(SUITE, '1.0.0'), packages } as Bag;
            const res = await door.install(body);
            expect([res.status, res.payload.error?.code]).toEqual([422, code]);
            expect(step).not.toHaveBeenCalled();
            // The step's own `catch`, a backstop the door does not reach: it neither throws nor invents a holder.
            expect(door.inner.packagesHeldElsewhere({ getService: () => undefined }, SUITE, body)).toEqual({ held: [], ownLeftovers: [] });
            step.mockClear();
        }
        expect(door.register).not.toHaveBeenCalled();
        expect(ledgerIds()).toEqual([]);
    });

    it('T15, a known limit: a package only another install\'s unreadable record carried is not seen; the state is refused once the record is read again', async () => {
        const seeding = await boot();
        await installed(seeding, artifact(OTHER_SUITE, '1.0.0', part()));
        const record = readFileSync(fileOf(OTHER_SUITE), 'utf8');
        writeFileSync(fileOf(OTHER_SUITE), '{ not json');
        // A restart: nothing of the unreadable install is registered.
        const door = await boot();
        expect(door.registered(PART)).toBe(false);
        const admitted = await door.install(part());
        expect(admitted.status, said(admitted)).toBe(200);
        expect(ledgerIds()).toEqual([PART]);

        writeFileSync(fileOf(OTHER_SUITE), record);
        const refused = await door.install(part('2.0.0'));
        expect(refused.status, said(refused)).toBe(409);
        expect(refused.payload.error.code).toBe('MANIFEST_CONFLICT');
        expect(refused.payload.error.details.heldElsewhere).toEqual([
            { package: PART, kind: 'install', install: OTHER_SUITE, alsoHeldBy: PART, heldBy: `the install of '${OTHER_SUITE}'` },
        ]);
    });
});

describe('[#42492] a package this artifact left registered', () => {
    it('what the rehydrate registered is the artifact\'s own: its record lost, it is delivered again as an upgrade; another artifact is refused', async () => {
        await installed(await boot(), artifact(SUITE, '1.0.0', part()));
        const door = await boot(); // the restart registers PART from SUITE's record
        expect(door.registered(PART)).toBe(true);
        // The registry holds a row per member, and none under the artifact's own id.
        expect(door.registered(SUITE)).toBe(false);
        unlinkSync(fileOf(SUITE));

        const other = await door.install(artifact(OTHER_SUITE, '1.0.0', part()));
        expect(other.status, said(other)).toBe(409);
        expect(other.payload.error.code).toBe('MANIFEST_CONFLICT');
        expect(other.payload.error.details.heldElsewhere.map((h: Bag) => [h.package, h.kind])).toEqual([[PART, 'unrecorded']]);

        const own = await door.install(artifact(SUITE, '1.0.0', part()));
        expect(own.status, said(own)).toBe(409);
        expect(own.payload.error.code).toBe('SCHEMA_UPGRADE_CONFIRMATION_REQUIRED');
        expect(own.payload.error.details.findings.map((f: Bag) => f.kind)).toEqual(['installed_record_missing']);
        expect(door.register).not.toHaveBeenCalled();
    });

    it('T8: a member registered here that the readable own record does not hold is delivered again as an ordinary upgrade', async () => {
        const door = await boot();
        await installed(door, artifact(SUITE, '1.0.0', part()));
        const v1 = readFileSync(fileOf(SUITE), 'utf8');
        await installed(door, artifact(SUITE, '2.0.0', part(), plain(MODULE)));
        writeFileSync(fileOf(SUITE), v1); // the write of version 2's record failed after its register
        const res = await door.install(artifact(SUITE, '2.0.0', part(), plain(MODULE)));
        expect(res.status, said(res)).toBe(200);
        expect(res.payload.data.upgradedFrom).toBe('previous-marketplace-version');
        expect(ledger().read(SUITE).entry?.version).toBe('2.0.0');
        // CONTROL: another artifact delivering that member, with the record lost again, is refused.
        writeFileSync(fileOf(SUITE), v1);
        const other = await door.install(artifact(OTHER_SUITE, '1.0.0', plain(MODULE)));
        expect(other.status, said(other)).toBe(409);
        expect(other.payload.error.details.heldElsewhere.map((h: Bag) => [h.package, h.kind])).toEqual([[MODULE, 'unrecorded']]);
    });

    it('a dry run of it says what the install will ask; the answer\'s shape is a first install\'s, and nothing is written', async () => {
        const door = await boot();
        const body = artifact(SUITE, '1.0.0', part());
        // CONTROL: nothing of it is here yet.
        const fresh = await door.install(body, { dryRun: true });
        expect(fresh.status, said(fresh)).toBe(200);
        expect(fresh.payload.data.message).toBe(`Dry run: '${SUITE}' is not installed here, so the plan lists everything 1.0.0 adds. ${TAIL}`);

        await installed(door, body);
        unlinkSync(fileOf(SUITE));
        const res = await door.install(body, { dryRun: true });
        expect(res.status, said(res)).toBe(200);
        expect(res.payload.data.message).toBe(`Dry run: this runtime still runs a package an earlier install of '${SUITE}' registered, but no longer `
            + 'holds its install record, so the plan lists everything 1.0.0 adds, against no installed version. The install will ask you to '
            + 'confirm that the upgrade could not be checked against the installed version (`installed_record_missing`). ' + TAIL);
        expect(Object.keys(res.payload.data)).toEqual(Object.keys(fresh.payload.data));
        expect(res.payload.data.installedVersion).toBeNull();
        expect(door.register).not.toHaveBeenCalled();
        expect(ledgerIds()).toEqual([]);

        const real = await door.install(body);
        expect(real.status, said(real)).toBe(409);
        expect(real.payload.error.details.findings.map((f: Bag) => f.kind)).toEqual(['installed_record_missing']);
    });

    it('a package that is its own artifact: the dry run says the install compares with the version in force, and the install does', async () => {
        const door = await boot();
        await installed(door, part());
        unlinkSync(fileOf(PART));
        // The registry holds the row under the artifact's own id, so there is a body to compare with.
        expect(door.registered(PART)).toBe(true);
        const retyped = part('2.0.0');
        retyped.objects[0].fields.title.type = 'number';
        const dry = await door.install(retyped, { dryRun: true });
        expect(dry.status, said(dry)).toBe(200);
        expect(dry.payload.data.message).toBe(`Dry run: this runtime still runs '${PART}', but no longer holds its install record, so the plan `
            + `lists everything 2.0.0 adds, against no installed version. The install will compare '${PART}' with the version still in force, `
            + `and will ask you to confirm if it finds something to confirm. ${TAIL}`);
        expect(dry.payload.data.installedVersion).toBeNull();
        expect(door.register).not.toHaveBeenCalled();
        expect(ledgerIds()).toEqual([]);

        // Something to confirm: the retyped field, found against the version in force, which no record names any more.
        const asked = await door.install(retyped);
        expect(asked.status, said(asked)).toBe(409);
        expect(asked.payload.error.code).toBe('SCHEMA_UPGRADE_CONFIRMATION_REQUIRED');
        expect(asked.payload.error.details.findings).toEqual([
            expect.objectContaining({ kind: 'type_change', object: PART_OBJECT, field: 'title', from: 'text', to: 'number' }),
        ]);
        expect(door.register).not.toHaveBeenCalled();
        // Nothing to confirm: the same fields again go through as an upgrade, with no question.
        const quiet = await door.install(part('1.0.1'));
        expect(quiet.status, said(quiet)).toBe(200);
        expect(quiet.payload.data.upgradedFrom).toBe('previous-marketplace-version');
        expect(ledger().read(PART).entry?.version).toBe('1.0.1');
    });
});
