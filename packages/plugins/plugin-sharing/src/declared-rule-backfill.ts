// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The declared-rule grant backfill: once per declared-rule version. Its revoke
 * half runs before the server listens; its grant half runs in the background
 * after `kernel:listening`, never on the boot's critical path.
 *
 * ## What it is for
 *
 * A declared sharing rule (ADR-0131 D2) materialises its grants through the
 * per-record write hooks. Rows those hooks never reached are the rows written
 * before the rule existed or before its hooks were bound: the records already
 * in the database when a release that ships the rule, or changes it, first
 * boots. This pass reconciles them, across every organization, page by page
 * (`declared-rule-reconcile.ts`).
 *
 * ## Once per version, not once per boot
 *
 * The version is a hash of what decides the rule's grants: its object,
 * criteria, recipient, access level (normalised), whether it is active and,
 * for a criteria that names a day or a record's id, how that is read
 * ({@link declaredRuleVersion}). It also says when the rule's grants name a
 * business unit. It is recorded in `sys_sharing_rule_backfill`,
 * one row per rule, keyed by the rule's name. A boot whose declaration hashes
 * to the recorded version reads none of the records that rule matches; it only
 * checks the rule's recipients (below).
 *
 * A boot whose declaration does not ({@link prepareDeclaredRuleBackfill},
 * before listening):
 *
 * 1. removes the recorded version, so an interrupted pass, or a release rolled
 *    back after one, is run again by the next boot;
 * 2. runs the REVOKE half: it walks the grants the rule holds and revokes those
 *    the declaration no longer warrants (or corrects their access level). It
 *    creates no grant, and it is bounded by the grants the rule already holds.
 *
 * A rule that holds no grant has nothing to revoke, so step 2 is skipped for it
 * and its whole pass runs after listening. One read tells which rules hold any
 * ({@link DeclaredRuleBackfillRules.declaredRulesHoldingGrants}). That is every
 * rule of an app just installed or switched on, and it matters most where the
 * paged pass does not apply (a rule served deployment-wide): the revoke half is
 * then the whole pass, read of the matched records included.
 *
 * Then, after listening ({@link runDeclaredRuleBackfill}), the GRANT half
 * writes what the rule's matched records are owed. The version is recorded
 * only when both halves completed in every organization the rule is served in,
 * and no record changed while the pass was working on it. Otherwise nothing is
 * recorded, and the next boot runs it again.
 *
 * A marker whose rule is no longer declared is removed before listening, where
 * the orphaned-grant sweep revokes that rule's grants: a later release that
 * declares it again runs its pass.
 *
 * ## Recipients, every boot
 *
 * Who holds a position, or is in a team or a unit, is not part of its version. For a
 * rule whose version is recorded, every boot withdraws, before listening, the grants held by
 * recipients the rule does not reach now. It creates no grant, and its cost
 * grows with the rule's holders, not with its records
 * (`declared-rule-recipient-check.ts`). What the checks read of every rule is
 * read once for all of them. A check that fails is reported at `error`, and the
 * rule's whole pass, both halves, runs after listening.
 *
 * ## A queue that is not there
 *
 * A rule may share with a queue another package declares. While no package declares
 * it, the rule has another version ({@link declaredRuleVersion}), so the start that
 * finds the queue again runs the rule's pass. The start that finds it gone withdraws
 * what its members held, as the check of the recipients of any rule whose version is
 * recorded, and then runs its pass once: an organization's own queue may
 * answer to the name now. Later starts without the queue only check the recipients.
 *
 * ## A queue whose declared members change
 *
 * The members a package declares a queue with are part of the version
 * ({@link versionToRecord}): a new release of the package may change them, and no write
 * tells the server. A version says apart what the rule is and which members the queue
 * was declared with, so a start that finds only the members changed does the same as
 * for a queue that is gone: the old members lose their grants before it listens, and
 * the pass that gives the new ones theirs runs after. Members an administrator adds,
 * and a queue of an organization's own, are rows: their writes recompute the rule.
 *
 * The version an earlier release recorded says nothing of the members. The first start
 * after it asks whether everybody the queue reaches holds the grants the others do
 * (`declared-rule-recipient-check.ts`), which reads no record of the rule, and runs the
 * pass only where somebody does not.
 *
 * ## A pass a stopped process owed
 *
 * `sys_sharing_rule_pass` (`rule-pass-progress.ts`) says which rules were owed a
 * whole pass when the last process ended: a bulk write took their grants away
 * and the queued re-grant did not run, or a pass was cut short. Such a rule runs
 * both halves as a changed one does, its recorded version left in place, and
 * the grant half goes on from the record the stopped pass had reached.
 *
 * Otherwise there is no every-boot reconcile of a declared rule's records. Records written
 * while the server runs are reconciled by the write hooks, and an organization
 * created after boot is served by the same hooks (`addDeclaredRuleScope`). A
 * declared rule switched off or on through the activation ledger is reconciled
 * by the activation hook, in the request that flips it. A rule that names a day
 * is reconciled again when an organization's time zone changes
 * (`zone-change-recompute.ts`). A stored
 * `sys_sharing_rule` row that held a declared rule's name in an organization,
 * deleted or renamed, has the declared rule reconciled in that organization at
 * once ({@link reconcileDeclaredRuleReleasedByRow}).
 *
 * ## While it is pending
 *
 * The boot does not wait for the grant half. Until it reaches a record, that
 * record's recipient holds no grant from the rule: the sharing gates read only
 * the grants that exist, and the revoke half already ran, so a pending pass
 * can make a read narrower than it will be, never wider.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import type { DeclaredRuleReconcileHalf } from './declared-rule-reconcile.js';
