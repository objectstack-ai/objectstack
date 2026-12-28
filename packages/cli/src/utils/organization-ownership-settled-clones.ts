// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The second half of the two settlements of `organization-ownership-apply.ts`
 * that turn the stored copy of a declaration into a clone — `declared-webhooks`
 * and `declared-rule-copies` (ADR-0131 D2, D10). A settled copy stands under
 * the clone's name, owned by the administrator, and the declaration it came
 * from has a switch row. This module finds the clones whose declaration has NO
 * switch row, so a re-run of the ownership upgrade finishes what an interrupted
 * run began — also on a database an earlier release recorded as complete.
 *
 * A clone's name alone proves nothing: an administrator may have written a row
 * of that name by hand and want both. So a clone is finished only on evidence
 * the settlement or the retired seeder left in the database
 * ({@link evidenceOf}), and every other one is reported, by name, with the two
 * ways out. Only under `single`: under a wall the settlement writes nothing.
 *
 * Reads only. The writes are the ceremony's own (`finishSettledClones` there).
 */

import { predicateSql, columnListSql, columnNameOf, PRIMARY_DATABASE, type OrganizationOwnershipPlan, type Sql } from './organization-ownership-plan.js';
import type { CeremonyCheckpoint, DeclaredSharingRulesPort, DeclaredWebhooksPort } from './organization-ownership-apply.js';

/** The `name` column's length on `sys_webhook` and `sys_sharing_rule`. */
export const NAME_MAX = 100;

/** The `n`th name a settled copy of `base` may take: `<base>_custom`, `<base>_custom_2`, … within {@link NAME_MAX}. */
export function cloneNameOf(base: string, n: number): string {
  const suffix = n === 1 ? '_custom' : `_custom_${n}`;
  return `${base.slice(0, NAME_MAX - suffix.length)}${suffix}`;
}

const CLONE_SUFFIX = /_custom(?:_([1-9]\d*))?$/;

/** The names of `declared` a row called `name` can be the clone of: two or more only when the length cut them alike. */
export function clonedNamesOf(name: string, declared: Iterable<string>): string[] {
  const suffix = CLONE_SUFFIX.exec(name);
  const n = suffix?.[1] === undefined ? 1 : Number(suffix[1]);
  if (!suffix || (suffix[1] !== undefined && n < 2)) return [];
  return [...new Set(declared)].filter((base) => cloneNameOf(base, n) === name).sort();
}

export type SettledKind = 'webhook' | 'sharing_rule';

const KINDS = {
  webhook: { table: 'sys_webhook', noun: 'webhook' },
  sharing_rule: { table: 'sys_sharing_rule', noun: 'sharing rule' },
} as const;

/** One holder of a declared name, as the ceremony's ports list them. */
export interface DeclaredItem {
  name: string;
  packageId: string | null;
  /** `false`: its plugin refuses to serve the declaration, so it is not on whatever its switch says. */
  served: boolean;
  /** The object the declaration is about, when the port says it. */
  object?: string | null;
  /** `false`: declared inactive, so it is off until a switch row turns it on. */
  active?: boolean;
}

type DeclarationPorts = { declaredSharingRules?: DeclaredSharingRulesPort; declaredWebhooks?: DeclaredWebhooksPort; declarationsIncomplete?: string | null };

/** {@link SettledClonesInput.declared} behind the ceremony's ports. */
export async function declarationsOf(kind: SettledKind, ports: DeclarationPorts): ReturnType<SettledClonesInput['declared']> {
  const items = await declaredItemsOf(kind, ports);
  if (items === null) return { items: [], disabled: [], incomplete: 'this run has no registry to read them from' };
  const disabled = await (kind === 'webhook' ? ports.declaredWebhooks : ports.declaredSharingRules)?.disabled?.();
  return { items, disabled: (disabled ?? []).map((d) => ({ ...d, served: false })), incomplete: ports.declarationsIncomplete ?? null };
}

/** The declared items of `kind` behind the ceremony's ports; `null` when the run has none to ask. */
async function declaredItemsOf(
  kind: SettledKind,
  ports: DeclarationPorts,
): Promise<readonly DeclaredItem[] | null> {
  if (kind === 'webhook') return (await ports.declaredWebhooks?.list())?.map((d) => ({ ...d, served: true })) ?? null;
  return (
    (await ports.declaredSharingRules?.rules())?.map((r) => ({
      name: r.name, packageId: r.packageId ?? null, served: r.refused === null, object: r.object ?? null, active: r.active ?? true,
    })) ?? null
  );
}

