// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The move door: `POST /packages/:id/move-in` (`protocol.moveIntoPackage`) —
 * move a SELECTION of loose (package-less) metadata items into one installed,
 * writable package.
 *
 * ## Why one door, and why it reuses the doors
 *
 * ADR-0084's amendment of 2026-11-26 ("Loose items stay where they are, and one
 * door moves them") and its ruling: a loose item stays where it is unless an
 * author moves it, and the move "runs each item through the save door's judges,
 * judging the selection as a set for the ADR-0150 D3 (a) cross-boundary rule".
 * The old all-at-once adoption (`reassignOrphanedMetadata`, retired by #38150's
 * PR-B1) rebound rows with a
 * bare `engine.update` and asked none of the save door's questions, which let it
 * adopt into a package nothing installed, adopt an object its target's namespace
 * prefix refuses, and leave the runtime serving the old address until a restart.
 * This door asks none of those questions itself: every item is removed from its
 * package-less address by the delete door and written into the target by the
 * save door — exactly the two steps the save door's own refusal prescribes for
 * an object held by a package-less definition (`overlayPackageMismatchError`:
 * "delete its package-less definition without dropStorage … then send this save
 * again") — so each item is refused with the save door's code, and every write
 * leaves history, a watch event and the registry write-through the save door
 * performs for every type.
 *
 * ## Whole or nothing (ADR-0067 D2)
 *
 * Three phases, the shape `publishPackageDrafts` takes:
 *
 *  0. Judge, write nothing: every item is loose; the target is installed and
 *     writable; an object's name carries the target's prefix and does not clash
 *     with a namespace, no other package owns it, and its fields keep the `__c`
 *     reservation; a permission set's body names no other package as its owner;
 *     and the selection as a set — a moved item whose published body or pending
 *     draft names a loose item the selection leaves behind would be read from a
 *     package caller that never resolves a bare name to an environment item
 *     (ADR-0150 D3 (a)), so it is refused naming what it leaves behind. Each
 *     judge reads every row that moves, because the save door judges the draft
 *     as it judges the published body. A dry run answers here: it calls
 *     no door, because the doors' side effects in the running process (the
 *     mutation projectors, the mutation signal, the registry) are not covered by
 *     a store rollback. So a dry run is phase 0's judgement, not the save
 *     door's, and a `would_move` can still meet a save-door refusal.
 *  1. Objects, each through the delete door (storage kept) and the save door,
 *     OUTSIDE the transaction: an object's save runs its storage sync, which is
 *     DDL, and DDL inside the driver transaction waits forever on the lock the
 *     transaction holds (measured on SQLite; `publishPackageDrafts` defers the
 *     same DDL past its transaction for the same reason). A later refusal undoes
 *     them, newest first.
 *  2. Every other item's delete and save inside ONE `engine.transaction()`, the
 *     package commit recorded inside it too. Any refusal rolls them back and
 *     undoes phase 1.
 *     Nothing here is announced as `metadata:reloaded`: that signal is awaited
 *     and its subscribers ask for a connection of their own, which a store with
 *     one connection cannot give while the transaction holds it. The save door
 *     stands its position announcement down for this door
 *     (`carriesDefinitionOver`), the delete door has none to make
 *     (`heldNameExemption`), and the route announces the moved positions once,
 *     after this door has answered `moved`.
 *  3. On a runtime that cannot roll back (`engineCanRollBack`), a refusal undoes
 *     every step already taken, newest first.
 *
 * Each delete names the version phase 0 read, so a write that lands on a
 * selected item after phase 0 answers `METADATA_CONFLICT` instead of being
 * lost under the phase-0 body. A row stored with no checksum is named by the
 * version it is served as, the hash of its stored body.
 *
 * A bundled item (an email template) is addressed by one member: the one the
 * request names, else the canonical one. Its other members are not moved with
 * it and do not refuse it: each stays loose, and is served as before, until it
 * is selected.
 *
 * After a rollback or an undo, the running process is put back too: the save
 * and delete doors ran the registry write-through, the awaited mutation
 * projector and the mutation signal as they went, and none of that rolls back
 * with the store. So for every item touched, the registry is written back
 * through at the package-less address, and the projector and the signal run
 * again at both addresses (the target's as deleted, the package-less one as
 * restored), as the doors would for those writes. An undo that fails is not a
 * refusal: the door answers a fault naming what it could not restore.
 */

import { carriedFieldTargets } from './carried-field-targets.js';
import { boundDatasetNames } from './protocol-dataset-read-refusals.js';
import { isPlatformRecordRow } from '@objectstack/metadata';
import { hashSpec } from '@objectstack/metadata-core';
import { engineCanRollBack, isPackageScopedType } from '@objectstack/core';
import { ENVIRONMENT_ADDRESS_SEGMENT } from '@objectstack/spec/kernel';
import { deriveAiFaceName } from '@objectstack/spec/ai';
import type {
    MoveIntoPackageMovedItemParsed,
    MoveIntoPackageRefusedItemParsed,
    MoveIntoPackageResponseParsed,
} from '@objectstack/spec/api';
import { otherCollectionSpelling } from './collection-spelling-own-key.js';
import { OVERLAY_MEMBER_COLUMN, overlayMemberValue } from './migrations/overlay-index.js';
import { canonicalMetaType } from './protocol-meta-type-schema.js';
import { permissionSetOwnerBindingRefusal } from './protocol-authoring-refusals.js';
import { organizationCustomizationTypeRefusal } from './protocol-organization-customization-package.js';
import { collectReferenceHits } from './protocol-reference-hits.js';
import { REFERENCE_SITES, type ReferenceSite } from './reference-sites.js';
import { resolveCallerPackageAddress } from './protocol-exact-qualifier.js';
import { retireOverlayCacheOnRollback } from './meta-overlay-cache.js';
import { extensionFieldSuffixRefusalError, judgeExtensionFieldSuffix } from './protocol-extension-field-suffix.js';
import { clientFacingFailureCode, clientFacingFailureText, declaresClientRefusal } from './protocol-client-failures.js';
import { mutationEventPackage, projectorEventPackage } from './protocol-mutation-package.js';
import type { ProtocolHost } from './protocol-host.js';
import { REVERT_COMMIT_SOURCE, withWrittenVersions } from './protocol-commit-changed-since.js';
import { commitPlanKey } from './protocol-bundle-members.js';

