// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46967] What an update's `readonlyWhen` locks take out of its rows, for the
 * preview (`validate()`): the by-id update takes a locked value out before it
 * computes, converts, checks references and judges, so a preview that keeps it
 * refuses, or warns about, a row the update stores.
 *
 * The verdict is the update's own ({@link stripReadonlyWhenFields}), over what
 * that update hands it: the payload as the before-hook phase leaves it
 * (`computed`: a lock may read a computed field) and before the static
 * `readonly` strip, the stored row, and the master-detail header the row lands
 * on and the one it leaves ({@link settleMasterDetailLanding}).
 *
 * ⛔ A lock that reads a stored value the caller is not served is left
 * unjudged: its field stays in the row as sent, and nothing is said of it. An
 * empty value in its place would be a guess, and its verdict would be wrong.
 * The rule goes by the columns the predicate names ({@link readsOf}), on:
 *  - the stored row, as `record` or `previous`, also where the patch sends the
 *    column, because a lock is judged on the row before the write too;
 *  - a computed field that reads such a column;
 *  - the header the row lands on or leaves, and the link to it. A link the
 *    patch names over a hidden one leaves a header that the update cannot
 *    resolve for this caller either, and there the lock holds, as it does in
 *    the update. If the link does not land, the header is the hidden one;
 *  - another field whose own lock is unjudged, because it may not be stored.
 * A predicate whose reads cannot be listed counts as reading all of it.
 *
 * A predicate that cannot be evaluated refuses the update, and is this row's
 * refusal too. Where an app hook may still fill a value (`mayDiffer`), every
 * lock of the row is unjudged instead.
 */

import { analyzeRelationshipTraversals, parseCelToAst } from '@objectstack/formula';
import { settleMasterDetailLanding } from './engine-master-detail-related.js';
import { masterIdOf, staticReadonlyStoredView } from './engine-top-level.js';
import { leftHeaderOf } from './master-detail-left-header.js';
import { resolveMasterDetailRelation } from './master-detail.js';
import { normalizeMultiValueFields, ValidationError } from './validation/record-validator.js';
import {
  hasParentScopedReadonlyWhenInPayload, hasReadonlyWhenInPayload, readonlyWhenFkJudgementReadsParent, stripReadonlyWhenFields,
} from './validation/rule-validator.js';

type Row = Record<string, unknown>;

/** One row of the preview an update would store. */
export interface PreviewedUpdateRow {
  /** The row as the caller sent it, after the computed-field door and before any strip. */
  readonly sent: Row;
  /** Its stored row, the columns the caller is served as stored alone. */
  readonly stored: Row;
  /** The columns of the stored row left out of `stored`. */
  readonly withheld: readonly string[];
  /** The tenant wall's flag for this row, as the static strip reads it. */
  readonly wallJudgesOrganization: boolean;
}

/** What the locks do to one row: the keys they take, or why they take none. */
export interface PreviewedLocks {
  readonly taken: readonly string[];
  /** The fields sent whose locks could not be judged on what the caller is served. */
  readonly unjudged?: readonly string[];
  /** The update's own refusal: a lock's predicate cannot be evaluated. */
  readonly refusal?: ValidationError;
}

const NOTHING_TAKEN: PreviewedLocks = { taken: [] };

/** A header as the preview may read it, and the columns of it the caller is served as stored. */
export interface PreviewedHeader {
  readonly row: Row | null;
  readonly served: ReadonlySet<string> | null;
}

/** The names a lock's predicate reads off its own row and off the header. `null`: it reads some it does not name. */
interface LockReads {
  readonly own: ReadonlySet<string> | null;
  readonly parent: ReadonlySet<string> | null;
}

