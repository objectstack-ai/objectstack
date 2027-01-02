// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 4] The record reads of `ObjectStackProtocolImplementation` —
 * the existence check the write doors run before they touch a row
 * (`assertRecordExists`), the optimistic-concurrency checks
 * (`assertVersionOf`, `assertVersionMatch`), the read made as the calling
 * principal (`readAsCaller`), the cross-object search (`searchAll`) and the
 * write-response strip (`omitInternalWriteFields`) — moved out of
 * `protocol.ts` whole. Two neighbours stay in the class. `probeRecord`, the
 * system-context existence probe between them: its engine call is one of the
 * query-options erasures `scripts/query-options-erasure-baseline.json`
 * grandfathers BY FILE, and that list only ever shrinks, so the site cannot
 * change files unedited. And `getMetaItemCached`: the #9157 pin in
 * `protocol.read-verb-canonical-fold.test.ts` derives the `/meta` verbs that
 * must fold their `type` from the method bodies in `protocol.ts` itself, so
 * its body stays where that pin reads it.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited: the same reads, made as the
 * same principal, refusing exactly where they did with the same codes and
 * messages. The module-level declarations only these bodies read (the OCC
 * version-token reading) moved with them, also unedited. One body has changed
 * since: `assertVersionOf`'s mismatch branch now hands a row the caller's own
 * read returns no row for to the write door instead of answering it (its
 * docblock in `protocol.ts` says why); a read that throws still propagates.
 * `versionPrecondition` and `settleLostVersion` (#42745), and `movedUnderLock` and
 * `writeAtVersion` (#43693), are new here, not moved.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), as `protocol-batch-data.ts` applies it.
 * The class keeps every method — the published `dist/*.d.ts` lists each one's
 * name, docblock and declared signature — and each body is one literal of
 * exactly the {@link RecordReadHost} members that method reads, plus a
 * `.call`. A method is handed over as a closure that calls it on the protocol
 * at call time, so a test double or spy set on the instance is still the one
 * the body reaches, and the moved bodies that call one another do so through
 * the protocol, exactly as before.
 *
 * The fields the bodies read go as GETTERS, so each read happens when the
 * body makes it: tests replace them on a constructed protocol.
 *
 * The other module-level declarations the bodies read stay in `protocol.ts`,
 * where code that did not move reads them too, and are imported from there:
 * the module cycle is evaluation-safe because every one of them is read only
 * inside a function body, never while the two modules are first evaluated.
 * `index.ts` names what it publishes from `protocol.ts` one by one, so the
 * `export` they gained for this keeps them off the published surface, and
 * nothing re-exports this module, so the published surface does not move.
 */

import type { ObjectStackProtocolImplementation } from './protocol.js';
import type { ProtocolHost } from './protocol-host.js';
import { ConcurrentUpdateError, MalformedVersionTokenError, canonicalVersionInstant } from './protocol.js';
import { isFederatedObject, recordNotFoundError, type UserMessageCaller } from '@objectstack/core';
import { collectInternalWriteResponseFields, omitInternalFieldsFromWriteResponse } from './write-response-internal-fields.js';
import { isObjectOfDisabledPackage } from './protocol-authoring-refusals.js';
import { isMissingTableError } from '@objectstack/metadata/errors';
import { canServeApiOperation, referenceTargetOf, resolveSearchFieldResolution, unprovisionedInjectedColumns } from '@objectstack/spec/data';
import type { EngineQueryOptionsParsed } from '@objectstack/spec/data';
import type { IDataDriver, ISecurityService } from '@objectstack/spec/contracts';
import type { StandardErrorCode } from '@objectstack/spec/api';
import { StorageNameMapping } from '@objectstack/spec/system';
import { resolveI18nLabel } from '@objectstack/spec/ui';
import type { I18nLabel } from '@objectstack/spec/ui';

/**
 * [#13576] Guard for the CLIENT-SUPPLIED half of an OCC token — never call
 * this on `current.updated_at`, which is server-computed and must keep its
 * existing "no check" fallback on any falsy normalisation.
 *
 * Detects exactly the RFC-7232 quoted-empty shape (`""`, any surrounding
 * whitespace) and nothing wider: the raw value denotes SOMETHING (it is
 * non-empty once trimmed — the "no token at all" cases, `undefined`/`null`/
 * `''`/whitespace-only, are unaffected and keep opting out of the guard, per
 * the ruling's clause ②), yet {@link normaliseVersionToken} reduces it to
 * nothing. That combination — "the caller supplied a token" AND "it
 * normalises to no token" — has exactly one source in
 * {@link normaliseVersionToken}'s body: the post-quote-strip emptiness check.
 * A garbage-but-nonempty token (`v2`) normalises to a REAL (if opaque) token,
 * so it never matches this predicate and keeps failing toward 409 unchanged.
 */
function assertVersionTokenNotMalformed(expectedVersion: string | undefined): void {
    if (expectedVersion === null || expectedVersion === undefined) return;
    const raw = String(expectedVersion).trim();
    if (!raw) return; // no token at all — unaffected, stays "opt out of the guard"
    if (normaliseVersionToken(expectedVersion) !== null) return; // a real, comparable token
    throw new MalformedVersionTokenError();
}

/**
 * A version token read into the two forms the OCC comparison may need.
 *
 * `token` is the tidied verbatim string — the whole normalisation this seam used
 * to do. `instant` is the canonical absolute-instant spelling, present only when
 * the token really denotes one.
 */
interface NormalisedVersion {
    /** The token as compared verbatim: trimmed, RFC-7232 quotes stripped. */
    readonly token: string;
    /** Canonical ISO-8601 UTC (`…Z`), or null when the token is opaque. */
    readonly instant: string | null;
}

/**
 * Reads a version token into the forms `assertVersionOf` compares. Strips
 * RFC-7232-style quotes (`"…"`) that an HTTP `If-Match` header may carry, trims
 * whitespace, and returns null for empty / nullish input — a null is the
 * caller's "no token supplied", which opts out of the check.
 *
 * [#13576] This function's OWN contract is deliberately unchanged: `""` still
 * normalises to null here, exactly as #13382 left it (see the load-bearing
 * comment on the post-strip check below) — that is what keeps this a pure,
 * side-effect-free reader that the SERVER-COMPUTED `current.updated_at` call
 * can keep using with its "no check" fallback. The client-facing call sites
 * (`assertVersionOf`, `assertVersionMatch`) now call
 * {@link assertVersionTokenNotMalformed} FIRST, which distinguishes "caller
 * sent nothing" (stays opted out) from "caller sent the quoted-empty tag"
 * (throws 400) before either ever reaches this function's uniform null.
 *
 * ## Why this returns two forms rather than one string (#13382)
 *
 * It used to return `String(v).trim()` alone, and the two sides of the OCC
 * comparison do not agree on how to spell one instant. On Postgres the record's
 * `updated_at` arrives as a JS `Date`, whose `String()` is
 * `"Sun Aug 30 2026 18:19:25 GMT+0800 (China Standard Time)"` — **milliseconds
 * dropped and the process timezone baked in** — while the client echoes back
 * the `"2026-08-30T10:19:25.947Z"` the GET served it. One instant, two
 * spellings, strict string compare: every guarded save on the production
 * default driver answered `409 CONCURRENT_UPDATE`, on records nobody had ever
 * touched. SQLite stores and returns ISO text, so both sides matched by
 * accident and the defect never surfaced in development.
 *
 * So the comparison normalises to ONE representation before comparing — a
 * canonical absolute instant — and falls back to the verbatim token when either
 * side is not an instant. That fallback is what makes the change **strictly
 * widening**: any pair that matched before still matches (their verbatim
 * strings were equal, so they either canonicalise equally or are compared as
 * strings again), so no token a client sends today starts being refused —
 * including a client still echoing a pre-fix 409's `Date.toString()` value.
 * Only pairs denoting the same instant in different spellings change verdict,
 * from conflict to match, which is the defect.
 */
function normaliseVersionToken(v: unknown): NormalisedVersion | null {
    if (v === null || v === undefined) return null;
    let token = String(v).trim();
    if (!token) return null;
    if (token.length >= 2 && token.startsWith('"') && token.endsWith('"')) {
        token = token.slice(1, -1);
        // ⚠️ The emptiness test runs on BOTH sides of the strip, and the second
        // one is load-bearing: `If-Match: ""` is empty only once the RFC-7232
        // quotes come off. Before this seam returned an object it returned the
        // bare string, so that case handed every caller the falsy `''` and they
        // short-circuited into "no token supplied" — the opt-out was riding
        // implicitly on the empty string's falsiness. An object is always
        // truthy, so without this line an empty entity-tag would stop skipping
        // the check and start earning a 409: an accept-to-refuse flip on a
        // shipped API, which is precisely what this change promises not to do.
        if (!token) return null;
    }
    return { token, instant: canonicalVersionInstant(v, token) };
}

/**
 * Do two version tokens name the same record version?
 *
 * Instants are compared as instants — that is the repair. When either side is
 * opaque the tokens are compared verbatim, which is what this seam has always
 * done and what keeps an opaque host-stamped version working.
 */
function versionTokensAgree(current: NormalisedVersion, expected: NormalisedVersion): boolean {
    if (current.instant !== null && expected.instant !== null) {
        return current.instant === expected.instant;
    }
    return current.token === expected.token;
}

/**
 * The `ObjectStackProtocolImplementation` members the functions below read —
 * every one of them, and no other; each function's `this` is the `Pick` of the
 * members IT reads. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 * See the module header for which members are getters.
 */
export interface RecordReadHost {
    assertVersionOf: ObjectStackProtocolImplementation['assertVersionOf'];
    readonly engine: ObjectStackProtocolImplementation['engine'];
    getMetaItems: ObjectStackProtocolImplementation['getMetaItems'];
    readonly getServicesRegistry: ObjectStackProtocolImplementation['getServicesRegistry'];
    probeRecord: ObjectStackProtocolImplementation['probeRecord'];
    readAsCaller: ObjectStackProtocolImplementation['readAsCaller'];
}

/** The body of `ObjectStackProtocolImplementation#omitInternalWriteFields`; the method's docblock there is its contract. */
export function omitInternalWriteFields(
    this: Pick<RecordReadHost, 'engine'>,
    object: string, records: unknown): void {
    omitInternalFieldsFromWriteResponse(this.engine.registry?.getObject(object), records);
}

/** The body of `ObjectStackProtocolImplementation#assertRecordExists`; the method's docblock there is its contract. */
export async function assertRecordExists(
    this: Pick<RecordReadHost, 'probeRecord'>,
    object: string, id: string, caller?: UserMessageCaller | null): Promise<void> {
    const current = await this.probeRecord(object, id);
    // [#34699] `caller` decides only the language of the refusal's `userMessage`.
    if (!current) throw recordNotFoundError(object, id, caller);
}

/** The body of `ObjectStackProtocolImplementation#assertVersionOf`; the method's docblock there is its contract. */
export async function assertVersionOf(
    this: Pick<RecordReadHost, 'readAsCaller'>,
    object: string,
    id: string,
    current: any,
    expectedVersion: string | undefined,
    context: EngineQueryOptionsParsed['context'],
): Promise<void> {
    assertVersionTokenNotMalformed(expectedVersion);
    const expected = normaliseVersionToken(expectedVersion);
    if (!expected) return;
    if (!current) return;
    const currentToken = normaliseVersionToken((current as any).updated_at);
    if (!currentToken) return;
    if (!versionTokensAgree(currentToken, expected)) {
        // Publish the CANONICAL spelling, not `String(updated_at)` (#13382).
        // Two reasons, and the second is not optional: it is what
        // `content/docs/api/wire-format.mdx` documents this field to be, and
        // it is the token the client echoes back as its next `If-Match` when
        // the user chooses "Overwrite anyway" — so a 409 whose
        // `currentVersion` is a `Date.toString()` (milliseconds already
        // dropped) hands the client a token that can never match the record
        // it names, turning a resolvable conflict into an unresolvable one.
        const currentVersion = currentToken.instant ?? currentToken.token;
        const expectedVersionText = expected.instant ?? expected.token;
        // A row the caller's own read RETURNS NO ROW for is no conflict this
        // gate may report, and no answer of its own either: the comparison is
        // dropped and the write door answers, as it answers the same request
        // without a token. ONLY an absent row: a read that throws — a refusal
        // or a fault — propagates as raised. The method's docblock in
        // `protocol.ts` carries the reasoning.
        const visible = await this.readAsCaller(object, id, context);
        if (!visible) return;
        throw new ConcurrentUpdateError({
            currentVersion,
            currentRecord: visible,
            message: `Record ${object}/${id} was modified by another user (current version ${currentVersion}, expected ${expectedVersionText})`,
        });
    }
}

/** The body of `ObjectStackProtocolImplementation#assertVersionMatch`; the method's docblock there is its contract. */
export async function assertVersionMatch(
    this: Pick<RecordReadHost, 'assertVersionOf' | 'probeRecord'>,
    object: string,
    id: string,
    expectedVersion: string | undefined,
    context: EngineQueryOptionsParsed['context'],
): Promise<void> {
    assertVersionTokenNotMalformed(expectedVersion);
    if (!normaliseVersionToken(expectedVersion)) return;
    const current = await this.probeRecord(object, id);
    await this.assertVersionOf(object, id, current, expectedVersion, context);
}

/** The engine's by-id precondition as the data door sends it (`UpdatePreconditionOptions.expect`). */
type VersionPrecondition = { readonly updated_at: string | number };

/** The parts of an `updateData` / `deleteData` request that name a record at a version. */
type VersionedRequest = { object: string; id: string; expectedVersion?: string; context?: EngineQueryOptionsParsed['context'] };

/** The {@link ProtocolHost} members `versionPrecondition` and `settleLostVersion` read. */
type VersionPreconditionHost = Pick<ProtocolHost, 'assertVersionMatch' | 'engine' | 'getServicesRegistry' | 'probeRecord'>;

/**
 * [#42745] Does the engine hold `updated_at` to be a stored column of this
 * object? Its judge refuses an `expect` on any other name (objectql's
 * `selectedStoredColumns`; this package sits below objectql and cannot import
 * it). A read can still serve the value: a federated object's remote table may
 * have an `updated_at` that no author mapped, behind the platform's injected
 * definition or behind none.
 */
function storesUpdatedAt(schema: { fields?: unknown } | null | undefined): boolean {
    const fields = schema?.fields;
    // No checkable field map: the judge compares the name as given.
    if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).length === 0) return true;
    const declared = (fields as Record<string, { type?: unknown } | null | undefined>).updated_at;
    if (!declared) return !isFederatedObject(schema);
    return declared.type !== 'formula' && !unprovisionedInjectedColumns(schema).includes('updated_at');
}

