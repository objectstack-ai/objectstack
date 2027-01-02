// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The activation door, `POST /security/_activation/webhook/…`, refuses to switch
// ON a declared webhook that names no trigger event, at each of its three
// addresses, and writes no ledger row. Such a webhook never fires, and its save
// as active is refused by the same rule (`webhook/without-triggers`). Switching
// one off always works, and a webhook with a trigger switches as before.
//
// Through the real dispatcher over a real engine and SQLite: the ledger is read
// back, never assumed. Only the declared-webhook reader is a double; it answers
// as plugin-webhooks' `DeclaredWebhookSource` does. The booted pin is
// `qa/dogfood/test/webhook-activation-without-trigger.dogfood.test.ts`.

import { afterEach, describe, it, expect } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';
import { RuntimeAuthoringIssueSchema } from '@objectstack/spec/api';
// Paid at collection, not inside a case's clocked window: the dispatcher's
// package domain loads `@objectstack/metadata` lazily (`check:test-source-alias`).
import '@objectstack/metadata';

import { HttpDispatcher } from '../http-dispatcher.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';
import { installDefaultOrganization } from '../default-organization.testkit.js';

const LEDGER = 'sys_metadata_activation';
const HOOK = 'order_hook';
const RULE = 'webhook/without-triggers';
/** An app somebody ships: a booted code package, read-only here (ADR-0070 D2). */
const SHIPPED = 'com.vendor.sales';
/** A package made in this environment. */
const MADE_HERE = 'com.acme.sales';

const SYSTEM = { isSystem: true, positions: [], permissions: [] };

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
    while (liveEngines.length) await liveEngines.pop()!.destroy();
});

interface Setup {
    /** The package that declares {@link HOOK}; `null` for the environment's own. */
    packageId?: string | null;
    /** The webhook's `triggers`; `undefined` leaves the key out. */
    triggers?: string[];
    posture?: 'single' | 'isolated';
}

