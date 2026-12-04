// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39536, ruling 7406020670; ADR-0146 D2 / D10] A picklist extension is an
 * authorable item of a writable package — the twin of the object-extension
 * item (`protocol-object-extension-item.ts`).
 *
 * A code package's `picklistExtensions` are never stored as items of this
 * type: the ObjectQL engine's `registerApp` hands each entry to
 * `SchemaRegistry.registerPicklistExtension` with the package id. This type's
 * items are the stored rows the `/api/v1/meta` doors write: a customer adds a
 * value to an installed package's shared list ("one more lead source") in the
 * base's paired `.custom` package, with draft, publish, history, rollback,
 * delete and export, the way a field is added to the base's object. The row is
 * stored under the writing package with the TARGET list's name as its row
 * name — one item per package per target list — and its body is
 * `PicklistExtensionSchema` as it stands: `extend` and `options`, no `name`.
 *
 * The ruling's rider: every value such an item adds ends in `__c`
 * (`EXTENSION_FIELD_SUFFIX`, the suffix ADR-0146 D10 reserves for a customer's
 * extension fields), refused otherwise at the item's doors. So a customer's
 * value is `trade_show__c`, and the vendor's next version may ship `trade_show`
 * beside it: the registry refuses a list registered after an extension added
 * one of its values (`assertPicklistValuesDistinct`), so without the suffix the
 * customer's value would block the vendor's upgrade until it was deleted. The
 * rule is asked of every `picklist_extension` item and of nothing else: a
 * list's own values and a code package's `picklistExtensions` never pass these
 * doors, and whether either is judged for the suffix is not ruled. The option
 * `label` stays free text, so a user never sees the suffix.
 *
 * This module holds what the doors ask that is particular to the type:
 *
 *  - {@link picklistExtensionItemRefusal} — the save / publish / restore gate;
 *  - {@link registrablePicklistExtension} — the parsed body every sync
 *    registers as the package's contribution
 *    (`SchemaRegistry.storedPicklistExtension`, `replace`);
 *  - {@link refuseAmbiguousPicklistExtensionRollback} — the rollback door's
 *    refusal of a name two packages each hold a row of (the type is not
 *    package-slotted, so a version number does not say whose row it is).
 *
 * The body's SHAPE is judged by the doors' own schema gate
 * (`resolveOverlaySchema` → {@link PICKLIST_EXTENSION_ITEM_SCHEMA}). What the
 * gate here adds is the body against its address and the list it extends,
 * `VALIDATION_ERROR` / 400, the envelope of the object-extension item's
 * refusals. No code is minted.
 */

import { z } from 'zod';
import { PicklistExtensionSchema, EXTENSION_FIELD_SUFFIX, isExtensionFieldName } from '@objectstack/spec/data';
import {
    PackageScopedNameRefusedError,
    type PackageScopedResolvableType,
} from '@objectstack/core';
import { withoutProtectionEnvelope } from './protocol-object-extension-item.js';
import type { MetadataIssueEntry } from './protocol.js';
import type { ProtocolHost } from './protocol-host.js';

/** The metadata type of a picklist extension item. */
export const PICKLIST_EXTENSION_TYPE = 'picklist_extension' as const;

/** The manifest collection a pair's picklist extensions travel in (export and pair install). */
export const PICKLIST_EXTENSIONS_KEY = 'picklistExtensions' as const;

/**
 * The schema the doors' shape gate judges a `picklist_extension` body by:
 * `PicklistExtensionSchema` itself, strict, over the body with the ADR-0010
 * envelope a read or a loader stamps peeled off (as its twin's).
 */
export const PICKLIST_EXTENSION_ITEM_SCHEMA = z.preprocess(withoutProtectionEnvelope, PicklistExtensionSchema);

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/** One option as the registry reads it. */
export interface PicklistExtensionOption {
    value?: unknown;
    label?: unknown;
    [key: string]: unknown;
}

/** A stored row's request of the registry (`SchemaRegistry#storedPicklistExtension`, `@objectstack/objectql`). */
export type StoredPicklistExtensionRequest =
    | { op: 'replace' | 'refusal'; extension: { extend: string; options: readonly PicklistExtensionOption[] }; packageId: string }
    | { op: 'withdraw'; name: string; packageId: string }
    | { op: 'extenders'; name: string };

