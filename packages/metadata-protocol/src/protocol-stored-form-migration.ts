// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # The stored-form ceremony, its read-only half (ADR-0159 D7, card ⑤a)
 *
 * Major 19 retires the three old shapes of a form (a `view` container's
 * `form`, a `formViews` entry, a `viewKind: 'form'` item). A stored row cannot
 * change its type in the stored pass, so the rows that hold a form in an old
 * shape are moved by a ceremony the major's upgrade command runs: convert,
 * then switch, all or nothing (ruling `7142585849` 2 and the addendum
 * `7142658348`). This module is the read-only half: the census of what the
 * ceremony would do, and the precheck that says whether the upgrade may
 * switch. `os migrate stored-forms` (`@objectstack/cli`) prints it; it writes
 * nothing. The move, the fold and the removal are the ceremony's write half,
 * reached only from the upgrade command.
 *
 * ## The population
 *
 * Every active environment row of the `form` and `view` types (both
 * spellings), read as the effective `form` read reads them:
 * `storedFormPlaces` (`protocol-form-reads.ts`), the one reading. Draft `view`
 * rows that carry form content are listed apart (`drafts`) and neither moved
 * nor deleted: no read serves them, and after the upgrade they cannot be
 * published (maintainer ruling `7250982640`). A move names the drafts of the
 * row it moves, left behind (`draftsLeftBehind`).
 *
 * ## Per form name, per package address
 *
 * A form name is resolved at each address that can serve it, as D5 asks
 * "served": each read-only package that ships the name in either type (the
 * base), each writable package that ships it or holds a row of it of its own,
 * and, when no package addresses it and no stored row of it is bound to a
 * package, the environment's own address. Each row is read at the one address
 * its binding names ({@link bindingOf}): a pair's declared override at its
 * base, a row bound to a package at that package, a package-less row at every
 * address of the name. A pair's declared override of a base that ships no
 * form of the name is read at the pair's own address, unless a stored row of
 * the name is bound to that base: the read then serves the override at the
 * base's address, ahead of the bound row, which it serves nowhere, so the
 * override is read there ({@link pairServedAtUnshippedBase}; where two pairs
 * of the base each hold one, only the pair the read serves there, and the
 * other pair's keeps its own address). A row the read serves at another
 * address than the package it is bound to is read at each address that
 * serves it, and classed by the base it stands over there
 * ({@link servedAtAnotherAddress}; ruling record `7254350842`). The rows at
 * an address are taken in
 * the served-row order (`orderedFormRowsAt`, the order the read serves): the
 * first is the served row; the form rows behind it fold into it, and a row
 * behind that holds no form at the name (a list) is left as stored (ruling
 * 3). A plan names every row of it another address reads too, with that
 * address's outcome (`alsoReadAt`).
 *
 * What the address gets ({@link StoredFormAddressPlan}):
 *
 *  - `keep` — the served row is already a stored `form` row at the
 *    destination. The rows behind it fold into it.
 *  - `move` — the served row holds an old-shape form, or a `form` row bound
 *    elsewhere, that is not internal: it moves to the destination with its
 *    body as written (D7-a, D7-b), and the rows behind fold into it. At a
 *    base the destination is the declared `form` override in the base's pair
 *    (`overrides: { package, basedOn }`), and a pair's own stored `view`
 *    override keeps its pair and `basedOn` (nothing to ensure); at a writable
 *    package, that package's own `form` row; at the environment, a
 *    package-less `form` row (`form` allows a runtime create). A row bound to
 *    a read-only package that ships no form of the name, or a pair's override
 *    of a base that ships none, moves into that package's pair as the pair's
 *    own `form` item, declaring no `overrides` (maintainer ruling
 *    `7250977204`, `pair_form`). Where both hold one name, the override is
 *    the served row at the base's address and the bound row folds behind it
 *    (D7-d): one move, into the pair the override stands in.
 *  - `remove` — the served row is an internal record form (ADR-0159 D7, all
 *    three parts: a record-form slot, no `sharing.publicLink`, no
 *    `type: 'form'` action target, and not over a base form that declares a
 *    link). A deletion is per row: a row read at several addresses is removed
 *    only when it is internal at every one of them, and moves at each of them
 *    otherwise. The upgrade removes it, in the run that switches (ruling 3),
 *    with the form rows behind it. A row behind that is the served row at
 *    another address is not one of them: it is not removed with the form in
 *    front of it, and gets what that address gives it (`servedElsewhere`;
 *    D7-e: a row that stands over a linked base is never listed for removal).
 *    Not counted.
 *  - `hold` — the move needs the base's pair and the pair cannot be ensured
 *    (D7-c). Counted: the upgrade does not switch. So does a move whose
 *    destination row the store seals (ADR-0131 D6): every destination but a
 *    declared override is written as an edit of the item a package ships at
 *    the name, and a managed package that ships the name as a `form` item
 *    seals it, so the census holds the row the run could not write
 *    ({@link sealedDestinationHold}). The hold names the cause,
 *    repeats the ensure door's refusal, and gives the action for its cause.
 *    A slot of a pair that more than one plan claims holds too, at every
 *    claimant's address, the row named once ({@link holdContestedPairSlots};
 *    ruling record `7265816895` on #38661). So does a row the read serves at
 *    more than one address, whatever App each is of, where those addresses
 *    would not all move it or all remove it: at each of them
 *    ({@link holdRowsServedApart}); the row behind an internal form left in
 *    place counts as kept at that address (ruling record 7249158572). A row
 *    kept as stored under that ruling is folded, moved or removed at no
 *    address: a plan that would do any of it holds, and lists it apart
 *    ({@link holdChangesToKeptRows}).
 *  - `left_in_place` — nothing moves at the address, and nothing is counted:
 *    the served row carries no form at the name (a list, D7-d: every row of
 *    the name at the address stays as stored; a list alone over a base that
 *    ships the form is reported too), or the served row is internal and a row
 *    behind it declares a link ({@link INTERNAL_AHEAD_OF_LINKED_ROW}), or the
 *    plan would move a form no door serves today (`served_by_no_door`: the
 *    effective `form` read lists no form of the name at the address; the
 *    plan is made first, so a hold it takes part in stands, and its move is
 *    then left in place, whatever package the row is bound to).
 *
 * A body the projection cannot read (D6 rule 7) holds the upgrade wherever it
 * stands (D7-c, `unreadable`), and an address whose served row is one waits
 * on it (`left_in_place`, `served_unreadable`: the hold is counted once, on
 * the row). A name no package ships has the environment's own address only
 * while no stored row of it is bound to a package.
 *
 * ## The fold (D7-d)
 *
 * The body kept is the served one. A folded row carries one thing only: an
 * explicit withdrawal (`formExplicitlyWithdraws`), which the destination takes
 * by keeping its own link and switching it off. Where the kept body names no link
 * there is no switch to carry, and its replacement of the base keeps the
 * address closed already. A withdrawal carried from a row that no layer reads
 * today closes a form that is open today: the plan names it `newlyClosed`.
 *
 * Pure over what the host reads ({@link planStoredForms} is pure over its
 * input): no write, no registry mutation.
 */

import { pairOf, pairsOf, type InstalledManifestLookup, type PairOfRefusal } from '@objectstack/metadata-core';
import { deriveViewContainerObject } from '@objectstack/spec';
import {
    customizationBasePackageId,
    customizationDependencyRange,
    customizationNamespace,
} from '@objectstack/spec/kernel';
import {
    expandViewContainerWithDiagnostics,
    formExplicitlyWithdraws,
    isAggregatedViewContainer,
    projectViewForms,
    publicFormSlug,
} from '@objectstack/spec/ui';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { customizationPairEnsureRefusal, kernelPackageScope, type PairRegistry } from './protocol-customization-package.js';
import {
    acceptsNoSave,
    orderedFormRowsAt,
    readEffectiveForms,
    storedFormPlaces,
    storedFormServingOf,
    unreadableFormRemedy,
    type FormReadHost,
    type OrderedFormRow,
    type StoredFormPlace,
} from './protocol-form-reads.js';
import { shippedFormPairOf } from './protocol-shipped-form-pair.js';
import { protocolHost, type ProtocolHost } from './protocol-host.js';
import { storedFormBodyRefusals, type StoredFormBodyRefusal } from './protocol-stored-form-bodies.js';
import type { ShipsName } from './suite-moved-overlay.js';
import type { ObjectStackProtocolImplementation } from './protocol.js';

// ── The report's shapes ─────────────────────────────────────────────────────

/** One stored row, as the report names it. */
export interface StoredFormRowRef {
    /** The row's `type` column (`view` or `form`, either spelling). */
    readonly type: string;
    /** The row's own `name` column: a container's name, for a container's form. */
    readonly name: string;
    readonly packageId?: string;
    /** The form name the row holds here: the name the read serves it under. */
    readonly form: string;
    /** `expansion` for a container's member, `item` for a row stored under the name. */
    readonly grain: 'item' | 'expansion';
    /** What the row holds at the name: a form, a list, or a body the projection cannot read. */
    readonly holds: 'form' | 'list' | 'unreadable';
    /** The slug of the `sharing.publicLink` the row's form declares, if any. */
    readonly link?: string;
    /** The slug the row's form explicitly withdraws (link kept, a switch `false`), if any. */
    readonly withdraws?: string;
    /** The base the row declares it overrides, when it is a pair's declared override. */
    readonly overrideOf?: string;
}

/** The address a form name is resolved at. */
export type StoredFormAddress =
    | { readonly kind: 'base'; readonly packageId: string }
    | { readonly kind: 'package'; readonly packageId: string }
    | { readonly kind: 'environment' };

/** Where a moved row lands. */
export type StoredFormDestination =
    | { readonly kind: 'pair_override'; readonly base: string; readonly pair: string; readonly basedOn: string }
    /**
     * The pair's own `form` item, declaring no `overrides`: the destination of
     * a row bound to a read-only package that ships no form of the name
     * (maintainer ruling `7250977204`, ADR-0146's precedent for a member the
     * base does not ship).
     */
    | { readonly kind: 'pair_form'; readonly base: string; readonly pair: string }
    | { readonly kind: 'package_form'; readonly packageId: string }
    | { readonly kind: 'environment_form' };

/** Who can remove the cause of a hold (ADR-0159 D7-c). */
export type StoredFormHoldCause =
    /** A cause the administrator removes in the deployment, on the pre-upgrade release. */
    | 'administrator'
    /** A cause only the App's author removes: the deployment stays on the current major until then. */
    | 'app_author'
    /** A base that has no pair in this version (a kernel package). */
    | 'kernel'
    /** A body the projection cannot read (D6 rule 7). */
    | 'unreadable';

/** Why an address moves nothing and counts nothing. */
export type StoredFormLeftReason =
    /** The served row carries no form at the name: every row of the name at the address stays (D7-d). */
    | 'served_no_form'
    /** {@link INTERNAL_AHEAD_OF_LINKED_ROW}. */
    | 'internal_ahead_of_linked_row'
    /** The served row is a body the projection cannot read: the address waits on its hold. */
    | 'served_unreadable'
    /**
     * A form no door serves today is left in place by the upgrade: the
     * effective `form` read lists no form of the name at the address the plan
     * is made at ({@link StoredFormPlanInput.servedToday}). Not a withdrawn
     * form, which the read lists switched off and D7 moves with its switch.
     */
    | 'served_by_no_door';

/** A folded row's withdrawal the destination carries (D7-d). */
export interface StoredFormCarriedWithdrawal {
    /** The kept body's own slug: the address the carried withdrawal switches off. */
    readonly slug: string;
    readonly from: StoredFormRowRef;
}

/** Another address that reads a row of this plan, and what it does there (a package-less row is read at every address of its name). */
export interface StoredFormElsewhere {
    readonly row: StoredFormRowRef;
    readonly address: StoredFormAddress;
    readonly outcome: StoredFormAddressPlan['outcome'];
    /** Whether the row is the served row there. */
    readonly served: boolean;
}

interface StoredFormAddressPlanBase {
    readonly form: string;
    readonly address: StoredFormAddress;
    /** The served row: the one whose body the ceremony keeps or removes. */
    readonly served: StoredFormRowRef;
    /**
     * The other rows of the name at the address that hold a form, in the
     * served-row order: they fold into the served row, or go with its removal.
     * A removal takes no row that is the served row at another address: such
     * a row is listed apart (`servedElsewhere`), never here.
     */
    readonly behind: readonly StoredFormRowRef[];
    /** The rows behind that hold no form at the name (a list, or a body the projection cannot read): the ceremony leaves each as stored (ruling 3). */
    readonly untouched: readonly StoredFormRowRef[];
    /** The rows of this plan that another address reads too, with what that address does. */
    readonly alsoReadAt: readonly StoredFormElsewhere[];
}

/** What the ceremony does with one form name at one address. */
export type StoredFormAddressPlan =
    | (StoredFormAddressPlanBase & {
        readonly outcome: 'keep' | 'move';
        readonly destination: StoredFormDestination;
        /** The withdrawal the destination takes from a folded row, if any. */
        readonly carries?: StoredFormCarriedWithdrawal;
        /** Open today, closed by the carried withdrawal: the administrator switches it on again in Setup. */
        readonly newlyClosed: boolean;
        /** Drafts of the served row, left behind as stored when it moves. */
        readonly draftsLeftBehind?: readonly StoredFormDraft[];
        /**
         * The form rows behind the served row that hold the upgrade where they
         * are served: a held row is folded into no other row (ADR-0159 D7), so
         * each is listed here and not in `behind`, and takes no part in the fold.
         */
        readonly heldApart?: readonly StoredFormRowRef[];
    })
    | (StoredFormAddressPlanBase & {
        readonly outcome: 'remove';
        /** The object the record form is of. */
        readonly object?: string;
        /** Whether that object declares `fieldGroups` (New and Edit follow them after the removal). */
        readonly objectHasFieldGroups: boolean;
        /**
         * The form rows behind the removed form that are the served row at
         * another address. None is removed with it: each gets what that
         * address gives it, which `alsoReadAt` names (ADR-0159 D7-e).
         */
        readonly servedElsewhere?: readonly StoredFormRowRef[];
    })
    | (StoredFormAddressPlanBase & {
        readonly outcome: 'hold';
        readonly cause: StoredFormHoldCause;
        /**
         * Why the row holds: the ensure door's own refusal, repeated; or, for a
         * hold the planner gives, the slot it would claim with another plan or
         * the addresses that serve it and what each would do with it.
         */
        readonly refusal: string;
        /** The action for the cause. */
        readonly action: string;
        /**
         * The form rows behind the served row kept as stored under ruling
         * record 7249158572 at another address: listed here and not in
         * `behind`, since no plan folds or removes them ({@link holdChangesToKeptRows}).
         */
        readonly heldApart?: readonly StoredFormRowRef[];
    })
    | (StoredFormAddressPlanBase & {
        readonly outcome: 'left_in_place';
        readonly reason: StoredFormLeftReason;
    });

/** A row that holds the upgrade: the precheck's one entry shape. */
export interface StoredFormHold {
    readonly row: StoredFormRowRef;
    /** The base whose pair the move needs; absent for an unreadable body and for a hold the planner gives (a contested slot, a row served apart). */
    readonly base?: string;
    readonly cause: StoredFormHoldCause;
    readonly refusal: string;
    readonly action: string;
}

/** The census `os migrate stored-forms` prints. */
export interface StoredFormCensus {
    /** One plan per form name and address, ordered by name then address. */
    readonly forms: readonly StoredFormAddressPlan[];
    /** Every stored `view` body the projection cannot read, each holding the upgrade. */
    readonly unreadable: readonly StoredFormHold[];
    /**
     * Draft `view` rows that carry form content in an old shape: no read
     * serves them, the ceremony neither moves nor deletes them, and after the
     * upgrade they cannot be published (maintainer ruling `7250982640`).
     */
    readonly drafts: readonly StoredFormDraft[];
    /** A public slug declared by more than one form name across the stored rows (a retired form and its successor, say). */
    readonly sharedSlugs: readonly { readonly slug: string; readonly forms: readonly string[] }[];
    readonly precheck: StoredFormPrecheck;
    /**
     * [ADR-0159 D2] Every body the protocol-19 `form` schema refuses: one the
     * run would write, which refuses the run (nothing is written), or a stored
     * `form` row the census keeps, which the runtime serves invalid
     * (`protocol-stored-form-bodies.ts`). Set by {@link listStoredForms};
     * absent from the pure plan, which reads no schema.
     */
    readonly bodyRefusals?: readonly StoredFormBodyRefusal[];
}

/** A draft row the report names. */
export interface StoredFormDraft {
    readonly type: string;
    readonly name: string;
    readonly packageId?: string;
}

/** Whether the upgrade may switch: it does when no row holds it (ruling 2). */
export interface StoredFormPrecheck {
    readonly canSwitch: boolean;
    readonly holds: readonly StoredFormHold[];
    /** The counts per outcome, for the one-line summary. */
    readonly counts: Readonly<Record<StoredFormAddressPlan['outcome'], number>>;
}

// ── The planner's input ─────────────────────────────────────────────────────

/** One package's form of a name, as the registry ships it (either type, through the projection). */
export interface ShippedForm {
    readonly packageId: string;
    readonly writable: boolean;
    readonly form: Record<string, unknown> | undefined;
}

/** Whether the base's pair can be ensured for the move, and if not, why. */
export type PairFixReading =
    | { readonly ok: true; readonly pair: string; readonly basedOn: string }
    | {
        readonly ok: false;
        readonly cause: PairHoldCause;
        readonly refusal: string;
        readonly app?: string;
        /** The per-package pair an earlier version created that holds the namespace (ADR-0146 D3, merge question 12). */
        readonly earlierPair?: boolean;
        /**
         * The pair the door would ensure, where the only refusal is the base
         * recording no version: a declared override has no `basedOn` to
         * declare, while the pair's own `form` item declares none and moves
         * (N14).
         */
        readonly pairWithoutBasedOn?: string;
    };

/** The hold causes the pair door's refusal can carry. */
export type PairHoldCause = Exclude<StoredFormHoldCause, 'unreadable'>;

/** Everything {@link planStoredForms} reads: pure data and pure lookups. */
export interface StoredFormPlanInput {
    readonly places: readonly StoredFormPlace[];
    readonly installed: InstalledManifestLookup;
    /** The packages that ship `name` as a form, in either type. */
    readonly shippedForms: (name: string) => readonly ShippedForm[];
    readonly isWritable: (packageId: string) => boolean;
    /** Every name a `type: 'form'` action opens, anywhere it is declared. */
    readonly actionTargets: ReadonlySet<string>;
    readonly pairFix: (base: string) => PairFixReading;
    /**
     * [ADR-0131 D6] The managed packages that ship `name` as a `form` item,
     * where the store seals a `form` row of the name against a write as that
     * item's edit; `[]` where it does not. Read as the run's write meets it
     * ({@link storedFormSealedShippers}).
     */
    readonly sealedFormShippers: (name: string) => readonly string[];
    /**
     * Whether the effective `form` read the doors take their candidates from
     * ({@link readEffectiveForms}) lists a form of `name` at `packageId` today
     * (`undefined`: the environment's own address).
     */
    readonly servedToday: (name: string, packageId: string | undefined) => boolean;
    readonly objectHasFieldGroups: (object: string) => boolean;
    /**
     * The stored `view` bodies the projection cannot read. `action`: the way
     * out for the body's own shape ({@link unreadableFormRemedy}), which the
     * census always gives; without it, the cause's own.
     */
    readonly unreadable: readonly { readonly type: string; readonly name: string; readonly packageId?: string; readonly reason: string; readonly links: readonly string[]; readonly action?: string }[];
    readonly drafts?: readonly StoredFormDraft[];
    /**
     * The packages that ship an item of `name` in the `view` type, a list or
     * a form in the old shape: the reading the served `view` list takes of
     * the name, which {@link servedAtAnotherAddress} asks as that list does.
     */
    readonly shipsView: (name: string) => readonly string[];
}

// ── The rules ───────────────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

/** The slug of the `sharing.publicLink` a form declares, switched on or off. */
function linkOf(form: unknown): string | undefined {
    const sharing = isRecord(form) ? form.sharing : undefined;
    const link = isRecord(sharing) ? sharing.publicLink : undefined;
    return typeof link === 'string' && link !== '' ? publicFormSlug(link) : undefined;
}

/** The base a stored body declares it overrides. */
function declaredOverrideOf(body: unknown): string | undefined {
    const overrides = isRecord(body) ? body.overrides : undefined;
    const pkg = isRecord(overrides) ? overrides.package : undefined;
    return typeof pkg === 'string' && pkg !== '' ? pkg : undefined;
}

/**
 * [ADR-0159 D7] The record-form slots a stored `view` row puts a form in,
 * named as the read serves them: the container's default `form`, its
 * `formViews.default` and `formViews.create`, an item with `isDefault: true`,
 * and any form named `OBJECT.create` — the record-form slots ADR-0159 D1
 * names. The expansion is the spec's own, so the names are the served ones.
 */
function recordSlotNames(body: unknown): Set<string> {
    const out = new Set<string>();
    if (!isRecord(body)) return out;
    if (isAggregatedViewContainer(body)) {
        const object = deriveViewContainerObject(body);
        if (object === undefined) return out;
        let expanded: ReturnType<typeof expandViewContainerWithDiagnostics>;
        try {
            expanded = expandViewContainerWithDiagnostics(object, body);
        } catch {
            return out;
        }
        for (const item of expanded.items) {
            if (item.viewKind !== 'form') continue;
            if (item.isDefault === true || item.name === `${object}.create`) out.add(item.name);
        }
        for (const key of ['default', 'create']) {
            const entry = isRecord(body.formViews) ? body.formViews[key] : undefined;
            if (!isRecord(entry)) continue;
            const renamed = expanded.collisions.find((c) => c.viewKind === 'form' && c.key === key)?.renamedTo;
            out.add(renamed ?? `${object}.${key}`);
        }
        return out;
    }
    const name = typeof body.name === 'string' ? body.name : undefined;
    if (body.viewKind === 'form' && name !== undefined) {
        const projected = projectViewForms(body).forms.find((f) => f.name === name);
        const object = typeof projected?.object === 'string' ? projected.object : undefined;
        if (body.isDefault === true || (object !== undefined && name === `${object}.create`)) out.add(name);
    }
    return out;
}

function rowRef(row: OrderedFormRow, form: string): StoredFormRowRef {
    const { place, holding } = row;
    const item = holding.kind === 'form' ? holding.item : undefined;
    const link = linkOf(item);
    const withdraws = item === undefined ? undefined : formExplicitlyWithdraws(item);
    return {
        type: place.entry.type,
        name: place.entry.name,
        ...(place.packageId !== undefined ? { packageId: place.packageId } : {}),
        form,
        grain: place.grain,
        holds: holding.kind === 'form' ? 'form' : holding.reason,
        ...(link !== undefined ? { link } : {}),
        ...(withdraws !== undefined ? { withdraws } : {}),
        ...(row.overrideOf !== undefined ? { overrideOf: row.overrideOf } : {}),
    };
}

type Binding =
    | { readonly kind: 'packageless' }
    /**
     * `unshipped`: the row is bound to a read-only package that ships no form
     * of the name (`packageId` is that package), or is a pair's declared
     * override of a base that ships none (`packageId` is the pair). Its
     * destination is the pair's own `form` item (maintainer ruling `7250977204`).
     */
    | { readonly kind: 'at'; readonly packageId: string; readonly unshipped?: { readonly base: string } }
    /** Read at each of `at`, the addresses that serve the row today ({@link servedAtAnotherAddress}). */
    | { readonly kind: 'elsewhere'; readonly at: readonly string[] };

/**
 * The one address a row of `name` is read at (ADR-0159 D7-d): `packageless`
 * for a row bound to no package (read at every address of the name), the
 * base for a pair's declared override of a base, the package for a row bound
 * to a writable package or to a read-only package that ships the name. A row
 * bound to a read-only package that ships no form of the name, or a pair's
 * declared override of a base that ships none, is read at the package it is
 * bound to (the read seats a slot for every package a stored row is bound
 * to), and is marked `unshipped`: its destination is the pair's own `form`
 * item (maintainer ruling `7250977204`). One such override is read at its
 * base instead, where a stored row seats that address
 * ({@link pairServedAtUnshippedBase}, applied over the name's bindings).
 */
function bindingOf(
    place: StoredFormPlace,
    name: string,
    input: Pick<StoredFormPlanInput, 'installed' | 'isWritable'>,
    shipsReadOnly: (packageId: string, name: string) => boolean,
): Binding {
    if (place.packageId === undefined) return { kind: 'packageless' };
    const base = declaredOverrideOf(place.entry.data);
    if (base !== undefined && base !== place.packageId && pairsOf(base, input.installed).includes(place.packageId)) {
        return shipsReadOnly(base, name) ? { kind: 'at', packageId: base } : { kind: 'at', packageId: place.packageId, unshipped: { base } };
    }
    if (input.isWritable(place.packageId)) return { kind: 'at', packageId: place.packageId };
    return shipsReadOnly(place.packageId, name)
        ? { kind: 'at', packageId: place.packageId }
        : { kind: 'at', packageId: place.packageId, unshipped: { base: place.packageId } };
}

/**
 * [ADR-0159 D7; ruling record 7254350842 on #37111] The rows of `name` the
 * read serves at another address than the package each is bound to, with
 * those addresses: THE one place this case is decided. The question is put
 * to the served-row order at every package that ships the form
 * (`orderedFormRowsAt` asked with `ships`; `suite-moved-overlay.ts` has the
 * rule), so a row two of them serve is read at both, and where the read
 * serves neither of two rows that could each follow the name, neither is
 * here: each keeps its own address.
 *
 * Such a row is classed by the base it stands over at each address (D7-b)
 * and takes the destination D7 gives a row bound to that base, with D7-c's
 * hold where its pair cannot be ensured; D7-e is unchanged, and ruling
 * `7250977204` stands for every row its premise holds for.
 */
function servedAtAnotherAddress(
    holding: readonly StoredFormPlace[],
    name: string,
    formShippers: readonly string[],
    installed: InstalledManifestLookup,
    ships: ShipsName,
): Map<StoredFormPlace, string[]> {
    const out = new Map<StoredFormPlace, string[]>();
    for (const shipper of formShippers) {
        for (const row of orderedFormRowsAt(holding, name, shipper, installed, undefined, ships)) {
            if (row.moved !== undefined) out.set(row.place, [...(out.get(row.place) ?? []), shipper]);
        }
    }
    return out;
}

/**
 * [ADR-0159 D7-d; maintainer ruling `7250977204`] A pair's declared override
 * of a base that ships no form of the name, where a stored row of the name
 * is bound to that base: THE one place this case is decided. It answers the
 * pair whose overrides are read at the base's address, or `undefined` when
 * none is.
 *
 * The read seats a slot for every package a stored row is bound to
 * (`mergePackageAwareOverlay`), and at that slot the served-row order tries
 * the pair's declared override first, whether or not the base ships the name
 * (`isServedOverrideRowOf` does not ask). So the override is the row served
 * at the base's address, and the row bound to the base is served nowhere.
 * Read at the base's address, the override is the served row there, the
 * bound row folds behind it, and one move goes to the pair's own `form`
 * item. Read apart, at two addresses, each row would move there, and the
 * ceremony would serve a body the read does not serve today (D7-d).
 *
 * Only the pair the order serves at the base's address is read there, with
 * every override of the base it holds at the name (a `form` row ahead of a
 * `view` row, as the order has them). The App's pair and an earlier
 * per-package pair can each hold one: the second pair's is not served at the
 * base, and stays at its own pair's address, where the read serves it. With
 * no stored row bound to the base, nothing seats its address, and every such
 * override stays at its own pair's.
 */
function pairServedAtUnshippedBase(
    places: readonly StoredFormPlace[],
    name: string,
    base: string,
    installed: InstalledManifestLookup,
): string | undefined {
    if (!places.some((place) => place.packageId === base && place.holds.has(name))) return undefined;
    // The served-row order at the base's address, over every stored row: the read's own order.
    const [first] = orderedFormRowsAt(places, name, base, installed);
    return first !== undefined && first.overrideOf === base ? first.place.packageId : undefined;
}

/**
 * [ADR-0159 D7-d] The row the read serves at `packageId`'s address, where
 * that row is one the plan reads at other addresses and not at this one:
 * THE one place this case is decided. It answers that row, or `undefined`
 * when the address's served row is one of its own.
 *
 * The plan keeps each row to the addresses its binding names, so at the
 * address of a package a row is bound to it orders the rows bound there
 * alone. D7-d finds the served row among every stored row at the address:
 * where the read's own order there is headed by a row the plan reads
 * elsewhere ({@link servedAtAnotherAddress}), every row bound to this
 * address stands behind it and is served nowhere today. Such a row folds
 * behind that row where that row is planned, and the address gets no plan
 * of its own: a body the read does not serve today is never served by the
 * ceremony.
 *
 * `layer` is the row the package's per-package layer reads today: the first
 * row of the order that is not the pair's override. A withdrawal carried
 * from it closes its name today ({@link foldOf}); one carried from another
 * row bound to the address is read by no layer.
 */
function servedAheadFromElsewhere(
    places: readonly StoredFormPlace[],
    name: string,
    packageId: string,
    bindings: ReadonlyMap<StoredFormPlace, Binding>,
    installed: InstalledManifestLookup,
    ships: ShipsName,
): { readonly at: readonly string[]; readonly layer: StoredFormPlace | undefined } | undefined {
    // The served-row order at the address, over every stored row: the read's own order.
    const order = orderedFormRowsAt(places, name, packageId, installed, undefined, ships);
    const binding = order[0] === undefined ? undefined : bindings.get(order[0].place);
    if (binding?.kind !== 'elsewhere' || binding.at.includes(packageId)) return undefined;
    return { at: binding.at, layer: order.find((row) => row.overrideOf === undefined)?.place };
}

/**
 * [ADR-0159 D7-d; maintainer ruling 「两行都不动,写进报告」, ruling record
 * 7249158572 on #37111] An internal record form is the served row, and a row
 * behind it at the same address declares a `sharing.publicLink`, switched on
 * or off: THE one place this case is decided. Neither row moves and no row of
 * the name is deleted; the report names both as left in place (the internal
 * form is not removed because a row with a public link stands behind it), and
 * the upgrade is not held — a "not counted" kind beside the two of ruling
 * 7136809727 and the one ADR-0159 adds, on the same whole-name-left branch.
 *
 * The ruling answers the package-less row behind; the predicate is wider (any
 * linked row behind, e.g. a base-bound one behind an internal pair override),
 * which is ADR-0159 D7-d's own reading of that ruling, open to correction.
 * Narrowing it would send those shapes to the removal branch, which deletes
 * the row that holds the address closed.
 *
 * Whatever the answer, the address answers `404` on both doors before and
 * after the ceremony: the served internal row serves no link, and a body not
 * served today is never served by the ceremony.
 */
export const INTERNAL_AHEAD_OF_LINKED_ROW = {
    /** Whether the case applies: the served row is internal, and a row behind it declares a link. */
    applies: (servedIsInternal: boolean, behind: readonly StoredFormRowRef[]): boolean =>
        servedIsInternal && behind.some((row) => row.link !== undefined),
    /** What the address gets: option D, left in place and not counted. */
    outcome: 'left_in_place' as const,
    reason: 'internal_ahead_of_linked_row' as const,
};

/**
 * [ADR-0159 D7-c] The action an administrator reads for a hold's cause.
 * `contested`: the hold of a pair's slot that more than one plan claims
 * ({@link holdContestedPairSlots}), for a row read at two addresses or for
 * a slot other rows claim too; `kept`, the hold of a plan that would change a
 * row kept as stored at another address ({@link holdChangesToKeptRows}),
 * worded as the slot's where `app` is given.
 */
export function storedFormHoldAction(
    cause: StoredFormHoldCause,
    detail: {
        base?: string; pair?: string; app?: string; earlierPair?: boolean; contested?: 'two_addresses' | 'slot' | 'kept';
        /**
         * Where a held row is served, when that is not packages of one App that
         * can be read: the Apps that can be read, the bases whose App cannot be,
         * the packages this environment writes, and whether the environment's
         * own address is among them.
         */
        apps?: StoredFormServedApps;
    } = {},
): string {
    switch (cause) {
        case 'administrator':
            // [maintainer ruling 7250982640] The earlier per-package pair: no
            // command on this release re-identifies it, so nothing clears it here.
            if (detail.earlierPair === true) {
                return 'The row holds the upgrade until the paired customization package an earlier version created is re-identified as'
                    + ' the App\'s pair (ADR-0146 D3, merge question 12), and no command on this release does that. The row keeps answering'
                    + ' as it does today meanwhile.';
            }
            return `Remove the cause the refusal names on this release, then run the upgrade command again: the row then moves`
                + `${detail.pair !== undefined ? ` into '${detail.pair}'` : ' into the base\'s paired customization package'} with its body as written.`;
        case 'app_author':
            // The slot case and a row served apart: no exit was measured, so the
            // action promises none (step 4 of #38661; ruling 7250982640's precedent).
            if (detail.contested === 'kept' && detail.apps !== undefined) {
                // The row the precheck names is served at the plan's address only; the kept row is kept at another.
                return `The addresses this cause spans are ${servedAppsWords(detail.apps)}, so no one App's author can remove it alone.`
                    + ` ${NO_MEASURED_EXIT}`;
            }
            if (detail.contested !== undefined && detail.apps !== undefined) {
                return `This row is served at ${servedAppsWords(detail.apps)}, so no one App's author can remove this cause alone.`
                    + ` ${NO_MEASURED_EXIT}`;
            }
            if (detail.contested === 'slot' || detail.contested === 'kept') {
                return `The cause is in the App${detail.app !== undefined ? ` '${detail.app}'` : ''}, its author's to remove. ${NO_MEASURED_EXIT}`;
            }
            if (detail.contested === 'two_addresses') {
                // Measured (step 8 of #38661): a row read at two packages of one App is read at one once only one of them ships the form.
                return `Only the author of the App${detail.app !== undefined ? ` '${detail.app}'` : ''} can remove this cause. The deployment stays on`
                    + ' the release it is running until the App ships the form from one of these packages only: the row is then read at that'
                    + ' address alone and takes what that address gives it. Every address keeps answering as it does today meanwhile.';
            }
            return `Only the author of the App${detail.app !== undefined ? ` '${detail.app}'` : ''} can remove this cause. The deployment stays on`
                + ' the release it is running until the App ships a version without it; the row keeps closing what it closes today meanwhile.';
        case 'kernel':
            return `'${detail.base ?? 'The base'}' is a kernel package and has no paired customization package in this version, so no action`
                + ' moves the row: report it to the platform maintainers before upgrading.';
        case 'unreadable':
            // The plan's own words, where no caller read the body: {@link listStoredForms} gives each row its steps.
            return 'Correct the form content by hand and save it before you delete anything. On protocol 19, save each form as its own form'
                + ' item in a package that accepts saves (PUT /api/v1/meta/form/OBJECT.KEY?package=PACKAGE), then save the view again without'
                + ' its form content, or delete it where it serves no list view. On 18.x, save the view again with its form content repaired (a'
                + ' `form` or `formViews` entry that is an object). Then run the upgrade command again.';
    }
}

/** The sentence of an action whose cause has no measured exit. */
const NO_MEASURED_EXIT = 'No action on this release clears it, and no exit from it was measured. The deployment stays on the release it is'
    + ' running, and every address keeps answering as it does today meanwhile.';

/** Where a held row is served, when that is not packages of one App that can be read. */
export interface StoredFormServedApps {
    readonly named: readonly string[];
    readonly unreadable: readonly string[];
    readonly writable: readonly string[];
    readonly environment: boolean;
}

function servedAppsWords(apps: StoredFormServedApps): string {
    const quoted = (ids: readonly string[]): string => ids.map((id) => `'${id}'`).join(' and ');
    return [
        ...(apps.named.length > 0 ? [`packages of ${apps.named.length > 1 ? 'the Apps' : 'the App'} ${quoted(apps.named)}`] : []),
        ...(apps.unreadable.length > 0 ? [`${quoted(apps.unreadable)}, whose App cannot be read`] : []),
        ...(apps.writable.length > 0 ? [`${quoted(apps.writable)}, which this environment writes`] : []),
        ...(apps.environment ? ['the environment'] : []),
    ].join(', and ');
}

/** A row as a refusal names it. */
function rowWords(row: StoredFormRowRef): string {
    return `${row.type} row '${row.name}'${row.packageId !== undefined ? ` bound to '${row.packageId}'` : ' bound to no package'}`;
}

/** An address as a refusal names it. */
function addressWords(address: StoredFormAddress): string {
    return address.kind === 'environment' ? 'the environment' : `'${address.packageId}'`;
}

/** The App a base is of, where its pair id can be read; `undefined` for a base whose App cannot be read. */
function appAt(
    address: StoredFormAddress & { kind: 'base' },
    pairFix: StoredFormPlanInput['pairFix'],
    installed: InstalledManifestLookup,
): string | undefined {
    const fix = pairFix(address.packageId);
    // A base whose pair the ensure door refuses still has the App's pair id
    // where its App can be read: the address is then of that App all the same.
    const pair = fix.ok ? fix.pair : (() => { const id = pairOf(address.packageId, installed); return id.ok ? id.value : undefined; })();
    return pair === undefined ? undefined : customizationBasePackageId(pair) ?? undefined;
}

/** Turns a plan into a hold, with the refusal and action given (the App author's cause unless another is given). */
function holdPlan(
    plans: { plan: StoredFormAddressPlan; rows: readonly OrderedFormRow[] }[],
    index: number,
    refusal: string,
    action: string,
    cause: StoredFormHoldCause = 'app_author',
): void {
    const { plan, rows } = plans[index]!;
    plans[index] = {
        plan: {
            form: plan.form, address: plan.address, served: plan.served, behind: plan.behind, untouched: plan.untouched, alsoReadAt: plan.alsoReadAt,
            outcome: 'hold', cause, refusal, action,
        },
        rows,
    };
}

/**
 * [ADR-0159 D7; maintainer ruling 「A 拦住升级·同类全覆盖」, ruling record
 * 7265816895 on #38661] A slot of a pair that more than one plan of a name
 * claims: THE one place this case is decided. A pair holds one row of a type
 * and name, and a row declares one base (ADR-0146 D2), so no claimant has a
 * destination. Each claimant's plan holds the upgrade instead, and the
 * precheck names each claimant's row once: a row the read serves at two
 * addresses of one App (its two plans claim the App's one pair), and two rows
 * whose plans each land in one pair. Nothing moves, and every address answers
 * as it does today. A row the read serves at two addresses that would treat
 * it differently is {@link holdRowsServedApart}'s.
 *
 * The cause is the App author's (`app_author`): no administrator's exit that
 * leaves every address's answer as it is was measured. One exit was measured,
 * for one row read at two addresses of one App with no other row at the
 * slot: once the App ships the form from one of those packages only, the row
 * is read at that address alone and takes what that address gives it. Every
 * other slot's action names no exit. A row one of whose plans already holds
 * elsewhere is named by that hold, not a second time. No new cause, plan kind
 * or "not counted" kind comes with it.
 */
function holdContestedPairSlots(
    name: string,
    plans: { plan: StoredFormAddressPlan; rows: readonly OrderedFormRow[] }[],
    holds: StoredFormHold[],
): void {
    // A slot is a pair's one row of the name: a declared override or the pair's
    // own `form` item, and the pair's own row read at the pair's own address
    // (a writable package's `form` row, declaring no `overrides`) as well.
    const slotOf = (plan: StoredFormAddressPlan): string | undefined => {
        if (plan.outcome !== 'keep' && plan.outcome !== 'move') return undefined;
        const { destination } = plan;
        if (destination.kind === 'pair_override' || destination.kind === 'pair_form') return destination.pair;
        if (destination.kind === 'package_form' && customizationBasePackageId(destination.packageId) !== null) return destination.packageId;
        return undefined;
    };
    const bySlot = new Map<string, number[]>();
    plans.forEach(({ plan }, index) => {
        const slot = slotOf(plan);
        if (slot !== undefined) bySlot.set(slot, [...(bySlot.get(slot) ?? []), index]);
    });
    for (const [pair, claimants] of bySlot) {
        if (claimants.length < 2) continue;
        // The rows held at this slot, each with the plans of it that claim the slot.
        const held = new Map<StoredFormPlace, { row: StoredFormRowRef; plans: number[] }>();
        for (const index of claimants) {
            const { plan, rows } = plans[index]!;
            const entry = held.get(rows[0]!.place) ?? { row: plan.served, plans: [] };
            entry.plans.push(index);
            held.set(rows[0]!.place, entry);
        }
        for (const [place, { row, plans: served }] of held) {
            const at = served.map((index) => plans[index]!.plan.address);
            const others = [...held].filter(([other]) => other !== place).map(([, entry]) => entry.row);
            const refusal = (at.length > 1
                ? `The read serves ${rowWords(row)} at ${at.map(addressWords).join(' and ')}, and a move into '${pair}' under the name '${name}' is planned for it at more than one of them.`
                : `${rowWords(row)} ${plans[served[0]!]!.plan.outcome === 'keep' ? 'already stands in' : 'would move into'} '${pair}' under the name '${name}'.`)
                + (others.length > 0 ? ` The same slot is claimed for ${others.map(rowWords).join(' and ')}.` : '')
                + ' A pair holds one row of a type and name, and a row declares one base (ADR-0146 D2), so no destination can be given.';
            const app = customizationBasePackageId(pair) ?? undefined;
            // The two-address exit was measured for one row alone at the slot (step 8 of #38661); with another
            // row claiming it too, the slot's sentence, which names no exit.
            // ...and only where no address outside the slot serves the row too (then it is not read at one address alone).
            const servedOutside = plans.some(({ rows }, index) => !served.includes(index) && rows[0]?.place === place);
            const action = storedFormHoldAction('app_author', { contested: at.length > 1 && others.length === 0 && !servedOutside ? 'two_addresses' : 'slot', ...(app !== undefined ? { app } : {}) });
            for (const index of served) holdPlan(plans, index, refusal, action);
            // A row one of whose plans already holds elsewhere (the pair door) is named by that hold, not a second time.
            const namedElsewhere = plans.some(({ plan, rows }, index) => !served.includes(index) && plan.outcome === 'hold' && rows[0]?.place === place);
            if (!namedElsewhere) holds.push({ row, cause: 'app_author', refusal, action });
        }
    }
}

/**
 * [ADR-0159 D7, D7-d, D7-e; ruling record 7265816895 on #38661] A stored row
 * the read serves at more than one address, where those addresses would not
 * all do the same to it: THE one place this case is decided. It is decided
 * per stored row over every address that serves it, whatever App each
 * address is of: a move or a removal takes the row away from every address
 * that serves it, so it is planned only where every such address would move
 * the row (each into its own destination) or every one would remove it. Where
 * one would move or remove it and another keeps it (an internal form left in
 * place ahead of a linked row, ruling record 7249158572; a row already at its
 * destination; a plan that holds, a base whose App cannot be read among
 * them), or one would move it and another remove it, every plan of the row
 * holds the upgrade, nothing is moved or removed, and every address answers
 * as it does today. The precheck names the row once, with every address,
 * unless one of its plans already holds and names it.
 *
 * Where a plan of the row already holds (the pair door, or a contested
 * slot), the other plans wait on that hold: they take its cause and its
 * action, and the refusal names the address it stands at; clearing it is
 * what lets the row be planned again. Otherwise the cause is the App
 * author's (`app_author`) and no exit was measured: the action names the App
 * where every address is a base of one App that can be read, and otherwise
 * says where the row is served (each App that can be read, each base whose
 * App cannot be, each package this environment writes) and promises nothing.
 */
function holdRowsServedApart(
    name: string,
    plans: { plan: StoredFormAddressPlan; rows: readonly OrderedFormRow[] }[],
    holds: StoredFormHold[],
    pairFix: StoredFormPlanInput['pairFix'],
    installed: InstalledManifestLookup,
): void {
    // Every row of the name with the plans that serve it, and the plans that
    // keep it behind an internal form they leave in place (ruling record
    // 7249158572, 「两行都不动」: both rows stay, so that address keeps the row
    // behind as it keeps the one it serves; the seat's reading, with 7265816895).
    const byRow = new Map<StoredFormPlace, { index: number; behind: boolean }[]>();
    const add = (place: StoredFormPlace, entry: { index: number; behind: boolean }): void => {
        byRow.set(place, [...(byRow.get(place) ?? []), entry]);
    };
    plans.forEach(({ plan, rows }, index) => {
        const place = rows[0]?.place;
        if (place !== undefined) add(place, { index, behind: false });
        if (plan.outcome === 'left_in_place' && plan.reason === INTERNAL_AHEAD_OF_LINKED_ROW.reason) {
            for (const row of rows.slice(1)) if (row.holding.kind === 'form') add(row.place, { index, behind: true });
        }
    });
    const words: Record<StoredFormAddressPlan['outcome'], string> = {
        move: 'moved', remove: 'removed', keep: 'kept as it is', left_in_place: 'kept as it is', hold: 'held',
    };
    // What each plan did before this pass, and the rows each hold is for: a plan
    // held here for one row (a row kept behind its internal form, say) is no
    // hold of another row's, which waits only on a hold taken for itself.
    const before = plans.map(({ plan }) => plan.outcome);
    const heldFor = new Map<number, Set<StoredFormPlace>>();
    plans.forEach(({ plan, rows }, index) => {
        if (plan.outcome === 'hold' && rows[0] !== undefined) heldFor.set(index, new Set([rows[0].place]));
    });
    for (const [place, entries] of byRow) {
        if (entries.length < 2) continue;
        // A row kept behind counts as left in place there, whatever that plan serves or holds for.
        const outcomeOf = ({ index, behind }: { index: number; behind: boolean }): StoredFormAddressPlan['outcome'] => {
            if (heldFor.get(index)?.has(place) === true) return 'hold';
            return behind ? 'left_in_place' : before[index]!;
        };
        const outcomes = entries.map(outcomeOf);
        if (!outcomes.some((outcome) => outcome === 'move' || outcome === 'remove')) continue;
        if (outcomes.every((outcome) => outcome === 'move') || outcomes.every((outcome) => outcome === 'remove')) continue;
        const involved = [...new Set(entries.map((e) => e.index))];
        const held = involved.filter((index) => plans[index]!.plan.outcome !== 'hold');
        for (const index of involved) heldFor.set(index, new Set([...(heldFor.get(index) ?? []), place]));
        const at = entries.map((e) => plans[e.index]!.plan.address);
        const servedEntry = entries.find((e) => !e.behind);
        const row = servedEntry !== undefined ? plans[servedEntry.index]!.plan.served : rowRefOf(plans[entries[0]!.index]!.rows, place, name);
        const keptBehind = entries.filter((e) => e.behind).map((e) => addressWords(plans[e.index]!.plan.address));
        const byWord = new Map<string, string[]>();
        entries.forEach((entry, i) => {
            const word = entry.behind && outcomes[i] === 'left_in_place' ? 'kept as it is behind the internal form left in place' : words[outcomes[i]!];
            byWord.set(word, [...(byWord.get(word) ?? []), addressWords(plans[entry.index]!.plan.address)]);
        });
        const servedAt = entries.filter((e) => !e.behind).map((e) => addressWords(plans[e.index]!.plan.address));
        const refusal = `The read serves ${rowWords(row)} at ${servedAt.join(' and ')}`
            + (keptBehind.length > 0 ? `, and keeps it behind the internal form left in place at ${keptBehind.join(' and ')},` : '')
            + ` under the name '${name}': it would be`
            + ` ${[...byWord].map(([word, addresses]) => `${word} at ${addresses.join(' and ')}`).join(', and ')}.`
            + ' A move or a removal takes the row from every address that serves it, so it is planned only where every one of them would do the same.'
            + (keptBehind.length > 0 ? ` Under ruling 7249158572 both rows stay where an internal form is left in place ahead of it, at ${keptBehind.join(' and ')}.` : '');
        const waitsOn = entries.find((_entry, i) => outcomes[i] === 'hold');
        // Clearing that hold lets the row be planned only where every other address would move it, as the hold's own plan
        // would then (measured for two addresses); otherwise the row would still be served apart, and the hold's action
        // says more than was measured.
        const clearsWithIt = waitsOn !== undefined && entries.every((e, i) => e.index === waitsOn.index || outcomes[i] === 'move');
        if (waitsOn !== undefined && clearsWithIt) {
            if (held.length === 0) continue;
            // Another plan of the row already holds: this one waits on that hold, its cause and its action.
            const holding = plans[waitsOn.index]!.plan as StoredFormAddressPlan & { outcome: 'hold' };
            const waiting = `${refusal} It holds at ${addressWords(holding.address)}, so it is planned at none of them until that hold is cleared: ${holding.refusal}`;
            for (const index of held) holdPlan(plans, index, waiting, holding.action, holding.cause);
            continue;
        }
        const { apps, oneApp } = servedAppsAt(at, pairFix, installed);
        // The exit step 8 measured is for a row served (not kept behind) at two packages of one App.
        const measured = oneApp !== undefined && outcomes.includes('move') && keptBehind.length === 0 && waitsOn === undefined;
        const action = storedFormHoldAction('app_author', oneApp !== undefined
            ? { contested: measured ? 'two_addresses' : 'slot', app: oneApp }
            : { contested: 'slot', apps });
        for (const index of held) holdPlan(plans, index, refusal, action);
        if (waitsOn === undefined) holds.push({ row, cause: 'app_author', refusal, action });
    }
}

/** The Apps, unreadable bases, writable packages and environment among `at`, and the one App where every address is a base or pair of it. */
function servedAppsAt(
    at: readonly StoredFormAddress[],
    pairFix: StoredFormPlanInput['pairFix'],
    installed: InstalledManifestLookup,
): { apps: StoredFormServedApps; oneApp?: string } {
    const named = new Set<string>();
    const unreadable: string[] = [];
    const writable: string[] = [];
    let environment = false;
    for (const address of at) {
        if (address.kind === 'environment') environment = true;
        else if (address.kind === 'package') {
            const app = customizationBasePackageId(address.packageId);
            if (app !== null) named.add(app);
            else if (!writable.includes(address.packageId)) writable.push(address.packageId);
        } else {
            const app = appAt(address, pairFix, installed);
            if (app !== undefined) named.add(app);
            else if (!unreadable.includes(address.packageId)) unreadable.push(address.packageId);
        }
    }
    const oneApp = named.size === 1 && unreadable.length === 0 && writable.length === 0 && !environment ? [...named][0] : undefined;
    return { apps: { named: [...named], unreadable, writable, environment }, ...(oneApp !== undefined ? { oneApp } : {}) };
}

/**
 * Each row kept as stored under ruling record 7249158572, with the index of
 * the plan that keeps it: the served row of a plan that leaves an internal
 * form in place ahead of a linked row, and every form row behind it there.
 * Read before any hold is given, so a plan held afterwards still keeps them.
 */
function keptRowsOf(plans: readonly { plan: StoredFormAddressPlan; rows: readonly OrderedFormRow[] }[]): Map<StoredFormPlace, number> {
    const kept = new Map<StoredFormPlace, number>();
    plans.forEach(({ plan, rows }, index) => {
        if (plan.outcome !== 'left_in_place' || plan.reason !== INTERNAL_AHEAD_OF_LINKED_ROW.reason) return;
        for (const row of rows) if (row.holding.kind === 'form' && !kept.has(row.place)) kept.set(row.place, index);
    });
    return kept;
}

/** Whether two references name the same stored row. */
function sameRow(a: StoredFormRowRef, b: StoredFormRowRef): boolean {
    return a.type === b.type && a.name === b.name && a.packageId === b.packageId && a.grain === b.grain;
}

/**
 * The rows kept as stored under ruling record 7249158572 that a plan would
 * fold, move or remove, each with what the plan would do to it. THE one
 * predicate {@link holdChangesToKeptRows} reads.
 */
function keptRowsChanged(
    plan: StoredFormAddressPlan,
    rows: readonly OrderedFormRow[],
    kept: ReadonlyMap<StoredFormPlace, number>,
): { row: OrderedFormRow; behind: boolean; would: string }[] {
    if (plan.outcome === 'hold' || plan.outcome === 'left_in_place') return [];
    const [first, ...rest] = rows;
    const out: { row: OrderedFormRow; behind: boolean; would: string }[] = [];
    if (first !== undefined && kept.has(first.place)) {
        if (plan.outcome === 'move') out.push({ row: first, behind: false, would: 'moved' });
        else if (plan.outcome === 'remove') out.push({ row: first, behind: false, would: 'removed' });
        else if (plan.carries !== undefined) out.push({ row: first, behind: false, would: 'given the withdrawal of a row folded into it' });
    }
    for (const row of rest) {
        if (row.holding.kind !== 'form' || !kept.has(row.place)) continue;
        const ref = rowRef(row, plan.form);
        if (plan.outcome === 'remove') {
            if (plan.behind.some((b) => sameRow(b, ref))) out.push({ row, behind: true, would: `removed with ${rowWords(plan.served)}` });
        } else {
            out.push({ row, behind: true, would: `folded into ${rowWords(plan.served)}` });
        }
    }
    return out;
}

/**
 * [ADR-0159 D7, D7-d; ruling record 7249158572, 「两行都不动」; the seat's
 * step] A row kept as stored under the ruling (the internal form left in place
 * ahead of a linked row, and every form row behind it there) is kept so at
 * every address: no plan folds it, moves it or removes it. A plan that would
 * do any of it holds the upgrade (`app_author`; no exit was measured), its
 * refusal names the row, the address that keeps it and what the plan would
 * do, and a kept row standing behind its served row is listed apart
 * (`heldApart`), not in `behind`. The precheck names each such plan's served
 * row once. Runs after {@link holdRowsServedApart}: a plan that already holds
 * keeps its own hold, and lists a kept row behind it apart all the same.
 */
function holdChangesToKeptRows(
    name: string,
    plans: { plan: StoredFormAddressPlan; rows: readonly OrderedFormRow[] }[],
    kept: ReadonlyMap<StoredFormPlace, number>,
    holds: StoredFormHold[],
    pairFix: StoredFormPlanInput['pairFix'],
    installed: InstalledManifestLookup,
): void {
    if (kept.size === 0) return;
    plans.forEach(({ plan, rows }, index) => {
        const changed = keptRowsChanged(plan, rows, kept);
        if (changed.length > 0) {
            const keepers = [...new Set(changed.map(({ row }) => kept.get(row.place)!))];
            const refusal = changed.map(({ row, would }) =>
                `${rowWords(rowRef(row, name))} is kept as stored at ${addressWords(plans[kept.get(row.place)!]!.plan.address)} under ruling 7249158572`
                + ` (an internal form left in place ahead of a linked row: both rows stay as stored); at ${addressWords(plan.address)} it would be ${would}.`).join(' ')
                + ` A row kept under that ruling is folded, moved or removed at no address, so the plan for '${name}' at ${addressWords(plan.address)} is not made.`;
            const { apps, oneApp } = servedAppsAt([plan.address, ...keepers.map((k) => plans[k]!.plan.address)], pairFix, installed);
            const action = storedFormHoldAction('app_author', oneApp !== undefined ? { contested: 'kept', app: oneApp } : { contested: 'kept', apps });
            holdPlan(plans, index, refusal, action);
            holds.push({ row: plan.served, cause: 'app_author', refusal, action });
        }
        // A kept row behind a held plan is listed apart there, whatever holds it.
        const held = plans[index]!.plan;
        if (held.outcome !== 'hold') return;
        const apart = rows.slice(1).filter((row) => row.holding.kind === 'form' && kept.has(row.place)).map((row) => rowRef(row, name));
        if (apart.length === 0) return;
        plans[index] = {
            plan: { ...held, behind: held.behind.filter((b) => !apart.some((a) => sameRow(a, b))), heldApart: apart },
            rows,
        };
    });
}

/** A row's reference from the rows of a plan, by its place. */
function rowRefOf(rows: readonly OrderedFormRow[], place: StoredFormPlace, name: string): StoredFormRowRef {
    return rowRef(rows.find((row) => row.place === place)!, name);
}

/**
 * [ADR-0159 D7] The pure planner: one {@link StoredFormAddressPlan} per form
 * name and address, the holds, and the precheck. See the module header for
 * the rules.
 */
export function planStoredForms(input: StoredFormPlanInput): StoredFormCensus {
    const shippedCache = new Map<string, readonly ShippedForm[]>();
    const shipped = (name: string): readonly ShippedForm[] => {
        let hit = shippedCache.get(name);
        if (hit === undefined) {
            hit = input.shippedForms(name);
            shippedCache.set(name, hit);
        }
        return hit;
    };
    const shipsReadOnly = (packageId: string, name: string): boolean =>
        shipped(name).some((s) => s.packageId === packageId && !s.writable);
    const addressKey = (address: StoredFormAddress): string => (address.kind === 'environment' ? '' : address.packageId);
    const ships = (address: StoredFormAddress, name: string): boolean =>
        address.kind !== 'environment' && shipped(name).some((s) => s.packageId === address.packageId);

    // The names some stored row holds a form at, and the names a package
    // ships as a form that a stored row holds a list at (D7-d: the list is
    // served ahead of the form, and is reported left in place). A name only
    // lists are stored at, and no package ships as a form, is a list's.
    const names = new Set<string>();
    for (const place of input.places) {
        for (const [name, holding] of place.holds) {
            if (holding.kind === 'form' || shipped(name).length > 0) names.add(name);
        }
    }

    const forms: StoredFormAddressPlan[] = [];
    const holds: StoredFormHold[] = [];

    for (const name of [...names].sort()) {
        const holding = input.places.filter((place) => place.holds.has(name));
        const bindings = new Map<StoredFormPlace, Binding>();
        const formShippers = shipped(name).map((s) => s.packageId).sort();
        const viewShippers = input.shipsView(name);
        const shipsInView: ShipsName = { item: (p) => viewShippers.includes(p), name: (p) => viewShippers.includes(p) };
        const servedAt = servedAtAnotherAddress(holding, name, formShippers, input.installed, shipsInView);
        for (const place of holding) {
            const own = bindingOf(place, name, input, shipsReadOnly);
            const at = servedAt.get(place);
            if (at === undefined) {
                bindings.set(place, own);
                continue;
            }
            // The read may serve the row at the package it is stored against
            // as well: that address is then one of the row's.
            const ownToo = own.kind === 'at' && own.unshipped === undefined && formShippers.includes(own.packageId);
            bindings.set(place, { kind: 'elsewhere', at: ownToo ? [own.packageId, ...at] : at });
        }
        // A pair's declared override of a base that ships no form of the name
        // is read at that base's address where a stored row seats it: the
        // read serves the override there, ahead of the row bound to the base.
        const overriddenUnshipped = new Set<string>();
        for (const binding of bindings.values()) {
            if (binding.kind === 'at' && binding.unshipped !== undefined && binding.unshipped.base !== binding.packageId) {
                overriddenUnshipped.add(binding.unshipped.base);
            }
        }
        for (const base of overriddenUnshipped) {
            const pair = pairServedAtUnshippedBase(input.places, name, base, input.installed);
            if (pair === undefined) continue;
            for (const [place, binding] of bindings) {
                if (binding.kind === 'at' && binding.packageId === pair && binding.unshipped?.base === base) {
                    bindings.set(place, { kind: 'at', packageId: base, unshipped: { base } });
                }
            }
        }

        // The addresses of the name. The environment's own address is the
        // name's only when no stored row of it is bound to a package: a row
        // bound to one is served there, and a package-less row beside it is
        // read nowhere (the read seats a slot per bound package).
        const addresses: StoredFormAddress[] = [];
        const seen = new Set<string>();
        const add = (address: StoredFormAddress): void => {
            if (seen.has(addressKey(address))) return;
            seen.add(addressKey(address));
            addresses.push(address);
        };
        for (const s of shipped(name)) add(s.writable ? { kind: 'package', packageId: s.packageId } : { kind: 'base', packageId: s.packageId });
        for (const [, binding] of bindings) {
            // A row served elsewhere is read at packages that ship the form: each is an address already.
            if (binding.kind !== 'at') continue;
            add(input.isWritable(binding.packageId) ? { kind: 'package', packageId: binding.packageId } : { kind: 'base', packageId: binding.packageId });
        }
        const bound = [...bindings.values()].some((b) => b.kind !== 'packageless');
        if (addresses.length === 0 && !bound) add({ kind: 'environment' });

        // The rows each address reads, and the addresses each row is read at.
        const rowsAt = new Map<string, OrderedFormRow[]>();
        const readAt = new Map<StoredFormPlace, StoredFormAddress[]>();
        for (const address of addresses) {
            const at = address.kind === 'environment' ? null : address.packageId;
            const rows = orderedFormRowsAt(input.places, name, at, input.installed, (place) => {
                const binding = bindings.get(place);
                if (binding === undefined) return false;
                if (binding.kind === 'packageless') return true;
                if (binding.kind === 'elsewhere') return at !== null && binding.at.includes(at);
                return binding.packageId === at;
            }, shipsInView);
            rowsAt.set(addressKey(address), rows);
        }
        // A row bound to an address whose served row the plan reads
        // elsewhere folds behind that row where it is planned; the address
        // gets no plan of its own (D7-d).
        // Each folded row, and whether its own package's layer reads it today.
        const folded = new Map<StoredFormPlace, boolean>();
        for (const address of addresses) {
            if (address.kind === 'environment') continue;
            const ahead = servedAheadFromElsewhere(input.places, name, address.packageId, bindings, input.installed, shipsInView);
            if (ahead === undefined) continue;
            const behindAhead = rowsAt.get(addressKey(address))!.filter((row) => {
                const binding = bindings.get(row.place);
                return binding?.kind === 'at' && binding.packageId === address.packageId;
            });
            rowsAt.set(addressKey(address), []);
            for (const at of ahead.at) {
                const rows = rowsAt.get(at) ?? [];
                rowsAt.set(at, [...rows, ...behindAhead.filter((row) => !rows.some((r) => r.place === row.place))]);
            }
            for (const row of behindAhead) folded.set(row.place, row.place === ahead.layer);
        }
        for (const address of addresses) {
            for (const row of rowsAt.get(addressKey(address))!) readAt.set(row.place, [...(readAt.get(row.place) ?? []), address]);
        }
        /** Whether `place` is the served row at an address of the name other than `here`. */
        const servedAtAnother = (place: StoredFormPlace, here: StoredFormAddress): boolean =>
            addresses.some((other) => other !== here && rowsAt.get(addressKey(other))?.[0]?.place === place);

        const plansOfName: { plan: StoredFormAddressPlan; rows: readonly OrderedFormRow[] }[] = [];
        /** The addresses (by their rows) whose served row no door serves today. */
        const unservedAt = new Set<readonly OrderedFormRow[]>();
        for (const address of addresses) {
            const rows = rowsAt.get(addressKey(address))!;
            // An address where no row holds a form at the name has nothing to
            // move, unless the address ships the form a list stands over.
            if (rows.length === 0) continue;
            if (!rows.some((row) => row.holding.kind === 'form') && !ships(address, name)) continue;
            const [first, ...rest] = rows;
            const formRows = rest.filter((row) => row.holding.kind === 'form');
            const served = rowRef(first!, name);
            const behind = formRows.map((row) => rowRef(row, name));
            const untouched = rest.filter((row) => row.holding.kind !== 'form').map((row) => rowRef(row, name));
            const base = { form: name, address, served, behind, untouched, alsoReadAt: [] as StoredFormElsewhere[] };
            const push = (plan: StoredFormAddressPlan): void => { plansOfName.push({ plan, rows }); };

            if (first!.holding.kind === 'closed') {
                push({ ...base, outcome: 'left_in_place', reason: first!.holding.reason === 'list' ? 'served_no_form' : 'served_unreadable' });
                continue;
            }
            const body = first!.holding.item;
            // A pair's stored `view` override keeps its package, its name and
            // its `overrides` declaration, `basedOn` unchanged (D7): nothing to
            // ensure, so the pair door is not asked.
            // A row the read serves here although it is stored against
            // another package declares, or is bound to, that package, not
            // this base: it takes the destination this base gives a row bound
            // to it (ruling record 7254350842), and the pair door is asked.
            const ownOverride = address.kind === 'base' && first!.overrideOf === address.packageId && first!.moved === undefined;
            // A row bound to a package that ships no form of the name moves
            // into that package's pair as the pair's own `form` item, declaring
            // no `overrides` (maintainer ruling 7250977204, ADR-0146's precedent).
            // A pair's override read at such a base already stands in its pair.
            const firstBinding = bindings.get(first!.place);
            const unshipped = firstBinding?.kind === 'at' ? firstBinding.unshipped : undefined;
            const standsIn = unshipped !== undefined && first!.overrideOf !== undefined ? first!.place.packageId : undefined;
            const destination: DestinationReading = unshipped !== undefined
                ? pairFormDestination(address, unshipped.base, input, standsIn)
                : ownOverride
                    ? keptDestination(address, first!)
                    : destinationOf(address, input);
            const atDestination = first!.place.type === 'form' && (
                standsIn !== undefined
                    // The pair's own `form` row, in a pair held as booted code (③).
                    || (destination.kind === 'pair_form' && first!.overrideOf === undefined && first!.place.packageId === destination.pair)
                    || (address.kind === 'base'
                        ? first!.overrideOf === address.packageId
                        : address.kind === 'package'
                            ? first!.place.packageId === address.packageId
                            : first!.place.packageId === undefined));

            // A form no door serves today is left in place by the upgrade
            // (ADR-0159 D7, ruling record 7277149723): every plan that would
            // move a row asks the effective `form` read whether it
            // lists a form of the name at the address the plan is made at. The
            // plan is still made, so a hold it takes part in stands; a move of
            // it is left in place once every hold is read.
            if (!atDestination && !input.servedToday(name, address.kind === 'environment' ? undefined : address.packageId)) {
                unservedAt.add(rows);
            }

            if (!atDestination) {
                const internal = isInternal(first!, name, address, input, shipped);
                if (INTERNAL_AHEAD_OF_LINKED_ROW.applies(internal, behind)) {
                    push({ ...base, outcome: INTERNAL_AHEAD_OF_LINKED_ROW.outcome, reason: INTERNAL_AHEAD_OF_LINKED_ROW.reason });
                    continue;
                }
                // A deletion is per row: a row read at several addresses (a
                // package-less row) is removed only when it is internal at
                // every one of them; over a linked base anywhere it moves at
                // each address instead (D7-b, D7-e).
                const removable = internal
                    && (readAt.get(first!.place) ?? [address]).every((a) => isInternal(first!, name, a, input, shipped));
                if (removable) {
                    const object = typeof body.object === 'string' && body.object !== '' ? body.object : undefined;
                    // A row behind that is the served row at another address
                    // is not removed with this form: it gets what that address
                    // gives it, and a row that stands over a linked base there
                    // is never listed for removal (D7-e).
                    const elsewhere = formRows.filter((row) => servedAtAnother(row.place, address));
                    push({
                        ...base,
                        behind: formRows.filter((row) => !elsewhere.includes(row)).map((row) => rowRef(row, name)),
                        outcome: 'remove',
                        ...(object !== undefined ? { object } : {}),
                        objectHasFieldGroups: object !== undefined && input.objectHasFieldGroups(object),
                        ...(elsewhere.length > 0 ? { servedElsewhere: elsewhere.map((row) => rowRef(row, name)) } : {}),
                    });
                    continue;
                }
                // A form no door serves today is left in place before the pair
                // door's hold (D7-c) or the store's seal is read: neither is a
                // hold the rule keeps standing for it (ADR-0159 D7).
                if (unservedAt.has(rows) && (destination.kind === 'hold' || sealedDestinationHold(name, served, destination, input) !== undefined)) {
                    push({ ...base, outcome: 'left_in_place', reason: 'served_by_no_door' });
                    continue;
                }
                const sealedBy = sealedDestinationHold(name, served, destination, input);
                if (sealedBy !== undefined) {
                    push({ ...base, outcome: 'hold', cause: sealedBy.cause, refusal: sealedBy.refusal, action: sealedBy.action });
                    holds.push(sealedBy);
                    continue;
                }
                if (destination.kind === 'hold') {
                    const action = storedFormHoldAction(destination.cause, {
                        base: (address as { packageId: string }).packageId,
                        ...(destination.app !== undefined ? { app: destination.app } : {}),
                        ...(destination.earlierPair === true ? { earlierPair: true } : {}),
                    });
                    push({ ...base, outcome: 'hold', cause: destination.cause, refusal: destination.refusal, action });
                    holds.push({ row: served, base: (address as { packageId: string }).packageId, cause: destination.cause, refusal: destination.refusal, action });
                    continue;
                }
            }
            if (destination.kind === 'hold') {
                // A stored `form` override already at its base's pair: kept, whatever the ensure door says now.
                push({ ...base, outcome: 'keep', destination: keptDestination(address, first!), ...foldOf(first!, rest, served, behind, address, folded) });
                continue;
            }
            const fold = foldOf(first!, rest, served, behind, address, folded);
            // A kept row the run writes (it carries a withdrawal) meets the
            // store's seal the same way a moved row does (ADR-0131 D6).
            const sealedKeep = atDestination && fold.carries !== undefined ? sealedDestinationHold(name, served, destination, input, 'kept') : undefined;
            if (sealedKeep !== undefined) {
                push({ ...base, outcome: 'hold', cause: sealedKeep.cause, refusal: sealedKeep.refusal, action: sealedKeep.action });
                holds.push(sealedKeep);
                continue;
            }
            push({ ...base, outcome: atDestination ? 'keep' : 'move', destination, ...fold });
        }

        const kept = keptRowsOf(plansOfName);
        holdContestedPairSlots(name, plansOfName, holds);
        holdRowsServedApart(name, plansOfName, holds, input.pairFix, input.installed);
        holdChangesToKeptRows(name, plansOfName, kept, holds, input.pairFix, input.installed);

        // A held row is folded into no other row (ADR-0159 D7): a row that holds
        // where it is served and stands behind the row a plan keeps or moves is
        // listed apart there, and the fold is read without it.
        const heldRows = new Set(plansOfName.filter(({ plan }) => plan.outcome === 'hold').map(({ rows }) => rows[0]!.place));
        plansOfName.forEach(({ plan, rows }, index) => {
            if (plan.outcome !== 'keep' && plan.outcome !== 'move') return;
            const [first, ...rest] = rows;
            const apart = rest.filter((row) => row.holding.kind === 'form' && heldRows.has(row.place));
            if (apart.length === 0) return;
            const kept = rest.filter((row) => !apart.includes(row));
            const behind = kept.filter((row) => row.holding.kind === 'form').map((row) => rowRef(row, name));
            const { carries: _carries, newlyClosed: _newlyClosed, ...unfolded } = plan;
            plansOfName[index] = {
                plan: { ...unfolded, behind, heldApart: apart.map((row) => rowRef(row, name)), ...foldOf(first!, kept, plan.served, behind, plan.address, folded) },
                rows,
            };
        });

        // A form no door serves today is left in place by the upgrade: a move
        // of it writes nothing (a hold it takes part in stands; the removal of
        // an internal record form, which no public door serves by design, is
        // ruling 3's and stays).
        plansOfName.forEach(({ plan, rows }, index) => {
            if (!unservedAt.has(rows) || plan.outcome !== 'move') return;
            const { form, address, served, behind, untouched, alsoReadAt } = plan;
            plansOfName[index] = { plan: { form, address, served, behind, untouched, alsoReadAt, outcome: 'left_in_place', reason: 'served_by_no_door' }, rows };
        });

        // Each plan names the rows another address reads too, and what it does.
        for (const { plan, rows } of plansOfName) {
            const elsewhere: StoredFormElsewhere[] = [];
            for (const row of rows) {
                if (row.holding.kind !== 'form') continue;
                for (const other of plansOfName) {
                    if (other.plan === plan) continue;
                    const index = other.rows.findIndex((r) => r.place === row.place);
                    if (index < 0) continue;
                    elsewhere.push({ row: rowRef(row, name), address: other.plan.address, outcome: other.plan.outcome, served: index === 0 });
                }
            }
            const withElsewhere = elsewhere.length > 0 ? { ...plan, alsoReadAt: elsewhere } : plan;
            const left = withElsewhere.outcome === 'move'
                ? (input.drafts ?? []).filter((d) => d.name === withElsewhere.served.name && d.packageId === withElsewhere.served.packageId)
                : [];
            forms.push(left.length > 0 ? { ...withElsewhere, draftsLeftBehind: left } as StoredFormAddressPlan : withElsewhere);
        }
    }

    const unreadable: StoredFormHold[] = input.unreadable.map((u) => ({
        row: {
            type: u.type,
            name: u.name,
            ...(u.packageId !== undefined ? { packageId: u.packageId } : {}),
            form: u.name,
            grain: 'item',
            holds: 'unreadable',
        },
        cause: 'unreadable',
        refusal: `The stored view '${u.name}' carries form content that cannot be read: ${u.reason}.`
            + (u.links.length > 0
                ? ` On 18.x both public doors answer for it as they do today; protocol 19 closes its links: ${u.links.map((l) => `/forms/${l}`).join(', ')}.`
                : ''),
        action: u.action ?? storedFormHoldAction('unreadable'),
    }));

    const counts: Record<StoredFormAddressPlan['outcome'], number> = { keep: 0, move: 0, remove: 0, hold: 0, left_in_place: 0 };
    for (const plan of forms) counts[plan.outcome] += 1;
    const allHolds = [...holds, ...unreadable];
    return {
        forms,
        unreadable,
        drafts: input.drafts ?? [],
        sharedSlugs: sharedSlugsOf(input.places),
        precheck: { canSwitch: allHolds.length === 0, holds: allHolds, counts },
    };
}

type DestinationReading = StoredFormDestination | { kind: 'hold'; cause: PairHoldCause; refusal: string; app?: string; earlierPair?: boolean };

function holdOf(fix: Extract<PairFixReading, { ok: false }>): DestinationReading {
    return {
        kind: 'hold',
        cause: fix.cause,
        refusal: fix.refusal,
        ...(fix.app !== undefined ? { app: fix.app } : {}),
        ...(fix.earlierPair === true ? { earlierPair: true } : {}),
    };
}

function destinationOf(address: StoredFormAddress, input: Pick<StoredFormPlanInput, 'pairFix'>): DestinationReading {
    if (address.kind === 'package') return { kind: 'package_form', packageId: address.packageId };
    if (address.kind === 'environment') return { kind: 'environment_form' };
    // A pair held as booted code that ships the name itself: the row read at
    // it is the pair's own, whatever the pair ships (③).
    const ownForm = bootedPairForm(address.packageId);
    if (ownForm !== undefined) return ownForm;
    const fix = input.pairFix(address.packageId);
    if (!fix.ok) return holdOf(fix);
    return { kind: 'pair_override', base: address.packageId, pair: fix.pair, basedOn: fix.basedOn };
}

/**
 * (③) A pair held as booted code is read-only, so it is read at a `base`
 * address; the row read there is still the pair's own, and its destination is
 * the pair's own `form` row, whether or not the pair's code ships the name.
 * The pair is read by what its package is, not by the address kind, and the
 * pair door is never asked for a pair of a pair (ADR-0146 D3).
 */
function bootedPairForm(packageId: string): DestinationReading | undefined {
    const base = customizationBasePackageId(packageId);
    return base === null ? undefined : { kind: 'pair_form', base, pair: packageId };
}

/**
 * [maintainer ruling 7250977204] The pair's own `form` item, for a row bound
 * to a package that ships no form of the name: a row bound to the read-only
 * package needs that package's pair ensured (the ensure-door hold applies
 * when it cannot be); a pair's override of a base that ships none already
 * stands in the pair, at the pair's own address or (`ownPair`) read at its
 * base's, and the door is not asked.
 */
function pairFormDestination(
    address: StoredFormAddress,
    base: string,
    input: Pick<StoredFormPlanInput, 'pairFix'>,
    ownPair?: string,
): DestinationReading {
    if (ownPair !== undefined) return { kind: 'pair_form', base, pair: ownPair };
    if (address.kind === 'package') return { kind: 'pair_form', base, pair: address.packageId };
    const ownForm = address.kind === 'base' && address.packageId === base ? bootedPairForm(base) : undefined;
    if (ownForm !== undefined) return ownForm;
    const fix = input.pairFix(base);
    // [N14] The pair's own item declares no `basedOn`: a base that records no version holds no such move.
    if (!fix.ok) return fix.pairWithoutBasedOn !== undefined ? { kind: 'pair_form', base, pair: fix.pairWithoutBasedOn } : holdOf(fix);
    return { kind: 'pair_form', base, pair: fix.pair };
}

/**
 * [ADR-0131 D6] The hold of a plan that writes a destination row the store
 * seals: a move, or a kept row that carries a withdrawal. The run writes every
 * destination but a declared override (ADR-0146 D2, a runtime write) as an
 * edit of the item a package ships at the name, and the store refuses that
 * write on a `form` a managed package ships: the census reads the same seal,
 * so the row holds here instead of failing the run. The cause is in the
 * shipping package, its author's to remove.
 */
function sealedDestinationHold(
    name: string,
    served: StoredFormRowRef,
    destination: DestinationReading,
    input: Pick<StoredFormPlanInput, 'sealedFormShippers'>,
    plan: 'moved' | 'kept' = 'moved',
): StoredFormHold | undefined {
    if (destination.kind === 'hold' || destination.kind === 'pair_override') return undefined;
    const shippers = input.sealedFormShippers(name);
    if (shippers.length === 0) return undefined;
    const quoted = shippers.map((id) => `'${id}'`).join(' and ');
    const into = destination.kind === 'pair_form' ? `'${destination.pair}'` : destination.kind === 'package_form' ? `'${destination.packageId}'` : 'the environment';
    return {
        row: served,
        cause: 'app_author',
        refusal: (plan === 'moved'
            ? `The ${rowWords(served)} would move into ${into} as a \`form\` row '${name}'`
            : `The ${rowWords(served)} is a \`form\` row '${name}' kept in ${into} that would be written to carry a withdrawal`)
            + `, and ${quoted} ${shippers.length > 1 ? 'ship' : 'ships'}`
            + ` a \`form\` item of that name: a managed package's item is sealed against every write onto it (ADR-0131 D6), so the row cannot be written there.`,
        action: `The cause is in ${quoted}, its author's to remove. ${NO_MEASURED_EXIT}`,
    };
}

/** The destination of a stored `form` override kept where it stands, when the pair door refuses an ensure now. */
function keptDestination(address: StoredFormAddress, served: OrderedFormRow): StoredFormDestination {
    const overrides = isRecord(served.place.entry.data) ? served.place.entry.data.overrides : undefined;
    const basedOn = isRecord(overrides) && typeof overrides.basedOn === 'string' ? overrides.basedOn : '';
    return { kind: 'pair_override', base: (address as { packageId: string }).packageId, pair: served.place.packageId ?? '', basedOn };
}

/**
 * [ADR-0159 D7, all three parts] Whether the served row is an internal record
 * form: in a record-form slot, declaring no `sharing.publicLink` (D7-a: a link
 * switched off is still a link), opened by no `type: 'form'` action, and not
 * standing over a base form that declares a link (D7-b: classed by its base).
 */
function isInternal(
    served: OrderedFormRow,
    name: string,
    address: StoredFormAddress,
    input: Pick<StoredFormPlanInput, 'actionTargets'>,
    shipped: (name: string) => readonly ShippedForm[],
): boolean {
    if (served.holding.kind !== 'form') return false;
    if (served.place.type === 'form') return false; // a `form` row is no old shape: never removed here
    if (linkOf(served.holding.item) !== undefined) return false;
    if (input.actionTargets.has(name)) return false;
    if (address.kind !== 'environment') {
        const baseForm = shipped(name).find((s) => s.packageId === address.packageId)?.form;
        if (linkOf(baseForm) !== undefined) return false;
    }
    // A container's member is in a slot by the key it expands from; read off the row's own body.
    return recordSlotNames(served.place.entry.data).has(name);
}

/**
 * [ADR-0159 D7-d] The fold: the withdrawal the destination carries, and
 * whether it closes a form open today. The rows a layer reads today are the
 * served row and, at a read-only base, the first of the row bound to the base
 * and the package-less row (the base's per-package layer); a row behind them
 * is read by none. A row served here although it is stored against another
 * package ({@link servedAtAnotherAddress}) is read today in that package's
 * own layer, whatever stands ahead of it, and a withdrawal closes its name
 * in every package: carried from such a row, it closes nothing newly. A row
 * `folded` here from the address it is bound to
 * ({@link servedAheadFromElsewhere}) is read today only where its own
 * package's layer reads it, the value it maps to.
 */
function foldOf(
    first: OrderedFormRow,
    rest: readonly OrderedFormRow[],
    served: StoredFormRowRef,
    behind: readonly StoredFormRowRef[],
    address: StoredFormAddress,
    folded: ReadonlyMap<StoredFormPlace, boolean> = new Map(),
): { carries?: StoredFormCarriedWithdrawal; newlyClosed: boolean } {
    if (served.link === undefined || served.withdraws !== undefined) return { newlyClosed: false };
    const index = behind.findIndex((row) => row.withdraws !== undefined);
    if (index < 0) return { newlyClosed: false };
    const from = behind[index]!;
    // The base's per-package layer reads the first of the row bound to the
    // base and the package-less row; when the served row is the pair's
    // override, that row stands behind it, and is read today. `rest` is every
    // row behind (a list included: the layer reads it, and it withdraws
    // nothing); `behind` is the form rows among them, in the same order.
    const forms = rest.filter((row) => row.holding.kind === 'form');
    let layer: StoredFormPlace | undefined;
    if (address.kind === 'base' && first.overrideOf !== undefined) layer = rest.find((row) => row.overrideOf === undefined && !folded.has(row.place))?.place;
    // [N4] Behind a served `form` row, the first `view` row is the row the
    // effective `view` list serves here, the `form` row being no row of that
    // type: its withdrawal closes the form today.
    const firstOfItsType = (row: OrderedFormRow): boolean =>
        first.place.type === 'form' && row.place.type === 'view' && rest.find((r) => r.place.type === 'view') === row;
    // [N16] A declared override in another pair of the base than the served
    // one's is read today in that pair's own per-package layer.
    const ownPairLayer = (row: OrderedFormRow): boolean =>
        first.overrideOf !== undefined && row.overrideOf !== undefined && row.place.packageId !== first.place.packageId;
    const closesToday = behind.some((row, i) => row.withdraws !== undefined
        && (forms[i]?.place === layer || forms[i]?.moved !== undefined || folded.get(forms[i]!.place) === true
            || firstOfItsType(forms[i]!) || ownPairLayer(forms[i]!)));
    // The address that closes is the kept body's: it keeps its own link and switches it off.
    return { carries: { slug: served.link, from }, newlyClosed: !closesToday };
}

function sharedSlugsOf(places: readonly StoredFormPlace[]): StoredFormCensus['sharedSlugs'] {
    const bySlug = new Map<string, Set<string>>();
    for (const place of places) {
        for (const [name, holding] of place.holds) {
            if (holding.kind !== 'form') continue;
            const slug = linkOf(holding.item);
            if (slug === undefined) continue;
            const set = bySlug.get(slug) ?? new Set<string>();
            set.add(name);
            bySlug.set(slug, set);
        }
    }
    return [...bySlug].filter(([, set]) => set.size > 1).map(([slug, set]) => ({ slug, forms: [...set].sort() }))
        .sort((a, b) => a.slug.localeCompare(b.slug));
}

// ── The host reading ────────────────────────────────────────────────────────

/** The host members the census reads. */
export type StoredFormCensusHost = FormReadHost & Pick<ProtocolHost, 'shippedArtifactsOf' | 'isWritablePackage' | 'uninstalledNamedBaseRefusal' | 'findEnvironmentRows' | 'isSealedManagedItem'>;

/**
 * [ADR-0131 D6] The managed packages that ship `name` as a `form` item, where
 * the store seals a `form` row of the name: the predicate the protocol's doors
 * ask ({@link ProtocolHost.isSealedManagedItem}), read for the census as the
 * run's write meets it at the store. `[]` where nothing seals it.
 */
function storedFormSealedShippers(host: Pick<ProtocolHost, 'shippedArtifactsOf' | 'isSealedManagedItem'>, name: string): string[] {
    if (!host.isSealedManagedItem('form', name)) return [];
    const ids = host.shippedArtifactsOf('form', name)
        .map((a) => (a as { _packageId?: unknown } | null)?._packageId)
        .filter((id): id is string => typeof id === 'string' && id !== '');
    const sorted = [...new Set(ids)].sort();
    return sorted.length > 0 ? sorted : ['a managed package'];
}

/**
 * [N5] Why no pair id can be derived from a base, in the planner's own words:
 * one clause per reason `pairOf` gives, never the raw reason code.
 */
const PAIR_ID_REFUSAL_WORDS: Readonly<Record<PairOfRefusal, string>> = {
    no_single_app: 'declares several Apps and its namespace picks none',
    base_id_missing: 'has no package id',
    base_is_customization_package: 'is itself a paired customization package, and a pair has no pair of its own',
    base_id_invalid: 'is not a valid package id, and the pair\'s id is derived from it',
};

/**
 * [ADR-0159 D7-c] Whether `base`'s pair can be ensured for the move, read
 * from the ensure door's own judgement (`customizationPairEnsureRefusal`, its
 * kernel verdict included) and the base's recorded version (`basedOn`); a
 * refusal is classed by who can remove its cause, its text repeated.
 */
export function storedFormPairFix(engine: ProtocolHost['engine'], base: string): PairFixReading {
    const installed = installedManifestsOfEngine(engine);
    const pairId = pairOf(base, installed);
    if (!pairId.ok) {
        return {
            ok: false,
            cause: 'app_author',
            refusal: `Package '${base}' ${PAIR_ID_REFUSAL_WORDS[pairId.reason]}, so it has no paired customization package (ADR-0146 D3).`,
        };
    }
    const pair = pairId.value;
    const registry = (engine as { registry?: PairRegistry } | undefined)?.registry;
    if (!registry || typeof registry.getPackage !== 'function') {
        return { ok: false, cause: 'administrator', refusal: `The registry cannot answer for '${base}' (no package lookup).` };
    }
    const refused = customizationPairEnsureRefusal(engine, registry, base, pair);
    const appId = customizationBasePackageId(pair) ?? base;
    if (refused !== undefined) {
        if (kernelPackageScope(engine, base) !== undefined) return { ok: false, cause: 'kernel', refusal: refused.message };
        const app = appId === base ? registry.getPackage(base) : registry.getPackage(appId);
        // The door's order, classed by who removes each cause (ADR-0159 D7-c):
        // the App not installed, and a package under the pair's id, are the
        // administrator's; no valid namespace and a non-SemVer version are the
        // App author's; the namespace held by another package, or by a
        // per-package pair of an earlier version, is the administrator's (the
        // latter with no command on this release to clear it).
        const cause: PairHoldCause = !app
            ? 'administrator'
            : !customizationNamespace(app.manifest?.namespace).ok
                ? 'app_author'
                : registry.getPackage(pair)
                    ? 'administrator'
                    : !customizationDependencyRange(app.manifest?.version).ok
                        ? 'app_author'
                        : 'administrator';
        // The door's own words for the per-package pair an earlier version
        // created (ADR-0146 D3, merge question 12): no command on this release
        // re-identifies it (maintainer ruling 7250982640).
        const earlierPair = (refused as { statusCode?: number }).statusCode === 409 && refused.message.includes('re-identified as the App\'s pair');
        return { ok: false, cause, refusal: refused.message, app: appId, ...(earlierPair ? { earlierPair: true } : {}) };
    }
    const basedOn = registry.getPackage(base)?.manifest?.version;
    if (typeof basedOn !== 'string' || basedOn === '') {
        return {
            ok: false, cause: 'app_author', app: appId, pairWithoutBasedOn: pair,
            refusal: `Package '${base}' records no version, so an override of it has no \`basedOn\` to declare (ADR-0146 D2).`,
        };
    }
    return { ok: true, pair, basedOn };
}

/** Every `type: 'form'` action target a value declares, at any depth: a literal target only. */
function collectFormActionTargets(value: unknown, out: Set<string>, depth = 0): void {
    if (depth > 16 || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
        for (const v of value) collectFormActionTargets(v, out, depth + 1);
        return;
    }
    const record = value as Record<string, unknown>;
    if (record.type === 'form' && typeof record.target === 'string' && record.target !== '' && !record.target.includes('{')) {
        out.add(record.target);
    }
    for (const v of Object.values(record)) collectFormActionTargets(v, out, depth + 1);
}

/**
 * [ADR-0159 D7] The census over a live protocol: reads the stored rows, the
 * registry and the ensure door's judgement, and hands them to
 * {@link planStoredForms}. Writes nothing.
 *
 * [#42820] The recorded switch decides which release's steps the actions name:
 * an 18.x server's only where the switch is not known to have run. ⛔ It
 * decides nothing else: which rows hold the upgrade is the plan's.
 */
export async function listStoredForms(host: StoredFormCensusHost): Promise<StoredFormCensus> {
    const serving = await storedFormServingOf(host.engine);
    const places = await storedFormPlaces(host);
    const installed = installedManifestsOfEngine(host.engine);
    // The forms the read serves today, by package and name: the list the doors
    // read before the switch, the projected items included (ADR-0159 D7).
    const servedNow = new Set<string>();
    const servedNames = new Set<string>();
    for (const item of await readEffectiveForms(host, { type: 'form' }, 'served', 'before-the-switch')) {
        const { name, _packageId: packageId } = (item ?? {}) as { name?: unknown; _packageId?: unknown };
        if (typeof name !== 'string') continue;
        servedNames.add(name);
        if (typeof packageId === 'string') servedNow.add(`${packageId}\u0000${name}`);
    }
    const registry = (host.engine as unknown as { registry?: { listItems?: (type: string) => unknown[] } }).registry;
    const list = (type: string): unknown[] => {
        try {
            return typeof registry?.listItems === 'function' ? registry.listItems(type) ?? [] : [];
        } catch {
            return [];
        }
    };
    const readStored = async (type: string, state: 'active' | 'draft' = 'active'): Promise<Array<{ name: string; data: unknown; packageId: string | undefined; type: string }>> => {
        try {
            const rows = state === 'active'
                ? await host.readActiveOverlayRows({ type })
                : await host.findEnvironmentRows('sys_metadata', { where: { type, state: 'draft' }, context: { isSystem: true } });
            return rows.length === 0 ? [] : host.storedOverlayEntries({ type }, rows);
        } catch (error) {
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
            return [];
        }
    };

    const actionTargets = new Set<string>();
    for (const type of ['action', 'object', 'page']) {
        collectFormActionTargets(list(type), actionTargets);
        collectFormActionTargets((await readStored(type)).map((e) => e.data), actionTargets);
    }

    const objects = new Map<string, unknown>();
    for (const object of list('object')) {
        const name = isRecord(object) ? object.name : undefined;
        if (typeof name === 'string') objects.set(name, object);
    }

    const shippedForms = (name: string): ShippedForm[] => {
        const byPackage = new Map<string, Record<string, unknown> | undefined>();
        const put = (pkg: unknown, form: Record<string, unknown> | undefined): void => {
            if (typeof pkg !== 'string' || pkg === '' || byPackage.has(pkg)) return;
            byPackage.set(pkg, form);
        };
        for (const a of host.shippedArtifactsOf('form', name)) put((a as { _packageId?: unknown } | null)?._packageId, isRecord(a) ? a : undefined);
        for (const a of host.shippedArtifactsOf('view', name)) {
            const form = projectViewForms(a).forms.find((f) => f.name === name);
            if (form !== undefined) put((a as { _packageId?: unknown } | null)?._packageId, form);
        }
        return [...byPackage].map(([packageId, form]) => ({ packageId, writable: host.isWritablePackage(packageId), form }));
    };

    const unreadable: Array<StoredFormPlanInput['unreadable'][number]> = [];
    for (const entry of await readStored('view')) {
        const projection = projectViewForms(entry.data);
        if (projection.unreadable === undefined) continue;
        unreadable.push({
            type: entry.type,
            name: entry.name,
            ...(entry.packageId !== undefined ? { packageId: entry.packageId } : {}),
            reason: projection.unreadable.reason,
            links: projection.unreadable.links,
            action: `The upgrade writes nothing while this row stands, and it renames no form. ${unreadableFormRemedy(
                { ...entry, readOnly: acceptsNoSave(host, entry), shipped: shippedFormPairOf(host, entry.name) }, entry.data, serving,
            )}`,
        });
    }

    // Old-shape drafts only: a `form` draft is in the new shape, and publishes after the upgrade (ruling 7250982640).
    const drafts: StoredFormDraft[] = [];
    for (const type of ['view', 'views']) {
        for (const entry of await readStored(type, 'draft')) {
            const projection = projectViewForms(entry.data);
            if (projection.forms.length === 0 && projection.unreadable === undefined) continue;
            drafts.push({ type: entry.type, name: entry.name, ...(entry.packageId !== undefined ? { packageId: entry.packageId } : {}) });
        }
    }

    const census = planStoredForms({
        places,
        installed,
        shippedForms,
        isWritable: (packageId) => host.isWritablePackage(packageId),
        actionTargets,
        pairFix: (base) => storedFormPairFix(host.engine, base),
        sealedFormShippers: (name) => storedFormSealedShippers(host, name),
        // The environment's own address: a package-less row the read seats in a package's slot is served there (#21817).
        servedToday: (name, packageId) => (packageId === undefined ? servedNames.has(name) : servedNow.has(`${packageId}\u0000${name}`)),
        objectHasFieldGroups: (object) => {
            const groups = (objects.get(object) as { fieldGroups?: unknown } | undefined)?.fieldGroups;
            return Array.isArray(groups) ? groups.length > 0 : isRecord(groups) && Object.keys(groups).length > 0;
        },
        unreadable,
        drafts,
        shipsView: (name) => {
            const out = new Set<string>();
            for (const a of host.shippedArtifactsOf('view', name)) {
                const pkg = (a as { _packageId?: unknown } | null)?._packageId;
                if (typeof pkg === 'string' && pkg !== '') out.add(pkg);
            }
            return [...out];
        },
    });
    // [ADR-0159 D2] The schema's verdict on every body the run writes or the census keeps.
    return { ...census, bodyRefusals: storedFormBodyRefusals(census.forms, places, serving, (row) => acceptsNoSave(host, row), (name) => shippedFormPairOf(host, name)) };
}

/**
 * [ADR-0159 D7, card ⑤a] The census `os migrate stored-forms` prints, over a
 * live protocol instance: {@link listStoredForms} through the instance's
 * host. A function beside the facade rather than a facade method, so the
 * facade file does not grow (`check:facade-delegation-only`). Writes nothing.
 *
 * @throws the `sys_metadata` read failure, classified by the protocol's
 *         `rethrowUnlessMetadataStoreUnprovisioned`; an unprovisioned table
 *         answers an empty census.
 */
export function listStoredFormsOf(protocol: ObjectStackProtocolImplementation): Promise<StoredFormCensus> {
    return listStoredForms(protocolHost(protocol));
}

/**
 * [ADR-0159 D7] The forms the census identifies as served before the switch,
 * over a live protocol instance: the one reading {@link listStoredForms}
 * plans from (`readEffectiveForms(…, 'before-the-switch')`), the projected
 * items included. For tests of the census alone: a test states "what the read
 * serves today" in the census's own reading, so its premise and the plan it
 * checks cannot drift apart. ⛔ Not a served read: no route, no door and no
 * renderer calls it, and the major's served `form` list is `getMetaItems`.
 * Writes nothing.
 */
export function censusFormsServedBeforeTheSwitchOf(protocol: ObjectStackProtocolImplementation): Promise<unknown[]> {
    return readEffectiveForms(protocolHost(protocol), { type: 'form' }, 'served', 'before-the-switch');
}
