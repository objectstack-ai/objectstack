// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/spec/contracts/security-service
 *
 * Cross-package contract for the `security` service — the query surface that
 * lets code OUTSIDE the ObjectQL engine middleware ask the same questions the
 * middleware answers when it enforces access.
 *
 * The point of this surface is **non-drift**. Every method here is required to
 * be computed from the SAME resolution the enforcement path uses (permission-set
 * resolution → evaluator → RLS compiler / FieldMasker). A consumer that
 * re-derives any of these answers locally — by reading permission sets itself,
 * or by inferring them from already-enforced output — will drift the moment the
 * enforcement path changes. Ask this service instead.
 *
 * Registered under the service name `security` by `@objectstack/plugin-security`
 * (`ctx.registerService('security', …)`), which is also the reference
 * implementation. Related lower-level handles the same plugin registers —
 * `security.permissions`, `security.rls`, `security.fieldMasker` — are
 * implementation internals and deliberately NOT part of this contract.
 *
 * ## Two failure stances, and how to tell which applies
 *
 * The methods here do NOT share a single failure convention, because they do
 * not carry the same risk. Read each method's doc before choosing a fallback:
 *
 * - **Access-narrowing answers fail CLOSED.** {@link ISecurityService.getReadFilter}
 *   answers "which rows may this caller see"; a resolution failure returns a
 *   DENY filter (zero rows), never `undefined`. A consumer must never treat a
 *   thrown error or a deny filter as "no restriction".
 * - **Advisory projections fail SOFT, explicitly.** {@link ISecurityService.getReadableFields}
 *   answers "which columns may this caller see" for presentation purposes; when
 *   the object schema cannot be resolved it returns `undefined`, meaning
 *   "no answer — use your own fallback", NOT "no fields are readable". An empty
 *   array is a real answer and means the opposite: nothing is readable. Its
 *   metadata-plane sibling {@link ISecurityService.getMetadataReadableFields}
 *   (ADR-0106 D7), its write-side twin {@link ISecurityService.getWritableFields}
 *   and its query-side twin {@link ISecurityService.getQueryableFields} read the
 *   same two empty answers the same way. The query-side twin is the one whose
 *   ABSENCE is not soft: its consumer gates a query rather than a presentation,
 *   so its fallback fails closed (see that method).
 * - **Verdicts fail to ABSTENTION.** {@link ISecurityService.checkAuthoredRowWrite}
 *   answers a question a composing caller may use to WIDEN, so its failure mode
 *   is the one that changes nothing: `abstain`. It never reports `admit` for a
 *   reason it did not measure, and it never throws outward. Its filter-shaped
 *   twin {@link ISecurityService.getAuthoredRowWriteFilter} fails the same way:
 *   `undefined`, the answer that widens nothing.
 * - **Gate outcomes refuse, and a fault rejects.** {@link ISecurityService.checkControlledByParentWrite}
 *   answers a question a composing gate uses to REFUSE, so every outcome but
 *   `allow` and `not_applicable` refuses. A store fault is not an outcome: it
 *   rejects with its own status and never becomes a verdict.
 *
 * That distinction is load-bearing: the field projection is only ever a
 * cosmetic narrowing on top of enforcement that already happened (the read path
 * has already deleted unreadable keys from the data), so degrading to a wider
 * column set cannot leak VALUES. A row filter has no such backstop.
 *
 * ## Availability
 *
 * The service is absent in deployments without `plugin-security`, and a kernel
 * may resolve it per environment. Consumers MUST tolerate absence — resolve it
 * defensively and keep a fallback path — rather than assume registration.
 */

import type { GetRecordFieldAccessResponse } from '../api/protocol.zod.js';
import type { RecordPageReadBasis } from '../api/record-page.zod.js';
import type { FilterCondition } from '../data/filter.zod.js';
import type { ExecutionContext } from '../kernel/execution-context.zod.js';
import type { CompanyCoverageRequest } from '../security/company-coverage.zod.js';
import type { EXPLAIN_BATCH_MAX_RECORD_IDS, ExplainDecision, ExplainOperation, ExplainRequest } from '../security/explain.zod.js';
import type { EffectiveObjectPermission, ObjectAccessScope, PermissionSet } from '../security/permission.zod.js';
import type { RecordDepth } from './sharing-service.js';

/**
 * The context shape these methods accept.
 *
 * Callers routinely hold only part of a full {@link ExecutionContext} (a REST
 * route may have `{ userId, permissions }`; a platform-internal writer may have
 * only `{ isSystem: true }`), so every field is optional. Implementations read
 * `positions` / `permissions` for set resolution, `isSystem` as a full bypass,
 * `principalKind` to distinguish agent principals, and `onBehalfOf` for
 * delegated (on-behalf-of) access.
 */
export type SecurityContext = Partial<ExecutionContext>;

/**
 * [ADR-0090 D12 / ADR-0105 D8] One `adminScope` the caller holds, with its
 * business-unit subtree resolved to ids.
 */
export interface DelegableAdminScope {
  /** Permission set carrying the scope (for attribution in a UI). */
  setName: string;
  /** `sys_business_unit.name` of the delegation root. */
  businessUnit: string;
  includeSubtree: boolean;
  /**
   * The scope's one action right. `manageBindings` and
   * `authorEnvironmentSets` were retired from `AdminScopeSchema` (#23488) and
   * left this report with them: neither right had a door to honour it.
   */
  manageAssignments: boolean;
  /** Permission-set names the delegate may hand out. */
  assignablePermissionSets: string[];
  /**
   * Resolved subtree — root plus descendants when `includeSubtree` — of the
   * units the scope gives in: a switched-off unit, and one reached only through
   * it, is left out. Empty when the root is switched off or its name is not one
   * unit of the organization.
   */
  businessUnitIds: string[];
}

/**
 * [ADR-0090 D12] Assignments the caller may take away, one entry of
 * {@link DelegableScope.removableAssignments}: a `sys_user_position` row whose
 * position is in `positions` and whose unit is in `businessUnitIds`.
 */
export interface DelegableRemoval {
  /**
   * The units the removed row may name, switched-off ones included. `null`: every
   * assignment of the active organization, one that names no unit included.
   */
  businessUnitIds: string[] | null;
  /** The positions the removed row may assign. */
  positions: string[];
}

/** Return shape of {@link ISecurityService.describeDelegableScope}. */
export interface DelegableScope {
  /**
   * ADR-0066 superuser wildcard: the caller is unconstrained. The lists below
   * then enumerate everything, so a consumer renders ONE uniform picker
   * instead of special-casing tenant admins.
   */
  isTenantAdmin: boolean;
  /** Every held `adminScope`, resolved. Empty for a tenant admin (nothing narrows them). */
  scopes: DelegableAdminScope[];
  /**
   * Units where the caller may PLACE people. For a delegate, the union of the
   * `businessUnitIds` of the scopes that carry `manageAssignments`, so a
   * switched-off unit, and one reached only through it, is left out; where a
   * removal is still admitted is {@link removableAssignments}. For a
   * tenant or organization administrator, every unit of the organization.
   */
  placeableBusinessUnitIds: string[];
  /** Positions the caller may assign — every set they distribute is allowlisted. */
  assignablePositions: string[];
  /**
   * Which `sys_user_position` rows the caller may take away: those that match
   * one entry on both its unit and its position. One entry for each held scope
   * that carries `manageAssignments`, since the write gate asks one scope to
   * cover both (a scope that resolves no unit, or passes no position, has
   * none); and one, naming no unit, for an administrator of the whole
   * organization. A removal is judged on every recorded unit of the subtree, so
   * this may name units and positions the lists above leave out. It is the
   * delegated-administration gate's answer alone, and no more than that gate
   * admits: the caller's object permission and record access are judged on the
   * write besides.
   *
   * Absent where the runtime does not say, which is not "nothing": a consumer
   * then has the lists above alone. A tenant admin is unconstrained whatever
   * this lists ({@link isTenantAdmin}).
   */
  removableAssignments?: DelegableRemoval[];
}

/**
 * How a permission set reaches the holders of a position, in
 * {@link PositionGrantSummary}:
 *
 * - `definition` — the position's definition names it in `permissionSets`
 *   (ADR-0131 D3/D4), the binding the spec declares and the only one the
 *   resolver grants by.
 *
 * A set that merely shares the position's name is not granted, so it is never
 * listed: the position-name fold is retired, and with it the `name` member
 * (ADR-0087 D3 entry `position-grant-via-name-retired`).
 */
export type PositionGrantVia = 'definition';

/** One position, as {@link ISecurityService.describePositionGrants} describes it. */
export interface PositionGrantSummary {
  /** The position's machine name. */
  position: string;
  /**
   * How many people hold the position in the caller's active organization, by
   * the rule the resolver projects a caller's positions by. `null` when no
   * count is a fact here: no active organization, a position held through
   * derived standing (`platform_admin`) or by the anonymous principal
   * (`guest`), a read that came back truncated, or a caller who may not read
   * the assignment rows (`sys_user_position`).
   */
  holderCount: number | null;
  /**
   * The permission sets the position grants its holders, IN FORCE — the sets
   * the resolver grants a holder of this position alone, in resolution order.
   * Empty for a position the activation ledger switched off.
   */
  permissionSets: Array<{ name: string; via: PositionGrantVia }>;
  /**
   * [ADR-0168 D3.2] The customer's difference on the position, beside the
   * app's own list. Absent when the service does not describe it (a service
   * that predates it); `status: 'none'` when the position carries none.
   */
  adjustment?: PositionAdjustmentSummary;
}

/**
 * [ADR-0168 D3.2] A position's `position_extension`, as the position list
 * shows it: whether the position is adjusted, the sets the customer added,
 * the app's sets the customer removed, and the app's own list.
 */
export interface PositionAdjustmentSummary {
  /**
   * `none` — the app's declaration as it stands; `adjusted` — the customer's
   * difference applies; `unreadable` — the pair's row cannot be read, and the
   * position distributes no set until it is repaired or deleted (ADR-0168 D4.7).
   */
  status: 'none' | 'adjusted' | 'unreadable';
  /** `true` for `adjusted` and `unreadable`: the position is not the app's declaration. */
  adjusted: boolean;
  /** The sets the customer added, each with the package written on it. */
  addedSets: Array<{ name: string; package?: string }>;
  /** The app's sets the customer removed that the app still declares. */
  removedSets: string[];
  /** The app's own list, as the position's definition declares it. */
  appPermissionSets: string[];
}

/** One permission set, as {@link ISecurityService.describePermissionSetUsage} describes it. */
export interface PermissionSetUsageSummary {
  /** The permission set's machine name. */
  permissionSet: string;
  /**
   * The positions whose definition grants the set IN FORCE, in catalog order:
   * a switched-off position or set grants nothing, so it is not listed.
   */
  positions: string[];
  /**
   * How many distinct people the set reaches in the caller's active
   * organization — through those positions or a direct grant in force, each
   * person counted once. `null` when no count is a fact here: no active
   * organization, a read that came back truncated, or a caller who may not
   * read the assignment rows (`sys_user_position` and
   * `sys_user_permission_set`).
   */
  holderCount: number | null;
  /**
   * How many of them hold it by a personal exception: a direct grant an
   * administrator gave by hand. A grant the platform maintains
   * (`isSystemPermissionSetGrant`) reaches its holder and is in `holderCount`,
   * never here. `null` exactly when `holderCount` is.
   */
  directHolderCount: number | null;
  /**
   * [ADR-0168 D3.3] The customer's difference on the set: the composed set
   * and, per cell, where its value comes from. Absent when the service does
   * not describe it (a service that predates it) or when the name has no one
   * holder to describe; `status: 'none'` when the set carries no difference.
   */
  adjustment?: PermissionSetAdjustmentSummary;
}

/**
 * [ADR-0168 D3.3] A permission set's `permission_extension`, as Setup's
 * permission-set list shows it. The list item itself stays the app's
 * original (the app's set is read-only); this is the set authorization
 * enforces, cell by cell.
 */
export interface PermissionSetAdjustmentSummary {
  /**
   * `none` — the app's set as it stands; `adjusted` — the customer's
   * difference applies; `unreadable` — the pair's row cannot be read, and the
   * set grants nothing until it is repaired or deleted (ADR-0168 D4.7).
   */
  status: 'none' | 'adjusted' | 'unreadable';
  /** `true` for `adjusted` and `unreadable`: the set in force is not the app's. */
  adjusted: boolean;
  /** The paired `.custom` package whose row was read. Absent for `none`. */
  packageId?: string;
  /** For `unreadable`: what failed, `PATH: MESSAGE`. */
  reason?: string;
  /**
   * The granting part of the set in force: the composed cells for `adjusted`,
   * nothing for `unreadable` (an empty `objects`). Absent for `none`.
   */
  composed?: {
    objects: Record<string, Record<string, unknown>>;
    fields?: Record<string, Record<string, unknown>>;
    systemPermissions?: string[];
    tabPermissions?: Record<string, string>;
  };
  /** Every cell of the set in force with its source; empty for `none` and `unreadable`. */
  cells: PermissionSetCellSummary[];
}

/** [ADR-0168 D3.3] One cell of an adjusted permission set and where its value comes from. */
export interface PermissionSetCellSummary {
  /** `object` / `field` — a key of an `objects` / `fields` entry; `systemPermission` — one name; `tab` — one tab. */
  kind: 'object' | 'field' | 'systemPermission' | 'tab';
  /** The object name, the `object.field` key, the system permission or the tab. */
  target: string;
  /** The entry key for `object` and `field` (`allowExport`, `readable`, …). Absent for the other kinds. */
  cell?: string;
  /** `app` — the app's value; `adjusted` — the customer changed the app's value; `added` — the app has no such cell. */
  source: 'app' | 'adjusted' | 'added';
  /** The value in force. For `systemPermission`: whether the set carries it. */
  value: unknown;
  /** The app's value, for `adjusted`. */
  appValue?: unknown;
}

/**
 * How a permission set reaches the principal
 * {@link ISecurityService.describePositionObjectAccess} describes:
 *
 * - `position` — the described position's definition names it, in force: a
 *   set {@link PositionGrantSummary.permissionSets} lists for that position.
 * - `everyone` — the `everyone` audience anchor's definition names it, in
 *   force (only with `includeEveryone`).
 * - `baseline` — the human baseline the security service adds for every
 *   authenticated member (`member_default` and the composed default sets, or
 *   `external_default` for a holder of `org_external`): with
 *   `includeEveryone`, and always on `everyone`'s own description.
 */
export type PositionObjectAccessSetVia = 'position' | 'everyone' | 'baseline';