/** The registry members the gate and the syncs read, reached through the engine. */
export interface PicklistExtensionRegistry {
    /** The list's resolved options from a caller package's closure; `undefined` = no list reachable. */
    resolvePicklistOptions?(name: string, callerPackageId?: string | null): PicklistExtensionOption[] | undefined;
    /**
     * A stored row's four requests of its package's contribution to a list:
     * `replace` it (throws the registry's refusal), the `refusal` a replace
     * would throw (`undefined` = admitted), `withdraw` it (`true` when there
     * was one), and the `extenders` whose contribution is a stored row.
     */
    storedPicklistExtension?(request: StoredPicklistExtensionRequest): unknown;
}

type GateRefusal = Error & { code: 'VALIDATION_ERROR'; status: 400; issues?: MetadataIssueEntry[] };

function refusal(message: string, issues?: ReadonlyArray<{ path: string; message: string }>): GateRefusal {
    const err = new Error(message) as GateRefusal;
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    if (issues !== undefined && issues.length > 0) err.issues = issues.map((i) => ({ ...i, code: 'custom' }));
    return err;
}

/** What a door hands the gate. */
export interface PicklistExtensionItemSubject {
    /** The body as the door will store it. */
    item: unknown;
    /** The row name — the extension's target list. */
    name: string;
    /** The RESOLVED package the row is written into (the door's `saveWriteBinding`). */
    binding: string | null | undefined;
    /** The engine's registry. Absent ⇒ the list checks are not asked. */
    registry: PicklistExtensionRegistry | undefined;
}

/**
 * The save, publish and restore doors' question for one `picklist_extension`
 * body, in order. `undefined` = admitted (or not this type). A body whose
 * `extend` or `options` is malformed is left to the schema gate, which refuses
 * it with the schema's own sentence.
 *
 *  1. The row is a package's item: a write bound to no package is refused.
 *  2. The row name is the target: `extend` equals the name it is filed under.
 *  3. Every value the item adds ends in `__c` (the ruling's rider), each one
 *     located at `options[i].value`.
 *  4. The target list is reachable from the written package: its own list or
 *     the one holder in its declared dependency closure
 *     (`resolvePicklistOptions` from the package, the resolver every field's
 *     reference takes), refused naming the dependency to declare.
 *  5. The registry's own refusal (`storedPicklistExtension` `refusal`, the
 *     sentence a sync would otherwise throw at registration), asked before
 *     anything is stored. First the target judged caller-less, as the
 *     registration judges an extension's target (ADR-0150 D3): a list name
 *     two installed packages each hold is refused, even when step 4 found
 *     one of them in the package's closure, because the registry would never
 *     serve the item. Then additive only: no value repeats inside the item,
 *     and none is a value the list or another package's extension already
 *     carries.
 *
 * Whether the package is writable is the door's own refusal
 * (`WRITABLE_PACKAGE_REQUIRED`), asked before any of this.
 */
