// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type {
  ISharingRuleService,
  DefineSharingRuleInput,
  SharingRuleRow,
  SharingRuleEvaluationResult,
  ShareAccessLevel,
  SharingRuleRecipientType,
  IOwnershipQueueService,
} from '@objectstack/spec/contracts';
// [#7136] The full `resolveAuthzContext` envelope — what `ISharingRuleService`
// has declared for every one of these context parameters since commit aa4b90d9a (the
// full-envelope ruling: no per-site subset contracts).
import type { ExecutionContext } from '@objectstack/spec/kernel';
// [#15981] The built-in platform-operator position NAME is deliberately NOT
// imported here any more. It used to spell the second half of
// {@link SharingRuleService.hasPlatformAuthority}, and reading it as authority
// became an escalation channel once `positions[]` started carrying ADR-0057 D4
// `sys_user_position` names; that predicate now reads the ADR-0095 rung.
// [ADR-0131 D3, ADR-0126 §4] The activation ledger a position's deactivation is
// read from — the table the authorization resolver reads it from, by name.
import { METADATA_ACTIVATION_TABLE, storedHookRow } from '@objectstack/core';
// [#14754] The engine's organization refusal for a system write on a
// tenant-scoped object (#8844). The runtime check is a `code` compare, which is
// the convention that refusal itself documents ("a caller that catches it
// identifies it by `code`") so the check survives the package boundary where
// two copies of that module can exist — `instanceof` is unsound across the dual
// build and fails SILENTLY, as a catch that never fires.
//
// [#14936] The recognizer and the code are taken FROM the engine rather than
// re-spelled here. The engine publishes both precisely so a consumer can
// perform the compare without authoring the string itself: a local literal is a
// second spelling that can drift from what the engine throws, and it acquires a
// `check:error-code-provenance` stamp site in this package for a code this
// package only ever RECOGNISES.
import {
  isSystemWriteOrganizationRequiredError,
  openTransactionKind,
  SYSTEM_WRITE_ORGANIZATION_REQUIRED_CODE,
} from '@objectstack/objectql';
import type { SharingEngine } from './sharing-service.js';
import type { SharingService } from './sharing-service.js';
import { isInternalRecipientRefusal } from './sharing-service.js';
import { isUniqueViolationError, type ShareLinkAnswerLocale } from '@objectstack/types';
import { normalizeAccessLevel, normalizeStoredAccessLevel } from './access-level.js';
import { accessLevelRank, isOneRowAt, rowsByGrant } from './share-grant-row.js';
import {
  parseCriteria,
  isMatchAllCriteria,
  criteriaReadsADay,
  MATCH_ALL_CRITERIA_MESSAGE,
  SharingRuleObjectNotEnforcedError,
} from './rule-criteria.js';
import { optionLabelCriteriaRefusal, sameCriteria } from './rule-criteria-option-label.js';
import { ruleReferenceRefusal, storedRuleReferences } from './rule-reference-refusal.js';
import { TeamGraphService, readMembershipToCompletion, readTeamMembersAmong, teamHasMember } from './team-graph.js';
import { PositionGraphService, readPositionHoldings } from './position-graph.js';
import {
  RECORD_COMPANY_FIELD,
  WITHIN_RECORD_COMPANY_POSITION_ONLY,
  readPositionCompanyHolders,
  sharesWithinRecordCompany,
} from './position-company-holders.js';
import { BusinessUnitGraphService } from './business-unit-graph.js';
import type { DeclaredSharingRule, DeclaredSharingRuleSource } from './declared-sharing-rules.js';
import { resolvePackageScopedName, type PackageScopedRefusal } from '@objectstack/objectql';
import {
  PackageScopedNameRefusedError,
  isPackageScopedRegistry,
  resolveDeclaredName,
  listedHoldersView,
  reportRefusedDeclaration,
  type DeclaredNameAnswer,
} from './package-scoped-declarations.js';
import { listShareableObjects, type ShareableObjects, type ShareableObjectsEngine } from './shareable-objects.js';
import { canonicalHash } from './declared-rule-backfill.js';
import { RulePassProgress, withoutPlace, type RulePass, type RulePassPlace } from './rule-pass-progress.js';
import { DeclaredRuleGate, DeclaredRuleOvertaken } from './declared-rule-gate.js';
import { mayTryAgain } from './lock-conflict-retry.js';
import {
  DeclaredRuleReconcileStopped,
  RECONCILE_GROUP_PAIRS,
  filterFieldNames,
  isConfirmedCriteriaRefusal,
  keysetPages,
  readEveryKeysetPage,
  reconcileDeclaredRuleAcrossOrganizations,
  tenantColumnAcross,
  type DeclaredRuleReconcileHalf,
  type KeysetReadPort,
} from './declared-rule-reconcile.js';
import { reconcileRuleInPages, type DesiredRecipients } from './rule-page-reconcile.js';
import { deleteInParts } from './delete-in-parts.js';
import { findOrphanedRuleGrants } from './orphaned-rule-grants.js';
import {
  declaredRuleOwesRecipients,
  readHoldersOfDeclaredRules,
  readRulesHoldingGrants,
  withdrawRetiredRecipientsOfDeclaredRule,
  type DeclaredRuleHolder,
  type RecipientReach,
} from './declared-rule-recipient-check.js';
import { ActivationLedgerUnreadError, declaredMemberSpecs, type DeclaredQueueItem, type FailedLedgerReadAnswer } from './ownership-queue-service.js';
import { awaitsCommit, repeatAfterCommit, reportError } from './after-commit-repeat.js';
import { RULE_PASS_REMEDY, RulePassUnconfirmedError, runRulePass, type RulePassRun } from './rule-pass-second-reading.js';
import { recordGrantKey } from './record-pass-after-commit.js';
import type { RulesByKind } from './unit-rule-record-write.js';
import { bindUnitRuleWriteOrder, UnitRuleRows, type RecordUnitWaits } from './unit-rule-rows.js';
import { UNIT_WORDS, type UnitRuleEngine } from './unit-rule-pass.js';
import { byRule } from './record-unit-rows.js';
import type { RecordUnitWrite } from './record-unit-write.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import { personRowsRefusal, recordUnitChoice } from './record-unit-object.js';
import { unitGrantsCount } from './unit-share-arms.js';
import { expandAsOf, namesUnitOnRecord, type RuleRecipient } from './record-unit-rule.js';

/**
 * System-elevated context for the rule evaluator's own reconcile writes.
 *
 * [#7136] Typed as the full envelope so it is passed AS ITSELF. It used to be
 * declared `as const` and forced through an `as any` at all 10 of its context
 * call sites — an erasure on an enforcement input, which switches checking off
 * for the whole argument, not just for the readonly-array mismatch that
 * provoked it.
 */
const SYSTEM_CTX: ExecutionContext = { isSystem: true, positions: [], permissions: [] };

/** The organization object, whose registration tells a lean embedding from a deployment with organizations. */
const ORGANIZATION_OBJECT = 'sys_organization';

/**
 * [ADR-0131 D6 regime C] The `sys_metadata_activation.metadata_type` a declared
 * sharing rule's switch is recorded under — its registry type.
 */
export const SHARING_RULE_ACTIVATION_TYPE = 'sharing_rule';

/**
 * [#15072] The `FieldSchema.name` machine-name grammar, as `packages/spec`
 * spells it inline (`data/field.zod.ts`; `shared/identifiers.zod.ts` records
 * that object and field names are bound there and by no exported schema). A
 * `field` recipient's `recipient_id` is a field NAME and is held to it at the
 * authoring seams that never run the spec parse — see
 * {@link SharingRuleService.defineRule}.
 */
export const FIELD_NAME_GRAMMAR = /^[a-z_][a-z0-9_]*$/;

/** [ADR-0142 D7] The grammar a `queue` recipient's `recipientId` is held to: a queue machine name. */
const QUEUE_NAME_GRAMMAR = /^[a-z][a-z0-9_]*$/;

/**
 * [#15072] The user ids a record's user-typed column names.
 *
 * Exactly the stored shapes a user-valued field has: one id (a scalar) or,
 * with `multiple: true`, an array of ids — the drivers hydrate a multi-value
 * column back to an array before a row reaches an `engine.find` caller, so a
 * string here is one id, never JSON to be parsed (a driver handing back an
 * unhydrated column would be the driver's defect, and a parse here would
 * fossilise it into a second contract — AGENTS.md PD #12). Everything else —
 * `null`, an empty string, an empty array, an object — names NOBODY: fail-
 * closed, executor-contract point 3 (never a match-all principal, never a
 * fallback to the owner). Duplicates collapse: a column naming one user twice
 * grants once.
 */
function usersNamedBy(raw: unknown): string[] {
  const out = new Set<string>();
  const add = (v: unknown): void => {
    if (typeof v !== 'string' && typeof v !== 'number') return;
    const id = String(v).trim();
    if (id) out.add(id);
  };
  if (Array.isArray(raw)) for (const v of raw) add(v);
  else add(raw);
  return [...out];
}

/**
 * [#15072] Does this declared field hold USERS? The two spellings the spec
 * has for a user-valued column: the `user` type (its target is fixed to
 * `sys_user` by the type — `Field.user()` takes no target), and a `lookup` /
 * `master_detail` whose `reference` is `sys_user` (the same pair
 * `defaultValue: 'current_user'` is accepted on, `data/field.zod.ts`).
 */
export function fieldHoldsUsers(def: unknown): boolean {
  if (!def || typeof def !== 'object') return false;
  const d = def as { type?: unknown; reference?: unknown };
  if (d.type === 'user') return true;
  return (d.type === 'lookup' || d.type === 'master_detail') && d.reference === 'sys_user';
}

