// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 D2, amended 2026-11-09 by #31743] Once a record has a child row
 * that follows its currency, a change of the record's code field is refused.
 *
 * ## The rule, as the amendment states it
 *
 * "Once a record has at least one child row whose amount's `currencyField`
 * follows it through `master_detail`, an update that changes the record's code
 * field, to another code or to blank, is refused." The child stores no code of
 * its own: its amounts were converted at write (D5) from the code the parent
 * held then, so a parent code that moved would leave every stored home amount
 * converted from a code the parent no longer holds. The amendment picked this
 * lock over rewriting the children in cascade.
 *
 * - **Who follows.** A child object with a `record`-mode amount whose
 *   `currencyField` is `MASTER_DETAIL.CODE`, where `MASTER_DETAIL` is a
 *   `master_detail` field naming this object, and `CODE` the field written.
 *   Read off the registered objects ({@link currencyFollowersOf}), indexed once
 *   per registry revision.
 * - **What is a change.** A non-blank stored code that the write makes blank or
 *   different. "Writing the same code again is not a change. Neither is setting
 *   a code on a record whose code is blank": a child amount beside a blank
 *   parent code is refused at its own write (D8 rule 4), so no child was
 *   converted from a code the parent never had.
 * - **Which rows follow.** Any row of a following child object that names the
 *   record in its `master_detail`, whatever its amount holds. "A child row in
 *   the recycle bin still follows its parent" (ADR-0148): an entry whose
 *   snapshot holds such a row counts until it is restored or purged. "Follows"
 *   is read at each write and never recorded, so the lock lifts once the last
 *   following row is gone.
 *
 * ## The answer
 *
 * `VALIDATION_FAILED` / 400, the record-write envelope, before anything is
 * written, with one `invalid_value` finding on each code field the write would
 * change. The message names the child object or objects whose rows follow the
 * code, and says the code can change once no child row follows it.
 *
 * ## Where it stands
 *
 * On the engine's update path, by id and by predicate, after the final payload
 * is settled (every hook and strip has run), so REST, import, flows and bulk
 * updates all meet it. The reads run under the write's elevated,
 * organization-kept authority: a writer who cannot read the children is still
 * refused, and never by another organization's rows. Free for an object no
 * child follows, and for a payload that touches no followed code field.
 *
 * ## The same lock for a record whose exchange rate another took over
 *
 * An amount declaring `homeAmount.rateFrom: 'LOOKUP.AMOUNT'` stores the rate of
 * the record its lookup names, so the two cancel. That record's rate must then
 * not move under it: a rate that did would leave the two apart with no sign of
 * it. While a row names the record in such a lookup (one in the recycle bin
 * included, as above), an update of the record is refused when it changes
 *
 * - the document date of the named amount;
 * - its currency: the code field, or the `master_detail` whose code it follows;
 * - the record it takes its own rate from, filling that lookup included;
 * - its rate, by any write that converts the amount again. An update that
 *   carries the amount, one of the fields above at its stored value, or (a
 *   system write) the home or the rate field converts it at the rate the table
 *   holds now, so it is refused where that is not the stored one.
 *
 * The explicit recompute is not held to the last one, and says so itself: its
 * write names the record it recomputes ({@link recomputeWriteContext}), because
 * it brings the following rows along. A `validate()` preview hands no converted
 * rate, so it does not name the last case; the write does.
 */

import { RECYCLE_BIN_OBJECT, homeAmountRateFromOf } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { isRecordCurrencyBlank, recordCurrencyFieldOf, recordCurrencyInputOf, recordCurrencyPathOf } from './validation/record-currency-code.js';
import { ValidationError } from './validation/record-validator.js';
import { parseSnapshot } from './recycle-bin/restore.js';
import { documentDateOf, planHomeAmounts, toScaledDecimal, type HomeAmountPlanEntry } from './home-amount-projection.js';

/** A child object whose record-mode amounts follow a parent's code field through a `master_detail`. */
export interface CurrencyFollower {
  /** The child object. */
  readonly childObject: string;
  /** Its `master_detail` field naming the parent. */
  readonly via: string;
  /** The parent's code field the child's amounts follow. */
  readonly codeField: string;
  /** The child's amounts that follow it, in declaration order. */
  readonly amountFields: readonly string[];
}

interface RegistryLike {
  getAllObjects(): unknown[];
  getObject(name: string): unknown;
  readonly objectRevision?: number;
}

