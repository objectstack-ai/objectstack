// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * import-users: the `business_unit` column, which places each imported person
 * in a department (#44077).
 *
 * The cell names one `sys_business_unit`, by its code or by its name. The
 * placement is written after the rows land, as the `positions` pass is: a
 * problem with the department costs the row its department, never the user.
 *
 *  - **Code first, then name.** A value that is a unit's code names that unit;
 *    only when no code matches is it read as a name. A value that several
 *    active units carry is `ambiguous`: nothing is written. Names repeat
 *    freely, and codes can too where units carry no organization (the unique
 *    index does not hold there), so the row says to use the code only where
 *    the codes tell the units apart. ⛔ Never the first match. The match is
 *    exact.
 *  - **A switched-off unit is refused by the table, not here.** A value no
 *    active unit carries is looked up once more among all of them. When it is
 *    one unit's, that unit is written like any other, and the membership's own
 *    write rules (plugin-sharing's `business-unit-member-write-rules.ts`)
 *    refuse it: the row then says the unit is switched off, where "no such
 *    unit" would send the importer looking for a typing error.
 *  - **A package's field of the same name keeps the column.** Extension fields
 *    are not prefixed, so an installed package may add a `business_unit` field
 *    to `sys_user`. The column is then that field's, saved as #42798 saves it,
 *    and the import reads no department from the file.
 *  - **The current organization's units only.** In a walled deployment an
 *    administrator's own access can list the units of several organizations, so
 *    the lookup names the organization the rows join.
 *  - **Written as Setup writes it**: a `sys_business_unit_member` insert under
 *    the IMPORTING administrator's own execution context, ⛔ never the system
 *    identity. Every check on that object judges it, the refusal of an external
 *    member (`external-membership.ts`) included, and its answer is reported,
 *    never re-derived here.
 *  - **`is_primary` is never written.** Which membership is a person's primary
 *    one is those write rules' answer: the first one they have in the
 *    organization. ⛔ Not decided here, for a new membership or for one the
 *    person already has.
 *  - **The import only adds.** ⛔ It names no membership a person already has:
 *    it changes no date and ends none. So a membership that has ended, which
 *    counts nowhere (#44458), is not reported as one: the row is refused, and
 *    says that its end date is what places the person again. One that has not
 *    begun was scheduled by somebody, and stands.
 *  - **The row's positions are held in that unit** (maintainer ruling,
 *    2026-12-23): `unitOf` answers what the position pass writes as
 *    `business_unit_id`. A row that names no unit writes its positions with no
 *    unit. ⛔ A row whose unit was not assigned gets no position either: one
 *    with no unit in its place is not what the file asked for.
 *  - **The pass does not run on `dryRun`**, for the position pass's reason.
 */

import { isBlank, isGrantExpired } from '@objectstack/core';
import { resolveThrownHttpError, validationFailureDetails } from '@objectstack/types';
import type { ImportActorAccess } from './admin-import-users-added-fields.js';

/**
 * What became of the department a row named.
 *
 * - `assigned`: the membership was written;
 * - `already_assigned`: the person already belonged to that unit, or will from
 *   a later date on;
 * - `unresolved`: no active unit has that code or name;
 * - `ambiguous`: several active units have that code, or none has it as its
 *   code and several have it as their name;
 * - `unreadable`: the cell is neither text nor a number;
 * - `refused`: any other refusal; `code` is the refusal's own error code, or
 *   `NOT_IMPLEMENTED` (the host wires no grant seam) / `PERMISSION_DENIED` (the
 *   caller's own access does not resolve) when nothing could be judged. `cause`
 *   says more where the code does not: `business_unit_switched_off` beside a
 *   `VALIDATION_FAILED`, and `business_unit_membership_ended` with no `code`,
 *   since nothing was asked: the person's membership of the unit has ended.
 */
export interface ImportBusinessUnitOutcome {
  /** The value the cell held. Absent on `unreadable`. */
  businessUnit?: string;
  outcome: 'assigned' | 'already_assigned' | 'unresolved' | 'ambiguous' | 'unreadable' | 'refused';
  code?: string;
  cause?: 'business_unit_switched_off' | 'business_unit_membership_ended';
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
}

const UNIT = 'sys_business_unit';
const MEMBER = 'sys_business_unit_member';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
/** Values per `$in` read: one import holds at most 500 rows. */
const LOOKUP_CHUNK = 200;

/** A business unit as the answer names it. `code` is absent on a unit that has none. */
export interface ImportNamedUnit { id: string; code?: string; name?: string }
type Resolution = { unit: ImportNamedUnit; switchedOff?: true } | { outcome: 'unresolved' } | { outcome: 'ambiguous'; detail: string };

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
async function readNamedUnit(engine: BusinessUnitEngine, id: string, context: Row): Promise<ImportNamedUnit> {
  try {
    const found = await engine.find(UNIT, { where: { id }, fields: ['id', 'code', 'name'], limit: 1, context });
    return Array.isArray(found) && found[0]?.id != null ? namedUnit(found[0]) : { id };
  } catch {
    return { id };
  }
}

/** Why no unit was picked, and what to do about it: the code helps only where it tells the units apart. */
function ambiguity(value: string, by: 'code' | 'name', units: readonly ImportNamedUnit[]): string {
  if (by === 'code') return `Several active business units have the code "${value}". Give each its own code first.`;
  const codes = [...new Set(units.map((u) => u.code).filter((c): c is string => !!c))].sort();
  const listed = codes.length > 0 ? ` (codes: ${codes.join(', ')})` : '';
  return `Several active business units are named "${value}"${listed}. ${codes.length === units.length
    ? 'Use the unit\'s code instead.'
    : 'Give each its own code, then use the code instead.'}`;
}

/**
 * Name each value's unit: one read by code and one by name per chunk of
 * distinct values, and the same again for the values no active unit carries.
 */
async function resolveUnits(
  engine: BusinessUnitEngine,
  values: readonly string[],
  context: Row,
  organizationId: string | undefined,
): Promise<Map<string, Resolution>> {
  const read = async (column: 'code' | 'name', wanted: readonly string[], active: Row) => {
    const into = new Map<string, ImportNamedUnit[]>();
    for (let i = 0; i < wanted.length; i += LOOKUP_CHUNK) {
      const found = await engine.find(UNIT, {
        where: {
          [column]: { $in: wanted.slice(i, i + LOOKUP_CHUNK) },
          ...active,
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
    return into;
  };

  const out = new Map<string, Resolution>();
  const ACTIVE = { active: { $ne: false } };
  const byCode = await read('code', values, ACTIVE);
  const byName = await read('name', values, ACTIVE);
  for (const value of values) {
    // The database may compare without case; the maps are read by the exact value.
    const coded = byCode.get(value);
    const units = coded ?? byName.get(value) ?? [];
    out.set(value, units.length === 1
      ? { unit: units[0] }
      : units.length === 0
        ? { outcome: 'unresolved' }
        : { outcome: 'ambiguous', detail: ambiguity(value, coded ? 'code' : 'name', units) });
  }

  // No active unit carries these, so whatever is found now is switched off. One
  // that several such units carry stays `unresolved`: that no active unit has it is true.
  const left = values.filter((value) => 'outcome' in out.get(value)! && !byCode.has(value) && !byName.has(value));
  const offByCode = await read('code', left, {});
  const offByName = await read('name', left, {});
  for (const value of left) {
    const units = offByCode.get(value) ?? offByName.get(value) ?? [];
    if (units.length === 1) out.set(value, { unit: units[0], switchedOff: true });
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
 * the row's positions, none of which is added without the unit; one the person
 * already holds stays.
 */
function sentence(o: ImportBusinessUnitOutcome, detail: string, namesPositions: boolean): string {
  const landed = namesPositions
    ? 'This row landed; its business unit was not assigned, so none of its positions was added (see rows[].positions).'
    : 'This row landed; only its business unit was not assigned.';
  switch (o.outcome) {
    case 'unreadable':
      return `The business_unit cell is not a business unit's code or name. ${landed}`;
    case 'unresolved':
      return `No active business unit has the code or the name "${o.businessUnit}". ${landed}`;
    case 'ambiguous':
      return `${detail} ${landed}`;
    default:
      return `Business unit "${o.businessUnit}" was refused: ${detail} ${landed}`;
  }
}

/**
 * Each person's memberships by unit id, in every organization, and whether each
 * has ended: one read per chunk of people. The end is read as the membership's
 * own write rules read it (`hasEnded` in plugin-sharing).
 */
async function readMemberships(
  engine: BusinessUnitEngine,
  userIds: readonly string[],
): Promise<Map<string, Map<string, { ended: boolean }>>> {
  const byUser = new Map<string, Map<string, { ended: boolean }>>();
  const nowMs = Date.now();
  for (let i = 0; i < userIds.length; i += LOOKUP_CHUNK) {
    const found = await engine.find(MEMBER, {
      where: { user_id: { $in: userIds.slice(i, i + LOOKUP_CHUNK) } },
      fields: ['id', 'user_id', 'business_unit_id', 'effective_to'],
      context: SYSTEM_CTX,
    });
    for (const m of Array.isArray(found) ? found : []) {
      const user = String(m?.user_id);
      const ended = isGrantExpired({ valid_until: m.effective_to }, nowMs);
      byUser.set(user, (byUser.get(user) ?? new Map()).set(String(m.business_unit_id), { ended }));
    }
  }
  return byUser;
}

/**
 * The department half of one import request. `take` is called once per row
 * with its original index and strips the column; `place` runs after the last
 * row landed. `column` is the column a row names its department in, a
 * `sys_business_unit` code or name. It is `undefined` when an installed package
 * adds a `sys_user` field under that name: the column is then left on the row
 * for the added-fields pass, and no row names a department.
 */
export function businessUnitPass(
  engine: BusinessUnitEngine,
  logger: { warn(msg: string): void } | undefined,
  column: string | undefined,
) {
  const counts = { assigned: 0, alreadyAssigned: 0, unresolved: 0, ambiguous: 0, refused: 0 };
  /** By original row index; `null` marks a cell that could not be read. */
  const wanted = new Map<number, string | null>();
  /** By original row index: the unit the row's person belongs to after `place`. */
  const placed = new Map<number, ImportNamedUnit>();
  /** By unit id: the units the answer names, each read once. */
  const names = new Map<string, Promise<ImportNamedUnit>>();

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
    found: { unit: ImportNamedUnit; switchedOff?: true },
    memberOf: ReadonlyMap<string, { ended: boolean }> | undefined,
    context: Row,
  ): Promise<[ImportBusinessUnitOutcome, string]> => {
    const unitId = found.unit.id;
    const existing = memberOf?.get(unitId);
    if (existing?.ended) {
      // Not inserted: a person has one membership of a unit, so a second row could only fail as a duplicate.
      return [
        { businessUnit: value, outcome: 'refused', cause: 'business_unit_membership_ended' },
        'This user was in this business unit before, and that membership has ended. '
          + 'To place them again, clear its Effective To date or move it to a later day.'
          + (found.switchedOff ? ' The business unit is also switched off now.' : ''),
      ];
    }
    if (existing) return [{ businessUnit: value, outcome: 'already_assigned' }, ''];
    try {
      await engine.insert(MEMBER, { user_id: userId, business_unit_id: unitId }, { context });
      return [{ businessUnit: value, outcome: 'assigned' }, ''];
    } catch (error) {
      const [answer, detail] = refusal(value, error, `the business unit of user ${userId} was not assigned`);
      // A refusal that names another field, or none (no permission), is not about the unit's switch.
      const ofTheUnit = validationFailureDetails(error)?.fields.some((f: any) => f?.field === 'business_unit_id');
      return [found.switchedOff && ofTheUnit ? { ...answer, cause: 'business_unit_switched_off' } : answer, detail];
    }
  };

  return {
    counts,
    take(index: number, row: Row, nullValues?: string[]): void {
      if (column === undefined) return;
      const raw = row[column];
      delete row[column];
      if (!isBlank(raw, nullValues)) wanted.set(index, readCell(raw));
    },
    /**
     * The unit a row's positions are held in, read after `place`: `undefined`
     * when the row names no unit, `null` when it names one that was not assigned.
     */
    unitOf: (index: number): ImportNamedUnit | null | undefined =>
      (wanted.has(index) ? placed.get(index) ?? null : undefined),
    /** A unit by its id, as the answer names it; see {@link readNamedUnit}. */
    nameOf(id: string, context: Row): Promise<ImportNamedUnit> {
      const name = names.get(id) ?? readNamedUnit(engine, id, context);
      names.set(id, name);
      return name;
    },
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
      let memberships = new Map<string, Map<string, { ended: boolean }>>();
      let unreadable: unknown;
      if (values.length > 0 && access && 'context' in access) {
        try {
          units = await resolveUnits(engine, values, access.context, organizationId);
          // One read for the batch: no two landed rows are the same person.
          const toPlace = rows.filter((r) => r.value !== null && 'unit' in (units.get(r.value) ?? {}));
          memberships = await readMemberships(engine, toPlace.map((r) => r.row.id));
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
        if (unreadable !== undefined) return refusal(value, unreadable, 'the business units or their members could not be read');
        const found = units.get(value) ?? { outcome: 'unresolved' as const };
        if ('unit' in found) {
          const answer = await placeOne(row.id, value, found, memberships.get(row.id), access.context);
          if (answer[0].outcome !== 'refused') placed.set(index, found.unit);
          return answer;
        }
        return [
          { businessUnit: value, outcome: found.outcome },
          found.outcome === 'ambiguous' ? found.detail : '',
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
