// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { heldReads } from './held-request-reads.js';
import type {
  AuthoredRowWriteOperation,
  AuthoredRowWriteVerdict,
  ExplainAccessRequest,
  ISharingService,
  IHierarchyScopeResolver,
  RecordShare,
  RecordShareRecipientType,
  RecordDepth,
  GrantShareInput,
  ShareAccessLevel,
  SharingWriteVerdict,
  IOwnershipQueueService,
  EngineFixedReadLeafClass,
} from '@objectstack/spec/contracts';
import {
  SharedRecordIds, defaultVisibilityOf, isPlatformObjectSchema, resolveInjectedColumnProvenance,
  type DefaultVisibilityBucket, type FixedReadLeaf,
} from '@objectstack/spec/data';
import {
  normalizeTenancyPosture,
  postureEnforcesWall,
  type ExplainDecision,
  type ShareRecipientType,
  type TenancyPosture,
} from '@objectstack/spec/security';
// [#7136] Every enforcement method below takes the FULL `resolveAuthzContext`
// envelope — the same type `ISharingService` declares for these parameters
// since commit aa4b90d9a (the full-envelope ruling: no per-site subset contracts). Annotating the
// implementations with a narrower shape is what forced this file to cast its
// way out of its own contract to read fields the caller had already supplied.
import { PLATFORM_CAPABILITY_PROVIDERS, type ExecutionContext } from '@objectstack/spec/kernel';
// [commit 3f64fe6c6] The engine's own answer to "which column is this object walled
// by?" — the twin of `SqlDriver.computeTenantField`, so the organization a grant
// is stamped from is read off the SAME column the wall scopes the record by.
// [ADR-0155 ② ruled R2] …and the one reader of a driver's `fixedReadLeaves`
// declaration, the seam's own: whether the share arm can run on an object.
import {
  driverEvaluatesFixedReadLeaf,
  organizationMemberStanding,
  resolveTenantFieldName,
  runInSavepoint,
} from '@objectstack/objectql';
// [Ruling of record 6355206139] The EXTERNAL rung's OWD floor — the stamp
// plugin-security makes and this service reads, named once in core.
import { askedByAWrite, externalNeedsRowRule, isAskedByAWrite, owdForAudience } from '@objectstack/core';
import { MEMBERSHIP_ROLE_EXTERNAL } from '@objectstack/spec/identity';
import { isUniqueViolationError } from '@objectstack/types';
import { WRITE_ACCESS_LEVELS, normalizeAccessLevel } from './access-level.js';
import { keptRowFirst, shareGrantKey, type ShareGrantParts } from './share-grant-row.js';
import { primaryRecordReadArms, type PrimaryRecordArmEngine } from './primary-record-read-arm.js';
import { hasPhantomOwnerAnchor, isFederatedObject } from './federated-phantom-anchors.js';
import { CallerUnits } from './caller-units.js';
import { companyDepthAdmitsWrite, companyDepthArms, companyDepthColumns } from './company-depth-arm.js';
import {
  OwnCompanyDefault, defaultOpensToOwnCompany, ownCompanyAdmits, ownCompanyArms, ownCompanyColumns, type OwnCompanyReach,
} from './own-company-default.js';
import { recordsSharedWithUnits, unitShareArms, withRuleNames } from './unit-share-arms.js';
import { depthSupportOf, HIERARCHY_RESOLVER_DEPTH_LEGS_NOTICE, stampedReadDepth, stampedWriteDepth, type HierarchyDepthSupport } from './record-depth-stamp.js';
import { DEFAULT_BYPASS_OBJECTS, ownedObjectBypassDisregardedNotice } from './bypass-objects.js';
import {
  deleteRowsForDeletedRecords,
  sweepOrphanedRowsByRecordExistence,
  type OrphanShareSweepOptions,
  type OrphanShareSweepResult,
} from './record-orphan-cleanup.js';

/**
 * [#5103] Re-exported from their new home so this module's public surface is
 * unchanged: #5190 moved the record-existence cleanup MECHANISM into
 * `record-orphan-cleanup.ts` (`sys_share_link` needs the identical walk), and a
 * type that moved house is not an API change callers should have to notice.
 */
export type { OrphanShareSweepOptions, OrphanShareSweepResult };

/**
 * Shape of the data engine the service actually needs. Kept narrow so
 * unit tests can pass an in-memory fake without depending on the full
 * ObjectQL engine class.
 */
export interface SharingEngine extends PrimaryRecordArmEngine {
  find(object: string, options?: any): Promise<any[]>;
  findOne?(object: string, options?: any): Promise<any>;
  /**
   * [#39893] How many rows a filter matches (ObjectQL `count`), which runs no
   * `afterFind` hook. The sharing-rule keyset reads ask it when a page comes
   * back empty, to tell the end of the read from a page a hook emptied.
   * Optional: without it those reads end on the first empty page.
   */
  count?(object: string, options?: any): Promise<number>;
  insert(object: string, data: any, options?: any): Promise<any>;
  update(object: string, idOrData: any, dataOrOptions?: any, options?: any): Promise<any>;
  delete(object: string, options?: any): Promise<any>;
  getSchema?(object: string): any | undefined;
  /**
   * Run `body` once the unit of work open now commits, outside every unit, and
   * have the unit's owner await it; in place, awaited here, when none is open;
   * never after a rollback (ObjectQL `runAwaitedAfterOpenUnitsCommit`). A
   * sharing-rule pass confirms the grants it wrote through it, and a change that
   * ends access withdraws again through it. Optional: an engine without it opens
   * no unit the rule passes could wait for, so they run in place.
   */
  runAwaitedAfterOpenUnitsCommit?(body: () => Promise<void>): Promise<void>;
  /**
   * [#21197] The engine's privileged batch accessor for a field declared
   * `internal: true` (ObjectQL `resolveInternalField`, #8118) — the only door
   * back to a column the generic read path omits. Optional: an engine that
   * does not implement the `internal` channel strips nothing, so it never
   * needs it. Used by the share-link service for `sys_share_link.token` and
   * `.password_hash`.
   */
  resolveInternalField?(object: string, recordIds: readonly string[], field: string): Promise<Map<string, unknown>>;
  /**
   * [ADR-0155 ② ruled R2] The driver `object` dispatches to
   * (`IDataEngine.getDriverForObject`): its `supports.fixedReadLeaves` says
   * whether it evaluates the share arm ({@link SharingService.shareGrantsInertReason}).
   * Optional: an engine without it cannot say, and the share arm is written,
   * with the engine seam's refusal behind it.
   */
  getDriverForObject?(object: string): { readonly name?: unknown; readonly supports?: unknown } | undefined;
  /**
   * [ADR-0155 D4] `IObjectQLEngine.fixedReadLeafClassOf`: which of D4's two
   * classes a share-grant leaf falls in on this engine, `null` for neither.
   * Read for the object on another datasource (R2) and for the host class at
   * boot (R1). Optional: an engine without it cannot say.
   */
  fixedReadLeafClassOf?(leaf: FixedReadLeaf): EngineFixedReadLeafClass | null;
}

/**
 * Random share id. Keeps the plugin self-contained (no `crypto.randomUUID`
 * dependency in environments that don't expose it on `globalThis`).
 */
function makeShareId(): string {
  const g: any = globalThis as any;
  if (g.crypto?.randomUUID) return `shr_${g.crypto.randomUUID()}`;
  return `shr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** How often a grant is tried when another caller lands, or withdraws, the same one meanwhile. */
const GRANT_ATTEMPTS = 3;

/** System-elevated context for the plugin's own queries / mutations. */
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/**
 * [#35934] How many records one chunk of a set-form write verdict
 * (`SharingService.writeVerdicts`) reads at once: one `id IN (…)` read of
 * their rows and, for an update, one `record_id IN (…)` read of the caller's
 * write-level shares on them. 1,000 is the largest list every dialect this
 * platform reads binds in one predicate: Oracle refuses an IN list over 1,000
 * expressions (ORA-01795), and SQL Server's 2,100 bound parameters leave room
 * for the rest of the share read beside it; SQLite, PostgreSQL and MySQL take
 * far more. The predicate write that asks these verdicts already binds its
 * whole candidate list, up to 10,000 ids, in one list of its own, so a chunk
 * never sends a longer list than the write it serves.
 */
const WRITE_VERDICT_CHUNK = 1000;

/**
 * [#25549] A grant recipient's standing in the record's organization, the one
 * recipient fact the D7 verdict reads ({@link SharingService} `inertGrantReason`).
 */
type RecipientStanding = 'external' | 'internal' | 'unknown-organization';

/** [#25549] Marks a D7 refusal that only the recipient's population caused. */
const INTERNAL_RECIPIENT_REFUSAL = Symbol.for('objectstack.sharing.internalRecipientRefusal');

/**
 * [#25549] Is `err` a grant refused because its recipient is not an external
 * member of the record's organization, on an object whose verdict the
 * recipient's population decides? The rule materialiser reads it to skip that
 * recipient and keep its pass going; every other refusal still aborts.
 */
export function isInternalRecipientRefusal(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as any)[INTERNAL_RECIPIENT_REFUSAL] === true;
}

/**
 * [#25549] Is this stored `sys_member.role` list exactly `external`? The twin of
 * plugin-auth's `isExternalMembershipRole` (this package does not depend on
 * plugin-auth): distinct, trimmed, lower-cased tokens, exactly one, `external`.
 */
function isExternalMembershipRole(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const tokens = [...new Set(raw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))];
  return tokens.length === 1 && tokens[0] === MEMBERSHIP_ROLE_EXTERNAL;
}

/**
 * [ADR-0138 D8] Recipient values `RecordShareRecipientType` no longer declares,
 * each with the refusal {@link SharingService.grant} answers when one still
 * arrives at runtime — a REST body, an untyped caller. A retired value is told
 * where its access actually lives; every other non-`user` value keeps the
 * generic refusal in `grant()`. Keyed by the value exactly as a caller sends it.
 */
const RETIRED_RECIPIENT_TYPE_REFUSALS: Readonly<Record<string, string>> = {
  guest:
    "recipientType 'guest' was removed (ADR-0138 D8) — a record share to the anonymous principal "
    + 'was never honoured, because guest access flows through the guest position and share links '
    + '(ADR-0090 D11). Expose the record through a public form or a share link instead.',
};

/** The retired-value refusal for a `recipientType` a caller sent, or `undefined`. */
function retiredRecipientTypeRefusal(value: unknown): string | undefined {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(RETIRED_RECIPIENT_TYPE_REFUSALS, value)
    ? RETIRED_RECIPIENT_TYPE_REFUSALS[value]
    : undefined;
}

/**
 * [ADR-0111 D7] The sharing-rule recipient that delivers each declared
 * non-`user` record-share value: the route {@link SharingService.grant} names
 * when it refuses one. Only a `user` row is ever written (ADR-0078), so a
 * caller who meant a set of people is sent to the sharing rule that expands
 * that set into per-user rows, spelled the way a rule spells it.
 *
 * Typed against both vocabularies, so neither can move away from it unnoticed.
 * The keys are every non-`user` `RecordShareRecipientType` member: a member
 * added there fails to compile here until it names its route. Each value is an
 * authorable `ShareRecipientType` (`spec/security`), the list the
 * `sys_sharing_rule.recipient_type` select is held equal to, so the refusal can
 * never name a recipient a rule cannot be written with (the reserved `queue`
 * included). A rule spells `group` as `team`: the ADR-0090 D3 rename, recorded
 * by the ADR-0087 entry `sharing-rule-recipient-reconcile`.
 */
const RULE_ROUTE_BY_RECORD_SHARE_RECIPIENT: Readonly<Record<
  Exclude<RecordShareRecipientType, 'user'>,
  { readonly recipientType: ShareRecipientType; readonly renamedBy?: string }
>> = {
  group: { recipientType: 'team', renamedBy: 'ADR-0090 D3' },
  position: { recipientType: 'position' },
  unit_and_subordinates: { recipientType: 'unit_and_subordinates' },
  business_unit: { recipientType: 'business_unit' },
};

/**
 * The remedy `grant()` appends to its refusal of a non-`user` `recipientType`
 * that is not retired: the sharing-rule recipient that delivers a declared
 * value, or, for a value no record share declares, that it is not one. It
 * never names a route for a value it does not know.
 */
function nonUserRecipientTypeRemedy(value: unknown): string {
  const route = typeof value === 'string'
    && Object.prototype.hasOwnProperty.call(RULE_ROUTE_BY_RECORD_SHARE_RECIPIENT, value)
    ? RULE_ROUTE_BY_RECORD_SHARE_RECIPIENT[value as keyof typeof RULE_ROUTE_BY_RECORD_SHARE_RECIPIENT]
    : undefined;
  if (route === undefined) {
    return `${JSON.stringify(value)} is not a record-share recipient type (ADR-0111 D7)`;
  }
  return `a ${value as string} recipient is delivered via a sharing rule with recipient type '${route.recipientType}'`
    + (route.renamedBy !== undefined ? `, its name since the ${route.renamedBy} rename` : '')
    + ' (ADR-0111 D7)';
}

/**
 * [ADR-0111 D7] A share a non-system caller grants is always a MANUAL share.
 * Only the platform's own paths — the sharing-rule evaluator, team and system
 * machinery, each running under a system context — write a share with another
 * `source` or with a `sourceId`.
 *
 * So the non-system path refuses, rather than rewrites, an input whose
 * `source` is present and is not `'manual'`, and an input that carries any
 * `sourceId`: a caller that sent a source learns it was not honoured. An
 * absent `source` (`undefined` or `null`, which `grant` reads as `'manual'`)
 * and an explicit `'manual'` with no `sourceId` pass unchanged.
 *
 * Called before any read or write, so a refused caller pays nothing.
 */
function assertDirectGrantIsManual(input: GrantShareInput): void {
  const source: unknown = input.source;
  if (source != null && source !== 'manual') {
    throw new Error(
      `VALIDATION_FAILED: a share granted directly is a manual share — send no source, or source 'manual' `
        + `(received ${JSON.stringify(source)}); a share with any other source is written only by the `
        + `platform's own sharing-rule, team and system paths (ADR-0111 D7)`,
    );
  }
  const sourceId: unknown = input.sourceId;
  if (sourceId != null) {
    throw new Error(
      `VALIDATION_FAILED: a share granted directly is a manual share and carries no sourceId `
        + `(received ${JSON.stringify(sourceId)}); a share with a sourceId is written only by the `
        + `platform's own sharing-rule, team and system paths (ADR-0111 D7)`,
    );
  }
}

/**
 * Owner field convention. Hard-coded to `owner_id` for MVP — the
 * sharing model in Salesforce / ServiceNow / Dynamics all assume a
 * single owner field, and customising it is a follow-up. Objects
 * without `owner_id` are treated as "unowned": for an ordinary member the
 * filters are suppressed (they fall back to OWD-public behaviour), and an
 * external member reaches a row only by a row rule (`externalNeedsRowRule`,
 * `@objectstack/core`).
 */
const OWNER_FIELD = 'owner_id';

/** [ADR-0142 D3] The ownership-queue column, injected beside `owner_id`. */
const QUEUE_FIELD = 'queue';

/**
 * Effective sharing model — collapses the authorable OWD vocabulary onto the
 * three behaviours this service enforces before "own company" is added
 * (`defaultVisibilityOf`, `@objectstack/spec/data`, splits a value; the
 * own-company part is `own-company-default.ts`):
 *   - `private`              → owner-only read + write
 *   - `public_read`          → everyone reads, owner writes
 *   - `public_read_write`    → public (no record-level filter); a DELETE
 *                              on such an object with an owner column is
 *                              still answered by ownership
 *                              ({@link ownershipDecidesDeleteOnOpenWrites})
 *   - `controlled_by_parent` → public here (scoped separately by the
 *                              security plugin's master-detail path, ADR-0055)
 *
 * [ADR-0090 D1] Secure default: a CUSTOM object (not `sys_*`, not
 * `isSystem`) that declares NO `sharingModel` resolves to **`private`** —
 * the former fall-through-to-public default silently granted org-wide
 * read/write to any C/R/U grant holder (the objectui#2348 incident).
 * System/platform objects keep their explicit ADR-0066 posture and the
 * bypass list; an unset model on them stays public as before.
 *
 * [ADR-0090 D4] The legacy aliases (`read`/`read_write`/`full`) no longer
 * parse at authoring. A stored value this function does not recognise
 * fails CLOSED to `private` (never silently public).
 */
export function effectiveSharingModel(schema: any): DefaultVisibilityBucket {
  return defaultVisibilityOf(schema).bucket;
}

/**
 * A platform (system) object: one the registry marks `isSystem`, or one named
 * with the platform's `sys_` prefix. The one spelling of that test lives in the
 * spec (`isPlatformObjectSchema`, `@objectstack/spec/data`), where the
 * default-visibility adjustment's unavailability asks it too; it is re-exported
 * here for {@link effectiveSharingModel}'s readers, the sharing-rule object
 * picker's ordering (`shareable-objects.ts`) among them.
 */
export { isPlatformObjectSchema };

/**
 * [Ruling of record 6355206139, letter B] The org-wide default THIS principal
 * meets on `object`: {@link effectiveSharingModel}, floored to owner_only for
 * an EXTERNAL principal unless a held grant's RLS speaks for the object
 * (`owdForAudience`, `@objectstack/core`).
 *
 * A `controlled_by_parent` detail is never floored here: its record access
 * derives from its master (ADR-0055) — the security plugin's master read leaf
 * and master write gate — and the master's own model already meets this floor
 * for the same principal. Flooring the detail too would refuse an external the
 * lines of a master shared to it.
 */
function owdForPrincipal(
  schema: any,
  context: ExecutionContext,
  object: string,
  opClass: 'read' | 'write',
): 'private' | 'read' | 'public' {
  const model = effectiveSharingModel(schema);
  const declared = schema?.sharingModel ?? schema?.security?.sharingModel;
  if (declared === 'controlled_by_parent') return model;
  return owdForAudience(model, context, object, opClass);
}

/**
 * [Ruling of record 7288570890, option C: 「删除统一跟着负责人走」] Does the
 * record's OWNERSHIP answer DELETE on this object although its declared model
 * opens writes? True for an object that DECLARES `sharingModel:
 * 'public_read_write'` and carries the owner column — and for nothing else.
 *
 * `public_read_write` is "everyone sees and edits": it opens the UPDATE verb
 * org-wide and says nothing about delete. Delete on an owned object belongs to
 * ownership, write DEPTH and Modify All on every owned model (ADR-0111 D3), so
 * on this one too: the owner, someone above the owner by depth and a Modify
 * All holder delete, and the platform's `created_by` floor (who typed the row
 * in) stops deciding it — {@link checkDelete}'s `allow` replaces that floor
 * and its `deny` refuses, exactly as on `private` / `public_read`.
 *
 * The DECLARATION is read, never the effective bucket: an unset model on a
 * platform table (effective `public`) and a `controlled_by_parent` detail
 * (effective `public`, written through its master, ADR-0055) keep today's
 * answer, and so does every object with no owner column, whose only row-level
 * delete gate stays the platform floor. A federated object whose `owner_id` is
 * only the platform's injected anchor ({@link hasPhantomOwnerAnchor}: no
 * storage, no `columnMap` entry) carries no owner column either: no row of it
 * has a provable owner, so it keeps today's answer too.
 */
export function ownershipDecidesDeleteOnOpenWrites(schema: any): boolean {
  const declared = schema?.sharingModel ?? schema?.security?.sharingModel;
  return declared !== 'controlled_by_parent' && declared != null && effectiveSharingModel(schema) === 'public'
    && hasOwnerField(schema) && !hasPhantomOwnerAnchor(schema);
}

/**
 * The org-wide default a WRITE of `verb` meets on `object` for this principal:
 * {@link owdForPrincipal} for the write class, except that a DELETE on an
 * object {@link ownershipDecidesDeleteOnOpenWrites} answers for meets the
 * owner-writes baseline (`'read'`) instead of the open one. An external
 * principal follows the same rule as a member (ruling of record 6355206139):
 * one the write floor already narrows to owner_only keeps `'private'`.
 */
function writeOwdForVerb(
  schema: any,
  context: ExecutionContext,
  object: string,
  verb: 'update' | 'delete',
): 'private' | 'read' | 'public' {
  const owd = owdForPrincipal(schema, context, object, 'write');
  if (owd === 'public' && verb === 'delete' && ownershipDecidesDeleteOnOpenWrites(schema)) return 'read';
  return owd;
}

/**
 * [ADR-0138 D1/D3] The anonymous principal the guest entry assembles —
 * `principalKind: 'guest'` with no user id. A system context is never one: the
 * bypass is asked first wherever this is.
 */
