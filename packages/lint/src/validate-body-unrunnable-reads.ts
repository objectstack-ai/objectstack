// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An L2 action or hook body with a read that throws every time it is reached
 * (`body-unrunnable-read`): a read asked of `ctx.api` itself, a read method
 * that is not there, or a query the engine refuses whatever the data is.
 *
 * Until this rule every authoring door accepted such a body, the draft door's
 * `publishable: true` included, and the first person to use the action met the
 * error. The sibling of `body-unrunnable-write`, and of the two rules that
 * judge the arguments of `update` and `delete`, whose reading of a body it
 * shares.
 *
 * ## Severity: a read is reported when no run can make it answer
 *
 * `error`. A call is reported when it is
 *
 *   1. `find`, `findOne`, `count`, `aggregate`, `query` or `insert` called on
 *      `ctx.api` itself: a body's `ctx.api` offers `object` and `transaction`,
 *      so the call is `TypeError: not a function`. (`insert` is here because it
 *      is the same mistake, the `.object(…)` step left out.);
 *   2. `get`, `findById`, `list` or `first` on `ctx.api.object(…)`: no such
 *      method, the same error;
 *   3. a read whose query is an object literal with a key the method does not
 *      take, and a value there that is never nullish: the engine names the key
 *      (`rejectUnknownEngineOptions`, `packages/objectql/src/
 *      engine-top-level.ts`). It lets a nullish one pass, so `find({ id })` is
 *      not reported: with an empty `id` it answers every record. A non-empty
 *      text, and a list with an item that is never nullish, are refused the
 *      same way, by the keys `0`, `1`, …;
 *   4. a `findOne` that selects no particular record: no query, a literal that
 *      is no object, an object literal with none of `where`, `filter`,
 *      `orderBy` and `search`, or one whose only selection is an empty `where`
 *      (`requireFindOnePredicate`, `packages/objectql/src/engine-find.ts`).
 *      `findOne({ id })` is this shape too: an `id` with a value is an unknown
 *      key, and an empty one selects nothing.
 *
 * The keys each method takes are the spec's: {@link DECLARED_FIND_OPTIONS} and
 * its two siblings are welded to the declared query types, and the alias
 * spellings are read off `RPC_QUERY_ALIAS_SLOTS`. The read leaves are the
 * capability rule's list, which is pinned to the sandbox. So a key or a leaf
 * the runtime gains is not refused here.
 *
 * A call that is caught or guarded (`try`, `if (repo.get)`) is reported too, as
 * the sibling reports one. A body is told each distinct refusal once.
 *
 * ## What is not judged
 *
 * A query that is no literal, and a literal with a spread, a computed key, a
 * method or an accessor; what a `where` names; an optional call (`get?.(…)`),
 * which does nothing; `ctx.api.sudo()` and any other handle than
 * `ctx.api.object(…)`, the parameter of a `ctx.api.transaction` callback
 * included; `filter` for `where`, `top` for `limit`, and `lockRows` on `find`
 * and `findOne`, which all run; a name the body sets itself
 * (`repo.get = …`, `ctx.api = …`). The other methods that are missing on
 * `ctx.api` (`update`, `delete`) are writes, and are not judged here.
 *
 * A name that the body also binds as a parameter, a function or a class is not
 * read as the context or as a handle, anywhere in the body
 * ({@link withoutShadowedNames}): the reading is blind to scope, and a missed
 * finding is the safe side. That is narrower than the sibling's reading, whose
 * header lists the case as a false finding it accepts.
 *
 * ## How the source is read
 *
 * By `validate-action-body-capabilities.ts`, asked through
 * {@link bodyApiCallSites}, so this rule and its siblings cannot disagree about
 * a receiver, and its accepted remainders (a template literal inside another, a
 * regular-expression literal that holds a quote) are this rule's too. Read,
 * never parsed or run: this rule gates the runtime `action`, `object` and
 * `hook` doors, where the source parsers may never load.
 *
 * Each kind of reported call, each form a hint gives instead and each legal neighbour
 * is run through the real sandbox and engine in `packages/runtime/src/sandbox/
 * body-unrunnable-reads.integration.test.ts`, and judged by this rule in the
 * same case.
 */

