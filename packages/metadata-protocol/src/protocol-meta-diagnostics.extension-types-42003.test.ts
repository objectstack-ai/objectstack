// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#42003] The unscoped diagnostics sweep counts every registered EXTENSION
// type (`object_extension`, `picklist_extension`, `position_extension`,
// `permission_extension`, and whichever comes next).
//
// Measured before the fix (showcase, fresh boot): with one published and one
// drafted `position_extension` in `com.example.showcase.custom`,
// `GET /api/v1/meta/diagnostics?package=com.example.showcase.custom` had no
// `stats` entry for any of the extension types. The sweep walked only the
// registry types `getMetadataTypeSchema` binds, and none of them has a type
// schema, so the Studio menu and the All types directory (which list a
// package's types from `stats`) drew no row for them.
//
// The pin is an ENUMERATION: it walks the registry, so a new extension type is
// covered the day it is registered, and it fails if the registry ever stops
// holding any (the guard would then be vacuous).
//
// Reverse verification: put back the `.filter((e) => getMetadataTypeSchema(e.type))`
// on the sweep and every case below goes red; the schema-bound control
// (`object`) stays green.

import { describe, it, expect, vi } from 'vitest';
// The source under test reaches a dynamic `@objectstack/lint` import; its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';

const PAIR = 'com.example.showcase.custom';

/** Every registered extension type: the enumeration this file pins. */
const EXTENSION_TYPES: string[] = DEFAULT_METADATA_TYPE_REGISTRY
    .map((e) => e.type)
    .filter((t) => t.endsWith('_extension'));

function emptyRegistry() {
    return {
        getObject: () => undefined,
        getItem: () => undefined,
        listItems: () => [],
        applyNavContributions: (x: any) => x,
        isPackageDisabled: () => false,
        getObjectOwner: () => undefined,
        // [#44060] The unscoped sweep now reads the live type set
        // (`listLiveMetadataTypes` → `registry.getRegisteredTypes`) and unions
        // it with the static registry. These are all static-registry types, so
        // the union — and `scannedTypes` — stays the static registry's length.
        getRegisteredTypes: () => ['object', ...EXTENSION_TYPES],
    };
}

/** A store holding one active row of each extension type (and one object), all in the pair. */
function engineWithOneOfEach() {
    const rowFor = (type: string) => ({
        type,
        name: `one_${type}`,
        state: 'active',
        package_id: PAIR,
        // A pair row names its target (`extend`): one that names none is an
        // unreadable pair row (ADR-0168 D4.7), which the sweep names.
        metadata: JSON.stringify({ name: `one_${type}`, extend: `one_${type}` }),
    });
    return {
        registry: emptyRegistry(),
        find: vi.fn(async (_object: string, opts: any) => {
            const type = opts?.where?.type;
            if (opts?.where?.state !== 'active') return [];
            if (type === 'object' || EXTENSION_TYPES.includes(type)) return [rowFor(type)];
            return [];
        }),
        findOne: vi.fn(async (object: string, query?: EngineFindOneQueryInput) => {
            assertEngineFindOnePredicate(object, query);
            return null;
        }),
    } as any;
}

describe('[#42003] the diagnostics sweep counts every registered extension type', () => {
    it('the registry holds extension types (the enumeration is not vacuous)', () => {
        expect(EXTENSION_TYPES.length).toBeGreaterThanOrEqual(4);
        expect(EXTENSION_TYPES).toEqual(expect.arrayContaining([
            'object_extension',
            'picklist_extension',
            'position_extension',
            'permission_extension',
        ]));
    });

    it.each(EXTENSION_TYPES)('the unscoped sweep has a stats entry for %s', async (type) => {
        const p = new ObjectStackProtocolImplementation(engineWithOneOfEach());
        const res: any = await p.getMetaDiagnostics({});
        // `locked` is the served lock derivation's own answer (the Setup-written
        // types read locked), so only the count and the package are pinned.
        expect(res.stats[type]?.count).toBe(1);
        expect(res.stats[type]?.packages).toEqual([PAIR]);
    });

    it.each(EXTENSION_TYPES)('the sweep scoped to the pair counts its %s', async (type) => {
        const p = new ObjectStackProtocolImplementation(engineWithOneOfEach());
        const res: any = await p.getMetaDiagnostics({ packageId: PAIR });
        expect(res.stats[type]?.count).toBe(1);
        expect(res.stats[type]?.packages).toEqual([PAIR]);
    });

    it('a type with no schema adds no diagnostics entry: only its count is new', async () => {
        const p = new ObjectStackProtocolImplementation(engineWithOneOfEach());
        const res: any = await p.getMetaDiagnostics({ severity: 'warning' });
        for (const type of EXTENSION_TYPES) {
            expect(res.entries.filter((e: any) => e.type === type)).toEqual([]);
        }
        expect(res.scannedTypes).toBe(DEFAULT_METADATA_TYPE_REGISTRY.length);
    });

    it('CONTROL: a schema-bound type is counted as before', async () => {
        const p = new ObjectStackProtocolImplementation(engineWithOneOfEach());
        const res: any = await p.getMetaDiagnostics({});
        expect(res.stats.object.count).toBe(1);
    });
});

describe('[#47802] the sweep over the real list read leaves an extended object out of the count', () => {
    const BASE = 'com.acme.crm';
    const AUTH = 'com.objectstack.plugin-auth';
    // What the registry answers for `listItems('object', BASE)`: the package's
    // own object, and the one it extends, each tagged with its owner.
    const objects = [
        { name: 'crm_account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } }, _packageId: BASE },
        { name: 'sys_user', label: 'User', fields: { name: { type: 'text', label: 'Name' } }, _packageId: AUTH },
    ];
    const engine = () => ({
        registry: {
            ...emptyRegistry(),
            listItems: (type: string) => (type === 'object' ? objects : []),
        },
        find: vi.fn(async () => []),
        findOne: vi.fn(async (object: string, query?: EngineFindOneQueryInput) => {
            assertEngineFindOnePredicate(object, query);
            return null;
        }),
    }) as any;

    it('the list answers both, the sweep visits both and counts the owned one', async () => {
        const p = new ObjectStackProtocolImplementation(engine());
        const listed: any = await p.getMetaItems({ type: 'object', packageId: BASE });
        expect(listed.items.map((i: any) => [i.name, i._packageId])).toEqual([['crm_account', BASE], ['sys_user', AUTH]]);
        const res: any = await p.getMetaDiagnostics({ type: 'object', packageId: BASE });
        expect(res.scannedItems).toBe(2);
        expect(res.stats.object.count).toBe(1);
        expect(res.stats.object.packages).toEqual([BASE, AUTH].sort());
    });

    it('CONTROL: with no package both count', async () => {
        const p = new ObjectStackProtocolImplementation(engine());
        const res: any = await p.getMetaDiagnostics({ type: 'object' });
        expect(res.stats.object.count).toBe(2);
    });
});
