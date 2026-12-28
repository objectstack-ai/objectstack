// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { resolveReadableParentIds, withoutOperationPrivateKeys } from '@objectstack/core';
import type { RegisteredErrorCode, StandardErrorCode } from '@objectstack/spec/api';
import type {
  EngineSchemaRegistryView,
  IDataEngine,
  IObjectQLEngine,
  ISecurityService,
  ISharingService,
} from '@objectstack/spec/contracts';
import { ReadableIds } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { renderOperationMessage, type ValidationMessageTranslator } from '@objectstack/spec/system';
import { validationFailure } from '@objectstack/types';

import {
  createRefusedAttachTombstoner,
  type AttachmentLifecycleEngine,
  type AttachmentLifecycleLogger,
  type AttachmentReadMiddlewareCtx,
} from './attachment-lifecycle.js';
import { findReferenceableFile, unreadableFileMessage, type FileReferenceReadAuthorizer } from './referenceable-file.js';

/**
 * sys_attachment access enforcement (#2755, ADR-0049 enforce-or-remove).
 *
 * `sys_attachment` rows are written through the generic data path, and the
 * object grant scopes no rows: every member holds read and create on the
 * object through the storage service's own baseline set (contributed beside
 * these gates, `attachment-member-grant.ts`), and an app may grant more —
 * without these hooks any member could attach files to records they cannot
 * see, and a holder of edit or delete could rewrite or delete any other
 * user's attachments. Salesforce semantics (ContentDocumentLink): an
 * attachment's access is derived from its PARENT record.
 *
 *  - beforeInsert: the caller must be able to EDIT the parent record (see
 *    "Parent EDIT" below; Salesforce parity, #2970 item 3 — v1 asked read
 *    visibility, which is now only the degraded mode). Fail-closed 403
 *    `ATTACHMENT_PARENT_ACCESS`. `uploaded_by` is server-stamped from the
 *    session — a client-supplied value never wins, and a create whose
 *    session names no user is refused (403 `RECORD_NOT_ACCESSIBLE`). On
 *    update the column is read-only: a row's uploader is read-only after
 *    creation, like a comment's author. A refusal also hands the
 *    refused `file_id` to the lifecycle, which tombstones the caller's own
 *    never-attached upload (#22466, `createRefusedAttachTombstoner`).
 *  - beforeUpdate (commit da891e0ef): the caller must be the uploader OR hold edit on
 *    the parent record — the delete rule, applied to the verb that could
 *    otherwise rewrite the other two gates away: an ungated update let any
 *    member re-point `parent_id` at a record they cannot see, or rewrite
 *    `uploaded_by` and walk through the delete gate's uploader shortcut.
 *    Fail-closed 403, standard catalog code `RECORD_NOT_ACCESSIBLE` (see
 *    {@link UPDATE_DENY_CODE}). A re-point of `parent_object`/`parent_id`
 *    must additionally satisfy the attach rule on the NEW parent (403
 *    `ATTACHMENT_PARENT_ACCESS`), and an unscoped multi-update is refused
 *    outright — mirroring the delete verb below, through the same
 *    `dispatchUnscopedMultiWrite` declaration (#9974 made it valid on both
 *    write verbs). This is the rule the derived sys_comment kit
 *    (`comment-access-hooks.ts`) has carried on update since #4630; the
 *    source kit was missing the limb its derivative copied.
 *  - Both write verbs refuse a caller who cannot READ the parent with the
 *    platform's not-visible refusal instead of the named one (#21755) — see
 *    {@link refuseNotVisible}. The named refusals below are what a caller who
 *    can read the parent, but may not edit it, receives.
 *  - Both write verbs: the `file_id` a row names must be a file the caller
 *    may open — on insert, and on an update that changes it. See "The file
 *    an attachment names" below ({@link installAttachmentFileReferenceGate}).
 *  - beforeDelete: the caller must be the uploader OR hold edit on the
 *    parent record (see "Parent EDIT" below). Fail-closed 403
 *    `ATTACHMENT_DELETE_DENIED`; a
 *    multi-delete requires EVERY matched row to pass, and one carrying
 *    NEITHER an id NOR a `where` is refused outright (#4757) — the engine
 *    would hand `deleteMany` an AST over the whole table, and a gate that
 *    resolved no rows for it would be authorizing exactly that. The refusal
 *    reaches this handler through the `dispatchUnscopedMultiWrite`
 *    whole-operation dispatch its registration declares (#9719) — the
 *    per-row dispatch alone can never deliver the shape it refuses.
 *    The uploader limb is also served without the object's delete grant, by
 *    the removal door (`attachment-removal-routes.ts`, maintainer ruling
 *    6879388034): it reads the row as the caller, admits it only when
 *    `uploaded_by` names the caller, and removes it under a system context
 *    attributed to the caller, which this gate does not judge again. The
 *    parent-editor limb has no such door.
 *
 * ## Parent EDIT — one question, four limbs
 *
 * The attach rule, the row rule's parent-editor limb (update and delete) and
 * the attach rule on a re-point all ask ONE question — may the caller edit the
 * parent record? — answered by ONE composition ({@link mayEditAttachmentParent}),
 * so the four cannot drift. Its answer is the one a by-id UPDATE of the parent
 * record, by the same caller, gets:
 *
 *  - [#24646] The security service's judgement of that update decides it
 *    alone: `ISecurityService.explain`'s record-grained verdict for `update` on
 *    the parent, which admits only when `allowed` and `record.visible` are both
 *    `true` — a decision that carries no record verdict did not judge the
 *    record, and refuses. That verdict is the write path's own composition: the
 *    parent object's grant, its row-level security, its record sharing at the
 *    caller's real write DEPTH, the deferral to an app-authored row-level write
 *    policy, the master of a `controlled_by_parent` parent (ADR-0055), and both
 *    legs of an on-behalf-of write (ADR-0090 D10). So a caller who can update
 *    the parent record by id can also attach files to it; a caller who cannot,
 *    still cannot. A rejection — a datasource fault, a context the write path
 *    refuses — propagates unchanged, so an outage keeps its `503`.
 *  - The gate keeps no copy of that judgement. Until #24646 it also asked
 *    record sharing at owner-only depth and then the master-detail check, ahead
 *    of the judgement: a narrower duplicate that refused a caller with `unit`,
 *    `unit_and_below` or `org` write depth on the parent, whom the CRUD path
 *    admits. The ruling that kept it (#7144) is superseded for these gates.
 *  - No sharing service: caller-scoped parent READ visibility is asked first
 *    (the degraded mode), then the judgement above.
 *  - A security service that serves no `explain`, or none at all, judges no
 *    by-id update here. There the gate keeps the composition it had before it
 *    could ask one ({@link sharingAndMasterAdmit}): plugin-sharing's TRI-STATE
 *    `checkEdit`, where `allow` admits and `deny` refuses, and an `abstain`
 *    asks the master-detail check, `ISecurityService.checkControlledByParentWrite`,
 *    whose `allow` and `not_applicable` alone admit (absent, the abstention
 *    admits, as the parent's own update meets no master check there either);
 *    with no sharing service, the degraded read alone. ⛔ Dropping those steps
 *    on such a kernel would admit every caller, so they stay there. The same
 *    feature-detection `FileAttachmentService.assertMayAttach` applies to its
 *    own `explain` question.
 *
 * ⛔ On that path the gate reads `checkEdit`, never `canEdit`: `canEdit` is its
 * two-state projection, folding `abstain` into `true`, and an attach gate that
 * took that fold as permission let any member holding the `sys_attachment`
 * create or delete bit write files onto every master-detail child record of
 * the org — including records whose own update refuses them.
 *
 * ## The file an attachment names
 *
 * An attachment is how an `attachments`-scope file becomes readable: the
 * download door admits a caller through any parent record the file is
 * attached to. So linking a file to a record hands its bytes to that record's
 * readers, and the gate asks of every insert, and of every update that changes
 * `file_id`, the question a file-class field asks before it claims a file:
 * may this caller open the file it names? One predicate,
 * `findReferenceableFile` (`referenceable-file.ts`), bound by the storage
 * plugin to the download door's own verdict — so the uploader of a file, and a
 * caller who can already open it through another record, attach it as before.
 * A file the caller may not open, and an id that names no file the acting
 * organization reaches, get one answer: the file-field door's `400
 * VALIDATION_FAILED`, one ADR-0114 `invalid_value` entry for `file_id`, naming
 * nothing about the file. Installed by {@link installAttachmentFileReferenceGate}
 * right after the gates above, so it runs after them on each verb and a caller
 * the parent or row rule refuses keeps that refusal. A kernel that composes no
 * download gate serves every file, and so every file may be referenced there.
 *
 * System-context operations (engine self-writes, seeds, lifecycle sweeps)
 * bypass all three gates, as do context-less programmatic calls on bare
 * kernels (no principal to authorize — REST always carries a context).
 *
 * These run alongside plugin-audit's `enforceFilesCapability` (the
 * enable.files opt-in gate); both are fail-closed 403s, so their relative
 * order is not load-bearing.
 */