import type { RulePassProgress, RulePassRow } from './rule-pass-progress.js';
import type { DeclaredRulePassResult } from './sharing-rule-service.js';
import { normalizeStoredAccessLevel } from './access-level.js';
import type { RuleRecipient } from './record-unit-rule.js';
import { criteriaReadsADay } from './rule-criteria.js';
import { reportError } from './after-commit-repeat.js';
import { RULE_PASS_REMEDY } from './rule-pass-second-reading.js';

/** The object the completed versions are recorded in. */
export const DECLARED_RULE_BACKFILL_OBJECT = 'sys_sharing_rule_backfill';

const SYSTEM_CTX = { isSystem: true } as const;

/** Ids in one `$in` list. */
const ID_CHUNK = 200;

/** Marker rows read at once. The table holds one row per declared rule. */
const MARKER_READ_LIMIT = 10_000;

/** JSON with object keys sorted, so equal declarations hash equally. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** The hash of `value`, equal for equal values whatever order their keys were written in. */
export function canonicalHash(value: unknown): string {
  return bytesToHex(sha256(utf8ToBytes(canonical(value))));
}

/**
 * [ADR-0053 D-D1 items 11-18] How a day in a rule's criteria is read: as the
 * day of the record's organization. Part of {@link declaredRuleVersion} for the
 * rules that name one; ⛔ change it only when the reading changes.
 */
const DAY_READING = 'organization';

/**
 * How a criteria that names records by their id is read. Part of
 * {@link declaredRuleVersion} for such a rule where its grants name people;
 * ⛔ change it only when the reading changes.
 */
const ID_READING = 'as-written';

const namesRecordsById = (criteria: unknown): boolean =>
  criteria !== null && typeof criteria === 'object' && Object.prototype.hasOwnProperty.call(criteria, 'id');

/**
 * The version of a declared rule: a hash of every part of the declaration
 * that decides which grants it materialises. The name is the marker's key, so
 * it is not hashed; a label or a description decides nothing, so editing one
 * does not re-run the pass. The access level is hashed as the projection
 * serves it, so two spellings of one level are one version.
 *
 * A criteria that names a day also hashes how that day is read
 * ({@link DAY_READING}): the grants such a rule holds from before the reading
 * changed are owed one pass, and no other rule's version moves. So does one that
 * names records by their id ({@link ID_READING}).
 *
 * [ADR-0170 D7] `unitRows`: the rule's grants are stored as rows that name its unit
 * (`SharingRuleService.storesUnitRows`). The version then says so, and is one that a
 * release from before those rows does not compute: started again, that release runs
 * the rule and builds its own grants, and so does this one the other way round.
 *
 * `queueGone`: no package declares the queue the rule shares with
 * (`SharingRuleService.recipientQueueGone`).
 *
 * It says nothing of the members a queue is declared with: {@link versionToRecord} does.
 */