/** What the ledger says of the sharing rules' first pass ({@link SettledClonesInput.rules}). */
export interface RulesPass {
  /**
   * Whether this run reaches the settlement for the first time: neither it nor
   * the mirror deletion after it is in the ledger. Until then the retired
   * seeder's row under a declared name still stands, so its absence says
   * something.
   */
  first: boolean;
  /**
   * The names `sys_sharing_rule` held when the first pass could not read what
   * the deployment declares (`CeremonyCheckpoint.notLookedAt`): what that pass
   * would have decided on, kept for the one that can.
   */
  stoodThen: readonly string[] | null;
}

/** {@link RulesPass} by the ledger a run found, whatever inventory it was recorded under. */
export const rulesPassOf = (stored: CeremonyCheckpoint | null): RulesPass => ({
  first: !stored?.completed?.['declared-rule-copies'] && !stored?.completed?.['mirror-deletion'],
  stoodThen: stored?.notLookedAt?.['declared-rule-copies']?.ruleNames ?? null,
});

/** What the operator reads when a run could not read everything the deployment declares. */
export const notCheckedLine = (reason: string): string =>
  'NOT CHECKED: whether a stored webhook or sharing rule named as the upgrade names a settled copy (NAME_custom), or one a ' +
  'package\'s seeder wrote and somebody edited, stands beside a declared one that has no switch row. What this deployment ' +
  `declares could not all be read: ${reason}. Everything else in this answer stands. Resolve that and run the same command ` +
  'again: --apply does not record this part as looked at.';

export interface SettledClonesInput {
  plan: OrganizationOwnershipPlan;
  /** The SQL seam of a database the plan names. */
  sqlOf(database: string): Sql;
  /**
   * Every holder of every declared name, those of a disabled package apart,
   * and why the list is short of what the deployment declares, or `null`.
   * Asked only when a stored row depends on the answer.
   */
  declared(): Promise<{ items: readonly DeclaredItem[]; disabled: readonly DeclaredItem[]; incomplete: string | null }>;
  rules: RulesPass;
}

/** A clone whose declaration is due to be switched off. */
export interface UnfinishedClone {
  id: string;
  table: string;
  clone: string;
  declared: string;
  packageId: string | null;
}

export interface SettledClones {
  due: UnfinishedClone[];
  /** What the operator reads before the first write: the due ones, then the undecided ones. */
  warnings: string[];
  /** The undecided ones, one line each. */
  undecided: string[];
  /** Why nothing was decided: the declarations could not all be read. `null` when they were, or no row depends on them. */
  notChecked: string | null;
  /** With {@link notChecked}, on the sharing rules' first pass: the names a later pass decides on ({@link RulesPass.stoodThen}). */
  ruleNames?: string[];
}

const NONE: SettledClones = { due: [], warnings: [], undecided: [], notChecked: null };
const IN_CHUNK = 200;
const SEEDED = ['package', 'platform'];

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const isTrue = (value: unknown): boolean => value === true || value === 1 || value === '1' || value === 'true';

/** Where the operator sets a declaration's switch. The door takes `?package=` for a webhook and no query for a sharing rule. */
export function activationDoor(kind: SettledKind, name: string, packageId: string | null): string {
  return `POST /api/v1/security/_activation/${kind}/${name}${kind !== 'webhook' || packageId === null ? '' : `?package=${packageId}`}`;
}

/** The tables of the plan, each with its seam and its columns. */
class Tables {
  private readonly seen = new Map<string, Promise<ReadonlySet<string>>>();

  constructor(private readonly input: SettledClonesInput) {}

  of(object: string): Array<{ table: string; sql: Sql }> {
    return this.input.plan.tables
      .filter((t) => t.object === object && t.physical === 'present')
      .flatMap((t) => t.tables.map((table) => ({ table, sql: this.input.sqlOf(t.database ?? PRIMARY_DATABASE) })));
  }

  columns(table: string, sql: Sql): Promise<ReadonlySet<string>> {
    const known = this.seen.get(table);
    if (known) return known;
    const read = sql
      .read(table, columnListSql(sql.dialect), [table])
      .then((rows) => new Set(rows.map(columnNameOf).filter((c): c is string => c !== null)));
    this.seen.set(table, read);
    return read;
  }