/**
 * The one member of plugin-sharing's contract this gate consults — the
 * TRI-STATE edit verdict, because the gate must tell "sharing permits this"
 * from "sharing does not enforce here" (see "Parent EDIT" above). Asked only
 * where the security service judges no by-id update; its presence alone also
 * decides whether the degraded read is asked. A `Pick` of the real
 * `ISharingService`, not a hand-written shape.
 */
export type AttachmentSharingLike = Pick<ISharingService, 'checkEdit'>;

/**
 * The two members of the security service's contract this gate consults:
 * `explain`, whose record-grained `update` verdict is the parent's own by-id
 * update judgement and decides the question wherever it is served (see "Parent
 * EDIT" above), and the ADR-0055 master-detail write check, asked only where
 * no `explain` is served (OPTIONAL on the contract, so the gate handles its
 * absence by construction). `explain` is feature-detected like every member
 * here, so it is optional on this view of the contract.
 */
export type AttachmentSecurityLike = Pick<ISecurityService, 'checkControlledByParentWrite'> &
  Partial<Pick<ISecurityService, 'explain'>>;

/** A security service known to serve `explain` — the one the parent's by-id update judgement is asked of. */
type ExplainingSecurity = AttachmentSecurityLike & Pick<ISecurityService, 'explain'>;

const PACKAGE_ID = 'com.objectstack.service.storage';
const SYSTEM_CTX = { isSystem: true } as const;
/** Bound on join rows authorized per multi-update/-delete; mirrors the
 * lifecycle hooks' resolve bound. Larger multi-writes fail closed. */
const MULTI_WRITE_AUTH_LIMIT = 1_000;

/**
 * The wire code the UPDATE gate emits. Deliberately the STANDARD catalog
 * member (`StandardErrorCode`, "Sharing rule restriction") rather than an
 * `ATTACHMENT_UPDATE_DENIED` sibling of the insert/delete codes: ADR-0112
 * says a generic permission condition takes the catalog, and since #8211 the
 * error-code ledger's admission gate mechanically REFUSES a new extension
 * code that shadows a standard member. `ATTACHMENT_PARENT_ACCESS` /
 * `ATTACHMENT_DELETE_DENIED` predate that rule (grandfathered, wire values
 * unchanged — consolidating either is a deliberate wire change with its own
 * card per the #8211 adjudication), so the delete gate keeps its code and
 * the new verb takes the vocabulary the rule asks for — exactly what the
 * derived comment kit did (`DENY_CODE` in `comment-access-hooks.ts`). REST
 * already maps this code 403 + object-preserving (`error-response.ts`).
 */
const UPDATE_DENY_CODE = 'RECORD_NOT_ACCESSIBLE';

/**
 * The wire code a non-system create whose session names no user is refused
 * with. The same standard catalog member, for the same reason as
 * {@link UPDATE_DENY_CODE}: it is the code the comment kit answers its own
 * no-user refusals with (`DENY_CODE` in `comment-access-hooks.ts`), and the
 * ledger refuses a new extension code that shadows a standard member.
 */
const NO_UPLOADER_DENY_CODE = 'RECORD_NOT_ACCESSIBLE';

function forbid(code: string, message: string, object?: string): never {
  const err: any = new Error(message);
  err.code = code;
  err.status = 403;
  if (object) err.object = object;
  throw err;
}

/** `409`: `file_id` of an attachment that has versions is written by the new-version door alone. */
function refuseVersionedFileWrite(row: Record<string, unknown>): never {
  const code: RegisteredErrorCode = 'ATTACHMENT_HAS_VERSIONS';
  throw Object.assign(
    new Error(
      `Attachment ${row.id} has versions, so its file_id cannot be written directly. Upload the file as a new version: ` +
        `complete its upload (POST /api/v1/storage/upload/complete) with newVersionOf: { attachmentId: '${row.id}' }.`,
    ),
    { code, status: 409, object: 'sys_attachment' },
  );
}

/**
 * The code of the platform's not-visible refusal: the one plugin-security's
 * by-id write pre-image check throws when the caller's own read visibility
 * does not reach the target row (`PermissionDeniedError`, 403).
 *
 * [#21771] No longer the pre-image check's answer for a row the caller cannot
 * read: under the write doors' ruling A that check asks the caller's read
 * visibility for every principal, and answers the by-id update or delete the
 * caller addressed with what a nonexistent id answers, before this gate runs.
 * This refusal stays the gate's own, for a write the gate answers first.
 */
const NOT_VISIBLE_CODE: StandardErrorCode = 'PERMISSION_DENIED';
const NOT_VISIBLE_STATUS = 403;

/**
 * [#21755] Refuse a write on an attachment whose parent the caller cannot
 * READ — with the platform's not-visible refusal, never the gate's named one.
 *
 * The named refusals ({@link forbid} with `ATTACHMENT_DELETE_DENIED` /
 * {@link UPDATE_DENY_CODE}) name the parent record (`object/id`) in the
 * message and its object on the envelope. That is honest to a caller who can
 * read the parent and may not edit it; to a caller who cannot read it, it is a
 * disclosure across the read boundary — the read door answers that same caller
 * "not found" for the attachment, because an attachment's visibility IS its
 * parent's ({@link installAttachmentReadVisibility}). The by-id write pre-image
 * check already refuses such a write before this gate runs for every principal
 * its row filter binds; this is the same answer for the principals it does not
 * bind, so the gate never becomes the door that names what the read door hides.
 *
 * The same answer, not a lookalike: the sentence is rendered by the shared
 * Operation Message Catalog under the pre-image check's own key
 * (`record_access_denied`, which names nothing), through the same
 * locale/override ladder, and the envelope carries the pre-image check's code
 * and status. Nothing about the parent rides on it — no `object` (the doors
 * fill the ROUTE's object, exactly as for the pre-image check), no `details`,
 * no `developerMessage`. The operator's half is logged by the caller instead.
 *
 * Who may write does not change: this replaces the refusal a caller was
 * already getting, on exactly the rows that were already refused.
 */
function refuseNotVisible(
  callerCtx: ExecutionContext,
  messageTranslator: (() => ValidationMessageTranslator | undefined) | undefined,
): never {
  let translate: ValidationMessageTranslator | undefined;
  try {
    translate = messageTranslator?.();
  } catch {
    // i18n is optional and late-bound; the built-in catalog still renders the
    // caller's locale without it.
    translate = undefined;
  }
  const locale = typeof callerCtx?.locale === 'string' ? callerCtx.locale : undefined;
  const err: any = new Error(renderOperationMessage({ messageKey: 'record_access_denied' }, { locale, translate }));
  err.name = 'PermissionDeniedError';
  err.code = NOT_VISIBLE_CODE;
  err.status = NOT_VISIBLE_STATUS;
  err.statusCode = NOT_VISIBLE_STATUS;
  throw err;
}

/**
 * The parent an attachment row names, or `null` when it names none a caller
 * could read — the ONE rule both the read-visibility middleware (which skips
 * such rows, so nobody reads them) and the write gate's not-visible check use.
 * `sys_attachment` itself is never a valid files-enabled target, and probing
 * it would re-enter this module's own middleware.
 */
function attachmentParentOf(row: Record<string, unknown>): { object: string; id: string } | null {
  const po = row.parent_object;
  const pid = row.parent_id;
  if (typeof po !== 'string' || !po || po === 'sys_attachment') return null;
  if (pid === undefined || pid === null || pid === '') return null;
  return { object: po, id: String(pid) };
}


function asIdList(id: unknown): Array<string | number> | null {
  if (typeof id === 'string' || typeof id === 'number') return [id];
  if (id && typeof id === 'object' && Array.isArray((id as any).$in)) {
    return (id as any).$in.filter((v: unknown) => typeof v === 'string' || typeof v === 'number');
  }
  return null;
}

