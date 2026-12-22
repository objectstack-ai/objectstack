// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An L2 action or hook body that hands `ctx.api.object(…).update` the fields to
 * write as its SECOND argument: `update(id, { decision, decided_on })`
 * (`body-update-fields-as-options`).
 *
 * `update` takes `(data, options)`: one record is updated by
 * `update({ id, ...fields })`, and the second argument is the options bag
 * (`where`, `multi`, …). The engine refuses a key of that bag it does not
 * execute (`rejectUnknownEngineOptions`, `packages/objectql/src/
 * engine-top-level.ts`), so the `(id, fields)` order many other data APIs use
 * throws on every run and writes nothing. Until this rule every authoring door
 * accepted such a body, the draft door's `publishable: true` included.
 *
 * ## Severity: only a call that can never write is reported
 *
 * `error`, because every reported call fails on every run. The engine lets one
 * kind of unknown key through: a key whose value is `null` or `undefined`
 * (`value == null`). So a key alone proves nothing, and a call is reported on
 * one of two proofs:
 *
 *   1. a non-option key holds a value that is never nullish (a literal, an
 *      object or array, `new Date()…`, a negation): the engine names the key,
 *      whatever the first argument is; or
 *   2. the first argument is a record id (a string or number literal, or a
 *      path whose last name is `id`, `…Id` or `…_id`) and the bag carries no
 *      `where`: the engine refuses the key, or, when every key is nullish,
 *      refuses a bare id as the data (`Update requires an ID or
 *      options.multi=true`).
 *
 * `update({ id, status: 'won' }, { note })` is therefore not reported: with a
 * nullish `note` it writes. Every reported shape and every shape left alone is
 * run through the real sandbox and engine in `packages/runtime/src/sandbox/
 * body-update-fields-as-options.integration.test.ts`, and judged by this rule
 * in the same case.
 *
 * ## What is not judged
 *
 * A second argument that is not an object literal; a literal holding a spread
 * or a computed key (either may set a named key back to `null`); a first
 * argument that is spread; and a method or accessor member (a function does
 * not cross into the engine). `upsert`, retired from the options, counts as an
 * option name here: the engine answers it with its own removal notice, and it
 * is not a misplaced field.
 *
 * ## How the source is read
 *
 * Read, never parsed or run, for the reason `validate-action-body-
 * capabilities.ts` states: this rule gates the runtime `action`, `object` and
 * `hook` doors, where the source parsers may never load
 * (`runtime-lazy-deps.test.ts`, tier 1). Which `.update(` is a `ctx.api` write
 * is that rule's own reading (`ctx.api` itself, a local bound once to it, a
 * handle bound once to `.object(…)`), asked through {@link isApiUpdate} rather
 * than read a second way, so the two rules cannot disagree about a receiver;
 * its accepted remainders are this rule's too.
 */

import { RPC_QUERY_ALIAS_SLOTS, type EngineUpdateOptions, type HookDriverPassthroughOptions } from '@objectstack/spec/data';
import type { UpdatePreconditionOptions, WriteObservabilityOptions } from '@objectstack/spec/contracts';

import { recordsOf } from './object-graph.js';
import { bodyApiWriteCalls, maskBodySource } from './validate-action-body-capabilities.js';
import { collectActionBodies } from './validate-action-body-writes.js';

type AnyRec = Record<string, unknown>;

export const BODY_UPDATE_FIELDS_AS_OPTIONS = 'body-update-fields-as-options';

export interface BodyUpdateOptionsFinding {
  severity: 'error';
  rule: string;
  /** Human-readable location, e.g. `action "decide_approval" › body`. */
  where: string;
  /** Config path, e.g. `actions[0].body.source`. */
  path: string;
  message: string;
  hint: string;
}

/**
 * Every key the declared options of `update` have. The type is the weld to the
 * spec: `Record` over the declared key union is exhaustive both ways, so an
 * option the spec gains or drops fails this file's own compile. The runtime
 * case named in the header holds it equal to the set the engine refuses by.
 */
const DECLARED_UPDATE_OPTIONS: Readonly<
  Record<
    keyof (EngineUpdateOptions & WriteObservabilityOptions & UpdatePreconditionOptions & HookDriverPassthroughOptions),
    true
  >
> = {
  context: true,
  where: true,
  multi: true,
  returning: true,
  upsert: true,
  onFieldsDropped: true,
  onValidationAdvisory: true,
  onMentionsWithheld: true,
  onNotice: true,
  strictReadonlyWrites: true,
  expect: true,
  transaction: true,
  tenantId: true,
  tenantIds: true,
  timezone: true,
  bypassTenantAudit: true,
  preserveAudit: true,
};

