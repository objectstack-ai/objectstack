// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import { emitJson, errorCodeFields, isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import { previewedBoot } from '../../utils/previewed-boot.js';
import { reportedDatabase } from '../../utils/declared-default-database.js';
import { describeUnloadableHostConfig } from '../../utils/schema-migration-plugins.js';
import { installedPackagesOf, verifiedRunIncomplete } from '../../utils/installed-packages-reading.js';
import type { InstalledPackagesReading } from '@objectstack/cloud-connection';
import { refuseUndeclaredObjects } from '../../utils/migrate-object-scope.js';
import { isUniqueDeclared } from '@objectstack/spec/data';
// TYPE-ONLY on purpose. The value side (`resolveSeedTenancyExec` and the three
// platform constants) is loaded with `await import()` inside `run()`: oclif
// `import()`s every command module on every CLI invocation, so a heavy static
// import here is charged to whatever command the operator actually ran (#5726
// makes the same point about driver packages).
import type { RuntimeIndexPreflight, SeedTenancyExec } from '@objectstack/metadata-protocol';

/**
 * `os migrate duplicates` — the operator-facing inventory of business
 * identifiers the tenancy split already minted twice (#8928).
 *
 * ## What this is, and what it deliberately is not
 *
 * Two producers of untenanted rows have been closed (#8686's seed loader plus
 * its one-shot backfill, and #8844's runtime system-context write). Neither
 * touches the damage already done, and both rulings say the same thing about
 * it: **a business identifier that has already been handed out is not the
 * platform's to rewrite.** So this command produces an inventory and nothing
 * else — it never renumbers, deduplicates, moves a row between partitions or
 * writes anything at all.
 *
 * Implemented to the 2026-08-16 maintainer ruling on #8928, which settled all
 * five of the card's decision points:
 *
 *  1. **CLI door only** — this command, beside the rest of the `os migrate`
 *     family. No REST endpoint, no boot-time report.
 *  2. **The narrow definition of "duplicate"** — one object/field value held by
 *     rows in more than one of the partitions `COALESCE(organization_id,
 *     '__global__')` separates (ADR-0120 D3). Repeated values *within* one
 *     partition are not reported: the partitioned unique index bites there, so
 *     a repeat inside a partition is a different defect with a different cause.
 *  3. **JSON to stdout, no persistence** — the operator archives it. No new
 *     schema, no rows written, nothing left behind.
 *  4. **The live CONDITION is reported too** — an install still holding a
 *     `__global__` counter beside an organization-scoped one for the same
 *     object. Under 17.x that install was about to mint more duplicates, and
 *     this was the only forward-looking line in the report. Since ADR-0131 D9
 *     (stage 8d) the counter refuses an organization-less row on a tenant
 *     table wherever the organization object is registered, so such a
 *     `__global__` row is no longer drawn from: the line now names the residue
 *     the split left in `_objectstack_sequences` — the evidence of which
 *     counter minted the duplicates above — rather than a forecast. The report
 *     shape is unchanged.
 *  5. **A data-side probe** — `GROUP BY <field> HAVING COUNT(*) > 1` within the
 *     object's own table, never an enumeration of `_objectstack_sequences`. A
 *     duplicate on an object whose counter was since merged is therefore still
 *     found, and the probe does not assume the driver keeps counters at all.
 *
 * ## Why the evidence is perishable, and what that demands of this command
 *
 * `organization_id = NULL` is the marker that says "this row came from the
 * untenanted side", and it is exactly what the #8686 backfill overwrites. The
 * ruling's binding timing note follows: this report must be runnable **before**
 * that repair is applied on an install, and must not depend on state the repair
 * destroys. Two consequences, both load-bearing:
 *
 *  - **This command applies nothing.** It boots read-only (the same
 *    `deferSchemaDdl` + `readOnlyProbe` boot `os migrate plan` uses, so no DDL,
 *    no seed and no database file are created) and issues SELECTs only.
 *    `duplicates.pre-repair.test.ts` pins that a full run leaves both the rows
 *    and `_objectstack_sequences` byte-identical, and that the repair — run
 *    afterwards, in the same test — is what makes the live condition vanish.
 *  - **The duplicate probe reads user data, not counters.** The counter table
 *    is consulted for one thing only, the live condition of point 4, which is a
 *    fact about counters and lives nowhere else. When that table is absent the
 *    duplicate inventory is still complete.
 *
 * ## Scope of the scan
 *
 * Every registered object that is organization-scoped, and on it every field
 * that is an identifier — `type: 'autonumber'`, or carrying any `unique`
 * spelling. `sys_` / `cloud_` / `ai_` objects are **not** filtered out: that
 * filter is correct for a *repair* (platform seeds stay global by design) and
 * wrong for a report, which must not silently omit a real duplicate. Anything
 * that could not be probed is listed in `skipped` with the reason — a target
 * this command could not read is never reported as a target with no findings.
 *
 * ## The second population: the runtime index pre-flight (#8725)
 *
 * `runtimeIndexPreflight` is a SEPARATE section, and the separation is the
 * point. `duplicates` above answers the #8928 ruling's narrow question — one
 * business identifier held across more than one organization partition — and
 * folding a second definition of "duplicate" into that array would quietly
 * widen a list the ruling deliberately narrowed.
 *
 * The second question is: do rows already in this database block one of the
 * platform's own runtime-built unique indexes? Those migrations refuse
 * when they do (ADR-0120 D4 — the previous index stays, no row is touched) and
 * report on the boot channel only, because the drift differ cannot see the
 * class at all: after the tightening `isRuntimeManagedIndex` excludes the
 * index, and before it there is nothing to see either, since each migration
 * reuses the DECLARED index's name so the name-matched slot reads as filled in
 * both states. Maintainer ruling, 2026-08-22: that report lands here, on the
 * command that already boots read-only and owns the "inventory, never repair"
 * contract, and `os migrate plan`'s drift contract stays untouched.
 *
 * Fitting: this command's boot builds none of them, so the pre-flight describes
 * what the next SERVING boot will find — before the operator restarts, which is
 * the moment the information is worth anything. `os migrate apply` meets the same
 * rows for the indexes it builds (#42938), and `os migrate plan` counts them;
 * this command is where they are listed.
 *
 * ## The apps installed on the deployment
 *
 * They are composed as the served boot registers them (`os package install`,
 * Setup), so their organization-scoped objects are probed with the rest.
 * The report names what this boot read of them (`installedPackages`), and
 * `incomplete` says when the scan does not cover the deployment: an installed
 * app could not be read (`installed_packages_not_read`), or the host config
 * that says which apps there are could not be loaded
 * (`host_config_unloadable`). An empty `duplicates` beside a non-null
 * `incomplete` is a scan of part of the deployment, never a clean one.
 */

