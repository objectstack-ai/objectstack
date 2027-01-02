// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The access-class upgrade comparison, and its boot report (ADR-0126 §6 wall
 * 3: no upgrade un-makes a customer's choice).
 *
 * ## What it compares
 *
 * A code-package change rewrites the packaged base; the customer's choices
 * stay where they were written — the activation ledger
 * (`sys_metadata_activation`, one row per bare `(metadata_type, name)`), the
 * permission sets and positions the environment authored (clones included,
 * `_provenance: 'org'`), and the organizations' `sys_sharing_rule` rows. Those
 * choices are kept by NAME, so an upgrade that renames, removes or collides
 * with a name can leave a choice that no longer means what the customer chose.
 * At every boot this module reads the customer's state against the post-boot
 * registry, for the four access types (sharing rules, permission sets,
 * positions, capabilities), and lists:
 *
 * 1. **Orphans** — ledger rows of type `position`, `permission` or
 *    `sharing_rule` whose name the registry no longer resolves.
 * 2. **Suspected re-enablements** — a switched-off orphan whose recorded
 *    `package_id` is P, and every name of the same type P now ships that no
 *    ledger row names. A switch-off is kept by name, so a vendor rename makes
 *    the renamed item active again by default. "Suspected", because nothing
 *    records which name replaced which: the ledger keeps no version, and P may
 *    ship several unswitched names (each is a candidate). A permission-set
 *    candidate names the positions whose definition binds it — the positions
 *    through which it grants again.
 * 3. **Collisions** — a declared sharing rule whose name an organization's
 *    `sys_sharing_rule` row holds: the declaration is served nowhere in that
 *    scope. Position, permission-set and capability collisions never reach
 *    this report: the registry refuses them at registration, and a package
 *    name the environment catalog holds refuses the boot
 *    (`security-catalog-namespace.ts`).
 * 4. **Broken references inside the customer's items** — an
 *    environment-authored permission set naming an object, a field or a
 *    capability the registry lacks, and a `sys_sharing_rule` row naming an
 *    object or a criteria field the registry lacks. A capability counts as
 *    known when it is registered or a package-shipped set still carries it
 *    (ADR-0066 ⑨'s rule: a set's `systemPermissions` declares it). This is the
 *    capability type's whole part: a capability takes no switch.
 * 5. **Field denies a customer set lacks** — a package-shipped set that denies
 *    a field (`readable: false`, or not `editable` on an object it grants
 *    edit on) and an environment-authored set granting the same object with no
 *    entry for that field. An unlisted field is visible and editable, so the
 *    customer set exposes what the vendor now hides.
 * 6. **Access adjustments** (ADR-0168 D2, D4) — each app pair's adjustment
 *    rows, each cell judged against the app as this boot installed it, and
 *    the fields its objects carry beside it (`fieldsBesideApp`), by the
 *    rule the upgrade plan read before the upgrade (`classifyAccessAdjustments`,
 *    `@objectstack/core`). A permission cell on an object the pair itself
 *    created adjusts nothing of the app and is not listed
 *    (`objectsOwnedByPair`). The plan's information class (`vendor_added_set`,
 *    a set the app added to an adjusted position, S32) needs the previous
 *    version, which a boot lacks: it is replayed from what the marketplace
 *    door recorded at the app's last install ({@link AccessUpgradeRecordReader},
 *    ruling 7877990623), and an app loaded from code, which the door never
 *    installed, gets one log line saying the plan alone lists it.
 * 7. **Package-shipped sets above the AI ceiling an AI account holds**
 *    (ADR-0151 D3; the maintainer's ruling 7880044818, option B) — a set a
 *    package ships, as the catalog serves it, that carries what the agent
 *    ceiling clears (`agentCeilingBreaches`), held by an AI service account
 *    directly or through a position (`agentHoldersOfPermissionSet`). The
 *    upgrade is never refused for it and the clamp at evaluation stays the
 *    guarantee; the finding names the accounts, the clamped items and the
 *    remedy (`readScope: 'org'` on the object). The reading lives in
 *    `access-upgrade-agent-ceiling.ts`, which the upgrade plan reads too.
 *
 * ## Two limits, both forced (ADR-0126 §9)
 *
 * A clone records no base: no package, no link (`permission-set-clone.ts`).
 * So "the old name carrying a clone" cannot be read at boot; the sanctioned
 * ceremony is clone PLUS switch-off, and the switch-off half carries the
 * finding — a clone whose base stays on is not a choice a rename un-makes.
 * And item 5 reads "grants the same object", not "copied from that set": it
 * can name a customer set unrelated to the vendor's. Both are review items.
 * "The same package" is read from the ledger row's `package_id` and the
 * entry's `packageId`; a row with no `package_id` (an item the environment
 * authored) has no package to compare, and yields an orphan, never a
 * re-enablement.
 *
 * ## What it does not do
 *
 * It writes nothing — no ledger row, no definition — and refuses nothing at
 * boot. The marketplace door's refusal is a separate stage.
 *
 * ## A read that did not happen is not "resolves nowhere"
 *
 * As `catalog-reference-report.ts`: a scan that throws, a catalog read that
 * throws, or the declared sharing-rule read that throws stops the report — it
 * says which store could not be read and reports no finding. A composition
 * without the ledger, without `sys_sharing_rule`, or without the sharing
 * service names what is absent and judges nothing that needs it: with no
 * declared-rule list, no `sharing_rule` row is an orphan.
 *
 * ## Who is told
 *
 * The log, always, once per category. And the people who can act on the
 * choice, through `upgrade-report-delivery.ts`:
 *
 *  - under `single`, through the existing notification ingress
 *    (`messaging.emit()`, ADR-0030), to the Default Organization's
 *    `admin_full_access` holders and any `OS_PLATFORM_OWNER_EMAIL` address.
 *    The notification's `dedupKey` is the finding set's digest, so an
 *    unchanged set notifies once, not once per boot;
 *  - under a wall (`group`, `isolated`), the operator alone. The ledger and
 *    the catalog are deployment-level and only the operator may switch or
 *    clone there (ADR-0126 §5, ADR-0131 D3). One `error` line addressed to the
 *    operator is written. When `OS_PLATFORM_OWNER_ORGANIZATION` names an
 *    organization, the same notification is also raised in-app there,
 *    addressed to the operators (#25413). Otherwise no notification is
 *    attempted: a walled write with no organization is refused (ADR-0131 D9),
 *    and stamping a tenant's organization would tell that tenant.
 *
 * ## What the administrator reads
 *
 * The notification lists each finding itself, in the reader's language, with
 * the step it suggests, and says so plainly when none of them needs the
 * reader's action ({@link accessUpgradeNotice}). Its title and body are keyed
 * text of this package's `messages` group (`translations/upgrade-report-topics.ts`),
 * rendered per recipient at delivery. [#42617] An adjustment's cell and its
 * values are said in the access vocabulary's words, Setup's, composed per
 * recipient (`access-adjustment-cell-words.ts`). The findings it lists are in
 * the notification's event in Setup, which the body names. The log lines stay
 * for the operator; the notice never sends an administrator to them.
 *
 * Of the access adjustments, the notification carries the ones still owed
 * ({@link AccessUpgradeReport.owedAdjustments}): not a cell the app's upgrades
 * left as it was, by the install door's record, and not a value in force on a
 * row written or kept on the version installed now. A lost tightening and an
 * unreadable row are always told. The log lists them all. A report left with
 * nothing to tell sends no notification.
 *
 * So a restart with no upgrade since the customer's adjustments sends nothing
 * about them (ruling 8000446908, 「只在升级影响到时才提醒」). A notification
 * whose only findings are adjustments keeps the upgrade's title, and its
 * opening says the adjustments differ from the upgraded app or no longer apply
 * (`securityAccessUpgradeAdjustmentNotice*`). Every other keeps the upgrade's
 * title and opening. The choice is the notice's wording alone.
 *
 * ## When it runs
 *
 * After the boot (`runAfterBoot`), beside the catalog reference report: every
 * definition this boot registers is in the registry by then, and no request
 * waits for a report.
 */

import { createHash } from 'node:crypto';
import {
  appAccessSideOf,
  classifyAccessAdjustments,
  fieldsBesideApp,
  isOwedAccessAdjustment,
  METADATA_ACTIVATION_TABLE,
  objectsOwnedByPair,
  positionGrantedSets,
  readAccessAdjustmentRows,
  readAccessAdjustmentStanding,
  type AccessAdjustmentFinding,
  type AccessAdjustmentRegistry,
  type AccessAdjustmentRow,
  type SecurityCatalogEntry,
  type SecurityCatalogReader,
  type UnchangedAdjustmentCell,
} from '@objectstack/core';
import { isTenantAuthored } from '@objectstack/metadata-core';
import { objectPermissionGrants, type EffectiveObjectPermission } from '@objectstack/spec/security';
import { agentCeilingBreaches } from './agent-ceiling-clamp.js';
import {
  AGENT_HOLDER_OBJECT,
  AgentCeilingHolderReadError,
  readAgentCeilingClamps,
  type AgentCeilingClamp,
} from './access-upgrade-agent-ceiling.js';
import {
  deliverUpgradeReport,
  type UpgradeReportDelivery,
  type UpgradeReportLogger,
  type UpgradeReportNotifier,
} from './upgrade-report-delivery.js';
import { accessCellParam, accessValueParam, rawValueText, type AccessSentenceParam } from './access-adjustment-cell-words.js';
import {
  enUpgradeReportTopicMessages as EN,
  type UpgradeReportTopicMessageId,
} from './translations/upgrade-report-topics.js';

/** The notification topic the report is raised on. */
export const ACCESS_UPGRADE_TOPIC = 'security.access_upgrade';

/** The organization-authored sharing rule object (plugin-sharing). */
export const SHARING_RULE_OBJECT = 'sys_sharing_rule';

/** The ledger types this report reads; `capability` is never switched. */
export const ACCESS_LEDGER_TYPES = ['position', 'permission', 'sharing_rule'] as const;
export type AccessLedgerType = (typeof ACCESS_LEDGER_TYPES)[number];

/** The service name plugin-sharing registers its rule service under. */
export const SHARING_RULES_SERVICE = 'sharingRules';

/** The service name the marketplace door registers its install record under (`marketplace-install-local-plugin.ts`). */
export const ACCESS_UPGRADE_RECORD_SERVICE = 'marketplace.accessUpgradeRecord';

const SCAN_PAGE_SIZE = 500;
const LOGGED_LIMIT = 50;
const SYSTEM_CTX = { isSystem: true } as const;

/** The engine surface the report reads through — ObjectQL satisfies it as it stands. */
export interface AccessUpgradeReportEngine {
  getObject(name: string): unknown;
  find(object: string, options: Record<string, unknown>): Promise<unknown>;
  /** The engine registry the access adjustments and the installed apps are read from; absent ⇒ they are not judged. */
  registry?: unknown;
}

/** A declared sharing rule, as plugin-sharing's `listDeclaredRules` answers it. */
export interface DeclaredRuleLike {
  name: string;
  object?: string;
  packageId?: string;
}

/** The read plugin-sharing's rule service offers this report. */
export interface DeclaredSharingRuleReader {
  /** `null`: the service reads no declarations — no answer about any name. */
  listDeclaredRules(): Promise<readonly DeclaredRuleLike[] | null>;
}

/** The marketplace door's install record, read-only: what each app's last install recorded (S32). */
export interface AccessUpgradeRecordReader {
  /** The sets the app's last install added to a position the customer adjusted; `undefined`: the door never installed it. */
  vendorAddedSets(packageId: string): ReadonlyArray<{ position: string; set: string }> | undefined;
  /** The adjusted cells the app's last upgrade left as they were; absent from an older door. */
  unchangedAdjustments?(packageId: string): readonly UnchangedAdjustmentCell[] | undefined;
}

export interface AccessUpgradeReportDeps {
  catalog: SecurityCatalogReader;
  /** plugin-sharing's rule service; absent when the composition has none. */
  sharingRules?: DeclaredSharingRuleReader;
  /** The marketplace door's install record; absent when the composition has no door (every app is loaded from code). */
  upgradeRecord?: AccessUpgradeRecordReader;
  /** `false`: leave the access adjustments (item 6) unread. The marketplace door's pre-write check does, until its door describes them. */
  accessAdjustments?: boolean;
  /** `false`: leave item 7 unread. The marketplace door's pre-write check does: the ruling refuses no upgrade for it. */
  agentCeiling?: boolean;
}

/** Item 7: a package-shipped set above the agent ceiling that AI service accounts hold (`access-upgrade-agent-ceiling.ts`). */
export type { AgentCeilingClamp };

/** A ledger row whose name the registry does not resolve. */
export interface LedgerOrphan {
  type: AccessLedgerType;
  name: string;
  packageId: string | null;
  /** `true`: the customer switched it off. `false`: a dead row with no effect. */
  switchedOff: boolean;
}

/** A name the orphan's package now ships with no ledger row. */
export interface ReEnablementCandidate {
  name: string;
  /** Permission sets only: the positions whose definition binds the candidate. */
  positions: string[];
}

/** A switched-off orphan whose package ships unswitched names of its type. */
export interface SuspectedReEnablement {
  type: AccessLedgerType;
  /** The switched-off name the registry no longer resolves. */
  name: string;
  packageId: string;
  candidates: ReEnablementCandidate[];
}

/** A declared sharing rule whose name an organization's row holds. */
export interface SharingRuleCollision {
  rule: string;
  packageId: string | null;
  rowId: string;
  organizationId: string | null;
}

export interface MissingReference {
  kind: 'object' | 'field' | 'capability';
  /** The object, `object.field`, or capability name. */
  name: string;
}

/** A customer item naming something the registry lacks. */
export interface BrokenCustomerReference {
  type: 'permission' | 'sharing_rule';
  /** The permission set's name, or the sharing rule row's name. */
  name: string;
  /** Sharing rule rows only: the row's id and organization. */
  rowId?: string;
  organizationId?: string | null;
  missing: MissingReference[];
}

/** A package-shipped field deny an environment-authored set granting the object lacks. */
export interface UncoveredFieldDeny {
  /** The package-shipped set that denies. */
  managedSet: string;
  packageId: string;
  /** The environment-authored set that lacks the deny. */
  customerSet: string;
  object: string;
  /** `object.field` keys, each with the access the managed set withholds. */
  fields: Array<{ field: string; denies: 'read' | 'edit' }>;
}

export type AccessUpgradeReportStop = 'scan-unreadable' | 'catalog-unreadable' | 'sharing-unreadable' | 'adjustments-unreadable';

/**
 * Does this entry's own `allowEdit` bit grant edit? The bit, AND the spec
 * fold's edit cell — an object permission that edits a record also reads it,
 * so an entry stored with `allowEdit: true` and no read grants no edit. The
 * raw bit stays a conjunct on purpose: this report judges the entry's
 * declared edit grant, and does not widen it to the super-user bits, whose
 * meeting with a package's field denies is not this report's question.
 */
function grantsEditBit(entry: Record<string, unknown>): boolean {
  return entry.allowEdit === true && objectPermissionGrants(entry as EffectiveObjectPermission, 'allowEdit');
}

/**
 * Item 6: authored labels of what the adjustment lines name, by kind, then
 * name: a permission set (`permission_extension`), a position
 * (`position_extension`) and an object (`object_extension`) by API name, the
 * adjusted item and [#42617] the set an app adds and the position a rename
 * leads to; [#42617] a field (`field`) by `object.field`, the field a rename
 * leads to; and [#42617] what a cell names: the object or field of a
 * permission-set cell, the set of a position cell.
 */
export type AccessAdjustmentLabels = Partial<Record<AccessAdjustmentFinding['type'] | 'field', Record<string, string>>>;

/** Item 6: an object whose stored extension row the registry refused, and whose default visibility the row sets is in force. */
export interface KeptDefaultVisibility {
  object: string;
  /** The app's paired `.custom` package that holds the row. */
  packageId: string;
  /** The customer's value, served. */
  sharingModel: string;
}

export interface AccessUpgradeReport {
  orphans: LedgerOrphan[];
  reEnablements: SuspectedReEnablement[];
  collisions: SharingRuleCollision[];
  brokenReferences: BrokenCustomerReference[];
  uncoveredDenies: UncoveredFieldDeny[];
  /** The access adjustments, classified, the fail-open classes first (item 6). */
  adjustments: AccessAdjustmentFinding[];
  /**
   * Item 6: the findings of `adjustments` the notification tells, in their
   * order, when they are not all of them: the ones an administrator still has
   * to hear about (`isOwedAccessAdjustment`, `@objectstack/core`). Absent when
   * every one is told. The log reads `adjustments`.
   */
  owedAdjustments?: AccessAdjustmentFinding[];
  /** Item 6: the apps loaded from code with an adjusted position, for which only the plan lists S32. */
  planOnlyVendorAddedSets?: string[];
  /**
   * Item 6: the adjusted objects whose pair row the registry refused for
   * another key (ADR-0168 D4.7): the customer's default visibility stays in
   * force while the row's fields and arrangement are not served. The value
   * itself is a finding of `adjustments` as any other. Absent when none.
   */
  keptDefaultVisibility?: KeptDefaultVisibility[];
  /**
   * Item 6: the authored label of each permission set, position, object and
   * field the adjustment lines name ({@link AccessAdjustmentLabels}) — the
   * notice names them by label, each by the messaging service's typed label
   * param with this as the authored label it resolves over (#42617). It
   * changes no finding and is not in the digest; absent where nothing was read.
   */
  adjustmentLabels?: AccessAdjustmentLabels;
  /** Package-shipped sets above the agent ceiling that AI service accounts hold (item 7). */
  agentCeilingClamps: AgentCeilingClamp[];
  /** What this composition does not provide; the parts that need it were not judged. */
  absent: string[];
  stopped?: AccessUpgradeReportStop;
  stoppedReading?: string;
  stoppedError?: string;
}

class ReportStop extends Error {
  constructor(readonly stop: AccessUpgradeReportStop, readonly reading: string, readonly reason: unknown) {
    super(stop);
  }
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function nameOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = value.trim();
  return name === '' ? undefined : name;
}

function organizationOf(row: Record<string, unknown>): string | null {
  const value = row.organization_id ?? row.organizationId;
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const byName = <T extends { name: string }>(a: T, b: T): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

async function scanAll(
  engine: AccessUpgradeReportEngine,
  object: string,
  fields: string[],
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += SCAN_PAGE_SIZE) {
    let page: unknown;
    try {
      page = await engine.find(object, {
        where: {},
        fields,
        orderBy: [{ field: 'id', order: 'asc' }],
        limit: SCAN_PAGE_SIZE,
        offset,
        context: SYSTEM_CTX,
      });
    } catch (e) {
      throw new ReportStop('scan-unreadable', object, e);
    }
    const rows = Array.isArray(page) ? (page as Record<string, unknown>[]) : [];
    for (const row of rows) if (isRecord(row)) out.push(row);
    if (rows.length < SCAN_PAGE_SIZE) break;
  }
  return out;
}

async function listCatalog(catalog: SecurityCatalogReader, type: 'position' | 'permission'): Promise<SecurityCatalogEntry[]> {
  let entries: unknown;
  try {
    entries = await catalog.list(type);
  } catch (e) {
    throw new ReportStop('catalog-unreadable', 'the security catalog', e);
  }
  if (!Array.isArray(entries)) {
    throw new ReportStop('catalog-unreadable', 'the security catalog', new Error(`the ${type} list answered no list`));
  }
  return entries as SecurityCatalogEntry[];
}

/** The object's field names, or `undefined` when the registry holds no such object. */
function fieldsOf(engine: AccessUpgradeReportEngine, object: string): Set<string> | undefined {
  const schema = engine.getObject(object) as { fields?: unknown } | undefined | null;
  if (!schema) return undefined;
  return new Set(isRecord(schema.fields) ? Object.keys(schema.fields) : []);
}

/** The field names a sharing rule's criteria (a FilterCondition) reads, first path segment only. */
export function criteriaFields(criteria: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(criteria)) {
    for (const item of criteria) criteriaFields(item, out);
    return out;
  }
  if (!isRecord(criteria)) return out;
  for (const [key, value] of Object.entries(criteria)) {
    if (key.startsWith('$')) criteriaFields(value, out);
    else if (key !== '') out.add(key.split('.')[0]);
  }
  return out;
}

function parseCriteria(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** The `object.field` keys a permission set's `fields` block holds, split; `undefined` for a malformed key. */
function splitFieldKey(key: string): { object: string; field: string } | undefined {
  const dot = key.indexOf('.');
  if (dot <= 0 || dot === key.length - 1) return undefined;
  return { object: key.slice(0, dot), field: key.slice(dot + 1) };
}

/**
 * Read the customer's access state and the registry, and return what an
 * upgrade left behind. Logs nothing; {@link reportAccessUpgrade} is the boot
 * entry. A read that did not happen is returned in `stopped`, never thrown.
 */
export async function collectAccessUpgradeFindings(
  engine: AccessUpgradeReportEngine,
  deps: AccessUpgradeReportDeps,
): Promise<AccessUpgradeReport> {
  const report: AccessUpgradeReport = {
    orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [], adjustments: [],
    agentCeilingClamps: [], absent: [],
  };
  const has = (object: string): boolean => {
    const present = !!engine?.getObject?.(object);
    if (!present) report.absent.push(object);
    return present;
  };

  try {
    const ledgerRows = has(METADATA_ACTIVATION_TABLE)
      ? await scanAll(engine, METADATA_ACTIVATION_TABLE, ['id', 'metadata_type', 'name', 'package_id', 'active'])
      : [];
    const ruleRows = has(SHARING_RULE_OBJECT)
      ? await scanAll(engine, SHARING_RULE_OBJECT, ['id', 'name', 'organization_id', 'object_name', 'criteria_json'])
      : [];

    let declaredRules: readonly DeclaredRuleLike[] | null = null;
    if (deps.sharingRules) {
      try {
        declaredRules = await deps.sharingRules.listDeclaredRules();
      } catch (e) {
        throw new ReportStop('sharing-unreadable', 'the declared sharing rules', e);
      }
    }
    if (declaredRules === null) report.absent.push(SHARING_RULES_SERVICE);

    const permissions = await listCatalog(deps.catalog, 'permission');
    const positions = await listCatalog(deps.catalog, 'position');

    // ── What the registry holds now, per ledger type: name → shipping package.
    const held: Record<AccessLedgerType, Map<string, string | null>> = {
      position: new Map(positions.map((e) => [e.name, e.packageId ?? null])),
      permission: new Map(permissions.map((e) => [e.name, e.packageId ?? null])),
      sharing_rule: new Map((declaredRules ?? []).map((r) => [r.name, nameOf(r.packageId) ?? null])),
    };
    const judged = (type: AccessLedgerType): boolean => type !== 'sharing_rule' || declaredRules !== null;

    // ── 1. Orphans, and 2. suspected re-enablements.
    const ledgerNames: Record<AccessLedgerType, Set<string>> = {
      position: new Set(), permission: new Set(), sharing_rule: new Set(),
    };
    const ledger: Array<{ type: AccessLedgerType; name: string; packageId: string | null; switchedOff: boolean }> = [];
    for (const row of ledgerRows) {
      const type = row.metadata_type as AccessLedgerType;
      const name = nameOf(row.name);
      if (!(ACCESS_LEDGER_TYPES as readonly string[]).includes(type) || name === undefined) continue;
      ledgerNames[type].add(name);
      ledger.push({
        type, name, packageId: nameOf(row.package_id) ?? null, switchedOff: row.active === false || row.active === 0,
      });
    }
    // [#41796, ADR-0168 D3.2] The sets each position grants — its definition's
    // as its app pair's `position_extension` adjusts them — read once.
    const grantedByPosition = new Map<string, string[]>();
    for (const p of positions) {
      try {
        grantedByPosition.set(p.name, (await positionGrantedSets(deps.catalog, p)).sets.map((set) => set.name));
      } catch (e) {
        throw new ReportStop('catalog-unreadable', 'the security catalog', e);
      }
    }
    const bindingPositions = (set: string): string[] =>
      positions
        .filter((p) => grantedByPosition.get(p.name)?.includes(set) === true)
        .map((p) => p.name)
        .sort();
    for (const row of ledger) {
      if (!judged(row.type) || held[row.type].has(row.name)) continue;
      report.orphans.push({ ...row });
      if (!row.switchedOff || row.packageId === null) continue;
      const candidates: ReEnablementCandidate[] = [];
      for (const [name, packageId] of held[row.type]) {
        if (packageId !== row.packageId || ledgerNames[row.type].has(name)) continue;
        candidates.push({ name, positions: row.type === 'permission' ? bindingPositions(name) : [] });
      }
      if (candidates.length === 0) continue;
      report.reEnablements.push({ type: row.type, name: row.name, packageId: row.packageId, candidates: candidates.sort(byName) });
    }

    // ── 3. Sharing-rule collisions, per organization.
    if (declaredRules !== null) {
      for (const row of ruleRows) {
        const name = nameOf(row.name);
        if (name === undefined || !held.sharing_rule.has(name)) continue;
        report.collisions.push({
          rule: name, packageId: held.sharing_rule.get(name) ?? null, rowId: String(row.id), organizationId: organizationOf(row),
        });
      }
    }

    // ── 4. Broken references inside the customer's items.
    const customerSets = permissions.filter((e) => isTenantAuthored(e.definition));
    const managedSets = permissions.filter((e) => !isTenantAuthored(e.definition) && e.packageId !== undefined);
    let knownCapabilities: Set<string> | undefined;
    const capabilityKnown = async (name: string): Promise<boolean> => {
      if (!knownCapabilities) {
        knownCapabilities = new Set<string>();
        for (const set of managedSets) {
          const bits = set.definition?.systemPermissions;
          if (Array.isArray(bits)) for (const bit of bits) if (typeof bit === 'string') knownCapabilities.add(bit);
        }
      }
      if (knownCapabilities.has(name)) return true;
      try {
        return (await deps.catalog.resolve('capability', name)) !== undefined;
      } catch (e) {
        throw new ReportStop('catalog-unreadable', 'the security catalog', e);
      }
    };
    for (const set of customerSets) {
      const missing: MissingReference[] = [];
      const missingObjects = new Set<string>();
      const objects = isRecord(set.definition?.objects) ? set.definition.objects : {};
      for (const object of Object.keys(objects)) {
        if (object === '*' || fieldsOf(engine, object)) continue;
        missingObjects.add(object);
        missing.push({ kind: 'object', name: object });
      }
      const fields = isRecord(set.definition?.fields) ? set.definition.fields : {};
      for (const key of Object.keys(fields)) {
        const split = splitFieldKey(key);
        if (!split || missingObjects.has(split.object)) continue;
        const known = fieldsOf(engine, split.object);
        if (!known) {
          missingObjects.add(split.object);
          missing.push({ kind: 'object', name: split.object });
        } else if (!known.has(split.field)) {
          missing.push({ kind: 'field', name: key });
        }
      }
      const bits = Array.isArray(set.definition?.systemPermissions) ? set.definition.systemPermissions : [];
      for (const bit of new Set(bits as unknown[])) {
        const name = nameOf(bit);
        if (name !== undefined && !(await capabilityKnown(name))) missing.push({ kind: 'capability', name });
      }
      if (missing.length > 0) report.brokenReferences.push({ type: 'permission', name: set.name, missing });
    }
    for (const row of ruleRows) {
      const name = nameOf(row.name);
      const object = nameOf(row.object_name);
      if (name === undefined || object === undefined) continue;
      const known = fieldsOf(engine, object);
      const missing: MissingReference[] = [];
      if (!known) missing.push({ kind: 'object', name: object });
      else {
        for (const field of [...criteriaFields(parseCriteria(row.criteria_json))].sort()) {
          if (!known.has(field)) missing.push({ kind: 'field', name: `${object}.${field}` });
        }
      }
      if (missing.length > 0) {
        report.brokenReferences.push({ type: 'sharing_rule', name, rowId: String(row.id), organizationId: organizationOf(row), missing });
      }
    }

    // ── 5. Package-shipped field denies a customer set granting the object lacks.
    for (const managed of managedSets) {
      const mFields = isRecord(managed.definition?.fields) ? managed.definition.fields : {};
      const mObjects = isRecord(managed.definition?.objects) ? managed.definition.objects : {};
      const denies = new Map<string, Array<{ field: string; denies: 'read' | 'edit' }>>();
      for (const [key, value] of Object.entries(mFields)) {
        const split = splitFieldKey(key);
        if (!split || !isRecord(value)) continue;
        const grantsEdit = isRecord(mObjects[split.object]) && grantsEditBit(mObjects[split.object] as Record<string, unknown>);
        const deny = value.readable === false ? 'read' : grantsEdit && value.editable !== true ? 'edit' : undefined;
        if (!deny) continue;
        const list = denies.get(split.object) ?? [];
        list.push({ field: key, denies: deny });
        denies.set(split.object, list);
      }
      for (const customer of customerSets) {
        const cObjects = isRecord(customer.definition?.objects) ? customer.definition.objects : {};
        const cFields = isRecord(customer.definition?.fields) ? customer.definition.fields : {};
        for (const [object, list] of denies) {
          const grant = cObjects[object];
          if (!isRecord(grant)) continue;
          const lacking = list.filter((d) => {
            if (cFields[d.field] !== undefined) return false;
            return d.denies === 'read' ? grant.allowRead === true : grantsEditBit(grant);
          });
          if (lacking.length === 0) continue;
          report.uncoveredDenies.push({
            managedSet: managed.name, packageId: managed.packageId as string, customerSet: customer.name, object, fields: lacking,
          });
        }
      }
    }

    // ── 6. Access adjustments, against the app as this boot installed it.
    if (deps.accessAdjustments !== false) {
      const setLabels = new Map(permissions.map((e) => [e.name, e.definition?.label]));
      report.adjustments = readBootAdjustments(engine, report, deps.upgradeRecord, (set) => setLabels.get(set));
    }

    // ── 7. Package-shipped sets above the agent ceiling an AI service account holds.
    // Only a set above the ceiling needs its holders read, so only then is an absent `sys_user` named.
    const aboveCeiling = managedSets.filter((set) => agentCeilingBreaches(set.definition).length > 0);
    if (deps.agentCeiling !== false && aboveCeiling.length > 0 && has(AGENT_HOLDER_OBJECT)) {
      try {
        report.agentCeilingClamps = await readAgentCeilingClamps(engine, deps.catalog, aboveCeiling);
      } catch (e) {
        if (e instanceof AgentCeilingHolderReadError) throw new ReportStop('scan-unreadable', e.reading, e.reason);
        throw e;
      }
    }
  } catch (e) {
    if (!(e instanceof ReportStop)) throw e;
    return {
      orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [], adjustments: [],
      agentCeilingClamps: [], absent: report.absent,
      stopped: e.stop, stoppedReading: e.reading, stoppedError: errorText(e.reason),
    };
  }

  const typeThenName = <T extends { name: string; type?: string }>(a: T, b: T): number =>
    (a.type ?? '') < (b.type ?? '') ? -1 : (a.type ?? '') > (b.type ?? '') ? 1 : byName(a, b);
  report.orphans.sort(typeThenName);
  report.reEnablements.sort(typeThenName);
  report.collisions.sort((a, b) => (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : a.rowId < b.rowId ? -1 : 1));
  report.brokenReferences.sort(typeThenName);
  return report;
}

/**
 * Item 6: the pairs' adjustment rows, each judged against the body the
 * registry installed for its app (the side the plan judged as incoming). A
 * registry that cannot be read stops the report: an unread row is never "no
 * adjustment". Then S32, from the door's record, for each position the
 * customer still adjusts; an app the door never installed is named in
 * `planOnlyVendorAddedSets` instead. Last, which of them the notification
 * tells (`owedAdjustments`).
 */
function readBootAdjustments(
  engine: AccessUpgradeReportEngine,
  report: AccessUpgradeReport,
  record: AccessUpgradeRecordReader | undefined,
  setLabelOf: (set: string) => unknown,
): AccessAdjustmentFinding[] {
  const registry = engine.registry as AccessAdjustmentRegistry | undefined;
  if (typeof registry?.listItems !== 'function') {
    report.absent.push('registry');
    return [];
  }
  try {
    // A pair whose app is not registered at all has no upgrade to report: nothing ships its targets.
    const manifestOf = (base: string) => registry.getPackage?.(base)?.manifest;
    const rows = readAccessAdjustmentRows(registry).filter((row) => manifestOf(row.base) !== undefined);
    const findings = classifyAccessAdjustments(rows, {
      current: (base) => appAccessSideOf(manifestOf(base), fieldsBesideApp(registry, base)),
      ownedByPair: objectsOwnedByPair(registry),
    });
    const installedVersion = (base: string): unknown => (manifestOf(base) as { version?: unknown } | undefined)?.version;
    const kept = findings.flatMap((f) => keptDefaultVisibilityOf(registry, rows, f));
    if (kept.length > 0) report.keptDefaultVisibility = kept;
    const labels = adjustmentLabelsOf(findings, (base) => manifestOf(base), engine, setLabelOf);
    if (labels !== undefined) report.adjustmentLabels = labels;
    const adjusted = rows.filter((row) => row.type === 'position_extension');
    const planOnly: string[] = [];
    for (const base of [...new Set(adjusted.map((row) => row.base))].sort()) {
      const recorded = record?.vendorAddedSets(base);
      if (recorded === undefined) {
        planOnly.push(base);
        continue;
      }
      for (const { position, set } of recorded) {
        if (!adjusted.some((row) => row.base === base && row.name === position)) continue;
        findings.push({ class: 'vendor_added_set', type: 'position_extension', name: position, package: base, set, requiresAcknowledgement: false });
      }
    }
    if (planOnly.length > 0) report.planOnlyVendorAddedSets = planOnly;
    // What an upgrade left owed is read from what each row recorded at its
    // write (`basedOn`) and from the door's record. Every row kind keeps its
    // `basedOn` on its registered contribution, the object extension's included
    // (`objectExtensionContribution`).
    const standing = readAccessAdjustmentStanding(findings, rows, (base) => record?.unchangedAdjustments?.(base));
    const owed = findings.filter((f, i) => isOwedAccessAdjustment(standing[i]!, installedVersion(f.package)));
    if (owed.length < findings.length) report.owedAdjustments = owed;
    return findings;
  } catch (e) {
    throw new ReportStop('adjustments-unreadable', 'the access adjustments in the registry', e);
  }
}

/** The finding classes whose value is in force: the customer's own answer is the one served. */
const IN_FORCE_CLASSES: ReadonlySet<AccessAdjustmentFinding['class']> = new Set(['in_force_wider_than_app', 'in_force_narrower_than_app', 'equal_to_app']);

/**
 * Item 6: the finding's object, when its value is in force and the registry
 * holds only the access key of the row (`_accessKeyOnly`, `serveStoredAccessKey`
 * of `@objectstack/metadata-protocol`): the rest of the stored row was refused.
 * Read from the findings, in their order: whether a value is in force is the
 * classification's verdict, and an object the app no longer ships, or one that
 * takes no adjustment, keeps nothing.
 */
function keptDefaultVisibilityOf(
  registry: Pick<AccessAdjustmentRegistry, 'getObjectContributors'>,
  rows: readonly AccessAdjustmentRow[],
  finding: AccessAdjustmentFinding,
): KeptDefaultVisibility[] {
  if (finding.type !== 'object_extension' || !IN_FORCE_CLASSES.has(finding.class)) return [];
  const row = rows.find((r) => r.type === finding.type && r.name === finding.name && r.base === finding.package);
  if (typeof row?.body?.sharingModel !== 'string') return [];
  const held = registry.getObjectContributors?.(row.name)?.find((c) => c.ownership === 'extend' && c.packageId === row.pair)?.definition;
  if (!isRecord(held) || held._accessKeyOnly !== true) return [];
  return [{ object: row.name, packageId: row.pair, sharingModel: row.body.sharingModel }];
}

/** An object's served label; a read that throws names it by API name, never stops the report. */
function objectLabelOf(engine: AccessUpgradeReportEngine, name: string): unknown {
  try {
    return (engine.getObject(name) as { label?: unknown } | null | undefined)?.label;
  } catch {
    return undefined;
  }
}

/** [#42617] A field's served label, by `object.field`; a read that throws names it by API name. */
function fieldLabelOf(engine: AccessUpgradeReportEngine, key: string): unknown {
  const split = splitFieldKey(key);
  if (split === undefined) return undefined;
  try {
    const fields = (engine.getObject(split.object) as { fields?: unknown } | null | undefined)?.fields;
    const field = Array.isArray(fields)
      ? fields.find((f) => (f as { name?: unknown } | null)?.name === split.field)
      : fields && typeof fields === 'object' ? (fields as Record<string, unknown>)[split.field] : undefined;
    return (field as { label?: unknown } | null | undefined)?.label;
  } catch {
    return undefined;
  }
}

/** [#42617] A field adjustment's cell (`fields.<object.field>.<bit>`): its `{{renamedTo}}` is a field. */
const isFieldCell = (f: AccessAdjustmentFinding): boolean => f.cell?.startsWith('fields.') === true;

/**
 * Item 6: the authored label of each item an adjustment line names, read
 * where the app declares it — a permission set or position from the installed
 * app's manifest (`permissions[]` / `positions[]`), an object or [#42617] a
 * field from the engine's served definition. Besides the adjusted item: the
 * set an app adds to a position (`{{set}}`) and the position or field a rename
 * leads to (`{{renamedTo}}`). A set the app does not ship, as the
 * supplemental set Setup makes for one position, is named by `setLabelOf`, the
 * catalog's label for it. A name with no label read is left out: the notice
 * then names it by its API name, as before.
 */
export function adjustmentLabelsOf(
  findings: readonly AccessAdjustmentFinding[],
  manifestOf: (base: string) => unknown,
  engine: AccessUpgradeReportEngine,
  setLabelOf: (set: string) => unknown = () => undefined,
): AccessAdjustmentLabels | undefined {
  const out: AccessAdjustmentLabels = {};
  const labelIn = (list: unknown, name: string): unknown =>
    Array.isArray(list) ? (list.find((item) => (item as { name?: unknown } | null)?.name === name) as { label?: unknown } | undefined)?.label : undefined;
  const put = (kind: keyof AccessAdjustmentLabels, name: string, label: unknown): void => {
    if (typeof label !== 'string' || label === '') return;
    (out[kind] ??= {})[name] = label;
  };
  for (const f of findings) {
    const manifest = manifestOf(f.package) as { permissions?: unknown; positions?: unknown } | undefined;
    if (out[f.type]?.[f.name] === undefined) {
      put(f.type, f.name, f.type === 'permission_extension' ? labelIn(manifest?.permissions, f.name)
        : f.type === 'position_extension' ? labelIn(manifest?.positions, f.name)
          : objectLabelOf(engine, f.name));
    }
    // [#42617] What the cell names: an object's or a field's label, a position's set.
    const [head, ...rest] = (f.cell ?? '').split('.');
    if ((head === 'objects' && rest.length === 2) || (head === 'fields' && rest.length === 3)) {
      if (out.object_extension?.[rest[0]!] === undefined) put('object_extension', rest[0]!, objectLabelOf(engine, rest[0]!));
      const key = `${rest[0]}.${rest[1]}`;
      if (head === 'fields' && out.field?.[key] === undefined) put('field', key, fieldLabelOf(engine, key));
    } else if ((head === 'addSets' || head === 'removeSets') && rest.length > 0) {
      const set = rest.join('.');
      if (out.permission_extension?.[set] === undefined) put('permission_extension', set, labelIn(manifest?.permissions, set) ?? setLabelOf(set));
    }
    // [#42617] The set the app adds, and the position or field a rename leads to.
    if (f.set !== undefined && out.permission_extension?.[f.set] === undefined) {
      put('permission_extension', f.set, labelIn(manifest?.permissions, f.set));
    }
    if (f.renamedTo !== undefined) {
      if (isFieldCell(f)) {
        if (out.field?.[f.renamedTo] === undefined) put('field', f.renamedTo, fieldLabelOf(engine, f.renamedTo));
      } else if (f.type === 'position_extension' && out.position_extension?.[f.renamedTo] === undefined) {
        put('position_extension', f.renamedTo, labelIn(manifest?.positions, f.renamedTo));
      }
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Does the report carry anything an administrator must hear? */
export function hasAccessUpgradeFindings(report: AccessUpgradeReport): boolean {
  return report.orphans.length + report.reEnablements.length + report.collisions.length
    + report.brokenReferences.length + report.uncoveredDenies.length + report.adjustments.length
    + report.agentCeilingClamps.length > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// The boot report: the log, and the administrator-visible notification.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What of the report the notification tells: every finding, less the access
 * adjustments nothing is owed on, and an object kept in force only by one of
 * those. The lines, the title, the payload and its digest are all read from it.
 */
export function toldAccessUpgradeReport(report: AccessUpgradeReport): AccessUpgradeReport {
  const { owedAdjustments, keptDefaultVisibility, ...rest } = report;
  if (owedAdjustments === undefined) return report;
  const kept = keptDefaultVisibility?.filter((k) => owedAdjustments.some((f) => f.type === 'object_extension' && f.name === k.object));
  return { ...rest, adjustments: owedAdjustments, ...(kept !== undefined && kept.length > 0 ? { keptDefaultVisibility: kept } : {}) };
}

/** The kernel logger, as this module uses it. */
export type AccessUpgradeReportLogger = UpgradeReportLogger;

/** The notification ingress, as this module uses it — service-messaging's `emit`. */
export type AccessUpgradeNotifier = UpgradeReportNotifier;

export interface AccessUpgradeBootDeps extends AccessUpgradeReportDeps {
  logger?: AccessUpgradeReportLogger;
  /** The `messaging` service; absent when the composition has none. */
  messaging?: AccessUpgradeNotifier;
  /** `true` under `group` / `isolated`: the operator alone is told (see `upgrade-report-delivery.ts`). */
  walled: boolean;
}

function listed<T>(items: readonly T[]): { items: T[]; more?: number } {
  return items.length > LOGGED_LIMIT
    ? { items: items.slice(0, LOGGED_LIMIT), more: items.length - LOGGED_LIMIT }
    : { items: [...items] };
}

function logError(logger: AccessUpgradeReportLogger | undefined, message: string, meta: Record<string, unknown>): void {
  if (logger?.error) logger.error(message, undefined, meta);
  else logger?.warn(message, meta);
}

const ACTIVATION_DOOR = 'POST /api/v1/security/_activation/<type>/<name> with { "enabled": false }';

/** The finding set as stable data: what the digest, the notification and the log carry. */
export function accessUpgradeSummary(report: AccessUpgradeReport): Record<string, unknown> {
  return {
    orphans: report.orphans.map((o) => ({ type: o.type, name: o.name, packageId: o.packageId, switchedOff: o.switchedOff })),
    reEnablements: report.reEnablements.map((r) => ({
      type: r.type, name: r.name, packageId: r.packageId, candidates: r.candidates,
    })),
    collisions: report.collisions,
    brokenReferences: report.brokenReferences,
    uncoveredDenies: report.uncoveredDenies,
    adjustments: report.adjustments,
    agentCeilingClamps: report.agentCeilingClamps,
    // Only when there is one: the digest of every other finding set stays what it was.
    ...(report.keptDefaultVisibility ? { keptDefaultVisibility: report.keptDefaultVisibility } : {}),
  };
}

/** One notification per distinct finding set: the set's digest. */
export function accessUpgradeDedupKey(report: AccessUpgradeReport): string {
  const digest = createHash('sha256').update(JSON.stringify(accessUpgradeSummary(report))).digest('hex').slice(0, 32);
  return `${ACCESS_UPGRADE_TOPIC}:${digest}`;
}

function logReport(report: AccessUpgradeReport, logger?: AccessUpgradeReportLogger): void {
  if (report.stopped) {
    logger?.warn(
      `[security] the access upgrade report stopped: ${report.stoppedReading} could not be read, and an unread ` +
        'answer is never taken for "resolves nowhere". It reports nothing for this boot and runs again on the next.',
      { stop: report.stopped, error: report.stoppedError },
    );
    return;
  }
  if (report.reEnablements.length > 0) {
    logError(
      logger,
      `[security] ${report.reEnablements.length} access item(s) the customer switched off are no longer shipped under ` +
        'that name, while the same package ships name(s) of the same type no switch covers — a rename that makes the ' +
        "item active again (ADR-0126 §6: no upgrade un-makes a customer's choice). Suspected: nothing records which " +
        'name replaced which. Nothing was changed. Fix: review each candidate, and switch it off if it is the renamed ' +
        `item (${ACTIVATION_DOOR}).`,
      { count: report.reEnablements.length, reEnablements: listed(report.reEnablements) },
    );
  }
  const orphans = report.orphans.filter((o) => !report.reEnablements.some((r) => r.type === o.type && r.name === o.name));
  if (orphans.length > 0) {
    logError(
      logger,
      `[security] ${orphans.length} activation ledger row(s) name an access item the registry does not resolve at ` +
        'this boot, so the switch covers nothing. Nothing was changed. Fix: if the item was renamed, switch the new ' +
        'name as the old one was; reinstalling the package that shipped it clears the line at the next boot.',
      { count: orphans.length, orphans: listed(orphans) },
    );
  }
  if (report.collisions.length > 0) {
    logError(
      logger,
      `[security] ${report.collisions.length} sys_sharing_rule row(s) hold the name of a declared sharing rule, so the ` +
        'declared rule is served nowhere in that scope while the row answers as its own rule. Nothing was changed. ' +
        'Fix: rename the stored rule, which makes it a clone of its own, and switch the declared rule off if it must ' +
        'not grant.',
      { count: report.collisions.length, collisions: listed(report.collisions) },
    );
  }
  if (report.brokenReferences.length > 0) {
    logError(
      logger,
      `[security] ${report.brokenReferences.length} permission set(s) or sharing rule(s) authored in this system name ` +
        'an object, field or capability the registry does not hold at this boot, so that part grants nothing. ' +
        'Nothing was changed. Fix: edit the item to name what the upgraded package ships, or remove the name.',
      { count: report.brokenReferences.length, brokenReferences: listed(report.brokenReferences) },
    );
  }
  if (report.uncoveredDenies.length > 0) {
    logError(
      logger,
      `[security] ${report.uncoveredDenies.length} permission set(s) authored in this system grant an object whose ` +
        'field a package-shipped set denies, with no entry for that field, so the field stays visible or editable ' +
        'through them. Read as "grants the same object", not "copied from": a review item. Nothing was changed. Fix: ' +
        'add the field entry to the set if it was cloned from the package-shipped one.',
      { count: report.uncoveredDenies.length, uncoveredDenies: listed(report.uncoveredDenies) },
    );
  }
  if (report.agentCeilingClamps.length > 0) {
    logError(
      logger,
      `[security] ${report.agentCeilingClamps.length} package-shipped permission set(s) carry what an AI service ` +
        'account never receives (View All, Modify All, View All Fields, the destructive class, a system permission ' +
        'or an admin scope) while AI service accounts hold them, so those accounts get less than the set says. ' +
        'The upgrade was not refused and the ceiling is held when the accounts are evaluated. Fix: to let an account ' +
        "read every record of an object, set that object's readScope to 'org' for the set in Setup and leave View All off.",
      { count: report.agentCeilingClamps.length, agentCeilingClamps: listed(report.agentCeilingClamps) },
    );
  }
  const failOpen = report.adjustments.filter((f) => f.requiresAcknowledgement || f.class === 'unreadable');
  if (failOpen.length > 0) {
    logError(
      logger,
      `[security] ${failOpen.length} access adjustment cell(s) of an app's paired .custom package need review: a ` +
        'tightening a rename left behind, a customer value wider than the app\'s, or a row that cannot be read (its ' +
        'target grants nothing). The customer\'s value stays in force and nothing was changed. Fix: review each in ' +
        'Setup — adopt the app\'s value, keep yours, or set it again.',
      { count: failOpen.length, adjustments: listed(failOpen) },
    );
  }
  if (report.keptDefaultVisibility) {
    logError(
      logger,
      `[security] ${report.keptDefaultVisibility.length} object(s) keep the default visibility the customer set while the ` +
        'rest of their stored extension row was refused at this boot, so its fields and arrangement are not served: ' +
        `${listed(report.keptDefaultVisibility).items.map((k) => `${k.object} (${k.sharingModel}, ${k.packageId})`).join(', ')}. ` +
        'Access is as the customer set it. Fix: correct the row in Studio; the [metadata_extension_not_registered] line names why.',
      { count: report.keptDefaultVisibility.length, keptDefaultVisibility: listed(report.keptDefaultVisibility) },
    );
  }
  const informational = report.adjustments.filter((f) => !failOpen.includes(f));
  if (informational.length > 0) {
    logger?.info?.(`[security] ${informational.length} access adjustment cell(s) need no action; Setup lists them for cleanup.`,
      { count: informational.length, adjustments: listed(informational) });
  }
  if (report.planOnlyVendorAddedSets) {
    logger?.info?.(
      `[security] access upgrade report: ${report.planOnlyVendorAddedSets.join(', ')} is loaded from code, not installed ` +
        'through the marketplace door, so a permission set its upgrade adds to a position adjusted here is listed only by ' +
        'the upgrade plan (os package install --dry-run), never at boot.',
      { packages: report.planOnlyVendorAddedSets },
    );
  }
  if (!hasAccessUpgradeFindings(report)) {
    logger?.info?.(
      '[security] access upgrade report: every activation ledger row, sharing rule row and permission set authored ' +
        'in this system matches the registry at this boot',
      { absent: report.absent },
    );
  }
}

/** What the boot report did with its findings: `clean` or `stopped`, else the delivery's own answer. */
export interface AccessUpgradeDelivery extends Omit<UpgradeReportDelivery, 'outcome' | 'findingSet'> {
  outcome: 'clean' | 'stopped' | UpgradeReportDelivery['outcome'];
  /** The finding set's digest — the notification's `dedupKey`. */
  findingSet?: string;
}

/** Why only the operator can act on access findings under a wall: the delivery's operator line. */
const ACCESS_OPERATOR_REASON =
  'the activation ledger and the security catalog are shared by every organization — so only the operator can act ' +
  'on them, through the activation and clone doors.';

/**
 * The boot entry: collect, log, and raise the findings to the people who can
 * act on them, through `upgrade-report-delivery.ts`. Never throws for a read
 * or a delivery that did not happen.
 */
export async function reportAccessUpgrade(
  engine: AccessUpgradeReportEngine,
  deps: AccessUpgradeBootDeps,
): Promise<{ report: AccessUpgradeReport; delivery: AccessUpgradeDelivery }> {
  const report = await collectAccessUpgradeFindings(engine, deps);
  logReport(report, deps.logger);
  if (report.stopped) return { report, delivery: { outcome: 'stopped', recipients: [] } };
  const told = toldAccessUpgradeReport(report);
  if (!hasAccessUpgradeFindings(told)) return { report, delivery: { outcome: 'clean', recipients: [] } };

  const counts = {
    reEnablements: told.reEnablements.length,
    orphans: told.orphans.length,
    collisions: told.collisions.length,
    brokenReferences: told.brokenReferences.length,
    uncoveredDenies: told.uncoveredDenies.length,
    agentCeilingClamps: told.agentCeilingClamps.length,
  };
  // The notice lists each finding itself, in the reader's language, and
  // names the Setup page that holds them all; never the server log.
  const notice = accessUpgradeNotice(told);
  const delivery = await deliverUpgradeReport(engine, deps, {
    topic: ACCESS_UPGRADE_TOPIC,
    findingSet: accessUpgradeDedupKey(told),
    subject: 'the access upgrade findings above',
    operatorReason: ACCESS_OPERATOR_REASON,
    payload: {
      title: notice.title,
      body: notice.body,
      counts,
      findings: accessUpgradeSummary(told),
    },
    keyedText: notice.keyedText,
  });
  return { report, delivery };
}

// ─────────────────────────────────────────────────────────────────────────────
// The notice the administrator reads.
// ─────────────────────────────────────────────────────────────────────────────

/** The most findings the notice lists one by one; past it, one line says how many more. */
export const ACCESS_UPGRADE_NOTICE_LISTED_LIMIT = 20;

/**
 * A `{{hole}}` value: a machine name, a catalog word, or [#42617] the label of
 * an object, a permission set, a position or a field (the messaging service's
 * scalar params, `NotificationScalarParam`), resolved per recipient as the
 * metadata routes serve it.
 */
export type AccessNoticeParam =
  | string
  | { key: string; fallback: string }
  | { object: string; fallback: string }
  | { permissionSet: string; fallback: string }
  | { position: string; fallback: string }
  | { object: string; field: string; fallback: string }
  // [#42617] A cell: a catalog sentence with its own params (`access-adjustment-cell-words.ts`).
  | AccessSentenceParam;

/** One listed finding: its sentence, its params, and whether it asks the administrator to act. */
export interface AccessNoticeItem {
  id: UpgradeReportTopicMessageId;
  params: Record<string, AccessNoticeParam>;
  needsAction: boolean;
}

/** The notice: the literal English, and the keys the messaging service renders per recipient. */
export interface AccessUpgradeNotice {
  title: string;
  body: string;
  keyedText: {
    titleKey: string;
    bodyKey: string;
    params: {
      findings: {
        list: Array<{ key: string; params: Record<string, AccessNoticeParam>; fallback: string }>;
        separator: { key: string; fallback: string };
      };
    };
  };
}

const ACCESS_KIND: Readonly<Record<AccessLedgerType, UpgradeReportTopicMessageId>> = {
  permission: 'securityAccessUpgradeKindPermissionSet',
  position: 'securityAccessUpgradeKindPosition',
  sharing_rule: 'securityAccessUpgradeKindSharingRule',
};

const BROKEN_REFERENCE_ITEM: Readonly<Record<MissingReference['kind'], UpgradeReportTopicMessageId>> = {
  object: 'securityAccessUpgradeItemBrokenObjects',
  field: 'securityAccessUpgradeItemBrokenFields',
  capability: 'securityAccessUpgradeItemBrokenCapabilities',
};

const messageKey = (id: UpgradeReportTopicMessageId): string => `messages.${id}`;
const kindWord = (type: AccessLedgerType): AccessNoticeParam => ({ key: messageKey(ACCESS_KIND[type]), fallback: EN[ACCESS_KIND[type]] });
const joined = (names: readonly string[]): string => names.join(', ');
/** `object.field` → `field`: the sentence names the object already. */
const fieldPart = (key: string): string => key.slice(key.indexOf('.') + 1);

/** `{{name}}` interpolation over each param's literal text, as the `II18nService` implementations interpolate. */
function fillNotice(template: string, params: Readonly<Record<string, AccessNoticeParam>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (hole, name: string) => {
    const param = params[name];
    if (param === undefined) return hole;
    return typeof param === 'string' ? param : param.fallback;
  });
}

const ADJUSTMENT_KIND: Readonly<Record<AccessAdjustmentFinding['type'], UpgradeReportTopicMessageId>> = {
  object_extension: 'securityAccessUpgradeKindObject',
  position_extension: 'securityAccessUpgradeKindPosition',
  permission_extension: 'securityAccessUpgradeKindPermissionSet',
};


/** A name the messaging service's typed label params take: it refuses any other shape at emit. */
const NAME_SEGMENT = /^[A-Za-z0-9_-]+$/;

/**
 * [#42617] A permission set's or a position's label as the messaging service's
 * typed label param, resolved per recipient as `GET /meta/permission` /
 * `GET /meta/position` serves it over the authored label (else the name). A
 * name the param cannot take is its authored label, as text.
 */
function catalogLabelParam(kind: 'permission_extension' | 'position_extension', name: string, labels: AccessAdjustmentLabels): AccessNoticeParam {
  const fallback = labels[kind]?.[name] ?? name;
  if (!NAME_SEGMENT.test(name)) return fallback;
  return kind === 'permission_extension' ? { permissionSet: name, fallback } : { position: name, fallback };
}

/**
 * `{{name}}` of an adjustment line. With `labels` (the boot notice): the
 * item by the messaging service's typed label param — the object's, and
 * [#42617] the set's or the position's, never a `{ key }` read through the
 * catalog's default-locale fallback — over the authored label, else the API
 * name. Without (the plan's sentence, a developer surface): the API name.
 */
function adjustmentNameParam(f: AccessAdjustmentFinding, labels: AccessAdjustmentLabels | undefined): AccessNoticeParam {
  if (labels === undefined) return f.name;
  if (f.type === 'object_extension') return { object: f.name, fallback: labels.object_extension?.[f.name] ?? f.name };
  return catalogLabelParam(f.type, f.name, labels);
}

/** [#42617] `{{set}}` of an adjustment line: the set the app adds, by its label param in the boot notice. */
function adjustmentSetParam(f: AccessAdjustmentFinding, labels: AccessAdjustmentLabels | undefined): AccessNoticeParam {
  if (f.set === undefined) return '';
  return labels === undefined ? f.set : catalogLabelParam('permission_extension', f.set, labels);
}

/**
 * [#42617] `{{renamedTo}}` of an adjustment line: in the boot notice, the
 * position a renamed position lives on under, or the field a renamed field
 * does (`object.field`), by its label param; anything else as given.
 */
function adjustmentRenamedToParam(f: AccessAdjustmentFinding, labels: AccessAdjustmentLabels | undefined): AccessNoticeParam {
  const to = f.renamedTo;
  if (to === undefined) return '';
  if (labels === undefined) return to;
  if (isFieldCell(f)) {
    const split = splitFieldKey(to);
    if (split === undefined || !NAME_SEGMENT.test(split.object) || !NAME_SEGMENT.test(split.field)) return to;
    return { object: split.object, field: split.field, fallback: labels.field?.[to] ?? to };
  }
  return f.type === 'position_extension' && f.cell === undefined ? catalogLabelParam('position_extension', to, labels) : to;
}

/** One adjustment finding as one listed item (item 6): its sentence, and whether it asks for action. */
function adjustmentNoticeItem(f: AccessAdjustmentFinding, labels?: AccessAdjustmentLabels): AccessNoticeItem {
  const kindId = ADJUSTMENT_KIND[f.type];
  const params: Record<string, AccessNoticeParam> = {
    kind: { key: messageKey(kindId), fallback: EN[kindId] },
    name: adjustmentNameParam(f, labels),
    // [#42617] In the boot notice the cell and the values in the access
    // vocabulary's words, per recipient; the plan's sentence keeps them as stored.
    cell: labels === undefined ? f.cell ?? '' : accessCellParam(f, labels),
    value: labels === undefined ? rawValueText(f.value) : accessValueParam(f, f.value),
    appValue: labels === undefined ? rawValueText(f.appValue) : accessValueParam(f, f.appValue),
    missing: f.missing ?? '',
    renamedTo: adjustmentRenamedToParam(f, labels),
    reason: f.reason ?? '',
    set: adjustmentSetParam(f, labels),
  };
  const notApplied = f.type === 'object_extension' && f.missing === undefined;
  const needsAction = f.requiresAcknowledgement || f.class === 'unreadable';
  const id: UpgradeReportTopicMessageId = f.class === 'vendor_added_set' ? 'securityAccessUpgradeItemAdjustmentVendorAddedSet'
    : f.class === 'unreadable'
    ? (f.type === 'object_extension' ? 'securityAccessUpgradeItemAdjustmentUnreadableObject' : 'securityAccessUpgradeItemAdjustmentUnreadable')
    : f.class === 'in_force_wider_than_app' ? 'securityAccessUpgradeItemAdjustmentWider'
      : f.class === 'in_force_narrower_than_app' ? 'securityAccessUpgradeItemAdjustmentNarrower'
        : f.class === 'equal_to_app' ? 'securityAccessUpgradeItemAdjustmentEqual'
          : notApplied ? 'securityAccessUpgradeItemAdjustmentNotApplied'
            : f.class === 'orphan_harmless' ? 'securityAccessUpgradeItemAdjustmentOrphan'
              : f.renamedTo !== undefined ? 'securityAccessUpgradeItemAdjustmentTighteningLostRenamed' : 'securityAccessUpgradeItemAdjustmentTighteningLost';
  return { id, params, needsAction };
}

/** One adjustment finding as the sentence the notice lists it with, in English (the marketplace door's listing, `access-upgrade-check.ts`). */
export function accessAdjustmentSentence(f: AccessAdjustmentFinding): string {
  const item = adjustmentNoticeItem(f);
  return fillNotice(EN[item.id], item.params);
}

/** Each finding as one listed item, in the order the log reports them; the fail-open adjustments first. */
export function accessNoticeItems(report: AccessUpgradeReport): AccessNoticeItem[] {
  const items: AccessNoticeItem[] = [];
  const adjustments = report.adjustments.map((f) => adjustmentNoticeItem(f, report.adjustmentLabels ?? {}));
  items.push(...adjustments.filter((item) => item.needsAction));
  const add = (id: UpgradeReportTopicMessageId, params: Record<string, AccessNoticeParam>, needsAction = true): void => {
    items.push({ id, params, needsAction });
  };
  for (const r of report.reEnablements) {
    add('securityAccessUpgradeItemReEnablement', {
      kind: kindWord(r.type), name: r.name, package: r.packageId, candidates: joined(r.candidates.map((c) => c.name)),
    });
  }
  // An orphan a re-enablement already names is that item, said once.
  for (const o of report.orphans) {
    if (report.reEnablements.some((r) => r.type === o.type && r.name === o.name)) continue;
    if (o.switchedOff) add('securityAccessUpgradeItemOrphanSwitchedOff', { kind: kindWord(o.type), name: o.name });
    else add('securityAccessUpgradeItemOrphanNoEffect', { kind: kindWord(o.type), name: o.name }, false);
  }
  // One line per rule name: the same collision in several organizations reads the same.
  const collided = new Set<string>();
  for (const c of report.collisions) {
    if (collided.has(c.rule)) continue;
    collided.add(c.rule);
    add('securityAccessUpgradeItemCollision', { name: c.rule });
  }
  for (const b of report.brokenReferences) {
    for (const kind of ['object', 'field', 'capability'] as const) {
      const missing = b.missing.filter((m) => m.kind === kind).map((m) => m.name);
      if (missing.length > 0) add(BROKEN_REFERENCE_ITEM[kind], { kind: kindWord(b.type), name: b.name, missing: joined(missing) });
    }
  }
  for (const u of report.uncoveredDenies) {
    for (const denies of ['read', 'edit'] as const) {
      const fields = u.fields.filter((f) => f.denies === denies).map((f) => fieldPart(f.field));
      if (fields.length === 0) continue;
      add(denies === 'read' ? 'securityAccessUpgradeItemUncoveredReadDeny' : 'securityAccessUpgradeItemUncoveredEditDeny', {
        name: u.customerSet, object: { object: u.object, fallback: u.object }, package: u.packageId,
        managedSet: u.managedSet, fields: joined(fields),
      });
    }
  }
  for (const c of report.agentCeilingClamps) {
    add('securityAccessUpgradeItemAgentCeilingClamp', {
      name: c.set,
      package: c.packageId,
      accounts: joined(c.accounts.map((a) => (a.displayName !== undefined ? `${a.displayName} (${a.id})` : a.id))),
      items: joined(c.items),
    });
  }
  items.push(...adjustments.filter((item) => !item.needsAction));
  return items;
}

/**
 * The notice for `report`: one item per finding, each with the step it
 * suggests; the body that says whether any of them asks for action; and the
 * Setup page that holds the full findings (the notification's own event).
 */
export function accessUpgradeNotice(report: AccessUpgradeReport): AccessUpgradeNotice {
  const all = accessNoticeItems(report);
  const shown = all.slice(0, ACCESS_UPGRADE_NOTICE_LISTED_LIMIT);
  if (all.length > shown.length) {
    shown.push({ id: 'securityAccessUpgradeItemMore', params: { count: String(all.length - shown.length) }, needsAction: false });
  }
  const onlyAdjustments = report.adjustments.length > 0
    && report.orphans.length + report.reEnablements.length + report.collisions.length + report.brokenReferences.length
      + report.uncoveredDenies.length + report.agentCeilingClamps.length === 0;
  const needsAction = all.some((item) => item.needsAction);
  const titleId: UpgradeReportTopicMessageId = 'securityAccessUpgradeNoticeTitle';
  // [#42617] After a real upgrade whose only findings are adjustments, the
  // opening says the adjustments differ from the upgraded app or no longer
  // apply, never that the upgrade renamed, removed or collided with an item.
  const bodyId: UpgradeReportTopicMessageId = onlyAdjustments
    ? (needsAction ? 'securityAccessUpgradeAdjustmentNoticeBody' : 'securityAccessUpgradeAdjustmentNoticeBodyNoAction')
    : (needsAction ? 'securityAccessUpgradeNoticeBody' : 'securityAccessUpgradeNoticeBodyNoAction');
  const list = shown.map((item) => ({ key: messageKey(item.id), params: item.params, fallback: fillNotice(EN[item.id], item.params) }));
  const separator = {
    key: messageKey('securityUpgradeImpactNoticeItemSeparator'),
    fallback: EN.securityUpgradeImpactNoticeItemSeparator,
  };
  return {
    title: EN[titleId],
    body: fillNotice(EN[bodyId], { findings: list.map((item) => item.fallback).join(separator.fallback) }),
    keyedText: {
      titleKey: messageKey(titleId),
      bodyKey: messageKey(bodyId),
      params: { findings: { list, separator } },
    },
  };
}
