// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import {
  resolveAuthzContext,
  isAuthzStoreUnavailableError,
  // [#16013] The ADMISSION posture read is ONE call now: the shared
  // classification owns #13906 decision 1 option A (branded "never registered"
  // stays quiet, every other rejection is the ADR-0112 outage) and reads the
  // posture IN FORCE off the `tenancy` service (ADR-0093 D4/D5: a deployment
  // that REQUESTS `isolated` without the `@objectstack/organizations` runtime is
  // `single` in force). What stays HERE is the wiring fact -- see
  // `resolveAdmissionTenancyPosture` for why this seam's quiet answer is its
  // own argument and not the helper's.
  classifyAdmissionTenancyPosture,
  type TenancyPostureSource,
  // [ADR-0069 · #23287] The auth service's per-user posture computation, bound
  // for the shared key-admission seam; the posture the resolver decides rides
  // the envelope the share-link door reads (`ExecutionContext.authGate`).
  userAuthGateSourceOf,
  // [#23367] The API-key lifecycle policy source, and its branded refusal.
  apiKeyLifecyclePolicySourceOf,
  isApiKeyLifecycleRefusalError,
  type RequestAuthService,
  // [#30237] A write's class (purge → delete, restore/transfer → update): the
  // one mapping plugin-security's write gates read too.
  rlsOperationForVerb,
  credentialUseClientFor,
  runAfterBoot,
  runBesideBoot,
  storedHookRow,
  isServiceNotRegisteredError,
  admittingSessionAsk,
  type ResolvedAuthzContext,
} from '@objectstack/core';
import type { EngineMiddleware, OperationContext } from '@objectstack/objectql';
import { resolveEngineDeleteDispatch, resolveEngineUpdateDispatch } from '@objectstack/objectql';
import type {
  AuthSessionApi,
  IAuthService,
  IHttpRequest,
  IHttpServer,
  IJobService,
  II18nService,
  IMetadataService,
  IObjectQLEngine,
} from '@objectstack/spec/contracts';
import { MULTI_COMPANY_GATE_SERVICE, OWNERSHIP_QUEUE_SERVICE, POSITION_COMPANY_HOLDERS_SERVICE, type IMultiCompanyGate } from '@objectstack/spec/contracts';
// [commit 8e13ca876] The share-link routes' context is the FULL authorization envelope —
// it feeds enforcement (`engine.find`), so it is an `ExecutionContext`, never
// the route-local `ShareLinkExecutionContext`.
import type { ExecutionContext } from '@objectstack/spec/kernel';
// [#8430, extending #8220] The ONE filter-subtree provenance mechanism. This
// middleware is a read-scope merge boundary and stamps the same spec-declared
// mark `plugin-security` and `service-analytics` stamp at theirs — never a
// local flag, never a second spelling of the same idea.
import { markFilterSubtreeProvenance } from '@objectstack/spec/data';
// [#12260] The SANCTIONED renderer for OPERATION-level refusal copy. The
// Operation Message Catalog is the ONE seat for these sentences — its own
// header bars both a package-local string table and a second rendering
// mechanism for a second producer, and commit aa5994e17 landed this middleware's key
// (`record_write_denied`) into it ahead of this consumer half.
import { renderOperationMessage, type ValidationMessageTranslator } from '@objectstack/spec/system';
import {
  SysRecordShare,
  SysSharingRule,
  SysShareLink,
  SysQueue,
  SysQueueMember,
  SysAssignmentCursor,
  SysAssignmentRule,
  SysSharingRuleBackfill,
  SysSharingRulePass,
} from './objects/index.js';
import { SysQueueDetailPage } from './sys-queue.page.js';
import { watchHeldReads } from './held-request-reads.js';
import { positionCompanyHoldersService } from './position-company-holders.js';
import { OwnershipQueueService, specsReadBusinessUnits, type OwnershipQueueEngine } from './ownership-queue-service.js';
import { bindQueueGuards, bindQueueRecipientRecompute, reportShadowedAuthoredQueues } from './queue-hooks.js';
import { bindAssignmentRuleGuards, reportShadowedAuthoredAssignmentRules } from './assignment-rule-hooks.js';
import { SysBusinessUnit, SysBusinessUnitMember } from '@objectstack/platform-objects/identity';
import {
  SharingService,
  type SharingEngine,
  type SharingApprovalReadProbe,
  type SharingSecurityProbe,
  type SharingTenancyProbe,
} from './sharing-service.js';
import {
  SharingRuleService,
  bindDeclaredRuleNameGuard,
  bindSharingRuleActivationReconcile,
  isDeclaredSharingRule,
} from './sharing-rule-service.js';
import {
  prepareDeclaredRuleBackfill,
  reconcileDeclaredRuleReleasedByRow,
  runDeclaredRuleBackfill,
  type DeclaredRuleBackfillPlan,
  type DeclaredRuleBackfillReport,
} from './declared-rule-backfill.js';
import { RulePassProgress, inPassOrder, type RulePassRow } from './rule-pass-progress.js';
import { ShareLinkService } from './share-link-service.js';
import { registerShareLinkRoutes } from './share-link-routes.js';
import { SHAREABLE_OBJECTS_ROUTE, registerShareableObjectsRoutes } from './shareable-objects-routes.js';
import { SharingRulesNotRunningError } from './shareable-objects.js';
import {
  hasRuleHooksByName,
  rebindRuleHooks,
  ruleHooksForOtherObjects,
  bindRuleRestoreRecompute,
  bindRuleCriteriaGuard,
  bindRuleObjectEnforcementGuard,
  bindRuleRecipientGuard,
  bindRuleReferenceGuard,
  RULE_REBIND_TRIGGER_PACKAGE,
} from './rule-hooks.js';
import type { RuleHooksOnOtherObjects } from './rule-hooks-other-objects.js';
import { awaitsCommit, repeatAfterCommit, reportError, runAfterCommit } from './after-commit-repeat.js';
import { againOnLockConflict } from './lock-conflict-retry.js';
import { RULE_PASS_REMEDY, RulePassUnconfirmedError } from './rule-pass-second-reading.js';
import { bindRuleProvenanceStamp, unbindRuleProvenanceStamp } from './sharing-rule-provenance.js';
import { mergeRepeatedManualGrants } from './repeated-manual-grants.js';
import { bindPrimaryBuHooks, backfillPrimaryBu } from './primary-bu-projection.js';
import { bindBusinessUnitTreeRecompute } from './bu-tree-recompute.js';
import { bindCompanyLimitGuard, type CompanyLimitEngine } from './company-limit-guard.js';
import { bindBusinessUnitParentCycleGuard } from './business-unit-parent-cycle-guard.js';
import { bindBusinessUnitReservedIdGuard } from './business-unit-reserved-id-guard.js';
import { bindBusinessUnitPrimaryPeopleDeleteRefusal } from './business-unit-primary-people-delete-refusal.js';
import { bindRecipientMembershipRecompute } from './recipient-membership-recompute.js';
import { bindPositionSwitchRecompute } from './position-switch-recompute.js';
import { ZoneChangeRecompute, type ZoneChangeEngine, type ZoneChangeSettings } from './zone-change-recompute.js';
import {
  PASSED_DATES_INTERVAL_MS,
  PASSED_DATES_JOB_NAME,
  PassedDateRecompute,
  passedDatesJobOutcome,
  type PassedDateEngine,
} from './passed-date-recompute.js';
import { bindRecordShareCascade } from './record-share-cascade.js';
import { createDeclaredSharingRuleSource } from './declared-sharing-rules.js';
import { DeclaredSourceFollow, type DeclaredSourceFollowDeps } from './declared-source-follow.js';
import { normalizeTenancyPosture, postureEnforcesWall, type TenancyPosture } from '@objectstack/spec/security';
import { inProcessSessionReadInput } from '@objectstack/types';
import type { ShareLinkLabelI18n, ShareLinkLabelProtocol, ShareLinkShapeSecurity } from '@objectstack/types';
import { backfillStoredDeclarationPackagesAtBoot } from './stored-declaration-package-backfill.js';
import { registeredObjectNames, reportInertShareGrantHolders, shareGrantRegistrationRefusal } from './share-arm-boot.js';
import { reportPrimaryRecordArmAtBoot } from './primary-record-read-arm.js';
import { reportPrivateObjectsWithoutReadableOwner } from './private-object-owner-report.js';
import { reconcileAdjustedDefaultVisibilityAtBoot, type AdjustedVisibilityRegistry } from './adjusted-default-visibility-reconcile.js';
import { OwnedObjectBypassError } from './bypass-objects.js';
import { reportUnitRowStorageAtBoot, storesUnitRows } from './unit-row-storage.js';
import { installHierarchy, type InstalledHierarchy } from './hierarchy/hierarchy-wiring.js';
import type { GuardableEngine } from './hierarchy/manager-chain-org-gate.js';
import { followMutations, RecordUnitBinding } from './record-unit-binding.js';
import { reportUnservedUnitRules, scheduleUnitRowUpkeep, UNIT_ROW_UPKEEP_JOB_NAME, UnitRowUpkeep } from './unit-row-upgrade.js';
import { CallerUnits } from './caller-units.js';
import { OWN_SHARE_READ_OBJECT, ownShareRead } from './own-share-read.js';
import { UNIT_GRANTS_SERVICE, UnitGrantReader, type UnitGrantsService } from './unit-grant-reader.js';

/**
 * One page of the boot's organization enumeration. A PAGE size, not a cap: the
 * walk reads until a short page, so every organization is served — an
 * organization left out of the scopes would not only go unserved, the boot's
 * orphaned-grant sweep would revoke its declared rules' grants.
 */
const DECLARED_RULE_ORGANIZATION_PAGE = 500;

/**
 * [ADR-0131 D2] The scopes declared sharing rules are served in
 * (`SharingRuleService.setDeclaredRuleScopes`): exactly one organization-less
 * scope under `single`, and under a wall EVERY organization, read by a keyset
 * walk on `id` until a short page — short as READ, never as kept: a page that
 * came back full is followed, whatever it held. These are the passes the
 * retired seeder made, as reads (#10103).
 *
 * `null` when the enumeration failed at any page, or a page answered a row
 * whose `id` the walk cannot read: an unreadable `sys_organization` means "we
 * do not know", never "there are no tenants" — and never a partial list,
 * because the scopes decide which name-keyed grants the boot sweep keeps. The
 * caller marks the scopes UNKNOWN
 * (`SharingRuleService.setDeclaredRuleScopesUnknown`): no declared rule is
 * served, and no declared rule's grant is revoked.
 */
export async function resolveDeclaredRuleScopes(
  engine: any,
  posture: TenancyPosture,
  logger?: { warn?: (m: string, meta?: any) => void },
): Promise<Array<string | null> | null> {
  if (!postureEnforcesWall(posture)) return [null];
  const ids: string[] = [];
  let after: string | undefined;
  for (;;) {
    let rows: any;
    try {
      rows = await engine.find('sys_organization', {
        ...(after === undefined ? {} : { where: { id: { $gt: after } } }),
        fields: ['id'],
        orderBy: [{ field: 'id', order: 'asc' }],
        limit: DECLARED_RULE_ORGANIZATION_PAGE,
        context: { isSystem: true },
      });
    } catch (e: any) {
      logger?.warn?.('SharingServicePlugin: could not enumerate organizations — declared sharing rules ' +
        'are served in NO organization until the next boot, and no declared rule\'s grant is revoked ' +
        'meanwhile (the standing grants keep answering). Remedy: restore read access to sys_organization ' +
        'and restart.', { error: e?.message, read: ids.length });
      return null;
    }
    const read: any[] = Array.isArray(rows) ? rows : [];
    const page = read
      .map((r: any) => r?.id)
      .filter((id: unknown): id is string => typeof id === 'string' && id !== '');
    // A row without a readable id is a failed read, not a shorter page: judged
    // on the kept ids, a full page holding one would end the walk early and
    // answer the partial list this function never answers.
    if (page.length !== read.length) {
      logger?.warn?.('SharingServicePlugin: sys_organization answered a row with no readable id — declared ' +
        'sharing rules are served in NO organization until the next boot, and no declared rule\'s grant is ' +
        'revoked meanwhile (the standing grants keep answering). Remedy: give every sys_organization row ' +
        'its id and restart.', { read: ids.length });
      return null;
    }
    ids.push(...page);
    if (read.length < DECLARED_RULE_ORGANIZATION_PAGE) return ids;
    after = page[page.length - 1];
  }
}

/** The request's headers as the Web `Headers` the session read takes. */
function webHeadersOf(req: IHttpRequest): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers ?? {})) {
    if (value == null) continue;
    headers.set(name, Array.isArray(value) ? value.join(',') : String(value));
  }
  return headers;
}

/**
 * The id of the organization a `sys_organization` insert just created. Read
 * from the write's result first and its input second, because an insert that
 * lets the engine mint the id carries none on the way in. Returns `undefined`
 * rather than guessing — the caller refuses to serve declared rules
 * organization-less on a walled deployment, which is the point.
 */
function createdOrganizationId(opCtx: any): string | undefined {
  const candidates = [
    opCtx?.result?.id,
    Array.isArray(opCtx?.result) ? opCtx.result[0]?.id : undefined,
    opCtx?.data?.id,
    opCtx?.doc?.id,
    opCtx?.record?.id,
    opCtx?.id,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c !== '') return c;
  }
  return undefined;
}

/**
 * [#44727] The kernel service through which a host that owns the HTTP socket
 * for a kernel with no HTTP server of its own (a hosted environment kernel)
 * mounts this package's HTTP doors: `GET /api/v1/sharing/shareable-objects`.
 * The route registered is the one {@link SharingServicePlugin} mounts on its
 * own kernel's HTTP server, bound to the same kernel's services (auth, data
 * engine, tenancy, the sharing-rule service) and read per request. The
 * share-link routes are not among them: `registerShareLinkRoutes` decides
 * those, and the runtime dispatcher serves them on a host.
 */
export const SHARING_HTTP_DOORS_SERVICE = 'sharing-http-doors';

/** What {@link SHARING_HTTP_DOORS_SERVICE} carries. */
export interface SharingHttpDoors {
  /** Register every sharing door on `http`, bound to the registering kernel. */
  mount(http: IHttpServer): void;
}

export interface SharingPluginOptions {
  /**
   * Extra object names that bypass record sharing. An entry bypasses only an
   * object with no owner field (`owner_id`): on an object that has an owner,
   * whatever its sharing model, it removes no row scoping, and a kernel whose
   * entries name an owned object registered at boot is refused
   * (`bypass-objects.ts`). The entry opens the object to external members as
   * well: they need no row rule there.
   */
  bypassObjects?: string[];
  /**
   * Disable the public share-link REST routes. The `IShareLinkService`
   * is always registered (other services may depend on it); only the
   * HTTP surface is suppressed.
   */
  registerShareLinkRoutes?: boolean;
  /**
   * Base path for the share-link REST surface. Defaults to
   * `/api/v1/share-links`.
   */
  shareLinkBasePath?: string;
}

/**
 * [#2926 ③] Boot backfill: rule grants are materialized by the write hooks,
 * and this pass covers the rows those hooks did not reach.
 *
 * [#13533] It was originally written for seed rows, which are written with
 * `isSystem` and which the hooks used to skip — so a fresh deploy's seed data
 * carried no `sys_record_share` rows until each record was touched at runtime.
 * That skip is gone (see the retirement note in `rule-hooks.ts`), and this pass
 * is still owed: rows written while a rule was inactive or before its hooks
 * were bound are unreached by any hook, and this is the only pass that PURGES
 * a deactivated rule's grants (#4433).
 *
 * Reconcile every rule once per boot: `evaluateRule` is idempotent
 * (diff-based grant/update/revoke), so repeated boots are no-ops.
 * Best-effort per rule — one broken rule must not block startup or its
 * siblings. Returns the number of rules successfully reconciled. A rule whose
 * grants could not be confirmed is reported by the pass itself, on the rule
 * service's own logger; `logger` here carries every other failure.
 *
 * [#4433] Callers must pass EVERY rule, not just the active ones. This pass is
 * the last line of defence for withdrawal: `evaluateRule` purges the grants of
 * a rule it finds inactive, so an inactive rule in this list is what turns a
 * restart into a repair. Handed only active rules — as it was — the pass could
 * physically never revoke anything a deactivated rule had left behind, which
 * is why the #4433 repro survived a full restart with the rule reading
 * `active: false` and the grant still answering.
 *
 * With `passes` (`rule-pass-progress.ts`) a rule whose pass a stopped process
 * left unfinished goes first and goes on from where it stood, and the others
 * follow, the one reconciled longest ago first. `resumed` names each rule that
 * went on: the records before its place were not read by this pass, so the
 * caller owes it a whole one, which need not hold the start.
 */