/** What the door is asked, after the route parsed the body. */
export interface MoveIntoPackageRequest {
    readonly targetPackageId: string;
    readonly items: ReadonlyArray<{ readonly type: string; readonly name: string; readonly member?: string }>;
    readonly dryRun?: boolean;
    /** The signed-in caller the history rows credit; never a name the body supplies. */
    readonly actor?: string;
}

type MoveHost = Pick<ProtocolHost,
    | 'applyRegistryWriteThrough'
    | 'classifyObjectContribution'
    | 'emitMetadataMutation'
    | 'engine'
    | 'ensureOverlayIndex'
    | 'facade'
    | 'findEnvironmentRows'
    | 'getOverlayRepo'
    | 'isArtifactBacked'
    | 'isWritablePackage'
    | 'objectNamespaceObjectNameClash'
    | 'objectNamespacePrefixViolation'
    | 'overlayPackageMismatchError'
    | 'receiptVersion'
    | 'recordPackageCommit'
    | 'refuseOrganizationScopedWrite'
    | 'runMutationProjector'
    | 'saveMetaItem'
    | 'storedOverlayEntries'
    | 'uninstalledNamedBaseRefusal'
>;

/** What {@link ProtocolPackageMoveInFacet.undoLanded} and {@link ProtocolPackageMoveInFacet.replayRestored} read of the host. */
type UndoHost = Pick<ProtocolHost,
    | 'applyRegistryWriteThrough'
    | 'emitMetadataMutation'
    | 'facade'
    | 'getOverlayRepo'
    | 'runMutationProjector'
    | 'storedOverlayEntries'
>;

/** What {@link ProtocolPackageMoveInFacet.moveBackOut} reads of the host. */
export type MoveBackHost = UndoHost & Pick<ProtocolHost, 'findEnvironmentRows' | 'receiptVersion'>;

/**
 * [#44491] The message of the package commit this door records. A commit
 * records no other mark of the door that wrote it, so a revert recognises a
 * move by this message ({@link isMoveInCommit}); every move commit recorded
 * since the door landed carries it, unchanged.
 */
export function moveInCommitMessage(count: number, target: string): string {
    return `Move ${count} loose item(s) into package '${target}'`;
}

const MOVE_IN_COMMIT_MESSAGE = /^Move \d+ loose item\(s\) into package '(.+)'$/;

/** The prefix `revertCommit` gives its own commit's message: `Revert: ` and the message of the commit it reverts. */
const REVERT_MESSAGE_PREFIX = 'Revert: ';

/** A stored commit row, as much of it as tells which door recorded it. */
interface CommitRowFace { readonly operation?: unknown; readonly message?: unknown; readonly package_id?: unknown }

/** The package a move commit's message names, when the message is this door's. */
function movedIntoPackageOf(message: unknown): string | undefined {
    return typeof message === 'string' ? MOVE_IN_COMMIT_MESSAGE.exec(message)?.[1] : undefined;
}

/**
 * [#44491] Whether a stored commit row is one this door recorded: an `apply`
 * commit of the package its message names. Its plan records each item as one
 * the package did not hold before (`existedBefore: false`), which is true of
 * the package; the item itself stood, loose, and a revert moves it back out
 * ({@link ProtocolPackageMoveInFacet.moveBackOut}) rather than removing it.
 */
export function isMoveInCommit(commit: CommitRowFace): boolean {
    return (commit.operation ?? 'apply') === 'apply' && movedIntoPackageOf(commit.message) === String(commit.package_id);
}

/** [#44491] Whether a stored commit row is a revert of a move commit: the revert that moved its items back out. */
export function isMoveInRevertCommit(commit: CommitRowFace): boolean {
    return commit.operation === 'revert' && typeof commit.message === 'string'
        && commit.message.startsWith(REVERT_MESSAGE_PREFIX)
        && movedIntoPackageOf(commit.message.slice(REVERT_MESSAGE_PREFIX.length)) === String(commit.package_id);
}

/** What moving one item of a move commit back out answers. */
export type MoveBackOutcome =
    /** The package's rows of it are gone and the loose rows stand again, with the bodies the package held. */
    | { readonly outcome: 'moved_back'; readonly states: ReadonlyArray<'active' | 'draft'> }
    /** Nothing was written, for the reason given. */
    | { readonly outcome: 'refused'; readonly error: string }
    /** A step failed; `error` is what it threw, and the steps before it were taken. */
    | { readonly outcome: 'failed'; readonly error: unknown; readonly states: ReadonlyArray<'active' | 'draft'> };

/** How {@link ProtocolPackageMoveInFacet.undoLanded} records its writes: as the undo of a refused move, or as a revert. */
interface PutBackAs {
    /** The revert's commit id: each write records it in its change note, and the put records the revert's source. */
    readonly revertOf: string;
    readonly source: string;
    /** The version each state's row in the target is pinned to: a write in between answers `METADATA_CONFLICT`. */
    readonly pins: Partial<Record<'active' | 'draft', string>>;
    /** Receives each step's failure, in place of the log line the undo of a refused move writes. */
    readonly onFailure: (state: 'active' | 'draft', error: unknown) => void;
}

/** A stored `sys_metadata` row, as the system-context read answers it. */
interface StoredRow extends Record<string, unknown> {
    readonly id?: string;
    readonly type: string;
    readonly name: string;
    readonly state?: string;
    readonly package_id?: string | null;
    /** The bundle member the row is ({@link OVERLAY_MEMBER_COLUMN}): `null` for the canonical one. */
    readonly bundle_member?: string | null;
    readonly metadata?: unknown;
    /** The stored body's content hash: the version a write against this row names. */
    readonly checksum?: string | null;
}

