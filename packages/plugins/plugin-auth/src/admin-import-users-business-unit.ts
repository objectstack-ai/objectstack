// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * import-users: the `business_unit` column, which places each imported person
 * in a department (#44077).
 *
 * The cell names one `sys_business_unit`, by its code or by its name. The
 * placement is written after the rows land, as the `positions` pass is: a
 * problem with the department costs the row its department, never the user.
 *
 *  - **Code first, then name.** A unit's code is unique in its organization;
 *    its name is not. A value that is one unit's code names that unit. Only
 *    when no code matches is it read as a name, and a name that two active
 *    units carry is `ambiguous`: nothing is written, and the row says to use
 *    the code. ⛔ Never the first match. The match is exact, and a retired unit
 *    (`active` off) is not matched.
 *  - **The current organization's units only.** In a walled deployment an
 *    administrator's own access can list the units of several organizations, so
 *    the lookup names the organization the rows join.
 *  - **Written as Setup writes it**: a `sys_business_unit_member` insert under
 *    the IMPORTING administrator's own execution context, ⛔ never the system
 *    identity. Every check on that object judges it, the refusal of an external
 *    member (`external-membership.ts`) included, and its answer is reported,
 *    never re-derived here.
 *  - **`is_primary` is always written.** The column defaults to true, so a
 *    second membership that left it out would give the person two primary
 *    units. A person has at most one per organization: it is true only when
 *    they have none in the organization the rows join. A person who already
 *    belongs to the named unit and has no primary there gets that one.
 *  - **The import only adds.** ⛔ It never ends a membership, and never moves a
 *    person's primary unit.
 *  - **The row's positions are held in that unit** (maintainer ruling,
 *    2026-12-23): `unitOf` answers what the position pass writes as
 *    `business_unit_id`. A row that names no unit writes its positions with no
 *    unit. ⛔ A row whose unit was not assigned gets no position either: one
 *    with no unit in its place is not what the file asked for.
 *  - **The pass does not run on `dryRun`**, for the position pass's reason.
 */

import { isBlank } from '@objectstack/core';
import { resolveThrownHttpError } from '@objectstack/types';
import type { ImportActorAccess } from './admin-import-users-added-fields.js';

/**
 * What became of the department a row named.
 *
 * - `assigned`: the membership was written;
 * - `already_assigned`: the person already belonged to that unit;
 * - `unresolved`: no active unit has that code or name;
 * - `ambiguous`: no unit has that code, and several active units have that name;
 * - `unreadable`: the cell is neither text nor a number;
 * - `refused`: any other refusal; `code` is the refusal's own error code, or
 *   `NOT_IMPLEMENTED` (the host wires no grant seam) / `PERMISSION_DENIED` (the
 *   caller's own access does not resolve) when nothing could be judged.
 */
export interface ImportBusinessUnitOutcome {
  /** The value the cell held. Absent on `unreadable`. */
  businessUnit?: string;
  outcome: 'assigned' | 'already_assigned' | 'unresolved' | 'ambiguous' | 'unreadable' | 'refused';
  code?: string;
}

type Row = Record<string, unknown>;

interface LandedRow {
  id?: string;
  action?: string;
  error?: string;
  businessUnit?: ImportBusinessUnitOutcome;
}

interface BusinessUnitEngine {
  find(objectName: string, query?: any): Promise<any[]>;
  insert(objectName: string, data: any, options?: any): Promise<any>;
  update(objectName: string, data: any, options?: any): Promise<any>;
}

/**
 * The column a row names its department in: a `sys_business_unit` code or name.
 * Declared here and not beside the other two in `admin-import-users.ts` until
 * the Console's import screen offers it: a test there reads that file's
 * `_COLUMN` declarations as the columns the screen must offer.
 */
export const BUSINESS_UNIT_COLUMN = 'business_unit';

const UNIT = 'sys_business_unit';
const MEMBER = 'sys_business_unit_member';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
/** Values per `$in` read: one import holds at most 500 rows. */
const LOOKUP_CHUNK = 200;

/** A business unit as the answer names it. `code` is absent on a unit that has none. */
export interface ImportNamedUnit { id: string; code?: string; name?: string }
type Resolution = { unit: ImportNamedUnit } | { outcome: 'unresolved' } | { outcome: 'ambiguous'; codes: string[] };

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

const namedUnit = (row: any): ImportNamedUnit => {
  const code = text(row.code);
  const name = text(row.name);
  return { id: String(row.id), ...(code ? { code } : {}), ...(name ? { name } : {}) };
};

