// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0131 D6] The `unmanaged` install mode's copy-once import — the PURE half:
 * what one package body contains, what of it the import can write, and every
 * refusal that can be judged from the body alone.
 *
 * A package installs one of two ways. MANAGED: the package is the authority,
 * it upgrades, and nothing it ships may be edited. UNMANAGED (the spelling
 * ruled on the D6 execution card, 2026-10-11): every metadata item is copied
 * ONCE into the environment ledger, becomes this environment's own metadata,
 * which the next save edits, and never follows an upgrade. The package's
 * protection lock is not copied, in either spelling: see "The lock is not
 * copied" below. The orchestration —
 * reading the store, minting the base, writing each item through
 * `saveMetaItem`, deleting the base when a write fails — is
 * `ObjectStackProtocolImplementation.importUnmanagedPackage` (`protocol.ts`).
 * This module holds the parts that need no store, so each is testable alone.
 *
 * ## What the import writes, and the one rule behind every refusal
 *
 * The import writes METADATA ITEMS: the elements of every manifest collection
 * (`PLURAL_TO_SINGULAR`, the one map the artifact loader and the authoring lint
 * read to decide which collections exist) plus the assembled `viewItems`
 * channel, each through the same save door a Studio edit takes. It does the
 * part of a managed install the manifest service does, and nothing more.
 *
 * The rule (the stage-0 ACCEPT's Q5 and Q7 answers): a declared mode is
 * enforced, there is no partial copy, and every refusal that can be judged is
 * raised BEFORE the base exists. So a body carrying anything the copy cannot
 * reproduce as environment rows is refused whole, naming each key:
 *
 *  - a type the registry declares runtime-uncreatable (`allowRuntimeCreate:
 *    false`) — asked of the save door's own predicate, handed in by the caller,
 *    never a list kept here. ⛔ The `OS_METADATA_WRITABLE` hatch is NOT
 *    consulted: opening it for the import would be a second write path;
 *  - code, which has no metadata form at all;
 *  - extensions of ANOTHER package's items, which the environment ledger has no
 *    row for;
 *  - the artifact envelope (`packages`, a nested `manifest`), because one
 *    import copies one package.
 *
 * ## Translations are copied; seeds only when the door asks; deployment configuration never
 *
 *  - `translations` (i18n bundles) are COPIED, converted: each locale of each
 *    bundle becomes one `translation` item named `<namespace>_<locale>` (the
 *    locale lower-cased, its hyphens underscored — `crm_zh_cn`), the bundles
 *    that declare one locale deep-merged in declaration order, as the i18n
 *    service merges bundles. A managed install's bundles reload at every boot
 *    because its install-ledger entry is replayed; an unmanaged install has no
 *    ledger entry, so its bundles live where environment translations live —
 *    in the environment ledger, reloaded at every boot by the
 *    authored-translation sync;
 *  - `data` (seed datasets) is data, never a metadata item of the package (the
 *    artifact loader says so beside its collection map), so a copy of the
 *    metadata does not carry it; the install door that calls this verb states
 *    what it did with it. [#30808] When that door ASKS for the sample data
 *    (`seedData`, door-stated like `actor`, off by default), each dataset is
 *    written into the base as one `seed` item ({@link unmanagedSeedItems}) — the
 *    copy's SEED RECEIPT in the environment ledger. The door loads the rows
 *    from those stored bodies, owned by the installer, and the purge door
 *    deletes exactly them by the same `externalId` match it runs for a managed
 *    install's ledger body, so no row gains a marker key. Under a rename only
 *    the dataset's `object` follows the copy's object name: the records are
 *    data, written verbatim, so each `externalId` value stays the one the
 *    package shipped;
 *  - deployment configuration (`i18n`, `requires`, `datasourceMapping`, `api`,
 *    …) is read by the BOOT of the stack that declares it, never by an install
 *    of a package, in either mode.
 *
 * ## The lock is not copied, in either spelling, and each one dropped is named
 *
 * An item a package ships may carry an ADR-0010 protection lock in two
 * spellings: the private envelope every metadata type declares (`_lock`,
 * `_lockReason`, `_lockSource`, `_lockDocsUrl`; §3.3), and the author-facing
 * `protection: { lock, reason, docsUrl }` block the managed loader translates
 * into that envelope (Phase 4.3). The save door keeps the envelope on purpose
 * (a lock an administrator authors on an environment item binds), so a copy
 * written with it answered the next save `403 ITEM_LOCKED`, against D6's
 * "editable in Studio like anything authored there"; the block it stored
 * verbatim and bound nothing, so the vendor's lock vanished unnamed. The
 * ruling on the D6 lock fork (record 6119681934, letter A) settles both: the
 * package permitted `unmanaged` through its `installModes`, so it chose to let
 * environments take editable copies, and a lock whose source is the package
 * has nothing to stand on once the package is no longer the authority. So the
 * plan writes every item without its lock, in either spelling
 * ({@link stripUnmanagedImportLock}), and the import's answer lists each lock
 * it dropped with the package's reason (`strippedLocks`) — the lock a managed
 * install would have bound, so an administrator reads why the vendor locked an
 * item before editing it. ⛔ Not silent: a lock that binds (`no-overlay`,
 * `no-delete`, `full`) is always listed.
 *
 * Two things are left exactly as the save door judges them today, so no
 * refusal of the import changes: a lock the spec's declarations refuse (it
 * reaches the door as declared, and is refused there), and a `protection`
 * block on a type whose schema does not declare one (`action`, `hook`, `page`:
 * the door refuses it as an unrecognized key). Which types declare the block
 * is asked of the save door's own schema resolver, never of a list.
 *
 * The classification of every key is spec's
 * ({@link UNMANAGED_INSTALL_KEY_DISPOSITIONS}, `@objectstack/spec/kernel`), the
 * one table `defineStack` also reads to refuse a package that permits
 * `unmanaged` while carrying what this import refuses. Every key it does not
 * classify is refused as unrecognised: a key added to the stack later is
 * refused here, loudly, until it is classified — never silently skipped.
 */

import {
    ManifestSchema,
    manifestIdRefusal,
    deriveNamespaceFromPackageId,
    UNMANAGED_INSTALL_KEY_DISPOSITIONS,
    unmanagedInstallValueCarries,
    MetadataProtectionFields,
    validateObjectNamespacePrefix,
} from '@objectstack/spec/kernel';
import type { ImportUnmanagedPackageResponse } from '@objectstack/spec/api';
import { METADATA_ITEM_NAME_PATTERN, PLURAL_TO_SINGULAR, applyProtection } from '@objectstack/spec/shared';
import { ASSEMBLED_VIEW_ITEMS_KEY, expandViewContainer, isAggregatedViewContainer } from '@objectstack/spec/ui';
import { postureEnforcesWall, type TenancyPosture } from '@objectstack/spec/security';
import { isPullOnlyJob } from '@objectstack/spec/system';
import { resolveTenancyPosture } from '@objectstack/types';
import { itemDiscriminator } from '@objectstack/metadata-core';
import { deriveViewContainerObject } from '@objectstack/metadata/view-container';
import {
    METADATA_ITEM_NAME_STORAGE_LIMIT,
    PLATFORM_RESERVED_NAMESPACES,
    planNamespaceRename,
    type NamespaceRename,
} from './package-namespace-rename.js';

/**
 * Every collection the import copies: manifest key → metadata type. The
 * manifest-collection spelling plus the assembled `viewItems` channel, which a
 * managed install registers as `view` items too. Order is the spelling map's,
 * with `viewItems` last, so a view container is written before a standalone
 * view of the same object.
 */
export const UNMANAGED_IMPORT_COLLECTIONS: ReadonlyArray<readonly [key: string, type: string]> = [
    ...Object.entries(PLURAL_TO_SINGULAR),
    [ASSEMBLED_VIEW_ITEMS_KEY, 'view'],
];

/** One item the import writes, in write order. */
export interface UnmanagedImportItem {
    /** Canonical (singular) metadata type. */
    type: string;
    /** The name it is saved under — a view container's is the object it binds. */
    name: string;
    /** The manifest key it came from. */
    key: string;
    /**
     * The body as the package declared it, less its protection lock in either
     * spelling ({@link stripUnmanagedImportLock}), and a flow's
     * `defaultActive` copied as its `status` ({@link copyUnmanagedFlowSwitch}).
     */
    body: Record<string, unknown>;
    /** The view names a container expands into (empty for every other item). */
    expands: readonly string[];
    /**
     * [#30794] The name the PACKAGE declares the item under, when the copy is
     * renamed into a `targetNamespace` and `name` is its copy name; absent
     * when the copy keeps the source's names.
     */
    sourceName?: string;
}

/** Everything the import needs from the body, judged. */
export interface UnmanagedImportPlan {
    sourcePackageId: string;
    sourceVersion?: string;
    /** The base's namespace — the request's `targetNamespace`, else the source's. */
    namespace: string;
    /** The source's namespace, declared or derived from its id. */
    sourceNamespace: string;
    /**
     * [#30794] The rename into {@link namespace}, when it differs from the
     * source's — the duplicate's own engine (`package-namespace-rename.ts`).
     * Every item's `name` and `expands` are already its copy names; the
     * caller rewrites each body with it after converting it.
     */
    rename?: NamespaceRename;
    targetPackageId: string;
    /** The manifest the new base is installed with. */
    baseManifest: Record<string, unknown>;
    items: UnmanagedImportItem[];
    /** Every lock the items were stripped of, in write order — the answer's `strippedLocks`. */
    strippedLocks: UnmanagedImportStrippedLock[];
}

/**
 * One protection lock an item was shipped with and its copy does not keep — an
 * entry of the answer's `strippedLocks`, typed from that one declaration
 * (`ImportUnmanagedPackageResponseSchema`), never restated here.
 */
export type UnmanagedImportStrippedLock = ImportUnmanagedPackageResponse['strippedLocks'][number];

/**
 * The ADR-0010 envelope keys an unmanaged copy does not carry, each judged by
 * the declaration every metadata type spreads (`MetadataProtectionFields`):
 * the three the ruling on the D6 lock fork names, and `_lockDocsUrl`, the
 * fourth member of the same lock family, which means nothing once `_lock` is
 * gone.
 */
const STRIPPED_ENVELOPE_KEYS = {
    _lock: MetadataProtectionFields._lock,
    _lockReason: MetadataProtectionFields._lockReason,
    _lockSource: MetadataProtectionFields._lockSource,
    _lockDocsUrl: MetadataProtectionFields._lockDocsUrl,
} as const;

/** The author-facing lock block (ADR-0010 Phase 4.3), stripped where the item's type declares it. */
const PROTECTION_KEY = 'protection';

/** The slice of a declaration the strip asks: does it admit this value? */
export interface DeclaredValueJudge {
    safeParse(value: unknown): { success: boolean };
}

/**
 * [ADR-0131 D6, ADR-0010 §3.3 and Phase 4.3] An item's body as its unmanaged
 * copy is written: without its lock in either spelling — the envelope keys
 * ({@link STRIPPED_ENVELOPE_KEYS}) and, on a type whose schema declares one,
 * the `protection` block — and the lock it dropped, when that lock binds
 * (`no-overlay`, `no-delete`, `full`).
 *
 * The lock reported is the one a MANAGED install of the same body would bind,
 * computed by the managed loader's own translation (`applyProtection`) on a
 * scratch copy of the lock keys, never re-derived here. That translation lets
 * the block win: a body carrying both `_lock` and `protection` is bound — and
 * so reported — once, with the block's `lock` and `reason`. `'none'` declares
 * no lock, so nothing is reported for it, nor for an item that carries no lock.
 *
 * Handed on UNTOUCHED, with no report, so the save door judges the body as the
 * package declared it and refuses it:
 *  - a lock key whose value its declaration refuses (`_lock: 'locked'`, a
 *    reason that is not a string, a malformed `protection` block). A refused
 *    `_lock*` value fails the door's parse, `422 INVALID_METADATA`. On a type
 *    that declares `protection`, a body still carrying its block (a malformed
 *    block, or one beside a refused `_lock*` value) meets the door's
 *    `protection` refusal first, `400 VALIDATION_ERROR`
 *    (`protectionBlockRefusal` in `protocol.ts`);
 * and left in place:
 *  - a `protection` block on a type whose schema does not declare one
 *    (`protectionDeclaration` absent) — the door refuses it as an
 *    unrecognized key, as it always did.
 *
 * @param protectionDeclaration The schema the save door judges `protection` by
 *   on this item's type, or `undefined` when the type declares no such key.
 *
 * Returns the SAME body when there is nothing to strip.
 */
export function stripUnmanagedImportLock(
    type: string,
    name: string,
    body: Record<string, unknown>,
    protectionDeclaration?: DeclaredValueJudge,
): { body: Record<string, unknown>; stripped?: UnmanagedImportStrippedLock } {
    const envelopeKeys = (Object.keys(STRIPPED_ENVELOPE_KEYS) as Array<keyof typeof STRIPPED_ENVELOPE_KEYS>)
        .filter((key) => key in body);
    const block = protectionDeclaration !== undefined && PROTECTION_KEY in body;
    if (envelopeKeys.length === 0 && !block) return { body };
    if (!envelopeKeys.every((key) => STRIPPED_ENVELOPE_KEYS[key].safeParse(body[key]).success)) return { body };
    if (block && !protectionDeclaration.safeParse(body[PROTECTION_KEY]).success) return { body };

    // The lock a managed install would bind: the loader's own translation, run
    // on a scratch object holding only the lock keys, so nothing it stamps
    // (`_provenance`, `_lockSource`) reaches the copy.
    const scratch: Record<string, unknown> = {};
    for (const key of ['_lock', '_lockReason'] as const) if (body[key] !== undefined) scratch[key] = body[key];
    if (block && body[PROTECTION_KEY] !== undefined) scratch[PROTECTION_KEY] = body[PROTECTION_KEY];
    applyProtection(scratch);
    const lock = scratch._lock;
    const reason = scratch._lockReason;

    const rest: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(body)) {
        if (key in STRIPPED_ENVELOPE_KEYS || (block && key === PROTECTION_KEY)) continue;
        rest[key] = value;
    }
    // Past the parses above, the bound lock is absent or one of the four
    // declared states, and every state but `'none'` refuses a save or a delete.
    if (lock === undefined || lock === 'none') return { body: rest };
    return {
        body: rest,
        stripped: {
            type,
            name,
            lock: lock as UnmanagedImportStrippedLock['lock'],
            ...(typeof reason === 'string' ? { reason } : {}),
        },
    };
}

