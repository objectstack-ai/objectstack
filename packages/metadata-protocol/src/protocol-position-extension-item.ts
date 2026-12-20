// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2] A position extension is an authorable item of an app's
 * paired `.custom` package — the twin of the picklist-extension item
 * (`protocol-picklist-extension-item.ts`) for the security catalog.
 *
 * A customer adds permission sets to, or removes the app's own sets from, an
 * installed app's position in place: one `position_extension` row of the
 * app's pair, stored under the position's name, whose body is
 * `PositionExtensionSchema` (`extend`, `addSets`, `removeSets`, `basedOn`, no
 * `name`). It is written only by the Setup door (`writePositionAdjustment`,
 * `protocol-position-adjustment-write.ts`), through the item doors it marks
 * (save, draft promotion, delete), each save leaving a version in history;
 * every other write of a changed row is refused
 * (`protocol-position-adjustment-judge.ts`). Deleting it returns the app's
 * declaration, and the Setup door deletes it when both lists are empty. The security catalog reads it beside the
 * app's position (`@objectstack/core` `positionGrantedSets`) — never as a new
 * position definition (ADR-0168 R6).
 *
 * This module holds what the doors ask that is particular to the type:
 *
 *  - {@link positionExtensionItemRefusal} — the save / publish / restore gate,
 *    ADR-0168 D3.2 rules 1–6;
 *  - {@link registerStoredPositionExtension} — what every sync registers: the
 *    row as a registry item of `position_extension` under the position's name,
 *    stamped with the pair, its body as stored (an unreadable body included:
 *    the catalog reads it as unreadable, ADR-0168 D4.7, and never as absent);
 *  - {@link resyncStoredPositionExtensions} — after a delete, the stored rows
 *    that remain say which stay registered.
 *
 * The refusals are `VALIDATION_ERROR` / 400, the envelope of the twins'.
 */

import { z } from 'zod';
import { PositionExtensionSchema, AUDIENCE_ANCHOR_POSITIONS, BUILTIN_IDENTITY_NAMES } from '@objectstack/spec/identity';
import { customizationBasePackageId, isCustomizationPackage } from '@objectstack/spec/kernel';
import { MCP_AGENT_PERMISSION_SETS } from '@objectstack/spec/ai';
import { withoutProtectionEnvelope } from './protocol-object-extension-item.js';
import type { MetadataIssueEntry } from './protocol.js';

/** The metadata type of a position extension item. */
export const POSITION_EXTENSION_TYPE = 'position_extension' as const;

/** The manifest collection a pair's position extensions travel in (export and pair install). */
export const POSITION_EXTENSIONS_KEY = 'positionExtensions' as const;

/** The reserved kernel namespace a platform package declares (ADR-0150 D2). */
const PLATFORM_NAMESPACE = 'sys';

/**
 * The schema the doors' shape gate judges a `position_extension` body by:
 * `PositionExtensionSchema` itself, strict, over the body with the ADR-0010
 * envelope a read or a loader stamps peeled off (as its twins').
 */
export const POSITION_EXTENSION_ITEM_SCHEMA = z.preprocess(withoutRegistryName, PositionExtensionSchema);

/**
 * …and without the `name` a registry item carries: a manifest's
 * `positionExtensions` entry is registered under the position it adjusts
 * (`resolveMetadataItemName` stamps `name` = `extend`), and a read that serves
 * that registry item — an export of the pair — hands it back with the stamp.
 * Only a `name` equal to `extend` is the stamp; any other is the author's, and
 * the strict schema refuses it.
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
export interface PositionExtensionRegistry {
    listItems?(type: string, packageId?: string): readonly unknown[];
    getItem?(type: string, name: string): unknown;
    registerItem?(type: string, item: unknown, keyField?: string, packageId?: string): void;
    unregisterItem?(type: string, name: string): void;
    getPackage?(id: string): { manifest?: unknown } | undefined;
    isPackageDisabled?(packageId?: string): boolean;
    packageScopedHoldersOf?(type: string, name: string, callerPackageId?: string | null): readonly string[];
    getPackageScopedItem?(type: string, name: string, packageId: string): unknown;
    getEnvironmentScopedItem?(type: string, name: string): unknown;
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
export interface PositionExtensionItemSubject {
    /** The body as the door will store it. */
    item: unknown;
    /** The row name — the position it adjusts. */
    name: string;
    /** The RESOLVED package the row is written into (the door's `saveWriteBinding`). */
    binding: string | null | undefined;
    /** The engine's registry. Absent ⇒ the target and set checks are not asked. */
    registry: PositionExtensionRegistry | undefined;
}