export function declaredRuleVersion(rule: DeclaredSharingRule, unitRows = false, queueGone = false): string {
  return versionHash(rule, {
    ...(criteriaReadsADay(rule.criteria) ? { day: DAY_READING } : {}),
    ...(!unitRows && namesRecordsById(rule.criteria) ? { id: ID_READING } : {}),
    ...(unitRows ? { rows: 'unit' } : {}),
    ...(queueGone ? { queue: 'gone' } : {}),
  });
}

/** How much of {@link declaredRuleVersion} a version that says the queue's members keeps. */
const RULE_PART = 47;
/** And how much of the hash of the members; with the dot, both fill the column of the version. */
const MEMBERS_PART = 16;

/** What each version of `rule` that says its queue's members begins with, whoever they are. */
const withMembersPrefix = (rule: DeclaredSharingRule): string => `${declaredRuleVersion(rule).slice(0, RULE_PART)}.`;

/** The version of `rule` while the queue it shares with is declared with `members`. */
export function declaredRuleVersionWithMembers(rule: DeclaredSharingRule, members: readonly string[]): string {
  return withMembersPrefix(rule) + canonicalHash(members).slice(0, MEMBERS_PART);
}

/** Was `version` recorded for `rule` as it is now while its queue was there, with whatever members? */
function sameButForMembers(rule: DeclaredSharingRule, version: string): boolean {
  return rule.recipientType === 'queue'
    && (version === declaredRuleVersion(rule) || version.startsWith(withMembersPrefix(rule)));
}

/**
 * May `version` have been recorded for `rule` where its grants name people? By this
 * release, with the queue it shares with there and gone, by one from before a version
 * said the queue's members, by one from before {@link ID_READING}, or by one from
 * before {@link DAY_READING} as well. A version with the `rows` part says that the
 * grants name a unit, and is none of them.
 */
export function isPersonRowVersion(rule: DeclaredSharingRule, version: string): boolean {
  const day: Record<string, string> = criteriaReadsADay(rule.criteria) ? { day: DAY_READING } : {};
  return [declaredRuleVersion(rule), versionHash(rule, day), versionHash(rule, {})].includes(version)
    || sameButForMembers(rule, version)
    || (rule.recipientType === 'queue' && version === declaredRuleVersion(rule, false, true));
}

function versionHash(rule: DeclaredSharingRule, readings: Record<string, string>): string {
  return canonicalHash({
    object: rule.object,
    criteria: rule.criteria,
    recipientType: rule.recipientType,
    recipientId: rule.recipientId,
    // Left out where there is none, so every other rule keeps the version it has.
    ...(rule.expandAs ? { expandAs: rule.expandAs } : {}),
    accessLevel: normalizeStoredAccessLevel(rule.accessLevel),
    active: rule.active,
    ...readings,
    ...(rule.withinRecordCompany ? { withinRecordCompany: true } : {}),
  });
}

export interface DeclaredRuleBackfillEngine {
  find(object: string, options?: any): Promise<any[]>;
  insert(object: string, data: any, options?: any): Promise<any>;
  update(object: string, idOrData: any, dataOrOptions?: any, options?: any): Promise<any>;
  delete(object: string, options?: any): Promise<any>;
}

export interface DeclaredRuleBackfillRules {
  listDeclaredRules(): Promise<DeclaredSharingRule[] | null>;
  /** Are the grants of such a rule stored as rows that name its unit? Absent: no. */
  storesUnitRows?(rule: RuleRecipient): boolean;
  /** Does `rule` share with a queue no package declares now? Asked of what is loaded, never of the store. Absent: no. */
  recipientQueueGone?(rule: DeclaredSharingRule): boolean;
  /**
   * The members the queue `rule` shares with is declared with, in one order; `null` when it
   * shares with none, or none that is there. Asked as the above. Absent: `null`.
   */
  recipientQueueMembers?(rule: DeclaredSharingRule): readonly string[] | null;
  reconcileDeclaredRule(
    name: string,
    options: { half?: DeclaredRuleReconcileHalf; organization?: string; shouldStop?: () => boolean; resume?: boolean },
  ): Promise<DeclaredRulePassResult | null>;
  /**
   * Which of `names` hold any grant, in any organization. `null` when that is
   * not known: every rule is then taken to hold some. Absent: not known.
   */
  declaredRulesHoldingGrants?(names: readonly string[]): Promise<ReadonlySet<string> | null>;
  /**
   * Does anybody the rule reaches hold fewer of its grants than somebody else, or none?
   * `null` when where the rule is served is not known. Absent: yes.
   */
  declaredRuleOwesRecipients?(name: string): Promise<boolean | null>;
  declaredRuleRecipientChecks(
    names: ReadonlySet<string>,
  ): Promise<(name: string, options?: { shouldStop?: () => boolean }) => Promise<number>>;
}

