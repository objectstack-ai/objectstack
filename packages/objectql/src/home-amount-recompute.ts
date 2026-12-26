// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 D5, D7 parameter 1, Open item 8] The explicit recompute of stored
 * home amounts — `os migrate recompute-home-amounts`.
 *
 * ## Why it exists
 *
 * A write stores a `record`-mode amount converted into the organization's home
 * currency, with the rate it used (`home-amount-projection.ts`). A corrected
 * rate row does not, on its own, rewrite what was stored: D5 says it reaches
 * stored rows only through "an explicit recompute operation". This is that
 * operation. It also fills a home field added to an object that already holds
 * rows, whose stored rows were never converted.
 *
 * ## The write's own computation, never a copy
 *
 * Every number here comes from the code path a write runs:
 *
 * - The preview projects each stored row with {@link projectHomeAmounts} over
 *   the engine's own reads ({@link HomeAmountRecomputeEngine.homeAmountReadsFor}):
 *   the same rate-row rule (the latest `effective_date` on or before the
 *   document date, in the row's organization), the same exact division and
 *   single rounding, the same same-currency rule, and the same calendar day of
 *   a `datetime` document date in the organization's `localization.timezone`.
 * - The apply writes through `engine.update` with the home field in the
 *   payload. A payload that touches the home field makes the write project
 *   the row again, over the stored row, and the value the write computes is
 *   the one stored — so a recomputed row holds exactly what a fresh write of
 *   the same row would store.
 *
 * Each organization is converted into its OWN home currency at its OWN rates,
 * because the organization is the row's (`organization_id`), and the report
 * counts per organization.
 *
 * ## Which rows it lists and skips (parameter 1)
 *
 * Parameter 1 reports and skips a row whose historical rate is missing, and
 * applies the rest. A skipped row is never written: its home amount and rate
 * stay as stored, and no fallback (a rate of 1, a later rate, a zero) is put in
 * their place. Seven reasons, each its own class with its own remedy:
 *
 * - `rate_missing` — no rate row for the currency is in force on the document
 *   date. Remedy: add the rate, re-run.
 * - `code_blank` — the amount holds a value beside a blank currency code (rows
 *   stored before the amount was switched to `record` mode; ruling 6492000994,
 *   letter B). There is no currency to convert from, so no rate can help.
 *   Remedy: `os migrate record-currency-codes --org`, one organization at a
 *   time, then re-run. That command refuses an unscoped run over the rows of
 *   more than one organization (Open item 13), and the report's
 *   per-organization `code_blank` count says which organizations owe codes.
 *   For an amount that follows its parent's code (ADR-0144 D2, amended) the
 *   code is the parent's: the run reads each row's parent through the
 *   `master_detail`, as a write reads it, and a row whose parent holds no
 *   code, or names none the run can read, is `code_blank`. Remedy: write the
 *   code on the parent record, which a first code over a blank one always
 *   may.
 * - `document_date_blank` — a foreign amount with no document date.
 * - `home_currency_unset` — the organization has no `localization.currency`.
 * - `unconvertible` — the code is not ISO 4217, or the amount or document
 *   date does not parse; the write's own validator refuses such a row.
 * - `rate_source_unusable` — the record the amount takes its rate from
 *   (`homeAmount.rateFrom`) is missing, stores no rate, or is in another
 *   currency or organization. Remedy: fix that record, or clear the lookup.
 * - `rate_source_loop` — the records take their rates from each other in a
 *   circle, so none of them has a rate of its own. A write sees only the
 *   record it names, so a circle of two or more is found here. Remedy: clear
 *   the lookup on the one that is the original.
 *
 * ## Records that take over another's rate (`homeAmount.rateFrom`)
 *
 * An amount whose lookup is filled takes the rate the named record holds AFTER
 * this run. So the walk converts every other amount first and then these, in
 * the order of their chains: a correction of a correction last. A dry run
 * writes nothing, and reads each named record as the run would leave it.
 *
 * Under `since` such an amount belongs to the window of the record its chain
 * ends at, the one whose document date picked the rate: the two are recomputed
 * together or not at all. One whose chain has no such end is in every window.
 *
 * Rows of ANOTHER object that take their rate from this one are not written.
 * The report names those objects and counts the amounts whose stored value no
 * longer matches ({@link HomeAmountRecomputeFollower}); while there is one, the
 * run is not complete, exactly as for a skipped row. A run over that object
 * brings them along.
 *
 * ## Open item 8: how a skipped row's gap stays visible
 *
 * `sum` over a home field silently ignores an empty home amount, so a skipped
 * row would make a consolidated total low with no sign of it once the report
 * scrolled away. This run keeps the gap visible three ways:
 *
 * 1. **The run is not complete while any row is skipped** (or the walk was
 *    truncated). {@link homeAmountRecomputeComplete} answers false, and the
 *    command exits non-zero, on a dry run as on an apply run, until a re-run
 *    skips nothing.
 * 2. **The applied run's audit entry carries the skipped rows**: their count
 *    per organization and reason, and each skipped row (record, field,
 *    reason, currency and date), so the gap outlives the terminal.
 * 3. **A skipped row is never written**, so the run's report is reproducible:
 *    a dry run lists the same rows again until they are fixed, and the
 *    stored home amount of a never-converted row stays blank, never 0.
 *
 * ## `organizationId` (ruling 6670707546 item 3)
 *
 * `organizationId` limits the run to that organization's rows: the walk, the
 * write's reads and every `engine.update` run under `{ isSystem: true,
 * tenantId }`, and the walk also filters on the row's own `organization_id`,
 * because the system context narrows the driver only under a walled tenancy
 * posture. Without it the run covers every organization, each in its own home
 * currency: nothing here writes a value the caller chose, so there is nothing
 * to refuse.
 *
 * ## `--since`
 *
 * `since` filters on the DOCUMENT DATE (`homeAmount.rateDate`), the date that
 * picks the rate, read as the calendar day the write reads it as (a `datetime`
 * in the organization's timezone): a row is in the run when that day is on or
 * after `since`. A row with no document date is outside every `since` window.
 *
 * ## Writes
 *
 * Dry run unless `apply`. An apply writes only the rows whose stored home
 * amount or rate differs from the projection, and its payload carries only the
 * home field (the write sets the rate beside it): under `preserveAudit` with
 * the row's stored `updated_at`, as the other `os migrate` data runs that
 * rewrite a column do. Because it IS a write, what reads the home field moves
 * with it exactly as for a fresh write: stored formulas, parent summaries and,
 * where the audit writers are installed, one per-row `sys_audit_log` `update`
 * row for each row rewritten. ⚠️ `updated_at` does not move, so a consumer that
 * syncs incrementally by `updated_at` does not see a recomputed row
 * (`os migrate record-currency-codes` does move it).
 *
 * One run-level `sys_audit_log` entry records each applied run, beside those
 * per-row rows. A run an unclassified error ends (a page read or a rate read
 * that fails) still writes it, marked `aborted` with the counts it reached,
 * before the error is thrown on. A walk cut short by `maxRecords` is
 * `truncated`, and a truncated run is not complete. Idempotent: a second run
 * finds nothing to change.
 */

import { keysetWalk, type KeysetPageQuery } from '@objectstack/types';
import { objectNotFoundError, withTransientRetry, type RetryOptions } from '@objectstack/core';

import {
  documentDateOf,
  isHomeAmountRefusal,
  namedAmountOf,
  planHomeAmounts,
  projectHomeAmounts,
  readRateSources,
  takesOverRate,
  toScaledDecimal,
  EXCHANGE_RATE_MISSING_CODE,
  type HomeAmountPlanEntry,
  type HomeAmountReads,
  type HomeAmountServing,
  type HomeAmountWrite,
} from './home-amount-projection.js';
import {
  followParentCurrencyCodes,
  isRecordCurrencyBlank,
  PARENT_CODE_UNREAD,
  recordCurrencyInputOf,
  recordCurrencyPathOf,
} from './validation/record-currency-code.js';
import { isFederatedUnprovisionedInjectedColumn } from './federated-object.js';
import { rateFollowersIn, recomputeWriteContext } from './record-currency-parent-lock.js';
import { VALIDATION_FAILED_CODE } from './validation/record-validator.js';

/** Why a stored amount was listed and not written. */
export type HomeAmountSkipReason =
  | 'rate_missing'
  | 'code_blank'
  | 'document_date_blank'
  | 'home_currency_unset'
  | 'unconvertible'
  | 'rate_source_unusable'
  | 'rate_source_loop';

/** Every skip reason, in report order. */
export const HOME_AMOUNT_SKIP_REASONS: readonly HomeAmountSkipReason[] = [
  'rate_missing',
  'code_blank',
  'document_date_blank',
  'home_currency_unset',
  'unconvertible',
  'rate_source_unusable',
  'rate_source_loop',
];

/** One stored amount the run listed and did not write. */
export interface HomeAmountRecomputeSkip {
  recordId: string;
  organizationId: string | null;
  /** The `record`-mode amount field. */
  field: string;
  reason: HomeAmountSkipReason;
  /** The amount's currency, where it has one. */
  currency?: string;
  /** The document date read (`YYYY-MM-DD`), for `rate_missing`. */
  date?: string;
}

/** The stored and the recomputed values of one amount's two projected fields. */
export interface HomeAmountRecomputeChange {
  recordId: string;
  organizationId: string | null;
  field: string;
  from: { home: unknown; rate: unknown };
  to: { home: unknown; rate: unknown };
}

/** The counts of one organization. Each count is of amounts (a row times a declaration). */
export interface HomeAmountRecomputeOrganization {
  organizationId: string | null;
  /** The organization's home currency as the write reads it, or null when unset. */
  homeCurrency: string | null;
  /** Amounts examined: in the `since` window. */
  amounts: number;
  /** Stored home amount and rate already equal the projection. */
  unchanged: number;
  /** Stored home amount or rate differs from the projection. */
  changed: number;
  /** Rows written (an apply run). */
  written: number;
  skipped: Record<HomeAmountSkipReason, number>;
  /** Amounts left out because their document date is before `since`, or blank. */
  outsideSince: number;
}

export interface HomeAmountRecomputeFailure {
  recordId: string;
  error: string;
}

/** Amounts outside this run that take their rate from the amounts it recomputed (`homeAmount.rateFrom`). */
export interface HomeAmountRecomputeFollower {
  object: string;
  /** Its amounts, in declaration order. */
  fields: string[];
  /** The recomputed amount whose rate they take over. */
  from: string;
  /** How many of them store another home amount or rate than a write would now: recompute that object too. */
  behind: number;
}

/** Where the applied run's audit entry went. */
export type HomeAmountRecomputeAudit =
  | { written: true }
  | { written: false; reason: 'dry_run' | 'ledger_not_mounted' | 'refused'; error?: string };

export interface HomeAmountRecomputeReport {
  object: string;
  /** The organization the run was limited to, or null for every organization. */
  organizationId: string | null;
  /** The declarations recomputed: the amount, its code, the home and rate fields and the document date. */
  fields: Array<{ field: string; codeField: string; homeField: string; rateField: string; rateDateField: string; rateFrom?: string }>;
  /** The document-date floor, `YYYY-MM-DD`, or null for every row. */
  since: string | null;
  applied: boolean;
  scannedRecords: number;
  amounts: number;
  unchanged: number;
  changed: number;
  written: number;
  outsideSince: number;
  skippedTotal: number;
  skippedByReason: Record<HomeAmountSkipReason, number>;
  /** One entry per organization the walk met, ordered by id (null last). */
  organizations: HomeAmountRecomputeOrganization[];
  /** The amounts that change, up to `maxListed`. */
  changes: HomeAmountRecomputeChange[];
  changesTruncated: boolean;
  /** The amounts listed and skipped, up to `maxListed`. */
  skipped: HomeAmountRecomputeSkip[];
  skippedTruncated: boolean;
  /** Rows whose write failed after retries; the run continues past them. */
  failures: HomeAmountRecomputeFailure[];
  /** Amounts of other objects (or left out by `field`) that take their rate from these; empty when none does. */
  followers: HomeAmountRecomputeFollower[];
  /** The `maxRecords` cap cut the walk, or the count of {@link followers}, short. */
  truncated: boolean;
  audit: HomeAmountRecomputeAudit;
}

/**
 * The engine surface the recompute needs: the declaration, a read, the update
 * every write goes through, an insert for the audit entry, and the serving the
 * write-time projection reads through.
 */
export interface HomeAmountRecomputeEngine {
  getObject(name: string): { fields?: Record<string, unknown> } | undefined;
  find(object: string, options: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  update(object: string, data: Record<string, unknown>, options?: any): Promise<any>;
  insert(object: string, data: Record<string, unknown>, options?: any): Promise<any>;
  homeAmountReadsFor(context?: any): HomeAmountReads;
  /** Every served object by name, to find the amounts that take their rate from this one. Without it none is reported. */
  getConfigs?(): Record<string, unknown>;
}

export interface HomeAmountRecomputeLogger {
  info(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
}

export interface HomeAmountRecomputeOptions {
  /** The object whose stored rows are recomputed. */
  object: string;
  /** One `record`-mode amount declaring `homeAmount`; omitted, every declaration of the object. */
  field?: string;
  /** Only rows whose document date is on or after this calendar date (`YYYY-MM-DD`). */
  since?: string;
  /** Only this organization's rows; omitted, every organization's, each in its own home currency. */
  organizationId?: string;
  /** Write the changes. Omit for a read-only dry run. */
  apply?: boolean;
  /** Safety bound on rows read. */
  maxRecords?: number;
  /** How many changes and how many skipped amounts the report lists (each); the counts are always whole. */
  maxListed?: number;
  /** Names the caller in the audit entry (`os migrate recompute-home-amounts`). */
  source?: string;
  /** Retry policy for one row's update; defaults to the transient defaults. */
  retry?: RetryOptions;
}

const SCAN_PAGE_SIZE = 500;
const DEFAULT_MAX_LISTED = 100;
/** How many skipped rows and failures the audit entry carries, each. */
const AUDIT_MAX_LISTED = 1000;
const AUDIT_OBJECT = 'sys_audit_log';
/** Unscoped by design, the context every `os migrate` data run reads with: every organization's rows. */
const SYSTEM_CTX = { isSystem: true } as const;
/** The write keeps the row's own `updated_at`: the run changes only the two projected fields. */
const SYSTEM_PRESERVING_CTX = { isSystem: true, preserveAudit: true } as const;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

type RefusalError = Error & { code: string; status: number; httpStatus: number; field?: string };

function refusal(code: string, message: string, field?: string): RefusalError {
  const err = new Error(message) as RefusalError;
  err.code = code;
  err.status = 400;
  // …and `httpStatus`, the same number under ADR-0112 D5's spelling (the CLI `--json` envelope reads it).
  err.httpStatus = 400;
  if (field !== undefined) err.field = field;
  return err;
}

const zeroReasons = (): Record<HomeAmountSkipReason, number> => ({
  rate_missing: 0,
  code_blank: 0,
  document_date_blank: 0,
  home_currency_unset: 0,
  unconvertible: 0,
  rate_source_unusable: 0,
  rate_source_loop: 0,
});

/** Is `text` a real calendar date spelled `YYYY-MM-DD`? */
function isCalendarDate(text: string): boolean {
  if (!CALENDAR_DATE.test(text)) return false;
  const ms = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === text;
}

/**
 * The `since` refusal on its own: a value that is not a real `YYYY-MM-DD`
 * date throws `VALIDATION_FAILED` / 400. Pure — it reads no engine and no
 * row — so a door can judge `since` before it opens a database (the CLI does,
 * before its occupancy probe, its `--apply` prompt and its boot), and
 * {@link recomputeHomeAmounts} judges it again for every other caller. One
 * check, one envelope, owned here.
 */
export function assertHomeAmountRecomputeSince(since: string | undefined): void {
  if (since === undefined || isCalendarDate(since)) return;
  throw refusal(
    VALIDATION_FAILED_CODE,
    `[home-amount-recompute] since '${since}' is not a calendar date: give it as YYYY-MM-DD (for example 2026-01-01). `
      + 'It is compared with each row\'s document date. Refused before any row was read or written.',
  );
}

/**
 * The declarations to recompute, judged before any row is read: an unknown
 * object, an object declaring no home amount, a `field` that declares none,
 * and a malformed `since` are refused as a whole, on a dry run as on an apply.
 */
function resolvePlan(engine: HomeAmountRecomputeEngine, options: HomeAmountRecomputeOptions): HomeAmountPlanEntry[] {
  const { object, field, since } = options;
  const schema = engine.getObject(object);
  if (!schema) throw objectNotFoundError(object);
  assertHomeAmountRecomputeSince(since);
  const plan = planHomeAmounts(schema);
  if (plan.length === 0) {
    throw refusal(
      'INVALID_FIELD',
      `[home-amount-recompute] '${object}' declares no home amount: none of its currency fields declares `
        + `currencyConfig: { currencyMode: 'record', homeAmount: { field, rateDate, rateField } }, so it stores no `
        + 'converted amount to recompute. Refused before the walk read or wrote any row.',
    );
  }
  if (options.organizationId !== undefined) {
    if (options.organizationId.trim() === '') {
      throw refusal(
        VALIDATION_FAILED_CODE,
        '[home-amount-recompute] the organization id is blank: give the id of the organization whose rows are '
          + 'recomputed, or leave it out for every organization. Refused before any row was read or written.',
        'organizationId',
      );
    }
  }
  const entry = field === undefined ? undefined : plan.find((e) => e.amountField === field);
  const faulted = (entry ? [entry] : plan).find((e) => e.fault !== undefined);
  if (faulted && (entry || field === undefined)) {
    throw refusal(
      'INVALID_FIELD',
      `[home-amount-recompute] '${object}.${faulted.amountField}' cannot be converted into the home currency: ${faulted.fault}. `
        + `${faulted.remedy ?? 'Correct the declaration of the field'}, then run it again. Refused before the walk read or wrote any row.`,
      faulted.amountField,
    );
  }
  if (field === undefined) return plan;
  if (!entry) {
    throw refusal(
      'INVALID_FIELD',
      `[home-amount-recompute] '${object}.${field}' declares no home amount. The amounts of '${object}' that do: `
        + `${plan.map((e) => `'${e.amountField}'`).join(', ')}. Refused before the walk read or wrote any row.`,
      field,
    );
  }
  return [entry];
}

/** Do two stored numbers spell the same decimal (`71994.24`, `'71994.2400'`)? Both blank is the same. */
function sameStoredNumber(a: unknown, b: unknown): boolean {
  const blankA = a === undefined || a === null || a === '';
  const blankB = b === undefined || b === null || b === '';
  if (blankA || blankB) return blankA && blankB;
  const x = toScaledDecimal(a);
  const y = toScaledDecimal(b);
  if (x === undefined || y === undefined) return Object.is(a, b);
  const scale = Math.max(x.scale, y.scale);
  return x.digits * 10n ** BigInt(scale - x.scale) === y.digits * 10n ** BigInt(scale - y.scale);
}

/**
 * Recompute the stored home amounts of `options.object`.
 *
 * Dry run unless `options.apply` — a dry run writes nothing at all, so the
 * report can be reviewed before any row changes. Refusals before the walk:
 * an unknown object (`OBJECT_NOT_FOUND`), no home amount to recompute
 * (`INVALID_FIELD`), and a `since` that is not `YYYY-MM-DD`
 * (`VALIDATION_FAILED`).
 */
export async function recomputeHomeAmounts(
  engine: HomeAmountRecomputeEngine,
  logger: HomeAmountRecomputeLogger,
  options: HomeAmountRecomputeOptions,
): Promise<HomeAmountRecomputeReport> {
  const apply = options.apply === true;
  const { object } = options;
  const plan = resolvePlan(engine, options);
  const since = options.since ?? null;
  const maxListed = options.maxListed ?? DEFAULT_MAX_LISTED;
  const schema = engine.getObject(object);
  const declared = schema?.fields ?? {};

  const organizationScope = options.organizationId;
  // [ruling 6670707546 item 3] A limited run reads and writes as that organization.
  const scopedCtx = organizationScope !== undefined ? { ...SYSTEM_CTX, tenantId: organizationScope } : { ...SYSTEM_CTX };
  const scopedPreservingCtx = organizationScope !== undefined
    ? { ...SYSTEM_PRESERVING_CTX, tenantId: organizationScope }
    : { ...SYSTEM_PRESERVING_CTX };

  const report: HomeAmountRecomputeReport = {
    object,
    organizationId: organizationScope ?? null,
    fields: plan.map((e) => ({
      field: e.amountField,
      codeField: e.codeField,
      homeField: e.homeField,
      rateField: e.rateField,
      rateDateField: e.rateDateField,
      ...(e.rateFrom ? { rateFrom: `${e.rateFrom.via}.${e.rateFrom.amount}` } : {}),
    })),
    since,
    applied: apply,
    scannedRecords: 0,
    amounts: 0,
    unchanged: 0,
    changed: 0,
    written: 0,
    outsideSince: 0,
    skippedTotal: 0,
    skippedByReason: zeroReasons(),
    organizations: [],
    changes: [],
    changesTruncated: false,
    skipped: [],
    skippedTruncated: false,
    failures: [],
    followers: [],
    truncated: false,
    audit: { written: false, reason: 'dry_run' },
  };
  // Every skipped amount, for the audit entry (capped there), kept apart from the report's own cap.
  const auditSkips: HomeAmountRecomputeSkip[] = [];
  const organizations = new Map<string, HomeAmountRecomputeOrganization>();

  const columns = new Set<string>(['id']);
  // The organization a write converts the row under, and the stamp the apply keeps. A federated
  // object's injected columns are not provisioned, so neither is read there: its rows convert
  // under the caller's organization, as its writes do, and the apply sends no stamp.
  for (const name of ['organization_id', 'updated_at']) {
    if (name in declared && !isFederatedUnprovisionedInjectedColumn(schema, name)) columns.add(name);
  }
  // [ADR-0144 D2, amended] An amount that follows its parent's code reads the master_detail column,
  // never the dotted pointer (the read door refuses a dotted projection): the parent's code is laid
  // on each row of a page below, from one parent read per page, as a write lays it.
  for (const e of plan) {
    for (const name of [e.amountField, recordCurrencyInputOf(e), e.rateDateField, e.homeField, e.rateField]) columns.add(name);
    if (e.rateFrom) columns.add(e.rateFrom.via);
  }
  // A limited run needs the column it is limited by: an object that stores none has rows of no organization.
  if (organizationScope !== undefined && !columns.has('organization_id')) {
    throw refusal(
      'INVALID_FIELD',
      `[home-amount-recompute] '${object}' stores no organization_id, so its rows belong to no organization `
        + `and cannot be limited to '${organizationScope}': run it without an organization. `
        + 'Refused before the walk read or wrote any row.',
      'organization_id',
    );
  }

  // Seek by `id`: this run's claim is about EVERY stored row, which an offset walk cannot promise.
  // A limited walk filters on the row's own organization as well as reading as it: the context
  // narrows the driver only under a walled posture.
  const walk = keysetWalk<Record<string, unknown>>(
    (q: KeysetPageQuery) => engine.find(object, { ...q, fields: [...columns], context: { ...scopedCtx } }),
    {
      pageSize: SCAN_PAGE_SIZE,
      max: options.maxRecords ?? 100_000,
      ...(organizationScope !== undefined ? { where: { organization_id: organizationScope } } : {}),
    },
  );

  /** The rows written: one written twice (two amounts, at two steps of the chains) counts once. */
  const rewritten = new Set<string>();
  // Convert `entries` of one stored row and write what differs.
  const convert = async (
    row: Record<string, unknown>,
    entries: readonly HomeAmountPlanEntry[],
    serving: HomeAmountServing,
    organizationId: string | null,
    looped = false,
  ): Promise<void> => {
    const { id } = row;
    const recordId = String(id);
    const org = await organizationEntry(organizations, serving, organizationId);
    const patch: Record<string, unknown> = {};
    for (const entry of entries) {
      report.amounts++;
      org.amounts++;
      const skip = (reason: HomeAmountSkipReason, extra: { currency?: string; date?: string } = {}) => {
        report.skippedTotal++;
        report.skippedByReason[reason]++;
        org.skipped[reason]++;
        const item: HomeAmountRecomputeSkip = { recordId, organizationId, field: entry.amountField, reason, ...extra };
        if (report.skipped.length < maxListed) report.skipped.push(item);
        else report.skippedTruncated = true;
        if (auditSkips.length < AUDIT_MAX_LISTED) auditSkips.push(item);
      };

      // A blank code beside an amount is its own class: there is no currency to convert from
      // (the projection leaves such an entry out, so the code-blank refusal can answer instead).
      // A row whose parent the run cannot read has no code to convert from either.
      if (!isRecordCurrencyBlank(row[entry.amountField])
        && (isRecordCurrencyBlank(row[entry.codeField]) || row[entry.codeField] === PARENT_CODE_UNREAD)) {
        skip('code_blank');
        continue;
      }

      if (looped && !isRecordCurrencyBlank(row[entry.amountField])) {
        skip('rate_source_loop');
        continue;
      }

      let projected: Record<string, unknown>;
      try {
        projected = await projectHomeAmounts([entry], row, serving, {
          object,
          operation: 'update',
          organizationId: organizationId ?? undefined,
          recordId,
        });
      } catch (err) {
        const code = (err as { code?: unknown })?.code;
        const currency = typeof row[entry.codeField] === 'string' ? (row[entry.codeField] as string).trim() : undefined;
        if (isHomeAmountRefusal(err)) {
          if (code === EXCHANGE_RATE_MISSING_CODE) {
            skip('rate_missing', { currency, date: (err as { date: string }).date });
          } else {
            skip('home_currency_unset', { currency });
          }
          continue;
        }
        if (code === VALIDATION_FAILED_CODE) {
          skip(takesOverRate(entry, row) ? 'rate_source_unusable' : 'document_date_blank', { currency });
          continue;
        }
        throw err;
      }
      // The projection leaves out an entry whose inputs the write's validator refuses.
      if (!(entry.homeField in projected)) {
        skip('unconvertible', typeof row[entry.codeField] === 'string' ? { currency: String(row[entry.codeField]) } : {});
        continue;
      }

      const to = { home: projected[entry.homeField], rate: projected[entry.rateField] };
      const from = { home: row[entry.homeField] ?? null, rate: row[entry.rateField] ?? null };
      if (sameStoredNumber(from.home, to.home) && sameStoredNumber(from.rate, to.rate)) {
        report.unchanged++;
        org.unchanged++;
        continue;
      }
      report.changed++;
      org.changed++;
      if (report.changes.length < maxListed) report.changes.push({ recordId, organizationId, field: entry.amountField, from, to });
      else report.changesTruncated = true;
      // The write recomputes over whatever the payload holds for the home field: the
      // projection the write runs is the value stored, never this preview's.
      patch[entry.homeField] = to.home;
    }

    if (!apply || Object.keys(patch).length === 0) return;
    try {
      await withTransientRetry(
        () => engine.update(
          object,
          {
            id,
            ...patch,
            ...(row.updated_at !== undefined && row.updated_at !== null ? { updated_at: row.updated_at } : {}),
          },
          { context: recomputeWriteContext(scopedPreservingCtx, object, id) },
        ),
        options.retry ?? {},
      );
      // Bumped AFTER the retry settles, never inside the retried closure.
      if (!rewritten.has(recordId)) {
        report.written++;
        org.written++;
      }
      rewritten.add(recordId);
    } catch (err) {
      // One row's failure must not abort the rest; a re-run revisits it, because it still differs.
      const message = (err as Error)?.message ?? String(err);
      logger.warn(`[home-amount-recompute] ${object} record ${recordId}: ${message}`);
      report.failures.push({ recordId, error: message });
    }
  };

  const outside = async (serving: HomeAmountServing, organizationId: string | null): Promise<void> => {
    report.outsideSince++;
    (await organizationEntry(organizations, serving, organizationId)).outsideSince++;
  };
  const inWindow = async (
    { entry, row }: { entry: HomeAmountPlanEntry; row: Record<string, unknown> },
    serving: HomeAmountServing,
    organizationId: string | null,
  ): Promise<boolean> => {
    if (since === null) return true;
    const day = isRecordCurrencyBlank(row[entry.rateDateField])
      ? undefined
      : documentDateOf(row[entry.rateDateField], entry.rateDateIsInstant ? await serving.timezone(organizationId ?? undefined) : undefined);
    return day !== undefined && day >= since;
  };

  // `serving`, reading each record this run converts as a dry run would leave it. An apply has written it already.
  const afterRun = ({ serving, organizationOf }: HomeAmountReads): HomeAmountServing => {
    const read = serving.parentRows;
    if (apply || !read) return serving;
    const view: HomeAmountServing = {
      ...serving,
      parentRows: async (target, ids, fields) => {
        const rows = await read(target, ids, fields);
        const entries = target === object ? plan.filter((e) => fields.includes(e.homeField) && fields.includes(e.rateField)) : [];
        if (entries.length === 0) return rows;
        const out = new Map(rows);
        for (const [id, stored] of rows) {
          if (stored === PARENT_CODE_UNREAD) continue;
          const organizationId = organizationOf(stored);
          let row = stored;
          for (const entry of entries) {
            const chain = await rateChainOf({ object, entry, row: stored }, serving);
            if (chain.looped || (chain.end && !(await inWindow(chain.end, serving, organizationId ?? null)))) continue;
            const projected = await projectedOrRefused(entry, stored, view, { object, operation: 'update', organizationId, recordId: id });
            // A row the run skips keeps what it stores.
            if (projected) row = { ...row, ...projected };
          }
          out.set(id, row);
        }
        return out;
      },
    };
    return view;
  };

  // The amounts whose rate is another record's, the shortest chain first: each finds the record it names converted.
  const convertFollowers = async (followers: ReadonlyArray<{ row: Record<string, unknown>; entry: HomeAmountPlanEntry }>): Promise<void> => {
    const { serving, organizationOf } = engine.homeAmountReadsFor({ ...scopedCtx });
    await readRateSources(plan, followers.map((f) => f.row), serving);
    const steps = new Map<number, Map<string, { row: Record<string, unknown>; entries: HomeAmountPlanEntry[]; looped: boolean }>>();
    for (const { row, entry } of followers) {
      const chain = await rateChainOf({ object, entry, row }, serving);
      if (chain.end && !(await inWindow(chain.end, serving, organizationOf(row) ?? null))) {
        await outside(serving, organizationOf(row) ?? null);
        continue;
      }
      const step = steps.get(chain.length) ?? new Map();
      steps.set(chain.length, step);
      const key = `${String(row.id)}\u0000${String(chain.looped)}`;
      const item = step.get(key) ?? { row, entries: [], looped: chain.looped };
      step.set(key, item);
      item.entries.push(entry);
    }
    for (const [, step] of [...steps].sort(([a], [b]) => a - b)) {
      // Read afresh at each step: an apply has just written the records this one names.
      const reads = engine.homeAmountReadsFor({ ...scopedCtx });
      const view = afterRun(reads);
      await readRateSources(plan, [...step.values()].map((item) => item.row), reads.serving);
      for (const { row, entries, looped } of step.values()) await convert(row, entries, view, organizationOf(row) ?? null, looped);
    }
  };

  // Name the amounts outside this run that take their rate from it, and count those it leaves behind.
  const countFollowersBehind = async (): Promise<void> => {
    for (const follower of rateFollowersIn(Object.values(engine.getConfigs?.() ?? {}), object)) {
      if (!plan.some((e) => e.amountField === follower.sourceAmount)) continue;
      const schema = engine.getObject(follower.childObject);
      const entries = planHomeAmounts(schema).filter((e) => e.fault === undefined && follower.amountFields.includes(e.amountField)
        && !(follower.childObject === object && plan.some((mine) => mine.amountField === e.amountField)));
      if (entries.length === 0) continue;
      const counted: HomeAmountRecomputeFollower = {
        object: follower.childObject, fields: entries.map((e) => e.amountField), from: follower.sourceAmount, behind: 0,
      };
      report.followers.push(counted);
      const read = new Set(['id', ...entries.flatMap((e) => namedAmountOf(schema, e.amountField)?.columns ?? [])]);
      const followerWalk = keysetWalk<Record<string, unknown>>(
        (q: KeysetPageQuery) => engine.find(follower.childObject, { ...q, fields: [...read], context: { ...scopedCtx } }),
        {
          pageSize: SCAN_PAGE_SIZE,
          max: options.maxRecords ?? 100_000,
          where: {
            [follower.via]: { $ne: null },
            ...(organizationScope !== undefined && read.has('organization_id') ? { organization_id: organizationScope } : {}),
          },
        },
      );
      for await (const page of followerWalk.pages()) {
        const reads = engine.homeAmountReadsFor({ ...scopedCtx });
        await readRateSources(entries, page, reads.serving);
        const view = afterRun(reads);
        for (const row of page) {
          for (const entry of entries) {
            if (!takesOverRate(entry, row)) continue;
            // One with no rate to take over is listed, with the reason, by a run over its own object.
            const to = await projectedOrRefused(entry, row, view, {
              object: follower.childObject, operation: 'update', organizationId: reads.organizationOf(row), recordId: row.id,
            });
            if (to && !(sameStoredNumber(row[entry.homeField], to[entry.homeField]) && sameStoredNumber(row[entry.rateField], to[entry.rateField]))) counted.behind++;
          }
        }
      }
      if (followerWalk.truncated) report.truncated = true;
    }
  };

  // An error no class above names (a page read or a rate read that fails) ends the walk. Rows an
  // apply already wrote stay written, so the run is still recorded — as aborted, with the
  // counts it reached — before the error goes on to the caller.
  try {
    const followers: Array<{ row: Record<string, unknown>; entry: HomeAmountPlanEntry }> = [];
    for await (const page of walk.pages()) {
      // The write's own reads, memoized across this page as one write memoizes across its batch.
      const reads = engine.homeAmountReadsFor({ ...scopedCtx });
      const serving = reads.serving;
      const followCodes = await followParentCurrencyCodes(plan, page, serving.parentRows);
      for (const storedRow of page) {
        const row = followCodes(storedRow);
        report.scannedRecords++;
        if (row.id == null || row.id === '') continue;
        // The organization the write converts this row under: the write's own reading.
        const organizationId = reads.organizationOf(row) ?? null;
        await organizationEntry(organizations, serving, organizationId);
        const entries: HomeAmountPlanEntry[] = [];
        for (const entry of plan) {
          if (takesOverRate(entry, row)) followers.push({ row, entry });
          else if (await inWindow({ entry, row }, serving, organizationId)) entries.push(entry);
          else await outside(serving, organizationId);
        }
        await convert(row, entries, serving, organizationId);
      }
    }
    if (followers.length > 0) await convertFollowers(followers);
    if (walk.truncated) report.truncated = true;
    await countFollowersBehind();
  } catch (err) {
    if (apply) {
      finishOrganizations(report, organizations);
      const message = (err as Error)?.message ?? String(err);
      logger.warn(
        `[home-amount-recompute] the run over ${object} stopped after ${report.written} row(s) were rewritten: ${message}`,
      );
      report.audit = await writeAuditEntry(engine, logger, report, auditSkips, options.source, message);
    }
    throw err;
  }
  finishOrganizations(report, organizations);

  if (apply) report.audit = await writeAuditEntry(engine, logger, report, auditSkips, options.source);
  return report;
}

/** The projection of one amount, or `undefined` where the write would refuse it. */
async function projectedOrRefused(
  entry: HomeAmountPlanEntry,
  row: Record<string, unknown>,
  serving: HomeAmountServing,
  write: HomeAmountWrite,
): Promise<Record<string, unknown> | undefined> {
  try {
    const projected = await projectHomeAmounts([entry], row, serving, write);
    return entry.homeField in projected ? projected : undefined;
  } catch (err) {
    if (isHomeAmountRefusal(err) || (err as { code?: unknown })?.code === VALIDATION_FAILED_CODE) return undefined;
    throw err;
  }
}

/** Where a chain of `rateFrom` lookups leads from one stored amount. */
interface RateChain {
  /** How many lookups were followed. */
  readonly length: number;
  /** The amount at its end, which takes no other's rate; `undefined` when a record on the way cannot be read, or on a loop. */
  readonly end?: { readonly entry: HomeAmountPlanEntry; readonly row: Record<string, unknown> };
  readonly looped: boolean;
}

/** Follow the `rateFrom` lookups from one stored amount, across objects, to the record whose own date picked the rate. */
async function rateChainOf(
  from: { readonly object: string; readonly entry: HomeAmountPlanEntry; readonly row: Record<string, unknown> },
  serving: HomeAmountServing,
): Promise<RateChain> {
  let { object, entry, row } = from;
  const seen = new Set<string>();
  for (;;) {
    const key = `${object}\u0000${String(row.id)}\u0000${entry.amountField}`;
    if (seen.has(key)) return { length: seen.size, looped: true };
    if (!takesOverRate(entry, row)) return { length: seen.size, end: { entry, row }, looped: false };
    seen.add(key);
    const { via, target, amount } = entry.rateFrom!;
    const named = target === undefined ? undefined : serving.amountOf?.(target, amount);
    const id = String(row[via]);
    const next = named && (await serving.parentRows?.(target!, [id], named.columns))?.get(id);
    if (!named || next === undefined || next === PARENT_CODE_UNREAD) return { length: seen.size, looped: false };
    object = target!;
    entry = named.entry;
    row = next;
  }
}

function finishOrganizations(
  report: HomeAmountRecomputeReport,
  organizations: Map<string, HomeAmountRecomputeOrganization>,
): void {
  report.organizations = [...organizations.values()].sort((a, b) =>
    a.organizationId === b.organizationId ? 0 : a.organizationId === null ? 1 : b.organizationId === null ? -1 : a.organizationId < b.organizationId ? -1 : 1,
  );
}

async function organizationEntry(
  organizations: Map<string, HomeAmountRecomputeOrganization>,
  serving: HomeAmountServing,
  organizationId: string | null,
): Promise<HomeAmountRecomputeOrganization> {
  const key = organizationId ?? '\u0000';
  let org = organizations.get(key);
  if (!org) {
    const home = await serving.homeCurrency(organizationId ?? undefined);
    org = {
      organizationId,
      homeCurrency: typeof home === 'string' && home.trim() !== '' ? home.trim() : null,
      amounts: 0,
      unchanged: 0,
      changed: 0,
      written: 0,
      skipped: zeroReasons(),
      outsideSince: 0,
    };
    organizations.set(key, org);
  }
  return org;
}

/**
 * The applied run's one `sys_audit_log` entry: a deployment-level `update`
 * (no record; the run spans organizations) whose `metadata` carries the run —
 * its scope, its counts per organization and reason, the skipped rows and the
 * failures (each capped at {@link AUDIT_MAX_LISTED}). Asks the registry first:
 * a composition without the audit ledger has no table to write, and says so
 * through the report instead of a failed insert. A refused write does not undo
 * the run, which already landed: it is warned and reported.
 */
async function writeAuditEntry(
  engine: HomeAmountRecomputeEngine,
  logger: HomeAmountRecomputeLogger,
  report: HomeAmountRecomputeReport,
  skips: HomeAmountRecomputeSkip[],
  source: string | undefined,
  aborted?: string,
): Promise<HomeAmountRecomputeAudit> {
  if (!engine.getObject(AUDIT_OBJECT)) return { written: false, reason: 'ledger_not_mounted' };
  const metadata = {
    event: 'home_amount.recompute',
    source: source ?? null,
    object: report.object,
    organizationId: report.organizationId,
    fields: report.fields.map((f) => f.field),
    since: report.since,
    scannedRecords: report.scannedRecords,
    amounts: report.amounts,
    unchanged: report.unchanged,
    changed: report.changed,
    written: report.written,
    outsideSince: report.outsideSince,
    skippedByReason: report.skippedByReason,
    organizations: report.organizations,
    skipped: skips,
    skippedListed: skips.length < report.skippedTotal ? `${skips.length} of ${report.skippedTotal}` : undefined,
    failures: report.failures.slice(0, AUDIT_MAX_LISTED),
    ...(report.followers.length > 0 ? { followers: report.followers } : {}),
    truncated: report.truncated,
    // Set only when an error ended the walk: the counts above are as far as it got.
    ...(aborted !== undefined ? { aborted } : {}),
  };
  try {
    await engine.insert(
      AUDIT_OBJECT,
      { action: 'update', object_name: report.object, metadata: JSON.stringify(metadata) },
      { context: { ...SYSTEM_CTX } },
    );
    return { written: true };
  } catch (err) {
    const message = (err as Error)?.message ?? String(err);
    logger.warn(
      `[home-amount-recompute] the audit entry for this run was NOT written: the run itself landed `
        + `(${report.written} row(s) of ${report.object} rewritten), but ${AUDIT_OBJECT} refused the record of it, `
        + `so nothing in the ledger says who recomputed what. Cause: ${message}`,
    );
    return { written: false, reason: 'refused', error: message };
  }
}

/** Human-readable report body, shared by the CLI's dry-run and apply output. */
export function formatHomeAmountRecomputeReport(report: HomeAmountRecomputeReport): string[] {
  const lines: string[] = [];
  const fields = report.fields.map((f) => `${f.field} → ${f.homeField}`).join(', ');
  const scope = report.organizationId !== null ? ` in organization ${report.organizationId}` : '';
  lines.push(
    `Scanned ${report.scannedRecords} row(s) of ${report.object}${scope} (${fields})`
      + (report.since ? `; document date on or after ${report.since}: ${report.amounts} amount(s), ${report.outsideSince} outside.` : `: ${report.amounts} amount(s).`),
  );
  for (const org of report.organizations) {
    const skipped = HOME_AMOUNT_SKIP_REASONS.filter((r) => org.skipped[r] > 0).map((r) => `${org.skipped[r]} ${r}`);
    lines.push(
      `  organization ${org.organizationId ?? '(none)'} · home ${org.homeCurrency ?? '(unset)'}: `
        + `${org.amounts} amount(s), ${org.unchanged} unchanged, ${org.changed} ${report.applied ? `changed (${org.written} row(s) written)` : 'would change'}`
        + (skipped.length > 0 ? `, skipped ${skipped.join(', ')}` : ''),
    );
  }
  if (report.changed === 0) {
    lines.push('✓ Every stored home amount already equals what a write would store now — nothing to recompute.');
  } else {
    lines.push(report.applied ? `Rewrote ${report.written} row(s) (${report.changed} amount(s)):` : `Would rewrite ${report.changed} amount(s):`);
    for (const c of report.changes) {
      lines.push(`  • ${c.recordId} ${c.field}: ${String(c.from.home)} @ ${String(c.from.rate)} → ${String(c.to.home)} @ ${String(c.to.rate)}`);
    }
    if (report.changesTruncated) lines.push(`  … and ${report.changed - report.changes.length} more`);
  }
  if (report.skippedTotal > 0) {
    lines.push(`✗ ${report.skippedTotal} amount(s) listed and NOT converted — a total over the home field leaves them out until fixed:`);
    for (const s of report.skipped) {
      const detail = s.reason === 'rate_missing'
        ? `no ${s.currency} rate on or before ${s.date}`
        : s.reason === 'code_blank' ? 'amount without a currency code' : s.reason.replace(/_/g, ' ');
      lines.push(`  • ${s.recordId} ${s.field} (organization ${s.organizationId ?? '(none)'}): ${detail}`);
    }
    if (report.skippedTruncated) lines.push(`  … and ${report.skippedTotal - report.skipped.length} more`);
    const remedies: string[] = [];
    if (report.skippedByReason.rate_missing > 0) remedies.push('rate_missing: add the exchange rate (Setup → Currency & Units → Exchange Rates) and re-run');
    if (report.skippedByReason.code_blank > 0) {
      const followed = report.fields.filter((f) => recordCurrencyPathOf(f.codeField) !== undefined);
      if (followed.length < report.fields.length) {
        remedies.push(
          `code_blank: write the codes with \`os migrate record-currency-codes --object ${report.object} --field <amount> --code <ISO 4217> --org <organization>\`,`
            + ' one organization at a time with the code its rows are in (the code_blank count per organization is above), then re-run',
        );
      }
      for (const f of followed) {
        const path = recordCurrencyPathOf(f.codeField)!;
        remedies.push(
          `code_blank (${f.field}): the amount follows its parent's code '${f.codeField}', so ${report.object} stores none; `
            + `write the ISO 4217 code on each parent record the listed rows name in '${path.via}' (a first code over a `
            + 'blank one is always accepted), then re-run',
        );
      }
    }
    if (report.skippedByReason.document_date_blank > 0) remedies.push('document_date_blank: fill the document date, then re-run');
    if (report.skippedByReason.home_currency_unset > 0) remedies.push('home_currency_unset: set Setup → Company Settings → Language & Region → Default currency for the organization, then re-run');
    if (report.skippedByReason.rate_source_unusable > 0) {
      remedies.push('rate_source_unusable: the record it takes its rate from is missing, stores no rate, or is in another currency or organization; '
        + 'correct that record, or clear the field that names it, then re-run');
    }
    if (report.skippedByReason.rate_source_loop > 0) {
      remedies.push('rate_source_loop: these records take their rates from each other in a circle; clear the field on the one that is the original, then re-run');
    }
    if (report.skippedByReason.unconvertible > 0) remedies.push('unconvertible: correct the code, amount or document date the write refuses, then re-run');
    for (const r of remedies) lines.push(`  → ${r}`);
  }
  for (const f of report.followers) {
    const names = f.fields.map((name) => `${f.object}.${name}`).join(', ');
    lines.push(f.behind === 0
      ? `  ${names} takes its rate from ${report.object}.${f.from}: all current.`
      : `✗ ${f.behind} amount(s) of ${names} take their rate from ${report.object}.${f.from} and ${report.applied ? 'still store' : 'would still store'} an older one. `
        + `Next: \`os migrate recompute-home-amounts --object ${f.object}\``);
  }
  if (report.failures.length > 0) {
    lines.push(`✗ ${report.failures.length} row(s) could not be written:`);
    for (const f of report.failures.slice(0, 5)) lines.push(`  • ${f.recordId}: ${f.error}`);
    if (report.failures.length > 5) lines.push(`  … and ${report.failures.length - 5} more`);
    lines.push('Re-running is safe: a row is only rewritten while its stored home amount differs.');
  }
  if (report.truncated) lines.push('⚠ Walk incomplete — some rows were not examined; re-run without the cap to finish.');
  if (report.applied) {
    lines.push(report.audit.written
      ? 'Recorded in the audit log (sys_audit_log, one entry for this run).'
      : `⚠ No audit entry for this run: ${report.audit.reason === 'ledger_not_mounted' ? 'the audit ledger (sys_audit_log) is not part of this composition' : `the audit ledger refused it (${report.audit.error ?? 'unknown'})`}.`);
  } else if (report.changed > 0) {
    lines.push('Dry run — no row or table was written. Re-run with --apply to recompute.');
  }
  return lines;
}

/**
 * Did this run leave every stored home amount equal to what a write would store
 * now? False while any amount is skipped (Open item 8: the gap keeps the run
 * open), an amount outside the run stores an older rate of these, any write
 * failed, the walk was cut short, or a dry run found changes.
 */
export function homeAmountRecomputeComplete(report: HomeAmountRecomputeReport): boolean {
  return report.skippedTotal === 0
    && report.failures.length === 0
    && report.followers.every((f) => f.behind === 0)
    && !report.truncated
    && (report.applied || report.changed === 0);
}