function isGuestPrincipal(context: ExecutionContext): boolean {
  return context?.principalKind === 'guest' && !context?.userId;
}

/**
 * [#5859 / #5852] The caller's ACTIVE ORGANIZATION as carried by an execution
 * context — the value `HierarchyScopeContext.organizationId` (the authoritative
 * tenancy field since #5858 / commit abeb3751f) must be filled with.
 *
 * Every transport puts it on `tenantId`: both HTTP entry points build their
 * context from the ONE shared authorization resolver
 * (`resolveAuthzContext`, `@objectstack/core`), which resolves
 * `tenantId = session.activeOrganizationId` on the session path and
 * `sys_api_key.organization_id` on the API-key path, and `ExecutionContext`
 * documents the field as exactly that ("Current organization/tenant ID
 * (resolved from `session.activeOrganizationId`)"). NOTHING sets
 * `organizationId` on an execution context — which is why reading that key
 * here produced a structural `null` on every real request, and every
 * hierarchy resolver ran with no organization to scope by (#5852: an ordinary
 * member `POST`ing a share on a SIBLING organization's record got 201).
 *
 * This is the PRODUCER speaking the contract's authoritative name — not a
 * consumer-side `?? tenantId` tolerance, which #5858 explicitly rules out for
 * resolvers. The identical mapping already backs the Layer-0 tenant wall in
 * `@objectstack/plugin-security` (`computeTenantLayer0Filter({ organizationId:
 * context?.tenantId })`), so the two enforcement layers now scope by the same
 * value from the same field.
 *
 * Returns `null` — never `undefined`, and never a blank string — for "no active
 * organization": the contract types the field as `string | null`, and `null` is
 * the value a resolver's fail-closed obligation is written against.
 */
function activeOrganizationId(context: ExecutionContext): string | null {
  const org = context?.tenantId;
  return typeof org === 'string' && org.trim() !== '' ? org : null;
}

/**
 * [commit 3f64fe6c6] What `SharingService.recordOrganization` found — three answers the
 * direct-grant path treats differently, so they are typed apart rather than
 * collapsed into one `null`. `none` (no tenant column, record gone, or an
 * organization-less row) earns the acting session's organization as the
 * fallback; `read-failed` earns nothing: the record's organization is
 * UNKNOWN, not absent, and the session's may not be it — the BLOCKING finding
 * of this change's 2026-09-02 contract review, where the two collapsed into
 * one `null` and a transient read failure stamped the session's organization
 * on a permission-boundary column.
 */
type RecordOrganizationReading =
  | { readonly kind: 'organization'; readonly organizationId: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'read-failed' };

const NO_RECORD_ORGANIZATION: RecordOrganizationReading = { kind: 'none' };
const RECORD_ORGANIZATION_READ_FAILED: RecordOrganizationReading = { kind: 'read-failed' };

function hasOwnerField(schema: any): boolean {
  return Boolean(schema?.fields && OWNER_FIELD in schema.fields);
}

/**
 * [ADR-0142 D3] Does the object carry the platform's own `queue` column, with
 * storage behind it? Provenance, not presence: the column is injected on
 * exactly the `ownership: 'user'` objects (a declared `queue` on one of those
 * is refused at registration), and on an ADR-0015 federated object the
 * injected column has no storage, so a predicate over it could never resolve.
 */
function hasQueueColumn(schema: any): boolean {
  if (!schema?.fields || !(QUEUE_FIELD in schema.fields)) return false;
  return resolveInjectedColumnProvenance(schema, QUEUE_FIELD) === 'injected-provisioned';
}

/** [#26180] No pending approval grants a read: the fail-closed answer. */
const NO_APPROVAL_GRANTS: ReadonlyMap<string, readonly string[]> = new Map();

/**
 * [ADR-0155 ② ruled R2] The recipient of the leaf {@link SharingService.shareGrantsInertReason}
 * builds only to ask the engine which of D4's classes an object's share arm
 * falls in. The recognition reads the leaf's object and its inner table, never
 * its recipient, and this leaf is never placed in a scope or handed to any
 * evaluator, so no principal's id is needed or used.
 */
const SHARE_ARM_CLASS_PROBE_RECIPIENT = 'share-arm-class-probe';

/**
 * [#8418] The one WARN line a write gate emits when it refuses because the
 * ownership fast-path was defeated by a FEDERATED object's phantom `owner_id`
 * anchor.
 *
 * Ruled on #8418 (2026-08-13 14:22Z, option C): the verdict is UNCHANGED —
 * `checkEdit` / `checkDelete` stay fail-closed exactly as shipped — and what is
 * added is this diagnostic, so the refusal stops being invisible. Nothing about
 * the adjudication reads this constant; removing it would change no verdict.
 *
 * ## Why this refusal was the silent one
 *
 * Every other unresolvable write gate in this class reaches
 * {@link SharingService.writeGateFailClosed}, which logs. This one never does,
 * and the reason is one rung of the SQL driver's recovery ladder: when a query's
 * `fields` names a column the remote table lacks, the driver DISCARDS the whole
 * projection and re-runs `select('*')` rather than raising, so
 * {@link SharingService.matchesOwnerScope} gets a perfectly good row that simply
 * has no `owner_id` key. No throw ⇒ no `catch` ⇒ no log; `owner == null` ⇒
 * `false` ⇒ `deny`. The operator sees a bare 403 and there is no trace of it
 * anywhere on the server.
 *
 * WARN, not INFO: unlike #6783's system-write skip — which is correct and
 * self-healing, hence INFO — this names a deployment that cannot work as
 * authored. Every principal at every write DEPTH is refused (`org` included:
 * the null-owner short-circuit runs before the scope is consulted), and only a
 * `modifyAllRecords` holder can still write. The remedies are the operator's:
 * declare the real remote `owner_id` column, or put the object under a sharing
 * model that does not scope by owner.
 *
 * It is a statement about the ANCHOR, not about the row or the caller — see
 * {@link SharingService.notePhantomAnchorWriteDeny} for why that fixes the
 * dedup key.
 */
export const PHANTOM_ANCHOR_WRITE_DENY_NOTICE =
  '[sharing] write refused: the owner column on this federated object is the platform ' +
  'injected anchor, not a remote column, so ownership can never match; ' +
  'declare the real remote owner column or change the sharing model';

/**
 * [ADR-0057] The provider of the `hierarchy-security` capability, read from the
 * capability registry so the notices name the package the platform names for
 * the token.
 */
const HIERARCHY_SECURITY_PROVIDER =
  PLATFORM_CAPABILITY_PROVIDERS['hierarchy-security'].package;

/**
 * [ADR-0057] Logged ONCE per service instance (one per boot), the first time a
 * hierarchy scope (`own_and_reports` / `unit` / `unit_and_below`) is asked for
 * while no `hierarchy-scope-resolver` service is registered — the moment
 * {@link SharingService.resolveOwnerScopeIds} falls back to owner-only. A
 * functional degradation (the scope is narrower, nothing is lost), hence WARN.
 * `SharingServicePlugin` hands the service its own resolver, or the one a
 * distribution registers. So this is the line of a host that builds the service
 * itself without one, and of a distribution's resolver that could not be built:
 * the error `hierarchy-wiring.ts` logs before it names that cause.
 */
export const HIERARCHY_RESOLVER_ABSENT_NOTICE =
  '[sharing] hierarchy scope NOT widened: this service was given no hierarchy resolver, ' +
  'so the hierarchy scopes (`own_and_reports`, `unit`, `unit_and_below`) behave as owner-only. ' +
  `Mount SharingServicePlugin of ${HIERARCHY_SECURITY_PROVIDER}, which brings one, to widen them. ` +
  'Logged once per boot.';

/**
 * [#27662] The second silent cause of the same refusal: a federated object
 * whose owner column is NOT the phantom anchor — the author mapped a remote
 * column onto `owner_id` through `external.columnMap`, or declared `owner_id`
 * outright — served by a driver that returns rows with no `owner_id` key at
 * all. A plugin driver that does not apply `columnMap` is the measured case: it
 * answers with the remote column's own name, so the pre-image has no owner, and
 * every member write is refused exactly as on a phantom anchor (fail closed,
 * correct). Since #27425 took the mapped class out of
 * {@link hasPhantomOwnerAnchor}, {@link PHANTOM_ANCHOR_WRITE_DENY_NOTICE} no
 * longer fires for it, and its wording ("injected anchor") would be wrong if it
 * did — the metadata is right here, the driver is what drops the column.
 *
 * Keyed on the row, not on which of the two declarations the author used: an
 * absent key is the one fact both share, and a present `null` (an ordinary
 * owner-less row over a driver that DOES serve the column) stays silent.
 */
export const UNSERVED_OWNER_WRITE_DENY_NOTICE =
  '[sharing] write refused: the driver returned no value for the owner column this ' +
  'federated object maps (external.columnMap) or declares, so ownership can never match; ' +
  'use a driver that serves the mapped owner column or change the sharing model';

/**
 * [ADR-0111 D2] The narrow slice of `ISecurityService` the management gate
 * needs — kept structural so unit tests can pass a stub and so a deployment
 * without `@objectstack/plugin-security` degrades to owner-only (fail closed).
 */
export interface SharingSecurityProbe {
  hasWriteBypass?(object: string, context: unknown): Promise<boolean>;
  /**
   * [#5493] `ISecurityService.checkAuthoredRowWrite` — "does an APP-AUTHORED
   * row-level policy admit this row for this write operation, on its own, with
   * the platform's ownership floor taken out?"
   *
   * Read by {@link SharingService.probeAuthoredRowWrite} so the write gate can
   * DEFER instead of hard-refusing a by-id write that a declared widener
   * admits. Structural on purpose, exactly like the two members above: this
   * plugin does not depend on `@objectstack/plugin-security`, it declares the
   * slice it probes.
   *
   * `admit` is EVIDENCE, never authorization — it says a declared policy speaks
   * for this row, not that the write is permitted. Every other outcome
   * (`abstain`, an absent method, an absent service, a throw) is one
   * instruction: keep today's refusal.
   */
  checkAuthoredRowWrite?(
    object: string,
    recordId: string,
    operation: AuthoredRowWriteOperation,
    context?: unknown,
  ): Promise<AuthoredRowWriteVerdict>;
  /**
   * [#37535, ruling record 7190344023 (2a)] `ISecurityService.getAuthoredRowWriteFilter`
   * — the filter-shaped twin of the verdict above: the rows the caller's
   * APP-AUTHORED row-level policies admit for a write operation, the platform
   * ownership floor taken out. Read by
   * {@link SharingService.probeAuthoredRowWriteFilter} so the bulk write scope
   * can be WIDENED by OR, verb for verb, to the rows the by-id deferral above
   * reaches. Structural on purpose, as the verdict is.
   *
   * Evidence, never authorization; every answer that is not a filter (none, an
   * absent method or service, a throw) is one instruction: keep today's scope.
   */
  getAuthoredRowWriteFilter?(
    object: string,
    operation: AuthoredRowWriteOperation,
    context?: unknown,
  ): Promise<unknown>;
  /**
   * [ADR-0111 D1 DEPTH] The caller's effective WRITE scope on `object`
   * (`own` / `own_and_reports` / `unit` / `unit_and_below` / `org`), resolved
   * from their permission sets exactly as the CRUD middleware resolves it.
   * Used by {@link SharingService.canManageShares} to let a hierarchy manager
   * manage shares on records they can write by DEPTH. Fails closed to `own`.
   */
  resolveWriteScope?(
    object: string,
    context: unknown,
  ): Promise<'own' | 'own_and_reports' | 'unit' | 'unit_and_below' | 'org'>;
  /**
   * [ADR-0111 D1 DEPTH] The whole depth that scope names, with the units it
   * applies in (`ISecurityService.resolveWriteDepth`). Asked instead of
   * {@link resolveWriteScope} where the service has it. Fails closed to `own`.
   */
  resolveWriteDepth?(object: string, context: unknown): Promise<RecordDepth>;
  /**
   * [ADR-0111 D8 rule 1 — the capability hard stop] `ISecurityService.explain`,
   * a declared (not optional) contract method, read here for ONE layer of its
   * declared report: `required_permissions`, the ADR-0066 D3 capability
   * AND-gate. The explain engine computes that layer with the middleware's own
   * capability fold, so its `denies` is the refusal the read gate throws.
   * Used by {@link SharingService.canMintWithoutVisibility} only. Absent while
   * the service is present, a throw, or a report that does not carry the layer
   * answers as a refusal.
   */
  explain?(
    request: ExplainAccessRequest,
    callerContext?: unknown,
  ): Promise<Pick<ExplainDecision, 'layers'>>;
}

/** [#5103] The table whose orphans this service owns. */
const RECORD_SHARE_SWEEP_SUBJECT = {
  table: 'sys_record_share',
  noun: 'share',
  issue: 'every share on a deleted record goes, whatever its source, so a reused record id cannot inherit it',
} as const;

/**
 * [ADR-0105 D1 / #5859] The narrow slice of the `tenancy` service the
 * organization gate needs — the deployment's posture, i.e. whether an
 * organization wall is enforced at all. Kept structural (and identical in shape
 * to what `SecurityPlugin` reads) so a stack without `@objectstack/plugin-auth`
 * needs no adapter, and so a unit test can state a posture without a kernel.
 */
export interface SharingTenancyProbe {
  /** `single` | `group` | `isolated` (the legacy `multi` spelling normalizes). */
  readonly posture?: TenancyPosture | string;
  /** Pre-ADR-0105 shape: "is the hard organization wall on?" */
  readonly isolationActive?: boolean;
  /** The one organization of an installation without a wall between organizations. */
  defaultOrgId?(): Promise<string | null>;
}

/**
 * [#26180 · ruling 6429330267, letter A] The one member of the `approvals`
 * service the read filter asks: the records of an object the caller may READ
 * because a pending approval step waits on them (record id → the pending
 * request ids that grant it). Structural, as {@link SharingSecurityProbe} is:
 * this plugin does not depend on `@objectstack/plugin-approvals`, it declares
 * the slice it reads, and a stack without approvals grants nothing.
 */
export interface SharingApprovalReadProbe {
  pendingApproverReadGrants?(
    object: string,
    context: ExecutionContext,
  ): Promise<ReadonlyMap<string, readonly string[]>>;
}

export interface SharingServiceOptions {
  engine: SharingEngine;
  /**
   * Further object names that bypass record sharing, beside the platform's own
   * ({@link DEFAULT_BYPASS_OBJECTS}). An entry bypasses only an object with no
   * owner field; on an owned object it removes nothing (`bypass-objects.ts`).
   */
  bypassObjects?: string[];
  /**
   * [ADR-0057] Late-bound lookup for the hierarchy-scope resolver. The plugin
   * answers a distribution's own (`hierarchy-scope-resolver` service) when there
   * is one, else the platform's (`hierarchy/hierarchy-wiring.ts`). Absent or
   * null → a hierarchy scope fails closed to owner-only.
   */
  hierarchyResolver?: () => IHierarchyScopeResolver | null | undefined;
  /**
   * [ADR-0111 D1/D2] Late-bound lookup for the `security` service, probed for
   * the super-user write bypass (`modifyAllRecords`) in
   * {@link SharingService.canManageShares}. Absent / throwing / returning
   * null → management authority fails CLOSED to owner-only.
   *
   * [#5493] The SAME handle carries the authored-row-write verdict read by
   * {@link SharingService.probeAuthoredRowWrite} — one late binding, two
   * probes, so a deployment cannot end up with one of them wired and the other
   * not. Both fail closed on absence, in their own directions.
   */
  securityService?: () => SharingSecurityProbe | null | undefined;
  /**
   * [ADR-0105 D1 / #5859] Late-bound lookup for the `tenancy` service — the
   * single source of truth for which posture is IN FORCE. Read ONLY to decide
   * whether a missing authoritative organization must refuse a hierarchy scope
   * (see {@link SharingService.organizationScopeRequired}).
   *
   * Absent / throwing / posture-less → the gate assumes a WALLED deployment and
   * refuses: an unresolvable posture must not be read as "no wall, carry on".
   */
  tenancy?: () => SharingTenancyProbe | null | undefined;
  /**
   * [ADR-0142 D3] The ownership-queue service, resolved at use. A record whose
   * `owner_id` is empty and whose `queue` names a queue the caller belongs to
   * is readable and editable by the caller — the access path's fifth basis.
   * Absent, no record sits anywhere: the basis fails closed.
   */
  ownershipQueues?: () => Pick<IOwnershipQueueService, 'queuesOf' | 'isMember'> | null | undefined;
  /**
   * [#26180] Late-bound lookup for the `approvals` service, asked by
   * {@link SharingService.buildReadFilter} for the records a pending approver
   * may read. Absent / throwing / returning null → no approval grant: the
   * filter is the owner-match and the record shares, as without approvals.
   */
  approvals?: () => SharingApprovalReadProbe | null | undefined;
  /** [#5103] Optional logger for the record-delete cascade / orphan sweep. */
  logger?: {
    info?: (msg: any, ...rest: any[]) => void;
    /**
     * The GUARANTEED fallback channel (#9754, ruled on #10556). `error` stays
     * optional — hosts do inject reduced sinks — so `warn` is where a
     * durability report lands when `error` is absent, and a fallback that may
     * itself be missing is not a fallback. Call sites keep the
     * `logger?.warn?.(…)` spelling as the backstop for hosts the TYPE cannot
     * reach; `SweepLogger` in plugin-email's `outbox-sweep.ts` carries the full
     * reasoning and the measurement.
     *
     * ⚠️ This member is REQUIRED, and `SharingServiceOptions` is PUBLICLY EXPORTED
     * from this package's `index.ts` — so a host passing `{ info, error }`
     * compiled before this landed and does not after. That break is declared,
     * shipped `minor`, and named in the changeset (maintainer ruling
     * 2026-08-24, #10556 limb (c)).
     */
    warn: (msg: any, ...rest: any[]) => void;
    error?: (msg: any, ...rest: any[]) => void;
    debug?: (msg: any, ...rest: any[]) => void;
  };
}

/**
 * [ADR-0111 D1] What `SharingService.ownerOrBypass` concluded about a record:
 * the caller owns it or holds the Modify-All bypass (`admit`), there is
 * nothing to decide on (`refuse`), or neither branch applies and the record's
 * `owner` is handed on to the DEPTH branch (`undecided`).
 */
type OwnerOrBypassVerdict =
  | { readonly kind: 'admit' }
  | { readonly kind: 'refuse' }
  | { readonly kind: 'undecided'; readonly owner: unknown };

/**
 * Default `ISharingService` implementation.
 *
 * Stores every grant in `sys_record_share`. The plugin layer registers
 * an engine middleware that calls `buildReadFilter` / `canEdit` so that
 * neither this class nor its callers need to know about middleware
 * plumbing.
 */
export class SharingService implements ISharingService {
  private readonly engine: SharingEngine;
  /** The platform's own bypass entries ({@link DEFAULT_BYPASS_OBJECTS}). */
  private readonly defaultBypassObjects: ReadonlySet<string>;
  /** The author's further entries; each bypasses only an object with no owner ({@link bypasses}). */
  private readonly authorBypassObjects: ReadonlySet<string>;
  /** Owned objects whose author bypass entry has been reported disregarded, once each. */
  private readonly ownedBypassNotified = new Set<string>();
  private readonly hierarchyResolver?: () => IHierarchyScopeResolver | null | undefined;
  private readonly securityService?: () => SharingSecurityProbe | null | undefined;
  private readonly tenancy?: () => SharingTenancyProbe | null | undefined;
  private readonly ownershipQueues?: SharingServiceOptions['ownershipQueues'];
  private readonly approvals?: () => SharingApprovalReadProbe | null | undefined;
  private readonly logger?: SharingServiceOptions['logger'];

  /**
   * [ADR-0142 D3] `current_user.queues`, resolved once per request context:
   * the same context object is threaded through every gate one operation
   * touches, so a find and its per-record checks resolve membership once.
   */
  private readonly callerQueueMemo = new WeakMap<object, Promise<string[]>>();

  /**
   * [#8418] Objects that have already reported {@link
   * PHANTOM_ANCHOR_WRITE_DENY_NOTICE}.
   *
   * Keyed by OBJECT NAME and nothing else, which is the whole design of the
   * dedup and follows #6783's `notified` latch. The condition being reported is
   * a property of the object's REGISTERED SCHEMA — the platform injected an
   * `owner_id` into a federated object whose storage it never provisioned — so
   * it is identical for every row and every caller, and it cannot change while
   * that schema is registered. Keying by record would emit one line per row of
   * a bulk write, and keying by caller would multiply one misconfiguration by
   * the principal count; both trade silence for noise, which is the same defect
   * wearing a different symptom (#6783 states this reasoning for its own line).
   *
   * Scoped to the service instance, the analogue of #6783's binding generation:
   * the latch re-arms when the service is rebuilt, so a redeployed schema gets
   * its own line rather than inheriting this instance's silence.
   */
  private readonly phantomAnchorNotified = new Set<string>();