/** The names `source` reads on `roots`, or `null` when one of them is read other than by a name. */
function namesReadOn(source: string, ast: unknown, roots: readonly string[]): ReadonlySet<string> | null {
  const isRoot = (node: any): boolean => node?.op === 'id' && roots.includes(node.args);
  const listed = (node: any): boolean => {
    if (Array.isArray(node)) return node.every(listed);
    if (!node || typeof node !== 'object') return true;
    if (isRoot(node)) return false;
    const [receiver, key] = Array.isArray(node.args) ? node.args : [];
    const named = node.op === '.' || node.op === '.?' || ((node.op === '[]' || node.op === '[?]') && key?.op === 'value' && typeof key.args === 'string');
    return named && isRoot(receiver) ? true : Object.values(node).every(listed);
  };
  if (!listed(ast)) return null;
  return new Set(roots.flatMap((root) => {
    const reads = analyzeRelationshipTraversals(source, root);
    return reads ? [...reads.bareFields, ...reads.traversals.keys()] : [];
  }));
}

function readsOf(predicate: unknown): LockReads {
  const { dialect = 'cel', source } = (typeof predicate === 'string' ? { source: predicate } : predicate ?? {}) as { dialect?: string; source?: unknown };
  const ast = dialect === 'cel' && typeof source === 'string' ? parseCelToAst(source) : null;
  if (ast === null) return { own: null, parent: null };
  return { own: namesReadOn(source as string, ast, ['record', 'previous']), parent: namesReadOn(source as string, ast, ['parent']) };
}

/**
 * The locks' answer per row; a row given as `undefined` is not judged and
 * nothing is read for it. `computed` lays the computed fields on the rows it is
 * handed and answers, per row, the ones it could not compute for this caller;
 * `headers` answers a master-detail header per id. Each is asked once, and only where a lock needs it.
 */