  /** Rows of `object` whose `column` is one of `values`, on every physical table that has `needs`. */
  async where(object: string, column: string, values: readonly string[], needs: readonly string[], fixed: ReadonlyArray<[string, string]> = []): Promise<Record<string, unknown>[]> {
    const out: Record<string, unknown>[] = [];
    for (const { table, sql } of this.of(object)) {
      const cols = await this.columns(table, sql);
      if (![column, ...needs, ...fixed.map(([c]) => c)].every((c) => cols.has(c))) continue;
      const q = (c: string): string => sql.q(c, table);
      const select = [...new Set([column, ...needs])].map((c) => `${q(c)} AS ${q(c)}`).join(', ');
      for (let i = 0; i < values.length; i += IN_CHUNK) {
        const chunk = values.slice(i, i + IN_CHUNK);
        out.push(...(await sql.read(
          table,
          `SELECT ${select} FROM ${q(table)} WHERE ${[`${q(column)} IN (${chunk.map(() => '?').join(', ')})`, ...fixed.map(([c]) => `${q(c)} = ?`)].join(' AND ')}`,
          [...chunk, ...fixed.map(([, v]) => v)],
        )));
      }
    }
    return out;
  }
}

interface Candidate {
  id: string;
  table: string;
  name: string;
  object: string | null;
  packageId: string | null;
}

/** The administrator's rows of `kind` whose name ends as a clone's does. */
async function candidatesOf(tables: Tables, kind: SettledKind): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (const { table, sql } of tables.of(KINDS[kind].table)) {
    const cols = await tables.columns(table, sql);
    if (!cols.has('name') || !cols.has('managed_by')) continue;
    const q = (c: string): string => sql.q(c, table);
    const select = ['id', 'name', 'object_name', 'package_id'].filter((c) => cols.has(c));
    const rows = await sql.read(
      table,
      `SELECT ${select.map((c) => `${q(c)} AS ${q(c)}`).join(', ')} FROM ${q(table)} WHERE ${q('managed_by')} = ? AND ${q('name')} LIKE ? ORDER BY ${q('id')}`,
      ['admin', '%custom%'],
    );
    for (const row of rows) {
      if (!CLONE_SUFFIX.test(String(row.name))) continue;
      out.push({ id: String(row.id), table, name: String(row.name), object: text(row.object_name), packageId: text(row.package_id) });
    }
  }
  return out;
}

/** Whether `kind`'s table holds a package's copy somebody edited: the settlement's own, once it knows the declared names. */
async function editedCopies(tables: Tables, kind: SettledKind): Promise<boolean> {
  for (const { table, sql } of tables.of(KINDS[kind].table)) {
    const cols = await tables.columns(table, sql);
    if (!cols.has('managed_by') || !cols.has('customized')) continue;
    const where = predicateSql(sql, table, cols, [{ column: 'managed_by', in: SEEDED }, { column: 'customized', equals: true }]);
    if ((await sql.count(table, `SELECT COUNT(*) AS n FROM ${sql.q(table, table)} WHERE ${where.text}`, where.params)) > 0) return true;
  }
  return false;
}

/** Every name `sys_sharing_rule` holds. */
async function ruleNamesOf(tables: Tables): Promise<string[]> {
  const out = new Set<string>();
  for (const { table, sql } of tables.of(KINDS.sharing_rule.table)) {
    if (!(await tables.columns(table, sql)).has('name')) continue;
    for (const row of await sql.read(table, `SELECT ${sql.q('name', table)} AS ${sql.q('name', table)} FROM ${sql.q(table, table)}`)) out.add(String(row.name));
  }
  return [...out].sort();
}

/** Whether every switch row can be read with the package it names. */
async function switchesReadable(tables: Tables): Promise<boolean> {
  const ledgers = tables.of('sys_metadata_activation');
  for (const { table, sql } of ledgers) if (!(await tables.columns(table, sql)).has('package_id')) return false;
  return ledgers.length > 0;
}

/** The ids among `ids` whose audit history says the row was once a package's own copy. */
async function auditedCopies(tables: Tables, kind: SettledKind, ids: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const row of await tables.where('sys_audit_log', 'record_id', ids, ['old_value', 'new_value'], [['object_name', KINDS[kind].table]])) {
    for (const raw of [row.old_value, row.new_value]) {
      let value: unknown = raw;
      if (typeof raw === 'string') {
        try {
          value = JSON.parse(raw);
        } catch {
          continue;
        }
      }
      if (!value || typeof value !== 'object') continue;
      const { managed_by: managedBy, customized } = value as Record<string, unknown>;
      if (SEEDED.includes(String(managedBy)) || isTrue(customized)) out.add(String(row.record_id));
    }
  }
  return out;
}