/** `where` and the alias spellings the engine folds into it before it reads the bag. */
const FILTER_KEYS: ReadonlySet<string> = new Set(
  RPC_QUERY_ALIAS_SLOTS.filter((slot) => slot.canonical === 'where').flatMap((slot) => [slot.canonical, ...slot.aliases]),
);

/** The names the second argument of `update` may carry. */
export const UPDATE_OPTION_KEYS: ReadonlySet<string> = new Set([...Object.keys(DECLARED_UPDATE_OPTIONS), ...FILTER_KEYS]);

/** One comma-separated part of a bracketed list, as `[start, end)` offsets with outer whitespace dropped. */
type Span = readonly [start: number, end: number];

/** The top-level parts between the bracket at `open` and its closer, or `undefined` when it never closes. */
function partsInside(masked: string, open: number): { parts: Span[]; close: number } | undefined {
  const parts: Span[] = [];
  let depth = 0;
  let start = open + 1;
  const push = (end: number): void => {
    let from = start;
    let to = end;
    while (from < to && /\s/.test(masked[from])) from++;
    while (to > from && /\s/.test(masked[to - 1])) to--;
    parts.push([from, to]);
  };
  for (let k = open; k < masked.length; k++) {
    const c = masked[k];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) {
        push(k);
        return { parts, close: k };
      }
    } else if (c === ',' && depth === 1) {
      push(k);
      start = k + 1;
    }
  }
  return undefined;
}