/**
 * [#42745] The data door's version check, and the condition the write itself
 * then carries.
 *
 * The check ({@link assertVersionOf}) answers the conflict the caller can be
 * told about before anything runs, and it stays the owner of every refusal it
 * makes. On its own it does not decide a race: it is a read, and N requests
 * holding one token all pass it before the first of them writes. So once the
 * stored row agrees with the token, the version just compared goes to the
 * engine as `expect`, which puts it in the statement's own WHERE, where the
 * database admits one writer.
 *
 * The STORED row's version is sent, not the caller's token: the token has just
 * been judged to name it, and the row's own spelling is the one the column can
 * be compared with.
 *
 * `undefined` leaves the write unconditional, exactly as it was, wherever the
 * check itself compares nothing (no token, no row, no `updated_at`), and in three
 * cases where the engine would refuse the comparison instead of making it:
 *
 *  - a stored version that names no instant on an instant column (an opaque
 *    host-stamped token);
 *  - an `updated_at` the object does not store ({@link storesUpdatedAt}): a
 *    remote column no author mapped, or a formula;
 *  - a caller who may not query `updated_at` (hidden or masked for them). The
 *    security layer refuses `expect` on it `403`, and this door has never
 *    refused such a caller's guarded write.
 */
export async function versionPrecondition(
    host: VersionPreconditionHost,
    request: VersionedRequest,
): Promise<VersionPrecondition | undefined> {
    const { object, id, expectedVersion, context } = request;
    assertVersionTokenNotMalformed(expectedVersion);
    const expected = normaliseVersionToken(expectedVersion);
    if (!expected) return undefined;
    const current = await host.probeRecord(object, id);
    await assertVersionOf.call(
        { readAsCaller: (...a) => readAsCaller.call({ engine: host.engine }, ...a) },
        object, id, current, expectedVersion, context,
    );
    const stored = current?.updated_at;
    const currentToken = normaliseVersionToken(stored);
    // A mismatch still here is a row the caller cannot read, handed to the write door.
    if (!currentToken || !versionTokensAgree(currentToken, expected)) return undefined;

    const schema = host.engine.registry?.getObject(object);
    if (!storesUpdatedAt(schema)) return undefined;
    const declared = schema?.fields?.updated_at;
    if (declared && context !== undefined) {
        const security = host.getServicesRegistry?.().get('security') as Partial<ISecurityService> | undefined;
        const queryable = await security?.getQueryableFields?.(object, context);
        if (queryable && !queryable.includes('updated_at')) return undefined;
    }
    if (declared && declared.type !== 'datetime') {
        return typeof stored === 'string' || typeof stored === 'number' ? { updated_at: stored } : undefined;
    }
    return currentToken.instant !== null ? { updated_at: currentToken.instant } : undefined;
}