/** Amounts of one object that take over the rate an amount of another record stored (`homeAmount.rateFrom`). */
export interface RateFollower {
  /** The object whose rows name the record. */
  readonly childObject: string;
  /** Its lookup naming the record. */
  readonly via: string;
  /** The amount of the named record whose stored rate is taken over. */
  readonly sourceAmount: string;
  /** The amounts that take it over, in declaration order. */
  readonly amountFields: readonly string[];
}

interface FollowerIndex {
  readonly revision: number | undefined;
  readonly byParent: ReadonlyMap<string, readonly CurrencyFollower[]>;
  readonly byRateSource: ReadonlyMap<string, readonly RateFollower[]>;
}

const INDEXES = new WeakMap<object, FollowerIndex>();

function fieldsOf(obj: unknown): Record<string, unknown> | undefined {
  const fields = (obj as { fields?: unknown } | null | undefined)?.fields;
  return fields !== null && typeof fields === 'object' && !Array.isArray(fields) ? (fields as Record<string, unknown>) : undefined;
}

function buildFollowerIndex(registry: RegistryLike): Map<string, CurrencyFollower[]> {
  const byParent = new Map<string, CurrencyFollower[]>();
  for (const child of registry.getAllObjects()) {
    const childObject = (child as { name?: unknown } | null)?.name;
    const fields = fieldsOf(child);
    if (typeof childObject !== 'string' || !fields) continue;
    const grouped = new Map<string, { parent: string; via: string; codeField: string; amountFields: string[] }>();
    for (const [amountField, def] of Object.entries(fields)) {
      const pointer = recordCurrencyFieldOf(def);
      const path = pointer === undefined ? undefined : recordCurrencyPathOf(pointer, fields);
      if (!path || path.master === undefined) continue;
      const key = `${path.via}\u0000${path.code}`;
      let entry = grouped.get(key);
      if (!entry) {
        entry = { parent: path.master, via: path.via, codeField: path.code, amountFields: [] };
        grouped.set(key, entry);
      }
      entry.amountFields.push(amountField);
    }
    for (const { parent, ...follower } of grouped.values()) {
      const list = byParent.get(parent) ?? [];
      list.push({ childObject, ...follower });
      byParent.set(parent, list);
    }
  }
  return byParent;
}

/**
 * Every child that follows a code field of `parent`, read off the registered
 * objects. Indexed once per registry `objectRevision` (the counter every
 * metadata mutation moves); a registry that keeps none is read afresh.
 */
export function currencyFollowersOf(registry: RegistryLike, parent: string): readonly CurrencyFollower[] {
  return followerIndexOf(registry).byParent.get(parent) ?? [];
}

/** Every amount that takes over the rate of an amount of `source`, indexed beside {@link currencyFollowersOf}. */
export function rateFollowersOf(registry: RegistryLike, source: string): readonly RateFollower[] {
  return followerIndexOf(registry).byRateSource.get(source) ?? [];
}

/** {@link rateFollowersOf} over any list of served objects. */
export function rateFollowersIn(objects: readonly unknown[], source: string): readonly RateFollower[] {
  return buildRateFollowerIndex(objects).get(source) ?? [];
}

function buildRateFollowerIndex(objects: readonly unknown[]): Map<string, RateFollower[]> {
  const bySource = new Map<string, RateFollower[]>();
  for (const child of objects) {
    const childObject = (child as { name?: unknown } | null)?.name;
    const fields = fieldsOf(child);
    if (typeof childObject !== 'string' || !fields) continue;
    for (const [amountField, def] of Object.entries(fields)) {
      const pointer = homeAmountRateFromOf(def);
      const { type, reference } = (pointer ? fields[pointer.via] ?? {} : {}) as { type?: unknown; reference?: unknown };
      if (!pointer || type !== 'lookup' || typeof reference !== 'string') continue;
      const list = bySource.get(reference) ?? [];
      bySource.set(reference, list);
      const same = list.find((f) => f.childObject === childObject && f.via === pointer.via && f.sourceAmount === pointer.amount);
      if (same) (same.amountFields as string[]).push(amountField);
      else list.push({ childObject, via: pointer.via, sourceAmount: pointer.amount, amountFields: [amountField] });
    }
  }
  return bySource;
}

function followerIndexOf(registry: RegistryLike): FollowerIndex {
  const revision = typeof registry.objectRevision === 'number' ? registry.objectRevision : undefined;
  let index = revision === undefined ? undefined : INDEXES.get(registry);
  if (!index || index.revision !== revision) {
    index = { revision, byParent: buildFollowerIndex(registry), byRateSource: buildRateFollowerIndex(registry.getAllObjects()) };
    if (revision !== undefined) INDEXES.set(registry, index);
  }
  return index;
}

