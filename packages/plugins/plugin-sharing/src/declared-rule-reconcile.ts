// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0131 D2] One reconcile pass for a DECLARED sharing rule served under a
 * wall, across every organization at once, page by page.
 *
 * ## Why it exists
 *
 * Under a wall a declared rule is served once per organization
 * ({@link SharingRuleService} projects it into one rule row per organization),
 * and the whole-rule reconcile used to run once per projection: one criteria
 * sweep inside the organization and one read of its grants, at least two
 * queries per organization whatever the organization held. The boot backfill
 * ran that reconcile for every rule before `kernel:listening`, so a kernel
 * holding many organizations paid a cost that grew with the organization count
 * on every boot. The backfill now runs once per rule version
 * (`declared-rule-backfill.ts`): its revoke half before the server listens, its
 * grant half in the background after. `evaluateRule` and the activation
 * reconcile run both halves.
 *
 * ## The two halves
 *
 * - The REVOKE half walks the rule's existing grants in keyset pages of
 *   {@link DECLARED_RULE_RECONCILE_PAGE}. It revokes the grants the rule no
 *   longer warrants and lowers a level the rule now grants lower. It creates
 *   no grant and raises no level, so it only ever narrows access. It judges
 *   the rows on the page and no others: a page names up to a page of records,
 *   and reading every grant of each of them again would read the rule's grants
 *   many times over.
 * - The GRANT half walks the rule's matched records in keyset pages of the same
 *   size, each cut into groups of at most {@link RECONCILE_GROUP_PAIRS} grants.
 *   It writes the grants those records are owed (and raises a level), and
 *   revokes any grant on them that is no longer warranted (a recipient
 *   changed).
 *
 * Each matched record is attributed to the organization its tenant column
 * holds, the column the driver scopes a tenant read by
 * ({@link resolveTenantFieldName}), and kept only when the rule is served in
 * that organization: the union of the per-organization sweeps, in one
 * statement per page. Every grant is written through its organization's own
 * projection, under its own organization context.
 *
 * ## Every write is decided from a fresh read of the records it touches
 *
 * The pass runs while the write hooks serve traffic, so a page read is a
 * candidate list, never the truth it acts on. For each group the grant half
 * reads the current grants of its record ids and then the records themselves
 * (in that order: a write the hooks make between the two reads is then seen on
 * the record side, and the pass converges to it). An organization's people are
 * kept from page to page, and read again before a grant on an owed record is
 * withdrawn from someone they do not name. It derives what those records
 * are owed now, and writes the difference: per organization, revokes before
 * grants. It then reads the records it wrote to once more and settles any
 * difference a concurrent write left. The service confirms every grant the pass
 * wrote with a further run of its own (`rule-pass-second-reading.ts`), which
 * reads the recipients again too. The revoke half's page of grants is such
 * a read already, so it reads the records after it, and it lowers a level by a
 * write that creates no row. A port with no such write
 * ({@link DeclaredRuleReconcilePort.lower}) has a level it lowered checked
 * against its record once more, because lowering then writes a grant and
 * could bring back one a hook had just revoked. A record that changed between the page
 * read and the fresh read, or that needed the second settling, is counted in
 * `changedDuringPass`; the backfill records no version for such a pass, so the
 * next boot runs it again.
 *
 * ## Bounded memory
 *
 * The pass holds one page of grants or of records at a time, plus the failed
 * organizations and a bounded cache of rule-wide recipient expansions
 * ({@link EXPANSION_CACHE_LIMIT}). A page is at most
 * {@link DECLARED_RULE_RECONCILE_PAGE} rows. The grants a page of records is
 * owed are that many records times each one's recipients, so they are read and
 * written a group at a time: at most {@link RECONCILE_GROUP_PAIRS} of them, or
 * one record's when that record alone is owed more. Nothing is capped:
 * pages are read until an empty one, never until a short one (an `afterFind`
 * hook may drop rows from a page that is not the last).
 *
 * ## Going on from a stopped pass
 *
 * With a place (`rule-pass-progress.ts`) the GRANT half starts after the last
 * record a stopped pass settled, and says after each group how far it is, until
 * an organization fails. The REVOKE half always reads every grant.
 *
 * ## Failures
 *
 * - A failed READ (a page, a fresh read) ends the pass with that error and
 *   writes nothing more. It never stands for "matches nothing": no grant is
 *   revoked on the strength of a read that did not answer.
 * - A failed WRITE or recipient expansion ends that organization's work only.
 *   Every other organization is reconciled, the failures are reported in one
 *   line, and the first error is rethrown so the caller sees the pass failed.
 *
 * Returns `null` when the pass does not apply (a deployment-wide projection,
 * an object with no tenant column, or an engine that cannot describe the
 * object), and the caller keeps the per-projection pass for those.
 */

import type { ShareAccessLevel, SharingRuleRow } from '@objectstack/spec/contracts';
import {
  NUMBER_COMPARAND_DOOR_LIST_OPERATORS,
  NUMBER_COMPARAND_DOOR_SCALAR_OPERATORS,
  assertListComparandShapes,
  booleanComparandDoorVerdict,
  booleanComparandFieldVerdict,
  classifyDottedFilterHead,
  isTextFilterOperator,
  isVirtualSearchField,
  normalizeFilterComparandTypes,
  numberComparandDoorVerdict,
  numberComparandFieldVerdict,
  textOperatorDoorVerdict,
} from '@objectstack/spec/data';
import { resolveTenantFieldName } from '@objectstack/objectql';
import { normalizeStoredAccessLevel } from './access-level.js';
import type { RulePassPlace } from './rule-pass-progress.js';
import { accessLevelRank as rank } from './share-grant-row.js';

/** Rows per page of every read. A page size, never a cap. */
export const DECLARED_RULE_RECONCILE_PAGE = 1000;

/**
 * [#39893] The widest re-read of a page an `afterFind` hook emptied, in pages:
 * the keyset pager doubles its limit from one page up to this many
 * ({@link keysetPages}). Past it the read is refused rather than widened
 * further, so a hook hiding a long run of rows never makes one read
 * materialise all of them (the engine clamps no `limit`).
 */
export const KEYSET_HIDDEN_RUN_MAX_PAGES = 16;