export async function backfillRuleGrants(
  ruleService: SharingRuleService,
  rules: Array<{ id?: string; name?: string }>,
  logger?: { info?: (msg: string, meta?: any) => void; warn?: (msg: string, meta?: any) => void },
  options: { passes?: RulePassProgress; shouldStop?: () => boolean; resumed?: (rule: string) => void } = {},
): Promise<number> {
  const start = Date.now();
  let reconciled = 0;
  const { passes, shouldStop, resumed } = options;
  const keyOf = (rule: { id?: string; name?: string }): string => (rule.id ?? rule.name) as string;
  let rows: ReadonlyMap<string, RulePassRow> = new Map();
  try {
    if (passes && rules.length > 0) rows = await passes.rows();
  } catch (err: any) {
    logger?.warn?.('SharingServicePlugin: could not read where the last boot\'s rule backfill stood — every rule starts again', {
      error: err?.message,
    });
  }
  // [ADR-0131 D2] A declared rule under a wall is listed once per organization,
  // every projection under its one id, and `evaluateRule(id)` reconciles all of
  // them in one pass across the organizations — so each id is evaluated once,
  // and the pass's query count grows with pages of rows, not organizations.
  const evaluated = new Set<string>();
  for (const rule of inPassOrder(rules, keyOf, rows)) {
    if (shouldStop?.()) break;
    const key = keyOf(rule);
    if (evaluated.has(key)) continue;
    evaluated.add(key);
    try {
      await ruleService.evaluateRule(key, { isSystem: true } as any, passes && { onResumed: () => resumed?.(key) });
      reconciled += 1;
    } catch (err: any) {
      if (err instanceof RulePassUnconfirmedError) continue; // already reported, naming the rule and the remedy
      logger?.warn?.('SharingServicePlugin: boot rule backfill failed for rule', {
        rule: rule.name ?? rule.id,
        error: err?.message,
      });
    }
  }
  if (rules.length > 0) {
    logger?.info?.('SharingServicePlugin: boot rule backfill done', {
      // Distinct rules; `projections` counts a declared rule once per organization it is served in.
      rules: evaluated.size,
      projections: rules.length,
      reconciled,
      ms: Date.now() - start,
    });
  }
  // [#3929 follow-up] One aggregate line for the legacy criteria-less rules
  // the pass just walked (each also warned once, above, via the per-rule
  // dedup): the operator-facing summary of what is under-sharing and why.
  const inert = ruleService.inertRuleNames;
  if (inert.length > 0) {
    logger?.warn?.(
      'SharingServicePlugin: rule(s) with no usable criteria are matching NO records — their ' +
        'grants are revoked on reconcile (ADR-0049). Fix the criteria or set active: false.',
      { count: inert.length, rules: inert },
    );
  }
  return reconciled;
}

/**
 * [#3865] Boot backfill: normalise stored `access_level: 'full'` rows to
 * `'edit'` on `sys_sharing_rule` and `sys_record_share`.
 *
 * `full` was declared "Full Access (Transfer, Share, Delete)" but no code path
 * granted any of those verbs because of it — both enforcement gates matched
 * `access_level in ('edit','full')`, so it was byte-equivalent to `edit`
 * (ADR-0078 declared-but-unenforced). Having retired it from the authoring
 * surface, this closes the loop on rows already persisted.
 *
 * **Behaviour-preserving by construction**: the two levels were already
 * equivalent, so no principal gains or loses access. Contrast the OWD
 * `sharingModel: 'full'` retirement (ADR-0090 D4), which changed posture and
 * therefore had to be delegated to the author rather than auto-migrated.
 *
 * Writes with `isSystem` so the provenance stamp hook treats this as the
 * package door, not an admin edit — a package-seeded rule must NOT come out of
 * this marked `customized`, or the seeder would stop updating it forever
 * (#2909 T1).
 *
 * Best-effort and idempotent: a missing table or a failed row is logged and
 * skipped, never fatal to boot, and a second run finds nothing to do.
 */
export async function backfillRetiredAccessLevels(
  engine: SharingEngine,
  logger?: { info?: (msg: string, meta?: any) => void; warn?: (msg: string, meta?: any) => void },
): Promise<{ rules: number; shares: number }> {
  const BATCH = 500;
  const SYS = { isSystem: true, positions: [], permissions: [] } as any;
  const counts = { rules: 0, shares: 0 };

  const normalizeObject = async (object: 'sys_sharing_rule' | 'sys_record_share'): Promise<number> => {
    let migrated = 0;
    // Re-query per batch rather than paginating: each pass mutates the very
    // predicate it selects on, so offsets would skip rows. Bounded by a
    // no-progress break so a silently-failing update can't spin forever.
    for (;;) {
      const rows = await engine.find(object, {
        where: { access_level: 'full' },
        fields: ['id'],
        limit: BATCH,
        context: SYS,
      });
      const batch = Array.isArray(rows) ? rows : [];
      if (batch.length === 0) break;

      let updatedThisPass = 0;
      for (const row of batch) {
        const id = (row as any)?.id;
        if (!id) continue;
        try {
          await engine.update(object, { id, access_level: 'edit' }, { context: SYS });
          updatedThisPass += 1;
        } catch (err: any) {
          logger?.warn?.('SharingServicePlugin: access-level backfill failed for row', {
            object,
            id,
            error: err?.message,
          });
        }
      }
      migrated += updatedThisPass;
      if (updatedThisPass === 0) {
        logger?.warn?.('SharingServicePlugin: access-level backfill made no progress — stopping', {
          object,
          remaining: batch.length,
        });
        break;
      }
    }
    return migrated;
  };

  await Promise.all((['sys_sharing_rule', 'sys_record_share'] as const).map(async (object) => {
    try {
      const migrated = await normalizeObject(object);
      if (object === 'sys_sharing_rule') counts.rules = migrated;
      else counts.shares = migrated;
    } catch (err: any) {
      // Table absent (plugin loaded without its objects) or driver refusing the
      // filter — never fatal, the gates still honour `full` meanwhile.
      logger?.warn?.('SharingServicePlugin: access-level backfill skipped', {
        object,
        error: err?.message,
      });
    }
  }));

  if (counts.rules > 0 || counts.shares > 0) {
    logger?.info?.("SharingServicePlugin: normalised retired access_level 'full' → 'edit'", counts);
  }
  return counts;
}

/**
 * SharingServicePlugin — registers `sys_record_share`, the `sharing`
 * service, and the engine middleware that enforces
 * `object.sharingModel`.
 *
 * Enforcement is opt-in per object:
 *
 *   - `sharingModel: 'private'` → reads filtered to `(owner_id == me) OR
 *     (record explicitly shared with me)`. Writes require ownership or
 *     an `edit` share.
 *   - `sharingModel: 'public_read'` → reads unrestricted; writes gated as
 *     above (typical "everyone can see, only owner can edit").
 *   - any other value (or no value) → no enforcement. This keeps
 *     existing CRM behaviour identical until admins explicitly enable
 *     sharing on a per-object basis.
 *
 * @example
 * ```ts
 * import { SharingServicePlugin } from '@objectstack/plugin-sharing';
 *
 * kernel.use(new SharingServicePlugin());
 *
 * // Mark an object private — middleware enforces from this point on.
 * defineObject({
 *   name: 'account',
 *   sharingModel: 'private',
 *   fields: { owner_id: Field.lookup('sys_user'), ... },
 * });
 * ```
 */
export class SharingServicePlugin implements Plugin {
  name = 'com.objectstack.service.sharing';
  version = '1.0.0';
  type = 'standard' as const;
  dependencies = ['com.objectstack.engine.objectql'];

  private readonly options: SharingPluginOptions;
  private service?: SharingService;
  private ruleService?: SharingRuleService;
  private linkService?: ShareLinkService;
  /** Resolved once in `kernel:ready`; reused by the `kernel:bootstrapped` backfills. */
  private engine?: SharingEngine;
  /**
   * [ADR-0142 D1] The ownership-queue service, constructed and registered in
   * `init` — before any `kernel:ready` handler runs — so the engine's boot
   * refusal for a stack declaring `queues` / `assignmentRules` finds it. It
   * reaches the engine lazily, at use.
   */
  private queues?: OwnershipQueueService;

  /**
   * [#4433] Has the `kernel:bootstrapped` rule-grant backfill finished?
   *
   * This is the real question the rule-write trigger needs to answer before it
   * decides to skip a reconcile — "is the boot pass going to cover this write
   * anyway?" It used to ask `session.isSystem` instead, which is a different
   * question with a very different answer: `SharingRuleService.defineRule`
   * writes `sys_sharing_rule` with SYSTEM_CTX **always** (it must, to reach a
   * platform table the sharing middleware otherwise gates), so every runtime
   * authoring write — including `POST /sharing/rules` with `active: false` —
   * looked exactly like boot seeding and was skipped. That is the whole of
   * #4433's first half: deactivation returned 200, and nothing reconciled.
   */
  private ruleGrantsBootReconciled = false;

  /**
   * The declared-rule backfill started on `kernel:listening`, never awaited by
   * the boot (`declared-rule-backfill.ts`). Settles to its report, or to
   * `null` when it did not run; it never rejects.
   */
  private declaredRuleBackfill: Promise<DeclaredRuleBackfillReport | null> = Promise.resolve(null);
  /** What the declared-rule backfill's revoke half (before listening) left for its grant half. */
  private declaredRuleBackfillPlan: DeclaredRuleBackfillPlan | null = null;
  /** Re-evaluates the rules that name a day when an organization's time zone changes. */
  private zoneChanges?: ZoneChangeRecompute;
  /** The pass over membership and assignment dates that passed, and the job service it is scheduled on. */
  private passedDates?: PassedDateRecompute;
  private passedDatesJobs?: IJobService;
  /** [ADR-0170 D7] Where grants name a unit: what keeps them so beside servers of an earlier release, and where it is scheduled. */
  private unitRowUpkeep?: UnitRowUpkeep;
  private unitRowUpkeepJobs?: IJobService;
  /** [ADR-0172 D2] There too: what binds the hooks of the rules that take their unit from the record, and how it stops hearing of changes. */
  private recordUnits?: RecordUnitBinding;
  /** The rule hooks on the objects not bound by name. */
  private otherObjectsRuleHooks?: RuleHooksOnOtherObjects;
  private mutationsUnheard?: () => void;
  private followDeclaredRules?: () => Promise<void>;
  /** What declared rules and queues give, kept in step with what is declared. */
  private declaredSource?: DeclaredSourceFollow;
  /** The declared-rule backfill has ended, or this start had none to run. */
  private declaredRuleBackfillDone = false;
  /** Where each rule's whole-rule recompute stands, across restarts. */
  private rulePasses?: RulePassProgress;
  /** Set by {@link destroy}: the backfill stops at its next organization or rule, the passes over passed dates and a changed zone at their next person or rule. */
  private stopping = false;
  /** The hierarchy resolver and its guards, installed once ({@link installHierarchyOnce}). */
  private hierarchy?: InstalledHierarchy;

  constructor(options: SharingPluginOptions = {}) {
    this.options = options;
  }

  /**
   * Serializes rule-hook rebinds triggered by `sys_sharing_rule` data
   * changes, so two rapid writes can't interleave their unbind→bind
   * sequences and leave the older rule snapshot bound.
   */
  private ruleRebindChain: Promise<void> = Promise.resolve();

  /**
   * The plugin's ONE binding site for the per-record sharing-rule hooks, at
   * boot and on every `sys_sharing_rule` rebind ({@link bindRuleRebindTriggers})
   * — so the two can never derive different object sets. It unbinds the
   * rule-hook package and binds it again on `listRuleHookObjects()`
   * (`rebindRuleHooks`, rule-hooks.ts): per OBJECT, from the declarations and
   * rows, never from the organizations a declared rule is served in at this
   * moment. An organization created after boot (the organization-created
   * middleware, `addDeclaredRuleScope`) is therefore served by the hooks
   * already bound; the organization is resolved when a record is evaluated.
   */
  private async bindRuleHooks(engine: any, ctx: PluginContext): Promise<void> {
    const ruleService = this.ruleService;
    if (!ruleService) return;
    await rebindRuleHooks(engine, ruleService, ctx.logger as any);
  }

  /** {@link bindRuleHooks} in turn with every other rebind. A failure is said, and leaves the previous bindings in place. */
  private async rebindRuleHooksInTurn(engine: any, ctx: PluginContext): Promise<void> {
    const run = this.ruleRebindChain.then(() => this.bindRuleHooks(engine, ctx));
    // The chain must never hold a rejection (it would poison later
    // rebinds); the failure is observed through `run`.
    this.ruleRebindChain = run.catch(() => undefined);
    try {
      await run;
    } catch (err: any) {
      ctx.logger.warn('SharingServicePlugin: sharing-rule hook rebind failed — previous bindings kept', {
        error: err?.message,
      });
    }
  }

  /** The registry may have changed: the hooks that depend on what an object is are bound again. */
  private async followRegistry(): Promise<void> {
    this.otherObjectsRuleHooks?.bind();
    await this.recordUnits?.refresh();
    await this.followDeclaredRules?.();
  }

  /** The rule hooks on the objects not bound by name ({@link RuleHooksOnOtherObjects}), kept in step with the registry. */
  private bindRuleHooksOnOtherObjects(engine: any, sharing: SharingService, ctx: PluginContext): void {
    const hooks = ruleHooksForOtherObjects(
      engine, this.ruleService!, sharing, () => this.rebindRuleHooksInTurn(engine, ctx), ctx.logger as any,
    );
    hooks.bind();
    this.otherObjectsRuleHooks = hooks;
    // A declared rule that came with a package. ⛔ The rebind is not waited for: a pass of a rule may be in turn before it.
    this.followDeclaredRules = async () => {
      const declared = await this.ruleService?.listDeclaredRuleObjects() ?? [];
      if (declared.some((object) => !hasRuleHooksByName(engine, object))) void this.rebindRuleHooksInTurn(engine, ctx);
    };
    let protocol: unknown;
    try { protocol = ctx.getService('protocol'); } catch { /* a kernel with no door that saves metadata */ }
    this.mutationsUnheard = followMutations(protocol, () => {
      void this.followRegistry().catch((err: any) => ctx.logger.warn(
        'SharingServicePlugin: the sharing-rule hooks could not follow a change of the metadata; the next one, or the next start, binds them',
        { error: err?.message },
      ));
      // ⛔ Not waited for, and outside a transaction that is open: one that rolls back changed nothing of what is declared.
      const follow = async () => { await this.declaredSource?.follow(); };
      void (awaitsCommit(engine) ? runAfterCommit(engine, follow) : follow()).catch((err: any) => ctx.logger.warn(
        'SharingServicePlugin: the grants of the declared sharing rules could not follow a change of the metadata; the next one, or the next start, puts them right',
        { error: err?.message },
      ));
    });
  }