export interface DeclaredRuleBackfillLogger {
  info?: (msg: string, meta?: any) => void;
  warn?: (msg: string, meta?: any) => void;
}

export interface DeclaredRuleBackfillReport {
  /** Rules reconciled, their version recorded. */
  completed: string[];
  /**
   * Rules whose recorded version matched: only their recipients were checked. One whose
   * queue has gone since, or has other members, is also in the list its pass ends in.
   */
  current: string[];
  /** Rules served in no organization this boot (none yet, unknown, or switched off): nothing ran, nothing recorded. */
  unserved: string[];
  /** Rules whose pass failed, was stopped, or met a record that changed under it: nothing recorded, the next boot retries. */
  failed: string[];
  grantsCreated: number;
  grantsUpdated: number;
  grantsRevoked: number;
  /** Recipients of `current` rules that lost a rule's grants because it no longer reaches them. */
  recipientsRetired: number;
  /** The revoke half and the recipient check, before the server listened. */
  preListenMs: number;
  /** The grant half, after it listened. */
  ms: number;
}

/** What the revoke half and the recipient check left for the background. */
export interface DeclaredRuleBackfillPlan {
  pending: Array<{
    name: string;
    version: string;
    revokeComplete: boolean;
    /**
     * Both halves run after listening: the rule's recipients could not be
     * checked before (`unchecked`), it held no grant to revoke (`no-grants`), or its
     * recipients were checked and the queue it shares with is another now (`queue`).
     * ⛔ Not the grant half alone for that one: served deployment-wide it does nothing.
     */
    whole?: 'unchecked' | 'no-grants' | 'queue';
  }>;
  report: DeclaredRuleBackfillReport;
}

interface MarkerRow {
  id: string;
  rule: string;
  version: string;
}

/** {@link versionToRecord}, but for the members of the queue the rule shares with. */
export function versionButForMembers(
  rules: Pick<DeclaredRuleBackfillRules, 'storesUnitRows' | 'recipientQueueGone'>, rule: DeclaredSharingRule,
): string {
  const unitRows = rules.storesUnitRows?.({ recipient_type: rule.recipientType, recipient_expand_as: rule.expandAs }) === true;
  return declaredRuleVersion(rule, unitRows, rules.recipientQueueGone?.(rule) === true);
}

/** The version `rules` records for a completed pass of `rule` in this process. */
export function versionToRecord(
  rules: Pick<DeclaredRuleBackfillRules, 'storesUnitRows' | 'recipientQueueGone' | 'recipientQueueMembers'>, rule: DeclaredSharingRule,
): string {
  const members = rules.recipientQueueMembers?.(rule) ?? null;
  return members === null ? versionButForMembers(rules, rule) : declaredRuleVersionWithMembers(rule, members);
}

async function readMarkers(engine: Pick<DeclaredRuleBackfillEngine, 'find'>): Promise<MarkerRow[]> {
  const rows = await engine.find(DECLARED_RULE_BACKFILL_OBJECT, {
    fields: ['id', 'rule', 'version'],
    limit: MARKER_READ_LIMIT,
    context: SYSTEM_CTX,
  });
  return (Array.isArray(rows) ? rows : []).map((row: Record<string, unknown>) => ({
    id: String(row.id), rule: String(row.rule), version: String(row.version),
  }));
}

/** The version recorded for each declared rule, by its name. */
export async function recordedDeclaredRuleVersions(engine: Pick<DeclaredRuleBackfillEngine, 'find'>): Promise<Map<string, string>> {
  return new Map((await readMarkers(engine)).map(({ rule, version }) => [rule, version]));
}

async function deleteMarker(engine: DeclaredRuleBackfillEngine, id: string): Promise<void> {
  await engine.delete(DECLARED_RULE_BACKFILL_OBJECT, { where: { id }, multi: true, context: SYSTEM_CTX });
}

