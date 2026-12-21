// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Rule `object-field-ref-unknown`, the action-param half: the names an action
 * param's own `lookupFilters` (`ActionParamSchema.lookupFilters`, the entry
 * shape of `FieldSchema.lookupFilters`) write, judged against the object graph
 * the way `validate-object-field-refs.ts` judges a field's own entries. The
 * walk lives in this sibling module; the rule's judges (`judge`, `refuseKey`,
 * `judgeRecordArity`) are the parent's, handed in, so one verdict sentence
 * and one finding shape serve both halves.
 *
 * Three authoring errors, each parsed clean and each leaving the action
 * dialog's picker silently unfiltered:
 *
 *  - **`lookupFilters[].value.$record`** — read off the ONE row the dialog was
 *    opened on, as the server served it (`actionParamLookupFilters`,
 *    `@object-ui/fields`). So the path names a field of the action's object
 *    (`objectName`, or the object that declares the action), at most one
 *    relationship hop from it, or `<block>.<leaf>` of a block the object
 *    declares under `attachedOnRead`. The picker leaves an entry whose value
 *    is empty out of its query, and a path the row does not carry is always
 *    empty. A path through or to a multi-valued or structured field is refused
 *    as on a field's own entries: under a scalar operator the comparand is one
 *    value. Under `notIn` it is a list, so the path ends at a multi-valued
 *    field, or at a leaf the block declares as one (`tags`).
 *  - **`lookupFilters[].field`** — a column of the CANDIDATE record, so a
 *    field of the object the param's picker searches: the param's own
 *    `reference`, else the borrowed field's target (`referenceTargetOf`,
 *    `user` answering `sys_user`); a `tree` with no target searches the
 *    action's own object.
 *  - **`lookupFilters` on a field-backed param whose borrowed field is not a
 *    reference** — the parse admits a field-backed param that states no `type`
 *    whatever the field is, since one field's parse cannot see the object's
 *    field map. Such a param draws no picker, so nothing reads its filters.
 *
 * Skipped, as across the family: an action with no object (no `$record` row
 * to judge against), an object this stack does not define or that declares no
 * field map, a target outside the stack, and a borrowed field the object does
 * not have (which field a param borrows is not this rule's position).
 */

import {
  recordsOf,
  type ObjectGraph,
} from './object-graph.js';
import { isMultiValueField, REFERENCE_VALUE_TYPES, referenceTargetOf } from '@objectstack/spec/data';

type AnyRec = Record<string, unknown>;

/** The parent rule's judges, as `validateObjectFieldRefs` defines them. */
export interface ActionParamFilterJudges {
  /** Resolve one name and push the finding when it misses; `true` = reported. */
  judge: (at: {
    against: string;
    name: string;
    verbatim: boolean;
    subject: string;
    where: string;
    path: string;
    prescription: string;
  }) => boolean;
  /** Push a finding this position words itself. */
  refuseKey: (at: { where: string; path: string }, message: string, hint: string) => void;
  /**
   * Push the finding when a resolved `$record` path reads a list where the
   * entry's operator takes one value, or one value where it takes a list.
   */
  judgeRecordArity: (
    at: { subject: string; where: string; path: string; singleValuedPrescription: string },
    objectName: string,
    segments: readonly string[],
    entry: unknown,
  ) => void;
}

/** The rule a `notIn` path breaks, as the finding ends. */
export const RECORD_LIST_RULE = 'under notIn a $record path ends at a list.';

/** The hint when a `notIn` path does not end at a list. */
export const RECORD_LIST_PRESCRIPTION =
  'End the path at a multi-valued field, at most one single-valued hop away: `notIn` takes the whole list. '
  + 'To leave out one value, write `ne`.';

const CANDIDATE_PRESCRIPTION =
  'Fix `field` — a param\'s picker filter runs on the object the picker searches, so it names a field of that '
  + 'object, not of the action\'s object.';

const RECORD_PRESCRIPTION =
  'Fix the path — `$record` reads the row the dialog was opened on: a field of the action\'s object, one '
  + 'relationship hop from it, or BLOCK.LEAF of its attachedOnRead.';

const SINGLE_VALUED_PRESCRIPTION =
  'Point `$record` at a single-valued field: a multi-valued field holds a list, and no scalar comparison '
  + 'takes one. Copy the value you mean onto a single-valued field and reference that.';

const NOT_REFERENCE_PRESCRIPTION =
  'Drop `lookupFilters`, or borrow a lookup, master_detail, user or tree field: only a picker reads them.';

function nameOf(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * [#42083] Does this `lookupFilters` entry's operator take a `{ $record }` that
 * names a LIST? `notIn` alone (`LOOKUP_FILTER_RECORD_LIST_OPERATOR`,
 * `field.zod.ts`): the picker sends the whole list. Every other operator the
 * parse admits beside a reference compares with ONE value.
 */
export function takesRecordList(entry: unknown): boolean {
  return isRec(entry) && entry.operator === 'notIn';
}

/** Block name → (leaf key → value type), as `ObjectSchema.attachedOnRead` declares them. */
function attachedBlocksOf(obj: AnyRec | undefined): Map<string, Map<string, unknown>> {
  const out = new Map<string, Map<string, unknown>>();
  const declared = obj?.attachedOnRead;
  if (!isRec(declared)) return out;
  for (const [block, leaves] of Object.entries(declared)) {
    if (isRec(leaves)) out.set(block, new Map(Object.entries(leaves)));
  }
  return out;
}

/**
 * Walk every action's params — each object's own `actions`, then the stack's
 * top-level `actions` bound by `objectName` — and judge each param's own
 * `lookupFilters` through the parent rule's judges. An action seen on both
 * lists is judged once, where the object declares it.
 */
export function judgeActionParamLookupFilters(
  stack: AnyRec,
  graph: ObjectGraph,
  judges: ActionParamFilterJudges,
): void {
  const { judge, refuseKey, judgeRecordArity } = judges;
  const objects = recordsOf(stack.objects);
  const rawByName = new Map<string, AnyRec>();
  for (const obj of objects) {
    const name = nameOf(obj.name);
    if (name && !rawByName.has(name)) rawByName.set(name, obj);
  }
  const seen = new Set<string>();

  const judgeAction = (action: AnyRec, objectName: string | undefined, actionPath: string): void => {
    const actionName = nameOf(action.name) ?? '?';
    const key = `${objectName ?? ''}:${actionName}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (!Array.isArray(action.params)) return;

    const owner = objectName ? graph.get(objectName) : undefined;
    const blocks = attachedBlocksOf(objectName ? rawByName.get(objectName) : undefined);
    const label = objectName ? `action "${actionName}" of object "${objectName}"` : `action "${actionName}"`;

    action.params.forEach((param: unknown, pi: number) => {
      if (!isRec(param) || !Array.isArray(param.lookupFilters)) return;
      const filters = param.lookupFilters as unknown[];
      const paramAt = `params[${pi}]`;
      const where = `${label} › ${paramAt}.lookupFilters`;
      const paramPath = `${actionPath}.${paramAt}`;

      // ── The picker's target: the param's own, else the borrowed field's ──
      const borrowed = nameOf(param.field);
      const fieldMeta = borrowed && owner
        ? (owner.fields.get(borrowed) ?? owner.injected.get(borrowed))
        : undefined;
      const statedType = nameOf(param.type);
      if (borrowed && !statedType && fieldMeta?.type && !REFERENCE_VALUE_TYPES.has(fieldMeta.type)) {
        refuseKey(
          { where, path: `${paramPath}.lookupFilters` },
          `${paramAt} borrows "${borrowed}", a \`${fieldMeta.type}\` field of object "${objectName}" and not a `
            + 'reference, so it draws no picker and nothing reads its lookupFilters.',
          NOT_REFERENCE_PRESCRIPTION,
        );
        return;
      }
      const type = statedType ?? fieldMeta?.type;
      const reference = nameOf(param.reference) ?? fieldMeta?.reference;
      let target = type ? referenceTargetOf({ type, ...(reference ? { reference } : {}) }) : undefined;
      if (!target && type === 'tree') target = objectName;

      filters.forEach((entry, li) => {
        if (!isRec(entry)) return;
        const at = `${paramAt}.lookupFilters[${li}]`;

        // ── `field`: a column of the candidate record ──
        const candidate = nameOf(entry.field);
        if (candidate && target) {
          judge({
            against: target,
            name: candidate,
            verbatim: false,
            subject: `${at}.field`,
            where,
            path: `${actionPath}.${at}.field`,
            prescription: CANDIDATE_PRESCRIPTION,
          });
        }

        // ── `value.$record`: a path on the row the dialog was opened on ──
        if (!objectName || !owner) return;
        if (!isRec(entry.value) || !Object.prototype.hasOwnProperty.call(entry.value, '$record')) return;
        const recordPath = nameOf(entry.value.$record);
        if (!recordPath) return;
        const subject = `${at}.value.$record`;
        const path = `${actionPath}.${subject}`;
        const segments = recordPath.split('.');

        if (segments.length > 2) {
          refuseKey(
            { where, path },
            `${subject} "${recordPath}" takes a second hop at "${segments[1]}"; it reads at most one relationship hop `
              + 'from the row the dialog was opened on.',
            RECORD_PRESCRIPTION,
          );
          return;
        }

        const leaves = blocks.get(segments[0]!);
        if (leaves) {
          // A block the server attaches to the served row: BLOCK.LEAF, one of its declared leaves.
          if (segments.length === 2 && leaves.has(segments[1]!)) {
            // A leaf's declared type says whether it is a list, by the predicate a field is judged by.
            const type = nameOf(leaves.get(segments[1]!));
            const isList = !!type && isMultiValueField({ type });
            const takesList = takesRecordList(entry);
            if (!type || isList === takesList) return;
            refuseKey(
              { where, path },
              `${subject} "${recordPath}" is ${isList ? 'a list' : 'one value'} (\`${type}\`) in the attachedOnRead of `
                + `object "${objectName}"; ${takesList ? RECORD_LIST_RULE : 'a scalar operator takes one value.'}`,
              takesList
                ? 'Name a leaf declared `tags`, or write `ne` to leave out the one value this leaf holds.'
                : 'Write `notIn` to leave out everything the list holds, or name a leaf that holds one value.',
            );
            return;
          }
          refuseKey(
            { where, path },
            segments.length === 1
              ? `${subject} "${recordPath}" names the attachedOnRead block "${segments[0]}" of object "${objectName}", `
                + 'not one of its leaves.'
              : `${subject} "${recordPath}" names "${segments[1]}", which is not a leaf of the attachedOnRead block `
                + `"${segments[0]}" of object "${objectName}" (leaves: ${[...leaves.keys()].join(', ')}).`,
            RECORD_PRESCRIPTION,
          );
          return;
        }

        const hit = judge({
          against: objectName,
          name: recordPath,
          verbatim: false,
          subject,
          where,
          path,
          prescription: RECORD_PRESCRIPTION,
        });
        if (hit) return;
        judgeRecordArity(
          { subject, where, path, singleValuedPrescription: SINGLE_VALUED_PRESCRIPTION },
          objectName,
          segments,
          entry,
        );
      });
    });
  };

  objects.forEach((obj, oi) => {
    const objectName = nameOf(obj.name);
    if (!objectName) return;
    const declared = obj.actions;
    recordsOf(declared).forEach((action, ai) => {
      const at = Array.isArray(declared) ? `[${ai}]` : `.${nameOf(action.name) ?? ai}`;
      judgeAction(action, objectName, `objects[${oi}].actions${at}`);
    });
  });
  const topLevel = stack.actions;
  recordsOf(topLevel).forEach((action, ai) => {
    const at = Array.isArray(topLevel) ? `[${ai}]` : `.${nameOf(action.name) ?? ai}`;
    judgeAction(action, nameOf(action.objectName), `actions${at}`);
  });
}