export function picklistExtensionItemRefusal(
    singularType: string,
    subject: PicklistExtensionItemSubject,
): Error | undefined {
    if (singularType !== PICKLIST_EXTENSION_TYPE) return undefined;
    const { item, name, binding, registry } = subject;
    if (!isRecord(item)) return undefined;

    // 1.
    if (typeof binding !== 'string' || binding === '') {
        return refusal(
            `Picklist extension '${name}': a picklist extension is an item of a package, and this write names none. `
            + 'Save it into the writable package it belongs to (`?package=`): for a base\'s list, the base\'s '
            + 'paired `.custom` package.',
        );
    }

    // 2.
    const target = typeof item.extend === 'string' ? item.extend : undefined;
    if (target === undefined) return undefined;
    if (target !== name) {
        const message = `Picklist extension '${name}' extends '${target}': a picklist extension is stored under the `
            + `name of the list it extends. Save it as '${target}', or set \`extend\` to '${name}'.`;
        return refusal(message, [{ path: 'extend', message }]);
    }

    // 3.
    const options = Array.isArray(item.options) ? item.options : [];
    const unsuffixed = options
        .map((option, index) => ({ option, index }))
        .filter(({ option }) => isRecord(option) && typeof option.value === 'string' && !isExtensionFieldName(option.value));
    if (unsuffixed.length > 0) {
        const issues = unsuffixed.map(({ option, index }) => {
            const value = String((option as Record<string, unknown>).value);
            return {
                path: `options.${index}.value`,
                message: `value '${value}' must end in \`${EXTENSION_FIELD_SUFFIX}\` — spell it '${value}${EXTENSION_FIELD_SUFFIX}'`,
            };
        });
        const values = unsuffixed.map(({ option }) => `'${String((option as Record<string, unknown>).value)}'`).join(', ');
        return refusal(
            `Picklist extension '${name}': every value a picklist_extension item adds ends in `
            + `\`${EXTENSION_FIELD_SUFFIX}\`, so the list's next version may ship the unsuffixed value beside it — `
            + `${values} ${unsuffixed.length === 1 ? 'does' : 'do'} not. Add the suffix to the value; the label stays `
            + 'as users should read it.',
            issues,
        );
    }

    if (!registry) return undefined;

    // 4.
    if (typeof registry.resolvePicklistOptions === 'function'
        && registry.resolvePicklistOptions(target, binding) === undefined) {
        const message = `Picklist extension '${name}' in package '${binding}': no picklist named '${target}' is `
            + `reachable from the package — neither its own nor one a package it depends on declares. Name a list an `
            + `installed package declares in \`extend\`, and declare that package in \`${binding}\`'s \`dependencies\`.`;
        return refusal(message, [{ path: 'extend', message }]);
    }

    // 5.
    if (typeof registry.storedPicklistExtension === 'function') {
        const extension = { extend: target, options: options.filter(isRecord) as PicklistExtensionOption[] };
        const duplicate = registry.storedPicklistExtension({ op: 'refusal', extension, packageId: binding }) as Error | undefined;
        if (duplicate) return refusal(duplicate.message, [{ path: 'options', message: duplicate.message }]);
    }
    return undefined;
}

/**
 * The body a sync registers for a stored `picklist_extension` row: the parsed
 * body (`PicklistExtensionSchema`, its rewrites applied) with the envelope
 * peeled off. Throws `INVALID_METADATA` / 422 for a body the schema refuses,
 * so each sync's own per-row handling names it.
 */
export function registrablePicklistExtension(body: unknown): { extend: string; options: PicklistExtensionOption[] } {
    const parsed = PICKLIST_EXTENSION_ITEM_SCHEMA.safeParse(body);
    if (!parsed.success) {
        const first = parsed.error.issues[0];
        const err = new Error(
            'stored picklist extension does not parse as PicklistExtensionSchema'
            + (first ? ` (${first.path.join('.') || '<root>'}: ${first.message})` : ''),
        ) as Error & { code: string; status: number };
        err.code = 'INVALID_METADATA';
        err.status = 422;
        throw err;
    }
    return parsed.data as { extend: string; options: PicklistExtensionOption[] };
}

/**
 * Register a stored `picklist_extension` row as its package's contribution to
 * the list it names, REPLACING the package's prior one
 * (`SchemaRegistry.storedPicklistExtension`, `replace`): a re-publish that drops a value
 * drops it. The one call every sync makes — the write-through, the boot
 * hydration and the read-side hydration (`protocol-registry-hydration.ts`). A
 * row bound to no package is never registered: the doors refuse to write one.
 *
 * Throws what the parse or the registry refuses, so each caller's own per-row
 * handling names the row.
 *
 * @returns whether the row was registered.
 */
export function registerStoredPicklistExtension(
    registry: PicklistExtensionRegistry | undefined,
    body: unknown,
    packageId: string | null | undefined,
): boolean {
    if (typeof packageId !== 'string' || packageId === '') return false;
    if (typeof registry?.storedPicklistExtension !== 'function') return false;
    registry.storedPicklistExtension({ op: 'replace', extension: registrablePicklistExtension(body), packageId });
    return true;
}