function uid(prefix: string): string {
  const g: any = globalThis as any;
  if (g.crypto?.randomUUID) return `${prefix}_${g.crypto.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function rowFromRule(row: any): SharingRuleRow {
  return {
    id: row.id,
    organization_id: row.organization_id ?? null,
    name: row.name,
    label: row.label,
    description: row.description ?? null,
    object_name: row.object_name,
    criteria: parseCriteria(row.criteria_json),
    recipient_type: row.recipient_type as SharingRuleRecipientType,
    recipient_id: row.recipient_id,
    within_record_company: row.within_record_company === true || row.within_record_company === 1,
    ...(row.recipient_expand_as ? { recipient_expand_as: String(row.recipient_expand_as) } : {}),
    // Projected through the normaliser, not cast: a rule row stored before
    // `full` was retired (#3865) must report the level it actually enforces.
    // This also makes reconciliation self-healing — a `full` rule now differs
    // from its `full` share rows, so the next pass re-grants them as `edit`.
    access_level: normalizeStoredAccessLevel(row.access_level),
    active: row.active !== false,
    managed_by: row.managed_by ?? null,
    customized: row.customized === true,
    created_at: row.created_at ?? undefined,
    updated_at: row.updated_at ?? undefined,
  };
}

/** Rows one bounded read asks for: an administrator's rule list, and the first read of {@link SharingRuleService}'s complete ones. */
const BOUNDED_READ = 1000;

const COMBINATORS: ReadonlySet<string> = new Set(['$and', '$or', '$not', '$nor']);

/**
 * [#44353] Does `criteria` compare fields of the record itself with fixed
 * values or with each other, and read nothing else? `false` for a path into a
 * related record (`account.region`, `{ account: { region: … } }`, a quantifier
 * over related rows), for the clock (`$now`), and for a leaf that names no
 * field (a text search). Inside a condition list a text value with a dot in it
 * reads as a path, which costs a recompute and changes no grant.
 */
function readsTheRecordAlone(criteria: unknown, inOperand = false): boolean {
  if (typeof criteria === 'string') return inOperand || !criteria.includes('.');
  if (Array.isArray(criteria)) return criteria.every((item) => readsTheRecordAlone(item, inOperand));
  if (!criteria || typeof criteria !== 'object' || criteria instanceof Date) return true;
  return Object.entries(criteria).every(([key, value]) => {
    if (inOperand) {
      if (key === '$field') return typeof value === 'string' && !value.includes('.');
      return key.startsWith('$') && key !== '$now' && readsTheRecordAlone(value, true);
    }
    if (COMBINATORS.has(key)) return readsTheRecordAlone(value);
    return !key.startsWith('$') && !key.includes('.') && readsTheRecordAlone(value, true);
  });
}

/** How {@link SharingRuleService.reconcileRuleForUser} is asked by the write of a membership. */
export interface UserPassOptions {
  /** The write asks again after its commit, for the rules it judged by as well (`rule-pass-second-reading.ts`). */
  repeated?: boolean;
  /** `rule` was read before that commit, and has changed since: judge by the rule as it is now. */
  changedSince?: boolean;
}

/** Which rules {@link SharingRuleService.listEveryRule} answers. */
export interface RuleSelection {
  object?: string;
  activeOnly?: boolean;
  recipientType?: SharingRuleRecipientType;
  recipientIds?: ReadonlySet<string>;
}

/** The columns {@link rowFromRule} reads, for a read that must name them. */
const RULE_ROW_FIELDS = [
  'id', 'organization_id', 'name', 'label', 'description', 'object_name', 'criteria_json', 'recipient_type',
  'recipient_id', 'within_record_company', 'recipient_expand_as', 'access_level', 'active', 'managed_by', 'customized', 'created_at', 'updated_at',
];

/**
 * [ADR-0131 D2/D8] The one scope a declared rule is served in under `single`:
 * the deployment. A typed marker, never an organization id and never NULL —
 * "no organization" is not a state (D1), and no layer has a NULL arm (D8).
 */
const DEPLOYMENT_WIDE_SCOPE: unique symbol = Symbol('sharing-rule.deployment-wide');

/** [ADR-0131 D2] Where a declared rule is served: the deployment, or one organization. */
type DeclaredRuleScope = string | typeof DEPLOYMENT_WIDE_SCOPE;

/**
 * [ADR-0131 D2] A declared rule's projection that sweeps the deployment — the
 * typed marker that replaced the organization-less (`organization_id: null`)
 * projection, in the shape of the declared webhooks' `deploymentWide` (the
 * epic's ruling A on the walled shape of a declared webhook, record
 * 6278609968). It carries no `organization_id` at all. The marker itself is
 * declared on the spec contract (`SharingRuleRow.deploymentWide`); this type
 * narrows it to present.
 */
export interface DeploymentWideSharingRule extends SharingRuleRow {
  readonly deploymentWide: true;
}

/**
 * Does `rule` sweep the whole deployment? Only a declared rule's `single`
 * projection does ({@link projectDeclaredRule}); a stored row is never one,
 * because {@link rowFromRule} builds its fields one by one and the marker is
 * not a column.
 */
export function isDeploymentWideSharingRule(rule: SharingRuleRow): rule is DeploymentWideSharingRule {
  return (rule as Partial<DeploymentWideSharingRule>).deploymentWide === true && isDeclaredSharingRule(rule);
}

/**
 * [ADR-0131 D2] A DECLARED rule as the rule set serves it: the declaration
 * (read from the registry, {@link DeclaredSharingRuleSource}) projected into
 * the runtime row shape for ONE scope. It is not a row: nothing is written for
 * it.
 *
 * A declaration is deployment-wide under every posture — every organization
 * runs the same code (D2). How it is SERVED follows the wall:
 *
 * - under `single`, ONE projection marked {@link DeploymentWideSharingRule}:
 *   its criteria sweep carries no tenant, which is the predicate D8 computes
 *   there (none), and each grant is stamped with its record's organization;
 * - under a wall, one projection PER ORGANIZATION, stamped with it: the sweep
 *   runs inside that organization's one predicate, recipients expand inside
 *   it, and its grants carry it. A deployment-wide sweep under a wall would
 *   be a second predicate beside Layer 0's, which D8 forbids.
 *
 * Its `id` is its NAME. That is what its grants carry as
 * `sys_record_share.source_id` (ruling β item 5 (c) on the C3 epic: the
 * ownership ceremony rewrites a declared-rule mirror's grants from the mirror
 * row's id to the rule's name before it deletes the mirror), so every
 * reconcile below reads and writes a declared rule's grants by name with no
 * second code path. An organization-authored rule keeps its row id.
 */
function projectDeclaredRule(rule: DeclaredSharingRule, scope: DeclaredRuleScope): SharingRuleRow {
  return {
    id: rule.name,
    ...(scope === DEPLOYMENT_WIDE_SCOPE ? { deploymentWide: true } : { organization_id: scope }),
    name: rule.name,
    label: rule.label,
    description: rule.description,
    object_name: rule.object,
    criteria: rule.criteria,
    recipient_type: rule.recipientType,
    recipient_id: rule.recipientId,
    within_record_company: rule.withinRecordCompany === true,
    ...(rule.expandAs ? { recipient_expand_as: rule.expandAs } : {}),
    access_level: normalizeStoredAccessLevel(rule.accessLevel),
    active: rule.active,
    managed_by: 'package',
    customized: false,
  };
}

/**
 * Is `rule` a declared rule's projection ({@link projectDeclaredRule}) rather
 * than a `sys_sharing_rule` row? A row's id is minted (`srule_…`, or the data
 * API's), never its name, and `managed_by` is readonly to every non-system
 * writer — so the pair cannot be forged by an author.
 */
export function isDeclaredSharingRule(rule: Pick<SharingRuleRow, 'id' | 'name' | 'managed_by'>): boolean {
  return rule.managed_by === 'package' && rule.id === rule.name;
}

/**
 * [ADR-0131 D6 regime C — ruling A on the declared sharing rules] A
 * `sys_sharing_rule` row — new, or renamed — that would take a declared rule's
 * name.
 *
 * A declared sharing rule is read-only and clonable: it is customised by a
 * CLONE under a new name, with the declared rule switched off through the
 * activation ledger ({@link SharingRuleService.reconcileDeclaredRuleActivation}).
 * Same-name shadowing is retired, so no write may take a declared rule's name
 * — Setup's New, a script, an AI tool, `POST /api/v1/sharing/rules` — and every
 * such write is refused before it lands.
 *
 * `code` + `status` are the declared envelope the `/data` door and the
 * sharing-rule routes answer at its own status (409 `RESOURCE_CONFLICT`, the
 * catalogue's code for a 409 — `HttpStatusErrorCodeMap`): the name is taken by
 * an existing rule, which is a conflict, not a missing capability.
 */
export class DeclaredSharingRuleNameConflictError extends Error {
  readonly code = 'RESOURCE_CONFLICT';
  readonly status = 409;
  /** The declared (vendor) rule whose name the write would take. */
  readonly rule: string;
  constructor(rule: Pick<DeclaredSharingRule, 'name' | 'object'>, write: 'create' | 'rename') {
    super(
      `sharing rule '${rule.name}' is declared by the application (on object '${rule.object}'), so ` +
        (write === 'create' ? 'a new rule cannot take its name' : 'no rule can be renamed to it') +
        `. Declared rules are read-only: to customise '${rule.name}', create your own rule under another name and ` +
        `switch the declared one off (POST /api/v1/security/_activation/sharing_rule/${rule.name} with ` +
        '{ "enabled": false }).',
    );
    this.name = 'DeclaredSharingRuleNameConflictError';
    this.rule = rule.name;
  }
}

/** Package id of {@link bindDeclaredRuleNameGuard}'s hooks. */
export const DECLARED_RULE_NAME_GUARD_PACKAGE = 'plugin-sharing:declared-rule-name-guard';

/**
 * [ADR-0131 D6 regime C] Bind the guard above on `sys_sharing_rule` writes that do not
 * come through {@link SharingRuleService.defineRule}: the `/data` door Setup's
 * New and its edit form write through, scripts, imports. An insert of a
 * declared name is refused, and so is an update that CHANGES `name` onto one;
 * an update that leaves the name alone (a customised copy's `active` switch)
 * passes.
 *
 * System writes pass: `defineRule` writes under the system context after making
 * the same check itself, and the remaining system writers are the platform's
 * own machinery (the ownership ceremony, migrations).
 */
export function bindDeclaredRuleNameGuard(
  engine: {
    registerHook(event: string, handler: (ctx: any) => any, options?: Record<string, any>): void;
    unregisterHooksByPackage?(packageId: string): number;
  },
  rules: Pick<SharingRuleService, 'declaredRuleNamed'>,
): void {
  engine.unregisterHooksByPackage?.(DECLARED_RULE_NAME_GUARD_PACKAGE);
  const guard = (insert: boolean) => async (ctx: any) => {
    if ((ctx?.session as any)?.isSystem) return;
    const data = ctx?.input?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    if (typeof data.name !== 'string') return;
    // An update is a rename only against its pre-image (`ctx.previous`, the
    // `HookContext` contract both update shapes bind before `beforeUpdate`): a
    // full-form save re-sends the name it already has.
    if (!insert) {
      const previous = ctx?.previous as Record<string, unknown> | undefined;
      if (!previous || typeof previous !== 'object' || data.name === previous.name) return;
    }
    const declared = await rules.declaredRuleNamed(data.name);
    if (declared) throw new DeclaredSharingRuleNameConflictError(declared, insert ? 'create' : 'rename');
  };
  const opts = { object: 'sys_sharing_rule', packageId: DECLARED_RULE_NAME_GUARD_PACKAGE, priority: 100 };
  engine.registerHook('beforeInsert', guard(true), opts);
  engine.registerHook('beforeUpdate', guard(false), opts);
}

/** Package id of {@link bindSharingRuleActivationReconcile}'s hooks. */
export const SHARING_RULE_ACTIVATION_RECONCILE_PACKAGE = 'plugin-sharing:sharing-rule-activation-reconcile';

/**
 * [ADR-0131 D6 regime C] Reconcile a declared rule's grants when its
 * activation-ledger row is written: the `sys_metadata_activation` write the
 * activation door (`POST /security/_activation/sharing_rule/:name`) makes is
 * followed, in the same request, by
 * {@link SharingRuleService.reconcileDeclaredRuleActivation} — off revokes
 * every grant carrying the rule's name, on re-derives them. A failure is the
 * write's failure: it reaches the door, which answers it, rather than leaving a
 * switched-off rule's grants standing behind a successful flip.
 */
export function bindSharingRuleActivationReconcile(
  engine: {
    registerHook(event: string, handler: (ctx: any) => any, options?: Record<string, any>): void;
    unregisterHooksByPackage?(packageId: string): number;
  },
  rules: Pick<SharingRuleService, 'reconcileDeclaredRuleActivation'>,
  options: { requireTransaction?: boolean | 'savepoint' } = {},
): void {
  engine.unregisterHooksByPackage?.(SHARING_RULE_ACTIVATION_RECONCILE_PACKAGE);
  const handler = async (ctx: any) => {
    // The ledger row as stored; the payload names only what no stored side does.
    const { previous, result } = storedHookRow(ctx);
    const row = { ...ctx?.input?.data, ...(previous as object | null), ...(result as object | null) };
    if (row.metadata_type !== SHARING_RULE_ACTIVATION_TYPE || typeof row.name !== 'string' || !row.name) return;
    await rules.reconcileDeclaredRuleActivation(row.name);
  };
  for (const event of ['afterInsert', 'afterUpdate', 'afterDelete']) {
    engine.registerHook(event, handler, {
      object: METADATA_ACTIVATION_TABLE,
      packageId: SHARING_RULE_ACTIVATION_RECONCILE_PACKAGE,
      priority: 200,
      ...options,
    });
  }
}

/**
 * The `sys_record_share` rows a rule's grants are: `source: 'rule'` plus the
 * rule's id. A declared rule served under a wall is one projection per
 * organization, all carrying the rule's name, so its grants are told apart by
 * the organization each one is stamped with — the rule's own, which the grant
 * write threads ({@link SharingRuleService.criteriaContext}). Without it one
 * organization's reconcile would read every other organization's grants of
 * the same rule as its own stale rows, and revoke them.
 */
function ruleGrantScope(rule: SharingRuleRow): Record<string, unknown> {
  const where: Record<string, unknown> = { source: 'rule', source_id: rule.id };
  if (isDeclaredSharingRule(rule) && !isDeploymentWideSharingRule(rule)) where.organization_id = rule.organization_id;
  return where;
}

/** The rule by the last reading a pass made of it after its first run; none before that, or when it failed. */
interface TurnedRule { now?: SharingRuleRow }

/** Is `row`, a rule-made grant with its `source_id` and `organization_id`, one of `rule`'s: {@link ruleGrantScope}, asked of a row. */
function isGrantOfRule(rule: SharingRuleRow, row: Record<string, unknown>): boolean {
  return Object.entries(ruleGrantScope(rule)).every(([field, value]) => String(row[field]) === String(value));
}

/** Every value a criteria compares with, nested ones included. A yes or no is left out: it is nobody's data. */
function comparedValues(criteria: unknown): string[] {
  if (Array.isArray(criteria)) return criteria.flatMap(comparedValues);
  if (criteria instanceof Date) return [criteria.toISOString()];
  if (criteria && typeof criteria === 'object') return Object.values(criteria).flatMap(comparedValues);
  return criteria == null || typeof criteria === 'boolean' ? [] : [String(criteria)];
}

/**
 * The failure `err` of a read of `rule`'s records, with a text a log can carry.
 *
 * A failed read can quote the value the criteria compare with, which may be
 * personal data: the engine's `INVALID_FILTER` does, and so do a database's
 * own diagnostic and the statement in front of it. The SQL driver keeps its
 * diagnostic out of the message (`DATABASE_ERROR`), other drivers may not, so
 * the text decides and not the code: one that holds no part of a compared value
 * is kept, `err` itself. Any other is replaced whole, since no cut takes a value
 * out of a foreign sentence reliably, by one that names the rule, the object,
 * the code and the fields. The code and the status stay for whoever asks them;
 * the error it replaces is not attached, since a logger prints a `cause` too.
 */
function withoutComparedValues(rule: SharingRuleRow, err: unknown): Error & { code?: unknown } {
  const e = (err ?? {}) as { name?: unknown; message?: unknown; code?: unknown; status?: unknown; httpStatus?: unknown; statusCode?: unknown };
  const text = String(e.message ?? err).toLowerCase();
  // By the head of each word, so that a value cut short or written another way is still seen.
  const quoted = comparedValues(rule.criteria).some((value) =>
    (value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [value]).some((word) => word !== '' && text.includes(word.slice(0, 4))));
  if (!quoted) return err instanceof Error ? err : Object.assign(new Error(String(e.message ?? err)), e);
  const said = new Error(
    `the records of '${rule.object_name}' could not be read for sharing rule '${rule.name ?? rule.id}' ` +
      `(${String(e.code ?? e.name ?? 'no code')}). The criteria compare these fields: ${[...filterFieldNames(rule.criteria)].join(', ')}. ` +
      'What the read failed with is left out, because it may quote a value they are compared with.',
  );
  for (const key of ['code', 'status', 'httpStatus', 'statusCode'] as const) if (e[key] !== undefined) Object.assign(said, { [key]: e[key] });
  return said;
}

/**
 * Did the engine refuse the read of a `field` rule for a column its object does
 * not have? As sure as {@link isConfirmedCriteriaRefusal} where the object's
 * fields are known. Where they are not, the declared `INVALID_FIELD` is all there
 * is to go by, and it is enough: an outage never carries it.
 */
function recipientColumnRefused(err: unknown, schema: unknown, rule: SharingRuleRow, fields: readonly string[]): boolean {
  if (isConfirmedCriteriaRefusal(err, schema, rule.criteria, fields)) return true;
  const e = (err ?? {}) as { code?: unknown; status?: unknown; httpStatus?: unknown; statusCode?: unknown };
  const known = (schema as { fields?: object } | null | undefined)?.fields;
  return Object.keys(known ?? {}).length === 0
    && e.code === 'INVALID_FIELD' && (e.status ?? e.httpStatus ?? e.statusCode ?? 400) === 400;
}

/**
 * `place`, for a rule whose answer for a record already settled can only move
 * with a write. One that names a day has none: the day moves on by itself, so
 * its pass always starts at the first record.
 */
function placeFor(rule: SharingRuleRow, place: RulePassPlace | undefined): RulePassPlace | undefined {
  return criteriaReadsADay(rule.criteria) ? undefined : place;
}

/** The counts of two passes over different organizations of one declared rule. */
function addPass(a: DeclaredRulePassResult, b: DeclaredRulePassResult): DeclaredRulePassResult {
  const note = b.note ?? a.note;
  return {
    ruleId: a.ruleId,
    matchedRecords: a.matchedRecords + b.matchedRecords,
    expandedUsers: a.expandedUsers + b.expandedUsers,
    grantsCreated: a.grantsCreated + b.grantsCreated,
    grantsUpdated: a.grantsUpdated + b.grantsUpdated,
    grantsRevoked: a.grantsRevoked + b.grantsRevoked,
    grantsRefused: a.grantsRefused + b.grantsRefused,
    changedDuringPass: a.changedDuringPass + b.changedDuringPass,
    ...(note ? { note } : {}),
  };
}

/** Name order, as `listRules` has always answered. */
function byName(a: SharingRuleRow, b: SharingRuleRow): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

/**
 * [#14754] What one reconcile pass did, plus the grants the engine's
 * organization rule REFUSED in it.
 *
 * [#14969] The NARROWING is the point, not a lag. `@objectstack/spec` declares
 * `grantsRefused?: number` on {@link SharingRuleEvaluationResult} itself, and
 * declares it OPTIONAL on purpose: an `ISharingRuleService` implementation that
 * does not count refusals leaves the key ABSENT, and absent is not `0`. This
 * implementation always counts them, so it REQUIRES the key — a legal covariant
 * narrowing, and the reason a caller holding this type never has to decide
 * whether an unset key means "no grant was refused" or "this implementation
 * does not report refusals". Consumers typed against the spec contract are
 * unaffected; for them the key stays optional. The required form is what this
 * package's own pins assert and what the evaluate route puts on the wire — it
 * answers this service's return value unfiltered.
 *
 * ⛔ `grantsRefused > 0` is NOT "the pass failed". It is the pass reporting that
 * it met a record it cannot grant on (an organization-less record under a
 * walled posture) and CONTINUED — which is the whole point: the remaining
 * grants and, above all, the stale-row revocations still ran.
 */
export interface SharingRuleReconcilePassResult extends SharingRuleEvaluationResult {
  /** Grants the engine's organization rule refused; each one is also logged. */
  grantsRefused: number;
  /**
   * [#25549] One line, present only when the pass skipped recipients: the rule
   * is anchored on a public object, where a share reaches an `external` member
   * of the record's organization only, so no row was written for the internal
   * recipients it expands to, nor for any recipient on a record whose
   * organization could not be resolved. The count is in the pass's log line.
   */
  note?: string;
}

/** What one attempted grant of a pass came to. */
type RuleGrantOutcome = 'granted' | 'refused' | 'internal';

/** [#25549] The pass's one-line note when it skipped internal recipients. */
function internalHalfNote(object: string): string {
  return `"${object}" has a public sharing model: rows were written only for external members of each record's `
    + 'organization; none for the other recipients this rule expands to (internal members already reach its '
    + 'records, and a record whose organization could not be resolved admits no recipient)';
}

/**
 * The ownership-queue reads a rule's `queue` recipient takes: the contract's,
 * with this plugin's own `onFailedLedgerRead` ({@link FailedLedgerReadAnswer}).
 */
export interface RuleRecipientQueues {
  isMember(
    userId: string,
    name: string,
    organizationId: string | null,
    options?: NonNullable<Parameters<IOwnershipQueueService['isMember']>[3]> & {
      onFailedLedgerRead?: FailedLedgerReadAnswer;
    },
  ): Promise<boolean>;
  expandMembers(
    name: string,
    organizationId: string | null,
    options?: NonNullable<Parameters<IOwnershipQueueService['expandMembers']>[2]> & {
      onFailedLedgerRead?: FailedLedgerReadAnswer;
    },
  ): Promise<string[]>;
}

export interface SharingRuleServiceOptions {
  engine: SharingEngine;
  sharing: SharingService;
  /**
   * [ADR-0131 D2] Where DECLARED rules are read — the registry
   * (`createDeclaredSharingRuleSource`). Absent, the rule set is the
   * `sys_sharing_rule` rows alone.
   */
  declaredRules?: DeclaredSharingRuleSource;
  /**
   * [ADR-0142 D7] The ownership-queue service, resolved at use: a `queue`
   * recipient expands to the queue's members through it. Absent (or answering
   * nothing), a queue rule grants nobody — the recipient fails closed.
   */
  ownershipQueues?: () => RuleRecipientQueues | null | undefined;
  /**
   * Rows per page of every keyset read the service makes (the criteria read,
   * the grant reads and purges, the orphaned-grant sweep, the declared-rule
   * reconcile). A test seam, not configuration: the plugin never sets it, and
   * absent it is `DECLARED_RULE_RECONCILE_PAGE`. A test sets a small page so
   * a fixture of a few hundred rows is read across many pages.
   */
  keysetPageSize?: number;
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
     * ⚠️ This member is REQUIRED, and `SharingRuleServiceOptions` is PUBLICLY EXPORTED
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
 * [commit 04d03c3a0] Memo for the catalogue reads a recipient expansion adds, scoped to
 * ONE evaluator pass.
 *
 * The lifetime is the whole design. It is the same lifetime the graph services
 * already document for their own `cache` option ("shared cache across one
 * evaluator pass"), and it is deliberately NOT a field on the service: this
 * service instance lives as long as the plugin, so a memo hung there would
 * outlive the pass and make a deactivation take effect late — a second defect
 * in the shape of a fix for the first. Created at the public entry, threaded
 * down, discarded with the pass.
 */
type RuleEvaluationPass = {
  /** Position activation verdicts (the activation ledger), keyed by position name. */
  positionActive?: Map<string, boolean>;
  /** What an unreadable activation ledger answers; absent, `'on'`. */
  onFailedLedgerRead?: FailedLedgerReadAnswer;
};

/**
 * A declared rule's pass ({@link SharingRuleService.reconcileDeclaredRule}):
 * the evaluation counts, plus the records that changed while the pass was
 * working on them (`declared-rule-reconcile.ts`).
 */
export interface DeclaredRulePassResult extends SharingRuleReconcilePassResult {
  changedDuringPass: number;
}

/** How a whole-rule pass is run ({@link SharingRuleService.evaluateRule}). */
export interface RulePassOptions {
  onFailedLedgerRead?: FailedLedgerReadAnswer;
  /**
   * The boot's: go on from the place a stopped pass reached
   * (`rule-pass-progress.ts`), calling this when there was one. Absent, the
   * pass starts at the first record.
   */
  onResumed?: () => void;
  /** The same pass runs once more after the commit of the unit open now, and that run finishes it. */
  staysOwed?: boolean;
}

/**
 * The version of `rule` a pass's place is kept for: every part of it that
 * decides its grants, and whether it is served in the whole deployment at once
 * or organization by organization. `unitRows`: the rule's rows name its unit
 * (`unit-rule-rows.ts`), so a place kept for person rows is not one of theirs.
 */
function rulePassVersion(rule: SharingRuleRow, unitRows = false): string {
  return canonicalHash({
    object: rule.object_name,
    criteria: rule.criteria,
    recipientType: rule.recipient_type,
    recipientId: rule.recipient_id,
    // Left out where there is none, so every other rule keeps the version it has.
    ...(expandAsOf(rule) === null ? {} : { expandAs: expandAsOf(rule) }),
    accessLevel: rule.access_level,
    active: rule.active,
    organization: isDeclaredSharingRule(rule) ? !isDeploymentWideSharingRule(rule) : rule.organization_id,
    ...(unitRows ? { rows: 'unit' } : {}),
    ...(sharesWithinRecordCompany(rule) ? { withinRecordCompany: true } : {}),
  });
}

/** Every part of a declared rule that decides its grants, the same for each of its projections (`declared-rule-gate.ts`). */
const declarationVersion = (rule: SharingRuleRow): string =>
  rulePassVersion({ ...rule, organization_id: undefined, deploymentWide: true } as SharingRuleRow);

/** What `rules`, one stored rule or the projections of a declared one, give; the same for every rule that gives nothing. */
const standsFor = (rules: readonly SharingRuleRow[]): string =>
  canonicalHash(rules.filter((rule) => rule.active).map((rule) => [rule.organization_id ?? '', rulePassVersion(rule)].join(' ')).sort());

const noCounts = (rule: SharingRuleRow): SharingRuleReconcilePassResult => ({
  ruleId: rule.id, matchedRecords: 0, expandedUsers: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0,
});

/**
 * Default {@link ISharingRuleService} implementation.
 *
 * Stores rule definitions in `sys_sharing_rule` and materialises grants
 * as `sys_record_share` rows with `source='rule'` and `source_id={ruleId}`
 * so reconcile can diff old grants vs fresh evaluation results without
 * touching manual / team-derived shares.
 */
export class SharingRuleService implements ISharingRuleService {
  private readonly engine: SharingEngine;
  private readonly sharing: SharingService;
  private readonly logger?: SharingRuleServiceOptions['logger'];
  /**
   * [#3929 follow-up] Inert (criteria-less) rules seen this process, for
   * once-per-rule warn dedup + the boot aggregate. Pre-dedup the evaluator
   * warned on EVERY pass — findMatchingRecords per evaluation AND
   * recordMatches per reconciled write — so one legacy row could dominate a
   * deployment's log. The enforcement is unchanged (such a rule still
   * matches NOTHING); only the repetition is gone.
   */
  private readonly inertRuleSeen = new Set<string>();
  /**
   * [#14547] Business-unit rules seen expanding to NOBODY this process — the
   * same once-per-rule dedup {@link inertRuleSeen} carries, for the same
   * reason: the reconcilers call {@link expandRecipient} on every matched
   * write, so an undeduped warn would let one misconfigured rule dominate a
   * deployment's log.
   */
  private readonly emptyUnitExpansionSeen = new Set<string>();
  /**
   * [#15072] `field` rules already warned about this process, keyed by cause
   * — the same once-per-rule dedup {@link inertRuleSeen} and
   * {@link emptyUnitExpansionSeen} carry, for the same reason: the per-record
   * path runs on every write of the shared object.
   */
  private readonly fieldRuleWarned = new Set<string>();

  /** [ADR-0131 D2] Where declared rules are read. */
  private readonly declaredSource?: DeclaredSharingRuleSource;
  private readonly ownershipQueues?: SharingRuleServiceOptions['ownershipQueues'];
  /**
   * [ADR-0131 D2] The scopes a declared rule is served in: the deployment
   * under `single` (one {@link DeploymentWideSharingRule} projection), every
   * organization under a wall. Set by the plugin from the posture
   * ({@link setDeclaredRuleScopes}).
   *
   * `null` is UNKNOWN — the organizations could not be read
   * ({@link setDeclaredRuleScopesUnknown}). It is a state of its own, never an
   * empty list: an empty list would read as "no organization serves this
   * rule", and the orphaned-grant sweep would revoke every declared rule's
   * grants on that reading. Unknown serves no declared rule and revokes none.
   */
  private declaredScopes: ReadonlyArray<DeclaredRuleScope> | null = [DEPLOYMENT_WIDE_SCOPE];
  /** [ADR-0131 D2] The held-back sweep under unknown scopes says so once per process. */
  private unknownScopesSweepWarned = false;
  /** [ADR-0131 D6 regime C] The declaration-over-row conflicts already reported, `name::scope`. */
  private readonly declarationOverRowReported = new Set<string>();
  /** [ADR-0150, child E4] Declared rules' queue recipients already reported as refused from their package. */
  /** [ADR-0150, child E4] Refused declared names whose grants the orphan sweep already reported revoking. */
  private readonly sweptRefusalsReported = new Set<string>();
  private readonly queueRecipientRefusalsReported = new Set<string>();
  /** [ADR-0131 D1/D8] Stored rules refused for carrying no organization, reported once each. */
  private readonly organizationlessRuleReported = new Set<string>();
  /** Rules whose criteria the engine refused, reported once each ({@link reportCriteriaRefusedOnce}). */
  private readonly criteriaRefusalReported = new Set<string>();

  /** {@link SharingRuleServiceOptions.keysetPageSize}: absent in production. */
  private readonly keysetPageSize: number | undefined;

  /** Where each rule's whole-rule pass stands ({@link keepRulePasses}); absent, every pass starts at the first record. */
  private rulePasses?: RulePassProgress;
  private stopRequested?: () => boolean;
  /** What each declared rule stands for, for the grants still being written in its name. */
  private readonly declaredGate = new DeclaredRuleGate();
  /** {@link declarationVersion} of each projection a pass writes for. */
  private readonly declarationVersions = new WeakMap<SharingRuleRow, string>();
  /** Set where a grant to a business unit is one row that names it ({@link storeUnitRows}). */
  private unitRules?: UnitRuleRows;
  /** Where it is one row for each person instead: why ({@link storePersonRows}). */
  private personRowsBecause?: string;

  constructor(opts: SharingRuleServiceOptions) {
    this.engine = opts.engine;
    this.sharing = opts.sharing;
    this.logger = opts.logger;
    this.declaredSource = opts.declaredRules;
    this.ownershipQueues = opts.ownershipQueues;
    this.keysetPageSize = opts.keysetPageSize;
  }

  /**
   * Keep each whole-rule pass's place in `passes`, so the next boot goes on
   * from it, and end a pass at its next page once `shouldStop` answers `true`
   * (the process is shutting down).
   */
  keepRulePasses(passes: RulePassProgress, shouldStop?: () => boolean): void {
    this.rulePasses = passes;
    this.stopRequested = shouldStop;
  }

  /**
   * [ADR-0170] From now on a rule for a business unit stores one row per record,
   * naming the unit (`unit-rule-rows.ts`), and every write of a rule is ordered
   * against its passes. Called once at boot, before the first pass, and only where
   * the storage says so (`unit-row-storage.ts`).
   */
  storeUnitRows(options: { patienceMs?: number; recordUnits?: RecordUnitWaits } = {}): void {
    const engine = this.engine as unknown as UnitRuleEngine & Parameters<typeof bindUnitRuleWriteOrder>[0];
    this.rulePasses ??= new RulePassProgress(this.engine, this.logger);
    this.unitRules = new UnitRuleRows({
      ...options,
      engine,
      logger: this.logger,
      pageSize: this.keysetPageSize,
      passes: () => this.rulePasses!,
      shouldStop: () => this.stopRequested?.() === true,
      now: async (rules) => (isDeclaredSharingRule(rules[0]!) ? this.projectionsNow(rules) : [await this.ruleNow(rules[0]!)]),
      rulesOn: (object) => this.unitRulesOn(object),
      rulesByKindOn: async (object) => this.byKind(await this.everyRuleOfObject(object, SYSTEM_CTX, 'refuse')),
      settleForPeople: async (object, recordId, rules) => { await this.evaluatePeopleRules(object, recordId, rules); },
      recordRulesOn: (object, all) => this.recordUnitRulesOn(object, all),
      queuePasses: (object, rules) => this.queueRecordUnitPasses(object, rules),
      isDeclared: isDeclaredSharingRule,
      isDeploymentWide: isDeploymentWideSharingRule,
      versionOf: (rule) => rulePassVersion(rule, true),
      fromStored: rowFromRule,
      isInert: (rule) => this.isInertMatchAll(rule),
      criteriaContext: (rule) => this.sweepContextOrReport(rule),
      criteriaRefused: (rule, error, fields) => this.criteriaReadRefused(rule, error, fields),
      objectRefusal: (object) => this.sharing.sharingRuleObjectRefusal(object),
      countIn: (context) => this.keysetCount(context),
      releaseSwitchedOff: (rule) => this.releaseSwitchedOff(rule),
      expand: (rule) => this.expandRecipient(rule),
    });
    const recordUnits = options.recordUnits !== undefined;
    bindUnitRuleWriteOrder(engine, this.unitRules, { recordUnits });
    bindSharingRuleActivationReconcile(engine, this, { requireTransaction: recordUnits ? 'savepoint' : true });
  }

  /**
   * [ADR-0172 D5] A grant to a business unit is one row for each person here, `because` of
   * the condition `unit-row-storage.ts` names first. A rule that takes its unit from the
   * record is refused and not served then, and says why.
   */
  storePersonRows(because: string | undefined): void {
    this.personRowsBecause = because;
  }

  /**
   * [ADR-0170 D5] Is what `rule` gives stored as rows that name its unit? Then who is
   * in the unit decides no row, and a change of a membership or of the unit tree
   * leaves the rule alone.
   */
  storesUnitRows(rule: RuleRecipient): boolean {
    return this.unitRules?.covers(rule) === true;
  }

  /**
   * Does the declared `rule` share with a queue no package declares now? A name it may not
   * use from its package is refused, not gone: every pass of the rule fails then, and records nothing.
   */
  recipientQueueGone(rule: DeclaredSharingRule): boolean {
    return this.declaredQueueOf(rule)?.status === 'not-found';
  }

  /** What the queue recipient of the declared `rule` resolves to among what is loaded; `null` for every other kind. */
  private declaredQueueOf(rule: DeclaredSharingRule): DeclaredNameAnswer<unknown> | null {
    if (rule.recipientType !== 'queue') return null;
    const { registry } = this.engine as { registry?: { listItems?(type: string): readonly unknown[] | undefined } };
    return resolveDeclaredName(registry, 'queue', rule.recipientId, registry?.listItems?.('queue') ?? [], rule.packageId);
  }

  /**
   * The positions the queue the declared `rule` shares with is declared with, each once and in
   * one order; `null` when it shares with no queue, or with one that is gone or refused.
   */
  recipientQueueMembers(rule: DeclaredSharingRule): readonly string[] | null {
    const answer = this.declaredQueueOf(rule);
    if (answer?.status !== 'resolved') return null;
    return [...new Set(declaredMemberSpecs(answer.item as DeclaredQueueItem).map((member) => member.value))].sort();
  }

  /**
   * [ADR-0170 D3, "Where it cannot run"] Why `rule` would never share anything though its
   * object is under record sharing: it names a unit, and the object's storage cannot match a
   * person to one. `null` for every other rule, and where grants are stored for each person.
   */
  unitRuleRefusal(rule: Parameters<UnitRuleRows['refusalOf']>[0]): string | null {
    return this.unitRules?.covers(rule) ? this.unitRules.refusalOf(rule) : null;
  }

  /**
   * [ADR-0172 D4, D5] Why `rule`, which takes its business unit from the record, would share
   * nothing: the deployment stores a grant for each person, the object cannot be saved in one
   * transaction with its grant, or the field is not one a rule may name. `null` where it is
   * served. The one verdict of the doors that store a rule and of its pass.
   */
  recordUnitRuleRefusal(rule: Pick<SharingRuleRow, 'object_name' | 'recipient_type' | 'recipient_id' | 'recipient_expand_as'>): string | null {
    if (this.unitRules?.takesUnitFromRecord(rule)) return this.unitRules.refusalOf(rule);
    return personRowsRefusal(this.personRowsBecause);
  }

  /**
   * [ADR-0172 D5] Name each active rule that takes its unit from the record where grants are
   * stored for each person: it shares with nobody. Said by a start, because the pass that
   * would say it may not be run.
   */
  async reportUnservedRecordUnitRules(): Promise<void> {
    if (this.unitRules) return;
    for (const rule of await this.listEveryRule({}, SYSTEM_CTX)) this.sharesWithNobody(rule);
  }

  /** [ADR-0172 D2] The rules on `object` that take their unit from the record are owed a whole pass each. Waits for no other transaction. */
  async oweRecordUnitRules(object: string): Promise<void> {
    await this.unitRules?.owing.owe(object, null);
  }

  /** The version of `rule` a finished pass leaves in the rule's row, where its rows name a unit. */
  unitPassVersion(rule: SharingRuleRow): string {
    return rulePassVersion(rule, true);
  }

  /**
   * [ADR-0172 D1] Does `rule` take its business unit from the record where that is not
   * served: grants are stored for each person, or its width is no word this server knows?
   * ⛔ Then it names nobody. The value of its field is a unit and never a user.
   * Nor does a rule that has a width on a recipient of another type, which takes none.
   */
  private sharesWithNobody(rule: SharingRuleRow): boolean {
    if (expandAsOf(rule) === null || this.storesUnitRows(rule)) return false;
    const key = `${String(rule.id ?? rule.name)}::expand-as`;
    if (rule.active && !this.fieldRuleWarned.has(key)) {
      this.fieldRuleWarned.add(key);
      reportError(
        this.logger,
        `[sharing-rule] sharing rule '${rule.name ?? rule.id}' `
          + (rule.recipient_type === 'field'
            ? 'takes its business unit from a field of the record, '
              + `${namesUnitOnRecord(rule) ? 'which this server does not serve' : `with a reach this server does not know ('${expandAsOf(rule)}')`}, `
            : `has a reach ('${expandAsOf(rule)}') on a recipient of type '${rule.recipient_type}', which takes none, `)
          + 'so it shares with nobody (logged once per rule per process). '
          + (namesUnitOnRecord(rule) ? personRowsRefusal(this.personRowsBecause)
            : rule.recipient_type === 'field' ? 'Name the business unit on the rule itself, or switch the rule off.'
              : 'Remove the reach (`expandAs`) from the rule, or switch the rule off.'),
        { rule: rule.name ?? rule.id, object: rule.object_name, field: rule.recipient_id, reach: expandAsOf(rule) },
      );
    }
    return true;
  }

  /** [ADR-0170 D7] Remove the rows that name a unit under `sourceId`, when that is no served rule for one. Answers how many went. */
  async withdrawUnservedUnitRows(sourceId: string): Promise<number> {
    return await this.unitRules?.withdrawUnserved(sourceId) ?? 0;
  }

  /** The rules on `object` that name a unit, as they are now; a read that fails rejects. */
  private async unitRulesOn(object: string): Promise<SharingRuleRow[]> {
    const stored = await this.readEveryRow('sys_sharing_rule', { object_name: object, recipient_type: { $in: [...UNIT_WORDS] } }, RULE_ROW_FIELDS);
    const declared = await this.declaredRules(SYSTEM_CTX, { object }, 'refuse');
    return [...stored.map(rowFromRule), ...declared].filter((rule) => this.storesUnitRows(rule) && !this.takesUnitFromRecord(rule));
  }

  /**
   * [ADR-0172 D2] The rules on `object` that take their unit from the record, off ones
   * included, as they are now; a read that fails rejects. Of the declared rules only those of
   * this kind are asked about, so an object with none costs one read.
   *
   * Where no organization is known (`setDeclaredRuleScopesUnknown`) a declared rule is served
   * nowhere and keeps its rows. With `all` it is answered as one that is off: a record that
   * moves to another unit must not keep the row of the one it leaves.
   */
  private async recordUnitRulesOn(object: string, all = false): Promise<SharingRuleRow[]> {
    const stored = await this.readEveryRow('sys_sharing_rule', { object_name: object, recipient_type: 'field' }, RULE_ROW_FIELDS);
    const declared = (await this.declaredSource?.list() ?? [])
      .filter((rule) => rule.object === object && this.takesUnitFromRecord(projectDeclaredRule(rule, DEPLOYMENT_WIDE_SCOPE)));
    let served: SharingRuleRow[] = [];
    if (declared.length > 0) {
      served = this.declaredScopes === null && all
        ? declared.map((rule) => ({ ...projectDeclaredRule(rule, DEPLOYMENT_WIDE_SCOPE), active: false }))
        : await this.declaredRules(SYSTEM_CTX, { object, names: new Set(declared.map(({ name }) => name)) }, 'refuse');
    }
    return [...stored.map(rowFromRule), ...served].filter((rule) => this.takesUnitFromRecord(rule));
  }

  /** [ADR-0172 D2] Is `rule` settled by the save of a record itself (`record-unit-hooks.ts`), and not by {@link evaluateAllForRecord}? */
  private takesUnitFromRecord(rule: RuleRecipient): boolean {
    return this.unitRules?.takesUnitFromRecord(rule) === true;
  }

  /** What the save of a record does for the rules that take their unit from it; `undefined` where none is served. */
  get recordUnitWrites(): RecordUnitWrite | undefined {
    return this.unitRules?.recordUnits;
  }

  /** [ADR-0172 D2] The rows of `rules` on `object` were withdrawn as a set: their whole passes put back what they still give. */
  private queueRecordUnitPasses(object: string, rules: readonly SharingRuleRow[]): void {
    for (const rows of byRule(rules).values()) {
      ruleRegrantQueue.enqueue(
        () => this.evaluateKeepingPlace(rows).then(() => undefined),
        (err: any) => reportError(
          this.logger,
          `[sharing-rule] the rows of sharing rule '${rows[0]!.name ?? rows[0]!.id}' were withdrawn for a recompute in the background, which failed, `
            + `so it may share fewer records than it should until a pass confirms them. Remedy: ${RULE_PASS_REMEDY}.`,
          { object, rule: rows[0]!.name ?? rows[0]!.id, error: err?.message },
        ),
      );
    }
  }

  /**
   * Does the pass a rule write asks for wait for the commit of the transaction open
   * now? Under unit rows every rule write has a transaction, because a hook on it asks
   * for one, and a pass inside would hold it open for as long as the rule is large,
   * whomever the rule names. The write leaves the rule owed, so a stop in between
   * costs nothing.
   */
  passFollowsCommit(): boolean {
    return this.unitRules !== undefined && awaitsCommit(this.engine);
  }

  /**
   * The rules `ruleIds` are owed a whole pass from their first record: a write
   * is about to queue one in this process, which may stop before it runs
   * (`rule-pass-progress.ts`). Never throws.
   */
  async oweWholePass(ruleIds: readonly string[]): Promise<void> {
    await this.rulePasses?.owe(ruleIds);
  }

  /**
   * [ADR-0131 D2] Serve declared rules in these scopes — the deployment under
   * `single`, the organizations under a wall. The same passes the retired
   * seeder made, as reads instead of rows: one deployment-wide pass under
   * `single`, one per organization under a wall (#10103).
   *
   * `null` is how the plugin's posture read (`resolveDeclaredRuleScopes`)
   * spells `single`. It is translated here, at the one door, into the
   * deployment-wide scope, so no NULL travels past this line.
   */
  setDeclaredRuleScopes(scopes: ReadonlyArray<string | null>): void {
    this.declaredScopes = [...new Set(scopes.map((s): DeclaredRuleScope => (s === null ? DEPLOYMENT_WIDE_SCOPE : s)))];
  }

  /**
   * [ADR-0131 D2] The scopes are UNKNOWN — the organizations could not be
   * enumerated. No declared rule is served anywhere (an incomplete scope set
   * would grant in some organizations and not others), and
   * {@link sweepOrphanedRuleGrants} revokes no declared rule's grant: a read
   * that failed is never a revocation. The next boot that reads the
   * organizations serves them again.
   */
  setDeclaredRuleScopesUnknown(): void {
    this.declaredScopes = null;
  }

  /**
   * Are the organizations declared rules are served in known? `false` after
   * {@link setDeclaredRuleScopesUnknown}: {@link listEveryRule} then leaves out
   * every declared rule, so a pass that must cover them all is not done.
   */
  get declaredRuleScopesKnown(): boolean {
    return this.declaredScopes !== null;
  }

  /**
   * [ADR-0131 D2] An organization created after boot is served from its
   * creation on. Under unknown scopes it stays unknown: one organization known
   * is not the set.
   */
  addDeclaredRuleScope(organizationId: string): void {
    const scopes = this.declaredScopes;
    if (!organizationId || scopes === null || scopes.includes(DEPLOYMENT_WIDE_SCOPE) || scopes.includes(organizationId)) {
      return;
    }
    this.declaredScopes = [...scopes, organizationId];
  }

  /**
   * [ADR-0111 D6] The sharing-rule surface is tenant-wide sharing
   * ADMINISTRATION — a rule is an org-wide grant generator, and `evaluate`
   * triggers materialisation, so every verb (list/get included) requires the
   * `manage_sharing` capability. Enforced HERE, not at the route, so every
   * caller is covered (#3902's widened finding: any signed-in user could
   * define a broad-criteria rule naming themself and evaluate it into
   * org-wide `sys_record_share` grants). `manage_platform_settings` is
   * honoured as the legacy gate the Setup sharing pages used before
   * `manage_sharing` existed. System contexts (boot seeding, hooks, backfills,
   * the REST-independent plugin machinery) bypass.
   */
  private assertCanManageRules(context: ExecutionContext): void {
    if (context?.isSystem) return;
    const caps = Array.isArray(context?.systemPermissions) ? context.systemPermissions : [];
    if (!caps.includes('manage_sharing') && !caps.includes('manage_platform_settings')) {
      throw new Error(
        'PERMISSION_DENIED: sharing-rule administration requires the manage_sharing capability (ADR-0111 D6)',
      );
    }
    // [#8158] Holding the capability is not enough: an org-scoped capability
    // needs an organization to be scoped BY. See
    // {@link assertResolvableAdminScope}.
    this.assertResolvableAdminScope(context);
  }

  /**
   * The organization this caller operates in — the ONE spelling of that read.
   *
   * [#7136] Only the `tenantId` half is a declared field of the envelope;
   * `organizationId` is not a field of `ExecutionContext` at all (its history
   * is #5858 / `check:org-identifier`, and #7070 explicitly held it out of the
   * envelope work), so it stays cast. The asymmetry is the visible marker of
   * which of the two names the contract actually knows.
   *
   * [#8158] Was open-coded at three call sites (`listRules`, `getRule`,
   * `defineRule`), with `findRuleRowByName` taking `getRule`'s result as a
   * parameter. Three copies of a security-relevant read is how the fall-open
   * below stayed invisible: each site could see "no org id", none could see
   * whether that meant "system" or "authenticated caller who never selected
   * one".
   */
  private callerOrgId(context: ExecutionContext): string | undefined {
    return ((context as any)?.organizationId ?? context?.tenantId) || undefined;
  }

  /**
   * [#8158] PLATFORM authority — the two spellings, one predicate.
   *
   * Both spellings are accepted because they are two independent channels by
   * which the same unscoped `admin_full_access` grant reaches an
   * `ExecutionContext` (a `scope: 'platform'` capability on
   * `systemPermissions`; the ADR-0095 posture RUNG): a context built by the
   * shared authz resolver carries both, a hand-built one may carry only one,
   * so accepting either is the fail-safe reading.
   *
   * It decides whether an org-less caller may read across tenants. Its other
   * question — may this caller DELETE a platform-global (`organization_id =
   * null`) rule (#7795) — retired with that rule class (ADR-0131 D1/D2): a
   * stored rule belongs to the organization that authored it, and a declared
   * rule is code, which no caller deletes.
   *
   * ⛔ [#15981] The second spelling is the RUNG, never
   * `positions.includes(BUILTIN_IDENTITY_PLATFORM_ADMIN)`. The two stopped
   * being the same channel when `positions[]` became the security axis: it
   * carries ADR-0057 D4 `sys_user_position` names, that table is `apiEnabled`
   * with unconstrained `position` values, and `resolveUserAuthzGrants` §4
   * pushes a minted row's name straight onto the array. `resolve-authz-context.ts`
   * states the rule at `hasPlatformAdminStanding`, and
   * `grants.posture === 'PLATFORM_ADMIN'` is byte-for-byte what that predicate
   * returns — the unscoped `admin_full_access` evidence, which is what this
   * doc block meant by the built-in position all along.
   *
   * Driven, not argued: with the minted row present and only the ORG-scoped
   * `manage_sharing` capability held, the old read admitted an org-less caller
   * to every tenant's rules through {@link listRules}. See
   * `sharing-rule-positions-name-authority.test.ts`.
   */
  private hasPlatformAuthority(context: ExecutionContext): boolean {
    const caps = Array.isArray(context?.systemPermissions) ? context.systemPermissions : [];
    if (caps.includes('manage_platform_settings')) return true;
    return context?.posture === 'PLATFORM_ADMIN';
  }

  /**
   * [#8158] Refuse an authenticated, non-platform caller whose session
   * resolves NO organization — the sharing-rule surface's fall-open.
   *
   * ## The defect
   *
   * {@link adminOrgScope} used to answer the unfiltered `where` for any caller
   * with no org id (`if (!orgId) return where`). That branch exists for
   * {@link SYSTEM_CTX} — boot seeding, hooks, backfills — which legitimately
   * reads every tenant's rows. But it was reached on the ABSENCE OF AN ORG ID,
   * never on system-ness, and {@link assertCanManageRules} admits any caller
   * holding the org-scoped `manage_sharing` capability. So an authenticated,
   * non-system caller arriving with neither `organizationId` nor `tenantId`
   * got the system read scope: {@link listRules} returned EVERY organization's
   * rules, {@link getRule} resolved any of them by id or name, and
   * {@link evaluateRule} reached those rows too — a cross-tenant WRITE, since
   * it reconciles `sys_record_share` grants. Same class #7761 closed for the
   * by-id branch, through a different door: there the filter was missing, here
   * it was skipped.
   *
   * ## That context is reachable (measured, not inferred)
   *
   * `resolveAuthzContext` derives the tenant from the session's active
   * organization and stamps it only when truthy, and
   * `resolveUserAuthzGrants` resolves an org-SCOPED permission-set grant
   * whenever the caller has no active org to compare it against
   * (`!(org && tenantId && org !== tenantId)`). A user holding an org-scoped
   * `manage_sharing` grant with no `sys_member` row — a multi-org deployment
   * (the membership reconciler binds nobody there), an `invite-only`
   * deployment, a user removed from their org, an SSO JIT user pending
   * placement — therefore logs in, resolves the capability, and carries no
   * tenant. Driven end to end over HTTP in
   * `packages/qa/dogfood/test/sharing-rule-org-less-caller.dogfood.test.ts`:
   * before this guard that session listed both tenants' rules.
   *
   * ## Refuse, rather than answer empty
   *
   * Both are fail-closed; the difference is what the caller is told. An empty
   * list is the #7676 shape — `{data: []}` over rules that exist and are
   * actively granting access, which reads as "this deployment has no sharing
   * rules" and sends the operator to look for the wrong bug. A 403 states the
   * actual condition and its remedy. `manage_sharing` is declared
   * `scope: 'org'` in the spec's capability registry: with no organization
   * resolved there is no scope in which it grants anything, so the honest
   * answer is a refusal, not an answer.
   *
   * Asserted in {@link assertCanManageRules}, which every verb already calls
   * first — so `defineRule` is covered too, and an org-less caller can no
   * longer write a rule with no organization of its own (the engine stamps or
   * refuses such a write, ADR-0131 D9).
   *
   * ## Two classes keep the unfiltered read, deliberately
   *
   * - **System contexts** (`isSystem`) — the branch's original and only
   *   intended reason: boot seeding, the reconcile hooks, the backfills.
   * - **Platform operators** — `manage_platform_settings` or the
   *   `platform_admin` position ({@link hasPlatformAuthority}). Their
   *   cross-tenant read is what the Setup sharing pages are (the capability
   *   is `scope: 'platform'`, and those pages are documented platform-only in
   *   plugin-security's default permission sets), and they hold platform
   *   authority whether or not an organization is selected. Refusing them
   *   would be a functional regression dressed as a security fix — a
   *   single-tenant deployment before its default org is bootstrapped, or one
   *   running `autoDefaultOrganization: false`, has a platform admin with no
   *   active organization and nothing else wrong with it.
   */
  private assertResolvableAdminScope(context: ExecutionContext): void {
    if (this.callerOrgId(context)) return;
    if (this.hasPlatformAuthority(context)) return;
    throw new Error(
      'PERMISSION_DENIED: sharing-rule administration requires an active organization — this ' +
        'session carries none. manage_sharing is an ORG-scoped capability (ADR-0111 D6), so with ' +
        'no organization resolved there is no tenant whose rules it authorizes, and answering ' +
        'unscoped would expose every tenant’s rules. Select an active organization and ' +
        'retry. Platform operators (manage_platform_settings or the platform_admin position) and ' +
        'system contexts are unaffected.',
    );
  }

  async defineRule(input: DefineSharingRuleInput, context: ExecutionContext): Promise<SharingRuleRow> {
    this.assertCanManageRules(context);
    if (!input.name) throw new Error('VALIDATION_FAILED: name is required');
    if (!input.label) throw new Error('VALIDATION_FAILED: label is required');
    if (!input.object) throw new Error('VALIDATION_FAILED: object is required');
    if (!input.recipientType) throw new Error('VALIDATION_FAILED: recipientType is required');
    if (!input.recipientId) throw new Error('VALIDATION_FAILED: recipientId is required');
    // [#15072] A `field` recipient's `recipientId` is a FIELD NAME, not a
    // principal id, and is held to the grammar `sharedWith.value` meets at
    // parse (`ShareRecipientType` `field`, `sharing.zod.ts`): the
    // `FieldSchema.name` machine-name shape. Refused HERE as well because this
    // entry — the REST `POST /sharing/rules` body and programmatic authoring —
    // never runs the spec schema, so without it a dotted path
    // (`owner.manager_id`: a graph walk spelled as a value, the shape the
    // ruling's ⛔ on a `manager` member refuses) would reach the executor and
    // share with nobody in silence.
    // [ADR-0142 D7] A queue is named by its machine name, never an id.
    if (input.recipientType === 'queue' && !QUEUE_NAME_GRAMMAR.test(String(input.recipientId))) {
      throw new Error(
        "VALIDATION_FAILED: recipientId must name a queue by its machine name when recipientType is 'queue' " +
          `(got ${JSON.stringify(input.recipientId)})`,
      );
    }
    if (input.recipientType === 'field' && !FIELD_NAME_GRAMMAR.test(String(input.recipientId))) {
      throw new Error(
        `VALIDATION_FAILED: recipientId must name a ${input.expandAs ? 'business-unit' : 'user-typed'} field on the object when recipientType is 'field' ` +
          `(got ${JSON.stringify(input.recipientId)}) — a snake_case field name, not a principal id and not a dotted path`,
      );
    }
    // [ADR-0117 D6] Never coerced: read as "off", a value such as `"true"` would
    // share with more people than its author asked for.
    if (input.withinRecordCompany !== undefined && typeof input.withinRecordCompany !== 'boolean') {
      throw new Error(
        `VALIDATION_FAILED: withinRecordCompany must be true or false (got ${JSON.stringify(input.withinRecordCompany)})`,
      );
    }
    if (input.withinRecordCompany === true && input.recipientType !== 'position') {
      throw new Error(`VALIDATION_FAILED: ${WITHIN_RECORD_COMPANY_POSITION_ONLY}`);
    }
    // [#3896] `criteria` is as required as the fields above — and for a
    // sharper reason. Omitting `recipientId` yields a rule that shares with
    // nobody; omitting `criteria` used to yield one that shares EVERYTHING
    // (stored as `criteria_json: null`, evaluated as the empty filter `{}`
    // against SYSTEM_CTX). `SharingRuleSchema` has always forbidden that
    // shape — "never seeded as a permissive match-all (ADR-0049)" — but this
    // entry, which `POST {basePath}/sharing/rules` plucks its body into, never
    // ran the schema, so a missing / null / misspelled (`criterias`) key
    // sailed through with a 201 and no warning.
    if (isMatchAllCriteria(input.criteria)) {
      throw new Error(`VALIDATION_FAILED: ${MATCH_ALL_CRITERIA_MESSAGE}`);
    }

    // [#7136 / #8158] One spelling of this read for the whole service — see
    // {@link callerOrgId}. Only a system context or a platform operator
    // reaches this line without an org id (`assertCanManageRules` above
    // refuses the authenticated org-less caller). Their insert carries no
    // organization, and the engine stamps it with the derivable one under
    // `single` or refuses it under a wall (ADR-0131 D9) — it never lands NULL.
    const orgId = this.callerOrgId(context) ?? null;
    const now = new Date().toISOString();
    // Authoring path — `full` normalises to `edit`, anything unrecognised is a
    // loud VALIDATION_FAILED alongside the required-field checks above (#3865).
    const accessLevel: ShareAccessLevel = normalizeAccessLevel(input.accessLevel, 'read');
    const active = input.active !== false;
    const criteriaJson = input.criteria == null
      ? null
      : (typeof input.criteria === 'string' ? input.criteria : JSON.stringify(input.criteria));

    const existing = await this.engine.find('sys_sharing_rule', {
      where: orgId ? { name: input.name, organization_id: orgId } : { name: input.name },
      limit: 1,
      context: SYSTEM_CTX,
    });
    // [#2909 P0/T1] Seed mode: a package/platform managedBy marks this call
    // as a seed rather than an admin/programmatic authoring path. Its one
    // caller here was the boot seeder, retired by ADR-0131 D2 — declared rules
    // are read from the registry now ({@link declaredRules}); the contract's
    // `managedBy` input keeps its meaning for any other caller. sys_sharing_rule is
    // RECORD-AUTHORITATIVE (ADR-0094 addendum): the declared metadata is a
    // seed, not a live override, so the seeder must never clobber a row the
    // admin owns or has customized — most importantly an admin's
    // `active: false` on an over-sharing rule must survive redeploys.
    const seedMode = input.managedBy === 'package' || input.managedBy === 'platform';

    // [#39434] A criteria literal on a choice field that is an option's
    // LABEL, where the records hold the value, makes a rule that shares
    // nothing (or, negated, everything). Judged for every caller, as the
    // match-all check above is: the verdict depends on the criteria alone. The
    // `/data` door's criteria guard gives the same sentence. An upsert that
    // keeps the stored criteria is not re-judged, so a rule saved with a label
    // can still be switched off.
    const storedRule: any = Array.isArray(existing) ? existing[0] : undefined;
    if (!storedRule || !sameCriteria(storedRule.criteria_json, criteriaJson)) {
      const labelRefusal = optionLabelCriteriaRefusal(this.engine, input.object, criteriaJson);
      if (labelRefusal) throw new Error(`VALIDATION_FAILED: ${labelRefusal}`);
    }

    // [#30621] A rule on an object no sharing gate consults would save and then
    // share nothing: refuse it here, with the reconcile's own verdict. The
    // `sys_sharing_rule` hook guard makes the same check on the `/data` door;
    // this write runs under the system context, which that guard lets pass.
    // An upsert that keeps a stored rule on its object is not a move, so a
    // rule saved before this check can still be switched off.
    if (!context?.isSystem) {
      const stored: any = Array.isArray(existing) ? existing[0] : undefined;
      if (!stored || stored.object_name !== input.object) {
        const refusal = this.sharing.sharingRuleObjectRefusal(input.object);
        if (refusal) throw new SharingRuleObjectNotEnforcedError(input.object, refusal);
      }
      // [ADR-0170 D3] The same for a rule for a business unit where the object's storage
      // cannot match a person to one, also when only the recipient changes.
      // One that takes its unit from the record is judged whole by `ruleReferenceRefusal` below.
      if (!input.expandAs && (!stored || stored.object_name !== input.object || stored.recipient_type !== input.recipientType)) {
        const refusal = this.unitRuleRefusal({ object_name: input.object, recipient_type: input.recipientType });
        if (refusal) throw new SharingRuleObjectNotEnforcedError(input.object, refusal);
      }
      // [#33912] A `user` recipient is materialised verbatim into every
      // grant's `recipient_id`, so one that names no user the gates could
      // match saves a rule that grants no one anything. Judged by the same
      // verdict as a manual share (`SharingService.userRecipientRefusal`), in
      // the rule's organization; an upsert that keeps the stored recipient is
      // not re-judged, so a rule whose user has since left can still be
      // switched off.
      //
      // The rule's organization is the caller's or, for a platform operator
      // with no active organization (whose lookup above is by name alone),
      // the STORED row's: that write is `engine.update`, which the engine's
      // organization rule does not refuse (it is insert-only, ADR-0131 D9), so
      // the recipient is judged in the organization the rule already grants
      // in, with the same refusal and sentence. Only a NEW rule with no
      // organization reaches the verdict with `null` under a wall: the check
      // stands aside and the engine refuses that insert for every recipient
      // alike. A stored row carrying no organization is not judged either; the
      // ownership ceremony leaves none on a certified deployment (D10).
      if (
        input.recipientType === 'user'
        && (!stored || stored.recipient_type !== 'user' || stored.recipient_id !== input.recipientId)
      ) {
        const ruleOrgId = orgId ?? (stored?.organization_id || null);
        const unresolved = await this.sharing.userRecipientRefusal(String(input.recipientId), ruleOrgId, 'rule');
        if (unresolved) throw new Error(`VALIDATION_FAILED: ${unresolved}`);
      }
      // [#42847] Every other reference that names nothing (an unknown object,
      // recipient or criteria field), with the `/data` door's own verdict.
      const unknown = await ruleReferenceRefusal(
        {
          engine: this.engine, walled: this.sharing.organizationScopeRequired(),
          recordUnitRefusal: (rule) => this.recordUnitRuleRefusal(rule),
        },
        {
          object: input.object,
          recipientType: input.recipientType,
          recipientId: input.recipientId,
          expandAs: input.expandAs,
          criteria: criteriaJson,
          organizationId: orgId ?? (stored?.organization_id || null),
        },
        stored && storedRuleReferences(stored),
      );
      if (unknown) throw new Error(`VALIDATION_FAILED: ${unknown.message}`);
    }

    if (Array.isArray(existing) && existing[0]) {
      const row: any = existing[0];
      if (seedMode) {
        if (row.managed_by === 'admin') {
          // Name collision with a tenant-authored rule — the admin's row wins.
          this.logger?.warn?.('[sharing-rule] declared rule name collides with an admin-authored rule — seed skipped', {
            rule: input.name,
          });
          return rowFromRule(row);
        }
        if (row.customized === true) {
          // Admin edited/deactivated this seeded rule — never resurrect it.
          return rowFromRule(row);
        }
      }
      // [ADR-0117 D6] Not said: a position rule keeps what it says, and a rule moved to another kind of recipient says nothing.
      const stored = rowFromRule(row);
      const within = input.recipientType === 'position' && (input.withinRecordCompany ?? stored.within_record_company) === true;
      const patch: any = {
        id: row.id,
        label: input.label,
        description: input.description ?? null,
        object_name: input.object,
        criteria_json: criteriaJson,
        recipient_type: input.recipientType,
        recipient_id: input.recipientId,
        // [ADR-0172 D1] The whole recipient is replaced, so a definition without a width takes a stored one away.
        ...(input.expandAs || expandAsOf(row) !== null ? { recipient_expand_as: input.expandAs ?? null } : {}),
        ...(within === stored.within_record_company ? {} : { within_record_company: within }),
        access_level: accessLevel,
        active,
        updated_at: now,
        // Seed mode adopts pristine/legacy (pre-provenance) rows so future
        // boots recognize them; non-seed calls never touch provenance.
        ...(seedMode ? { managed_by: input.managedBy } : {}),
      };
      await this.engine.update('sys_sharing_rule', patch, { context: SYSTEM_CTX });
      return rowFromRule({ ...row, ...patch });
    }

    // [ADR-0131 D6 regime C] No row holds this name in the caller's scope, so
    // the write creates one — and no row may take a declared rule's name.
    const declared = await this.declaredRuleNamed(input.name);
    if (declared) throw new DeclaredSharingRuleNameConflictError(declared, 'create');

    const newRow: any = {
      id: uid('srule'),
      organization_id: orgId,
      name: input.name,
      label: input.label,
      description: input.description ?? null,
      object_name: input.object,
      criteria_json: criteriaJson,
      recipient_type: input.recipientType,
      recipient_id: input.recipientId,
      ...(input.expandAs ? { recipient_expand_as: input.expandAs } : {}),
      ...(input.withinRecordCompany === true ? { within_record_company: true } : {}),
      access_level: accessLevel,
      active,
      managed_by: input.managedBy ?? 'admin',
      customized: false,
      created_at: now,
      updated_at: now,
    };
    await this.engine.insert('sys_sharing_rule', newRow, { context: SYSTEM_CTX });
    return rowFromRule(newRow);
  }

  /**
   * Tenant scope for a sharing-rule ADMIN read: the caller's OWN organization.
   *
   * [ADR-0131 D1/D8] This was "this org ∪ platform-global" (#7676): a
   * `$or` with an `organization_id = null` arm, because the retired boot
   * seeder (`bootstrapDeclaredSharingRules`) defined declared rules under the
   * system context and so stamped them with no organization, and a strict
   * equality made those rows invisible to the admin API while enforcement
   * kept reading them. Both halves of that reason are gone: declared rules are
   * read from the registry and never written (D2, {@link declaredRules}, which
   * serves them beside the rows below), and the organization-ownership
   * ceremony attributes every stored row before the deployment is certified
   * (D10), after which a write with no organization is stamped or refused
   * (D9). No layer keeps a NULL arm (D8), so this one is an equality.
   *
   * ⚠️ {@link defineRule}'s existence lookup is the same equality, and must
   * stay one: it decides UPSERT-or-insert, so a wider lookup would let one
   * organization's admin overwrite a row another organization reads.
   *
   * [#7761] It IS applied to {@link getRule}'s by-**id** branch. Unfiltered,
   * that branch let an org admin resolve — and, through {@link deleteRule},
   * destroy — another organization's rule from its id alone.
   *
   * [#8158] Takes the CONTEXT, not a bare org id. The unfiltered branch is
   * for a system context (and, since #8158, a platform operator) — a fact
   * only the context carries. Handed an org id alone, this function could not
   * tell "boot seeding" from "an authenticated caller who never selected an
   * organization" and answered unfiltered to both;
   * {@link assertResolvableAdminScope} is where that distinction now lives,
   * and this signature is what stops a future call site from re-conflating
   * them.
   */
  private adminOrgScope(where: Record<string, unknown>, context: ExecutionContext): Record<string, unknown> {
    const orgId = this.callerOrgId(context);
    if (!orgId) return where; // system context / platform operator — asserted upstream
    return { ...where, organization_id: orgId };
  }

  /**
   * [#30209 row 5 B] The objects a sharing rule can take effect on, for
   * Setup's object picker (`GET /api/v1/sharing/shareable-objects`).
   *
   * Admitted as every other verb of this surface admits
   * ({@link assertCanManageRules}: `manage_sharing`, or the legacy
   * `manage_platform_settings`, with a resolvable organization), so the list
   * names nothing the caller could not author a rule on. Listed by the save
   * doors' own verdict ({@link SharingService.sharingRuleObjectRefusal}) —
   * handed to {@link listShareableObjects}, never restated — so an object
   * listed here is one `defineRule` and the `/data` door admit, and one left
   * out is one they refuse with `SHARING_NOT_ENABLED`. `request` is what the
   * labels are read in; with none, each object is listed by its declared label.
   */
  listShareableObjects(context: ExecutionContext, request?: ShareLinkAnswerLocale): ShareableObjects {
    this.assertCanManageRules(context); // [ADR-0111 D6]
    return listShareableObjects(
      this.engine as SharingEngine & ShareableObjectsEngine,
      (object) => this.sharing.sharingRuleObjectRefusal(object),
      {
        served: this.unitRules?.recordUnits !== undefined,
        choice: (object) => (unitGrantsCount(this.engine, object)
          ? recordUnitChoice(this.engine as Parameters<typeof recordUnitChoice>[0], object)
          : { fields: [], obstacle: 'not-saved-together' }),
      },
      request,
    );
  }

  async listRules(
    filter: { object?: string; activeOnly?: boolean },
    context: ExecutionContext,
  ): Promise<SharingRuleRow[]> {
    this.assertCanManageRules(context); // [ADR-0111 D6]
    const where: any = {};
    if (filter.object) where.object_name = filter.object;
    if (filter.activeOnly) where.active = true;
    const rows = await this.engine.find('sys_sharing_rule', {
      where: this.adminOrgScope(where, context),
      orderBy: [{ field: 'name', order: 'asc' }],
      limit: BOUNDED_READ,
      context: SYSTEM_CTX,
    });
    const stored = Array.isArray(rows) ? rows.map(rowFromRule) : [];
    // [ADR-0131 D2] The declared rules, read from the registry, as
    // {@link listEveryRule} reads them for every enforcement path (the record
    // hooks, the object and boot reconciles, the recomputes, the rebind).
    const declared = await this.declaredRules(context, filter);
    return declared.length === 0 ? stored : [...stored, ...declared].sort(byName);
  }

  /**
   * {@link listRules} without its bound, for the passes that re-evaluate
   * rules: a rule they do not see keeps grants it should lose. A recompute that
   * knows whom a write moved selects by recipient in the query
   * (`recipientType`, and one of `recipientIds` when given).
   *
   * [#46524] The rules of one object, asked by the platform, are what the hooks
   * of every write to that object ask for. There one read answers the stored
   * rules and the holders of the declared names ({@link declaredRules}) both.
   */
  async listEveryRule(filter: RuleSelection, context: ExecutionContext): Promise<SharingRuleRow[]> {
    this.assertCanManageRules(context); // [ADR-0111 D6]
    const where: Record<string, unknown> = {};
    if (filter.object) where.object_name = filter.object;
    if (filter.activeOnly) where.active = true;
    if (filter.recipientType) where.recipient_type = filter.recipientType;
    const ids = filter.recipientIds ? [...filter.recipientIds] : null;
    if (ids?.length === 0) return [];
    if (filter.object && !filter.activeOnly && !filter.recipientType && !ids && !this.callerOrgId(context)) {
      return this.everyRuleOfObject(filter.object, context);
    }
    const stored = async (): Promise<SharingRuleRow[]> => {
      const out: SharingRuleRow[] = [];
      const CHUNK = 200;
      for (let i = 0; i < (ids?.length ?? 1); i += CHUNK) {
        const chunk = ids ? { ...where, recipient_id: { $in: ids.slice(i, i + CHUNK) } } : where;
        const rows = await this.readEveryRow('sys_sharing_rule', this.adminOrgScope(chunk, context), RULE_ROW_FIELDS);
        out.push(...rows.map(rowFromRule));
      }
      return out;
    };
    return (await Promise.all([stored(), this.declaredRules(context, filter)])).flat().sort(byName);
  }

  /**
   * {@link listEveryRule} for one object in every organization, in one read. A row can be
   * both a rule of the object and the holder of a declared name, so each side takes its own
   * rows from the answer.
   */
  private async everyRuleOfObject(
    object: string, context: ExecutionContext, onFailedLedgerRead?: FailedLedgerReadAnswer,
  ): Promise<SharingRuleRow[]> {
    let rows: Record<string, unknown>[] | undefined;
    const declared = await this.declaredRules(context, { object }, onFailedLedgerRead, async (names) => {
      rows = await this.readEveryRow('sys_sharing_rule', { $or: [{ object_name: object }, { name: { $in: names } }] }, RULE_ROW_FIELDS);
      return rows;
    });
    // No declaration names the object, or none is served anywhere: nobody asked for holders.
    rows ??= await this.readEveryRow('sys_sharing_rule', { object_name: object }, RULE_ROW_FIELDS);
    return [...rows.filter((row) => row.object_name === object).map(rowFromRule), ...declared].sort(byName);
  }

  /**
   * Every row `where` selects, read as the system. One read answers when it
   * comes back short of its bound; a full one is read again in keyset pages
   * ({@link readEveryKeysetPage}), so the usual size costs one query.
   */
  private async readEveryRow(object: string, where: Record<string, unknown>, fields: string[]): Promise<Record<string, unknown>[]> {
    const rows = await this.engine.find(object, { where, fields, limit: BOUNDED_READ, context: SYSTEM_CTX });
    if (!Array.isArray(rows)) return [];
    return rows.length < BOUNDED_READ ? rows : readEveryKeysetPage(this.systemReadPort(), object, where, fields);
  }

  /**
   * [ADR-0131 D2] The declared rules this caller's scope serves, projected
   * ({@link projectDeclaredRule}) — the retired seeder's passes, read instead
   * of written.
   *
   * A declaration is NOT served in a scope where a `sys_sharing_rule` row
   * holds its name — the row the seeder's upsert would have found there: under
   * `single` a row of that name in any organization, under a wall that
   * organization's row of that name. Such a row is an organization's own rule
   * of that name, a seeded copy an administrator customized, or a seeded copy
   * the ownership ceremony has not deleted yet; it answers for the name, as it
   * did while the seeder ran (an admin-authored or customized row was never
   * overwritten), and the declaration does not ALSO grant beside it.
   */
  private async declaredRules(
    context: ExecutionContext,
    filter: RuleSelection & { name?: string; names?: ReadonlySet<string> },
    onFailedLedgerRead?: FailedLedgerReadAnswer,
    readHolders = (names: string[]) => this.readEveryRow('sys_sharing_rule', { name: { $in: names } }, ['id', 'name', 'organization_id']),
  ): Promise<SharingRuleRow[]> {
    if (!this.declaredSource) return [];
    let rules = await this.declaredSource.list();
    if (filter.object) rules = rules.filter((r) => r.object === filter.object);
    if (filter.activeOnly) rules = rules.filter((r) => r.active);
    if (filter.name !== undefined) rules = rules.filter((r) => r.name === filter.name);
    if (filter.names) rules = rules.filter((r) => filter.names!.has(r.name));
    if (filter.recipientType) rules = rules.filter((r) => r.recipientType === filter.recipientType);
    if (filter.recipientIds) rules = rules.filter((r) => filter.recipientIds!.has(String(r.recipientId)));
    const scopes = this.declaredScopesFor(context);
    if (rules.length === 0 || scopes.length === 0) return [];
    // [ADR-0131 D6 regime C] A declared rule the activation ledger switches off
    // is served nowhere: the row is deployment-level, so it covers every scope.
    // And every holder: one this read misses leaves the declaration granting
    // beside its row. Read together: neither answer decides what the other asks.
    const names = rules.map((r) => r.name);
    const [off, holders] = await Promise.all([
      this.readSwitchedOffDeclaredRules(names, onFailedLedgerRead),
      readHolders(names),
    ]);
    if (off.size > 0) rules = rules.filter((r) => !off.has(r.name));
    if (rules.length === 0) return [];

    const single = this.declaredScopes?.includes(DEPLOYMENT_WIDE_SCOPE) === true;
    const held = new Set<string>();
    for (const row of holders) {
      held.add(single ? String(row.name) : `${String(row.name)}::${String(row.organization_id)}`);
    }
    const out: SharingRuleRow[] = [];
    for (const scope of scopes) {
      for (const rule of rules) {
        if (held.has(single ? rule.name : `${rule.name}::${String(scope)}`)) {
          this.reportDeclarationOverAuthoredRow(rule, scope);
          continue;
        }
        out.push(projectDeclaredRule(rule, scope));
      }
    }
    return out;
  }

  /**
   * [ADR-0131 D6 regime C] A declaration whose name a `sys_sharing_rule` row
   * already holds in a scope — a package upgrade that ships a rule an
   * organization authored under the same name, or a copy customised before
   * same-name shadowing was retired. The row is never made an overlay of the
   * declaration: it is that organization's own rule and answers as itself. The
   * declaration is NOT served in that scope beside it — serving both would
   * re-grant what a customised copy switched off — and that is said loudly,
   * once per name and scope per process, with the remedy.
   */
  private reportDeclarationOverAuthoredRow(rule: DeclaredSharingRule, scope: DeclaredRuleScope): void {
    const organization = scope === DEPLOYMENT_WIDE_SCOPE ? undefined : scope;
    const key = `${rule.name}::${organization ?? ''}`;
    if (this.declarationOverRowReported.has(key)) return;
    this.declarationOverRowReported.add(key);
    const message =
      `[sharing-rule] declared sharing rule '${rule.name}' arrives over a stored sys_sharing_rule row of the same ` +
      `name${organization ? ` in organization '${organization}'` : ''}, so the declared rule is NOT in force there and grants nothing ` +
      'while the row keeps answering as its own rule. Remedy: rename the stored rule, which makes it a clone of its ' +
      `own, and switch the declared rule off (POST /api/v1/security/_activation/sharing_rule/${rule.name} with ` +
      '{ "enabled": false }) if it must not grant.';
    const meta = organization ? { rule: rule.name, organization } : { rule: rule.name, deploymentWide: true };
    if (this.logger?.error) this.logger.error(message, meta);
    else this.logger?.warn?.(message, meta);
  }

  /**
   * [ADR-0131 D6 regime C] The declared rules the activation ledger
   * (`sys_metadata_activation`, type `sharing_rule`) switches off. No row means
   * the declared default — on. Read as {@link readPositionActive} reads the same
   * ledger: a composition with no ledger object issues no read, and a read that
   * fails switches nothing off for this pass, never a mass revocation. Under
   * `onFailedLedgerRead: 'refuse'` it rejects instead, for a caller whose work
   * rests on the answer: the switch's own reconcile, and a pass confirming the
   * grants it wrote.
   */
  private async readSwitchedOffDeclaredRules(names: readonly string[], onFailedLedgerRead?: FailedLedgerReadAnswer): Promise<Set<string>> {
    const off = new Set<string>();
    const registry = (this.engine as { registry?: { getObject?: (name: string) => unknown } }).registry;
    if (typeof registry?.getObject === 'function' && !registry.getObject(METADATA_ACTIVATION_TABLE)) return off;
    try {
      const rows = await this.engine.find(METADATA_ACTIVATION_TABLE, {
        filter: { metadata_type: SHARING_RULE_ACTIVATION_TYPE },
        fields: ['metadata_type', 'name', 'active'],
        limit: 100000,
        context: SYSTEM_CTX,
      });
      for (const row of (Array.isArray(rows) ? rows : []) as Array<{ name?: unknown; active?: unknown }>) {
        if (row.active === false || row.active === 0) off.add(String(row.name));
      }
    } catch (err: any) {
      if (onFailedLedgerRead === 'refuse') throw new ActivationLedgerUnreadError(SHARING_RULE_ACTIVATION_TYPE, names, err);
      this.logger?.warn?.(
        `[sharing-rule] ${METADATA_ACTIVATION_TABLE} read failed — declared sharing rules treated as ACTIVE for this pass`,
        { error: err?.message },
      );
    }
    return off;
  }

  /**
   * [ADR-0131 D2] Which scopes a caller reads declared rules in: the
   * deployment under `single` (every organization reads the one
   * deployment-wide projection); under a wall, the caller's own organization,
   * or every organization for a system context or a platform operator.
   */
  private declaredScopesFor(context: ExecutionContext): ReadonlyArray<DeclaredRuleScope> {
    const scopes = this.declaredScopes;
    if (scopes === null) return []; // unknown: served nowhere
    if (scopes.includes(DEPLOYMENT_WIDE_SCOPE)) return [DEPLOYMENT_WIDE_SCOPE];
    const orgId = this.callerOrgId(context);
    if (!orgId) return scopes;
    return scopes.includes(orgId) ? [orgId] : [];
  }

  /**
   * [ADR-0131 D6 regime C] The declared rule named `name`, or `null` — whatever
   * scope it is served in, and whether or not the activation ledger has it
   * switched off: a declaration is the application's in every organization, so
   * its name is taken in every one ({@link DeclaredSharingRuleNameConflictError}).
   */
  async declaredRuleNamed(name: string): Promise<DeclaredSharingRule | null> {
    if (!this.declaredSource || !name) return null;
    // [ADR-0150 D3/D4, child E4] Through the resolver: a name two packages
    // declare is refused (409, every holder named) — never answered as the
    // first one listed, and never as free (no row may take it either).
    if (this.declaredSource.lookup) {
      const answer = await this.declaredSource.lookup(name);
      if (answer.status === 'refused') throw new PackageScopedNameRefusedError(answer.refusal);
      return answer.status === 'resolved' ? answer.item : null;
    }
    return (await this.declaredSource.list()).find((r) => r.name === name) ?? null;
  }

  /**
   * [ADR-0126 §6 wall 3] Every declared rule the registry holds at this boot,
   * each with the package that ships it, whatever its activation-ledger row
   * says. `null` when this service reads no declarations at all — a
   * composition with no registry source, which is no answer about any name.
   * The access-upgrade boot report (plugin-security) compares the ledger's
   * `sharing_rule` rows against this list.
   */
  async listDeclaredRules(): Promise<DeclaredSharingRule[] | null> {
    if (!this.declaredSource) return null;
    return this.declaredSource.list();
  }

  /**
   * The objects the per-record rule hooks bind on (`rebindRuleHooks` → `bindRuleHooks`,
   * `rule-hooks.ts`): every object an active `sys_sharing_rule` row names, and
   * every object an active DECLARATION names — whatever scopes it is served in
   * at this moment, and whatever the activation ledger says of it.
   *
   * A declared rule is deployment-wide by nature (ADR-0131 D2); only its
   * SERVING follows the wall, one projection per organization that exists. A
   * hook set derived from the served projections is a snapshot of the
   * organizations at binding time: a kernel that booted with no organization
   * bound nothing on a declared rule's object, and an organization created
   * later ({@link addDeclaredRuleScope}) was served the rule with no hook to
   * evaluate it, until the next boot. So the binding reads the declaration, and
   * the organization is resolved where a record is evaluated
   * ({@link evaluateAllForRecord} lists the projections live, each sweeping
   * inside its own organization). A hook on an object no projection serves yet
   * evaluates no rule and grants nothing.
   */
  async listRuleHookObjects(): Promise<string[]> {
    const objects = new Set<string>();
    for (const rule of await this.listEveryRule({ activeOnly: true }, SYSTEM_CTX)) {
      if (rule.object_name) objects.add(rule.object_name);
    }
    for (const object of await this.listDeclaredRuleObjects()) objects.add(object);
    return [...objects].sort();
  }

  /** The objects an active declared rule names, as the registry has them now. */
  async listDeclaredRuleObjects(): Promise<string[]> {
    const rules = this.declaredSource ? await this.declaredSource.list() : [];
    return [...new Set(rules.filter((rule) => rule.active && rule.object).map((rule) => rule.object))];
  }

  /**
   * Has `object` an active stored rule now, in any organization? One read, asked after a
   * write on an object the rule hooks are not bound on by name (`rule-hooks-other-objects.ts`).
   * Rejects when it cannot be read: that is never "no rule". `transaction`: the handle of an
   * open transaction that is not the engine's own, on whose connection to read.
   */
  async hasStoredRuleOn(object: string, transaction?: unknown): Promise<boolean> {
    const context = transaction === undefined ? SYSTEM_CTX : { ...SYSTEM_CTX, transaction };
    const rows = await this.engine.find('sys_sharing_rule', {
      where: { object_name: object, active: true }, fields: ['id'], limit: 1, context: context as any,
    });
    return rows.length > 0;
  }

  /** Which of `objects` have such a rule, asked in one read. */
  async storedRuleObjectsAmong(objects: readonly string[]): Promise<ReadonlySet<string>> {
    const rows = await this.engine.find('sys_sharing_rule', {
      where: { object_name: { $in: [...objects] }, active: true }, fields: ['id', 'object_name'], context: SYSTEM_CTX as any,
    });
    return new Set(rows.map((row: { object_name?: unknown }) => String(row.object_name)));
  }

  /**
   * [#44353] What the rules of `object` decide its grants by, as the rule hooks
   * tell the engine (`accessReads` of `IObjectQLEngine.registerHook`): each
   * rule's criteria, the column a `field` rule takes its recipients from, and
   * the company a rule that shares within it asks about.
   * `undefined` when a rule depends on more than the record itself: criteria
   * that cannot be read, that reach another record, or that read the date.
   *
   * It may name more than decides today, never less: the rules of every
   * organization are read, and a declared rule counts whether the activation
   * ledger has it switched on or not. Whom a team, unit, position or queue
   * holds is no field of the record: a change there re-evaluates its rules
   * itself.
   */
  async accessReadsOf(object: string): Promise<readonly unknown[] | undefined> {
    const stored = (await this.readEveryRow('sys_sharing_rule', { object_name: object }, RULE_ROW_FIELDS)).map(rowFromRule);
    const declared = (this.declaredSource ? await this.declaredSource.list() : [])
      .filter((rule) => rule.object === object)
      .map((rule) => projectDeclaredRule(rule, DEPLOYMENT_WIDE_SCOPE));
    const reads: unknown[] = [];
    for (const rule of [...stored, ...declared]) {
      if (!rule.active) continue;
      if (rule.criteria === null || typeof rule.criteria !== 'object') return undefined;
      if (!readsTheRecordAlone(rule.criteria) || criteriaReadsADay(rule.criteria)) return undefined;
      reads.push(rule.criteria);
      reads.push(...this.recipientColumnsOf(rule));
    }
    return reads;
  }

  /**
   * [ADR-0131 D6 regime C] Reconcile a declared rule's name-keyed grants with
   * its activation-ledger row, in the request that wrote the row
   * ({@link bindSharingRuleActivationReconcile}) — not at the next boot's
   * {@link sweepOrphanedRuleGrants}.
   *
   * The ledger row is deployment-level (it carries no organization), so the
   * switch covers every scope the declaration is served in. Switched off, it is
   * served nowhere ({@link declaredRules}) and every grant carrying its name is
   * revoked; switched on, each projection's one-rule pass re-derives its grants.
   * An organization's own rules keep their row ids, so no grant of theirs is
   * touched.
   *
   * A ledger that cannot be read back rejects the call, and so the switch: a
   * failed read never stands for "on" here. Inside a transaction the same
   * reconcile runs once more after its commit (`after-commit-repeat.ts`), where
   * a failure can no longer fail the switch and is logged at `error` instead.
   */
  async reconcileDeclaredRuleActivation(name: string): Promise<void> {
    // Inside a transaction the rule stays owed until the repeat has run too.
    await this.followDeclaredRuleSwitch(name, awaitsCommit(this.engine));
    await repeatAfterCommit(this.engine, undefined, name, [], async () => {
      try {
        await this.followDeclaredRuleSwitch(name, false, true);
      } catch (err: any) {
        if (err instanceof RulePassUnconfirmedError) return; // already reported, naming the rule and the remedy
        reportError(
          this.logger,
          `[sharing-rule] declared sharing rule '${name}' was switched, and reconciling its grants after the commit ` +
            'failed, so they may not match the rule until a pass confirms them. Remedy: send the same switch again.',
          { rule: name, error: err?.message },
        );
      }
    });
  }

  /** One reconcile of {@link reconcileDeclaredRuleActivation}. */
  private async followDeclaredRuleSwitch(name: string, staysOwed = false, repeated = false): Promise<void> {
    // Unknown scopes serve nothing and judge nothing — the boot sweep's rule for
    // them (hold every declared grant) applies here too.
    if (this.declaredScopes === null) return;
    const declared = await this.declaredRuleNamed(name);
    if (!declared) return;
    const rule = projectDeclaredRule(declared, DEPLOYMENT_WIDE_SCOPE);
    if (this.unitRules?.covers(rule)) {
      const isServed = async () => (await this.declaredRules(SYSTEM_CTX, { name }, 'refuse')).length > 0;
      // Inside the switch's transaction the pass waits for the repeat after its commit.
      if ((await this.unitRules.followSwitch(rule, isServed, repeated)) === 'off' || staysOwed) return;
    } else if (this.unitRules && staysOwed) {
      // The same for a rule that names people ({@link passFollowsCommit}).
      await this.oweWholePass([name]);
      return;
    }
    // Read before the switch is: a pass begun or called for after that reading
    // may have seen the rule switched on again, and what it recorded stands.
    const holder = await this.rulePasses?.holder(name);
    const served = await this.declaredRules(SYSTEM_CTX, { name }, 'refuse');
    if (served.length === 0) {
      if (holder !== undefined) await this.rulePasses?.release(name, holder);
      await this.turnGate(name, null);
      await this.purgeGrants({ source: 'rule', source_id: name });
      return;
    }
    await this.evaluateKeepingPlace(served, { staysOwed });
  }


  /**
   * The declared rule `name` is `now`, or nothing: no pass of this process writes a grant of it
   * as it was before, once this has settled. For a rule whose rows name a unit it waits for the
   * page being written, by the lock those pages take, and the rule is owed a pass.
   */
  async turnDeclaredRule(name: string, now: DeclaredSharingRule | undefined): Promise<void> {
    const rule = now && projectDeclaredRule(now, DEPLOYMENT_WIDE_SCOPE);
    await this.turnGate(name, rule ? declarationVersion(rule) : null);
    if (rule && this.unitRules?.covers(rule)) await this.unitRules.followSwitch(rule, async () => true);
  }

  /** From here on no pass writes a grant of the declared rule `name` in another version than `version` (`declared-rule-gate.ts`). */
  private async turnGate(name: string, version: string | null): Promise<void> {
    const written = this.declaredGate.turn(name, version);
    // ⛔ Not with a transaction open, which a write under way may be waiting for.
    if (openTransactionKind(this.engine) === 'none') await written();
  }

  /** Is a rule declared as `rule`, a projection read earlier, says? */
  private async declaredAs(rule: SharingRuleRow): Promise<boolean> {
    const version = declarationVersion(rule);
    return ((await this.declaredSource?.list()) ?? []).some((now) => now.name === rule.name
      && declarationVersion(projectDeclaredRule(now, DEPLOYMENT_WIDE_SCOPE)) === version);
  }

  /**
   * The declared rule `was` is served no more as it was: withdraw every grant made in its name,
   * a set at a time, in every organization. The rule it was says whether its rows name a unit,
   * which takes the locks a save of one of its records waits for. `standsAgain` is asked with
   * those held: a rule declared again meanwhile, as it was, keeps its grants.
   */
  async withdrawDeclaredRule(was: DeclaredSharingRule, standsAgain: (now: DeclaredSharingRule) => boolean): Promise<void> {
    const { name } = was;
    const stands = async () => ((await this.declaredSource?.list()) ?? []).some((rule) => rule.name === name && standsAgain(rule));
    const rule = projectDeclaredRule(was, DEPLOYMENT_WIDE_SCOPE);
    if (this.unitRules?.covers(rule)) {
      if ((await this.unitRules.followSwitch(rule, stands)) === 'on') return;
    } else {
      const holder = await this.rulePasses?.holder(name);
      if (await stands()) return;
      if (holder !== undefined) await this.rulePasses?.release(name, holder);
    }
    await deleteInParts(this.engine, 'sys_record_share', { source: 'rule', source_id: name });
  }

  async getRule(idOrName: string, context: ExecutionContext): Promise<SharingRuleRow | null> {
    this.assertCanManageRules(context); // [ADR-0111 D6]
    if (!idOrName) return null;
    const row = await this.findRuleRow(idOrName, context);
    if (row) return row;
    // [ADR-0131 D2] A declared rule: its id is its name. [ADR-0150, child E4]
    // A name two packages declare refuses here, naming both, rather than
    // reading as no rule at all.
    await this.declaredRuleNamed(idOrName);
    return (await this.declaredRules(context, { name: idOrName }))[0] ?? null;
  }

  /**
   * Every rule `idOrName` addresses for this caller: the one row, or the
   * declared rule's projections — one per scope the caller reads, so a system
   * context evaluating a declared rule under a wall reaches every
   * organization's projection of it.
   */
  private async resolveRules(idOrName: string, context: ExecutionContext): Promise<SharingRuleRow[]> {
    if (!idOrName) return [];
    const row = await this.findRuleRow(idOrName, context);
    if (row) return [row];
    await this.declaredRuleNamed(idOrName); // [ADR-0150, child E4] refuses a name two packages declare
    return this.declaredRules(context, { name: idOrName });
  }

  /** The `sys_sharing_rule` row `idOrName` addresses for this caller — by id, then by name. */
  private async findRuleRow(idOrName: string, context: ExecutionContext): Promise<SharingRuleRow | null> {
    // [#7761] The by-id branch carries the SAME tenant scope as the by-name
    // path — it used to be a bare `{id: idOrName}`, resolved under SYSTEM_CTX
    // so nothing downstream re-scoped it. An org-scoped sharing admin holding
    // another organization's opaque `srule_…` id could therefore read that
    // org's rule, `evaluate` it, and — because {@link deleteRule} resolves
    // through here — DELETE it along with every `sys_record_share` grant it
    // had materialised, i.e. silently revoke another tenant's record access.
    // `manage_sharing` is an org-level capability (`scope: 'org'` in the spec's
    // capability registry) and an id is not a tenant boundary: ids leak through
    // logs, exports, support tickets and the evaluate response's `{ruleId}`.
    // Own organization only, like the by-name path — see {@link adminOrgScope}.
    const byId = await this.engine.find('sys_sharing_rule', {
      where: this.adminOrgScope({ id: idOrName }, context),
      limit: 1,
      context: SYSTEM_CTX,
    });
    if (Array.isArray(byId) && byId[0]) return rowFromRule(byId[0]);
    const byName = await this.findRuleRowByName(idOrName, context);
    if (byName) return rowFromRule(byName);
    return null;
  }

  /**
   * Resolve a rule by NAME for an admin read: the caller's own organization's
   * row of that name.
   *
   * [ADR-0131 D1/D8] It used to fall back to the platform-global
   * (`organization_id IS NULL`) row of that name (#7676) — the seeded copy of
   * a declared rule. Declared rules are read from the registry now
   * ({@link getRule} resolves them by name after this lookup misses), and a
   * certified deployment holds no organization-less row, so the fallback is
   * gone: the one row this caller can name is its organization's.
   *
   * No `orgId` (SYSTEM_CTX — boot seeding, hooks, backfills) keeps the
   * unfiltered by-name lookup it has always had.
   *
   * [#8158] Third site of the same `if (!orgId)` shape, and takes the CONTEXT
   * for the same reason {@link adminOrgScope} does: an authenticated caller
   * with no organization used to resolve ANY tenant's rule by name here — the
   * door a fix confined to `adminOrgScope` would have left open, since
   * {@link getRule} falls through to this lookup whenever the by-id query
   * misses (which is exactly what a by-NAME request does).
   */
  private async findRuleRowByName(name: string, context: ExecutionContext): Promise<any | null> {
    const orgId = this.callerOrgId(context);
    const first = async (where: Record<string, unknown>): Promise<any | null> => {
      const rows = await this.engine.find('sys_sharing_rule', { where, limit: 1, context: SYSTEM_CTX });
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    };
    if (!orgId) return first({ name }); // system context / platform operator — asserted upstream
    return first({ name, organization_id: orgId });
  }

  async deleteRule(idOrName: string, context: ExecutionContext): Promise<void> {
    this.assertCanManageRules(context); // [ADR-0111 D6]
    if (!idOrName) return;
    const row = await this.findRuleRow(idOrName, context);
    if (!row) {
      // [ADR-0131 D2] A declared rule is code: there is no row to delete, and
      // its grants follow the declaration. 403, never a silent no-op that
      // reads as success while the rule keeps granting.
      // [ADR-0131 D6 regime C] Switched off or not: its name is the declaration's.
      if (await this.declaredRuleNamed(idOrName)) {
        throw new Error(
          `PERMISSION_DENIED: sharing rule '${idOrName}' is declared in the application's code, not stored — ` +
            'it is changed or removed in that declaration, and its grants follow it. To stop it granting here, ' +
            'switch it off through the activation ledger.',
        );
      }
      return;
    }
    // Drop materialised grants first so we don't orphan them.
    //
    // [#4434] This used to be a predicate-shaped `engine.delete` on
    // `sys_record_share` (`where: { source, source_id }`) with neither a
    // scalar id nor `multi: true` — the one shape the engine's dispatch
    // refuses, so EVERY `DELETE /sharing/rules/:idOrName` threw
    // 'Delete requires an ID or options.multi=true' and answered 500 before
    // it ever reached the rule row. Both address forms died on it, which left
    // an over-granting rule unrecoverable from the API surface once #4433 had
    // also closed the deactivation path.
    //
    // The fix routes through {@link purgeGrants} rather than adding
    // `multi: true` to the bulk call: it is the same revoke path every other
    // withdrawal already uses (`evaluateRule` on an inactive rule,
    // `revokeRuleGrants` after a data-API delete), so a rule's grants are
    // retired exactly one way — through `SharingService.revoke`, one row at a
    // time by scalar id — instead of two divergent ones. Adding `multi` here
    // would have fixed the 500 while keeping delete as the only withdrawal
    // that bypasses the sharing service (AGENTS.md PD #5).
    //
    // [ADR-0170 D5] A rule whose rows name a unit is deleted first: its row orders
    // the passes, and the delete takes the grants with it in one statement.
    const unitRows = this.unitRules?.covers(row) === true;
    if (!unitRows) await this.purgeGrants(ruleGrantScope(row));
    await this.engine.delete('sys_sharing_rule', {
      where: { id: row.id },
      context: SYSTEM_CTX,
    } as any);
  }

  async evaluateRule(
    idOrName: string,
    context: ExecutionContext,
    options: RulePassOptions = {},
  ): Promise<SharingRuleReconcilePassResult> {
    this.assertCanManageRules(context); // [ADR-0111 D6]
    const rules = await this.resolveRules(idOrName, context);
    if (rules.length === 0) throw new Error('RULE_NOT_FOUND');
    // A caller who reads one organization reaches a declared rule there only:
    // a pass of that part, which says nothing about where the whole one stands.
    const whole = !isDeclaredSharingRule(rules[0])
      || rules.length === (await this.declaredRules(SYSTEM_CTX, { name: rules[0].name })).length;
    if (!whole && this.unitRules?.covers(rules[0])) return this.unitRules.evaluate(rules, { within: true });
    return whole ? this.evaluateKeepingPlace(rules, options) : this.evaluateRules(rules, options.onFailedLedgerRead, undefined, true);
  }

  /**
   * One rule's whole pass, `rules` being every projection of it, with its place
   * kept. A switched-off rule is owed none: its place goes before its grants do.
   */
  private async evaluateKeepingPlace(rules: SharingRuleRow[], options: RulePassOptions = {}): Promise<SharingRuleReconcilePassResult> {
    if (this.unitRules?.covers(rules[0])) return this.unitRules.evaluate(rules, options);
    if (!rules[0].active) {
      await this.releaseSwitchedOff(rules[0]);
      return this.withoutUnitRows(rules[0], await this.evaluateRules(rules, options.onFailedLedgerRead));
    }
    const pass = await this.beginRulePass(rules[0], options.onResumed);
    const result = await this.withoutUnitRows(rules[0], await this.evaluateRules(rules, options.onFailedLedgerRead, pass));
    if (!options.staysOwed) await this.finishRulePass(pass);
    return result;
  }

  /**
   * `result` of the whole pass of `rule`, one for people, once the rows it still holds that
   * name a unit are gone too. One of a declared rule is judged between starts by the upkeep
   * (`unit-row-upgrade.ts`): another server may declare the rule for a unit.
   */
  private async withoutUnitRows(rule: SharingRuleRow, result: SharingRuleReconcilePassResult): Promise<SharingRuleReconcilePassResult> {
    if (!this.unitRules || isDeclaredSharingRule(rule)) return result;
    const held = await this.engine.find('sys_record_share', {
      where: { ...ruleGrantScope(rule), recipient_type: { $in: [...UNIT_WORDS] } }, fields: ['id'], limit: 1, context: SYSTEM_CTX,
    });
    if (!Array.isArray(held) || held.length === 0) return result;
    return { ...result, grantsRevoked: result.grantsRevoked + await this.withdrawUnservedUnitRows(rule.id) };
  }

  /**
   * `rule`, read as switched off, is owed no pass, if it still is by a reading
   * made after its row's: a pass begun or called for since then keeps the row.
   */
  private async releaseSwitchedOff(rule: SharingRuleRow): Promise<void> {
    const holder = await this.rulePasses?.holder(rule.id);
    if (holder === undefined) return;
    const now = await this.ruleNow(rule).catch(() => undefined);
    if (now?.active === false) await this.rulePasses?.release(rule.id, holder);
  }

  /**
   * `pass` has settled its records; it is over once the runs that confirm its
   * grants are (`rule-pass-second-reading.ts`). With a unit of work open those
   * wait for its commit, and so does this, asked for after them: a process that
   * stops in between leaves the rule owed. One that could not confirm them left
   * it owed too ({@link RulePass.unconfirmed}).
   */
  private async finishRulePass(pass: RulePass | undefined, stillOwed = false): Promise<void> {
    if (!pass) return;
    const finish = (): Promise<void> => pass.finish(stillOwed);
    const { engine } = this;
    if (typeof engine.runAwaitedAfterOpenUnitsCommit === 'function') await engine.runAwaitedAfterOpenUnitsCommit(finish);
    else await finish();
  }

  /** Begin a whole pass of `rule`; with `onResumed`, from the place a stopped one reached. */
  private async beginRulePass(rule: SharingRuleRow, onResumed?: () => void): Promise<RulePass | undefined> {
    const pass = await this.rulePasses?.begin(rule.id, await this.passVersionWithQueue(rule), { resume: onResumed !== undefined });
    if (pass?.after !== undefined) onResumed?.();
    return pass;
  }

  /**
   * {@link rulePassVersion}, and for a declared rule that shares with a queue the members a
   * package declares it with, or that none does: no write resets the place when those change
   * (`rule-pass-progress.ts`), and the records before it were settled for the members of then.
   */
  private async passVersionWithQueue(rule: SharingRuleRow): Promise<string> {
    const version = rulePassVersion(rule);
    if (!this.rulePasses || rule.recipient_type !== 'queue' || !isDeclaredSharingRule(rule)) return version;
    const declared = (await this.declaredSource?.list())?.find((each) => each.name === rule.name);
    return declared ? canonicalHash({ version, members: this.recipientQueueMembers(declared) }) : version;
  }

  /** One pass over `rules`: one rule, or a declared rule's projections, `within` when those are not all it has. */
  private async evaluateRules(
    rules: SharingRuleRow[],
    onFailedLedgerRead?: FailedLedgerReadAnswer,
    kept?: RulePass,
    within = false,
  ): Promise<SharingRuleReconcilePassResult> {
    if (rules.length === 1) return this.evaluateResolvedRule(rules[0], onFailedLedgerRead, kept, within);
    // [ADR-0131 D2] A declared rule under a wall, reported as the one rule it
    // is: one pass across every organization ({@link reconcileAcrossOrganizations}),
    // or, where that pass does not apply, one pass per organization's projection.
    // Its `expandedUsers` is summed per page (`declared-rule-reconcile.ts`),
    // an upper bound on the distinct users, as the per-projection sum below
    // has always been across organizations.
    const across = await this.reconcileAcrossOrganizations(rules, undefined, 'both', onFailedLedgerRead, kept, within);
    if (across) {
      const { changedDuringPass: _changed, ...pass } = across;
      return pass;
    }
    const total: SharingRuleReconcilePassResult = {
      ruleId: rules[0].id, matchedRecords: 0, expandedUsers: 0,
      grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0,
    };
    for (const rule of rules) {
      const pass = await this.evaluateResolvedRule(rule, onFailedLedgerRead, withoutPlace(kept), within);
      total.matchedRecords += pass.matchedRecords;
      total.expandedUsers += pass.expandedUsers;
      total.grantsCreated += pass.grantsCreated;
      total.grantsUpdated += pass.grantsUpdated;
      total.grantsRevoked += pass.grantsRevoked;
      total.grantsRefused += pass.grantsRefused;
      if (pass.note) total.note = pass.note;
    }
    return total;
  }

  /**
   * The rule `rule` stands for now, read afresh, for a pass confirming the
   * grants it wrote (`rule-pass-second-reading.ts`): a stored rule's row by its
   * id, a declared rule's projection in the same scope. A rule that is gone,
   * switched off, or no longer served there answers as itself switched off:
   * it gives nothing, so the pass withdraws what it holds.
   *
   * A read that fails rejects, never answers: the activation ledger's and the
   * organizations' (unknown scopes) included.
   */
  private async ruleNow(rule: SharingRuleRow): Promise<SharingRuleRow> {
    const gone: SharingRuleRow = { ...rule, active: false };
    if (!isDeclaredSharingRule(rule)) {
      const rows = await this.engine.find('sys_sharing_rule', { where: { id: rule.id }, limit: 1, context: SYSTEM_CTX });
      if (!Array.isArray(rows)) throw new Error('the sharing rule could not be read');
      return rows[0] ? rowFromRule(rows[0]) : gone;
    }
    return (await this.projectionsNow([rule]))[0] ?? gone;
  }

  /** {@link ruleNow} for the projections of ONE declared rule: those still served, read once for all of them. */
  private async projectionsNow(projections: readonly SharingRuleRow[]): Promise<SharingRuleRow[]> {
    if (this.declaredScopes === null) {
      throw new Error('the organizations could not be enumerated, so where the declared rule is served is unknown');
    }
    const scopeOf = (rule: SharingRuleRow) => (isDeploymentWideSharingRule(rule) ? DEPLOYMENT_WIDE_SCOPE : rule.organization_id);
    const asked = new Set(projections.map(scopeOf));
    const served = await this.declaredRules(SYSTEM_CTX, { name: projections[0].name }, 'refuse');
    return served.filter((rule) => asked.has(scopeOf(rule)));
  }

  /**
   * A declared rule's projections reconciled in ONE pass across every
   * organization (`declared-rule-reconcile.ts`): queries that grow with pages
   * of rows, never with organizations, and one organization's failure kept
   * inside it. `null` when that pass does not apply, and the caller runs one
   * pass per projection.
   *
   * [ADR-0053 D-D1 items 11-18] A criteria that names a day runs the same pass
   * once per organization, read inside that organization: a day is the day of
   * the record's own organization, and one read has one zone. The write hooks
   * judge a record the same way, so a save and a pass agree. One organization's
   * failure still stays in it: the rest run, then the first error is rethrown.
   *
   * What it wrote it confirms (`rule-pass-second-reading.ts`): the second run
   * is both halves whichever half was asked for, the last one the revoke half,
   * and an organization the rule is no longer served in has its grants of the
   * rule withdrawn. ⛔ Only the first run has a place: the runs that confirm it
   * read every record, and leave the place where the first run put it.
   */
  private reconcileAcrossOrganizations(
    projections: SharingRuleRow[],
    shouldStop?: () => boolean,
    half: DeclaredRuleReconcileHalf = 'both',
    onFailedLedgerRead?: FailedLedgerReadAnswer,
    kept?: RulePass,
    within = false,
  ): Promise<DeclaredRulePassResult | null> {
    const seams = {
      ...this.passSeams(projections[0], kept),
      nothing: () => ({ ...noCounts(projections[0]), changedDuringPass: 0 }),
      standsFor: async () => standsFor(await this.projectionsNow(projections)),
    };
    return runRulePass<DeclaredRulePassResult>(seams, projections[0], async (run) => {
      if (run.first) run.as = standsFor(projections);
      if (run.first) return this.acrossOrganizations(projections, shouldStop, half, onFailedLedgerRead, run, kept);
      const served = await this.projectionsNow(projections);
      run.as = standsFor(served);
      const over = await this.startOverForUnit(served, within);
      if (over) return { ...over, changedDuringPass: 0 };
      const servedIn = new Set(served.map((rule) => rule.organization_id));
      const gone = projections
        .filter((rule) => !servedIn.has(rule.organization_id))
        .map((rule) => ({ ...rule, active: false }));
      const passes = [
        served.length > 0
          ? await this.acrossOrganizations(served, shouldStop, run.withdrawOnly ? 'revoke' : 'both', 'refuse', run)
          : null,
        gone.length > 0 ? await this.acrossOrganizations(gone, shouldStop, 'revoke', 'refuse', run) : null,
      ].filter((pass): pass is DeclaredRulePassResult => pass !== null);
      return passes.length > 0 ? passes.reduce(addPass) : null;
    }, (error) => error instanceof DeclaredRuleReconcileStopped);
  }

  /**
   * What {@link runRulePass} is given for `rule`. A pass that could not confirm
   * its grants leaves the rule owed a whole one: `kept` stays unfinished, and a
   * pass of a part of the rule, which has no row of its own, says so.
   */
  private passSeams(rule: SharingRuleRow, kept: RulePass | undefined) {
    return {
      engine: this.engine,
      logger: this.logger,
      unconfirmed: async () => (kept ? kept.unconfirmed() : this.oweWholePass([rule.id])),
      nothing: () => noCounts(rule),
      standsFor: async () => standsFor([await this.ruleNow(rule)]),
      mayTryAgain: (error: unknown, tried: number) => mayTryAgain(this.engine, error, tried),
    };
  }

  /**
   * The same for a pass over one record or one user of `rule`, which keeps no place. One that
   * could not confirm its grants leaves the rule owed a whole pass when the rule shares with a
   * business unit by the last reading, or could not be read: that pass withdraws every row
   * that names a person. `repeated`: the write that asked for it asks again after its commit,
   * once for all its rows, also of a rule that has changed since.
   */
  private partSeams(rule: SharingRuleRow, turned: TurnedRule, repeated: boolean) {
    return {
      ...this.passSeams(rule, undefined),
      repeated,
      standsFor: async () => standsFor([await this.turnedNow(rule, turned)]),
      unconfirmed: async () => { if (!turned.now || this.storesUnitRows(turned.now)) await this.oweWholePass([rule.id]); },
    };
  }

  /** {@link ruleNow}, kept in `turned`. ⛔ A reading that fails leaves none there, not the one before it. */
  private async turnedNow(rule: SharingRuleRow, turned: TurnedRule): Promise<SharingRuleRow> {
    turned.now = undefined;
    return (turned.now = await this.ruleNow(rule));
  }

  /** One run of {@link reconcileAcrossOrganizations}. */
  private async acrossOrganizations(
    projections: SharingRuleRow[],
    shouldStop: (() => boolean) | undefined,
    half: DeclaredRuleReconcileHalf,
    onFailedLedgerRead: FailedLedgerReadAnswer | undefined,
    run: RulePassRun,
    place?: RulePassPlace,
  ): Promise<DeclaredRulePassResult | null> {
    if (projections.length > 1 && criteriaReadsADay(projections[0].criteria)) {
      return this.reconcileEachOrganization(projections, shouldStop, half, onFailedLedgerRead, run);
    }
    const context = (criteriaReadsADay(projections[0].criteria) && this.criteriaContext(projections[0])) || SYSTEM_CTX;
    const count = this.keysetCount(context);
    // The pass logs what a read failed with, so a read of the records fails with a text that can be logged.
    const read = async <T>(object: string, answer: () => Promise<T>): Promise<T> => {
      try {
        return await answer();
      } catch (err) {
        throw object === projections[0].object_name ? withoutComparedValues(projections[0], err) : err;
      }
    };
    const pass = await reconcileDeclaredRuleAcrossOrganizations({
      find: (object, options) => read(object, () => this.engine.find(object, { ...options, context })),
      count: count && ((object, options) => read(object, () => count(object, options))),
      getSchema: this.schemaReader(),
      grantFilter: this.personRowsOnly(),
      isInert: (rule) => this.isInertMatchAll(rule),
      recipientsOnRow: (rule, row) => this.recipientsNamedOnRecord(rule, row),
      expandRecipient: (rule) => this.expandRecipient(rule, { onFailedLedgerRead }),
      ...(sharesWithinRecordCompany(projections[0]) ? {
        byCompany: {
          fields: this.recipientColumnsOf(projections[0]),
          read: async (rule: SharingRuleRow) => (await this.recipientsByCompany(rule, { onFailedLedgerRead })).ofRow,
        },
      } : {}),
      grant: (rule, recordId, recipientId) => this.grantOrAbsorbOrganizationRefusal(rule, recordId, recipientId, run),
      lower: (grantIds, level) => this.lowerGrants(grantIds, level),
      revoke: async (grantId) => { await this.sharing.revoke(grantId, SYSTEM_CTX); },
      warn: (message, meta) => {
        const line = () => this.logger?.warn?.(message, meta);
        if (run.first) line();
        else run.held.push(line);
      },
      reportCriteriaRefused: (rule, err) => this.reportCriteriaRefusedOnce(rule, (err ?? {}) as { code?: unknown; message?: unknown }),
      shouldStop: () => shouldStop?.() === true || this.stopRequested?.() === true,
      place: placeFor(projections[0], place),
      pageSize: this.keysetPageSize,
    }, projections, { half });
    if (!pass) return null;
    const { skipped, changedDuringPass, ...counts } = pass;
    return {
      ...this.withInternalHalfNote(projections[0], { ruleId: projections[0].id, ...counts }, skipped, run),
      changedDuringPass,
    };
  }

  /** The engine's description of an object, where the engine gives one. */
  private schemaReader(): ((object: string) => unknown) | undefined {
    return typeof this.engine.getSchema === 'function' ? (object) => this.engine.getSchema!(object) : undefined;
  }

  /** {@link reconcileAcrossOrganizations}, one organization at a time, its counts summed. */
  private async reconcileEachOrganization(
    projections: SharingRuleRow[],
    shouldStop: (() => boolean) | undefined,
    half: DeclaredRuleReconcileHalf,
    onFailedLedgerRead: FailedLedgerReadAnswer | undefined,
    run: RulePassRun,
  ): Promise<DeclaredRulePassResult | null> {
    let total: DeclaredRulePassResult | null = null;
    let failure: { error: unknown } | undefined;
    for (const projection of projections) {
      let pass: DeclaredRulePassResult | null;
      try {
        pass = await this.acrossOrganizations([projection], shouldStop, half, onFailedLedgerRead, run);
      } catch (error) {
        if (error instanceof DeclaredRuleReconcileStopped) throw error;
        failure ??= { error };
        continue;
      }
      // Whether the pass applies is a fact of the rule's object, so the first answer is every answer.
      if (!pass) return null;
      total = total ? addPass(total, pass) : pass;
    }
    if (failure) throw failure.error;
    return total;
  }

  /**
   * The declared-rule backfill's pass for the declared rule `name`
   * (`declared-rule-backfill.ts`): one half of it (`half`), across every
   * organization it is served in, page by page (`declared-rule-reconcile.ts`).
   * `organization` narrows it to that organization's projection, or, when
   * the rule is served deployment-wide, to the one projection that serves it.
   *
   * Where the paged pass does not apply (a deployment-wide projection, an
   * object with no tenant column), the whole per-projection pass runs with the
   * revoke half, which the backfill runs before the server listens, and the
   * grant half has nothing left to do. Its criteria read reads every page or
   * fails the pass, never reads as "matches nothing".
   *
   * `null` when it is served nowhere — no organization yet, scopes unknown,
   * switched off, or answered by a row of its name everywhere — so the caller
   * records nothing. `shouldStop` ends the pass early with an error. A rule
   * that stopped or changed under its pass counts as one change more.
   *
   * A pass that writes grants in every organization keeps its place
   * (`rule-pass-progress.ts`), and `resume` goes on from the one a stopped pass
   * left; the records that changed under that part count with this one's.
   */
  async reconcileDeclaredRule(
    name: string,
    options: { half?: DeclaredRuleReconcileHalf; organization?: string; shouldStop?: () => boolean; resume?: boolean } = {},
  ): Promise<DeclaredRulePassResult | null> {
    if (this.declaredScopes === null) return null;
    let projections = await this.declaredRules(SYSTEM_CTX, { name });
    if (options.organization !== undefined) {
      // The organization's own projection; under a deployment-wide posture
      // there is none, and the one deployment-wide projection serves it.
      const inOrganization = projections.filter((p) => p.organization_id === options.organization);
      projections = inOrganization.length > 0 ? inOrganization : projections.filter(isDeploymentWideSharingRule);
    }
    if (projections.length === 0) return null;
    const half = options.half ?? 'both';
    if (this.unitRules?.covers(projections[0])) {
      const within = options.organization !== undefined && !isDeploymentWideSharingRule(projections[0]);
      const pass = await this.unitRules.reconcileDeclared(projections, { ...options, half, within });
      // The change may have come after the last page, which then saw none.
      return (await this.declaredAs(projections[0])) ? pass : { ...pass, changedDuringPass: pass.changedDuringPass + 1 };
    }
    const total: DeclaredRulePassResult = {
      ruleId: projections[0].id, matchedRecords: 0, expandedUsers: 0,
      grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0, changedDuringPass: 0,
    };
    const across = tenantColumnAcross(this.schemaReader(), projections) !== null;
    if (!across && half === 'grant') return total;
    // The half that revokes writes no grant, so it says nothing of where the
    // whole pass stands; nor does a pass of one organization.
    const place = options.organization !== undefined || (across && half === 'revoke')
      ? undefined
      : await this.beginRulePass(projections[0], options.resume ? () => {} : undefined);
    if (across) {
      const pass = await this.reconcileAcrossOrganizations(projections, options.shouldStop, half, undefined, place, options.organization !== undefined);
      if (!pass) return total;
      pass.changedDuringPass += (place?.recordsChangedBefore ?? 0) + (await this.declaredAs(projections[0]) ? 0 : 1);
      await this.finishRulePass(place, pass.changedDuringPass > 0);
      return pass;
    }
    for (const projection of projections) {
      if (options.shouldStop?.()) throw new DeclaredRuleReconcileStopped();
      const pass = await this.evaluateResolvedRule(
        projection, undefined, projections.length === 1 ? place : withoutPlace(place), options.organization !== undefined,
      );
      total.matchedRecords += pass.matchedRecords;
      total.expandedUsers += pass.expandedUsers;
      total.grantsCreated += pass.grantsCreated;
      total.grantsUpdated += pass.grantsUpdated;
      total.grantsRevoked += pass.grantsRevoked;
      total.grantsRefused += pass.grantsRefused;
      if (pass.note) total.note = pass.note;
    }
    if (!(await this.declaredAs(projections[0]))) total.changedDuringPass += 1;
    await this.finishRulePass(place, total.changedDuringPass > 0);
    return total;
  }

  /**
   * One rule's whole pass, the rule already resolved. What it wrote it
   * confirms (`rule-pass-second-reading.ts`). ⛔ Only the first run has a
   * place, as in {@link reconcileAcrossOrganizations}. A pass the shutdown ends
   * confirms nothing here: its rule is owed one, and the next boot's pass does.
   */
  private async evaluateResolvedRule(
    rule: SharingRuleRow,
    onFailedLedgerRead?: FailedLedgerReadAnswer,
    kept?: RulePass,
    within = false,
  ): Promise<SharingRuleReconcilePassResult> {
    const pass = await runRulePass(this.passSeams(rule, kept), rule, async (run) => {
      const now = run.first ? rule : await this.ruleNow(rule);
      run.as = standsFor([now]);
      if (run.first) return this.evaluateWholeRule(rule, run, onFailedLedgerRead, kept);
      return await this.startOverForUnit([now], within) ?? this.evaluateWholeRule(now, run, 'refuse');
    }, (error) => error instanceof DeclaredRuleReconcileStopped);
    return pass!;
  }

  /**
   * The whole pass of a rule that has come to share with a business unit, for a later run of a
   * pass that writes rows naming people: it starts over with the writer of such a rule, which
   * also withdraws every row that names a person (`unit-rule-pass.ts`). `null` for every other rule.
   * `within`: the pass is one of the organizations of `served` alone, so it judges and counts
   * no other's rows, and whoever changed the rule has asked for the pass of them all.
   */
  private async startOverForUnit(served: readonly SharingRuleRow[], within: boolean): Promise<SharingRuleReconcilePassResult | null> {
    const now = served[0];
    if (!now || !this.unitRules?.covers(now)) return null;
    if (within && isDeclaredSharingRule(now) && !isDeploymentWideSharingRule(now)) {
      const pass = await this.unitRules.evaluate(served, { within });
      // A pass so limited leaves the rows that name people, and the runs before this one wrote some.
      for (const rule of served) pass.grantsRevoked += await this.purgeGrants(this.personGrantScope(rule));
      return pass;
    }
    // ⛔ Every projection of a declared rule: that pass withdraws what the ones it is given do not give.
    const rules = isDeclaredSharingRule(now) ? await this.declaredRules(SYSTEM_CTX, { name: now.name }, 'refuse') : [now];
    // It moved on once more while they were read.
    if (!this.unitRules.covers(rules[0])) throw new DeclaredRuleOvertaken(now.name);
    return this.unitRules.evaluate(rules);
  }

  /** One run of {@link evaluateResolvedRule}. */
  private async evaluateWholeRule(
    rule: SharingRuleRow,
    run: RulePassRun,
    onFailedLedgerRead?: FailedLedgerReadAnswer,
    place?: RulePassPlace,
  ): Promise<SharingRuleReconcilePassResult> {
    if (!rule.active) {
      // Inactive — purge any leftover grants and report revoke count.
      const revoked = await this.purgeGrants(this.personGrantScope(rule));
      // [#14754] An inactive rule attempts no grant, so it can refuse none.
      return { ruleId: rule.id, matchedRecords: 0, expandedUsers: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: revoked, grantsRefused: 0 };
    }
    // [#15072] One whole-rule pass whatever the recipient kind, in pages of a
    // bounded size (`rule-page-reconcile.ts`). This is the primitive behind
    // the background re-grant (`rule-hooks.ts` `revokeThenQueueRegrant` →
    // `evaluateAllRulesForObject`), the `kernel:bootstrapped` backfill and the
    // REST evaluate endpoint — so a `field` rule is either right here or wrong
    // after every unbounded bulk write and every restart.
    return this.reconcile(rule, run, onFailedLedgerRead, place);
  }

  /** An active rule's whole pass: grant what it wants, revoke the remainder (`rule-page-reconcile.ts`). */
  private async reconcile(
    rule: SharingRuleRow,
    run: RulePassRun,
    onFailedLedgerRead?: FailedLedgerReadAnswer,
    place?: RulePassPlace,
  ): Promise<SharingRuleReconcilePassResult> {
    const context = this.isInertMatchAll(rule) ? null : this.sweepContextOrReport(rule);
    const shouldStop = this.stopRequested;
    const { skipped, ...counts } = await reconcileRuleInPages({
      grants: { ...this.systemReadPort(), shouldStop },
      records: context && { ...this.readPortIn(context), shouldStop },
      grantScope: this.personGrantScope(rule),
      desiredGrants: () => this.desiredGrantsForRule(rule, { onFailedLedgerRead }),
      grant: (recordId, recipientId) => this.grantOrAbsorbOrganizationRefusal(rule, recordId, recipientId, run),
      lower: (grantIds) => this.lowerGrants(grantIds, rule.access_level),
      revoke: async (grantId) => { await this.sharing.revoke(grantId, SYSTEM_CTX); },
      criteriaRefused: (err, fields) => this.criteriaReadRefused(rule, err, fields),
      place: placeFor(rule, place),
    }, rule, { withdrawOnly: run.withdrawOnly });
    return this.withInternalHalfNote(rule, { ruleId: rule.id, ...counts }, skipped, run);
  }

  /**
   * Revoke every grant this rule materialised, without needing the rule row to
   * still exist. `evaluateRule` throws `RULE_NOT_FOUND` once the row is gone,
   * so a rule DELETED through the plain data API (which is what the Setup UI's
   * delete action issues — it never reaches {@link deleteRule}) would otherwise
   * leave its grants behind forever (objectstack#3821).
   */
  async revokeRuleGrants(ruleId: string): Promise<number> {
    return this.purgeGrants({ source: 'rule', source_id: ruleId });
  }

  /**
   * [#4433] Revoke every `source: 'rule'` grant whose `source_id` no longer
   * resolves to a rule row at all, and report how many went.
   *
   * Reconciling the rules themselves — which the boot backfill now does for
   * inactive rules too — can only reach grants some surviving rule still
   * claims. A grant whose rule row is GONE is unreachable that way: there is
   * nothing left to iterate. Those orphans are exactly the rows #4433 found
   * still answering after a restart, and they arise from every path that
   * removes a rule without going through {@link deleteRule} — a data-API
   * delete while the reconcile hook was unbound, a row dropped by a migration
   * or by hand, a crash between the two writes in `deleteRule`. Sweeping at
   * boot is what makes "the rule is gone" and "its access is gone" the same
   * statement no matter which path removed it.
   *
   * Reads the rule ids first, every one, in keyset pages ({@link keysetPages}):
   * a rule list cut short holds live rules out of the live set, and their
   * grants would be revoked as orphans. The grants are then judged by the rules
   * they name, not one by one, and only the orphans are read
   * (`orphaned-rule-grants.ts`): the start waits for this sweep, so it must
   * not read the whole grant table row by row.
   *
   * [#39851] All or nothing: the orphans are collected in full and revoked only
   * once the last read is in, so a read that fails rejects the sweep before any
   * revocation and every grant stays for the next boot to judge (rulings
   * 7454950364 and 7457114750: a failed read keeps grants). Only the orphans are
   * held in memory. Each is revoked on its own, through {@link SharingService},
   * so a rule that left very many grants is as slow to revoke as it is to
   * delete; the start waits for that, because until then they keep answering.
   */
  async sweepOrphanedRuleGrants(): Promise<number> {
    const port = this.systemReadPort();
    const live = new Set<string>();
    const readStored = async (): Promise<void> => {
      for await (const page of keysetPages(port, 'sys_sharing_rule', {}, ['id'])) {
        for (const r of page) live.add(String(r.id));
      }
    };
    // Both before the grants are read: a rule made in between is live, not an orphan's.
    const [declared] = await Promise.all([this.declaredRules(SYSTEM_CTX, {}), readStored()]);
    // [ADR-0131 D2] A declared rule's grants carry its NAME, and they are live
    // exactly where it is served: deployment-wide (every organization's
    // records — {@link DeploymentWideSharingRule}) under `single`, its
    // organization's own grants under a wall. A declaration removed from the
    // code, or answered in an organization by a row of its name, leaves grants
    // no projection claims — swept here.
    const liveDeclared = new Map<string, Set<string>>();
    for (const rule of declared) {
      if (isDeploymentWideSharingRule(rule)) live.add(rule.id);
      else liveDeclared.set(rule.id, (liveDeclared.get(rule.id) ?? new Set<string>()).add(String(rule.organization_id)));
    }
    // Unknown scopes: where a declared rule is served is not known, so none of
    // its name-keyed grants can be judged orphaned — every declared name is
    // held live. A grant revoked on a failed read is lost access; one held back
    // is re-judged by the next boot that reads the organizations.
    if (this.declaredScopes === null && this.declaredSource) {
      const declaredNames = (await this.declaredSource.list()).map((r) => r.name);
      for (const name of declaredNames) live.add(name);
      if (declaredNames.length > 0 && !this.unknownScopesSweepWarned) {
        this.unknownScopesSweepWarned = true;
        this.logger?.warn?.(
          '[sharing-rule] the organizations could not be enumerated, so no declared sharing rule is served and ' +
            'none of their grants is revoked by the orphaned-grant sweep; the standing grants keep answering. ' +
            'Remedy: restore read access to sys_organization and restart.',
          { declaredRules: declaredNames.length },
        );
      }
    }

    // [ADR-0150 D3, child E4; #31677 Q1 ruling A] A declared name two packages
    // hold is refused and served to nobody, so its standing grants must not
    // keep answering: they are revoked here like any grant no served rule
    // claims. They are revoked as a REFUSAL, though, not as an orphan — the
    // rule still exists, twice — so the sweep says which name, which packages,
    // and that the grants come back once the rule is addressed by package.
    const refusedNames = new Map<string, PackageScopedRefusal>();
    for (const refusal of (await this.declaredSource?.refused?.()) ?? []) refusedNames.set(refusal.name, refusal);

    const { engine } = this;
    const orphans = await findOrphanedRuleGrants({
      ...port,
      ...(typeof engine.aggregate === 'function'
        ? { aggregate: (query) => engine.aggregate!('sys_record_share', query, { context: SYSTEM_CTX }) }
        : {}),
      groupedReadFailed: (error) => this.logger?.warn?.(
        '[sharing-rule] the database did not answer which sharing rules the stored grants name, so the ' +
          'orphaned-grant sweep reads every rule grant instead; on a large sys_record_share the start takes ' +
          'longer. Remedy: if the database cancelled the query at its statement timeout, raise that timeout.',
        { error: error instanceof Error ? error.message : String(error) },
      ),
    }, { everywhere: live, inOrganizations: liveDeclared });
    let revoked = 0;
    let revokedRefused = 0;
    for (const { id, sourceId } of orphans) {
      await this.sharing.revoke(id, SYSTEM_CTX);
      revoked += 1;
      const refusal = sourceId === null ? undefined : refusedNames.get(sourceId);
      if (refusal) {
        this.reportSweptRefusal(refusal);
        revokedRefused += 1;
      }
    }
    const orphaned = revoked - revokedRefused;
    if (orphaned > 0) {
      this.logger?.warn?.(
        '[sharing-rule] revoked rule grants whose rule row no longer exists',
        { grants: orphaned },
      );
    }
    return revoked;
  }

  /**
   * [ADR-0150, child E4] The orphaned-grant sweep revoked a grant of a declared
   * rule name the resolver refuses: warned once per name, naming every
   * candidate, as a refusal — never as a vanished rule.
   */
  private reportSweptRefusal(refusal: PackageScopedRefusal): void {
    if (this.sweptRefusalsReported.has(refusal.name)) return;
    this.sweptRefusalsReported.add(refusal.name);
    this.logger?.warn?.(
      `[sharing-rule] ${refusal.message} The rule is served to nobody, so the orphaned-grant sweep revoked ` +
        "its standing grants; they come back once the rule is addressed by package.",
      {
        name: refusal.name,
        reason: refusal.reason,
        candidates: refusal.candidates.map((c) => (c.kind === 'package' ? c.packageId : 'environment')),
      },
    );
  }

  /**
   * Reconcile every rule on `object` against ONE record — the per-record pass
   * the afterInsert/afterUpdate hooks run.
   *
   * [#4433] Deliberately lists ALL rules, not just active ones. Filtering to
   * `activeOnly` here meant a deactivated rule was simply absent from the
   * loop, so the grants it had already materialised were never even looked
   * at: touching the record — the very event that created the grant — walked
   * straight past it. An inactive rule is not "no rule", it is a rule whose
   * desired grant set is EMPTY, and only by reconciling it can the stale rows
   * be revoked. `match: false` for an inactive rule sends `reconcileForRecord`
   * down its existing revoke-the-remainder branch, so nothing new is needed to
   * withdraw them.
   *
   * Each rule's pass confirms what it wrote on the record
   * (`rule-pass-second-reading.ts`). `options.owed` gathers what the rules
   * owe on the record ({@link recordGrantKey}), for the write hook's check
   * after the commit (`record-pass-after-commit.ts`).
   *
   * [ADR-0170 D4] A rule whose rows name a unit is settled apart
   * (`unit-rule-record-write.ts`), after the commit too. `options.write` is the
   * hook context of the write, when a hook asks.
   */
  async evaluateAllForRecord(
    object: string,
    recordId: string,
    context: ExecutionContext,
    options: { owed?: Set<string>; write?: unknown } = {},
  ): Promise<SharingRuleReconcilePassResult[]> {
    const every = await this.listEveryRule({ object }, context);
    if (every.length === 0 && !this.unitRules) return [];
    const byKind = this.byKind(every);
    const results = this.unitRules ? await this.unitRules.records.follow(object, recordId, byKind, options.write) : [];
    results.push(...await this.evaluatePeopleRules(object, recordId, byKind.people, options.owed));
    return results;
  }

  /** `every` rule of one object by what its grants name. [ADR-0172 D2] One that takes its unit from the record is in neither: `record-unit-hooks.ts`. */
  private byKind(every: readonly SharingRuleRow[]): RulesByKind {
    return {
      units: every.filter((rule) => this.storesUnitRows(rule) && !this.takesUnitFromRecord(rule)),
      people: every.filter((rule) => !this.storesUnitRows(rule)),
    };
  }

  /** The half of {@link evaluateAllForRecord} for the rules whose grants name people. */
  private async evaluatePeopleRules(
    object: string, recordId: string, rules: readonly SharingRuleRow[], owed?: Set<string>,
  ): Promise<SharingRuleReconcilePassResult[]> {
    const results: SharingRuleReconcilePassResult[] = [];
    // In a transaction the read of the object's rules after the commit finds the changed ones (`unit-rule-record-write.ts`).
    const repeated = this.unitRules?.records.repeats(object) === true;
    // [commit 04d03c3a0] ONE pass, so N rules naming the same position pay ONE catalogue
    // read — and the memo dies with this call, so the next pass re-reads and a
    // deactivation is honoured immediately.
    const pass: RuleEvaluationPass = {};
    // [#46524] The grants all rules hold on the record, in one read. Taken again once a rule's
    // pass has written, so each rule is compared with a reading made after the last write.
    let standing: Promise<Record<string, unknown>[] | null> | undefined;
    const standingOf = async (rule: SharingRuleRow): Promise<Record<string, unknown>[] | undefined> => {
      if (rules.length === 1) return undefined;
      // A failed read is one rule's to report, so each rule then reads its own.
      standing ??= this.readStandingGrants(object, recordId).catch(() => null);
      return (await standing)?.filter((row) => isGrantOfRule(rule, row));
    };
    for (const rule of rules) {
      let wrote = true;
      // [#29362] Best-effort per rule, as {@link evaluateAllRulesForObject} is:
      // a rule whose recipients, or whose record, cannot be read (a read that
      // failed refuses instead of answering nobody or no match) leaves ITS
      // grants as they were and is reported, and the record's other rules
      // still reconcile.
      try {
        // An inactive rule desires nothing; skip the criteria query entirely.
        // [#15072] The match read answers with the ROW, not a boolean: for a
        // `field` rule the recipients are on it, read by the per-record switch.
        const turned: TurnedRule = {};
        const result = await runRulePass(this.partSeams(rule, turned, repeated), rule, async (run) => {
          if (run.first) {
            run.as = standsFor([rule]);
            return this.evaluateRuleForRecord(rule, recordId, pass, run, owed, await standingOf(rule));
          }
          const now = await this.turnedNow(rule, turned);
          run.as = standsFor([now]);
          const again: RuleEvaluationPass = { onFailedLedgerRead: 'refuse' };
          // One that shares with a business unit now gives no row that names a person, and the
          // row that names the unit is not this pass's (`unit-rule-record-write.ts`).
          if (this.storesUnitRows(now)) {
            return this.evaluateRuleForRecord({ ...now, active: false }, recordId, again, run);
          }
          // A rule moved onto another object gives nothing on this one.
          return this.evaluateRuleForRecord(now.object_name === object ? now : { ...now, active: false }, recordId, again, run);
        });
        results.push(result!);
        wrote = result!.grantsCreated + result!.grantsUpdated + result!.grantsRevoked > 0;
      } catch (err: any) {
        if (err instanceof RulePassUnconfirmedError) continue; // already reported, naming the rule and the remedy
        this.logger?.warn?.('[sharing-rule] record reconcile failed for rule', {
          object,
          recordId,
          rule: rule.name ?? rule.id,
          code: err?.code,
          error: err?.message,
        });
      } finally {
        if (wrote) standing = undefined;
      }
    }
    return results;
  }

  /** The grants `rule` holds on ONE record in rows that name a person. */
  private readPersonGrants(rule: SharingRuleRow, recordId: string): Promise<Record<string, unknown>[]> {
    return this.readEveryRow(
      'sys_record_share',
      { ...this.personGrantScope(rule), record_id: recordId },
      ['id', 'record_id', 'recipient_id', 'access_level'],
    );
  }

  /**
   * Where rows that name a unit are stored, a pass of a rule for people neither counts nor
   * withdraws one: the write of the rule takes them with it (`unit-rule-rows.ts`), and only
   * under the lock on the rule's row is it known that they are nobody's ({@link withdrawUnservedUnitRows}).
   */
  private personRowsOnly(): Record<string, unknown> {
    return this.unitRules ? { recipient_type: { $nin: [...UNIT_WORDS] } } : {};
  }

  /** {@link ruleGrantScope}, of the rows that name a person. */
  private personGrantScope(rule: SharingRuleRow): Record<string, unknown> {
    return { ...ruleGrantScope(rule), ...this.personRowsOnly() };
  }

  /** The grants the rules hold on ONE record, whichever rule made each. */
  private readStandingGrants(object: string, recordId: string): Promise<Record<string, unknown>[]> {
    return this.readEveryRow(
      'sys_record_share',
      { source: 'rule', object_name: object, record_id: recordId, ...this.personRowsOnly() },
      ['id', 'source', 'source_id', 'organization_id', 'record_id', 'recipient_id', 'access_level'],
    );
  }

  /**
   * One run of one rule's pass over ONE record ({@link evaluateAllForRecord}). `standing` is
   * what the rule holds there where the caller has read it already.
   */
  private async evaluateRuleForRecord(
    rule: SharingRuleRow,
    recordId: string,
    pass: RuleEvaluationPass,
    run: RulePassRun,
    owed?: Set<string>,
    standing?: Record<string, unknown>[],
  ): Promise<SharingRuleReconcilePassResult> {
    // The grants first, as the whole-rule pass reads them.
    const existing = standing ?? await this.readPersonGrants(rule, recordId);
    const matched = rule.active ? await this.matchRecord(rule, recordId) : null;
    const users = matched ? await this.expandRecipientForRecord(rule, matched, pass) : [];
    if (owed) for (const user of users) owed.add(recordGrantKey(rule.id, recordId, user, rule.access_level));
    return this.reconcileForRecord(rule, recordId, existing, matched !== null, users, run);
  }

  /**
   * The rule-made grants standing on `recordIds`, for the write hook's check after the
   * commit. Rows that name a unit are left out: `unit-rule-record-write.ts` checks them.
   */
  async readRuleGrantsOnRecords(object: string, recordIds: readonly string[]): Promise<Record<string, unknown>[]> {
    const out: Record<string, unknown>[] = [];
    const CHUNK = 200;
    for (let i = 0; i < recordIds.length; i += CHUNK) {
      out.push(...await this.readEveryRow(
        'sys_record_share',
        {
          source: 'rule', object_name: object, record_id: { $in: recordIds.slice(i, i + CHUNK) },
          ...this.personRowsOnly(),
        },
        ['id', 'source_id', 'record_id', 'recipient_id', 'access_level'],
      ));
    }
    return out;
  }

  /**
   * [#4779] Reconcile EVERY rule bound to `object` — the object-scoped twin of
   * the `kernel:bootstrapped` backfill.
   *
   * This is the re-grant half of the ruling's option C: after a bulk write
   * whose row set could not be bounded has had its grants revoked set-based,
   * this pass puts back the grants that are still deserved. Per RULE rather
   * than per row, deliberately — `evaluateRule` already diffs the whole
   * matched set against the whole existing grant set in one pass, which is
   * both cheaper than N per-row reconciles and the exact primitive the boot
   * backfill uses, so the asynchronous repair and the restart repair are the
   * same code path rather than two that must be kept agreeing.
   *
   * Inactive rules are included: `evaluateRule` purges their grants (#4433),
   * so excluding them would leave withdrawal to the next restart. Best-effort
   * per rule — one broken rule must not stop its siblings being restored.
   *
   * `withdrawalFailed`: the grants were not revoked first, so a rule whose pass
   * fails may still give what it should not. That is said at `error`.
   */
  async evaluateAllRulesForObject(object: string, options: { withdrawalFailed?: boolean } = {}): Promise<number> {
    if (!object) return 0;
    // A declared rule under a wall is listed as one projection per
    // organization, all carrying one id: one rule, run as one pass.
    const rules = new Map<string, SharingRuleRow[]>();
    for (const rule of await this.listEveryRule({ object }, SYSTEM_CTX)) {
      const projections = rules.get(rule.id);
      if (projections) projections.push(rule);
      else rules.set(rule.id, [rule]);
    }
    let reconciled = 0;
    for (const projections of rules.values()) {
      try {
        await this.evaluateKeepingPlace(projections);
        reconciled += projections.length;
      } catch (err: any) {
        if (err instanceof RulePassUnconfirmedError) continue; // already reported, naming the rule and the remedy
        const rule = projections[0].name ?? projections[0].id;
        const meta = { object, rule, code: err?.code, error: err?.message };
        if (options.withdrawalFailed) {
          reportError(
            this.logger,
            `[sharing-rule] the grants of sharing rule '${rule}' could not be withdrawn, and its pass in the background failed ` +
              `too, so people it no longer reaches may keep its grants until a pass confirms them. Remedy: ${RULE_PASS_REMEDY}.`,
            meta,
          );
        } else {
          this.logger?.warn?.('[sharing-rule] object reconcile failed for rule', meta);
        }
      }
    }
    return reconciled;
  }

  /**
   * [#4779] Revoke every rule-materialised grant on `object`, set-based.
   *
   * The uncapped half of the ruling: a set-based delete over
   * `sys_record_share`, in parts ({@link deleteInParts}), whose cost follows the
   * object's rule grants and not the number of records the triggering write
   * touched. It is what lets a bulk write proceed
   * without the recompute bound leaking out as a limit on how many rows an
   * admin may change — the write lands, every grant that may have gone stale
   * is gone before it returns, and {@link evaluateAllRulesForObject} puts
   * back the deserved ones asynchronously.
   *
   * Its `multi: true` is required, not decorative: `ObjectQL.delete` refuses a
   * predicate-shaped call that does not declare bulk intent
   * (`resolveEngineDeleteDispatch`), which is precisely the shape that made
   * every `DELETE /sharing/rules/:id` answer 500 in #4434.
   *
   * Only `source: 'rule'` rows are touched. A manual grant is a human's
   * decision about one record and no rule evaluation would ever re-create it,
   * so sweeping it here would destroy data this subsystem does not own.
   *
   * Every active rule on the object is recorded as owed a pass first, so a
   * process that stops before the asynchronous half ran leaves the next boot
   * the work. A list that cannot be read does not hold the revoke back.
   */
  async revokeRuleGrantsForObject(object: string): Promise<void> {
    if (!object) return;
    let unitRules: SharingRuleRow[] = [];
    // [ADR-0172 D2] The save settles the rows of a rule that takes its unit from the record itself.
    let kept: string[] = [];
    if (this.rulePasses) {
      try {
        const every = await this.listEveryRule({ object, activeOnly: true }, SYSTEM_CTX);
        kept = [...new Set(every.filter((rule) => this.takesUnitFromRecord(rule)).map((rule) => rule.id))];
        const rules = every.filter((rule) => !kept.includes(rule.id));
        await this.oweWholePass(rules.map((rule) => rule.id));
        unitRules = rules.filter((rule) => this.storesUnitRows(rule));
      } catch (err: any) {
        this.logger?.warn?.(
          '[sharing-rule] the rules of an object whose grants are about to be re-granted could not be listed — if this '
            + 'process stops before the re-grant ran, the next boot does not know of it',
          { object, error: err?.message },
        );
      }
    }
    // [ADR-0170 D5] A unit rule may have a row for each record of the object, more than one engine delete takes.
    if (unitRules.length > 0) await this.unitRules!.withdrawFrom(object, unitRules);
    await deleteInParts(this.engine, 'sys_record_share', {
      source: 'rule', object_name: object, ...(kept.length > 0 ? { source_id: { $nin: kept } } : {}),
    });
  }

  /**
   * [#4779] Revoke the rule-materialised grants of a NAMED set of records —
   * the delete path's revoke, where the rows are gone and no reconcile can
   * ever reach them again.
   *
   * Chunked because the id set rides in an `$in`, and a single statement
   * binding a thousand parameters is a portability trap (SQLite's default
   * `SQLITE_MAX_VARIABLE_NUMBER` is 999 on older builds). Chunking keeps this
   * O(ids/CHUNK) statements instead of O(ids), which is still set-based in
   * the sense that matters. A chunk whose records have many grants is deleted
   * in parts ({@link deleteInParts}).
   */
  async revokeRuleGrantsForRecords(object: string, recordIds: readonly string[]): Promise<void> {
    if (!object || recordIds.length === 0) return;
    const CHUNK = 200;
    for (let i = 0; i < recordIds.length; i += CHUNK) {
      const batch = recordIds.slice(i, i + CHUNK);
      await deleteInParts(this.engine, 'sys_record_share', { source: 'rule', object_name: object, record_id: { $in: batch } });
    }
  }

  /**
   * [#7729] Revoke this rule's grants whose RECIPIENT the rule no longer
   * expands to — the recipient-axis twin of
   * {@link revokeRuleGrantsForRecords}.
   *
   * ## Why a third revoke, and why on this axis
   *
   * The two revokes above are both scoped by RECORD, because the writes that
   * drove them were writes to records. A business-unit re-parent or a
   * membership edit touches no record at all: what changes is who
   * {@link expandRecipient} resolves to, and therefore which of the rule's
   * already-materialised grants have gone stale. Scoping that withdrawal by
   * record would mean enumerating every record the rule matches — the very
   * scan {@link RULE_RECOMPUTE_ROW_CAP} exists because we cannot afford on a
   * write path. Scoping it by recipient needs no record scan at all: one query
   * for the rule's granted recipients, one recipient expansion, and a
   * chunked set-based delete of the difference.
   *
   * ## Cheap enough to be the SYNCHRONOUS half
   *
   * This is the safety half of the same split the #4779 ruling settled
   * (over-granting is a security incident, under-granting is an availability
   * wobble): complete and synchronous on the write path, with the expensive
   * re-grant deferred to {@link evaluateRule} on the shared re-grant queue.
   * A BU moved OUT of a shared subtree therefore loses its members' access
   * before the write returns, rather than at the shared record's next write —
   * which was unbounded in time, and is what #7729 was filed for.
   *
   * The `granted.size === 0` short-circuit is load-bearing, not an
   * optimisation: it is what keeps boot-time BU seeding (thousands of member
   * inserts against an empty `sys_record_share`) from paying a subtree walk
   * per row.
   *
   * An INACTIVE rule expands to nobody, so every grant it still holds is
   * stale — the same verdict {@link evaluateRule} reaches by a longer road
   * (#4433), reached here without one.
   *
   * Deletes set-based rather than through `SharingService.revoke`, following
   * {@link revokeRuleGrantsForObject} / {@link revokeRuleGrantsForRecords}:
   * under a system context `revoke` is itself a scalar-id delete with no
   * event and no audit trail, so per-row revocation would buy nothing and
   * cost one statement per grant on a path whose whole justification is that
   * it stays cheap. Chunked at 200 for the same `$in` portability reason, and
   * each chunk in parts ({@link deleteInParts}): the number of grants the
   * retired recipients hold does not decide whether they are withdrawn.
   *
   * `onFailedLedgerRead: 'refuse'` rejects, withdrawing nothing, when the
   * activation ledger cannot say whether a position the rule reaches is on:
   * the position switch asks so, because `0` would read as "nothing to
   * withdraw". Every other caller takes the default, on.
   *
   * [ADR-0117 D6] A rule that shares only within the record's company reaches
   * a person on some records and not on others, so "whom does it reach" has no
   * answer without the record's company: {@link withdrawAcrossCompanies}.
   *
   * @returns how many RECIPIENTS were retired (not how many rows went), and
   *   for a rule that shares only within the record's company how many grants.
   */
  async revokeRuleGrantsForRetiredRecipients(
    rule: SharingRuleRow,
    options: { onFailedLedgerRead?: FailedLedgerReadAnswer } = {},
  ): Promise<number> {
    if (!rule?.id) return 0;
    // [#15072] A `field` rule has NO rule-wide recipient set to diff against:
    // its recipients live on each matched record and are re-derived by that
    // record's own write ({@link evaluateAllForRecord}) and by the whole-rule
    // pass ({@link evaluateRule}). Expanding it
    // "rule-wide" would answer nobody, and this method would then delete every
    // grant the rule still deserves — a mass revocation, on the recipient
    // axis, of grants that are all still correct. Its one production caller
    // (`bu-tree-recompute.ts`) filters on `BU_TREE_RECIPIENT_TYPES` and never
    // hands a `field` rule in; this guard is what makes that a contract rather
    // than a coincidence, and `field-recipient.test.ts` pins both halves.
    // [ADR-0170 D5] A row that names the unit is right whoever is in the unit.
    if (rule.recipient_type === 'field' || this.storesUnitRows(rule)) return 0;
    if (rule.active && sharesWithinRecordCompany(rule)) return this.withdrawAcrossCompanies(rule, options);
    const granted = new Set<string>();
    /** The recipients again, by the object and the kind of recipient their rows name. */
    const holders = new Map<string, { named: Record<string, unknown>; recipients: Set<string> }>();
    const columns = ['id', 'recipient_id', 'object_name', 'recipient_type'];
    for await (const page of keysetPages(this.systemReadPort(), 'sys_record_share', this.personGrantScope(rule), columns)) {
      for (const { recipient_id: rid, object_name, recipient_type } of page) {
        if (rid == null || rid === '') continue;
        granted.add(String(rid));
        const key = JSON.stringify([object_name, recipient_type]);
        let group = holders.get(key);
        if (!group) {
          const named = Object.fromEntries(Object.entries({ object_name, recipient_type }).filter(([, value]) => value != null));
          holders.set(key, (group = { named, recipients: new Set() }));
        }
        group.recipients.add(String(rid));
      }
    }
    if (granted.size === 0) return 0;

    const desired = rule.active
      ? new Set(await this.expandRecipient(rule, { onFailedLedgerRead: options.onFailedLedgerRead }))
      : new Set<string>();
    // The object and the kind of recipient lead an index of the table, so each
    // delete finds these people's rows without reading the rule's others. Both
    // are as stored, never as the rule says: it may have named another object.
    const CHUNK = 200;
    for (const { named, recipients } of holders.values()) {
      const stale = [...recipients].filter((recipientId) => !desired.has(recipientId));
      for (let i = 0; i < stale.length; i += CHUNK) {
        await deleteInParts(this.engine, 'sys_record_share', {
          ...named,
          ...ruleGrantScope(rule),
          recipient_id: { $in: stale.slice(i, i + CHUNK) },
        });
      }
    }
    return [...granted].filter((recipientId) => !desired.has(recipientId)).length;
  }

  /**
   * {@link revokeRuleGrantsForRetiredRecipients} for a rule that shares only
   * within the record's company: the withdraw walk of the whole-rule pass
   * (`rule-page-reconcile.ts`), which reads the rule's grants, the companies of
   * the records they stand on, and the people, and creates no grant. The rows it
   * finds stale go in set-based deletes at the end, as the recipient-axis revoke
   * deletes. Nobody holding a grant, it costs the one read that says so.
   */
  private async withdrawAcrossCompanies(
    rule: SharingRuleRow,
    options: { onFailedLedgerRead?: FailedLedgerReadAnswer },
  ): Promise<number> {
    const held = await this.engine.find('sys_record_share', {
      where: this.personGrantScope(rule), fields: ['id'], limit: 1, context: SYSTEM_CTX,
    });
    if (Array.isArray(held) && held.length === 0) return 0;
    const stale: string[] = [];
    const context = this.isInertMatchAll(rule) ? null : this.sweepContextOrReport(rule);
    const nothing = async () => { throw new Error('[sharing-rule] a withdrawal writes no grant'); };
    const { grantsRevoked } = await reconcileRuleInPages({
      grants: this.systemReadPort(),
      records: context && this.readPortIn(context),
      grantScope: this.personGrantScope(rule),
      desiredGrants: () => this.recipientsByCompany(rule, options),
      grant: nothing,
      lower: (grantIds) => this.lowerGrants(grantIds, rule.access_level),
      revoke: async (grantId) => { stale.push(grantId); },
      criteriaRefused: (err, fields) => this.criteriaReadRefused(rule, err, fields),
    }, rule, { withdrawOnly: true });
    const CHUNK = 200;
    for (let i = 0; i < stale.length; i += CHUNK) {
      await deleteInParts(this.engine, 'sys_record_share', { id: { $in: stale.slice(i, i + CHUNK) } });
    }
    return grantsRevoked;
  }

  /**
   * The boot's recipient check for the declared rule `name`
   * (`declared-rule-recipient-check.ts`): withdraw the grants it made to
   * recipients it does not reach now, in every organization it is served in,
   * reading none of the records it matches and creating no grant. Answers how
   * many recipients lost its grants; `0` when it is served nowhere, where the
   * orphaned-grant sweep decides instead.
   */
  async withdrawDeclaredRuleGrantsFromRetiredRecipients(
    name: string,
    options: { shouldStop?: () => boolean } = {},
  ): Promise<number> {
    if (this.declaredScopes === null) return 0;
    return this.withdrawFromRetiredRecipients(await this.declaredRules(SYSTEM_CTX, { name }), options);
  }

  /**
   * Which of the declared rules `names` hold any grant, in any organization and
   * whatever kind of recipient it names. `null` where that is not known: no
   * grouped read, or one that a text column folding case answers for two rules
   * at once.
   */
  async declaredRulesHoldingGrants(names: readonly string[]): Promise<ReadonlySet<string> | null> {
    const { engine } = this;
    if (typeof engine.aggregate !== 'function') return null;
    return readRulesHoldingGrants((query) => engine.aggregate!('sys_record_share', query, { context: SYSTEM_CTX }), names);
  }

  /** {@link declaredRuleOwesRecipients} of the declared rule `name`; `null` when where it is served is not known. */
  async declaredRuleOwesRecipients(name: string): Promise<boolean | null> {
    const { engine } = this;
    if (this.declaredScopes === null) return null;
    if (typeof engine.aggregate !== 'function') return true;
    return declaredRuleOwesRecipients({
      aggregate: (query) => engine.aggregate!('sys_record_share', query, { context: SYSTEM_CTX }),
      expandRecipient: (rule) => this.expandRecipient(rule),
      deploymentWide: isDeploymentWideSharingRule,
    }, await this.declaredRules(SYSTEM_CTX, { name }));
  }

  /**
   * {@link withdrawDeclaredRuleGrantsFromRetiredRecipients} for the rules
   * `names` holds, as one check to call per rule: the activation ledger, the
   * stored rows that hold a declared name and the holders of the rules' grants
   * are read here, once for all of them. When they cannot be read together,
   * each check reads for its own rule, so one failure is one rule's.
   */
  async declaredRuleRecipientChecks(
    names: ReadonlySet<string>,
  ): Promise<(name: string, options?: { shouldStop?: () => boolean }) => Promise<number>> {
    if (this.declaredScopes === null || names.size === 0) return async () => 0;
    const { engine } = this;
    const byName = new Map<string, SharingRuleRow[]>();
    let held: Map<string, DeclaredRuleHolder[]> | undefined;
    try {
      for (const projection of await this.declaredRules(SYSTEM_CTX, { names })) {
        const projections = byName.get(projection.name);
        if (projections) projections.push(projection);
        else byName.set(projection.name, [projection]);
      }
      if (typeof engine.aggregate === 'function') {
        const judged = [...byName.values()].map((projections) => projections[0]).filter((rule) => !this.unitRules?.covers(rule));
        held = await readHoldersOfDeclaredRules(
          (query) => engine.aggregate!('sys_record_share', query, { context: SYSTEM_CTX }),
          judged,
        );
      }
    } catch {
      return (name, options) => this.withdrawDeclaredRuleGrantsFromRetiredRecipients(name, options);
    }
    return async (name, options) => {
      const projections = byName.get(name) ?? [];
      return this.withdrawFromRetiredRecipients(projections, options, projections[0] && held?.get(String(projections[0].id)));
    };
  }

  /** The check of one declared rule, given as its projections; `held` is its holders when they were read already. */
  private async withdrawFromRetiredRecipients(
    projections: readonly SharingRuleRow[],
    options: { shouldStop?: () => boolean } = {},
    held?: readonly DeclaredRuleHolder[],
  ): Promise<number> {
    // [ADR-0170 D5] A row that names the unit is right whoever is in the unit.
    if (this.unitRules?.covers(projections[0])) return 0;
    const { engine } = this;
    if (projections[0]?.active && sharesWithinRecordCompany(projections[0])) {
      return this.withdrawAcrossCompaniesEverywhere([...projections], options.shouldStop, held);
    }
    if (typeof engine.aggregate !== 'function') {
      let retired = 0;
      for (const projection of projections) retired += await this.revokeRuleGrantsForRetiredRecipients(projection);
      return retired;
    }
    return withdrawRetiredRecipientsOfDeclaredRule({
      aggregate: (query) => engine.aggregate!('sys_record_share', query, { context: SYSTEM_CTX }),
      held,
      expandRecipient: (rule) => this.expandRecipient(rule),
      reachAcross: (rule, users) => this.recipientReachAcross(rule, users),
      grantScope: ruleGrantScope,
      deploymentWide: isDeploymentWideSharingRule,
      deleteGrants: (where) => deleteInParts(this.engine, 'sys_record_share', where),
      shouldStop: options.shouldStop,
    }, projections);
  }

  /**
   * The boot's check of a declared rule that shares only within the record's
   * company: the revoke half of its own pass, so it judges every grant by the
   * company of its record. One walk over the rule's grants serves every
   * organization; where that walk does not apply, one per projection.
   */
  private async withdrawAcrossCompaniesEverywhere(
    projections: SharingRuleRow[],
    shouldStop?: () => boolean,
    held?: readonly DeclaredRuleHolder[],
  ): Promise<number> {
    if (held?.length === 0) return 0;
    if (tenantColumnAcross(this.schemaReader(), projections) !== null) {
      return (await this.reconcileAcrossOrganizations(projections, shouldStop, 'revoke'))?.grantsRevoked ?? 0;
    }
    let withdrawn = 0;
    for (const projection of projections) withdrawn += await this.withdrawAcrossCompanies(projection, {});
    return withdrawn;
  }

  /**
   * Which of `users` a declared rule reaches, in every organization at once:
   * the answer {@link expandRecipient} gives projection by projection, for the
   * kinds whose membership rows carry the organization themselves. `null` for a
   * kind it cannot answer so: a `queue`, because each organization may author
   * its own queue, or its own members of a declared one, under the name.
   *
   * A business unit belongs to one organization and is read under that
   * organization's scope alone, so it reaches nobody through any other
   * projection: one expansion, in its own organization, is the whole answer.
   *
   * ⛔ Not asked of a rule that shares only within the record's company: a
   * person is reached there on some records only
   * ({@link withdrawAcrossCompaniesEverywhere}).
   */
  private async recipientReachAcross(rule: SharingRuleRow, users: readonly string[]): Promise<RecipientReach | null> {
    if (this.sharesWithNobody(rule)) return () => false;
    if (rule.recipient_type === 'team') {
      const members = new Set(await readTeamMembersAmong(this.engine, rule.recipient_id, users));
      return (_organization, user) => members.has(user);
    }
    if (rule.recipient_type === 'position') {
      if (!(await this.positionConfersAccess(rule.recipient_id, {}))) return () => false;
      const held = new Set(
        (await readPositionHoldings(this.engine, rule.recipient_id, users)).map((h) => `${h.organizationId}::${h.userId}`),
      );
      return (organization, user) => held.has(`${organization}::${user}`);
    }
    if (rule.recipient_type === 'business_unit' || rule.recipient_type === 'unit_and_subordinates') {
      const units = await readMembershipToCompletion(this.engine, {
        object: 'sys_business_unit',
        where: { id: rule.recipient_id },
        fields: ['organization_id'],
        subject: `business unit '${rule.recipient_id}'`,
      });
      const owner = units?.[0]?.organization_id;
      if (owner == null || owner === '') return () => false;
      const members = new Set(await this.expandRecipient({ ...rule, organization_id: String(owner) }));
      return (organization, user) => organization === String(owner) && members.has(user);
    }
    return null;
  }

  /**
   * Reconcile ONE rule's grants for ONE user — the user-scoped pass a
   * recipient-membership write runs (`recipient-membership-recompute.ts`): a
   * position assignment, a membership role, or a team membership row naming
   * `userId` was inserted, changed or removed.
   *
   * ## What it guarantees
   *
   * The outcome equals the whole-rule pass ({@link evaluateRule}) restricted to
   * `userId`. When the rule reaches the user, the user's grants of this rule
   * become exactly one per matched record at the rule's access level; when it
   * does not — the rule is inactive, its position is switched off, or the user
   * no longer holds its recipient — the user keeps none. A new holder gains the
   * rule's grants and a former holder loses them in the write that changed the
   * holding, with nobody re-evaluating the rule by hand. Every other user's
   * grants of the rule are untouched.
   *
   * ## Why per user, and why that is cheap enough to be synchronous
   *
   * The `bu-tree-recompute.ts` design refuses to recompute every rule on every
   * graph write, and queues its grant half, because a BU write can move many
   * recipients at once and the re-grant fans out to (matched records × moved
   * members). A membership row moves exactly ONE user. Scoped to that user the
   * pass costs one recipient check ({@link ruleReachesUser} — an indexed lookup
   * per source, never the recipient's whole member list), one read of that
   * user's grants of the rule, and — only when the rule reaches the user — one
   * criteria read plus a write per grant the user lacks. Nothing in it grows
   * with how many OTHER users hold the recipient, so a bulk import of N rows
   * costs N user-scoped passes, never N whole-rule passes.
   *
   * Withdrawal goes through `SharingService.revoke`, one grant at a time, as
   * the whole-rule pass's own withdrawal does (`rule-page-reconcile.ts`); a user holds
   * at most one grant per matched record, so the count is bounded by the
   * rule's matched set.
   *
   * What the pass wrote it confirms (`rule-pass-second-reading.ts`), for the
   * same user alone.
   *
   * A `field` rule has no rule-wide recipient to check a user against; its
   * recipients live on each record and are re-derived by that record's write
   * ({@link evaluateAllForRecord}), so it is declined here, as it is at
   * {@link revokeRuleGrantsForRetiredRecipients}' door.
   */
  async reconcileRuleForUser(rule: SharingRuleRow, userId: string, options: UserPassOptions = {}): Promise<SharingRuleReconcilePassResult> {
    if (options.changedSince) {
      const now = await this.ruleNow(rule);
      if (now.active && now.recipient_type === 'field' && !this.storesUnitRows(now)) return this.evaluateResolvedRule(now);
      return this.reconcileRuleForUser(now, userId);
    }
    // [ADR-0170 D5] Nor has a rule whose rows name a unit: who is in it is asked when a record is read.
    if (this.storesUnitRows(rule)) {
      return { ruleId: rule.id, matchedRecords: 0, expandedUsers: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0 };
    }
    const turned: TurnedRule = {};
    const pass = await runRulePass(this.partSeams(rule, turned, options.repeated === true), rule, async (run) => {
      if (run.first) {
        run.as = standsFor([rule]);
        return this.evaluateRuleForUser(rule, userId, {}, run);
      }
      const now = await this.turnedNow(rule, turned);
      run.as = standsFor([now]);
      // One that shares with a business unit now gives this user no row of their own.
      if (this.storesUnitRows(now)) {
        return this.evaluateRuleForUser({ ...now, active: false }, userId, { onFailedLedgerRead: 'refuse' }, run);
      }
      // A rule that names its people on each record now has no one user to check: its whole pass answers.
      if (now.active && now.recipient_type === 'field') return this.evaluateWholeRule(now, run, 'refuse');
      return this.evaluateRuleForUser(now, userId, { onFailedLedgerRead: 'refuse' }, run);
    });
    return pass!;
  }

  /** One run of {@link reconcileRuleForUser}. */
  private async evaluateRuleForUser(
    rule: SharingRuleRow,
    userId: string,
    reads: RuleEvaluationPass,
    run: RulePassRun,
  ): Promise<SharingRuleReconcilePassResult> {
    const pass: SharingRuleReconcilePassResult = {
      ruleId: rule?.id,
      matchedRecords: 0,
      expandedUsers: 0,
      grantsCreated: 0,
      grantsUpdated: 0,
      grantsRevoked: 0,
      grantsRefused: 0,
    };
    if (!rule?.id || !userId || (rule.recipient_type === 'field' && (run.first || rule.active))) return pass;

    const scope = { ...this.personGrantScope(rule), recipient_id: userId };
    const existing = await this.readRuleGrants(scope, ['id', 'record_id', 'access_level']);
    const held: Map<string, any[]> = rowsByGrant(existing, (row) => String(row.record_id));

    // [ADR-0117 D6] Within the record's company the person is reached on the records of some companies only.
    const reached = rule.active && sharesWithinRecordCompany(rule)
      ? await this.recipientsByCompany(rule, reads, userId)
      : null;
    if (reached ? !reached.reaches : !(await this.ruleReachesUser(rule, userId, reads))) {
      for (const rows of held.values()) {
        for (const row of rows) await this.sharing.revoke(String(row.id), SYSTEM_CTX);
        pass.grantsRevoked += 1;
      }
      return pass;
    }

    pass.expandedUsers = 1;
    const matchedIds = await this.findMatchingRecords(rule, reached ? (row) => reached.ofRow(row).has(userId) : undefined);
    pass.matchedRecords = matchedIds.length;
    let skipped = 0;
    for (const recordId of matchedIds) {
      const cur = held.get(recordId);
      if (run.withdrawOnly) {
        held.delete(recordId);
        if (cur) pass.grantsUpdated += await this.lowerGrantsAbove(cur, rule.access_level);
      } else if (cur) {
        // Out of the stale set BEFORE the attempt: a refused level update
        // leaves the desired row.
        held.delete(recordId);
        if (isOneRowAt(cur, rule.access_level)) continue;
        const outcome = await this.grantOrAbsorbOrganizationRefusal(rule, recordId, userId, run);
        if (outcome === 'granted') pass.grantsUpdated += 1;
        else if (outcome === 'refused') pass.grantsRefused += 1;
        else skipped += 1;
      } else {
        const outcome = await this.grantOrAbsorbOrganizationRefusal(rule, recordId, userId, run);
        if (outcome === 'granted') pass.grantsCreated += 1;
        else if (outcome === 'refused') pass.grantsRefused += 1;
        else skipped += 1;
      }
    }
    // The user's grants on records the rule no longer matches — what the
    // whole-rule pass would revoke for this user too.
    for (const stale of held.values()) {
      for (const row of stale) await this.sharing.revoke(String(row.id), SYSTEM_CTX);
      pass.grantsRevoked += 1;
    }
    return this.withInternalHalfNote(rule, pass, skipped, run);
  }

  // ── internals ─────────────────────────────────────────────────────

  /**
   * Is `userId` among the users `rule` expands to? The user-scoped twin of
   * {@link expandRecipient}, used by {@link reconcileRuleForUser}.
   *
   * `position` and `team` — the two kinds a membership write moves — are
   * answered by the graph services' user-scoped checks
   * (`PositionGraphService.holdsPosition`, `teamHasMember`), which read the
   * same rows the expansion reads, narrowed to one user. A `position` passes
   * the same activation gate first ({@link positionConfersAccess}): a
   * switched-off position reaches nobody. The two business-unit kinds are
   * answered from the person's own memberships upwards
   * (`BusinessUnitGraphService.reachesUser`), and a queue by the queue
   * service's holder check. A `user` rule is answered by its expansion, the
   * literal id.
   */
  private async ruleReachesUser(rule: SharingRuleRow, userId: string, pass: RuleEvaluationPass): Promise<boolean> {
    if (!rule.active || this.sharesWithNobody(rule)) return false;
    if (rule.recipient_type === 'position') {
      if (!(await this.positionConfersAccess(rule.recipient_id, pass))) return false;
      const positionGraph = new PositionGraphService({
        engine: this.engine,
        organizationId: rule.organization_id ?? null,
      });
      return positionGraph.holdsPosition(userId, rule.recipient_id, rule.organization_id ?? undefined);
    }
    if (rule.recipient_type === 'team') return teamHasMember(this.engine, rule.recipient_id, userId);
    // [ADR-0142 D7] A queue reaches the user its specifications reach — the
    // queue service's holder check, not a full expansion. Under
    // `onFailedRead: 'refuse'` (D2 as amended, #29604): a failed member read
    // rejects rather than answering "not a member", which would revoke the
    // user's grants; the per-user pass's caller catches it per rule and the
    // grants stay, as they do for a team or position recipient (#29503).
    if (rule.recipient_type === 'queue') {
      const queues = this.ownershipQueues?.();
      if (!queues) return false;
      const callerPackageId = await this.queueRecipientCaller(rule);
      return queues.isMember(userId, rule.recipient_id, rule.organization_id ?? null, {
        onFailedRead: 'refuse',
        ...(pass.onFailedLedgerRead ? { onFailedLedgerRead: pass.onFailedLedgerRead } : {}),
        ...(callerPackageId ? { callerPackageId } : {}),
      });
    }
    if (rule.recipient_type === 'business_unit' || rule.recipient_type === 'unit_and_subordinates') {
      const units = new BusinessUnitGraphService({ engine: this.engine, organizationId: rule.organization_id ?? null });
      return units.reachesUser(rule.recipient_id, userId, rule.recipient_type === 'business_unit' ? 'unit' : 'subtree');
    }
    return (await this.expandRecipient(rule, pass)).includes(userId);
  }

  /**
   * [#3896] ADR-0049 backstop, evaluated on EVERY pass rather than only at
   * authoring time: `defineRule` now rejects a match-all criteria, but rows
   * predating that gate — or written straight to `sys_sharing_rule` through
   * the data API (what the Setup UI's create action issues) — are already in
   * the table. Such a rule matches NOTHING and says so in the log, so the
   * next reconcile revokes whatever it had granted instead of re-granting the
   * whole object. Under-sharing loudly beats over-sharing silently.
   */
  private isInertMatchAll(rule: SharingRuleRow): boolean {
    if (!isMatchAllCriteria(rule.criteria)) return false;
    const key = String(rule.id ?? rule.name);
    if (!this.inertRuleSeen.has(key)) {
      this.inertRuleSeen.add(key);
      this.logger?.warn?.(
        '[sharing-rule] rule has no usable criteria — matching NO records instead of every record ' +
          '(ADR-0049; logged once per rule per process — fix the criteria or set active: false)',
        { rule: rule.name, object: rule.object_name },
      );
    }
    return true;
  }

  /** Names of inert (criteria-less) rules seen so far — the boot aggregate reads this. */
  get inertRuleNames(): readonly string[] {
    return [...this.inertRuleSeen];
  }

  /**
   * [#10119] The context the rule's CRITERIA query runs under — system
   * elevation, plus the rule's OWN organization when it has one; `null` when
   * the rule may sweep nowhere.
   *
   * ## What was wrong
   *
   * Both criteria reads used a bare {@link SYSTEM_CTX}, which carries no
   * tenant, for EVERY rule. The recipient half is already org-aware —
   * {@link expandRecipient} threads `rule.organization_id` into
   * `TeamGraphService` / `BusinessUnitGraphService` / `PositionGraphService` —
   * so an org-stamped rule expanded recipients inside its own organization and
   * then swept every OTHER organization's records for matches. The pass
   * materialised the cross product: `sys_record_share` rows granting one org's
   * users access to another org's records.
   *
   * Those rows are inert under a walled posture (Layer 0 AND-composes over
   * sharing's Layer-1 widening), which is why this was found by reading the
   * materialised table rather than by a read crossing the wall. What they cost
   * is `sys_record_share` bloat — every org-stamped rule scanning the whole
   * table at `limit: 5000` — and a population that is wrong at rest, which any
   * consumer reading `sys_record_share` directly would inherit.
   *
   * ## Why `tenantId` and not a `filter` clause
   *
   * `tenantId` is the platform's ONE spelling of tenant scope on a read: the
   * engine threads it to `DriverOptions.tenantId` and the driver's own
   * chokepoint (`SqlDriver.applyTenantScope`) applies the posture's one
   * predicate (ADR-0131 D8). Open-coding an `organization_id` equality into
   * `filter` would be a second, worse copy — it would collide with a rule
   * whose criteria already name that column, and it would not know the
   * object's declared tenant field.
   *
   * ## [ADR-0131 D2/D8] Deployment-wide is a typed marker, never a NULL
   *
   * The organization-less branch that answered "no organization ⇒ unscoped
   * sweep" is retired. What it served is now one of three named cases:
   *
   * - **The rule has an organization** — an organization-authored row, or a
   *   declared rule's projection under a wall: the sweep runs inside that
   *   organization's one predicate.
   * - **A {@link DeploymentWideSharingRule}** — a declared rule under
   *   `single`: no tenant, which is exactly the predicate D8 computes under
   *   `single` (none), so Layer 0 is not widened by a single row. Under a wall
   *   no projection carries the marker ({@link projectDeclaredRule}).
   * - **A composition with no organization object** (a lean embedding,
   *   `resolveSystemWriteOrganization`'s `no-organization-object`): there are
   *   no organizations to scope by, so every rule is the deployment's.
   *
   * Anything else is a STORED row with no organization in a deployment that
   * has organizations. Certification leaves none and the engine stamps or
   * refuses every new one (D9/D10), so it is invalid state: `null` here, and
   * the caller sweeps nothing and grants nothing ({@link sweepContextOrReport}
   * says so once). ⛔ Never default it to the deployment-wide sweep — that is
   * the NULL arm this replaced, and it is how one row came to grant across
   * every organization.
   *
   * `isSystem` is retained either way. The elevation and the tenant are
   * different axes (`ObjectQLEngine.buildDriverOptions` reads them separately):
   * the evaluator must still see rows no individual recipient could, it must
   * just stop seeing rows the RULE has no business in.
   *
   * ## [commit 3f64fe6c6] The same context is what the grant is WRITTEN under
   *
   * The whole-rule pass and `reconcileForRecord` hand this context to
   * `SharingService.grant`, which stamps `sys_record_share.organization_id`
   * from it (ruled 2026-09-02: a rule-materialised grant carries the rule's
   * organization). One context for the sweep and for the write is what keeps
   * the two agreeing — the grant lands in the organization whose records the
   * rule was allowed to sweep. A deployment-wide rule threads none, and its
   * grants belong where each record does; `grant` derives that from the record.
   *
   * Both postures of a declared rule, and the refused row, are pinned in
   * `rule-criteria-org-scope.test.ts`.
   */
  private criteriaContext(rule: SharingRuleRow): ExecutionContext | null {
    const orgId = rule.organization_id;
    if (typeof orgId === 'string' && orgId !== '') return { ...SYSTEM_CTX, tenantId: orgId };
    if (isDeploymentWideSharingRule(rule) || !this.organizationsComposed()) return SYSTEM_CTX;
    return null;
  }

  /**
   * Does this composition register the organization object? Read from the
   * engine's schema registry — the same fact `resolveSystemWriteOrganization`
   * separates `no-organization-object` by. An engine that cannot answer is
   * read as composing organizations: the reading that refuses, never the one
   * that sweeps every organization.
   */
  private organizationsComposed(): boolean {
    if (typeof this.engine.getSchema !== 'function') return true;
    return !!this.engine.getSchema(ORGANIZATION_OBJECT);
  }

  /**
   * {@link criteriaContext}, or `null` with the refusal reported — once per
   * rule per process, at `error`: the rule looks configured and grants
   * nothing, which is the degradation an operator cannot see otherwise.
   */
  private sweepContextOrReport(rule: SharingRuleRow): ExecutionContext | null {
    const ctx = this.criteriaContext(rule);
    if (ctx) return ctx;
    const key = String(rule.id ?? rule.name);
    if (!this.organizationlessRuleReported.has(key)) {
      this.organizationlessRuleReported.add(key);
      const message =
        `[sharing-rule] sharing rule '${rule.name ?? rule.id}' is a stored row with no organization, so its ` +
        'criteria are not swept and it grants nothing: a stored rule belongs to the organization that authored ' +
        'it, and only a rule declared in the application is deployment-wide. Remedy: run the organization-' +
        'ownership upgrade ceremony, which attributes the row to its organization, or delete the row and ' +
        'author the rule in its organization.';
      const meta = { rule: rule.name ?? rule.id, id: rule.id, object: rule.object_name };
      if (this.logger?.error) this.logger.error(message, meta);
      else this.logger?.warn?.(message, meta);
    }
    return null;
  }

  /**
   * The ids of every record the rule matches, for a pass over one user; with
   * `keep`, of those the ones whose row, {@link recipientColumnsOf} included, it keeps.
   *
   * EVERY matched id, read in keyset pages (`readEveryKeysetPage`, the
   * declared-rule reconcile's own paged read). It used to be one read capped
   * at 5,000 rows, and every caller diffs its answer against the rule's
   * grants: a rule matching more than 5,000 records in one organization had
   * the grants on the rest revoked, or never written, with no warning.
   *
   * All or nothing. A read that fails, on any page, rejects: the rows read
   * before it are never answered, and a failure is never answered as "matches
   * nothing". Either answer would be diffed against the rule's grants and
   * revoke the ones it left out. The caller's pass ends there with every grant
   * as it was, and the caller reports it (the evaluate endpoint answers the
   * error; the object and membership passes log it per rule; the declared-rule
   * backfill records no version).
   *
   * One cause is not a failed read but a verdict on the criteria: the engine
   * refuses the query itself with a declared client error, `INVALID_FILTER` or
   * `INVALID_FIELD` with status 400, confirmed by a field the criteria names
   * that the object does not register, or by the service's own re-check of the
   * criteria with the spec's pure filter checks ({@link isConfirmedCriteriaRefusal}),
   * so no later pass can read it either. A refusal only a driver gives is not
   * confirmed and is handled as below. That rule matches nothing: the answer is no rows, so its existing
   * grants are revoked, said once per rule at `error` with the remedy. It is
   * the verdict {@link matchRecord} gives the per-record half on the same
   * refusal. Every other failure (an outage, a timeout, an unknown error)
   * rethrows as above and revokes nothing; the next pass reads again.
   */
  private async findMatchingRecords(
    rule: SharingRuleRow,
    keep?: (row: Record<string, unknown>) => boolean,
  ): Promise<string[]> {
    if (this.isInertMatchAll(rule)) return [];
    // [#10119] The rule's own organization, when it has one — and nowhere
    // when it may sweep nowhere (ADR-0131 D8, {@link criteriaContext}).
    const context = this.sweepContextOrReport(rule);
    if (!context) return [];
    const filter = (rule.criteria ?? {}) as Record<string, unknown>;
    const fields = keep ? ['id', ...this.recipientColumnsOf(rule)] : ['id'];
    try {
      const rows = await readEveryKeysetPage(this.readPortIn(context), rule.object_name, filter, fields);
      return (keep ? rows.filter(keep) : rows).map((r) => String(r.id)).filter(Boolean);
    } catch (err) {
      this.criteriaReadRefused(rule, err, fields);
      return [];
    }
  }

  /**
   * A read of the rule's object failed with `err`: is it a confirmed verdict on
   * the criteria ({@link isConfirmedCriteriaRefusal}), so the rule matches
   * nothing? Then `true`. Any other failure is thrown on, in a text its many
   * catchers can log ({@link withoutComparedValues}). Either is reported.
   */
  private criteriaReadRefused(rule: SharingRuleRow, err: any, fields: string[]): true {
    const schema = typeof this.engine.getSchema === 'function' ? this.engine.getSchema(rule.object_name) : undefined;
    if (isConfirmedCriteriaRefusal(err, schema, rule.criteria, fields)) {
      this.reportCriteriaRefusedOnce(rule, err);
      return true;
    }
    const error = withoutComparedValues(rule, err);
    this.logger?.warn?.(
      '[sharing-rule] criteria read failed — this pass of the rule stopped there and revoked nothing on the ' +
        'strength of it; the grants it had not reached are unchanged until a later pass reads every matching record',
      { rule: rule.name, object: rule.object_name, code: error.code, error: error.message },
    );
    throw error;
  }

  /**
   * A criteria the engine refuses with a declared client error matches nothing
   * ({@link criteriaReadRefused}); said once per rule per process, at `error`: the
   * rule looks configured and grants nobody until its criteria are fixed.
   */
  private reportCriteriaRefusedOnce(rule: SharingRuleRow, err: { code?: unknown; message?: unknown }): void {
    const key = String(rule.id ?? rule.name);
    if (this.criteriaRefusalReported.has(key)) return;
    this.criteriaRefusalReported.add(key);
    const message =
      `[sharing-rule] sharing rule '${rule.name ?? rule.id}' has criteria the engine refuses (${String(err.code)}), ` +
      'so it matches no record and its grants are revoked. Remedy: fix the rule\'s criteria to name fields the ' +
      'object has, with values of their type, then evaluate the rule again.';
    // The fields the criteria name, never the values they compare with: those may be personal data.
    // An `INVALID_FILTER` message quotes the refused value, so it stays out; an `INVALID_FIELD` one names fields only.
    const meta = {
      rule: rule.name ?? rule.id, object: rule.object_name, criteriaFields: [...filterFieldNames(rule.criteria)],
      code: err.code, ...(err.code === 'INVALID_FIELD' ? { error: err.message } : {}),
    };
    if (this.logger?.error) this.logger.error(message, meta);
    else this.logger?.warn?.(message, meta);
  }

  /**
   * The per-record half of the criteria read: the matched ROW, or `null`.
   *
   * [#15072] Was `recordMatches(): boolean`. It answers with the row because
   * a `field` rule's recipients are ON it — the match read projects that
   * column beside `id`, so one query answers "does this record match" and
   * "whom does it name" together and the two can never be read from two
   * versions of the row. Every other kind still projects `id` alone.
   *
   * [ruling 7454950364] A read that fails is no match only where the engine
   * refused the criteria ({@link isConfirmedCriteriaRefusal}) or a `field`
   * rule's recipient column ({@link recipientColumnRefused}): no later read can
   * answer either. Any other failure, an outage or a timeout included, rejects,
   * so the rule's grants on the record stay as they are until a later pass.
   * Refused criteria are reported ({@link reportCriteriaRefusedOnce}): the
   * write goes on, so nobody else says that the rule shares nothing.
   */
  private async matchRecord(rule: SharingRuleRow, recordId: string): Promise<Record<string, unknown> | null> {
    if (this.isInertMatchAll(rule)) return null;
    const context = this.sweepContextOrReport(rule);
    if (!context) return null;
    // The criteria as written, on this one record: the answer the whole pass gives for it.
    const filter = { $and: [rule.criteria ?? {}, { id: recordId }] };
    const fields = ['id', ...this.recipientColumnsOf(rule)];
    try {
      const rows = await this.engine.find(rule.object_name, {
        filter,
        fields,
        limit: 1,
        // [#10119] Same scope as the whole-rule sweep — see
        // {@link criteriaContext}. A per-record hook pass that stayed
        // unscoped would re-mint, one write at a time, exactly the cross-org
        // rows the sweep no longer creates.
        context,
      });
      return Array.isArray(rows) && rows[0] ? (rows[0] as Record<string, unknown>) : null;
    } catch (err: any) {
      const schema = typeof this.engine.getSchema === 'function' ? this.engine.getSchema(rule.object_name) : undefined;
      // Judged on the criteria alone: a recipient column the object lacks is
      // another defect, with a warning of its own below.
      if (isConfirmedCriteriaRefusal(err, schema, rule.criteria, ['id'])) {
        this.reportCriteriaRefusedOnce(rule, err);
        return null;
      }
      const error = withoutComparedValues(rule, err);
      if (rule.recipient_type !== 'field' || !recipientColumnRefused(err, schema, rule, fields)) throw error;
      // [#15072] The rule names a column the object does not have — an
      // authoring defect that must be loud (ADR-0078), once per rule. The
      // verdict is fail-closed: no match, no grant, and the record's stale
      // grants are revoked.
      this.warnFieldRuleOnce(rule, 'read-failed', error.message);
      return null;
    }
  }

  /**
   * [#15072] The recipients of ONE matched record — the per-record switch.
   *
   * `field` is the only member expanded here (maintainer ruling 2026-09-02 on
   * #14103, B: "`expandRecipient` becomes per-record for that member only"):
   * the user or users the row's named column holds. Every other member is the
   * rule-wide expansion, memoised across the pass exactly as before
   * ({@link expandRecipient}).
   */
  private async expandRecipientForRecord(
    rule: SharingRuleRow,
    row: Record<string, unknown>,
    pass: RuleEvaluationPass,
  ): Promise<string[]> {
    if (sharesWithinRecordCompany(rule)) return [...(await this.recipientsByCompany(rule, pass)).ofRow(row)];
    if (rule.recipient_type !== 'field') return this.expandRecipient(rule, pass);
    return this.recipientsNamedOnRecord(rule, row);
  }

  /**
   * The columns of a matched record that say whom `rule` shares it with, beside
   * the criteria: the one a `field` rule names, and the record's company for a
   * rule that shares within it. An object without a company column has no
   * company to read, so each of its records counts as one without a company.
   */
  private recipientColumnsOf(rule: SharingRuleRow): string[] {
    if (rule.recipient_type === 'field') return [rule.recipient_id];
    if (!sharesWithinRecordCompany(rule)) return [];
    const fields = typeof this.engine.getSchema === 'function' ? this.engine.getSchema(rule.object_name)?.fields : undefined;
    return !fields || typeof fields !== 'object' || RECORD_COMPANY_FIELD in fields ? [RECORD_COMPANY_FIELD] : [];
  }

  /**
   * [ADR-0117 D6] Whom a rule that shares only within the record's company
   * shares each record with (`position-company-holders.ts`): the one answer every
   * road asks, for everybody, or with `userId` for that person alone. `reaches`
   * says whether it reaches anybody at all. A switched-off position reaches
   * nobody, as in {@link expandRecipient}. Where the organization has fewer than
   * two companies the answer is a position rule's without the option.
   *
   * ⛔ A row that carries the width of a rule for a unit named by the record as well
   * reaches nobody ({@link sharesWithinRecordCompany}, {@link sharesWithNobody}).
   */
  private async recipientsByCompany(
    rule: SharingRuleRow,
    pass: RuleEvaluationPass,
    userId?: string,
  ): Promise<DesiredRecipients & { reaches: boolean }> {
    const rowFields = this.recipientColumnsOf(rule);
    const alike = (everyone: ReadonlySet<string>) => ({ everyone, ofRow: () => everyone, rowFields, reaches: everyone.size > 0 });
    if (this.sharesWithNobody(rule) || !(await this.positionConfersAccess(rule.recipient_id, pass))) return alike(new Set());
    const holders = await readPositionCompanyHolders(this.engine, rule, userId);
    if (holders) {
      return { everyone: null, ofRow: (row) => holders.of(row[RECORD_COMPANY_FIELD]), rowFields, reaches: holders.anybody.size > 0 };
    }
    const positions = new PositionGraphService({ engine: this.engine, organizationId: rule.organization_id ?? null });
    if (userId === undefined) return alike(new Set(await positions.expandPositionUsers(rule.recipient_id)));
    return alike(new Set((await positions.holdsPosition(userId, rule.recipient_id)) ? [userId] : []));
  }

  /**
   * [#15072] Whom `row`'s recipient column names, fail-closed
   * ({@link usersNamedBy}) — once the column has been judged usable
   * ({@link fieldRecipientColumnIsUsable}).
   */
  private recipientsNamedOnRecord(rule: SharingRuleRow, row: Record<string, unknown>): string[] {
    if (this.sharesWithNobody(rule)) return [];
    if (!this.fieldRecipientColumnIsUsable(rule)) return [];
    return usersNamedBy(row[rule.recipient_id]);
  }

  /**
   * [#15072] Does the object DECLARE the column a `field` rule names as one
   * that holds users? Judged from the registry on every call — a metadata
   * reload may add the column, and a verdict cached at boot would outlive it
   * (AGENTS.md "Startup registry reads") — and warned about once per rule.
   *
   * Three answers:
   *  - the engine cannot say (no `getSchema`, or an object it does not
   *    resolve) → the column is READ. Absence of a schema is absence of
   *    evidence, and the declared semantics are the column's value.
   *  - declared, and user-typed ({@link fieldHoldsUsers}) → read.
   *  - declared but absent, or of another type → NOBODY, and one warn naming
   *    the rule and the column. A rule that grants nobody in silence is the
   *    authoring trap ADR-0078 names, and a `text` column read as user ids
   *    would grant to whatever strings the records happen to hold.
   */
  private fieldRecipientColumnIsUsable(rule: SharingRuleRow): boolean {
    if (typeof this.engine.getSchema !== 'function') return true;
    const schema = this.engine.getSchema(rule.object_name);
    const fields = schema?.fields;
    if (!fields || typeof fields !== 'object') return true;
    const def = (fields as Record<string, unknown>)[rule.recipient_id];
    if (fieldHoldsUsers(def)) return true;
    this.warnFieldRuleOnce(rule, def ? 'not-user-typed' : 'no-such-field');
    return false;
  }

  /**
   * [#15072] An active `field` rule whose recipient column cannot be read as
   * users says so — once per rule per cause ({@link fieldRuleWarned}). An
   * EMPTY column is deliberately not a cause: an unassigned record sharing
   * with nobody is the declared semantics, not a misconfiguration.
   */
  private warnFieldRuleOnce(
    rule: SharingRuleRow,
    cause: 'no-such-field' | 'not-user-typed' | 'read-failed',
    detail?: string,
  ): void {
    const key = `${String(rule.id ?? rule.name)}::${cause}`;
    if (this.fieldRuleWarned.has(key)) return;
    this.fieldRuleWarned.add(key);
    this.logger?.warn?.(
      '[sharing-rule] active field-recipient rule grants NOBODY — its recipient column cannot be read as ' +
        'users (logged once per rule per process). The rule must name a field of the shared object that ' +
        'exists and holds users (a user field, or a lookup to sys_user); fix the field name or set active: false',
      {
        rule: rule.name ?? rule.id,
        object: rule.object_name,
        recipientType: rule.recipient_type,
        field: rule.recipient_id,
        cause,
        ...(detail ? { error: detail } : {}),
      },
    );
  }

  /**
   * [#15072] Whom a whole-rule pass wants a grant for on each record it
   * matches: the one place the rule-wide and the per-record kinds meet. A
   * rule-wide recipient expands exactly once per rule here; a `field` rule's
   * are the users each matched row's own column names.
   */
  private async desiredGrantsForRule(rule: SharingRuleRow, pass: RuleEvaluationPass): Promise<DesiredRecipients> {
    if (rule.recipient_type === 'field') {
      return { everyone: null, ofRow: (row) => new Set(this.recipientsNamedOnRecord(rule, row)) };
    }
    if (sharesWithinRecordCompany(rule)) return this.recipientsByCompany(rule, pass);
    const everyone = new Set(await this.expandRecipient(rule, pass));
    return { everyone, ofRow: () => everyone };
  }

  /**
   * The RULE-WIDE recipient expansion — "the one switch that decides"
   * (`bu-tree-recompute.ts`), answered once per rule per pass.
   *
   * [#15072] `field` is deliberately NOT a case here, and asking for it is an
   * error rather than an empty answer. A `field` recipient (maintainer ruling
   * 2026-09-02 on #14103, B) is the user or users a column on EACH MATCHED
   * RECORD names, so it has no rule-wide expansion at all — and answering `[]`
   * (what the `queue` fallthrough below would have done) is precisely how a
   * rule-wide caller turns "per record" into "nobody": the pass would then
   * revoke every grant, and `revokeRuleGrantsForRetiredRecipients` would
   * retire every recipient. The three callers each decide explicitly: a
   * caller with a record in hand goes through {@link expandRecipientForRecord};
   * the whole-rule pass reads each matched row's own ({@link desiredGrantsForRule});
   * the recipient-axis revoke declines `field` at its door. Reaching this
   * throw is a programming error, and it is loud so that it stays one.
   */
  private async expandRecipient(rule: SharingRuleRow, pass: RuleEvaluationPass = {}): Promise<string[]> {
    if (rule.recipient_type !== 'field' && this.sharesWithNobody(rule)) return [];
    if (rule.recipient_type === 'field') {
      // The card: #15072. Kept out of the string — a runtime message reaches
      // readers who cannot resolve a tracker id (check:doc-authoring).
      throw new Error(
        `[sharing-rule] rule '${rule.name ?? rule.id}' has a field recipient, which expands per RECORD — ` +
          'there is no rule-wide expansion to answer',
      );
    }
    // [ADR-0117 D6] Nor has a rule that shares only within the record's company: {@link recipientsByCompany}.
    if (sharesWithinRecordCompany(rule)) {
      throw new Error(
        `[sharing-rule] rule '${rule.name ?? rule.id}' shares only within the record's company, so whom it reaches ` +
          'depends on the record: there is no rule-wide expansion to answer',
      );
    }
    const team = new TeamGraphService({
      engine: this.engine,
      organizationId: rule.organization_id ?? null,
    });
    if (rule.recipient_type === 'user') return [rule.recipient_id];
    if (rule.recipient_type === 'team') return team.expandUsers(rule.recipient_id);
    if (rule.recipient_type === 'business_unit') {
      // [#7807] EXACTLY ONE unit's members — no subtree descent. The spec
      // (`ShareRecipientType`), the lint red-line table and ADR-0057 D5 all
      // declare this kind as "exactly one business unit's members (no
      // subtree)"; this branch used to call `expandUsers`, the SAME subtree
      // walk `unit_and_subordinates` below uses, so the two kinds differed
      // only in their comments and a rule anchored at a division silently
      // reached every department and office beneath it.
      //
      // ⛔ Do not "simplify" this back into a shared call with the branch
      // below. The two widths are the contract: `unit_and_subordinates` is
      // the strictly WIDER grant of the pair, and it is only wider while this
      // one stays narrow.
      const dept = new BusinessUnitGraphService({
        engine: this.engine,
        organizationId: rule.organization_id ?? null,
        teamGraph: team,
      });
      const members = await dept.expandUnitMembers(rule.recipient_id);
      this.warnOnEmptyUnitExpansion(rule, members);
      return members;
    }
    if (rule.recipient_type === 'position') {
      // [commit 04d03c3a0] A DEACTIVATED position confers NOTHING — checked before the
      // expansion, not after it, so the rule's desired grant set is empty and
      // the reconcilers' existing revoke-the-remainder branches retract what it
      // already materialised. See {@link positionConfersAccess}.
      if (!(await this.positionConfersAccess(rule.recipient_id, pass))) {
        return [];
      }
      // ADR-0090 D3 — positions are flat; expand holders via the platform
      // assignment table (source of truth, ADR-0057 D4) ∪ the better-auth
      // membership string (transition window).
      const positionGraph = new PositionGraphService({
        engine: this.engine,
        organizationId: rule.organization_id ?? null,
        teamGraph: team,
      });
      return positionGraph.expandPositionUsers(rule.recipient_id, rule.organization_id ?? undefined);
    }
    if (rule.recipient_type === 'unit_and_subordinates') {
      // ADR-0057 D5 (finalized by ADR-0090 D3) — hierarchy widening is
      // re-homed onto the BUSINESS-UNIT subtree: the unit named by
      // `recipient_id` plus every descendant unit's members. The former
      // position-tree walk queried a `parent` column that never existed.
      //
      // This is the WIDE half of the pair (#7807) and keeps the subtree walk
      // unchanged — `expandUsers` is the contract's descendant expansion.
      const dept = new BusinessUnitGraphService({
        engine: this.engine,
        organizationId: rule.organization_id ?? null,
        teamGraph: team,
      });
      const members = await dept.expandUsers(rule.recipient_id);
      this.warnOnEmptyUnitExpansion(rule, members);
      return members;
    }
    if (rule.recipient_type === 'queue') {
      // [ADR-0142 D7] The queue's members in the rule's organization, through
      // the one expander every queue consumer reads. Grants are materialised
      // per member and recomputed when membership moves (`queue-hooks.ts` and
      // the two recompute modules' look-through). ⛔ This grants the rule's
      // matched records to the queue's people; it confers no sitting-record
      // access, which is the access path's (`SharingService`).
      //
      // [#29604] `onFailedRead: 'refuse'` (D2 as amended): this set is diffed
      // against the grants the rule holds, so a failed member read answering
      // "nobody" would revoke every member's grant on an outage. The refusal
      // throws before any diff, and each recompute's caller keeps the rule's
      // grants and warns (#29362), as for a team or position recipient.
      const queues = this.ownershipQueues?.();
      if (!queues) return [];
      const callerPackageId = await this.queueRecipientCaller(rule);
      return queues.expandMembers(rule.recipient_id, rule.organization_id ?? null, {
        onFailedRead: 'refuse',
        ...(pass.onFailedLedgerRead ? { onFailedLedgerRead: pass.onFailedLedgerRead } : {}),
        ...(callerPackageId ? { callerPackageId } : {}),
      });
    }
    return [];
  }

  /**
   * [ADR-0150 D3, child E4] A DECLARED rule's queue recipient is a reference
   * written inside the rule's package P, so it resolves from P through the
   * shared resolver: P's own queue, else the unique holder in P's declared
   * dependency closure (plus `sys`), else a refusal naming every holder —
   * never a holder outside the closure, and never an environment-authored
   * registry item (D3 (a)). A name no registry item holds passes on: the
   * queue service then answers an organization's own `sys_queue` row, as
   * before.
   *
   * A refusal throws, like the queue service's own refusals under
   * `onFailedRead: 'refuse'`: each recompute's caller keeps the rule's grants
   * and says so, rather than revoking them on an answer nobody could pick.
   *
   * Otherwise it answers P, the caller package the queue read passes on
   * (`callerPackageId`, the contract's `OwnershipQueueCallerPackage`), so the
   * queue service resolves the name from P too: a name P's closure reaches
   * once resolves to that holder even when an unrelated package also declares
   * it. `null` for an organization-authored rule, or where no registry can
   * answer `(package, name)`: the read is environment-wide, as before. The
   * check stays ahead of the read on purpose: a queue service written before
   * the key reads environment-wide and would otherwise serve a holder outside
   * P's reach — stricter after the check, never looser.
   */
  private async queueRecipientCaller(rule: SharingRuleRow): Promise<string | null> {
    if (!isDeclaredSharingRule(rule)) return null;
    const registry = (this.engine as { registry?: unknown }).registry;
    if (!isPackageScopedRegistry(registry)) return null;
    const declared = await this.declaredRuleNamed(rule.name);
    if (!declared?.packageId) return null;
    // Over the holders the listing serves: a disabled package holds nothing
    // here, so P whose one reachable holder is disabled is refused, naming
    // every holder still served as outside its closure (never served the
    // disabled one, never an unrelated one).
    const resolution = resolvePackageScopedName(listedHoldersView(registry), {
      type: 'queue',
      name: rule.recipient_id,
      callerPackageId: declared.packageId,
    });
    if (resolution.status !== 'refused') return declared.packageId;
    reportRefusedDeclaration(this.logger, this.queueRecipientRefusalsReported, resolution);
    throw new PackageScopedNameRefusedError(resolution);
  }

  /**
   * [ADR-0150 D3] The package a rule's queue recipient is read from: the
   * declared rule's package, or `null` (an organization-authored rule, a name
   * no declaration answers, or a registry that cannot answer `(package,
   * name)`). For a look-through that only asks what the queue holds — never a
   * read that grants: those go through {@link queueRecipientCaller}, which
   * also refuses a recipient outside the package's reach.
   */
  async queueRecipientPackageOf(rule: SharingRuleRow): Promise<string | null> {
    if (rule.recipient_type !== 'queue' || !isDeclaredSharingRule(rule)) return null;
    if (!isPackageScopedRegistry((this.engine as { registry?: unknown }).registry)) return null;
    try {
      return (await this.declaredRuleNamed(rule.name))?.packageId ?? null;
    } catch (err) {
      if (err instanceof PackageScopedNameRefusedError) return null; // a rule name two packages declare is served to nobody
      throw err;
    }
  }

  /**
   * [#14547] An ACTIVE business-unit rule that expands to NOBODY says so.
   *
   * This is the half of #14547 that is independent of any screen. The reported
   * failure was not merely that the expansion was empty — it was that nothing
   * anywhere recorded it: the rule was accepted (201), stayed `active: true`,
   * materialised zero `sys_record_share` rows and logged nothing, so the only
   * observable was "the right people cannot see the record", arbitrarily far
   * from the cause and indistinguishable from a criteria mistake, a
   * permission-set mistake or a UI bug.
   *
   * It also covers the case the screens deliberately leave empty: a rule
   * stamped with an organization whose unit AND membership rows were both
   * seeded expands to nobody, because an org-less membership row is of unknown
   * tenancy and is not a member of an org-scoped rule
   * ({@link BusinessUnitGraphService} → `memberScope`). Failing closed is the
   * right answer; failing closed in silence is not.
   *
   * Both business-unit recipient kinds route here, and only they: a `user`
   * recipient cannot be empty, and `team` / `position` / `queue` have their own
   * reasons for an empty set that this issue did not measure. ⛔ Do not widen
   * this into "warn whenever any recipient expands to zero" without measuring
   * those — an empty `queue` is a queue nobody staffs yet (ADR-0142 D2: an
   * empty expansion is a fact, not a fault), and a `field` rule's empty
   * column is a legitimate state (an unassigned record shares with nobody,
   * #15072), not a misconfiguration.
   *
   * Named completely: the rule, the object, the recipient kind, the unit, the
   * organization, and the causes worth checking first. Once per rule per
   * process ({@link emptyUnitExpansionSeen}).
   */
  private warnOnEmptyUnitExpansion(rule: SharingRuleRow, users: readonly string[]): void {
    if (users.length > 0) return;
    if (rule.active === false) return;
    const key = `${String(rule.id ?? rule.name)}::${String(rule.recipient_id ?? '')}`;
    if (this.emptyUnitExpansionSeen.has(key)) return;
    this.emptyUnitExpansionSeen.add(key);
    this.logger?.warn?.(
      '[sharing-rule] active business-unit rule expands to NO recipients — nobody sees a record ' +
        'through it now (logged once per rule per process). Check that the business ' +
        'unit exists and is active, that its `sys_business_unit_member` rows are within their ' +
        '`effective_from` / `effective_to` dates, and that they carry the same ' +
        'organization_id as the rule — membership rows written by seed replay or by an elevated ' +
        'system write are not organization-stamped, and are not members of an org-scoped rule',
      {
        rule: rule.name ?? rule.id,
        object: rule.object_name,
        recipientType: rule.recipient_type,
        businessUnit: rule.recipient_id,
        organization: rule.organization_id ?? null,
      },
    );
  }

  /**
   * [commit 04d03c3a0] Does `positionName` still CONFER access? Memoised for
   * the pass; the extra read is accepted.
   *
   * Maintainer ruling, 2026-08-15, verbatim:
   *
   * > Access-conferring paths filter deactivated positions; addressing paths
   * > do not.
   *
   * A sharing rule is an access-conferring path. The grant is authored on the
   * RULE, which is why the position here reads like a directory selector — but
   * what the rule produces is a `sys_record_share`, and a record share is
   * access. The `deactivate_position` dialog promises, unqualified, that "users
   * keep their assignment but the position stops granting permissions until
   * re-activated"; #8613 made that true at the authorization DERIVATION seam
   * (`resolveAuthzContext`), and a sharing rule reaches users by a second road
   * that never passes it.
   *
   * ⛔ The filter lives HERE, at the call site, and must never move down into
   * `PositionGraphService.expandPositionUsers`. That helper answers "who holds
   * position P" — an ADDRESSING question, whose other consumers the same ruling
   * deliberately leaves unfiltered: approval ROUTING, where dropping the
   * holders is fail-OPEN (a step routing to nobody), and plugin-security's
   * write gates / blast-radius reads, where dropping a deactivated row makes a
   * refused binding permitted and narrows a delegate's boundary — access
   * WIDENING, the opposite of this change. Both are #8613 carve-outs.
   */
  private async positionConfersAccess(
    positionName: string,
    pass: RuleEvaluationPass,
  ): Promise<boolean> {
    if (!positionName) return true; // nothing to read; the expansion answers [] anyway
    const memo = (pass.positionActive ??= new Map<string, boolean>());
    const seen = memo.get(positionName);
    if (seen !== undefined) return seen;
    const verdict = await this.readPositionActive(positionName, pass.onFailedLedgerRead);
    memo.set(positionName, verdict);
    return verdict;
  }

  /**
   * [ADR-0131 D3, ADR-0126 §4] Whether the activation ledger leaves
   * `positionName` switched on — the one place a position's deactivation lives
   * (ADR-0126 §3 regime C, as ADR-0131 D6 amends it), read exactly as the
   * authorization resolver reads it (`readDisabledCatalogNames`,
   * `@objectstack/core`): a `position` row of that name whose `active` reads
   * false (a driver `0` included) switches it off; no row means ACTIVE. The
   * `sys_position` row's `active` is not read — the resolver reads no catalog
   * row, so a flag there switches nothing.
   *
   *  1. **A name with no ledger row is untouched.** Position names reach a
   *     rule through `sys_member.role` too (ADR-0057 D4's transition source),
   *     and a name no catalog holds has nothing to switch off — the same names
   *     the resolver leaves alone. Only a row that really reads off revokes.
   *  2. **The verdict is deployment-wide.** The ledger carries no tenant
   *     column, so a switched-off position is off in every organization, as it
   *     is for the resolver; the rule's organization does not choose a row.
   *  3. **A failed read still grants.** A composition that registers no ledger
   *     object is not read at all; on one whose ledger table was never
   *     provisioned a query failure is indistinguishable from that here. Revoking every position share because a read threw is
   *     the mass revocation "absence means active" exists to avoid. Under
   *     `onFailedLedgerRead: 'refuse'` it rejects instead, which revokes
   *     nothing either and tells the caller so.
   */
  private async readPositionActive(positionName: string, onFailedLedgerRead?: FailedLedgerReadAnswer): Promise<boolean> {
    // A composition that registers no ledger object holds no row: the read is
    // not issued, as the resolver's own `ledgerUnregistered` check decides.
    const registry = (this.engine as { registry?: { getObject?: (name: string) => unknown } }).registry;
    if (typeof registry?.getObject === 'function' && !registry.getObject(METADATA_ACTIVATION_TABLE)) return true;
    try {
      const rows = await this.engine.find(METADATA_ACTIVATION_TABLE, {
        filter: { metadata_type: 'position', name: positionName },
        fields: ['metadata_type', 'name', 'active'],
        limit: 1,
        context: SYSTEM_CTX,
      });
      const row = Array.isArray(rows) ? (rows[0] as { active?: unknown } | undefined) : undefined;
      return !(row !== undefined && (row.active === false || row.active === 0));
    } catch (err: any) {
      if (onFailedLedgerRead === 'refuse') throw new ActivationLedgerUnreadError('position', [positionName], err);
      this.logger?.warn?.(
        `[sharing-rule] ${METADATA_ACTIVATION_TABLE} read failed — position treated as ACTIVE for this pass`,
        { position: positionName, error: err?.message },
      );
      return true;
    }
  }

  /**
   * [#14754] Materialise ONE rule grant, absorbing the engine's organization
   * refusal so the pass survives it.
   *
   * ## The defect this closes, and which half of it is the security half
   *
   * `sys_record_share` is tenant-scoped in the #13491 ledger (commit 3f64fe6c6), so on a
   * walled install an organization-less system insert on it is refused loudly
   * with {@link SYSTEM_WRITE_ORGANIZATION_REQUIRED_CODE}. `SharingService.grant`
   * resolves the organization on every path that can; a rule whose sweep
   * carries no tenant (a {@link DeploymentWideSharingRule}) materialising
   * onto an organization-less record resolves none, and meets the refusal.
   *
   * Without this catch the refusal propagated out of the reconcile loop and
   * that rule's pass ABORTED mid-loop. The grants already written stayed; the
   * remaining grants — and **the stale-row revocations of that pass** — did
   * not happen. The revocation half is the security-relevant one: a stale
   * over-grant of that rule persisted across every pass that met the same
   * record, and that record kept aborting the pass until it was repaired.
   *
   * ## Why the catch is narrow, and must stay narrow
   *
   * ONLY the engine's organization refusal is absorbed — recognised through
   * the engine's own {@link isSystemWriteOrganizationRequiredError}; everything
   * else rethrows unchanged. Two reasons, and the second is measured:
   *
   * - A catch-all would swallow real defects — a driver outage, a criteria
   *   bug, a permission failure — and report a pass that "completed" having
   *   written nothing, which is the silence #6783 spent a card removing.
   * - `record-share-organization-stamp.test.ts` DELIBERATELY pins the abort on
   *   the OTHER error a reconcile pass can meet here: the scoped update half
   *   answering `RECORD_NOT_FOUND` (404) for a row stamped with a different
   *   organization. That shape was reviewed on 2026-09-02 and left standing
   *   ("loud beats a wrong count"). Widening this catch to any error would
   *   retire that decision as a side effect, and its three pins are what
   *   notices.
   *
   * Returns `'granted'` when the grant landed, `'refused'` when it was refused —
   * never throws for the refusal, and the caller counts what it is told.
   *
   * [#25549] …and `'internal'` for the one other refusal a pass absorbs: on a
   * public object the grant service admits an `external` member of the
   * record's organization only ({@link isInternalRecipientRefusal}). That
   * recipient is skipped, not counted as refused — the row would never be
   * consulted for it — and the pass reports the skipped half in one line
   * ({@link withInternalHalfNote}). Every other D7 refusal (bypass, owner-less,
   * `controlled_by_parent`, phantom anchor) still aborts the rule's pass.
   */
  private async grantOrAbsorbOrganizationRefusal(
    rule: SharingRuleRow,
    recordId: string,
    recipientId: string,
    run: RulePassRun,
  ): Promise<RuleGrantOutcome> {
    // A rule that may sweep nowhere matched nothing, so it never asks for a
    // grant; refused here too, so no caller can write one around the sweep.
    const context = this.sweepContextOrReport(rule);
    if (!context) return 'refused';
    try {
      await this.whileServed(rule, () => this.sharing.grant(
        {
          object: rule.object_name,
          recordId,
          recipientType: 'user',
          recipientId,
          accessLevel: rule.access_level,
          source: 'rule',
          sourceId: rule.id,
          reason: `rule:${rule.name}`,
        } as any,
        context,
      ));
      run.landed += 1;
      return 'granted';
    } catch (err: any) {
      if (isInternalRecipientRefusal(err)) return 'internal';
      // The grant's unique key: another pass of this rule landed the same grant,
      // and the open transaction reads from a snapshot taken before it (MySQL).
      // The grant stands, so the pass goes on to its withdrawals. With no
      // transaction open the row would have been read, so there it is an error.
      if (isUniqueViolationError(err) && openTransactionKind(this.engine) !== 'none') {
        run.landed += 1;
        return 'granted';
      }
      if (!isSystemWriteOrganizationRequiredError(err)) throw err;
      const refusal = `refused::${recordId}::${recipientId}`;
      if (run.said.has(refusal)) return 'refused';
      // Bounded, as what a pass holds is: past it a later run may repeat a line.
      if (run.said.size < RECONCILE_GROUP_PAIRS) run.said.add(refusal);
      this.logger?.warn?.(
        '[sharing-rule] grant refused by the engine organization rule — counted, pass continues',
        {
          rule: rule.name ?? rule.id,
          object: rule.object_name,
          record: recordId,
          recipient: recipientId,
          code: SYSTEM_WRITE_ORGANIZATION_REQUIRED_CODE,
        },
      );
      return 'refused';
    }
  }

  /** `write`, one grant of `rule`: of a declared rule only while it is served as `rule` says (`declared-rule-gate.ts`). */
  private whileServed<T>(rule: SharingRuleRow, write: () => Promise<T>): Promise<T> {
    if (!isDeclaredSharingRule(rule)) return write();
    let version = this.declarationVersions.get(rule);
    if (version === undefined) this.declarationVersions.set(rule, (version = declarationVersion(rule)));
    const served = async () => (await this.projectionsNow([rule])).some((now) => declarationVersion(now) === version);
    return this.declaredGate.write(rule.name, version, served, write);
  }

  /**
   * Lower the grants among `rows` that stand above `level`, and answer how many
   * grants that was, of the one `rows` is: `1` or `0`. Unlike a grant it
   * can only narrow: it writes no row that is not there.
   */
  private async lowerGrantsAbove(rows: readonly any[], level: unknown): Promise<number> {
    const above = rows.filter((row) => accessLevelRank(row.access_level) > accessLevelRank(level)).map((row) => String(row.id));
    if (above.length === 0) return 0;
    await this.lowerGrants(above, level);
    return 1;
  }

  /**
   * Write `level` onto the grants `grantIds` names that still stand.
   *
   * It writes without reading a grant's level again, and still cannot raise
   * one: every caller names grants that stood ABOVE `level`, and the vocabulary
   * has two levels (`access-level.ts`), so the only level with one above it
   * is the lowest. ⛔ A third level breaks that: this write must then also
   * select on the stored level. `access-level.test.ts` holds the two.
   */
  private async lowerGrants(grantIds: readonly string[], level: unknown): Promise<void> {
    await this.engine.update(
      'sys_record_share',
      { access_level: level, updated_at: new Date().toISOString() },
      { where: { id: { $in: [...grantIds] } }, multi: true, context: SYSTEM_CTX },
    );
  }

  /**
   * [#25549] Put the one-line note on a pass that skipped internal recipients,
   * and log the count once per pass — never once per skipped grant, which on a
   * rule over N records and M staff would be N×M lines of the same fact.
   */
  private withInternalHalfNote(
    rule: SharingRuleRow,
    pass: SharingRuleReconcilePassResult,
    skipped: number,
    run: RulePassRun,
  ): SharingRuleReconcilePassResult {
    if (skipped === 0) return pass;
    const note = internalHalfNote(rule.object_name);
    if (run.said.has(note)) return { ...pass, note };
    run.said.add(note);
    this.logger?.info?.('[sharing-rule] internal recipients skipped on a public object — external recipients only', {
      rule: rule.name ?? rule.id,
      object: rule.object_name,
      skipped,
    });
    return { ...pass, note };
  }

  private async reconcileForRecord(
    rule: SharingRuleRow,
    recordId: string,
    existing: Record<string, unknown>[],
    match: boolean,
    users: string[],
    run: RulePassRun,
  ): Promise<SharingRuleReconcilePassResult> {
    const existingMap: Map<string, any[]> = rowsByGrant(existing, (row) => String(row.recipient_id));

    let created = 0;
    let updated = 0;
    let revoked = 0;
    let refused = 0;
    let skipped = 0;

    if (match) {
      // [#14754] Per grant, exactly as in the whole-rule pass: one recipient the
      // engine's organization rule refuses no longer takes the rest of this
      // record's pass — nor its revoke loop — with it.
      for (const userId of users) {
        const cur = existingMap.get(userId);
        if (run.withdrawOnly) {
          existingMap.delete(userId);
          if (cur) updated += await this.lowerGrantsAbove(cur, rule.access_level);
        } else if (cur) {
          // [#14754] Out of the stale set BEFORE the attempt: a refused level
          // update must leave the desired row standing, never fall through to the revoke loop.
          existingMap.delete(userId);
          if (!isOneRowAt(cur, rule.access_level)) {
            const outcome = await this.grantOrAbsorbOrganizationRefusal(rule, recordId, userId, run);
            if (outcome === 'granted') updated += 1;
            else if (outcome === 'refused') refused += 1;
            else skipped += 1;
          }
        } else {
          const outcome = await this.grantOrAbsorbOrganizationRefusal(rule, recordId, userId, run);
          if (outcome === 'granted') created += 1;
          else if (outcome === 'refused') refused += 1;
          else skipped += 1;
        }
      }
    }
    // Anything still in existingMap is stale (either match=false or
    // user no longer in expanded set).
    for (const stale of existingMap.values()) {
      for (const row of stale) await this.sharing.revoke(row.id, SYSTEM_CTX);
      revoked += 1;
    }

    return this.withInternalHalfNote(rule, {
      ruleId: rule.id,
      matchedRecords: match ? 1 : 0,
      expandedUsers: users.length,
      grantsCreated: created,
      grantsUpdated: updated,
      grantsRevoked: revoked,
      grantsRefused: refused,
    }, skipped, run);
  }

  /**
   * Revoke every grant `scope` names ({@link ruleGrantScope}), one row at a time through the sharing service,
   * page by page in `id` order until a read comes back empty ({@link keysetPages}).
   */
  private async purgeGrants(scope: Record<string, unknown>): Promise<number> {
    let revoked = 0;
    for await (const page of keysetPages(this.systemReadPort(), 'sys_record_share', scope, ['id'])) {
      for (const row of page) {
        await this.sharing.revoke(String(row.id), SYSTEM_CTX);
        revoked += 1;
      }
    }
    return revoked;
  }

  /** Elevated reads with no tenant, for the keyset reads of `sys_record_share`. */
  private systemReadPort(): KeysetReadPort {
    return this.readPortIn(SYSTEM_CTX);
  }

  /** The service's keyset reads, every one made in `context`. */
  private readPortIn(context: ExecutionContext): KeysetReadPort {
    return {
      find: (object, options) => this.engine.find(object, { ...options, context }),
      count: this.keysetCount(context),
      pageSize: this.keysetPageSize,
    };
  }

  /**
   * [#39893] The keyset pager's hook-free count in `context`, the context its
   * pages are read in: the engine's `count`, which runs no `afterFind` hook, so
   * an empty page a hook emptied is told from the end of the read
   * ({@link keysetPages}). `undefined` when the engine has no `count`; the
   * pager then ends on the first empty page.
   */
  private keysetCount(context: ExecutionContext): KeysetReadPort['count'] {
    if (typeof this.engine.count !== 'function') return undefined;
    return (object, options) => this.engine.count!(object, { ...options, context });
  }

  /**
   * Every grant `scope` names, read in `id` order page by page until a read comes back empty
   * ({@link readEveryKeysetPage}), all or nothing: a page that fails rejects the read before
   * the caller diffs or revokes anything. `fields` must name `id`.
   */
  private readRuleGrants(scope: Record<string, unknown>, fields: string[]): Promise<Record<string, unknown>[]> {
    return readEveryKeysetPage(this.systemReadPort(), 'sys_record_share', scope, fields);
  }
}