const ownerOf = (item: unknown): string | undefined => {
    const owner = isRecord(item) ? item._packageId : undefined;
    return typeof owner === 'string' && owner !== '' && owner !== 'sys_metadata' ? owner : undefined;
};

/** The positions of the name the registry holds, each with the package that declared it. */
function positionsNamed(registry: PositionExtensionRegistry, name: string): Array<Record<string, unknown>> {
    const listed = typeof registry.listItems === 'function' ? registry.listItems('position') ?? [] : [];
    const named = listed.filter((p): p is Record<string, unknown> => isRecord(p) && p.name === name);
    if (named.length > 0) return named;
    const one = typeof registry.getItem === 'function' ? registry.getItem('position', name) : undefined;
    return isRecord(one) ? [one] : [];
}

/** Does the package declare the platform's namespace (ADR-0150 D2)? */
function isPlatformPackage(registry: PositionExtensionRegistry, packageId: string): boolean {
    try {
        const manifest = registry.getPackage?.(packageId)?.manifest as { namespace?: unknown } | undefined;
        return manifest?.namespace === PLATFORM_NAMESPACE;
    } catch {
        return false;
    }
}

/**
 * How many permission sets the entry resolves to at save: with `package`,
 * that package's set (0 or 1); without, the environment's reference — every
 * package holder plus the environment's own item. A registry without the
 * package-scoped reads (a stand-in) is read by name.
 */
function addedSetHolders(registry: PositionExtensionRegistry, name: string, pkg: string | undefined): number {
    const scoped = typeof registry.packageScopedHoldersOf === 'function'
        && typeof registry.getPackageScopedItem === 'function'
        && typeof registry.getEnvironmentScopedItem === 'function';
    if (!scoped) return isRecord(registry.getItem?.('permission', name)) ? 1 : 0;
    if (pkg !== undefined) {
        if (registry.isPackageDisabled?.(pkg) === true) return 0;
        return isRecord(registry.getPackageScopedItem!('permission', name, pkg)) ? 1 : 0;
    }
    const holders = (registry.packageScopedHoldersOf!('permission', name, null) ?? [])
        .filter((id) => registry.isPackageDisabled?.(id) !== true);
    const environment = isRecord(registry.getEnvironmentScopedItem!('permission', name)) ? 1 : 0;
    return holders.length + environment;
}

/**
 * The save, publish and restore doors' question for one `position_extension`
 * body, in order (ADR-0168 D3.2). `undefined` = admitted (or not this type).
 * A body that is malformed is left to the schema gate, which refuses it with
 * the schema's own sentence.
 *
 *  1. Only an app's paired `.custom` package writes it: a write bound to no
 *     package, or to a package that is not a pair, is refused.
 *  2. The row name is the target: `extend` equals the name it is filed under.
 *  3. The target is a position the pair's app declares. A built-in position
 *     (the audience anchors, the organization-identity positions) and a
 *     platform package's position are refused (D5 row 2); a position the app
 *     does not declare — another app's, the customer's own — is refused,
 *     naming who may adjust it.
 *  4. Every `addSets` entry resolves to exactly one set, is not one the app's
 *     position declares, is not also in `removeSets`, is listed once, and is
 *     not an agent ceiling set (ADR-0090 D10).
 *  5. Every `removeSets` entry is a set the app's position declares now.
 *  6. Both lists empty: the row adjusts nothing — the app's declaration is
 *     what deleting the row restores, so the save is refused, pointing to
 *     Setup's restore of the app's default, which deletes it (the row is
 *     never stored empty).
 *
 * Whether the package is writable is the door's own refusal
 * (`WRITABLE_PACKAGE_REQUIRED`), asked before any of this.
 */