/**
 * Why this module strips the operation-private keys before forwarding an
 * envelope — the LOCAL half of the argument.
 *
 * plugin-security's middleware stamps `__`-prefixed keys onto the operation
 * context resolved for the object of the CURRENT operation, which here is
 * `sys_attachment`. Every gate in this module asks about the PARENT record's
 * object, never about `sys_attachment`, so carrying any of them across is one
 * object's widening applied to another object's question. [#25692] The
 * file-reference lifecycle reads a record write's caller through the same
 * {@link callerContext}, for the same reason: it asks about a FILE's owning
 * record, never about the object being written.
 *
 * [#7145] The general rule — which keys those are, why they are dropped by
 * PREFIX rather than by a name list, and why the copy is load-bearing in both
 * directions — is `withoutOperationPrivateKeys` in `@objectstack/core`. It was
 * hand-copied into this file, `plugin-audit`'s comment kit and `plugin-reports`
 * before #7284 gave it one owner; ⛔ import it, never re-derive it locally
 * (`operation-private-keys.pin.test.ts` catches the fourth copy).
 */

/** The caller's ExecutionContext rides on the operation options — the
 * session snapshot lacks `permissions`, which sharing bypasses need.
 *
 * [#7145] Forwarded as the full envelope, which is what `ISharingService`
 * declares for every parameter this value is handed to and what the full-envelope
 * ruling requires of every caller: they "MUST NOT rebuild a subset of it"
 * (commit aa4b90d9a). The five-field projection this replaced (`userId` / `tenantId` /
 * `positions` / `permissions` / `isSystem`) was doing two jobs at once, and
 * only one of them was correct — same defect, same kit, one package over from
 * `comment-access-hooks.ts` (#7141 / PR #7143), which this mirrors:
 *
 *  - dropping the middleware-private keys — CORRECT, and preserved above by
 *    {@link withoutOperationPrivateKeys}: `return exec;` would hand
 *    `sys_attachment`'s access depth to the parent object's owner-match;
 *  - dropping the PRINCIPAL fields — the defect. Two of them decide the
 *    verdict the gate then trusts:
 *    * `onBehalfOf` — `ISecurityService.hasWriteBypass`, the `modifyAllRecords`
 *      probe `SharingService.canEdit` consults last, is documented to fail
 *      CLOSED on a delegated context and implements that by reading exactly
 *      `context?.onBehalfOf?.userId` (`security-plugin.ts`). Stripped, that
 *      guard could never fire here, and a `/mcp` OAuth agent principal (which
 *      `resolve-execution-context.ts` builds WITH the delegation link) reached
 *      the bypass probe looking like an ordinary direct call.
 *    * `principalKind` — `resolvePermissionSetsForContext` keys the ADR-0090
 *      D10 rule "an agent's grants are EXACTLY its scope-derived ceiling" on
 *      `principalKind === 'agent'`; stripped, the additive human baseline was
 *      appended to an agent's ceiling on this path, so the sets the bypass
 *      probe evaluated were a SUPERSET of what the user consented to. The
 *      same key carries an AI service account (ADR-0151 D3: `principalKind:
 *      'agent'`, no `onBehalfOf`), whose grants are its own assignments under
 *      the agent ceiling, with no member baseline: stripped, it would read as
 *      a person and gain the baseline and lose the ceiling clamp.
 *
 *    `systemPermissions`, `accessible_org_ids`, `posture`, `audience` and
 *    `rlsMembership` were dropped by the same projection; they are forwarded
 *    now for the same reason — the envelope is the contract's unit.
 *
 * Note what deliberately did NOT change: no access DEPTH is synthesised for the
 * parent object, and none is carried across from `sys_attachment`. [#24646] The
 * parent's own depth is the security service's to resolve, and it does: the
 * by-id update judgement this gate asks resolves it together with the parent
 * object's grant. Where that judgement is not served, record sharing is asked
 * with no depth, so its owner-match stays at its narrowest (`own`) — the safe
 * direction. */
export function callerContext(ctx: any): ExecutionContext {
  const exec = ctx?.input?.options?.context;
  if (exec && typeof exec === 'object') {
    return withoutOperationPrivateKeys(exec as Record<string, unknown>);
  }
  const s = ctx?.session ?? {};
  // [#9691] `s.organizationId`, NOT `s.tenantId`. The hook session's org key is
  // `organizationId` (engine `buildSession`; `HookContextSchema` STRIPS a
  // `tenantId` key outright, pinned in `packages/spec/src/data/hook.test.ts`),
  // so the removed alias read here answered `undefined` on every call and this
  // fallback handed `ISharingService.canEdit` an envelope with no org at all.
  // The target field keeps its `tenantId` spelling: that is `ExecutionContext`'s
  // driver-layer name for the same value, a separate axis #3290 deliberately
  // left alone. The comment kit's `callerContext` already read the blessed name
  // (`s.tenantId ?? s.organizationId`), so this is the #7145 parity that kit's
  // card asked for, completed.
  return { userId: s.userId, tenantId: s.organizationId, positions: s.positions };
}

/** What {@link mayEditAttachmentParent} composes over, each resolved per call. */
export interface AttachmentParentVerdictDeps {
  getSharing: () => AttachmentSharingLike | null | undefined;
  getSecurity?: () => AttachmentSecurityLike | null | undefined;
  logger: Pick<AttachmentLifecycleLogger, 'debug'>;
}

/**
 * May the caller EDIT the parent record `(object, recordId)`? The one
 * question the attach rule, the row rule's parent-editor limb and the
 * re-point's attach rule all ask — see "Parent EDIT" in the module header for
 * the composition and why each outcome lands where it does. Exported so the
 * caller-scoped attach check (`FileAttachmentService.assertMayAttach`) asks the SAME
 * question before a producer spends work on a file it could not attach.
 *
 * `recordId` is the value the limb holds (the degraded read probe keeps the
 * shape each limb always queried with); the sharing and security services
 * are handed its string form, as `canEdit` always was. `readParent` is the
 * degraded mode's caller-scoped read of the parent.
 *
 * [#24646] Where the security service serves `explain`, the parent's own by-id
 * update judgement ({@link parentUpdateAdmits}) decides alone — after the
 * degraded read, on a kernel with no sharing service. Where it serves none,
 * the composition the gate had before it could ask that judgement decides
 * ({@link sharingAndMasterAdmit}).
 */
export async function mayEditAttachmentParent(
  deps: AttachmentParentVerdictDeps,
  object: string,
  recordId: unknown,
  callerCtx: ExecutionContext,
  limb: string,
  readParent: () => Promise<unknown>,
): Promise<boolean> {
  let security: AttachmentSecurityLike | null | undefined;
  try {
    security = deps.getSecurity?.();
  } catch {
    security = undefined;
  }
  if (!security || typeof security.explain !== 'function') {
    deps.logger.debug?.(
      `[storage] attachment access: the security service judges no by-id update of ${object} here — ${limb} decided ` +
        'by record sharing and the master-detail check',
    );
    return sharingAndMasterAdmit(deps, object, recordId, callerCtx, limb, readParent);
  }
  const sharing = deps.getSharing();
  if ((!sharing || typeof sharing.checkEdit !== 'function') && !(await degradedParentRead(deps, limb, readParent))) {
    return false;
  }
  return parentUpdateAdmits(security as ExplainingSecurity, deps, object, recordId, callerCtx, limb);
}

/**
 * [#24549, #24646] The parent's own by-id update judgement: the security
 * service's record-grained `explain` verdict for `update` on `(object,
 * recordId)`, which admits only when `allowed` and `record.visible` are both
 * `true` — a decision that carries no record verdict did not judge the record,
 * and refuses. See "Parent EDIT" in the module header. A rejection propagates
 * unchanged.
 */
async function parentUpdateAdmits(
  security: ExplainingSecurity,
  deps: AttachmentParentVerdictDeps,
  object: string,
  recordId: unknown,
  callerCtx: ExecutionContext,
  limb: string,
): Promise<boolean> {
  const decision = await security.explain({ object, operation: 'update', recordId: String(recordId) }, callerCtx);
  if (decision?.allowed === true && decision.record?.visible === true) return true;
  deps.logger.debug?.(
    `[storage] attachment access: ${limb} refused — a by-id update of ${object}/${String(recordId)} is refused to this caller`,
  );
  return false;
}

/** The degraded mode (no sharing service): caller-scoped parent READ visibility, a throw reading as "no". */
async function degradedParentRead(
  deps: AttachmentParentVerdictDeps,
  limb: string,
  readParent: () => Promise<unknown>,
): Promise<boolean> {
  deps.logger.debug?.(`[storage] attachment access: sharing service absent — ${limb} gated on parent read visibility`);
  try {
    return !!(await readParent());
  } catch {
    return false;
  }
}