/** Remove the markers of rules no longer declared, a set at a time. Never throws. */
async function deleteMarkers(
  engine: DeclaredRuleBackfillEngine,
  markers: readonly MarkerRow[],
  logger?: DeclaredRuleBackfillLogger,
): Promise<void> {
  for (let i = 0; i < markers.length; i += ID_CHUNK) {
    const chunk = markers.slice(i, i + ID_CHUNK);
    try {
      await engine.delete(DECLARED_RULE_BACKFILL_OBJECT, {
        where: { id: { $in: chunk.map((marker) => marker.id) } }, multi: true, context: SYSTEM_CTX,
      });
    } catch (err: any) {
      logger?.warn?.('SharingServicePlugin: could not remove the backfill markers of rules no longer declared', {
        rules: chunk.map((marker) => marker.rule), error: err?.message,
      });
    }
  }
}

/**
 * Remove the recorded versions of the rules `names` holds, before a pass that
 * runs outside a boot (`zone-change-recompute.ts`): until
 * {@link recordDeclaredRuleVersion} writes one back, the next boot owes that
 * rule its pass. Answers each removed version by its rule's name; a rule with
 * none recorded is left out, since its pass is still the backfill's to finish.
 */
export async function withdrawDeclaredRuleVersions(
  engine: DeclaredRuleBackfillEngine,
  names: ReadonlySet<string>,
): Promise<Map<string, string>> {
  const withdrawn = new Map<string, string>();
  if (names.size === 0) return withdrawn;
  for (const marker of await readMarkers(engine)) {
    if (!names.has(marker.rule)) continue;
    await deleteMarker(engine, marker.id);
    withdrawn.set(marker.rule, marker.version);
  }
  return withdrawn;
}

/**
 * Before the server listens: remove the markers of rules no longer declared;
 * for every declared rule whose version is recorded, check its recipients; and
 * for every other, remove its stale marker and run its revoke half. Never
 * throws: a rule's failure is logged, and one in the revoke half leaves its
 * version unrecorded.
 */
