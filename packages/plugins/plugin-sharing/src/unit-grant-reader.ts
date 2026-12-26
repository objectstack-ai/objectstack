// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D2, D4] Which grant rows that name a business unit reach a person,
 * for the two places that show grants rather than enforce them: a person's own
 * read of `sys_record_share` (`own-share-read.ts`) and the access explanation
 * (`plugin-security`, through {@link UnitGrantReader}).
 *
 * A row reaches a person when a sharing rule wrote it and its unit is among the
 * person's own ({@link CallerUnits}): in `direct` for a `business_unit` row, in
 * `reach` for a `unit_and_subordinates` row, under the organization the row
 * carries. ⛔ That match is not written here. It is read off
 * `UnitSharedRecordIds.innerRead`, the description the drivers compile for the
 * lists, so what a person is shown and what admits them cannot differ. Only the
 * object is left out of it: both readers here look at the grants of every
 * object.
 */

import { UnitSharedRecordIds, type UnitShareRecipientType } from '@objectstack/spec/data';
import { CallerUnits, type CallerUnitsLog, type UnitsInOrganization } from './caller-units.js';
import type { SharingEngine } from './sharing-service.js';
import { unitGrantsCount } from './unit-share-arms.js';

/**
 * The kernel service the access explanation asks: `forOperation()` makes the
 * {@link UnitGrantReader} of one explanation. ⛔ The service holds no reader,
 * because a reader holds a person's units. Kernel-internal, not a request
 * surface.
 */
export const UNIT_GRANTS_SERVICE = 'unitGrants';

/** What {@link UNIT_GRANTS_SERVICE} answers. */
export interface UnitGrantsService {
  forOperation(): UnitGrantReader;
}

/** One conjunction a grant row must meet: each column's admitted values. */
type UnitGrantArm = ReadonlyMap<string, readonly string[]>;

/** Stands in the leaf's inputs whose predicate or check is not used here. */
const ANY = 'any';

const UNIT_RECIPIENT_TYPES: readonly UnitShareRecipientType[] = ['business_unit', 'unit_and_subordinates'];

/** Does a grant row of this `recipient_type` name a business unit? */
export function namesBusinessUnit(recipientType: unknown): recipientType is UnitShareRecipientType {
  return UNIT_RECIPIENT_TYPES.includes(recipientType as UnitShareRecipientType);
}

/** One arm per row type and organization, and none for a person with no unit. */
function armsOf(units: readonly UnitsInOrganization[]): UnitGrantArm[] {
  return units.flatMap(({ organization, direct, reach }) =>
    ([['business_unit', direct], ['unit_and_subordinates', reach]] as const).map(([recipientType, ids]) => {
      const { equals, memberOf } = UnitSharedRecordIds.innerRead(
        UnitSharedRecordIds.read({ object: ANY, user: ANY, recipientType, organization, units: ids }),
      );
      const arm = new Map<string, readonly string[]>([
        ...Object.entries(equals).map(([column, value]) => [column, [value]] as const),
        ...Object.entries(memberOf),
      ]);
      arm.delete('object_name');
      return arm;
    }));
}

/**
 * The grant rows that reach a person with these units, as filters on
 * `sys_record_share` for a disjunction. Empty for a person with no unit.
 */
export function unitGrantFilters(units: readonly UnitsInOrganization[]): Array<Record<string, unknown>> {
  return armsOf(units).map((arm) => Object.fromEntries(
    [...arm].map(([column, values]) => [column, column === 'recipient_id' ? { $in: [...values] } : values[0]]),
  ));
}

/** A stored grant row, by its columns. */
export type UnitGrantRow = Readonly<Record<string, unknown>>;

/**
 * What a grant row that names a business unit gives a person:
 *
 *  - `reaches`: a rule wrote it, and its unit is one of the person's;
 *  - `outside`: a rule wrote it, and its unit is none of the person's;
 *  - `not_counted`: unit rows do not count on the object, by the gates' own
 *    answer ({@link unitGrantsCount}), so it gives nothing to anybody;
 *  - `not_by_rule`: no rule wrote it, so it gives nothing to anybody;
 *  - `units_unread`: the person's units could not be read, so no unit row
 *    admits them until they can.
 */
export type UnitGrantOutcome = 'reaches' | 'outside' | 'not_counted' | 'not_by_rule' | 'units_unread';

/** One unit row's answer. */
export interface UnitGrantAnswer {
  readonly outcome: UnitGrantOutcome;
  /** The unit's name, where the person asking may read the unit. */
  readonly unitName?: string;
}

/** Whom the rows are judged for, and who is asking. */
export interface UnitGrantRequest {
  /** The object the rows' records are of. */
  readonly object: string;
  readonly userId: string | null | undefined;
  readonly rows: readonly UnitGrantRow[];
  /** The context of the person asking: the units' names are read as they may read them. */
  readonly askedBy: unknown;
}

/**
 * Says what the unit rows among a record's grants give a person. Made for one
 * operation and dropped with it, because it reads each person's units once
 * ({@link CallerUnits}).
 */
export class UnitGrantReader {
  private readonly units: CallerUnits;
  /** The people whose units could not be read. */
  private readonly unread = new Set<unknown>();

  constructor(private readonly engine: SharingEngine, log?: CallerUnitsLog) {
    this.units = new CallerUnits(engine, {
      warn: (message, meta) => {
        this.unread.add(meta?.userId);
        log?.warn?.(message, meta);
      },
    });
  }

  /**
   * One answer per row, in order; `null` for a row that names no unit. No unit
   * is read when no row names one.
   */
  async read({ object, userId, rows, askedBy }: UnitGrantRequest): Promise<Array<UnitGrantAnswer | null>> {
    const unitRows = rows.filter((row) => namesBusinessUnit(row.recipient_type));
    if (unitRows.length === 0) return rows.map(() => null);
    const [arms, names] = await Promise.all([
      this.units.of(userId).then(armsOf),
      this.namesOf(unitRows.map((row) => String(row.recipient_id ?? '')), askedBy),
    ]);
    const reaches = (row: UnitGrantRow) => arms.some((arm) =>
      [...arm].every(([column, values]) => values.includes(String(row[column] ?? ''))));
    const counts = unitGrantsCount(this.engine, object);
    const outcomeOf = (row: UnitGrantRow): UnitGrantOutcome => {
      if (!counts) return 'not_counted';
      if (row.source !== 'rule') return 'not_by_rule';
      if (this.unread.has(userId)) return 'units_unread';
      return reaches(row) ? 'reaches' : 'outside';
    };
    return rows.map((row) => {
      if (!namesBusinessUnit(row.recipient_type)) return null;
      const unitName = names.get(String(row.recipient_id ?? ''));
      return { outcome: outcomeOf(row), ...(unitName === undefined ? {} : { unitName }) };
    });
  }

  /** The names of the units the asker may read. A name is a label: a read that fails leaves the ids. */
  private async namesOf(ids: readonly string[], askedBy: unknown): Promise<ReadonlyMap<string, string>> {
    const wanted = [...new Set(ids.filter(Boolean))];
    // No asker is no permission to read a name: an engine read without a context is not narrowed.
    if (wanted.length === 0 || !askedBy) return new Map();
    try {
      const rows = await this.engine.find('sys_business_unit', {
        where: { id: { $in: wanted } }, fields: ['id', 'name'], limit: wanted.length, context: askedBy as never,
      });
      return new Map((Array.isArray(rows) ? rows : [])
        .filter((row) => typeof row?.name === 'string' && row.name !== '')
        .map((row) => [String(row.id), String(row.name)]));
    } catch {
      return new Map();
    }
  }
}