export function positionExtensionItemRefusal(
    singularType: string,
    subject: PositionExtensionItemSubject,
): Error | undefined {
    if (singularType !== POSITION_EXTENSION_TYPE) return undefined;
    const { item, name, binding, registry } = subject;
    if (!isRecord(item)) return undefined;

    // 1.
    if (typeof binding !== 'string' || binding === '') {
        return refusal(
            `Position extension '${name}': a position extension is an item of the app's paired \`.custom\` package, `
            + 'and this write names none. Save it into the pair of the app that declares the position (`?package=<app id>.custom`).',
        );
    }
    if (!isCustomizationPackage(binding)) {
        return refusal(
            `Position extension '${name}' in package '${binding}': only an app's paired \`.custom\` package writes a `
            + `position extension (ADR-0168 D3), and '${binding}' is not one. Save it into the pair of the app that `
            + 'declares the position (`<app id>.custom`).',
        );
    }

    // 2.
    const target = typeof item.extend === 'string' ? item.extend : undefined;
    if (target === undefined) return undefined;
    if (target !== name) {
        const message = `Position extension '${name}' extends '${target}': a position extension is stored under the `
            + `name of the position it adjusts. Save it as '${target}', or set \`extend\` to '${name}'.`;
        return refusal(message, [{ path: 'extend', message }]);
    }

    const addSets = (Array.isArray(item.addSets) ? item.addSets : []).filter(isRecord);
    const removeSets = (Array.isArray(item.removeSets) ? item.removeSets : []).filter((n): n is string => typeof n === 'string');

    // 6. (asked before the registry: it needs none)
    if (addSets.length === 0 && removeSets.length === 0) {
        const message = `Position extension '${name}' adds no permission set and removes none, so it adjusts nothing. `
            + 'To return the position to the app\'s declaration, restore the app\'s default in Setup → Positions, which '
            + 'removes the row, instead of saving it empty.';
        return refusal(message, [{ path: 'addSets', message }]);
    }

    // 3.
    if ((AUDIENCE_ANCHOR_POSITIONS as readonly string[]).includes(target)
        || (BUILTIN_IDENTITY_NAMES as readonly string[]).includes(target)) {
        const message = `Position extension '${name}': '${target}' is a built-in position the platform composes, and no `
            + 'adjustment targets it (ADR-0168 D5 row 2). Bind a set to it through its own door, or adjust an app\'s position.';
        return refusal(message, [{ path: 'extend', message }]);
    }
    if (!registry) return undefined;
    const base = customizationBasePackageId(binding) as string;
    const candidates = positionsNamed(registry, target);
    const owned = candidates.find((p) => ownerOf(p) === base);
    if (!owned) {
        const owners = candidates.map(ownerOf);
        const declaredBy = owners.find((o) => o !== undefined);
        const message = declaredBy !== undefined
            ? `Position extension '${name}' in package '${binding}': position '${target}' is declared by '${declaredBy}', `
              + `not by '${base}', so only '${declaredBy}.custom' may adjust it (ADR-0168 D3).`
            : candidates.length > 0
                ? `Position extension '${name}': position '${target}' is the environment's own, not an app's — `
                  + 'edit its `permissionSets` directly; a position the customer created needs no extension.'
                : `Position extension '${name}' in package '${binding}': '${base}' declares no position named '${target}'. `
                  + `Name a position the app declares in \`extend\`.`;
        return refusal(message, [{ path: 'extend', message }]);
    }
    if (isPlatformPackage(registry, base)) {
        const message = `Position extension '${name}': position '${target}' ships with the platform package '${base}', `
            + 'and no adjustment targets what the platform ships (ADR-0168 D5 row 2).';
        return refusal(message, [{ path: 'extend', message }]);
    }
    const declared = (Array.isArray(owned.permissionSets) ? owned.permissionSets : [])
        .filter((n): n is string => typeof n === 'string');

    // 4.
    const issues: Array<{ path: string; message: string }> = [];
    const seen = new Set<string>();
    addSets.forEach((entry, index) => {
        const setName = typeof entry.name === 'string' ? entry.name : undefined;
        if (setName === undefined) return;
        const pkg = typeof entry.package === 'string' && entry.package !== '' ? entry.package : undefined;
        // A position names each set once, whichever package an entry names.
        const key = setName;
        const at = `addSets.${index}.name`;
        if (seen.has(key)) {
            issues.push({ path: at, message: `'${setName}' is listed twice — list each added set once` });
            return;
        }
        seen.add(key);
        if (declared.includes(setName)) {
            issues.push({ path: at, message: `'${setName}' is already a set the app's position declares — it needs no adding` });
            return;
        }
        if (removeSets.includes(setName)) {
            issues.push({ path: at, message: `'${setName}' is both added and removed — keep it in one list` });
            return;
        }
        // [ADR-0090 D10] An agent ceiling set is the permission ceiling of an AI
        // assistant connected over MCP, never a person's: no position, declared
        // or adjusted, gives it (the `position` door's refusal, held here for
        // the adjustment — `agent-ceiling-grant-refusal.ts`).
        if ((MCP_AGENT_PERMISSION_SETS as readonly string[]).includes(setName)) {
            issues.push({
                path: at,
                message: `'${setName}' is the permission ceiling of an AI assistant connected over MCP, not a permission set `
                    + 'for a person — a position cannot give it to its holders',
            });
            return;
        }
        const holders = addedSetHolders(registry, setName, pkg);
        if (holders === 0) {
            issues.push({
                path: at,
                message: pkg !== undefined
                    ? `package '${pkg}' holds no permission set '${setName}' — name the package that holds it`
                    : `no permission set '${setName}' is held in this environment — name an existing set`,
            });
        } else if (holders > 1) {
            issues.push({
                path: at,
                message: `'${setName}' is held by more than one package — name the one meant in \`package\``,
            });
        }
    });

    // 5.
    removeSets.forEach((setName, index) => {
        if (!declared.includes(setName)) {
            issues.push({
                path: `removeSets.${index}`,
                message: `'${setName}' is not a set position '${target}' declares — only the app's own sets can be removed`,
            });
        }
    });

    if (issues.length > 0) {
        return refusal(
            `Position extension '${name}' in package '${binding}' cannot be saved: `
            + issues.map((i) => `${i.path}: ${i.message}`).join('; ') + '.',
            issues,
        );
    }
    return undefined;
}

