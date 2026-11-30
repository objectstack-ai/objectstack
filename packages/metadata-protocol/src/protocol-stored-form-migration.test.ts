// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D7, card ⑤a] The stored-form ceremony's planner, pure over its
 * input: each outcome and each hold cause on its own seed fixture. The rows
 * are built as the `form` read builds them (`storedViewRowHoldings`, the one
 * naming of a stored row's forms), so the planner reads the order the read
 * serves. The census over a live protocol is pinned in
 * `packages/objectql/src/protocol-stored-form-migration.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { installedManifestsOf } from '@objectstack/metadata-core';
import { expandViewContainer } from '@objectstack/spec';
import { deriveViewContainerObject } from '@objectstack/spec';
import { storedViewRowHoldings, type StoredFormPlace } from './protocol-form-reads.js';
import {
    INTERNAL_AHEAD_OF_LINKED_ROW,
    planStoredForms,
    storedFormPairFix,
    type PairFixReading,
    type ShippedForm,
    type StoredFormAddress,
    type StoredFormAddressPlan,
    type StoredFormCensus,
    type StoredFormPlanInput,
} from './protocol-stored-form-migration.js';

const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const WORKSPACE = 'com.acme.workspace';
const OTHER = 'com.acme.other';
const OBJECT = 'crm_lead';
const NAME = `${OBJECT}.intake`;
const SLUG = 'lead-intake';

const NOTHING_INSTALLED = installedManifestsOf(undefined);

const expandHost = {
    expandStoredViewContainers: (_type: string, entries: readonly { data: unknown; packageId: string | undefined }[]) =>
        entries.flatMap((container) => {
            const object = deriveViewContainerObject(container.data) ?? '';
            return expandViewContainer(object, container.data).map((item) => ({ item: item as unknown as Record<string, unknown>, container }));
        }),
} as never;

function sharing(enabled: boolean | null): Record<string, unknown> {
    return enabled === null ? {} : { sharing: { publicLink: `/forms/${SLUG}`, enabled, allowAnonymous: true } };
}

/** A stored `viewKind: 'form'` row. */
function viewFormRow(packageId: string | undefined, opts: { enabled?: boolean | null; overrides?: string; isDefault?: boolean; name?: string } = {}): StoredFormPlace {
    const name = opts.name ?? NAME;
    const data = {
        name,
        object: OBJECT,
        viewKind: 'form',
        ...(opts.isDefault ? { isDefault: true } : {}),
        ...(opts.overrides ? { overrides: { package: opts.overrides, basedOn: '1.0.0' } } : {}),
        config: { object: OBJECT, sections: [{ fields: ['name'] }], ...sharing(opts.enabled ?? null) },
    };
    const entry = { name, data, packageId, organizationId: null, type: 'view' };
    return { type: 'view', packageId, entry, grain: 'item', holds: storedViewRowHoldings(expandHost, entry) };
}

/** A stored list `view` row at the name. */
function listRow(packageId: string | undefined, name = NAME): StoredFormPlace {
    const data = { name, object: OBJECT, viewKind: 'list', columns: ['name'] };
    const entry = { name, data, packageId, organizationId: null, type: 'view' };
    return { type: 'view', packageId, entry, grain: 'item', holds: storedViewRowHoldings(expandHost, entry) };
}

/** A stored container whose default `form` expands to `OBJECT.form`. */
function containerRow(packageId: string | undefined, enabled: boolean | null): StoredFormPlace {
    const data = { object: OBJECT, list: { columns: ['name'] }, form: { sections: [{ fields: ['name'] }], ...sharing(enabled) } };
    const entry = { name: `${OBJECT}`, data, packageId, organizationId: null, type: 'view' };
    return { type: 'view', packageId, entry, grain: 'expansion', holds: storedViewRowHoldings(expandHost, entry) };
}

/** A stored `form` row: a pair's declared override when `overrides` names a base. */
function formRow(packageId: string | undefined, opts: { enabled?: boolean | null; overrides?: string } = {}): StoredFormPlace {
    const data = {
        name: NAME,
        object: OBJECT,
        ...(opts.overrides ? { overrides: { package: opts.overrides, basedOn: '1.0.0' } } : {}),
        ...sharing(opts.enabled ?? null),
    };
    const entry = { name: NAME, data, packageId, organizationId: null, type: 'form' };
    return { type: 'form', packageId, entry, grain: 'item', holds: new Map([[NAME, { kind: 'form', item: data }]]) };
}

const PAIR_OK: PairFixReading = { ok: true, pair: PAIR, basedOn: '1.0.0' };

function input(places: StoredFormPlace[], over: Partial<StoredFormPlanInput> & { ships?: Record<string, ShippedForm[]> } = {}): StoredFormPlanInput {
    const ships = over.ships ?? { [NAME]: [{ packageId: BASE, writable: false, form: { name: NAME, object: OBJECT, ...sharing(true) } }] };
    return {
        places,
        installed: NOTHING_INSTALLED,
        shippedForms: (name) => ships[name] ?? [],
        // Every shipped form here is in the old shape, a `view`, unless a test says otherwise.
        shipsView: (name) => (ships[name] ?? []).map((s) => s.packageId),
        isWritable: (pkg) => pkg === WORKSPACE || pkg === PAIR,
        actionTargets: new Set(),
        pairFix: () => PAIR_OK,
        sealedFormShippers: () => [],
        servedToday: () => true,
        objectHasFieldGroups: () => true,
        unreadable: [],
        ...over,
    };
}

/** A plan's destination, where its outcome names one (a kept or moved form). */
const destinationOf = (plan: StoredFormAddressPlan): unknown => ('destination' in plan ? plan.destination : undefined);

const unlinkedBase = { [NAME]: [{ packageId: BASE, writable: false, form: { name: NAME, object: OBJECT } }] };
const unlinkedContainerBase = { [`${OBJECT}.form`]: [{ packageId: BASE, writable: false, form: { name: `${OBJECT}.form`, object: OBJECT } }] };

describe('[ADR-0159 D7] planStoredForms — one outcome per form and address', () => {
    it('move: a package-less old-shape row over a read-only base moves to the pair as a declared override (D7-a, D7-b)', () => {
        const census = planStoredForms(input([viewFormRow(undefined, { enabled: true })]));
        expect(census.forms).toHaveLength(1);
        const [plan] = census.forms;
        expect(plan).toMatchObject({
            form: NAME,
            address: { kind: 'base', packageId: BASE },
            outcome: 'move',
            destination: { kind: 'pair_override', base: BASE, pair: PAIR, basedOn: '1.0.0' },
            served: { type: 'view', holds: 'form', link: SLUG },
            newlyClosed: false,
        });
        expect(census.precheck).toMatchObject({ canSwitch: true, holds: [] });
    });

    it('move: a row bound to the read-only base takes the same destination; a link-less body over a linked base is never internal (D7-b)', () => {
        const census = planStoredForms(input([viewFormRow(BASE, { enabled: null, isDefault: true })]));
        expect(census.forms[0]).toMatchObject({ outcome: 'move', destination: { kind: 'pair_override', pair: PAIR } });
    });

    it('move: at a writable package the destination is that package\'s own form row', () => {
        const ships = { [NAME]: [{ packageId: WORKSPACE, writable: true, form: undefined }] };
        const census = planStoredForms(input([viewFormRow(WORKSPACE, { enabled: true })], { ships }));
        expect(census.forms[0]).toMatchObject({ address: { kind: 'package', packageId: WORKSPACE }, outcome: 'move', destination: { kind: 'package_form', packageId: WORKSPACE } });
    });

    it('move: a form no package ships is the environment\'s own: a package-less form row', () => {
        const census = planStoredForms(input([viewFormRow(undefined, { enabled: true })], { ships: {} }));
        expect(census.forms[0]).toMatchObject({ address: { kind: 'environment' }, outcome: 'move', destination: { kind: 'environment_form' } });
    });

    it('keep: a declared `form` override already in the pair is kept, and an old-shape row behind it folds into it', () => {
        const census = planStoredForms(input([formRow(PAIR, { enabled: true, overrides: BASE }), viewFormRow(undefined, { enabled: true })]));
        expect(census.forms[0]).toMatchObject({ outcome: 'keep', served: { type: 'form', overrideOf: BASE }, behind: [{ type: 'view' }] });
    });

    it('keep: a stored override in the pair stays kept when the pair door refuses an ensure now (nothing to create)', () => {
        const census = planStoredForms(input([formRow(PAIR, { enabled: true, overrides: BASE })], {
            pairFix: () => ({ ok: false, cause: 'administrator', refusal: 'refused' }),
        }));
        expect(census.forms[0]).toMatchObject({ outcome: 'keep' });
        expect(census.precheck.canSwitch).toBe(true);
    });

    it('remove: an internal record form (record-form slot, no link, no action target, over an unlinked base) will be removed, and is not counted', () => {
        const census = planStoredForms(input([containerRow(undefined, null)], { ships: unlinkedContainerBase, objectHasFieldGroups: () => false }));
        expect(census.forms[0]).toMatchObject({ form: `${OBJECT}.form`, outcome: 'remove', object: OBJECT, objectHasFieldGroups: false });
        expect(census.precheck).toMatchObject({ canSwitch: true, holds: [] });
    });

    it('not internal: an action that opens the form keeps it (it moves)', () => {
        const census = planStoredForms(input([containerRow(undefined, null)], { ships: unlinkedContainerBase, actionTargets: new Set([`${OBJECT}.form`]) }));
        expect(census.forms[0]).toMatchObject({ outcome: 'move' });
    });

    it('not internal: a switched-off link is still a link (D7-a)', () => {
        const census = planStoredForms(input([viewFormRow(undefined, { enabled: false, isDefault: true })], { ships: unlinkedBase }));
        expect(census.forms[0]).toMatchObject({ outcome: 'move', served: { withdraws: SLUG } });
    });

    it('not internal: a named form outside the record-form slots moves', () => {
        const census = planStoredForms(input([viewFormRow(undefined, { enabled: null })], { ships: unlinkedBase }));
        expect(census.forms[0]).toMatchObject({ outcome: 'move' });
    });

    it('left in place: a list served at the name ahead of a form row moves no row of it, and holds nothing (D7-d)', () => {
        const census = planStoredForms(input([listRow(BASE), viewFormRow(undefined, { enabled: true })]));
        expect(census.forms[0]).toMatchObject({ outcome: 'left_in_place', reason: 'served_no_form', served: { holds: 'list' }, behind: [{ holds: 'form' }] });
        expect(census.precheck.canSwitch).toBe(true);
    });

    it('left in place: a writable package\'s own list ahead of a package-less form row (D7-d, by name)', () => {
        const ships = { [NAME]: [{ packageId: WORKSPACE, writable: true, form: undefined }] };
        const census = planStoredForms(input([listRow(WORKSPACE), viewFormRow(undefined, { enabled: true })], { ships }));
        expect(census.forms[0]).toMatchObject({ address: { kind: 'package', packageId: WORKSPACE }, outcome: 'left_in_place', reason: 'served_no_form' });
    });

    it(`left in place (option D, ${INTERNAL_AHEAD_OF_LINKED_ROW.reason}): a served internal row ahead of a linked row moves neither, removes nothing, and is not counted`, () => {
        const ships = { [NAME]: [{ packageId: WORKSPACE, writable: true, form: undefined }] };
        const census = planStoredForms(input([viewFormRow(WORKSPACE, { enabled: null, isDefault: true }), viewFormRow(undefined, { enabled: true })], { ships }));
        expect(census.forms[0]).toMatchObject({
            outcome: INTERNAL_AHEAD_OF_LINKED_ROW.outcome,
            reason: INTERNAL_AHEAD_OF_LINKED_ROW.reason,
            served: { packageId: WORKSPACE },
            behind: [{ link: SLUG }],
        });
        expect(census.precheck).toMatchObject({ canSwitch: true, holds: [] });
        expect(census.forms.some((f) => f.outcome === 'remove')).toBe(false);
    });

    it(`left in place (${INTERNAL_AHEAD_OF_LINKED_ROW.reason}, the twin): the row behind keeps its link with the switch off — both rows stay`, () => {
        const ships = { [NAME]: [{ packageId: WORKSPACE, writable: true, form: undefined }] };
        const census = planStoredForms(input([viewFormRow(WORKSPACE, { enabled: null, isDefault: true }), viewFormRow(undefined, { enabled: false })], { ships }));
        expect(census.forms[0]).toMatchObject({
            outcome: 'left_in_place',
            reason: 'internal_ahead_of_linked_row',
            behind: [{ link: SLUG, withdraws: SLUG }],
        });
        expect(census.precheck).toMatchObject({ canSwitch: true, holds: [] });
    });

    it('fold: a withdrawal the base\'s layer reads today is carried and closes nothing newly', () => {
        const census = planStoredForms(input([formRow(PAIR, { enabled: true, overrides: BASE }), viewFormRow(undefined, { enabled: false })]));
        expect(census.forms[0]).toMatchObject({ outcome: 'keep', carries: { slug: SLUG, from: { type: 'view' } }, newlyClosed: false });
    });

    it('fold: a withdrawal no layer reads today (behind the row bound to the base) is carried and named newly closed', () => {
        const census = planStoredForms(input([
            formRow(PAIR, { enabled: true, overrides: BASE }),
            viewFormRow(BASE, { enabled: true }),
            viewFormRow(undefined, { enabled: false }),
        ]));
        expect(census.forms[0]).toMatchObject({ outcome: 'keep', carries: { slug: SLUG, from: { withdraws: SLUG } }, newlyClosed: true });
        expect(census.forms[0]).toHaveProperty('carries.from', expect.not.objectContaining({ packageId: expect.anything() }));
        expect(census.forms[0]!.behind.map((r) => r.packageId)).toEqual([BASE, undefined]);
    });

    it('fold: the address a carried withdrawal closes is the kept body\'s own slug, not the folded row\'s', () => {
        const kept = viewFormRow(BASE, { enabled: true });
        (kept.holds.get(NAME) as { item: Record<string, unknown> }).item.sharing = { publicLink: '/forms/lead-intake-v2', enabled: true, allowAnonymous: true };
        const census = planStoredForms(input([kept, viewFormRow(undefined, { enabled: false })]));
        expect(census.forms[0]).toMatchObject({ outcome: 'move', carries: { slug: 'lead-intake-v2', from: { withdraws: SLUG } } });
    });

    it('fold: the body kept is the served one — a bound row ahead of a package-less row (D7-d)', () => {
        const census = planStoredForms(input([viewFormRow(undefined, { enabled: true }), viewFormRow(BASE, { enabled: null })]));
        expect(census.forms[0]).toMatchObject({ outcome: 'move', served: { packageId: BASE }, behind: [{ link: SLUG }] });
        expect(census.forms[0]!.behind[0]).not.toHaveProperty('packageId');
        expect(census.forms[0]).not.toHaveProperty('carries');
    });

    it.each([
        ['administrator', 'the namespace is owned by another package'],
        ['app_author', 'the App declares no namespace'],
        ['kernel', 'a kernel package'],
    ] as const)('hold (%s): the pair cannot be ensured, the row holds the upgrade with the door\'s refusal and its action (D7-c)', (cause, refusal) => {
        const census = planStoredForms(input([viewFormRow(undefined, { enabled: true })], {
            pairFix: () => ({ ok: false, cause, refusal, app: BASE }),
        }));
        expect(census.forms[0]).toMatchObject({ outcome: 'hold', cause, refusal });
        expect(census.precheck.canSwitch).toBe(false);
        expect(census.precheck.holds).toEqual([expect.objectContaining({ base: BASE, cause, refusal, row: expect.objectContaining({ form: NAME }) })]);
        expect(census.precheck.holds[0]!.action.length).toBeGreaterThan(0);
    });

    it('hold (administrator, the earlier per-package pair, ruling 7250982640): the action says no command on this release clears it', () => {
        const census = planStoredForms(input([viewFormRow(undefined, { enabled: true })], {
            pairFix: () => ({ ok: false, cause: 'administrator', refusal: 'held by the earlier pair', app: BASE, earlierPair: true }),
        }));
        expect(census.precheck.holds[0]).toMatchObject({ cause: 'administrator' });
        expect(census.precheck.holds[0]!.action).toContain('no command on this release does that');
        expect(census.precheck.holds[0]!.action).not.toContain('Remove the cause');
    });

    it('hold (unreadable): a body the projection cannot read holds the upgrade wherever it stands (D7-c, rule 7)', () => {
        const census = planStoredForms(input([], {
            unreadable: [{ type: 'view', name: `${OBJECT}.broken`, reason: 'a `viewKind: \'form\'` item carries no `config` object', links: [SLUG] }],
        }));
        expect(census.precheck.canSwitch).toBe(false);
        expect(census.unreadable).toEqual([expect.objectContaining({ cause: 'unreadable', row: expect.objectContaining({ name: `${OBJECT}.broken` }) })]);
        expect(census.unreadable[0]!.refusal).toContain(`/forms/${SLUG}`);
        expect(census.unreadable[0]!.refusal).toContain('as they do today');
        expect(census.unreadable[0]!.refusal).not.toContain('are closed');
    });

    it('move (ruling 7250977204): a row bound to a read-only package that ships no form of the name moves into that package\'s pair as the pair\'s own form, declaring no override', () => {
        const census = planStoredForms(input([viewFormRow(OTHER, { enabled: true })], { pairFix: (base) => ({ ok: true, pair: `${base}.custom`, basedOn: '2.0.0' }) }));
        expect(census.forms).toEqual([expect.objectContaining({
            address: { kind: 'base', packageId: OTHER },
            outcome: 'move',
            destination: { kind: 'pair_form', base: OTHER, pair: `${OTHER}.custom` },
            served: expect.objectContaining({ packageId: OTHER, form: NAME }),
        })]);
        expect(census.precheck.canSwitch).toBe(true);
    });

    it('move (ruling 7250977204): the ensure-door hold applies when that package\'s pair cannot be ensured', () => {
        const census = planStoredForms(input([viewFormRow(OTHER, { enabled: true })], {
            pairFix: () => ({ ok: false, cause: 'administrator', refusal: 'refused' }),
        }));
        expect(census.forms[0]).toMatchObject({ outcome: 'hold', cause: 'administrator', address: { kind: 'base', packageId: OTHER } });
        expect(census.precheck.canSwitch).toBe(false);
    });

    it('a form no door serves today is left in place by the upgrade: a row bound to a read-only package that ships no form of the name, where the read serves no form of the name at that package, moves nothing and holds nothing (ablate: the census read of the form served today)', () => {
        const census = planStoredForms(input([viewFormRow(OTHER, { enabled: true })], {
            pairFix: (base) => ({ ok: true, pair: `${base}.custom`, basedOn: '2.0.0' }),
            servedToday: (name, packageId) => !(name === NAME && packageId === OTHER),
        }));
        expect(census.forms.map((f) => [f.address, f.outcome, 'reason' in f ? f.reason : undefined])).toEqual([
            [{ kind: 'base', packageId: OTHER }, 'left_in_place', 'served_by_no_door'],
        ]);
        expect(census.precheck).toMatchObject({ canSwitch: true, holds: [] });
    });

    for (const [hold, opts] of [
        ['the pair door refuses the pair (D7-c)', { pairFix: () => ({ ok: false, cause: 'administrator', refusal: 'refused' }) }],
        ['the store seals the destination', { pairFix: (base: string) => ({ ok: true, pair: `${base}.custom`, basedOn: '2.0.0' }), sealedFormShippers: (name: string) => (name === NAME ? ['com.acme.shipper'] : []) }],
    ] as const) {
        it(`a form no door serves today is left in place before a hold its move would take: ${hold}, and nothing holds the upgrade (ablate: read the form served today before those holds)`, () => {
            const census = planStoredForms(input([viewFormRow(OTHER, { enabled: true })], {
                ...(opts as Partial<StoredFormPlanInput>),
                servedToday: (name, packageId) => !(name === NAME && packageId === OTHER),
            }));
            expect(census.forms.map((f) => [f.address, f.outcome, 'reason' in f ? f.reason : undefined])).toEqual([
                [{ kind: 'base', packageId: OTHER }, 'left_in_place', 'served_by_no_door'],
            ]);
            expect(census.precheck).toMatchObject({ canSwitch: true, holds: [] });
        });
    }

    describe('③ a pair held as booted code: the pair\'s own item is read by what its package is, not by the address kind', () => {
        const booted = { ships: {}, isWritable: (pkg: string) => pkg === WORKSPACE };
        it('its old-shape row moves into the pair\'s own `form` row, and the pair door is not asked for a pair of the pair (ablate: read the pair from the address kind)', () => {
            const asked: string[] = [];
            const census = planStoredForms(input([viewFormRow(PAIR, { enabled: true })], {
                ...booted,
                pairFix: (base) => { asked.push(base); return { ok: false, cause: 'app_author', refusal: 'a pair has no pair of its own' }; },
            }));
            expect(census.forms.map((f) => [f.address, f.outcome, destinationOf(f)])).toEqual([
                [{ kind: 'base', packageId: PAIR }, 'move', { kind: 'pair_form', base: BASE, pair: PAIR }],
            ]);
            expect(asked).toEqual([]);
            expect(census.precheck).toMatchObject({ canSwitch: true, holds: [] });
        });
        it('its stored `form` row is kept where it stands', () => {
            const census = planStoredForms(input([formRow(PAIR, { enabled: true })], booted));
            expect(census.forms.map((f) => [f.address, f.outcome, destinationOf(f)])).toEqual([
                [{ kind: 'base', packageId: PAIR }, 'keep', { kind: 'pair_form', base: BASE, pair: PAIR }],
            ]);
        });
        describe('where the pair\'s code ships the name itself (an old-shape form among its items), its own row takes the same destination (ablate: the pair read from the address kind where the pair ships the name)', () => {
            // The ensure door refuses a pair of a pair, as `storedFormPairFix` does.
            const refuses = (): ReturnType<StoredFormPlanInput['pairFix']> => ({ ok: false, cause: 'app_author', refusal: 'a pair has no pair of its own' });
            const ownShips = { ...booted, pairFix: refuses, ships: { [NAME]: [{ packageId: PAIR, writable: false, form: { name: NAME, object: OBJECT, ...sharing(true) } }] } };
            it('its old-shape row moves into the pair\'s own `form` row, and the pair door is not asked for a pair of the pair', () => {
                const asked: string[] = [];
                const census = planStoredForms(input([viewFormRow(PAIR, { enabled: true })], {
                    ...ownShips,
                    pairFix: (base) => { asked.push(base); return refuses(); },
                }));
                expect(census.forms.map((f) => [f.address, f.outcome, destinationOf(f)])).toEqual([
                    [{ kind: 'base', packageId: PAIR }, 'move', { kind: 'pair_form', base: BASE, pair: PAIR }],
                ]);
                expect(asked).toEqual([]);
                expect(census.precheck).toMatchObject({ canSwitch: true, holds: [] });
            });
            it('its stored `form` row is kept where it stands', () => {
                const census = planStoredForms(input([formRow(PAIR, { enabled: true })], ownShips));
                expect(census.forms.map((f) => [f.address, f.outcome, destinationOf(f)])).toEqual([
                    [{ kind: 'base', packageId: PAIR }, 'keep', { kind: 'pair_form', base: BASE, pair: PAIR }],
                ]);
            });
            it('where the pair ships the name as a sealed `form` item, the hold is the store\'s seal, naming the pair, not the pair door\'s refusal', () => {
                const census = planStoredForms(input([viewFormRow(PAIR, { enabled: true })], { ...ownShips, sealedFormShippers: (name) => (name === NAME ? [PAIR] : []) }));
                expect(census.forms.map((f) => [f.address, f.outcome])).toEqual([[{ kind: 'base', packageId: PAIR }, 'hold']]);
                expect(census.precheck.holds[0]!.refusal).toContain('sealed');
                expect(census.precheck.holds[0]!.refusal).toContain(`'${PAIR}'`);
            });
        });
        it('CONTROL: a read-only package that is no pair still moves into its own pair, which the pair door names', () => {
            const census = planStoredForms(input([viewFormRow(OTHER, { enabled: true })], {
                ...booted,
                pairFix: (base) => ({ ok: true, pair: `${base}.custom`, basedOn: '2.0.0' }),
            }));
            expect(census.forms.map((f) => [f.outcome, destinationOf(f)])).toEqual([['move', { kind: 'pair_form', base: OTHER, pair: `${OTHER}.custom` }]]);
        });
    });

    describe('a form no door serves today is left in place by the upgrade, whatever package its row is bound to (ablate: the census read of the form served today, at the address each plan is made at)', () => {
        const unservedAt = (at: string | undefined) => (name: string, packageId: string | undefined) => !(name === NAME && packageId === at);
        const shapes: readonly [string, StoredFormPlace, Parameters<typeof input>[1] & {}, StoredFormAddress][] = [
            ['a row bound to a writable package', viewFormRow(WORKSPACE, { enabled: true }), { ships: { [NAME]: [{ packageId: WORKSPACE, writable: true, form: undefined }] } }, { kind: 'package', packageId: WORKSPACE }],
            ['the pair\'s own item', viewFormRow(PAIR, { enabled: true }), { ships: {} }, { kind: 'package', packageId: PAIR }],
            ['the pair\'s declared override of a base that ships none', viewFormRow(PAIR, { enabled: true, overrides: BASE }), { ships: {} }, { kind: 'package', packageId: PAIR }],
            ['a package-less row', viewFormRow(undefined, { enabled: true }), { ships: {} }, { kind: 'environment' }],
        ];
        for (const [shape, row, opts, address] of shapes) {
            const at = address.kind === 'environment' ? undefined : address.packageId;
            it(`${shape}: no row moves, nothing holds`, () => {
                const census = planStoredForms(input([row], { ...opts, servedToday: unservedAt(at) }));
                expect(census.forms.map((f) => [f.address, f.outcome, 'reason' in f ? f.reason : undefined])).toEqual([[address, 'left_in_place', 'served_by_no_door']]);
                expect(census.precheck).toMatchObject({ canSwitch: true, holds: [] });
            });
            it(`CONTROL: ${shape}, where the read serves it today, moves`, () => {
                const census = planStoredForms(input([row], opts));
                expect(census.forms.map((f) => [f.address, f.outcome])).toEqual([[address, 'move']]);
            });
        }
    });

    describe('the store\'s seal (ADR-0131 D6): the census reads a destination the way the run\'s write meets it', () => {
        const SHIPPER = 'com.example.shipper';
        const sealedBy = (name: string): readonly string[] => (name === NAME ? [SHIPPER] : []);

        it('the pair\'s own item, where another package ships the name as a `form` item: the row holds the upgrade, naming that package, and nothing moves', () => {
            const census = planStoredForms(input([viewFormRow(OTHER, { enabled: true })], {
                pairFix: (base) => ({ ok: true, pair: `${base}.custom`, basedOn: '2.0.0' }),
                sealedFormShippers: sealedBy,
            }));
            expect(census.forms.map((f) => [f.address, f.outcome])).toEqual([[{ kind: 'base', packageId: OTHER }, 'hold']]);
            expect(census.forms[0]).toMatchObject({ cause: 'app_author' });
            expect(census.precheck).toMatchObject({ canSwitch: false, holds: [{ row: { packageId: OTHER, name: NAME }, cause: 'app_author' }] });
            expect(census.precheck.holds[0]!.refusal).toContain(`'${SHIPPER}'`);
            expect(census.precheck.holds[0]!.refusal).toContain('sealed');
            expect(census.precheck.holds[0]!.action).toContain(`'${SHIPPER}'`);
        });

        it('a kept `form` row the run writes, because it carries a withdrawal folded into it, reads the seal too: it holds the upgrade, naming that package, and nothing is written', () => {
            const ships = { [NAME]: [{ packageId: WORKSPACE, writable: true, form: undefined }] };
            const rows = [formRow(WORKSPACE, { enabled: true }), viewFormRow(undefined, { enabled: false })];
            const census = planStoredForms(input(rows, { ships, sealedFormShippers: sealedBy }));
            expect(census.forms.map((f) => [f.address, f.outcome, 'cause' in f ? f.cause : undefined])).toEqual([[{ kind: 'package', packageId: WORKSPACE }, 'hold', 'app_author']]);
            expect(census.precheck).toMatchObject({ canSwitch: false, holds: [{ row: { packageId: WORKSPACE, name: NAME }, cause: 'app_author' }] });
            expect(census.precheck.holds[0]!.refusal).toContain(`'${SHIPPER}'`);
            expect(census.precheck.holds[0]!.refusal).toContain('carry a withdrawal');
        });

        it('CONTROL: the same kept row where no package ships a `form` item of the name is kept and carries the withdrawal', () => {
            const ships = { [NAME]: [{ packageId: WORKSPACE, writable: true, form: undefined }] };
            const rows = [formRow(WORKSPACE, { enabled: true }), viewFormRow(undefined, { enabled: false })];
            const census = planStoredForms(input(rows, { ships, sealedFormShippers: () => [] }));
            expect(census.forms.map((f) => [f.address, f.outcome])).toEqual([[{ kind: 'package', packageId: WORKSPACE }, 'keep']]);
            expect(census.forms[0]).toMatchObject({ carries: { slug: SLUG } });
        });

        it('CONTROL: a kept row that carries nothing is not written, so the seal does not hold it', () => {
            const ships = { [NAME]: [{ packageId: WORKSPACE, writable: true, form: undefined }] };
            const census = planStoredForms(input([formRow(WORKSPACE, { enabled: true })], { ships, sealedFormShippers: sealedBy }));
            expect(census.forms.map((f) => [f.outcome, 'carries' in f ? f.carries : undefined])).toEqual([['keep', undefined]]);
        });

        it('CONTROL: the same row where no package ships a `form` item of the name moves into the pair', () => {
            const census = planStoredForms(input([viewFormRow(OTHER, { enabled: true })], {
                pairFix: (base) => ({ ok: true, pair: `${base}.custom`, basedOn: '2.0.0' }),
                sealedFormShippers: () => [],
            }));
            expect(census.forms.map((f) => [f.outcome, destinationOf(f)])).toEqual([['move', { kind: 'pair_form', base: OTHER, pair: `${OTHER}.custom` }]]);
        });

        it('CONTROL: a declared override is written as the pair\'s own row and meets no seal, so the base shipping the name as a `form` item moves it', () => {
            const census = planStoredForms(input([viewFormRow(PAIR, { enabled: false, overrides: BASE })], {
                sealedFormShippers: (name) => (name === NAME ? [BASE] : []),
            }));
            expect(census.forms.map((f) => [f.outcome, (destinationOf(f) as { kind?: string } | undefined)?.kind])).toEqual([['move', 'pair_override']]);
            expect(census.precheck.canSwitch).toBe(true);
        });
    });

    it('move (ruling 7250977204): a pair\'s declared override of a base that ships no form of the name becomes the pair\'s own form — the door is not asked', () => {
        const census = planStoredForms(input([viewFormRow(PAIR, { enabled: true, overrides: BASE })], {
            ships: {},
            pairFix: () => ({ ok: false, cause: 'administrator', refusal: 'refused' }),
        }));
        expect(census.forms).toEqual([expect.objectContaining({
            address: { kind: 'package', packageId: PAIR },
            outcome: 'move',
            destination: { kind: 'pair_form', base: BASE, pair: PAIR },
        })]);
        expect(census.precheck.canSwitch).toBe(true);
    });

    it('M1 (ruling 7250977204): a package-less row behind such a row folds into it, and the name has no environment address', () => {
        const census = planStoredForms(input([viewFormRow(OTHER, { enabled: true }), viewFormRow(undefined, { enabled: false })], { ships: {} }));
        expect(census.forms.some((f) => f.address.kind === 'environment')).toBe(false);
        expect(census.forms).toEqual([expect.objectContaining({
            address: { kind: 'base', packageId: OTHER },
            outcome: 'move',
            behind: [expect.objectContaining({ withdraws: SLUG })],
            carries: expect.objectContaining({ slug: SLUG }),
        })]);
        expect(census.forms[0]!.behind[0]).not.toHaveProperty('packageId');
    });

    it.each([
        ['switches the form off', () => viewFormRow(PAIR, { enabled: false, overrides: BASE }), 'move'],
        ['carries no link', () => viewFormRow(PAIR, { enabled: null, overrides: BASE }), 'move'],
        ['is already a stored `form` row', () => formRow(PAIR, { enabled: false, overrides: BASE }), 'keep'],
    ] as const)('M3 (D7-d, ruling 7250977204): beside a row bound to a base that ships no form of the name, the pair\'s override is the served row at the base\'s address — it %s, the open bound row folds behind it, and nothing else moves', (_label, override, outcome) => {
        const census = planStoredForms(input([viewFormRow(BASE, { enabled: true }), override()], {
            ships: {},
            pairFix: () => ({ ok: false, cause: 'administrator', refusal: 'refused' }),
        }));
        // One plan, at the base's address: no second address moves the bound row on its own.
        expect(census.forms.map((f) => [f.address, f.outcome])).toEqual([[{ kind: 'base', packageId: BASE }, outcome]]);
        const [plan] = census.forms;
        expect(plan).toMatchObject({
            destination: { kind: 'pair_form', base: BASE, pair: PAIR },
            served: { packageId: PAIR, overrideOf: BASE },
            behind: [{ packageId: BASE, link: SLUG }],
            newlyClosed: false,
        });
        // The body the read does not serve today (the open bound row) lends the kept form nothing.
        expect(plan).not.toHaveProperty('carries');
        // The override already stands in its pair: the ensure door is not asked, so its refusal holds nothing.
        expect(census.precheck).toMatchObject({ canSwitch: true, holds: [] });
    });

    it('M3: a withdrawal in the bound row is read today by the base\'s own layer, so the kept override carries it and nothing closes newly', () => {
        const census = planStoredForms(input([viewFormRow(BASE, { enabled: false }), viewFormRow(PAIR, { enabled: true, overrides: BASE })], { ships: {} }));
        expect(census.forms).toEqual([expect.objectContaining({
            address: { kind: 'base', packageId: BASE },
            outcome: 'move',
            destination: { kind: 'pair_form', base: BASE, pair: PAIR },
            carries: expect.objectContaining({ slug: SLUG, from: expect.objectContaining({ packageId: BASE }) }),
            newlyClosed: false,
        })]);
    });

    it('M3: every override the served pair holds at the name is read at the base with it — its `view` row folds behind its `form` row, and is not planned apart at the pair\'s own address', () => {
        const census = planStoredForms(input([
            viewFormRow(BASE, { enabled: true }),
            viewFormRow(PAIR, { enabled: true, overrides: BASE }),
            formRow(PAIR, { enabled: false, overrides: BASE }),
        ], { ships: {} }));
        expect(census.forms.map((f) => [f.address, f.outcome, destinationOf(f), f.served.type, f.behind.map((r) => [r.type, r.packageId])])).toEqual([
            [{ kind: 'base', packageId: BASE }, 'keep', { kind: 'pair_form', base: BASE, pair: PAIR }, 'form', [['view', PAIR], ['view', BASE]]],
        ]);
    });

    describe('M3, where the App\'s pair is not the per-package pair an earlier version created', () => {
        const SUITE = 'com.acme.suite';
        const SUITE_PAIR = 'com.acme.suite.custom';
        // BASE is a member of the App SUITE, so its pair is the App's; PAIR, its own per-package pair, is still installed.
        const manifests: Record<string, { type?: string; dependencies?: Record<string, string> }> = {
            [SUITE]: { type: 'app' },
            [BASE]: { type: 'module', dependencies: { [SUITE]: '*' } },
            [PAIR]: {},
        };
        const over = {
            ships: {},
            installed: (id: string) => manifests[id],
            isWritable: (pkg: string) => pkg === PAIR || pkg === SUITE_PAIR,
            // The door would send a row bound to the base into the App's pair.
            pairFix: (): PairFixReading => ({ ok: true, pair: SUITE_PAIR, basedOn: '1.0.0' }),
        };

        it('an override in the earlier per-package pair is the served row at the base\'s address: the bound row folds behind it, and is not a second form of the App\'s pair', () => {
            const census = planStoredForms(input([viewFormRow(BASE, { enabled: true }), viewFormRow(PAIR, { enabled: false, overrides: BASE })], over));
            expect(census.forms).toEqual([expect.objectContaining({
                address: { kind: 'base', packageId: BASE },
                outcome: 'move',
                destination: { kind: 'pair_form', base: BASE, pair: PAIR },
                served: expect.objectContaining({ packageId: PAIR, overrideOf: BASE }),
                behind: [expect.objectContaining({ packageId: BASE })],
            })]);
        });

        it('only the override the order serves at the base is read there: the App\'s pair\'s, and the earlier pair\'s stays at its own address, where the read serves it', () => {
            const census = planStoredForms(input([
                viewFormRow(SUITE_PAIR, { enabled: false, overrides: BASE }),
                viewFormRow(PAIR, { enabled: true, overrides: BASE }),
                viewFormRow(BASE, { enabled: true }),
            ], over));
            expect(census.forms.map((f) => [f.address, f.outcome, destinationOf(f), f.served.packageId, f.behind.map((r) => r.packageId)])).toEqual([
                [{ kind: 'base', packageId: BASE }, 'move', { kind: 'pair_form', base: BASE, pair: SUITE_PAIR }, SUITE_PAIR, [BASE]],
                [{ kind: 'package', packageId: PAIR }, 'move', { kind: 'pair_form', base: BASE, pair: PAIR }, PAIR, []],
            ]);
        });
    });

    it('S6: a row behind a removed form that is the served row at another address is not removed with it, and is not counted behind it', () => {
        const name = `${OBJECT}.form`;
        const ships = { [name]: [
            { packageId: BASE, writable: false, form: { name, object: OBJECT } },
            { packageId: OTHER, writable: false, form: { name, object: OBJECT, ...sharing(true) } },
        ] };
        const internal = (): StoredFormPlace => viewFormRow(BASE, { enabled: null, isDefault: true, name });
        const census = planStoredForms(input([internal(), viewFormRow(undefined, { enabled: null, name })], {
            ships,
            pairFix: (base) => ({ ok: true, pair: `${base}.custom`, basedOn: '1.0.0' }),
        }));
        expect(census.forms.map((f) => [f.address, f.outcome])).toEqual([
            [{ kind: 'base', packageId: BASE }, 'remove'],
            [{ kind: 'base', packageId: OTHER }, 'move'],
        ]);
        const [removal, move] = census.forms;
        // The package-less row stands over OTHER's linked form: it moves there, and no removal lists it.
        expect(removal).toMatchObject({ served: { packageId: BASE }, behind: [] });
        expect(removal).toHaveProperty('servedElsewhere', [expect.not.objectContaining({ packageId: expect.anything() })]);
        expect(removal!.alsoReadAt).toEqual([expect.objectContaining({ address: { kind: 'base', packageId: OTHER }, outcome: 'move', served: true })]);
        expect(move).toMatchObject({ destination: { kind: 'pair_override', base: OTHER, pair: `${OTHER}.custom` } });
        expect(move!.served).not.toHaveProperty('packageId');

        // The control: with no other address to serve it, the row behind goes with the removal.
        const alone = planStoredForms(input([internal(), viewFormRow(undefined, { enabled: null, name })], { ships: { [name]: [ships[name]![0]!] } }));
        expect(alone.forms).toEqual([expect.objectContaining({ outcome: 'remove', behind: [expect.objectContaining({ form: name })] })]);
        expect(alone.forms[0]).not.toHaveProperty('servedElsewhere');
    });

    it('remove (ruling 7250977204, ruling 3): an internal record form bound to a package that ships no form of the name is removed, and needs no destination', () => {
        const census = planStoredForms(input([viewFormRow(OTHER, { enabled: null, isDefault: true })], {
            ships: {},
            pairFix: () => ({ ok: false, cause: 'administrator', refusal: 'refused' }),
        }));
        expect(census.forms[0]).toMatchObject({ outcome: 'remove', address: { kind: 'base', packageId: OTHER } });
        expect(census.precheck.canSwitch).toBe(true);
    });

    it('drafts (ruling 7250982640): a move names the drafts of the row it moves, left behind', () => {
        const census = planStoredForms(input([viewFormRow(BASE, { enabled: true })], { drafts: [{ type: 'view', name: NAME, packageId: BASE }, { type: 'view', name: NAME }] }));
        expect(census.forms[0]).toMatchObject({ outcome: 'move', draftsLeftBehind: [{ type: 'view', name: NAME, packageId: BASE }] });
        expect(census.drafts).toHaveLength(2);
    });

    it('M2: a deletion is per row — a package-less internal row over an unlinked base and a linked base moves at both, and is removed at neither', () => {
        const name = `${OBJECT}.form`;
        const ships = { [name]: [
            { packageId: BASE, writable: false, form: { name, object: OBJECT } },
            { packageId: OTHER, writable: false, form: { name, object: OBJECT, ...sharing(true) } },
        ] };
        // Two packages of two Apps: each base has a pair of its own.
        const census = planStoredForms(input([containerRow(undefined, null)], { ships, pairFix: (base) => ({ ok: true, pair: `${base}.custom`, basedOn: '1.0.0' }) }));
        expect(census.forms.map((f) => [f.address, f.outcome])).toEqual([
            [{ kind: 'base', packageId: BASE }, 'move'],
            [{ kind: 'base', packageId: OTHER }, 'move'],
        ]);
        expect(census.forms[0]!.alsoReadAt).toEqual([expect.objectContaining({ address: { kind: 'base', packageId: OTHER }, outcome: 'move', served: true })]);
    });

    it('M2: the same row over two unlinked bases is removed at both, and each plan names the other', () => {
        const name = `${OBJECT}.form`;
        const ships = { [name]: [
            { packageId: BASE, writable: false, form: { name, object: OBJECT } },
            { packageId: OTHER, writable: false, form: { name, object: OBJECT } },
        ] };
        const census = planStoredForms(input([containerRow(undefined, null)], { ships }));
        expect(census.forms.map((f) => f.outcome)).toEqual(['remove', 'remove']);
        expect(census.forms[1]!.alsoReadAt).toEqual([expect.objectContaining({ address: { kind: 'base', packageId: BASE }, outcome: 'remove' })]);
    });

    it('S1: a pair\'s stored `view` override keeps its pair and `basedOn` — the pair door is not asked, and a refusal now holds nothing', () => {
        const census = planStoredForms(input([viewFormRow(PAIR, { enabled: true, overrides: BASE })], {
            pairFix: () => ({ ok: false, cause: 'administrator', refusal: 'refused' }),
        }));
        expect(census.forms[0]).toMatchObject({ outcome: 'move', destination: { kind: 'pair_override', base: BASE, pair: PAIR, basedOn: '1.0.0' } });
        expect(census.precheck.canSwitch).toBe(true);
    });

    it('S2: a list row behind the served row is neither folded nor removed — it is named as left as stored', () => {
        const census = planStoredForms(input([viewFormRow(BASE, { enabled: true }), listRow(undefined)]));
        expect(census.forms[0]).toMatchObject({ outcome: 'move', behind: [], untouched: [{ holds: 'list' }] });
    });

    it('S3: a lone list row over a base that ships the form is reported left in place (D7-d)', () => {
        const census = planStoredForms(input([listRow(BASE)]));
        expect(census.forms).toEqual([expect.objectContaining({ address: { kind: 'base', packageId: BASE }, outcome: 'left_in_place', reason: 'served_no_form', served: expect.objectContaining({ holds: 'list' }) })]);
        expect(census.precheck.canSwitch).toBe(true);
    });

    it('a list row at a name no package ships as a form is a list\'s, and is not reported', () => {
        const census = planStoredForms(input([listRow(BASE)], { ships: {} }));
        expect(census.forms).toEqual([]);
    });

    it('a package-less row is read at every address of its name, and the pair\'s override only at its base', () => {
        const ships = { [NAME]: [
            { packageId: BASE, writable: false, form: { name: NAME, object: OBJECT, ...sharing(true) } },
            { packageId: WORKSPACE, writable: true, form: undefined },
        ] };
        const census = planStoredForms(input([formRow(PAIR, { enabled: true, overrides: BASE }), viewFormRow(undefined, { enabled: true })], { ships }));
        expect(census.forms.map((f) => [f.address, f.outcome, f.served.packageId ?? null])).toEqual([
            [{ kind: 'base', packageId: BASE }, 'keep', PAIR],
            [{ kind: 'package', packageId: WORKSPACE }, 'move', null],
        ]);
    });

    it('names a public slug two form names declare', () => {
        const census = planStoredForms(input([viewFormRow(undefined, { enabled: true }), viewFormRow(undefined, { enabled: true, name: `${OBJECT}.intake_v2` })]));
        expect(census.sharedSlugs).toEqual([{ slug: SLUG, forms: [NAME, `${OBJECT}.intake_v2`] }]);
    });
});

