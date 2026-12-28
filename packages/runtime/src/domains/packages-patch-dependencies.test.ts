// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24670] `PATCH /api/v1/packages/:id` accepts the manifest's `dependencies`
 * row, judged by `ManifestSchema`'s own `dependencies` row from
 * `@objectstack/spec` and never restated here.
 *
 * ## The defect
 *
 * The door built its patch from `name`, `description` and `version` only, so a
 * package's `dependencies` could be set at create and never again. The save
 * door's closure verdict reads exactly that declaration, and its refusal tells
 * the author to "declare a dependency … in the `dependencies` of P's
 * manifest" — a remedy no door applied to a package that already exists.
 *
 * ## What this file pins (the in-memory registry and the door's own judgment)
 *
 * - the row is persisted: flat or under the `manifest` wrapper, the registry's
 *   manifest carries it and `GET /packages/:id` serves it; the row replaces
 *   the stored one whole;
 * - a malformed row is refused `400 VALIDATION_ERROR` — the envelope
 *   `POST /packages` answers for the same row at create — and NOTHING is
 *   written: not the row, not a valid `name` sent beside it, and on the
 *   protocol branch the protocol is never called;
 * - `name`, `description` and `version` behave as before, and a patch that
 *   does not send `dependencies` leaves the stored row alone.
 *
 * The protocol branch's durable half (`sys_packages`, a restart) and the
 * remedy end to end are pinned over the shipped pieces in
 * `../package-dependencies-patch.integration.test.ts`.
 *
 * ## Harness
 *
 * The real `HttpDispatcher` over a real `SchemaRegistry`. `@objectstack/objectql`
 * resolves through `exports` to its `dist/`: rebuild it before reading a
 * result here after touching `registry.ts`.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SchemaRegistry } from '@objectstack/objectql';
import { HttpDispatcher } from '../http-dispatcher.js';

const PKG_ADMIN = () => ({
    request: {},
    executionContext: {
        userId: 'u_pkg_admin',
        systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'],
    },
}) as any;

let home: string;
let priorHome: string | undefined;

beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-24670-'));
    process.env.OS_HOME = home;
});

afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

const ID = 'com.acme.crm';
const DECLARED = { 'com.acme.core': '^1.0.0' };

/** A complete authoring-stage manifest, declaring one dependency. */
const manifest = () => ({
    id: ID,
    name: 'Acme CRM',
    namespace: 'crm',
    version: '1.0.0',
    type: 'app',
    description: 'before',
    dependencies: { ...DECLARED },
});

/**
 * One process: a registry holding the package, and the door. With
 * `protocol`, the door's protocol branch reaches that double; without it, the
 * door takes its in-memory fallback.
 */
function boot(protocol?: { updatePackage: (...args: any[]) => any }) {
    const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (registry as any).logLevel = 'silent';
    registry.installPackage(manifest() as any, 'authored');
    const kernel: any = {
        getService: (name: string) => {
            if (name === 'objectql') return Promise.resolve({ registry });
            if (name === 'protocol' && protocol) return Promise.resolve(protocol);
            return null;
        },
        context: { getService: () => null },
    };
    const dispatcher = new HttpDispatcher(kernel);
    const call = async (method: string, path: string, body?: unknown) => {
        const res = await dispatcher.handlePackages(path, method, body, {}, PKG_ADMIN());
        const json = JSON.parse(JSON.stringify(res.response?.body ?? null));
        return { status: res.response?.status ?? 0, code: json?.error?.code as string | undefined, body: json };
    };
    /** The manifest the registry holds, as a plain value. */
    const stored = () => JSON.parse(JSON.stringify(registry.getPackage(ID)?.manifest ?? null));
    return { registry, call, stored };
}

/** Rows `ManifestSchema`'s `dependencies` row refuses: a non-string version, a list, a scalar, a null. */
const MALFORMED: ReadonlyArray<[string, unknown]> = [
    ['a non-string version requirement', { 'com.acme.core': 1 }],
    ['a list of ids', ['com.acme.core']],
    ['a bare string', 'com.acme.core'],
    ['null', null],
];