  /**
   * [ADR-0057] Has {@link HIERARCHY_RESOLVER_ABSENT_NOTICE} been logged?
   *
   * One boolean per service instance. The plugin builds ONE service at
   * `kernel:ready`, so this is once per boot, while the fallback it reports
   * runs on every read, write and share-management gate. The condition is a
   * property of the composition, not of the caller or the object, so no key
   * finer than the instance adds anything but repeats. Set only when the
   * fallback is TAKEN: an app that never asks for a hierarchy scope logs
   * nothing. It records no verdict — the resolver is still looked up on every
   * call, so the returned ids never depend on it.
   */
  private hierarchyResolverAbsenceNoted = false;
  /** [ADR-0090 Addendum] Has {@link HIERARCHY_RESOLVER_DEPTH_LEGS_NOTICE} been logged? One line per boot. */
  private hierarchyResolverDepthLegsNoted = false;
  /** [ADR-0168 D3.1] What an object's default visibility gives the people of a record's company. */
  private readonly ownCompany: OwnCompanyDefault;

  constructor(options: SharingServiceOptions) {
    this.engine = options.engine;
    this.hierarchyResolver = options.hierarchyResolver;
    this.securityService = options.securityService;
    this.tenancy = options.tenancy;
    this.ownershipQueues = options.ownershipQueues;
    this.approvals = options.approvals;
    this.logger = options.logger;
    this.ownCompany = new OwnCompanyDefault({ engine: this.engine, tenancy: this.tenancy, logger: this.logger });
    this.defaultBypassObjects = new Set(DEFAULT_BYPASS_OBJECTS);
    this.authorBypassObjects = new Set(
      (options.bypassObjects ?? []).filter((name) => !this.defaultBypassObjects.has(name)),
    );
  }

  /**
   * Does record sharing skip `object`? A platform entry always; an author
   * entry only while the object's registered schema resolves and carries no
   * owner field, judged on every call (`bypass-objects.ts`).
   */
  private bypasses(object: string): boolean {
    if (this.defaultBypassObjects.has(object)) return true;
    if (!this.authorBypassObjects.has(object)) return false;
    const schema = typeof this.engine.getSchema === 'function' ? this.engine.getSchema(object) : undefined;
    if (!schema) return false;
    if (!hasOwnerField(schema)) return true;
    if (!this.ownedBypassNotified.has(object)) {
      this.ownedBypassNotified.add(object);
      this.logger?.warn?.(ownedObjectBypassDisregardedNotice(object), { object });
    }
    return false;
  }

  /**
   * The author bypass entries that name a registered object with an owner
   * field, sorted: the instrument of the sharing plugin's boot refusal
   * (`bypass-objects.ts`).
   */
  ownedAuthorBypassEntries(): string[] {
    if (typeof this.engine.getSchema !== 'function') return [];
    const owned: string[] = [];
    for (const object of this.authorBypassObjects) {
      const schema = this.engine.getSchema(object);
      if (schema && hasOwnerField(schema)) owned.push(object);
    }
    return owned.sort();
  }

  /**
   * Build a `FilterCondition` restricting `find` to records the caller
   * may see. Returns `null` when no filter should be applied.
   */
  async buildReadFilter(
    object: string,
    context: ExecutionContext,
  ): Promise<unknown | null> {
    if (this.shouldBypass(object, context)) return null;

    const schema = this.engine.getSchema?.(object);
    if (!schema) return null;
    // [ADR-0138 D3 item 6, as the maintainer's ruling C amends it — comment
    // 6148183570 on #23266] The GUEST never takes the OWD branch below: not the
    // object's `sharingModel` (a `public_read` or `public_read_write` object, a
    // `controlled_by_parent` detail), and not its owner-less fall-through,
    // which reads as OWD-public. `externalSharingModel` is not
    // read here for anyone (#23268). The guest owns nothing (ADR-0138 D1), so
    // it reaches rows only through share links — and a link is redeemed at its
    // own door, which checks the token and `publicSharing.eligibility` and
    // reads the one linked record itself (`share-link-routes.ts`), never
    // through this filter. So for the guest, on every object record sharing
    // scopes, the answer is deny-all, whatever its bound sets admit at the
    // object level.
    if (isGuestPrincipal(context)) return { id: '__deny_all__' };
    // An external member reads a record without an owner only by a row rule. A
    // pending approval step still shows its approver the record it waits on.
    if (externalNeedsRowRule(schema, context, object, 'read')) return this.pendingApprovalRowsOnly(object, context);
    // [Ruling of record 6355206139, letter B] The EXTERNAL rung's OWD floor:
    // for an external principal the object's org-wide default is owner_only
    // unless a held grant's RLS speaks for the object ({@link owdForPrincipal})
    // — so a `public_read` / `public_read_write` object
    // answers it the rows it owns and the rows shared to it, and the OWD
    // baseline never widens it.
    if (owdForPrincipal(schema, context, object, 'read') !== 'private') return null;
    if (!hasOwnerField(schema)) return null;
    if (!context.userId) {
      // Authenticated context with no user id is a degenerate case
      // (e.g. anonymous API key). Restrict to nothing rather than
      // accidentally leaking owner-only data.
      return { id: '__deny_all__' };
    }

    // [ADR-0057 D1] Access DEPTH widens the owner-match for this grant:
    // own → [me], unit → my BU members, unit_and_below → my BU subtree, org →
    // no owner filter. Sharing grants are still OR-ed in on top (additive).
    //
    // [#7136] This cast SURVIVES the annotation widening, on purpose. Unlike
    // `userId` / `tenantId`, `__readScope` and `__writeScope` are not fields of
    // `ExecutionContext` at all: they are private keys plugin-security's
    // middleware stamps onto the context it forwards
    // (`security-plugin.ts` — `sc.__readScope = …`). So the cast is not
    // residue of the narrow contract and is NOT deletable; it lives in the one
    // accessor every reader of a stamp uses (`record-depth-stamp.ts`). ⛔ Nor is
    // the fix to declare them on the envelope — that would publish a middleware
    // seam as authorable, client-supplied vocabulary.
    const readDepth = stampedReadDepth(context);
    if (readDepth.scope === 'org') return null;
    // [#27425] …and an `owner_id` the REGISTRY injected into a FEDERATED object
    // proves nothing about the remote row: the platform provisions no storage
    // for it, so whether any column answers to `owner_id` is up to the driver
    // (a remote column of that name, or a plugin driver returning it on its
    // own), and nothing declared says so. #7858 read that as "ownership
    // contributes nothing" and returned `null` — every row to every member, on
    // the object whose author chose `private`. The scope NARROWS instead: no
    // owner predicate can be proven, so the owner arm admits nothing, and share
    // rows are not consulted either (a grant on such an object is refused as
    // inert, see `inertGrantReason`). The pending-approval arm stays: it is an
    // id list the approvals service vouches for, not an owner read. `org` above
    // never reads the owner column, so it is unchanged. A federated object that
    // DECLARES its owner column keeps ordinary scoping, and every local object
    // is untouched; see `federated-phantom-anchors.ts`.
    if (hasPhantomOwnerAnchor(schema)) return this.pendingApprovalRowsOnly(object, context);
    // [ADR-0168 D3.1] Asked first: where own company reads as everyone, there is no scope to build.
    const ownCompany = await this.ownCompany.reach(schema, context, 'read');
    if (ownCompany === 'every') return null;
    const ownerIds = await this.resolveOwnerScopeIds(context, readDepth);
    const ownerMatch: Record<string, unknown> = ownerIds.length === 1
      ? { [OWNER_FIELD]: ownerIds[0] }
      : { [OWNER_FIELD]: { $in: ownerIds } };

    // [ADR-0142 D3] Beside the owner match: the records sitting in a queue the
    // caller belongs to.
    const queueMatch = await this.queueSittingMatch(schema, context);
    // [ADR-0117 D6] The `company` depth goes by the record's company, so it is
    // an arm of its own beside the owners.
    const disjuncts: unknown[] = [ownerMatch, ...companyDepthArms('read', readDepth), ...ownCompanyArms(ownCompany)];
    if (queueMatch) disjuncts.push(queueMatch);
    // [ADR-0155 D3] The records shared to the caller, as the share-grant leaf:
    // the engine hands it to the driver, which evaluates it as a semi-join on
    // `sys_record_share` under the fixed predicate (object, `user`, the
    // caller), so EVERY grant counts, whatever their number, and no grant is
    // read into memory here. It replaces the id list this read used to bind,
    // which stopped at 5,000 grants and dropped the rest without a word. Always
    // present on a sharing-scoped read, whether or not the caller holds a
    // grant (the statement does not depend on the grant count), except where
    // share grants do not count on the object at all (② ruled R2,
    // {@link shareGrantsInertReason}).
    if (this.shareGrantsInertReason(object) === null) {
      disjuncts.push({ id: { $in: SharedRecordIds.read(object, context.userId) } });
      // [ADR-0170 D3] …and the records a rule shared with one of the caller's
      // business units, matched on units read for this one operation: absent
      // for a caller in no unit, whose scope is then the one above, unchanged.
      disjuncts.push(...(await unitShareArms(this.engine, new CallerUnits(this.engine, this.logger), {
        object, userId: context.userId,
      })));
    }
    // [#26180] …and the records a pending approval step waits on the caller
    // for: READ only (it answers nothing on a write's behalf), only while the
    // step is pending, never across organizations — the approvals service's rules.
    // [ADR-0155 D3] A disjunct of its own: the approvals service vouches for
    // these ids, and they are never share grants.
    const approvalIds = [...(await this.pendingApproverReadGrants(object, context)).keys()];
    if (approvalIds.length > 0) disjuncts.push({ id: { $in: approvalIds } });
    // [ADR-0139 D7] …and, for `sys_task` and `sys_note`, the rows whose
    // primary record the caller may read: one arm per parent object, the
    // record's leaf inside it (`primary-record-read-arm.ts`). READ only. A
    // failure to obtain the parents throws: the scope fails, ⛔ never served
    // without its arms.
    disjuncts.push(...(await primaryRecordReadArms(this.engine, object, context)));
    return disjuncts.length === 1 ? ownerMatch : { $or: disjuncts };
  }

  /** The records a pending approval step waits on the caller for, and nothing else. */
  private async pendingApprovalRowsOnly(object: string, context: ExecutionContext): Promise<unknown> {
    const approvalIds = [...(await this.pendingApproverReadGrants(object, context)).keys()];
    return approvalIds.length > 0 ? { id: { $in: approvalIds } } : { id: '__deny_all__' };
  }

  /**
   * [#26180] The pending approval requests that grant the caller READ of
   * `recordId` — what `explain` names ("via approval request N") beside the
   * record's shares. The same answer {@link buildReadFilter} ORs in, so the two
   * cannot disagree; empty where the filter would grant nothing.
   */
  async listApprovalReadGrants(object: string, recordId: string, context: ExecutionContext): Promise<string[]> {
    return [...((await this.pendingApproverReadGrants(object, context)).get(String(recordId)) ?? [])];
  }

  /**
   * [ADR-0168 D3.1] Does the object's default visibility admit the caller to
   * `recordId` for the company it is marked with? `every` where own company
   * reads as everyone (fewer than two companies), `null` for no. What `explain`
   * names; the gates ask the same arm.
   */
  async ownCompanyDefaultAdmits(
    object: string,
    recordId: string,
    context: ExecutionContext,
    opClass: 'read' | 'write',
  ): Promise<'company' | 'every' | null> {
    const schema = this.engine.getSchema?.(object);
    if (!schema || this.shouldBypass(object, context) || !hasOwnerField(schema)) return null;
    const reach = await this.ownCompany.reach(schema, context, opClass);
    if (reach === null || reach === 'every') return reach;
    const rowOf = await this.readWriteVerdictRows(object, [recordId], ['id', ...ownCompanyColumns(schema)]);
    return ownCompanyAdmits(reach, rowOf(recordId)) ? 'company' : null;
  }

  /**
   * [#26180] The `approvals` service's answer for this read, failing CLOSED:
   * no service, no member, a delegated (on-behalf-of) principal, or a read that
   * throws all grant nothing, and the read goes on with the owner-match and the
   * record shares alone. The grant is the person's own, as they act themselves:
   * an agent acting on their behalf is not on the slate, and its read is never
   * widened by the delegator's grants (ADR-0090 D10).
   *
   * ⛔ Nothing inside `askedByAWrite` either (core; its doc names who
   * asks there): that question is answered as if no step waited on the caller.
   */
  private async pendingApproverReadGrants(
    object: string,
    context: ExecutionContext,
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    if (!context?.userId || context.onBehalfOf?.userId || isAskedByAWrite()) return NO_APPROVAL_GRANTS;
    let probe: SharingApprovalReadProbe | null | undefined;
    try {
      probe = this.approvals?.();
    } catch {
      return NO_APPROVAL_GRANTS;
    }
    if (!probe || typeof probe.pendingApproverReadGrants !== 'function') return NO_APPROVAL_GRANTS;
    try {
      return (await probe.pendingApproverReadGrants(object, context)) ?? NO_APPROVAL_GRANTS;
    } catch (e) {
      this.logger?.warn?.(
        `[sharing] the pending approver's read of '${object}' could not be resolved — granting none `
          + `(fail-closed): an approver on a pending step reads only what their own grants reach until it resolves`,
        { object, userId: context.userId, error: e instanceof Error ? e.message : String(e) },
      );
      return NO_APPROVAL_GRANTS;
    }
  }

  /**
   * Build a `FilterCondition` restricting a **bulk** (multi-row) write to the
   * records the caller may edit — the write analogue of {@link buildReadFilter}.
   * Single-id writes are gated by {@link canEdit}; a `update({multi:true})` /
   * `deleteMany` has no single id, so without this filter it would touch every
   * matching row regardless of ownership (#2982). Returns `null` when no
   * restriction applies (system/bypass, public objects, no owner field; an
   * external member with no row rule edits no row of an object without one).
   *
   * Editable-set = owner-match (widened by write DEPTH) OR records shared to
   * the caller, or by a rule to one of the caller's business units, at a
   * {@link WRITE_ACCESS_LEVELS} level. Unlike reads, this
   * applies to BOTH `private` and `read` (public_read) models — public_read is
   * read-open but write-owned; only a fully `public` object is write-open,
   * and a DELETE on an owned `public_read_write` object is owner-scoped like
   * `public_read` ({@link ownershipDecidesDeleteOnOpenWrites}).
   */
  async buildWriteFilter(
    object: string,
    context: ExecutionContext,
    verb: 'update' | 'delete' = 'update',
  ): Promise<unknown | null> {
    if (this.shouldBypass(object, context)) return null;

    const schema = this.engine.getSchema?.(object);
    if (!schema) return null;
    // The write half of the read filter's row-rule condition.
    if (externalNeedsRowRule(schema, context, object, 'write')) return { id: '__deny_all__' };
    // [Ruling of record 6355206139] The write half of the EXTERNAL OWD floor
    // (see buildReadFilter): a `public_read_write` object is not write-open to
    // an external unless a held grant's RLS speaks for it.
    // [Ruling of record 7288570890] Per verb: a bulk DELETE on an owned
    // `public_read_write` object is scoped to the owner/DEPTH set below.
    if (writeOwdForVerb(schema, context, object, verb) === 'public') return null;
    if (!hasOwnerField(schema)) return null;
    if (!context.userId) {
      // Authenticated but principal-less → edit nothing (fail closed),
      // mirroring buildReadFilter's degenerate-context handling.
      return { id: '__deny_all__' };
    }

    // Middleware-stamped, not a field of the envelope — see buildReadFilter().
    const writeDepth = stampedWriteDepth(context);
    if (writeDepth.scope === 'org') return null;
    // [#27425] The write half of the read filter's phantom-anchor narrowing.
    // `null` here (#7858) let a bulk `update`/`delete` touch every row while the
    // single-record gates refuse each one (`matchesOwnerScope` reads no owner);
    // the bulk scope admits nothing either, and no share row is consulted.
    if (hasPhantomOwnerAnchor(schema)) return { id: '__deny_all__' };
    // [ADR-0168 D3.1] The update arm only: a default opens no delete.
    const ownCompany = verb === 'update' ? await this.ownCompany.reach(schema, context, 'write') : null;
    if (ownCompany === 'every') return null;
    const ownerIds = await this.resolveOwnerScopeIds(context, writeDepth);
    const ownerMatch: Record<string, unknown> = ownerIds.length === 1
      ? { [OWNER_FIELD]: ownerIds[0] }
      : { [OWNER_FIELD]: { $in: ownerIds } };

    // [ADR-0111 D3] The verb boundary applied to BULK writes: a share widens
    // which rows a principal may *edit*, never which they may *delete*. So a
    // `delete({multi:true})` scopes to the owner/DEPTH set ALONE — the shared
    // record ids are NOT OR-ed in, exactly as the single-id `canDelete` gate
    // drops the share branch. Update keeps the share widening.
    // [ADR-0117 D6] The `company` depth is part of that DEPTH set.
    const companyArms = companyDepthArms('write', writeDepth);
    if (verb === 'delete') return companyArms.length > 0 ? { $or: [ownerMatch, ...companyArms] } : ownerMatch;

    // [ADR-0142 D3] The update arm only: a queue member edits what sits in the
    // queue and deletes none of it (rows, never verbs — the delete arm above
    // returned before this line).
    const queueMatch = await this.queueSittingMatch(schema, context);
    const disjuncts: unknown[] = [ownerMatch, ...companyArms, ...ownCompanyArms(ownCompany)];
    if (queueMatch) disjuncts.push(queueMatch);
    // [ADR-0155 D3, ③ ruled A] The records shared to the caller at a
    // {@link WRITE_ACCESS_LEVELS} level, as the leaf's write form: the engine
    // admits it in the `where` of a predicate `update` only, and the driver
    // evaluates it in each of that update's statements, the prior-row read and
    // the write. Uncapped, like the read form; absent where share grants do
    // not count on the object (② ruled R2).
    if (this.shareGrantsInertReason(object) === null) {
      disjuncts.push({ id: { $in: SharedRecordIds.write(object, context.userId, WRITE_ACCESS_LEVELS) } });
      // [ADR-0170 D4] The unit rows at the same levels, as in the read scope.
      disjuncts.push(...(await unitShareArms(this.engine, new CallerUnits(this.engine, this.logger), {
        object, userId: context.userId, accessLevels: WRITE_ACCESS_LEVELS,
      })));
    }
    return disjuncts.length === 1 ? ownerMatch : { $or: disjuncts };
  }

  /**
   * [ADR-0142 D3] The queue names the caller belongs to in the active
   * organization — `current_user.queues` — memoised on the request context.
   * `[]` with no queue service, no user, or for the guest; a failed
   * resolution is `[]` too (the basis fails closed).
   */
  callerQueues(context: ExecutionContext): Promise<string[]> {
    const queues = this.ownershipQueues?.();
    if (!queues || !context?.userId || isGuestPrincipal(context)) return Promise.resolve([]);
    const key = context as unknown as object;
    let pending = this.callerQueueMemo.get(key);
    if (!pending) {
      pending = queues.queuesOf(String(context.userId), context.tenantId ? String(context.tenantId) : null)
        .catch((err: unknown) => {
          this.logger?.warn?.(
            '[sharing] queue membership could not be resolved — records sitting in queues are not reachable '
              + 'through the queue for this request',
            { userId: context.userId, error: err instanceof Error ? err.message : String(err) },
          );
          return [];
        });
      this.callerQueueMemo.set(key, pending);
    }
    return pending;
  }

  /**
   * [ADR-0142 D3] The read / update-arm disjunct
   * `owner_id IS NULL AND queue IN (current_user.queues)`, or `null` when the
   * object has no provisioned `queue` column or the caller sits in no queue.
   */
  private async queueSittingMatch(schema: any, context: ExecutionContext): Promise<Record<string, unknown> | null> {
    if (!hasQueueColumn(schema)) return null;
    const names = await this.callerQueues(context);
    if (names.length === 0) return null;
    return { [OWNER_FIELD]: null, [QUEUE_FIELD]: names.length === 1 ? names[0] : { $in: names } };
  }