/**
 * The composition {@link mayEditAttachmentParent} keeps where the security
 * service judges no by-id update: record sharing (or the degraded read), then
 * the master check.
 */
async function sharingAndMasterAdmit(
  deps: AttachmentParentVerdictDeps,
  object: string,
  recordId: unknown,
  callerCtx: ExecutionContext,
  limb: string,
  readParent: () => Promise<unknown>,
): Promise<boolean> {
  const { getSharing, getSecurity, logger } = deps;
  const sharing = getSharing();
  if (!sharing || typeof sharing.checkEdit !== 'function') {
    // Degraded mode (no sharing service): caller-scoped parent READ
    // visibility — still strictly tighter than no gate.
    return degradedParentRead(deps, limb, readParent);
  }
  const verdict = await sharing.checkEdit(object, String(recordId), callerCtx);
  if (verdict === 'allow') return true;
  // `deny`, and anything that is not one of the three verdicts, refuses.
  if (verdict !== 'abstain') return false;

  // Record sharing does not enforce on this parent. Whether that is
  // permission is the master-detail check's question (ADR-0055): it answers
  // `not_applicable` for a parent that derives nothing from a master.
  let security: AttachmentSecurityLike | null | undefined;
  try {
    security = getSecurity?.();
  } catch {
    security = undefined;
  }
  if (!security || typeof security.checkControlledByParentWrite !== 'function') {
    // No master-detail check is composed in this kernel, and the parent's own
    // update meets none either. ⛔ Not "the master was judged editable" —
    // nothing measured it.
    logger.debug?.(
      `[storage] attachment access: record sharing abstains on ${object} and the security service composes no ` +
        `master-detail write check — ${limb} admitted on the abstention, as the parent's own update would be`,
    );
    return true;
  }
  // A rejection (a datasource fault, a context the write path refuses) is a
  // refusal of the request, and propagates as it is.
  const answer = await security.checkControlledByParentWrite(object, String(recordId), callerCtx);
  return answer.outcome === 'allow' || answer.outcome === 'not_applicable';
}

/**
 * Install the write-side gates on `sys_attachment` (insert / update / delete).
 *
 * `messageTranslator` resolves the deployment's i18n lookup for the
 * not-visible refusal's sentence ({@link refuseNotVisible}) — lazily, per
 * refusal, because the i18n service is contributed by another plugin that may
 * start after this one. Absent, the built-in catalog still renders the
 * caller's locale.
 *
 * `getSecurity` resolves the security service, lazily for the same reason, for
 * its judgement of a by-id update of the parent (`explain`), which decides the
 * parent-edit question wherever it is served (see "Parent EDIT" in the module
 * header). Serving none, the service's ADR-0055 master-detail write check is
 * asked on a record-sharing abstention instead; absent too, a
 * `controlled_by_parent` parent meets no master check here, exactly as its own
 * update meets none.

 */