/**
 * Register a stored `position_extension` row as a registry item of its type,
 * under the position it adjusts and stamped with the package that wrote it —
 * where the security catalog reads it. The body is registered AS STORED: a
 * body the schema refuses is still registered, so the catalog reads it as
 * the pair's unreadable difference (ADR-0168 D4.7: the position distributes
 * no set) and never as no difference at all, which would fall back to the
 * app's default.
 *
 * The position is the row's name; a caller that knows only the body reads it
 * from `extend`. A row bound to no package is never registered: the doors
 * refuse to write one.
 *
 * @returns whether the row was registered. Throws `INVALID_METADATA` / 422
 *   for a row with no position to file it under.
 */
export function registerStoredPositionExtension(
    registry: PositionExtensionRegistry | undefined,
    body: unknown,
    packageId: string | null | undefined,
    rowName?: string,
): boolean {
    if (typeof packageId !== 'string' || packageId === '') return false;
    if (typeof registry?.registerItem !== 'function') return false;
    const record = isRecord(body) ? withoutProtectionEnvelope(body) as Record<string, unknown> : {};
    const name = typeof rowName === 'string' && rowName !== ''
        ? rowName
        : typeof record.extend === 'string' && record.extend !== '' ? record.extend : undefined;
    if (name === undefined) {
        const err = new Error(
            'stored position extension names no position: its body carries no `extend`, so the position it adjusts is unknown',
        ) as Error & { code: string; status: number };
        err.code = 'INVALID_METADATA';
        err.status = 422;
        throw err;
    }
    const item = isRecord(body)
        ? { ...record, name, _storedRow: true }
        // A body that is not an object at all: still the pair's row, unreadable.
        : { name, _unreadableBody: true, _storedRow: true };
    // Replace the package's prior registration of the row, keeping every other package's.
    withdrawRegistered(registry, name, (pkg) => pkg === packageId);
    registry.registerItem(POSITION_EXTENSION_TYPE, item, 'name', packageId);
    return true;
}