describe('[#24670] PATCH /packages/:id — `dependencies` is persisted (in-memory fallback)', () => {
    for (const [form, wrap] of [
        ['flat', (patch: object) => patch],
        ['under the `manifest` wrapper', (patch: object) => ({ manifest: patch })],
    ] as const) {
        it(`${form}: the row reaches the registry's manifest and GET /packages/:id serves it`, async () => {
            const p = boot();
            const row = { 'com.acme.core': '^2.0.0', 'com.acme.billing': '^1.0.0' };

            const patched = await p.call('PATCH', `/${ID}`, wrap({ dependencies: row }));

            expect(patched.status, JSON.stringify(patched.body)).toBe(200);
            expect(p.stored().dependencies).toEqual(row);
            const read = await p.call('GET', `/${ID}`);
            expect(read.status).toBe(200);
            expect(read.body?.data?.manifest?.dependencies).toEqual(row);
        });
    }

    it('the row replaces the stored one whole: an entry it leaves out is removed, and `{}` clears it', async () => {
        const p = boot();

        await p.call('PATCH', `/${ID}`, { dependencies: { 'com.acme.billing': '^1.0.0' } });
        expect(p.stored().dependencies).toEqual({ 'com.acme.billing': '^1.0.0' });

        const cleared = await p.call('PATCH', `/${ID}`, { dependencies: {} });
        expect(cleared.status).toBe(200);
        expect(p.stored().dependencies).toEqual({});
    });
});