/** One `(object, field)` this run probed. */
export interface DuplicateScanTarget {
  object: string;
  field: string;
  /** Column the ADR-0120 D3 partition is keyed on for this object. */
  partitionField: string;
  /** Why the field is an identifier at all. */
  identifier: 'autonumber' | 'unique';
  /** The scope the field's `unique` declares, when it carries one. */
  uniqueScope: 'organization' | 'company' | 'global' | null;
}

/** One `(object, field)` this run could NOT probe, and why. */
export interface DuplicateSkippedTarget {
  object: string;
  field?: string;
  reason: string;
}

/** One row holding a duplicated value. */
export interface DuplicateHolder {
  /** The row's id, as stored. */
  id: string | null;
  /** The row's organization, or `null` for the untenanted side. */
  organization: string | null;
  /** The partition the row falls in — `organization` or the global sentinel. */
  partition: string;
  /**
   * The row's `created_at` as canonical ISO-8601 UTC, or `null` when the object
   * carries no such column.
   *
   * ONE spelling, whatever dialect produced the row — see
   * {@link canonicalHolderCreatedAt} for why that is this side's to owe.
   */
  createdAt: string | null;
}

/** One value held across more than one partition. */
export interface DuplicateIdentifier {
  object: string;
  field: string;
  /** The value, rendered as text — autonumber formats are strings anyway. */
  value: string;
  /** How many rows hold it. */
  holderCount: number;
  /** The distinct partitions it is held in, sorted. */
  partitions: string[];
  holders: DuplicateHolder[];
}

/**
 * One object/field still holding two counters — the live condition (point 4).
 *
 * Not damage. Under 17.x it was a prediction: while both counters stood, each
 * allocated within its own partition and neither could see the other's
 * numbers. Since ADR-0131 D9 the `__global__` one is residue the counter no
 * longer draws from on a tenant table (point 4 above).
 */
export interface DuplicateLiveCondition {
  object: string;
  field: string;
  globalLastValue: number;
  organizationCounters: Array<{ organization: string; lastValue: number }>;
}

/**
 * The report — a machine-readable contract, consumed by auditors and tools.
 *
 * Shaped deliberately and pinned by `duplicates.contract.test.ts`: the fields
 * below are what a consumer may rely on, so the shape is not free to drift with
 * the implementation. `reportVersion` is what changes when it must.
 */
export interface DuplicateIdentifierReport {
  report: 'duplicate-identifiers';
  /**
   * `2` since #8725 added the `runtimeIndexPreflight` section and its two
   * summary counters. Additive — every `1` field is unchanged in name, shape and
   * meaning — but a consumer that validates the document strictly would reject
   * the new key, so the version says plainly that there is more here now.
   * `3` adds `installedPackages` and `incomplete`, additive in the same way.
   */
  reportVersion: 3;
  /** ISO-8601, so archived reports sort and diff. */
  generatedAt: string;
  /** The database this describes, in the same words the migrate family prints. */
  database: string;
  /** The sentinel the NULL-organization partition folds into (ADR-0120 D3). */
  globalPartition: string;
  /** `null` unless `--object` narrowed the run — an archived report must not read as a full scan. */
  filter: { object: string } | null;
  /**
   * What the boot read of the apps installed on the deployment: the ledger, the
   * packages it registered and those it could not. `null` where no install
   * record was looked at.
   */
  installedPackages: InstalledPackagesReading | null;
  /**
   * Why the scan does not cover the whole deployment, or `null` when it does:
   * `installed_packages_not_read` (an installed app's objects were not probed)
   * or `host_config_unloadable` (which apps are installed is not known).
   */
  incomplete: string | null;
  /** Where the live condition was read from, and whether it could be read. */
  counters: { table: string; status: 'read' | 'absent' };
  scanned: DuplicateScanTarget[];
  skipped: DuplicateSkippedTarget[];
  duplicates: DuplicateIdentifier[];
  liveConditions: DuplicateLiveCondition[];
  /**
   * The `kernel:ready` index tightenings and what currently blocks each — the
   * second population described in the module header. Always present, one entry
   * per index probed, whatever the outcome: an index reported as `clear` is a
   * measurement, and leaving it out would make "nothing blocks it" and "it was
   * never probed" the same absence.
   *
   * ⚠️ `--object` does NOT narrow this section, and `filter` above describes the
   * object scan only. This population is four fixed platform indexes rather than
   * a slice of the registry, and narrowing it would replace a complete four-row
   * measurement with an empty array on exactly the runs where an operator is
   * looking at one object — an absence that reads as "nothing blocks anything".
   */
  runtimeIndexPreflight: RuntimeIndexPreflight[];
  summary: {
    objectsScanned: number;
    fieldsScanned: number;
    duplicateValues: number;
    duplicateRows: number;
    liveConditions: number;
    /** Indexes whose tightening is blocked by rows already stored. */
    runtimeIndexesBlocked: number;
    /** Rows holding a blocking key, summed across those indexes. */
    runtimeIndexBlockingRows: number;
  };
}

