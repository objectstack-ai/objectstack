// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An L2 action or hook body whose `ctx.api.object(…).delete(…)` can never
 * delete, because its first argument is not an options bag that names a record:
 * `delete(id)`, `delete(id, { … })`, `delete({ id })`
 * (`body-delete-options-invalid`).
 *
 * `delete` takes one argument, its options, and a record is named inside
 * `where`: `delete({ where: { id } })`. The id-first order many other data APIs
 * use throws on every run and deletes nothing: a string is spread into keys the
 * engine does not know, a number into none, and the engine refuses both. Until
 * this rule every authoring door accepted such a body, the draft door's
 * `publishable: true` included. The sibling of `body-update-fields-as-options`
 * (`validate-body-update-options.ts`), whose reading of a body it shares.
 *
 * ## Severity: a call is reported when it can never delete
 *
 * `error`, because a reported call fails on every run. What `delete` is given
 * decides it, and an argument after the first is dropped, so only the first is
 * read. It is reported when it is
 *
 *   1. a record id, or absent;
 *   2. an array literal: its items become the keys `0`, `1`, …;
 *   3. an object literal with neither `where` nor `multi`: with no row named and
 *      no bulk intent the engine refuses it, whatever else it carries;
 *   4. an object literal with a key that is not an option and whose value is
 *      never nullish: the engine names the key. Beside a condition it lets a
 *      nullish one pass, so `delete({ where: { id }, note })` is not reported;
 *   5. an object literal with no `multi` whose `where` is an object literal with
 *      no `id` key: one row is addressed by `where.id` alone.
 *
 * `delete({ id, multi: true })` is not reported, although the engine refuses it
 * as well: an `id` with a value as a key it does not know, a nullish one as an
 * empty condition (`INVALID_FILTER`), and no row is deleted either way. Beside
 * `multi`, shape 4 reads the value of the key alone, and this one may be nullish.
 *
 * A record id is read as that rule reads it: a literal, a bare name spelled like
 * an id that the body binds to nothing else, or a path whose last name is spelled
 * like one. A name or a path can hold a whole options bag instead, and
 * `delete(filters.byId)` then works on every run, so here a path is checked as
 * well: when the body puts anything but an id in a member of that name, the path
 * is not one ({@link BodyReading.checksMembers}). A member named `id` or `_id` is
 * not checked: a filter's `{ id: { $in: ids } }` would clear `delete(row.id)` in
 * the same body, a call that never deletes.
 *
 * Accepted remainders, each a bag held where the reading does not look and
 * reported although it deletes: a path that ends in `id` or `_id`
 * (`const o = { id: { where: { id } } }; delete(o.id)`); a path into something
 * the body did not build (`ctx.input.byId`), or into a member set in another
 * spelling (a quoted or a computed key, a class field, `(o.byId) = …`); the three
 * bindings of a bare name the sibling's header names; and a literal with a
 * `toJSON` of its own. Another name for the member, or the options written in the
 * call, clears each path.
 *
 * ## What is not judged
 *
 * An argument that is neither a literal nor spelled like an id, a loop variable
 * and a parameter included (`for (const id of ids) … delete(id)`); a literal
 * with a spread, a computed key, a method or an accessor; a `where` that is no
 * object literal, or that has more keys beside `id`; and `permanent`, which the
 * sandbox refuses in its own words. A method the sandbox does not run at all
 * (`deleteById`, `deleteMany`) is another question than the argument of this one.
 *
 * Every shape reported here and every shape left alone is run through the real
 * sandbox and engine in `packages/runtime/src/sandbox/
 * body-delete-options-invalid.integration.test.ts`, and judged by this rule in
 * the same case.
 */

import type { EngineDeleteOptions, HookDriverPassthroughOptions } from '@objectstack/spec/data';
import type { DeletePreconditionOptions } from '@objectstack/spec/contracts';

import { maskBodySource } from './validate-action-body-capabilities.js';
import {
  FILTER_KEYS,
  actionAndHookBodies,
  isApiWrite,
  isNeverNullish,
  isRecordId,
  isWholeBracket,
  literalKeys,
  partsInside,
  readBody,
  type BodyReading,
  type BodySite,
  type Span,
} from './validate-body-update-options.js';

export const BODY_DELETE_OPTIONS_INVALID = 'body-delete-options-invalid';

export interface BodyDeleteOptionsFinding {
  severity: 'error';
  rule: string;
  /** Human-readable location, e.g. `action "drop_leave" › body`. */
  where: string;
  /** Config path, e.g. `actions[0].body.source`. */
  path: string;
  message: string;
  hint: string;
}

/**
 * Every key the declared options of `delete` have, welded to the spec by the
 * type as the sibling's list for `update` is. The runtime case named in the
 * header holds it against the set the engine refuses by.
 */
const DECLARED_DELETE_OPTIONS: Readonly<
  Record<keyof (EngineDeleteOptions & DeletePreconditionOptions & HookDriverPassthroughOptions), true>