/**
 * [#34655, ADR-0126 §4] A flow's `defaultActive`, copied as the switch the
 * copy has. The key is the default of the packaged-flow switch (the
 * activation ledger), and a copy is the environment's own flow, switched by
 * its `status`: the engine refuses the key on such a flow. So the copy keeps
 * what the package shipped, in the copy's own switch:
 *  - `defaultActive: false` → `status: 'obsolete'` (switched off, as Studio's
 *    switch writes it), unless the status already disarms the flow
 *    (`obsolete` / `invalid`), which is kept;
 *  - `defaultActive: true` → dropped, the status as declared.
 *
 * A value that is not a boolean is handed on untouched, so the save door
 * judges the body as the package declared it and refuses it. Returns the SAME
 * body when there is nothing to copy.
 */
export function copyUnmanagedFlowSwitch(type: string, body: Record<string, unknown>): Record<string, unknown> {
    if (type !== 'flow' || typeof body.defaultActive !== 'boolean') return body;
    const { defaultActive, ...rest } = body;
    if (defaultActive === false && rest.status !== 'obsolete' && rest.status !== 'invalid') {
        rest.status = 'obsolete';
    }
    return rest;
}

/** One reason a body cannot be imported, naming the key that carries it. */
export interface UnmanagedImportFinding {
    key: string;
    reason: string;
}