  /**
   * [ADR-0142 D3] Does the record `row` (read by {@link writeVerdicts}) sit in
   * a queue the caller belongs to? Membership is asked in the record's own
   * organization (the active one when the row carries none, and never one the
   * request is not in) — one holder check per `(queue, organization)` pair,
   * not the caller's whole queue set. `isMember` memoises that check for one
   * call of {@link writeVerdicts}, so a chunk of rows in the same queue asks
   * once.
   */
  private sitsInCallersQueue(
    row: Record<string, unknown> | undefined,
    context: ExecutionContext,
    isMember: (queue: string, organizationId: string | null) => Promise<boolean>,
  ): Promise<boolean> | false {
    if (!row || (row[OWNER_FIELD] != null && row[OWNER_FIELD] !== '')) return false;
    const queue = row[QUEUE_FIELD];
    if (typeof queue !== 'string' || queue === '') return false;
    // A row of another organization is never reached through a queue of this
    // one: membership is per organization, and the request's is the active one.
    const rowOrg = row.organization_id == null || row.organization_id === '' ? null : String(row.organization_id);
    const activeOrg = context.tenantId ? String(context.tenantId) : null;
    if (rowOrg && activeOrg && rowOrg !== activeOrg) return false;
    return isMember(queue, rowOrg ?? activeOrg);
  }

  /**
   * Does the caller own the record `row` (read by {@link writeVerdicts})
   * within their write DEPTH? The shared ownership fast-path behind both
   * {@link checkEdit} and {@link checkDelete}. `false` when the record has no
   * owner value, or no row was read. `owners` resolves the caller's owner set
   * at most once per call of {@link writeVerdicts}, and only when a row with
   * an owner reaches it.
   */
  private async matchesOwnerScope(
    object: string,
    row: Record<string, unknown> | undefined,
    context: ExecutionContext,
    owners: () => Promise<ReadonlySet<string>>,
  ): Promise<boolean> {
    const owner = row ? row[OWNER_FIELD] : undefined;
    if (owner == null) {
      // [#8418] The refusal is unchanged — `return false` below is the same
      // `false` this line has always returned, and the diagnostic is emitted
      // only for its side effect. It is placed INSIDE the `owner == null` arm
      // rather than at the top of the method so it reports the state that
      // actually defeats the fast path, not the mere fact that the object is
      // federated: an author-declared remote `owner_id` that happens to be NULL
      // on this row reaches here too, and `hasPhantomOwnerAnchor` is what tells
      // the two apart (provenance, never an `external` test). [#27662] The row
      // goes along so a mapped or declared owner column the driver did not
      // serve is told apart from one it served as NULL.
      this.notePhantomAnchorWriteDeny(object, context, row);
      return false;
    }
    // Middleware-stamped, not a field of the envelope — see buildReadFilter().
    if (stampedWriteDepth(context).scope === 'org') return true;
    return (await owners()).has(String(owner));
  }

  /**
   * [#8418] Emit {@link PHANTOM_ANCHOR_WRITE_DENY_NOTICE} at most once per
   * object, and ONLY when the null owner is the platform's phantom anchor
   * rather than an ordinary owner-less row.
   *
   * **Verdict-free by construction.** It returns `void`, every path through it
   * is a no-op or a log, and its caller ignores it entirely — so no ordering of
   * schema lookup, latch and logger can move a verdict. That is the ruled
   * constraint (#8418 option C) expressed as a shape rather than as a promise.
   *
   * Never throws. This runs on the write path inside `checkEdit` /
   * `checkDelete`'s own `try`, where an escaping error would be caught by
   * {@link writeGateFailClosed} — which returns `deny` too, so the verdict
   * would survive, but the operator would get the WRONG diagnosis (an
   * unresolvable gate) for a gate that resolved perfectly well. A diagnostic
   * that can misreport the thing it exists to explain is worse than silence.
   * The latch is claimed BEFORE the log so a throwing logger cannot turn one
   * suppressed line into one throw per row (#6783's ordering, same reason).
   *
   * [#27662] A federated object whose owner column is real by declaration (a
   * `columnMap` entry onto `owner_id`, or a declared field) gets
   * {@link UNSERVED_OWNER_WRITE_DENY_NOTICE} instead, under the same latch,
   * when the pre-image `row` came back with no `owner_id` key. No row at all
   * (the record does not exist) says nothing about the driver and stays silent.
   */
  private notePhantomAnchorWriteDeny(
    object: string,
    context: ExecutionContext,
    row: Record<string, unknown> | undefined,
  ): void {
    if (this.phantomAnchorNotified.has(object)) return;
    try {
      const schema = this.engine.getSchema?.(object);
      let notice: string;
      if (hasPhantomOwnerAnchor(schema)) notice = PHANTOM_ANCHOR_WRITE_DENY_NOTICE;
      else if (isFederatedObject(schema) && row !== undefined && row[OWNER_FIELD] === undefined) {
        notice = UNSERVED_OWNER_WRITE_DENY_NOTICE;
      } else return;
      this.phantomAnchorNotified.add(object);
      this.logger?.warn?.(notice, {
        object,
        ownerField: OWNER_FIELD,
        userId: context?.userId ?? 'unknown',
      });
    } catch {
      /* a diagnostic must never fail, or change, an operator's write */
    }
  }

  /**
   * [#4647] Does the caller hold **Modify All Data** (`modifyAllRecords`) on
   * `object`? Probed through the late-bound security service, which answers
   * from `PermissionEvaluator.superuserBypassSets` — the SAME predicate the
   * explain engine's `vama_bypass` layer reports. That shared function is the
   * whole point: before #4647 explain answered "bypass held, ownership and
   * sharing are skipped" while this side never asked at all, so a Modify All
   * Data holder was told `allowed: true` by `security/explain` and handed a
   * 403 by `PATCH /data/…` on the very same record.
   *
   * Consulted only AFTER ownership and shares have failed, so the ordinary
   * write costs no extra resolution.
   *
   * **Fails CLOSED** (ADR-0111 D2): no security service (a deployment without
   * `@objectstack/plugin-security`), a throwing probe, a principal-less or
   * on-behalf-of context → `false`, i.e. owner-only as before.
   */
  private async hasModifyAllBypass(
    object: string,
    context: ExecutionContext,
  ): Promise<boolean> {
    const probe = this.securityService?.();
    if (!probe || typeof probe.hasWriteBypass !== 'function') return false;
    try {
      return (await probe.hasWriteBypass(object, context)) === true;
    } catch {
      return false;
    }
  }

  /**
   * [#6428] The two reasons {@link shouldBypass} answers `true` are NOT the
   * same verdict, and merging them is what the tri-state exists to undo.
   *
   * - `context.isSystem` → **`allow`**. A platform-internal writer (audit,
   *   migrations, this plugin's own reconciliation) is positively permitted;
   *   the contract calls it a complete bypass, and a composing caller must not
   *   re-gate it behind somebody else's floor.
   * - a bypass-LISTED object → **`abstain`**. Record sharing simply does not
   *   enforce on `sys_user` / `sys_record_share` / … — it is not a statement
   *   that the write is permitted, and whatever else guards those tables
   *   (RLS, the platform ownership floor) still decides.
   *
   * `null` = "no bypass applies, keep evaluating".
   */
  private bypassVerdict(
    object: string,
    context: ExecutionContext,
  ): SharingWriteVerdict | null {
    if (context?.isSystem) return 'allow';
    if (this.bypasses(object)) return 'abstain';
    return null;
  }

  /**
   * [#6428] The one place an unresolvable write gate becomes a verdict.
   *
   * **`deny`, never `abstain`** — the two are opposite instructions to a
   * composing caller (`abstain` hands the row to another authority, `deny`
   * ends it), and reading a failed lookup as "no opinion" is exactly the
   * confusion that produced #5492's measured fail-open. Logged rather than
   * swallowed: a silently-denied write is indistinguishable from a legitimate
   * refusal, which is how a broken engine looks like a permissions problem.
   *
   * [#35934] A chunk of {@link writeVerdicts} fails as a whole: one line names
   * the chunk, and every record in it is a `deny`.
   */
  private writeGateFailClosed(
    verb: 'update' | 'delete',
    object: string,
    recordIds: readonly string[],
    context: ExecutionContext,
    err: unknown,
  ): SharingWriteVerdict {
    const records = recordIds.length === 1
      ? `record '${recordIds[0]}'`
      : `${recordIds.length} records ('${recordIds[0]}' to '${recordIds[recordIds.length - 1]}')`;
    this.logger?.error?.(
      `[sharing] the ${verb} gate could not resolve a verdict for '${object}' ${records} `
      + `(user ${context?.userId ?? 'unknown'}) — DENYING (fail-closed): `
      + 'a failed lookup is a refusal, never an abstention, because an abstention would hand the row '
      + 'to the other write authorities, which may admit it',
      err instanceof Error ? err : new Error(String(err)),
    );
    return 'deny';
  }