/** The most (record, recipient) pairs a pass reads grants for and writes at once ({@link pairGroups}). */
export const RECONCILE_GROUP_PAIRS = 10_000;

/** Rule-wide recipient expansions held at once; the cache is cleared past it. */
const EXPANSION_CACHE_LIMIT = 1000;

/** What one attempted grant came to (the service's own outcome vocabulary). */
export type DeclaredRuleGrantOutcome = 'granted' | 'refused' | 'internal';

/** Which half of the pass to run (see the module header). */
export type DeclaredRuleReconcileHalf = 'revoke' | 'grant' | 'both';

/** The service seams the pass runs through; each is the per-projection pass's own. */
export interface DeclaredRuleReconcilePort {
  /** An elevated read with no tenant: the caller supplies the system context. */
  find(object: string, options: Record<string, unknown>): Promise<unknown>;
  /**
   * [#39893] How many rows `options.filter` matches, read in the same context
   * as {@link find} but by a read no `afterFind` hook can shorten (the engine's
   * `count`). The keyset pager asks it only when a page comes back empty, to
   * tell the real end of the read from a page a hook emptied
   * ({@link keysetPages}). Optional: a port without it ends on the first empty
   * page.
   */
  count?(object: string, options: Record<string, unknown>): Promise<number>;
  getSchema?(object: string): unknown;
  /** Which of the rule's stored grants are this pass's, beside whose they are. Absent: all of them. */
  grantFilter?: Record<string, unknown>;
  /** The ADR-0049 match-all backstop: an inert rule matches nothing. */
  isInert(rule: SharingRuleRow): boolean;
  /** A `field` rule's recipients, read off one matched row. */
  recipientsOnRow(rule: SharingRuleRow, row: Record<string, unknown>): string[];
  /** Any other kind's recipients, expanded inside the projection's organization. */
  expandRecipient(rule: SharingRuleRow): Promise<string[]>;
  /**
   * [ADR-0117 D6] A rule that shares only within the record's company: the
   * columns of a matched row its people depend on, and those people, read inside
   * the projection's organization and answered per row. Read and kept as
   * {@link expandRecipient}'s answer is, which is then not asked. Absent: the
   * rule's people are the same on every row.
   */
  byCompany?: RecipientsByRow;
  /** Create or update one grant (an upsert on record, recipient and rule). */
  grant(rule: SharingRuleRow, recordId: string, recipientId: string): Promise<DeclaredRuleGrantOutcome>;
  /**
   * Write a lower level onto the stored grants `grantIds` names that still
   * stand: the revoke half's write, which can only narrow. Unlike
   * {@link grant} it writes no row that is not there. Optional: a
   * port without it lowers through {@link grant}.
   */
  lower?(grantIds: readonly string[], level: ShareAccessLevel): Promise<void>;
  revoke(grantId: string): Promise<void>;
  warn(message: string, meta: Record<string, unknown>): void;
  /** A confirmed criteria refusal ({@link isConfirmedCriteriaRefusal}): the rule matches nothing, said once per rule. */
  reportCriteriaRefused?(rule: SharingRuleRow, err: unknown): void;
  /** Asked between pages and between organizations; `true` ends the pass with {@link DeclaredRuleReconcileStopped}. */
  shouldStop?(): boolean;
  /**
   * Where the grant half starts, and where it says how far it came
   * (`rule-pass-progress.ts`). Absent: from the first record, and nowhere.
   */
  place?: RulePassPlace;
  /**
   * Rows per keyset page. Absent in production, which reads at
   * {@link DECLARED_RULE_RECONCILE_PAGE}; a test sets it so a fixture of a few
   * hundred rows spans many pages ({@link keysetPageSize}).
   */
  pageSize?: number;
}

/** Whom each matched row is shared with, where that depends on `fields` of the row and on people who are read. */
export interface RecipientsByRow {
  readonly fields: readonly string[];
  read(rule: SharingRuleRow): Promise<(row: Record<string, unknown>) => ReadonlySet<string>>;
}

/** The pass was asked to stop (the kernel is shutting down) before it finished. */
export class DeclaredRuleReconcileStopped extends Error {
  constructor(message = '[sharing-rule] declared rule reconcile stopped before it finished: the kernel is shutting down') {
    super(message);
    this.name = 'DeclaredRuleReconcileStopped';
  }
}

function stopIfAsked(port: Pick<DeclaredRuleReconcilePort, 'shouldStop'>): void {
  if (port.shouldStop?.()) throw new DeclaredRuleReconcileStopped();
}

export interface DeclaredRuleReconcileResult {
  /** Records the grant half found matching on its fresh reads. */
  matchedRecords: number;
  /**
   * Recipients of those records, counted distinct within each page and summed
   * across pages: an upper bound on the distinct users, kept that way so the
   * pass holds no deployment-wide set of them.
   */
  expandedUsers: number;
  grantsCreated: number;
  grantsUpdated: number;
  grantsRevoked: number;
  grantsRefused: number;
  /** Recipients skipped as internal on a public object (the service's note). */
  skipped: number;
  /** Records that changed while the pass was working on them (see the module header). */
  changedDuringPass: number;
}

interface Desired {
  organization: string;
  recordId: string;
  recipientId: string;
}

/** One matched record and whom it is shared with. */
interface Owed {
  organization: string;
  recordId: string;
  recipients: ReadonlySet<string>;
}

interface Current extends Desired {
  /** Every row stored for the grant. */
  ids: string[];
  /** The widest level among them. */
  accessLevel: string;
}

/** One grant to write. */
interface Write extends Desired {
  /** Is it stored already? */
  update: boolean;
  /** Its rows, when all that is owed is a lower level on them ({@link DeclaredRuleReconcilePort.lower}). */
  lowers?: readonly string[];
}

/** How many failed organizations the failure line names. */
const FAILED_ORGANIZATIONS_NAMED = 10;

const GRANT_FIELDS = ['id', 'record_id', 'recipient_id', 'access_level', 'organization_id'];

/** The seams a keyset read needs: the read itself, its hook-free count, the stop request, and the page size. */
export type KeysetReadPort = Pick<DeclaredRuleReconcilePort, 'find' | 'count' | 'shouldStop' | 'pageSize'>;

