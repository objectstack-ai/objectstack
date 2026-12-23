// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42142] The route-level seed apply of `POST /packages/:id/publish-drafts`
 * refuses a seed record that clashes with a package the environment loads
 * ahead of the published one, as every other seed door does (ruling
 * 7865226946, reading 7859461694 on #41986): the refusal names both packages
 * and the earlier package's value stays.
 *
 * What is real: the dispatcher's door, the seed loader, ObjectQL over SQLite,
 * and the shared `seed-datasets` list as `mergeSeedDatasets` builds it. The
 * protocol is a stand-in that reports no `seedApplied`, because that is the
 * one population this fallback serves: the shipping protocol applies its own
 * seeds and never reaches it.
 *
 * The published package is never judged against its own datasets on the list.
 * They are recognised three ways, one case each: by the stamp the served body
 * carries, by the stamp this door puts on a body served without one, and by
 * the owner index an install files unstamped entries under.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { HttpDispatcher } from '../http-dispatcher.js';
import { mergeSeedDatasets } from '../seed-datasets.js';

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';

const A_ID = 'com.example.ahead.a';
const B_ID = 'com.example.ahead.b';
const OBJECT = 'probe_ahead';
const PROBE = {
    name: OBJECT,
    label: 'Probe',
    fields: {
        name: { name: 'name', type: 'text', label: 'Name' },
        n: { name: 'n', type: 'number', label: 'N' },
    },
};

type SeedBody = Record<string, unknown>;
/** An `upsert` dataset of row `name`; `pkg` is its `_packageId` stamp, absent for an unstamped one. */
const dataset = (pkg: string | undefined, n: number, name = 'e'): SeedBody => ({
    object: OBJECT, mode: 'upsert', externalId: 'name', records: [{ name, n }],
    ...(pkg === undefined ? {} : { _packageId: pkg }),
});

const engines: ObjectQL[] = [];
afterEach(async () => {
    while (engines.length) await engines.pop()?.destroy();
});

/**
 * An environment holding row 'e' with `stored`, whose package B publishes the
 * seed `body`. `merge` builds the shared list; with none, the kernel has no
 * `seed-datasets` service at all.
 */
async function publishB(opts: {
    stored: number;
    body: SeedBody;
    merge?: (host: unknown) => void;
}) {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.initObjects([PROBE as any]);
    const engine = new ObjectQL();
    engines.push(engine);
    engine.registerDriver(driver as any, true);
    await engine.init();
    engine.registry.registerObject(PROBE as any, 'test');
    engine.registry.installPackage({ id: B_ID, name: 'B', version: '1.0.0' } as any, 'authored');
    await engine.insert(OBJECT, { name: 'e', n: opts.stored }, { context: { isSystem: true } } as any);

    const services = new Map<string, unknown>([
        ['objectql', engine],
        ['metadata', { getObject: async (name: string) => (name === OBJECT ? PROBE : undefined) }],
        ['protocol', {
            // ⛔ No `seedApplied`: the fallback under test runs only then.
            publishPackageDrafts: async () => ({
                success: true, outcome: 'published', publishedCount: 1, failedCount: 0,
                published: [{ type: 'seed', name: 'probe_seed', version: 'h' }], failed: [],
            }),
            getMetaItem: async () => ({ type: 'seed', name: 'probe_seed', item: opts.body }),
        }],
    ]);
    const kernel: any = {
        getService: (name: string) => {
            if (!services.has(name)) throw new Error(`Service '${name}' is not registered`);
            return services.get(name);
        },
        registerService: (name: string, service: unknown) => { services.set(name, service); },
        context: { getService: () => null },
    };
    opts.merge?.(kernel);

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await new HttpDispatcher(kernel).handlePackages(`/${B_ID}/publish-drafts`, 'POST', {}, {}, {
        request: {},
        executionContext: { userId: 'u_admin', systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] },
    } as any).finally(() => log.mockRestore());
    expect(result.response?.status).toBe(200);
    const rows = (await engine.find(OBJECT, {})) as Array<{ name: string; n: number }>;
    return {
        seedApplied: (result.response as any)?.body?.data?.seedApplied,
        listed: services.has('seed-datasets'),
        values: rows.map((row) => [row.name, row.n]),
    };
}