export async function prepareDeclaredRuleBackfill(deps: {
  engine: DeclaredRuleBackfillEngine;
  rules: DeclaredRuleBackfillRules;
  /** Which rules are owed a pass a stopped process did not run (`rule-pass-progress.ts`). */
  passes?: RulePassProgress;
  logger?: DeclaredRuleBackfillLogger;
  shouldStop?: () => boolean;
}): Promise<DeclaredRuleBackfillPlan> {
  const start = Date.now();
  const report: DeclaredRuleBackfillReport = {
    completed: [], current: [], unserved: [], failed: [],
    grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, recipientsRetired: 0, preListenMs: 0, ms: 0,
  };
  const plan: DeclaredRuleBackfillPlan = { pending: [], report };
  const { engine, rules, passes, logger, shouldStop } = deps;
  const declared = await rules.listDeclaredRules();
  // No declaration source answers nothing about any name: no marker is judged.
  if (declared === null) return plan;
  const names = new Set(declared.map((r) => r.name));
  // Read together; a failed read of the passes is judged where they are used.
  const [markers, passRows] = await Promise.all([
    readMarkers(engine),
    passes?.rows().then((rows) => ({ rows }), (error: unknown) => ({ error })),
  ]);
  const recorded = new Map(markers.filter((marker) => names.has(marker.rule)).map((marker) => [marker.rule, marker]));
  // A rule no longer declared: its grants go in the orphaned-grant sweep, and
  // its marker goes here, so a release that declares it again runs its pass.
  await deleteMarkers(engine, markers.filter((marker) => !names.has(marker.rule)), logger);

  const standing = passes && passRows ? await standingPasses(engine, passes, passRows, names, logger) : new Map<string, RulePassRow>();

  // A recorded version says the pass for this declaration completed once. A
  // write since then may have taken the grants away and been stopped before
  // it gave them back: such a rule is owed a pass whatever its version.
  const judged = declared.map((rule) => {
    const version = versionToRecord(rules, rule);
    const marker = recorded.get(rule.name);
    // The rule is as it was, and the queue it shares with has gone or been given other members
    // since, or may have: its recipients are all there is to withdraw.
    const queueMoved = marker !== undefined && marker.version !== version && sameButForMembers(rule, marker.version);
    const current = (marker?.version === version || queueMoved) && standing.get(rule.name)?.owed !== true;
    return { rule, version, marker, queueMoved, current };
  });
  const checkRecipients = await rules.declaredRuleRecipientChecks(
    new Set(shouldStop?.() ? [] : judged.filter((j) => j.current).map((j) => j.rule.name)),
  );

  const owedPass = judged.filter((j) => !j.current).map((j) => j.rule.name);
  const holding = owedPass.length > 0 && !shouldStop?.() ? await rulesHoldingGrants(rules, owedPass, logger) : null;

  for (const { rule, version, marker, queueMoved, current } of judged) {
    if (current) {
      report.current.push(rule.name);
      if (shouldStop?.()) continue;
      try {
        const passOwed = queueMoved && await queueOwesAPass({ engine, rules, logger }, rule, marker!, version);
        // ⛔ Before the check: what it withdraws, and what the new members are owed, is still owed whatever ends this start.
        if (passOwed) await deleteMarker(engine, marker!.id);
        const retired = await checkRecipients(rule.name, { shouldStop });
        report.recipientsRetired += retired;
        if (retired > 0) {
          logger?.info?.('SharingServicePlugin: declared rule recipient check withdrew grants from recipients the rule no longer reaches', {
            rule: rule.name, recipientsRetired: retired,
          });
        }
        if (passOwed) plan.pending.push({ name: rule.name, version, revokeComplete: true, whole: 'queue' });
      } catch (err: any) {
        // The rule's whole pass withdraws the same grants. Its version goes, as before any pass, so the
        // next boot runs one if this boot's does not complete. Where it cannot go, that boot checks again.
        if (marker) await deleteMarker(engine, marker.id).catch(() => undefined);
        plan.pending.push({ name: rule.name, version, revokeComplete: true, whole: 'unchecked' });
        reportError(
          logger,
          `SharingServicePlugin: the recipient check of declared sharing rule '${rule.name}' failed, so recipients the rule no ` +
            `longer reaches may keep its grants until its pass in the background has completed. Remedy: ${RULE_PASS_REMEDY}.`,
          { rule: rule.name, error: err?.message },
        );
      }
      continue;
    }
    try {
      // The recorded version no longer describes the grants once this pass
      // starts writing: it goes first, and the new one is recorded only when
      // the pass completes.
      if (marker && marker.version !== version) await deleteMarker(engine, marker.id);
      if (holding && !holding.has(rule.name)) {
        plan.pending.push({ name: rule.name, version, revokeComplete: true, whole: 'no-grants' });
        continue;
      }
      const pass = await rules.reconcileDeclaredRule(rule.name, { half: 'revoke', shouldStop, resume: true });
      if (!pass) {
        report.unserved.push(rule.name);
        continue;
      }
      report.grantsUpdated += pass.grantsUpdated;
      report.grantsRevoked += pass.grantsRevoked;
      plan.pending.push({ name: rule.name, version, revokeComplete: pass.changedDuringPass === 0 });
    } catch (err: any) {
      plan.pending.push({ name: rule.name, version, revokeComplete: false });
      logger?.warn?.(
        'SharingServicePlugin: declared rule backfill could not finish revoking before listen — its version is not ' +
          'recorded, so the next boot runs it again',
        { rule: rule.name, error: err?.message },
      );
    }
  }
  report.preListenMs = Date.now() - start;
  return plan;
}

/**
 * `marker` says `rule` as it is, and not the queue as it is now: does that owe the rule a pass?
 *
 * Not always where an earlier release recorded it, because that version says no members. Where
 * everybody the queue reaches holds the rule's grants, `version` is recorded in its place.
 *
 * ⛔ Asked before the old members lose their grants: afterwards, a pass that was stopped half way
 * looks like one that ended. Another server that withdrew them meanwhile has removed the marker
 * first, so the marker is read again before the answer is believed.
 */