async function boot({ packageId = MADE_HERE, triggers, posture = 'single' }: Setup = {}) {
    const engine = new ObjectQL();
    liveEngines.push(engine);
    engine.registerDriver(new SqlDriver({
        client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    engine.registry.registerObject(SysMetadataActivation as any, 'objectstack-test');
    await engine.syncSchemas();
    await installDefaultOrganization(engine as any);
    if (packageId !== null) {
        const manifest = { id: packageId, name: 'Sales', namespace: 'sales', version: '1.0.0', type: 'app' };
        // A booted app registers its manifest with the engine; a package made here is only installed.
        if (packageId === SHIPPED) engine.registerApp(manifest as any);
        else engine.registry.installPackage(manifest as any, 'authored');
    }
    const slot = {
        webhook: { name: HOOK, url: 'https://hooks.example/orders', object: 'order', isActive: false, ...(triggers ? { triggers } : {}) },
        ...(packageId !== null ? { packageId } : {}),
        active: false,
    };
    const services: Record<string, unknown> = {
        objectql: engine,
        data: engine,
        tenancy: { posture },
        declaredWebhooks: {
            async list() { return [slot]; },
            async holdersOf(name: string) { return name === HOOK ? [packageId] : []; },
            async declaredWebhookNamed(name: string) { return name === HOOK ? slot : null; },
        },
    };
    const resolve = (name: string): unknown => services[name] ?? null;
    const kernel = {
        getService: resolve,
        getServiceAsync: async (name: string) => resolve(name),
        context: { getService: resolve },
    };
    return { dispatcher: new HttpDispatcher(kernel as never), engine };
}

const ADMIN = (systemPermissions: string[] = ['manage_metadata']): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: {
        userId: 'u_admin',
        positions: ['org_owner', 'org_admin'],
        permissions: ['organization_admin'],
        systemPermissions,
        posture: 'TENANT_ADMIN',
        organizationId: 'org_acme',
    },
} as unknown as HttpProtocolContext);

type Harness = Awaited<ReturnType<typeof boot>>;
type Address = (packageId: string) => { path: string; query: Record<string, unknown> };

/** The door's three addresses of one webhook. */
const ADDRESSES: Record<string, Address> = {
    'the bare name': () => ({ path: `/_activation/webhook/${HOOK}`, query: {} }),
    'the namespace address': () => ({ path: `/_activation/webhook/sales/${HOOK}`, query: {} }),
    '`?package=`': (packageId) => ({ path: `/_activation/webhook/${HOOK}`, query: { package: packageId } }),
};
const BARE = ADDRESSES['the bare name'];

async function flip(h: Harness, address: Address, enabled: boolean, packageId = MADE_HERE, ctx = ADMIN()) {
    const { path, query } = address(packageId);
    const answer: any = await h.dispatcher.handleSecurity(path, 'POST', { enabled }, query, ctx);
    return { status: answer.response.status, data: answer.response.body.data, error: answer.response.body.error };
}
/** The webhook switches the ledger holds. */
const switches = async (h: Harness) => (await h.engine.find(LEDGER, { where: { metadata_type: 'webhook' }, context: SYSTEM }))
    .map((r) => [r.package_id ?? null, r.name, Boolean(r.active)]);

describe('switching on a webhook that names no trigger', () => {
    for (const [label, address] of Object.entries(ADDRESSES)) {
        for (const triggers of [undefined, []]) {
            it(`${label}, triggers ${triggers ? 'empty' : 'absent'}: 422 with the rule's finding, and no ledger row`, async () => {
                const h = await boot({ triggers });
                const { status, error } = await flip(h, address, true);
                expect([status, error.code]).toEqual([422, 'INVALID_METADATA']);
                expect(error.message).toContain(RULE);
                expect(error.details.issues).toEqual([
                    expect.objectContaining({ rule: RULE, path: 'webhooks[0].triggers', severity: 'error' }),
                ]);
                // The entry is the save door's own shape, not a second one.
                expect(RuntimeAuthoringIssueSchema.parse(error.details.issues[0])).toEqual(error.details.issues[0]);
                expect(await switches(h)).toEqual([]);
            });
        }

        it(`${label}: switching it off is answered, and its row is written`, async () => {
            const h = await boot();
            expect((await flip(h, address, false)).status).toBe(200);
            expect(await switches(h)).toEqual([[MADE_HERE, HOOK, false]]);
        });

        it(`${label}, control: a webhook with a trigger is switched on`, async () => {
            const h = await boot({ triggers: ['create'] });
            expect((await flip(h, address, true)).status).toBe(200);
            expect(await switches(h)).toEqual([[MADE_HERE, HOOK, true]]);
        });
    }

    it('leaves a row that was already there as it is, and a row left on can be switched off', async () => {
        const h = await boot();
        // As this door wrote it before it asked for a trigger.
        await h.engine.insert(LEDGER, { metadata_type: 'webhook', name: HOOK, package_id: MADE_HERE, active: true }, { context: SYSTEM });
        expect((await flip(h, BARE, true)).status).toBe(422);
        expect(await switches(h)).toEqual([[MADE_HERE, HOOK, true]]);
        expect((await flip(h, BARE, false)).status).toBe(200);
        expect(await switches(h)).toEqual([[MADE_HERE, HOOK, false]]);
    });

    it('sends the reader to the app when an app ships it, and to the webhook when it is edited here', async () => {
        const shipped = await flip(await boot({ packageId: SHIPPED }), BARE, true);
        const madeHere = await flip(await boot(), BARE, true);
        const environments = await flip(await boot({ packageId: null }), BARE, true);
        expect([shipped.status, madeHere.status, environments.status]).toEqual([422, 422, 422]);

        const { hint } = shipped.error.details.issues[0];
        expect(shipped.error.message).toContain(SHIPPED);
        expect(shipped.error.message, 'nobody here can type a trigger into it').not.toContain(hint);
        for (const { error } of [madeHere, environments]) expect(error.message).toContain(hint);
    });
});

describe('the refusal comes after both authority gates', () => {
    it('a caller they refuse is told 403, and nothing about the webhook', async () => {
        const noCapability = await flip(await boot(), BARE, true, MADE_HERE, ADMIN([]));
        const underAWall = await flip(await boot({ posture: 'isolated' }), BARE, true);
        for (const { status, error } of [noCapability, underAWall]) {
            expect([status, error.code]).toEqual([403, 'PERMISSION_DENIED']);
            expect(error.details?.issues).toBeUndefined();
        }
    });
});