describe('[#24670] PATCH /packages/:id — a malformed `dependencies` row is refused, and nothing is written', () => {
    for (const [what, row] of MALFORMED) {
        it(`${what}: 400 VALIDATION_ERROR naming \`dependencies\`, the stored manifest unchanged`, async () => {
            const p = boot();
            const before = p.stored();

            const answer = await p.call('PATCH', `/${ID}`, { dependencies: row });

            expect({ status: answer.status, code: answer.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
            expect(answer.body?.error?.message).toContain('dependencies');
            expect(p.stored()).toEqual(before);
        });
    }

    it('a valid `name` sent beside a malformed row is not written either', async () => {
        const p = boot();
        const before = p.stored();

        const answer = await p.call('PATCH', `/${ID}`, { manifest: { name: 'Renamed', dependencies: { x: 2 } } });

        expect({ status: answer.status, code: answer.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        expect(p.stored()).toEqual(before);
    });

    it('the protocol branch: refused before the protocol is called', async () => {
        const updatePackage = vi.fn();
        const p = boot({ updatePackage });

        const answer = await p.call('PATCH', `/${ID}`, { dependencies: { 'com.acme.core': 1 } });

        expect({ status: answer.status, code: answer.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        expect(updatePackage).not.toHaveBeenCalled();
    });

    it('the same envelope `POST /packages` answers for the same row at create', async () => {
        const p = boot();
        const row = { 'com.acme.core': 1 };

        const atCreate = await p.call('POST', '', { manifest: { ...manifest(), id: 'com.acme.other', namespace: 'other', dependencies: row } });
        const atEdit = await p.call('PATCH', `/${ID}`, { dependencies: row });

        expect({ status: atCreate.status, code: atCreate.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        expect({ status: atEdit.status, code: atEdit.code }).toEqual({ status: atCreate.status, code: atCreate.code });
    });
});

describe('[#24670] PATCH /packages/:id — the three existing keys behave as before', () => {
    it('a name / description / version patch persists exactly those and leaves `dependencies` as stored', async () => {
        const p = boot();

        const answer = await p.call('PATCH', `/${ID}`, { name: '  Renamed  ', description: 'after', version: '2.0.0' });

        expect(answer.status).toBe(200);
        expect(p.stored()).toMatchObject({ name: 'Renamed', description: 'after', version: '2.0.0', dependencies: DECLARED });
    });

    it('an empty name and a non-SemVer version are still refused 400, and an empty body names `dependencies` among the keys', async () => {
        const p = boot();
        const before = p.stored();

        expect((await p.call('PATCH', `/${ID}`, { name: '  ' })).status).toBe(400);
        expect((await p.call('PATCH', `/${ID}`, { version: '1.2' })).status).toBe(400);
        const empty = await p.call('PATCH', `/${ID}`, {});
        expect({ status: empty.status, code: empty.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        expect(empty.body?.error?.message).toContain('dependencies');
        expect(p.stored()).toEqual(before);
    });

    it('the protocol branch receives the parsed row beside the other keys', async () => {
        const updatePackage = vi.fn().mockResolvedValue({ package: { id: ID } });
        const p = boot({ updatePackage });

        const answer = await p.call('PATCH', `/${ID}`, { manifest: { description: 'after', dependencies: DECLARED } });

        expect(answer.status).toBe(200);
        expect(updatePackage).toHaveBeenCalledWith({ packageId: ID, patch: { description: 'after', dependencies: DECLARED } });
    });
});

/**
 * [#39576] The door refuses a body key it does not read. It reads the
 * `manifest` wrapper and, flat or inside it, `name`, `description`, `version`
 * and `dependencies`; any other key answered `200` and was dropped, so an
 * administrator or an agent sending `picklistExtensions` believed it saved.
 * Now: `400 VALIDATION_ERROR` naming every unread key and the keys the door
 * reads, and nothing written — not a valid `name` sent beside it, and on the
 * protocol branch the protocol is never called.
 */
describe('[#39576] PATCH /packages/:id refuses a body key it does not read', () => {
    for (const [form, wrap, prefix] of [
        ['flat', (patch: object) => patch, ''],
        ['under the `manifest` wrapper', (patch: object) => ({ manifest: patch }), 'manifest.'],
    ] as const) {
        it(`${form}: \`picklistExtensions\` and an unknown key beside a valid \`name\` are refused, and nothing is written`, async () => {
            const updatePackage = vi.fn(async () => ({ package: {} }));
            const p = boot({ updatePackage });
            const before = p.stored();

            const patched = await p.call('PATCH', `/${ID}`, wrap({
                name: 'Renamed',
                picklistExtensions: [{ extend: 'lead_source', options: [{ label: 'Trade show', value: 'trade_show__c' }] }],
                colour: 'blue',
            }));

            expect({ status: patched.status, code: patched.code }, JSON.stringify(patched.body)).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
            const message = String(patched.body?.error?.message);
            expect(message).toContain(`"${prefix}colour"`);
            expect(message).toContain(`"${prefix}picklistExtensions"`);
            expect(updatePackage).not.toHaveBeenCalled();
            expect(p.stored()).toEqual(before);
        });
    }

    it('a key beside the `manifest` wrapper is unread too: refused', async () => {
        const p = boot();
        const patched = await p.call('PATCH', `/${ID}`, { manifest: { name: 'Renamed' }, name: 'Other' });
        expect({ status: patched.status, code: patched.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        expect(String(patched.body?.error?.message)).toContain('"name"');
        expect(p.stored().name).toBe('Acme CRM');
    });

    it('CONTROL: a body of the four keys it reads is admitted, flat and wrapped', async () => {
        const p = boot();
        const flat = await p.call('PATCH', `/${ID}`, { name: 'Renamed', description: 'after', version: '1.1.0', dependencies: { ...DECLARED } });
        expect(flat.status, JSON.stringify(flat.body)).toBe(200);
        const wrapped = await p.call('PATCH', `/${ID}`, { manifest: { name: 'Again' } });
        expect(wrapped.status, JSON.stringify(wrapped.body)).toBe(200);
        expect(p.stored().name).toBe('Again');
    });
});

/**
 * [#39700] The door reads `name`, `description` and `version` only when they
 * are strings; a non-string `name` beside a valid key answered `200` with the
 * rename dropped. Now: `400 VALIDATION_ERROR` naming the key and the expected
 * type, and nothing written — on the protocol branch the protocol is never
 * called.
 */
describe('[#39700] PATCH /packages/:id refuses a read key whose value is not a string', () => {
    for (const [form, wrap, prefix] of [
        ['flat', (patch: object) => patch, ''],
        ['under the `manifest` wrapper', (patch: object) => ({ manifest: patch }), 'manifest.'],
    ] as const) {
        it(`${form}: a numeric \`name\` beside a valid \`description\` is refused, and nothing is written`, async () => {
            const updatePackage = vi.fn(async () => ({ package: {} }));
            const p = boot({ updatePackage });
            const before = p.stored();

            const patched = await p.call('PATCH', `/${ID}`, wrap({ name: 42, description: 'after' }));

            expect({ status: patched.status, code: patched.code }, JSON.stringify(patched.body)).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
            const message = String(patched.body?.error?.message);
            expect(message).toContain(`"${prefix}name"`);
            expect(message).toContain('string');
            expect(updatePackage).not.toHaveBeenCalled();
            expect(p.stored()).toEqual(before);
        });
    }

    it('`description` and `version` are judged the same way: null and an object are refused, both named', async () => {
        const p = boot();
        const before = p.stored();
        const patched = await p.call('PATCH', `/${ID}`, { name: 'Renamed', description: null, version: { major: 2 } });
        expect({ status: patched.status, code: patched.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        const message = String(patched.body?.error?.message);
        expect(message).toContain('"description" (got null)');
        expect(message).toContain('"version" (got object)');
        expect(p.stored()).toEqual(before);
    });

    for (const [label, body, located] of [
        ['a numeric `version` (flat)', { version: 2, description: 'after' }, '"version" (got number)'],
        ['an array `name` (flat)', { name: ['Renamed'], description: 'after' }, '"name" (got array)'],
        ['a null `description` under the wrapper', { manifest: { name: 'Renamed', description: null } }, '"manifest.description" (got null)'],
        ['an object `version` under the wrapper', { manifest: { name: 'Renamed', version: { major: 2 } } }, '"manifest.version" (got object)'],
    ] as const) {
        it(`${label} is refused, located with the type it got, and nothing is written`, async () => {
            const updatePackage = vi.fn(async () => ({ package: {} }));
            const p = boot({ updatePackage });
            const before = p.stored();
            const patched = await p.call('PATCH', `/${ID}`, body);
            expect({ status: patched.status, code: patched.code }, JSON.stringify(patched.body)).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
            expect(String(patched.body?.error?.message)).toContain(located);
            expect(updatePackage).not.toHaveBeenCalled();
            expect(p.stored()).toEqual(before);
        });
    }

    it('CONTROL: string values are admitted and the rename is applied', async () => {
        const p = boot();
        const patched = await p.call('PATCH', `/${ID}`, { manifest: { name: 'Renamed', description: 'after' } });
        expect(patched.status, JSON.stringify(patched.body)).toBe(200);
        expect(p.stored().name).toBe('Renamed');
    });
});

describe('[ADR-0171 D6.6] PATCH /packages/:id — `syncable` is stored and served back', () => {
    for (const [form, wrap] of [
        ['flat', (patch: object) => patch],
        ['under the `manifest` wrapper', (patch: object) => ({ manifest: patch })],
    ] as const) {
        it(`${form}: alone in the body, it reaches the stored manifest and changes nothing else`, async () => {
            const p = boot();
            const before = p.stored();

            const patched = await p.call('PATCH', `/${ID}`, wrap({ syncable: true }));

            expect(patched.status, JSON.stringify(patched.body)).toBe(200);
            expect(p.stored()).toEqual({ ...before, syncable: true });
            expect((await p.call('GET', `/${ID}`)).body?.data?.manifest?.syncable).toBe(true);
        });
    }

    it('a patch that does not name it leaves the stored value as it is', async () => {
        const p = boot();
        await p.call('PATCH', `/${ID}`, { syncable: true });

        await p.call('PATCH', `/${ID}`, { description: 'after' });

        expect(p.stored()).toMatchObject({ description: 'after', syncable: true });
    });

    it('a value that is not true or false is refused, and nothing beside it is written', async () => {
        const p = boot();
        const before = p.stored();

        const answer = await p.call('PATCH', `/${ID}`, { manifest: { name: 'Renamed', syncable: 'yes' } });

        expect({ status: answer.status, code: answer.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        expect(answer.body?.error?.message).toContain('"manifest.syncable" (got string)');
        expect(p.stored()).toEqual(before);
    });
});