export function installAttachmentAccessHooks(
  engine: AttachmentLifecycleEngine,
  getSharing: () => AttachmentSharingLike | null | undefined,
  logger: AttachmentLifecycleLogger,
  messageTranslator?: () => ValidationMessageTranslator | undefined,
  getSecurity?: () => AttachmentSecurityLike | null | undefined,
): void {
  /**
   * [#22466] What a refused attach does about its file. Created HERE, at
   * installation — outside every engine operation — because the tombstone it
   * schedules runs in a snapshot of this context: outside the refused write's
   * unit of work, so a caller's transaction rolling back cannot take the
   * tombstone with it. See {@link createRefusedAttachTombstoner}.
   */
  const tombstoneRefusedAttach = createRefusedAttachTombstoner(engine, logger);

  /**
   * May the caller EDIT the parent record `(object, recordId)`? The one
   * question the attach rule, the row rule's parent-editor limb and the
   * re-point's attach rule all ask — see "Parent EDIT" in the module header for
   * the composition and why each outcome lands where it does.
   *
   * `recordId` is the value the limb holds (the degraded read probe keeps the
   * shape each limb always queried with); the sharing and security services
   * are handed its string form, as `canEdit` always was.
   */
  const mayEditParent = (
    ctx: any,
    object: string,
    recordId: unknown,
    callerCtx: ExecutionContext,
    limb: string,
  ): Promise<boolean> =>
    mayEditAttachmentParent({ getSharing, getSecurity, logger }, object, recordId, callerCtx, limb, () =>
      ctx.api.object(object).findOne({ where: { id: recordId } }),
    );

  /** Resolve every sys_attachment row a write matches, under SYSTEM context
   * — the caller may legitimately be unable to READ rows they are allowed to
   * touch (and the read-visibility middleware below must not narrow the
   * authorization input). Fails closed on an unscoped multi-write and on an
   * over-large match set. One resolver for BOTH write verbs — the shape of
   * `resolveTargetRows` in the derived sys_comment kit — so the two gates
   * cannot drift apart on what "the matched rows" means. */
  const resolveTargetRows = async (
    ctx: any,
    verb: 'update' | 'delete',
    denyCode: string,
  ): Promise<Array<Record<string, unknown>>> => {
    const ids = asIdList(ctx?.input?.id);
    if (ids) {
      const rows: Array<Record<string, unknown>> = [];
      for (const id of ids) {
        const row = await engine.findOne('sys_attachment', { where: { id }, context: { ...SYSTEM_CTX } });
        if (row) rows.push(row);
      }
      return rows;
    }
    const where = ctx?.input?.options?.where;
    if (where === undefined || where === null) {
      // #4757 — no id AND no predicate: the engine hands the driver an AST of
      // `{ object }`, i.e. the WHOLE table. Falling through here would
      // authorize that by resolving zero rows, so refuse instead. "Nothing to
      // authorize" and "nothing was ever queried" are not the same verdict;
      // reading the second as the first is fail-open. (Mirrors #4630's
      // `resolveTargetRows` for sys_comment.)
      //
      // [#9719/#9974] Reached through the wired engine ONLY via the
      // `dispatchUnscopedMultiWrite` whole-operation dispatch BOTH write
      // registrations below declare: the per-row contract (#5038/#5574)
      // binds `input.id` on every predicate dispatch — which routes into the
      // by-id branch above — and a zero-match predicate dispatches nothing
      // at all, so without that declaration this refusal cannot fire,
      // whatever this file says. #9719 built the dispatch for `beforeDelete`
      // only; #9974 (option A, 2026-08-19) ruled it onto `beforeUpdate`, on
      // the recoverability asymmetry: an overwrite leaves no trace and no
      // pre-image, so the verb with the less recoverable failure must not be
      // the less guarded one.
      //
      // ⛔ If this branch ever stops firing on a verb, the fix is the
      // DISPATCH, not this policy — do not widen the branch to compensate.
      forbid(
        denyCode,
        `Refusing an unscoped multi-${verb} of attachments — scope the ${verb} to the rows you mean (an id or a where predicate)`,
      );
    }
    const rows = await engine.find('sys_attachment', {
      where,
      limit: MULTI_WRITE_AUTH_LIMIT + 1,
      context: { ...SYSTEM_CTX },
    });
    if (rows.length > MULTI_WRITE_AUTH_LIMIT) {
      forbid(
        denyCode,
        `Refusing to authorize a multi-${verb} matching more than ${MULTI_WRITE_AUTH_LIMIT} attachments`,
      );
    }
    return rows;
  };

  /** Uploader-or-parent-editor over every matched row. Parent-edit verdicts
   * ({@link mayEditParent}) are memoized per (object, id) — a multi-row write
   * usually targets one record. */
  const authorizeRows = async (
    ctx: any,
    rows: Array<Record<string, unknown>>,
    verb: 'update' | 'delete',
    denyCode: string,
  ): Promise<void> => {
    const userId = ctx.session.userId as string | undefined;
    const callerCtx = callerContext(ctx);
    const canEditCache = new Map<string, boolean>();
    /** Parent READ verdicts, asked only for a row about to be refused. */
    const canReadCache = new Map<string, boolean>();
    for (const row of rows) {
      if (userId && row.uploaded_by === userId) continue; // the uploader governs their own attachment

      const parentObject = String(row.parent_object ?? '');
      const parentId = String(row.parent_id ?? '');
      const cacheKey = `${parentObject}\u0000${parentId}`;
      let allowed = canEditCache.get(cacheKey);
      if (allowed === undefined) {
        allowed = await mayEditParent(ctx, parentObject, parentId, callerCtx, verb);
        canEditCache.set(cacheKey, allowed);
      }
      if (!allowed) {
        // [#21755] The named refusal below names the parent. It is only for a
        // caller who can READ that parent; one who cannot gets the platform's
        // not-visible refusal, decided by the same evaluator the read door
        // uses (so the write door never names what the read door hides).
        const parent = attachmentParentOf(row);
        let canRead = canReadCache.get(cacheKey);
        if (canRead === undefined) {
          canRead = parent
            ? !!(await resolveReadableParentIds(engine, callerCtx, new Map([[parent.object, new Set([parent.id])]])))
                .get(parent.object)
                ?.has(parent.id)
            : false;
          canReadCache.set(cacheKey, canRead);
        }
        const namedMessage = `Cannot ${verb} attachment ${row.id}: only the uploader or a user who can edit the parent record (${parentObject}/${parentId}) may ${verb} it`;
        if (!canRead) {
          // The operator's half stays server-side, where the parent may be named.
          logger.warn(`[storage] attachment access: ${namedMessage} (the caller cannot read the parent; answered not-visible)`, {
            operation: verb,
            object: 'sys_attachment',
            recordId: row.id,
            userId: userId ?? 'unknown',
          });
          refuseNotVisible(callerCtx, messageTranslator);
        }
        forbid(denyCode, namedMessage, parentObject);
      }
    }
  };

  // ── Create: parent-record EDIT access + uploaded_by stamping ────────
  engine.registerHook(
    'beforeInsert',
    async (ctx: any) => {
      if (ctx?.session?.isSystem) return;
      if (!ctx?.session) return; // context-less programmatic call (bare kernel)
      const data: any = ctx?.input?.data;
      if (!data || typeof data !== 'object') return;

      // The uploader is the session's user, recorded over whatever the client
      // sent: the row's provenance names who attached it. A session with no
      // user has nobody to record, so the create is refused — never left to
      // the client's value (the comment kit refuses its own create the same
      // way). The column is read-only on update (`sys_attachment` in
      // `@objectstack/platform-objects`), so this stamp is the row's uploader
      // for life.
      const uploaderId: unknown = ctx.session.userId;
      if (typeof uploaderId !== 'string' || uploaderId === '') {
        forbid(NO_UPLOADER_DENY_CODE, 'Cannot attach: there is no signed-in user to record as the uploader');
      }
      data.uploaded_by = uploaderId;

      // The version number is the platform's to write: it says which version the
      // row's file is. `readonly: true` drops a caller's value on update only, so
      // a create drops it here, before any gate reads the row.
      if (Object.prototype.hasOwnProperty.call(data, 'version_number')) {
        delete data.version_number;
        logger.warn(
          '[storage] sys_attachment: dropped version_number from a create that did not come from the storage service, ' +
            'which alone writes it',
          { object: 'sys_attachment', operation: 'insert', fields: ['version_number'], userId: uploaderId },
        );
      }

      const parentObject = data.parent_object;
      const parentId = data.parent_id;
      // Schema requires both — let validation report the miss.
      if (typeof parentObject !== 'string' || !parentObject) return;
      if (parentId === undefined || parentId === null || parentId === '') return;

      // Salesforce parity (#2970 item 3): attaching to a record requires EDIT
      // access to it, not merely read — answered as "Parent EDIT" in the module
      // header sets out, so a `controlled_by_parent` parent is judged through
      // its master, as its own update is.
      const allowed = await mayEditParent(ctx, parentObject, parentId, callerContext(ctx), 'attach');
      if (!allowed) {
        // [#22466] Every refusal leg of the attach rule arrives HERE — the
        // by-id update judgement's refusal, the degraded read probe's miss and,
        // where no judgement is served, sharing `deny` or a non-verdict and the
        // master-detail check's `deny` or `unresolvable` — so this one call
        // covers them all and no leg can drift. A REJECTION from either check
        // (an outage) never reaches this line: it is no verdict, and keeps
        // its own status. The tombstone is scheduled, never awaited, and is
        // conditional on the file being the caller's own unheld upload.
        tombstoneRefusedAttach(data.file_id, ctx.session.userId);
        forbid(
          'ATTACHMENT_PARENT_ACCESS',
          `Cannot attach to ${parentObject}/${parentId}: the parent record does not exist or you cannot edit it`,
          parentObject,
        );
      }
    },
    { object: 'sys_attachment', packageId: PACKAGE_ID },
  );

  // ── Update: uploader or parent editor (+ the attach rule on a re-point) ──
  engine.registerHook(
    'beforeUpdate',
    async (ctx: any) => {
      if (ctx?.session?.isSystem) return;
      if (!ctx?.session) return; // context-less programmatic call (bare kernel)
      const rows = await resolveTargetRows(ctx, 'update', UPDATE_DENY_CODE);
      // Reached only after a real resolve (the unscoped shape was refused in
      // the resolver): ids that name no live row mean the driver writes
      // nothing, so there is genuinely nothing to gate. The re-point check
      // below is deliberately per-ROW for the same reason — with no matched
      // row a partial re-point (`parent_object` and `parent_id` are two
      // independent columns) has no effective target to authorize, and no
      // write to carry it.
      if (!rows.length) return;
      await authorizeRows(ctx, rows, 'update', UPDATE_DENY_CODE);

      // NOTE `uploaded_by` is neither re-stamped nor judged here. The rule is
      // that a row's uploader is read-only after creation, like a comment's
      // author: `sys_attachment.uploaded_by` declares `readonly: true`, so the
      // engine's update-side strip drops a non-system caller's value after
      // this hook and reports it (`droppedFields`), while the rest of the
      // write lands. The reason is provenance integrity: the row names the
      // user who attached it, recorded once by the create stamp above, and an
      // edit — the uploader's own or a parent editor's — is not a change of
      // who that was. Re-stamping here would instead hand the row to whoever
      // edits it. System writes and the system principal's historical import
      // (`preserveAudit`) keep the value they supply. The comment kit holds
      // `author_id` by the same rule.

      // Re-pointing an attachment is an INSERT into the new parent's files
      // panel: the NEW parent must satisfy the attach rule (parent EDIT, the
      // beforeInsert gate above), or an authorized edit of your own
      // attachment would be a way to plant files on records you cannot see.
      // Mirrors the comment kit's thread re-point rule (#4630).
      const data: any = ctx?.input?.data;
      if (!data || typeof data !== 'object') return;

      // An attachment with versions changes its file only through a new
      // version (`attachment-new-version.ts`): this write would leave the
      // number naming one file and the row another. One without versions is
      // judged as it always was.
      if (data.file_id !== undefined) {
        const versioned = rows.find(
          (row) => row.version_number != null && String(row.file_id ?? '') !== String(data.file_id ?? ''),
        );
        if (versioned) refuseVersionedFileWrite(versioned);
      }

      if (data.parent_object === undefined && data.parent_id === undefined) return;

      /** Attach-rule verdicts memoized per effective (object, id) target. */
      const canAttachCache = new Map<string, boolean>();
      for (const row of rows) {
        const nextObject = data.parent_object === undefined ? row.parent_object : data.parent_object;
        const nextId = data.parent_id === undefined ? row.parent_id : data.parent_id;
        if (
          String(nextObject ?? '') === String(row.parent_object ?? '') &&
          String(nextId ?? '') === String(row.parent_id ?? '')
        ) {
          continue; // parent unchanged on this row — no re-point to authorize
        }
        // An unauthorizable target is a REFUSED one (fail closed, like the
        // comment kit's unparseable thread_id) — never "let validation report
        // the miss" as the insert gate does for absent fields: here the field
        // IS present, and a `null`/empty half that validation happened to
        // admit would otherwise sail past this gate.
        if (typeof nextObject !== 'string' || !nextObject || nextId === undefined || nextId === null || nextId === '') {
          forbid(
            'ATTACHMENT_PARENT_ACCESS',
            `Cannot move attachment ${row.id}: ${JSON.stringify(nextObject ?? null)}/${JSON.stringify(nextId ?? null)} does not name a record`,
          );
        }
        const cacheKey = `${nextObject}\u0000${String(nextId)}`;
        let allowed = canAttachCache.get(cacheKey);
        if (allowed === undefined) {
          allowed = await mayEditParent(ctx, nextObject, nextId, callerContext(ctx), 're-point');
          canAttachCache.set(cacheKey, allowed);
        }
        if (!allowed) {
          forbid(
            'ATTACHMENT_PARENT_ACCESS',
            `Cannot move attachment ${row.id} to ${nextObject}/${String(nextId)}: the parent record does not exist or you cannot edit it`,
            nextObject,
          );
        }
      }
    },
    // [#9974] `dispatchUnscopedMultiWrite` is what makes the unscoped refusal
    // in `resolveTargetRows` REACHABLE on update: the per-row contract
    // (#5038/#5574) binds `input.id` on every predicate dispatch (so the
    // by-id branch shadows the shape check), and a zero-match predicate
    // dispatches nothing at all — the whole-operation dispatch is the one
    // call that arrives with no id and the caller's raw `options`, before any
    // row is resolved. Same declaration the `beforeDelete` registration below
    // carries (#9719), and the same both-verbs pairing the derived comment
    // kit ships.
    { object: 'sys_attachment', packageId: PACKAGE_ID, dispatchUnscopedMultiWrite: true },
  );

  // ── Delete: uploader or parent editor ───────────────────────────────
  engine.registerHook(
    'beforeDelete',
    async (ctx: any) => {
      if (ctx?.session?.isSystem) return;
      if (!ctx?.session) return; // context-less programmatic call (bare kernel)
      // Resolve every row this delete matches (system read — the caller may
      // legitimately be unable to READ rows they are allowed to detach).
      const rows = await resolveTargetRows(ctx, 'delete', 'ATTACHMENT_DELETE_DENIED');
      // Reached only after a real resolve: the query ran and matched no row
      // (or the ids name no live row), so there is genuinely nothing to gate.
      if (!rows.length) return;
      await authorizeRows(ctx, rows, 'delete', 'ATTACHMENT_DELETE_DENIED');
    },
    // [#9719] `dispatchUnscopedMultiWrite` is what makes the #4757 branch in
    // `resolveTargetRows` REACHABLE through the wired engine: the predicate
    // path dispatches per row with `input.id` bound (so the by-id branch
    // shadows the check), and a zero-match predicate dispatches nothing at
    // all — the engine's opt-in whole-operation dispatch is the one call that
    // arrives with no id and the caller's raw `options`, before any row is
    // resolved.
    //
    // [#9974] The flag was renamed from `dispatchUnscopedMultiDelete` when
    // the mechanism was ruled onto `beforeUpdate` as well; the refusal stays
    // PER REGISTRATION. This one carries #4757's delete refusal under its
    // grandfathered `ATTACHMENT_DELETE_DENIED` envelope; the `beforeUpdate`
    // registration above declares the update-verb refusal (commit da891e0ef) under the
    // standard catalog code — the same both-verbs pairing the derived
    // comment kit ships.
    { object: 'sys_attachment', packageId: PACKAGE_ID, dispatchUnscopedMultiWrite: true },
  );
}