describe('[ADR-0159 D7, ruling 7254350842] a row the read serves at another address than the package it is bound to is classed by the base it stands over there', () => {
    const SUITE = 'com.acme.suite';
    const MODULE = 'com.acme.suite.service';
    const SECOND = 'com.acme.suite.sales';
    const FORMER = 'com.acme.suite.legacy';
    const SUITE_PAIR = 'com.acme.suite.custom';
    // The App SUITE ships no form of the name; its module MODULE ships it, linked and open.
    const manifests: Record<string, { type?: string; dependencies?: Record<string, string> }> = {
        [SUITE]: { type: 'app' },
        [MODULE]: { type: 'module', dependencies: { [SUITE]: '*' } },
        [SECOND]: { type: 'module', dependencies: { [SUITE]: '*' } },
        [FORMER]: { type: 'module', dependencies: { [SUITE]: '*' } },
        [SUITE_PAIR]: {},
    };
    const shippedBy = (packageId: string, enabled: boolean | null = true): ShippedForm =>
        ({ packageId, writable: false, form: { name: NAME, object: OBJECT, ...sharing(enabled) } });
    const asked: string[] = [];
    const over = (pairFix: (base: string) => PairFixReading = (base) => { asked.push(base); return { ok: true, pair: SUITE_PAIR, basedOn: '2.0.0' }; }) => ({
        ships: { [NAME]: [shippedBy(MODULE)] },
        installed: (id: string) => manifests[id],
        isWritable: (pkg: string) => pkg === SUITE_PAIR,
        pairFix,
    });
    const toPair = (base: string) => ({ kind: 'pair_override', base, pair: SUITE_PAIR, basedOn: '2.0.0' });

    it('a row bound to a package of the App that ships no form of the name moves into the pair of the package that ships it, as its declared override', () => {
        asked.length = 0;
        const census = planStoredForms(input([viewFormRow(SUITE, { enabled: false })], over()));
        expect(census.forms).toEqual([expect.objectContaining({
            address: { kind: 'base', packageId: MODULE },
            outcome: 'move',
            destination: toPair(MODULE),
            served: expect.objectContaining({ packageId: SUITE, link: SLUG, withdraws: SLUG }),
        })]);
        expect(asked).toEqual([MODULE]);
        expect(census.precheck.canSwitch).toBe(true);
    });

    it('a pair\'s override that declares that package moves to the same destination, re-declared over the package that ships the name', () => {
        const census = planStoredForms(input([viewFormRow(SUITE_PAIR, { enabled: false, overrides: SUITE })], over()));
        expect(census.forms).toEqual([expect.objectContaining({
            address: { kind: 'base', packageId: MODULE },
            outcome: 'move',
            destination: toPair(MODULE),
            served: expect.objectContaining({ packageId: SUITE_PAIR, overrideOf: MODULE }),
        })]);
    });

    it('both at one name: one plan at that address, the override served and the bound row behind it', () => {
        const census = planStoredForms(input([viewFormRow(SUITE, { enabled: true }), viewFormRow(SUITE_PAIR, { enabled: false, overrides: SUITE })], over()));
        expect(census.forms.map((f) => [f.address, f.outcome, destinationOf(f), f.served.packageId, f.behind.map((r) => r.packageId)])).toEqual([
            [{ kind: 'base', packageId: MODULE }, 'move', toPair(MODULE), SUITE_PAIR, [SUITE]],
        ]);
    });

    it('where that pair cannot be ensured, the row holds the upgrade (D7-c) and is not sent to another pair', () => {
        const census = planStoredForms(input([viewFormRow(SUITE, { enabled: false })], over(() => ({ ok: false, cause: 'administrator', refusal: 'refused' }))));
        expect(census.forms).toEqual([expect.objectContaining({ address: { kind: 'base', packageId: MODULE }, outcome: 'hold', cause: 'administrator' })]);
        expect(census.precheck.canSwitch).toBe(false);
    });

    it('a row with no link of its own, in a record-form slot, is never listed for removal over a linked base there (D7-b, D7-e); over a base with no link it is internal like its base', () => {
        const row = (): StoredFormPlace => viewFormRow(SUITE, { enabled: null, isDefault: true });
        const linked = planStoredForms(input([row()], over()));
        expect(linked.forms.map((f) => [f.address, f.outcome, destinationOf(f)])).toEqual([[{ kind: 'base', packageId: MODULE }, 'move', toPair(MODULE)]]);
        const unlinked = planStoredForms(input([row()], { ...over(), ships: { [NAME]: [shippedBy(MODULE, null)] } }));
        expect(unlinked.forms.map((f) => [f.address, f.outcome])).toEqual([[{ kind: 'base', packageId: MODULE }, 'remove']]);
    });

    it('a row two packages serve holds the upgrade (ruling record 7265816895): a hold at each address, each naming the other, and the row named once', () => {
        const ships = { [NAME]: [shippedBy(MODULE), shippedBy(SECOND)] };
        for (const row of [viewFormRow(SUITE, { enabled: null }), viewFormRow(SUITE_PAIR, { enabled: null, overrides: SUITE })]) {
            const census = planStoredForms(input([row], { ...over(), ships }));
            expect(census.forms.map((f) => [f.address, f.outcome, 'cause' in f ? f.cause : undefined, f.alsoReadAt.map((e) => [e.address, e.outcome, e.served])])).toEqual([
                [{ kind: 'base', packageId: MODULE }, 'hold', 'app_author', [[{ kind: 'base', packageId: SECOND }, 'hold', true]]],
                [{ kind: 'base', packageId: SECOND }, 'hold', 'app_author', [[{ kind: 'base', packageId: MODULE }, 'hold', true]]],
            ]);
            expect(census.precheck.canSwitch).toBe(false);
            expect(census.precheck.holds).toEqual([expect.objectContaining({ row: expect.objectContaining({ packageId: row.packageId }), cause: 'app_author' })]);
            expect(census.precheck.holds[0]!.refusal).toContain(`'${MODULE}' and '${SECOND}'`);
        }
    });

    it('two rows that could each follow the name there are served by neither read: neither is read at that address, each is still named at its own, and the one pair slot both would land in holds the upgrade (ruling record 7265816895)', () => {
        const census = planStoredForms(input([viewFormRow(SUITE, { enabled: false }), viewFormRow(FORMER, { enabled: false })], over()));
        expect(census.forms.map((f) => [f.address, f.served.packageId, f.outcome, 'cause' in f ? f.cause : undefined]).sort()).toEqual([
            [{ kind: 'base', packageId: SUITE }, SUITE, 'hold', 'app_author'],
            [{ kind: 'base', packageId: FORMER }, FORMER, 'hold', 'app_author'],
        ].sort());
        expect(census.precheck.canSwitch).toBe(false);
        expect(census.precheck.holds.map((h) => h.row.packageId).sort()).toEqual([SUITE, FORMER].sort());
        // No exit was measured for a slot two rows claim (a package of the App already ships the form here): the action promises none.
        for (const hold of census.precheck.holds) {
            expect(hold.action).toContain('no exit from it was measured');
            expect(hold.action).not.toMatch(/until the App ships/);
        }
    });

    it('a hold stands where no door serves the row today: the pair\'s own item no door serves still claims the slot a row is planned into, and both hold the upgrade (ruling record 7265816895)', () => {
        const census = planStoredForms(input([viewFormRow(SUITE_PAIR, { enabled: true }), viewFormRow(SUITE, { enabled: false })], {
            ...over(),
            servedToday: (name: string, packageId: string | undefined) => !(name === NAME && packageId === SUITE_PAIR),
        }));
        expect(census.forms.map((f) => [f.address, f.served.packageId, f.outcome]).sort()).toEqual([
            [{ kind: 'base', packageId: MODULE }, SUITE, 'hold'],
            [{ kind: 'package', packageId: SUITE_PAIR }, SUITE_PAIR, 'hold'],
        ].sort());
        expect(census.precheck.canSwitch).toBe(false);
    });

    it('the pair\'s own row of the name, read at the pair\'s own address, claims the slot too: beside a row planned into that pair, both hold the upgrade (ruling record 7265816895)', () => {
        // The pair's own item, declaring no `overrides`: an old-shape `view` row, and a stored `form` row.
        for (const own of [viewFormRow(SUITE_PAIR, { enabled: true }), formRow(SUITE_PAIR, { enabled: true })]) {
            const census = planStoredForms(input([own, viewFormRow(SUITE, { enabled: false })], over()));
            expect(census.forms.map((f) => [f.address, f.served.packageId, f.outcome, 'cause' in f ? f.cause : undefined]).sort()).toEqual([
                [{ kind: 'base', packageId: MODULE }, SUITE, 'hold', 'app_author'],
                [{ kind: 'package', packageId: SUITE_PAIR }, SUITE_PAIR, 'hold', 'app_author'],
            ].sort());
            expect(census.precheck.canSwitch).toBe(false);
            expect(census.precheck.counts.move + census.precheck.counts.keep).toBe(0);
            expect(census.precheck.holds.map((h) => h.row.packageId).sort()).toEqual([SUITE, SUITE_PAIR].sort());
        }
    });

    it('a row two packages serve, at a slot the pair\'s own row claims too: the action names no exit, and each row is named once', () => {
        const ships = { [NAME]: [shippedBy(MODULE), shippedBy(SECOND)] };
        const census = planStoredForms(input([viewFormRow(SUITE_PAIR, { enabled: true }), viewFormRow(SUITE, { enabled: false })], { ...over(), ships }));
        expect(census.forms.map((f) => f.outcome)).toEqual(['hold', 'hold', 'hold']);
        expect(census.precheck.holds.map((h) => h.row.packageId).sort()).toEqual([SUITE, SUITE_PAIR].sort());
        for (const hold of census.precheck.holds) {
            expect(hold.action).toContain('no exit from it was measured');
            expect(hold.action).not.toContain('ships the form from one of these packages only');
        }
    });

    it('a row that holds at one package\'s pair door and claims a contested slot at another is named once, by the door\'s hold', () => {
        const ships = { [NAME]: [shippedBy(MODULE), shippedBy(SECOND)] };
        const census = planStoredForms(input([viewFormRow(SUITE_PAIR, { enabled: true }), viewFormRow(SUITE, { enabled: false })], {
            ...over((base) => (base === SECOND ? { ok: false, cause: 'administrator', refusal: 'refused' } : { ok: true, pair: SUITE_PAIR, basedOn: '2.0.0' })),
            ships,
        }));
        expect(census.forms.map((f) => [f.address, f.outcome, 'cause' in f ? f.cause : undefined]).sort()).toEqual([
            [{ kind: 'base', packageId: MODULE }, 'hold', 'app_author'],
            [{ kind: 'base', packageId: SECOND }, 'hold', 'administrator'],
            [{ kind: 'package', packageId: SUITE_PAIR }, 'hold', 'app_author'],
        ].sort());
        expect(census.precheck.holds.map((h) => [h.row.packageId, h.cause]).sort()).toEqual([[SUITE, 'administrator'], [SUITE_PAIR, 'app_author']].sort());
    });

    it('a row two packages of the App serve, claiming the App\'s slot from both, and served at another App\'s base too: the slot\'s action names no exit, since the row is not read at one address alone once the App ships the form from one package', () => {
        const census = planStoredForms(input([viewFormRow(undefined, { enabled: true })], {
            ...over((base) => ({ ok: true, pair: base === BASE ? PAIR : SUITE_PAIR, basedOn: '2.0.0' })),
            ships: { [NAME]: [shippedBy(MODULE), shippedBy(SECOND), shippedBy(BASE)] },
        }));
        expect(census.forms.map((f) => f.outcome)).toEqual(['hold', 'hold', 'hold']);
        const atModule = census.forms.find((f) => f.address.kind === 'base' && f.address.packageId === MODULE) as StoredFormAddressPlan & { outcome: 'hold' };
        expect(atModule.action).toContain('no exit from it was measured');
        expect(atModule.action).not.toContain('ships the form from one of these packages only');
    });

    it('control: the pair\'s own row alone at the pair\'s address is planned there, and nothing holds', () => {
        const census = planStoredForms(input([viewFormRow(SUITE_PAIR, { enabled: true })], over()));
        expect(census.forms.map((f) => [f.address, f.outcome, destinationOf(f)])).toEqual([
            [{ kind: 'package', packageId: SUITE_PAIR }, 'move', { kind: 'package_form', packageId: SUITE_PAIR }],
        ]);
        expect(census.precheck.canSwitch).toBe(true);
    });

    it('a withdrawal carried from such a row closes nothing newly: its own package\'s layer reads it today, whatever row is served ahead of it', () => {
        const withdrawn = (): StoredFormPlace => viewFormRow(SUITE, { enabled: false });
        // Behind the base's own declared override, and behind a package-less row.
        for (const ahead of [viewFormRow(SUITE_PAIR, { enabled: true, overrides: MODULE }), viewFormRow(undefined, { enabled: true })]) {
            const [plan] = planStoredForms(input([ahead, withdrawn()], over())).forms;
            expect(plan!.served.packageId).toBe(ahead.packageId);
            expect(plan).toMatchObject({
                address: { kind: 'base', packageId: MODULE },
                behind: [{ packageId: SUITE, withdraws: SLUG }],
                carries: { slug: SLUG, from: { packageId: SUITE } },
                newlyClosed: false,
            });
        }
    });

    it('control: where the package the row is bound to still ships the name, the row stays at its own address', () => {
        const census = planStoredForms(input([viewFormRow(SUITE, { enabled: false })], { ...over(), ships: { [NAME]: [shippedBy(MODULE), shippedBy(SUITE)] } }));
        expect(census.forms.map((f) => [f.address, f.outcome])).toEqual([[{ kind: 'base', packageId: SUITE }, 'move']]);
    });

    it('control: a package that ships a list at the name still holds it, so a row bound to it stays its own', () => {
        const census = planStoredForms(input([viewFormRow(SUITE, { enabled: false })], { ...over(), shipsView: () => [MODULE, SUITE] }));
        expect(census.forms.map((f) => [f.address, f.outcome, destinationOf(f)])).toEqual([
            [{ kind: 'base', packageId: SUITE }, 'move', { kind: 'pair_form', base: SUITE, pair: SUITE_PAIR }],
        ]);
    });

    it('ruling record 7250977204 stands for every row its premise holds for: a row the read serves at the package it is bound to keeps the destination it gives', () => {
        const ownPair = { kind: 'pair_form', base: SUITE, pair: SUITE_PAIR };
        for (const row of [viewFormRow(SUITE, { enabled: false }), viewFormRow(SUITE_PAIR, { enabled: false, overrides: SUITE })]) {
            const census = planStoredForms(input([row], { ...over(), shipsView: () => [] }));
            expect(census.forms.map((f) => [f.served.packageId, f.outcome, destinationOf(f)])).toEqual([[row.packageId, 'move', ownPair]]);
            expect(census.forms.some((f) => f.address.kind !== 'environment' && f.address.packageId === MODULE)).toBe(false);
        }
    });

    it('a stored `form` row keeps the address of the package it is bound to', () => {
        const ownPair = { kind: 'pair_form', base: SUITE, pair: SUITE_PAIR };
        const bound = planStoredForms(input([formRow(SUITE, { enabled: false })], over()));
        expect(bound.forms.map((f) => [f.address, f.outcome, destinationOf(f)])).toEqual([[{ kind: 'base', packageId: SUITE }, 'move', ownPair]]);
        const inPair = planStoredForms(input([formRow(SUITE_PAIR, { enabled: false, overrides: SUITE })], over()));
        expect(inPair.forms.map((f) => [f.served.packageId, f.outcome, destinationOf(f)])).toEqual([[SUITE_PAIR, 'keep', ownPair]]);
    });

    it('a member of a stored container is not such a row: it keeps the address of the package the container is bound to', () => {
        const name = `${OBJECT}.form`;
        const census = planStoredForms(input([containerRow(SUITE, null)], {
            ...over(),
            ships: { [name]: [{ packageId: MODULE, writable: false, form: { name, object: OBJECT } }] },
        }));
        expect(census.forms.map((f) => [f.form, f.address, f.served.packageId, f.served.grain])).toEqual([
            [name, { kind: 'base', packageId: SUITE }, SUITE, 'expansion'],
        ]);
    });

    describe('a member of a stored container behind a row the read serves at another address (D7-d)', () => {
        const name = `${OBJECT}.form`;
        const moduleShips = () => ({ ...over(), ships: { [name]: [{ packageId: MODULE, writable: false, form: { name, object: OBJECT, ...sharing(true) } }] } });
        const bound = (enabled: boolean | null): StoredFormPlace => viewFormRow(SUITE, { name, enabled });
        const declared = (enabled: boolean | null): StoredFormPlace => viewFormRow(SUITE_PAIR, { name, enabled, overrides: SUITE });
        const shape = (f: StoredFormAddressPlan) => [f.address, f.outcome, destinationOf(f), [f.served.packageId, f.served.grain], f.behind.map((r) => [r.packageId, r.grain])];

        it('is served at no address: it folds behind the row served ahead of it at its own address, where that row is planned, and its own address gets no plan', () => {
            for (const ahead of [bound(false), declared(false)]) {
                const census = planStoredForms(input([ahead, containerRow(SUITE, true)], moduleShips()));
                expect(census.forms.map(shape)).toEqual([
                    [{ kind: 'base', packageId: MODULE }, 'move', toPair(MODULE), [ahead.packageId, 'item'], [[SUITE, 'expansion']]],
                ]);
            }
        });

        it('a withdrawal it carries closes nothing newly only where its own package\'s layer reads it today: behind the pair\'s override, not behind a row bound ahead of it', () => {
            for (const [ahead, newlyClosed] of [[bound(true), true], [declared(true), false]] as const) {
                const [plan, ...more] = planStoredForms(input([ahead, containerRow(SUITE, false)], moduleShips())).forms;
                expect(more).toEqual([]);
                expect(plan).toMatchObject({
                    address: { kind: 'base', packageId: MODULE },
                    served: { packageId: ahead.packageId, grain: 'item' },
                    behind: [{ packageId: SUITE, grain: 'expansion', withdraws: SLUG }],
                    carries: { slug: SLUG, from: { packageId: SUITE, grain: 'expansion' } },
                    newlyClosed,
                });
            }
        });

        it('beside a package-less row served ahead of both at the shipper, it folds behind them there', () => {
            const census = planStoredForms(input([viewFormRow(undefined, { name, enabled: true }), bound(false), containerRow(SUITE, true)], moduleShips()));
            expect(census.forms.map(shape)).toEqual([
                [{ kind: 'base', packageId: MODULE }, 'move', toPair(MODULE), [undefined, 'item'], [[SUITE, 'item'], [SUITE, 'expansion']]],
            ]);
        });
    });

    it('a row the read serves at its own package as well is read at both addresses, and holds the upgrade at both (ruling record 7265816895)', () => {
        const census = planStoredForms(input([viewFormRow(SUITE, { enabled: null })], {
            ...over(),
            ships: { [NAME]: [shippedBy(MODULE), shippedBy(SUITE)] },
            shipsView: () => [MODULE],
        }));
        expect(census.forms.map((f) => [f.address, f.outcome, f.alsoReadAt.map((e) => e.address)])).toEqual([
            [{ kind: 'base', packageId: MODULE }, 'hold', [{ kind: 'base', packageId: SUITE }]],
            [{ kind: 'base', packageId: SUITE }, 'hold', [{ kind: 'base', packageId: MODULE }]],
        ]);
        expect(census.precheck).toMatchObject({ canSwitch: false, holds: [{ row: { packageId: SUITE }, cause: 'app_author' }] });
    });

    it('a row two packages serve holds at both where one address leaves it in place (an internal form ahead of a linked row) and the other would move it (ruling record 7265816895)', () => {
        const ships = { [NAME]: [shippedBy(MODULE, null), shippedBy(SECOND)] };
        const census = planStoredForms(input([
            viewFormRow(SUITE_PAIR, { enabled: null, overrides: SUITE, isDefault: true }),
            viewFormRow(SUITE, { enabled: true }),
        ], { ...over(), ships }));
        expect(census.forms.map((f) => [f.address, f.outcome, f.served.packageId, 'cause' in f ? f.cause : undefined])).toEqual([
            [{ kind: 'base', packageId: MODULE }, 'hold', SUITE_PAIR, 'app_author'],
            [{ kind: 'base', packageId: SECOND }, 'hold', SUITE_PAIR, 'app_author'],
        ]);
        expect(census.precheck.canSwitch).toBe(false);
        expect(census.precheck.holds).toEqual([expect.objectContaining({ row: expect.objectContaining({ packageId: SUITE_PAIR }), cause: 'app_author' })]);
        expect(census.precheck.holds[0]!.action).toContain(`'${SUITE}'`);
    });

    it('the same holds where the pair door refuses the base that leaves the row in place: the base is read as the App\'s by its App (ruling record 7265816895)', () => {
        const ships = { [NAME]: [shippedBy(MODULE, null), shippedBy(SECOND)] };
        const census = planStoredForms(input([
            viewFormRow(SUITE_PAIR, { enabled: null, overrides: SUITE, isDefault: true }),
            viewFormRow(SUITE, { enabled: true }),
        ], { ...over((base) => (base === MODULE ? { ok: false, cause: 'app_author', refusal: 'refused' } : { ok: true, pair: SUITE_PAIR, basedOn: '2.0.0' })), ships }));
        expect(census.forms.map((f) => [f.address, f.outcome])).toEqual([
            [{ kind: 'base', packageId: MODULE }, 'hold'],
            [{ kind: 'base', packageId: SECOND }, 'hold'],
        ]);
        expect(census.precheck.canSwitch).toBe(false);
    });

    it('a row two packages serve, removed at one and left in place at the other (an internal form ahead of a linked row), is changed at neither: it holds at both (ruling record 7265816895)', () => {
        const name = `${OBJECT}.form`;
        const unlinked = (pkg: string): ShippedForm => ({ packageId: pkg, writable: false, form: { name, object: OBJECT } });
        const census = planStoredForms(input([viewFormRow(SUITE, { name, enabled: null, isDefault: true }), containerRow(SUITE, true)], {
            ...over(), ships: { [name]: [unlinked(MODULE), unlinked(SUITE)] }, shipsView: () => [MODULE],
        }));
        expect(census.forms.map((f) => [f.address, f.outcome, f.served.packageId, f.served.grain])).toEqual([
            [{ kind: 'base', packageId: MODULE }, 'hold', SUITE, 'item'],
            [{ kind: 'base', packageId: SUITE }, 'hold', SUITE, 'item'],
        ]);
        expect(census.precheck.canSwitch).toBe(false);
        expect(census.precheck.counts.remove).toBe(0);
        expect(census.precheck.holds).toEqual([expect.objectContaining({ row: expect.objectContaining({ packageId: SUITE, grain: 'item' }), cause: 'app_author' })]);
    });

    it('the linked row behind an internal form left in place stays there too (ruling record 7249158572, 「两行都不动」): where another address serves it and would move it, every address holds', () => {
        // The internal package-less row is served at the module (no link there) ahead of the row bound to the App,
        // which declares a link; the App ships the form linked, so the row bound to it is served at the App's own address.
        const census = planStoredForms(input([viewFormRow(undefined, { enabled: null, isDefault: true }), viewFormRow(SUITE, { enabled: true })], {
            ...over(), ships: { [NAME]: [shippedBy(MODULE, null), shippedBy(SUITE)] }, shipsView: () => [MODULE],
        }));
        expect(census.forms.map((f) => [f.address, f.outcome, f.served.packageId, 'cause' in f ? f.cause : undefined])).toEqual([
            [{ kind: 'base', packageId: MODULE }, 'hold', undefined, 'app_author'],
            [{ kind: 'base', packageId: SUITE }, 'hold', SUITE, 'app_author'],
        ]);
        expect(census.precheck.canSwitch).toBe(false);
        expect(census.precheck.counts.move).toBe(0);
        expect(census.precheck.holds).toEqual([expect.objectContaining({ row: expect.objectContaining({ packageId: SUITE, link: SLUG }), cause: 'app_author' })]);
        expect(census.precheck.holds[0]!.refusal).toContain('7249158572');
        // The module only keeps the row behind its internal form: the read serves it at the App's address alone.
        expect(census.precheck.holds[0]!.refusal).toContain(`The read serves view row '${NAME}' bound to '${SUITE}' at '${SUITE}', and keeps it behind the internal form left in place at '${MODULE}',`);
        // No exit was measured for this shape.
        expect(census.precheck.holds[0]!.action).toContain('no exit from it was measured');
    });

    it('a plan held for one row is no hold of the row kept behind it: where a third address serves the internal row apart, the linked row still holds on its own, with no exit (ruling record 7249158572)', () => {
        // As above, and the package-less row is also served at OTHER, linked there, which would move it into its own pair:
        // the module's plan then holds for the package-less row, while the row bound to the App is still kept behind it.
        const OTHER_PAIR = `${OTHER}.custom`;
        const census = planStoredForms(input([viewFormRow(undefined, { enabled: null, isDefault: true }), viewFormRow(SUITE, { enabled: true })], {
            ...over((base) => ({ ok: true, pair: base === OTHER ? OTHER_PAIR : SUITE_PAIR, basedOn: '2.0.0' })),
            ships: { [NAME]: [shippedBy(MODULE, null), shippedBy(SUITE), shippedBy(OTHER)] },
            shipsView: () => [MODULE],
        }));
        const at = (pkg: string) => census.forms.find((f) => f.address.kind === 'base' && f.address.packageId === pkg) as StoredFormAddressPlan & { outcome: 'hold' };
        expect([at(MODULE).outcome, at(SUITE).outcome, at(OTHER).outcome]).toEqual(['hold', 'hold', 'hold']);
        expect([at(MODULE).served.packageId, at(SUITE).served.packageId, at(OTHER).served.packageId]).toEqual([undefined, SUITE, undefined]);
        // The row bound to the App waits on no hold: the module's is taken for the package-less row.
        expect(at(SUITE).refusal).not.toContain('until that hold is cleared');
        expect(at(SUITE).refusal).toContain('7249158572');
        expect(at(SUITE).action).toContain('no exit from it was measured');
        // Each row is named once, by its own hold.
        expect(census.precheck.holds.map((h) => [h.row.packageId, h.cause])).toEqual([[undefined, 'app_author'], [SUITE, 'app_author']]);
        expect(census.precheck.canSwitch).toBe(false);
    });

    it('control: a package-less row two packages serve, internal over one and over a linked base at the other, holds at both', () => {
        const ships = { [NAME]: [shippedBy(MODULE, null), shippedBy(SECOND)] };
        const census = planStoredForms(input([viewFormRow(SUITE, { enabled: null, isDefault: true }), viewFormRow(undefined, { enabled: true })], { ...over(), ships }));
        expect(census.forms.map((f) => f.outcome)).toEqual(['hold', 'hold']);
        expect(census.precheck.canSwitch).toBe(false);
    });

    describe('a row the read serves at addresses of two Apps is decided over every address that serves it (ruling record 7265816895)', () => {
        const FORM = `${OBJECT}.form`;
        const shipped = (packageId: string, enabled: boolean | null): ShippedForm => ({ packageId, writable: false, form: { name: FORM, object: OBJECT, ...sharing(enabled) } });
        const eachOwnPair = (base: string): PairFixReading => ({ ok: true, pair: `${base}.custom`, basedOn: '1.0.0' });
        // OTHER is a module of the App OTHER_APP, which ships no form of the name; BASE stands alone.
        const OTHER_APP = 'com.acme.otherapp';
        const manifests: Record<string, { type?: string; dependencies?: Record<string, string> }> = {
            [OTHER_APP]: { type: 'app' },
            [OTHER]: { type: 'module', dependencies: { [OTHER_APP]: '*' } },
        };
        const installed = (id: string) => manifests[id];
        // The same, with OTHER declaring a second App and no namespace: its App cannot be read.
        const twoApps: Record<string, { type?: string; dependencies?: Record<string, string> }> = {
            ...manifests,
            [`${OTHER_APP}2`]: { type: 'app' },
            [OTHER]: { type: 'module', dependencies: { [OTHER_APP]: '*', [`${OTHER_APP}2`]: '*' } },
        };
        // A package-less internal row: over BASE (linked) it moves; over OTHER (no link) it is served ahead of
        // a row bound to OTHER_APP whose form declares a link, read there behind it.
        const rows = (): StoredFormPlace[] => [viewFormRow(undefined, { name: FORM, enabled: null, isDefault: true }), viewFormRow(OTHER_APP, { name: FORM, enabled: true })];
        const linkedAndNot = { [FORM]: [shipped(BASE, true), shipped(OTHER, null)] };
        const bothLinked = { [FORM]: [shipped(BASE, true), shipped(OTHER, true)] };
        const shape = (f: StoredFormAddressPlan) => [f.address, f.outcome, f.served.packageId, 'cause' in f ? f.cause : undefined];

        it('moved at one App\'s base and left in place at another App\'s: it holds at both, and the precheck names it once', () => {
            const census = planStoredForms(input(rows(), { ships: linkedAndNot, pairFix: eachOwnPair, installed }));
            expect(census.forms.map(shape)).toEqual([
                [{ kind: 'base', packageId: BASE }, 'hold', undefined, 'app_author'],
                [{ kind: 'base', packageId: OTHER }, 'hold', undefined, 'app_author'],
            ]);
            expect(census.precheck.canSwitch).toBe(false);
            expect(census.precheck.counts.move).toBe(0);
            expect(census.precheck.holds).toEqual([expect.objectContaining({ row: expect.objectContaining({ name: FORM, grain: 'item' }), cause: 'app_author' })]);
            expect(census.precheck.holds[0]!.row.packageId).toBeUndefined();
            expect(census.precheck.holds[0]!.refusal).toContain(`'${BASE}' and '${OTHER}'`);
            // The action names both Apps, and does not read as if there were one.
            expect(census.precheck.holds[0]!.action).toContain(`the Apps '${BASE}' and '${OTHER}'`);
            expect(census.precheck.holds[0]!.action).not.toContain('author of the App');
        });

        it('removed at a package this environment writes and left in place at an App\'s base: it holds at both, and the action says where it is served and promises no exit', () => {
            const census = planStoredForms(input(rows(), {
                ships: { [FORM]: [shipped(OTHER, null), { packageId: WORKSPACE, writable: true, form: undefined }] },
                installed,
                pairFix: eachOwnPair,
            }));
            expect(census.forms.map((f) => [f.address, f.outcome, 'cause' in f ? f.cause : undefined])).toEqual([
                [{ kind: 'base', packageId: OTHER }, 'hold', 'app_author'],
                [{ kind: 'package', packageId: WORKSPACE }, 'hold', 'app_author'],
            ]);
            expect(census.precheck.canSwitch).toBe(false);
            expect(census.precheck.counts.remove).toBe(0);
            expect(census.precheck.holds).toHaveLength(1);
            expect(census.precheck.holds[0]!.action).toContain(`packages of the App '${OTHER}', and '${WORKSPACE}', which this environment writes`);
            expect(census.precheck.holds[0]!.action).toContain('no exit from it was measured');
            expect(census.precheck.holds[0]!.action).not.toContain('author of the App');
        });

        it('moved at one App\'s base and held at another\'s pair door: the plan that would move waits on that hold, with its cause and its action, and the row is named once', () => {
            for (const [refused, installedOf] of [
                [{ ok: false, cause: 'administrator', refusal: 'refused' }, installed],
                [{ ok: false, cause: 'app_author', refusal: 'no single App' }, (id: string) => twoApps[id]],
            ] as const) {
                const census = planStoredForms(input([viewFormRow(undefined, { name: FORM, enabled: true })], {
                    ships: bothLinked,
                    installed: installedOf,
                    pairFix: (base) => (base === OTHER ? refused : eachOwnPair(base)),
                }));
                const [atBase, atOther] = census.forms as Array<StoredFormAddressPlan & { outcome: 'hold' }>;
                expect([atBase!.address, atBase!.outcome, atOther!.address, atOther!.outcome]).toEqual([
                    { kind: 'base', packageId: BASE }, 'hold', { kind: 'base', packageId: OTHER }, 'hold',
                ]);
                expect(atOther!.cause).toBe(refused.cause);
                expect([atBase!.cause, atBase!.action]).toEqual([atOther!.cause, atOther!.action]);
                expect(atBase!.refusal).toContain(`It holds at '${OTHER}'`);
                // The cause the action names is in the refusal of the plan it waits on, which the waiting plan repeats.
                expect(atBase!.refusal).toContain(atOther!.refusal);
                expect(census.precheck.counts.move).toBe(0);
                expect(census.precheck.holds).toEqual([expect.objectContaining({ base: OTHER, cause: refused.cause })]);
            }
        });

        it('a held row is folded into no other row: where it stands behind the row a third address moves, it is listed apart there and the fold is read without it (ADR-0159 D7)', () => {
            const THIRD = 'com.acme.third';
            const census = planStoredForms(input([viewFormRow(undefined, { name: FORM, enabled: false }), viewFormRow(THIRD, { name: FORM, enabled: true })], {
                ships: { [FORM]: [shipped(BASE, true), shipped(OTHER, true), shipped(THIRD, true)] },
                pairFix: (base) => (base === OTHER ? { ok: false, cause: 'administrator', refusal: 'refused' } : eachOwnPair(base)),
            }));
            expect(census.forms.map((f) => [f.address, f.outcome, f.served.packageId])).toEqual([
                [{ kind: 'base', packageId: BASE }, 'hold', undefined],
                [{ kind: 'base', packageId: OTHER }, 'hold', undefined],
                [{ kind: 'base', packageId: THIRD }, 'move', THIRD],
            ]);
            const third = census.forms[2] as StoredFormAddressPlan & { outcome: 'move' };
            expect(third.behind).toEqual([]);
            expect(third.heldApart).toEqual([expect.objectContaining({ name: FORM, withdraws: SLUG })]);
            expect(third.heldApart![0]!.packageId).toBeUndefined();
            // The held row's withdrawal is not carried into the moved row.
            expect(third.carries).toBeUndefined();
            expect(third.newlyClosed).toBe(false);
        });

        it('a plan waits on another hold only where clearing it would let every address treat the row alike: with a third address that leaves it in place, the move holds with no exit', () => {
            const THIRD = 'com.acme.third';
            const census = planStoredForms(input(rows(), {
                ships: { [FORM]: [shipped(BASE, true), shipped(OTHER, null), shipped(THIRD, true)] },
                installed,
                pairFix: (base) => (base === THIRD ? { ok: false, cause: 'administrator', refusal: 'refused' } : eachOwnPair(base)),
            }));
            const at = (pkg: string) => census.forms.find((f) => f.address.kind === 'base' && f.address.packageId === pkg) as StoredFormAddressPlan & { outcome: 'hold' };
            expect([at(BASE).outcome, at(OTHER).outcome, at(THIRD).outcome]).toEqual(['hold', 'hold', 'hold']);
            expect(at(THIRD).cause).toBe('administrator');
            // Clearing the administrator's hold would still leave the row moved at one address and left in place at another.
            expect(at(BASE).cause).toBe('app_author');
            expect(at(BASE).action).toContain('no exit from it was measured');
            expect(at(BASE).action).not.toBe(at(THIRD).action);
            // Nothing is said of what clearing the administrator's hold alone would do: that was not measured.
            expect(at(BASE).refusal).not.toContain('clearing that hold alone');
            expect(census.precheck.holds).toEqual([expect.objectContaining({ base: THIRD, cause: 'administrator' })]);
        });

        it('control: moved at both Apps\' bases, each into its own pair, it moves at both', () => {
            const census = planStoredForms(input([viewFormRow(undefined, { name: FORM, enabled: true })], { ships: bothLinked, pairFix: eachOwnPair }));
            expect(census.forms.map((f) => [f.address, f.outcome, destinationOf(f)])).toEqual([
                [{ kind: 'base', packageId: BASE }, 'move', { kind: 'pair_override', base: BASE, pair: `${BASE}.custom`, basedOn: '1.0.0' }],
                [{ kind: 'base', packageId: OTHER }, 'move', { kind: 'pair_override', base: OTHER, pair: `${OTHER}.custom`, basedOn: '1.0.0' }],
            ]);
            expect(census.precheck.canSwitch).toBe(true);
        });

        describe('a row kept as stored under ruling record 7249158572 is folded, moved or removed at no address', () => {
            // A package-less internal row ahead of a package-less container whose form declares a link: over OTHER
            // (no link) both stay as stored. Package-less rows are read at every address of the name, so at a further
            // linked base both stand behind the row bound to that base, which would move and fold them into it.
            const THIRD = 'com.acme.third';
            const kept = (): StoredFormPlace[] => [viewFormRow(undefined, { name: FORM, enabled: null, isDefault: true }), containerRow(undefined, true)];
            const at = (census: StoredFormCensus, pkg: string) => census.forms.find((f) => f.address.kind === 'base' && f.address.packageId === pkg)!;

            it('behind the row a further address would move, the kept rows hold that move and are listed apart there, with no exit', () => {
                const census = planStoredForms(input([...kept(), viewFormRow(BASE, { name: FORM, enabled: true })], {
                    ships: { [FORM]: [shipped(BASE, true), shipped(OTHER, null)] }, pairFix: eachOwnPair, installed,
                }));
                expect(census.forms.map(shape)).toEqual([
                    [{ kind: 'base', packageId: BASE }, 'hold', BASE, 'app_author'],
                    [{ kind: 'base', packageId: OTHER }, 'left_in_place', undefined, undefined],
                ]);
                const held = at(census, BASE) as StoredFormAddressPlan & { outcome: 'hold' };
                expect(held.behind).toEqual([]);
                expect(held.heldApart?.map((r) => [r.packageId, r.grain])).toEqual([[undefined, 'item'], [undefined, 'expansion']]);
                expect(held.refusal).toContain('7249158572');
                expect(held.refusal).toContain(`folded into view row '${FORM}' bound to '${BASE}'`);
                expect(held.action).toContain('no exit from it was measured');
                // The row the precheck names is served at BASE only: the action does not say it is served at OTHER too.
                expect(held.action).not.toContain('This row is served at');
                expect(held.action).toContain(`The addresses this cause spans are packages of the Apps '${BASE}' and '${OTHER}'`);
                expect(census.precheck.canSwitch).toBe(false);
                expect(census.precheck.counts.move).toBe(0);
                expect(census.precheck.holds.map((h) => [h.row.packageId, h.cause])).toEqual([[BASE, 'app_author']]);
            });

            it('behind the rows two further addresses would move, each of those moves holds, and each is named once', () => {
                const census = planStoredForms(input([...kept(), viewFormRow(BASE, { name: FORM, enabled: true }), viewFormRow(THIRD, { name: FORM, enabled: true })], {
                    ships: { [FORM]: [shipped(BASE, true), shipped(OTHER, null), shipped(THIRD, true)] }, pairFix: eachOwnPair, installed,
                }));
                expect([at(census, BASE).outcome, at(census, OTHER).outcome, at(census, THIRD).outcome]).toEqual(['hold', 'left_in_place', 'hold']);
                for (const pkg of [BASE, THIRD]) {
                    const held = at(census, pkg) as StoredFormAddressPlan & { outcome: 'hold' };
                    expect(held.heldApart).toHaveLength(2);
                    expect(held.refusal).toContain('7249158572');
                    expect(held.action).toContain('no exit from it was measured');
                }
                expect(census.precheck.canSwitch).toBe(false);
                expect(census.precheck.holds.map((h) => h.row.packageId).sort()).toEqual([BASE, THIRD].sort());
            });
        });
    });

    it('control: a row one package serves moves there, and two rows whose plans land in two pairs each move', () => {
        const one = planStoredForms(input([viewFormRow(SUITE, { enabled: null })], over()));
        expect(one.forms.map((f) => [f.address, f.outcome])).toEqual([[{ kind: 'base', packageId: MODULE }, 'move']]);
        const two = planStoredForms(input([viewFormRow(SUITE, { enabled: false }), viewFormRow(FORMER, { enabled: false })], {
            ...over(), pairFix: (base) => ({ ok: true, pair: `${base}.custom`, basedOn: '2.0.0' }),
        }));
        expect(two.forms.map((f) => f.outcome)).toEqual(['move', 'move']);
        expect(two.precheck.canSwitch).toBe(true);
    });
});

