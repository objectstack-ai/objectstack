// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D5, child G1; #31699, #32277] What the exact qualifier keeps of an
 * answer the layers below reached ({@link exactQualifierItem}), per type. A
 * customization pair's item is its base's own, served as reached, for every
 * package-scoped type (#32277 made the pair line generic; before it the keep
 * was gated to a bundled type); another installed package's item is replaced
 * by the admitted holder's.
 */

import { describe, it, expect, expectTypeOf } from 'vitest';
// Paid at collection, never inside a clocked case: the source reaches it by a dynamic import (`check:test-source-alias`).
import '@objectstack/lint';
import type { PackageScopedType } from '@objectstack/core';
import { admitEnvironmentQualifier, exactQualifierItem, judgesPackageLessRows, packageLessRowOwners, pairRowOnAddress } from './protocol-exact-qualifier.js';

const BASE = 'com.acme.alpha';
const PAIR = `${BASE}.custom`;
const OTHER = 'com.acme.beta';

/** A registry double: the packages installed, and the holder's own item per type. */
function host(own: Record<string, unknown>) {
    const installed = new Set([BASE, PAIR, OTHER]);
    return {
        engine: {
            registry: {
                readsByPackage: () => true,
                packageScopedHoldersOf: () => [BASE],
                getEnvironmentScopedItem: () => undefined,
                getPackageScopedItem: (type: string) => own[type],
                getPackage: (id: string) => (installed.has(id) ? { manifest: { id, name: id, version: '1.0.0', type: 'app' } } : undefined),
            },
        },
    } as never;
}
const ADDRESS = { packageId: BASE, registryHolders: [BASE] };

describe('the exact qualifier keeps a pair\'s item on its base\'s address (#31699, #32277)', () => {
    it('email_template: the pair\'s added member is the base\'s own, served as reached', () => {
        const pairMember = { name: 'welcome', locale: 'fr-FR', _packageId: PAIR };
        expect(exactQualifierItem(host({ email_template: undefined }), { type: 'email_template', name: 'welcome' }, ADDRESS, pairMember, 'fr-FR'))
            .toBe(pairMember);
    });

    it.each(['app', 'page', 'dashboard', 'report', 'book', 'analytics_cube', 'tool', 'skill', 'agent'])(
        '%s: an item stamped with the pair is the base\'s own too, served as reached (#32277: the pair line is generic)',
        (type) => {
            const own = { name: 'x', label: 'base own', _packageId: BASE };
            const pairItem = { name: 'x', _packageId: PAIR };
            expect(exactQualifierItem(host({ [type]: own }), { type, name: 'x' }, ADDRESS, pairItem, undefined))
                .toBe(pairItem);
        },
    );

    it('CONTROL — email_template: another installed package\'s member is still replaced', () => {
        const own = { name: 'welcome', locale: 'fr-FR', _packageId: BASE };
        expect(exactQualifierItem(host({ email_template: own }), { type: 'email_template', name: 'welcome' }, ADDRESS,
            { name: 'welcome', locale: 'fr-FR', _packageId: OTHER }, 'fr-FR')).toBe(own);
    });
});

/**
 * [#31699, epic ruling 6761802819] The holders a package-less row could be the
 * customization of: every package holding the name, for a type read by
 * package. A name the platform requests by spelling resolves
 * environment-wide, so its package-less row stays the environment's.
 */