/**
 * The objects whose recycle-bin entries can hold a row of `child`: the child
 * itself, deleted on its own, and every object a cascade reaches it from (the
 * targets of its relation fields, transitively). A superset is harmless: it is
 * only the filter of one read.
 */
function binRootsOf(registry: RegistryLike, child: string): string[] {
  const seen = new Set<string>([child]);
  const queue = [child];
  while (queue.length > 0) {
    const next = queue.shift()!;
    for (const def of Object.values(fieldsOf(registry.getObject(next)) ?? {})) {
      const { type, reference } = (def ?? {}) as { type?: unknown; reference?: unknown };
      if ((type !== 'master_detail' && type !== 'lookup') || typeof reference !== 'string' || seen.has(reference)) continue;
      seen.add(reference);
      queue.push(reference);
    }
  }
  return [...seen];
}

/** The reads the lock makes, supplied by the engine under the write's elevated, organization-kept authority. */
export interface ParentCurrencyLockReads {
  /** Up to `limit` rows of `object` matching `where`, each with `fields`. */
  findRows(object: string, where: Record<string, unknown>, fields: readonly string[], limit: number): Promise<Array<Record<string, unknown>>>;
  /** The recycle-bin entries whose `object_name` is one of `roots` (an empty list when the bin is not registered). */
  binEntries(roots: readonly string[]): Promise<Array<Record<string, unknown>>>;
  /** The record the explicit recompute is writing, when this is its write. */
  readonly recomputed?: RecomputedRecord;
}

/** One record the explicit recompute writes. */
interface RecomputedRecord {
  readonly object: string;
  readonly id: string;
}

/** Module-private, so only {@link recomputeWriteContext} can set it: no request and no app code spells it. */
const RECOMPUTED = Symbol('home-amount-recompute');

/**
 * The context of the explicit recompute's write of one record. It names the
 * record, so a write a hook makes under a context derived from it is still held.
 */
export function recomputeWriteContext<T extends object>(context: T, object: string, id: unknown): T {
  return { ...context, [RECOMPUTED]: { object, id: String(id) } satisfies RecomputedRecord };
}

/** What {@link parentCurrencyLockReads} reads through: the engine, or a host facet of it. */
export interface ParentCurrencyLockHost {
  readonly _registry: { getObject(name: string): unknown };
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
  getDriver(object: string): { find(object: string, ast: unknown, options?: unknown): Promise<unknown> };
  buildDriverOptions(object: string, context?: ExecutionContext): unknown;
}

/**
 * The reads the lock makes: the following child rows through the engine's
 * read, and the recycle-bin entries raw through the bin's driver, as the bin's
 * own listing door reads them, both under `elevated`: the write's elevated,
 * organization-kept context (`ObjectQL.referenceCheckContext`), so a writer
 * who cannot read a child is still refused, and never by another
 * organization's row.
 */