/** One permission set in {@link PositionObjectAccess.permissionSets}. */
export interface PositionObjectAccessSet {
  /** The permission set's machine name. */
  name: string;
  /** The first way it reaches the described principal, in the order of {@link PositionObjectAccessSetVia}. */
  via: PositionObjectAccessSetVia;
}

/** One object in {@link PositionObjectAccess.objects}. */
export interface PositionObjectAccessEntry {
  /** The object's machine name. */
  object: string;
  /** Each verb as the effective object-permission map answers it (`objectPermissionGrants`). */
  allowRead: boolean;
  allowCreate: boolean;
  allowEdit: boolean;
  allowDelete: boolean;
  /** Delete of a record the holder owns, by its id. `true` wherever `allowDelete` is, which covers it. */
  allowDeleteOwn: boolean;
  allowExport: boolean;
  allowTransfer: boolean;
  /**
   * The record depth the sets DECLARE for reading, widest wins, as the
   * permission evaluator reads it (`org` on a View All or Modify All grant). `null` when the
   * object grants no read, or when no set declares a depth, so the object's
   * own default record visibility decides.
   */
  readScope: ObjectAccessScope | null;
  /**
   * The same for writing (`org` on `modifyAllRecords`); `null` with no edit or
   * delete. A write depth counts beside a write grant of its own post, of the
   * `everyone` anchor or of the member baseline: the position's own sets are
   * one post, the anchor's and the baseline's each another.
   */
  writeScope: ObjectAccessScope | null;
  /**
   * The sets in {@link PositionObjectAccess.permissionSets} that, each on its
   * own, grant at least one verb on the object, by the permission evaluator's
   * verdict — the attribution `explain` reports — in that list's order.
   */
  grantedBy: string[];
  /**
   * [#41447] The object's fields a holder of these sets is not simply served
   * by the object grant, sorted by field name. Each field's read state is the
   * one `explain`'s field layer reports for a principal holding exactly these
   * sets, read from the same compositions:
   *
   *  - the binary mask: the permission evaluator's field merge
   *    (`getFieldPermissions`, row-blind, so a row-conditioned entry reads as
   *    its lock) with the object's per-field capability requirements folded in;
   *  - the masking rules the read path serves: a field with a `maskingRule`
   *    whose unmask gate (`requiredPermissions`) the sets do not satisfy, or
   *    that has no gate, is served masked — unless a set explicitly denies
   *    reading it, which keeps it hidden;
   *  - computed fields that read a hidden or masked field ON THE SAME RECORD,
   *    which are withheld (hidden).
   *
   * Not reported: a computed field withheld only for what it reads through a
   * reference. That depends on the reader's grants on the other object, which
   * a position alone does not fix; `explain` reports it for a named user.
   *
   * A field none of these names is absent: it follows the object grant.
   */
  fields: PositionObjectAccessField[];
}

/** One field in {@link PositionObjectAccessEntry.fields}. */
export interface PositionObjectAccessField {
  /** The field's machine name, as the sets and the object name it. */
  field: string;
  /**
   * What a holder reads: `readable` (the value), `masked` (the key with its
   * value replaced by the field's masking rule) or `hidden` (no key).
   */
  read: 'readable' | 'masked' | 'hidden';
  /**
   * Whether a holder may write the field, as the field gate judges a write: the
   * mask's `editable`, and not a computed field the holder is not served whole.
   * A write also needs the object's create or edit verb: this never grants one.
   */
  editable: boolean;
}

/** One capability in {@link PositionObjectAccess.capabilities}. */
export interface PositionCapabilityAccess {
  /** The capability's name (`systemPermissions`). */
  name: string;
  /**
   * The sets in {@link PositionObjectAccess.permissionSets} that carry it, in
   * that list's order.
   */
  grantedBy: string[];
}

/** Return shape of {@link ISecurityService.describePositionObjectAccess}. */
export interface PositionObjectAccess {
  /** The position described. */
  position: string;
  /**
   * Whether the description was widened to what every member also has: the
   * human baseline, and the `everyone` anchor's sets for a position whose
   * holders hold `everyone` (an external position's do not, so it gains the
   * external baseline only). Always `false` for `everyone` and `guest`
   * themselves; `everyone`'s own description always carries the member
   * baseline (`via: 'baseline'`).
   */
  includesEveryone: boolean;
  /** The sets the description is computed from, each once, in resolution order. */
  permissionSets: PositionObjectAccessSet[];
  /**
   * Every object the sets grant at least one verb on, by object name: the
   * registered objects a wildcard reaches, and every object a set names
   * explicitly, registered or not. An object whose owning package is disabled
   * is not listed.
   */
  objects: PositionObjectAccessEntry[];
  /**
   * [#41447] The capabilities the sets grant together: the union of their
   * `systemPermissions` the permission evaluator reads for a caller holding
   * them (`getSystemPermissions`), each once, in the order the sets first
   * name them.
   */
  capabilities: PositionCapabilityAccess[];
}

/** One position in {@link AccessOverview.positions}. */
export interface AccessOverviewPosition {
  /** The position's machine name. */
  position: string;
  /**
   * How many people hold it in the organization, counted as
   * {@link PositionGrantSummary.holderCount} is: `null` when the caller may not
   * read the assignment rows, with no active organization, or when the read was
   * truncated — never `0` for an unknown.
   */
  holderCount: number | null;
}

/** One object in {@link AccessOverview.objects}. */
export interface AccessOverviewObject {
  /** The object's machine name. */
  object: string;
  /**
   * The positions in {@link AccessOverview.positions} whose holders may READ
   * the object through that position alone — the objects
   * {@link ISecurityService.describePositionObjectAccess} answers `allowRead`
   * for, without `includeEveryone` — in that list's order.
   */
  positions: string[];
  /**
   * How many people read the object through a personal exception while
   * holding none of {@link AccessOverviewObject.positions}. A personal
   * exception is the grant {@link PermissionSetUsageSummary.directHolderCount}
   * counts — a direct grant (ADR-0090 D6 `direct`) an administrator gave by
   * hand, never one the platform maintains (`isSystemPermissionSetGrant`,
   * objectstack#41281) — asked by the same one predicate in the same read, so
   * a person reached only by a platform-maintained grant is in neither count
   * and a person with a hand-given grant is in both. Members of the
   * organization only; a platform administrator and an AI service account are
   * not counted. `null` when the caller may not read the grant rows, with no
   * active organization, or when a read came back at its limit — never `0`
   * for an unknown.
   */
  exceptionHolderCount: number | null;
}

/** Return shape of {@link ISecurityService.describeAccessOverview}. */
export interface AccessOverview {
  /** The organization counted in: the caller's active one, `null` with none. */
  organizationId: string | null;
  /**
   * Every position the overview lists, by name: the catalog's positions but
   * `guest` (the anonymous principal) and `platform_admin` (who may always
   * access everything, and is said so once rather than per object).
   */
  positions: AccessOverviewPosition[];
  /**
   * Every registered object whose package is enabled, plus any object a chip
   * or an exception names, registered or not; by name.
   */
  objects: AccessOverviewObject[];
}

/**
 * What one grant source (a permission set alone, or a position alone) allows
 * on the object {@link ISecurityService.describeObjectAccess} describes: each
 * verb as the effective object-permission map answers it, and the record depth
 * the grant DECLARES — the readings of {@link PositionObjectAccessEntry}, for
 * one object.
 */
export interface ObjectAccessVerbs {
  allowRead: boolean;
  allowCreate: boolean;
  allowEdit: boolean;
  allowDelete: boolean;
  /** As {@link PositionObjectAccessEntry.allowDeleteOwn}. */
  allowDeleteOwn: boolean;
  allowExport: boolean;
  allowTransfer: boolean;
  /** As {@link PositionObjectAccessEntry.readScope}: `null` reads "the object's default record visibility decides". */
  readScope: ObjectAccessScope | null;
  /** As {@link PositionObjectAccessEntry.writeScope}. */
  writeScope: ObjectAccessScope | null;
}

/** One permission set in {@link ObjectAccess.permissionSets}. */
export interface ObjectAccessPermissionSet extends ObjectAccessVerbs {
  /** The permission set's machine name. */
  permissionSet: string;
  /**
   * The set's name as Setup shows it to the caller: its label, translated into
   * the context's `locale` as `GET /meta/permission` translates it (as authored
   * with no locale), and the machine name where the set carries no label. Text
   * for a person to read, never an address: two sets may share one label.
   */
  label: string;
  /** The package that holds this definition of the set; `null` for the environment's own. */
  packageId: string | null;
  /**
   * Whether the set is held as a baseline, beside any position or grant:
   * `'member'` for a set of the human member baseline (the security plugin's
   * `baselinePermissionSets`), held by every member who is not external;
   * `'external'` for the external members' baseline (`external_default`),
   * which every external member holds INSTEAD of the member baseline; `null`
   * otherwise. The baseline is applied when a person's sets are resolved, not
   * by a position's definition or a grant row, so `positions` and the counts
   * below do NOT include it: a baseline set can read `positions: []` and
   * `holderCount: 0` while every member who is not external (or, for
   * `'external'`, every external member) holds it. The `everyone` position
   * row carries the member baseline.
   */
  baseline: 'member' | 'external' | null;
  /**
   * The positions whose definition grants the set IN FORCE, in catalog order,
   * as {@link PermissionSetUsageSummary.positions} lists them. Empty for a set
   * that reaches people only through a direct grant or the baseline
   * ({@link baseline}), or nobody.
   */
  positions: string[];
  /**
   * As {@link PermissionSetUsageSummary.holderCount}: `null` when no count is a
   * fact here. Reach is keyed by the set's name, so two rows of one name (two
   * packages' definitions, ADR-0150 D4) carry the same `positions` and counts:
   * they are one reach, not two to add up.
   */
  holderCount: number | null;
  /** As {@link PermissionSetUsageSummary.directHolderCount}; keyed by name as `holderCount` is. */
  directHolderCount: number | null;
}

/** One position in {@link ObjectAccess.positions}. */
export interface ObjectAccessPosition extends ObjectAccessVerbs {
  /** The position's machine name. */
  position: string;
  /** The position's name as Setup shows it to the caller, as {@link ObjectAccessPermissionSet.label} is a set's. */
  label: string;
  /** As {@link AccessOverviewPosition.holderCount}: `null` when no count is a fact here. */
  holderCount: number | null;
  /**
   * The position's own sets that, each on its own, grant at least one verb on
   * the object — {@link PositionObjectAccessEntry.grantedBy} for this object.
   */
  grantedBy: string[];
}

/** Return shape of {@link ISecurityService.describeObjectAccess}. */
export interface ObjectAccess {
  /** The object described, as asked. */
  object: string;
  /**
   * Whether the object is registered in this environment with its package
   * enabled. A name no object carries is still described (a set may name it),
   * and says `false` here.
   */
  registered: boolean;
  /** The organization the counts are taken in: the caller's active one, `null` with none. */
  organizationId: string | null;
  /**
   * Every permission set in force in the catalog that, ON ITS OWN, grants at
   * least one verb on the object, in catalog order: one row per holder of a
   * name (ADR-0150 D4). A switched-off set grants nothing and is not listed.
   */
  permissionSets: ObjectAccessPermissionSet[];
  /**
   * Every position whose holders get at least one verb on the object through
   * that position alone — the sets {@link describePositionObjectAccess} reads
   * without `includeEveryone`, so `everyone` carries the member baseline — by
   * name. `guest` and `platform_admin` are not listed, as the access overview
   * lists neither (`platform_admin` may always access everything).
   */
  positions: ObjectAccessPosition[];
}

/**
 * How a permission set reaches a user, in {@link EffectivePermissionSet}. One
 * kind per channel through which the resolver enforcement uses
 * (`resolveUserAuthzGrants` in `@objectstack/core`, joined with the security
 * service's human baseline) names a set for a user:
 *
 * - `direct` — one of the user's own `sys_user_permission_set` grant rows
 *   names it.
 * - `position` — the definition of a position the user holds names it in
 *   `permissionSets` (ADR-0131 D3/D4); `position` is that position's name. A
 *   built-in identity position's static binding is such a definition too: an
 *   external member's `external_default` is reported with
 *   `{ kind: 'position', position: 'org_external' }`. `everyone` is never
 *   reported here: its bindings are `default`.
 * - `default` — a default binding: the set is bound to the `everyone`
 *   audience anchor (the deployment baseline, an app's `isDefault` set, an
 *   accepted package default; ADR-0090 D5), or it is the human baseline the
 *   security service adds for every authenticated member (`external_default`
 *   for an external member, so that set carries both its `position` and its
 *   `default` origin).
 * - `derived` — the resolver confers the name from the user's standing, with
 *   no grant row and no position definition naming it. `source` says which
 *   standing, and the vocabulary is closed:
 *   - `platform_admin_config` — the user's own stored email matches the
 *     deployment's configured platform administrators
 *     (`OS_PLATFORM_OWNER_EMAIL`), which confers `admin_full_access` and
 *     platform-admin standing (on a walled tenancy posture, the only anchor
 *     of that standing);
 *   - `ai_access` — the user's `sys_user.ai_access` flag is set, which
 *     confers the `ai_seat` capability name.
 *
 * Only the user's own resolution is described: the sets an API key's scopes,
 * an agent's ceiling or the anonymous `guest` anchor confer belong to a
 * credential or principal kind, not to the user, and are not origins.
 */
export type EffectivePermissionSetOrigin =
  | { kind: 'direct' }
  | { kind: 'position'; position: string }
  | { kind: 'default' }
  | { kind: 'derived'; source: 'platform_admin_config' | 'ai_access' };

/** One permission set in {@link EffectiveAccess}. */
export interface EffectivePermissionSet {
  /** The permission set's machine name. */
  name: string;
  /**
   * Every way the set reaches the user, at least one. A set reached two ways
   * is listed once, with both origins (a direct grant and a position, two
   * positions, or a grant row and the configured platform administrator).
   */
  origins: EffectivePermissionSetOrigin[];
}

/** Return shape of {@link ISecurityService.describeEffectiveAccess}. */
export interface EffectiveAccess {
  /** The user described. */
  userId: string;
  /**
   * The organization the access was resolved in: the caller's active one,
   * vetted for the described user as `explain` vets it. `null` with none.
   */
  organizationId: string | null;
  /**
   * The positions the user holds there, in force, exactly as the resolver
   * lists them: the derived `platform_admin` first where it is held, then the
   * positions projected from the user's membership (`org_owner`, `org_admin`,
   * `org_member`, `org_external`) and the user's own position rows, then the
   * `everyone` audience anchor for every member who is not external. A position
   * the activation ledger switched off is not listed. `everyone` and
   * `platform_admin` are listed although neither is ever an origin
   * (`everyone`'s bindings are `default`; `platform_admin` names no set).
   */
  positions: string[];
  /**
   * The permission sets in force for the user there, each once, in the
   * resolver's order: the sets of the user's grant rows in grant order, then
   * the position-bound sets in the order the held positions name them, then
   * the `derived` names (`admin_full_access` from the configured platform
   * administrators, then `ai_seat`), then the human baseline sets the
   * security service adds. A set already listed keeps its first place and
   * gains the later origin.
   */
  permissionSets: EffectivePermissionSet[];
}