  /**
   * [#2592] Rebind rule hooks whenever `sys_sharing_rule` DATA changes.
   *
   * `bindRuleHooks` above runs once at `kernel:ready` and registers
   * lifecycle hooks only for the objects that had ≥1 rule at that moment.
   * Rule *evaluation* reads `sys_sharing_rule` live, but a rule created at
   * runtime for an object with no boot-time rule never got a hook — so it
   * silently no-oped until the next restart. And because authoring a rule
   * is a data INSERT (not a metadata publish), the `metadata:reloaded`
   * rebind pattern (#2576) never fires here — the trigger must be a
   * data-change hook on the rule table itself.
   *
   * The rebind mirrors boot exactly: both go through {@link bindRuleHooks},
   * which unbinds the whole rule-hook package and re-binds it from a fresh
   * `listRuleHookObjects()`. Runs AFTER the write inside the
   * same lifecycle pipeline (awaited, so the rule is enforceable the moment
   * the authoring call returns), but never fails the write — a rebind
   * failure logs and leaves the previous bindings in place.
   *
   * [#3821] The rebind alone only makes the rule apply to records written
   * FROM NOW ON. Authoring in the Setup UI therefore looked inert: an admin
   * created a rule, switched it on, and the recipient still saw nothing —
   * the rule only reached a record once somebody happened to touch it. Worse
   * in the other direction, switching a rule OFF (or deleting it) left every
   * grant it had already issued in place, and boot backfill only reconciles
   * ACTIVE rules, so those grants survived restarts forever: the UI said
   * "disabled" while the access was still live.
   *
   * So each write now also reconciles THAT rule's grants — the same
   * `evaluateRule` the REST `/sharing/rules/:id/evaluate` endpoint runs, which
   * is diff-based and purges when the rule is inactive. Deletes can't go
   * through it (the row is gone, `RULE_NOT_FOUND`), so they purge directly.
   *
   * [#4433] The reconcile is skipped only until the `kernel:bootstrapped`
   * backfill has run — NOT for every `isSystem` write, as it was. #3821 built
   * this seam and then gated it on the one predicate that switches it off
   * everywhere it mattered: `defineRule` — the sole implementation behind
   * `POST /sharing/rules`, the documented way to deactivate a rule — writes
   * with SYSTEM_CTX unconditionally, so the `isSystem` skip caught 100% of
   * REST authoring. The withdrawal path was present, tested (against a mocked
   * `session` the real path never sends) and unreachable in production: an
   * admin saving `active: false` got a 200 and no reconcile, and because boot
   * backfill then only walked ACTIVE rules, the orphaned grant outlived every
   * restart. Boot phase is the honest predicate — before it, the backfill owes
   * this table a pass; after it, nothing else will do the work.
   *
   * An update or a delete made inside a transaction can end access, so the
   * rebind and the reconcile run once more after its commit
   * (`after-commit-repeat.ts`). An insert ends nobody's access, and the pass
   * confirms the grants it writes itself (`rule-pass-second-reading.ts`).
   */
  private bindRuleRebindTriggers(engine: any, ctx: PluginContext): void {
    /**
     * Reconcile the written rule's grants, chained behind the rebind so two
     * rapid writes can't interleave their reconciles. Best-effort: a failure
     * logs and leaves the previous grants alone — it must never fail the
     * authoring write.
     *
     * `committed` is the repeat after a commit. A rule that is gone by then was
     * deleted after this write, and that delete withdraws its grants.
     */
    const scheduleReconcile = (
      ruleId: string,
      deleted: boolean,
      previous: Record<string, unknown> | null,
      current: Record<string, unknown> | null,
      committed = false,
    ): Promise<void> => {
      const run = this.ruleRebindChain.then(async () => {
        const ruleService = this.ruleService;
        if (!ruleService) return;
        if (deleted) {
          await ruleService.revokeRuleGrants(ruleId);
        } else {
          try {
            await ruleService.evaluateRule(ruleId, { isSystem: true } as any);
          } catch (err: any) {
            if (!committed || err?.message !== 'RULE_NOT_FOUND') throw err;
          }
        }
        // A row that held a declared rule's name there and no longer does:
        // the declaration is served there again (`declared-rule-backfill.ts`).
        await reconcileDeclaredRuleReleasedByRow(ruleService, previous, current);
      });
      this.ruleRebindChain = run.catch(() => undefined);
      return run;
    };

    const rebindOrWarn = (): Promise<void> => this.rebindRuleHooksInTurn(engine, ctx);

    const makeHandler = (event: string) => async (hookCtx: any) => {
      const deleted = event === 'afterDelete';
      // [ADR-0170 D5] ⛔ Then nothing here may wait for the chain: a pass on it may be waiting for what this
      // write's transaction holds, the rule's row, or on SQLite the connection. All of it runs after the commit.
      const afterCommitAlone = this.ruleService?.passFollowsCommit?.() === true;
      if (!afterCommitAlone) await rebindOrWarn();
      else if (!this.ruleGrantsBootReconciled) await repeatAfterCommit(engine, hookCtx, 'rule-rebind', [], rebindOrWarn);
      // [#4433] Skip only while the boot backfill still owes this table a
      // pass. Declared-rule seeding and package bootstrap run before
      // `kernel:bootstrapped`, and that pass reconciles every rule, so
      // reconciling here would duplicate it. Once it has run, every write
      // reconciles — regardless of `isSystem`, which cannot distinguish boot
      // seeding from an admin's `POST /sharing/rules` (both arrive as
      // SYSTEM_CTX from `defineRule`).
      if (!this.ruleGrantsBootReconciled) return;
      // The rule as stored, before and after, whatever an app's hook answered.
      const stored = storedHookRow(hookCtx) as { previous: any; result: any };
      const data = stored.result ?? hookCtx?.input?.data ?? {};
      const ruleId = String(stored.previous?.id ?? data?.id ?? hookCtx?.input?.id ?? '');
      if (!ruleId) return;
      const previous = stored.previous && typeof stored.previous === 'object'
        ? stored.previous as Record<string, unknown>
        : null;
      const current = deleted ? null : { ...(previous ?? {}), ...(data && typeof data === 'object' ? data : {}) };
      if (event !== 'afterInsert' || afterCommitAlone) {
        await repeatAfterCommit(engine, hookCtx, `rule-rebind:${ruleId}`, [], async () => {
          await rebindOrWarn();
          try {
            await againOnLockConflict(engine, () => scheduleReconcile(ruleId, deleted, previous, current, true));
          } catch (err: any) {
            // Wherever it failed, the rule is owed its whole pass.
            if (!deleted) await this.rulePasses?.owe([ruleId]);
            if (err instanceof RulePassUnconfirmedError) return; // already reported, naming the rule and the remedy
            const rule = String((current ?? previous)?.name ?? ruleId);
            reportError(
              ctx.logger,
              `SharingServicePlugin: a write to sharing rule '${rule}' committed, and reconciling its grants failed, so ` +
                `they may not match the rule until a pass confirms them. Remedy: ${deleted ? 'restart the server' : RULE_PASS_REMEDY}.`,
              { rule, id: ruleId, error: err?.message },
            );
          }
        });
      }
      if (afterCommitAlone) return;
      try {
        await scheduleReconcile(ruleId, deleted, previous, current);
      } catch (err: any) {
        if (err instanceof RulePassUnconfirmedError) return; // already reported, naming the rule and the remedy
        ctx.logger.warn('SharingServicePlugin: sharing-rule grant reconcile failed — grants left unchanged', {
          rule: ruleId,
          error: err?.message,
        });
      }
    };

    for (const event of ['afterInsert', 'afterUpdate', 'afterDelete']) {
      engine.registerHook(event, makeHandler(event), {
        object: 'sys_sharing_rule',
        packageId: RULE_REBIND_TRIGGER_PACKAGE,
        priority: 200,
      });
    }
    ctx.logger.info('SharingServicePlugin: sharing-rule data-change rebind triggers bound');
  }

  /**
   * [#15349] The share-link ADMISSION seam's EFFECTIVE tenancy posture.
   *
   * ## What was open
   *
   * `resolveAuthzContext` gates every posture-conditional refusal on a posture
   * its CALLER supplies, and this door supplied none — so none of them ran:
   *
   *  - `organization_required` (`core/security/api-key.ts`, `if (!tenantId &&
   *    tenancyPosture)`),
   *  - `organization_membership_ended` (`core/security/resolve-authz-context.ts`,
   *    `if (keyPrincipal?.tenantId && input.tenancyPosture)`),
   *  - and the #15409 SESSION arm beside it, which drops an
   *    `activeOrganizationId` claim no `sys_member` row backs.
   *
   * An API key's `tenantId` is `sys_api_key.active_organization_id` copied
   * verbatim — the caller's own stored claim, never vetted against current
   * membership. Under a wall-enforcing posture a key stamped with an
   * organization its owner has LEFT was therefore admitted here carrying that
   * organization as its tenant, and minted share links — capability tokens —
   * on that organization's records.
   *
   * ## ⛔ Why this plugin's EXISTING `tenancy` probes are the wrong value
   *
   * Two are already resolved a few hundred lines up, and BOTH swallow failure
   * as absence: the `tenancy: () => { try { … } catch { return null; } }` option
   * handed to `SharingService`, and `sharingPosture()`, whose own catch falls
   * through to the walled default. Reusing either
   * accessor here would re-introduce exactly the permissive-on-failure defect
   * #13906 exists to repair — a `tenancy` service that was WIRED and BROKE
   * reading as "this check does not apply". Those two are also answering a
   * different question: their fallback is *walled*, which is fail-closed for a
   * seeding/scope decision and would be fail-OPEN nonsense for an admission one
   * (`undefined` means "run no posture-conditional refusal at all", while
   * `'single'` is a posture that is present and simply enforces no wall).
   *
   * ## The classification — #13906 decision 1 option A, no longer written here
   *
   * [#16013] `classifyAdmissionTenancyPosture` (`@objectstack/core`) owns the
   * branded/unbranded decision for every admission seam: never registered ⇒
   * quiet `undefined`; every other rejection ⇒ `AuthzStoreUnavailableError`
   * (ADR-0112 `SERVICE_UNAVAILABLE` / 503), because admission was never DECIDED
   * and must not be answered. One tested classification, so it cannot decay
   * into a silent `catch` at one seam while five others stay correct.
   *
   * ⚠️ What that decision MEANS at this door is still this door's own. Quiet
   * arm: an embedding with no `plugin-auth` is a SUPPORTED composition and its
   * behaviour here is exactly what it was. Loud arm:
   * `verifiedContextFromRequest`'s `catch` already re-raises this brand rather
   * than laundering it into a 401 (commit 6a180e42d), and the routes' own `catch` answers
   * `err.status` — so the outage reaches the wire as a 503.
   *
   * ⚠️ The brand exists only on the ASYNC resolution path: `PluginContext.getService`
   * throws two UNBRANDED plain `Error`s (`… not found` and `… is async - use
   * await`), so a synchronous read cannot tell the two facts apart and would
   * have to guess. Hence `getServiceAsync`, reached through `getKernel()`.
   *
   * ⚠️ The ASYNC ACCESSOR's presence is part of the wiring fact, exactly as on
   * the two sibling seams (`rest-server.ts`, `marketplace-install-local-plugin.ts`):
   * a `KernelBase`-shaped host (`LiteKernel`) exposes `getKernel()` but has no
   * `getServiceAsync` at all, so dereferencing it would raise an unbranded —
   * therefore LOUD — `TypeError`, turning "this host shape has no async
   * registry" into an outage. Such a host has no service factories either
   * (`registerServiceFactory` throws "not supported"), so absence is the only
   * fault it could report. It keeps the quiet answer, unchanged.
   */
  private resolveAdmissionTenancyPosture = async (
    ctx: PluginContext,
  ): Promise<TenancyPosture | undefined> => {
    const kernel = ctx.getKernel?.() as
      | { getServiceAsync?: <T>(name: string, scopeId?: string) => Promise<T> }
      | undefined;
    if (!kernel || typeof kernel.getServiceAsync !== 'function') return undefined;
    return classifyAdmissionTenancyPosture(() =>
      kernel.getServiceAsync!<TenancyPostureSource>('tenancy'),
    );
  };

  /**
   * [#30209 row 5 B] Mount `GET /api/v1/sharing/shareable-objects`
   * (`shareable-objects-routes.ts`, ledger `sharing-route-ledger.ts`). The
   * list is `SharingRuleService.listShareableObjects`, read at request time,
   * so a rule service that never started answers 501 there instead of the
   * path going unmounted. Canonical `http.server` first, the deprecated
   * `http-server` alias second, as the share-link mount reads them. A kernel
   * with neither leaves the mount to its host, through
   * {@link SHARING_HTTP_DOORS_SERVICE}.
   */
  private mountShareableObjectsRoute(ctx: PluginContext): void {
    const readServer = (name: string): IHttpServer | null => {
      try { return ctx.getService<IHttpServer>(name); } catch { return null; }
    };
    const http: IHttpServer | null = readServer('http.server') ?? readServer('http-server');
    if (!http) {
      ctx.logger.warn(
        'SharingServicePlugin: no HTTP server is registered on this kernel; unless the host mounts it through the '
          + `'${SHARING_HTTP_DOORS_SERVICE}' service, GET ${SHAREABLE_OBJECTS_ROUTE} (the sharing-rule object picker `
          + 'list) is served nowhere. SharingRuleService.listShareableObjects is still reachable via '
          + 'kernel.getService("sharingRules").',
      );
      return;
    }
    this.mountHttpDoorsOn(http, ctx);
    ctx.logger.info(`SharingServicePlugin: shareable objects list mounted at GET ${SHAREABLE_OBJECTS_ROUTE}`);
  }

  /**
   * Register the package's HTTP doors on `http`, every one of them reading this
   * kernel's services per request: the kernel's own HTTP server
   * ({@link mountShareableObjectsRoute}), or the route table of a host that
   * owns the socket for this kernel ({@link SHARING_HTTP_DOORS_SERVICE}).
   */
  private mountHttpDoorsOn(http: IHttpServer, ctx: PluginContext): void {
    const optional = <T>(name: string): T | undefined => {
      try { return ctx.getService<T>(name); } catch { return undefined; }
    };
    const kernel = ctx.getKernel?.() as
      | { getServiceAsync?: <T>(name: string) => Promise<T> }
      | undefined;
    registerShareableObjectsRoutes(http, {
      getEngine: () => optional<unknown>('objectql'),
      getAuth: () => optional<RequestAuthService>('auth'),
      tenancy: kernel && typeof kernel.getServiceAsync === 'function'
        ? () => kernel.getServiceAsync!<TenancyPostureSource>('tenancy')
        : undefined,
      getI18n: () => optional<ShareLinkLabelI18n>('i18n'),
      getProtocol: () => optional<ShareLinkLabelProtocol>('protocol'),
      listShareableObjects: (context, request) => {
        if (!this.ruleService) throw new SharingRulesNotRunningError();
        return this.ruleService.listShareableObjects(context, request);
      },
    });
  }