/**
 * Whether the retired seeder, which kept a row under every declared rule's
 * name, ran on this database: a row of its own still stands, or a metadata
 * ledger still has the organization column that release declared and no later
 * one does (this ceremony drops it, after the settlement).
 */
async function ruleSeederRan(tables: Tables, plan: OrganizationOwnershipPlan): Promise<boolean> {
  if (plan.tables.some((t) => ['sys_metadata_history', 'sys_metadata_commit', 'sys_metadata_audit'].includes(t.object) && t.organizationColumn === 'present')) return true;
  for (const { table, sql } of tables.of(KINDS.sharing_rule.table)) {
    const cols = await tables.columns(table, sql);
    if (!cols.has('managed_by')) continue;
    const where = predicateSql(sql, table, cols, [{ column: 'managed_by', in: SEEDED }]);
    if ((await sql.count(table, `SELECT COUNT(*) AS n FROM ${sql.q(table, table)} WHERE ${where.text}`, where.params)) > 0) return true;
  }
  return false;
}

/**
 * What proves that a clone-named row left the declared name itself, or `false`:
 *
 *  - a webhook whose id is `whk_…`: only the retired seeder minted those, and
 *    only the settlement hands a seeded row to the administrator;
 *  - a sharing rule that names a package: an administrator's rule names none;
 *  - an audit entry that knew the row as a package's copy.
 */
function evidenceOf(kind: SettledKind, row: Candidate, audited: ReadonlySet<string>): boolean {
  return (kind === 'webhook' ? row.id.startsWith('whk_') : row.packageId !== null) || audited.has(row.id);
}