/**
 * Install the file half of the `sys_attachment` write gate: the `file_id` a
 * row names must be a file the caller may open — on insert, and on an update
 * that changes it. See "The file an attachment names" in the module header.
 *
 * `authorizeFileRead` is the download door's verdict on one file for one
 * caller, the same binding the file-reference lifecycle receives. Installed
 * AFTER {@link installAttachmentAccessHooks} (the engine runs same-priority
 * hooks in registration order), so the parent and row rules answer first.
 * System-context and context-less writes are not judged, as at every gate in
 * this module.
 */
export function installAttachmentFileReferenceGate(
  engine: AttachmentLifecycleEngine,
  authorizeFileRead: FileReferenceReadAuthorizer,
): void {
  /**
   * Refuse a `file_id` the caller may not open. A value that is no id at all
   * (absent, `null`, empty, not a scalar) names no file to judge, and is left
   * to validation.
   */
  const assertMayReferenceFile = async (ctx: any, fileId: unknown): Promise<void> => {
    if (typeof fileId !== 'string' && typeof fileId !== 'number') return;
    if (fileId === '') return;
    const org = ctx?.session?.organizationId;
    const found = await findReferenceableFile(
      engine,
      String(fileId),
      typeof org === 'string' && org.length > 0 ? org : null,
      callerContext(ctx),
      authorizeFileRead,
    );
    if (found !== 'refused') return;
    const label = fileIdLabelOf(engine);
    const message = unreadableFileMessage(label);
    throw validationFailure(message, [{ field: 'file_id', code: 'invalid_value', message, label }]);
  };

  engine.registerHook(
    'beforeInsert',
    async (ctx: any) => {
      if (ctx?.session?.isSystem) return;
      if (!ctx?.session) return; // context-less programmatic call (bare kernel)
      const data: any = ctx?.input?.data;
      if (!data || typeof data !== 'object') return;
      await assertMayReferenceFile(ctx, data.file_id);
    },
    { object: 'sys_attachment', packageId: PACKAGE_ID },
  );

  engine.registerHook(
    'beforeUpdate',
    async (ctx: any) => {
      if (ctx?.session?.isSystem) return;
      if (!ctx?.session) return; // context-less programmatic call (bare kernel)
      const data: any = ctx?.input?.data;
      if (!data || typeof data !== 'object' || data.file_id === undefined) return;
      // Asked once — the payload names one file for every matched row — and
      // only when a matched row actually changes file. The per-row dispatch
      // binds `input.id`; a call naming no id is judged outright (the unscoped
      // shape is refused by the row rule before this hook runs).
      const ids = asIdList(ctx?.input?.id);
      if (ids) {
        let changes = false;
        for (const id of ids) {
          const row = await engine.findOne('sys_attachment', { where: { id }, context: { ...SYSTEM_CTX } });
          if (row && String(row.file_id ?? '') !== String(data.file_id ?? '')) {
            changes = true;
            break;
          }
        }
        if (!changes) return;
      }
      await assertMayReferenceFile(ctx, data.file_id);
    },
    { object: 'sys_attachment', packageId: PACKAGE_ID },
  );
}

/**
 * The declared label of `sys_attachment.file_id`, which the refusal names the
 * way the file-field door names its field — or the field's name, on an engine
 * that serves no object metadata here.
 */
function fileIdLabelOf(engine: AttachmentLifecycleEngine): string {
  const getObject = (engine as { getObject?: (name: string) => unknown }).getObject;
  let label: unknown;
  try {
    label = typeof getObject === 'function'
      ? (getObject.call(engine, 'sys_attachment') as any)?.fields?.file_id?.label
      : undefined;
  } catch {
    label = undefined;
  }
  return typeof label === 'string' && label.trim().length > 0 ? label.trim() : 'file_id';
}

/** No real row matches — the fail-closed sentinel (mirrors plugin-sharing's
 * `{ id: '__deny_all__' }` read-filter deny). */
const READ_DENY_ALL = { id: '__attachment_parent_denied__' } as const;

/** Bound on the bounded probe's per-read candidate pre-scan (ADR-0139 D5).
 * Beyond it the probe fails CLOSED (the un-scanned rows are excluded, never
 * leaked). The `ReadableIds` leaf has no bound. */
const READ_SCAN_LIMIT = 2_000;

const READ_OPS = new Set(['find', 'findOne', 'count', 'aggregate']);

/** The gated object: never a parent of its own rows (see {@link attachmentParentOf}). */
const ATTACHMENT_OBJECT = 'sys_attachment';

/** Object machine-name shape (`ObjectSchema.name` in packages/spec). */
const OBJECT_NAME_RE = /^[a-z_][a-z0-9_]*$/;

/**
 * Resolves, on every read, the security service whose object-level read
 * admission (`canReadObject`, OPTIONAL on `ISecurityService`) decides whether
 * this gate may write a `ReadableIds` leaf at all. The security plugin may
 * register after this one, so a service captured at install time would pin
 * "none" for the life of the process.
 */
type AttachmentReadAdmissionSource = () => Pick<ISecurityService, 'canReadObject'> | null | undefined;

/**
 * The engine the read gate reads through: the lifecycle seams' slice, plus the
 * three questions that decide, per parent object, between a leaf and the probe
 * (ADR-0139 D5). Each is optional on its contract; without all three the gate
 * cannot tell a composable parent from a refused one.
 */
type AttachmentReadGateEngine = AttachmentLifecycleEngine & {
  /** The registry the parent objects are enumerated from. */
  registry?: Pick<EngineSchemaRegistryView, 'getAllObjects'>;
} & Partial<Pick<IObjectQLEngine, 'hasObjectMiddleware'>> &
  Partial<Pick<IDataEngine, 'resolveEffectiveDatasource'>>;