/**
 * The rows per page `port` reads at: {@link DECLARED_RULE_RECONCILE_PAGE}
 * unless the port names another. A page size that is not a positive whole
 * number is refused, never read as "no limit": a keyset read with no page
 * bound is the one capped read the pager replaced.
 */
export function keysetPageSize(port: Pick<KeysetReadPort, 'pageSize'>): number {
  const size = port.pageSize ?? DECLARED_RULE_RECONCILE_PAGE;
  if (!Number.isInteger(size) || size < 1) {
    throw new Error(`[sharing-rule] a keyset page size must be a positive whole number, got ${String(size)}`);
  }
  return size;
}

/**
 * Read `object` page by page, keyset on `id`, until a page comes back EMPTY.
 *
 * ⛔ Never until a SHORT page. `ObjectQL.find` runs `afterFind` hooks on
 * every read, system reads included, and a hook may filter rows out of the
 * page it is handed, so a page shorter than the limit is not evidence that it
 * was the last one. Ending there answers a truncated set as the whole one,
 * and a reconcile revokes the grants on every later page. The cursor is the
 * last row the page returned, whatever the hook kept, which costs one more
 * (empty) read per pass.
 *
 * [#39893] ⛔ Nor until an empty page alone, when the port can count. A hook
 * that drops every row of a page empties it although later rows match. So an
 * empty page is corroborated by `port.count` (the engine's `count`, which runs
 * no `afterFind` hook) over the rows past the cursor: none means the read is
 * over. Some means the page was emptied by a hook, and the same cursor is read
 * again at twice the limit, capped at that count, until a read returns rows
 * (the cursor moves on from its last one) or a read whose limit covers every
 * row the count saw still comes back empty (every remaining row is one the
 * hook drops, so the read is over). The limit never grows past
 * {@link KEYSET_HIDDEN_RUN_MAX_PAGES} pages: a read at that width that still
 * comes back empty, with more rows counted past the cursor, is refused, naming
 * the object and the cursor, so the pass revokes nothing. A count that fails
 * rejects the read like a failed page. That costs one count at the closing
 * read, and one more at each cursor a hook emptied. A port with no `count`
 * ends on the first empty page, as it did before.
 *
 * `atMost` is the most rows `filter` can match, when the caller knows it (a
 * filter on `id` in a list of ids). When that fits in one page, the first read
 * IS the whole answer: the driver returned every row there is, and a row a hook
 * dropped from it would be dropped from any re-read too. So no closing empty
 * read is issued for it.
 *
 * `leading` orders the read by that column and then `id`, with the cursor on
 * both. It must be in `fields` and never empty on a row `filter` matches.
 *
 * A non-empty page whose last row carries no id, or whose last id is the
 * cursor it was read after, cannot be continued and is refused: answering the
 * rows read so far would be a silent cap.
 */
export async function* keysetPages(
  port: KeysetReadPort,
  object: string,
  filter: Record<string, unknown>,
  fields: string[],
  atMost?: number,
  leading?: string,
): AsyncGenerator<Record<string, unknown>[]> {
  const pageSize = keysetPageSize(port);
  let after: unknown;
  /** The last row's `leading` value, beside `after`. */
  let afterLeading: unknown;
  /** The rows past `after` by the hook-free count, once an empty page made the pager ask; reset when the cursor moves. */
  let remaining: number | undefined;
  let limit = pageSize;
  const widest = pageSize * KEYSET_HIDDEN_RUN_MAX_PAGES;
  for (;;) {
    stopIfAsked(port);
    const past = leading === undefined
      ? { id: { $gt: after } }
      : { $or: [{ [leading]: { $gt: afterLeading } }, { [leading]: afterLeading, id: { $gt: after } }] };
    const pageFilter = after === undefined ? filter : { $and: [filter, past] };
    const page = await port.find(object, {
      filter: pageFilter,
      fields,
      orderBy: [...(leading === undefined ? [] : [{ field: leading, order: 'asc' }]), { field: 'id', order: 'asc' }],
      limit,
    });
    const rows = (Array.isArray(page) ? page : []) as Record<string, unknown>[];
    if (rows.length === 0) {
      if (!port.count) return;
      if (remaining === undefined) {
        const counted = await port.count(object, { filter: pageFilter });
        if (typeof counted !== 'number' || !Number.isInteger(counted) || counted < 0) {
          throw new Error(
            `[sharing-rule] the count of '${object}' that corroborates an empty page answered ${String(counted)}, ` +
              'not a row count, so the keyset read cannot tell its end and its remaining rows cannot be reconciled',
          );
        }
        remaining = counted;
      }
      // Nothing past the cursor, or this read already covered every row the
      // count saw: the read is over.
      if (limit >= remaining) return;
      if (limit >= widest) {
        throw new Error(
          `[sharing-rule] a hook dropped every row of a ${limit}-row read of '${object}' ` +
            `${after === undefined ? 'from its first row' : `after id '${String(after)}'`} although ${remaining} ` +
            'row(s) from there match, so the keyset read stops there ' +
            `rather than read wider than ${KEYSET_HIDDEN_RUN_MAX_PAGES} pages, and its remaining rows cannot be reconciled`,
        );
      }
      limit = Math.min(limit * 2, remaining, widest);
      continue;
    }
    remaining = undefined;
    limit = pageSize;
    yield rows;
    if (after === undefined && atMost !== undefined && atMost <= pageSize) return;
    const last = rows[rows.length - 1]?.id;
    if (last === undefined || last === null || last === '') {
      throw new Error(
        `[sharing-rule] a page of '${object}' ended on a row with no id, so the keyset read cannot continue ` +
          'and its remaining rows cannot be reconciled',
      );
    }
    if (after !== undefined && String(last) === String(after)) {
      throw new Error(
        `[sharing-rule] a page of '${object}' ended on the id it was read after, so the keyset read is not ` +
          'advancing and its remaining rows cannot be reconciled',
      );
    }
    after = last;
    if (leading !== undefined) afterLeading = rows[rows.length - 1]![leading];
  }
}