/** An ADR-0112 error: a registered `code`, its `status`, optional `details`. */
function refusal(code: string, status: number, message: string, details?: Record<string, unknown>): Error {
    return Object.assign(new Error(message), { code, status, ...(details ? { details } : {}) });
}

/** A malformed request: no `code`, so a boundary answers the status-derived `VALIDATION_ERROR`. */
function invalidRequest(message: string): Error {
    return Object.assign(new Error(message), { statusCode: 400 });
}

/**
 * The deployment's REQUESTED tenancy posture, or `null` when the configured
 * value is unrecognised. Requested, never in force (the stage-0 ACCEPT's Q2):
 * a degraded walled boot reports `single` in force and would admit a copy into
 * a deployment its operator declared multi-tenant. Read per call, as
 * `resolveTenancyPosture` reads `process.env` live by contract.
 */
export function requestedTenancyPosture(): TenancyPosture | null {
    try {
        return resolveTenancyPosture();
    } catch {
        return null;
    }
}

/**
 * The walled-posture refusal, or `null` on a `single` deployment. An
 * unrecognised posture value is read as WALLED — the fail-closed direction
 * ADR-0105 argues for on exactly this input, and the one the protocol's other
 * posture gate takes.
 */
export function unmanagedInstallPostureRefusal(
    sourcePackageId: string,
    posture: TenancyPosture | null = requestedTenancyPosture(),
): Error | null {
    if (posture !== null && !postureEnforcesWall(posture)) return null;
    const named = posture === null
        ? 'an unrecognised OS_TENANCY_POSTURE value, read as walled'
        : `the '${posture}' tenancy posture`;
    return refusal(
        'UNMANAGED_INSTALL_WALLED_POSTURE',
        409,
        `Package '${sourcePackageId}' cannot be installed unmanaged on this deployment: it runs ${named}. `
        + 'An unmanaged install copies the package into ONE shared, editable environment ledger, which a '
        + 'deployment that walls organizations from each other cannot hold. Install the package managed '
        + 'instead, or install it unmanaged on a single-organization deployment.',
        { posture: posture ?? 'unrecognised' },
    );
}

/** The uncopyable refusal, naming every finding. */
export function unmanagedInstallUncopyable(sourcePackageId: string, findings: UnmanagedImportFinding[]): Error {
    const shown = findings.slice(0, 5).map((f) => `\`${f.key}\` — ${f.reason}`).join('; ');
    const more = findings.length > 5 ? ` (+${findings.length - 5} more)` : '';
    return refusal(
        'UNMANAGED_INSTALL_UNCOPYABLE',
        422,
        `Package '${sourcePackageId}' cannot be installed unmanaged: ${shown}${more}. An unmanaged install `
        + 'copies every item into the environment ledger or copies nothing, so a package carrying what '
        + 'cannot be copied is refused whole. Install it managed instead.',
        { findings },
    );
}

