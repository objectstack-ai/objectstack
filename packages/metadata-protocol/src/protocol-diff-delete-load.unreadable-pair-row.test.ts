// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D4.7] A stored pair adjustment row whose body cannot be read is
 * served CLOSED at boot hydration and at the delete resync: never refused
 * (the boot completes), never dropped (which would serve the app's value and
 * could widen). The object is served `private`; the position distributes no
 * set, the app's own included. The boot log names the row; deleting the row
 * serves the app's value again.
 *
 * The boot runs `loadMetaFromDb` over a stand-in store and registry. The
 * position is read through the security catalog's own reading
 * (`readPositionAdjustment` / `positionGrantedSets`, `@objectstack/core`);
 * the object through the registry contributor every reader of the pair's
 * `sharingModel` reads (the fold and the Setup door: a value that is none
 * of the key's three values serves the object `private`).
 */

import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { positionGrantedSets, readPositionAdjustment } from '@objectstack/core';
import { extensionAccessKeys, isCustomSharingModel } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { resyncStoredPositionExtensions } from './protocol-position-extension-item.js';

const APP = 'com.example.todo';
const PAIR = `${APP}.custom`;
const OTHER = 'com.example.notes';

type Row = { id: string; type: string; name: string; organization_id: null; package_id: string | null; state: 'active'; metadata: string };
const row = (type: string, name: string, packageId: string | null, metadata: string): Row => ({
    id: `r_${type}_${name}_${packageId}`, type, name, organization_id: null, package_id: packageId, state: 'active', metadata,
});

type Contributor = { packageId: string; ownership: string; definition: Record<string, unknown> };

/** A registry holding the app's object and position, the manifests, and what the boot registers. */
function standIn() {
    const contributors = new Map<string, Contributor[]>();
    const items = new Map<string, Array<Record<string, unknown>>>();
    items.set('position', [{ name: 'todo_lead', permissionSets: ['todo_editor'], _packageId: APP }]);
    const manifests: Record<string, Record<string, unknown>> = {
        [APP]: { id: APP, type: 'app', namespace: 'todo' },
        [PAIR]: { id: PAIR, type: 'app', namespace: 'todo_custom', dependencies: { [APP]: '^1' } },
    };
    const registry = {
        getObject: (name: string) => (name === 'todo_task' ? { name, sharingModel: 'public_read_write', _packageId: APP } : undefined),
        getObjectOwner: (name: string) => (name === 'todo_task' ? { packageId: APP, definition: { name } } : undefined),
        getPackage: (id: string) => (id in manifests ? { manifest: manifests[id] } : undefined),
        registerObject: () => undefined,
        registerObjectExtension: (ext: { extend: string } & Record<string, unknown>, packageId: string) => {
            const { extend, ...definition } = ext;
            const list = (contributors.get(extend) ?? []).filter((c) => c.packageId !== packageId);
            list.push({ packageId, ownership: 'extend', definition });
            contributors.set(extend, list);
            return extend;
        },
        getObjectContributors: (name: string) => contributors.get(name) ?? [],
        withdrawObjectExtension: (name: string, packageId: string) => {
            const list = contributors.get(name) ?? [];
            const at = list.findIndex((c) => c.packageId === packageId);
            if (at < 0) return false;
            list.splice(at, 1);
            return true;
        },
        listItems: (type: string) => items.get(type) ?? [],
        getItem: (type: string, name: string) => (items.get(type) ?? []).find((i) => i.name === name),
        getArtifactItem: () => undefined,
        registerItem: (type: string, item: Record<string, unknown>, _key: string, packageId?: string) => {
            const list = items.get(type) ?? [];
            list.push({ ...item, ...(packageId ? { _packageId: packageId } : {}) });
            items.set(type, list);
        },
        unregisterItem: (type: string, name: string) => {
            const list = items.get(type) ?? [];
            const at = list.findIndex((i) => i.name === name);
            if (at >= 0) list.splice(at, 1);
        },
    };
    return { registry, contributors, items };
}

function boot(rows: Row[]) {
    const { registry, contributors, items } = standIn();
    const store = { rows };
    const engine: any = {
        async find(table: string, query?: { where?: Record<string, unknown>; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            const where = query?.where ?? {};
            const rows = store.rows.filter((r) => Object.entries(where).every(([k, v]) => (r as Record<string, unknown>)[k] === v));
            return typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
        },
        registry,
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), undefined) as any;
    return { protocol, registry, contributors, items, store };
}

/** The pair's `sharingModel` as every reader of it reads it: `undefined` = none written. */
function pairSharingModel(contributors: Map<string, Contributor[]>, object: string): { value: unknown; servedPrivate: boolean } | undefined {
    const body = (contributors.get(object) ?? []).find((c) => c.packageId === PAIR)?.definition;
    if (body === undefined || !extensionAccessKeys(body).includes('sharingModel')) return undefined;
    return { value: body.sharingModel, servedPrivate: !isCustomSharingModel(body.sharingModel) || body.sharingModel === 'private' };
}

const position = { name: 'todo_lead', packageId: APP, definition: { name: 'todo_lead', permissionSets: ['todo_editor'] } };
async function distributedSets(registry: ReturnType<typeof standIn>['registry']): Promise<string[]> {
    const catalog = { positionAdjustment: async (p: typeof position) => readPositionAdjustment(registry as never, p as never) };
    return (await positionGrantedSets(catalog as never, position as never)).sets.map((s) => s.name);
}

let errorLines: string[];
let warnLines: string[];
beforeEach(() => {
    errorLines = [];
    warnLines = [];
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errorLines.push(a.map(String).join(' ')); });
    vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { warnLines.push(a.map(String).join(' ')); });
});
afterEach(() => vi.restoreAllMocks());