  async init(ctx: PluginContext): Promise<void> {
    // Register sys_record_share via the manifest service.
    ctx.getService<{ register(m: any): void }>('manifest').register({
      id: 'com.objectstack.service.sharing',
      name: 'Sharing Service',
      version: '1.0.0',
      type: 'plugin',
      scope: 'system',
      defaultDatasource: 'cloud',
      namespace: 'sys',
      objects: [
        SysRecordShare,
        SysSharingRule,
        SysBusinessUnit,
        SysBusinessUnitMember,
        SysShareLink,
        // [ADR-0142 D1/D5] Authored queues, their members, the round-robin
        // cursor the engine's assignment step advances, and an organization's
        // own assignment rules (ruling A on organization-authored routing).
        SysQueue,
        SysQueueMember,
        SysAssignmentCursor,
        SysAssignmentRule,
        // The declared-rule backfill's record of the rule versions it has
        // completed (`declared-rule-backfill.ts`): engine state, no API.
        SysSharingRuleBackfill,
        // Where each rule's whole-rule recompute stands
        // (`rule-pass-progress.ts`): engine state, no API.
        SysSharingRulePass,
      ],
      // The queue's record page: its fields, and its members listed by the
      // queue's name with "New" pre-filled (`sys-queue.page.ts`).
      pages: [SysQueueDetailPage],
      // ADR-0029 D7 — contribute the sharing and routing entries into the
      // Setup app. This plugin owns these objects (K2).
      //
      // [#39058, epic #39050 rows 2 and 4] Three slots, each named directly: the
      // retired `group_access_control` id would put all five entries in Access
      // & Sharing through `renamedFrom`, with a warning, and the epic's table
      // splits them.
      //   - Access & Sharing (`group_access_sharing`, 200): Sharing Rules, after
      //     platform-objects' Positions and Permission Sets (100).
      //   - Audit & Data (`group_audit_data`, 310): Sharing Details (#47926).
      //   - Routing & Approvals (`group_routing_approvals`, 200): Assignment
      //     Rules, then the work queues, after plugin-approvals' entries
      //     (100). That group carries `manage_platform_settings`, which each
      //     of these entries already declares, so who sees them does not
      //     change.
      //
      // [ADR-0131 D6, regime C] A sharing rule has two sources: `nav_sharing_rules`
      // opens the organization's own rules (`sys_sharing_rule` rows). The rules
      // packages declare are registry items with no object behind them, and
      // [ADR-0146 D1] Setup carries no metadata catalog: they are listed and
      // switched on and off in Studio's "All metadata" area, so no entry here
      // opens them.
      navigationContributions: [
        {
          app: 'setup',
          group: 'group_access_sharing',
          priority: 200,
          items: [
            { id: 'nav_sharing_rules', type: 'object', label: 'Sharing Rules', objectName: 'sys_sharing_rule', icon: 'share-2', requiresObject: 'sys_sharing_rule', requiredPermissions: ['manage_platform_settings'] },
          ],
        },
        {
          // [#47926] Who was given which record: a log opened when access went
          // wrong, so it sits with the other logs, after Job Runs
          // (platform-objects, 200) and before Delivery Log
          // (platform-objects, 320). That slot carries no gate; the entry does.
          app: 'setup',
          group: 'group_audit_data',
          priority: 310,
          items: [
            { id: 'nav_record_shares', type: 'object', label: 'Sharing Details', keywords: ['Record Shares'], objectName: 'sys_record_share', viewName: 'all_shares', icon: 'link', requiresObject: 'sys_record_share', requiredPermissions: ['manage_platform_settings'] },
          ],
        },
        {
          app: 'setup',
          group: 'group_routing_approvals',
          priority: 200,
          items: [
            { id: 'nav_assignment_rules', type: 'object', label: 'Assignment Rules', objectName: 'sys_assignment_rule', icon: 'route', requiresObject: 'sys_assignment_rule', requiredPermissions: ['manage_platform_settings'] },
            { id: 'nav_queues', type: 'object', label: 'Work Queues', keywords: ['Queues', 'Queue Members'], objectName: 'sys_queue', icon: 'inbox', requiresObject: 'sys_queue', requiredPermissions: ['manage_platform_settings'] },
          ],
        },
      ],
    });

    // ADR-0029 D8 — contribute this plugin's object translations to the i18n
    // service on kernel:ready (the i18n plugin may register after this one).
    if (typeof (ctx as any).hook === 'function') {
      (ctx as any).hook('kernel:ready', async () => {
        try {
          const i18n = ctx.getService<II18nService>('i18n');
          if (i18n && typeof i18n.loadTranslations === 'function') {
            const { SharingTranslations } = await import('./translations/index.js');
            for (const [locale, data] of Object.entries(SharingTranslations)) {
              i18n.loadTranslations(locale, data as Record<string, unknown>);
            }
          }
        } catch { /* i18n optional */ }
      });
    }
    // [ADR-0142 D1] The ownership-queue service — registered here, in `init`,
    // under its own name (⛔ never `queue`, the job queue's): the engine's
    // `kernel:ready` boot refusal tests for it by that name, and a `kernel:ready`
    // registration could lose the race to it. The engine is resolved at use.
    this.queues = new OwnershipQueueService({
      engine: () => {
        if (this.engine) return this.engine as OwnershipQueueEngine;
        try { return ctx.getService<OwnershipQueueEngine>('objectql'); } catch { return null; }
      },
      logger: ctx.logger as any,
    });
    ctx.registerService(OWNERSHIP_QUEUE_SERVICE, this.queues);
    // [ADR-0117 D6] Who holds a position in which company, for a notification
    // kept within the company of its record. The engine is resolved at use.
    ctx.registerService(POSITION_COMPANY_HOLDERS_SERVICE, positionCompanyHoldersService(() => {
      if (this.engine) return this.engine;
      try { return ctx.getService<SharingEngine>('objectql'); } catch { return null; }
    }));
    // [#44727] The package's HTTP doors, for a host that owns the socket on this
    // kernel's behalf: a hosted environment kernel registers no HTTP server, so
    // the `kernel:ready` mount finds none and the doors would be served nowhere.
    const doors: SharingHttpDoors = { mount: (http) => this.mountHttpDoorsOn(http, ctx) };
    ctx.registerService(SHARING_HTTP_DOORS_SERVICE, doors);
    // [ADR-0117 D9] Both bound in `init`, before any plugin starts: seed data is
    // written while they do. Bound again in a transaction at `kernel:ready`.
    let engine: unknown;
    try { engine = ctx.getService('objectql'); } catch { /* none yet: `kernel:ready` looks again */ }
    this.bindParentCycle(ctx, engine, { starting: true });
    this.bindCompanyLimit(ctx, engine, { starting: true });
    // [#46525] The watch on writes is in place before the first request.
    if (engine) watchHeldReads(engine as OwnershipQueueEngine);
    ctx.logger.info('SharingServicePlugin: schema registered');
  }

  /** Bind the refusal of a unit that would sit under itself (`business-unit-parent-cycle-guard.ts`). */
  private bindParentCycle(ctx: PluginContext, engine: unknown, when: { starting?: boolean; requireTransaction?: boolean }): void {
    const host = engine as Partial<IObjectQLEngine> | null | undefined;
    if (typeof host?.registerHook !== 'function' || typeof host.unregisterHooksByPackage !== 'function') return;
    bindBusinessUnitParentCycleGuard(host as any, { ...when, logger: ctx.logger as any });
  }

  /** Bind the guard on how many companies an organization may have (`company-limit-guard.ts`). */
  private bindCompanyLimit(ctx: PluginContext, engine: unknown, when: { starting?: boolean; requireTransaction?: boolean }): void {
    const host = engine as Partial<CompanyLimitEngine> | undefined;
    if (typeof host?.registerHook !== 'function' || typeof host.unregisterHooksByPackage !== 'function') return;
    bindCompanyLimitGuard(host as CompanyLimitEngine, {
      gate: () => multiCompanyGateOf(ctx),
      ...when,
      translator: pluginMessageTranslator(ctx),
      logger: ctx.logger as any,
    });
  }

  /**
   * The declared-rule backfill this boot started on `kernel:listening`
   * (`declared-rule-backfill.ts`): its report once it settles, or `null` when
   * it did not run. Never rejects.
   */
  declaredRuleBackfillSettled(): Promise<DeclaredRuleBackfillReport | null> {
    return this.declaredRuleBackfill;
  }

  /**
   * Stop the declared-rule backfill at its next organization or rule and wait
   * for it, so it never reads or writes through a driver the kernel is
   * closing. A stopped pass records no version, so the next boot runs it again.
   */
  async destroy(): Promise<void> {
    this.stopping = true;
    // The pass after a time zone change likewise.
    await this.zoneChanges?.stop();
    await this.declaredSource?.stop();
    this.mutationsUnheard?.();
    this.otherObjectsRuleHooks?.stop();
    // `DbJobAdapter.disarmHere`: a `cancel` switches the job off for the other servers too.
    const takeOff = async (jobs: (IJobService & { disarmHere?(name: string): Promise<void> }) | undefined, name: string) => {
      try { await (jobs?.disarmHere?.(name) ?? jobs?.cancel?.(name)); } catch { /* the job service is already gone */ }
    };
    // The pass over passed dates likewise: it ends before its next person, and
    // leaves its watermark where the next boot's run starts.
    await takeOff(this.passedDatesJobs, PASSED_DATES_JOB_NAME);
    await this.passedDates?.idle();
    await takeOff(this.unitRowUpkeepJobs, UNIT_ROW_UPKEEP_JOB_NAME);
    await this.unitRowUpkeep?.idle();
    await this.declaredRuleBackfill;
  }

  /**
   * Schedule the pass that follows unit membership and position assignment
   * dates as they pass (`passed-date-recompute.ts`), and run it once after the
   * boot, so a date that passed while nothing ran does not wait for the first
   * tick. The job service leader-elects each fire, so one node of a cluster
   * runs it. Its run history is where an administrator reads that dates wait;
   * the run after the boot is not in it, the first tick says the same.
   */
  private async startPassedDateRecompute(engine: IObjectQLEngine, ctx: PluginContext): Promise<void> {
    const ruleService = this.ruleService;
    if (!ruleService) return;
    const recompute = new PassedDateRecompute({
      engine: engine as unknown as PassedDateEngine,
      rules: ruleService,
      // Said at the boot that could not read them (`resolveDeclaredRuleScopes`).
      everyRuleListed: () => ruleService.declaredRuleScopesKnown,
      queues: this.queues,
      logger: ctx.logger as any,
      shouldStop: () => this.stopping,
    });
    this.passedDates = recompute;
    runAfterBoot(ctx, 'sharing: passed membership and assignment dates', async () => {
      if (!this.stopping) await recompute.run();
    });

    let jobs: IJobService | undefined;
    try { jobs = ctx.getService<IJobService>('job'); } catch { /* not composed — said below */ }
    if (typeof jobs?.schedule !== 'function') {
      ctx.logger.warn(
        'SharingServicePlugin: no job service — when a unit membership or position assignment date passes, the sharing-rule '
          + 'access and primary unit that follow from it change only at the next boot or the next write of the row. Compose '
          + 'the job service (JobServicePlugin) to apply passed dates every few minutes.',
      );
      return;
    }
    try {
      await jobs.schedule(PASSED_DATES_JOB_NAME, { type: 'interval', intervalMs: PASSED_DATES_INTERVAL_MS }, async () => (
        passedDatesJobOutcome(await recompute.run())
      ));
      this.passedDatesJobs = jobs;
    } catch (err: any) {
      ctx.logger.warn(
        'SharingServicePlugin: the pass over passed membership and assignment dates could not be scheduled — the '
          + 'sharing-rule access and primary unit that follow from a date change only at the next boot or the next write '
          + 'of the row',
        { error: err?.message },
      );
    }
  }

  /**
   * [ADR-0170 P3] Decide how a grant to a business unit is stored here, and say it in
   * one line. ⛔ Before the rule hooks are bound: the seeds of this start write records
   * through them, and a record saved the other way would lose its unit's row.
   */
  private async startUnitRowStorage(engine: IObjectQLEngine, ruleService: SharingRuleService, ctx: PluginContext): Promise<boolean> {
    const answer = reportUnitRowStorageAtBoot(engine as any, ctx.logger as any);
    if (!storesUnitRows(answer)) {
      ruleService.storePersonRows(answer.unmet[0]?.reason);
      return false;
    }
    ruleService.storeUnitRows({ recordUnits: {} });
    this.unitRowUpkeep = new UnitRowUpkeep({
      engine,
      rules: ruleService,
      passes: this.rulePasses!,
      logger: ctx.logger as any,
      shouldStop: () => this.stopping,
      bootPassesDone: () => this.ruleGrantsBootReconciled && this.declaredRuleBackfillDone,
    });
    this.recordUnits = new RecordUnitBinding({
      engine: engine as any, rules: ruleService, look: () => this.unitRowUpkeep!.runAnew(), logger: ctx.logger as any,
    });
    this.recordUnits.bind();
    let jobs: IJobService | undefined;
    try { jobs = ctx.getService<IJobService>('job'); } catch { /* not composed — said by the scheduler */ }
    this.unitRowUpkeepJobs = await scheduleUnitRowUpkeep(this.unitRowUpkeep, jobs, ctx.logger as any);
    return true;
  }

  /**
   * [ADR-0057] Install the hierarchy resolver and its guards, once: in `start()`
   * when the engine is up there, so the writes other plugins make while the
   * kernel starts are judged, and at `kernel:ready` otherwise.
   */
  private installHierarchyOnce(ctx: PluginContext, engine: IObjectQLEngine): InstalledHierarchy {
    return (this.hierarchy ??= installHierarchy(ctx, engine as unknown as GuardableEngine));
  }