describe('[#31699] packageLessRowOwners', () => {
    const registry = (holders: string[], readsByPackage = true) => ({
        readsByPackage: () => readsByPackage,
        packageScopedHoldersOf: () => holders,
    });

    it('names every holder of the name, for a type read by package', () => {
        expect(packageLessRowOwners(registry(['a.x', 'b.y']), 'email_template', 'welcome')).toEqual(['a.x', 'b.y']);
        expect(packageLessRowOwners(registry(['a.x']), 'agent', 'helper')).toEqual(['a.x']);
    });

    it('CONTROL — a platform-requested name (an auth mail), and a type neither read by package nor narrowed, name none', () => {
        expect(packageLessRowOwners(registry(['a.x', 'b.y']), 'email_template', 'auth.password_reset')).toEqual([]);
        expect(packageLessRowOwners(registry(['a.x', 'b.y'], false), 'page', 'home')).toEqual([]);
        expect(packageLessRowOwners(registry(['a.x', 'b.y'], false), 'hook', 'on_save')).toEqual([]);
    });

    it('[#32407] a type narrowed to the namespace is judged whether or not the registry reads it by package (BASE: none)', () => {
        expect(packageLessRowOwners(registry(['a.x', 'b.y'], false), 'action', 'approve')).toEqual(['a.x', 'b.y']);
        expect(packageLessRowOwners(registry(['a.x', 'b.y'], false), 'email_template', 'welcome')).toEqual(['a.x', 'b.y']);
        expect(packageLessRowOwners({ packageScopedHoldersOf: () => ['a.x', 'b.y'] }, 'action', 'approve')).toEqual(['a.x', 'b.y']);
        expect(judgesPackageLessRows({ readsByPackage: () => false }, 'function')).toBe(false);
    });

    it('[#43283] of a name one or more holders ship in code, names the shippers alone (BASE: every holder)', () => {
        const shippedBy = (holders: string[], shippers: string[]) => ({
            ...registry(holders),
            // As the registry answers it: the asked package's own artifact, else any shipper's.
            getArtifactItem: (_type: string, name: string, id?: string) =>
                (shippers.length === 0 ? undefined : { name, _packageId: shippers.includes(id!) ? id : shippers[0] }),
        });
        expect(packageLessRowOwners(shippedBy(['a.x', 'b.y'], ['b.y']), 'dashboard', 'sales')).toEqual(['b.y']);
        expect(packageLessRowOwners(shippedBy(['a.x', 'b.y', 'c.z'], ['a.x', 'b.y']), 'dashboard', 'sales')).toEqual(['a.x', 'b.y']);
        expect(packageLessRowOwners(shippedBy(['a.x', 'b.y'], ['b.y']), 'dashboard', 'sales', { includeDisabledPackages: true })).toEqual(['b.y']);
        // CONTROL: no holder ships the name, or the one that does is not among them (disabled).
        expect(packageLessRowOwners(shippedBy(['a.x', 'b.y'], []), 'dashboard', 'sales')).toEqual(['a.x', 'b.y']);
        expect(packageLessRowOwners(shippedBy(['a.x', 'b.y'], ['c.z']), 'dashboard', 'sales')).toEqual(['a.x', 'b.y']);
    });

    // [#32716 N1] Checked by `tsc` (the package's `typecheck` compiles this
    // file): under the type predicate `type is PackageScopedType`, the `false`
    // branch below narrowed `type` to `never`, though a package-scoped type the
    // registry does not read by package (`hook`) lands there.
    it('[#32716 N1] judgesPackageLessRows is a plain boolean: a package-scoped type it does not judge keeps its type in the false branch (BASE: never)', () => {
        const type = 'hook' as PackageScopedType;
        if (judgesPackageLessRows({ readsByPackage: () => false }, type)) throw new Error('hook is not judged here');
        expectTypeOf(type).toEqualTypeOf<PackageScopedType>();
        expect(type).toBe('hook');
    });
});

/**
 * [#31699 F2, contract review F-B, delta review S2] The one owner check for a
 * customization pair's member row on an exact address, which the exact read
 * and the scoped list both ask. Two packages of one App share the App's pair.
 */
