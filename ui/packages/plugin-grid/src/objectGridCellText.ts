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
 * Pasted text follows the rules the file import reads a cell with
 * (`./importCoercionContract`): `2,300.50`, `$2,300.50` and `(500)` are figures,
 * `2027/1/7` is a day, and text with two readings is refused, never guessed
 * (`1.234,50`, `1/6/2027`). A cell differs from a file where the reader sees
 * what the text should become:
 *
 * - a percent is in percentage points, as the cell shows it and its editor takes
 *   it: `25%` and `25` are both 25%. The import stores the number the file holds;
 * - a clock with no zone, and a day in a date and time cell, are on the page's
 *   clock, and an instant's day is the one the page shows. The import reads a
 *   bare day as midnight UTC;
 * - `2027.1.7`, `2027年1月7日` and `9:00` are read too: each has one reading;
 * - a choice in double quotes is one choice, commas and all;
 * - a whole number past 2^53 is refused, because the number read would not be the
 *   one written, and so is a date and time with a zone in a time cell.
 *
 * The two directions agree: text {@link cellTextWriter} writes is read back by
 * {@link cellTextReader} as the value it came from. A reference and a structured
 * value are the exceptions: a name can match several records, and neither is
 * read from text. So is a choice the field no longer declares.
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
import { fromDisplayWallClock, toDisplayWallClock } from '@object-ui/core';
import { percentCellScale, referenceCellText, storedFraction, type FieldReadPolicy } from '@object-ui/fields';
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
 * The option a word names, in the passes the import makes (`matchOption`): the
 * exact value, then a label ignoring case, then a value ignoring case unless that
 * names two. A label the reader sees comes before a declared one. `undefined` when it names none. A field with no options takes any
 * word, as the import does.
 */
function optionOf(options: readonly unknown[], word: string): unknown {
  const exact = word.trim();
  if (exact === '') return undefined;
  if (options.length === 0) return exact;
  const wanted = exact.toLowerCase();
  const named = options.find((o) => String(optionValue(o)) === exact)
    ?? options.find((o) => optionLabel(o).trim().toLowerCase() === wanted);
  if (named !== undefined) return optionValue(named);
  const values = new Set(options.map(optionValue).filter((v) => String(v).toLowerCase() === wanted));
  return values.size === 1 ? Array.from(values)[0] : undefined;
}

/** The options one field's words are looked up in: as the reader sees them, then as declared. */
const choicesOf = (field: CellTextField | null | undefined, options: readonly unknown[] | null | undefined): unknown[] =>
  [...(options ?? []), ...(Array.isArray(field?.options) ? field.options : [])];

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
  const [zoneHours, zoneMinutes] = zone === 'Z' ? [0, 0] : [Number(zone.slice(1, 3)), Number(zone.slice(-2))];
  if (zoneHours > 23 || zoneMinutes > 59) return undefined;
  const offset = (zone[0] === '-' ? -1 : 1) * (zoneHours * 60 + zoneMinutes);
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
/** `HH:MM:SS` of a wall-clock reading, its milliseconds only where it has some. */
const clockText = (wall: number): string => {
  const at = new Date(wall);
  const ms = at.getUTCMilliseconds();
  return `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}:${pad(at.getUTCSeconds())}${ms === 0 ? '' : `.${pad(ms, 3)}`}`;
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

/** `9:00`, `09:00`, `09:00:30`, `09:00:30.250`, or the clock of a day and time without a zone. */
function timeOf(text: string): string | undefined {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?$/.exec(text);
  if (!m) {
    const read = /\d:\d/.test(text) ? readMoment(text) : undefined;
    return read === undefined || read.instant !== undefined ? undefined : clockText(read.wall);
  }
  if (Number(m[1]) > 23 || Number(m[2]) > 59 || Number(m[3] ?? 0) > 59) return undefined;
  return `${pad(Number(m[1]))}:${m[2]}${m[3] === undefined ? '' : `:${m[3]}`}${m[4] ?? ''}`;
}

/** What stands between two choices in one cell, as the import splits them. */
const BETWEEN_CHOICES = /[,;、\n]/;
/** One choice in double quotes, a quote inside it doubled, up to what ends it. */
const QUOTED_CHOICE = /^\s*"((?:[^"]|"")+)"\s*(?:[,;、\n]|$)/;

