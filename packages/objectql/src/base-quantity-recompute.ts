// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0158 L1, U7 R2] The explicit recompute of stored base quantities,
 * `os migrate recompute-base-quantities`. The model is ADR-0144's
 * (`home-amount-recompute.ts`).
 *
 * ## Why it exists
 *
 * A write stores a quantity converted into its base unit, with the factor it
 * used (`base-quantity-projection.ts`). A row keeps both until a write touches
 * its quantity, its units or its factor. Three things leave stored rows behind
 * what a write would store now, and only this run moves them:
 *
 * - `baseQuantity` is declared on an object that already holds rows: their base
 *   quantity is blank, and a `sum` leaves a blank out without a word;
 * - an organization edits a unit's ratio. L1: the edit affects later writes
 *   only, and stored rows change "only through an explicit recompute that
 *   previews first and writes on confirmation";
 * - the base field's `fixed` unit is changed: the stored numbers are still in
 *   the unit before it.
 *
 * The first is a gap and the second is history, so the report counts the
 * quantities that were never converted apart from the others that change.
 *
 * ## The write's own computation, never a copy
 *
 * The preview projects each stored row with {@link projectBaseQuantities}, over
 * the reader the write reads `sys_unit` through and under the organization the
 * write converts the row for. The apply writes through `engine.update` with the
 * base field in the payload: a payload that touches it makes the write project
 * the row again, and the value the write computes is the one stored.
 *
 * ## Rows it lists and skips
 *
 * A row whose write would be refused is listed with its reason and never
 * written; it keeps what it stored. The run is not complete while one remains
 * ({@link baseQuantityRecomputeComplete}, the command's exit 1), and an applied
 * run's audit entry names each. {@link BASE_QUANTITY_SKIP_REASONS}:
 *
 * - `factor_missing`: the app's factor is blank or not declared, and no ratio
 *   connects the two units;
 * - `factor_invalid`: the app's factor is not above zero, or is not 1 beside a
 *   unit that is the base unit;
 * - `unit_blank`: a quantity beside a blank unit or a blank base unit;
 * - `unit_unknown`, `unit_retired`, `unit_other_dimension`: a stored code the
 *   write refuses (U5);
 * - `unconvertible`: the quantity is no number.
 *
 * ## Writes
 *
 * Dry run unless `apply`. An apply writes only the rows whose stored base
 * quantity or factor differs, one update by id each, under `preserveAudit` with
 * the row's stored `updated_at`. It IS a write: hooks and validation rules run,
 * and a row one of them refuses is a failure of the report, not of the run.
 * Parent summaries move with it. One run-level `sys_audit_log` entry records
 * each applied run, one that an unexpected error stopped included.
 */

import { keysetWalk, type KeysetPageQuery } from '@objectstack/types';
import { objectNotFoundError, withTransientRetry, type RetryOptions } from '@objectstack/core';

import {
  isBaseQuantityRefusal,
  planBaseQuantities,
  projectBaseQuantities,
  readBaseQuantityUnits,
  type BaseQuantityPlanEntry,
} from './base-quantity-projection.js';
import { isFederatedUnprovisionedInjectedColumn } from './federated-object.js';
import { rowFailureSentence } from './record-currency-backfill.js';
import {
  isUnitCodeRefusal,
  isUnitValueBlank,
  organizationUnitRowsOf,
  UNIT_CODE_REQUIRED_CODE,
  UNIT_CODE_RETIRED_CODE,
  UNIT_CODE_UNKNOWN_CODE,
} from './validation/unit-code-membership.js';
import { ValidationError, VALIDATION_FAILED_CODE } from './validation/record-validator.js';

/** Every reason a stored quantity is listed and not written, in report order. */
export const BASE_QUANTITY_SKIP_REASONS = [
  'factor_missing',
  'factor_invalid',
  'unit_blank',
  'unit_unknown',
  'unit_retired',
  'unit_other_dimension',
  'unconvertible',
] as const;

export type BaseQuantitySkipReason = (typeof BASE_QUANTITY_SKIP_REASONS)[number];

/** One stored quantity the run listed and did not write. */
export interface BaseQuantityRecomputeSkip {
  recordId: string;
  organizationId: string | null;
  /** The quantity field. */
  field: string;
  reason: BaseQuantitySkipReason;
  /** The field to correct. */
  correct: string;
  /** The row's unit and base unit, where it has them. */
  unit?: string;
  baseUnit?: string;
}

/** The stored and the recomputed values of one quantity's two projected fields. */
export interface BaseQuantityRecomputeChange {
  recordId: string;
  organizationId: string | null;
  field: string;
  from: { base: unknown; factor: unknown };
  to: { base: unknown; factor: unknown };
}

/** Counts of quantities: a row times a declaration, except `written`, which counts rows. */
export interface BaseQuantityRecomputeCounts {
  quantities: number;
  /** The stored base quantity and factor already equal the projection. */
  unchanged: number;
  /** One of the two differs from the projection. */
  changed: number;
  /** Of `changed`: a quantity whose stored base quantity is blank. */
  neverConverted: number;
  /** Rows written (an apply run). */
  written: number;
  skipped: Record<BaseQuantitySkipReason, number>;
}

export interface BaseQuantityRecomputeOrganization extends BaseQuantityRecomputeCounts {
  organizationId: string | null;
}

export interface BaseQuantityRecomputeFailure {
  recordId: string;
  error: string;
}

/** Where the applied run's audit entry went. */
export type BaseQuantityRecomputeAudit =
  | { written: true }
  | { written: false; reason: 'dry_run' | 'ledger_not_mounted' | 'refused'; error?: string };

export interface BaseQuantityRecomputeReport extends BaseQuantityRecomputeCounts {
  object: string;
  /** The organization the run was limited to, or null for every organization. */
  organizationId: string | null;
  /** The declarations recomputed: the quantity, its unit field, and the two fields the engine stores. */
  fields: Array<{ field: string; unitField: string; baseField: string; factorUsedField: string }>;
  applied: boolean;
  scannedRecords: number;
  skippedTotal: number;
  /** One entry per organization the walk met, ordered by id (null last). */
  organizations: BaseQuantityRecomputeOrganization[];
  /** The quantities that change, up to `maxListed`. */
  changes: BaseQuantityRecomputeChange[];
  changesTruncated: boolean;
  /** The quantities listed and skipped, up to `maxListed`. */
  skips: BaseQuantityRecomputeSkip[];
  skipsTruncated: boolean;
  /** Rows whose write failed; the run continues past them. */
  failures: BaseQuantityRecomputeFailure[];
  /** The `maxRecords` cap cut the walk short. */
  truncated: boolean;
  audit: BaseQuantityRecomputeAudit;
}

/** The engine surface the recompute needs. */
export interface BaseQuantityRecomputeEngine {
  getObject(name: string): { fields?: Record<string, unknown> } | undefined;
  find(object: string, options: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  update(object: string, data: Record<string, unknown>, options?: any): Promise<any>;
  insert(object: string, data: Record<string, unknown>, options?: any): Promise<any>;
  /** Asked only for the organization a write converts a row under: one reading for both projections. */
  homeAmountReadsFor(context?: any): { organizationOf(row: Record<string, unknown>): string | undefined };
}

export interface BaseQuantityRecomputeLogger {
  info(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
}

export interface BaseQuantityRecomputeOptions {
  /** The object whose stored rows are recomputed. */
  object: string;
  /** One quantity declaring `baseQuantity`; omitted, every one of the object. */
  field?: string;
  /** Only this organization's rows; omitted, every organization's. */
  organizationId?: string;
  /** Write the changes. Omit for a read-only dry run. */
  apply?: boolean;
  /** Safety bound on rows read. */
  maxRecords?: number;
  /** How many changes and how many skipped quantities the report lists (each); the counts are always whole. */
  maxListed?: number;
  /** Names the caller in the audit entry (`os migrate recompute-base-quantities`). */
  source?: string;
  /** Retry policy for one row's update; defaults to the transient defaults. */
  retry?: RetryOptions;
}

const SCAN_PAGE_SIZE = 500;
const DEFAULT_MAX_LISTED = 100;
/** How many skipped quantities and failures the audit entry carries, each. */
const AUDIT_MAX_LISTED = 1000;
const AUDIT_OBJECT = 'sys_audit_log';
const BEFORE_READ = 'Refused before any row was read or written.';

function refusal(code: string, message: string, field: string): Error {
  // `httpStatus` is `status` under ADR-0112 D5's spelling (the CLI `--json` envelope reads it).
  return Object.assign(new Error(`[base-quantity-recompute] ${message} ${BEFORE_READ}`), { code, status: 400, httpStatus: 400, field });
}

const zeroCounts = (): BaseQuantityRecomputeCounts => ({
  quantities: 0,
  unchanged: 0,
  changed: 0,
  neverConverted: 0,
  written: 0,
  skipped: Object.fromEntries(BASE_QUANTITY_SKIP_REASONS.map((r) => [r, 0])) as Record<BaseQuantitySkipReason, number>,
});

/** The declarations to recompute and the columns to read, judged before any row is read. */
function resolveRun(
  engine: BaseQuantityRecomputeEngine,
  { object, field, organizationId }: BaseQuantityRecomputeOptions,
): { plan: BaseQuantityPlanEntry[]; columns: string[] } {
  const schema = engine.getObject(object);
  if (!schema) throw objectNotFoundError(object);
  const declared = planBaseQuantities(schema);
  if (declared.length === 0) {
    throw refusal(
      'INVALID_FIELD',
      `'${object}' declares no base quantity: none of its number fields declares unitConfig: { unitMode: 'record', `
        + 'baseQuantity: { field, factorUsedField } }, so it stores no converted quantity to recompute.',
      'object',
    );
  }
  const plan = field === undefined ? declared : declared.filter((e) => e.quantityField === field);
  if (plan.length === 0) {
    throw refusal(
      'INVALID_FIELD',
      `'${object}.${field}' declares no base quantity. The quantities of '${object}' that do: `
        + `${declared.map((e) => `'${e.quantityField}'`).join(', ')}.`,
      field!,
    );
  }
  const faulted = plan.find((e) => e.fault !== undefined);
  if (faulted) {
    throw refusal(
      'INVALID_FIELD',
      `'${object}.${faulted.quantityField}' declares \`baseQuantity\` and cannot be converted: ${faulted.fault}. `
        + 'Correct the declaration of the field, then run it again.',
      faulted.quantityField,
    );
  }
  if (organizationId !== undefined && organizationId.trim() === '') {
    throw refusal(
      VALIDATION_FAILED_CODE,
      'the organization id is blank: give the id of the organization whose rows are recomputed, or leave it out for '
        + 'every organization.',
      'organizationId',
    );
  }
  // A federated object's injected columns are not provisioned, so neither is read there.
  const system = ['organization_id', 'updated_at']
    .filter((name) => name in (schema.fields ?? {}) && !isFederatedUnprovisionedInjectedColumn(schema, name));
  if (organizationId !== undefined && !system.includes('organization_id')) {
    throw refusal(
      'INVALID_FIELD',
      `'${object}' stores no organization_id, so its rows cannot be limited to '${organizationId}': run it without an organization.`,
      'organization_id',
    );
  }
  const columns = plan.flatMap((e) => [
    e.quantityField, e.unitField, e.baseField, e.factorUsedField,
    ...(e.factorField !== undefined ? [e.factorField] : []),
    ...('field' in e.baseUnit ? [e.baseUnit.field] : []),
  ]);
  return { plan, columns: [...new Set(['id', ...system, ...columns])] };
}

/** Why the write would refuse this row, or undefined for an error that is no refusal of the projection. */
function skipOf(entry: BaseQuantityPlanEntry, error: unknown): Pick<BaseQuantityRecomputeSkip, 'reason' | 'correct'> | undefined {
  if (isBaseQuantityRefusal(error)) return { reason: 'factor_missing', correct: error.field };
  if (isUnitCodeRefusal(error)) {
    const reason = error.code === UNIT_CODE_REQUIRED_CODE ? 'unit_blank'
      : error.code === UNIT_CODE_UNKNOWN_CODE ? 'unit_unknown'
        : error.code === UNIT_CODE_RETIRED_CODE ? 'unit_retired' : 'unit_other_dimension';
    return { reason, correct: error.field };
  }
  if (error instanceof ValidationError) return { reason: 'factor_invalid', correct: entry.factorField ?? entry.quantityField };
  return undefined;
}

/** Does the row already store this projected number? A driver may answer a decimal column as text. */
function isStored(stored: unknown, projected: unknown): boolean {
  if (isUnitValueBlank(stored) || projected === null) return isUnitValueBlank(stored) && projected === null;
  return Number(stored) === projected;
}

/**
 * Recompute the stored base quantities of `options.object`: see the module
 * header. A dry run unless `options.apply`, and a dry run writes nothing.
 * Throws before any row is read for an unknown object (`OBJECT_NOT_FOUND`), an
 * object or a `field` that declares no base quantity (`INVALID_FIELD`), and a
 * bad organization scope.
 */
export async function recomputeBaseQuantities(
  engine: BaseQuantityRecomputeEngine,
  logger: BaseQuantityRecomputeLogger,
  options: BaseQuantityRecomputeOptions,
): Promise<BaseQuantityRecomputeReport> {
  const { object, organizationId: scope } = options;
  const apply = options.apply === true;
  const maxListed = options.maxListed ?? DEFAULT_MAX_LISTED;
  const { plan, columns } = resolveRun(engine, options);
  // A limited run reads and writes as that organization.
  const context = { isSystem: true, ...(scope !== undefined ? { tenantId: scope } : {}) };
  const readUnitRows = organizationUnitRowsOf(
    { _registry: { getObject: (name) => engine.getObject(name) }, find: (name, query) => engine.find(name, query) },
    undefined,
  );
  const { organizationOf } = engine.homeAmountReadsFor({ ...context });

  const report: BaseQuantityRecomputeReport = {
    object,
    organizationId: scope ?? null,
    fields: plan.map(({ quantityField, unitField, baseField, factorUsedField }) => ({ field: quantityField, unitField, baseField, factorUsedField })),
    applied: apply,
    scannedRecords: 0,
    ...zeroCounts(),
    skippedTotal: 0,
    organizations: [],
    changes: [],
    changesTruncated: false,
    skips: [],
    skipsTruncated: false,
    failures: [],
    truncated: false,
    audit: { written: false, reason: 'dry_run' },
  };
  // Kept apart from the report's own cap.
  const auditSkips: BaseQuantityRecomputeSkip[] = [];
  const organizations = new Map<string | null, BaseQuantityRecomputeOrganization>();
  const finish = async (aborted?: string) => {
    report.organizations = [...organizations.values()].sort((a, b) =>
      (a.organizationId === null ? 1 : 0) - (b.organizationId === null ? 1 : 0)
        || (String(a.organizationId) < String(b.organizationId) ? -1 : 1));
    if (apply) report.audit = await writeAuditEntry(engine, logger, report, auditSkips, options.source, aborted);
  };

  // Seek by `id`: an offset walk cannot promise every stored row. A limited walk filters on the row's
  // own organization too, because the context narrows the driver only under a walled posture.
  const walk = keysetWalk<Record<string, unknown>>(
    (query: KeysetPageQuery) => engine.find(object, { ...query, fields: columns, context: { ...context } }),
    {
      pageSize: SCAN_PAGE_SIZE,
      max: options.maxRecords ?? 100_000,
      ...(scope !== undefined ? { where: { organization_id: scope } } : {}),
    },
  );

  // An error no reason names ends the walk. Rows already written stay written, so the run is still recorded.
  try {
    for await (const page of walk.pages()) {
      const entries = page.map((image) => ({ image, organizationId: organizationOf(image) }));
      const lookup = await readBaseQuantityUnits(plan, entries, readUnitRows);
      for (const { image: row, organizationId } of entries) {
        report.scannedRecords++;
        const recordId = String(row.id);
        const key = organizationId ?? null;
        const org = organizations.get(key) ?? { organizationId: key, ...zeroCounts() };
        organizations.set(key, org);
        const counts = [report, org];
        const patch: Record<string, unknown> = {};

        for (const entry of plan) {
          const { quantityField: field, unitField, baseField, factorUsedField, baseUnit } = entry;
          for (const c of counts) c.quantities++;
          let projected: Record<string, unknown> | undefined;
          let skip: Pick<BaseQuantityRecomputeSkip, 'reason' | 'correct'> | undefined;
          try {
            // The payload the apply sends: it carries no unit and no factor, so nothing here is a change of unit.
            projected = projectBaseQuantities([entry], row, lookup, {
              object, operation: 'update', organizationId, recordId, stored: row, payload: { [baseField]: null },
            });
            // The projection leaves out a quantity the write's validator refuses.
            if (!(baseField in projected)) skip = { reason: 'unconvertible', correct: field };
          } catch (error) {
            skip = skipOf(entry, error);
            if (skip === undefined) throw error;
          }
          if (skip !== undefined || projected === undefined) {
            const { reason, correct } = skip!;
            report.skippedTotal++;
            for (const c of counts) c.skipped[reason]++;
            const base = 'fixed' in baseUnit ? baseUnit.fixed : row[baseUnit.field];
            const item: BaseQuantityRecomputeSkip = {
              recordId, organizationId: key, field, reason, correct,
              ...(isUnitValueBlank(row[unitField]) ? {} : { unit: String(row[unitField]) }),
              ...(isUnitValueBlank(base) ? {} : { baseUnit: String(base) }),
            };
            if (report.skips.length < maxListed) report.skips.push(item);
            else report.skipsTruncated = true;
            if (auditSkips.length < AUDIT_MAX_LISTED) auditSkips.push(item);
            continue;
          }

          const from = { base: row[baseField] ?? null, factor: row[factorUsedField] ?? null };
          const to = { base: projected[baseField], factor: projected[factorUsedField] };
          if (isStored(from.base, to.base) && isStored(from.factor, to.factor)) {
            for (const c of counts) c.unchanged++;
            continue;
          }
          for (const c of counts) {
            c.changed++;
            if (isUnitValueBlank(from.base) && to.base !== null) c.neverConverted++;
          }
          if (report.changes.length < maxListed) report.changes.push({ recordId, organizationId: key, field, from, to });
          else report.changesTruncated = true;
          // The write projects over whatever the payload holds here: the value stored is the write's, never this one.
          patch[baseField] = to.base;
        }

        if (!apply || Object.keys(patch).length === 0) continue;
        try {
          await withTransientRetry(
            () => engine.update(
              object,
              { id: row.id, ...patch, ...(isUnitValueBlank(row.updated_at) ? {} : { updated_at: row.updated_at }) },
              { context: { ...context, preserveAudit: true } },
            ),
            options.retry ?? {},
          );
          for (const c of counts) c.written++;
        } catch (error) {
          // One row's failure must not stop the rest; a re-run finds it again, because it still differs.
          const message = (error as Error)?.message ?? String(error);
          logger.warn(`[base-quantity-recompute] ${object} record ${recordId}: ${message}`);
          report.failures.push({ recordId, error: rowFailureSentence(error, object, message) });
        }
      }
    }
  } catch (error) {
    const message = (error as Error)?.message ?? String(error);
    if (apply) logger.warn(`[base-quantity-recompute] the run over ${object} stopped after ${report.written} row(s) were rewritten: ${message}`);
    await finish(message);
    throw error;
  }
  report.truncated = walk.truncated;
  await finish();
  return report;
}

/**
 * The applied run's one `sys_audit_log` entry: an `update` with no record,
 * whose `metadata` carries the run's scope, its counts per organization, and
 * the skipped quantities and failures (each capped). A composition without the
 * ledger, or a ledger that refuses the entry, is said in the report: the rows
 * already landed.
 */
async function writeAuditEntry(
  engine: BaseQuantityRecomputeEngine,
  logger: BaseQuantityRecomputeLogger,
  report: BaseQuantityRecomputeReport,
  auditSkips: readonly BaseQuantityRecomputeSkip[],
  source: string | undefined,
  aborted: string | undefined,
): Promise<BaseQuantityRecomputeAudit> {
  if (!engine.getObject(AUDIT_OBJECT)) return { written: false, reason: 'ledger_not_mounted' };
  const { object, organizationId, scannedRecords, quantities, unchanged, changed, neverConverted, written, skipped, skippedTotal, truncated } = report;
  const metadata = {
    event: 'base_quantity.recompute',
    source: source ?? null,
    object, organizationId, fields: report.fields.map((f) => f.field),
    scannedRecords, quantities, unchanged, changed, neverConverted, written, skipped, skippedTotal,
    organizations: report.organizations,
    skips: auditSkips,
    failures: report.failures.slice(0, AUDIT_MAX_LISTED),
    truncated,
    // Set only when an error ended the walk: the counts above are as far as it got.
    ...(aborted !== undefined ? { aborted } : {}),
  };
  try {
    await engine.insert(AUDIT_OBJECT, { action: 'update', object_name: object, metadata: JSON.stringify(metadata) }, { context: { isSystem: true } });
    return { written: true };
  } catch (error) {
    const message = (error as Error)?.message ?? String(error);
    logger.warn(`[base-quantity-recompute] ${written} row(s) of ${object} were rewritten, but ${AUDIT_OBJECT} refused this run's entry: ${message}`);
    return { written: false, reason: 'refused', error: message };
  }
}

/** What fixes each reason, printed once under the rows it stopped. */
const REMEDIES: Readonly<Record<BaseQuantitySkipReason, (object: string) => string>> = {
  factor_missing: () => 'write the factor of the row\'s own unit into the field named, or give the unit a ratio',
  factor_invalid: () => 'correct the factor: a number above zero, and 1 or blank where the unit is the base unit',
  unit_blank: (object) => `write the unit code, or \`os migrate unit-codes --object ${object} --field <unit field> --map-file <file>\` with an entry for ""`,
  unit_unknown: (object) => `convert the stored text with \`os migrate unit-codes --object ${object} --field <unit field> --map-file <file>\`, or add the unit to Units of Measure`,
  unit_retired: () => 'move the row to a unit that is not retired',
  unit_other_dimension: () => 'write a unit of the dimension the quantity declares',
  unconvertible: () => 'correct the quantity: it is no number',
};

const reasonsOf = (skipped: Record<BaseQuantitySkipReason, number>) =>
  BASE_QUANTITY_SKIP_REASONS.filter((r) => skipped[r] > 0);

/** Human-readable report body, shared by the CLI's dry-run and apply output. */
export function formatBaseQuantityRecomputeReport(report: BaseQuantityRecomputeReport): string[] {
  const { object, applied, changed } = report;
  const lines: string[] = [];
  const scope = report.organizationId !== null ? ` in organization ${report.organizationId}` : '';
  const fields = report.fields.map((f) => `${f.field} → ${f.baseField}`).join(', ');
  lines.push(`Scanned ${report.scannedRecords} row(s) of ${object}${scope} (${fields}): ${report.quantities} quantity value(s).`);
  for (const org of report.organizations) {
    const skipped = reasonsOf(org.skipped).map((r) => `${org.skipped[r]} ${r}`);
    lines.push(
      `  organization ${org.organizationId ?? '(none)'}: ${org.unchanged} unchanged, ${org.neverConverted} never converted, `
        + `${org.changed - org.neverConverted} stored with another result`
        + (applied ? ` (${org.written} row(s) written)` : '')
        + (skipped.length > 0 ? `, skipped ${skipped.join(', ')}` : ''),
    );
  }
  if (changed === 0) {
    lines.push(report.skippedTotal === 0
      ? '✓ Every stored base quantity already equals what a write would store now — nothing to recompute.'
      : 'Nothing to recompute among the rows that convert.');
  } else {
    lines.push(applied ? `Rewrote ${report.written} row(s) (${changed} value(s)):` : `Would rewrite ${changed} value(s):`);
    for (const c of report.changes) {
      const show = (side: { base: unknown; factor: unknown }) => (side.base === null ? 'blank' : `${String(side.base)} (factor ${String(side.factor)})`);
      lines.push(`  • ${c.recordId} ${c.field}: ${show(c.from)} → ${show(c.to)}`);
    }
    if (report.changesTruncated) lines.push(`  … and ${changed - report.changes.length} more`);
    if (!applied && changed > report.neverConverted) {
      lines.push(
        `⚠ ${changed - report.neverConverted} of them hold a base quantity already. Writing converts them again by the `
          + 'ratios and factors in force now, so totals over past rows change.',
      );
    }
  }
  if (report.skippedTotal > 0) {
    lines.push(`✗ ${report.skippedTotal} value(s) listed and NOT converted; each keeps what it stored:`);
    for (const s of report.skips) {
      const units = s.unit !== undefined && s.baseUnit !== undefined ? ` (${s.unit} into ${s.baseUnit})` : '';
      lines.push(`  • ${s.recordId} ${s.field}: ${s.reason}${units}, correct '${s.correct}'`);
    }
    if (report.skipsTruncated) lines.push(`  … and ${report.skippedTotal - report.skips.length} more`);
    for (const r of reasonsOf(report.skipped)) lines.push(`  → ${r}: ${REMEDIES[r](object)}, then re-run`);
  }
  if (report.failures.length > 0) {
    lines.push(`✗ ${report.failures.length} row(s) could not be written:`);
    for (const f of report.failures.slice(0, 5)) lines.push(`  • ${f.recordId}: ${f.error}`);
    if (report.failures.length > 5) lines.push(`  … and ${report.failures.length - 5} more`);
  }
  if (report.truncated) lines.push('⚠ Walk incomplete — some rows were not examined; re-run without the cap to finish.');
  if (applied) {
    lines.push(report.audit.written
      ? 'Recorded in the audit log (sys_audit_log, one entry for this run).'
      : `⚠ No audit entry for this run: ${report.audit.reason === 'ledger_not_mounted' ? 'the audit ledger (sys_audit_log) is not part of this composition' : `the audit ledger refused it (${report.audit.error ?? 'unknown'})`}.`);
  } else if (changed > 0) {
    lines.push('Dry run — no row or table was written. Re-run with --apply to recompute.');
  }
  return lines;
}

/**
 * Does every stored base quantity equal what a write would store now? False
 * while one is skipped, a write failed, the walk was cut short, or a dry run
 * found changes.
 */
export function baseQuantityRecomputeComplete(report: BaseQuantityRecomputeReport): boolean {
  return report.skippedTotal === 0
    && report.failures.length === 0
    && !report.truncated
    && (report.applied || report.changed === 0);
}