/** Read a string-valued key, or `undefined`. */
function stringKey(body: Record<string, unknown>, key: string): string | undefined {
    const value = body[key];
    return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * Judge a package body and plan its import. Throws the first refusal the body
 * alone can answer; the store-backed refusals (collisions, an existing target,
 * an owned namespace) are the caller's.
 *
 * @param isRuntimeCreatable The save door's own "may a new item of this type be
 *   created" predicate — passed in so this module never keeps a second answer.
 * @param loadOrderOf The registry's `loadOrder` for a type, so an object is
 *   written before the views and apps that name it.
 */
export function planUnmanagedImport(
    manifest: Record<string, unknown>,
    options: {
        targetPackageId?: string;
        targetName?: string;
        /**
         * [#30794] The namespace the copy is renamed into; absent keeps the
         * source's. Judged here, by the manifest key's own declaration.
         */
        targetNamespace?: string;
        /**
         * [#30808] The install door asked for the package's sample data: each
         * `data` dataset is planned as a `seed` item of the base, after every
         * other item ({@link unmanagedSeedItems}). Absent or `false`, `data` is
         * left to the door, as before.
         */
        seedData?: boolean;
        isRuntimeCreatable: (type: string) => boolean;
        loadOrderOf: (type: string) => number;
        /**
         * The schema the save door judges `protection` by on a type, or
         * `undefined` when that type's schema declares no such key — read off
         * the door's own resolver, so this module keeps no list of types.
         */
        protectionDeclarationOf: (type: string) => DeclaredValueJudge | undefined;
    },
): UnmanagedImportPlan {
    // The source id, parsed through its declaration — the sentence is the
    // declaration's, surfaced, as every package door surfaces it.
    const rawId = manifest.id;
    const declaredId = ManifestSchema.shape.id.safeParse(rawId);
    if (!declaredId.success) {
        const [issue] = declaredId.error.issues;
        throw invalidRequest(
            typeof rawId === 'string' && issue?.message ? issue.message : manifestIdRefusal('manifest.id', rawId),
        );
    }
    const sourcePackageId = declaredId.data;

    const collectionTypes = new Map(UNMANAGED_IMPORT_COLLECTIONS);
    const findings: UnmanagedImportFinding[] = [];
    const identity: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(manifest)) {
        if (value === undefined) continue;
        const type = collectionTypes.get(key);
        if (type !== undefined) {
            if (!options.isRuntimeCreatable(type) && Array.isArray(value) && value.length > 0) {
                findings.push({
                    key,
                    reason: `${value.length} '${type}' item(s); the metadata-type registry declares '${type}' `
                        + 'runtime-uncreatable, so no environment row can hold one',
                });
            }
            // [ADR-0153 D11] A job row can hold the `pull` run form alone: the
            // save door refuses the rest (`runtimeJobRefusal`), after the base exists.
            if (type === 'job' && Array.isArray(value)) {
                const code = value.filter((job) => !isPullOnlyJob(job))
                    .map((job) => `'${String((job as { name?: unknown } | null)?.name)}'`);
                if (code.length > 0) {
                    findings.push({
                        key,
                        reason: `job(s) ${code.join(', ')} run code (\`body\` or \`handler\`), which runs only from a package; `
                            + 'an environment row can hold a job whose only run form is `pull`',
                    });
                }
            }
            continue;
        }
        const disposition = UNMANAGED_INSTALL_KEY_DISPOSITIONS[key];
        // A refusing key that carries nothing — `functions: {}`, `plugins: []` —
        // has nothing to refuse: a refusal names content, never a spelling.
        if ((disposition === 'code' || disposition === 'uncopyable' || disposition === 'envelope')
            && !unmanagedInstallValueCarries(value)) {
            continue;
        }
        switch (disposition) {
            case 'identity':
                identity[key] = value;
                break;
            case 'code':
                findings.push({ key, reason: 'code, which has no metadata form an environment row can hold' });
                break;
            case 'uncopyable':
                findings.push({
                    key,
                    reason: 'it extends items another package owns, and the environment ledger has no row for that',
                });
                break;
            case 'envelope':
                findings.push({
                    key,
                    reason: key === 'packages'
                        ? 'a release artifact carrying several packages — import each package body on its own'
                        : 'a nested manifest — flatten the bundle (its manifest fields beside its collections) first',
                });
                break;
            case 'converted':
                // Copied as `translation` items — refused whole if that type
                // ever stops being one the save door may create.
                if (unmanagedInstallValueCarries(value) && !options.isRuntimeCreatable(TRANSLATION_TYPE)) {
                    findings.push({
                        key,
                        reason: `copied as '${TRANSLATION_TYPE}' items, and the metadata-type registry declares `
                            + `'${TRANSLATION_TYPE}' runtime-uncreatable`,
                    });
                }
                break;
            case 'door':
                // [#30808] Asked for, the sample data is copied as `seed` items —
                // refused whole if that type ever stops being one the save door
                // may create, as `translations` is above.
                if (key === SEED_DATA_KEY && options.seedData === true && unmanagedInstallValueCarries(value)
                    && !options.isRuntimeCreatable(UNMANAGED_SEED_TYPE)) {
                    findings.push({
                        key,
                        reason: `the sample data was asked for and is copied as '${UNMANAGED_SEED_TYPE}' items, and the `
                            + `metadata-type registry declares '${UNMANAGED_SEED_TYPE}' runtime-uncreatable`,
                    });
                }
                break;
            case 'base':
            case 'deployment':
                break;
            default:
                findings.push({ key, reason: 'not a key a package body declares, so the import cannot place it' });
        }
    }
    if (findings.length > 0) throw unmanagedInstallUncopyable(sourcePackageId, findings);

    // The SOURCE's namespace: every name the package declares carries its
    // prefix. Without a `targetNamespace` it is the base's too (the stage-0
    // ACCEPT's Q3): the base must own that prefix for the save door's
    // namespace rule to admit the copied object names.
    const declaredNamespace = stringKey(manifest, 'namespace');
    const sourceNamespace = declaredNamespace ?? deriveNamespaceFromPackageId(sourcePackageId) ?? undefined;
    if (sourceNamespace === undefined) {
        throw invalidRequest(
            `Cannot determine the namespace of package '${sourcePackageId}': it declares none, and none derives `
            + 'from its id. Declare `namespace` on the package — every copied object name carries it.',
        );
    }

    // [#30794] ⭐ RENAME-ON-INSTALL, UNMANAGED ONLY. A `targetNamespace` is the
    // base's namespace and the prefix every copied object name takes, so it
    // is parsed by the manifest key's own declaration
    // (`ManifestSchema.shape.namespace`, never a hand-copied regex) and ⛔
    // refused, never sanitised — the rule `duplicatePackage` keeps for its
    // own `targetNamespace`. A platform-reserved namespace is shared by many
    // packages, so it is refused too. Q3's reason for keeping the source
    // namespace is that a copy INTO an existing base breaks that base's
    // namespace on export; a copy into a NEW base under a namespace of its
    // own breaks nothing, and the renamed copy's names are the copy's own.
    const targetNamespace = options.targetNamespace;
    if (targetNamespace !== undefined) {
        const declared = ManifestSchema.shape.namespace.safeParse(targetNamespace);
        if (!declared.success) {
            const rule = declared.error.issues[0]?.message ?? 'See `manifest.namespace`';
            // `INVALID_REQUEST` / 400 with `details.targetNamespace`, as the
            // documented refusal row and the rename refusal below answer: a
            // code-less 400 reaches the boundary as the status-derived
            // `VALIDATION_ERROR`, and the install-local door withholds its reason.
            throw refusal(
                'INVALID_REQUEST',
                400,
                `Invalid package namespace '${targetNamespace}' on \`targetNamespace\`. ${rule}. It becomes the `
                + 'copy\'s `manifest.namespace` and the prefix of every copied object name.',
                { targetNamespace },
            );
        }
        if (PLATFORM_RESERVED_NAMESPACES.has(targetNamespace)) {
            throw refusal(
                'INVALID_REQUEST',
                400,
                `\`targetNamespace\` '${targetNamespace}' is a platform-reserved namespace `
                + `(${[...PLATFORM_RESERVED_NAMESPACES].map((ns) => `'${ns}'`).join(', ')}), which many packages share, `
                + 'so it cannot carry one copy\'s names. Name a namespace of the copy\'s own.',
                { targetNamespace },
            );
        }
    }
    const namespace = targetNamespace ?? sourceNamespace;

    // The target: a NEW base whose id differs from the source (Q3).
    const targetPackageId = options.targetPackageId ?? `${sourcePackageId}-copy`;
    const declaredTarget = ManifestSchema.shape.id.safeParse(targetPackageId);
    if (!declaredTarget.success) {
        throw invalidRequest(manifestIdRefusal('targetPackageId', targetPackageId));
    }
    if (targetPackageId === sourcePackageId) {
        throw invalidRequest(
            `\`targetPackageId\` '${targetPackageId}' is the source package's own id. An unmanaged install writes `
            + 'into a NEW base whose id differs from the source, so nothing is registered under the source id '
            + 'and a later managed install of it is refused by name. Omit `targetPackageId` for '
            + `'${sourcePackageId}-copy', or name another id.`,
        );
    }

    // Each item as its copy is written: without the package's lock, every
    // lock dropped listed in write order (the D6 lock-fork ruling, record
    // 6119681934). After the sort, so the list reads in the order items land.
    const strippedLocks: UnmanagedImportStrippedLock[] = [];
    let items = enumerateItems(manifest, options.loadOrderOf, sourceNamespace).map((item) => {
        const { body, stripped } = stripUnmanagedImportLock(
            item.type, item.name, item.body, options.protectionDeclarationOf(item.type),
        );
        if (stripped) strippedLocks.push(stripped);
        const copied = copyUnmanagedFlowSwitch(item.type, body);
        return copied === item.body ? item : { ...item, body: copied };
    });

    // [#30794] ⭐ THE RENAME RUNS AFTER THE VIEW CONTAINERS ARE EXPANDED, through
    // the duplicate's own engine. The items above are named as the package
    // declares them — a container under the object it binds, the names it
    // expands into listed, each locale's translations under
    // `<sourceNamespace>_<locale>` — which is the set of rows a stored base
    // holds, so the engine renames exactly what `duplicatePackage` renames:
    // a container follows its object, every name it expands into takes its
    // object's copy name (`<object>.<viewKey>`), and a translation item is
    // named `<targetNamespace>_<locale>` with the object keys inside it
    // renamed. Every refusal the names alone can answer is raised here,
    // before the base exists: an object whose copy name is claimed, and a
    // copy name the item grammar or the storage identifier limit refuses.
    // The bodies are rewritten by the caller, after each is converted to
    // today's protocol — the order the duplicate rewrites in.
    let rename: NamespaceRename | undefined;
    if (namespace !== sourceNamespace) {
        const planned = planNamespaceRename({
            sourcePackageId,
            sourceNamespace,
            targetNamespace: namespace,
            items: items.map((item) => ({ type: item.type, name: item.name, body: item.body })),
            retryVerb: 'install',
        });
        const objectNames = items.filter((item) => item.type === 'object').map((item) => item.name);
        const contradicted = declaredNamespace === undefined
            ? derivedNamespaceContradiction(sourcePackageId, sourceNamespace, namespace, objectNames)
            : declaredNamespaceContradiction(sourcePackageId, declaredNamespace, namespace, objectNames);
        if (contradicted !== undefined) throw unmanagedInstallRenameRefusal(sourcePackageId, namespace, contradicted);
        const refused: UnmanagedImportRenameRefusal[] = [];
        for (const item of items) {
            const reason = (item.type === 'object' ? planned.objectRefusal(item.name) : undefined)
                ?? planned.copyNameRefusal(item.type, item.name);
            if (reason !== undefined) refused.push({ type: item.type, name: item.name, reason });
            for (const view of item.expands) {
                const expanded = planned.copyNameRefusal('view', view);
                if (expanded !== undefined) refused.push({ type: 'view', name: view, reason: expanded });
            }
        }
        if (refused.length > 0) throw unmanagedInstallRenameRefusal(sourcePackageId, namespace, refused);
        items = items.map((item) => ({
            ...item,
            name: planned.copyName(item.type, item.name),
            expands: item.expands.map((view) => planned.copyName('view', view)),
            sourceName: item.name,
        }));
        rename = planned;
    }
    // [#30808] The sample data, when the door asked for it: one `seed` item per
    // dataset, after every other item, so each object a dataset fills is
    // written (and its table made) before the seed naming it.
    if (options.seedData === true && unmanagedInstallValueCarries(manifest[SEED_DATA_KEY])) {
        const objectRenames = rename?.objectRenames;
        items = [...items, ...unmanagedSeedItems(manifest[SEED_DATA_KEY], (object) => objectRenames?.get(object) ?? object)];
    }
    const sourceVersion = stringKey(manifest, 'version');
    const baseManifest: Record<string, unknown> = {
        ...identity,
        id: targetPackageId,
        name: options.targetName ?? stringKey(manifest, 'name') ?? sourcePackageId,
        namespace,
    };
    return {
        sourcePackageId,
        ...(sourceVersion !== undefined ? { sourceVersion } : {}),
        namespace,
        sourceNamespace,
        ...(rename !== undefined ? { rename } : {}),
        targetPackageId,
        baseManifest,
        items,
        strippedLocks,
    };
}