/**
 * [#42745] Settles a by-id write that failed under its {@link versionPrecondition}:
 * throws the answer, or returns when the door is to issue the write once more,
 * without the condition. Any error but the caller's lost compare is raised as it
 * came.
 *
 * The engine's refusal says only that the compare was lost; this door's `409`
 * also carries `currentVersion` and `currentRecord`, and the check owns both, so
 * the check is asked again over the row as it is now. Where it finds no conflict
 * the write goes without the condition and answers as it always has:
 *
 *  - the row is gone, or out of the caller's sight: the write door's not-found;
 *  - the row still reads as the caller's version. Then nobody moved it, and its
 *    stored spelling is one the column cannot be compared in: a SQLite row last
 *    stamped by an old release (`YYYY-MM-DD HH:MM:SS`, epoch milliseconds) is
 *    read as the ISO instant and stored as neither. A refusal here would never
 *    clear, since every reload reads that version again. The write stamps the
 *    canonical form, so it happens once per such row, and the `before*` hooks
 *    run twice on it.
 *
 * [#43693] Inside a transaction the second case needs more than that read. On
 * MySQL (REPEATABLE READ) a transaction's plain reads answer from its snapshot,
 * so the row another writer moved still reads as the caller's version, and the
 * write without the condition replaced that writer's edit. There the row is read
 * once more under a lock ({@link movedUnderLock}), which answers it as it is now.
 */
export async function settleLostVersion(
    host: VersionPreconditionHost,
    request: VersionedRequest,
    expect: VersionPrecondition | undefined,
    error: unknown,
): Promise<void> {
    // `precondition` tells the caller's compare from the engine's own claims,
    // which share the code (objectql's `ConcurrentUpdateError`).
    const lost = error as { code?: unknown; precondition?: unknown; recordId?: unknown } | null | undefined;
    if (!expect || lost?.code !== 'CONCURRENT_UPDATE' || lost.precondition !== 'changed' || lost.recordId !== String(request.id)) throw error;
    await host.assertVersionMatch(request.object, request.id, request.expectedVersion, request.context);
    // A row out of the caller's sight stays the write door's to answer, as above.
    if (await movedUnderLock(host, request) && await readAsCaller.call({ engine: host.engine }, request.object, request.id, request.context)) throw error;
}

/**
 * [#43693] Does the row, read under a lock in the request's transaction, hold
 * another version than the caller's token? The lock makes the read a current
 * one, and keeps the row as read until the transaction ends, so the write that
 * follows a `false` replaces nothing unseen.
 *
 * `false` without reading where there is no transaction (every read is current)
 * and where the object's driver takes no row locks. SQLite declares the locks
 * and compiles none: its writers are serialized, so the plain read is current.
 */
async function movedUnderLock(host: Pick<VersionPreconditionHost, 'engine'>, request: VersionedRequest): Promise<boolean> {
    const transaction = request.context?.transaction;
    const driver = host.engine.getDriverForObject?.(request.object) as IDataDriver | undefined;
    if (!transaction || driver?.supports?.lockRows !== true) return false;
    const [row] = await driver.find(
        StorageNameMapping.resolveTableName(host.engine.registry?.getObject(request.object) ?? { name: request.object }),
        { fields: ['id', 'updated_at'], where: { id: request.id }, limit: 1 },
        { transaction, lockRows: true },
    );
    const current = normaliseVersionToken(row?.updated_at);
    const expected = normaliseVersionToken(request.expectedVersion);
    return current !== null && expected !== null && !versionTokensAgree(current, expected);
}

/**
 * [#43693] One row of a per-object bulk door, written at the version it names:
 * `write` runs under the {@link versionPrecondition} of `request`, and once more
 * without it when {@link settleLostVersion} says so, exactly as `updateData` and
 * `deleteData` write one record. A row that names no version is written once,
 * unconditionally.
 */
export async function writeAtVersion<T>(
    host: VersionPreconditionHost,
    request: VersionedRequest,
    write: (expect: { expect?: VersionPrecondition }) => Promise<T>,
): Promise<T> {
    const expect = await versionPrecondition(host, request);
    return write(expect ? { expect } : {}).catch(async (error: unknown) => {
        await settleLostVersion(host, request, expect, error);
        return write({});
    });
}

/** The body of `ObjectStackProtocolImplementation#readAsCaller`; the method's docblock there is its contract. */
export async function readAsCaller(
    this: Pick<RecordReadHost, 'engine'>,
    object: string, id: string, context: EngineQueryOptionsParsed['context']): Promise<any> {
    const opts: EngineQueryOptionsParsed = { where: { id } };
    if (context !== undefined) opts.context = context;
    return this.engine.findOne(object, opts);
}

/**
 * The ADR-0112 code of the security layer refusing the CALLER's read — matched
 * by the declared code alone, never by message prose, and never by a driver's
 * own ACL code (that is the database refusing the platform, not the platform
 * refusing a reader). The same reading objectql's `isReadRefusal` makes for the
 * `$expand` family; this package sits below objectql and cannot import it.
 */
const READ_REFUSED: StandardErrorCode = 'PERMISSION_DENIED';

/** The ADR-0079 primary-title pointer: `nameField`, else the deprecated `displayNameField` alias. */
function titlePointerOf(obj: { nameField?: unknown; displayNameField?: unknown } | undefined | null): string | undefined {
    if (!obj) return undefined;
    if (typeof obj.nameField === 'string' && obj.nameField) return obj.nameField;
    if (typeof obj.displayNameField === 'string' && obj.displayNameField) return obj.displayNameField;
    return undefined;
}