/**
 * Why the WHOLE read goes to the bounded probe, decided before any leaf. A
 * delegated caller is not one of them (ADR-0139 D5.1, as amended): the engine
 * composes its leaf.
 */
type WholeReadProbe = 'engine-cannot-classify' | 'no-object-admission';

/**
 * How one read reaches its parents: the parent objects written as leaves and
 * the ones the probe reads, each with its D5 class — or the one state that
 * sends the whole read to the probe.
 */
type AttachmentReadPlan =
  | { probeWholeRead: WholeReadProbe }
  | {
      probeWholeRead: null;
      /** One `ReadableIds` leaf each, in name order. */
      leaves: string[];
      /** Read through the probe, each with its D5 class, in name order. */
      probed: Map<string, 'object-middleware' | 'federated-parent'>;
    };

/**
 * sys_attachment READ visibility inheritance (#2755 follow-up, #2970 item 1;
 * ADR-0139 D4, D5).
 *
 * The create/delete hooks above gate writes, but a member could still LIST
 * `sys_attachment` rows (file_name, size, parent_id) pointing at records they
 * cannot read — an info leak, since attachment access derives from the PARENT
 * record (Salesforce ContentDocumentLink semantics). `sys_attachment` is
 * public with no owner field, so the sharing/RLS static-predicate filters
 * never narrow it.
 *
 * This is a data **middleware** (not a find-hook) on purpose: middleware runs
 * for `find`, `findOne`, `count`, AND `aggregate`, so the list `total` (which
 * comes from `engine.count()`, NOT the find path) is filtered identically to
 * the returned rows — a beforeFind/afterFind hook would leave `count()`
 * unfiltered and leak the true row count via `total`.
 *
 * ⛔ Nothing here derives readability: the engine and the security service
 * answer "can this caller read that record", through one of two mechanisms
 * chosen per parent object, up front.
 *
 * ## The leaf (ADR-0139 D4): one branch per parent object, no pre-scan
 *
 * The parent objects are every object the metadata registry holds, except
 * `sys_attachment` itself. For each, one branch over the row's own pointer
 * pair:
 *
 *     { parent_object: P, parent_id: { $in: ReadableIds.of(P) } }
 *
 * ORed together and ANDed into the read's `where`. The engine composes each
 * leaf at its executor boundary from the security service's `canReadObject`
 * and `getReadFilter` for P (D2), and the driver evaluates it as one subquery
 * against P's table inside its own tenant wall (D3) — so a list, its `total`
 * and a grouped count are one statement each, over every row the caller may
 * read, on any table size. The gate reads no row for a leaf, and no parent as
 * the caller: a parent object the caller may not read is answered `$in: []`
 * by the engine's own admission, without a logged denial.
 *
 * Rows the leaf excludes, as the probe does: a row naming no parent, an object
 * the registry does not hold, `sys_attachment` itself, or a parent record that
 * no longer exists (the subquery finds no such id).
 *
 * ## A delegated caller reads through the leaf (ADR-0139 D5.1, as amended)
 *
 * A delegated (on-behalf-of) caller (ADR-0090 D10) is no class of its own: it
 * gets the same leaves and the same probed parents as any caller. The engine
 * composes each leaf with the delegated context exactly as it stands, and the
 * security service answers both halves for it as the INTERSECTION of the
 * principal's leg and the delegator's — the scope a delegated direct read of
 * the parent is narrowed by, which is what the probe reads. ⛔ This gate reads
 * no delegation link: the context is passed on, never inspected.
 *
 * ## The bounded probe (ADR-0139 D5): two classes, by name, chosen up front
 *
 * The engine refuses to compose a leaf for two classes (`INTERNAL_ERROR` /
 * 500). This gate routes each to the bounded probe BEFORE any leaf is written
 * — ⛔ never by catching that refusal:
 *
 *  1. **A parent an object-scoped read middleware narrows**
 *     (`hasObjectMiddleware`, D5.2): `sys_comment`, `sys_comment_reaction`,
 *     the activity stream and the ledger among them. Their WHERE is built at
 *     read time and is no part of their read scope, so a leaf would be wider
 *     than a direct read.
 *  2. **A federated parent** (D5.3), bound to another datasource than
 *     `sys_attachment` (`resolveEffectiveDatasource`): no driver evaluates a
 *     subquery across two datasources.
 *
 * Two more states send the WHOLE read to the probe, up front, and the gate says
 * so once for each: an engine that cannot answer those questions (no registry
 * view, no `hasObjectMiddleware`, no `resolveEffectiveDatasource`), and a
 * security service that answers no `canReadObject` — or none at all. The
 * engine would then admit a leaf's parent by `explain`, which answers a SYSTEM
 * context "not allowed" where `canReadObject` admits it, and with no service it
 * answers every leaf `$in: []`, hiding every attachment from every caller. The
 * probe's literal id lists mean the same thing under every context.
 *
 * The probe, for the parents it is given (or for every row, for a whole-read
 * probe): pre-scan the candidate `(parent_object, parent_id)` pairs the query
 * would touch (system context, bounded at {@link READ_SCAN_LIMIT}), resolve the
 * visible parent ids per `parent_object` through the caller-scoped engine
 * (RLS/OWD/sharing of the PARENT apply), and emit one
 * `{ parent_object, parent_id: { $in: <visible> } }` branch per parent object.
 * Past the bound it fails CLOSED and says so; a probe that throws denies the
 * whole read, and says so. Restricted to the parents of the two classes, its
 * window holds only the rows naming those parents.
 *
 * ## What the read's own refusal does (ADR-0139 D3)
 *
 * A leaf is composed AFTER this middleware hands the read on (`next()`), so a
 * composition or driver refusal (`driver-mongodb` refuses every leaf until
 * ADR-0139's O3 is measured) is the read's own failure: it reaches the caller
 * and says why. ⛔ This middleware does not catch it into its deny-all
 * sentinel, and it makes no engine call for a leaf branch, so nothing it does
 * can meet one.
 */
export function installAttachmentReadVisibility(
  engine: AttachmentReadGateEngine,
  logger: AttachmentLifecycleLogger,
  getAdmission?: AttachmentReadAdmissionSource,
): void {
  if (typeof engine.registerMiddleware !== 'function') return; // engine lacks the seam
  const andIn = (ctx: AttachmentReadMiddlewareCtx, filter: unknown) => {
    if (!ctx.ast) return;
    ctx.ast.where = ctx.ast.where ? { $and: [ctx.ast.where, filter] } : filter;
  };

  engine.registerMiddleware(
    async (ctx, next) => {
      // Only reads carry an `ast` to constrain; writes are gated by the hooks
      // above. System / context-less (internal) reads are not narrowed.
      if (!READ_OPS.has(ctx.operation) || !ctx.ast || !ctx.context || ctx.context.isSystem) {
        return next();
      }
      // [ADR-0139 D3] No catch: the probe's own failure is answered with the
      // deny-all sentinel inside, and a `ReadableIds` leaf is composed by the
      // engine after `next()`, so its refusal is this read's failure and
      // reaches the caller saying why — ⛔ never turned into deny-all here.
      andIn(ctx, await computeParentVisibilityFilter(engine, ctx, logger, getAdmission));
      return next();
    },
    { object: ATTACHMENT_OBJECT },
  );
}

/** Whether the security service `getAdmission` resolves answers `canReadObject`. */
function hasObjectAdmission(getAdmission: AttachmentReadAdmissionSource | undefined): boolean {
  try {
    return typeof getAdmission?.()?.canReadObject === 'function';
  } catch {
    // `getService` throws on an empty slot: no security service is composed.
    return false;
  }
}

/**
 * [ADR-0139 D4, D5] How one read of `sys_attachment` reaches its parents.
 * Reads whether a `canReadObject` is composed, the registry, the middleware
 * registrations and the datasource bindings only — it asks the security
 * service nothing and reads no row, so it decides the probe up front, never by
 * catching a refusal. It reads nothing of the caller: the plan is the same for
 * every caller, a delegated one included (D5.1, as amended).
 */