/** One selected item, judged loose, with its rows. */
interface LooseItem {
    readonly type: string;
    readonly name: string;
    /** The bundle member as the request names it, echoed in the answer. */
    readonly member?: string;
    /** The bundle member the doors address: absent for the canonical one, however the request spells it. */
    readonly bundleMember?: string;
    readonly active?: StoredRow;
    readonly draft?: StoredRow;
}

/** The ADR-0150 D6 faces: these types are listed to AI clients by a derived name. */
const AI_FACE_TYPES: ReadonlySet<string> = new Set(['tool', 'skill', 'agent', 'action']);

/** Whether a stored row is bound to no package (null, empty, or the legacy `sys_metadata` sentinel). */
function isPackageLessRow(row: { package_id?: unknown }): boolean {
    return row.package_id == null || row.package_id === '' || row.package_id === 'sys_metadata';
}

/** The same question asked of the store: {@link isPackageLessRow} as a filter. */
const PACKAGE_LESS_WHERE: Readonly<Record<string, unknown>> = Object.freeze({
    $or: [{ package_id: null }, { package_id: '' }, { package_id: 'sys_metadata' }],
});

/** What the set rule reads of a loose item left behind: its address, never its body. */
const LEFT_BEHIND_FIELDS: readonly string[] = ['id', 'type', 'name', 'package_id', 'state'];

/**
 * [#44489] The sites naming a `target` item whose bare names are read from the
 * package that writes them, the only ones the set rule judges. A property that
 * DECLARES it names a permission set (`xReference: 'permission'`: a position's
 * `permissionSets`, a delegate's allowlist, a book's audience) is read by name
 * in the environment catalog, wherever the item that writes it lives, so a set
 * left behind still resolves and refuses no move.
 */
function packageResolvedSites(target: string): readonly ReferenceSite[] {
    const sites = REFERENCE_SITES.byTarget.get(target) ?? [];
    return target === 'permission' ? sites.filter((site) => !site.declared) : sites;
}

/** Every spelling a stored row may carry for these types (plural ⇄ singular), each once. */
function typeSpellings(types: Iterable<string>): string[] {
    const out = new Set<string>();
    for (const type of types) {
        out.add(type);
        const other = otherCollectionSpelling(type);
        if (other !== undefined) out.add(other);
    }
    return [...out];
}

function bodyOf(row: StoredRow | undefined): Record<string, unknown> | undefined {
    if (!row) return undefined;
    const raw = row.metadata;
    if (typeof raw === 'string') {
        try { return JSON.parse(raw) as Record<string, unknown>; } catch { return undefined; }
    }
    return raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined;
}

/** Each stored body of an item that moves, by the row it is, the published one first. */
function bodiesOf(item: LooseItem): Array<{ state: 'active' | 'draft'; body: Record<string, unknown> }> {
    const out: Array<{ state: 'active' | 'draft'; body: Record<string, unknown> }> = [];
    for (const state of ['active', 'draft'] as const) {
        const body = bodyOf(state === 'active' ? item.active : item.draft);
        if (body) out.push({ state, body });
    }
    return out;
}

function keyOf(item: { type: string; name: string; member?: string | null }): string {
    return `${item.type}/${item.name}${item.member ? `#${item.member}` : ''}`;
}

/**
 * The refusal an error thrown by a door becomes: the door's own code and words,
 * filtered as `publishPackageDrafts` filters them — a code outside the
 * catalogue becomes the standard code for its status, and only a declared
 * client refusal's sentence is quoted. A refusal with no code is `MOVE_FAILED`.
 */
function refusalOf(item: { type: string; name: string; member?: string }, e: unknown): MoveIntoPackageRefusedItemParsed {
    return {
        type: item.type,
        name: item.name,
        ...(item.member ? { member: item.member } : {}),
        code: clientFacingFailureCode(e) ?? 'MOVE_FAILED',
        error: clientFacingFailureText(e, `The move of ${item.type} '${item.name}' was refused.`),
    };
}

/** A phase-0 refusal from one of the save door's own judges, which this door asked itself: its code and words as built. */
function judgedRefusalOf(item: { type: string; name: string; member?: string }, e: unknown): MoveIntoPackageRefusedItemParsed {
    const err = e as { code?: unknown; message?: unknown } | undefined;
    return {
        type: item.type,
        name: item.name,
        ...(item.member ? { member: item.member } : {}),
        code: typeof err?.code === 'string' && err.code !== '' ? err.code : 'MOVE_FAILED',
        error: typeof err?.message === 'string' ? err.message : String(e),
    };
}

/** A fault the door answers as one (a 5xx), its sentence and code filtered as {@link refusalOf} filters them. */
function moveFault(message: string, cause: unknown): Error {
    const fault = new Error(message) as Error & { status?: number; code?: string };
    fault.status = 500;
    const code = clientFacingFailureCode(cause);
    if (code && !declaresClientRefusal(cause)) fault.code = code;
    return fault;
}

/** Only the namespace a package's manifest declares (`undefined` for none). */
function namespaceOf(host: Pick<ProtocolHost, 'engine'>, packageId: string): string | undefined {
    const ns = (host.engine as { registry?: { getPackage?: (id: string) => { manifest?: { namespace?: unknown } } | undefined } } | undefined)
        ?.registry?.getPackage?.(packageId)?.manifest?.namespace;
    return typeof ns === 'string' && ns !== '' ? ns : undefined;
}

/** A package's own item of a name in the registry's per-package slot, or `undefined`. */
function packageScopedItemAt(host: Pick<ProtocolHost, 'engine'>, type: string, name: string, packageId: string): unknown {
    const registry = (host.engine as { registry?: { getPackageScopedItem?: (t: string, n: string, p: string) => unknown } } | undefined)?.registry;
    return typeof registry?.getPackageScopedItem === 'function' ? registry.getPackageScopedItem(type, name, packageId) : undefined;
}