/**
 * Every row of `object` that `filter` matches, read in keyset pages of
 * {@link keysetPageSize} rows ({@link keysetPages}); `fields` must
 * name `id`. All or nothing: a page that fails to read rejects the whole read
 * with that page's error, and the rows read before it are never answered, so
 * no caller can act on a truncated set as if it were the whole one. It
 * holds them all, so it is for a filter that bounds its answer.
 */
export async function readEveryKeysetPage(
  port: KeysetReadPort,
  object: string,
  filter: Record<string, unknown>,
  fields: string[],
  atMost?: number,
  leading?: string,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for await (const rows of keysetPages(port, object, filter, fields, atMost, leading)) out.push(...rows);
  return out;
}

/**
 * `rows` in order, cut into groups whose `pairsOf` adds up to at most
 * {@link RECONCILE_GROUP_PAIRS}. A row wider than that is a group of its own:
 * one record's recipients are never split.
 */
export function* pairGroups<T>(rows: readonly T[], pairsOf: (row: T) => number): Generator<T[]> {
  let group: T[] = [];
  let pairs = 0;
  for (const row of rows) {
    const width = pairsOf(row);
    if (group.length > 0 && pairs + width > RECONCILE_GROUP_PAIRS) {
      yield group;
      group = [];
      pairs = 0;
    }
    group.push(row);
    pairs += width;
  }
  if (group.length > 0) yield group;
}

/**
 * The grants under `scope` on the records `ids` of `object`: one group's
 * current side, `pairs` wide on the desired one. It names the object, asks for
 * the group's whole width at once and orders by record, so that a database
 * answers it from its index on (object, record). In `id` order PostgreSQL walks
 * the primary key of the whole table for each page of it, and MySQL every grant
 * of the rule.
 */
export function readGroupGrants(
  port: KeysetReadPort,
  scope: Record<string, unknown>,
  object: string,
  ids: readonly string[],
  pairs: number,
  fields: string[],
): Promise<Record<string, unknown>[]> {
  return readEveryKeysetPage(
    { ...port, pageSize: Math.max(keysetPageSize(port), pairs + 1) },
    'sys_record_share',
    { ...scope, object_name: object, record_id: { $in: [...ids] } },
    fields,
    undefined,
    'record_id',
  );
}

/** The engine's declared client errors for a query it can never run. */
const CRITERIA_REFUSAL_CODES: ReadonlySet<string> = new Set(['INVALID_FILTER', 'INVALID_FIELD']);

/** Columns every object carries whether or not its field map declares them. */
const ALWAYS_PRESENT_COLUMNS: ReadonlySet<string> = new Set(['id', 'created_at', 'updated_at']);

/** The combinators whose members are conditions in their own right. */
const COMBINATORS: ReadonlySet<string> = new Set(['$and', '$or', '$not']);

/**
 * The field names a filter names, a dotted path by its first segment. Only
 * the combinators are descended; any other `$` key is an operator whose value
 * is a comparand, not a condition, so nothing inside it is read as a name.
 */
export function filterFieldNames(filter: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(filter)) {
    for (const member of filter) filterFieldNames(member, out);
    return out;
  }
  if (!filter || typeof filter !== 'object') return out;
  for (const [key, value] of Object.entries(filter as Record<string, unknown>)) {
    if (COMBINATORS.has(key)) filterFieldNames(value, out);
    else if (!key.startsWith('$')) out.add(key.split('.')[0]);
  }
  return out;
}

/** The operators whose single comparand the declared-type verdicts judge. */
const SCALAR_COMPARAND_OPERATORS: ReadonlySet<string> = new Set(NUMBER_COMPARAND_DOOR_SCALAR_OPERATORS);

/** The list operators each of whose members the declared-type verdicts judge. */
const LIST_COMPARAND_OPERATORS: ReadonlySet<string> = new Set(NUMBER_COMPARAND_DOOR_LIST_OPERATORS);

