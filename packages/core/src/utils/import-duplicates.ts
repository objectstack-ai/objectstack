// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47113] What an import's dry run says about unique keys.
 *
 * The engine's validate-only operation checks no unique index: on the write the
 * database refuses the row. So a dry run called rows valid that the import then
 * refused. This module looks for the two cases a file can show beforehand: a
 * record that already holds the row's key, and an earlier row of the file that
 * takes it. As on the write, the earlier row keeps the key and the later one is
 * refused.
 *
 * - **Every read is the caller's** (`findData` under the import's own context).
 *   ⛔ Never a system read: a record the caller cannot read is not reported, and
 *   since a person may then believe that there is none, the dry run says that it
 *   looked only among the records they can see ({@link DuplicateNote}). It says
 *   so whether or not a hidden record exists, so the sentence tells nothing.
 * - **It is a forecast.** The unique index decides on the write. What cannot be
 *   known here (a computed value, a default worked out at the write, a column
 *   the caller may not read) is noted as not checked, ⛔ never guessed.
 * - **The keys are the declared ones**, a field's `unique` and a declared
 *   index's alike, scoped as the drivers scope them (ADR-0120 D1): the
 *   organization, and for `'company'` the company, where no company is one
 *   group. Any other blank in a key exempts the row.
 *
 * Named limits: two rows of the file whose values differ only in a way the
 * database's collation ignores, and what a hook of the app changes in a row.
 */

import {
  isCompanyUnique, isCurrentUserDefaultToken, isGlobalUnique, isNowDefaultToken, isOrganizationUnique, isUniqueDeclared,
} from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';
import { isFederatedObject, resolveTenantFieldName } from '../security/tenant-field.js';

type Row = Record<string, unknown>;

const COMPANY_FIELD: string = SystemFieldName.OWNING_COMPANY_ID;

/** One unique key of an object. */
export interface ImportUniqueKey {
  /** Every column of the key, the scope's included. */
  readonly columns: readonly string[];
  /** The columns the author declared: what a sentence names. */
  readonly authored: readonly string[];
  /** Is a row without a company still in the key, in the group of those without one? */
  readonly byCompany: boolean;
}

interface FieldDeclaration {
  type?: unknown;
  unique?: unknown;
  defaultValue?: unknown;
  expression?: unknown;
  system?: unknown;
  options?: unknown;
}

/** The unique keys an object declares, on its fields and in its indexes, each once. */
export function importUniqueKeysOf(declaration: unknown): ImportUniqueKey[] {
  const { fields, indexes } = (declaration ?? {}) as { fields?: Record<string, FieldDeclaration | undefined>; indexes?: unknown };
  const tenantField = isFederatedObject(declaration) ? null : resolveTenantFieldName(declaration);
  const keys: ImportUniqueKey[] = [];
  const add = (listed: string[], inOrganization: boolean, byCompany: boolean): void => {
    const scope = [...(inOrganization && tenantField ? [tenantField] : []), ...(byCompany ? [COMPANY_FIELD] : [])];
    const columns = [...new Set([...scope, ...listed])];
    const own = listed.filter((column) => !scope.includes(column));
    if (keys.some((k) => k.columns.length === columns.length && columns.every((column) => k.columns.includes(column)))) return;
    keys.push({ columns, authored: own.length > 0 ? own : listed, byCompany });
  };
  for (const [name, field] of Object.entries(fields ?? {})) {
    // An autonumber that says nothing is unique in its organization (`FieldSchema`'s default).
    const unique = field?.unique ?? (field?.type === 'autonumber' ? true : undefined);
    if (isUniqueDeclared(unique)) add([name], !isGlobalUnique(unique), isCompanyUnique(unique));
  }
  for (const index of Array.isArray(indexes) ? indexes as Array<{ fields?: unknown; unique?: unknown } | undefined> : []) {
    const listed = Array.isArray(index?.fields) ? index.fields.filter((f): f is string => typeof f === 'string' && f !== '') : [];
    if (listed.length === 0 || !isUniqueDeclared(index?.unique)) continue;
    const byCompany = isCompanyUnique(index?.unique);
    // On an index only the word scopes: a bare `true` takes its columns as listed.
    add(listed, byCompany || isOrganizationUnique(index?.unique), byCompany);
  }
  return keys;
}

/** Why a row is not written: which key, and who holds it. */
export interface DuplicateFinding { readonly key: ImportUniqueKey; readonly heldBy: 'record' | 'row' }