/** What a move changes in one item's addresses (ADR-0150 D5 and D6). */
function movedAnswer(item: LooseItem, namespace: string | undefined): MoveIntoPackageMovedItemParsed {
    const states: Array<'active' | 'draft'> = [];
    if (item.active) states.push('active');
    if (item.draft) states.push('draft');
    const answer: MoveIntoPackageMovedItemParsed = {
        type: item.type,
        name: item.name,
        ...(item.member ? { member: item.member } : {}),
        states,
    };
    if (isPackageScopedType(item.type) && namespace) {
        answer.environmentAddress = `${ENVIRONMENT_ADDRESS_SEGMENT}/${item.name}`;
        answer.qualifiedAddress = `${namespace}/${item.name}`;
    }
    if (AI_FACE_TYPES.has(item.type) && namespace) {
        const body = bodyOf(item.active ?? item.draft);
        // An object-bound action's face is `OBJECT-ACTION` under any holder:
        // the move does not change it.
        const objectName = item.type === 'action' && typeof body?.objectName === 'string' && body.objectName !== ''
            ? body.objectName : undefined;
        if (!objectName) {
            const before = deriveAiFaceName({ name: item.name });
            const after = deriveAiFaceName({ name: item.name, namespace });
            if (before !== after) answer.aiFaceName = { before, after };
        }
    }
    return answer;
}