/** What a post covers, in {@link CompanyCoverageAnswer}. */
export interface PostCompanyCoverage {
  /** The ids of the companies covered, each listed in {@link CompanyCoverageAnswer.companies}. Empty: it covers no company. */
  companyIds: string[];
}

/** Return shape of {@link ISecurityService.describeCompanyCoverage}. */
export interface CompanyCoverageAnswer {
  /** The organization the answer is about: the caller's active one, `null` with none. */
  organizationId: string | null;
  /**
   * What a post held at each unit asked about covers, in the order asked.
   * `null` is "not told", never "covers none": the caller may not read that
   * unit, or no such unit exists in the organization.
   */
  units: Array<{ unitId: string; coverage: PostCompanyCoverage | null }>;
  /**
   * What a right covers that each person asked about holds without a post's
   * unit, in the order asked. `null` is "not told": the caller may not read
   * that person's access.
   */
  users: Array<{ userId: string; coverage: PostCompanyCoverage | null }>;
  /** Every company named above, once, by name. `name` is `null` where the caller may not read the unit. */
  companies: Array<{ id: string; name: string | null }>;
}

/** Selector for {@link ISecurityService.explain}. */
export interface ExplainAccessRequest {
  /** Object API name to explain access for. */
  object: string;
  /** Operation being explained (`read`, `create`, `update`, `delete`, …). */
  operation: ExplainOperation | string;
  /**
   * Explain access for ANOTHER user. Omit to explain the caller's own access;
   * naming a different user is an administrative action and implementations are
   * expected to gate it (the reference implementation requires `manage_users`).
   */
  userId?: string;
  /** Narrow the explanation to a single record (adds record-level layers). */
  recordId?: string;
  /**
   * Batch form of `recordId`: the same record-grained question for several
   * records of one `(object, operation)` pair, in one call. The type is the
   * wire schema's own member ({@link ExplainRequest}), so the two cannot drift.
   *
   * - Mutually exclusive with `recordId`. The wire schema refuses a request
   *   carrying both at the REST explain route, and the reference security
   *   service refuses it too; an implementation that ignores `recordIds` does
   *   not. A direct caller of `explain` sends one spelling, never both.
   * - At least one and at most {@link EXPLAIN_BATCH_MAX_RECORD_IDS} ids; the
   *   wire schema refuses an empty or a longer array.
   * - Answered by `ExplainDecision.records` in the same order: `records[i]`
   *   answers `recordIds[i]`, same length, duplicates answered per position.
   * - An implementation may ignore it and answer only the object-level
   *   decision, with no `records`. A caller that needs the per-record verdicts
   *   then asks each id singularly through `recordId`, as the REST explain
   *   route does.
   */
  recordIds?: ExplainRequest['recordIds'];
}

/**
 * The several-operations form of {@link ExplainAccessRequest}: the same
 * question about one object (and, optionally, one record) asked for several
 * operations in one call, as a record page asks which of its update, delete
 * and transfer actions the caller may take.
 *
 * The principal is settled ONCE for the call: the caller's admission to
 * explain, and the explained context, are resolved one time and every
 * operation is evaluated against them, as the `recordIds` batch settles them
 * once for its ids. That resolution is as fresh as the singular call's: the
 * same reads one `explain` makes, made once — including the self form, where
 * the caller explains itself and the grants are the request's own context
 * (#25799) — so this member is never staler than asking per operation.
 */
export interface ExplainOperationsRequest extends Omit<ExplainAccessRequest, 'operation' | 'recordIds'> {
  /**
   * The operations to explain, each answered as the singular `explain` answers
   * it with the same `object`, `userId` and `recordId`. At least one;
   * duplicates are answered per position.
   */
  operations: ReadonlyArray<ExplainOperation | string>;
}

/** Filter accepted by the audience-binding suggestion list. */
export interface AudienceBindingSuggestionFilter {
  status?: 'pending' | 'confirmed' | 'dismissed';
  packageId?: string;
}

/**
 * Counters from the implicit re-sync the list call performs before reading.
 * Surfaced so an admin UI can report what changed underneath the list.
 */
export interface AudienceBindingSuggestionSync {
  created: number;
  confirmedObserved: number;
  pruned: number;
}

/**
 * A suggestion row as stored. The column set is owned by the implementation's
 * backing object rather than this contract, so it stays open — consumers should
 * read the fields they know (`id`, `status`, `package_id`) and pass the rest
 * through.
 */
export type AudienceBindingSuggestion = Record<string, unknown>;

/**
 * [#5493 / ADR-0105 D3] The two-state answer of
 * {@link ISecurityService.checkAuthoredRowWrite}.
 *
 * - `admit` — at least one **applicable, app-authored** row-level security
 *   policy matches this row for this operation. A positive, measured fact.
 * - `abstain` — everything else: no authored policy applies, none of the
 *   applicable ones matches the row, the probe could not be resolved, or the
 *   implementation declines to answer. **Never** a statement that the write is
 *   refused — this surface has no `deny` because it is not a gate.
 *
 * **Why only two states, and why the missing one is not `deny`.** Its sibling
 * `SharingWriteVerdict` (`./sharing-service.js`) is a *gate's* verdict, so it
 * needs `deny` to end a decision. This one is an *evidence*
 * probe: the caller already holds a refusal and is asking whether a declared,
 * app-authored widener speaks for this row before it fires. "No evidence" and
 * "evidence against" are the same instruction to that caller — keep your
 * refusal — so collapsing them removes a state nobody could act on differently.
 *
 * **`abstain` is the FAIL-CLOSED direction here, and that is the inverse of
 * `SharingWriteVerdict`'s.** There, a failed lookup must be `deny` because
 * `abstain` hands the decision on. Here the caller uses `admit` to WIDEN, so
 * the answer that changes nothing is `abstain`: a deployment whose security
 * service omits {@link ISecurityService.checkAuthoredRowWrite} entirely, or
 * whose probe throws, behaves byte-for-byte as one that never asked. Read
 * either verdict's fail direction off *what the caller does with it*, never off
 * the state's name.
 *
 * @see ISecurityService.checkAuthoredRowWrite
 */
export type AuthoredRowWriteVerdict = 'admit' | 'abstain';

/**
 * The row-level WRITE operations {@link ISecurityService.checkAuthoredRowWrite}
 * answers for — the RLS write vocabulary, not the engine's verb list.
 *
 * A caller holding a destructive lifecycle verb maps it onto its nearest write
 * class itself (`purge` destroys like `delete`; `transfer` / `restore` mutate
 * like `update`), which is the same mapping the engine's own by-id write
 * pre-image gate applies before it collects policies. Keeping the mapping on
 * the caller's side is deliberate: this contract then names exactly the two
 * classes an RLS policy can declare, and a new lifecycle verb cannot silently
 * acquire a widening path here by being spelled into a wider union.
 */
export type AuthoredRowWriteOperation = 'update' | 'delete';

/**
 * [ADR-0090 D10 — maintainer ruling 2026-09-08] What
 * {@link ISecurityService.describeDelegationNarrowing} reports about a
 * delegated read.
 *
 * `narrowed: false` is the ONLY shape a non-delegated, system, principal-less
 * or unresolvable context produces, and it carries no `statement` — so a
 * consumer renders a note if and only if there is a narrowing to describe. A
 * transport must not manufacture a warning from the absence of an answer: not
 * knowing and knowing there is nothing to say are the same *rendered* outcome
 * here on purpose, because the alternative is warning-fatigue on every read.
 *
 * A DISCRIMINATED UNION, not one shape with three optional fields, and the
 * reason is `statement` itself: it is the sentence an AI consumer RENDERS, so
 * left optional a consumer that forgets the `narrowed` check renders
 * `undefined` — the same silence-by-omission this method exists to remove. The
 * union makes the compiler enforce the invariant the prose above only asserts.
 * The two shapes are also not symmetric under permanence: shipping this one and
 * later LOOSENING it (a third member, or an optional field on the `true` arm)
 * is non-breaking, while shipping optional fields and later TIGHTENING them to
 * required is breaking — so the loose shape buys nothing and forecloses the
 * tightening.
 */
export type DelegationNarrowing =
  | {
      /** No narrowing to describe. Carries nothing: there is nothing to say. */
      narrowed: false;
    }
  | {
      /** The delegated principal's own ceiling narrowed the readable depth. */
      narrowed: true;
      /**
       * The sentence to surface. Written for an AI consumer: it states that the
       * result is a SUBSET and that the count is not a fact about the object.
       */
      statement: string;
      /** The depth actually enforced for the delegated read. */
      effectiveScope: ObjectAccessScope;
      /** The depth the delegator reaches alone. */
      delegatorScope: ObjectAccessScope;
    };

/**
 * One alternate match a plugin contributes to the platform's row-level write
 * ownership floor, through
 * {@link ISecurityService.contributeOwnershipFloorAlternates}.
 *
 * The minimal contract shape. The reference implementation's own type of the
 * same name (in `@objectstack/plugin-security`) is plugin-internal and
 * structurally identical.
 */
export interface OwnershipFloorAlternate {
  /** Policy name (snake_case), as `explain` and the denial logs show it. */
  readonly name: string;
  /** The ONE object the floor is relieved on: a named object, never `'*'`. */
  readonly object: string;
  /** The ONE floor limb relieved: `update` (the edit floor) or `delete`. */
  readonly operation: 'update' | 'delete';
  /**
   * The rows of `object` the floor stops answering for on that limb, as a
   * row-level security `using` predicate.
   */
  readonly using: string;
}

/**
 * One permission set an always-on platform service contributes to the member
 * baseline, through {@link ISecurityService.contributePlatformBaselineSet}.
 *
 * The whole shape the seam admits: a name, display text, and read and create
 * bits on objects the contributor itself registers. Every other permission-set
 * key and every other object bit is refused, set to `false` included.
 */
export interface PlatformBaselineSetContribution {
  /** Permission set name (snake_case), unique in the security catalog; `explain` shows it. */
  readonly name: string;
  /** Display label. */
  readonly label?: string;
  /** Human-readable description. */
  readonly description?: string;
  /** Read and create, per object the contributor registers. Never `'*'`. */
  readonly objects: Readonly<Record<string, { readonly allowRead?: boolean; readonly allowCreate?: boolean }>>;
}

/** What {@link ISecurityService.contributePlatformBaselineSet} answers for an admitted set. */
export interface PlatformBaselineSetAdmission {
  /** The admitted set's name. */
  readonly name: string;
  /**
   * Whether the set joined the member baseline. `false` when the deployment
   * declares no member baseline at all, so the set reaches no member.
   */
  readonly joined: boolean;
}

/**
 * [ADR-0055] Which leg of the master-detail write check refused, in a `deny`
 * from {@link ISecurityService.checkControlledByParentWrite}.
 *
 * The check asks whether the caller may EDIT the record's master. It asks that
 * of each master up the `controlled_by_parent` chain until it reaches a master
 * that governs its own rows, or a master whose OPTIONAL master reference is
 * empty. A record whose own OPTIONAL master reference is empty names no master
 * to ask, so the check asks the record's owner rule instead (ADR-0055 §3 as
 * amended 2026-11-07). Every value here is a refusal the check already makes,
 * `403 PERMISSION_DENIED`, and the check tells them apart by the reason its
 * refusal states:
 *
 * - `object_permission`: the principal holds no object-level `update` grant on
 *   a master.
 * - `row_level_security`: a master row is outside the principal's write
 *   row-level security on that master.
 * - `record_sharing`: record sharing does not let the principal edit a master
 *   row, and no app-authored update policy on that master admits the row
 *   ({@link ISecurityService.checkAuthoredRowWrite}).
 * - `master_chain`: the chain itself cannot be walked to a master that governs
 *   its own rows, or it ends at a row whose owner rule refuses the principal.
 *   The record's own OPTIONAL master reference is empty and the principal
 *   neither owns the record (its `owner_id`) nor holds Modify All on its
 *   object; a record with no owner, or of an object without that column, is
 *   owned by nobody here, so Modify All alone writes it. A master above the
 *   record whose own OPTIONAL master reference is empty ends the chain under
 *   that row's owner rule: the three legs above still run on it, and then the
 *   principal must own it or hold Modify All on its object. The chain
 *   re-enters an object it has already visited, or it exceeds the depth
 *   bound. Or a master that is itself `controlled_by_parent`
 *   (the record's own master, or any master above it) has no relation to
 *   derive its own master from, is not present, or has an empty REQUIRED
 *   master reference. Each of these is an access answer, not a defect of the
 *   request, so it is a leg here and never `unresolvable`.
 *
 * The first three legs run on every hop, so `object_permission` can name the
 * master's own master. A closed vocabulary: a consumer branches on it and
 * never parses the refusal's prose.
 *
 * [ADR-0055 §3 as amended for #33250] A hop whose detail declares
 * `sharing.controlledByParent.writeRequiresMasterRead: true` asks READ on its
 * master instead of the three edit legs, and the walk ends there (the read of
 * a `controlled_by_parent` master composes its own chain). Its refusals use two
 * legs of this same vocabulary: `object_permission` when the read is refused
 * (no object-level read grant on the master, or a capability it requires not
 * held), and `row_level_security` when the master row is not readable to the
 * principal (hidden by its read scope: row-level security, record sharing and,
 * for a `controlled_by_parent` master, its own chain, which the read door does
 * not tell apart). `record_sharing` is never the leg of such a hop.
 */
export type ControlledByParentWriteDenialLeg =
  | 'object_permission'
  | 'row_level_security'
  | 'record_sharing'
  | 'master_chain';

