// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] A permission extension is an authorable item of an app's
 * paired `.custom` package — the twin of the position-extension item
 * (`protocol-position-extension-item.ts`) for a permission set's content.
 *
 * A customer changes some cells of an installed app's permission set in
 * place: one `permission_extension` row of the app's pair, stored under the
 * set's name, whose body is `PermissionExtensionSchema` (`extend`, `package`,
 * `basedOn`, the sparse cells, no `name`). It is written only by the Setup
 * door (`writePermissionSetAdjustment`, `protocol-permission-set-adjustment-write.ts`),
 * through the item doors it marks (save, draft promotion, delete), each save
 * leaving a version in history; every other write of a changed row is refused
 * (`protocol-permission-set-adjustment-judge.ts`). Deleting it returns the
 * app's set, and the Setup door deletes it when no cell differs. The security catalog composes
 * it into the app's set at its read (`@objectstack/core`
 * `createSecurityCatalogReader`, `permission-set-adjustment.ts`).
 *
 * This module holds what the doors ask that is particular to the type:
 *
 *  - {@link permissionExtensionItemRefusal} — the save / publish / restore
 *    gate: who writes, the address, the target (ADR-0168 D3, D5 row 2), an
 *    adjustment of nothing, and a body that composed with the app's set fails
 *    the set's own shape check. The floor of what a composed set may hold, the
 *    confirmation and the audit belong to the save door that stores the
 *    difference (ADR-0168 D3.3, "At save");
 *  - {@link registerStoredPermissionExtension} — what every sync registers:
 *    the row as a registry item of `permission_extension` under the set's
 *    name, stamped with the pair, its body as stored (an unreadable body
 *    included: the catalog reads it as unreadable, ADR-0168 D4.7, and never
 *    as absent);
 *  - {@link resyncStoredPermissionExtensions} — after a delete, the stored
 *    rows that remain say which stay registered.
 *
 * The refusals are `VALIDATION_ERROR` / 400, the envelope of the twins'.
 */

import { z } from 'zod';
import { PermissionExtensionSchema } from '@objectstack/spec/security';
import { customizationBasePackageId, isCustomizationPackage } from '@objectstack/spec/kernel';
import { adjustablePermissionSetOwner, composePermissionSetDefinition } from '@objectstack/core';
import { withoutProtectionEnvelope } from './protocol-object-extension-item.js';
import type { MetadataIssueEntry } from './protocol.js';

/** The metadata type of a permission extension item. */
export const PERMISSION_EXTENSION_TYPE = 'permission_extension' as const;

/** The manifest collection a pair's permission extensions travel in (export and pair install). */
export const PERMISSION_EXTENSIONS_KEY = 'permissionExtensions' as const;

/**
 * The schema the doors' shape gate judges a `permission_extension` body by:
 * `PermissionExtensionSchema` itself, strict, over the body with the ADR-0010
 * envelope a read or a loader stamps peeled off (as its twins').
 */
export const PERMISSION_EXTENSION_ITEM_SCHEMA = z.preprocess(withoutRegistryName, PermissionExtensionSchema);

/**
 * …and without the `name` a registry item carries: a manifest's
 * `permissionExtensions` entry is registered under the set it adjusts
 * (`resolveMetadataItemName` stamps `name` = `extend`), and a read that serves
 * that registry item hands it back with the stamp. Only a `name` equal to
 * `extend` is the stamp; any other is the author's, and the strict schema
 * refuses it.
 */