/** The choices one text names; one in double quotes may hold what stands between two. */
function choiceWords(text: string): string[] {
  const words: string[] = [];
  for (let rest = text; rest !== '';) {
    const quoted = QUOTED_CHOICE.exec(rest);
    const at = quoted ? quoted[0].length : rest.search(BETWEEN_CHOICES) + 1 || rest.length + 1;
    words.push(quoted ? quoted[1].replace(/""/g, '"') : rest.slice(0, at - 1).trim());
    rest = rest.slice(at);
  }
  return words.filter((word) => word.trim() !== '');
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
    const choices = choicesOf(field, options);
    if (!isMultiValue(field, type)) return (text) => optionOf(choices, text);
    return (text) => {
      // A label may hold a comma itself.
      const whole = choices.length > 0 ? optionOf(choices, text) : undefined;
      if (whole !== undefined) return [whole];
      const words = choiceWords(text);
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

/**
 * What a cell of this field takes, said where {@link cellTextReader} reads no
 * value: the translation key of one sentence. `undefined` where text is never
 * refused, and where no text stands for a value at all.
 */
export function cellTextTakes(field: CellTextField | null | undefined): string | undefined {
  const type = typeOf(field);
  if (isReferenceType(type)) return 'grid.range.referenceText';
  if (SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type)) return 'grid.range.takesChoice';
  if (type === 'percent') return 'grid.range.takesPercent';
  if (NUMERIC_VALUE_TYPES.has(type)) return 'grid.range.takesNumber';
  if (BOOLEAN_VALUE_TYPES.has(type)) return 'grid.range.takesYesNo';
  if (type === 'date') return 'grid.range.takesDate';
  if (type === 'datetime') return 'grid.range.takesDateTime';
  return type === 'time' ? 'grid.range.takesTime' : undefined;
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

/**
 * A choice, or several, as their labels. Where a label would be read back as
 * another option (two share it, it is another option's value, it holds the comma
 * that stands between two), the stored value is written instead, in quotes where
 * that is what holds the comma.
 */
function choiceText(field: CellTextField | null | undefined, options: readonly unknown[] | null | undefined, value: unknown): string {
  const choices = choicesOf(field, options);
  const items = Array.isArray(value) ? value : [value];
  const labels = items.map((item) => {
    const option = choices.find((o) => String(optionValue(o)) === String(item));
    return option === undefined ? String(item) : optionLabel(option);
  });
  const values = items.map(String);
  const read = cellTextReader(field, options)!;
  const readsBack = (words: string[]): boolean => {
    const back = read(words.join(', '));
    return back !== undefined && (Array.isArray(back) ? back : [back]).map(String).join('\n') === Array.from(new Set(values)).join('\n');
  };
  const written = [labels, labels.map((label, at) => (BETWEEN_CHOICES.test(label) ? values[at] : label)), values,
    values.map((value) => (BETWEEN_CHOICES.test(value) ? `"${value.replace(/"/g, '""')}"` : value))].find(readsBack);
  return (written ?? labels).join(', ');
}

/** A fraction in percentage points, at the fewest digits that are read back as it: `0.07 * 100` is 7.000000000000001. */
const pointsOf = (fraction: number): number => {
  const points = [15, 16, 17].map((digits) => Number((fraction * 100).toPrecision(digits)));
  return points.find((p) => storedFraction(p) === fraction) ?? points[0];
};

/**
 * What copying a cell of this field puts on the clipboard, as a spreadsheet
 * reads it: an option by its label, a percent with its sign, a date and time
 * on the page's clock, a reference by the name its cell shows this reader.
 * `null` for a field whose value is copied as it is. An empty value is no text
 * at all.
 */
export function cellTextWriter(
  field: CellTextField | null | undefined,
  options: readonly unknown[] | null | undefined,
  policy: FieldReadPolicy,
): ((value: unknown) => string) | null {
  const type = typeOf(field);
  const eachOf = (one: (item: unknown) => string) => (value: unknown): string => {
    if (value === null || value === undefined) return '';
    return Array.isArray(value) ? value.map(one).filter(Boolean).join(', ') : one(value);
  };
  if (isReferenceType(type)) return eachOf((item) => referenceCellText(item, field!, policy));
  if (SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type)) {
    return (value) => (value === null || value === undefined || (Array.isArray(value) && value.length === 0)
      ? '' : choiceText(field, options, value));
  }
  if (type === 'percent') {
    const whole = percentCellScale(field as { type?: string; max?: unknown }) === 'whole';
    return eachOf((item) => {
      // A server may send a decimal as text; its cell draws the same figure.
      const stored = typeof item === 'string' ? parseImportNumber(item) : item;
      return typeof stored !== 'number' ? String(item) : `${whole ? stored : pointsOf(stored)}%`;
    });
  }
  if (FILE_REFERENCE_TYPES.has(type)) {
    return eachOf((item) => {
      const { name, url } = (typeof item === 'object' ? item : { name: item }) as { name?: unknown; url?: unknown };
      return String(name ?? url ?? '');
    });
  }
  if (STRUCTURED_JSON_TYPES.has(type)) return eachOf((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item)));
  if (type === 'date') return eachOf((item) => (typeof item === 'string' ? dateOf(item) : undefined) ?? String(item));
  if (type === 'datetime') {
    return eachOf((item) => {
      const at = new Date(item as string | number);
      if (Number.isNaN(at.getTime())) return String(item);
      const wall = toDisplayWallClock(at);
      const text = `${dayText(wall)} ${clockText(wall)}`;
      // The hour a clock change repeats names two instants: only the zone tells which.
      return dateTimeOf(text) === at.toISOString() ? text : at.toISOString();
    });
  }
  return null;
}