const unreadableLines = () => errorLines.filter((l) => l.includes('[metadata_extension_unreadable]'));

describe('[ADR-0168 D4.7] an unparseable object_extension row of the pair is served closed at boot', () => {
    const corrupt = row('object_extension', 'todo_task', PAIR, '{"extend":"todo_task","sharingModel":"publ');

    it('boot completes, the object is served private, and one line names the row', async () => {
        const { protocol, contributors } = boot([corrupt]);
        const result = await protocol.loadMetaFromDb();
        expect(result.errors).toBe(0);
        expect(pairSharingModel(contributors, 'todo_task')?.servedPrivate).toBe(true);
        expect(contributors.get('todo_task')![0]!.definition._provenance).toBe('org');
        const lines = unreadableLines();
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(`stored object_extension/todo_task of package '${PAIR}' cannot be read: its body does not parse`);
        expect(errorLines.some((l) => l.includes('[metadata_extension_not_registered]'))).toBe(false);
    });

    it('a body with no `extend` takes its target from the row\'s name, and is served private too', async () => {
        const { protocol, contributors } = boot([row('object_extension', 'todo_task', PAIR, '{"sharingModel":"public_read"}')]);
        expect((await protocol.loadMetaFromDb()).errors).toBe(0);
        expect(pairSharingModel(contributors, 'todo_task')?.servedPrivate).toBe(true);
        expect(unreadableLines()[0]).toContain('its body names no object to extend (no `extend`)');
    });

    it('deleting the row serves the app\'s value again (the delete resync withdraws it)', async () => {
        const { protocol, contributors, store } = boot([corrupt]);
        await protocol.loadMetaFromDb();
        store.rows = [];
        await protocol.resyncStoredObjectExtensions('todo_task');
        expect(pairSharingModel(contributors, 'todo_task')).toBeUndefined();
    });

    it('the delete resync of another package\'s row leaves the pair\'s unreadable row closed', async () => {
        const { protocol, contributors } = boot([corrupt]);
        await protocol.loadMetaFromDb();
        await protocol.resyncStoredObjectExtensions('todo_task');
        expect(pairSharingModel(contributors, 'todo_task')?.servedPrivate).toBe(true);
        expect(unreadableLines()).toHaveLength(2);
    });

    it('a row with no name is named and closes nothing; the boot completes', async () => {
        const { protocol, contributors } = boot([row('object_extension', '', PAIR, 'not json')]);
        const result = await protocol.loadMetaFromDb();
        expect(result.errors).toBe(1);
        expect(contributors.size).toBe(0);
        expect(unreadableLines()[0]).toContain(`a stored object_extension row of package '${PAIR}' cannot be read`);
        expect(unreadableLines()[0]).toContain('closes nothing');
    });

    it('CONTROL: a row of a package that is not a `.custom` one closes nothing and keeps its not-registered line', async () => {
        const { protocol, contributors } = boot([row('object_extension', 'todo_task', OTHER, 'not json')]);
        const result = await protocol.loadMetaFromDb();
        expect(result.errors).toBe(1);
        expect(contributors.size).toBe(0);
        expect(unreadableLines()).toHaveLength(0);
        expect(errorLines.filter((l) => l.includes('[metadata_extension_not_registered]'))).toHaveLength(1);
    });

    it('CONTROL: a readable row of the pair registers its own value, with no unreadable line', async () => {
        const { protocol, contributors } = boot([row('object_extension', 'todo_task', PAIR, '{"extend":"todo_task","sharingModel":"public_read"}')]);
        expect((await protocol.loadMetaFromDb()).errors).toBe(0);
        expect(pairSharingModel(contributors, 'todo_task')?.value).toBe('public_read');
        expect(unreadableLines()).toHaveLength(0);
    });
});