/** A field map in either registered spelling (array of `{ name }` or a keyed record) as a name → definition map. */
function fieldMapOf(fieldsRaw: unknown): Map<string, any> {
    if (Array.isArray(fieldsRaw)) return new Map(fieldsRaw.map((f: any) => [f?.name, f]));
    if (fieldsRaw && typeof fieldsRaw === 'object') {
        return new Map(Object.entries(fieldsRaw).map(([name, f]: [string, any]) => [name, { name, ...(f || {}) }]));
    }
    return new Map();
}

/**
 * May a search hit be titled from this reference TARGET at all? Its declared
 * exposure, asked for `get` of the one decision every door judges
 * (`canServeApiOperation`, ADR-0049) — the operation a lookup title read is
 * judged as wherever one is served (the approvals inbox, the activity
 * summaries). A target that does not serve `get` is not read.
 */
function servesSearchTitleTarget(targetObj: { enable?: any }): boolean {
    return canServeApiOperation(targetObj.enable, 'get');
}

/**
 * The titles of the `ids` records of `target`, read AS THE SEARCHER — the
 * second half of `searchAll`'s title for an object whose primary-title pointer
 * is a reference field. One read per call, `id $in` over the whole batch, `id`
 * and the target's title column only.
 *
 * The read is the caller's own: `find` with the caller's context, so the
 * target's object gate, row scope and field-level security apply exactly as
 * they do to a direct read or to `$expand`, which takes the full gate on its
 * sub-read. Every refusal leaves an id out of the answer, and an id left out
 * keeps its bare value in the title — the answer `$expand` gives a reader it
 * refuses the target:
 *
 *  - the target's declared exposure does not serve `get` (ADR-0049, the one
 *    decision every door judges) → not read, as a lookup title read elsewhere
 *    asks the same decision;
 *  - the target is an object of a disabled package → not read: a disable
 *    takes the package's records off every door (the data routes answer
 *    `404 OBJECT_PACKAGE_DISABLED`), and a title is that record's data, so
 *    an enabled object's hit keeps the bare id, as for an unreadable target;
 *  - the caller may not read the object (`canReadObject`, asked before any
 *    read, as the sweep asks it of each swept object) → not read;
 *  - the read itself answers the typed refusal → no titles;
 *  - a row outside the caller's row scope is not returned, and a title column
 *    field-level security strips is absent → that id keeps its value.
 *
 * Every other failure of the read propagates, the same disposition the sweep
 * gives a failing record read (#8896): a title read that could not run must
 * not be answered "this record has no title". A target whose table was never
 * provisioned holds no rows, so it titles nothing.
 */
async function readReferenceTitles(
    engine: RecordReadHost['engine'],
    target: string,
    ids: string[],
    context: unknown,
    canReadObject: ((object: string) => Promise<boolean> | boolean) | undefined,
): Promise<Map<string, string>> {
    const titles = new Map<string, string>();
    const targetObj = engine.registry.getObject(target);
    if (!targetObj) return titles;
    if (!servesSearchTitleTarget(targetObj)) return titles;
    if (isObjectOfDisabledPackage(engine.registry, target)) return titles;
    const titleField = titlePointerOf(targetObj);
    if (!titleField || !fieldMapOf(targetObj.fields).has(titleField)) return titles;
    if (canReadObject && !(await canReadObject(target))) return titles;
    let rows: any[];
    try {
        const opts: EngineQueryOptionsParsed = {
            where: { id: { $in: ids } },
            fields: ['id', titleField],
            limit: ids.length,
        };
        if (context !== undefined) opts.context = context as EngineQueryOptionsParsed['context'];
        rows = (await engine.find(target, opts)) ?? [];
    } catch (error) {
        if ((error as { code?: unknown } | null)?.code === READ_REFUSED) return titles;
        if (isMissingTableError(error, target)) return titles;
        throw error;
    }
    for (const row of rows) {
        if (row?.id == null) continue;
        const v = row[titleField];
        if (v == null || typeof v === 'object') continue;
        const title = String(v);
        if (title.trim()) titles.set(String(row.id), title);
    }
    return titles;
}

/**
 * [#35308] The names `referenceNameVisible` serves a REFUSED searcher, for the
 * ids of a reference pointer {@link readReferenceTitles} left untitled, by
 * id. Ruling 7077827375 (letter B, 2026-11-22): when the primary-title
 * pointer declares `referenceNameVisible: true`, the search title of a hit
 * whose target the searcher is refused shows the target's name, as the
 * record's `$expand` already serves it, and nothing else of the target.
 *
 * The name is the ENGINE's answer, never a read of this package: the source
 * rows holding those ids are read once more AS THE SEARCHER, `id` and the
 * pointer only, with `expand` on the pointer, and the engine's own
 * `serveReferenceNames` (objectql, `engine-reference-name-visible.ts`) answers
 * each id the searcher is refused as `{ id, name, readRefused: true }`. Only
 * those values title a hit; an id the expansion reads for the searcher has
 * already had its chance in {@link readReferenceTitles} (its title column is
 * the searcher's to read or not), so it keeps the answer it has. ⛔ No
 * system-context read is made here, and the field's ruled limits come with the
 * engine's answer unchanged: a name column field-level security keeps from the
 * searcher, or one that declares a `maskingRule`, is the ADR-0079 floor
 * `Record #<id>`, never the name.
 *
 * A search title is not the field's VALUE: the hit's `record` still carries
 * the stored id (ADR-0104 D1, an unexpanded read answers the stored form), and
 * the name never joins the match set, which the object's own searchable
 * fields decide (ADR-0061 D2).
 *
 * The same gates as {@link readReferenceTitles} come first: a target whose
 * declared exposure does not serve `get`, or that belongs to a disabled
 * package, is not named. The second read's failures take that function's
 * dispositions: a typed refusal or a never-provisioned table names nothing,
 * every other failure propagates.
 */
async function readRefusedReferenceNames(
    engine: RecordReadHost['engine'],
    source: string,
    rows: any[],
    pointer: string,
    target: string,
    untitled: ReadonlySet<string>,
    context: unknown,
): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const targetObj = engine.registry.getObject(target);
    if (!targetObj) return names;
    if (!servesSearchTitleTarget(targetObj)) return names;
    if (isObjectOfDisabledPackage(engine.registry, target)) return names;
    const rowIds = new Set<string>();
    for (const row of rows) {
        if (row?.id == null) continue;
        const v = row[pointer];
        if ((Array.isArray(v) ? v : [v]).some((id) => id != null && typeof id !== 'object' && untitled.has(String(id)))) {
            rowIds.add(String(row.id));
        }
    }
    if (rowIds.size === 0) return names;
    let expanded: any[];
    try {
        const opts: EngineQueryOptionsParsed = {
            where: { id: { $in: [...rowIds] } },
            fields: ['id', pointer],
            expand: { [pointer]: { object: target, fields: ['id'] } },
            limit: rowIds.size,
        };
        if (context !== undefined) opts.context = context as EngineQueryOptionsParsed['context'];
        expanded = (await engine.find(source, opts)) ?? [];
    } catch (error) {
        if ((error as { code?: unknown } | null)?.code === READ_REFUSED) return names;
        if (isMissingTableError(error, source)) return names;
        throw error;
    }
    for (const row of expanded) {
        const v = row?.[pointer];
        for (const element of Array.isArray(v) ? v : [v]) {
            if (element == null || typeof element !== 'object' || element.readRefused !== true) continue;
            const id = element.id == null ? undefined : String(element.id);
            const name = typeof element.name === 'string' ? element.name : undefined;
            if (id !== undefined && untitled.has(id) && name !== undefined && name.trim()) names.set(id, name);
        }
    }
    return names;
}

/** The field widget that declares a text column as a recipient id whose kind a sibling names. */
const RECIPIENT_PICKER_WIDGET = 'recipient-picker';

