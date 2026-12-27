// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0126 §7.1, amendment ruling 2] THE PERMISSION-SET CLONE DOOR:
 * `POST /security/permission-sets/:name/clone`, body `{ name, label, description?, package? }`,
 * `name` and `label` required, the set closed. `description` (objectstack#41215)
 * replaces the source's description with the administrator's own words.
 *
 * ## Why it exists
 *
 * A packaged permission set is a locked base (the 2026-08-24 lock-and-clone
 * rule, `plugin-security`'s `packaged-permission-set-lock.ts`), and the
 * sanctioned way to customize one is a clone under a new name. Until this door
 * the only clone was the Setup action `clone_permission_set`, which reads a
 * `sys_permission_set` ROW and posts its columns back to the data door. ADR-0131
 * D3 gives the catalog one home, the environment registry, and the catalog rows
 * are being retired: on a database with no `sys_permission_set` rows that
 * action has nothing to read. This door reads the definition where the catalog
 * keeps it and writes the copy where the catalog keeps it, so it works with
 * zero rows.
 *
 * It is the permission-set twin of the flow clone door
 * (`POST /automation/:name/clone`, `../flow-clone.ts`), and it keeps that
 * door's three load-bearing rules:
 *
 *  1. **Whole-definition copy — ⛔ never param-list assembly.** The copy is the
 *     catalog definition, minus {@link PERMISSION_SET_CLONE_DROPPED_KEYS}, with
 *     `name` and `label` set. No facet is enumerated, so none can be forgotten
 *     — the facet drop commit 5cb62d88b measured on the param-list clone (three
 *     of six facets silently absent) cannot happen here. A permission set has
 *     no `status`, so the mutation set is two fields, not the flow's three.
 *  2. **No linkage to the base.** The copy carries no provenance envelope, and
 *     no field or response key naming what it was copied from (ADR-0126 §9).
 *     It is a NEW set beside its base, never an override of it (ADR-0146 D6).
 *  3. **A new name, mandatory.** A name the catalog already holds — the
 *     source's own included — is refused 409, and the save itself is
 *     create-only, so a row written between the check and the save is refused
 *     too rather than overwritten.
 *
 * ## The keys the server drops — ONE declared list
 *
 * {@link PERMISSION_SET_CLONE_DROPPED_KEYS} is the one place that says which
 * keys never ride onto a clone. It is the server's declaration, not a client's
 * deny-list: a client never sends a body for the copy, only the new name and
 * label. Three groups, each for its own reason:
 *
 *  - **the provenance envelope** — derived from the spec
 *    (`MetadataProtectionFields`, `METADATA_READ_DECORATIONS`), so an envelope
 *    key added there is dropped here the day it lands. Carried over, `_packageId`
 *    would make the copy a package artifact (the ancestry ADR-0126 §9 rules
 *    out) and `_lock` would leave the copy as locked as its base;
 *  - **the package-authoring keys** — `packageId`, `managedBy` (ADR-0086 D3
 *    record provenance) and `protection` (the package author's lock block): each
 *    states who ships the SOURCE. The package the copy lands in is the save's
 *    own context (`saveMetaItem`'s `packageId`, see "Where the copy lands"),
 *    never a body key: a body `packageId` naming the source's package would be
 *    refused by the owner-binding rule (`permissionSetOwnerBindingRefusal`)
 *    the moment it disagreed with the row the save writes;
 *  - **the privilege decisions** — `adminScope` (an ADR-0090 D12
 *    delegated-administration grant) and `isDefault` (an ADR-0090 D5 suggestion
 *    to bind the set to every signed-in member). Putting either on a brand-new
 *    set on the admin's behalf is a privilege decision, not a field copy — the
 *    exclusion the lock-and-clone rule made for `admin_scope`, extended to the
 *    one other key whose effect is to hand the set to people. The admin grants
 *    either deliberately on the copy if it needs one, and the response says so
 *    ({@link PERMISSION_SET_CLONE_NOTICE}).
 *
 * ## Where the copy lands — ADR-0146 D3/D6 ("new similar")
 *
 * A customer's own set is a NEW set in the package that holds their changes
 * (ADR-0146 D6), so the door decides one package:
 *
 *  - **`package` given** — it must be an installed, writable package whose
 *    dependency closure reaches the source's package and every object the set
 *    grants on; the one check both "new similar" doors ask
 *    (`newSimilarTargetRefusal`, `./new-similar-target.ts`), else refused with
 *    nothing written. [#38174] A source a kernel package ships asks no
 *    source-package question: a kernel package is in every package's
 *    resolution closure (ADR-0150 D3), and the copy is a new set, not a
 *    change to the kernel's. The objects the set grants on are still asked.
 *    [#40333, ruling record 7882924148] A target that is the installed
 *    organization customization package (ADR-0146 D3: its id AND its
 *    namespace, `isOrganizationCustomizationPackageIn`) asks neither closure
 *    question, the source's package nor the objects: the save into that
 *    package admits a set granting on any installed app's objects, so a copy
 *    is judged as the plain create into it is, and only the installed and
 *    writable questions remain. A package under that id with another
 *    namespace is an author's package and is asked both;
 *  - **omitted, the source shipped by a kernel package** (scope `system` /
 *    `cloud`: the platform's own sets, `member_default` among them) — a kernel
 *    package has no paired customization package in this version (ruling
 *    record 6691217245), so the copy has no package to land in, and a new
 *    item with no package is refused `422 WRITABLE_PACKAGE_REQUIRED`
 *    (ADR-0070 D1, #38174), nothing saved: the caller names one with
 *    `package`;
 *  - **omitted, the source shipped by a read-only package X** — X's paired
 *    customization package `<X>.custom`, answered by N-13's ensure door
 *    (`ensureCustomizationPackage`, `@objectstack/metadata-protocol`), the
 *    ONLY creation path of the pair: created when absent, reused when present;
 *  - **omitted, the source in a writable package** (a base the customer owns,
 *    or already `<X>.custom`) — that package: the ensure door refuses a
 *    writable base, whose changes go into it directly;
 *  - **omitted, the source authored in the environment** (no package) — no
 *    package to land in either, so refused the same `422` (#38174).
 *
 * The response names the package (`package`) and
 * the notice says where the copy went ({@link permissionSetCloneNotice}), named
 * by a stable code beside it ({@link permissionSetCloneNoticeCode}).
 *
 * ## Authority
 *
 * The metadata door's own: `manage_metadata` (or `isSystem`), asked through the
 * shared `metaWriteCapabilityVerdict` the `/meta` save door asks, because the
 * clone IS a metadata save of a `permission` item (#22621 → A: catalog writes
 * stay with `manage_metadata` holders). ⛔ No new gate, and ⛔ not the ADR-0126
 * §5 activation gate: a clone creates a new artifact and takes nothing away
 * from any tenant, exactly as the flow clone door reasons.
 *
 * Then, as at every catalog write door, the walled catalog refusal
 * (`walledCatalogWriteVerdict`, ADR-0131 D3): under `isolated` / `group` the
 * catalog is shared by every organization, so the clone is the platform
 * operator's. That is D3's own refusal ("the server refuses anyway"), not a new
 * gate; under `single` it is inert.
 *
 * ## A source two packages hold — `?package=` (ADR-0150 D3/D5, #32164)
 *
 * A permission set is identified by `(package, name)` (ADR-0150 D4). A source
 * name two packages hold is the D3 refusal when the request names no package:
 * `409 RESOURCE_CONFLICT`, the resolver's sentence and every candidate
 * structured (`candidates: [{ kind: 'package', packageId }]`, the activation
 * door's shape), nothing saved — never the "nothing to clone" `404` a miss
 * answers. `?package=PKG`, the exact qualifier `/meta` reads, clones exactly
 * PKG's set; a PKG that does not hold the name is refused `409` naming the
 * holders. The query names the SOURCE's package because the body's `package`
 * already names where the copy LANDS. A target name the rule refuses is a name
 * the catalog holds, so it is taken (`409`), as a resolved one is. The query
 * set is closed (AGENTS route rule 5): `package` alone, refused `400
 * VALIDATION_ERROR` otherwise. With one holder, a request that names no
 * package answers as before.
 */

import { METADATA_READ_DECORATIONS, MetadataProtectionFields } from '@objectstack/spec/kernel';
import { SnakeCaseIdentifierSchema } from '@objectstack/spec/shared';
import { metaWriteCapabilityVerdict, walledCatalogWriteVerdict } from '@objectstack/metadata-core';
import { readEffectiveTenancyPosture } from './activation-gate.js';
import { resolveCatalogReference, securityCatalogReaderOf, type SecurityCatalogEntry } from '@objectstack/core';
import {
    PERMISSION_SET_DOOR_QUERY_PARAMS,
    readPermissionSetPackageQuery,
    refusedNameAnswer,
    resolvePermissionSetAddress,
} from './catalog-activation.js';
import { isWritablePackage, kernelPackageScope, type ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { newSimilarTargetRefusal, newSimilarTargetRefusalAnswer } from './new-similar-target.js';
import { isOrganizationCustomizationPackageIn } from './package-organization-customization.js';
import { decodePathSegment } from '../path-segment.js';
import { validationFailure } from '../validation-failure.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import { multiReplicaPairCreationRefusal, multiReplicaPackageChangeError } from '../multi-replica-package-refusal.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import { catalogNotImplemented } from './own-door-bridge.js';
import { operationUserMessage } from '@objectstack/core';

/** The door's first path segment under `/security`. */
export const PERMISSION_SET_CLONE_SEGMENT = 'permission-sets';

/** The metadata type the door reads and writes. */
const PERMISSION_METADATA_TYPE = 'permission';

/** The two fields a clone mutates (ADR-0126 §7.1; a permission set has no `status`). */
export const PERMISSION_SET_CLONE_MUTATED_FIELDS = ['name', 'label'] as const;

/**
 * The keys that never survive onto a clone — see the module doc for why each
 * group is here. Exported so the tests assert against the same constant the
 * door applies, never a restated copy.
 */
export const PERMISSION_SET_CLONE_DROPPED_KEYS: readonly string[] = Object.freeze([
    ...METADATA_READ_DECORATIONS,
    ...Object.keys(MetadataProtectionFields),
    'packageId',
    'managedBy',
    'protection',
    'adminScope',
    'isDefault',
]);

/**
 * What a successful clone tells the caller: what was not copied, and that the
 * copy grants nobody until it is given to someone.
 */
export const PERMISSION_SET_CLONE_NOTICE =
    'The copy is a new permission set authored in this system, with no link to the set it was copied '
    + 'from: changes to that set do not reach it. Not copied: delegated-admin scope (`adminScope`) and the '
    + 'everyone-baseline suggestion (`isDefault`) — grant either deliberately on the copy if it needs one. '
    + 'The copy is held by nobody yet: add it to a position, or assign it to users.';

/**
 * Where a clone landed, as the door decided it (module doc, "Where the copy lands"):
 * the package, or `null` for an environment-wide save, and whether the door
 * created that package for this copy (only ever the paired `<X>.custom`).
 */
export interface PermissionSetCloneLanding {
    readonly packageId: string | null;
    readonly created: boolean;
    /**
     * The kernel package that shipped the source, when the copy went
     * environment-wide because that package has no pair; absent otherwise.
     */
    readonly kernelSource?: string;
}

/**
 * [#29727] The stable code for each notice variant, served beside the notice
 * as `data.noticeCode`. One code per landing, so a console can show the
 * sentence in its own language without a parameter key: the one value the
 * sentence carries, the package, is already on the answer as `data.package`.
 * A console maps a code it knows to its own sentence and falls back to
 * `notice` verbatim for a code it does not know; `notice` stays the English
 * fallback. Keyed by {@link PermissionSetCloneLandingKind}, the same key
 * {@link permissionSetCloneNotice} composes its sentence from, so code and
 * sentence cannot drift.
 *
 * [#38174] The two `environmentWide*` codes name a `null` landing, which the
 * save now refuses (ADR-0070 D1: a new item with no package), so the door
 * answers neither for a new copy: that request is answered `422
 * WRITABLE_PACKAGE_REQUIRED` instead. They stay in this map (and in a
 * console's table) only because the landing kind still names the `null`
 * landing the door asks the save for; retiring the kind is a follow-up, not a
 * contract change, as this map is runtime-internal.
 */
export const PERMISSION_SET_CLONE_NOTICE_CODES = Object.freeze({
    environmentWide: 'PERMISSION_SET_CLONE_ENVIRONMENT_WIDE',
    environmentWideKernelSource: 'PERMISSION_SET_CLONE_ENVIRONMENT_WIDE_KERNEL_SOURCE',
    inPackage: 'PERMISSION_SET_CLONE_IN_PACKAGE',
    inCreatedPackage: 'PERMISSION_SET_CLONE_IN_CREATED_PACKAGE',
} as const);

/** Which of the four notices a landing is told with. */
export type PermissionSetCloneLandingKind = keyof typeof PERMISSION_SET_CLONE_NOTICE_CODES;

/** The one place a landing is sorted into its notice variant. */
export function permissionSetCloneLandingKind(landing: PermissionSetCloneLanding): PermissionSetCloneLandingKind {
    if (landing.packageId === null) return landing.kernelSource !== undefined ? 'environmentWideKernelSource' : 'environmentWide';
    return landing.created ? 'inCreatedPackage' : 'inPackage';
}

/**
 * The notice for one landing: where the copy went, in the server's words,
 * ahead of {@link PERMISSION_SET_CLONE_NOTICE}.
 */
export function permissionSetCloneNotice(landing: PermissionSetCloneLanding): string {
    const kind = permissionSetCloneLandingKind(landing);
    if (kind === 'environmentWide') {
        return 'The copy was saved environment-wide, in no package, as the set it was copied from is. '
            + PERMISSION_SET_CLONE_NOTICE;
    }
    if (kind === 'environmentWideKernelSource') {
        return `The copy was saved environment-wide, in no package: the set it was copied from is shipped by kernel `
            + `package '${landing.kernelSource}', which has no paired customization package in this version. Name a `
            + 'writable package with `package` to keep the copy in it instead. '
            + PERMISSION_SET_CLONE_NOTICE;
    }
    return `The copy was saved in package '${landing.packageId}'`
        + (kind === 'inCreatedPackage' ? ', created for it to hold your changes to the package the set came from' : '')
        + ', beside the original rather than in place of it, and travels with that package. '
        + PERMISSION_SET_CLONE_NOTICE;
}

/** The code naming {@link permissionSetCloneNotice}'s sentence for the same landing. */
export function permissionSetCloneNoticeCode(landing: PermissionSetCloneLanding): string {
    return PERMISSION_SET_CLONE_NOTICE_CODES[permissionSetCloneLandingKind(landing)];
}

/** ADR-0112 status for a target name the catalog already holds. */
export const PERMISSION_SET_CLONE_NAME_TAKEN_STATUS = 409;

/**
 * Does this request belong to the door? Every `POST` whose third segment is
 * `clone` under `permission-sets`, with no upper bound on depth, so the arm is
 * exactly as wide as the match: a deeper path is refused by the arm with the
 * shape named, never passed on to the suggestion routes.
 */
export function isPermissionSetCloneWrite(parts: readonly string[], method: string): boolean {
    return method === 'POST' && parts[0] === PERMISSION_SET_CLONE_SEGMENT && parts[2] === 'clone';
}

/**
 * Build the clone of `source` under `target`: a deep copy of the whole
 * definition, {@link PERMISSION_SET_CLONE_DROPPED_KEYS} removed, then exactly
 * {@link PERMISSION_SET_CLONE_MUTATED_FIELDS} set.
 *
 * DEEP copy, not a spread: the source is the registry's own object, shared with
 * every reader of the catalog (`SecurityCatalogEntry.definition`, "never mutate
 * it"), so a shallow copy would leave the clone sharing its `objects` / `fields`
 * maps with the base. The result is not validated here: the metadata save
 * validates it against `PermissionSetSchema`, one policy, not a second.
 */
export function clonePermissionSetDefinition(
    source: Readonly<Record<string, unknown>>,
    target: { name: string; label: string; description?: string },
): Record<string, unknown> {
    const copy = structuredClone(source) as Record<string, unknown>;
    for (const key of PERMISSION_SET_CLONE_DROPPED_KEYS) delete copy[key];
    copy.name = target.name;
    copy.label = target.label;
    // [objectstack#41215] The description the administrator wrote, in their
    // language, replaces the source's; an empty one leaves the copy without
    // one. Left out of the body, the source's is kept, as before.
    if (target.description !== undefined) {
        if (target.description.trim() === '') delete copy.description;
        else copy.description = target.description;
    }
    return copy;
}

/**
 * [#30255] The grant keys of the SOURCE's `objects` map — what the save is told
 * the copy inherits ({@link handlePermissionSetCloneWrite} step 7). Read from the
 * source, not from the copy, so only a key the source already holds is ever
 * passed, whatever {@link clonePermissionSetDefinition} does to the copy.
 */
export function inheritedGrantObjectsOf(source: Readonly<Record<string, unknown>>): string[] {
    const objects = source.objects;
    return objects && typeof objects === 'object' && !Array.isArray(objects) ? Object.keys(objects) : [];
}

/**
 * Every object a permission set grants on: the keys of its `objects` map, the
 * object half of each `fields` key (`object.field`), and each row-level rule's
 * `object` — the three places `PermissionSetSchema` names an object. These are
 * what a given target's dependency closure must reach.
 */
export function permissionSetObjectNames(definition: Readonly<Record<string, unknown>>): string[] {
    const names = new Set<string>();
    const objects = definition.objects;
    if (objects && typeof objects === 'object' && !Array.isArray(objects)) {
        for (const name of Object.keys(objects)) names.add(name);
    }
    const fields = definition.fields;
    if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
        for (const key of Object.keys(fields)) {
            const dot = key.indexOf('.');
            if (dot > 0) names.add(key.slice(0, dot));
        }
    }
    const rules = definition.rowLevelSecurity;
    if (Array.isArray(rules)) {
        for (const rule of rules) {
            const object = (rule as { object?: unknown } | null)?.object;
            if (typeof object === 'string' && object !== '') names.add(object);
        }
    }
    return [...names];
}

/** [#37811] The catalog key of the landing's `501`: no paired customization package can be ensured. */
const PAIR_UNSUPPORTED_KEY = 'permission_set_clone_pair_unsupported';

/**
 * The package a clone lands in when its caller named none — the omitted rows
 * of the module doc's "Where the copy lands". Throws an ADR-0112 refusal
 * (status + code) when the pair cannot be ensured; nothing has been written
 * by then. A target the caller named is judged by `newSimilarTargetRefusal`
 * in the handler, never here.
 */
export async function resolveDefaultCloneLanding(
    ql: unknown,
    protocol: Partial<Pick<ObjectStackProtocolImplementation, 'ensureCustomizationPackage'>>,
    source: SecurityCatalogEntry,
    /**
     * [cloud#3814 D1] Asked with the base right before the pair is ensured;
     * it throws to refuse the ensure (the multi-replica refusal), writing
     * nothing.
     */
    beforeEnsure?: (basePackageId: string) => Promise<void>,
): Promise<PermissionSetCloneLanding> {
    const sourcePackageId = source.packageId;
    if (sourcePackageId === undefined) return { packageId: null, created: false };
    if (isWritablePackage(ql, sourcePackageId)) return { packageId: sourcePackageId, created: false };
    // [ruling record 6691217245] A kernel package has no pair: the copy of
    // its set is a new set, saved where an environment-authored set's is.
    if (kernelPackageScope(ql, sourcePackageId) !== undefined) {
        return { packageId: null, created: false, kernelSource: sourcePackageId };
    }
    if (typeof protocol.ensureCustomizationPackage !== 'function') {
        // [#37811] The English sentence is the error's message; the door's
        // catch answers it in the request's language from `messageKey`.
        const params = { name: source.name, packageId: sourcePackageId };
        throw Object.assign(
            new Error(operationUserMessage(PAIR_UNSUPPORTED_KEY, {}, params)),
            { statusCode: 501, messageKey: PAIR_UNSUPPORTED_KEY, params },
        );
    }
    await beforeEnsure?.(sourcePackageId);
    const pair = await protocol.ensureCustomizationPackage({ basePackageId: sourcePackageId });
    return { packageId: pair.packageId, created: pair.created };
}

/** [#38174] The kernel's package-less create refusal (ADR-0070 D1's code, with no named package). */
function isPackagelessCreateRefusal(err: unknown): err is { writablePackages?: readonly string[] } {
    const e = err as { code?: unknown; status?: unknown; packageId?: unknown } | null | undefined;
    return e?.code === 'WRITABLE_PACKAGE_REQUIRED' && e.status === 422 && e.packageId === undefined;
}

/** How many writable packages the clone refusal names before it counts the rest. */
const CLONE_PACKAGES_SHOWN = 5;

/**
 * [#38174] The clone door's sentence for a copy the kernel refused to create
 * package-less: the prescription in this door's input (`package` in the
 * body), then the writable packages the kernel listed.
 */
function packagelessCloneMessage(sourceName: string, targetName: string, writable: readonly string[] | undefined): string {
    const listed = writable === undefined
        ? ''
        : writable.length === 0
            ? ' No package in this environment is writable: create one first.'
            : ` Writable packages here: ${writable.slice(0, CLONE_PACKAGES_SHOWN).join(', ')}`
                + `${writable.length > CLONE_PACKAGES_SHOWN ? `, and ${writable.length - CLONE_PACKAGES_SHOWN} more` : ''}.`;
    return `Cannot clone permission set '${sourceName}' as '${targetName}' with no package: the copy is a new item, `
        + `and a new item is saved into a writable package (ADR-0070), but '${sourceName}' has no package the copy `
        + `could land in. Name one with \`package\` in the request body. Nothing was saved.${listed}`;
}

function nameTakenMessage(name: string): string {
    return (
        `Permission set '${name}' already exists — a clone must take a NEW machine name. `
        + 'Permission sets are assigned by name, so a second definition under one name would change what every '
        + `holder of '${name}' is granted (ADR-0126 §7.1). Retry with a name no permission set uses (for example '${name}_copy').`
    );
}

/** The body keys the door reads — the closed set. */
const CLONE_BODY_KEYS: readonly string[] = ['name', 'label', 'description', 'package'];

function readCloneBody(body: unknown): { name: string; label: string; description?: string; package?: string } {
    const cloneBody = body ?? {};
    if (typeof cloneBody !== 'object' || Array.isArray(cloneBody)) {
        throw validationFailure('Invalid clone body — expected { name: string, label: string, description?: string, package?: string }', [
            { field: '(body)', code: 'invalid_type', message: 'expected an object' },
        ]);
    }
    const unknownKeys = Object.keys(cloneBody).filter((k) => !CLONE_BODY_KEYS.includes(k));
    if (unknownKeys.length > 0) {
        throw validationFailure(
            `Unknown key${unknownKeys.length > 1 ? 's' : ''} ${unknownKeys.map((k) => `\`${k}\``).join(', ')} — the clone body is { name: string, label: string, description?: string, package?: string }`,
            unknownKeys.map((k) => ({ field: k, code: 'unknown_field', message: 'not a clone field — the clone body is { name, label, description?, package? }' })),
        );
    }
    const name = (cloneBody as { name?: unknown }).name;
    if (typeof name !== 'string' || name.trim() === '') {
        throw validationFailure(
            'A clone requires a new machine name — `name` is mandatory (ADR-0126 §7.1). '
            + 'The clone is a sibling permission set, not a revision of the one it was copied from.',
            [{ field: 'name', code: name === undefined ? 'required' : 'invalid_type', message: 'expected a non-empty string' }],
        );
    }
    // The metadata name rule, asked of its one declaration, so the refusal is
    // this door's 400 naming the field rather than a 422 from the save.
    // `invalid_format` — the ADR-0114 D2 catalog member for "a declared
    // pattern/format the value does not match". This row used to hand-spell
    // Zod's `invalid_string`, a code outside the closed catalog.
    const nameRule = SnakeCaseIdentifierSchema.safeParse(name);
    if (!nameRule.success) {
        throw validationFailure(
            `'${name}' is not a valid permission-set name — use lowercase snake_case: start with a lowercase letter, then lowercase letters, digits and underscores, at least 2 characters (e.g. 'sales_rep_copy').`,
            [{ field: 'name', code: 'invalid_format', message: nameRule.error.issues[0]?.message ?? 'not snake_case' }],
        );
    }
    const label = (cloneBody as { label?: unknown }).label;
    if (typeof label !== 'string' || label.trim() === '') {
        throw validationFailure(
            'A clone requires a new display name — `label` is mandatory. '
            + 'Two permission sets sharing one label are indistinguishable where an admin assigns them.',
            [{ field: 'label', code: label === undefined ? 'required' : 'invalid_type', message: 'expected a non-empty string' }],
        );
    }
    // [objectstack#41215] Optional: the copy's description, in the words the
    // administrator wrote. An empty string is a copy with no description.
    const description = (cloneBody as { description?: unknown }).description;
    if ('description' in cloneBody && typeof description !== 'string') {
        throw validationFailure(
            '`description` is the copy\'s description — a string; send an empty one for none, or leave the key out to keep the source\'s.',
            [{ field: 'description', code: 'invalid_type', message: 'expected a string' }],
        );
    }
    const described = typeof description === 'string' ? { description } : {};
    if (!('package' in cloneBody)) return { name, label, ...described };
    // Optional, but never empty: an empty or non-string target is a malformed
    // request, not "omitted" — omission is spelled by leaving the key out.
    const target = (cloneBody as { package?: unknown }).package;
    if (typeof target !== 'string' || target.trim() === '') {
        throw validationFailure(
            '`package` names the installed, writable package the copy is saved in — a non-empty package id. '
            + 'Leave the key out to let the server choose (the source package\'s paired customization package).',
            [{ field: 'package', code: 'invalid_type', message: 'expected a non-empty string' }],
        );
    }
    return { name, label, ...described, package: target };
}

/**
 * `POST /security/permission-sets/:name/clone`.
 *
 * Order of operations, each step where it is for the reason given:
 *
 *  1. **Authority, first** — ahead of the path and body checks and of any
 *     lookup, so a refused caller learns nothing: neither the body contract nor
 *     whether the source exists.
 *  2. **Shape**: `['permission-sets', source, 'clone']`, a source that is not
 *     valid percent-encoding refused 400 ({@link decodePathSegment}); then the
 *     closed query set, `?package=` naming the source's package
 *     ({@link readPermissionSetPackageQuery}).
 *  3. **Body**: closed `{ name, label, package?, description? }`, the name
 *     meeting the metadata name rule; `description` absent keeps the source's,
 *     blank removes it, a non-string is 400 — refused before the catalog is
 *     consulted.
 *  4. **Source**, through the catalog reader the security plugin binds to the
 *     engine — the read `resolveUserAuthzGrants` uses, registry first. ⛔ No
 *     `sys_permission_set` row is read. No reader bound, or one that cannot
 *     answer ⇒ 503; unknown ⇒ 404; refused by the rule, or a `?package=` that
 *     does not hold it ⇒ 409 naming every candidate
 *     ({@link resolvePermissionSetAddress}).
 *  5. **Target**: a name the catalog holds — or one the rule refuses, which it
 *     holds more than once — ⇒ 409.
 *  6. **Landing**: the package the copy is saved in: a given target is judged
 *     by the shared rule (refused with nothing written), an omitted one
 *     ({@link resolveDefaultCloneLanding})
 *     follows the source — `<X>.custom` through the ensure door for a
 *     read-only X, the source's own writable package, or environment-wide.
 *  7. **The save**, through the metadata protocol's `saveMetaItem`, create-only
 *     (`parentVersion: null`), with the landing package as the save's own
 *     `packageId` (none for environment-wide): the same save the `/meta` door
 *     makes, so the same schema, publish gates and hooks judge it. A save that
 *     loses the race for the name (a row written under it after step 5's read)
 *     is step 5's 409, in step 5's words. [#30255] The source's grant keys go
 *     with it as `inheritedGrantObjects`: the copy's grants are the source's,
 *     so the save's unknown-grant refusal does not judge them as this write's.
 */
export async function handlePermissionSetCloneWrite(
    deps: DomainHandlerDeps,
    parts: readonly string[],
    body: unknown,
    context: HttpProtocolContext,
    query?: unknown,
): Promise<HttpDispatcherResult> {
    // ── 1. authority ────────────────────────────────────────────────────────
    const ec: any = context.executionContext;
    const verdict = metaWriteCapabilityVerdict({
        isSystem: ec?.isSystem === true,
        systemPermissions: ec?.systemPermissions,
        operation: 'save',
    });
    if (!verdict.allowed) {
        return { handled: true, response: deps.error(verdict.message, 403) };
    }
    // [ADR-0131 D3] The walled catalog refusal, the metadata door's own and
    // asked right after its capability gate, exactly as the dispatcher's
    // `PUT /meta` asks it: a clone creates an environment permission set, so
    // under `isolated` / `group` only the platform operator rung (or the engine
    // itself) makes one. Inert under `single`. Before any read, so a refused
    // caller learns nothing about the source or the target name.
    const walled = walledCatalogWriteVerdict({
        type: PERMISSION_METADATA_TYPE,
        tenancyPosture: await readEffectiveTenancyPosture(deps, context),
        isSystem: ec?.isSystem === true,
        callerPosture: ec?.posture,
    });
    if (!walled.allowed) {
        return { handled: true, response: deps.error(walled.message, 403) };
    }

    try {
        // ── 2. shape ────────────────────────────────────────────────────────
        if (parts.length !== 3 || !parts[1]) {
            return {
                handled: true,
                response: deps.error('Path must be /security/permission-sets/:name/clone', 400),
            };
        }
        const sourceName = decodePathSegment(parts[1], 'permission set name');
        // [AGENTS route rule 5, ADR-0150 D5, #32164] The closed query set, read
        // before the body and before any lookup.
        const queryReading = readPermissionSetPackageQuery(deps, query, PERMISSION_SET_DOOR_QUERY_PARAMS);
        if (queryReading.refusal) return queryReading.refusal;

        // ── 3. body ─────────────────────────────────────────────────────────
        const target = readCloneBody(body);

        // ── 4. source ───────────────────────────────────────────────────────
        if (!context.environmentId) {
            const def = deps.getDefaultEnvironmentId();
            if (def) context.environmentId = def;
        }
        const ql: any = (await deps.resolveProjectKernelObjectQL(context))
            ?? await deps.getObjectQL(context, context.environmentId);
        const reader = ql ? securityCatalogReaderOf(ql) : undefined;
        if (!reader) {
            return {
                handled: true,
                response: deps.error(
                    `Cannot read permission set '${sourceName}' — no security catalog is bound to this deployment's data engine.`,
                    503,
                    { code: 'SERVICE_UNAVAILABLE' },
                ),
            };
        }
        let source: SecurityCatalogEntry | undefined;
        let taken = false;
        try {
            // [ADR-0150 D3/D5, #32164] By name, or exactly `?package=`'s set:
            // a refusal is an answer about the name, never a miss.
            const address = await resolvePermissionSetAddress(reader, sourceName, queryReading.packageId);
            if (address.status === 'refused') return refusedNameAnswer(deps, address.refusal);
            source = address.status === 'resolved' ? address.entry : undefined;
            // ── 5. target (asked of the same read) ──────────────────────────
            // A name the rule refuses is held — more than once — so it is taken.
            if (source) taken = (await resolveCatalogReference(reader, PERMISSION_METADATA_TYPE, target.name)).status !== 'not-found';
        } catch (err: any) {
            return {
                handled: true,
                response: deps.error(
                    `Cannot read the security catalog (${err?.message ?? String(err)}). Refusing rather than answering `
                    + 'a clone from a read that did not happen.',
                    503,
                    { code: 'SERVICE_UNAVAILABLE' },
                ),
            };
        }
        if (!source) {
            return {
                handled: true,
                response: deps.error(`Permission set '${sourceName}' has no definition — there is nothing to clone.`, 404),
            };
        }
        if (taken || target.name === source.name) {
            return {
                handled: true,
                response: deps.error(nameTakenMessage(target.name), PERMISSION_SET_CLONE_NAME_TAKEN_STATUS),
            };
        }

        const clone = clonePermissionSetDefinition(source.definition, target);
        const protocol: Partial<Pick<ObjectStackProtocolImplementation, 'saveMetaItem' | 'ensureCustomizationPackage'>> | undefined =
            await deps.resolveServiceOrLoud(context, 'protocol');
        if (typeof protocol?.saveMetaItem !== 'function') {
            return catalogNotImplemented(deps, context, 'permission_set_clone_no_protocol');
        }
        // ── 6. landing ──────────────────────────────────────────────────────
        let landing: PermissionSetCloneLanding;
        if (target.package !== undefined) {
            // The shared "new similar" target rule, asked of the objects the
            // set grants on as well as of the source's package.
            //
            // [#40333, ADR-0146 D4, ruling record 7882924148] The installed
            // organization customization package (its id AND its namespace,
            // the rule every package door reads) asks no closure question:
            // its save admits a set granting on any installed app's objects,
            // so the copy is judged as the plain create into it is. Only the
            // installed and writable questions remain.
            const organizationCustomization = isOrganizationCustomizationPackageIn(ql, target.package);
            const refused = newSimilarTargetRefusal(ql, {
                target: target.package,
                subject: `permission set '${source.name}'`,
                // [#38174] A kernel source asks no source-package question
                // (a kernel package is in every resolution closure, ADR-0150
                // D3); its objects are still asked below.
                sourcePackageId: (organizationCustomization
                    || (source.packageId !== undefined && kernelPackageScope(ql, source.packageId) !== undefined))
                    ? undefined
                    : source.packageId,
                ...(organizationCustomization ? {} : { objects: permissionSetObjectNames(source.definition) }),
            });
            if (refused) return newSimilarTargetRefusalAnswer(deps, refused);
            landing = { packageId: target.package, created: false };
        } else {
            try {
                landing = await resolveDefaultCloneLanding(ql, protocol, source, async (base) => {
                    // [cloud#3814 D1] Declared replicas on the Redis driver: creating
                    // the pair here would register a package on this replica alone.
                    const oneReplica = await multiReplicaPairCreationRefusal(deps, context, ql, base, `Cloning permission set '${source.name}'`);
                    if (oneReplica) throw multiReplicaPackageChangeError(oneReplica);
                });
            } catch (err: unknown) {
                // [#37811] The landing's 501 (no paired customization package can
                // be ensured, so nothing was written), in the request's language.
                // Every other failure goes on to the catch below, as before.
                const thrown = err as { statusCode?: unknown; messageKey?: unknown; params?: Record<string, unknown> } | null;
                if (thrown?.statusCode === 501 && thrown.messageKey === PAIR_UNSUPPORTED_KEY) {
                    return catalogNotImplemented(deps, context, PAIR_UNSUPPORTED_KEY, thrown.params);
                }
                throw err;
            }
        }

        // ── 7. the save ─────────────────────────────────────────────────────
        // [ADR-0131 D6] No organization: the catalog is environment-level. The
        // package is the landing's, stated as the SAVE's `packageId` — the row's
        // binding — and never inside the item. `parentVersion: null` is
        // `If-None-Match: *` — save only where no row exists — so a row written
        // under the target name after the catalog read is refused, not
        // overwritten.
        //
        // ⚠️ The save is NOT what keeps the source's provenance off the copy.
        // Its authoring rule (`tenantAuthoredWriteRefusal`) judges `flow`
        // writes only and answers null for `permission`, and its provenance
        // strip removes stamps silently. The guarantee is the drop above —
        // {@link PERMISSION_SET_CLONE_DROPPED_KEYS} — and the unit pin that
        // asserts every dropped key absent from the saved item.
        try {
            await protocol.saveMetaItem({
                type: PERMISSION_METADATA_TYPE,
                name: target.name,
                item: clone,
                parentVersion: null,
                // [#40125] The copy is a create, stated as one: the pin alone
                // asks only for no published row, so a pending draft of the new
                // name in the landing package passed it and the copy was
                // published beside it. `createOnly` refuses a row of the name
                // there in either lifecycle; the catch below answers it as the
                // name-taken 409, and nothing is stored.
                createOnly: true,
                ...(landing.packageId !== null ? { packageId: landing.packageId } : {}),
                // [#30255] The copy's grants are the source's — the keys are
                // read from the source itself — so the save's unknown-grant
                // refusal does not judge them as this write's: a
                // platform set may grant on an object of a platform plugin this
                // deployment does not install (`member_default` on
                // `sys_comment` / `sys_activity`, `@objectstack/plugin-audit`).
                inheritedGrantObjects: inheritedGrantObjectsOf(source.definition),
            });
        } catch (err: unknown) {
            // [#23577] The create-only pin refused: a row was written under the
            // target name after the catalog read above, so the name is taken —
            // step 5's condition, answered with step 5's refusal. The protocol's
            // own conflict sentence speaks to a `/meta` caller (it prescribes
            // `If-Match`), and this door takes no version from its caller.
            // Rethrown to the catch below, which answers every failure here.
            if ((err as { code?: unknown } | null)?.code === 'METADATA_CONFLICT') {
                throw Object.assign(new Error(nameTakenMessage(target.name)), {
                    status: PERMISSION_SET_CLONE_NAME_TAKEN_STATUS,
                });
            }
            // [#38174, ADR-0070 D1] The kernel refused a package-less create:
            // the landing found no package (a loose source, or a kernel source
            // with no paired customization package). The copy is a new item,
            // so the refusal stands; its sentence names the metadata door's
            // `?package=`, which this door does not read, so it is answered in
            // this door's own words: its body's `package`.
            if (isPackagelessCreateRefusal(err)) {
                throw Object.assign(new Error(packagelessCloneMessage(source.name, target.name, err.writablePackages)), {
                    code: 'WRITABLE_PACKAGE_REQUIRED', status: 422, docs: 'docs/adr/0070-package-first-authoring.md',
                });
            }
            throw err;
        }

        // ⛔ No ancestry on the way out (ADR-0126 §9): the response names the
        // set that was created and the package it landed in, and nothing about
        // what it was copied from.
        return {
            handled: true,
            response: deps.success({
                permissionSet: clone,
                package: landing.packageId,
                notice: permissionSetCloneNotice(landing),
                // [#29727] The notice's code, for a console that translates it.
                noticeCode: permissionSetCloneNoticeCode(landing),
            }),
        };
    } catch (err: unknown) {
        // A validation failure keeps its 400; a save refusal keeps its own
        // status and code (a precondition conflict 409, a schema refusal 422).
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
}