  /**
   * [#6428] Tri-state UPDATE verdict — the single place the update gate is
   * decided, and the primary form of {@link canEdit}.
   *
   * `allow` when a POSITIVE basis exists: ownership (widened by write DEPTH),
   * an explicit write-level share, or — [#4647] — the `modifyAllRecords`
   * super-user bypass. That bypass branch is what makes "Modify All Data" mean
   * what it says (an admin edits any record regardless of ownership — #1883's
   * Salesforce reference frame) on rows the DEPTH fast-path cannot reach: an
   * OWNERLESS row (`owner_id` NULL, which system-context seeds routinely
   * produce) matches no owner set at any depth, so ownership alone refused it.
   *
   * `abstain` when record sharing does not enforce on the row at all — a
   * public object, an object with no `owner_id` field, a bypass-listed
   * internal, an object with no resolvable schema. Historically these returned
   * the same `true` as a real grant, and #5492's E2 experiment measured what
   * that costs a caller which lets the answer OVERRIDE the platform's
   * `created_by` ownership floor: an ordinary member's cross-creator UPDATE
   * succeeded on owner-less objects, where the floor alone had been refusing it.
   *
   * `deny` for everything else, including a lookup that throws, and an external
   * member on an object without an owner who holds no row rule there.
   */
  async checkEdit(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<SharingWriteVerdict> {
    // [#35934] The N = 1 case of the set form: one implementation, so the
    // by-id verdict and the bulk one cannot drift. The reads a single record
    // costs are the ones this gate always made (its owner, then its share,
    // then the bypass probe), and a queue-sitting check now rides on the
    // owner read instead of reading the row a second time.
    return (await this.writeVerdicts('update', object, [recordId], context))[0];
  }

  /**
   * [#35934] The set form of {@link checkEdit} (`ISharingService.checkEditMany`):
   * `answer[i]` is the verdict {@link checkEdit} answers for `recordIds[i]`.
   * See {@link writeVerdicts} for how a list is read.
   */
  async checkEditMany(
    object: string,
    recordIds: readonly string[],
    context: ExecutionContext,
  ): Promise<SharingWriteVerdict[]> {
    return this.writeVerdicts('update', object, recordIds, context);
  }

  /**
   * Return `true` if the caller may UPDATE `(object, recordId)`: ownership
   * (widened by write DEPTH), an explicit write-level share, or — [#4647] —
   * the `modifyAllRecords` super-user bypass. Always `true` for system context,
   * public objects, and objects without an owner field, except to an external
   * member, who writes a record without an owner only by a row rule.
   *
   * [#6428] The two-state PROJECTION of {@link checkEdit}: `true` for every
   * verdict that is not `deny`. The truth table is byte-for-byte the historical
   * one — `abstain` is where the old `true` for public / owner-less / bypassed
   * objects went — so every existing caller (the sharing middleware, the
   * ADR-0055 master check) keeps its exact semantics. A caller that would let
   * this answer OVERRIDE another authority must read {@link checkEdit} instead,
   * because only there is "I permit this" distinguishable from "I do not
   * enforce here".
   */
  async canEdit(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<boolean> {
    return (await this.checkEdit(object, recordId, context)) !== 'deny';
  }

  /**
   * [#6428 / ADR-0111 D3] Tri-state DELETE verdict — the primary form of
   * {@link canDelete}.
   *
   * Deliberately NARROWER than {@link checkEdit}: `allow` is ownership (widened
   * by write DEPTH) or the `modifyAllRecords` super-user bypass — and NOTHING
   * ELSE. An `edit` (or legacy `full`) share opens update but not delete
   * (sharing widens rows, never verbs), so a share holder gets `deny` here
   * while `checkEdit` answers `allow` on the same row. The `abstain` set is
   * `checkEdit`'s MINUS one class: an object that declares `public_read_write`
   * and carries an owner column, where edit is open but delete follows the
   * record's owner ({@link ownershipDecidesDeleteOnOpenWrites}, ruling of
   * record 7288570890) — so this gate answers `allow` / `deny` there while
   * `checkEdit` abstains.
   *
   * [#4647] The bypass is asked EXPLICITLY (`hasWriteBypass`) instead of only
   * riding in as `__writeScope === 'org'`. The scope proxy was silently
   * partial: `matchesOwnerScope` refuses an OWNERLESS row before it ever looks
   * at the scope, so a Modify All Data holder could not delete a row with a
   * NULL `owner_id` — while `security/explain` said the bypass applied.
   */
  async checkDelete(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<SharingWriteVerdict> {
    // [#35934] The N = 1 case of the set form, as {@link checkEdit} is.
    return (await this.writeVerdicts('delete', object, [recordId], context))[0];
  }

  /**
   * [#35934] The set form of {@link checkDelete} (`ISharingService.checkDeleteMany`):
   * `answer[i]` is the verdict {@link checkDelete} answers for `recordIds[i]`.
   */
  async checkDeleteMany(
    object: string,
    recordIds: readonly string[],
    context: ExecutionContext,
  ): Promise<SharingWriteVerdict[]> {
    return this.writeVerdicts('delete', object, recordIds, context);
  }

  /**
   * [#35934] THE write verdict, for a list of records — the one
   * implementation behind {@link checkEdit} / {@link checkDelete} (a list of
   * one) and {@link checkEditMany} / {@link checkDeleteMany}. `answer[i]` is
   * the verdict for `recordIds[i]`.
   *
   * Per record, in this order (the order the by-id gates have always had):
   *
   * 1. system context `allow`; a bypass-listed object `abstain`
   *    ({@link bypassVerdict});
   * 2. no resolvable schema `abstain`;
   * 3. UPDATE only — [ADR-0142 D3] a record sitting in a queue the caller
   *    belongs to `allow`, tested before the public-OWD abstain, so on an open
   *    OWD too the answer is `allow` (which lifts the platform's `created_by`
   *    floor for a member); the basis never reaches delete;
   * 4. an external member on an object without an owner, with no row rule,
   *    `deny` (`externalNeedsRowRule`, `@objectstack/core`); then
   *    [Ruling of record 6355206139] the EXTERNAL OWD floor: a write-open
   *    object `abstain` (for DELETE an owned `public_read_write` object is not
   *    write-open, {@link ownershipDecidesDeleteOnOpenWrites}); an object with
   *    no owner field `abstain`; a principal-less context `deny`;
   * 5. ownership, widened by write DEPTH, `allow` ({@link matchesOwnerScope},
   *    and for the `company` depth `company-depth-arm.ts`), and, UPDATE only,
   *    [ADR-0168 D3.1] the record's company where the object's default
   *    visibility lets own company change a record (`own-company-default.ts`);
   * 6. UPDATE only — an explicit write-level share (`edit`, plus
   *    not-yet-normalised `full`), to the caller or, [ADR-0170 D4] by a rule,
   *    to one of the caller's business units, `allow`, [ADR-0155 ② ruled R2] on an object
   *    where share grants count: where they do not, the read and bulk-write
   *    scopes carry no share arm, so this gate reads no grant row either, and
   *    the three cannot disagree. DELETE has no share branch (ADR-0111 D3:
   *    sharing widens rows, never verbs);
   * 7. [#4647] Modify All Data, asked LAST and answered by the same predicate
   *    `security/explain` reports: `allow`, otherwise `deny`.
   *
   * What a list changes is only the cost. Steps 1, 2 and 4 do not depend on
   * the record, so they are decided once. The records are read in chunks of
   * {@link WRITE_VERDICT_CHUNK}: one read of the chunk's rows (owner, and the
   * queue columns where step 3 can apply) and, for UPDATE, one read of the
   * caller's write-level shares on the chunk's undecided records, then, for a
   * caller in a business unit, one of the write-level shares to those units on
   * what is left. The units are read at most once per call. The caller's
   * owner set (step 5) is resolved at most once per call, a queue membership
   * (step 3) once per queue and organization, and the bypass probe (step 7)
   * at most once per call. A list of one record reads what the by-id gate
   * always read, by the same `where`, and then the caller's units.
   *
   * **Fail-closed per chunk** (`ISharingService.checkEditMany`): a chunk whose
   * lookup throws answers `deny` for each of its records, never `abstain`, and
   * is logged once ({@link writeGateFailClosed}); the other chunks keep their
   * answers. A failure before any record is read denies every record.
   */
  private async writeVerdicts(
    verb: 'update' | 'delete',
    object: string,
    recordIds: readonly string[],
    context: ExecutionContext,
  ): Promise<SharingWriteVerdict[]> {
    const count = recordIds.length;
    if (count === 0) return [];
    const bypass = this.bypassVerdict(object, context);
    if (bypass) return recordIds.map(() => bypass);

    // Steps 2 to 4, decided once: nothing in them depends on the record.
    let queues: ReturnType<NonNullable<SharingServiceOptions['ownershipQueues']>> | undefined;
    let objectLevel: SharingWriteVerdict | null = null;
    // A failure deciding step 4 refuses every record that step 3 does not
    // admit — exactly what the per-record gate did, which reached step 4 only
    // for those records.
    let objectLevelError: { error: unknown } | null = null;
    let schema: any;
    try {
      schema = this.engine.getSchema?.(object);
      if (!schema) return recordIds.map(() => 'abstain');
      if (verb === 'update' && hasQueueColumn(schema) && context?.userId && !isGuestPrincipal(context)) {
        queues = this.ownershipQueues?.() ?? undefined;
      }
      try {
        if (externalNeedsRowRule(schema, context, object, 'write')) objectLevel = 'deny';
        else if (writeOwdForVerb(schema, context, object, verb) === 'public') objectLevel = 'abstain';
        else if (!hasOwnerField(schema)) objectLevel = 'abstain';
        else if (!context.userId) objectLevel = 'deny';
      } catch (error) {
        objectLevelError = { error };
      }
    } catch (err) {
      const verdict = this.writeGateFailClosed(verb, object, recordIds, context, err);
      return recordIds.map(() => verdict);
    }
    if (!queues) {
      if (objectLevel) {
        const verdict = objectLevel;
        return recordIds.map(() => verdict);
      }
      if (objectLevelError) {
        const verdict = this.writeGateFailClosed(verb, object, recordIds, context, objectLevelError.error);
        return recordIds.map(() => verdict);
      }
    }

    // Step 5's owner set and step 3's memberships, each resolved at most once.
    const writeDepth = stampedWriteDepth(context);
    let ownerSet: Promise<ReadonlySet<string>> | undefined;
    const owners = (): Promise<ReadonlySet<string>> =>
      (ownerSet ??= this.resolveOwnerScopeIds(context, writeDepth).then((ids) => new Set(ids.map(String))));
    const memberships = new Map<string, Promise<boolean>>();
    const isMember = (queue: string, organizationId: string | null): Promise<boolean> => {
      const key = JSON.stringify([queue, organizationId]);
      let pending = memberships.get(key);
      if (!pending) {
        pending = queues!.isMember(String(context.userId), queue, organizationId);
        memberships.set(key, pending);
      }
      return pending;
    };
    let sharesCount: boolean | undefined;
    const shareGrantsCount = (): boolean =>
      (sharesCount ??= this.shareGrantsInertReason(object) === null);
    // [ADR-0170 D2] Read at the first record that asks, once for the call.
    const units = new CallerUnits(this.engine, this.logger);

    // [ADR-0168 D3.1] Asked at the first record ownership does not admit, once for the call.
    const opensToCompany = verb === 'update' && defaultOpensToOwnCompany(schema, 'write');
    let ownCompanyReach: Promise<OwnCompanyReach> | undefined;
    const viaOwnCompany = async (row: Record<string, unknown> | undefined): Promise<boolean> =>
      opensToCompany && ownCompanyAdmits(await (ownCompanyReach ??= this.ownCompany.reach(schema, context, 'write')), row);

    const fields = [...new Set([
      'id', OWNER_FIELD, ...(queues ? [QUEUE_FIELD, 'organization_id'] : []), ...companyDepthColumns(writeDepth),
      ...(opensToCompany ? ownCompanyColumns(schema) : []),
    ])];
    const verdicts: SharingWriteVerdict[] = new Array(count);
    const levelRefused: string[] = [];
    const awaitingBypass: number[] = [];
    for (let start = 0; start < count; start += WRITE_VERDICT_CHUNK) {
      const end = Math.min(count, start + WRITE_VERDICT_CHUNK);
      const chunkIds = recordIds.slice(start, end);
      try {
        const rowOf = await this.readWriteVerdictRows(object, chunkIds, fields);
        const chunkVerdicts: (SharingWriteVerdict | undefined)[] = new Array(chunkIds.length);
        const chunkLevelRefused: string[] = [];
        const undecided: number[] = [];
        for (let k = 0; k < chunkIds.length; k += 1) {
          const row = rowOf(chunkIds[k]);
          if (queues && (await this.sitsInCallersQueue(row, context, isMember))) {
            chunkVerdicts[k] = 'allow';
          } else if (objectLevelError) {
            chunkVerdicts[k] = 'deny';
            chunkLevelRefused.push(chunkIds[k]);
          } else if (objectLevel) {
            chunkVerdicts[k] = objectLevel;
          } else if (await this.matchesOwnerScope(object, row, context, owners) || companyDepthAdmitsWrite(writeDepth, row)
            || await viaOwnCompany(row)) {
            chunkVerdicts[k] = 'allow';
          } else {
            undecided.push(k);
          }
        }
        let afterShares = undecided;
        if (verb === 'update' && undecided.length > 0 && shareGrantsCount()) {
          const shared = await this.readWriteShares(object, undecided.map((k) => chunkIds[k]), String(context.userId));
          afterShares = [];
          for (const k of undecided) {
            if (shared(chunkIds[k])) chunkVerdicts[k] = 'allow';
            else afterShares.push(k);
          }
          // [ADR-0170 D4] The same question of the rows that name one of the
          // caller's business units, for the records no person row admitted.
          if (afterShares.length > 0) {
            const viaUnit = await recordsSharedWithUnits(this.engine, units, {
              object, userId: String(context.userId), accessLevels: WRITE_ACCESS_LEVELS,
            }, afterShares.map((k) => chunkIds[k]));
            for (const k of afterShares) if (viaUnit.has(String(chunkIds[k]))) chunkVerdicts[k] = 'allow';
            afterShares = afterShares.filter((k) => chunkVerdicts[k] === undefined);
          }
        }
        chunkVerdicts.forEach((verdict, k) => {
          if (verdict) verdicts[start + k] = verdict;
        });
        levelRefused.push(...chunkLevelRefused);
        for (const k of afterShares) awaitingBypass.push(start + k);
      } catch (err) {
        const verdict = this.writeGateFailClosed(verb, object, chunkIds, context, err);
        for (let i = start; i < end; i += 1) verdicts[i] = verdict;
      }
    }
    if (levelRefused.length > 0 && objectLevelError) {
      this.writeGateFailClosed(verb, object, levelRefused, context, objectLevelError.error);
    }
    if (awaitingBypass.length > 0) {
      // Step 7, once for the whole list: the probe asks about the object and
      // the caller, never the record. It fails closed on its own; a lookup of
      // the security service that throws is a failed lookup like any other.
      let verdict: SharingWriteVerdict;
      try {
        verdict = (await this.hasModifyAllBypass(object, context)) ? 'allow' : 'deny';
      } catch (err) {
        verdict = this.writeGateFailClosed(verb, object, awaitingBypass.map((i) => recordIds[i]), context, err);
      }
      for (const i of awaitingBypass) verdicts[i] = verdict;
    }
    return verdicts;
  }

  /**
   * [#35934] One read of the rows {@link writeVerdicts} judges in a chunk, as
   * a lookup by record id (`undefined` for a record the read did not return).
   * A chunk of one reads by the by-id gate's own `where` and takes the row it
   * gets, as that gate always did.
   *
   * [#46525] Inside one inbound request the same question, columns included, is
   * answered from the first read until the object is written: every line saved
   * under one parent asks about that parent (`held-request-reads.ts`). ⛔ Only
   * this gate's own reads are held so; nothing a caller is answered comes from them.
   */
  private async readWriteVerdictRows(
    object: string,
    recordIds: readonly string[],
    fields: string[],
  ): Promise<(recordId: string) => Record<string, unknown> | undefined> {
    const single = recordIds.length === 1;
    const rows = await heldReads(this.engine, 'writeVerdict').find(object, {
      where: single ? { id: recordIds[0] } : { id: { $in: [...recordIds] } },
      fields,
      limit: recordIds.length,
      context: SYSTEM_CTX,
    });
    const list = Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
    if (single) {
      const row = list[0];
      return () => row;
    }
    const byId = new Map<string, Record<string, unknown>>();
    for (const row of list) {
      if (row && row.id != null && !byId.has(String(row.id))) byId.set(String(row.id), row);
    }
    return (recordId) => byId.get(String(recordId));
  }

  /**
   * [#35934] One read of the caller's write-level ({@link WRITE_ACCESS_LEVELS})
   * user shares on `recordIds` of `object`, as a membership test. A list of
   * one asks the by-id gate's own question (`limit: 1`, any row answers).
   */
  private async readWriteShares(
    object: string,
    recordIds: readonly string[],
    userId: string,
  ): Promise<(recordId: string) => boolean> {
    const single = recordIds.length === 1;
    const grants = await this.engine.find('sys_record_share', {
      where: {
        object_name: object,
        record_id: single ? recordIds[0] : { $in: [...recordIds] },
        recipient_type: 'user',
        recipient_id: userId,
        access_level: { $in: [...WRITE_ACCESS_LEVELS] },
      },
      fields: single ? ['id'] : ['record_id'],
      ...(single ? { limit: 1 } : {}),
      context: SYSTEM_CTX,
    });
    const list = Array.isArray(grants) ? (grants as Record<string, unknown>[]) : [];
    if (single) {
      const shared = list.length > 0;
      return () => shared;
    }
    const sharedIds = new Set(list.map((row) => String(row?.record_id)));
    return (recordId) => sharedIds.has(String(recordId));
  }

  /**
   * [ADR-0111 D3] Return `true` if the caller may DELETE `(object, recordId)`.
   *
   * Deliberately NARROWER than {@link canEdit}: ownership (widened by write
   * DEPTH) or the `modifyAllRecords` super-user bypass — and NOTHING ELSE. An
   * `edit` (or legacy `full`) share opens update but not delete: sharing widens
   * rows, never verbs. Always `true` for system context, public objects, and
   * objects without an owner field, as {@link canEdit} is, except on an object
   * that declares `public_read_write` and carries an owner column, where delete
   * follows the record's owner ({@link ownershipDecidesDeleteOnOpenWrites},
   * ruling of record 7288570890) while {@link canEdit} stays open. The external
   * member's exception is {@link canEdit}'s.
   *
   * [#6428] The two-state PROJECTION of {@link checkDelete}, on the same rule
   * as {@link canEdit}: `true` for everything that is not a `deny`.
   */
  async canDelete(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<boolean> {
    return (await this.checkDelete(object, recordId, context)) !== 'deny';
  }

  /**
   * [#5493 / maintainer ruling 2026-08-08, issue comment 5226389104] Ask the
   * OTHER row-level write authority whether an APP-AUTHORED RLS policy admits
   * this row for this operation, so the by-id write gate can DEFER instead of
   * hard-refusing a write that a declaration already speaks for.
   *
   * **This is not a sharing verdict and it never becomes one.** Nothing here
   * feeds {@link checkEdit} / {@link checkDelete} / {@link buildWriteFilter} —
   * those keep answering exactly what record sharing knows, which is what
   * `plugin-security`'s own composition (#5492) reads off this service. Folding
   * the probe into them would make the two authorities read each other in a
   * circle. Only the middleware's refusal branch consults it.
   *
   * **Why the security service answers it and this plugin does not re-derive
   * it.** Row-level write authority is ONE composite determination, but its two
   * halves know different things. The composed RLS answer cannot stand in for
   * "an app policy admits this row": the platform's own ownership floor
   * (`owner_only_writes` / `owner_only_deletes`, `created_by ==
   * current_user.id`) ships on the additive `member_default` baseline, so the
   * composed answer is true for the row's CREATOR whether or not any app policy
   * mentions it. #5493's probe E-A measured the cost — a creator who is no
   * longer the owner (a record transferred away) would get their old records
   * back. Separating the two needs policy PROVENANCE, which is private to
   * `plugin-security` by design. Hence a verdict on the service, and hence this
   * method is a PASSTHROUGH with no logic of its own to drift.
   *
   * **Fail-closed in the `abstain` direction**, because the caller uses `admit`
   * to WIDEN: an absent security service (no `plugin-security` at all), a
   * service that predates the method, a probe that throws, a principal-less
   * context, a delegated (on-behalf-of) identity, and any verdict this consumer
   * does not recognise all return `abstain` — byte-for-byte the behaviour of a
   * deployment that never asked.
   */
  async probeAuthoredRowWrite(
    object: string,
    recordId: string,
    operation: AuthoredRowWriteOperation,
    context: ExecutionContext,
  ): Promise<AuthoredRowWriteVerdict> {
    try {
      if (!context?.userId) return 'abstain';
      // [ADR-0090 D10] A delegated identity is not measurable here. The
      // delegator intersection is composed by the MIDDLEWARE (it gates twice),
      // so a single verdict would be resolved against one of the two identities
      // and silently stand for both. Declining to defer is the answer that
      // changes nothing — the same stance `hasWriteBypass` and
      // `resolveWriteScope` already take on this context.
      if ((context as { onBehalfOf?: { userId?: string } }).onBehalfOf?.userId) return 'abstain';

      const probe = this.securityService?.();
      // Feature-detected, never assumed: the contract declares the method
      // OPTIONAL precisely so absence and `abstain` are ONE instruction.
      if (!probe || typeof probe.checkAuthoredRowWrite !== 'function') return 'abstain';

      const verdict = await probe.checkAuthoredRowWrite(object, recordId, operation, context);
      // Only the literal `admit` widens. A probe answering in a vocabulary this
      // consumer does not know is an unmeasured answer, not a permission.
      return verdict === 'admit' ? 'admit' : 'abstain';
    } catch (err) {
      this.logger?.warn?.(
        `[sharing] the authored-row-write probe for '${object}' record '${recordId}' `
        + `(${operation}, user ${context?.userId ?? 'unknown'}) could not be resolved — `
        + 'ABSTAINING, so the existing refusal stands (fail-closed: only an app-authored row-level '
        + 'policy that positively admits this row may lift the sharing refusal)',
        err instanceof Error ? err : new Error(String(err)),
      );
      return 'abstain';
    }
  }

  /**
   * [#37535, ruling record 7190344023 (2a)] The bulk counterpart of
   * {@link probeAuthoredRowWrite}: ask the OTHER row-level write authority for
   * the FILTER its app-authored policies admit for `operation`, so the sharing
   * middleware can OR it into its bulk write scope and a predicate write
   * reaches the rows a by-id write of each reaches through that deferral.
   *
   * **Not a sharing scope, and it never becomes one** — for the reasons
   * {@link probeAuthoredRowWrite} gives. Nothing here feeds
   * {@link buildWriteFilter} / {@link checkEdit} / {@link checkDelete}; only the
   * middleware's bulk branch composes it, beside `buildWriteFilter`'s answer.
   * A PASSTHROUGH, so it has no logic of its own to drift from the verdict.
   *
   * **Fail-closed in the no-widening direction**: an absent security service, a
   * service that predates the member, a principal-less context, a delegated
   * (on-behalf-of) identity — where the by-id probe abstains too — a probe that
   * throws, and any answer that is not a filter object all return `null`,
   * byte-for-byte the scope of a deployment that never asked.
   */
  async probeAuthoredRowWriteFilter(
    object: string,
    operation: AuthoredRowWriteOperation,
    context: ExecutionContext,
  ): Promise<Record<string, unknown> | null> {
    try {
      if (!context?.userId) return null;
      // [ADR-0090 D10] As {@link probeAuthoredRowWrite}: a delegated identity
      // is not measurable by one answer, so it widens nothing.
      if ((context as { onBehalfOf?: { userId?: string } }).onBehalfOf?.userId) return null;

      const probe = this.securityService?.();
      if (!probe || typeof probe.getAuthoredRowWriteFilter !== 'function') return null;

      const filter = await probe.getAuthoredRowWriteFilter(object, operation, context);
      // Only a filter object widens. Anything else is an unmeasured answer.
      return filter != null && typeof filter === 'object' && !Array.isArray(filter)
        ? (filter as Record<string, unknown>)
        : null;
    } catch (err) {
      this.logger?.warn?.(
        `[sharing] the authored-row-write scope for '${object}' (${operation}, user `
        + `${context?.userId ?? 'unknown'}) could not be resolved — the predicate write keeps the sharing `
        + 'scope alone (fail-closed: only an app-authored row-level policy that positively admits rows '
        + 'may widen it)',
        err instanceof Error ? err : new Error(String(err)),
      );
      return null;
    }
  }

  /**
   * Whether this service's engine middleware — the read filter and the by-id
   * write gate, one middleware — is installed, and so enforces
   * {@link admitsByIdWrite} on every by-id write. Set by the plugin when it
   * registers the middleware; `false` on an engine with no middleware API.
   * plugin-security's sharing floor reads it: a kernel that composes
   * SecurityPlugin boots only when it is `true`.
   */
  byIdWriteGateInstalled = false;

  /**
   * [#27175] The by-id write gate the sharing middleware enforces on an
   * `update` / `delete` of ONE row, as a verdict: `true` when the middleware
   * lets the write through, `false` when it refuses it.
   *
   * ⛔ This is not a copy of that gate — it IS that gate. The middleware calls
   * this method and refuses exactly when it answers `false`, so a reader who
   * must know whether a by-id write would pass record sharing (the record
   * field-access answer's `writable`, judged in `plugin-security`) asks the
   * same code the write meets. The calls, in the middleware's order: the
   * per-verb gate ({@link canEdit} for update, {@link canDelete} for delete,
   * ADR-0111 D3); [ADR-0090 D10] the same gate under the DELEGATOR's identity
   * and write depth for an on-behalf-of write; and, on a refusal, the
   * {@link probeAuthoredRowWrite} deferral, whose `admit` retracts it.
   *
   * `context` is the context the middleware reads, so it carries the write
   * depth `plugin-security` stamps (`__writeScope`, `__delegatorWriteScope`).
   * Read-only: it writes nothing and records nothing.
   */
  async admitsByIdWrite(
    object: string,
    recordId: string,
    verb: 'update' | 'delete',
    context: ExecutionContext,
  ): Promise<boolean> {
    const gate = (o: string, id: string, c: any) =>
      verb === 'delete' ? this.canDelete(o, id, c) : this.canEdit(o, id, c);
    const exec = context as any;
    let ok = await gate(object, recordId, exec);
    // [ADR-0090 D10] The delegator must ALSO be able to perform the write —
    // an on-behalf-of write may only touch rows the delegator could touch.
    if (ok && exec?.onBehalfOf?.userId) {
      ok = await gate(object, recordId, {
        ...exec,
        userId: exec.onBehalfOf.userId,
        onBehalfOf: undefined,
        __writeScope: exec.__delegatorWriteScope,
      });
    }
    if (ok) return true;
    // [#5493] Row-level write authority is ONE composite determination: an
    // APP-AUTHORED RLS widener that admits this row by declaration retracts
    // the refusal (see the middleware's refusal branch for the full story).
    return (await this.probeAuthoredRowWrite(object, recordId, verb, exec)) === 'admit';
  }

  /**
   * [ADR-0111 D1] May `context` MANAGE shares (grant / revoke / list) on
   * `(object, recordId)`? System → yes. Record owner → yes. Super-user write
   * bypass (`modifyAllRecords`, probed via the late-bound security service) →
   * yes. [ADR-0111 D1 DEPTH] A HIERARCHY MANAGER whose write DEPTH
   * (`unit` / `unit_and_below` / `own_and_reports`) covers the record's owner →
   * yes. Everything else — a missing record, a principal-less context, a probe
   * failure, a deployment without plugin-security or a hierarchy resolver —
   * fails CLOSED to `false`.
   */
  async canManageShares(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<boolean> {
    if (context?.isSystem) return true;

    // The record owner and the Modify-All bypass, read in `ownerOrBypass` —
    // the two branches this gate shares with mint authority
    // (`canMintWithoutVisibility`). A verdict there is final; `undecided`
    // hands the owner value on, so the DEPTH branch below does not re-read
    // the row.
    const direct = await this.ownerOrBypass(object, recordId, context);
    if (direct.kind !== 'undecided') return direct.kind === 'admit';
    const owner = direct.owner;

    const probe = this.securityService?.();

    // [ADR-0111 D1 DEPTH] Hierarchy-manager authority: a caller whose effective
    // WRITE scope on this object is a HIERARCHY scope may manage shares on a
    // record whose owner falls within that scope's owner set (the same set the
    // write filter/canEdit use). Only the three hierarchy scopes widen here —
    // `own` adds nothing beyond the ownership check above, and `org` is
    // DELIBERATELY ignored: the security service answers `org` both for a genuine
    // Modify-All holder (already handled) AND for the fail-OPEN
    // "no permission set mentions this object" case, so honouring `org` here
    // would reopen exactly the hole `hasWriteBypass` was chosen to avoid.
    // The whole depth where the service answers it (`resolveWriteDepth`, the
    // units included, as the write path carries it), else the scope alone.
    if (owner != null && probe) {
      try {
        const depth: RecordDepth | undefined = typeof probe.resolveWriteDepth === 'function'
          ? await probe.resolveWriteDepth(object, context)
          : typeof probe.resolveWriteScope === 'function'
            ? { scope: await probe.resolveWriteScope(object, context) }
            : undefined;
        if (depth && (depth.scope === 'unit' || depth.scope === 'unit_and_below' || depth.scope === 'own_and_reports')) {
          const ownerIds = await this.resolveOwnerScopeIds(context, depth);
          if (ownerIds.includes(String(owner))) return true;
        }
        // [ADR-0117 D6] The `company` depth widens here too. It is only ever
        // answered where a permission set declares it, also where it is `org`
        // (`'every'`), so it is not the case the paragraph above leaves out.
        if (depth?.companies) {
          const rowOf = await this.readWriteVerdictRows(object, [recordId], ['id', OWNER_FIELD, ...companyDepthColumns(depth)]);
          return companyDepthAdmitsWrite(depth, rowOf(recordId));
        }
      } catch {
        /* fall through to deny */
      }
    }
    return false;
  }

  /**
   * [ADR-0111 D8 rule 1 — ruling 5950188467, A′] May `context` mint a share
   * link on `(object, recordId)` WITHOUT being able to see it?
   *
   * Mint authority is "visibility, or the record owner, or an explicit
   * Modify-All bypass". The link service runs the visibility read itself; this
   * answers the other two alternatives, and it answers them with
   * {@link canManageShares}' own first two branches (`ownerOrBypass`) — the
   * same owner column and the same `hasWriteBypass` probe, so there is one
   * notion of ownership, not two.
   *
   * ## What it deliberately leaves out
   *
   * **The hierarchy-depth branch.** A manager whose write DEPTH covers the
   * owner manages the record's shares (revoke, grant, list — D8 rule 2), but a
   * link CREATES access, and that manager may hold write depth over a record
   * the data door will not let them read. Admitting them would let minting
   * outrun reading; so a hierarchy manager still needs visibility to mint. This
   * method never calls `resolveWriteScope` or the hierarchy resolver.
   *
   * **A deployment that walls organizations.** Under the `group` / `isolated`
   * postures the visibility read applies Layer 0 (ADR-0095 D1 / ADR-0105 D1),
   * and neither alternative here knows the record's organization: the owner
   * column outlives a membership, and `hasWriteBypass` is object-wide. So where
   * a wall is in force both alternatives are withheld and visibility alone
   * admits — a member who left an organization cannot mint a public link to a
   * record they still own in it. The posture is the one
   * {@link organizationScopeRequired} reads, fail-closed: an unresolvable
   * posture counts as walled.
   *
   * **A capability the object requires.** When the caller lacks a capability
   * the object's `requiredPermissions` demands for a read (ADR-0066 D3), the
   * visibility read was refused by that AND-gate, and the gate is a hard stop:
   * neither alternative applies past it. The owner exception is about the
   * record ROW (the owner's own record is the thing shared), not about a
   * capability an administrator withheld from the caller for the whole object;
   * and a Modify-All holder who lacks it does not "already read everything".
   * The verdict is the declared `required_permissions` layer of
   * `ISecurityService.explain` (`capabilityGateRefusesRead`).
   *
   * Everything else fails CLOSED to `false`: a missing record, a
   * principal-less context, a failed read or probe.
   */
  async canMintWithoutVisibility(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<boolean> {
    if (this.organizationScopeRequired()) return false;
    if ((await this.ownerOrBypass(object, recordId, context)).kind !== 'admit') return false;
    // Asked last, and only of a principal an alternative admitted, so a
    // refused stranger never pays for the explain walk.
    return !(await this.capabilityGateRefusesRead(object, context));
  }

  /**
   * [ADR-0111 D8 rule 1 — the capability hard stop] Does the ADR-0066 D3
   * capability AND-gate refuse `context` a READ of `object`?
   *
   * Answered by `ISecurityService.explain`, a declared contract method, from
   * the one layer of its declared report that IS that gate:
   * `required_permissions`. The explain engine computes the layer with the
   * read middleware's own capability fold (the same `requiredPermissions`
   * normalisation, the same held-capability union, the same ADR-0090 D10
   * delegator intersection), so `denies` there is the refusal the visibility
   * read threw. It is NOT the owner-private CRUD refusal, which the same report
   * attributes to `object_crud` with this layer `not_applicable` — which is
   * what lets the hard stop leave the owner alternative standing on an object
   * that requires no capability.
   *
   * `false` (the gate admits) needs POSITIVE evidence: the layer present with
   * `neutral` (capabilities held) or `not_applicable` (none required). A
   * security service without `explain`, a throw, a report missing the layer or
   * carrying any other verdict answers `true` — a stop. The one exception is a
   * deployment with NO security service at all: nothing there enforces a
   * capability gate, so no read was refused by one.
   */
  private async capabilityGateRefusesRead(
    object: string,
    context: ExecutionContext,
  ): Promise<boolean> {
    let probe: SharingSecurityProbe | null | undefined;
    try {
      probe = this.securityService?.();
    } catch {
      return true;
    }
    if (!probe) return false;
    if (typeof probe.explain !== 'function') return true;
    try {
      const decision = await probe.explain({ object, operation: 'read' }, context);
      const gate = decision?.layers?.find((layer) => layer?.layer === 'required_permissions');
      return !(gate && (gate.verdict === 'neutral' || gate.verdict === 'not_applicable'));
    } catch {
      return true;
    }
  }

  /**
   * [ADR-0111 D1] The record OWNER and the explicit Modify-All bypass — the
   * branches {@link canManageShares} and {@link canMintWithoutVisibility} both
   * read, written once.
   *
   * `admit`: the caller owns the record, or holds `modifyAllRecords` on the
   * object. `refuse`: there is nothing to decide on — no object, record or
   * user identity, no such record, or the owner read failed. `undecided`: the
   * record exists and the caller is neither; `owner` is carried for the DEPTH
   * branch, which only `canManageShares` consults.
   *
   * Ownership is read under the system context so field-level masking cannot
   * hide the owner column from the decision itself. The bypass is the EXPLICIT
   * one only (ADR-0111 D1/D2; never the effective write scope, whose
   * unmatched-object case fails open to 'org'), shared with `canEdit` /
   * `canDelete` [#4647] so the gates cannot drift.
   */
  private async ownerOrBypass(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<OwnerOrBypassVerdict> {
    if (!object || !recordId || !context?.userId) return { kind: 'refuse' };

    let owner: unknown;
    try {
      const rows = await this.engine.find(object, {
        where: { id: recordId },
        fields: ['id', OWNER_FIELD],
        limit: 1,
        context: SYSTEM_CTX,
      });
      const row: any = Array.isArray(rows) ? rows[0] : undefined;
      if (!row) return { kind: 'refuse' };
      owner = row[OWNER_FIELD];
      if (owner != null && String(owner) === String(context.userId)) return { kind: 'admit' };
    } catch {
      return { kind: 'refuse' };
    }

    if (await this.hasModifyAllBypass(object, context)) return { kind: 'admit' };
    return { kind: 'undecided', owner };
  }

  /**
   * [ADR-0111 D5] Is `(object, recordId)` VISIBLE to the caller? Reads under
   * the CALLER's own context so the security RLS and sharing read filters
   * decide, exactly as a plain find would. Any failure → not visible (fail
   * closed); callers surface that as NOT_FOUND so a missing record and an
   * invisible one are indistinguishable.
   */
  private async isRecordVisible(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<boolean> {
    try {
      const rows = await this.engine.find(object, {
        where: { id: recordId },
        fields: ['id'],
        limit: 1,
        context,
      });
      return Array.isArray(rows) && rows.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * [ADR-0111 D1/D5] The shared pre-flight for every management verb:
   * invisible/missing record → NOT_FOUND (404); visible but unmanageable →
   * PERMISSION_DENIED (403). System context skips both.
   *
   * [ruling 6429330267] A verb that changes the shares (`'change'`) asks the
   * visibility on the write's behalf: a right to read alone does not open it.
   * The plain read then only words the refusal, as PERMISSION_DENIED to a
   * caller who does read the record. Listing the shares is a read and asks the
   * plain read alone.
   */
  private async assertCanManageShares(
    object: string,
    recordId: string,
    context: ExecutionContext,
    verb: 'list' | 'change',
  ): Promise<void> {
    if (context?.isSystem) return;
    const visible = () => this.isRecordVisible(object, recordId, context);
    const admitted = verb === 'change' ? await askedByAWrite(visible) : await visible();
    if (!admitted && (verb === 'list' || !(await visible()))) {
      throw new Error(`NOT_FOUND: ${object}/${recordId} not found`);
    }
    if (!admitted || !(await this.canManageShares(object, recordId, context))) {
      throw new Error(
        `PERMISSION_DENIED: managing shares on ${object}/${recordId} requires record ownership or Modify All Data (ADR-0111 D1)`,
      );
    }
  }

  /**
   * [ADR-0155 ② ruled R2] Why share grants do not count on `object`, or `null`
   * when they do.
   *
   * From the switch on, a sharing-scoped read carries the share arm as the
   * `SharedRecordIds` leaf, which only an evaluator that runs it can answer.
   * ② ruled R2 for the storage that cannot: an object bound to another
   * datasource than `sys_record_share` (D4's first class, the engine's own
   * recognition, `fixedReadLeafClassOf`), and an object whose driver does not
   * list the leaf in its `supports.fixedReadLeaves` (the seam's own reader,
   * `driverEvaluatesFixedReadLeaf`). There the producer writes no share arm,
   * `checkEdit` reads no grant row, and the grant door and the sharing-rule
   * save door refuse a new grant as inert (ADR-0111 D7, `SHARING_NOT_ENABLED`
   * / 422). Owner, queue and approval access are unchanged. A leaf that still
   * reaches such an evaluator is refused by the engine seam (R1 behind R2).
   *
   * `null` also when the engine cannot say (no `getDriverForObject`, or one
   * that throws): the share arm is then written, and the seam is the answer
   * behind it. A recognition that throws counts as no answer, never as a
   * class. An engine that answers with no driver for the object answers R2:
   * nothing could evaluate the arm there.
   *
   * Asked per call, never cached: a datasource binding can change after boot,
   * and both readings are the ones the engine seam itself makes on every read
   * that carries the leaf.
   */
  shareGrantsInertReason(object: string): string | null {
    let recognised: EngineFixedReadLeafClass | null | undefined;
    try {
      recognised = this.engine.fixedReadLeafClassOf?.(SharedRecordIds.read(object, SHARE_ARM_CLASS_PROBE_RECIPIENT));
    } catch {
      recognised = undefined;
    }
    if (recognised?.class === 'other-datasource') {
      return `'${object}' is bound to datasource '${String(recognised.objectDatasource)}' while '${recognised.table}' `
        + `is bound to '${String(recognised.tableDatasource)}': no driver evaluates a share grant across two `
        + 'datasources, so a share row on it would never be consulted (ADR-0155 R2)';
    }
    if (typeof this.engine.getDriverForObject !== 'function') return null;
    let driver: ReturnType<NonNullable<SharingEngine['getDriverForObject']>>;
    try {
      driver = this.engine.getDriverForObject(object);
    } catch {
      return null;
    }
    if (driverEvaluatesFixedReadLeaf(driver, 'SharedRecordIds')) return null;
    const name = typeof driver?.name === 'string' && driver.name !== '' ? driver.name : 'unknown';
    return `'${object}' is stored by driver '${name}', which does not evaluate a share grant (its `
      + 'supports.fixedReadLeaves does not list SharedRecordIds), so a share row on it would never be '
      + 'consulted (ADR-0155 R2)';
  }

  /**
   * [ADR-0155 ② ruled R2] Of `objects`, the ones whose share grants stopped
   * counting at the switch and that hold `sys_record_share` rows, each with
   * {@link shareGrantsInertReason}'s reason: the instrument of the boot report
   * ADR-0111 D10 asks for (`share-arm-boot.ts`).
   *
   * "Stopped" is literal: an object where no share row was consulted before
   * the switch either (a bypass-listed internal, a `controlled_by_parent`
   * detail, an object with no `owner_id`, a federated object whose `owner_id`
   * is the injected anchor) is not named, since nothing changed for it. Each
   * remaining object costs one `limit 1` system read of `sys_record_share`;
   * an object where share grants count costs none. A read that fails leaves
   * its object out, logged at `warn`.
   */
  async inertShareGrantHolders(objects: readonly string[]): Promise<Array<{ object: string; reason: string }>> {
    const holders: Array<{ object: string; reason: string }> = [];
    for (const object of objects) {
      if (this.bypasses(object)) continue;
      const schema = this.engine.getSchema?.(object);
      if (!schema || !hasOwnerField(schema) || hasPhantomOwnerAnchor(schema)) continue;
      if ((schema?.sharingModel ?? schema?.security?.sharingModel) === 'controlled_by_parent') continue;
      const reason = this.shareGrantsInertReason(object);
      if (reason === null) continue;
      try {
        const rows = await this.engine.find('sys_record_share', {
          where: { object_name: object },
          fields: ['id'],
          limit: 1,
          context: SYSTEM_CTX,
        });
        if (Array.isArray(rows) && rows.length > 0) holders.push({ object, reason });
      } catch (err) {
        // Left out of the list, and said so: the report is an instrument,
        // never a gate, but a holder it could not read is not a non-holder.
        this.logger?.warn?.(
          `[sharing] could not read whether '${object}' holds share rows whose grants no longer count `
            + '(ADR-0155 R2); it is left out of the boot report',
          { object, error: err instanceof Error ? err.message : String(err) },
        );
      }
    }
    return holders;
  }

  /**
   * [ADR-0111 D7] Would a `sys_record_share` row on `object` ever be consulted
   * by a read/write decision? Returns the REASON it could not be, or `null`
   * when it could (which includes "this engine cannot tell").
   *
   * ## Why this is a verdict and not an assertion (#8207)
   *
   * This is an **inertness** check, not an authorization check — and the two
   * differ in whether the answer may depend on WHO ASKS. An authorization
   * check legitimately varies by caller; inertness does not. Whether a share
   * row can ever be read is a property of the OBJECT: the gates that would
   * consult it (`buildReadFilter`, `checkEdit`, `checkDelete`) never see the
   * granter at all. So the verdict is computed here, caller-free, and the two
   * pre-flights below decide only what to do with it.
   *
   * `null` for an engine that cannot answer — no `getSchema`, or a name it
   * does not resolve. Absence of a schema is absence of EVIDENCE of inertness,
   * not evidence of liveness, and this function's job is to name a certainty.
   * The non-system pre-flight still turns an unresolvable name into NOT_FOUND
   * ({@link assertSharingEnforced}); that is an EXISTENCE verdict, which is a
   * different act and stays where it was.
   *
   * ## The one arm the recipient's population decides (#25549)
   *
   * The `public` arm used to be caller-free AND recipient-free: a public model
   * reads every row for everyone, so no row was ever consulted. That stopped
   * being true for one population. An EXTERNAL principal meets an owner_only
   * floor on a public object ({@link owdForPrincipal}, ruling of record
   * 6355206139), so `buildReadFilter`, `checkEdit` and `checkDelete` DO read
   * its `sys_record_share` rows there. The verdict therefore takes the
   * recipient's population as a second input — still never the granter's:
   *
   *  - `recipient` omitted — "for every recipient": the arm refuses, as before;
   *  - `'external'` — the recipient is an `external` member of the record's
   *    organization, and the arm admits it (`owner_id` present and not a
   *    federated phantom anchor, since the floor composes over that column);
   *  - `'internal'` / `'unknown-organization'` — the arm refuses, naming why.
   *
   * Every other arm (bypass, `controlled_by_parent` — ADR-0111 D7.2, owner-less,
   * phantom anchor) ignores the population: no gate reads a row there for anyone.
   */
  private inertGrantReason(object: string, recipient?: RecipientStanding): string | null {
    if (this.bypasses(object)) {
      return `'${object}' bypasses record sharing; a share row on it would never be consulted`;
    }
    if (typeof this.engine.getSchema !== 'function') return null;
    const schema = this.engine.getSchema(object);
    if (!schema) return null;
    const declared = schema?.sharingModel ?? schema?.security?.sharingModel;
    if (declared === 'controlled_by_parent') {
      return `'${object}' is controlled by its parent (master-detail); share the master record instead`;
    }
    const isPublic = effectiveSharingModel(schema) === 'public';
    if (isPublic || !hasOwnerField(schema)) {
      // [#25549] The external floor composes over `owner_id`, so the arm can lift
      // only where that column is real: present, and not a phantom anchor.
      if (recipient !== undefined && isPublic && hasOwnerField(schema) && !hasPhantomOwnerAnchor(schema)) {
        // [ADR-0155 ② ruled R2] …and only where the storage evaluates the
        // share arm: the floor's grant would be read through it.
        if (recipient === 'external') return this.shareGrantsInertReason(object);
        return recipient === 'internal'
          ? `'${object}' has a public sharing model, so a share row on it is consulted only for an `
            + `external member of the record's organization, and the recipient is not one`
          : `'${object}' has a public sharing model, so a share row on it is consulted only for an `
            + `external member of the record's organization, and that organization could not be resolved`;
      }
      return `'${object}' is not under record-sharing enforcement `
        + `(public sharing model or no '${OWNER_FIELD}' field); a share row on it would never be consulted`;
    }
    // [#8119] …and an `owner_id` the REGISTRY injected into a FEDERATED object is
    // not an owner column either — it is the one case `hasOwnerField` answers YES
    // about a column that is not there. The platform provisions no storage for a
    // federated object (`Engine.syncObjectSchema` returns early for
    // `isFederatedObject`), so the ownership fast-path behind `checkEdit` /
    // `checkDelete` selects `owner_id` off a remote table that has no such column.
    //
    // MEASURED on a booted showcase stack (SQLite external datasource, an
    // unstamped federated object bound to remote table `customers`): that lookup
    // does NOT raise. The driver DISCARDS the whole projection when it names a
    // column the remote table lacks and returns the full row, which simply has no
    // `owner_id` key — so `matchesOwnerScope` reads `owner == null`, returns
    // false, and both gates answer `deny` for every principal at every write
    // DEPTH (`org` included: the null-owner short-circuit runs before the scope is
    // consulted). Only the `modifyAllRecords` bypass can still reach `allow`, and
    // it does so without reading a share row.
    //
    // [#8418] The measurement was taken on SQLite, but the non-throwing recovery
    // is NOT a SQLite property — this comment and #8209's changeset both used to
    // say it was, and that UNDERSTATED the reach. The projection rung is gated by
    // the driver's single shared `isUnresolvableColumnError` predicate, which
    // spells all three dialects it speaks: `no such column` (SQLite), `column …
    // does not exist` (Postgres) and, since #8926, `Unknown column '…'` (MySQL).
    // One predicate, one ladder, so the silent `deny` reproduces on EVERY
    // supported dialect rather than in one developer environment.
    //
    // A grant here is therefore inert BY CONSTRUCTION — the ADR-0078
    // silently-inert trap this whole guard (ADR-0111 D7) exists to close: "share"
    // succeeds and nothing is shared. Measured pre-fix, an admin's grant on such
    // an object minted a real `sys_record_share` row that no verdict can ever
    // consult. Refusing is the fail-closed direction and costs no live access:
    // the row it declines to write could never have granted any.
    //
    // ⛔ Deliberately NOT paired with a change to `checkEdit` / `checkDelete`.
    // Those REFUSE today, which is safe; widening them to `abstain` would hand
    // the row to another authority and can turn a refusal into an allow. That is
    // a decision, recorded on #8119, not a rider on this guard.
    //
    // A federated object whose author DECLARED a real remote `owner_id` keeps its
    // shares — see `federated-phantom-anchors.ts` for why this is a provenance
    // test and not an `external` test.
    if (hasPhantomOwnerAnchor(schema)) {
      return `'${object}' is federated (ADR-0015) and its '${OWNER_FIELD}' is the `
        + `platform's injected anchor, not a remote column — the record-level gates read it off a `
        + `table that does not have it, so a share row on it would never be consulted`;
    }
    // [ADR-0155 ② ruled R2] ADR-0111 D7's arm for the storage rows: no gate
    // consults a share row on an object whose storage cannot evaluate the share
    // arm. Asked LAST, so every arm above keeps the attribution it shipped
    // with (a new branch above the public check would re-attribute a shipped
    // object's refusal); it answers only where nothing above already refuses.
    return this.shareGrantsInertReason(object);
  }

  /**
   * [ADR-0111 D7 / #8207] Refuse a grant whose row could never be consulted.
   * The caller-independent half of the pre-flight — run for EVERY caller,
   * system included (see {@link inertGrantReason} for why "who asks" is not an
   * input to this question).
   */
  private assertNotInertGrant(object: string): void {
    const reason = this.objectInertReason(object);
    if (reason) throw new Error(`SHARING_NOT_ENABLED: ${reason}`);
  }

  /**
   * The caller-independent D7 verdict on `object`: why no share row on it
   * could ever be consulted, whoever the recipient is, or `null`.
   */
  private objectInertReason(object: string): string | null {
    // [#25549] The arm the recipient's population decides is the recipient
    // half's ({@link assertRecipientNotInert}), asked once the organization is known.
    if (this.recipientDecidesInertness(object)) return null;
    return this.inertGrantReason(object);
  }

  /**
   * [#30621] The save door's refusal for a sharing rule on `object`, or `null`
   * when a rule there can grant.
   *
   * A rule on an object no sharing gate consults saved and then did nothing:
   * its reconcile met {@link assertNotInertGrant} and wrote no row. This reads
   * the SAME verdict ({@link objectInertReason}), so the save door and the
   * reconcile cannot disagree about which objects are under enforcement. The
   * sentence adds what the administrator can do about it.
   */
  sharingRuleObjectRefusal(object: string): string | null {
    const reason = this.objectInertReason(object);
    if (!reason) return null;
    return `A sharing rule on '${object}' would never share anything: ${reason}. ${this.sharingRuleObjectRemedy(object)}`;
  }

  /**
   * [#33912] The refusal of a `user` recipient no sharing gate could ever
   * match, or `null` when `recipientId` resolves.
   *
   * "Resolves" is the scope the gates consult, never wider and never narrower:
   *
   * - **Behind a wall** (`group` / `isolated`, {@link organizationScopeRequired})
   *   with the grant's organization known: a `sys_member` of THAT organization
   *   (`organizationMemberStanding`, the engine's one membership predicate).
   *   The record's own wall admits nobody else, so a share to a user of
   *   another organization is as inert as one to an id that does not exist —
   *   and it is refused with the SAME sentence, byte for byte, so the door is
   *   no oracle for who exists in another tenant. A banned member resolves:
   *   the ban is a sign-in fact, and the share applies again the moment it
   *   lapses.
   * - **Behind a wall with NO organization** (the record's organization read
   *   failed, or the record carries none and the session has no active one):
   *   nothing is judged, every recipient resolves. Such a row cannot be
   *   stamped, so the engine refuses its insert for every recipient alike
   *   (`ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED`, ADR-0131 D9) and nothing
   *   inert is written. Asking the deployment-wide `sys_user` here would
   *   refuse an unknown id with 400 and let a user of any organization through
   *   to that 500 — telling the caller the id exists in some tenant.
   * - **Behind a wall on a deployment that registers no membership table**:
   *   there is no organization to be a member of, so a `sys_user` row with that
   *   id.
   * - **`single`**: a `sys_user` row with that id. No organization wall
   *   stands between the record and any user of the deployment.
   *
   * A deployment that registers no `sys_user` at all has no directory to
   * resolve against, and the check stands aside rather than refuse every
   * grant. A failed read throws: the write fails loudly, never unjudged.
   */
  async userRecipientRefusal(
    recipientId: string,
    organizationId: string | null,
    subject: 'record' | 'rule',
  ): Promise<string | null> {
    if (await this.userRecipientResolves(recipientId, organizationId)) return null;
    return subject === 'record'
      ? `recipientId ${JSON.stringify(recipientId)} does not name a user this record can be shared with, `
        + 'so no access check would ever match the share. Name an existing user '
        + "(on a multi-organization deployment, a member of the record's organization)."
      : `recipientId ${JSON.stringify(recipientId)} does not name a user this rule can share with, `
        + 'so the rule would grant no one access. Name an existing user '
        + "(on a multi-organization deployment, a member of the rule's organization).";
  }

  private async userRecipientResolves(userId: string, organizationId: string | null): Promise<boolean> {
    const registered = (object: string): boolean => {
      if (typeof this.engine.getSchema !== 'function') return false;
      try {
        return Boolean(this.engine.getSchema(object));
      } catch {
        return false;
      }
    };
    if (this.organizationScopeRequired()) {
      // No organization under a wall: the engine's refusal answers every
      // recipient alike (see the jsdoc above), so nothing is asked here.
      if (!organizationId) return true;
      const standing = await organizationMemberStanding(
        {
          hasObject: registered,
          find: (object, where, context, limit) =>
            this.engine.find(object, { where, context, ...(limit ? { limit } : {}) }) as Promise<any[]>,
        },
        userId,
        organizationId,
      );
      if (standing === 'member' || standing === 'banned') return true;
      if (standing === 'not_member') return false;
      // `unconfirmable`: no membership table, so no organization to be a member of.
    }
    if (!registered('sys_user')) return true;
    const users = await this.engine.find('sys_user', {
      where: { id: userId },
      fields: ['id'],
      limit: 1,
      context: SYSTEM_CTX,
    });
    return Array.isArray(users) && users.length > 0;
  }

  /** [#30621] How to make `object` one a sharing rule applies to, per D7 arm. */
  private sharingRuleObjectRemedy(object: string): string {
    if (this.bypasses(object)) {
      return 'Record sharing cannot be turned on for this platform object; author the rule on an object that uses record sharing.';
    }
    const schema = typeof this.engine.getSchema === 'function' ? this.engine.getSchema(object) : undefined;
    const declared = schema?.sharingModel ?? schema?.security?.sharingModel;
    if (declared === 'controlled_by_parent') {
      return 'Author the rule on its master object instead.';
    }
    // Asked before the model: a federated object whose `owner_id` is the
    // injected anchor already HAS that field, public or not, and a private
    // model would still meet the phantom-anchor refusal.
    if (schema && hasOwnerField(schema) && hasPhantomOwnerAnchor(schema)) {
      return `To use sharing rules on it, declare a real remote '${OWNER_FIELD}' column on the federated object.`;
    }
    const modelRemedy = `To use sharing rules on it, give the object a private or read-only sharing model `
      + `(sharingModel: 'private' or 'read') and an '${OWNER_FIELD}' field.`;
    // [ADR-0155 ② ruled R2] In the verdict's own order: the storage arm is the
    // reason only where the model and the owner column already allow sharing.
    if (schema && (effectiveSharingModel(schema) === 'public' || !hasOwnerField(schema))) return modelRemedy;
    if (this.shareGrantsInertReason(object)) {
      return `To use sharing rules on it, store '${object}' on the datasource of 'sys_record_share', on a driver `
        + 'that evaluates share grants (the SQL drivers do).';
    }
    return modelRemedy;
  }

  /**
   * [#25549] Does the D7 verdict on `object` depend on the recipient — refused
   * for every recipient, admitted for an external one? Defined by the verdict
   * itself, so it cannot drift from {@link inertGrantReason}.
   */
  private recipientDecidesInertness(object: string): boolean {
    return this.inertGrantReason(object) !== null && this.inertGrantReason(object, 'external') === null;
  }

  /**
   * [#25549] The recipient half of the D7 pre-flight, run for every caller once
   * the grant's organization is resolved: on an object whose verdict the
   * recipient's population decides, refuse unless the recipient is an
   * `external` member of THAT organization. A user who is external in one
   * organization and a member of another is judged where the record lives.
   *
   * The refusal is the same `SHARING_NOT_ENABLED` (422) as the object half,
   * marked with {@link INTERNAL_RECIPIENT_REFUSAL} so the rule materialiser can
   * skip the recipient and keep its pass going ({@link isInternalRecipientRefusal}).
   */
  private async assertRecipientNotInert(
    object: string,
    recipientId: string,
    organizationId: string | null,
  ): Promise<void> {
    if (!this.recipientDecidesInertness(object)) return;
    const standing: RecipientStanding = organizationId
      ? ((await this.isExternalMemberIn(recipientId, organizationId)) ? 'external' : 'internal')
      : 'unknown-organization';
    const reason = this.inertGrantReason(object, standing);
    if (reason) {
      throw Object.assign(new Error(`SHARING_NOT_ENABLED: ${reason}`), { [INTERNAL_RECIPIENT_REFUSAL]: true });
    }
  }

  /**
   * [#25549] Is `userId` an `external` member of `organizationId`? The same
   * population test as the stage-1 doors (plugin-auth `isExternalMembershipRole`):
   * a `sys_member` row in that organization whose role list is exactly
   * `external`. The authorization resolver projects `org_external` from a list
   * that CONTAINS it; the two agree on every row the engine admits, because a
   * list carrying `external` beside another role is refused at write.
   */
  private async isExternalMemberIn(userId: string, organizationId: string): Promise<boolean> {
    const rows = await this.engine.find('sys_member', {
      where: { user_id: userId, organization_id: organizationId },
      fields: ['role'],
      limit: 10,
      context: { ...SYSTEM_CTX, tenantId: organizationId },
    });
    return (Array.isArray(rows) ? rows : []).some((m: any) => isExternalMembershipRole(m?.role));
  }

  /**
   * The NON-system pre-flight: the object must EXIST, and a share row on it
   * must be one the gates would consult.
   *
   * The existence half is deliberately not part of {@link assertNotInertGrant}.
   * A caller who names an object that does not resolve has made a mistake and
   * deserves NOT_FOUND (REST: 404); the rule evaluator reconciling under a
   * system context has a stored `object_name` and an engine that may not have
   * that schema registered at this instant, and hard-failing its pass on that
   * would break a legitimate write to answer a question nobody asked.
   */
  private assertSharingEnforced(object: string): void {
    if (
      !this.bypasses(object)
      && typeof this.engine.getSchema === 'function'
      && !this.engine.getSchema(object)
    ) {
      throw new Error(`NOT_FOUND: unknown object '${object}'`);
    }
    this.assertNotInertGrant(object);
  }

  /**
   * Upsert a share row. Returning the existing row when an identical
   * grant already exists keeps the REST endpoint idempotent.
   *
   * [ADR-0111 D1/D7] Non-system callers must hold {@link canManageShares} on
   * the record; the recipient must be a `user` (the only type any gate
   * enforces); and the object must be in an enforcing sharing posture. The
   * upsert matches on `(object, record, recipient, source)`, plus `source_id`
   * for a materialised grant, so a manual grant never clobbers a
   * rule-materialised row (and vice versa) and one rule never clobbers
   * another's — when several exist, the gates' `$in` queries make the widest
   * level win (grants are additive).
   */
  async grant(
    input: GrantShareInput,
    context: ExecutionContext,
  ): Promise<RecordShare> {
    if (!input.object) throw new Error('VALIDATION_FAILED: object is required');
    if (!input.recordId) throw new Error('VALIDATION_FAILED: recordId is required');
    if (!input.recipientId) throw new Error('VALIDATION_FAILED: recipientId is required');

    const recipientType = input.recipientType ?? 'user';
    // [ADR-0111 D7] Only `user` recipients are consulted by the read/write
    // gates; persisting any other type would be a silently inert grant
    // (ADR-0078). Group / position / business-unit principals are delivered
    // via sharing rules, whose evaluator expands them into per-user rows; the
    // refusal names the rule recipient for each declared value
    // (`RULE_ROUTE_BY_RECORD_SHARE_RECIPIENT`), because the rule vocabulary
    // does not spell every one of them the same way (`group` is `team`).
    if (recipientType !== 'user') {
      // [ADR-0138 D8] A retired value no longer typechecks, yet still reaches
      // here untyped. It is told where guest access lives, never that a sharing
      // rule delivers it: the rule vocabulary retired the same recipient.
      const retired = retiredRecipientTypeRefusal(recipientType);
      throw new Error(
        retired !== undefined
          ? `VALIDATION_FAILED: ${retired}`
          : `VALIDATION_FAILED: recipientType must be 'user' (received ${JSON.stringify(recipientType)}) — `
            + nonUserRecipientTypeRemedy(recipientType),
      );
    }
    // Validate BEFORE any write. Previously anything at all was persisted
    // verbatim, so a typo'd level became a grant that no gate ever matched — a
    // share row that looks granted and enforces nothing (#3865). `full`
    // normalises to `edit` (what it always meant); everything unrecognised is a
    // loud VALIDATION_FAILED the REST layer maps to 400.
    const accessLevel: ShareAccessLevel = normalizeAccessLevel(input.accessLevel, 'read');
    const source = input.source ?? 'manual';

    // [ADR-0111 D1/D7] Authorization + posture, service-side so every caller
    // is covered (#3902 ③ — the REST route used to hand any signed-in user
    // straight to this SYSTEM_CTX write path).
    //
    // [#8207] The two halves are split by WHAT THEY ASK, not by convenience.
    //
    //   D1 (`assertCanManageShares`) is an AUTHORIZATION check: "may this
    //   principal manage shares on this record?". A rule is not a principal
    //   and has no ownership to prove, so the system context rightly skips it.
    //
    //   D7 (`assertNotInertGrant`) is an INERTNESS check: "would any gate ever
    //   read this row?". Its answer does not depend on who asks — the gates
    //   that would consult the row never see the granter — so exempting the
    //   system context made the guard answer a question it was not asked.
    //
    // The comment this replaced justified the whole-block skip as "the rule
    // evaluator materialises through here under its own validation". MEASURED
    // on `origin/main` @ a7e94e990: it does not. A rule defined against a
    // `public_read_write` object, an owner-less object, a
    // `controlled_by_parent` detail, a federated phantom-anchor object
    // (#8119), or a bypass object is accepted by `defineRule` and materialises
    // real `sys_record_share` rows through `SharingRuleService.reconcile` —
    // five for five, `grantsCreated: 1` each. The "own validation" the old
    // comment relied on is not there, so the guard was the only thing standing
    // between an authored rule and rows no verdict can ever consult.
    //
    // Refusing costs no live access, on either path: the row it declines to
    // write could never have granted any. Every system caller of this method
    // is the rule evaluator's reconcile (`reconcile` / `reconcileForRecord`),
    // and each of its entry points already treats a per-rule throw as
    // best-effort — the boot backfill, the object-wide re-grant and the
    // bu-tree re-grant queue log and continue, and the write hooks catch so a
    // user's insert/update is never failed by it.
    // [commit 3f64fe6c6] The organization this grant belongs to, resolved here so BOTH
    // halves of the upsert carry it. A rule-materialised grant carries the
    // rule's organization (the evaluator threads it — see
    // `SharingRuleService.criteriaContext`); a direct grant carries the shared
    // record's. The resolution runs after the authorization pre-flight so a
    // refused caller never pays the record read.
    let organizationId: string | null;
    // [#33912] Only a direct grant has its recipient judged (below).
    let judgeRecipient = false;
    if (context?.isSystem) {
      this.assertNotInertGrant(input.object);
      organizationId = await this.resolveSystemGrantOrganization(input, context);
    } else {
      // [ADR-0111 D7] A direct grant is a manual share — refused here, ahead
      // of every read, so a refused caller pays nothing.
      assertDirectGrantIsManual(input);
      this.assertSharingEnforced(input.object);
      await this.assertCanManageShares(input.object, input.recordId, context, 'change');
      organizationId = await this.resolveDirectGrantOrganization(input, context);
      judgeRecipient = true;
    }
    // [#25549] The recipient half, on both paths: after authorization, so a
    // refused caller never learns a recipient's population, and after the
    // organization, because the population is judged in it.
    await this.assertRecipientNotInert(input.object, input.recipientId, organizationId);
    // [#33912] The recipient must be a user the gates could ever match: the
    // read and write gates look a share up by `recipient_id = context.userId`,
    // so an id naming no user — or, behind a wall, a user who cannot enter the
    // record's organization — is a row that looks granted and enforces
    // nothing, the class #3865 closed for the access level and D7 for the
    // recipient type. Asked after authorization (a refused caller learns
    // nothing about the directory), after the organization (membership is
    // judged in it) and after both D7 halves, so the inertness verdict stays
    // one answer per object and recipient population whoever calls (#8207).
    // The direct path only: rule-materialised grants are the platform's own
    // writes, and their recipient is judged where the rule is authored
    // (`SharingRuleService.defineRule`).
    if (judgeRecipient) {
      const unresolved = await this.userRecipientRefusal(input.recipientId, organizationId, 'record');
      if (unresolved) throw new Error(`VALIDATION_FAILED: ${unresolved}`);
    }

    // Upsert: if a row with same (object, record, recipient, source) exists,
    // update its access level / reason; otherwise insert a new one. `source`
    // is part of the key (ADR-0111 D7): a manual grant must not clobber a
    // rule-materialised row — the rule's next reconcile would fight it (flip
    // it back or purge it), leaving access flapping between the two answers.
    //
    // A materialised grant's `source_id` is part of the key too: one row per
    // (rule, recipient). Two rules reaching one user on one record are two
    // grants, and the gates' `$in` reads already take the widest level across
    // rows, so the effective access is the highest any rule grants. Keyed
    // without it, the second rule found the first rule's row and overwrote its
    // level and `source_id`: the last rule written won whatever its level
    // (edit then read left read), and because every rule reconciles and
    // revokes by its own `source_id`, the merged row belonged to whichever
    // rule wrote last — revoking that rule took away access the other rule
    // still grants, and the other rule's revoke found nothing to remove.
    // Only the rule evaluator's SYSTEM path supplies a `source_id` that names a
    // rule. A manual grant, and any grant made outside the rule evaluator, keeps
    // the four-part key, so a repeated grant of that kind still upserts its one
    // row.
    const sourceId = context?.isSystem && source !== 'manual' && input.sourceId ? input.sourceId : undefined;
    const parts: ShareGrantParts = {
      object_name: input.object,
      record_id: input.recordId,
      recipient_type: recipientType,
      recipient_id: input.recipientId,
      source,
      ...(sourceId !== undefined ? { source_id: sourceId } : {}),
    };
    // One grant is one row (`share-grant-row.ts`). A grant found stored as
    // several rows is reduced to one here, the repeats first, so no row is left
    // at another level than the one asked for. Two callers that both find none
    // both insert, and the unique `grant_key` refuses the second: it reads the
    // row that landed and writes its own level onto it.
    for (let attempt = 1; ; attempt += 1) {
      const standing = await this.engine.find('sys_record_share', { where: { ...parts }, context: SYSTEM_CTX });
      const now = new Date().toISOString();
      const [row, ...others]: any[] = keptRowFirst(Array.isArray(standing) ? standing : []);
      if (row) {
        // Outside the rule evaluator a grant names no rule, so what was found may be several rules' grants.
        const repeats = others.filter((r) => source === 'manual' || (r.source_id ?? null) === (row.source_id ?? null));
        if (repeats.length > 0) {
          await this.engine.delete('sys_record_share', {
            where: { id: { $in: repeats.map((r) => r.id) } },
            multi: true,
            context: SYSTEM_CTX,
          });
        }
        const patch: any = {
          id: row.id,
          // [commit 3f64fe6c6] The update half stamps too: a row written before the writer
          // was repaired carries NULL, and the next grant that touches it is the
          // cheapest repair there is. A resolution of `null` leaves the stored
          // value alone rather than clearing one the backfill already wrote.
          ...(organizationId ? { organization_id: organizationId } : {}),
          access_level: accessLevel,
          source,
          source_id: input.sourceId ?? row.source_id ?? null,
          reason: input.reason ?? row.reason ?? null,
          updated_at: now,
        };
        // [commit 3f64fe6c6] The organization rides the write context as well as the row —
        // `{ isSystem, tenantId }` is the shape #8844's refusal prescribes for a
        // system write, the same chokepoint a session write goes through
        // (`ObjectQLEngine.buildDriverOptions` → `DriverOptions.tenantId`), and
        // what satisfies the driver's tenant audit. On this verb the driver's
        // scope keeps a NULL row in reach (`organization_id = ? OR IS NULL`) and,
        // exactly as on `sys_upload_session`, a row stamped with a DIFFERENT
        // organization stays out of it — the wall, not a defect. Out of reach
        // is LOUD, not silent (measured 2026-09-02): the engine reports the
        // unreachable row as `RECORD_NOT_FOUND` (404) and this call throws it,
        // so a reconcile pass that meets one aborts there instead of counting
        // an update it never landed (pinned in record-share-organization-stamp).
        await this.engine.update('sys_record_share', patch, {
          context: { ...SYSTEM_CTX, tenantId: organizationId ?? undefined },
        });
        return { ...row, ...patch } as RecordShare;
      }

      const created: any = {
        id: makeShareId(),
        // [commit 3f64fe6c6] Carried on the row literal itself, explicitly `null` when
        // nothing resolved: `sys_record_share` is tenant-scoped in the #13491
        // ledger, so an organization-less system insert is the engine's to
        // decide — derived on a `single` install, REFUSED loudly on a walled one
        // (`ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED`, #8844) — never a silent
        // NULL row on a table a tenant read will one day scope.
        organization_id: organizationId,
        object_name: input.object,
        record_id: input.recordId,
        recipient_type: recipientType,
        recipient_id: input.recipientId,
        access_level: accessLevel,
        source,
        source_id: input.sourceId ?? null,
        granted_by: context.userId ?? null,
        reason: input.reason ?? null,
        created_at: now,
        updated_at: now,
      };
      // [commit 3f64fe6c6] Same write context as the update half — see the note there.
      try {
        // A rule's grants are written inside the record write that caused them, and
        // that write goes on when the unique key refuses one: hence the savepoint.
        await runInSavepoint(this.engine, () =>
          this.engine.insert('sys_record_share', { ...created, grant_key: shareGrantKey(parts) }, {
            context: { ...SYSTEM_CTX, tenantId: organizationId ?? undefined },
          }));
        return created as RecordShare;
      } catch (err) {
        if (attempt >= GRANT_ATTEMPTS || !isUniqueViolationError(err)) throw err;
      }
    }
  }

  /**
   * [commit 3f64fe6c6] The organization a SYSTEM caller's grant belongs to.
   *
   * First the organization the caller THREADS: `SharingRuleService.reconcile`
   * / `reconcileForRecord` pass the rule's own `criteriaContext`, so a
   * rule-materialised grant carries the rule's organization — the 2026-09-02
   * ruling's first pin, and the same organization the rule's criteria sweep
   * ran under (#10119), which is what makes the grant and the sweep agree.
   * A platform-global rule (`organization_id = null`, #7795) carries none and
   * sweeps every organization; its grant then belongs where the record does.
   *
   * `tenantId` is read through {@link activeOrganizationId} — the ONE field
   * every transport and every system writer puts the organization on; the
   * #8844 refusal prescribes exactly `{ isSystem: true, tenantId }`.
   */
  private async resolveSystemGrantOrganization(
    input: GrantShareInput,
    context: ExecutionContext,
  ): Promise<string | null> {
    const threaded = activeOrganizationId(context);
    if (threaded) return threaded;
    const reading = await this.recordOrganization(input.object, input.recordId);
    // `none` and `read-failed` both end here: this path has no session
    // organization to substitute, so both are the engine's to decide.
    return reading.kind === 'organization' ? reading.organizationId : null;
  }

  /**
   * [commit 3f64fe6c6] The organization a DIRECT grant belongs to: the organization of
   * the record being shared (the ruling's second pin), read from the record
   * itself — never the caller's active organization first, which under a
   * `single` posture holding several organizations may not be the record's.
   *
   * The acting session's organization is the FALLBACK for a record that
   * carries NONE — an object with no tenant column, or an organization-less
   * row — the `sys_approval_request` writer's ruled shape (subject first, the
   * acting context second). It is a fact of the write, not a guess: a
   * principal is sharing a record from inside an organization. When neither
   * exists the grant carries `null` and the engine's #8844 rule decides.
   *
   * It is NOT the fallback for a record whose organization could not be READ.
   * Those are different facts and {@link recordOrganization} keeps them
   * apart: a record with no organization has nothing the session's could
   * contradict, while a record whose read failed may well carry one — and a
   * `single` install holding several organizations, or a `group` member
   * active in a sibling organization, puts the session in a different one.
   * Stamping the session's there writes the grant into an organization the
   * record is not in: invisible to the record's organization under a
   * tenant-scoped read, visible to the sibling's, and not NULL, so the
   * backfill could never repair it. #8844's rule is that guessing a tenant is
   * strictly worse than refusing, so a failed read yields `null` and the
   * engine's ruled derive-or-refuse decides the row — derived on a
   * single-organization install (where it can only be the record's), refused
   * loudly (`ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED`) everywhere else.
   * (The BLOCKING finding of this change's 2026-09-02 contract review.)
   */
  private async resolveDirectGrantOrganization(
    input: GrantShareInput,
    context: ExecutionContext,
  ): Promise<string | null> {
    const reading = await this.recordOrganization(input.object, input.recordId);
    if (reading.kind === 'organization') return reading.organizationId;
    if (reading.kind === 'none') return activeOrganizationId(context);
    // `read-failed`: nothing is known about the record's organization, and
    // the acting session's is not a stand-in for it — see above.
    return null;
  }

  /**
   * [commit 3f64fe6c6] The organization `(object, recordId)` is walled by, read off the
   * column the object is actually walled by ({@link resolveTenantFieldName}:
   * ADR-0066 opt-out → declared `tenancy.tenantField` → injected
   * `organization_id`), under the system context so field-level masking cannot
   * hide the column from the decision — the same reading
   * {@link canManageShares} takes of the owner column.
   *
   * Three readings, kept apart by {@link RecordOrganizationReading}:
   * `organization` when the record carries one; `none` for an object with no
   * tenant column, a record that is gone, or an organization-less row; and
   * `read-failed` when the read threw. The last is logged and is NOT a `none`:
   * a read that did not happen must not pass for a record with no
   * organization — the direct path substitutes the acting session's
   * organization for `none` and must never do so here — and the write it
   * feeds ends in the engine's ruled derive-or-refuse rather than in a
   * silently stamped guess.
   */
  private async recordOrganization(object: string, recordId: string): Promise<RecordOrganizationReading> {
    const tenantField = this.tenantFieldOf(object);
    if (!tenantField) return NO_RECORD_ORGANIZATION;
    try {
      const rows = await this.engine.find(object, {
        where: { id: recordId },
        fields: ['id', tenantField],
        limit: 1,
        context: SYSTEM_CTX,
      });
      const row: any = Array.isArray(rows) ? rows[0] : undefined;
      const value = row?.[tenantField];
      return typeof value === 'string' && value.trim() !== ''
        ? { kind: 'organization', organizationId: value }
        : NO_RECORD_ORGANIZATION;
    } catch (err: any) {
      // [commit 3f64fe6c6] The id stays out of the string: it reaches operators. The
      // text says what the failed read does NOT do — substitute the acting
      // session's organization — because that is the one thing a reader of
      // this line needs to know the row was spared.
      this.logger?.warn?.(
        '[sharing] could not read the shared record\'s organization — the grant carries none from it, '
          + 'the acting session\'s organization is NOT substituted for the record\'s, '
          + 'and the engine\'s system-write organization rule decides the row '
          + '(derived on a single-organization install, refused on a walled one)',
        { object, recordId, error: err?.message },
      );
      return RECORD_ORGANIZATION_READ_FAILED;
    }
  }

  /** [commit 3f64fe6c6] The tenant column of `object`, or `null` when it has none / the engine cannot say. */
  private tenantFieldOf(object: string): string | null {
    if (typeof this.engine.getSchema !== 'function') return null;
    let schema: unknown;
    try {
      schema = this.engine.getSchema(object);
    } catch {
      return null;
    }
    return schema ? resolveTenantFieldName(schema) : null;
  }

  /**
   * Delete a share row by id.
   *
   * [ADR-0111 D4] `revoke(shareId)` used to delete unconditionally — any
   * signed-in user holding (or enumerating) a share id could silently strip
   * any user's access to any record (#3902 ①). Non-system callers now must:
   * hold {@link canManageShares} on the share's record (revoke is SYMMETRIC
   * with grant — no granter exception); pass a `scope` match when the caller
   * supplies one (the REST route forwards its URL's object/record, so a share
   * id cannot be revoked through an unrelated path); and target a `manual`
   * row — rule-materialised grants would be silently re-granted on the next
   * reconcile, so "revoked" would be a lie (deactivate the rule instead).
   * It ends the grant: every row stored for the same record and recipient by a
   * person goes, not the named row alone.
   * System callers keep the historical delete-by-id no-op-when-missing
   * behaviour (the rule evaluator's reconciliation path).
   */
  async revoke(
    shareId: string,
    context: ExecutionContext,
    scope?: { object: string; recordId: string },
  ): Promise<void> {
    if (!shareId) throw new Error('VALIDATION_FAILED: shareId is required');
    if (context?.isSystem) {
      try {
        await this.engine.delete('sys_record_share', {
          where: { id: shareId },
          context: SYSTEM_CTX,
        });
      } catch (err) {
        // Another server removed the row first, which is what the caller wanted. Read again, because
        // a hook inside the delete may answer the same of another record: then this row still stands.
        const { code, object } = (err ?? {}) as { code?: unknown; object?: unknown };
        if (code !== 'RECORD_NOT_FOUND' || object !== 'sys_record_share') throw err;
        const standing = await this.engine.find('sys_record_share', {
          where: { id: shareId },
          fields: ['id'],
          limit: 1,
          context: SYSTEM_CTX,
        });
        if (standing.length > 0) throw err;
      }
      return;
    }

    const rows = await this.engine.find('sys_record_share', {
      where: { id: shareId },
      limit: 1,
      context: SYSTEM_CTX,
    });
    const row: any = Array.isArray(rows) ? rows[0] : undefined;
    // Missing row and scope-mismatched row are the same 404 — neither
    // confirms the share's existence to a caller who cannot manage it.
    if (!row) throw new Error(`NOT_FOUND: share ${shareId} not found`);
    if (
      scope
      && (String(row.object_name) !== String(scope.object)
        || String(row.record_id) !== String(scope.recordId))
    ) {
      throw new Error(`NOT_FOUND: share ${shareId} not found on ${scope.object}/${scope.recordId}`);
    }
    await this.assertCanManageShares(String(row.object_name), String(row.record_id), context, 'change');
    if (row.source != null && row.source !== 'manual') {
      throw new Error(
        `CONFLICT: share ${shareId} is materialised by source '${row.source}' and would be re-granted `
        + `on the next reconciliation — deactivate or edit its sharing rule instead (ADR-0111 D4)`,
      );
    }
    // Every row of the grant, not the one named: a grant stored as more than one
    // row is still one grant.
    await this.engine.delete('sys_record_share', {
      where: {
        object_name: row.object_name,
        record_id: row.record_id,
        recipient_type: row.recipient_type,
        recipient_id: row.recipient_id,
        $or: [{ source: 'manual' }, { source: null }],
      },
      multi: true,
      context: SYSTEM_CTX,
    });
  }

  /**
   * List share rows for `(object, recordId)`.
   *
   * [ADR-0111 D5] Management-gated for non-system callers: enumerating who
   * can see a record is both an information disclosure and the exact recon
   * that hands an attacker the share ids the revoke gate protects (#3902 ②).
   * Salesforce's Sharing Detail page is likewise owner/hierarchy/admin-only.
   * "What is shared with me / by me" is served by the self-scoped
   * `sys_record_share` read surface instead.
   *
   * [ADR-0170 D4] A share with a business unit is one line, for the unit and
   * its width. ⛔ The people in the unit are not listed. Every line a rule wrote
   * carries that rule's name (`rule_name`).
   */
  async listShares(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<RecordShare[]> {
    if (!context?.isSystem) {
      await this.assertCanManageShares(object, recordId, context, 'list');
    }
    const rows = await this.engine.find('sys_record_share', {
      where: { object_name: object, record_id: recordId },
      orderBy: [{ field: 'created_at', order: 'desc' }],
      limit: 500,
      context: SYSTEM_CTX,
    });
    return withRuleNames(this.engine, Array.isArray(rows) ? (rows as RecordShare[]) : [], this.logger);
  }

  /**
   * [#5103] Revoke EVERY `sys_record_share` row belonging to records that have
   * just been deleted — regardless of `source`.
   *
   * This is the one place manual shares are swept, and the justification is
   * exactly what makes it safe: the record is GONE. A share says "principal P
   * has level L on (object O, record R)"; with R deleted the row cannot
   * describe any access a human decided to give, so keeping it is not respect
   * for the admin's decision, it is a dangling reference. Contrast rule
   * RECOMPUTE, which must never touch a manual row (#5102 pinned that, and it
   * stays pinned): there the record still exists and the human's decision is
   * still about something.
   *
   * Why the orphan matters even though the record is gone: `buildReadFilter`
   * emits `id IN (<granted record ids>)`, which matches nothing today ONLY
   * because record ids are never reused — an assumption no gate enforces. A
   * new record landing on a recycled id would inherit the dead record's
   * recipients outright (#5103). The rows are also unbounded growth and show
   * up in Setup's Record Shares list pointing at nothing.
   *
   * Set-based and chunked by id, each chunk in parts (`delete-in-parts.ts`).
   * Returns nothing: callers that need a count (tests, the sweep) can read the
   * table.
   *
   * [#5190] The mechanism now lives in `record-orphan-cleanup.ts`, shared with
   * `sys_share_link`'s identical cascade. This method keeps the meaning.
   */
  async revokeSharesForDeletedRecords(
    object: string,
    recordIds: readonly string[],
  ): Promise<void> {
    await deleteRowsForDeletedRecords(
      this.engine,
      RECORD_SHARE_SWEEP_SUBJECT.table,
      object,
      recordIds,
    );
  }

  /**
   * [#5103] Revoke every share row whose RECORD no longer exists.
   *
   * The convergence half of the record-delete cascade, and the shape
   * `SharingRuleService.sweepOrphanedRuleGrants` (#4433) established — with a
   * different predicate, which is the whole point: that sweep asks "does the
   * RULE row still exist", so it can never see a manual share, nor a rule
   * grant whose rule is alive and whose record is not. This one asks "does the
   * RECORD still exist", which is the question the invariant is actually made
   * of, and it is source-agnostic.
   *
   * Two callers, one primitive:
   *  - `kernel:bootstrapped`, unscoped — historical orphans from before the
   *    cascade existed, plus anything a crashed hook missed, converge on the
   *    next boot;
   *  - the cascade's unbounded-delete branch, scoped to one object — a bulk
   *    delete whose row set could not be enumerated cannot name the ids to
   *    revoke, but the sweep does not need them: it reads the shares and asks
   *    about each record. This is deliberately NOT the rule path's
   *    "revoke everything on the object and re-grant asynchronously" — that
   *    trade is only available where a reconcile can put the grants back, and
   *    nothing can re-create a manual share.
   *
   * Bounded on both axes: rows are read by keyset page (never `OFFSET`, which
   * skips rows in a walk that deletes as it goes — #4363), the scan stops at
   * `max` and SAYS so, and existence is probed one batched `id IN (…)` per
   * object per page rather than one query per share row.
   *
   * Fails SAFE per object: a probe that throws leaves that object's rows
   * untouched and is reported in `unresolvedObjects`. "Nothing was queried" is
   * not "nothing matched" — deleting on a failed probe would turn a transient
   * driver error into permanent access loss.
   *
   * [#5190] The walk itself lives in `record-orphan-cleanup.ts` — `sys_share_link`
   * runs the identical one, and a second copy is how two sweeps that must agree
   * start disagreeing (chunk size, cap, the failed-probe rule).
   */
  async sweepOrphanedRecordShares(
    options?: OrphanShareSweepOptions,
  ): Promise<OrphanShareSweepResult> {
    return sweepOrphanedRowsByRecordExistence(
      this.engine,
      RECORD_SHARE_SWEEP_SUBJECT,
      options,
      this.logger,
    );
  }

  // ── helpers ──────────────────────────────────────────────────────

  /**
   * [ADR-0090 Addendum] How {@link resolveOwnerScopeIds} applies a hierarchy
   * depth with the resolver registered now. The access explanation asks it, so
   * it names units only where they are applied.
   */
  hierarchyDepthSupport(): HierarchyDepthSupport {
    return depthSupportOf(this.hierarchyResolver?.());
  }

  /**
   * [ADR-0057] Resolve the owner-id set for a DEPTH scope. `own`/unset/`org`
   * resolve locally to the caller. HIERARCHY scopes (`unit` / `unit_and_below`
   * / `own_and_reports`) are resolved by a pluggable
   * {@link IHierarchyScopeResolver}: the platform's own, or the one a
   * distribution registers. A service built without either fails CLOSED to
   * owner-only — a hierarchy scope NEVER widens without a resolver.
   *
   * [#5859 / #5852] The PRODUCER side of {@link HierarchyScopeContext}: the
   * authoritative `organizationId` is filled from the execution context's
   * active organization ({@link activeOrganizationId}). The read this replaced
   * (`(context as any).organizationId`) named a key NO transport ever sets, so
   * the field was structurally `null` on every real request and every resolver
   * ran with no organization to scope by.
   *
   * `null` is passed through HONESTLY when the caller has no active
   * organization — never papered over with the deprecated `tenantId` alias, and
   * never turned into a blank-string org that would match nothing. What a
   * resolver must then do is ITS contract:
   * `IHierarchyScopeResolver.resolveOwnerIds` — "**Fail CLOSED on a missing
   * organization** … 'no org' is not 'every org'. Return owner-only (or throw,
   * which the sharing layer treats the same way); never widen."
   *
   * On top of that, a WALLED deployment refuses outright: when an organization
   * wall is in force and the authoritative org is missing, the resolver is not
   * consulted at all and the caller falls back to owner-only, loudly — see
   * {@link SharingService.organizationScopeRequired} for why the refusal is
   * posture-scoped rather than unconditional.
   */
  private async resolveOwnerScopeIds(
    context: ExecutionContext,
    { scope, legs }: RecordDepth,
  ): Promise<string[]> {
    const me = String(context.userId);
    if (scope === 'own' || scope === 'org') return [me];
    const resolver = this.hierarchyResolver?.();
    if (!resolver) {
      if (!this.hierarchyResolverAbsenceNoted) {
        // Latch BEFORE the log, so a throwing logger cannot turn one line
        // into one throw per request (#6783's ordering).
        this.hierarchyResolverAbsenceNoted = true;
        try {
          this.logger?.warn?.(HIERARCHY_RESOLVER_ABSENT_NOTICE, {
            capability: 'hierarchy-security',
            provider: HIERARCHY_SECURITY_PROVIDER,
            scope,
          });
        } catch {
          /* a diagnostic must never fail, or change, an access verdict */
        }
      }
      return [me];
    }

    const organizationId = activeOrganizationId(context);
    if (organizationId === null && this.organizationScopeRequired()) {
      this.logger?.warn?.(
        '[sharing] hierarchy scope NOT widened: an organization wall is in force but the caller ' +
          'context carries no active organization — failing closed to owner-only. ' +
          '"No org" is not "every org": the IHierarchyScopeResolver.resolveOwnerIds contract makes a ' +
          'resolver fail closed on a missing organization; ' +
          'the same rule walls Layer 0 (ADR-0095 D1 / ADR-0105 D1).',
        { userId: me, scope },
      );
      return [me];
    }

    if (legs && depthSupportOf(resolver) !== 'legs' && !this.hierarchyResolverDepthLegsNoted) {
      // Latched before the log, as the absence notice above is.
      this.hierarchyResolverDepthLegsNoted = true;
      try {
        this.logger?.warn?.(HIERARCHY_RESOLVER_DEPTH_LEGS_NOTICE, {
          capability: 'hierarchy-security',
          provider: HIERARCHY_SECURITY_PROVIDER,
        });
      } catch {
        /* a diagnostic must never fail, or change, an access verdict */
      }
    }

    try {
      const ids = await resolver.resolveOwnerIds(
        {
          userId: me,
          // AUTHORITATIVE (#5858 / commit abeb3751f). Never `(context as any).organizationId`:
          // no execution context in this repo carries that key.
          organizationId,
          // [#6139] What a `null` organizationId MEANS. Under `single` it is
          // the one implicit tenant and DEPTH resolves normally; under
          // `group`/`isolated` it is a missing constraint and the resolver's
          // fail-closed obligation applies. Without this a spec-conformant
          // resolver had to refuse every `null`, which killed DEPTH on exactly
          // the single-posture deployments ruling C (#5859) requires it to work
          // on. Same value the refusal above keys on — one derivation, so the
          // two cannot disagree.
          posture: this.effectiveTenancyPosture(),
          // The @deprecated compatibility alias, carried through unchanged for
          // resolvers that still read it. It is NOT the authority — a resolver
          // reading it alone is the shape #5858 ruled out.
          tenantId: context.tenantId ?? null,
          // [ADR-0090 Addendum] The units each depth applies in: one call
          // answers them all, with the widest as `scope`.
          ...(legs ? { depthLegs: legs } : {}),
        },
        scope,
      );
      return Array.isArray(ids) && ids.length > 0 ? ids : [me];
    } catch (err: any) {
      // A throwing resolver is treated exactly like an empty answer (the
      // contract says so) — but say it out loud: a silently-swallowed resolver
      // failure is indistinguishable from "the hierarchy legitimately covers
      // nobody else", which is how #5852 stayed invisible for so long.
      this.logger?.warn?.(
        '[sharing] hierarchy scope resolver failed — falling back to owner-only (fail closed)',
        { userId: me, scope, organizationId, error: err?.message },
      );
      return [me];
    }
  }

  /**
   * [ADR-0105 D1 / #5859] Must a hierarchy scope be refused when the caller
   * carries no authoritative organization?
   *
   * The answer is the deployment's TENANCY POSTURE, not a constant — which is
   * the same answer Layer 0 already gives to the same question
   * (`computeTenantLayer0Filter`, ADR-0095 D1 / ADR-0105 D1):
   *
   *  - `single` → **no**. There is no organization dimension at all; "no org"
   *    there means "the one implicit tenant", not "every org", and hierarchy
   *    DEPTH is pinned working in exactly that shape (the ADR-0057 D1 proofs
   *    boot a pure single-tenant stack on purpose — `@objectstack/verify`'s
   *    harness sets `autoDefaultOrganization: false` to model it). Refusing
   *    here would retire DEPTH for every org-less deployment.
   *  - `group` / `isolated` → **yes**. A wall is in force, so a caller with no
   *    active organization has no tenancy constraint to scope an owner set by,
   *    and widening one would hand out exactly the cross-organization reach
   *    #5852 measured. Layer 0 denies in the same situation; this is that rule,
   *    applied one layer up where the sharing gates read.
   *
   * Fails CLOSED on an unresolvable posture (no `tenancy` probe wired, a
   * throwing probe, or a value outside the vocabulary): an unknown posture is
   * NOT evidence of `single`, and reading it as such would restore the widening
   * on precisely the deployments whose configuration is already suspect.
   */
  organizationScopeRequired(): boolean {
    return postureEnforcesWall(this.effectiveTenancyPosture());
  }

  /**
   * [#6139] The posture this deployment reports to a
   * {@link IHierarchyScopeResolver} — and the single place the answer is
   * decided.
   *
   * `HierarchyScopeContext.posture` is what lets a resolver tell "single
   * posture, legitimately no organization" apart from "walled posture,
   * organization missing ⇒ fail closed": the two `null`s that were previously
   * indistinguishable on that interface, and that demand opposite answers. The
   * producer already had to resolve the posture for
   * {@link SharingService.organizationScopeRequired}, so reporting it costs
   * nothing new. Deriving it TWICE is what would let the local refusal and the
   * reported posture drift apart, which is why that predicate is now expressed
   * in terms of this one rather than beside it.
   *
   * Fails CLOSED, exactly as the contract requires of a producer: an
   * unresolvable posture (no `tenancy` probe wired, a throwing probe, a value
   * outside the vocabulary) reports the strictest WALLED posture, never
   * `single`. An unknown posture is not evidence of `single`, and reading it as
   * such would restore the #5852 widening on precisely the deployments whose
   * configuration is already suspect.
   */
  private effectiveTenancyPosture(): TenancyPosture {
    let probe: SharingTenancyProbe | null | undefined;
    try {
      probe = this.tenancy?.();
    } catch {
      return 'isolated'; // unresolvable → strictest walled posture
    }
    if (!probe) return 'isolated';
    const posture = normalizeTenancyPosture(probe.posture);
    if (posture) return posture;
    // Pre-ADR-0105 shape: only `isolationActive === false` is a POSITIVE
    // statement that no wall is enforced — the wall-less shape `single` names.
    // `undefined` stays unresolved and keeps the strict answer.
    if (probe.isolationActive === false) return 'single';
    return 'isolated';
  }

  private shouldBypass(object: string, context: ExecutionContext): boolean {
    if (context?.isSystem) return true;
    if (this.bypasses(object)) return true;
    return false;
  }
}