import { RPC_QUERY_ALIAS_SLOTS, type EngineAggregateOptions, type HookCountQuery, type HookQuery } from '@objectstack/spec/data';

import { SANDBOX_API_READ_METHODS, bodyApiCallSites, maskBodySource } from './validate-action-body-capabilities.js';
import {
  FILTER_KEYS,
  actionAndHookBodies,
  isNeverNullish,
  isWholeBracket,
  literalKeys,
  partsInside,
  readBody,
  type BodySite,
  type Span,
} from './validate-body-update-options.js';

export const BODY_UNRUNNABLE_READ = 'body-unrunnable-read';

export interface BodyUnrunnableReadFinding {
  severity: 'error';
  rule: string;
  /** Human-readable location, e.g. `action "decide_leave" › body`. */
  where: string;
  /** Config path, e.g. `actions[0].body.source`. */
  path: string;
  message: string;
  hint: string;
}

/**
 * Every key `find` and `findOne` take in a body. The type is the weld to the
 * spec: `Record` over the declared key union is exhaustive both ways, so an
 * option the spec gains or drops fails this file's own compile. The runtime
 * case named in the header holds each list against the one the engine refuses by.
 */
const DECLARED_FIND_OPTIONS: Readonly<Record<keyof HookQuery, true>> = {
  where: true,
  fields: true,
  orderBy: true,
  limit: true,
  offset: true,
  search: true,
  searchFields: true,
  expand: true,
  transaction: true,
  tenantId: true,
  tenantIds: true,
  timezone: true,
  bypassTenantAudit: true,
  preserveAudit: true,
  lockRows: true,
};
const DECLARED_COUNT_OPTIONS: Readonly<Record<keyof HookCountQuery, true>> = { where: true, search: true, searchFields: true };
const DECLARED_AGGREGATE_OPTIONS: Readonly<Record<keyof Omit<EngineAggregateOptions, 'context'>, true>> = {
  where: true,
  groupBy: true,
  aggregations: true,
  having: true,
  timezone: true,
  search: true,
  searchFields: true,
};

/** The spellings the engine folds into `where` and, on `find` and `findOne`, into `limit`. */
const aliasesOf = (canonical: string): readonly string[] =>
  RPC_QUERY_ALIAS_SLOTS.filter((slot) => slot.canonical === canonical).flatMap((slot) => slot.aliases);

/** The repository sets `context` over whatever a body wrote there, so it is never refused. */
const FIND_KEYS: ReadonlySet<string> = new Set([...Object.keys(DECLARED_FIND_OPTIONS), 'context', ...FILTER_KEYS, ...aliasesOf('limit')]);
const COUNT_KEYS: ReadonlySet<string> = new Set([...Object.keys(DECLARED_COUNT_OPTIONS), 'context', ...FILTER_KEYS]);
const AGGREGATE_KEYS: ReadonlySet<string> = new Set([...Object.keys(DECLARED_AGGREGATE_OPTIONS), 'context', ...FILTER_KEYS]);

/** The names the query of each read may carry. */
export const READ_OPTION_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  find: FIND_KEYS,
  findOne: FIND_KEYS,
  count: COUNT_KEYS,
  aggregate: AGGREGATE_KEYS,
};

/** The keys that make a `findOne` select a particular record. */
const SELECTS_A_RECORD: ReadonlySet<string> = new Set([...FILTER_KEYS, 'orderBy', 'search']);

const FIND_ONE_FORM = 'findOne({ where: { … } })';
const FIND_FORM = 'find({ where: { … } })';

/** What a body calls on `ctx.api` itself, each with the call that does its work. */
const ON_API: ReadonlyMap<string, string> = new Map([
  ...SANDBOX_API_READ_METHODS.map((leaf): [string, string] => [
    leaf,
    leaf === 'aggregate' ? "aggregate({ where: { … }, groupBy: ['FIELD'], aggregations: [{ function: 'count', alias: 'total' }] })" : `${leaf}({ where: { … } })`,
  ]),
  ['query', FIND_FORM],
  ['insert', 'insert({ … })'],
]);