describe('[ADR-0168 D4.7] an extend-less position_extension row of the pair is served closed at boot', () => {
    const extendless = row('position_extension', 'todo_lead', PAIR, '{"removeSets":["todo_editor"]}');

    it('CONTROL: with no row the position distributes the app\'s sets', async () => {
        const { protocol, registry } = boot([]);
        await protocol.loadMetaFromDb();
        expect(await distributedSets(registry)).toEqual(['todo_editor']);
    });

    it('boot completes, the position distributes no set (the app\'s own included), and one line names the row', async () => {
        const { protocol, registry } = boot([extendless]);
        const result = await protocol.loadMetaFromDb();
        expect(result.errors).toBe(0);
        expect(readPositionAdjustment(registry as never, position as never).status).toBe('unreadable');
        expect(await distributedSets(registry)).toEqual([]);
        const lines = unreadableLines();
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(`stored position_extension/todo_lead of package '${PAIR}' cannot be read: its body names no position (no \`extend\`)`);
        expect(warnLines.some((l) => l.includes('Failed to hydrate position_extension'))).toBe(false);
    });

    it('an unparseable body is served closed the same way', async () => {
        const { protocol, registry } = boot([row('position_extension', 'todo_lead', PAIR, '{"extend":')]);
        expect((await protocol.loadMetaFromDb()).errors).toBe(0);
        expect(await distributedSets(registry)).toEqual([]);
        expect(unreadableLines()[0]).toContain('cannot be read: its body does not parse');
    });

    it('deleting the row serves the app\'s sets again', async () => {
        const { protocol, registry } = boot([extendless]);
        await protocol.loadMetaFromDb();
        await resyncStoredPositionExtensions(registry as never, 'todo_lead', { activeRows: async () => [], bodyOf: () => undefined });
        expect(await distributedSets(registry)).toEqual(['todo_editor']);
    });

    it('a row with no name is named and closes nothing; the boot completes', async () => {
        const { protocol, registry, items } = boot([row('position_extension', '', PAIR, '{}')]);
        expect((await protocol.loadMetaFromDb()).errors).toBe(1);
        expect(items.get('position_extension')).toBeUndefined();
        expect(await distributedSets(registry)).toEqual(['todo_editor']);
        expect(unreadableLines()[0]).toContain('closes nothing');
    });
});

describe('[ADR-0168 D4.7] the position delete resync keeps an unreadable remaining row closed', () => {
    it('a remaining row whose body does not parse stands as unreadable, and the line says so', async () => {
        const { registry } = standIn();
        await resyncStoredPositionExtensions(registry as never, 'todo_lead', {
            activeRows: async () => [{ package_id: PAIR, metadata: '{"extend":' }],
            bodyOf: (r) => JSON.parse(String(r.metadata)),
        });
        expect(await distributedSets(registry)).toEqual([]);
        const line = errorLines.find((l) => l.includes(`position extension 'todo_lead' of package '${PAIR}'`));
        expect(line).toContain('It stands as unreadable, so the position distributes no set');
        expect(line).not.toContain('as if the row were absent');
    });
});

