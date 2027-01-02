// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42852, ADR-0159 D6 rule 7] Which package the repair text of a stored form
 * that cannot be read names for the save.
 *
 * Where an installed package ships a form of the row's name, as a `form` item
 * or still in its `views` (#47977), the save door takes that name in the
 * package's customization pair, by a body that declares the override, so the text names that pair, the declaration
 * and, while the pair is not installed, the step that creates it. In every
 * other case it keeps "a package that accepts saves".
 *
 * Both printers are read through a live protocol instance: the server's own
 * line (`getUnreadableFormBodies`) and the census `os migrate stored-forms`
 * prints (`listStoredFormsOf`). The engine is a `find`-only stub, because this
 * package cannot import `@objectstack/objectql`, which depends on it: that the
 * doors accept and refuse what the text says is followed over the real engine
 * in `packages/objectql/src/protocol-stored-form-migration.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// check:test-source-alias — the protocol's lazy `@objectstack/lint` load is paid at collection, not in a case's window.
import '@objectstack/lint';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { listStoredFormsOf } from './protocol-stored-form-migration.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

const APP = 'com.acme.desk';
const PAIR = `${APP}.custom`;
const OBJECT = 'desk_case';
const NAME = `${OBJECT}.contact`;

interface World {
    /** How the app ships the form of {@link NAME}: as a `form` item, or in its `views`. */
    shippedAs?: 'form' | 'view';
    /** The app declares no namespace, so it has no pair that can be created. */
    noNamespace?: boolean;
    pairInstalled?: boolean;
}

/** One stored `view` row, read through a protocol over the packages of `world`. */
async function textsOf(row: Record<string, unknown> & { name: string }, packageId: string | null, world: World) {
    const manifests = new Map<string, Record<string, unknown>>([
        [APP, { id: APP, name: 'desk', version: '2.4.0', type: 'app', ...(world.noNamespace ? {} : { namespace: 'desk' }) }],
        ...(world.pairInstalled ? [[PAIR, { id: PAIR, name: 'desk-custom', version: '0.1.0', type: 'app', namespace: 'desk_custom', dependencies: { [APP]: '^2' }, scope: 'project' }] as const] : []),
    ]);
    const shipped = {
        form: { name: NAME, object: OBJECT, type: 'simple', sections: [{ fields: ['title'] }], _packageId: APP },
        view: { name: NAME, object: OBJECT, viewKind: 'form', config: { type: 'simple', sections: [{ fields: ['title'] }] }, _packageId: APP },
    };
    const itemOf = (type: string) => (world.shippedAs !== undefined && type === world.shippedAs ? shipped[world.shippedAs] : undefined);
    const stored = [{ id: 'r1', type: 'view', name: row.name, package_id: packageId, state: 'active', metadata: JSON.stringify(row) }];
    const engine: any = {
        // The app is a code package: read-only, so its forms are customized in its pair.
        manifests: new Map([[APP, manifests.get(APP)]]),
        async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            const where = opts?.where ?? {};
            for (const k of Object.keys(where)) {
                if (k.startsWith('$')) throw new Error(`[test double] unsupported WHERE combinator '${k}'`);
            }
            const matched = stored.filter((r) => Object.entries(where).every(([k, v]) => v === undefined || (r as unknown as Record<string, unknown>)[k] === v));
            return opts?.limit === undefined ? matched : matched.slice(0, opts.limit);
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => undefined,
            registerObject: () => undefined,
            listItems: (type: string) => { const item = itemOf(type); return item === undefined ? [] : [item]; },
            getItem: (type: string, name: string) => (name === NAME ? itemOf(type) : undefined),
            getArtifactItem: (type: string, name: string) => (name === NAME ? itemOf(type) : undefined),
            getObject: () => undefined,
            getPackage: (id: string) => (manifests.has(id) ? { manifest: manifests.get(id) } : undefined),
            getAllPackages: () => [...manifests.values()].map((manifest) => ({ manifest })),
            getNamespaceOwners: (namespace: string) => [...manifests.values()].filter((m) => m.namespace === namespace).map((m) => m.id),
            isPackageDisabled: () => false,
            applyNavContributions: (app: unknown) => app,
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => { lines.push(String(line)); });
    try {
        await protocol.getUnreadableFormBodies();
    } finally {
        spy.mockRestore();
    }
    const [hold] = (await listStoredFormsOf(protocol)).unreadable;
    const [on19, on18] = hold!.action.split('If it still runs 18.x');
    return { line: lines.find((l) => l.startsWith('[Protocol] The stored view'))!, on19: on19!, on18: on18! };
}

const content = { type: 'simple', sections: [{ fields: ['title'] }] };
/** The server says each row, by its links, once per process: every case has a link of its own. */
const link = (slug: string) => ({ sharing: { publicLink: `/forms/repair-text-${slug}`, enabled: true, allowAnonymous: true } });
/** The flattened 18.x overlay: no `config`, the form's keys at the top level. */
const flattened = (slug: string, name = NAME) => ({ name, object: OBJECT, viewKind: 'form', ...content, ...link(slug) });
/** A form item that names no object: its form is corrected by hand. */
const objectless = (slug: string) => ({ name: NAME, viewKind: 'form', config: { ...content, ...link(slug) } });

const ANY_PACKAGE = 'where PACKAGE is a package that accepts saves';
const CREATE = `POST /api/v1/packages/${APP}/ensure-customization`;

describe('[#42852] the repair text of an unreadable stored form names the package the save door takes', () => {
    const savedWritable = process.env.OS_METADATA_WRITABLE;
    beforeEach(() => { delete process.env.OS_METADATA_WRITABLE; ObjectStackProtocolImplementation.resetEnvWritableCache(); });
    afterEach(() => {
        if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE;
        else process.env.OS_METADATA_WRITABLE = savedWritable;
        ObjectStackProtocolImplementation.resetEnvWritableCache();
    });

    it.each([
        { label: 'a flattened overlay', row: flattened('a'), packageId: null, shippedAs: 'form' },
        { label: 'a flattened overlay bound to the shipping app', row: flattened('b'), packageId: APP, shippedAs: 'form' },
        { label: 'an item that names no object', row: objectless('c'), packageId: null, shippedAs: 'form' },
        { label: 'a flattened overlay, shipped in the app\'s `views`', row: flattened('f'), packageId: null, shippedAs: 'view' },
        { label: 'an item that names no object, shipped in the app\'s `views`', row: objectless('k'), packageId: null, shippedAs: 'view' },
    ] as const)('$label, the app ships a form of its name: the app\'s pair, the declaration, and the step that creates the pair', async ({ row, packageId, shippedAs }) => {
        const { line, on19 } = await textsOf(row, packageId, { shippedAs });
        for (const text of [line, on19]) {
            expect(text).toContain(`PUT /api/v1/meta/form/${NAME}?package=${PAIR}`);
            expect(text).toContain(`\`overrides\` { package: '${APP}', basedOn: '2.4.0' }`);
            expect(text).toContain(CREATE);
            // "the only package" is a fact of a shipped `form` item alone.
            expect(text.includes('the only package that takes a form of this name')).toBe(shippedAs === 'form');
            expect(text).not.toContain(ANY_PACKAGE);
            // Studio's new form declares no override: the door refuses it under a shipped name.
            expect(text).not.toContain('in Studio as a new form');
        }
    });

    it('the pair is installed: no step creates it', async () => {
        const { line, on19 } = await textsOf(flattened('d'), null, { shippedAs: 'form', pairInstalled: true });
        for (const text of [line, on19]) {
            expect(text).toContain(`?package=${PAIR}`);
            expect(text).not.toContain(CREATE);
        }
    });

    it.each([
        { label: 'no package ships a form of the name', row: flattened('e'), world: {}, target: NAME },
        { label: 'the app that ships it has no pair that can be created', row: flattened('g'), world: { shippedAs: 'form', noNamespace: true }, target: NAME },
        { label: 'the row\'s own name is no form name, so the form gets a new one', row: flattened('h', 'contact_overlay'), world: { shippedAs: 'form' }, target: `${OBJECT}.KEY` },
    ] as const)('control: $label: a package that accepts saves, as before', async ({ row, world, target }) => {
        const { line, on19 } = await textsOf(row, null, world);
        for (const text of [line, on19]) {
            expect(text).toContain(`in Studio as a new form on '${OBJECT}', or with PUT /api/v1/meta/form/${target}?package=PACKAGE, ${ANY_PACKAGE}`);
            expect(text).not.toContain('overrides');
            expect(text).not.toContain('ensure-customization');
        }
    });

    it('the steps of a server that still runs 18.x do not depend on it', async () => {
        const shipped = await textsOf(flattened('i'), null, { shippedAs: 'form' });
        const unshipped = await textsOf(flattened('j'), null, {});
        expect(shipped.on18).toBe(unshipped.on18);
    });
});