describe('[#31699] pairRowOnAddress', () => {
    const APP = 'com.acme.suite';
    const X = 'com.acme.suitex';
    const Y = 'com.acme.suitey';
    const APP_PAIR = `${APP}.custom`;
    const manifests: Record<string, { type: string; namespace: string; dependencies?: Record<string, string> }> = {
        [APP]: { type: 'app', namespace: 'suite' },
        [X]: { type: 'module', namespace: 'suitex', dependencies: { [APP]: '^1.0.0' } },
        [Y]: { type: 'module', namespace: 'suitey', dependencies: { [APP]: '^1.0.0' } },
        [APP_PAIR]: { type: 'module', namespace: 'suite' },
    };
    const installed = (id: string) => manifests[id];
    const row = (over: Record<string, unknown> = {}) => ({ name: 'welcome', locale: 'fr-FR', _packageId: APP_PAIR, ...over });

    it('a sole owner that is not among the address\'s bases keeps its member: not this address\'s (S2)', () => {
        expect(pairRowOnAddress(APP_PAIR, row(), Y, [Y], [X], installed)).toBe('not-member');
    });

    it('CONTROL — the sole owner\'s own address serves it (#28390 ruling A)', () => {
        expect(pairRowOnAddress(APP_PAIR, row(), X, [X], [X], installed)).toBe('serve');
    });

    it('two owners: refused, naming both (F2)', () => {
        expect(pairRowOnAddress(APP_PAIR, row(), X, [X], [X, Y], installed)).toEqual({ refuse: [X, Y] });
    });

    it('a declared base is read first: the App\'s own address does not serve a row bound to X (F-B); X does', () => {
        const bound = row({ overrides: { package: X } });
        expect(pairRowOnAddress(APP_PAIR, bound, APP, [APP], [APP, X], installed)).toBe('not-member');
        expect(pairRowOnAddress(APP_PAIR, bound, X, [X], [APP, X], installed)).toBe('serve');
    });

    it('CONTROL — the App\'s own address serves its pair\'s undeclared added member', () => {
        expect(pairRowOnAddress(APP_PAIR, row(), APP, [APP], [APP, X], installed)).toBe('serve');
    });
});

/**
 * [#36090, ADR-0150 D5, ruling 7303972758] `_env` of a name no package holds
 * in the registry. Before a restart the registry has not read a stored row,
 * so a row stamped to an installed package that ships nothing of the name has
 * no holder there, and `_env` served it (200); after a restart the hydrated
 * row is that package's, refused 409. The admission now throws the mark the
 * `_env` doors read as "ask the read naming no package", with a judgment that
 * refuses where that read serves an installed, enabled package's row. The
 * restart itself is measured on a booted engine (PR body); these pin the
 * judgment each door applies, per outcome.
 */