/** The reads that are no method of `ctx.api.object(…)`, each with what to write. */
const NOT_ON_OBJECT: ReadonlyMap<string, string> = new Map([
  ['get', 'Write findOne({ where: { id } }). It answers the record, or null.'],
  ['findById', 'Write findOne({ where: { id } }). It answers the record, or null.'],
  ['list', `Write ${FIND_FORM}. It answers every record the filter matches.`],
  ['first', "Write findOne({ where: { … }, orderBy: [{ field: 'FIELD', order: 'asc' }] }). It answers the first record in that order, or null."],
]);

/** The names judged on each receiver. */
export const UNRUNNABLE_API_CALLS: readonly string[] = [...ON_API.keys()];
export const UNRUNNABLE_READ_METHODS: readonly string[] = [...NOT_ON_OBJECT.keys()];

/** The value each canonical key takes, for a hint that replaces its alias. */
const CANONICAL_FORMS: Readonly<Record<string, string>> = {
  fields: "fields: ['FIELD']",
  orderBy: "orderBy: [{ field: 'FIELD', order: 'asc' }]",
  offset: 'offset: 10',
  expand: 'expand: { FIELD: {} }',
  limit: 'limit: 10',
};

/** Keys that are words of a query, on this method or another: anything else in a query is taken for a field. */
const QUERY_WORDS: ReadonlySet<string> = new Set([
  ...FIND_KEYS,
  ...AGGREGATE_KEYS,
  ...RPC_QUERY_ALIAS_SLOTS.flatMap((slot) => [slot.canonical, ...slot.aliases]),
  'cursor',
  'distinct',
]);

/** How many keys a message spells before it stops. */
const MAX_LISTED = 4;
const listed = (names: readonly string[], separator = ', '): string =>
  names.slice(0, MAX_LISTED).join(separator) + (names.length > MAX_LISTED ? `${separator}…` : '');

/** A call that always throws: how a message spells it, why it throws, and what to write. */
interface RefusedRead {
  call: string;
  why: string;
  hint: string;
}

/** What to write for the keys `method` does not take. */
function hintForKeys(method: string, strays: readonly string[], keys: ReadonlyMap<string, Span | undefined>): string {
  const legal = READ_OPTION_KEYS[method];
  const steps: string[] = [];
  const fields = strays.filter((key) => !QUERY_WORDS.has(key));
  if (fields.length > 0) {
    // A shorthand key stays one; conditions already under `where` stay beside the new ones.
    const beside = [...FILTER_KEYS].some((key) => keys.has(key)) ? '…, ' : '';
    const conditions = listed(fields.map((key) => (keys.get(key) ? `${key}: …` : key)));
    steps.push(`A condition on a field goes inside \`where\`: write ${method}({ where: { ${beside}${conditions} } }).`);
  }
  const removed: string[] = [];
  for (const key of strays) {
    if (fields.includes(key)) continue;
    const canonical = RPC_QUERY_ALIAS_SLOTS.find((slot) => slot.aliases.includes(key))?.canonical;
    if (canonical && legal.has(canonical)) steps.push(`Write \`${CANONICAL_FORMS[canonical] ?? canonical}\` in place of \`${key}\`.`);
    else removed.push(key);
  }
  if (removed.length > 0) steps.push(`Remove ${listed(removed)}: ${method} takes no such option.`);
  if (removed.some((key) => AGGREGATE_KEYS.has(key) && !FIND_KEYS.has(key))) {
    steps.push('To group and total, call aggregate({ where: { … }, groupBy: [ … ], aggregations: [ … ] }).');
  }
  return steps.join(' ');
}

const NO_RECORD = 'findOne selects no particular record: `where` is absent or empty, and there is no `orderBy` or `search`';
const NO_RECORD_FORMS =
  "to say which record, or findOne({ orderBy: [{ field: 'created_at', order: 'desc' }] }) for the newest one. When any record will do, " +
  'write find({ limit: 1 }).';