/**
 * ⛔ A DERIVED NAMESPACE THE OBJECT NAMES CONTRADICT IS REFUSED, NEVER RENAMED.
 * When the body declares no `namespace`, the source namespace is a guess
 * (`deriveNamespaceFromPackageId`), and the rename engine trusts it: an object
 * name without that prefix takes the target prefix in front of its whole name
 * (ADR-0048 §3.5 as amended). When the producer's real namespace was dropped
 * from the manifest, its objects still carry it, and that rule turns the copy
 * into `<target>_<real>_<name>` beside items the swap left alone, one app in
 * three spellings.
 *
 * The signal is a prefix the object names SHARE, never one name's shape: a
 * single name cannot tell a two-word short name (`purchase_order`) from a
 * foreign prefix (`demoasset_site`). So when no object carries the derived
 * prefix, every group of two or more object names beginning with the same
 * first segment is refused: each object of the group at its own name, naming
 * the derived namespace and the shared prefix, and asking for the missing key.
 * A stray object beside the group (`site` beside `demoasset_asset` and
 * `demoasset_site`) neither joins the refusal nor lifts it; one object
 * carrying the derived prefix confirms the guess, and nothing is refused.
 *
 * Decided to stay as the ADR rename (a test pins each): a package whose object
 * names share no first segment (`purchase_order` beside `asset_owner`, bare
 * `asset` beside `site`), and a single foreign-prefixed name — one name
 * carries no signal, so `demoasset_asset` alone copies as
 * `<target>_demoasset_asset`. Refused as one family with the group above: a
 * two-word short name its own package repeats (`purchase_order` beside
 * `purchase_item`), stray or not — `namespace` declared on the package, with
 * every object named under it, lifts it.
 *
 * Object names only: ADR-0129 D2 puts the namespace on object names, while a
 * package's flows, datasets or reports may be named without it, and its
 * translation items are named by this planner. Without a rename the save
 * door's own prefix rule refuses the same names (`NAMESPACE_PREFIX`), and the
 * stray beside a refused group with them, so this is asked only on the rename
 * path.
 *
 * @returns one refusal per object of a shared prefix, or `undefined` when the
 *   names do not contradict the derived namespace.
 */
