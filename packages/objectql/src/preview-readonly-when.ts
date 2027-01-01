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
 * ⛔ Every value a lock reads here is one the caller is served as stored: the
 * stored row and the headers are the preview's own, where any other column is
 * absent and reads as empty. Two answers follow from that:
 *  - a stored master link the caller is not served names no header, so the
 *    row's locks are left unjudged, unless the patch names the link: then the
 *    header it leaves is unresolved, as the update binds it;
 *  - a predicate that cannot be evaluated refuses the update. It is this row's
 *    refusal too, except where a column was withheld or an app hook may still
 *    fill one (`mayDiffer`): then the locks are left unjudged.
 * An unjudged row keeps the caller's values, as sent.
 */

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
  /** The locks could not be judged on what the caller is served. */
  readonly unjudged?: true;
  /** The update's own refusal: a lock's predicate cannot be evaluated. */
  readonly refusal?: ValidationError;
}

const NOTHING_TAKEN: PreviewedLocks = { taken: [] };
const UNJUDGED: PreviewedLocks = { taken: [], unjudged: true };

/**
 * The locks' answer per row; a row given as `undefined` is not judged and
 * nothing is read for it. `computed` lays the computed fields on the rows it is
 * handed, and `headers` answers a master-detail header per id, as the preview
 * may read it; each is asked once, and only where a lock needs it.
 */
export async function previewReadonlyWhenLocks(
  schema: { fields?: Record<string, any> } | undefined,
  rows: ReadonlyArray<PreviewedUpdateRow | undefined>,
  options: {
    readonly staticStripRuns: boolean;
    readonly preserveAudit: boolean;
    readonly timezone: string | undefined;
    readonly mayDiffer: boolean;
    readonly computed: (rows: Row[], skip: (i: number) => boolean) => Promise<void>;
    readonly headers: (fk: string, ids: ReadonlyArray<string | number>) => Promise<ReadonlyArray<Row | null>>;
  },
): Promise<PreviewedLocks[]> {
  const judged = rows.map((row) => row !== undefined && hasReadonlyWhenInPayload(schema, row.sent));
  if (!judged.includes(true)) return rows.map(() => NOTHING_TAKEN);
  const payloads = rows.map((row) => ({ ...row?.sent }));
  await options.computed(payloads, (i) => !judged[i]);

  const fk = resolveMasterDetailRelation(schema as any)?.fk;
  const readsParent = payloads.map((payload, i) => judged[i]! && hasParentScopedReadonlyWhenInPayload(schema, payload));
  const headers = new Map<string, Row | null>();
  if (fk !== undefined) {
    const ids = new Map<string, string | number>();
    payloads.forEach((payload, i) => {
      if (!readsParent[i]) return;
      for (const id of [masterIdOf(fk, payload, null), masterIdOf(fk, null, rows[i]!.stored)]) if (id !== undefined) ids.set(String(id), id);
    });
    if (ids.size > 0) {
      const read = await options.headers(fk, [...ids.values()]);
      [...ids.keys()].forEach((id, k) => headers.set(id, read[k] ?? null));
    }
  }
  const headerOf = async (id: string | number | undefined): Promise<Row | null> => (id === undefined ? null : headers.get(String(id)) ?? null);

  const locksOf = async (row: PreviewedUpdateRow, data: Row, parentScoped: boolean): Promise<PreviewedLocks> => {
    const linkWithheld = fk !== undefined && row.withheld.includes(fk);
    if (parentScoped && linkWithheld && !(fk! in data)) return UNJUDGED;
    // The address names the row, as on the static strip.
    const { id: _address, ...supplied } = row.sent;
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
      stripReadonlyWhenFields(schema, payload, row.stored, undefined, parent, { supplied, stored: storedView(payload), timezone: options.timezone, ...over })!;
    const leftByLink = fk !== undefined && readonlyWhenFkJudgementReadsParent(schema, data, fk) ? await headerLeftBy(data) : undefined;
    try {
      const landing = parentScoped
        ? await settleMasterDetailLanding({
            schema, data, supplied, staticStrip,
            resolve: (view) => headerOf(fk === undefined ? undefined : masterIdOf(fk, view, row.stored)),
            judgeFkLock: (named, link) => strip(data, named, { only: link, leftParent: leftByLink }),
          })
        : { subject: data, supplied, view: data, header: undefined };
      const leftParent = parentScoped && fk !== undefined && fk in landing.view ? await headerLeftBy(landing.view) : undefined;
      const kept = strip(landing.subject, landing.header, { supplied: landing.supplied, leftParent });
      return { taken: Object.keys(data).filter((key) => !(key in kept)) };
    } catch (fault) {
      if (!(fault instanceof ValidationError)) throw fault;
      return options.mayDiffer || row.withheld.length > 0 ? UNJUDGED : { taken: [], refusal: fault };
    }
  };
  const answers: PreviewedLocks[] = [];
  for (const [i, row] of rows.entries()) answers.push(judged[i] ? await locksOf(row!, payloads[i]!, readsParent[i]!) : NOTHING_TAKEN);
  return answers;
}