/** Why the read `method` can never answer with the arguments behind the `(` at `open`, or `undefined` when it may. */
function refusedRead(source: string, masked: string, method: string, open: number): RefusedRead | undefined {
  const parts = partsInside(masked, open)?.parts;
  if (!parts) return undefined;
  const [span] = parts;
  const text = masked.slice(...span);
  const one = method === 'findOne';
  if (text === '') return one ? { call: 'findOne()', why: NO_RECORD, hint: `Write ${FIND_ONE_FORM} ${NO_RECORD_FORMS}` } : undefined;

  if (!text.startsWith('{')) {
    if (!isNeverNullish(masked, span)) return undefined;
    const isText = /^['"`]/.test(text);
    const isList = text.startsWith('[');
    const refused =
      one ||
      (isText && text.length > 2 && !(text.startsWith('`') && source.slice(...span).includes('${'))) ||
      (isList && (partsInside(masked, span[0])?.parts ?? []).some((item) => isNeverNullish(masked, item)));
    if (!refused) return undefined;
    return {
      call: `${method}(${isText ? "'…'" : isList ? '[…]' : '…'})`,
      why: `${method} takes a query object there, not ${isText ? 'a text' : isList ? 'a list' : 'a plain value'}`,
      hint: one ? 'Write findOne({ where: { id } }) to read one record by its id.' : `Write ${method}({ where: { … } }).`,
    };
  }
  if (!isWholeBracket(masked, span)) return undefined;

  const keys = literalKeys(source, masked, span[0]);
  if (!keys) return undefined;
  const names = [...keys.keys()];
  const call = names.length > 0 ? `${method}({ ${listed(names)} })` : `${method}({})`;
  const strays = names.filter((key) => !READ_OPTION_KEYS[method].has(key));
  const named = strays.filter((key) => {
    const value = keys.get(key);
    return value !== undefined && isNeverNullish(masked, value);
  });
  const selections = names.filter((key) => SELECTS_A_RECORD.has(key));
  const selectsNothing = one && selections.every((key) => FILTER_KEYS.has(key) && isEmptyObject(masked, keys.get(key)));
  if (named.length > 0 || (selectsNothing && strays.length > 0)) {
    // Each stray of a `findOne` that selects nothing is wrong whatever it holds; elsewhere a nullish one passes.
    const told = selectsNothing ? strays : named;
    return {
      call,
      why: `${method} does not recognise option${told.length > 1 ? 's' : ''} ${listed(told.map((key) => `'${key}'`))}`,
      hint: hintForKeys(method, told, keys),
    };
  }
  return selectsNothing ? { call, why: NO_RECORD, hint: `Write ${FIND_ONE_FORM} ${NO_RECORD_FORMS}` } : undefined;
}

/** Whether the value at `span` is written `{}`. */
function isEmptyObject(masked: string, span: Span | undefined): boolean {
  return span !== undefined && masked[span[0]] === '{' && isWholeBracket(masked, span) && masked.slice(span[0] + 1, span[1] - 1).trim() === '';
}

const DECLARES = /(?:^|[^\w$.])(?:const|let|var|using)$/;
const NAMES_A_FUNCTION = /(?:^|[^\w$.])(?:function\s*\*?|class)$/;
const OWNS_ITS_BLOCK = /(?:^|[^\w$.])(?:if|while|for|for\s+await|switch|with)$/;

/**
 * The masked body with every name that a parameter, a `catch`, a function or a
 * class also binds blanked where it stands for that name, so no call through it
 * is found; `undefined` when `ctx` itself is one of them, or is declared or
 * assigned: then nothing in the body is known to be the context. Offsets are
 * kept.
 */
function withoutShadowedNames(masked: string): string | undefined {
  const { around, closers } = readBody(masked);
  const before = (at: number): string => {
    let end = at;
    while (end > 0 && /\s/.test(masked[end - 1])) end--;
    return masked.slice(Math.max(0, end - 24), end);
  };
  const after = (at: number): string => {
    let start = at;
    while (start < masked.length && /\s/.test(masked[start])) start++;
    return masked.slice(start, start + 3);
  };
  const known = new Map<number, boolean>();
  /** Whether the bracket at `open` is a parameter list, or stands in one. */
  const inParameters = (open: number): boolean => {
    if (open < 0) return false;
    const answer = known.get(open);
    if (answer !== undefined) return answer;
    const next = masked[open] === '(' && closers[open] > 0 ? after(closers[open] + 1) : '';
    const own = next.startsWith('=>') || (next.startsWith('{') && !OWNS_ITS_BLOCK.test(before(open)));
    const result = own || inParameters(around[open]);
    known.set(open, result);
    return result;
  };
  const assigns = (text: string): boolean => /^=(?![=>])/.test(text);

  const places = new Map<string, number[]>();
  const shadowed = new Set<string>();
  for (const { 0: name, index } of masked.matchAll(/(?<![\w$])[A-Za-z_$][\w$]*/g)) {
    const previous = before(index);
    if (previous.endsWith('.') && !previous.endsWith('...')) continue; // a member
    const seen = places.get(name);
    if (seen) seen.push(index);
    else places.set(name, [index]);
    const next = after(index + name.length);
    const bound =
      next.startsWith('=>') || NAMES_A_FUNCTION.test(previous) || (!/^(?:[.([]|\?\.)/.test(next) && inParameters(around[index]));
    const open = around[index];
    const inPattern = open >= 0 && masked[open] !== '(' && closers[open] > 0 && assigns(after(closers[open] + 1));
    if (bound || (name === 'ctx' && (assigns(next) || DECLARES.test(previous) || inPattern))) shadowed.add(name);
  }
  if (shadowed.has('ctx')) return undefined;
  const out = masked.split('');
  for (const name of shadowed) for (const at of places.get(name) ?? []) out.fill(' ', at, at + name.length);
  return out.join('');
}

/** Every read of a body that always throws (see the header), in source order on each receiver. */
export function bodyReadsThatAlwaysThrow(source: string): RefusedRead[] {
  if (!/\bapi\b/.test(source)) return [];
  const masked = maskBodySource(source);
  if (/\.\s*(?:api|object)\s*=(?![=>])/.test(masked)) return []; // the body puts a handle of its own there
  const readable = withoutShadowedNames(masked);
  if (readable === undefined) return [];
  /** A body that puts a member of its own under one of these names (`repo.get = …`) may call it. */
  const notSet = (names: readonly string[]): string[] => names.filter((name) => !new RegExp(String.raw`\.\s*${name}\s*=(?![=>])`).test(masked));
  const { onObject, onApi } = bodyApiCallSites(
    readable,
    [...SANDBOX_API_READ_METHODS, ...notSet(UNRUNNABLE_READ_METHODS)],
    notSet(UNRUNNABLE_API_CALLS),
  );
  const calls = onApi.map(({ leaf }): RefusedRead => ({
    call: `ctx.api.${leaf}(…)`,
    why: `ctx.api.${leaf} is not a function`,
    hint: `Write ctx.api.object('NAME').${ON_API.get(leaf)}, with the object's name in place of NAME.`,
  }));
  for (const { leaf, open } of onObject) {
    const missing = NOT_ON_OBJECT.get(leaf);
    const refused = missing
      ? { call: `${leaf}(…)`, why: `ctx.api.object(…).${leaf} is not a function`, hint: missing }
      : refusedRead(source, masked, leaf, open);
    if (refused) calls.push({ ...refused, call: `ctx.api.object(…).${refused.call}` });
  }
  return calls;
}

function findingsFor({ source, kind, name, path }: BodySite): BodyUnrunnableReadFinding[] {
  const findings = new Map<string, BodyUnrunnableReadFinding>();
  for (const { call, why, hint } of bodyReadsThatAlwaysThrow(source)) {
    const message = `body calls ${call}, but ${why}, so the call throws every time the ${kind} reaches it.`;
    findings.set(message, { severity: 'error', rule: BODY_UNRUNNABLE_READ, where: `${kind} "${name}" › body`, path, message, hint });
  }
  return [...findings.values()];
}

/** Every L2 action body and every L2 hook body with a `ctx.api` read that always throws (see the header). */
export function validateBodyUnrunnableReads(stack: Record<string, unknown>): BodyUnrunnableReadFinding[] {
  return actionAndHookBodies(stack).flatMap(findingsFor);
}