/**
 * Reject anything that is not a plain SQL identifier.
 *
 * Object and field names are interpolated into the probes, because a table name
 * cannot be a bound parameter in any supported dialect. Every VALUE is bound;
 * only identifiers are interpolated, and only after passing this. The platform's
 * naming rule is `snake_case` machine names, so a name this rejects is one the
 * platform could not have written. (Same guard, same reasoning, as the one in
 * `seed-tenancy-backfill.ts`.)
 */
function isSafeIdentifier(name: unknown): name is string {
  return typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}

/**
 * Quote an identifier for the dialect actually connected.
 *
 * MySQL does not run with `ANSI_QUOTES`, so `"x"` there is a string literal and
 * not an identifier — a probe written with one quoting style for every dialect
 * cannot run on all three. The client name comes from the live driver config
 * (`sqlite3` / `better-sqlite3` / `pg` / `mysql` / `mysql2`), the same source
 * the migrate family reads to name the database.
 */
export function quoteIdent(name: string, client?: string): string {
  const c = String(client ?? '').toLowerCase();
  if (c === 'mysql' || c === 'mysql2') return `\`${name.replace(/`/g, '``')}\``;
  return `"${name.replace(/"/g, '""')}"`;
}

/** A string literal safe to inline — the platform's own sentinel, never user input. */
function quoteLiteral(value: string): string {
  if (value.includes("'")) throw new Error(`unsafe literal in duplicate probe: ${value}`);
  return `'${value}'`;
}

/** Field map or field array — both authoring shapes are accepted. */
function fieldEntriesOf(fields: unknown): Array<{ name: string; def: Record<string, unknown> }> {
  if (!fields) return [];
  if (Array.isArray(fields)) {
    return fields
      .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object' && (f as any).name != null)
      .map((f) => ({ name: String((f as any).name), def: f }));
  }
  if (typeof fields !== 'object') return [];
  return Object.entries(fields as Record<string, unknown>).map(([name, def]) => ({
    name,
    def: (def ?? {}) as Record<string, unknown>,
  }));
}

/**
 * The NULL-safe partition key part, ADR-0120 D3's exact form — the expression
 * the platform's own unique index is built on, restated here because it is what
 * "the same value across partitions" MEANS.
 */
export function partitionExpression(partitionField: string, globalTenant: string, client?: string): string {
  return `COALESCE(${quoteIdent(partitionField, client)}, ${quoteLiteral(globalTenant)})`;
}

/**
 * The ruled probe (point 5): group the object's own rows by the identifier
 * value and keep the values held more than once — then narrow to the ones held
 * in more than one partition, which is the ruled definition of duplicate
 * (point 2).
 *
 * Both halves are expressed in SQL rather than filtered in memory: the
 * in-partition repeats a `HAVING COUNT(*) > 1` alone would return are exactly
 * what the partitioned unique index already prevents, and on a large table they
 * are the bulk of the rows a naive probe would drag back.
 *
 * ⛔ Reads the object's table only. `_objectstack_sequences` is deliberately
 * absent: a duplicate whose counter was since merged is invisible to a
 * counter-keyed enumeration, and a driver that keeps no counters at all has the
 * same duplicates.
 */
export function buildDuplicateProbeSql(opts: {
  object: string;
  field: string;
  partitionField: string;
  globalTenant: string;
  client?: string;
}): string {
  const { object, field, partitionField, globalTenant, client } = opts;
  if (!isSafeIdentifier(object) || !isSafeIdentifier(field) || !isSafeIdentifier(partitionField)) {
    throw new Error(`unsafe identifier in duplicate probe: ${object}.${field}`);
  }
  const t = quoteIdent(object, client);
  const f = quoteIdent(field, client);
  const p = partitionExpression(partitionField, globalTenant, client);
  return (
    `SELECT ${f} AS dup_value, COUNT(*) AS holder_count, ` +
    `COUNT(DISTINCT ${p}) AS partition_count ` +
    `FROM ${t} WHERE ${f} IS NOT NULL ` +
    `GROUP BY ${f} ` +
    `HAVING COUNT(*) > 1 AND COUNT(DISTINCT ${p}) > 1 ` +
    `ORDER BY ${f}`
  );
}

/**
 * The holder rows behind one batch of duplicated values — ids, organizations
 * and creation timestamps, one row per holder, which is what makes the report
 * actionable per record rather than per value.
 *
 * `created_at` is platform-provisioned but an object may opt out of system
 * fields, so the caller retries without it; `withCreatedAt: false` is that
 * second attempt, and the holders it produces carry `createdAt: null`.
 */
export function buildHolderProbeSql(opts: {
  object: string;
  field: string;
  partitionField: string;
  valueCount: number;
  withCreatedAt: boolean;
  client?: string;
}): string {
  const { object, field, partitionField, valueCount, withCreatedAt, client } = opts;
  if (!isSafeIdentifier(object) || !isSafeIdentifier(field) || !isSafeIdentifier(partitionField)) {
    throw new Error(`unsafe identifier in holder probe: ${object}.${field}`);
  }
  if (!Number.isInteger(valueCount) || valueCount < 1) {
    throw new Error(`holder probe needs at least one value: ${object}.${field}`);
  }
  const t = quoteIdent(object, client);
  const f = quoteIdent(field, client);
  const p = quoteIdent(partitionField, client);
  const placeholders = Array.from({ length: valueCount }, () => '?').join(', ');
  const created = withCreatedAt ? `, ${quoteIdent('created_at', client)} AS created_at` : '';
  return (
    `SELECT ${quoteIdent('id', client)} AS holder_id, ${f} AS dup_value, ${p} AS organization${created} ` +
    `FROM ${t} WHERE ${f} IN (${placeholders}) ` +
    `ORDER BY ${f}, ${quoteIdent('id', client)}`
  );
}