/**
 * Unregister every `position_extension` item of `name` whose package `drop`
 * selects, keeping (re-registering) the others. The registry's by-name
 * unregister takes one holder at a time, so every holder is taken and the
 * kept ones are put back.
 */
function withdrawRegistered(registry: PositionExtensionRegistry, name: string, drop: (packageId: string | undefined, item: Record<string, unknown>) => boolean): void {
    if (typeof registry.listItems !== 'function' || typeof registry.unregisterItem !== 'function'
        || typeof registry.registerItem !== 'function') return;
    const held = (registry.listItems(POSITION_EXTENSION_TYPE) ?? [])
        .filter((it): it is Record<string, unknown> => isRecord(it) && it.name === name);
    if (held.length === 0) return;
    const keep = held.filter((it) => !drop(ownerOf(it), it));
    if (keep.length === held.length) return;
    for (let i = 0; i < held.length; i++) registry.unregisterItem(POSITION_EXTENSION_TYPE, name);
    for (const it of keep) registry.registerItem(POSITION_EXTENSION_TYPE, { ...it }, 'name', ownerOf(it));
}

/** What {@link resyncStoredPositionExtensions} reads the store with. */
export interface StoredPositionExtensionReads {
    /** The ACTIVE `position_extension` rows of the position, each with its `package_id`. */
    readonly activeRows: () => Promise<ReadonlyArray<Record<string, unknown>> | null | undefined>;
    /** A row's stored body, its conversions replayed. */
    readonly bodyOf: (row: Record<string, unknown>) => unknown;
}

/**
 * After a `position_extension` row of the position `name` is deleted:
 * withdraw every stored-row registration of the name, and register again the
 * rows still stored. A code pair's `positionExtensions` entry is never
 * touched. A failed read throws before anything is withdrawn: an outage is
 * not an absence.
 */
export async function resyncStoredPositionExtensions(
    registry: PositionExtensionRegistry | undefined,
    name: string,
    reads: StoredPositionExtensionReads,
): Promise<void> {
    if (!registry) return;
    const rows = await reads.activeRows();
    withdrawRegistered(registry, name, (_pkg, item) => item._storedRow === true);
    for (const row of rows ?? []) {
        const pkg = typeof row.package_id === 'string' && row.package_id !== '' ? row.package_id : undefined;
        if (!pkg) continue;
        try {
            registerStoredPositionExtension(registry, reads.bodyOf(row), pkg, name);
        } catch (err: any) {
            // [ADR-0168 D4.7] Never served as no difference (the app's sets):
            // the pair's row stands as unreadable, so the position distributes no set.
            let closed = false;
            try {
                closed = registerStoredPositionExtension(registry, undefined, pkg, name);
            } catch { /* the registry itself refuses: said below */ }
            console.error(
                `[Protocol] position extension '${name}' of package '${pkg}' could not be registered again: ${err?.message ?? err}. `
                + (closed
                    ? 'It stands as unreadable, so the position distributes no set, the app\'s own included, until the row is '
                        + 'repaired or deleted (ADR-0168 D4.7).'
                    : 'The registry refused it; the next boot reads the row again.'),
            );
        }
    }
}