/** What {@link resyncStoredPicklistExtensions} reads the store with. */
export interface StoredPicklistExtensionReads {
    /** The ACTIVE `picklist_extension` rows of the list, each with its `package_id`. */
    readonly activeRows: () => Promise<ReadonlyArray<Record<string, unknown>> | null | undefined>;
    /** A row's stored body, its conversions replayed (`convertStoredItem` over the row's document). */
    readonly bodyOf: (row: Record<string, unknown>) => unknown;
}

/**
 * After a `picklist_extension` row of the list `name` is deleted: withdraw
 * every stored-row contribution to the list whose row is no longer stored
 * (`SchemaRegistry.storedPicklistExtension`, `withdraw`), and re-register the ones that
 * are. A code package's manifest entry for the same list is never touched
 * (its `extenders` request names stored contributions only). A failed read
 * throws before anything is withdrawn: an outage is not an absence.
 */
export async function resyncStoredPicklistExtensions(
    registry: PicklistExtensionRegistry | undefined,
    name: string,
    reads: StoredPicklistExtensionReads,
): Promise<void> {
    const ask = registry?.storedPicklistExtension;
    if (typeof ask !== 'function') return;
    const rows = await reads.activeRows();
    const stored = new Map<string, Record<string, unknown>>();
    for (const row of rows ?? []) {
        const pkg = typeof row.package_id === 'string' && row.package_id !== '' ? row.package_id : undefined;
        if (pkg) stored.set(pkg, row);
    }
    for (const pkg of ask.call(registry, { op: 'extenders', name }) as string[]) {
        if (!stored.has(pkg)) ask.call(registry, { op: 'withdraw', name, packageId: pkg });
    }
    for (const [pkg, row] of stored) {
        try {
            registerStoredPicklistExtension(registry, reads.bodyOf(row), pkg);
        } catch (err: any) {
            console.warn(
                `[Protocol] picklist extension '${name}' of package '${pkg}' could not be re-registered: ${err?.message ?? err}`,
            );
        }
    }
}

/**
 * [#39536, L2 S2] The rollback door's question of this type. Its rows are
 * stored one per writing package under the list's name, but the type is not
 * package-slotted (`PACKAGE_SLOTTED_STORE_TYPES`), so the history and
 * rollback doors take no `package` selector for it and its versions are
 * numbered across every writer's row: a version number alone does not say
 * whose row it may be restored into. While more than one package holds an
 * active row of the name, a rollback is refused before anything is read or
 * written, with the envelope the door answers for a two-holder name of a
 * slotted type (`409 RESOURCE_CONFLICT`, `ambiguous-in-environment`), naming
 * every holder and the remedy. One holder, or none, rolls back as before.
 *
 * @throws {PackageScopedNameRefusedError} for a name two or more packages hold.
 */
export async function refuseAmbiguousPicklistExtensionRollback(
    host: Pick<ProtocolHost, 'readItemActiveRows'>,
    type: string,
    name: string,
): Promise<void> {
    if (type !== PICKLIST_EXTENSION_TYPE) return;
    const holders = [...new Set(
        (await host.readItemActiveRows(type, name))
            .map((row) => (row as { package_id?: unknown }).package_id)
            .filter((pkg): pkg is string => typeof pkg === 'string' && pkg !== ''),
    )].sort();
    if (holders.length < 2) return;
    const named = holders.map((pkg) => `'${pkg}'`).join(', ');
    const message = `Picklist extension '${name}' cannot be rolled back: ${holders.length} packages each hold a row of it `
        + `(${named}), its versions are numbered across all of them, and this type takes no \`package\` selector on `
        + 'history or rollback, so nothing says whose row a version belongs to. Nothing was changed. To return one '
        + "package's values to an earlier version, save those values as a draft of that package's item (naming the "
        + 'package) and publish it.';
    throw new PackageScopedNameRefusedError({
        status: 'refused',
        reason: 'ambiguous-in-environment',
        type: type as PackageScopedResolvableType,
        name,
        callerPackageId: null,
        candidates: holders.map((packageId) => ({ kind: 'package' as const, packageId })),
        message,
    });
}
