// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which working calendars an expression counts with (ADR-0157 D2, D4): read
 * off the calls it spells, so a caller can resolve exactly those calendars
 * BEFORE evaluating it. The working-day functions compute synchronously over
 * pinned data (`working-day.ts`); the calendar service is asynchronous; this is
 * the bridge, and the reason a calendar code is written as a quoted literal or
 * read from a text field stored on the same record (`record.calendar_code`):
 * both are known from the source and the row, with nothing evaluated.
 */

import { parseCelToAst } from './cel-engine';
import { WORKING_DAY_FUNCTIONS, type WorkingDayFunction } from './working-day';

/** A call of one of the three in a CEL source: CEL has no comments, so a call is spelled this way or not at all. */
const WORKING_DAY_CALL = new RegExp(`\\b(?:${WORKING_DAY_FUNCTIONS.join('|')})\\s*\\(`);

/** Does `source` spell a call of a working-day function? A cheap scan, no parse. */
export function callsWorkingDayFunction(source: unknown): boolean {
  return typeof source === 'string' && WORKING_DAY_CALL.test(source);
}

/** The calendars one expression counts with. */
export interface WorkingDayCalendarNeeds {
  /** Some call names no calendar (or the empty code `''`), so it counts with the organization default. */
  readonly default: boolean;
  /** The calendar codes calls name as quoted literals, each once, in source order. */
  readonly codes: readonly string[];
  /**
   * The fields of the record calls take their code from (`record.calendar_code`),
   * each once, in source order. A record that holds no value there counts with
   * the organization default.
   */
  readonly codeFields: readonly WorkingDayCodeField[];
  /** The functions called with a calendar argument that is neither of the two, each once. */
  readonly computedCode: readonly WorkingDayFunction[];
}

/** A field of the record that holds a calendar code, and the first function that takes its code from it. */
export interface WorkingDayCodeField {
  readonly field: string;
  readonly fn: WorkingDayFunction;
}

const NAMES = new Set<string>(WORKING_DAY_FUNCTIONS);

/**
 * The calendars `source` counts with, or `undefined` when it calls none of the
 * three (or does not parse, which its evaluation reports). Results are cached
 * per source, bounded.
 */
export function workingDayCalendarNeeds(source: unknown): WorkingDayCalendarNeeds | undefined {
  if (!callsWorkingDayFunction(source)) return undefined;
  const text = source as string;
  const hit = cache.get(text);
  if (hit !== undefined) return hit ?? undefined;
  const found = analyze(text);
  if (cache.size >= CACHE_CAP) cache.clear();
  cache.set(text, found ?? null);
  return found;
}

const cache = new Map<string, WorkingDayCalendarNeeds | null>();
const CACHE_CAP = 512;

function analyze(source: string): WorkingDayCalendarNeeds | undefined {
  const ast = parseCelToAst(source);
  if (ast == null) return undefined;
  let usesDefault = false;
  const codes: string[] = [];
  const codeFields: WorkingDayCodeField[] = [];
  const computed: WorkingDayFunction[] = [];
  let any = false;
  const visited = new Set<object>();
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    const { op, args } = node as { op?: unknown; args?: unknown };
    if (op === 'call' && Array.isArray(args) && typeof args[0] === 'string' && NAMES.has(args[0]) && Array.isArray(args[1])) {
      const fn = args[0] as WorkingDayFunction;
      const callArgs = args[1] as unknown[];
      any = true;
      if (callArgs.length === 2) usesDefault = true;
      else if (callArgs.length === 3) {
        const code = callArgs[2] as { op?: unknown; args?: unknown } | undefined;
        const field = recordFieldOf(code);
        if (code?.op === 'value' && typeof code.args === 'string') {
          if (code.args.trim() === '') usesDefault = true;
          else if (!codes.includes(code.args)) codes.push(code.args);
        } else if (field !== undefined) {
          if (!codeFields.some((known) => known.field === field)) codeFields.push({ field, fn });
        } else if (!computed.includes(fn)) computed.push(fn);
      }
    }
    if (args !== undefined) walk(args);
  };
  walk(ast);
  return any ? { default: usesDefault, codes, codeFields, computedCode: computed } : undefined;
}

/** The field a plain `record.<field>` read names; `undefined` for every other expression. */
function recordFieldOf(node: { op?: unknown; args?: unknown } | undefined): string | undefined {
  if (node?.op !== '.' || !Array.isArray(node.args)) return undefined;
  const [receiver, member] = node.args as [{ op?: unknown; args?: unknown } | undefined, unknown];
  return receiver?.op === 'id' && receiver.args === 'record' && typeof member === 'string' ? member : undefined;
}

/** Why a code field's declaration cannot hold the code, or `undefined` when it can (or is not known here). */
function unusableCodeField(def: unknown): string | undefined {
  if (!def || typeof def !== 'object') return undefined;
  const { type, expression } = def as { type?: unknown; expression?: unknown };
  if (type === 'formula') return 'a `formula` field, which is not stored';
  if (type !== 'text') return `a \`${String(type)}\` field`;
  return expression ? 'a computed field' : undefined;
}

/**
 * The authoring refusal for a working-day call whose calendar is neither a
 * quoted literal nor a text field stored on the same record, or `undefined`
 * when every call names its calendar in one of the two ways (or names none).
 *
 * `fieldDefOf` resolves a field of the same object by name. Without it, and for
 * a name it does not know, only the spelling is judged: a field that does not
 * exist is the expression check's own refusal.
 */
export function computedCalendarCodeMessage(source: unknown, fieldDefOf?: (name: string) => unknown): string | undefined {
  const needs = workingDayCalendarNeeds(source);
  if (!needs) return undefined;
  const loads = 'the engine loads the calendars an expression names before it evaluates it';
  if (needs.computedCode.length > 0) {
    const fns = needs.computedCode.map((fn) => `${fn}()`).join(', ');
    return `${fns} names its working calendar with an expression; write the calendar code as a quoted literal ` +
      "(`addWorkingDays(record.start, 3, 'cn_mainland')`), or keep it in a text field of the same record and name " +
      `that field (\`addWorkingDays(record.start, 3, record.calendar_code)\`), because ${loads}. A record whose ` +
      "field is empty counts with the organization's default calendar.";
  }
  for (const { field, fn } of needs.codeFields) {
    const why = unusableCodeField(fieldDefOf?.(field));
    if (why === undefined) continue;
    return `${fn}() takes its working calendar from \`record.${field}\`, ${why}; the calendar code must come from a ` +
      `plain text field stored on the same record, because ${loads}. Add a text field that holds the code ` +
      `(\`calendar_code\`), fill it when the record is written, and name that field in the call.`;
  }
  return undefined;
}