/** The sibling a `recipient-picker` field reads its recipient kind from, as the console's face reads it. */
const RECIPIENT_KIND_FIELD = 'recipient_type';

/**
 * The directory object each RECORD recipient kind names, stored by record id:
 * the kinds the console's `recipient-picker` face names by an exact-id record
 * read (`RECIPIENT_RECORD_KINDS` in objectui's `@object-ui/fields`). A kind not
 * listed has no record directory to read — a registry kind (`position`), a
 * kind with no directory at all (`group`) or a record-relative one (`field`) —
 * so its hit keeps the stored value.
 */
const RECIPIENT_DIRECTORY_OBJECTS: Readonly<Record<string, string>> = Object.freeze({
    user: 'sys_user',
    team: 'sys_team',
    business_unit: 'sys_business_unit',
    unit_and_subordinates: 'sys_business_unit',
});

/**
 * The recipient-kind sibling of a primary-title pointer that is a recipient id
 * (`widget: 'recipient-picker'`, the kind read from `recipient_type`, which the
 * field declares in `dependsOn`), or `undefined` for any other pointer. The
 * declaration the console's face reads, read the same way, so a search hit
 * names the recipient the record page and the list already name.
 */
function recipientKindFieldOf(field: any, hasField: (name: string) => boolean): string | undefined {
    if (field?.type !== 'text' || field.widget !== RECIPIENT_PICKER_WIDGET) return undefined;
    if (!Array.isArray(field.dependsOn) || !field.dependsOn.includes(RECIPIENT_KIND_FIELD)) return undefined;
    return hasField(RECIPIENT_KIND_FIELD) ? RECIPIENT_KIND_FIELD : undefined;
}

/** The directory object a row's recipient kind names, or `undefined` for a kind with no record directory. */
function recipientDirectoryOf(row: any, kindField: string): string | undefined {
    const kind = row?.[kindField];
    return typeof kind === 'string' && Object.prototype.hasOwnProperty.call(RECIPIENT_DIRECTORY_OBJECTS, kind)
        ? RECIPIENT_DIRECTORY_OBJECTS[kind]
        : undefined;
}

/**
 * The titles of the recipients `rows` name, by directory object — the second
 * half of `searchAll`'s title for an object whose primary-title pointer is a
 * recipient id (`recipientKindFieldOf`). The ids are grouped by the directory
 * their row's kind names, and each directory is read once, `id $in` over its
 * ids, by {@link readReferenceTitles}: the searcher's own read under the same
 * gates and the same dispositions as a reference pointer's title — a refused
 * reader keeps the bare id, a read that fails propagates.
 */
async function readRecipientTitles(
    engine: RecordReadHost['engine'],
    rows: any[],
    pointer: string,
    kindField: string,
    context: unknown,
    canReadObject: ((object: string) => Promise<boolean> | boolean) | undefined,
): Promise<Map<string, Map<string, string>>> {
    const idsByDirectory = new Map<string, Set<string>>();
    for (const row of rows) {
        const directory = recipientDirectoryOf(row, kindField);
        const id = row?.[pointer];
        if (!directory || id == null || typeof id === 'object' || !String(id).trim()) continue;
        let ids = idsByDirectory.get(directory);
        if (!ids) idsByDirectory.set(directory, (ids = new Set()));
        ids.add(String(id));
    }
    const titles = new Map<string, Map<string, string>>();
    for (const [directory, ids] of idsByDirectory) {
        const read = await readReferenceTitles(engine, directory, [...ids], context, canReadObject);
        if (read.size > 0) titles.set(directory, read);
    }
    return titles;
}

