// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The unit each quantity of a public share link's answer is in (ADR-0158), so
 * the shared-record page can draw "4 Box of 12" where the record holds `4` and
 * `BOX_12`. Beside the resolve answer it is part of
 * (`share-link-resolve-answer.ts`), in ONE place for both mounts of the route.
 *
 * ## Which unit
 *
 * - A `number` with `unitMode: 'fixed'` is in its declared `unit`.
 * - A `number` with `unitMode: 'record'` is in the unit its `unitField` holds,
 *   and only while the answer serves that field whole. A unit field that is
 *   redacted, withheld or masked is never read for the quantity beside it: the
 *   quantity then carries no unit, and the page shows the number alone.
 * - A `text` field that holds a unit code (`unitMode: 'code'`, or a quantity's
 *   `unitField`) is in the unit it holds.
 *
 * ## What it is called
 *
 * The name every other screen shows the unit by. The page cannot read it
 * itself: its visitor is usually anonymous, and both the platform's served
 * names and the `sys_unit` rows are refused to that caller.
 *
 * - A standard code takes the platform's name in the request's locale, else
 *   its English name.
 * - An organization's own code takes the `label` of the `sys_unit` row of the
 *   record's organization, read AS THE LINK'S OWNER: the link serves no name
 *   its owner may not read.
 * - Anything else is the bare code, with no name (ADR-0158 L1): a retired
 *   unit, a code no row names, an owner who may not read units or who cannot
 *   be found, a read that failed.
 */

import { STANDARD_UNIT_NAMES, standardUnitOf } from '@objectstack/spec/data';
import type { SecurityContext } from '@objectstack/spec/contracts';

/** The object an organization's own units of measure are rows of (ADR-0158 U3). */
const ORGANIZATION_UNIT_OBJECT = 'sys_unit';

/** The unit one served value is in: its stored code and, where it has one to show, its name. */
export interface ShareLinkFieldUnit {
  code: string;
  label?: string;
}

/** The names of the organization's own units, by code. */
export type ShareLinkUnitLabels = ReadonlyMap<string, string>;

/** The slice of `II18nService` a standard unit's name is translated through. */
export interface ShareLinkUnitI18n {
  t?: (key: string, locale: string) => string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function codeOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * The unit code of each field of the served record that is a quantity or a
 * unit code, by field name. `record` is the served record, already shaped and
 * redacted, and `masked` names the fields it carries masked: a masked value is
 * no code.
 */
export function sharedRecordUnitCodes(
  schema: unknown,
  record: unknown,
  masked: Readonly<Record<string, unknown>> = {},
): Map<string, string> {
  const codes = new Map<string, string>();
  if (!isPlainObject(record) || !isPlainObject(schema) || !isPlainObject(schema.fields)) return codes;
  const own = (target: object, key: string) => Object.prototype.hasOwnProperty.call(target, key);
  const heldCode = (name: string) => (own(record, name) && !own(masked, name) ? codeOf(record[name]) : undefined);
  const set = (name: string, code: string | undefined) => {
    if (code !== undefined && own(record, name)) codes.set(name, code);
  };
  for (const [name, def] of Object.entries(schema.fields)) {
    if (!isPlainObject(def) || !isPlainObject(def.unitConfig)) continue;
    const { unitMode, unit, unitField } = def.unitConfig;
    if (def.type === 'number' && unitMode === 'fixed') set(name, codeOf(unit));
    else if (def.type === 'text' && unitMode === 'code') set(name, heldCode(name));
    else if (def.type === 'number' && unitMode === 'record' && typeof unitField === 'string') {
      const code = heldCode(unitField);
      set(name, code);
      // The field a quantity points at holds a unit code by that pointer.
      set(unitField, code);
    }
  }
  return codes;
}

/** The platform's name of a standard unit in `locale`, served as `messages.standardUnit<CODE>`, else its English one. */
function standardUnitLabel(code: string, i18n: ShareLinkUnitI18n | undefined, locale: string | undefined): string | undefined {
  if (locale && typeof i18n?.t === 'function') {
    const key = `messages.standardUnit${code}`;
    try {
      const name = i18n.t(key, locale);
      if (typeof name === 'string' && name !== '' && name !== key) return name;
    } catch {
      // A misbehaving i18n service never fails the resolve: the English name stands.
    }
  }
  return STANDARD_UNIT_NAMES[code];
}

/** Each field's unit, from {@link sharedRecordUnitCodes}, with the name it is shown by when it has one. */
export function sharedRecordUnits(
  codes: ReadonlyMap<string, string>,
  names: { organization?: ShareLinkUnitLabels; i18n?: ShareLinkUnitI18n; locale?: string },
): Map<string, ShareLinkFieldUnit> {
  const units = new Map<string, ShareLinkFieldUnit>();
  for (const [field, code] of codes) {
    const label = standardUnitOf(code)
      ? standardUnitLabel(code, names.i18n, names.locale)
      : names.organization?.get(code);
    units.set(field, label ? { code, label } : { code });
  }
  return units;
}

/** The engine slice the organization's unit names are read through. */
export interface ShareLinkUnitEngine {
  find(object: string, options: any): Promise<unknown>;
  getSchema?(object: string): unknown;
}

/**
 * The names of the organization's own units among `codes`, read as the link's
 * owner; see the module header. Nothing is read when every code is a standard
 * one. Never throws: a name that cannot be read leaves its code bare.
 *
 * `record` is the row as the engine answered it: its `organization_id` picks
 * the organization whose unit a code means, since an owner in several
 * organizations may read a row of the same code in each.
 */
export async function readShareLinkUnitLabels(input: {
  codes: Iterable<string>;
  record: unknown;
  engine: ShareLinkUnitEngine | null | undefined;
  owner: () => Promise<SecurityContext | null>;
}): Promise<ShareLinkUnitLabels> {
  const labels = new Map<string, string>();
  const { engine } = input;
  const codes = [...new Set(input.codes)].filter((code) => !standardUnitOf(code));
  if (codes.length === 0 || !engine || !engine.getSchema?.(ORGANIZATION_UNIT_OBJECT)) return labels;
  const organizationOf = (row: unknown) => (isPlainObject(row) ? codeOf(row.organization_id) : undefined);
  const organization = organizationOf(input.record);
  try {
    const owner = await input.owner();
    if (!owner) return labels;
    const rows = await engine.find(ORGANIZATION_UNIT_OBJECT, {
      where: { code: { $in: codes }, ...(organization ? { organization_id: organization } : {}) },
      context: owner,
    });
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!isPlainObject(row) || organizationOf(row) !== organization) continue;
      // SQLite answers a boolean column as 0 or 1.
      if (row.retired === true || row.retired === 1) continue;
      const code = codeOf(row.code);
      const label = codeOf(row.label);
      if (code && label) labels.set(code, label);
    }
  } catch {
    // An owner who may not read units, or a failed read: the codes stay bare.
  }
  return labels;
}