/**
 * [ADR-0055] Why the master-detail write check reached no verdict, in an
 * `unresolvable` from {@link ISecurityService.checkControlledByParentWrite}.
 *
 * These are the check's three outcomes that are not answers about access. A
 * by-id update answers each with its own code, never with the access refusal:
 *
 * - `master_detail_relation_missing`: the object declares `controlled_by_parent`
 *   and has no `master_detail` relation to derive access from. A metadata
 *   defect (`422 INVALID_METADATA`).
 * - `record_not_found`: the record `(object, recordId)` does not exist, or the
 *   object, or a `controlled_by_parent` master above it, holds its rows to
 *   their own company (`sharing.controlledByParent.withinRecordCompany`,
 *   #48183) and the principal does not read this one
 *   (`404 RECORD_NOT_FOUND`). This is the addressed record, not its master. A
 *   missing master row is not one of these outcomes: where the master governs
 *   its own rows the legs judge it as they judge any master row, and where it
 *   is itself `controlled_by_parent` the walk reads that row to derive the next
 *   master, so an absent row after the legs is the `master_chain` leg, on the
 *   first hop or above it.
 * - `master_reference_missing`: the record's stored REQUIRED master reference
 *   is empty (`422 MISSING_REQUIRED_FIELD`). An empty OPTIONAL master reference
 *   is not this reason: the record then belongs to no master, and the check
 *   answers `allow` for its owner or a holder of Modify All on its object, and
 *   `deny` on the `master_chain` leg for anyone else.
 */
export type ControlledByParentWriteUnresolvedReason =
  | 'master_detail_relation_missing'
  | 'record_not_found'
  | 'master_reference_missing';

/**
 * [ADR-0055] What {@link ISecurityService.checkControlledByParentWrite}
 * resolves with: the master-detail write check's own outcome for a by-id update
 * of one record.
 *
 * - `allow`: the check does not refuse. Every leg passes on every master up the
 *   chain for the principal (and, on an on-behalf-of context, for the delegator
 *   too), and where the chain ends at a row whose OPTIONAL master reference is
 *   empty (the record itself, or a master above it) that row's owner rule
 *   admits them too. Or the detail opts in with
 *   `sharing.controlledByParent.ownerMayEdit: true` (ADR-0055 §3 as amended
 *   2026-10-26) and its owner leg admits the principal in place of the walk:
 *   the context is not on behalf of another user, the record's stored
 *   `owner_id` is the principal's own `userId`, and the principal can READ the
 *   master the record names, so no leg asks EDIT on that master or any master
 *   above it. Or the detail (or a `controlled_by_parent` master above it)
 *   declares `sharing.controlledByParent.writeRequiresMasterRead: true`
 *   (ADR-0055 §3 as amended for #33250) and the principal can READ the master
 *   that hop names: the walk asks the read in place of the edit legs there,
 *   for the owner and for everyone else alike. Or the context is a system
 *   one, which the write path never checks.
 * - `deny`: the check refuses, on the {@link ControlledByParentWriteDenialLeg}
 *   it names.
 * - `not_applicable`: the object does not declare `controlled_by_parent`, so
 *   no master check exists for it. Not a verdict about the record.
 * - `unresolvable`: the check reached no verdict, for the
 *   {@link ControlledByParentWriteUnresolvedReason} it names.
 *
 * A consumer that composes this into a gate proceeds on `allow` and on
 * `not_applicable`, and refuses on every other outcome. ⛔ `unresolvable` is
 * not `not_applicable`: no verdict was reached about a record whose access IS
 * derived from a master, so reading it as "nothing here refuses" fails open.
 *
 * **A store fault is not an outcome. It is a rejection.** Wherever the check
 * lets a fault propagate (its reads of the record and of each master up the
 * chain do), the member rejects with the engine's own error, unchanged, so the
 * fault keeps its declared status (a datasource outage is `503`). ⛔ It never
 * resolves `deny` or `unresolvable` for a fault: an outage reported as
 * "refused" or "record not found" is a false statement about the record. Two
 * legs fail closed on their own probes by design (the row-level security leg
 * and the record sharing leg), and their `deny` is then the check's answer,
 * reported as it stands.
 *
 * A DISCRIMINATED UNION, for the reason {@link DelegationNarrowing} gives: as
 * one shape with optional fields, a consumer that forgets to check `outcome`
 * reads a `deny` with no `leg` as an answer. Here `leg` exists only on `deny`
 * and `reason` only on `unresolvable`, so the compiler holds each to its arm.
 */
export type ControlledByParentWriteOutcome =
  | { readonly outcome: 'allow' }
  | { readonly outcome: 'deny'; readonly leg: ControlledByParentWriteDenialLeg }
  | { readonly outcome: 'not_applicable' }
  | { readonly outcome: 'unresolvable'; readonly reason: ControlledByParentWriteUnresolvedReason };

/**
 * Public contract for the `security` service.
 *
 * Every method is expected to be derived from the same permission-set
 * resolution the enforcement path uses. Implementations that cannot honour a
 * method should omit it rather than answer approximately — consumers feature-
 * detect (`typeof svc.getReadableFields === 'function'`) precisely so a partial
 * implementation degrades instead of lying.
 */
export interface ISecurityService {
  /**
   * The row-level READ scope for `object` under `context` — the same filter the
   * engine middleware AND-s into every find, exposed for paths that bypass the
   * middleware (notably the analytics raw-SQL path, which must apply it to the
   * base object AND every joined object).
   *
   * **Fails CLOSED.** A resolution failure, or an on-behalf-of context on a path
   * that cannot compute the delegator intersection, returns a DENY filter that
   * matches zero rows — never `undefined`. `undefined` means one thing only:
   * this caller has no row restriction on this object.
   *
   * **The deny baseline (ADR-0056 D2).** A non-system caller that carries a
   * principal (a position, a named permission set or a user id) and resolves
   * NO permission set gets the same DENY filter: an empty set list grants no
   * row, as it grants no object ({@link canReadObject}). So does a non-system
   * context that carries no principal at all (ADR-0096 D5 strict mode): the
   * DENY filter, before any layer composes a scope, as the engine middleware's
   * principal-less refusal (`403 PERMISSION_DENIED`) answers the same context.
   *
   * **⚠️ Request-scoped: call it per request, and never memoise what it
   * returns.** The documented use — `engine.find(object, { where: await
   * security.getReadFilter(object, ctx) })` — puts a PLATFORM-authored
   * predicate into the `options.where` slot, and that slot is exactly what the
   * read-scope merge boundaries vouch as the CALLER's own predicate (the
   * `'author'` mark of `../data/filter-subtree-provenance.js`). Two
   * consequences, neither of which a host may design around:
   *
   *  - the vouch is consumed as *"safe to disclose to this caller"*, not as
   *    *"this caller passed it"*. A policy predicate sitting in that slot can
   *    therefore carry its own `{ $field }` operands into a refusal message
   *    that the #7929 redaction exists to withhold;
   *  - the mark is permanent — first mark wins, and it is non-writable — so a
   *    filter cached across requests keeps the FIRST request's vouch, and no
   *    later boundary can correct it. The invariant this rests on is that no
   *    filter object which can be vouched `'author'` outlives the request that
   *    vouched it (measured and pinned by commit 1850ebbb0).
   *
   * A host that must scope repeated queries re-calls this method; it does not
   * hold the returned object.
   *
   * **Hand it to an engine read, in process, under the context it was asked
   * for (ADR-0155, Consequences).** The scope can carry engine-internal leaves:
   * a `ReadableIds` leaf (ADR-0139) today, and, from plugin-sharing's switch on
   * (ADR-0155 plan step 6), a `SharedRecordIds` leaf composed for `context`'s
   * user, through the sharing service's read filter. So, for every consumer:
   *
   *  - ⛔ never serialise it: a copy that crossed JSON, a structured clone or a
   *    serializing wire arrives unbranded and is refused `INVALID_FILTER` /
   *    400, ⛔ never read as an empty list;
   *  - the engine read it is handed to runs under `context` itself, under a
   *    context acting on behalf of `context`'s user (ADR-0090 D10), or under a
   *    system context: the engine's seam refuses a `SharedRecordIds` leaf whose
   *    recipient is neither the reading context's user nor its delegator, as a
   *    composition fault (`INTERNAL_ERROR` / 500, ADR-0155 D4);
   *  - a consumer that compiles or matches the scope itself, outside the engine
   *    (the analytics raw-SQL path, an in-process matcher), owes each leaf an
   *    exact evaluation or a loud refusal, ⛔ never an ordinary-comparand
   *    reading (ADR-0155 D5).
   */
  getReadFilter(object: string, context?: SecurityContext): Promise<FilterCondition | undefined>;

  /**
   * The field names `context` may READ on `object` — the authoritative column
   * projection for anything that must present "the columns list shows", such as
   * a read-derived export header.
   *
   * Computed from schema + context, never from data rows: it is therefore immune
   * to an all-null column (which a driver may omit from every row) and to an
   * empty result set. The returned set is the exact complement of what the read
   * path's field mask deletes, so a header built from it cannot drift from the
   * values the same caller receives.
   *
   * **Fails SOFT, and the two empty answers are NOT the same:**
   * - `undefined` — no answer (e.g. the object schema could not be resolved).
   *   Fall back to your own projection.
   * - `[]` — a real answer: this caller may read NO field of this object.
   *
   * A system context bypasses field-level security and yields the full field set.
   *
   * **A non-system caller who resolves no permission set** holds no
   * permission-set field grant and no capability. No grant narrows its answer,
   * and a field's own declarations still apply to it: a field that declares
   * `requiredPermissions` is not served to it, so it is not in the answer,
   * unless a `maskingRule` on the field turns that into a masked value, which
   * is a served column and stays. Its answer is therefore the full field set
   * minus the capability-gated fields it is not served.
   */
  getReadableFields(object: string, context?: SecurityContext): Promise<string[] | undefined>;

  /**
   * [ADR-0106 D7] The METADATA-PLANE variant of {@link getReadableFields}:
   * which field names may be DISCLOSED to `context` when an object SCHEMA is
   * served, as opposed to which columns of a row it may read.
   *
   * Identical to {@link getReadableFields} in every respect but one — a caller
   * that resolves to **zero** permission sets goes through the same baseline
   * resolution `/auth/me/permissions` uses (`security.baselinePermissionSets`:
   * the app-declared baseline COMPOSED with the platform `member_default`,
   * #7555) instead of falling open to the data plane's answer for that caller.
   *
   * **Why the two differ rather than converge.** `getReadableFields` is a
   * FIELD-level answer and mirrors the engine middleware's field gates, which
   * apply each field's own declarations to a caller with no permission sets: a
   * `maskingRule` serves the value masked, and a field's
   * `requiredPermissions`, none of which that caller holds, keeps the field
   * from being served. Whether that caller may read the OBJECT is not part of
   * it — that is {@link canReadObject}'s answer, the deny baseline for a caller
   * that carries a principal. So on the DATA plane the full field set minus
   * the capability-gated fields that caller is not served is the correct,
   * drift-free field answer. The metadata plane has no such symmetry to
   * preserve — the question is disclosure, and D7 rules that a public/guest
   * deployment's schema exposure must be a deliberate permission-set decision
   * rather than an accidental everything-default. It still answers as the data
   * plane does when the fallback set itself resolves to nothing (no
   * `member_default` in the deployment at all): there is then no baseline to
   * disclose by, and the field answer is all that is left to give.
   *
   * **Fails SOFT, with the same two distinct empty answers as
   * {@link getReadableFields}:** `undefined` is "no answer — use your own
   * fallback" (e.g. the object schema could not be resolved); `[]` is the real
   * answer that this caller may see NO field. A system context bypasses and
   * yields the full field set.
   *
   * **OPTIONAL, and absence is a defined state — not a bug.** A security service
   * that predates ADR-0106, or one that cannot honour the fallback resolution,
   * omits it; consumers feature-detect
   * (`typeof svc.getMetadataReadableFields === 'function'`) and fall back to
   * {@link getReadableFields}, which is the pre-ADR-0106 behaviour and never a
   * *narrower* answer. Declaring it optional is what makes that degradation a
   * property of the type rather than a promise in prose: the unguarded call does
   * not compile, so a consumer cannot skip the fallback by accident.
   *
   * The masking itself is gated separately by the deployment's D8 opt-outs
   * (`metadata.maskObjectFields: false`, `OS_ALLOW_UNMASKED_OBJECT_METADATA`);
   * this method only answers the projection question when a mask applies.
   */
  getMetadataReadableFields?(object: string, context?: SecurityContext): Promise<string[] | undefined>;

  /**
   * [ADR-0106 D1/D7] The METADATA-PLANE answer for the fields of `object` that
   * a disabled package withholds from the served schema: which of those names
   * may be DISCLOSED to `context`. A served object read carries the names in
   * its `_withheldFields` read decoration; a schema-serving outlet keeps an
   * entry for a caller only when this answer names it.
   *
   * **Why {@link getMetadataReadableFields} cannot answer it.** That answer
   * enumerates the live object's fields, and a withheld field is not one of
   * them, so it names a withheld field for no caller, admitted or denied. This
   * member judges each withheld name against the field's STORAGE definition
   * (the definition with every `extend` contribution folded in, disabled or
   * not): the caller's permission-set field entry, the stored field's own
   * `requiredPermissions`, the same zero-set fallback resolution as
   * {@link getMetadataReadableFields}, and the on-behalf-of delegator's
   * intersection. A name it cannot judge is not admitted.
   *
   * **Answers:** the admitted names, a subset of the withheld ones; `[]` when
   * nothing is withheld or nothing withheld may be disclosed; `undefined` when
   * the withheld set or the caller's posture cannot be determined. A system
   * context yields every withheld name.
   *
   * **OPTIONAL, and absence fails CLOSED.** Unlike the readable-field answers,
   * a consumer reads absence, `undefined` and a throw alike as "no withheld
   * name may be disclosed" and drops every entry: the decoration is a hint to
   * a client, never a field the caller needs to read, so dropping it costs a
   * convenience and serving it on a guess discloses a field's existence.
   */
  getMetadataReadableWithheldFields?(object: string, context?: SecurityContext): Promise<string[] | undefined>;

