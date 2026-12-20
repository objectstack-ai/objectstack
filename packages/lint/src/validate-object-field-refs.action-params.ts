// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Rule `object-field-ref-unknown`, the action-param half: the names an action
 * param's own `lookupFilters` (`ActionParamSchema.lookupFilters`, the entry
 * shape of `FieldSchema.lookupFilters`) write, judged against the object graph
 * the way `validate-object-field-refs.ts` judges a field's own entries. The
 * walk lives in this sibling module; the rule's judges (`judge`, `refuseKey`,
 * `multiValuedSegment`) are the parent's, handed in, so one verdict sentence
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
 *    as on a field's own entries: the comparand is one value.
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
import { REFERENCE_VALUE_TYPES, referenceTargetOf } from '@objectstack/spec/data';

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
  /** Where a resolved path stops reading ONE value, or `undefined`. */
  multiValuedSegment: (
    objectName: string,
    segments: readonly string[],
  ) => { how: string; field: string; object: string; what: string } | undefined;
}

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

/** Block name → its leaf keys, as `ObjectSchema.attachedOnRead` declares them. */
function attachedBlocksOf(obj: AnyRec | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const declared = obj?.attachedOnRead;
  if (!isRec(declared)) return out;
  for (const [block, leaves] of Object.entries(declared)) {
    if (isRec(leaves)) out.set(block, Object.keys(leaves));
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
  const { judge, refuseKey, multiValuedSegment } = judges;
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
          if (segments.length === 2 && leaves.includes(segments[1]!)) return;
          refuseKey(
            { where, path },
            segments.length === 1
              ? `${subject} "${recordPath}" names the attachedOnRead block "${segments[0]}" of object "${objectName}", `
                + 'not one of its leaves.'
              : `${subject} "${recordPath}" names "${segments[1]}", which is not a leaf of the attachedOnRead block `
                + `"${segments[0]}" of object "${objectName}" (leaves: ${leaves.join(', ')}).`,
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
        const multi = multiValuedSegment(objectName, segments);
        if (multi) {
          refuseKey(
            { where, path },
            `${subject} "${recordPath}" ${multi.how} "${multi.field}", ${multi.what} on object `
              + `"${multi.object}"; a $record comparand is one value under a scalar operator.`,
            SINGLE_VALUED_PRESCRIPTION,
          );
        }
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