function isConditionNode(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

/** Does this pure spec check refuse? Only its own envelope (`INVALID_FILTER`) is a refusal. */
function specCheckRefuses(check: () => void): boolean {
  try {
    check();
    return false;
  } catch (err) {
    return (err as { code?: unknown } | null)?.code === 'INVALID_FILTER';
  }
}

/** The slice of a field definition the declared-type checks read: its `type`, and a formula's `returnType`. */
function declaredMetaOf(def: unknown): { type: string; returnType?: string } | undefined {
  if (!isConditionNode(def) || typeof def.type !== 'string') return undefined;
  return typeof def.returnType === 'string' ? { type: def.type, returnType: def.returnType } : { type: def.type };
}

/** The declared-type verdict for one comparand of one field, or `undefined` when no verdict judges the field. */
function declaredTypeJudge(def: unknown): ((comparand: unknown) => boolean) | undefined {
  const meta = declaredMetaOf(def);
  if (!meta) return undefined;
  if (numberComparandFieldVerdict(meta) === 'judged') {
    return (comparand) => numberComparandDoorVerdict(meta, comparand).verdict === 'door-refusal';
  }
  if (booleanComparandFieldVerdict(meta) === 'judged') {
    return (comparand) => booleanComparandDoorVerdict(meta, comparand).verdict === 'door-refusal';
  }
  return undefined;
}

/** One field entry (`{ amount: SPEC }`), judged at every position a declared-type verdict reads. */
function fieldEntryRefused(judge: (comparand: unknown) => boolean, spec: unknown): boolean {
  if (!isConditionNode(spec)) return judge(spec);
  const ops = Object.keys(spec);
  if (!ops.some((op) => op.startsWith('$')) || typeof spec.$field === 'string') return false;
  for (const op of ops) {
    const comparand = spec[op];
    if (SCALAR_COMPARAND_OPERATORS.has(op)) {
      if (judge(comparand)) return true;
    } else if (LIST_COMPARAND_OPERATORS.has(op) && Array.isArray(comparand) && comparand.some(judge)) {
      return true;
    }
  }
  return false;
}

/** The declared-type verdicts over a condition: combinators descended, other `$` keys and dotted paths skipped. */
function declaredTypeRefused(declared: Record<string, unknown>, node: unknown, depth = 0): boolean {
  if (depth > 32 || !isConditionNode(node)) return false;
  for (const [key, value] of Object.entries(node)) {
    if (key === '$and' || key === '$or') {
      if (Array.isArray(value) && value.some((arm) => declaredTypeRefused(declared, arm, depth + 1))) return true;
    } else if (key === '$not') {
      if (declaredTypeRefused(declared, value, depth + 1)) return true;
    } else if (!key.startsWith('$') && !key.includes('.') && Object.prototype.hasOwnProperty.call(declared, key)) {
      const judge = declaredTypeJudge(declared[key]);
      if (judge && fieldEntryRefused(judge, value)) return true;
    }
  }
  return false;
}

/**
 * The text-operator declared-type check over a condition: a text operator
 * (`$contains`, `$startsWith`, ...) aimed at an undotted field whose declared
 * type can never hold a string, by the spec's `textOperatorDoorVerdict`.
 * `$and` / `$or` / `$not` are descended; any other `$` key and a dotted key
 * are not this check's, and an implicit-equality comparand names no operator.
 */
function textOperatorRefused(declared: Record<string, unknown>, node: unknown, depth = 0): boolean {
  if (depth > 32 || !isConditionNode(node)) return false;
  for (const [key, value] of Object.entries(node)) {
    if (key === '$and' || key === '$or') {
      if (Array.isArray(value) && value.some((arm) => textOperatorRefused(declared, arm, depth + 1))) return true;
    } else if (key === '$not') {
      if (textOperatorRefused(declared, value, depth + 1)) return true;
    } else if (!key.startsWith('$') && !key.includes('.') && Object.prototype.hasOwnProperty.call(declared, key)) {
      const meta = declaredMetaOf(declared[key]);
      if (!meta || textOperatorDoorVerdict(meta) !== 'door-refusal' || !isConditionNode(value)) continue;
      if (Object.keys(value).some((op) => isTextFilterOperator(op))) return true;
    }
  }
  return false;
}

/**
 * The dotted-head check over a condition: a dotted key (`'owner_id.name'`)
 * whose head field the spec's `classifyDottedFilterHead` judges (a relation,
 * a virtual or a single-scalar head; a path beneath one reaches nothing on any
 * backend). A head it leaves unjudged (structured, multi-valued, file, or not
 * in the field map) is not refused. `$and` / `$or` / `$not` are descended,
 * an array or a single condition alike; any other `$` key is skipped.
 */
function dottedHeadRefused(declared: Record<string, unknown>, node: unknown, depth = 0): boolean {
  if (depth > 32 || !isConditionNode(node)) return false;
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith('$')) {
      if (key !== '$and' && key !== '$or' && key !== '$not') continue;
      const arms: unknown[] = Array.isArray(value) ? value : [value];
      if (arms.some((arm) => dottedHeadRefused(declared, arm, depth + 1))) return true;
    } else if (key.includes('.')) {
      const head = key.split('.')[0];
      if (!Object.prototype.hasOwnProperty.call(declared, head)) continue;
      const def = declared[head];
      if (isConditionNode(def) && classifyDottedFilterHead(def as { type?: string; multiple?: boolean }) !== null) return true;
    }
  }
  return false;
}

/**
 * The virtual-field check over a condition: an undotted key naming a field
 * the spec's `isVirtualSearchField` judges virtual (computed on read, with no
 * stored column for a filter to reach). It is the engine's second verdict on
 * the field names, after the dotted-head one: a dotted key is that check's
 * alone, never this one's. `$and` / `$or` / `$not` are descended, an array or
 * a single condition alike; any other `$` key is skipped, and a field key's
 * value is not descended into.
 */
function virtualFieldRefused(declared: Record<string, unknown>, node: unknown, depth = 0): boolean {
  if (depth > 32 || !isConditionNode(node)) return false;
  for (const key of Object.keys(node)) {
    if (key.startsWith('$')) {
      if (key !== '$and' && key !== '$or' && key !== '$not') continue;
      const value = node[key];
      const arms: unknown[] = Array.isArray(value) ? value : [value];
      if (arms.some((arm) => virtualFieldRefused(declared, arm, depth + 1))) return true;
    } else if (!key.includes('.') && Object.prototype.hasOwnProperty.call(declared, key)) {
      const def = declared[key];
      if (isConditionNode(def) && isVirtualSearchField(def as { type?: string })) return true;
    }
  }
  return false;
}

/**
 * [ruling 7457114750, extending 7454950364] Does the service's own re-check refuse the
 * criteria? The pure checks `@objectstack/spec/data` declares for a filter,
 * the same ones the engine runs on every `where` before any driver call: the
 * comparand-shape face, the comparand-type face, the dotted-head
 * classification, the virtual-field check (an undotted filter on a field with
 * no stored column), the text-operator declared-type verdict, and the number
 * and boolean declared-type verdicts against the registered field map. Each is
 * a function of the criteria and the field map alone, so no outage can make
 * one refuse.
 *
 * Not among them, and so never confirmed here: a refusal only a driver gives
 * (an operator outside the protocol, a bare field reference), and a temporal
 * comparand the field's storage rule cannot read. The engine refuses the
 * latter before any driver call too, but no pure spec check judges it, so the
 * service cannot re-derive that verdict and the rule keeps its grants.
 */
function criteriaRefusedBySpec(criteria: unknown, declared: Record<string, unknown>): boolean {
  return (
    specCheckRefuses(() => assertListComparandShapes(criteria)) ||
    specCheckRefuses(() => normalizeFilterComparandTypes(criteria)) ||
    dottedHeadRefused(declared, criteria) ||
    virtualFieldRefused(declared, criteria) ||
    textOperatorRefused(declared, criteria) ||
    declaredTypeRefused(declared, criteria)
  );
}

/**
 * [ruling 7454950364] Is this criteria-read failure a verdict that the criteria
 * can never be read, rather than an outage? Only when BOTH hold:
 *
 * - the error is a declared client error: code `INVALID_FILTER` or
 *   `INVALID_FIELD` with status 400;
 * - the service can confirm it for itself: a field the criteria or the read's
 *   projection names is not among the object's registered fields, or the
 *   service's own re-check of the criteria with the spec's pure filter checks
 *   refuses it ({@link criteriaRefusedBySpec}).
 *
 * Anything short of that (another code or status, no schema to check or an
 * empty field map, every named field registered and no spec check refusing)
 * is read as an outage, and the caller revokes nothing. A criteria refused for
 * a temporal comparand is one such case: no pure spec check judges it, so it
 * stays unconfirmed and the rule keeps its grants.
 */