  async start(ctx: PluginContext): Promise<void> {
    let startedEngine: IObjectQLEngine | null = null;
    try { startedEngine = ctx.getService<IObjectQLEngine>('objectql'); }
    catch { /* not up yet: `kernel:ready` below installs the hierarchy, or says there is no engine */ }
    if (startedEngine) this.installHierarchyOnce(ctx, startedEngine);
    // [ADR-0172 D2] After the engine has taken the reloaded objects in, on the same hook.
    ctx.hook('metadata:reloaded', async () => {
      try {
        await this.followRegistry();
      } finally {
        await this.declaredSource?.follow();
      }
    });
    ctx.hook('kernel:ready', async () => {
      // The engine SEEN WHOLE (`registerHook` / `unregisterHooksByPackage` /
      // `registerMiddleware` are all bound below), which is the `objectql`
      // slot. Its ledger entry records it as "the SAME instance as `data`,
      // seen whole", so the alias fallback resolves the same object.
      let engine: IObjectQLEngine | null = null;
      try { engine = ctx.getService<IObjectQLEngine>('objectql'); }
      catch { try { engine = ctx.getService<IObjectQLEngine>('data'); } catch { /* ignore */ } }
      if (!engine) {
        ctx.logger.warn('SharingServicePlugin: no ObjectQL engine — service NOT registered');
        return;
      }
      this.engine = engine as SharingEngine;
      const hierarchy = this.installHierarchyOnce(ctx, engine);

      this.service = new SharingService({
        engine: engine as SharingEngine,
        bypassObjects: this.options.bypassObjects,
        logger: ctx.logger as any,
        // [ADR-0057] A distribution's own hierarchy resolver when it registers
        // one, else the platform's (`hierarchy/hierarchy-wiring.ts`).
        hierarchyResolver: () => hierarchy.resolverInUse(),
        // [ADR-0111 D1/D2] Late-bound security probe for canManageShares'
        // Modify-All path. Absent (no plugin-security) → owner-only, fail
        // closed — a degraded security stack never widens sharing authority.
        securityService: () => {
          // The named surface this option already requires — plugin-security is
          // OPTIONAL, so the consumer declares the slice it probes rather than
          // taking a runtime dependency on `ISecurityService`.
          try { return ctx.getService<SharingSecurityProbe>('security'); }
          catch { return null; }
        },
        // [ADR-0105 D1 / #5859] Late-bound tenancy posture — read exactly the
        // way SecurityPlugin reads it for the Layer 0 wall, so the two layers
        // can never disagree about whether an organization wall is in force.
        // Absent (no plugin-auth) → the org gate assumes WALLED and refuses to
        // widen a hierarchy scope that carries no organization; an unresolvable
        // posture is not evidence of `single`.
        tenancy: () => {
          try { return ctx.getService<SharingTenancyProbe>('tenancy'); }
          catch { return null; }
        },
        // [ADR-0142 D3] Records sitting in the caller's queues.
        ownershipQueues: () => this.queues ?? null,
        // [#26180] Late-bound `approvals` service: the records a pending
        // approver may read, ORed into the read filter. Optional plugin, so
        // the slice is declared structurally; absent → no approval grant.
        approvals: () => {
          try { return ctx.getService<SharingApprovalReadProbe>('approvals'); }
          catch { return null; }
        },
      });
      ctx.registerService('sharing', this.service);
      // [ADR-0170 D4] What a grant row that names a business unit gives a
      // person, for the access explanation in plugin-security.
      const unitGrants: UnitGrantsService = { forOperation: () => new UnitGrantReader(engine as SharingEngine, ctx.logger as any) };
      ctx.registerService(UNIT_GRANTS_SERVICE, unitGrants);

      // [ADR-0142 D1] The authored queue tables' name guards — data hygiene on
      // tables this plugin owns — and the boot report of an authored queue a
      // later declaration shadows.
      try {
        if (this.queues && typeof engine.registerHook === 'function') {
          bindQueueGuards(engine as any, this.queues);
          const queues = this.queues;
          runAfterBoot(ctx, 'sharing: shadowed queue report', () => reportShadowedAuthoredQueues(engine as any, queues, ctx.logger as any));
        }
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: queue guards not bound', { error: err?.message });
      }

      // [ADR-0142 D5, ruling A on organization-authored routing] An
      // organization's own assignment rules: the save guard on the table this
      // plugin owns (name namespace, object, entry shape, CEL compile, user
      // target membership), and the boot report of an authored rule a later
      // declaration shadows.
      try {
        if (typeof engine.registerHook === 'function') {
          bindAssignmentRuleGuards(engine as any);
          runAfterBoot(ctx, 'sharing: shadowed assignment rule report', () => reportShadowedAuthoredAssignmentRules(engine as any, ctx.logger as any));
        }
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: assignment-rule guard not bound', { error: err?.message });
      }

      // [ADR-0057 D12] Maintain sys_user.primary_business_unit_id as a
      // denormalised projection of sys_business_unit_member.is_primary so a
      // user-lookup can filter candidates by business unit. A data projection,
      // not an access-control surface.
      try {
        if (typeof engine.registerHook === 'function' && typeof engine.unregisterHooksByPackage === 'function') {
          bindPrimaryBuHooks(engine, ctx.logger as any);
          await backfillPrimaryBu(engine, ctx.logger as any);
        }
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: primary-bu projection not started', { error: err?.message });
      }

      // A business-unit parent change that would make a unit its own ancestor
      // is refused (`business-unit-parent-cycle-guard.ts`). Bound here because
      // this plugin registers `sys_business_unit`, so the guard is present
      // wherever the table is, for every writer of it. The second binding, for
      // the reason the company limit has one below.
      try {
        this.bindParentCycle(ctx, engine, { requireTransaction: engine.canRequireTransaction?.('sys_business_unit') === true });
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: business-unit parent-loop guard not bound', { error: err?.message });
      }

      // No unit may take the id a `unique: 'company'` key folds an empty
      // company to (`business-unit-reserved-id-guard.ts`). Bound here for the
      // reason above.
      try {
        bindBusinessUnitReservedIdGuard(engine as any);
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: business-unit reserved-id guard not bound', { error: err?.message });
      }

      // A person's delete of a unit that is still somebody's primary one says
      // so (`business-unit-primary-people-delete-refusal.ts`).
      try {
        bindBusinessUnitPrimaryPeopleDeleteRefusal(engine as any, {
          translator: pluginMessageTranslator(ctx),
          logger: ctx.logger as any,
        });
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: business-unit primary-people delete refusal not bound', { error: err?.message });
      }

      // [ADR-0117 D9] The second binding: the databases are connected now, so
      // it is known whether a write of a unit can have a transaction.
      this.bindCompanyLimit(ctx, engine, { requireTransaction: engine.canRequireTransaction?.('sys_business_unit') === true });

      // [#5103] Record delete ⇒ every share on that record is revoked, whatever
      // its source, so no table of dangling grants accumulates. Same reasoning
      // as the primary-BU projection above: this is data hygiene on a table
      // this plugin owns.
      //
      // Not bound per object: the posture is judged per delete from live
      // metadata, so an object that gains `sharingModel` after boot is covered
      // without a rebind (see record-share-cascade.ts).
      //
      // [#5190] The same hook pair also reclaims `sys_share_link` — a link is a
      // capability token, so an orphan of it is worse than an orphaned grant:
      // no principal is named, and a reused record id hands the new record to
      // whoever kept the URL. The link service is passed as a GETTER because it
      // is constructed further down this same handler; `resolveToken` refuses
      // dead-record links regardless of whether this hook ever runs.
      try {
        if (typeof engine.registerHook === 'function' && typeof engine.unregisterHooksByPackage === 'function') {
          bindRecordShareCascade(engine, this.service, ctx.logger as any, () => this.linkService);
        } else {
          ctx.logger.warn(
            'SharingServicePlugin: engine has no hook API — record deletes will NOT revoke their ' +
              'sys_record_share / sys_share_link rows; the kernel:bootstrapped orphan sweeps are the ' +
              'only reclaim',
          );
        }
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: record-share delete cascade not bound', { error: err?.message });
      }

      // Enforcement: the read-filter middleware and the sharing-rule hooks.
      // There is no switch that leaves them off — a kernel that composes
      // SecurityPlugin boots only with this middleware installed
      // (plugin-security's sharing floor refuses it otherwise). The share-link
      // service below is registered beside it.
      const mw = buildSharingMiddleware(this.service, ctx.logger as any, pluginMessageTranslator(ctx), () => new CallerUnits(engine as SharingEngine, ctx.logger as any));
      if (typeof engine.registerMiddleware === 'function') {
        // [ADR-0148 D2] `judgesDelete`: it refuses a delete before `next()` and
        // only reads on the way there, so the engine may ask it about a
        // cascade's rows before the first of them goes.
        engine.registerMiddleware(mw, { object: '*', judgesDelete: true });
        // [#27175] The by-id write gate now meets every by-id write, so a
        // reader asking `admitsByIdWrite` is asking a gate that is enforced.
        this.service.byIdWriteGateInstalled = true;
        ctx.logger.info('SharingServicePlugin: enforcement middleware installed');
      } else {
        ctx.logger.warn('SharingServicePlugin: engine has no registerMiddleware — enforcement not applied');
      }

      // Rule evaluator + hot-rebindable lifecycle hooks.
      try {
        // [ADR-0131 D2] Declared `sharingRules` are READ from the registry
        // on every read of the rule set, never copied into `sys_sharing_rule`
        // — the seeder that copied them (`bootstrapDeclaredSharingRules`) is
        // retired. The metadata service is resolved at read time: it is the
        // registry-less host's reader and may register after this plugin.
        this.ruleService = new SharingRuleService({
          engine: engine as SharingEngine,
          sharing: this.service,
          logger: ctx.logger as any,
          // [ADR-0142 D7] A `queue` recipient expands through the queue service.
          ownershipQueues: () => this.queues ?? null,
          declaredRules: createDeclaredSharingRuleSource({
            engine,
            metadata: () => {
              try { return ctx.getService<IMetadataService>('metadata'); } catch { return null; }
            },
            logger: ctx.logger as any,
          }),
        });
        this.rulePasses = new RulePassProgress(engine, ctx.logger as any);
        this.ruleService.keepRulePasses(this.rulePasses, () => this.stopping);
        ctx.registerService('sharingRules', this.ruleService);

        // [#10103] Declared rules are served ONCE PER ORGANIZATION under a
        // walled posture and organization-less under `single` — the passes
        // the retired seeder made. A rule served organization-less on a
        // walled deployment would sweep every tenant's records; under
        // `single` the organization-less rule is the platform-global class
        // `deleteRule` guards (#7795).
        // The posture, read EXACTLY the way this plugin already reads it for
        // the hierarchy org gate (the `tenancy` service, ADR-0105 D1 / #5859),
        // so the two layers can never disagree about whether a wall is in
        // force. An unresolvable posture is NOT evidence of `single`: it is
        // treated as walled, because serving organization-less on a walled
        // deployment is the failure #10103 removed, while an unnecessary
        // per-organization scope on a `single` deployment costs one read.
        const sharingPosture = (): TenancyPosture => {
          try {
            const probe = ctx.getService<SharingTenancyProbe>('tenancy');
            const normalized = normalizeTenancyPosture(probe?.posture);
            if (normalized) return normalized;
            if (probe?.isolationActive === false) return 'single';
          } catch { /* absent — fall through to the walled default */ }
          return 'isolated';
        };
        const declaredScopes = await resolveDeclaredRuleScopes(engine, sharingPosture(), ctx.logger as any);
        if (declaredScopes) this.ruleService.setDeclaredRuleScopes(declaredScopes);
        else this.ruleService.setDeclaredRuleScopesUnknown();

        // Serve a NEWLY CREATED organization's declared rules too, not only
        // the ones present at boot. Without it a tenant created after
        // startup reads no declared rule until the next restart.
        if (typeof engine.registerMiddleware === 'function') {
          engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
            await next();
            if (opCtx?.object !== 'sys_organization') return;
            const op = opCtx?.operation;
            if (op !== 'insert' && op !== 'create') return;
            if (!postureEnforcesWall(sharingPosture())) return;
            const organizationId = createdOrganizationId(opCtx);
            if (!organizationId) {
              // Never fall back to an organization-less scope on a walled
              // deployment: that is the `single`-posture shape.
              ctx.logger.warn('SharingServicePlugin: an organization was created but its id was ' +
                'unreadable — its declared sharing rules are NOT served until the next boot');
              return;
            }
            this.ruleService?.addDeclaredRuleScope(organizationId);
          });
        }

        if (typeof engine.registerHook === 'function' && typeof engine.unregisterHooksByPackage === 'function') {
          const unitRows = await this.startUnitRowStorage(engine, this.ruleService, ctx);
          // Bound per OBJECT, never per organization: an organization the
          // middleware above serves later needs no rebind (`bindRuleHooks`).
          await this.bindRuleHooks(engine, ctx);
          this.bindRuleHooksOnOtherObjects(engine, this.service, ctx);
          this.bindRuleRebindTriggers(engine, ctx);
          // A recycle-bin restore runs no hook (ADR-0148 D2): re-evaluate each
          // restored row's rules before the restore returns, on the objects
          // the hooks above are bound on.
          bindRuleRestoreRecompute(engine, this.ruleService, ctx.logger as any);

          // [#7729] A rule whose recipient resolves through the BUSINESS-UNIT
          // graph changes audience when the graph moves, not when the shared
          // record is written — and `bindRuleHooks` above binds only on each
          // rule's own object, so a re-parent or a membership edit reached
          // nothing. Left unbound, a business unit moved OUT of a shared
          // subtree kept its members' read access until somebody happened to
          // write the shared record: a revocation with no bound in time.
          //
          // Bound OUTSIDE the rebind seam on purpose. It carries no rule
          // snapshot — the handler reads the rules live on each BU write —
          // so a runtime-authored rule is picked up without a rebind, and
          // `unbindAllRuleHooks` (which every rebind calls) cannot tear it
          // down. Unlike the primary-BU projection, this one IS an
          // access-control surface.
          bindBusinessUnitTreeRecompute(engine, this.ruleService, ctx.logger as any, async (rule) => {
            // [ADR-0142 D2] A queue recipient reads the BU tree exactly when
            // its queue has a business-unit member — the queue the rule's
            // grants are read from, so a declared rule's from its package
            // (ADR-0150 D3).
            const callerPackageId = await this.ruleService?.queueRecipientPackageOf(rule);
            const queue = await this.queues?.resolveQueue(
              rule.recipient_id,
              rule.organization_id ?? null,
              callerPackageId ? { callerPackageId } : undefined,
            );
            return queue ? specsReadBusinessUnits(queue.members) : false;
          });

          // …and a rule whose recipient is a POSITION or a TEAM changes
          // audience when a membership row (`sys_user_position`, `sys_member`,
          // `sys_team_member`) is written. Each such write re-evaluates the rules naming that
          // recipient for the one user the row names, so a new holder gains
          // the rule's grants and a former holder loses them before the write
          // returns. Bound outside the rebind seam for the same reason as the
          // BU recompute above: it reads the rules live on every write.
          bindRecipientMembershipRecompute(engine, this.ruleService, ctx.logger as any, this.queues);

          // …and when the position itself is switched off or on in the
          // activation ledger, which writes no membership row.
          bindPositionSwitchRecompute(engine, this.ruleService, ctx.logger as any, this.queues);

          // [ADR-0142 D7] …and a rule whose recipient is a QUEUE changes
          // audience when the queue's own rows move: a member specification
          // added or removed, the queue deleted. Same placement and reasoning.
          bindQueueRecipientRecompute(engine, this.ruleService, ctx.logger as any);

          // [#3896] Authoring a rule in Setup is a plain INSERT on
          // sys_sharing_rule — it bypasses defineRule's validation, so the
          // match-all criteria gate has to sit on the table itself too.
          bindRuleCriteriaGuard(engine, ctx.logger as any);

          // [#30621] …and so must the refusal of a rule whose object is not
          // under record-sharing enforcement: it would save and share nothing.
          // [ADR-0170 D3] So must that of a rule for a business unit where
          // the object's storage cannot match a person to one.
          if (this.service) bindRuleObjectEnforcementGuard(engine, this.service, this.ruleService);

          // [#38254] …and so must the refusal of a `user` recipient that
          // names no user the rule could share with (`defineRule`'s own
          // verdict, #33912): it would save and grant no one access.
          if (this.service) bindRuleRecipientGuard(engine, this.service);

          // [#42847] …and so must the refusal of any other reference that names
          // nothing: an unknown object, position, team, business unit, queue,
          // recipient field or criteria field (`defineRule`'s own verdict).
          if (this.service) bindRuleReferenceGuard(engine, this.service, this.ruleService);

          // [ADR-0131 D6 regime C] …and so must the refusal of a row, new or
          // renamed, that takes a declared rule's name: `defineRule` makes it
          // for its own callers. A declared rule is customised by a clone
          // under another name plus the declared rule switched off in the
          // activation ledger, whose writes reconcile its grants at once.
          bindDeclaredRuleNameGuard(engine, this.ruleService);
          // [ADR-0170 D5, ADR-0172 D2] Under unit rows the switch and what it removes are one transaction,
          // or one savepoint of the caller's.
          bindSharingRuleActivationReconcile(engine, this.ruleService, unitRows ? { requireTransaction: 'savepoint' } : {});

          // [#2909 T1] Stamp `customized` on admin edits of seeded rules so
          // a customized copy keeps answering for its name — the declared
          // rule is not served beside it (ADR-0131 D2), and the ownership
          // ceremony deletes only uncustomized copies.
          unbindRuleProvenanceStamp(engine);
          bindRuleProvenanceStamp(engine, ctx.logger as any);

          // [#2926 ③] Reconciling existing rows against every rule is
          // deferred to `kernel:bootstrapped` (below): seed data is loaded on
          // `kernel:ready` (raced against a budget, and the AppPlugin's seed
          // hook is a *different* kernel:ready handler), so a backfill here
          // would race the very records it must materialize. `kernel:bootstrapped`
          // fires only after every kernel:ready handler has settled.
        } else {
          ctx.logger.warn('SharingServicePlugin: engine has no hook API — sharing rule auto-evaluation disabled');
        }
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: sharing-rule subsystem not started', { error: err?.message });
      }

      // A day in a rule's criteria is the day of the record's organization, and
      // that organization's time zone changes with no write to the record.
      if (this.ruleService && typeof engine.registerHook === 'function' && typeof engine.unregisterHooksByPackage === 'function') {
        this.zoneChanges = new ZoneChangeRecompute({
          engine: engine as unknown as ZoneChangeEngine,
          rules: this.ruleService,
          settings: () => {
            try { return ctx.getService<ZoneChangeSettings>('settings'); } catch { return undefined; }
          },
          backfillEnded: () => this.declaredRuleBackfill,
          logger: ctx.logger as any,
          shouldStop: () => this.stopping,
        });
        this.zoneChanges.bind();
      }

      // A unit membership and a position assignment count within their dates,
      // and a date passes with no write for the hooks above to answer.
      // [#46671] Its job row is read by nothing at this phase, so the boot goes on beside it.
      void runBesideBoot(ctx, 'kernel:ready', 'sharing: passed-date job', () => this.startPassedDateRecompute(engine, ctx));

      // ── Share-Link service (capability tokens) ────────────────
      //
      // Registered alongside the principal-based sharing service so
      // both surfaces resolve through the same kernel. The HTTP
      // endpoints are optional — services that just want programmatic
      // access can set `registerShareLinkRoutes: false` and call the
      // service via `ctx.getService('shareLinks')`.
      try {
        this.linkService = new ShareLinkService({
          engine: engine as SharingEngine,
          // [#5190] The cascade / orphan sweep report through the plugin logger.
          logger: ctx.logger as any,
          // [ADR-0111 D8] Let a record's share-manager (owner / Modify All)
          // revoke a link someone else minted on their record. `this.service`
          // is constructed above, so the probe is available whenever the
          // engine is.
          canManageShares: this.service
            ? (o, r, c) => this.service!.canManageShares(o, r, c as any)
            : undefined,
          // [ADR-0111 D8 rule 1, ruling 5950188467 (A′)] The record's owner and
          // an explicit Modify-All holder may mint where the visibility read
          // refuses them: `canManageShares`' own owner and bypass branches,
          // without its hierarchy-depth branch.
          canMintWithoutVisibility: this.service
            ? (o, r, c) => this.service!.canMintWithoutVisibility(o, r, c as any)
            : undefined,
        });
        ctx.registerService('shareLinks', this.linkService);

        if (this.options.registerShareLinkRoutes !== false) {
          // [#4251 B5] Canonical name FIRST, alias second. This read was
          // `http-server`-only, and that is the DEPRECATED alias: the ledger
          // records `http.server` as canonical and as the only name present on
          // every provider path (`runtime.ts`'s `config.server` path registers
          // no alias). On that path the share-link REST routes silently never
          // mounted. Per-name `try` because `getService` throws on an empty
          // slot, so both names cannot share one `try` (#4393).
          // Neither name present → no HTTP server; the service stays reachable
          // via getService.
          const readServer = (name: string): IHttpServer | null => {
            try { return ctx.getService<IHttpServer>(name); } catch { return null; }
          };
          const http: IHttpServer | null = readServer('http.server') ?? readServer('http-server');
          if (http) {
            // [Finding-2] Derive the caller from the platform's VERIFIED
            // resolution (session / API key / OAuth), never from spoofable
            // `x-user-id` headers. An unresolvable request → anonymous (the
            // authed routes then 401).
            //
            // [commit 8e13ca876 / #6430 — maintainer ruling A, 2026-08-07] The envelope is
            // handed on WHOLE. This assembly used to name four fields
            // (`userId`/`tenantId`/`positions`/`permissions`) and the resulting
            // object was passed straight into `engine.find` as the [Finding-2]
            // visibility check's context — so `accessible_org_ids`,
            // `org_user_ids`, `systemPermissions`, `posture` and
            // `tabPermissions` never reached enforcement. Under the `group`
            // tenancy posture `accessible_org_ids` IS the Layer 0 wall
            // (ADR-0105 D2) and an absent set DENIES, so link creation answered
            // a blanket 403 on a posture that ships. `posture` is likewise
            // resolved once by the resolver and carried (ADR-0095 D2) — never
            // re-derived at the enforcement site, which is exactly what a
            // per-site subset forces the next layer to do.
            //
            // A spread, not a field list, on purpose: a field list is how this
            // seam broke, and it breaks again the day `ResolvedAuthzContext`
            // grows a dimension nobody remembers to add here. The route's own
            // 401 decision reads `userId` off the same object (see
            // `ShareLinkExecutionContext` in the contract for that boundary).
            const ql = engine;
            const verifiedContextFromRequest = async (req: IHttpRequest): Promise<ExecutionContext> => {
              try {
                const headers = webHeadersOf(req);
                const getSession = async (h: any) => {
                  try {
                    // Both members are OPTIONAL on the contract, and that is
                    // load-bearing: the shipped plugin-auth registers an
                    // `AuthManager`, which has no `api` member at all (#4127
                    // batch 4), so on every real stack this falls through to
                    // `getApi()`. Typed, the optionality is visible; erased, the
                    // dead first branch looked like the primary path.
                    const authService = ctx.getService<IAuthService>('auth');
                    let api: AuthSessionApi | undefined = authService?.api;
                    if (!api && typeof authService?.getApi === 'function') api = await authService.getApi();
                    return await api?.getSession?.(inProcessSessionReadInput(h));
                  } catch {
                    return undefined;
                  }
                };
                // [#15349] The posture is an authorization INPUT, resolved for
                // THIS door before the resolver runs. Omitting it is what left
                // every posture-conditional refusal unreachable here — see
                // `resolveAdmissionTenancyPosture` for the classification and
                // for why this plugin's two existing `tenancy` probes are not
                // the value an admission decision may read.
                const tenancyPosture = await this.resolveAdmissionTenancyPosture(ctx);
                // [#23287, ruling C′ item 3] The auth service's per-user
                // posture computation, for the shared key-admission seam.
                let authService: IAuthService | undefined;
                try {
                  authService = ctx.getService<IAuthService>('auth');
                } catch {
                  authService = undefined;
                }
                const authz = await resolveAuthzContext({
                  ql,
                  headers,
                  getSession,
                  tenancyPosture,
                  userAuthGates: userAuthGateSourceOf(authService),
                  // [#23367] The API-key lifecycle policy, from the same service.
                  apiKeyLifecycle: apiKeyLifecyclePolicySourceOf(authService),
                  // [#31898] Where the request came from, for the `credential_use` row an
                  // admitted API key writes; the auth service applies the trust rule.
                  client: credentialUseClientFor(authService, { headers, remoteAddress: req.remoteAddress || undefined }),
                });
                // [ADR-0069 · #23287] The envelope carries the posture the
                // shared resolver decided for whichever credential admitted
                // the caller (`authz.authGate`): a held session's own, or an
                // API key owner's account-scope posture. The share-link
                // family's door (`registerShareLinkRoutes`) refuses a context
                // carrying it with the gate's `403`. Absent for every healthy
                // caller, and for a key whose owner holds only a
                // `credential`-scope posture.
                //
                // `isSystem: false` states what the absence of the flag already
                // means (ADR-0118 D2: absence is never system) and matches what
                // both sibling transports build — `rest-server.ts` and
                // `runtime/src/security/resolve-execution-context.ts`.
                return { ...authz, isSystem: false };
              } catch (err) {
                // [commit 6a180e42d] Degrading an outage to `{}` answers 401 — the same
                // answer a genuine anonymous caller gets. Re-raised so the
                // outage is not laundered into an authentication verdict.
                if (isAuthzStoreUnavailableError(err)) throw err;
                // [#23367, ruling A] A key its own lifecycle refused (revoked,
                // expired, inactive) is re-raised too: the family's door answers
                // a throw that declares its status with that status and code, so
                // the caller is told the key's state and date, not a bare 401.
                if (isApiKeyLifecycleRefusalError(err)) throw err;
                return {}; // anonymous → authed routes 401
              }
            };
            registerShareLinkRoutes(http, this.linkService, engine as SharingEngine, {
              basePath: this.options.shareLinkBasePath,
              contextFromRequest: verifiedContextFromRequest,
              sessionHolds: (req, context) => {
                // The envelope above carries which credential admitted the caller.
                if ((context as ResolvedAuthzContext).credential !== 'session' || !context.userId) return undefined;
                let authService: IAuthService | undefined;
                try {
                  authService = ctx.getService<IAuthService>('auth');
                } catch {
                  authService = undefined;
                }
                return admittingSessionAsk({ authService, headers: webHeadersOf(req), userId: context.userId });
              },
              // The resolve answer's object label, in the request's locale. Read
              // per request: the i18n plugin may register after this one.
              i18n: () => {
                try {
                  return ctx.getService<II18nService>('i18n');
                } catch {
                  return undefined;
                }
              },
              // The metadata protocol, for the object's packaged base (a renamed
              // object keeps its rename, as on the meta door).
              protocol: () => {
                try {
                  return ctx.getService<ShareLinkLabelProtocol>('protocol');
                } catch {
                  return undefined;
                }
              },
              // The security service the public answers are shaped through:
              // capped to the link owner's readable fields, shaped for a
              // reader who holds nothing. Read per request, like the two above.
              security: () => {
                try {
                  return ctx.getService<ShareLinkShapeSecurity>('security');
                } catch {
                  return undefined;
                }
              },
            });
            ctx.logger.info(
              'SharingServicePlugin: share-link routes mounted at ' +
                (this.options.shareLinkBasePath ?? '/api/v1/share-links'),
            );
          } else {
            ctx.logger.warn(
              'SharingServicePlugin: no HTTP server — share-link REST routes not registered. ' +
                'ShareLinkService is still reachable via kernel.getService("shareLinks").',
            );
          }
        }
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: share-link subsystem not started', { error: err?.message });
      }

      // [#30209 row 5 B] The objects a sharing rule can take effect on, for
      // Setup's sharing-rule object picker. Mounted whenever an HTTP server is
      // present; with no rule service running it answers 501 rather than an
      // unmounted path (see `shareable-objects-routes.ts`).
      this.mountShareableObjectsRoute(ctx);
    });

    // [ADR-0155 ② ruled R1 at boot] Registered BEFORE the passes below, so a
    // host in D4's second class (a middleware or a find hook registered for
    // `sys_record_share` by name) is refused before any of them runs and
    // before any request is served (`kernel:listening` has not opened the
    // socket). Judged here, not at `kernel:ready`: other plugins register
    // their read middlewares and find hooks in their own `kernel:ready`
    // handlers, so only now is every registration final. Only where a
    // producer writes the leaf: the sharing service is registered, and
    // plugin-security's read paths ask that service for its read filter too.
    // See `share-arm-boot.ts`.
    ctx.hook('kernel:bootstrapped', async () => {
      if (!this.service) return;
      const refusal = shareGrantRegistrationRefusal(this.engine as any, ctx.logger as any);
      if (refusal) throw refusal;
    });

    // An author bypass entry never removes row scoping from an object that has
    // an owner: a kernel whose entries name one registered at boot is refused
    // here, where every boot-time registration is final. An owned object
    // registered later is judged on every call. See `bypass-objects.ts`.
    ctx.hook('kernel:bootstrapped', async () => {
      if (!this.service) return;
      const owned = this.service.ownedAuthorBypassEntries();
      if (owned.length > 0) throw new OwnedObjectBypassError(owned);
    });

    // [ADR-0139 D7.2, D7.3, D7.4] Where a task or a note derives no read
    // access from its primary record, said once and refusing nothing. Judged
    // here for the reason above: every registration is final. An instrument
    // only; the arm is judged again on every read. See
    // `primary-record-read-arm.ts`.
    ctx.hook('kernel:bootstrapped', async () => {
      if (!this.service) return;
      try {
        reportPrimaryRecordArmAtBoot(this.engine as any, ctx.logger as any);
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: the primary-record read report (kernel:bootstrapped) failed', { error: err?.message });
      }
    });

    // [ADR-0117 D1] The stored or installed private objects whose owner the
    // platform cannot read yet, named once. A report: it refuses nothing. See
    // `private-object-owner-report.ts`.
    ctx.hook('kernel:bootstrapped', async () => {
      if (!this.service) return;
      try {
        reportPrivateObjectsWithoutReadableOwner(this.engine as any, ctx.logger as any);
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: the private-object owner report (kernel:bootstrapped) failed', { error: err?.message });
      }
    });

    // [#2926 ③] Materialize sharing grants for rows already present at boot.
    // [#13533] SeedLoader rows used to be the headline case, because the rule
    // hooks short-circuited on `isSystem` and so never produced a
    // `sys_record_share` for them; that skip is gone. What still lands here is
    // every row no hook reached — written before its object's hooks were bound,
    // or while its rule was inactive — plus the withdrawal half, which no write
    // hook can do: this pass is handed EVERY rule, so an inactive one has its
    // grants purged (#4433). Runs on `kernel:bootstrapped` — the anchor that
    // fires after every `kernel:ready` handler (including the AppPlugin seed
    // loader) has settled. Idempotent: a runtime write that already
    // materialized a grant is reconciled to the same state.
    ctx.hook('kernel:bootstrapped', async () => {
      // [ADR-0150 D8 rows R5, R6, R13] Managed sharing-rule rows, queue
      // members and assignment cursors gain the package that holds the
      // declared item they name, from its one package holder; the ambiguous
      // set is reported, never bound. Before the rule passes below, so the
      // rule-row writes it makes are reconciled by them, not one by one. Never
      // fails the boot. See `stored-declaration-package-backfill.ts`.
      const namePackages = async (): Promise<void> => {
        try {
          await backfillStoredDeclarationPackagesAtBoot(this.engine as any, (this.engine as any)?.registry, ctx.logger as any);
        } catch (err: any) {
          ctx.logger.warn('SharingServicePlugin: declared-item package backfill (kernel:bootstrapped) failed', { error: err?.message });
        }
      };

      // [#3865] Normalise retired `access_level: 'full'` rows FIRST, so the
      // rule reconcile below materialises grants from already-canonical rules
      // (and any `full` share rows it re-grants land as `edit` in one pass
      // instead of being rewritten on the next boot).
      const normaliseLevels = async (): Promise<void> => {
        try {
          if (this.engine) await backfillRetiredAccessLevels(this.engine, ctx.logger as any);
        } catch (err: any) {
          ctx.logger.warn('SharingServicePlugin: access-level backfill (kernel:bootstrapped) failed', { error: err?.message });
        }
      };

      // [#46671] Side by side: one writes the package columns and the other the
      // access level, and neither selects its rows by what the other writes.
      await Promise.all([namePackages(), normaliseLevels()]);

      // A person's grant stored as more than one row becomes one. After the
      // level normalisation above, so its levels compare. See
      // `repeated-manual-grants.ts`.
      try {
        if (this.engine) await mergeRepeatedManualGrants(this.engine, ctx.logger as any);
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: merging repeated manual grants (kernel:bootstrapped) failed', { error: err?.message });
      }

      // [#5103] Reclaim share rows whose RECORD no longer exists — the
      // convergence path for orphans the cascade could not have caught: rows
      // that predate it, a hook that failed, a process that died between the
      // delete and the revoke, and deletes on the one posture the cascade
      // deliberately skips (an unmarked system object). Runs BEFORE the
      // rule-grant passes and outside the `ruleService` guard: this sweep is
      // source-agnostic and must also run when the rule service failed to
      // start.
      //
      // Bounded per boot (keyset pages + a scan cap that reports itself) so a
      // table that only grows cannot make startup cost grow with it.
      const sweepShares = async (): Promise<void> => {
        try {
          if (this.service) {
            const swept = await this.service.sweepOrphanedRecordShares();
            if (swept.truncated) {
              ctx.logger.info(
                'SharingServicePlugin: orphaned share sweep hit its per-boot scan cap — the remaining ' +
                  'rows are examined on the next boot',
                { scanned: swept.scanned, revoked: swept.revoked },
              );
            }
          }
        } catch (err: any) {
          ctx.logger.warn('SharingServicePlugin: orphaned record-share sweep (kernel:bootstrapped) failed', { error: err?.message });
        }
      };

      // [#5190] The same pass for `sys_share_link`. Separate try/catch, not a
      // second statement inside the one above: a driver error reclaiming grants
      // must not also skip the capability tokens, which are the leftovers that
      // do not need a named recipient to be exercised. Same bounded shape
      // (keyset pages, a self-reporting scan cap), and — like the share sweep —
      // it runs whether or not the rule service started.
      const sweepLinks = async (): Promise<void> => {
        try {
          if (this.linkService) {
            const swept = await this.linkService.sweepOrphanedShareLinks();
            if (swept.truncated) {
              ctx.logger.info(
                'SharingServicePlugin: orphaned share-link sweep hit its per-boot scan cap — the ' +
                  'remaining rows are examined on the next boot (they cannot be resolved meanwhile: ' +
                  'the token check re-asks whether the record exists)',
                { scanned: swept.scanned, revoked: swept.revoked },
              );
            }
          }
        } catch (err: any) {
          ctx.logger.warn('SharingServicePlugin: orphaned share-link sweep (kernel:bootstrapped) failed', { error: err?.message });
        }
      };

      // Side by side: two tables, and neither sweep reads what the other removes.
      await Promise.all([sweepShares(), sweepLinks()]);

      const ruleService = this.ruleService;
      if (!ruleService) return;
      // Looked at before the passes below read the declarations: one that changes under them is a difference after them.
      if (this.engine) {
        this.declaredSource = new DeclaredSourceFollow({
          engine: this.engine as unknown as DeclaredSourceFollowDeps['engine'],
          rules: ruleService,
          backfillEnded: () => this.declaredRuleBackfill,
          logger: ctx.logger as any,
          shouldStop: () => this.stopping,
        });
        try {
          await this.declaredSource.begin();
        } catch (err: any) {
          ctx.logger.warn('SharingServicePlugin: the declared sharing rules could not be read before the start judged them', { error: err?.message });
        }
      }
      // The seeds and the late plugins have registered their objects by now.
      this.otherObjectsRuleHooks?.bind();
      // [ADR-0170 D3, D7] Where grants name a unit: the rules that share nothing
      // because their object's storage cannot serve such a grant, and what the
      // passes below have to move. See `unit-row-upgrade.ts`.
      if (this.unitRowUpkeep) {
        // [ADR-0172 D2] The seeds and the late plugins have registered their objects by now.
        this.recordUnits?.bind();
        try {
          reportUnservedUnitRules(
            await ruleService.listEveryRule({}, { isSystem: true } as any), (rule) => ruleService.unitRuleRefusal(rule), ctx.logger as any,
          );
        } catch (err: any) {
          ctx.logger.warn('SharingServicePlugin: the report of business-unit rules that share nothing failed', { error: err?.message });
        }
        await this.unitRowUpkeep.beforeBootPasses();
      } else {
        // Nothing waits for this report, and each such rule already shares with nobody.
        runAfterBoot(ctx, 'sharing: report of the rules that take a business unit from the record', () => ruleService.reportUnservedRecordUnitRules());
      }
      try {
        // [#4433] EVERY stored rule, not `activeOnly` — a deactivated rule's
        // grants are withdrawn by reconciling it, so excluding inactive rules
        // made the boot pass structurally incapable of repairing them.
        // Declared rules are not reconciled here: under a wall each is served
        // once per organization, and their backfill runs once per rule
        // version, in the background after `kernel:listening` (below).
        const rules = (await ruleService.listEveryRule({}, { isSystem: true } as any))
          .filter((rule) => !isDeclaredSharingRule(rule));
        const resumed: string[] = [];
        await backfillRuleGrants(ruleService, rules, ctx.logger as any, {
          passes: this.rulePasses,
          shouldStop: () => this.stopping,
          resumed: (rule) => resumed.push(rule),
        });
        // A rule that went on from where the last process stopped has not had
        // the records before that place read at this boot, and rows no hook
        // reached (above) may be among them: it is read whole once more, in the
        // background, so a boot still reconciles every stored rule in full.
        if (resumed.length > 0) {
          runAfterBoot(ctx, 'sharing: whole recompute of the resumed sharing rules', async () => {
            await backfillRuleGrants(ruleService, resumed.map((id) => ({ id })), ctx.logger as any, {
              shouldStop: () => this.stopping,
            });
          });
        }
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: boot rule backfill (kernel:bootstrapped) failed', { error: err?.message });
      }
      // [#4433] Grants whose rule row is gone entirely are unreachable by
      // reconciling rules — there is no rule left to iterate. Sweep them
      // separately so "the rule is gone" and "its access is gone" mean the
      // same thing after a restart, whichever path removed the rule.
      try {
        await ruleService.sweepOrphanedRuleGrants();
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: orphaned rule-grant sweep (kernel:bootstrapped) failed', { error: err?.message });
      }
      // The declared-rule backfill's revoke half, before listening, for each
      // declared rule whose version is not recorded; with it, the recipient
      // check of every other declared rule, and the markers of rules no longer
      // declared go. See `declared-rule-backfill.ts`.
      if (this.engine) {
        try {
          this.declaredRuleBackfillPlan = await prepareDeclaredRuleBackfill({
            engine: this.engine,
            rules: ruleService,
            passes: this.rulePasses,
            logger: ctx.logger as any,
            shouldStop: () => this.stopping,
          });
        } catch (err: any) {
          ctx.logger.warn('SharingServicePlugin: declared rule backfill (kernel:bootstrapped) failed — no rule ' +
            'version is recorded, so the next boot runs it again', { error: err?.message });
        }
      }
      // [ADR-0168 M1, D4.7] …and every object served narrower than its app
      // declares it (a customer's difference, or an unreadable one served
      // `private`) has its rules reconciled, so a rule shares what it says on
      // the records that exist. See `adjusted-default-visibility-reconcile.ts`.
      try {
        await reconcileAdjustedDefaultVisibilityAtBoot(
          (this.engine as { registry?: AdjustedVisibilityRegistry } | undefined)?.registry,
          ruleService,
          ctx.logger as any,
        );
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: adjusted default-visibility reconcile (kernel:bootstrapped) failed', { error: err?.message });
      }
      // Withdrawal is now complete for this boot; runtime rule writes own it
      // from here (see bindRuleRebindTriggers).
      this.ruleGrantsBootReconciled = true;
      await this.declaredSource?.start();
    });

    // The declared-rule backfill's grant half: after the server listens, and
    // never awaited by the boot — a kernel holding many organizations does not
    // wait on it to serve. Its revoke half already ran before listening, so
    // until it reaches a record, that record's recipient simply holds no grant
    // from the rule: a pending pass narrows a read, never widens one.
    ctx.hook('kernel:listening', async () => {
      const ruleService = this.ruleService;
      const engine = this.engine;
      const plan = this.declaredRuleBackfillPlan;
      if (!ruleService || !engine || !plan) {
        this.declaredRuleBackfillDone = true;
        return;
      }
      this.declaredRuleBackfillPlan = null;
      this.declaredRuleBackfill = runDeclaredRuleBackfill({
        engine,
        rules: ruleService,
        plan,
        logger: ctx.logger as any,
        shouldStop: () => this.stopping,
      }).catch((err: any) => {
        ctx.logger.warn('SharingServicePlugin: declared rule backfill failed — no rule version was recorded ' +
          'past the failure, so the next boot runs it again', { error: err?.message });
        return null;
      }).finally(() => { this.declaredRuleBackfillDone = true; });
    });

    // [ADR-0155 ② ruled R2, ADR-0111 D10] The visible trail of the storage
    // rows' tightening: the objects whose share grants stopped counting at the
    // switch and that hold share rows, named once per boot at `warn`. A
    // report, so it runs after the boot, whether or not the rule service
    // started, and never fails the boot.
    runAfterBoot(ctx, 'sharing: inert share grant report', async () => {
      if (!this.service) return;
      try {
        await reportInertShareGrantHolders(this.service, registeredObjectNames(this.engine), ctx.logger as any);
      } catch (err: any) {
        ctx.logger.warn('SharingServicePlugin: the report of share grants that no longer count failed', { error: err?.message });
      }
    });
  }
}