/** The clash was refused, naming both packages, and nothing of it was written. */
function expectRefusedNamingBoth(seedApplied: any): void {
    expect(seedApplied).toMatchObject({ success: false, inserted: 0, updated: 0 });
    expect(seedApplied.errors).toHaveLength(1);
    expect(seedApplied.errors[0]).toMatchObject({ sourceObject: OBJECT, field: 'n', recordIndex: 0, attemptedValue: 20 });
    expect(seedApplied.errors[0].message).toContain(`'${A_ID}'`);
    expect(seedApplied.errors[0].message).toContain(`'${B_ID}'`);
}

describe('[#42142] the route-level seed apply is judged against the packages ahead', () => {
    it('refuses a record package A, ahead on the shared list, seeds differently; A\'s value stays', async () => {
        const { seedApplied, values } = await publishB({
            stored: 10,
            body: dataset(B_ID, 20),
            merge: (host) => { mergeSeedDatasets(host, [dataset(A_ID, 10)], A_ID); },
        });
        expectRefusedNamingBoth(seedApplied);
        expect(values).toEqual([['e', 10]]);
    });

    it('names the route\'s package when the served body carries no stamp', async () => {
        const { seedApplied, values } = await publishB({
            stored: 10,
            body: dataset(undefined, 20),
            merge: (host) => { mergeSeedDatasets(host, [dataset(A_ID, 10)], A_ID); },
        });
        expectRefusedNamingBoth(seedApplied);
        expect(values).toEqual([['e', 10]]);
    });

    it('CONTROL: with no shared list the row takes the published value', async () => {
        const { seedApplied, listed, values } = await publishB({ stored: 10, body: dataset(B_ID, 20) });
        expect(listed).toBe(false);
        expect(seedApplied).toMatchObject({ success: true, updated: 1, errors: [] });
        expect(values).toEqual([['e', 20]]);
    });

    it('CONTROL: a package BEHIND the published one on the list refuses nothing', async () => {
        const { seedApplied, values } = await publishB({
            stored: 20,
            body: dataset(B_ID, 30),
            merge: (host) => {
                mergeSeedDatasets(host, [dataset(B_ID, 20)], B_ID);
                mergeSeedDatasets(host, [dataset(A_ID, 10)], A_ID);
            },
        });
        expect(seedApplied).toMatchObject({ success: true, updated: 1, errors: [] });
        expect(values).toEqual([['e', 30]]);
    });
});

describe('[#42142] a package\'s own changed seed is not a clash with its earlier datasets on the list', () => {
    // A stands first on another row, so the list always has something ahead.
    const ahead = (host: unknown) => { mergeSeedDatasets(host, [dataset(A_ID, 1, 'other')], A_ID); };

    it.each([
        ['the served body and the entry are both stamped', dataset(B_ID, 30), dataset(B_ID, 20), undefined],
        ['the served body is unstamped, the entry stamped by a configured app\'s merge', dataset(undefined, 30), dataset(B_ID, 20), undefined],
        ['the entry is unstamped, filed under the package by its install', dataset(B_ID, 30), dataset(undefined, 20), B_ID],
    ])('%s', async (_label, body, earlier, owner) => {
        const { seedApplied, values } = await publishB({
            stored: 20,
            body,
            merge: (host) => { ahead(host); mergeSeedDatasets(host, [earlier], owner); },
        });
        expect(seedApplied).toMatchObject({ success: true, updated: 1, errors: [] });
        expect(values).toEqual([['e', 30]]);
    });
});