/** What was looked at for a row that no duplicate was found for. */
export interface DuplicateNote {
  /** Keys compared with the records the caller can read, and with no others. */
  readonly checked: readonly ImportUniqueKey[];
  /** Keys that could not be compared here. */
  readonly unchecked: readonly ImportUniqueKey[];
}

/** One row the import would write. */
export interface DuplicateCandidate {
  /** The values it would write, without those the write drops. */
  readonly data: Readonly<Row>;
  /** The record it would update; absent for a new one. */
  readonly target?: Readonly<Row>;
}

/** What the module asks of its caller. */
export interface DuplicateReads {
  /** The caller's own read of the import's object: the ids of the records `where` finds, two at most. */
  idsOf: (where: Row) => Promise<string[]>;
  /** The company a create of each row would be given, `null` for none; a throw means that it cannot be told. */
  companiesOf: (rows: Row[]) => Promise<Array<string | null>>;
  /** Would an update write another value than the record holds? */
  changes: (field: string, stored: unknown, sent: unknown) => boolean;
}

/** No value the key could compare: the row is outside it. */
const EXEMPT = Symbol('exempt');
/** A value only the write knows. */
const UNKNOWN = Symbol('unknown');

/** The values a row has in the columns of one key, index-aligned. */
type KeyValues = readonly unknown[];
type Member = { readonly at: number; readonly values: KeyValues };

/** Judges the rows of one dry run, in the order the import would write them. */
export class ImportDuplicates {
  private readonly fields: Record<string, FieldDeclaration | undefined>;
  private readonly tenantField: string | null;
  /** The keys the rows accepted so far would take. */
  private readonly taken = new Set<string>();
  /** The records an accepted row takes out of a key, by key. */
  private readonly released = new Map<ImportUniqueKey, Set<string>>();
  /** Keys whose read failed: the caller may not filter by a column, say. */
  private readonly unreadable = new Set<ImportUniqueKey>();

  private constructor(
    private readonly keys: readonly ImportUniqueKey[],
    declaration: unknown,
    private readonly organization: string | undefined,
    private readonly reads: DuplicateReads,
  ) {
    this.fields = (declaration as { fields?: Record<string, FieldDeclaration | undefined> }).fields ?? {};
    this.tenantField = isFederatedObject(declaration) ? null : resolveTenantFieldName(declaration);
  }

  /** `undefined` where the object declares no unique key: nothing is then read. */
  static of(declaration: unknown, organization: string | undefined, reads: DuplicateReads): ImportDuplicates | undefined {
    const keys = importUniqueKeysOf(declaration);
    return keys.length > 0 ? new ImportDuplicates(keys, declaration, organization, reads) : undefined;
  }

  /** The answer for each row, index-aligned. A row that is refused takes no key. */
  async judge(rows: readonly DuplicateCandidate[]): Promise<Array<DuplicateFinding | DuplicateNote>> {
    const checked = rows.map((): ImportUniqueKey[] => []);
    const unchecked = rows.map((): ImportUniqueKey[] => []);
    const inRecord = rows.map((): ImportUniqueKey[] => []);
    const holds = rows.map((): Array<{ key: ImportUniqueKey; name: string }> => []);
    const companies = await this.companiesOf(rows);
    for (const [k, key] of this.keys.entries()) {
      const members: Member[] = [];
      rows.forEach((row, at) => {
        if (row.target && !this.moves(key, row)) return;
        const values = key.columns.map((column) => this.valueOf(key, column, row, companies[at]));
        if (values.includes(EXEMPT)) return;
        if (values.includes(UNKNOWN)) { unchecked[at]!.push(key); return; }
        members.push({ at, values });
        holds[at]!.push({ key, name: JSON.stringify([k, values]) });
      });
      const held = await this.heldByRecord(key, members, rows);
      for (const { at } of members) {
        if (held === undefined) unchecked[at]!.push(key);
        else (held.has(at) ? inRecord : checked)[at]!.push(key);
      }
    }
    return rows.map((row, at) => {
      const stored = inRecord[at]![0];
      if (stored) return { key: stored, heldBy: 'record' };
      const twice = holds[at]!.find(({ name }) => this.taken.has(name));
      if (twice) return { key: twice.key, heldBy: 'row' };
      for (const { name } of holds[at]!) this.taken.add(name);
      if (row.target) this.release(row);
      return { checked: checked[at]!, unchecked: unchecked[at]! };
    });
  }