/**
 * [#12260] The END USER's half of the by-id write refusal.
 *
 * This middleware's refusal declares `{ code: 'FORBIDDEN', status: 403 }`, so
 * `@objectstack/rest` answers it through the DECLARED-status arm and ships
 * `error.message` to the client as the body's human-readable `error` — which
 * Console renders verbatim in a toast. One hardcoded English sentence
 * therefore reached a business user in a fully Chinese deployment as the only
 * thing they were told about why their save failed.
 *
 * Rendered through the SHARED Operation Message Catalog
 * (`@objectstack/spec/system`), not a second mechanism: same `errors.<key>`
 * override address, same resolution ladder (deployment override -> locale
 * catalog -> `en` -> the key), same guarantee that a misbehaving i18n service
 * cannot turn a 403 into a 500. `plugin-security`'s `userFacingDenialMessage`
 * is the sibling consumer this mirrors, and `plugin-approvals`'
 * `userFacingRefusal` (#11993) is the same conversion one card earlier.
 *
 * ⛔ ONE key for BOTH write verbs, which is the catalog's own ruling and not a
 * shortcut taken here: the user's situation (they can see this record, they
 * cannot change it) and their remedy (ask its owner, or an administrator) are
 * identical for `update` and `delete`. WHICH verb was refused is a developer
 * fact and stays on `developerMessage`, on the structured `details`, and — for
 * `delete` — on the ADR-0111 D10 breadcrumb that keeps its own wording.
 *
 * The `FORBIDDEN:` prefix is NOT part of what this renders. It is wire
 * contract (ADR-0111's `CODE: message` idiom, which the share routes read and
 * strip) and it is applied by the caller around this sentence.
 *
 * The translator is resolved LAZILY, per refusal, for the reason ADR-0029 D8
 * makes structural: the i18n service is contributed by a different plugin that
 * may start after this one, so a lookup captured when the middleware was built
 * would pin `undefined` for the life of the process. Absent is a SUPPORTED
 * stack, not a degraded one — the built-in catalog still renders the caller's
 * locale; what the translator adds is the documented override address
 * `errors.record_write_denied`.
 */