export function isConfirmedCriteriaRefusal(
  err: unknown,
  schema: unknown,
  criteria: unknown,
  fields: readonly string[],
): boolean {
  const e = err as { code?: unknown; status?: unknown; httpStatus?: unknown; statusCode?: unknown } | null;
  if (typeof e?.code !== 'string' || !CRITERIA_REFUSAL_CODES.has(e.code)) return false;
  if ((e.status ?? e.httpStatus ?? e.statusCode) !== 400) return false;
  const declared = (schema as { fields?: unknown } | null | undefined)?.fields;
  // An empty field map confirms nothing, exactly as an absent one.
  if (!declared || typeof declared !== 'object' || Object.keys(declared).length === 0) return false;
  return criteriaRefusedBySpec(criteria, declared as Record<string, unknown>) || namesUndeclaredField(schema, criteria, fields);
}

/**
 * Do the criteria, or `fields`, name a field that `schema` does not register? A read
 * by them can reach the database and be refused there, which ends a transaction on
 * PostgreSQL, so inside one it wants a savepoint.
 */
export function namesUndeclaredField(schema: unknown, criteria: unknown, fields: readonly string[]): boolean {
  const declared = (schema as { fields?: unknown } | null | undefined)?.fields ?? {};
  return [...filterFieldNames(criteria), ...fields].some(
    (name) => !ALWAYS_PRESENT_COLUMNS.has(name) && !Object.prototype.hasOwnProperty.call(declared, name),
  );
}