/**
 * The live condition (point 4): every object/field whose `__global__` counter
 * is still standing BESIDE an organization-scoped one.
 *
 * An INNER JOIN, deliberately — "beside" is the whole claim. (The backfill's own
 * probe is a LEFT JOIN because it triggers a *repair*, which must also fire on a
 * fresh install where the organization-scoped counter does not exist yet. This
 * is a different question with a different answer.)
 *
 * This is the one probe that reads the driver-private counter table, because
 * this is the one fact that lives nowhere else. Point 5's "not keyed on
 * `_objectstack_sequences`" governs the duplicate inventory above, which is
 * about rows.
 */
export function buildLiveConditionProbeSql(sequencesTable: string, client?: string): string {
  if (!isSafeIdentifier(sequencesTable)) {
    throw new Error(`unsafe identifier in live-condition probe: ${sequencesTable}`);
  }
  const t = quoteIdent(sequencesTable, client);
  return (
    `SELECT g.object AS object, g.field AS field, g.last_value AS global_last_value, ` +
    `o.tenant_id AS organization, o.last_value AS organization_last_value ` +
    `FROM ${t} g JOIN ${t} o ON g.object = o.object AND g.field = o.field AND o.tenant_id <> ? ` +
    `WHERE g.tenant_id = ? ` +
    `ORDER BY g.object, g.field, o.tenant_id`
  );
}

/** Probe statement: does the counter table exist at all? */
export function buildSequencesPresenceProbeSql(sequencesTable: string, client?: string): string {
  if (!isSafeIdentifier(sequencesTable)) {
    throw new Error(`unsafe identifier in presence probe: ${sequencesTable}`);
  }
  return `SELECT tenant_id FROM ${quoteIdent(sequencesTable, client)} WHERE 1 = 0`;
}

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Which `(object, field)` pairs are in the population at all.
 *
 * An identifier field is one the platform mints or constrains — `autonumber`,
 * or any `unique` spelling. An object with none is not a candidate and is not
 * listed; an object that HAS them but is not organization-scoped is listed in
 * `skipped`, because a reader would otherwise be left wondering.
 */
export function collectScanTargets(
  objects: unknown[],
  opts: { organizationField: string; objectFilter?: string },
): { targets: DuplicateScanTarget[]; skipped: DuplicateSkippedTarget[] } {
  const targets: DuplicateScanTarget[] = [];
  const skipped: DuplicateSkippedTarget[] = [];

  for (const obj of Array.isArray(objects) ? (objects as Array<Record<string, unknown>>) : []) {
    const objectName = typeof obj?.name === 'string' ? obj.name.trim() : '';
    if (!objectName) continue;
    if (opts.objectFilter && objectName !== opts.objectFilter) continue;

    const entries = fieldEntriesOf(obj?.fields);
    const identifiers = entries.filter(({ def }) => {
      const unique = def?.unique;
      return def?.type === 'autonumber' || isUniqueDeclared(unique);
    });
    if (identifiers.length === 0) continue;

    if (!isSafeIdentifier(objectName)) {
      skipped.push({ object: objectName, reason: 'object name is not a plain SQL identifier' });
      continue;
    }

    // `tenancy.enabled === false` opts the object out of row-level organization
    // scoping (ADR-0066), so its uniqueness is NOT partitioned and a value
    // repeated across organizations is refused by a plain index rather than
    // hidden by a partitioned one. Out of the ruled population — and said out
    // loud, not dropped.
    const tenancy = obj?.tenancy as { enabled?: boolean; tenantField?: string } | undefined;
    if (tenancy?.enabled === false) {
      skipped.push({
        object: objectName,
        reason: 'object declares tenancy.enabled = false — its uniqueness is not organization-partitioned',
      });
      continue;
    }

    // Mirrors the driver's own `computeTenantField`: a declared name is honoured
    // only when the object really has that field, otherwise the platform column.
    const declared = tenancy?.tenantField;
    const partitionField =
      declared && entries.some(({ name }) => name === declared) ? declared : opts.organizationField;
    if (!isSafeIdentifier(partitionField)) {
      skipped.push({
        object: objectName,
        reason: `tenancy.tenantField '${String(declared)}' is not a plain SQL identifier`,
      });
      continue;
    }

    for (const { name, def } of identifiers) {
      if (!isSafeIdentifier(name)) {
        skipped.push({ object: objectName, field: name, reason: 'field name is not a plain SQL identifier' });
        continue;
      }
      const unique = def?.unique;
      targets.push({
        object: objectName,
        field: name,
        partitionField,
        identifier: def?.type === 'autonumber' ? 'autonumber' : 'unique',
        uniqueScope: unique === 'global' || unique === 'company' ? unique : unique ? 'organization' : null,
      });
    }
  }

  targets.sort((a, b) => a.object.localeCompare(b.object) || a.field.localeCompare(b.field));
  skipped.sort(
    (a, b) => a.object.localeCompare(b.object) || String(a.field ?? '').localeCompare(String(b.field ?? '')),
  );
  return { targets, skipped };
}

