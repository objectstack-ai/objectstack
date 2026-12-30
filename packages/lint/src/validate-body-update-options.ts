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
 * ## Severity: a call is reported when it can never write
 *
 * `error`, because a reported call fails on every run. The engine lets one
 * kind of unknown key through: a key whose value is `null` or `undefined`
 * (`value == null`). So a key alone proves nothing, and a call is reported on
 * one of two proofs:
 *
 *   1. a non-option key holds a value that is never nullish (a literal, an
 *      object or array, `new Date()…`, a negation): the engine names the key,
 *      whatever the first argument is; or
 *   2. the first argument is a record id and the bag carries neither `where`
 *      nor `multi`: the engine refuses the key, or, when every key is nullish,
 *      refuses a bare id as the data (`Update requires an ID or
 *      options.multi=true`). Under `multi: true` it does not refuse one, so a
 *      bag with `multi` is reported on the first proof alone.
 *
 * `update({ id, status: 'won' }, { note })` is therefore not reported: with a
 * nullish `note` it writes.
 *
 * A record id is a string or number literal, or something named `id`, `…Id` or
 * `…_id`. A bare name is checked against the body ({@link holdsRecordId}):
 * bound to an object, to a value that does not read as an id, or in a way this
 * reading cannot follow, it is not an id. A path (`ctx.recordId`, `row.id`) is
 * taken at its last name and nothing is checked: that is the one premise the
 * second proof rests on, and a path whose last name says id while it holds a
 * whole record is outside it.
 *
 * Two places a bare name can be bound are not read, and are accepted
 * remainders: an assignment inside a template literal's `${…}`, which the
 * masking blanks with the text around it, and a `with (…)` block, whose object
 * may hold the name. A global is seen when it is written as `globalThis.NAME`
 * or `this.NAME`, not when it is written through another object or a computed
 * name.
 *
 * Every reported shape and every shape left alone is
 * run through the real sandbox and engine in `packages/runtime/src/sandbox/
 * body-update-fields-as-options.integration.test.ts`, and judged by this rule
 * in the same case.
 *
 * ## What is not judged
 *
 * A second argument that is not an object literal; a literal holding a spread
 * or a computed key (either may set a named key back to `null`), a method or an
 * accessor (it may replace a named key, and a function does not cross into the
 * engine); and a first argument that is spread. `upsert`, retired from the options, counts as an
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
 * handle bound once to `.object(…)`), asked through {@link isApiWrite} rather
 * than read a second way, so the two rules cannot disagree about a receiver;
 * its accepted remainders are this rule's too.
 */

import { RPC_QUERY_ALIAS_SLOTS, type EngineUpdateOptions, type HookDriverPassthroughOptions } from '@objectstack/spec/data';
import type { UpdateIncrementOptions, UpdatePreconditionOptions, WriteObservabilityOptions } from '@objectstack/spec/contracts';

import { recordsOf } from './object-graph.js';
import { subjectCollection } from './subject-reads.js';
import { maskBodySource, maskedApiWriteCalls } from './validate-action-body-capabilities.js';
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
    keyof (EngineUpdateOptions & WriteObservabilityOptions & UpdatePreconditionOptions & UpdateIncrementOptions & HookDriverPassthroughOptions),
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
  increment: true,
  transaction: true,
  tenantId: true,
  tenantIds: true,
  timezone: true,
  bypassTenantAudit: true,
  preserveAudit: true,
};

/** `where` and the alias spellings the engine folds into it before it reads the bag. */
export const FILTER_KEYS: ReadonlySet<string> = new Set(
  RPC_QUERY_ALIAS_SLOTS.filter((slot) => slot.canonical === 'where').flatMap((slot) => [slot.canonical, ...slot.aliases]),
);

/** The options under which a bare id as the data is not refused by the engine itself. */
const TAKES_ANY_DATA: readonly string[] = [...FILTER_KEYS, 'multi'];

/** The names the second argument of `update` may carry. */
export const UPDATE_OPTION_KEYS: ReadonlySet<string> = new Set([...Object.keys(DECLARED_UPDATE_OPTIONS), ...FILTER_KEYS]);

/** One comma-separated part of a bracketed list, as `[start, end)` offsets with outer whitespace dropped. */
export type Span = readonly [start: number, end: number];