describe('[#36090] `_env` of a name no package holds in the registry', () => {
    const INSTALLED = 'com.qa.envsplit';
    const DISABLED = 'com.qa.off';
    const MARK = Symbol.for('objectstack.metadata-protocol.disabledHoldersOnlyRefusal');
    const JUDGE = Symbol.for('objectstack.metadata-protocol.environmentReadRefusal');
    const installed = new Set([INSTALLED, DISABLED]);
    /** A registry with no holder of any name; `envItem` is the environment's own item, when it holds one. */
    const zeroHolders = (envItem?: unknown) => ({
        engine: {
            registry: {
                readsByPackage: () => true,
                resolveItem: () => undefined,
                packageScopedHoldersOf: () => [],
                getEnvironmentScopedItem: () => envItem,
                getPackageScopedItem: () => undefined,
                isPackageDisabled: (id: string) => id === DISABLED,
                getPackage: (id: string) => (installed.has(id) ? { manifest: { id, name: id, version: '1.0.0', type: 'app' } } : undefined),
            },
        },
    }) as never;
    const signalOf = (type: string, name: string): any => {
        try {
            admitEnvironmentQualifier(zeroHolders(), { type, name });
        } catch (error) {
            return error;
        }
        throw new Error('admitted with no mark');
    };

    it.each(['dashboard', 'email_template'])('%s: the admission is the marked signal, naming no package; a row stamped to an installed package is refused 409 naming it', (type) => {
        const signal = signalOf(type, 'stamp_only');
        expect(signal[MARK]).toBe(true);
        expect(signal.refusal.candidates).toEqual([]);
        // The plain read states the row's package as `packageId`; a draft read stamps `_packageId` on the item.
        for (const answer of [{ item: { name: 'stamp_only' }, packageId: INSTALLED }, { item: { name: 'stamp_only', _packageId: INSTALLED } }]) {
            const refused = signal[JUDGE]({ answer });
            expect([refused?.code, refused?.status, refused?.refusal?.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier']);
            expect(refused.refusal.candidates).toEqual([{ kind: 'package', packageId: INSTALLED }]);
            expect(refused.refusal.callerPackageId).toBeNull();
        }
    });

    it.each(['dashboard', 'email_template'])('CONTROL — %s: a package-less row is admitted, and so is every answer that names no package that is not disabled', (type) => {
        const judge = signalOf(type, 'any')[JUDGE];
        expect(judge({ answer: { item: { name: 'any' } } })).toBeUndefined();
        expect(judge({ answer: { item: { name: 'any' }, packageId: null } })).toBeUndefined();
        expect(judge({ answer: { item: { name: 'any' }, packageId: '' } })).toBeUndefined();
        // A package that is not installed is refused since #40874 (its describe below).
        // A disabled package holds no name (ADR-0150 D3).
        expect(judge({ answer: { item: { name: 'any' }, packageId: DISABLED } })).toBeUndefined();
        // A read that fails answers its own failure at `_env`, as before.
        expect(judge({ error: Object.assign(new Error('x'), { code: 'RESOURCE_CONFLICT' }) })).toBeUndefined();
    });

    it('CONTROL — the environment\'s own item in the registry is admitted, unmarked', () => {
        expect(() => admitEnvironmentQualifier(zeroHolders({ name: 'local' }), { type: 'dashboard', name: 'local' })).not.toThrow();
    });
});

/**
 * [#40874, ADR-0150 D5, ruling 7622379767] `_env` of a name no package holds
 * in the registry, served by a row stamped to a package that is NOT
 * installed (an uninstall left it behind, or it was imported from another
 * environment). After a restart the hydrated row is that package's, and
 * `_env` refused it 409 naming the package; before one the judgment admitted
 * it (200). FROM (`main` 1c9fff1a, measured on a booted engine, PR body): 200
 * before a restart, 409 after. TO: 409 naming the package both times. The
 * restart itself is pinned on a booted engine in
 * `packages/objectql/src/disabled-holder-packageless-row-doors.test.ts`.
 */
describe('[#40874] `_env` of a row stamped to a package that is not installed', () => {
    const ABSENT = 'com.qa.uninstalled';
    const DISABLED = 'com.qa.off';
    const MARK = Symbol.for('objectstack.metadata-protocol.disabledHoldersOnlyRefusal');
    const JUDGE = Symbol.for('objectstack.metadata-protocol.environmentReadRefusal');
    /** A registry with no holder of any name, and no package installed but `DISABLED`. */
    const zeroHolders = {
        engine: {
            registry: {
                readsByPackage: () => true,
                resolveItem: () => undefined,
                packageScopedHoldersOf: () => [],
                getEnvironmentScopedItem: () => undefined,
                getPackageScopedItem: () => undefined,
                isPackageDisabled: (id: string) => id === DISABLED,
                getPackage: (id: string) => (id === DISABLED ? { manifest: { id, name: id, version: '1.0.0', type: 'app' } } : undefined),
            },
        },
    } as never;
    const judgeOf = (type: string): any => {
        try {
            admitEnvironmentQualifier(zeroHolders, { type, name: 'left_behind' });
        } catch (error: any) {
            expect(error[MARK]).toBe(true);
            return error[JUDGE];
        }
        throw new Error('admitted with no mark');
    };

    it.each(['dashboard', 'email_template'])('%s: the row is refused 409 naming the package that is not installed, from the envelope or a draft read\'s stamp', (type) => {
        const judge = judgeOf(type);
        for (const answer of [{ item: { name: 'left_behind' }, packageId: ABSENT }, { item: { name: 'left_behind', _packageId: ABSENT } }]) {
            const refused = judge({ answer });
            expect([refused?.code, refused?.status, refused?.refusal?.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier']);
            expect(refused.refusal.candidates).toEqual([{ kind: 'package', packageId: ABSENT }]);
            expect(refused.refusal.callerPackageId).toBeNull();
        }
    });

    it.each(['dashboard', 'email_template'])('CONTROL — %s: a row that is not package-stamped is admitted, and a disabled package\'s row is left as it was', (type) => {
        const judge = judgeOf(type);
        expect(judge({ answer: { item: { name: 'left_behind' } } })).toBeUndefined();
        expect(judge({ answer: { item: { name: 'left_behind' }, packageId: null } })).toBeUndefined();
        expect(judge({ answer: { item: { name: 'left_behind' }, packageId: '' } })).toBeUndefined();
        // The sentinel a package-less row carries names no package.
        expect(judge({ answer: { item: { name: 'left_behind' }, packageId: 'sys_metadata' } })).toBeUndefined();
        expect(judge({ answer: { item: { name: 'left_behind', _packageId: 'sys_metadata' } } })).toBeUndefined();
        expect(judge({ answer: { item: { name: 'left_behind', _packageId: '' } } })).toBeUndefined();
        expect(judge({ answer: { item: { name: 'left_behind' }, packageId: DISABLED } })).toBeUndefined();
        // No item served: the door answers the read's own 404.
        expect(judge({ answer: { item: null, packageId: ABSENT } })).toBeUndefined();
    });
});

/**
 * [#35379, ADR-0150 D5, ruling 7303972758] `_env` of a bundled name after a
 * restart, when the environment holds a package-less row only in a member
 * other than the canonical one (`fr-FR`) and an installed package that ships
 * nothing of the name holds the canonical member through a stored row the
 * restart hydrated. The registry's bare read answers a bundle with its first
 * member when it holds no canonical one, so the admission asked with the raw
 * selector counted the `fr-FR` row for a read naming no member. FROM (`main`
 * e637572b, measured on a booted engine, PR body): naming no member was
 * admitted and served the package's `en-US` row (200), where `?member=en-US`
 * was refused 409 naming the package. TO: naming no member is the same
 * request as naming `en-US`.
 */
describe('[#35379] `_env` naming no member asks the canonical member', () => {
    const STAMPED = 'com.qa.envsplit';
    const MARK = Symbol.for('objectstack.metadata-protocol.disabledHoldersOnlyRefusal');
    /** The registry after the restart: the environment's members, and the package holding the name through its stored row. */
    const hydrated = (environmentMembers: readonly string[], holders: readonly string[] = [STAMPED]) => ({
        engine: {
            registry: {
                readsByPackage: () => true,
                resolveItem: () => undefined,
                packageScopedHoldersOf: () => [...holders],
                // The bare read: the named member, else the canonical one, else the first one held.
                getEnvironmentScopedItem: (_type: string, name: string, member?: string) => {
                    const at = member ?? (environmentMembers.includes('en-US') ? 'en-US' : environmentMembers[0]);
                    return at !== undefined && environmentMembers.includes(at) ? { name, locale: at } : undefined;
                },
                getPackageScopedItem: () => undefined,
                // No code artifact: the package holds the name only through its stored row.
                getArtifactItem: () => undefined,
                isPackageDisabled: () => false,
                getPackage: (id: string) => (holders.includes(id) ? { manifest: { id, name: id, version: '1.0.0', type: 'app' } } : undefined),
            },
        },
    }) as never;
    const answerOf = (host: never, member?: string): unknown => {
        try {
            admitEnvironmentQualifier(host, { type: 'email_template', name: 'split_en', ...(member === undefined ? {} : { member }) });
        } catch (error) {
            return error;
        }
        return 'admitted';
    };
    const shape = (answer: any) => (answer === 'admitted' ? answer : {
        code: answer?.code,
        status: answer?.status,
        reason: answer?.refusal?.reason,
        candidates: answer?.refusal?.candidates,
        callerPackageId: answer?.refusal?.callerPackageId,
        marked: answer?.[MARK] === true,
    });

    it('a package-less fr-FR row beside a stamped en-US row: naming no member is refused 409 naming the package, as naming en-US is', () => {
        const host = hydrated(['fr-FR']);
        const none = answerOf(host);
        // FROM: 'admitted' (the raw selector found the fr-FR row), and the read served the package's en-US row.
        expect(shape(none)).toEqual({
            code: 'RESOURCE_CONFLICT',
            status: 409,
            reason: 'not-held-by-qualifier',
            candidates: [{ kind: 'package', packageId: STAMPED }],
            callerPackageId: null,
            marked: true,
        });
        expect(shape(none)).toEqual(shape(answerOf(host, 'en-US')));
    });

    it('CONTROL — the fr-FR member is the environment\'s own, admitted; so is every member the environment holds', () => {
        expect(answerOf(hydrated(['fr-FR']), 'fr-FR')).toBe('admitted');
        const both = hydrated(['en-US', 'fr-FR']);
        expect([answerOf(both), answerOf(both, 'en-US'), answerOf(both, 'fr-FR')]).toEqual(['admitted', 'admitted', 'admitted']);
    });

    it('CONTROL — a type with no members asks as before: naming no member is the bare name', () => {
        const host = hydrated(['dash']);
        expect(() => admitEnvironmentQualifier(host, { type: 'dashboard', name: 'dash' })).not.toThrow();
    });
});