  /**
   * [#20935] The field names `context` may QUERY ON in `object` — filter, sort,
   * group or aggregate by — as far as field-level security decides. The
   * query-side twin of {@link getReadableFields}, for the doors that compile
   * their own statement and so never reach the engine middleware's field
   * guards (the analytics raw-SQL path is the one in the tree).
   *
   * **Why a second answer, and why the read projection is not it.** A field
   * whose `maskingRule` applies to this caller is SERVED — the key stays in the
   * row and its value is replaced by the mask — so it IS in
   * {@link getReadableFields}. It is not queryable: a filter on it reconstructs
   * the masked span one probe at a time (row presence is the oracle), and a
   * group key or an aggregate over it returns the unmasked value outright. The
   * engine refuses both, so a door that narrows by the read projection alone
   * answers exactly the queries the engine refuses.
   *
   * Computed by the SAME derivation the engine middleware's predicate guard and
   * aggregate-input guard refuse with: the returned set is the exact complement
   * of the fields those guards refuse when a query names them. It is therefore a
   * subset of {@link getReadableFields} — every field that is not readable is
   * not queryable either — and the difference between the two is exactly the
   * fields this caller sees masked.
   *
   * **Fails SOFT, with the same two distinct empty answers as
   * {@link getReadableFields}:** `undefined` is "no answer" (e.g. the object
   * schema could not be resolved); `[]` is the real answer that this caller may
   * query on NO field. A system context bypasses and yields the full field set.
   *
   * **OPTIONAL, and absence is a defined state — but the fallback is NOT
   * {@link getReadableFields} alone.** A security service that predates this
   * method omits it, and consumers feature-detect
   * (`typeof svc.getQueryableFields === 'function'`). ⛔ A consumer that cannot
   * get this answer — the method is absent, or it answered `undefined` — must
   * treat every field that declares a `maskingRule` as NOT queryable, whoever
   * the caller is: the older reader cannot say for whom a rule is lifted, and
   * the read projection reports a masked field as readable. Falling back to the read projection alone fails OPEN on
   * precisely the fields this method exists for. Declaring it optional keeps
   * that degradation a property of the type: the unguarded call does not
   * compile, so a consumer cannot skip its fallback by accident.
   */
  getQueryableFields?(object: string, context?: SecurityContext): Promise<string[] | undefined>;

  /**
   * The field names `context` may WRITE on `object` as far as field-level
   * security decides — the write-side twin of {@link getReadableFields}.
   *
   * Computed from schema + context by the same resolution as the write path's
   * field-level-security gate: the returned set is the exact complement of the
   * fields that gate refuses when a payload names them. Neither whether the
   * caller may create or edit the OBJECT nor a field's own rules (`readonly`,
   * `system`, a `formula` / `summary` / `autonumber` type) are part of the answer.
   * A field's `requiredPermissions` is part of it, for every non-system caller:
   * one who resolves no permission set holds no capability, so a field that
   * declares it is refused in that caller's payload and is not in its answer.
   *
   * **Fails SOFT, with the same two distinct empty answers as
   * {@link getReadableFields}:** `undefined` is "no answer — use your own
   * fallback" (e.g. the object schema could not be resolved); `[]` is the real
   * answer that this caller may write NO field. A system context bypasses and
   * yields the full field set.
   *
   * **OPTIONAL, and absence is a defined state — not a bug.** A security service
   * that predates it omits it; consumers feature-detect
   * (`typeof svc.getWritableFields === 'function'`) and fall back to
   * {@link getReadableFields}. That fallback is not the same answer — a field
   * the caller may read but not edit is in it, and a write naming that field is
   * refused — so a consumer that falls back STATES in its response that it
   * narrowed by the read projection, ⛔ never presents it as the write one.
   * Nothing is written past the gate either way: the write path still refuses.
   */
  getWritableFields?(object: string, context?: SecurityContext): Promise<string[] | undefined>;

  /**
   * The field projection of ONE record: which fields `context` may read on
   * `object`, and which it may write on the stored row `recordId` — the
   * record-scoped twin of {@link getReadableFields} and
   * {@link getWritableFields}, for a reader that holds the row (a record's
   * edit form).
   *
   * **`editable` is the write gate's own verdict on that row, ⛔ never a
   * second evaluator.** It is the complement of the fields the field-level
   * write gate refuses on an update of `recordId` naming every field, judged
   * on the stored row read as the caller reads it — the same pre-image an
   * update by id is judged on. So a row-conditioned field permission
   * (`FieldPermissionSchema.when`) contributes its lock only on the rows its
   * condition names, and a field is in `editable` iff a by-id update of that
   * row naming it passes field-level security. Like {@link getWritableFields},
   * neither the object grant, the record's row-level write scope (sharing,
   * row-level security, ownership) nor a field's own rules (`readonly`, a
   * computed type) are part of `editable`: a reader ANDs it with `writable`
   * below and with those rules.
   *
   * **`writable` is the write gate's own verdict on the ROW**, ⛔ never a
   * second evaluator either: whether a by-id update of `recordId` passes the
   * object grant, record sharing and ownership, row-level security and the
   * controlled-by-parent master's edit access, judged by running those gates
   * over that update without performing it. `false` means an update that
   * leaves the row as stored is refused: the caller may not edit the row, or
   * the stored row fails a row-level `check` every save must satisfy (a save
   * moving the checked value back inside that check can still pass). `true`
   * promises nothing about rules judged on the values a save sends (a pending
   * approval's record lock, conditional read-only and validation rules), a
   * data source that refuses writes, a platform object's own gates (comments,
   * attachments, mail messages, approval requests), or the REST door's
   * exposure policy for an object served read-only.
   *
   * **`readable` is {@link getReadableFields}' answer**, unchanged: reads are
   * judged row-blind (a `when` reaches the edit vote only).
   *
   * **Never wider than the read path.** `null` means there is no row for this
   * caller — absent, or one the caller cannot read — and the two are
   * deliberately the same answer, so the projection discloses no existence the
   * read refuses. `undefined` is "no answer — use your own fallback" (the
   * object schema could not be resolved), as on the object-wide projections.
   * A system context bypasses field-level security and is answered every
   * field, for a row that exists.
   *
   * **OPTIONAL, and absence is a defined state.** A security service that
   * predates it omits it; consumers feature-detect
   * (`typeof svc.getRecordFieldAccess === 'function'`) and keep the row-less
   * reader, which applies every row-conditioned entry as its lock and so is
   * never wider than the gate.
   */
  getRecordFieldAccess?(
    object: string,
    recordId: string,
    context?: SecurityContext,
  ): Promise<GetRecordFieldAccessResponse | null | undefined>;

  /**
   * [#46763] What lets `context` read a record it reads: `'own'` for a right of
   * its own (ownership, a share, a rule, its position), whatever else lets it
   * read the record too, and `'approval_step'` where only a pending approval
   * step that waits on it does. The page of such a record offers no write.
   *
   * **The write doors' own read, ⛔ never a second evaluator.** The answer is
   * the caller's by-id read asked on a write's behalf, where the pending
   * approver's read stands down: the same read those doors refuse such a
   * caller by, so the two cannot differ.
   *
   * **It answers how, not whether.** Ask it about a record the caller has just
   * read. For any other record the answer says nothing: it is not evidence
   * that the record exists. A store fault rejects.
   *
   * **OPTIONAL, and absence is a defined state.** A consumer feature-detects
   * (`typeof svc.getRecordReadBasis === 'function'`) and, with no answer,
   * withholds nothing: the doors refuse as before.
   */
  getRecordReadBasis?(object: string, recordId: string, context?: SecurityContext): Promise<RecordPageReadBasis>;

  /**
   * The effective permission-set NAMES for `context` — positions expanded and
   * the additive baseline applied, i.e. the same set the middleware enforces
   * with. The primitive for evaluating a permission-set-gated audience without
   * re-implementing set resolution.
   *
   * **Throws** on resolution failure; callers must fail CLOSED on a throw rather
   * than treating it as "no sets".
   */
  resolvePermissionSetNames(context?: SecurityContext): Promise<string[]>;

  /**
   * [#7616] The effective permission SETS for `context` — the same resolution
   * {@link resolvePermissionSetNames} reports the names of, returned WHOLE:
   * each set's `objects`, `fields`, `systemPermissions` and `tabPermissions`,
   * in resolution order.
   *
   * **Why a second method rather than a wider return on the first.** The names
   * are the primitive for an audience check ("does this caller hold
   * `sales_manager`?"); the sets are the primitive for a MERGE. A consumer that
   * must fold the caller's grants into one answer — the object/field access map
   * `/auth/me/permissions` serves, the capability + tab surface `/me/apps`
   * filters its app list with — cannot do it from names, so it re-implements
   * set resolution locally instead. That local copy is the drift this method
   * exists to end: the same rule has now diverged from the enforcement path
   * three times, each divergence found only after it reached a user (#7608 —
   * a member's first grant took them from 2 apps to 1; #7555 — an app-declared
   * `isDefault` displaced `member_default`; #6334 — grant aggregation missed
   * `sys_user_position` entirely).
   *
   * Implementations MUST return the sets their own enforcement path resolved —
   * positions expanded, the ADR-0090 D5 baseline applied ADDITIVELY (never as a
   * `resolved.length === 0` cliff), and the ADR-0090 D10 agent-principal rule
   * honoured — not a re-derivation. Widening this to "the sets, roughly" would
   * reintroduce the very drift the method removes.
   *
   * The merge semantics stay with the CALLER, deliberately: most-permissive for
   * `objects`/`fields`, union for `systemPermissions`, highest-rank-wins for
   * `tabPermissions`. Two consumers legitimately project different subsets of
   * the same sets, and folding a merge in here would make this method the
   * fourth copy of a rule instead of the one source of its input.
   *
   * **Throws** on resolution failure, exactly as {@link resolvePermissionSetNames}
   * does; callers must fail CLOSED on a throw rather than reading it as "no sets".
   *
   * **OPTIONAL, and absence is a defined state — not a bug.** A security service
   * that predates this method omits it, and a consumer resolving the service as
   * `Partial<ISecurityService>` (the availability rule at the top of this file)
   * must keep its own resolution as the fallback until a floor version carrying
   * the method can be assumed. Declaring it optional is what makes that
   * degradation a property of the type rather than a promise in prose: the
   * unguarded call does not compile, so a consumer cannot skip the fallback by
   * accident.
   */
  resolvePermissionSetsForContext?(context?: SecurityContext): Promise<PermissionSet[]>;

  /**
   * [maintainer ruling 2026-09-18, decision batch 156 item 5 letter A] The
   * EFFECTIVE object-permission map for `context` — object name ->
   * `EffectiveObjectPermission`, server-resolved: the caller's permission sets
   * merged most-permissively, the super-user folds applied, and each entry's
   * effective API-operation set annotated. Byte-for-byte the `objects` slot of
   * the published `/auth/me/permissions` response
   * (`GetEffectivePermissionsResponseSchema`), because it is the same answer
   * computed once rather than twice — but for one bit the served slot derives
   * from it: there, `allowTransfer` follows edit (ruling of record 6755714726,
   * a client-hint carrier, which a predicate the Console evaluates also reads),
   * while this map keeps the transfer grant the server-evaluated predicate reads.
   *
   * **Why the map, when {@link resolvePermissionSetsForContext} already hands
   * over the sets.** That method's note — the merge stays with the CALLER,
   * because two consumers legitimately project different subsets — is about
   * projections that DIFFER. This one is the projection two consumers need to
   * be IDENTICAL: the effective map `/auth/me/permissions` serves is also the
   * map the permission predicate reads, and the second consumer cannot tell a
   * wrong map from a right one. `@objectstack/formula` states the hazard at its
   * own door (`toEvalPermissions`): a hand-built permission map "has no shape of
   * its own to be wrong against — it parses, `can()` answers from it, and the
   * answer is a confident silent denial". So the merge is single-sourced here,
   * and a consumer that needs the SETS still asks the sets method.
   *
   * **The WHOLE map, and there is no object parameter — that is a safety
   * property, not an omission.** An entry the map omits is read as "no grant"
   * and answers `false`, which is indistinguishable from a measured denial. A
   * caller therefore cannot narrow the map to the objects it believes will be
   * asked about: a predicate names its objects in its own source, the objects
   * it names are not known to the site that assembles the context, and every
   * object left out silently denies. Implementations return every object the
   * subject's resolution mentions, plus the entries that resolution seeds — not
   * the subset one call site asked for.
   *
   * **THROWS on resolution failure, exactly as {@link resolvePermissionSetNames}
   * and {@link resolvePermissionSetsForContext} do — and ⛔ NEVER answers `{}`
   * instead.** An empty map is a REAL answer here (this subject holds nothing,
   * every `can()` is `false`), so a failure that degraded to `{}` would be
   * published as a measured denial of everything. Callers fail CLOSED on the
   * throw; ⛔ they may not read it as "no grants".
   *
   * **Request-scoped: resolve it ONCE per request, ⛔ never per evaluation and
   * ⛔ never cached across requests.** The map is pinned data — an evaluator
   * re-reads it for free — so re-resolving per predicate buys nothing and pays a
   * full set resolution each time; holding one across requests serves a grant
   * that may since have been revoked.
   *
   * **OPTIONAL, and absence is a defined state — not a bug.** A security service
   * that predates this method omits it, and consumers feature-detect
   * (`typeof svc.getEffectiveObjectPermissions === 'function'`). ⛔ The fallback
   * for an absent method is NOT an empty map and NOT a locally merged one: a
   * caller that cannot get this answer passes NO permission data at all, which
   * leaves a permission-gated predicate loudly unevaluable instead of quietly
   * denied — the same distinction the map's own consumer draws between "absent"
   * and "empty". Declaring it optional is what makes that degradation a property
   * of the type rather than a promise in prose: the unguarded call does not
   * compile, so a consumer cannot skip the absent branch by accident.
   */
  getEffectiveObjectPermissions?(
    context?: SecurityContext,
  ): Promise<Readonly<Record<string, EffectiveObjectPermission>>>;

  /**
   * [ADR-0131 D3/D4] Describe `positions` as the resolver enforces them: per
   * position, how many people hold it in the caller's active organization and
   * which permission sets it grants them, in force. The position catalog's list
   * reads this, so the list answers "who is a sales manager, and what do they
   * get?" from the enforcement path rather than from a second copy of it.
   *
   * Answers one {@link PositionGrantSummary} per name, in input order. A name
   * that names no position is described like any other: no holders and no
   * permission sets.
   *
   * **THROWS on a read failure** — a holder count or a grant that could not be
   * read is never reported as `0` or as none.
   *
   * **OPTIONAL, and absence is a defined state.** A security service that
   * predates it omits it; a consumer feature-detects and then serves no
   * description at all, ⛔ never an empty one.
   */
  describePositionGrants?(
    positions: readonly string[],
    context?: SecurityContext,
  ): Promise<PositionGrantSummary[]>;