/**
 * ── The seam that ACCEPTS a query but never ANSWERS one (#10677) ───────────
 *
 * `resolveSeedTenancyExec` answers "is there a raw-SQL seam here?" by looking
 * for a callable — `typeof d.execute === 'function'`. That is a question about
 * the driver's SHAPE, and one driver in this repo satisfies the shape without
 * satisfying the contract: `InMemoryDriver.execute()` logs
 * `Raw execution not supported in InMemory driver` and returns `null`. It
 * neither throws nor is absent.
 *
 * `normalizeRows(null)` is `[]`, and `[]` is also what a real driver returns
 * for a SELECT that matched nothing. So the no-op seam produced the one
 * outcome #8928's ruling exists to forbid: `duplicates: []`, `skipped: []`,
 * `counters.status: "read"`, exit 0 — a clean bill of health from a probe that
 * never ran. Measured on `os migrate duplicates --database-url memory://qa`:
 * exit 0, an empty report, and three `Raw execution not supported` warnings on
 * stderr for the three statements it silently swallowed.
 *
 * The fix keys on the only thing that actually separates the two cases: a
 * driver that ANSWERS returns a RESULT SET, and a driver that cannot answer
 * returns no result set at all. "Absent" and "empty" stop being the same
 * observation. Nothing here names a driver — a seam is judged by what it
 * returns, so a future host with the same no-op shape is covered without an
 * allowlist to maintain.
 */

/**
 * Is `result` one of the result-set shapes a raw SELECT can come back as?
 *
 * The same three `normalizeRows` flattens, asked as a yes/no: a bare row array
 * (better-sqlite3 through knex), `{ rows }` (pg), and the `[rows, fields]`
 * tuple (mysql2) — an empty result set in any of those spellings is still a
 * result set, and still `true`. Everything else is the fourth thing a seam can
 * hand back, which is nothing: `null`, `undefined`, or a value the dialects do
 * not produce.
 *
 * This cannot lose rows that `normalizeRows` would have found. Every shape it
 * rejects is a shape `normalizeRows` already flattens to `[]`, so the change is
 * only ever "reported as unreadable" replacing "reported as zero rows".
 */
export function isResultSet(result: unknown): boolean {
  if (Array.isArray(result)) return true;
  if (typeof result === 'object' && result !== null) {
    return Array.isArray((result as { rows?: unknown }).rows);
  }
  return false;
}

/** Legal in every dialect this report supports, reads nothing, writes nothing. */
const SEAM_PREFLIGHT_SQL = 'select 1 as os_seam_probe';

const SEAM_NO_ANSWER_DETAIL =
  'the raw-SQL seam returned no result set — a seam that cannot answer is not a seam that answered "no rows"';

/**
 * Does the resolved seam decline to answer at all?
 *
 * ⚠️ A seam that THROWS is deliberately NOT reported here. Throwing is a
 * driver present and refusing loudly, and the per-probe `skipped` path already
 * records that honestly (`duplicate probe failed: <driver message>`), so an
 * install whose seam errors keeps exactly the behaviour it has today. Only a
 * seam that RETURNS a non-answer is the defect this guards, because only that
 * one is invisible in the report.
 */
export async function seamAnswersNothing(exec: SeedTenancyExec): Promise<boolean> {
  try {
    return !isResultSet(await exec(SEAM_PREFLIGHT_SQL, []));
  } catch {
    return false;
  }
}

/**
 * Wrap a seam so a probe that returns no result set FAILS instead of reading as
 * zero rows.
 *
 * The preflight above rejects a wholly no-op seam before the scan starts; this
 * covers the remainder of the class — a seam that answers one statement and not
 * the next. It adds no new refusal and no new report key: the throw lands in
 * the `catch` blocks the collector already has, so the outcome is a `skipped`
 * entry naming the reason, which is what this command's contract has always
 * promised for a target it could not read.
 */
export function answeringSeam(exec: SeedTenancyExec): SeedTenancyExec {
  return async (sql: string, params?: unknown[]) => {
    const result = await exec(sql, params);
    if (!isResultSet(result)) throw new Error(SEAM_NO_ANSWER_DETAIL);
    return result;
  };
}

/**
 * The canonical `createdAt` spelling for one holder row.
 *
 * `created_at` is a BUILTIN audit column: it is not in `datetimeFields`, so no
 * declared-field coercion reaches it — and the holder probe reads through the
 * raw-SQL seam anyway, so `formatOutput` does not run on this path at all. The
 * DIALECT therefore decides what lands in `row.created_at`: Postgres and MySQL
 * materialise a JS `Date`, SQLite and its siblings hand back canonical ISO-8601
 * UTC text. Pinned in
 * `packages/drivers/driver-sql/src/sql-driver-13567-audit-stamp-materialisation.test.ts`
 * §B3, which reads the same row raw through knex and still gets the dialect's
 * `Date` on the live cells.
 *
 * ⚠️ The reason is the SEAM, ⛔ not an `if (this.isSqlite)` gate inside
 * `formatOutput`. That gate is gone: #13973 ([ADR-0053 D-F1]) lifted both of
 * `formatOutput`'s timestamp passes — the `AUDIT_TIMESTAMP_COLUMNS` pass and
 * the `normalizeSqliteDatetimeOutput` pass over `datetimeFields` — out of it,
 * and they run on EVERY dialect now, so the record read door presents the
 * canonical text everywhere. This path simply never reaches that door, which is
 * why the divergence survives HERE after the driver closed it there.
 *
 * `DuplicateHolder.createdAt` is declared `string | null`, so this leaf consumer
 * is the side that owes the canonical spelling — the same form the `occurredAt`
 * mapper in `packages/metadata-protocol/src/protocol.ts` already uses. Without
 * it, `String(value)` runs `Date.prototype.toString` on the production default
 * driver and the operator reads
 *
 *     Sun Aug 30 2026 18:19:25 GMT+0800 (China Standard Time)
 *
 * where the same command against SQLite prints `2026-08-30T10:19:25.947Z`: the
 * operator's local zone baked in, whole seconds instead of milliseconds, no `Z`,
 * and not `Date.parse`-safe for anything consuming this command's JSON.
 *
 * NOT a tolerant fallback (#13973's standing prohibition). Nothing downstream is
 * taught to accept a second spelling; this produces ONE spelling for one instant,
 * whichever dialect produced it.
 *
 * Two arms are deliberately left exactly as they were:
 *
 *  - **`null` stays `null`.** An object may opt out of system fields, in which
 *    case the caller retries the probe without the column; that absence is not a
 *    timestamp to canonicalise.
 *  - **A `Date` carrying no time value keeps its verbatim rendering.**
 *    `toISOString()` THROWS on one (`RangeError: Invalid time value`), and
 *    `mysql2` hands back exactly that for a zero date. A non-instant has no
 *    canonical spelling, so it stays visibly wrong rather than taking down a
 *    command whose entire defect was a spelling in a report.
 */