async function queueOwesAPass(
  { engine, rules, logger }: { engine: DeclaredRuleBackfillEngine; rules: DeclaredRuleBackfillRules; logger?: DeclaredRuleBackfillLogger },
  rule: DeclaredSharingRule,
  marker: MarkerRow,
  version: string,
): Promise<boolean> {
  if (marker.version !== declaredRuleVersion(rule) || !rules.recipientQueueMembers?.(rule)) return true;
  try {
    const owes = rules.declaredRuleOwesRecipients ? await rules.declaredRuleOwesRecipients(rule.name) : true;
    if (owes === null) return false;
    if (owes) return true;
    const [stands] = await engine.find(DECLARED_RULE_BACKFILL_OBJECT, {
      where: { id: marker.id }, fields: ['version'], limit: 1, context: SYSTEM_CTX,
    });
    if (stands?.version === version) return false;
    if (stands?.version !== marker.version) return true;
    await recordDeclaredRuleVersion(engine, rule.name, version);
    return false;
  } catch (err: any) {
    logger?.warn?.(
      'SharingServicePlugin: could not read whether the members of the queue a declared sharing rule shares with hold its ' +
        'grants, so its pass runs in the background',
      { rule: rule.name, error: err?.message },
    );
    return true;
  }
}

/** {@link DeclaredRuleBackfillRules.declaredRulesHoldingGrants}; `null` when it cannot be read. */
async function rulesHoldingGrants(
  rules: DeclaredRuleBackfillRules,
  names: readonly string[],
  logger?: DeclaredRuleBackfillLogger,
): Promise<ReadonlySet<string> | null> {
  try {
    return (await rules.declaredRulesHoldingGrants?.(names)) ?? null;
  } catch (err: any) {
    logger?.warn?.(
      'SharingServicePlugin: could not read which declared sharing rules hold grants, so each one that is owed a pass ' +
        'has its grants walked before the server listens; the start takes longer',
      { error: err?.message },
    );
    return null;
  }
}

/**
 * The stored passes of the declared rules, a row added for each rule that has
 * none, and the rows of rules that exist no more removed. Empty when they
 * cannot be read: a rule with a recorded version then runs no pass this boot.
 */
async function standingPasses(
  engine: DeclaredRuleBackfillEngine,
  passes: RulePassProgress,
  read: { rows: ReadonlyMap<string, RulePassRow> } | { error: unknown },
  declared: ReadonlySet<string>,
  logger?: DeclaredRuleBackfillLogger,
): Promise<ReadonlyMap<string, RulePassRow>> {
  try {
    if ('error' in read) throw read.error;
    const { rows } = read;
    const others = [...rows.keys()].filter((rule) => !declared.has(rule));
    const stored = new Set<string>();
    for (let i = 0; i < others.length; i += ID_CHUNK) {
      const chunk = others.slice(i, i + ID_CHUNK);
      const found = await engine.find('sys_sharing_rule', {
        where: { id: { $in: chunk } }, fields: ['id'], limit: chunk.length, context: SYSTEM_CTX,
      });
      for (const row of Array.isArray(found) ? found : []) stored.add(String((row as Record<string, unknown>).id));
    }
    await passes.forget(others.filter((rule) => !stored.has(rule)));
    await passes.ensure([...declared], rows);
    return rows;
  } catch (err: any) {
    logger?.warn?.(
      'SharingServicePlugin: could not read which declared rules are owed a recompute a stopped process did not run — ' +
        'the next boot looks again; until then records of such a rule may hold no grant from it',
      { error: err?.message },
    );
    return new Map();
  }
}

/**
 * After the server listens: the grant half of every rule {@link prepareDeclaredRuleBackfill}
 * left pending, and both halves of one it says so of ({@link DeclaredRuleBackfillPlan}), from the place a stopped pass reached. Records a rule's version
 * when both halves completed with no record changing under them. Never throws. `shouldStop` is asked between
 * rules, pages and organizations; a stopped pass records nothing.
 */