export class ProtocolPackageMoveInFacet {
    /** The body of `ObjectStackProtocolImplementation#moveIntoPackage`; the method's docblock there is its contract. */
    static async moveIntoPackage(host: MoveHost, request: MoveIntoPackageRequest): Promise<MoveIntoPackageResponseParsed> {
        const target = request.targetPackageId;
        host.refuseOrganizationScopedWrite(`Package '${target}'`, request);
        // The store's lazy DDL, BEFORE the transaction, as `publishPackageDrafts`
        // runs it: the first save of a process would otherwise run it inside
        // the driver transaction, where DDL waits on the lock the transaction
        // holds (measured: a move as a fresh boot's first write never answered).
        await host.ensureOverlayIndex();
        const refused: MoveIntoPackageRefusedItemParsed[] = [];
        const refuse = (r: MoveIntoPackageRefusedItemParsed) => { refused.push(r); };
        const answerRefused = (): MoveIntoPackageResponseParsed => ({
            outcome: 'refused', targetPackageId: target, moved: [], refused,
        });

        // ── Phase 0: judge, write nothing ─────────────────────────────────
        const askedTypes = new Set(request.items.map((i) => canonicalMetaType(i.type)));
        // The package-less rows of the names asked, with their bodies: the
        // bodies are judged, and moved.
        const looseRowsNamed = async (types: Iterable<string>, names: Iterable<string>, more: Record<string, unknown> = {}) =>
            ((await host.findEnvironmentRows('sys_metadata', {
                where: { type: { $in: typeSpellings(types) }, name: { $in: [...new Set(names)] }, ...more, ...PACKAGE_LESS_WHERE },
                context: { isSystem: true },
            })) as StoredRow[]).filter((r) => isPackageLessRow(r) && !isPlatformRecordRow(r));
        const looseRows = await looseRowsNamed(askedTypes, request.items.map((i) => i.name));
        const items: LooseItem[] = [];
        const seen = new Set<string>();
        for (const asked of request.items) {
            const type = canonicalMetaType(asked.type);
            const name = asked.name;
            const member = asked.member;
            // The member as its column holds it: `null` for the canonical one,
            // `undefined` for a type with no members, which a named one never matches.
            const stored = overlayMemberValue(type, member);
            const bundleMember = stored === undefined ? member : stored ?? undefined;
            const key = keyOf({ type, name, member: bundleMember });
            if (seen.has(key)) continue;
            seen.add(key);
            const mine = stored === undefined && member !== undefined ? [] : looseRows.filter((r) =>
                canonicalMetaType(String(r.type)) === type && r.name === name
                && (stored === undefined || (r[OVERLAY_MEMBER_COLUMN] || null) === stored));
            const active = mine.find((r) => r.state === 'active');
            const draft = mine.find((r) => r.state === 'draft');
            if (!active && !draft) {
                refuse({
                    type, name, ...(member ? { member } : {}), code: 'NOT_LOOSE',
                    error: `No loose ${type} '${name}' is stored here: the door moves only an item bound to no package. `
                        + 'An item a package holds is moved by editing that package, never by this door.',
                });
                continue;
            }
            // [#23198] An overlay of an item the deployment ships keeps its binding (ADR-0070).
            if (host.isArtifactBacked(type, name)) {
                refuse({
                    type, name, ...(member ? { member } : {}), code: 'NOT_LOOSE',
                    error: `The ${type} '${name}' is an item a package ships, and its package-less row is that item's `
                        + 'customization, not a loose item. It stays bound to the item it customizes.',
                });
                continue;
            }
            items.push({
                type, name, ...(member ? { member } : {}), ...(bundleMember ? { bundleMember } : {}),
                ...(active ? { active } : {}), ...(draft ? { draft } : {}),
            });
        }

        // The target, by the save door's own predicates: installed (A1) and writable.
        const probe = items[0] ?? { type: 'flow', name: '_' };
        const unbound = host.uninstalledNamedBaseRefusal({ type: probe.type, name: probe.name, packageId: target });
        if (unbound) {
            for (const item of items) refuse(judgedRefusalOf(item, unbound));
            return answerRefused();
        }
        if (!host.isWritablePackage(target)) {
            for (const item of items) {
                refuse({
                    type: item.type, name: item.name, ...(item.member ? { member: item.member } : {}),
                    code: 'WRITABLE_PACKAGE_REQUIRED',
                    error: `Package '${target}' is not writable here: its items are authored where it is built. `
                        + 'Move loose items into a package you author (or create one).',
                });
            }
            return answerRefused();
        }

        // [#40333, ADR-0146 D3 merge question 18] The type gate, per item,
        // before any write: the organization customization package takes
        // positions, permission sets, views, object extensions and
        // translations of Users and Organizations only. Each stored body is
        // asked, and an item with none that can be read is asked by its type.
        // Judged here rather than left to each item's save, which would refuse
        // only after the loose row was deleted (and the move then undone). See
        // `organizationCustomizationTypeRefusal`.
        for (const item of items) {
            const bodies = bodiesOf(item).map(({ body }) => body);
            for (const body of bodies.length > 0 ? bodies : [undefined]) {
                const wrongType = organizationCustomizationTypeRefusal(host.engine, { type: item.type, name: item.name, packageId: target, item: body }, 'save');
                if (!wrongType) continue;
                refuse(judgedRefusalOf(item, wrongType));
                break;
            }
        }

        // An object, by the save door's own object judges, against the target:
        // its literal name and the target's namespace (A2, child K), the
        // package that owns the name, and the `__c` reservation. Objects are
        // judged here because phase 1 writes them before the transaction, and a
        // dry run writes none of them.
        for (const item of items) {
            if (item.type !== 'object') continue;
            const prefix = host.objectNamespacePrefixViolation(item.name, target);
            const clash = prefix ? null : host.objectNamespaceObjectNameClash(item.name, target);
            if (prefix || clash) {
                refuse({ type: item.type, name: item.name, code: prefix ? 'NAMESPACE_PREFIX' : 'NAMESPACE_CONFLICT', error: (prefix ?? clash)! });
                continue;
            }
            // The object's own loose registration is the `'sys_metadata'` owner
            // this move hands over; any other owner refuses it.
            const layer = host.classifyObjectContribution(item.name, target);
            if (layer.kind === 'mismatch' && layer.ownerPackageId !== 'sys_metadata') {
                refuse(judgedRefusalOf(item, host.overlayPackageMismatchError(item.name, target, layer.ownerPackageId)));
                continue;
            }
            for (const { body } of bodiesOf(item)) {
                const suffix = judgeExtensionFieldSuffix({ packageId: target, objects: { [item.name]: { ...body, name: item.name } } });
                if (suffix.length === 0) continue;
                refuse(judgedRefusalOf(item, extensionFieldSuffixRefusalError(suffix)));
                break;
            }
        }

        // A permission set, by the save door's owner judge (ADR-0086 D3), a
        // pure function of the body and the package it is written into: asked
        // here too, so a dry run answers the refusal the real move would meet.
        for (const item of items) {
            for (const { body } of bodiesOf(item)) {
                const owner = permissionSetOwnerBindingRefusal(item.type, body, item.name, target, 'save');
                if (!owner) continue;
                refuse(judgedRefusalOf(item, owner));
                break;
            }
        }

        // The set rule (ADR-0150 D3 (a)): every bare name a moved item writes for
        // a type addressed by package must resolve from the target once the
        // selection has moved. A loose item it names that stays behind is read
        // from a package caller, which never resolves a bare name to an
        // environment item. The pending draft is judged beside the published
        // body: it moves too, and names what its publish will read.
        const referenceTargets = new Set<string>();
        for (const targetType of REFERENCE_SITES.byTarget.keys()) {
            if (isPackageScopedType(targetType) && packageResolvedSites(targetType).some((site) => askedTypes.has(site.fromType))) referenceTargets.add(targetType);
        }
        const selected = new Set(items.map((i) => `${i.type}/${i.name}`));
        // The addresses alone: every loose item is a candidate, and its body is
        // no part of the question.
        const behindRows = referenceTargets.size === 0 ? [] : ((await host.findEnvironmentRows('sys_metadata', {
            where: { state: 'active', type: { $in: typeSpellings(referenceTargets) }, ...PACKAGE_LESS_WHERE },
            fields: [...LEFT_BEHIND_FIELDS],
            context: { isSystem: true },
        })) as StoredRow[]).filter((r) => isPackageLessRow(r));
        const looseBehind = new Map<string, { type: string; name: string }>();
        for (const row of behindRows) {
            const ref = { type: canonicalMetaType(String(row.type)), name: String(row.name) };
            if (!selected.has(keyOf(ref))) looseBehind.set(keyOf(ref), ref);
        }
        const named: Array<{ item: LooseItem; draftOnly: boolean; behind: Array<{ type: string; name: string }> }> = [];
        for (const item of items) {
            const bodies = bodiesOf(item);
            const behind: Array<{ type: string; name: string }> = [];
            let draftOnly = bodies.length > 1;
            for (const ref of looseBehind.values()) {
                const properties = new Map<string, string>();
                for (const site of packageResolvedSites(ref.type)) {
                    if (site.fromType === item.type) properties.set(site.property, site.target);
                }
                if (properties.size === 0) continue;
                const naming = bodies.filter(({ body }) => collectReferenceHits(body, properties, ref.name).length > 0);
                if (naming.length === 0 || host.isArtifactBacked(ref.type, ref.name)) continue;
                // Resolved from the target, a package holder in its closure answers
                // the name; only a name no such holder has is left behind.
                let reachable = false;
                try {
                    const address = resolveCallerPackageAddress(host, { type: ref.type, name: ref.name, callerPackageId: target });
                    reachable = address.kind === 'package'
                        && packageScopedItemAt(host, ref.type, ref.name, address.packageId) !== undefined;
                } catch {
                    reachable = false;
                }
                if (reachable) continue;
                behind.push(ref);
                if (naming.some(({ state }) => state === 'active')) draftOnly = false;
            }
            if (behind.length > 0) named.push({ item, draftOnly, behind });
        }
        // The platform's own record is not loose, and only its body says it is
        // one: read for the names an item was found to write, and no other.
        const behindNamed = named.flatMap((n) => n.behind);
        const stillLoose = new Set(behindNamed.length === 0 ? [] : (await looseRowsNamed(
            behindNamed.map((b) => b.type), behindNamed.map((b) => b.name), { state: 'active' },
        )).map((r) => keyOf({ type: canonicalMetaType(String(r.type)), name: String(r.name) })));
        for (const { item, draftOnly, behind: found } of named) {
            const behind = found.filter((b) => stillLoose.has(keyOf(b)));
            if (behind.length === 0) continue;
            refuse({
                type: item.type, name: item.name, ...(item.member ? { member: item.member } : {}),
                code: 'REFERENCE_LEFT_BEHIND',
                error: `The ${draftOnly ? 'pending draft of ' : ''}${item.type} '${item.name}' names ${behind.map((b) => `${b.type} '${b.name}'`).join(', ')}, `
                    + `which ${behind.length === 1 ? 'is a loose item' : 'are loose items'} this move leaves behind. `
                    + `Read from package '${target}', a bare name never resolves to a loose item (ADR-0150 D3 (a)), `
                    + 'so the reference would stop resolving. Add them to the selection to move them together.',
                references: behind,
            });
        }
        if (refused.length > 0) return answerRefused();

        const namespace = namespaceOf(host, target);
        const moved = items.map((item) => movedAnswer(item, namespace));
        // A dry run is phase 0's judgement: it calls no door (see the header).
        if (request.dryRun) {
            return { outcome: 'would_move', targetPackageId: target, moved, refused: [] };
        }
        const canRollBack = engineCanRollBack(host.engine);

        const objects = items.filter((i) => i.type === 'object');
        const others = items.filter((i) => i.type !== 'object');
        const landed: Array<{ item: LooseItem; state: 'active' | 'draft' }> = [];
        /** [ADR-0067 D3] The version token each item's save into the target answered, by plan key. */
        const wrote = new Map<string, string | null>();
        let commitId: string | undefined;
        let current: LooseItem | undefined;
        /** One item: its loose row out through the delete door (storage kept), its body into the target through the save door. */
        const moveItem = async (item: LooseItem) => {
            current = item;
            for (const state of ['active', 'draft'] as const) {
                const row = state === 'active' ? item.active : item.draft;
                const body = bodyOf(row);
                if (!row || !body) continue;
                // The version phase 0 read: a write that landed since answers
                // `METADATA_CONFLICT` rather than being lost under this body.
                // A row stored with no checksum is served, and pinned, as the
                // hash of its body (`SysMetadataRepository.servedVersion`).
                const parentVersion = await host.receiptVersion(row.checksum ?? hashSpec(body, item.type));
                await host.facade.deleteMetaItem({
                    type: item.type,
                    name: item.name,
                    state,
                    packageId: null,
                    dropStorage: false,
                    // The save below puts the same definition back.
                    heldNameExemption: 'move-in',
                    parentVersion,
                    ...(item.bundleMember ? { member: item.bundleMember } : {}),
                    ...(request.actor ? { actor: request.actor } : {}),
                });
                landed.push({ item, state });
                const saved = await host.saveMetaItem({
                    type: item.type,
                    name: item.name,
                    item: body,
                    mode: state === 'active' ? 'publish' : 'draft',
                    packageId: target,
                    // The delete above took the item out: this save puts the
                    // same definition back, its holders with it.
                    carriesDefinitionOver: true,
                    // [#46730] …and a field whose target is gone moves as it stands.
                    plannedObjectNames: carriedFieldTargets(body),
                    carriedDatasetNames: boundDatasetNames(body),
                    ...(request.actor ? { actor: request.actor } : {}),
                } as Parameters<MoveHost['saveMetaItem']>[0]);
                if (state === 'active') wrote.set(commitPlanKey({ type: item.type, name: item.name, ...(item.bundleMember ? { member: item.bundleMember } : {}) }), saved.version);
            }
            current = undefined;
        };
        // ── Phase 2's body: every other item, then the package commit ─────
        const run = async () => {
            for (const item of others) await moveItem(item);
            const commit = await host.recordPackageCommit({
                packageId: target,
                operation: 'apply',
                message: moveInCommitMessage(items.length, target),
                ...(request.actor ? { actor: request.actor } : {}),
                // [ADR-0067 D3] Each item with the version its row in the
                // target stands at now, read back: what a revert of this
                // commit compares with. An object moved before this
                // transaction, and every item where there is none, is read
                // back after other saves could land: a row that is no longer
                // the version its own save answered records none.
                items: await withWrittenVersions({ findEnvironmentRow: async (table, query) => (await host.findEnvironmentRows(table, query))[0] ?? null }, target, [...objects, ...others].filter((i) => i.active).map((i) => ({
                    type: i.type, name: i.name, existedBefore: false, prevVersion: null,
                    ...(i.bundleMember ? { member: i.bundleMember } : {}),
                })), { versions: wrote, spell: (checksum) => host.receiptVersion(checksum) }),
            });
            commitId = commit?.commitId;
        };
        const landedObjects = () => landed.filter((l) => l.item.type === 'object');
        /** The phase-2 steps a rollback removed from the store, for the process to be put back after it. */
        let rolledBack: Array<{ item: LooseItem; state: 'active' | 'draft' }> = [];
        try {
            // ── Phase 1: objects, outside the transaction (their storage sync is DDL) ──
            for (const item of objects) await moveItem(item);
            const objectSteps = landed.length;
            // ── Phase 2: the rest, in one transaction ─────────────────────
            const engine = host.engine;
            if (engineCanRollBack(engine)) {
                try {
                    await retireOverlayCacheOnRollback(engine, () => engine.transaction(() => run()));
                } catch (e: unknown) {
                    // Rolled back in storage: what the transaction wrote is gone.
                    rolledBack = landed.splice(objectSteps);
                    throw e;
                }
            } else {
                await run();
            }
        } catch (e: unknown) {
            const unrestored: string[] = [];
            if (canRollBack) {
                await ProtocolPackageMoveInFacet.restoreAfterRollback(host, rolledBack, target);
                unrestored.push(...await ProtocolPackageMoveInFacet.undoLanded(host, landedObjects(), target, request.actor));
            } else {
                unrestored.push(...await ProtocolPackageMoveInFacet.undoLanded(host, landed, target, request.actor));
            }
            const cause = current;
            const said = cause
                ? `the move of ${cause.type} '${cause.name}' ${declaresClientRefusal(e) ? 'was refused' : 'failed'}`
                : 'recording the package commit failed';
            if (unrestored.length > 0) {
                throw moveFault(
                    `Moving loose items into package '${target}' stopped (${said}: `
                    + `${clientFacingFailureText(e, 'no detail can be quoted')}), and undoing what had already moved `
                    + `failed for ${unrestored.join(', ')}. Each of those may now be stored in neither place, or in `
                    + `package '${target}': read it, and re-save it from its history `
                    + '(GET /meta/TYPE/NAME/history) where it is missing. Every other item is loose, as before.',
                    e,
                );
            }
            // A thrown fault is answered as a fault, never as an item's refusal.
            if (!cause || !declaresClientRefusal(e)) {
                throw moveFault(
                    `Nothing was moved into package '${target}': ${said} `
                    + `(${clientFacingFailureText(e, 'no detail can be quoted')}). Every item is loose, as before; try again.`,
                    e,
                );
            }
            refuse(refusalOf(cause, e));
            return answerRefused();
        }
        return { outcome: 'moved', targetPackageId: target, moved, refused: [], ...(commitId ? { commitId } : {}) };
    }