  /**
   * [#41279, #41282 ruling ①] What a holder of `position` ALONE is granted, per
   * object — the position page's 能做什么 tab, and the one computation the
   * access overview's 谁能用 column is built from, so the two cannot disagree.
   *
   * The sets are the position's own, in force, exactly as
   * {@link describePositionGrants} lists them; with `includeEveryone`, also the
   * `everyone` anchor's and the human baseline a member is given. They run
   * through the ONE effective object-permission merge
   * ({@link getEffectiveObjectPermissions}' map, same schema source), and the
   * record depth and the per-set attribution are the permission evaluator's
   * own readings, as are each object's field read states and the capabilities
   * the sets grant (#41447). Nothing here is a second copy of a rule, and nothing
   * reads or counts a holder.
   *
   * Admits only a holder of `studio.access` — the capability the Setup
   * access pages ask — or a system caller, and refuses anyone else before
   * reading anything (`PermissionDeniedError`, `403 PERMISSION_DENIED` at the
   * REST door); `setup.access` alone does not admit it. The answer lists
   * every object the position reaches, registered or not, including objects
   * the caller's own registry read may withhold, so it is an access
   * administrator's read, not a catalog read. A name that names no position
   * is described like any other: no sets, no objects.
   *
   * **THROWS on a read failure** — a set that could not be read is never
   * reported as no grant.
   *
   * **OPTIONAL, and absence is a defined state.** A consumer feature-detects
   * and serves no description at all, ⛔ never an empty one.
   */
  describePositionObjectAccess?(
    position: string,
    options?: { includeEveryone?: boolean },
    context?: SecurityContext,
  ): Promise<PositionObjectAccess>;

  /**
   * [objectstack#41280] Describe `permissionSets` by whom they reach, as the
   * resolver enforces it: per set, the positions that grant it in force and how
   * many people it reaches in the caller's active organization. Setup's
   * permission-set list reads this, so "used by N positions · N people" is the
   * enforcement path's answer, never a client's sum.
   *
   * Answers one {@link PermissionSetUsageSummary} per name, in input order. A
   * name no position grants and no one holds is described like any other: no
   * positions, and `0` people where a count is a fact.
   *
   * **THROWS on a read failure** — a count that could not be read is never
   * reported as `0`.
   *
   * **OPTIONAL, and absence is a defined state.** A consumer feature-detects
   * and then serves no description at all, ⛔ never an empty one.
   */
  describePermissionSetUsage?(
    permissionSets: readonly string[],
    context?: SecurityContext,
  ): Promise<PermissionSetUsageSummary[]>;

  /**
   * [#41282 ruling ①] The access overview: per object, which positions' holders
   * may read it and how many other people read it through a grant of their
   * own. Each position's objects are {@link describePositionObjectAccess}'s
   * answer for it, computed by the same code, so a chip on the overview and
   * the position page it opens cannot disagree.
   *
   * The counts disclose who holds what in the organization, so each is served
   * only to a caller who may read the rows it counts (`sys_user_position` for
   * holders, `sys_user_permission_set` for the exceptions); anyone else is told
   * `null`. The overview itself admits exactly the callers
   * {@link describePositionObjectAccess} admits — a holder of `studio.access`
   * or a system caller — and refuses anyone else before reading anything
   * (`403 PERMISSION_DENIED` at the REST door): it lists every object,
   * registered or not, including objects the caller's own registry read may
   * withhold.
   *
   * **THROWS on a read failure** — a grant or a count that could not be read is
   * never reported as none or as `0`.
   *
   * **OPTIONAL, and absence is a defined state.** A consumer feature-detects
   * and serves no overview at all, ⛔ never an empty one.
   */
  describeAccessOverview?(context?: SecurityContext): Promise<AccessOverview>;

  /**
   * Who may do what on ONE object: per permission set and per position, each
   * verb (read, create, edit, delete, export, transfer) and the declared
   * record depth — the question "which sets / which positions may delete
   * accounts" answered in one read, for an access administrator or an AI
   * assistant acting as one.
   *
   * Each row is {@link describePositionObjectAccess}'s computation for that
   * object, run over one set alone (a set row) or over the position's own sets
   * (a position row), so a row here, a chip on the overview and the position
   * page cannot disagree. The positions a set is granted by and the people it
   * reaches are {@link describePermissionSetUsage}'s readings, which do not
   * count the member baseline (a set row says `baseline` instead); a
   * position's holders are counted as {@link describeAccessOverview} counts
   * them.
   *
   * Admits exactly the callers {@link describeAccessOverview} admits — a holder
   * of `studio.access` or a system caller — and refuses anyone else before
   * reading anything (`PermissionDeniedError`). Counts are told only to a
   * caller who may read the rows they count; anyone else is told `null`.
   *
   * **THROWS on a read failure** — a set or a position that could not be read
   * is never reported as granting nothing.
   *
   * **OPTIONAL, and absence is a defined state.** A consumer feature-detects
   * and says the read is not served, ⛔ never an empty answer.
   */
  describeObjectAccess?(object: string, context?: SecurityContext): Promise<ObjectAccess>;

  /**
   * [#3544] Whether `context` may EXPORT `object` — the user-level export axis
   * (`ObjectPermissionSchema.allowExport`).
   *
   * Export is a READ-DERIVED operation (`export ⊆ list` in the spec's
   * `API_METHOD_DERIVATION`), so it reaches the engine middleware as an ordinary
   * `find` and is gated by `allowRead` alone. That makes the export axis
   * invisible to the middleware: without this method a caller holding
   * `allowExport: false` still streams the whole table out of the REST export
   * route, and the bit only ever hid a button. Bulk-egress doors must ask this
   * BEFORE they read.
   *
   * The answer folds the tri-state bit across the caller's resolved sets exactly
   * as the `/me/permissions` merge does — `true` beats `false` beats unset, and
   * unset inherits read — so the button the client hides and the request the
   * server refuses are the same decision.
   *
   * **Fails CLOSED.** This is an access-narrowing answer: implementations return
   * `false` (and callers must treat a throw as `false`) rather than degrading to
   * "allowed". A system context bypasses and returns `true`. A caller that
   * carries a principal and resolves no permission set gets `false` — the
   * ADR-0056 D2 deny baseline, mirroring the middleware, whose CRUD gate
   * refuses that caller's read. So does a non-system context that carries no
   * principal at all (ADR-0096 D5 strict mode): `false` before anything
   * resolves, the answer the middleware's principal-less refusal
   * (`403 PERMISSION_DENIED`) gives it.
   */
  canExport(object: string, context?: SecurityContext): Promise<boolean>;

  /**
   * Whether `context` may READ `object` AT ALL — the OBJECT-level admission the
   * engine middleware answers before it ever composes a row filter.
   *
   * **This is the object-level half of a read, and {@link getReadFilter} is the
   * row-level half.** The two are not interchangeable and the name says so on
   * purpose: `getReadFilter` answers "which rows", and it answers `undefined`
   * — "no row restriction" — for a caller who may not read the object at all.
   * A door that asks only for the filter therefore reads a caller with NO grant
   * as a caller with NO restriction, which is the exact inversion that let an
   * ungranted principal `COUNT(*)` an object through the analytics raw-SQL path
   * while `GET /data/<object>` answered 403 for the same principal on the same
   * deployment. Any door that bypasses the engine middleware MUST ask both.
   *
   * The verdict is the middleware's own read gate, arm for arm and in its order:
   * the `isSystem` bypass, the ADR-0096 D5 refusal of a context that carries no
   * principal at all (`false`, before anything resolves), the ADR-0056 D2 deny
   * baseline for a caller that carries a principal and resolves no permission
   * set, the fail-closed refusal on an unresolvable object posture, the
   * ADR-0066 D3 `requiredPermissions` capability AND-gate, the `allowRead` CRUD
   * grant, and the ADR-0090 D10 delegator intersection for an on-behalf-of
   * caller. It is computed from the SAME resolution the enforcement path uses — never
   * re-derived from permission sets by the caller — so a door that asks reaches
   * the same admission verdict `/data` reaches, by construction.
   *
   * It answers the object-level question ONLY. A `true` here says nothing about
   * which rows the caller may see: the row scope is still
   * {@link getReadFilter}'s, and it is still mandatory. Nothing here may be used
   * to widen — `true` is "not refused at this layer", never "unrestricted".
   *
   * **Which question to ask.** A `true` may come from a read the platform admits
   * for particular records only, where no grant holds: a pending approver reads
   * the record under review and its details, a delegated administrator the
   * business units their scope covers. {@link getReadFilter} carries that
   * confinement, so:
   *
   *   - a caller that applies `getReadFilter`, or reads the rows as the caller
   *     through the engine middleware, asks as written: `canReadObject(o, ctx)`;
   *   - a caller that serves the object's DEFINITION asks as written too: whoever
   *     may read one record of it needs its definition, and no record is served;
   *   - a caller that applies NO row scope to what it then serves (a count over
   *     every row, a title or a value held elsewhere, a verdict about which of the
   *     object's fields to serve) passes
   *     `{ byGrant: true }`: may this principal read the object by a grant? A
   *     read admitted for particular records only is `false` there. Whoever
   *     holds the grant gets the same answer either way, a grant that row-level
   *     rules narrow included.
   *
   * **What a caller may rely on.** `byGrant` can only turn a `true` into a
   * `false`. An implementation that predates it ignores it and answers the first
   * question, so it is a narrowing a caller asks for, ⛔ never proof that the
   * principal reads every row: whoever serves rows still asks `getReadFilter`.
   *
   * **Fails CLOSED.** This is an access-narrowing answer: implementations return
   * `false` (and callers must treat a throw as `false`) rather than degrading to
   * "allowed". A system context bypasses and returns `true`. A caller that
   * carries a principal and resolves no permission set gets `false` — the
   * ADR-0056 D2 deny baseline, mirroring the middleware, whose CRUD gate
   * refuses that caller. So does a non-system context that carries no
   * principal at all (ADR-0096 D5 strict mode): `false` before anything
   * resolves, the answer the middleware's principal-less refusal
   * (`403 PERMISSION_DENIED`) gives it.
   *
   * **OPTIONAL, and absence is a defined state — not a bug.** A security service
   * that predates this method omits it, and a consumer resolving the service as
   * `Partial<ISecurityService>` (the availability rule at the top of this file)
   * feature-detects (`typeof svc.canReadObject === 'function'`). ⛔ The fallback
   * for an absent method is NOT "admit": the caller composes the same verdict
   * from {@link explain}, which is NOT optional and whose `allowed` is the same
   * bottom line ("would the middleware allow this operation?") computed by the
   * same enforcement walk. `explain` answers the first question above and has no
   * `byGrant`: a caller that asks that one ⛔ never reads an `explain` yes as a
   * yes to it. Declaring it optional is what keeps a partial
   * implementation legal without making its absence a hole.
   */
  canReadObject?(object: string, context?: SecurityContext, question?: { readonly byGrant?: boolean }): Promise<boolean>;

  /**
   * Whether `context` reads EVERY record of `object` that the organization wall
   * leaves them: the question after {@link canReadObject}, for a door that acts
   * on all records of an object on one person's word (a subscription that sends
   * them, for example).
   *
   * {@link getReadFilter} cannot answer it. On a deployment with an
   * organization wall its filter is never empty, and the filter does not say
   * whether the wall wrote it or a rule that keeps records back.
   * ⛔ Never read the answer off the shape of that filter.
   *
   * `true` only when all of these hold:
   *   - the object-level read is granted ({@link canReadObject} asked `byGrant`);
   *   - the organization wall does not deny the caller;
   *   - no row rule narrows the read: no permission set's, and not the object's
   *     own default row scope;
   *   - record sharing narrows nothing;
   *   - no middleware is registered for the object by name
   *     (`IObjectQLEngine.hasObjectMiddleware`). Such an object narrows its
   *     reads by a rule of its own, which this member cannot know, so it answers
   *     `false`, also where the engine cannot say. The one exception is a
   *     platform administrator, by the test that lets one cross the
   *     organization wall. A `beforeFind` / `afterFind` hook that names the
   *     object is not counted: the engine has no answer about hooks to give, so
   *     an object whose records only such a hook keeps back is answered as if
   *     nothing did;
   *   - for a `controlled_by_parent` object, the same answer for its master, up
   *     the chain. A chain that turns in a circle answers `false`.
   *
   * An on-behalf-of caller is asked for both principals. A system context
   * answers `true`. It is an answer about the rules in force, never about the
   * records that exist today, and it says nothing about FIELDS. For the fields
   * the caller reads in full, ask {@link getQueryableFields}:
   * {@link getReadableFields} also names a field the caller sees masked.
   *
   * **Fails CLOSED and never throws**: every unknown is `false`.
   *
   * **OPTIONAL, and absence is a defined state.** A security service that
   * predates this method omits it, and a consumer feature-detects
   * (`typeof svc.canReadEveryRecord === 'function'`). ⛔ Absence is "cannot be
   * decided", never "yes".
   */
  canReadEveryRecord?(object: string, context?: SecurityContext): Promise<boolean>;

  /**
   * Whether `context` may CREATE (`'insert'`) or UPDATE (`'update'`) records
   * of `object` AT ALL: the write twin of {@link canReadObject}, for a door
   * that must know the answer without making the write. There is no delete
   * arm.
   *
   * **`true` means "none of the refusals named here applies", never "the
   * write will succeed".** Each is a refusal the engine middleware makes too;
   * the list is not the order it makes them in: the ADR-0103 engine-owned
   * write guard, the ADR-0090 D12 delegated-administration gate, the ADR-0096
   * D5 refusal of a context that carries no principal, the refusal on an
   * unresolvable object posture, the ADR-0066 D3 `requiredPermissions`
   * capability AND-gate, and the `allowCreate` / `allowEdit` grant for the
   * operation asked (a caller that resolves no permission set holds none, the
   * ADR-0056 D2 deny baseline). For an on-behalf-of caller, ADR-0090 D10 also
   * asks the delegator: they must resolve, hold the same capabilities and
   * grant, and, when the write runs in an organization, be a member of it.
   * With `data` (the caller's raw payload, one row or an array) it also asks
   * the field-level write gate over the keys that payload names and, when the
   * context names a user, the ADR-0123 D2 organization wall; without `data`
   * neither is asked. A bare day in a field permission's `when` is the day the
   * write itself reads: in the time zone `context` carries, else in the
   * organization's zone, or the deployment's default when `context` names no
   * organization or its organization set none, by the step that completes the
   * write's own context (ADR-0053 D-D1 item 16). A context that names no user
   * stays on UTC, as its write does.
   *
   * It is handed no stored row, so it says nothing about which records the
   * caller may change: row-level and post-image rules, controlled-by-parent,
   * the tenant post-image, provenance gates, the `owner_id` forge, validation
   * rules and constraints are all still to be judged by the write itself.
   * Nothing here may be used to widen.
   *
   * **`false` means refused, or not resolvable.** It fails CLOSED:
   * implementations return `false` when they cannot resolve the answer, and
   * callers must treat a throw as `false`. An update whose answer depends on
   * the stored row is answered on its refusing side, so `false` can refuse an
   * update the middleware would admit for a particular row. An empty object
   * name is `false` for every caller.
   *
   * **A system context returns `true` for any named object**, with none of
   * the above asked. The write itself still refuses a few system writes, so
   * this `true` is no promise either.
   *
   * **OPTIONAL, and absence means "nobody judged this", never "allowed".** A
   * service that omits the member is still a legal implementation, and a
   * consumer feature-detects (`typeof svc.canWriteObject === 'function'`) and
   * states what it does then. The flow dry run reports the write as
   * `'not_judged'` (`FlowDryRunWritePermission`). The comment-thread
   * resolution door in `@objectstack/plugin-audit` skips its posting check and
   * admits, which is why `@objectstack/plugin-security` must always serve this
   * member.
   */
  canWriteObject?(
    object: string,
    operation: 'insert' | 'update',
    context?: SecurityContext,
    data?: unknown,
  ): Promise<boolean>;