> = {
  context: true,
  where: true,
  multi: true,
  permanent: true,
  expect: true,
  transaction: true,
  tenantId: true,
  tenantIds: true,
  timezone: true,
  bypassTenantAudit: true,
  preserveAudit: true,
};

/** The names the argument of `delete` may carry. `onRecycleBinEntry` is the engine's own, declared in `@objectstack/objectql`. */
const DELETE_OPTION_KEYS: ReadonlySet<string> = new Set([...Object.keys(DECLARED_DELETE_OPTIONS), ...FILTER_KEYS, 'onRecycleBinEntry']);

/** How many keys a message spells before it stops. */
const MAX_LISTED = 4;

const listed = (names: readonly string[]): string => names.slice(0, MAX_LISTED).join(', ') + (names.length > MAX_LISTED ? ', …' : '');

/** A call that can never delete: how a message spells it, and why the engine refuses it. */
interface RefusedDelete {
  call: string;
  why: string;
}

/** Why `delete` can never delete when its first argument stands at `span`, or `undefined` when it may. */
function refusedDelete(source: string, body: BodyReading, span: Span): RefusedDelete | undefined {
  const { masked } = body;
  const text = masked.slice(...span);
  const namesNoRecord = 'it names no record: it has neither `where` nor `multi`';
  if (text === '') return { call: 'delete()', why: namesNoRecord };
  if (isRecordId(body, text)) return { call: 'delete(id)', why: 'delete takes its options there, not a record id' };
  if (!isWholeBracket(masked, span)) return undefined;
  if (text.startsWith('[')) return { call: 'delete([…])', why: 'delete takes its options there, not a list' };

  const keys = literalKeys(source, masked, span[0]);
  if (!keys) return undefined;
  const names = [...keys.keys()];
  const call = names.length > 0 ? `delete({ ${listed(names)} })` : 'delete({})';
  const strays = names.filter((key) => !DELETE_OPTION_KEYS.has(key));
  const filters = names.filter((key) => FILTER_KEYS.has(key));
  const namesRows = filters.length > 0 || keys.has('multi');
  const namedByEngine = strays.some((key) => {
    const value = keys.get(key);
    return value !== undefined && isNeverNullish(masked, value);
  });
  if (strays.length > 0 && (namedByEngine || !namesRows)) {
    return { call, why: strays.length > 1 ? `${listed(strays)} are not options of delete` : `'${strays[0]}' is not an option of delete` };
  }
  if (!namesRows) return { call, why: namesNoRecord };

  const filter = filters.length === 1 ? keys.get(filters[0]) : undefined;
  if (!filter || keys.has('multi') || masked[filter[0]] !== '{' || !isWholeBracket(masked, filter)) return undefined;
  const conditions = literalKeys(source, masked, filter[0]);
  if (!conditions || conditions.has('id')) return undefined;
  return { call, why: `\`${filters[0]}\` names no \`id\`, and a delete by any other filter needs \`multi: true\`` };
}

/** Every `ctx.api` `delete` call of a body that can never delete (see the header), in source order. */
export function bodyDeletesThatNeverDelete(source: string): RefusedDelete[] {
  if (!/\bdelete\b/.test(source) || !/\bapi\b/.test(source)) return [];
  const masked = maskBodySource(source);
  const calls: RefusedDelete[] = [];
  let body: BodyReading | undefined;
  for (const m of masked.matchAll(/\.\s*delete\s*\(/g)) {
    const options = partsInside(masked, m.index + m[0].length - 1)?.parts[0];
    if (!options) continue;
    const refused = refusedDelete(source, (body ??= readBody(masked, true)), options);
    if (refused && isApiWrite(masked, masked.indexOf('delete', m.index), 'delete')) calls.push(refused);
  }
  return calls;
}

function findingsFor({ source, kind, name, path }: BodySite): BodyDeleteOptionsFinding[] {
  const messages = new Map<string, BodyDeleteOptionsFinding>();
  for (const { call, why } of bodyDeletesThatNeverDelete(source)) {
    const message =
      `body calls ctx.api.object(…).${call}, but ${why}, so the engine refuses the call every time the ${kind} reaches it, ` +
      'and nothing is deleted.';
    messages.set(message, {
      severity: 'error',
      rule: BODY_DELETE_OPTIONS_INVALID,
      where: `${kind} "${name}" › body`,
      path,
      message,
      hint:
        'Write delete({ where: { id } }) for one record, or delete({ where: { id: { $in: ids } }, multi: true }) for a list of ids. ' +
        'Any other filter goes under `where` too, with multi: true, and deletes every record it matches.',
    });
  }
  return [...messages.values()];
}

/** Every L2 action body and every L2 hook body with a `ctx.api` `delete` that can never delete (see the header). */
export function validateBodyDeleteOptions(stack: Record<string, unknown>): BodyDeleteOptionsFinding[] {
  return actionAndHookBodies(stack).flatMap(findingsFor);
}
