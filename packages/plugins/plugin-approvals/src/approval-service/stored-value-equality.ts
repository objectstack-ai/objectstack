// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R4, #40399] Whether two values of one field of a record
 * are the same stored value, whatever representation a driver hands each of
 * them back in.
 *
 * The restore asks it twice per field: has the field moved since the request
 * opened, and does it already hold its prior value. A driver hands a value
 * back in its own spelling: a date as a `Date` or as text, a decimal as a
 * number or as text, a multi-select in the order it stored it. Compared as
 * raw JSON, a value written back in another spelling would read as moved, and
 * be written again. So each side is put in one canonical spelling, by the
 * field's declared type, before the two are compared as canonical JSON.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);

const NUMERIC_TYPES: ReadonlySet<string> = new Set([
  'number', 'currency', 'percent', 'decimal', 'integer', 'rating', 'slider', 'progress',
]);
const BOOLEAN_TYPES: ReadonlySet<string> = new Set(['boolean', 'toggle', 'checkbox']);
const DATE_TYPES: ReadonlySet<string> = new Set(['date']);
const DATETIME_TYPES: ReadonlySet<string> = new Set(['datetime', 'timestamp']);

/** Text that parses as one JSON array, else the value itself. */
function arrayOf(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if (!t.startsWith('[')) return v;
  try {
    const parsed = JSON.parse(t);
    return Array.isArray(parsed) ? parsed : v;
  } catch {
    return v;
  }
}

/** `v` with every object's keys in sorted order and a date as its ISO text. */
function canonicalJson(v: unknown): unknown {
  if (v === undefined) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? String(v) : v.toISOString();
  if (Array.isArray(v)) return v.map(canonicalJson);
  if (!isPlainObject(v)) return v;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v).sort()) out[k] = canonicalJson(v[k]);
  return out;
}

/** One field value in the canonical spelling of its declared `type`. */
export function canonicalFieldValue(type: string | undefined, value: unknown): unknown {
  if (value === undefined || value === null) return null;
  const t = String(type ?? '');
  if (NUMERIC_TYPES.has(t)) {
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
    return canonicalJson(value);
  }
  if (BOOLEAN_TYPES.has(t)) {
    if (value === true || value === 1 || value === '1' || value === 'true') return true;
    if (value === false || value === 0 || value === '0' || value === 'false') return false;
    return canonicalJson(value);
  }
  if (DATE_TYPES.has(t)) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
    return canonicalJson(value);
  }
  if (DATETIME_TYPES.has(t)) {
    const ms = value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : NaN;
    return Number.isNaN(ms) ? canonicalJson(value) : ms;
  }
  const list = arrayOf(value);
  if (Array.isArray(list)) {
    // A set of values (a multi-select, a multi-value lookup): its order is
    // the driver's, not the record's.
    if (list.every((item) => item === null || ['string', 'number', 'boolean'].includes(typeof item))) {
      return [...list].map((item) => JSON.stringify(item)).sort();
    }
    return canonicalJson(list);
  }
  return canonicalJson(value);
}

/** Whether `a` and `b` are the same stored value of a field of `type`. */
export function sameFieldValue(type: string | undefined, a: unknown, b: unknown): boolean {
  return JSON.stringify(canonicalFieldValue(type, a)) === JSON.stringify(canonicalFieldValue(type, b));
}

/** The declared type of each field of `object` the engine's schema names (`{}` without one). */
export function fieldTypesOf(engine: { getSchema?(object: string): unknown }, object: string): Record<string, string> {
  let schema: unknown;
  try {
    schema = engine.getSchema?.(object);
  } catch {
    schema = undefined;
  }
  const fields = isPlainObject(schema) && isPlainObject(schema.fields) ? schema.fields : {};
  const out: Record<string, string> = {};
  for (const [name, def] of Object.entries(fields)) {
    if (isPlainObject(def) && typeof def.type === 'string') out[name] = def.type;
  }
  return out;
}