export function canonicalHolderCreatedAt(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : String(value);
  }
  return String(value);
}

/** How many values one holder query asks about — bound-parameter limits are per dialect. */
const HOLDER_BATCH = 200;

/** [#47191] One database of the deployment, as the report's probes reach it. */
export interface DuplicateScanDatabase {
  exec: SeedTenancyExec;
  /** Its knex client name, the dialect the probes are quoted for. */
  client?: string;
  /** Does the engine keep this object's rows here? */
  holds: (object: string) => boolean;
}

export interface CollectDuplicateReportOptions {
  /**
   * The databases the deployment keeps its objects in. An object is probed in
   * the one that holds it, and its counters are read there too: each database
   * has a counter table of its own. An object that none holds is `skipped`.
   */
  databases: readonly DuplicateScanDatabase[];
  /** Flattens the three dialect result shapes — `normalizeRows` from metadata-protocol. */
  normalize: (result: unknown) => Array<Record<string, unknown>>;
  /** Every object the booted stack knows about. */
  objects: unknown[];
  database: string;
  globalTenant: string;
  organizationField: string;
  sequencesTable: string;
  objectFilter?: string;
  /** Injected so the contract test can pin a stable document. */
  now?: () => Date;
  /**
   * What the boot read of the installed apps, and why the scan is incomplete —
   * see {@link DuplicateIdentifierReport}. Required, like the pre-flight below:
   * a default `null` reads as "every installed app was probed".
   */
  installedPackages: InstalledPackagesReading | null;
  incomplete: string | null;
  /**
   * The `kernel:ready` index pre-flight, already collected — from
   * `collectRuntimeIndexPreflight` in `@objectstack/metadata-protocol`, which
   * owns the probes because it owns the migrations that build those indexes.
   *
   * ⚠️ REQUIRED rather than optional, deliberately. An optional section defaults
   * to `[]`, and `[]` is also what a database with nothing blocking produces —
   * so a caller that simply forgot to wire it would ship a clean bill of health
   * from a probe that never ran, which is the exact failure `#10677` closed on
   * the seam a few lines below. Making it required moves that mistake from
   * runtime silence to a compile error.
   */
  runtimeIndexPreflight: RuntimeIndexPreflight[];
}

/**
 * Run every probe and assemble the report.
 *
 * Read-only from end to end: SELECTs, no transaction, nothing written. A probe
 * that throws produces a `skipped` entry naming the driver's own message and
 * never aborts the run — a report that stopped at the first unreadable object
 * would be a report the operator cannot trust to be complete.
 */