function planAttachmentParentReads(engine: AttachmentReadGateEngine, objectAdmission: boolean): AttachmentReadPlan {
  if (!objectAdmission) return { probeWholeRead: 'no-object-admission' };
  const getAllObjects = engine.registry?.getAllObjects;
  const hasObjectMiddleware = engine.hasObjectMiddleware;
  const datasourceOf = engine.resolveEffectiveDatasource;
  if (typeof getAllObjects !== 'function' || typeof hasObjectMiddleware !== 'function' || typeof datasourceOf !== 'function') {
    return { probeWholeRead: 'engine-cannot-classify' };
  }
  const parents = new Set<string>();
  for (const schema of getAllObjects.call(engine.registry) ?? []) {
    const name = (schema as { name?: unknown } | null | undefined)?.name;
    if (typeof name !== 'string' || !OBJECT_NAME_RE.test(name) || name === ATTACHMENT_OBJECT) continue;
    parents.add(name);
  }
  // `undefined` is "rides the default driver", for `sys_attachment` and a
  // parent alike. An explicit binding to the default driver's own name reads
  // as another datasource here, which sends that parent to the probe — the
  // bound, never a refused read.
  const outer = datasourceOf.call(engine, ATTACHMENT_OBJECT);
  const leaves: string[] = [];
  const probed = new Map<string, 'object-middleware' | 'federated-parent'>();
  for (const parent of [...parents].sort()) {
    if (hasObjectMiddleware.call(engine, parent)) probed.set(parent, 'object-middleware');
    else if (datasourceOf.call(engine, parent) !== outer) probed.set(parent, 'federated-parent');
    else leaves.push(parent);
  }
  return { probeWholeRead: null, leaves, probed };
}

/** The whole-read probe states already reported, per engine. */
const wholeReadProbeReported = new WeakMap<object, Set<string>>();

const WHOLE_READ_PROBE_WHY: Readonly<Record<WholeReadProbe, string>> = {
  'engine-cannot-classify':
    'the engine exposes no registry view, hasObjectMiddleware() or resolveEffectiveDatasource(), so it cannot ' +
    'say which parent objects a ReadableIds leaf can be composed for',
  'no-object-admission':
    'the security service answers no canReadObject() (or none is registered), so a ReadableIds leaf would be ' +
    'admitted by explain() or answered $in: [] for every caller',
};

function reportWholeReadProbeOnce(
  engine: object,
  logger: AttachmentLifecycleLogger,
  why: WholeReadProbe,
): void {
  let reported = wholeReadProbeReported.get(engine);
  if (!reported) wholeReadProbeReported.set(engine, (reported = new Set()));
  if (reported.has(why)) return;
  reported.add(why);
  logger.warn(
    `[storage] attachment read visibility: ${WHOLE_READ_PROBE_WHY[why]}: every read is answered by the bounded ` +
      `probe (at most ${READ_SCAN_LIMIT} candidate rows, fail-closed). Reported once for this engine.`,
  );
}

/** "object-middleware: a, b; federated-parent: c" — how a restricted probe names itself. */
function describeProbed(probed: ReadonlyMap<string, string>): string {
  const byClass = new Map<string, string[]>();
  for (const [parent, why] of probed) byClass.set(why, [...(byClass.get(why) ?? []), parent]);
  return [...byClass].map(([why, parents]) => `${why}: ${parents.join(', ')}`).join('; ');
}

/**
 * [ADR-0139 D5] The bounded probe's branches for one read: one `$in` of the
 * visible parent ids per parent object, for the rows naming one of
 * `restrictTo.parents` — or for every row when `restrictTo` is `null` (a
 * whole-read probe).
 */
async function probeBranches(
  engine: AttachmentReadGateEngine,
  ctx: AttachmentReadMiddlewareCtx,
  logger: AttachmentLifecycleLogger,
  restrictTo: { parents: string[]; why: string } | null,
): Promise<Array<Record<string, unknown>>> {
  // 1. Candidate (parent_object, parent_id) pairs the query would touch —
  //    read under SYSTEM context (the caller may not see the rows yet; that
  //    is exactly what we are deciding). Bypasses this middleware (isSystem).
  const callerWhere = ctx.ast?.where as Record<string, unknown> | undefined;
  const onlyParents = restrictTo ? { parent_object: { $in: [...restrictTo.parents] } } : undefined;
  const where = onlyParents ? (callerWhere ? { $and: [callerWhere, onlyParents] } : onlyParents) : (callerWhere ?? {});
  const candidates = await engine.find(ATTACHMENT_OBJECT, {
    where,
    fields: ['parent_object', 'parent_id'],
    limit: READ_SCAN_LIMIT,
    context: { ...SYSTEM_CTX },
  });
  if (!candidates.length) return [];
  if (candidates.length >= READ_SCAN_LIMIT) {
    // Not silent (fail-closed truncation): rows beyond the scan window are
    // excluded from the visibility filter, so a very broad read may omit some
    // rows the caller could see. The panel scopes to one parent so never hits
    // this; a broad read past it should scope by parent_object.
    logger.warn(
      `[storage] attachment read visibility: the bounded probe's candidate pre-scan ` +
        `(${restrictTo ? restrictTo.why : 'the whole read'}) hit the ${READ_SCAN_LIMIT}-row cap; the visibility ` +
        'filter for these rows is fail-closed and may omit visible rows — scope the query by parent_object',
    );
  }

  const allowed = restrictTo ? new Set(restrictTo.parents) : null;
  const byObject = new Map<string, Set<string>>();
  for (const row of candidates) {
    // Skip rows that name no readable parent — self-referential rows included
    // (no valid files-enabled target is sys_attachment), which also prevents
    // caller-scoped re-entry into this middleware during the probe below.
    const parent = attachmentParentOf(row);
    if (!parent || (allowed && !allowed.has(parent.object))) continue;
    let ids = byObject.get(parent.object);
    if (!ids) byObject.set(parent.object, (ids = new Set()));
    ids.add(parent.id);
  }
  if (byObject.size === 0) return [];

  // 2. Per parent_object, the visible id subset via the CALLER's context —
  //    the parent object's own RLS/OWD/sharing applies. The write gate's
  //    not-visible check asks the same evaluator (#21755); the envelope rule
  //    (#7145) lives on it.
  const visibleByObject = await resolveReadableParentIds(
    engine,
    ctx.context as Record<string, unknown> | undefined,
    byObject,
  );
  const branches: Array<Record<string, unknown>> = [];
  for (const parentObject of byObject.keys()) {
    const visible = [...(visibleByObject.get(parentObject) ?? [])];
    if (visible.length) branches.push({ parent_object: parentObject, parent_id: { $in: visible } });
  }
  return branches;
}

/**
 * The parent-visibility WHERE for one sys_attachment read: one branch per
 * enumerated parent object — a `ReadableIds` leaf, or the bounded probe's
 * `$in` of visible ids for D5's classes — ORed; or the deny-all sentinel when
 * no branch remains, or when the probe fails.
 *
 * Never throws for a fault of its probe: that is answered with the deny-all
 * sentinel and said. A leaf is composed by the engine after this returns, so
 * its refusal is the read's (ADR-0139 D3).
 */
async function computeParentVisibilityFilter(
  engine: AttachmentReadGateEngine,
  ctx: AttachmentReadMiddlewareCtx,
  logger: AttachmentLifecycleLogger,
  getAdmission: AttachmentReadAdmissionSource | undefined,
): Promise<unknown> {
  // 1. Leaf or probe, per parent object, before any branch is written.
  const plan = planAttachmentParentReads(engine, hasObjectAdmission(getAdmission));
  if (plan.probeWholeRead !== null) reportWholeReadProbeOnce(engine, logger, plan.probeWholeRead);

  const branches: Array<Record<string, unknown>> = [];
  // 2. One ReadableIds leaf per composable parent object (ADR-0139 D4).
  if (plan.probeWholeRead === null) {
    for (const parent of plan.leaves) {
      branches.push({ parent_object: parent, parent_id: { $in: ReadableIds.of(parent) } });
    }
  }

  // 3. The bounded probe for D5's classes (ADR-0139 D5), fail-closed.
  const restrictTo =
    plan.probeWholeRead !== null
      ? null
      : plan.probed.size > 0
        ? { parents: [...plan.probed.keys()], why: describeProbed(plan.probed) }
        : undefined;
  if (restrictTo !== undefined) {
    try {
      branches.push(...(await probeBranches(engine, ctx, logger, restrictTo)));
    } catch (err) {
      // A probe failure must never fall open into a leak.
      logger.warn(
        `[storage] attachment read visibility: the bounded probe ` +
          `(${restrictTo ? restrictTo.why : `the whole read: ${plan.probeWholeRead}`}) failed, denying all ` +
          `(${(err as Error)?.message ?? err})`,
      );
      return READ_DENY_ALL;
    }
  }

  if (branches.length === 0) return READ_DENY_ALL;
  return branches.length === 1 ? branches[0] : { $or: branches };
}