function derivedNamespaceContradiction(
    sourcePackageId: string,
    derivedNamespace: string,
    targetNamespace: string,
    objectNames: readonly string[],
): UnmanagedImportRenameRefusal[] | undefined {
    if (objectNames.some((name) => name.startsWith(`${derivedNamespace}_`))) return undefined;
    // By first segment. A name whose first segment is the derived namespace
    // carries the derived prefix, so it returned above.
    const bySegment = new Map<string, string[]>();
    for (const name of objectNames) {
        const separator = name.indexOf('_');
        if (separator <= 0) continue;
        const segment = name.slice(0, separator);
        bySegment.set(segment, [...(bySegment.get(segment) ?? []), name]);
    }
    const refused: UnmanagedImportRenameRefusal[] = [];
    for (const [segment, names] of bySegment) {
        if (names.length < 2) continue;
        const whole = names.length === objectNames.length;
        const sharing = whole
            ? `every one of its ${objectNames.length} object names begins '${segment}_'`
            : `${names.length} of its ${objectNames.length} object names `
                + `(${names.map((n) => `'${n}'`).join(', ')}) begin '${segment}_'`;
        // A declared namespace is held to every object name
        // ({@link declaredNamespaceContradiction}), so where the group is not the
        // whole package the remedy names the other objects too: declaring the
        // group's prefix alone would be refused on the next attempt.
        const remedy = whole
            ? 'Declare `namespace` on the package, the prefix its object names carry, then install again.'
            : 'Declare `namespace` on the package, the prefix its object names carry, and name every other '
                + 'object under that namespace too, then install again.';
        for (const name of names) {
            refused.push({
                type: 'object',
                name,
                reason: `Object '${name}' is not copied: package '${sourcePackageId}' declares no \`namespace\`, so its `
                    + `namespace was derived from its id as '${derivedNamespace}', but ${sharing} instead. Renamed `
                    + `into namespace '${targetNamespace}' it would be '${targetNamespace}_${name}', keeping a prefix `
                    + `the package never declared. ${remedy}`,
            });
        }
    }
    if (refused.length === 0) return undefined;
    const order = new Map(objectNames.map((name, i) => [name, i]));
    return refused.sort((a, b) => (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0));
}

/**
 * ⛔ A DECLARED NAMESPACE THE OBJECT NAMES CONTRADICT IS REFUSED, NEVER RENAMED.
 * A package that declares `namespace` states the prefix every object it
 * defines carries (ADR-0129 D2), and every authoring door holds it to that:
 * `defineStack` (`STACK_NAMESPACE_PREFIX_INVALID`), the publish pre-flight and
 * the save door (`NAMESPACE_PREFIX`) ask one judge,
 * `validateObjectNamespacePrefix`, which this asks too. An object name the
 * judge refuses under the declared namespace is no spelling the package could
 * author, so it is not the "name that lacks the package's prefix" ADR-0048
 * §3.5's rename puts the target in front of: renamed, `demoasset_asset` under
 * a declared `other` would copy as `<target>_demoasset_asset`, a prefix the
 * package never declared, and a bare `lead` under a declared `crm` as
 * `<target>_lead`, a name no door would have stored under the source. Each
 * such object is refused at its own name, naming
 * the declared namespace and the judge's sentence. A namespace-less package is
 * the legacy shape the judge skips, so its unprefixed names keep the ADR
 * rename ({@link derivedNamespaceContradiction}). Without a rename the save
 * door refuses the same names, so this is asked only on the rename path.
 *
 * @returns one refusal per object the judge refuses, or `undefined` when
 *   every object name carries the declared prefix.
 */