export async function previewReadonlyWhenLocks(
  schema: { fields?: Record<string, any> } | undefined,
  rows: ReadonlyArray<PreviewedUpdateRow | undefined>,
  options: {
    readonly staticStripRuns: boolean;
    readonly preserveAudit: boolean;
    readonly timezone: string | undefined;
    readonly mayDiffer: boolean;
    readonly computed: (rows: Row[], skip: (i: number) => boolean) => Promise<ReadonlyArray<readonly string[]>>;
    readonly headers: (fk: string, ids: ReadonlyArray<string | number>) => Promise<readonly PreviewedHeader[]>;
  },
): Promise<PreviewedLocks[]> {
  const judged = rows.map((row) => row !== undefined && hasReadonlyWhenInPayload(schema, row.sent));
  if (!judged.includes(true)) return rows.map(() => NOTHING_TAKEN);
  const payloads = rows.map((row) => ({ ...row?.sent }));
  const notComputed = await options.computed(payloads, (i) => !judged[i]);
  const reads = new Map(Object.entries(schema?.fields ?? {}).flatMap(([name, def]) => (def?.readonlyWhen ? [[name, readsOf(def.readonlyWhen)] as const] : [])));

  const fk = resolveMasterDetailRelation(schema as any)?.fk;
  const readsParent = payloads.map((payload, i) => judged[i]! && hasParentScopedReadonlyWhenInPayload(schema, payload));
  const headers = new Map<string, PreviewedHeader>();
  if (fk !== undefined) {
    const ids = new Map<string, string | number>();
    payloads.forEach((payload, i) => {
      if (!readsParent[i]) return;
      for (const id of [masterIdOf(fk, payload, null), masterIdOf(fk, null, rows[i]!.stored)]) if (id !== undefined) ids.set(String(id), id);
    });
    if (ids.size > 0) {
      const read = await options.headers(fk, [...ids.values()]);
      [...ids.keys()].forEach((id, k) => headers.set(id, read[k]!));
    }
  }
  const headerOf = async (id: string | number | undefined): Promise<Row | null> => (id === undefined ? null : headers.get(String(id))?.row ?? null);

  /** The fields of `data` whose locks read something this caller is not served. `hiddenHeader`: the header is such a thing whole. */
  const unjudgedIn = (row: PreviewedUpdateRow, data: Row, notServed: readonly string[], hiddenHeader: boolean): Set<string> => {
    const hidden = new Set([...row.withheld, ...notServed]);
    const named = fk === undefined ? [] : [masterIdOf(fk, data, null), masterIdOf(fk, null, row.stored)].flatMap((id) => headers.get(String(id)) ?? []);
    const out = new Set<string>();
    const readsHidden = ({ own, parent }: LockReads): boolean => {
      if (own === null ? hidden.size + out.size > 0 : [...own].some((name) => hidden.has(name) || out.has(name))) return true;
      if (parent !== null && parent.size === 0) return false;
      return hiddenHeader || (fk !== undefined && out.has(fk))
        || named.some(({ row: header, served }) => header !== null && (parent === null || [...parent].some((name) => !served?.has(name))));
    };
    for (let size = -1; size !== out.size;) {
      size = out.size;
      for (const [name, lock] of reads) if (name in data && !out.has(name) && readsHidden(lock)) out.add(name);
    }
    return out;
  };

  const locksOf = async (row: PreviewedUpdateRow, data: Row, parentScoped: boolean, notServed: readonly string[], linkStays = false): Promise<PreviewedLocks> => {
    const linkWithheld = fk !== undefined && row.withheld.includes(fk);
    const unjudged = unjudgedIn(row, data, notServed, linkWithheld && (linkStays || !(fk in data)));
    // The address names the row, as on the static strip.
    const { id: _address, ...supplied } = row.sent;
    // A key that is not the caller's is not judged.
    const judgedSupplied = Object.fromEntries(Object.entries(supplied).filter(([name]) => !unjudged.has(name)));
    const staticStrip = {
      runs: options.staticStripRuns, preserveAudit: options.preserveAudit, hookWrittenKeys: undefined,
      wallJudgesOrganization: row.wallJudgesOrganization,
    };
    /** `payload` as the update stores it: without what the static strip takes, each list in its stored form. */
    const storedView = (payload: Row): Row => {
      const view = { ...staticReadonlyStoredView(schema, payload, supplied, staticStrip) };
      normalizeMultiValueFields(schema, view, 'skip');
      return view;
    };
    const storedMaster = fk === undefined || linkWithheld ? null : { id: masterIdOf(fk, null, row.stored) };
    const headerLeftBy = (view: Row) => leftHeaderOf(masterIdOf(fk!, view, null), storedMaster, headerOf);
    const strip = (payload: Row, parent: Row | null | undefined, over: Parameters<typeof stripReadonlyWhenFields>[5]): Row =>
      stripReadonlyWhenFields(schema, payload, row.stored, undefined, parent, { supplied: judgedSupplied, stored: storedView(payload), timezone: options.timezone, ...over })!;
    const leftByLink = fk !== undefined && readonlyWhenFkJudgementReadsParent(schema, data, fk) ? await headerLeftBy(data) : undefined;
    try {
      const landing = parentScoped
        ? await settleMasterDetailLanding({
            schema, data, supplied: judgedSupplied, staticStrip,
            resolve: (view) => headerOf(fk === undefined ? undefined : masterIdOf(fk, view, row.stored)),
            judgeFkLock: (named, link) => strip(data, named, { only: link, leftParent: leftByLink }),
          })
        : { subject: data, supplied: judgedSupplied, view: data, header: undefined };
      if (parentScoped && linkWithheld && !linkStays && fk in data && !(fk in landing.view)) return await locksOf(row, data, parentScoped, notServed, true);
      const leftParent = parentScoped && fk !== undefined && fk in landing.view ? await headerLeftBy(landing.view) : undefined;
      const kept = strip(landing.subject, landing.header, { supplied: landing.supplied, leftParent });
      return { taken: Object.keys(data).filter((key) => !(key in kept)), unjudged: [...unjudged] };
    } catch (fault) {
      if (!(fault instanceof ValidationError)) throw fault;
      return options.mayDiffer ? { taken: [], unjudged: [...reads.keys()] } : { taken: [], refusal: fault };
    }
  };
  const answers: PreviewedLocks[] = [];
  for (const [i, row] of rows.entries()) answers.push(judged[i] ? await locksOf(row!, payloads[i]!, readsParent[i]!, notComputed[i] ?? []) : NOTHING_TAKEN);
  return answers;
}