    /**
     * After a rollback the store holds every loose row again, but the delete
     * and save doors already changed the running process: for each step the
     * rollback removed, write the item back through the registry at its
     * package-less address, and run the projector and the signal again at both
     * addresses ({@link replayRestored}).
     */
    static async restoreAfterRollback(
        host: MoveHost,
        steps: ReadonlyArray<{ item: LooseItem; state: 'active' | 'draft' }>,
        target: string,
    ): Promise<void> {
        for (const { item, state } of [...steps].reverse()) {
            const row = state === 'active' ? item.active : item.draft;
            const body = bodyOf(row);
            if (!row || !body) continue;
            try {
                if (state === 'active') {
                    const [entry] = host.storedOverlayEntries({ type: item.type }, [row as never]);
                    await host.applyRegistryWriteThrough({
                        type: item.type,
                        name: entry?.name ?? item.name,
                        item: entry?.data ?? body,
                        packageId: null,
                        organizationId: null,
                        reboundFrom: { packageId: target },
                    });
                }
                await ProtocolPackageMoveInFacet.replayRestored(host, item, state, body, target, true);
            } catch (err: any) {
                console.error(
                    `[Protocol] moveIntoPackage: the move of ${item.type}/${item.name} into '${target}' was rolled back `
                    + `in storage, but the running process could not be put back: ${err?.message ?? err}. Until the next `
                    + 'restart it may serve the item at its package address although no row binds it there. '
                    + 'Fix: restart the server; the boot registers the item from its stored row.',
                );
            }
        }
    }