export async function collectDuplicateIdentifierReport(
  opts: CollectDuplicateReportOptions,
): Promise<DuplicateIdentifierReport> {
  const { databases, normalize, globalTenant, organizationField, sequencesTable } = opts;
  const { targets, skipped } = collectScanTargets(opts.objects, {
    organizationField,
    ...(opts.objectFilter ? { objectFilter: opts.objectFilter } : {}),
  });

  const duplicates: DuplicateIdentifier[] = [];

  for (const target of targets) {
    const home = databases.find((d) => d.holds(target.object));
    if (!home) {
      skipped.push({
        object: target.object,
        field: target.field,
        reason: 'the datasource it is kept in has no SQL database this run reads',
      });
      continue;
    }
    const { exec, client } = home;
    let values: Array<{ value: string; holderCount: number }>;
    try {
      const rows = normalize(
        await exec(
          buildDuplicateProbeSql({
            object: target.object,
            field: target.field,
            partitionField: target.partitionField,
            globalTenant,
            ...(client ? { client } : {}),
          }),
        ),
      );
      values = rows
        .filter((r) => r.dup_value != null)
        .map((r) => ({ value: String(r.dup_value), holderCount: toNumber(r.holder_count) }));
    } catch (error) {
      skipped.push({
        object: target.object,
        field: target.field,
        reason: `duplicate probe failed: ${messageOf(error)}`,
      });
      continue;
    }
    if (values.length === 0) continue;

    const holdersByValue = new Map<string, DuplicateHolder[]>();
    let holderReadFailed: string | undefined;
    for (let i = 0; i < values.length; i += HOLDER_BATCH) {
      const batch = values.slice(i, i + HOLDER_BATCH).map((v) => v.value);
      let rows: Array<Record<string, unknown>> | undefined;
      for (const withCreatedAt of [true, false]) {
        try {
          rows = normalize(
            await exec(
              buildHolderProbeSql({
                object: target.object,
                field: target.field,
                partitionField: target.partitionField,
                valueCount: batch.length,
                withCreatedAt,
                ...(client ? { client } : {}),
              }),
              batch,
            ),
          );
          break;
        } catch (error) {
          holderReadFailed = messageOf(error);
        }
      }
      if (!rows) break;
      holderReadFailed = undefined;
      for (const row of rows) {
        if (row.dup_value == null) continue;
        const organization = row.organization == null ? null : String(row.organization);
        const holder: DuplicateHolder = {
          id: row.holder_id == null ? null : String(row.holder_id),
          organization,
          partition: organization ?? globalTenant,
          createdAt: canonicalHolderCreatedAt(row.created_at),
        };
        const key = String(row.dup_value);
        const list = holdersByValue.get(key);
        if (list) list.push(holder);
        else holdersByValue.set(key, [holder]);
      }
    }
    if (holderReadFailed) {
      // The value IS a duplicate — that much was measured — but this run cannot
      // say which rows hold it. Reported as a finding with no holders AND as a
      // skip, never as a clean read.
      skipped.push({
        object: target.object,
        field: target.field,
        reason: `holder rows unreadable: ${holderReadFailed}`,
      });
    }

    for (const { value, holderCount } of values) {
      const holders = (holdersByValue.get(value) ?? []).sort(
        (a, b) => a.partition.localeCompare(b.partition) || String(a.id).localeCompare(String(b.id)),
      );
      duplicates.push({
        object: target.object,
        field: target.field,
        value,
        holderCount,
        partitions: [...new Set(holders.map((h) => h.partition))].sort(),
        holders,
      });
    }
  }

  duplicates.sort(
    (a, b) =>
      a.object.localeCompare(b.object) || a.field.localeCompare(b.field) || a.value.localeCompare(b.value),
  );

  // ── The live condition (point 4) ────────────────────────────────────
  let counterStatus: 'read' | 'absent' = 'absent';
  const liveConditions: DuplicateLiveCondition[] = [];
  for (const { exec, client, holds } of databases) {
    try {
      await exec(buildSequencesPresenceProbeSql(sequencesTable, client));
    } catch {
      continue;
    }
    try {
      const rows = normalize(
        await exec(buildLiveConditionProbeSql(sequencesTable, client), [globalTenant, globalTenant]),
      );
      const byKey = new Map<string, DuplicateLiveCondition>();
      for (const row of rows) {
        const object = row.object == null ? '' : String(row.object);
        const field = row.field == null ? '' : String(row.field);
        const organization = row.organization == null ? '' : String(row.organization);
        if (!object || !field || !organization) continue;
        // A counter beside rows the engine does not keep here is not this object's.
        if (!holds(object)) continue;
        const key = `${object}.${field}`;
        const entry = byKey.get(key) ?? {
          object,
          field,
          globalLastValue: toNumber(row.global_last_value),
          organizationCounters: [],
        };
        entry.organizationCounters.push({
          organization,
          lastValue: toNumber(row.organization_last_value),
        });
        byKey.set(key, entry);
      }
      liveConditions.push(...byKey.values());
      counterStatus = 'read';
    } catch (error) {
      skipped.push({ object: sequencesTable, reason: `live-condition probe failed: ${messageOf(error)}` });
    }
  }
  liveConditions.sort((a, b) => a.object.localeCompare(b.object) || a.field.localeCompare(b.field));

  const objectsScanned = new Set(targets.map((t) => t.object)).size;
  const blocked = opts.runtimeIndexPreflight.filter((p) => p.status === 'blocked');
  return {
    report: 'duplicate-identifiers',
    reportVersion: 3,
    generatedAt: (opts.now?.() ?? new Date()).toISOString(),
    database: opts.database,
    globalPartition: globalTenant,
    filter: opts.objectFilter ? { object: opts.objectFilter } : null,
    installedPackages: opts.installedPackages,
    incomplete: opts.incomplete,
    counters: { table: sequencesTable, status: counterStatus },
    scanned: targets,
    skipped,
    duplicates,
    liveConditions,
    runtimeIndexPreflight: opts.runtimeIndexPreflight,
    summary: {
      objectsScanned,
      fieldsScanned: targets.length,
      duplicateValues: duplicates.length,
      duplicateRows: duplicates.reduce((total, d) => total + d.holderCount, 0),
      liveConditions: liveConditions.length,
      runtimeIndexesBlocked: blocked.length,
      runtimeIndexBlockingRows: blocked.reduce(
        (total, p) => total + p.groups.reduce((rows, g) => rows + g.rowCount, 0),
        0,
      ),
    },
  };
}

export default class MigrateDuplicates extends Command {
  static override description =
    'Report business identifiers already minted twice across the organization partitions, ' +
    'and the rows blocking the unique indexes the platform builds at run time, which os migrate plan does not name. ' +
    'Read-only inventory as JSON on stdout — never renumbers, deduplicates or rewrites anything. ' +
    "Run it BEFORE the boot-time backfill that stamps untenanted seed rows with the install's organization: " +
    'the repair overwrites the evidence.';