/** The body of `ObjectStackProtocolImplementation#searchAll`; the method's docblock there is its contract. */
export async function searchAll(
    this: Pick<RecordReadHost, 'engine' | 'getMetaItems' | 'getServicesRegistry'>,
    request: {
    q: string;
    objects?: string[];
    limit?: number;
    perObject?: number;
    context?: any;
}): Promise<{
    query: string;
    hits: Array<{
        object: string;
        id: string;
        title: string;
        snippet?: string;
        record: any;
    }>;
    pages: Array<{
        kind: 'page';
        name: string;
        title: string;
        snippet?: string;
        pageType?: string;
    }>;
    totalObjects: number;
    totalHits: number;
    truncated: boolean;
}> {
    const q = (request.q ?? '').trim();
    if (!q) {
        return { query: '', hits: [], pages: [], totalObjects: 0, totalHits: 0, truncated: false };
    }

    const overallLimit = Math.max(1, Math.min(100, Number(request.limit ?? 20)));
    const perObject = Math.max(1, Math.min(25, Number(request.perObject ?? 5)));
    const objectsFilter = request.objects && request.objects.length
        ? new Set(request.objects)
        : null;

    // [#7643] SNIPPET tokens only, for the RECORD sweep. The engine does
    // its own tokenisation inside the `$search` expansion (same split,
    // same AND-of-terms rule), so these no longer decide what MATCHES on
    // records — they decide which field the excerpt comes from and where it
    // is cut. Kept as a separate local rather than fed to the engine: the
    // query text is what the contract carries, and a second pre-tokenised
    // channel is exactly the divergence this card closed. [#13216] They are
    // also what the PAGE sweep matches on — pages are metadata, not engine
    // rows, so there is no expansion to delegate to. Uncapped for both, as
    // the engine ANDs every typed word.
    const allTerms = q.split(/\s+/).filter(Boolean);

    // One producer of excerpt geometry, shared by record and page hits
    // (#13216): the first term literally contained in `v` anchors a cut of
    // 30 chars before / 90 after, ellipsized at whichever ends truncate.
    const cutExcerpt = (v: string, excerptTerms: string[]): string | undefined => {
        const lc = v.toLowerCase();
        const idx = excerptTerms.map(t => lc.indexOf(t.toLowerCase())).find(i => i >= 0);
        if (idx == null || idx < 0) return undefined;
        const start = Math.max(0, idx - 30);
        const end = Math.min(v.length, idx + 90);
        return (start > 0 ? '…' : '') + v.slice(start, end) + (end < v.length ? '…' : '');
    };

    // [#44973] …and one choice of WHICH text is excerpted, shared the same
    // way: the one that holds the most of the typed words, the first of them
    // on a tie. Taking the first text that holds ANY word showed a contact's
    // phone beside a search for the mobile that differs in its last digit.
    // Each word counts once however often it was typed. `undefined` when no
    // text holds a word.
    const bestExcerpt = (texts: readonly unknown[], excerptTerms: string[]): string | undefined => {
        const words = [...new Set(excerptTerms.map(t => t.toLowerCase()))];
        let best: string | undefined;
        let bestHeld = 0;
        for (const text of texts) {
            if (typeof text !== 'string' || !text) continue;
            const lc = text.toLowerCase();
            const held = words.filter(w => lc.includes(w)).length;
            if (held > bestHeld) {
                best = text;
                bestHeld = held;
            }
        }
        return best === undefined ? undefined : cutExcerpt(best, excerptTerms);
    };

    // [#11754] No `?.` and no `?? []` on this read. The invented empty
    // list made the whole sweep a silent no-op — zero hits,
    // `objectsScanned: 0`, and a successful response — for a host whose
    // registry cannot enumerate at all. `SchemaRegistry.getAllObjects()`
    // walks in-memory Maps and has no throwing path, so what the guards
    // absorbed was only the STRUCTURAL omission (a registry without the
    // method), which never throws and is therefore invisible by
    // construction. A registry that cannot enumerate its objects is
    // never truthfully "no objects" (ADR-0110 D3) — the omission
    // propagates, the same disposition as the engine's own registry
    // sweeps (#9284). `registry` is a declared member of
    // `MetadataHostEngine`, so the cast went with the guards.
    const allObjects = this.engine.registry.getAllObjects();
    const hits: Array<{ object: string; id: string; title: string; snippet?: string; record: any }> = [];
    let objectsScanned = 0;

    // The caller's read admission, asked of the same authority the engine
    // middleware enforces (see the method doc): `canReadObject` for the
    // object, `getQueryableFields` for the fields the search may match on.
    // Only a caller that carries a context is asked about: a context-less
    // in-process call reaches `find` without one, so asking on its behalf
    // would answer a question its reads never pose. No security service,
    // or one without a method, means no pre-filter on that axis — `find`
    // still enforces both, so the absence can only make the answer
    // stricter (a denial propagates, as before), never wider. That is also
    // why an `undefined` ("no answer") from `getQueryableFields` narrows
    // nothing here: this sweep never bypasses the middleware's guards.
    const securityService = request.context !== undefined
        ? this.getServicesRegistry?.().get('security') as Partial<ISecurityService> | undefined
        : undefined;
    const canReadObject = typeof securityService?.canReadObject === 'function'
        ? (object: string) => securityService.canReadObject!(object, request.context)
        : undefined;
    const getQueryableFields = typeof securityService?.getQueryableFields === 'function'
        ? (object: string) => securityService.getQueryableFields!(object, request.context)
        : undefined;

    for (const obj of allObjects) {
        if (hits.length >= overallLimit) break;
        if (!obj?.name) continue;
        if (objectsFilter && !objectsFilter.has(obj.name)) continue;

        // [#22640] The object's declared exposure, asked of the ONE decision
        // every door judges (`canServeApiOperation`, ADR-0049) for the
        // `search` operation. See the method doc. Asked first, so a refused
        // object is never queried, named or counted.
        if (!canServeApiOperation(obj.enable, 'search')) continue;
        // An object of a DISABLED package is outside the sweep. A disable
        // takes the package's records off every data door — each answers
        // `404 OBJECT_PACKAGE_DISABLED` — while `getAllObjects()` still
        // lists the object (the schema stays resolvable on purpose), so this
        // sweep asks the same predicate those doors ask
        // (`isObjectOfDisabledPackage`, optional-called: a registry that
        // cannot answer hides nothing). Asked here, with the exposure
        // decision, so the object is never queried, named or counted in
        // `totalObjects`; an explicit `objects=` naming it answers as one
        // naming no object at all — a sweep, not a by-name read.
        if (isObjectOfDisabledPackage(this.engine.registry, obj.name)) continue;
        // `searchable: false` keeps its own meaning beside the decision, and
        // only because the decision does not cover it everywhere: it answers
        // an object with NO whitelist (`unrestricted`) without reading the
        // flag, which the derivation table folds into `search` only under a
        // whitelist. So this is the opt-out for such an object, not a second
        // exposure rule.
        if (obj.enable?.searchable === false) continue;
        // Skip noisy system tables by name prefix
        if (obj.name.startsWith('sys_audit_log')
            || obj.name.startsWith('sys_activity')
            || obj.name.startsWith('sys_session')
            || obj.name.startsWith('sys_presence')
            || obj.name.startsWith('sys_metadata')
            || obj.name.startsWith('sys_account')) {
            continue;
        }

        const fieldsRaw = obj.fields;
        const fields: Array<{ name: string; type: string; searchable?: boolean }> =
            Array.isArray(fieldsRaw)
                ? fieldsRaw
                : (fieldsRaw && typeof fieldsRaw === 'object'
                    ? Object.entries(fieldsRaw).map(([name, f]: [string, any]) => ({ name, ...(f || {}) }))
                    : []);
        const fieldByName = new Map(fields.map(f => [f.name, f]));
        const hasField = (n: string) => fieldByName.has(n);
        // Resolve title for a record: the declared primary-title pointer →
        // titleFormat → common conventional fields → id. [ADR-0079 D3]
        // `nameField` takes precedence over the deprecated `titleFormat`
        // (the spec's own describe says so), the same order as
        // `resolveDisplayField`, which never consults `titleFormat` at all.
        // The registry's `provisionPrimary` stamps a derived `nameField`
        // at registration, and authorship is not recoverable after that
        // stamp (see `ObjectTitleCompleteness.status`), so a stamped
        // pointer outranks the template too: `titleFormat` titles a row
        // only when the object has no pointer, or its value is empty.
        // titleFormat supports simple `{field}` placeholders (the
        // `template` dialect); unresolved placeholders fall through to the
        // next strategy.
        const titleFormatSource = (obj.titleFormat && (obj.titleFormat.source || obj.titleFormat))
            || undefined;
        // [ADR-0079] `nameField` is the canonical primary-title pointer;
        // `displayNameField` is the deprecated alias (still honored).
        // Reading the alias ALONE made this the one consumer a canonical
        // designation could not reach: `provisionPrimary` — the
        // designation seat the registry runs on every object at
        // registration — stamps `nameField` only
        // (`spec/src/data/display-name.ts`), so an object that declares its
        // title canonically and does not also carry the alias fell through
        // to `String(row.id)` and the palette showed a raw id. Same
        // precedence as `resolveDisplayField`, the #4254 ingress gate, and
        // this function's own search-field resolution below — a fourth
        // spelling here would re-split what those merged.
        const titlePointer = obj.nameField ?? obj.displayNameField;
        // A pointer that is a REFERENCE field (`lookup` / `master_detail` /
        // `user` / `tree`) stores the target record's id, so the title is
        // the TARGET's title: read for the whole batch of hits after the
        // object's `find`, as the searcher, by `readReferenceTitles` (which
        // says whose read it is and what a refused reader keeps — the bare
        // id). `referenceTargetOf` is the spec's one answer to "what does
        // this field point at", the same the `$expand` gate and engine ask.
        // The hit's wire shape does not move: `record` still carries the
        // stored id, and only `title` reads through.
        const titleTarget = typeof titlePointer === 'string' && hasField(titlePointer)
            ? referenceTargetOf(fieldByName.get(titlePointer))
            : undefined;
        // [#35308] The pointer's declared name exposure (`referenceNameVisible`,
        // ruling 6574398310 B), read as the engine's `$expand` reads it: a
        // refused searcher's title is the target's name the engine serves.
        const namesRefusedTargets = titleTarget !== undefined
            && (fieldByName.get(titlePointer as string) as { referenceNameVisible?: unknown } | undefined)?.referenceNameVisible === true;
        // A pointer that is a RECIPIENT id (`widget: 'recipient-picker'`, a
        // text column whose kind the row's `recipient_type` names, as on
        // `sys_record_share`) names a principal in the directory its kind
        // names: titled by that directory record's title, read as the
        // searcher by `readRecipientTitles`, the bare id kept for a refused
        // reader and for a kind with no record directory.
        const recipientKindField = typeof titlePointer === 'string' && hasField(titlePointer) && !titleTarget
            ? recipientKindFieldOf(fieldByName.get(titlePointer), hasField)
            : undefined;
        const renderTitle = (row: any, referenceTitles?: Map<string, string>): string => {
            if (typeof titlePointer === 'string' && hasField(titlePointer)) {
                const v = row[titlePointer];
                if (v != null && String(v).trim()) {
                    if (!referenceTitles) return String(v);
                    const titleOf = (id: unknown) => referenceTitles.get(String(id)) ?? String(id);
                    return Array.isArray(v) ? v.map(titleOf).join(', ') : titleOf(v);
                }
            }
            if (typeof titleFormatSource === 'string') {
                let allResolved = true;
                const rendered = titleFormatSource.replace(/\{\{?\s*([a-zA-Z0-9_.]+)\s*\}?\}/g, (_m, key) => {
                    const v = row[key];
                    if (v == null || v === '') { allResolved = false; return ''; }
                    return String(v);
                }).trim();
                if (rendered && allResolved) return rendered;
                if (rendered) return rendered.replace(/\s+-\s+$/, '').replace(/^\s+-\s+/, '').trim() || row.id;
            }
            const candidates = [
                'name', 'full_name', 'title', 'subject', 'label', 'company',
            ].filter(hasField);
            for (const c of candidates) {
                const v = row[c];
                if (v != null && String(v).trim()) return String(v);
            }
            const fn = row.first_name, ln = row.last_name;
            if (fn || ln) return `${fn ?? ''} ${ln ?? ''}`.trim();
            return String(row.id);
        };

        // [#7643] The SAME resolution the engine's `$search` expansion will
        // apply to this object one call down — `@objectstack/spec/data` owns
        // it precisely so the layers that must agree read one function
        // instead of each carrying a copy (#4254 moved it there for the
        // ingress gate; this is the third face). It is consulted here for
        // two things, and NEITHER of them is building the filter:
        //
        //  1. the SKIP below — an object with nothing to scan is passed
        //     over. This is load-bearing, not tidiness: `expandSearchToFilter`
        //     answers an empty field set with `null`, `expandSearchOnAst`
        //     then leaves `where` unset, and a `find` with no `where` returns
        //     the object's FIRST `perObject` rows — a global palette
        //     answering every query with unrelated records. The old code's
        //     equivalent `continue` guarded the same cliff one layer up.
        //  2. the snippet source fields further down, so the excerpt is cut
        //     from a column the search actually scanned.
        //
        // `expandSearchToFilter` itself is deliberately NOT imported: it
        // lives in `@objectstack/objectql`, which DEPENDS on this package,
        // so importing it would close a package cycle. Handing the engine
        // `search` instead of a pre-built `where` routes through it anyway —
        // and leaves ONE producer of search clauses rather than two callers
        // of one helper, which is the stronger form of the same fix.
        //
        // [#24284] …and the cliff in (1) is now a REFUSAL one call down:
        // the engine answers a non-blank term over an empty resolved set
        // with `400 INVALID_FIELD` rather than every row. The skip stays,
        // and it is what keeps the palette `200` — the sweep passes over an
        // object with nothing to scan instead of failing on it, since this
        // method chose the object, not the caller. So the set judged here
        // must be the set the engine resolves: the `internal: true` columns
        // it never scans are left out of it too, through the same flag
        // reader the #22646 ingress gate uses. Without that, an object
        // whose only text column is internal would pass this skip, reach
        // `find`, and fail the whole sweep.
        const internalFields = new Set(collectInternalWriteResponseFields(obj));
        const fieldMetaByName: Record<string, any> = {};
        for (const f of fields) if (f?.name && !internalFields.has(f.name)) fieldMetaByName[f.name] = f;
        const { allowed: declaredSearchFields } = resolveSearchFieldResolution({
            fields: fieldMetaByName,
            searchableFields: obj.searchableFields,
            // [ADR-0079] `nameField` is the canonical primary-title pointer;
            // `displayNameField` is the deprecated alias (still honored).
            // Same precedence as `expandSearchOnAst` and the #4254 gate —
            // a third spelling here would re-split what this card merged.
            displayField: obj.nameField ?? obj.displayNameField,
        });
        if (declaredSearchFields.length === 0) continue;

        // Skip an object the caller may not read — before any query, so
        // nothing about its rows can shape the answer, and before the
        // count, so `totalObjects` covers only what was swept. A throw
        // propagates: an admission that could not be decided fails the
        // search rather than quietly shrinking it.
        if (canReadObject && !(await canReadObject(obj.name))) continue;

        // …and match only on the fields the caller may QUERY. The engine's
        // predicate guard refuses a search whose resolved fields include
        // one hidden from the caller (the filter oracle: row presence would
        // disclose the hidden value), and that 403 failed the whole sweep —
        // `sys_user`'s searchable fields include admin-only columns, so
        // every member's unscoped search hit it. `searchFields` only ever
        // NARROWS the server-resolved set (ADR-0061), so handing the engine
        // the queryable subset searches what the caller could have filtered
        // on themselves through `searchFields`. An object left with no
        // queryable search field is skipped like an unreadable one.
        // An `undefined` answer narrows nothing here: unlike the contract's
        // fallback for consumers without an answer (treat every field with a
        // `maskingRule` as not queryable), this sweep leaves that judgement to
        // the engine's predicate guard on `find`, which can only refuse.
        //
        // The recency sort below is the sweep's own choice too, and the same
        // guard refuses a sort by a column the caller may not query, so one
        // object with a hidden `updated_at` failed the whole search. That
        // object is read without the sort: the driver then pages it by its
        // key, an order that says nothing about when a record changed.
        let searchableFields = declaredSearchFields;
        let sortByRecency = true;
        if (getQueryableFields) {
            const queryable = await getQueryableFields(obj.name);
            if (queryable !== undefined) {
                const allowed = new Set(queryable);
                sortByRecency = !hasField('updated_at') || allowed.has('updated_at');
                searchableFields = declaredSearchFields.filter((f) => allowed.has(f));
                if (searchableFields.length === 0) continue;
            }
        }
        const narrowed = searchableFields.length < declaredSearchFields.length;

        objectsScanned++;

        try {
            // `order`, NOT `direction` — see the audit-history query above.
            // Ascending here returned the STALEST `perObject` matches and
            // truncated away the recently-edited records a searcher is most
            // likely to want (#4674). Typed rather than `any` so the
            // contract rejects the wrong key at the call site.
            const opts: EngineQueryOptionsParsed = {
                // [#7643] The bare string IS the ADR-0061 Tier-1 contract
                // ("the client sends only the query text; the server
                // resolves which fields to search from object metadata"),
                // and `search` is a declared `find` option
                // (`EngineQueryOptionsSchema`, `ENGINE_FIND_OPTION_KEYS`) —
                // so this is the engine's published door, not a private one.
                // `searchFields` only when the caller's queryable set is
                // narrower than the declared one (see above): that key only
                // ever NARROWS the resolved set (ADR-0061), and otherwise
                // the palette wants the object's full default reach.
                search: q,
                ...(narrowed ? { searchFields: searchableFields } : {}),
                limit: perObject,
                ...(sortByRecency ? { orderBy: [{ field: 'updated_at', order: 'desc' }] } : {}),
            };
            if (request.context !== undefined) opts.context = request.context;

            const rows = await this.engine.find(obj.name, opts);
            // The rows this sweep will turn into hits — so a target read
            // never covers a row the `overallLimit` cut drops.
            const hitRows = (rows || []).slice(0, Math.max(0, overallLimit - hits.length));
            let referenceTitles: Map<string, string> | undefined;
            if (titleTarget && typeof titlePointer === 'string') {
                const ids = new Set<string>();
                for (const row of hitRows) {
                    const v = row?.[titlePointer];
                    for (const id of Array.isArray(v) ? v : [v]) {
                        if (id != null && typeof id !== 'object' && String(id).trim()) ids.add(String(id));
                    }
                }
                if (ids.size > 0) {
                    const read = await readReferenceTitles(this.engine, titleTarget, [...ids], request.context, canReadObject);
                    // [#35308] A pointer declaring `referenceNameVisible`
                    // titles the ids the searcher was refused by the name the
                    // engine serves such a reader on `$expand` (see
                    // `readRefusedReferenceNames`); every other id keeps the
                    // answer above.
                    if (namesRefusedTargets) {
                        const untitled = new Set([...ids].filter((id) => !read.has(id)));
                        if (untitled.size > 0) {
                            const named = await readRefusedReferenceNames(
                                this.engine, obj.name, hitRows, titlePointer, titleTarget, untitled, request.context,
                            );
                            for (const [id, name] of named) read.set(id, name);
                        }
                    }
                    if (read.size > 0) referenceTitles = read;
                }
            }
            const recipientTitles = recipientKindField && typeof titlePointer === 'string'
                ? await readRecipientTitles(this.engine, hitRows, titlePointer, recipientKindField, request.context, canReadObject)
                : undefined;
            for (const row of hitRows) {
                const directory = recipientTitles && recipientKindField ? recipientDirectoryOf(row, recipientKindField) : undefined;
                const title = renderTitle(row, referenceTitles ?? (directory ? recipientTitles?.get(directory) : undefined));
                // Build snippet from the searchable field that holds the most
                // of the typed words (`bestExcerpt`), read only from the
                // fields this caller may search. [#7643] `undefined` is a
                // CORRECT answer here, not a miss: a companion (pinyin) hit
                // matches the normalized `__search` blob, so no source column
                // literally contains `hnkj` — the row is a real hit with
                // nothing to excerpt.
                // The companion is never a snippet source itself; it is
                // stripped from rows on the way out (#7642) and its content
                // is machine-normalized text no user typed.
                const snippet = bestExcerpt(searchableFields.map((f) => row[f]), allTerms);
                hits.push({
                    object: obj.name,
                    id: row.id,
                    title,
                    snippet,
                    record: row,
                });
            }
        } catch (error) {
            // [#8896] Discriminate by error TYPE. The bare `catch { continue }`
            // this replaces skipped the object on ANY failure while the
            // response below kept reporting `totalObjects`, `totalHits` and
            // `truncated` as though the sweep had been complete — so a
            // caller was handed a partial scan labelled as a whole one, and
            // "not found" was invented for objects that were never read
            // (ADR-0110 D3).
            //
            // Benign: the object is REGISTERED but its table was never
            // provisioned (schema sync not run yet). It can hold no rows, so
            // contributing no hits IS the truth and skipping it is correct —
            // and this case is routine, since the registry lists every
            // declared object whether or not a given deployment provisioned
            // it. Asked through the shared `isMissingTableError` predicate
            // (`@objectstack/metadata/errors`, #4825), never a hand-rolled
            // code test.
            //
            // Everything else propagates: a connection drop, a timeout, a
            // query error or a refused datasource all mean the object's rows
            // may well match and simply were not seen.
            //
            // A permission denial is NOT swallowed here either. The REST
            // door (`enforceAuth`) checks authentication only; the read
            // admission is asked BEFORE this `try`, via the security
            // service's `canReadObject` and `getQueryableFields` (see
            // above), so an object the caller may not read never reaches
            // `find`, and one it may read is searched only on fields it may
            // query. A denial that still arrives here is a verdict those
            // answers did not foresee — a permission subsystem that could
            // not resolve, a delegator that does not exist, a security
            // service without those methods — and the ruling for this
            // family applies to it: a read that could not run must not be
            // answered "there are no matches here". Row-level security
            // narrows `find`'s result set rather than throwing.
            //
            // No new response field and no new error code — the caller
            // receives the read's own failure, envelope intact.
            if (isMissingTableError(error, obj.name)) continue;
            throw error;
        }
    }

    // ── [#13216] Published-page sweep — the palette's page hits ─────────
    //
    // A custom page created and published at runtime renders perfectly and
    // was absent from this door only (#13100 measured it): `searchAll`
    // swept object RECORDS and nothing else, so the artifact an agent just
    // grew into a running app could be reached by direct URL alone.
    //
    // ## The swept set IS the served set — zero new authorization surface
    //
    // Pages are read through {@link getMetaItems} — the SAME verb the REST
    // `GET /meta/page` list door serves — never through a parallel read of
    // the registry or the store. That single decision carries the whole
    // authorization story (the 2026-08-29 ruling's basis, as direction 1
    // established it):
    //
    //  - PUBLISHED only: `getMetaItems` reads `state: 'active'` overlay
    //    rows plus code-registered pages; drafts surface only under
    //    `previewDrafts`, which this sweep never passes.
    //  - Scope: the environment's pages, as every `/meta` read door
    //    answers (ADR-0131 D6: no metadata read is organization-scoped).
    //  - Disabled-package and conversion handling ride along for free —
    //    whatever `getMetaItems` withholds, this sweep never saw.
    //
    // So a page hit surfaces to a caller exactly what `GET /meta/page`
    // already answers that caller — name, label, description — never
    // more, and search is not a second read door. ⚠️ A page has NO audience
    // gate of its own. `page.assignedProfiles` read as one and enforced
    // nothing — no backend consumer on the read door, and none at page
    // render either (measured in objectui: every hit there was a
    // declaration) — so it was removed under ADR-0090 D2 / ADR-0049. The
    // delegation posture this sweep rests on is unaffected: what protects
    // a page is the permission sets on the DATA it shows, and a second
    // enforcement point here would still be a NEW authorization surface,
    // the very thing the ruling's basis excludes.
    //
    // ## Matching and shape
    //
    //  - AND of terms, OR of fields (`name`, every locale value of
    //    `label` / `description`), case-folded — the same term semantics
    //    the engine expansion applies to records, restated here because
    //    metadata is not engine rows and there is no expansion to
    //    delegate to.
    //  - Capped at `perObject`: the page store is swept as one more
    //    container, not competing with records for `limit`.
    //  - SCOPED sweeps skip pages entirely: `?objects=lead` asks for
    //    records of `lead`, and answering pages there would widen a
    //    request the caller deliberately narrowed.
    //  - A failed page read PROPAGATES (#8896's rule one seam over):
    //    `getMetaItems` already discriminates the benign
    //    store-unprovisioned case and raises everything else as a 503, so
    //    this sweep adds no `catch` — a partial scan must not wear a
    //    whole one's answer.
    const pageHits: Array<{ kind: 'page'; name: string; title: string; snippet?: string; pageType?: string }> = [];
    if (!objectsFilter) {
        const served = await this.getMetaItems({ type: 'page' });
        const pageItems: unknown[] = Array.isArray(served) ? served : served.items;
        const localeTexts = (v: unknown): string[] => {
            if (typeof v === 'string') return v ? [v] : [];
            if (v && typeof v === 'object') {
                return Object.values(v).filter((s): s is string => typeof s === 'string' && s !== '');
            }
            return [];
        };
        for (const rawItem of pageItems) {
            if (pageHits.length >= perObject) break;
            const page = rawItem as { name?: unknown; label?: unknown; description?: unknown; type?: unknown } | null;
            if (!page || typeof page.name !== 'string' || !page.name) continue;
            const descTexts = localeTexts(page.description);
            const texts = [page.name.toLowerCase(), ...localeTexts(page.label).map(t => t.toLowerCase()), ...descTexts.map(t => t.toLowerCase())];
            const matched = allTerms.every((t) => {
                const lt = t.toLowerCase();
                return texts.some((x) => x.includes(lt));
            });
            if (!matched) continue;
            // Excerpt from the DESCRIPTION only: a name/label match is
            // already fully visible in the title, so absence is a correct
            // answer there (#7643's rule, restated for metadata). Which
            // locale's description is chosen as a record's field is.
            const snippet = bestExcerpt(descTexts, allTerms);
            // Title through the SHARED label resolution (#6765) — the
            // default-locale chain (`en` → any available) rather than a
            // fourth hand-rolled spelling; this route carries no locale.
            const title = resolveI18nLabel(page.label as I18nLabel | undefined, undefined) || page.name;
            pageHits.push({
                kind: 'page',
                name: page.name,
                title,
                ...(snippet !== undefined ? { snippet } : {}),
                ...(typeof page.type === 'string' && page.type ? { pageType: page.type } : {}),
            });
        }
    }

    return {
        query: q,
        hits,
        pages: pageHits,
        totalObjects: objectsScanned,
        totalHits: hits.length,
        truncated: hits.length >= overallLimit,
    };
}