/** Every clone of `kind` whose declaration has no switch row: due where proven, else undecided. */
export async function findSettledClones(kind: SettledKind, input: SettledClonesInput): Promise<SettledClones> {
  if (input.plan.posture !== 'single') return NONE;
  const tables = new Tables(input);
  const candidates = await candidatesOf(tables, kind);
  if (candidates.length === 0 && !(await editedCopies(tables, kind))) return NONE;
  const { items: declared, disabled, incomplete } = await input.declared();
  const { first, stoodThen } = input.rules;
  if (incomplete !== null) {
    // A holder this run cannot see may be the one the row came from: nothing is decided.
    const keep = kind === 'sharing_rule' && (stoodThen ?? (first && (await ruleSeederRan(tables, input.plan)) ? await ruleNamesOf(tables) : null));
    return { ...NONE, warnings: [notCheckedLine(incomplete)], notChecked: incomplete, ...(keep ? { ruleNames: [...keep] } : {}) };
  }
  const { noun } = KINDS[kind];
  const names = new Set(declared.map((d) => d.name));
  const clones = candidates
    // A row under a declared name of its own is the settlement's, not a clone.
    .filter((row) => !names.has(row.name))
    .map((row) => ({ row, bases: clonedNamesOf(row.name, names) }))
    .filter(({ bases }) => bases.length > 0);
  const offNames = new Set(disabled.map((d) => d.name).filter((name) => !names.has(name)));
  const besideDisabled = candidates
    .filter((row) => !names.has(row.name) && !offNames.has(row.name))
    .map((row) => ({ row, bases: clonedNamesOf(row.name, offNames) }))
    .filter(({ bases }) => bases.length > 0);
  if (clones.length === 0 && besideDisabled.length === 0) return NONE;
  if (!(await switchesReadable(tables))) {
    const line =
      `${[...clones, ...besideDisabled].map(({ row }) => `${row.table} ${row.id} ${row.name}`).join(', ')}: named as the upgrade names the ` +
      `stored copy of a declared ${noun}, but sys_metadata_activation, or its package_id column, is missing on this database, so ` +
      'whether the declared one has a switch row cannot be read, and nothing is changed. Boot this release against the ' +
      'database once (its schema sync adds it), then run this again.';
    return { ...NONE, warnings: [line], undecided: [line] };
  }

  const bases = [...new Set([...clones, ...besideDisabled].flatMap((c) => c.bases))].sort();
  const switches = new Map<string, Set<string | null>>();
  for (const row of await tables.where('sys_metadata_activation', 'name', bases, ['package_id'], [['metadata_type', kind]])) {
    const name = String(row.name);
    switches.set(name, (switches.get(name) ?? new Set()).add(text(row.package_id)));
  }
  const standing = new Set((await tables.where(KINDS[kind].table, 'name', bases, [])).map((r) => String(r.name)));
  const audited = await auditedCopies(tables, kind, clones.map((c) => c.row.id));
  const seeded = kind === 'sharing_rule' && (stoodThen !== null || (first && (await ruleSeederRan(tables, input.plan))));
  // What the first pass saw, when a later one decides for it: the row was a clone then, and the declared name had no row.
  const absentThen = (clone: string, name: string): boolean => stoodThen === null || (stoodThen.includes(clone) && !stoodThen.includes(name));

  const out: SettledClones = { due: [], warnings: [], undecided: [], notChecked: null };
  for (const { row, bases: from } of clones) {
    // A switch row for the package, or for no package, answers for the
    // declaration, on or off: the operator's own word is never overwritten.
    const open = declared.filter((d) => from.includes(d.name) && !switches.get(d.name)?.has(null) && !switches.get(d.name)?.has(d.packageId));
    if (open.length === 0) continue;
    const own = row.packageId === null ? open : open.filter((d) => d.packageId === row.packageId);
    const packages = [...new Set(own.map((d) => d.packageId))];
    const holder = own[0];
    if (from.length === 1 && packages.length === 1 && holder && !switches.has(holder.name)) {
      const renamedOut = seeded && own.some((d) => d.served) && !standing.has(holder.name) && absentThen(row.name, holder.name) && row.object !== null && own.some((d) => d.object === row.object);
      if (evidenceOf(kind, row, audited) || renamedOut) {
        const due = { id: row.id, table: row.table, clone: row.name, declared: holder.name, packageId: holder.packageId };
        out.due.push(due);
        // Its switch row is written once: a second package's clone of the name finds one that is not its own.
        switches.set(holder.name, new Set([holder.packageId]));
        out.warnings.push(
          `${row.table} ${row.id}: ${row.name} is the administrator's own ${noun}, made of the stored copy of the declared ` +
            `${holder.name}, whose switch was not written yet. --apply switches ${holder.name} off` +
            `${kind === 'sharing_rule' ? ' and removes the grants made under it' : ''}.`,
        );
        continue;
      }
    }
    // Not on, or the settlement still has the row under that name to settle.
    const on = open.filter((d) => d.served && !standing.has(d.name));
    if (on.length === 0) continue;
    const what =
      `${row.table} ${row.id}: the administrator's own ${noun} ${row.name} has the name the upgrade gives the stored copy ` +
      `of the declared ${noun} ${[...new Set(on.map((d) => d.name))].join(' or ')}`;
    const holders = [...new Set(on.map((d) => d.packageId ?? 'the environment'))].sort();
    if (kind === 'sharing_rule' && from.length === 1 && holders.length > 1) {
      out.undecided.push(
        `${what}, which ${holders.length} holders declare (${holders.join(', ')}). A rule two holders declare is served to nobody and ` +
          'cannot be switched, so nothing is changed. Once one of them declares it, it is on beside this one: run the plan again then.',
      );
      continue;
    }
    const doors = [...new Set(on.map((d) => activationDoor(kind, d.name, d.packageId)))].join(', ');
    out.undecided.push(
      `${what}, which has no switch row and ${on.every((d) => d.active === false) ? 'is declared inactive, so it is off until a later version declares it active' : 'is on beside it'}. ` +
        'Nothing in the database says whether both are meant, so neither is changed. If ' +
        `${row.name} replaces the declared one, switch that one off (${doors} with { "enabled": false }); if both are ` +
        'meant, write its switch as on (the same address with { "enabled": true }), and this line is not reported again.',
    );
  }
  for (const { row, bases: from } of besideDisabled) {
    const open = disabled.filter((d) => from.includes(d.name) && !switches.get(d.name)?.has(null) && !switches.get(d.name)?.has(d.packageId));
    if (open.length === 0) continue;
    out.undecided.push(
      `${row.table} ${row.id}: the administrator's own ${noun} ${row.name} has the name the upgrade gives the stored copy of the ` +
        `${noun} ${[...new Set(open.map((d) => d.name))].join(' or ')}, which a disabled package declares (${[...new Set(open.map((d) => d.packageId))].sort().join(', ')}) ` +
        'and which has no switch row: switching the package on puts the declared one beside it. Run the plan again once it is on.',
    );
  }
  out.warnings.push(...out.undecided);
  return out;
}