function userFacingWriteDenial(
  locale: string | undefined,
  messageTranslator?: () => ValidationMessageTranslator | undefined,
): string {
  let translate: ValidationMessageTranslator | undefined;
  try {
    translate = messageTranslator?.();
  } catch {
    // i18n is optional and late-bound; the built-in catalog still renders the
    // caller's locale without it.
    translate = undefined;
  }
  return renderOperationMessage({ messageKey: 'record_write_denied' }, { locale, translate });
}

/**
 * The registered `multi-company-gate`, or `undefined` where nobody registered
 * one. A gate that is registered and cannot be built throws, so that it never
 * reads as "none".
 */
async function multiCompanyGateOf(ctx: PluginContext): Promise<IMultiCompanyGate | undefined> {
  const kernel = ctx.getKernel?.();
  if (typeof kernel?.getServiceAsync === 'function') {
    try {
      return await kernel.getServiceAsync<IMultiCompanyGate>(MULTI_COMPANY_GATE_SERVICE);
    } catch (error) {
      if (isServiceNotRegisteredError(error)) return undefined;
      throw error;
    }
  }
  // A kernel without service factories (`LiteKernel`): "not registered" is the one thing its lookup can throw.
  try { return ctx.getService<IMultiCompanyGate>(MULTI_COMPANY_GATE_SERVICE); } catch { return undefined; }
}

/**
 * [#12260] The deployment i18n lookup this plugin hands its middleware, read
 * through `PluginContext` on every refusal rather than captured at start().
 * See {@link userFacingWriteDenial} for why late binding is the requirement
 * and not a defensive habit.
 */
function pluginMessageTranslator(ctx: PluginContext): () => ValidationMessageTranslator | undefined {
  return () => {
    const i18n = ctx.getService<II18nService>('i18n');
    const t = i18n?.t;
    if (typeof t !== 'function') return undefined;
    return (key: string, loc: string, params?: Record<string, unknown>) => t.call(i18n, key, loc, params);
  };
}

/**
 * Build the engine middleware that injects read filters and gates
 * write operations. Exported so it can be unit-tested without booting
 * a kernel. `log` is optional — the [ADR-0111 D10] delete-denial breadcrumb
 * is best-effort and absent in unit tests.
 *
 * [#5493] The by-id write gate DEFERS before it hard-refuses: a refusal is
 * checked against `service.probeAuthoredRowWrite`, the security service's
 * app-authored RLS verdict, and only stands when that verdict is not `admit`.
 * The probe is reached through the `security` late-binding the passed
 * {@link SharingService} already holds, so this builder's signature — and every
 * caller of it — is unchanged, and a stack without `@objectstack/plugin-security`
 * behaves exactly as before.
 */