/**
 * A unit found by its id, as the answer names it. Read under the importing
 * administrator's own access: one they may not read, or one that cannot be
 * read, is named by its id alone.
 */
export async function readNamedUnit(engine: BusinessUnitEngine, id: string, context: Row): Promise<ImportNamedUnit> {
  try {
    const found = await engine.find(UNIT, { where: { id }, fields: ['id', 'code', 'name'], limit: 1, context });
    return Array.isArray(found) && found[0]?.id != null ? namedUnit(found[0]) : { id };
  } catch {
    return { id };
  }
}

/** Name each value's unit: one read by code and one by name per chunk of distinct values. */
async function resolveUnits(
  engine: BusinessUnitEngine,
  values: readonly string[],
  context: Row,
  organizationId: string | undefined,
): Promise<Map<string, Resolution>> {
  const byCode = new Map<string, ImportNamedUnit[]>();
  const byName = new Map<string, ImportNamedUnit[]>();
  const read = async (column: 'code' | 'name', into: Map<string, ImportNamedUnit[]>) => {
    for (let i = 0; i < values.length; i += LOOKUP_CHUNK) {
      const found = await engine.find(UNIT, {
        where: {
          [column]: { $in: values.slice(i, i + LOOKUP_CHUNK) },
          active: { $ne: false },
          ...(organizationId ? { organization_id: organizationId } : {}),
        },
        fields: ['id', 'code', 'name'],
        context,
      });
      for (const unit of Array.isArray(found) ? found : []) {
        const key = text(unit?.[column]);
        if (key && unit.id != null) into.set(key, [...(into.get(key) ?? []), namedUnit(unit)]);
      }
    }
  };
  await read('code', byCode);
  await read('name', byName);

  const out = new Map<string, Resolution>();
  for (const value of values) {
    // The database may compare without case; the maps are read by the exact value.
    const units = byCode.get(value) ?? byName.get(value) ?? [];
    out.set(value, units.length === 1
      ? { unit: units[0] }
      : units.length === 0
        ? { outcome: 'unresolved' }
        : { outcome: 'ambiguous', codes: units.map((u) => u.code).filter((c): c is string => !!c).sort() });
  }
  return out;
}

/** A cell as the value to look up; `null` when it is neither text nor a number. */
function readCell(raw: unknown): string | null {
  if (typeof raw === 'string') return raw.trim();
  // A workbook hands a numeric code over as a number.
  return typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : null;
}

/**
 * The row's sentence for an outcome that wrote nothing. It also answers for
 * the row's positions, which are not assigned without the unit.
 */
function sentence(o: ImportBusinessUnitOutcome, detail: string, namesPositions: boolean): string {
  const landed = namesPositions
    ? 'This row landed; its business unit was not assigned, and neither was any of its positions, which are held in that unit.'
    : 'This row landed; only its business unit was not assigned.';
  switch (o.outcome) {
    case 'unreadable':
      return `The ${BUSINESS_UNIT_COLUMN} cell is not a business unit's code or name. ${landed}`;
    case 'unresolved':
      return `No active business unit has the code or the name "${o.businessUnit}". ${landed}`;
    case 'ambiguous':
      return `Several active business units are named "${o.businessUnit}"${detail}. Use the unit's code instead. ${landed}`;
    default:
      return `Business unit "${o.businessUnit}" was refused: ${detail} ${landed}`;
  }
}

/**
 * The department half of one import request. `take` is called once per row
 * with its original index and strips the column; `place` runs after the last
 * row landed.
 */
