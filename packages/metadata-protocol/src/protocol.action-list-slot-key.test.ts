// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33904, ADR-0150 D4] The merged action list slots an action at D4's key
 * `(package, objectName, name)` where a PACKAGE's contribution of the name
 * binds the object (object-less being a key of its own), and by name
 * elsewhere, as before.
 *
 * Each cell names its FROM (the list slotted every action by name) and its TO.
 * A package-less row on a package's object is that package's customization
 * and shares its slot; a package-less row on no package's object is the
 * environment's own item and is listed beside the packages', as is a platform
 * action (no package) at a key no package's action binds. Package-less
 * contributions with no package holding the name keep one slot, which the
 * action route reads as the platform item's key
 * (runtime `action-package-addressing.test.ts`).
 *
 * The read and delete halves, through the protocol, are pinned in
 * `protocol.packageless-save-address.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { mergePackageAwareOverlay } from './protocol-overlay-merge.js';

const NAME = 'approve';
const action = (label: string, objectName?: string, packageId?: string) => ({
    name: NAME, label, type: 'url', target: `https://example.invalid/${label}`,
    ...(objectName ? { objectName } : {}),
    ...(packageId ? { _packageId: packageId } : {}),
});
const row = (data: object, packageId?: string, standIn = false) => ({
    data, packageId, stored: { type: 'action', name: NAME }, ...(standIn ? { standIn: true } : {}),
});
/** `[label, objectName, package]` of each listed item, in list order. */
const listed = (out: unknown[]) => (out as any[]).map((i) => [i.label, i.objectName ?? null, i._packageId ?? null]);

describe('[#33904] the list slots an action at its key where a package binds the object', () => {
    it('two packages on two objects, a package-less row on one of them: the row is that package\'s customization, and the other package\'s own item is listed (BASE: the row under both packages, P2\'s item dropped)', () => {
        const out = mergePackageAwareOverlay('action', [action('p1', 'account', 'P1'), action('p2', 'contact', 'P2')], [row(action('env', 'account'))]);
        expect(listed(out)).toEqual([['env', 'account', 'P1'], ['p2', 'contact', 'P2']]);
    });

    it('a list scoped to a code package P on `account`, the environment\'s row on `contact` passed as a stand-in: P\'s slot is P\'s own item, and the stand-in seats none (BASE: P\'s slot served the environment\'s body)', () => {
        const unseated = new WeakSet<object>();
        const out = mergePackageAwareOverlay('action', [action('p', 'account', 'P')], [row(action('env', 'contact'), undefined, true)], undefined, unseated);
        expect(listed(out)[0]).toEqual(['p', 'account', 'P']);
        // The stand-in reaches a slot of its own: emitted and recorded, so the
        // caller drops it once the last layer has merged.
        expect((out as any[]).slice(1).every((item) => unseated.has(item))).toBe(true);
    });

    it('a package\'s OBJECT-LESS action stored, the environment\'s row on `contact`: both listed (BASE: P\'s item only)', () => {
        const out = mergePackageAwareOverlay('action', [], [row(action('p'), 'P'), row(action('env', 'contact'))]);
        expect(listed(out)).toEqual([['p', null, 'P'], ['env', 'contact', null]]);
    });

    it('a code package\'s OBJECT-LESS action, the environment\'s row on `contact`: both listed (BASE: the environment\'s body under P\'s name)', () => {
        const out = mergePackageAwareOverlay('action', [action('p', undefined, 'P')], [row(action('env', 'contact'))]);
        expect(listed(out)).toEqual([['p', null, 'P'], ['env', 'contact', null]]);
    });

    it('a package on `account`, the environment\'s OBJECT-LESS row: both listed (BASE: P\'s item only)', () => {
        const out = mergePackageAwareOverlay('action', [], [row(action('p', 'account'), 'P'), row(action('env'))]);
        expect(listed(out)).toEqual([['p', 'account', 'P'], ['env', null, null]]);
    });

    it('a platform action (no package) on `lead`, a code package\'s OBJECT-LESS action: both listed (BASE, on `main` and the first list fix: P\'s item only)', () => {
        const out = mergePackageAwareOverlay('action', [action('platform', 'lead'), action('p', undefined, 'P')], []);
        expect(listed(out)).toEqual([['platform', 'lead', null], ['p', null, 'P']]);
    });

    it('a platform action on `lead`, a code package on `account`: both listed (BASE: P\'s item only)', () => {
        const out = mergePackageAwareOverlay('action', [action('platform', 'lead'), action('p', 'account', 'P')], []);
        expect(listed(out)).toEqual([['platform', 'lead', null], ['p', 'account', 'P']]);
    });

    it('an OBJECT-LESS platform action, a code package on `account`: both listed (BASE: P\'s item only)', () => {
        const out = mergePackageAwareOverlay('action', [action('platform'), action('p', 'account', 'P')], []);
        expect(listed(out)).toEqual([['platform', null, null], ['p', 'account', 'P']]);
    });

    describe('CONTROLs (unchanged)', () => {
        it('a platform action on the object a package binds shares its slot', () => {
            const out = mergePackageAwareOverlay('action', [action('platform', 'lead'), action('p', 'lead', 'P')], []);
            expect(listed(out)).toEqual([['p', 'lead', 'P']]);
        });

        it('a package-less row on the object a package binds is its customization', () => {
            const out = mergePackageAwareOverlay('action', [action('p', 'account', 'P')], [row(action('env', 'account'))]);
            expect(listed(out)).toEqual([['env', 'account', 'P']]);
        });

        it('a package-less OBJECT-LESS row beside a package\'s object-less action is its customization', () => {
            const out = mergePackageAwareOverlay('action', [action('p', undefined, 'P')], [row(action('env'))]);
            expect(listed(out)).toEqual([['env', null, 'P']]);
        });

        it('no package holds the name: a platform item on `lead` and the environment\'s object-less row stay one slot', () => {
            const out = mergePackageAwareOverlay('action', [action('platform', 'lead')], [row(action('env'))]);
            expect(listed(out)).toEqual([['env', null, null]]);
        });

        it('another type is slotted by name alone', () => {
            const out = mergePackageAwareOverlay('flow', [{ name: NAME, label: 'p', objectName: 'account', _packageId: 'P' }], [row({ name: NAME, label: 'env', objectName: 'contact' })]);
            expect(listed(out)).toEqual([['env', 'contact', 'P']]);
        });
    });
});