function withoutRegistryName(body: unknown): unknown {
    const peeled = withoutProtectionEnvelope(body);
    if (!isRecord(peeled) || !('name' in peeled) || peeled.name !== peeled.extend) return peeled;
    const { name: _name, ...rest } = peeled;
    return rest;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/** The registry members the gate and the syncs read, reached through the engine (`SchemaRegistry`). */
export interface PermissionExtensionRegistry {
    listItems?(type: string, packageId?: string): readonly unknown[];
    getItem?(type: string, name: string): unknown;
    registerItem?(type: string, item: unknown, keyField?: string, packageId?: string): void;
    unregisterItem?(type: string, name: string): void;
    getPackage?(id: string): { manifest?: unknown } | undefined;
    getPackageScopedItem?(type: string, name: string, packageId: string): unknown;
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
export interface PermissionExtensionItemSubject {
    /** The body as the door will store it. */
    item: unknown;
    /** The row name — the set it adjusts. */
    name: string;
    /** The RESOLVED package the row is written into (the door's `saveWriteBinding`). */
    binding: string | null | undefined;
    /** The engine's registry. Absent ⇒ the target checks are not asked. */
    registry: PermissionExtensionRegistry | undefined;
}

const ownerOf = (item: unknown): string | undefined => {
    const owner = isRecord(item) ? item._packageId : undefined;
    return typeof owner === 'string' && owner !== '' && owner !== 'sys_metadata' ? owner : undefined;
};

/** The base package's own set of the name, or `undefined` when the base ships none. */
function shippedSet(registry: PermissionExtensionRegistry, name: string, base: string): Record<string, unknown> | undefined {
    if (typeof registry.getPackageScopedItem === 'function') {
        const item = registry.getPackageScopedItem('permission', name, base);
        return isRecord(item) && ownerOf(item) === base ? item : undefined;
    }
    const listed = typeof registry.listItems === 'function' ? registry.listItems('permission') ?? [] : [];
    const hit = listed.find((p) => isRecord(p) && p.name === name && ownerOf(p) === base);
    return isRecord(hit) ? hit : undefined;
}

/** Does the body name at least one cell? */
function changesSomeCell(item: Record<string, unknown>): boolean {
    const nonEmpty = (v: unknown) => isRecord(v) && Object.keys(v).length > 0;
    if (nonEmpty(item.objects) || nonEmpty(item.fields) || nonEmpty(item.tabPermissions)) return true;
    const system = isRecord(item.systemPermissions) ? item.systemPermissions : undefined;
    return (Array.isArray(system?.add) && system.add.length > 0) || (Array.isArray(system?.remove) && system.remove.length > 0);
}

/**
 * The save, publish and restore doors' question for one `permission_extension`
 * body, in order (ADR-0168 D3, D3.3). `undefined` = admitted (or not this
 * type). A body that is malformed is left to the schema gate, which refuses it
 * with the schema's own sentence.
 *
 *  1. Only an app's paired `.custom` package writes it: a write bound to no
 *     package, or to a package that is not a pair, is refused.
 *  2. The row name is the target: `extend` equals the name it is filed under.
 *  3. `package` is the pair's base — the app that ships the set.
 *  4. The body changes at least one cell: the app's set is what deleting the
 *     row restores, so an empty save is refused with that prescription.
 *  5. The target is a set the pair's base ships, and not a platform set
 *     (ADR-0168 D5 row 2, `permissionSetHolderIsPlatform`'s namespace rule).
 *  6. The body composed with that set (`composePermissionSetDefinition`, the
 *     catalog's own composition) holds the set's own shape: a cell that leaves
 *     an entry contradicting itself (edit without read, a record scope beside
 *     a super-user bit) is refused with the shape check's sentence, since the
 *     catalog would read the stored row as unreadable and the set would grant
 *     nothing (ADR-0168 D4.7). Judged against the set as it stands at each
 *     door, so a publish or a restore after an app upgrade is judged again.
 *
 * Whether the package is writable is the door's own refusal
 * (`WRITABLE_PACKAGE_REQUIRED`), asked before any of this.
 */
export function permissionExtensionItemRefusal(
    singularType: string,
    subject: PermissionExtensionItemSubject,
): Error | undefined {
    if (singularType !== PERMISSION_EXTENSION_TYPE) return undefined;
    const { item, name, binding, registry } = subject;
    if (!isRecord(item)) return undefined;

    // 1.
    if (typeof binding !== 'string' || binding === '') {
        return refusal(
            `Permission extension '${name}': a permission extension is an item of the app's paired \`.custom\` package, `
            + 'and this write names none. Save it into the pair of the app that ships the set (`?package=<app id>.custom`).',
        );
    }
    if (!isCustomizationPackage(binding)) {
        return refusal(
            `Permission extension '${name}' in package '${binding}': only an app's paired \`.custom\` package writes a `
            + `permission extension (ADR-0168 D3), and '${binding}' is not one. Save it into the pair of the app that `
            + 'ships the set (`<app id>.custom`).',
        );
    }
    const base = customizationBasePackageId(binding) as string;

    // 2.
    const target = typeof item.extend === 'string' ? item.extend : undefined;
    if (target === undefined) return undefined;
    if (target !== name) {
        const message = `Permission extension '${name}' extends '${target}': a permission extension is stored under the `
            + `name of the set it adjusts. Save it as '${target}', or set \`extend\` to '${name}'.`;
        return refusal(message, [{ path: 'extend', message }]);
    }

    // 3.
    if (typeof item.package === 'string' && item.package !== base) {
        const message = `Permission extension '${name}' in package '${binding}' names package '${item.package}': '${binding}' `
            + `adjusts only the sets of its app '${base}'. Set \`package\` to '${base}'.`;
        return refusal(message, [{ path: 'package', message }]);
    }

    // 4.
    if (!changesSomeCell(item)) {
        // The Setup door deletes the row when no cell differs, so this is
        // reached by no write that door makes: the remedy is its.
        const message = `Permission extension '${name}' changes no cell, so it adjusts nothing. To return the set to the `
            + 'app\'s own, restore its cells in Setup → Permission sets, which removes the row, instead of saving it empty.';
        // A refusal of the whole body, not of one cell map: no issue path, as
        // the stack gate's twin refusal sits at the root (`path: []`).
        return refusal(message);
    }

    // 5.
    if (!registry) return undefined;
    if (adjustablePermissionSetOwner(registry, base) === undefined) {
        const message = `Permission extension '${name}': '${base}' is a platform package, and no adjustment targets what `
            + 'the platform ships (ADR-0168 D5 row 2). Grant the access through a set an app ships, or one you create.';
        return refusal(message, [{ path: 'extend', message }]);
    }
    const shipped = shippedSet(registry, target, base);
    if (!shipped) {
        const message = `Permission extension '${name}' in package '${binding}': '${base}' ships no permission set named `
            + `'${target}'. Name a set the app ships in \`extend\`; a set the customer created needs no extension — edit it directly.`;
        return refusal(message, [{ path: 'extend', message }]);
    }

    // 6. A body the schema refuses is the schema gate's, with its own sentence.
    const parsed = PERMISSION_EXTENSION_ITEM_SCHEMA.safeParse(item);
    if (!parsed.success) return undefined;
    const composed = composePermissionSetDefinition(shipped, parsed.data);
    if (!composed.ok) {
        const at = composed.reason.indexOf(': ');
        const path = at > 0 ? composed.reason.slice(0, at) : '';
        const message = `Permission extension '${name}': composed with the set as '${base}' ships it, ${composed.reason}. `
            + 'The set\'s own shape check refuses the result, so the set would grant nothing; change the cells so the '
            + 'composed entry holds.';
        return refusal(message, [{ path, message }]);
    }
    return undefined;
}

/**
 * Register a stored `permission_extension` row as a registry item of its
 * type, under the set it adjusts and stamped with the package that wrote it —
 * where the security catalog reads it. The body is registered AS STORED: a
 * body the schema refuses is still registered, so the catalog reads it as
 * the pair's unreadable difference (ADR-0168 D4.7: the set grants nothing)
 * and never as no difference at all, which would fall back to the app's
 * value.
 *
 * The set is the row's name; a caller that knows only the body reads it from
 * `extend`. A row bound to no package is never registered: the doors refuse
 * to write one.
 *
 * @param unreadableNames for a `body` that is not an object, the names the
 *   stored body still carries ({@link unreadablePermissionExtensionNames}).
 * @returns whether the row was registered. Throws `INVALID_METADATA` / 422
 *   for a row with no set to file it under.
 */
export function registerStoredPermissionExtension(
    registry: PermissionExtensionRegistry | undefined,
    body: unknown,
    packageId: string | null | undefined,
    rowName?: string,
    unreadableNames?: UnreadablePermissionExtensionNames,
): boolean {
    if (typeof packageId !== 'string' || packageId === '') return false;
    if (typeof registry?.registerItem !== 'function') return false;
    const record = isRecord(body) ? withoutProtectionEnvelope(body) as Record<string, unknown> : {};
    const name = typeof rowName === 'string' && rowName !== ''
        ? rowName
        : typeof record.extend === 'string' && record.extend !== '' ? record.extend : undefined;
    if (name === undefined) {
        const err = new Error(
            'stored permission extension names no permission set: its body carries no `extend`, so the set it adjusts is unknown',
        ) as Error & { code: string; status: number };
        err.code = 'INVALID_METADATA';
        err.status = 422;
        throw err;
    }
    const item = isRecord(body)
        ? { ...record, name, _storedRow: true }
        // A body that is not an object at all: still the pair's row, unreadable.
        : {
            name, _unreadableBody: true,
            ...(unreadableNames?.fields ? { _unreadableFields: [...unreadableNames.fields] } : {}),
            ...(unreadableNames?.tabs ? { _unreadableTabs: [...unreadableNames.tabs] } : {}),
            _storedRow: true,
        };
    // Replace the package's prior registration of the row, keeping every other package's.
    withdrawRegistered(registry, name, (pkg) => pkg === packageId);
    registry.registerItem(PERMISSION_EXTENSION_TYPE, item, 'name', packageId);
    return true;
}

/**
 * [ADR-0168 D4.7] Why a stored `permission_extension` body cannot be read far
 * enough to say which set it adjusts, or `undefined` when it can: the twin of
 * the object and position readers' reasons. A body that carries `extend` and
 * fails the schema otherwise is registered as stored, and the catalog reads
 * it as unreadable there. A body that does not parse as JSON never reaches
 * here: its caller names the parse failure.
 */
export function unreadableStoredPermissionExtensionReason(body: unknown): string | undefined {
    const stored = withoutProtectionEnvelope(body);
    if (!isRecord(stored)) {
        return `its body is not an object (${stored === null ? 'null' : Array.isArray(stored) ? 'an array' : typeof stored})`;
    }
    if (typeof stored.extend !== 'string' || stored.extend === '') return 'its body names no permission set (no `extend`)';
    return undefined;
}

/** The names a stored body that cannot be read still carries, each kind absent when it cannot be read. */
export interface UnreadablePermissionExtensionNames {
    /** The keys of its `fields`. */
    readonly fields?: readonly string[];
    /** The keys of its `tabPermissions`. */
    readonly tabs?: readonly string[];
}

/**
 * [ADR-0168 D4.7] The field and tab names a stored `permission_extension`
 * body that cannot be read still carries, or `undefined` when neither can be
 * read: a kind counts as read only when its key (`fields`, `tabPermissions`)
 * is present and is a record. Names alone, never a cell: the closed set keeps
 * each of them closed.
 */
export function unreadablePermissionExtensionNames(body: unknown): UnreadablePermissionExtensionNames | undefined {
    const stored = withoutProtectionEnvelope(body);
    if (!isRecord(stored)) return undefined;
    const fields = isRecord(stored.fields) ? Object.keys(stored.fields) : undefined;
    const tabs = isRecord(stored.tabPermissions) ? Object.keys(stored.tabPermissions) : undefined;
    return fields || tabs ? { ...(fields ? { fields } : {}), ...(tabs ? { tabs } : {}) } : undefined;
}

/**
 * [ADR-0168 D4.7] Serve a stored `permission_extension` row whose body cannot
 * be read CLOSED, never as no row and never as a refused boot: a body that
 * does not parse, one that is not an object, or one that names no set (no
 * `extend`). The row is registered as its package's row of the set it is
 * stored under, carrying the unreadable mark, so the security catalog reads
 * it as the pair's unreadable difference: the set grants nothing
 * (`@objectstack/core` `permission-set-adjustment.ts`). Which set it may
 * close is the catalog's to judge, as for any row: a row of a package that is
 * not the set's pair, or one addressed to a set no difference may target
 * (ADR-0168 D5 row 2), is skipped and named there. Deleting the row withdraws
 * it ({@link resyncStoredPermissionExtensions}).
 *
 * The boot hydration and the read-side hydration both register the row
 * through here, so the two never serve the same row differently.
 *
 * A row with no name, or bound to no package, closes nothing and is named.
 */
export function serveUnreadableStoredPermissionExtension(
    registry: PermissionExtensionRegistry | undefined,
    rowName: unknown,
    packageId: string | undefined,
    reason: string,
    unreadableNames?: UnreadablePermissionExtensionNames,
): { readonly closed: boolean; readonly line: string } {
    const name = typeof rowName === 'string' && rowName !== '' ? rowName : undefined;
    const row = `stored ${PERMISSION_EXTENSION_TYPE}/${name ?? '(no name)'}${packageId ? ` of package '${packageId}'` : ''}`;
    const head = `[Protocol] [metadata_extension_unreadable] ${row} cannot be read: ${reason}.`;
    if (name === undefined) {
        return {
            closed: false,
            line: `${head} The row has no name, so the permission set it adjusts is unknown: it is not registered and `
                + 'closes nothing; the boot completes. The row is untouched in sys_metadata: delete it there.',
        };
    }
    // The unreadable mark and the names to keep closed, never a stored cell: no reader takes a cell from a body that names no set.
    if (!registerStoredPermissionExtension(registry, 0, packageId, name, unreadableNames)) {
        return {
            closed: false,
            line: `${head} It is not registered${packageId ? ' (there is no registry to serve it in)' : ': it is bound to no package, so it is no app\'s adjustment'}`
                + ' and closes nothing.',
        };
    }
    return {
        closed: true,
        line: `${head} Served closed (ADR-0168 D4.7): when '${packageId}' is the pair of the app that ships permission set `
            + `'${name}', the set grants nothing until the row is repaired or deleted, never the app's own cells, which `
            + 'could widen, and the fields and tabs it hides or locks stay closed; who holds the set is unchanged. Correct it in Setup → Permission sets (only that page writes '
            + 'the row): adjust the set again, or restore the app\'s default, which deletes the row and serves the app\'s '
            + 'set again.',
    };
}

/**
 * Unregister every `permission_extension` item of `name` whose package `drop`
 * selects, keeping (re-registering) the others. The registry's by-name
 * unregister takes one holder at a time, so every holder is taken and the
 * kept ones are put back.
 */
function withdrawRegistered(registry: PermissionExtensionRegistry, name: string, drop: (packageId: string | undefined, item: Record<string, unknown>) => boolean): void {
    if (typeof registry.listItems !== 'function' || typeof registry.unregisterItem !== 'function'
        || typeof registry.registerItem !== 'function') return;
    const held = (registry.listItems(PERMISSION_EXTENSION_TYPE) ?? [])
        .filter((it): it is Record<string, unknown> => isRecord(it) && it.name === name);
    if (held.length === 0) return;
    const keep = held.filter((it) => !drop(ownerOf(it), it));
    if (keep.length === held.length) return;
    for (let i = 0; i < held.length; i++) registry.unregisterItem(PERMISSION_EXTENSION_TYPE, name);
    for (const it of keep) registry.registerItem(PERMISSION_EXTENSION_TYPE, { ...it }, 'name', ownerOf(it));
}

/** What {@link resyncStoredPermissionExtensions} reads the store with. */
export interface StoredPermissionExtensionReads {
    /** The ACTIVE `permission_extension` rows of the set, each with its `package_id`. */
    readonly activeRows: () => Promise<ReadonlyArray<Record<string, unknown>> | null | undefined>;
    /** A row's stored body, its conversions replayed. */
    readonly bodyOf: (row: Record<string, unknown>) => unknown;
}

/**
 * After a `permission_extension` row of the set `name` is deleted: withdraw
 * every stored-row registration of the name, and register again the rows
 * still stored. A code pair's `permissionExtensions` entry is never touched.
 * A failed read throws before anything is withdrawn: an outage is not an
 * absence.
 */
export async function resyncStoredPermissionExtensions(
    registry: PermissionExtensionRegistry | undefined,
    name: string,
    reads: StoredPermissionExtensionReads,
): Promise<void> {
    if (!registry) return;
    const rows = await reads.activeRows();
    withdrawRegistered(registry, name, (_pkg, item) => item._storedRow === true);
    for (const row of rows ?? []) {
        const pkg = typeof row.package_id === 'string' && row.package_id !== '' ? row.package_id : undefined;
        if (!pkg) continue;
        try {
            registerStoredPermissionExtension(registry, reads.bodyOf(row), pkg, name);
        } catch (err: any) {
            // [ADR-0168 D4.7] Never served as no difference (the app's value):
            // the pair's row stands as unreadable, so the set grants nothing.
            let closed = false;
            try {
                registerStoredPermissionExtension(registry, 0, pkg, name);
                closed = true;
            } catch { /* the registry itself refuses: said below */ }
            console.error(
                `[Protocol] permission extension '${name}' of package '${pkg}' could not be registered again: ${err?.message ?? err}. `
                + (closed
                    ? 'It stands as unreadable, so the set grants nothing until the row is repaired or deleted (ADR-0168 D4.7).'
                    : 'The registry refused it; the next boot reads the row again.'),
            );
        }
    }
}