  static override examples = [
    '$ os migrate duplicates',
    '$ os migrate duplicates > duplicates-2026-08-17.json',
    '$ os migrate duplicates --object crm_case',
    '$ os migrate duplicates --database-url postgres://…',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database URL to inspect (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    object: Flags.string({
      description:
        'Restrict the scan to one object (recorded in the report, so a narrowed run cannot be mistaken for a full ' +
        'one). A name the deployment does not declare is refused',
    }),
  };

  /**
   * Output is ALWAYS the JSON document — there is no `--json` flag and no human
   * renderer, per the ruling's point 3: the report IS the deliverable, the
   * operator archives it, and a second renderer would be a second contract to
   * keep true. stdout is therefore reserved for the payload for the whole run
   * (`jsonOutput: true`), so the boot's own log lines go to stderr (commit 2b641ddd4).
   */
  async run(): Promise<void> {
    const { flags } = await this.parse(MigrateDuplicates);

    let stack;
    try {
      // Read-only boot: `deferSchemaDdl` holds back create-table/add-column DDL
      // and suppresses the artifact seed, `readOnlyProbe` refuses to bring a
      // missing sqlite file into existence. Between them this command cannot
      // change the install it is describing.
      stack = await bootSchemaStack({
        jsonOutput: true,
        ...(flags['database-url'] ? { databaseUrl: flags['database-url'] } : {}),
        // The deployment's composition with the apps installed on it, whose
        // datasources are connected as `os serve` connects them. Without a
        // config or a compiled artifact the installed apps are composed alone.
        composeHostStack: true,
        composeInstalledPackages: true,
        composeDeclaredDatasources: true,
        ...previewedBoot(false),
      });
    } catch (error: unknown) {
      await emitJson({ error: 'boot_failed', detail: messageOf(error), ...errorCodeFields(error) }, 1, { compact: true });
      return;
    }

    try {
      // [#21644] `collectScanTargets` keeps only the objects it would probe, so
      // a name this registry does not declare would be dropped without a word
      // and the report would read "no duplicates" over a scan of nothing.
      // Refused before any probe, against the set the scan draws from.
      refuseUndeclaredObjects(
        flags.object === undefined ? undefined : [flags.object],
        stack
          .allObjects()
          .map((o) => (o as { name?: unknown } | null)?.name)
          .filter((name): name is string => typeof name === 'string'),
      );

      const {
        resolveSeedTenancyExec,
        normalizeRows,
        collectRuntimeIndexPreflight,
        runtimeIndexProbes,
        GLOBAL_TENANT,
        ORGANIZATION_FIELD,
        SEQUENCES_TABLE,
      } = await import('@objectstack/metadata-protocol');

      // Loud absence, never a clean empty report: a driver that cannot be
      // grouped by value from here must say so, because "zero duplicates"
      // would be indistinguishable from "never looked".
      //
      // TWO ways a seam fails to be one, and the second is the whole of #10677:
      // it can be missing (`resolveSeedTenancyExec` returns undefined), or it
      // can be present, accept every statement and answer none of them. The
      // resolver only ever saw the first, because it judges the driver's SHAPE
      // (`typeof d.execute === 'function'`) and a no-op `execute` has the right
      // shape. So the seam is asked one trivial question before the scan
      // starts, and a seam that returns no RESULT SET is absent, not empty.
      //
      // [#47191] Asked of every database this deployment keeps an object in, and
      // the probes run there. The engine's default driver was asked before: the
      // primary, which is the local fallback file where the config declares the
      // default datasource by host and port, so the report was clean over a
      // server that nobody had read.
      const { drivers, driverOf, allObjects } = stack;
      const homes = new Set(
        (allObjects() as Array<{ name?: unknown } | null>)
          .flatMap((o) => (typeof o?.name === 'string' ? [driverOf({ table: o.name })] : [])),
      );
      const holding = drivers.filter((d) => homes.has(d));
      const databases: DuplicateScanDatabase[] = [];
      for (const driver of holding.length > 0 ? holding : drivers.slice(0, 1)) {
        const exec = resolveSeedTenancyExec({ driver });
        if (!exec || (await seamAnswersNothing(exec))) {
          databases.length = 0;
          break;
        }
        const client = (driver.config as { client?: unknown } | undefined)?.client;
        databases.push({
          // Wrapped, not bare: the preflight cleared the seam as a whole, and this
          // keeps every individual probe held to the same standard — one that
          // returns no result set becomes a `skipped` entry (or an `unreadable`
          // index) rather than zero findings.
          exec: answeringSeam(exec),
          ...(client ? { client: String(client) } : {}),
          holds: (object) => driverOf({ table: object }) === driver,
        });
      }
      if (databases.length === 0) {
        await emitJson(
          {
            error: 'no_sql_seam',
            detail:
              'The active driver exposes no usable raw SQL seam — it is either absent, or present but ' +
              'returning no result set — so the data-side duplicate probe cannot run. ' +
              'This report supports the SQL drivers (sqlite / postgres / mysql / turso).',
          },
          1,
          { compact: true },
        );
        return;
      }

      // The `kernel:ready` pre-flight (#8725), through the same wrapped seams: a
      // probe that answers nothing lands as `unreadable` rather than as an index
      // with nothing blocking it. Each index is asked about where its table is,
      // or in the first database for a table that none of them holds.
      const probes = runtimeIndexProbes();
      const runtimeIndexPreflight: Awaited<ReturnType<typeof collectRuntimeIndexPreflight>> = [];
      for (const database of databases) {
        const migrations = [...new Set(probes
          .filter((p) => (databases.find((d) => d.holds(p.table)) ?? databases[0]) === database)
          .map((p) => p.migration))];
        if (migrations.length === 0) continue;
        runtimeIndexPreflight.push(...await collectRuntimeIndexPreflight(database.exec, {
          ...(database.client ? { client: database.client } : {}),
          migrations,
        }));
      }
      const order = probes.map((p) => p.migration);
      runtimeIndexPreflight.sort((a, b) => order.indexOf(a.migration) - order.indexOf(b.migration));

      const report = await collectDuplicateIdentifierReport({
        databases,
        runtimeIndexPreflight,
        normalize: normalizeRows,
        objects: stack.allObjects(),
        installedPackages: installedPackagesOf(stack.composition),
        incomplete: verifiedRunIncomplete(stack.composition, 'No duplicate found',
          describeUnloadableHostConfig(stack.composition))?.error ?? null,
        database: reportedDatabase(stack).database,
        globalTenant: GLOBAL_TENANT,
        organizationField: ORGANIZATION_FIELD,
        sequencesTable: SEQUENCES_TABLE,
        ...(flags.object ? { objectFilter: flags.object } : {}),
      });

      await emitJson(report);
    } catch (error: unknown) {
      if (isExitSignal(error)) throw error;
      await emitJson(
        { error: 'report_failed', detail: messageOf(error), ...errorCodeFields(error) },
        1,
        { compact: true },
      );
    } finally {
      await stack.shutdown();
    }
  }
}