describe('[ADR-0168 D4.7] an unreadable permission_extension row of the pair is served closed at boot', () => {
    const SET = 'todo_editor';
    /** The pair's registered rows of the set, as the security catalog reads them. */
    const registered = (items: Map<string, Array<Record<string, unknown>>>) => (items.get('permission_extension') ?? []).filter((i) => i.name === SET);
    const BODIES = [
        { label: 'a body that does not parse', metadata: '{"extend":', reason: 'its body does not parse' },
        { label: 'a body that is not an object', metadata: '[1,2]', reason: 'its body is not an object (an array)' },
        { label: 'a body that names no set', metadata: '{"objects":{"todo_task":{"allowRead":true}}}', reason: 'its body names no permission set (no `extend`)' },
    ] as const;

    for (const body of BODIES) {
        it(`${body.label}: boot completes, the set's row stands as unreadable, and one line names the row`, async () => {
            const { protocol, items } = boot([row('permission_extension', SET, PAIR, body.metadata)]);
            const result = await protocol.loadMetaFromDb();
            expect(result).toMatchObject({ loaded: 1, invalid: 1, errors: 0, storeUnavailable: false });
            // The unreadable mark and the row's address; no key of the stored body.
            expect(registered(items)).toEqual([{ name: SET, _unreadableBody: true, _storedRow: true, _packageId: PAIR }]);
            const lines = unreadableLines();
            expect(lines).toHaveLength(1);
            expect(lines[0]).toContain(`stored permission_extension/${SET} of package '${PAIR}' cannot be read: ${body.reason}`);
            expect(lines[0]).toContain('the set grants nothing until the row is repaired or deleted');
            expect(lines[0]).toContain('Setup → Permission sets');
            expect(warnLines.some((l) => l.includes('Failed to hydrate permission_extension'))).toBe(false);
        });
    }

    it('a body that names no set but carries `fields` and `tabPermissions`: their names stand beside the mark, never a cell', async () => {
        const { protocol, items } = boot([row('permission_extension', SET, PAIR, '{"fields":{"todo_task.cost":{"readable":false}},"tabPermissions":{"todo_app":"hidden"}}')]);
        expect(await protocol.loadMetaFromDb()).toMatchObject({ loaded: 1, invalid: 1, errors: 0 });
        expect(registered(items)).toEqual([
            { name: SET, _unreadableBody: true, _unreadableFields: ['todo_task.cost'], _unreadableTabs: ['todo_app'], _storedRow: true, _packageId: PAIR },
        ]);
    });

    it('a row with no name is named and closes nothing; the boot completes', async () => {
        const { protocol, items } = boot([row('permission_extension', '', PAIR, '{}')]);
        const result = await protocol.loadMetaFromDb();
        expect(result).toMatchObject({ loaded: 0, invalid: 0, errors: 1 });
        expect(items.get('permission_extension')).toBeUndefined();
        expect(unreadableLines()).toHaveLength(1);
        expect(unreadableLines()[0]).toContain('The row has no name');
        expect(unreadableLines()[0]).toContain('closes nothing');
    });

    it('a row bound to no package is named and closes nothing; the boot completes', async () => {
        const { protocol, items } = boot([row('permission_extension', SET, null, '{"extend":')]);
        const result = await protocol.loadMetaFromDb();
        expect(result).toMatchObject({ loaded: 0, invalid: 0, errors: 1 });
        expect(items.get('permission_extension')).toBeUndefined();
        expect(unreadableLines()).toHaveLength(1);
        expect(unreadableLines()[0]).toContain('it is bound to no package');
        expect(unreadableLines()[0]).toContain('closes nothing');
    });

    it('CONTROL: a readable row of the pair registers its own body, with no unreadable line', async () => {
        const stored = { extend: SET, package: APP, objects: { todo_task: { allowDelete: false } } };
        const { protocol, items } = boot([row('permission_extension', SET, PAIR, JSON.stringify(stored))]);
        const result = await protocol.loadMetaFromDb();
        expect(result).toMatchObject({ loaded: 1, errors: 0 });
        expect(registered(items)).toEqual([{ ...stored, name: SET, _storedRow: true, _packageId: PAIR }]);
        expect(unreadableLines()).toHaveLength(0);
    });
});