/**
 * [ADR-0168 D4.7] Why a stored `position_extension` body cannot be read at
 * boot, or `undefined` when it can be registered as it stands: a body that
 * is not an object, or one that names no position (no string `extend`). A
 * body that carries `extend` and fails the schema otherwise is registered as
 * stored, and the catalog reads it as unreadable there. A body that does not
 * parse as JSON never reaches here: its caller names the parse failure.
 */
export function unreadableStoredPositionExtensionReason(body: unknown): string | undefined {
    const stored = withoutProtectionEnvelope(body);
    if (!isRecord(stored)) {
        return `its body is not an object (${stored === null ? 'null' : Array.isArray(stored) ? 'an array' : typeof stored})`;
    }
    if (typeof stored.extend !== 'string' || stored.extend === '') return 'its body names no position (no `extend`)';
    return undefined;
}

/**
 * [ADR-0168 D4.7] Serve a stored `position_extension` row whose body cannot
 * be read CLOSED at boot, never as no row and never as a refused boot: a
 * body that does not parse (`body` is then `undefined`), one that is not an
 * object, or one that names no position (no `extend`). The row is registered
 * as its package's row of the position it is stored under — its body as
 * stored, or the unreadable mark when there is no object to keep — so the
 * security catalog reads it as the pair's unreadable difference: the
 * position distributes no set, the app's own included
 * (`@objectstack/core` `positionGrantedSets`). Which position it may close is
 * the catalog's to judge, as for any row: a row of a package that is not the
 * position's pair, or one addressed to a position no difference may target
 * (ADR-0168 D5 row 2), is skipped and named there. Deleting the row withdraws
 * it ({@link resyncStoredPositionExtensions}).
 *
 * A row with no name, or bound to no package, closes nothing and is named.
 */
export function serveUnreadableStoredPositionExtension(
    registry: PositionExtensionRegistry | undefined,
    body: unknown,
    rowName: unknown,
    packageId: string | undefined,
    reason: string,
): { readonly closed: boolean; readonly line: string } {
    const name = typeof rowName === 'string' && rowName !== '' ? rowName : undefined;
    const row = `stored ${POSITION_EXTENSION_TYPE}/${name ?? '(no name)'}${packageId ? ` of package '${packageId}'` : ''}`;
    const head = `[Protocol] [metadata_extension_unreadable] ${row} cannot be read: ${reason}.`;
    if (name === undefined) {
        return {
            closed: false,
            line: `${head} The row has no name, so the position it adjusts is unknown: it is not registered and closes `
                + 'nothing; the boot completes. The row is untouched in sys_metadata: delete it there.',
        };
    }
    if (!registerStoredPositionExtension(registry, isRecord(body) ? body : undefined, packageId, name)) {
        return {
            closed: false,
            line: `${head} It is not registered${packageId ? ' (there is no registry to serve it in)' : ': it is bound to no package, so it is no app\'s adjustment'}`
                + ' and closes nothing.',
        };
    }
    return {
        closed: true,
        line: `${head} Served closed (ADR-0168 D4.7): when '${packageId}' is the pair of the app that ships position `
            + `'${name}', the position distributes no permission set, the app's own included, until the row is repaired or `
            + 'deleted, never the app\'s sets, which could widen; who holds the position is unchanged. Correct it in Setup → '
            + 'Positions (only that page writes the row): adjust the position again, or restore the app\'s default, which '
            + 'deletes the row and serves the app\'s sets again.',
    };
}