function declaredNamespaceContradiction(
    sourcePackageId: string,
    declaredNamespace: string,
    targetNamespace: string,
    objectNames: readonly string[],
): UnmanagedImportRenameRefusal[] | undefined {
    const refused = objectNames.flatMap((name) => {
        const violation = validateObjectNamespacePrefix(name, declaredNamespace);
        return violation === null ? [] : [{
            type: 'object',
            name,
            reason: `Object '${name}' is not copied: package '${sourcePackageId}' declares \`namespace\` `
                + `'${declaredNamespace}', and its prefix rule refuses the name: ${violation} Renamed into namespace `
                + `'${targetNamespace}' it would be '${targetNamespace}_${name}': the rename puts the target in place `
                + 'of the declared prefix, and this name carries none to replace. Declare the `namespace` the object '
                + 'names carry, or name each object under the declared one, then install again.',
        }];
    });
    return refused.length > 0 ? refused : undefined;
}

/** [#30794] One item the rename into a `targetNamespace` cannot copy, and why. */
export interface UnmanagedImportRenameRefusal {
    type: string;
    name: string;
    reason: string;
}

/**
 * [#30794] The rename refusal: the package cannot be copied into
 * `targetNamespace` as it declares its names, naming every item. Raised before
 * the base exists — by the planner for what the names alone answer, and by the
 * import for a reference collision a converted body meets. `INVALID_REQUEST` /
 * 400, the code the body's own unwritable names answer
 * ({@link enumerateItems}).
 */
export function unmanagedInstallRenameRefusal(
    sourcePackageId: string,
    targetNamespace: string,
    refused: UnmanagedImportRenameRefusal[],
): Error {
    const shown = refused.slice(0, 3).map((r) => r.reason).join(' ');
    const more = refused.length > 3 ? ` (+${refused.length - 3} more)` : '';
    return refusal(
        'INVALID_REQUEST',
        400,
        `Package '${sourcePackageId}' cannot be installed unmanaged into namespace '${targetNamespace}': `
        + `${refused.length} item(s) cannot be renamed. ${shown}${more} Nothing was installed.`,
        { targetNamespace, refused },
    );
}

/** The metadata type a `translations` bundle's locales are copied as. */
const TRANSLATION_TYPE = 'translation';

/** [#30808] The package body key that carries the seed datasets. */
const SEED_DATA_KEY = 'data';

/** [#30808] The metadata type a seed dataset is copied as when the door asks for the sample data. */
export const UNMANAGED_SEED_TYPE = 'seed';

/**
 * [#30808] The `data` datasets as the copy's `seed` items — the seed receipt
 * the install door loads the rows from and the purge door deletes them by.
 *
 *  - Each dataset is ONE item, in declaration order, named after the object it
 *    fills as the copy names it: `<object>_seed`, then `<object>_seed_2`, … for
 *    a second dataset of one object (a per-locale pair, say).
 *  - The body is the dataset as the package declared it, with `object` set to
 *    the copy's name for it (`copyObjectName`, the rename's own object map).
 *    ⛔ Nothing else is rewritten: the records are data, not metadata, so the
 *    rename engine's free-text rewrite — which turns any value spelled like a
 *    source object name into the copy's — never reaches them, and every
 *    `externalId` value (the purge's identity) is the one the package shipped.
 *  - A dataset that is not an object, or names no object or no records, refuses
 *    the import before anything is written (`INVALID_REQUEST` / 400), as an
 *    unnamed item does; so does an item name the save door's grammar refuses.
 */
export function unmanagedSeedItems(
    value: unknown,
    copyObjectName: (object: string) => string,
): UnmanagedImportItem[] {
    const problems: string[] = [];
    if (!Array.isArray(value)) {
        problems.push(`\`${SEED_DATA_KEY}\` is not an array of seed datasets`);
    }
    const items: UnmanagedImportItem[] = [];
    const perObject = new Map<string, number>();
    (Array.isArray(value) ? value : []).forEach((dataset: unknown, index) => {
        if (!isPlainRecord(dataset)) {
            problems.push(`\`${SEED_DATA_KEY}[${index}]\` is not a seed dataset object`);
            return;
        }
        if (typeof dataset.object !== 'string' || dataset.object === '') {
            problems.push(`\`${SEED_DATA_KEY}[${index}]\` names no \`object\``);
            return;
        }
        if (!Array.isArray(dataset.records)) {
            problems.push(`\`${SEED_DATA_KEY}[${index}]\` (object '${dataset.object}') has no \`records\` array`);
            return;
        }
        const object = copyObjectName(dataset.object);
        const nth = (perObject.get(object) ?? 0) + 1;
        perObject.set(object, nth);
        const name = nth === 1 ? `${object}_seed` : `${object}_seed_${nth}`;
        if (!METADATA_ITEM_NAME_PATTERN.test(name) || name.length > METADATA_ITEM_NAME_STORAGE_LIMIT) {
            problems.push(`\`${SEED_DATA_KEY}[${index}]\` would be copied as the seed item ${JSON.stringify(name)}, which is not a legal metadata item name`);
            return;
        }
        items.push({ type: UNMANAGED_SEED_TYPE, name, key: SEED_DATA_KEY, body: { ...dataset, object }, expands: [] });
    });
    if (problems.length > 0) {
        const shown = problems.slice(0, 5).join('; ');
        throw refusal(
            'INVALID_REQUEST',
            400,
            `The package's sample data cannot be copied as written: ${shown}`
            + `${problems.length > 5 ? ` (+${problems.length - 5} more)` : ''}. Nothing was installed.`,
        );
    }
    return items;
}

/** A plain `{ … }` object — the shape a bundle, and each group in it, takes. */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Merge `later` into `earlier`, later winning per leaf — the merge the i18n
 * service applies when two bundles declare one locale, so the copied item
 * resolves exactly as the two bundles did. Arrays and scalars replace.
 */
function mergeTranslationData(earlier: Record<string, unknown>, later: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = { ...earlier };
    for (const [key, value] of Object.entries(later)) {
        const prior = out[key];
        out[key] = isPlainRecord(prior) && isPlainRecord(value) ? mergeTranslationData(prior, value) : value;
    }
    return out;
}

