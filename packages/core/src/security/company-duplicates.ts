// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44085, ADR-0120, the note of 2026-12-27 under D1] Which records cannot be
 * put in a company, because a record of that company already holds the same
 * value of a `unique: 'company'` field or index.
 *
 * A record that changes company takes its values along, and the company may hold
 * one of them. Then that one record is refused. The preview of a move says so
 * before anything is written, and the fill of old records leaves the record
 * without a company and lists it. Both ask here, so both judge alike.
 *
 * It is a forecast. The database decides on the write, also about what this
 * cannot see: a value another writer stores meanwhile, and two records of one
 * run whose values differ only in a way the database's collation ignores.
 */

import { isCompanyUnique } from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';
import { resolveTenantFieldName } from './tenant-field.js';

type AnyRec = Record<string, unknown>;

const COMPANY_FIELD: string = SystemFieldName.OWNING_COMPANY_ID;

/**
 * The columns of each `unique: 'company'` key of an object, a field's and a
 * declared index's alike, without the organization and the company: those two
 * are in every such key.
 */
export function companyUniqueKeysOf(object: unknown): string[][] {
  const { fields, indexes } = (object ?? {}) as { fields?: Record<string, { unique?: unknown } | undefined>; indexes?: unknown };
  const listed: string[][] = Object.entries(fields ?? {}).filter(([, field]) => isCompanyUnique(field?.unique)).map(([name]) => [name]);
  for (const index of Array.isArray(indexes) ? indexes as Array<{ fields?: unknown; unique?: unknown } | undefined> : []) {
    if (isCompanyUnique(index?.unique) && Array.isArray(index?.fields)) listed.push(index.fields.map(String));
  }
  const scope = new Set([COMPANY_FIELD, resolveTenantFieldName(object)]);
  const keys = listed.map((columns) => columns.filter((column) => !scope.has(column)));
  return keys.filter((key, i) => keys.findIndex((other) => sameColumns(other, key)) === i);
}

function sameColumns(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((column) => b.includes(column));
}

/** One record that would be put in a company, with the columns {@link CompanyDuplicates.columns} names. */
export interface CompanyPlacement {
  readonly row: AnyRec;
  readonly companyId: string;
}

/** The one read this module makes: the engine's `find`, as the system. */
export type CompanyDuplicateFind = (object: string, query: AnyRec) => Promise<unknown>;

/** The records of one key and one company, with the values each holds in the key's columns. */
interface Group {
  readonly organizationId: unknown;
  readonly companyId: string;
  readonly members: Array<{ at: number; values: unknown[] }>;
}

/**
 * Judges the records of one object, in the order they would be written. It
 * remembers what it has let through: of two records with one value that go to
 * the same company, the first goes and the second does not.
 */
export class CompanyDuplicates {
  /** The columns a row has to carry to be judged. */
  readonly columns: readonly string[];
  private readonly keys: string[][];
  private readonly organizationField: string | null;
  private readonly taken = new Set<string>();

  constructor(
    private readonly object: string,
    definition: unknown,
    private readonly find: CompanyDuplicateFind,
    /** False while no record can be in a company yet, so there is nothing to compare with. */
    private readonly stored = true,
  ) {
    this.keys = companyUniqueKeysOf(definition);
    this.organizationField = resolveTenantFieldName(definition);
    this.columns = this.keys.length === 0 ? [] : [...new Set(
      ['id', ...(this.organizationField ? [this.organizationField] : []), ...this.keys.flat()],
    )];
  }

  /** Whether the object has such a key at all. Without one nothing is read and nothing is refused. */
  get judges(): boolean {
    return this.keys.length > 0;
  }

  /** Forget what was let through: it is written now, or its write was refused, and the next question reads which. */
  forget(): void {
    this.taken.clear();
  }

  /** The positions, in `placements`, of the records the company cannot take. */
  async refusedOf(placements: readonly CompanyPlacement[]): Promise<Set<number>> {
    const refused = new Set<number>();
    if (!this.judges || placements.length === 0) return refused;
    /** Per record, what it would hold in its company. */
    const holds = placements.map((): string[] => []);
    for (const [k, key] of this.keys.entries()) {
      const groups = new Map<string, Group>();
      placements.forEach(({ row, companyId }, at) => {
        const organizationId = this.organizationField ? row[this.organizationField] ?? null : undefined;
        const values = key.map((column) => row[column]);
        // An empty value exempts the record, and so does a missing organization (ADR-0131 D1).
        if (organizationId === null || !values.every(comparable)) return;
        const scope = JSON.stringify([k, organizationId, companyId]);
        holds[at]!.push(JSON.stringify([scope, values.map((value) => String(value instanceof Date ? value.getTime() : value))]));
        const group = groups.get(scope);
        if (group) group.members.push({ at, values });
        else groups.set(scope, { organizationId, companyId, members: [{ at, values }] });
      });
      if (!this.stored) continue;
      for (const group of groups.values()) {
        // One read for all of them; only where it finds a holder, one for each,
        // so that the database compares the values and not this process.
        if (!await this.isHeld(key, group, group.members)) continue;
        for (const member of group.members) {
          if (group.members.length === 1 || await this.isHeld(key, group, [member])) refused.add(member.at);
        }
      }
    }
    placements.forEach((_, at) => {
      if (refused.has(at)) return;
      if (holds[at]!.some((value) => this.taken.has(value))) refused.add(at);
      else for (const value of holds[at]!) this.taken.add(value);
    });
    return refused;
  }

  /** Does a record of the company hold a value of one of `members` in every column of `key`? */
  private async isHeld(key: readonly string[], { organizationId, companyId }: Group, members: Group['members']): Promise<boolean> {
    const where: AnyRec = { [COMPANY_FIELD]: companyId };
    if (this.organizationField) where[this.organizationField] = organizationId;
    key.forEach((column, i) => {
      const values = [...new Set(members.map((member) => member.values[i]))];
      where[column] = values.length === 1 ? values[0] : { $in: values };
    });
    const context = { isSystem: true, positions: [], permissions: [], ...(organizationId !== undefined ? { tenantId: organizationId } : {}) };
    const rows = await this.find(this.object, { where, fields: ['id'], limit: 1, context });
    return Array.isArray(rows) && rows.length > 0;
  }
}

/** A value a key compares: neither empty, which exempts the record, nor a list or an object, which is left to the write. */
function comparable(value: unknown): boolean {
  return value !== null && value !== undefined && (typeof value !== 'object' || value instanceof Date);
}