  /** The members whose key a record holds already; `undefined` when that cannot be read. */
  private async heldByRecord(key: ImportUniqueKey, members: readonly Member[], rows: readonly DuplicateCandidate[]): Promise<Set<number> | undefined> {
    const held = new Set<number>();
    if (this.unreadable.has(key)) return undefined;
    // One read for many rows, and halves of them only where it finds a record:
    // so the database compares the values, and not this process.
    const look = async (some: readonly Member[]): Promise<void> => {
      if (some.length === 0) return;
      const where: Row = {};
      key.columns.forEach((column, i) => {
        const values = [...new Set(some.map((member) => member.values[i]))];
        where[column] = values.length === 1 ? values[0] : { $in: values };
      });
      const found = await this.reads.idsOf(where);
      if (found.length === 0) return;
      if (some.length > 1) {
        const half = Math.ceil(some.length / 2);
        await look(some.slice(0, half));
        await look(some.slice(half));
        return;
      }
      const { at } = some[0]!;
      const own = rows[at]!.target?.id;
      if (found.some((id) => id !== String(own ?? '') && !this.released.get(key)?.has(id))) held.add(at);
    };
    // A null is no member of an `$in`, so the rows without a company are asked for apart.
    const company = key.byCompany ? key.columns.indexOf(COMPANY_FIELD) : -1;
    try {
      await look(members.filter(({ values }) => company < 0 || values[company] !== null));
      if (company >= 0) await look(members.filter(({ values }) => values[company] === null));
    } catch {
      // The answer says so: every row of this key is noted as not checked.
      this.unreadable.add(key);
      return undefined;
    }
    return held;
  }

  /** Does this update write another value into the key? */
  private moves(key: ImportUniqueKey, { data, target }: DuplicateCandidate): boolean {
    return key.columns.some((column) => column in data && (!(column in target!) || this.reads.changes(column, target![column], data[column])));
  }

  /** An accepted update gives up the keys it moves out of. */
  private release(row: DuplicateCandidate): void {
    for (const key of this.keys) {
      if (!this.moves(key, row)) continue;
      const ids = this.released.get(key) ?? new Set<string>();
      this.released.set(key, ids.add(String(row.target!.id)));
    }
  }

  private async companiesOf(rows: readonly DuplicateCandidate[]): Promise<Array<string | null | undefined>> {
    if (!this.keys.some((key) => key.columns.includes(COMPANY_FIELD))) return [];
    const created = rows.flatMap((row, at) => (row.target ? [] : [at]));
    const answer: Array<string | null | undefined> = [];
    if (created.length === 0) return answer;
    const ask = (some: readonly number[]) => this.reads.companiesOf(some.map((at) => ({ ...rows[at]!.data })));
    // Refused together, each is asked alone; one refused alone is not checked.
    const together = await ask(created).catch(() => undefined);
    for (const [i, at] of created.entries()) {
      answer[at] = together ? together[i] : await ask([at]).then(([own]) => own, () => undefined);
    }
    return answer;
  }

  /** What the write would store in this column of the key. */
  private valueOf(key: ImportUniqueKey, column: string, { data, target }: DuplicateCandidate, company: string | null | undefined): unknown {
    const inKey = (value: unknown): unknown => {
      if (value === null || value === undefined) return key.byCompany && column === COMPANY_FIELD ? null : EXEMPT;
      // A list or an object is not one value to compare.
      return typeof value !== 'object' || value instanceof Date ? value : UNKNOWN;
    };
    if (target) return column in data ? inKey(data[column]) : column in target ? inKey(target[column]) : UNKNOWN;
    if (column === COMPANY_FIELD) return company === undefined ? UNKNOWN : inKey(company);
    const sent = data[column];
    if (sent !== null && sent !== undefined) return inKey(sent);
    if (column === this.tenantField) return this.organization ?? UNKNOWN;
    return this.unsentValueOf(this.fields[column]);
  }

  /** What a create stores in a field the row leaves blank, as the engine's defaulting reads it. */
  private unsentValueOf(field: FieldDeclaration | undefined): unknown {
    if (!field) return UNKNOWN;
    // The next number is a new one.
    if (field.type === 'autonumber') return EXEMPT;
    if (field.type === 'formula' || field.type === 'summary' || field.expression != null || field.system === true) return UNKNOWN;
    const value = field.defaultValue;
    if (value !== null && value !== undefined) {
      return typeof value === 'object' || isNowDefaultToken(value) || isCurrentUserDefaultToken(value) ? UNKNOWN : value;
    }
    const marked = Array.isArray(field.options)
      && field.options.some((o: { default?: unknown; value?: unknown } | null) => o?.default === true && o.value != null);
    return marked ? UNKNOWN : EXEMPT;
  }
}