/**
 * The item name a locale's translations are copied under: the package's
 * namespace, then the locale lower-cased with its hyphens underscored
 * (`crm` + `zh-CN` → `crm_zh_cn`) — a name the save door's grammar admits, and
 * one that no other package's copy of the same locale can take.
 */
export function unmanagedTranslationItemName(namespace: string, locale: string): string {
    return `${namespace}_${locale.toLowerCase().replace(/-/g, '_')}`;
}

/**
 * The `translations` bundles as `translation` items — one per locale, the
 * bundles that declare a locale merged in declaration order. Each item is the
 * locale's groups as the bundle declares them, plus `name` and `locale`: the
 * `translation` metadata type's item shape, which takes the same groups as a
 * bundle entry. Problems are reported, never skipped: a bundle that is not a
 * map of locales, a locale whose data is not an object, and an item name the
 * save door's grammar refuses (no item is answered for those).
 *
 * [#43949] Exported because a package body's translations are written back as
 * items by two doors — this unmanaged install and the install of a paired
 * customization package (`@objectstack/cloud-connection`) — and both name them
 * alike. A bundle carries no item name, so the name is the locale's: a second
 * install of the same body saves over the same items, and two items of one
 * language, exported as two bundles in the order the server merges them, are
 * merged back into one item that serves every text both served.
 */
export function packageTranslationItems(
    value: unknown,
    namespace: string,
    problems: string[],
): Array<{ name: string; locale: string; body: Record<string, unknown> }> {
    if (!Array.isArray(value)) {
        problems.push('`translations` is not an array of translation bundles');
        return [];
    }
    const byLocale = new Map<string, Record<string, unknown>>();
    value.forEach((bundle: unknown, index) => {
        if (!isPlainRecord(bundle)) {
            problems.push(`\`translations[${index}]\` is not a translation bundle (a map of locale to translations)`);
            return;
        }
        for (const [locale, data] of Object.entries(bundle)) {
            if (!isPlainRecord(data)) {
                problems.push(`\`translations[${index}].${locale}\` is not a locale's translation data`);
                continue;
            }
            const prior = byLocale.get(locale);
            byLocale.set(locale, prior ? mergeTranslationData(prior, data) : data);
        }
    });
    return [...byLocale].flatMap(([locale, data]) => {
        const name = unmanagedTranslationItemName(namespace, locale);
        if (!METADATA_ITEM_NAME_PATTERN.test(name)) {
            problems.push(`\`translations\` locale '${locale}' names the item ${JSON.stringify(name)}, which is not a legal metadata item name`);
            return [];
        }
        return [{ name, locale, body: { ...data, name, locale } }];
    });
}

/**
 * Every item of every collection, named the way the artifact loader names it
 * (a `defineView` container takes the object it binds), plus the `translation`
 * items the `translations` bundles convert into — validated, and sorted into
 * write order. Refuses a collection that is not an array, an item that is not
 * an object or has no name, a name the save door's grammar refuses, and two
 * items claiming one name (for an email template, one name in one language).
 */
function enumerateItems(
    manifest: Record<string, unknown>,
    loadOrderOf: (type: string) => number,
    namespace: string,
): UnmanagedImportItem[] {
    const items: Array<UnmanagedImportItem & { rank: [number, number, number] }> = [];
    const problems: string[] = [];
    if (unmanagedInstallValueCarries(manifest.translations)) {
        packageTranslationItems(manifest.translations, namespace, problems).forEach(({ name, body }, index) => {
            items.push({
                type: TRANSLATION_TYPE,
                name,
                key: 'translations',
                body,
                expands: [],
                rank: [loadOrderOf(TRANSLATION_TYPE), UNMANAGED_IMPORT_COLLECTIONS.length, index],
            });
        });
    }
    UNMANAGED_IMPORT_COLLECTIONS.forEach(([key, type], keyIndex) => {
        const value = manifest[key];
        if (value === undefined) return;
        if (!Array.isArray(value)) {
            problems.push(`\`${key}\` is not an array of ${type} definitions`);
            return;
        }
        value.forEach((body: unknown, index) => {
            if (body === null || typeof body !== 'object' || Array.isArray(body)) {
                problems.push(`\`${key}[${index}]\` is not a ${type} definition object`);
                return;
            }
            const container = type === 'view' && isAggregatedViewContainer(body);
            const named = (body as { name?: unknown }).name;
            const name = container || (type === 'view' && !named)
                ? deriveViewContainerObject(body)
                : (typeof named === 'string' ? named : undefined);
            if (typeof name !== 'string' || name === '') {
                problems.push(`\`${key}[${index}]\` has no name`);
                return;
            }
            if (!METADATA_ITEM_NAME_PATTERN.test(name)) {
                problems.push(`\`${key}[${index}]\` is named ${JSON.stringify(name)}, which is not a legal metadata item name`);
                return;
            }
            const expands = container ? expandViewContainer(name, body).map((v) => v.name) : [];
            items.push({
                type,
                name,
                key,
                body: body as Record<string, unknown>,
                expands,
                rank: [loadOrderOf(type), keyIndex, index],
            });
        });
    });
    const seen = new Map<string, string>();
    for (const item of items) {
        // One slot per name, or per member of it for a type whose identity is a
        // pair: a package's email template in two languages is two items
        // ({@link itemDiscriminator}), each saved into its own row.
        const member = itemDiscriminator(item.type, item.body);
        const slot = `${item.type}/${item.name}${member === undefined ? '' : ` (${member})`}`;
        const first = seen.get(slot);
        if (first !== undefined) problems.push(`two items claim ${slot} (\`${first}\` and \`${item.key}\`)`);
        else seen.set(slot, item.key);
    }
    if (problems.length > 0) {
        const shown = problems.slice(0, 5).join('; ');
        // `INVALID_REQUEST` / 400: the save door's own code for a name its
        // grammar refuses, raised here for every item at once instead of for
        // the first one after the base exists.
        throw refusal(
            'INVALID_REQUEST',
            400,
            `The package body cannot be imported as written: ${shown}`
            + `${problems.length > 5 ? ` (+${problems.length - 5} more)` : ''}.`,
        );
    }
    items.sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2]);
    return items.map(({ rank: _rank, ...item }) => item);
}