/** Whether `[start, end)` is one bracketed expression from its first character to its last. */
function isWholeBracket(masked: string, [start, end]: Span): boolean {
  return /[[{]/.test(masked[start] ?? '') && partsInside(masked, start)?.close === end - 1;
}

const STRING_LITERAL = /^(['"`])[^'"`]*\1$/;
const NUMBER_LITERAL = /^-?\d[\w.]*$/;
/** `!x`, `true` / `false`, `Date.now()`, `new Date()` and its ISO string (a date part taken off it included). */
const NEVER_NULLISH =
  /^(?:!+\s*[\w$.]+|true|false|Date\.now\(\s*\)|new\s+Date\(\s*\)(?:\.toISOString\(\s*\)(?:\.(?:slice|substring)\([\d\s,]*\)|\.split\(\s*(['"])\s*\1\s*\)\[0\])?)?)$/;

/** Whether the expression at `span` can be neither `null` nor `undefined`, whatever the run. */
function isNeverNullish(masked: string, span: Span): boolean {
  const text = masked.slice(...span);
  return STRING_LITERAL.test(text) || NUMBER_LITERAL.test(text) || NEVER_NULLISH.test(text) || isWholeBracket(masked, span);
}

/** `id`, `recordId`, `leave_id`, `ctx.record?.id`: a path whose last name says it holds a record id. */
const ID_PATH = /^(?:[A-Za-z_$][\w$]*\s*\??\.\s*)*(?:id|_id|[A-Za-z_$][\w$]*(?:Id|ID|_id))$/;

/** Whether the first argument is a record id: an id literal, an {@link ID_PATH}, or a fallback between those. */
function isRecordId(masked: string, [start, end]: Span): boolean {
  return masked
    .slice(start, end)
    .split(/\|\||\?\?/)
    .map((part) => part.trim())
    .every((part) => STRING_LITERAL.test(part) || NUMBER_LITERAL.test(part) || ID_PATH.test(part));
}

/**
 * The keys an object literal sets, each with whether its value is never
 * nullish (the last one wins, as in the object). `undefined` when a spread or a
 * computed key makes the set unknown.
 */
function literalKeys(source: string, masked: string, open: number): Map<string, boolean> | undefined {
  const keys = new Map<string, boolean>();
  for (const [start, end] of partsInside(masked, open)?.parts ?? []) {
    if (start === end) continue; // a trailing comma
    if (masked[start] === '[' || masked.startsWith('...', start)) return undefined;
    const text = masked.slice(start, end);
    const named = /^([^\s:(){}[\]'"`,*]+)\s*(?::|$)/.exec(text) ?? /^(['"])[^'"]*\1\s*:/.exec(text);
    if (!named) continue; // a method or an accessor
    const quoted = named[1] === "'" || named[1] === '"';
    const key = quoted ? source.slice(start + 1, start + named[0].lastIndexOf(named[1])) : named[1];
    if (key === '__proto__') continue; // sets the prototype, not a key
    if (!named[0].endsWith(':')) {
      keys.set(key, false);
      continue;
    }
    let from = start + named[0].length;
    while (from < end && /\s/.test(masked[from])) from++;
    keys.set(key, isNeverNullish(masked, [from, end]));
  }
  return keys;
}

/**
 * Whether the `update` at `at` is called on a `ctx.api.object(…)` handle, by
 * the capability rule's own reading. That reading answers a body's write
 * leaves as a list of names, so the one call asked about is respelled as a
 * leaf nothing else in the text uses (`upsert`, the same length, any real one
 * blanked first) and looked for in the answer.
 */
function isApiUpdate(masked: string, at: number): boolean {
  const others = masked.replace(/(?<![\w$])upsert(?![\w$])/g, '______');
  return bodyApiWriteCalls(`${others.slice(0, at)}upsert${others.slice(at + 'update'.length)}`).includes('upsert');
}

/**
 * The non-option keys of every `ctx.api` `update` call in a body that can
 * never write because its second argument holds fields (see the header for the
 * two proofs), one entry per call, in source order.
 */
export function bodyUpdatesWithFieldsAsOptions(source: string): string[][] {
  if (!/\bupdate\b/.test(source) || !/\bapi\b/.test(source)) return [];
  const masked = maskBodySource(source);
  const calls: string[][] = [];
  for (const m of masked.matchAll(/\.\s*update\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const args = partsInside(masked, open)?.parts ?? [];
    if (args.length < 2 || masked.startsWith('...', args[0][0])) continue;
    const [data, bag] = args;
    if (masked[bag[0]] !== '{' || !isWholeBracket(masked, bag)) continue;
    const keys = literalKeys(source, masked, bag[0]);
    if (!keys) continue;
    const fields = [...keys.keys()].filter((key) => !UPDATE_OPTION_KEYS.has(key));
    if (fields.length === 0) continue;
    const namedByEngine = fields.some((key) => keys.get(key));
    const bareId = isRecordId(masked, data) && ![...FILTER_KEYS].some((key) => keys.has(key));
    if (!namedByEngine && !bareId) continue;
    if (isApiUpdate(masked, masked.indexOf('update', m.index))) calls.push(fields);
  }
  return calls;
}

/** How many field names a message spells before it stops. */
const MAX_LISTED = 4;

function findingsFor(source: string, kind: 'action' | 'hook', name: string, path: string): BodyUpdateOptionsFinding[] {
  const messages = new Map<string, BodyUpdateOptionsFinding>();
  for (const keys of bodyUpdatesWithFieldsAsOptions(source)) {
    const list = (names: readonly string[]): string => names.slice(0, MAX_LISTED).join(', ') + (names.length > MAX_LISTED ? ', …' : '');
    const fields = list(keys.filter((key) => key !== 'id')) || '…';
    const message =
      `body calls ctx.api.object(…).update(…, { ${list(keys)} }), but update takes its options second and ` +
      `${keys.length > 1 ? 'these keys are not options' : `'${keys[0]}' is not one`}, so the engine refuses the call every ` +
      `time the ${kind} reaches it, and nothing is written.`;
    messages.set(message, {
      severity: 'error',
      rule: BODY_UPDATE_FIELDS_AS_OPTIONS,
      where: `${kind} "${name}" › body`,
      path,
      message,
      hint: `Write update({ id, ${fields} }) with the record's id among the fields, or updateById(id, { ${fields} }).`,
    });
  }
  return [...messages.values()];
}

/**
 * Every L2 action body and every L2 hook body whose `ctx.api` `update` carries
 * fields where the options belong and so can never write (see the header).
 */
export function validateBodyUpdateOptions(stack: AnyRec): BodyUpdateOptionsFinding[] {
  if (!stack || typeof stack !== 'object') return [];
  const findings = collectActionBodies(stack).flatMap((site) => findingsFor(site.source, 'action', site.name, site.path));
  recordsOf(stack.hooks).forEach((hook, index) => {
    const body = hook.body as AnyRec | null | undefined;
    if (!body || body.language !== 'js' || typeof body.source !== 'string') return;
    const name = typeof hook.name === 'string' && hook.name ? hook.name : `#${index}`;
    findings.push(...findingsFor(body.source, 'hook', name, `hooks[${index}].body.source`));
  });
  return findings;
}