/** The top-level parts between the bracket at `open` and its closer, or `undefined` when it never closes. */
export function partsInside(masked: string, open: number): { parts: Span[]; close: number } | undefined {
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
export function isWholeBracket(masked: string, [start, end]: Span): boolean {
  return /[[{]/.test(masked[start] ?? '') && partsInside(masked, start)?.close === end - 1;
}

const STRING_LITERAL = /^(['"`])[^'"`]*\1$/;
const NUMBER_LITERAL = /^-?\d[\w.]*$/;
/** `!x`, `true` / `false`, `Date.now()`, `new Date()` and its ISO string (a date part taken off it included). */
const NEVER_NULLISH =
  /^(?:!+\s*[\w$.]+|true|false|Date\.now\(\s*\)|new\s+Date\(\s*\)(?:\.toISOString\(\s*\)(?:\.(?:slice|substring)\([\d\s,]*\)|\.split\(\s*(['"])\s*\1\s*\)\[0\])?)?)$/;

/** Whether the expression at `span` can be neither `null` nor `undefined`, whatever the run. */
export function isNeverNullish(masked: string, span: Span): boolean {
  const text = masked.slice(...span);
  return STRING_LITERAL.test(text) || NUMBER_LITERAL.test(text) || NEVER_NULLISH.test(text) || isWholeBracket(masked, span);
}

/** `id`, `recordId`, `leave_id`, `ctx.record?.id`: a path whose last name says it holds a record id. */
const ID_PATH = /^(?:[A-Za-z_$][\w$]*\s*\??\.\s*)*(?:id|_id|[A-Za-z_$][\w$]*(?:Id|ID|_id))$/;

/** A masked body with what the second proof reads off it, each part read once however many calls ask. */
export interface BodyReading {
  masked: string;
  /** For each offset, the innermost bracket open there (for a bracket, the one around it), or -1. */
  around: Int32Array;
  /** For each opening bracket, the offset of its closer; 0 when it never closes. */
  closers: Int32Array;
  /**
   * The answer of {@link holdsRecordId} for each name asked about, `false` while
   * it is being read, and of {@link membersHoldRecordIds} for each `.NAME`,
   * `true` while it is.
   */
  names: Map<string, boolean>;
  /** The names being read now. */
  reading: Set<string>;
  /** Whether a path is also checked against what the body puts in a member of its last name ({@link membersHoldRecordIds}). */
  checksMembers: boolean;
}

export function readBody(masked: string, checksMembers = false): BodyReading {
  const around = new Int32Array(masked.length);
  const closers = new Int32Array(masked.length);
  const open: number[] = [];
  for (let k = 0; k < masked.length; k++) {
    const closed = /[)\]}]/.test(masked[k]) ? open.pop() : undefined;
    if (closed !== undefined) closers[closed] = k;
    around[k] = open[open.length - 1] ?? -1;
    if (/[([{]/.test(masked[k])) open.push(k);
  }
  return { masked, around, closers, names: new Map(), reading: new Set(), checksMembers };
}

/**
 * Whether an expression is a record id: an id literal, an {@link ID_PATH}, or a
 * fallback between those. `inMember` says the expression is what the body puts
 * in a member: a name still being read says nothing against itself there.
 */
export function isRecordId(body: BodyReading, expression: string, inMember = false): boolean {
  return expression
    .split(/\|\||\?\?/)
    .map((part) => part.trim())
    .every(
      (part) =>
        STRING_LITERAL.test(part) ||
        NUMBER_LITERAL.test(part) ||
        (ID_PATH.test(part) &&
          (part.includes('.') ? membersHoldRecordIds(body, part) : (inMember && body.reading.has(part)) || holdsRecordId(body, part))),
    );
}

/** The end of the code before `at`, long enough to hold the keyword that may stand there. */
const lastWord = (masked: string, at: number): string => masked.slice(0, at).trimEnd().slice(-16);

/** The global object where a body names it; the first group is the word. */
const GLOBAL_OBJECT = /(?:^|[^\w$.])(globalThis|this)$/;

/** `[start, end)` with the parentheses that hold nothing else around it: `(NAME) = …` assigns NAME. */
function withParentheses(body: BodyReading, [start, end]: Span): Span {
  const { masked, around, closers } = body;
  const open = around[start];
  const close = masked[open] === '(' ? closers[open] : 0;
  if (close === 0 || masked.slice(open + 1, start).trim() || masked.slice(end, close).trim()) return [start, end];
  return withParentheses(body, [open, close + 1]);
}

/**
 * Whether the name at `at` may stand in a pattern or a parameter list: some
 * bracket around it is followed by `=`, `of` or `in`, or is a `(…)` followed by
 * `=>` or by a block no `if`, loop or `switch` owns. An indexed assignment
 * (`seen[id] = 1`) reads as one too: a missed finding, never a false one.
 */
function mayBeBoundByBracket({ masked, around, closers }: BodyReading, at: number): boolean {
  for (let open = around[at]; open >= 0; open = around[open]) {
    if (closers[open] === 0) return true;
    const next = masked.slice(closers[open] + 1).trimStart();
    if (masked[open] !== '(') {
      if (/^(?:=(?![=>])|(?:of|in)(?![\w$]))/.test(next)) return true;
    } else if (next.startsWith('=>')) return true;
    else if (next.startsWith('{') && !/(?:^|[^\w$.])(?:if|while|for|switch|with)$/.test(lastWord(masked, open))) return true;
  }
  return false;
}

/**
 * Whether a bare name holds a record id wherever the body reads it. A name the
 * body never binds does (reading it throws, so the call cannot write either),
 * and so does one bound exactly once, by `const NAME = …` (`let`, `var`), to an
 * expression {@link isRecordId} accepts. Any other binding answers no, whatever
 * the name is spelled like: an object, an array or a call as the value, a
 * second declaration, a reassignment or a step (in parentheses too), a write to
 * the global of that name, destructuring, a loop head, a parameter. The count is
 * blind to scope, so a shadowed name answers no.
 */
function holdsRecordId(body: BodyReading, name: string): boolean {
  const known = body.names.get(name);
  if (known !== undefined) return known;
  body.names.set(name, false); // two names bound to each other end here
  body.reading.add(name);
  const answer = readsAsRecordId(body, name);
  body.reading.delete(name);
  body.names.set(name, answer);
  return answer;
}

/** Every place a body spells `name`, as a bare name, a member or a key. */
const spellingsOf = (masked: string, name: string) =>
  masked.matchAll(new RegExp(String.raw`(?<![\w$])${name.replace(/\$/g, '\\$')}(?![\w$])`, 'g'));

/**
 * The value written at `from` (after a `=` or a `:`): it ends at `,`, `;`, an
 * outer closer, or a line break before a token that cannot continue it.
 */
function valueAt(masked: string, from: number): string | undefined {
  const text = `(${masked.slice(from)})`;
  const first = partsInside(text, 0)?.parts[0];
  return first && text.slice(...first).split(/;|\n\s*(?!(?:in|instanceof)(?![\w$]))(?=[A-Za-z_$])/)[0];
}

/**
 * Whether a path that reads as an id by its last name holds one as far as the
 * body shows: every value the body itself puts in a member of that name (`NAME: …`
 * or a shorthand in a literal, `.NAME = …`) reads as an id too. Asked only where
 * {@link BodyReading.checksMembers} says so. A member named `id` or `_id` is
 * taken as one, so a filter's `{ id: { $in: ids } }` says nothing about `row.id`.
 */
function membersHoldRecordIds(body: BodyReading, path: string): boolean {
  const name = /[\w$]+$/.exec(path)?.[0] ?? '';
  if (!body.checksMembers || /^_?id$/.test(name)) return true;
  const known = body.names.get(`.${name}`);
  if (known !== undefined) return known;
  body.names.set(`.${name}`, true); // a member set from itself says nothing against itself
  if (membersReadAsRecordIds(body, name)) return true;
  for (const [asked, answer] of body.names) if (answer) body.names.delete(asked); // each may rest on the line above
  body.names.set(`.${name}`, false);
  return false;
}

/** {@link membersHoldRecordIds}, read off the body. */
function membersReadAsRecordIds(body: BodyReading, name: string): boolean {
  const { masked, around, closers } = body;
  const holdsId = (from: number): boolean => isRecordId(body, valueAt(masked, from) ?? '', true);
  for (const { index } of spellingsOf(masked, name)) {
    const before = lastWord(masked, index);
    const end = index + name.length;
    const after = masked.slice(end).trimStart();
    if (before.endsWith('.') && !before.endsWith('...')) {
      if (/^(?:[-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)=(?!=)/.test(after) || mayBeBoundByBracket(body, index)) return false;
      if (/^=(?![=>])/.test(after) && !holdsId(masked.indexOf('=', end) + 1)) return false;
    } else if (after.startsWith(':')) {
      if (!holdsId(masked.indexOf(':', end) + 1)) return false;
    } else if (after.startsWith('(')) return false; // a method
    else if (masked[around[index]] === '{' && /[{,]$/.test(before) && /^[,}]/.test(after)) {
      const pattern = /^\s*=(?![=>])/.test(masked.slice(closers[around[index]] + 1));
      if (!pattern && !isRecordId(body, name, true)) return false;
    }
  }
  return true;
}

/** {@link holdsRecordId}, read off the body. */
function readsAsRecordId(body: BodyReading, name: string): boolean {
  const { masked } = body;
  let value: number | undefined;
  for (const { index } of spellingsOf(masked, name)) {
    const before = lastWord(masked, index);
    let from = index;
    if (before.endsWith('.') && !before.endsWith('...')) {
      const dot = masked.lastIndexOf('.', index);
      const [, holder] = GLOBAL_OBJECT.exec(lastWord(masked, dot)) ?? [];
      if (!holder) continue; // a member of something else
      from = masked.lastIndexOf(holder, dot);
    }
    const [start, end] = withParentheses(body, [from, index + name.length]);
    const after = masked.slice(end).trimStart();
    const declared = /(?:^|[^\w$.])(?:const|let|var|using|class|function\s*\*?)$/.test(before);
    if (declared && value === undefined && /^=(?![=>])/.test(after)) {
      value = masked.indexOf('=', index + name.length) + 1;
      continue;
    }
    if (declared || /(?:\+\+|--)$/.test(lastWord(masked, start))) return false;
    if (/^(?:\+\+|--|=>|(?:of|in)(?![\w$])|(?:[-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)?=(?![=>]))/.test(after)) return false;
    if (mayBeBoundByBracket(body, index)) return false;
  }
  if (value === undefined) return true;
  const initializer = valueAt(masked, value);
  return initializer !== undefined && isRecordId(body, initializer);
}

/**
 * The keys an object literal sets, each with where its value stands, or
 * `undefined` for a shorthand key (the last one wins, as in the object). No
 * answer when a spread, a computed key, a method or an accessor makes the set
 * unknown.
 */
export function literalKeys(source: string, masked: string, open: number): Map<string, Span | undefined> | undefined {
  const keys = new Map<string, Span | undefined>();
  for (const [start, end] of partsInside(masked, open)?.parts ?? []) {
    if (start === end) continue; // a trailing comma
    if (masked[start] === '[' || masked.startsWith('...', start)) return undefined;
    const text = masked.slice(start, end);
    const named = /^([^\s:(){}[\]'"`,*]+)\s*(?::|$)/.exec(text) ?? /^(['"])[^'"]*\1\s*:/.exec(text);
    if (!named) return undefined; // a method or an accessor: it may replace a named key, and does not cross
    const quoted = named[1] === "'" || named[1] === '"';
    const key = quoted ? source.slice(start + 1, start + named[0].lastIndexOf(named[1])) : named[1];
    if (key === '__proto__') continue; // sets the prototype, not a key
    if (!named[0].endsWith(':')) {
      keys.set(key, undefined);
      continue;
    }
    let from = start + named[0].length;
    while (from < end && /\s/.test(masked[from])) from++;
    keys.set(key, [from, end]);
  }
  return keys;
}

/**
 * Whether the write `leaf` at `at` is called on a `ctx.api.object(…)` handle, by
 * the capability rule's own reading. That reading answers a body's write
 * leaves as a list of names, so the one call asked about is respelled as a
 * leaf nothing else in the text uses (`upsert`, any real one blanked first) and
 * looked for in the answer.
 */
export function isApiWrite(masked: string, at: number, leaf: 'update' | 'delete'): boolean {
  const others = masked.replace(/(?<![\w$])upsert(?![\w$])/g, '______');
  return maskedApiWriteCalls(`${others.slice(0, at)}upsert${others.slice(at + leaf.length)}`, ['upsert']).length > 0;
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
  let body: BodyReading | undefined;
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
    const namedByEngine = fields.some((key) => {
      const value = keys.get(key);
      return value !== undefined && isNeverNullish(masked, value);
    });
    const bareId = (): boolean => !TAKES_ANY_DATA.some((key) => keys.has(key)) && isRecordId((body ??= readBody(masked)), masked.slice(...data));
    if (!namedByEngine && !bareId()) continue;
    if (isApiWrite(masked, masked.indexOf('update', m.index), 'update')) calls.push(fields);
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

/** One L2 body of a stack: its source, what holds it, and where. */
export interface BodySite {
  source: string;
  kind: 'action' | 'hook';
  name: string;
  path: string;
}

/** Every L2 action body (an object's inline ones included) and every L2 hook body of a stack. */
export function actionAndHookBodies(stack: AnyRec): BodySite[] {
  if (!stack || typeof stack !== 'object') return [];
  const sites = collectActionBodies(stack).map(({ source, name, path }): BodySite => ({ source, kind: 'action', name, path }));
  recordsOf(subjectCollection(stack, 'hooks')).forEach((hook, index) => {
    const body = hook.body as AnyRec | null | undefined;
    if (!body || body.language !== 'js' || typeof body.source !== 'string') return;
    const name = typeof hook.name === 'string' && hook.name ? hook.name : `#${index}`;
    sites.push({ source: body.source, kind: 'hook', name, path: `hooks[${index}].body.source` });
  });
  return sites;
}

/**
 * Every L2 action body and every L2 hook body whose `ctx.api` `update` carries
 * fields where the options belong and so can never write (see the header).
 */
export function validateBodyUpdateOptions(stack: AnyRec): BodyUpdateOptionsFinding[] {
  return actionAndHookBodies(stack).flatMap(({ source, kind, name, path }) => findingsFor(source, kind, name, path));
}