    /**
     * The projector and the signal for a step put back: at the target's
     * address as deleted (when the target row was removed by no door, i.e.
     * after a rollback), then at the package-less address as the restored
     * state, with its body. Each projector re-reads the store at the address
     * it is handed, so the order leaves it serving the package-less row.
     */
    static async replayRestored(
        host: UndoHost,
        item: LooseItem,
        state: 'active' | 'draft',
        body: Record<string, unknown>,
        target: string,
        targetRemovedByRollback: boolean,
    ): Promise<void> {
        const member = item.bundleMember ? { member: item.bundleMember } : {};
        if (targetRemovedByRollback) {
            await host.runMutationProjector({
                type: item.type, name: item.name, state: 'deleted', organizationId: null,
                ...projectorEventPackage(item.type, target),
                ...(item.type === 'flow' && state === 'draft' ? { deletedState: 'draft' as const } : {}),
            });
            host.emitMetadataMutation({
                type: item.type, name: item.name, state: 'deleted', organizationId: null, ...member,
                ...mutationEventPackage(target),
            });
        }
        await host.runMutationProjector({
            type: item.type, name: item.name, state, organizationId: null, body,
            ...projectorEventPackage(item.type, null),
        });
        host.emitMetadataMutation({
            type: item.type, name: item.name, state, organizationId: null, ...member,
            ...mutationEventPackage(null),
        });
    }

    /**
     * Undo each step no transaction covered, newest first — every step on a
     * runtime that cannot roll back, the objects' steps on one that can:
     * remove the row written into the target (the delete door answers a
     * success with nothing removed when the save never wrote it), put the loose
     * row back as it was stored, then put the running process back at the
     * package-less address. Answers the steps it could not undo, as
     * `TYPE/NAME`; a step whose target-side delete fails stops there, so the
     * loose row is never put back beside a target row still stored.
     *
     * [#44491] With `as`, the same steps move an item of a recorded move
     * commit back out, for `revertCommit` ({@link moveBackOut}): each step's
     * row is the target's row as it stands, its delete is pinned to the
     * version the revert compared, its writes name the revert, and a
     * failure is handed to `as.onFailure`, never logged as a stopped move.
     */
    static async undoLanded(
        host: UndoHost,
        landed: ReadonlyArray<{ item: LooseItem; state: 'active' | 'draft' }>,
        target: string,
        actor: string | undefined,
        as?: PutBackAs,
    ): Promise<string[]> {
        const repo = host.getOverlayRepo();
        const unrestored: string[] = [];
        for (const { item, state } of [...landed].reverse()) {
            const row = state === 'active' ? item.active : item.draft;
            const body = bodyOf(row);
            const pin = as?.pins[state];
            try {
                await host.facade.deleteMetaItem({
                    type: item.type, name: item.name, state, packageId: target, dropStorage: false,
                    // The put below stores the same definition again.
                    heldNameExemption: 'move-in',
                    ...(pin !== undefined ? { parentVersion: pin } : {}),
                    ...(as ? { message: `revert commit ${as.revertOf}: ${item.type}/${item.name} moves back out of '${target}'` } : {}),
                    ...(item.bundleMember ? { member: item.bundleMember } : {}),
                    ...(actor ? { actor } : {}),
                });
                // `runtime-only`: the loose row is an item no package ships, put
                // back where it was. The default intent (`override-artifact`) is
                // refused on a type with no overlay channel, an object among them
                // (measured: refused as a sealed managed item).
                await repo.put({ type: item.type, name: item.name, org: 'env' } as never, body, {
                    state,
                    // The delete above left no head at the package-less address.
                    parentVersion: null,
                    source: as ? as.source : 'protocol.moveIntoPackage',
                    actor: actor ?? null,
                    message: as
                        ? `revert commit ${as.revertOf}: ${item.type}/${item.name} is loose again, as before the move into '${target}'`
                        : `undo the move of ${item.type}/${item.name}: the move into '${target}' was refused`,
                    intent: 'runtime-only',
                    packageId: null,
                    ...(item.bundleMember ? { member: item.bundleMember } : {}),
                } as never);
                // The registry is put back here, after the put, so the census
                // (protocol.view-expansion-reconcile-call-sites.test.ts) reads
                // the write and its write-through in one member.
                if (state === 'active') {
                    const [entry] = host.storedOverlayEntries({ type: item.type }, [row as never]);
                    await host.applyRegistryWriteThrough({
                        type: item.type,
                        name: entry?.name ?? item.name,
                        item: entry?.data ?? body,
                        packageId: null,
                        organizationId: null,
                        reboundFrom: { packageId: target },
                    });
                }
                if (body) await ProtocolPackageMoveInFacet.replayRestored(host, item, state, body, target, false);
            } catch (err: any) {
                unrestored.push(`${item.type}/${item.name}`);
                if (as) {
                    as.onFailure(state, err);
                    // A revert stops at the first step that fails: the item's other row stays where it is.
                    break;
                }
                console.error(
                    `[Protocol] moveIntoPackage: the stopped move of ${item.type}/${item.name} into '${target}' could `
                    + `not be undone (a write no transaction covered): ${err?.message ?? err}. The item may now be `
                    + 'stored in neither place, or in the target; the door answers a fault naming it. Fix: '
                    + `re-save ${item.type}/${item.name} from its history (GET /meta/${item.type}/${item.name}/history).`,
                );
            }
        }
        return unrestored;
    }

