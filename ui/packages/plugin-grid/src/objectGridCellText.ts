/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A list cell as clipboard text, in both directions (objectstack#45404): what
 * copying a cell writes, and what value pasted text stands for.
 *
 * Pasted text is read the way the file import reads a cell
 * (`./importCoercionContract`), so the same sheet gives the same values pasted
 * or imported: `2,300.50`, `$2,300.50` and `(500)` are figures, `2027/1/7` is a
 * day. What the import refuses is refused here, never guessed: `1.234,50`,
 * `1/6/2027`. The one difference is a percent: the import stores the number
 * the file holds, while a cell takes percentage points, as its editor does and
 * as the cell shows them (`25%` and `25` are both 25%, whichever way the field
 * stores it).
 *
 * The two directions agree: text {@link cellTextWriter} writes is read back by
 * {@link cellTextReader} as the value it came from. A reference is the
 * exception. Its text is the name it shows, and a name can match several
 * records, so no text is read as one.
 */

import {
  BOOLEAN_VALUE_TYPES,
  FILE_REFERENCE_TYPES,
  MULTI_OPTION_TYPES,
  NUMERIC_VALUE_TYPES,
  REFERENCE_VALUE_TYPES,
  SINGLE_OPTION_TYPES,
  STRUCTURED_JSON_TYPES,
  isMultiValueField,
} from '@objectstack/spec/browser-safe';
import { fromDisplayWallClock, getRecordDisplayName, toDisplayWallClock } from '@object-ui/core';
import { percentCellScale, storedFraction } from '@object-ui/fields';
import {
  BOOLEAN_FALSE_IMPORT_TOKENS,
  BOOLEAN_TRUE_IMPORT_TOKENS,
  IMPORT_TEMPORAL_YEARS,
  parseImportNumber,
} from './importCoercionContract';

/** The members of a field definition these readings use. */
export interface CellTextField {
  type?: unknown;
  options?: unknown;
  multiple?: unknown;
  max?: unknown;
}

const typeOf = (field: CellTextField | null | undefined): string =>
  (typeof field?.type === 'string' ? field.type : '');

/** Types whose value is one record or more; `owner` is the grid's own spelling of a person. */
const isReferenceType = (type: string): boolean => REFERENCE_VALUE_TYPES.has(type) || type === 'owner';

const isMultiValue = (field: CellTextField | null | undefined, type: string): boolean =>
  isMultiValueField({ type, multiple: field?.multiple === true });

// ── options ────────────────────────────────────────────────────────────────

const optionValue = (option: any): unknown => (option !== null && typeof option === 'object' ? option.value : option);
const optionLabel = (option: any): string => {
  const label = option !== null && typeof option === 'object' ? option.label : undefined;
  return typeof label === 'string' && label !== '' ? label : String(optionValue(option));
};

/**
 * The option a word names, by value or by label, ignoring case; `undefined`
 * when it names none. A field with no options takes any word, as the import does.
 */
function optionOf(options: readonly unknown[], word: string): unknown {
  const wanted = word.trim().toLowerCase();
  if (wanted === '') return undefined;
  if (options.length === 0) return word.trim();
  const named = options.find((o) => String(optionValue(o)).toLowerCase() === wanted || optionLabel(o).trim().toLowerCase() === wanted);
  return named === undefined ? undefined : optionValue(named);
}

// ── days and times ─────────────────────────────────────────────────────────

/** `2027-01-07`, `2027/1/7`, `2027.1.7`, `2027年1月7日`, then optionally a clock; the `T` form may carry a zone. */
const YEAR_FIRST = /^(\d{4})(?:([-/.])(\d{1,2})\2(\d{1,2})|年(\d{1,2})月(\d{1,2})日)(?:(T|\s*)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
/** `20270107`: a day only. */
const COMPACT_DAY = /^(\d{4})(\d{2})(\d{2})$/;

interface ReadMoment {
  /** The wall clock the text names, as milliseconds of that reading in UTC. */
  wall: number;
  /** Set when the text carried a zone, so it names an instant. */
  instant?: number;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

function wallOf(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0): number | undefined {
  if (h > 23 || mi > 59 || s > 59) return undefined;
  const at = new Date(0);
  at.setUTCFullYear(y, mo - 1, d);
  // A day the month does not have rolls over; such text names no day.
  if (at.getUTCMonth() !== mo - 1 || at.getUTCDate() !== d) return undefined;
  at.setUTCHours(h, mi, s, ms);
  return at.getTime();
}

function readMoment(text: string): ReadMoment | undefined {
  const compact = COMPACT_DAY.exec(text);
  if (compact) {
    const wall = wallOf(Number(compact[1]), Number(compact[2]), Number(compact[3]));
    return wall === undefined ? undefined : { wall };
  }
  const m = YEAR_FIRST.exec(text);
  if (!m) return undefined;
  const [, y, , mo, d, cnMo, cnD, sep, h, mi, s, fraction, zone] = m;
  // Glued to the day (`2027-01-0709:00`) a clock is not one, but after 日 it is.
  if (h !== undefined && sep === '' && cnD === undefined) return undefined;
  if (zone !== undefined && sep !== 'T') return undefined;
  const wall = wallOf(
    Number(y), Number(mo ?? cnMo), Number(d ?? cnD),
    Number(h ?? 0), Number(mi ?? 0), Number(s ?? 0), Number((fraction ?? '').slice(0, 3).padEnd(3, '0')),
  );
  if (wall === undefined) return undefined;
  if (zone === undefined) return { wall };
  const offset = zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
  return { wall, instant: wall - offset * 60_000 };
}

const inYears = (wall: number, kind: 'date' | 'datetime'): boolean => {
  const year = new Date(wall).getUTCFullYear();
  return year >= IMPORT_TEMPORAL_YEARS[kind].first && year <= IMPORT_TEMPORAL_YEARS[kind].last;
};

/** `YYYY-MM-DD` of a wall-clock reading. */
const dayText = (wall: number): string => {
  const at = new Date(wall);
  return `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
};
const clockText = (wall: number): string => {
  const at = new Date(wall);
  return `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}:${pad(at.getUTCSeconds())}`;
};

function dateOf(text: string): string | undefined {
  const read = readMoment(text);
  if (!read) return undefined;
  // An instant's day is the one the page shows it on.
  const wall = read.instant === undefined ? read.wall : toDisplayWallClock(new Date(read.instant));
  return inYears(wall, 'date') ? dayText(wall) : undefined;
}

function dateTimeOf(text: string): string | undefined {
  const read = readMoment(text);
  if (!read || !inYears(read.wall, 'datetime')) return undefined;
  // Without a zone the clock is the page's, the one the cell is read on.
  const at = read.instant === undefined ? fromDisplayWallClock(read.wall) : new Date(read.instant);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
}

/** `9:00`, `09:00`, `09:00:30`: the time of day, two digits a part. */
function timeOf(text: string): string | undefined {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59 || Number(m[3] ?? 0) > 59) return undefined;
  return `${pad(Number(m[1]))}:${m[2]}${m[3] === undefined ? '' : `:${m[3]}`}`;
}

// ── the two readings ───────────────────────────────────────────────────────

/**
 * How pasted text is read in a cell of this field: the value it stands for, or
 * `undefined` when it stands for none, so nothing is written. `null` for a
 * field whose value is its text (and for no field at all): the table takes the
 * text as it is.
 *
 * `options` is the field's options as the reader sees them, their labels
 * translated; the declared ones are read too.
 */
export function cellTextReader(
  field: CellTextField | null | undefined,
  options?: readonly unknown[] | null,
): ((text: string) => unknown) | null {
  const type = typeOf(field);
  if (isReferenceType(type) || STRUCTURED_JSON_TYPES.has(type) || FILE_REFERENCE_TYPES.has(type)) return () => undefined;
  if (SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type)) {
    const choices = [...(options ?? []), ...(Array.isArray(field?.options) ? field.options : [])];
    if (!isMultiValue(field, type)) return (text) => optionOf(choices, text);
    return (text) => {
      // A label may hold a comma itself.
      const whole = choices.length > 0 ? optionOf(choices, text) : undefined;
      if (whole !== undefined) return [whole];
      const words = text.split(/[,;、\n]/).map((w) => w.trim()).filter(Boolean);
      const values = words.map((w) => optionOf(choices, w));
      return words.length > 0 && values.every((v) => v !== undefined) ? Array.from(new Set(values)) : undefined;
    };
  }
  if (type === 'percent') {
    const whole = percentCellScale(field as { type?: string; max?: unknown }) === 'whole';
    return (text) => {
      const points = parseImportNumber(text);
      return points === undefined || whole ? points : storedFraction(points);
    };
  }
  if (NUMERIC_VALUE_TYPES.has(type)) {
    return (text) => {
      const n = parseImportNumber(text);
      // Past 2^53 the number read is not the number written.
      return n !== undefined && Number.isInteger(n) && !Number.isSafeInteger(n) ? undefined : n;
    };
  }
  if (BOOLEAN_VALUE_TYPES.has(type)) {
    return (text) => {
      const word = text.trim().toLowerCase();
      if (BOOLEAN_TRUE_IMPORT_TOKENS.has(word)) return true;
      return BOOLEAN_FALSE_IMPORT_TOKENS.has(word) ? false : undefined;
    };
  }
  if (type === 'date') return (text) => dateOf(text.trim());
  if (type === 'datetime') return (text) => dateTimeOf(text.trim());
  if (type === 'time') return (text) => timeOf(text.trim());
  if (type === 'email' || type === 'url' || type === 'phone') return (text) => text.trim();
  return null;
}

/** The types a text cell keeps as its text. */
const PLAIN_TEXT_TYPES: ReadonlySet<string> = new Set(['text', 'textarea', 'email', 'url', 'phone']);

/**
 * Whether a list cell's menu offers Paste on a field of this type
 * (objectstack#36289): every type pasted text can stand for a value of. A
 * record reference, a person, a file and a structured value draw it unavailable.
 */
export function pastesFromText(fieldType: unknown): boolean {
  if (typeof fieldType !== 'string') return false;
  return PLAIN_TEXT_TYPES.has(fieldType) || SINGLE_OPTION_TYPES.has(fieldType) || MULTI_OPTION_TYPES.has(fieldType)
    || NUMERIC_VALUE_TYPES.has(fieldType) || BOOLEAN_VALUE_TYPES.has(fieldType)
    || fieldType === 'date' || fieldType === 'datetime' || fieldType === 'time';
}

/** The name a reference value shows: its record's, or the id where only that is in hand. */
function referenceText(value: unknown): string {
  return value !== null && typeof value === 'object' ? getRecordDisplayName(undefined, value, { fallback: '' }) : String(value);
}

/**
 * What copying a cell of this field puts on the clipboard, as a spreadsheet
 * reads it: an option by its label, a percent with its sign, a date and time
 * on the page's clock, a reference by its name. `null` for a field whose value
 * is copied as it is. An empty value is no text at all.
 */
export function cellTextWriter(
  field: CellTextField | null | undefined,
  options?: readonly unknown[] | null,
): ((value: unknown) => string) | null {
  const type = typeOf(field);
  const eachOf = (one: (item: unknown) => string) => (value: unknown): string => {
    if (value === null || value === undefined) return '';
    return Array.isArray(value) ? value.map(one).filter(Boolean).join(', ') : one(value);
  };
  if (isReferenceType(type)) return eachOf(referenceText);
  if (SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type)) {
    const choices = options ?? (Array.isArray(field?.options) ? field.options : []);
    return eachOf((item) => {
      const option = choices.find((o) => String(optionValue(o)) === String(item));
      return option === undefined ? String(item) : optionLabel(option);
    });
  }
  if (type === 'percent') {
    const whole = percentCellScale(field as { type?: string; max?: unknown }) === 'whole';
    // `0.07 * 100` is 7.000000000000001: a double carries 15 digits exactly.
    return eachOf((item) => (typeof item !== 'number' ? String(item) : `${whole ? item : Number((item * 100).toPrecision(15))}%`));
  }
  if (STRUCTURED_JSON_TYPES.has(type)) return eachOf((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item)));
  if (type === 'date') return eachOf((item) => (typeof item === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(item) ? item.slice(0, 10) : String(item)));
  if (type === 'datetime') {
    return eachOf((item) => {
      const at = new Date(item as string | number);
      if (Number.isNaN(at.getTime())) return String(item);
      const wall = toDisplayWallClock(at);
      return `${dayText(wall)} ${clockText(wall)}`;
    });
  }
  return null;
}