export function businessUnitPass(engine: BusinessUnitEngine, logger?: { warn(msg: string): void }) {
  const counts = { assigned: 0, alreadyAssigned: 0, unresolved: 0, ambiguous: 0, refused: 0 };
  /** By original row index; `null` marks a cell that could not be read. */
  const wanted = new Map<number, string | null>();
  /** By original row index: the unit the row's person belongs to after `place`. */
  const placed = new Map<number, ImportNamedUnit>();

  const refusal = (value: string, error: unknown, what: string): [ImportBusinessUnitOutcome, string] => {
    const { code, status } = resolveThrownHttpError(error, 500);
    const message = (error as Error)?.message ?? String(error);
    if (status >= 500) logger?.warn(`[AuthPlugin] import-users: ${what} (${code}): ${message}`);
    return [
      { businessUnit: value, outcome: 'refused', code },
      // A server fault's own text is for the log, not for the caller.
      status >= 500 ? `${code}.` : message,
    ];
  };

  /** Write one person's membership, or say why there is none. */
  const placeOne = async (
    userId: string,
    value: string,
    unitId: string,
    context: Row,
    organizationId: string | undefined,
  ): Promise<[ImportBusinessUnitOutcome, string]> => {
    try {
      const held = await engine.find(MEMBER, {
        where: { user_id: userId },
        fields: ['id', 'business_unit_id', 'is_primary', 'organization_id'],
        context: SYSTEM_CTX,
      });
      const memberships = Array.isArray(held) ? held : [];
      const hasPrimary = memberships.some(
        (m) => m?.is_primary === true && (!organizationId || m.organization_id === organizationId),
      );
      const existing = memberships.find((m) => String(m?.business_unit_id) === unitId);
      if (existing) {
        if (!hasPrimary) await engine.update(MEMBER, { id: existing.id, is_primary: true }, { context });
        return [{ businessUnit: value, outcome: 'already_assigned' }, ''];
      }
      await engine.insert(
        MEMBER,
        { user_id: userId, business_unit_id: unitId, is_primary: !hasPrimary },
        { context },
      );
      return [{ businessUnit: value, outcome: 'assigned' }, ''];
    } catch (error) {
      return refusal(value, error, `the business unit of user ${userId} was not assigned`);
    }
  };

  return {
    counts,
    take(index: number, row: Row, nullValues?: string[]): void {
      const raw = row[BUSINESS_UNIT_COLUMN];
      delete row[BUSINESS_UNIT_COLUMN];
      if (!isBlank(raw, nullValues)) wanted.set(index, readCell(raw));
    },
    /**
     * The unit a row's positions are held in, read after `place`: `undefined`
     * when the row names no unit, `null` when it names one that was not assigned.
     */
    unitOf: (index: number): ImportNamedUnit | null | undefined =>
      (wanted.has(index) ? placed.get(index) ?? null : undefined),
    /** Does any row name a unit? A request that names none reads no access. */
    wanted: (): boolean => [...wanted.values()].some((value) => value !== null),
    async place(
      results: ReadonlyArray<LandedRow | undefined>,
      access: ImportActorAccess | undefined,
      organizationId: string | undefined,
      namesPositions: (index: number) => boolean,
    ): Promise<void> {
      const rows: Array<{ index: number; row: LandedRow & { id: string }; value: string | null }> = [];
      for (const [index, value] of wanted) {
        const row = results[index];
        // A row that failed its own write has nobody to place; it already says so.
        if (row?.id && (row.action === 'created' || row.action === 'updated')) {
          rows.push({ index, row: row as LandedRow & { id: string }, value });
        }
      }
      const values = [...new Set(rows.map((r) => r.value).filter((v): v is string => v !== null))];

      let units = new Map<string, Resolution>();
      let unreadable: unknown;
      if (values.length > 0 && access && 'context' in access) {
        try {
          units = await resolveUnits(engine, values, access.context, organizationId);
        } catch (error) {
          // The users exist by now: a failed read costs them the department,
          // and is reported as a failed read, never as "no such unit".
          unreadable = error;
        }
      }

      const judge = async (index: number, row: { id: string }, value: string | null): Promise<[ImportBusinessUnitOutcome, string]> => {
        if (value === null) return [{ outcome: 'unreadable' }, ''];
        if (!access || !('context' in access)) {
          const code = access?.code ?? 'PERMISSION_DENIED';
          return [
            { businessUnit: value, outcome: 'refused', code },
            code === 'NOT_IMPLEMENTED'
              ? 'this server cannot assign business units while importing users.'
              : 'your own access could not be resolved.',
          ];
        }
        if (unreadable !== undefined) return refusal(value, unreadable, 'the business units could not be read');
        const found = units.get(value) ?? { outcome: 'unresolved' as const };
        if ('unit' in found) {
          const answer = await placeOne(row.id, value, found.unit.id, access.context, organizationId);
          if (answer[0].outcome !== 'refused') placed.set(index, found.unit);
          return answer;
        }
        return [
          { businessUnit: value, outcome: found.outcome },
          found.outcome === 'ambiguous' && found.codes.length > 0 ? ` (codes: ${found.codes.join(', ')})` : '',
        ];
      };

      for (const { index, row, value } of rows) {
        const [outcome, detail] = await judge(index, row, value);
        row.businessUnit = outcome;
        if (outcome.outcome === 'assigned') counts.assigned++;
        else if (outcome.outcome === 'already_assigned') counts.alreadyAssigned++;
        else {
          counts[outcome.outcome === 'unreadable' ? 'unresolved' : outcome.outcome]++;
          // The shared sentence channel, claimed only when free (`noteManagerFailure`).
          if (row.error === undefined) row.error = sentence(outcome, detail, namesPositions(index));
        }
      }
    },
  };
}