    /**
     * [#44491] One item of a recorded move commit ({@link isMoveInCommit}),
     * moved back out of `target` by `revertCommit`: the package's rows of it,
     * active and draft, are removed through the delete door (storage kept, so
     * an object's records stay), and each is stored again as the loose row it
     * was, with the body the package holds now, through the steps a refused
     * move takes back ({@link undoLanded}). The commit wrote no content of its
     * own, so a revert of it changes no content: an edit made in the package
     * since stays with the item.
     *
     * Refused, nothing written, when the item cannot go back where it was: a
     * loose row of it is stored again since the move (putting the package's
     * row beside it would make two definitions of one name), its history
     * records no removal of a loose row (the commit is no move of it), or the
     * package's stored body cannot be read. It is never removed instead.
     */
    static async moveBackOut(host: MoveBackHost, request: {
        readonly type: string;
        readonly name: string;
        /** The plan item's bundle member: absent for the canonical one and for a type with no members. */
        readonly member?: string;
        readonly target: string;
        /** The commit the revert reverts; each write names it. */
        readonly commitId: string;
        readonly actor?: string;
        /** The version of the target's active row the revert compared: its removal is pinned to it. */
        readonly activeVersion: string;
    }): Promise<MoveBackOutcome> {
        const type = canonicalMetaType(request.type);
        const { name, target } = request;
        const stored = overlayMemberValue(type, request.member);
        const bundleMember = stored === undefined ? request.member : stored ?? undefined;
        const spellings = typeSpellings([type]);
        const rows = ((await host.findEnvironmentRows('sys_metadata', {
            where: { type: { $in: spellings }, name },
            context: { isSystem: true },
        })) as StoredRow[]).filter((r) => canonicalMetaType(String(r.type)) === type && r.name === name
            && (stored === undefined || (r[OVERLAY_MEMBER_COLUMN] || null) === stored));
        const refused = (why: string): MoveBackOutcome => ({
            outcome: 'refused',
            error: `Commit item '${request.type}/${name}' moved a loose item into package '${target}', and was not moved `
                + `back out: ${why} Nothing was written for it, and it stays in the package.`,
        });
        if (rows.some((r) => isPackageLessRow(r) && !isPlatformRecordRow(r))) {
            return refused(`a loose ${type} '${name}' is stored again since the move, and moving the package's one beside `
                + 'it would make two definitions of one name. Delete or rename the loose one, then revert again.');
        }
        const active = rows.find((r) => r.package_id === target && r.state === 'active');
        const draft = rows.find((r) => r.package_id === target && r.state === 'draft');
        const activeBody = bodyOf(active);
        if (!active || !activeBody || (draft && !bodyOf(draft))) {
            return refused(`its stored body in the package cannot be read. Read it (GET /meta/${type}/${name}?package=${target}).`);
        }
        // The move's own trace: it removed a loose row of the item before it wrote the package's.
        const removals = ((await host.findEnvironmentRows('sys_metadata_history', {
            where: { type: { $in: spellings }, name, operation_type: 'delete' },
            fields: ['id', 'type', 'name', 'package_id', 'operation_type'],
            context: { isSystem: true },
        })) as StoredRow[]).filter((r) => isPackageLessRow(r));
        if (removals.length === 0) {
            return refused('its history records no loose row of it that a move removed, so there is no loose item to '
                + `put back. Restore it from its own versions instead (GET /meta/${type}/${name}/history).`);
        }
        const item: LooseItem = {
            type, name,
            ...(request.member ? { member: request.member } : {}),
            ...(bundleMember ? { bundleMember } : {}),
            active,
            ...(draft ? { draft } : {}),
        };
        const pins: Partial<Record<'active' | 'draft', string>> = { active: await host.receiptVersion(request.activeVersion) };
        if (draft) pins.draft = await host.receiptVersion(draft.checksum ?? hashSpec(bodyOf(draft), type));
        let failure: { state: 'active' | 'draft'; error: unknown } | undefined;
        // Newest first, so the active row goes back first: a failure there leaves the draft where it is.
        await ProtocolPackageMoveInFacet.undoLanded(host, [...(draft ? [{ item, state: 'draft' as const }] : []), { item, state: 'active' as const }], target, request.actor, {
            revertOf: request.commitId,
            source: REVERT_COMMIT_SOURCE,
            pins,
            onFailure: (state, error) => { failure = { state, error }; },
        });
        const states: Array<'active' | 'draft'> = [];
        if (failure?.state !== 'active') states.push('active');
        if (draft && !failure) states.push('draft');
        return failure ? { outcome: 'failed', error: failure.error, states } : { outcome: 'moved_back', states };
    }
}