function organizationOf(row: Record<string, unknown>, column: string): string | undefined {
  const value = row[column];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

const recordKey = (organization: string, recordId: string): string => `${organization}::${recordId}`;

const keyOf = (organization: string, recordId: string, recipientId: string): string =>
  `${recordKey(organization, recordId)}::${recipientId}`;

/** A read failed: said once, then rethrown. Never read as "matches nothing". */
class DeclaredRuleReadFailed extends Error {
  constructor(readonly readError: unknown, readonly object?: string) {
    super((readError as any)?.message ?? String(readError));
    this.name = 'DeclaredRuleReadFailed';
  }
}

/**
 * The tenant column of the object `projections` share, when one pass across
 * their organizations applies: each is served in an organization, and the engine
 * describes an object that has the column. `null` otherwise.
 */
export function tenantColumnAcross(
  getSchema: DeclaredRuleReconcilePort['getSchema'],
  projections: readonly SharingRuleRow[],
): string | null {
  if (projections.length === 0 || typeof getSchema !== 'function') return null;
  if (projections.some((p) => typeof p.organization_id !== 'string' || p.organization_id === '')) return null;
  const schema = getSchema(projections[0].object_name);
  return (schema ? resolveTenantFieldName(schema) : null) || null;
}

export async function reconcileDeclaredRuleAcrossOrganizations(
  port: DeclaredRuleReconcilePort,
  projections: readonly SharingRuleRow[],
  options: { half?: DeclaredRuleReconcileHalf } = {},
): Promise<DeclaredRuleReconcileResult | null> {
  const half = options.half ?? 'both';
  const tenantColumn = tenantColumnAcross(port.getSchema, projections);
  if (!tenantColumn) return null;
  const first = projections[0];
  const byOrganization = new Map<string, SharingRuleRow>();
  for (const projection of projections) byOrganization.set(String(projection.organization_id), projection);

  const failed = new Map<string, unknown>();
  const result: DeclaredRuleReconcileResult = {
    matchedRecords: 0, expandedUsers: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0,
    skipped: 0, changedDuringPass: 0,
  };
  // An inactive or inert projection is owed nothing: every grant it holds goes.
  // `let`: a confirmed criteria refusal makes the rule owed nothing mid-pass.
  let grantsOwed = first.active && !port.isInert(first);
  const fieldRule = first.recipient_type === 'field';
  const { byCompany } = port;
  /** The columns of a matched row that say who it is shared with. */
  const recipientFields = fieldRule ? [first.recipient_id] : byCompany?.fields ?? [];
  const recordFields = ['id', tenantColumn, ...recipientFields];
  const criteria = (first.criteria ?? {}) as Record<string, unknown>;
  // One organization served: every read is scoped to it.
  const only = byOrganization.size === 1 ? [...byOrganization.keys()][0] : undefined;
  const sweepFilter = only === undefined ? criteria : { $and: [criteria, { [tenantColumn]: only }] };
  const grantScope: Record<string, unknown> = { ...port.grantFilter, source: 'rule', source_id: first.id };
  if (only !== undefined) grantScope.organization_id = only;
  const served = (organization: string | undefined): organization is string =>
    organization !== undefined && byOrganization.has(organization) && !failed.has(organization);

  const expansions = new Map<string, (row: Record<string, unknown>) => ReadonlySet<string>>();
  /** Whom `row` is shared with in `organization`; `null` once the expansion failed there. */
  async function recipientsFor(organization: string, row: Record<string, unknown>): Promise<ReadonlySet<string> | null> {
    const projection = byOrganization.get(organization)!;
    if (fieldRule) return new Set(port.recipientsOnRow(projection, row));
    let expanded = expansions.get(organization);
    if (!expanded) {
      try {
        if (byCompany) {
          expanded = await byCompany.read(projection);
        } else {
          const everyone = new Set(await port.expandRecipient(projection));
          expanded = () => everyone;
        }
      } catch (err) {
        failed.set(organization, err);
        return null;
      }
      if (expansions.size >= EXPANSION_CACHE_LIMIT) expansions.clear();
      expansions.set(organization, expanded);
    }
    return expanded(row);
  }

  /** The rows `read` answers; a failure is marked as a failed read of `object`. */
  async function reading(object: string, read: Promise<Record<string, unknown>[]>): Promise<Record<string, unknown>[]> {
    try {
      return await read;
    } catch (err) {
      if (err instanceof DeclaredRuleReconcileStopped) throw err;
      throw new DeclaredRuleReadFailed(err, object);
    }
  }

  /** The recipients of each of `rows` (reads of the rule's object), by {@link recordKey}. */
  async function owed(rows: Record<string, unknown>[]): Promise<Map<string, Owed>> {
    const out = new Map<string, Owed>();
    if (!grantsOwed) return out;
    for (const row of rows) {
      const organization = organizationOf(row, tenantColumn!);
      if (!served(organization) || row.id == null || String(row.id) === '') continue;
      const recipients = await recipientsFor(organization, row);
      const recordId = String(row.id);
      if (recipients) out.set(recordKey(organization, recordId), { organization, recordId, recipients });
    }
    return out;
  }

  /** What the records `ids` are owed now, read afresh; the rows read beside it. */
  async function owedNow(ids: string[]): Promise<{ owes: Map<string, Owed>; rows: Record<string, unknown>[] }> {
    const rows = grantsOwed
      ? await reading(
          first.object_name,
          readEveryKeysetPage(port, first.object_name, { $and: [criteria, { id: { $in: ids } }] }, recordFields, ids.length),
        )
      : [];
    return { owes: await owed(rows), rows };
  }

  /** Grant rows gathered per grant, those of an organization not served left out. */
  function heldGrants(rows: readonly Record<string, unknown>[]): Map<string, Current> {
    const current = new Map<string, Current>();
    for (const row of rows) {
      const organization = organizationOf(row, 'organization_id');
      if (!served(organization) || row.record_id == null) continue;
      const recordId = String(row.record_id);
      const recipientId = String(row.recipient_id);
      const key = keyOf(organization, recordId, recipientId);
      const accessLevel = normalizeStoredAccessLevel(row.access_level);
      const held = current.get(key);
      if (held) {
        held.ids.push(String(row.id));
        if (rank(accessLevel) > rank(held.accessLevel)) held.accessLevel = accessLevel;
      } else {
        current.set(key, { ids: [String(row.id)], organization, recordId, recipientId, accessLevel });
      }
    }
    return current;
  }

  /**
   * Write `revokes`, then `writes`, organization by organization; an error ends
   * that organization's work only. Answers the grants it wrote to.
   */
  async function apply(revokes: readonly Current[], writes: readonly Write[]): Promise<Desired[]> {
    const acted: Desired[] = [];
    const work = new Map<string, { revokes: Current[]; writes: Write[] }>();
    const workOf = (organization: string) => {
      let w = work.get(organization);
      if (!w) work.set(organization, (w = { revokes: [], writes: [] }));
      return w;
    };
    for (const r of revokes) workOf(r.organization).revokes.push(r);
    for (const w of writes) workOf(w.organization).writes.push(w);
    for (const [organization, w] of work) {
      stopIfAsked(port);
      if (failed.has(organization)) continue;
      const projection = byOrganization.get(organization)!;
      try {
        for (const r of w.revokes) {
          for (const id of r.ids) await port.revoke(id);
          result.grantsRevoked += 1;
          acted.push(r);
        }
        for (const g of w.writes) {
          if (g.lowers && port.lower) {
            await port.lower(g.lowers, projection.access_level);
            acted.push(g);
            result.grantsUpdated += 1;
            continue;
          }
          const outcome = await port.grant(projection, g.recordId, g.recipientId);
          acted.push(g);
          if (outcome === 'granted') {
            if (g.update) result.grantsUpdated += 1;
            else result.grantsCreated += 1;
          } else if (outcome === 'refused') result.grantsRefused += 1;
          else result.skipped += 1;
        }
      } catch (err) {
        if (err instanceof DeclaredRuleReconcileStopped) throw err;
        failed.set(organization, err);
      }
    }
    return acted;
  }

  const isOwed = (owes: ReadonlyMap<string, Owed>, grant: Desired): boolean =>
    owes.get(recordKey(grant.organization, grant.recordId))?.recipients.has(grant.recipientId) ?? false;

  /**
   * What the records `ids`, on which the grants `current` stand, are owed now,
   * and the rows read beside it. The people of an organization are read once and kept,
   * so where they do not name the holder of a grant on a record that is owed,
   * they are read again: a grant is withdrawn only on people read after it.
   */
  async function owedBeside(
    current: readonly Current[],
    ids: string[],
  ): Promise<{ owes: Map<string, Owed>; rows: Record<string, unknown>[] }> {
    const { owes, rows } = await owedNow(ids);
    if (fieldRule) return { owes, rows };
    const unnamed = new Set(current
      .filter((have) => owes.has(recordKey(have.organization, have.recordId)) && !isOwed(owes, have))
      .map((have) => have.organization));
    if (unnamed.size === 0) return { owes, rows };
    for (const organization of unnamed) expansions.delete(organization);
    return { owes: await owed(rows), rows };
  }

  /**
   * Revoke or lower the grants among `rows` the rule no longer warrants.
   * Answers the ones it lowered through {@link DeclaredRuleReconcilePort.grant}.
   */
  async function narrow(rows: readonly Record<string, unknown>[]): Promise<Desired[]> {
    const current = [...heldGrants(rows).values()];
    if (current.length === 0) return [];
    const { owes } = await owedBeside(current, [...new Set(current.map((have) => have.recordId))]);
    // An organization whose expansion just failed is owed an unknown set: `apply` skips it.
    const revokes = current.filter((have) => !isOwed(owes, have));
    const lowers = current
      .filter((have) => isOwed(owes, have) && rank(first.access_level) < rank(have.accessLevel))
      .map((have) => ({ ...have, update: true, lowers: have.ids }));
    await apply(revokes, lowers);
    return port.lower ? [] : lowers;
  }

  async function revokeHalf(): Promise<void> {
    // Every grant the rule holds, page by page.
    try {
      for await (const page of keysetPages(port, 'sys_record_share', grantScope, GRANT_FIELDS)) {
        const lowered = await narrow(page);
        if (lowered.length === 0) continue;
        const { owes } = await owedNow([...new Set(lowered.map((g) => g.recordId))]);
        const changed = [...new Set(lowered.filter((g) => !isOwed(owes, g)).map((g) => g.recordId))];
        if (changed.length === 0) continue;
        result.changedDuringPass += changed.length;
        const again = { ...grantScope, record_id: { $in: changed } };
        for await (const rows of keysetPages(port, 'sys_record_share', again, GRANT_FIELDS)) await narrow(rows);
      }
    } catch (err) {
      if (err instanceof DeclaredRuleReconcileStopped || err instanceof DeclaredRuleReadFailed) throw err;
      throw new DeclaredRuleReadFailed(err, 'sys_record_share');
    }
  }

  /**
   * Reconcile the records `ids`, owed about `pairs` grants, against fresh
   * reads: their current grants first, then the records. Answers the ids it
   * wrote to and the fresh rows.
   */
  async function settle(ids: string[], pairs: number): Promise<{ acted: Set<string>; rows: Record<string, unknown>[] }> {
    const current = heldGrants(await reading(
      'sys_record_share', readGroupGrants(port, grantScope, first.object_name, ids, pairs, GRANT_FIELDS),
    ));
    const { owes, rows } = await owedBeside([...current.values()], ids);
    const revokes = [...current.values()].filter((have) => !isOwed(owes, have));
    const writes: Write[] = [];
    for (const { organization, recordId, recipients } of owes.values()) {
      for (const recipientId of recipients) {
        const have = current.get(keyOf(organization, recordId, recipientId));
        if (have && have.ids.length === 1 && have.accessLevel === first.access_level) continue;
        writes.push({ organization, recordId, recipientId, update: have !== undefined });
      }
    }
    const acted = await apply(revokes, writes);
    return { acted: new Set(acted.map((g) => g.recordId)), rows };
  }

  /** One group: settle it, then settle what it wrote to once more. */
  async function settleGroup(ids: string[], pairs: number): Promise<Record<string, unknown>[]> {
    const { acted, rows } = await settle(ids, pairs);
    if (acted.size > 0) {
      const again = await settle([...acted], pairs);
      result.changedDuringPass += again.acted.size;
    }
    return rows;
  }

  /** What a row says about the rule, for comparing a page read with a fresh one. */
  const signature = (row: Record<string, unknown>): string =>
    `${String(row[tenantColumn!] ?? '')}::${recipientFields.map((field) => JSON.stringify(row[field] ?? null)).join()}`;

  /** Recipients of one page's records, distinct within the page. */
  function recipientsOnPage(page: Iterable<Owed>): number {
    const users = new Set<string>();
    const wide = new Map<string, number>();
    for (const { organization, recipients } of page) {
      if (recipientFields.length > 0) for (const user of recipients) users.add(`${organization}::${user}`);
      else wide.set(organization, recipients.size);
    }
    return users.size + [...wide.values()].reduce((sum, size) => sum + size, 0);
  }

  /**
   * Every record up to `recordId` is settled. Not said any more once an
   * organization failed: its records from there on are not settled, and the pass
   * that goes on has to reach them.
   */
  async function settledThrough(recordId: string): Promise<void> {
    if (failed.size === 0) await port.place?.settled(recordId, result.changedDuringPass);
  }

  async function grantHalf(): Promise<void> {
    // Every record the rule matches, page by page, after the place a stopped pass reached.
    const after = port.place?.after;
    const filter = after === undefined ? sweepFilter : { $and: [sweepFilter, { id: { $gt: after } }] };
    try {
      for await (const page of keysetPages(port, first.object_name, filter, recordFields)) {
        const snapshot = new Map(page.map((row) => [String(row.id), signature(row)]));
        const owes = [...(await owed(page)).values()];
        result.expandedUsers += recipientsOnPage(owes);
        for (const group of pairGroups(owes, (o) => o.recipients.size)) {
          const ids = group.map((o) => o.recordId);
          const fresh = await settleGroup(ids, group.reduce((sum, o) => sum + o.recipients.size, 0));
          result.matchedRecords += fresh.length;
          const now = new Map(fresh.map((row) => [String(row.id), signature(row)]));
          for (const id of ids) if (now.get(id) !== snapshot.get(id)) result.changedDuringPass += 1;
          await settledThrough(ids[ids.length - 1]!);
        }
        // The records after the last group are owed to nobody.
        const last = page[page.length - 1]?.id;
        if (last != null && last !== '' && String(last) !== owes[owes.length - 1]?.recordId) await settledThrough(String(last));
      }
    } catch (err) {
      if (err instanceof DeclaredRuleReconcileStopped || err instanceof DeclaredRuleReadFailed) throw err;
      throw new DeclaredRuleReadFailed(err, first.object_name);
    }
  }

  try {
    try {
      if (half !== 'grant') await revokeHalf();
      if (half !== 'revoke' && grantsOwed) await grantHalf();
    } catch (err) {
      // [ruling 7454950364] A read of the rule's object that the engine refuses
      // with a declared client error, confirmed against the object's registered
      // fields, is a verdict on the criteria, not an outage: the rule matches
      // nothing, so every grant it holds is revoked, whichever half was asked
      // for. Any other read failure falls through and revokes nothing more.
      if (
        !(err instanceof DeclaredRuleReadFailed) || err.object !== first.object_name || !grantsOwed ||
        !isConfirmedCriteriaRefusal(err.readError, port.getSchema?.(first.object_name), criteria, recordFields)
      ) throw err;
      port.reportCriteriaRefused?.(first, err.readError);
      grantsOwed = false;
      await revokeHalf();
    }
  } catch (err) {
    if (err instanceof DeclaredRuleReadFailed) {
      port.warn(
        '[sharing-rule] declared rule reconcile read failed — the pass stopped there and revoked nothing on the ' +
          'strength of it; grants it had not reached are unchanged',
        { rule: first.name, half, error: err.message },
      );
      throw err.readError;
    }
    throw err;
  }

  if (failed.size > 0) {
    const named = [...failed.entries()].slice(0, FAILED_ORGANIZATIONS_NAMED);
    port.warn(
      '[sharing-rule] declared rule not reconciled in some organizations — every other organization was; the ' +
        'failed ones keep the grants they had until a later pass succeeds there',
      {
        rule: first.name,
        failedOrganizations: failed.size,
        organizations: projections.length,
        failures: named.map(([organization, err]) => ({ organization, error: (err as any)?.message ?? String(err) })),
      },
    );
    throw named[0][1];
  }
  return result;
}