describe('[ADR-0159 D7-d] the fold\'s "closed today" reading, and the pair\'s own item with no `basedOn` (PR 2 of the card)', () => {
    it('N4: a `view` row a `form` row outranks at its place is the row the `view` list serves: its withdrawal closes the form today, and the fold does not name it newly closed', () => {
        const census = planStoredForms(input([formRow(undefined, { enabled: true }), viewFormRow(undefined, { enabled: false })]));
        expect(census.forms).toEqual([expect.objectContaining({
            address: { kind: 'base', packageId: BASE },
            outcome: 'move',
            served: expect.objectContaining({ type: 'form' }),
            behind: [expect.objectContaining({ type: 'view', withdraws: SLUG })],
            carries: expect.objectContaining({ slug: SLUG }),
            newlyClosed: false,
        })]);
    });

    it('N4 control: a second `view` row behind the first is read by no layer, and its withdrawal closes the form newly', () => {
        const census = planStoredForms(input([formRow(undefined, { enabled: true }), viewFormRow(BASE, { enabled: true }), viewFormRow(undefined, { enabled: false })]));
        expect(census.forms[0]).toMatchObject({ outcome: 'move', newlyClosed: true });
    });

    describe('N16, at a base that ships the form', () => {
        const SUITE = 'com.acme.suite';
        const SUITE_PAIR = 'com.acme.suite.custom';
        const manifests: Record<string, { type?: string; dependencies?: Record<string, string> }> = {
            [SUITE]: { type: 'app' },
            [BASE]: { type: 'module', dependencies: { [SUITE]: '*' } },
            [PAIR]: {},
        };
        const over = {
            installed: (id: string) => manifests[id],
            isWritable: (pkg: string) => pkg === PAIR || pkg === SUITE_PAIR,
            pairFix: (): PairFixReading => ({ ok: true, pair: SUITE_PAIR, basedOn: '1.0.0' }),
        };

        it('a second pair\'s override that withdraws the form is read today in that pair\'s own layer: carried, not newly closed', () => {
            const census = planStoredForms(input([
                viewFormRow(SUITE_PAIR, { enabled: true, overrides: BASE }),
                viewFormRow(PAIR, { enabled: false, overrides: BASE }),
            ], over));
            expect(census.forms).toEqual([expect.objectContaining({
                address: { kind: 'base', packageId: BASE },
                served: expect.objectContaining({ packageId: SUITE_PAIR }),
                behind: [expect.objectContaining({ packageId: PAIR, withdraws: SLUG })],
                carries: expect.objectContaining({ slug: SLUG }),
                newlyClosed: false,
            })]);
        });
    });

    it('N14: a row bound to a package that ships no form of the name moves into the pair as its own item where the base records no version (no `basedOn` is declared); a declared override still holds there', () => {
        const noVersion: PairFixReading = { ok: false, cause: 'app_author', refusal: 'no version', app: BASE, pairWithoutBasedOn: PAIR };
        const own = planStoredForms(input([viewFormRow(BASE, { enabled: true })], { ships: {}, pairFix: () => noVersion }));
        expect(own.forms).toEqual([expect.objectContaining({ outcome: 'move', destination: { kind: 'pair_form', base: BASE, pair: PAIR } })]);
        expect(own.precheck.canSwitch).toBe(true);
        const declared = planStoredForms(input([viewFormRow(undefined, { enabled: true })], { pairFix: () => noVersion }));
        expect(declared.forms).toEqual([expect.objectContaining({ outcome: 'hold', cause: 'app_author', refusal: 'no version' })]);
        expect(declared.precheck.canSwitch).toBe(false);
    });
});

describe('[ADR-0159 D7-c] N5: where no pair id can be derived, the refusal is the planner\'s own sentence, with no raw reason code', () => {
    const engineOf = (packages: Array<{ id: string; type?: string; dependencies?: Record<string, string> }>) => ({
        registry: { getAllPackages: () => packages.map((m) => ({ manifest: { version: '1.0.0', ...m } })), getPackage: () => undefined },
    });
    for (const [base, words] of [
        ['com.example.forms.custom', 'is itself a paired customization package'],
        ['Not A Package Id', 'is not a valid package id'],
    ] as const) {
        it(`base '${base}': the sentence names why, in words`, () => {
            const fix = storedFormPairFix(engineOf([]) as never, base);
            expect(fix.ok).toBe(false);
            const refusal = (fix as Extract<PairFixReading, { ok: false }>).refusal;
            expect(refusal).toContain(words);
            expect(refusal).not.toMatch(/base_[a-z_]+/);
        });
    }
});