  /**
   * [ADR-0111 D2] Whether `context` holds the super-user WRITE bypass
   * (`modifyAllRecords`, "Modify All Data") for `object` — the EXPLICIT bit
   * only, resolved from the caller's permission sets exactly as the CRUD
   * middleware resolves them.
   *
   * The probe behind the sharing layer's management-authority gate
   * (`ISharingService.canManageShares`): a non-owner may manage shares on a
   * record only with this bypass. It deliberately does NOT reuse the effective
   * write SCOPE — `getEffectiveScope` returns `'org'` for the
   * "no permission set mentions this object" case (a compatibility fail-open on
   * the read path), which as a management gate would be a fresh hole.
   *
   * **Fails CLOSED.** A resolution failure, a principal-less context, or an
   * on-behalf-of context (the D10 delegator intersection is not computed on
   * this path) returns `false`. A system context returns `true`.
   */
  hasWriteBypass(object: string, context?: SecurityContext): Promise<boolean>;

  /**
   * [ADR-0111 D1 DEPTH] The caller's effective WRITE scope on `object` —
   * `own` / `own_and_reports` / `unit` / `unit_and_below` / `org` — resolved
   * from their permission sets exactly as the CRUD middleware's write path
   * resolves it: the scope of {@link resolveWriteDepth}, which reads the depth
   * post by post and counts a post's write depth when the post's sets, together
   * with the direct grants and the `everyone` baseline, grant a write on the
   * object.
   *
   * The sharing layer's management gate (`ISharingService.canManageShares`)
   * uses this to let a HIERARCHY MANAGER manage shares on records within their
   * DEPTH. Note the two meanings of `org`: a genuine `modifyAllRecords` holder,
   * AND the fail-OPEN "no permission set mentions this object" default — so a
   * caller of this method must treat `org` as authoritative ONLY when paired
   * with an explicit {@link hasWriteBypass} check, never on its own.
   *
   * It never answers `company`: that depth stands beside this scope, and
   * {@link resolveWriteDepth} says which companies it reaches.
   *
   * **Fails CLOSED** to `own` (the narrowest scope) on a resolution error, a
   * principal-less context, or an on-behalf-of context (no D10 delegator
   * intersection on this path). A system context resolves to `org`.
   */
  resolveWriteScope(
    object: string,
    context?: SecurityContext,
  ): Promise<RecordDepth['scope']>;

  /**
   * [ADR-0111 D1 DEPTH, ADR-0057 D1] The whole write depth
   * {@link resolveWriteScope} names the scope of: the same scope, plus the
   * legs of a `unit` / `unit_and_below` depth ({@link RecordDepth.legs}) and
   * the companies of a `company` depth ({@link RecordDepth.companies}), as the
   * CRUD write path carries them. A caller that turns the depth into an
   * owner set asks this one, so the set is the one the write path uses.
   *
   * **Fails CLOSED** to `{ scope: 'own' }` where `resolveWriteScope` answers
   * `own`. A caller reads `org` here with the same care as there.
   *
   * **OPTIONAL**, for a security service that predates it: a caller asks
   * `resolveWriteScope` where this is absent.
   */
  resolveWriteDepth?(
    object: string,
    context?: SecurityContext,
  ): Promise<RecordDepth>;

  /**
   * [ADR-0090 D10 — maintainer ruling 2026-09-08] Did the D10 intersection
   * NARROW what this delegated context can read on `object`, and if so, what
   * should the caller be told?
   *
   * The diagnostic half of the delegated-read contract, and the reason it is a
   * method rather than a caller-side derivation: the consumer being corrected
   * is an **AI agent**. An MCP `query_records` answering `total: 0` with no note
   * is read by the agent as a fact about the data, and it then tells a
   * decision-maker "there are no opportunities this quarter" — the measured
   * failure on issue #16549. A count served from a narrowed row set must
   * therefore arrive WITH the narrowing stated, in the words the explain path
   * already uses ("D10 intersection"), or the transport is lying by omission.
   *
   * `narrowed: true` iff the delegated principal's OWN sets declare a record
   * DEPTH narrower than the delegator's for a read on `object` — the axis the
   * ruling widened and the only axis this reports. It is resolved as the CRUD
   * middleware resolves the depths it stashes for a read, so it cannot
   * claim a narrowing the query did not have, nor miss one it did.
   *
   * ⛔ What it deliberately does NOT report, because these are refusals rather
   * than silent shrinkage and already surface as errors: an object the ceiling
   * does not reach at all, a write refused on a read-only scope, a refused
   * `allowTransfer`. And it reports nothing about narrowing that comes from the
   * DELEGATOR's own grants — that is the user's own permissions working, which
   * is exactly what the delegated path promises.
   *
   * **Non-delegated contexts answer `{ narrowed: false }`.** So does a system
   * context, a principal-less one, and any internal failure: this is a
   * diagnostic and must never fail, narrow, or block a read.
   *
   * **OPTIONAL.** A security service that predates it omits it and every
   * consumer feature-detects (`typeof svc.describeDelegationNarrowing ===
   * 'function'`); absence reads as "cannot say", which callers render as no
   * statement — the behaviour they had before this method existed.
   */
  describeDelegationNarrowing?(
    object: string,
    context?: SecurityContext,
  ): Promise<DelegationNarrowing>;

  /**
   * [#5493 / ADR-0105 D3] Does an **app-authored** row-level security policy
   * admit `recordId` for `operation` — by declaration, on its own, without the
   * platform's ownership floor?
   *
   * The primitive a composing caller needs before it lets a *declared* widener
   * defer a hard refusal. `getReadFilter` cannot answer it and neither can any
   * composition of the other methods here, because every one of them reports
   * the **composed** RLS verdict, and sitting inside that composition is the
   * platform's own wildcard write floor (`created_by == current_user.id`,
   * shipped on the `member_default` baseline every authenticated member
   * resolves additively). Deferring to "the composed RLS admits this row" is
   * therefore not a cheaper spelling of this question — it is a measurably
   * different one, and the difference is a security hole:
   *
   * > #5493's probe E-A measured a **creator who is no longer the owner** —
   * > a record transferred away from them — being admitted by the platform
   * > floor while an authored policy said nothing about the row at all. A
   * > deferral keyed on the composed answer hands transferred records back to
   * > their former creators.
   *
   * Separating the two needs policy PROVENANCE (which policies the platform
   * shipped vs. which the app declared), and provenance is deliberately private
   * to the implementation — an authorable "this is a floor" flag would hand
   * authors a switch that turns their own policy off. Hence this method, and
   * hence it lives on the service rather than being re-derived by consumers.
   *
   * **`admit` iff** at least one applicable, **non-floor** policy matches the
   * row for this operation. `abstain` in **every** other case, including:
   * the caller holds no authored policy for `(object, operation)`; the
   * authored policies apply but none matches this row; the row is absent, or
   * in another tenant; the context carries no principal; the context
   * is on-behalf-of (ADR-0090 D10 — the delegator intersection is not computed
   * on this path, so an answer here would be resolved against the wrong
   * identity); or any internal probe fails.
   *
   * **[#7281] The caller's READ scope is not one of those cases**, and the
   * omission is the maintainer's 2026-08-10 ruling rather than an oversight.
   * The question is "does the declaration admit this row", which is about the
   * row and the policy; an implementation that resolves it through the
   * caller's own visibility folds a READ decision into a WRITE question and
   * silently answers `abstain` for every cross-owner row on a `private`-OWD
   * object — the posture the widener surface exists for (measured: two objects
   * identical but for their OWD, same widener, same principal, same row shape;
   * `public_read` → `admit`, `private` → `abstain`). Implementations therefore
   * resolve the row under a scope that can SEE it, with the tenant wall and
   * the authored predicate carried in the query rather than in the scope.
   * This does not widen anything: `admit` remains evidence and never
   * authorization (see below), so a caller who may not read a row still may
   * not write it — that refusal belongs to the write gate, which makes it on
   * its own terms.
   *
   * **Fail-closed by construction, in both halves.** The method itself never
   * throws outward — an internal failure becomes `abstain`. And the method is
   * OPTIONAL: a deployment whose security service predates it, or omits it,
   * behaves byte-for-byte as today, because a caller that cannot find it must
   * read the absence as `abstain` too. Callers therefore feature-detect
   * (`typeof svc.checkAuthoredRowWrite === 'function'`) and treat every
   * non-`admit` outcome identically.
   *
   * **This is evidence, not authorization.** `admit` says a declared policy
   * speaks for this row; it does NOT say the write is permitted — object-level
   * CRUD, the tenant wall, sharing, and the post-image `check` clause all still
   * apply, and the caller composes this answer with them rather than replacing
   * them. Nothing here may be used to *narrow*: `abstain` is "no evidence",
   * never "denied".
   */
  checkAuthoredRowWrite?(
    object: string,
    recordId: string,
    operation: AuthoredRowWriteOperation,
    context?: SecurityContext,
  ): Promise<AuthoredRowWriteVerdict>;

  /**
   * [#37535, ruling record 7190344023 (2a)] The FILTER-shaped twin of
   * {@link checkAuthoredRowWrite}: the rows the caller's **app-authored**
   * row-level policies admit for `operation` on `object`, with the platform's
   * ownership floor taken out — for a write that names no row (a predicate
   * `update` / `delete`, `multi: true`), where a per-row verdict has no id to
   * ask about.
   *
   * It is the same question as the verdict, asked of a set: a row matches the
   * filter iff {@link checkAuthoredRowWrite} answers `admit` for it — the same
   * applicable non-floor policies carrying a `using` scope, the same tenant
   * wall (Layer 0) AND-ed beside them. The record sharing middleware ORs it into
   * its own bulk write scope, so a predicate write reaches the rows a by-id
   * write of each of them reaches, and nothing beyond.
   *
   * **Evidence, not authorization — exactly as the verdict.** A row the filter
   * matches is not thereby writable: object-level CRUD, the tenant wall, the
   * caller's readable rows, row-level security (floor OR authored policies) and
   * the post-image `check` clause all still apply to the write. A consumer may
   * only use it to WIDEN a scope it composes itself, by OR, and ⛔ never to
   * narrow: no filter is "no evidence", never "denied".
   *
   * **Verb for verb.** An authored `update` policy widens `update` only and a
   * `delete` policy widens `delete` only; a caller maps lifecycle verbs onto
   * these two classes itself, as for the verdict.
   *
   * **`undefined` is the fail-closed answer — the one that changes nothing.**
   * The caller holds no authored `using` policy for `(object, operation)`; the
   * ADR-0066 ① superuser short-circuit skips business row-level security; the
   * context carries no principal; the context is on-behalf-of (ADR-0090 D10 —
   * the delegator intersection is not computed here, as the verdict abstains on
   * it); or any internal resolution fails. The method never throws outward.
   *
   * **OPTIONAL.** A security service that predates it omits it, and a caller
   * that cannot find it reads the absence as `undefined`: that deployment's bulk
   * writes keep today's scope, byte for byte. Callers feature-detect
   * (`typeof svc.getAuthoredRowWriteFilter === 'function'`).
   *
   * **Request-scoped and in-process**, for the reasons {@link getReadFilter}
   * gives: compiled for `context`'s user, handed to the engine write it was
   * asked for, never memoised and never serialised.
   */
  getAuthoredRowWriteFilter?(
    object: string,
    operation: AuthoredRowWriteOperation,
    context?: SecurityContext,
  ): Promise<FilterCondition | undefined>;