export function buildSharingMiddleware(
  service: SharingService,
  log?: { warn?: (msg: string, meta?: any) => void },
  /**
   * [#12260] Deployment i18n lookup for the by-id write refusal's user-facing
   * sentence — an `II18nService.t`-compatible function, resolved LAZILY per
   * refusal. Optional and additive: every existing caller (six suites in
   * `plugin-security`, two here) passes two arguments and is unchanged, and a
   * stack without it still renders the caller's locale from the built-in
   * catalog. See {@link userFacingWriteDenial}.
   */
  messageTranslator?: () => ValidationMessageTranslator | undefined,
  /**
   * [ADR-0170 D2] A person's business units, a new reader for each operation.
   * Without it a person's own read of `sys_record_share` is the rows that name
   * them or that they granted. {@link SharingServicePlugin} always passes it.
   */
  callerUnits?: () => CallerUnits,
): EngineMiddleware {
  return async function sharingMiddleware(ctx: OperationContext, next: () => Promise<void>) {
    const op = ctx.operation;
    const exec = ctx.context as any;

    // READS — AND the visibility filter into the AST.
    if (op === 'find' || op === 'findOne' || op === 'count' || op === 'aggregate') {
      // [ADR-0111 D5] `sys_record_share` sits on the sharing BYPASS list (the
      // enforcement queries must not recurse through their own gate), which
      // used to leave its read surface wide open: any authenticated caller
      // could enumerate every share row via `/data/sys_record_share` ("who can
      // see what", plus the share ids the revoke gate protects). What a
      // non-system caller is served instead, and what "granted to me" means in
      // its filter, is `own-share-read.ts`.
      if (ctx.object === OWN_SHARE_READ_OBJECT && !exec?.isSystem) {
        const ast: any = ctx.ast ?? {};
        const own = await ownShareRead(exec, ast.where, (ctx.options as any)?.where, callerUnits?.());
        if (own.where !== ast.where || own.scope) {
          // [#8430] The caller's half of the two marks, as in the general read
          // merge below; the module above marks what it adds.
          vouchCallerWhereBeforeRewrite(ast, ctx.options);
          // [ADR-0155 plan step 6] `where` only, as in the general read merge
          // below: the AST's `filter` key is not walked by the executor seam
          // and no driver reads it, so the scope is no longer mirrored there.
          ast.where = own.scope ? composeAnd(own.where, own.scope) : own.where;
          ctx.ast = ast;
        }
        return next();
      }
      let filter = await service.buildReadFilter(ctx.object, exec ?? {});
      // [#8430, extending #8220 / A of the #7929 ruling] Mark the injected
      // sharing scope `'policy'` at the moment it is produced, BEFORE any
      // composition blurs it into a shared `$and`. Its refusals keep the
      // #7929 redaction — which is what they already got as an unmarked
      // subtree, so this changes no behaviour; it makes the withhold a
      // DECLARED verdict instead of an accident of the mark's absence, and
      // that matters the moment such a scope is ever nested inside a subtree
      // some other boundary vouched (an unmarked node INHERITS its ancestor's
      // mark positionally — `resolveFilterSubtreeProvenance`, innermost wins).
      markFilterSubtreeProvenance(filter, 'policy');
      // [ADR-0090 D10] Agent/service intersection on the OWD/sharing axis. When
      // the principal acts on behalf of a user, the owner-match and record
      // shares are IDENTITY-scoped — so we re-run the visibility filter under
      // the DELEGATOR's own identity + depth (stashed by plugin-security as
      // `__delegatorReadScope`) and AND it in. The delegated principal then
      // sees only rows BOTH identities may see (an over-privileged agent can
      // never exceed the user it stands in for). Non-delegated path unchanged.
      if (exec?.onBehalfOf?.userId) {
        const delFilter = await service.buildReadFilter(ctx.object, {
          ...exec,
          userId: exec.onBehalfOf.userId,
          onBehalfOf: undefined,
          __readScope: exec.__delegatorReadScope,
        });
        // [#8430] The delegator's visibility filter is policy the caller never
        // wrote either. Marked on its own object, so the `$and` wrapper
        // `composeAnd` builds around the pair leaves both arms marked.
        markFilterSubtreeProvenance(delFilter, 'policy');
        filter = composeAnd(filter, delFilter);
      }
      if (filter) {
        const ast: any = ctx.ast ?? {};
        // [#8430] The author half, and the only user-visible change on this
        // card: vouch the caller's own predicate BEFORE the rewrite below
        // makes it unrecognisable to every later boundary.
        vouchCallerWhereBeforeRewrite(ast, ctx.options);
        // [ADR-0155 plan step 6] `where` only. The scope used to be mirrored
        // under the AST's `filter` key too, which the engine's executor seam
        // does not walk and no driver reads; it now carries the share-grant
        // leaf, which must never sit where the seam does not judge it.
        ast.where = composeAnd(ast.where, filter);
        ctx.ast = ast;
      }
      return next();
    }

    // WRITES — gate on the per-VERB check. [ADR-0111 D3] update and delete no
    // longer share a gate: `canEdit` accepts an edit-level share, `canDelete`
    // does not (a share widens which rows a principal reaches, never which
    // verbs). The middleware picks the gate by the write CLASS of `op`
    // (`rlsOperationForVerb`, #30237): a `purge` is judged as the `delete` it
    // is, so the permanent delete of a row by id asks `canDelete`, and a bulk
    // permanent delete is scoped to the rows the caller may delete.
    const writeClass = rlsOperationForVerb(op);
    if (writeClass === 'update' || writeClass === 'delete') {
      const verb: 'update' | 'delete' = writeClass;
      const data: any = ctx.data;
      const options: any = ctx.options;
      const id = engineByIdTarget(verb, data, options);
      // [#30237] The recycle bin's own doors — `restore(entryId)`,
      // `purge(entryId)`, `empty(object)` — dispatch their verb with no id and
      // no AST: they address no live row, so there is no row to gate and no
      // query to scope here (the engine checks the entry's owner and the
      // tenant wall itself). Only a verb that is not update/delete itself
      // arrives this way; an ordinary update/delete keeps its path below.
      if (id == null && !ctx.ast && op !== 'update' && op !== 'delete') return next();
      if (id != null) {
        // [#27175] The by-id gate is ONE service method,
        // `SharingService.admitsByIdWrite`, and this middleware refuses exactly
        // when it answers `false` — so a reader that must know whether this
        // write would pass (the record field-access answer's `writable`) asks
        // the code the write meets. Its calls, in order: the per-verb gate
        // (`canEdit` / `canDelete`); [ADR-0090 D10] the same gate for the
        // delegator of an on-behalf-of write, which may only touch rows the
        // delegator could touch; and, on a refusal, the deferral below.
        //
        // [#5493 / maintainer ruling 2026-08-08, issue comment 5226389104]
        // Row-level write authority is ONE composite determination. Before
        // this middleware HARD-REFUSES a by-id write, it asks the other half
        // whether an APP-AUTHORED RLS widener admits this row by declaration.
        //
        // The measured defect: on an object where record sharing enforces
        // (a `private`/`public_read` OWD *and* an `owner_id` field), this
        // gate answered FORBIDDEN before RLS was ever consulted, so an
        // app-declared update-widener was never asked. On an object where
        // sharing ABSTAINS — a `public` model, `controlled_by_parent`, or no
        // `owner_id` column — `canEdit` already answered `true` and the same
        // widener worked. Half a mechanism, discriminated by a property no
        // author declares.
        //
        // `admit` does NOT authorize the write: it retracts THIS authority's
        // refusal and hands the row to the security pre-image gate, which
        // composes per #6684/#5492 and makes the final row decision. Every
        // other outcome — `abstain`, no security service, a service without
        // the method, a throwing probe — leaves the refusal below untouched,
        // byte for byte.
        //
        // By-id here. The bulk path composes a FILTER rather than a verdict:
        // its twin, the authored policies' own scope ORed into the bulk write
        // scope, sits in the bulk branch below (#37535, ruling record
        // 7190344023 (2a), which replaced the #6736 deferral).
        //
        // [ruling record 8033782226] Not asked of the engine's own referential
        // write: the `set_null` clear of one lookup on a record that points at
        // a deleted one, and the restore's re-link of it. The delete is what the
        // person was authorized for, and the author chose what happens to the
        // link. Told by the engine's mark on the OPERATION, which names the row,
        // the lookup and the value it wrote; ⛔ never by a key of the execution
        // context. Another field beside the lookup is the person's write.
        const mark = verb === 'update' ? ctx.referentialClear : undefined;
        const engineReferentialWrite = mark?.id === String(id) &&
          Object.entries(ctx.data ?? {}).every(([key, value]) => key === 'id' || (key === mark.field && Object.is(value, mark.value)));
        if (!engineReferentialWrite && !(await service.admitsByIdWrite(ctx.object, String(id), verb, exec ?? {}))) {
          // [ADR-0111 D10] A fail-closed delete denial gets a specific,
          // greppable reason so the "edit-share does not grant delete"
          // tightening is diagnosable rather than a mystery 403.
          if (verb === 'delete') {
            log?.warn?.(
              `[sharing] delete denied on ${ctx.object} ${id}: an edit-level share does not grant delete; ` +
                `delete requires ownership, write depth, or Modify All Data (ADR-0111 D3)`,
              { object: ctx.object, recordId: String(id), userId: exec?.userId },
            );
          }
          // [#12260] The DEVELOPER's half — the verb, the object's API name and
          // the row id. This USED TO BE the whole message, which is how it
          // reached an end user's toast in English; the catalog sentence
          // deliberately names none of it (the only spellings available here
          // are an API name and an opaque id, the #7414 vocabulary that must
          // not reach a toast). It is kept where a developer reads it and a
          // user never does: on the error, and in the log line below. REST
          // ships neither `developerMessage` nor `details` on a FORBIDDEN
          // body — only `DELETE_RESTRICTED` forwards a `developerMessage` —
          // so this adds nothing to the wire.
          const developerMessage =
            `[sharing] ${verb} denied on ${ctx.object} ${id}: the caller holds no ${verb} authority ` +
            `over this row (owner match, share depth and Modify All Data all answered no)`;
          log?.warn?.(developerMessage, {
            object: ctx.object,
            recordId: String(id),
            operation: verb,
            userId: exec?.userId,
          });
          // The `FORBIDDEN:` PREFIX STAYS. It is not user copy — it is the
          // ADR-0111 `CODE: message` idiom the share routes read and strip,
          // and it sits beside the `code`/`status` the `/data` door
          // classifies on. Only the SENTENCE after it moved.
          const err: any = new Error(
            `FORBIDDEN: ${userFacingWriteDenial(exec?.locale, messageTranslator)}`,
          );
          err.code = 'FORBIDDEN';
          err.status = 403;
          err.developerMessage = developerMessage;
          err.details = { operation: verb, object: ctx.object, recordId: String(id) };
          throw err;
        }
        return next();
      }

      // Bulk (multi) write — no single id to gate (#2982). AND the writable-rows
      // filter into the AST so the update/delete only touches rows the caller
      // may write, exactly as the read path scopes finds. The verb is threaded
      // through so a bulk DELETE scopes to owned rows alone (no share widening),
      // while a bulk UPDATE keeps the edit-share widening (ADR-0111 D3).
      //
      // [commit 83c661d97, maintainer ruling 2026-08-15] ⛔ This merge carries NO
      // `markFilterSubtreeProvenance` and NO `vouchCallerWhereBeforeRewrite`,
      // and that is RULED, not an oversight. #8220 declares the mark for
      // READ-scope merge boundaries; write-scope refusal semantics stay
      // deliberately unspecified rather than inherited from it. So the
      // asymmetry with the read path above — which marks each injected scope
      // `'policy'` and vouches the caller's `where` `'author'` — is the ruled
      // boundary itself. ⛔ Do not "complete" the pattern here. Why:
      //
      //  - nothing is disclosed by the omission. Unmarked ⇒ WITHHELD, so a
      //    cross-field refusal raised anywhere in this composed tree already
      //    keeps the #7929 redaction. Unmarked is the SAFE fail direction, and
      //    it is what happens today;
      //  - marking the injected filter `'policy'` would therefore change no
      //    behaviour at all, and the only thing the `'author'` vouch would ADD
      //    is the author's own diagnostic on the author's own predicate — an
      //    author-experience gain, never a disclosure fix;
      //  - ⚠️ and that gain is not free, which is the real reason. Vouching the
      //    caller's `where` on a WRITE boundary WIDENS what a bulk
      //    update/delete refusal is permitted to name, on a boundary whose
      //    current behaviour is exactly that redaction. Widening a disclosure
      //    surface is a product decision wearing a lint's clothing;
      //  - and there is no inherited answer to widen it BY. A bulk write that
      //    refuses has already passed the per-verb gate (ADR-0111 D3) and the
      //    `probeAuthoredRowWrite` deferral above, so "what may a refusal name
      //    here" is a question read scope never had to answer.
      //
      // Re-open trigger, named by the ruling so this is not a permanent "no":
      // a real report of an author unable to diagnose a bulk-write refusal on
      // their own predicate. That makes the extension a pulled feature with a
      // consumer attached, and it returns as a decision — with write-scope
      // refusal semantics to specify and pin at a real driver, and commit 1850ebbb0's
      // request-scoped invariant to carry (no filter object that can be
      // vouched `'author'` may outlive the request that vouched it).
      let writeFilter = await service.buildWriteFilter(ctx.object, exec ?? {}, verb);
      // [ADR-0090 D10] Intersect the delegator's writable set for on-behalf-of.
      if (exec?.onBehalfOf?.userId) {
        const delFilter = await service.buildWriteFilter(ctx.object, {
          ...exec,
          userId: exec.onBehalfOf.userId,
          onBehalfOf: undefined,
          __writeScope: exec.__delegatorWriteScope,
        }, verb);
        // [commit 83c661d97] Unmarked deliberately too — same ruling, same reasons as
        // above, not repeated here. Its read-path twin (the delegator's
        // `buildReadFilter`) IS marked `'policy'`; that difference is the ruled
        // read/write boundary, not drift between two copies of one pattern.
        writeFilter = composeAnd(writeFilter, delFilter);
      }
      // [#37535, ruling record 7190344023 (2a)] The bulk half of the by-id
      // deferral above: a row an APP-AUTHORED update / delete policy admits is
      // written by id (`admitsByIdWrite` → `probeAuthoredRowWrite`), so the
      // predicate write reaches it too. The scope becomes sharing scope OR the
      // authored policies' own scope (floor taken out, tenant wall kept),
      // verb for verb, then is ANDed into the write as before.
      // `plugin-security`'s own layers — the tenant wall, floor OR authored
      // policies, the caller's readable rows — are untouched and still decide.
      // ⛔ Not for a delegated write, where the by-id probe abstains too; and a
      // scope that is already `null` (no narrowing) has nothing to widen. No
      // authored `using` policy, an absent member or any failure answers
      // `null`, which leaves the scope byte for byte. `buildWriteFilter`,
      // `checkEdit` and `checkDelete` are not widened: this composition is the
      // middleware's, as the by-id deferral is.
      if (writeFilter && !exec?.onBehalfOf?.userId) {
        const authoredScope = await service.probeAuthoredRowWriteFilter(ctx.object, verb, exec ?? {});
        if (authoredScope) writeFilter = { $or: [writeFilter, authoredScope] };
      }
      if (writeFilter) {
        const ast: any = ctx.ast ?? {};
        // [ADR-0155 plan step 6] `where` only, as on the read path above: the
        // write form of the share-grant leaf is judged by the seam in a
        // predicate update's `where`, and never mirrored under `filter`.
        ast.where = composeAnd(ast.where, writeFilter);
        ctx.ast = ast;
      }
      return next();
    }

    // INSERT / others pass through — ownership stamping is the
    // application's job (and is enforced by existing field defaults).
    return next();
  };
}

/**
 * [#8430, extending #8220 / A of the #7929 maintainer ruling 2026-08-12]
 * Vouch the caller's own predicate as `'author'` in the instant before this
 * middleware rewrites `ast.where` — the third read-scope merge boundary, after
 * `plugin-security`'s CRUD injection and `service-analytics`' `withReadScope`.
 *
 * ## The identity vouch, and why it is the whole safety argument
 *
 * The mark is stamped ONLY when `ast.where` is still, by object identity, the
 * `where` the caller handed the engine (`options.where` — the engine builds the
 * AST by spread and `resolveWhereTokens` returns its input by reference on a
 * placeholder-free tree, so identity holds for an untouched query). That
 * identity is the entire evidence base: if it holds, every node inside the
 * subtree is the caller's own, so vouching the subtree cannot vouch anyone
 * else's predicate. If a sibling middleware already composed into `ast.where`,
 * or the engine rewrote it resolving `{current_user_id}`-style tokens, identity
 * FAILS and nothing is vouched — the tree stays unmarked, and unmarked
 * WITHHOLDS. ⛔ Never widen this to a shape test or a "looks like the caller's"
 * heuristic: the mark is permission to reveal, never a guess, and a wholesale
 * mark on a tree that might hold another plugin's policy would disclose it.
 *
 * ## Why the arms of a pure `{$and:[…]}` are marked too
 *
 * {@link composeAnd} below has two branches, and they treat a mark differently.
 * The nesting branch keeps the caller's object IN the tree, so a mark on it
 * survives by reference. The FLATTENING branch — taken for a pure
 * `{$and:[…]}`, which is exactly what `lowerWhereFilterArray`/`parseFilterAST`
 * produce for the array authoring form — spreads the arms into a NEW root and
 * drops the marked object out of the tree entirely, taking the vouch with it.
 * Marking each arm as well is not a widening of the claim: the identity vouch
 * already attests the whole subtree is the caller's, and an arm of it is a
 * strictly smaller part of the same subtree. The condition mirrors
 * `composeAnd`'s own, so the arms are marked exactly when they are about to be
 * spread — ⛔ keep the two in step if either changes.
 *
 * Marking is first-mark-wins and never throws (see
 * `markFilterSubtreeProvenance`), so calling this when `plugin-security` has
 * already vouched the same object is a no-op, and a frozen caller filter simply
 * stays unmarked — withheld.
 */
function vouchCallerWhereBeforeRewrite(ast: { where?: unknown }, options: unknown): void {
  const callerWhere = ast.where;
  if (callerWhere === null || typeof callerWhere !== 'object') return;
  if (callerWhere !== (options as { where?: unknown } | undefined)?.where) return;
  markFilterSubtreeProvenance(callerWhere, 'author');
  const arms = (callerWhere as { $and?: unknown }).$and;
  if (Array.isArray(arms) && Object.keys(callerWhere).length === 1) {
    for (const arm of arms) markFilterSubtreeProvenance(arm, 'author');
  }
}

function composeAnd(existing: unknown, addition: unknown): unknown {
  if (existing == null) return addition;
  if (addition == null) return existing;
  // Both objects — merge with $and.
  if (
    typeof existing === 'object' && existing !== null && !Array.isArray(existing) &&
    typeof addition === 'object' && addition !== null && !Array.isArray(addition)
  ) {
    const ex: any = existing;
    // Flatten only when `existing` is a PURE `{$and:[…]}` — an object mixing
    // `$and` with sibling top-level keys (`{$and:[…], status:'x'}`) must NOT be
    // spread, or those siblings are silently DROPPED (a caller's AND-ed
    // predicate quietly widening the write — data loss on bulk delete/update).
    if (Array.isArray(ex.$and) && Object.keys(ex).length === 1) {
      return { $and: [...ex.$and, addition] };
    }
    // Otherwise nest the whole existing object into $and to preserve semantics.
    return { $and: [existing, addition] };
  }
  return { $and: [existing, addition] };
}

/**
 * The row the ENGINE writes by id, or `undefined` when the engine runs the
 * write as a predicate over the AST it seeded from `where`.
 *
 * The rule: this gate judges by id exactly the writes the engine runs by id,
 * and every other write meets the bulk scope (`buildWriteFilter`). So the
 * branch is the engine's own dispatch decision, made by the helpers its
 * `delete()` / `update()` call on the same options bag
 * (`resolveEngineDeleteDispatch` / `resolveEngineUpdateDispatch`), never a
 * reading of option slots of this gate's own: an option the engine does not
 * route on names no row here either.
 */
function engineByIdTarget(
  verb: 'update' | 'delete',
  data: unknown,
  options: unknown,
): string | number | bigint | undefined {
  const bag = (options && typeof options === 'object' ? options : undefined) as Record<string, unknown> | undefined;
  const dispatch = verb === 'delete'
    ? resolveEngineDeleteDispatch(bag)
    : resolveEngineUpdateDispatch((data && typeof data === 'object' ? data : {}) as Record<string, unknown>, bag);
  if (dispatch.kind !== 'by-id') return undefined;
  const id: unknown = dispatch.id;
  // The engine binds a by-id write to a scalar key; anything else is no row to judge by id.
  return typeof id === 'string' || typeof id === 'number' || typeof id === 'bigint' ? id : undefined;
}