export function parentCurrencyLockReads(host: ParentCurrencyLockHost, elevated: ExecutionContext): ParentCurrencyLockReads {
  return {
    recomputed: (elevated as { [RECOMPUTED]?: RecomputedRecord })[RECOMPUTED],
    findRows: async (object, where, fields, limit) => {
      const rows = await host.find(object, { where, fields: [...fields], limit, context: elevated });
      return (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>;
    },
    binEntries: async (roots) => {
      if (!host._registry.getObject(RECYCLE_BIN_OBJECT)) return [];
      const rows = await host.getDriver(RECYCLE_BIN_OBJECT).find(
        RECYCLE_BIN_OBJECT,
        { object: RECYCLE_BIN_OBJECT, where: { object_name: { $in: [...roots] } } },
        host.buildDriverOptions(RECYCLE_BIN_OBJECT, elevated),
      );
      return (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>;
    },
  };
}

/** The comparable spelling of a stored code: trimmed text, blank as `undefined`. */
function codeOf(value: unknown): unknown {
  if (isRecordCurrencyBlank(value)) return undefined;
  return typeof value === 'string' ? value.trim() : value;
}

/**
 * Does the payload carry a code field of `object` a child follows, or an input
 * of a rate another record takes over? The update path asks it before reading
 * any row.
 */
export function touchesFollowedCurrencyCode(
  registry: RegistryLike,
  object: string,
  payload: Record<string, unknown> | null | undefined,
): boolean {
  if (!payload) return false;
  const carries = (key: string) => Object.prototype.hasOwnProperty.call(payload, key);
  return currencyFollowersOf(registry, object).some((f) => carries(f.codeField))
    || followedAmountsOf(registry, object).some(({ entry }) => rateInputsOf(entry).some(carries));
}

/** The amounts of `object` whose stored rate other rows take over, each with those that do. */
function followedAmountsOf(registry: RegistryLike, object: string): Array<{ entry: HomeAmountPlanEntry; followers: RateFollower[] }> {
  const followers = rateFollowersOf(registry, object);
  if (followers.length === 0) return [];
  return planHomeAmounts(registry.getObject(object)).flatMap((entry) => {
    const of = followers.filter((f) => f.sourceAmount === entry.amountField);
    return of.length > 0 && entry.fault === undefined ? [{ entry, followers: of }] : [];
  });
}

/**
 * The payload keys that can move the rate `entry` stores, in the order a
 * refusal names them. The home field stands for a write of the rate field too:
 * the projection has put both in the payload by the time the lock reads it.
 */
function rateInputsOf(entry: HomeAmountPlanEntry): string[] {
  return [entry.amountField, entry.rateDateField, recordCurrencyInputOf(entry), ...(entry.rateFrom ? [entry.rateFrom.via] : []), entry.homeField];
}

/** The field through which a payload moves a stored rate; `converts` when its value may be the stored one, and the rate is not. */
interface MovedRate {
  readonly field: string;
  readonly converts: boolean;
}

/** How the payload moves the rate `entry` stores on `row`, or `undefined`. */
function movedRateInput(
  entry: HomeAmountPlanEntry,
  payload: Record<string, unknown>,
  row: Record<string, unknown>,
  recomputed: boolean,
): MovedRate | undefined {
  const carries = (key: string) => Object.prototype.hasOwnProperty.call(payload, key);
  const moved = (key: string, read: (value: unknown) => unknown = codeOf) => carries(key) && !Object.is(read(row[key]), read(payload[key]));
  const dateOf = (value: unknown) => (isRecordCurrencyBlank(value) ? undefined
    : entry.rateDateIsInstant ? new Date(value as string).getTime() : documentDateOf(value, undefined) ?? value);
  if (dateOf(row[entry.rateDateField]) !== undefined && moved(entry.rateDateField, dateOf)) return { field: entry.rateDateField, converts: false };
  const code = recordCurrencyInputOf(entry);
  if (codeOf(row[code]) !== undefined && moved(code)) return { field: code, converts: false };
  if (entry.rateFrom && moved(entry.rateFrom.via)) return { field: entry.rateFrom.via, converts: false };
  const rateOf = (value: unknown) => {
    const rate = toScaledDecimal(value);
    return rate && Number(rate.digits) / 10 ** rate.scale;
  };
  // The payload is final here: the rate in it is the one this write converted at.
  if (recomputed || rateOf(row[entry.rateField]) === undefined || !moved(entry.rateField, rateOf)) return undefined;
  const field = rateInputsOf(entry).find(carries);
  return field === undefined ? undefined : { field, converts: rateOf(payload[entry.rateField]) !== undefined };
}

/** {@link assertFollowedCurrencyCodesUnchanged}, for a record whose exchange rate other rows took over. */
async function assertTakenRatesUnchanged(
  registry: RegistryLike,
  reads: ParentCurrencyLockReads,
  object: string,
  payload: Record<string, unknown>,
  priorRows: ReadonlyArray<Record<string, unknown> | null | undefined>,
): Promise<void> {
  for (const { entry, followers } of followedAmountsOf(registry, object)) {
    const moved = new Map<string, MovedRate>();
    for (const row of priorRows) {
      if (!row || isRecordCurrencyBlank(row.id)) continue;
      const id = String(row.id);
      const input = movedRateInput(entry, payload, row, reads.recomputed?.object === object && reads.recomputed.id === id);
      if (input !== undefined) moved.set(id, input);
    }
    for (const follower of followers) {
      const hit = await followingRowOf(registry, reads, follower, moved);
      if (!hit) continue;
      const { field, converts } = moved.get(hit.parentId)!;
      throw new ValidationError([{
        field,
        code: 'invalid_value',
        message: `'${field}' on '${object}' (record ${hit.parentId}) cannot ${converts ? 'be written' : 'change'}: a '${follower.childObject}' record names this one in `
          + `'${follower.via}'${hit.binned ? ' (it is in the recycle bin)' : ''} and took over the exchange rate of '${entry.amountField}', `
          + (converts
            ? `and this update converts '${entry.amountField}' at the rate in force now, which is another one. The update was not written. `
              + `Recompute the home amounts of '${object}'${follower.childObject === object ? '' : `, then those of '${follower.childObject}',`} `
              + 'first (os migrate recompute-home-amounts), so that both move, then write again'
            : 'so the two would no longer cancel. The update was not written. Reverse this record with a new one instead, or clear '
              + `'${follower.via}' there first`),
      }]);
    }
  }
}

/** The first row of `follower` naming one of `ids`, a live one or one in the recycle bin. */
async function followingRowOf(
  registry: RegistryLike,
  reads: ParentCurrencyLockReads,
  { childObject, via }: { readonly childObject: string; readonly via: string },
  ids: { readonly size: number; has(id: string): boolean; keys(): Iterable<string> } | undefined,
): Promise<{ parentId: string; binned: boolean } | undefined> {
  if (!ids || ids.size === 0) return undefined;
  const live = await reads.findRows(childObject, { [via]: { $in: [...ids.keys()] } }, ['id', via], 1);
  const hit = live.find((row) => row?.[via] != null && ids.has(String(row[via])));
  if (hit) return { parentId: String(hit[via]), binned: false };
  for (const entry of await reads.binEntries(binRootsOf(registry, childObject))) {
    const binned = parseSnapshot(entry?.snapshot)?.rows.find(
      (r) => r.object === childObject && r.values[via] != null && ids.has(String(r.values[via])),
    );
    if (binned) return { parentId: String(binned.values[via]), binned: true };
  }
  return undefined;
}

interface Following {
  readonly follower: CurrencyFollower;
  readonly parentId: string;
  readonly binned: boolean;
}

/**
 * Refuse an update that changes the code field of a record a child row
 * follows — see the module header.
 *
 * @param priorRows the stored rows the update writes (one for a by-id update,
 *                  the matched rows for a predicate update)
 * @param payload   the FINAL payload, laid over each of them
 * @throws ValidationError `VALIDATION_FAILED` with one `invalid_value` finding per locked code field
 */
export async function assertFollowedCurrencyCodesUnchanged(
  registry: RegistryLike,
  reads: ParentCurrencyLockReads,
  object: string,
  payload: Record<string, unknown> | null | undefined,
  priorRows: ReadonlyArray<Record<string, unknown> | null | undefined>,
): Promise<void> {
  if (!payload) return;
  await assertTakenRatesUnchanged(registry, reads, object, payload, priorRows);
  const followers = currencyFollowersOf(registry, object).filter((f) => Object.prototype.hasOwnProperty.call(payload, f.codeField));
  if (followers.length === 0) return;

  // The records whose code each followed field would change, with the code each holds now.
  const changed = new Map<string, Map<string, unknown>>();
  for (const codeField of new Set(followers.map((f) => f.codeField))) {
    const next = codeOf(payload[codeField]);
    for (const row of priorRows) {
      if (!row || row.id === undefined || row.id === null || row.id === '') continue;
      const held = codeOf(row[codeField]);
      if (held === undefined || Object.is(held, next)) continue;
      let ids = changed.get(codeField);
      if (!ids) {
        ids = new Map();
        changed.set(codeField, ids);
      }
      ids.set(String(row.id), held);
    }
  }
  if (changed.size === 0) return;

  const following: Following[] = [];
  for (const follower of followers) {
    const hit = await followingRowOf(registry, reads, follower, changed.get(follower.codeField));
    if (hit) following.push({ follower, ...hit });
  }
  if (following.length === 0) return;

  const findings = [...new Set(following.map((f) => f.follower.codeField))].map((codeField) => {
    const here = following.filter((f) => f.follower.codeField === codeField);
    const [first] = here;
    const held = changed.get(codeField)?.get(first.parentId);
    const next = codeOf(payload[codeField]);
    const children = [...new Set(here.map((f) => f.follower.childObject))];
    const childList = children.map((c) => `'${c}'`).join(', ');
    const named = here.map((f) => `'${f.follower.childObject}.${f.follower.amountFields.join(`', '${f.follower.childObject}.`)}' through '${f.follower.via}'`).join('; ');
    return {
      field: codeField,
      code: 'invalid_value' as const,
      message: `'${codeField}' on '${object}' (record ${first.parentId}) cannot change from '${String(held)}' to `
        + (next === undefined ? 'blank' : `'${String(next)}'`)
        + `: rows of ${childList} follow this record's currency (${named})`
        + (here.some((f) => f.binned) ? ', a deleted row in the recycle bin included' : '')
        + `, and their stored home amounts were converted from '${String(held)}'. The update was not written. `
        + `The code can change once no child row follows it: delete those rows (and purge them from the recycle `
        + `bin) or move them to another '${object}' record, then change the code. Writing the same code again is `
        + 'not a change.',
    };
  });
  throw new ValidationError(findings);
}