export async function runDeclaredRuleBackfill(deps: {
  engine: DeclaredRuleBackfillEngine;
  rules: DeclaredRuleBackfillRules;
  plan: DeclaredRuleBackfillPlan;
  logger?: DeclaredRuleBackfillLogger;
  shouldStop?: () => boolean;
}): Promise<DeclaredRuleBackfillReport> {
  const start = Date.now();
  const { engine, rules, plan, logger, shouldStop } = deps;
  const report = plan.report;
  for (const { name, version, revokeComplete, whole } of plan.pending) {
    if (shouldStop?.()) {
      report.failed.push(name);
      continue;
    }
    try {
      const pass = await rules.reconcileDeclaredRule(name, { half: whole ? 'both' : 'grant', shouldStop, resume: true });
      if (!pass) {
        report.unserved.push(name);
        continue;
      }
      report.grantsCreated += pass.grantsCreated;
      report.grantsUpdated += pass.grantsUpdated;
      report.grantsRevoked += pass.grantsRevoked;
      if (!revokeComplete || pass.changedDuringPass > 0) {
        report.failed.push(name);
        logger?.warn?.(
          'SharingServicePlugin: declared rule backfill met records that changed while it ran — they were ' +
            're-checked and settled, but its version is not recorded, so the next boot runs it again',
          { rule: name, changedDuringPass: pass.changedDuringPass, revokeComplete },
        );
        continue;
      }
      await recordDeclaredRuleVersion(engine, name, version);
      report.completed.push(name);
    } catch (err: any) {
      report.failed.push(name);
      if (whole === 'unchecked') {
        reportError(
          logger,
          `SharingServicePlugin: the recipients of declared sharing rule '${name}' could not be checked, and its pass in the ` +
            'background failed too, so recipients the rule no longer reaches may keep its grants until the next boot runs ' +
            `the pass again. Remedy: ${RULE_PASS_REMEDY}.`,
          { rule: name, error: err?.message },
        );
        continue;
      }
      logger?.warn?.(
        'SharingServicePlugin: declared rule backfill did not complete for rule — its version is not recorded, ' +
          'so the next boot runs it again; records it has not reached hold no grant from it meanwhile',
        { rule: name, error: err?.message },
      );
    }
  }
  report.ms = Date.now() - start;
  if (report.completed.length + report.failed.length + report.unserved.length > 0) {
    logger?.info?.('SharingServicePlugin: declared rule backfill done', {
      completed: report.completed.length,
      current: report.current.length,
      unserved: report.unserved.length,
      failed: report.failed.length,
      grantsCreated: report.grantsCreated,
      grantsUpdated: report.grantsUpdated,
      grantsRevoked: report.grantsRevoked,
      preListenMs: report.preListenMs,
      ms: report.ms,
    });
  }
  return report;
}

/** Write `version` as `rule`'s completed version: one row per rule. */
export async function recordDeclaredRuleVersion(engine: DeclaredRuleBackfillEngine, rule: string, version: string): Promise<void> {
  const completedAt = new Date().toISOString();
  const rows = await engine.find(DECLARED_RULE_BACKFILL_OBJECT, {
    where: { rule }, fields: ['id'], limit: 1, context: SYSTEM_CTX,
  });
  const existing = Array.isArray(rows) && rows[0] ? String((rows[0] as Record<string, unknown>).id) : undefined;
  if (existing) {
    await engine.update(DECLARED_RULE_BACKFILL_OBJECT, { id: existing, version, completed_at: completedAt }, { context: SYSTEM_CTX });
  } else {
    await engine.insert(DECLARED_RULE_BACKFILL_OBJECT, { rule, version, completed_at: completedAt }, { context: SYSTEM_CTX });
  }
}

/**
 * A stored `sys_sharing_rule` row that held a declared rule's name in an
 * organization stops holding it (deleted, or renamed): the declaration is
 * served there again, so reconcile it there now. Its recorded version cannot
 * say so, since the declaration did not change. `previous` is the row before
 * the write, `current` after it (`null` on a delete).
 */
export async function reconcileDeclaredRuleReleasedByRow(
  rules: DeclaredRuleBackfillRules & { declaredRuleNamed(name: string): Promise<unknown> },
  previous: Record<string, unknown> | null | undefined,
  current: Record<string, unknown> | null | undefined,
): Promise<boolean> {
  const name = typeof previous?.name === 'string' ? previous.name : '';
  if (!name) return false;
  const organization = typeof previous?.organization_id === 'string' && previous.organization_id !== ''
    ? previous.organization_id
    : undefined;
  const released = !current || current.name !== name ||
    (organization !== undefined && current.organization_id !== undefined && current.organization_id !== organization);
  if (!released) return false;
  if (!(await rules.declaredRuleNamed(name))) return false;
  await rules.reconcileDeclaredRule(name, { half: 'both', organization });
  return true;
}