  /**
   * [ADR-0055] What the master-detail write check answers for an UPDATE of
   * `recordId` on `object` by `context`.
   *
   * A by-id write to a `controlled_by_parent` record requires EDIT access to
   * its master, or, where its optional master reference is empty, ownership of
   * the record or Modify All on its object (ADR-0055 §3 as amended
   * 2026-11-07). The write path checks edit access on every master up the
   * chain: the object-level `update` grant, the master's write row-level
   * security, and record sharing (whose refusal an app-authored update policy
   * on the master can lift, {@link checkAuthoredRowWrite}). A master whose own
   * optional master reference is empty ends the chain, and the same owner rule
   * is asked of it on its own object. A detail that declares
   * `sharing.controlledByParent.ownerMayEdit: true` relaxes the edit rule for
   * one write (ADR-0055 §3 as amended 2026-10-26): a by-id update by the
   * record's owner (its stored `owner_id` is the caller's own `userId`), not on
   * behalf of another user, that does not empty an optional master, needs only
   * READ access to the master the record names, asked of the read door under
   * the caller's own context, and walks no chain for that master; a body that
   * re-points the row under another master still asks EDIT on that master, as
   * every body naming a new master does. Every other caller, and every
   * insert, delete, predicate update and on-behalf-of write, keeps the edit
   * rule. The leg is part of the check, so such an owner who can read the
   * master gets `allow` here as on the update. A detail that declares
   * `sharing.controlledByParent.writeRequiresMasterRead: true` (ADR-0055 §3 as
   * amended for #33250) is asked READ on its master in place of EDIT for every
   * write, by every principal, and so is any hop of the chain whose detail
   * declares it; the check answers `allow` for a principal who can read that
   * master, as the update gets, and `deny` on `object_permission` or
   * `row_level_security` for one who cannot (see
   * {@link ControlledByParentWriteDenialLeg}). On an on-behalf-of context each
   * principal is asked the read, the agent and then the delegator. Where the
   * detail or a master above it declares
   * `sharing.controlledByParent.withinRecordCompany: true` (#48183), a row the
   * principal does not read is answered as one that does not exist, whichever
   * of the rules above would have admitted the write. This member exposes that check
   * to code outside the write path, such as a gate on a record's attachments or
   * comments that must judge the record as its own update is judged. It adds no
   * verdict: every outcome it resolves with is one the check already reaches,
   * as {@link ControlledByParentWriteOutcome} sets out.
   *
   * **The answer equals what a by-id update of the same record gets from this
   * check.** It is computed by the write path's own composition, never
   * re-derived. The same legs run in the same order over the same chain. For an
   * on-behalf-of context the ADR-0090 D10 delegator leg is included: the check
   * runs for the principal's resolved permission sets and then for the
   * delegator's, and the first refusal is the answer. So a consumer that
   * refuses on `deny` refuses exactly the principals this check refuses on the
   * record's own update. It answers the master check alone: the gates the
   * update meets on the record itself (its object-level grant, its own
   * row-level security and sharing) are not part of the answer. The owner rule
   * of a record whose optional master reference is empty is the master check's
   * own answer, and is part of it.
   *
   * The contexts around the check answer as the write path does:
   * - A system context bypasses the write path, and answers `allow`.
   * - A principal whose permission sets resolve to none is judged over that
   *   empty list. It holds no `update` grant on any master, so wherever a master
   *   is asked it answers `deny` on `object_permission` (ADR-0056 D2). A record
   *   whose optional master reference is empty asks no master: such a principal
   *   holds no Modify All either, so it answers `allow` only as the record's
   *   owner, and `deny` on `master_chain` otherwise.
   * - Where the write path refuses the CONTEXT before any gate runs, the member
   *   rejects with that same refusal, `403 PERMISSION_DENIED`. Those cases are a
   *   context with no principal at all (ADR-0096 D5), permission sets that
   *   cannot be resolved, and an on-behalf-of link naming a delegator who does
   *   not exist (ADR-0090 D10). They refuse the request, so they are not
   *   answers about the master.
   * - A store fault rejects with the engine's own error, unchanged (see
   *   {@link ControlledByParentWriteOutcome}).
   *
   * Every rejection is a refusal. A consumer propagates it as it is, and ⛔
   * never catches it into `allow`.
   *
   * **Absence is the absence of a master check, not a policy that admits.** A
   * kernel whose security service omits this member composes no master-detail
   * write check for a consumer to ask, and there the parent's own by-id update
   * meets no master check either. A consumer that proceeds when the member is
   * absent therefore gives the answer the parent's update gets. ⛔ It does not
   * report that as `allow`: nothing measured the master, so a log line or an
   * explanation must not claim the master was judged editable. An
   * implementation whose write path runs the check serves this member from the
   * same composition, and that is what keeps absence meaning "no master check".
   *
   * **OPTIONAL, so every consumer handles its absence.** A security service
   * that predates it omits it, and consumers feature-detect
   * (`typeof svc.checkControlledByParentWrite === 'function'`). Declaring it
   * optional makes that a property of the type rather than a promise in prose:
   * the unguarded call does not compile, so a consumer cannot skip the absent
   * branch by accident.
   */
  checkControlledByParentWrite?(
    object: string,
    recordId: string,
    context?: SecurityContext,
  ): Promise<ControlledByParentWriteOutcome>;

  /**
   * Explain WHY access is granted or denied — the decision plus the layers that
   * produced it (permission sets, object permissions, RLS, sharing, field mask).
   *
   * Runs the same resolution/evaluator/compiler the enforcement path uses, so
   * the explanation matches enforcement by construction rather than by
   * maintenance.
   */
  explain(request: ExplainAccessRequest, callerContext?: SecurityContext): Promise<ExplainDecision>;

  /**
   * {@link explain} for several operations of one object (and one record) in
   * one call ({@link ExplainOperationsRequest}). `answers[i]` answers
   * `operations[i]`, same order and length, each settled on its own: a
   * `fulfilled` answer is exactly the decision the singular `explain` gives
   * for that operation, and a `rejected` one is the refusal it throws. A
   * refusal of the call itself — the caller may not explain the user named, a
   * malformed request — rejects the whole call, as it rejects every singular
   * one.
   *
   * **OPTIONAL, so every consumer handles its absence**: a security service
   * that omits it is asked {@link explain} once per operation, which answers
   * the same.
   */
  explainOperations?(
    request: ExplainOperationsRequest,
    callerContext?: SecurityContext,
  ): Promise<ReadonlyArray<PromiseSettledResult<ExplainDecision>>>;

  /**
   * [ADR-0090 D12 / ADR-0105 D8] Describe what the CALLER may delegate: the
   * business units they may place people into and the positions they may
   * assign, derived from the `adminScope`s their permission sets carry.
   *
   * The read half of the delegated-administration gate, and shaped for a
   * picker: a scoped-invitation form narrows its options with this instead of
   * offering the whole tree and letting the user discover the boundary by
   * being refused. Computed by the same helpers the write gate enforces with,
   * so an option this reports is one the gate accepts — it NARROWS, it does
   * not decide. What the caller may take away is reported beside it
   * ({@link DelegableScope.removableAssignments}), by the same helpers.
   *
   * Strictly self-scoped: there is no target-user parameter, so it discloses
   * nothing beyond the authority the caller already holds. Fail-closed —
   * unresolvable scopes contribute nothing, and no delegated authority yields
   * empty lists.
   */
  describeDelegableScope(callerContext?: SecurityContext): Promise<DelegableScope>;

  /**
   * [ADR-0090 D6/D12] Describe ANOTHER user's (or the caller's own) effective
   * permission sets, each with where it comes from: a default binding, a held
   * position, or a direct grant. Resolved in the caller's organization by the
   * resolver enforcement uses, so the list matches enforcement by construction.
   *
   * Gated as `explain` is: describing someone else requires `manage_users`,
   * organization administration of an organization that user is a member of,
   * or a delegated `adminScope` covering that user. A user who does not exist
   * is refused exactly as one the caller may not manage, for every caller, so
   * the answer says nothing about which ids exist. This is where it departs
   * from `explain`, which answers an admitted caller `404` for an id with no
   * user row: an implementation sharing explain's gate must not carry that
   * `404` over.
   *
   * **OPTIONAL, and absence is a defined state.** A security service that
   * predates it omits it; callers feature-detect
   * (`typeof svc.describeEffectiveAccess === 'function'`) and answer that the
   * read is not served (a REST door answers 501), never an empty list.
   */
  describeEffectiveAccess?(userId: string, callerContext?: SecurityContext): Promise<EffectiveAccess>;

  /**
   * [ADR-0117 D6] Which companies the posts of an organization cover, for the
   * screens that assign them: by business unit for a post held at one, and by
   * person for a post held without a unit and a set given directly. The rule is
   * `resolvePostCompanies` of `@objectstack/core`; the answer describes, and no
   * access is allowed or refused by it.
   *
   * Never refused as a whole. A unit is told to a caller who may read it, in
   * their own read of `sys_business_unit`; a person to a caller who may read
   * that person's access, by the caller gate of {@link explain}, and to the
   * person. Everything else asked about answers `null`, the same for an id that
   * does not exist. A person who belongs to no unit of this organization covers
   * nothing in it.
   *
   * A store read that fails rejects, or answers `null` where it was to decide
   * who may be told: "could not be read" is never "covers none".
   *
   * **OPTIONAL, and absence is a defined state**: callers feature-detect and
   * answer that the read is not served (a REST door answers 501).
   */
  describeCompanyCoverage?(request: CompanyCoverageRequest, callerContext?: SecurityContext): Promise<CompanyCoverageAnswer>;

  /**
   * List install-time audience-binding suggestions (a package proposes its
   * `isDefault` set for every signed-in member; a `manage_metadata` holder
   * decides once for the whole deployment). Re-syncs before reading and
   * reports what that sync changed.
   *
   * Administrative: implementations gate this on `manage_metadata` — under a
   * walled tenancy posture, on the platform operator — and throw otherwise.
   */
  listAudienceBindingSuggestions(
    callerContext?: SecurityContext,
    filter?: AudienceBindingSuggestionFilter,
  ): Promise<{ suggestions: AudienceBindingSuggestion[]; synced: AudienceBindingSuggestionSync }>;

  /**
   * Confirm a pending suggestion — writes the binding: the acceptance is
   * recorded once for the deployment and the `everyone` anchor's definition is
   * re-derived to carry the set. Gated like the list; refuses a set with a bit
   * the anchor forbids. Throws when the suggestion is unknown or no longer
   * pending. `bindingCreated` is `false` when the definition already named the
   * set.
   */
  confirmAudienceBindingSuggestion(
    callerContext: SecurityContext,
    id: string,
  ): Promise<{ suggestion: AudienceBindingSuggestion; bindingCreated: boolean }>;

  /**
   * Dismiss a pending suggestion, or revoke an accepted one (the `everyone`
   * definition is re-derived without the set). Gated like the list. Throws
   * when it is unknown or neither pending nor accepted.
   */
  dismissAudienceBindingSuggestion(
    callerContext: SecurityContext,
    id: string,
  ): Promise<{ suggestion: AudienceBindingSuggestion }>;

  /**
   * Re-open a dismissed suggestion — a declined one or a revoked acceptance —
   * so the admin can decide it again: the row returns to `pending`, exactly as
   * if it had never been answered. Re-opening is not an acceptance: a pending
   * row grants nothing, so a revoked set stays out of the `everyone` definition
   * until `confirmAudienceBindingSuggestion` accepts it, high-risk gate
   * included. Gated like the list. Throws when the suggestion is unknown, is
   * not dismissed, or its set is no longer suggested by its package.
   *
   * **OPTIONAL, and absence is a defined state.** A security service without
   * the door omits it; callers feature-detect
   * (`typeof svc.reopenAudienceBindingSuggestion === 'function'`) and answer
   * that the door is not served. Absence leaves every dismissal standing, so
   * nothing is granted.
   */
  reopenAudienceBindingSuggestion?(
    callerContext: SecurityContext,
    id: string,
  ): Promise<{ suggestion: AudienceBindingSuggestion }>;

  /**
   * Contribute alternate matches to the platform's row-level write ownership
   * floor. The floor is the `created_by == current_user.id` update and delete
   * policies `member_default` ships. A plugin that installs a tighter row gate
   * for an object calls this, beside that gate, so the parent-blind floor stops
   * pre-empting the gate on that object. Where the gate is not installed,
   * nobody contributes, and the floor stays the last word.
   *
   * The contributor says WHAT is relieved: one object, one limb, which rows.
   * The implementation decides WHERE. It places each alternate beside every
   * ENABLED floor policy of the same limb, in that policy's own `positions`
   * domain. So an alternate cannot reach a principal the floor does not bind,
   * and where no floor policy of that limb is present, it adds nothing.
   *
   * Keyed by `plugin`, the contributing plugin's id: a second call REPLACES the
   * same plugin's first, and an empty list withdraws it. Synchronous; meant to
   * be called at boot.
   *
   * **Refuses by throwing a plain `Error`**, with no registered `code`: this is
   * a boot-time refusal, never a wire answer. A refused call changes nothing,
   * and the plugin's earlier contribution stays in force. It refuses when:
   * - `plugin` is empty, or `alternates` is not an array;
   * - an alternate names no object, or names `'*'` (that would withdraw the
   *   floor on every object instead of relieving it on one);
   * - its `operation` is not exactly one limb, `update` or `delete` (`all`
   *   would relieve both limbs at once, and each limb is its own decision);
   * - it carries no `using` predicate, or it does not parse as a
   *   `RowLevelSecurityPolicySchema` (snake_case `name`, closed keys).
   *
   * **OPTIONAL, and absence is a defined state, not a bug.** A security service
   * without the seam omits it. Contributors feature-detect
   * (`typeof svc.contributeOwnershipFloorAlternates === 'function'`). Absence
   * and a refusal both leave the floor in force, which fails CLOSED: the gate's
   * wider rule stays unreachable, and nothing is widened. Declaring it optional
   * makes that degradation a property of the type: the unguarded call does not
   * compile.
   */
  contributeOwnershipFloorAlternates?(
    plugin: string,
    alternates: readonly OwnershipFloorAlternate[],
  ): void;
  /**
   * Contribute a permission set of the contributor's own to the member
   * baseline: the sets every signed-in member holds through the `everyone`
   * anchor (ADR-0090 D5). An always-on platform service calls this from the
   * place it installs the row gates of the objects it registers, and only once
   * all of them are installed, so the object-level grant exists only where the
   * rows are judged. It is not a channel for tenant-installed packages, which
   * suggest default sets for an administrator to accept instead.
   *
   * The implementation registers the set under `contributor`'s package and,
   * when the deployment declares a member baseline, joins its name to that
   * baseline. An external member and an agent principal's own leg resolve no
   * member baseline, so neither gains anything from it in its own right; an
   * agent acting for a member is bounded by that member and by its own scope
   * (ADR-0090 D10), so it reaches what the member reaches, within that scope.
   * Synchronous; open during boot only.
   *
   * **Refuses by throwing a plain `Error`**, with no registered `code`: this is
   * a boot-time refusal, never a wire answer. A refused call changes nothing.
   * It refuses when:
   * - `contributor` is empty, or the boot window has closed;
   * - the set carries a key other than `name`, `label`, `description` and
   *   `objects` (a row policy, a field rule, a system permission among them);
   * - an object is `'*'`, or is not one the engine registry holds with
   *   `contributor` as its owner;
   * - an object entry carries a bit other than `allowRead` and `allowCreate`,
   *   or grants neither;
   * - the name is a shipped set's, another contributor's or another holder's,
   *   or the contributor already contributed a set of another name.
   *
   * **OPTIONAL, and absence is a defined state, not a bug.** A security service
   * without the seam omits it. Contributors feature-detect
   * (`typeof svc.contributePlatformBaselineSet === 'function'`). Absence and a
   * refusal both leave the baseline as it was, which fails CLOSED: members
   * hold no grant on the contributor's objects, and nothing is widened.
   */
  contributePlatformBaselineSet?(
    contributor: string,
    set: PlatformBaselineSetContribution,
  ): PlatformBaselineSetAdmission;
  /**
   * [ADR-0090 D12] Is permission set `setName` inside the organization
   * boundary? Resolves `null` when it is, otherwise the reason, naming the set
   * and the condition it fails: outside by name (platform administration, the
   * organization-administrator sets, the agent ceilings), a superuser bit on its
   * `objects['*']` entry, an `adminScope`, or a capability not declared
   * `scope: 'org'`. A set the security catalog does not hold cannot be shown
   * inside, and is not. It is the same predicate the delegated-administration
   * gate judges an organization administrator's assignment by, served so a
   * second door that distributes permission sets (the identity-provider group
   * mapping) judges them by it and never by a copy of its list.
   *
   * **OPTIONAL, and absence is a defined state, not a bug.** Callers
   * feature-detect (`typeof svc.organizationBoundaryFailure === 'function'`)
   * and fail CLOSED when it is absent: no set is shown to be inside, so nothing
   * that depends on the answer is saved or granted.
   */
  organizationBoundaryFailure?(setName: string): Promise<string | null>;
}
